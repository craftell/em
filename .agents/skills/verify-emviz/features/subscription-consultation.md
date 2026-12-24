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

## A shared Agent after a superseded or unusable answer

```sh
pnpm --filter emviz exec vitest run src/consultationAgentRun.test.ts
```

On Linux with a static C toolchain and Landlock ABI 3+, this runs the real
`consult-agent` loop and sandbox against the consultation server. A static mock
model answers. The test asks again or discards while an answer is outstanding,
sends prose and a refused JSON shape, and checks that the next question is
answered. It passed ten consecutive runs on 2026-12-24 on Linux (WSL2). It does
not cover a failed Agent run, which still stops the Agent.

## Apply the saved draft

On Linux with local ext4, after building the CLI, run:

```sh
EMVIZ_EVIDENCE_DIR="$EVIDENCE_DIR" node --test packages/app/tests/consultation-apply.browser.mjs
```

The journey creates disposable projects and uses the real CLI and Chromium.
It submits structured mock Agent responses through the isolated Agent protocol,
then reviews and applies the saved examples through the browser. It checks the
original and resulting YAML bytes, preserved draft, duplicate refusal, and an
independent save before apply. It pauses the real CLI immediately before and
after rename, sends `SIGKILL`, restarts the CLI, and checks the complete YAML
and restored draft. It also changes the draft and YAML separately after the
temporary file is closed but before the final comparison, and verifies that
both changes cause refusal. Screenshots, YAML files, draft files, and
`apply-verification.json` remain in the evidence directory. No real model
service is contacted. Power loss and simultaneous external saves between the
final comparison and rename are outside this journey.

The draft-store regression also checks the consultation-start failure caused by
an empty ancestor `.git` directory. It saves and reloads a draft under that
ancestor, and checks that an actual Git repository and a separate Git directory
still reject storage:

```sh
pnpm --filter emviz exec vitest run src/consultationDraft.test.ts
```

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

The mock Agent journey and the fake-credential checks passed on Linux. A
separate disposable consultation with Codex CLI 0.159.2 also reached the real
model service and restored the saved draft. These checks do not establish
compatibility with other operating systems or Codex versions. The related skill
evals are authored cases, not recorded agent evaluations.
