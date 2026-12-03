"""Tests to verify the backend routes contract."""

import hashlib
import os
import socket
from datetime import UTC, datetime, timedelta
from urllib.parse import urlsplit
from uuid import UUID, uuid4

import httpx
import pytest
from psycopg import AsyncConnection, sql
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

from app.db import get_engine, get_session_maker
from app.main import app
from app.models.endpoints import Endpoint
from app.models.requests import Replay
from app.models.requests import Request as CapturedRequest
from app.models.sessions import BrowserSession

ENDPOINTS = "/api/endpoints/"
JSON_HEADERS = {"Content-Type": "application/json"}
BODY = b'{"event":  "created"}\n'


@pytest.fixture
async def client(monkeypatch):
    test_url = os.environ.get("TEST_DATABASE_URL")
    if not test_url:
        pytest.fail("Set TEST_DATABASE_URL to a disposable PostgreSQL database.")

    schema = f"test_{uuid4().hex}"
    url = make_url(test_url)
    options = f"{url.query.get('options', '')} -csearch_path={schema}".strip()
    monkeypatch.setenv(
        "DATABASE_URL",
        url.update_query_dict({"options": options}).render_as_string(
            hide_password=False
        ),
    )
    monkeypatch.setenv("CLEANUP_INTERVAL_SECONDS", "0")
    monkeypatch.setenv("DASHBOARD_ORIGIN", "https://testserver")
    monkeypatch.setenv(
        "WEBHOOK_TOKEN_KEYS", '{"v1":"dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHQ="}'
    )
    schema_identifier = sql.Identifier(schema)
    async with await AsyncConnection.connect(test_url, autocommit=True) as admin:
        await admin.execute(sql.SQL("CREATE SCHEMA {}").format(schema_identifier))
        get_session_maker.cache_clear()
        get_engine.cache_clear()
        try:
            async with app.router.lifespan_context(app):
                transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
                async with httpx.AsyncClient(
                    transport=transport,
                    base_url="https://testserver",
                    headers={"Origin": "https://testserver"},
                    follow_redirects=False,
                ) as client:
                    yield client
        finally:
            await get_engine().dispose()
            get_session_maker.cache_clear()
            get_engine.cache_clear()
            await admin.execute(
                sql.SQL("DROP SCHEMA {} CASCADE").format(schema_identifier)
            )


async def create_endpoint(client):
    response = await client.post(ENDPOINTS, json={"name": " Order events "})
    assert response.json().get("name") == "Order events", response.text
    assert response.status_code == 201, response.text
    return response.json()


def webhook_path(endpoint):
    return urlsplit(endpoint["webhook_url"]).path


@pytest.fixture
async def captured_request(client):
    endpoint = await create_endpoint(client)

    async def seed():
        async with get_session_maker()() as session:
            capture = CapturedRequest(
                endpoint_id=UUID(endpoint["id"]),
                method="POST",
                headers={"content-type": "application/json"},
                query_params={"source": "seed"},
                content_type="application/json",
                body=BODY,
            )
            session.add(capture)
            await session.commit()
            return capture.id

    # Seed inspection and replay independently of the ingestion route.
    return endpoint, await seed()


@pytest.fixture
def blocked_egress(monkeypatch):
    attempts = []

    async def reject_egress(transport, request):
        attempts.append(request.url)
        raise AssertionError("Replay attempted outbound HTTP during validation")

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", reject_egress)
    yield attempts
    assert not attempts


async def test_health_reports_configured_build(client, monkeypatch):
    monkeypatch.setenv("GIT_SHA", "contract-build")
    monkeypatch.setenv("APP_ENV", "contract-test")
    response = await client.get("/health")
    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "version": "contract-build",
        "env": "contract-test",
    }


