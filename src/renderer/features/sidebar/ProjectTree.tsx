import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import {
  Archive,
  ChevronDown,
  ChevronRight,
  Loader2,
} from 'lucide-react';
import { useArchiveActions } from '@/features/archive/ArchiveProvider';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useArchiveStore } from '@/stores/archive.store';
import type {
  HarnessInfo__Output,
  ProjectSummary__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import { cn } from '@/lib/utils';
import {
  resolveSessionBackgroundBrowserControlState,
  useBrowserStore,
  type BrowserStoreState,
} from '@/stores/browser.store';
import { isDeviceLive, useConnectionStore, type ConnectionStoreState } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import {
  canRenameSessionTitle,
  renameSessionTitle,
  resolveEditableSessionTitle,
} from '@/stores/session-title';
import {
  getLocalSessionAlias,
  getSessionReadSeq,
  isSessionPinned,
  useUiStore,
} from '@/stores/ui.store';
import { resolveDeviceDisplayName } from './deviceDisplayHelpers';
import {
  buildSidebarStatusSections,
  computeStableNameHash,
  countSidebarSessionKinds,
  deriveSidebarStatusGroup,
  filterProjectGroups,
  formatAgentDisplayLabel,
  formatCompactModelLabel,
  formatRelativeSessionTime,
  formatSessionMountBadge,
  hasPendingTimelineDecision,
  matchesRepoFilter,
  parseLastReadSeq,
  parseLatestSeq,
  resolveSessionDisplayTitle,
  sortSessionsWithPins,
  type BuildSidebarStatusSectionsOptions,
  type FilterProjectGroupsOptions,
  type SidebarStatusGroup,
  type SidebarStatusSection,
  type SidebarStatusSessionItem,
} from './projectTreeHelpers';
import {
  SessionContextMenu,
  type SessionContextMenuAnchor,
} from './SessionContextMenu';
import { SessionHoverLayer } from './SessionDetailHoverCard';
import { SidebarSessionRow, type SidebarBackgroundBrowserControlState } from './SidebarSessionRow';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { StatusColorLegendHoverCard } from './StatusColorLegendHoverCard';
import {
  resolveSpineFadeTone,
  useSidebarActivePlate,
  useSidebarCardChoreography,
  type SidebarCardLayoutSnapshot,
} from './useSidebarMotion';
import type { SidebarSessionIndicator } from '@/stores/ui.store';
import { makeScopedSessionKey } from '@/stores/ui.store';

export {
  buildSidebarStatusSections,
  computeStableNameHash,
  countSidebarSessionKinds,
  deriveSidebarStatusGroup,
  filterProjectGroups,
  formatCompactModelLabel,
  formatRelativeSessionTime,
  formatSessionMountBadge,
  hasPendingTimelineDecision,
  matchesRepoFilter,
  resolveSessionDisplayTitle,
  sortSessionsWithPins,
  type BuildSidebarStatusSectionsOptions,
  type FilterProjectGroupsOptions,
  type SidebarStatusGroup,
  type SidebarStatusSection,
  type SidebarStatusSessionItem,
};

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link ProjectTree} 组件属性（保留历史组件名以兼容所有调用方，内部渲染方向 A 三级分层恒高书脊列表）。
 */
const EMPTY_PENDING_APPROVALS: readonly never[] = [];
const EMPTY_PENDING_DECISIONS: Readonly<Record<string, number>> = {};
/** 超过该可见会话条数时标记 `data-large-list`（兼容既有测试与样式钩子，BUG 0167 / BUG 0189）。 */
const LARGE_SESSION_LIST_THRESHOLD = 60;

/** 侧边栏虚拟列表精确像素栅格常量（严格 1:1 还原 `space-y-3` / `h-[22px]` / `space-y-1` / `h-[54px]` / `space-y-0.5` / `pb-2`）。 */
export const SIDEBAR_GROUP_HEADER_HEIGHT_PX = 22;
export const SIDEBAR_GROUP_HEADER_GAP_PX = 4;
export const SIDEBAR_SECTION_GAP_PX = 12;
export const SIDEBAR_SESSION_ROW_HEIGHT_PX = 54;
export const SIDEBAR_SESSION_ROW_GAP_PX = 2;
export const SIDEBAR_LIST_PADDING_BOTTOM_PX = 8;

const VIRTUAL_FALLBACK_RECT = { width: 240, height: 900 } as const;
const useIsoLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

/**
 * 稳定模块级 `observeElementRect` 实现，避免每次渲染重建回调引用干扰虚拟器订阅生命周期（P1-01）。
 */
