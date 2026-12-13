/**
 * `[Shared]` VerdorPlugins 双区市场平台、多源订阅与安全预审安装 DTO 及归一化函数（`design/0037`）。
 *
 * @remarks
 * 本模块仅包含纯 TypeScript 类型定义与防御性归一化函数，零 Node/Electron/DOM 依赖，
 * 自动兼容 Proto3 JSON（Connect-Web）省略空数组与默认标量值的序列化行为（`incidents/0004`）。
 */

import type { ExternalMcpServerPreviewDto, ImportEnvRequirementDto, PluginInfoDto } from './manifest';

// ==============================
// 导出市场领域 DTO 类型
// ==============================

/** 已安装插件的市场来源锁定信息（对应 `.verdor-market.json`）。 */
export interface MarketPluginOriginDto {
  readonly sourceId: string;
  readonly listingId: string;
  readonly section: string;
  readonly kind: string;
  readonly installedVersion: string;
  readonly artifactTarget: string;
  readonly artifactSha256: string;
  readonly trustTier: string;
  readonly installedAt: string;
}

/** 市场源适用能力体系分类（`"verdor_plugin"` | `"agent_hub"` | `"hybrid"`，默认 `"hybrid"`）。 */
export type MarketSourceScope = 'verdor_plugin' | 'agent_hub' | 'hybrid';

/** 已订阅的市场源元数据摘要。 */
export interface MarketSourceInfoDto {
  readonly id: string;
  readonly name: string;
  readonly kind: 'http_api' | 'static_index';
  readonly url: string;
  readonly enabled: boolean;
  readonly builtin: boolean;
  readonly pinnedPubkeys: readonly string[];
  readonly authConfigured: boolean;
  readonly itemCount: number;
  readonly lastSyncedUnixMs: number;
  readonly lastError: string;
  readonly scope: MarketSourceScope;
}

/** 市场双区目录单条摘要（列表与卡片渲染载荷）。 */
export interface MarketListingSummaryDto {
  readonly sourceId: string;
  readonly listingId: string;
  readonly section: string;
  readonly kind: string;
  readonly displayName: string;
  readonly summary: string;
  readonly author: string;
  readonly categories: readonly string[];
  readonly tags: readonly string[];
  readonly trustTier: string;
  readonly verificationBadge: string;
  readonly latestVersion: string;
  readonly iconUrl: string;
  readonly installed: boolean;
  readonly installedPluginId: string;
  readonly installedVersion: string;
  readonly updateAvailable: boolean;
  readonly yanked: boolean;
  readonly compatOk: boolean;
  readonly compatNote: string;
  readonly updatedAt: string;
  readonly quickInstallable: boolean;
  readonly providesSummary: string;
}

/** 市场条目单个可分发资产规格。 */
export interface MarketArtifactSpecDto {
  readonly target: string;
  readonly format: string;
  readonly url: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly mirrorUrl: string;
}

/** 市场条目单个发行版本规格。 */
export interface MarketVersionSpecDto {
  readonly version: string;
  readonly publishedAt: string;
  readonly releaseNotes: string;
  readonly status: string;
  readonly minDaemonVersion: string;
  readonly minPluginProtocol: number;
  readonly artifacts: readonly MarketArtifactSpecDto[];
}

/** 市场条目完整详情（供 `Market RSide` 展示 `OVERVIEW.md` 与能力权限）。 */
export interface MarketListingDetailDto {
  readonly summary: MarketListingSummaryDto;
  readonly overviewMarkdown: string;
  readonly license: string;
  readonly homepage: string;
  readonly repository: string;
  readonly abilitiesProvides: readonly string[];
  readonly abilitiesUses: readonly string[];
  readonly permissions: readonly string[];
  readonly versions: readonly MarketVersionSpecDto[];
  readonly mcpServers: readonly ExternalMcpServerPreviewDto[];
  readonly envRequirements: readonly ImportEnvRequirementDto[];
  readonly advisorySeverity: string;
  readonly advisoryReason: string;
}

/** 安装前预审结果（目标平台选路、不可伪造风险等级与所需凭据）。 */
export interface MarketInspectionDto {
  readonly sourceId: string;
  readonly listingId: string;
  readonly suggestedPluginId: string;
  readonly displayName: string;
  readonly section: string;
  readonly kind: string;
  readonly version: string;
  readonly trustTier: string;
  readonly verificationBadge: string;
  readonly selectedArtifact?: MarketArtifactSpecDto;
  readonly permissions: readonly string[];
  readonly abilitiesProvides: readonly string[];
  readonly envRequirements: readonly ImportEnvRequirementDto[];
  readonly mcpServers: readonly ExternalMcpServerPreviewDto[];
  readonly requiresExecutionApproval: boolean;
  readonly compatWarnings: readonly string[];
  readonly idConflict: boolean;
  readonly existingPluginId: string;
}

/** 已安装市场包的更新与安全撤回（`yanked`）检查项。 */
export interface MarketUpdateEntryDto {
  readonly pluginId: string;
  readonly sourceId: string;
  readonly listingId: string;
  readonly installedVersion: string;
  readonly latestVersion: string;
  readonly updateAvailable: boolean;
  readonly yanked: boolean;
  readonly advisorySeverity: string;
  readonly advisoryReason: string;
}

