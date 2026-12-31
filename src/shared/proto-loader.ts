/**
 * `[Shared]` `verdor.core.v1` gRPC 协议常量、加载选项与核心线缆类型导出入口。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，刻意将协议加载参数（{@link PROTO_LOADER_OPTIONS}）与
 * 元数据键（{@link VERDOR_METADATA_KEYS}）保持为纯字面量常量，禁止直接引入 `@grpc/*`
 * 或 `node:path` 运行时模块，以确保 `preload` 与 `renderer` 也能安全进行 `import type`
 * 或读取协议版本号；主进程动态加载 `.proto` 的运行时封装位于 `src/main/rpc/proto-loader.ts`。
 *
 * ## 核心导出分组
 *
 * - 协议常量：{@link VERDOR_PROTOCOL_VERSION}、{@link VERDOR_METADATA_KEYS}（含 `design/0080` `x-verdor-locale`）、{@link VERDOR_CORE_PROTO_FILES}、{@link PROTO_LOADER_OPTIONS}；
 * - gRPC 服务客户端接口：{@link NodeServiceClient}、{@link NoticeServiceClient}、{@link SessionServiceClient}、{@link BackgroundServiceClient}、{@link WorkspaceServiceClient}、{@link ConfigServiceClient}、{@link ProjectServiceClient}、{@link BrowserServiceClient}、{@link ComputerServiceClient}、{@link AutomationServiceClient}、{@link ArtifactServiceClient}；
 * - 核心线缆协议枚举与消息类型：{@link HandshakeRequest}、{@link SessionServerFrame__Output}、{@link BackgroundServerFrame__Output} 及 `design/0093` 内置工具强类型元数据（{@link ToolInvocationMeta} / {@link NativeToolUpdatedEvent}）等。
 *
 * @packageDocumentation
 */

// ==============================
// 协议版本与运行时加载常量
// ==============================

/**
 * 当前桌面客户端与 VerdorDaemon 握手协商的 `verdor.core.v1` 协议主版本号。
 */
export const VERDOR_PROTOCOL_VERSION = 1;

/**
 * gRPC 请求 Metadata 中携带鉴权与客户端身份标识的标准键名映射表。
 */
export const VERDOR_METADATA_KEYS = {
  /** Bearer 鉴权令牌请求头键名。 */
  authorization: 'authorization',
  /** 客户端类型标识请求头键名（主进程固定发送 `'desktop'`）。 */
  clientKind: 'x-verdor-client-kind',
  /** 客户端持久化唯一标识请求头键名（对应 `DesktopPreferences.clientId`）。 */
  clientId: 'x-verdor-client-id',
  /** 客户端当前生效界面语言标识请求头键名（BCP-47，如 `'zh-CN'` / `'en-US'`）。 */
  clientLocale: 'x-verdor-locale',
} as const;

/**
 * `verdor.core.v1` 核心 Proto 定义文件相对路径清单。
 *
 * @remarks
 * 本常量列出冻结的基础 8 个核心 `.proto` 文件；`verdor/core/v1/plugin.proto` 由主进程
 * `loadVerdorCorePackage` 在运行时按需附加，以维持旧版节点兼容性。
 */
export const VERDOR_CORE_PROTO_FILES = [
  'verdor/core/v1/common.proto',
  'verdor/core/v1/node.proto',
  'verdor/core/v1/notice.proto',
  'verdor/core/v1/session.proto',
  'verdor/core/v1/background.proto',
  'verdor/core/v1/workspace.proto',
  'verdor/core/v1/config.proto',
  'verdor/core/v1/project.proto',
] as const;

/**
 * 与 `pnpm run proto:gen`（`proto-loader-gen-types`）严格对齐的 `@grpc/proto-loader` 运行时参数。
 *
 * @remarks
 * 以纯对象字面量导出，确保 `src/shared/` 不产生任何 `@grpc/*` 运行时依赖；
 * 修改任意加载标志时必须同步调整 `package.json` 中的 `proto:gen` 脚本并重新生成 `src/shared/gen/`。
 */
export const PROTO_LOADER_OPTIONS = {
  /** 转换为小驼峰字段命名（`false` 表示启用 camelCase 转换，与生成类型一致）。 */
  keepCase: false,
  /** 将 64 位整数（`int64` / `uint64`）序列化为十进制字符串，避免 JS `Number` 精度丢失。 */
  longs: String,
  /** 将枚举值解析为 Proto 枚举字符串名称而非裸数字。 */
  enums: String,
  /** 自动填充 Proto3 缺失标量字段的默认值。 */
  defaults: true,
  /** 为 `oneof` 联合字段生成同名判别属性（如 `frame.event`）。 */
  oneofs: true,
} as const;

