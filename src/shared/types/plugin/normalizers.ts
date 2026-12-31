/**
 * `[Shared]` 插件线缆协议枚举与动态对象的防御性归一化转换函数。
 *
 * @remarks
 * 同时用于主进程 `PluginRpcService`（gRPC）与纯 Web 适配器 `WebConnectAdapter`
 * （Connect-Web JSON），将外部不确定或缺失字段安全收敛为严格类型的内部 DTO。
 */

import { resolveLocale, type SupportedLocale } from '../../i18n/index';
import type {
  ExternalMcpServerPreviewDto,
  ExternalPluginCandidateDto,
  ExternalPluginEcosystemDto,
  ExternalPluginInspectionDto,
  ExternalPluginSourceKindDto,
  EvaluatePluginActivationsResult,
  ImportCompatibilityItemDto,
  ImportCompatibilityStatusDto,
  ImportEnvRequirementDto,
  ImportedPluginOriginDto,
  PluginActionApprovalDto,
  PluginActionApprovalStateDto,
  PluginActivationClauseDto,
  PluginActivationContextKindDto,
  PluginActivationResultDto,
  PluginBundleComponentDto,
  PluginChromeModeDto,
  PluginEnabledModeDto,
  PluginEnabledOverrideOpDto,
  PluginInactiveActionDto,
  PluginInfoDto,
  PluginLifecycleStateDto,
  PluginMentionCandidateDto,
  PluginPermissionRiskTier,
  PluginRegisteredViewDto,
  PluginReleaseStageDto,
  PluginRightSideInfoDto,
  PluginRuntimeKindDto,
  PluginSecretKeyStatusDto,
  PluginSemanticSurface,
  PluginSemanticTone,
  PluginSlashCommandDescriptorDto,
  PluginSourceKindDto,
  PluginSurfaceActivationDto,
} from './manifest';
import { normalizeMarketPluginOrigin } from './market';
import type {
  ListPluginBoardStatusInput,
  PluginBoardStatusItemDto,
  PluginBoardStatusLifecycleDto,
  PluginBoardStatusTrackSourceDto,
  PluginUiEffectNoticeDto,
  PluginUiNavigateTargetDto,
  PluginViewDocumentDto,
  PluginViewNodeDto,
  PluginViewPatchDto,
  QueryPluginDataResult,
  TrackPluginBoardStatusResult,
  UntrackPluginBoardStatusResult,
} from './view';
import type {
  PluginOpenWindowInstanceDto,
  PluginWindowBlueprintDto,
  PluginWindowChromeModeDto,
  PluginWindowClickThroughModeDto,
  PluginWindowCommandEvent,
  PluginWindowPlatformDto,
  PluginWindowPlatformModeDto,
  PluginWindowPopoverDto,
  PluginWindowPresetDto,
  PluginWindowSummaryDto,
  PluginWindowSummaryToneDto,
} from './window';

// ==============================
// 导出枚举与语义令牌归一化函数
// ==============================

/**
 * 将插件响应中的语义色调字段归一化为合法 {@link PluginSemanticTone}。
 *
 * @param raw - 原始色调值（支持大小写混合与前后空白）
 * @returns 归一化后的标准色调令牌；未识别时默认回退为 `'default'`
 */
export function normalizePluginTone(raw: unknown): PluginSemanticTone {
  const s = asStr(raw).trim().toLowerCase();
  if (s === 'primary' || s === 'muted' || s === 'destructive' || s === 'amber' || s === 'done') {
    return s;
  }
  return 'default';
}

/**
 * 将插件 SDUI 节点背景层级字段归一化为合法 {@link PluginSemanticSurface}。
 *
 * @param raw - 原始表面层级字符串
 * @returns 归一化后的标准表面令牌；未识别时默认回退为 `'base'`
 */
export function normalizePluginSurface(raw: unknown): PluginSemanticSurface {
  const s = asStr(raw).trim().toLowerCase();
  if (s === 'card' || s === 'elevated') {
    return s;
  }
  return 'base';
}

/**
 * 将插件右侧栏或视图文档声明的 `chromeMode` 归一化为 {@link PluginChromeModeDto}。
 *
 * @param raw - 原始边距模式字符串
 * @returns `'edge'` 或默认 `'default'`
 */
export function normalizePluginChromeMode(raw: unknown): PluginChromeModeDto {
  return asStr(raw).trim().toLowerCase() === 'edge' ? 'edge' : 'default';
}

/**
 * 将单条预注册视图蓝图对象安全归一化为 {@link PluginRegisteredViewDto}。
 *
 * @param raw - 原始蓝图视图对象
 * @returns 字段完整的只读 {@link PluginRegisteredViewDto}
 */
export function normalizePluginRegisteredView(raw: unknown): PluginRegisteredViewDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawSlot = asStr(r.slot).trim().toLowerCase();
  return {
    viewId: asStr(r.viewId ?? r.view_id).trim(),
    slot: rawSlot === 'sheet' ? 'sheet' : 'compact',
    title: asStr(r.title),
    skeletonKind: asStr(r.skeletonKind ?? r.skeleton_kind).trim(),
    staleAfterMs: Math.max(0, Math.trunc(asNum(r.staleAfterMs ?? r.stale_after_ms))),
    optimisticTitleTemplate: asStr(
      r.optimisticTitleTemplate ?? r.optimistic_title_template,
    ),
    optimisticSubtitleTemplate: asStr(
      r.optimisticSubtitleTemplate ?? r.optimistic_subtitle_template,
    ),
  };
}

/**
 * 将 Proto 插件运行时枚举（完整前缀名、短名或数字枚举值）归一化为 {@link PluginRuntimeKindDto}。
 *
 * @param raw - 来自 gRPC 或 JSON 的运行时枚举值
 * @returns 归一化后的运行时标识；未知值回退为 `'unspecified'`
 */
export function normalizePluginRuntimeKind(raw: unknown): PluginRuntimeKindDto {
  const s = asStr(raw).toUpperCase();
  if (s === 'PLUGIN_RUNTIME_KIND_GRPC' || s === 'GRPC' || raw === 1) return 'grpc';
  if (s === 'PLUGIN_RUNTIME_KIND_WASM' || s === 'WASM' || raw === 2) return 'wasm';
  if (s === 'PLUGIN_RUNTIME_KIND_MCP' || s === 'MCP' || raw === 3) return 'mcp';
  if (s === 'PLUGIN_RUNTIME_KIND_ASSETS' || s === 'ASSETS' || raw === 4) return 'assets';
  if (s === 'PLUGIN_RUNTIME_KIND_BUILTIN' || s === 'BUILTIN' || raw === 5) return 'builtin';
  return 'unspecified';
}

/** 归一化外部插件生态枚举（Claude Code / Codex / Manifestless，`design/0028`）。 */
export function normalizeExternalEcosystem(raw: unknown): ExternalPluginEcosystemDto {
  const s = asStr(raw).toUpperCase();
  if (s === 'EXTERNAL_PLUGIN_ECOSYSTEM_CLAUDE_CODE' || s === 'CLAUDE_CODE' || raw === 1) {
    return 'claude_code';
  }
  if (s === 'EXTERNAL_PLUGIN_ECOSYSTEM_CODEX' || s === 'CODEX' || raw === 2) return 'codex';
  if (s === 'EXTERNAL_PLUGIN_ECOSYSTEM_MANIFESTLESS' || s === 'MANIFESTLESS' || raw === 3) {
    return 'manifestless';
  }
  return 'unspecified';
}

/** 归一化外部插件导入来源类型枚举（本地路径 / Git / 市场 URL / 本机缓存，`design/0028`）。 */
export function normalizeExternalSourceKind(raw: unknown): ExternalPluginSourceKindDto {
  const s = asStr(raw).toUpperCase();
  if (s === 'EXTERNAL_PLUGIN_SOURCE_KIND_LOCAL_PATH' || s === 'LOCAL_PATH' || raw === 1) {
    return 'local_path';
  }
  if (s === 'EXTERNAL_PLUGIN_SOURCE_KIND_GIT_REPO' || s === 'GIT_REPO' || raw === 2) {
    return 'git_repo';
  }
  if (s === 'EXTERNAL_PLUGIN_SOURCE_KIND_MARKETPLACE_URL' || s === 'MARKETPLACE_URL' || raw === 3) {
    return 'marketplace_url';
  }
  if (s === 'EXTERNAL_PLUGIN_SOURCE_KIND_CLAUDE_CACHE' || s === 'CLAUDE_CACHE' || raw === 4) {
    return 'claude_cache';
  }
  if (s === 'EXTERNAL_PLUGIN_SOURCE_KIND_CODEX_CACHE' || s === 'CODEX_CACHE' || raw === 5) {
    return 'codex_cache';
  }
  return 'unspecified';
}

