"use client";

import { useEffect, useState, type SubmitEvent } from "react";
import { createEndpoint, type EndpointId, type WebhookEndpoint } from "@/lib/api";

const CREATE_NOTICE_MS = 6_000;

type CreateState =
  | { kind: "idle" | "submitting" | "error" }
  | { kind: "created"; name: string };

export default function Endpoints({
  endpoints,
  listState,
  selectedId,
  onSelectEndpoint,
  onRefresh,
}: {
  endpoints: WebhookEndpoint[];
  listState: "loading" | "loaded" | "error";
  selectedId: EndpointId | null;
  onSelectEndpoint: (id: EndpointId) => void;
  onRefresh: () => void;
}) {
  const [nameInput, setNameInput] = useState("");
  const [createState, setCreateState] = useState<CreateState>({ kind: "idle" });
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle");
  const selected = endpoints.find((endpoint) => endpoint.id === selectedId);
  const isCreating = createState.kind === "submitting";

  useEffect(() => {
    if (createState.kind !== "created" && createState.kind !== "error") return;
    const timer = window.setTimeout(() => setCreateState({ kind: "idle" }), CREATE_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [createState]);

  async function onCreateEndpoint(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = nameInput.trim();
    if (!name || isCreating) return;

    setCreateState({ kind: "submitting" });
    try {
      const endpoint = await createEndpoint(name);
      setNameInput("");
      setCreateState({ kind: "created", name: endpoint.name });
      onRefresh();
    } catch {
      setCreateState({ kind: "error" });
    }
  }

  async function copyUrl(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopyState("copied");
    } catch {
      setCopyState("error");
    }
  }

  return (
    <>
      <form className="endpoint-create" onSubmit={onCreateEndpoint} aria-busy={isCreating}>
        <div>
          <label htmlFor="endpoint-name">Endpoint name</label>
          <input id="endpoint-name" name="name" type="text" placeholder="e.g. Order events" required value={nameInput} onChange={(event) => setNameInput(event.target.value)} readOnly={isCreating} />
        </div>
        <button className="primary" type="submit" aria-disabled={isCreating || !nameInput.trim()}>
          {isCreating ? "Creating…" : "Create Endpoint"}
        </button>
      </form>
      <hr className="endpoint-divider" />
      <div className="endpoint-controls">
        <div>
          <label htmlFor="endpoint">Endpoint</label>
          <select id="endpoint" value={selectedId ?? ""} disabled={endpoints.length === 0} onChange={(event) => {
            const endpoint = endpoints.find(({ id }) => id === event.target.value);
            if (endpoint) {
              setCopyState("idle");
              onSelectEndpoint(endpoint.id);
            }
          }}>
            <option value="" disabled>Select an endpoint</option>
            {endpoints.map((endpoint) => (
              <option key={endpoint.id} value={endpoint.id}>
                {endpoint.name}{endpoint.is_active ? "" : " (Inactive)"}
              </option>
            ))}
          </select>
        </div>
        <div className="address">
          <span id="capture-url-label">Capture URL</span>
          {selected ? (
            <div className="url-field" role="group" aria-labelledby="capture-url-label">
              <code>{selected.webhook_url}</code>
              <button
                className="copy-url"
                type="button"
                aria-label={`Copy URL for ${selected.name}`}
                title="Copy capture URL"
                onClick={() => void copyUrl(selected.webhook_url)}
              />
            </div>
          ) : <p className="url-field muted">Select an endpoint to see its URL.</p>}
        </div>
      </div>
      <div role="status">
        {isCreating && <p className="feedback">Creating endpoint…</p>}
        {copyState === "copied" && selected && <p className="feedback success">Webhook URL copied.</p>}
        {copyState === "error" && selected && <p className="feedback error">Could not copy the URL. Select it to copy it manually.</p>}
      </div>
      {createState.kind === "created" && (
        <p className="feedback success creation-toast" role="status" style={{ animationDuration: `${CREATE_NOTICE_MS}ms` }}>
          Created {createState.name}.
        </p>
      )}
      {createState.kind === "error" && (
        <p className="feedback error creation-toast" role="alert" style={{ animationDuration: `${CREATE_NOTICE_MS}ms` }}>
          Could not create the endpoint. Try again.
        </p>
      )}
      {listState === "loading" && <p role="status">Loading endpoints…</p>}
      {listState === "error" && (
        <div className="row">
          <p className="feedback error" role="alert">Could not load saved endpoints.</p>
          <button type="button" onClick={onRefresh}>Retry</button>
        </div>
      )}
      {listState === "loaded" && endpoints.length === 0 && (
        <p className="muted">Create an endpoint to start capturing webhooks.</p>
      )}
    </>
  );
}
