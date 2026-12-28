/**
 * `[Renderer]` 幽篁「自动化管理」多设备聚合状态库（`design/0065`、`design/0085`）。
 *
 * @remarks
 * - 内部采用 `byNode: Record<string, PerNodeAutomationBucket>` 按节点独立分桶，顶层同步保留聚焦节点兼容投影；
 * - 所有异步查询按 `(nodeId, requestGen)` 单调代次守卫隔离，防止快速切换视角、并发加载或断连时旧回包污染状态；
 * - 所有计划启停、编辑、删除、立即运行、运行历史与密钥轮换严格经 `getVerdorClient().forNode(targetNodeId)` 定向派发；
 * - 遇到旧版后台服务返回 `UNIMPLEMENTED`（gRPC 12 / HTTP 404 / 501）时优雅降级置位 `unsupportedByOldDaemon: true`，
 *   绝不在前端使用 `setInterval` 伪造调度器。
 */

import { create } from 'zustand';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  normalizeAutomationChangedNotice,
  normalizeAutomationRunDetail,
  normalizeAutomationSchedule,
  normalizeCreateAutomationResult,
  normalizeListAutomationRunsResult,
  normalizeListAutomationsResult,
  normalizePreviewAutomationScheduleResult,
  normalizeRotateAutomationWebhookSecretResult,
  normalizeRunAutomationResult,
  type AutomationRunDetailDto,
  type AutomationRunSummaryDto,
  type AutomationScheduleDto,
  type AutomationScheduleInputDto,
  type AutomationTriggerKindDto,
  type CreateAutomationResultDto,
  type NoticeFrame__Output,
  type PreviewAutomationScheduleInputDto,
  type PreviewAutomationScheduleResultDto,
  type RotateAutomationWebhookSecretResultDto,
  type RunAutomationResultDto,
  type UpdateAutomationInputDto,
} from '@shared/types/index';
import { getVerdorClient } from '@/platform/runtime';
import { isDeviceLive, useConnectionStore } from './connection.store';

// ==============================
// 导出状态契约与过滤类型
// ==============================

/** 计划列表按触发方式筛选键。 */
export type AutomationTriggerFilter = 'all' | AutomationTriggerKindDto;

/** 携带真实归属设备 ID 的自动化计划视图条目（用于多设备聚合混排与定向操作）。 */
export type AutomationScheduleWithNode = AutomationScheduleDto & {
  readonly nodeId: string;
};

/** 单台设备的自动化计划、运行历史与错误状态隔离分桶。 */
export interface PerNodeAutomationBucket {
  readonly schedules: readonly AutomationScheduleDto[];
  readonly automationEnabled: boolean;
  readonly webhookEnabled: boolean;
  readonly webhookListenAddr: string;
  readonly activeRunCount: number;
  readonly maxConcurrentRuns: number;
  readonly runsBySchedule: Readonly<Record<string, readonly AutomationRunSummaryDto[]>>;
  readonly nextCursorBySchedule: Readonly<Record<string, string>>;
  readonly runDetailById: Readonly<Record<string, AutomationRunDetailDto>>;
  readonly loaded: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly unsupportedByOldDaemon: boolean;
}

/** 单条计划加载入参选项。 */
export interface LoadAutomationOptions {
  readonly silent?: boolean;
  readonly projectId?: string;
  readonly triggerKind?: AutomationTriggerKindDto;
}

/** 自动化管理状态库契约。 */
export interface AutomationStoreState {
  /** 按节点 ID 严格隔离的自动化分桶映射表。 */
  readonly byNode: Readonly<Record<string, PerNodeAutomationBucket>>;

  // 顶层向后兼容投影字段（映射当前聚焦节点）
  readonly schedules: readonly AutomationScheduleDto[];
  readonly automationEnabled: boolean;
  readonly webhookEnabled: boolean;
  readonly webhookListenAddr: string;
  readonly activeRunCount: number;
  readonly maxConcurrentRuns: number;
  readonly selectedScheduleId: string | null;
  /** 当前选中计划归属的设备 ID（`all` 视角用于精准路由运行历史与操作）。 */
  readonly selectedScheduleNodeId: string | null;
  readonly triggerFilter: AutomationTriggerFilter;
  readonly runsByScheduleId: Readonly<Record<string, readonly AutomationRunSummaryDto[]>>;
  readonly nextCursorByScheduleId: Readonly<Record<string, string>>;
  readonly runDetailById: Readonly<Record<string, AutomationRunDetailDto>>;
  readonly loading: boolean;
  readonly runsLoadingScheduleId: string | null;
  readonly runDetailLoadingId: string | null;
  readonly mutating: boolean;
  readonly error: string | null;
  readonly unsupportedByOldDaemon: boolean;
  readonly lastLoadedNodeKey: string | null;

  setTriggerFilter: (filter: AutomationTriggerFilter) => void;
  selectSchedule: (scheduleId: string | null, nodeId?: string | null) => void;
  upsertSchedule: (schedule: AutomationScheduleDto, nodeId?: string) => void;

