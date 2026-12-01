"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { listEndpoints, type EndpointId, type WebhookEndpoint } from "@/lib/api";
import Endpoints from "./endpoints";
import Requests from "./requests";

const MAX_TIMEOUT_MS = 2_147_483_647;

type EndpointList = {
  endpoints: WebhookEndpoint[];
  selectedId: EndpointId | null;
};

function replaceEndpoints(list: EndpointList, endpoints: WebhookEndpoint[]): EndpointList {
  return {
    endpoints,
    selectedId: endpoints.some((endpoint) => endpoint.id === list.selectedId) ? list.selectedId : null,
  };
}

function liveEndpoints(endpoints: WebhookEndpoint[], now: number): WebhookEndpoint[] {
  return endpoints.filter((endpoint) => Date.parse(endpoint.expires_at) > now);
}

export default function Home() {
  const [{ endpoints, selectedId }, setEndpointList] = useState<EndpointList>({
    endpoints: [],
    selectedId: null,
  });
  const [listState, setListState] = useState<"loading" | "loaded" | "error">("loading");
  const listRequest = useRef<AbortController | null>(null);

  const refreshEndpoints = useCallback(() => {
    listRequest.current?.abort();
    const controller = new AbortController();
    listRequest.current = controller;
    const { signal } = controller;

    void listEndpoints(signal).then(
      (items) => {
        if (signal.aborted) return;
        const live = liveEndpoints(items, Date.now());
        setEndpointList((current) => replaceEndpoints(current, live));
        setListState("loaded");
      },
      () => {
        if (!signal.aborted) setListState("error");
      },
    );
  }, []);

  const refreshAfterExpiry = useCallback(() => {
    const now = Date.now();
    setEndpointList((current) => {
      const live = liveEndpoints(current.endpoints, now);
      return live.length === current.endpoints.length ? current : replaceEndpoints(current, live);
    });
    refreshEndpoints();
  }, [refreshEndpoints]);

  useEffect(() => {
    refreshEndpoints();
    function refreshOnVisibility() {
      if (document.visibilityState === "visible") refreshAfterExpiry();
    }
    document.addEventListener("visibilitychange", refreshOnVisibility);
    return () => {
      listRequest.current?.abort();
      document.removeEventListener("visibilitychange", refreshOnVisibility);
    };
  }, [refreshEndpoints, refreshAfterExpiry]);

  useEffect(() => {
    if (endpoints.length === 0) return;
    const deadline = endpoints.reduce(
      (soonest, endpoint) => Math.min(soonest, Date.parse(endpoint.expires_at)),
      Infinity,
    );
    let timer: number;
    function schedule() {
      const delay = Math.max(0, deadline - Date.now());
      timer = window.setTimeout(() => {
        if (Date.now() < deadline) schedule();
        else refreshAfterExpiry();
      }, Math.min(delay, MAX_TIMEOUT_MS));
    }
    schedule();
    return () => window.clearTimeout(timer);
  }, [endpoints, refreshAfterExpiry]);

  return (
    <div className="workspace">
      <section className="panel" aria-labelledby="endpoints-heading">
        <Endpoints
          endpoints={endpoints}
          listState={listState}
          selectedId={selectedId}
          onSelectEndpoint={(id) => setEndpointList((current) => ({ ...current, selectedId: id }))}
          onRefresh={refreshEndpoints}
        />
      </section>
      <section className="panel" aria-labelledby="requests-heading">
        <Requests key={selectedId} endpointId={selectedId} />
      </section>
    </div>
  );
}