/** 归一化外部插件兼容评估状态枚举（支持 / 降级 / 保留 / 跳过，`design/0028`）。 */
export function normalizeImportCompatibilityStatus(raw: unknown): ImportCompatibilityStatusDto {
  const s = asStr(raw).toUpperCase();
  if (s === 'IMPORT_COMPATIBILITY_STATUS_SUPPORTED' || s === 'SUPPORTED' || raw === 1) {
    return 'supported';
  }
  if (s === 'IMPORT_COMPATIBILITY_STATUS_DEGRADED' || s === 'DEGRADED' || raw === 2) {
    return 'degraded';
  }
  if (s === 'IMPORT_COMPATIBILITY_STATUS_PRESERVED' || s === 'PRESERVED' || raw === 3) {
    return 'preserved';
  }
  if (s === 'IMPORT_COMPATIBILITY_STATUS_SKIPPED' || s === 'SKIPPED' || raw === 4) {
    return 'skipped';
  }
  return 'unspecified';
}

/**
 * 将 Proto 插件来源枚举归一化为 {@link PluginSourceKindDto}。
 *
 * @param raw - 来自 gRPC 或 JSON 的插件来源枚举值
 * @returns 归一化后的插件来源类型；未知值回退为 `'unspecified'`
 */
export function normalizePluginSourceKind(raw: unknown): PluginSourceKindDto {
  const s = asStr(raw).toUpperCase();
  if (s === 'PLUGIN_SOURCE_KIND_GLOBAL' || s === 'GLOBAL' || raw === 1) return 'global';
  if (s === 'PLUGIN_SOURCE_KIND_WORKSPACE' || s === 'WORKSPACE' || raw === 2) return 'workspace';
  if (s === 'PLUGIN_SOURCE_KIND_BUILTIN' || s === 'BUILTIN' || raw === 3) return 'builtin';
  return 'unspecified';
}

/**
 * 将 Proto 插件生命周期状态枚举归一化为 {@link PluginLifecycleStateDto}。
 *
 * @param raw - 来自 gRPC 或 JSON 的插件状态枚举值
 * @returns 归一化后的生命周期状态；未知值回退为 `'unspecified'`
 */
export function normalizePluginLifecycleState(raw: unknown): PluginLifecycleStateDto {
  const s = asStr(raw).toUpperCase();
  if (s === 'PLUGIN_LIFECYCLE_STATE_READY' || s === 'READY' || raw === 1) return 'ready';
  if (s === 'PLUGIN_LIFECYCLE_STATE_STOPPED' || s === 'STOPPED' || raw === 2) return 'stopped';
  if (s === 'PLUGIN_LIFECYCLE_STATE_UNTRUSTED' || s === 'UNTRUSTED' || raw === 3) return 'untrusted';
  if (s === 'PLUGIN_LIFECYCLE_STATE_DISABLED' || s === 'DISABLED' || raw === 4) return 'disabled';
  if (s === 'PLUGIN_LIFECYCLE_STATE_ERROR' || s === 'ERROR' || raw === 5) return 'error';
  return 'unspecified';
}

/**
 * 将内置插件发布阶段字符串安全归一化为 {@link PluginReleaseStageDto}（`design/0088`）。
 *
 * @param raw - 原始发布阶段字符串
 * @returns `'beta'` 或 `'stable'`；为空或未识别时返回 `undefined`（兼容旧版服务端与非内置插件）
 */
export function normalizePluginReleaseStage(raw: unknown): PluginReleaseStageDto | undefined {
  const s = asStr(raw).trim().toLowerCase();
  if (s === 'beta') return 'beta';
  if (s === 'stable') return 'stable';
  return undefined;
}

/**
 * 将 Proto `PluginEnabledMode` 枚举值归一化为 {@link PluginEnabledModeDto}（`design/0088`）。
 *
 * @param raw - 来自 gRPC 或 Connect JSON 的枚举值
 * @returns `'default'` 或 `'explicit'`；`UNSPECIFIED` 或缺失时返回 `undefined`
 */
export function normalizePluginEnabledMode(raw: unknown): PluginEnabledModeDto | undefined {
  const s = asStr(raw).trim().toUpperCase();
  if (s === 'PLUGIN_ENABLED_MODE_DEFAULT' || s === 'DEFAULT' || raw === 1) return 'default';
  if (s === 'PLUGIN_ENABLED_MODE_EXPLICIT' || s === 'EXPLICIT' || raw === 2) return 'explicit';
  return undefined;
}

/**
 * 将 {@link PluginEnabledOverrideOpDto} 转换为完整 Proto 枚举名，供 Electron gRPC 与 Web Connect JSON 共用（`design/0088`）。
 *
 * @remarks
 * 当入参未传或为 `'unspecified'` 时返回 `undefined`，调用方应省略该字段以保持对旧版 Daemon 零额外字段兼容。
 */
export function toProtoPluginEnabledOverrideOp(
  op: PluginEnabledOverrideOpDto | undefined,
):
  | 'PLUGIN_ENABLED_OVERRIDE_OP_SET_EXPLICIT'
  | 'PLUGIN_ENABLED_OVERRIDE_OP_PRESERVE'
  | 'PLUGIN_ENABLED_OVERRIDE_OP_FOLLOW_DEFAULT'
  | undefined {
  switch (op) {
    case 'set_explicit':
      return 'PLUGIN_ENABLED_OVERRIDE_OP_SET_EXPLICIT';
    case 'preserve':
      return 'PLUGIN_ENABLED_OVERRIDE_OP_PRESERVE';
    case 'follow_default':
      return 'PLUGIN_ENABLED_OVERRIDE_OP_FOLLOW_DEFAULT';
    default:
      return undefined;
  }
}

// ==============================
// 导出结构对象归一化函数
// ==============================

/**
 * 将原始未知对象安全归一化为 {@link PluginInfoDto}。
 *
 * @remarks
 * 当输入为空或非对象时回退为带默认字段（如 `version: '0.1.0'`、空数组列表）的安全空对象；
 * 若存在 `rightSide` 扩展信息，自动补全默认值（`uiMode` 回退 `'declarative'`、`entry` 回退
 * `'./ui/index.html'`、`sheetPolicy` 回退 `'locked-compact'`、`defaultWidthRatio` 回退 `0.75`）。
 *
 * @param raw - 来自 RPC 响应的原始插件元信息对象
 * @returns 字段完整的只读 {@link PluginInfoDto}
 */
