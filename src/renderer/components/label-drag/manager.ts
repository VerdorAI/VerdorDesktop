/**
 * `[Renderer]` 物理 Label 拖拽全局状态管理器、投放区注册表与 React Hooks。
 *
 * @remarks
 * - 采用零依赖模块级订阅总线（`useSyncExternalStore`），避免高频 `pointermove` 触发无关业务树重渲染；
 * - 严格区分「短按点击打开文件预览」与「按住拖拽 >= 5px 拎起整个 Label」，拖拽释放后自动抑制浏览器紧随其后的合成 `click`；
 * - 支持 `Escape` 键与窗口失焦安全取消并触发物理回弹归位，杜绝幽灵遮罩残留。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useUiStore } from '@/stores/ui.store';
import {
  prefetchMarkdownTitleForDrag,
  shouldAutoCollapseOverlaySheetOnDrag as baseShouldAutoCollapseOverlaySheetOnDrag,
} from './fileDragAdapter';
import { hasExceededDragThreshold, isPointInsideRect } from './physics';
import type {
  ActiveLabelDiscardUndoEntry,
  ActiveLabelDragSession,
  DragPoint,
  DragRect,
  DraggableLabelChipPayload,
  DraggableLabelDiscardDescriptor,
  DraggableLabelSource,
  LabelDiscardResult,
  LabelDiscardUndoFn,
  LabelDragOutcome,
  LabelDropZoneKind,
  LabelDropZoneRegistration,
} from './types';
import type { InlineLabelPresentation } from '@shared/types/index';

// ==============================
// 私有状态存储与全局事件监听管理
// ==============================

interface PendingPointerDrag {
  readonly pointerId: number;
  readonly source: DraggableLabelSource;
  readonly ghostMode?: 'label' | 'clone';
  readonly sourceElement?: HTMLElement | null;
  readonly onActivate?: () => void;
}

/**
 * 克隆真实源元素 DOM 作为淡化拖拽幽灵体（对齐侧边栏实体拖拽：保持原始尺寸与排印，不折叠为迷你 Label 胶囊）。
 */
function sanitizeLabelDragClone(sourceEl: HTMLElement): HTMLElement {
  const clone = sourceEl.cloneNode(true) as HTMLElement;
  clone.removeAttribute('id');
  clone.removeAttribute('data-kb-focus');
  clone.removeAttribute('data-label-dragging-source');
  clone.removeAttribute('data-selected');
  clone.setAttribute('aria-hidden', 'true');
  clone.style.opacity = '';
  clone.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  clone.querySelectorAll('[data-drag-clone-omit="true"]').forEach((el) => el.remove());
  clone.querySelectorAll('a, button, [tabindex]').forEach((el) => {
    el.setAttribute('tabindex', '-1');
  });
  return clone;
}

const SETTLE_DROP_DURATION_MS = 190;
const SETTLE_CANCEL_DURATION_MS = 320;
const CLICK_SUPPRESS_WINDOW_MS = 320;

let activeSession: ActiveLabelDragSession | null = null;
let pendingDrag: PendingPointerDrag | null = null;
let activeDiscardUndo: ActiveLabelDiscardUndoEntry | null = null;
let activeDiscardUndoToastId: string | null = null;
let activeDiscardUndoStoreUnsub: (() => void) | null = null;
let sessionCounter = 0;
let undoCounter = 0;
let settleTimer: ReturnType<typeof setTimeout> | null = null;
let suppressClickUntilMs = 0;

const listeners = new Set<() => void>();
const dropZones = new Map<string, LabelDropZoneRegistration>();

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

function setBodyDraggingFlag(dragging: boolean): void {
  if (typeof document === 'undefined' || !document.body) return;
  if (dragging) {
    document.body.dataset.labelDragging = 'true';
  } else {
    delete document.body.dataset.labelDragging;
  }
}

function clearSettleTimer(): void {
  if (settleTimer !== null) {
    clearTimeout(settleTimer);
    settleTimer = null;
  }
}

