# Threat Model (summary)

## Assets
Source code, secrets in the repo, host filesystem outside the repo,
the human's approval, quota/money.

## Threats and mitigations
- Agent reads secrets (.env, keys): blocklist + scope check, fail closed.
- Path traversal (../, symlinks): canonicalize and verify inside repo root.
- Prompt-injected agent requests dangerous action: human approval for
  writes/commands; read-only default; audit log.
- Stolen pairing token: short-lived, scoped, revocable, hashed at rest.
- Two agents overwrite each other: file locks with leases + fencing tokens.
- Stale instructions mislead agent: freshness checker flags doc/code drift.
- Tunnel URL leaked: token still required; pairing approval on host.

## Non-goals
Protecting against a compromised host account or physical access.
Replacing OS sandboxing; VigilGate complements it.
