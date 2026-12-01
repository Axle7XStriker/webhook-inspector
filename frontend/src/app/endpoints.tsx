"use client";

import { useState, type SubmitEvent } from "react";
import { createEndpoint, type EndpointId, type WebhookEndpoint } from "@/lib/api";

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
  const isCreating = createState.kind === "submitting";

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
      <h2 id="endpoints-heading">Endpoints</h2>
      <form className="action-form" onSubmit={onCreateEndpoint} aria-busy={isCreating}>
        <label htmlFor="endpoint-name">Endpoint name</label>
        <input id="endpoint-name" name="name" type="text" placeholder="e.g. Order events" required value={nameInput} onChange={(event) => setNameInput(event.target.value)} readOnly={isCreating} />
        <button className="primary" type="submit" aria-disabled={isCreating || !nameInput.trim()}>
          {isCreating ? "Creating…" : "Create Endpoint"}
        </button>
      </form>
      <div role="status">
        {isCreating && <p className="feedback">Creating endpoint…</p>}
        {createState.kind === "created" && <p className="feedback success">Created {createState.name}.</p>}
      </div>
      {createState.kind === "error" && <p className="feedback error" role="alert">Could not create the endpoint. Try again.</p>}
      <section className="panel-section" aria-labelledby="endpoint-list-heading">
        <h3 id="endpoint-list-heading">Your endpoints</h3>
        {listState === "loading" && <p role="status">Loading endpoints…</p>}
        {listState === "error" && (
          <>
            <p className="feedback error" role="alert">Could not load saved endpoints.</p>
            <button className="secondary" type="button" onClick={onRefresh}>Retry</button>
          </>
        )}
        {listState === "loaded" && endpoints.length === 0 && (
          <p className="empty">Create an endpoint to start capturing webhooks.</p>
        )}
        <ul className="items">
          {endpoints.map((endpoint) => (
            <li key={endpoint.id} className="endpoint-item">
              <button className="item" type="button" aria-current={selectedId === endpoint.id ? "true" : undefined} onClick={() => onSelectEndpoint(endpoint.id)}>
                <strong>{endpoint.name}</strong>
                <code>{endpoint.webhook_url}</code>
                <span className="item-caption">{endpoint.is_active ? "Active" : "Inactive"}</span>
                {selectedId === endpoint.id && <span className="item-caption" aria-hidden="true">Selected</span>}
              </button>
              <button
                className="secondary"
                type="button"
                aria-label={`Copy URL for ${endpoint.name}`}
                onClick={() => void copyUrl(endpoint.webhook_url)}
              >
                Copy URL
              </button>
            </li>
          ))}
        </ul>
        <div role="status">
          {copyState === "copied" && <p className="feedback success">Webhook URL copied.</p>}
          {copyState === "error" && <p className="feedback error">Could not copy the URL. Select it to copy it manually.</p>}
        </div>
      </section>
    </>
  );
}