function unbindDiscardUndoStoreSubscription(): void {
  if (activeDiscardUndoStoreUnsub) {
    activeDiscardUndoStoreUnsub();
    activeDiscardUndoStoreUnsub = null;
  }
}

function dismissActiveDiscardUndoToast(): void {
  unbindDiscardUndoStoreSubscription();
  if (!activeDiscardUndoToastId) return;
  const toastId = activeDiscardUndoToastId;
  activeDiscardUndoToastId = null;
  useUiStore.getState().dismissToast(toastId);
}

function recordDiscardUndo(source: DraggableLabelSource, outcomeValue: unknown): void {
  let onUndo: LabelDiscardUndoFn | undefined;
  let message: string | undefined;

  if (typeof outcomeValue === 'function') {
    onUndo = outcomeValue as LabelDiscardUndoFn;
  } else if (outcomeValue && typeof outcomeValue === 'object') {
    const candidate = outcomeValue as LabelDiscardResult;
    if (typeof candidate.onUndo === 'function') {
      onUndo = candidate.onUndo;
    }
    if (typeof candidate.message === 'string' && candidate.message.trim()) {
      message = candidate.message.trim();
    }
  }

  if (!onUndo) return;

  dismissActiveDiscardUndoToast();
  const entryId = ++undoCounter;
  const kind = source.discard?.kind ?? 'custom';
  const itemLabel =
    source.discard?.itemLabel?.trim() ||
    source.presentation.displayName?.trim() ||
    source.chipPayload.targetKey;
  const lng = getActiveRendererLocale();
  const localizedMessage =
    message ||
    String(
      rendererI18n.t(
        kind === 'board-status'
          ? 'chat:dragTrash.discardedBoardToast'
          : 'chat:dragTrash.discardedDraftToast',
        { lng, label: itemLabel },
      ),
    );
  const undoActionLabel = String(rendererI18n.t('chat:dragTrash.undoAction', { lng }));

  activeDiscardUndo = {
    id: entryId,
    kind,
    itemLabel,
    message: localizedMessage,
    onUndo,
  };
  const pushedToastId = useUiStore.getState().pushToast({
    level: 'info',
    message: localizedMessage,
    action: {
      label: undoActionLabel,
      onClick: () => triggerActiveLabelDiscardUndo(entryId),
    },
  });
  activeDiscardUndoToastId = pushedToastId;

  // 订阅 useUiStore.toasts：外部手动关闭或自动到期时即时释放 onUndo 闭包并通知订阅者（P2-1）
  if (pushedToastId && typeof useUiStore.subscribe === 'function') {
    activeDiscardUndoStoreUnsub = useUiStore.subscribe((state) => {
      if (
        activeDiscardUndo?.id === entryId &&
        activeDiscardUndoToastId === pushedToastId &&
        !state.toasts.some((item) => item.id === pushedToastId)
      ) {
        unbindDiscardUndoStoreSubscription();
        activeDiscardUndo = null;
        activeDiscardUndoToastId = null;
        emitChange();
      }
    });
  }
  emitChange();
}

function hitTestDropZone(
  point: DragPoint,
  source?: DraggableLabelSource,
): LabelDropZoneRegistration | null {
  let bestZone: LabelDropZoneRegistration | null = null;
  let bestPriority = Number.NEGATIVE_INFINITY;
  const payload = source?.chipPayload;

  for (const zone of dropZones.values()) {
    if (zone.isDisabled?.()) continue;
    if (zone.kind === 'trash' && !source?.discard) continue;
    if (payload && zone.accepts && !zone.accepts(payload, source)) continue;
    const priority = zone.priority ?? 0;
    if (priority < bestPriority) continue;
    const el = zone.getElement();
    if (!el || !el.isConnected) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (isPointInsideRect(point, rect, zone.hitSlopPx ?? 8)) {
      bestZone = zone;
      bestPriority = priority;
    }
  }
  return bestZone;
}

