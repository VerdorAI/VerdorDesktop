# 预加载桥接与共享契约层

## 职责与入口

承担 Electron 沙盒预加载层的双独立最小白名单桥接（`src/preload/`）以及跨 `main` / `preload` / `renderer` 三端同构的契约、加密中继、双语词典、诊断工具与 Proto 生成类型（`src/shared/`）：

- **双独立预加载入口（`src/preload/`）**：由 `scripts/build-electron.mjs` 并行产出两份互不交叉的 CommonJS 产物——
  1. `src/preload/index.ts` → `dist/preload/index.cjs`：组合 `src/preload/namespaces/` 下 18 个领域 `*.api.ts`（其中 `browser`、`computer`、`project`、`updater`、`hub`、`deepLink`、`devices`、`usage`、`automation`、`artifact`、`notifications`、`diagnostics` 12 个以嵌套命名空间挂载，`connection`、`session`、`background`、`workspace`、`config`、`plugin` 6 个展开至顶层，外加多设备定向工厂 `forNode(nodeId)`），经 `contextBridge.exposeInMainWorld('verdor', verdorApi)` 暴露严格满足 `VerdorDesktopApi` 的主窗口桥接；
  2. `src/preload/computer-control.ts` → `dist/preload/computer-control.cjs`：专供独立非激活电脑控制浮窗（`src/main/computer/control-window.ts`），仅暴露极简 `window.verdorComputerControl = { onState, sendIntent, respondConfirmation }`，与 `window.verdor` 完全隔离。
- **同构共享契约层（`src/shared/`）**：
  - `src/shared/contracts/`：`desktop-api.ts`（`VerdorDesktopApi` / `VerdorClient` / `VerdorNodeScopedClient`）、`channels.ts`（`IPC_INVOKE` / `IPC_EVENTS` / `IPC_COMPUTER_CONTROL`）与 `apis/` 下 17 份分域桥接契约；
  - `src/shared/types/`：26 份领域 DTO、规范化器与 `error-reasons.ts`（含 `plugin/` 子目录）；
  - `src/shared/relay/`：跨运行时零知识 E2EE 中继底座（Noise NK + Yamux v0 + TOFU 公钥钉扎 + 一次性配对链接解析）；
  - `src/shared/i18n/`：纯常量与 BCP-47 归一化（`index.ts`、`types.ts`）及 `locales/{zh-CN,en-US}/` 11 个命名空间 JSON 词典；
  - `src/shared/diagnostics/`：日志脱敏（`redact.ts`）、时间过滤（`time-filter.ts`）与零依赖纯 JS PKZIP 打包（`zip.ts`）；
  - `src/shared/gen/`：由 `pnpm run proto:gen` 从 15 份 `proto/verdor/core/v1/*.proto` 自动生成的 15 份顶层 `.ts` 与 `verdor/core/v1/` 下 817 份消息/服务定义（共 832 份 `.ts`），外加 `proto-loader.ts`、`font-sanitize.ts`、`board-preferences.ts`、`notifications-policy.ts`。

## 依赖与数据流

- **允许依赖方向**：
  - `src/preload/` → 仅允许 `electron`（`contextBridge`、`ipcRenderer`）与 `src/shared/`；打包时仅将 `electron` 设为 `external`。
  - `src/shared/` → 仅允许纯 TypeScript 与审计级纯 JS 密码学原语 `@noble/{curves,ciphers,hashes}`（限于 `src/shared/relay/`），零 Node、零 Electron、零 DOM、零 React / `react-i18next` 运行时依赖。
- **禁止反向依赖**：`src/preload/` 严禁引入 Node 内置模块、`src/main/` 或 `src/renderer/`；`src/shared/` 严禁引入 `src/main/`、`src/preload/`、`src/renderer/`、`electron`、Node 内置模块或浏览器全局对象。
- **跨进程定向数据流**：主窗口渲染层调用 `window.verdor.forNode(nodeId)`（缓存于 `scopedApiCache`）→ 对应白名单命名空间使用注入的 `PreloadInvokeFn` 在参数末尾追加 `{ __verdorNodeId: nodeId }` 哨兵 → `ipcRenderer.invoke` 抵达主进程 `src/main/ipc/node-scope.ts` 校验并剥离哨兵后路由至目标设备连接槽；电脑控制浮窗仅经 `window.verdorComputerControl` 经白名单校验后通过 `IPC_COMPUTER_CONTROL` 通道通信。