  /** 按当前视角（`'all'` 或单台设备 ID）返回带真实 `nodeId` 标注的自动化计划清单。 */
  getSchedulesForScope: (viewScope?: 'all' | string) => readonly AutomationScheduleWithNode[];
  /** 拉取指定设备的自动化计划并写入其独立分桶。 */
  loadForNode: (nodeId: string, options?: LoadAutomationOptions) => Promise<boolean>;
  /** 并发拉取连接池中全部已连接设备的自动化计划。 */
  loadForConnectedNodes: (options?: { readonly silent?: boolean }) => Promise<void>;
  loadAutomations: (options?: LoadAutomationOptions) => Promise<boolean>;
  loadRuns: (
    scheduleId: string,
    options?: {
      readonly cursor?: string;
      readonly append?: boolean;
      readonly silent?: boolean;
      readonly limit?: number;
      readonly nodeId?: string;
    },
  ) => Promise<void>;
  loadRunDetail: (runId: string, nodeId?: string) => Promise<AutomationRunDetailDto | null>;
  createAutomation: (
    input: AutomationScheduleInputDto,
    targetNodeId?: string,
  ) => Promise<CreateAutomationResultDto>;
  updateAutomation: (
    req: UpdateAutomationInputDto,
    targetNodeId?: string,
  ) => Promise<AutomationScheduleDto>;
  toggleEnabled: (
    schedule: AutomationScheduleDto & { readonly nodeId?: string },
    enabled: boolean,
    targetNodeId?: string,
  ) => Promise<AutomationScheduleDto>;
  deleteAutomation: (
    schedule: AutomationScheduleDto & { readonly nodeId?: string },
    targetNodeId?: string,
  ) => Promise<boolean>;
  runNow: (
    schedule: AutomationScheduleDto & { readonly nodeId?: string },
    targetNodeId?: string,
  ) => Promise<RunAutomationResultDto>;
  previewSchedule: (
    req: PreviewAutomationScheduleInputDto,
    targetNodeId?: string,
  ) => Promise<PreviewAutomationScheduleResultDto>;
  rotateWebhookSecret: (
    schedule: AutomationScheduleDto & { readonly nodeId?: string },
    targetNodeId?: string,
  ) => Promise<RotateAutomationWebhookSecretResultDto>;
  handleNotice: (frame: NoticeFrame__Output & { readonly nodeId?: string }) => void;
  /** 单设备断连时仅清除该设备分桶，绝不影响其余在线设备。 */
  resetNode: (nodeId: string) => void;
  reset: () => void;
}

// ==============================
// 私有代次守卫与多节点路由辅助
// ==============================

let globalListRequestGen = 0;
const listRequestGenByNode = new Map<string, number>();
const runsRequestGenByKey = new Map<string, number>();
const detailRequestGenByKey = new Map<string, number>();

function createEmptyAutomationBucket(): PerNodeAutomationBucket {
  return {
    schedules: [],
    automationEnabled: true,
    webhookEnabled: false,
    webhookListenAddr: '',
    activeRunCount: 0,
    maxConcurrentRuns: 2,
    runsBySchedule: {},
    nextCursorBySchedule: {},
    runDetailById: {},
    loaded: false,
    loading: false,
    error: null,
    unsupportedByOldDaemon: false,
  };
}

function nextNodeGen(map: Map<string, number>, key: string): number {
  const next = (map.get(key) ?? 0) + 1;
  map.set(key, next);
  return next;
}

function resolveNodeKey(): string {
  const conn = useConnectionStore.getState();
  return conn.focusedNodeId || conn.activeNodeId || conn.connection.endpointAddress || 'default';
}

function resolveExplicitOrDefaultNodeId(explicit?: string | null): string {
  const clean = (explicit ?? '').trim();
  if (clean && clean !== 'all') return clean;
  return resolveNodeKey();
}

function resolveAutomationApi(targetNodeId?: string | null) {
  const baseClient = getVerdorClient();
  const clean = (targetNodeId ?? '').trim();
  const client: VerdorClient =
    clean && clean !== 'default' && clean !== 'all' && typeof baseClient.forNode === 'function'
      ? (baseClient.forNode(clean) as VerdorClient)
      : baseClient;
  if (
    typeof client.listAutomations === 'function' ||
    typeof client.updateAutomation === 'function' ||
    typeof client.getAutomation === 'function' ||
    typeof client.createAutomation === 'function' ||
    typeof client.deleteAutomation === 'function' ||
    typeof client.runAutomation === 'function' ||
    typeof client.listAutomationRuns === 'function' ||
    typeof client.getAutomationRun === 'function' ||
    typeof client.previewAutomationSchedule === 'function' ||
    typeof client.rotateAutomationWebhookSecret === 'function'
  ) {
    return client;
  }
  return client.automation ?? null;
}

