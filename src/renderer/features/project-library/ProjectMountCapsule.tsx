/**
 * `[Renderer]` 顶栏与欢迎舞台通用的动态挂载项目胶囊与 Popover 控制面板。
 *
 * @remarks
 * 对应设计与故障复盘见 `design/0016`、`design/0017` 与 `incidents/0004`：
 * - 0 挂载态展示轻量 `FolderPlus` +「挂载项目」胶囊；
 * - 1..N 挂载态展示当前聚焦/主挂载仓名、Worktree 分支及 `+N` 克制计数；
 * - 遇 `status === 'missing'` 悬空挂载时展示琥珀告警标记与重定位直达入口；
 * - Popover 严格运行于 `Z-30` 并通过 `useUiStore.setPopoverOpen` 广播全局遮挡信号；
 * - 支持一键勾选/取消已登记项目库、切换已有 Worktree / 新建分支 Worktree / 回切主仓，
 *   并在命中活跃 Turn 写锁冲突时提示等待或确认强制切换（`force: true`）。
 */

import * as React from 'react';
import {
  AlertTriangle,
  ChevronDown,
  FolderGit2,
  FolderPlus,
  GitBranch,
} from 'lucide-react';
import {
  ERROR_REASONS,
  extractStructuredErrorInfo,
  type ProjectMount__Output,
  type WorktreeInfo__Output,
} from '@shared/types/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import {
  renderAnchoredPortal,
  useAnchoredPortalPosition,
} from '@/components/ui/anchored-portal';
import { orderedDraftRepos } from './workspaceSelection';
import { useWorkspaceSelector } from './useWorkspaceSelector';
import { ProjectCommandPopoverBody } from './ProjectCommandPopoverBody';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import {
  resolveActiveMountForSession,
  resolveSessionMounts,
  useProjectStore,
} from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useOpenProjectsHub } from '@/features/projects';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出 Props 与辅助函数
// ==============================

/**
 * {@link ProjectMountCapsule} 组件属性。
 */
export interface ProjectMountCapsuleProps {
  /** 模式：`'session'` 作用于当前活跃会话（实时调 RPC 增删挂载），`'draft'` 作用于新建会话草稿预选。 */
  mode?: 'session' | 'draft';
  /** 可选目标设备节点 ID（缺省按活跃会话归属节点或聚焦节点解析）。 */
  targetNodeId?: string | null;
  /** Popover 相对触发胶囊的对齐方向，默认 `'start'`。 */
  align?: 'start' | 'end';
  /** 可选附加根容器类名。 */
  className?: string;
}

/**
 * 判断错误是否为工作区脏工作树阻断（`WORKTREE_DIRTY`，可由用户勾选强制切换覆盖）。
 */
export function isWorktreeDirtyError(error: unknown): boolean {
  return extractStructuredErrorInfo(error)?.reason === ERROR_REASONS.WORKTREE_DIRTY;
}

/**
 * 判断错误是否为活跃 Turn 写锁冲突（`FAILED_PRECONDITION`）。
 */
export function isActiveTurnWriteLockError(error: unknown): boolean {
  const reason = extractStructuredErrorInfo(error)?.reason;
  if (reason === ERROR_REASONS.SESSION_RUNNING) return true;
  const message = error instanceof Error ? error.message : String(error ?? '');
  return (
    /FAILED_PRECONDITION/i.test(message) ||
    /active\s*turn/i.test(message) ||
    /\u5199\u9501|\u6b63\u5728\u5199\u5165|\u8fd0\u884c\u4e2d/.test(message)
  );
}

// ==============================
// 内部冲突重试载荷类型
// ==============================

type PendingForceAction =
  | { readonly kind: 'detach'; readonly projectId: string; readonly mountId: string; readonly alias: string }
  | {
      readonly kind: 'switch_worktree';
      readonly projectId: string;
      readonly mountId: string;
      readonly alias: string;
      readonly targetWorktreePath?: string;
      readonly createBranch?: string;
      readonly resetToOrigin?: boolean;
    };

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 动态挂载项目胶囊（支持 0→1→N 挂载、Worktree 热切与悬空告警）。
 */