// ==============================
// 导出请求与响应载荷类型
// ==============================

export interface ListMarketSourcesInput {
  readonly refresh?: boolean;
}

export interface ListMarketSourcesResult {
  readonly sources: readonly MarketSourceInfoDto[];
  readonly unimplemented?: boolean;
}

export interface UpsertMarketSourceInput {
  readonly id: string;
  readonly name: string;
  readonly kind: 'http_api' | 'static_index';
  readonly url: string;
  readonly enabled: boolean;
  readonly pinnedPubkeys?: readonly string[];
  readonly authToken?: string;
  readonly clearAuth?: boolean;
  readonly scope?: MarketSourceScope;
}

export interface RemoveMarketSourceInput {
  readonly id: string;
}

export interface RemoveMarketSourceResult {
  readonly removed: boolean;
  readonly id: string;
}

export interface SearchMarketInput {
  readonly sourceId?: string;
  readonly section?: string;
  readonly kind?: string;
  readonly trustTier?: string;
  readonly verificationBadge?: string;
  readonly category?: string;
  readonly query?: string;
  readonly sort?: string;
  readonly cursor?: string;
  readonly limit?: number;
}

export interface SearchMarketResult {
  readonly items: readonly MarketListingSummaryDto[];
  readonly nextCursor: string;
  readonly totalEstimate: number;
  readonly warnings: readonly string[];
  readonly unimplemented?: boolean;
}

export interface GetMarketItemInput {
  readonly sourceId: string;
  readonly listingId: string;
}

export interface InspectMarketItemInput {
  readonly sourceId: string;
  readonly listingId: string;
  readonly version?: string;
}

export interface InstallMarketItemInput {
  readonly sourceId: string;
  readonly listingId: string;
  readonly version?: string;
  readonly pluginId?: string;
  readonly expectedSha256: string;
  readonly approvedPermissions?: readonly string[];
  readonly approveExecution: boolean;
  readonly envValues?: Readonly<Record<string, string>>;
  readonly overwriteExisting?: boolean;
}

export interface InstallMarketItemResult {
  readonly plugin: PluginInfoDto;
  readonly inspection: MarketInspectionDto;
}

export interface CheckMarketUpdatesInput {
  readonly pluginIds?: readonly string[];
}

export interface CheckMarketUpdatesResult {
  readonly updates: readonly MarketUpdateEntryDto[];
  readonly warnings: readonly string[];
  readonly unimplemented?: boolean;
}

// ==============================
// 导出防御性归一化辅助函数
// ==============================

function asStr(v: unknown): string {
  return typeof v === 'string' ? v : v == null ? '' : String(v);
}

function asNum(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function asStrList(v: unknown): string[] {
  return Array.isArray(v) ? v.map(asStr).filter(Boolean) : [];
}

function normalizeMcpPreviews(raw: unknown): ExternalMcpServerPreviewDto[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    const m = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    return {
      id: asStr(m.id),
      name: asStr(m.name),
      transport: asStr(m.transport),
      command: asStr(m.command),
      args: Array.isArray(m.args) ? m.args.map(asStr) : [],
      url: asStr(m.url),
      hasStdioCommand: Boolean(m.hasStdioCommand),
    };
  });
}

function normalizeEnvReqs(raw: unknown): ImportEnvRequirementDto[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    const e = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    return {
      name: asStr(e.name),
      required: Boolean(e.required),
      defaultValue: asStr(e.defaultValue),
      isSet: Boolean(e.isSet),
      referencedBy: asStrList(e.referencedBy),
    };
  });
}

export function normalizeMarketPluginOrigin(raw: unknown): MarketPluginOriginDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    sourceId: asStr(r.sourceId),
    listingId: asStr(r.listingId),
    section: asStr(r.section),
    kind: asStr(r.kind),
    installedVersion: asStr(r.installedVersion),
    artifactTarget: asStr(r.artifactTarget),
    artifactSha256: asStr(r.artifactSha256),
    trustTier: asStr(r.trustTier),
    installedAt: asStr(r.installedAt),
  };
}

/**
 * 将原始市场源 `scope` 字段归一化为合法 {@link MarketSourceScope}。
 *
 * @remarks
 * 兼容旧版守护进程缺省或空串字段，一律温和回退为 `'hybrid'`。
 */
export function normalizeMarketSourceScope(raw?: string): MarketSourceScope {
  const normalized = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (normalized === 'verdor_plugin' || normalized === 'agent_hub' || normalized === 'hybrid') {
    return normalized;
  }
  return 'hybrid';
}

export function normalizeMarketSourceInfo(raw: unknown): MarketSourceInfoDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const kind = asStr(r.kind) === 'static_index' ? 'static_index' : 'http_api';
  return {
    id: asStr(r.id),
    name: asStr(r.name) || asStr(r.id),
    kind,
    url: asStr(r.url),
    enabled: Boolean(r.enabled),
    builtin: Boolean(r.builtin),
    pinnedPubkeys: asStrList(r.pinnedPubkeys),
    authConfigured: Boolean(r.authConfigured),
    itemCount: asNum(r.itemCount),
    lastSyncedUnixMs: asNum(r.lastSyncedUnixMs),
    lastError: asStr(r.lastError),
    scope: normalizeMarketSourceScope(asStr(r.scope)),
  };
}