async def test_create_endpoints_returns_distinct_active_endpoints(client):
    first = await create_endpoint(client)
    second = await create_endpoint(client)
    assert UUID(first["id"]) != UUID(second["id"])
    assert webhook_path(first) != webhook_path(second)
    for endpoint in (first, second):
        assert webhook_path(endpoint).rsplit("/", 1)[-1]
        assert endpoint["is_active"] is True
        datetime.fromisoformat(endpoint["created_at"])


async def test_endpoint_name_rejects_nul(client):
    response = await client.post(ENDPOINTS, json={"name": "Order\x00events"})
    assert response.status_code == 422, response.text
    assert "set-cookie" not in response.headers


async def test_endpoint_persists_hash_and_ciphertext_of_the_token(client):
    endpoint = await create_endpoint(client)
    token = webhook_path(endpoint).rsplit("/", 1)[-1]

    async def stored_hash():
        async with get_session_maker()() as session:
            row = await session.get(Endpoint, UUID(endpoint["id"]))
            return row.token_hash, row.token_ciphertext

    # Check the stored representation because database disclosure is the threat.
    digest, ciphertext = await stored_hash()
    assert digest == hashlib.sha256(token.encode()).hexdigest()
    assert token not in ciphertext


async def test_documented_ingress_path_accepts_webhooks(client):
    endpoint = await create_endpoint(client)
    token = webhook_path(endpoint).rsplit("/", 1)[-1]
    response = await client.post(
        f"/webhook/{token}", content=BODY, headers=JSON_HEADERS
    )
    assert response.status_code == 200, response.text


async def test_oversized_capture_is_rejected_without_persistence(client):
    endpoint = await create_endpoint(client)
    # Use valid JSON so the response tests the size limit alone.
    response = await client.post(
        webhook_path(endpoint),
        content=b'{"event":"' + b"x" * (2 * 1024 * 1024) + b'"}',
        headers=JSON_HEADERS,
    )
    assert response.status_code == 413, response.text
    assert (await client.get(f"{ENDPOINTS}{endpoint['id']}/requests")).json() == {
        "requests": []
    }


async def test_list_endpoints_returns_created_endpoint_records(client):
    first = await create_endpoint(client)
    second = await create_endpoint(client)
    async with get_session_maker()() as session:
        row = await session.get(Endpoint, UUID(second["id"]))
        row.is_active = False
        await session.commit()

    response = await client.get(ENDPOINTS)
    assert response.status_code == 200, response.text
    assert isinstance(response.json(), list)
    records = {record["id"]: record for record in response.json()}
    assert records == {
        first["id"]: first,
        second["id"]: {**second, "is_active": False},
    }


async def test_list_endpoints_returns_empty_array(client):
    response = await client.get(ENDPOINTS)
    assert response.status_code == 200, response.text
    assert response.json() == []


async def test_unknown_webhook_token_is_rejected(client):
    endpoint = await create_endpoint(client)
    response = await client.post(
        "/webhook/unknown-contract-token", content=BODY, headers=JSON_HEADERS
    )
    assert response.status_code == 404, response.text
    assert (await client.get(f"{ENDPOINTS}{endpoint['id']}/requests")).json() == {
        "requests": []
    }


async def test_inactive_endpoint_does_not_accept_webhooks(client):
    endpoint = await create_endpoint(client)

    async def deactivate():
        async with get_session_maker()() as session:
            row = await session.get(Endpoint, UUID(endpoint["id"]))
            row.is_active = False
            await session.commit()

    await deactivate()
    response = await client.post(
        webhook_path(endpoint), content=BODY, headers=JSON_HEADERS
    )
    assert response.status_code in {403, 404, 410}, response.text
    assert (await client.get(f"{ENDPOINTS}{endpoint['id']}/requests")).json() == {
        "requests": []
    }


