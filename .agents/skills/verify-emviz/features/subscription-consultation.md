# Subscription consultation

Status: exercised with a deterministic isolated mock Agent and built CLI. This
journey does not evaluate a real LLM, a real sign-in, or the quality of a model's
answers. It does not test power loss, another OS, or concurrent servers.

From the repository root, with Node 20.19+, pnpm 10.30.0, Chromium, Python 3,
a static C toolchain, Linux and Landlock ABI 3+ available:

```sh
pnpm build
EMVIZ_EVIDENCE_DIR="$EVIDENCE_DIR" node --test packages/app/tests/consultation.browser.mjs
```

The test copies the repository's subscription model into a disposable project,
starts the built CLI and a static mock Agent through `consult-agent`, and uses
Chromium normally. The mock attempts to read and write the canonical slice and
execute a shell; all three must fail with `EACCES`. It receives the limited C-17
request but not the project path. No real model account or provider is used.

The browser selects `SubscriptionStatusForCustomerAccount.latestFailureReason`,
changes Canvas selection and returns to the pinned source, asks for the failure
reason, confirms customer-facing payment status, and saves both proposed cases.
It closes the server, restores the draft, kills a restarted server, restores it
again, independently changes the copied YAML, observes the earlier-revision
warning, discards, and verifies that reopening does not restore the draft. The
canonical slice bytes change only for the deliberate independent edit. A separate
mock authentication failure shows the sign-in guidance and does not expose the
diagnostic detail in the page or Agent output.

The test retains screenshots, accessibility snapshots, and `verification.json`
in `EMVIZ_EVIDENCE_DIR`. Keep that directory outside the checkout. The test
stops its server and Agent and deletes its disposable project.

To exercise the real Codex runner with fake expired credentials and a local
model service, use Codex CLI 0.159.2 and a Linux system that permits an
unprivileged network namespace:

```sh
EMVIZ_EVIDENCE_DIR="$EVIDENCE_DIR" unshare -Urn python3 -I .agents/skills/verify-emviz/scripts/consultation-security.py
```

The isolated network and disposable authentication file prevent contact with a
real provider. With an expired and a still-valid fake access token, the mock
model returns 401. The check verifies that a refresh request cannot reach the
mock token endpoint, the fake original is unchanged, and no file-reading Tool
is offered. It does not prove behavior of another Codex version or real-service
availability.

On 2026-12-22 this command passed on Linux on the working version using the
mock Agent. A separate local mock-model check exercised disabled file and shell
Tools with fake authentication and checked a proposal, saved draft, and page.
Neither check establishes a successful actual provider connection. The related
skill evals are authored cases, not recorded agent evaluations.