export function normalizeMarketListingSummary(raw: unknown): MarketListingSummaryDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    sourceId: asStr(r.sourceId),
    listingId: asStr(r.listingId),
    section: asStr(r.section),
    kind: asStr(r.kind),
    displayName: asStr(r.displayName) || asStr(r.listingId),
    summary: asStr(r.summary),
    author: asStr(r.author),
    categories: asStrList(r.categories),
    tags: asStrList(r.tags),
    trustTier: asStr(r.trustTier) || 'T0',
    verificationBadge: asStr(r.verificationBadge) || 'community',
    latestVersion: asStr(r.latestVersion),
    iconUrl: asStr(r.iconUrl),
    installed: Boolean(r.installed),
    installedPluginId: asStr(r.installedPluginId),
    installedVersion: asStr(r.installedVersion),
    updateAvailable: Boolean(r.updateAvailable),
    yanked: Boolean(r.yanked),
    compatOk: r.compatOk === undefined ? true : Boolean(r.compatOk),
    compatNote: asStr(r.compatNote),
    updatedAt: asStr(r.updatedAt),
    quickInstallable: Boolean(r.quickInstallable),
    providesSummary: asStr(r.providesSummary),
  };
}

export function normalizeMarketArtifactSpec(raw: unknown): MarketArtifactSpecDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    target: asStr(r.target) || 'any',
    format: asStr(r.format),
    url: asStr(r.url),
    sha256: asStr(r.sha256),
    sizeBytes: asNum(r.sizeBytes),
    mirrorUrl: asStr(r.mirrorUrl),
  };
}

export function normalizeMarketVersionSpec(raw: unknown): MarketVersionSpecDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    version: asStr(r.version),
    publishedAt: asStr(r.publishedAt),
    releaseNotes: asStr(r.releaseNotes),
    status: asStr(r.status) || 'live',
    minDaemonVersion: asStr(r.minDaemonVersion),
    minPluginProtocol: asNum(r.minPluginProtocol),
    artifacts: Array.isArray(r.artifacts) ? r.artifacts.map(normalizeMarketArtifactSpec) : [],
  };
}

export function normalizeMarketListingDetail(raw: unknown): MarketListingDetailDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    summary: normalizeMarketListingSummary(r.summary),
    overviewMarkdown: asStr(r.overviewMarkdown),
    license: asStr(r.license),
    homepage: asStr(r.homepage),
    repository: asStr(r.repository),
    abilitiesProvides: asStrList(r.abilitiesProvides),
    abilitiesUses: asStrList(r.abilitiesUses),
    permissions: asStrList(r.permissions),
    versions: Array.isArray(r.versions) ? r.versions.map(normalizeMarketVersionSpec) : [],
    mcpServers: normalizeMcpPreviews(r.mcpServers),
    envRequirements: normalizeEnvReqs(r.envRequirements),
    advisorySeverity: asStr(r.advisorySeverity),
    advisoryReason: asStr(r.advisoryReason),
  };
}

export function normalizeMarketInspection(raw: unknown): MarketInspectionDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    sourceId: asStr(r.sourceId),
    listingId: asStr(r.listingId),
    suggestedPluginId: asStr(r.suggestedPluginId),
    displayName: asStr(r.displayName) || asStr(r.listingId),
    section: asStr(r.section),
    kind: asStr(r.kind),
    version: asStr(r.version),
    trustTier: asStr(r.trustTier) || 'T0',
    verificationBadge: asStr(r.verificationBadge) || 'community',
    ...(r.selectedArtifact && typeof r.selectedArtifact === 'object'
      ? { selectedArtifact: normalizeMarketArtifactSpec(r.selectedArtifact) }
      : {}),
    permissions: asStrList(r.permissions),
    abilitiesProvides: asStrList(r.abilitiesProvides),
    envRequirements: normalizeEnvReqs(r.envRequirements),
    mcpServers: normalizeMcpPreviews(r.mcpServers),
    requiresExecutionApproval: Boolean(r.requiresExecutionApproval),
    compatWarnings: asStrList(r.compatWarnings),
    idConflict: Boolean(r.idConflict),
    existingPluginId: asStr(r.existingPluginId),
  };
}

export function normalizeMarketUpdateEntry(raw: unknown): MarketUpdateEntryDto {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    pluginId: asStr(r.pluginId),
    sourceId: asStr(r.sourceId),
    listingId: asStr(r.listingId),
    installedVersion: asStr(r.installedVersion),
    latestVersion: asStr(r.latestVersion),
    updateAvailable: Boolean(r.updateAvailable),
    yanked: Boolean(r.yanked),
    advisorySeverity: asStr(r.advisorySeverity),
    advisoryReason: asStr(r.advisoryReason),
  };
}
