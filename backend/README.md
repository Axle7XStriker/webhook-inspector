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

None are required to start the server. Set `WEBHOOK_PUBLIC_ORIGIN` to the
externally reachable FastAPI origin when deploying. It defaults to
`http://127.0.0.1:8000` for local development. Copy `.env.example` to `.env` to
set local values.

## Webhook capture

Send a POST to the URL returned by endpoint creation. The URL uses
`/webhook/{token}` and accepts UTF-8 JSON bodies up to 1 MiB. Set
`Content-Type: application/json`. The route returns HTTP 400 for malformed
JSON, HTTP 415 for a missing or unsupported content type, and HTTP 413 for a
body over 1 MiB. Request details include `body_encoding`, which is `utf-8`
for text or `base64` for binary bodies in existing captures.

## Setup and usage

- With uv, from the directory that contains `pyproject.toml` and `main.py`:

```sh
uv sync
uv run uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

- With pip instead of uv:

```sh
python3 -m venv .venv
source .venv/bin/activate
pip install "fastapi>=0.162" "uvicorn[standard]>=0.54"
uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

The server listens on `http://127.0.0.1:8000`. Interactive API docs are available at `http://127.0.0.1:8000/docs`.

## Verify

With the server running:

```sh
curl -s http://127.0.0.1:8000/
```

Expected response:

```json
{"message":"ok"}
```

## Deps overview

**Runtime**
- `fastapi`, `uvicorn[standard]` — web framework + ASGI server
- `pydantic-settings` — load settings from `.env`

**Dev**
- `pytest`, `pytest-asyncio`, `httpx` — tests + async fixtures + TestClient
- `ruff` — lint + format (replaces black/isort/flake8/pyupgrade)
