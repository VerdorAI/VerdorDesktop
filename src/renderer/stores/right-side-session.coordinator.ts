/**
 * `[Renderer]` 会话级 Right Side 协作状态协调器（`design/0063`、`design/0085`、`incidents/0017`）。
 *
 * @remarks
 * 本模块是跨会话 `Right Side` 持久化、热缓存瞬切（`cacheBySession` 上限 24 槽 LRU，`incidents/0017`）、
 * 跨分辨率无损宽度投影、按节点锁定防抖落盘（400ms）、多端变更通知回声过滤以及多会话浏览器视图挂起/回收的统一协调中枢：
 * - 聚合读取/投影 `useUiStore`、`useWorkspaceStore`、`useTerminalStore`、`useProjectStore` 与 `useBrowserStore`；
 * - 维护每个会话的 `storedRightBaseWidth` / `storedCustomSheetWidth` / `storedSplitRatio`，确保窗口临时缩小钳制绝不覆写大屏记忆值；
 * - 旧版 Daemon 返回 `UNIMPLEMENTED` 时自动按节点标记降级，静默维持内存会话分桶而不抛错、不弹窗。
 */

import {
  formatWelcomeBrowserSessionId,
  isWelcomeBrowserSessionId,
} from '@shared/types/browser';
import { hasArtifactsV1Capability } from '@shared/types/artifact';
import {
  MAX_PERSISTED_FILE_TABS_PER_PANE,
  MAX_PERSISTED_FS_FILTER_BYTES,
  SESSION_RIGHT_SIDE_MAX_BYTES,
  SESSION_RIGHT_SIDE_SCHEMA_VERSION,
  isPersistableBrowserUrl,
  parseSessionRightSideStatePayload,
  type PersistedRightFileTabEntry,
  type PersistedRightPluginViewTabEntry,
  type PersistedSessionRightPaneState,
  type SessionRightSideRecordDto,
  type SessionRightSideStatePayload,
} from '@shared/types/right-side';
import type {
  SessionRightSideChangedNotice__Output,
  SessionRightSideState__Output,
  SessionSummary__Output,
} from '@shared/types/session';
import {
  isRightSideDeferredForSession,
  registerDeferredRightSideAction,
  releaseConversationEntranceImmediately,
  runWithEntranceEscapeSuppressed,
} from '@/app/layout/conversationEntranceGate';
import { getVerdorClient } from '@/platform/runtime';
import { rebindLiveBrowserSurfaceKeys } from '@/features/right-side/browser/browserSurface';
import {
  computeReboundSurfaceKeyMap,
  isBrowserUiSyncSuppressed,
  runWithBrowserUiSyncSuppressed,
  useBrowserStore,
} from './browser.store';
import { deriveNodeIdFromConnection, useConnectionStore } from './connection.store';
import { usePluginStore } from './plugin.store';
import {
  resolveSessionMounts,
  useProjectStore,
  type DraftMountSpec,
} from './project.store';
import {
  createDefaultSessionRightSide,
  createDefaultWelcomeRightSide,
  sanitizeSessionRightSide,
  type DefaultSessionRightSideContext,
  type SanitizeSessionRightSideContext,
  type SanitizedSessionRightSideResult,
} from './right-side-sanitizer';
import { useTerminalStore } from './terminal.store';
import {
  RIGHT_MIN_WIDTH,
  SPLIT_RATIO_DEFAULT,
  SPLIT_RATIO_MAX,
  SPLIT_RATIO_MIN,
} from './ui/constants';
import {
  computeSheetMaxWidth,
  resolveEffectiveRightBaseWidth,
} from './ui/geometry-helpers';
import {
  setRightSideActiveSessionProbe,
  setRightSideWelcomeManagedProbe,
  useUiStore,
} from './ui.store';
import { upsertPluginViewTab } from './ui/plugin-view-tabs';
import type { RightFileTabEntry, RightPaneState, RightPluginViewTabEntry } from './ui/types';
import { EXTERNAL_WORKSPACE_ROOT, isVirtualProjectProjectionRoot } from './workspace/helpers';
import { useWorkspaceStore } from './workspace.store';

// ==============================
// 导出常量与协调器数据结构契约
// ==============================

/** 会话级 Right Side 状态写入防抖窗口（毫秒，`design/0063 §1.2`）。 */
export const RIGHT_SIDE_PERSIST_DEBOUNCE_MS = 400;

/** 单个会话在渲染层内存热缓存中的完整 Right Side 记录。 */
export interface CachedSessionRightSide {
  /** 归属节点标识（多节点并发池隔离键组成部分）。 */
  readonly nodeId?: string;
  /** 会话 ID。 */
  readonly sessionId: string;
  /** 最近采集或水合净化后的规范持久化载荷。 */
  readonly payload: SessionRightSideStatePayload;
  /** 已知服务端权威修订号（未落盘新会话为 `0`）。 */
  readonly revision: number;
  /** 是否已完成至少一次服务端水合。 */
  readonly hydratedFromServer: boolean;
  /** 本地是否存在尚未冲刷落盘的脏修改。 */
  readonly dirty: boolean;
  /** 后台会话收到其他端变更通知后标记的过期提示（下次进入将等待服务端快照刷新）。 */
  readonly stale: boolean;
  /** 跨分辨率无损存储的期望右侧基础宽度（px，仅主动拖拽或服务端水合更新）。 */
  readonly storedRightBaseWidth: number;
  /** 跨分辨率无损存储的双分栏期望 Sheet 自定义宽度（px 或 `null`）。 */
  readonly storedCustomSheetWidth: readonly [number | null, number | null];
  /** 跨分辨率无损存储的期望上下分栏比例。 */
  readonly storedSplitRatio: number;
  /** 归档只读会话文件只读降级标记。 */
  readonly readOnlyFiles: boolean;
  /** 归档只读会话禁用 AI 浏览器自动化标记。 */
  readonly browserAutomationDisabled: boolean;
  /** 最近本地缓存更新时间戳（毫秒）。 */
  readonly updatedUnixMs: number;
}

/** 用户主动完成边框拖拽后提交的新几何期望值补丁。 */
export interface ActiveDragGeometryPatch {
  /** 主动拖拽右侧基础边框后的新期望宽度（px）。 */
  readonly rightBaseWidth?: number;
  /** 主动拖拽指定分栏 Sheet 左缘后的新期望宽度（`null` 表示恢复自适应）。 */
  readonly customSheetWidth?: {
    readonly paneIdx: 0 | 1;
    readonly width: number | null;
  };
  /** 主动拖拽上下分栏分隔条后的新期望比例（`[0.28, 0.72]`）。 */
  readonly splitRatio?: number;
  /** 是否立即调度防抖落盘（默认 `true`）。 */
  readonly scheduleSave?: boolean;
}

/** 面向当前视口尺寸只读投影计算后的几何结果（绝不反向污染存储值）。 */
export interface ProjectedRightSideGeometry {
  /** 经当前视口与侧栏安全钳制后实际渲染使用的右侧基础宽度（px）。 */
  readonly effectiveRightBaseWidth: number;
  /** 经当前视口钳制后实际渲染使用的双分栏 Sheet 宽度（px 或 `null`）。 */
  readonly effectiveCustomSheetWidth: readonly [number | null, number | null];
  /** 持久化保留的原期望基础宽度（px）。 */
  readonly storedRightBaseWidth: number;
  /** 持久化保留的原期望双分栏 Sheet 宽度。 */
  readonly storedCustomSheetWidth: readonly [number | null, number | null];
  /** 持久化保留的原期望上下分栏比例。 */
  readonly storedSplitRatio: number;
}

/** 服务端快照水合可选控制参数。 */
export interface HydrateSessionRightSideOptions {
  /** 显式指定的目标节点标识（缺省回退至当前活跃节点）。 */
  readonly nodeId?: string;
  /** 双向代次守卫：为 `false` 时说明用户已切至其他会话，仅更新热缓存绝不污染前台 UI（默认 `true`）。 */
  readonly isCurrentActive?: boolean;
  /** 当服务端尚无记录时用于生成干净初始态的上下文覆盖。 */
  readonly defaultCtx?: DefaultSessionRightSideContext;
  /** 当服务端尚无记录且生成了默认模板时，是否立即调度首次落盘（默认 `false`）。 */
  readonly persistIfDefaultCreated?: boolean;
}

/** `SessionRightSideChangedNotice` 的宽松入参形态（兼容 Proto 输出与纯数字字段）。 */
export interface RightSideChangedNoticeLike {
  readonly sessionId: string;
  readonly revision: number | string;
  readonly updatedByClientId: string;
  readonly updatedUnixMs?: number | string;
}

// ==============================
// 进程内协调器状态存储
// ==============================

interface PendingRightSideSnapshot {
  readonly nodeId: string;
  readonly sessionId: string;
  readonly payload: SessionRightSideStatePayload;
}

const selfClientId = createStableClientId();
const MAX_CACHED_RIGHT_SIDE_SESSIONS = 24;
const cacheBySession = new Map<string, CachedSessionRightSide>();
const welcomeRightSideByNode = new Map<string, CachedSessionRightSide>();
let activeWelcomeNodeId: string | null = null;
const persistenceUnsupportedByNode = new Set<string>();
const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();
const pendingSnapshots = new Map<string, PendingRightSideSnapshot>();
const inFlightFlushes = new Map<string, Promise<void>>();

/** 欢迎态建会接力失败时的完整内存回滚备份（`design/0102`、`design/0105`）。 */
export interface WelcomeRightSideRollbackBackup {
  readonly nodeId: string;
  readonly cached: CachedSessionRightSide | null;
  readonly draftRepoIds: readonly string[];
  readonly draftMountSpecs?: readonly DraftMountSpec[];
}

function touchRightSideCacheEntry(cacheKey: string, entry: CachedSessionRightSide): void {
  if (cacheBySession.has(cacheKey)) {
    cacheBySession.delete(cacheKey);
  }
  cacheBySession.set(cacheKey, entry);
  if (cacheBySession.size <= MAX_CACHED_RIGHT_SIDE_SESSIONS) return;
  for (const [key, item] of [...cacheBySession.entries()]) {
    if (cacheBySession.size <= MAX_CACHED_RIGHT_SIDE_SESSIONS) break;
    if (
      key === cacheKey ||
      item.dirty ||
      pendingTimers.has(key) ||
      pendingSnapshots.has(key) ||
      inFlightFlushes.has(key)
    ) {
      continue;
    }
    cacheBySession.delete(key);
  }
}

/** 生成 `${nodeId}::${sessionId}` 复合 Right Side 热缓存与防抖键。 */
export function makeRightSideCacheKey(nodeId: string | null | undefined, sessionId: string): string {
  const cleanNode = (nodeId ?? '').trim() || resolveActiveNodeKey();
  return `${cleanNode}::${sessionId.trim()}`;
}

function getScopedClient(nodeId?: string | null) {
  const client = getVerdorClient();
  const clean = (nodeId ?? '').trim();
  if (clean && clean !== 'default-node' && typeof client.forNode === 'function') {
    return client.forNode(clean);
  }
  return client;
}

// ==============================
// 导出协调器公共接口
// ==============================

/** 返回本渲染进程实例稳定的客户端标识（用于多端 `SessionRightSideChangedNotice` 回声过滤）。 */
export function getRightSideSelfClientId(): string {
  return selfClientId;
}

/** 判断指定（或当前活跃）节点是否已因旧版 Daemon `UNIMPLEMENTED` 进入自动降级态。 */
export function isRightSidePersistenceUnsupported(nodeKey?: string): boolean {
  const key = nodeKey?.trim() || resolveActiveNodeKey();
  return persistenceUnsupportedByNode.has(key);
}

/** 判断异常是否为旧版 Daemon / Preload 尚未实现 Right Side 持久化 RPC 的 `UNIMPLEMENTED` 降级信号。 */
export function isRightSideUnimplementedError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return (
    /UNIMPLEMENTED/i.test(message) ||
    /\bHTTP\s+(404|501)\b/i.test(message) ||
    /unknown method.*SessionRightSide/i.test(message) ||
    /not implemented/i.test(message)
  );
}

/** 读取指定会话的内存热缓存条目（只读快照）。 */
export function getCachedSessionRightSide(
  sessionId: string,
  nodeId?: string,
): CachedSessionRightSide | undefined {
  const sid = sessionId.trim();
  if (!sid) return undefined;
  return cacheBySession.get(makeRightSideCacheKey(nodeId, sid));
}

