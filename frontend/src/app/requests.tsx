"use client";

import { useEffect, useState, type SubmitEvent } from "react";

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
      <h2 className="text-2xl font-bold mb-4">Requests</h2>
      {endpointId === null ? (
        <p>Select an endpoint to see its requests.</p>
      ) : requestId !== null ? (
        <RequestViewer
          key={requestId}
          requestId={requestId}
          onBack={() => setRequestId(null)}
        />
      ) : requests.kind === "loading" ? (
        <p role="status">Loading requests…</p>
      ) : requests.kind === "error" ? (
        <p role="alert">Could not load requests.</p>
      ) : requests.data.length === 0 ? (
        <p>No requests captured yet.</p>
      ) : (
        <ul className="list-disc list-inside">
          {requests.data.map((request) => (
            <li key={request.id}>
              <button type="button" onClick={() => setRequestId(request.id)}>
                {request.id} [{request.method}]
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
    <section>
      <h3 className="text-lg font-bold mb-2">Request {requestId}</h3>
      {details.kind === "loading" && <p role="status">Loading request…</p>}
      {details.kind === "error" && <p role="alert">Could not load the request.</p>}
      {details.kind === "loaded" && (
        <>
          <code
            contentEditable={isEditing}
            suppressContentEditableWarning
            className="block p-4 overflow-auto max-w-full max-h-[400px] bg-gray-100 rounded-md text-sm whitespace-pre-wrap"
          >
            {JSON.stringify(details.data, null, 2)}
          </code>
          <button type="button" onClick={() => setIsEditing((current) => !current)}>
            {isEditing ? "Done" : "Edit"}
          </button>
          <ReplayForm requestId={requestId} />
        </>
      )}
      <button type="button" onClick={onBack}>Back to requests</button>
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
    <form onSubmit={submit}>
      <label>
        Replay destination
        <input name="destination" type="url" required disabled={submitting} />
      </label>
      <button type="submit" disabled={submitting}>
        {submitting ? "Replaying…" : "Replay"}
      </button>
      {state.kind === "error" && <p role="alert">Could not submit the replay.</p>}
      {state.kind === "complete" && (
        <p role="status">
          Replay {state.outcome.status}
          {state.outcome.response_status !== null && ` · HTTP ${state.outcome.response_status}`}
          {state.outcome.duration_ms !== null && ` · ${state.outcome.duration_ms} ms`}
          {state.outcome.error_category && ` · ${state.outcome.error_category}`}
        </p>
      )}
    </form>
  );
}