// ==============================
// 核心 gRPC Service 客户端类型重导出
// ==============================

export type { NodeServiceClient } from './gen/verdor/core/v1/NodeService';
export type { NoticeServiceClient } from './gen/verdor/core/v1/NoticeService';
export type { CallbackServiceClient } from './gen/verdor/core/v1/CallbackService';
export type { SessionServiceClient } from './gen/verdor/core/v1/SessionService';
export type { BackgroundServiceClient } from './gen/verdor/core/v1/BackgroundService';
export type { WorkspaceServiceClient } from './gen/verdor/core/v1/WorkspaceService';
export type { ConfigServiceClient } from './gen/verdor/core/v1/ConfigService';
export type { ProjectServiceClient } from './gen/verdor/core/v1/ProjectService';
export type { BrowserServiceClient } from './gen/verdor/core/v1/BrowserService';
export type { ComputerServiceClient } from './gen/verdor/core/v1/ComputerService';
export type { AutomationServiceClient } from './gen/verdor/core/v1/AutomationService';
export type { ArtifactServiceClient } from './gen/verdor/core/v1/ArtifactService';

// ==============================
// 核心领域线缆协议类型重导出
// ==============================

export type { HarnessKind } from './gen/verdor/core/v1/HarnessKind';
export type {
  HarnessIsolationMode as ProtoHarnessIsolationMode,
  HarnessIsolationMode__Output as ProtoHarnessIsolationMode__Output,
} from './gen/verdor/core/v1/HarnessIsolationMode';
export type { HarnessCapabilities, HarnessCapabilities__Output } from './gen/verdor/core/v1/HarnessCapabilities';
export type { HarnessInfo, HarnessInfo__Output } from './gen/verdor/core/v1/HarnessInfo';
export type { HarnessConfigSummary, HarnessConfigSummary__Output } from './gen/verdor/core/v1/HarnessConfigSummary';
export type { SkillInfo, SkillInfo__Output } from './gen/verdor/core/v1/SkillInfo';
export type { WorktreeMode } from './gen/verdor/core/v1/WorktreeMode';
export type { ApprovalDecisionKind } from './gen/verdor/core/v1/ApprovalDecisionKind';
export type { CommandAckStatus } from './gen/verdor/core/v1/CommandAckStatus';
export type { TurnStatus } from './gen/verdor/core/v1/TurnStatus';
export type { TaskScope } from './gen/verdor/core/v1/TaskScope';
export type { TaskStatus } from './gen/verdor/core/v1/TaskStatus';
export type { InstructionSource } from './gen/verdor/core/v1/InstructionSource';
export type { InstructionSnapshotMeta, InstructionSnapshotMeta__Output } from './gen/verdor/core/v1/InstructionSnapshotMeta';
export type {
  SessionConfigChoice,
  SessionConfigChoice__Output,
} from './gen/verdor/core/v1/SessionConfigChoice';
export type {
  SessionConfigOption,
  SessionConfigOption__Output,
} from './gen/verdor/core/v1/SessionConfigOption';
export type {
  ConfigOptionsUpdatedEvent,
  ConfigOptionsUpdatedEvent__Output,
} from './gen/verdor/core/v1/ConfigOptionsUpdatedEvent';
export type {
  SetSessionConfigOptionCommand,
  SetSessionConfigOptionCommand__Output,
} from './gen/verdor/core/v1/SetSessionConfigOptionCommand';
export type { UsageMetrics, UsageMetrics__Output } from './gen/verdor/core/v1/UsageMetrics';
export type { ContextCategory, ContextCategory__Output } from './gen/verdor/core/v1/ContextCategory';
export type {
  ContextBreakdownMode,
  ContextBreakdownMode__Output,
} from './gen/verdor/core/v1/ContextBreakdownMode';
export type {
  ToolSchemaLoadMode,
  ToolSchemaLoadMode__Output,
} from './gen/verdor/core/v1/ToolSchemaLoadMode';
export type {
  ContextBreakdownSubItem,
  ContextBreakdownSubItem__Output,
} from './gen/verdor/core/v1/ContextBreakdownSubItem';
export type {
  ContextCategoryBreakdown,
  ContextCategoryBreakdown__Output,
} from './gen/verdor/core/v1/ContextCategoryBreakdown';
export type {
  ContextCompositionBreakdown,
  ContextCompositionBreakdown__Output,
} from './gen/verdor/core/v1/ContextCompositionBreakdown';
export type {
  ContextWindowMetrics,
  ContextWindowMetrics__Output,
} from './gen/verdor/core/v1/ContextWindowMetrics';

