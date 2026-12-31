import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import {
  treeList,
  readSlice,
  searchFiles,
  PathError,
  BinaryFileError,
  FileTooLargeError,
} from "./files.ts";

export interface DaemonOptions {
  host?: string;
  port?: number;
  repoRoot?: string;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json" });
  res.end(payload);
}

function repoError(res: ServerResponse): void {
  sendJson(res, 503, { ok: false, error: "VIGILGATE_REPO not configured" });
}

export function createDaemonServer(options: DaemonOptions = {}): Server {
  const repoRoot = options.repoRoot ?? process.env["VIGILGATE_REPO"];

  async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");

    if (req.method === "GET" && url.pathname === "/health") {
      sendJson(res, 200, { ok: true, service: "vigilgate-daemon" });
      return;
    }

    if (req.method === "GET" && url.pathname === "/tree") {
      if (!repoRoot) { repoError(res); return; }
      try {
        const files = await treeList(repoRoot);
        sendJson(res, 200, { ok: true, files });
      } catch {
        sendJson(res, 500, { ok: false, error: "internal_error" });
      }
      return;
    }

    if (req.method === "GET" && url.pathname === "/read") {
      if (!repoRoot) { repoError(res); return; }
      const path = url.searchParams.get("path") ?? "";
      if (!path) {
        sendJson(res, 400, { ok: false, error: "path is required" });
        return;
      }
      const startParam = url.searchParams.get("start");
      const endParam = url.searchParams.get("end");
      const start = startParam !== null ? parseInt(startParam, 10) : 1;
      const end = endParam !== null ? parseInt(endParam, 10) : 9_999_999;
      if (
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < 1 ||
        end < 1 ||
        start > end
      ) {
        sendJson(res, 400, { ok: false, error: "start and end must be positive integers with start <= end" });
        return;
      }
      try {
        const result = await readSlice(repoRoot, path, start, end);
        sendJson(res, 200, result);
      } catch (err) {
        if (err instanceof PathError) {
          sendJson(res, 403, { ok: false, error: err.message });
        } else if (err instanceof BinaryFileError) {
          sendJson(res, 415, { ok: false, error: err.message });
        } else if (err instanceof FileTooLargeError) {
          sendJson(res, 413, { ok: false, error: err.message });
        } else {
          sendJson(res, 500, { ok: false, error: "internal_error" });
        }
      }
      return;
    }

    if (req.method === "GET" && url.pathname === "/search") {
      if (!repoRoot) { repoError(res); return; }
      const q = url.searchParams.get("q") ?? "";
      if (!q) {
        sendJson(res, 400, { ok: false, error: "q is required" });
        return;
      }
      try {
        const matches = await searchFiles(repoRoot, q);
        sendJson(res, 200, matches);
      } catch {
        sendJson(res, 500, { ok: false, error: "internal_error" });
      }
      return;
    }

    // Fail closed: anything not explicitly allowed is denied.
    sendJson(res, 404, { ok: false, error: "not_found" });
  }

  return createServer((req, res) => {
    handleRequest(req, res).catch(() => {
      sendJson(res, 500, { ok: false, error: "internal_error" });
    });
  });
}

export function startDaemon(options: DaemonOptions = {}): Server {
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 8787;
  const server = createDaemonServer(options);
  server.listen(port, host, () => {
    console.log(`vigilgate daemon listening on http://${host}:${port}`);
  });
  return server;
}
