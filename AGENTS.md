# AGENTS.md — rules for AI coding agents in this repo

Read this before writing any code here.

## Project
VigilGate: local daemon between AI coding agents and a codebase.
TypeScript + Node.js, local-first, zero cloud backend, MIT.

## Hard rules
- One task at a time. Do only what the task says. No drive-by refactors.
- Fail closed: any error in auth/permission/path checks denies the request.
- Never log secrets, tokens, or file contents. Log metadata only.
- Never add a runtime dependency without maintainer approval.
- Every behavior change ships with a test in the same change.
- Readable multi-line code. No minified code, no clever one-liners.
- Do not edit LICENSE, SECURITY.md, or CI workflows unless the task says so.
- Run `npm test` in packages/daemon before declaring a task done.
- Report honestly: what changed, what was tested, what is still unproven.

## Layout
- packages/daemon — the core daemon (current focus)