function observeSidebarElementRect(
  instance: { readonly scrollElement: Element | null },
  cb: (rect: { readonly width: number; readonly height: number }) => void,
): (() => void) | void {
  const element = instance.scrollElement;
  if (!element) {
    cb(VIRTUAL_FALLBACK_RECT);
    return;
  }
  const emit = () => {
    const rect = element.getBoundingClientRect();
    if (rect.height > 0) {
      cb({ width: rect.width, height: rect.height });
    } else {
      cb({
        width: rect.width > 0 ? rect.width : VIRTUAL_FALLBACK_RECT.width,
        height: VIRTUAL_FALLBACK_RECT.height,
      });
    }
  };
  emit();
  if (typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(emit);
  observer.observe(element);
  return () => observer.disconnect();
}

/** 拍平后的侧栏虚拟列表项：分组头或恒高 `54px` 会话卡片槽位。 */
export type FlatSidebarVirtualItem =
  | {
      readonly kind: 'header';
      readonly key: string;
      readonly section: SidebarStatusSection;
      readonly top: number;
      readonly height: number;
      readonly paddingTopPx: number;
      readonly paddingBottomPx: number;
      readonly hasApproval: boolean;
      readonly hasFailed: boolean;
    }
  | {
      readonly kind: 'session';
      readonly key: string;
      readonly scopedKey: string;
      readonly nodeId?: string;
      readonly sectionId: SidebarStatusGroup;
      readonly sectionIndex: number;
      readonly item: SidebarStatusSessionItem;
      readonly top: number;
      readonly height: number;
    };

/** {@link flattenSidebarSectionsToVirtualRows} 产出结果。 */
export interface FlattenedSidebarVirtualLayout {
  readonly rows: readonly FlatSidebarVirtualItem[];
  readonly totalHeight: number;
  readonly totalVisibleRows: number;
  /** 仅编码各下标高度映射的结构指纹（组数、展开条数与折叠态），同高重排不变，避免无谓 `virtualizer.measure()`（P1-01）。 */
  readonly geometrySignature: string;
  /** 完整业务顺序指纹，供动效编排与选中滑板共用，消除重复拼接（P1-05）。 */
  readonly orderSignature: string;
  /** 全量业务卡片坐标快照（按复合身份键索引），供纯数据 FLIP 编排使用（P0-03 / P1-04）。 */
  readonly virtualCards: readonly SidebarCardLayoutSnapshot[];
  readonly sessionRowIndexByKey: ReadonlyMap<string, number>;
  readonly sessionRowIndexById: ReadonlyMap<string, number>;
  readonly sessionRowTopByKey: ReadonlyMap<string, number>;
  readonly sessionRowTopById: ReadonlyMap<string, number>;
}

/**
 * 将分组结构拍平为确定高度的虚拟滚动行序列，单遍同步产出虚拟坐标、几何指纹与全量业务 FLIP 快照（`BUG 0189` R1 / P1-01 / P1-05）。
 */
export function flattenSidebarSectionsToVirtualRows(
  sections: readonly SidebarStatusSection[],
  collapsedGroups: Readonly<Partial<Record<SidebarStatusGroup, boolean>>>,
  nodeIdBySessionId?: Readonly<Record<string, string>>,
): FlattenedSidebarVirtualLayout {
  const rows: FlatSidebarVirtualItem[] = [];
  const virtualCards: SidebarCardLayoutSnapshot[] = [];
  const sessionRowIndexByKey = new Map<string, number>();
  const sessionRowIndexById = new Map<string, number>();
  const sessionRowTopByKey = new Map<string, number>();
  const sessionRowTopById = new Map<string, number>();
  const geomParts: string[] = [];
  const orderParts: string[] = [];
  let runningTop = 0;
  let totalVisibleRows = 0;

  for (let secIdx = 0; secIdx < sections.length; secIdx += 1) {
    const section = sections[secIdx]!;
    const isCollapsed = Boolean(collapsedGroups[section.id]);
    const paddingTopPx = secIdx === 0 ? 0 : SIDEBAR_SECTION_GAP_PX;
    const paddingBottomPx =
      !isCollapsed && section.items.length > 0 ? SIDEBAR_GROUP_HEADER_GAP_PX : 0;
    const headerHeight = paddingTopPx + SIDEBAR_GROUP_HEADER_HEIGHT_PX + paddingBottomPx;
    let hasApproval = false;
    let hasFailed = false;
    if (section.id === 'attention') {
      for (const it of section.items) {
        if (it.indicator === 'approval_needed') hasApproval = true;
        else if (it.indicator === 'failed') hasFailed = true;
        if (hasApproval && hasFailed) break;
      }
    }
    rows.push({
      kind: 'header',
      key: `header:${section.id}`,
      section,
      top: runningTop,
      height: headerHeight,
      paddingTopPx,
      paddingBottomPx,
      hasApproval,
      hasFailed,
    });
    runningTop += headerHeight;

    if (isCollapsed) {
      geomParts.push(`${section.id}:c`);
      orderParts.push(`${section.id}:c`);
      continue;
    }

    geomParts.push(`${section.id}:${section.items.length}`);
    totalVisibleRows += section.items.length;
    const sectionKeys: string[] = [];

    for (let rowIdx = 0; rowIdx < section.items.length; rowIdx += 1) {
      const item = section.items[rowIdx]!;
      const sid = item.session.sessionId;
      const sessionNodeId = item.nodeId || nodeIdBySessionId?.[sid] || '';
      const scopedKey =
        item.scopedKey || (sessionNodeId ? makeScopedSessionKey(sessionNodeId, sid) : sid);
      const isLastInSection = rowIdx === section.items.length - 1;
      const rowHeight =
        SIDEBAR_SESSION_ROW_HEIGHT_PX + (isLastInSection ? 0 : SIDEBAR_SESSION_ROW_GAP_PX);
      const flatIndex = rows.length;
      rows.push({
        kind: 'session',
        key: `row:${scopedKey}`,
        scopedKey,
        ...(sessionNodeId ? { nodeId: sessionNodeId } : {}),
        sectionId: section.id,
        sectionIndex: rowIdx,
        item,
        top: runningTop,
        height: rowHeight,
      });
      virtualCards.push({
        sessionId: scopedKey,
        sectionId: section.id,
        index: rowIdx,
        top: runningTop,
      });
      sectionKeys.push(scopedKey);
      sessionRowIndexByKey.set(scopedKey, flatIndex);
      if (!sessionRowIndexById.has(sid)) {
        sessionRowIndexById.set(sid, flatIndex);
      }
      sessionRowTopByKey.set(scopedKey, runningTop);
      if (!sessionRowTopById.has(sid)) {
        sessionRowTopById.set(sid, runningTop);
      }
      runningTop += rowHeight;
    }
    orderParts.push(`${section.id}:${sectionKeys.join(',')}`);
  }

  return {
    rows,
    totalHeight: runningTop + SIDEBAR_LIST_PADDING_BOTTOM_PX,
    totalVisibleRows,
    geometrySignature: geomParts.join('|'),
    orderSignature: orderParts.join('|'),
    virtualCards,
    sessionRowIndexByKey,
    sessionRowIndexById,
    sessionRowTopByKey,
    sessionRowTopById,
  };
}

/**
 * 构造排除 `latencyMs` / `lastPingUnixMs` 心跳噪声的设备与引擎目录稳定签名（`BUG 0189` R2/R7）。
 */
function selectSidebarConnectionMetaSig(s: ConnectionStoreState): string {
  const parts: string[] = [];
  for (const dev of s.devices) {
    const hSig = (dev.harnesses ?? [])
      .map((h) => `${h.id || ''}:${h.kind || ''}:${h.iconKey || ''}:${h.displayName || ''}`)
      .join(',');
    parts.push(
      `${dev.deviceId}\0${dev.alias || ''}\0${dev.hostname || ''}\0${dev.isLocal ? '1' : '0'}\0${dev.status}\0${dev.reconnecting ? '1' : '0'}\0${dev.colorToken || ''}\0${hSig}`,
    );
  }
  const connHSig = (s.connection.harnesses ?? [])
    .map((h) => `${h.id || ''}:${h.kind || ''}:${h.iconKey || ''}:${h.displayName || ''}`)
    .join(',');
  return `${parts.join('\n')}|${connHSig}`;
}

/**
 * 构造后台浏览器受控态紧凑签名（常态为空串，彻底隔离地址栏输入、进度与截图引发的侧栏重渲，`BUG 0189` R7）。
 */
function selectBackgroundBrowserControlSig(s: BrowserStoreState): string {
  const seen = new Set<string>();
  const entries: string[] = [];
  const collect = (sid: string) => {
    if (!sid || sid === '__default__' || seen.has(sid)) return;
    seen.add(sid);
    const state = resolveSessionBackgroundBrowserControlState(s, sid);
    if (state) {
      entries.push(`${sid}=${state}`);
    }
  };
  for (const sid of Object.keys(s.bySession)) collect(sid);
  for (const sid of Object.keys(s.remoteControlBySession)) collect(sid);
  return entries.join('|');
}

function parseBackgroundBrowserControlSig(
  sig: string,
): ReadonlyMap<string, SidebarBackgroundBrowserControlState> {
  const map = new Map<string, SidebarBackgroundBrowserControlState>();
  if (!sig) return map;
  for (const entry of sig.split('|')) {
    const eq = entry.indexOf('=');
    if (eq <= 0) continue;
    const sid = entry.slice(0, eq);
    const value = entry.slice(eq + 1) as SidebarBackgroundBrowserControlState;
    map.set(sid, value);
  }
  return map;
}

function resolveSessionAgentDisplay(
  session: SessionSummary__Output,
  harnesses: readonly HarnessInfo__Output[],
): {
  readonly agentProviderId: string | undefined;
  readonly agentIconKey: string | undefined;
  readonly agentLabel: string;
} {
  const sessionProviderId = (session.providerId || '').trim();
  const matchedHarness =
    (sessionProviderId
      ? harnesses.find((h) => (h.id || '').trim().toLowerCase() === sessionProviderId.toLowerCase()) ??
        null
      : null) ??
    (session.harnessKind &&
    session.harnessKind !== 'HARNESS_KIND_ACP' &&
    session.harnessKind !== 'HARNESS_KIND_UNSPECIFIED'
      ? harnesses.find((h) => h.kind === session.harnessKind) ?? null
      : null);
  return {
    agentProviderId: sessionProviderId || matchedHarness?.id,
    agentIconKey: matchedHarness?.iconKey,
    agentLabel: formatAgentDisplayLabel(session.harnessKind, harnesses, sessionProviderId),
  };
}

function resolveNodeIdFromRowEvent(event: React.MouseEvent): string | undefined {
  const target = event.currentTarget;
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return undefined;
  const row = target.closest<HTMLElement>('[data-slot="sidebar-session-row"]');
  return row?.dataset.nodeId || target.dataset.nodeId || undefined;
}

export interface ProjectTreeProps {
  /** 选中某个历史对话或上下文菜单完成导航跳转后的回调（常用于收起移动端抽屉或 Hover Peek）。 */
  onSelectSession?: (sessionId: string) => void;
  /** 兼容保留的新建会话回调。 */
  onNewSessionInProject?: (workspaceRoot: string) => void;
  /** 右键菜单、弹窗或行内标题重命名打开/关闭时通知父级（用于锁定 Hover Peek 防误收回）。 */
  onOverlayLockChange?: (locked: boolean) => void;
  /**
   * 选中会话后延迟触发 `onSelectSession` 的毫秒数（供悬停预览抽屉避免双击重命名时首击过早收起）。
   * 路由与会话切换仍在首击同步触发，零切换延迟。
   *
   * @defaultValue 0
   */
  deferSelectNotifyMs?: number;
  /** 可选附加根容器类名。 */
  className?: string;
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 侧边栏五级优先级恒高书脊视图（`已置顶` / `需处理` / `进行中` / `已完成待查看` / `今天·近 7 天·更早`）。
 *
 * @remarks
 * 严格遵循 `design/0007`、`design/0026`、`design/0027` 与 `spec/0007` / `spec/0008`：
 * - **54px 四角恒高**：无论是否关联项目，单条会话卡片统一锁定 `h-[54px]`，零高度抖动；
 * - **左侧语义书脊色**：琥珀（待审批）、竹青脉搏（进行中）、朱红（已失败）、青金石藏蓝（已完成待查看），行内不重复冗余状态文字；
 * - **第一行前置 Agent 品牌标**：使用 {@link HarnessBrandIcon} 在对话标题最前方标识会话所属 Agent，行内不再展示模型名称（模型详情保留于 {@link SessionDetailHoverCard}）；
 * - **右下角纯净自选图标 Tag**：右下角仅呈现用户自选 Lucide 图标 + 标签名（超出以 `+N` 折叠），严禁在 Sidebar 行内直显 AI 标识（AI 来源退至 {@link SessionDetailHoverCard} 与编辑弹窗）；
 * - **重启零漂移**：自动同步合并后端 `lastReadSeq` 与本地持久化 `sessionReadSeq`。
 */
export const ProjectTree: React.FC<ProjectTreeProps> = ({
  onSelectSession,
  onOverlayLockChange,
  deferSelectNotifyMs = 0,
  className,
}) => {
  const { t, locale } = useAppTranslation('nav');
  const navigate = useNavigate();

  const { archive } = useArchiveActions();
  const archiveSupported = useArchiveStore((s) => s.supported);
  const archiveByNode = useArchiveStore((s) => s.byNode);
  const archivingSessionIds = useArchiveStore((s) => s.archivingSessionIds);
  const topLevelSessions = useSessionStore((s) => s.sessions);
  const sessionsByNode = useSessionStore((s) => s.sessionsByNode);
  const storeNodeIdBySessionId = useSessionStore((s) => s.nodeIdBySessionId);
  const activeSessionKey = useSessionStore((s) => s.activeSessionKey);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  // BUG 0167：严禁直接订阅高频变更的整个 activeTurn / committedTurns 对象，
  // 改由精准低频布尔选择器派生，使 AI 流式输出期间 ProjectTree 渲染次数严格为 0（仅状态边沿触发 1 次）。
  // 同时继续严格按 sessionId + !loadingSnapshot 隔离活跃视图，防止切会话窗口期错扣状态（bugs/0093）。
  const syncedActiveTurnRunning = useSessionStore((s) => {
    if (!s.activeSessionId || s.loadingSnapshot || s.view.session?.sessionId !== s.activeSessionId) {
      return false;
    }
    return s.activeTurn?.status === 'running';
  });
  const activePendingDecisionState = useSessionStore((s): boolean | null => {
    if (!s.activeSessionId || s.loadingSnapshot || s.view.session?.sessionId !== s.activeSessionId) {
      return null;
    }
    const dismissedRaw = s.optimisticallyDismissedQuestionToolIdsBySession[s.activeSessionId];
    const submittedIds = s.submittedQuestionToolIdsBySession[s.activeSessionId];
    return hasPendingTimelineDecision(
      s.view.committedTurns,
      s.activeTurn,
      s.view.pendingApprovals,
      s.view.runtimeState,
      {
        ...(submittedIds && submittedIds.length > 0 ? { submittedQuestionIds: submittedIds } : {}),
        ...(dismissedRaw && dismissedRaw.length > 0
          ? { dismissedQuestionToolIds: new Set(dismissedRaw) }
          : {}),
      },
    );
  });
  const syncedActivePendingApprovals = useSessionStore((s) =>
    s.activeSessionId && !s.loadingSnapshot && s.view.session?.sessionId === s.activeSessionId
      ? s.view.pendingApprovals
      : EMPTY_PENDING_APPROVALS,
  );
  const pendingApprovalBySession = useSessionStore((s) => s.pendingApprovalBySession);
  const storePendingDecisionBySession = useSessionStore((s) => s.pendingDecisionBySession);
  const subSessionsByParentId = useSessionStore((s) => s.subSessionsByParentId);

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const connectionMetaSig = useConnectionStore(selectSidebarConnectionMetaSig);
  const { devices, devicesById, harnesses } = React.useMemo(() => {
    const conn = useConnectionStore.getState();
    return {
      devices: conn.devices,
      devicesById: conn.devicesById,
      harnesses: conn.connection.harnesses,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 仅在排除 latencyMs 噪声的设备/引擎签名变更时刷新快照
  }, [connectionMetaSig]);
  const registeredRepos = useProjectStore((s) => s.registeredRepos);
  const projectsById = useProjectStore((s) => s.projectsById);
  const projectByNode = useProjectStore((s) => s.byNode);
  const selectedFilterRepoId = useProjectStore((s) => s.selectedFilterRepoId);
  const setSelectedFilterRepoId = useProjectStore((s) => s.setSelectedFilterRepoId);

  const localDeviceFallbackTitle = t('sidebar.deviceSwitcher.singleLocalTitle');

  // 聚合当前 viewScope 可见的会话清单（保留每条记录真实归属节点，杜绝多设备同 sessionId 覆盖丢失，P0-04）
  const { sessions, sessionEntries, effectiveNodeIdBySessionId } = React.useMemo(() => {
    const bucketKeys = Object.keys(sessionsByNode);
    if (bucketKeys.length === 0) {
      const map: Record<string, string> = { ...storeNodeIdBySessionId };
      const entries: Array<{ readonly nodeId?: string; readonly session: SessionSummary__Output }> =
        [];
      for (const s of topLevelSessions) {
        const nid = map[s.sessionId] || activeNodeId || undefined;
        if (nid && !map[s.sessionId]) {
          map[s.sessionId] = nid;
        }
        entries.push({ ...(nid ? { nodeId: nid } : {}), session: s });
      }
      return {
        sessions: topLevelSessions,
        sessionEntries: entries,
        effectiveNodeIdBySessionId: map,
      };
    }
    const cleanScope = (viewScope || 'all').trim() || 'all';
    const list: SessionSummary__Output[] = [];
    const entries: Array<{ readonly nodeId: string; readonly session: SessionSummary__Output }> = [];
    const map: Record<string, string> = { ...storeNodeIdBySessionId };
    if (cleanScope !== 'all') {
      for (const s of sessionsByNode[cleanScope] ?? []) {
        list.push(s);
        entries.push({ nodeId: cleanScope, session: s });
        map[s.sessionId] = cleanScope;
      }
      return { sessions: list, sessionEntries: entries, effectiveNodeIdBySessionId: map };
    }
    for (const [nid, bucket] of Object.entries(sessionsByNode)) {
      for (const s of bucket) {
        list.push(s);
        entries.push({ nodeId: nid, session: s });
        if (!map[s.sessionId]) {
          map[s.sessionId] = nid;
        }
      }
    }
    return { sessions: list, sessionEntries: entries, effectiveNodeIdBySessionId: map };
  }, [activeNodeId, sessionsByNode, storeNodeIdBySessionId, topLevelSessions, viewScope]);

  // 按节点隔离虚拟项目缓存（多设备同 projectId 互不覆盖），同时保留扁平回退表兼容单设备路径
  const { mergedProjectsById, projectsByNodeMap } = React.useMemo(() => {
    const byNodeMap: Record<string, Readonly<Record<string, ProjectSummary__Output>>> = {};
    const merged: Record<string, ProjectSummary__Output> = {};
    for (const [nid, bucket] of Object.entries(projectByNode)) {
      byNodeMap[nid] = bucket.projectsById;
      Object.assign(merged, bucket.projectsById);
    }
    Object.assign(merged, projectsById);
    return {
      mergedProjectsById: Object.keys(projectByNode).length === 0 ? projectsById : merged,
      projectsByNodeMap: byNodeMap,
    };
  }, [projectByNode, projectsById]);

  const deviceAliasByNodeId = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const dev of devices) {
      map[dev.deviceId] = resolveDeviceDisplayName(dev, localDeviceFallbackTitle);
    }
    return map;
  }, [devices, localDeviceFallbackTitle]);

  const activeOrVisibleDeviceCount = React.useMemo(() => {
    const ids = new Set<string>();
    for (const dev of devices) {
      if (isDeviceLive(dev) || (sessionsByNode[dev.deviceId]?.length ?? 0) > 0) {
        ids.add(dev.deviceId);
      }
    }
    for (const [nid, list] of Object.entries(sessionsByNode)) {
      if (list.length > 0) ids.add(nid);
    }
    return ids.size;
  }, [devices, sessionsByNode]);

  const showDeviceBadge = viewScope === 'all' && activeOrVisibleDeviceCount > 1;

  const isSessionArchiving = React.useCallback(
    (sid: string, nid?: string): boolean => {
      if (nid && archiveByNode[nid]) {
        return Boolean(archiveByNode[nid].archivingSessionIds?.[sid]);
      }
      return Boolean(archivingSessionIds[sid]);
    },
    [archiveByNode, archivingSessionIds],
  );

  const sidebarQuery = useUiStore((s) => s.sidebarQuery);
  const sidebarKindFilter = useUiStore((s) => s.sidebarKindFilter);
  const setSidebarKindFilter = useUiStore((s) => s.setSidebarKindFilter);
  const pinnedSessionIds = useUiStore((s) => s.pinnedSessionIds);
  const localSessionAliases = useUiStore((s) => s.localSessionAliases);
  const sessionReadSeq = useUiStore((s) => s.sessionReadSeq);
  const editSessionModalId = useUiStore((s) => s.editSessionModalId);
  const togglePinSession = useUiStore((s) => s.togglePinSession);
  const markSessionRead = useUiStore((s) => s.markSessionRead);
  const markSessionsReadBatch = useUiStore((s) => s.markSessionsReadBatch);
  const mergeRemoteReadSeqs = useUiStore((s) => s.mergeRemoteReadSeqs);
  const pushToast = useUiStore((s) => s.pushToast);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const isSidebarDragging = useUiStore((s) => s.sidebarDragging);
  const bgBrowserControlSig = useBrowserStore(selectBackgroundBrowserControlSig);
  const bgBrowserControlBySession = React.useMemo(
    () => parseBackgroundBrowserControlSig(bgBrowserControlSig),
    [bgBrowserControlSig],
  );

  // 低频分钟级时钟（仅窗口可见且有会话时对齐整分钟刷新，驱动「刚刚」递进与跨午夜分桶刷新，P2-07）
  const [clockMinute, setClockMinute] = React.useState(() => Math.floor(Date.now() / 60_000));
  const hasVisibleSessions = sessions.length > 0;
  React.useEffect(() => {
    if (!isWindowVisible || !hasVisibleSessions || typeof window === 'undefined') return;
    let intervalId: number | null = null;
    const tick = () => setClockMinute(Math.floor(Date.now() / 60_000));
    const now = Date.now();
    const msUntilNextMinute = Math.max(1_000, 60_000 - (now % 60_000));
    const alignTimer = window.setTimeout(() => {
      tick();
      intervalId = window.setInterval(tick, 60_000);
    }, msUntilNextMinute);
    return () => {
      window.clearTimeout(alignTimer);
      if (intervalId !== null) window.clearInterval(intervalId);
    };
  }, [hasVisibleSessions, isWindowVisible]);

  // 合并服务端持久化的 lastReadSeq，保障跨设备/重启后已读位点零回跳
  React.useEffect(() => {
    if (!sessionEntries.length) return;
    const entries: Array<{ sessionId: string; seq: number; nodeId?: string }> = [];
    for (const { session, nodeId } of sessionEntries) {
      const remoteSeq = parseLastReadSeq(session);
      if (remoteSeq > 0) {
        const nid = nodeId || effectiveNodeIdBySessionId[session.sessionId];
        entries.push({ sessionId: session.sessionId, seq: remoteSeq, ...(nid ? { nodeId: nid } : {}) });
      }
    }
    if (entries.length > 0) {
      mergeRemoteReadSeqs(entries);
    }
  }, [effectiveNodeIdBySessionId, mergeRemoteReadSeqs, sessionEntries]);

  // 当前一直处于打开状态的活跃对话默认已读：仅在非流式运行态随摘要最新序号推进刷新已读位点，
  // 彻底阻断流式中间帧高频写盘与 gRPC 风暴，回合落定后单次收口（BUG 0189 R6）。
  React.useEffect(() => {
    if (!activeSessionId || !sessionEntries.length || syncedActiveTurnRunning) return;
    const activeEntry =
      (activeSessionKey?.nodeId
        ? sessionEntries.find(
            (entry) =>
              entry.session.sessionId === activeSessionId &&
              entry.nodeId === activeSessionKey.nodeId,
          )
        : undefined) ?? sessionEntries.find((entry) => entry.session.sessionId === activeSessionId);
    if (!activeEntry) return;
    const latestSeq = parseLatestSeq(activeEntry.session);
    const activeNid =
      activeSessionKey?.nodeId || activeEntry.nodeId || effectiveNodeIdBySessionId[activeSessionId] || undefined;
    if (latestSeq > getSessionReadSeq(sessionReadSeq, activeNid, activeSessionId)) {
      markSessionRead(activeSessionId, latestSeq, activeNid);
    }
  }, [
    activeSessionId,
    activeSessionKey?.nodeId,
    effectiveNodeIdBySessionId,
    markSessionRead,
    sessionEntries,
    sessionReadSeq,
    syncedActiveTurnRunning,
  ]);

  const selectedFilterRepo = React.useMemo(
    () =>
      selectedFilterRepoId
        ? registeredRepos.find((r) => r.repoId === selectedFilterRepoId) ?? null
        : null,
    [registeredRepos, selectedFilterRepoId],
  );

  const pendingDecisionBySession = React.useMemo<Readonly<Record<string, number>>>(() => {
    const hasStoreEntries = Object.keys(storePendingDecisionBySession).length > 0;
    if (!hasStoreEntries && (!activeSessionId || activePendingDecisionState !== true)) {
      return EMPTY_PENDING_DECISIONS;
    }
    if (!activeSessionId || activePendingDecisionState === null) {
      return storePendingDecisionBySession;
    }
    const storeActiveWaiting = (storePendingDecisionBySession[activeSessionId] ?? 0) > 0;
    if (storeActiveWaiting === activePendingDecisionState) {
      return storePendingDecisionBySession;
    }
    const merged: Record<string, number> = { ...storePendingDecisionBySession };
    if (activePendingDecisionState) {
      merged[activeSessionId] = 1;
    } else {
      delete merged[activeSessionId];
    }
    return merged;
  }, [activePendingDecisionState, activeSessionId, storePendingDecisionBySession]);

  const sections = React.useMemo(
    () =>
      buildSidebarStatusSections({
        sessions,
        sessionEntries,
        activeSessionId,
        activeSessionKey,
        isActiveTurnRunning: syncedActiveTurnRunning,
        pendingApprovalBySession,
        pendingDecisionBySession,
        sessionReadSeq,
        pinnedSessionIds,
        localSessionAliases,
        projectsById: mergedProjectsById,
        projectsByNode: projectsByNodeMap,
        query: sidebarQuery,
        kindFilter: sidebarKindFilter,
        filterRepo: selectedFilterRepo,
        subSessionsByParentId,
        activeSessionPendingApprovals: syncedActivePendingApprovals,
        nodeIdBySessionId: effectiveNodeIdBySessionId,
        deviceAliasByNodeId,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- locale 与 clockMinute 变化时重新派生多语言分组标题与相对时间
    [
      activeSessionId,
      activeSessionKey,
      clockMinute,
      deviceAliasByNodeId,
      effectiveNodeIdBySessionId,
      locale,
      localSessionAliases,
      mergedProjectsById,
      pendingApprovalBySession,
      pendingDecisionBySession,
      pinnedSessionIds,
      projectsByNodeMap,
      selectedFilterRepo,
      sessionEntries,
      sessionReadSeq,
      sessions,
      sidebarKindFilter,
      sidebarQuery,
      subSessionsByParentId,
      syncedActivePendingApprovals,
      syncedActiveTurnRunning,
    ],
  );

  // 汇总各状态分组计数供对应组头状态颜色说明 HoverCard 展示（仅统计非置顶状态分组，保持与组头数字一致）
  const statusCounts = React.useMemo(() => {
    let approval = 0;
    let running = 0;
    let failed = 0;
    let unread = 0;
    for (const sec of sections) {
      if (sec.id !== 'attention' && sec.id !== 'running' && sec.id !== 'completed_unread') {
        continue;
      }
      for (const item of sec.items) {
        if (item.indicator === 'approval_needed') approval += 1;
        else if (item.indicator === 'running') running += 1;
        else if (item.indicator === 'failed') failed += 1;
        else if (item.indicator === 'unread') unread += 1;
      }
    }
    return { approval, running, failed, unread };
  }, [sections]);

  const [collapsedGroups, setCollapsedGroups] = React.useState<
    Partial<Record<SidebarStatusGroup, boolean>>
  >({});
  const toggleGroupCollapsed = React.useCallback((groupId: SidebarStatusGroup) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  }, []);

  const hasQuery = sidebarQuery.trim().length > 0;

  const [contextMenuAnchor, setContextMenuAnchor] =
    React.useState<SessionContextMenuAnchor | null>(null);
  const [menuOverlayLocked, setMenuOverlayLocked] = React.useState(false);
  const [editingSession, setEditingSession] = React.useState<{
    readonly sessionId: string;
    readonly scopedKey: string;
    readonly initialTitle: string;
  } | null>(null);
  const [savingRenameSessionId, setSavingRenameSessionId] = React.useState<string | null>(null);
  const selectNotifyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearSelectNotifyTimer = React.useCallback(() => {
    if (selectNotifyTimerRef.current !== null) {
      clearTimeout(selectNotifyTimerRef.current);
      selectNotifyTimerRef.current = null;
    }
  }, []);

  React.useEffect(() => {
    onOverlayLockChange?.(
      menuOverlayLocked || Boolean(editSessionModalId) || Boolean(editingSession),
    );
  }, [editSessionModalId, editingSession, menuOverlayLocked, onOverlayLockChange]);

  React.useEffect(() => {
    return () => {
      clearSelectNotifyTimer();
      onOverlayLockChange?.(false);
    };
  }, [clearSelectNotifyTimer, onOverlayLockChange]);

  React.useEffect(() => {
    if (!editingSession) return;
    const target = sessions.find((item) => item.sessionId === editingSession.sessionId);
    if (
      Boolean(editSessionModalId) ||
      Boolean(contextMenuAnchor) ||
      !canRenameSessionTitle(target, archivingSessionIds)
    ) {
      setEditingSession(null);
      setSavingRenameSessionId((prev) => (prev === editingSession.sessionId ? null : prev));
    }
  }, [archivingSessionIds, contextMenuAnchor, editSessionModalId, editingSession, sessions]);

  const effectiveNodeIdBySessionIdRef = React.useRef(effectiveNodeIdBySessionId);
  effectiveNodeIdBySessionIdRef.current = effectiveNodeIdBySessionId;
  const onSelectSessionRef = React.useRef(onSelectSession);
  onSelectSessionRef.current = onSelectSession;
  const deferSelectNotifyMsRef = React.useRef(deferSelectNotifyMs);
  deferSelectNotifyMsRef.current = deferSelectNotifyMs;

  const handleSelectSession = React.useCallback(
    (session: SessionSummary__Output, explicitNodeId?: string) => {
      const targetNodeId =
        explicitNodeId ||
        effectiveNodeIdBySessionIdRef.current[session.sessionId] ||
        useSessionStore.getState().getSessionNodeId(session.sessionId) ||
        useConnectionStore.getState().activeNodeId;
      const archState = useArchiveStore.getState();
      if (
        archState.archivingSessionIds[session.sessionId] ||
        (targetNodeId && archState.byNode[targetNodeId]?.archivingSessionIds?.[session.sessionId])
      ) {
        return;
      }
      const latestSeq = parseLatestSeq(session);
      if (latestSeq > 0) {
        markSessionRead(session.sessionId, latestSeq, targetNodeId || undefined);
      }
      clearSelectNotifyTimer();
      const notifySelect = onSelectSessionRef.current;
      const deferMs = deferSelectNotifyMsRef.current;
      if (notifySelect) {
        if (deferMs > 0) {
          selectNotifyTimerRef.current = setTimeout(() => {
            selectNotifyTimerRef.current = null;
            onSelectSessionRef.current?.(session.sessionId);
          }, deferMs);
        } else {
          notifySelect(session.sessionId);
        }
      }
      // 严守视角正交不变量：点击会话行直达其真实归属 `/nodes/$nodeId/sessions/$sessionId`，绝不篡改 viewScope。
      React.startTransition(() => {
        const sessionStore = useSessionStore.getState();
        if (sessionStore.activeSessionId === session.sessionId && sessionStore.activeSubagentId) {
          sessionStore.focusExternalSubagent(null);
        }
        if (targetNodeId) {
          void navigate({
            to: '/nodes/$nodeId/sessions/$sessionId',
            params: { nodeId: targetNodeId, sessionId: session.sessionId },
          });
        } else {
          void sessionStore.selectSession(session.sessionId);
        }
      });
    },
    [clearSelectNotifyTimer, markSessionRead, navigate],
  );

  const handleQuickPinToggle = React.useCallback(
    (event: React.MouseEvent, sessionId: string) => {
      event.stopPropagation();
      const targetNodeId =
        resolveNodeIdFromRowEvent(event) ||
        effectiveNodeIdBySessionIdRef.current[sessionId] ||
        useSessionStore.getState().getSessionNodeId(sessionId) ||
        undefined;
      const wasPinned = isSessionPinned(
        useUiStore.getState().pinnedSessionIds,
        targetNodeId,
        sessionId,
      );
      const nextPinned = !wasPinned;
      togglePinSession(sessionId, targetNodeId);
      // BUG 0115：侧栏快捷置顶同步持久化至目标节点 Daemon，非兼容错误回滚。
      void useSessionStore
        .getState()
        .updateSessionMetadata(
          {
            sessionId,
            pinned: nextPinned,
          },
          targetNodeId,
        )
        .catch((err) => {
          const msg = err instanceof Error ? err.message : String(err ?? '');
          if (/\bUNIMPLEMENTED\b|HTTP\s*(404|501)/i.test(msg)) return;
          togglePinSession(sessionId, targetNodeId);
          pushToast(t('sidebar.projectTree.toastPinSyncFailed'), 'error');
        });
      pushToast(
        wasPinned
          ? t('sidebar.projectTree.toastUnpinned')
          : t('sidebar.projectTree.toastPinned'),
      );
    },
    [pushToast, t, togglePinSession],
  );

  const handleQuickMarkRead = React.useCallback(
    (event: React.MouseEvent, session: SessionSummary__Output) => {
      event.stopPropagation();
      const targetNodeId =
        resolveNodeIdFromRowEvent(event) ||
        effectiveNodeIdBySessionIdRef.current[session.sessionId] ||
        useSessionStore.getState().getSessionNodeId(session.sessionId) ||
        undefined;
      const targetSeq = Math.max(parseLatestSeq(session), 1);
      markSessionRead(session.sessionId, targetSeq, targetNodeId);
      void useSessionStore
        .getState()
        .updateSessionMetadata(
          {
            sessionId: session.sessionId,
            lastReadSeq: targetSeq,
          },
          targetNodeId,
        )
        .catch(() => {});
      pushToast(t('sidebar.projectTree.toastMarkedRead'));
    },
    [markSessionRead, pushToast, t],
  );

  const handleMarkAllUnreadRead = React.useCallback(
    (event: React.MouseEvent, items: readonly SidebarStatusSessionItem[]) => {
      event.stopPropagation();
      const batch = items
        .map((it) => ({
          sessionId: it.session.sessionId,
          seq: Math.max(parseLatestSeq(it.session), 1),
          nodeId:
            it.nodeId ||
            effectiveNodeIdBySessionIdRef.current[it.session.sessionId] ||
            undefined,
        }))
        .filter((it) => it.sessionId);
      if (batch.length > 0) {
        markSessionsReadBatch(batch);
        const updateMeta = useSessionStore.getState().updateSessionMetadata;
        for (const item of batch) {
          void updateMeta(
            {
              sessionId: item.sessionId,
              lastReadSeq: item.seq,
            },
            item.nodeId,
          ).catch(() => {});
        }
        pushToast(t('sidebar.projectTree.toastMarkedAllRead'));
      }
    },
    [markSessionsReadBatch, pushToast, t],
  );

  const handleOpenContextMenuFromButton = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>, session: SessionSummary__Output) => {
      event.stopPropagation();
      const rect = event.currentTarget.getBoundingClientRect();
      const nid =
        resolveNodeIdFromRowEvent(event) ||
        effectiveNodeIdBySessionIdRef.current[session.sessionId];
      setContextMenuAnchor({ session, nodeId: nid, x: rect.right + 4, y: rect.top });
    },
    [],
  );

  const handleRowContextMenu = React.useCallback(
    (event: React.MouseEvent, session: SessionSummary__Output) => {
      event.preventDefault();
      event.stopPropagation();
      const nid =
        resolveNodeIdFromRowEvent(event) ||
        effectiveNodeIdBySessionIdRef.current[session.sessionId];
      setContextMenuAnchor({ session, nodeId: nid, x: event.clientX, y: event.clientY });
    },
    [],
  );

  const hoverCardDisabled =
    Boolean(contextMenuAnchor) || Boolean(editSessionModalId) || Boolean(editingSession);
  // BUG 0167：与 RSide 文件树/Git 列表对齐，消除非合成层重排与 activeTurn 高频重渲染后恢复当帧即时启动（零帧延迟跟手）。
  const hoverPlate = useHoverPlate();
  const listRef = React.useRef<HTMLDivElement>(null);
  const savingRenameSessionIdRef = React.useRef(savingRenameSessionId);
  savingRenameSessionIdRef.current = savingRenameSessionId;

  // 委托式键盘聚焦标记（替代挂在每条 .session-row 上的 :has(:focus-visible)，零高频样式失效开销），
  // 并同步记录聚焦会话 ID 供虚拟器 rangeExtractor 保活，防止滚轮滚动卸载焦点元素。
  const kbFocusedRowRef = React.useRef<HTMLElement | null>(null);
  const kbFocusedSessionKeyRef = React.useRef<string | null>(null);
  const clearKbFocusedRow = React.useCallback(() => {
    if (kbFocusedRowRef.current) {
      delete kbFocusedRowRef.current.dataset.kbFocus;
      kbFocusedRowRef.current = null;
    }
    kbFocusedSessionKeyRef.current = null;
  }, []);

  React.useEffect(() => clearKbFocusedRow, [clearKbFocusedRow]);

  const handleFocusCapture = React.useCallback(
    (event: React.FocusEvent<HTMLDivElement>) => {
      const target = event.target;
      const row =
        target instanceof HTMLElement ? target.closest<HTMLElement>('.session-row') : null;
      const isFocusVisible =
        target instanceof Element &&
        typeof target.matches === 'function' &&
        target.matches(':focus-visible');
      if (row && isFocusVisible) {
        if (kbFocusedRowRef.current && kbFocusedRowRef.current !== row) {
          delete kbFocusedRowRef.current.dataset.kbFocus;
        }
        row.dataset.kbFocus = 'true';
        kbFocusedRowRef.current = row;
        kbFocusedSessionKeyRef.current = row.dataset.sessionKey || row.dataset.sessionId || null;
      } else {
        clearKbFocusedRow();
      }
    },
    [clearKbFocusedRow],
  );

  const handleBlurCapture = React.useCallback(
    (event: React.FocusEvent<HTMLDivElement>) => {
      const next = event.relatedTarget;
      const nextRow =
        next instanceof HTMLElement ? next.closest<HTMLElement>('.session-row') : null;
      if (kbFocusedRowRef.current && kbFocusedRowRef.current !== nextRow) {
        delete kbFocusedRowRef.current.dataset.kbFocus;
        kbFocusedRowRef.current = null;
        kbFocusedSessionKeyRef.current = null;
      }
    },
    [],
  );

  const handleStartInlineRename = React.useCallback(
    (event: React.MouseEvent, session: SessionSummary__Output) => {
      const currentArchiving = useArchiveStore.getState().archivingSessionIds;
      if (!canRenameSessionTitle(session, currentArchiving)) return;
      if (savingRenameSessionIdRef.current === session.sessionId) return;
      event.preventDefault();
      event.stopPropagation();
      clearSelectNotifyTimer();
      setContextMenuAnchor(null);
      hoverPlate.hide();
      const hasHtmlEl =
        typeof HTMLElement !== 'undefined' && event.currentTarget instanceof HTMLElement;
      const rowEl = hasHtmlEl
        ? (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-slot="sidebar-session-row"]')
        : null;
      const btnNodeId = hasHtmlEl ? (event.currentTarget as HTMLElement).dataset.nodeId : undefined;
      const nid = btnNodeId || effectiveNodeIdBySessionIdRef.current[session.sessionId];
      const scopedKey =
        rowEl?.dataset.sessionKey ||
        (nid ? makeScopedSessionKey(nid, session.sessionId) : session.sessionId);
      const aliases = useUiStore.getState().localSessionAliases;
      const initialTitle =
        getLocalSessionAlias(aliases, nid, session.sessionId) ||
        resolveEditableSessionTitle(session, aliases);
      setEditingSession({
        sessionId: session.sessionId,
        scopedKey,
        initialTitle,
      });
    },
    [clearSelectNotifyTimer, hoverPlate.hide],
  );

  const handleCancelInlineRename = React.useCallback(() => {
    setEditingSession(null);
    setSavingRenameSessionId(null);
  }, []);

  const handleCommitInlineRename = React.useCallback(
    async (sessionId: string, initialTitle: string, nextTitle: string) => {
      setSavingRenameSessionId(sessionId);
      try {
        await renameSessionTitle({
          sessionId,
          nextTitle,
          currentTitle: initialTitle,
        });
      } finally {
        setSavingRenameSessionId((prev) => (prev === sessionId ? null : prev));
        setEditingSession((prev) => (prev?.sessionId === sessionId ? null : prev));
      }
    },
    [],
  );

  // 分离上下文切换重置键与分组折叠态（P2-05）：切节点/搜索/筛选才执行硬重置，分组折叠保持独立几何演进。
  const contextResetKey = React.useMemo(
    () =>
      JSON.stringify([
        viewScope,
        activeNodeId,
        selectedFilterRepoId,
        sidebarKindFilter,
        sidebarQuery,
      ]),
    [activeNodeId, selectedFilterRepoId, sidebarKindFilter, sidebarQuery, viewScope],
  );

  // 记录上一帧每条会话的状态指示器（按复合身份键隔离多设备），供跨分组迁移时续接左侧竖线平滑淡出。
  const prevIndicatorByKeyRef = React.useRef<Map<string, SidebarSessionIndicator>>(new Map());
  React.useEffect(() => {
    const nextMap = new Map<string, SidebarSessionIndicator>();
    for (const sec of sections) {
      for (const item of sec.items) {
        const key =
          item.scopedKey ||
          (item.nodeId
            ? makeScopedSessionKey(item.nodeId, item.session.sessionId)
            : item.session.sessionId);
        nextMap.set(key, item.indicator);
      }
    }
    prevIndicatorByKeyRef.current = nextMap;
  }, [sections]);

  const flatLayout = React.useMemo(
    () =>
      flattenSidebarSectionsToVirtualRows(
        sections,
        collapsedGroups,
        effectiveNodeIdBySessionId,
      ),
    [collapsedGroups, effectiveNodeIdBySessionId, sections],
  );

  const activeSessionScopedKey = React.useMemo<string | null>(() => {
    if (!activeSessionId) return null;
    if (activeSessionKey?.nodeId) {
      return makeScopedSessionKey(activeSessionKey.nodeId, activeSessionKey.sessionId);
    }
    const inferredNodeId = effectiveNodeIdBySessionId[activeSessionId];
    return inferredNodeId ? makeScopedSessionKey(inferredNodeId, activeSessionId) : activeSessionId;
  }, [activeSessionId, activeSessionKey, effectiveNodeIdBySessionId]);

  const activeItemOffsetTop = React.useMemo<number | null>(() => {
    if (!activeSessionId) return null;
    if (activeSessionKey?.nodeId) {
      const scoped = flatLayout.sessionRowTopByKey.get(
        makeScopedSessionKey(activeSessionKey.nodeId, activeSessionKey.sessionId),
      );
      if (scoped !== undefined) return scoped;
      // 多设备分桶模式下严格匹配复合身份，避免误落至其他节点同 ID 会话（P0-04）。
      if (Object.keys(sessionsByNode).length > 1) {
        return null;
      }
    }
    const direct = flatLayout.sessionRowTopById.get(activeSessionId);
    return direct !== undefined ? direct : null;
  }, [activeSessionId, activeSessionKey, flatLayout, sessionsByNode]);

  const suppressActivePlate = Boolean(
    activeSessionId &&
      (isSessionArchiving(activeSessionId, activeSessionKey?.nodeId) ||
        (editingSession &&
          (editingSession.scopedKey === activeSessionScopedKey ||
            editingSession.sessionId === activeSessionId))),
  );

  // 预解析行级设备与智能体标量元数据（脱离滚动热路径，滚动期间 0 次 harnesses.find() / 设备解析，P1-02）。
  const rowMetaByKey = React.useMemo(() => {
    const map = new Map<string, PrecomputedSidebarRowMeta>();
    for (const row of flatLayout.rows) {
      if (row.kind !== 'session') continue;
      const sessionNodeId = row.nodeId;
      const ownerDevice = sessionNodeId ? devicesById[sessionNodeId] : undefined;
      const deviceAlias = ownerDevice
        ? resolveDeviceDisplayName(ownerDevice, localDeviceFallbackTitle)
        : sessionNodeId;
      const deviceOffline = Boolean(
        ownerDevice &&
          (ownerDevice.reconnecting ||
            ownerDevice.status === 'disconnected' ||
            ownerDevice.status === 'error'),
      );
      const deviceReconnecting = Boolean(ownerDevice?.reconnecting);
      const rowHarnesses = ownerDevice?.harnesses ?? harnesses;
      const agentDisplay = resolveSessionAgentDisplay(row.item.session, rowHarnesses);
      map.set(row.scopedKey, {
        nodeId: sessionNodeId,
        deviceAlias,
        deviceColorToken: ownerDevice?.colorToken,
        deviceOffline,
        deviceReconnecting,
        agentProviderId: agentDisplay.agentProviderId,
        agentIconKey: agentDisplay.agentIconKey,
        agentLabel: agentDisplay.agentLabel,
      });
    }
    return map;
  }, [devicesById, flatLayout.rows, harnesses, localDeviceFallbackTitle]);

  const earlierGroupArchiving = React.useMemo(() => {
    if (!archiveSupported) return false;
    const earlierSec = sections.find((sec) => sec.id === 'earlier');
    if (!earlierSec) return false;
    return earlierSec.items.some((item) =>
      isSessionArchiving(item.session.sessionId, item.nodeId),
    );
  }, [archiveSupported, isSessionArchiving, sections]);

  const handleArchiveEarlier = React.useCallback(
    (items: readonly SidebarStatusSessionItem[]) => {
      void archive(items.map((item) => item.session), true);
    },
    [archive],
  );

  const handleHoverRowOffset = React.useCallback(
    (top: number, target: HTMLElement) => {
      const width = hoverPlate.containerRef.current?.clientWidth ?? 0;
      if (width > 0) {
        hoverPlate.moveToRect(0, top, width, SIDEBAR_SESSION_ROW_HEIGHT_PX);
      } else {
        hoverPlate.moveTo(target);
      }
    },
    [hoverPlate],
  );

  React.useEffect(() => {
    hoverPlate.hide();
  }, [collapsedGroups, hoverPlate.hide, sections.length, selectedFilterRepoId, sidebarKindFilter, sidebarQuery]);

  return (
    <div
      ref={listRef}
      data-slot="project-tree"
      data-view-mode="status-three-tier-v2"
      onFocusCapture={handleFocusCapture}
      onBlurCapture={handleBlurCapture}
      className={cn(
        'min-h-0 flex-1 overflow-y-auto no-scrollbar px-2.5 py-2',
        className,
      )}
    >
      {sections.length === 0 ? (
        <div className="rounded-lg px-2.5 py-4 text-[12.5px] leading-relaxed text-muted-foreground/85">
          {hasQuery ? (
            <>{t('sidebar.projectTree.emptySearch', { query: sidebarQuery.trim() })}</>
          ) : selectedFilterRepo ? (
            <div className="space-y-1.5">
              <div>
                {t('sidebar.projectTree.emptyRepoFilter', {
                  name: selectedFilterRepo.displayName,
                })}
              </div>
              <button
                type="button"
                onClick={() => setSelectedFilterRepoId(null)}
                className="text-[12px] font-medium text-emphasis underline-offset-4 hover:underline cursor-pointer"
              >
                {t('sidebar.projectTree.viewAllSessions')}
              </button>
            </div>
          ) : sidebarKindFilter !== 'all' ? (
            <div className="space-y-1.5">
              <div>{t('sidebar.projectTree.emptyKindFilter')}</div>
              <button
                type="button"
                onClick={() => setSidebarKindFilter('all')}
                className="text-[12px] font-medium text-emphasis underline-offset-4 hover:underline cursor-pointer"
              >
                {t('sidebar.projectTree.showAllSessions')}
              </button>
            </div>
          ) : (
            <>{t('sidebar.projectTree.emptyDefault')}</>
          )}
        </div>
      ) : (
        <SidebarVirtualViewport
          listRef={listRef}
          hoverPlate={hoverPlate}
          flatLayout={flatLayout}
          sections={sections}
          collapsedGroups={collapsedGroups}
          contextResetKey={contextResetKey}
          resolvedMotionMode={resolvedMotionMode}
          isWindowVisible={isWindowVisible}
          isSidebarDragging={isSidebarDragging}
          activeSessionId={activeSessionId}
          activeSessionKey={activeSessionKey}
          activeSessionScopedKey={activeSessionScopedKey}
          activeItemOffsetTop={activeItemOffsetTop}
          suppressActivePlate={suppressActivePlate}
          editingSession={editingSession}
          savingRenameSessionId={savingRenameSessionId}
          kbFocusedSessionKeyRef={kbFocusedSessionKeyRef}
          prevIndicatorByKeyRef={prevIndicatorByKeyRef}
          rowMetaByKey={rowMetaByKey}
          bgBrowserControlBySession={bgBrowserControlBySession}
          showDeviceBadge={showDeviceBadge}
          hoverCardDisabled={hoverCardDisabled}
          archiveSupported={archiveSupported}
          earlierGroupArchiving={earlierGroupArchiving}
          statusCounts={statusCounts}
          isSessionArchiving={isSessionArchiving}
          toggleGroupCollapsed={toggleGroupCollapsed}
          onArchiveEarlier={handleArchiveEarlier}
          onMarkAllUnreadRead={handleMarkAllUnreadRead}
          onHoverRowOffset={handleHoverRowOffset}
          onSelectSession={handleSelectSession}
          onStartInlineRename={handleStartInlineRename}
          onCommitInlineRename={handleCommitInlineRename}
          onCancelInlineRename={handleCancelInlineRename}
          onRowContextMenu={handleRowContextMenu}
          onQuickMarkRead={handleQuickMarkRead}
          onQuickPinToggle={handleQuickPinToggle}
          onOpenContextMenuFromButton={handleOpenContextMenuFromButton}
          t={t}
        />
      )}

      {!hoverCardDisabled && sections.length > 0 ? (
        <SessionHoverLayer
          key={contextResetKey}
          listRef={listRef}
          sections={sections}
        />
      ) : null}
      <SessionContextMenu
        anchor={contextMenuAnchor}
        onClose={() => setContextMenuAnchor(null)}
        onOverlayLockChange={setMenuOverlayLocked}
      />
    </div>
  );
};
ProjectTree.displayName = 'ProjectTree';

