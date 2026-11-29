"use client";

import { useEffect, useState } from "react";

import {
  getRequest,
  listEndpointRequests,
  type EndpointId,
  type RequestDetails,
  type RequestId,
  type RequestSummary,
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

    const controller = new AbortController();
    const { signal } = controller;

    listEndpointRequests(endpointId, signal).then(
      (data) => {
        if (!signal.aborted) setRequests({ kind: "loaded", data });
      },
      () => {
        if (!signal.aborted) setRequests({ kind: "error" });
      },
    );

    return () => controller.abort();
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
        </>
      )}
      <button type="button" onClick={onBack}>Back to requests</button>
    </section>
  );
}
