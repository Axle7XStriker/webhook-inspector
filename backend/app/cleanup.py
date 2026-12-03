"""Purge expired webhook data from the PostgreSQL database."""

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
    expired_sessions = (
        select(BrowserSession.id)
        .where(BrowserSession.expires_at <= cutoff)
        .order_by(BrowserSession.expires_at, BrowserSession.id)
        .limit(batch_size)
    )

    async def delete_batches(statement) -> int:
        removed = 0
        while True:
            async with get_session_maker().begin() as db:
                deleted = (await db.scalars(statement)).all()
            if not deleted:
                return removed
            removed += len(deleted)

    sessions_removed = await delete_batches(
        delete(BrowserSession)
        .where(BrowserSession.id.in_(expired_sessions))
        .returning(BrowserSession.id)
    )
    endpoints_removed = await delete_batches(
        delete(Endpoint)
        .where(Endpoint.id.in_(expired_endpoints))
        .returning(Endpoint.id)
    )
    return endpoints_removed, sessions_removed


async def main() -> None:
    try:
        endpoints, sessions = await purge_expired()
        print(
            f"Removed {sessions} expired sessions and {endpoints} remaining expired endpoints."
        )
    finally:
        await get_engine().dispose()


if __name__ == "__main__":
    asyncio.run(main())
