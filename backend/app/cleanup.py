"""Purge expired webhook data from the SQLite database."""

import asyncio

from sqlalchemy import delete
from sqlmodel import select

from app.db import get_engine, get_session_maker
from app.models import BrowserSession, Endpoint
from app.ownership import utc_now


async def purge_expired(*, batch_size: int = 100) -> tuple[int, int]:
    if batch_size < 1:
        raise ValueError("Batch size must be positive")

    cutoff = utc_now()
    expired_endpoints = (
        select(Endpoint.id)
        .where(Endpoint.expires_at <= cutoff)
        .order_by(Endpoint.expires_at, Endpoint.id)
        .limit(batch_size)
    )
    has_endpoints = (
        select(Endpoint.id)
        .where(Endpoint.owner_session_id == BrowserSession.id)
        .exists()
    )
    expired_sessions = (
        select(BrowserSession.id)
        .where(BrowserSession.expires_at <= cutoff, ~has_endpoints)
        .order_by(BrowserSession.expires_at, BrowserSession.id)
        .limit(batch_size)
    )

    endpoints_removed = sessions_removed = 0
    while True:
        async with get_session_maker().begin() as db:
            endpoints = (
                await db.scalars(
                    delete(Endpoint)
                    .where(Endpoint.id.in_(expired_endpoints))
                    .returning(Endpoint.id)
                )
            ).all()
            sessions = (
                await db.scalars(
                    delete(BrowserSession)
                    .where(BrowserSession.id.in_(expired_sessions))
                    .returning(BrowserSession.id)
                )
            ).all()
        if not endpoints and not sessions:
            return endpoints_removed, sessions_removed
        endpoints_removed += len(endpoints)
        sessions_removed += len(sessions)


async def main() -> None:
    try:
        endpoints, sessions = await purge_expired()
        print(f"Removed {endpoints} expired endpoints and {sessions} expired sessions.")
    finally:
        await get_engine().dispose()


if __name__ == "__main__":
    asyncio.run(main())
