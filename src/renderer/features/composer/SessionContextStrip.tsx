import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import {
  Check,
  ChevronDown,
  Folder,
  FolderOpen,
  GitBranch,
  Laptop,
  Loader2,
  RotateCcw,
  Settings,
  Sparkles,
} from 'lucide-react';
import type { ProjectMount__Output, WorktreeInfo__Output } from '@shared/types/index';
import { SessionSkillsPopover } from '@/components/layout/SessionSkillsPopover';
import { extractProjectName } from '@/lib/format';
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
import { useWorkspaceStore } from '@/stores/workspace.store';

// ==============================
// 导出会话上下文底座带属性契约
// ==============================

/**
 * 对话态上下文窗口用量信息（展示于底座带右侧）。
 */
export interface ContextWindowUsageInfo {
  /** 当前已消耗上下文 Token 数。 */
  readonly usedTokens: number;
  /** 模型上下文窗口上限 Token 数。 */
  readonly maxTokens: number;
  /** 输入 Token 累计数量（可选，用于明细展示）。 */
  readonly inputTokens?: number;
  /** 输出正文 Token 累计数量（可选，用于明细展示）。 */
  readonly outputTokens?: number;
  /** 推理 / 思考链路消耗的 Token 数量（可选，用于明细与微标展示）。 */
  readonly thoughtTokens?: number;
  /** Prompt Cache 命中读取 Token 数量（可选，用于明细展示）。 */
  readonly cacheReadTokens?: number;
  /** Prompt Cache 写入 Token 数量（可选，用于明细展示）。 */
  readonly cacheWriteTokens?: number;
  /** 累计估算费用（美元）。 */
  readonly costUsd?: number;
}

/**
 * {@link SessionContextStrip} 组件输入属性。
 */
export interface SessionContextStripProps {
  /** 当前阶段：欢迎态仅展示左侧（主机 / 项目 / 技能），对话态右侧同步展示上下文窗口大小。 */
  mode: 'welcome' | 'chat';
  /** 当前活跃会话 ID（欢迎态为 `null`）。 */
  sessionId?: string | null;
  /** 当前生效工作区根路径（透传给 `SessionSkillsPopover`）。 */
  workspaceRoot?: string;
  /** 旧版守护进程降级态下点击工作区选择器的回调。 */
  onChooseLegacyWorkspace?: () => void;
  /** 旧版守护进程降级态下当前已选工作区路径。 */
  legacyWorkspaceRoot?: string;
  /** 点击主机菜单中「管理/切换节点…」的回调（通常跳至 `/connect`）。 */
  onOpenConnectNodes?: () => void;
  /** 点击项目菜单中「管理项目库…」的回调（通常跳至设置项目库）。 */
  onOpenProjectSettings?: () => void;
  /** 可选外部覆盖的上下文窗口用量（未提供时自动从 `useSessionStore.view.sessionUsage` 推导）。 */
  contextUsage?: ContextWindowUsageInfo | null;
  /** 点击「立即触发 `/compact` 压缩上下文」时的回调。 */
  onCompactContext?: () => void;
  /** 是否允许执行 `/compact`（正发送中或断连时置灰）。 */
  compactDisabled?: boolean;
  /** 欢迎态预选 Skill 名称列表（受控可选）。 */
  draftSkillNames?: readonly string[];
  /** 欢迎态切换单个 Skill 预选状态回调。 */
  onToggleDraftSkill?: (skillName: string) => void;
  /** 附加自定义类名。 */
  className?: string;
}

// ==============================
// 导出辅助格式化函数
// ==============================

/**
 * 将 Token 数量格式化为紧凑人类可读字符串（如 `84.2k`、`200k`）。
 */