// ==============================
// 私有隔离虚拟视窗组件（将滚动期 flushSync 重渲严格限制在可见窗口内，P1-01 / P1-02）
// ==============================

interface PrecomputedSidebarRowMeta {
  readonly nodeId?: string;
  readonly deviceAlias?: string;
  readonly deviceColorToken?: import('@shared/types/index').DeviceColorId;
  readonly deviceOffline: boolean;
  readonly deviceReconnecting: boolean;
  readonly agentProviderId?: string;
  readonly agentIconKey?: string;
  readonly agentLabel: string;
}

interface SidebarVirtualViewportProps {
  readonly listRef: React.RefObject<HTMLDivElement | null>;
  readonly hoverPlate: ReturnType<typeof useHoverPlate>;
  readonly flatLayout: FlattenedSidebarVirtualLayout;
  readonly sections: readonly SidebarStatusSection[];
  readonly collapsedGroups: Readonly<Partial<Record<SidebarStatusGroup, boolean>>>;
  readonly contextResetKey: string;
  readonly resolvedMotionMode: ReturnType<typeof useUiStore.getState>['resolvedMotionMode'];
  readonly isWindowVisible: boolean;
  readonly isSidebarDragging: boolean;
  readonly activeSessionId: string | null;
  readonly activeSessionKey: { readonly nodeId: string; readonly sessionId: string } | null;
  readonly activeSessionScopedKey: string | null;
  readonly activeItemOffsetTop: number | null;
  readonly suppressActivePlate: boolean;
  readonly editingSession: {
    readonly sessionId: string;
    readonly scopedKey: string;
    readonly initialTitle: string;
  } | null;
  readonly savingRenameSessionId: string | null;
  readonly kbFocusedSessionKeyRef: React.RefObject<string | null>;
  readonly prevIndicatorByKeyRef: React.RefObject<Map<string, SidebarSessionIndicator>>;
  readonly rowMetaByKey: ReadonlyMap<string, PrecomputedSidebarRowMeta>;
  readonly bgBrowserControlBySession: ReadonlyMap<string, SidebarBackgroundBrowserControlState>;
  readonly showDeviceBadge: boolean;
  readonly hoverCardDisabled: boolean;
  readonly archiveSupported: boolean;
  readonly earlierGroupArchiving: boolean;
  readonly statusCounts: {
    readonly approval: number;
    readonly running: number;
    readonly failed: number;
    readonly unread: number;
  };
  readonly isSessionArchiving: (sid: string, nid?: string) => boolean;
  readonly toggleGroupCollapsed: (groupId: SidebarStatusGroup) => void;
  readonly onArchiveEarlier: (items: readonly SidebarStatusSessionItem[]) => void;
  readonly onMarkAllUnreadRead: (
    event: React.MouseEvent,
    items: readonly SidebarStatusSessionItem[],
  ) => void;
  readonly onHoverRowOffset: (top: number, target: HTMLElement) => void;
  readonly onSelectSession: (session: SessionSummary__Output, nodeId?: string) => void;
  readonly onStartInlineRename: (event: React.MouseEvent, session: SessionSummary__Output) => void;
  readonly onCommitInlineRename: (
    sessionId: string,
    initialTitle: string,
    nextTitle: string,
  ) => Promise<void>;
  readonly onCancelInlineRename: () => void;
  readonly onRowContextMenu: (event: React.MouseEvent, session: SessionSummary__Output) => void;
  readonly onQuickMarkRead: (event: React.MouseEvent, session: SessionSummary__Output) => void;
  readonly onQuickPinToggle: (event: React.MouseEvent, sessionId: string) => void;
  readonly onOpenContextMenuFromButton: (
    event: React.MouseEvent<HTMLButtonElement>,
    session: SessionSummary__Output,
  ) => void;
  readonly t: (key: string, options?: Record<string, unknown>) => string;
}

