import * as React from 'react';
import { createPortal } from 'react-dom';
import { GitBranch, Pencil, Pin, Trash2 } from 'lucide-react';
import type { SessionSummary__Output } from '@shared/types/index';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

export interface SessionContextMenuAnchor {
  readonly session: SessionSummary__Output;
  readonly x: number;
  readonly y: number;
}

export interface SessionContextMenuProps {
  /** Active menu anchor (session + viewport coordinates); null when closed. */
  anchor: SessionContextMenuAnchor | null;
  /** Called to close the context menu popover. */
  onClose: () => void;
  /** Notifies parent (e.g. Hover Peek) whether menu or child modals are currently open. */
  onOverlayLockChange?: (locked: boolean) => void;
  /** Optional callback after navigation / right-side action completes. */
  onNavigateDone?: () => void;
}

const MENU_WIDTH = 196;
const MENU_HEIGHT = 172;
const VIEWPORT_PADDING = 8;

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

function hasSessionIsolatedWorktree(session: SessionSummary__Output | null): boolean {
  if (!session) return false;
  const wt = session.worktreePath?.trim();
  const root = session.workspaceRoot?.trim();
  return Boolean(wt && wt !== root);
}

/**
 * Floating Z-30 context menu and Z-40 rename / delete confirmation modals
 * for Sidebar conversation rows (`design/0007 §3` & `v2 prototype`).
 */