@pytest.mark.parametrize(
    ("body", "headers", "expected_statuses"),
    [
        pytest.param(b"{invalid json", JSON_HEADERS, {400, 422}, id="malformed-json"),
        pytest.param(
            b"opaque text\n", {"Content-Type": "text/plain"}, {415}, id="plain-text"
        ),
        pytest.param(b"\xff\xfe raw", {}, {415}, id="missing-content-type"),
    ],
)
async def test_invalid_payload_is_rejected_without_persistence(
    client, body, headers, expected_statuses
):
    endpoint = await create_endpoint(client)
    response = await client.post(webhook_path(endpoint), content=body, headers=headers)
    assert response.status_code in expected_statuses, response.text

    response = await client.get(f"{ENDPOINTS}{endpoint['id']}/requests")
    assert response.status_code == 200, response.text
    assert response.json() == {"requests": []}


async def test_acknowledged_capture_can_be_inspected(client):
    endpoint = await create_endpoint(client)
    params = {"source": "contract", "escaped": "left\x00right"}
    response = await client.post(
        webhook_path(endpoint),
        params=params,
        content=BODY,
        headers={**JSON_HEADERS, "X-Delivery-Id": "contract-event"},
    )
    assert response.status_code == 200, response.text

    response = await client.get(f"{ENDPOINTS}{endpoint['id']}/requests")
    assert response.status_code == 200, response.text
    (summary,) = response.json()["requests"]
    assert summary["method"] == "POST"

    response = await client.get(f"/api/requests/{summary['id']}")
    assert response.status_code == 200, response.text
    detail = response.json()
    assert detail["id"] == summary["id"]
    assert detail["endpoint_id"] == endpoint["id"]
    assert detail["method"] == "POST"
    assert detail["headers"]["x-delivery-id"] == "contract-event"
    assert detail["query_params"] == params
    assert detail["content_type"] == "application/json"
    assert detail["body"].encode("utf-8") == BODY
    assert detail["received_at"] == summary["received_at"]


async def test_failed_capture_is_not_acknowledged_or_disclosed(client, monkeypatch):
    endpoint = await create_endpoint(client)
    internal_detail = "contract private storage error"

    async def fail_commit(session):
        raise RuntimeError(internal_detail)

    monkeypatch.setattr(AsyncSession, "commit", fail_commit)
    response = await client.post(
        webhook_path(endpoint), content=BODY, headers=JSON_HEADERS
    )
    assert 500 <= response.status_code < 600, response.text
    assert (await client.get(f"{ENDPOINTS}{endpoint['id']}/requests")).json() == {
        "requests": []
    }
    assert internal_detail not in response.text


async def test_request_list_is_scoped_to_its_endpoint(client, captured_request):
    endpoint, request_id = captured_request
    other = await create_endpoint(client)
    own = await client.get(f"{ENDPOINTS}{endpoint['id']}/requests")
    unrelated = await client.get(f"{ENDPOINTS}{other['id']}/requests")
    assert own.status_code == unrelated.status_code == 200
    assert [row["id"] for row in own.json()["requests"]] == [str(request_id)]
    assert unrelated.json() == {"requests": []}


async def test_request_detail_returns_original_capture(client, captured_request):
    endpoint, request_id = captured_request
    response = await client.get(f"/api/requests/{request_id}")
    assert response.status_code == 200, response.text
    detail = response.json()
    assert detail["id"] == str(request_id)
    assert detail["endpoint_id"] == endpoint["id"]
    assert detail["method"] == "POST"
    assert detail["content_type"] == "application/json"
    assert detail["headers"]["content-type"] == "application/json"
    assert detail["query_params"] == {"source": "seed"}
    assert detail["body"].encode("utf-8") == BODY
    datetime.fromisoformat(detail["received_at"])


async def test_request_detail_rejects_unknown_id(client):
    await create_endpoint(client)
    response = await client.get(f"/api/requests/{uuid4()}")
    assert response.status_code == 404, response.text


async def test_request_detail_rejects_malformed_id(client):
    await create_endpoint(client)
    response = await client.get("/api/requests/invalid-id")
    assert response.status_code == 422, response.text


async def test_replay_rejects_unknown_request(client, blocked_egress):
    await create_endpoint(client)
    response = await client.post(f"/api/requests/{uuid4()}/replay", json={})
    # A typed replay body may be validated before resolving the request ID.
    assert response.status_code in {404, 422}, response.text