/**
 * 判断当前是否存在处于挂载且可用状态的指定类型投放区（例如 `'editor'`、`'board-status'` 或 `'trash'`）。
 */
export function hasActiveDropZoneOfKind(
  kind: LabelDropZoneKind,
  payload?: DraggableLabelChipPayload,
  source?: DraggableLabelSource,
): boolean {
  const effectiveSource = source ?? activeSession?.source;
  const effectivePayload = payload ?? effectiveSource?.chipPayload;
  if (kind === 'trash' && effectiveSource && !effectiveSource.discard) {
    return false;
  }
  for (const zone of dropZones.values()) {
    if ((zone.kind ?? 'custom') !== kind) continue;
    if (zone.isDisabled?.()) continue;
    if (effectivePayload && zone.accepts && !zone.accepts(effectivePayload, effectiveSource)) {
      continue;
    }
    const el = zone.getElement();
    if (!el || !el.isConnected) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return true;
    }
  }
  return false;
}

/**
 * 判定覆盖式 Sheet 在当前物理 Label 拖拽状态下是否应自动收起以露出主对话舞台顶部回收坞与右侧实况看板。
 */
export function shouldAutoCollapseOverlaySheetOnDrag(params: {
  readonly isOverlaySheet: boolean;
  readonly dragSession: ActiveLabelDragSession | null;
  readonly hasActiveEditorDropZone: boolean;
  readonly isHoveredOnEditorZone: boolean;
  readonly sheetRect: DragRect | null;
}): boolean {
  const { isOverlaySheet, dragSession } = params;
  if (!isOverlaySheet || !dragSession || dragSession.phase !== 'dragging') {
    return false;
  }
  // 插件顶部多视图标签拖拽：指针停留在顶部标签条内时保持 Sheet 展开以支撑横向重排，
  // 一旦滑离顶部标签带朝向主对话输入舱或看板，立即收起覆盖式 Sheet 露出目标投放区。
  if (dragSession.source.chipPayload.pluginViewTab) {
    if (dragSession.hoveredZoneId?.startsWith('plugin-view-tab-list-')) {
      return false;
    }
    if (
      params.sheetRect &&
      dragSession.pointer.y <= params.sheetRect.top + 96 &&
      dragSession.pointer.x >= params.sheetRect.left - 12
    ) {
      return false;
    }
    return true;
  }
  if (
    Boolean(dragSession.source.discard) ||
    hasActiveDropZoneOfKind('trash', dragSession.source.chipPayload, dragSession.source) ||
    (Boolean(dragSession.source.chipPayload.pluginEntity) &&
      (hasActiveDropZoneOfKind('board-status', dragSession.source.chipPayload, dragSession.source) ||
        !params.isHoveredOnEditorZone))
  ) {
    return true;
  }
  return baseShouldAutoCollapseOverlaySheetOnDrag(params);
}

function detachGlobalListeners(): void {
  if (typeof window === 'undefined') return;
  window.removeEventListener('pointermove', handleGlobalPointerMove, true);
  window.removeEventListener('pointerup', handleGlobalPointerUp, true);
  window.removeEventListener('pointercancel', handleGlobalPointerCancel, true);
  window.removeEventListener('keydown', handleGlobalKeyDown, true);
  window.removeEventListener('blur', handleGlobalBlur);
}

function attachGlobalListeners(): void {
  if (typeof window === 'undefined') return;
  window.addEventListener('pointermove', handleGlobalPointerMove, true);
  window.addEventListener('pointerup', handleGlobalPointerUp, true);
  window.addEventListener('pointercancel', handleGlobalPointerCancel, true);
  window.addEventListener('keydown', handleGlobalKeyDown, true);
  window.addEventListener('blur', handleGlobalBlur);
}

