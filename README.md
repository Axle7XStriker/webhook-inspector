# Webhook Inspector

**[Try the live demo](https://webhook-inspector-console.vercel.app/)**

Webhook Inspector is a free, open-source replay workbench for JSON webhooks. Capture a delivery once, inspect exactly what arrived, then replay it, or an edited copy, to a public test endpoint as many times as you need.

1. Create a named endpoint and copy its capture URL into your sender.
2. Inspect the headers, query parameters, and JSON body that arrived.
3. Replay that request, or an edited copy, to a public HTTP or HTTPS test receiver.

![Webhook Inspector demo: capture, inspect, edit, and replay a JSON webhook](docs/webhook-inspector-demo.gif)

Capture accepts JSON POST bodies only. Replay goes to public URLs only, not localhost. Endpoints belong to the browser session that created them and expire after 7 days.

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

## More docs

- [FastAPI configuration, API reference, and tests](backend/README.md)
- [Next.js configuration and tests](frontend/README.md)
- [License](LICENSE)
