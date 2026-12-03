"""Create and browse browser-owned webhook endpoints."""

import logging
import secrets
import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, StringConstraints, field_validator
from sqlmodel import select

from app.db import SessionDep
from app.models.endpoints import Endpoint
from app.models.requests import Request as RequestModel
from app.models.sessions import BrowserSession
from app.ownership import (
    ENDPOINT_TTL,
    SESSION_TTL,
    OptionalBrowserSession,
    OwnedSession,
    cookie_name,
    credential_digest,
    owned_endpoint,
    require_dashboard_origin,
    utc_now,
    utc_time,
)
from app.settings import Settings, SettingsDep
from app.tokens import decrypt_token, encrypt_token

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/endpoints", tags=["endpoints"])


class EndpointInput(BaseModel):
    name: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
    ]

    @field_validator("name")
    @classmethod
    def reject_nul(cls, name: str) -> str:
        if "\x00" in name:
            raise ValueError("Endpoint name cannot contain NUL characters")
        return name


class EndpointSummary(BaseModel):
    id: uuid.UUID
    name: str
    webhook_url: str
    created_at: datetime
    expires_at: datetime
    is_active: bool


def summarize(endpoint: Endpoint, settings: Settings, token: str) -> EndpointSummary:
    return EndpointSummary(
        id=endpoint.id,
        name=endpoint.name,
        webhook_url=f"{str(settings.webhook_public_origin).rstrip('/')}/webhook/{token}",
        created_at=utc_time(endpoint.created_at),
        expires_at=utc_time(endpoint.expires_at),
        is_active=endpoint.is_active,
    )


@router.get("/")
async def list_endpoints(
    session: SessionDep,
    browser_session: OptionalBrowserSession,
    settings: SettingsDep,
) -> list[EndpointSummary]:
    if browser_session is None:
        return []
    endpoints = await session.scalars(
        select(Endpoint)
        .where(*owned_endpoint(browser_session))
        .order_by(Endpoint.created_at, Endpoint.id)
    )
    return [
        summarize(
            endpoint,
            settings,
            decrypt_token(settings, endpoint.id, endpoint.token_ciphertext),
        )
        for endpoint in endpoints
    ]


@router.post("/", status_code=201, dependencies=[Depends(require_dashboard_origin)])
async def create_endpoint(
    payload: EndpointInput,
    request: Request,
    response: Response,
    settings: SettingsDep,
    session: SessionDep,
    browser_session: OptionalBrowserSession,
) -> EndpointSummary:
    now = utc_now()
    endpoint_expiry = now + ENDPOINT_TTL
    cookie = None
    new_session = browser_session is None or utc_time(browser_session.expires_at) <= now
    if new_session:
        cookie = secrets.token_hex(32)
        browser_session = BrowserSession(
            credential_digest=credential_digest(cookie),
            expires_at=now + SESSION_TTL,
        )
    elif utc_time(browser_session.expires_at) < endpoint_expiry:
        browser_session.expires_at = now + SESSION_TTL
        cookie = request.cookies[cookie_name(settings)]

    endpoint_token = f"wi_{secrets.token_hex(32)}"
    endpoint_id = uuid.uuid4()
    endpoint = Endpoint(
        id=endpoint_id,
        owner_session_id=browser_session.id,
        name=payload.name,
        created_at=now,
        expires_at=endpoint_expiry,
        token_hash=credential_digest(endpoint_token),
        token_ciphertext=encrypt_token(settings, endpoint_id, endpoint_token),
    )
    try:
        if new_session:
            session.add(browser_session)
            await session.flush()
        session.add(endpoint)
        await session.commit()
    except Exception:
        await session.rollback()
        logger.exception("Could not create webhook endpoint")
        raise HTTPException(
            status_code=500, detail="Could not create endpoint"
        ) from None

    if cookie is not None:
        response.set_cookie(
            cookie_name(settings),
            cookie,
            max_age=int(SESSION_TTL.total_seconds()),
            secure=settings.dashboard_origin.scheme == "https",
            httponly=True,
            samesite="lax",
        )
    return summarize(endpoint, settings, endpoint_token)


class RequestResponse(BaseModel):
    id: uuid.UUID
    method: str
    received_at: datetime


class ListRequestsResponse(BaseModel):
    requests: list[RequestResponse]


@router.get("/{id}/requests")
async def list_endpoint_requests(
    id: uuid.UUID,
    session: SessionDep,
    browser_session: OwnedSession,
) -> ListRequestsResponse:
    endpoint_id = await session.scalar(
        select(Endpoint.id).where(Endpoint.id == id, *owned_endpoint(browser_session))
    )
    if endpoint_id is None:
        raise HTTPException(status_code=404, detail="Endpoint not found")
    requests = await session.scalars(
        select(RequestModel).where(RequestModel.endpoint_id == id)
    )
    return ListRequestsResponse(
        requests=[
            RequestResponse(
                id=request.id, method=request.method, received_at=request.received_at
            )
            for request in requests
        ]
    )