export const ProjectMountCapsule: React.FC<ProjectMountCapsuleProps> = ({
  mode = 'session',
  targetNodeId: propTargetNodeId,
  align = 'start',
  className,
}) => {
  const { t } = useAppTranslation('projects');
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const session = useSessionStore((s) => s.view.session);
  const sessionNodeId = useSessionStore((s) =>
    s.view.session?.sessionId ? s.nodeIdBySessionId[s.view.session.sessionId] : undefined,
  );
  const effectiveTargetNodeId =
    (propTargetNodeId ?? '').trim() ||
    (mode === 'session' ? (sessionNodeId ?? '') : '') ||
    activeNodeId ||
    '';
  const getScopedClient = React.useCallback(() => {
    const base = getVerdorClient();
    return effectiveTargetNodeId && typeof base.forNode === 'function'
      ? base.forNode(effectiveTargetNodeId)
      : base;
  }, [effectiveTargetNodeId]);

  const registeredRepos = useProjectStore((s) => s.registeredRepos);
  const projectsById = useProjectStore((s) => s.projectsById);
  const activeMountIdBySession = useProjectStore((s) => s.activeMountIdBySession);
  const draftRepoIds = useProjectStore((s) => s.draftRepoIds);
  const unsupportedByNode = useProjectStore((s) => s.unsupportedByNode);
  const mountPopoverRequestId = useProjectStore((s) => s.mountPopoverRequestId);

  const attachMount = useProjectStore((s) => s.attachMount);
  const detachMount = useProjectStore((s) => s.detachMount);
  const switchWorktree = useProjectStore((s) => s.switchWorktree);
  const toggleDraftRepoId = useProjectStore((s) => s.toggleDraftRepoId);
  const setDraftRepoIds = useProjectStore((s) => s.setDraftRepoIds);

  const pushToast = useUiStore((s) => s.pushToast);

  const nodeKey = effectiveTargetNodeId || endpointAddress || 'default';
  const unsupported = Boolean(unsupportedByNode[nodeKey]);

  const isSessionMode = mode === 'session' && Boolean(session?.projectId);
  const mounts = React.useMemo(
    () => (isSessionMode ? resolveSessionMounts(session, projectsById) : []),
    [isSessionMode, projectsById, session],
  );
  const activeMount = React.useMemo(
    () =>
      isSessionMode
        ? resolveActiveMountForSession(session, projectsById, activeMountIdBySession)
        : null,
    [activeMountIdBySession, isSessionMode, projectsById, session],
  );

  const draftSelectedRepos = React.useMemo(
    () => orderedDraftRepos(draftRepoIds, registeredRepos),
    [draftRepoIds, registeredRepos],
  );

  const missingMounts = React.useMemo(
    () => mounts.filter((m) => m.status === 'missing'),
    [mounts],
  );

  const [open, setOpen] = React.useState(false);
  const [busyKey, setBusyKey] = React.useState<string | null>(null);
  const [errorText, setErrorText] = React.useState<string | null>(null);
  const [forceConflict, setForceConflict] = React.useState<{
    message: string;
    action: PendingForceAction;
  } | null>(null);

  // 独立工作目录热切展开状态
  const [expandedMountId, setExpandedMountId] = React.useState<string | null>(null);
  const [worktreesByMountId, setWorktreesByMountId] = React.useState<
    Record<string, WorktreeInfo__Output[]>
  >({});
  const [loadingWtMountId, setLoadingWtMountId] = React.useState<string | null>(null);

  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const popupRef = React.useRef<HTMLDivElement | null>(null);
  const lastRequestIdRef = React.useRef(mountPopoverRequestId);
  const expandedMountIdRef = React.useRef<string | null>(expandedMountId);
  expandedMountIdRef.current = expandedMountId;
  const { isPortaled, portalStyle } = useAnchoredPortalPosition({
    open,
    anchorRef: containerRef,
    popupRef,
    placement: align === 'end' ? 'bottom-end' : 'bottom-start',
    offset: 6,
  });

  React.useEffect(() => {
    if (!open) {
      setExpandedMountId(null);
    }
  }, [open]);

  // 响应 Sidebar 右键菜单或 Right Side 空态按钮触发的打开挂载弹窗请求。
  React.useEffect(() => {
    if (mountPopoverRequestId !== lastRequestIdRef.current) {
      lastRequestIdRef.current = mountPopoverRequestId;
      if (mode === 'session') {
        setOpen(true);
      }
    }
  }, [mode, mountPopoverRequestId]);

  const workspace = useWorkspaceSelector(
    open && !unsupported,
    nodeKey,
    mode === 'draft',
    session,
    effectiveTargetNodeId || undefined,
  );

  // 广播全局 Popover 遮挡态（确保原生嵌入式浏览器冻结不穿透 Z-30 浮层）。
  React.useEffect(() => {
    if (!open) return;
    useUiStore.getState().setPopoverOpen(true);
    return () => {
      useUiStore.getState().setPopoverOpen(false);
    };
  }, [open]);

  // 点击外部或按 Escape 关闭 Popover（放行嵌套二级分支卡片 Portal 内部点击与单层 Esc 消费）。
  React.useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (target?.closest?.('[data-slot="project-branch-popover"]')) {
        return;
      }
      if (
        target &&
        (containerRef.current?.contains(target) || popupRef.current?.contains(target))
      ) {
        return;
      }
      setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        if (expandedMountIdRef.current) {
          return;
        }
        event.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const openProjectsHub = useOpenProjectsHub();

  const handleOpenSettingsLibrary = React.useCallback(
    (detailRepoId?: string) => {
      setOpen(false);
      openProjectsHub(
        detailRepoId ? { view: 'library', detailRepo: detailRepoId } : { view: 'library' },
      );
    },
    [openProjectsHub],
  );

  const handleToggleRepoMount = async (repoId: string, existingMount?: ProjectMount__Output) => {
    if (!isSessionMode || !session?.projectId) {
      toggleDraftRepoId(repoId);
      return;
    }
    setErrorText(null);
    setForceConflict(null);
    setBusyKey(repoId);
    const explicitNode = effectiveTargetNodeId || undefined;
    try {
      if (existingMount) {
        await detachMount(
          {
            projectId: session.projectId,
            mountId: existingMount.mountId,
          },
          explicitNode,
        );
        pushToast(t('capsule.unlinkedToast', { name: existingMount.mountAlias }));
      } else {
        const res = await attachMount(
          {
            projectId: session.projectId,
            repoId,
          },
          explicitNode,
        );
        pushToast(t('capsule.linkedToast', { name: res.mount?.mountAlias || t('common.projectFallback') }));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (existingMount && isActiveTurnWriteLockError(err)) {
        setForceConflict({
          message: t('capsule.detachWriteLockConflict', { name: existingMount.mountAlias }),
          action: {
            kind: 'detach',
            projectId: session.projectId,
            mountId: existingMount.mountId,
            alias: existingMount.mountAlias,
          },
        });
      } else {
        setErrorText(msg);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleCloseWorktreeDrawer = React.useCallback((mountId?: string) => {
    setExpandedMountId((prev) => (!mountId || prev === mountId ? null : prev));
  }, []);

  const handleToggleWorktreeDrawer = async (mount: ProjectMount__Output) => {
    if (expandedMountId === mount.mountId) {
      setExpandedMountId(null);
      return;
    }
    setExpandedMountId(mount.mountId);
    setErrorText(null);
    const targetPath = mount.originRootPath || mount.activeTargetPath;
    if (!targetPath) return;

    setLoadingWtMountId(mount.mountId);
    try {
      const list = await getScopedClient().listWorktrees(targetPath);
      setWorktreesByMountId((prev) => ({ ...prev, [mount.mountId]: list }));
    } catch {
      setWorktreesByMountId((prev) => ({ ...prev, [mount.mountId]: [] }));
    } finally {
      setLoadingWtMountId(null);
    }
  };

  const handleClearAllMounts = async () => {
    if (!isSessionMode || !session?.projectId) {
      setDraftRepoIds([]);
      return;
    }
    if (mounts.length === 0 || busyKey) return;
    setErrorText(null);
    setForceConflict(null);
    setBusyKey('__clear__');
    const explicitNode = effectiveTargetNodeId || undefined;
    try {
      for (const m of mounts) {
        await detachMount({ projectId: session.projectId, mountId: m.mountId }, explicitNode);
      }
      pushToast(t('capsule.clearedAllToast'));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorText(msg);
    } finally {
      setBusyKey(null);
    }
  };

  const handleSwitchWorktree = async (
    mount: ProjectMount__Output,
    opts: { targetWorktreePath?: string; createBranch?: string; resetToOrigin?: boolean; force?: boolean },
  ) => {
    if (!session?.projectId) return;
    setErrorText(null);
    setForceConflict(null);
    setBusyKey(`wt:${mount.mountId}`);
    const explicitNode = effectiveTargetNodeId || undefined;
    try {
      const res = await switchWorktree(
        {
          projectId: session.projectId,
          mountId: mount.mountId,
          targetWorktreePath: opts.targetWorktreePath,
          createBranch: opts.createBranch,
          resetToOrigin: opts.resetToOrigin,
          force: opts.force,
        },
        explicitNode,
      );
      const branchLabel =
        res.mount?.activeWorktreeBranch || (opts.resetToOrigin ? t('common.mainDir') : t('common.worktree'));
      pushToast(t('capsule.switchedBranchToast', { name: mount.mountAlias, branch: branchLabel }));
    } catch (err) {
      const presented = presentError(err);
      const dirtyWorktree = presented.reason === ERROR_REASONS.WORKTREE_DIRTY;
      if (!opts.force && (dirtyWorktree || isActiveTurnWriteLockError(err))) {
        setForceConflict({
          message: dirtyWorktree
            ? presented.message
            : t('capsule.switchWriteLockConflict', { name: mount.mountAlias }),
          action: {
            kind: 'switch_worktree',
            projectId: session.projectId,
            mountId: mount.mountId,
            alias: mount.mountAlias,
            targetWorktreePath: opts.targetWorktreePath,
            createBranch: opts.createBranch,
            resetToOrigin: opts.resetToOrigin,
          },
        });
      } else {
        setErrorText(presented.message);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleAttachWorktree = async (
    mount: ProjectMount__Output,
    opts: { targetWorktreePath?: string; worktreeBranch?: string; createBranch?: string },
  ) => {
    if (!session?.projectId || !mount.repoId) return;
    setErrorText(null);
    setForceConflict(null);
    setBusyKey(`wt:${mount.mountId}`);
    const originRoot = mount.originRootPath || mount.activeTargetPath;
    const explicitNode = effectiveTargetNodeId || undefined;
    const scopedClient = getScopedClient();
    let createdWorktreePath = '';
    try {
      let targetPath = opts.targetWorktreePath?.trim() || '';
      let targetBranch = opts.worktreeBranch?.trim() || '';
      if (opts.createBranch?.trim()) {
        const branchName = opts.createBranch.trim();
        if (typeof scopedClient.createWorktree !== 'function') {
          return;
        }
        const created = await scopedClient.createWorktree({
          workspaceRoot: originRoot,
          branch: branchName,
        });
        targetPath = created.path;
        targetBranch = created.branch || branchName;
        createdWorktreePath = created.path;
      }
      if (!targetPath) {
        return;
      }
      const res = await attachMount(
        {
          projectId: session.projectId,
          repoId: mount.repoId,
          worktreePath: targetPath,
          worktreeBranch: targetBranch || undefined,
        },
        explicitNode,
      );
      createdWorktreePath = '';
      pushToast(t('capsule.attachedParallelToast', { name: res.mount?.mountAlias || targetBranch || t('common.worktree') }));
    } catch (err) {
      if (createdWorktreePath && originRoot && typeof scopedClient.removeWorktree === 'function') {
        void scopedClient
          .removeWorktree({
            workspaceRoot: originRoot,
            worktreePath: createdWorktreePath,
            force: true,
          })
          .catch(() => {});
      }
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleForceConfirm = async () => {
    if (!forceConflict) return;
    const { action } = forceConflict;
    setForceConflict(null);
    const explicitNode = effectiveTargetNodeId || undefined;
    if (action.kind === 'detach') {
      setBusyKey(action.mountId);
      try {
        await detachMount(
          {
            projectId: action.projectId,
            mountId: action.mountId,
            force: true,
          },
          explicitNode,
        );
        pushToast(t('capsule.forceUnlinkedToast', { name: action.alias }));
      } catch (err) {
        setErrorText(err instanceof Error ? err.message : String(err));
      } finally {
        setBusyKey(null);
      }
      return;
    }
    const targetMount = mounts.find((m) => m.mountId === action.mountId);
    if (targetMount) {
      await handleSwitchWorktree(targetMount, {
        targetWorktreePath: action.targetWorktreePath,
        createBranch: action.createBranch,
        resetToOrigin: action.resetToOrigin,
        force: true,
      });
    }
  };

  // 计算触发胶囊的紧凑展示文案（须置于早期 return 之前以严格遵守 React Hook 调用顺序）
  const capsuleDisplay = React.useMemo(() => {
    if (isSessionMode) {
      if (mounts.length === 0) {
        return {
          empty: true,
          label: t('library.addProject'),
          branch: '',
          extraCount: 0,
          hasMissing: false,
          title: t('capsule.sessionEmptyTitle'),
        };
      }
      const primary = activeMount ?? mounts[0];
      return {
        empty: false,
        label: primary.mountAlias,
        branch: primary.activeWorktreeBranch || '',
        extraCount: Math.max(0, mounts.length - 1),
        hasMissing: missingMounts.length > 0,
        title: mounts
          .map((m) => `${m.mountAlias}: ${m.activeTargetPath || m.originRootPath}`)
          .join('\n'),
      };
    }

    // 草稿模式
    if (draftSelectedRepos.length === 0) {
      return {
        empty: true,
        label: t('library.addProject'),
        branch: '',
        extraCount: 0,
        hasMissing: false,
        title: t('capsule.draftEmptyTitle'),
      };
    }
    return {
      empty: false,
      label: draftSelectedRepos[0].displayName,
      branch: '',
      extraCount: Math.max(0, draftSelectedRepos.length - 1),
      hasMissing: false,
      title: draftSelectedRepos.map((r) => `${r.displayName}: ${r.originRootPath}`).join('\n'),
    };
  }, [activeMount, draftSelectedRepos, isSessionMode, missingMounts.length, mounts, t]);

  if (unsupported) {
    return null;
  }

  return (
    <div
      ref={containerRef}
      data-slot="project-mount-capsule"
      className={cn('relative inline-flex shrink-0 items-center', className)}
    >
      <button
        type="button"
        data-slot="project-mount-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={capsuleDisplay.title}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          'inline-flex h-7 max-w-[260px] items-center gap-1.5 rounded-full border px-2.5 text-[12px] tx-fast cursor-pointer',
          capsuleDisplay.hasMissing
            ? 'border-amber/50 bg-amber/10 text-amber hover:bg-amber/15'
            : capsuleDisplay.empty
              ? 'border-dashed border-border bg-transparent text-muted-foreground hover:border-emphasis/50 hover:bg-accent hover:text-foreground'
              : 'border-border bg-card/85 text-foreground hover:bg-accent',
        )}
      >
        {capsuleDisplay.hasMissing ? (
          <AlertTriangle className="size-3.5 shrink-0 text-amber" strokeWidth={1.75} />
        ) : capsuleDisplay.empty ? (
          <FolderPlus className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} />
        ) : (
          <FolderGit2 className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} />
        )}

        <span className="min-w-0 truncate font-mono text-[12px]">{capsuleDisplay.label}</span>

        {capsuleDisplay.branch ? (
          <span className="inline-flex max-w-[96px] items-center gap-0.5 truncate rounded bg-muted px-1 py-0.5 font-mono text-[10.5px] text-muted-foreground">
            <GitBranch className="size-2.5 shrink-0" strokeWidth={1.75} />
            <span className="truncate">{capsuleDisplay.branch}</span>
          </span>
        ) : null}

        {capsuleDisplay.extraCount > 0 ? (
          <span className="shrink-0 rounded-full bg-emphasis/12 px-1.5 py-0.2 font-mono text-[10.5px] font-medium text-emphasis tabular">
            +{capsuleDisplay.extraCount}
          </span>
        ) : null}

        <ChevronDown
          className={cn(
            'size-3 shrink-0 text-muted-foreground transition-transform duration-150',
            open && 'rotate-180',
          )}
          strokeWidth={1.75}
        />
      </button>

      {open
        ? renderAnchoredPortal(
            <div
              ref={popupRef}
              role="dialog"
              aria-label={t('capsule.popoverAria')}
              data-slot="project-mount-popover"
              style={portalStyle}
              className={cn(
                'popover-glass z-[var(--z-popover)] w-[min(396px,calc(100vw-24px))] overflow-hidden rounded-xl border border-[var(--popover-border)] p-0 text-[12px] text-popover-foreground',
                !isPortaled && 'absolute top-[calc(100%+6px)]',
                !isPortaled && (align === 'end' ? 'right-0' : 'left-0'),
              )}
            >
              <ProjectCommandPopoverBody
                key={`${nodeKey}:${mode}:${session?.sessionId}:${session?.projectId}`}
                workspace={workspace}
                isSessionMode={isSessionMode}
                registeredRepos={registeredRepos}
                mounts={mounts}
                draftRepoIds={draftRepoIds}
                busyKey={busyKey}
                expandedMountId={expandedMountId}
                loadingWtMountId={loadingWtMountId}
                worktreesByMountId={worktreesByMountId}
                onToggleRepo={handleToggleRepoMount}
                onClearAll={handleClearAllMounts}
                onToggleWorktree={handleToggleWorktreeDrawer}
                onCloseWorktree={handleCloseWorktreeDrawer}
                onSwitchWorktree={handleSwitchWorktree}
                onAttachWorktree={isSessionMode ? handleAttachWorktree : undefined}
                allowCreateBranch={isSessionMode}
                missingMounts={missingMounts}
                forceConflict={forceConflict}
                onCancelForceConflict={() => setForceConflict(null)}
                onConfirmForceConflict={handleForceConfirm}
                errorText={errorText}
                onOpenProjectSettings={handleOpenSettingsLibrary}
                onClose={() => setOpen(false)}
              />
            </div>,
          )
        : null}
    </div>
  );
};
ProjectMountCapsule.displayName = 'ProjectMountCapsule';
