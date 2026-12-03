"""Inspect and replay captured webhook requests."""

import asyncio
import logging
import re
import socket
from datetime import UTC, datetime
from ipaddress import ip_address
from time import monotonic
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import AnyHttpUrl, BaseModel, ConfigDict, field_validator

from app.db import SessionDep
from app.models.requests import Replay, ReplayStatus
from app.ownership import OwnedSession, get_owned_capture, require_dashboard_origin
from app.routers.webhook import MAX_WEBHOOK_BYTES

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/requests", tags=["requests"])


class GetRequestResponse(BaseModel):
    id: UUID
    endpoint_id: UUID
    method: str
    headers: dict
    query_params: dict
    content_type: str
    body: str
    received_at: datetime


HTTP_TOKEN = re.compile(r"[!#$%&'*+.^_`|~0-9A-Za-z-]+")
TRANSPORT_HEADERS = {
    "connection",
    "content-length",
    "expect",
    "host",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "proxy-connection",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
}


class ReplayDraft(BaseModel):
    model_config = ConfigDict(extra="forbid")

    method: str
    headers: dict[str, str]
    query_params: dict[str, str]
    body: str

    @field_validator("method")
    @classmethod
    def validate_method(cls, value: str) -> str:
        if not HTTP_TOKEN.fullmatch(value) or value.upper() == "CONNECT":
            raise ValueError("Invalid replay method")
        return value

    @field_validator("headers")
    @classmethod
    def validate_headers(cls, value: dict[str, str]) -> dict[str, str]:
        headers = {}
        for name, content in value.items():
            if not HTTP_TOKEN.fullmatch(name) or not re.fullmatch(r"[ -~]*", content):
                raise ValueError("Invalid replay header")
            if name.lower() not in TRANSPORT_HEADERS:
                headers[name.lower()] = content.strip()
        return headers


class ReplayInput(BaseModel):
    destination_url: AnyHttpUrl
    request: ReplayDraft | None = None


class ReplayRequestResponse(BaseModel):
    id: UUID
    original_request_id: UUID
    status: ReplayStatus
    response_status: int | None
    duration_ms: int
    error_category: str | None
    sent_at: datetime


@router.get("/{id}")
async def get_request(
    id: UUID, session: SessionDep, browser_session: OwnedSession
) -> GetRequestResponse:
    capture = await get_owned_capture(id, session, browser_session)

    return GetRequestResponse(
        id=capture.id,
        endpoint_id=capture.endpoint_id,
        method=capture.method,
        headers=capture.headers,
        query_params=capture.query_params,
        content_type=capture.content_type,
        body=capture.body.decode("utf-8"),
        received_at=capture.received_at,
    )


async def deliver_replay(
    destination: httpx.URL,
    *,
    method: str,
    headers: dict[str, str],
    query_params: dict[str, str],
    body: bytes,
) -> int:
    port = destination.port or (443 if destination.scheme == "https" else 80)
    matches = await asyncio.get_running_loop().getaddrinfo(
        destination.host, port, type=socket.SOCK_STREAM
    )
    addresses = [ip_address(match[4][0]) for match in matches]
    if not addresses or any(
        not address.is_global or address.is_multicast or address.is_reserved
        for address in addresses
    ):
        raise HTTPException(
            status_code=400, detail="Replay requires a public destination"
        )

    # Pin the connection to a checked address while preserving TLS verification
    # and the original HTTP authority. A fresh client prevents connection reuse.
    pinned = destination.copy_with(host=str(addresses[0]))
    async with (
        httpx.AsyncClient(
            follow_redirects=False, trust_env=False, timeout=3.0
        ) as client,
        client.stream(
            method,
            pinned,
            headers={
                "Host": destination.netloc.decode("ascii"),
                **headers,
            },
            params=[*destination.params.multi_items(), *query_params.items()],
            content=body,
            extensions={"sni_hostname": destination.raw_host.decode("ascii")},
        ) as response,
    ):
        # The replay contract needs only status. Do not download the body.
        return response.status_code


@router.post("/{id}/replay", dependencies=[Depends(require_dashboard_origin)])
async def replay_request(
    id: UUID, payload: ReplayInput, session: SessionDep, browser_session: OwnedSession
) -> ReplayRequestResponse:
    capture = await get_owned_capture(id, session, browser_session)

    destination = httpx.URL(str(payload.destination_url))
    if destination.userinfo:
        raise HTTPException(
            status_code=400, detail="Replay URL must not contain credentials"
        )
    draft = payload.request
    try:
        body = capture.body if draft is None else draft.body.encode("utf-8")
    except UnicodeEncodeError:
        raise HTTPException(
            status_code=422, detail="Replay body must be valid UTF-8 text"
        ) from None
    if len(body) > MAX_WEBHOOK_BYTES:
        raise HTTPException(status_code=413, detail="Request body exceeds replay limit")

    sent_at = datetime.now(UTC)
    started = monotonic()
    response_status = None
    error_category = None
    try:
        async with asyncio.timeout(5):
            response_status = await deliver_replay(
                destination,
                method=capture.method if draft is None else draft.method,
                headers={"Content-Type": capture.content_type}
                if draft is None
                else draft.headers,
                query_params=capture.query_params
                if draft is None
                else draft.query_params,
                body=body,
            )
        if not 200 <= response_status < 300:
            error_category = "destination_http_error"
    except (TimeoutError, httpx.TimeoutException):
        error_category = "timeout"
    except (OSError, httpx.RequestError):
        error_category = "connection_error"

    duration = int((monotonic() - started) * 1000)
    outcome = Replay(
        request_id=capture.id,
        destination_url=str(destination),
        status=ReplayStatus.SUCCESS if error_category is None else ReplayStatus.FAILURE,
        response_status=response_status,
        duration_ms=duration,
        error_category=error_category,
        sent_at=sent_at,
    )
    session.add(outcome)
    try:
        await session.commit()
    except Exception:
        await session.rollback()
        logger.exception("Could not store replay outcome")
        raise HTTPException(
            status_code=500, detail="Could not store replay outcome"
        ) from None

    return ReplayRequestResponse(
        id=outcome.id,
        original_request_id=capture.id,
        status=outcome.status,
        response_status=response_status,
        duration_ms=duration,
        error_category=error_category,
        sent_at=sent_at,
    )
