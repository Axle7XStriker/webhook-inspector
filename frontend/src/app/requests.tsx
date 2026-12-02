"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type SubmitEvent } from "react";

import {
  getRequest,
  listEndpointRequests,
  replayRequest,
  type WebhookEndpoint,
  type RequestDetails,
  type RequestId,
  type RequestSummary,
  type ReplayOutcome,
} from "@/lib/api";

type LoadState<T> =
  | { kind: "loading" }
  | { kind: "loaded"; data: T }
  | { kind: "error" };

export default function Requests({ endpoint }: { endpoint?: WebhookEndpoint }) {
  const endpointId = endpoint?.id ?? null;
  const [filter, setFilter] = useState("");
  const [requests, setRequests] = useState<LoadState<RequestSummary[]>>({ kind: "loading" });
  const [requestId, setRequestId] = useState<RequestId | null>(null);

  const returnTarget = useRef<RequestId | null>(null);
  const requestsHeading = useRef<HTMLHeadingElement>(null);
  const requestButtonPrefix = useId();

  useLayoutEffect(() => {
    if (requestId !== null || returnTarget.current === null) return;

    const button = document.getElementById(requestButtonPrefix + returnTarget.current);
    returnTarget.current = null;
    (button ?? requestsHeading.current)?.focus();
  }, [requestId, requestButtonPrefix]);

  useEffect(() => {
    if (endpointId === null) return;
    const selectedEndpoint = endpointId;

    const controller = new AbortController();
    const { signal } = controller;

    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      try {
        const data = await listEndpointRequests(selectedEndpoint, signal);
        if (!signal.aborted) setRequests({ kind: "loaded", data });
      } catch {
        if (!signal.aborted) setRequests({ kind: "error" });
      } finally {
        if (!signal.aborted) timer = setTimeout(refresh, 2_500);
      }
    }

    void refresh();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [endpointId]);

  const query = filter.trim().toLowerCase();
  const matches = requests.kind === "loaded"
    ? requests.data.filter(({ method, id }) => method.toLowerCase().includes(query) || id.toLowerCase().includes(query))
    : [];

  return (
    <div className="panes">
      <section className="panel request-pane" aria-labelledby="requests-heading">
        <div className="pane-heading row">
          <h2 id="requests-heading" ref={requestsHeading} tabIndex={-1}>Requests</h2>
          {requests.kind === "loaded" && <small role="status">{matches.length} {query ? "matching" : "captured"}</small>}
        </div>
        {requests.kind === "loaded" && requests.data.length > 0 && (
          <div className="tools">
            <label htmlFor="request-filter">Filter requests</label>
            <input id="request-filter" type="search" placeholder="Method or request ID" value={filter} onChange={(event) => setFilter(event.target.value)} />
          </div>
        )}
        <div className="scroll request-list" role="region" aria-label="Captured request list" tabIndex={0}>
          {!endpoint ? (
            <p className="empty">Select an endpoint to see its requests.</p>
          ) : requests.kind === "loading" ? (
            <p className="empty" role="status">Loading requests…</p>
          ) : requests.kind === "error" ? (
            <p className="feedback error" role="alert">Could not load requests. Retrying automatically…</p>
          ) : requests.data.length === 0 ? (
            <p className="empty">No requests captured yet. New requests appear here automatically.</p>
          ) : matches.length === 0 ? (
            <p className="empty">No matching requests.</p>
          ) : (
            <ul>
              {matches.map((request) => (
                <li key={request.id}>
                  <button
                    className="request-item"
                    type="button"
                    id={requestButtonPrefix + request.id}
                    aria-pressed={requestId === request.id}
                    onClick={() => setRequestId(request.id)}
                  >
                    <span className="method" data-method={request.method}>{request.method}</span>
                    <time dateTime={request.received_at} title={new Date(request.received_at).toLocaleString()}>
                      {new Date(request.received_at).toLocaleTimeString()}
                    </time>
                    <code>{request.id}</code>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
      {requestId !== null && endpoint ? (
        <RequestViewer
          key={requestId}
          requestId={requestId}
          captureUrl={endpoint.webhook_url}
          onBack={() => {
            returnTarget.current = requestId;
            setRequestId(null);
          }}
        />
      ) : (
        <section className="panel request-pane" aria-labelledby="detail-heading">
          <h2 className="pane-heading" id="detail-heading">Request details</h2>
          <p className="empty">Select a request to inspect its headers and body.</p>
        </section>
      )}
    </div>
  );
}

function formatRequest(details: RequestDetails, captureUrl: string) {
  const path = URL.canParse(captureUrl) ? new URL(captureUrl).pathname : captureUrl;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(details.query_params)) {
    query.append(key, typeof value === "string" ? value : JSON.stringify(value));
  }
  const headers = Object.entries(details.headers);
  if (details.content_type && !headers.some(([name]) => name.toLowerCase() === "content-type")) {
    headers.push(["Content-Type", details.content_type]);
  }
  const target = query.size ? `${path}?${query}` : path;
  return [
    `${details.method} ${target}`,
    ...headers.map(([name, value]) => `${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`),
    "",
    details.body,
  ].join("\n");
}

function RequestViewer({ requestId, captureUrl, onBack }: {
  requestId: RequestId;
  captureUrl: string;
  onBack: () => void;
}) {
  const [details, setDetails] = useState<LoadState<RequestDetails>>({ kind: "loading" });
  const [isEditing, setIsEditing] = useState(false);
  const [editedText, setEditedText] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (isEditing) editor.current?.focus();
  }, [isEditing]);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    getRequest(requestId, signal).then(
      (data) => {
        if (!signal.aborted) setDetails({ kind: "loaded", data });
      },
      () => {
        if (!signal.aborted) setDetails({ kind: "error" });
      },
    );

    return () => controller.abort();
  }, [requestId]);

  const preview = details.kind === "loaded" ? editedText ?? formatRequest(details.data, captureUrl) : "";

  return (
    <section className="panel request-pane" aria-labelledby="detail-heading">
      <h2 className="pane-heading" id="detail-heading" ref={heading} tabIndex={-1}>Request <code>{requestId}</code></h2>
      <div className="scroll content" role="region" aria-label="Request details" tabIndex={0}>
        <div className="row request-meta">
          {details.kind === "loaded" && (
            <p>
              <span className="method" data-method={details.data.method}>{details.data.method}</span>
              <time dateTime={details.data.received_at}>{new Date(details.data.received_at).toLocaleString()}</time>
            </p>
          )}
          <button type="button" onClick={onBack}>Back to requests</button>
        </div>
        {details.kind === "loading" && <p role="status">Loading request…</p>}
        {details.kind === "error" && <p className="feedback error" role="alert">Could not load the request.</p>}
        {details.kind === "loaded" && (
          <>
            <section className="request-card" aria-labelledby="raw-request-heading">
              <div className="row">
                <h3 id="raw-request-heading">Raw request{details.data.body_encoding === "base64" && " (base64 body)"}</h3>
                <button type="button" aria-expanded={isEditing} aria-controls="request-data" onClick={() => setIsEditing((current) => !current)}>
                  {isEditing ? "Done editing preview" : "Edit preview"}
                </button>
              </div>
              <div id="request-data">
                {isEditing ? (
                  <textarea
                    aria-label="Raw request preview"
                    aria-describedby="edit-hint"
                    className="payload"
                    ref={editor}
                    spellCheck={false}
                    rows={10}
                    value={preview}
                    onChange={(event) => setEditedText(event.target.value)}
                  />
                ) : <pre className="payload"><code>{preview}</code></pre>}
              </div>
            </section>
            <ReplayForm requestId={requestId} />
          </>
        )}
      </div>
    </section>
  );
}


