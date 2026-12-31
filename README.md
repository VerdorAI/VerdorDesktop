<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/VerdorAI/.github/main/profile/assets/verdor-banner-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/VerdorAI/.github/main/profile/assets/verdor-banner-light.png" />
  <img alt="VerdorDesktop · 幽篁桌面工作台" src="https://raw.githubusercontent.com/VerdorAI/.github/main/profile/assets/verdor-banner-light.png" width="100%" />
</picture>

<h1>VerdorDesktop</h1>

<p>
  <strong>幽篁（Verdor）的跨平台 AI 编程桌面端与纯 Web 双运行时工作台</strong><br />
  Electron 45 + React 19 · 双侧悬浮工作台 · 五大右侧协作面板 · 零知识远程直连
</p>

<p>
  <strong>简体中文</strong> · <a href="./README.en.md">English</a>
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
  <a href="#核心特性">核心特性</a> ·
  <a href="#架构与安全隔离">架构与隔离</a> ·
  <a href="#安装与使用">安装与使用</a> ·
  <a href="#本地开发与测试">本地开发</a> ·
  <a href="#幽篁生态">幽篁生态</a>
</p>

</div>

---

## 简介

**VerdorDesktop** 是 **幽篁（Verdor，`verdor.dev`）** 的桌面壳与纯浏览器 Web SPA 双运行时前端工作台。围绕「温润人文极简」的视觉哲学，它将多智能体对话流、权限审批、Git 变更审阅、文件编辑、保活终端、内嵌协作浏览器与产物编辑器收敛在安静可控的双全高悬浮画布之中，通过 `verdor.core.v1` gRPC（Electron）或 Connect-Web（浏览器）无缝接入本地或远端 `VerdorDaemon`。

---

## 核心特性

- **双全高悬浮工作台与双配色双主题**：
  - 提供「**月下竹影**（默认：月白 / 夜黛）」与「**琴漆朱批**（素笺 / 漆夜）」两套东方人文配色，与明暗模式正交切换；
  - 去气泡书页正文、语义左轨 `ActivityTimeline`、侧栏三状态分组（等待查阅 / 进行中 / 等待中）与 `Hover Peek` 边缘预览。
- **右侧五大协作面板（Right Side）与上下一分二**：
  - **变更（Git）**：基于 CodeMirror 6 + SVG 连接带的双栏差异与三栏冲突合并视图、提交历史树（Commit History Graph）与行级批注汇总队列（`Pending Review`）；
  - **文件**：基于 `@headless-tree/react` 的虚拟文件树与 CodeMirror 6 统一一体化代码编辑器（支持 18+ 语言语法高亮）；
  - **实况看板**：实时聚合工作区、终端、任务与插件活动；
  - **保活终端**：`@xterm/xterm` v6 + WebGL 离屏保活，切 Tab 零丢缓冲并支持多端视口仲裁；
  - **协作浏览器（Browser Use）**：Electron 原生 `WebContentsView` 多标签槽位，支持遮挡静帧冻结、智能体受控操作与人类一键接管。
- **富文本排版与产物（Artifact）协作**：
  - 四层流式 Markdown 渲染管线（`streamdown` + KaTeX 数学公式 + 所见即所得 Tiptap 段落评论）；
  - 独立受控沙箱协议（`verdor-artifact://` 与 `verdor-plugin://`）承载文档/网页产物与插件扩展视图，提供通用链接 `HoverCard`。
- **双运行时与多拓扑节点连接**：
  - **Electron 桌面端**：开箱即用，支持常驻本机 Daemon、按需 `--ephemeral` 边车、内嵌基线内核同步以及 Direct TLS / SSH / 多 `VerdorHub`（OAuth2 PKCE + Noise `NK` + `yamux` + TOFU 公钥钉扎）；
  - **纯 Web SPA**：同一套 React 渲染层打包直出 `dist/renderer/`，经 Connect-Web 与浏览器端 E2EE 中继接入远端宿主机。
