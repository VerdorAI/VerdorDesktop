/**
 * `[Renderer]` 左侧边栏五级优先级虚拟滚动会话列表与交互编排容器（`design/0007`、`design/0027`、`design/0082`、`incidents/0014`、`incidents/0015`、`incidents/0016`）。
 *
 * @remarks
 * 结合 `@tanstack/react-virtual` 与列表级共享停稳悬浮检测（{@link bindSessionHoverIntent}），
 * 严守 `incidents/0014`（快速扫动零逐行挂载预览）、`incidents/0015`（50Hz 流式期审批引用恒等零击穿兄弟行）
 * 与 `incidents/0016`（切会话平滑水合）防线。
 */

import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import {
  Activity,
  AlertCircle,
  Archive,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  Clock,
  Folder,
  Folders,
  History,
  Loader2,
  MessageSquare,
  Pin,
  Plus,
} from 'lucide-react';
import { useArchiveActions } from '@/features/archive/ArchiveProvider';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useArchiveStore } from '@/stores/archive.store';
import { SIDEBAR_GROUP_LIMIT_DEFAULT } from '@shared/sidebar-preferences';
import type {
  HarnessInfo__Output,
  ProjectSummary__Output,
  RegisteredRepo__Output,
  SessionSummary__Output,
  SessionTagBinding__Output,
  WorkspacePreset__Output,
} from '@shared/types/index';
import { resolveEffectiveMotionMode } from '@/lib/motion';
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
  parseSidebarRunningBgTaskSig,
  selectSidebarRunningBgTaskSig,
  useTerminalStore,
  type SidebarRunningBgTaskIndex,
} from '@/stores/terminal.store';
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
  buildSidebarWorkspaceSections,
  computeStableNameHash,
  countSidebarSessionKinds,
  deriveSidebarStatusGroup,
  filterProjectGroups,
  formatAgentDisplayLabel,
  formatCompactModelLabel,
  formatPrimaryWorkspaceBadgeLabel,
  formatRelativeSessionTime,
  formatSessionMountBadge,
  hasPendingTimelineDecision,
  matchSessionWorkspacePresets,
  matchesRepoFilter,
  parseLastReadSeq,
  parseLatestSeq,
  resolveSessionDisplayTitle,
  resolveSessionRepoInfo,
  sortSessionsWithPins,
  type BuildSidebarStatusSectionsOptions,
  type FilterProjectGroupsOptions,
  type ResolvedSessionRepoInfo,
  type SessionWorkspaceMatch,
  type SidebarSectionId,
  type SidebarSectionKind,
  type SidebarStatusGroup,
  type SidebarStatusSection,
  type SidebarStatusSessionItem,
  type SidebarWorkspaceGroupId,
} from './projectTreeHelpers';
import { resolveAiBrandId, type AiBrandId } from '@/components/icons';
import { resolveDeviceColorTone } from '@/components/ui/device-color-registry';
import type { StatusSpineTone } from '@/components/ui/status-badge';
import {
  SessionContextMenu,
  type SessionContextMenuAnchor,
} from './SessionContextMenu';
import { SessionHoverLayer } from './SessionDetailHoverCard';
import {
  buildSidebarRowStaticStrings,
  SidebarSessionRow,
  type SidebarBackgroundBrowserControlState,
  type SidebarRowStaticStrings,
} from './SidebarSessionRow';
import {
  diffSidebarEditDiffTransition,
  resolveSidebarEditDiffHoldMs,
  type SidebarEditDiffSnapshot,
  type SidebarEditDiffTransition,
} from './SidebarEditDiffBadge';
import {
  computeSidebarTagsSignature,
  diffSidebarTagTransition,
  resolveSidebarTagHoldMs,
  type SidebarTagTransition,
} from './SidebarTagStack';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import { StatusColorLegendHoverCard } from './StatusColorLegendHoverCard';
import { SidebarDragOverlay } from './SidebarDragOverlay';
import {
  useSidebarDragReorder,
  type SidebarCrossZonePinCommit,
} from './useSidebarDragReorder';
import type { SidebarSessionDragIntent } from './sidebarDragHelpers';
import {
  resolveSpineFadeTone,
  useSidebarActivePlate,
  useSidebarCardChoreography,
  type SidebarCardLayoutSnapshot,
  type SidebarHeaderLayoutSnapshot,
} from './useSidebarMotion';
import type { SidebarSessionIndicator } from '@/stores/ui.store';
import { makeScopedSessionKey } from '@/stores/ui.store';

export {
  buildSidebarStatusSections,
  buildSidebarWorkspaceSections,
  computeStableNameHash,
  countSidebarSessionKinds,
  deriveSidebarStatusGroup,
  filterProjectGroups,
  formatCompactModelLabel,
  formatPrimaryWorkspaceBadgeLabel,
  formatRelativeSessionTime,
  formatSessionMountBadge,
  hasPendingTimelineDecision,
  matchSessionWorkspacePresets,
  matchesRepoFilter,
  resolveSessionDisplayTitle,
  resolveSessionRepoInfo,
  sortSessionsWithPins,
  type BuildSidebarStatusSectionsOptions,
  type FilterProjectGroupsOptions,
  type ResolvedSessionRepoInfo,
  type SessionWorkspaceMatch,
  type SidebarSectionId,
  type SidebarSectionKind,
  type SidebarStatusGroup,
  type SidebarStatusSection,
  type SidebarStatusSessionItem,
  type SidebarWorkspaceGroupId,
};

// ==============================
// 导出虚拟滚动栅格常量与私有缓冲空集合
// ==============================

const EMPTY_PENDING_APPROVALS: readonly never[] = [];
const EMPTY_PENDING_DECISIONS: Readonly<Record<string, number>> = {};
/** 常态无淡出书脊/改名/标签动画时复用的冻结空 Map，避免新建实例击穿 `SidebarVirtualViewport` 的 `React.memo`（BUG 0191 P1-1）。 */
const EMPTY_EXITING_SPINE_MAP: ReadonlyMap<string, StatusSpineTone> = new Map();
const EMPTY_TITLE_SWAP_MAP: ReadonlyMap<string, string> = new Map();
const EMPTY_TAG_TRANSITION_MAP: ReadonlyMap<string, SidebarTagTransition> = new Map();
const EMPTY_EDIT_DIFF_TRANSITION_MAP: ReadonlyMap<string, SidebarEditDiffTransition> = new Map();
const EMPTY_PIN_OVERRIDES: Readonly<Record<string, boolean>> = {};
const EMPTY_FLAT_LAYOUT: FlattenedSidebarVirtualLayout = {
  rows: [],
  totalHeight: 0,
  totalVisibleRows: 0,
  hasDuplicateSessionRows: false,
  geometrySignature: '',
  orderSignature: '',
  virtualCards: [],
  virtualHeaders: [],
  sessionRowIndexByKey: new Map(),
  sessionRowIndexById: new Map(),
  sessionRowTopByKey: new Map(),
  sessionRowTopById: new Map(),
};
/** 超过该可见会话条数时标记 `data-large-list`（兼容既有测试与样式钩子，BUG 0167 / BUG 0189）。 */
const LARGE_SESSION_LIST_THRESHOLD = 60;

/** 侧边栏虚拟列表分组标题行高度（像素，对应 `h-[22px]`）。 */
export const SIDEBAR_GROUP_HEADER_HEIGHT_PX = 22;
/** 侧边栏虚拟列表分组标题与首条会话行间距（像素，对应 `space-y-1`）。 */
export const SIDEBAR_GROUP_HEADER_GAP_PX = 4;
/** 侧边栏虚拟列表相邻同域分组之间的垂直间距（像素，对应 `space-y-3`）。 */
export const SIDEBAR_SECTION_GAP_PX = 12;
/** 侧边栏虚拟列表跨语义域隔离分隔带（置顶 / 活跃状态 / 历史时间轴，或工作区 / 兜底）总高度（像素）。 */
export const SIDEBAR_ZONE_DIVIDER_GAP_PX = 18;
/** 侧边栏单条恒高会话卡片高度（像素，对应 `h-[54px]`）。 */
export const SIDEBAR_SESSION_ROW_HEIGHT_PX = 54;
/** 侧边栏相邻会话卡片行间距（像素，对应 `space-y-0.5`）。 */
export const SIDEBAR_SESSION_ROW_GAP_PX = 2;
/** 侧边栏分组尾部「载入更多」按钮行高度（像素）。 */
export const SIDEBAR_GROUP_LOAD_MORE_HEIGHT_PX = 30;
/** 侧边栏列表最底部触底分页续载提示行高度（像素）。 */
export const SIDEBAR_LIST_LOAD_MORE_HEIGHT_PX = 36;
/** 侧边栏虚拟列表底部安全留白（像素，对应 `pb-2`）。 */
export const SIDEBAR_LIST_PADDING_BOTTOM_PX = 8;
/** 距离列表底部小于等于该像素阈值时自动触发触底分页续载。 */
const SIDEBAR_INFINITE_SCROLL_THRESHOLD_PX = 220;
/** 侧边栏搜索词防抖向后端检索未载入历史页的延迟毫秒数。 */
const SIDEBAR_REMOTE_SEARCH_DEBOUNCE_MS = 240;

const VIRTUAL_FALLBACK_RECT = { width: 240, height: 900 } as const;
/** 状态书脊由有色态切入 `idle` 时的容器级离场保活时长（覆盖 260ms 淡出 + 跨组 2 rAF，BUG 0191）。 */
const EXITING_SPINE_HOLD_MS = 320;
/** 标题变更时惰性挂载 `BlurSwapText` 的容器级保活时长（覆盖 280ms 模糊交叉淡换后自动卸回单层 `<span>`，BUG 0191）。 */
const TITLE_SWAP_HOLD_MS = 340;
/** 同帧并发编辑差异进/翻/退动效封顶数（遵循 `spec/0020` 条款 7，超限行静态落态）。 */
const MAX_CONCURRENT_EDIT_DIFF_TRANSITIONS = 12;
/** 空的活跃外部子代理会话键只读集合单例。 */
const EMPTY_RUNNING_EXT_SUBAGENT_KEYS: ReadonlySet<string> = new Set();
/** 滚动停稳后恢复指针悬停行快捷操作区的延迟（与 `useHoverPlate` 140ms 同拍）。 */
const SCROLL_ACTIONS_RESUME_DELAY_MS = 140;
/** 滚轮期提前唤醒操作区的鼠标物理位移阈值（与 `useHoverPlate` 6px 同拍）。 */
const SCROLL_ACTIONS_WAKE_DISTANCE_PX = 6;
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

/** 拍平后的侧栏虚拟列表项：分组头、恒高 `54px` 会话卡片槽位、分组内载入更多或列表底部续载条。 */
export type FlatSidebarVirtualItem =
  | {
      readonly kind: 'header';
      readonly key: string;
      readonly section: SidebarStatusSection;
      readonly top: number;
      readonly height: number;
      readonly paddingTopPx: number;
      readonly paddingBottomPx: number;
      /** 当前分组头上方是否跨越不同语义域（如置顶↔状态、状态↔历史），需展示隔离分隔带。 */
      readonly hasLeadingDivider: boolean;
      /** 跨语义域分隔带标识（例如 `'pinned:active'`、`'active:history'`），无分隔带时为 `null`。 */
      readonly dividerBetween: string | null;
      readonly hasApproval: boolean;
      readonly hasFailed: boolean;
      readonly hasRunning: boolean;
      readonly hasUnread: boolean;
      /** 预计算稳定槽位内联样式（GPU `translate3d`，滚动期 0 对象重建，BUG 0191）。 */
      readonly slotStyle: React.CSSProperties;
    }
  | {
      readonly kind: 'session';
      readonly key: string;
      readonly rowKey: string;
      readonly scopedKey: string;
      readonly nodeId?: string;
      readonly sectionId: SidebarSectionId;
      readonly sectionIndex: number;
      readonly item: SidebarStatusSessionItem;
      /** 当前槽位在所属分组上下文中解析出的左下角徽标文案（工作区分组内仅保留区外额外 `+N`）。 */
      readonly rowMountBadgeLabel: string | null;
      /** 当前槽位在所属分组上下文中解析出的左下角徽标类别。 */
      readonly rowMountBadgeKind: 'workspace' | 'project' | 'extra' | 'hidden';
      readonly top: number;
      readonly height: number;
      /** 预计算稳定槽位内联样式（GPU `translate3d`，滚动期 0 对象重建，BUG 0191）。 */
      readonly slotStyle: React.CSSProperties;
    }
  | {
      readonly kind: 'group_load_more';
      readonly key: string;
      readonly sectionId: SidebarSectionId;
      readonly sectionLabel: string;
      readonly shownCount: number;
      readonly totalCount: number;
      readonly remainingCount: number;
      readonly nextBatchCount: number;
      readonly top: number;
      readonly height: number;
      readonly slotStyle: React.CSSProperties;
    }
  | {
      readonly kind: 'list_load_more';
      readonly key: 'footer:list-load-more';
      readonly loading: boolean;
      readonly loadedCount: number;
      readonly totalCount: number;
      readonly top: number;
      readonly height: number;
      readonly slotStyle: React.CSSProperties;
    };

/** {@link flattenSidebarSectionsToVirtualRows} 的分组截断与触底续载可选配置。 */
export interface FlattenSidebarVirtualRowsOptions {
  /** 「分组」模式下单个分组默认展示的对话条数上限（`0` 或未传表示不限，不截断）。 */
  readonly groupDisplayLimit?: number;
  /** 用户在单组内点击「载入更多」后记录的各组已展开可见条数表。 */
  readonly expandedGroupCounts?: Readonly<Partial<Record<SidebarSectionId, number>>>;
  /** 搜索词非空时自动绕过单组条数截断，避免命中结果被隐藏。 */
  readonly bypassGroupLimit?: boolean;
  /** 当前视角下服务端是否还有尚未拉取的更早历史对话页。 */
  readonly hasMoreRemoteSessions?: boolean;
  /** 当前视角下是否正在向服务端拉取下一页历史对话。 */
  readonly loadingMoreRemoteSessions?: boolean;
  /** 当前视角已载入的会话条数（用于底部提示展示）。 */
  readonly loadedRemoteSessionCount?: number;
  /** 当前视角服务端总会话条数。 */
  readonly totalRemoteSessionCount?: number;
}

