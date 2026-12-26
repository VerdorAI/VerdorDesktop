# Electron 主进程与边车连接层

## 职责与入口

承担 Electron 桌面应用主进程引导、隔离护栏、连接与路由编排、随包守护服务同步、双轨更新、gRPC/IPC 转发、协议沙箱、网络守卫、原生浏览器、本机电脑控制与通知/灵动岛编排，打包产物为 `dist/main/index.cjs`。核心入口位于：

- **冻结 7 步启动序与进程壳层**：`src/main/index.ts` 与 `src/main/app/`（`runtime-isolation.ts`、`network-guard.ts`、`window-manager.ts`、`permissions.ts`、`tray.ts`、`menu.ts`、`quit-guard.ts`、`logger.ts`、`resource-icons.ts`、`lifecycle.ts`）；
- **多设备连接、智能选路与物理传输**：`src/main/connection-manager.ts`、`src/main/connection-dialers.ts`、`src/main/routing/`（`device-registry.ts`、`endpoint-verify.ts`、`route-orchestrator.ts`、`cutover-fence.ts`）与 `src/main/transport/`（`uds.ts`、`direct-tls.ts`、`ssh-tunnel.ts`、`hub-e2ee.ts`）；
- **随包基线守护服务与双轨更新器**：`src/main/daemon/`（`bundled-sync.ts`、`bootstrap.ts`、`locator.ts`、`paths.ts`、`sidecar.ts`）与 `src/main/updater/`（`index.ts`、`batch-check.ts`、`self-replace.ts`），配套打包脚本 `scripts/prepare-daemon-sidecar.mjs` 与 `scripts/generate-updater-manifests.mjs`；
- **特权协议沙箱与公开深链**：`src/main/protocol/`（`register-schemes.ts`、`plugin-protocol.ts`、`artifact-protocol.ts`、`artifact-cache.ts`、`deep-link.ts`）；
- **分层本地持久化存储**：`src/main/storage/`（`desktop-store.ts`、`store-sanitize.ts`、`hub-session.ts`、`direct-credentials.ts`、`known-daemons.ts`）；
- **原生宿主能力、诊断与轻量主进程双语**：`src/main/browser/`（`BrowserSurfaceManager`、`BrowserAutomationController`、DoF/Portal 管理器）、`src/main/computer/`（`ComputerController`、`ComputerHelperClient`、`ComputerControlWindowManager`、`DesktopAppLauncher`）、`src/main/notifications/`（`NotificationOrchestrator`、`SystemNotificationChannel`、`NotchIslandChannel`、`NotchHelperClient`）、`src/main/diagnostics/log-exporter.ts` 与 `src/main/i18n/index.ts`；
- **gRPC 门面与 IPC 分发**：`src/main/rpc/`（`proto-loader.ts`、`client-pool.ts`、`facade.ts`、`stream-coalescer.ts`、`stream-hub.ts` 及 `services/` 下 13 个领域服务）与 `src/main/ipc/`（`index.ts`、`node-scope.ts` 及 19 个领域 `*.ipc.ts` 处理器）。

## 依赖与数据流

- **允许依赖方向**：`src/main/` → `src/shared/`（契约、DTO、`relay/`、`diagnostics/`、`i18n/` 常量与词典，以及通过 `import type` 消费 `src/shared/gen/` gRPC 生成类型）、`electron`、`electron-updater`、Node 内置模块、`@grpc/grpc-js`、`@grpc/proto-loader`、`i18next`、`electron-context-menu`；原生辅助子进程仅通过 `child_process.spawn` 的 `stdin`/`stdout` NDJSON 管道交互（见 [原生辅助进程层](./native-helpers.md)）。
- **禁止反向依赖**：`src/main/` 严禁被 `src/preload/`、`src/shared/` 或 `src/renderer/` 引入。
- **控制面与数据面路径**：
  1. 渲染进程经 `window.verdor`（含 `forNode(nodeId)` 附加 `{ __verdorNodeId }` 哨兵）发起 IPC → `src/main/ipc/*.ipc.ts` 经 `node-scope.ts` 严格校验并剥离哨兵 → 分发至 `ConnectionManager` / `VerdorRpcFacade`（13 域 gRPC 服务） / `BrowserSurfaceManager` / `ComputerController` / `NotificationOrchestrator` / `DesktopUpdaterService` / `DesktopStore`；
  2. `RouteOrchestrator` 与 `CutoverFenceController` 协调 UDS、Direct TLS（SHA-256 指纹钉扎）、受管 SSH 隧道或 `VerdorHub` E2EE（WSS → Noise NK → Yamux → `0600` 本地 UDS）通道接入多台 `VerdorDaemon`；
  3. 服务端流式帧经 `stream-coalescer.ts`（16–32ms 微批合流）与 `stream-hub.ts`（`STREAM_GAP` 自愈）汇聚后，由 `broadcastToWindows` 广播回渲染层（自动跳过 `ComputerControlWindowManager` 独立辅助浮窗）。

