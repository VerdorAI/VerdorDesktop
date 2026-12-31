/**
 * `[Renderer]` 侧边栏对话行精简右键及 `⋯` 上下文菜单（`Z-30`）与安全删除确认弹窗（`Z-40`）。
 *
 * @remarks
 * 遵循 `design/0027` 视觉克制原则，菜单仅保留 5 项高频清晰动作：
 * 1. 「编辑对话…」→ 打开 {@link EditSessionModal} 一站式修改名称、多选关联项目与标签；
 * 2. 「管理与新建标签…」→ 打开 {@link EditSessionModal} 并自动展开内联新建标签表单；
 * 3. 分隔线 + 「置顶对话 / 取消置顶」；
 * 4. 若会话当前处于未读态，展示「标记为已读」；
 * 5. 分隔线 + 「删除对话…」→ 弹出安全删除确认弹窗（含独立 Worktree 清理勾选框）。
 */

import * as React from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from '@tanstack/react-router';
import { useArchiveActions } from '@/features/archive/ArchiveProvider';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useArchiveStore } from '@/stores/archive.store';
import { formatKeybindingHint } from '@/lib/keybindings';
import { presentError } from '@/lib/presentError';
import { Archive, CheckCheck, Loader2, Pencil, Pin, Tag, Trash2 } from 'lucide-react';
import { isSubSessionActive, type SessionSummary__Output } from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { useIsInsideModal } from '@/components/ui/modal-layer-context';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import {
  deriveSidebarSessionIndicator,
  getLocalSessionAlias,
  getSessionReadSeq,
  isSessionPinned,
  useUiStore,
} from '@/stores/ui.store';
import { parseLatestSeq } from './projectTreeHelpers';

// ==============================
// 导出公共类型与组件 Props
// ==============================

/**
 * {@link SessionContextMenu} 的锚点定位描述。
 */
export interface SessionContextMenuAnchor {
  /** 触发菜单的会话摘要对象。 */
  readonly session: SessionSummary__Output;

  /** 可选会话归属节点 ID（多设备混排时用于定向操作）。 */
  readonly nodeId?: string;

  /** 菜单触发点的视口横向坐标（像素）。 */
  readonly x: number;

  /** 菜单触发点的视口纵向坐标（像素）。 */
  readonly y: number;

  /** 可选覆盖展示标题（未传时按本地别名 ＞ 原始标题 ＞ 新对话解析）。 */
  readonly displayTitle?: string;

  /** 可选覆盖置顶状态（未传时从 `useUiStore.pinnedSessionIds` 推导）。 */
  readonly isPinned?: boolean;

  /** 可选覆盖未读状态（未传时自动结合 `sessionReadSeq` 与会话最新序号推导）。 */
  readonly isUnread?: boolean;
}

/**
 * {@link SessionContextMenu} 组件属性。
 */
export interface SessionContextMenuProps {
  /** 当前打开菜单的会话与视口坐标；传入 `null` 时关闭菜单浮层。 */
  anchor: SessionContextMenuAnchor | null;

  /** 请求关闭上下文菜单浮层的回调。 */
  onClose: () => void;

  /**
   * 通知父级容器当前是否存在活跃菜单或删除确认弹窗，
   * 用于锁定 {@link ./SidebarHoverPeek#SidebarHoverPeek | SidebarHoverPeek} 的自动离开收起计时器。
   */
  onOverlayLockChange?: (locked: boolean) => void;

  /** 兼容保留的导航完成回调。 */
  onNavigateDone?: () => void;

  /** 可选覆盖展示标题（优先级低于 `anchor.displayTitle`）。 */
  displayTitle?: string;

  /** 可选覆盖置顶状态（优先级低于 `anchor.isPinned`）。 */
  isPinned?: boolean;

  /** 可选覆盖未读状态（优先级低于 `anchor.isUnread`）。 */
  isUnread?: boolean;

