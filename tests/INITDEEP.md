<!-- init-deep:synced@f703a5ea -->

# tests · 知识索引

## 概述

`VerdorDesktop` 的分层自动化测试套件，由统一双语初始化基线（`setup/vitest.setup.ts`）、Vitest 独立单元测试（`unit/` 共 377 份，覆盖 `main` / `renderer` / `i18n` / `platform` / `relay` / `scripts` / `shared`）、真实 `VerdorDaemon` 联调集成测试（`integration/`）与 15 份 Electron/Web 端到端测试（`e2e/`）组成；常规测试与 E2E 使用两份独立的 Vitest 配置。

## 目录结构

```text
tests/
├── setup/
│   └── vitest.setup.ts  # 全局确定性语言基线初始化（固定 zh-CN，隔离英文 CI Runner 环境干扰）
├── unit/                # 377 份独立单元测试（不依赖外部 VerdorDaemon 二进制，单仓 CI 默认运行）
│   ├── plugin-*.test.ts # 顶层 3 份插件框架/Store/V2 扩展单测
│   ├── i18n/            # 6 份全栈双语与导航/设置/右侧/市场词典测试
│   ├── main/            # 55 份主进程单测（运行时隔离、随包基线同步、自替换更新、网络守卫、电脑控制、灵动岛、通知、多设备路由、产物协议、深链与日志导出）
│   ├── platform/        # 4 份纯 Web 适配、Hub 中继重连、Web 更新与预设桥接单测
│   ├── relay/           # 6 份 Noise NK、Yamux（含优先级/RTT）、TOFU、配对解析与 Go 真实二进制互操作单测
│   ├── renderer/        # 300 份渲染层单测（Store、时间线归约、Markdown/代码编辑器、查找栏、动效、RightSide、设置中心、用量、项目板块等）+ helpers/
│   ├── scripts/         # 2 份构建与发布脚本单测（prepare-daemon-sidecar.test.ts / generate-updater-manifests.test.ts）
│   └── shared/          # 1 份共享契约单测（artifact-right-side.test.ts）
├── integration/         # grpc-daemon.integration.test.ts、plugin-github-v2.integration.test.ts 与 helpers/
└── e2e/                 # 15 份 *.e2e.ts 端到端套件（electron-smoke / onboarding-startup / runtime-isolation / right-side-modules / sidebar-v2-tags / web-static / 视觉布局回归等）、helpers/（15 份夹具）与 vitest.e2e.config.mts
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 运行全量常规单元与集成测试 | `../../vitest.config.mts` | 命令 `pnpm test`（即 `vitest run`），自动加载 `tests/setup/vitest.setup.ts` |
| 单仓 CI 仅运行独立单元测试 | `unit/` | 命令 `pnpm exec vitest run tests/unit`（不依赖外部 `VerdorDaemon`） |
| 运行 E2E 端到端套件 | `e2e/vitest.e2e.config.mts` | 串行执行（`fileParallelism: false`），90s 超时，需先 `pnpm run build` |
| 新增主进程单测 | `unit/main/*.test.ts` | 严格隔离临时 `homeDir`/`$HOME` 并剥离 `VERDOR_ISOLATION_ENV_KEYS`，避免污染宿主 `~/.verdor/` |
| 新增双语或 ErrorReason 专项单测 | `unit/i18n/*.test.tsx` | 通过 `setTestSystemLocaleOverride` / `changeRendererLanguage` 切换语种，并在 `afterEach` 恢复 `'zh-CN'` |
| 新增中继、平台或构建脚本单测 | `unit/relay/` · `unit/platform/` · `unit/scripts/` | 验证 `@shared/relay`、`platform/web/` 纯 JS 兼容性及发版脚本确定性 |
| 新增渲染层归约或 UI 逻辑单测 | `unit/renderer/*.test.{ts,tsx}` | 复用 `unit/renderer/helpers/` 夹具，清理 `resetVerdorClientForTests()` 与 `setRuntimeProfileForTests(null)` |

## 约定

- `pnpm test`（`vitest.config.mts`）仅匹配 `*.test.{ts,tsx}`，不会误跑 `tests/e2e/*.e2e.ts`；
- E2E 测试必须通过 `pnpm exec vitest run -c tests/e2e/vitest.e2e.config.mts` 运行，`tests/e2e/helpers/` 下辅助模块严禁以 `.e2e.ts` 结尾；
- 两份 Vitest 配置均固定挂载 `tests/setup/vitest.setup.ts` 将默认语言锁定为 `'zh-CN'`，且路径别名 `@/*`、`@shared/*` 分别指向 `src/renderer/*` 与 `src/shared/*`（`node` 环境执行）；
- 面向 UI 元素的测试断言须遵守 `spec/0007`（优先使用 `data-slot` 与面向用户的合规文案，避免绑定内部工程黑话）。

## 反模式

- 在测试中直接读写用户真实 `~/.verdor/desktop/`、触发真实系统 `verdor://` 协议注册或启动无隔离的常驻 Daemon 抢占默认 `daemon.lock`；
- 在双语用例中切换了渲染/主进程语言却未在 `afterEach` 恢复 `'zh-CN'`，导致后续测试产生语言污染；
- 在 `tests/e2e/helpers/` 下以 `.e2e.ts` 命名工具文件导致被 Vitest 识别为空测试套件报错；
- 在无 `VerdorDaemon` 二进制的单仓 CI 环境执行 `tests/integration/`（CI 固定仅运行 `tests/unit`）。

## 调试路径

1. **E2E 测试超时、隔离失败或 Electron 窗口异常** → 确认已执行 `pnpm run build` 生成最新 `dist/` 后单独运行目标用例（如 `pnpm exec vitest run -c tests/e2e/vitest.e2e.config.mts tests/e2e/runtime-isolation.e2e.ts`）；
2. **双语测试与宿主系统语言冲突** → 确认未绕过 `tests/setup/vitest.setup.ts`，并在切换语言用例后显式恢复 `'zh-CN'`；
3. **提交前完整门禁校验** → 依次运行 `pnpm run check:i18n && pnpm run check:ui-sop && pnpm run typecheck && pnpm exec vitest run tests/unit`。
