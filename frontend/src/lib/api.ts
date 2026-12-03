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

export type WebhookEndpoint = {
  id: EndpointId;
  name: string;
  webhook_url: string;
  created_at: string;
  expires_at: string;
  is_active: boolean;
};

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

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function parseWebhookEndpoint(value: unknown): WebhookEndpoint {
  if (
    !isRecord(value) ||
    !isEndpointId(value.id) ||
    typeof value.name !== "string" ||
    value.name.trim().length === 0 ||
    !isHttpUrl(value.webhook_url) ||
    !isTimestamp(value.created_at) ||
    !isTimestamp(value.expires_at) ||
    typeof value.is_active !== "boolean"
  ) {
    throw new Error("Invalid endpoint response");
  }
  return {
    id: value.id,
    name: value.name,
    webhook_url: value.webhook_url,
    created_at: value.created_at,
    expires_at: value.expires_at,
    is_active: value.is_active,
  };
}

export async function createEndpoint(name: string): Promise<WebhookEndpoint> {
  async function create() {
    const value = await requestJson("/api/endpoints", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    return parseWebhookEndpoint(value);
  }

  // Serialize first creates across tabs so they can reuse the cookie.
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request("webhook-inspector:create-endpoint", create) : create();
}

export async function listEndpoints(signal?: AbortSignal): Promise<WebhookEndpoint[]> {
  const value = await requestJson("/api/endpoints", { signal });
  if (!Array.isArray(value)) throw new Error("Invalid endpoint list response");
  return value.map(parseWebhookEndpoint);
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

type ReplayDraft = {
  method: string;
  headers: Record<string, string>;
  query_params: Record<string, string>;
  body: string;
};

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((item) => typeof item === "string");
}

export function formatCapturedBody(body: string): string {
  try {
    JSON.parse(body);
    return body.trim();
  } catch {
    return JSON.stringify(body);
  }
}

// The document is already validated. Track top-level members to keep the
// body's source tokens, including numbers that JavaScript cannot round-trip.
function replayBodySource(text: string): string {
  let depth = 0;
  let bodyStart = -1;
  let body = "";
  for (const token of text.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}\[\],]/g)) {
    const [part] = token;
    if (depth === 1 && part.endsWith(":") && JSON.parse(part.slice(0, -1)) === "body") {
      bodyStart = token.index + part.length;
    }
    if (depth === 1 && bodyStart !== -1 && (part === "," || part === "}")) {
      body = text.slice(bodyStart, token.index).trim();
      bodyStart = -1;
    }
    if (part === "{" || part === "[") depth++;
    if (part === "}" || part === "]") depth--;
  }
  return body;
}

export function parseReplayDraft(text: string, capture: RequestDetails): ReplayDraft {
  const value: unknown = JSON.parse(text);
  if (
    !isRecord(value) ||
    typeof value.method !== "string" ||
    !isStringRecord(value.headers) ||
    !isStringRecord(value.query_params) ||
    !("body" in value) ||
    (value.content_type !== undefined && typeof value.content_type !== "string")
  ) {
    throw new Error("Invalid replay draft");
  }

  const headers = Object.fromEntries(
    Object.entries(value.headers).map(([name, content]) => [name.toLowerCase(), content]),
  );
  const hadContentTypeHeader = Object.keys(capture.headers).some((name) => name.toLowerCase() === "content-type");
  if (value.content_type !== undefined && (
    value.content_type !== capture.content_type || (!hadContentTypeHeader && !("content-type" in headers))
  )) {
    headers["content-type"] = value.content_type;
  }

  const mediaType = headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
  const isJson = mediaType === "application/json" || mediaType?.endsWith("+json");
  const bodySource = replayBodySource(text);
  // Textareas normalize line endings. Restore the captured bytes if the body
  // still matches what the editor showed.
  const capturedSource = formatCapturedBody(capture.body).replace(/\r\n?/g, "\n");
  const body = bodySource === capturedSource
    ? capture.body
    : typeof value.body === "string" && !isJson
      ? value.body
      : bodySource;
  return { method: value.method, headers, query_params: value.query_params, body };
}

export async function replayRequest(
  { requestId, destinationUrl, request }: {
    requestId: RequestId;
    destinationUrl: string;
    request?: ReplayDraft;
  },
): Promise<ReplayOutcome> {
  const value = await requestJson(
    `/api/requests/${encodeURIComponent(requestId)}/replay`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ destination_url: destinationUrl, request }),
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
