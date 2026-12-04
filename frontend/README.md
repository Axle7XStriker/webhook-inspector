# Webhook Inspector (frontend)

The Next.js dashboard creates named endpoints, polls for new captures on the selected endpoint, and displays request details. You can filter captures by method or request ID and edit a replay draft before sending it.

## Run locally

Use Node.js 22, as pinned in [`.nvmrc`](.nvmrc). Start the [FastAPI backend](../backend/README.md#run-locally) and run these commands from `frontend/`.

```sh
npm ci
npm run dev
```

Open [the dashboard](http://127.0.0.1:3000). Use the exact origin configured as `DASHBOARD_ORIGIN` in FastAPI. The default uses `127.0.0.1`.

## Configuration

For overrides, copy [`.env.example`](.env.example) to `.env.local` and set the values you need.

| Variable | Default | Purpose |
| --- | --- | --- |
| `BACKEND_ORIGIN` | `http://127.0.0.1:8000` | FastAPI origin for Next.js rewrites. |
| `GIT_SHA` | `dev` | Build label in `GET /api/health`. |
| `APP_ENV` | `local` | Environment label in `GET /api/health`. |

The browser calls relative `/api` URLs. Next.js rewrites the endpoint, request detail, and replay routes to FastAPI. The browser stores the session cookie on the dashboard origin. Webhook senders post directly to FastAPI.

## Source layout

| Path | Responsibility |
| --- | --- |
| [`src/app/page.tsx`](src/app/page.tsx) | Dashboard and endpoint selection. |
| [`src/app/endpoints.tsx`](src/app/endpoints.tsx) | Endpoint creation and saved endpoint list. |
| [`src/app/requests.tsx`](src/app/requests.tsx) | Capture polling, inspection, and the replay form. |
| [`src/lib/api.ts`](src/lib/api.ts) | Dashboard API client and replay draft parsing. |

## Verify

With Next.js running, `curl --fail-with-body http://127.0.0.1:3000/api/health` checks the Next.js health route. To check the backend connection and browser session, create an endpoint in the dashboard, reload the page, and confirm the endpoint still appears.

Run the frontend checks from `frontend/`.

```sh
npm test
npm run lint
npm run typecheck
npm run build
```
