import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, mkdir, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDaemonServer } from "../src/server.ts";

async function withServer(
  repoRoot: string | undefined,
  fn: (base: string) => Promise<void>
): Promise<void> {
  const server = createDaemonServer({ repoRoot });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("server has no address");
  }
  try {
    await fn(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function makeRepo(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "vigilgate-test-"));
  await writeFile(join(dir, "README.md"), "# hello\nline2\nline3\n");
  await writeFile(join(dir, "main.ts"), "const x = 1;\nconst y = 2;\n");
  await mkdir(join(dir, "src"));
  await writeFile(
    join(dir, "src", "util.ts"),
    "export function add(a: number, b: number) {\n  return a + b;\n}\n"
  );
  // secret file that must be blocked
  await writeFile(join(dir, ".env"), "SECRET=abc");
  // dotfile that must be skipped in tree
  await writeFile(join(dir, ".hidden"), "hidden");
  return dir;
}

// ── existing tests ────────────────────────────────────────────────────────────

test("GET /health returns ok", async () => {
  await withServer(undefined, async (base) => {
    const res = await fetch(`${base}/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.service, "vigilgate-daemon");
  });
});

test("unknown route is denied with 404", async () => {
  await withServer(undefined, async (base) => {
    const res = await fetch(`${base}/anything-else`);
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.equal(body.ok, false);
  });
});

test("GET /tree lists repo files, skips dotfiles and secret files", async () => {
  const repo = await makeRepo();
  try {
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/tree`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.ok(Array.isArray(body.files));
      assert.ok(body.files.includes("README.md"));
      assert.ok(body.files.includes("main.ts"));
      assert.ok(body.files.includes("src/util.ts"));
      assert.ok(!body.files.includes(".hidden"));
      assert.ok(!body.files.includes(".env"));
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("GET /read returns requested line slice", async () => {
  const repo = await makeRepo();
  try {
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/read?path=README.md&start=1&end=2`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.path, "README.md");
      assert.equal(body.start, 1);
      assert.equal(body.end, 2);
      assert.equal(body.content, "# hello\nline2");
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("GET /search returns matches capped at 100", async () => {
  const repo = await makeRepo();
  try {
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/search?q=const`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.ok(Array.isArray(body));
      assert.ok(body.length > 0);
      assert.ok(body.length <= 100);
      for (const match of body) {
        assert.ok(typeof match.path === "string");
        assert.ok(typeof match.line === "number");
        assert.ok(typeof match.text === "string");
        assert.ok(match.text.includes("const"));
      }
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("GET /read rejects path traversal (..)", async () => {
  const repo = await makeRepo();
  try {
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/read?path=../etc/passwd`);
      assert.equal(res.status, 403);
      const body = await res.json();
      assert.equal(body.ok, false);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("GET /read rejects absolute path", async () => {
  const repo = await makeRepo();
  try {
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/read?path=/etc/passwd`);
      assert.equal(res.status, 403);
      const body = await res.json();
      assert.equal(body.ok, false);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("GET /read rejects secret files (.env)", async () => {
  const repo = await makeRepo();
  try {
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/read?path=.env`);
      assert.equal(res.status, 403);
      const body = await res.json();
      assert.equal(body.ok, false);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("GET /read rejects symlink escaping repo root (file)", async () => {
  const repo = await makeRepo();
  try {
    await symlink("/etc/passwd", join(repo, "escape.txt"));
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/read?path=escape.txt`);
      assert.equal(res.status, 403);
      const body = await res.json();
      assert.equal(body.ok, false);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

// ── point 1: search must not return matches from secret files ─────────────────

test("/search does not return matches from secret files (credentials.json)", async () => {
  const repo = await makeRepo();
  try {
    // credentials.json matches /^credentials/ — no leading dot, so not caught
    // by the dotfile rule; must be caught by isSecretFile
    await writeFile(join(repo, "credentials.json"), "UNIQUE_SECRET_TOKEN_XYZ");
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/search?q=UNIQUE_SECRET_TOKEN_XYZ`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.ok(Array.isArray(body));
      // Must return zero matches — the secret file must not be scanned
      assert.equal(body.length, 0);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

// ── point 2: symlinked directory escaping repo root ───────────────────────────

test("/tree does not follow symlinked directory escaping repo root", async () => {
  const repo = await makeRepo();
  // Create an outside directory with a file
  const outside = await mkdtemp(join(tmpdir(), "vigilgate-outside-"));
  try {
    await writeFile(join(outside, "secret.txt"), "outside content");
    await symlink(outside, join(repo, "leaked-dir"));
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/tree`);
      assert.equal(res.status, 200);
      const body = await res.json();
      // No file from the outside directory must appear
      for (const f of body.files as string[]) {
        assert.ok(!f.startsWith("leaked-dir"), `leaked path in tree: ${f}`);
      }
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("/search does not scan files inside symlinked directory escaping repo root", async () => {
  const repo = await makeRepo();
  const outside = await mkdtemp(join(tmpdir(), "vigilgate-outside-"));
  try {
    await writeFile(join(outside, "secret.txt"), "OUTSIDE_UNIQUE_CONTENT");
    await symlink(outside, join(repo, "leaked-dir"));
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/search?q=OUTSIDE_UNIQUE_CONTENT`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.length, 0);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

// ── point 3: binary and large file handling ───────────────────────────────────

test("/read rejects binary file with 415", async () => {
  const repo = await makeRepo();
  try {
    const buf = Buffer.alloc(16, 0x41); // 'A' * 16
    buf[4] = 0x00; // inject null byte
    await writeFile(join(repo, "binary.bin"), buf);
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/read?path=binary.bin`);
      assert.equal(res.status, 415);
      const body = await res.json();
      assert.equal(body.ok, false);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("/read rejects file over 1 MB with 413", async () => {
  const repo = await makeRepo();
  try {
    const big = Buffer.alloc(1 * 1024 * 1024 + 1, 0x41); // 1 MB + 1 byte
    await writeFile(join(repo, "big.txt"), big);
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/read?path=big.txt`);
      assert.equal(res.status, 413);
      const body = await res.json();
      assert.equal(body.ok, false);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("/search skips binary files", async () => {
  const repo = await makeRepo();
  try {
    const buf = Buffer.alloc(16, 0x41);
    buf[4] = 0x00;
    // embed the search term in the binary buffer as text before the null byte
    buf.write("BINSEARCH", 0);
    buf[9] = 0x00; // null byte after the term
    await writeFile(join(repo, "binary.bin"), buf);
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/search?q=BINSEARCH`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.length, 0);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("/search skips files over 1 MB", async () => {
  const repo = await makeRepo();
  try {
    // Build a large text file containing the search term
    const line = "LARGESEARCH repeated content\n";
    const repeat = Math.ceil((1 * 1024 * 1024 + 1) / line.length);
    await writeFile(join(repo, "large.txt"), line.repeat(repeat));
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/search?q=LARGESEARCH`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.length, 0);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

// ── point 4: boundary safety — /tmp/repo must not allow /tmp/repo-evil ────────

test("/read rejects path that resolves to a sibling directory (boundary safety)", async () => {
  const repo = await makeRepo();
  // Create a sibling directory with the same prefix
  const evil = repo + "-evil";
  try {
    await mkdir(evil);
    await writeFile(join(evil, "file.txt"), "evil content");
    // Construct a traversal that lands in repo-evil via ../repo-evil/file.txt
    const repoName = repo.split("/").pop()!;
    const traversal = `../${repoName}-evil/file.txt`;
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/read?path=${encodeURIComponent(traversal)}`);
      assert.equal(res.status, 403);
      const body = await res.json();
      assert.equal(body.ok, false);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
    await rm(evil, { recursive: true, force: true });
  }
});

// ── point 5: percent-encoded traversal ───────────────────────────────────────

test("/read rejects percent-encoded traversal (%2e%2e%2f)", async () => {
  const repo = await makeRepo();
  try {
    await withServer(repo, async (base) => {
      // Send the encoded form directly; fetch will not re-encode it
      const res = await fetch(`${base}/read?path=%2e%2e%2fetc%2fpasswd`);
      assert.equal(res.status, 403);
      const body = await res.json();
      assert.equal(body.ok, false);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

// ── point 6: nested secret files ─────────────────────────────────────────────

test("/read rejects nested secret file (config/.env.local)", async () => {
  const repo = await makeRepo();
  try {
    await mkdir(join(repo, "config"));
    await writeFile(join(repo, "config", ".env.local"), "DB_PASS=secret");
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/read?path=config/.env.local`);
      assert.equal(res.status, 403);
      const body = await res.json();
      assert.equal(body.ok, false);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("/read rejects nested secret file (keys/prod.pem)", async () => {
  const repo = await makeRepo();
  try {
    await mkdir(join(repo, "keys"));
    await writeFile(join(repo, "keys", "prod.pem"), "-----BEGIN CERTIFICATE-----");
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/read?path=keys/prod.pem`);
      assert.equal(res.status, 403);
      const body = await res.json();
      assert.equal(body.ok, false);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("/tree hides nested secret files (config/.env.local and keys/prod.pem)", async () => {
  const repo = await makeRepo();
  try {
    await mkdir(join(repo, "config"));
    await writeFile(join(repo, "config", ".env.local"), "DB_PASS=secret");
    await mkdir(join(repo, "keys"));
    await writeFile(join(repo, "keys", "prod.pem"), "-----BEGIN CERTIFICATE-----");
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/tree`);
      assert.equal(res.status, 200);
      const body = await res.json();
      const files: string[] = body.files;
      assert.ok(!files.includes("config/.env.local"), "config/.env.local must be hidden");
      assert.ok(!files.includes("keys/prod.pem"), "keys/prod.pem must be hidden");
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

// ── point 7: missing / invalid params return 400 ─────────────────────────────

test("/read with no path returns 400", async () => {
  const repo = await makeRepo();
  try {
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/read`);
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.ok, false);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("/read with start > end returns 400", async () => {
  const repo = await makeRepo();
  try {
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/read?path=README.md&start=10&end=5`);
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.ok, false);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("/search with empty q returns 400", async () => {
  const repo = await makeRepo();
  try {
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/search?q=`);
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.ok, false);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});