  /** 点击「标记为已读」时的自定义回调；未传时默认写入本地与远端已读位点。 */
  onMarkRead?: (session: SessionSummary__Output) => void;
}

// ==============================
// 私有布局常量与辅助函数
// ==============================

const MENU_WIDTH = 204;     // 上下文菜单固定宽度（像素）
const MENU_HEIGHT = 252;    // 估算菜单高度（像素），用于视口防溢出钳制
const VIEWPORT_PADDING = 8; // 距视口四边的安全留白（像素）

// 将菜单弹出坐标限制在当前视口可见范围内
function clampMenuPosition(x: number, y: number): { left: number; top: number } {
  if (typeof window === 'undefined') {
    return { left: x, top: y };
  }
  const maxLeft = Math.max(VIEWPORT_PADDING, window.innerWidth - MENU_WIDTH - VIEWPORT_PADDING);
  const maxTop = Math.max(VIEWPORT_PADDING, window.innerHeight - MENU_HEIGHT - VIEWPORT_PADDING);
  return {
    left: Math.max(VIEWPORT_PADDING, Math.min(x, maxLeft)),
    top: Math.max(VIEWPORT_PADDING, Math.min(y, maxTop)),
  };
}

// 判断会话是否挂载了独立于主工作区根目录的隔离 Worktree 路径
function hasSessionIsolatedWorktree(session: SessionSummary__Output | null): boolean {
  if (!session) return false;
  const wt = session.worktreePath?.trim();
  const root = session.workspaceRoot?.trim();
  return Boolean(wt && wt !== root);
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 侧边栏对话行统一精简上下文菜单（Z-30）与安全删除确认对话框（Z-40）。
 */
export const SessionContextMenu: React.FC<SessionContextMenuProps> = ({
  anchor,
  onClose,
  onOverlayLockChange,
  onNavigateDone,
  displayTitle: propDisplayTitle,
  isPinned: propIsPinned,
  isUnread: propIsUnread,
  onMarkRead,
}) => {
  const { t } = useAppTranslation('nav');
  const navigate = useNavigate();
  const menuRef = React.useRef<HTMLDivElement | null>(null);

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const pinnedSessionIds = useUiStore((s) => s.pinnedSessionIds);
  const localSessionAliases = useUiStore((s) => s.localSessionAliases);
  const sessionReadSeq = useUiStore((s) => s.sessionReadSeq);
  const togglePinSession = useUiStore((s) => s.togglePinSession);
  const markSessionRead = useUiStore((s) => s.markSessionRead);
  const openEditSessionModal = useUiStore((s) => s.openEditSessionModal);
  const pushToast = useUiStore((s) => s.pushToast);

  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const activeTurnStatus = useSessionStore((s) => s.activeTurn?.status);
  const pendingApprovalBySession = useSessionStore((s) => s.pendingApprovalBySession);
  const subSessionsByParentId = useSessionStore((s) => s.subSessionsByParentId);

  const [deleteTarget, setDeleteTarget] = React.useState<SessionSummary__Output | null>(null);
  const [cleanupWorktree, setCleanupWorktree] = React.useState(true);
  const [deleting, setDeleting] = React.useState(false);
  const [allowDismissWhileDeleting, setAllowDismissWhileDeleting] = React.useState(false);
  React.useEffect(() => {
    if (!deleting) {
      setAllowDismissWhileDeleting(false);
      return;
    }
    const timer = setTimeout(() => setAllowDismissWhileDeleting(true), 5_000);
    return () => clearTimeout(timer);
  }, [deleting]);

  const overlayLocked = Boolean(anchor || deleteTarget);

  React.useEffect(() => {
    onOverlayLockChange?.(overlayLocked);
  }, [onOverlayLockChange, overlayLocked]);

  React.useEffect(() => {
    return () => {
      onOverlayLockChange?.(false);
    };
  }, [onOverlayLockChange]);

  // 点击菜单外部、按下 Escape 或窗口失焦时自动关闭浮动菜单
  React.useEffect(() => {
    if (!anchor) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (menuRef.current && menuRef.current.contains(event.target as Node)) {
        return;
      }
      onClose();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };

    const handleWindowBlur = () => {
      onClose();
    };

    window.addEventListener('mousedown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [anchor, onClose]);

  const { archive } = useArchiveActions();
  const archiveByNode = useArchiveStore((s) => s.byNode);
  const topArchiveSupported = useArchiveStore((s) => s.supported);
  const archivingSessionIds = useArchiveStore((s) => s.archivingSessionIds);
  const shortcut = useUiStore((s) => s.customKeybindings['archive-session']);
  const activeSession = anchor?.session ?? null;
  const targetSessionNodeId =
    anchor?.nodeId ||
    (activeSession ? useSessionStore.getState().getSessionNodeId(activeSession.sessionId) : null) ||
    activeNodeId ||
    undefined;
  const supported =
    (targetSessionNodeId && archiveByNode[targetSessionNodeId]?.supported) || topArchiveSupported;
  const isActiveArchiving = Boolean(
    activeSession &&
      (archivingSessionIds[activeSession.sessionId] ||
        (targetSessionNodeId &&
          archiveByNode[targetSessionNodeId]?.archivingSessionIds?.[activeSession.sessionId])),
  );
  const insideModal = useIsInsideModal();

  const isActivePinned = React.useMemo(() => {
    if (!activeSession) return false;
    if (typeof anchor?.isPinned === 'boolean') return anchor.isPinned;
    if (typeof propIsPinned === 'boolean') return propIsPinned;
    return (
      Boolean(activeSession.pinned) ||
      isSessionPinned(pinnedSessionIds, targetSessionNodeId, activeSession.sessionId)
    );
  }, [activeSession, anchor?.isPinned, pinnedSessionIds, propIsPinned, targetSessionNodeId]);

  const isActiveUnread = React.useMemo(() => {
    if (!activeSession) return false;
    if (typeof anchor?.isUnread === 'boolean') return anchor.isUnread;
    if (typeof propIsUnread === 'boolean') return propIsUnread;

    const latestSeq = parseLatestSeq(activeSession);
    const remoteReadSeq = Number.parseInt(activeSession.lastReadSeq || '0', 10) || 0;
    const localReadSeq = getSessionReadSeq(
      sessionReadSeq,
      targetSessionNodeId,
      activeSession.sessionId,
    );
    const effectiveReadSeq = Math.max(localReadSeq, remoteReadSeq);

    const isWaitingAsync =
      activeSession.foregroundPhase === 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC' ||
      String(activeSession.foregroundPhase ?? '') === '4';
    const hasActiveSubSession = (subSessionsByParentId[activeSession.sessionId] ?? []).some(
      (child) => isSubSessionActive(child),
    );
    const isStreaming =
      activeSession.turnStatus === 'TURN_STATUS_RUNNING' ||
      (activeSession.sessionId === activeSessionId && activeTurnStatus === 'running') ||
      isWaitingAsync ||
      hasActiveSubSession;
    const isFailed = activeSession.turnStatus === 'TURN_STATUS_FAILED';

    const indicator = deriveSidebarSessionIndicator({
      sessionId: activeSession.sessionId,
      activeSessionId,
      pendingApprovalCount: pendingApprovalBySession[activeSession.sessionId] ?? 0,
      isStreaming,
      isFailed,
      latestSeq,
      lastReadSeq: effectiveReadSeq,
    });
    return indicator === 'unread';
  }, [
    activeSession,
    activeSessionId,
    activeTurnStatus,
    anchor?.isUnread,
    pendingApprovalBySession,
    propIsUnread,
    sessionReadSeq,
    subSessionsByParentId,
    targetSessionNodeId,
  ]);

  const handleOpenEditSession = () => {
    if (!activeSession) return;
    openEditSessionModal(activeSession.sessionId, false);
    onClose();
  };

  const handleOpenManageTags = () => {
    if (!activeSession) return;
    openEditSessionModal(activeSession.sessionId, true);
    onClose();
  };

  const handleTogglePin = () => {
    if (!activeSession) return;
    const nextPinned = !isActivePinned;
    togglePinSession(activeSession.sessionId, targetSessionNodeId);
    void useSessionStore
      .getState()
      .updateSessionMetadata(
        {
          sessionId: activeSession.sessionId,
          pinned: nextPinned,
        },
        targetSessionNodeId,
      )
      .catch(() => {
        // 旧版服务端不支持持久化置顶时，本机偏好已生效，静默忽略
      });
    pushToast(
      nextPinned
        ? t('sidebar.contextMenu.toastPinned')
        : t('sidebar.contextMenu.toastUnpinned'),
    );
    onClose();
  };

  const handleMarkRead = () => {
    if (!activeSession) return;
    if (onMarkRead) {
      onMarkRead(activeSession);
    } else {
      const latestSeq = parseLatestSeq(activeSession);
      if (latestSeq > 0) {
        markSessionRead(activeSession.sessionId, latestSeq, targetSessionNodeId);
        void useSessionStore
          .getState()
          .updateSessionMetadata(
            {
              sessionId: activeSession.sessionId,
              lastReadSeq: latestSeq,
            },
            targetSessionNodeId,
          )
          .catch(() => {
            // 旧版服务端不支持远端已读位点同步时，本机持久化已生效，静默忽略
          });
      }
      pushToast(t('sidebar.contextMenu.toastMarkedRead'), 'success');
    }
    onClose();
  };

  const [deleteTargetNodeId, setDeleteTargetNodeId] = React.useState<string | undefined>(undefined);

  const handleOpenDelete = () => {
    if (!activeSession) return;
    setCleanupWorktree(hasSessionIsolatedWorktree(activeSession));
    setDeleteTarget(activeSession);
    setDeleteTargetNodeId(targetSessionNodeId);
    onClose();
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    const target = deleteTarget;
    const resolvedDeleteNodeId =
      deleteTargetNodeId ||
      useSessionStore.getState().getSessionNodeId(target.sessionId) ||
      undefined;
    const isolated = hasSessionIsolatedWorktree(target);
    const shouldCleanup = isolated && cleanupWorktree;
    const currentHash = typeof window !== 'undefined' ? window.location.hash : '';
    const routeSessionMatch = /^#?\/nodes\/([^/]+)\/sessions\/([^/?#]+)/.exec(currentHash);
    const routeNodeId = routeSessionMatch ? decodeURIComponent(routeSessionMatch[1]) : null;
    const routeSessionId = routeSessionMatch ? decodeURIComponent(routeSessionMatch[2]) : null;
    const wasViewingDeleted =
      routeSessionId === target.sessionId ||
      useSessionStore.getState().activeSessionId === target.sessionId;
    setDeleting(true);
    try {
      await useSessionStore.getState().deleteSession({
        sessionId: target.sessionId,
        ...(resolvedDeleteNodeId ? { nodeId: resolvedDeleteNodeId } : {}),
        cleanupWorktree: shouldCleanup,
      });
      const uiState = useUiStore.getState();
      if (isSessionPinned(uiState.pinnedSessionIds, resolvedDeleteNodeId, target.sessionId)) {
        uiState.togglePinSession(target.sessionId, resolvedDeleteNodeId);
      }
      if (getLocalSessionAlias(uiState.localSessionAliases, resolvedDeleteNodeId, target.sessionId)) {
        uiState.setLocalSessionAlias(target.sessionId, '', resolvedDeleteNodeId);
      }
      if (wasViewingDeleted) {
        const sessionStoreState = useSessionStore.getState();
        const nextActiveId = sessionStoreState.activeSessionId;
        const nextActiveNodeId =
          sessionStoreState.activeSessionKey?.nodeId ||
          (nextActiveId ? sessionStoreState.getSessionNodeId(nextActiveId) : null) ||
          resolvedDeleteNodeId ||
          activeNodeId ||
          routeNodeId;
        if (nextActiveId && nextActiveNodeId) {
          void navigate({
            to: '/nodes/$nodeId/sessions/$sessionId',
            params: { nodeId: nextActiveNodeId, sessionId: nextActiveId },
            replace: true,
          });
        } else if (!nextActiveId) {
          useProjectStore.getState().setDraftRepoIds([]);
          const fallbackNodeId = resolvedDeleteNodeId || activeNodeId || routeNodeId;
          if (fallbackNodeId) {
            void navigate({
              to: '/nodes/$nodeId',
              params: { nodeId: fallbackNodeId },
              replace: true,
            });
          } else {
            void navigate({ to: '/connect', replace: true });
          }
        }
        onNavigateDone?.();
      }
      pushToast(
        shouldCleanup
          ? t('sidebar.contextMenu.toastDeletedWithWorktree')
          : t('sidebar.contextMenu.toastDeleted'),
      );
      setDeleteTarget(null);
      setDeleteTargetNodeId(undefined);
    } catch (err) {
      const reason = presentError(err).message;
      pushToast(t('sidebar.contextMenu.toastDeleteFailed', { reason }), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const menuPosition = anchor ? clampMenuPosition(anchor.x, anchor.y) : null;
  const deleteHasWorktree = hasSessionIsolatedWorktree(deleteTarget);
  const deleteDisplayName = deleteTarget
    ? (anchor?.session.sessionId === deleteTarget.sessionId
        ? anchor.displayTitle?.trim() || propDisplayTitle?.trim()
        : undefined) ||
      getLocalSessionAlias(localSessionAliases, deleteTargetNodeId, deleteTarget.sessionId) ||
      deleteTarget.title?.trim() ||
      t('sidebar.projectTree.newChatFallback')
    : '';

  const menuNode =
    anchor && menuPosition ? (
      <div
        ref={menuRef}
        role="menu"
        aria-label={t('sidebar.contextMenu.ariaLabel')}
        data-slot="session-context-menu"
        className={
          insideModal
            ? 'popover-glass fixed z-[calc(var(--z-modal)+1)] w-[204px] rounded-xl border border-border p-1 text-[12.5px] text-popover-foreground'
            : 'popover-glass fixed z-[var(--z-popover)] w-[204px] rounded-xl border border-border p-1 text-[12.5px] text-popover-foreground'
        }
        style={{ left: menuPosition.left, top: menuPosition.top }}
        onContextMenu={(event) => event.preventDefault()}
      >
        <button
          type="button"
          role="menuitem"
          data-slot="session-menu-edit"
          onClick={handleOpenEditSession}
          className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent"
        >
          <Pencil className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
          <span>{t('sidebar.contextMenu.editSession')}</span>
        </button>

        <button
          type="button"
          role="menuitem"
          data-slot="session-menu-manage-tags"
          onClick={handleOpenManageTags}
          className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent"
        >
          <Tag className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
          <span>{t('sidebar.contextMenu.manageTags')}</span>
        </button>

        <div className="my-1 h-px bg-border" role="separator" />

        <button
          type="button"
          role="menuitem"
          data-slot="session-menu-toggle-pin"
          onClick={handleTogglePin}
          className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent"
        >
          <Pin
            className={
              isActivePinned ? 'size-3.5 text-emphasis' : 'size-3.5 text-muted-foreground'
            }
            strokeWidth={1.75}
          />
          <span>
            {isActivePinned ? t('sidebar.contextMenu.unpin') : t('sidebar.contextMenu.pin')}
          </span>
        </button>

        {isActiveUnread ? (
          <button
            type="button"
            role="menuitem"
            data-slot="session-menu-mark-read"
            onClick={handleMarkRead}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent"
          >
            <CheckCheck className="size-3.5 text-[var(--verdor-done)]" strokeWidth={1.75} />
            <span>{t('sidebar.contextMenu.markRead')}</span>
          </button>
        ) : null}

        {activeSession && !activeSession.parentSessionId && !Number(activeSession.archivedUnixMs) && (
          <button
            type="button"
            role="menuitem"
            data-slot="session-menu-archive"
            disabled={!supported || isActiveArchiving}
            title={
              !supported
                ? t('sidebar.contextMenu.archiveUnsupported')
                : isActiveArchiving
                  ? t('sidebar.contextMenu.archivingSession')
                  : undefined
            }
            className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left tx-fast hover:bg-accent disabled:cursor-wait disabled:opacity-50"
            onClick={() => { onClose(); void archive([activeSession]); }}
          >
            {isActiveArchiving ? (
              <>
                <Loader2 className="size-3.5 animate-spin text-emphasis" strokeWidth={1.75} />
                <span>{t('sidebar.contextMenu.archiving')}</span>
              </>
            ) : (
              <>
                <Archive className="size-3.5" strokeWidth={1.75} />
                <span>{t('sidebar.contextMenu.archiveSession')}</span>
                <kbd className="ml-auto text-[10px] text-muted-foreground">{formatKeybindingHint(shortcut || 'mod+shift+a')}</kbd>
              </>
            )}
          </button>
        )}
        <div className="my-1 h-px bg-border" role="separator" />

        <button
          type="button"
          role="menuitem"
          data-slot="session-menu-delete"
          onClick={handleOpenDelete}
          className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-destructive tx-fast cursor-pointer hover:bg-destructive/10"
        >
          <Trash2 className="size-3.5" strokeWidth={1.75} />
          <span>{t('sidebar.contextMenu.deleteSession')}</span>
        </button>
      </div>
    ) : null;

  return (
    <>
      {menuNode && typeof document !== 'undefined' && document.body
        ? createPortal(menuNode, document.body)
        : null}

      {/* Z-40 删除对话安全确认弹窗 */}
      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && (!deleting || allowDismissWhileDeleting)) setDeleteTarget(null);
        }}
      >
        <DialogContent className="z-[var(--z-modal)] max-w-md">
          <DialogHeader>
            <DialogTitle>{t('sidebar.contextMenu.deleteDialogTitle')}</DialogTitle>
            <DialogDescription>
              {t('sidebar.contextMenu.deleteDialogDesc', { name: deleteDisplayName })}
            </DialogDescription>
          </DialogHeader>

          {deleteHasWorktree ? (
            <label className="flex items-start gap-2.5 rounded-md bg-muted/60 px-3 py-2.5 text-[12.5px] text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={cleanupWorktree}
                onChange={(event) => setCleanupWorktree(event.target.checked)}
                disabled={deleting}
                className="mt-0.5 accent-[var(--primary)]"
              />
              <span className="min-w-0 space-y-0.5">
                <span className="block font-medium">
                  {t('sidebar.contextMenu.cleanupWorktreeLabel')}
                </span>
                {deleteTarget?.worktreePath ? (
                  <span className="block truncate font-mono text-[11px] text-muted-foreground">
                    {deleteTarget.worktreeBranch
                      ? `${deleteTarget.worktreeBranch} · ${deleteTarget.worktreePath}`
                      : deleteTarget.worktreePath}
                  </span>
                ) : null}
              </span>
            </label>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={deleting && !allowDismissWhileDeleting}
              onClick={() => setDeleteTarget(null)}
            >
              {deleting && allowDismissWhileDeleting
                ? t('sidebar.contextMenu.deleteInBackgroundAndClose')
                : t('sidebar.contextMenu.cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
            >
              {deleting
                ? t('sidebar.contextMenu.deleting')
                : t('sidebar.contextMenu.deletePermanently')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
SessionContextMenu.displayName = 'SessionContextMenu';
