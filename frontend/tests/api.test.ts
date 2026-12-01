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
  name: "Demo",
  webhook_url: "https://hooks.example.test/webhook/test",
  created_at: "2026-11-28T12:00:00Z",
  expires_at: "2026-12-05T12:00:00Z",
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

test("reads endpoint names, URLs, and expiry from the saved list", async () => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json([endpoint]),
  );
  vi.stubGlobal("fetch", fetchMock);
  await expect(listEndpoints()).resolves.toEqual([endpoint]);
  expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/endpoints");
});

test.each([
  ["id", "invalid"],
  ["name", ""],
  ["webhook_url", "javascript:alert(1)"],
  ["created_at", "invalid"],
  ["expires_at", "invalid"],
  ["is_active", "yes"],
])("rejects a malformed %s in both endpoint responses", async (field, value) => {
  const malformed = { ...endpoint, [field]: value };
  vi.stubGlobal("fetch", vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(malformed, { status: 201 }))
    .mockResolvedValueOnce(Response.json([malformed])));
  await expect(createEndpoint("Demo")).rejects.toThrow("Invalid endpoint response");
  await expect(listEndpoints()).rejects.toThrow("Invalid endpoint response");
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

test("waits for the first create response before sending a second create when Web Locks are available", async () => {
  let tail = Promise.resolve();
  const locks = {
    request<T>(_name: string, run: () => Promise<T>): Promise<T> {
      const result = tail.then(run);
      tail = result.then(() => undefined, () => undefined);
      return result;
    },
  };
  vi.stubGlobal("navigator", { locks });
  let finishFirst: (response: Response) => void = () => {};
  const firstResponse = new Promise<Response>((resolve) => {
    finishFirst = resolve;
  });
  const fetchMock = vi.fn<typeof fetch>()
    .mockReturnValueOnce(firstResponse)
    .mockResolvedValueOnce(Response.json({ ...endpoint, name: "Second" }, { status: 201 }));
  vi.stubGlobal("fetch", fetchMock);

  const first = createEndpoint("Demo");
  const second = createEndpoint("Second");
  await Promise.resolve();
  expect(fetchMock).toHaveBeenCalledTimes(1);

  finishFirst(Response.json(endpoint, { status: 201 }));
  await expect(Promise.all([first, second])).resolves.toEqual([
    endpoint,
    { ...endpoint, name: "Second" },
  ]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