export function normalizePluginInfo(raw: unknown): PluginInfoDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rsRaw =
    (r.rightSide ?? r.right_side) && typeof (r.rightSide ?? r.right_side) === 'object'
      ? ((r.rightSide ?? r.right_side) as Record<string, unknown>)
      : null;

  let rightSide: PluginRightSideInfoDto | undefined;
  if (rsRaw) {
    const rawPolicy = asStr(rsRaw.sheetPolicy ?? rsRaw.sheet_policy);
    const sheetPolicy =
      rawPolicy === 'sheet-on-select' || rawPolicy === 'sheet-on-open'
        ? rawPolicy
        : 'locked-compact';
    const rawViews = rsRaw.registeredViews ?? rsRaw.registered_views;
    const rawActivation = rsRaw.activation;
    const activation =
      rawActivation && typeof rawActivation === 'object'
        ? normalizePluginSurfaceActivation(rawActivation)
        : undefined;
    rightSide = {
      register: Boolean(rsRaw.register),
      title: asStr(rsRaw.title) || asStr(r.displayName ?? r.display_name) || asStr(r.pluginId ?? r.plugin_id),
      icon: asStr(rsRaw.icon),
      uiMode: asStr(rsRaw.uiMode ?? rsRaw.ui_mode) === 'html' ? 'html' : 'declarative',
      entry: asStr(rsRaw.entry) || './ui/index.html',
      sheetEnabled: Boolean(rsRaw.sheetEnabled ?? rsRaw.sheet_enabled),
      sheetPolicy,
      defaultWidthRatio: asNum(rsRaw.defaultWidthRatio ?? rsRaw.default_width_ratio) || 0.75,
      mobileFallback: asStr(rsRaw.mobileFallback ?? rsRaw.mobile_fallback),
      tuiFallback: asStr(rsRaw.tuiFallback ?? rsRaw.tui_fallback),
      chromeMode: normalizePluginChromeMode(rsRaw.chromeMode ?? rsRaw.chrome_mode),
      keepAlive: Boolean(rsRaw.keepAlive ?? rsRaw.keep_alive),
      registeredViews: Array.isArray(rawViews)
        ? rawViews.map(normalizePluginRegisteredView).filter((v) => Boolean(v.viewId))
        : [],
      ...(activation ? { activation } : {}),
    };
  }

  const abilitiesProvides = Array.isArray(r.abilitiesProvides ?? r.abilities_provides)
    ? ((r.abilitiesProvides ?? r.abilities_provides) as unknown[]).map(asStr).filter(Boolean)
    : [];
  const abilitiesUses = Array.isArray(r.abilitiesUses ?? r.abilities_uses)
    ? ((r.abilitiesUses ?? r.abilities_uses) as unknown[]).map(asStr).filter(Boolean)
    : [];
  const supportsBoardTracking =
    Boolean(r.supportsBoardTracking ?? r.supports_board_tracking) ||
    abilitiesProvides.includes('board.status@v1');

  const source = normalizePluginSourceKind(r.source);
  const releaseStage = normalizePluginReleaseStage(r.releaseStage ?? r.release_stage);
  const enabledMode = normalizePluginEnabledMode(r.enabledMode ?? r.enabled_mode);
  const rawDefaultEnabled = r.defaultEnabled ?? r.default_enabled;
  const rawWindows = r.windows;
  const windows = Array.isArray(rawWindows)
    ? rawWindows
        .map(normalizePluginWindowBlueprint)
        .filter((w): w is PluginWindowBlueprintDto => w !== null)
    : undefined;

  return {
    pluginId: asStr(r.pluginId ?? r.plugin_id),
    displayName: asStr(r.displayName ?? r.display_name) || asStr(r.pluginId ?? r.plugin_id),
    version: asStr(r.version) || '0.1.0',
    description: asStr(r.description),
    source,
    workspaceRoot: asStr(r.workspaceRoot ?? r.workspace_root),
    runtimeKind: normalizePluginRuntimeKind(r.runtimeKind ?? r.runtime_kind),
    state: normalizePluginLifecycleState(r.state),
    trusted: Boolean(r.trusted),
    enabled: Boolean(r.enabled),
    manifestHash: asStr(r.manifestHash ?? r.manifest_hash),
    lastError: asStr(r.lastError ?? r.last_error),
    abilitiesProvides,
    abilitiesUses,
    permissions: Array.isArray(r.permissions) ? r.permissions.map(asStr).filter(Boolean) : [],
    grantedPermissions: Array.isArray(r.grantedPermissions ?? r.granted_permissions)
      ? ((r.grantedPermissions ?? r.granted_permissions) as unknown[]).map(asStr).filter(Boolean)
      : [],
    grantRevision: asNum(r.grantRevision ?? r.grant_revision),
    pendingSensitivePermissions: Array.isArray(
      r.pendingSensitivePermissions ?? r.pending_sensitive_permissions,
    )
      ? ((r.pendingSensitivePermissions ?? r.pending_sensitive_permissions) as unknown[])
          .map(asStr)
          .filter(Boolean)
      : [],
    requiresPermissionReview: Boolean(r.requiresPermissionReview ?? r.requires_permission_review),
    slashCommands: Array.isArray(r.slashCommands ?? r.slash_commands)
      ? ((r.slashCommands ?? r.slash_commands) as unknown[]).map(asStr).filter(Boolean)
      : [],
    supportsMention: Boolean(r.supportsMention ?? r.supports_mention),
    supportsCommitMessage: Boolean(r.supportsCommitMessage ?? r.supports_commit_message),
    supportsBoardTracking,
    ...(rightSide ? { rightSide } : {}),
    tools: Array.isArray(r.tools)
      ? r.tools.map((t) => {
          const item = (t && typeof t === 'object' ? t : {}) as Record<string, unknown>;
          return {
            name: asStr(item.name),
            qualifiedName: asStr(item.qualifiedName ?? item.qualified_name),
            description: asStr(item.description),
            requiresApproval: Boolean(item.requiresApproval ?? item.requires_approval),
            inputSchemaJson: asStr(item.inputSchemaJson ?? item.input_schema_json),
          };
        })
      : [],
    links: Array.isArray(r.links)
      ? r.links.map((l) => {
          const item = (l && typeof l === 'object' ? l : {}) as Record<string, unknown>;
          return {
            id: asStr(item.id),
            patterns: Array.isArray(item.patterns) ? item.patterns.map(asStr).filter(Boolean) : [],
            icon: asStr(item.icon),
            openViewIdTemplate: asStr(
              item.openViewIdTemplate ?? item.open_view_id_template,
            ),
            openSheet: Boolean(item.openSheet ?? item.open_sheet),
          };
        })
      : [],
    ...(asStr(r.iconAssetPath ?? r.icon_asset_path)
      ? { iconAssetPath: asStr(r.iconAssetPath ?? r.icon_asset_path) }
      : {}),
    ...(r.origin && typeof r.origin === 'object'
      ? { origin: normalizeImportedPluginOrigin(r.origin) }
      : {}),
    ...((r.marketOrigin ?? r.market_origin) &&
    typeof (r.marketOrigin ?? r.market_origin) === 'object'
      ? { marketOrigin: normalizeMarketPluginOrigin(r.marketOrigin ?? r.market_origin) }
      : {}),
    bundleComponents: normalizePluginBundleComponents(r.bundleComponents ?? r.bundle_components),
    ...(asStr(r.readmeRelPath ?? r.readme_rel_path)
      ? { readmeRelPath: asStr(r.readmeRelPath ?? r.readme_rel_path) }
      : {}),
    originEcosystem: asStr(r.originEcosystem ?? r.origin_ecosystem),
    readonlyExternal: Boolean(r.readonlyExternal ?? r.readonly_external),
    originKey: asStr(r.originKey ?? r.origin_key),
    discoveryApprovalState: asStr(r.discoveryApprovalState ?? r.discovery_approval_state),
    shadowedEcosystems: Array.isArray(r.shadowedEcosystems ?? r.shadowed_ecosystems)
      ? ((r.shadowedEcosystems ?? r.shadowed_ecosystems) as unknown[]).map(asStr).filter(Boolean)
      : [],
    sourceSha256: asStr(r.sourceSha256 ?? r.source_sha256),
    hasNativeHooks: Boolean(r.hasNativeHooks ?? r.has_native_hooks),
    ...(source === 'builtin' && releaseStage ? { releaseStage } : {}),
    ...(source === 'builtin' && typeof rawDefaultEnabled === 'boolean'
      ? { defaultEnabled: rawDefaultEnabled }
      : {}),
    ...(source === 'builtin' && enabledMode ? { enabledMode } : {}),
    ...(windows && windows.length > 0 ? { windows } : {}),
  };
}

/** 归一化插件扩展包内嵌组件清单并过滤空名项。 */
export function normalizePluginBundleComponents(raw: unknown): PluginBundleComponentDto[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      const c = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      return {
        kind: asStr(c.kind),
        name: asStr(c.name),
        description: asStr(c.description),
        relPath: asStr(c.relPath ?? c.rel_path),
        supportMode: asStr(c.supportMode ?? c.support_mode),
      };
    })
    .filter((c) => Boolean(c.name));
}

/** 归一化已导入外部生态插件的来源溯源元数据 {@link ImportedPluginOriginDto}。 */
export function normalizeImportedPluginOrigin(raw: unknown): ImportedPluginOriginDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    ecosystem: normalizeExternalEcosystem(r.ecosystem),
    sourceKind: normalizeExternalSourceKind(r.sourceKind),
    externalKey: asStr(r.externalKey),
    marketplaceName: asStr(r.marketplaceName),
    sourceLocation: asStr(r.sourceLocation),
    installedVersion: asStr(r.installedVersion),
    sourceRevision: asStr(r.sourceRevision),
    importedUnixMs: asNum(r.importedUnixMs),
  };
}

/** 归一化本机扫描发现的单条外部生态插件候选记录 {@link ExternalPluginCandidateDto}。 */
export function normalizeExternalPluginCandidate(raw: unknown): ExternalPluginCandidateDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    ecosystem: normalizeExternalEcosystem(r.ecosystem),
    sourceKind: normalizeExternalSourceKind(r.sourceKind),
    externalKey: asStr(r.externalKey),
    name: asStr(r.name),
    displayName: asStr(r.displayName) || asStr(r.name),
    version: asStr(r.version),
    description: asStr(r.description),
    marketplaceName: asStr(r.marketplaceName),
    sourceLocation: asStr(r.sourceLocation),
    sourceRevision: asStr(r.sourceRevision),
    enabledInOrigin: Boolean(r.enabledInOrigin),
    installedPluginId: asStr(r.installedPluginId),
    installStatus: asStr(r.installStatus),
  };
}

