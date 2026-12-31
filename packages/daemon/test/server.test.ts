import { test } from "node:test";
import assert from "node:assert/strict";
import { createDaemonServer } from "../src/server.ts";

async function withServer(fn: (base: string) => Promise<void>): Promise<void> {
  const server = createDaemonServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("server has no address");
  }
  try {
    await fn(`http://127.0.0.1:${address.port}`);
  } finally {
    server.close();
  }
}

test("GET /health returns ok", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.service, "vigilgate-daemon");
  });
});

test("unknown route is denied with 404", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/anything-else`);
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.equal(body.ok, false);
  });
});
