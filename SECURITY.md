# Security Policy

VigilGate is a security tool; we hold ourselves to that standard.

## Reporting

Do **not** open a public issue for a vulnerability. Use GitHub's private
vulnerability reporting (Security tab -> Report a vulnerability) on this
repository. You will get an acknowledgement within 7 days.

## Scope

In scope: auth bypass, path traversal outside the scoped repo, secret-file
exposure, lock bypass, audit-log tampering, tunnel/pairing weaknesses.

Out of scope: attacks requiring physical access or an already-compromised
host account; social engineering of the approving human.

## Design promises

- Local-first: no telemetry, no cloud backend, no account required.
- Fail closed: on error, deny the agent request.
- Least privilege: one repo, read-only default, explicit write approval.