/** 归一化外部生态插件导入前兼容性、环境变量与子组件预检报告 {@link ExternalPluginInspectionDto}。 */
export function normalizeExternalPluginInspection(raw: unknown): ExternalPluginInspectionDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const compatibility: ImportCompatibilityItemDto[] = Array.isArray(r.compatibility)
    ? r.compatibility.map((c) => {
        const item = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
        return {
          assetKind: asStr(item.assetKind),
          name: asStr(item.name),
          target: asStr(item.target),
          status: normalizeImportCompatibilityStatus(item.status),
          note: asStr(item.note),
        };
      })
    : [];
  const envRequirements: ImportEnvRequirementDto[] = Array.isArray(r.envRequirements)
    ? r.envRequirements.map((e) => {
        const item = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
        return {
          name: asStr(item.name),
          required: Boolean(item.required),
          defaultValue: asStr(item.defaultValue),
          isSet: Boolean(item.isSet),
          referencedBy: Array.isArray(item.referencedBy)
            ? item.referencedBy.map(asStr).filter(Boolean)
            : [],
        };
      })
    : [];
  const mcpServers: ExternalMcpServerPreviewDto[] = Array.isArray(r.mcpServers)
    ? r.mcpServers.map((m) => {
        const item = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
        return {
          id: asStr(item.id),
          name: asStr(item.name),
          transport: asStr(item.transport),
          command: asStr(item.command),
          args: Array.isArray(item.args) ? item.args.map(asStr) : [],
          url: asStr(item.url),
          hasStdioCommand: Boolean(item.hasStdioCommand),
        };
      })
    : [];
  const marketplaceEntries = Array.isArray(r.marketplaceEntries)
    ? r.marketplaceEntries.map(normalizeExternalPluginCandidate)
    : [];
  return {
    ecosystem: normalizeExternalEcosystem(r.ecosystem),
    sourceKind: normalizeExternalSourceKind(r.sourceKind),
    suggestedPluginId: asStr(r.suggestedPluginId),
    displayName: asStr(r.displayName) || asStr(r.suggestedPluginId),
    version: asStr(r.version) || '0.1.0',
    description: asStr(r.description),
    externalKey: asStr(r.externalKey),
    marketplaceName: asStr(r.marketplaceName),
    sourceLocation: asStr(r.sourceLocation),
    sourceRevision: asStr(r.sourceRevision),
    compatibility,
    envRequirements,
    mcpServers,
    requiresExecutionApproval: Boolean(r.requiresExecutionApproval),
    approvalSummary: asStr(r.approvalSummary),
    marketplaceEntries,
    bundleComponents: normalizePluginBundleComponents(r.bundleComponents ?? r.bundle_components),
    ...(asStr(r.readmeMarkdown ?? r.readme_markdown)
      ? { readmeMarkdown: asStr(r.readmeMarkdown ?? r.readme_markdown) }
      : {}),
  };
}

/**
 * 递归将原始 SDUI 视图节点归一化为 {@link PluginViewNodeDto}。
 *
 * @remarks
 * 当传入空值或非对象时返回 `null`；节点 `kind` 缺失时默认回退为 `'text'`，
 * 空子节点数组会被过滤并省略 `children` 属性。
 *
 * @param raw - 原始 SDUI 视图节点对象
 * @returns 归一化后的节点；输入无效时返回 `null`
 */
export function normalizePluginViewNode(raw: unknown): PluginViewNodeDto | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const children = Array.isArray(r.children)
    ? r.children
        .map(normalizePluginViewNode)
        .filter((c): c is PluginViewNodeDto => c !== null)
    : undefined;
  const clientOnlyRaw = r.clientOnly ?? r.client_only;
  const linkTargetId = asStr(r.linkTargetId ?? r.link_target_id);
  const optimisticSheetJson = asStr(r.optimisticSheetJson ?? r.optimistic_sheet_json);
  const dataKey = asStr(r.dataKey ?? r.data_key);
  return {
    id: asStr(r.id),
    kind: asStr(r.kind) || 'text',
    label: asStr(r.label),
    text: asStr(r.text),
    tone: normalizePluginTone(r.tone),
    surface: normalizePluginSurface(r.surface),
    stateKey: asStr(r.stateKey ?? r.state_key),
    visibleWhen: asStr(r.visibleWhen ?? r.visible_when),
    disabledWhen: asStr(r.disabledWhen ?? r.disabled_when),
    actionId: asStr(r.actionId ?? r.action_id),
    actionKind: asStr(r.actionKind ?? r.action_kind),
    actionPayloadJson: asStr(r.actionPayloadJson ?? r.action_payload_json),
    propsJson: asStr(r.propsJson ?? r.props_json),
    ...(children && children.length > 0 ? { children } : {}),
    ...(typeof clientOnlyRaw === 'boolean' ? { clientOnly: clientOnlyRaw } : {}),
    ...(linkTargetId ? { linkTargetId } : {}),
    ...(optimisticSheetJson ? { optimisticSheetJson } : {}),
    ...(dataKey ? { dataKey } : {}),
  };
}

/**
 * 将原始 SDUI 视图文档归一化为 {@link PluginViewDocumentDto}。
 *
 * @remarks
 * 当 `raw` 为空或非对象时返回 `null`；`stateJson` 缺失时默认回退为 `'{}'`。
 *
 * @param raw - 原始视图文档对象
 * @returns 归一化后的视图文档；输入无效时返回 `null`
 */
export function normalizePluginViewDocument(raw: unknown): PluginViewDocumentDto | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const rawFooter = r.footerActions ?? r.footer_actions;
  const rawChromeMode = asStr(r.chromeMode ?? r.chrome_mode).trim().toLowerCase();
  const chromeMode: PluginChromeModeDto | undefined =
    rawChromeMode === 'edge' || rawChromeMode === 'default' ? rawChromeMode : undefined;
  const rawStale = r.staleAfterMs ?? r.stale_after_ms;
  const staleAfterMs =
    rawStale !== undefined && rawStale !== null ? Math.max(0, Math.trunc(asNum(rawStale))) : undefined;
  const rawRevalidating = r.revalidatingHint ?? r.revalidating_hint;
  const windowSummary = normalizePluginWindowSummary(r.windowSummary ?? r.window_summary);
  return {
    viewId: asStr(r.viewId ?? r.view_id),
    layoutHash: asStr(r.layoutHash ?? r.layout_hash),
    dataRev: asNum(r.dataRev ?? r.data_rev),
    title: asStr(r.title),
    subtitle: asStr(r.subtitle),
    stateJson: asStr(r.stateJson ?? r.state_json) || '{}',
    root: normalizePluginViewNode(r.root),
    footerActions: Array.isArray(rawFooter)
      ? rawFooter
          .map(normalizePluginViewNode)
          .filter((n): n is PluginViewNodeDto => n !== null)
      : [],
    ...(chromeMode !== undefined ? { chromeMode } : {}),
    ...(staleAfterMs !== undefined ? { staleAfterMs } : {}),
    ...(typeof rawRevalidating === 'boolean' ? { revalidatingHint: rawRevalidating } : {}),
    ...(windowSummary ? { windowSummary } : {}),
  };
}

/**
 * 将原始 SDUI 视图增量补丁归一化为 {@link PluginViewPatchDto}。
 *
 * @remarks
 * 缺失 `op` 时默认回退为 `'replace'`；数字型或可解析数字字符串的 `dataRev` 均转换为有限数字。
 *
 * @param raw - 原始补丁对象
 * @returns 归一化后的补丁 DTO
 */
export function normalizePluginViewPatch(raw: unknown): PluginViewPatchDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    dataRev: asNum(r.dataRev),
    targetNodeId: asStr(r.targetNodeId),
    op: asStr(r.op) || 'replace',
    path: asStr(r.path),
    payloadJson: asStr(r.payloadJson),
    nextCursor: asStr(r.nextCursor),
    replacementNode: normalizePluginViewNode(r.replacementNode),
  };
}

// ==============================
// 导出权限分级与宿主审批/扩展点归一化函数（spec/0005、design/0014）
// ==============================

// 严格与 VerdorDaemon internal/plugin/manifest.go 的 IsHighRiskPermission / IsSensitivePermission 对齐。
const HIGH_RISK_PERMISSIONS = new Set<string>([
  'workspace:write',
  'workspace:create',
  'git:stage',
  'git:commit',
  'git:worktree_create',
  'session:deliver',
  'session:send',
]);

const SENSITIVE_PERMISSION_PREFIXES = [
  'auth:',
  'workspace:',
  'git:',
  'project:',
  'session:',
  'subsession:',
  'usage:',
  'quota:',
  'skills:',
  'mcp:',
  'background:',
  'events:',
] as const;

/**
 * 将权限声明字符串划分为标准 / 敏感 / 高风险三级（100% 对齐 `VerdorDaemon/internal/plugin/manifest.go`）。
 */
export function classifyPluginPermissionRisk(permission: string): PluginPermissionRiskTier {
  const perm = permission.trim().toLowerCase();
  if (!perm) return 'standard';
  if (HIGH_RISK_PERMISSIONS.has(perm) || perm.startsWith('shell:')) return 'high_risk';
  if (perm === 'ui:navigate' || perm === 'window:manage' || perm === 'window:pointer_vector') {
    return 'sensitive';
  }
  if (SENSITIVE_PERMISSION_PREFIXES.some((prefix) => perm.startsWith(prefix))) {
    return 'sensitive';
  }
  return 'standard';
}