@pytest.mark.parametrize(
    "payload",
    [
        pytest.param({}, id="missing-destination"),
        pytest.param({"destination_url": ""}, id="empty-destination"),
        pytest.param({"destination_url": "ftp://example.invalid/event"}, id="non-http"),
    ],
)
async def test_replay_rejects_invalid_destination(
    client, captured_request, blocked_egress, payload
):
    _, request_id = captured_request
    response = await client.post(f"/api/requests/{request_id}/replay", json=payload)
    assert response.status_code in {400, 422}, response.text


async def test_generated_webhook_url_uses_public_backend_origin(client, monkeypatch):
    monkeypatch.setenv("WEBHOOK_PUBLIC_ORIGIN", "https://receiver.example.test")
    endpoint = await create_endpoint(client)
    url = urlsplit(endpoint["webhook_url"])
    assert (url.scheme, url.netloc) == ("https", "receiver.example.test")
    assert url.path.startswith("/webhook/")


@pytest.mark.parametrize("times_out", [False, True], ids=["delivered", "timeout"])
async def test_replay_returns_a_persisted_outcome(
    client, captured_request, monkeypatch, times_out
):
    _, request_id = captured_request
    host = "receiver.example.test"

    def resolve(name, port, *args, **kwargs):
        assert (name, port) == (host, 443)
        return [(socket.AF_INET, socket.SOCK_STREAM, 0, "", ("93.184.216.34", port))]

    async def receive(transport, request):
        assert request.method == "POST"
        assert request.headers["host"] == host
        assert request.url.host == "93.184.216.34"
        assert request.url.params["source"] == "seed"
        assert await request.aread() == BODY
        assert request.extensions["sni_hostname"] == host
        if times_out:
            raise httpx.ReadTimeout("receiver timed out", request=request)
        return httpx.Response(202)

    monkeypatch.setattr(socket, "getaddrinfo", resolve)
    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", receive)
    response = await client.post(
        f"/api/requests/{request_id}/replay",
        json={"destination_url": f"https://{host}/hooks"},
    )
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["original_request_id"] == str(request_id)
    assert result["status"] == ("failure" if times_out else "success")
    assert result["response_status"] == (None if times_out else 202)
    assert result["error_category"] == ("timeout" if times_out else None)
    assert result["duration_ms"] >= 0
    async with get_session_maker()() as session:
        stored = await session.get(Replay, UUID(result["id"]))
        assert stored is not None
        assert stored.request_id == request_id
        assert stored.status.value == result["status"]
        assert stored.response_status == result["response_status"]
        assert stored.error_category == result["error_category"]
        assert stored.duration_ms == result["duration_ms"]


async def test_replay_sends_edited_request_and_preserves_capture(
    client, captured_request, monkeypatch
):
    _, request_id = captured_request
    path = f"/api/requests/{request_id}"
    before = (await client.get(path)).json()
    sent = []

    async def receive(transport, request):
        sent.append(request)
        return httpx.Response(202)

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", receive)
    response = await client.post(
        f"{path}/replay",
        json={
            "destination_url": "https://93.184.216.34/events?destination=1",
            "request": {
                "method": "PATCH",
                "headers": {"content-type": "text/plain", "x-event": "updated"},
                "query_params": {"edited": "yes"},
                "body": "edited ☃",
            },
        },
    )

    assert response.status_code == 200, response.text
    assert len(sent) == 1
    request = sent[0]
    assert request.method == "PATCH"
    assert dict(request.url.params) == {"destination": "1", "edited": "yes"}
    assert request.headers["content-type"] == "text/plain"
    assert request.headers["x-event"] == "updated"
    assert await request.aread() == "edited ☃".encode()
    assert (await client.get(path)).json() == before