export const SessionContextMenu: React.FC<SessionContextMenuProps> = ({
  anchor,
  onClose,
  onOverlayLockChange,
  onNavigateDone,
}) => {
  const menuRef = React.useRef<HTMLDivElement | null>(null);

  const pinnedSessionIds = useUiStore((s) => s.pinnedSessionIds);
  const localSessionAliases = useUiStore((s) => s.localSessionAliases);
  const togglePinSession = useUiStore((s) => s.togglePinSession);
  const setLocalSessionAlias = useUiStore((s) => s.setLocalSessionAlias);
  const pushToast = useUiStore((s) => s.pushToast);

  const [renameTarget, setRenameTarget] = React.useState<SessionSummary__Output | null>(null);
  const [renameDraft, setRenameDraft] = React.useState('');

  const [deleteTarget, setDeleteTarget] = React.useState<SessionSummary__Output | null>(null);
  const [cleanupWorktree, setCleanupWorktree] = React.useState(true);
  const [deleting, setDeleting] = React.useState(false);

  const overlayLocked = Boolean(anchor || renameTarget || deleteTarget);

  React.useEffect(() => {
    onOverlayLockChange?.(overlayLocked);
  }, [onOverlayLockChange, overlayLocked]);

  React.useEffect(() => {
    return () => {
      onOverlayLockChange?.(false);
    };
  }, [onOverlayLockChange]);

  // Dismiss context menu on outside click, Escape, scroll, or window blur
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

  const activeSession = anchor?.session ?? null;
  const isActivePinned = activeSession
    ? pinnedSessionIds.includes(activeSession.sessionId)
    : false;

  const handleTogglePin = () => {
    if (!activeSession) return;
    const wasPinned = pinnedSessionIds.includes(activeSession.sessionId);
    togglePinSession(activeSession.sessionId);
    pushToast(wasPinned ? '已取消置顶对话' : '已置顶对话');
    onClose();
  };

  const handleOpenRename = () => {
    if (!activeSession) return;
    const currentLabel =
      localSessionAliases[activeSession.sessionId]?.trim() ||
      activeSession.title?.trim() ||
      '';
    setRenameDraft(currentLabel);
    setRenameTarget(activeSession);
    onClose();
  };

  const handleOpenGitInRightSide = () => {
    if (!activeSession) return;
    const ws = useWorkspaceStore.getState();
    if (activeSession.workspaceRoot) {
      ws.setWorkspaceRoot(activeSession.workspaceRoot);
      void ws.loadWorkspaceGit(activeSession.workspaceRoot);
    }
    ws.openRightSideForDiff(null, 0);
    onClose();
    onNavigateDone?.();
  };

  const handleOpenDelete = () => {
    if (!activeSession) return;
    setCleanupWorktree(hasSessionIsolatedWorktree(activeSession));
    setDeleteTarget(activeSession);
    onClose();
  };

  const handleConfirmRename = (event: React.FormEvent) => {
    event.preventDefault();
    if (!renameTarget) return;
    const trimmed = renameDraft.trim();
    if (!trimmed) return;
    setLocalSessionAlias(renameTarget.sessionId, trimmed);
    pushToast('已更新本地对话名称（仅本机生效）');
    setRenameTarget(null);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    const target = deleteTarget;
    const isolated = hasSessionIsolatedWorktree(target);
    const shouldCleanup = isolated && cleanupWorktree;
    setDeleting(true);
    try {
      await useSessionStore.getState().deleteSession({
        sessionId: target.sessionId,
        cleanupWorktree: shouldCleanup,
      });
      const uiState = useUiStore.getState();
      if (uiState.pinnedSessionIds.includes(target.sessionId)) {
        uiState.togglePinSession(target.sessionId);
      }
      if (uiState.localSessionAliases[target.sessionId]) {
        uiState.setLocalSessionAlias(target.sessionId, '');
      }
      pushToast(shouldCleanup ? '已删除对话并清理关联的隔离 Worktree' : '已删除对话');
      setDeleteTarget(null);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      pushToast(`删除对话失败：${reason}`, 'error');
    } finally {
      setDeleting(false);
    }
  };

  const menuPosition = anchor ? clampMenuPosition(anchor.x, anchor.y) : null;
  const deleteHasWorktree = hasSessionIsolatedWorktree(deleteTarget);
  const deleteDisplayName = deleteTarget
    ? localSessionAliases[deleteTarget.sessionId]?.trim() ||
      deleteTarget.title?.trim() ||
      '新对话'
    : '';

  const menuNode =
    anchor && menuPosition ? (
      <div
        ref={menuRef}
        role="menu"
        aria-label="对话操作菜单"
        data-slot="session-context-menu"
        className="popover-glass fixed z-[var(--z-popover)] w-48 rounded-xl border border-border p-1 text-[12.5px] text-popover-foreground"
        style={{ left: menuPosition.left, top: menuPosition.top }}
        onContextMenu={(event) => event.preventDefault()}
      >
        <button
          type="button"
          role="menuitem"
          onClick={handleTogglePin}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent"
        >
          <Pin
            className={
              isActivePinned ? 'size-3.5 text-primary' : 'size-3.5 text-muted-foreground'
            }
            strokeWidth={1.75}
          />
          <span>{isActivePinned ? '取消置顶' : '置顶对话'}</span>
        </button>

        <button
          type="button"
          role="menuitem"
          onClick={handleOpenRename}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent"
        >
          <Pencil className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
          <span>重命名对话</span>
        </button>

        <button
          type="button"
          role="menuitem"
          onClick={handleOpenGitInRightSide}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent"
        >
          <GitBranch className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
          <span>在右侧打开 Git</span>
        </button>

        <div className="my-1 h-px bg-border" role="separator" />

        <button
          type="button"
          role="menuitem"
          onClick={handleOpenDelete}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-destructive tx-fast cursor-pointer hover:bg-destructive/10"
        >
          <Trash2 className="size-3.5" strokeWidth={1.75} />
          <span>删除对话…</span>
        </button>
      </div>
    ) : null;

  return (
    <>
      {menuNode && typeof document !== 'undefined' && document.body
        ? createPortal(menuNode, document.body)
        : null}

      {/* Z-40 重命名对话轻弹窗 */}
      <Dialog
        open={Boolean(renameTarget)}
        onOpenChange={(open) => {
          if (!open) setRenameTarget(null);
        }}
      >
        <DialogContent className="z-[var(--z-modal)] max-w-md">
          <DialogHeader>
            <DialogTitle>重命名对话</DialogTitle>
            <DialogDescription>
              修改该对话在侧边栏中的显示名称。当前名称保存在本机偏好中（仅本机生效）。
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleConfirmRename} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="zephyr-session-rename-input"
                className="text-[12.5px] font-medium text-foreground"
              >
                对话名称
              </label>
              <input
                id="zephyr-session-rename-input"
                type="text"
                value={renameDraft}
                onChange={(event) => setRenameDraft(event.target.value)}
                placeholder="输入新的对话名称…"
                maxLength={160}
                autoFocus
                className="flex h-9 w-full rounded-lg border border-input bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus-visible:outline-none"
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setRenameTarget(null)}
              >
                取消
              </Button>
              <Button type="submit" size="sm" disabled={!renameDraft.trim()}>
                保存名称
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Z-40 删除对话确认弹窗 */}
      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeleteTarget(null);
        }}
      >
        <DialogContent className="z-[var(--z-modal)] max-w-md">
          <DialogHeader>
            <DialogTitle>删除对话</DialogTitle>
            <DialogDescription>
              确定删除「{deleteDisplayName}」吗？该操作不可撤销，会话记录将从当前节点移除。
            </DialogDescription>
          </DialogHeader>

          {deleteHasWorktree ? (
            <label className="flex items-start gap-2.5 rounded-lg bg-muted/60 px-3 py-2.5 text-[12.5px] text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={cleanupWorktree}
                onChange={(event) => setCleanupWorktree(event.target.checked)}
                disabled={deleting}
                className="mt-0.5 accent-[var(--primary)]"
              />
              <span className="min-w-0 space-y-0.5">
                <span className="block font-medium">同时清理关联的隔离 Worktree</span>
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
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
            >
              {deleting ? '删除中…' : '确认删除'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
SessionContextMenu.displayName = 'SessionContextMenu';
