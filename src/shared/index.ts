/**
 * `[Shared]` VerdorDesktop 跨进程共享契约、领域模型、归一化工具与协议常量的唯一公共总入口。
 *
 * @remarks
 * 本目录运行于 `[Shared]` 共享层，严格保持纯 TypeScript 类型与无宿主副作用的纯函数/纯常量，
 * 严禁引入 Node 原生模块（`node:fs` / `node:child_process`）、Electron 运行时（`ipcMain` /
 * `ipcRenderer` / `BrowserWindow`）、DOM 全局对象或 `@grpc/*` 运行时实现，以确保 `main`、
 * `preload` 与 `renderer` 均可安全引用并消除跨进程耦合。
 * 对应设计与规范见 `design/0001`、`design/0024`、`spec/0002` 与 `spec/0004`。
 *
 * ## 核心能力分组
 *
 * - 跨进程契约与通道（`./contracts/index`）：{@link IPC_INVOKE}、{@link IPC_EVENTS}、{@link VerdorDesktopApi}、{@link PluginPreviewBridge}、{@link VerdorClient}；
 * - 全领域 DTO 与归一化工具（`./types/index`）：{@link ConnectionConfig}、{@link ConnectionState}、{@link CreateSessionInput}、{@link DesktopPreferences}、{@link LinkCardData}、{@link PluginInfoDto}、{@link normalizeProtoLinkCard}、{@link normalizePluginInfo}；
 * - 字体名安全清洗与引号转义（`./font-sanitize`）：{@link sanitizeCustomFontFamily} 与相关字体白名单校验（`design/0024`）；
 * - 协议加载常量与核心服务类型（`./proto-loader`）：{@link VERDOR_PROTOCOL_VERSION}、{@link VERDOR_METADATA_KEYS}、{@link PROTO_LOADER_OPTIONS}、{@link SessionServiceClient}。
 *
 * ## 兼容性边界
 *
 * 既有的遗留兼容入口 `src/shared/ipc-channels.ts`、`src/shared/proto-types.ts` 与
 * `src/shared/types.ts` 保留原位重导出并已标注 `@deprecated`；严禁上层业务直接穿透引用
 * `src/shared/gen/` 下由 `proto:gen` 自动生成的内部文件。
 *
 * @packageDocumentation
 */

export * from './contracts/index';
export * from './types/index';
export * from './font-sanitize';

export {
  PROTO_LOADER_OPTIONS,
  VERDOR_CORE_PROTO_FILES,
  VERDOR_METADATA_KEYS,
  VERDOR_PROTOCOL_VERSION,
} from './proto-loader';

export type {
  ApprovalPendingNotice,
  ApprovalPendingNotice__Output,
  BackgroundServerFrame,
  BackgroundServerFrame__Output,
  BackgroundServiceClient,
  BackgroundTaskSummary,
  CommandAckStatus,
  ConfigOptionsUpdatedEvent,
  ConfigOptionsUpdatedEvent__Output,
  ConfigServiceClient,
  ContentBlock,
  ContentBlock__Output,
  ControlBackgroundRequest,
  ControlBackgroundRequest__Output,
  GetConfigSummaryResponse,
  GetDiagnosticsResponse,
  GetIdentityResponse,
  HandshakeRequest,
  HandshakeRequest__Output,
  HandshakeResponse,
  HarnessCapabilities,
  HarnessCapabilities__Output,
  HarnessConfigSummary,
  HarnessConfigSummary__Output,
  HarnessInfo,
  ProtoHarnessIsolationMode,
  ProtoHarnessIsolationMode__Output,
  InstructionSnapshotMeta,
  InstructionSnapshotMeta__Output,
  InstructionSource,
  NodeServiceClient,
  NoticeFrame,
  NoticeServiceClient,
  PendingApproval,
  ProjectServiceClient,
  SendSessionCommandRequest__Output,
  SendSessionCommandResponse,
  SessionConfigChoice,
  SessionConfigChoice__Output,
  SessionConfigOption,
  SessionConfigOption__Output,
  SessionEditDiffSummary,
  SessionEditDiffSummary__Output,
  SessionServerFrame,
  SessionServiceClient,
  SessionSummary,
  SetSessionConfigOptionCommand,
  SetSessionConfigOptionCommand__Output,
  StoredMessage,
  SubSessionChangedNotice,
  SubSessionChangedNotice__Output,
  TaskStatus,
  TurnStatus,
  UsageMetrics,
  UsageMetrics__Output,
  WorkspaceServiceClient,
} from './proto-loader';
