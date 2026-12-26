[简体中文](./feature.md) · **English**

> **PR Collaboration Policy**: External Pull Requests are declined at the current stage; once PRs open, **unsolicited external Feature PRs are still not accepted** (propose via a Feature Issue for review first). This template is intended for core-approved feature branches (see [CONTRIBUTING.en.md](../../CONTRIBUTING.en.md)).

<!-- PR title format: feat(<module>): <concise summary>; never include emojis in title or body -->

| Field | Details |
| ---- | ---- |
| Release Type | Feature (feature) |
| Scope | <!-- Affected core modules, components, or interfaces --> |
| Compatibility | <!-- Backward-compatible / Breaking change (BREAKING CHANGE details) --> |
| Rollout Impact | <!-- Code merge only / Smooth rollout / Requires downtime or migration --> |
| Summary | <!-- 1-2 sentences summarizing the delivered capability and value --> |

## Why This Change

<!-- Explain the current gap, approved Issue decision context, core benefits, and explicit trade-offs (e.g. transitional paths or new prerequisites) -->

## What Changed

- <!-- Group delivered capabilities, contract changes, and key boundaries by module/responsibility rather than a raw file list -->

## Verification & Boundaries

- Automated & local checks: `pnpm run check:i18n && pnpm run check:ui-sop && pnpm run typecheck && pnpm run build && pnpm exec vitest run tests/unit` (<!-- add actual pass evidence or integration assertions -->)
- Deployment & dependencies: <!-- New env vars, lockfile/dependency updates, or migration prerequisites; do not conflate merged code with deployed environments -->
- Focus areas for reviewers (optional): <!-- 1-2 key contract boundaries, state transitions, or merge-order checks -->

## References

- Related plan: part of #<!-- Plan Issue number; use VerdorAI/<repo>#number for cross-repo links, or remove if N/A -->
- Related issue: Closes #<!-- Approved Feature Issue number; use VerdorAI/<repo>#number for cross-repo links -->
- Review & decision context: <!-- Link to the approved public Issue or discussion; changes affecting architecture boundaries, protocol contracts, new dependencies, or UX conventions involve team decisions and require core-maintainer review -->

## Pre-Submission Checklist

- [ ] Implementation, automated tests, and corresponding docs/indexes are complete (no disabled/over-mocked tests masquerading as real verification)
- [ ] Any breaking contract changes are explicitly marked `BREAKING CHANGE` with a migration path
- [ ] Four-layer isolation preserved (`renderer` via `@/platform`, no raw `ipcRenderer`, zero Node/Electron/DOM in `shared`, no hand-edits in `src/shared/gen/`)
- [ ] Passed `pnpm run check:ui-sop` (zero UI/UX copy, token, z-index, and motion gate violations across Rules A-I) and `pnpm run check:i18n` (`zh-CN`/`en-US` symmetry)
- [ ] Headless UI uses `@base-ui/react` (zero `@radix-ui/*`), motion uses `motion/react` `m.*`, no unreviewed `package.json` deps added (dependency, UI convention, or architecture changes involve team decisions and require maintainer review)
- [ ] UI changes verified across light/dark dual palettes; zero emojis, secrets, or local absolute paths in PR text or commits