const SidebarVirtualViewport = React.memo(function SidebarVirtualViewport({
  listRef,
  hoverPlate,
  flatLayout,
  sections,
  collapsedGroups,
  contextResetKey,
  resolvedMotionMode,
  isWindowVisible,
  isSidebarDragging,
  activeSessionId,
  activeSessionKey,
  activeSessionScopedKey,
  activeItemOffsetTop,
  suppressActivePlate,
  editingSession,
  savingRenameSessionId,
  kbFocusedSessionKeyRef,
  prevIndicatorByKeyRef,
  rowMetaByKey,
  bgBrowserControlBySession,
  showDeviceBadge,
  hoverCardDisabled,
  archiveSupported,
  earlierGroupArchiving,
  statusCounts,
  isSessionArchiving,
  toggleGroupCollapsed,
  onArchiveEarlier,
  onMarkAllUnreadRead,
  onHoverRowOffset,
  onSelectSession,
  onStartInlineRename,
  onCommitInlineRename,
  onCancelInlineRename,
  onRowContextMenu,
  onQuickMarkRead,
  onQuickPinToggle,
  onOpenContextMenuFromButton,
  t,
}: SidebarVirtualViewportProps) {
  const flatLayoutRef = React.useRef(flatLayout);
  flatLayoutRef.current = flatLayout;
  const editingKeyRef = React.useRef<string | null>(null);
  editingKeyRef.current = editingSession?.scopedKey ?? editingSession?.sessionId ?? null;
  const isScrollingRef = React.useRef(false);

  // 全部虚拟器回调严格保持引用稳定，阻断 @tanstack/virtual-core getMeasurementOptions 滚动期反复缓存失效（P1-01）。
  const getScrollElement = React.useCallback(() => listRef.current, [listRef]);
  const estimateSize = React.useCallback(
    (index: number) =>
      flatLayoutRef.current.rows[index]?.height ??
      SIDEBAR_SESSION_ROW_HEIGHT_PX + SIDEBAR_SESSION_ROW_GAP_PX,
    [],
  );
  const getItemKey = React.useCallback(
    (index: number) => flatLayoutRef.current.rows[index]?.key ?? index,
    [],
  );
  const rangeExtractor = React.useCallback(
    (range: Parameters<typeof defaultRangeExtractor>[0]) => {
      const base = defaultRangeExtractor(range);
      const layout = flatLayoutRef.current;
      const extraIndices: number[] = [];
      const editingKey = editingKeyRef.current;
      if (editingKey) {
        const idx =
          layout.sessionRowIndexByKey.get(editingKey) ??
          layout.sessionRowIndexById.get(editingKey);
        if (idx !== undefined) extraIndices.push(idx);
      }
      const kbKey = kbFocusedSessionKeyRef.current;
      if (kbKey) {
        const idx =
          layout.sessionRowIndexByKey.get(kbKey) ?? layout.sessionRowIndexById.get(kbKey);
        if (idx !== undefined) extraIndices.push(idx);
      }
      if (extraIndices.length === 0) return base;
      const merged = new Set(base);
      for (const idx of extraIndices) {
        if (idx >= 0 && idx < layout.rows.length) merged.add(idx);
      }
      return [...merged].sort((a, b) => a - b);
    },
    [kbFocusedSessionKeyRef],
  );

  const virtualizer = useVirtualizer({
    count: flatLayout.rows.length,
    getScrollElement,
    estimateSize,
    getItemKey,
    overscan: 8,
    paddingEnd: SIDEBAR_LIST_PADDING_BOTTOM_PX,
    initialRect: VIRTUAL_FALLBACK_RECT,
    observeElementRect: observeSidebarElementRect,
    rangeExtractor,
  });

  isScrollingRef.current = virtualizer.isScrolling;

  // 仅当各下标高度分布（geometrySignature）真实变化时才刷新估高表，同高卡片换序或纯滚动 0 次触发（P1-01）。
  const prevGeomSigRef = React.useRef<string | null>(null);
  useIsoLayoutEffect(() => {
    if (prevGeomSigRef.current === null) {
      prevGeomSigRef.current = flatLayout.geometrySignature;
      return;
    }
    if (prevGeomSigRef.current !== flatLayout.geometrySignature) {
      prevGeomSigRef.current = flatLayout.geometrySignature;
      virtualizer.measure();
    }
  }, [flatLayout.geometrySignature, virtualizer]);

  const choreography = useSidebarCardChoreography({
    containerRef: hoverPlate.containerRef,
    sections,
    collapsedGroups,
    resetKey: contextResetKey,
    resolvedMotionMode,
    isWindowVisible,
    disabled: isSidebarDragging,
    onWillAnimate: hoverPlate.hide,
    virtualCards: flatLayout.virtualCards,
    layoutOrderKey: flatLayout.orderSignature,
    scrollElementRef: listRef,
    isScrollingRef,
  });

  const activePlate = useSidebarActivePlate({
    containerRef: hoverPlate.containerRef,
    activeSessionId,
    activeSessionScopedKey,
    suppressPlate: suppressActivePlate,
    layoutSignature: flatLayout.orderSignature,
    resetKey: contextResetKey,
    resolvedMotionMode,
    isWindowVisible,
    isDragging: isSidebarDragging,
    lastLiftedIdsRef: choreography.lastLiftedIdsRef,
    activeItemOffsetTop,
    activeItemHeight: SIDEBAR_SESSION_ROW_HEIGHT_PX,
  });

  const virtualItems = virtualizer.getVirtualItems();

  return (
    <div
      ref={hoverPlate.containerRef}
      data-virtualized="true"
      data-large-list={flatLayout.totalVisibleRows > LARGE_SESSION_LIST_THRESHOLD ? 'true' : undefined}
      onMouseLeave={hoverPlate.hide}
      style={{ height: `${Math.max(virtualizer.getTotalSize(), flatLayout.totalHeight)}px` }}
      className="relative w-full"
    >
      <div
        ref={hoverPlate.plateRef}
        data-slot="sidebar-hover-plate"
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-0 z-0 rounded-lg bg-sidebar-accent/70 opacity-0 transition-[transform,opacity] duration-150 ease-out"
      />
      <div
        ref={activePlate.plateRef}
        data-slot="sidebar-active-plate"
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-0 z-[1] rounded-lg border border-border bg-card opacity-0 shadow-xs"
      />
      {virtualItems.map((virtualRow) => {
        const flatRow = flatLayout.rows[virtualRow.index];
        if (!flatRow) return null;

        if (flatRow.kind === 'header') {
          const { section, paddingTopPx, paddingBottomPx, hasApproval, hasFailed } = flatRow;
          const collapsible =
            section.id === 'attention' ||
            section.id === 'running' ||
            section.id === 'completed_unread' ||
            section.id === 'earlier';
          const isCollapsed = Boolean(collapsedGroups[section.id]);

          return (
            <div
              key={flatRow.key}
              data-index={virtualRow.index}
              aria-label={section.label}
              data-slot="sidebar-status-section"
              data-status-group={section.id}
              onMouseEnter={hoverPlate.hide}
              style={{
                transform: `translateY(${flatRow.top}px)`,
                paddingTop: paddingTopPx > 0 ? `${paddingTopPx}px` : undefined,
                paddingBottom: paddingBottomPx > 0 ? `${paddingBottomPx}px` : undefined,
              }}
              className="absolute top-0 left-0 right-0 z-[2]"
            >
              <div
                data-slot="sidebar-section-header"
                className="flex h-[22px] items-center justify-between px-2 text-[11px] font-medium text-muted-foreground select-none"
              >
                {collapsible ? (
                  <button
                    type="button"
                    onClick={() => toggleGroupCollapsed(section.id)}
                    className="inline-flex items-center gap-1 text-muted-foreground tx-fast cursor-pointer hover:text-foreground"
                    aria-expanded={!isCollapsed}
                  >
                    {isCollapsed ? (
                      <ChevronRight className="size-3" strokeWidth={1.75} />
                    ) : (
                      <ChevronDown className="size-3" strokeWidth={1.75} />
                    )}
                    <span>{section.label}</span>
                  </button>
                ) : (
                  <span>{section.label}</span>
                )}

                <div className="flex items-center gap-1.5">
                  {section.id === 'earlier' && archiveSupported ? (
                    <button
                      type="button"
                      data-slot="sidebar-earlier-archive-btn"
                      disabled={earlierGroupArchiving}
                      title={
                        earlierGroupArchiving
                          ? t('sidebar.projectTree.archivingGroup')
                          : t('sidebar.projectTree.archiveEarlierUnpinned')
                      }
                      aria-label={
                        earlierGroupArchiving
                          ? t('sidebar.projectTree.archivingGroup')
                          : t('sidebar.projectTree.archiveEarlierUnpinned')
                      }
                      className="cursor-pointer rounded p-1 hover:bg-sidebar-accent disabled:cursor-wait disabled:opacity-60"
                      onClick={() => onArchiveEarlier(section.items)}
                    >
                      {earlierGroupArchiving ? (
                        <Loader2 className="size-3.5 animate-spin text-emphasis" strokeWidth={1.75} />
                      ) : (
                        <Archive className="size-3.5" strokeWidth={1.75} />
                      )}
                    </button>
                  ) : null}
                  {section.id === 'completed_unread' ? (
                    <button
                      type="button"
                      data-slot="sidebar-mark-all-read"
                      onClick={(event) => onMarkAllUnreadRead(event, section.items)}
                      className="rounded px-1 py-0.5 text-[10.5px] text-muted-foreground/80 tx-fast cursor-pointer hover:bg-sidebar-accent hover:text-foreground"
                      title={t('sidebar.projectTree.markAllReadTitle')}
                    >
                      {t('sidebar.projectTree.markAllRead')}
                    </button>
                  ) : null}

                  {section.id === 'attention' ? (
                    <StatusColorLegendHoverCard scope="attention" counts={statusCounts}>
                      <span
                        data-slot="sidebar-status-legend-trigger"
                        className="inline-flex items-center gap-1 rounded px-1 py-0.5 cursor-help tx-fast hover:bg-sidebar-accent hover:text-foreground"
                      >
                        <span className="inline-flex items-center gap-1" aria-hidden="true">
                          {hasApproval ? (
                            <span className="size-1.5 rounded-full bg-[var(--verdor-amber)]" />
                          ) : null}
                          {hasFailed ? (
                            <span className="size-1.5 rounded-full bg-destructive" />
                          ) : null}
                        </span>
                        <span className="font-mono text-[10.5px] tabular opacity-80">
                          {section.items.length}
                        </span>
                      </span>
                    </StatusColorLegendHoverCard>
                  ) : section.id === 'running' ? (
                    <StatusColorLegendHoverCard scope="running" counts={statusCounts}>
                      <span
                        data-slot="sidebar-status-legend-trigger"
                        className="inline-flex items-center gap-1 rounded px-1 py-0.5 cursor-help tx-fast hover:bg-sidebar-accent hover:text-foreground"
                      >
                        <span
                          className="size-1.5 rounded-full bg-primary dot-running"
                          aria-hidden="true"
                        />
                        <span className="font-mono text-[10.5px] tabular opacity-80">
                          {section.items.length}
                        </span>
                      </span>
                    </StatusColorLegendHoverCard>
                  ) : section.id === 'completed_unread' ? (
                    <StatusColorLegendHoverCard scope="unread" counts={statusCounts}>
                      <span
                        data-slot="sidebar-status-legend-trigger"
                        className="inline-flex items-center gap-1 rounded px-1 py-0.5 cursor-help tx-fast hover:bg-sidebar-accent hover:text-foreground"
                      >
                        <span
                          className="size-1.5 rounded-full bg-[var(--verdor-done)]"
                          aria-hidden="true"
                        />
                        <span className="font-mono text-[10.5px] tabular opacity-80">
                          {section.items.length}
                        </span>
                      </span>
                    </StatusColorLegendHoverCard>
                  ) : (
                    <span className="font-mono text-[10.5px] tabular opacity-75">
                      {section.items.length}
                    </span>
                  )}
                </div>
              </div>
            </div>
          );
        }

        const { item, sectionId, sectionIndex, scopedKey } = flatRow;
        const sid = item.session.sessionId;
        const meta = rowMetaByKey.get(scopedKey);
        const sessionNodeId = meta?.nodeId ?? flatRow.nodeId;
        const isActive = activeSessionKey
          ? activeSessionKey.sessionId === sid &&
            (!sessionNodeId || activeSessionKey.nodeId === sessionNodeId)
          : sid === activeSessionId;
        const isArchiving = isSessionArchiving(sid, sessionNodeId);
        const isEditing =
          !isArchiving &&
          Boolean(
            editingSession &&
              (editingSession.scopedKey === scopedKey ||
                (!sessionNodeId && editingSession.sessionId === sid)),
          );
        const bgBrowserControlState = !isActive
          ? (bgBrowserControlBySession.get(sid) ?? null)
          : null;
        const exitingSpineTone = resolveSpineFadeTone(
          prevIndicatorByKeyRef.current?.get(scopedKey),
          item.indicator,
        );

        return (
          <div
            key={flatRow.key}
            data-index={virtualRow.index}
            data-slot="sidebar-virtual-slot"
            style={{ transform: `translateY(${flatRow.top}px)` }}
            className="absolute top-0 left-0 right-0 z-[2]"
          >
            <SidebarSessionRow
              session={item.session}
              sectionId={sectionId}
              sectionIndex={sectionIndex}
              scopedKey={scopedKey}
              virtualTop={flatRow.top}
              displayTitle={item.displayTitle}
              indicator={item.indicator}
              exitingSpineTone={exitingSpineTone}
              useFloatingActivePlate={activePlate.plateReady}
              isPinned={item.isPinned}
              mountBadgeLabel={item.mountBadge?.label ?? null}
              activeSubSessionCount={item.activeSubSessionCount}
              relativeTimeLabel={item.relativeTimeLabel}
              isActive={isActive}
              isArchiving={isArchiving}
              isEditing={isEditing}
              editingInitialTitle={isEditing && editingSession ? editingSession.initialTitle : ''}
              isSavingRename={savingRenameSessionId === sid}
              bgBrowserControlState={bgBrowserControlState}
              nodeId={sessionNodeId}
              deviceAlias={meta?.deviceAlias}
              deviceColorToken={meta?.deviceColorToken}
              showDeviceBadge={showDeviceBadge}
              deviceOffline={meta?.deviceOffline ?? false}
              deviceReconnecting={meta?.deviceReconnecting ?? false}
              hoverCardDisabled={hoverCardDisabled}
              agentProviderId={meta?.agentProviderId}
              agentIconKey={meta?.agentIconKey}
              agentLabel={meta?.agentLabel}
              onHoverTarget={hoverPlate.moveTo}
              onHoverRowOffset={onHoverRowOffset}
              onSelectSession={onSelectSession}
              onStartInlineRename={onStartInlineRename}
              onCommitInlineRename={onCommitInlineRename}
              onCancelInlineRename={onCancelInlineRename}
              onRowContextMenu={onRowContextMenu}
              onQuickMarkRead={onQuickMarkRead}
              onQuickPinToggle={onQuickPinToggle}
              onOpenContextMenuFromButton={onOpenContextMenuFromButton}
              t={t}
            />
          </div>
        );
      })}
    </div>
  );
});
SidebarVirtualViewport.displayName = 'SidebarVirtualViewport';
