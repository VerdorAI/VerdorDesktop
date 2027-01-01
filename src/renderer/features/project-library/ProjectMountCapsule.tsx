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
  Globe,
} from 'lucide-react';
import {
  ERROR_REASONS,
  extractStructuredErrorInfo,
  type DiscoveredWorktreeItem__Output,
  type InspectTempCloneMountResult,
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
import { ActionTooltip } from '@/components/ui/tooltip';
import { useWorkspaceSelector } from './useWorkspaceSelector';
import { ProjectCommandPopoverBody, formatShortDisplayPath } from './ProjectCommandPopoverBody';
import { TempCloneDetachConfirmModal } from './TempCloneDetachConfirmModal';
import { TempClonePromoteModal } from './TempClonePromoteModal';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import {
  buildDraftProjectMounts,
  formatMountDisplayTarget,
  resolveActiveMountForSession,
  resolveEffectiveDraftMountSpecs,
  resolveSessionMounts,
  useHasTempCloneWorktreeCapability,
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

  const projectActiveNodeId = useProjectStore((s) => s.activeNodeId);
  const projectByNode = useProjectStore((s) => s.byNode);
  const topRegisteredRepos = useProjectStore((s) => s.registeredRepos);
  const topProjectsById = useProjectStore((s) => s.projectsById);
  const topActiveMountIdBySession = useProjectStore((s) => s.activeMountIdBySession);
  const topDraftRepoIds = useProjectStore((s) => s.draftRepoIds);
  const topDraftMountSpecs = useProjectStore((s) => s.draftMountSpecs);
  const topDiscoveredWorktreesByProjectId = useProjectStore(
    (s) => s.discoveredWorktreesByProjectId,
  );
  const unsupportedByNode = useProjectStore((s) => s.unsupportedByNode);
  const mountPopoverRequestId = useProjectStore((s) => s.mountPopoverRequestId);

  const targetBucket =
    effectiveTargetNodeId && effectiveTargetNodeId !== projectActiveNodeId
      ? projectByNode[effectiveTargetNodeId]
      : undefined;
  const registeredRepos = targetBucket?.registeredRepos ?? topRegisteredRepos;
  const projectsById = targetBucket?.projectsById ?? topProjectsById;
  const activeMountIdBySession = targetBucket?.activeMountIdBySession ?? topActiveMountIdBySession;
  const draftRepoIds = targetBucket?.draftRepoIds ?? topDraftRepoIds;
  const draftMountSpecs = targetBucket?.draftMountSpecs ?? topDraftMountSpecs;
  const discoveredWorktreesByProjectId =
    targetBucket?.discoveredWorktreesByProjectId ?? topDiscoveredWorktreesByProjectId;

  const attachMount = useProjectStore((s) => s.attachMount);
  const detachMount = useProjectStore((s) => s.detachMount);
  const switchWorktree = useProjectStore((s) => s.switchWorktree);
  const inspectTempCloneMount = useProjectStore((s) => s.inspectTempCloneMount);
  const updateProjectMountOptions = useProjectStore((s) => s.updateProjectMountOptions);
  const discoverProjectWorktrees = useProjectStore((s) => s.discoverProjectWorktrees);
  const dismissDiscoveredWorktree = useProjectStore((s) => s.dismissDiscoveredWorktree);
  const toggleDraftRepoId = useProjectStore((s) => s.toggleDraftRepoId);
  const upsertDraftRepoMountSpec = useProjectStore((s) => s.upsertDraftRepoMountSpec);
  const removeDraftMountSpec = useProjectStore((s) => s.removeDraftMountSpec);
  const clearDraftMounts = useProjectStore((s) => s.clearDraftMounts);

  const supportsTempCloneWorktree = useHasTempCloneWorktreeCapability(
    effectiveTargetNodeId || undefined,
  );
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

  const effectiveDraftSpecs = React.useMemo(
    () => resolveEffectiveDraftMountSpecs(draftMountSpecs, draftRepoIds),
    [draftMountSpecs, draftRepoIds],
  );
  const draftMounts = React.useMemo(
    () => buildDraftProjectMounts(effectiveDraftSpecs, registeredRepos),
    [effectiveDraftSpecs, registeredRepos],
  );

  const missingMounts = React.useMemo(
    () => mounts.filter((m) => m.status === 'missing'),
    [mounts],
  );

  const discoveredCandidates = React.useMemo(() => {
    if (!isSessionMode || !supportsTempCloneWorktree || !session?.projectId) return [];
    const raw = discoveredWorktreesByProjectId[session.projectId] ?? [];
    if (raw.length === 0) return [];
    const norm = (p: string) =>
      p
        .trim()
        .replace(/\\/g, '/')
        .replace(/\/+$/, '')
        .replace(/^\/private(?=\/(?:tmp|var)(?:\/|$))/, '');
    const mountedPaths = new Set(
      mounts
        .filter((m) => m.status !== 'detached' && m.mountKind !== 'temp_clone')
        .flatMap((m) => [m.activeTargetPath, m.originRootPath])
        .map(norm)
        .filter(Boolean),
    );
    return raw.filter((item) => !item.alreadyMounted && !mountedPaths.has(norm(item.worktreePath)));
  }, [discoveredWorktreesByProjectId, isSessionMode, mounts, session?.projectId, supportsTempCloneWorktree]);

  const [open, setOpen] = React.useState(false);
  const [busyKey, setBusyKey] = React.useState<string | null>(null);
  const [autoAttachBusyMountId, setAutoAttachBusyMountId] = React.useState<string | null>(null);
  const [attachingWorktreePath, setAttachingWorktreePath] = React.useState<string | null>(null);
  const [errorText, setErrorText] = React.useState<string | null>(null);
  const [forceConflict, setForceConflict] = React.useState<{
    message: string;
    action: PendingForceAction;
  } | null>(null);
  const [promoteTarget, setPromoteTarget] = React.useState<ProjectMount__Output | null>(null);
  const [detachTempCloneState, setDetachTempCloneState] = React.useState<{
    mount: ProjectMount__Output;
    inspection: InspectTempCloneMountResult | null;
    inspecting: boolean;
    removing: boolean;
    errorText: string | null;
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
  const wtRequestSeqRef = React.useRef<Record<string, number>>({});
  const mountsRef = React.useRef(mounts);
  mountsRef.current = mounts;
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
      setWorktreesByMountId({});
      setLoadingWtMountId(null);
      wtRequestSeqRef.current = {};
      return;
    }
    if (isSessionMode && supportsTempCloneWorktree && session?.projectId) {
      const hasLinkedRepo = mounts.some((m) => m.mountKind !== 'temp_clone' && m.status !== 'detached');
      if (hasLinkedRepo) {
        void discoverProjectWorktrees(
          { projectId: session.projectId },
          effectiveTargetNodeId || undefined,
        ).catch(() => {});
      }
    }
  }, [
    discoverProjectWorktrees,
    effectiveTargetNodeId,
    isSessionMode,
    mounts,
    open,
    session?.projectId,
    supportsTempCloneWorktree,
  ]);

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

  // 点击外部或按 Escape 关闭 Popover（放行模态确认弹窗内部点击；子表单自行 preventDefault 消费 Escape）。
  React.useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (
        target?.closest?.('[data-slot="dialog-content"]') ||
        target?.closest?.('[data-slot="dialog-overlay"]')
      ) {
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

  const draftTargetNodeId = effectiveTargetNodeId || undefined;

  const handleRemoveTempClone = React.useCallback(
    async (mount: ProjectMount__Output) => {
      if (!isSessionMode || !session?.projectId) {
        removeDraftMountSpec(mount.mountId, draftTargetNodeId);
        return;
      }
      setErrorText(null);
      setForceConflict(null);
      setBusyKey(mount.mountId);
      const explicitNode = effectiveTargetNodeId || undefined;
      try {
        let inspection: InspectTempCloneMountResult;
        try {
          inspection = await inspectTempCloneMount(
            { projectId: session.projectId, mountId: mount.mountId },
            explicitNode,
          );
        } catch {
          inspection = {
            mountId: mount.mountId,
            remoteUrl: mount.remoteUrl || '',
            activeBranch: mount.activeWorktreeBranch || mount.cloneRef || '',
            headCommitSha: '',
            dirtyFileCount: 0,
            unpushedCommitCount: 0,
            stashCount: 0,
            inspectFailed: true,
            hasUnsavedChanges: true,
            diskUsageBytes: '0',
          };
        }

        if (!inspection.hasUnsavedChanges && !inspection.inspectFailed) {
          await detachMount(
            { projectId: session.projectId, mountId: mount.mountId },
            explicitNode,
          );
          pushToast(t('detachTempClone.cleanRemovedToast', { name: mount.mountAlias }));
          return;
        }

        setOpen(false);
        setDetachTempCloneState({
          mount,
          inspection,
          inspecting: false,
          removing: false,
          errorText: null,
        });
      } catch (err) {
        setErrorText(presentError(err).message);
      } finally {
        setBusyKey(null);
      }
    },
    [
      detachMount,
      draftTargetNodeId,
      effectiveTargetNodeId,
      inspectTempCloneMount,
      isSessionMode,
      pushToast,
      removeDraftMountSpec,
      session?.projectId,
      t,
    ],
  );

  const handleConfirmForceDiscardTempClone = React.useCallback(
    async (mount: ProjectMount__Output) => {
      if (!session?.projectId) return;
      const explicitNode = effectiveTargetNodeId || undefined;
      setDetachTempCloneState((prev) => (prev ? { ...prev, removing: true, errorText: null } : prev));
      try {
        await detachMount(
          {
            projectId: session.projectId,
            mountId: mount.mountId,
            confirmDiscardTempClone: true,
          },
          explicitNode,
        );
        setDetachTempCloneState(null);
        pushToast(t('detachTempClone.forceDiscardedToast', { name: mount.mountAlias }));
      } catch (err) {
        setDetachTempCloneState((prev) =>
          prev ? { ...prev, removing: false, errorText: presentError(err).message } : prev,
        );
      }
    },
    [detachMount, effectiveTargetNodeId, pushToast, session?.projectId, t],
  );

  const handleToggleRepoMount = async (repoId: string, existingMount?: ProjectMount__Output) => {
    if (existingMount?.mountKind === 'temp_clone') {
      await handleRemoveTempClone(existingMount);
      return;
    }
    if (!isSessionMode || !session?.projectId) {
      if (existingMount?.mountId && existingMount.isWorktree) {
        removeDraftMountSpec(existingMount.mountId, draftTargetNodeId);
      } else {
        toggleDraftRepoId(repoId, draftTargetNodeId);
      }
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

  const loadWorktreesForMount = React.useCallback(
    async (mount: ProjectMount__Output) => {
      const targetPath = (mount.originRootPath || mount.activeTargetPath || '').trim();
      const seq = (wtRequestSeqRef.current[mount.mountId] ?? 0) + 1;
      wtRequestSeqRef.current[mount.mountId] = seq;

      if (!targetPath) {
        setWorktreesByMountId((prev) => ({ ...prev, [mount.mountId]: [] }));
        setLoadingWtMountId((prev) => (prev === mount.mountId ? null : prev));
        return;
      }

      setLoadingWtMountId(mount.mountId);
      try {
        const list = await getScopedClient().listWorktrees(targetPath);
        if (wtRequestSeqRef.current[mount.mountId] !== seq) return;
        const normRoot = targetPath
          .replace(/\\/g, '/')
          .replace(/\/+$/, '')
          .replace(/^\/private(?=\/(?:tmp|var)(?:\/|$))/, '');
        setWorktreesByMountId((prev) => {
          const next = { ...prev, [mount.mountId]: list };
          for (const sibling of mountsRef.current) {
            if (sibling.mountId === mount.mountId || sibling.mountKind === 'temp_clone') continue;
            const siblingRoot = (sibling.originRootPath || sibling.activeTargetPath || '')
              .trim()
              .replace(/\\/g, '/')
              .replace(/\/+$/, '')
              .replace(/^\/private(?=\/(?:tmp|var)(?:\/|$))/, '');
            if (siblingRoot && siblingRoot === normRoot) {
              next[sibling.mountId] = list;
            }
          }
          return next;
        });
      } catch {
        if (wtRequestSeqRef.current[mount.mountId] !== seq) return;
        setWorktreesByMountId((prev) => ({ ...prev, [mount.mountId]: [] }));
      } finally {
        if (wtRequestSeqRef.current[mount.mountId] === seq) {
          setLoadingWtMountId((prev) => (prev === mount.mountId ? null : prev));
        }
      }
    },
    [getScopedClient],
  );

  const handleToggleWorktreeDrawer = React.useCallback(
    async (mount: ProjectMount__Output) => {
      setExpandedMountId(mount.mountId);
      setErrorText(null);
      await loadWorktreesForMount(mount);
    },
    [loadWorktreesForMount],
  );

  const handleClearAllMounts = async () => {
    if (!isSessionMode || !session?.projectId) {
      clearDraftMounts(draftTargetNodeId);
      return;
    }
    if (mounts.length === 0 || busyKey) return;
    setErrorText(null);
    setForceConflict(null);
    setBusyKey('__clear__');
    const explicitNode = effectiveTargetNodeId || undefined;
    try {
      const regularMounts = mounts.filter((m) => m.mountKind !== 'temp_clone');
      const tempCloneMounts = mounts.filter((m) => m.mountKind === 'temp_clone');
      for (const m of regularMounts) {
        await detachMount({ projectId: session.projectId, mountId: m.mountId }, explicitNode);
      }
      if (tempCloneMounts.length === 0) {
        pushToast(t('capsule.clearedAllToast'));
        return;
      }
      for (const tc of tempCloneMounts) {
        let inspection: InspectTempCloneMountResult | null = null;
        try {
          inspection = await inspectTempCloneMount(
            { projectId: session.projectId, mountId: tc.mountId },
            explicitNode,
          );
        } catch {
          inspection = {
            mountId: tc.mountId,
            remoteUrl: tc.remoteUrl || '',
            activeBranch: tc.activeWorktreeBranch || tc.cloneRef || '',
            headCommitSha: '',
            dirtyFileCount: 0,
            unpushedCommitCount: 0,
            stashCount: 0,
            inspectFailed: true,
            hasUnsavedChanges: true,
            diskUsageBytes: '0',
          };
        }
        if (inspection && !inspection.hasUnsavedChanges && !inspection.inspectFailed) {
          await detachMount({ projectId: session.projectId, mountId: tc.mountId }, explicitNode);
        } else {
          setOpen(false);
          setDetachTempCloneState({
            mount: tc,
            inspection,
            inspecting: false,
            removing: false,
            errorText: null,
          });
          return;
        }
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
    if (!isSessionMode || !session?.projectId) {
      if (!supportsTempCloneWorktree || !mount.repoId) return;
      const isExistingDraftEntry = !mount.mountId.startsWith('draft-pick:');
      const draftId = isExistingDraftEntry ? mount.mountId : undefined;
      if (opts.resetToOrigin) {
        upsertDraftRepoMountSpec(
          {
            ...(draftId ? { draftId } : {}),
            repoId: mount.repoId,
          },
          undefined,
          draftTargetNodeId,
        );
        return;
      }
      if (opts.createBranch?.trim()) {
        upsertDraftRepoMountSpec(
          {
            ...(draftId ? { draftId } : {}),
            repoId: mount.repoId,
            createBranch: opts.createBranch.trim(),
          },
          undefined,
          draftTargetNodeId,
        );
        return;
      }
      if (opts.targetWorktreePath?.trim()) {
        const targetPath = opts.targetWorktreePath.trim();
        const isMain =
          mount.originRootPath &&
          targetPath.replace(/\\/g, '/').replace(/\/+$/, '') ===
            mount.originRootPath.replace(/\\/g, '/').replace(/\/+$/, '');
        if (isMain) {
          upsertDraftRepoMountSpec(
            {
              ...(draftId ? { draftId } : {}),
              repoId: mount.repoId,
            },
            undefined,
            draftTargetNodeId,
          );
        } else {
          const matchedWt = (worktreesByMountId[mount.mountId] ?? []).find(
            (wt) => wt.path === targetPath,
          );
          upsertDraftRepoMountSpec(
            {
              ...(draftId ? { draftId } : {}),
              repoId: mount.repoId,
              worktreePath: targetPath,
              ...(matchedWt?.branch ? { worktreeBranch: matchedWt.branch } : {}),
            },
            undefined,
            draftTargetNodeId,
          );
        }
      }
      return;
    }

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
      if (opts.createBranch?.trim()) {
        void loadWorktreesForMount(mount);
      }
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
    if (!mount.repoId) return;
    if (!isSessionMode || !session?.projectId) {
      if (!supportsTempCloneWorktree) return;
      if (opts.createBranch?.trim()) {
        upsertDraftRepoMountSpec(
          { repoId: mount.repoId, createBranch: opts.createBranch.trim() },
          { parallel: true },
          draftTargetNodeId,
        );
      } else if (opts.targetWorktreePath?.trim()) {
        upsertDraftRepoMountSpec(
          {
            repoId: mount.repoId,
            worktreePath: opts.targetWorktreePath.trim(),
            ...(opts.worktreeBranch?.trim() ? { worktreeBranch: opts.worktreeBranch.trim() } : {}),
          },
          { parallel: true },
          draftTargetNodeId,
        );
      }
      return;
    }

    setErrorText(null);
    setForceConflict(null);
    setBusyKey(`wt:${mount.mountId}`);
    const originRoot = mount.originRootPath || mount.activeTargetPath;
    const explicitNode = effectiveTargetNodeId || undefined;
    const scopedClient = getScopedClient();
    let createdWorktreePath = '';
    try {
      const branchName = opts.createBranch?.trim() || '';
      if (branchName && supportsTempCloneWorktree) {
        // 新版 Daemon（temp_clone_worktree_v1）：单次服务端原子新建分支工作目录并并列挂入
        const res = await attachMount(
          {
            projectId: session.projectId,
            repoId: mount.repoId,
            createBranch: branchName,
            ...(mount.mountId ? { parentMountId: mount.mountId } : {}),
          },
          explicitNode,
        );
        pushToast(
          t('capsule.attachedParallelToast', {
            name: res.mount?.mountAlias || branchName || t('common.worktree'),
          }),
        );
        void loadWorktreesForMount(mount);
        return;
      }

      let targetPath = opts.targetWorktreePath?.trim() || '';
      let targetBranch = opts.worktreeBranch?.trim() || '';
      if (branchName) {
        // 旧版 Daemon 降级回退：先 createWorktree 再 attachMount(worktreePath)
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
          ...(supportsTempCloneWorktree && mount.mountId ? { parentMountId: mount.mountId } : {}),
        },
        explicitNode,
      );
      createdWorktreePath = '';
      pushToast(
        t('capsule.attachedParallelToast', {
          name: res.mount?.mountAlias || targetBranch || t('common.worktree'),
        }),
      );
      if (branchName) {
        void loadWorktreesForMount(mount);
      }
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

  const handleToggleAutoAttachNewWorktrees = React.useCallback(
    async (mount: ProjectMount__Output, enabled: boolean) => {
      if (!session?.projectId || !mount.mountId || autoAttachBusyMountId) return;
      setAutoAttachBusyMountId(mount.mountId);
      try {
        await updateProjectMountOptions(
          {
            projectId: session.projectId,
            mountId: mount.mountId,
            autoAttachNewWorktrees: enabled,
          },
          effectiveTargetNodeId || undefined,
        );
        pushToast(
          t(
            enabled
              ? 'worktreeDiscovery.autoAttachEnabledToast'
              : 'worktreeDiscovery.autoAttachDisabledToast',
            { name: mount.mountAlias },
          ),
        );
      } catch (err) {
        pushToast(
          presentError(err, t('worktreeDiscovery.autoAttachFailedToast')).message,
          'error',
        );
      } finally {
        setAutoAttachBusyMountId(null);
      }
    },
    [
      autoAttachBusyMountId,
      effectiveTargetNodeId,
      pushToast,
      session?.projectId,
      t,
      updateProjectMountOptions,
    ],
  );

  const handleAttachDiscoveredWorktree = React.useCallback(
    async (item: DiscoveredWorktreeItem__Output) => {
      if (!session?.projectId || attachingWorktreePath) return;
      setAttachingWorktreePath(item.worktreePath);
      try {
        await attachMount(
          {
            projectId: session.projectId,
            repoId: item.repoId,
            worktreePath: item.worktreePath,
            ...(item.branch ? { worktreeBranch: item.branch } : {}),
            ...(item.parentMountId ? { parentMountId: item.parentMountId } : {}),
          },
          effectiveTargetNodeId || undefined,
        );
        pushToast(
          t('worktreeDiscovery.attachedToast', {
            branch: item.branch || formatShortDisplayPath(item.worktreePath),
          }),
        );
      } catch (err) {
        pushToast(presentError(err).message, 'error');
      } finally {
        setAttachingWorktreePath(null);
      }
    },
    [attachMount, attachingWorktreePath, effectiveTargetNodeId, pushToast, session?.projectId, t],
  );

  const handleDismissDiscoveredWorktree = React.useCallback(
    (item: DiscoveredWorktreeItem__Output) => {
      if (!session?.projectId) return;
      dismissDiscoveredWorktree(
        session.projectId,
        item.worktreePath,
        effectiveTargetNodeId || undefined,
      );
    },
    [dismissDiscoveredWorktree, effectiveTargetNodeId, session?.projectId],
  );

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

  // 计算触发胶囊的紧凑展示文案（统一走 formatMountDisplayTarget 脱敏，彻底消除 p/<hash> Tooltip 泄露）
  const capsuleDisplay = React.useMemo(() => {
    if (isSessionMode) {
      if (mounts.length === 0) {
        return {
          empty: true,
          label: t('library.addProject'),
          branch: '',
          isTempClone: false,
          extraCount: 0,
          hasMissing: false,
          title: t('capsule.sessionEmptyTitle'),
        };
      }
      const primary = activeMount ?? mounts[0];
      return {
        empty: false,
        label: primary.mountAlias,
        branch: primary.activeWorktreeBranch || primary.cloneRef || '',
        isTempClone: primary.mountKind === 'temp_clone',
        extraCount: Math.max(0, mounts.length - 1),
        hasMissing: missingMounts.length > 0,
        title: mounts
          .map((m) => `${m.mountAlias}: ${formatMountDisplayTarget(m)}`)
          .join('\n'),
      };
    }

    // 草稿模式（含直选工作目录与临时克隆）
    if (draftMounts.length === 0) {
      return {
        empty: true,
        label: t('library.addProject'),
        branch: '',
        isTempClone: false,
        extraCount: 0,
        hasMissing: false,
        title: t('capsule.draftEmptyTitle'),
      };
    }
    const primaryDraft = draftMounts[0]!;
    return {
      empty: false,
      label: primaryDraft.mountAlias,
      branch: primaryDraft.activeWorktreeBranch || primaryDraft.cloneRef || '',
      isTempClone: primaryDraft.mountKind === 'temp_clone',
      extraCount: Math.max(0, draftMounts.length - 1),
      hasMissing: false,
      title: draftMounts
        .map((m) => `${m.mountAlias}: ${formatMountDisplayTarget(m)}`)
        .join('\n'),
    };
  }, [activeMount, draftMounts, isSessionMode, missingMounts.length, mounts, t]);

  if (unsupported) {
    return null;
  }

  return (
    <div
      ref={containerRef}
      data-slot="project-mount-capsule"
      className={cn('relative inline-flex shrink-0 items-center gap-1.5', className)}
    >
      <ActionTooltip content={capsuleDisplay.title} side="bottom" disabled={open}>
        <button
          type="button"
          data-slot="project-mount-trigger"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={capsuleDisplay.title}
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
          ) : capsuleDisplay.isTempClone ? (
            <Globe className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} />
          ) : (
            <FolderGit2 className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} />
          )}

          <span className="min-w-0 truncate font-mono text-[12px]">{capsuleDisplay.label}</span>

          {capsuleDisplay.isTempClone ? (
            <span
              data-slot="capsule-temp-clone-badge"
              className="shrink-0 rounded-sm border border-emphasis/30 bg-emphasis/10 px-1 py-0.5 text-[9.5px] font-medium leading-none text-emphasis"
            >
              {t('tempClone.badge')}
            </span>
          ) : null}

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

          {discoveredCandidates.length > 0 ? (
            <span
              data-slot="capsule-discovered-dot"
              aria-hidden="true"
              className="size-1.5 shrink-0 rounded-full bg-emphasis"
            />
          ) : null}

          <ChevronDown
            className={cn(
              'size-3 shrink-0 text-muted-foreground transition-transform duration-150',
              open && 'rotate-180',
            )}
            strokeWidth={1.75}
          />
        </button>
      </ActionTooltip>

      {open
        ? renderAnchoredPortal(
            <div
              ref={popupRef}
              role="dialog"
              aria-label={t('capsule.popoverAria')}
              data-slot="project-mount-popover"
              style={portalStyle}
              className={cn(
                'popover-glass z-[var(--z-popover)] max-h-[calc(100dvh-24px)] w-[min(672px,calc(100vw-24px))] overflow-y-auto rounded-xl border border-[var(--popover-border)] p-0 text-[12px] text-popover-foreground sm:overflow-hidden',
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
                draftMountSpecs={draftMountSpecs}
                supportsTempCloneWorktree={supportsTempCloneWorktree}
                projectId={session?.projectId || undefined}
                targetNodeId={effectiveTargetNodeId || undefined}
                busyKey={busyKey}
                expandedMountId={expandedMountId}
                loadingWtMountId={loadingWtMountId}
                worktreesByMountId={worktreesByMountId}
                onToggleRepo={handleToggleRepoMount}
                onClearAll={handleClearAllMounts}
                onToggleWorktree={handleToggleWorktreeDrawer}
                onCloseWorktree={handleCloseWorktreeDrawer}
                onSwitchWorktree={handleSwitchWorktree}
                onAttachWorktree={
                  isSessionMode || supportsTempCloneWorktree ? handleAttachWorktree : undefined
                }
                onPromoteTempClone={isSessionMode ? (m) => setPromoteTarget(m) : undefined}
                onRemoveTempClone={handleRemoveTempClone}
                onToggleAutoAttachNewWorktrees={
                  isSessionMode && supportsTempCloneWorktree
                    ? handleToggleAutoAttachNewWorktrees
                    : undefined
                }
                autoAttachBusyMountId={autoAttachBusyMountId}
                discoveredWorktrees={discoveredCandidates}
                attachingWorktreePath={attachingWorktreePath}
                onAttachDiscoveredWorktree={handleAttachDiscoveredWorktree}
                onDismissDiscoveredWorktree={handleDismissDiscoveredWorktree}
                allowCreateBranch={isSessionMode || supportsTempCloneWorktree}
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

      {isSessionMode && session?.projectId ? (
        <>
          <TempClonePromoteModal
            mount={promoteTarget}
            projectId={session.projectId}
            targetNodeId={effectiveTargetNodeId || undefined}
            onOpenChange={(nextOpen) => {
              if (!nextOpen) setPromoteTarget(null);
            }}
          />
          <TempCloneDetachConfirmModal
            mount={detachTempCloneState?.mount ?? null}
            inspection={detachTempCloneState?.inspection ?? null}
            inspecting={detachTempCloneState?.inspecting ?? false}
            removing={detachTempCloneState?.removing ?? false}
            errorText={detachTempCloneState?.errorText ?? null}
            onOpenChange={(nextOpen) => {
              if (!nextOpen) setDetachTempCloneState(null);
            }}
            onRequestPromote={(mountToPromote) => {
              setDetachTempCloneState(null);
              setPromoteTarget(mountToPromote);
            }}
            onConfirmForceDiscard={handleConfirmForceDiscardTempClone}
          />
        </>
      ) : null}
    </div>
  );
};
ProjectMountCapsule.displayName = 'ProjectMountCapsule';