const PLUGIN_PERMISSION_LABELS: Record<SupportedLocale, Record<string, string>> = {
  'zh-CN': {
    'workspace:list': '浏览当前项目目录结构',
    'workspace:read': '读取当前项目文件内容',
    'workspace:mention': '检索项目文件引用候选',
    'workspace:write': '提议并修改项目文件（每次需您确认）',
    'workspace:create': '提议新建项目文件（每次需您确认）',
    'git:status': '查看代码变更与分支状态',
    'git:diff': '查看文件差异内容',
    'git:history': '浏览提交历史与分支对比',
    'git:worktrees': '查看独立工作目录列表',
    'git:stage': '暂存代码变更（每次需您确认）',
    'git:commit': '创建代码提交（每次需您确认）',
    'git:worktree_create': '创建独立工作目录（每次需您确认）',
    'session:context': '查看当前对话基本信息',
    'session:state': '查看当前对话运行状态',
    'session:list': '浏览当前项目下的对话列表',
    'session:recap': '查看对话摘要回顾',
    'session:commands': '查看当前对话可用指令',
    'subsession:read': '查看协作子对话状态',
    'session:send': '向当前对话发送内容',
    'session:deliver': '向对话排队发送内容',
    'session:delivery_read': '查看自身发送任务的执行状态',
    'session:queue_read': '查看当前对话待发队列摘要',
    'project:read': '查看当前项目挂载结构',
    'usage:project': '查看当前项目用量摘要',
    'usage:global': '查看全局用量统计摘要',
    'quota:read': '查看订阅额度余量',
    'quota:refresh': '按需刷新订阅额度信息',
    'catalog:read': '查看可用模型目录',
    'skills:list': '浏览可用技能列表',
    'skills:read': '读取技能说明文档',
    'mcp:catalog': '查看已接入工具服务摘要',
    'background:status': '查看后台任务运行状态',
    'storage:own': '保存扩展自身配置',
    'auth:account': '管理扩展账号授权状态',
    'ui:toast': '显示界面提示通知',
    'ui:open_tab': '切换右侧扩展面板',
    'ui:open_sheet': '展开扩展详情视图',
    'ui:compose_quote': '向输入框填入引用内容',
    'ui:navigate': '跳转至项目文件或变更面板',
    'window:manage': '在后台自动打开或管理独立扩展窗口',
    'window:pointer_vector': '感知光标相对悬浮挂件的方向与距离',
    'window:wasm_eval': '在隔离窗口中运行本地计算模块',
    'events:session': '接收对话变更通知',
    'events:runtime': '接收对话运行状态通知',
    'events:turn': '接收回复进度与完成通知',
    'events:delivery': '接收排队发送状态通知',
    'events:subsession': '接收协作子对话状态通知',
    'events:workspace': '接收项目文件变更通知',
    'events:project': '接收项目结构变更通知',
    'events:quota': '接收额度阈值提醒通知',
    'events:catalog': '接收模型与目录更新通知',
    'events:background': '接收后台任务状态通知',
    'events:approval': '接收审批状态变更通知',
  },
  'en-US': {
    'workspace:list': 'Browse current project folder structure',
    'workspace:read': 'Read files in the current project',
    'workspace:mention': 'Search project file reference candidates',
    'workspace:write': 'Propose and edit project files (requires your confirmation each time)',
    'workspace:create': 'Propose creating project files (requires your confirmation each time)',
    'git:status': 'View code changes and branch status',
    'git:diff': 'View file diffs',
    'git:history': 'Browse commit history and branch comparisons',
    'git:worktrees': 'View isolated working directories',
    'git:stage': 'Stage code changes (requires your confirmation each time)',
    'git:commit': 'Create code commits (requires your confirmation each time)',
    'git:worktree_create': 'Create isolated working directories (requires your confirmation each time)',
    'session:context': 'View basic info of the current conversation',
    'session:state': 'View running status of the current conversation',
    'session:list': 'Browse conversations in the current project',
    'session:recap': 'View conversation summary recap',
    'session:commands': 'View available commands for the current conversation',
    'subsession:read': 'View collaborative sub-conversation status',
    'session:send': 'Send content to the current conversation',
    'session:deliver': 'Queue content to send to conversations',
    'session:delivery_read': 'View status of its own send tasks',
    'session:queue_read': 'View pending queue summary of the current conversation',
    'project:read': 'View current project folder structure',
    'usage:project': 'View usage summary for the current project',
    'usage:global': 'View global usage summary',
    'quota:read': 'View remaining subscription quota',
    'quota:refresh': 'Refresh subscription quota on demand',
    'catalog:read': 'View available model catalog',
    'skills:list': 'Browse available skills',
    'skills:read': 'Read skill documentation',
    'mcp:catalog': 'View connected tool services summary',
    'background:status': 'View background task status',
    'storage:own': 'Save extension settings',
    'auth:account': 'Manage extension account sign-in status',
    'ui:toast': 'Show in-app toast notifications',
    'ui:open_tab': 'Switch right-side extension panel',
    'ui:open_sheet': 'Open extension detail view',
    'ui:compose_quote': 'Insert quoted content into the composer',
    'ui:navigate': 'Navigate to project files or changes panel',
    'window:manage': 'Open or manage independent extension windows in the background',
    'window:pointer_vector': 'Sense relative cursor direction and distance to floating overlays',
    'window:wasm_eval': 'Run local compute modules inside isolated extension windows',
    'events:session': 'Receive conversation update events',
    'events:runtime': 'Receive conversation runtime status events',
    'events:turn': 'Receive reply progress and completion events',
    'events:delivery': 'Receive queued delivery status events',
    'events:subsession': 'Receive collaborative sub-conversation events',
    'events:workspace': 'Receive project file change events',
    'events:project': 'Receive project structure change events',
    'events:quota': 'Receive quota threshold alert events',
    'events:catalog': 'Receive model and catalog update events',
    'events:background': 'Receive background task status events',
    'events:approval': 'Receive approval status change events',
  },
};

/**
 * 将插件权限标识转换为面向用户的可读说明（遵守 `spec/0007` L0-L2 文案规范，支持按 `locale` 输出中英文，默认 `'zh-CN'`）。
 */
export function describePluginPermission(
  permission: string,
  locale?: SupportedLocale | string,
): {
  readonly label: string;
  readonly risk: PluginPermissionRiskTier;
} {
  const perm = permission.trim();
  const lower = perm.toLowerCase();
  const risk = classifyPluginPermissionRisk(perm);
  const resolvedLocale: SupportedLocale = locale ? resolveLocale(locale) : 'zh-CN';
  const isEn = resolvedLocale === 'en-US';

  if (lower.startsWith('network:')) {
    const target = perm.slice(8);
    return {
      label: isEn
        ? `Access external network (${target})`
        : `访问外部网络地址（${target}）`,
      risk,
    };
  }
  if (lower.startsWith('secret:')) {
    const key = perm.slice(7);
    return {
      label: isEn
        ? `Read extension credential (${key})`
        : `读取扩展专属凭据（${key}）`,
      risk,
    };
  }

  const exact = PLUGIN_PERMISSION_LABELS[resolvedLocale][lower];
  if (exact) {
    return { label: exact, risk };
  }

  if (lower.startsWith('events:')) {
    return {
      label: isEn ? 'Receive extension event notifications' : '接收扩展事件通知',
      risk,
    };
  }
  if (risk === 'high_risk') {
    return {
      label: isEn
        ? 'Run protected action (requires your confirmation)'
        : '执行受保护操作（需您确认）',
      risk,
    };
  }
  return {
    label: isEn ? 'Access required extension capabilities' : '访问扩展所需业务能力',
    risk,
  };
}

/** 归一化插件宿主动作审批状态枚举 {@link PluginActionApprovalStateDto}（`spec/0005`、`design/0014`）。 */
export function normalizePluginActionApprovalState(raw: unknown): PluginActionApprovalStateDto {
  const s = asStr(raw).toUpperCase();
  if (s === 'PLUGIN_ACTION_APPROVAL_STATE_PENDING' || s === 'PENDING' || raw === 1) return 'pending';
  if (s === 'PLUGIN_ACTION_APPROVAL_STATE_APPROVED' || s === 'APPROVED' || raw === 2) return 'approved';
  if (s === 'PLUGIN_ACTION_APPROVAL_STATE_DENIED' || s === 'DENIED' || raw === 3) return 'denied';
  if (s === 'PLUGIN_ACTION_APPROVAL_STATE_EXPIRED' || s === 'EXPIRED' || raw === 4) return 'expired';
  if (s === 'PLUGIN_ACTION_APPROVAL_STATE_REVOKED' || s === 'REVOKED' || raw === 5) return 'revoked';
  return 'unspecified';
}

