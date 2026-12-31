# Architecture

## Principle
Agents are untrusted clients. The daemon is the only component allowed to
touch the codebase, and it checks every request against policy.

## Components
- **Daemon** (packages/daemon): HTTP API on 127.0.0.1, policy engine,
  audit log, locks, quota estimator, freshness checker.
- **MCP adapter**: exposes daemon tools to MCP-speaking agents.
- **Tunnel route**: optional HTTPS tunnel + pairing for cloud agents.
- **Clients**: CLI, VS Code extension, local dashboard. Thin; no policy
  logic in clients.

## Request flow
1. Agent pairs; human approves on host; daemon issues scoped token.
2. Agent requests an action (read/search/propose-patch/run-test).
3. Policy check: scope, permissions, locks, quota, secret blocklist.
4. Write actions wait for human approval; reads are logged.
5. Result + audit entry returned. Errors deny (fail closed).

## Data
SQLite locally: agents, tokens (hashed), audit log, locks, quota ledger.
No telemetry. Nothing leaves the machine except through an approved tunnel.
