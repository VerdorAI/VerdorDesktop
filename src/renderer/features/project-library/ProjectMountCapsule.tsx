/**
 * `[Renderer]` 顶栏与欢迎舞台通用的动态挂载项目胶囊与 Popover 控制面板。
 *
 * @remarks
 * - 0 挂载态展示轻量 `FolderPlus` +「挂载项目」胶囊；
 * - 1..N 挂载态展示当前聚焦/主挂载仓名、Worktree 分支及 `+N` 克制计数；
 * - 遇 `status === 'missing'` 悬空挂载时展示琥珀告警标记与重定位直达入口；
 * - Popover 严格运行于 `Z-30` 并通过 `useUiStore.setPopoverOpen` 广播全局遮挡信号；
 * - 支持一键勾选/取消已登记项目库、切换已有 Worktree / 新建分支 Worktree / 回切主仓，
 *   并在命中活跃 Turn 写锁冲突时提示等待或确认强制切换（`force: true`）。
 */

import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  FolderGit2,
  FolderPlus,
  GitBranch,
  Loader2,
  RotateCcw,
  Settings,
  X,
} from 'lucide-react';
import type { ProjectMount__Output, WorktreeInfo__Output } from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import {
  resolveActiveMountForSession,
  resolveSessionMounts,
  useProjectStore,
} from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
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
  /** Popover 相对触发胶囊的对齐方向，默认 `'start'`。 */
  align?: 'start' | 'end';
  /** 可选附加根容器类名。 */
  className?: string;
}

/**
 * 判断错误是否为活跃 Turn 写锁冲突（`FAILED_PRECONDITION`）。
 */
