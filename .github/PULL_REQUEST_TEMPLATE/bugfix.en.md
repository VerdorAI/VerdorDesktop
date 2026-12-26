[简体中文](./bugfix.md) · **English**

> **PR Collaboration Policy**: External Pull Requests are declined at the current stage; once PRs open after core completion, external contributions are restricted to **focused `Fix` rapid-patch PRs only** (never bundle unapproved features; see [CONTRIBUTING.en.md](../../CONTRIBUTING.en.md)).

<!-- PR title format: fix(<module>): <concise bugfix summary>; never include emojis in title or body -->

| Field | Details |
| ---- | ---- |
| Release Type | Bugfix (fixbug) |
| Scope | <!-- Modules, interfaces, or workflows affected by the bug --> |
| Compatibility | Backward-compatible |
| Rollout Impact | <!-- Hotfix / Regular merge for next release --> |
| Summary | <!-- 1-2 sentences summarizing the fixed bug and root cause --> |

## Bug & Root Cause (Why This Change)

- Symptom: <!-- Observed failure, error logs, or trigger conditions -->
- Root cause: <!-- Trace the actual root cause in code rather than applying a surface workaround -->

## Fix Implementation

- <!-- Describe the minimal fix, why it safely restores invariants, and why no unintended side effects are introduced -->

## Verification & Boundaries

- Reproduction & regression tests: `pnpm run check:i18n && pnpm run check:ui-sop && pnpm run typecheck && pnpm run build && pnpm exec vitest run tests/unit` (<!-- include reproduction steps, new regression tests, and pass evidence -->)
- Impact & rollout boundary: <!-- Blast-radius assessment on neighboring modules; merging to main does not equal deployed in production -->

## References

- Related plan: part of #<!-- Plan Issue number; use VerdorAI/<repo>#number for cross-repo links, or remove if N/A -->
- Related issue: Closes #<!-- Bug Issue number; use VerdorAI/<repo>#number for cross-repo links -->
- Source reference: <!-- Related investigation notes, error source, or commit permalink -->

## Pre-Submission Checklist

- [ ] Minimal-fix discipline followed: no unrelated refactors, formatting noise, or unapproved features bundled
- [ ] Root cause fixed at the source (no symptom-level workaround) with reliable automated regression verification
- [ ] Four-layer isolation preserved (`renderer` via `@/platform`, no raw `ipcRenderer`, zero Node/Electron/DOM in `shared`, no hand-edits in `src/shared/gen/`)
- [ ] Passed `pnpm run check:ui-sop` (zero UI/UX copy, token, z-index, and motion gate violations across Rules A-I) and `pnpm run check:i18n` (`zh-CN`/`en-US` symmetry)
- [ ] Headless UI uses `@base-ui/react` (zero `@radix-ui/*`), motion uses `motion/react` `m.*`, no unreviewed `package.json` deps added (dependency, UI convention, or architecture changes involve team decisions and require maintainer review)
- [ ] UI changes verified across light/dark dual palettes; zero emojis, secrets, or local absolute paths in PR text or commits
