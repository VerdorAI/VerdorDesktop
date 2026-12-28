/**
 * `[Renderer]` 幽篁「市场」（Market）单机目标操作状态库（`design/0037`、`design/0085`）。
 *
 * @remarks
 * - 市场是强单机目标操作板块（`mode="target"`）：通过 `targetNodeId` 独立追踪当前安装与管理的目标设备
 *   （绝不允许 `'all'`），切换目标设备时仅重载该节点的已安装清单、市场源、更新与凭据状态，绝不断开多活池中的其余设备；
 * - 全部市场目录、插件安装/信任/卸载/凭据、MCP 服务与托管技能 RPC 严格经由 `getVerdorClient().forNode(targetNodeId)` 派发；
 * - 全部异步加载均维护 `(targetNodeKey, gen)` 单调代次守卫，防止快速切换目标设备或高频检索时旧回包污染状态（`incidents/0008`）。
 */

import { create } from 'zustand';
import {
  classifyPluginPermissionRisk,
  normalizeScanLocalSkillsResponse,
  normalizeSkillList,
  type CheckMarketUpdatesInput,
  type ExternalPluginInspectionDto,
  type GetPluginSecretStatusInput,
  type GetPluginSecretStatusResult,
  type GetPluginViewInput,
  type GetPluginViewResult,
  type ImportSkillInput,
  type ImportSkillResult,
  type InspectExternalPluginInput,
  type InstallExternalPluginInput,
  type InstallExternalPluginResult,
  type InstallMarketItemInput,
  type InstallMarketItemResult,
  type InvokePluginActionInput,
  type InvokePluginActionResult,
  type LocalSkillCandidateDto,
  type MarketInspectionDto,
  type MarketListingDetailDto,
  type MarketListingSummaryDto,
  type MarketSourceInfoDto,
  type MarketUpdateEntryDto,
  type McpServerSummaryDto,
  type PluginInfoDto,
  type ReadPluginBundleFileInput,
  type ReadPluginBundleFileResult,
  type ReadSkillContentInput,
  type ReadSkillContentResponse__Output,
  type ScanLocalExternalPluginsInput,
  type ScanLocalExternalPluginsResult,
  type SearchMarketInput,
  type SetExternalCapabilityDecisionInput,
  type SetExternalCapabilityDecisionResult,
  type SetPluginSecretsInput,
  type SetPluginSecretsResult,
  type SetPluginTrustInput,
  type SkillInfo__Output,
  type UninstallPluginInput,
  type UninstallPluginResult,
  type UpdateImportedPluginInput,
  type UpdateImportedPluginResult,
  type UpsertMarketSourceInput,
  type UpsertMcpServerInput,
} from '@shared/types/index';
import { presentError } from '@/lib/presentError';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from './connection.store';
import { usePluginStore } from './plugin.store';
import { maybeAutoOpenWindowOnPluginEnable } from './plugin/windowActions';

// ==============================
// 导出辅助类型与键构造器
// ==============================

/** 市场条目唯一复合键（`<sourceId>/<listingId>`）。 */
export function buildMarketItemKey(sourceId: string, listingId: string): string {
  return `${sourceId.trim()}/${listingId.trim()}`;
}

/** 技能预览缓存唯一复合键（`<scope>:<name>`）。 */
export function buildSkillPreviewKey(scope: string, name: string): string {
  return `${scope.trim() || 'any'}:${name.trim()}`;
}

/** 市场发现页双市场体系筛选枚举（`verdor_plugin` = Verdor 插件市场，`agent_plugin` = Claude/Codex 插件市场）。 */
export type MarketEcosystemFilter = 'all' | 'verdor_plugin' | 'agent_plugin' | 'agent_capability';

/** 统一「添加 / 导入」向导轨道枚举。 */
export type MarketAddTrack = 'verdor_plugin' | 'agent_capability';

/** 插件包内只读文档缓存键（`<pluginId>::<relPath>`）。 */
export function buildPluginBundleFileKey(pluginId: string, relPath = ''): string {
  return `${pluginId.trim()}::${relPath.trim()}`;
}

/** 市场状态库保留原始结构化错误对象或文案字符串。 */
export type MarketErrorValue = Error | string | null;

/** 卡片免配一键安装执行结果。 */
export interface QuickInstallMarketItemOutcome {
  readonly ok: boolean;
  readonly needsConfiguration?: boolean;
  readonly inspection?: MarketInspectionDto;
  readonly result?: InstallMarketItemResult;
  readonly error?: string;
  readonly errorCause?: Error | string;
}

/** 批量安全更新已安装市场项统计结果。 */
export interface BatchUpdateMarketItemsOutcome {
  readonly succeeded: number;
  readonly failed: number;
  readonly needsConfig: number;
}

/** 市场主视图导航分区枚举（`verdor` = Verdor 市场、`agent` = Claude/Codex 市场、`installed` = 已安装；向后兼容 `discover`/`sources`）。 */
export type MarketPrimaryView = 'verdor' | 'agent' | 'installed' | 'discover' | 'sources';

/** 市场「已安装」子页签枚举（清晰分离 Verdor 插件、Agent 完整插件、MCP 服务与独立技能）。 */
export type MarketInstalledTab = 'all' | 'plugins' | 'agent_plugins' | 'mcp' | 'skills';

/** 市场目录筛选条件快照。 */
export interface MarketDiscoverFilters {
  readonly query: string;
  readonly sourceId: string;
  readonly section: string;
  readonly kind: string;
  readonly trustTier: string;
  readonly verificationBadge: string;
  readonly sort: string;
}

/** 市场右侧详情抽屉（`Market RSide`）选中上下文联合类型。 */
export type MarketSelection =
  | { readonly kind: 'catalog'; readonly sourceId: string; readonly listingId: string }
  | { readonly kind: 'plugin'; readonly pluginId: string }
  | { readonly kind: 'mcp'; readonly name: string }
  | { readonly kind: 'mcp_create' }
  | { readonly kind: 'mcp_edit'; readonly name: string }
  | { readonly kind: 'skill'; readonly name: string; readonly scope: string; readonly path: string }
  | { readonly kind: 'source'; readonly sourceId: string }
  | { readonly kind: 'source_create' }
  | {
      readonly kind: 'add';
      readonly track?: MarketAddTrack;
      readonly agentSubTab?: 'mcp' | 'skill';
      readonly pluginSubTab?: 'scan' | 'git' | 'local';
    }
  | { readonly kind: 'sources' };

/** 单台设备的市场目录、更新、MCP 与技能快照缓存分桶。 */
export interface PerNodeMarketBucket {
  readonly sources: readonly MarketSourceInfoDto[];
  readonly sourcesUnimplemented: boolean;
  readonly items: readonly MarketListingSummaryDto[];
  readonly totalEstimate: number;
  readonly nextCursor: string;
  readonly searchWarnings: readonly string[];
  readonly searchUnimplemented: boolean;
  readonly detailByKey: Readonly<Record<string, MarketListingDetailDto>>;
  readonly updates: readonly MarketUpdateEntryDto[];
  readonly mcpServers: readonly McpServerSummaryDto[];
  readonly mcpUnsupported: boolean;
  readonly skills: readonly SkillInfo__Output[];
  readonly skillContentByKey: Readonly<Record<string, ReadSkillContentResponse__Output>>;
  readonly bundleFileByKey: Readonly<Record<string, ReadPluginBundleFileResult>>;
  readonly localSkillCandidates: readonly LocalSkillCandidateDto[];
  readonly localSkillsUnsupported: boolean;
}

