import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import {
  ArrowRight,
  Check,
  ChevronDown,
  Folder,
  FolderOpen,
  Gauge,
  Laptop,
  Loader2,
  Minimize2,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type { ProjectMount__Output, WorktreeInfo__Output } from '@shared/types/index';
import type { ContextWindowSummary, SessionUsageSummary } from '@/entities/timeline';
import {
  SessionSkillsPopover,
  resolveSkillScopeMeta,
} from '@/components/layout/SessionSkillsPopover';
import {
  PopoverActionRow,
  PopoverEmptyState,
  PopoverSearchRow,
  PopoverSectionLabel,
} from '@/components/ui/headless-popover';
import { orderedDraftRepos } from '@/features/project-library/workspaceSelection';
import { useWorkspaceSelector } from '@/features/project-library/useWorkspaceSelector';
import { ProjectCommandPopoverBody } from '@/features/project-library/ProjectCommandPopoverBody';
import { extractProjectName } from '@/lib/format';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import {
  resolveActiveMountForSession,
  resolveSessionMounts,
  sanitizeWorkspaceRpcRoot,
  useProjectStore,
} from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useUsageStore } from '@/stores/usage.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import {
  collectModelMetadataQueries,
  formatContextBadgeText,
  protoConfigOptionsToSessionConfigOptions,
  resolveActiveModelMetadata,
  type ResolvedModelDisplayMeta,
} from './providerCatalog';
import { useResolvedModelsMetadata } from './useModelMetadataCatalog';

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
  /** 当前模型显示名称（可选）。 */
  readonly modelDisplayName?: string;
  /** 当前上下文上限是否为默认回退估算值（未命中配置或远端模型目录时为 `true`）。 */
  readonly isEstimatedMax?: boolean;
  /** 本次水位是否已由自动或手动上下文压缩重置校准。 */
  readonly compacted?: boolean;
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
  /** 可选外部覆盖的上下文窗口用量（未提供时自动从 `useSessionStore` 推导）。 */
  contextUsage?: ContextWindowUsageInfo | null;
  /** 可选由父级传入的已匹配模型元信息（省略时组件自动按当前会话解析）。 */
  modelMetadata?: ResolvedModelDisplayMeta | null;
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
    return `${(tokens / 1_000_000).toFixed(tokens >= 10_000_000 ? 0 : 1).replace(/\.0$/, '')}M`;
  }
  if (tokens >= 1000) {
    return `${(tokens / 1000).toFixed(tokens >= 100_000 ? 0 : 1)}k`;
  }
  return String(Math.round(tokens));
}

/**
 * 统一计算当前会话真实生效的上下文窗口占用量（严格与全会话累计计费 `sessionUsage` 解耦）。
 *
 * @remarks
 * - 优先消费后端显式校准的 `contextWindow`（单步上下文水位或自动/手动 Compact 后的重置值）；
 * - 仅在兼容旧版守护进程未提供 `contextWindow` 时回退至单轮 `latestTurnUsage`，**绝不回退至全会话累计 `sessionUsage`**；
 * - 对单步已用 Token 施加物理窗口上限夹紧（`<= maxTokens`），避免整轮多步累计突破窗口上限；
 * - 费用（`costUsd`）独立读取全会话累计费用，与上下文窗口占用互不干扰。
 */
