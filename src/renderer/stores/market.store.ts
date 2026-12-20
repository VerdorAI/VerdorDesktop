/**
 * `[Renderer]` 幽篁「市场」（Market）独立画布状态库：多源目录、条目详情、预审安装、实时 MCP 服务与托管技能预览（`design/0037`）。
 *
 * @remarks
 * - 全部异步加载均维护 `(nodeKey, gen)` 单调代次守卫，防止快速切换设备或高频检索时旧回包污染状态（`incidents/0008`）；
 * - 变更类操作（安装市场项、启停/重连/增删 MCP 服务、启停/增删市场源）完成后自动联动刷新 `usePluginStore` 与 `useConnectionStore`。
 */

import { create } from 'zustand';
import {
  classifyPluginPermissionRisk,
  normalizeScanLocalSkillsResponse,
  normalizeSkillList,
  type CheckMarketUpdatesInput,
  type ImportSkillInput,
  type ImportSkillResult,
  type InstallMarketItemInput,
  type InstallMarketItemResult,
  type LocalSkillCandidateDto,
  type MarketInspectionDto,
  type MarketListingDetailDto,
  type MarketListingSummaryDto,
  type MarketSourceInfoDto,
  type MarketUpdateEntryDto,
  type McpServerSummaryDto,
  type ReadPluginBundleFileInput,
  type ReadPluginBundleFileResult,
  type ReadSkillContentInput,
  type ReadSkillContentResponse__Output,
  type SearchMarketInput,
  type SkillInfo__Output,
  type UpsertMarketSourceInput,
  type UpsertMcpServerInput,
} from '@shared/types/index';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from './connection.store';
import { usePluginStore } from './plugin.store';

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

/** 卡片免配一键安装执行结果。 */
export interface QuickInstallMarketItemOutcome {
  readonly ok: boolean;
  readonly needsConfiguration?: boolean;
  readonly inspection?: MarketInspectionDto;
  readonly result?: InstallMarketItemResult;
  readonly error?: string;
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

/** 市场状态库契约。 */
export interface MarketStoreState {
  // 市场源
  readonly sources: readonly MarketSourceInfoDto[];
  readonly sourcesLoading: boolean;
  readonly sourcesError: string | null;
  readonly sourcesUnimplemented: boolean;

  // 发现目录
  readonly ecosystem: MarketEcosystemFilter;
  readonly filters: MarketDiscoverFilters;
  readonly items: readonly MarketListingSummaryDto[];
  readonly totalEstimate: number;
  readonly nextCursor: string;
  readonly searchLoading: boolean;
  readonly searchError: string | null;
  readonly searchWarnings: readonly string[];
  readonly searchUnimplemented: boolean;

  // 详情与安装预审
  readonly detailByKey: Readonly<Record<string, MarketListingDetailDto>>;
  readonly detailLoadingKey: string | null;
  readonly detailError: string | null;
  readonly inspection: MarketInspectionDto | null;
  readonly inspectLoading: boolean;
  readonly inspectError: string | null;
  readonly installing: boolean;
  readonly quickInstallingKey: string | null;

  // 更新通告
  readonly updates: readonly MarketUpdateEntryDto[];
  readonly updatesChecking: boolean;
  readonly batchUpdating: boolean;

  // 已安装 MCP 服务实时状态
  readonly mcpServers: readonly McpServerSummaryDto[];
  readonly mcpLoading: boolean;
  readonly mcpError: string | null;
  readonly mcpUnsupported: boolean;
  readonly reconnectingMcpName: string | null;

  // 已安装托管技能与只读预览
  readonly skills: readonly SkillInfo__Output[];
  readonly skillsLoading: boolean;
  readonly skillsError: string | null;
  readonly skillContentByKey: Readonly<Record<string, ReadSkillContentResponse__Output>>;
  readonly skillContentLoadingKey: string | null;
  readonly skillContentError: string | null;

