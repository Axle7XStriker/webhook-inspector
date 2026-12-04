# Webhook Inspector backend

FastAPI manages browser sessions, creates webhook endpoints, captures JSON requests, and sends replays. PostgreSQL stores sessions, endpoints, captures, and replay outcomes.

## Run locally

Use Python 3.12, as pinned in [`.python-version`](.python-version), and install `uv`. Run these commands from `backend/`.

```sh
uv sync --locked
cp .env.example .env
uv run python -c 'import base64, json, secrets; print(json.dumps({"v1": base64.urlsafe_b64encode(secrets.token_bytes(32)).decode()}))'
```

Set `DATABASE_URL` in `.env` and replace the sample `WEBHOOK_TOKEN_KEYS` value with the generated JSON. Keep the same key across restarts so the dashboard can recover existing webhook URLs. PostgreSQL must be reachable at startup, and the role must be able to create tables. Keep TLS options supplied by your database provider.

```sh
uv run uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Check liveness with `curl --fail-with-body http://127.0.0.1:8000/health`. Browse the [interactive API reference](http://127.0.0.1:8000/docs) while the backend runs.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Required | PostgreSQL connection URL. |
| `WEBHOOK_TOKEN_KEYS` | Empty map | JSON object mapping key IDs to base64url-encoded 32-byte keys. Endpoint creation requires the active key. |
| `WEBHOOK_TOKEN_KEY_ID` | `v1` | Key ID used for new endpoints. |
| `WEBHOOK_PUBLIC_ORIGIN` | `http://127.0.0.1:8000` | Origin in generated webhook URLs. |
| `DASHBOARD_ORIGIN` | `http://127.0.0.1:3000` | Exact browser origin required for endpoint creation and replay. |
| `CLEANUP_INTERVAL_SECONDS` | `0` locally, `86400` in Docker | Seconds between sweeps. Set to zero to disable periodic cleanup. |
| `GIT_SHA` | `dev` | Build label returned by `GET /health`. |
| `APP_ENV` | `local` | Environment label returned by `GET /health`. |

The example environment file sets placeholders for `GIT_SHA` and `APP_ENV`. Change or remove them to use meaningful health labels.

## API routes

| Method and FastAPI path | Behavior |
| --- | --- |
| `GET /health` | Return liveness and build metadata. |
| `POST /api/endpoints/` | Create an endpoint from `{"name":"Example"}`. Return HTTP 201 with the webhook URL and expiry. Set the session cookie when creating or extending a session. |
| `GET /api/endpoints/` | List endpoints owned by the current browser session. Return an empty array without a valid session. |
| `POST /webhook/{token}` | Accept UTF-8 JSON up to 1 MiB. Return HTTP 200 with `{"status":"received"}` after committing the capture. |
| `GET /api/endpoints/{id}/requests` | List capture IDs, methods, and timestamps for an owned endpoint. |
| `GET /api/requests/{id}` | Return the owned capture, including its body as UTF-8 text. |
| `POST /api/requests/{id}/replay` | Send the stored request or an edited draft to a public HTTP or HTTPS destination and return the saved outcome. |

Next.js maps the browser's `/api/endpoints` path to FastAPI's trailing-slash route. Capture returns HTTP 404 for unknown, inactive, or expired endpoints, 413 for an oversized body, 415 for an unsupported or missing content type, and 400 for malformed JSON.

## Retention and deployment

Endpoints expire after seven days. Browser sessions last 30 days and can be extended during endpoint creation to cover the new endpoint's full lifetime. Cleanup deletes expired sessions first, then expired endpoints on remaining sessions. Foreign-key cascades remove dependent captures and replay outcomes.

The Docker image runs one Uvicorn worker and disables access logs. When periodic cleanup is enabled, the worker runs a sweep after startup and waits the configured interval between sweeps. You can also run a sweep against an initialized database from `backend/`.

```sh
uv run --locked python -m app.cleanup
```

The command can run again after an interruption. The endpoint count includes only endpoints deleted directly. Deleting an expired session also deletes its endpoints through a foreign-key cascade.

Store token keys in the backend host's environment. For rotation, add the new key to the map and set `WEBHOOK_TOKEN_KEY_ID` to its ID. Keep the previous key until endpoints encrypted with it expire. Keep the webhook origin stable while issued URLs are in use and keep token-bearing paths and cookie headers out of ingress logs.

## Run tests

Set `TEST_DATABASE_URL` to a direct `postgresql://` URL for a disposable database. The test role needs permission to create schemas. The integration tests use temporary schemas and drop them at teardown.

```sh
make test
make lint
```
