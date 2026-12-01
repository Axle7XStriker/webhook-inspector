import hashlib
from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import Depends, HTTPException, Request
from sqlmodel import select

from app.db import SessionDep
from app.models.endpoints import Endpoint
from app.models.requests import Request as CapturedRequest
from app.models.sessions import BrowserSession
from app.settings import SettingsDep

SESSION_TTL = timedelta(days=30)
ENDPOINT_TTL = timedelta(days=7)


def utc_now() -> datetime:
    return datetime.now(UTC)


def utc_time(value: datetime) -> datetime:
    # SQLite can return timestamps without a timezone.
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def credential_digest(credential: str) -> str:
    return hashlib.sha256(credential.encode()).hexdigest()


def cookie_name(settings: SettingsDep) -> str:
    if settings.dashboard_origin.scheme == "https":
        return "__Host-wi_session"
    return "wi_session"


def require_dashboard_origin(request: Request, settings: SettingsDep) -> None:
    if request.headers.get("origin") != str(settings.dashboard_origin).rstrip("/"):
        raise HTTPException(status_code=403, detail="Unexpected dashboard origin")


async def find_session(
    request: Request, settings: SettingsDep, session: SessionDep
) -> BrowserSession | None:
    credential = request.cookies.get(cookie_name(settings))
    if not credential:
        return None
    return await session.scalar(
        select(BrowserSession).where(
            BrowserSession.credential_digest == credential_digest(credential),
            BrowserSession.expires_at > utc_now(),
        )
    )


OptionalBrowserSession = Annotated[BrowserSession | None, Depends(find_session)]


def require_session(browser_session: OptionalBrowserSession) -> BrowserSession:
    if browser_session is None:
        raise HTTPException(status_code=401, detail="Browser session required")
    return browser_session


OwnedSession = Annotated[BrowserSession, Depends(require_session)]


def owned_endpoint(browser_session: BrowserSession):
    return (
        Endpoint.owner_session_id == browser_session.id,
        Endpoint.expires_at > utc_now(),
    )


async def get_owned_capture(id, session: SessionDep, browser_session: OwnedSession):
    capture = await session.scalar(
        select(CapturedRequest)
        .join(Endpoint)
        .where(CapturedRequest.id == id, *owned_endpoint(browser_session))
    )
    if capture is None:
        raise HTTPException(status_code=404, detail="Request not found")
    return capture
