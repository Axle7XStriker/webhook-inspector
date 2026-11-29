"use client";

import { useEffect, useState, type SubmitEvent } from "react";
import { createEndpoint, listEndpoints, type EndpointId, type EndpointSummary, type WebhookEndpoint } from "@/lib/api";

type EndpointListItem = WebhookEndpoint & { name: string };
type CreateState =
  | { kind: "idle" | "submitting" | "error" }
  | { kind: "created"; name: string };

export default function Endpoints({
  selectedId,
  onSelectEndpoint,
}: {
  selectedId: EndpointId | null;
  onSelectEndpoint: (id: EndpointId) => void;
}) {
  const [nameInput, setNameInput] = useState("");
  const [createState, setCreateState] = useState<CreateState>({ kind: "idle" });
  const [endpoints, setEndpoints] = useState<EndpointListItem[]>([]);
  const [savedEndpoints, setSavedEndpoints] = useState<EndpointSummary[]>([]);
  const [listState, setListState] = useState<"loading" | "loaded" | "error">("loading");

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    listEndpoints(signal).then(
      (items) => {
        if (signal.aborted) return;
        setSavedEndpoints(items);
        setListState("loaded");
      },
      () => {
        if (!signal.aborted) setListState("error");
      },
    );
    return () => controller.abort();
  }, []);

  const visibleEndpoints = new Map<EndpointId, EndpointSummary | EndpointListItem>();
  for (const endpoint of savedEndpoints) visibleEndpoints.set(endpoint.id, endpoint);
  for (const endpoint of endpoints) visibleEndpoints.set(endpoint.id, endpoint);

  const activeEndpoints = [...visibleEndpoints.values()].filter((endpoint) => endpoint.is_active);
  const isCreating = createState.kind === "submitting";

  async function onCreateEndpoint(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = nameInput.trim();
    if (!name || isCreating) return;

    setCreateState({ kind: "submitting" });
    try {
      const endpoint = await createEndpoint(name);
      setEndpoints((current) => [...current, { ...endpoint, name }]);
      setNameInput("");
      setCreateState({ kind: "created", name });
    } catch {
      setCreateState({ kind: "error" });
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
      <section className="panel-section" aria-labelledby="active-endpoints-heading">
        <h3 id="active-endpoints-heading">Active endpoints</h3>
        {listState === "loading" && <p role="status">Loading endpoints…</p>}
        {listState === "error" && <p className="feedback error" role="alert">Could not load saved endpoints.</p>}
        {listState === "loaded" && activeEndpoints.length === 0 && (
          <p className="empty">Create an endpoint to start capturing webhooks.</p>
        )}
        <ul className="items">
          {activeEndpoints.map((endpoint) => (
            <li key={endpoint.id}>
              <button className="item" type="button" aria-current={selectedId === endpoint.id ? "true" : undefined} onClick={() => onSelectEndpoint(endpoint.id)}>
                {"name" in endpoint ? (
                  <><strong>{endpoint.name}</strong><code>{endpoint.webhook_url}</code></>
                ) : <code>{endpoint.id}</code>}
                {selectedId === endpoint.id && <span className="item-caption" aria-hidden="true">Selected</span>}
              </button>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
