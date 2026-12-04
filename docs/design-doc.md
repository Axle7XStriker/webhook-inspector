# Webhook Inspector design

Webhook Inspector captures requests so developers can inspect the headers, query parameters, and body an integration sent, then replay an event to a test receiver. Next.js serves the dashboard, FastAPI handles the dashboard API and public intake, and PostgreSQL persists the data. The [system diagram](../README.md#architecture) shows the service boundaries.

## Create an endpoint

The dashboard sends a JSON object with a nonblank `name` of up to 100 characters. FastAPI requires the exact dashboard origin for endpoint creation and replay. It looks up the browser session by the hash of its cookie credential. If there is no valid session, successful endpoint creation creates one and returns the credential in an HttpOnly, SameSite=Lax cookie. The HTTPS cookie uses the `__Host-wi_session` name and the Secure flag. Local HTTP uses `wi_session`.

The response includes the endpoint UUID, name, webhook URL, creation and expiry timestamps, and active flag. PostgreSQL stores a token hash for intake lookup and an AES-GCM encrypted token so FastAPI can reconstruct the URL when listing endpoints.

On load, the dashboard calls `GET /api/endpoints` through Next.js. FastAPI lists the session's unexpired endpoints or returns an empty array if there is no valid session. The dashboard refreshes the list when the tab becomes visible and when the next endpoint expires.

```mermaid
sequenceDiagram
    participant B as Browser
    participant N as Next.js
    participant A as FastAPI
    participant P as PostgreSQL

    B->>N: POST /api/endpoints with name
    N->>A: Rewrite to POST /api/endpoints/
    A->>A: Check Origin
    A->>P: Look up session by cookie digest
    P-->>A: Session if present
    A->>A: Prepare endpoint token and session changes
    A->>P: Commit endpoint and any session changes
    P-->>A: Commit complete
    A-->>N: 201 with endpoint and cookie when needed
    N-->>B: Endpoint and optional Set-Cookie
```

## Capture a webhook

The sender posts directly to the generated `/webhook/{token}` URL with `Content-Type: application/json`. FastAPI accepts UTF-8 JSON up to 1 MiB. It removes the `Authorization`, `Proxy-Authorization`, and `Cookie` headers before storing the capture. The stored body preserves the original bytes. Header and query maps represent repeated names as one entry per name.

```mermaid
sequenceDiagram
    participant S as Webhook sender
    participant A as FastAPI
    participant P as PostgreSQL

    S->>A: POST /webhook/{token}
    A->>P: Look up active unexpired endpoint by token hash
    P-->>A: Endpoint if eligible
    A->>A: Check size, content type, and JSON
    A->>P: Insert capture if endpoint is still eligible
    P-->>A: Commit complete
    A-->>S: 200 with status received
```

## Inspect captures

After the selected endpoint's request-list fetch finishes, the dashboard waits 2.5 seconds before fetching again. Selecting a capture fetches its details. FastAPI returns HTTP 401 if there is no valid session and HTTP 404 if the endpoint or capture is missing or belongs to another session, or if the endpoint has expired. Detail responses include the stored body as UTF-8 text. Dashboard API responses use `Cache-Control: private, no-store`.

```mermaid
sequenceDiagram
    participant B as Browser
    participant N as Next.js
    participant A as FastAPI
    participant P as PostgreSQL

    loop While an endpoint is selected
        B->>N: GET /api/endpoints/{id}/requests
        N->>A: Forward list request and session cookie
        A->>P: Check session and endpoint ownership, then list captures
        P-->>A: Capture IDs, methods, and timestamps
        A-->>N: Request list
        N-->>B: Request list
    end
    B->>N: GET /api/requests/{id}
    N->>A: Forward detail request and session cookie
    A->>P: Find capture on an owned unexpired endpoint
    P-->>A: Stored capture
    A-->>N: Capture details
    N-->>B: Capture details
```

## Replay a capture

The browser submits `destination_url` and an optional `request` object with `method`, `headers`, `query_params`, and `body`. The default replay sends the captured method, content type, query parameters, and body. A draft supplies its own values and affects only that replay. The backend filters transport headers from drafts and enforces a 1 MiB body limit.

FastAPI accepts public HTTP and HTTPS destinations, rejects credentials in the URL, validates resolved addresses, and connects to a validated address. It disables redirects and applies a five-second total deadline to resolution and delivery. It reads the destination status without downloading the response body.

```mermaid
sequenceDiagram
    participant B as Browser
    participant N as Next.js
    participant A as FastAPI
    participant P as PostgreSQL
    participant T as Replay destination

    B->>N: POST /api/requests/{id}/replay
    N->>A: Forward request, Origin, and session cookie
    A->>A: Check dashboard Origin
    A->>P: Find capture on an owned unexpired endpoint
    P-->>A: Stored capture
    A->>A: Prepare request and validate destination
    A->>T: Send replay
    alt Destination returns HTTP status
        T-->>A: Response headers
    else Timeout or connection failure
        A->>A: Record failure category
    end
    A->>P: Commit replay outcome
    P-->>A: Commit complete
    A-->>N: 200 with saved outcome
    N-->>B: Show status, duration, and any error
```

A destination status in the 2xx range yields `success`. Other HTTP statuses yield `failure` with `destination_http_error`. Timeouts and connection failures use `timeout` and `connection_error`. The result includes the replay UUID, original capture UUID, response status if available, duration in milliseconds, error category if any, and send timestamp. A destination rejected by the address check returns HTTP 400 before an outcome is written. If the outcome commit fails after sending, the API returns HTTP 500 and the destination may already have received the request.

## Database relationships and retention

Each endpoint belongs to one browser session. Captures belong to an endpoint and replay outcomes belong to a capture. PostgreSQL cascades deletions along all three relationships.

```mermaid
erDiagram
    browser_sessions ||--o{ endpoints : owns
    endpoints ||--o{ requests : captures
    requests ||--o{ replays : records

    browser_sessions {
        uuid id PK
        string credential_digest UK
        timestamptz expires_at
    }
    endpoints {
        uuid id PK
        uuid owner_session_id FK
        string name
        string token_hash UK
        string token_ciphertext
        timestamptz created_at
        timestamptz expires_at
        boolean is_active
    }
    requests {
        uuid id PK
        uuid endpoint_id FK
        string method
        json headers
        json query_params
        string content_type
        bytea body
        timestamptz received_at
    }
    replays {
        uuid id PK
        uuid request_id FK
        string destination_url
        enum status
        int response_status
        int duration_ms
        string error_category
        timestamptz sent_at
    }
```

FastAPI creates missing tables on startup. Endpoints expire after seven days. Browser sessions last 30 days. Creating an endpoint extends the session when its current expiry would cut short the endpoint's lifetime. Endpoint expiry takes effect during API reads, replay, and intake, even before cleanup runs.

Cleanup removes expired sessions in batches, then removes expired endpoints attached to the remaining sessions. If `CLEANUP_INTERVAL_SECONDS` is positive, FastAPI starts a cleanup task at startup and waits that interval between sweeps. The app default is zero. The Docker image defaults to 86,400 seconds. [Cleanup configuration and database setup](../backend/README.md#retention-and-deployment)

## Original implementation plan

The checklist and measurement targets below record the project's original seven-day plan.

**Time budget: 2 hours per day; 14 hours total.** These are focused-work estimates, not guarantees. The plan assumes familiarity with the chosen stack and a deliberately simple frontend.

- **Day 1 - Foundation**
  - Tasks:
    - [x] Set up FastAPI
    - [x] database connection
    - [ ] migrations
    - [x] endpoint model
    - [x] endpoint creation API
  - Deliverable: Can create and persist an endpoint
- **Day 2 - Ingestion**
  - Tasks:
    - [x] Implement token lookup
    - [x] webhook receiver
    - [x] payload/header capture
    - [x] persistence
    - [x] request-size checks
  - Deliverable: POSTing to an endpoint creates a durable request record
- **Day 3 - Inspection**
  - Tasks:
    - [x] Implement request-list/detail APIs and a minimal browser view
    - [x] add polling
  - Deliverable: A developer can see and inspect a captured request
- **Day 4 - Replay**
  - Tasks:
    - [x] Implement destination validation
    - [x] request reconstruction
    - [x] forwarding, and
    - [x] replay outcome persistence
  - Deliverable: A captured request can be replayed to a safe test destination
- **Day 5 - Reliability**
  - Tasks:
    - Test core flows:
      - [x] invalid tokens
      - [x] malformed/non-JSON payloads
      - [x] oversized bodies
      - [x] database failures
      - [x] destination timeouts
  - Deliverable: Main failure cases behave predictably
- **Day 6 - Deployment**
  - Tasks:
    - [x] Deploy backend and frontend
    - [x] configure hosted PostgreSQL and environment variables
    - [x] run end-to-end smoke tests
  - Deliverable: Public deployment works end-to-end
- **Day 7 - Evidence and Polish**
  - Tasks:
    - [x] Run a small repeatable load test
    - [x] fix critical issues
    - [x] write READMEs and architecture diagrams
    - [ ] record a short demo
  - Deliverable: Portfolio-ready repository and measured results

### Original scope priorities

The product's essential workflow must work by the end of Day 4. Days 5--7 are for reliability, deployment, and evidence.

The original plan used this order of priorities.

1. Durable request capture.
2. Request inspection.
3. Safe replay.
4. Core failure handling.
5. Deployment and documentation.
6. Visual polish.

Do not add Redis, a message broker, distributed workers, or a complex authentication system to compensate for an MVP that has not yet been completed.

## Original acceptance criteria and measurement targets

Acceptance criteria should verify both that the product works and that its engineering behavior is measurable. The initial targets below are proposed test targets, not claims of achieved performance. Record actual results and the environment used.

### Functional acceptance criteria

- [ ] A developer can create an endpoint and receive a unique, unguessable URL.
- [ ] A valid incoming request is persisted before the backend acknowledges it.
- [ ] The product captures method, headers, query parameters, content type, raw body, and receipt time.
- [ ] A developer can list and inspect captured requests in the browser.
- [ ] A developer can replay a captured request to a permitted destination.
- [ ] Each replay attempt has a persisted outcome, including destination status or an explicit failure category.
- [ ] Invalid endpoint tokens, oversized payloads, database failures, and destination timeouts are handled predictably.
- [ ] The deployed application passes an end-to-end test using an external HTTP client.

### Quantitative engineering targets

| Measure | Initial target | How to measure |
| --- | --- | --- |
| Capture correctness | Preserve method, selected headers, query parameters, content type, and body bytes for every test request. | Send a fixed corpus and compare stored records with the originals. |
| Capture durability | Keep every acknowledged test request retrievable after a restart. | Send requests, restart the service, and retrieve the records. |
| Capture throughput | Sustain 10 requests per second for 60 seconds without losing an acknowledged request. | Reconcile sent, acknowledged, and stored request counts. |
| Capture latency | Record p50 and p95, with an initial p95 target below 500 ms. | Measure client-observed ingestion latency during the load test. |
| Replay correctness | Deliver the expected method and body for at least 99 of 100 valid replays. | Compare requests observed by the test receiver with the expected requests. |
| Failure handling | Match the documented behavior for timeouts, invalid tokens, oversized bodies, and database outages. | Run the integration cases for each failure. |
| Product usability | Have at least three developers outside the project complete the capture, inspect, and replay workflow independently. | Observe completion and record blockers. |

These targets are intentionally modest for a small single-instance MVP. Report the actual hardware, deployment region, database configuration, concurrency, payload sizes, and test duration alongside performance numbers. Do not present a local benchmark as production-scale capacity.

### Product impact to measure

The product's intended impact is to reduce the effort required to debug webhook integrations. A small validation exercise can measure this:

1. Ask 3--5 developers to complete a simple webhook-debugging task using their existing approach.
2. Give them a comparable task using Webhook Inspector.
3. Measure time to locate the payload, identify the relevant headers/body, and reproduce the event.
4. Record task completion, time taken, and qualitative feedback.

A useful early success signal would be that at least 3 developers complete the workflow independently and that the median time to inspect and reproduce the supplied event is lower with the tool. Record the baseline and observed results; do not claim an improvement until it has been measured.

### Portfolio evidence

By the end of Day 7, aim to have:

- A publicly accessible demo, with safe limits and no sensitive test payloads.
- A clean repository with setup instructions and environment-variable documentation.
- An architecture diagram and the request/response examples in this document.
- Automated tests for the main flows and important failure cases.
- A reproducible benchmark report with actual measurements.
- Feedback from at least 3 external developers, if recruitment is feasible.
- A 1--2 minute demo showing endpoint creation, capture, inspection, and replay.