function finishDragSession(
  outcome: LabelDragOutcome,
  dropPoint?: DragPoint,
): void {
  detachGlobalListeners();
  pendingDrag = null;
  setBodyDraggingFlag(false);

  if (!activeSession) return;

  const ui = useUiStore.getState();
  const effectiveOff = !ui.isWindowVisible || ui.resolvedMotionMode === 'off';
  if (effectiveOff) {
    clearSettleTimer();
    activeSession = null;
    emitChange();
    return;
  }

  const settlingId = activeSession.sessionId;
  activeSession = {
    ...activeSession,
    phase: 'settling',
    outcome,
    hoveredZoneId: null,
    hoveredZoneKind: null,
    dropPoint: dropPoint ?? activeSession.pointer,
  };
  emitChange();

  clearSettleTimer();
  const settleMs =
    ui.resolvedMotionMode === 'reduced'
      ? 120
      : outcome === 'dropped' || outcome === 'discarded'
        ? SETTLE_DROP_DURATION_MS
        : SETTLE_CANCEL_DURATION_MS;

  settleTimer = setTimeout(() => {
    settleTimer = null;
    if (activeSession && activeSession.sessionId === settlingId) {
      activeSession = null;
      emitChange();
    }
  }, settleMs);
}

function handleGlobalPointerMove(event: PointerEvent): void {
  const point: DragPoint = { x: event.clientX, y: event.clientY };

  if (pendingDrag && event.pointerId === pendingDrag.pointerId) {
    if (!hasExceededDragThreshold(pendingDrag.source.pointerStart, point)) {
      return;
    }
    const activated = pendingDrag;
    pendingDrag = null;

    // 拖拽正式启动：清除潜在局部文本选区并抑制松手后的误点击跳转
    if (typeof window !== 'undefined') {
      try {
        window.getSelection()?.removeAllRanges();
      } catch {
        // 忽略无选区场景
      }
    }
    suppressClickUntilMs = nowMs() + CLICK_SUPPRESS_WINDOW_MS;
    setBodyDraggingFlag(true);
    clearSettleTimer();

    const hovered = hitTestDropZone(point, activated.source);
    const ghostCloneNode =
      activated.ghostMode === 'clone' && activated.sourceElement
        ? sanitizeLabelDragClone(activated.sourceElement)
        : null;
    const resolvedSource: DraggableLabelSource = ghostCloneNode
      ? { ...activated.source, ghostCloneNode }
      : activated.source;
    activeSession = {
      sessionId: ++sessionCounter,
      phase: 'dragging',
      source: resolvedSource,
      startedAtMs: nowMs(),
      pointer: point,
      hoveredZoneId: hovered?.id ?? null,
      hoveredZoneKind: hovered?.kind ?? null,
    };
    activated.onActivate?.();
    prefetchMarkdownTitleForDrag(activated.source.chipPayload);
    emitChange();
    event.preventDefault();
    return;
  }

  if (activeSession && activeSession.phase === 'dragging') {
    const hovered = hitTestDropZone(point, activeSession.source);
    activeSession = {
      ...activeSession,
      pointer: point,
      hoveredZoneId: hovered?.id ?? null,
      hoveredZoneKind: hovered?.kind ?? null,
    };
    emitChange();
    event.preventDefault();
  }
}

function resolveTrashDropCenterPoint(
  zone: LabelDropZoneRegistration,
  fallbackPoint: DragPoint,
): DragPoint {
  const el = zone.getElement();
  const badgeEl = el?.querySelector?.('[data-slot="label-trash-icon-badge"]') as HTMLElement | null;
  const rect = (badgeEl ?? el)?.getBoundingClientRect();
  if (rect && rect.width > 0 && rect.height > 0) {
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
  }
  return fallbackPoint;
}

