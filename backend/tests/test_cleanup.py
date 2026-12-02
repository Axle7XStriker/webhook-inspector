import asyncio
from uuid import UUID

from sqlmodel import select

from app.cleanup import purge_expired
from app.db import get_session_maker
from app.main import app
from app.models.endpoints import Endpoint
from app.models.requests import Replay, ReplayStatus
from app.models.requests import Request as CapturedRequest
from app.models.sessions import BrowserSession
from app.ownership import utc_now
from tests import test_route_contract
from tests.test_route_contract import create_endpoint

client = test_route_contract.client


async def test_cleanup_removes_expired_data_in_batches(client):
    first = await create_endpoint(client)
    second = await create_endpoint(client)
    live = await create_endpoint(client)

    async with get_session_maker()() as session:
        expired_owner = BrowserSession(
            credential_digest="expired-session",
            expires_at=utc_now(),
        )
        session.add(expired_owner)
        await session.flush()

        first_endpoint = await session.get(Endpoint, UUID(first["id"]))
        second_endpoint = await session.get(Endpoint, UUID(second["id"]))
        live_endpoint = await session.get(Endpoint, UUID(live["id"]))
        assert first_endpoint is not None
        assert second_endpoint is not None
        assert live_endpoint is not None

        first_endpoint.owner_session_id = expired_owner.id
        first_endpoint.expires_at = utc_now()
        second_endpoint.expires_at = utc_now()
        live_owner_id = live_endpoint.owner_session_id

        for endpoint in (first_endpoint, second_endpoint, live_endpoint):
            capture = CapturedRequest(
                endpoint_id=endpoint.id,
                method="POST",
                headers={},
                query_params={},
                content_type="application/json",
                body=b"{}",
            )
            session.add(capture)
            await session.flush()
            replay = Replay(
                request_id=capture.id,
                destination_url="https://example.com",
                status=ReplayStatus.SUCCESS,
                response_status=200,
                duration_ms=1,
                sent_at=utc_now(),
            )
            session.add(replay)
        live_capture_id = capture.id
        live_replay_id = replay.id
        await session.commit()

    assert await purge_expired(batch_size=1) == (1, 1)
    assert await purge_expired(batch_size=1) == (0, 0)

    async with get_session_maker()() as session:
        assert (await session.scalars(select(Endpoint.id))).all() == [UUID(live["id"])]
        assert (await session.scalars(select(CapturedRequest.id))).all() == [
            live_capture_id
        ]
        assert (await session.scalars(select(Replay.id))).all() == [live_replay_id]
        assert (await session.scalars(select(BrowserSession.id))).all() == [
            live_owner_id
        ]


async def test_lifespan_runs_cleanup_when_enabled(client, monkeypatch):
    endpoint = await create_endpoint(client)
    endpoint_id = UUID(endpoint["id"])
    async with get_session_maker()() as session:
        row = await session.get(Endpoint, endpoint_id)
        assert row is not None
        row.expires_at = utc_now()
        await session.commit()

    monkeypatch.setenv("CLEANUP_INTERVAL_SECONDS", "86400")
    async with app.router.lifespan_context(app):
        async with asyncio.timeout(5):
            while True:
                async with get_session_maker()() as session:
                    if await session.get(Endpoint, endpoint_id) is None:
                        break
                await asyncio.sleep(0.01)