/** 归一化单条插件高风险宿主写操作审批请求 {@link PluginActionApprovalDto}（`spec/0005`、`design/0014`）。 */
export function normalizePluginActionApproval(raw: unknown): PluginActionApprovalDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    approvalId: asStr(r.approvalId ?? r.approval_id),
    pluginId: asStr(r.pluginId ?? r.plugin_id),
    pluginDisplayName:
      asStr(r.pluginDisplayName ?? r.plugin_display_name) || asStr(r.pluginId ?? r.plugin_id),
    actionKind: asStr(r.actionKind ?? r.action_kind),
    targetSummary: asStr(r.targetSummary ?? r.target_summary),
    previewDiff: asStr(r.previewDiff ?? r.preview_diff),
    contentSha256: asStr(r.contentSha256 ?? r.content_sha256),
    reason: asStr(r.reason),
    projectId: asStr(r.projectId ?? r.project_id),
    sessionId: asStr(r.sessionId ?? r.session_id),
    mountId: asStr(r.mountId ?? r.mount_id),
    state: normalizePluginActionApprovalState(r.state),
    createdUnixMs: asNum(r.createdUnixMs ?? r.created_unix_ms),
    expiresUnixMs: asNum(r.expiresUnixMs ?? r.expires_unix_ms),
    resolvedUnixMs: asNum(r.resolvedUnixMs ?? r.resolved_unix_ms),
  };
}

/** 归一化单条插件协议级斜杠命令描述符 {@link PluginSlashCommandDescriptorDto}（`spec/0005`、`design/0014`）。 */
export function normalizePluginSlashCommandDescriptor(
  raw: unknown,
): PluginSlashCommandDescriptorDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    pluginId: asStr(r.pluginId ?? r.plugin_id),
    pluginDisplayName:
      asStr(r.pluginDisplayName ?? r.plugin_display_name) || asStr(r.pluginId ?? r.plugin_id),
    name: asStr(r.name),
    qualifiedCommand: asStr(r.qualifiedCommand ?? r.qualified_command),
    description: asStr(r.description),
    argumentHint: asStr(r.argumentHint ?? r.argument_hint),
  };
}

/** 归一化单条插件 `@` 上下文引用候选项 {@link PluginMentionCandidateDto}（`spec/0005`、`design/0014`）。 */
export function normalizePluginMentionCandidate(raw: unknown): PluginMentionCandidateDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    pluginId: asStr(r.pluginId ?? r.plugin_id),
    pluginDisplayName:
      asStr(r.pluginDisplayName ?? r.plugin_display_name) || asStr(r.pluginId ?? r.plugin_id),
    id: asStr(r.id),
    label: asStr(r.label),
    subtitle: asStr(r.subtitle),
    insertToken: asStr(r.insertToken ?? r.insert_token),
    icon: asStr(r.icon),
  };
}

/**
 * 将原始插件凭据键状态对象安全归一化为 {@link PluginSecretKeyStatusDto}（绝不包含明文）。
 */
export function normalizePluginSecretKeyStatus(raw: unknown): PluginSecretKeyStatusDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const authMethod = asStr(r.authMethod ?? r.auth_method).trim();
  const accountLogin = asStr(r.accountLogin ?? r.account_login).trim();
  const accountHost = asStr(r.accountHost ?? r.account_host).trim();
  return {
    key: asStr(r.key),
    configured: Boolean(r.configured),
    updatedUnixMs: asNum(r.updatedUnixMs ?? r.updated_unix_ms),
    ...(authMethod ? { authMethod } : {}),
    ...(accountLogin ? { accountLogin } : {}),
    ...(accountHost ? { accountHost } : {}),
  };
}

/**
 * 将原始宿主跳转目标安全归一化为 {@link PluginUiNavigateTargetDto}；非白名单模块或空对象返回 `null`。
 */
export function normalizePluginUiNavigateTarget(
  raw: unknown,
): PluginUiNavigateTargetDto | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const rawModule = asStr(r.module).trim().toLowerCase();
  if (rawModule !== 'files' && rawModule !== 'git') {
    return null;
  }
  return {
    module: rawModule,
    mountId: asStr(r.mountId ?? r.mount_id).trim(),
    relativePath: asStr(r.relativePath ?? r.relative_path).trim(),
    line: Math.max(0, Math.trunc(asNum(r.line))),
    staged: Boolean(r.staged),
  };
}

/**
 * 将原始 `PluginUiEffectNotice`（兼容 gRPC camelCase 与 Connect JSON snake_case）归一化为 {@link PluginUiEffectNoticeDto}。
 */
export function normalizePluginUiEffectNotice(raw: unknown): PluginUiEffectNoticeDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawLevel = asStr(r.toastLevel ?? r.toast_level).trim().toLowerCase();
  const toastLevel: 'info' | 'warning' | 'error' =
    rawLevel === 'error' || rawLevel === 'warning' ? rawLevel : 'info';
  const navigateTarget = normalizePluginUiNavigateTarget(
    r.navigateTarget ?? r.navigate_target,
  );
  const rawRefreshBoard = r.refreshBoardStatus ?? r.refresh_board_status;
  const rawRefreshActivation = r.refreshActivation ?? r.refresh_activation;
  const sessionId = asStr(r.sessionId ?? r.session_id).trim();
  return {
    pluginId: asStr(r.pluginId ?? r.plugin_id).trim(),
    workspaceRoot: asStr(r.workspaceRoot ?? r.workspace_root).trim(),
    viewId: asStr(r.viewId ?? r.view_id).trim(),
    openTab: Boolean(r.openTab ?? r.open_tab),
    openSheet: Boolean(r.openSheet ?? r.open_sheet),
    closeSheet: Boolean(r.closeSheet ?? r.close_sheet),
    refreshView: Boolean(r.refreshView ?? r.refresh_view),
    focusItemId: asStr(r.focusItemId ?? r.focus_item_id).trim(),
    toastMessage: asStr(r.toastMessage ?? r.toast_message),
    toastLevel,
    ...(navigateTarget ? { navigateTarget } : {}),
    ...(typeof rawRefreshBoard === 'boolean' ? { refreshBoardStatus: rawRefreshBoard } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(typeof rawRefreshActivation === 'boolean'
      ? { refreshActivation: rawRefreshActivation }
      : {}),
  };
}

// ==============================
// 导出开放插件激活规则与批量评估归一化函数（design/0102）
// ==============================

/** 归一化插件不可用快捷动作白名单枚举。 */
export function normalizePluginInactiveAction(raw: unknown): PluginInactiveActionDto {
  const s = asStr(raw).trim().toLowerCase();
  if (s === 'select_project' || s === 'start_session' || s === 'open_settings') {
    return s;
  }
  return '';
}

/** 归一化单条静态激活条件子句（用于顶层规则与 `anyOf` 分支）。 */
export function normalizePluginActivationClause(raw: unknown): PluginActivationClauseDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const gitHostKinds = asStringArray(r.gitHostKinds ?? r.git_host_kinds);
  const anyWorkspaceFiles = asStringArray(r.anyWorkspaceFiles ?? r.any_workspace_files);
  const allWorkspaceFiles = asStringArray(r.allWorkspaceFiles ?? r.all_workspace_files);
  const requiredSettings = asStringArray(r.requiredSettings ?? r.required_settings);
  const requiredSecrets = asStringArray(r.requiredSecrets ?? r.required_secrets);
  const requiresGitRepo =
    Boolean(r.requiresGitRepo ?? r.requires_git_repo) || gitHostKinds.length > 0;
  const requiresWorkspace =
    Boolean(r.requiresWorkspace ?? r.requires_workspace) ||
    requiresGitRepo ||
    anyWorkspaceFiles.length > 0 ||
    allWorkspaceFiles.length > 0;
  return {
    requiresWorkspace,
    requiresGitRepo,
    gitHostKinds,
    anyWorkspaceFiles,
    allWorkspaceFiles,
    requiredSettings,
    requiredSecrets,
  };
}

/**
 * 归一化 `PluginSurfaceActivationInfo`（`design/0102`）。
 *
 * @remarks
 * `allowArchivedSession` 对应 Proto `optional bool`，显式 `false` 精确保留，仅在字段缺失时回退 `true`。
 */
export function normalizePluginSurfaceActivation(raw: unknown): PluginSurfaceActivationDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const clause = normalizePluginActivationClause(r);
  const rawContexts = asStringArray(r.contexts);
  const contexts: PluginActivationContextKindDto[] = [];
  for (const item of rawContexts) {
    const normalized = item.toLowerCase();
    if (
      (normalized === 'session' || normalized === 'welcome') &&
      !contexts.includes(normalized)
    ) {
      contexts.push(normalized);
    }
  }
  if (contexts.length === 0) {
    contexts.push('session');
  }
  const rawAllowArchived = r.allowArchivedSession ?? r.allow_archived_session;
  const allowArchivedSession =
    typeof rawAllowArchived === 'boolean' ? rawAllowArchived : true;
  const rawAnyOf = r.anyOf ?? r.any_of;
  const anyOf = Array.isArray(rawAnyOf)
    ? rawAnyOf.map(normalizePluginActivationClause)
    : [];
  const dynamicCheck = Boolean(r.dynamicCheck ?? r.dynamic_check);
  const needsDaemonByClause = (c: PluginActivationClauseDto): boolean =>
    c.anyWorkspaceFiles.length > 0 ||
    c.allWorkspaceFiles.length > 0 ||
    c.requiredSettings.length > 0 ||
    c.requiredSecrets.length > 0;
  const requiresDaemonEvaluation =
    Boolean(r.requiresDaemonEvaluation ?? r.requires_daemon_evaluation) ||
    dynamicCheck ||
    needsDaemonByClause(clause) ||
    anyOf.some(needsDaemonByClause);
  return {
    ...clause,
    contexts,
    allowArchivedSession,
    anyOf,
    dynamicCheck,
    inactiveHint: asStr(r.inactiveHint ?? r.inactive_hint).trim(),
    inactiveAction: normalizePluginInactiveAction(r.inactiveAction ?? r.inactive_action),
    requiresDaemonEvaluation,
  };
}