export function isActiveTurnWriteLockError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return (
    /FAILED_PRECONDITION/i.test(message) ||
    /active\s*turn/i.test(message) ||
    /写锁|正在写入|运行中/.test(message)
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
  align = 'start',
  className,
}) => {
  const navigate = useNavigate();

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const session = useSessionStore((s) => s.view.session);
  const registeredRepos = useProjectStore((s) => s.registeredRepos);
  const projectsById = useProjectStore((s) => s.projectsById);
  const activeMountIdBySession = useProjectStore((s) => s.activeMountIdBySession);
  const draftRepoIds = useProjectStore((s) => s.draftRepoIds);
  const unsupportedByNode = useProjectStore((s) => s.unsupportedByNode);
  const mountPopoverRequestId = useProjectStore((s) => s.mountPopoverRequestId);

  const loadRegisteredRepos = useProjectStore((s) => s.loadRegisteredRepos);
  const attachMount = useProjectStore((s) => s.attachMount);
  const detachMount = useProjectStore((s) => s.detachMount);
  const switchWorktree = useProjectStore((s) => s.switchWorktree);
  const toggleDraftRepoId = useProjectStore((s) => s.toggleDraftRepoId);

  const pushToast = useUiStore((s) => s.pushToast);

  const nodeKey = activeNodeId || endpointAddress || 'default';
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
    () => registeredRepos.filter((r) => draftRepoIds.includes(r.repoId)),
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

  // Worktree 热切展开状态
  const [expandedMountId, setExpandedMountId] = React.useState<string | null>(null);
  const [worktreesByMountId, setWorktreesByMountId] = React.useState<
    Record<string, WorktreeInfo__Output[]>
  >({});
  const [loadingWtMountId, setLoadingWtMountId] = React.useState<string | null>(null);
  const [newBranchName, setNewBranchName] = React.useState('');

  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const lastRequestIdRef = React.useRef(mountPopoverRequestId);

  // 响应 Sidebar 右键菜单或 Right Side 空态按钮触发的打开挂载弹窗请求。
  React.useEffect(() => {
    if (mountPopoverRequestId !== lastRequestIdRef.current) {
      lastRequestIdRef.current = mountPopoverRequestId;
      if (mode === 'session') {
        setOpen(true);
      }
    }
  }, [mode, mountPopoverRequestId]);

  // 广播全局 Popover 遮挡态（确保原生嵌入式浏览器冻结不穿透 Z-30 浮层）。
  React.useEffect(() => {
    if (!open) return;
    useUiStore.getState().setPopoverOpen(true);
    void loadRegisteredRepos();
    return () => {
      useUiStore.getState().setPopoverOpen(false);
    };
  }, [loadRegisteredRepos, open]);

  // 点击外部或按 Escape 关闭 Popover。
  React.useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open]);

  const handleOpenSettingsLibrary = React.useCallback(() => {
    setOpen(false);
    const targetNodeId = activeNodeId || useConnectionStore.getState().activeNodeId;
    if (targetNodeId) {
      void navigate({
        to: '/nodes/$nodeId/settings',
        params: { nodeId: targetNodeId },
        search: { section: 'projects' },
      });
    }
  }, [activeNodeId, navigate]);

  const handleToggleRepoMount = async (repoId: string, existingMount?: ProjectMount__Output) => {
    if (!isSessionMode || !session?.projectId) {
      toggleDraftRepoId(repoId);
      return;
    }
    setErrorText(null);
    setForceConflict(null);
    setBusyKey(repoId);
    try {
      if (existingMount) {
        await detachMount({
          projectId: session.projectId,
          mountId: existingMount.mountId,
        });
        pushToast(`已移出挂载「${existingMount.mountAlias}」`);
      } else {
        const res = await attachMount({
          projectId: session.projectId,
          repoId,
        });
        pushToast(`已挂载「${res.mount?.mountAlias || '项目'}」`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (existingMount && isActiveTurnWriteLockError(err)) {
        setForceConflict({
          message: `当前对话正在写入文件，无法直接移出「${existingMount.mountAlias}」。可等待本轮完成，或强制移出。`,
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

  const handleToggleWorktreeDrawer = async (mount: ProjectMount__Output) => {
    if (expandedMountId === mount.mountId) {
      setExpandedMountId(null);
      return;
    }
    setExpandedMountId(mount.mountId);
    setNewBranchName('');
    setErrorText(null);
    const targetPath = mount.originRootPath || mount.activeTargetPath;
    if (!targetPath) return;

    setLoadingWtMountId(mount.mountId);
    try {
      const list = await getVerdorClient().listWorktrees(targetPath);
      setWorktreesByMountId((prev) => ({ ...prev, [mount.mountId]: list }));
    } catch {
      setWorktreesByMountId((prev) => ({ ...prev, [mount.mountId]: [] }));
    } finally {
      setLoadingWtMountId(null);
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
    try {
      const res = await switchWorktree({
        projectId: session.projectId,
        mountId: mount.mountId,
        targetWorktreePath: opts.targetWorktreePath,
        createBranch: opts.createBranch,
        resetToOrigin: opts.resetToOrigin,
        force: opts.force,
      });
      setNewBranchName('');
      const branchLabel = res.mount?.activeWorktreeBranch || (opts.resetToOrigin ? '主仓' : '新 Worktree');
      pushToast(`已将「${mount.mountAlias}」切换至 ${branchLabel}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!opts.force && isActiveTurnWriteLockError(err)) {
        setForceConflict({
          message: `当前对话正在写入文件，热切「${mount.mountAlias}」可能造成改动跨分支。建议等待本轮结束，或点击强制切换。`,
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
        setErrorText(msg);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleForceConfirm = async () => {
    if (!forceConflict) return;
    const { action } = forceConflict;
    setForceConflict(null);
    if (action.kind === 'detach') {
      setBusyKey(action.mountId);
      try {
        await detachMount({
          projectId: action.projectId,
          mountId: action.mountId,
          force: true,
        });
        pushToast(`已强制移出挂载「${action.alias}」`);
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
          label: '挂载项目',
          branch: '',
          extraCount: 0,
          hasMissing: false,
          title: '为当前对话挂载项目库中的仓库',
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
        label: '挂载项目',
        branch: '',
        extraCount: 0,
        hasMissing: false,
        title: '0 挂载直聊 · 可点击预选项目库中的仓库',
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
  }, [activeMount, draftSelectedRepos, isSessionMode, missingMounts.length, mounts]);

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
              ? 'border-dashed border-border bg-transparent text-muted-foreground hover:border-primary/50 hover:bg-accent hover:text-foreground'
              : 'border-border bg-card/85 text-foreground hover:bg-accent',
        )}
      >
        {capsuleDisplay.hasMissing ? (
          <AlertTriangle className="size-3.5 shrink-0 text-amber" strokeWidth={1.75} />
        ) : capsuleDisplay.empty ? (
          <FolderPlus className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
        ) : (
          <FolderGit2 className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
        )}

        <span className="truncate font-mono text-[12px]">{capsuleDisplay.label}</span>

        {capsuleDisplay.branch ? (
          <span className="inline-flex max-w-[96px] items-center gap-0.5 truncate rounded bg-muted px-1 py-0.5 font-mono text-[10.5px] text-muted-foreground">
            <GitBranch className="size-2.5 shrink-0" strokeWidth={1.75} />
            <span className="truncate">{capsuleDisplay.branch}</span>
          </span>
        ) : null}

        {capsuleDisplay.extraCount > 0 ? (
          <span className="shrink-0 rounded-full bg-primary/12 px-1.5 py-0.2 font-mono text-[10.5px] font-medium text-primary tabular">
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

      {open ? (
        <div
          role="dialog"
          aria-label="管理挂载项目"
          data-slot="project-mount-popover"
          className={cn(
            'popover-glass absolute top-[calc(100%+6px)] z-[var(--z-popover)] w-[340px] max-w-[calc(100vw-24px)] rounded-xl border border-border p-3 text-[12.5px] text-popover-foreground shadow-lg',
            align === 'end' ? 'right-0' : 'left-0',
          )}
        >
          {/* 头部 */}
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="font-medium text-foreground">
              {isSessionMode ? '动态挂载项目与 Worktree' : '预选挂载项目（可不选）'}
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="关闭挂载面板"
              className="flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <X className="size-3.5" strokeWidth={1.75} />
            </button>
          </div>

          {/* 悬空告警 */}
          {missingMounts.length > 0 ? (
            <div
              role="alert"
              data-slot="missing-mount-alert"
              className="mb-2.5 flex items-start gap-2 rounded-lg border border-amber/40 bg-amber/10 px-2.5 py-2 text-[12px] text-foreground"
            >
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber" strokeWidth={1.75} />
              <div className="min-w-0 flex-1 space-y-1">
                <div>
                  {missingMounts.map((m) => m.mountAlias).join('、')} 指向的物理目录已缺失。
                </div>
                <button
                  type="button"
                  onClick={handleOpenSettingsLibrary}
                  className="text-[11.5px] font-medium text-primary underline-offset-4 hover:underline cursor-pointer"
                >
                  前往项目库重定位路径
                </button>
              </div>
            </div>
          ) : null}

          {/* 活跃 Turn 写锁冲突提示 */}
          {forceConflict ? (
            <div
              role="alert"
              data-slot="write-lock-conflict"
              className="mb-2.5 space-y-2 rounded-lg border border-amber/40 bg-amber/10 p-2.5 text-[12px]"
            >
              <p className="text-foreground">{forceConflict.message}</p>
              <div className="flex items-center justify-end gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-[11.5px]"
                  onClick={() => setForceConflict(null)}
                >
                  等待完成
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  className="h-7 px-2 text-[11.5px]"
                  onClick={() => void handleForceConfirm()}
                >
                  强制执行
                </Button>
              </div>
            </div>
          ) : null}

          {errorText ? (
            <div
              role="alert"
              className="mb-2.5 rounded-lg border border-destructive/30 bg-destructive/8 px-2.5 py-1.5 text-[12px] text-destructive"
            >
              {errorText}
            </div>
          ) : null}

          {/* 已挂载仓库的 Worktree 热切列表（仅会话态） */}
          {isSessionMode && mounts.length > 0 ? (
            <div className="mb-2.5 space-y-1.5 border-b border-border/70 pb-2.5">
              <div className="text-[11px] font-medium text-muted-foreground">
                当前已挂载（{mounts.length}）
              </div>
              {mounts.map((mount) => {
                const isExpanded = expandedMountId === mount.mountId;
                const wtList = worktreesByMountId[mount.mountId] ?? [];
                const isBusy = busyKey === `wt:${mount.mountId}` || busyKey === mount.repoId;
                return (
                  <div
                    key={mount.mountId}
                    data-slot="mounted-repo-item"
                    className="rounded-lg border border-border/80 bg-background/60 p-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-mono text-[12px] font-medium text-foreground">
                            {mount.mountAlias}
                          </span>
                          {mount.status === 'missing' ? (
                            <span className="rounded bg-amber/15 px-1 py-0.5 text-[10px] text-amber">
                              目录缺失
                            </span>
                          ) : mount.activeWorktreeBranch ? (
                            <span className="inline-flex items-center gap-0.5 rounded bg-muted px-1 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                              <GitBranch className="size-2.5" strokeWidth={1.75} />
                              <span>{mount.activeWorktreeBranch}</span>
                            </span>
                          ) : null}
                        </div>
                        <div
                          className="truncate font-mono text-[10.5px] text-muted-foreground"
                          title={mount.activeTargetPath || mount.originRootPath}
                        >
                          {mount.activeTargetPath || mount.originRootPath}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        {mount.status === 'missing' ? (
                          <button
                            type="button"
                            onClick={handleOpenSettingsLibrary}
                            className="rounded px-1.5 py-1 text-[11px] text-amber hover:bg-amber/10 cursor-pointer"
                          >
                            重定位
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleWorktreeDrawer(mount)}
                            className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                            title="切换或新建 Worktree"
                          >
                            <GitBranch className="size-3" strokeWidth={1.75} />
                            <span>Worktree</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {isExpanded ? (
                      <div className="mt-2 space-y-2 border-t border-border/60 pt-2">
                        {loadingWtMountId === mount.mountId ? (
                          <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                            <Loader2 className="size-3 spin-slow" strokeWidth={1.75} />
                            <span>读取 Worktree 列表…</span>
                          </div>
                        ) : (
                          <>
                            <div className="max-h-28 space-y-1 overflow-y-auto">
                              {mount.isWorktree ? (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleSwitchWorktree(mount, { resetToOrigin: true })
                                  }
                                  className="flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-[11.5px] text-foreground tx-fast cursor-pointer hover:bg-accent"
                                >
                                  <RotateCcw className="size-3 text-primary" strokeWidth={1.75} />
                                  <span>回切主仓（{mount.originRootPath}）</span>
                                </button>
                              ) : null}

                              {wtList.map((wt) => {
                                const isCurrent = wt.path === mount.activeTargetPath;
                                return (
                                  <button
                                    key={wt.path}
                                    type="button"
                                    disabled={isBusy || isCurrent}
                                    onClick={() =>
                                      void handleSwitchWorktree(mount, {
                                        targetWorktreePath: wt.path,
                                      })
                                    }
                                    className={cn(
                                      'flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-[11.5px] tx-fast cursor-pointer',
                                      isCurrent
                                        ? 'bg-primary/10 text-primary'
                                        : 'text-foreground hover:bg-accent',
                                    )}
                                  >
                                    <span className="truncate font-mono">
                                      {wt.branch || wt.path}
                                    </span>
                                    {isCurrent ? (
                                      <Check className="size-3 shrink-0" strokeWidth={1.75} />
                                    ) : null}
                                  </button>
                                );
                              })}
                            </div>

                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                const branch = newBranchName.trim();
                                if (!branch || isBusy) return;
                                void handleSwitchWorktree(mount, { createBranch: branch });
                              }}
                              className="flex items-center gap-1.5"
                            >
                              <input
                                type="text"
                                value={newBranchName}
                                onChange={(e) => setNewBranchName(e.target.value)}
                                placeholder="新建分支名，如 feat/ws"
                                disabled={isBusy}
                                className="h-7 min-w-0 flex-1 rounded-md border border-input bg-background px-2 font-mono text-[11.5px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus-visible:outline-none"
                              />
                              <Button
                                type="submit"
                                size="sm"
                                className="h-7 px-2 text-[11px]"
                                disabled={isBusy || !newBranchName.trim()}
                              >
                                {isBusy ? (
                                  <Loader2 className="size-3 spin-slow" strokeWidth={1.75} />
                                ) : (
                                  <span>新建并切</span>
                                )}
                              </Button>
                            </form>
                          </>
                        )}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}

          {/* 项目库勾选清单 */}
          <div className="space-y-1">
            <div className="text-[11px] font-medium text-muted-foreground">
              设置项目库（勾选即可挂载）
            </div>
            {registeredRepos.length === 0 ? (
              <div className="rounded-lg bg-muted/45 px-3 py-3 text-[12px] text-muted-foreground">
                项目库为空。点击下方「管理项目库…」登记允许访问的本机仓库目录。
              </div>
            ) : (
              <div className="max-h-48 space-y-0.5 overflow-y-auto pr-0.5">
                {registeredRepos.map((repo) => {
                  const matchedMount = isSessionMode
                    ? mounts.find(
                        (m) =>
                          m.repoId === repo.repoId || m.originRootPath === repo.originRootPath,
                      )
                    : undefined;
                  const checked = isSessionMode
                    ? Boolean(matchedMount)
                    : draftRepoIds.includes(repo.repoId);
                  const isBusy = busyKey === repo.repoId;
                  return (
                    <button
                      key={repo.repoId}
                      type="button"
                      disabled={Boolean(busyKey)}
                      data-slot="repo-mount-option"
                      data-repo-id={repo.repoId}
                      aria-pressed={checked}
                      onClick={() => void handleToggleRepoMount(repo.repoId, matchedMount)}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left tx-fast cursor-pointer',
                        checked ? 'bg-primary/10 text-foreground' : 'hover:bg-accent',
                      )}
                    >
                      <span
                        className={cn(
                          'flex size-4 shrink-0 items-center justify-center rounded border',
                          checked
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-input bg-background',
                        )}
                      >
                        {isBusy ? (
                          <Loader2 className="size-3 spin-slow" strokeWidth={1.75} />
                        ) : checked ? (
                          <Check className="size-3" strokeWidth={2} />
                        ) : null}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[12.5px] font-medium">{repo.displayName}</div>
                        <div
                          className="truncate font-mono text-[10.5px] text-muted-foreground"
                          title={repo.originRootPath}
                        >
                          {repo.originRootPath}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 底部直达管理项目库 */}
          <div className="mt-2.5 border-t border-border/70 pt-2">
            <button
              type="button"
              onClick={handleOpenSettingsLibrary}
              className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[12px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <span className="flex items-center gap-1.5">
                <Settings className="size-3.5" strokeWidth={1.75} />
                <span>管理项目库…</span>
              </span>
              <span className="text-[11px] opacity-75">设置</span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
};
ProjectMountCapsule.displayName = 'ProjectMountCapsule';
