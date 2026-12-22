/**
 * `[Shared]` 插件子系统领域契约、SDUI 视图 DTO 与协议归一化入口。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，仅包含纯类型声明与无副作用的数据归一化函数，
 * 不引入 Node、Electron 或 DOM 运行时依赖。对应设计与规范见 `spec/0005`、`design/0005`、
 * `design/0011` 与 `design/0012`。建议通过上层 `@shared/types/index`
 * 或 `@shared/index` 统一导入，或经由兼容路径 `src/shared/types/plugin` 引用。
 *
 * ## 核心能力分组
 *
 * - 插件元信息与信任治理：{@link PluginInfoDto}、{@link ListPluginsResult}、{@link SetPluginTrustInput}、{@link ReadPluginAssetResult}；
 * - 声明式 SDUI 视图与动作：{@link PluginViewDocumentDto}、{@link PluginViewNodeDto}、{@link PluginViewPatchDto}、{@link InvokePluginActionResult}、{@link PluginBoardStatusItemDto}；
 * - 协议归一化转换：{@link normalizePluginInfo}、{@link normalizePluginViewDocument}、{@link normalizePluginViewPatch}。
 *
 * @packageDocumentation
 */

export type {
  CompletePluginMentionInput,
  CompletePluginMentionResult,
  ExternalMcpServerPreviewDto,
  ExternalPluginCandidateDto,
  ExternalPluginEcosystemDto,
  ExternalPluginInspectionDto,
  ExternalPluginSourceKindDto,
  GetPluginSecretStatusInput,
  GetPluginSecretStatusResult,
  ImportCompatibilityItemDto,
  ImportCompatibilityStatusDto,
  ImportEnvRequirementDto,
  ImportedPluginOriginDto,
  InspectExternalPluginInput,
  InstallExternalPluginInput,
  InstallExternalPluginResult,
  InvokePluginSlashCommandInput,
  InvokePluginSlashCommandResult,
  ListPendingPluginApprovalsInput,
  ListPendingPluginApprovalsResult,
  ListPluginSlashCommandsInput,
  ListPluginSlashCommandsResult,
  ListPluginsInput,
  ListPluginsResult,
  PluginActionApprovalDto,
  PluginActionApprovalStateDto,
  PluginBundleComponentDto,
  PluginInfoDto,
  PluginLifecycleStateDto,
  PluginLinkRuleInfoDto,
  PluginMentionCandidateDto,
  PluginPermissionRiskTier,
  PluginRightSideInfoDto,
  PluginRuntimeKindDto,
  PluginSecretKeyStatusDto,
  PluginSemanticSurface,
  PluginSemanticTone,
  PluginSlashCommandDescriptorDto,
  PluginSourceKindDto,
  PluginToolInfoDto,
  ReadPluginAssetInput,
  ReadPluginAssetResult,
  ReadPluginBundleFileInput,
  ReadPluginBundleFileResult,
  ResolvePluginApprovalInput,
  ResolvePluginApprovalResult,
  ResolvePluginMentionInput,
  ResolvePluginMentionResult,
  ScanLocalExternalPluginsInput,
  ScanLocalExternalPluginsResult,
  SetPluginSecretsInput,
  SetPluginSecretsResult,
  SetPluginTrustInput,
  SuggestPluginCommitMessageInput,
  SuggestPluginCommitMessageResult,
  UninstallPluginInput,
  UninstallPluginResult,
  UpdateImportedPluginInput,
  UpdateImportedPluginResult,
} from './manifest';

export type {
  GetPluginViewInput,
  GetPluginViewResult,
  InvokePluginActionInput,
  InvokePluginActionResult,
  PluginBoardStatusItemDto,
  PluginViewDocumentDto,
  PluginViewNodeDto,
  PluginViewPatchDto,
} from './view';

export {
  classifyPluginPermissionRisk,
  describePluginPermission,
  normalizeExternalEcosystem,
  normalizeExternalPluginCandidate,
  normalizeExternalPluginInspection,
  normalizeExternalSourceKind,
  normalizeImportCompatibilityStatus,
  normalizeImportedPluginOrigin,
  normalizePluginActionApproval,
  normalizePluginActionApprovalState,
  normalizePluginBundleComponents,
  normalizePluginInfo,
  normalizePluginLifecycleState,
  normalizePluginMentionCandidate,
  normalizePluginRuntimeKind,
  normalizePluginSecretKeyStatus,
  normalizePluginSlashCommandDescriptor,
  normalizePluginSourceKind,
  normalizePluginSurface,
  normalizePluginTone,
  normalizePluginViewDocument,
  normalizePluginViewNode,
  normalizePluginViewPatch,
} from './normalizers';

export * from './market';