## 边界约束

- **严禁暴露裸 `ipcRenderer` 或动态通道**：`src/preload/` 绝不允许向全局暴露 `ipcRenderer`、`ipcRenderer.send`、`IpcRendererEvent` 或接收任意动态通道字符串的转发器，全部 IPC 通道必须在 `src/shared/contracts/channels.ts` 显式枚举；违反可通过核查 `src/preload/index.ts`、`src/preload/computer-control.ts` 与 `namespaces/*.api.ts` 检出。
- **双预加载隔离与定向路由工厂纪律**：电脑控制浮窗只能加载 `dist/preload/computer-control.cjs`，严禁注入 `window.verdor`，且 `sendIntent`/`respondConfirmation` 须强校验 `ALLOWED_INTENTS` 与 `ALLOWED_CONFIRM_DECISIONS` 白名单；主预加载中支持多设备路由的命名空间必须接收注入的 `PreloadInvokeFn`（不可写死 `ipcRenderer.invoke`），否则 `forNode(nodeId)` 会静默退化回默认焦点设备；违反可在 `src/preload/` 代码审查与多设备单测中检出。
- **事件订阅必须返回幂等注销函数**：全部 `on*` 桥接（含 `computer-control.ts` 的 `onState` 与 `namespaces/*.api.ts`）必须返回幂等 `() => void` 注销回调，防止长驻窗口监听器泄漏；违反可通过核对 `DesktopEventSubscriptions` 与各 `namespaces/*.api.ts` 检出。
- **`src/shared/` 纯净同构与词典懒加载边界**：`src/shared/` 严禁出现 Node / Electron / React 导入；`src/shared/i18n/index.ts` 严禁静态 `import` `locales/*.json`（仅 `types.ts` 允许 `import type` 推导类型），避免把全量双语 JSON 打入 `preload` 包体或破坏渲染层按语种懒加载；违反会在 `rg` 检查或 `pnpm run build:renderer` / `build:electron` 中立即暴露。
- **生成类型单一真源与消费分层**：`src/shared/gen/` 只能通过 `pnpm run proto:gen` 从 15 份 `proto/verdor/core/v1/*.proto` 重建，严禁人工编辑；仅允许 `src/main/`（`import type` 约束 gRPC Stub/DTO）与 `src/shared/` 内部消费，`src/preload/` 与 `src/renderer/` 严禁直引 `src/shared/gen/`（须统一经 `contracts/` 与 `types/` 消费）；`proto/verdor/hub/v1/hub.proto` 为跨仓对齐契约源，不进入 `proto:gen`；违反可通过 `rg -l "shared/gen" src/` 检出。
- **E2EE 中继互操作与双语 `ErrorReason` 跨仓对齐**：`src/shared/relay/` 必须与 Go `VerdorDaemon` 及 Rust `VerdorCLI` 保持字节级协议一致，严禁放宽 `PubKeyMismatchError` 或跳过 TOFU 公钥长度校验；`src/shared/types/error-reasons.ts` 必须与双语 `errors.json` 及 `VerdorDaemon/internal/contracts/error_reasons.go` 100% 对齐；违反可在 `tests/unit/relay/` 与 `pnpm run check:i18n` 检出。

## 验证

- 执行静态隔离检查（均应无违例输出）：
  - `rg -n "from ['\"](node:|electron|react|react-dom|react-i18next|fs|path|os|child_process)" src/shared/`
  - `rg -n "from ['\"](node:|fs|path|os|child_process|\.\./main|\.\./renderer)" src/preload/`
  - `rg -l "shared/gen" src/preload/ src/renderer/`
- 执行 `pnpm run check:i18n && pnpm run typecheck && pnpm run build:electron`，并运行 `pnpm exec vitest run tests/unit/relay tests/unit/shared tests/unit/renderer/contract-proto-v2.test.ts`，预期全部通过。

## 相关文件

- [架构总览](../../ARCHITECTURE.md)
- [preload 知识索引](../../src/preload/INITDEEP.md)
- [shared 知识索引](../../src/shared/INITDEEP.md)