type ReplayState =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "error" }
  | { kind: "complete"; outcome: ReplayOutcome };

function ReplayForm({ requestId }: { requestId: RequestId }) {
  const [state, setState] = useState<ReplayState>({ kind: "idle" });
  const submitting = state.kind === "submitting";

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const value = new FormData(event.currentTarget).get("destination");
    if (typeof value !== "string" || !value.trim()) return;

    setState({ kind: "submitting" });
    try {
      const outcome = await replayRequest({ requestId, destinationUrl: value.trim() });
      setState({ kind: "complete", outcome });
    } catch {
      setState({ kind: "error" });
    }
  }

  return (
    <section className="replay-section" aria-labelledby="replay-label">
      <form className="action-form" onSubmit={submit} aria-busy={submitting}>
        <label id="replay-label" htmlFor="replay-destination">Replay Destination</label>
        <input id="replay-destination" name="destination" type="url" placeholder="https://example.com/webhook" required readOnly={submitting} />
        <p id="edit-hint" className="muted">Preview edits stay local. Replay sends the captured request.</p>
        <button className="primary" type="submit" aria-disabled={submitting}>
          {submitting ? "Replaying…" : "Replay"}
        </button>
      </form>
      {state.kind === "error" && <p className="feedback error" role="alert">Could not submit the replay. Try again.</p>}
      <div role="status">
        {submitting && <p className="feedback">Sending replay…</p>}
        {state.kind === "complete" && (
          <p className={state.outcome.status === "success" ? "feedback success" : "feedback error"}>
            Replay {state.outcome.status}
            {state.outcome.response_status !== null && ` · HTTP ${state.outcome.response_status}`}
            {state.outcome.duration_ms !== null && ` · ${state.outcome.duration_ms} ms`}
            {state.outcome.error_category && ` · ${state.outcome.error_category}`}
          </p>
        )}
      </div>
    </section>
  );
}
