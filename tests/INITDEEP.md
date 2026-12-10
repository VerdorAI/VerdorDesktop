<!-- init-deep:synced@0315bd3 -->

# tests · 知识索引

## 概述

`VerdorDesktop` 的分层自动化测试套件，涵盖 Vitest 独立单元测试（`unit/main`、`unit/platform`、`unit/relay`、`unit/renderer`、`unit/scripts`）、真实本地 Daemon gRPC 联调集成测试（`integration/`）与 Electron/Web 端到端冒烟测试（`e2e/`），注意常规测试与 E2E 使用两份独立的 Vitest 配置。

## 目录结构

```text
tests/
├── unit/
│   ├── main/          # 主进程路径、TLS 钉扎、Daemon 引导、退出防误触、Hub 隧道/存储、更新器、权限与配置单测
│   ├── platform/      # 纯 Web Hub E2EE 中继（web-hub-relay.test.ts）与 Web 更新桥接（web-updater.test.ts）单测
│   ├── relay/         # Noise NK、Yamux、TOFU、配对链接解析及与 Go 真实二进制互操作（go-interop.test.ts）单测
│   ├── renderer/      # Store、时间线归约、Markdown 引擎、字体适配、动效、RightSide、设置中心与平台能力单测
│   └── scripts/       # 构建与发布脚本单测（prepare-daemon-sidecar.test.ts）
├── integration/       # grpc-daemon.integration.test.ts（真实 VerdorDaemon 联调）与 helpers/
└── e2e/               # electron-smoke / onboarding-startup / right-side-modules / sidebar-v2-tags / web-static + vitest.e2e.config.mts
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 运行全量常规单元与集成测试 | `../../vitest.config.mts` | 命令 `pnpm test`（即 `vitest run`） |
| 单仓 CI 仅运行独立单元测试 | `unit/` | 命令 `pnpm exec vitest run tests/unit`（不依赖外部 `VerdorDaemon`） |
| 运行 E2E 端到端套件 | `e2e/vitest.e2e.config.mts` | 串行执行（`fileParallelism: false`），90s 超时，需先 `pnpm run build` |
| 新增主进程单测 | `unit/main/*.test.ts` | 注意隔离 `homeDir` / `$HOME`，避免污染宿主 `~/.verdor` |
| 新增中继协议或平台单测 | `unit/relay/*.test.ts` / `unit/platform/*.test.ts` | 验证 `@shared/relay` 与 `platform/web/` 纯 JS 运行时兼容性 |
| 新增渲染层归约或 UI 逻辑单测 | `unit/renderer/*.test.{ts,tsx}` | 复用 `unit/renderer/helpers/` 夹具并清理 `resetVerdorClientForTests()` |

## 约定

- `pnpm test`（`vitest.config.mts`）仅匹配 `*.test.{ts,tsx}`，不会误跑 `tests/e2e/*.e2e.ts`；
- E2E 测试必须通过 `pnpm exec vitest run -c tests/e2e/vitest.e2e.config.mts` 运行，`tests/e2e/helpers/` 下辅助模块不得以 `.e2e.ts` 结尾；
- `tests/` 下路径别名 `@/*` 与 `@shared/*` 同样指向 `src/renderer/*` 与 `src/shared/*`，并在 `node` 测试环境中执行。

## 反模式

- 在测试中直接读写用户真实 `~/.verdor/desktop/` 或启动无隔离的常驻 Daemon 抢占默认 `daemon.lock`；
- 在 `tests/e2e/helpers/` 下以 `.e2e.ts` 命名工具文件导致被 Vitest 识别为空测试套件报错；
- 在单仓无 `VerdorDaemon` 二进制的 CI 环境运行 `tests/integration/`（CI 固定仅执行 `tests/unit`）。

## 调试路径

1. **E2E 测试超时或 Electron 窗口问题** → 确认已执行 `pnpm run build` 生成最新 `dist/` 后单独运行 `pnpm exec vitest run -c tests/e2e/vitest.e2e.config.mts`；
2. **路径别名报错** → 核对测试导入是否使用 `@/` 或 `@shared/` 并匹配对应 `vitest*.config.mts`；
3. **测试结果核验** → 运行 `pnpm run check:ui-sop && pnpm run typecheck && pnpm exec vitest run tests/unit`。