/** 识别旧版后台服务未实现 `AutomationService` 的错误（gRPC 12 / HTTP 404 / 501）。 */
export function isAutomationUnimplementedError(error: unknown): boolean {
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

function generateRunRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `run-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function upsertScheduleInList(
  schedules: readonly AutomationScheduleDto[],
  schedule: AutomationScheduleDto,
): AutomationScheduleDto[] {
  const exists = schedules.some((item) => item.scheduleId === schedule.scheduleId);
  if (!exists) {
    return [schedule, ...schedules];
  }
  return schedules.map((item) => (item.scheduleId === schedule.scheduleId ? schedule : item));
}

function scheduleToInput(
  schedule: AutomationScheduleDto,
  overrides?: Partial<AutomationScheduleInputDto>,
): AutomationScheduleInputDto {
  return {
    title: schedule.title,
    enabled: schedule.enabled,
    triggerKind: schedule.triggerKind,
    timeRule: schedule.timeRule,
    gitTrigger: schedule.gitTrigger,
    sessionMode: schedule.sessionMode,
    targetSessionId: schedule.targetSessionId,
    projectId: schedule.projectId,
    workspaceRoot: schedule.workspaceRoot,
    harnessKind: schedule.harnessKind,
    providerId: schedule.providerId,
    accountId: schedule.accountId,
    modelProvider: schedule.modelProvider,
    modelId: schedule.modelId,
    instructionText: schedule.instructionText,
    maxRetries: schedule.maxRetries,
    busyPolicy: schedule.busyPolicy,
    ...overrides,
  };
}

function findScheduleOwnerNode(
  byNode: Readonly<Record<string, PerNodeAutomationBucket>>,
  scheduleId: string,
  preferredNodeId?: string | null,
): string | null {
  const pref = (preferredNodeId ?? '').trim();
  if (pref && byNode[pref]?.schedules.some((s) => s.scheduleId === scheduleId)) {
    return pref;
  }
  for (const [nodeId, bucket] of Object.entries(byNode)) {
    if (bucket.schedules.some((s) => s.scheduleId === scheduleId)) {
      return nodeId;
    }
  }
  return null;
}

function findRunOwnerNode(
  byNode: Readonly<Record<string, PerNodeAutomationBucket>>,
  runId: string,
  preferredNodeId?: string | null,
): string | null {
  const pref = (preferredNodeId ?? '').trim();
  if (pref) {
    const bucket = byNode[pref];
    if (
      bucket &&
      (bucket.runDetailById[runId] ||
        Object.values(bucket.runsBySchedule).some((runs) => runs.some((r) => r.runId === runId)))
    ) {
      return pref;
    }
  }
  for (const [nodeId, bucket] of Object.entries(byNode)) {
    if (
      bucket.runDetailById[runId] ||
      Object.values(bucket.runsBySchedule).some((runs) => runs.some((r) => r.runId === runId))
    ) {
      return nodeId;
    }
  }
  return null;
}

function buildTopLevelProjectionFromBucket(
  nodeId: string,
  bucket: PerNodeAutomationBucket,
  prev: AutomationStoreState,
): Partial<AutomationStoreState> {
  const hasPrevSelected =
    prev.selectedScheduleId !== null &&
    bucket.schedules.some((item) => item.scheduleId === prev.selectedScheduleId);
  const nextSelected = hasPrevSelected
    ? prev.selectedScheduleId
    : bucket.schedules[0]?.scheduleId ?? null;
  const nextSelectedNode = hasPrevSelected
    ? (prev.selectedScheduleNodeId ?? nodeId)
    : nextSelected
      ? nodeId
      : null;

  return {
    schedules: bucket.schedules,
    automationEnabled: bucket.automationEnabled,
    webhookEnabled: bucket.webhookEnabled,
    webhookListenAddr: bucket.webhookListenAddr,
    activeRunCount: bucket.activeRunCount,
    maxConcurrentRuns: bucket.maxConcurrentRuns,
    selectedScheduleId: nextSelected,
    selectedScheduleNodeId: nextSelectedNode,
    runsByScheduleId: bucket.runsBySchedule,
    nextCursorByScheduleId: bucket.nextCursorBySchedule,
    runDetailById: bucket.runDetailById,
    loading: bucket.loading,
    error: bucket.error,
    unsupportedByOldDaemon: bucket.unsupportedByOldDaemon,
    lastLoadedNodeKey: nodeId,
  };
}

// ==============================
// 导出 Automation Store 实例
// ==============================

/** `[Renderer]` 管理多设备持久化自动化计划与历史运行记录的 Zustand Store（`design/0065`、`design/0085`）。 */
export const useAutomationStore = create<AutomationStoreState>((set, get) => {
  const loadNodeInternal = async (
    rawNodeId: string,
    options: (LoadAutomationOptions & { readonly requireStillFocused?: boolean }) | undefined,
  ): Promise<boolean> => {
    const targetNodeId = resolveExplicitOrDefaultNodeId(rawNodeId);
    const requireStillFocused = Boolean(options?.requireStillFocused);
    const api = resolveAutomationApi(targetNodeId);
    const nodeGen = nextNodeGen(listRequestGenByNode, targetNodeId);
    const globalGen = requireStillFocused ? ++globalListRequestGen : globalListRequestGen;

    const isStale = () => {
      if (listRequestGenByNode.get(targetNodeId) !== nodeGen) return true;
      if (requireStillFocused) {
        if (globalGen !== globalListRequestGen || resolveNodeKey() !== targetNodeId) {
          return true;
        }
      }
      return false;
    };

    const isFocusedNode = () => resolveNodeKey() === targetNodeId;

    if (!api || typeof api.listAutomations !== 'function') {
      const nextBucket: PerNodeAutomationBucket = {
        ...createEmptyAutomationBucket(),
        loaded: true,
        loading: false,
        error: null,
        unsupportedByOldDaemon: true,
      };
      set((prev) => {
        const nextByNode = { ...prev.byNode, [targetNodeId]: nextBucket };
        if (requireStillFocused || isFocusedNode()) {
          return {
            byNode: nextByNode,
            schedules: [],
            selectedScheduleId: null,
            selectedScheduleNodeId: null,
            runsByScheduleId: {},
            nextCursorByScheduleId: {},
            runDetailById: {},
            loading: false,
            error: null,
            unsupportedByOldDaemon: true,
            lastLoadedNodeKey: targetNodeId,
          };
        }
        return { byNode: nextByNode };
      });
      return false;
    }

    const prevState = get();
    const prevBucket = prevState.byNode[targetNodeId] ?? createEmptyAutomationBucket();
    const nodeChanged =
      requireStillFocused &&
      prevState.lastLoadedNodeKey !== null &&
      prevState.lastLoadedNodeKey !== targetNodeId;

    if (!options?.silent || nodeChanged) {
      set((prev) => {
        const currentBucket = prev.byNode[targetNodeId] ?? createEmptyAutomationBucket();
        const loadingBucket: PerNodeAutomationBucket = {
          ...currentBucket,
          loading: true,
          error: null,
        };
        const nextByNode = { ...prev.byNode, [targetNodeId]: loadingBucket };
        if (requireStillFocused || isFocusedNode()) {
          return {
            byNode: nextByNode,
            loading: true,
            error: null,
            ...(nodeChanged
              ? {
                  schedules: prevBucket.loaded ? prevBucket.schedules : [],
                  selectedScheduleId: null,
                  selectedScheduleNodeId: null,
                  runsByScheduleId: prevBucket.loaded ? prevBucket.runsBySchedule : {},
                  nextCursorByScheduleId: prevBucket.loaded ? prevBucket.nextCursorBySchedule : {},
                  runDetailById: prevBucket.loaded ? prevBucket.runDetailById : {},
                  unsupportedByOldDaemon: false,
                }
              : {}),
          };
        }
        return { byNode: nextByNode };
      });
    }

    try {
      const raw = await api.listAutomations({
        ...(options?.projectId ? { projectId: options.projectId } : {}),
        ...(options?.triggerKind ? { triggerKind: options.triggerKind } : {}),
      });
      if (isStale()) return false;

      const result = normalizeListAutomationsResult(raw);
      set((prev) => {
        const existingBucket = prev.byNode[targetNodeId] ?? createEmptyAutomationBucket();
        const nextBucket: PerNodeAutomationBucket = {
          ...existingBucket,
          schedules: result.schedules,
          automationEnabled: result.automationEnabled,
          webhookEnabled: result.webhookEnabled,
          webhookListenAddr: result.webhookListenAddr,
          activeRunCount: result.activeRunCount,
          maxConcurrentRuns: result.maxConcurrentRuns,
          loaded: true,
          loading: false,
          error: null,
          unsupportedByOldDaemon: false,
        };
        const nextByNode = { ...prev.byNode, [targetNodeId]: nextBucket };
        const shouldProjectTopLevel = requireStillFocused || isFocusedNode();
        if (shouldProjectTopLevel) {
          return {
            byNode: nextByNode,
            ...buildTopLevelProjectionFromBucket(targetNodeId, nextBucket, prev),
          };
        }
        const anyStillLoading = Object.values(nextByNode).some((b) => b.loading);
        return {
          byNode: nextByNode,
          loading: anyStillLoading,
        };
      });
      return true;
    } catch (err) {
      if (isStale()) return false;

      if (isAutomationUnimplementedError(err)) {
        const unsupportedBucket: PerNodeAutomationBucket = {
          ...createEmptyAutomationBucket(),
          loaded: true,
          loading: false,
          error: null,
          unsupportedByOldDaemon: true,
        };
        set((prev) => {
          const nextByNode = { ...prev.byNode, [targetNodeId]: unsupportedBucket };
          if (requireStillFocused || isFocusedNode()) {
            return {
              byNode: nextByNode,
              schedules: [],
              selectedScheduleId: null,
              selectedScheduleNodeId: null,
              runsByScheduleId: {},
              nextCursorByScheduleId: {},
              runDetailById: {},
              loading: false,
              error: null,
              unsupportedByOldDaemon: true,
              lastLoadedNodeKey: targetNodeId,
            };
          }
          return {
            byNode: nextByNode,
            loading: Object.values(nextByNode).some((b) => b.loading),
          };
        });
        return false;
      }

      const errorMsg = err instanceof Error ? err.message : String(err);
      set((prev) => {
        const existingBucket = prev.byNode[targetNodeId] ?? createEmptyAutomationBucket();
        const erroredBucket: PerNodeAutomationBucket = {
          ...existingBucket,
          loading: false,
          error: errorMsg,
          unsupportedByOldDaemon: false,
        };
        const nextByNode = { ...prev.byNode, [targetNodeId]: erroredBucket };
        if (requireStillFocused || isFocusedNode()) {
          return {
            byNode: nextByNode,
            loading: false,
            error: errorMsg,
            unsupportedByOldDaemon: false,
            lastLoadedNodeKey: targetNodeId,
          };
        }
        return {
          byNode: nextByNode,
          loading: Object.values(nextByNode).some((b) => b.loading),
        };
      });
      return false;
    }
  };

  return {
    byNode: {},
    schedules: [],
    automationEnabled: true,
    webhookEnabled: false,
    webhookListenAddr: '',
    activeRunCount: 0,
    maxConcurrentRuns: 2,
    selectedScheduleId: null,
    selectedScheduleNodeId: null,
    triggerFilter: 'all',
    runsByScheduleId: {},
    nextCursorByScheduleId: {},
    runDetailById: {},
    loading: false,
    runsLoadingScheduleId: null,
    runDetailLoadingId: null,
    mutating: false,
    error: null,
    unsupportedByOldDaemon: false,
    lastLoadedNodeKey: null,

    setTriggerFilter: (filter) => {
      set({ triggerFilter: filter });
    },

    selectSchedule: (scheduleId, nodeId) => {
      const trimmed = scheduleId?.trim() || null;
      const cleanNode = nodeId?.trim() || null;
      set((prev) => {
        const resolvedNode = trimmed
          ? cleanNode ||
            findScheduleOwnerNode(prev.byNode, trimmed, prev.selectedScheduleNodeId) ||
            prev.lastLoadedNodeKey ||
            resolveNodeKey()
          : null;
        return {
          selectedScheduleId: trimmed,
          selectedScheduleNodeId: resolvedNode,
        };
      });
    },

    upsertSchedule: (schedule, nodeId) => {
      const normalized = normalizeAutomationSchedule(schedule);
      if (!normalized.scheduleId) return;
      const targetNodeId = resolveExplicitOrDefaultNodeId(nodeId);
      set((prev) => {
        const bucket = prev.byNode[targetNodeId] ?? createEmptyAutomationBucket();
        const nextSchedules = upsertScheduleInList(bucket.schedules, normalized);
        const nextBucket: PerNodeAutomationBucket = {
          ...bucket,
          schedules: nextSchedules,
          loaded: true,
          unsupportedByOldDaemon: false,
        };
        const nextByNode = { ...prev.byNode, [targetNodeId]: nextBucket };
        if (resolveNodeKey() === targetNodeId || Object.keys(prev.byNode).length === 0) {
          return {
            byNode: nextByNode,
            schedules: upsertScheduleInList(prev.schedules, normalized),
            unsupportedByOldDaemon: false,
          };
        }
        return { byNode: nextByNode };
      });
    },

    getSchedulesForScope: (viewScope) => {
      const state = get();
      const conn = useConnectionStore.getState();
      const scope = (viewScope ?? (conn.devices.length > 0 ? conn.viewScope : resolveNodeKey())).trim() || 'all';

      if (scope !== 'all') {
        const bucket = state.byNode[scope];
        if (bucket) {
          return bucket.schedules.map((item) => ({ ...item, nodeId: scope }));
        }
        // 兼容单节点直接 setState({ schedules }) 的轻量单元测试
        if (Object.keys(state.byNode).length === 0 && state.schedules.length > 0) {
          return state.schedules.map((item) => ({ ...item, nodeId: scope }));
        }
        return [];
      }

      const entries: AutomationScheduleWithNode[] = [];
      const hasDevices = conn.devices.length > 0;
      const bucketEntries = Object.entries(state.byNode);
      if (bucketEntries.length === 0 && state.schedules.length > 0) {
        const fallbackNode = resolveNodeKey();
        return state.schedules.map((item) => ({ ...item, nodeId: fallbackNode }));
      }
      for (const [nodeId, bucket] of bucketEntries) {
        if (hasDevices && conn.devicesById[nodeId] && !isDeviceLive(conn.devicesById[nodeId])) {
          continue;
        }
        for (const item of bucket.schedules) {
          entries.push({ ...item, nodeId });
        }
      }
      entries.sort((a, b) => {
        if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
        return (b.updatedUnixMs || 0) - (a.updatedUnixMs || 0);
      });
      return entries;
    },

    loadForNode: async (nodeId, options) => {
      return loadNodeInternal(nodeId, { ...options, requireStillFocused: false });
    },

    loadForConnectedNodes: async (options) => {
      const connected = useConnectionStore.getState().getConnectedDevices();
      if (connected.length === 0) {
        await get().loadAutomations(options);
        return;
      }
      if (!options?.silent) {
        set({ loading: true, error: null });
      }
      await Promise.allSettled(
        connected.map((device) => loadNodeInternal(device.deviceId, { ...options, requireStillFocused: false })),
      );
      set((prev) => ({
        loading: Object.values(prev.byNode).some((b) => b.loading),
      }));
    },

    loadAutomations: async (options) => {
      return loadNodeInternal(resolveNodeKey(), { ...options, requireStillFocused: true });
    },

    loadRuns: async (scheduleId, options) => {
      const trimmed = scheduleId.trim();
      if (!trimmed) return;

      const state = get();
      const targetNodeId = resolveExplicitOrDefaultNodeId(
        options?.nodeId ||
          findScheduleOwnerNode(state.byNode, trimmed, state.selectedScheduleNodeId),
      );
      const api = resolveAutomationApi(targetNodeId);
      if (!api || typeof api.listAutomationRuns !== 'function') {
        set({ unsupportedByOldDaemon: true, runsLoadingScheduleId: null });
        return;
      }

      const genKey = `${targetNodeId}::${trimmed}`;
      const gen = nextNodeGen(runsRequestGenByKey, genKey);
      const explicitNode = Boolean(options?.nodeId);
      if (!options?.silent) {
        set({ runsLoadingScheduleId: trimmed });
      }

      try {
        const raw = await api.listAutomationRuns({
          scheduleId: trimmed,
          limit: options?.limit ?? 30,
          cursor: options?.cursor ?? '',
        });
        if (runsRequestGenByKey.get(genKey) !== gen) return;
        if (!explicitNode && resolveNodeKey() !== targetNodeId) return;

        const res = normalizeListAutomationRunsResult(raw);
        set((prev) => {
          const bucket = prev.byNode[targetNodeId] ?? createEmptyAutomationBucket();
          const existingBucketRuns = options?.append ? (bucket.runsBySchedule[trimmed] ?? []) : [];
          const seenBucket = new Set(existingBucketRuns.map((r) => r.runId));
          const mergedBucketRuns = [
            ...existingBucketRuns,
            ...res.runs.filter((r) => !seenBucket.has(r.runId)),
          ];
          const nextBucket: PerNodeAutomationBucket = {
            ...bucket,
            runsBySchedule: {
              ...bucket.runsBySchedule,
              [trimmed]: mergedBucketRuns,
            },
            nextCursorBySchedule: {
              ...bucket.nextCursorBySchedule,
              [trimmed]: res.nextCursor,
            },
            unsupportedByOldDaemon: false,
          };
          return {
            byNode: { ...prev.byNode, [targetNodeId]: nextBucket },
            runsByScheduleId: {
              ...prev.runsByScheduleId,
              [trimmed]: mergedBucketRuns,
            },
            nextCursorByScheduleId: {
              ...prev.nextCursorByScheduleId,
              [trimmed]: res.nextCursor,
            },
            runsLoadingScheduleId:
              prev.runsLoadingScheduleId === trimmed ? null : prev.runsLoadingScheduleId,
            unsupportedByOldDaemon: false,
          };
        });
      } catch (err) {
        if (runsRequestGenByKey.get(genKey) !== gen) return;
        if (!explicitNode && resolveNodeKey() !== targetNodeId) return;

        if (isAutomationUnimplementedError(err)) {
          set((prev) => {
            const bucket = prev.byNode[targetNodeId] ?? createEmptyAutomationBucket();
            return {
              byNode: {
                ...prev.byNode,
                [targetNodeId]: { ...bucket, unsupportedByOldDaemon: true },
              },
              unsupportedByOldDaemon: true,
              runsLoadingScheduleId: null,
            };
          });
          return;
        }
        set((prev) => ({
          runsLoadingScheduleId:
            prev.runsLoadingScheduleId === trimmed ? null : prev.runsLoadingScheduleId,
          error: options?.silent ? prev.error : err instanceof Error ? err.message : String(err),
        }));
      }
    },

    loadRunDetail: async (runId, nodeId) => {
      const trimmed = runId.trim();
      if (!trimmed) return null;

      const state = get();
      const targetNodeId = resolveExplicitOrDefaultNodeId(
        nodeId || findRunOwnerNode(state.byNode, trimmed, state.selectedScheduleNodeId),
      );
      const api = resolveAutomationApi(targetNodeId);
      if (!api || typeof api.getAutomationRun !== 'function') {
        set({ unsupportedByOldDaemon: true, runDetailLoadingId: null });
        return null;
      }

      const genKey = `${targetNodeId}::${trimmed}`;
      const gen = nextNodeGen(detailRequestGenByKey, genKey);
      const explicitNode = Boolean(nodeId);
      set({ runDetailLoadingId: trimmed });

      try {
        const raw = await api.getAutomationRun(trimmed);
        if (detailRequestGenByKey.get(genKey) !== gen) return null;
        if (!explicitNode && resolveNodeKey() !== targetNodeId) return null;

        const detail = normalizeAutomationRunDetail(raw);
        set((prev) => {
          const bucket = prev.byNode[targetNodeId] ?? createEmptyAutomationBucket();
          const nextBucket: PerNodeAutomationBucket = {
            ...bucket,
            runDetailById: {
              ...bucket.runDetailById,
              [trimmed]: detail,
            },
          };
          return {
            byNode: { ...prev.byNode, [targetNodeId]: nextBucket },
            runDetailById: {
              ...prev.runDetailById,
              [trimmed]: detail,
            },
            runDetailLoadingId: prev.runDetailLoadingId === trimmed ? null : prev.runDetailLoadingId,
          };
        });
        return detail;
      } catch (err) {
        if (detailRequestGenByKey.get(genKey) !== gen) return null;
        if (!explicitNode && resolveNodeKey() !== targetNodeId) return null;
        set((prev) => ({
          runDetailLoadingId: prev.runDetailLoadingId === trimmed ? null : prev.runDetailLoadingId,
        }));
        if (isAutomationUnimplementedError(err)) {
          set({ unsupportedByOldDaemon: true });
        }
        return null;
      }
    },

    createAutomation: async (input, targetNodeId) => {
      const resolvedNodeId = resolveExplicitOrDefaultNodeId(targetNodeId);
      const api = resolveAutomationApi(resolvedNodeId);
      if (!api || typeof api.createAutomation !== 'function') {
        throw new Error('UNIMPLEMENTED: AutomationService.CreateAutomation');
      }
      set({ mutating: true, error: null });
      try {
        const res = normalizeCreateAutomationResult(await api.createAutomation(input));
        set((prev) => {
          const bucket = prev.byNode[resolvedNodeId] ?? createEmptyAutomationBucket();
          const nextBucketSchedules = [
            res.schedule,
            ...bucket.schedules.filter((s) => s.scheduleId !== res.schedule.scheduleId),
          ];
          const nextBucket: PerNodeAutomationBucket = {
            ...bucket,
            schedules: nextBucketSchedules,
            loaded: true,
            unsupportedByOldDaemon: false,
          };
          const nextByNode = { ...prev.byNode, [resolvedNodeId]: nextBucket };
          const shouldProject = resolveNodeKey() === resolvedNodeId;
          return {
            byNode: nextByNode,
            ...(shouldProject
              ? {
                  schedules: nextBucketSchedules,
                  unsupportedByOldDaemon: false,
                }
              : {}),
            selectedScheduleId: res.schedule.scheduleId,
            selectedScheduleNodeId: resolvedNodeId,
            mutating: false,
          };
        });
        return res;
      } catch (err) {
        set({ mutating: false });
        throw err;
      }
    },

    updateAutomation: async (req, targetNodeId) => {
      const state = get();
      const resolvedNodeId = resolveExplicitOrDefaultNodeId(
        targetNodeId ||
          findScheduleOwnerNode(state.byNode, req.scheduleId, state.selectedScheduleNodeId),
      );
      const api = resolveAutomationApi(resolvedNodeId);
      if (!api || typeof api.updateAutomation !== 'function') {
        throw new Error('UNIMPLEMENTED: AutomationService.UpdateAutomation');
      }
      set({ mutating: true, error: null });
      try {
        const updated = normalizeAutomationSchedule(await api.updateAutomation(req));
        set((prev) => {
          const bucket = prev.byNode[resolvedNodeId] ?? createEmptyAutomationBucket();
          const nextBucketSchedules = upsertScheduleInList(bucket.schedules, updated);
          const nextBucket: PerNodeAutomationBucket = {
            ...bucket,
            schedules: nextBucketSchedules,
            loaded: true,
            unsupportedByOldDaemon: false,
          };
          const nextByNode = { ...prev.byNode, [resolvedNodeId]: nextBucket };
          const shouldProject = resolveNodeKey() === resolvedNodeId;
          return {
            byNode: nextByNode,
            ...(shouldProject
              ? {
                  schedules: nextBucketSchedules,
                  unsupportedByOldDaemon: false,
                }
              : {}),
            mutating: false,
          };
        });
        return updated;
      } catch (err) {
        set({ mutating: false });
        throw err;
      }
    },

    toggleEnabled: async (schedule, enabled, targetNodeId) => {
      const ownerNodeId = targetNodeId || schedule.nodeId;
      return get().updateAutomation(
        {
          scheduleId: schedule.scheduleId,
          expectedRevision: schedule.revision,
          input: scheduleToInput(schedule, { enabled }),
        },
        ownerNodeId,
      );
    },

    deleteAutomation: async (schedule, targetNodeId) => {
      const state = get();
      const resolvedNodeId = resolveExplicitOrDefaultNodeId(
        targetNodeId ||
          schedule.nodeId ||
          findScheduleOwnerNode(state.byNode, schedule.scheduleId, state.selectedScheduleNodeId),
      );
      const api = resolveAutomationApi(resolvedNodeId);
      if (!api || typeof api.deleteAutomation !== 'function') {
        throw new Error('UNIMPLEMENTED: AutomationService.DeleteAutomation');
      }
      set({ mutating: true, error: null });
      try {
        const res = await api.deleteAutomation({
          scheduleId: schedule.scheduleId,
          expectedRevision: schedule.revision,
        });
        set((prev) => {
          const bucket = prev.byNode[resolvedNodeId] ?? createEmptyAutomationBucket();
          const remainingBucketSchedules = bucket.schedules.filter(
            (item) => item.scheduleId !== schedule.scheduleId,
          );
          const nextBucketRuns = { ...bucket.runsBySchedule };
          delete nextBucketRuns[schedule.scheduleId];
          const nextBucket: PerNodeAutomationBucket = {
            ...bucket,
            schedules: remainingBucketSchedules,
            runsBySchedule: nextBucketRuns,
          };
          const nextByNode = { ...prev.byNode, [resolvedNodeId]: nextBucket };

          const shouldProject = resolveNodeKey() === resolvedNodeId;
          const remainingTop = shouldProject
            ? remainingBucketSchedules
            : prev.schedules;

          let nextSelectedId = prev.selectedScheduleId;
          let nextSelectedNodeId = prev.selectedScheduleNodeId;
          if (
            prev.selectedScheduleId === schedule.scheduleId &&
            (!prev.selectedScheduleNodeId || prev.selectedScheduleNodeId === resolvedNodeId)
          ) {
            if (remainingBucketSchedules[0]) {
              nextSelectedId = remainingBucketSchedules[0].scheduleId;
              nextSelectedNodeId = resolvedNodeId;
            } else {
              const fallbackNodeEntry = Object.entries(nextByNode).find(
                ([, b]) => b.schedules.length > 0,
              );
              nextSelectedId = fallbackNodeEntry?.[1].schedules[0]?.scheduleId ?? null;
              nextSelectedNodeId = fallbackNodeEntry?.[0] ?? null;
            }
          }

          const nextTopRuns = { ...prev.runsByScheduleId };
          if (shouldProject) {
            delete nextTopRuns[schedule.scheduleId];
          }
          return {
            byNode: nextByNode,
            schedules: remainingTop,
            selectedScheduleId: nextSelectedId,
            selectedScheduleNodeId: nextSelectedNodeId,
            runsByScheduleId: nextTopRuns,
            mutating: false,
          };
        });
        return Boolean(res.deleted);
      } catch (err) {
        set({ mutating: false });
        throw err;
      }
    },

    runNow: async (schedule, targetNodeId) => {
      const state = get();
      const resolvedNodeId = resolveExplicitOrDefaultNodeId(
        targetNodeId ||
          schedule.nodeId ||
          findScheduleOwnerNode(state.byNode, schedule.scheduleId, state.selectedScheduleNodeId),
      );
      const api = resolveAutomationApi(resolvedNodeId);
      if (!api || typeof api.runAutomation !== 'function') {
        throw new Error('UNIMPLEMENTED: AutomationService.RunAutomation');
      }
      set({ mutating: true, error: null });
      try {
        const res = normalizeRunAutomationResult(
          await api.runAutomation({
            scheduleId: schedule.scheduleId,
            requestId: generateRunRequestId(),
            expectedRevision: schedule.revision,
          }),
        );
        set((prev) => {
          const bucket = prev.byNode[resolvedNodeId] ?? createEmptyAutomationBucket();
          const prevBucketRuns = bucket.runsBySchedule[schedule.scheduleId] ?? [];
          const nextBucketRuns = [
            res.run,
            ...prevBucketRuns.filter((item) => item.runId !== res.run.runId),
          ];
          const nextBucketSchedules = bucket.schedules.map((item) =>
            item.scheduleId === schedule.scheduleId ? { ...item, latestRun: res.run } : item,
          );
          const nextBucket: PerNodeAutomationBucket = {
            ...bucket,
            schedules: nextBucketSchedules,
            runsBySchedule: {
              ...bucket.runsBySchedule,
              [schedule.scheduleId]: nextBucketRuns,
            },
          };
          const nextByNode = { ...prev.byNode, [resolvedNodeId]: nextBucket };
          const shouldProject = resolveNodeKey() === resolvedNodeId;
          return {
            byNode: nextByNode,
            ...(shouldProject
              ? {
                  schedules: nextBucketSchedules,
                  runsByScheduleId: {
                    ...prev.runsByScheduleId,
                    [schedule.scheduleId]: nextBucketRuns,
                  },
                }
              : {
                  runsByScheduleId: {
                    ...prev.runsByScheduleId,
                    [schedule.scheduleId]: nextBucketRuns,
                  },
                }),
            mutating: false,
          };
        });
        return res;
      } catch (err) {
        set({ mutating: false });
        throw err;
      }
    },

    previewSchedule: async (req, targetNodeId) => {
      const resolvedNodeId = resolveExplicitOrDefaultNodeId(targetNodeId);
      const api = resolveAutomationApi(resolvedNodeId);
      if (!api || typeof api.previewAutomationSchedule !== 'function') {
        throw new Error('UNIMPLEMENTED: AutomationService.PreviewAutomationSchedule');
      }
      return normalizePreviewAutomationScheduleResult(await api.previewAutomationSchedule(req));
    },

    rotateWebhookSecret: async (schedule, targetNodeId) => {
      const state = get();
      const resolvedNodeId = resolveExplicitOrDefaultNodeId(
        targetNodeId ||
          schedule.nodeId ||
          findScheduleOwnerNode(state.byNode, schedule.scheduleId, state.selectedScheduleNodeId),
      );
      const api = resolveAutomationApi(resolvedNodeId);
      if (!api || typeof api.rotateAutomationWebhookSecret !== 'function') {
        throw new Error('UNIMPLEMENTED: AutomationService.RotateAutomationWebhookSecret');
      }
      set({ mutating: true, error: null });
      try {
        const res = normalizeRotateAutomationWebhookSecretResult(
          await api.rotateAutomationWebhookSecret({
            scheduleId: schedule.scheduleId,
            expectedRevision: schedule.revision,
          }),
        );
        set((prev) => {
          const bucket = prev.byNode[resolvedNodeId] ?? createEmptyAutomationBucket();
          const nextBucketSchedules = bucket.schedules.map((item) =>
            item.scheduleId === res.schedule.scheduleId ? res.schedule : item,
          );
          const nextBucket: PerNodeAutomationBucket = {
            ...bucket,
            schedules: nextBucketSchedules,
          };
          const nextByNode = { ...prev.byNode, [resolvedNodeId]: nextBucket };
          return {
            byNode: nextByNode,
            ...(resolveNodeKey() === resolvedNodeId ? { schedules: nextBucketSchedules } : {}),
            mutating: false,
          };
        });
        return res;
      } catch (err) {
        set({ mutating: false });
        throw err;
      }
    },

    handleNotice: (frame) => {
      const rawNotice = frame.automationChanged;
      if (frame.payload !== 'automationChanged' && !rawNotice) return;
      if (!rawNotice) return;

      const notice = normalizeAutomationChangedNotice(rawNotice);
      const state = get();
      const explicitNodeId = frame.nodeId?.trim();
      const targetNodeId = resolveExplicitOrDefaultNodeId(explicitNodeId);
      const bucket = state.byNode[targetNodeId];
      if (bucket ? bucket.unsupportedByOldDaemon : state.unsupportedByOldDaemon) return;

      if (explicitNodeId) {
        void state.loadForNode(targetNodeId, { silent: true });
      } else {
        void state.loadAutomations({ silent: true });
      }

      const activeScheduleId = state.selectedScheduleId;
      const activeScheduleMatchesNode =
        !state.selectedScheduleNodeId || state.selectedScheduleNodeId === targetNodeId;
      if (
        activeScheduleId &&
        activeScheduleMatchesNode &&
        (!notice.scheduleId || notice.scheduleId === activeScheduleId)
      ) {
        void state.loadRuns(activeScheduleId, {
          silent: true,
          ...(explicitNodeId ? { nodeId: targetNodeId } : {}),
        });
      }
      if (
        notice.runId &&
        (bucket?.runDetailById[notice.runId] || state.runDetailById[notice.runId])
      ) {
        void state.loadRunDetail(notice.runId, explicitNodeId ? targetNodeId : undefined);
      }
    },

    resetNode: (nodeId) => {
      const clean = nodeId.trim();
      if (!clean) return;
      nextNodeGen(listRequestGenByNode, clean);
      for (const key of Array.from(runsRequestGenByKey.keys())) {
        if (key.startsWith(`${clean}::`)) {
          runsRequestGenByKey.set(key, (runsRequestGenByKey.get(key) ?? 0) + 1);
        }
      }
      for (const key of Array.from(detailRequestGenByKey.keys())) {
        if (key.startsWith(`${clean}::`)) {
          detailRequestGenByKey.set(key, (detailRequestGenByKey.get(key) ?? 0) + 1);
        }
      }

      set((prev) => {
        if (!(clean in prev.byNode) && prev.lastLoadedNodeKey !== clean) {
          return prev;
        }
        const nextByNode = { ...prev.byNode };
        delete nextByNode[clean];

        const wasFocused = prev.lastLoadedNodeKey === clean || resolveNodeKey() === clean;
        const wasSelectedNode = prev.selectedScheduleNodeId === clean;
        let nextSelectedId = prev.selectedScheduleId;
        let nextSelectedNodeId = prev.selectedScheduleNodeId;
        if (wasSelectedNode) {
          const fallbackEntry = Object.entries(nextByNode).find(([, b]) => b.schedules.length > 0);
          nextSelectedId = fallbackEntry?.[1].schedules[0]?.scheduleId ?? null;
          nextSelectedNodeId = fallbackEntry?.[0] ?? null;
        }

        if (!wasFocused) {
          return {
            byNode: nextByNode,
            selectedScheduleId: nextSelectedId,
            selectedScheduleNodeId: nextSelectedNodeId,
          };
        }

        const currentFocused = resolveNodeKey();
        const fallbackBucket =
          currentFocused !== clean ? nextByNode[currentFocused] : undefined;
        if (fallbackBucket) {
          return {
            byNode: nextByNode,
            ...buildTopLevelProjectionFromBucket(currentFocused, fallbackBucket, prev),
            selectedScheduleId: nextSelectedId,
            selectedScheduleNodeId: nextSelectedNodeId,
          };
        }

        return {
          byNode: nextByNode,
          schedules: [],
          automationEnabled: true,
          webhookEnabled: false,
          webhookListenAddr: '',
          activeRunCount: 0,
          maxConcurrentRuns: 2,
          selectedScheduleId: nextSelectedId,
          selectedScheduleNodeId: nextSelectedNodeId,
          runsByScheduleId: {},
          nextCursorByScheduleId: {},
          runDetailById: {},
          loading: Object.values(nextByNode).some((b) => b.loading),
          error: null,
          unsupportedByOldDaemon: false,
          lastLoadedNodeKey: prev.lastLoadedNodeKey === clean ? null : prev.lastLoadedNodeKey,
        };
      });
    },

    reset: () => {
      globalListRequestGen += 1;
      listRequestGenByNode.clear();
      runsRequestGenByKey.clear();
      detailRequestGenByKey.clear();
      set({
        byNode: {},
        schedules: [],
        automationEnabled: true,
        webhookEnabled: false,
        webhookListenAddr: '',
        activeRunCount: 0,
        maxConcurrentRuns: 2,
        selectedScheduleId: null,
        selectedScheduleNodeId: null,
        triggerFilter: 'all',
        runsByScheduleId: {},
        nextCursorByScheduleId: {},
        runDetailById: {},
        loading: false,
        runsLoadingScheduleId: null,
        runDetailLoadingId: null,
        mutating: false,
        error: null,
        unsupportedByOldDaemon: false,
        lastLoadedNodeKey: null,
      });
    },
  };
});
