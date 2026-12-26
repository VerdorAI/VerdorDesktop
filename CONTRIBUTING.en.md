# Contributing to VerdorDesktop

[简体中文](./CONTRIBUTING.md) · **English**

Thank you for your interest in the **Verdor (`verdor.dev`) Desktop & Web Dual-Runtime Workbench (`VerdorDesktop`)**!

## PR & Issue Collaboration Policy (Required Reading)

1. **External PRs Are Not Accepted at This Stage**: The project is still under active core architecture and feature development; **all external Pull Requests are currently declined**. Please submit an **Issue** for bugs, UX anomalies, or suggestions.
2. **`Fix`-Only PRs Once PRs Open**: Once the core software matures and PRs officially open, **only `Fix` PRs (bug fixes, regression patches, localization/copy corrections)** will be accepted to enable rapid patching of existing functionality.
3. **No Direct `Feature` PRs — Submit an Issue First**: Unsolicited `Feature` PRs tend to reflect divergent individual product and UX ideas, making the software bloated, mutually conflicting, and unmaintainable. Please propose any new feature or UX ideas via an **Issue**; implementation will proceed only after core-team review and decision.

> The local setup, hard engineering gates, and verification commands below serve core development, local issue reproduction, and the baseline for future `Fix` patch PRs. See [AGENTS.md](./AGENTS.md), [INITDEEP.md](./INITDEEP.md), and [ARCHITECTURE.md](./ARCHITECTURE.md) for codebase navigation.

---

## Environment Requirements & Local Setup

- **Node.js 22+**
- **pnpm** (locked via `pnpm-lock.yaml` — do not generate `npm` or `yarn` lockfiles)
- When rebuilding `native/` helpers locally: macOS requires Swift 5.9+ (macOS 14+), Windows requires CMake 3.22+ and MSVC, and Linux requires CMake 3.20+, `pkg-config`, and `atspi-2` / `gio-2.0` / `glib-2.0` development headers.

```bash
# Install dependencies
pnpm install

# Build main, preload, and renderer layers and launch Electron (isolated dev runtime; never touches ~/.verdor/)
pnpm start

# Or run only the Vite renderer dev server (port 5173) for Web SPA / UI iteration
pnpm run dev:renderer
```

---

## Core Engineering Constraints & Hard Gates

All changes must satisfy these repository red lines (aligned with CI gates):

1. **Strict Four-Layer Process & Dependency Isolation**:
   - `src/renderer/` interacts with host APIs exclusively through `@/platform` (`getVerdorClient()` / `getPlatformCapabilities()`) — **never access `window.verdor` directly** from business code;
   - `src/preload/` must never expose raw `ipcRenderer` or arbitrary dynamic channel forwarders;
   - `src/shared/` must remain free of Node, Electron, DOM, and React runtime dependencies;
   - **Never hand-edit `src/shared/gen/`** — after syncing `proto/verdor/core/v1/*.proto`, run `pnpm run proto:gen` to regenerate stubs.
2. **UI/UX Writing, Visual & Motion SOP**:
   - Maintain user-facing writing discipline (zero internal engineering jargon on primary user surfaces; sink low-level diagnostics to diagnostic dialogs; test via `data-slot` and compliant copy) and visual/motion baselines (100% semantic tokens, 6-tier `--z-*`, 7-tier `--verdor-radius-*`, default `user-select: none` on shell/controls with explicit `select-text` on content/inputs, zero `transition-all` or entrance `ease-in`, single spring source `@/lib/motion` `SPRING_VELVET_*`);
   - All UI changes must pass `pnpm run check:ui-sop` (zero violations across Rules A–I) and be reviewed across light/dark dual palettes. Changes affecting visual, motion, or copy conventions involve team design decisions and require core-team review.
3. **Full-Stack Bilingual Localization (i18n)**:
   - Update both `src/shared/i18n/locales/zh-CN/` and `en-US/` namespace JSON files with symmetrical `{{param}}` placeholders for any user-facing copy change;
   - Sync bilingual `errors.json` whenever `src/shared/types/error-reasons.ts` changes and pass `pnpm run check:i18n`.
4. **Dependency Governance Gate**:
   - Reuse existing approved foundations and **never run `pnpm add` or alter `package.json` dependencies without review** (adding or changing dependencies involves core team architecture and supply-chain decisions and requires maintainer review first);
   - Standardize Headless UI primitives on `@base-ui/react` (never re-introduce `@radix-ui/*`) and motion on `motion/react` (`m.*` + `<LazyMotion strict>`, never `framer-motion` or untrimmed `motion` imports in renderer);
   - Never bypass `src/renderer/components/icons/aiBrandRegistry.ts` or `fileTypeIconRegistry.ts` when importing third-party brand/file icons.
5. **Native Helpers & Build Security**:
   - After modifying `native/computer-helper/` or `native/notch-helper/`, run `node scripts/build-computer-helper.mjs` / `node scripts/build-notch-helper.mjs` to verify architecture magic bytes and SHA-256 manifests;
   - Rebuild Electron output with `pnpm run build:electron` after changes to `src/main/` or `src/preload/`.

---

## Pre-Submission Local Checks

Run all commands below locally and confirm everything passes:

```bash
# 1. Bilingual locale symmetry & ErrorReason reconciliation gate
pnpm run check:i18n

# 2. UI/UX copy, tokens, z-index, motion, radius, spring & dependency governance gate
pnpm run check:ui-sop

# 3. Full TypeScript typecheck
pnpm run typecheck

# 4. Full Electron main/preload + renderer build
pnpm run build

# 5. Standalone unit test suite (aligned with GitHub Actions CI)
pnpm exec vitest run tests/unit

# 6. Full test suite & E2E (when local VerdorDaemon is available or critical flows change)
pnpm test
pnpm exec vitest run -c tests/e2e/vitest.e2e.config.mts
```

---

## Submission Workflow (Applicable Once `Fix` PRs Open / Core Baseline)

> Reminder: **External PRs are declined at the current stage** — please file an Issue for bug reports or feature proposals. Once PRs open after core completion, external PRs are restricted to `Fix` patches only.

1. Fork the repository and branch from `master` with a focused fix branch name (e.g. `fix/...`) without bundling unapproved new features;
2. Keep each patch focused and add regression unit tests (isolate temp `$HOME` in main/E2E tests and restore `'zh-CN'` in `afterEach` for i18n tests);
3. Confirm all local gates pass and no untracked temporary artifacts remain before opening a `Fix` Pull Request with reproduction steps, root cause, verification commands, and dual-theme verification screenshots (for UI fixes).

---

## Security & Code of Conduct

- Never report security vulnerabilities in a public Issue or PR — see [SECURITY.en.md](./SECURITY.en.md) for private disclosure channels;
- All participants must abide by the [Code of Conduct](./CODE_OF_CONDUCT.en.md).
