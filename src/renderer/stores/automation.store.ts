/**
 * `[Renderer]` 幽篁「自动化管理」全局状态库（`design/0065`）。
 *
 * @remarks
 * - 所有异步查询均采用 `(nodeKey, requestGen)` 单调代次守卫，防止快速切换设备或重连时旧响应污染新状态；
 * - 遇到旧版后台服务返回 `UNIMPLEMENTED`（gRPC 12 / HTTP 404 / 501）时优雅降级置位
 *   `unsupportedByOldDaemon: true`，绝不在前端使用 `setInterval` 伪造调度器；
 * - 响应 `WatchNotices` 推送的 `AutomationChangedNotice`，自动静默刷新计划列表、选中项与运行历史。
 */

import { create } from 'zustand';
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
import { useConnectionStore } from './connection.store';

// ==============================
// 导出状态契约与过滤类型
// ==============================

/** 计划列表按触发方式筛选键。 */
export type AutomationTriggerFilter = 'all' | AutomationTriggerKindDto;

/** 自动化管理状态库契约。 */
export interface AutomationStoreState {
  readonly schedules: readonly AutomationScheduleDto[];
  readonly automationEnabled: boolean;
  readonly webhookEnabled: boolean;
  readonly webhookListenAddr: string;
  readonly activeRunCount: number;
  readonly maxConcurrentRuns: number;
  readonly selectedScheduleId: string | null;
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
  selectSchedule: (scheduleId: string | null) => void;
  upsertSchedule: (schedule: AutomationScheduleDto) => void;
  loadAutomations: (options?: {
    readonly silent?: boolean;
    readonly projectId?: string;
    readonly triggerKind?: AutomationTriggerKindDto;
  }) => Promise<boolean>;
  loadRuns: (
    scheduleId: string,
    options?: {
      readonly cursor?: string;
      readonly append?: boolean;
      readonly silent?: boolean;
      readonly limit?: number;
    },
  ) => Promise<void>;
  loadRunDetail: (runId: string) => Promise<AutomationRunDetailDto | null>;
  createAutomation: (input: AutomationScheduleInputDto) => Promise<CreateAutomationResultDto>;
  updateAutomation: (req: UpdateAutomationInputDto) => Promise<AutomationScheduleDto>;
  toggleEnabled: (
    schedule: AutomationScheduleDto,
    enabled: boolean,
  ) => Promise<AutomationScheduleDto>;
  deleteAutomation: (schedule: AutomationScheduleDto) => Promise<boolean>;
  runNow: (schedule: AutomationScheduleDto) => Promise<RunAutomationResultDto>;
  previewSchedule: (
    req: PreviewAutomationScheduleInputDto,
  ) => Promise<PreviewAutomationScheduleResultDto>;
  rotateWebhookSecret: (
    schedule: AutomationScheduleDto,
  ) => Promise<RotateAutomationWebhookSecretResultDto>;
  handleNotice: (frame: NoticeFrame__Output) => void;
  reset: () => void;
}

// ==============================
// 私有代次守卫与错误识别辅助
// ==============================

let listRequestGen = 0;
let runsRequestGen = 0;
let detailRequestGen = 0;