  // 已安装插件包内文档只读预览（README.md / SKILL.md / commands/*.md / agents/*.md）
  readonly bundleFileByKey: Readonly<Record<string, ReadPluginBundleFileResult>>;
  readonly bundleFileLoadingKey: string | null;
  readonly bundleFileError: string | null;

  // 本机技能扫描与安全导入
  readonly localSkillCandidates: readonly LocalSkillCandidateDto[];
  readonly localSkillsScanning: boolean;
  readonly localSkillsError: string | null;
  readonly localSkillsUnsupported: boolean;
  readonly importingSkill: boolean;

  // 动作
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

  reset: () => void;
}

// ==============================
// 私有代次计数器与异常工具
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

function resolveNodeKey(): string {
  const conn = useConnectionStore.getState();
  return conn.activeNodeId || conn.connection.endpointAddress || 'default';
}

function isUnimplementedError(error: unknown): boolean {
  if (error && typeof error === 'object') {
    const errObj = error as { grpcCode?: unknown; code?: unknown; rawCode?: unknown };
    if (errObj.grpcCode === 12 || errObj.code === 12) return true;
    for (const candidate of [errObj.code, errObj.rawCode]) {
      if (typeof candidate === 'string' && candidate.trim().toLowerCase() === 'unimplemented') {
        return true;
      }
    }
  }
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return (
    /\bUNIMPLEMENTED\b/i.test(msg) ||
    /\bHTTP\s*(404|501)\b/i.test(msg) ||
    /\bunknown\s+(?:service|method)\b/i.test(msg)
  );
}

// ==============================
// 导出 Market Store 实例
// ==============================

export const useMarketStore = create<MarketStoreState>((set, get) => ({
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
    const client = getVerdorClient();
    if (typeof client.listMarketSources !== 'function') {
      set({ sources: [], sourcesLoading: false, sourcesError: null, sourcesUnimplemented: true });
      return;
    }
    const gen = ++sourcesGen;
    const expectedNode = resolveNodeKey();
    set({ sourcesLoading: true, sourcesError: null });
    try {
      const res = await client.listMarketSources({ refresh });
      if (gen !== sourcesGen || resolveNodeKey() !== expectedNode) return;
      set({
        sources: [...res.sources],
        sourcesLoading: false,
        sourcesError: null,
        sourcesUnimplemented: Boolean(res.unimplemented),
      });
    } catch (err) {
      if (gen !== sourcesGen || resolveNodeKey() !== expectedNode) return;
      if (isUnimplementedError(err)) {
        set({ sources: [], sourcesLoading: false, sourcesError: null, sourcesUnimplemented: true });
      } else {
        set({
          sourcesLoading: false,
          sourcesError: err instanceof Error ? err.message : String(err),
          sourcesUnimplemented: false,
        });
      }
    }
  },

  upsertSource: async (input) => {
    const client = getVerdorClient();
    if (typeof client.upsertMarketSource !== 'function') {
      throw new Error('当前连接的设备服务暂不支持管理市场源');
    }
    const updated = await client.upsertMarketSource(input);
    await get().loadSources(true);
    void get().searchCatalog();
    return updated;
  },

  removeSource: async (id) => {
    const client = getVerdorClient();
    if (typeof client.removeMarketSource !== 'function') {
      throw new Error('当前连接的设备服务暂不支持移除市场源');
    }
    const res = await client.removeMarketSource({ id });
    await get().loadSources(false);
    void get().searchCatalog();
    return res.removed;
  },

  searchCatalog: async (override) => {
    const client = getVerdorClient();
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
    const expectedNode = resolveNodeKey();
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
      if (gen !== searchGen || resolveNodeKey() !== expectedNode) return;
      set({
        items: [...res.items],
        totalEstimate: res.totalEstimate,
        nextCursor: res.nextCursor,
        searchWarnings: [...res.warnings],
        searchLoading: false,
        searchError: null,
        searchUnimplemented: Boolean(res.unimplemented),
      });
    } catch (err) {
      if (gen !== searchGen || resolveNodeKey() !== expectedNode) return;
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
          searchError: err instanceof Error ? err.message : String(err),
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
    const client = getVerdorClient();
    if (typeof client.getMarketItem !== 'function') {
      set({ detailError: '当前连接的设备服务暂不支持查看市场条目详情' });
      return null;
    }
    const gen = ++detailGen;
    const expectedNode = resolveNodeKey();
    set({ detailLoadingKey: key, detailError: null });
    try {
      const detail = await client.getMarketItem({ sourceId, listingId });
      if (gen !== detailGen || resolveNodeKey() !== expectedNode) return null;
      set((prev) => ({
        detailByKey: { ...prev.detailByKey, [key]: detail },
        detailLoadingKey: prev.detailLoadingKey === key ? null : prev.detailLoadingKey,
        detailError: null,
      }));
      return detail;
    } catch (err) {
      if (gen !== detailGen || resolveNodeKey() !== expectedNode) return null;
      set((prev) => ({
        detailLoadingKey: prev.detailLoadingKey === key ? null : prev.detailLoadingKey,
        detailError: err instanceof Error ? err.message : String(err),
      }));
      return null;
    }
  },

  inspectItem: async (sourceId, listingId, version = '') => {
    const client = getVerdorClient();
    if (typeof client.inspectMarketItem !== 'function') {
      set({ inspectError: '当前连接的设备服务暂不支持安装预审' });
      return null;
    }
    const gen = ++inspectGen;
    const expectedNode = resolveNodeKey();
    set({ inspectLoading: true, inspectError: null, inspection: null });
    try {
      const inspection = await client.inspectMarketItem({ sourceId, listingId, version });
      if (gen !== inspectGen || resolveNodeKey() !== expectedNode) return null;
      set({ inspection, inspectLoading: false, inspectError: null });
      return inspection;
    } catch (err) {
      if (gen !== inspectGen || resolveNodeKey() !== expectedNode) return null;
      set({
        inspectLoading: false,
        inspectError: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  },

  clearInspection: () => {
    inspectGen += 1;
    set({ inspection: null, inspectLoading: false, inspectError: null });
  },

  installItem: async (input, workspaceRoot = '') => {
    const client = getVerdorClient();
    if (typeof client.installMarketItem !== 'function') {
      throw new Error('当前连接的设备服务暂不支持从市场安装扩展');
    }
    const expectedNode = resolveNodeKey();
    const resetAtStart = marketResetGen;
    const isSameContext = () =>
      marketResetGen === resetAtStart && resolveNodeKey() === expectedNode;
    set({ installing: true });
    try {
      const result = await client.installMarketItem(input);
      if (!isSameContext()) return result;
      set({ installing: false, inspection: null, inspectError: null });
      await Promise.allSettled([
        usePluginStore.getState().refreshPlugins(workspaceRoot),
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
    const expectedNode = resolveNodeKey();
    const resetAtStart = marketResetGen;
    const isSameContext = () =>
      marketResetGen === resetAtStart && resolveNodeKey() === expectedNode;
    set({ quickInstallingKey: key });
    try {
      const inspection = await get().inspectItem(sourceId, listingId);
      if (!isSameContext()) {
        return { ok: false, error: '已切换节点，安装已取消' };
      }
      if (!inspection) {
        return {
          ok: false,
          error: get().inspectError || '安装前安全预审失败',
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
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      if (isSameContext() && get().quickInstallingKey === key) {
        set({ quickInstallingKey: null });
      }
    }
  },

  checkUpdates: async (req) => {
    const client = getVerdorClient();
    if (typeof client.checkMarketUpdates !== 'function') {
      set({ updates: [], updatesChecking: false });
      return;
    }
    const gen = ++updatesGen;
    const expectedNode = resolveNodeKey();
    set({ updatesChecking: true });
    try {
      const res = await client.checkMarketUpdates(req);
      if (gen !== updatesGen || resolveNodeKey() !== expectedNode) return;
      set({ updates: [...res.updates], updatesChecking: false });
    } catch {
      if (gen !== updatesGen || resolveNodeKey() !== expectedNode) return;
      set({ updatesChecking: false });
    }
  },

  updateAllInstalled: async (workspaceRoot = '') => {
    const client = getVerdorClient();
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
    const expectedNode = resolveNodeKey();
    const resetAtStart = marketResetGen;
    const isSameContext = () =>
      marketResetGen === resetAtStart && resolveNodeKey() === expectedNode;
    set({ batchUpdating: true });
    let succeeded = 0;
    let failed = 0;
    let needsConfig = 0;
    try {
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
          const existingPlugin = usePluginStore
            .getState()
            .plugins.find((p) => p.pluginId === (entry.pluginId || inspection.suggestedPluginId));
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
          usePluginStore.getState().refreshPlugins(workspaceRoot),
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
    const client = getVerdorClient();
    if (typeof client.listMcpServers !== 'function') {
      set({ mcpServers: [], mcpLoading: false, mcpError: null, mcpUnsupported: true });
      return;
    }
    const gen = ++mcpGen;
    const expectedNode = resolveNodeKey();
    set({ mcpLoading: true, mcpError: null, mcpUnsupported: false });
    try {
      const servers = await client.listMcpServers();
      if (gen !== mcpGen || resolveNodeKey() !== expectedNode) return;
      set({ mcpServers: [...servers], mcpLoading: false, mcpError: null, mcpUnsupported: false });
    } catch (err) {
      if (gen !== mcpGen || resolveNodeKey() !== expectedNode) return;
      if (isUnimplementedError(err)) {
        set({ mcpServers: [], mcpLoading: false, mcpError: null, mcpUnsupported: true });
      } else {
        set({
          mcpLoading: false,
          mcpError: err instanceof Error ? err.message : String(err),
        });
      }
    }
  },

  upsertMcpServer: async (input) => {
    const client = getVerdorClient();
    if (typeof client.upsertMcpServer !== 'function') {
      throw new Error('当前连接的设备服务暂不支持编辑 MCP 服务');
    }
    const expectedNode = resolveNodeKey();
    const resetAtStart = marketResetGen;
    const saved = await client.upsertMcpServer(input);
    if (marketResetGen === resetAtStart && resolveNodeKey() === expectedNode) {
      await get().loadMcpServers();
      void useConnectionStore.getState().refreshConfigSummary().catch(() => {});
    }
    return saved;
  },

  deleteMcpServer: async (name) => {
    const client = getVerdorClient();
    if (typeof client.deleteMcpServer !== 'function') {
      throw new Error('当前连接的设备服务暂不支持删除 MCP 服务');
    }
    const expectedNode = resolveNodeKey();
    const resetAtStart = marketResetGen;
    const res = await client.deleteMcpServer({ name });
    if (marketResetGen === resetAtStart && resolveNodeKey() === expectedNode) {
      await get().loadMcpServers();
      void useConnectionStore.getState().refreshConfigSummary().catch(() => {});
    }
    return res.deleted;
  },

  setMcpServerEnabled: async (name, enabled) => {
    const client = getVerdorClient();
    if (typeof client.setMcpServerEnabled !== 'function') {
      throw new Error('当前连接的设备服务暂不支持启停 MCP 服务');
    }
    const expectedNode = resolveNodeKey();
    const resetAtStart = marketResetGen;
    const updated = await client.setMcpServerEnabled({ name, enabled });
    if (marketResetGen === resetAtStart && resolveNodeKey() === expectedNode) {
      await get().loadMcpServers();
      void useConnectionStore.getState().refreshConfigSummary().catch(() => {});
    }
    return updated;
  },

  reconnectMcpServer: async (name) => {
    const client = getVerdorClient();
    if (typeof client.reconnectMcpServer !== 'function') {
      throw new Error('当前连接的设备服务暂不支持重连 MCP 服务');
    }
    const expectedNode = resolveNodeKey();
    const resetAtStart = marketResetGen;
    const isSameContext = () =>
      marketResetGen === resetAtStart && resolveNodeKey() === expectedNode;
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
    const client = getVerdorClient();
    const gen = ++skillsGen;
    const expectedNode = resolveNodeKey();
    set({ skillsLoading: true, skillsError: null });
    try {
      const list = await client.listSkills(workspaceRoot);
      if (gen !== skillsGen || resolveNodeKey() !== expectedNode) return;
      set({ skills: normalizeSkillList(list), skillsLoading: false, skillsError: null });
    } catch (err) {
      if (gen !== skillsGen || resolveNodeKey() !== expectedNode) return;
      set({
        skillsLoading: false,
        skillsError: err instanceof Error ? err.message : String(err),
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
    const client = getVerdorClient();
    if (typeof client.readSkillContent !== 'function') {
      set({ skillContentError: '当前连接的设备服务暂不支持预览技能说明' });
      return null;
    }
    const gen = ++skillContentGen;
    const expectedNode = resolveNodeKey();
    set({ skillContentLoadingKey: key, skillContentError: null });
    try {
      const res = await client.readSkillContent(req);
      if (gen !== skillContentGen || resolveNodeKey() !== expectedNode) return null;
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
      if (gen !== skillContentGen || resolveNodeKey() !== expectedNode) return null;
      set((prev) => ({
        skillContentLoadingKey:
          prev.skillContentLoadingKey === key ? null : prev.skillContentLoadingKey,
        skillContentError: err instanceof Error ? err.message : String(err),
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
    const client = getVerdorClient();
    if (typeof client.readPluginBundleFile !== 'function') {
      set({ bundleFileError: '当前连接的设备服务暂不支持预览插件包内文档' });
      return null;
    }
    const gen = ++bundleFileGen;
    const expectedNode = resolveNodeKey();
    set({ bundleFileLoadingKey: key, bundleFileError: null });
    try {
      const res = await client.readPluginBundleFile(req);
      if (gen !== bundleFileGen || resolveNodeKey() !== expectedNode) return null;
      set((prev) => ({
        bundleFileByKey: { ...prev.bundleFileByKey, [key]: res },
        bundleFileLoadingKey: prev.bundleFileLoadingKey === key ? null : prev.bundleFileLoadingKey,
        bundleFileError: null,
      }));
      return res;
    } catch (err) {
      if (gen !== bundleFileGen || resolveNodeKey() !== expectedNode) return null;
      set((prev) => ({
        bundleFileLoadingKey: prev.bundleFileLoadingKey === key ? null : prev.bundleFileLoadingKey,
        bundleFileError: err instanceof Error ? err.message : String(err),
      }));
      return null;
    }
  },

  scanLocalSkills: async (workspaceRoot = '') => {
    const client = getVerdorClient();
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
    const expectedNode = resolveNodeKey();
    set({ localSkillsScanning: true, localSkillsError: null, localSkillsUnsupported: false });
    try {
      const raw = await client.scanLocalSkills({ workspaceRoot });
      if (gen !== localSkillsGen || resolveNodeKey() !== expectedNode) return;
      const res = normalizeScanLocalSkillsResponse(raw);
      set({
        localSkillCandidates: [...res.candidates],
        localSkillsScanning: false,
        localSkillsError: null,
        localSkillsUnsupported: Boolean(res.unimplemented),
      });
    } catch (err) {
      if (gen !== localSkillsGen || resolveNodeKey() !== expectedNode) return;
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
          localSkillsError: err instanceof Error ? err.message : String(err),
          localSkillsUnsupported: false,
        });
      }
    }
  },

  importSkill: async (input) => {
    const client = getVerdorClient();
    if (typeof client.importSkill !== 'function') {
      throw new Error('当前连接的设备服务暂不支持导入托管技能');
    }
    set({ importingSkill: true });
    try {
      const result = await client.importSkill(input);
      const workspaceRoot = input.workspaceRoot ?? '';
      await Promise.allSettled([
        get().loadSkills(workspaceRoot),
        get().scanLocalSkills(workspaceRoot),
      ]);
      return result;
    } finally {
      set({ importingSkill: false });
    }
  },

  reset: () => {
    marketResetGen += 1;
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
    set({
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
}));
