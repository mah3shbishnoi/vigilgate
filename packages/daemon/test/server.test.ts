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

// ── point 1 (task 001): search must not return matches from secret files ──────

test("/search does not return matches from secret files (credentials.json)", async () => {
  const repo = await makeRepo();
  try {
    await writeFile(join(repo, "credentials.json"), "UNIQUE_SECRET_TOKEN_XYZ");
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/search?q=UNIQUE_SECRET_TOKEN_XYZ`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.ok(Array.isArray(body));
      assert.equal(body.length, 0);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

// ── point 2 (task 001): symlinked directory escaping repo root ────────────────

test("/tree does not follow symlinked directory escaping repo root", async () => {
  const repo = await makeRepo();
  const outside = await mkdtemp(join(tmpdir(), "vigilgate-outside-"));
  try {
    await writeFile(join(outside, "secret.txt"), "outside content");
    await symlink(outside, join(repo, "leaked-dir"));
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/tree`);
      assert.equal(res.status, 200);
      const body = await res.json();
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

// ── point 3 (task 001): binary and large file handling ───────────────────────

test("/read rejects binary file with 415", async () => {
  const repo = await makeRepo();
  try {
    const buf = Buffer.alloc(16, 0x41);
    buf[4] = 0x00;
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
    const big = Buffer.alloc(1 * 1024 * 1024 + 1, 0x41);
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
    buf.write("BINSEARCH", 0);
    buf[9] = 0x00;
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

// ── point 4 (task 001): boundary safety ──────────────────────────────────────

test("/read rejects path that resolves to a sibling directory (boundary safety)", async () => {
  const repo = await makeRepo();
  const evil = repo + "-evil";
  try {
    await mkdir(evil);
    await writeFile(join(evil, "file.txt"), "evil content");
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

// ── point 5 (task 001): percent-encoded traversal ────────────────────────────

test("/read rejects percent-encoded traversal (%2e%2e%2f)", async () => {
  const repo = await makeRepo();
  try {
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/read?path=%2e%2e%2fetc%2fpasswd`);
      assert.equal(res.status, 403);
      const body = await res.json();
      assert.equal(body.ok, false);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

// ── point 6 (task 001): nested secret files ──────────────────────────────────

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

// ── point 7 (task 001): missing / invalid params return 400 ──────────────────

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

// ── finding 1 (task 002): secret check on resolved symlink target basename ────

test("/read rejects symlink whose target basename is a secret (notes.txt -> .env)", async () => {
  const repo = await makeRepo();
  try {
    // notes.txt is an innocent name; its target .env is a secret
    await symlink(join(repo, ".env"), join(repo, "notes.txt"));
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/read?path=notes.txt`);
      assert.equal(res.status, 403);
      const body = await res.json();
      assert.equal(body.ok, false);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("/tree does not expose symlink whose target basename is a secret (notes.txt -> .env)", async () => {
  const repo = await makeRepo();
  try {
    await symlink(join(repo, ".env"), join(repo, "notes.txt"));
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/tree`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.ok(!(body.files as string[]).includes("notes.txt"), "notes.txt must not appear in tree");
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("/search does not scan symlink whose target basename is a secret (notes.txt -> .env)", async () => {
  const repo = await makeRepo();
  try {
    await symlink(join(repo, ".env"), join(repo, "notes.txt"));
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/search?q=SECRET`);
      assert.equal(res.status, 200);
      const body = await res.json();
      // notes.txt must not appear in results
      for (const match of body as Array<{ path: string }>) {
        assert.notEqual(match.path, "notes.txt");
      }
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

// ── finding 2 (task 002): skip rules on every path segment for /read ─────────

test("/read rejects path with .git segment (.git/config)", async () => {
  const repo = await makeRepo();
  try {
    await mkdir(join(repo, ".git"));
    await writeFile(join(repo, ".git", "config"), "[core]");
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/read?path=.git/config`);
      assert.equal(res.status, 403);
      const body = await res.json();
      assert.equal(body.ok, false);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("/read rejects path with node_modules segment (node_modules/x.js)", async () => {
  const repo = await makeRepo();
  try {
    await mkdir(join(repo, "node_modules"));
    await writeFile(join(repo, "node_modules", "x.js"), "module.exports = 1;");
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/read?path=node_modules/x.js`);
      assert.equal(res.status, 403);
      const body = await res.json();
      assert.equal(body.ok, false);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

// ── finding 3 (task 002): symlink cycle in tree walk ─────────────────────────

test("/tree completes and lists each file once when a symlink cycle exists (a/link -> ..)", async () => {
  const repo = await makeRepo();
  try {
    await mkdir(join(repo, "a"));
    await writeFile(join(repo, "a", "real.ts"), "export const a = 1;\n");
    // a/link -> .. (points back to repo root — a cycle)
    await symlink("..", join(repo, "a", "link"));
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/tree`);
      assert.equal(res.status, 200);
      const body = await res.json();
      const files: string[] = body.files;
      // Must complete (no hang/crash) and list a/real.ts exactly once
      const count = files.filter((f) => f === "a/real.ts").length;
      assert.equal(count, 1, "a/real.ts must appear exactly once");
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

// ── finding 4 (task 002): search stat follows symlink for size guard ──────────

test("/search skips symlink to a file over 1 MB", async () => {
  const repo = await makeRepo();
  const outside = await mkdtemp(join(tmpdir(), "vigilgate-outside-"));
  try {
    // Create a large file outside the repo
    const line = "SYMLINK_LARGE_CONTENT\n";
    const repeat = Math.ceil((1 * 1024 * 1024 + 1) / line.length);
    const largePath = join(outside, "large.txt");
    await writeFile(largePath, line.repeat(repeat));

    // Symlink it inside the repo under an innocent name
    await symlink(largePath, join(repo, "linked-large.txt"));

    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/search?q=SYMLINK_LARGE_CONTENT`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.length, 0);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

// ── finding 5 (task 002): case-insensitive secret patterns + new patterns ─────

test("/read rejects PROD.PEM (case-insensitive .pem)", async () => {
  const repo = await makeRepo();
  try {
    await mkdir(join(repo, "keys"));
    await writeFile(join(repo, "keys", "PROD.PEM"), "-----BEGIN CERTIFICATE-----");
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/read?path=keys/PROD.PEM`);
      assert.equal(res.status, 403);
      const body = await res.json();
      assert.equal(body.ok, false);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("/read rejects Credentials.json (case-insensitive credentials)", async () => {
  const repo = await makeRepo();
  try {
    await writeFile(join(repo, "Credentials.json"), "{}");
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/read?path=Credentials.json`);
      assert.equal(res.status, 403);
      const body = await res.json();
      assert.equal(body.ok, false);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("/tree hides new secret patterns (.npmrc, .netrc, id_ed25519, *.p12, *.pfx)", async () => {
  const repo = await makeRepo();
  try {
    await writeFile(join(repo, ".npmrc"), "//registry.npmjs.org/:_authToken=secret");
    await writeFile(join(repo, ".netrc"), "machine example.com login user password pass");
    await writeFile(join(repo, "id_ed25519"), "-----BEGIN OPENSSH PRIVATE KEY-----");
    await writeFile(join(repo, "id_ecdsa"), "-----BEGIN OPENSSH PRIVATE KEY-----");
    await writeFile(join(repo, "cert.p12"), "binary");
    await writeFile(join(repo, "cert.pfx"), "binary");
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/tree`);
      assert.equal(res.status, 200);
      const body = await res.json();
      const files: string[] = body.files;
      const blocked = [".npmrc", ".netrc", "id_ed25519", "id_ecdsa", "cert.p12", "cert.pfx"];
      for (const name of blocked) {
        assert.ok(!files.includes(name), `${name} must be hidden from tree`);
      }
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

// ── finding 6 (task 002): search match text truncated to 500 chars ────────────

test("/search truncates match text to 500 characters", async () => {
  const repo = await makeRepo();
  try {
    // Write a line longer than 500 chars containing the search term
    const longLine = "TRUNCTEST " + "x".repeat(600);
    await writeFile(join(repo, "long.ts"), longLine + "\n");
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/search?q=TRUNCTEST`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.ok(body.length > 0);
      for (const match of body as Array<{ text: string }>) {
        assert.ok(match.text.length <= 500, `text length ${match.text.length} exceeds 500`);
      }
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

// ── finding 7 (task 002): strict integer parsing ─────────────────────────────

test("/read rejects non-integer start param (\"1abc\") with 400", async () => {
  const repo = await makeRepo();
  try {
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/read?path=README.md&start=1abc&end=5`);
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.ok, false);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("/read rejects float start param (\"1.5\") with 400", async () => {
  const repo = await makeRepo();
  try {
    await withServer(repo, async (base) => {
      const res = await fetch(`${base}/read?path=README.md&start=1.5&end=5`);
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.ok, false);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

// ── finding 8 (task 002): /read on a directory returns 400 ───────────────────

test("/read on a directory returns 400", async () => {
  const repo = await makeRepo();
  try {
    await withServer(repo, async (base) => {
      // "src" is a directory created by makeRepo
      const res = await fetch(`${base}/read?path=src`);
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.ok, false);
    });
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});