async def test_session_cookie_isolates_inspection_and_replay(
    client, captured_request, blocked_egress
):
    endpoint, request_id = captured_request
    async with httpx.AsyncClient(
        transport=client._transport, base_url=client.base_url, headers=client.headers
    ) as other:
        assert (await other.get(ENDPOINTS)).json() == []
        assert (await other.get(f"/api/requests/{request_id}")).status_code == 401
        foreign = await create_endpoint(other)
        assert (await other.get(ENDPOINTS)).json() == [foreign]
        assert (
            await other.get(f"{ENDPOINTS}{endpoint['id']}/requests")
        ).status_code == 404
        assert (await other.get(f"/api/requests/{request_id}")).status_code == 404
        response = await other.post(
            f"/api/requests/{request_id}/replay",
            json={"destination_url": "https://receiver.example.test/hooks"},
        )
        assert response.status_code == 404
    assert (await client.get(ENDPOINTS)).json() == [endpoint]


async def test_failed_create_does_not_issue_cookie(client):
    response = await client.post(
        ENDPOINTS, json={"name": "Test"}, headers={"Origin": "https://foreign.example"}
    )
    assert response.status_code == 403
    assert "set-cookie" not in response.headers
    response = await client.post(ENDPOINTS, json={"name": "  "})
    assert response.status_code == 422
    assert "set-cookie" not in response.headers
    async with get_session_maker()() as db:
        assert await db.scalar(select(BrowserSession)) is None


async def test_cookie_lifetime_and_renewal(client, monkeypatch):
    from app.routers import endpoints

    now = datetime(2030, 1, 1, tzinfo=UTC)
    monkeypatch.setattr(endpoints, "utc_now", lambda: now)
    first = await client.post(ENDPOINTS, json={"name": "First"})
    assert first.status_code == 201, first.text
    assert "Max-Age=2592000" in first.headers["set-cookie"]
    assert all(
        flag in first.headers["set-cookie"]
        for flag in ("Secure", "HttpOnly", "SameSite=lax")
    )
    cookie = client.cookies["__Host-wi_session"]
    async with get_session_maker()() as db:
        owner = await db.scalar(select(BrowserSession))
        assert owner.credential_digest == hashlib.sha256(cookie.encode()).hexdigest()
    second = await client.post(ENDPOINTS, json={"name": "Second"})
    assert second.status_code == 201
    assert "set-cookie" not in second.headers
    now += timedelta(days=25)
    assert "set-cookie" not in (await client.get(ENDPOINTS)).headers
    renewed = await client.post(ENDPOINTS, json={"name": "Renewed"})
    assert "Max-Age=2592000" in renewed.headers["set-cookie"]
    assert client.cookies["__Host-wi_session"] == cookie
    assert datetime.fromisoformat(renewed.json()["expires_at"]) == now + timedelta(
        days=7
    )


async def test_expiry_during_ingest_rejects_capture(client, monkeypatch):
    from app.routers import webhook

    endpoint = await create_endpoint(client)
    deadline = datetime.fromisoformat(endpoint["expires_at"])
    now = deadline - timedelta(seconds=1)
    monkeypatch.setattr(webhook, "utc_now", lambda: now)

    async def body():
        nonlocal now
        yield BODY
        now = deadline

    response = await client.post(
        webhook_path(endpoint), headers=JSON_HEADERS, content=body()
    )
    assert response.status_code == 404, response.text
    assert (await client.get(f"{ENDPOINTS}{endpoint['id']}/requests")).json() == {
        "requests": []
    }


async def test_tampered_token_fails_closed(client):
    endpoint = await create_endpoint(client)
    async with get_session_maker()() as db:
        row = await db.get(Endpoint, UUID(endpoint["id"]))
        key, payload = row.token_ciphertext.split(".")
        row.token_ciphertext = (
            key + "." + ("B" if payload[0] == "A" else "A") + payload[1:]
        )
        await db.commit()
    response = await client.get(ENDPOINTS)
    assert response.status_code == 503
    assert endpoint["webhook_url"] not in response.text