function handleGlobalPointerUp(event: PointerEvent): void {
  if (pendingDrag && event.pointerId === pendingDrag.pointerId) {
    pendingDrag = null;
    detachGlobalListeners();
    return;
  }

  if (!activeSession || activeSession.phase !== 'dragging') {
    detachGlobalListeners();
    return;
  }

  const point: DragPoint = { x: event.clientX, y: event.clientY };
  suppressClickUntilMs = nowMs() + CLICK_SUPPRESS_WINDOW_MS;

  const targetZone = hitTestDropZone(point, activeSession.source);
  if (targetZone) {
    if (targetZone.kind === 'trash' && activeSession.source.discard) {
      const zoneAccepted = targetZone.onDrop(activeSession.source.chipPayload, point);
      if (zoneAccepted !== false) {
        const capturedSource = activeSession.source;
        const trashCenter = resolveTrashDropCenterPoint(targetZone, point);
        const discardOutcome = capturedSource.discard!.onDiscard();
        if (discardOutcome !== false) {
          if (
            discardOutcome &&
            typeof (discardOutcome as Promise<unknown>).then === 'function'
          ) {
            finishDragSession('discarded', trashCenter);
            void (discardOutcome as Promise<unknown>)
              .then((resolved) => {
                if (resolved !== false) {
                  recordDiscardUndo(capturedSource, resolved);
                }
              })
              .catch(() => {});
            return;
          }
          recordDiscardUndo(capturedSource, discardOutcome);
          finishDragSession('discarded', trashCenter);
          return;
        }
      }
      finishDragSession('cancelled', point);
      return;
    }

    const accepted = targetZone.onDrop(activeSession.source.chipPayload, point);
    if (accepted !== false) {
      finishDragSession('dropped', point);
      return;
    }
  }

  finishDragSession('cancelled', point);
}

function handleGlobalPointerCancel(): void {
  if (pendingDrag) {
    pendingDrag = null;
    detachGlobalListeners();
    return;
  }
  if (activeSession?.phase === 'dragging') {
    finishDragSession('cancelled');
  }
}

function handleGlobalKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  if (pendingDrag) {
    pendingDrag = null;
    detachGlobalListeners();
    return;
  }
  if (activeSession?.phase === 'dragging') {
    event.preventDefault();
    event.stopPropagation();
    finishDragSession('cancelled');
  }
}

function handleGlobalBlur(): void {
  if (pendingDrag) {
    pendingDrag = null;
    detachGlobalListeners();
  }
  if (activeSession?.phase === 'dragging') {
    finishDragSession('cancelled');
  }
}

// ==============================
// 导出命令式控制接口与 React Hooks
// ==============================

/**
 * 在可拖拽 Label 的 `onPointerDown` 中调用，进入待激活态并在移动超过阈值后启动物理随风摇曳拖拽。
 */
export function startPendingLabelDrag(
  event: React.PointerEvent<HTMLElement>,
  params: {
    readonly sourceId: string;
    readonly presentation: InlineLabelPresentation;
    readonly chipPayload: DraggableLabelChipPayload;
    readonly compact?: boolean;
    readonly ghostMode?: 'label' | 'clone';
    readonly targetElement?: HTMLElement | null;
    readonly discard?: DraggableLabelDiscardDescriptor;
    readonly onActivate?: () => void;
  },
): void {
  // 仅响应主键直接按压，放行修饰键点击（如 ⌘+Click 外跳）与右键菜单
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
    return;
  }
  if (typeof window === 'undefined') return;

  const el = params.targetElement ?? event.currentTarget;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  // 阻止浏览器在直按原子 Label 时顺带启动文本选区或原生链接拖拽，点击事件仍正常派发
  event.preventDefault();

  const pointerStart: DragPoint = { x: event.clientX, y: event.clientY };
  const grabOffset: DragPoint = {
    x: Math.max(0, Math.min(rect.width, event.clientX - rect.left)),
    y: Math.max(0, Math.min(rect.height, event.clientY - rect.top)),
  };

  pendingDrag = {
    pointerId: event.pointerId,
    source: {
      id: params.sourceId,
      presentation: params.presentation,
      chipPayload: params.chipPayload,
      sourceRect: {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      },
      pointerStart,
      grabOffset,
      compact: params.compact,
      ...(params.discard ? { discard: params.discard } : {}),
    },
    ghostMode: params.ghostMode,
    sourceElement: el,
    onActivate: params.onActivate,
  };

  attachGlobalListeners();
}