/** 归一化单条 `PluginActivationResult` 评估响应。 */
export function normalizePluginActivationResult(raw: unknown): PluginActivationResultDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    pluginId: asStr(r.pluginId ?? r.plugin_id).trim(),
    active: Boolean(r.active),
    reasonCode: asStr(r.reasonCode ?? r.reason_code).trim(),
    reasonMessage: asStr(r.reasonMessage ?? r.reason_message).trim(),
    inactiveAction: normalizePluginInactiveAction(r.inactiveAction ?? r.inactive_action),
    ttlMs: Math.max(0, Math.trunc(asNum(r.ttlMs ?? r.ttl_ms))),
    degraded: Boolean(r.degraded),
  };
}

/** 归一化 `EvaluatePluginActivationsResponse` 批量响应。 */
export function normalizeEvaluatePluginActivationsResponse(
  raw: unknown,
): EvaluatePluginActivationsResult {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const results = Array.isArray(r.results)
    ? r.results
        .map(normalizePluginActivationResult)
        .filter((item) => Boolean(item.pluginId))
    : [];
  return { results };
}

/**
 * 归一化看板状态生命周期字段（默认回退 `'active'`）。
 */
export function normalizePluginBoardStatusLifecycle(
  raw: unknown,
): PluginBoardStatusLifecycleDto {
  return asStr(raw).trim().toLowerCase() === 'completed' ? 'completed' : 'active';
}

/**
 * 归一化看板状态登记来源字段（默认回退 `'ambient'`）。
 */
export function normalizePluginBoardStatusTrackSource(
  raw: unknown,
): PluginBoardStatusTrackSourceDto {
  const s = asStr(raw).trim().toLowerCase();
  if (s === 'manual' || s === 'mcp') return s;
  return 'ambient';
}

/**
 * 将原始看板状态条目安全归一化为 {@link PluginBoardStatusItemDto}（完整补齐旧版守护进程缺失默认值）。
 */
export function normalizePluginBoardStatusItem(raw: unknown): PluginBoardStatusItemDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const pluginId = asStr(r.pluginId ?? r.plugin_id);
  return {
    pluginId,
    id: asStr(r.id),
    label: asStr(r.label),
    value: asStr(r.value),
    tone: normalizePluginTone(r.tone),
    detail: asStr(r.detail),
    actionId: asStr(r.actionId ?? r.action_id),
    pluginDisplayName:
      asStr(r.pluginDisplayName ?? r.plugin_display_name) || pluginId,
    lifecycle: normalizePluginBoardStatusLifecycle(r.lifecycle),
    trackSource: normalizePluginBoardStatusTrackSource(
      r.trackSource ?? r.track_source,
    ),
    canonicalUrl: asStr(r.canonicalUrl ?? r.canonical_url).trim(),
    openViewId: asStr(r.openViewId ?? r.open_view_id).trim(),
    openSheet: Boolean(r.openSheet ?? r.open_sheet),
    removable: Boolean(r.removable),
    icon: asStr(r.icon).trim(),
    updatedUnixMs: asNum(r.updatedUnixMs ?? r.updated_unix_ms),
  };
}

/**
 * 将历史字符串或新对象格式的 {@link ListPluginBoardStatusInput} 统一归一化为标准查询参数。
 */
export function normalizeListPluginBoardStatusInput(
  input?: ListPluginBoardStatusInput,
): {
  readonly workspaceRoot: string;
  readonly sessionId: string;
  readonly nodeId?: string;
} {
  if (typeof input === 'string') {
    return { workspaceRoot: input.trim(), sessionId: '' };
  }
  if (input && typeof input === 'object') {
    const cleanNode = asStr(input.nodeId).trim();
    return {
      workspaceRoot: asStr(input.workspaceRoot).trim(),
      sessionId: asStr(input.sessionId).trim(),
      ...(cleanNode ? { nodeId: cleanNode } : {}),
    };
  }
  return { workspaceRoot: '', sessionId: '' };
}

/**
 * 将 `QueryPluginDataResponse` 原始载荷安全归一化为 {@link QueryPluginDataResult}。
 */
export function normalizeQueryPluginDataResponse(raw: unknown): QueryPluginDataResult {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const errorReason = asStr(r.errorReason ?? r.error_reason).trim();
  const errorMetadata = asStringMap(r.errorMetadata ?? r.error_metadata);
  return {
    notModified: Boolean(r.notModified ?? r.not_modified),
    etag: asStr(r.etag),
    payloadJson: asStr(r.payloadJson ?? r.payload_json),
    staleAfterMs: Math.max(0, Math.trunc(asNum(r.staleAfterMs ?? r.stale_after_ms))),
    ...(errorReason ? { errorReason } : {}),
    ...(errorMetadata ? { errorMetadata } : {}),
  };
}

/**
 * 将 `TrackPluginBoardStatusResponse` 原始载荷安全归一化为 {@link TrackPluginBoardStatusResult}。
 */
export function normalizeTrackPluginBoardStatusResponse(
  raw: unknown,
): TrackPluginBoardStatusResult {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const errorReason = asStr(r.errorReason ?? r.error_reason).trim();
  const errorMetadata = asStringMap(r.errorMetadata ?? r.error_metadata);
  const item =
    r.item && typeof r.item === 'object' ? normalizePluginBoardStatusItem(r.item) : null;
  const items = Array.isArray(r.items) ? r.items.map(normalizePluginBoardStatusItem) : [];
  return {
    ok: Boolean(r.ok),
    item,
    items,
    ...(errorReason ? { errorReason } : {}),
    ...(errorMetadata ? { errorMetadata } : {}),
  };
}

/**
 * 将 `UntrackPluginBoardStatusResponse` 原始载荷安全归一化为 {@link UntrackPluginBoardStatusResult}。
 */
export function normalizeUntrackPluginBoardStatusResponse(
  raw: unknown,
): UntrackPluginBoardStatusResult {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const errorReason = asStr(r.errorReason ?? r.error_reason).trim();
  const errorMetadata = asStringMap(r.errorMetadata ?? r.error_metadata);
  const items = Array.isArray(r.items) ? r.items.map(normalizePluginBoardStatusItem) : [];
  return {
    ok: Boolean(r.ok),
    items,
    ...(errorReason ? { errorReason } : {}),
    ...(errorMetadata ? { errorMetadata } : {}),
  };
}

// ==============================
// 导出独立窗口蓝图、摘要与指令归一化函数（design/0091）
// ==============================

/**
 * 归一化独立窗口/悬浮挂件紧凑状态摘要色调令牌（显式支持 `'done'`，`design/0091`）。
 */
export function normalizePluginWindowSummaryTone(raw: unknown): PluginWindowSummaryToneDto {
  const s = asStr(raw).trim().toLowerCase();
  if (
    s === 'primary' ||
    s === 'muted' ||
    s === 'amber' ||
    s === 'done' ||
    s === 'destructive'
  ) {
    return s;
  }
  return 'default';
}

/**
 * 将原始 `PluginWindowSummary` 归一化为 {@link PluginWindowSummaryDto}；空对象或非对象返回 `null`。
 */
export function normalizePluginWindowSummary(raw: unknown): PluginWindowSummaryDto | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const title = asStr(r.title).trim().slice(0, 40);
  const subtitle = asStr(r.subtitle).trim().slice(0, 80);
  const targetSessionId = asStr(r.targetSessionId ?? r.target_session_id).trim();
  const badgeCount = Math.max(0, Math.trunc(asNum(r.badgeCount ?? r.badge_count)));
  const tone = normalizePluginWindowSummaryTone(r.tone);
  if (!title && !subtitle && badgeCount === 0 && !targetSessionId && tone === 'default') {
    return null;
  }
  return {
    tone,
    title,
    subtitle,
    badgeCount,
    targetSessionId,
  };
}

/**
 * 将原始 `PluginWindowPopoverInfo` 归一化为 {@link PluginWindowPopoverDto}。
 */
export function normalizePluginWindowPopover(raw: unknown): PluginWindowPopoverDto | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const rawMaxW = Math.trunc(asNum(r.maxWidth ?? r.max_width));
  const rawMaxH = Math.trunc(asNum(r.maxHeight ?? r.max_height));
  return {
    enabled: Boolean(r.enabled),
    viewId: asStr(r.viewId ?? r.view_id).trim(),
    maxWidth: rawMaxW > 0 ? Math.max(160, Math.min(320, rawMaxW)) : 280,
    maxHeight: rawMaxH > 0 ? Math.max(80, Math.min(240, rawMaxH)) : 160,
  };
}

