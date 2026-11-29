"use client";

import { useState } from "react";

import type { EndpointId } from "@/lib/api";
import Endpoints from "./endpoints";
import Requests from "./requests";

export default function Home() {
  const [endpointId, setEndpointId] = useState<EndpointId | null>(null);

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 w-full flex-1 p-4">
      {/* Endpoint Column */}
      <div className="bg-gray-100 p-4 rounded">
        <Endpoints onSelectEndpoint={setEndpointId} />
      </div>
      {/* Request Column */}
      <div className="md:col-span-2 bg-gray-200 p-4 rounded">
        <Requests key={endpointId} endpointId={endpointId} />
      </div>
    </div>
  );
}