- **跨平台深度集成与全栈国际化**：
  - 内置 `zh-CN` / `en-US` 双语切换、全局 `⌘K` 命令面板、虚拟工作区与项目独立板块、智能体多账号与订阅额度/用量画布；
  - 支持 `verdor://` 深度链接、应用内双轨自动更新、跨平台系统通知、macOS 刘海灵动岛助手（`verdor-notch-helper`）及三端窗口控制助手（`verdor-computer-helper`）。

---

## 架构与安全隔离

`VerdorDesktop` 严格执行四层进程与依赖隔离：

```mermaid
flowchart LR
  subgraph Renderer["渲染进程 · src/renderer (React 19 + Zustand 5 + TanStack Router)"]
    UI["14 个业务特性模块<br/>对话 / Right Side / 产物 / 市场 / 设置 / 用量"]
    Platform["统一平台适配层 @/platform<br/>ElectronIpcAdapter / WebConnectAdapter"]
    UI --> Platform
  end

  subgraph Shared["同构共享层 · src/shared (零 Node / Electron / DOM)"]
    Contracts["VerdorClient 契约 · IPC 通道 · Proto DTO<br/>Noise NK + Yamux 跨端 E2EE 底座"]
  end

  subgraph ElectronShell["Electron 主进程 · src/preload & src/main"]
    Preload["Preload (contextBridge 白名单)<br/>严禁暴露裸 ipcRenderer"]
    Main["Main Process<br/>ConnectionManager · VerdorRpcFacade<br/>DesktopUpdater · BrowserSurfaceManager · safeStorage"]
    Preload --> Main
  end

  Daemon["VerdorDaemon (本地 UDS / TLS / VerdorHub E2EE)"]

  Platform --> Contracts
  Platform -. "Electron 模式" .-> Preload
  Platform -. "纯 Web SPA 模式 (Connect-Web)" .-> Daemon
  Main --> Contracts
  Main --> Daemon
```

**安全边界**：
- 受管窗口强制 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；
- 渲染层禁止直接访问 `window.verdor`，统一经 `@/platform` 调用；
- 凭据经系统密钥链（Electron `safeStorage`）加密保存，`~/.verdor/desktop/` 仅落盘非密 UI 偏好与窗口几何，TOFU 公钥以 `0600` 权限落盘。

更多细节请参阅 [ARCHITECTURE.md](./ARCHITECTURE.md) 与 [INITDEEP.md](./INITDEEP.md)。

---

## 安装与使用

### 下载官方安装包