## 边界约束

- **冻结 7 步启动序与开发/测试态硬隔离**：`src/main/index.ts` 严格按「① `resolveDesktopRuntimeContext` 解析隔离上下文 → ② 对齐 `app.setPath('userData', ...)` → ③ `registerVerdorPrivilegedSchemes()` 单次合并注册 → ④ `acquireSingleInstanceLock` 抢锁 → ⑤ 获锁后再初始化文件日志与异常监听 → ⑥ 条件注册系统 `verdor://` 协议并挂载 `open-url` → ⑦ `app.whenReady()` 装配服务」顺序执行；非打包运行态默认落盘 `<userData>/verdor-runtime/`，未显式声明 `VERDOR_ALLOW_LIVE_RUNTIME=1` 时绝不触碰宿主机真实 `~/.verdor/`（黑名单权威源为 `os.userInfo().homedir/.verdor`），无条件拒绝 `/`、`C:\` 与真实 `HOME`，触发护栏时零写盘以退出码 `2` 终止；违反可在 `src/main/app/runtime-isolation.ts` 与对应单测检出。
- **受管窗口安全属性与最小权限白名单**：`WindowManager` 创建的全部窗口强制 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；`src/main/app/permissions.ts` 锁定默认会话仅放行主窗口顶层同源页面的 `local-fonts` 与 `clipboard-sanitized-write`（拒绝 `verdor-plugin://`、`verdor-artifact://` 及非顶层帧），右侧 `persist:verdor-preview` 预览分区一律拒绝 `local-fonts` 等指纹权限；`broadcastToWindows` 必须排除电脑控制辅助浮窗；违反可在 `window-manager.ts`、`permissions.ts` 与 `ipc/index.ts` 检出。
- **特权协议单次合并注册、双协议隔离与防穿越预拦截**：`src/main/protocol/register-schemes.ts` 是运行时调用 `protocol.registerSchemesAsPrivileged` 的唯一入口（必须在 `app.whenReady()` 前单次合并注册 `verdor-plugin://` 与 `verdor-artifact://`，严禁向操作系统注册此二者）；公开协议 `verdor://` 独立受 `deep-link.ts` 管控（单条 URI 上限 2048 字节、配对码仅驻留主进程带 TTL 内存槽、OAuth2 回调直转 `HubRpcService` 不经渲染层）；`verdor-plugin://`（按 `daemonId + pluginId` 26 位哈希）与 `verdor-artifact://`（按 `artifact_ref` 26 位哈希）均在 WHATWG `new URL()` 路径折叠前预拦截 `..`、`%2e%2e`、`\` 与 `\0`，后者实行双态 CSP 且 HTML 强制 `Cache-Control: no-store`；违反可通过 `rg -n "registerSchemesAsPrivileged" src/main/` 与协议单测检出。
- **集中式网络守卫与产物下载防轰炸**：全主进程仅允许 `src/main/app/network-guard.ts` 持有 `session.defaultSession.webRequest.onBeforeRequest` 与 `will-download` 规则链（其他模块二次注册 `onBeforeRequest` 会静默覆盖安全守卫）；必须沿 `details.frame` 祖先链与 `framesInSubtree` 溯源以封死 `<iframe srcdoc>` / `data:` 绕过，仅在非纯离线态放行固定 7 个只读 HTTPS CDN 的 `GET`/`HEAD`，源自产物上下文的下载强制弹出「另存为」且并发上限为 `1`；违反可通过 `rg -n "onBeforeRequest" src/main/` 检出。
- **随包基线双验签、两阶段五态同步与 UDS 100 字节上限**：`scripts/prepare-daemon-sidecar.mjs` 对官方 Release 原生二进制强制 SHA-256 + Ed25519 离线公钥双验签后压制 `resources/bin/verdor.gz` 与 `bundled-daemon.json`；`src/main/daemon/bundled-sync.ts` 仅在打包态启用阶段 A（启动前残留清扫与缺失/损坏零网解压提取）与阶段 B（握手后裁决 `S2–S5`，高版绝不降级，硬性同步仅限自证托管本机覆盖）；所有本地 UDS 路径（`sidecar.ts`、`ssh-tunnel.ts`、`hub-e2ee.ts`）含接管后缀均须严格 `< 100` UTF-8 字节（`MAX_SOCKET_PATH_BYTES`），macOS 长临时目录自动回退短路径；违反可在 `tests/unit/main/paths.test.ts` 与随包同步单测检出。
- **双轨三端原子自替换与防降级**：`DesktopUpdaterService` 锁定 `autoUpdater.autoDownload = false`，由 `updater/self-replace.ts` 的 `probeDesktopUpdateCapability` 裁决 `native_signed`、`self_verified` 或 `manual_download`；轨道 B 强制官方域名白名单与逐跳防 SSRF、流式 SHA-256（512MB 上限 / 30s 空闲超时）与异步 Ed25519 验签，**打包态锁定内置公钥禁止环境变量覆盖**，强检 `compareSemver(target, current) > 0`；三端交接遵守原子性（macOS 同卷 `ditto` + 两步 `mv` 失败回滚 / Windows NSIS `/D=` 置末位无引号 / Linux 同目录 `fsync` + `renameSync` 等旧 PID 退出后再拉新版）；违反可在更新器单测检出。
- **多设备智能选路安全与单路代次切流围栏**：`routing/endpoint-verify.ts` 对直连候选端点实施前置 SSRF 过滤（最多 8 条、端口 `1024–65535`）、ECDSA P-256 `direct_meta_sig` 验签与单调时间戳防重放；`RouteOrchestrator` 在高优直连桶交错宽限期内（`lan` 300ms / `tailscale` 900ms）延迟申请 `Hub.OpenRelaySession` 票据，直连 TLS 叶证书指纹失配时绝不静默覆写钉扎；链路升迁须经 `CutoverFenceController` 五步围栏（预热握手 → 等待 Browser Use 5s 安全窗口 → 递增 `channelGen` 先摘除旧观测流再原子替换句柄并按游标单路重挂 → 旧通道最长 5 分钟排空 + 15s 滞回冷却），杜绝双流并发拼接损坏；违反可在 `routing` 相关单测检出。
- **本地存储三层安全边界**：私有目录强制 `0700`、敏感文件强制 `0600` 且读写前一律 `lstatSync` 拒绝符号链接——
  - *非密配置*：`DesktopStore` 仅持久化 `preferences.json`、`profiles.json`、`window-state.json`，经 `store-sanitize.ts` 白名单清洗，绝不保存任何密钥或 Token；
  - *系统密钥链加密凭据*：`HubSessionStore`（`hub_session.enc.json`）与 `DirectCredentialsStore`（`direct_credentials.enc.json`）仅在 `safeStorage.isEncryptionAvailable() === true` 时原子加密落盘，密钥链不可用时显式内存降级（`persisted: false`），严禁明文写盘；
  - *TOFU 公钥库*：`KnownDaemonsStore`（`known_daemons.json`）持文件锁原子写入，文件损坏时抛出 `KnownDaemonsCorruptedError` 阻断连接，严禁静默回落空表。
- **原生宿主能力、诊断与主进程双语隔离**：`browser/` 限定 HTTP/HTTPS 白名单、独立 `persist:verdor-preview` 分区与受限 CDP 白名单；`computer/` 非本地直连 fail-closed，应用发现与无 Shell 启动留在主进程 `app-launcher.ts`，每应用首次人工确认持久化 `computer_use.allowed_apps`；`notifications/` 统筹前后台门控与 macOS 灵动岛故障/锁屏自动降级；`diagnostics/log-exporter.ts` 严守隔离根护栏、拒绝符号链接且不接受渲染层任意路径参数；`src/main/i18n/index.ts` 仅加载 5 个命名空间（`common` / `nav` / `notifications` / `diagnostics` / `settings`），零 React 依赖。
- **打包外部化边界**：`scripts/build-electron.mjs` 构建 `dist/main/index.cjs` 时必须将 `electron`、`electron-updater`、`@grpc/grpc-js`、`@grpc/proto-loader` 标记为 `external`，防止原生绑定、自动更新钩子与动态 `.proto` 路径解析在静态内联后失效；违反可在 `scripts/build-electron.mjs` 与 `pnpm run build:electron` 产物检查中检出。

## 验证

- 执行 `pnpm run typecheck && pnpm run build:electron && pnpm exec vitest run tests/unit/main`，预期编译与全部主进程单元测试通过。
- 执行静态守护检查：`rg -n "onBeforeRequest" src/main/`（仅命中 `src/main/app/network-guard.ts`）与 `rg -n "registerSchemesAsPrivileged" src/main/`（运行时入口仅 `src/main/protocol/register-schemes.ts`）。

## 相关文件

- [架构总览](../../ARCHITECTURE.md)
- [原生辅助进程层](./native-helpers.md)
- [main 知识索引](../../src/main/INITDEEP.md)
