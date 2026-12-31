<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/VerdorAI/.github/main/profile/assets/verdor-banner-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/VerdorAI/.github/main/profile/assets/verdor-banner-light.png" />
  <img alt="VerdorDesktop · Cross-Platform AI Coding Workbench" src="https://raw.githubusercontent.com/VerdorAI/.github/main/profile/assets/verdor-banner-light.png" width="100%" />
</picture>

<h1>VerdorDesktop</h1>

<p>
  <strong>Cross-Platform Desktop &amp; Pure Web SPA Workbench for Verdor (幽篁)</strong><br />
  Electron 45 + React 19 · Floating Dual-Rail Shell · 5 Collaborative Right-Side Panels · Zero-Knowledge Remote Access
</p>

<p>
  <a href="./README.md">简体中文</a> · <strong>English</strong>
</p>

<p>
  <a href="https://github.com/VerdorAI/VerdorDesktop/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/VerdorAI/VerdorDesktop/ci.yml?branch=master&style=flat-square&label=CI" alt="CI Status" /></a>
  <a href="https://github.com/VerdorAI/VerdorDesktop/releases"><img src="https://img.shields.io/github/v/release/VerdorAI/VerdorDesktop?include_prereleases&style=flat-square&color=2B5B84" alt="Release" /></a>
  <img src="https://img.shields.io/badge/Electron-45-47848F?style=flat-square&logo=electron&logoColor=white" alt="Electron 45" />
  <img src="https://img.shields.io/badge/React-19-149ECA?style=flat-square&logo=react&logoColor=white" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5.8" />
  <a href="https://github.com/VerdorAI/.github/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-4A6B5D?style=flat-square" alt="MIT License" /></a>
</p>

<p>
  <a href="#key-features">Features</a> ·
  <a href="#architecture--isolation">Architecture</a> ·
  <a href="#downloads">Downloads</a> ·
  <a href="#development--testing">Development</a> ·
  <a href="#verdor-ecosystem">Ecosystem</a>
</p>

</div>

---

## Overview

**VerdorDesktop** is the dual-runtime Electron desktop shell and pure-browser Web SPA workbench for **Verdor (幽篁, `verdor.dev`)**. Crafted around Warm Humanist Minimalism, it brings multi-agent conversations, human-in-the-loop approvals, Git diff review, code editing, keep-alive terminals, an embedded collaborative browser, and artifact editing into a calm, distraction-free floating canvas connected to `VerdorDaemon` over `verdor.core.v1` gRPC (Electron) or Connect-Web (browser).

---

## Key Features

- **Floating Dual-Rail Shell & Dual-Palette Themes**:
  - Orthogonal palette × theme system featuring **Moonlit Grove** (default light/dark) and **Lacquer & Seal** (light/dark);
  - Bubble-free editorial responses, semantic-track `ActivityTimeline`, tri-state session sidebar (Needs Attention / Running / Idle), and edge `Hover Peek`.
- **Five Collaborative Right-Side Modules with Vertical Split**:
  - **Git**: Workspace diff review and three-way merge powered by CodeMirror 6 with Bezier ribbons, read-only Commit History Graph, and batched inline `Pending Review` annotations;
  - **Files**: Virtual file tree (`@headless-tree/react`) paired with a unified CodeMirror 6 code editor (18+ syntax families);
  - **Live Board**: Real-time summary of workspaces, active terminals, tasks, and plugin statuses;
  - **Keep-Alive Terminal**: `@xterm/xterm` v6 with WebGL acceleration, offscreen tab persistence, and multi-client viewport arbitration;
  - **Collaborative Browser (Browser Use)**: Native Electron `WebContentsView` tabs with overlay frame-freezing, agent-driven automation, and instant human takeover.
- **Rich Markdown & Artifact Subsystem**:
  - Four-layer streaming Markdown pipeline (`streamdown` + KaTeX math + Tiptap WYSIWYG inline paragraph comments);
  - Dedicated sandboxed protocols (`verdor-artifact://` & `verdor-plugin://`) for interactive artifacts and plugin UIs, plus universal link `HoverCard`s.