前往 **[verdor.dev/update](https://verdor.dev/update)** 或 [GitHub Releases](https://github.com/VerdorAI/VerdorDesktop/releases) 下载对应平台版本：

| 平台 | 架构 | 安装包格式 |
| --- | --- | --- |
| **macOS** | Apple Silicon (`arm64`) / Intel (`x64`) | `.dmg`（安装映像）· `.zip`（自动更新归档） |
| **Windows** | `x64` / `arm64` | NSIS 安装程序（`Verdor-Setup-*.exe`） |
| **Linux** | `x64` / `arm64` | `.AppImage` |

---

## 本地开发与测试

### 前置环境

- **Node.js 22+**
- **pnpm**（仓库锁定 `pnpm-lock.yaml`）

### 安装与运行

```bash
git clone https://github.com/VerdorAI/VerdorDesktop.git
cd VerdorDesktop

# 1. 安装依赖
pnpm install

# 2. 构建主进程、预加载脚本与渲染层，并启动 Electron 桌面端
pnpm start

# 或仅启动 Vite 渲染层开发服务器（默认端口 5173，用于 Web SPA / UI 调试）
pnpm run dev:renderer
```

### 常用校验与构建命令

```bash
# UI/UX 文案、语义 Token、层级、动效、圆角与依赖治理静态门禁
pnpm run check:ui-sop

# 双语 i18n 词典完整性检查
pnpm run check:i18n

# 全仓 TypeScript 类型检查
pnpm run typecheck

# 完整构建（Electron main/preload -> dist/，渲染层 -> dist/renderer/）
pnpm run build

# 运行单元测试（不依赖外部 VerdorDaemon 二进制）
pnpm exec vitest run tests/unit

# 运行全部单元测试与集成测试
pnpm test

# 运行端到端 E2E 测试（需先执行 pnpm run build）
pnpm exec vitest run -c tests/e2e/vitest.e2e.config.mts

# 同步 proto/ 契约后重新生成 src/shared/gen/（禁止手改生成物）
pnpm run proto:gen

# 本地试打未签名目录包
pnpm run pack:dir
```

---

## 目录结构

```text
VerdorDesktop/
├── src/
│   ├── main/            # Electron 主进程（连接管理、引导更新、gRPC 门面、IPC、原生浏览器与协议）
│   ├── preload/         # contextBridge 受控预加载白名单
│   ├── shared/          # 跨运行时同构契约、E2EE 中继底座、i18n 词典与 proto:gen 产物
│   └── renderer/        # React 19 前端应用（路由、平台适配、Zustand Stores、组件与业务 Features）
├── proto/verdor/        # verdor.core.v1 与 verdor.hub.v1 协议定义
├── scripts/             # esbuild 打包、UI SOP 门禁、i18n 检查与 macOS 打包钩子
├── resources/           # 跨平台图标、内嵌辅助工具（notch-helper / computer-helper）
├── public/              # 静态资源与纯 Web 产物沙箱壳
├── tests/               # 单元测试（unit）、集成测试（integration）与 E2E 套件（e2e）
├── electron-builder.yml # 跨平台桌面打包与发布配置
└── vite.config.mts      # Vite 8 渲染层构建配置
```

---

## 幽篁生态

| 项目 | 说明 |
| --- | --- |
| **[VerdorDaemon](https://github.com/VerdorAI/VerdorDaemon)** | Go 1.26 纯 Go 零 CGO 本地守护进程与多引擎执行内核 |
| **[VerdorCLI](https://github.com/VerdorAI/VerdorCLI)** | Rust 命令行、REPL 与全屏 TUI 客户端 |
| **[VerdorHub](https://github.com/VerdorAI/VerdorHub)** | 可选自托管的零知识加密中继与账号节点中心 |
| **[VerdorPlugins](https://github.com/VerdorAI/VerdorPlugins)** | 官方插件市场、参考实现与社区插件注册表 |
| **[VerdorIndex](https://github.com/VerdorAI/VerdorIndex)** | `verdor.dev` 官方门户、安装脚本与五端更新中心 |
| **[VerdorDocument](https://github.com/VerdorAI/VerdorDocument)** | 中央工程文档、设计哲学、规范与 Stitch 跨端设计资产 |

---

## 参与贡献、安全与协议

- **UI 与依赖治理规范**：参与前端改动前请先阅读 [AGENTS.md](./AGENTS.md)、[INITDEEP.md](./INITDEEP.md) 与 [设计哲学](https://github.com/VerdorAI/VerdorDocument/blob/master/DESIGN_PHILOSOPHY.md)，Headless 原语统一 `@base-ui/react`，动效统一 `motion/react`（`m.*` + `<LazyMotion strict>`）。
- **贡献与社区准则**：见 [CONTRIBUTING.md](https://github.com/VerdorAI/.github/blob/main/CONTRIBUTING.md) 与 [CODE_OF_CONDUCT.md](https://github.com/VerdorAI/.github/blob/main/CODE_OF_CONDUCT.md)。
- **安全漏洞上报**：请勿在公开 Issue 中披露未修复漏洞，详见 [SECURITY.md](https://github.com/VerdorAI/.github/blob/main/SECURITY.md)。
- **开源协议**：本项目遵循 [MIT License](https://github.com/VerdorAI/.github/blob/main/LICENSE)。
