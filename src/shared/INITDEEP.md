<!-- init-deep:synced@0315bd3 -->

# shared · 知识索引

## 概述

`VerdorDesktop` 的同构共享层，提供跨 `main` / `preload` / `renderer` 三端共用的桥接接口契约（`VerdorDesktopApi` 与 `VerdorClient`）、IPC 通道常量、Protobuf TypeScript 类型定义、跨运行时零知识中继加密多路复用底座（`relay/`）、三域字体清洗函数及领域 DTO 类型，严格保持零 Node、零 Electron、零 DOM 运行时依赖。

## 目录结构

```text
src/shared/
├── index.ts                # 共享层统一出口
├── contracts/              # 跨进程桥接接口与通道常量（desktop-api.ts / channels.ts / apis/）
│   └── apis/               # 分域桥接契约（browser / connection / hub / plugin / project.api / quit-guard / session-background / updater / workspace-config）
├── gen/                    # proto:gen 生成的 verdor.core.v1 TypeScript 类型（勿手改）
├── relay/                  # 跨运行时零知识 E2EE 底座（noise-nk / yamux / tofu / pairing / types），仅依赖 @noble/*
├── types/                  # 领域手写类型与规范化器（background / browser / chat-composer / connection / link-card / plugin/ / preferences / project / session / workspace）
├── font-sanitize.ts        # 三域字体偏好白名单校验与 CSS 防注入清洗纯函数
├── ipc-channels.ts         # IPC 通道重导出/兼容入口
├── proto-loader.ts         # 共享 Proto 路径解析与 Metadata 键名常量
├── proto-types.ts          # Proto 输出类型聚合重导出
└── types.ts                # 顶层类型聚合出口
```

## 导航指南

| 任务 | 位置 | 说明 |
| --- | --- | --- |
| 新增 IPC 通道常量 | `contracts/channels.ts` | 先加 `IPC_INVOKE` / `IPC_EVENTS` 常量，再配 `apis/*.ts` 与 `main/ipc/` |
| 修改桥接 API 接口签名 | `contracts/desktop-api.ts` + `contracts/apis/` | Electron 预加载与 Web 适配器共同对齐 |
| 同步后端 `.proto` 类型 | `gen/` (`pnpm run proto:gen`) | 读取仓库根 `proto/verdor/core/v1/*.proto`（9 份核心契约）生成 |
| 修改零知识中继协议或配对解析 | `relay/` (`noise-nk.ts` / `yamux.ts` / `tofu.ts` / `pairing.ts`) | 需与 Go `VerdorDaemon` 及 Rust `VerdorCLI` 保持字节级一致 |
| 修改插件清单校验与规范化 | `types/plugin/` | `manifest.ts`、`normalizers.ts`、`view.ts` |
| 修改桌面偏好或字体白名单 | `types/preferences.ts` + `font-sanitize.ts` | 须与 `main/storage/store-sanitize.ts` 及 `platform/web/storage.ts` 同步 |

## 约定

- **纯净同构约束**：`src/shared/` 下代码严禁导入 `electron`、Node 内置模块或浏览器 `window`/`document`；
- **生成物纪律**：`src/shared/gen/` 由 `pnpm run proto:gen` 根据 `../../proto/verdor/core/v1/*.proto` 自动生成，禁止手改生成文件；
- **中继协议字节兼容**：`relay/` 下 Noise NK（`Noise_NK_25519_ChaChaPoly_SHA256`）与 Yamux v0 帧编解码须通过 Go 互操作与全套中继单测校验，严禁引入平台专有 API；
- **双端契约对齐**：`VerdorClient` 由渲染层的 `ElectronIpcAdapter` 与 `WebConnectAdapter` 共同实现，任何签名改动必须同时通过 `pnpm run typecheck`。

## 反模式

- 在 `src/shared/` 引入 `fs`、`path`、`electron` 等环境特定依赖导致 Vite 浏览器打包失败；
- 仅修改手写 `types/` 而不更新 `proto/` + `proto:gen`，造成 gRPC 载荷字段错位；
- 在 `relay/` 放宽 `PubKeyMismatchError` 或允许跳过 TOFU 公钥长度/内容校验。

## 调试路径

1. **Proto 类型与 Daemon 不一致** → 对比 `../../proto/verdor/core/v1/*.proto` 与 `VerdorDaemon/proto/verdor/core/v1/*.proto`，同步后执行 `pnpm run proto:gen`；
2. **E2EE 中继互操作回归** → 运行 `pnpm test` 覆盖 `tests/unit/relay/*.test.ts`（含 `go-interop.test.ts`）；
3. **跨端类型不匹配** → 运行 `pnpm run typecheck` 及 `tests/unit/renderer/contract-proto-v2.test.ts`。