/**
 * 将 `GetSessionSnapshotResponse.rightSideState`（Proto 输出）或 `SessionRightSideRecordDto`
 * 统一归一化为 {@link SessionRightSideRecordDto}。
 */
export function normalizeServerRightSideRecord(
  raw: SessionRightSideRecordDto | SessionRightSideState__Output | null | undefined,
): SessionRightSideRecordDto | null {
  if (!raw || typeof raw !== 'object') return null;
  const sessionId = String(raw.sessionId ?? '').trim();
  const stateJson = String(raw.stateJson ?? '');
  const revision = Number(raw.revision ?? 0);
  if (!sessionId && !stateJson && (!Number.isFinite(revision) || revision <= 0)) {
    return null;
  }
  const schemaVersion = Number(raw.schemaVersion ?? SESSION_RIGHT_SIDE_SCHEMA_VERSION);
  const updatedUnixMs = Number(raw.updatedUnixMs ?? 0);
  return {
    sessionId,
    schemaVersion:
      Number.isFinite(schemaVersion) && schemaVersion > 0
        ? Math.round(schemaVersion)
        : SESSION_RIGHT_SIDE_SCHEMA_VERSION,
    revision: Number.isFinite(revision) && revision >= 0 ? revision : 0,
    stateJson,
    updatedByClientId: String(raw.updatedByClientId ?? ''),
    updatedUnixMs: Number.isFinite(updatedUnixMs) && updatedUnixMs >= 0 ? updatedUnixMs : 0,
  };
}

/**
 * 从当前各渲染层 Store 采集指定会话的规范 {@link SessionRightSideStatePayload} 快照。
 *
 * @remarks
 * 几何宽度与分栏比例严格优先读取该会话缓存中的 `storedRightBaseWidth` / `storedCustomSheetWidth` /
 * `storedSplitRatio`，确保小屏视口临时钳制绝不会被误采并写回数据库。
 */
export function collectCurrentSessionPayload(
  sessionId: string,
  nodeId?: string,
): SessionRightSideStatePayload {
  const ui = useUiStore.getState();
  const ws = useWorkspaceStore.getState();
  const terminal = useTerminalStore.getState();
  const project = useProjectStore.getState();
  const browser = useBrowserStore.getState().exportPersistableBrowserState(sessionId);
  const cached = cacheBySession.get(makeRightSideCacheKey(nodeId, sessionId));

  const storedBaseWidth = cached ? cached.storedRightBaseWidth : clampStoredBaseWidth(ui.rightBaseWidth);
  const storedSheet0 = cached
    ? cached.storedCustomSheetWidth[0]
    : normalizeStoredSheetWidth(ui.panes[0].customSheetWidth);
  const storedSheet1 = cached
    ? cached.storedCustomSheetWidth[1]
    : normalizeStoredSheetWidth(ui.panes[1].customSheetWidth);
  const storedSplitRatio = cached ? cached.storedSplitRatio : clampStoredRatio(ui.splitRatio);

  return {
    right_open: Boolean(ui.rightOpen),
    right_base_width: storedBaseWidth,
    right_split: Boolean(ui.rightSplit),
    split_ratio: storedSplitRatio,
    panes: [
      toPersistedPane(ui.panes[0], storedSheet0),
      toPersistedPane(ui.panes[1], storedSheet1),
    ],
    git: {
      sub_view: ws.gitSubView,
      diff_filter: ws.diffFilter,
      diff_view_mode: ws.diffViewMode,
    },
    terminal: {
      active_task_id: terminal.activeTaskId ?? '',
    },
    workspace_context: {
      active_mount_id: project.activeMountIdBySession[sessionId] ?? '',
    },
    browser,
  };
}

/**
 * 仅在用户主动结束拖拽（如 `pointerup`）时更新会话存储的期望几何值并标记脏落盘。
 *
 * @remarks
 * 窗口缩放或窄屏渲染钳制绝不应调用本函数，以保证大屏记忆宽度永不被小屏压扁。
 */
export function recordActiveDragGeometry(
  sessionId: string,
  patch: ActiveDragGeometryPatch,
  nodeId?: string,
): void {
  const sid = sessionId.trim();
  if (!sid || isWelcomeBrowserSessionId(sid)) {
    const targetWelcomeNode =
      (nodeId ?? '').trim() || activeWelcomeNodeId || resolveActiveNodeKey();
    if (!activeWelcomeNodeId && !isWelcomeBrowserSessionId(sid)) return;
    const existingWelcome = welcomeRightSideByNode.get(targetWelcomeNode);
    const basePayload =
      existingWelcome?.payload ?? collectWelcomePayload(targetWelcomeNode);
    const nextStoredBaseWidth =
      patch.rightBaseWidth !== undefined
        ? clampStoredBaseWidth(patch.rightBaseWidth)
        : (existingWelcome?.storedRightBaseWidth ?? basePayload.right_base_width);
    let nextSheet0 = existingWelcome
      ? existingWelcome.storedCustomSheetWidth[0]
      : basePayload.panes[0].custom_sheet_width;
    let nextSheet1 = existingWelcome
      ? existingWelcome.storedCustomSheetWidth[1]
      : basePayload.panes[1].custom_sheet_width;
    if (patch.customSheetWidth) {
      const normalized = normalizeStoredSheetWidth(patch.customSheetWidth.width);
      if (patch.customSheetWidth.paneIdx === 0) nextSheet0 = normalized;
      else nextSheet1 = normalized;
    }
    const nextSplitRatio =
      patch.splitRatio !== undefined
        ? clampStoredRatio(patch.splitRatio)
        : (existingWelcome?.storedSplitRatio ?? basePayload.split_ratio);
    const nextPayload: SessionRightSideStatePayload = {
      ...basePayload,
      right_base_width: nextStoredBaseWidth,
      split_ratio: nextSplitRatio,
      panes: [
        { ...basePayload.panes[0], custom_sheet_width: nextSheet0 },
        { ...basePayload.panes[1], custom_sheet_width: nextSheet1 },
      ],
    };
    welcomeRightSideByNode.set(targetWelcomeNode, {
      nodeId: targetWelcomeNode,
      sessionId: formatWelcomeBrowserSessionId(targetWelcomeNode),
      payload: nextPayload,
      revision: 0,
      hydratedFromServer: false,
      dirty: false,
      stale: false,
      storedRightBaseWidth: nextStoredBaseWidth,
      storedCustomSheetWidth: [nextSheet0, nextSheet1],
      storedSplitRatio: nextSplitRatio,
      readOnlyFiles: false,
      browserAutomationDisabled: true,
      updatedUnixMs: Date.now(),
    });
    return;
  }
  // 拖拽提交属于用户显式右侧交互，须先冲刷挂起投影避免把上一会话残留 UI 采入目标会话记录（P0-2）。
  releaseConversationEntranceImmediately();
  const lockedNodeId = (nodeId ?? '').trim() || resolveActiveNodeKey();
  const cacheKey = makeRightSideCacheKey(lockedNodeId, sid);

  const existing = cacheBySession.get(cacheKey);
  const basePayload = existing?.payload ?? collectCurrentSessionPayload(sid, lockedNodeId);

  const nextStoredBaseWidth =
    patch.rightBaseWidth !== undefined
      ? clampStoredBaseWidth(patch.rightBaseWidth)
      : (existing?.storedRightBaseWidth ?? basePayload.right_base_width);

  let nextSheet0 = existing
    ? existing.storedCustomSheetWidth[0]
    : basePayload.panes[0].custom_sheet_width;
  let nextSheet1 = existing
    ? existing.storedCustomSheetWidth[1]
    : basePayload.panes[1].custom_sheet_width;
  if (patch.customSheetWidth) {
    const normalized = normalizeStoredSheetWidth(patch.customSheetWidth.width);
    if (patch.customSheetWidth.paneIdx === 0) {
      nextSheet0 = normalized;
    } else {
      nextSheet1 = normalized;
    }
  }

  const nextSplitRatio =
    patch.splitRatio !== undefined
      ? clampStoredRatio(patch.splitRatio)
      : (existing?.storedSplitRatio ?? basePayload.split_ratio);

  const nextPayload: SessionRightSideStatePayload = {
    ...basePayload,
    right_base_width: nextStoredBaseWidth,
    split_ratio: nextSplitRatio,
    panes: [
      { ...basePayload.panes[0], custom_sheet_width: nextSheet0 },
      { ...basePayload.panes[1], custom_sheet_width: nextSheet1 },
    ],
  };

  touchRightSideCacheEntry(cacheKey, {
    nodeId: lockedNodeId,
    sessionId: sid,
    payload: nextPayload,
    revision: existing?.revision ?? 0,
    hydratedFromServer: existing?.hydratedFromServer ?? false,
    dirty: true,
    stale: false,
    storedRightBaseWidth: nextStoredBaseWidth,
    storedCustomSheetWidth: [nextSheet0, nextSheet1],
    storedSplitRatio: nextSplitRatio,
    readOnlyFiles: existing?.readOnlyFiles ?? false,
    browserAutomationDisabled: existing?.browserAutomationDisabled ?? false,
    updatedUnixMs: Date.now(),
  });

  if (patch.scheduleSave !== false) {
    schedulePersist(sid, nextPayload, lockedNodeId);
  }
}

/**
 * 针对给定视口尺寸只读投影指定会话的生效宽度（实时钳制，绝不触发脏标记或写回）。
 */
export function projectRightSideGeometryForViewport(
  sessionId: string,
  viewport: {
    readonly viewportWidth: number;
    readonly sidebarOpen?: boolean;
    readonly sidebarWidth?: number;
  },
  nodeId?: string,
): ProjectedRightSideGeometry {
  const cached = cacheBySession.get(makeRightSideCacheKey(nodeId, sessionId));
  const ui = useUiStore.getState();
  const storedRightBaseWidth = cached
    ? cached.storedRightBaseWidth
    : clampStoredBaseWidth(ui.rightBaseWidth);
  const storedSheet0 = cached
    ? cached.storedCustomSheetWidth[0]
    : normalizeStoredSheetWidth(ui.panes[0].customSheetWidth);
  const storedSheet1 = cached
    ? cached.storedCustomSheetWidth[1]
    : normalizeStoredSheetWidth(ui.panes[1].customSheetWidth);
  const storedSplitRatio = cached ? cached.storedSplitRatio : clampStoredRatio(ui.splitRatio);

  const effectiveRightBaseWidth = resolveEffectiveRightBaseWidth({
    rightBaseWidth: storedRightBaseWidth,
    viewportWidth: viewport.viewportWidth,
    sidebarOpen: viewport.sidebarOpen,
    sidebarWidth: viewport.sidebarWidth,
  });
  const sheetMax = computeSheetMaxWidth(viewport.viewportWidth);
  const clampSheet = (w: number | null): number | null =>
    w === null ? null : Math.max(RIGHT_MIN_WIDTH, Math.min(sheetMax, w));

  return {
    effectiveRightBaseWidth,
    effectiveCustomSheetWidth: [clampSheet(storedSheet0), clampSheet(storedSheet1)],
    storedRightBaseWidth,
    storedCustomSheetWidth: [storedSheet0, storedSheet1],
    storedSplitRatio,
  };
}

/**
 * 将当前活跃会话的 Right Side 变更记入热缓存并触发 400ms 防抖持久化（可选立即冲刷）。
 */
export function markSessionRightSideDirty(
  sessionId: string,
  options?: { readonly immediate?: boolean; readonly nodeId?: string },
): void {
  const sid = sessionId.trim();
  if (!sid) return;
  const lockedNodeId = (options?.nodeId ?? '').trim() || resolveActiveNodeKey();
  const cacheKey = makeRightSideCacheKey(lockedNodeId, sid);
  const snapshot = collectCurrentSessionPayload(sid, lockedNodeId);
  const existing = cacheBySession.get(cacheKey);
  touchRightSideCacheEntry(cacheKey, {
    nodeId: lockedNodeId,
    sessionId: sid,
    payload: snapshot,
    revision: existing?.revision ?? 0,
    hydratedFromServer: existing?.hydratedFromServer ?? false,
    dirty: true,
    stale: false,
    storedRightBaseWidth: existing?.storedRightBaseWidth ?? snapshot.right_base_width,
    storedCustomSheetWidth: existing?.storedCustomSheetWidth ?? [
      snapshot.panes[0].custom_sheet_width,
      snapshot.panes[1].custom_sheet_width,
    ],
    storedSplitRatio: existing?.storedSplitRatio ?? snapshot.split_ratio,
    readOnlyFiles: existing?.readOnlyFiles ?? false,
    browserAutomationDisabled: existing?.browserAutomationDisabled ?? false,
    updatedUnixMs: Date.now(),
  });

  if (options?.immediate) {
    pendingSnapshots.set(cacheKey, { nodeId: lockedNodeId, sessionId: sid, payload: snapshot });
    void flushPendingRightSidePersistence(sid, lockedNodeId);
    return;
  }
  schedulePersist(sid, snapshot, lockedNodeId);
}

