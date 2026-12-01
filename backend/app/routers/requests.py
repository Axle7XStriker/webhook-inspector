"""Inspect and replay captured webhook requests."""

import asyncio
import logging
import socket
from base64 import b64encode
from datetime import UTC, datetime
from ipaddress import ip_address
from time import monotonic
from typing import Literal
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import AnyHttpUrl, BaseModel

from app.db import SessionDep
from app.models.requests import Replay, ReplayStatus
from app.models.requests import Request as CapturedRequest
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
    body_encoding: Literal["utf-8", "base64"]
    received_at: datetime


class ReplayInput(BaseModel):
    destination_url: AnyHttpUrl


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

    encoding: Literal["utf-8", "base64"] = "utf-8"
    try:
        body = capture.body.decode("utf-8")
    except UnicodeDecodeError:
        body = b64encode(capture.body).decode("ascii")
        encoding = "base64"
    return GetRequestResponse(
        id=capture.id,
        endpoint_id=capture.endpoint_id,
        method=capture.method,
        headers=capture.headers,
        query_params=capture.query_params,
        content_type=capture.content_type,
        body=body,
        body_encoding=encoding,
        received_at=capture.received_at,
    )


async def deliver_replay(capture: CapturedRequest, destination: httpx.URL) -> int:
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
            capture.method,
            pinned,
            headers={
                "Host": destination.netloc.decode("ascii"),
                "Content-Type": capture.content_type,
            },
            params=[*destination.params.multi_items(), *capture.query_params.items()],
            content=capture.body,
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
    if len(capture.body) > MAX_WEBHOOK_BYTES:
        raise HTTPException(
            status_code=413, detail="Captured body exceeds replay limit"
        )

    sent_at = datetime.now(UTC)
    started = monotonic()
    response_status = None
    error_category = None
    try:
        async with asyncio.timeout(5):
            response_status = await deliver_replay(capture, destination)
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
