// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import Home from "../src/app/page";

const endpoint = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Demo",
  webhook_url: "https://hooks.example.test/webhook/test",
  created_at: "2026-11-28T12:00:00Z",
  expires_at: new Date(Date.now() + 7 * 86400_000).toISOString(),
  is_active: true,
};
const summary = {
  id: "00000000-0000-4000-8000-000000000002",
  method: "POST",
  received_at: "2026-11-28T12:01:00Z",
};
const detail = {
  ...summary,
  endpoint_id: endpoint.id,
  headers: { "x-event": "created" },
  query_params: { source: "fixture" },
  content_type: "text/plain",
  body: "original webhook payload",
};

let container: HTMLDivElement;
let root: Root;
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchMock);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

async function renderInspector(savedEndpoints: unknown[] = []) {
  fetchMock.mockResolvedValueOnce(Response.json(savedEndpoints));
  await act(async () => root.render(<Home />));
}

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function buttonContaining(label: string) {
  return [...container.querySelectorAll("button")].find((button) =>
    button.textContent?.includes(label),
  );
}

async function click(label: string) {
  const button = buttonContaining(label);
  if (!button) throw new Error(`Expected a button containing "${label}"`);
  await act(async () => button.click());
}

function endpointOption(name: string) {
  return [...container.querySelectorAll("#endpoint option")].find((option) => option.textContent?.includes(name));
}

