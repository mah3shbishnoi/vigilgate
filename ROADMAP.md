# Roadmap

## Phase 0 — Daemon foundation (current)
- [ ] Local daemon, config, structured logging
- [ ] Pairing flow with human approval on the host
- [ ] Scoped repo access: tree / read / search, secrets blocked
- [ ] Audit log (SQLite, append-only)

## Phase 1 — Local analysis
- [ ] Context freshness checker for AGENTS.md / docs vs code
- [ ] Quota estimator: task token forecast + split suggestion

## Phase 2 — Coordination
- [ ] File locks with leases and fencing tokens
- [ ] MCP server adapter for IDE/CLI agents
- [ ] HTTPS tunnel route for cloud agents

## Phase 3 — Human loop
- [ ] Understanding check on diffs (explain + verify)
- [ ] VS Code extension (control panel)
- [ ] Local dashboard for approvals and audit review

## Later
- [ ] Tauri tray app for approval notifications
- [ ] Team policies, signed audit exports