function resolveNodeKey(): string {
  const conn = useConnectionStore.getState();
  return conn.activeNodeId || conn.connection.endpointAddress || 'default';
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

function resolveAutomationApi() {
  const client = getVerdorClient();
  if (
    typeof client.listAutomations === 'function' ||
    typeof client.updateAutomation === 'function' ||
    typeof client.getAutomation === 'function'
  ) {
    return client;
  }
  return client.automation ?? null;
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

// ==============================
// 导出 Automation Store 实例
// ==============================

export const useAutomationStore = create<AutomationStoreState>((set, get) => ({
  schedules: [],
  automationEnabled: true,
  webhookEnabled: false,
  webhookListenAddr: '',
  activeRunCount: 0,
  maxConcurrentRuns: 2,
  selectedScheduleId: null,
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

  selectSchedule: (scheduleId) => {
    const trimmed = scheduleId?.trim() || null;
    set({ selectedScheduleId: trimmed });
  },

  upsertSchedule: (schedule) => {
    const normalized = normalizeAutomationSchedule(schedule);
    if (!normalized.scheduleId) return;
    set((prev) => ({
      schedules: upsertScheduleInList(prev.schedules, normalized),
      unsupportedByOldDaemon: false,
    }));
  },

  loadAutomations: async (options) => {
    const api = resolveAutomationApi();
    const expectedNode = resolveNodeKey();
    const gen = ++listRequestGen;

    if (!api || typeof api.listAutomations !== 'function') {
      set({
        schedules: [],
        loading: false,
        error: null,
        unsupportedByOldDaemon: true,
        lastLoadedNodeKey: expectedNode,
      });
      return false;
    }

    const nodeChanged = get().lastLoadedNodeKey !== null && get().lastLoadedNodeKey !== expectedNode;
    if (!options?.silent || nodeChanged) {
      set({
        loading: true,
        error: null,
        ...(nodeChanged
          ? {
              schedules: [],
              selectedScheduleId: null,
              runsByScheduleId: {},
              nextCursorByScheduleId: {},
              runDetailById: {},
              unsupportedByOldDaemon: false,
            }
          : {}),
      });
    }

    try {
      const raw = await api.listAutomations({
        ...(options?.projectId ? { projectId: options.projectId } : {}),
        ...(options?.triggerKind ? { triggerKind: options.triggerKind } : {}),
      });
      if (gen !== listRequestGen || resolveNodeKey() !== expectedNode) {
        return false;
      }
      const result = normalizeListAutomationsResult(raw);
      set((prev) => {
        const hasPrevSelected =
          prev.selectedScheduleId !== null &&
          result.schedules.some((item) => item.scheduleId === prev.selectedScheduleId);
        const nextSelected = hasPrevSelected
          ? prev.selectedScheduleId
          : result.schedules[0]?.scheduleId ?? null;
        return {
          schedules: result.schedules,
          automationEnabled: result.automationEnabled,
          webhookEnabled: result.webhookEnabled,
          webhookListenAddr: result.webhookListenAddr,
          activeRunCount: result.activeRunCount,
          maxConcurrentRuns: result.maxConcurrentRuns,
          selectedScheduleId: nextSelected,
          loading: false,
          error: null,
          unsupportedByOldDaemon: false,
          lastLoadedNodeKey: expectedNode,
        };
      });
      return true;
    } catch (err) {
      if (gen !== listRequestGen || resolveNodeKey() !== expectedNode) {
        return false;
      }
      if (isAutomationUnimplementedError(err)) {
        set({
          schedules: [],
          selectedScheduleId: null,
          runsByScheduleId: {},
          nextCursorByScheduleId: {},
          runDetailById: {},
          loading: false,
          error: null,
          unsupportedByOldDaemon: true,
          lastLoadedNodeKey: expectedNode,
        });
        return false;
      }
      set({
        loading: false,
        error: err instanceof Error ? err.message : String(err),
        unsupportedByOldDaemon: false,
        lastLoadedNodeKey: expectedNode,
      });
      return false;
    }
  },

  loadRuns: async (scheduleId, options) => {
    const trimmed = scheduleId.trim();
    if (!trimmed) return;
    const api = resolveAutomationApi();
    if (!api || typeof api.listAutomationRuns !== 'function') {
      set({ unsupportedByOldDaemon: true, runsLoadingScheduleId: null });
      return;
    }

    const expectedNode = resolveNodeKey();
    const gen = ++runsRequestGen;
    if (!options?.silent) {
      set({ runsLoadingScheduleId: trimmed });
    }

    try {
      const raw = await api.listAutomationRuns({
        scheduleId: trimmed,
        limit: options?.limit ?? 30,
        cursor: options?.cursor ?? '',
      });
      if (gen !== runsRequestGen || resolveNodeKey() !== expectedNode) {
        return;
      }
      const res = normalizeListAutomationRunsResult(raw);
      set((prev) => {
        const existing = options?.append ? (prev.runsByScheduleId[trimmed] ?? []) : [];
        const seen = new Set(existing.map((r) => r.runId));
        const merged = [...existing, ...res.runs.filter((r) => !seen.has(r.runId))];
        return {
          runsByScheduleId: {
            ...prev.runsByScheduleId,
            [trimmed]: merged,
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
      if (gen !== runsRequestGen || resolveNodeKey() !== expectedNode) {
        return;
      }
      if (isAutomationUnimplementedError(err)) {
        set({
          unsupportedByOldDaemon: true,
          runsLoadingScheduleId: null,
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

  loadRunDetail: async (runId) => {
    const trimmed = runId.trim();
    if (!trimmed) return null;
    const api = resolveAutomationApi();
    if (!api || typeof api.getAutomationRun !== 'function') {
      set({ unsupportedByOldDaemon: true, runDetailLoadingId: null });
      return null;
    }

    const expectedNode = resolveNodeKey();
    const gen = ++detailRequestGen;
    set({ runDetailLoadingId: trimmed });

    try {
      const raw = await api.getAutomationRun(trimmed);
      if (gen !== detailRequestGen || resolveNodeKey() !== expectedNode) {
        return null;
      }
      const detail = normalizeAutomationRunDetail(raw);
      set((prev) => ({
        runDetailById: {
          ...prev.runDetailById,
          [trimmed]: detail,
        },
        runDetailLoadingId: prev.runDetailLoadingId === trimmed ? null : prev.runDetailLoadingId,
      }));
      return detail;
    } catch (err) {
      if (gen !== detailRequestGen || resolveNodeKey() !== expectedNode) {
        return null;
      }
      set((prev) => ({
        runDetailLoadingId: prev.runDetailLoadingId === trimmed ? null : prev.runDetailLoadingId,
      }));
      if (isAutomationUnimplementedError(err)) {
        set({ unsupportedByOldDaemon: true });
      }
      return null;
    }
  },

  createAutomation: async (input) => {
    const api = resolveAutomationApi();
    if (!api || typeof api.createAutomation !== 'function') {
      throw new Error('UNIMPLEMENTED: AutomationService.CreateAutomation');
    }
    const expectedNode = resolveNodeKey();
    set({ mutating: true, error: null });
    try {
      const res = normalizeCreateAutomationResult(await api.createAutomation(input));
      if (resolveNodeKey() === expectedNode) {
        set((prev) => ({
          schedules: [
            res.schedule,
            ...prev.schedules.filter((s) => s.scheduleId !== res.schedule.scheduleId),
          ],
          selectedScheduleId: res.schedule.scheduleId,
          mutating: false,
          unsupportedByOldDaemon: false,
        }));
      } else {
        set({ mutating: false });
      }
      return res;
    } catch (err) {
      set({ mutating: false });
      throw err;
    }
  },

  updateAutomation: async (req) => {
    const api = resolveAutomationApi();
    if (!api || typeof api.updateAutomation !== 'function') {
      throw new Error('UNIMPLEMENTED: AutomationService.UpdateAutomation');
    }
    const expectedNode = resolveNodeKey();
    set({ mutating: true, error: null });
    try {
      const updated = normalizeAutomationSchedule(await api.updateAutomation(req));
      if (resolveNodeKey() === expectedNode) {
        set((prev) => ({
          schedules: upsertScheduleInList(prev.schedules, updated),
          mutating: false,
          unsupportedByOldDaemon: false,
        }));
      } else {
        set({ mutating: false });
      }
      return updated;
    } catch (err) {
      set({ mutating: false });
      throw err;
    }
  },

  toggleEnabled: async (schedule, enabled) => {
    return get().updateAutomation({
      scheduleId: schedule.scheduleId,
      expectedRevision: schedule.revision,
      input: scheduleToInput(schedule, { enabled }),
    });
  },

  deleteAutomation: async (schedule) => {
    const api = resolveAutomationApi();
    if (!api || typeof api.deleteAutomation !== 'function') {
      throw new Error('UNIMPLEMENTED: AutomationService.DeleteAutomation');
    }
    const expectedNode = resolveNodeKey();
    set({ mutating: true, error: null });
    try {
      const res = await api.deleteAutomation({
        scheduleId: schedule.scheduleId,
        expectedRevision: schedule.revision,
      });
      if (resolveNodeKey() === expectedNode) {
        set((prev) => {
          const remaining = prev.schedules.filter((item) => item.scheduleId !== schedule.scheduleId);
          const nextSelected =
            prev.selectedScheduleId === schedule.scheduleId
              ? remaining[0]?.scheduleId ?? null
              : prev.selectedScheduleId;
          const nextRuns = { ...prev.runsByScheduleId };
          delete nextRuns[schedule.scheduleId];
          return {
            schedules: remaining,
            selectedScheduleId: nextSelected,
            runsByScheduleId: nextRuns,
            mutating: false,
          };
        });
      } else {
        set({ mutating: false });
      }
      return Boolean(res.deleted);
    } catch (err) {
      set({ mutating: false });
      throw err;
    }
  },

  runNow: async (schedule) => {
    const api = resolveAutomationApi();
    if (!api || typeof api.runAutomation !== 'function') {
      throw new Error('UNIMPLEMENTED: AutomationService.RunAutomation');
    }
    const expectedNode = resolveNodeKey();
    set({ mutating: true, error: null });
    try {
      const res = normalizeRunAutomationResult(
        await api.runAutomation({
          scheduleId: schedule.scheduleId,
          requestId: generateRunRequestId(),
          expectedRevision: schedule.revision,
        }),
      );
      if (resolveNodeKey() === expectedNode) {
        set((prev) => {
          const prevRuns = prev.runsByScheduleId[schedule.scheduleId] ?? [];
          const nextRuns = [res.run, ...prevRuns.filter((item) => item.runId !== res.run.runId)];
          return {
            schedules: prev.schedules.map((item) =>
              item.scheduleId === schedule.scheduleId ? { ...item, latestRun: res.run } : item,
            ),
            runsByScheduleId: {
              ...prev.runsByScheduleId,
              [schedule.scheduleId]: nextRuns,
            },
            mutating: false,
          };
        });
      } else {
        set({ mutating: false });
      }
      return res;
    } catch (err) {
      set({ mutating: false });
      throw err;
    }
  },

  previewSchedule: async (req) => {
    const api = resolveAutomationApi();
    if (!api || typeof api.previewAutomationSchedule !== 'function') {
      throw new Error('UNIMPLEMENTED: AutomationService.PreviewAutomationSchedule');
    }
    return normalizePreviewAutomationScheduleResult(await api.previewAutomationSchedule(req));
  },

  rotateWebhookSecret: async (schedule) => {
    const api = resolveAutomationApi();
    if (!api || typeof api.rotateAutomationWebhookSecret !== 'function') {
      throw new Error('UNIMPLEMENTED: AutomationService.RotateAutomationWebhookSecret');
    }
    const expectedNode = resolveNodeKey();
    set({ mutating: true, error: null });
    try {
      const res = normalizeRotateAutomationWebhookSecretResult(
        await api.rotateAutomationWebhookSecret({
          scheduleId: schedule.scheduleId,
          expectedRevision: schedule.revision,
        }),
      );
      if (resolveNodeKey() === expectedNode) {
        set((prev) => ({
          schedules: prev.schedules.map((item) =>
            item.scheduleId === res.schedule.scheduleId ? res.schedule : item,
          ),
          mutating: false,
        }));
      } else {
        set({ mutating: false });
      }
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
    if (state.unsupportedByOldDaemon) return;

    void state.loadAutomations({ silent: true });

    const activeScheduleId = state.selectedScheduleId;
    if (activeScheduleId && (!notice.scheduleId || notice.scheduleId === activeScheduleId)) {
      void state.loadRuns(activeScheduleId, { silent: true });
    }
    if (notice.runId && state.runDetailById[notice.runId]) {
      void state.loadRunDetail(notice.runId);
    }
  },

  reset: () => {
    listRequestGen += 1;
    runsRequestGen += 1;
    detailRequestGen += 1;
    set({
      schedules: [],
      automationEnabled: true,
      webhookEnabled: false,
      webhookListenAddr: '',
      activeRunCount: 0,
      maxConcurrentRuns: 2,
      selectedScheduleId: null,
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
}));
