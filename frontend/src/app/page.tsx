"use client";

import { useState } from "react";

import type { EndpointId } from "@/lib/api";
import Endpoints from "./endpoints";
import Requests from "./requests";

export default function Home() {
  const [endpointId, setEndpointId] = useState<EndpointId | null>(null);

  return (
    <div className="workspace">
      <section className="panel" aria-labelledby="endpoints-heading">
        <Endpoints selectedId={endpointId} onSelectEndpoint={setEndpointId} />
      </section>
      <section className="panel" aria-labelledby="requests-heading">
        <Requests key={endpointId} endpointId={endpointId} />
      </section>
    </div>
  );
}