/** {@link flattenSidebarSectionsToVirtualRows} 产出结果。 */
export interface FlattenedSidebarVirtualLayout {
  readonly rows: readonly FlatSidebarVirtualItem[];
  readonly totalHeight: number;
  readonly totalVisibleRows: number;
  /** 分组视图下是否存在同一会话跨多个工作区分组展示（用于关闭单滑板防止多处高亮跳动）。 */
  readonly hasDuplicateSessionRows: boolean;
  /** 仅编码各下标高度映射的结构指纹（组数、展开条数与折叠态），同高重排不变，避免无谓 `virtualizer.measure()`（P1-01）。 */
  readonly geometrySignature: string;
  /** 完整业务顺序指纹，供动效编排与选中滑板共用，消除重复拼接（P1-05）。 */
  readonly orderSignature: string;
  /** 全量业务卡片坐标快照（按槽位唯一键索引），供纯数据 FLIP 编排使用（P0-03 / P1-04）。 */
  readonly virtualCards: readonly SidebarCardLayoutSnapshot[];
  /** 全量分组头（含上方跨语义域分隔线）坐标快照，供同步挤压推移与 `hr` 轻柔显隐动效使用。 */
  readonly virtualHeaders: readonly SidebarHeaderLayoutSnapshot[];
  readonly sessionRowIndexByKey: ReadonlyMap<string, number>;
  readonly sessionRowIndexById: ReadonlyMap<string, number>;
  readonly sessionRowTopByKey: ReadonlyMap<string, number>;
  readonly sessionRowTopById: ReadonlyMap<string, number>;
}

type SidebarSectionZone = 'pinned' | 'active' | 'history' | 'workspace' | 'fallback';

/**
 * 解析侧栏分组所属的顶层语义域：
 * - 状态视图：`pinned`（已置顶） / `active`（需处理·进行中·已完成待查看） / `history`（今天·近 7 天·更早）；
 * - 分组视图：`workspace`（虚拟工作区） / `fallback`（其他项目·自由对话）。
 */
function resolveSidebarSectionZone(section: SidebarStatusSection): SidebarSectionZone {
  if (section.kind === 'workspace') return 'workspace';
  if (section.kind === 'fallback') return 'fallback';
  if (section.id === 'pinned') return 'pinned';
  if (
    section.id === 'attention' ||
    section.id === 'running' ||
    section.id === 'completed_unread'
  ) {
    return 'active';
  }
  return 'history';
}

/** 渲染侧栏分组标题左侧的语义状态/域图标（统一 `12px` / `1.75px` 线性秩序）。 */
function renderSidebarSectionLeadingIcon(
  section: SidebarStatusSection,
  flags: { readonly hasApproval: boolean; readonly hasFailed: boolean },
): React.ReactNode {
  if (section.kind === 'workspace') {
    return (
      <Folders
        data-slot="sidebar-section-icon"
        className="size-3 shrink-0 text-emphasis/85"
        strokeWidth={1.75}
        aria-hidden="true"
      />
    );
  }
  switch (section.id) {
    case 'pinned':
      return (
        <Pin
          data-slot="sidebar-section-icon"
          className="size-3 shrink-0 text-muted-foreground/80"
          strokeWidth={1.75}
          aria-hidden="true"
        />
      );
    case 'attention':
      return (
        <AlertCircle
          data-slot="sidebar-section-icon"
          className={cn(
            'size-3 shrink-0',
            flags.hasApproval
              ? 'text-[var(--verdor-amber)]'
              : flags.hasFailed
                ? 'text-destructive'
                : 'text-muted-foreground/80',
          )}
          strokeWidth={1.75}
          aria-hidden="true"
        />
      );
    case 'running':
      return (
        <Activity
          data-slot="sidebar-section-icon"
          className="size-3 shrink-0 text-primary"
          strokeWidth={1.75}
          aria-hidden="true"
        />
      );
    case 'completed_unread':
      return (
        <CheckCircle2
          data-slot="sidebar-section-icon"
          className="size-3 shrink-0 text-[var(--verdor-done)]"
          strokeWidth={1.75}
          aria-hidden="true"
        />
      );
    case 'today':
      return (
        <Clock
          data-slot="sidebar-section-icon"
          className="size-3 shrink-0 text-muted-foreground/70"
          strokeWidth={1.75}
          aria-hidden="true"
        />
      );
    case 'week':
      return (
        <CalendarDays
          data-slot="sidebar-section-icon"
          className="size-3 shrink-0 text-muted-foreground/70"
          strokeWidth={1.75}
          aria-hidden="true"
        />
      );
    case 'earlier':
      return (
        <History
          data-slot="sidebar-section-icon"
          className="size-3 shrink-0 text-muted-foreground/70"
          strokeWidth={1.75}
          aria-hidden="true"
        />
      );
    case 'ungrouped_projects':
      return (
        <Folder
          data-slot="sidebar-section-icon"
          className="size-3 shrink-0 text-muted-foreground/75"
          strokeWidth={1.75}
          aria-hidden="true"
        />
      );
    case 'free_chats':
      return (
        <MessageSquare
          data-slot="sidebar-section-icon"
          className="size-3 shrink-0 text-muted-foreground/75"
          strokeWidth={1.75}
          aria-hidden="true"
        />
      );
    default:
      return null;
  }
}

/**
 * 将分组结构拍平为确定高度的虚拟滚动行序列，单遍同步产出虚拟坐标、几何指纹与全量业务 FLIP 快照（`BUG 0189` R1 / P1-01 / P1-05）。
 */
