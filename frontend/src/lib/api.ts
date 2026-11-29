declare const endpointIdBrand: unique symbol;
declare const requestIdBrand: unique symbol;

export type EndpointId = string & { readonly [endpointIdBrand]: true };
export type RequestId = string & { readonly [requestIdBrand]: true };

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function isEndpointId(value: unknown): value is EndpointId {
  return typeof value === "string" && uuidPattern.test(value);
}

function isRequestId(value: unknown): value is RequestId {
  return typeof value === "string" && uuidPattern.test(value);
}

export type EndpointSummary = {
  id: EndpointId;
  created_at: string;
  is_active: boolean;
};

export type WebhookEndpoint = EndpointSummary & { webhook_url: string };

export type RequestSummary = {
  id: RequestId;
  method: string;
  received_at: string;
};

export type RequestDetails = RequestSummary & {
  endpoint_id: EndpointId;
  headers: Record<string, unknown>;
  query_params: Record<string, unknown>;
  content_type: string;
  body: string;
};

export type ReplayOutcome = {
  id: string;
  original_request_id: RequestId;
  status: string;
  response_status: number | null;
  duration_ms: number | null;
  error_category?: string | null;
  sent_at?: string;
};

export class BackendApiError extends Error {
  constructor(public readonly status: number, path: string) {
    super(`Backend request to ${path} failed (HTTP ${status})`);
    this.name = "BackendApiError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRequestSummary<T>(value: T): value is T & RequestSummary {
  return (
    isRecord(value) &&
    isRequestId(value.id) &&
    typeof value.method === "string" &&
    typeof value.received_at === "string"
  );
}

async function requestJson(
  path: string,
  init?: RequestInit,
): Promise<unknown> {
  const response = await fetch(path, {
    cache: "no-store",
    ...init,
  });
  if (!response.ok) {
    throw new BackendApiError(response.status, path);
  }
  return response.json();
}

export async function createEndpoint(name: string): Promise<WebhookEndpoint> {
  const value = await requestJson("/api/endpoints", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (
    !isRecord(value) ||
    !isEndpointId(value.id) ||
    typeof value.webhook_url !== "string" ||
    typeof value.created_at !== "string" ||
    typeof value.is_active !== "boolean"
  ) {
    throw new Error("Invalid endpoint response");
  }
  return {
    id: value.id,
    webhook_url: value.webhook_url,
    created_at: value.created_at,
    is_active: value.is_active,
  };
}

function isEndpointSummary(value: unknown): value is EndpointSummary {
  return (
    isRecord(value) &&
    isEndpointId(value.id) &&
    typeof value.created_at === "string" &&
    typeof value.is_active === "boolean"
  );
}

export async function listEndpoints(signal?: AbortSignal): Promise<EndpointSummary[]> {
  const value = await requestJson("/api/endpoints", { signal });
  if (!Array.isArray(value) || !value.every(isEndpointSummary)) {
    throw new Error("Invalid endpoint list response");
  }
  return value;
}

export async function listEndpointRequests(
  endpointId: EndpointId,
  signal?: AbortSignal,
): Promise<RequestSummary[]> {
  const value = await requestJson(
    `/api/endpoints/${encodeURIComponent(endpointId)}/requests`,
    { signal },
  );
  if (!isRecord(value) || !Array.isArray(value.requests) || !value.requests.every(isRequestSummary)) {
    throw new Error("Invalid captured request list response");
  }
  return value.requests;
}

export async function getRequest(
  requestId: RequestId,
  signal?: AbortSignal,
): Promise<RequestDetails> {
  const value = await requestJson(`/api/requests/${encodeURIComponent(requestId)}`, { signal });
  if (
    !isRecord(value) ||
    !isRequestSummary(value) ||
    !isEndpointId(value.endpoint_id) ||
    !isRecord(value.headers) ||
    !isRecord(value.query_params) ||
    typeof value.content_type !== "string" ||
    typeof value.body !== "string"
  ) {
    throw new Error("Invalid captured request response");
  }
  return {
    id: value.id,
    method: value.method,
    received_at: value.received_at,
    endpoint_id: value.endpoint_id,
    headers: value.headers,
    query_params: value.query_params,
    content_type: value.content_type,
    body: value.body,
  };
}

export async function replayRequest(
  { requestId, destinationUrl }: { requestId: RequestId; destinationUrl: string },
): Promise<ReplayOutcome> {
  const value = await requestJson(
    `/api/requests/${encodeURIComponent(requestId)}/replay`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ destination_url: destinationUrl }),
    },
  );
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    !isRequestId(value.original_request_id) ||
    typeof value.status !== "string" ||
    (value.response_status !== null && typeof value.response_status !== "number") ||
    (value.duration_ms !== null && typeof value.duration_ms !== "number") ||
    (value.error_category != null && typeof value.error_category !== "string") ||
    (value.sent_at !== undefined && typeof value.sent_at !== "string")
  ) {
    throw new Error("Invalid replay response");
  }
  return {
    id: value.id,
    original_request_id: value.original_request_id,
    status: value.status,
    response_status: value.response_status,
    duration_ms: value.duration_ms,
    error_category: value.error_category,
    sent_at: value.sent_at,
  };
}
