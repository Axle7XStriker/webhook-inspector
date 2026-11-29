"use client";

import { useEffect, useState, type SubmitEvent } from "react";
import { createEndpoint, listEndpoints, type EndpointId, type EndpointSummary, type WebhookEndpoint } from "@/lib/api";

type EndpointListItem = WebhookEndpoint & { name: string };
type CreateState = { kind: "idle" | "submitting" } | { kind: "error" };

export default function Endpoints({
  onSelectEndpoint,
}: {
  onSelectEndpoint: (id: EndpointId) => void;
}) {
  const [nameInput, setNameInput] = useState("");
  const [createState, setCreateState] = useState<CreateState>({ kind: "idle" });
  const [endpoints, setEndpoints] = useState<EndpointListItem[]>([]);
  const [savedEndpoints, setSavedEndpoints] = useState<EndpointSummary[]>([]);
  const [listError, setListError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    listEndpoints(signal).then(
      (items) => {
        if (!signal.aborted) setSavedEndpoints(items);
      },
      () => {
        if (!signal.aborted) setListError(true);
      },
    );
    return () => controller.abort();
  }, []);

  const visibleEndpoints = new Map<EndpointId, EndpointSummary | EndpointListItem>();
  for (const endpoint of savedEndpoints) visibleEndpoints.set(endpoint.id, endpoint);
  for (const endpoint of endpoints) visibleEndpoints.set(endpoint.id, endpoint);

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
      setCreateState({ kind: "idle" });
    } catch {
      setCreateState({ kind: "error" });
    }
  }

  return (
    <div>
      <h2 className="text-2xl font-bold mb-4">Endpoints</h2>
      <section>
        <form onSubmit={onCreateEndpoint}>
          <input name="name" type="text" placeholder="Enter endpoint name" required value={nameInput} onChange={(event) => setNameInput(event.target.value)} disabled={isCreating} />
          <button type="submit" disabled={isCreating || !nameInput.trim()}>
            {isCreating ? "Creating…" : "Create Endpoint"}
          </button>
        </form>
        {createState.kind === "error" && <p role="alert">Could not create the endpoint.</p>}
      </section>
      <hr className="border-t border-gray-300 my-4" />
      <section>
        <h3 className="text-xl font-bold mb-4 underline">Active Endpoints</h3>
        {listError && <p role="alert">Could not load saved endpoints.</p>}
        <ul className="list-disc list-inside">
          {[...visibleEndpoints.values()].filter((endpoint) => endpoint.is_active).map((endpoint) => (
            <li key={endpoint.id}>
              <button type="button" onClick={() => onSelectEndpoint(endpoint.id)}>
                {"name" in endpoint ? (
                  <>{endpoint.name} <code>{endpoint.webhook_url}</code></>
                ) : endpoint.id}
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
