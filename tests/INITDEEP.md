<!-- init-deep:synced@ba89e3b -->

# tests · 知识索引

## 概述

`VerdorDesktop` 的分层自动化测试套件，涵盖 Vitest 单元/归约测试（`unit/`）、真实本地 Daemon gRPC 联调集成测试（`integration/`）与 Electron/Web 端到端冒烟测试（`e2e/`），注意单元与 E2E 使用两份独立的 Vitest 配置。

## 目录结构

```text
tests/
├── unit/
│   ├── main/          # 主进程路径、TLS 钉扎、流合并、BrowserSurface 与 ConfigService 单测
│   └── renderer/      # Store、时间线归约、Composer、RightSide、LinkPreview 与平台能力单测
├── integration/       # grpc-daemon.integration.test.ts（真实 Daemon 联调）与 helpers/
└── e2e/               # electron-smoke / onboarding-startup / right-side-modules / web-static + vitest.e2e.config.mts
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 运行常规单元与集成测试 | `../../vitest.config.mts` | 命令 `pnpm test`（即 `vitest run`） |
| 运行 E2E 端到端套件 | `e2e/vitest.e2e.config.mts` | 串行执行（`fileParallelism: false`），90s 超时 |
| 新增主进程单测 | `unit/main/*.test.ts` | 注意隔离主目录，避免污染 `~/.verdor` |
| 新增渲染层归约或 UI 逻辑单测 | `unit/renderer/*.test.ts` | 清理 `resetVerdorClientForTests()` |

## 约定

- `pnpm test`（`vitest.config.mts`）仅匹配 `*.test.ts`/`*.test.tsx`，不会误跑 `tests/e2e/*.e2e.ts`；
- E2E 测试必须通过 `pnpm exec vitest run -c tests/e2e/vitest.e2e.config.mts` 运行，`helpers/` 下辅助模块不得以 `.e2e.ts` 结尾；
- `tests/` 下路径别名 `@/*` 与 `@shared/*` 同样指向 `src/renderer/*` 与 `src/shared/*`，并在 `node` 测试环境中执行。

## 反模式

- 在测试中直接读写用户真实 `~/.verdor/desktop/` 或启动无隔离的常驻 Daemon 抢占默认 `daemon.lock`；
- 在 `tests/e2e/helpers/` 下以 `.e2e.ts` 命名工具文件导致被 Vitest 识别为空测试套件报错。

## 调试路径

1. **E2E 测试超时或 Electron 窗口问题** → 确认已执行 `pnpm run build` 生成最新 `dist/` 后单独运行 `pnpm exec vitest run -c tests/e2e/vitest.e2e.config.mts`；
2. **路径别名报错** → 核对测试导入是否使用 `@/` 或 `@shared/` 并匹配对应 `vitest*.config.mts`；
3. **测试结果核验** → 运行 `pnpm run typecheck && pnpm test`。
