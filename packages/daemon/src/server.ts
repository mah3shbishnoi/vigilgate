import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";

export interface DaemonOptions {
  host?: string;
  port?: number;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json" });
  res.end(payload);
}

function handleRequest(req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");

  if (req.method === "GET" && url.pathname === "/health") {
    sendJson(res, 200, { ok: true, service: "vigilgate-daemon" });
    return;
  }

  // Fail closed: anything not explicitly allowed is denied.
  sendJson(res, 404, { ok: false, error: "not_found" });
}

export function createDaemonServer(): Server {
  return createServer(handleRequest);
}

export function startDaemon(options: DaemonOptions = {}): Server {
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 8787;
  const server = createDaemonServer();
  server.listen(port, host, () => {
    console.log(`vigilgate daemon listening on http://${host}:${port}`);
  });
  return server;
}