/** 市场状态库契约。 */
export interface MarketStoreState {
  /** 当前市场单机操作目标设备 ID（恒为具体单台设备 ID 或 `null`，绝不为 `'all'`）。 */
  readonly targetNodeId: string | null;
  /** 左侧导览栏与中间主画布共享的当前选中详情上下文（`null` 表示显示发现/总览列表）。 */
  readonly activeSelection: MarketSelection | null;
  /** 按节点 ID 缓存的市场数据分桶（切机时保留快照，断连时按 `resetNode` 精准清理）。 */
  readonly byNode: Readonly<Record<string, PerNodeMarketBucket>>;

  // 市场源
  readonly sources: readonly MarketSourceInfoDto[];
  readonly sourcesLoading: boolean;
  readonly sourcesError: MarketErrorValue;
  readonly sourcesUnimplemented: boolean;

  // 发现目录
  readonly ecosystem: MarketEcosystemFilter;
  readonly filters: MarketDiscoverFilters;
  readonly items: readonly MarketListingSummaryDto[];
  readonly totalEstimate: number;
  readonly nextCursor: string;
  readonly searchLoading: boolean;
  readonly searchError: MarketErrorValue;
  readonly searchWarnings: readonly string[];
  readonly searchUnimplemented: boolean;

  // 详情与安装预审
  readonly detailByKey: Readonly<Record<string, MarketListingDetailDto>>;
  readonly detailLoadingKey: string | null;
  readonly detailError: MarketErrorValue;
  readonly inspection: MarketInspectionDto | null;
  readonly inspectLoading: boolean;
  readonly inspectError: MarketErrorValue;
  readonly installing: boolean;
  readonly quickInstallingKey: string | null;

  // 更新通告
  readonly updates: readonly MarketUpdateEntryDto[];
  readonly updatesChecking: boolean;
  readonly batchUpdating: boolean;

  // 已安装 MCP 服务实时状态
  readonly mcpServers: readonly McpServerSummaryDto[];
  readonly mcpLoading: boolean;
  readonly mcpError: MarketErrorValue;
  readonly mcpUnsupported: boolean;
  readonly reconnectingMcpName: string | null;

  // 已安装托管技能与只读预览
  readonly skills: readonly SkillInfo__Output[];
  readonly skillsLoading: boolean;
  readonly skillsError: MarketErrorValue;
  readonly skillContentByKey: Readonly<Record<string, ReadSkillContentResponse__Output>>;
  readonly skillContentLoadingKey: string | null;
  readonly skillContentError: MarketErrorValue;

  // 已安装插件包内文档只读预览（README.md / SKILL.md / commands/*.md / agents/*.md）
  readonly bundleFileByKey: Readonly<Record<string, ReadPluginBundleFileResult>>;
  readonly bundleFileLoadingKey: string | null;
  readonly bundleFileError: MarketErrorValue;

  // 本机技能扫描与安全导入
  readonly localSkillCandidates: readonly LocalSkillCandidateDto[];
  readonly localSkillsScanning: boolean;
  readonly localSkillsError: MarketErrorValue;
  readonly localSkillsUnsupported: boolean;
  readonly importingSkill: boolean;

  // 动作
  /** 切换市场单机操作目标设备并重载该设备的插件、市场源、更新、MCP 与技能状态（绝不断开其他设备）。 */
  setTargetNodeId: (
    nodeId: string,
    options?: { readonly workspaceRoot?: string; readonly reload?: boolean },
  ) => Promise<void>;
  setActiveSelection: (next: MarketSelection | null) => void;
  setEcosystem: (eco: MarketEcosystemFilter) => void;
  setFilters: (patch: Partial<MarketDiscoverFilters>) => void;
  resetFilters: () => void;
  loadSources: (refresh?: boolean) => Promise<void>;
  upsertSource: (input: UpsertMarketSourceInput) => Promise<MarketSourceInfoDto>;
  removeSource: (id: string) => Promise<boolean>;
  searchCatalog: (override?: Partial<SearchMarketInput>) => Promise<void>;
  loadItemDetail: (sourceId: string, listingId: string, force?: boolean) => Promise<MarketListingDetailDto | null>;
  inspectItem: (sourceId: string, listingId: string, version?: string) => Promise<MarketInspectionDto | null>;
  clearInspection: () => void;
  installItem: (input: InstallMarketItemInput, workspaceRoot?: string) => Promise<InstallMarketItemResult>;
  quickInstallItem: (
    sourceId: string,
    listingId: string,
    workspaceRoot?: string,
  ) => Promise<QuickInstallMarketItemOutcome>;
  checkUpdates: (req?: CheckMarketUpdatesInput) => Promise<void>;
  updateAllInstalled: (workspaceRoot?: string) => Promise<BatchUpdateMarketItemsOutcome>;

  loadMcpServers: () => Promise<void>;
  upsertMcpServer: (input: UpsertMcpServerInput) => Promise<McpServerSummaryDto>;
  deleteMcpServer: (name: string) => Promise<boolean>;
  setMcpServerEnabled: (name: string, enabled: boolean) => Promise<McpServerSummaryDto>;
  reconnectMcpServer: (name: string) => Promise<McpServerSummaryDto>;

  loadSkills: (workspaceRoot?: string) => Promise<void>;
  loadSkillContent: (req: ReadSkillContentInput, force?: boolean) => Promise<ReadSkillContentResponse__Output | null>;
  loadPluginBundleFile: (
    req: ReadPluginBundleFileInput,
    force?: boolean,
  ) => Promise<ReadPluginBundleFileResult | null>;
  scanLocalSkills: (workspaceRoot?: string) => Promise<void>;
  importSkill: (input: ImportSkillInput) => Promise<ImportSkillResult>;

  // 定向走 targetNodeId 的插件治理 RPC（避免受主工作台 focusedNodeId 串机影响）
  setTargetPluginTrust: (params: SetPluginTrustInput) => Promise<PluginInfoDto | null>;
  uninstallTargetPlugin: (
    req: UninstallPluginInput,
    workspaceRoot?: string,
  ) => Promise<UninstallPluginResult>;
  updateTargetImportedPlugin: (
    req: UpdateImportedPluginInput,
    workspaceRoot?: string,
  ) => Promise<UpdateImportedPluginResult>;
  getTargetPluginSecretStatus: (
    req: GetPluginSecretStatusInput,
  ) => Promise<GetPluginSecretStatusResult>;
  setTargetPluginSecrets: (req: SetPluginSecretsInput) => Promise<SetPluginSecretsResult>;
  getTargetPluginView: (req: GetPluginViewInput) => Promise<GetPluginViewResult | null>;
  invokeTargetPluginAction: (
    req: InvokePluginActionInput,
  ) => Promise<InvokePluginActionResult | null>;
  scanTargetLocalExternalPlugins: (
    req?: ScanLocalExternalPluginsInput,
  ) => Promise<ScanLocalExternalPluginsResult>;
  inspectTargetExternalPlugin: (
    req: InspectExternalPluginInput,
  ) => Promise<ExternalPluginInspectionDto>;
  installTargetExternalPlugin: (
    req: InstallExternalPluginInput,
    workspaceRoot?: string,
  ) => Promise<InstallExternalPluginResult>;
  /** 在目标设备上持久化只读外部发现能力（插件/MCP/技能/本机市场源）的确认启用或幽篁侧停用决策（`design/0087`）。 */
  setTargetExternalCapabilityDecision: (
    req: SetExternalCapabilityDecisionInput,
    workspaceRoot?: string,
  ) => Promise<SetExternalCapabilityDecisionResult>;

