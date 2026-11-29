import { afterEach, expect, test, vi } from "vitest";

import config from "../next.config";
import {
  BackendApiError,
  createEndpoint,
  getRequest,
  listEndpointRequests,
  listEndpoints,
  replayRequest,
} from "../src/lib/api";

const endpoint = {
  id: "00000000-0000-4000-8000-000000000001",
  webhook_url: "https://hooks.example.test/webhook/test",
  created_at: "2026-11-28T12:00:00Z",
  is_active: true,
};
const summary = {
  id: "00000000-0000-4000-8000-000000000002",
  method: "POST",
  received_at: "2026-11-28T12:01:00Z",
};
const details = {
  ...summary,
  endpoint_id: endpoint.id,
  headers: { "x-event": "created" },
  query_params: { source: "test" },
  content_type: "text/plain",
  body: "example event",
};

afterEach(() => vi.unstubAllGlobals());

test("creates an endpoint and retrieves its summary and original request", async () => {
  const fetchMock = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(endpoint, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ requests: [summary] }))
    .mockResolvedValueOnce(Response.json(details));
  vi.stubGlobal("fetch", fetchMock);

  const created = await createEndpoint("Demo");
  expect(created).toEqual(endpoint);
  expect(fetchMock).toHaveBeenNthCalledWith(1, "/api/endpoints", expect.objectContaining({
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Demo" }),
  }));

  const requests = await listEndpointRequests(created.id);
  expect(requests).toEqual([summary]);
  expect(fetchMock.mock.calls[1]?.[0]).toBe(`/api/endpoints/${endpoint.id}/requests`);

  const [request] = requests;
  if (!request) throw new Error("Expected the captured request");
  await expect(getRequest(request.id)).resolves.toEqual(details);
  expect(fetchMock.mock.calls[2]?.[0]).toBe(`/api/requests/${summary.id}`);
});

test("reads saved endpoint summaries", async () => {
  const summary = { id: endpoint.id, created_at: endpoint.created_at, is_active: true };
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json([summary]),
  );
  vi.stubGlobal("fetch", fetchMock);
  await expect(listEndpoints()).resolves.toEqual([summary]);
  expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/endpoints");
});

test("rejects malformed endpoint data", async () => {
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({ ...endpoint, id: "invalid" }, { status: 201 }),
  ));
  await expect(createEndpoint("Demo")).rejects.toThrow("Invalid endpoint response");
});

test("exposes backend HTTP failures with their status", async () => {
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({ detail: "Unavailable" }, { status: 503 }),
  ));
  const result = createEndpoint("Demo");
  await expect(result).rejects.toBeInstanceOf(BackendApiError);
  await expect(result).rejects.toMatchObject({ status: 503 });
});

test("posts a replay and returns its recorded destination failure", async () => {
  const outcome = {
    id: "00000000-0000-4000-8000-000000000003",
    original_request_id: summary.id,
    status: "failure",
    response_status: null,
    duration_ms: 250,
    error_category: "timeout",
  };
  const fetchMock = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(endpoint))
    .mockResolvedValueOnce(Response.json({ requests: [summary] }))
    .mockResolvedValueOnce(Response.json(outcome));
  vi.stubGlobal("fetch", fetchMock);
  const created = await createEndpoint("Demo");
  const [request] = await listEndpointRequests(created.id);
  if (!request) throw new Error("Expected the captured request");
  const destinationUrl = "https://receiver.example.test/events";
  await expect(replayRequest({ requestId: request.id, destinationUrl })).resolves.toMatchObject(outcome);
  expect(fetchMock).toHaveBeenNthCalledWith(3, `/api/requests/${summary.id}/replay`, expect.objectContaining({
    method: "POST",
    body: JSON.stringify({ destination_url: destinationUrl }),
  }));
});

test("forwards the same-origin replay route to FastAPI", async () => {
  const rules = await config.rewrites?.();
  expect(rules).toEqual(expect.arrayContaining([
    expect.objectContaining({
      source: "/api/requests/:id/replay",
      destination: expect.stringMatching(/\/api\/requests\/:id\/replay$/),
    }),
  ]));
});