export type { HandshakeRequest, HandshakeRequest__Output } from './gen/verdor/core/v1/HandshakeRequest';
export type { HandshakeResponse, HandshakeResponse__Output } from './gen/verdor/core/v1/HandshakeResponse';
export type { NoticeFrame, NoticeFrame__Output } from './gen/verdor/core/v1/NoticeFrame';
export type { CallbackTopic, CallbackTopic__Output } from './gen/verdor/core/v1/CallbackTopic';
export type {
  SubscribeCallbacksRequest,
  SubscribeCallbacksRequest__Output,
} from './gen/verdor/core/v1/SubscribeCallbacksRequest';
export type { CallbackFrame, CallbackFrame__Output } from './gen/verdor/core/v1/CallbackFrame';
export type {
  CallbackHeartbeat,
  CallbackHeartbeat__Output,
} from './gen/verdor/core/v1/CallbackHeartbeat';
export type {
  ToolEditProgressCallback,
  ToolEditProgressCallback__Output,
} from './gen/verdor/core/v1/ToolEditProgressCallback';
export type {
  WorkspaceDiffFileUpdate,
  WorkspaceDiffFileUpdate__Output,
} from './gen/verdor/core/v1/WorkspaceDiffFileUpdate';
export type {
  WorkspaceDiffChangedCallback,
  WorkspaceDiffChangedCallback__Output,
} from './gen/verdor/core/v1/WorkspaceDiffChangedCallback';
export type { PluginToolStepStatus } from './gen/verdor/core/v1/PluginToolStepStatus';
export type {
  PluginToolProgressStep,
  PluginToolProgressStep__Output,
} from './gen/verdor/core/v1/PluginToolProgressStep';
export type {
  PluginToolProgressCallback,
  PluginToolProgressCallback__Output,
} from './gen/verdor/core/v1/PluginToolProgressCallback';
export type {
  ApprovalPendingNotice,
  ApprovalPendingNotice__Output,
} from './gen/verdor/core/v1/ApprovalPendingNotice';
export type {
  SubSessionChangedNotice,
  SubSessionChangedNotice__Output,
} from './gen/verdor/core/v1/SubSessionChangedNotice';
export type {
  AutomationChangedNotice,
  AutomationChangedNotice__Output,
} from './gen/verdor/core/v1/AutomationChangedNotice';
export type {
  ArtifactChangedNotice,
  ArtifactChangedNotice__Output,
} from './gen/verdor/core/v1/ArtifactChangedNotice';
export type {
  SessionEditDiffSummary,
  SessionEditDiffSummary__Output,
} from './gen/verdor/core/v1/SessionEditDiffSummary';
export type { SessionSummary, SessionSummary__Output } from './gen/verdor/core/v1/SessionSummary';
export type { StoredMessage, StoredMessage__Output } from './gen/verdor/core/v1/StoredMessage';
export type { ContentBlock, ContentBlock__Output } from './gen/verdor/core/v1/ContentBlock';
export type { PendingApproval, PendingApproval__Output } from './gen/verdor/core/v1/PendingApproval';
export type { SessionServerFrame, SessionServerFrame__Output } from './gen/verdor/core/v1/SessionServerFrame';
export type {
  QuickShellSource,
  QuickShellSource__Output,
} from './gen/verdor/core/v1/QuickShellSource';
export type {
  QuickShellContinuationState,
  QuickShellContinuationState__Output,
} from './gen/verdor/core/v1/QuickShellContinuationState';
export type {
  QuickShellContentBlock,
  QuickShellContentBlock__Output,
} from './gen/verdor/core/v1/QuickShellContentBlock';
export type {
  QuickShellUpdatedEvent,
  QuickShellUpdatedEvent__Output,
} from './gen/verdor/core/v1/QuickShellUpdatedEvent';
export type {
  RunQuickShellCommand,
  RunQuickShellCommand__Output,
} from './gen/verdor/core/v1/RunQuickShellCommand';
export type {
  ContinueQuickShellCommand,
  ContinueQuickShellCommand__Output,
} from './gen/verdor/core/v1/ContinueQuickShellCommand';
export type {
  RunQuickShellRequest,
  RunQuickShellRequest__Output,
} from './gen/verdor/core/v1/RunQuickShellRequest';
export type {
  RunQuickShellResponse,
  RunQuickShellResponse__Output,
} from './gen/verdor/core/v1/RunQuickShellResponse';
export type {
  GetQuickShellTranscriptRequest,
  GetQuickShellTranscriptRequest__Output,
} from './gen/verdor/core/v1/GetQuickShellTranscriptRequest';
export type {
  GetQuickShellTranscriptResponse,
  GetQuickShellTranscriptResponse__Output,
} from './gen/verdor/core/v1/GetQuickShellTranscriptResponse';
export type {
  QuickShellReadToolDetail,
  QuickShellReadToolDetail__Output,
} from './gen/verdor/core/v1/QuickShellReadToolDetail';
export type { ToolInvocationMeta, ToolInvocationMeta__Output } from './gen/verdor/core/v1/ToolInvocationMeta';
export type { NativeToolUpdatedEvent, NativeToolUpdatedEvent__Output } from './gen/verdor/core/v1/NativeToolUpdatedEvent';
export type { ToolOrigin } from './gen/verdor/core/v1/ToolOrigin';
export type { NativeToolDomain } from './gen/verdor/core/v1/NativeToolDomain';
export type { NativeToolPhase } from './gen/verdor/core/v1/NativeToolPhase';
export type { BrowserToolAction } from './gen/verdor/core/v1/BrowserToolAction';
export type { BrowserToolDetail, BrowserToolDetail__Output } from './gen/verdor/core/v1/BrowserToolDetail';
export type { ArtifactToolAction } from './gen/verdor/core/v1/ArtifactToolAction';
export type { ArtifactToolDetail, ArtifactToolDetail__Output } from './gen/verdor/core/v1/ArtifactToolDetail';
export type { CommentToolAction } from './gen/verdor/core/v1/CommentToolAction';
export type { CommentToolDetail, CommentToolDetail__Output } from './gen/verdor/core/v1/CommentToolDetail';
export type { ComputerToolAction } from './gen/verdor/core/v1/ComputerToolAction';
export type { ComputerToolDetail, ComputerToolDetail__Output } from './gen/verdor/core/v1/ComputerToolDetail';
export type { SubsessionToolDetail, SubsessionToolDetail__Output } from './gen/verdor/core/v1/SubsessionToolDetail';
export type { WorkspaceMountToolDetail, WorkspaceMountToolDetail__Output } from './gen/verdor/core/v1/WorkspaceMountToolDetail';
export type { AutomationToolDetail, AutomationToolDetail__Output } from './gen/verdor/core/v1/AutomationToolDetail';
export type { SkillToolDetail, SkillToolDetail__Output } from './gen/verdor/core/v1/SkillToolDetail';
export type { SessionMetaToolDetail, SessionMetaToolDetail__Output } from './gen/verdor/core/v1/SessionMetaToolDetail';
export type { PluginToolActionKind } from './gen/verdor/core/v1/PluginToolActionKind';
export type { PluginToolBadge, PluginToolBadge__Output } from './gen/verdor/core/v1/PluginToolBadge';
export type { PluginToolField, PluginToolField__Output } from './gen/verdor/core/v1/PluginToolField';
export type { PluginToolAction, PluginToolAction__Output } from './gen/verdor/core/v1/PluginToolAction';
export type { PluginToolDetail, PluginToolDetail__Output } from './gen/verdor/core/v1/PluginToolDetail';
export type { SendSessionCommandRequest, SendSessionCommandRequest__Output } from './gen/verdor/core/v1/SendSessionCommandRequest';
export type { SendSessionCommandResponse, SendSessionCommandResponse__Output } from './gen/verdor/core/v1/SendSessionCommandResponse';
export type { BackgroundTaskSummary, BackgroundTaskSummary__Output } from './gen/verdor/core/v1/BackgroundTaskSummary';
export type { BackgroundServerFrame, BackgroundServerFrame__Output } from './gen/verdor/core/v1/BackgroundServerFrame';
export type { ControlBackgroundRequest, ControlBackgroundRequest__Output } from './gen/verdor/core/v1/ControlBackgroundRequest';
export type { GetConfigSummaryResponse, GetConfigSummaryResponse__Output } from './gen/verdor/core/v1/GetConfigSummaryResponse';
export type { GetIdentityResponse, GetIdentityResponse__Output } from './gen/verdor/core/v1/GetIdentityResponse';
export type { GetDiagnosticsResponse, GetDiagnosticsResponse__Output } from './gen/verdor/core/v1/GetDiagnosticsResponse';
export type {
  ExportDiagnosticLogsRequest,
  ExportDiagnosticLogsRequest__Output,
} from './gen/verdor/core/v1/ExportDiagnosticLogsRequest';
export type {
  DiagnosticLogFile,
  DiagnosticLogFile__Output,
} from './gen/verdor/core/v1/DiagnosticLogFile';
export type {
  ExportDiagnosticLogsResponse,
  ExportDiagnosticLogsResponse__Output,
} from './gen/verdor/core/v1/ExportDiagnosticLogsResponse';
