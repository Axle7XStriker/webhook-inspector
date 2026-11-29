"use client";

import { useState, type SubmitEvent } from "react";
import { createEndpoint, type EndpointId, type WebhookEndpoint } from "@/lib/api";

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
        <ul className="list-disc list-inside">
          {endpoints.map((endpoint) => (
            <li key={endpoint.id}>
              <button type="button" onClick={() => onSelectEndpoint(endpoint.id)}>
                {endpoint.name} <code>{endpoint.webhook_url}</code>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