/**
 * 判断刚刚是否完成了一次物理 Label 拖拽，用于拦截松手瞬间浏览器可能补发的合成 `click` 事件。
 */
export function shouldSuppressLabelDragClick(): boolean {
  return activeSession?.phase === 'dragging' || nowMs() < suppressClickUntilMs;
}

/**
 * 主动取消当前进行中的物理 Label 拖拽会话。
 */
export function cancelActiveLabelDrag(): void {
  if (pendingDrag) {
    pendingDrag = null;
    detachGlobalListeners();
  }
  if (activeSession?.phase === 'dragging') {
    finishDragSession('cancelled');
  }
}

/**
 * 向全局物理 Label 拖拽注册表登记一个投放区，返回幂等注销函数。
 */
export function registerLabelDropZone(registration: LabelDropZoneRegistration): () => void {
  dropZones.set(registration.id, registration);
  return () => {
    if (dropZones.get(registration.id) === registration) {
      dropZones.delete(registration.id);
    }
  };
}

/**
 * 读取当前全局活跃的物理 Label 拖拽会话快照。
 */
export function getActiveLabelDragSnapshot(): ActiveLabelDragSession | null {
  return activeSession;
}

/**
 * 订阅全局物理 Label 拖拽会话变化，返回注销函数。
 */
