import { readdir, readFile, lstat, stat, realpath } from "node:fs/promises";
import { join, relative, resolve, isAbsolute, basename } from "node:path";

const SKIP_DIRS = new Set([".git", "node_modules", "dist"]);

const SECRET_PATTERNS = [
  /^\.env/,
  /\.pem$/,
  /\.key$/,
  /^id_rsa/,
  /^credentials/,
];

export const MAX_FILE_BYTES = 1 * 1024 * 1024; // 1 MB
export const BINARY_PROBE_BYTES = 8 * 1024;    // 8 KB

export function isSecretFile(name: string): boolean {
  return SECRET_PATTERNS.some((re) => re.test(name));
}

function isSkippedEntry(name: string): boolean {
  if (SKIP_DIRS.has(name)) return true;
  if (name.startsWith(".") && name !== ".github") return true;
  return false;
}

export class PathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PathError";
  }
}

export class BinaryFileError extends Error {
  constructor() {
    super("binary files are not readable");
    this.name = "BinaryFileError";
  }
}

export class FileTooLargeError extends Error {
  constructor() {
    super("file exceeds 1 MB limit");
    this.name = "FileTooLargeError";
  }
}

/**
 * Resolve and validate a relative path against the repo root.
 * Throws PathError for any violation (fail closed).
 */
export async function safePath(repoRoot: string, relPath: string): Promise<string> {
  if (isAbsolute(relPath)) {
    throw new PathError("absolute paths are not allowed");
  }
  if (relPath.split("/").includes("..")) {
    throw new PathError(".. segments are not allowed");
  }

  const candidate = resolve(repoRoot, relPath);

  // Boundary check before symlink resolution
  const rel = relative(repoRoot, candidate);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new PathError("path escapes repo root");
  }

  // Resolve symlinks and re-check against real root
  const real = await realpath(candidate);
  const realRoot = await realpath(repoRoot);
  const realRel = relative(realRoot, real);
  if (realRel.startsWith("..") || isAbsolute(realRel)) {
    throw new PathError("symlink escapes repo root");
  }

  if (isSecretFile(basename(relPath))) {
    throw new PathError("secret files are not accessible");
  }

  return real;
}

function hasBinaryContent(buf: Buffer): boolean {
  const probe = buf.subarray(0, BINARY_PROBE_BYTES);
  return probe.includes(0);
}

/** Recursively collect all non-skipped file paths relative to repoRoot. */
export async function treeList(repoRoot: string): Promise<string[]> {
  const realRoot = await realpath(repoRoot);
  const results: string[] = [];

  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (isSkippedEntry(entry.name)) continue;
      const full = join(dir, entry.name);

      if (entry.isSymbolicLink()) {
        // Resolve symlink and verify it stays inside root
        let real: string;
        try {
          real = await realpath(full);
        } catch {
          continue;
        }
        const rel = relative(realRoot, real);
        if (rel.startsWith("..") || isAbsolute(rel)) continue;

        // Use stat (follows symlink) to decide file vs directory
        let targetStat: Awaited<ReturnType<typeof stat>>;
        try {
          targetStat = await stat(full);
        } catch {
          continue;
        }
        if (targetStat.isDirectory()) {
          await walk(full);
        } else if (targetStat.isFile()) {
          if (!isSecretFile(entry.name)) {
            results.push(relative(repoRoot, full));
          }
        }
        continue;
      }

      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }

      if (entry.isFile()) {
        if (isSecretFile(entry.name)) continue;
        results.push(relative(repoRoot, full));
      }
    }
  }

  await walk(repoRoot);
  return results;
}

export interface ReadResult {
  path: string;
  start: number;
  end: number;
  content: string;
}

/** Read a line slice (1-based, inclusive) from a file. */
export async function readSlice(
  repoRoot: string,
  relPath: string,
  start: number,
  end: number
): Promise<ReadResult> {
  const abs = await safePath(repoRoot, relPath);

  const fileStat = await lstat(abs);
  if (fileStat.size > MAX_FILE_BYTES) {
    throw new FileTooLargeError();
  }

  const buf = await readFile(abs);
  if (hasBinaryContent(buf)) {
    throw new BinaryFileError();
  }

  const raw = buf.toString("utf8");
  const lines = raw.split("\n");
  const s = Math.max(1, start);
  const e = Math.min(lines.length, end);
  const content = lines.slice(s - 1, e).join("\n");
  return { path: relPath, start: s, end: e, content };
}

export interface SearchMatch {
  path: string;
  line: number;
  text: string;
}

/** Search for a literal string across all repo files, capped at 100 results. */
export async function searchFiles(
  repoRoot: string,
  query: string
): Promise<SearchMatch[]> {
  const files = await treeList(repoRoot);
  const results: SearchMatch[] = [];

  for (const relPath of files) {
    if (results.length >= 100) break;
    const abs = join(repoRoot, relPath);

    let fileStat: Awaited<ReturnType<typeof lstat>>;
    try {
      fileStat = await lstat(abs);
    } catch {
      continue;
    }
    if (fileStat.size > MAX_FILE_BYTES) continue;

    let buf: Buffer;
    try {
      buf = await readFile(abs);
    } catch {
      continue;
    }
    if (hasBinaryContent(buf)) continue;

    const lines = buf.toString("utf8").split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (results.length >= 100) break;
      if (lines[i].includes(query)) {
        results.push({ path: relPath, line: i + 1, text: lines[i] });
      }
    }
  }

  return results;
}