- **Dual Runtime & Multi-Topology Connectivity**:
  - **Electron Desktop**: Connects to a persistent local daemon, launches an isolated `--ephemeral` sidecar, manages bundled/verified daemon sync, or connects remotely via Direct TLS / SSH / multiple `VerdorHub` relays (OAuth2 PKCE + Noise `NK` + `yamux` + TOFU pinning);
  - **Pure Web SPA**: Same React renderer compiled to `dist/renderer/` for zero-install browser access over Connect-Web and E2EE relays.
- **Deep OS Integration & Full-Stack i18n**:
  - Built-in `zh-CN` / `en-US` localization, `⌘K` command palette, dedicated Projects & Virtual Workspaces view, multi-account harness quota & usage dashboards;
  - `verdor://` deep links, in-app updates, native OS notifications, macOS Dynamic Notch Island helper (`verdor-notch-helper`), and cross-platform Computer Use helper (`verdor-computer-helper`).

---

## Architecture & Isolation

`VerdorDesktop` enforces strict four-layer isolation across Electron and Web runtimes:

```mermaid
flowchart LR
  subgraph Renderer["Renderer · src/renderer (React 19 + Zustand 5 + TanStack Router)"]
    UI["14 Feature Modules<br/>Chat / Right Side / Artifacts / Marketplace / Settings / Usage"]
    Platform["Unified Platform Adapter @/platform<br/>ElectronIpcAdapter / WebConnectAdapter"]
    UI --> Platform
  end

  subgraph Shared["Isomorphic Shared Layer · src/shared (Zero Node / Electron / DOM)"]
    Contracts["VerdorClient Contracts · IPC Channels · Proto DTOs<br/>Noise NK + Yamux Cross-Runtime E2EE"]
  end

  subgraph ElectronShell["Electron Shell · src/preload & src/main"]
    Preload["Preload (contextBridge Allowlist)<br/>Never exposes raw ipcRenderer"]
    Main["Main Process<br/>ConnectionManager · VerdorRpcFacade<br/>DesktopUpdater · BrowserSurfaceManager · safeStorage"]
    Preload --> Main
  end

  Daemon["VerdorDaemon (Local UDS / TLS / VerdorHub E2EE)"]

  Platform --> Contracts
  Platform -. "Electron Runtime" .-> Preload
  Platform -. "Pure Web SPA (Connect-Web)" .-> Daemon
  Main --> Contracts
  Main --> Daemon
```

**Security Boundaries**:
- Managed windows enforce `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`;
- Renderer modules never access `window.verdor` directly and go exclusively through `@/platform`;
- Hub credentials are encrypted with OS keychain storage (Electron `safeStorage`), `~/.verdor/desktop/` stores only non-secret preferences, and TOFU host keys are written with `0600` permissions.

See [ARCHITECTURE.md](./ARCHITECTURE.md) and [INITDEEP.md](./INITDEEP.md) for architectural details.

---

## Downloads

