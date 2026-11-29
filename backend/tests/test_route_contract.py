"""Tests to verify the backend routes contract."""

import hashlib
import socket
from base64 import b64decode
from datetime import datetime
from urllib.parse import urlsplit
from uuid import UUID, uuid4

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_engine, get_session_maker
from app.main import app
from app.models.endpoints import Endpoint
from app.models.requests import Replay
from app.models.requests import Request as CapturedRequest

ENDPOINTS = "/api/endpoints/"
JSON_HEADERS = {"Content-Type": "application/json"}
BODY = b'{"event":  "created"}\n'


@pytest.fixture
async def client(tmp_path, monkeypatch):
    monkeypatch.setenv(
        "DATABASE_URL", f"sqlite+aiosqlite:///{tmp_path / 'contract.db'}"
    )
    get_session_maker.cache_clear()
    get_engine.cache_clear()
    engine = get_engine()
    try:
        async with app.router.lifespan_context(app):
            transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
            async with httpx.AsyncClient(
                transport=transport,
                base_url="http://testserver",
                follow_redirects=False,
            ) as client:
                yield client
    finally:
        await engine.dispose()
        get_session_maker.cache_clear()
        get_engine.cache_clear()


async def create_endpoint(client):
    response = await client.post(ENDPOINTS)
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


async def test_endpoint_persists_only_a_hash_of_the_token(client):
    endpoint = await create_endpoint(client)
    token = webhook_path(endpoint).rsplit("/", 1)[-1]

    async def stored_hash():
        async with get_session_maker()() as session:
            row = await session.get(Endpoint, UUID(endpoint["id"]))
            return row.token_hash

    # Check the stored representation because database disclosure is the threat.
    assert await stored_hash() == hashlib.sha256(token.encode()).hexdigest()


async def test_documented_ingress_path_accepts_webhooks(client):
    endpoint = await create_endpoint(client)
    token = webhook_path(endpoint).rsplit("/", 1)[-1]
    response = await client.post(
        f"/webhook/{token}", content=BODY, headers=JSON_HEADERS
    )
    assert response.status_code == 200, response.text


async def test_oversized_capture_is_rejected_without_persistence(client):
    endpoint = await create_endpoint(client)
    # The design leaves the cap open. Use a finite 2 MiB acceptance probe.
    response = await client.post(
        webhook_path(endpoint),
        content=b"x" * (2 * 1024 * 1024),
        headers={"Content-Type": "text/plain"},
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
        first["id"]: {
            "id": first["id"],
            "created_at": first["created_at"],
            "is_active": True,
        },
        second["id"]: {
            "id": second["id"],
            "created_at": second["created_at"],
            "is_active": False,
        },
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
    ("body", "content_type", "params"),
    [
        pytest.param(BODY, "application/json", {"source": "contract"}, id="query"),
        pytest.param(b"{invalid json", "application/json", {}, id="malformed-json"),
        pytest.param(b"opaque text\n", "text/plain", {}, id="plain-text"),
    ],
)
async def test_acknowledged_capture_can_be_inspected(
    client, body, content_type, params
):
    endpoint = await create_endpoint(client)
    response = await client.post(
        webhook_path(endpoint),
        params=params,
        content=body,
        headers={"Content-Type": content_type, "X-Delivery-Id": "contract-event"},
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
    assert detail["content_type"] == content_type
    assert detail["body"].encode("utf-8") == body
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
    response = await client.get(f"/api/requests/{uuid4()}")
    assert response.status_code == 404, response.text


async def test_request_detail_rejects_malformed_id(client):
    response = await client.get("/api/requests/invalid-id")
    assert response.status_code == 422, response.text


async def test_replay_rejects_unknown_request(client, blocked_egress):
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


async def test_capture_without_content_type_can_be_inspected_losslessly(client):
    endpoint = await create_endpoint(client)
    body = b"\xff\xfe raw"
    capture = await client.post(webhook_path(endpoint), content=body)
    assert capture.status_code == 200, capture.text
    response = await client.get(f"{ENDPOINTS}{endpoint['id']}/requests")
    assert response.status_code == 200, response.text
    (record,) = response.json()["requests"]
    response = await client.get(f"/api/requests/{record['id']}")
    assert response.status_code == 200, response.text
    detail = response.json()
    assert detail["content_type"] == "application/octet-stream"
    assert detail["body_encoding"] == "base64"
    assert b64decode(detail["body"], validate=True) == body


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
