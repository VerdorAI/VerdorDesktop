/**
 * `[Main]` `verdor.core.v1` 与预留 `verdor.hub.v1` 领域 gRPC 服务包装器统一导出入口。
 *
 * @remarks
 * 本目录运行于 Electron 主进程（`[Main]`），依赖 {@link ../client-pool#GrpcClientPool | GrpcClientPool} 提供的节点级通道与
 * Stub 句柄，禁止由 `preload` 或 `renderer` 进程直接引用。上层通常通过 {@link ../facade#VerdorRpcFacade | VerdorRpcFacade}
 * 统一访问，也可在主进程测试或协议处理器中按领域单独实例化。
 *
 * ## 核心服务分组
 *
 * - {@link NodeRpcService}：节点协议握手与可用 AI Harness 探测；
 * - {@link SessionRpcService}：会话生命周期管理、快照拉取及双向命令下发（删除会话时联动 {@link ../stream-hub#RpcStreamHub.unwatchSession | RpcStreamHub.unwatchSession}）；
 * - {@link BackgroundRpcService}：用户终端创建、后台任务列表与 PTY 交互控制（终止任务时联动 {@link ../stream-hub#RpcStreamHub.unwatchBackground | RpcStreamHub.unwatchBackground}）；
 * - {@link WorkspaceRpcService}：工作区 `@` 引用补全、Git 状态、Worktree、Skills 与斜杠命令查询；
 * - {@link ConfigRpcService}：严格脱敏的配置摘要、节点身份与运行诊断查询（不接触明文密钥）；
 * - {@link HubRpcService}：面向未来 `verdor.hub.v1` 云端账号（{@link HubAccountSession}）、节点目录（{@link HubNodeDirectoryEntry}）与中继票据（{@link HubRelayTicket}）的预留门面（Phase 1 显式抛出 `HUB_E2EE_NOT_IMPLEMENTED`）；
 * - {@link PluginRpcService}：插件列表、信任授权、静态资产读取、声明式 UI 与链接悬停预览（按端点缓存 `UNIMPLEMENTED` 状态码并优雅降级）。
 *
 * ## 错误与降级契约
 *
 * - 常规业务 RPC 在未连接时同步抛出异常，在底层 gRPC 调用失败或返回空响应时通过 {@link ../client-pool#formatGrpcError | formatGrpcError} 包装为标准 `Error` 并拒绝 Promise；
 * - {@link PluginRpcService.previewLink}、{@link PluginRpcService.listPlugins} 与 {@link PluginRpcService.listPluginBoardStatus} 针对旧版守护进程或未连接状态执行非破坏性优雅降级；
 * - 本入口本身不持有额外网络连接或定时器，底层通道清理统一由 {@link ../client-pool#GrpcClientPool.disconnectAll | GrpcClientPool.disconnectAll} 与 {@link ../stream-hub#RpcStreamHub.stopAll | RpcStreamHub.stopAll} 负责。
 *
 * @packageDocumentation
 */

export { BackgroundRpcService } from './background.service';
export { ConfigRpcService } from './config.service';
export {
  HubRpcService,
  type HubAccountSession,
  type HubNodeDirectoryEntry,
  type HubRelayTicket,
} from './hub.service';
export { NodeRpcService } from './node.service';
export { PluginRpcService } from './plugin.service';
export { ProjectRpcService } from './project.service';
export { SessionRpcService } from './session.service';
export { WorkspaceRpcService } from './workspace.service';
