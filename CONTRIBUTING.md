# Contributing to VigilGate

Thanks for helping. VigilGate is fully open source (MIT).

## Ground rules

- One issue, one pull request, one concern. Small PRs get reviewed fast.
- Every behavior change needs a test. No test, no merge.
- Security-sensitive code (auth, permissions, path handling, locks) needs a
  threat note in the PR: what attack does this stop, what does it not stop?
- No new runtime dependency without justification in the PR description.
- Readable multi-line code. No minified or clever one-liners.
- Plain commit messages, no prefixes like `feat:` or `chore:`.
  Short human subject, max 5 words, e.g. "Add bearer token auth".

## Workflow

1. Open or claim an issue first for anything non-trivial.
2. Branch from `main`: `feat/<short-name>` or `fix/<short-name>`.
3. `cd packages/daemon && npm test` must pass locally.
4. Open the PR, fill the template, link the issue.

## AI-assisted contributions

AI coding agents are welcome here — this project exists because of them.
Rules: you must understand and be able to explain every line you submit,
disclose agent use in the PR, and never submit code you have not run.