export function subscribeLabelDrag(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 仅用于单元测试重置拖拽管理器全局状态。
 *
 * @internal
 */
export function resetLabelDragManagerForTests(): void {
  detachGlobalListeners();
  clearSettleTimer();
  dismissActiveDiscardUndoToast();
  activeSession = null;
  pendingDrag = null;
  activeDiscardUndo = null;
  activeDiscardUndoToastId = null;
  suppressClickUntilMs = 0;
  dropZones.clear();
  setBodyDraggingFlag(false);
  emitChange();
}

/**
 * 读取最近一次拖拽移除产生的可撤回快照条目（以全局 `useUiStore.toasts` 在场生命周期为准）。
 */
export function getActiveLabelDiscardUndoSnapshot(): ActiveLabelDiscardUndoEntry | null {
  if (!activeDiscardUndo) return null;
  if (
    activeDiscardUndoToastId &&
    !useUiStore.getState().toasts.some((item) => item.id === activeDiscardUndoToastId)
  ) {
    unbindDiscardUndoStoreSubscription();
    activeDiscardUndo = null;
    activeDiscardUndoToastId = null;
    return null;
  }
  return activeDiscardUndo;
}

/**
 * 关闭当前非模态拖拽移除撤回提示（同步移除全局 Toast 队列中的对应条目）。
 */
export function dismissActiveLabelDiscardUndo(entryId?: number): void {
  if (!activeDiscardUndo) return;
  if (entryId !== undefined && activeDiscardUndo.id !== entryId) return;
  dismissActiveDiscardUndoToast();
  activeDiscardUndo = null;
  emitChange();
}

/**
 * 立即执行最近一次拖拽移除的撤回恢复闭包并关闭全局撤回提示条（支持按 `entryId` 隔离防误撤回新条目）。
 */
export async function triggerActiveLabelDiscardUndo(expectedEntryId?: number): Promise<void> {
  const current = getActiveLabelDiscardUndoSnapshot();
  if (!current) return;
  if (expectedEntryId !== undefined && current.id !== expectedEntryId) return;
  dismissActiveDiscardUndoToast();
  activeDiscardUndo = null;
  emitChange();
  await current.onUndo();
}

/**
 * 订阅最近一次拖拽移除产生的非模态撤回状态（6.5 秒全局 Toast 生命周期，外部关闭即同步清空）。
 */
export function useActiveLabelDiscardUndo(): ActiveLabelDiscardUndoEntry | null {
  const [entry, setEntry] = React.useState<ActiveLabelDiscardUndoEntry | null>(() =>
    getActiveLabelDiscardUndoSnapshot(),
  );
  React.useEffect(() => {
    setEntry(getActiveLabelDiscardUndoSnapshot());
    return subscribeLabelDrag(() => {
      setEntry(getActiveLabelDiscardUndoSnapshot());
    });
  }, []);
  return entry;
}

/**
 * 订阅当前全局活跃的物理 Label 拖拽会话快照。
 */
export function useActiveLabelDrag(): ActiveLabelDragSession | null {
  const [session, setSession] = React.useState<ActiveLabelDragSession | null>(() =>
    getActiveLabelDragSnapshot(),
  );
  React.useEffect(() => {
    setSession(getActiveLabelDragSnapshot());
    return subscribeLabelDrag(() => {
      setSession(getActiveLabelDragSnapshot());
    });
  }, []);
  return session;
}

/**
 * 判断指定源 ID 的标签当前是否正被物理拎起拖拽（用于让原位标签轻淡占位；`settling` 阶段立即解除，防止快速二次起拖克隆出虚线残影）。
 */
export function useIsLabelDragSource(sourceId: string | null | undefined): boolean {
  const session = useActiveLabelDrag();
  return Boolean(
    sourceId && session && session.phase === 'dragging' && session.source.id === sourceId,
  );
}

/**
 * 将某个 DOM 容器注册为物理 Label 投放区（例如对话输入舱卡片），并返回实时悬停状态用于渲染高光反馈。
 */
export function useLabelDropZone(options: {
  readonly id: string;
  readonly kind?: LabelDropZoneKind;
  readonly priority?: number;
  readonly hitSlopPx?: number;
  readonly elementRef: React.RefObject<HTMLElement | null>;
  readonly disabled?: boolean;
  readonly accepts?: (
    payload: DraggableLabelChipPayload,
    source?: DraggableLabelSource,
  ) => boolean;
  readonly onDrop: (payload: DraggableLabelChipPayload, point: DragPoint) => boolean | void;
}): {
  /** 当前是否存在任意活跃的物理 Label 拖拽会话（且满足本投放区准入条件）。 */
  readonly isDraggingAny: boolean;
  /** 当前拖拽中的 Label 是否正悬停在本投放区上方。 */
  readonly isHovered: boolean;
  /** 当 `isHovered === true` 时的实时指针视口坐标，供编辑器渲染落点插入线。 */
  readonly hoverPoint: DragPoint | null;
} {
  const { id, kind, priority, hitSlopPx, elementRef, disabled = false, accepts, onDrop } = options;
  const onDropRef = React.useRef(onDrop);
  onDropRef.current = onDrop;
  const disabledRef = React.useRef(disabled);
  disabledRef.current = disabled;
  const acceptsRef = React.useRef(accepts);
  acceptsRef.current = accepts;

  React.useEffect(() => {
    return registerLabelDropZone({
      id,
      kind,
      priority,
      ...(hitSlopPx !== undefined ? { hitSlopPx } : {}),
      getElement: () => elementRef.current,
      isDisabled: () => disabledRef.current,
      accepts: (payload, source) =>
        acceptsRef.current ? acceptsRef.current(payload, source) : true,
      onDrop: (payload, point) => onDropRef.current(payload, point),
    });
  }, [elementRef, hitSlopPx, id, kind, priority]);

  const session = useActiveLabelDrag();
  const acceptsCurrent =
    !session ||
    !acceptsRef.current ||
    acceptsRef.current(session.source.chipPayload, session.source);
  const isDraggingAny = Boolean(
    session && session.phase === 'dragging' && !disabled && acceptsCurrent,
  );
  const isHovered = Boolean(isDraggingAny && session?.hoveredZoneId === id);

  return {
    isDraggingAny,
    isHovered,
    hoverPoint: isHovered && session ? session.pointer : null,
  };
}
