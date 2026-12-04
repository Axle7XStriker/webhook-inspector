# Webhook Inspector

Webhook Inspector captures incoming webhook requests so you can inspect what a sender delivered and replay the event to a public HTTP or HTTPS test receiver. Create a named endpoint in the dashboard, copy its URL into your sender, and watch requests appear in the browser. Endpoint access follows the browser session that created it, and each endpoint expires after seven days.

## Run locally

Use Python 3.12 with `uv`, Node.js 22 with npm, and a PostgreSQL database that the backend can create tables in.

1. Copy `backend/.env.example` to `backend/.env`. Set `DATABASE_URL` and generate a stable `WEBHOOK_TOKEN_KEYS` value. [Backend configuration and startup](backend/README.md#run-locally)
2. Start FastAPI on `127.0.0.1:8000`.

   ```sh
   cd backend
   uv sync --locked
   uv run uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
   ```

3. In a second terminal at the repository root, start Next.js.

   ```sh
   cd frontend
   npm ci
   npm run dev
   ```

4. Open [the local dashboard](http://127.0.0.1:3000), create an endpoint, select it from the Endpoint dropdown, and paste its capture URL into the command below.

   ```sh
   curl --fail-with-body 'http://127.0.0.1:8000/webhook/<token>' \
     -H 'Content-Type: application/json' \
     -d '{"event":"example.created"}'
   ```

5. Select the capture in the dashboard. Inspect the request, then enter the URL of a public test receiver you control to try a replay. You can edit the replay draft before sending it.

External webhook providers need a reachable HTTPS webhook URL. The local loopback URL works for senders on your machine.

## Architecture

```mermaid
flowchart LR
    Browser["Browser dashboard"] -->|Same-origin dashboard API| Next["Next.js"]
    Next -->|API rewrites| API["FastAPI"]
    Sender["Webhook sender"] -->|POST webhook URL| API
    API -->|Sessions, endpoints, captures, replays| DB[("PostgreSQL")]
    API -->|HTTP or HTTPS replay| Target["Public test receiver"]
```

## Demo

https://github.com/user-attachments/assets/f2b8e285-3c94-41fa-ba8f-a8c5927cc5ef



- [FastAPI configuration, API reference, and tests](backend/README.md)
- [Next.js configuration and tests](frontend/README.md)
- [License](LICENSE)