  /** 单台设备断连时仅清除该设备的市场缓存，绝不影响其余在线设备。 */
  resetNode: (nodeId: string) => void;
  reset: () => void;
}

// ==============================
// 私有代次计数器、分桶快照与定向客户端辅助
// ==============================

const DEFAULT_FILTERS: MarketDiscoverFilters = Object.freeze({
  query: '',
  sourceId: '',
  section: '',
  kind: '',
  trustTier: '',
  verificationBadge: '',
  sort: 'featured',
});

let sourcesGen = 0;
let searchGen = 0;
let detailGen = 0;
let inspectGen = 0;
let updatesGen = 0;
let mcpGen = 0;
let skillsGen = 0;
let skillContentGen = 0;
let bundleFileGen = 0;
let localSkillsGen = 0;
let marketResetGen = 0;

function createEmptyMarketBucket(): PerNodeMarketBucket {
  return {
    sources: [],
    sourcesUnimplemented: false,
    items: [],
    totalEstimate: 0,
    nextCursor: '',
    searchWarnings: [],
    searchUnimplemented: false,
    detailByKey: {},
    updates: [],
    mcpServers: [],
    mcpUnsupported: false,
    skills: [],
    skillContentByKey: {},
    bundleFileByKey: {},
    localSkillCandidates: [],
    localSkillsUnsupported: false,
  };
}

function snapshotActiveMarketBucket(state: MarketStoreState): PerNodeMarketBucket {
  return {
    sources: state.sources,
    sourcesUnimplemented: state.sourcesUnimplemented,
    items: state.items,
    totalEstimate: state.totalEstimate,
    nextCursor: state.nextCursor,
    searchWarnings: state.searchWarnings,
    searchUnimplemented: state.searchUnimplemented,
    detailByKey: state.detailByKey,
    updates: state.updates,
    mcpServers: state.mcpServers,
    mcpUnsupported: state.mcpUnsupported,
    skills: state.skills,
    skillContentByKey: state.skillContentByKey,
    bundleFileByKey: state.bundleFileByKey,
    localSkillCandidates: state.localSkillCandidates,
    localSkillsUnsupported: state.localSkillsUnsupported,
  };
}

function resolveNodeKey(state?: Pick<MarketStoreState, 'targetNodeId'>): string {
  const explicitTarget = state?.targetNodeId?.trim();
  if (explicitTarget && explicitTarget !== 'all') {
    return explicitTarget;
  }
  const conn = useConnectionStore.getState();
  return conn.focusedNodeId || conn.activeNodeId || conn.connection.endpointAddress || 'default';
}

function getScopedMarketClient(nodeKey: string) {
  const baseClient = getVerdorClient();
  const clean = nodeKey.trim();
  if (clean && clean !== 'default' && clean !== 'all' && typeof baseClient.forNode === 'function') {
    return baseClient.forNode(clean);
  }
  return baseClient;
}

function toMarketError(err: unknown): Error | string {
  return err instanceof Error ? err : String(err ?? '');
}

function isUnimplementedError(error: unknown): boolean {
  if (error && typeof error === 'object') {
    const errObj = error as {
      errorReason?: unknown;
      grpcCode?: unknown;
      code?: unknown;
      rawCode?: unknown;
    };
    if (typeof errObj.errorReason === 'string' && errObj.errorReason.trim().length > 0) {
      return errObj.errorReason.trim().toUpperCase() === 'UNSUPPORTED';
    }
    if (errObj.grpcCode === 12 || errObj.code === 12) return true;
    if (typeof errObj.grpcCode === 'number' && errObj.grpcCode !== 12) return false;
    for (const candidate of [errObj.code, errObj.rawCode]) {
      if (typeof candidate === 'string' && candidate.trim().toLowerCase() === 'unimplemented') {
        return true;
      }
    }
  }
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return (
    /\bUNIMPLEMENTED\b/i.test(msg) ||
    /\bHTTP\s*501\b/i.test(msg) ||
    /\bunknown\s+(?:service|method)\b/i.test(msg)
  );
}

function bumpAllMarketGens(): void {
  sourcesGen += 1;
  searchGen += 1;
  detailGen += 1;
  inspectGen += 1;
  updatesGen += 1;
  mcpGen += 1;
  skillsGen += 1;
  skillContentGen += 1;
  bundleFileGen += 1;
  localSkillsGen += 1;
}

function getTargetInstalledPlugins(nodeKey: string): readonly PluginInfoDto[] {
  const pluginState = usePluginStore.getState();
  if (nodeKey && nodeKey !== 'default' && pluginState.byNode[nodeKey]) {
    return pluginState.byNode[nodeKey].plugins;
  }
  return pluginState.plugins;
}

// ==============================
// 导出 Market Store 实例
// ==============================