export function formatCompactTokenCount(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return '0';
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(tokens >= 10_000_000 ? 0 : 1)}M`;
  }
  if (tokens >= 1000) {
    return `${(tokens / 1000).toFixed(tokens >= 100_000 ? 0 : 1)}k`;
  }
  return String(Math.round(tokens));
}

// ==============================
// 导出轻盈会话上下文底座带组件
// ==============================

/**
 * `[Renderer]` 紧贴独立浮起输入卡片正下方的轻盈会话上下文底座带（无边框透明文字带）。
 *
 * @remarks
 * - 左侧常驻：**执行主机（哪台电脑 / 节点切换）**、**已挂载项目（`纯对话` / 单仓 / 多仓多选与 Worktree）**、
 *   **技能开关（对话态直接复用既有 {@link SessionSkillsPopover} 在此处打开）**；
 * - 对话态右侧同步呈现：**上下文窗口大小**（微型环形水位 + 百分比 + `已用 / 上限` Token，
 *   点击弹出明细进度与一键触发 `/compact`）；
 * - 严格遵守 `incidents/0004`（所有 Hook 位于顶层）与原生 `WebContentsView` 遮挡广播协议。
 */
export const SessionContextStrip: React.FC<SessionContextStripProps> = ({
  mode,
  sessionId = null,
  workspaceRoot = '',
  onChooseLegacyWorkspace,
  legacyWorkspaceRoot = '',
  onOpenConnectNodes,
  onOpenProjectSettings,
  contextUsage,
  onCompactContext,
  compactDisabled = false,
  draftSkillNames = [],
  onToggleDraftSkill,
  className,
}) => {
  const nodes = useConnectionStore((s) => s.nodes);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const connection = useConnectionStore((s) => s.connection);

  const sessionSummary = useSessionStore((s) => s.view.session);
  const sessionUsage = useSessionStore((s) => s.view.sessionUsage);

  const registeredRepos = useProjectStore((s) => s.registeredRepos);
  const projectsById = useProjectStore((s) => s.projectsById);
  const activeMountIdBySession = useProjectStore((s) => s.activeMountIdBySession);
  const draftRepoIds = useProjectStore((s) => s.draftRepoIds);
  const unsupportedByNode = useProjectStore((s) => s.unsupportedByNode);
  const loadRegisteredRepos = useProjectStore((s) => s.loadRegisteredRepos);
  const attachMount = useProjectStore((s) => s.attachMount);
  const detachMount = useProjectStore((s) => s.detachMount);
  const switchWorktree = useProjectStore((s) => s.switchWorktree);
  const toggleDraftRepoId = useProjectStore((s) => s.toggleDraftRepoId);
  const setDraftRepoIds = useProjectStore((s) => s.setDraftRepoIds);

  const workspaceSkills = useWorkspaceStore((s) => s.skills);
  const pushToast = useUiStore((s) => s.pushToast);

  const [hostOpen, setHostOpen] = React.useState(false);
  const [projectOpen, setProjectOpen] = React.useState(false);
  const [draftSkillOpen, setDraftSkillOpen] = React.useState(false);
  const [ctxOpen, setCtxOpen] = React.useState(false);
  const [busyRepoKey, setBusyRepoKey] = React.useState<string | null>(null);
  const [expandedMountId, setExpandedMountId] = React.useState<string | null>(null);
  const [worktreesByMountId, setWorktreesByMountId] = React.useState<
    Record<string, WorktreeInfo__Output[]>
  >({});
  const [loadingWtMountId, setLoadingWtMountId] = React.useState<string | null>(null);

  const isWelcome = mode === 'welcome';
  const popSide = isWelcome ? 'bottom' : 'top';
  const nodeKey = activeNodeId || connection.endpointAddress || 'default';
  const legacyDaemonMode = Boolean(unsupportedByNode[nodeKey]);
  const isSessionProjectMode = !isWelcome && Boolean(sessionSummary?.projectId);

  const anyLocalPopoverOpen = hostOpen || projectOpen || draftSkillOpen || ctxOpen;
  React.useEffect(() => {
    if (!anyLocalPopoverOpen) return;
    useUiStore.getState().setPopoverOpen(true);
    return () => {
      useUiStore.getState().setPopoverOpen(false);
    };
  }, [anyLocalPopoverOpen]);

  React.useEffect(() => {
    if (!projectOpen || legacyDaemonMode) return;
    if (registeredRepos.length === 0) {
      void loadRegisteredRepos();
    }
  }, [legacyDaemonMode, loadRegisteredRepos, projectOpen, registeredRepos.length]);

  const mounts = React.useMemo(
    () => (isSessionProjectMode ? resolveSessionMounts(sessionSummary, projectsById) : []),
    [isSessionProjectMode, projectsById, sessionSummary],
  );
  const activeMount = React.useMemo(
    () =>
      isSessionProjectMode
        ? resolveActiveMountForSession(sessionSummary, projectsById, activeMountIdBySession)
        : null,
    [activeMountIdBySession, isSessionProjectMode, projectsById, sessionSummary],
  );

  const draftSelectedRepos = React.useMemo(
    () => registeredRepos.filter((r) => draftRepoIds.includes(r.repoId)),
    [draftRepoIds, registeredRepos],
  );

  const activeHostLabel = React.useMemo(() => {
    const connectedNodeId = connection.handshake?.daemonId || activeNodeId;
    const connectedEntry =
      nodes.find((n) => n.nodeId === connectedNodeId && n.status === 'connected') ??
      nodes.find((n) => n.nodeId === connectedNodeId);
    if (connectedEntry?.label) return connectedEntry.label;
    if (connection.handshake?.hostname) return connection.handshake.hostname;
    if (connection.transportLabel) return connection.transportLabel;
    return connection.mode === 'ephemeral' ? '本机临时边车' : '本机 Daemon';
  }, [
    activeNodeId,
    connection.handshake?.daemonId,
    connection.handshake?.hostname,
    connection.mode,
    connection.transportLabel,
    nodes,
  ]);

  const hostStatusOnline = connection.status === 'connected';

  const projectDisplay = React.useMemo(() => {
    if (isWelcome) {
      if (legacyDaemonMode) {
        return {
          label: legacyWorkspaceRoot ? extractProjectName(legacyWorkspaceRoot) : '选择工作区',
          hasMounted: Boolean(legacyWorkspaceRoot),
        };
      }
      if (draftSelectedRepos.length === 0) {
        return { label: '纯对话', hasMounted: false };
      }
      if (draftSelectedRepos.length === 1) {
        return { label: draftSelectedRepos[0]!.displayName, hasMounted: true };
      }
      return {
        label: `${draftSelectedRepos[0]!.displayName} +${draftSelectedRepos.length - 1}`,
        hasMounted: true,
      };
    }

    if (mounts.length === 0) {
      if (workspaceRoot && !sessionSummary?.projectId) {
        return { label: extractProjectName(workspaceRoot), hasMounted: true };
      }
      return { label: '纯对话', hasMounted: false };
    }
    const primary = activeMount ?? mounts[0]!;
    const branchSuffix = primary.activeWorktreeBranch ? ` · ${primary.activeWorktreeBranch}` : '';
    if (mounts.length === 1) {
      return { label: `${primary.mountAlias}${branchSuffix}`, hasMounted: true };
    }
    return {
      label: `${primary.mountAlias} +${mounts.length - 1}`,
      hasMounted: true,
    };
  }, [
    activeMount,
    draftSelectedRepos,
    isWelcome,
    legacyDaemonMode,
    legacyWorkspaceRoot,
    mounts,
    sessionSummary?.projectId,
    workspaceRoot,
  ]);

  const effectiveContextUsage = React.useMemo<ContextWindowUsageInfo | null>(() => {
    if (isWelcome) return null;
    if (contextUsage) return contextUsage;
    const used = sessionUsage
      ? Math.max(
          0,
          (sessionUsage.inputTokens || 0) +
            (sessionUsage.outputTokens || 0) +
            (sessionUsage.cacheReadTokens || 0),
        )
      : 0;
    return {
      usedTokens: used,
      maxTokens: 200_000,
      inputTokens: sessionUsage?.inputTokens ?? 0,
      outputTokens: sessionUsage?.outputTokens ?? 0,
      thoughtTokens: sessionUsage?.thoughtTokens ?? 0,
      cacheReadTokens: sessionUsage?.cacheReadTokens ?? 0,
      cacheWriteTokens: sessionUsage?.cacheWriteTokens ?? 0,
      costUsd: sessionUsage?.costUsd,
    };
  }, [contextUsage, isWelcome, sessionUsage]);

  const ctxPct = React.useMemo(() => {
    if (!effectiveContextUsage || effectiveContextUsage.maxTokens <= 0) return 0;
    if (effectiveContextUsage.usedTokens <= 0) return 0;
    return Math.max(
      1,
      Math.min(
        100,
        Math.round((effectiveContextUsage.usedTokens / effectiveContextUsage.maxTokens) * 100),
      ),
    );
  }, [effectiveContextUsage]);

  const handleToggleRepo = React.useCallback(
    async (repoId: string, existingMount?: ProjectMount__Output) => {
      if (isWelcome || !isSessionProjectMode) {
        toggleDraftRepoId(repoId);
        return;
      }
      const projectId = sessionSummary?.projectId;
      if (!projectId || busyRepoKey) return;
      setBusyRepoKey(repoId);
      try {
        if (existingMount) {
          await detachMount({ projectId, mountId: existingMount.mountId });
        } else {
          await attachMount({ projectId, repoId });
        }
      } catch (err) {
        pushToast(err instanceof Error ? err.message : '调整挂载项目失败', 'error');
      } finally {
        setBusyRepoKey(null);
      }
    },
    [
      attachMount,
      busyRepoKey,
      detachMount,
      isSessionProjectMode,
      isWelcome,
      pushToast,
      sessionSummary?.projectId,
      toggleDraftRepoId,
    ],
  );

  const handleClearToPureChat = React.useCallback(async () => {
    if (isWelcome || !isSessionProjectMode) {
      setDraftRepoIds([]);
      return;
    }
    const projectId = sessionSummary?.projectId;
    if (!projectId || mounts.length === 0 || busyRepoKey) return;
    setBusyRepoKey('__clear__');
    try {
      for (const m of mounts) {
        await detachMount({ projectId, mountId: m.mountId });
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '切回纯对话失败', 'error');
    } finally {
      setBusyRepoKey(null);
    }
  }, [
    busyRepoKey,
    detachMount,
    isSessionProjectMode,
    isWelcome,
    mounts,
    pushToast,
    sessionSummary?.projectId,
    setDraftRepoIds,
  ]);

  const handleToggleWorktreeList = React.useCallback(
    async (mount: ProjectMount__Output) => {
      if (expandedMountId === mount.mountId) {
        setExpandedMountId(null);
        return;
      }
      setExpandedMountId(mount.mountId);
      setLoadingWtMountId(mount.mountId);
      try {
        const list = await getVerdorClient().listWorktrees(mount.originRootPath);
        setWorktreesByMountId((prev) => ({ ...prev, [mount.mountId]: list }));
      } catch {
        setWorktreesByMountId((prev) => ({ ...prev, [mount.mountId]: [] }));
      } finally {
        setLoadingWtMountId(null);
      }
    },
    [expandedMountId],
  );

  const handleSwitchWorktree = React.useCallback(
    async (
      mount: ProjectMount__Output,
      opts: { targetWorktreePath?: string; resetToOrigin?: boolean },
    ) => {
      const projectId = sessionSummary?.projectId;
      if (!projectId || busyRepoKey) return;
      setBusyRepoKey(`wt:${mount.mountId}`);
      try {
        await switchWorktree({
          projectId,
          mountId: mount.mountId,
          ...opts,
        });
        pushToast(`已切换 ${mount.mountAlias} 工作目录`);
      } catch (err) {
        pushToast(err instanceof Error ? err.message : '切换 Worktree 失败', 'error');
      } finally {
        setBusyRepoKey(null);
      }
    },
    [busyRepoKey, pushToast, sessionSummary?.projectId, switchWorktree],
  );

  const circleCircumference = 43.98;
  const strokeDashoffset = String(circleCircumference * (1 - ctxPct / 100));

  return (
    <div
      data-slot="session-context-strip"
      className={cn(
        'flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-1.5 text-[11.5px] text-muted-foreground',
        className,
      )}
    >
      {/* 左侧常驻：执行主机（H01：仅反映真实 RPC 连接节点，绝不伪造切换） · 已挂载项目 · 技能开关 */}
      <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
        {/* 1. 执行主机 / 哪台电脑：对话态只读徽标，欢迎态展示真实连接节点并引导前往连接设置切换 */}
        {!isWelcome ? (
          <span
            data-slot="context-strip-host-readonly"
            data-readonly="true"
            title={`当前会话绑定执行主机：${activeHostLabel}${connection.transportLabel ? ` (${connection.transportLabel})` : ''}`}
            className="inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-muted-foreground select-none"
          >
            <Laptop className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
            <span
              className={cn(
                'size-1.5 shrink-0 rounded-full',
                hostStatusOnline ? 'bg-primary' : 'bg-muted-foreground/50',
              )}
            />
            <span className="max-w-[130px] truncate font-medium text-foreground/85 sm:max-w-[180px]">
              {activeHostLabel}
            </span>
          </span>
        ) : (
          <Popover.Root open={hostOpen} onOpenChange={setHostOpen}>
            <Popover.Trigger
              type="button"
              data-slot="context-strip-host-trigger"
              className="inline-flex h-6 items-center gap-1.5 rounded-md px-2 tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground"
              title={`当前实际连接执行主机：${activeHostLabel}`}
            >
              <Laptop className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
              <span
                className={cn(
                  'size-1.5 shrink-0 rounded-full',
                  hostStatusOnline ? 'bg-primary' : 'bg-muted-foreground/50',
                )}
              />
              <span className="max-w-[130px] truncate font-medium text-foreground/85 sm:max-w-[180px]">
                {activeHostLabel}
              </span>
              <ChevronDown className="size-3 shrink-0 opacity-55" strokeWidth={1.75} />
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Positioner
                side={popSide}
                align="start"
                sideOffset={6}
                collisionPadding={12}
                className="z-[var(--z-popover)]"
              >
                <Popover.Popup
                  data-slot="context-strip-host-popover"
                  className="composer-baseui-popup popover-glass w-[min(284px,calc(100vw-24px))] space-y-1.5 rounded-xl border border-border p-2 text-[12px] text-popover-foreground outline-none"
                >
                  <div className="px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                    当前实际连接执行主机
                  </div>
                  <div
                    data-slot="context-strip-active-host-card"
                    className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-background/60 px-2.5 py-2"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-foreground">
                        {activeHostLabel}
                      </span>
                      <span className="block truncate font-mono text-[10.5px] text-muted-foreground">
                        {connection.transportLabel ||
                          connection.endpointAddress ||
                          (connection.mode === 'ephemeral' ? 'ephemeral-sidecar' : 'local-uds')}
                      </span>
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1 rounded bg-primary/12 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                      <span
                        className={cn(
                          'size-1.5 rounded-full',
                          hostStatusOnline ? 'bg-primary' : 'bg-muted-foreground/50',
                        )}
                      />
                      <span>{hostStatusOnline ? '已连接' : '未连接'}</span>
                    </span>
                  </div>
                  {onOpenConnectNodes ? (
                    <button
                      type="button"
                      data-slot="context-strip-switch-host-action"
                      onClick={() => {
                        setHostOpen(false);
                        onOpenConnectNodes();
                      }}
                      className="flex w-full items-center justify-between rounded-lg border border-border/80 bg-muted/45 px-2.5 py-1.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
                    >
                      <span>前往连接设置切换主机</span>
                      <span className="font-mono text-[10.5px]">→</span>
                    </button>
                  ) : (
                    <div className="px-1.5 text-[11px] text-muted-foreground">
                      如需切换其他主机节点，请前往连接设置重新建立连接。
                    </div>
                  )}
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          </Popover.Root>
        )}

        {/* 2. 已挂载项目（纯对话 / 单仓 / 多仓多选与 Worktree） */}
        {isWelcome && legacyDaemonMode && onChooseLegacyWorkspace ? (
          <button
            type="button"
            data-slot="context-strip-project-trigger"
            onClick={onChooseLegacyWorkspace}
            title={legacyWorkspaceRoot || '选择项目工作区目录'}
            className={cn(
              'inline-flex h-6 items-center gap-1.5 rounded-md px-2 tx-fast cursor-pointer hover:bg-accent/70',
              projectDisplay.hasMounted ? 'text-foreground/90' : 'hover:text-foreground',
            )}
          >
            <FolderOpen
              className={cn(
                'size-3.5 shrink-0',
                projectDisplay.hasMounted ? 'text-primary' : 'text-muted-foreground',
              )}
              strokeWidth={1.75}
            />
            <span className="max-w-[140px] truncate">{projectDisplay.label}</span>
          </button>
        ) : (
          <Popover.Root open={projectOpen} onOpenChange={setProjectOpen}>
            <Popover.Trigger
              type="button"
              data-slot="context-strip-project-trigger"
              className={cn(
                'inline-flex h-6 items-center gap-1.5 rounded-md px-2 tx-fast cursor-pointer hover:bg-accent/70',
                projectDisplay.hasMounted ? 'text-foreground/90' : 'hover:text-foreground',
              )}
              title="挂载项目库与 Worktree 切换"
            >
              <Folder
                className={cn(
                  'size-3.5 shrink-0',
                  projectDisplay.hasMounted ? 'text-primary' : 'text-muted-foreground',
                )}
                strokeWidth={1.75}
              />
              <span className="max-w-[140px] truncate sm:max-w-[180px]">
                {projectDisplay.label}
              </span>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Positioner
                side={popSide}
                align="start"
                sideOffset={6}
                collisionPadding={12}
                className="z-[var(--z-popover)]"
              >
                <Popover.Popup
                  data-slot="context-strip-project-popover"
                  className="composer-baseui-popup popover-glass w-[min(312px,calc(100vw-24px))] space-y-1.5 rounded-xl border border-border p-2 text-[12px] text-popover-foreground outline-none"
                >
                  <div className="flex items-center justify-between px-1.5 py-0.5 text-[11px] text-muted-foreground">
                    <span className="font-medium text-foreground">挂载项目库（0..N）</span>
                    <button
                      type="button"
                      disabled={Boolean(busyRepoKey)}
                      onClick={() => void handleClearToPureChat()}
                      className="text-primary hover:underline cursor-pointer disabled:opacity-50"
                    >
                      切回纯对话
                    </button>
                  </div>

                  {/* 对话态已挂载仓库的 Worktree 热切区域 */}
                  {isSessionProjectMode && mounts.length > 0 ? (
                    <div className="space-y-1 border-b border-border/70 pb-1.5">
                      {mounts.map((mount) => {
                        const expanded = expandedMountId === mount.mountId;
                        const wtList = worktreesByMountId[mount.mountId] ?? [];
                        return (
                          <div
                            key={mount.mountId}
                            className="rounded-lg border border-border/70 bg-background/60 p-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="flex min-w-0 items-center gap-1.5">
                                <span className="truncate font-mono text-[11.5px] font-medium text-foreground">
                                  {mount.mountAlias}
                                </span>
                                {mount.activeWorktreeBranch ? (
                                  <span className="inline-flex items-center gap-0.5 rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
                                    <GitBranch className="size-2.5" strokeWidth={1.75} />
                                    {mount.activeWorktreeBranch}
                                  </span>
                                ) : null}
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleToggleWorktreeList(mount)}
                                className="inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[10.5px] text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                              >
                                <GitBranch className="size-3" strokeWidth={1.75} />
                                <span>Worktree</span>
                              </button>
                            </div>

                            {expanded ? (
                              <div className="mt-1.5 space-y-1 border-t border-border/60 pt-1.5">
                                {loadingWtMountId === mount.mountId ? (
                                  <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                                    <Loader2 className="size-3 spin-slow" />
                                    <span>加载 Worktree…</span>
                                  </div>
                                ) : (
                                  <div className="max-h-24 space-y-0.5 overflow-y-auto">
                                    {mount.isWorktree ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleSwitchWorktree(mount, { resetToOrigin: true })
                                        }
                                        className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-[11px] hover:bg-accent cursor-pointer"
                                      >
                                        <RotateCcw className="size-3 text-primary" />
                                        <span className="truncate">回切主仓</span>
                                      </button>
                                    ) : null}
                                    {wtList.length === 0 ? (
                                      <div className="px-1.5 py-1 text-[11px] text-muted-foreground">
                                        暂无其他 Worktree
                                      </div>
                                    ) : (
                                      wtList.map((wt) => {
                                        const isCurrent = wt.path === mount.activeTargetPath;
                                        return (
                                          <button
                                            key={wt.path}
                                            type="button"
                                            disabled={isCurrent}
                                            onClick={() =>
                                              void handleSwitchWorktree(mount, {
                                                targetWorktreePath: wt.path,
                                              })
                                            }
                                            className={cn(
                                              'flex w-full items-center justify-between rounded px-1.5 py-1 text-left font-mono text-[11px] cursor-pointer',
                                              isCurrent
                                                ? 'bg-primary/10 text-primary'
                                                : 'hover:bg-accent',
                                            )}
                                          >
                                            <span className="truncate">{wt.branch || wt.path}</span>
                                            {isCurrent ? <Check className="size-3 shrink-0" /> : null}
                                          </button>
                                        );
                                      })
                                    )}
                                  </div>
                                )}
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  ) : null}

                  {/* 项目库多选清单 */}
                  {registeredRepos.length === 0 ? (
                    <div className="rounded-lg bg-muted/45 px-2.5 py-2.5 text-[11.5px] text-muted-foreground">
                      项目库为空；当前为 0 挂载纯对话模式，亦可随时登记仓库目录。
                    </div>
                  ) : (
                    <div className="max-h-44 space-y-0.5 overflow-y-auto">
                      {registeredRepos.map((repo) => {
                        const matchedMount = isSessionProjectMode
                          ? mounts.find(
                              (m) =>
                                m.repoId === repo.repoId ||
                                m.originRootPath === repo.originRootPath,
                            )
                          : undefined;
                        const active = isSessionProjectMode
                          ? Boolean(matchedMount)
                          : draftRepoIds.includes(repo.repoId);
                        const isBusy = busyRepoKey === repo.repoId;
                        return (
                          <button
                            key={repo.repoId}
                            type="button"
                            disabled={Boolean(busyRepoKey)}
                            onClick={() => void handleToggleRepo(repo.repoId, matchedMount)}
                            className={cn(
                              'flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent',
                              active && 'bg-accent/70',
                            )}
                          >
                            <span className="min-w-0">
                              <span className="block truncate font-medium text-foreground">
                                {repo.displayName}
                              </span>
                              <span className="block truncate font-mono text-[10.5px] text-muted-foreground">
                                {repo.originRootPath}
                              </span>
                            </span>
                            <span
                              className={cn(
                                'flex size-4 shrink-0 items-center justify-center rounded border',
                                active
                                  ? 'border-primary bg-primary text-primary-foreground'
                                  : 'border-input',
                              )}
                            >
                              {isBusy ? (
                                <Loader2 className="size-3 spin-slow" />
                              ) : active ? (
                                <Check className="size-3" strokeWidth={2.4} />
                              ) : null}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {onOpenProjectSettings ? (
                    <div className="border-t border-border/70 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setProjectOpen(false);
                          onOpenProjectSettings();
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                      >
                        <span className="flex items-center gap-1.5">
                          <Settings className="size-3.5" strokeWidth={1.75} />
                          <span>管理项目库…</span>
                        </span>
                        <span className="text-[10.5px] opacity-75">设置</span>
                      </button>
                    </div>
                  ) : null}
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          </Popover.Root>
        )}

        {/* 3. 技能开关：对话态直接复用既有 SessionSkillsPopover 在此处打开！ */}
        {sessionId ? (
          <div
            data-slot="context-strip-skills-host"
            className="composer-context-strip-skills-up inline-flex items-center"
          >
            <SessionSkillsPopover
              sessionId={sessionId}
              projectId={sessionSummary?.projectId}
              workspacePath={workspaceRoot}
              align="start"
            />
          </div>
        ) : (
          <Popover.Root open={draftSkillOpen} onOpenChange={setDraftSkillOpen}>
            <Popover.Trigger
              type="button"
              data-slot="context-strip-draft-skills-trigger"
              className={cn(
                'inline-flex h-6 items-center gap-1.5 rounded-md px-2 tx-fast cursor-pointer hover:bg-accent/70',
                draftSkillNames.length > 0 ? 'text-foreground/90' : 'hover:text-foreground',
              )}
              title="动态 Skill 开关（托管隔离）"
            >
              <Sparkles
                className={cn(
                  'size-3.5 shrink-0',
                  draftSkillNames.length > 0 ? 'text-primary' : 'text-muted-foreground',
                )}
                strokeWidth={1.75}
              />
              <span>技能{draftSkillNames.length > 0 ? ` (${draftSkillNames.length})` : ''}</span>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Positioner
                side={popSide}
                align="start"
                sideOffset={6}
                collisionPadding={12}
                className="z-[var(--z-popover)]"
              >
                <Popover.Popup
                  data-slot="context-strip-draft-skills-popover"
                  className="composer-baseui-popup popover-glass w-[min(308px,calc(100vw-24px))] space-y-1 rounded-xl border border-border p-2 text-[12px] text-popover-foreground outline-none"
                >
                  <div className="flex items-center justify-between px-1.5 py-0.5 text-[11px] text-muted-foreground">
                    <span className="font-medium text-foreground">动态 Skill（Verdor 托管隔离）</span>
                    <span>开聊生效</span>
                  </div>
                  {workspaceSkills.length === 0 ? (
                    <div className="rounded-lg bg-muted/45 px-2.5 py-3 text-[11.5px] text-muted-foreground">
                      开启对话后将自动加载当前工作区与全局可用 Skills 并支持零重启热切换。
                    </div>
                  ) : (
                    <div className="max-h-52 space-y-0.5 overflow-y-auto">
                      {workspaceSkills.map((sk) => {
                        const active = draftSkillNames.includes(sk.name);
                        return (
                          <button
                            key={sk.name}
                            type="button"
                            onClick={() => onToggleDraftSkill?.(sk.name)}
                            className="flex w-full items-start justify-between gap-2 rounded-lg px-2 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent"
                          >
                            <span className="min-w-0">
                              <span className="flex items-center gap-1.5">
                                <span className="truncate font-mono text-[12px] font-medium text-foreground">
                                  {sk.name}
                                </span>
                                {sk.scope ? (
                                  <span className="rounded bg-muted px-1 text-[10px] text-muted-foreground">
                                    {sk.scope}
                                  </span>
                                ) : null}
                              </span>
                              {sk.description ? (
                                <span className="block truncate text-[11px] text-muted-foreground">
                                  {sk.description}
                                </span>
                              ) : null}
                            </span>
                            <span
                              className={cn(
                                'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border',
                                active
                                  ? 'border-primary bg-primary text-primary-foreground'
                                  : 'border-input',
                              )}
                            >
                              {active ? <Check className="size-3" strokeWidth={2.4} /> : null}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          </Popover.Root>
        )}
      </div>

      {/* 对话态右侧：上下文窗口大小（微型环形水位 + 百分比 + 已用/上限 Token + /compact） */}
      {!isWelcome && effectiveContextUsage ? (
        <Popover.Root open={ctxOpen} onOpenChange={setCtxOpen}>
          <Popover.Trigger
            type="button"
            data-slot="context-strip-window-trigger"
            className="inline-flex h-6 items-center gap-1.5 rounded-md px-2 font-mono text-[11px] tabular text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground"
            title="查看上下文窗口用量与一键压缩"
          >
            <svg className="size-3 shrink-0 -rotate-90" viewBox="0 0 20 20" aria-hidden="true">
              <circle
                cx="10"
                cy="10"
                r="7"
                fill="none"
                stroke="currentColor"
                strokeOpacity="0.22"
                strokeWidth="3"
              />
              <circle
                cx="10"
                cy="10"
                r="7"
                fill="none"
                stroke="var(--primary)"
                strokeWidth="3"
                strokeDasharray={String(circleCircumference)}
                strokeDashoffset={strokeDashoffset}
                strokeLinecap="round"
              />
            </svg>
            <span>{ctxPct}%</span>
            <span className="hidden opacity-75 sm:inline">
              · {formatCompactTokenCount(effectiveContextUsage.usedTokens)} /{' '}
              {formatCompactTokenCount(effectiveContextUsage.maxTokens)}
              {(effectiveContextUsage.thoughtTokens ?? 0) > 0
                ? ` · 思考 ${formatCompactTokenCount(effectiveContextUsage.thoughtTokens ?? 0)}`
                : ''}
            </span>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Positioner
              side="top"
              align="end"
              sideOffset={6}
              collisionPadding={12}
              className="z-[var(--z-popover)]"
            >
              <Popover.Popup
                data-slot="context-strip-window-popover"
                className="composer-baseui-popup popover-glass w-64 space-y-2 rounded-xl border border-border p-3 text-[12px] text-popover-foreground outline-none"
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium text-foreground">上下文窗口与 Token 用量</span>
                  <span className="font-mono text-[11px] text-primary tabular">{ctxPct}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{ width: `${ctxPct}%` }}
                  />
                </div>
                <div className="flex items-center justify-between font-mono text-[11px] text-muted-foreground tabular">
                  <span>
                    {effectiveContextUsage.usedTokens.toLocaleString()} /{' '}
                    {effectiveContextUsage.maxTokens.toLocaleString()}
                  </span>
                  {typeof effectiveContextUsage.costUsd === 'number' &&
                  effectiveContextUsage.costUsd > 0 ? (
                    <span>${effectiveContextUsage.costUsd.toFixed(4)}</span>
                  ) : null}
                </div>
                {(effectiveContextUsage.inputTokens !== undefined ||
                  effectiveContextUsage.outputTokens !== undefined ||
                  effectiveContextUsage.thoughtTokens !== undefined ||
                  effectiveContextUsage.cacheReadTokens !== undefined) ? (
                  <div
                    data-slot="context-strip-token-breakdown"
                    className="grid grid-cols-2 gap-1.5 rounded-lg border border-border/70 bg-muted/35 p-2 font-mono text-[10.5px] tabular"
                  >
                    <div className="flex items-center justify-between gap-1 text-muted-foreground">
                      <span>输入</span>
                      <span className="text-foreground">
                        {(effectiveContextUsage.inputTokens ?? 0).toLocaleString()}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-1 text-muted-foreground">
                      <span>输出</span>
                      <span className="text-foreground">
                        {(effectiveContextUsage.outputTokens ?? 0).toLocaleString()}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-1 text-muted-foreground">
                      <span>思考</span>
                      <span
                        data-slot="context-strip-thought-tokens"
                        className={
                          (effectiveContextUsage.thoughtTokens ?? 0) > 0
                            ? 'font-semibold text-primary'
                            : 'text-foreground'
                        }
                      >
                        {(effectiveContextUsage.thoughtTokens ?? 0).toLocaleString()}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-1 text-muted-foreground">
                      <span>缓存</span>
                      <span className="text-foreground">
                        {(effectiveContextUsage.cacheReadTokens ?? 0).toLocaleString()}
                      </span>
                    </div>
                  </div>
                ) : null}
                {onCompactContext ? (
                  <button
                    type="button"
                    disabled={compactDisabled}
                    data-slot="context-strip-compact-btn"
                    onClick={() => {
                      setCtxOpen(false);
                      onCompactContext();
                    }}
                    className="w-full rounded-lg border border-border bg-muted/45 px-2.5 py-1.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent disabled:pointer-events-none disabled:opacity-50"
                  >
                    立即触发 /compact 压缩上下文
                  </button>
                ) : null}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      ) : null}
    </div>
  );
};
SessionContextStrip.displayName = 'SessionContextStrip';
