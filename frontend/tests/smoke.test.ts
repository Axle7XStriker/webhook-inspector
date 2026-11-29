import { expect, test } from "vitest";
import { GET } from "../src/app/api/health/route";

test("health route returns ok", async () => {
  const response = GET();

  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toEqual({
    status: "ok",
    version: "dev",
    env: "local",
  });
});
