# VigilGate

> The gate every AI coding agent must pass to touch your code.

VigilGate is a local-first, open-source control layer between AI coding
agents (Muse, Antigravity, Cursor, Claude Code, Amazon Q, ...) and your
codebase. Agents do not get your whole machine. They get one scoped repo,
checked requests, and a human who approves.

## The five problems it solves

1. **Safe access** — scoped, revocable, audited agent access to one repo.
   Read-only by default. Secrets blocked. No full-machine SSH.
2. **Quota forecasting** — estimate a task's token cost before it starts,
   warn when it will not fit your remaining free/paid quota, suggest a split.
3. **Understanding check** — after an AI diff, explain it in plain language
   and verify the developer can explain their own code before accepting.
4. **Agent coordination** — file locks with leases so two agents never
   silently overwrite each other's work in the same repo.
5. **Context freshness** — detect when `AGENTS.md` / project docs no longer
   match the code, and propose the fix before an agent follows stale rules.

## Architecture

```text
AI agents (cloud + IDE + CLI)
        |  MCP / HTTPS, every request checked
        v
VigilGate daemon (local, this repo)
  permissions - quota - locks - freshness - audit log
        |  approved actions only
        v
Your codebase + git + tests        You approve in dashboard / VS Code
```

VigilGate is **not** an IDE and **not** a model. It works with the editor
and agent you already use. See [docs/architecture.md](docs/architecture.md).

## Status

Pre-alpha. Phase 0 (daemon foundation) in progress. See
[ROADMAP.md](ROADMAP.md).

## Quick start (development)

```bash
cd packages/daemon
npm test
npm start        # health check at http://127.0.0.1:8787/health
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues:
[SECURITY.md](SECURITY.md).

## License

MIT — see [LICENSE](LICENSE).