export function deriveEffectiveContextWindowUsage(params: {
  readonly contextWindow?: ContextWindowSummary | null;
  readonly latestTurnUsage?: SessionUsageSummary | null;
  readonly sessionUsage?: SessionUsageSummary | null;
  readonly resolvedModelMeta?: ResolvedModelDisplayMeta | null;
}): ContextWindowUsageInfo {
  const { contextWindow, latestTurnUsage, sessionUsage, resolvedModelMeta } = params;
  const reportedMax =
    contextWindow && contextWindow.maxTokens > 0 ? contextWindow.maxTokens : 0;
  const catalogMax =
    resolvedModelMeta && resolvedModelMeta.contextWindow > 0
      ? resolvedModelMeta.contextWindow
      : 0;
  const matchedMax = reportedMax > 0 ? reportedMax : catalogMax;
  const maxTokens = matchedMax > 0 ? matchedMax : 200_000;
  const costUsd = sessionUsage?.costUsd ?? latestTurnUsage?.costUsd;

  if (contextWindow) {
    const usedTokens = Math.min(Math.max(0, contextWindow.usedTokens), maxTokens);
    const hasStepBreakdown =
      contextWindow.inputTokens > 0 ||
      contextWindow.outputTokens > 0 ||
      contextWindow.cacheReadTokens > 0 ||
      contextWindow.cacheWriteTokens > 0;
    const turnRaw = latestTurnUsage
      ? Math.max(
          0,
          (latestTurnUsage.inputTokens || 0) +
            (latestTurnUsage.outputTokens || 0) +
            (latestTurnUsage.cacheReadTokens || 0) +
            (latestTurnUsage.cacheWriteTokens || 0),
        )
      : 0;
    const canDeriveFromTurn = !hasStepBreakdown && !contextWindow.compacted && turnRaw > 0;
    const fallbackBreakdown = canDeriveFromTurn
      ? (() => {
          const scale = usedTokens > 0 && turnRaw > usedTokens ? usedTokens / turnRaw : 1;
          return {
            inputTokens: Math.round((latestTurnUsage?.inputTokens || 0) * scale),
            outputTokens: Math.round((latestTurnUsage?.outputTokens || 0) * scale),
            thoughtTokens: contextWindow.thoughtTokens || latestTurnUsage?.thoughtTokens || 0,
            cacheReadTokens: Math.round((latestTurnUsage?.cacheReadTokens || 0) * scale),
            cacheWriteTokens: Math.round((latestTurnUsage?.cacheWriteTokens || 0) * scale),
          };
        })()
      : null;
    return {
      usedTokens,
      maxTokens,
      ...(hasStepBreakdown
        ? {
            inputTokens: contextWindow.inputTokens,
            outputTokens: contextWindow.outputTokens,
            thoughtTokens: contextWindow.thoughtTokens,
            cacheReadTokens: contextWindow.cacheReadTokens,
            cacheWriteTokens: contextWindow.cacheWriteTokens,
          }
        : fallbackBreakdown
          ? fallbackBreakdown
          : contextWindow.thoughtTokens > 0
            ? { thoughtTokens: contextWindow.thoughtTokens }
            : {}),
      costUsd,
      modelDisplayName: resolvedModelMeta?.displayName,
      isEstimatedMax: matchedMax === 0,
      compacted: contextWindow.compacted,
    };
  }

  // 旧版守护进程降级：仅取单轮 latestTurnUsage（绝不回退到全会话累计 sessionUsage），并夹紧至物理窗口上限。
  const rawUsed = latestTurnUsage
    ? Math.max(
        0,
        (latestTurnUsage.inputTokens || 0) +
          (latestTurnUsage.outputTokens || 0) +
          (latestTurnUsage.cacheReadTokens || 0) +
          (latestTurnUsage.cacheWriteTokens || 0),
      )
    : 0;
  const usedTokens = Math.min(rawUsed, maxTokens);
  const clampedOvercount = rawUsed > maxTokens;

  return {
    usedTokens,
    maxTokens,
    ...(!clampedOvercount && latestTurnUsage
      ? {
          inputTokens: latestTurnUsage.inputTokens ?? 0,
          outputTokens: latestTurnUsage.outputTokens ?? 0,
          thoughtTokens: latestTurnUsage.thoughtTokens ?? 0,
          cacheReadTokens: latestTurnUsage.cacheReadTokens ?? 0,
          cacheWriteTokens: latestTurnUsage.cacheWriteTokens ?? 0,
        }
      : latestTurnUsage?.thoughtTokens
        ? { thoughtTokens: latestTurnUsage.thoughtTokens }
        : {}),
    costUsd,
    modelDisplayName: resolvedModelMeta?.displayName,
    isEstimatedMax: matchedMax === 0,
  };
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
  modelMetadata: propModelMetadata,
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
  const usageUnsupported = useUsageStore((s) => s.unsupportedByOldDaemon);
  const usageOverview = useUsageStore((s) => s.overview);
  const quotaAlertsByProvider = useUsageStore((s) => s.quotaAlertsByProvider);
  const sessionUsage = useSessionStore((s) => s.view?.sessionUsage ?? null);
  const latestTurnUsage = useSessionStore((s) => s.view?.latestTurnUsage ?? null);
  const contextWindow = useSessionStore((s) => s.view?.contextWindow ?? null);
  const viewConfigOptions = useSessionStore((s) => s.view?.configOptions ?? []);

  const registeredRepos = useProjectStore((s) => s.registeredRepos);
  const projectsById = useProjectStore((s) => s.projectsById);
  const activeMountIdBySession = useProjectStore((s) => s.activeMountIdBySession);
  const draftRepoIds = useProjectStore((s) => s.draftRepoIds);
  const unsupportedByNode = useProjectStore((s) => s.unsupportedByNode);
  const attachMount = useProjectStore((s) => s.attachMount);
  const detachMount = useProjectStore((s) => s.detachMount);
  const switchWorktree = useProjectStore((s) => s.switchWorktree);
  const toggleDraftRepoId = useProjectStore((s) => s.toggleDraftRepoId);
  const setDraftRepoIds = useProjectStore((s) => s.setDraftRepoIds);

  const workspaceSkills = useWorkspaceStore((s) => s.skills);
  const workspaceSkillsLoading = useWorkspaceStore((s) => s.skillsLoading);
  const loadDraftSkills = useWorkspaceStore((s) => s.loadDraftSkills);
  const pushToast = useUiStore((s) => s.pushToast);

  const [hostOpen, setHostOpen] = React.useState(false);
  const [projectOpen, setProjectOpen] = React.useState(false);
  const [draftSkillOpen, setDraftSkillOpen] = React.useState(false);
  const [draftSkillQuery, setDraftSkillQuery] = React.useState('');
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
  const matchedSkillsSession =
    sessionId && sessionSummary?.sessionId === sessionId ? sessionSummary : null;
  const skillsProjectId = matchedSkillsSession?.projectId || undefined;
  // 虚拟项目会话下不得把当前聚焦挂载仓路径（sessionFocusRoot）透传为 workspace_root，否则 Daemon 会因与会话投影根不一致拒绝 ListSkills。
  const skillsWorkspacePath = matchedSkillsSession
    ? matchedSkillsSession.projectId
      ? undefined
      : sanitizeWorkspaceRpcRoot(
          matchedSkillsSession.workspaceRoot || matchedSkillsSession.effectiveCwd,
        ) || undefined
    : undefined;

  const anyLocalPopoverOpen = hostOpen || projectOpen || draftSkillOpen || ctxOpen;
  React.useEffect(() => {
    if (!anyLocalPopoverOpen) return;
    useUiStore.getState().setPopoverOpen(true);
    return () => {
      useUiStore.getState().setPopoverOpen(false);
    };
  }, [anyLocalPopoverOpen]);

  const workspace = useWorkspaceSelector(
    projectOpen && !legacyDaemonMode, nodeKey, isWelcome,
    sessionId ? matchedSkillsSession : sessionSummary,
  );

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
    () => orderedDraftRepos(draftRepoIds, registeredRepos),
    [draftRepoIds, registeredRepos],
  );
  const draftSkillRoots = React.useMemo(() => {
    const roots = draftSelectedRepos
      .map((repo) => sanitizeWorkspaceRpcRoot(repo.originRootPath))
      .filter(Boolean);
    if (roots.length === 0 && legacyWorkspaceRoot) {
      const cleanLegacy = sanitizeWorkspaceRpcRoot(legacyWorkspaceRoot);
      if (cleanLegacy) roots.push(cleanLegacy);
    }
    return roots;
  }, [draftSelectedRepos, legacyWorkspaceRoot]);

  React.useEffect(() => {
    if (!isWelcome || !draftSkillOpen || connection.status !== 'connected') return;
    void loadDraftSkills(draftSkillRoots);
  }, [connection.status, draftSkillOpen, draftSkillRoots, isWelcome, loadDraftSkills]);

  const activeHostLabel = React.useMemo(() => {
    const connectedNodeId = connection.handshake?.daemonId || activeNodeId;
    const connectedEntry =
      nodes.find((n) => n.nodeId === connectedNodeId && n.status === 'connected') ??
      nodes.find((n) => n.nodeId === connectedNodeId);
    if (connectedEntry?.label) return connectedEntry.label;
    if (connection.handshake?.hostname) return connection.handshake.hostname;
    if (connection.transportLabel) return connection.transportLabel;
    return '本机';
  }, [
    activeNodeId,
    connection.handshake?.daemonId,
    connection.handshake?.hostname,
    connection.transportLabel,
    nodes,
  ]);

  const hostStatusOnline = connection.status === 'connected';

  const projectDisplay = React.useMemo(() => {
    if (isWelcome) {
      if (legacyDaemonMode) {
        return {
          label: legacyWorkspaceRoot ? extractProjectName(legacyWorkspaceRoot) : '添加项目',
          hasMounted: Boolean(legacyWorkspaceRoot),
        };
      }
      if (draftSelectedRepos.length === 0) {
        return { label: '添加项目', hasMounted: false };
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
      return { label: '添加项目', hasMounted: false };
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

  const localConfigOptions = React.useMemo(
    () =>
      protoConfigOptionsToSessionConfigOptions(
        viewConfigOptions.length > 0 ? viewConfigOptions : sessionSummary?.configOptions ?? [],
      ),
    [sessionSummary?.configOptions, viewConfigOptions],
  );
  const fallbackQueries = React.useMemo(
    () =>
      propModelMetadata !== undefined || isWelcome
        ? []
        : collectModelMetadataQueries(localConfigOptions, sessionSummary?.modelProvider, {
            providerId: sessionSummary?.modelProvider,
            modelId: sessionSummary?.modelId,
          }),
    [
      isWelcome,
      localConfigOptions,
      propModelMetadata,
      sessionSummary?.modelId,
      sessionSummary?.modelProvider,
    ],
  );
  const fallbackResolvedMap = useResolvedModelsMetadata(fallbackQueries, {
    enabled: !isWelcome && propModelMetadata === undefined && connection.status === 'connected',
    nodeKey,
  });
  const resolvedModelMeta = React.useMemo<ResolvedModelDisplayMeta | null>(() => {
    if (propModelMetadata !== undefined) {
      return propModelMetadata;
    }
    return resolveActiveModelMetadata({
      configOptions: localConfigOptions,
      modelProvider: sessionSummary?.modelProvider,
      modelId: sessionSummary?.modelId,
      resolvedByKey: fallbackResolvedMap,
    });
  }, [
    fallbackResolvedMap,
    localConfigOptions,
    propModelMetadata,
    sessionSummary?.modelId,
    sessionSummary?.modelProvider,
  ]);

  const effectiveContextUsage = React.useMemo<ContextWindowUsageInfo | null>(() => {
    if (isWelcome) return null;
    if (contextUsage) return contextUsage;
    return deriveEffectiveContextWindowUsage({
      contextWindow,
      latestTurnUsage,
      sessionUsage,
      resolvedModelMeta,
    });
  }, [contextUsage, contextWindow, isWelcome, latestTurnUsage, resolvedModelMeta, sessionUsage]);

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
        pushToast(err instanceof Error ? err.message : '调整关联项目失败', 'error');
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
      pushToast(err instanceof Error ? err.message : '移除关联项目失败', 'error');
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

  const handleCloseWorktree = React.useCallback((mountId?: string) => {
    setExpandedMountId((prev) => (!mountId || prev === mountId ? null : prev));
  }, []);

  const handleProjectOpenChange = React.useCallback((nextOpen: boolean) => {
    setProjectOpen(nextOpen);
    if (!nextOpen) {
      setExpandedMountId(null);
    }
  }, []);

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
      opts: { targetWorktreePath?: string; createBranch?: string; resetToOrigin?: boolean },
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
        pushToast(`已切换 ${mount.mountAlias} 独立工作目录`);
      } catch (err) {
        pushToast(err instanceof Error ? err.message : '切换独立工作目录失败', 'error');
      } finally {
        setBusyRepoKey(null);
      }
    },
    [busyRepoKey, pushToast, sessionSummary?.projectId, switchWorktree],
  );

  const circleCircumference = 43.98;
  const strokeDashoffset = String(circleCircumference * (1 - ctxPct / 100));
  const ctxNearLimit = ctxPct >= 80;
  const filteredDraftSkills = React.useMemo(() => {
    const q = draftSkillQuery.trim().toLowerCase();
    if (!q) return workspaceSkills;
    return workspaceSkills.filter((sk) =>
      `${sk.name} ${sk.description ?? ''} ${sk.scope ?? ''}`.toLowerCase().includes(q),
    );
  }, [draftSkillQuery, workspaceSkills]);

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
            title={`当前运行设备：${activeHostLabel}`}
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
              title={`当前运行设备：${activeHostLabel}`}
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
                  className="composer-baseui-popup popover-glass w-[min(272px,calc(100vw-24px))] overflow-hidden rounded-xl border border-[var(--popover-border)] p-1.5 text-[12px] text-popover-foreground outline-none select-none"
                >
                  {/* 无框设备摘要 */}
                  <div
                    data-slot="context-strip-active-host-card"
                    className="px-2.5 py-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className={cn(
                            'size-1.5 shrink-0 rounded-full',
                            hostStatusOnline ? 'bg-primary' : 'bg-muted-foreground/55',
                          )}
                        />
                        <span className="truncate text-[12.5px] font-medium text-foreground">
                          {activeHostLabel}
                        </span>
                      </span>
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        {connection.mode === 'remote' ? '远端' : '本机'}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate pl-3.5 text-[11px] text-muted-foreground">
                      {hostStatusOnline
                        ? connection.transportLabel
                          ? `已连接 · ${connection.transportLabel}`
                          : connection.mode === 'remote'
                            ? '已连接 · 远端设备'
                            : '已连接 · 本机服务'
                        : '连接已断开'}
                    </div>
                  </div>

                  {/* 末行融入动作（零横线、零脚栏） */}
                  {onOpenConnectNodes ? (
                    <div className="mt-1">
                      <PopoverActionRow
                        data-slot="context-strip-switch-host-action"
                        onClick={() => {
                          setHostOpen(false);
                          onOpenConnectNodes();
                        }}
                        icon={
                          <Laptop className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                        }
                        trailing={
                          <ArrowRight
                            className="size-3.5 text-muted-foreground"
                            strokeWidth={1.75}
                          />
                        }
                      >
                        切换其他设备
                      </PopoverActionRow>
                    </div>
                  ) : null}
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          </Popover.Root>
        )}

        {/* 2. 关联项目文件夹与独立工作目录 */}
        {isWelcome && legacyDaemonMode && onChooseLegacyWorkspace ? (
          <button
            type="button"
            data-slot="context-project-trigger"
            data-legacy-slot="context-strip-project-trigger"
            onClick={onChooseLegacyWorkspace}
            title={legacyWorkspaceRoot || '选择项目文件夹'}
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
          <Popover.Root open={projectOpen} onOpenChange={handleProjectOpenChange}>
            <Popover.Trigger
              type="button"
              data-slot="context-project-trigger"
              data-legacy-slot="context-strip-project-trigger"
              className={cn(
                'inline-flex h-6 items-center gap-1.5 rounded-md px-2 tx-fast cursor-pointer hover:bg-accent/70',
                projectDisplay.hasMounted ? 'text-foreground/90' : 'hover:text-foreground',
              )}
              title="关联项目文件夹与独立工作目录"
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
                  className="composer-baseui-popup popover-glass w-[min(396px,calc(100vw-24px))] overflow-hidden rounded-xl border border-[var(--popover-border)] p-0 text-[12px] text-popover-foreground outline-none"
                >
                  <ProjectCommandPopoverBody
                    key={`${nodeKey}:${mode}:${sessionSummary?.sessionId}:${sessionSummary?.projectId}`}
                    workspace={workspace}
                    isSessionMode={isSessionProjectMode}
                    registeredRepos={registeredRepos}
                    mounts={mounts}
                    draftRepoIds={draftRepoIds}
                    busyKey={busyRepoKey}
                    expandedMountId={expandedMountId}
                    loadingWtMountId={loadingWtMountId}
                    worktreesByMountId={worktreesByMountId}
                    onToggleRepo={handleToggleRepo}
                    onClearAll={handleClearToPureChat}
                    onToggleWorktree={handleToggleWorktreeList}
                    onCloseWorktree={handleCloseWorktree}
                    onSwitchWorktree={handleSwitchWorktree}
                    allowCreateBranch={isSessionProjectMode}
                    onOpenProjectSettings={onOpenProjectSettings}
                    onClose={() => handleProjectOpenChange(false)}
                  />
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
              projectId={skillsProjectId}
              workspacePath={skillsWorkspacePath}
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
              title="选择对话技能"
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
                  className="composer-baseui-popup popover-glass w-[min(336px,calc(100vw-24px))] overflow-hidden rounded-xl border border-[var(--popover-border)] p-1.5 text-[12px] text-popover-foreground outline-none select-none"
                >
                  {/* 顶部无头锚点：>= 4 项为内嵌柔底搜索行（右侧收拢计数与刷新），< 4 项为无底色微标 */}
                  {workspaceSkills.length >= 4 ? (
                    <PopoverSearchRow
                      value={draftSkillQuery}
                      onChange={setDraftSkillQuery}
                      placeholder="筛选技能…"
                      ariaLabel="筛选对话技能"
                      clearAriaLabel="清空技能筛选"
                      trailingSlot={
                        <>
                          <span
                            className={cn(
                              'shrink-0 font-mono text-[11px] tabular',
                              draftSkillNames.length > 0
                                ? 'font-semibold text-primary'
                                : 'text-muted-foreground',
                            )}
                          >
                            {draftSkillNames.length}/{workspaceSkills.length}
                          </span>
                          <button
                            type="button"
                            disabled={workspaceSkillsLoading || connection.status !== 'connected'}
                            onClick={() => void loadDraftSkills(draftSkillRoots)}
                            aria-label="刷新对话技能"
                            title="刷新可用技能"
                            className="flex size-5.5 shrink-0 items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
                          >
                            <RefreshCw
                              className={cn('size-3', workspaceSkillsLoading && 'spin-slow')}
                              strokeWidth={1.75}
                            />
                          </button>
                        </>
                      }
                    />
                  ) : (
                    <PopoverSectionLabel
                      title={
                        <span className="inline-flex items-center gap-1.5">
                          <span>技能</span>
                          {workspaceSkills.length > 0 ? (
                            <span
                              className={cn(
                                'font-mono text-[11px] tabular',
                                draftSkillNames.length > 0
                                  ? 'font-semibold text-primary'
                                  : 'text-muted-foreground',
                              )}
                            >
                              {draftSkillNames.length}/{workspaceSkills.length}
                            </span>
                          ) : null}
                        </span>
                      }
                      trailing={
                        <button
                          type="button"
                          disabled={workspaceSkillsLoading || connection.status !== 'connected'}
                          onClick={() => void loadDraftSkills(draftSkillRoots)}
                          aria-label="刷新对话技能"
                          title="刷新可用技能"
                          className="flex size-5.5 items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
                        >
                          <RefreshCw
                            className={cn('size-3', workspaceSkillsLoading && 'spin-slow')}
                            strokeWidth={1.75}
                          />
                        </button>
                      }
                    />
                  )}

                  {/* 主体列表或柔和空态（零脚栏、零冗余状态口号） */}
                  <div className="mt-1 max-h-64 overflow-y-auto">
                    {workspaceSkillsLoading && workspaceSkills.length === 0 ? (
                      <div className="flex items-center justify-center gap-2 py-6 text-[12px] text-muted-foreground">
                        <Loader2 className="size-3.5 spin-slow text-primary" strokeWidth={1.75} />
                        <span>正在加载技能…</span>
                      </div>
                    ) : workspaceSkills.length === 0 ? (
                      <PopoverEmptyState
                        title="暂无可用技能"
                        description="可在项目目录或「设置 → 插件、MCP 与指令」中启用。"
                      />
                    ) : filteredDraftSkills.length === 0 ? (
                      <div className="py-5 text-center text-[11.5px] text-muted-foreground">
                        未找到匹配「{draftSkillQuery.trim()}」的技能
                      </div>
                    ) : (
                      <div className="space-y-0.5">
                        {filteredDraftSkills.map((sk) => {
                          const active = draftSkillNames.includes(sk.name);
                          const scopeMeta = resolveSkillScopeMeta(sk.scope);
                          return (
                            <button
                              key={sk.name}
                              type="button"
                              onClick={() => onToggleDraftSkill?.(sk.name)}
                              className={cn(
                                'flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left tx-fast cursor-pointer',
                                active ? 'bg-primary/10' : 'hover:bg-accent/70',
                              )}
                            >
                              <span
                                className={cn(
                                  'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-sm border tx-fast',
                                  active
                                    ? 'border-primary bg-primary text-primary-foreground'
                                    : 'border-input bg-transparent',
                                )}
                              >
                                {active ? <Check className="size-3" strokeWidth={2.4} /> : null}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1.5">
                                  <span className="truncate font-mono text-[12px] font-medium text-foreground">
                                    {sk.name}
                                  </span>
                                  {sk.scope ? (
                                    <span
                                      className={cn(
                                        'inline-flex shrink-0 items-center rounded-sm px-1.5 py-0.5 text-[10px] font-medium leading-none',
                                        scopeMeta.className,
                                      )}
                                    >
                                      {scopeMeta.label}
                                    </span>
                                  ) : null}
                                </span>
                                {sk.description ? (
                                  <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                                    {sk.description}
                                  </span>
                                ) : null}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </Popover.Popup>
              </Popover.Positioner>
            </Popover.Portal>
          </Popover.Root>
        )}
      </div>

      {/* 对话态右侧：高水位额度微胶囊（>= 75% 浮现）+ 上下文窗口大小 */}
      {!isWelcome && effectiveContextUsage ? (() => {
        const rawProviderId = (
          sessionSummary?.providerId ||
          (sessionSummary?.harnessKind === 'HARNESS_KIND_CLAUDE_CODE'
            ? 'claude-code'
            : sessionSummary?.harnessKind === 'HARNESS_KIND_CODEX'
              ? 'codex'
              : sessionSummary?.harnessKind === 'HARNESS_KIND_ANTIGRAVITY'
                ? 'antigravity'
                : '')
        ).trim().toLowerCase();

        const providerAlert =
          !usageUnsupported && rawProviderId ? quotaAlertsByProvider[rawProviderId] ?? null : null;
        const providerSnap =
          !usageUnsupported && rawProviderId
            ? usageOverview?.providers.find(
                (p) =>
                  p.providerId.toLowerCase() === rawProviderId &&
                  p.supportKind === 'live_plan',
              ) ?? null
            : null;
        const primaryWindow =
          providerSnap?.windows.find((w) => w.isPrimary) ?? providerSnap?.windows[0] ?? null;

        const pillPercent = providerAlert
          ? Math.round(providerAlert.usedPercent)
          : primaryWindow
            ? Math.round(primaryWindow.usedPercent)
            : null;
        const showQuotaPill =
          Boolean(rawProviderId) && pillPercent !== null && pillPercent >= 75;
        const pillWindowPrefix =
          (providerAlert?.windowId || primaryWindow?.windowId || '').includes('seven') ||
          (providerAlert?.windowId || primaryWindow?.windowId || '') === 'secondary'
            ? '本周额度'
            : '5h 额度';
        const pillCritical = (pillPercent ?? 0) >= 90;

        const handleOpenUsageForProvider = () => {
          setCtxOpen(false);
          if (!activeNodeId || typeof window === 'undefined') return;
          const query = rawProviderId ? `?provider=${encodeURIComponent(rawProviderId)}` : '';
          window.location.hash = `#/nodes/${encodeURIComponent(activeNodeId)}/usage${query}`;
        };

        return (
          <div className="flex shrink-0 items-center gap-1">
            {showQuotaPill ? (
              <button
                type="button"
                data-slot="context-strip-quota-pill"
                onClick={handleOpenUsageForProvider}
                title={`${providerAlert?.displayName || providerSnap?.displayName || rawProviderId} ${pillWindowPrefix}已用 ${pillPercent}%，点击查看详情`}
                className={cn(
                  'inline-flex h-6 items-center gap-1 rounded-full px-2 font-mono text-[11px] font-medium tabular tx-fast cursor-pointer',
                  pillCritical
                    ? 'bg-destructive/12 text-destructive hover:bg-destructive/20'
                    : 'bg-[var(--verdor-amber)]/14 text-[var(--verdor-amber)] hover:bg-[var(--verdor-amber)]/22',
                )}
              >
                <Gauge className="size-3 shrink-0" strokeWidth={1.75} />
                <span>
                  {pillWindowPrefix} {pillPercent}%
                </span>
              </button>
            ) : null}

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
                className="composer-baseui-popup popover-glass w-[min(296px,calc(100vw-24px))] overflow-hidden rounded-xl border border-[var(--popover-border)] p-3 text-[12px] text-popover-foreground outline-none select-none"
              >
                {/* 无页眉核心配额直出 */}
                <div className="flex items-baseline justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-muted-foreground">
                    <span className="font-medium">上下文窗口</span>
                    {effectiveContextUsage.compacted ? (
                      <span
                        data-slot="context-strip-compacted-badge"
                        className="shrink-0 text-[11px] font-medium text-primary"
                      >
                        · 已压缩
                      </span>
                    ) : null}
                  </div>
                  <span
                    className={cn(
                      'shrink-0 font-mono text-[13px] font-semibold tabular',
                      ctxNearLimit ? 'text-amber' : 'text-primary',
                    )}
                  >
                    {ctxPct}%
                  </span>
                </div>

                {/* 进度条与精确用量 */}
                <div className="mt-2 space-y-1.5">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn(
                        'h-full rounded-full',
                        ctxNearLimit ? 'bg-amber' : 'bg-primary',
                      )}
                      style={{ width: `${ctxPct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between font-mono text-[11px] text-muted-foreground tabular">
                    <span>
                      {effectiveContextUsage.usedTokens.toLocaleString()} /{' '}
                      {effectiveContextUsage.maxTokens.toLocaleString()}
                      {effectiveContextUsage.isEstimatedMax ? (
                        <span className="ml-1 font-sans text-[10px] text-muted-foreground/75">
                          估算
                        </span>
                      ) : null}
                    </span>
                    {typeof effectiveContextUsage.costUsd === 'number' &&
                    effectiveContextUsage.costUsd > 0 ? (
                      <span className="text-foreground/85">
                        ${effectiveContextUsage.costUsd.toFixed(4)}
                      </span>
                    ) : null}
                  </div>
                </div>

                {/* 模型名与能力收敛为单行轻量元信息（零多框胶囊） */}
                {(() => {
                  const metaParts: string[] = [];
                  if (effectiveContextUsage.modelDisplayName) {
                    metaParts.push(effectiveContextUsage.modelDisplayName);
                  }
                  if (resolvedModelMeta) {
                    if (resolvedModelMeta.reasoning) metaParts.push('深度推理');
                    if (
                      resolvedModelMeta.inputModalities.some((m) => m.toLowerCase() === 'image')
                    ) {
                      metaParts.push('视觉');
                    }
                    if (resolvedModelMeta.attachment) metaParts.push('附件');
                    if (resolvedModelMeta.toolCall) metaParts.push('工具');
                    if ((resolvedModelMeta.maxOutputTokens ?? 0) > 0) {
                      metaParts.push(`${formatContextBadgeText(resolvedModelMeta.maxOutputTokens)} 输出`);
                    }
                  }
                  if (metaParts.length === 0) return null;
                  return (
                    <div
                      data-slot="context-strip-model-capabilities"
                      title={metaParts.join(' · ')}
                      className="mt-2 truncate text-[11px] text-muted-foreground"
                    >
                      {metaParts.join(' · ')}
                    </div>
                  );
                })()}

                {/* 单层无边框柔底四格数据 */}
                {(effectiveContextUsage.inputTokens !== undefined ||
                  effectiveContextUsage.outputTokens !== undefined ||
                  effectiveContextUsage.thoughtTokens !== undefined ||
                  effectiveContextUsage.cacheReadTokens !== undefined) ? (
                  <div
                    data-slot="context-strip-token-breakdown"
                    className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg bg-muted/45 px-3 py-2.5 tabular"
                  >
                    <div>
                      <div className="text-[10.5px] text-muted-foreground">输入</div>
                      <div className="mt-0.5 font-mono text-[12px] font-medium text-foreground">
                        {(effectiveContextUsage.inputTokens ?? 0).toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10.5px] text-muted-foreground">输出</div>
                      <div className="mt-0.5 font-mono text-[12px] font-medium text-foreground">
                        {(effectiveContextUsage.outputTokens ?? 0).toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10.5px] text-muted-foreground">思考</div>
                      <div
                        data-slot="context-strip-thought-tokens"
                        className={cn(
                          'mt-0.5 font-mono text-[12px] font-medium',
                          (effectiveContextUsage.thoughtTokens ?? 0) > 0
                            ? 'font-semibold text-primary'
                            : 'text-foreground',
                        )}
                      >
                        {(effectiveContextUsage.thoughtTokens ?? 0).toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10.5px] text-muted-foreground">缓存命中</div>
                      <div className="mt-0.5 font-mono text-[12px] font-medium text-foreground">
                        {(effectiveContextUsage.cacheReadTokens ?? 0).toLocaleString()}
                      </div>
                    </div>
                  </div>
                ) : null}

                {/* 当前助手订阅余量静默附注（零噪点，方便随时跳转用量总览） */}
                {primaryWindow && activeNodeId ? (
                  <div
                    data-slot="context-strip-quota-note"
                    className="mt-2 flex items-center justify-between gap-2 rounded-md bg-muted/35 px-2.5 py-1.5 text-[11px] text-muted-foreground tabular"
                  >
                    <span className="truncate">
                      {providerSnap?.displayName || rawProviderId} {pillWindowPrefix}：已用{' '}
                      <span className="font-mono font-medium text-foreground">
                        {Math.round(primaryWindow.usedPercent)}%
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={handleOpenUsageForProvider}
                      className="shrink-0 font-medium text-primary tx-fast cursor-pointer hover:underline"
                    >
                      查看全部用量
                    </button>
                  </div>
                ) : null}

                {/* 末行融入压缩动作（零横线、零脚栏底色） */}
                {onCompactContext ? (
                  <div className="-mx-1.5 mt-2 -mb-1.5">
                    <PopoverActionRow
                      disabled={compactDisabled}
                      data-slot="context-strip-compact-btn"
                      onClick={() => {
                        setCtxOpen(false);
                        onCompactContext();
                      }}
                      icon={<Minimize2 className="size-3.5 text-primary" strokeWidth={1.8} />}
                      trailing={
                        <span className="font-mono text-[10.5px] text-muted-foreground">
                          /compact
                        </span>
                      }
                    >
                      压缩对话上下文
                    </PopoverActionRow>
                  </div>
                ) : null}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
          </div>
        );
      })() : null}
    </div>
  );
};
SessionContextStrip.displayName = 'SessionContextStrip';