Download installers from **[verdor.dev/update](https://verdor.dev/update)** or [GitHub Releases](https://github.com/VerdorAI/VerdorDesktop/releases):

| Platform | Architecture | Packages |
| --- | --- | --- |
| **macOS** | Apple Silicon (`arm64`) / Intel (`x64`) | `.dmg` (installer) · `.zip` (auto-update archive) |
| **Windows** | `x64` / `arm64` | NSIS Installer (`Verdor-Setup-*.exe`) |
| **Linux** | `x64` / `arm64` | `.AppImage` |

---

## Development & Testing

### Prerequisites

- **Node.js 22+**
- **pnpm** (locked via `pnpm-lock.yaml`)

### Setup & Run

```bash
git clone https://github.com/VerdorAI/VerdorDesktop.git
cd VerdorDesktop

# 1. Install dependencies
pnpm install

# 2. Build main, preload, and renderer, then launch Electron
pnpm start

# Or launch the Vite renderer dev server only (port 5173) for Web SPA / UI iteration
pnpm run dev:renderer
```

### Verification & Build Commands

```bash
# Static UI/UX SOP gates (UX copy, semantic tokens, z-index, motion, radius, dependencies)
pnpm run check:ui-sop

# Verify zh-CN / en-US i18n key parity
pnpm run check:i18n

# Full TypeScript type check
pnpm run typecheck

# Full production build (dist/main, dist/preload, dist/renderer)
pnpm run build

# Run unit tests (no external VerdorDaemon binary required)
pnpm exec vitest run tests/unit

# Run unit and integration test suites
pnpm test

# Run E2E suite (requires pnpm run build first)
pnpm exec vitest run -c tests/e2e/vitest.e2e.config.mts

# Regenerate src/shared/gen/ after updating proto/ (do not hand-edit generated files)
pnpm run proto:gen

# Produce an unpacked local desktop directory build
pnpm run pack:dir
```

---

## Project Structure

```text
VerdorDesktop/
├── src/
│   ├── main/            # Electron main process (connection, updater, gRPC facade, IPC, native browser, protocols)
│   ├── preload/         # contextBridge allowlisted preload API
│   ├── shared/          # Isomorphic contracts, E2EE relay core, i18n locales & proto:gen types
│   └── renderer/        # React 19 app (router, platform adapters, Zustand stores, UI components & features)
├── proto/verdor/        # verdor.core.v1 & verdor.hub.v1 schemas
├── scripts/             # esbuild Electron build, UI SOP gate, i18n check & macOS pack hooks
├── resources/           # Platform icons & native helpers (notch-helper / computer-helper)
├── public/              # Static assets & opaque Web SPA artifact sandbox shell
├── tests/               # Unit, integration & E2E suites
├── electron-builder.yml # Cross-platform packaging & generic update publish config
└── vite.config.mts      # Vite 8 renderer bundler configuration
```

---

## Verdor Ecosystem

| Repository | Description |
| --- | --- |
| **[VerdorDaemon](https://github.com/VerdorAI/VerdorDaemon)** | Pure-Go zero-CGO local host daemon & multi-harness kernel |
| **[VerdorCLI](https://github.com/VerdorAI/VerdorCLI)** | Rust CLI, interactive REPL & full-screen TUI client |
| **[VerdorHub](https://github.com/VerdorAI/VerdorHub)** | Optional self-hosted zero-knowledge relay & account hub |
| **[VerdorPlugins](https://github.com/VerdorAI/VerdorPlugins)** | Official plugin marketplace, reference templates & community registry |
| **[VerdorIndex](https://github.com/VerdorAI/VerdorIndex)** | `verdor.dev` portal, install scripts & multi-client update center |
| **[VerdorDocument](https://github.com/VerdorAI/VerdorDocument)** | Central engineering docs, design philosophy, specs & Stitch design system |

---

## Contributing, Security & License

- **UI & Dependency Discipline**: Read [AGENTS.md](./AGENTS.md), [INITDEEP.md](./INITDEEP.md), and [Design Philosophy](https://github.com/VerdorAI/VerdorDocument/blob/master/DESIGN_PHILOSOPHY.md) before modifying UI. Headless primitives use `@base-ui/react`; animations use `motion/react` (`m.*` + `<LazyMotion strict>`).
- **Contributing**: See [CONTRIBUTING.md](https://github.com/VerdorAI/.github/blob/main/CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](https://github.com/VerdorAI/.github/blob/main/CODE_OF_CONDUCT.md).
- **Security**: Never report vulnerabilities publicly; see [SECURITY.md](https://github.com/VerdorAI/.github/blob/main/SECURITY.md).
- **License**: Released under the [MIT License](https://github.com/VerdorAI/.github/blob/main/LICENSE).