async function selectEndpoint() {
  const select = container.querySelector<HTMLSelectElement>("#endpoint");
  if (!select) throw new Error("Expected the endpoint selector");
  await act(async () => {
    select.value = endpoint.id;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function enterValue(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const setValue = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set;
  if (!setValue) throw new Error("Unable to set the input value");
  await act(async () => {
    setValue.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submitEndpoint(name: string) {
  const input = container.querySelector<HTMLInputElement>('input[name="name"]');
  if (!input) throw new Error("Expected the endpoint name input");
  await enterValue(input, name);
  await click("Create Endpoint");
}

async function openCapturedRequest(captured = detail) {
  await renderInspector();
  fetchMock
    .mockResolvedValueOnce(Response.json(endpoint, { status: 201 }))
    .mockResolvedValueOnce(Response.json([endpoint]))
    .mockResolvedValueOnce(Response.json({ requests: [summary] }))
    .mockResolvedValueOnce(Response.json(captured));
  await submitEndpoint("Demo");
  expect(container.querySelector(".creation-toast[role=status]")?.textContent).toContain("Created Demo.");
  await selectEndpoint();
  expect(container.querySelector<HTMLSelectElement>("#endpoint")?.value).toBe(endpoint.id);
  await click(summary.id);
}

test("creates an endpoint and keeps the request list visible during inspection", async () => {
  await openCapturedRequest();
  expect(container.textContent).toContain(endpoint.webhook_url);
  expect(container.textContent).toContain("Request " + summary.id);
  const preview = container.querySelector<HTMLTextAreaElement>("textarea.payload");
  expect(JSON.parse(preview?.value ?? "null")).toEqual(detail);

  expect(container.querySelector(`time[datetime="${detail.received_at}"]`)).not.toBeNull();
  expect(document.activeElement?.textContent).toContain(summary.id);
  expect(buttonContaining(summary.id)?.getAttribute("aria-pressed")).toBe("true");
  expect(buttonContaining("Back to requests")).toBeUndefined();
});

test("displays a captured JSON body as a nested JSON value", async () => {
  const body = { order: { id: 42 }, items: ["demo"], paid: false };
  const capture = { ...detail, content_type: "application/json", body: JSON.stringify(body) };
  await openCapturedRequest(capture);
  const preview = container.querySelector<HTMLTextAreaElement>("textarea.payload");
  expect(JSON.parse(preview?.value ?? "null")).toEqual({ ...capture, body });
});

test("preserves large numbers in the captured JSON body preview", async () => {
  const body = '{"id":9007199254740993,"amount":1e400,"zero":-0}';
  await openCapturedRequest({ ...detail, content_type: "application/json", body });
  const preview = container.querySelector<HTMLTextAreaElement>("textarea.payload");
  expect(preview?.value).toContain(body);
});

test("keeps the refreshed list when an earlier load finishes after creation", async () => {
  vi.useFakeTimers();
  fetchMock
    .mockReturnValueOnce(new Promise((resolve) => {
      window.setTimeout(() => resolve(Response.json([])), 1_000);
    }))
    .mockResolvedValueOnce(Response.json(endpoint, { status: 201 }))
    .mockResolvedValueOnce(Response.json([endpoint]));
  await act(async () => root.render(<Home />));
  await submitEndpoint(endpoint.name);
  expect(endpointOption(endpoint.name)).toBeDefined();

  await act(async () => vi.advanceTimersByTimeAsync(1_000));
  expect(endpointOption(endpoint.name)).toBeDefined();
});

test("dismisses a failed creation notice and preserves the entered name", async () => {
  vi.useFakeTimers();
  await renderInspector();
  fetchMock.mockResolvedValueOnce(Response.json({}, { status: 503 }));
  await submitEndpoint("Demo");
  expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/could not create/i);
  expect(container.querySelector<HTMLInputElement>('input[name="name"]')?.value).toBe("Demo");
  expect(endpointOption("Demo")).toBeUndefined();
  await act(async () => vi.advanceTimersByTimeAsync(6_000));
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

test("polls the selected endpoint and displays events captured after selection", async () => {
  vi.useFakeTimers();
  await renderInspector();
  fetchMock
    .mockResolvedValueOnce(Response.json(endpoint, { status: 201 }))
    .mockResolvedValueOnce(Response.json([endpoint]))
    .mockResolvedValueOnce(Response.json({ requests: [] }))
    .mockResolvedValueOnce(Response.json({ requests: [summary] }));

  await submitEndpoint("Demo");
  await selectEndpoint();
  expect(container.textContent).toMatch(/no requests captured/i);
  await act(async () => vi.advanceTimersByTimeAsync(3_000));
  expect(buttonContaining(summary.id)).toBeDefined();
});

test("sends a replay draft and displays the destination outcome", async () => {
  const capture = { ...detail, content_type: "application/json", body: '{"original":true}' };
  await openCapturedRequest(capture);
  const editor = container.querySelector<HTMLTextAreaElement>("textarea");
  if (!editor) throw new Error("Expected a raw request editor");
  expect(editor.readOnly).toBe(true);
  const rawRequest = editor.value;
  await click("Edit replay request");
  expect(container.querySelector("textarea")).toBe(editor);
  expect(editor.readOnly).toBe(false);
  expect(editor.value).toBe(rawRequest);
  expect(JSON.parse(editor.value).body).toEqual({ original: true });
  expect(buttonContaining("Done")?.parentElement).toBe(buttonContaining("Discard")?.parentElement);
  expect(document.activeElement).toBe(editor);
  const draft = {
    method: "PATCH",
    headers: { "content-type": "application/json", "x-event": "modified" },
    query_params: { edited: "yes" },
    body: '{"id":9007199254740993}',
  };
  const { body, ...fields } = draft;
  const editedRequest = JSON.stringify({ ...capture, ...fields, body: null })
    .replace('"body":null', '"body":' + body);
  await enterValue(editor, editedRequest);
  await click("Done");
  expect(editor.readOnly).toBe(true);
  expect(editor.value).toBe(editedRequest);

  const destination = container.querySelector<HTMLInputElement>('input[type="url"]');
  expect(destination, "Expected a replay destination field").not.toBeNull();
  if (!destination) throw new Error("Expected a replay destination field");

  const destinationUrl = "https://receiver.example.test/events";
  fetchMock.mockResolvedValueOnce(Response.json({
    id: "00000000-0000-4000-8000-000000000003",
    original_request_id: summary.id,
    status: "success",
    response_status: 202,
    duration_ms: 34,
  }));
  await enterValue(destination, destinationUrl);
  await click("Replay");
  expect(fetchMock).toHaveBeenLastCalledWith(
    `/api/requests/${summary.id}/replay`,
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ destination_url: destinationUrl, request: draft }),
    }),
  );
  expect(container.textContent).toMatch(/success/i);
  expect(container.textContent).toContain("202");

  await click("Discard");
  expect(editor.value).toBe(rawRequest);
});

test("replays the exact captured body after a method-only edit", async () => {
  const body = '\r\n  {\r\n    "original": true\r\n  }\r\n';
  await openCapturedRequest({ ...detail, content_type: "application/json", body });
  const editor = container.querySelector<HTMLTextAreaElement>("textarea.payload");
  const destination = container.querySelector<HTMLInputElement>('input[type="url"]');
  if (!editor || !destination) throw new Error("Expected the replay form");

  await click("Edit replay request");
  await enterValue(editor, editor.value.replace('"method": "POST"', '"method": "PUT"'));
  await click("Done");
  await enterValue(destination, "https://receiver.example.test/events");
  fetchMock.mockResolvedValueOnce(Response.json({
    id: "00000000-0000-4000-8000-000000000003",
    original_request_id: summary.id,
    status: "success",
    response_status: 202,
    duration_ms: 34,
  }));
  await click("Replay");

  const payload = JSON.parse(String(fetchMock.mock.lastCall?.[1]?.body));
  expect(payload.request.method).toBe("PUT");
  expect(payload.request.body).toBe(body);
});

test("shows a restored endpoint's name, URL, and status", async () => {
  await renderInspector([endpoint]);
  const item = endpointOption(endpoint.name);
  expect(item?.textContent).toBe(endpoint.name);
  fetchMock.mockResolvedValueOnce(Response.json({ requests: [summary] }));
  await selectEndpoint();
  expect(container.textContent).toContain(endpoint.webhook_url);
  expect(buttonContaining(summary.id)).toBeDefined();
});

test("copies a restored endpoint's webhook URL", async () => {
  const writeText = vi.fn<(value: string) => Promise<void>>().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  await renderInspector([endpoint]);
  fetchMock.mockResolvedValueOnce(Response.json({ requests: [] }));
  await selectEndpoint();
  const copy = container.querySelector<HTMLButtonElement>(`button[aria-label="Copy URL for ${endpoint.name}"]`);
  if (!copy) throw new Error("Expected an accessible copy button");
  await act(async () => copy.click());
  expect(writeText).toHaveBeenCalledWith(endpoint.webhook_url);
  expect(container.textContent).toContain("Webhook URL copied.");
});

test("shows inactive endpoints in the owner's list", async () => {
  await renderInspector([{ ...endpoint, is_active: false }]);
  expect(endpointOption(endpoint.name)?.textContent).toContain("Inactive");
});

test("clears the selected endpoint and capture when it expires, even if refresh fails", async () => {
  vi.useFakeTimers();
  await renderInspector([{ ...endpoint, expires_at: new Date(Date.now() + 1_000).toISOString() }]);
  fetchMock
    .mockResolvedValueOnce(Response.json({ requests: [summary] }))
    .mockResolvedValueOnce(Response.json(detail));
  await selectEndpoint();
  await click(summary.id);
  expect(container.querySelector<HTMLTextAreaElement>("textarea.payload")?.value).toContain(detail.body);

  fetchMock.mockResolvedValueOnce(Response.json({}, { status: 503 }));
  await act(async () => vi.advanceTimersByTimeAsync(1_000));
  expect(endpointOption(endpoint.name)).toBeUndefined();
  expect(container.textContent).not.toContain(detail.body);
  expect(container.textContent).toContain("Select an endpoint to see its requests.");
});

test("keeps the detail visible when polling fails and preserves focus on retry", async () => {
  vi.useFakeTimers();
  await openCapturedRequest();
  fetchMock
    .mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ requests: [summary] }));

  await act(async () => vi.advanceTimersByTimeAsync(2_500));
  expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/retrying automatically/i);
  expect(container.querySelector<HTMLTextAreaElement>("textarea.payload")?.value).toContain(detail.body);

  const name = container.querySelector<HTMLInputElement>("#endpoint-name");
  if (!name) throw new Error("Expected the endpoint name input");
  name.focus();
  await act(async () => vi.advanceTimersByTimeAsync(2_500));
  expect(buttonContaining(summary.id)).toBeDefined();
  expect(document.activeElement).toBe(name);
});