/**
 * 为指定会话调度 400ms 防抖 `UpsertSessionRightSideState` 写盘任务（锁定目标节点与 `client.forNode(nodeId)`）。
 */
export function schedulePersist(
  sessionId: string,
  snapshotOverride?: SessionRightSideStatePayload,
  nodeId?: string,
): void {
  const sid = sessionId.trim();
  if (!sid) return;
  const lockedNodeId = (nodeId ?? '').trim() || resolveActiveNodeKey();
  const cacheKey = makeRightSideCacheKey(lockedNodeId, sid);
  const snapshot = snapshotOverride ?? collectCurrentSessionPayload(sid, lockedNodeId);
  pendingSnapshots.set(cacheKey, { nodeId: lockedNodeId, sessionId: sid, payload: snapshot });

  const prevTimer = pendingTimers.get(cacheKey);
  if (prevTimer !== undefined) {
    clearTimeout(prevTimer);
  }
  const lockedClient = getScopedClient(lockedNodeId);
  const timer = setTimeout(() => {
    pendingTimers.delete(cacheKey);
    void flushSingleSession(cacheKey, lockedNodeId, sid, lockedClient);
  }, RIGHT_SIDE_PERSIST_DEBOUNCE_MS);
  pendingTimers.set(cacheKey, timer);
}

/**
 * 立即冲刷指定会话（或全部待落盘会话）的 Right Side 持久化更新。
 *
 * @remarks
 * 使用离开/标脏瞬间捕获的静态快照副本与锁定节点客户端发包，确保跨设备快速连切 `A → B → C` 时绝不会把状态错写到另一节点；
 * 当远端或旧版 Daemon 返回 `UNIMPLEMENTED` 时自动记录节点降级标记并静默返回，绝不抛错。
 */
export async function flushPendingRightSidePersistence(
  sessionId?: string,
  nodeId?: string,
): Promise<void> {
  if (sessionId !== undefined) {
    const sid = sessionId.trim();
    if (!sid) return;
    const lockedNodeId = (nodeId ?? '').trim() || resolveActiveNodeKey();
    const cacheKey = makeRightSideCacheKey(lockedNodeId, sid);
    await flushSingleSession(cacheKey, lockedNodeId, sid);
    return;
  }

  const targets = new Map<string, { nodeId: string; sessionId: string }>();
  for (const [cacheKey, snap] of pendingSnapshots.entries()) {
    targets.set(cacheKey, { nodeId: snap.nodeId, sessionId: snap.sessionId });
  }
  for (const [cacheKey, entry] of cacheBySession.entries()) {
    if (entry.dirty || pendingTimers.has(cacheKey)) {
      targets.set(cacheKey, {
        nodeId: entry.nodeId || resolveActiveNodeKey(),
        sessionId: entry.sessionId,
      });
    }
  }
  await Promise.all(
    [...targets.entries()].map(([cacheKey, info]) =>
      flushSingleSession(cacheKey, info.nodeId, info.sessionId),
    ),
  );
}

/**
 * 注册浏览器/Electron 窗口 `beforeunload` 冲刷钩子，返回幂等注销函数。
 */
export function registerRightSideBeforeUnloadFlush(): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }
  const onBeforeUnload = () => {
    void flushPendingRightSidePersistence();
  };
  window.addEventListener('beforeunload', onBeforeUnload);
  return () => {
    window.removeEventListener('beforeunload', onBeforeUnload);
  };
}

/**
 * 切离上一会话前执行的事务前置动作：
 * 1. 采集上一会话最新快照写入热缓存；
 * 2. 若存在脏修改或待冲刷防抖定时任务，则以静态快照副本异步冲刷写盘（不阻塞切换）；
 * 3. 调用主进程 `browser.suspendSessionSurfaces(prevSessionId)` 隐藏保活原生视图并撤除景深光幕（绝不销毁）。
 */
export function beforeLeaveSession(prevSessionId: string | null, nodeId?: string): void {
  const sid = prevSessionId?.trim();
  if (!sid) return;
  const lockedNodeId = (nodeId ?? '').trim() || resolveActiveNodeKey();
  const cacheKey = makeRightSideCacheKey(lockedNodeId, sid);

  const snapshot = collectCurrentSessionPayload(sid, lockedNodeId);
  const existing = cacheBySession.get(cacheKey);
  const payloadChanged = !existing || JSON.stringify(existing.payload) !== JSON.stringify(snapshot);
  const shouldFlush = Boolean(
    existing?.dirty ||
      pendingTimers.has(cacheKey) ||
      pendingSnapshots.has(cacheKey) ||
      (existing?.hydratedFromServer && payloadChanged),
  );

  touchRightSideCacheEntry(cacheKey, {
    nodeId: lockedNodeId,
    sessionId: sid,
    payload: snapshot,
    revision: existing?.revision ?? 0,
    hydratedFromServer: existing?.hydratedFromServer ?? false,
    dirty: shouldFlush ? true : Boolean(existing?.dirty),
    stale: false,
    storedRightBaseWidth: existing?.storedRightBaseWidth ?? snapshot.right_base_width,
    storedCustomSheetWidth: existing?.storedCustomSheetWidth ?? [
      snapshot.panes[0].custom_sheet_width,
      snapshot.panes[1].custom_sheet_width,
    ],
    storedSplitRatio: existing?.storedSplitRatio ?? snapshot.split_ratio,
    readOnlyFiles: existing?.readOnlyFiles ?? false,
    browserAutomationDisabled: existing?.browserAutomationDisabled ?? false,
    updatedUnixMs: Date.now(),
  });

  if (shouldFlush) {
    pendingSnapshots.set(cacheKey, { nodeId: lockedNodeId, sessionId: sid, payload: snapshot });
    void flushPendingRightSidePersistence(sid, lockedNodeId);
  }

  void getScopedClient(lockedNodeId).browser?.suspendSessionSurfaces?.(sid)?.catch(() => {});
}

/**
 * 切入目标会话时的乐观瞬切动作：
 * 1. 当目标会话正处于「对话优先入场门禁」阻塞态（或显式指定 `deferUiProjection: true`）时：
 *    立即退出最大化预览并调用 {@link collapseTransientSheetsForSwitch} 收起覆盖式 Sheet 与顶栏临时文件标签
 *    （保持已展开的右侧外壳占列不动、零走廊抖动、零顶栏文件名串台），同时将浏览器活跃会话切换与热缓存
 *    Store 投影排入 `'right-side-projection'` 延迟动作，待对话入场动画完毕后再一次性原子投影；
 * 2. 非阻塞态下，先通知主进程 `browser.setActiveSession(nextSessionId)` 再切换 `useBrowserStore` 活跃会话分桶，
 *    命中有效热缓存则 0ms 瞬时投影至各 Store，未命中则立即收起瞬态 Sheet 等待快照水合。
 */
export function enterSessionOptimistic(
  nextSessionId: string | null,
  _ctx?: DefaultSessionRightSideContext,
  nodeId?: string,
  options?: { readonly deferUiProjection?: boolean },
): CachedSessionRightSide | null {
  const sid = nextSessionId?.trim() || null;
  const lockedNodeId = (nodeId ?? '').trim() || resolveActiveNodeKey();

  if (sid) {
    activeWelcomeNodeId = null;
  }

  runWithEntranceEscapeSuppressed(() => {
    useUiStore.getState().exitFilePreviewMaximize();
  });

  if (!sid) {
    void getScopedClient(lockedNodeId).browser?.setActiveSession?.(null)?.catch(() => {});
    useBrowserStore.getState().setActiveSession(null);
    collapseTransientSheetsForSwitch();
    return null;
  }

  const cached = cacheBySession.get(makeRightSideCacheKey(lockedNodeId, sid));
  const deferProjection = options?.deferUiProjection ?? isRightSideDeferredForSession(sid);

  if (deferProjection) {
    // 保持已展开的 RightSide 壳体占位不动，但立即清空旧覆盖式 Sheet 与顶栏临时文件标签防串台（P1-2）。
    collapseTransientSheetsForSwitch();
    const cachedPayload = cached && !cached.stale ? cached.payload : null;
    registerDeferredRightSideAction(sid, 'right-side-projection', () => {
      applyBrowserActiveSessionSwitch(sid, lockedNodeId);
      if (cachedPayload) {
        projectPayloadToStores(sid, cachedPayload);
      }
    });
    return cached && !cached.stale ? cached : null;
  }

  applyBrowserActiveSessionSwitch(sid, lockedNodeId);

  if (cached && !cached.stale) {
    projectPayloadToStores(sid, cached.payload);
    return cached;
  }

  // 首次进入或热缓存已失效：立即收起上一会话的瞬态 Sheet 与残留选中路径，等待快照水合
  collapseTransientSheetsForSwitch();
  return null;
}

/**
 * 将服务端返回的 `right_side_state`（来自 `GetSessionSnapshot` 或 `GetSessionRightSideState`）
 * 经版本号守卫、跨会话兼容净化与 AI 运行态合并后水合至热缓存及前台 Store。
 */
export function hydrateSessionFromServer(
  sessionId: string,
  serverRecord: SessionRightSideRecordDto | SessionRightSideState__Output | null | undefined,
  sanitizeCtx: SanitizeSessionRightSideContext,
  opts?: HydrateSessionRightSideOptions,
): CachedSessionRightSide {
  const sid = sessionId.trim();
  const lockedNodeId = (opts?.nodeId ?? '').trim() || resolveActiveNodeKey();
  const cacheKey = makeRightSideCacheKey(lockedNodeId, sid);
  const isCurrentActive = opts?.isCurrentActive !== false;
  const normalized = normalizeServerRightSideRecord(serverRecord);
  const existing = cacheBySession.get(cacheKey);

  // 双向版本号与本地脏编辑保护：本地有未冲刷脏编辑、或已落盘 revision >= 1 遇空快照回包、
  // 或已知 revision 不落后于服务端时，绝不回滚覆盖本地状态（含 Welcome 接力 400ms 刷盘与 390ms FLIP 竞态防护）。
  const keepLocalOverServer =
    Boolean(existing) &&
    (Boolean(existing?.dirty) ||
      (Boolean(existing?.hydratedFromServer) &&
        !existing?.stale &&
        (normalized === null
          ? (existing?.revision ?? 0) > 0
          : normalized.revision > 0 &&
            normalized.revision <= (existing?.revision ?? 0))));

  if (keepLocalOverServer && existing) {
    const sanitizedLocal = sanitizeSessionRightSide(existing.payload, sanitizeCtx);
    const updated: CachedSessionRightSide = {
      ...existing,
      nodeId: lockedNodeId,
      payload: sanitizedLocal.payload,
      stale: false,
      readOnlyFiles: sanitizedLocal.readOnlyFiles,
      browserAutomationDisabled: sanitizedLocal.browserAutomationDisabled,
      updatedUnixMs: Date.now(),
    };
    touchRightSideCacheEntry(cacheKey, updated);
    useBrowserStore.getState().hydrateSessionManualTabs(sid, sanitizedLocal.payload.browser);
    if (isCurrentActive) {
      projectOrDeferSessionRightSide(sid, lockedNodeId, sanitizedLocal.payload);
    }
    return updated;
  }

  const parsedPayload = normalized ? parseSessionRightSideStatePayload(normalized.stateJson) : null;
  const fallbackCtx: DefaultSessionRightSideContext = opts?.defaultCtx ?? {
    hasWorkspaceOrMounts: sanitizeCtx.hasWorkspaceOrMounts,
    boardPlacement: useUiStore.getState().boardPlacement,
    fallbackBaseWidth: useUiStore.getState().rightBaseWidth,
    isArchived: sanitizeCtx.isArchived,
  };
  const rawPayload = parsedPayload ?? createDefaultSessionRightSide(fallbackCtx);
  const sanitized = sanitizeSessionRightSide(rawPayload, sanitizeCtx);

  const nextCached: CachedSessionRightSide = {
    nodeId: lockedNodeId,
    sessionId: sid,
    payload: sanitized.payload,
    revision: normalized?.revision ?? 0,
    hydratedFromServer: true,
    dirty: false,
    stale: false,
    storedRightBaseWidth: sanitized.payload.right_base_width,
    storedCustomSheetWidth: [
      sanitized.payload.panes[0].custom_sheet_width,
      sanitized.payload.panes[1].custom_sheet_width,
    ],
    storedSplitRatio: sanitized.payload.split_ratio,
    readOnlyFiles: sanitized.readOnlyFiles,
    browserAutomationDisabled: sanitized.browserAutomationDisabled,
    updatedUnixMs: normalized?.updatedUnixMs || Date.now(),
  };

  touchRightSideCacheEntry(cacheKey, nextCached);
  // 合并服务端手动标签（默认 hydratedLazy: true）同时无损保留本机存活的 AI 受控标签
  useBrowserStore.getState().hydrateSessionManualTabs(sid, sanitized.payload.browser);

  // 双向守卫：迟到的非活跃会话快照仅写入其热缓存，绝不污染当前前台 UI；
  // 活跃会话若仍处于对话优先入场门禁期，则排入同键 'right-side-projection' 延迟动作，待对话动画完毕原子投影。
  if (isCurrentActive) {
    projectOrDeferSessionRightSide(sid, lockedNodeId, sanitized.payload);
  }

  if (!normalized && opts?.persistIfDefaultCreated) {
    touchRightSideCacheEntry(cacheKey, { ...nextCached, dirty: true });
    schedulePersist(sid, sanitized.payload, lockedNodeId);
  }

  return cacheBySession.get(cacheKey) ?? nextCached;
}

