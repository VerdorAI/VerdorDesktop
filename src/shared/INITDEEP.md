<!-- init-deep:synced@f703a5ea -->

# shared · 知识索引

## 概述

`VerdorDesktop` 的同构共享层，提供跨 `main` / `preload` / `renderer` 三端共用的桥接接口契约（`VerdorDesktopApi`、`VerdorClient`、`VerdorNodeScopedClient`）、IPC 通道常量、15 份 `verdor.core.v1` Protobuf TypeScript 生成类型、零知识 E2EE 中继加密多路复用底座（`relay/`）、双语国际化常量与 11 命名空间词典（`i18n/`）、日志脱敏与纯 JS ZIP 打包（`diagnostics/`）以及全领域 DTO 与纯校验函数，严格保持零 Node、零 Electron、零 DOM 与零 React 运行时依赖。

## 目录结构

```text
src/shared/
├── index.ts                 # 共享层公共总入口（导出 contracts / types / font-sanitize / proto-loader 常量与核心类型）
├── contracts/               # 跨进程桥接接口与通道常量（desktop-api.ts / channels.ts / index.ts）
│   └── apis/                # 17 份分域桥接契约（artifact / automation / browser / computer / connection / deep-link / devices / diagnostics / hub / notifications / plugin / project.api / quit-guard / session-background / updater / usage / workspace-config）
├── gen/                     # pnpm run proto:gen 自动生成的 15 份 verdor.core.v1 TypeScript 类型树（严禁手改）
├── relay/                   # 跨运行时零知识 E2EE 底座（noise-nk / yamux / tofu / pairing / types），仅依赖 @noble/*
├── i18n/                    # 双语常量与 BCP-47 归一化（index.ts / types.ts）及 locales/{zh-CN,en-US}/ 11 个命名空间 JSON 词典
├── diagnostics/             # 诊断日志脱敏（redact.ts）、时间过滤（time-filter.ts）与零依赖 PKZIP 打包（zip.ts）
├── types/                   # 21 份手写领域 DTO、错误原因码（error-reasons.ts）与规范化器（含 plugin/ 子目录）
├── font-sanitize.ts         # 三域字体偏好白名单校验与 CSS 防注入清洗纯函数
├── board-preferences.ts     # 右侧看板偏好排序与放置归一化纯函数
├── notifications-policy.ts  # 通知策略与免打扰时间窗纯函数
├── proto-loader.ts          # 共享 Proto 文件列表、协议版本与 Metadata 键名常量
├── ipc-channels.ts          # [@deprecated] 遗留 IPC 通道兼容重导出入口
├── proto-types.ts           # [@deprecated] 遗留 Proto 类型兼容重导出入口
└── types.ts                 # [@deprecated] 遗留顶层类型兼容重导出入口
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 新增 IPC 通道常量 | `contracts/channels.ts` | 先加 `IPC_INVOKE` / `IPC_EVENTS` / `IPC_COMPUTER_CONTROL` 常量，再配 `apis/*.ts`、`preload/namespaces/` 与 `main/ipc/` |
| 修改桥接 API 或同构客户端签名 | `contracts/desktop-api.ts` + `contracts/apis/` | Electron 预加载、主进程 IPC 与纯 Web 适配器共同对齐 |
| 同步后端 `.proto` 类型 | `gen/`（执行 `pnpm run proto:gen`） | 读取仓库根 `proto/verdor/core/v1/*.proto`（15 份核心契约）生成，严禁手改 |
| 新增或修改双语界面文案与错误原因 | `i18n/locales/{zh-CN,en-US}/*.json` + `types/error-reasons.ts` | 改完必须跑 `pnpm run check:i18n`（含跨仓 Daemon `ErrorReason` 对账） |
| 修改零知识中继协议或配对链接解析 | `relay/` (`noise-nk.ts` / `yamux.ts` / `tofu.ts` / `pairing.ts`) | 需与 Go `VerdorDaemon` 及 Rust `VerdorCLI` 保持字节级兼容 |
| 修改日志脱敏规则或纯 JS ZIP 打包 | `diagnostics/` (`redact.ts` / `time-filter.ts` / `zip.ts`) | 主进程与纯 Web 端诊断导出共同复用 |
| 修改插件清单/市场/产物/偏好 DTO | `types/` (`plugin/` / `artifact.ts` / `preferences.ts` / `computer.ts`) | 偏好字段变更须同步 `main/storage/store-sanitize.ts` 与 `platform/web/storage.ts` |

## 约定

- **纯净同构约束**：`src/shared/` 下所有模块严禁导入 `electron`、Node 内置模块（`node:*`）、浏览器 `window`/`document` 或 `react` / `react-i18next`；
- **词典懒加载边界**：`src/shared/i18n/index.ts` 严禁静态导入 `locales/*.json`，防止把全套多语 JSON 打入 `preload` 包体或破坏渲染层按语种懒加载；
- **生成物纪律**：`src/shared/gen/` 只能通过 `pnpm run proto:gen` 更新，禁止人工编辑，且上层代码禁止穿透导入 `src/shared/gen/` 内部路径；
- **中继与错误码跨仓对齐**：`relay/` 须通过 `tests/unit/relay/go-interop.test.ts` 与全套中继单测；`types/error-reasons.ts` 中 `ERROR_REASONS` 须与双语 `errors.json` 及 `VerdorDaemon` 保持 100% 同步。

## 反模式

- 在 `src/shared/` 引入 `fs`、`path`、`electron`、`react` 或静态 `import` 多语 JSON 词典；
- 仅改手写 `types/` 而不更新 `proto/verdor/core/v1/*.proto` 并运行 `pnpm run proto:gen`，造成 gRPC 字段错位；
- 在 `relay/` 放宽 `PubKeyMismatchError` 或跳过 TOFU 公钥长度与指纹校验。

## 调试路径

1. **Proto 类型与 Daemon 契约不一致** → 对比 `../../proto/verdor/core/v1/*.proto` 与 `VerdorDaemon/proto/verdor/core/v1/*.proto`，同步后执行 `pnpm run proto:gen && pnpm run typecheck`；
2. **双语键缺漏、占位符不对称或 `ErrorReason` 漂移** → 运行 `pnpm run check:i18n`；
3. **E2EE 中继互操作或诊断/共享契约回归** → 运行 `pnpm exec vitest run tests/unit/relay tests/unit/shared tests/unit/main/diagnostics-shared-and-zip.test.ts`。
