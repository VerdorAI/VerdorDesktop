/**
 * `[Renderer]` 侧边栏对话置顶/跨区拖拽与项目分组实体淡化拖拽编排 Hook。
 *
 * @remarks
 * - **双视图完整覆盖**：
 *   - 「状态 / 对话」视图：支持「已置顶」组内拖拽重排、未置顶对话拖入「已置顶」（含空置顶时的顶部落槽）按落点直接置顶、
 *     以及已置顶对话拖出置顶区自动取消置顶；
 *   - 「分组（分项目）」视图：支持拖拽工作区/兜底分组头调整项目分组展示顺序（拖起时临时折叠被拖分组子行，
 *     松手或取消自动复原展开态），并支持各分组内置顶对话重排及跨区置顶/取消置顶；
 * - **零干扰点击/双击与无障碍键盘**：严格采用 `5px` 激活阈值并在松手后短窗吞掉合成 `click`，
 *   完整保留单击切换会话、双击行内重命名、分组头点击折叠与右键菜单；同时提供 `Alt + ↑/↓` 键盘重排路径。
 */

import * as React from 'react';
import { LABEL_DRAG_THRESHOLD_PX } from '@/components/label-drag/physics';
import { resolveEffectiveMotionMode } from '@/lib/motion';
import { useUiStore, type SidebarViewMode } from '@/stores/ui.store';
import type {
  FlattenedSidebarVirtualLayout,
  SidebarSectionId,
  SidebarStatusSection,
} from './ProjectTree';
import type { SidebarDragOverlaySession } from './SidebarDragOverlay';
import {
  computeStatusPinnedDropTarget,
  computeWorkspaceSectionPinnedDropTarget,
  computeWorkspaceSectionReorderTarget,
  mergeVisiblePinnedOrder,
  mergeVisibleWorkspaceOrder,
  sanitizeSidebarDragClone,
  type SidebarPinnedRowGeometry,
  type SidebarSectionGeometry,
  type SidebarSessionDragIntent,
} from './sidebarDragHelpers';

// ==============================
// 导出 Hook 输入与返回契约
// ==============================

/** 跨区置顶或取消置顶提交载荷。 */
export interface SidebarCrossZonePinCommit {
  readonly sessionId: string;
  readonly nodeId?: string;
  readonly scopedKey: string;
  readonly nextPinned: boolean;
  readonly nextPinnedIds: readonly string[];
}

/** {@link useSidebarDragReorder} 配置参数。 */
export interface UseSidebarDragReorderOptions {
  readonly listRef: React.RefObject<HTMLDivElement | null>;
  /** 指向最新侧栏分组数组的只读 Ref（由宿主在渲染中同步写入，解除与预览态的求值环）。 */
  readonly sectionsRef: React.RefObject<readonly SidebarStatusSection[]>;
  /** 指向最新拍平虚拟布局的只读 Ref（由宿主在渲染中同步写入）。 */
  readonly flatLayoutRef: React.RefObject<FlattenedSidebarVirtualLayout>;
  readonly sidebarViewMode: SidebarViewMode;
  /** 上下文重置键（切换节点/筛选/搜索词时立即安全中止在途拖拽）。 */
  readonly contextResetKey?: string;
  readonly pinnedSessionIds: readonly string[];
  readonly sidebarWorkspaceOrder: readonly string[];
  readonly disabled: boolean;
  readonly onDragActivate?: () => void;
  readonly onCommitPinnedReorder: (nextPinnedIds: readonly string[]) => void;
  readonly onCommitCrossZonePin: (payload: SidebarCrossZonePinCommit) => void;
  readonly onCommitWorkspaceReorder: (nextWorkspaceOrder: readonly string[]) => void;
}

/** {@link useSidebarDragReorder} 返回状态与容器事件处理器。 */
export interface SidebarDragReorderHandle {
  readonly activeDrag: SidebarDragOverlaySession | null;
  readonly pointerBridgeRef: React.MutableRefObject<((x: number, y: number) => void) | null>;
  readonly isDragging: boolean;
  readonly draggingRowKey: string | null;
  /** 拖拽松手结算期间仍需抑制 FLIP 的行键，防止幽灵归位与实体反向双飞冲突。 */
  readonly suppressFlipRowKey: string | null;
  readonly draggingSectionId: SidebarSectionId | null;
  readonly dragIntent: SidebarSessionDragIntent | 'reorder-workspace' | null;
  readonly showEmptyPinDropZone: boolean;
  readonly emptyPinDropZoneArmed: boolean;
  readonly emptyPinDropZoneRef: React.RefObject<HTMLDivElement | null>;
  readonly livePinnedPreviewIds: readonly string[] | null;
  readonly livePinOverrides: Readonly<Record<string, boolean>> | null;
  readonly liveWorkspaceOrderPreview: readonly string[] | null;
  readonly handlePointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
  readonly handleClickCapture: (event: React.MouseEvent<HTMLDivElement>) => void;
  readonly handleKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => void;
}

