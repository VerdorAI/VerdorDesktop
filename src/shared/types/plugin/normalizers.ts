/**
 * `[Shared]` 插件线缆协议枚举与动态对象的防御性归一化转换函数。
 *
 * @remarks
 * 同时用于主进程 `PluginRpcService`（gRPC）与纯 Web 适配器 `WebConnectAdapter`
 * （Connect-Web JSON），将外部不确定或缺失字段安全收敛为严格类型的内部 DTO。
 */

import type {
  ExternalMcpServerPreviewDto,
  ExternalPluginCandidateDto,
  ExternalPluginEcosystemDto,
  ExternalPluginInspectionDto,
  ExternalPluginSourceKindDto,
  ImportCompatibilityItemDto,
  ImportCompatibilityStatusDto,
  ImportEnvRequirementDto,
  ImportedPluginOriginDto,
  PluginInfoDto,
  PluginLifecycleStateDto,
  PluginRightSideInfoDto,
  PluginRuntimeKindDto,
  PluginSemanticSurface,
  PluginSemanticTone,
  PluginSourceKindDto,
} from './manifest';
import { normalizeMarketPluginOrigin } from './market';
import type {
  PluginViewDocumentDto,
  PluginViewNodeDto,
  PluginViewPatchDto,
} from './view';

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
  if (s === 'primary' || s === 'muted' || s === 'destructive' || s === 'amber') {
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
  return 'unspecified';
}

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
    r.rightSide && typeof r.rightSide === 'object'
      ? (r.rightSide as Record<string, unknown>)
      : null;

  let rightSide: PluginRightSideInfoDto | undefined;
  if (rsRaw) {
    const rawPolicy = asStr(rsRaw.sheetPolicy);
    const sheetPolicy =
      rawPolicy === 'sheet-on-select' || rawPolicy === 'sheet-on-open'
        ? rawPolicy
        : 'locked-compact';
    rightSide = {
      register: Boolean(rsRaw.register),
      title: asStr(rsRaw.title) || asStr(r.displayName) || asStr(r.pluginId),
      icon: asStr(rsRaw.icon),
      uiMode: asStr(rsRaw.uiMode) === 'html' ? 'html' : 'declarative',
      entry: asStr(rsRaw.entry) || './ui/index.html',
      sheetEnabled: Boolean(rsRaw.sheetEnabled),
      sheetPolicy,
      defaultWidthRatio: asNum(rsRaw.defaultWidthRatio) || 0.75,
      mobileFallback: asStr(rsRaw.mobileFallback),
      tuiFallback: asStr(rsRaw.tuiFallback),
    };
  }

  return {
    pluginId: asStr(r.pluginId),
    displayName: asStr(r.displayName) || asStr(r.pluginId),
    version: asStr(r.version) || '0.1.0',
    description: asStr(r.description),
    source: normalizePluginSourceKind(r.source),
    workspaceRoot: asStr(r.workspaceRoot),
    runtimeKind: normalizePluginRuntimeKind(r.runtimeKind),
    state: normalizePluginLifecycleState(r.state),
    trusted: Boolean(r.trusted),
    enabled: Boolean(r.enabled),
    manifestHash: asStr(r.manifestHash),
    lastError: asStr(r.lastError),
    abilitiesProvides: Array.isArray(r.abilitiesProvides)
      ? r.abilitiesProvides.map(asStr).filter(Boolean)
      : [],
    abilitiesUses: Array.isArray(r.abilitiesUses)
      ? r.abilitiesUses.map(asStr).filter(Boolean)
      : [],
    permissions: Array.isArray(r.permissions) ? r.permissions.map(asStr).filter(Boolean) : [],
    grantedPermissions: Array.isArray(r.grantedPermissions)
      ? r.grantedPermissions.map(asStr).filter(Boolean)
      : [],
    ...(rightSide ? { rightSide } : {}),
    tools: Array.isArray(r.tools)
      ? r.tools.map((t) => {
          const item = (t && typeof t === 'object' ? t : {}) as Record<string, unknown>;
          return {
            name: asStr(item.name),
            qualifiedName: asStr(item.qualifiedName),
            description: asStr(item.description),
            requiresApproval: Boolean(item.requiresApproval),
            inputSchemaJson: asStr(item.inputSchemaJson),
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
          };
        })
      : [],
    ...(asStr(r.iconAssetPath) ? { iconAssetPath: asStr(r.iconAssetPath) } : {}),
    ...(r.origin && typeof r.origin === 'object'
      ? { origin: normalizeImportedPluginOrigin(r.origin) }
      : {}),
    ...(r.marketOrigin && typeof r.marketOrigin === 'object'
      ? { marketOrigin: normalizeMarketPluginOrigin(r.marketOrigin) }
      : {}),
  };
}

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
  return {
    id: asStr(r.id),
    kind: asStr(r.kind) || 'text',
    label: asStr(r.label),
    text: asStr(r.text),
    tone: normalizePluginTone(r.tone),
    surface: normalizePluginSurface(r.surface),
    stateKey: asStr(r.stateKey),
    visibleWhen: asStr(r.visibleWhen),
    disabledWhen: asStr(r.disabledWhen),
    actionId: asStr(r.actionId),
    actionKind: asStr(r.actionKind),
    actionPayloadJson: asStr(r.actionPayloadJson),
    propsJson: asStr(r.propsJson),
    ...(children && children.length > 0 ? { children } : {}),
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
  return {
    viewId: asStr(r.viewId),
    layoutHash: asStr(r.layoutHash),
    dataRev: asNum(r.dataRev),
    title: asStr(r.title),
    subtitle: asStr(r.subtitle),
    stateJson: asStr(r.stateJson) || '{}',
    root: normalizePluginViewNode(r.root),
    footerActions: Array.isArray(r.footerActions)
      ? r.footerActions
          .map(normalizePluginViewNode)
          .filter((n): n is PluginViewNodeDto => n !== null)
      : [],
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
// 私有类型收敛辅助函数
// ==============================

// 安全提取字符串值，非字符串统一收敛为空字符串。
function asStr(v: unknown): string {
  return typeof v === 'string' ? v : '';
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
