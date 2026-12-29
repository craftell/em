# Repository instructions

## Keep skills aligned with behavior

When changing model schemas, validation, CLI commands, viewer behavior, or feedback workflows, update the affected skills in `skills/` in the same pull request. Do not leave skill updates for a later task.

- Update each affected `SKILL.md` and its supporting references to match the implemented behavior and compatibility rules.
- Edit shared references in `skills/_shared-source/references/`, then run `pnpm skills:sync` to refresh the copies in `em-model`, `em-lint`, and `em-extract`. Preserve skill-specific companion files.
- Add or update cases for the affected skill. `emviz` keeps one case per file in `skills/emviz/evals/cases/<what-it-asks>.json`, with `prompt`, `expected_output` and `files` and no number; `pnpm --silent skills:evals emviz` assembles them for an evaluation run. The other skills use `skills/<name>/evals/evals.json`. Distinguish authored cases from agent evaluations that actually ran.
- Update `.agents/skills/verify-emviz/` when the change affects a verification journey. Record only checks that actually ran.
- Before reporting completion, run `pnpm check` and `pnpm test`, validate affected skills with `pnpm skills:validate` when its validator is available, and verify that shared copies match. Report any blocked or unrun checks explicitly.

For a change that does not affect a skill, state why no skill update is needed in the pull request.

## Add a change note in every fix or feature PR

Add one file, `.changes/<what-changed>.md`, with a name no other change would pick. Do not change the version in `packages/cli/package.json` or anything in `docs/releases/`: release preparation derives both from the pending notes, so parallel pull requests do not compete for them.

```markdown
---
bump: patch
---
What people using emviz will notice.

## Compatibility

What behaves differently, or that nothing else changes.

## Verification

What was actually run and what was not.
```

- Use `patch` for backward-compatible fixes, `minor` for backward-compatible features, and `major` for breaking changes.
- The next version is not known yet. Where a skill or document must say which versions behave differently, write "after <the version currently in `packages/cli/package.json`>".
- State any remaining approval or publishing step in the pull request, not in the note. A change note or a version bump is not evidence of publication.
- Preparing a release (`pnpm release:prepare`, see `docs/releasing.md`) is its own pull request. Preserve historical release notes and update current pinned CLI references there.
- Keep private workspace-package versions independent. The lockfile does not store the CLI package's own version.
- Do not merge, push release tags, publish packages, or remove approval gates without the user's authorization.