/**
 * 处理多端推送的 `SessionRightSideChangedNotice`（含自写回声过滤与修订号去重）。
 *
 * @returns 若触发了缓存失效或远端状态刷新则返回 `true`，被回声/旧版本忽略时返回 `false`
 */
export async function handleRightSideChangedNotice(
  notice: SessionRightSideChangedNotice__Output | RightSideChangedNoticeLike,
  activeSessionId: string | null,
  sanitizeCtx?: SanitizeSessionRightSideContext,
  nodeId?: string,
): Promise<boolean> {
  const sid = notice.sessionId?.trim();
  if (!sid) return false;
  const targetNodeId = (nodeId ?? '').trim() || resolveActiveNodeKey();
  const cacheKey = makeRightSideCacheKey(targetNodeId, sid);

  // 1. 回声过滤：忽略本客户端自身发起写入引发的广播通知
  if (notice.updatedByClientId && notice.updatedByClientId === selfClientId) {
    return false;
  }

  // 2. 版本号过滤：忽略不高于已知 revision 的乱序/重复通知
  const noticeRevision = Number(notice.revision ?? 0);
  const existing = cacheBySession.get(cacheKey);
  if (
    existing &&
    existing.hydratedFromServer &&
    Number.isFinite(noticeRevision) &&
    noticeRevision > 0 &&
    noticeRevision <= existing.revision
  ) {
    return false;
  }

  const activeNodeKey = resolveActiveNodeKey();
  // 3. 后台会话（或非当前聚焦节点的同名会话）：仅标记其热缓存过期，等待下次切入时重新拉取合并
  if (!activeSessionId || sid !== activeSessionId || targetNodeId !== activeNodeKey) {
    if (existing && !existing.dirty) {
      touchRightSideCacheEntry(cacheKey, { ...existing, stale: true });
    }
    return true;
  }

  // 4. 当前活跃会话：若正在拖拽或存在本地未冲刷脏编辑，不强行覆盖用户输入
  if (existing?.dirty || useUiStore.getState().rightDragging) {
    return false;
  }

  if (persistenceUnsupportedByNode.has(targetNodeId)) {
    return false;
  }

  const client = getScopedClient(targetNodeId);
  if (typeof client.getSessionRightSideState !== 'function') {
    return false;
  }

  try {
    const latest = await client.getSessionRightSideState(sid);
    if (!latest) return false;
    const latestCached = cacheBySession.get(cacheKey);
    if (latestCached?.dirty) return false;
    if (latestCached?.hydratedFromServer && latest.revision <= latestCached.revision) {
      return false;
    }
    const effectiveCtx = sanitizeCtx ?? buildFallbackSanitizeContext();
    hydrateSessionFromServer(sid, latest, effectiveCtx, {
      nodeId: targetNodeId,
      isCurrentActive: true,
    });
    return true;
  } catch (error) {
    if (isRightSideUnimplementedError(error)) {
      persistenceUnsupportedByNode.add(targetNodeId);
    }
    return false;
  }
}

/**
 * 响应挂载拓扑变更、插件启用/卸载或归档切换，对当前活跃会话即时重新执行净化并更新前台投影。
 */
export function resanitizeActiveSession(
  sessionId: string,
  sanitizeCtx: SanitizeSessionRightSideContext,
  nodeId?: string,
): SanitizedSessionRightSideResult | null {
  const sid = sessionId.trim();
  if (!sid) return null;
  const lockedNodeId = (nodeId ?? '').trim() || resolveActiveNodeKey();
  const cacheKey = makeRightSideCacheKey(lockedNodeId, sid);
  const existing = cacheBySession.get(cacheKey);
  const deferred = isRightSideDeferredForSession(sid);
  // 门禁延后期严禁误采尚未切换的上一会话前台 UI 状态写入当前会话缓存（P1-3）。
  if (deferred && !existing) {
    return null;
  }
  const currentPayload = deferred && existing
    ? existing.payload
    : collectCurrentSessionPayload(sid, lockedNodeId);
  const result = sanitizeSessionRightSide(currentPayload, sanitizeCtx);

  touchRightSideCacheEntry(cacheKey, {
    nodeId: lockedNodeId,
    sessionId: sid,
    payload: result.payload,
    revision: existing?.revision ?? 0,
    hydratedFromServer: existing?.hydratedFromServer ?? false,
    dirty: existing?.dirty ?? false,
    stale: false,
    storedRightBaseWidth: existing?.storedRightBaseWidth ?? result.payload.right_base_width,
    storedCustomSheetWidth: existing?.storedCustomSheetWidth ?? [
      result.payload.panes[0].custom_sheet_width,
      result.payload.panes[1].custom_sheet_width,
    ],
    storedSplitRatio: existing?.storedSplitRatio ?? result.payload.split_ratio,
    readOnlyFiles: result.readOnlyFiles,
    browserAutomationDisabled: result.browserAutomationDisabled,
    updatedUnixMs: Date.now(),
  });

  if (result.changed) {
    projectOrDeferSessionRightSide(sid, lockedNodeId, result.payload);
  }
  return result;
}

/**
 * 会话删除联动清理：取消待落盘定时器、清空热缓存与浏览器会话桶，并回收主进程原生浏览器表面。
 */
export function handleSessionDeleted(sessionId: string, nodeId?: string): void {
  const sid = sessionId.trim();
  if (!sid) return;
  const lockedNodeId = (nodeId ?? '').trim() || resolveActiveNodeKey();
  const cacheKey = makeRightSideCacheKey(lockedNodeId, sid);
  const timer = pendingTimers.get(cacheKey);
  if (timer !== undefined) {
    clearTimeout(timer);
    pendingTimers.delete(cacheKey);
  }
  pendingSnapshots.delete(cacheKey);
  cacheBySession.delete(cacheKey);
  useBrowserStore.getState().clearSessionBucket(sid);
  void getScopedClient(lockedNodeId).browser?.disposeSessionSurfaces?.(sid)?.catch(() => {});
}

/**
 * 会话归档联动清理：保留 SQLite 持久化记录供只读查看，仅撤销 AI 浏览器受控态并释放隔离视图。
 */
export function handleSessionArchived(sessionId: string, nodeId?: string): void {
  const sid = sessionId.trim();
  if (!sid) return;
  const lockedNodeId = (nodeId ?? '').trim() || resolveActiveNodeKey();
  const cacheKey = makeRightSideCacheKey(lockedNodeId, sid);
  const existing = cacheBySession.get(cacheKey);
  if (existing) {
    touchRightSideCacheEntry(cacheKey, {
      ...existing,
      readOnlyFiles: true,
      browserAutomationDisabled: true,
    });
  }
  useBrowserStore.getState().clearSessionControlledTabs(sid);
  void getScopedClient(lockedNodeId).browser?.disposeSessionSurfaces?.(sid)?.catch(() => {});
}

/** 单节点断连时仅清理该节点的 Right Side 热缓存与防抖定时器（完整保留其他在线节点）。 */
export function resetCoordinatorForNode(nodeId: string): void {
  const clean = nodeId.trim();
  if (!clean) return;
  welcomeRightSideByNode.delete(clean);
  if (activeWelcomeNodeId === clean) {
    activeWelcomeNodeId = null;
  }
  const prefix = `${clean}::`;
  for (const [key, timer] of pendingTimers.entries()) {
    if (key.startsWith(prefix)) {
      clearTimeout(timer);
      pendingTimers.delete(key);
    }
  }
  for (const key of [...pendingSnapshots.keys()]) {
    if (key.startsWith(prefix)) {
      pendingSnapshots.delete(key);
    }
  }
  for (const key of [...cacheBySession.keys()]) {
    if (key.startsWith(prefix)) {
      cacheBySession.delete(key);
    }
  }
  for (const key of [...inFlightFlushes.keys()]) {
    if (key.startsWith(prefix)) {
      inFlightFlushes.delete(key);
    }
  }
}

/** 切换连接节点或断连时清空会话热缓存与防抖定时器（保留节点级 `UNIMPLEMENTED` 降级记录）。 */
export function resetCoordinatorForNodeSwitch(): void {
  for (const timer of pendingTimers.values()) {
    clearTimeout(timer);
  }
  pendingTimers.clear();
  pendingSnapshots.clear();
  cacheBySession.clear();
  welcomeRightSideByNode.clear();
  activeWelcomeNodeId = null;
  inFlightFlushes.clear();
}

// ==============================
// 导出欢迎态内存槽管理与零重载无缝接力 API（design/0102）
// ==============================

/** 返回当前处于欢迎态内存托管的目标节点 ID（非欢迎态返回 `null`）。 */
export function getActiveWelcomeNodeId(): string | null {
  return activeWelcomeNodeId;
}

/** 采集指定节点当前欢迎态的完整内存右侧栏快照（不落盘）。 */
export function collectWelcomePayload(nodeId?: string): SessionRightSideStatePayload {
  const cleanNode = (nodeId ?? '').trim() || activeWelcomeNodeId || resolveActiveNodeKey();
  const welcomeBucketKey = formatWelcomeBrowserSessionId(cleanNode);
  const ui = useUiStore.getState();
  const ws = useWorkspaceStore.getState();
  const terminal = useTerminalStore.getState();
  const project = useProjectStore.getState();
  const browser = useBrowserStore.getState().exportPersistableBrowserState(welcomeBucketKey);
  const existing = welcomeRightSideByNode.get(cleanNode);

  const storedBaseWidth = existing
    ? existing.storedRightBaseWidth
    : clampStoredBaseWidth(ui.rightBaseWidth);
  const storedSheet0 = existing
    ? existing.storedCustomSheetWidth[0]
    : normalizeStoredSheetWidth(ui.panes[0].customSheetWidth);
  const storedSheet1 = existing
    ? existing.storedCustomSheetWidth[1]
    : normalizeStoredSheetWidth(ui.panes[1].customSheetWidth);
  const storedSplitRatio = existing ? existing.storedSplitRatio : clampStoredRatio(ui.splitRatio);

  return {
    right_open: Boolean(ui.rightOpen),
    right_base_width: storedBaseWidth,
    right_split: Boolean(ui.rightSplit),
    split_ratio: storedSplitRatio,
    panes: [
      toPersistedPane(ui.panes[0], storedSheet0),
      toPersistedPane(ui.panes[1], storedSheet1),
    ],
    git: {
      sub_view: ws.gitSubView === 'checkpoints' ? 'changes' : ws.gitSubView,
      diff_filter: ws.diffFilter,
      diff_view_mode: ws.diffViewMode,
    },
    terminal: {
      active_task_id: terminal.activeTaskId ?? '',
    },
    workspace_context: {
      active_mount_id: project.activeDraftMountIdByNode[cleanNode] ?? '',
    },
    browser,
  };
}

