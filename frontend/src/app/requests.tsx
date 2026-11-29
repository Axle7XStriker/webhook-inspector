"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type SubmitEvent } from "react";

import {
  getRequest,
  listEndpointRequests,
  replayRequest,
  type EndpointId,
  type RequestDetails,
  type RequestId,
  type RequestSummary,
  type ReplayOutcome,
} from "@/lib/api";

type LoadState<T> =
  | { kind: "loading" }
  | { kind: "loaded"; data: T }
  | { kind: "error" };

export default function Requests({ endpointId }: { endpointId: EndpointId | null }) {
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

  return (
    <div>
      <h2 id="requests-heading" ref={requestsHeading} tabIndex={-1}>Requests</h2>
      {endpointId === null ? (
        <p className="empty">Select an endpoint to see its requests.</p>
      ) : requestId !== null ? (
        <RequestViewer
          key={requestId}
          requestId={requestId}
          onBack={() => {
            returnTarget.current = requestId;
            setRequestId(null);
          }}
        />
      ) : requests.kind === "loading" ? (
        <p role="status">Loading requests…</p>
      ) : requests.kind === "error" ? (
        <p className="feedback error" role="alert">Could not load requests. Retrying automatically…</p>
      ) : requests.data.length === 0 ? (
        <p className="empty">No requests captured yet. New requests appear here automatically.</p>
      ) : (
        <ul className="items">
          {requests.data.map((request) => (
            <li key={request.id}>
              <button
                className="item"
                type="button"
                id={requestButtonPrefix + request.id}
                onClick={() => setRequestId(request.id)}
              >
                <strong>{request.method}</strong>
                <code>{request.id}</code>
                <time className="item-caption" dateTime={request.received_at}>
                  {new Date(request.received_at).toLocaleString()}
                </time>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RequestViewer({ requestId, onBack }: { requestId: RequestId; onBack: () => void }) {
  const [details, setDetails] = useState<LoadState<RequestDetails>>({ kind: "loading" });
  const [isEditing, setIsEditing] = useState(false);
  const [editedText, setEditedText] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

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

  return (
    <section className="request-view">
      <h3 ref={heading} tabIndex={-1}>Request <code>{requestId}</code></h3>
      <button className="secondary" type="button" onClick={onBack}>Back to requests</button>
      {details.kind === "loading" && <p role="status">Loading request…</p>}
      {details.kind === "error" && <p className="feedback error" role="alert">Could not load the request.</p>}
      {details.kind === "loaded" && (
        <>
          <div className="panel-section">
            <h4>Request data</h4>
            <p id="edit-hint" className="muted">Local edits affect this preview. Replay sends the captured request.</p>
            <button className="secondary" type="button" aria-expanded={isEditing} aria-controls="request-data" onClick={() => setIsEditing((current) => !current)}>
              {isEditing ? "Done editing preview" : "Edit preview"}
            </button>
            <div id="request-data">
              {isEditing ? (
                <textarea
                  aria-label="Request data preview"
                  aria-describedby="edit-hint"
                  className="payload"
                  spellCheck={false}
                  rows={10}
                  value={editedText ?? JSON.stringify(details.data, null, 2)}
                  onChange={(event) => setEditedText(event.target.value)}
                />
              ) : (
                <pre className="payload"><code>{editedText ?? JSON.stringify(details.data, null, 2)}</code></pre>
              )}
            </div>
          </div>
          <ReplayForm requestId={requestId} />
        </>
      )}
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
    <section className="panel-section" aria-labelledby="replay-heading">
      <h4 id="replay-heading">Replay request</h4>
      <form className="action-form" onSubmit={submit} aria-busy={submitting}>
        <label htmlFor="replay-destination">Replay destination</label>
        <input id="replay-destination" name="destination" type="url" placeholder="https://example.com/webhook" required readOnly={submitting} />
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