export function flattenSidebarSectionsToVirtualRows(
  sections: readonly SidebarStatusSection[],
  collapsedGroups: Readonly<Partial<Record<SidebarSectionId, boolean>>>,
  nodeIdBySessionId?: Readonly<Record<string, string>>,
  options?: FlattenSidebarVirtualRowsOptions,
): FlattenedSidebarVirtualLayout {
  const rows: FlatSidebarVirtualItem[] = [];
  const virtualCards: SidebarCardLayoutSnapshot[] = [];
  const virtualHeaders: SidebarHeaderLayoutSnapshot[] = [];
  const sessionRowIndexByKey = new Map<string, number>();
  const sessionRowIndexById = new Map<string, number>();
  const sessionRowTopByKey = new Map<string, number>();
  const sessionRowTopById = new Map<string, number>();
  const seenScopedKeys = new Set<string>();
  const geomParts: string[] = [];
  const orderParts: string[] = [];
  const groupDisplayLimit = Math.max(0, Math.floor(options?.groupDisplayLimit ?? 0));
  const expandedGroupCounts = options?.expandedGroupCounts;
  const bypassGroupLimit = Boolean(options?.bypassGroupLimit);
  let runningTop = 0;
  let totalVisibleRows = 0;
  let hasDuplicateSessionRows = false;

  for (let secIdx = 0; secIdx < sections.length; secIdx += 1) {
    const section = sections[secIdx]!;
    const prevSection = secIdx > 0 ? sections[secIdx - 1]! : null;
    const prevZone = prevSection ? resolveSidebarSectionZone(prevSection) : null;
    const currentZone = resolveSidebarSectionZone(section);
    const hasLeadingDivider = Boolean(prevZone && prevZone !== currentZone);
    const dividerBetween = hasLeadingDivider ? `${prevZone}:${currentZone}` : null;
    const isCollapsed = Boolean(collapsedGroups[section.id]);
    const isWorkspaceGroupedSection = section.kind === 'workspace' || section.kind === 'fallback';
    const paddingTopPx =
      secIdx === 0
        ? 0
        : hasLeadingDivider
          ? SIDEBAR_ZONE_DIVIDER_GAP_PX
          : SIDEBAR_SECTION_GAP_PX;
    const paddingBottomPx =
      !isCollapsed && section.items.length > 0 ? SIDEBAR_GROUP_HEADER_GAP_PX : 0;
    const headerHeight = paddingTopPx + SIDEBAR_GROUP_HEADER_HEIGHT_PX + paddingBottomPx;
    let hasApproval = false;
    let hasFailed = false;
    let hasRunning = false;
    let hasUnread = false;
    if (section.id === 'attention' || isWorkspaceGroupedSection) {
      for (const it of section.items) {
        if (it.indicator === 'approval_needed') hasApproval = true;
        else if (it.indicator === 'failed') hasFailed = true;
        else if (it.indicator === 'running') hasRunning = true;
        else if (it.indicator === 'unread') hasUnread = true;
        if (hasApproval && hasFailed && hasRunning && hasUnread) break;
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
      hasLeadingDivider,
      dividerBetween,
      hasApproval,
      hasFailed,
      hasRunning,
      hasUnread,
      slotStyle: {
        transform: `translate3d(0, ${runningTop}px, 0)`,
        ...(!hasLeadingDivider && paddingTopPx > 0 ? { paddingTop: `${paddingTopPx}px` } : {}),
        ...(paddingBottomPx > 0 ? { paddingBottom: `${paddingBottomPx}px` } : {}),
      },
    });
    virtualHeaders.push({
      sectionId: section.id,
      headerTop: runningTop + paddingTopPx,
      height: headerHeight,
      hasLeadingDivider,
    });
    runningTop += headerHeight;

    const geomPrefix = hasLeadingDivider ? 'd:' : '';
    if (isCollapsed) {
      geomParts.push(`${geomPrefix}${section.id}:c`);
      orderParts.push(`${section.id}:c`);
      continue;
    }

    const shouldCapGroup =
      isWorkspaceGroupedSection && !bypassGroupLimit && groupDisplayLimit > 0;
    const visibleLimit = shouldCapGroup
      ? Math.max(groupDisplayLimit, expandedGroupCounts?.[section.id] ?? groupDisplayLimit)
      : section.items.length;
    const renderedItems =
      shouldCapGroup && section.items.length > visibleLimit
        ? section.items.slice(0, visibleLimit)
        : section.items;
    const remainingInGroup = section.items.length - renderedItems.length;

    geomParts.push(
      remainingInGroup > 0
        ? `${geomPrefix}${section.id}:${renderedItems.length}+m`
        : `${geomPrefix}${section.id}:${renderedItems.length}`,
    );
    totalVisibleRows += renderedItems.length;
    const sectionKeys: string[] = [];

    for (let rowIdx = 0; rowIdx < renderedItems.length; rowIdx += 1) {
      const item = renderedItems[rowIdx]!;
      const sid = item.session.sessionId;
      const sessionNodeId = item.nodeId || nodeIdBySessionId?.[sid] || '';
      const scopedKey =
        item.scopedKey || (sessionNodeId ? makeScopedSessionKey(sessionNodeId, sid) : sid);
      if (seenScopedKeys.has(scopedKey)) {
        hasDuplicateSessionRows = true;
      } else {
        seenScopedKeys.add(scopedKey);
      }
      const rowKey = isWorkspaceGroupedSection ? `${section.id}::${scopedKey}` : scopedKey;
      let rowMountBadgeLabel: string | null = item.mountBadge?.label ?? null;
      let rowMountBadgeKind: 'workspace' | 'project' | 'extra' | 'hidden' =
        item.mountBadge?.kind ?? 'project';
      if (section.kind === 'workspace' && section.workspacePreset) {
        const currentWsId = (section.workspacePreset.workspaceId ?? '').trim();
        const currentWsName = (section.workspacePreset.name ?? '').trim();
        const matchedForSection = (item.matchedWorkspaces ?? []).find(
          (m) =>
            (currentWsId && (m.preset.workspaceId ?? '').trim() === currentWsId) ||
            (m.preset.name ?? '').trim() === currentWsName,
        );
        const extraCount = matchedForSection?.extraMountCount ?? 0;
        if (extraCount > 0) {
          rowMountBadgeLabel = `+${extraCount}`;
          rowMountBadgeKind = 'extra';
        } else {
          rowMountBadgeLabel = null;
          rowMountBadgeKind = 'hidden';
        }
      } else if (section.id === 'free_chats') {
        rowMountBadgeLabel = null;
        rowMountBadgeKind = 'hidden';
      }
      const isLastInSection = rowIdx === renderedItems.length - 1 && remainingInGroup === 0;
      const rowHeight =
        SIDEBAR_SESSION_ROW_HEIGHT_PX + (isLastInSection ? 0 : SIDEBAR_SESSION_ROW_GAP_PX);
      const flatIndex = rows.length;
      rows.push({
        kind: 'session',
        key: `row:${rowKey}`,
        rowKey,
        scopedKey,
        ...(sessionNodeId ? { nodeId: sessionNodeId } : {}),
        sectionId: section.id,
        sectionIndex: rowIdx,
        item,
        rowMountBadgeLabel,
        rowMountBadgeKind,
        top: runningTop,
        height: rowHeight,
        slotStyle: { transform: `translate3d(0, ${runningTop}px, 0)` },
      });
      virtualCards.push({
        sessionId: rowKey,
        sectionId: section.id,
        index: rowIdx,
        top: runningTop,
      });
      sectionKeys.push(rowKey);
      sessionRowIndexByKey.set(rowKey, flatIndex);
      if (!sessionRowIndexByKey.has(scopedKey)) {
        sessionRowIndexByKey.set(scopedKey, flatIndex);
      }
      if (!sessionRowIndexById.has(sid)) {
        sessionRowIndexById.set(sid, flatIndex);
      }
      sessionRowTopByKey.set(rowKey, runningTop);
      if (!sessionRowTopByKey.has(scopedKey)) {
        sessionRowTopByKey.set(scopedKey, runningTop);
      }
      if (!sessionRowTopById.has(sid)) {
        sessionRowTopById.set(sid, runningTop);
      }
      runningTop += rowHeight;
    }

    if (remainingInGroup > 0) {
      const nextBatchCount = Math.min(groupDisplayLimit, remainingInGroup);
      rows.push({
        kind: 'group_load_more',
        key: `group-more:${section.id}`,
        sectionId: section.id,
        sectionLabel: section.label,
        shownCount: renderedItems.length,
        totalCount: section.items.length,
        remainingCount: remainingInGroup,
        nextBatchCount,
        top: runningTop,
        height: SIDEBAR_GROUP_LOAD_MORE_HEIGHT_PX,
        slotStyle: { transform: `translate3d(0, ${runningTop}px, 0)` },
      });
      runningTop += SIDEBAR_GROUP_LOAD_MORE_HEIGHT_PX;
    }

    orderParts.push(
      remainingInGroup > 0
        ? `${section.id}:${sectionKeys.join(',')}+m${remainingInGroup}`
        : `${section.id}:${sectionKeys.join(',')}`,
    );
  }

  if (options?.hasMoreRemoteSessions || options?.loadingMoreRemoteSessions) {
    rows.push({
      kind: 'list_load_more',
      key: 'footer:list-load-more',
      loading: Boolean(options.loadingMoreRemoteSessions),
      loadedCount: options.loadedRemoteSessionCount ?? totalVisibleRows,
      totalCount: options.totalRemoteSessionCount ?? 0,
      top: runningTop,
      height: SIDEBAR_LIST_LOAD_MORE_HEIGHT_PX,
      slotStyle: { transform: `translate3d(0, ${runningTop}px, 0)` },
    });
    geomParts.push('footer:more');
    runningTop += SIDEBAR_LIST_LOAD_MORE_HEIGHT_PX;
  }

  return {
    rows,
    totalHeight: runningTop + SIDEBAR_LIST_PADDING_BOTTOM_PX,
    totalVisibleRows,
    hasDuplicateSessionRows,
    geometrySignature: geomParts.join('|'),
    orderSignature: orderParts.join('|'),
    virtualCards,
    virtualHeaders,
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

function selectActiveSessionHasRunningExternalSubagent(
  s: ReturnType<typeof useSessionStore.getState>,
): boolean {
  if (!s.activeSessionId || s.loadingSnapshot || s.view.session?.sessionId !== s.activeSessionId) {
    return false;
  }
  return s.view.externalSubagents.some((sub) => {
    const st = (sub.state || '').trim().toLowerCase();
    return st === 'running' || st === 'requires_action';
  });
}

function resolveNodeIdFromRowEvent(event: React.MouseEvent): string | undefined {
  const target = event.currentTarget;
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return undefined;
  const row = target.closest<HTMLElement>('[data-slot="sidebar-session-row"]');
  return row?.dataset.nodeId || target.dataset.nodeId || undefined;
}

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link ProjectTree} 组件属性（保留历史组件名以兼容所有调用方，内部渲染五级优先级恒高书脊列表）。
 */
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
 * - **右下角自适应自选图标 Tag 堆叠**：右下角仅呈现用户自选 Lucide 图标 + 标签名（无 `+x` 计数、上限 `82px`、多标签以实底叠片堆叠，空间不足时自动退化为纯图标堆叠），打标/退标平滑过渡，严禁在 Sidebar 行内直显 AI 标识（AI 来源退至 {@link SessionDetailHoverCard} 与编辑弹窗）；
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
  const syncedActiveForegroundPhase = useSessionStore((s) => {
    if (!s.activeSessionId || s.loadingSnapshot || s.view.session?.sessionId !== s.activeSessionId) {
      return null;
    }
    return s.view.runtimeState?.foregroundPhase ?? s.view.session?.foregroundPhase ?? null;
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
  const sessionsHasMoreByNode = useSessionStore((s) => s.sessionsHasMoreByNode);
  const sessionsTotalByNode = useSessionStore((s) => s.sessionsTotalByNode);
  const loadingMoreSessionsByNode = useSessionStore((s) => s.loadingMoreSessionsByNode);
  const remoteSearchSessionsByNode = useSessionStore((s) => s.remoteSearchSessionsByNode);
  const remoteSearchLoading = useSessionStore((s) => s.remoteSearchLoading);
  const loadMoreSessions = useSessionStore((s) => s.loadMoreSessions);
  const searchSessionsRemote = useSessionStore((s) => s.searchSessionsRemote);

  const sidebarQuery = useUiStore((s) => s.sidebarQuery);
  const sidebarViewMode = useUiStore((s) => s.sidebarViewMode ?? 'status');
  const sidebarWorkspaceGroupLimit = useUiStore(
    (s) => s.sidebarWorkspaceGroupLimit ?? SIDEBAR_GROUP_LIMIT_DEFAULT,
  );
  const sidebarWorkspaceOrder = useUiStore((s) => s.sidebarWorkspaceOrder);
  const setSidebarWorkspaceOrder = useUiStore((s) => s.setSidebarWorkspaceOrder);
  const sidebarKindFilter = useUiStore((s) => s.sidebarKindFilter);
  const setSidebarKindFilter = useUiStore((s) => s.setSidebarKindFilter);
  const pinnedSessionIds = useUiStore((s) => s.pinnedSessionIds);
  const setPinnedSessionIds = useUiStore((s) => s.setPinnedSessionIds);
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
  const workspacePresets = useProjectStore((s) => s.workspacePresets);
  const projectsById = useProjectStore((s) => s.projectsById);
  const projectByNode = useProjectStore((s) => s.byNode);
  const selectedFilterRepoId = useProjectStore((s) => s.selectedFilterRepoId);
  const setSelectedFilterRepoId = useProjectStore((s) => s.setSelectedFilterRepoId);

  const localDeviceFallbackTitle = t('sidebar.deviceSwitcher.singleLocalTitle');
  const trimmedSidebarQuery = sidebarQuery.trim();
  const hasQuery = trimmedSidebarQuery.length > 0;

  // 汇总当前视角下的服务端分页续载状态（多设备 `'all'` 汇总所有节点，单设备聚焦检查目标节点）
  const { hasMoreRemoteSessions, loadingMoreRemoteSessions, totalRemoteSessionCount } =
    React.useMemo(() => {
      const cleanScope = (viewScope || 'all').trim() || 'all';
      const hasMoreMap = sessionsHasMoreByNode ?? {};
      const loadingMoreMap = loadingMoreSessionsByNode ?? {};
      const totalMap = sessionsTotalByNode ?? {};
      if (cleanScope !== 'all') {
        const targetNid = cleanScope || activeNodeId || 'default';
        return {
          hasMoreRemoteSessions: Boolean(hasMoreMap[targetNid]),
          loadingMoreRemoteSessions: Boolean(loadingMoreMap[targetNid]),
          totalRemoteSessionCount: totalMap[targetNid] ?? 0,
        };
      }
      let hasMore = false;
      let loadingMore = false;
      let total = 0;
      for (const [nid, flag] of Object.entries(hasMoreMap)) {
        if (flag) hasMore = true;
        if (loadingMoreMap[nid]) loadingMore = true;
      }
      for (const flag of Object.values(loadingMoreMap)) {
        if (flag) loadingMore = true;
      }
      for (const count of Object.values(totalMap)) {
        if (typeof count === 'number' && Number.isFinite(count) && count > 0) {
          total += count;
        }
      }
      return {
        hasMoreRemoteSessions: hasMore,
        loadingMoreRemoteSessions: loadingMore,
        totalRemoteSessionCount: total,
      };
    }, [activeNodeId, loadingMoreSessionsByNode, sessionsHasMoreByNode, sessionsTotalByNode, viewScope]);

  // 当存在尚未拉取的历史页且用户输入搜索词时，防抖向后端检索未载入老对话并无缝并入侧栏列表。
  React.useEffect(() => {
    if (typeof searchSessionsRemote !== 'function') return;
    if (!hasQuery) {
      void searchSessionsRemote('', viewScope);
      return;
    }
    if (!hasMoreRemoteSessions) return;
    const timer = setTimeout(() => {
      void searchSessionsRemote(trimmedSidebarQuery, viewScope);
    }, SIDEBAR_REMOTE_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [hasMoreRemoteSessions, hasQuery, searchSessionsRemote, trimmedSidebarQuery, viewScope]);

  // 聚合当前 viewScope 可见的会话清单（保留每条记录真实归属节点，搜索时合并后端远端检索结果并去重，P0-04）
  const { sessions, sessionEntries, effectiveNodeIdBySessionId, loadedRemoteSessionCount } =
    React.useMemo(() => {
      const bucketKeys = Object.keys(sessionsByNode);
      const cleanScope = (viewScope || 'all').trim() || 'all';
      const list: SessionSummary__Output[] = [];
      const entries: Array<{ readonly nodeId?: string; readonly session: SessionSummary__Output }> =
        [];
      const map: Record<string, string> = { ...storeNodeIdBySessionId };
      const seenScoped = new Set<string>();

      const pushEntry = (session: SessionSummary__Output, nid?: string) => {
        const key = nid ? makeScopedSessionKey(nid, session.sessionId) : session.sessionId;
        if (seenScoped.has(key)) return;
        seenScoped.add(key);
        list.push(session);
        entries.push({ ...(nid ? { nodeId: nid } : {}), session });
        if (nid && !map[session.sessionId]) {
          map[session.sessionId] = nid;
        }
      };

      if (bucketKeys.length === 0) {
        for (const s of topLevelSessions) {
          const nid = map[s.sessionId] || activeNodeId || undefined;
          pushEntry(s, nid);
        }
      } else if (cleanScope !== 'all') {
        for (const s of sessionsByNode[cleanScope] ?? []) {
          pushEntry(s, cleanScope);
        }
      } else {
        for (const [nid, bucket] of Object.entries(sessionsByNode)) {
          for (const s of bucket) {
            pushEntry(s, nid);
          }
        }
      }

      const loadedCount = list.length;

      if (hasQuery && remoteSearchSessionsByNode) {
        if (cleanScope !== 'all') {
          for (const s of remoteSearchSessionsByNode[cleanScope] ?? []) {
            pushEntry(s, cleanScope);
          }
        } else {
          for (const [nid, bucket] of Object.entries(remoteSearchSessionsByNode)) {
            for (const s of bucket) {
              pushEntry(s, nid);
            }
          }
        }
      }

      return {
        sessions: list,
        sessionEntries: entries,
        effectiveNodeIdBySessionId: map,
        loadedRemoteSessionCount: loadedCount,
      };
    }, [
      activeNodeId,
      hasQuery,
      remoteSearchSessionsByNode,
      sessionsByNode,
      storeNodeIdBySessionId,
      topLevelSessions,
      viewScope,
    ]);

  // 按节点隔离虚拟项目、虚拟工作区与仓库缓存（多设备同 ID 互不覆盖），同时保留扁平回退表兼容单设备路径
  const { mergedProjectsById, projectsByNodeMap, workspacePresetsByNodeMap, registeredReposByNodeMap } =
    React.useMemo(() => {
      const byNodeMap: Record<string, Readonly<Record<string, ProjectSummary__Output>>> = {};
      const presetsByNode: Record<string, readonly WorkspacePreset__Output[]> = {};
      const reposByNode: Record<string, readonly RegisteredRepo__Output[]> = {};
      const merged: Record<string, ProjectSummary__Output> = {};
      for (const [nid, bucket] of Object.entries(projectByNode)) {
        byNodeMap[nid] = bucket.projectsById;
        presetsByNode[nid] = bucket.workspacePresets;
        reposByNode[nid] = bucket.registeredRepos;
        Object.assign(merged, bucket.projectsById);
      }
      Object.assign(merged, projectsById);
      return {
        mergedProjectsById: Object.keys(projectByNode).length === 0 ? projectsById : merged,
        projectsByNodeMap: byNodeMap,
        workspacePresetsByNodeMap: presetsByNode,
        registeredReposByNodeMap: reposByNode,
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

  const bgBrowserControlSig = useBrowserStore(selectBackgroundBrowserControlSig);
  const bgBrowserControlBySession = React.useMemo(
    () => parseBackgroundBrowserControlSig(bgBrowserControlSig),
    [bgBrowserControlSig],
  );
  const runningBgTaskSig = useTerminalStore(selectSidebarRunningBgTaskSig);
  const runningBgTaskIndex = React.useMemo(
    () => parseSidebarRunningBgTaskSig(runningBgTaskSig),
    [runningBgTaskSig],
  );
  const activeSessionHasRunningExternalSubagent = useSessionStore(
    selectActiveSessionHasRunningExternalSubagent,
  );
  // 记录曾观测到活跃外部子代理的运行中会话键：切离该会话后在回合结束前保持绕边不熄灭，
  // 一旦全局摘要 turnStatus 脱离 RUNNING 自动清除（或无缝交接给 WAITING_ASYNC），杜绝残留僵尸绕边。
  const [cachedRunningExtSubagentKeys, setCachedRunningExtSubagentKeys] = React.useState<
    ReadonlySet<string>
  >(() => EMPTY_RUNNING_EXT_SUBAGENT_KEYS);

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

  // BUG 0167：与 RSide 文件树/Git 列表对齐，消除非合成层重排与 activeTurn 高频重渲染后恢复当帧即时启动（零帧延迟跟手）。
  const hoverPlate = useHoverPlate();
  const listRef = React.useRef<HTMLDivElement>(null);
  const [contextMenuAnchor, setContextMenuAnchor] =
    React.useState<SessionContextMenuAnchor | null>(null);
  const [menuOverlayLocked, setMenuOverlayLocked] = React.useState(false);
  const [editingSession, setEditingSession] = React.useState<{
    readonly sessionId: string;
    readonly scopedKey: string;
    readonly initialTitle: string;
  } | null>(null);
  const [savingRenameSessionId, setSavingRenameSessionId] = React.useState<string | null>(null);
  const [pendingCommitPinOverrides, setPendingCommitPinOverrides] = React.useState<
    Readonly<Record<string, boolean>>
  >(EMPTY_PIN_OVERRIDES);
  const pinSyncSeqByKeyRef = React.useRef<Map<string, number>>(new Map());
  const sectionsForDragRef = React.useRef<readonly SidebarStatusSection[]>([]);
  const flatLayoutForDragRef = React.useRef<FlattenedSidebarVirtualLayout>(EMPTY_FLAT_LAYOUT);

  // 分离上下文切换重置键与分组折叠态（P2-05）：切节点/视图模式/搜索/筛选才执行硬重置，分组折叠保持独立几何演进。
  const contextResetKey = React.useMemo(
    () =>
      JSON.stringify([
        viewScope,
        activeNodeId,
        sidebarViewMode,
        selectedFilterRepoId,
        sidebarKindFilter,
        sidebarQuery,
      ]),
    [activeNodeId, selectedFilterRepoId, sidebarKindFilter, sidebarQuery, sidebarViewMode, viewScope],
  );

  const handleDragActivate = React.useCallback(() => {
    hoverPlate.hide();
    setContextMenuAnchor(null);
  }, [hoverPlate]);

  const handleCommitPinnedReorder = React.useCallback(
    (nextPinnedIds: readonly string[]) => {
      setPinnedSessionIds(nextPinnedIds);
    },
    [setPinnedSessionIds],
  );

  const handleCommitCrossZonePin = React.useCallback(
    ({ sessionId, nodeId, scopedKey, nextPinned, nextPinnedIds }: SidebarCrossZonePinCommit) => {
      const prevPinnedIds = useUiStore.getState().pinnedSessionIds;
      const prevIndex = prevPinnedIds.findIndex(
        (id) => id === scopedKey || (scopedKey === sessionId && id === sessionId),
      );
      const reqSeq = (pinSyncSeqByKeyRef.current.get(scopedKey) ?? 0) + 1;
      pinSyncSeqByKeyRef.current.set(scopedKey, reqSeq);
      setPendingCommitPinOverrides((prev) => ({ ...prev, [scopedKey]: nextPinned }));
      setPinnedSessionIds(nextPinnedIds);
      pushToast(
        nextPinned
          ? t('sidebar.projectTree.toastPinned')
          : t('sidebar.projectTree.toastUnpinned'),
      );
      const clearIfLatest = (): boolean => {
        if (pinSyncSeqByKeyRef.current.get(scopedKey) !== reqSeq) return false;
        setPendingCommitPinOverrides((prev) => {
          if (!(scopedKey in prev)) return prev;
          const next = { ...prev };
          delete next[scopedKey];
          return Object.keys(next).length === 0 ? EMPTY_PIN_OVERRIDES : next;
        });
        return true;
      };
      void useSessionStore
        .getState()
        .updateSessionMetadata(
          {
            sessionId,
            pinned: nextPinned,
          },
          nodeId,
        )
        .then(
          () => {
            clearIfLatest();
          },
          (err) => {
            const msg = err instanceof Error ? err.message : String(err ?? '');
            if (!clearIfLatest()) return;
            if (/\bUNIMPLEMENTED\b|HTTP\s*(404|501)/i.test(msg)) return;
            // 按当前最新列表做外科手术式回滚，避免并发操作其他会话后被旧快照覆盖。
            const latest = useUiStore.getState().pinnedSessionIds;
            const rolledBack = nextPinned
              ? latest.filter((id) => id !== scopedKey)
              : latest.includes(scopedKey)
                ? latest
                : (() => {
                    const next = [...latest];
                    const restoreAt = prevIndex >= 0 ? Math.min(prevIndex, next.length) : 0;
                    next.splice(restoreAt, 0, scopedKey);
                    return next;
                  })();
            setPinnedSessionIds(rolledBack);
            pushToast(t('sidebar.projectTree.toastPinSyncFailed'), 'error');
          },
        );
    },
    [pushToast, setPinnedSessionIds, t],
  );

  const handleCommitWorkspaceReorder = React.useCallback(
    (nextWorkspaceOrder: readonly string[]) => {
      setSidebarWorkspaceOrder(nextWorkspaceOrder);
    },
    [setSidebarWorkspaceOrder],
  );

  const dragReorder = useSidebarDragReorder({
    listRef,
    sectionsRef: sectionsForDragRef,
    flatLayoutRef: flatLayoutForDragRef,
    sidebarViewMode,
    contextResetKey,
    pinnedSessionIds,
    sidebarWorkspaceOrder,
    disabled:
      Boolean(editingSession) ||
      Boolean(contextMenuAnchor) ||
      Boolean(editSessionModalId) ||
      isSidebarDragging,
    onDragActivate: handleDragActivate,
    onCommitPinnedReorder: handleCommitPinnedReorder,
    onCommitCrossZonePin: handleCommitCrossZonePin,
    onCommitWorkspaceReorder: handleCommitWorkspaceReorder,
  });

  const effectivePinOverrides = React.useMemo<Readonly<Record<string, boolean>> | undefined>(() => {
    const hasPending = Object.keys(pendingCommitPinOverrides).length > 0;
    const live = dragReorder.livePinOverrides;
    if (!hasPending && !live) return undefined;
    if (!hasPending) return live ?? undefined;
    if (!live) return pendingCommitPinOverrides;
    return { ...pendingCommitPinOverrides, ...live };
  }, [dragReorder.livePinOverrides, pendingCommitPinOverrides]);

  const effectivePinnedSessionIds = dragReorder.livePinnedPreviewIds ?? pinnedSessionIds;
  const effectiveWorkspaceOrder = dragReorder.liveWorkspaceOrderPreview ?? sidebarWorkspaceOrder;

  const sections = React.useMemo(() => {
    const options: BuildSidebarStatusSectionsOptions = {
      sessions,
      sessionEntries,
      activeSessionId,
      activeSessionKey,
      isActiveTurnRunning: syncedActiveTurnRunning,
      activeForegroundPhase: syncedActiveForegroundPhase,
      pendingApprovalBySession,
      pendingDecisionBySession,
      sessionReadSeq,
      pinnedSessionIds: effectivePinnedSessionIds,
      sidebarWorkspaceOrder: effectiveWorkspaceOrder,
      pinOverrides: effectivePinOverrides,
      localSessionAliases,
      projectsById: mergedProjectsById,
      projectsByNode: projectsByNodeMap,
      workspacePresets,
      workspacePresetsByNode: workspacePresetsByNodeMap,
      registeredRepos,
      registeredReposByNode: registeredReposByNodeMap,
      query: sidebarQuery,
      kindFilter: sidebarViewMode === 'free' ? 'free' : sidebarKindFilter,
      filterRepo: sidebarViewMode === 'free' ? null : selectedFilterRepo,
      subSessionsByParentId,
      activeSessionPendingApprovals: syncedActivePendingApprovals,
      nodeIdBySessionId: effectiveNodeIdBySessionId,
      deviceAliasByNodeId,
    };
    return sidebarViewMode === 'workspace'
      ? buildSidebarWorkspaceSections(options)
      : buildSidebarStatusSections(options);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- locale 与 clockMinute 变化时重新派生多语言分组标题与相对时间
  }, [
    activeSessionId,
    activeSessionKey,
    clockMinute,
    deviceAliasByNodeId,
    effectiveNodeIdBySessionId,
    effectivePinOverrides,
    effectivePinnedSessionIds,
    effectiveWorkspaceOrder,
    locale,
    localSessionAliases,
    mergedProjectsById,
    pendingApprovalBySession,
    pendingDecisionBySession,
    projectsByNodeMap,
    registeredRepos,
    registeredReposByNodeMap,
    selectedFilterRepo,
    sessionEntries,
    sessionReadSeq,
    sessions,
    sidebarKindFilter,
    sidebarQuery,
    sidebarViewMode,
    subSessionsByParentId,
    syncedActiveForegroundPhase,
    syncedActivePendingApprovals,
    syncedActiveTurnRunning,
    workspacePresets,
    workspacePresetsByNodeMap,
  ]);
  sectionsForDragRef.current = sections;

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
    Partial<Record<SidebarSectionId, boolean>>
  >({});
  const toggleGroupCollapsed = React.useCallback((groupId: SidebarSectionId) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  }, []);

  // 「分组」模式下各工作区分组的分批展开计数（点击「载入更多」按设置上限递增，切换上下文或修改设置上限时重置）。
  const [expandedGroupCounts, setExpandedGroupCounts] = React.useState<
    Partial<Record<SidebarSectionId, number>>
  >({});
  const handleLoadMoreInGroup = React.useCallback(
    (sectionId: SidebarSectionId) => {
      const step = sidebarWorkspaceGroupLimit > 0 ? sidebarWorkspaceGroupLimit : SIDEBAR_GROUP_LIMIT_DEFAULT;
      setExpandedGroupCounts((prev) => {
        const current = Math.max(step, prev[sectionId] ?? step);
        return { ...prev, [sectionId]: current + step };
      });
    },
    [sidebarWorkspaceGroupLimit],
  );

  React.useEffect(() => {
    setExpandedGroupCounts({});
  }, [activeNodeId, selectedFilterRepoId, sidebarKindFilter, sidebarViewMode, sidebarWorkspaceGroupLimit, viewScope]);

  const handleLoadMoreRemoteSessions = React.useCallback(() => {
    if (typeof loadMoreSessions !== 'function') return;
    void loadMoreSessions();
  }, [loadMoreSessions]);

  const handleNewChatInWorkspace = React.useCallback(
    (event: React.MouseEvent, preset: WorkspacePreset__Output, workspaceNodeId?: string) => {
      event.stopPropagation();
      const targetNodeId =
        workspaceNodeId ||
        useConnectionStore.getState().activeNodeId ||
        null;
      const projectStore = useProjectStore.getState();
      if (targetNodeId && targetNodeId !== projectStore.activeNodeId) {
        projectStore.projectNode(targetNodeId);
      }
      useSessionStore.getState().openNewSessionDraft('');
      useProjectStore.getState().setDraftRepoIds([...(preset.repoIds ?? [])]);
      React.startTransition(() => {
        if (targetNodeId) {
          void navigate({
            to: '/nodes/$nodeId',
            params: { nodeId: targetNodeId },
          });
        } else {
          void navigate({ to: '/connect' });
        }
      });
      onSelectSessionRef.current?.('');
    },
    [navigate],
  );

  const selectNotifyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearSelectNotifyTimer = React.useCallback(() => {
    if (selectNotifyTimerRef.current !== null) {
      clearTimeout(selectNotifyTimerRef.current);
      selectNotifyTimerRef.current = null;
    }
  }, []);

  React.useEffect(() => {
    onOverlayLockChange?.(
      menuOverlayLocked ||
        Boolean(editSessionModalId) ||
        Boolean(editingSession) ||
        dragReorder.isDragging,
    );
  }, [
    dragReorder.isDragging,
    editSessionModalId,
    editingSession,
    menuOverlayLocked,
    onOverlayLockChange,
  ]);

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
    Boolean(contextMenuAnchor) ||
    Boolean(editSessionModalId) ||
    Boolean(editingSession) ||
    dragReorder.isDragging;
  const savingRenameSessionIdRef = React.useRef(savingRenameSessionId);
  savingRenameSessionIdRef.current = savingRenameSessionId;

  // 委托式键盘聚焦标记（替代挂在每条 .session-row 上的 :has(:focus-visible)，零高频样式失效开销），
  // 并同步记录聚焦会话键供虚拟器 rangeExtractor 保活与单点行尾快捷操作区按需挂载（BUG 0191）。
  const kbFocusedRowRef = React.useRef<HTMLElement | null>(null);
  const kbFocusedSessionKeyRef = React.useRef<string | null>(null);
  const [kbFocusedSessionKey, setKbFocusedSessionKey] = React.useState<string | null>(null);
  const clearKbFocusedRow = React.useCallback(() => {
    if (kbFocusedRowRef.current) {
      delete kbFocusedRowRef.current.dataset.kbFocus;
      kbFocusedRowRef.current = null;
    }
    if (kbFocusedSessionKeyRef.current !== null) {
      kbFocusedSessionKeyRef.current = null;
      setKbFocusedSessionKey(null);
    }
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
        const nextKey = row.dataset.rowKey || row.dataset.sessionKey || row.dataset.sessionId || null;
        if (kbFocusedSessionKeyRef.current !== nextKey) {
          kbFocusedSessionKeyRef.current = nextKey;
          setKbFocusedSessionKey(nextKey);
        }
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
        if (kbFocusedSessionKeyRef.current !== null) {
          kbFocusedSessionKeyRef.current = null;
          setKbFocusedSessionKey(null);
        }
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
      // 登记行内编辑抑制键：提交退出经 React 19 自动批处理合帧时绝不将旧标题误触发为 BlurSwapText 回闪（BUG 0191 P0-2）。
      suppressTitleSwapKeysRef.current.add(scopedKey);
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

  // 记录上一帧状态指示器、标题与标签，维护容器级瞬态离场/切换保活表（useMemo 严格纯只读、所有 Ref 写入与单一清理定时器收口在 useEffect，BUG 0191 P0-2 / P1-1）：
  // 1) 90% 历史 idle 行跳过 StatusSpine 挂载，同时保证 running/unread -> idle 的 260ms 书脊淡出不被滚动/重渲硬拔；
  // 2) 常态行零 Hook 直出单层 <span> 标题，仅在非编辑态标题真实跃迁时保活 340ms 挂载 BlurSwapText 播双层模糊过渡；
  // 3) 常态行零 Hook 直出纯静态 SidebarTagStack，仅在同一会话标签真实增删改时保活 300–440ms 播丝绒打标/退标动画（滚动重挂载与切换上下文零误播）。
  const prevIndicatorByKeyRef = React.useRef<Map<string, SidebarSessionIndicator>>(new Map());
  const prevTitleByKeyRef = React.useRef<Map<string, string>>(new Map());
  const prevTagsByKeyRef = React.useRef<Map<string, readonly SessionTagBinding__Output[]>>(new Map());
  const prevEditDiffByKeyRef = React.useRef<Map<string, SidebarEditDiffSnapshot>>(new Map());
  const prevTagResetKeyRef = React.useRef<string>(contextResetKey);
  const suppressTitleSwapKeysRef = React.useRef<Set<string>>(new Set());
  const exitingSpineUntilRef = React.useRef<
    Map<string, { readonly tone: StatusSpineTone; readonly expiresAt: number }>
  >(new Map());
  const titleSwapUntilRef = React.useRef<
    Map<string, { readonly prevTitle: string; readonly expiresAt: number }>
  >(new Map());
  const tagTransitionUntilRef = React.useRef<
    Map<
      string,
      {
        readonly transition: SidebarTagTransition;
        readonly nextSignature: string;
        readonly expiresAt: number;
      }
    >
  >(new Map());
  const editDiffTransitionUntilRef = React.useRef<
    Map<
      string,
      {
        readonly transition: SidebarEditDiffTransition;
        readonly nextSignature: string;
        readonly expiresAt: number;
      }
    >
  >(new Map());
  const transientHoldTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [transientHoldTick, setTransientHoldTick] = React.useState(0);

  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);

  const {
    exitingSpineToneByKey,
    titleSwapFromByKey,
    tagTransitionByKey,
    editDiffTransitionByKey,
  } = React.useMemo<{
    readonly exitingSpineToneByKey: ReadonlyMap<string, StatusSpineTone>;
    readonly titleSwapFromByKey: ReadonlyMap<string, string>;
    readonly tagTransitionByKey: ReadonlyMap<string, SidebarTagTransition>;
    readonly editDiffTransitionByKey: ReadonlyMap<string, SidebarEditDiffTransition>;
  }>(() => {
    void transientHoldTick;
    const now = Date.now();
    const spineHoldMap = exitingSpineUntilRef.current;
    const titleHoldMap = titleSwapUntilRef.current;
    const tagHoldMap = tagTransitionUntilRef.current;
    const editDiffHoldMap = editDiffTransitionUntilRef.current;
    const prevIndicators = prevIndicatorByKeyRef.current;
    const prevTitles = prevTitleByKeyRef.current;
    const prevTagsMap = prevTagsByKeyRef.current;
    const prevEditDiffMap = prevEditDiffByKeyRef.current;
    const isTagContextReset = prevTagResetKeyRef.current !== contextResetKey;
    const allowTagMotion = !isTagContextReset && effectiveMotionMode !== 'off';
    const suppressedTitleKeys = suppressTitleSwapKeysRef.current;
    let activeFades: Map<string, StatusSpineTone> | null = null;
    let activeTitleSwaps: Map<string, string> | null = null;
    let activeTagTransitions: Map<string, SidebarTagTransition> | null = null;
    let activeEditDiffTransitions: Map<string, SidebarEditDiffTransition> | null = null;
    const editingScopedKey = editingSession?.scopedKey ?? null;
    const editingSid = editingSession?.sessionId ?? null;

    for (const sec of sections) {
      for (const item of sec.items) {
        const resolvedNodeId = item.nodeId || effectiveNodeIdBySessionId[item.session.sessionId] || '';
        const key =
          item.scopedKey ||
          (resolvedNodeId
            ? makeScopedSessionKey(resolvedNodeId, item.session.sessionId)
            : item.session.sessionId);

        // 1) 状态书脊 320ms 离场保活（纯只读推导）
        if (item.indicator === 'idle') {
          const newlyFaded = resolveSpineFadeTone(prevIndicators.get(key), 'idle');
          const fadeTone =
            newlyFaded ??
            (() => {
              const existing = spineHoldMap.get(key);
              return existing && existing.expiresAt > now ? existing.tone : null;
            })();
          if (fadeTone) {
            if (!activeFades) activeFades = new Map();
            activeFades.set(key, fadeTone);
          }
        }

        // 2) 标题跃迁 340ms BlurSwapText 惰性保活（行内编辑期及自动批处理退出首帧严格屏蔽回闪）
        const isEditingRow = editingScopedKey
          ? editingScopedKey === key
          : Boolean(editingSid && editingSid === item.session.sessionId);
        const isSuppressedInlineRename =
          isEditingRow ||
          savingRenameSessionId === item.session.sessionId ||
          suppressedTitleKeys.has(key);
        if (!isSuppressedInlineRename) {
          const prevTitle = prevTitles.get(key);
          const swapPrev =
            prevTitle !== undefined && prevTitle !== item.displayTitle
              ? prevTitle
              : (() => {
                  const existingSwap = titleHoldMap.get(key);
                  return existingSwap &&
                    existingSwap.expiresAt > now &&
                    existingSwap.prevTitle !== item.displayTitle
                    ? existingSwap.prevTitle
                    : null;
                })();
          if (swapPrev !== null) {
            if (!activeTitleSwaps) activeTitleSwaps = new Map();
            activeTitleSwaps.set(key, swapPrev);
          }
        }

        // 3) 标签打标 / 退标 / 换标瞬态保活（纯只读推导，虚拟滚动与切上下文零误播）
        if (allowTagMotion) {
          const nextTags = item.session.tags ?? [];
          const prevTags = prevTagsMap.get(key);
          let resolvedTagTransition: SidebarTagTransition | null = null;
          if (prevTags !== undefined) {
            resolvedTagTransition = diffSidebarTagTransition(prevTags, nextTags);
          }
          if (!resolvedTagTransition) {
            const existingTagHold = tagHoldMap.get(key);
            if (
              existingTagHold &&
              existingTagHold.expiresAt > now &&
              existingTagHold.nextSignature === computeSidebarTagsSignature(nextTags)
            ) {
              resolvedTagTransition = existingTagHold.transition;
            }
          }
          if (resolvedTagTransition) {
            if (!activeTagTransitions) activeTagTransitions = new Map();
            activeTagTransitions.set(key, resolvedTagTransition);
          }

          // 4) 编辑差异 +N -M 进/翻/退瞬态保活（纯只读推导，复用 contextResetKey 与零误播守卫，design/0098）
          const nextAdd = item.session.editDiff?.additions ?? 0;
          const nextDel = item.session.editDiff?.deletions ?? 0;
          const prevEditDiff = prevEditDiffMap.get(key);
          let resolvedEditDiffTransition: SidebarEditDiffTransition | null = null;
          if (prevEditDiff !== undefined) {
            resolvedEditDiffTransition = diffSidebarEditDiffTransition(prevEditDiff, {
              additions: nextAdd,
              deletions: nextDel,
            });
          }
          if (!resolvedEditDiffTransition) {
            const existingDiffHold = editDiffHoldMap.get(key);
            if (
              existingDiffHold &&
              existingDiffHold.expiresAt > now &&
              existingDiffHold.nextSignature === `${nextAdd}:${nextDel}`
            ) {
              resolvedEditDiffTransition = existingDiffHold.transition;
            }
          }
          if (resolvedEditDiffTransition) {
            if (!activeEditDiffTransitions) activeEditDiffTransitions = new Map();
            // 遵守 spec/0020 条款 7：同帧并发编辑差异翻页动效封顶 12 项，超限行直接静态落态。
            if (activeEditDiffTransitions.size < MAX_CONCURRENT_EDIT_DIFF_TRANSITIONS) {
              activeEditDiffTransitions.set(key, resolvedEditDiffTransition);
            }
          }
        }
      }
    }
    return {
      exitingSpineToneByKey: activeFades ?? EMPTY_EXITING_SPINE_MAP,
      titleSwapFromByKey: activeTitleSwaps ?? EMPTY_TITLE_SWAP_MAP,
      tagTransitionByKey: activeTagTransitions ?? EMPTY_TAG_TRANSITION_MAP,
      editDiffTransitionByKey: activeEditDiffTransitions ?? EMPTY_EDIT_DIFF_TRANSITION_MAP,
    };
  }, [
    contextResetKey,
    editingSession,
    effectiveMotionMode,
    effectiveNodeIdBySessionId,
    savingRenameSessionId,
    sections,
    transientHoldTick,
  ]);

  React.useEffect(() => {
    const now = Date.now();
    const prevIndicators = prevIndicatorByKeyRef.current;
    const prevTitles = prevTitleByKeyRef.current;
    const prevTagsMap = prevTagsByKeyRef.current;
    const prevEditDiffMap = prevEditDiffByKeyRef.current;
    const spineHoldMap = exitingSpineUntilRef.current;
    const titleHoldMap = titleSwapUntilRef.current;
    const tagHoldMap = tagTransitionUntilRef.current;
    const editDiffHoldMap = editDiffTransitionUntilRef.current;
    const isTagContextReset = prevTagResetKeyRef.current !== contextResetKey;
    prevTagResetKeyRef.current = contextResetKey;
    if (isTagContextReset || effectiveMotionMode === 'off') {
      tagHoldMap.clear();
      editDiffHoldMap.clear();
    }
    const suppressedTitleKeys = suppressTitleSwapKeysRef.current;
    const editingScopedKey = editingSession?.scopedKey ?? null;
    const editingSid = editingSession?.sessionId ?? null;
    const nextIndicators = new Map<string, SidebarSessionIndicator>();
    const nextTitles = new Map<string, string>();
    const nextTagsMap = new Map<string, readonly SessionTagBinding__Output[]>();
    const nextEditDiffMap = new Map<string, SidebarEditDiffSnapshot>();

    for (const sec of sections) {
      for (const item of sec.items) {
        const resolvedNodeId = item.nodeId || effectiveNodeIdBySessionId[item.session.sessionId] || '';
        const key =
          item.scopedKey ||
          (resolvedNodeId
            ? makeScopedSessionKey(resolvedNodeId, item.session.sessionId)
            : item.session.sessionId);
        nextIndicators.set(key, item.indicator);
        nextTitles.set(key, item.displayTitle);
        const nextTags = item.session.tags ?? [];
        nextTagsMap.set(key, nextTags);
        const nextAdd = item.session.editDiff?.additions ?? 0;
        const nextDel = item.session.editDiff?.deletions ?? 0;
        nextEditDiffMap.set(key, { additions: nextAdd, deletions: nextDel });

        if (item.indicator !== 'idle') {
          spineHoldMap.delete(key);
        } else {
          const newlyFaded = resolveSpineFadeTone(prevIndicators.get(key), 'idle');
          if (newlyFaded) {
            spineHoldMap.set(key, { tone: newlyFaded, expiresAt: now + EXITING_SPINE_HOLD_MS });
          }
        }

        const isEditingRow = editingScopedKey
          ? editingScopedKey === key
          : Boolean(editingSid && editingSid === item.session.sessionId);
        const isSuppressedInlineRename =
          isEditingRow ||
          savingRenameSessionId === item.session.sessionId ||
          suppressedTitleKeys.has(key);
        if (isSuppressedInlineRename) {
          titleHoldMap.delete(key);
        } else {
          const prevTitle = prevTitles.get(key);
          if (prevTitle !== undefined && prevTitle !== item.displayTitle) {
            titleHoldMap.set(key, { prevTitle, expiresAt: now + TITLE_SWAP_HOLD_MS });
          }
        }

        if (!isTagContextReset && effectiveMotionMode !== 'off') {
          const prevTags = prevTagsMap.get(key);
          if (prevTags !== undefined) {
            const freshDiff = diffSidebarTagTransition(prevTags, nextTags);
            if (freshDiff) {
              const stableTransition = tagTransitionByKey.get(key) ?? freshDiff;
              const holdMs = resolveSidebarTagHoldMs(stableTransition, effectiveMotionMode);
              if (holdMs > 0) {
                tagHoldMap.set(key, {
                  transition: stableTransition,
                  nextSignature: computeSidebarTagsSignature(nextTags),
                  expiresAt: now + holdMs,
                });
              }
            }
          }

          const prevEditDiff = prevEditDiffMap.get(key);
          if (prevEditDiff !== undefined) {
            const freshEditDiff = diffSidebarEditDiffTransition(prevEditDiff, {
              additions: nextAdd,
              deletions: nextDel,
            });
            if (freshEditDiff) {
              const stableEditDiffTransition = editDiffTransitionByKey.get(key);
              if (stableEditDiffTransition) {
                const holdMs = resolveSidebarEditDiffHoldMs(
                  stableEditDiffTransition,
                  effectiveMotionMode,
                );
                if (holdMs > 0) {
                  editDiffHoldMap.set(key, {
                    transition: stableEditDiffTransition,
                    nextSignature: `${nextAdd}:${nextDel}`,
                    expiresAt: now + holdMs,
                  });
                }
              }
            }
          }
        }
      }
    }
    prevIndicatorByKeyRef.current = nextIndicators;
    prevTitleByKeyRef.current = nextTitles;
    prevTagsByKeyRef.current = nextTagsMap;
    prevEditDiffByKeyRef.current = nextEditDiffMap;
    // 仅在编辑与保存完全落定且 prevTitleByKeyRef 已同步为新标题后，再释放行内编辑抑制键（P0-2）。
    if (!editingSession && !savingRenameSessionId && suppressedTitleKeys.size > 0) {
      suppressedTitleKeys.clear();
    }

    if (transientHoldTimerRef.current !== null) {
      clearTimeout(transientHoldTimerRef.current);
      transientHoldTimerRef.current = null;
    }
    let earliestExpiry = Infinity;
    for (const [key, entry] of spineHoldMap) {
      if (entry.expiresAt <= now) spineHoldMap.delete(key);
      else if (entry.expiresAt < earliestExpiry) earliestExpiry = entry.expiresAt;
    }
    for (const [key, entry] of titleHoldMap) {
      if (entry.expiresAt <= now) titleHoldMap.delete(key);
      else if (entry.expiresAt < earliestExpiry) earliestExpiry = entry.expiresAt;
    }
    for (const [key, entry] of tagHoldMap) {
      if (entry.expiresAt <= now) tagHoldMap.delete(key);
      else if (entry.expiresAt < earliestExpiry) earliestExpiry = entry.expiresAt;
    }
    for (const [key, entry] of editDiffHoldMap) {
      if (entry.expiresAt <= now) editDiffHoldMap.delete(key);
      else if (entry.expiresAt < earliestExpiry) earliestExpiry = entry.expiresAt;
    }
    if (Number.isFinite(earliestExpiry)) {
      const waitMs = Math.max(16, earliestExpiry - now);
      transientHoldTimerRef.current = setTimeout(() => {
        transientHoldTimerRef.current = null;
        setTransientHoldTick((tick) => tick + 1);
      }, waitMs);
    }
  }, [
    contextResetKey,
    editDiffTransitionByKey,
    editingSession,
    effectiveMotionMode,
    effectiveNodeIdBySessionId,
    savingRenameSessionId,
    sections,
    tagTransitionByKey,
    transientHoldTick,
  ]);

  React.useEffect(() => {
    const activeScopedKey = activeSessionId
      ? activeSessionKey?.nodeId
        ? makeScopedSessionKey(activeSessionKey.nodeId, activeSessionId)
        : effectiveNodeIdBySessionId[activeSessionId]
          ? makeScopedSessionKey(effectiveNodeIdBySessionId[activeSessionId], activeSessionId)
          : activeSessionId
      : null;

    setCachedRunningExtSubagentKeys((prev) => {
      if (
        prev.size === 0 &&
        !(activeScopedKey && activeSessionHasRunningExternalSubagent && syncedActiveTurnRunning)
      ) {
        return prev;
      }
      const runningScopedKeys = new Set<string>();
      for (const sec of sections) {
        for (const item of sec.items) {
          if (item.session.turnStatus === 'TURN_STATUS_RUNNING') {
            const nid = item.nodeId || effectiveNodeIdBySessionId[item.session.sessionId] || '';
            const k =
              item.scopedKey ||
              (nid ? makeScopedSessionKey(nid, item.session.sessionId) : item.session.sessionId);
            runningScopedKeys.add(k);
          }
        }
      }
      let next: Set<string> | null = null;
      for (const key of prev) {
        if (!runningScopedKeys.has(key)) {
          next ??= new Set(prev);
          next.delete(key);
        }
      }
      if (activeScopedKey) {
        if (activeSessionHasRunningExternalSubagent && syncedActiveTurnRunning) {
          if (!(next ?? prev).has(activeScopedKey)) {
            next ??= new Set(prev);
            next.add(activeScopedKey);
          }
        } else if (!activeSessionHasRunningExternalSubagent && (next ?? prev).has(activeScopedKey)) {
          next ??= new Set(prev);
          next.delete(activeScopedKey);
        }
      }
      if (!next) return prev;
      return next.size === 0 ? EMPTY_RUNNING_EXT_SUBAGENT_KEYS : next;
    });
  }, [
    activeSessionHasRunningExternalSubagent,
    activeSessionId,
    activeSessionKey,
    contextResetKey,
    effectiveNodeIdBySessionId,
    sections,
    syncedActiveTurnRunning,
  ]);

  React.useEffect(() => {
    return () => {
      if (transientHoldTimerRef.current !== null) {
        clearTimeout(transientHoldTimerRef.current);
        transientHoldTimerRef.current = null;
      }
    };
  }, []);

  // 拖拽项目/工作区分组头期间临时折叠被拖分组的子行，让占位槽保持紧凑单行便于跨组拖放，松手或取消自动复原。
  const effectiveCollapsedGroups = React.useMemo<
    Readonly<Partial<Record<SidebarSectionId, boolean>>>
  >(() => {
    if (!dragReorder.draggingSectionId) return collapsedGroups;
    if (collapsedGroups[dragReorder.draggingSectionId]) return collapsedGroups;
    return { ...collapsedGroups, [dragReorder.draggingSectionId]: true };
  }, [collapsedGroups, dragReorder.draggingSectionId]);

  const flatLayout = React.useMemo(
    () =>
      flattenSidebarSectionsToVirtualRows(
        sections,
        effectiveCollapsedGroups,
        effectiveNodeIdBySessionId,
        {
          groupDisplayLimit: sidebarViewMode === 'workspace' ? sidebarWorkspaceGroupLimit : 0,
          expandedGroupCounts,
          bypassGroupLimit: hasQuery,
          hasMoreRemoteSessions: !hasQuery && hasMoreRemoteSessions,
          loadingMoreRemoteSessions: !hasQuery && loadingMoreRemoteSessions,
          loadedRemoteSessionCount,
          totalRemoteSessionCount,
        },
      ),
    [
      effectiveCollapsedGroups,
      effectiveNodeIdBySessionId,
      expandedGroupCounts,
      hasMoreRemoteSessions,
      hasQuery,
      loadedRemoteSessionCount,
      loadingMoreRemoteSessions,
      sections,
      sidebarViewMode,
      sidebarWorkspaceGroupLimit,
      totalRemoteSessionCount,
    ],
  );
  flatLayoutForDragRef.current = flatLayout;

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
      const agentBrandId = resolveAiBrandId({
        brand: agentDisplay.agentIconKey,
        providerId: agentDisplay.agentProviderId,
        harnessKind: row.item.session.harnessKind,
      });
      map.set(row.scopedKey, {
        nodeId: sessionNodeId,
        deviceAlias,
        deviceColorToken: ownerDevice?.colorToken,
        deviceOffline,
        deviceReconnecting,
        agentBrandId,
        agentProviderId: agentDisplay.agentProviderId,
        agentIconKey: agentDisplay.agentIconKey,
        agentLabel: agentDisplay.agentLabel,
      });
    }
    return map;
  }, [devicesById, flatLayout.rows, harnesses, localDeviceFallbackTitle]);

  const rowStaticStrings = React.useMemo<SidebarRowStaticStrings>(
    () => buildSidebarRowStaticStrings(t),
    [t],
  );

  const contextMenuScopedKey = React.useMemo<string | null>(() => {
    if (!contextMenuAnchor) return null;
    const sid = contextMenuAnchor.session.sessionId;
    const nid = contextMenuAnchor.nodeId || effectiveNodeIdBySessionId[sid];
    return nid ? makeScopedSessionKey(nid, sid) : sid;
  }, [contextMenuAnchor, effectiveNodeIdBySessionId]);

  const handleCloseContextMenu = React.useCallback(() => {
    setContextMenuAnchor(null);
  }, []);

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

  React.useEffect(() => {
    hoverPlate.hide();
  }, [collapsedGroups, hoverPlate.hide, sections.length, selectedFilterRepoId, sidebarKindFilter, sidebarQuery, sidebarViewMode]);

  return (
    <div
      data-slot="project-tree-shell"
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      {/* 尚无已置顶对话时，拖拽未置顶会话以零弹跳 VelvetCollapse（0fr ↔ 1fr）在列表上方丝绒展开落槽，将下方列表整体平滑下移腾出空间 */}
      <VelvetCollapse
        open={dragReorder.showEmptyPinDropZone}
        dataSlot="sidebar-pin-drop-collapse"
        className="pointer-events-none shrink-0"
      >
        <div className={cn('px-2.5 pt-2 pb-0.5', className)}>
          <div
            ref={dragReorder.emptyPinDropZoneRef}
            data-slot="sidebar-pin-drop-zone"
            data-armed={dragReorder.emptyPinDropZoneArmed ? 'true' : 'false'}
            aria-label={
              dragReorder.emptyPinDropZoneArmed
                ? t('sidebar.projectTree.dragPinDropArmed')
                : t('sidebar.projectTree.dragPinDropReady')
            }
            className={cn(
              'flex h-11 items-center justify-center gap-1.5 rounded-lg border border-dashed px-3 text-[12px] font-medium transition-[border-color,background-color,color] duration-150 ease-out',
              dragReorder.emptyPinDropZoneArmed
                ? 'border-emphasis bg-emphasis/[0.10] text-emphasis'
                : 'border-border/90 bg-sidebar-accent/35 text-muted-foreground',
            )}
          >
            <Pin className="size-3.5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
            <span>
              {dragReorder.emptyPinDropZoneArmed
                ? t('sidebar.projectTree.dragPinDropArmed')
                : t('sidebar.projectTree.dragPinDropReady')}
            </span>
          </div>
        </div>
      </VelvetCollapse>

      <div
        ref={listRef}
        data-slot="project-tree"
        data-view-mode={
          sidebarViewMode === 'workspace'
            ? 'workspace-grouped'
            : sidebarViewMode === 'free'
              ? 'free-only'
              : 'status-three-tier-v2'
        }
        data-reordering={dragReorder.isDragging ? 'true' : undefined}
        onPointerDown={dragReorder.handlePointerDown}
        onClickCapture={dragReorder.handleClickCapture}
        onKeyDown={dragReorder.handleKeyDown}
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
            remoteSearchLoading ? (
              <div className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin text-emphasis" strokeWidth={1.75} aria-hidden="true" />
                <span>{t('sidebar.projectTree.remoteSearching')}</span>
              </div>
            ) : (
              <>{t('sidebar.projectTree.emptySearch', { query: trimmedSidebarQuery })}</>
            )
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
          ) : sidebarViewMode === 'free' ? (
            <div className="space-y-2">
              <div>{t('sidebar.projectTree.emptyFreeView')}</div>
              {hasMoreRemoteSessions ? (
                <button
                  type="button"
                  data-slot="sidebar-list-load-more"
                  disabled={loadingMoreRemoteSessions}
                  onClick={handleLoadMoreRemoteSessions}
                  className="inline-flex items-center gap-1.5 text-[12px] font-medium text-emphasis underline-offset-4 hover:underline cursor-pointer disabled:cursor-wait disabled:opacity-60"
                >
                  {loadingMoreRemoteSessions ? (
                    <>
                      <Loader2 className="size-3 animate-spin" strokeWidth={1.75} aria-hidden="true" />
                      <span>{t('sidebar.projectTree.listLoadingMore')}</span>
                    </>
                  ) : (
                    <span>{t('sidebar.projectTree.listLoadMore')}</span>
                  )}
                </button>
              ) : null}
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
          sidebarViewMode={sidebarViewMode}
          collapsedGroups={effectiveCollapsedGroups}
          contextResetKey={contextResetKey}
          resolvedMotionMode={resolvedMotionMode}
          isWindowVisible={isWindowVisible}
          isSidebarDragging={isSidebarDragging}
          isDragReordering={dragReorder.isDragging}
          draggingRowKey={dragReorder.draggingRowKey}
          suppressFlipRowKey={dragReorder.suppressFlipRowKey}
          draggingSectionId={dragReorder.draggingSectionId}
          dragIntent={dragReorder.dragIntent}
          activeSessionId={activeSessionId}
          activeSessionKey={activeSessionKey}
          activeSessionScopedKey={activeSessionScopedKey}
          activeItemOffsetTop={activeItemOffsetTop}
          suppressActivePlate={suppressActivePlate}
          editingSession={editingSession}
          savingRenameSessionId={savingRenameSessionId}
          kbFocusedSessionKeyRef={kbFocusedSessionKeyRef}
          kbFocusedSessionKey={kbFocusedSessionKey}
          contextMenuScopedKey={contextMenuScopedKey}
          exitingSpineToneByKey={exitingSpineToneByKey}
          titleSwapFromByKey={titleSwapFromByKey}
          tagTransitionByKey={tagTransitionByKey}
          editDiffTransitionByKey={editDiffTransitionByKey}
          rowMetaByKey={rowMetaByKey}
          rowStaticStrings={rowStaticStrings}
          bgBrowserControlBySession={bgBrowserControlBySession}
          runningBgTaskIndex={runningBgTaskIndex}
          allowDefaultBgTaskFallback={devices.length === 0}
          syncedActiveForegroundPhase={syncedActiveForegroundPhase}
          activeSessionHasRunningExternalSubagent={activeSessionHasRunningExternalSubagent}
          cachedRunningExtSubagentKeys={cachedRunningExtSubagentKeys}
          showDeviceBadge={showDeviceBadge}
          devicesById={devicesById}
          hoverCardDisabled={hoverCardDisabled}
          archiveSupported={archiveSupported}
          earlierGroupArchiving={earlierGroupArchiving}
          hasMoreRemoteSessions={!hasQuery && hasMoreRemoteSessions}
          loadingMoreRemoteSessions={!hasQuery && loadingMoreRemoteSessions}
          statusCounts={statusCounts}
          isSessionArchiving={isSessionArchiving}
          toggleGroupCollapsed={toggleGroupCollapsed}
          onLoadMoreInGroup={handleLoadMoreInGroup}
          onLoadMoreRemoteSessions={handleLoadMoreRemoteSessions}
          onNewChatInWorkspace={handleNewChatInWorkspace}
          onArchiveEarlier={handleArchiveEarlier}
          onMarkAllUnreadRead={handleMarkAllUnreadRead}
          onCloseContextMenu={handleCloseContextMenu}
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
        onClose={handleCloseContextMenu}
        onOverlayLockChange={setMenuOverlayLocked}
      />
      <SidebarDragOverlay
        session={dragReorder.activeDrag}
        pointerBridgeRef={dragReorder.pointerBridgeRef}
        resolvedMotionMode={resolvedMotionMode}
        isWindowVisible={isWindowVisible}
      />
      </div>
    </div>
  );
};
ProjectTree.displayName = 'ProjectTree';

// ==============================
// 私有隔离虚拟视窗组件（非阻塞滚动调度、零同步回流与单点操作区，P1-01 / P1-02 / BUG 0191）
// ==============================

interface PrecomputedSidebarRowMeta {
  readonly nodeId?: string;
  readonly deviceAlias?: string;
  readonly deviceColorToken?: import('@shared/types/index').DeviceColorId;
  readonly deviceOffline: boolean;
  readonly deviceReconnecting: boolean;
  readonly agentBrandId: AiBrandId | null;
  readonly agentProviderId?: string;
  readonly agentIconKey?: string;
  readonly agentLabel: string;
}

interface SidebarVirtualViewportProps {
  readonly listRef: React.RefObject<HTMLDivElement | null>;
  readonly hoverPlate: ReturnType<typeof useHoverPlate>;
  readonly flatLayout: FlattenedSidebarVirtualLayout;
  readonly sections: readonly SidebarStatusSection[];
  readonly sidebarViewMode: ReturnType<typeof useUiStore.getState>['sidebarViewMode'];
  readonly collapsedGroups: Readonly<Partial<Record<SidebarSectionId, boolean>>>;
  readonly contextResetKey: string;
  readonly resolvedMotionMode: ReturnType<typeof useUiStore.getState>['resolvedMotionMode'];
  readonly isWindowVisible: boolean;
  readonly isSidebarDragging: boolean;
  readonly isDragReordering: boolean;
  readonly draggingRowKey: string | null;
  readonly suppressFlipRowKey: string | null;
  readonly draggingSectionId: SidebarSectionId | null;
  readonly dragIntent: SidebarSessionDragIntent | 'reorder-workspace' | null;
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
  readonly kbFocusedSessionKey: string | null;
  readonly contextMenuScopedKey: string | null;
  readonly exitingSpineToneByKey: ReadonlyMap<string, StatusSpineTone>;
  readonly titleSwapFromByKey: ReadonlyMap<string, string>;
  readonly tagTransitionByKey: ReadonlyMap<string, SidebarTagTransition>;
  readonly editDiffTransitionByKey: ReadonlyMap<string, SidebarEditDiffTransition>;
  readonly rowMetaByKey: ReadonlyMap<string, PrecomputedSidebarRowMeta>;
  readonly rowStaticStrings: SidebarRowStaticStrings;
  readonly bgBrowserControlBySession: ReadonlyMap<string, SidebarBackgroundBrowserControlState>;
  readonly runningBgTaskIndex: SidebarRunningBgTaskIndex;
  readonly allowDefaultBgTaskFallback: boolean;
  readonly syncedActiveForegroundPhase: SessionSummary__Output['foregroundPhase'] | null;
  readonly activeSessionHasRunningExternalSubagent: boolean;
  readonly cachedRunningExtSubagentKeys: ReadonlySet<string>;
  readonly showDeviceBadge: boolean;
  readonly devicesById: ConnectionStoreState['devicesById'];
  readonly hoverCardDisabled: boolean;
  readonly archiveSupported: boolean;
  readonly earlierGroupArchiving: boolean;
  readonly hasMoreRemoteSessions: boolean;
  readonly loadingMoreRemoteSessions: boolean;
  readonly statusCounts: {
    readonly approval: number;
    readonly running: number;
    readonly failed: number;
    readonly unread: number;
  };
  readonly isSessionArchiving: (sid: string, nid?: string) => boolean;
  readonly toggleGroupCollapsed: (groupId: SidebarSectionId) => void;
  readonly onLoadMoreInGroup: (sectionId: SidebarSectionId) => void;
  readonly onLoadMoreRemoteSessions: () => void;
  readonly onNewChatInWorkspace: (
    event: React.MouseEvent,
    preset: WorkspacePreset__Output,
    workspaceNodeId?: string,
  ) => void;
  readonly onArchiveEarlier: (items: readonly SidebarStatusSessionItem[]) => void;
  readonly onMarkAllUnreadRead: (
    event: React.MouseEvent,
    items: readonly SidebarStatusSessionItem[],
  ) => void;
  readonly onCloseContextMenu: () => void;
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
  sidebarViewMode,
  collapsedGroups,
  contextResetKey,
  resolvedMotionMode,
  isWindowVisible,
  isSidebarDragging,
  isDragReordering,
  draggingRowKey,
  suppressFlipRowKey,
  draggingSectionId,
  dragIntent,
  activeSessionId,
  activeSessionKey,
  activeSessionScopedKey,
  activeItemOffsetTop,
  suppressActivePlate,
  editingSession,
  savingRenameSessionId,
  kbFocusedSessionKeyRef,
  kbFocusedSessionKey,
  contextMenuScopedKey,
  exitingSpineToneByKey,
  titleSwapFromByKey,
  tagTransitionByKey,
  editDiffTransitionByKey,
  rowMetaByKey,
  rowStaticStrings,
  bgBrowserControlBySession,
  runningBgTaskIndex,
  allowDefaultBgTaskFallback,
  syncedActiveForegroundPhase,
  activeSessionHasRunningExternalSubagent,
  cachedRunningExtSubagentKeys,
  showDeviceBadge,
  devicesById,
  hoverCardDisabled,
  archiveSupported,
  earlierGroupArchiving,
  hasMoreRemoteSessions,
  loadingMoreRemoteSessions,
  statusCounts,
  isSessionArchiving,
  toggleGroupCollapsed,
  onLoadMoreInGroup,
  onLoadMoreRemoteSessions,
  onNewChatInWorkspace,
  onArchiveEarlier,
  onMarkAllUnreadRead,
  onCloseContextMenu,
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
  const draggingRowKeyRef = React.useRef<string | null>(null);
  draggingRowKeyRef.current = draggingRowKey;
  const isDragReorderingRef = React.useRef(false);
  isDragReorderingRef.current = isDragReordering;
  const isScrollingRef = React.useRef(false);

  // 通过 ResizeObserver 缓存容器宽度并主动绑定 useHoverPlate 滚动监听（消除冷启动空列表异步挂载盲区与 .clientWidth 同步回流，BUG 0191）。
  const containerWidthRef = React.useRef(0);
  React.useEffect(() => {
    hoverPlate.ensureBound();
    const el = hoverPlate.containerRef.current;
    if (!el) return;
    const syncWidth = (width: number) => {
      if (width > 0) containerWidthRef.current = width;
    };
    syncWidth(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry && entry.contentRect.width > 0) {
        syncWidth(entry.contentRect.width);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [hoverPlate]);

  // 单点行尾快捷操作区状态：仅激活当前悬停 / 键盘聚焦 / 菜单展开的唯一 1 行，滚动期严格 0 挂载（BUG 0191）。
  const [hoveredRowKey, setHoveredRowKey] = React.useState<string | null>(null);
  const hoveredRowKeyRef = React.useRef<string | null>(null);
  hoveredRowKeyRef.current = hoveredRowKey;
  const contextMenuScopedKeyRef = React.useRef<string | null>(contextMenuScopedKey);
  contextMenuScopedKeyRef.current = contextMenuScopedKey;
  const onCloseContextMenuRef = React.useRef(onCloseContextMenu);
  onCloseContextMenuRef.current = onCloseContextMenu;
  const hasMoreRemoteRef = React.useRef(hasMoreRemoteSessions);
  hasMoreRemoteRef.current = hasMoreRemoteSessions;
  const loadingMoreRemoteRef = React.useRef(loadingMoreRemoteSessions);
  loadingMoreRemoteRef.current = loadingMoreRemoteSessions;
  const onLoadMoreRemoteRef = React.useRef(onLoadMoreRemoteSessions);
  onLoadMoreRemoteRef.current = onLoadMoreRemoteSessions;

  React.useEffect(() => {
    if (!isDragReordering) return;
    hoverPlate.hide();
    if (hoveredRowKeyRef.current !== null) {
      hoveredRowKeyRef.current = null;
      setHoveredRowKey(null);
    }
  }, [hoverPlate, isDragReordering]);

  React.useEffect(() => {
    const scrollEl = listRef.current;
    if (!scrollEl || typeof scrollEl.addEventListener !== 'function') return;
    const doc = scrollEl.ownerDocument;
    let resumeTimer: ReturnType<typeof setTimeout> | null = null;
    let lastPointer: { x: number; y: number } | null = null;
    let scrolling = false;

    const clearResumeTimer = () => {
      if (resumeTimer !== null) {
        clearTimeout(resumeTimer);
        resumeTimer = null;
      }
    };

    const restoreHoveredUnderPointer = (x: number, y: number) => {
      if (isDragReorderingRef.current) return;
      const container = hoverPlate.containerRef.current;
      if (!container || typeof doc?.elementFromPoint !== 'function') return;
      const hit = doc.elementFromPoint(x, y);
      if (!hit || !container.contains(hit)) return;
      const hitRow =
        hit instanceof Element
          ? hit.closest<HTMLElement>('[data-hover-row-key], [data-hover-session-key]')
          : null;
      const nextKey = hitRow?.dataset.hoverRowKey ?? hitRow?.dataset.hoverSessionKey ?? null;
      if (nextKey && hoveredRowKeyRef.current !== nextKey) {
        hoveredRowKeyRef.current = nextKey;
        setHoveredRowKey(nextKey);
      }
    };

    const onScroll = () => {
      scrolling = true;
      if (hoveredRowKeyRef.current !== null) {
        hoveredRowKeyRef.current = null;
        setHoveredRowKey(null);
      }
      if (contextMenuScopedKeyRef.current !== null) {
        onCloseContextMenuRef.current();
      }
      if (
        hasMoreRemoteRef.current &&
        !loadingMoreRemoteRef.current &&
        scrollEl.scrollHeight > scrollEl.clientHeight &&
        scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight <=
          SIDEBAR_INFINITE_SCROLL_THRESHOLD_PX
      ) {
        onLoadMoreRemoteRef.current();
      }
      clearResumeTimer();
      resumeTimer = setTimeout(() => {
        resumeTimer = null;
        scrolling = false;
        if (lastPointer) {
          restoreHoveredUnderPointer(lastPointer.x, lastPointer.y);
        }
      }, SCROLL_ACTIONS_RESUME_DELAY_MS);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      const prev = lastPointer;
      const next = { x: event.clientX, y: event.clientY };
      lastPointer = next;
      if (!scrolling) return;
      // 滚动前未记录过指针基准点时仅落盘基准坐标，防触控板首点微抖误唤醒操作区（BUG 0191 P1-2）。
      if (!prev || Math.hypot(next.x - prev.x, next.y - prev.y) < SCROLL_ACTIONS_WAKE_DISTANCE_PX) {
        return;
      }
      scrolling = false;
      clearResumeTimer();
      restoreHoveredUnderPointer(next.x, next.y);
    };

    scrollEl.addEventListener('scroll', onScroll, { passive: true });
    doc?.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
    return () => {
      clearResumeTimer();
      scrollEl.removeEventListener('scroll', onScroll);
      doc?.removeEventListener('pointermove', onPointerMove, { capture: true });
    };
  }, [hoverPlate.containerRef, listRef]);

  const handleHoverRowOffset = React.useCallback(
    (top: number, target: HTMLElement, scopedKey?: string) => {
      if (isDragReorderingRef.current) return;
      // 滚动静默期直接复用缓存宽度记录抑制目标：0 次 .clientWidth 读取、0 次强制同步回流、0 次 setState（BUG 0191）。
      const inScrollSilence =
        hoverPlate.isScrolling() ||
        hoverPlate.containerRef.current?.dataset?.scrolling === 'true';
      const cachedWidth = containerWidthRef.current;
      if (inScrollSilence) {
        if (cachedWidth > 0) {
          hoverPlate.moveToRect(0, top, cachedWidth, SIDEBAR_SESSION_ROW_HEIGHT_PX, target);
        } else {
          hoverPlate.moveTo(target);
        }
        return;
      }
      if (scopedKey && hoveredRowKeyRef.current !== scopedKey) {
        hoveredRowKeyRef.current = scopedKey;
        setHoveredRowKey(scopedKey);
      }
      const width =
        cachedWidth > 0
          ? cachedWidth
          : (containerWidthRef.current = hoverPlate.containerRef.current?.clientWidth ?? 0);
      if (width > 0) {
        hoverPlate.moveToRect(0, top, width, SIDEBAR_SESSION_ROW_HEIGHT_PX, target);
      } else {
        hoverPlate.moveTo(target);
      }
    },
    [hoverPlate],
  );

  const handleContainerMouseLeave = React.useCallback(() => {
    hoverPlate.hide();
    if (hoveredRowKeyRef.current !== null) {
      hoveredRowKeyRef.current = null;
      setHoveredRowKey(null);
    }
  }, [hoverPlate]);

  const handleHeaderMouseEnter = React.useCallback(() => {
    hoverPlate.hide();
    if (hoveredRowKeyRef.current !== null) {
      hoveredRowKeyRef.current = null;
      setHoveredRowKey(null);
    }
  }, [hoverPlate]);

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
      const dragKey = draggingRowKeyRef.current;
      if (dragKey) {
        const idx =
          layout.sessionRowIndexByKey.get(dragKey) ?? layout.sessionRowIndexById.get(dragKey);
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

  // BUG 0191：显式关闭 useFlushSync 解除每 56px 同步打断 120Hz 帧预算，并锁定 overscan: 10（缓冲 560px 且守住 < 45 行测试上限）；
  // 严禁开启 directDomUpdates（确定高度列表 0 渲染收益且强绑 ResizeObserver 属负优化）。
  const virtualizer = useVirtualizer({
    count: flatLayout.rows.length,
    getScrollElement,
    estimateSize,
    getItemKey,
    overscan: 10,
    useFlushSync: false,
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
    onWillAnimate: handleContainerMouseLeave,
    virtualCards: flatLayout.virtualCards,
    virtualHeaders: flatLayout.virtualHeaders,
    layoutOrderKey: flatLayout.orderSignature,
    scrollElementRef: listRef,
    isScrollingRef,
    dragSourceKey: suppressFlipRowKey,
    dragSourceSectionId: draggingSectionId,
    isDragReordering: isDragReordering || Boolean(suppressFlipRowKey),
  });

  // 拖拽工作区分组头导致临时折叠时锁定列表最小高度，防止浏览器钳制 scrollTop 引发分组向上瞬移。
  const latchedWorkspaceDragHeightRef = React.useRef<number>(0);
  const currentContentHeight = Math.max(virtualizer.getTotalSize(), flatLayout.totalHeight);
  if (draggingSectionId === null) {
    latchedWorkspaceDragHeightRef.current = currentContentHeight;
  } else if (currentContentHeight > latchedWorkspaceDragHeightRef.current) {
    latchedWorkspaceDragHeightRef.current = currentContentHeight;
  }
  const effectiveViewportHeight =
    draggingSectionId !== null
      ? Math.max(currentContentHeight, latchedWorkspaceDragHeightRef.current)
      : currentContentHeight;

  const isDraggingActiveRow = Boolean(
    isDragReordering &&
      draggingRowKey &&
      activeSessionScopedKey &&
      (draggingRowKey === activeSessionScopedKey ||
        draggingRowKey.endsWith(`::${activeSessionScopedKey}`)),
  );

  const activePlate = useSidebarActivePlate({
    containerRef: hoverPlate.containerRef,
    activeSessionId,
    activeSessionScopedKey,
    suppressPlate: suppressActivePlate || flatLayout.hasDuplicateSessionRows || isDraggingActiveRow,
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
      onMouseLeave={handleContainerMouseLeave}
      style={{ height: `${effectiveViewportHeight}px` }}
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
          const { section, hasApproval, hasFailed, hasRunning, hasUnread } = flatRow;
          const isWorkspaceSection = section.kind === 'workspace';
          const isFallbackSection = section.kind === 'fallback';
          const collapsible =
            isWorkspaceSection ||
            isFallbackSection ||
            section.id === 'attention' ||
            section.id === 'running' ||
            section.id === 'completed_unread' ||
            section.id === 'earlier';
          const isCollapsed = Boolean(collapsedGroups[section.id]);
          const wsOwnerDevice =
            isWorkspaceSection && showDeviceBadge && section.workspaceNodeId
              ? devicesById[section.workspaceNodeId]
              : undefined;
          const wsDeviceTone = wsOwnerDevice
            ? resolveDeviceColorTone(wsOwnerDevice.colorToken)
            : null;

          const isWorkspaceDraggable = sidebarViewMode === 'workspace' && sections.length > 1;
          const isSectionDragSource = draggingSectionId === section.id;

          const leadingIcon = renderSidebarSectionLeadingIcon(section, {
            hasApproval,
            hasFailed,
          });

          return (
            <div
              key={flatRow.key}
              data-index={virtualRow.index}
              aria-label={section.label}
              data-slot="sidebar-status-section"
              data-status-group={section.id}
              data-section-kind={section.kind ?? 'status'}
              data-sidebar-draggable={isWorkspaceDraggable ? 'workspace' : undefined}
              data-sidebar-drag-source={isSectionDragSource ? 'true' : undefined}
              onMouseEnter={handleHeaderMouseEnter}
              style={flatRow.slotStyle}
              className="absolute top-0 left-0 right-0 z-[2]"
            >
              <div data-slot="sidebar-section-motion">
                {flatRow.hasLeadingDivider ? (
                  <div
                    data-slot="sidebar-zone-divider"
                    data-divider-between={flatRow.dividerBetween ?? undefined}
                    role="separator"
                    aria-orientation="horizontal"
                    className="pointer-events-none flex h-[18px] items-center px-2 select-none"
                  >
                    <span
                      data-slot="sidebar-zone-divider-line"
                      aria-hidden="true"
                      className="verdor-sidebar-zone-divider-line"
                    />
                  </div>
                ) : null}

                <div
                  data-slot="sidebar-section-header"
                className="group/ws-header flex h-[22px] items-center justify-between gap-1.5 px-2 text-[11px] font-medium text-muted-foreground select-none"
              >
                {collapsible ? (
                  <button
                    type="button"
                    onClick={() => toggleGroupCollapsed(section.id)}
                    className="inline-flex min-w-0 flex-1 items-center gap-1.5 text-left text-muted-foreground tx-fast cursor-pointer hover:text-foreground"
                    aria-expanded={!isCollapsed}
                  >
                    {leadingIcon}
                    <span className="truncate">{section.label}</span>
                    {wsDeviceTone ? (
                      <span
                        aria-hidden="true"
                        style={{ backgroundColor: wsDeviceTone.dotColor }}
                        className="size-[5px] shrink-0 rounded-full opacity-85"
                      />
                    ) : null}
                  </button>
                ) : (
                  <span className="inline-flex min-w-0 flex-1 items-center gap-1.5">
                    {leadingIcon}
                    <span className="truncate">{section.label}</span>
                  </span>
                )}

                <div className="flex shrink-0 items-center gap-1">
                  {isWorkspaceSection && section.workspacePreset ? (
                    <button
                      type="button"
                      data-slot="sidebar-workspace-new-chat"
                      data-workspace-id={section.workspacePreset.workspaceId}
                      onClick={(event) =>
                        onNewChatInWorkspace(
                          event,
                          section.workspacePreset!,
                          section.workspaceNodeId,
                        )
                      }
                      title={t('sidebar.projectTree.newChatInWorkspace', {
                        name: section.label,
                      })}
                      aria-label={t('sidebar.projectTree.newChatInWorkspace', {
                        name: section.label,
                      })}
                      className="flex size-5 items-center justify-center rounded-sm text-muted-foreground opacity-0 tx-fast cursor-pointer group-hover/ws-header:opacity-100 hover:bg-sidebar-accent hover:text-foreground focus-visible:opacity-100"
                    >
                      <Plus className="size-3.5" strokeWidth={1.85} aria-hidden="true" />
                    </button>
                  ) : null}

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
                  ) : isWorkspaceSection || isFallbackSection ? (
                    <span className="inline-flex items-center gap-1">
                      <span className="inline-flex items-center gap-0.5" aria-hidden="true">
                        {hasApproval ? (
                          <span className="size-1.5 rounded-full bg-[var(--verdor-amber)]" />
                        ) : null}
                        {hasFailed ? (
                          <span className="size-1.5 rounded-full bg-destructive" />
                        ) : null}
                        {hasRunning ? (
                          <span className="size-1.5 rounded-full bg-primary dot-running" />
                        ) : null}
                        {hasUnread ? (
                          <span className="size-1.5 rounded-full bg-[var(--verdor-done)]" />
                        ) : null}
                      </span>
                      <span className="font-mono text-[10.5px] tabular opacity-75">
                        {section.items.length}
                      </span>
                    </span>
                  ) : (
                    <span className="font-mono text-[10.5px] tabular opacity-75">
                      {section.items.length}
                    </span>
                  )}

                  {collapsible ? (
                    <button
                      type="button"
                      data-slot="sidebar-section-collapse-btn"
                      data-no-sidebar-drag="true"
                      tabIndex={-1}
                      aria-hidden="true"
                      onClick={() => toggleGroupCollapsed(section.id)}
                      className="inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground/75 tx-fast cursor-pointer group-hover/ws-header:text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                    >
                      <ChevronDown
                        className={cn(
                          'size-3 shrink-0 tx-fast',
                          isCollapsed && '-rotate-90',
                        )}
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                    </button>
                  ) : null}
                </div>
              </div>
              </div>
            </div>
          );
        }

        if (flatRow.kind === 'group_load_more') {
          return (
            <div
              key={flatRow.key}
              data-index={virtualRow.index}
              data-slot="sidebar-group-load-more-slot"
              onMouseEnter={handleHeaderMouseEnter}
              style={flatRow.slotStyle}
              className="absolute top-0 left-0 right-0 z-[2] flex h-[30px] items-center px-1"
            >
              <button
                type="button"
                data-slot="sidebar-group-load-more"
                data-section-id={flatRow.sectionId}
                data-remaining={flatRow.remainingCount}
                data-next-batch={flatRow.nextBatchCount}
                title={t('sidebar.projectTree.groupLoadMoreTitle', {
                  batch: flatRow.nextBatchCount,
                })}
                onClick={() => onLoadMoreInGroup(flatRow.sectionId)}
                className="inline-flex h-[26px] w-full items-center justify-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-muted-foreground/85 tx-fast cursor-pointer select-none hover:bg-sidebar-accent/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <ChevronDown className="size-3 shrink-0 opacity-80" strokeWidth={1.75} aria-hidden="true" />
                <span className="truncate">
                  {t('sidebar.projectTree.groupLoadMore', {
                    remaining: flatRow.remainingCount,
                  })}
                </span>
              </button>
            </div>
          );
        }

        if (flatRow.kind === 'list_load_more') {
          return (
            <div
              key={flatRow.key}
              data-index={virtualRow.index}
              data-slot="sidebar-list-load-more-slot"
              onMouseEnter={handleHeaderMouseEnter}
              style={flatRow.slotStyle}
              className="absolute top-0 left-0 right-0 z-[2] flex h-[36px] items-center justify-center px-1 pt-1.5"
            >
              {flatRow.loading ? (
                <div
                  data-slot="sidebar-list-loading-more"
                  className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground select-none"
                >
                  <Loader2 className="size-3 animate-spin text-emphasis" strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('sidebar.projectTree.listLoadingMore')}</span>
                </div>
              ) : (
                <button
                  type="button"
                  data-slot="sidebar-list-load-more"
                  onClick={onLoadMoreRemoteSessions}
                  className="inline-flex h-[28px] w-full items-center justify-center gap-1.5 rounded-md px-2 text-[11.5px] font-medium text-muted-foreground/85 tx-fast cursor-pointer select-none hover:bg-sidebar-accent/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <ChevronDown className="size-3 shrink-0 opacity-80" strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('sidebar.projectTree.listLoadMore')}</span>
                  {flatRow.totalCount > flatRow.loadedCount ? (
                    <span className="font-mono text-[10.5px] tabular opacity-70">
                      {flatRow.loadedCount}/{flatRow.totalCount}
                    </span>
                  ) : null}
                </button>
              )}
            </div>
          );
        }

        const {
          item,
          sectionId,
          sectionIndex,
          scopedKey,
          rowKey,
          rowMountBadgeLabel,
          rowMountBadgeKind,
        } = flatRow;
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
        const hasRunningSessionBgTask =
          runningBgTaskIndex.scopedKeys.has(scopedKey) ||
          (sessionNodeId ? runningBgTaskIndex.scopedKeys.has(`${sessionNodeId}::${sid}`) : false) ||
          ((!sessionNodeId || allowDefaultBgTaskFallback) &&
            runningBgTaskIndex.defaultSessionIds.has(sid));
        const hasRunningExtSubagent = isActive
          ? activeSessionHasRunningExternalSubagent
          : item.session.turnStatus === 'TURN_STATUS_RUNNING' &&
            cachedRunningExtSubagentKeys.has(scopedKey);
        const effectiveRowFgPhase =
          isActive &&
          syncedActiveForegroundPhase &&
          syncedActiveForegroundPhase !== 'SESSION_FOREGROUND_PHASE_UNSPECIFIED'
            ? syncedActiveForegroundPhase
            : item.session.foregroundPhase;
        const isSessionWaitingAsync =
          effectiveRowFgPhase === 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC' ||
          String(effectiveRowFgPhase ?? '') === '4';
        const hasBackgroundTaskRunning =
          isSessionWaitingAsync ||
          item.activeSubSessionCount > 0 ||
          hasRunningSessionBgTask ||
          hasRunningExtSubagent;
        const exitingSpineTone = exitingSpineToneByKey.get(scopedKey) ?? null;
        const titleSwapFrom = titleSwapFromByKey.get(scopedKey) ?? null;
        const tagTransition = tagTransitionByKey.get(scopedKey) ?? null;
        const editDiffTransition = editDiffTransitionByKey.get(scopedKey) ?? null;
        const isMenuOpenOnRow = contextMenuScopedKey === scopedKey;
        const isRowDragSource = Boolean(draggingRowKey && draggingRowKey === rowKey);
        const hoverActionsMounted =
          !isDragReordering &&
          !isArchiving &&
          !isEditing &&
          (hoveredRowKey === rowKey || kbFocusedSessionKey === rowKey || isMenuOpenOnRow);

        return (
          <div
            key={flatRow.key}
            data-index={virtualRow.index}
            data-slot="sidebar-virtual-slot"
            style={flatRow.slotStyle}
            className="absolute top-0 left-0 right-0 z-[2]"
          >
            <SidebarSessionRow
              session={item.session}
              sectionId={sectionId}
              sectionIndex={sectionIndex}
              scopedKey={scopedKey}
              rowKey={rowKey}
              virtualTop={flatRow.top}
              displayTitle={item.displayTitle}
              titleSwapFrom={titleSwapFrom}
              tagTransition={tagTransition}
              editDiffAdditions={item.session.editDiff?.additions ?? 0}
              editDiffDeletions={item.session.editDiff?.deletions ?? 0}
              editDiffFiles={item.session.editDiff?.filesChanged ?? 0}
              editDiffTransition={editDiffTransition}
              indicator={item.indicator}
              exitingSpineTone={exitingSpineTone}
              useFloatingActivePlate={activePlate.plateReady && !flatLayout.hasDuplicateSessionRows}
              isPinned={item.isPinned}
              mountBadgeLabel={rowMountBadgeLabel}
              mountBadgeKind={rowMountBadgeKind}
              activeSubSessionCount={item.activeSubSessionCount}
              relativeTimeLabel={item.relativeTimeLabel}
              isActive={isActive}
              isArchiving={isArchiving}
              isEditing={isEditing}
              editingInitialTitle={isEditing && editingSession ? editingSession.initialTitle : ''}
              isSavingRename={savingRenameSessionId === sid}
              bgBrowserControlState={bgBrowserControlState}
              effectiveForegroundPhase={effectiveRowFgPhase}
              hasBackgroundTaskRunning={hasBackgroundTaskRunning}
              nodeId={sessionNodeId}
              deviceAlias={meta?.deviceAlias}
              deviceColorToken={meta?.deviceColorToken}
              showDeviceBadge={showDeviceBadge}
              deviceOffline={meta?.deviceOffline ?? false}
              deviceReconnecting={meta?.deviceReconnecting ?? false}
              hoverCardDisabled={hoverCardDisabled}
              agentBrandId={meta?.agentBrandId}
              agentProviderId={meta?.agentProviderId}
              agentIconKey={meta?.agentIconKey}
              agentLabel={meta?.agentLabel}
              hoverActionsMounted={hoverActionsMounted}
              actionsActive={isMenuOpenOnRow}
              isDragSource={isRowDragSource}
              dragSourceUnpinning={isRowDragSource && dragIntent === 'unpin'}
              strings={rowStaticStrings}
              onHoverTarget={hoverPlate.moveTo}
              onHoverRowOffset={handleHoverRowOffset}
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