/** `[Renderer]` 管理单机目标设备插件市场、MCP 服务与托管技能安装更新的 Zustand Store（`design/0037`、`design/0085`、`design/0087`）。 */
export const useMarketStore = create<MarketStoreState>((set, get) => {
  const refreshTargetPlugins = async (workspaceRoot = '', explicitNodeKey?: string) => {
    const targetKey = explicitNodeKey ?? resolveNodeKey(get());
    await usePluginStore
      .getState()
      .refreshPlugins(workspaceRoot, targetKey !== 'default' ? targetKey : undefined);
  };

  return {
    targetNodeId: null,
    activeSelection: null,
    byNode: {},

    sources: [],
    sourcesLoading: false,
    sourcesError: null,
    sourcesUnimplemented: false,

    ecosystem: 'all',
    filters: { ...DEFAULT_FILTERS },
    items: [],
    totalEstimate: 0,
    nextCursor: '',
    searchLoading: false,
    searchError: null,
    searchWarnings: [],
    searchUnimplemented: false,

    detailByKey: {},
    detailLoadingKey: null,
    detailError: null,
    inspection: null,
    inspectLoading: false,
    inspectError: null,
    installing: false,
    quickInstallingKey: null,

    updates: [],
    updatesChecking: false,
    batchUpdating: false,

    mcpServers: [],
    mcpLoading: false,
    mcpError: null,
    mcpUnsupported: false,
    reconnectingMcpName: null,

    skills: [],
    skillsLoading: false,
    skillsError: null,
    skillContentByKey: {},
    skillContentLoadingKey: null,
    skillContentError: null,

    bundleFileByKey: {},
    bundleFileLoadingKey: null,
    bundleFileError: null,

    localSkillCandidates: [],
    localSkillsScanning: false,
    localSkillsError: null,
    localSkillsUnsupported: false,
    importingSkill: false,

    setTargetNodeId: async (rawNodeId, options) => {
      const trimmed = rawNodeId.trim();
      const nextNodeId =
        trimmed && trimmed !== 'all'
          ? trimmed
          : useConnectionStore.getState().getPreferredTargetNodeId();
      if (!nextNodeId || nextNodeId === 'all') return;

      const prevState = get();
      const prevTargetKey = prevState.targetNodeId?.trim() || null;
      const shouldReload = options?.reload !== false;
      const workspaceRoot = options?.workspaceRoot ?? '';

      if (prevTargetKey !== nextNodeId) {
        bumpAllMarketGens();
        set((prev) => {
          const nextByNode: Record<string, PerNodeMarketBucket> = { ...prev.byNode };
          if (prevTargetKey) {
            nextByNode[prevTargetKey] = snapshotActiveMarketBucket(prev);
          }
          const restored = nextByNode[nextNodeId] ?? createEmptyMarketBucket();
          return {
            targetNodeId: nextNodeId,
            byNode: nextByNode,
            sources: restored.sources,
            sourcesLoading: false,
            sourcesError: null,
            sourcesUnimplemented: restored.sourcesUnimplemented,
            items: restored.items,
            totalEstimate: restored.totalEstimate,
            nextCursor: restored.nextCursor,
            searchLoading: false,
            searchError: null,
            searchWarnings: restored.searchWarnings,
            searchUnimplemented: restored.searchUnimplemented,
            detailByKey: restored.detailByKey,
            detailLoadingKey: null,
            detailError: null,
            inspection: null,
            inspectLoading: false,
            inspectError: null,
            installing: false,
            quickInstallingKey: null,
            updates: restored.updates,
            updatesChecking: false,
            batchUpdating: false,
            mcpServers: restored.mcpServers,
            mcpLoading: false,
            mcpError: null,
            mcpUnsupported: restored.mcpUnsupported,
            reconnectingMcpName: null,
            skills: restored.skills,
            skillsLoading: false,
            skillsError: null,
            skillContentByKey: restored.skillContentByKey,
            skillContentLoadingKey: null,
            skillContentError: null,
            bundleFileByKey: restored.bundleFileByKey,
            bundleFileLoadingKey: null,
            bundleFileError: null,
            localSkillCandidates: restored.localSkillCandidates,
            localSkillsScanning: false,
            localSkillsError: null,
            localSkillsUnsupported: restored.localSkillsUnsupported,
            importingSkill: false,
          };
        });
      }

      if (shouldReload) {
        await Promise.allSettled([
          get().loadSources(false),
          refreshTargetPlugins(workspaceRoot, nextNodeId),
          get().loadMcpServers(),
          get().loadSkills(workspaceRoot),
          get().checkUpdates(),
        ]);
      }
    },

    setActiveSelection: (next) => {
      set({ activeSelection: next });
    },

    setEcosystem: (eco) => {
      const nextSection =
        eco === 'verdor_plugin'
          ? 'plugins'
          : eco === 'agent_plugin'
            ? 'agent_plugins'
            : eco === 'agent_capability'
              ? 'mcp_skills'
              : '';
      set((prev) => ({
        ecosystem: eco,
        filters: {
          ...prev.filters,
          section: nextSection,
          kind: '',
          sourceId: '',
        },
      }));
    },

    setFilters: (patch) => {
      set((prev) => ({
        filters: { ...prev.filters, ...patch },
      }));
    },

    resetFilters: () => {
      set({ ecosystem: 'all', filters: { ...DEFAULT_FILTERS } });
    },

    loadSources: async (refresh = false) => {
      const expectedNode = resolveNodeKey(get());
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.listMarketSources !== 'function') {
        set({ sources: [], sourcesLoading: false, sourcesError: null, sourcesUnimplemented: true });
        return;
      }
      const gen = ++sourcesGen;
      set({ sourcesLoading: true, sourcesError: null });
      try {
        const res = await client.listMarketSources({ refresh });
        if (gen !== sourcesGen || resolveNodeKey(get()) !== expectedNode) return;
        set((prev) => ({
          sources: [...res.sources],
          sourcesLoading: false,
          sourcesError: null,
          sourcesUnimplemented: Boolean(res.unimplemented),
          byNode: {
            ...prev.byNode,
            [expectedNode]: {
              ...snapshotActiveMarketBucket(prev),
              sources: [...res.sources],
              sourcesUnimplemented: Boolean(res.unimplemented),
            },
          },
        }));
      } catch (err) {
        if (gen !== sourcesGen || resolveNodeKey(get()) !== expectedNode) return;
        if (isUnimplementedError(err)) {
          set({
            sources: [],
            sourcesLoading: false,
            sourcesError: null,
            sourcesUnimplemented: true,
          });
        } else {
          set({
            sourcesLoading: false,
            sourcesError: toMarketError(err),
            sourcesUnimplemented: false,
          });
        }
      }
    },

    upsertSource: async (input) => {
      const expectedNode = resolveNodeKey(get());
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.upsertMarketSource !== 'function') {
        throw new Error('当前连接的设备服务暂不支持管理市场源');
      }
      const updated = await client.upsertMarketSource(input);
      if (resolveNodeKey(get()) === expectedNode) {
        await get().loadSources(true);
        void get().searchCatalog();
      }
      return updated;
    },

    removeSource: async (id) => {
      const expectedNode = resolveNodeKey(get());
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.removeMarketSource !== 'function') {
        throw new Error('当前连接的设备服务暂不支持移除市场源');
      }
      const res = await client.removeMarketSource({ id });
      if (resolveNodeKey(get()) === expectedNode) {
        await get().loadSources(false);
        void get().searchCatalog();
      }
      return res.removed;
    },

    searchCatalog: async (override) => {
      const expectedNode = resolveNodeKey(get());
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.searchMarket !== 'function') {
        set({
          items: [],
          totalEstimate: 0,
          nextCursor: '',
          searchLoading: false,
          searchError: null,
          searchWarnings: [],
          searchUnimplemented: true,
        });
        return;
      }
      const gen = ++searchGen;
      const current = get().filters;
      const req: SearchMarketInput = {
        sourceId: override?.sourceId ?? current.sourceId,
        section: override?.section ?? current.section,
        kind: override?.kind ?? current.kind,
        trustTier: override?.trustTier ?? current.trustTier,
        verificationBadge: override?.verificationBadge ?? current.verificationBadge,
        query: override?.query ?? current.query,
        sort: override?.sort ?? current.sort,
        cursor: override?.cursor ?? '',
        limit: override?.limit ?? 48,
      };
      set({ searchLoading: true, searchError: null });
      try {
        const res = await client.searchMarket(req);
        if (gen !== searchGen || resolveNodeKey(get()) !== expectedNode) return;
        set((prev) => ({
          items: [...res.items],
          totalEstimate: res.totalEstimate,
          nextCursor: res.nextCursor,
          searchWarnings: [...res.warnings],
          searchLoading: false,
          searchError: null,
          searchUnimplemented: Boolean(res.unimplemented),
          byNode: {
            ...prev.byNode,
            [expectedNode]: {
              ...snapshotActiveMarketBucket(prev),
              items: [...res.items],
              totalEstimate: res.totalEstimate,
              nextCursor: res.nextCursor,
              searchWarnings: [...res.warnings],
              searchUnimplemented: Boolean(res.unimplemented),
            },
          },
        }));
      } catch (err) {
        if (gen !== searchGen || resolveNodeKey(get()) !== expectedNode) return;
        if (isUnimplementedError(err)) {
          set({
            items: [],
            totalEstimate: 0,
            nextCursor: '',
            searchWarnings: [],
            searchLoading: false,
            searchError: null,
            searchUnimplemented: true,
          });
        } else {
          set({
            searchLoading: false,
            searchError: toMarketError(err),
            searchUnimplemented: false,
          });
        }
      }
    },

    loadItemDetail: async (sourceId, listingId, force = false) => {
      const key = buildMarketItemKey(sourceId, listingId);
      const existing = get().detailByKey[key];
      if (existing && !force) {
        set({ detailError: null });
        return existing;
      }
      const expectedNode = resolveNodeKey(get());
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.getMarketItem !== 'function') {
        set({ detailError: '当前连接的设备服务暂不支持查看市场条目详情' });
        return null;
      }
      const gen = ++detailGen;
      set({ detailLoadingKey: key, detailError: null });
      try {
        const detail = await client.getMarketItem({ sourceId, listingId });
        if (gen !== detailGen || resolveNodeKey(get()) !== expectedNode) return null;
        set((prev) => ({
          detailByKey: { ...prev.detailByKey, [key]: detail },
          detailLoadingKey: prev.detailLoadingKey === key ? null : prev.detailLoadingKey,
          detailError: null,
        }));
        return detail;
      } catch (err) {
        if (gen !== detailGen || resolveNodeKey(get()) !== expectedNode) return null;
        set((prev) => ({
          detailLoadingKey: prev.detailLoadingKey === key ? null : prev.detailLoadingKey,
          detailError: toMarketError(err),
        }));
        return null;
      }
    },

    inspectItem: async (sourceId, listingId, version = '') => {
      const expectedNode = resolveNodeKey(get());
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.inspectMarketItem !== 'function') {
        set({ inspectError: '当前连接的设备服务暂不支持安装预审' });
        return null;
      }
      const gen = ++inspectGen;
      set({ inspectLoading: true, inspectError: null, inspection: null });
      try {
        const inspection = await client.inspectMarketItem({ sourceId, listingId, version });
        if (gen !== inspectGen || resolveNodeKey(get()) !== expectedNode) return null;
        set({ inspection, inspectLoading: false, inspectError: null });
        return inspection;
      } catch (err) {
        if (gen !== inspectGen || resolveNodeKey(get()) !== expectedNode) return null;
        set({
          inspectLoading: false,
          inspectError: toMarketError(err),
        });
        return null;
      }
    },

    clearInspection: () => {
      inspectGen += 1;
      set({ inspection: null, inspectLoading: false, inspectError: null });
    },

    installItem: async (input, workspaceRoot = '') => {
      const expectedNode = resolveNodeKey(get());
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.installMarketItem !== 'function') {
        throw new Error('当前连接的设备服务暂不支持从市场安装扩展');
      }
      const resetAtStart = marketResetGen;
      const isSameContext = () =>
        marketResetGen === resetAtStart && resolveNodeKey(get()) === expectedNode;
      set({ installing: true });
      try {
        const result = await client.installMarketItem(input);
        if (!isSameContext()) return result;
        set({ installing: false, inspection: null, inspectError: null });
        await Promise.allSettled([
          refreshTargetPlugins(workspaceRoot, expectedNode),
          get().loadMcpServers(),
          get().loadSkills(workspaceRoot),
          get().searchCatalog(),
          get().checkUpdates(),
        ]);
        return result;
      } catch (err) {
        if (isSameContext()) {
          set({ installing: false });
        }
        throw err;
      }
    },

    quickInstallItem: async (sourceId, listingId, workspaceRoot = '') => {
      const key = buildMarketItemKey(sourceId, listingId);
      const expectedNode = resolveNodeKey(get());
      const resetAtStart = marketResetGen;
      const isSameContext = () =>
        marketResetGen === resetAtStart && resolveNodeKey(get()) === expectedNode;
      set({ quickInstallingKey: key });
      try {
        const inspection = await get().inspectItem(sourceId, listingId);
        if (!isSameContext()) {
          return { ok: false, error: '已切换目标设备，安装已取消' };
        }
        if (!inspection) {
          const cause = get().inspectError || '安装前安全预审失败';
          return {
            ok: false,
            errorCause: cause,
            error: presentError(cause, '安装前安全预审失败').message,
          };
        }

        // SECURITY REDLINE #2: 必须先预审拿到 expectedSha256，并验证免本机执行审批、
        // 零必填环境变量且兼容未撤回，否则严禁静默安装，强制回退至配置确认抽屉。
        const state = get();
        const summary =
          state.items.find(
            (item) => item.sourceId === sourceId && item.listingId === listingId,
          ) ?? state.detailByKey[key]?.summary;
        const updateEntry = state.updates.find(
          (entry) => entry.sourceId === sourceId && entry.listingId === listingId,
        );
        const yanked = Boolean(summary?.yanked || updateEntry?.yanked);
        const compatOk =
          (summary ? summary.compatOk : true) && inspection.compatWarnings.length === 0;
        const hasRequiredEnv = inspection.envRequirements.some((env) => env.required);
        const hasSensitivePerms = inspection.permissions.some(
          (perm) => classifyPluginPermissionRisk(perm) !== 'standard',
        );

        if (
          inspection.requiresExecutionApproval ||
          hasRequiredEnv ||
          hasSensitivePerms ||
          !compatOk ||
          yanked ||
          inspection.idConflict
        ) {
          return {
            ok: false,
            needsConfiguration: true,
            inspection,
          };
        }

        const result = await get().installItem(
          {
            sourceId,
            listingId,
            expectedSha256: inspection.selectedArtifact?.sha256 ?? '',
            approvedPermissions: inspection.permissions.filter(
              (perm) => classifyPluginPermissionRisk(perm) === 'standard',
            ),
            approveExecution: false,
            envValues: {},
          },
          workspaceRoot,
        );
        return { ok: true, result };
      } catch (err) {
        const cause = toMarketError(err);
        return {
          ok: false,
          errorCause: cause,
          error: presentError(cause).message,
        };
      } finally {
        if (isSameContext() && get().quickInstallingKey === key) {
          set({ quickInstallingKey: null });
        }
      }
    },

    checkUpdates: async (req) => {
      const expectedNode = resolveNodeKey(get());
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.checkMarketUpdates !== 'function') {
        set({ updates: [], updatesChecking: false });
        return;
      }
      const gen = ++updatesGen;
      set({ updatesChecking: true });
      try {
        const res = await client.checkMarketUpdates(req);
        if (gen !== updatesGen || resolveNodeKey(get()) !== expectedNode) return;
        set((prev) => ({
          updates: [...res.updates],
          updatesChecking: false,
          byNode: {
            ...prev.byNode,
            [expectedNode]: {
              ...snapshotActiveMarketBucket(prev),
              updates: [...res.updates],
            },
          },
        }));
      } catch {
        if (gen !== updatesGen || resolveNodeKey(get()) !== expectedNode) return;
        set({ updatesChecking: false });
      }
    },

    updateAllInstalled: async (workspaceRoot = '') => {
      const expectedNode = resolveNodeKey(get());
      const client = getScopedMarketClient(expectedNode);
      if (
        typeof client.inspectMarketItem !== 'function' ||
        typeof client.installMarketItem !== 'function'
      ) {
        return { succeeded: 0, failed: 0, needsConfig: 0 };
      }
      const targets = get().updates.filter((entry) => entry.updateAvailable);
      if (targets.length === 0) {
        return { succeeded: 0, failed: 0, needsConfig: 0 };
      }
      const resetAtStart = marketResetGen;
      const isSameContext = () =>
        marketResetGen === resetAtStart && resolveNodeKey(get()) === expectedNode;
      set({ batchUpdating: true });
      let succeeded = 0;
      let failed = 0;
      let needsConfig = 0;
      try {
        const installedPlugins = getTargetInstalledPlugins(expectedNode);
        for (const entry of targets) {
          if (!isSameContext()) break;
          if (entry.yanked) {
            needsConfig += 1;
            continue;
          }
          try {
            const inspection = await client.inspectMarketItem({
              sourceId: entry.sourceId,
              listingId: entry.listingId,
              version: entry.latestVersion,
            });
            if (!isSameContext()) break;
            const hasMissingRequiredEnv = inspection.envRequirements.some(
              (env) => env.required && !env.isSet,
            );
            const compatOk = inspection.compatWarnings.length === 0;
            const existingPlugin = installedPlugins.find(
              (p) => p.pluginId === (entry.pluginId || inspection.suggestedPluginId),
            );
            const existingGranted = new Set(existingPlugin?.grantedPermissions ?? []);
            const hasNewSensitivePerms = inspection.permissions.some(
              (perm) =>
                classifyPluginPermissionRisk(perm) !== 'standard' && !existingGranted.has(perm),
            );
            if (
              inspection.requiresExecutionApproval ||
              hasMissingRequiredEnv ||
              hasNewSensitivePerms ||
              !compatOk ||
              inspection.idConflict
            ) {
              needsConfig += 1;
              continue;
            }
            const preservedPermissions = existingPlugin
              ? inspection.permissions.filter(
                  (perm) =>
                    existingGranted.has(perm) || classifyPluginPermissionRisk(perm) === 'standard',
                )
              : inspection.permissions.filter(
                  (perm) => classifyPluginPermissionRisk(perm) === 'standard',
                );
            await client.installMarketItem({
              sourceId: entry.sourceId,
              listingId: entry.listingId,
              version: entry.latestVersion,
              pluginId: entry.pluginId || inspection.suggestedPluginId,
              expectedSha256: inspection.selectedArtifact?.sha256 ?? '',
              approvedPermissions: preservedPermissions,
              approveExecution: false,
              envValues: {},
              overwriteExisting: true,
            });
            succeeded += 1;
          } catch {
            failed += 1;
          }
        }
        if (isSameContext()) {
          await Promise.allSettled([
            refreshTargetPlugins(workspaceRoot, expectedNode),
            get().loadMcpServers(),
            get().loadSkills(workspaceRoot),
            get().searchCatalog(),
            get().checkUpdates(),
          ]);
        }
        return { succeeded, failed, needsConfig };
      } finally {
        if (isSameContext()) {
          set({ batchUpdating: false });
        }
      }
    },

    loadMcpServers: async () => {
      const expectedNode = resolveNodeKey(get());
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.listMcpServers !== 'function') {
        set({ mcpServers: [], mcpLoading: false, mcpError: null, mcpUnsupported: true });
        return;
      }
      const gen = ++mcpGen;
      set({ mcpLoading: true, mcpError: null, mcpUnsupported: false });
      try {
        const servers = await client.listMcpServers();
        if (gen !== mcpGen || resolveNodeKey(get()) !== expectedNode) return;
        set((prev) => ({
          mcpServers: [...servers],
          mcpLoading: false,
          mcpError: null,
          mcpUnsupported: false,
          byNode: {
            ...prev.byNode,
            [expectedNode]: {
              ...snapshotActiveMarketBucket(prev),
              mcpServers: [...servers],
              mcpUnsupported: false,
            },
          },
        }));
      } catch (err) {
        if (gen !== mcpGen || resolveNodeKey(get()) !== expectedNode) return;
        if (isUnimplementedError(err)) {
          set({ mcpServers: [], mcpLoading: false, mcpError: null, mcpUnsupported: true });
        } else {
          set({
            mcpLoading: false,
            mcpError: toMarketError(err),
          });
        }
      }
    },

    upsertMcpServer: async (input) => {
      const expectedNode = resolveNodeKey(get());
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.upsertMcpServer !== 'function') {
        throw new Error('当前连接的设备服务暂不支持编辑 MCP 服务');
      }
      const resetAtStart = marketResetGen;
      const saved = await client.upsertMcpServer(input);
      if (marketResetGen === resetAtStart && resolveNodeKey(get()) === expectedNode) {
        await get().loadMcpServers();
        if (useConnectionStore.getState().focusedNodeId === expectedNode) {
          void useConnectionStore.getState().refreshConfigSummary().catch(() => {});
        }
      }
      return saved;
    },

    deleteMcpServer: async (name) => {
      const expectedNode = resolveNodeKey(get());
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.deleteMcpServer !== 'function') {
        throw new Error('当前连接的设备服务暂不支持删除 MCP 服务');
      }
      const resetAtStart = marketResetGen;
      const res = await client.deleteMcpServer({ name });
      if (marketResetGen === resetAtStart && resolveNodeKey(get()) === expectedNode) {
        await get().loadMcpServers();
        if (useConnectionStore.getState().focusedNodeId === expectedNode) {
          void useConnectionStore.getState().refreshConfigSummary().catch(() => {});
        }
      }
      return res.deleted;
    },

    setMcpServerEnabled: async (name, enabled) => {
      const expectedNode = resolveNodeKey(get());
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.setMcpServerEnabled !== 'function') {
        throw new Error('当前连接的设备服务暂不支持启停 MCP 服务');
      }
      const resetAtStart = marketResetGen;
      const updated = await client.setMcpServerEnabled({ name, enabled });
      if (marketResetGen === resetAtStart && resolveNodeKey(get()) === expectedNode) {
        await get().loadMcpServers();
        if (useConnectionStore.getState().focusedNodeId === expectedNode) {
          void useConnectionStore.getState().refreshConfigSummary().catch(() => {});
        }
      }
      return updated;
    },

    reconnectMcpServer: async (name) => {
      const expectedNode = resolveNodeKey(get());
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.reconnectMcpServer !== 'function') {
        throw new Error('当前连接的设备服务暂不支持重连 MCP 服务');
      }
      const resetAtStart = marketResetGen;
      const isSameContext = () =>
        marketResetGen === resetAtStart && resolveNodeKey(get()) === expectedNode;
      set({ reconnectingMcpName: name, mcpError: null });
      try {
        const updated = await client.reconnectMcpServer(name);
        if (isSameContext()) {
          await get().loadMcpServers();
        }
        return updated;
      } finally {
        if (isSameContext() && get().reconnectingMcpName === name) {
          set({ reconnectingMcpName: null });
        }
      }
    },

    loadSkills: async (workspaceRoot = '') => {
      const expectedNode = resolveNodeKey(get());
      const client = getScopedMarketClient(expectedNode);
      const gen = ++skillsGen;
      set({ skillsLoading: true, skillsError: null });
      try {
        const list = await client.listSkills(workspaceRoot);
        if (gen !== skillsGen || resolveNodeKey(get()) !== expectedNode) return;
        const normalized = normalizeSkillList(list);
        set((prev) => ({
          skills: normalized,
          skillsLoading: false,
          skillsError: null,
          byNode: {
            ...prev.byNode,
            [expectedNode]: {
              ...snapshotActiveMarketBucket(prev),
              skills: normalized,
            },
          },
        }));
      } catch (err) {
        if (gen !== skillsGen || resolveNodeKey(get()) !== expectedNode) return;
        set({
          skillsLoading: false,
          skillsError: toMarketError(err),
        });
      }
    },

    loadSkillContent: async (req, force = false) => {
      const key = buildSkillPreviewKey(req.scope ?? '', req.name);
      const existing = get().skillContentByKey[key];
      if (existing && !force && !req.resourcePath) {
        set({ skillContentError: null });
        return existing;
      }
      const expectedNode = resolveNodeKey(get());
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.readSkillContent !== 'function') {
        set({ skillContentError: '当前连接的设备服务暂不支持预览技能说明' });
        return null;
      }
      const gen = ++skillContentGen;
      set({ skillContentLoadingKey: key, skillContentError: null });
      try {
        const res = await client.readSkillContent(req);
        if (gen !== skillContentGen || resolveNodeKey(get()) !== expectedNode) return null;
        set((prev) => ({
          skillContentByKey: req.resourcePath
            ? prev.skillContentByKey
            : { ...prev.skillContentByKey, [key]: res },
          skillContentLoadingKey:
            prev.skillContentLoadingKey === key ? null : prev.skillContentLoadingKey,
          skillContentError: null,
        }));
        return res;
      } catch (err) {
        if (gen !== skillContentGen || resolveNodeKey(get()) !== expectedNode) return null;
        set((prev) => ({
          skillContentLoadingKey:
            prev.skillContentLoadingKey === key ? null : prev.skillContentLoadingKey,
          skillContentError: toMarketError(err),
        }));
        return null;
      }
    },

    loadPluginBundleFile: async (req, force = false) => {
      const key = buildPluginBundleFileKey(req.pluginId, req.relPath ?? '');
      const existing = get().bundleFileByKey[key];
      if (existing && !force) {
        set({ bundleFileError: null });
        return existing;
      }
      const expectedNode = resolveNodeKey(get());
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.readPluginBundleFile !== 'function') {
        set({ bundleFileError: '当前连接的设备服务暂不支持预览插件包内文档' });
        return null;
      }
      const gen = ++bundleFileGen;
      set({ bundleFileLoadingKey: key, bundleFileError: null });
      try {
        const res = await client.readPluginBundleFile(req);
        if (gen !== bundleFileGen || resolveNodeKey(get()) !== expectedNode) return null;
        set((prev) => ({
          bundleFileByKey: { ...prev.bundleFileByKey, [key]: res },
          bundleFileLoadingKey: prev.bundleFileLoadingKey === key ? null : prev.bundleFileLoadingKey,
          bundleFileError: null,
        }));
        return res;
      } catch (err) {
        if (gen !== bundleFileGen || resolveNodeKey(get()) !== expectedNode) return null;
        set((prev) => ({
          bundleFileLoadingKey: prev.bundleFileLoadingKey === key ? null : prev.bundleFileLoadingKey,
          bundleFileError: toMarketError(err),
        }));
        return null;
      }
    },

    scanLocalSkills: async (workspaceRoot = '') => {
      const expectedNode = resolveNodeKey(get());
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.scanLocalSkills !== 'function') {
        set({
          localSkillCandidates: [],
          localSkillsScanning: false,
          localSkillsError: null,
          localSkillsUnsupported: true,
        });
        return;
      }
      const gen = ++localSkillsGen;
      set({ localSkillsScanning: true, localSkillsError: null, localSkillsUnsupported: false });
      try {
        const raw = await client.scanLocalSkills({ workspaceRoot });
        if (gen !== localSkillsGen || resolveNodeKey(get()) !== expectedNode) return;
        const res = normalizeScanLocalSkillsResponse(raw);
        set({
          localSkillCandidates: [...res.candidates],
          localSkillsScanning: false,
          localSkillsError: null,
          localSkillsUnsupported: Boolean(res.unimplemented),
        });
      } catch (err) {
        if (gen !== localSkillsGen || resolveNodeKey(get()) !== expectedNode) return;
        if (isUnimplementedError(err)) {
          set({
            localSkillCandidates: [],
            localSkillsScanning: false,
            localSkillsError: null,
            localSkillsUnsupported: true,
          });
        } else {
          set({
            localSkillsScanning: false,
            localSkillsError: toMarketError(err),
            localSkillsUnsupported: false,
          });
        }
      }
    },

    importSkill: async (input) => {
      const expectedNode = resolveNodeKey(get());
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.importSkill !== 'function') {
        throw new Error('当前连接的设备服务暂不支持导入托管技能');
      }
      const resetAtStart = marketResetGen;
      set({ importingSkill: true });
      try {
        const result = await client.importSkill(input);
        const workspaceRoot = input.workspaceRoot ?? '';
        if (marketResetGen === resetAtStart && resolveNodeKey(get()) === expectedNode) {
          await Promise.allSettled([
            get().loadSkills(workspaceRoot),
            get().scanLocalSkills(workspaceRoot),
          ]);
        }
        return result;
      } finally {
        if (marketResetGen === resetAtStart && resolveNodeKey(get()) === expectedNode) {
          set({ importingSkill: false });
        }
      }
    },

    setTargetPluginTrust: async (params) => {
      const state = get();
      if (!state.targetNodeId && useConnectionStore.getState().devices.length === 0) {
        return usePluginStore.getState().setPluginTrust(params);
      }
      const expectedNode = resolveNodeKey(state);
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.setPluginTrust !== 'function') return null;
      const prevPlugin = getTargetInstalledPlugins(expectedNode).find(
        (p) => p.pluginId === params.pluginId,
      );
      const previouslyEnabled = Boolean(prevPlugin?.enabled && prevPlugin?.trusted);
      const updated = await client.setPluginTrust(params);
      const pluginStore = usePluginStore.getState();
      if (params.enabled === false) {
        void pluginStore
          .closePluginWindow({ nodeId: expectedNode, pluginId: params.pluginId })
          .catch(() => {});
      } else if (updated) {
        maybeAutoOpenWindowOnPluginEnable({
          plugin: updated,
          previouslyEnabled,
          nodeId: expectedNode,
          openPluginWindow: pluginStore.openPluginWindow,
        });
      }
      await refreshTargetPlugins(params.workspaceRoot ?? '', expectedNode);
      return updated;
    },

    uninstallTargetPlugin: async (req, workspaceRoot = '') => {
      const state = get();
      if (!state.targetNodeId && useConnectionStore.getState().devices.length === 0) {
        return usePluginStore.getState().uninstallPlugin(req);
      }
      const expectedNode = resolveNodeKey(state);
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.uninstallPlugin !== 'function') {
        throw new Error('当前连接的设备服务暂不支持插件卸载');
      }
      const res = await client.uninstallPlugin(req);
      await refreshTargetPlugins(workspaceRoot, expectedNode);
      return res;
    },

    updateTargetImportedPlugin: async (req, workspaceRoot = '') => {
      const state = get();
      if (!state.targetNodeId && useConnectionStore.getState().devices.length === 0) {
        return usePluginStore.getState().updateImportedPlugin(req);
      }
      const expectedNode = resolveNodeKey(state);
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.updateImportedPlugin !== 'function') {
        throw new Error('当前连接的设备服务暂不支持插件更新');
      }
      const res = await client.updateImportedPlugin(req);
      if (res.updated) {
        await refreshTargetPlugins(workspaceRoot, expectedNode);
      }
      return res;
    },

    getTargetPluginSecretStatus: async (req) => {
      const state = get();
      if (!state.targetNodeId && useConnectionStore.getState().devices.length === 0) {
        return usePluginStore.getState().getPluginSecretStatus(req);
      }
      const expectedNode = resolveNodeKey(state);
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.getPluginSecretStatus !== 'function') {
        return { keys: [], unimplemented: true };
      }
      return client.getPluginSecretStatus(req);
    },

    setTargetPluginSecrets: async (req) => {
      const state = get();
      if (!state.targetNodeId && useConnectionStore.getState().devices.length === 0) {
        return usePluginStore.getState().setPluginSecrets(req);
      }
      const expectedNode = resolveNodeKey(state);
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.setPluginSecrets !== 'function') {
        throw new Error('当前连接的设备服务暂不支持扩展凭据配置');
      }
      return client.setPluginSecrets(req);
    },

    getTargetPluginView: async (req) => {
      const state = get();
      const client =
        !state.targetNodeId && useConnectionStore.getState().devices.length === 0
          ? getVerdorClient()
          : getScopedMarketClient(resolveNodeKey(state));
      if (typeof client.getPluginView !== 'function') {
        return null;
      }
      return client.getPluginView(req);
    },

    invokeTargetPluginAction: async (req) => {
      const state = get();
      const client =
        !state.targetNodeId && useConnectionStore.getState().devices.length === 0
          ? getVerdorClient()
          : getScopedMarketClient(resolveNodeKey(state));
      if (typeof client.invokePluginAction !== 'function') {
        return null;
      }
      return client.invokePluginAction(req);
    },

    scanTargetLocalExternalPlugins: async (req) => {
      const state = get();
      if (!state.targetNodeId && useConnectionStore.getState().devices.length === 0) {
        return usePluginStore.getState().scanLocalExternalPlugins(req);
      }
      const expectedNode = resolveNodeKey(state);
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.scanLocalExternalPlugins !== 'function') {
        return { candidates: [], warnings: [] };
      }
      return client.scanLocalExternalPlugins(req);
    },

    inspectTargetExternalPlugin: async (req) => {
      const state = get();
      if (!state.targetNodeId && useConnectionStore.getState().devices.length === 0) {
        return usePluginStore.getState().inspectExternalPlugin(req);
      }
      const expectedNode = resolveNodeKey(state);
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.inspectExternalPlugin !== 'function') {
        throw new Error('当前连接的设备服务暂不支持外部插件探测');
      }
      return client.inspectExternalPlugin(req);
    },

    installTargetExternalPlugin: async (req, workspaceRoot = '') => {
      const state = get();
      if (!state.targetNodeId && useConnectionStore.getState().devices.length === 0) {
        return usePluginStore.getState().installExternalPlugin(req);
      }
      const expectedNode = resolveNodeKey(state);
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.installExternalPlugin !== 'function') {
        throw new Error('当前连接的设备服务暂不支持外部插件安装');
      }
      const res = await client.installExternalPlugin(req);
      await refreshTargetPlugins(workspaceRoot, expectedNode);
      return res;
    },

    setTargetExternalCapabilityDecision: async (req, workspaceRoot = '') => {
      const expectedNode = resolveNodeKey(get());
      const client = getScopedMarketClient(expectedNode);
      if (typeof client.setExternalCapabilityDecision !== 'function') {
        const err = new Error('UNIMPLEMENTED: PluginService.SetExternalCapabilityDecision') as Error & {
          grpcCode?: number;
          code?: string;
        };
        err.grpcCode = 12;
        err.code = 'UNIMPLEMENTED';
        throw err;
      }
      const resetAtStart = marketResetGen;
      const payload: SetExternalCapabilityDecisionInput = {
        originKey: req.originKey,
        workspaceRoot: req.workspaceRoot ?? '',
        capabilityKind: req.capabilityKind,
        originEcosystem: req.originEcosystem,
        ...(req.expectedSourceSha256 !== undefined
          ? { expectedSourceSha256: req.expectedSourceSha256 }
          : {}),
        ...(req.approved !== undefined ? { approved: req.approved } : {}),
        ...(req.enabled !== undefined ? { enabled: req.enabled } : {}),
      };
      const res = await client.setExternalCapabilityDecision(payload);
      if (marketResetGen === resetAtStart && resolveNodeKey(get()) === expectedNode) {
        const refreshWsRoot = workspaceRoot || req.workspaceRoot || '';
        const tasks: Promise<unknown>[] = [];
        if (req.capabilityKind === 'market_source') {
          tasks.push(get().loadSources(false), get().searchCatalog());
        } else {
          tasks.push(
            refreshTargetPlugins(refreshWsRoot, expectedNode),
            get().loadMcpServers(),
            get().loadSkills(refreshWsRoot),
          );
        }
        await Promise.allSettled(tasks);
        if (useConnectionStore.getState().focusedNodeId === expectedNode) {
          void useConnectionStore.getState().refreshConfigSummary().catch(() => {});
        }
      }
      return res;
    },

    resetNode: (nodeId) => {
      const clean = nodeId.trim();
      if (!clean) return;
      const state = get();
      const wasActiveTarget = state.targetNodeId === clean;
      if (wasActiveTarget) {
        marketResetGen += 1;
        bumpAllMarketGens();
      }
      set((prev) => {
        const nextByNode = { ...prev.byNode };
        delete nextByNode[clean];
        if (!wasActiveTarget) {
          return { byNode: nextByNode };
        }
        const preferred = useConnectionStore.getState().getPreferredTargetNodeId();
        const fallbackNode = preferred && preferred !== clean && preferred !== 'all' ? preferred : null;
        const restored = fallbackNode ? nextByNode[fallbackNode] ?? createEmptyMarketBucket() : createEmptyMarketBucket();
        return {
          targetNodeId: fallbackNode,
          byNode: nextByNode,
          sources: restored.sources,
          sourcesLoading: false,
          sourcesError: null,
          sourcesUnimplemented: restored.sourcesUnimplemented,
          items: restored.items,
          totalEstimate: restored.totalEstimate,
          nextCursor: restored.nextCursor,
          searchLoading: false,
          searchError: null,
          searchWarnings: restored.searchWarnings,
          searchUnimplemented: restored.searchUnimplemented,
          detailByKey: restored.detailByKey,
          detailLoadingKey: null,
          detailError: null,
          inspection: null,
          inspectLoading: false,
          inspectError: null,
          installing: false,
          quickInstallingKey: null,
          updates: restored.updates,
          updatesChecking: false,
          batchUpdating: false,
          mcpServers: restored.mcpServers,
          mcpLoading: false,
          mcpError: null,
          mcpUnsupported: restored.mcpUnsupported,
          reconnectingMcpName: null,
          skills: restored.skills,
          skillsLoading: false,
          skillsError: null,
          skillContentByKey: restored.skillContentByKey,
          skillContentLoadingKey: null,
          skillContentError: null,
          bundleFileByKey: restored.bundleFileByKey,
          bundleFileLoadingKey: null,
          bundleFileError: null,
          localSkillCandidates: restored.localSkillCandidates,
          localSkillsScanning: false,
          localSkillsError: null,
          localSkillsUnsupported: restored.localSkillsUnsupported,
          importingSkill: false,
        };
      });
    },

    reset: () => {
      marketResetGen += 1;
      bumpAllMarketGens();
      set({
        targetNodeId: null,
        byNode: {},
        sources: [],
        sourcesLoading: false,
        sourcesError: null,
        sourcesUnimplemented: false,
        ecosystem: 'all',
        filters: { ...DEFAULT_FILTERS },
        items: [],
        totalEstimate: 0,
        nextCursor: '',
        searchLoading: false,
        searchError: null,
        searchWarnings: [],
        searchUnimplemented: false,
        detailByKey: {},
        detailLoadingKey: null,
        detailError: null,
        inspection: null,
        inspectLoading: false,
        inspectError: null,
        installing: false,
        quickInstallingKey: null,
        updates: [],
        updatesChecking: false,
        batchUpdating: false,
        mcpServers: [],
        mcpLoading: false,
        mcpError: null,
        mcpUnsupported: false,
        reconnectingMcpName: null,
        skills: [],
        skillsLoading: false,
        skillsError: null,
        skillContentByKey: {},
        skillContentLoadingKey: null,
        skillContentError: null,
        bundleFileByKey: {},
        bundleFileLoadingKey: null,
        bundleFileError: null,
        localSkillCandidates: [],
        localSkillsScanning: false,
        localSkillsError: null,
        localSkillsUnsupported: false,
        importingSkill: false,
      });
    },
  };
});