function saveWelcomeMemorySnapshot(nodeId: string): CachedSessionRightSide {
  const cleanNode = nodeId.trim() || resolveActiveNodeKey();
  const payload = collectWelcomePayload(cleanNode);
  const entry: CachedSessionRightSide = {
    nodeId: cleanNode,
    sessionId: formatWelcomeBrowserSessionId(cleanNode),
    payload,
    revision: 0,
    hydratedFromServer: false,
    dirty: false,
    stale: false,
    storedRightBaseWidth: payload.right_base_width,
    storedCustomSheetWidth: [
      payload.panes[0].custom_sheet_width,
      payload.panes[1].custom_sheet_width,
    ],
    storedSplitRatio: payload.split_ratio,
    readOnlyFiles: false,
    browserAutomationDisabled: true,
    updatedUnixMs: Date.now(),
  };
  welcomeRightSideByNode.set(cleanNode, entry);
  return entry;
}

/**
 * 进入或切至指定节点的首页欢迎态，投影该节点独立的内存 Right Side 槽（首次冷启动恒为收起的空启动台）。
 */
export function enterWelcomeStage(nodeId?: string | null): void {
  const cleanNode = (nodeId ?? '').trim() || resolveActiveNodeKey();
  if (activeWelcomeNodeId && activeWelcomeNodeId !== cleanNode) {
    saveWelcomeMemorySnapshot(activeWelcomeNodeId);
    const prevBucket = formatWelcomeBrowserSessionId(activeWelcomeNodeId);
    void getScopedClient(activeWelcomeNodeId).browser?.suspendSessionSurfaces?.(prevBucket)?.catch(() => {});
  }

  activeWelcomeNodeId = cleanNode;
  if (useUiStore.getState().rightSideContextKind !== 'welcome') {
    useUiStore.setState({ rightSideContextKind: 'welcome' });
  }
  const welcomeBucketKey = formatWelcomeBrowserSessionId(cleanNode);
  let entry = welcomeRightSideByNode.get(cleanNode);
  if (!entry) {
    const defaultPayload = createDefaultWelcomeRightSide(useUiStore.getState().rightBaseWidth);
    entry = {
      nodeId: cleanNode,
      sessionId: welcomeBucketKey,
      payload: defaultPayload,
      revision: 0,
      hydratedFromServer: false,
      dirty: false,
      stale: false,
      storedRightBaseWidth: defaultPayload.right_base_width,
      storedCustomSheetWidth: [null, null],
      storedSplitRatio: defaultPayload.split_ratio,
      readOnlyFiles: false,
      browserAutomationDisabled: true,
      updatedUnixMs: Date.now(),
    };
    welcomeRightSideByNode.set(cleanNode, entry);
  }

  void getScopedClient(cleanNode).browser?.setActiveSession?.(welcomeBucketKey)?.catch(() => {});
  useBrowserStore.getState().setActiveSession(welcomeBucketKey);
  projectWelcomePayloadToStores(cleanNode, entry.payload);
}

/**
 * 离开欢迎态（如切往管理子页或会话页）时挂起当前欢迎态浏览器原生视图并保存内存快照。
 */
export function leaveWelcomeStage(nodeId?: string | null): void {
  const targetNode = (nodeId ?? '').trim() || activeWelcomeNodeId;
  if (!targetNode) return;
  if (activeWelcomeNodeId === targetNode) {
    saveWelcomeMemorySnapshot(targetNode);
    activeWelcomeNodeId = null;
  }
  if (useUiStore.getState().rightSideContextKind !== 'session') {
    useUiStore.setState({ rightSideContextKind: 'session' });
  }
  const welcomeBucketKey = formatWelcomeBrowserSessionId(targetNode);
  void getScopedClient(targetNode).browser?.suspendSessionSurfaces?.(welcomeBucketKey)?.catch(() => {});
}

/**
 * 清理并复位指定节点的欢迎态 Right Side 内存槽与原生浏览器表面（不用于接力，仅用于清空/不接力退出）。
 */
export function resetWelcomeRightSide(nodeId?: string | null): void {
  const targetNode = (nodeId ?? '').trim() || activeWelcomeNodeId || resolveActiveNodeKey();
  welcomeRightSideByNode.delete(targetNode);
  if (activeWelcomeNodeId === targetNode) {
    activeWelcomeNodeId = null;
  }
  if (useUiStore.getState().rightSideContextKind !== 'session') {
    useUiStore.setState({ rightSideContextKind: 'session' });
  }
  const welcomeBucketKey = formatWelcomeBrowserSessionId(targetNode);
  useBrowserStore.getState().clearSessionBucket(welcomeBucketKey);
  void getScopedClient(targetNode).browser?.disposeSessionSurfaces?.(welcomeBucketKey)?.catch(() => {});
}

/**
 * 判定当前节点欢迎态是否应触发零重载无缝接力进入新对话（`design/0102 §目标与边界`）。
 *
 * @remarks
 * 仅当欢迎态右侧栏处于展开态，且用户实际打开了至少 1 个内置/插件页签或至少 1 个非空 URL 浏览器网页时返回 `true`；
 * 仅展开空启动台或保持收起时返回 `false`，避免把空白启动台带入新对话。
 */
export function shouldHandoffWelcomeRightSide(nodeId?: string | null): boolean {
  const targetNode = (nodeId ?? '').trim() || activeWelcomeNodeId || resolveActiveNodeKey();
  const payload =
    activeWelcomeNodeId === targetNode
      ? collectWelcomePayload(targetNode)
      : welcomeRightSideByNode.get(targetNode)?.payload;
  if (!payload || !payload.right_open) return false;

  const hasOpenTab = payload.panes.some(
    (pane) => pane.open_tabs.length > 0 || pane.open_plugin_tabs.length > 0,
  );
  if (hasOpenTab) return true;

  const welcomeBucket = useBrowserStore.getState().bySession[formatWelcomeBrowserSessionId(targetNode)];
  if (!welcomeBucket) return false;
  return (['pane-0', 'pane-1'] as const).some((paneKey) =>
    welcomeBucket.byPane[paneKey].tabs.some((tab) => Boolean(tab.url.trim())),
  );
}

/** 在发起建会流前备份欢迎态内存槽与草稿项目选择，供建会失败/取消时完整还原。 */
export function snapshotWelcomeRightSideForRollback(
  nodeId?: string | null,
): WelcomeRightSideRollbackBackup {
  const targetNode = (nodeId ?? '').trim() || activeWelcomeNodeId || resolveActiveNodeKey();
  const cached =
    activeWelcomeNodeId === targetNode
      ? saveWelcomeMemorySnapshot(targetNode)
      : (welcomeRightSideByNode.get(targetNode) ?? null);
  const projectState = useProjectStore.getState();
  return {
    nodeId: targetNode,
    cached: cached ? { ...cached, payload: structuredClone(cached.payload) } : null,
    draftRepoIds: [...projectState.draftRepoIds],
    draftMountSpecs: structuredClone(projectState.draftMountSpecs),
  };
}

/** 建会失败或取消时从备份完整恢复欢迎态右侧栏内存槽。 */
export function restoreWelcomeRightSideFromBackup(
  backup: WelcomeRightSideRollbackBackup | null | undefined,
): void {
  if (!backup) return;
  if (backup.cached) {
    welcomeRightSideByNode.set(backup.nodeId, backup.cached);
  }
  activeWelcomeNodeId = backup.nodeId;
  if (useUiStore.getState().rightSideContextKind !== 'welcome') {
    useUiStore.setState({ rightSideContextKind: 'welcome' });
  }
  const welcomeBucketKey = formatWelcomeBrowserSessionId(backup.nodeId);
  void getScopedClient(backup.nodeId).browser?.setActiveSession?.(welcomeBucketKey)?.catch(() => {});
  useBrowserStore.getState().setActiveSession(welcomeBucketKey);
  if (backup.cached) {
    useBrowserStore
      .getState()
      .hydrateSessionManualTabs(welcomeBucketKey, backup.cached.payload.browser);
    projectWelcomePayloadToStores(backup.nodeId, backup.cached.payload);
  }
  if (backup.draftMountSpecs && backup.draftMountSpecs.length > 0) {
    useProjectStore.getState().setDraftMountSpecs([...backup.draftMountSpecs]);
  } else {
    useProjectStore.getState().setDraftRepoIds([...backup.draftRepoIds]);
  }
}

/**
 * 在欢迎态收到插件卸载/禁用等通知时净化当前欢迎槽，剔除已失效的插件页签。
 */
export function sanitizeWelcomeRightSideForNode(nodeId?: string | null): void {
  const targetNode = (nodeId ?? '').trim() || activeWelcomeNodeId;
  if (!targetNode) return;
  const ui = useUiStore.getState();
  const registeredPluginSet = new Set(
    Object.values(ui.rightSidePluginSlots)
      .filter((slot) => slot.register)
      .map((slot) => slot.tabId),
  );
  const current =
    activeWelcomeNodeId === targetNode
      ? saveWelcomeMemorySnapshot(targetNode)
      : welcomeRightSideByNode.get(targetNode);
  if (!current) return;

  let changed = false;
  const cleanPane = (pane: PersistedSessionRightPaneState): PersistedSessionRightPaneState => {
    const nextPluginTabs = pane.open_plugin_tabs.filter((tid) => registeredPluginSet.has(tid));
    if (nextPluginTabs.length === pane.open_plugin_tabs.length) return pane;
    changed = true;
    const activeStillValid =
      !pane.active_plugin_tab_id || registeredPluginSet.has(pane.active_plugin_tab_id);
    return {
      ...pane,
      open_plugin_tabs: nextPluginTabs,
      active_plugin_tab_id: activeStillValid ? pane.active_plugin_tab_id : (nextPluginTabs[0] ?? ''),
      active_tab: activeStillValid
        ? pane.active_tab
        : nextPluginTabs.length > 0
          ? ''
          : (pane.open_tabs[0] ?? ''),
      sheet_open: activeStillValid ? pane.sheet_open : false,
    };
  };

  const nextPanes: [PersistedSessionRightPaneState, PersistedSessionRightPaneState] = [
    cleanPane(current.payload.panes[0]),
    cleanPane(current.payload.panes[1]),
  ];
  if (!changed) return;

  const nextPayload: SessionRightSideStatePayload = {
    ...current.payload,
    panes: nextPanes,
  };
  welcomeRightSideByNode.set(targetNode, {
    ...current,
    payload: nextPayload,
    updatedUnixMs: Date.now(),
  });
  if (activeWelcomeNodeId === targetNode) {
    projectWelcomePayloadToStores(targetNode, nextPayload);
  }
}

/**
 * 欢迎态 → 新会话零重载无缝接力（严格按 FIFO 顺序执行，由 `finalizeCreatedSession` 的 `beforeSelectCreated` 调用，`design/0102 §6`）。
 */
