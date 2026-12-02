# Webhook Inspector

A FASTAPI backend that serves APIs, receive webhooks, persist records, execute replays.

## Project structure

```
backend/
├── .env.example            # env-var doc; copy to .env for local dev
├── .python-version         # 3.12 — uv reads this
├── Makefile                # install / lint / format / test / dev
├── README.md
├── pyproject.toml          # Python version and dependencies
├── uv.lock                 # locked dependency versions for uv
├── app/
│   ├── __init__.py
│   └── main.py             # FastAPI app and example `GET /` route
└── tests/
    ├── __init__.py
    └── test_smoke.py       # smoke test: app import works
```

## Prerequisites

- Python 3.11 or later
- [uv](https://docs.astral.sh/uv/) (used below), or pip in a virtualenv

## Environment variables

Copy `.env.example` to `.env` for local configuration. Set `DATABASE_URL`
to a PostgreSQL connection string. For Neon, use the direct connection string
from the Connect dialog and keep its TLS parameters. The role must be able to
create tables in the database.

Set `WEBHOOK_TOKEN_KEYS` to a JSON object that maps each key ID to a
base64url-encoded 32-byte key.
`WEBHOOK_TOKEN_KEY_ID` selects the key for new endpoints and defaults to `v1`.
Generate a local value and save it as `WEBHOOK_TOKEN_KEYS` in `.env` so it survives restarts.

```sh
python3 -c 'import base64, json, secrets; print(json.dumps({"v1": base64.urlsafe_b64encode(secrets.token_bytes(32)).decode()}))'
```

`WEBHOOK_PUBLIC_ORIGIN` defaults to `http://127.0.0.1:8000`. Set
`DASHBOARD_ORIGIN` to the origin you open in the browser.

## Webhook capture

Send a POST to the URL returned by endpoint creation. The URL uses
`/webhook/{token}` and accepts UTF-8 JSON bodies up to 1 MiB. Set
`Content-Type: application/json`. The route returns HTTP 400 for malformed
JSON, HTTP 415 for a missing or unsupported content type, and HTTP 413 for a
body over 1 MiB. Request details include `body_encoding`, which is `utf-8`
for text or `base64` for binary bodies in existing captures.

## Setup and usage

- With uv, from the directory that contains `pyproject.toml`:

```sh
uv sync
uv run uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

- With pip instead of uv:

```sh
python3 -m venv .venv
source .venv/bin/activate
pip install .
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

The server listens on `http://127.0.0.1:8000`. Interactive API docs are available at `http://127.0.0.1:8000/docs`.

## Verify

With the server running:

```sh
curl -s http://127.0.0.1:8000/health
```

Expected response:

```json
{"status":"ok","version":"dev","env":"local"}
```

## First deployment

Create an empty Neon database and store its direct connection string as
`DATABASE_URL` in the backend host’s secrets. Run one FastAPI worker for the
first startup. FastAPI creates the schema before serving requests. On
Railway, the container uses `PORT` and needs no persistent volume.

- Use HTTPS for both public origins. Set `DASHBOARD_ORIGIN` to the exact HTTPS
  dashboard origin and point `WEBHOOK_PUBLIC_ORIGIN` at the HTTPS webhook
  hostname. Keep the webhook origin stable while issued endpoints are live.
- Route public traffic on the webhook hostname to `POST /webhook/{token}`
  only. Let Next.js reach FastAPI privately for dashboard APIs. Bypass
  shared caching for those API routes. [Frontend deployment setup](../frontend/README.md#deployment)
- Set per-client rate limits at ingress for endpoint creation, webhook
  intake, and replay. Verify that exceeding each limit returns `429`.
- Store `WEBHOOK_TOKEN_KEYS` in the host’s secret configuration. To rotate
  keys, add the new key to the map and set `WEBHOOK_TOKEN_KEY_ID` to its ID.
  Keep the previous entry until all endpoints encrypted with it expire.
- Redact cookie headers and webhook tokens from ingress logs. Configure
  Uvicorn with `--no-access-log` where request paths would otherwise be
  logged.

### Expired data cleanup

Run this command from `backend/` on the FastAPI host after the first startup
has created the schema.

```sh
uv run --locked python -m app.cleanup
```

Schedule it hourly with the same working directory and `DATABASE_URL` as
FastAPI. The job deletes expired sessions first. PostgreSQL cascades those
deletions through endpoints, captures, and replays. Endpoint creation
extends a session when necessary to preserve each endpoint’s full seven
days. The job then deletes expired endpoints from sessions that remain.

Each batch limits the directly selected sessions or endpoints. Cascades can
remove more rows. The command reports deleted sessions and endpoints
removed by the second sweep. It can be rerun after an interruption.

### Release smoke test

1. Open the dashboard in a fresh browser profile. Create an endpoint,
   reload, and check its name, URL, and status. Restart FastAPI and verify
   that the endpoint survives.
2. Open the dashboard in a second profile and verify that its list is
   empty. Send sample JSON to the endpoint URL from an external client.
   Check that the capture appears in the first profile.
3. In a disposable staging database, set the test endpoint’s expiry in
   the past. Confirm that webhook intake returns `404` before cleanup.
   Run cleanup twice. Confirm that the expired endpoint, its captures, and
   replay records are gone, that live rows survive, and that the second run
   reports zero deletions.

## Run backend tests

Set `TEST_DATABASE_URL` to a standard `postgresql://` URL for a disposable
PostgreSQL database, then run `make test` from `backend/`. Use a direct
connection. The test role needs permission to create schemas. The route and
cleanup tests each create a temporary schema and drop it at teardown.

## Deps overview

**Runtime**
- `fastapi`, `uvicorn[standard]` — web framework + ASGI server
- `pydantic-settings` — load settings from `.env`

**Dev**
- `pytest`, `pytest-asyncio`, `httpx` — tests + async fixtures + TestClient
- `ruff` — lint + format (replaces black/isort/flake8/pyupgrade)
