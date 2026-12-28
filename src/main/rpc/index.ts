/**
 * `[Main]` VerdorDesktop 主进程 `verdor.core.v1` gRPC 通信门面、多设备连接池与流订阅中心入口。
 *
 * @remarks
 * 本模块仅运行于 Electron `[Main]` 进程（依赖 Node 内置事件/加密模块与 `@grpc/grpc-js` /
 * `@grpc/proto-loader`），严禁在 `preload` 或 `renderer` 进程直接引用；渲染进程仅能通过
 * IPC Bridge 消费序列化后的结果与推送帧。
 * 对应设计与规范见 `design/0001`、`design/0006`（§5.1 帧合并）、`design/0016`、`design/0030`、
 * `design/0033`、`design/0036`、`design/0071`、`design/0078`、`design/0085`、`design/0089`、
 * `design/0091`、`design/0094`、`spec/0002` 与 `incidents/0008`。
 *
 * ## 核心能力分组
 *
 * - **统一 RPC 门面**：{@link VerdorRpcFacade}（配合 {@link VerdorRpcFacadeOptions}、{@link VerdorRpcEvents}）
 *   组合连接池、流编排器与全部领域服务包装器，供 `ConnectionManager` 与 IPC 注册层统一调用；
 * - **Proto 动态加载**：连接池初始化时内部通过 {@link ./proto-loader#loadVerdorCorePackage | loadVerdorCorePackage} 使用与代码生成器完全一致的
 *   `PROTO_LOADER_OPTIONS` 同步加载冻结 `.proto` 服务定义，确保运行时 Stub 与静态类型零偏差；
 * - **多设备并行连接池与节点索引**：{@link GrpcClientPool}（配合 {@link NodeRpcConnection}、{@link formatGrpcError}、
 *   {@link DEFAULT_NODE_ID}、{@link DEFAULT_RPC_TIMEOUT_MS}、{@link HANDSHAKE_TIMEOUT_MS}）按 `nodeId`
 *   并行维护多台设备的通道与全部服务 Stub；支持 `connect` 单槽位重拨与 `connectNode` / `disconnectNode`
 *   多机隔离接入，并在握手失败时自动回滚；
 * - **16–32ms Delta 帧合并器、节点保活监控与背压断路恢复**：{@link SessionStreamCoalescer}（常量
 *   {@link MIN_COALESCE_WINDOW_MS} / {@link DEFAULT_COALESCE_WINDOW_MS} / {@link MAX_COALESCE_WINDOW_MS} /
 *   {@link DEFAULT_COALESCE_MAX_BYTES}）按 `${nodeId}::${sessionId}` 复合桶以默认 24ms 窗口或 64 KiB 阈值
 *   微批合并 `textDelta` / `thinkingDelta`，并在遇到审批/终态/`streamGap` 等非增量帧时同步刷盘保序透传；
 *   {@link RpcStreamHub} 按 `nodeId` 维护独立控制流、22s/35s 节点级 `WatchNotices` 保活看门狗（`design/0094`）
 *   与 `STREAM_GAP` 自动快照校准恢复；
 * - **领域 RPC 服务**：{@link NodeRpcService}、{@link SessionRpcService}、{@link BackgroundRpcService}、
 *   {@link WorkspaceRpcService}、{@link ProjectRpcService}、{@link ConfigRpcService}、
 *   {@link HubRpcService}、{@link PluginRpcService}、{@link ArtifactRpcService}、
 *   {@link AutomationRpcService}、{@link UsageRpcService}、{@link BrowserBridgeService} 与
 *   {@link ComputerBridgeService}。
 *
 * ## 资源清理与 `dispose()` 契约
 *
 * - 独立使用的 {@link SessionStreamCoalescer} 应在销毁时调用 {@link SessionStreamCoalescer.dispose}
 *   取消所有未触发定时器并释放内存桶（直接丢弃未发出缓冲）；
 * - 门面断连或应用退出（`before-quit`）时必须调用 {@link VerdorRpcFacade.disconnect}，依次触发
 *   {@link RpcStreamHub.stopAll}（清理合并器、看门狗并取消全部 gRPC 服务端推送流）与
 *   {@link GrpcClientPool.disconnectAll}（幂等关闭全部服务 Stub 并回收 SSH 隧道等底层传输句柄）。
 *
 * @example
 * ```ts
 * const rpc = new VerdorRpcFacade({ clientId: 'desktop-main' });
 * rpc.on('sessionFrame', (frame) => console.log(frame.sessionId, frame.event));
 * try {
 *   await rpc.connect({ kind: 'uds', socketPath: '/tmp/verdor.sock' });
 *   rpc.startWatchNotices(0);
 * } finally {
 *   await rpc.disconnect();
 * }
 * ```
 *
 * @packageDocumentation
 */

export * from './facade';
export * from './client-pool';
export * from './stream-hub';
export * from './services';