// ==============================
// 私有常量与 DOM 几何辅助
// ==============================

const DRAG_CLICK_SUPPRESS_MS = 260;
const AUTO_SCROLL_EDGE_PX = 38;
const AUTO_SCROLL_MAX_SPEED_PX = 11;
const SETTLE_DURATION_FULL_MS = 200;
const SETTLE_DURATION_REDUCED_MS = 115;

const DRAG_IGNORE_SELECTOR = [
  '[data-no-sidebar-drag="true"]',
  '[data-slot="session-hover-actions"]',
  '[data-slot="sidebar-session-title-input"]',
  '[data-slot="sidebar-workspace-new-chat"]',
  '[data-slot="sidebar-earlier-archive-btn"]',
  '[data-slot="sidebar-mark-all-read"]',
  '[data-slot="sidebar-status-legend-trigger"]',
  '[data-slot="sidebar-group-load-more"]',
  '[data-slot="sidebar-list-load-more"]',
  'input',
  'textarea',
].join(', ');

function arraysEqual(a: readonly string[] | null, b: readonly string[] | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function collectPinnedRowGeometry(
  flatLayout: FlattenedSidebarVirtualLayout,
  sectionId: SidebarSectionId,
): SidebarPinnedRowGeometry[] {
  const result: SidebarPinnedRowGeometry[] = [];
  for (const row of flatLayout.rows) {
    if (row.kind !== 'session') continue;
    if (row.sectionId !== sectionId) continue;
    if (sectionId !== 'pinned' && !row.item.isPinned) continue;
    result.push({
      scopedKey: row.scopedKey,
      rowKey: row.rowKey,
      top: row.top,
      height: row.height,
    });
  }
  return result;
}

function collectSectionGeometry(
  flatLayout: FlattenedSidebarVirtualLayout,
): SidebarSectionGeometry[] {
  const sections: SidebarSectionGeometry[] = [];
  let current: {
    readonly id: SidebarSectionId;
    readonly kind: 'status' | 'workspace' | 'fallback';
    readonly top: number;
    readonly headerBottom: number;
    end: number;
  } | null = null;

  for (const row of flatLayout.rows) {
    if (row.kind === 'header') {
      if (current) {
        sections.push({
          id: current.id,
          kind: current.kind,
          top: current.top,
          height: Math.max(1, current.end - current.top),
          headerBottom: current.headerBottom,
        });
      }
      current = {
        id: row.section.id,
        kind: row.section.kind ?? 'status',
        top: row.top + row.paddingTopPx,
        headerBottom: row.top + row.height,
        end: row.top + row.height,
      };
    } else if (row.kind === 'session' || row.kind === 'group_load_more') {
      if (current && row.sectionId === current.id) {
        current.end = row.top + row.height;
      }
    }
  }
  if (current) {
    sections.push({
      id: current.id,
      kind: current.kind,
      top: current.top,
      height: Math.max(1, current.end - current.top),
      headerBottom: current.headerBottom,
    });
  }
  return sections;
}

function querySettleTargetRect(
  listEl: HTMLElement | null,
  kind: 'session' | 'workspace',
  targetKey: string,
): { readonly left: number; readonly top: number; readonly width: number; readonly height: number } | null {
  if (!listEl) return null;
  const escaped =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(targetKey)
      : targetKey.replace(/["\\]/g, '\\$&');
  const selector =
    kind === 'workspace'
      ? `[data-slot="sidebar-status-section"][data-status-group="${escaped}"] [data-slot="sidebar-section-header"]`
      : `[data-slot="sidebar-session-row"][data-row-key="${escaped}"], [data-slot="sidebar-session-row"][data-session-key="${escaped}"]`;
  const target = listEl.querySelector<HTMLElement>(selector);
  if (!target) return null;
  // 会话行优先读取未被 FLIP 内联 transform 影响的虚拟槽位矩形，避免读到中途位移坐标。
  const measureEl =
    kind === 'session' && target.parentElement?.dataset.slot === 'sidebar-virtual-slot'
      ? target.parentElement
      : target;
  const rect = measureEl.getBoundingClientRect();
  const rowRect = kind === 'session' ? target.getBoundingClientRect() : rect;
  const height = rowRect.height > 0 ? rowRect.height : rect.height;
  if (rect.width <= 0 || height <= 0) return null;
  return { left: rect.left, top: rect.top, width: rect.width, height };
}

// ==============================
// 导出拖拽编排 Hook 实现
// ==============================

/**
 * `[Renderer]` 侧边栏组件实体淡化拖拽排序与跨区置顶 Hook。
 */
export function useSidebarDragReorder({
  listRef,
  sectionsRef,
  flatLayoutRef,
  sidebarViewMode,
  contextResetKey,
  pinnedSessionIds,
  sidebarWorkspaceOrder,
  disabled,
  onDragActivate,
  onCommitPinnedReorder,
  onCommitCrossZonePin,
  onCommitWorkspaceReorder,
}: UseSidebarDragReorderOptions): SidebarDragReorderHandle {
  const [activeDrag, setActiveDrag] = React.useState<SidebarDragOverlaySession | null>(null);
  const [draggingRowKey, setDraggingRowKey] = React.useState<string | null>(null);
  const [settlingRowKey, setSettlingRowKey] = React.useState<string | null>(null);
  const [draggingSectionId, setDraggingSectionId] = React.useState<SidebarSectionId | null>(null);
  const [showEmptyPinDropZone, setShowEmptyPinDropZone] = React.useState(false);
  const [livePinnedPreviewIds, setLivePinnedPreviewIds] = React.useState<readonly string[] | null>(
    null,
  );
  const [livePinOverrides, setLivePinOverrides] = React.useState<Readonly<
    Record<string, boolean>
  > | null>(null);
  const [liveWorkspaceOrderPreview, setLiveWorkspaceOrderPreview] = React.useState<
    readonly string[] | null
  >(null);

  const pointerBridgeRef = React.useRef<((x: number, y: number) => void) | null>(null);
  const emptyPinDropZoneRef = React.useRef<HTMLDivElement | null>(null);
  const dragIdSeqRef = React.useRef(0);
  const suppressClickUntilRef = React.useRef(0);
  const abortRef = React.useRef<(() => void) | null>(null);
  const settleTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // 最新值 Ref，供原生 window pointer 监听器零闭包陈旧读取。
  const viewModeRef = React.useRef(sidebarViewMode);
  viewModeRef.current = sidebarViewMode;
  const pinnedIdsRef = React.useRef(pinnedSessionIds);
  pinnedIdsRef.current = pinnedSessionIds;
  const workspaceOrderRef = React.useRef(sidebarWorkspaceOrder);
  workspaceOrderRef.current = sidebarWorkspaceOrder;
  const onDragActivateRef = React.useRef(onDragActivate);
  onDragActivateRef.current = onDragActivate;
  const onCommitPinnedReorderRef = React.useRef(onCommitPinnedReorder);
  onCommitPinnedReorderRef.current = onCommitPinnedReorder;
  const onCommitCrossZonePinRef = React.useRef(onCommitCrossZonePin);
  onCommitCrossZonePinRef.current = onCommitCrossZonePin;
  const onCommitWorkspaceReorderRef = React.useRef(onCommitWorkspaceReorder);
  onCommitWorkspaceReorderRef.current = onCommitWorkspaceReorder;

  const clearSettleTimer = React.useCallback(() => {
    if (settleTimerRef.current !== null) {
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
  }, []);

  React.useEffect(() => {
    return () => {
      abortRef.current?.();
      clearSettleTimer();
      if (typeof document !== 'undefined') {
        delete document.body.dataset.sidebarReordering;
      }
    };
  }, [clearSettleTimer]);

  // 禁用或视图/上下文切换时无条件中止在途拖拽，防止跨视图或禁用态残影。
  const abortContextSig = `${sidebarViewMode}::${contextResetKey ?? ''}`;
  const prevAbortContextSigRef = React.useRef(abortContextSig);
  React.useEffect(() => {
    const contextChanged = prevAbortContextSigRef.current !== abortContextSig;
    prevAbortContextSigRef.current = abortContextSig;
    if (disabled || contextChanged) {
      abortRef.current?.();
    }
  }, [abortContextSig, disabled]);

  const handleClickCapture = React.useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    if (Date.now() < suppressClickUntilRef.current) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, []);

  // 键盘无障碍重排：`Alt + ↑/↓` 支持置顶对话重排与工作区分组重排（WCAG 2.2 SC 2.5.7）。
  const handleKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (disabled || !event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (!target) return;
      const delta = event.key === 'ArrowDown' ? 1 : -1;

      // 1) 分组视图下聚焦于分组头按钮：重排工作区/兜底分组顺序
      const headerSlot = target.closest<HTMLElement>('[data-slot="sidebar-status-section"]');
      if (
        headerSlot &&
        viewModeRef.current === 'workspace' &&
        target.closest('[data-slot="sidebar-section-header"]')
      ) {
        const secId = headerSlot.dataset.statusGroup as SidebarSectionId | undefined;
        const visibleIds = sectionsRef.current.map((s) => s.id);
        if (!secId || visibleIds.length < 2) return;
        const from = visibleIds.indexOf(secId);
        const to = from + delta;
        if (from < 0 || to < 0 || to >= visibleIds.length) return;
        event.preventDefault();
        event.stopPropagation();
        const nextVisible = [...visibleIds];
        nextVisible.splice(from, 1);
        nextVisible.splice(to, 0, secId);
        const merged = mergeVisibleWorkspaceOrder(
          workspaceOrderRef.current,
          visibleIds,
          nextVisible,
        );
        onCommitWorkspaceReorderRef.current(merged);
        requestAnimationFrame(() => {
          const escaped =
            typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
              ? CSS.escape(secId)
              : secId;
          const btn = listRef.current?.querySelector<HTMLButtonElement>(
            `[data-slot="sidebar-status-section"][data-status-group="${escaped}"] [data-slot="sidebar-section-header"] button`,
          );
          btn?.focus({ preventScroll: true });
          btn?.scrollIntoView?.({ block: 'nearest' });
        });
        return;
      }

      // 2) 聚焦于置顶会话行：严格以当前已渲染的可见置顶行集合重排，不触碰「载入更多」折叠后的置顶项。
      const rowEl = target.closest<HTMLElement>('[data-slot="sidebar-session-row"]');
      if (!rowEl) return;
      const scopedKey = rowEl.dataset.sessionKey || rowEl.dataset.sessionId;
      const sectionId = rowEl.dataset.statusGroup as SidebarSectionId | undefined;
      if (!scopedKey || !sectionId) return;
      const renderedPinned = collectPinnedRowGeometry(flatLayoutRef.current, sectionId);
      const visibleKeys =
        renderedPinned.length > 0
          ? renderedPinned.map((row) => row.scopedKey)
          : (() => {
              const section = sectionsRef.current.find((s) => s.id === sectionId);
              if (!section) return [];
              const items =
                section.id === 'pinned'
                  ? section.items
                  : section.items.filter((it) => it.isPinned);
              return items.map((it) => it.scopedKey || it.session.sessionId);
            })();
      if (visibleKeys.length < 2) return;
      const from = visibleKeys.indexOf(scopedKey);
      const to = from + delta;
      if (from < 0 || to < 0 || to >= visibleKeys.length) return;

      event.preventDefault();
      event.stopPropagation();
      const nextVisible = [...visibleKeys];
      nextVisible.splice(from, 1);
      nextVisible.splice(to, 0, scopedKey);
      const merged = mergeVisiblePinnedOrder(pinnedIdsRef.current, visibleKeys, nextVisible);
      onCommitPinnedReorderRef.current(merged);
      requestAnimationFrame(() => {
        const rowKey = rowEl.dataset.rowKey || scopedKey;
        const escaped =
          typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
            ? CSS.escape(rowKey)
            : rowKey;
        const btn = listRef.current?.querySelector<HTMLButtonElement>(
          `[data-slot="sidebar-session-row"][data-row-key="${escaped}"] > button`,
        );
        btn?.focus({ preventScroll: true });
        btn?.scrollIntoView?.({ block: 'nearest' });
      });
    },
    [disabled, flatLayoutRef, listRef, sectionsRef],
  );

  const handlePointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (
        disabled ||
        !event.isPrimary ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey
      ) {
        return;
      }
      const targetEl = event.target as HTMLElement | null;
      if (!targetEl || targetEl.closest(DRAG_IGNORE_SELECTOR)) return;

      const listEl = listRef.current;
      if (!listEl) return;
      const currentViewMode = viewModeRef.current;

      // 判定起拖目标：分支 A（工作区分组头） vs 分支 B（会话行）
      const headerEl = targetEl.closest<HTMLElement>('[data-slot="sidebar-section-header"]');
      const sectionEl = headerEl?.closest<HTMLElement>('[data-slot="sidebar-status-section"]');
      const rowEl = targetEl.closest<HTMLElement>('[data-slot="sidebar-session-row"]');

      type DragDescriptor =
        | {
            readonly kind: 'workspace';
            readonly sourceEl: HTMLElement;
            readonly sectionId: SidebarSectionId;
            readonly visibleBeforeSectionIds: readonly SidebarSectionId[];
          }
        | {
            readonly kind: 'session';
            readonly sourceEl: HTMLElement;
            readonly sessionId: string;
            readonly nodeId?: string;
            readonly scopedKey: string;
            readonly rowKey: string;
            readonly sectionId: SidebarSectionId;
            readonly wasOriginallyPinned: boolean;
            readonly hadPinnedSectionInitially: boolean;
            readonly visibleBeforePinnedKeys: readonly string[];
          };

      let descriptor: DragDescriptor | null = null;

      if (headerEl && sectionEl && currentViewMode === 'workspace') {
        const sectionId = sectionEl.dataset.statusGroup as SidebarSectionId | undefined;
        const visibleSectionIds = sectionsRef.current.map((s) => s.id);
        if (!sectionId || visibleSectionIds.length < 2 || !visibleSectionIds.includes(sectionId)) {
          return;
        }
        descriptor = {
          kind: 'workspace',
          sourceEl: headerEl,
          sectionId,
          visibleBeforeSectionIds: visibleSectionIds,
        };
      } else if (rowEl) {
        const sessionBtn = rowEl.querySelector<HTMLElement>('[data-sid]');
        if (
          sessionBtn?.dataset.archiving === 'true' ||
          sessionBtn?.dataset.editing === 'true' ||
          sessionBtn?.dataset.deviceOffline === 'true'
        ) {
          return;
        }
        const sessionId = rowEl.dataset.sessionId || '';
        const nodeId = rowEl.dataset.nodeId || undefined;
        const scopedKey = rowEl.dataset.sessionKey || sessionId;
        const rowKey = rowEl.dataset.rowKey || scopedKey;
        const sectionId = rowEl.dataset.statusGroup as SidebarSectionId | undefined;
        if (!sessionId || !scopedKey || !sectionId) return;

        const wasOriginallyPinned = sessionBtn?.dataset.pinned === 'true';

        if (currentViewMode === 'workspace') {
          const sec = sectionsRef.current.find((s) => s.id === sectionId);
          if (!sec) return;
          // 严守数据不丢红线：只采集当前已渲染在虚拟列表中的置顶行，避免「载入更多」截断隐藏的置顶项被误判为已移除。
          const renderedPinned = collectPinnedRowGeometry(flatLayoutRef.current, sectionId);
          descriptor = {
            kind: 'session',
            sourceEl: rowEl,
            sessionId,
            nodeId,
            scopedKey,
            rowKey,
            sectionId,
            wasOriginallyPinned,
            hadPinnedSectionInitially: renderedPinned.length > 0,
            visibleBeforePinnedKeys: renderedPinned.map((row) => row.scopedKey),
          };
        } else {
          // 状态 / 对话视图：置顶与未置顶均可起拖（支持组内重排与跨区置顶/取消置顶）。
          const renderedPinned = collectPinnedRowGeometry(flatLayoutRef.current, 'pinned');
          descriptor = {
            kind: 'session',
            sourceEl: rowEl,
            sessionId,
            nodeId,
            scopedKey,
            rowKey,
            sectionId,
            wasOriginallyPinned,
            hadPinnedSectionInitially: renderedPinned.length > 0,
            visibleBeforePinnedKeys: renderedPinned.map((row) => row.scopedKey),
          };
        }
      }

      if (!descriptor) return;

      const startX = event.clientX;
      const startY = event.clientY;
      const pointerId = event.pointerId;
      const controller = new AbortController();
      const listenerOpts = { signal: controller.signal };

      let dragging = false;
      let dragId = 0;
      let cloneNode: HTMLElement | null = null;
      let sourceRect = { left: 0, top: 0, width: 0, height: 0 };
      let grabOffset = { x: 0, y: 0 };
      let lastX = startX;
      let lastY = startY;
      let autoScrollRaf: number | null = null;

      let latestIntent: SidebarSessionDragIntent | 'reorder-workspace' =
        descriptor.kind === 'workspace'
          ? 'reorder-workspace'
          : descriptor.wasOriginallyPinned
            ? 'reorder'
            : 'none';
      let latestWorkspaceOrder: readonly string[] | null = null;
      let latestPinnedMerged: readonly string[] | null = null;
      let latestPinOverride: Readonly<Record<string, boolean>> | null = null;

      const computeListY = (clientY: number): number => {
        const listRect = listEl.getBoundingClientRect();
        // listEl 含 py-2 (8px) 内边距，扣除 paddingTop 对齐虚拟列表相对容器坐标。
        const padTop = Number.parseFloat(getComputedStyle(listEl).paddingTop || '0') || 0;
        return clientY - listRect.top - padTop + listEl.scrollTop;
      };

      const evaluateDropTarget = (clientX: number, clientY: number) => {
        const pointerListY = computeListY(clientY);

        if (descriptor.kind === 'workspace') {
          const sectionGeoms = collectSectionGeometry(flatLayoutRef.current);
          if (sectionGeoms.length < 2) return;
          const nextVisibleSectionIds = computeWorkspaceSectionReorderTarget(
            pointerListY,
            sectionGeoms,
            descriptor.sectionId,
          );
          const mergedOrder = mergeVisibleWorkspaceOrder(
            workspaceOrderRef.current,
            descriptor.visibleBeforeSectionIds,
            nextVisibleSectionIds,
          );
          if (!arraysEqual(latestWorkspaceOrder, mergedOrder)) {
            latestWorkspaceOrder = mergedOrder;
            setLiveWorkspaceOrderPreview(mergedOrder);
          }
          return;
        }

        // 会话卡片拖拽：区分「状态/对话」视图与「分组」视图
        if (currentViewMode !== 'workspace') {
          const pinnedRows = collectPinnedRowGeometry(flatLayoutRef.current, 'pinned');
          let overEmptyPinDropZone = false;
          if (!descriptor.hadPinnedSectionInitially) {
            const dropZoneEl = emptyPinDropZoneRef.current;
            if (dropZoneEl) {
              const dzRect = dropZoneEl.getBoundingClientRect();
              const startedInsideDropZone = startY <= dzRect.bottom + 6;
              const hasIntentionalUpwardPull =
                !startedInsideDropZone || clientY <= startY - 10 || clientY <= dzRect.top + 20;
              overEmptyPinDropZone =
                hasIntentionalUpwardPull &&
                clientX >= dzRect.left - 8 &&
                clientX <= dzRect.right + 8 &&
                clientY >= dzRect.top - 12 &&
                clientY <= dzRect.bottom;
            }
          }

          const target = computeStatusPinnedDropTarget({
            pointerListY,
            pinnedRows: descriptor.hadPinnedSectionInitially ? pinnedRows : [],
            draggingScopedKey: descriptor.scopedKey,
            wasOriginallyPinned: descriptor.wasOriginallyPinned,
            overEmptyPinDropZone,
          });

          const nextIntent = target.intent;
          const nextMerged =
            nextIntent === 'reorder' || nextIntent === 'pin' || nextIntent === 'unpin'
              ? mergeVisiblePinnedOrder(
                  pinnedIdsRef.current,
                  descriptor.visibleBeforePinnedKeys,
                  target.nextVisibleKeys,
                )
              : null;

          // 跨区置顶（且原本已有置顶区）时实时预览卡片滑入已置顶区，让兄弟卡片丝绒让位；
          // 跨区取消置顶保持原位柔隐，松手再移出，彻底杜绝单条置顶在边界处往复闪跳。
          const nextOverride: Readonly<Record<string, boolean>> | null =
            nextIntent === 'pin' && descriptor.hadPinnedSectionInitially
              ? { [descriptor.scopedKey]: true }
              : null;

          const intentChanged = nextIntent !== latestIntent;
          latestIntent = nextIntent;
          latestPinnedMerged = nextMerged;

          if (intentChanged) {
            setActiveDrag((prev) =>
              prev && prev.dragId === dragId ? { ...prev, intent: nextIntent } : prev,
            );
          }

          if (
            (nextOverride === null) !== (latestPinOverride === null) ||
            (nextOverride &&
              latestPinOverride &&
              nextOverride[descriptor.scopedKey] !== latestPinOverride[descriptor.scopedKey])
          ) {
            latestPinOverride = nextOverride;
            setLivePinOverrides(nextOverride);
          }

          const previewPins =
            nextIntent === 'reorder' || (nextIntent === 'pin' && descriptor.hadPinnedSectionInitially)
              ? nextMerged
              : null;
          setLivePinnedPreviewIds((prev) => (arraysEqual(prev, previewPins) ? prev : previewPins));
          return;
        }

        // 「分组」视图内的组内置顶重排与跨区置顶/取消置顶
        const sectionGeoms = collectSectionGeometry(flatLayoutRef.current);
        const secGeom = sectionGeoms.find((s) => s.id === descriptor.sectionId);
        if (!secGeom) return;
        const pinnedRows = collectPinnedRowGeometry(flatLayoutRef.current, descriptor.sectionId);
        const target = computeWorkspaceSectionPinnedDropTarget({
          pointerListY,
          pinnedRowsInSection: pinnedRows,
          sectionTopY: secGeom.top,
          sectionHeaderBottomY: secGeom.headerBottom,
          draggingScopedKey: descriptor.scopedKey,
          wasOriginallyPinned: descriptor.wasOriginallyPinned,
        });

        const nextIntent = target.intent;
        const nextMerged =
          nextIntent === 'reorder' || nextIntent === 'pin' || nextIntent === 'unpin'
            ? mergeVisiblePinnedOrder(
                pinnedIdsRef.current,
                descriptor.visibleBeforePinnedKeys,
                target.nextVisibleKeys,
              )
            : null;
        const nextOverride: Readonly<Record<string, boolean>> | null =
          nextIntent === 'pin' ? { [descriptor.scopedKey]: true } : null;

        const intentChanged = nextIntent !== latestIntent;
        latestIntent = nextIntent;
        latestPinnedMerged = nextMerged;

        if (intentChanged) {
          setActiveDrag((prev) =>
            prev && prev.dragId === dragId ? { ...prev, intent: nextIntent } : prev,
          );
        }
        if (
          (nextOverride === null) !== (latestPinOverride === null) ||
          (nextOverride &&
            latestPinOverride &&
            nextOverride[descriptor.scopedKey] !== latestPinOverride[descriptor.scopedKey])
        ) {
          latestPinOverride = nextOverride;
          setLivePinOverrides(nextOverride);
        }
        const previewPins =
          nextIntent === 'reorder' || nextIntent === 'pin' ? nextMerged : null;
        setLivePinnedPreviewIds((prev) => (arraysEqual(prev, previewPins) ? prev : previewPins));
      };

      const stopAutoScroll = () => {
        if (autoScrollRaf !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(autoScrollRaf);
          autoScrollRaf = null;
        }
      };

      const tickAutoScroll = () => {
        autoScrollRaf = null;
        if (!dragging) return;
        if (listEl.scrollHeight > listEl.clientHeight) {
          const rect = listEl.getBoundingClientRect();
          let delta = 0;
          if (lastY < rect.top + AUTO_SCROLL_EDGE_PX) {
            const ratio = Math.min(1, (rect.top + AUTO_SCROLL_EDGE_PX - lastY) / AUTO_SCROLL_EDGE_PX);
            delta = -Math.max(2, Math.round(ratio * AUTO_SCROLL_MAX_SPEED_PX));
          } else if (lastY > rect.bottom - AUTO_SCROLL_EDGE_PX) {
            const ratio = Math.min(1, (lastY - (rect.bottom - AUTO_SCROLL_EDGE_PX)) / AUTO_SCROLL_EDGE_PX);
            delta = Math.max(2, Math.round(ratio * AUTO_SCROLL_MAX_SPEED_PX));
          }
          if (delta !== 0) {
            const prevTop = listEl.scrollTop;
            listEl.scrollTop += delta;
            if (listEl.scrollTop !== prevTop) {
              evaluateDropTarget(lastX, lastY);
            }
          }
        }
        if (typeof requestAnimationFrame === 'function') {
          autoScrollRaf = requestAnimationFrame(tickAutoScroll);
        }
      };

      const releaseCaptureSafe = () => {
        try {
          if (listEl.hasPointerCapture?.(pointerId)) {
            listEl.releasePointerCapture?.(pointerId);
          }
        } catch {
          // 忽略测试环境或已卸载节点异常
        }
      };

      const finish = (commit: boolean) => {
        controller.abort();
        abortRef.current = null;
        stopAutoScroll();
        releaseCaptureSafe();
        if (typeof document !== 'undefined') {
          delete document.body.dataset.sidebarReordering;
        }

        if (!dragging) return;
        dragging = false;
        suppressClickUntilRef.current = Date.now() + DRAG_CLICK_SUPPRESS_MS;

        let didCommit = false;
        if (commit) {
          if (descriptor.kind === 'workspace' && latestWorkspaceOrder) {
            if (!arraysEqual(workspaceOrderRef.current, latestWorkspaceOrder)) {
              onCommitWorkspaceReorderRef.current(latestWorkspaceOrder);
              didCommit = true;
            }
          } else if (descriptor.kind === 'session') {
            if (latestIntent === 'reorder' && latestPinnedMerged) {
              if (!arraysEqual(pinnedIdsRef.current, latestPinnedMerged)) {
                onCommitPinnedReorderRef.current(latestPinnedMerged);
                didCommit = true;
              }
            } else if (latestIntent === 'pin' && latestPinnedMerged) {
              onCommitCrossZonePinRef.current({
                sessionId: descriptor.sessionId,
                nodeId: descriptor.nodeId,
                scopedKey: descriptor.scopedKey,
                nextPinned: true,
                nextPinnedIds: latestPinnedMerged,
              });
              didCommit = true;
            } else if (latestIntent === 'unpin' && latestPinnedMerged) {
              onCommitCrossZonePinRef.current({
                sessionId: descriptor.sessionId,
                nodeId: descriptor.nodeId,
                scopedKey: descriptor.scopedKey,
                nextPinned: false,
                nextPinnedIds: latestPinnedMerged,
              });
              didCommit = true;
            }
          }
        }

        setDraggingRowKey(null);
        setDraggingSectionId(null);
        setShowEmptyPinDropZone(false);
        setLivePinnedPreviewIds(null);
        setLivePinOverrides(null);
        setLiveWorkspaceOrderPreview(null);

        const uiState = useUiStore.getState();
        const effectiveMode = resolveEffectiveMotionMode(
          uiState.resolvedMotionMode,
          uiState.isWindowVisible,
        );
        clearSettleTimer();

        if (effectiveMode === 'off') {
          setSettlingRowKey(null);
          setActiveDrag(null);
          return;
        }

        const settleMs =
          effectiveMode === 'reduced' ? SETTLE_DURATION_REDUCED_MS : SETTLE_DURATION_FULL_MS;
        const activeDragId = dragId;
        const targetLookupKey =
          descriptor.kind === 'workspace' ? descriptor.sectionId : descriptor.rowKey;

        // 结算窗口内继续压制被落位行的 FLIP，避免幽灵归位与实体反向对飞。
        if (descriptor.kind === 'session') {
          setSettlingRowKey(descriptor.rowKey);
        }

        // 下一帧采样提交后的真实槽位矩形，并扣除顶部空置顶落槽尚未完全收拢的高度位移，让淡化实体精准落回终态坐标（连续快拖/窗口缩放下亦零漂移）。
        const settleNow = () => {
          const rawDestRect = querySettleTargetRect(listEl, descriptor.kind, targetLookupKey);
          const collapseEl = listEl.previousElementSibling;
          const collapseShiftPx =
            collapseEl?.getAttribute('data-slot') === 'sidebar-pin-drop-collapse'
              ? Math.max(0, collapseEl.getBoundingClientRect().height)
              : 0;
          const destRect = rawDestRect
            ? { ...rawDestRect, top: rawDestRect.top - collapseShiftPx }
            : didCommit
              ? null
              : sourceRect;
          setActiveDrag((prev) =>
            prev && prev.dragId === activeDragId
              ? {
                  ...prev,
                  phase: 'settling',
                  outcome: didCommit ? 'committed' : 'cancelled',
                  pointer: { x: lastX, y: lastY },
                  settleTargetRect: destRect,
                }
              : prev,
          );
          settleTimerRef.current = setTimeout(() => {
            settleTimerRef.current = null;
            setSettlingRowKey(null);
            setActiveDrag((prev) => (prev && prev.dragId === activeDragId ? null : prev));
          }, settleMs);
        };

        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(settleNow);
        } else {
          settleNow();
        }
      };

      abortRef.current = () => {
        controller.abort();
        abortRef.current = null;
        stopAutoScroll();
        releaseCaptureSafe();
        dragging = false;
        if (typeof document !== 'undefined') {
          delete document.body.dataset.sidebarReordering;
        }
        clearSettleTimer();
        setDraggingRowKey(null);
        setSettlingRowKey(null);
        setDraggingSectionId(null);
        setShowEmptyPinDropZone(false);
        setLivePinnedPreviewIds(null);
        setLivePinOverrides(null);
        setLiveWorkspaceOrderPreview(null);
        setActiveDrag(null);
      };

      window.addEventListener(
        'pointermove',
        (moveEvent) => {
          if (moveEvent.pointerId !== pointerId) return;
          // 鼠标拖入 Electron 原生 WebContentsView 外部松手时，靠 buttons 掩码自愈收敛避免卡在 grabbing 态。
          if (dragging && moveEvent.pointerType === 'mouse' && (moveEvent.buttons & 1) === 0) {
            finish(false);
            return;
          }
          lastX = moveEvent.clientX;
          lastY = moveEvent.clientY;

          if (!dragging) {
            if (Math.hypot(lastX - startX, lastY - startY) < LABEL_DRAG_THRESHOLD_PX) {
              return;
            }
            dragging = true;
            clearSettleTimer();
            setSettlingRowKey(null);
            dragId = ++dragIdSeqRef.current;

            try {
              listEl.setPointerCapture?.(pointerId);
            } catch {
              // 忽略无捕获支持环境
            }

            const rect = descriptor.sourceEl.getBoundingClientRect();
            sourceRect = {
              left: rect.left,
              top: rect.top,
              width: rect.width,
              height: rect.height,
            };
            grabOffset = {
              x: Math.max(0, Math.min(rect.width, startX - rect.left)),
              y: Math.max(0, Math.min(rect.height, startY - rect.top)),
            };
            cloneNode = sanitizeSidebarDragClone(descriptor.sourceEl);
            if (typeof document !== 'undefined') {
              document.body.dataset.sidebarReordering = 'true';
            }
            onDragActivateRef.current?.();

            if (descriptor.kind === 'workspace') {
              setDraggingSectionId(descriptor.sectionId);
              setDraggingRowKey(null);
              setShowEmptyPinDropZone(false);
            } else {
              setDraggingRowKey(descriptor.rowKey);
              setDraggingSectionId(null);
              setShowEmptyPinDropZone(
                currentViewMode !== 'workspace' &&
                  !descriptor.wasOriginallyPinned &&
                  !descriptor.hadPinnedSectionInitially,
              );
            }

            setActiveDrag({
              dragId,
              kind: descriptor.kind,
              phase: 'dragging',
              intent: latestIntent,
              sourceRect,
              grabOffset,
              pointer: { x: lastX, y: lastY },
              settleTargetRect: null,
              cloneNode,
            });

            if (typeof requestAnimationFrame === 'function') {
              autoScrollRaf = requestAnimationFrame(tickAutoScroll);
            }
            // 工作区分组刚激活时等待下一帧折叠子行后再开始落点计算，避免首帧读到未折叠高度。
            if (descriptor.kind === 'workspace') {
              pointerBridgeRef.current?.(lastX, lastY);
              return;
            }
          }

          pointerBridgeRef.current?.(lastX, lastY);
          evaluateDropTarget(lastX, lastY);
        },
        listenerOpts,
      );

      window.addEventListener(
        'pointerup',
        (upEvent) => {
          if (upEvent.pointerId === pointerId) {
            finish(true);
          }
        },
        listenerOpts,
      );
      window.addEventListener('pointercancel', () => finish(false), listenerOpts);
      window.addEventListener('blur', () => finish(false), listenerOpts);
      window.addEventListener(
        'keydown',
        (keyEvent) => {
          if (keyEvent.key === 'Escape') {
            keyEvent.preventDefault();
            finish(false);
          }
        },
        listenerOpts,
      );
    },
    [clearSettleTimer, disabled, flatLayoutRef, listRef, sectionsRef],
  );

  const isDragging = activeDrag?.phase === 'dragging';
  const dragIntent = activeDrag ? activeDrag.intent : null;
  const emptyPinDropZoneArmed = showEmptyPinDropZone && dragIntent === 'pin';

  return {
    activeDrag,
    pointerBridgeRef,
    isDragging,
    draggingRowKey,
    suppressFlipRowKey: draggingRowKey ?? settlingRowKey,
    draggingSectionId,
    dragIntent,
    showEmptyPinDropZone,
    emptyPinDropZoneArmed,
    emptyPinDropZoneRef,
    livePinnedPreviewIds,
    livePinOverrides,
    liveWorkspaceOrderPreview,
    handlePointerDown,
    handleClickCapture,
    handleKeyDown,
  };
}