export async function handoffWelcomeRightSideToSession(
  nodeId: string,
  createdSession: SessionSummary__Output,
  _draftRepoIdsSnapshot: readonly string[],
): Promise<boolean> {
  const cleanNode = nodeId.trim() || activeWelcomeNodeId || resolveActiveNodeKey();
  const sid = createdSession.sessionId.trim();
  if (!sid) return false;

  const basePayload =
    activeWelcomeNodeId === cleanNode
      ? collectWelcomePayload(cleanNode)
      : (welcomeRightSideByNode.get(cleanNode)?.payload ?? createDefaultWelcomeRightSide());

  const projectState = useProjectStore.getState();
  const createdMounts = resolveSessionMounts(createdSession, projectState.projectsById);
  const validRootSet = new Set<string>();
  const addValidRoot = (raw?: string | null) => {
    const norm = (raw ?? '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
    if (norm && !isVirtualProjectProjectionRoot(norm)) {
      validRootSet.add(norm);
    }
  };
  for (const m of createdMounts) {
    addValidRoot(m.activeTargetPath);
    addValidRoot(m.originRootPath);
  }
  addValidRoot(createdSession.worktreePath);
  addValidRoot(createdSession.workspaceRoot);
  addValidRoot(createdSession.effectiveCwd);

  // 1. 映射 draft:<repoId> / draft:<repoId>:wt:<path> / draft:temp_clone:* -> 新会话真实 mountId
  let nextActiveMountId = '';
  const draftMountId = basePayload.workspace_context.active_mount_id.trim();
  if (draftMountId.startsWith('draft:temp_clone:')) {
    const matchedTemp = createdMounts.find((m) => m.mountKind === 'temp_clone');
    if (matchedTemp) nextActiveMountId = matchedTemp.mountId;
  } else if (draftMountId.startsWith('draft:')) {
    const rest = draftMountId.slice('draft:'.length);
    const wtSep = rest.indexOf(':wt:');
    const branchSep = rest.indexOf(':branch:');
    if (wtSep > 0) {
      const targetRepoId = rest.slice(0, wtSep);
      const targetWt = rest.slice(wtSep + ':wt:'.length).replace(/#\d+$/, '');
      const matched =
        createdMounts.find(
          (m) =>
            m.repoId === targetRepoId &&
            (m.activeTargetPath || '').trim().replace(/\\/g, '/').replace(/\/+$/, '') === targetWt,
        ) ?? createdMounts.find((m) => m.repoId === targetRepoId);
      if (matched) nextActiveMountId = matched.mountId;
    } else if (branchSep > 0) {
      const targetRepoId = rest.slice(0, branchSep);
      const targetBranch = rest.slice(branchSep + ':branch:'.length).replace(/#\d+$/, '');
      const matched =
        createdMounts.find(
          (m) => m.repoId === targetRepoId && m.activeWorktreeBranch === targetBranch,
        ) ?? createdMounts.find((m) => m.repoId === targetRepoId);
      if (matched) nextActiveMountId = matched.mountId;
    } else {
      const targetRepoId = rest;
      const matched = createdMounts.find((m) => m.repoId === targetRepoId);
      if (matched) nextActiveMountId = matched.mountId;
    }
  }
  if (!nextActiveMountId && createdMounts.length > 0) {
    nextActiveMountId =
      createdMounts.find((m) => m.status === 'active')?.mountId ?? createdMounts[0]!.mountId;
  }

  // 2. 不属于新会话有效根集合的已打开文件标签转为外部只读（EXTERNAL_WORKSPACE_ROOT + is_external=true，diff 降级 source）
  const convertPaneFiles = (pane: PersistedSessionRightPaneState): PersistedSessionRightPaneState => {
    const convertRoot = (rawRoot: string): { root: string; converted: boolean } => {
      if (!rawRoot || rawRoot === EXTERNAL_WORKSPACE_ROOT) {
        return { root: rawRoot, converted: false };
      }
      const norm = rawRoot.trim().replace(/\\/g, '/').replace(/\/+$/, '');
      if (validRootSet.has(norm)) {
        return { root: rawRoot, converted: false };
      }
      return { root: EXTERNAL_WORKSPACE_ROOT, converted: true };
    };

    const nextOpenFileTabs: PersistedRightFileTabEntry[] = pane.open_file_tabs.map((tab) => {
      if (tab.is_external || tab.root === EXTERNAL_WORKSPACE_ROOT) return tab;
      const checked = convertRoot(tab.root);
      if (!checked.converted) return tab;
      const fullPath = tab.path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(tab.path)
        ? tab.path
        : `${tab.root.replace(/[\\/]+$/, '')}/${tab.path.replace(/^[\\/]+/, '')}`;
      return {
        root: EXTERNAL_WORKSPACE_ROOT,
        path: fullPath,
        pinned: tab.pinned,
        mode: tab.mode === 'diff' ? 'source' : tab.mode,
        is_external: true,
      };
    });

    let nextSelectedRoot = pane.selected_item_root;
    let nextSelectedPath = pane.selected_item_path;
    let nextFsViewMode = pane.fs_view_mode;
    if (pane.active_tab === 'files' && !pane.active_plugin_tab_id && nextSelectedRoot) {
      const checked = convertRoot(nextSelectedRoot);
      if (checked.converted) {
        nextSelectedPath =
          nextSelectedPath.startsWith('/') || /^[A-Za-z]:[\\/]/.test(nextSelectedPath)
            ? nextSelectedPath
            : `${nextSelectedRoot.replace(/[\\/]+$/, '')}/${nextSelectedPath.replace(/^[\\/]+/, '')}`;
        nextSelectedRoot = EXTERNAL_WORKSPACE_ROOT;
        if (nextFsViewMode === 'diff') nextFsViewMode = 'source';
      }
    }

    return {
      ...pane,
      open_file_tabs: nextOpenFileTabs,
      selected_item_root: nextSelectedRoot,
      selected_item_path: nextSelectedPath,
      fs_view_mode: nextFsViewMode,
    };
  };

  let pane0 = convertPaneFiles(basePayload.panes[0]);
  const pane1 = convertPaneFiles(basePayload.panes[1]);

  // 3. 内嵌看板模式下静默补入 'board' 至 pane[0].open_tabs 首位（绝不抢走用户当前 active_tab）
  const embeddedBoard = useUiStore.getState().boardPlacement === 'embedded';
  if (
    embeddedBoard &&
    !pane0.open_tabs.includes('board') &&
    !pane1.open_tabs.includes('board')
  ) {
    pane0 = {
      ...pane0,
      open_tabs: ['board', ...pane0.open_tabs],
    };
  }

  // 4. FIFO 严格顺序完成浏览器零重载迁移：
  //    ① 主进程 rebindSessionSurfaces + setActiveSession
  //    ② 渲染层 rebindLiveBrowserSurfaceKeys(keyMap, sid)
  //    ③ useBrowserStore.adoptSessionBucket(welcomeBucketKey, sid)
  const welcomeBucketKey = formatWelcomeBrowserSessionId(cleanNode);
  const keyMap = computeReboundSurfaceKeyMap(welcomeBucketKey, sid);
  const client = getScopedClient(cleanNode);
  try {
    await client.browser?.rebindSessionSurfaces?.(welcomeBucketKey, sid);
  } catch {
    // 兼容旧版 Preload / Web 端无原生浏览器重绑通道，优雅继续
  }
  try {
    await client.browser?.setActiveSession?.(sid);
  } catch {
    // ignore
  }
  rebindLiveBrowserSurfaceKeys(keyMap, sid);
  useBrowserStore.getState().adoptSessionBucket(welcomeBucketKey, sid);

  const handedOffBrowser = useBrowserStore.getState().exportPersistableBrowserState(sid);
  const nextPayload: SessionRightSideStatePayload = {
    ...basePayload,
    panes: [pane0, pane1],
    workspace_context: {
      active_mount_id: nextActiveMountId,
    },
    browser: handedOffBrowser,
  };

  // 5. 写入目标会话热缓存（dirty=true, hydratedFromServer=true 阻断后续 selectSession 覆写）并调度落盘
  const cacheKey = makeRightSideCacheKey(cleanNode, sid);
  touchRightSideCacheEntry(cacheKey, {
    nodeId: cleanNode,
    sessionId: sid,
    payload: nextPayload,
    revision: 0,
    hydratedFromServer: true,
    dirty: true,
    stale: false,
    storedRightBaseWidth: nextPayload.right_base_width,
    storedCustomSheetWidth: [
      nextPayload.panes[0].custom_sheet_width,
      nextPayload.panes[1].custom_sheet_width,
    ],
    storedSplitRatio: nextPayload.split_ratio,
    readOnlyFiles: false,
    browserAutomationDisabled: false,
    updatedUnixMs: Date.now(),
  });

  // 退出欢迎态托管并复位欢迎内存槽（不销毁已重绑至新会话的原生表面！）
  activeWelcomeNodeId = null;
  welcomeRightSideByNode.delete(cleanNode);
  if (useUiStore.getState().rightSideContextKind !== 'session') {
    useUiStore.setState({ rightSideContextKind: 'session' });
  }
  projectPayloadToStores(sid, nextPayload);
  schedulePersist(sid, nextPayload, cleanNode);
  return true;
}

/** 单元测试专用完全重置函数（清空热缓存、定时器与全部节点级降级标记）。 */
export function resetCoordinatorForTest(): void {
  resetCoordinatorForNodeSwitch();
  persistenceUnsupportedByNode.clear();
}

/**
 * 依据指定会话摘要与当前已加载的项目/插件/终端状态，构造权威的 {@link SanitizeSessionRightSideContext}。
 */
export function buildSessionRightSideSanitizeContext(
  session: SessionSummary__Output | null | undefined,
): SanitizeSessionRightSideContext {
  const projectState = useProjectStore.getState();
  const uiState = useUiStore.getState();
  const pluginState = usePluginStore.getState();
  const terminalState = useTerminalStore.getState();

  const mounts = resolveSessionMounts(session, projectState.projectsById);
  const validRoots: string[] = [];
  const validMountIds: string[] = [];
  const pushRoot = (raw?: string | null) => {
    const trimmed = (raw ?? '').trim();
    if (!trimmed || isVirtualProjectProjectionRoot(trimmed)) return;
    if (!validRoots.includes(trimmed)) {
      validRoots.push(trimmed);
    }
  };

  for (const mount of mounts) {
    if (mount.mountId) {
      validMountIds.push(mount.mountId);
    }
    pushRoot(mount.activeTargetPath);
    pushRoot(mount.originRootPath);
  }
  pushRoot(session?.worktreePath);
  pushRoot(session?.workspaceRoot);
  pushRoot(session?.effectiveCwd);

  const registeredPluginTabIds = Object.values(uiState.rightSidePluginSlots)
    .filter((slot) => slot.register)
    .map((slot) => slot.tabId);
  const pluginsReady = !pluginState.loading && (pluginState.plugins.length > 0 || pluginState.unimplemented || registeredPluginTabIds.length > 0);

  const sessionId = session?.sessionId?.trim() ?? '';
  const validTerminalTaskIds = terminalState.tasks
    .filter((task) => {
      if (!task.taskId) return false;
      const taskSid = task.sessionId?.trim() ?? '';
      if (taskSid && sessionId && taskSid !== sessionId) return false;
      const taskRoot = task.workspaceRoot?.trim() ?? '';
      if (!taskSid && taskRoot && validRoots.length > 0 && !validRoots.includes(taskRoot)) {
        return false;
      }
      return true;
    })
    .map((task) => task.taskId);
  const terminalTasksReady = terminalState.tasks.length > 0;
  const isArchived = Number(session?.archivedUnixMs ?? 0) > 0;
  const conn = useConnectionStore.getState().connection;
  const artifactsSupported =
    conn.status === 'connected' ? hasArtifactsV1Capability(conn.handshake?.capabilities) : undefined;

  return {
    validRoots,
    hasWorkspaceOrMounts: validRoots.length > 0 || validMountIds.length > 0,
    validMountIds,
    registeredPluginTabIds,
    pluginsReady,
    validTerminalTaskIds,
    terminalTasksReady,
    isArchived,
    artifactsSupported,
  };
}

/**
 * 启动渲染层 Store 自动标脏同步订阅，并向 `useUiStore` 注入活跃会话探针（阻止活跃会话污染全局 `desktop-store`）。
 *
 * @remarks
 * 仅在存在活跃会话、非协调器投影窗口（`!isBrowserUiSyncSuppressed()`）且非边框拖拽中（`!rightDragging`）时，
 * 捕获会话级 Right Side 变更并调度 400ms 防抖写盘；纯几何宽度拖拽变更由拖拽结束回调调用
 * {@link recordActiveDragGeometry} 显式提交，确保窗口缩放钳制永不触发写回。
 */
export function startRightSideStoreAutoSync(
  getActiveSessionId: () => string | null,
  getActiveNodeId?: () => string | null,
): () => void {
  setRightSideActiveSessionProbe(() => Boolean(getActiveSessionId()?.trim()));
  setRightSideWelcomeManagedProbe(() => activeWelcomeNodeId !== null);

  const resolveCurrentNodeId = () => (getActiveNodeId?.() ?? '').trim() || resolveActiveNodeKey();

  const triggerDirtyIfActive = () => {
    if (isBrowserUiSyncSuppressed()) return;
    if (useUiStore.getState().rightDragging) return;
    const sid = getActiveSessionId()?.trim();
    if (!sid) {
      if (activeWelcomeNodeId) {
        saveWelcomeMemorySnapshot(activeWelcomeNodeId);
      }
      return;
    }
    // 对话优先入场门禁期间前台 Store 仍停留在上一会话残留占位，严禁标脏采入新会话缓存或写盘（P0-2）。
    if (isRightSideDeferredForSession(sid)) return;
    const nodeId = resolveCurrentNodeId();
    const cached = cacheBySession.get(makeRightSideCacheKey(nodeId, sid));
    // 仅在已完成首次水合或已有缓存时响应交互变更，防止冷启动切会话前误将上一会话初始态写给新会话
    if (!cached) return;
    markSessionRightSideDirty(sid, { nodeId });
  };

  const unsubUi = useUiStore.subscribe((state, prev) => {
    if (isBrowserUiSyncSuppressed() || state.rightDragging) return;
    if (
      state.rightOpen !== prev.rightOpen ||
      state.rightSplit !== prev.rightSplit ||
      state.panes !== prev.panes
    ) {
      triggerDirtyIfActive();
    }
  });

  const unsubWs = useWorkspaceStore.subscribe((state, prev) => {
    if (isBrowserUiSyncSuppressed()) return;
    if (
      state.gitSubView !== prev.gitSubView ||
      state.diffFilter !== prev.diffFilter ||
      state.diffViewMode !== prev.diffViewMode
    ) {
      triggerDirtyIfActive();
    }
  });

  const unsubTerminal = useTerminalStore.subscribe((state, prev) => {
    if (isBrowserUiSyncSuppressed()) return;
    if (state.activeTaskId !== prev.activeTaskId) {
      triggerDirtyIfActive();
    }
  });

  const unsubProject = useProjectStore.subscribe((state, prev) => {
    if (isBrowserUiSyncSuppressed()) return;
    const sid = getActiveSessionId()?.trim();
    if (!sid) {
      if (
        activeWelcomeNodeId &&
        state.activeDraftMountIdByNode[activeWelcomeNodeId] !==
          prev.activeDraftMountIdByNode[activeWelcomeNodeId]
      ) {
        saveWelcomeMemorySnapshot(activeWelcomeNodeId);
      }
      return;
    }
    if (state.activeMountIdBySession[sid] !== prev.activeMountIdBySession[sid]) {
      triggerDirtyIfActive();
    }
  });

  let lastBrowserExportJson = '';
  let lastBrowserExportSessionId = '';
  const unsubBrowser = useBrowserStore.subscribe((state) => {
    if (isBrowserUiSyncSuppressed()) return;
    const sid = getActiveSessionId()?.trim();
    if (!sid) {
      if (
        activeWelcomeNodeId &&
        state.activeSessionId === formatWelcomeBrowserSessionId(activeWelcomeNodeId)
      ) {
        saveWelcomeMemorySnapshot(activeWelcomeNodeId);
      }
      return;
    }
    if (state.activeSessionId !== sid || isRightSideDeferredForSession(sid)) return;
    const nodeId = resolveCurrentNodeId();
    const cached = cacheBySession.get(makeRightSideCacheKey(nodeId, sid));
    if (!cached) return;
    const exported = JSON.stringify(state.exportPersistableBrowserState(sid));
    if (lastBrowserExportSessionId === `${nodeId}::${sid}` && lastBrowserExportJson === exported) {
      return;
    }
    const prevCachedJson = JSON.stringify(cached.payload.browser);
    lastBrowserExportSessionId = `${nodeId}::${sid}`;
    lastBrowserExportJson = exported;
    if (exported !== prevCachedJson) {
      triggerDirtyIfActive();
    }
  });

  return () => {
    unsubUi();
    unsubWs();
    unsubTerminal();
    unsubProject();
    unsubBrowser();
    setRightSideActiveSessionProbe(null);
    setRightSideWelcomeManagedProbe(null);
  };
}

// ==============================
// 私有投影、序列化与冲刷实现
// ==============================

function createStableClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `rside-${crypto.randomUUID()}`;
  }
  return `rside-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function resolveActiveNodeKey(): string {
  const conn = useConnectionStore.getState();
  return conn.focusedNodeId || conn.activeNodeId || deriveNodeIdFromConnection(conn.connection) || 'default-node';
}

function clampStoredBaseWidth(width: number): number {
  if (!Number.isFinite(width)) return RIGHT_MIN_WIDTH;
  return Math.max(RIGHT_MIN_WIDTH, Math.min(1600, Math.round(width)));
}

function normalizeStoredSheetWidth(width: number | null | undefined): number | null {
  if (typeof width !== 'number' || !Number.isFinite(width) || width <= 0) {
    return null;
  }
  return Math.max(RIGHT_MIN_WIDTH, Math.round(width));
}

function clampStoredRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return SPLIT_RATIO_DEFAULT;
  const clamped = Math.max(SPLIT_RATIO_MIN, Math.min(SPLIT_RATIO_MAX, ratio));
  return Math.round(clamped * 1000) / 1000;
}

function toPersistedPane(
  pane: RightPaneState,
  storedCustomSheetWidth: number | null,
): PersistedSessionRightPaneState {
  const openFileTabs: PersistedRightFileTabEntry[] = [];
  for (const tab of pane.openFileTabs) {
    if (openFileTabs.length >= MAX_PERSISTED_FILE_TABS_PER_PANE) break;
    if (!tab.path) continue;
    const isExternal = Boolean(tab.isExternal || tab.root === EXTERNAL_WORKSPACE_ROOT);
    openFileTabs.push({
      root: isExternal ? EXTERNAL_WORKSPACE_ROOT : tab.root,
      path: tab.path,
      pinned: Boolean(tab.pinned),
      mode: tab.mode === 'diff' || tab.mode === 'render' ? tab.mode : 'source',
      is_external: isExternal,
    });
  }
  const openPluginViewTabs: PersistedRightPluginViewTabEntry[] = [];
  const pluginTabCounts = new Map<string, number>();
  for (const tab of pane.openPluginViewTabs ?? []) {
    if (openPluginViewTabs.length >= 64) break;
    if (!tab.pluginId || !tab.entityKey || !tab.viewId) continue;
    const count = pluginTabCounts.get(tab.pluginId) ?? 0;
    if (count >= 16) continue;
    pluginTabCounts.set(tab.pluginId, count + 1);
    openPluginViewTabs.push({
      plugin_id: tab.pluginId,
      entity_key: tab.entityKey,
      view_id: tab.viewId,
      ...(tab.title ? { title: tab.title.slice(0, 200) } : {}),
      ...(tab.subtitle ? { subtitle: tab.subtitle.slice(0, 200) } : {}),
      ...(tab.entityState ? { entity_state: tab.entityState.slice(0, 32) } : {}),
      ...(tab.entityKind ? { entity_kind: tab.entityKind.slice(0, 32) } : {}),
      ...(tab.canonicalUrl && isPersistableBrowserUrl(tab.canonicalUrl)
        ? { canonical_url: tab.canonicalUrl }
        : {}),
      ...(tab.targetKey ? { target_key: tab.targetKey.slice(0, 256) } : {}),
    });
  }
  const fsFilter =
    pane.fsFilter.length > MAX_PERSISTED_FS_FILTER_BYTES
      ? pane.fsFilter.slice(0, MAX_PERSISTED_FS_FILTER_BYTES)
      : pane.fsFilter;

  return {
    open_tabs: [...pane.openTabs],
    active_tab: pane.activeTab ?? '',
    open_plugin_tabs: [...pane.openPluginTabs],
    active_plugin_tab_id: pane.activePluginTabId ?? '',
    open_file_tabs: openFileTabs,
    ...(openPluginViewTabs.length > 0 ? { open_plugin_view_tabs: openPluginViewTabs } : {}),
    sheet_open: Boolean(pane.sheetOpen),
    custom_sheet_width: storedCustomSheetWidth,
    selected_item_path: pane.selectedItemPath ?? '',
    selected_item_root: pane.selectedItemRoot ?? '',
    fs_view_mode: pane.fsViewMode,
    fs_filter: fsFilter,
  };
}

function toRuntimePane(persisted: PersistedSessionRightPaneState): RightPaneState {
  const openFileTabs: RightFileTabEntry[] = persisted.open_file_tabs.map((tab) => ({
    root: tab.root,
    path: tab.path,
    pinned: tab.pinned,
    mode: tab.mode,
    ...(tab.is_external ? { isExternal: true } : {}),
  }));
  let openPluginViewTabs: RightPluginViewTabEntry[] = (persisted.open_plugin_view_tabs ?? []).map(
    (tab) => ({
      pluginId: tab.plugin_id,
      entityKey: tab.entity_key,
      viewId: tab.view_id,
      ...(tab.title ? { title: tab.title } : {}),
      ...(tab.subtitle ? { subtitle: tab.subtitle } : {}),
      ...(tab.entity_state ? { entityState: tab.entity_state } : {}),
      ...(tab.entity_kind ? { entityKind: tab.entity_kind } : {}),
      ...(tab.canonical_url ? { canonicalUrl: tab.canonical_url } : {}),
      ...(tab.target_key ? { targetKey: tab.target_key } : {}),
    }),
  );
  const activePluginTabId = persisted.active_plugin_tab_id || null;
  const selectedItemPath = persisted.selected_item_path || null;
  const lastActivePluginViewByPlugin: Record<string, string> = {};
  if (activePluginTabId && selectedItemPath && selectedItemPath !== 'main') {
    const pluginId = activePluginTabId.slice('plugin:'.length);
    const seeded = upsertPluginViewTab(openPluginViewTabs, {
      pluginId,
      viewId: selectedItemPath,
    });
    if (seeded.entityKey) {
      openPluginViewTabs = seeded.tabs;
      lastActivePluginViewByPlugin[pluginId] = seeded.resolvedViewId;
    }
  }
  return {
    openTabs: [...persisted.open_tabs],
    activeTab: persisted.active_tab || null,
    openPluginTabs: [...persisted.open_plugin_tabs],
    activePluginTabId,
    openFileTabs,
    openPluginViewTabs,
    lastActivePluginViewByPlugin,
    sheetOpen: persisted.sheet_open,
    customSheetWidth: persisted.custom_sheet_width,
    selectedItemPath,
    selectedItemRoot: persisted.selected_item_root || null,
    fsViewMode: persisted.fs_view_mode,
    fsFilter: persisted.fs_filter,
  };
}

function applyBrowserActiveSessionSwitch(sessionId: string, nodeId: string): void {
  void getScopedClient(nodeId).browser?.setActiveSession?.(sessionId)?.catch(() => {});
  useBrowserStore.getState().setActiveSession(sessionId);
}

function projectOrDeferSessionRightSide(
  sessionId: string,
  nodeId: string,
  payload: SessionRightSideStatePayload,
): void {
  if (isRightSideDeferredForSession(sessionId)) {
    registerDeferredRightSideAction(sessionId, 'right-side-projection', () => {
      applyBrowserActiveSessionSwitch(sessionId, nodeId);
      projectPayloadToStores(sessionId, payload);
    });
    return;
  }
  projectPayloadToStores(sessionId, payload);
}

function collapseTransientSheetsForSwitch(): void {
  runWithEntranceEscapeSuppressed(() => {
    runWithBrowserUiSyncSuppressed(() => {
      useUiStore.setState((prev) => ({
        filePreviewMaximizedPane: null,
        panes: [
          {
            ...prev.panes[0],
            sheetOpen: false,
            selectedItemPath: null,
            selectedItemRoot: null,
            openFileTabs: [],
            openPluginViewTabs: [],
            lastActivePluginViewByPlugin: {},
          },
          {
            ...prev.panes[1],
            sheetOpen: false,
            selectedItemPath: null,
            selectedItemRoot: null,
            openFileTabs: [],
            openPluginViewTabs: [],
            lastActivePluginViewByPlugin: {},
          },
        ],
      }));
    });
  });
}

function isSameRuntimePaneState(a: RightPaneState, b: RightPaneState): boolean {
  const aPluginViews = a.openPluginViewTabs ?? [];
  const bPluginViews = b.openPluginViewTabs ?? [];
  if (
    a.activeTab !== b.activeTab ||
    a.activePluginTabId !== b.activePluginTabId ||
    a.sheetOpen !== b.sheetOpen ||
    a.customSheetWidth !== b.customSheetWidth ||
    a.selectedItemPath !== b.selectedItemPath ||
    a.selectedItemRoot !== b.selectedItemRoot ||
    a.fsViewMode !== b.fsViewMode ||
    a.fsFilter !== b.fsFilter ||
    a.openTabs.length !== b.openTabs.length ||
    a.openPluginTabs.length !== b.openPluginTabs.length ||
    a.openFileTabs.length !== b.openFileTabs.length ||
    aPluginViews.length !== bPluginViews.length
  ) {
    return false;
  }
  for (let i = 0; i < a.openTabs.length; i += 1) {
    if (a.openTabs[i] !== b.openTabs[i]) return false;
  }
  for (let i = 0; i < a.openPluginTabs.length; i += 1) {
    if (a.openPluginTabs[i] !== b.openPluginTabs[i]) return false;
  }
  for (let i = 0; i < a.openFileTabs.length; i += 1) {
    const tabA = a.openFileTabs[i]!;
    const tabB = b.openFileTabs[i]!;
    if (
      tabA.root !== tabB.root ||
      tabA.path !== tabB.path ||
      Boolean(tabA.pinned) !== Boolean(tabB.pinned) ||
      tabA.mode !== tabB.mode ||
      Boolean(tabA.isExternal) !== Boolean(tabB.isExternal)
    ) {
      return false;
    }
  }
  for (let i = 0; i < aPluginViews.length; i += 1) {
    const viewA = aPluginViews[i]!;
    const viewB = bPluginViews[i]!;
    if (
      viewA.pluginId !== viewB.pluginId ||
      viewA.entityKey !== viewB.entityKey ||
      viewA.viewId !== viewB.viewId ||
      (viewA.title ?? '') !== (viewB.title ?? '') ||
      (viewA.entityState ?? '') !== (viewB.entityState ?? '') ||
      (viewA.entityKind ?? '') !== (viewB.entityKind ?? '') ||
      (viewA.canonicalUrl ?? '') !== (viewB.canonicalUrl ?? '')
    ) {
      return false;
    }
  }
  return true;
}

function projectWelcomePayloadToStores(
  nodeId: string,
  payload: SessionRightSideStatePayload,
): void {
  runWithEntranceEscapeSuppressed(() => {
    runWithBrowserUiSyncSuppressed(() => {
      const nextPane0 = toRuntimePane(payload.panes[0]);
      const nextPane1 = toRuntimePane(payload.panes[1]);
      const curUi = useUiStore.getState();
      const uiUnchanged =
        curUi.rightOpen === payload.right_open &&
        curUi.inspectorOpen === payload.right_open &&
        curUi.rightBaseWidth === payload.right_base_width &&
        curUi.inspectorWidth === payload.right_base_width &&
        curUi.rightSplit === payload.right_split &&
        curUi.splitRatio === payload.split_ratio &&
        isSameRuntimePaneState(curUi.panes[0], nextPane0) &&
        isSameRuntimePaneState(curUi.panes[1], nextPane1);
      if (!uiUnchanged) {
        useUiStore.setState({
          rightOpen: payload.right_open,
          inspectorOpen: payload.right_open,
          rightBaseWidth: payload.right_base_width,
          inspectorWidth: payload.right_base_width,
          rightSplit: payload.right_split,
          splitRatio: payload.split_ratio,
          panes: [nextPane0, nextPane1],
        });
      }

      const nextGitSubView = payload.git.sub_view === 'checkpoints' ? 'changes' : payload.git.sub_view;
      const curWs = useWorkspaceStore.getState();
      if (
        curWs.gitSubView !== nextGitSubView ||
        curWs.diffFilter !== payload.git.diff_filter ||
        curWs.diffViewMode !== payload.git.diff_view_mode
      ) {
        useWorkspaceStore.setState({
          gitSubView: nextGitSubView,
          diffFilter: payload.git.diff_filter,
          diffViewMode: payload.git.diff_view_mode,
        });
      }

      const nextActiveTaskId = payload.terminal.active_task_id || null;
      if (useTerminalStore.getState().activeTaskId !== nextActiveTaskId) {
        useTerminalStore.getState().setActiveTask(nextActiveTaskId);
      }

      const nextDraftMountId = payload.workspace_context.active_mount_id || null;
      const curDraftMountId = useProjectStore.getState().activeDraftMountIdByNode[nodeId] ?? null;
      if (nextDraftMountId !== curDraftMountId) {
        useProjectStore.getState().setActiveDraftMountId(nodeId, nextDraftMountId);
      }
    });
  });
}

function projectPayloadToStores(
  sessionId: string,
  payload: SessionRightSideStatePayload,
): void {
  runWithEntranceEscapeSuppressed(() => {
  runWithBrowserUiSyncSuppressed(() => {
    // BUG 0175：若前台 ui.store / workspace.store 已与待投影载荷完全一致，则跳过冗余 setState，
    // 避免慢回包或本地净化投影创建新 panes 对象引用唤醒下游文件/Diff/浏览器订阅链路。
    const nextPane0 = toRuntimePane(payload.panes[0]);
    const nextPane1 = toRuntimePane(payload.panes[1]);
    const curUi = useUiStore.getState();
    const uiUnchanged =
      curUi.rightOpen === payload.right_open &&
      curUi.inspectorOpen === payload.right_open &&
      curUi.rightBaseWidth === payload.right_base_width &&
      curUi.inspectorWidth === payload.right_base_width &&
      curUi.rightSplit === payload.right_split &&
      curUi.splitRatio === payload.split_ratio &&
      isSameRuntimePaneState(curUi.panes[0], nextPane0) &&
      isSameRuntimePaneState(curUi.panes[1], nextPane1);
    if (!uiUnchanged) {
      useUiStore.setState({
        rightOpen: payload.right_open,
        inspectorOpen: payload.right_open,
        rightBaseWidth: payload.right_base_width,
        inspectorWidth: payload.right_base_width,
        rightSplit: payload.right_split,
        splitRatio: payload.split_ratio,
        panes: [nextPane0, nextPane1],
      });
    }

    const curWs = useWorkspaceStore.getState();
    if (
      curWs.gitSubView !== payload.git.sub_view ||
      curWs.diffFilter !== payload.git.diff_filter ||
      curWs.diffViewMode !== payload.git.diff_view_mode
    ) {
      useWorkspaceStore.setState({
        gitSubView: payload.git.sub_view,
        diffFilter: payload.git.diff_filter,
        diffViewMode: payload.git.diff_view_mode,
      });
    }

    const nextActiveTaskId = payload.terminal.active_task_id || null;
    if (useTerminalStore.getState().activeTaskId !== nextActiveTaskId) {
      useTerminalStore.getState().setActiveTask(nextActiveTaskId);
    }

    const activeMountId = payload.workspace_context.active_mount_id || null;
    const currentMountId = useProjectStore.getState().activeMountIdBySession[sessionId] ?? null;
    if (activeMountId !== currentMountId) {
      useProjectStore.getState().setActiveMountForSession(sessionId, activeMountId);
    }
  });
  });
}

function buildFallbackSanitizeContext(): SanitizeSessionRightSideContext {
  const ws = useWorkspaceStore.getState();
  const ui = useUiStore.getState();
  const terminal = useTerminalStore.getState();
  const validRoots = ws.workspaceRoot ? [ws.workspaceRoot] : [];
  const registeredPluginTabIds = Object.values(ui.rightSidePluginSlots)
    .filter((slot) => slot.register)
    .map((slot) => slot.tabId);
  const conn = useConnectionStore.getState().connection;
  const artifactsSupported =
    conn.status === 'connected' ? hasArtifactsV1Capability(conn.handshake?.capabilities) : undefined;
  return {
    validRoots,
    hasWorkspaceOrMounts: validRoots.length > 0,
    validMountIds: [],
    registeredPluginTabIds,
    pluginsReady: registeredPluginTabIds.length > 0,
    validTerminalTaskIds: terminal.tasks.map((t) => t.taskId),
    terminalTasksReady: terminal.tasks.length > 0,
    isArchived: false,
    artifactsSupported,
  };
}

function serializePayloadWithinBudget(payload: SessionRightSideStatePayload): string | null {
  const json = JSON.stringify(payload);
  const byteLength =
    typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(json).byteLength : json.length;
  if (byteLength <= SESSION_RIGHT_SIDE_MAX_BYTES) {
    return json;
  }
  // 极端情况下裁剪过滤词再试一次，确保不触碰 256 KiB 硬上限
  const trimmed: SessionRightSideStatePayload = {
    ...payload,
    panes: [
      { ...payload.panes[0], fs_filter: '' },
      { ...payload.panes[1], fs_filter: '' },
    ],
  };
  const fallbackJson = JSON.stringify(trimmed);
  const fallbackBytes =
    typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(fallbackJson).byteLength
      : fallbackJson.length;
  return fallbackBytes <= SESSION_RIGHT_SIDE_MAX_BYTES ? fallbackJson : null;
}

async function flushSingleSession(
  cacheKey: string,
  lockedNodeId: string,
  sessionId: string,
  lockedClient?: ReturnType<typeof getScopedClient>,
): Promise<void> {
  const timer = pendingTimers.get(cacheKey);
  if (timer !== undefined) {
    clearTimeout(timer);
    pendingTimers.delete(cacheKey);
  }

  const cachedEntry = cacheBySession.get(cacheKey);
  const queuedSnap = pendingSnapshots.get(cacheKey);
  const hasQueuedSnapshot = Boolean(queuedSnap);
  const needsFlush = hasQueuedSnapshot || Boolean(cachedEntry?.dirty);

  if (!needsFlush) {
    const existingFlight = inFlightFlushes.get(cacheKey);
    if (existingFlight) {
      await existingFlight.catch(() => {});
    }
    return;
  }

  const snapshot = queuedSnap?.payload ?? cachedEntry?.payload;
  const resolvedNodeId = queuedSnap?.nodeId || cachedEntry?.nodeId || lockedNodeId;
  pendingSnapshots.delete(cacheKey);
  if (!snapshot) return;

  if (cachedEntry) {
    touchRightSideCacheEntry(cacheKey, { ...cachedEntry, dirty: false });
  }

  const nodeKey = resolvedNodeId || resolveActiveNodeKey();
  if (persistenceUnsupportedByNode.has(nodeKey)) {
    return;
  }

  const client = lockedClient ?? getScopedClient(nodeKey);
  if (typeof client.upsertSessionRightSideState !== 'function') {
    persistenceUnsupportedByNode.add(nodeKey);
    return;
  }

  const stateJson = serializePayloadWithinBudget(snapshot);
  if (!stateJson) return;

  const previousInFlight = inFlightFlushes.get(cacheKey);
  const run = (async () => {
    if (previousInFlight) {
      await previousInFlight.catch(() => {});
    }
    if (persistenceUnsupportedByNode.has(nodeKey)) {
      return;
    }
    const beforeCache = cacheBySession.get(cacheKey);
    try {
      const result = await client.upsertSessionRightSideState!({
        sessionId,
        schemaVersion: SESSION_RIGHT_SIDE_SCHEMA_VERSION,
        expectedRevision: 0,
        stateJson,
        clientId: selfClientId,
      });

      const currentCache = cacheBySession.get(cacheKey);
      if (!currentCache) return;

      const serverState = result?.state;
      const serverRevision = serverState?.revision ?? currentCache.revision;
      const hasNewerPending = pendingSnapshots.has(cacheKey) || pendingTimers.has(cacheKey);

      // 若并发冲突且远端修订号领先且本地已无更新编辑，静默同步远端修订号避免循环互写
      if (result?.conflict && serverState && !hasNewerPending) {
        const parsedRemote = parseSessionRightSideStatePayload(serverState.stateJson);
        if (parsedRemote && serverRevision > currentCache.revision) {
          touchRightSideCacheEntry(cacheKey, {
            ...currentCache,
            payload: parsedRemote,
            revision: serverRevision,
            hydratedFromServer: true,
            dirty: false,
            stale: false,
            storedRightBaseWidth: parsedRemote.right_base_width,
            storedCustomSheetWidth: [
              parsedRemote.panes[0].custom_sheet_width,
              parsedRemote.panes[1].custom_sheet_width,
            ],
            storedSplitRatio: parsedRemote.split_ratio,
            updatedUnixMs: serverState.updatedUnixMs || Date.now(),
          });
          return;
        }
      }

      touchRightSideCacheEntry(cacheKey, {
        ...currentCache,
        revision: Math.max(currentCache.revision, serverRevision),
        hydratedFromServer: true,
        dirty: hasNewerPending,
        stale: false,
        updatedUnixMs: serverState?.updatedUnixMs || beforeCache?.updatedUnixMs || Date.now(),
      });
    } catch (error) {
      if (isRightSideUnimplementedError(error)) {
        persistenceUnsupportedByNode.add(nodeKey);
        const currentCache = cacheBySession.get(cacheKey);
        if (currentCache) {
          touchRightSideCacheEntry(cacheKey, { ...currentCache, dirty: false });
        }
      }
      // 网络波动或离线时静默保留热缓存，绝不向用户抛未捕获异常
    }
  })();

  inFlightFlushes.set(cacheKey, run);
  try {
    await run;
  } finally {
    if (inFlightFlushes.get(cacheKey) === run) {
      inFlightFlushes.delete(cacheKey);
    }
  }
}