/**
 * 将原始 `PluginWindowPlatformInfo` 归一化为 {@link PluginWindowPlatformDto}。
 */
export function normalizePluginWindowPlatform(raw: unknown): PluginWindowPlatformDto | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const rawMode = asStr(r.mode).trim().toLowerCase();
  const mode: PluginWindowPlatformModeDto =
    rawMode === 'in_workbench' || rawMode === 'badge' || rawMode === 'hidden'
      ? rawMode
      : 'declarative';
  return {
    mode,
    viewId: asStr(r.viewId ?? r.view_id).trim(),
    staticViewPath: asStr(r.staticViewPath ?? r.static_view_path).trim(),
    liveCapsuleSync: Boolean(r.liveCapsuleSync ?? r.live_capsule_sync),
  };
}

/**
 * 将原始 `PluginWindowBlueprintInfo` 归一化为 {@link PluginWindowBlueprintDto}；缺失合法 `windowKey` 时返回 `null`。
 */
export function normalizePluginWindowBlueprint(raw: unknown): PluginWindowBlueprintDto | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const windowKey = asStr(r.windowKey ?? r.window_key).trim();
  if (!windowKey) return null;
  const rawPreset = asStr(r.preset).trim().toLowerCase();
  const preset: PluginWindowPresetDto = rawPreset === 'overlay' ? 'overlay' : 'panel';
  const rawUiMode = asStr(r.uiMode ?? r.ui_mode).trim().toLowerCase();
  const uiMode: 'declarative' | 'html' = rawUiMode === 'html' ? 'html' : 'declarative';
  const rawChrome = asStr(r.chromeMode ?? r.chrome_mode).trim().toLowerCase();
  const chromeMode: PluginWindowChromeModeDto =
    rawChrome === 'frameless' ? 'frameless' : 'standard';
  const rawClickThrough = asStr(r.clickThrough ?? r.click_through).trim().toLowerCase();
  const clickThrough: PluginWindowClickThroughModeDto =
    rawClickThrough === 'regions' || rawClickThrough === 'dynamic_hit_test'
      ? rawClickThrough
      : 'none';
  const popover = normalizePluginWindowPopover(r.popover);
  const mobile = normalizePluginWindowPlatform(r.mobile);
  const web = normalizePluginWindowPlatform(r.web);
  const tui = normalizePluginWindowPlatform(r.tui);
  const rawResizable = r.resizable;
  const rawAlwaysOnTop = r.alwaysOnTop ?? r.always_on_top;
  const rawTransparent = r.transparent;
  return {
    windowKey,
    preset,
    title: asStr(r.title).trim(),
    icon: asStr(r.icon).trim(),
    autoOpenOnEnable: Boolean(r.autoOpenOnEnable ?? r.auto_open_on_enable),
    allowPopOutFromTab: Boolean(r.allowPopOutFromTab ?? r.allow_pop_out_from_tab),
    uiMode,
    entry: asStr(r.entry).trim(),
    viewId: asStr(r.viewId ?? r.view_id).trim(),
    staticViewPath: asStr(r.staticViewPath ?? r.static_view_path).trim(),
    chromeMode,
    defaultWidth: Math.max(0, Math.trunc(asNum(r.defaultWidth ?? r.default_width))),
    defaultHeight: Math.max(0, Math.trunc(asNum(r.defaultHeight ?? r.default_height))),
    minWidth: Math.max(0, Math.trunc(asNum(r.minWidth ?? r.min_width))),
    minHeight: Math.max(0, Math.trunc(asNum(r.minHeight ?? r.min_height))),
    maxWidth: Math.max(0, Math.trunc(asNum(r.maxWidth ?? r.max_width))),
    maxHeight: Math.max(0, Math.trunc(asNum(r.maxHeight ?? r.max_height))),
    resizable: typeof rawResizable === 'boolean' ? rawResizable : preset === 'panel',
    alwaysOnTop: typeof rawAlwaysOnTop === 'boolean' ? rawAlwaysOnTop : preset === 'overlay',
    transparent: typeof rawTransparent === 'boolean' ? rawTransparent : preset === 'overlay',
    clickThrough,
    snapToEdge: Boolean(r.snapToEdge ?? r.snap_to_edge),
    showOnAllWorkspaces: Boolean(r.showOnAllWorkspaces ?? r.show_on_all_workspaces),
    ...(popover ? { popover } : {}),
    ...(mobile ? { mobile } : {}),
    ...(web ? { web } : {}),
    ...(tui ? { tui } : {}),
  };
}

/**
 * 将原始 `PluginOpenWindowInstance` 归一化为 {@link PluginOpenWindowInstanceDto}。
 */
export function normalizePluginOpenWindowInstance(raw: unknown): PluginOpenWindowInstanceDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawPreset = asStr(r.preset).trim().toLowerCase();
  const preset: PluginWindowPresetDto = rawPreset === 'overlay' ? 'overlay' : 'panel';
  return {
    windowKey: asStr(r.windowKey ?? r.window_key).trim(),
    preset,
    title: asStr(r.title),
    visible: Boolean(r.visible),
    focused: Boolean(r.focused),
    alwaysOnTop: Boolean(r.alwaysOnTop ?? r.always_on_top),
    logicalWidth: Math.max(0, Math.trunc(asNum(r.logicalWidth ?? r.logical_width))),
    logicalHeight: Math.max(0, Math.trunc(asNum(r.logicalHeight ?? r.logical_height))),
  };
}

/**
 * 将原始 `PluginWindowCommandNotice`（兼容 gRPC 与 Connect-Web snake_case）归一化为 {@link PluginWindowCommandEvent}。
 */
export function normalizePluginWindowCommandNotice(
  raw: unknown,
  nodeId?: string,
): PluginWindowCommandEvent {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawOp = asStr(r.op).trim().toLowerCase();
  const op: 'open' | 'update' | 'close' =
    rawOp === 'update' || rawOp === 'close' ? rawOp : 'open';
  const rawPreset = asStr(r.preset).trim().toLowerCase();
  const preset: PluginWindowPresetDto = rawPreset === 'overlay' ? 'overlay' : 'panel';
  const rawAlwaysOnTop = r.alwaysOnTop ?? r.always_on_top;
  const rawResizable = r.resizable;
  const rawVisible = r.visible;
  const summary = normalizePluginWindowSummary(r.summary);
  const resolvedNodeId = (nodeId ?? asStr(r.nodeId ?? r.node_id)).trim();
  return {
    pluginId: asStr(r.pluginId ?? r.plugin_id).trim(),
    workspaceRoot: asStr(r.workspaceRoot ?? r.workspace_root).trim(),
    sessionId: asStr(r.sessionId ?? r.session_id).trim(),
    op,
    windowKey: asStr(r.windowKey ?? r.window_key).trim(),
    preset,
    blueprintKey: asStr(r.blueprintKey ?? r.blueprint_key).trim(),
    title: asStr(r.title).trim(),
    viewId: asStr(r.viewId ?? r.view_id).trim(),
    entry: asStr(r.entry).trim(),
    stateJson: asStr(r.stateJson ?? r.state_json),
    preferredWidth: Math.max(0, Math.trunc(asNum(r.preferredWidth ?? r.preferred_width))),
    preferredHeight: Math.max(0, Math.trunc(asNum(r.preferredHeight ?? r.preferred_height))),
    ...(typeof rawAlwaysOnTop === 'boolean' ? { alwaysOnTop: rawAlwaysOnTop } : {}),
    ...(typeof rawResizable === 'boolean' ? { resizable: rawResizable } : {}),
    userInitiated: Boolean(r.userInitiated ?? r.user_initiated),
    ...(typeof rawVisible === 'boolean' ? { visible: rawVisible } : {}),
    ...(summary ? { summary } : {}),
    refreshView: Boolean(r.refreshView ?? r.refresh_view),
    ...(resolvedNodeId ? { nodeId: resolvedNodeId } : {}),
  };
}

// ==============================
// 私有类型收敛辅助函数
// ==============================

// 安全提取字符串值，非字符串统一收敛为空字符串。
function asStr(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

// 安全提取非空去空白字符串列表，自动过滤非字符串项。
function asStringArray(v: unknown): readonly string[] {
  if (!Array.isArray(v)) return [];
  return v.map((item) => asStr(item).trim()).filter(Boolean);
}

// 安全提取有限数值（兼容 proto3 uint64 字符串表示），非法或 NaN/Infinity 收敛为 0。
function asNum(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

// 安全提取非空字符串键值对字典，无有效项时返回 undefined。
function asStringMap(v: unknown): Readonly<Record<string, string>> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const entries = Object.entries(v as Record<string, unknown>).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string',
  );
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}
