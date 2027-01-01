/**
 * `[Renderer]` 首页欢迎舞台「素笺双栏」快速工作区与项目选择卡组件。
 *
 * @remarks
 * 承接 `design/0074`（`rfc`）、`design/0051`（虚拟工作区预设）与 `design/0057`（无头悬浮卡片），
 * 严格遵循 `spec/0007`、`spec/0008`、`spec/0015` 与 `spec/0020`：
 * - 欢迎态顶栏收口后，本卡片居中位于问候语与输入舱之间，与输入舱保持同宽与 `16px` 左光学轴对齐；
 * - 左右分栏零内框结构：左窄栏靠极轻表面明度差承托可多选的虚拟工作区，右主区以 3 列纯排版花名册承托项目
 *   （空心微环 `○` → 竹青实点 `●` 工作区覆盖成员 / 青金石实点 `●` 额外追加），全程同屏直选、零切页弹窗；
 * - 右栏顶行集成原地搜索、右上角无头 `SessionSkillsPopover`（`mode="draft"`）及单行书签条折叠键；
 * - 零后端协议变更，复用 `useProjectStore` 与 `useSessionStore` 既有状态切片。
 */

import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import { ChevronUp, FolderOpen, GitBranch, Globe, Plus, Search, X } from 'lucide-react';
import { AnimatePresence, animate, m } from 'motion/react';
import type {
  DraftMountSpec,
  ProjectMount__Output,
  RegisteredRepo__Output,
  WorkspacePreset__Output,
  WorktreeInfo__Output,
} from '@shared/types/index';
import { SessionSkillsPopover } from '@/components/layout/SessionSkillsPopover';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { extractProjectName } from '@/lib/format';
import {
  EASE_MICRO,
  EASE_OUT_EXPO,
  SPRING_VELVET_CARD,
  SPRING_VELVET_DISMISS,
  SPRING_VELVET_PANEL,
  TRANSITION_INSTANT,
  TRANSITION_REDUCED_FADE,
  resolveEffectiveMotionMode,
  resolveVelvetTransition,
} from '@/lib/motion';
import { presentError } from '@/lib/presentError';
import { useCanOpenLocalFiles } from '@/lib/localFileActions';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useOpenProjectsHub } from '@/features/projects';
import {
  buildDraftProjectMounts,
  formatMountDisplayTarget,
  resolveEffectiveDraftMountSpecs,
  useHasTempCloneWorktreeCapability,
  useProjectStore,
} from '@/stores/project.store';
import { useUiStore } from '@/stores/ui.store';
import {
  ProjectBranchPopoverCard,
  formatShortDisplayPath,
} from './ProjectCommandPopoverBody';
import { TempCloneInlineForm } from './TempCloneInlineForm';

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

// ==============================
// 常量与纯状态推导辅助函数
// ==============================

const COLLAPSE_STORAGE_KEY = 'verdor.welcome-project-card.collapsed';

/**
 * {@link WelcomeProjectCard} 组件属性。
 */
export interface WelcomeProjectCardProps {
  /** 可选草稿目标设备 ID（多设备在线时联动对应设备的项目库、工作区预设、本机选目录门控与技能列表）。 */
  targetNodeId?: string | null;
  /** 是否处于旧版单目录服务降级模式（无项目库与工作区接口）。 */
  legacyDaemonMode?: boolean;
  /** 旧版单目录降级模式下当前选中的目录路径。 */
  legacyWorkspaceRoot?: string;
  /** 旧版单目录降级模式下点击「选择 / 更换」触发的目录选择回调。 */
  onChooseLegacyWorkspace?: () => void;
  /** 等待首条消息发出或鉴权中断时置为 `true`，锁定交互防止变更选择。 */
  disabled?: boolean;
  /** 可选受控初始折叠态（主要供单元测试覆盖单行书签条渲染）。 */
  defaultCollapsed?: boolean;
  /** 可选打开「项目 → 全部项目」管理画板的回调。 */
  onOpenProjectSettings?: () => void;
  /** 可选追加至根容器的自定义类名。 */
  className?: string;
}

/**
 * 基于当前草稿选集推导出的欢迎卡虚拟工作区多选与额外项目语义上下文。
 */
export interface WelcomeWorkspaceContext {
  /** 当前已勾选项目 ID 集合。 */
  readonly selectedSet: ReadonlySet<string>;
  /** 全部有效成员均已被选中的虚拟工作区 ID 集合（支持同时命中多个工作区）。 */
  readonly includedWorkspaceIds: ReadonlySet<string>;
  /** 每个虚拟工作区当前已命中的有效成员数量（用于区分 `idle` / `partial` / `included`）。 */
  readonly matchedCountByWorkspaceId: Readonly<Record<string, number>>;
  /** 全部已完整命中虚拟工作区的有效成员并集。 */
  readonly memberSet: ReadonlySet<string>;
  /** 归属在全部已完整命中虚拟工作区之外的额外追加项目 ID 列表（保留原选择顺序）。 */
  readonly extraRepoIds: readonly string[];
  /** 每个工作区 ID 对应的已失效/已移出项目数量（用于左栏温和琥珀提示）。 */
  readonly missingCountByWorkspaceId: Readonly<Record<string, number>>;
}

/**
 * 推导当前已选项目集合与全部虚拟工作区的多选包含关系（对齐 `design/0051`）。
 *
 * @remarks
 * - 虚拟工作区本质是命名项目集合而非互斥模式，因此任意数量的工作区均可同时处于 `included` 态；
 * - 含失效成员或空成员的工作区不参与自动命中，以免误导「已全选」视觉提示；
 * - 只要至少命中 1 个虚拟工作区，归属在所有已命中工作区并集之外的已选项目即计入 `extraRepoIds`。
 */
export function resolveWelcomeWorkspaceContext(
  draftRepoIds: readonly string[],
  presets: readonly WorkspacePreset__Output[],
  registeredRepos: readonly RegisteredRepo__Output[],
): WelcomeWorkspaceContext {
  const registeredSet = new Set(registeredRepos.map((repo) => repo.repoId));
  const selectedSet = new Set(draftRepoIds);
  const includedWorkspaceIds = new Set<string>();
  const matchedCountByWorkspaceId: Record<string, number> = {};
  const missingCountByWorkspaceId: Record<string, number> = {};
  const memberSet = new Set<string>();

  for (const preset of presets) {
    const missing = preset.repoIds.filter((id) => !registeredSet.has(id)).length;
    missingCountByWorkspaceId[preset.workspaceId] = missing;

    let matched = 0;
    for (const id of preset.repoIds) {
      if (registeredSet.has(id) && selectedSet.has(id)) {
        matched += 1;
      }
    }
    matchedCountByWorkspaceId[preset.workspaceId] = matched;

    if (preset.repoIds.length > 0 && missing === 0 && matched === preset.repoIds.length) {
      includedWorkspaceIds.add(preset.workspaceId);
      for (const id of preset.repoIds) {
        memberSet.add(id);
      }
    }
  }

  const extraRepoIds =
    includedWorkspaceIds.size > 0
      ? draftRepoIds.filter((id) => !memberSet.has(id))
      : [];

  return {
    selectedSet,
    includedWorkspaceIds,
    matchedCountByWorkspaceId,
    memberSet,
    extraRepoIds,
    missingCountByWorkspaceId,
  };
}

/**
 * 按原生多选并集语义切换点击虚拟工作区后的下一步草稿项目集合（对齐 `design/0051`）。
 *
 * @remarks
 * - **未全选时点击**：按工作区成员保存顺序追加尚未选中的项目，完整保留其他已选工作区与手选项目及既有次序；
 * - **已全选时再次点击**：优先移除不被其他独立已选工作区（排除本组真子集）共享的成员，从而反选一个工作区时
 *   不误拆其他并行选中的工作区或手选额外项目；若本组本身是另一已选工作区的子集（独占项为空），则直接移除
 *   本组全部成员，保证每次点击均有清晰可预期的反馈。
 */
export function toggleWelcomeWorkspaceSelection(
  currentRepoIds: readonly string[],
  preset: WorkspacePreset__Output,
  allValidPresets: readonly WorkspacePreset__Output[] = [],
): {
  readonly nextRepoIds: string[];
  readonly addedCount: number;
  readonly removedCount: number;
} {
  const selectedSet = new Set(currentRepoIds);
  const missing = preset.repoIds.filter((id) => !selectedSet.has(id));

  if (missing.length > 0) {
    return {
      nextRepoIds: [...currentRepoIds, ...missing],
      addedCount: missing.length,
      removedCount: 0,
    };
  }

  const presetSet = new Set(preset.repoIds);
  const protectedIds = new Set<string>();
  for (const other of allValidPresets) {
    if (other.workspaceId === preset.workspaceId || other.repoIds.length === 0) continue;
    const otherAllSelected = other.repoIds.every((id) => selectedSet.has(id));
    if (!otherAllSelected) continue;
    const isSubsetOfCurrent = other.repoIds.every((id) => presetSet.has(id));
    if (isSubsetOfCurrent) continue;
    for (const id of other.repoIds) {
      protectedIds.add(id);
    }
  }

  const exclusiveIds = preset.repoIds.filter((id) => !protectedIds.has(id));
  const removeSet = new Set(exclusiveIds.length > 0 ? exclusiveIds : preset.repoIds);
  const nextRepoIds = currentRepoIds.filter((id) => !removeSet.has(id));
  return {
    nextRepoIds,
    addedCount: 0,
    removedCount: currentRepoIds.length - nextRepoIds.length,
  };
}

// ==============================
// 内部持久化工具
// ==============================

function readCollapsedPreference(fallback = false): boolean {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(COLLAPSE_STORAGE_KEY);
    if (raw === '1') return true;
    if (raw === '0') return false;
  } catch {
    // 隐私模式或存储受限时静默回退默认值。
  }
  return fallback;
}

function writeCollapsedPreference(collapsed: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(COLLAPSE_STORAGE_KEY, collapsed ? '1' : '0');
  } catch {
    // 忽略本地偏好写入失败。
  }
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 首页欢迎舞台「素笺双栏」快速工作区与项目选择卡（`design/0074`）。
 */
export const WelcomeProjectCard: React.FC<WelcomeProjectCardProps> = ({
  targetNodeId: propTargetNodeId,
  legacyDaemonMode = false,
  legacyWorkspaceRoot = '',
  onChooseLegacyWorkspace,
  disabled = false,
  defaultCollapsed,
  onOpenProjectSettings,
  className,
}) => {
  const { t } = useAppTranslation('projects');
  const { t: tCommon } = useAppTranslation('common');
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const connectionStatus = useConnectionStore((s) => s.connection.status);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);

  const effectiveTargetNodeId = (propTargetNodeId ?? '').trim() || activeNodeId || '';
  const targetDevice = effectiveTargetNodeId ? devicesById[effectiveTargetNodeId] : undefined;
  const targetConnected = targetDevice
    ? targetDevice.status === 'connected'
    : connectionStatus === 'connected';
  const targetConnecting = targetDevice
    ? targetDevice.status === 'connecting'
    : connectionStatus === 'connecting';
  const canOpenLocalDirForTarget = useCanOpenLocalFiles(effectiveTargetNodeId || undefined);

  const projectActiveNodeId = useProjectStore((s) => s.activeNodeId);
  const projectByNode = useProjectStore((s) => s.byNode);
  const topRegisteredRepos = useProjectStore((s) => s.registeredRepos);
  const topWorkspacePresets = useProjectStore((s) => s.workspacePresets);
  const topDraftRepoIds = useProjectStore((s) => s.draftRepoIds);
  const topDraftMountSpecs = useProjectStore((s) => s.draftMountSpecs);
  const topPresetsUnsupported = useProjectStore((s) => s.presetsUnsupported);
  const topLoadingRepos = useProjectStore((s) => s.loadingRepos);

  const targetBucket =
    effectiveTargetNodeId && effectiveTargetNodeId !== projectActiveNodeId
      ? projectByNode[effectiveTargetNodeId]
      : undefined;
  const registeredRepos = targetBucket?.registeredRepos ?? topRegisteredRepos;
  const workspacePresets = targetBucket?.workspacePresets ?? topWorkspacePresets;
  const draftRepoIds = targetBucket?.draftRepoIds ?? topDraftRepoIds;
  const draftMountSpecs = targetBucket?.draftMountSpecs ?? topDraftMountSpecs;
  const presetsUnsupported = targetBucket?.presetsUnsupported ?? topPresetsUnsupported;
  const loadingRepos = targetBucket?.loadingRepos ?? topLoadingRepos;

  const setDraftRepoIds = useProjectStore((s) => s.setDraftRepoIds);
  const toggleDraftRepoId = useProjectStore((s) => s.toggleDraftRepoId);
  const upsertDraftRepoMountSpec = useProjectStore((s) => s.upsertDraftRepoMountSpec);
  const removeDraftMountSpec = useProjectStore((s) => s.removeDraftMountSpec);
  const clearDraftMounts = useProjectStore((s) => s.clearDraftMounts);
  const loadRegisteredRepos = useProjectStore((s) => s.loadRegisteredRepos);
  const loadWorkspacePresets = useProjectStore((s) => s.loadWorkspacePresets);
  const registerRepo = useProjectStore((s) => s.registerRepo);
  const supportsTempCloneWorktree = useHasTempCloneWorktreeCapability(
    effectiveTargetNodeId || undefined,
  );
  const pushToast = useUiStore((s) => s.pushToast);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);

  const nodeKey = effectiveTargetNodeId || endpointAddress || 'default';
  const capabilities = getPlatformCapabilities();

  const [hoveredWsId, setHoveredWsId] = React.useState<string | null>(null);
  const [collapsed, setCollapsed] = React.useState<boolean>(() =>
    defaultCollapsed !== undefined ? defaultCollapsed : readCollapsedPreference(false),
  );
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [addingRepo, setAddingRepo] = React.useState(false);
  const [tempCloneOpen, setTempCloneOpen] = React.useState(false);
  const [openBranchRepoId, setOpenBranchRepoId] = React.useState<string | null>(null);
  const [worktreesByRepoId, setWorktreesByRepoId] = React.useState<
    Record<string, WorktreeInfo__Output[]>
  >({});
  const [loadingWtRepoId, setLoadingWtRepoId] = React.useState<string | null>(null);
  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const cardBodyRef = React.useRef<HTMLDivElement | null>(null);
  const collapsedPanelRef = React.useRef<HTMLDivElement | null>(null);
  const expandedPanelRef = React.useRef<HTMLDivElement | null>(null);
  const prevHeightRef = React.useRef<number | null>(null);
  const prevCollapsedRef = React.useRef(collapsed);
  const hasUserToggledCollapseRef = React.useRef(false);
  const heightAnimControlsRef = React.useRef<ReturnType<typeof animate> | null>(null);
  const heightAnimGenRef = React.useRef(0);

  // 连接就绪或切换目标设备时拉取对应设备的项目库与工作区预设，避免左栏空等浮层触发。
  React.useEffect(() => {
    if (legacyDaemonMode || !targetConnected) return;
    const explicitNode = effectiveTargetNodeId || undefined;
    void loadRegisteredRepos('', explicitNode);
    void loadWorkspacePresets(explicitNode);
  }, [
    effectiveTargetNodeId,
    legacyDaemonMode,
    loadRegisteredRepos,
    loadWorkspacePresets,
    nodeKey,
    targetConnected,
  ]);

  // 节点切换时清空局部悬停、筛选词与草稿临时克隆展开态。
  React.useEffect(() => {
    setHoveredWsId(null);
    setSearchOpen(false);
    setSearchQuery('');
    setTempCloneOpen(false);
    setOpenBranchRepoId(null);
  }, [nodeKey]);

  const effectiveDraftSpecs = React.useMemo(
    () => resolveEffectiveDraftMountSpecs(draftMountSpecs, draftRepoIds),
    [draftMountSpecs, draftRepoIds],
  );
  const draftMounts = React.useMemo(
    () => buildDraftProjectMounts(effectiveDraftSpecs, registeredRepos),
    [effectiveDraftSpecs, registeredRepos],
  );
  const draftTempCloneMounts = React.useMemo(
    () => draftMounts.filter((m) => m.mountKind === 'temp_clone'),
    [draftMounts],
  );
  const draftSpecByRepoId = React.useMemo(() => {
    const map = new Map<string, DraftMountSpec[]>();
    for (const spec of effectiveDraftSpecs) {
      if (spec.tempClone?.remoteUrl?.trim() || !spec.repoId) continue;
      const list = map.get(spec.repoId) ?? [];
      list.push(spec);
      map.set(spec.repoId, list);
    }
    return map;
  }, [effectiveDraftSpecs]);
  const totalSelectedCount = effectiveDraftSpecs.length;

  const isReadOnly = disabled || targetConnecting;

  const getScopedClient = React.useCallback(() => {
    const base = getVerdorClient();
    return effectiveTargetNodeId && typeof base.forNode === 'function'
      ? base.forNode(effectiveTargetNodeId)
      : base;
  }, [effectiveTargetNodeId]);

  const handleOpenRepoBranchMenu = React.useCallback(
    async (repo: RegisteredRepo__Output) => {
      if (isReadOnly || !supportsTempCloneWorktree) return;
      setOpenBranchRepoId(repo.repoId);
      if (!repo.originRootPath) return;
      setLoadingWtRepoId(repo.repoId);
      try {
        const list = await getScopedClient().listWorktrees(repo.originRootPath);
        setWorktreesByRepoId((prev) => ({ ...prev, [repo.repoId]: list }));
      } catch {
        setWorktreesByRepoId((prev) => ({ ...prev, [repo.repoId]: [] }));
      } finally {
        setLoadingWtRepoId((prev) => (prev === repo.repoId ? null : prev));
      }
    },
    [getScopedClient, isReadOnly, supportsTempCloneWorktree],
  );

  const draftTargetNodeId = effectiveTargetNodeId || undefined;

  const handleDraftSelectWorktree = React.useCallback(
    (
      repo: RegisteredRepo__Output,
      existingDraftId: string | undefined,
      opts: { targetWorktreePath?: string; createBranch?: string; resetToOrigin?: boolean },
      parallel = false,
    ) => {
      if (opts.resetToOrigin) {
        upsertDraftRepoMountSpec(
          { ...(existingDraftId && !parallel ? { draftId: existingDraftId } : {}), repoId: repo.repoId },
          { parallel },
          draftTargetNodeId,
        );
        return;
      }
      if (opts.createBranch?.trim()) {
        upsertDraftRepoMountSpec(
          {
            ...(existingDraftId && !parallel ? { draftId: existingDraftId } : {}),
            repoId: repo.repoId,
            createBranch: opts.createBranch.trim(),
          },
          { parallel },
          draftTargetNodeId,
        );
        return;
      }
      if (opts.targetWorktreePath?.trim()) {
        const targetPath = opts.targetWorktreePath.trim();
        const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
        const isMain = norm(targetPath) === norm(repo.originRootPath);
        if (isMain) {
          upsertDraftRepoMountSpec(
            { ...(existingDraftId && !parallel ? { draftId: existingDraftId } : {}), repoId: repo.repoId },
            { parallel },
            draftTargetNodeId,
          );
        } else {
          const matched = (worktreesByRepoId[repo.repoId] ?? []).find(
            (wt) => wt.path === targetPath,
          );
          upsertDraftRepoMountSpec(
            {
              ...(existingDraftId && !parallel ? { draftId: existingDraftId } : {}),
              repoId: repo.repoId,
              worktreePath: targetPath,
              ...(matched?.branch ? { worktreeBranch: matched.branch } : {}),
            },
            { parallel },
            draftTargetNodeId,
          );
        }
      }
    },
    [draftTargetNodeId, upsertDraftRepoMountSpec, worktreesByRepoId],
  );

  // 搜索态开启后自动聚焦输入。
  React.useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  const repoById = React.useMemo(
    () => new Map(registeredRepos.map((repo) => [repo.repoId, repo])),
    [registeredRepos],
  );

  const context = React.useMemo(
    () =>
      resolveWelcomeWorkspaceContext(
        draftRepoIds,
        workspacePresets,
        registeredRepos,
      ),
    [draftRepoIds, registeredRepos, workspacePresets],
  );

  const validPresets = React.useMemo(
    () =>
      workspacePresets.filter(
        (preset) =>
          preset.repoIds.length > 0 &&
          (context.missingCountByWorkspaceId[preset.workspaceId] ?? 0) === 0,
      ),
    [context.missingCountByWorkspaceId, workspacePresets],
  );

  const hoveredMemberSet = React.useMemo(() => {
    if (!hoveredWsId) return new Set<string>();
    const target = workspacePresets.find((preset) => preset.workspaceId === hoveredWsId);
    return new Set(target ? target.repoIds : []);
  }, [hoveredWsId, workspacePresets]);

  const filteredRepos = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return registeredRepos;
    return registeredRepos.filter((repo) =>
      `${repo.displayName} ${repo.originRootPath}`.toLowerCase().includes(q),
    );
  }, [registeredRepos, searchQuery]);

  const showWorkspaceRail = !presetsUnsupported && workspacePresets.length > 0;

  // 卸载时清理任何在途高度弹簧，避免离屏残留内联样式。
  React.useEffect(() => {
    return () => {
      heightAnimControlsRef.current?.stop();
      heightAnimControlsRef.current = null;
    };
  }, []);

  // 折叠 ↔ 展开物理高度丝绒弹簧过渡（spec/0020：零过冲、零硬切、支持连击打断，落稳即释放 height: auto）。
  useIsomorphicLayoutEffect(() => {
    if (prevCollapsedRef.current === collapsed) return;
    prevCollapsedRef.current = collapsed;

    const el = cardBodyRef.current;
    const panel = collapsed ? collapsedPanelRef.current : expandedPanelRef.current;
    const fromH = prevHeightRef.current;
    prevHeightRef.current = null;

    heightAnimGenRef.current += 1;
    const gen = heightAnimGenRef.current;
    heightAnimControlsRef.current?.stop();
    heightAnimControlsRef.current = null;

    if (!el || !panel || fromH === null || effectiveMotionMode === 'off') {
      if (el) {
        el.style.height = '';
        el.style.overflow = '';
      }
      return;
    }

    el.style.height = '';
    const toH = panel.offsetHeight || panel.getBoundingClientRect().height;
    if (!Number.isFinite(toH) || Math.abs(toH - fromH) < 0.5) {
      el.style.overflow = '';
      return;
    }

    el.style.height = `${fromH}px`;
    el.style.overflow = 'hidden';

    const heightTransition = resolveVelvetTransition(
      resolvedMotionMode,
      collapsed ? SPRING_VELVET_DISMISS : SPRING_VELVET_PANEL,
      { isWindowVisible },
    );

    heightAnimControlsRef.current = animate(fromH, toH, {
      ...heightTransition,
      ...(heightTransition.type === 'spring' ? { restDelta: 0.5, restSpeed: 2 } : {}),
      onUpdate: (latest) => {
        if (heightAnimGenRef.current !== gen) return;
        el.style.height = `${latest}px`;
      },
      onComplete: () => {
        if (heightAnimGenRef.current !== gen) return;
        el.style.height = '';
        el.style.overflow = '';
        heightAnimControlsRef.current = null;
      },
    });
  }, [collapsed, effectiveMotionMode, isWindowVisible, resolvedMotionMode]);

  const handleToggleCollapse = React.useCallback(() => {
    hasUserToggledCollapseRef.current = true;
    prevHeightRef.current = cardBodyRef.current?.getBoundingClientRect().height ?? null;
    setCollapsed((prev) => {
      const next = !prev;
      writeCollapsedPreference(next);
      if (next) {
        setSearchOpen(false);
        setSearchQuery('');
      }
      return next;
    });
  }, []);

  const handleOpenSearch = React.useCallback(() => {
    if (collapsed) {
      hasUserToggledCollapseRef.current = true;
      prevHeightRef.current = cardBodyRef.current?.getBoundingClientRect().height ?? null;
      setCollapsed(false);
      writeCollapsedPreference(false);
      setSearchOpen(true);
      return;
    }
    setSearchOpen((prev) => {
      const next = !prev;
      if (!next) setSearchQuery('');
      return next;
    });
  }, [collapsed]);

  const openProjectsHub = useOpenProjectsHub();

  const handleOpenSettings = React.useCallback(
    (highlightRowId?: string) => {
      if (highlightRowId === 'settings-row-projects-workspaces') {
        openProjectsHub({ view: 'workspace' });
        return;
      }
      if (onOpenProjectSettings) {
        onOpenProjectSettings();
        return;
      }
      openProjectsHub({ view: 'library' });
    },
    [onOpenProjectSettings, openProjectsHub],
  );

  const handleWorkspaceClick = React.useCallback(
    (preset: WorkspacePreset__Output) => {
      if (isReadOnly) return;
      const missingCount = context.missingCountByWorkspaceId[preset.workspaceId] ?? 0;
      if (missingCount > 0) {
        pushToast(t('welcome.wsMissingToast', { name: preset.name, count: missingCount }), 'warning');
        handleOpenSettings('settings-row-projects-workspaces');
        return;
      }
      if (preset.repoIds.length === 0) {
        pushToast(t('welcome.wsEmptyToast', { name: preset.name }));
        handleOpenSettings('settings-row-projects-workspaces');
        return;
      }
      const { nextRepoIds } = toggleWelcomeWorkspaceSelection(
        draftRepoIds,
        preset,
        validPresets,
      );
      setDraftRepoIds(nextRepoIds, draftTargetNodeId);
    },
    [context.missingCountByWorkspaceId, draftRepoIds, draftTargetNodeId, handleOpenSettings, isReadOnly, pushToast, setDraftRepoIds, t, validPresets],
  );

  const handleClearSelection = React.useCallback(() => {
    if (isReadOnly) return;
    clearDraftMounts(draftTargetNodeId);
  }, [clearDraftMounts, draftTargetNodeId, isReadOnly]);

  const handleAddProject = React.useCallback(async () => {
    if (isReadOnly || addingRepo) return;
    // 严格遵守多机本机文件门控：仅当目标草稿设备确为本机直连时才拉起本机 OS 目录选择器，远端设备转入手动/项目库流程。
    if (!capabilities.canSelectLocalDir || !canOpenLocalDirForTarget) {
      handleOpenSettings();
      return;
    }
    setAddingRepo(true);
    try {
      const picked = await getVerdorClient().selectDirectory();
      if (!picked) return;
      const explicitNode = effectiveTargetNodeId || undefined;
      const created = await registerRepo({ originRootPath: picked }, explicitNode);
      const latestProjectState = useProjectStore.getState();
      const targetDraftIds =
        explicitNode && explicitNode !== latestProjectState.activeNodeId
          ? (latestProjectState.byNode[explicitNode]?.draftRepoIds ?? [])
          : latestProjectState.draftRepoIds;
      if (created.repoId && !targetDraftIds.includes(created.repoId)) {
        toggleDraftRepoId(created.repoId, explicitNode);
      }
      pushToast(t('welcome.addedAndLinkedToast', { name: created.displayName }));
    } catch (err) {
      pushToast(presentError(err).message || t('welcome.addFailedToast'), 'warning');
    } finally {
      setAddingRepo(false);
    }
  }, [
    addingRepo,
    canOpenLocalDirForTarget,
    capabilities.canSelectLocalDir,
    effectiveTargetNodeId,
    handleOpenSettings,
    isReadOnly,
    pushToast,
    registerRepo,
    t,
    toggleDraftRepoId,
  ]);

  const addProjectBtn = (
    <button
      type="button"
      disabled={isReadOnly || addingRepo}
      data-slot="welcome-add-repo-btn"
      title={t('welcome.addRepoTitle')}
      onClick={() => void handleAddProject()}
      className="inline-flex h-[26px] shrink-0 items-center gap-1 rounded-md px-2 text-[12px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
    >
      <Plus className="size-3.5 shrink-0" strokeWidth={1.75} />
      <span className="whitespace-nowrap">
        {addingRepo ? t('welcome.opening') : t('library.addProject')}
      </span>
    </button>
  );

  const skillsNode = (
    <div className={cn(isReadOnly && 'pointer-events-none opacity-55')}>
      <SessionSkillsPopover
        mode="draft"
        targetNodeId={effectiveTargetNodeId || undefined}
        align="end"
        triggerLabel={t('welcome.skills')}
        triggerVariant="ghost"
      />
    </div>
  );

  // 1. 旧版单目录降级态
  if (legacyDaemonMode) {
    const folderName = legacyWorkspaceRoot ? extractProjectName(legacyWorkspaceRoot) : '';
    return (
      <section
        data-slot="welcome-project-card"
        data-mode="legacy"
        aria-label={t('welcome.legacyAria')}
        className={cn(
          'flex min-h-[42px] w-full items-center justify-between gap-3 rounded-xl border border-border/55 bg-muted/25 px-4 py-2 select-none',
          disabled && 'opacity-70',
          className,
        )}
      >
        <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
          <FolderOpen className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} />
          <span className="truncate text-foreground">
            {folderName ? t('welcome.legacySelected', { name: folderName }) : t('welcome.legacyUnselected')}
          </span>
          {onChooseLegacyWorkspace ? (
            <button
              type="button"
              disabled={disabled}
              onClick={onChooseLegacyWorkspace}
              className="shrink-0 rounded-md px-2 py-0.5 text-[12px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
            >
              {folderName ? t('welcome.legacyChange') : t('welcome.legacyChoose')}
            </button>
          ) : null}
        </div>
        {skillsNode}
      </section>
    );
  }

  // 2. 项目库为空（首次启动；若节点支持临时克隆则同步提供远端临时克隆入口与已加入草稿芯片）
  if (!loadingRepos && registeredRepos.length === 0) {
    return (
      <section
        data-slot="welcome-project-card"
        data-mode="empty-library"
        aria-label={t('welcome.emptyAria')}
        className={cn(
          'flex min-h-[44px] w-full flex-col gap-2 rounded-xl border border-border/55 bg-muted/25 px-4 py-2.5 select-none',
          isReadOnly && 'opacity-70',
          className,
        )}
      >
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground">
            <span className="truncate">{t('welcome.emptyHint')}</span>
            <button
              type="button"
              disabled={isReadOnly || addingRepo}
              data-slot="welcome-add-repo-btn"
              onClick={() => void handleAddProject()}
              className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent/80 disabled:pointer-events-none disabled:opacity-45"
            >
              <Plus className="size-3.5" strokeWidth={1.85} />
              <span>{t('library.addProject')}</span>
            </button>
            {supportsTempCloneWorktree ? (
              <button
                type="button"
                disabled={isReadOnly}
                data-slot="welcome-temp-clone-trigger"
                onClick={() => setTempCloneOpen((prev) => !prev)}
                className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/10 disabled:pointer-events-none disabled:opacity-45"
              >
                <Globe className="size-3.5" strokeWidth={1.75} />
                <span>{t('tempClone.entryButton')}</span>
              </button>
            ) : null}
          </div>
          {skillsNode}
        </div>

        {draftTempCloneMounts.length > 0 ? (
          <div data-slot="welcome-temp-clone-list" className="flex flex-wrap items-center gap-1.5">
            {draftTempCloneMounts.map((tcMount) => {
              const displayTarget = formatMountDisplayTarget(tcMount);
              return (
                <span
                  key={tcMount.mountId}
                  data-slot="welcome-temp-clone-chip"
                  title={`${displayTarget}\n${t('tempClone.draftPendingHint')}`}
                  className="inline-flex h-6 max-w-full items-center gap-1.5 rounded-md border border-emphasis/30 bg-emphasis/8 pl-2 pr-1 text-[11.5px] text-foreground"
                >
                  <Globe className="size-3 shrink-0 text-emphasis" strokeWidth={1.75} />
                  <span className="truncate font-medium">{tcMount.mountAlias}</span>
                  <span
                    data-slot="temp-clone-badge"
                    className="shrink-0 rounded-sm bg-emphasis/15 px-1 py-0.5 text-[9.5px] font-medium leading-none text-emphasis"
                  >
                    {t('tempClone.badge')}
                  </span>
                  {tcMount.cloneRef ? (
                    <span className="max-w-[72px] truncate font-mono text-[10.5px] text-muted-foreground">
                      {tcMount.cloneRef}
                    </span>
                  ) : null}
                  <button
                    type="button"
                    disabled={isReadOnly}
                    aria-label={t('common.remove')}
                    onClick={() => removeDraftMountSpec(tcMount.mountId, draftTargetNodeId)}
                    className="flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  >
                    <X className="size-3" strokeWidth={1.85} />
                  </button>
                </span>
              );
            })}
          </div>
        ) : null}

        {supportsTempCloneWorktree && tempCloneOpen ? (
          <TempCloneInlineForm
            mode="draft"
            targetNodeId={effectiveTargetNodeId || undefined}
            disabled={isReadOnly}
            onClose={() => setTempCloneOpen(false)}
          />
        ) : null}
      </section>
    );
  }

  // 3. 折叠单行书签条 ↔ 展开素笺双栏：共享持久化外壳，以丝绒高度弹簧 + 内容柔切 + 箭头 180° 翻转平顺过渡
  const extraCount = context.extraRepoIds.length;
  const hasIncludedWorkspace = context.includedWorkspaceIds.size > 0;
  const chevronTransition = resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_CARD, {
    isWindowVisible,
  });
  const panelEnterTransition =
    effectiveMotionMode === 'off'
      ? TRANSITION_INSTANT
      : effectiveMotionMode === 'reduced'
        ? TRANSITION_REDUCED_FADE
        : { duration: 0.22, ease: EASE_OUT_EXPO };
  const panelExitTransition =
    effectiveMotionMode === 'off'
      ? TRANSITION_INSTANT
      : effectiveMotionMode === 'reduced'
        ? TRANSITION_REDUCED_FADE
        : { duration: 0.14, ease: EASE_MICRO };

  return (
    <section
      data-slot="welcome-project-card"
      data-collapsed={collapsed ? 'true' : 'false'}
      aria-label={t('welcome.cardAria')}
      className={cn(
        '@container/welcome-card w-full overflow-hidden rounded-xl border border-border/55 bg-muted/25 select-none',
        isReadOnly && (collapsed ? 'opacity-70' : 'opacity-75'),
        className,
      )}
    >
      <div ref={cardBodyRef} data-slot="welcome-card-motion-body" className="relative w-full">
        <AnimatePresence mode="popLayout" initial={false}>
          {collapsed ? (
            <m.div
              key="collapsed"
              ref={collapsedPanelRef}
              initial={
                effectiveMotionMode === 'off'
                  ? false
                  : effectiveMotionMode === 'reduced'
                    ? { opacity: 0 }
                    : { opacity: 0, y: 5 }
              }
              animate={{ opacity: 1, y: 0, transition: panelEnterTransition }}
              exit={
                effectiveMotionMode === 'off'
                  ? { opacity: 0, transition: TRANSITION_INSTANT }
                  : effectiveMotionMode === 'reduced'
                    ? { opacity: 0, transition: TRANSITION_REDUCED_FADE }
                    : { opacity: 0, y: -4, transition: panelExitTransition }
              }
              className="flex min-h-[42px] w-full items-center justify-between gap-3 px-4 py-2"
            >
              <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-3 overflow-x-auto pr-4 [mask-image:linear-gradient(to_right,black_0,black_calc(100%-16px),transparent_100%)]">
                {showWorkspaceRail ? (
                  <>
                    <span
                      data-slot="welcome-collapsed-kicker"
                      className="inline-flex h-[26px] shrink-0 items-center text-[10.5px] leading-none tracking-[0.05em] text-muted-foreground/75"
                    >
                      {t('common.workspace')}
                    </span>
                    {workspacePresets.map((preset) => {
                      const isIncluded = context.includedWorkspaceIds.has(preset.workspaceId);
                      const matchedCount = context.matchedCountByWorkspaceId[preset.workspaceId] ?? 0;
                      const missingCount = context.missingCountByWorkspaceId[preset.workspaceId] ?? 0;
                      const isPartial = !isIncluded && missingCount === 0 && matchedCount > 0;
                      return (
                        <button
                          key={preset.workspaceId}
                          type="button"
                          disabled={isReadOnly}
                          data-slot="welcome-workspace-item"
                          data-workspace-id={preset.workspaceId}
                          data-state={isIncluded ? 'included' : isPartial ? 'partial' : 'idle'}
                          aria-pressed={isIncluded}
                          onClick={() => handleWorkspaceClick(preset)}
                          className={cn(
                            'relative inline-flex h-[26px] shrink-0 items-center whitespace-nowrap px-0.5 text-[12.5px] tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-50',
                            isIncluded
                              ? 'font-medium text-foreground'
                              : 'text-muted-foreground hover:text-foreground',
                          )}
                        >
                          <span
                            data-slot="welcome-collapsed-ws-label"
                            className="inline-flex items-baseline gap-1 leading-none"
                          >
                            <span>{preset.name}</span>
                            {missingCount > 0 ? (
                              <span
                                aria-hidden="true"
                                className="size-1.5 shrink-0 self-center rounded-full bg-amber"
                              />
                            ) : (
                              <span className="font-mono text-[10.5px] leading-none text-muted-foreground/75 tabular">
                                {isPartial ? `${matchedCount}/${preset.repoIds.length}` : preset.repoIds.length}
                              </span>
                            )}
                          </span>
                          {isIncluded ? (
                            <span
                              aria-hidden="true"
                              className="absolute inset-x-0 bottom-0 h-[1.5px] rounded-full bg-primary"
                            />
                          ) : null}
                        </button>
                      );
                    })}
                  </>
                ) : (
                  <span className="inline-flex h-[26px] items-center truncate text-[12px] leading-none text-muted-foreground">
                    {totalSelectedCount > 0
                      ? t('welcome.selectedProjectsCount', { count: totalSelectedCount })
                      : t('welcome.unlinkedHint')}
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {totalSelectedCount > 0 ? (
                  <>
                    <span className="inline-flex h-[26px] shrink-0 items-center whitespace-nowrap font-mono text-[11px] leading-none text-muted-foreground tabular">
                      {t('welcome.itemCount', { count: totalSelectedCount })}
                    </span>
                    <button
                      type="button"
                      disabled={isReadOnly}
                      data-slot="welcome-project-clear"
                      onClick={handleClearSelection}
                      className="inline-flex h-[26px] shrink-0 items-center whitespace-nowrap rounded-md px-1 text-[11.5px] leading-none text-muted-foreground/80 tx-fast cursor-pointer hover:text-foreground disabled:pointer-events-none"
                    >
                      {t('common.clear')}
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  disabled={isReadOnly}
                  onClick={handleOpenSearch}
                  aria-label={t('welcome.expandAndFilterAria')}
                  title={t('welcome.expandAndFilterAria')}
                  className="flex size-[26px] items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground disabled:pointer-events-none"
                >
                  <Search className="size-3.5" strokeWidth={1.8} />
                </button>
                {addProjectBtn}
                {skillsNode}
                <button
                  type="button"
                  data-slot="welcome-project-collapse-toggle"
                  aria-expanded="false"
                  aria-label={t('welcome.expandCardAria')}
                  title={t('welcome.expandCardAria')}
                  onClick={handleToggleCollapse}
                  className="flex size-[26px] items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground"
                >
                  <m.span
                    aria-hidden="true"
                    initial={
                      hasUserToggledCollapseRef.current && effectiveMotionMode === 'full'
                        ? { rotate: 0 }
                        : false
                    }
                    animate={{ rotate: 180 }}
                    transition={chevronTransition}
                    className="inline-flex items-center justify-center"
                  >
                    <ChevronUp className="size-3.5" strokeWidth={1.8} />
                  </m.span>
                </button>
              </div>
            </m.div>
          ) : (
            <m.div
              key="expanded"
              ref={expandedPanelRef}
              initial={
                effectiveMotionMode === 'off'
                  ? false
                  : effectiveMotionMode === 'reduced'
                    ? { opacity: 0 }
                    : { opacity: 0, y: -6 }
              }
              animate={{ opacity: 1, y: 0, transition: panelEnterTransition }}
              exit={
                effectiveMotionMode === 'off'
                  ? { opacity: 0, transition: TRANSITION_INSTANT }
                  : effectiveMotionMode === 'reduced'
                    ? { opacity: 0, transition: TRANSITION_REDUCED_FADE }
                    : { opacity: 0, y: -6, transition: panelExitTransition }
              }
              className="flex w-full flex-col items-stretch @[560px]/welcome-card:flex-row"
            >
              {showWorkspaceRail ? (
                <aside
                  aria-label={t('common.workspaces')}
                  data-slot="welcome-workspace-rail"
                  onMouseLeave={() => setHoveredWsId(null)}
                  className="flex min-w-0 shrink-0 flex-col gap-1.5 bg-muted/35 px-[7px] py-3 @[560px]/welcome-card:w-[168px] @[560px]/welcome-card:pr-2 @[560px]/welcome-card:pl-[7px]"
                >
                  <div className="flex h-[26px] items-center px-[9px] text-[10.5px] tracking-[0.05em] text-muted-foreground/75">
                    {t('common.workspace')}
                  </div>
                  <div
                    data-slot="welcome-workspace-list"
                    className="verdor-floating-scrollbar -mx-0.5 -my-0.5 flex flex-row flex-wrap gap-0.5 px-0.5 py-0.5 @[560px]/welcome-card:-mr-1.5 @[560px]/welcome-card:max-h-[124px] @[560px]/welcome-card:flex-col @[560px]/welcome-card:flex-nowrap @[560px]/welcome-card:overflow-x-hidden @[560px]/welcome-card:overflow-y-auto @[560px]/welcome-card:overscroll-contain @[560px]/welcome-card:pr-1.5"
                  >
                    {workspacePresets.map((preset) => {
                      const isIncluded = context.includedWorkspaceIds.has(preset.workspaceId);
                      const matchedCount = context.matchedCountByWorkspaceId[preset.workspaceId] ?? 0;
                      const missingCount = context.missingCountByWorkspaceId[preset.workspaceId] ?? 0;
                      const isPartial = !isIncluded && missingCount === 0 && matchedCount > 0;
                      const memberNames = preset.repoIds
                        .map((id) => repoById.get(id)?.displayName)
                        .filter(Boolean)
                        .join(' · ');
                      const membersSuffix = memberNames
                        ? t('welcome.wsTooltipMembersSuffix', { names: memberNames })
                        : '';
                      const tooltip =
                        missingCount > 0
                          ? t('welcome.wsTooltipMissing', { name: preset.name, count: missingCount })
                          : isIncluded
                            ? t('welcome.wsTooltipIncluded', {
                                name: preset.name,
                                total: preset.repoIds.length,
                                members: membersSuffix,
                              })
                            : isPartial
                              ? t('welcome.wsTooltipPartial', {
                                  name: preset.name,
                                  matched: matchedCount,
                                  total: preset.repoIds.length,
                                  members: membersSuffix,
                                  remaining: preset.repoIds.length - matchedCount,
                                })
                              : t('welcome.wsTooltipIdle', {
                                  name: preset.name,
                                  total: preset.repoIds.length,
                                  members: membersSuffix,
                                });

                      return (
                        <button
                          key={preset.workspaceId}
                          type="button"
                          disabled={isReadOnly}
                          data-slot="welcome-workspace-item"
                          data-workspace-id={preset.workspaceId}
                          data-state={isIncluded ? 'included' : isPartial ? 'partial' : 'idle'}
                          aria-pressed={isIncluded}
                          title={tooltip}
                          onMouseEnter={() => setHoveredWsId(preset.workspaceId)}
                          onClick={() => handleWorkspaceClick(preset)}
                          className={cn(
                            'group flex h-7 max-w-full min-w-0 shrink-0 items-center justify-between gap-1.5 rounded-md px-[9px] text-left text-[12.5px] tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-50 @[560px]/welcome-card:w-full',
                            isIncluded
                              ? 'bg-background/70 font-medium text-foreground dark:bg-accent/75'
                              : 'text-muted-foreground hover:bg-accent/55 hover:text-foreground',
                          )}
                        >
                          <span className="inline-flex min-w-0 items-center gap-[7px] overflow-hidden">
                            <span
                              aria-hidden="true"
                              className={cn(
                                'size-[5.5px] shrink-0 rounded-full border tx-fast',
                                missingCount > 0
                                  ? 'border-amber bg-amber'
                                  : isIncluded
                                    ? 'border-primary bg-primary'
                                    : isPartial
                                      ? 'border-emphasis/70 bg-transparent'
                                      : 'border-muted-foreground/35 bg-transparent group-hover:border-foreground/60',
                              )}
                            />
                            <span className="truncate">{preset.name}</span>
                          </span>
                          <span className="inline-flex shrink-0 items-baseline gap-0.5 tabular">
                            <span className="font-mono text-[10.5px] text-muted-foreground/75">
                              {isPartial ? `${matchedCount}/${preset.repoIds.length}` : preset.repoIds.length}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </aside>
              ) : null}

              <div
                data-slot="welcome-repo-pane"
                className={cn(
                  '@container/welcome-roster flex min-w-0 flex-1 flex-col gap-1.5 px-4 py-3',
                  showWorkspaceRail && '@[560px]/welcome-card:pl-[18px]',
                )}
              >
                <div className="flex min-h-[26px] items-center justify-between gap-2.5">
                  <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
                    <span className="shrink-0 text-[10.5px] tracking-[0.05em] text-muted-foreground/75">
                      {t('common.project')}
                    </span>
                    {totalSelectedCount > 0 ? (
                      <>
                        <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground tabular">
                          <span className="whitespace-nowrap">
                            {t('welcome.selectedPrefix')}<strong className="font-medium text-foreground">{totalSelectedCount}</strong>
                          </span>
                          {extraCount > 0 ? (
                            <span
                              data-slot="welcome-extra-count"
                              className="whitespace-nowrap font-mono text-[10.5px] text-lapis"
                            >
                              {t('welcome.extraCount', { count: extraCount })}
                            </span>
                          ) : null}
                        </span>
                        <button
                          type="button"
                          disabled={isReadOnly}
                          data-slot="welcome-project-clear"
                          onClick={handleClearSelection}
                          className="shrink-0 rounded-md px-1 py-0.5 text-[11.5px] text-muted-foreground/80 tx-fast cursor-pointer hover:text-foreground disabled:pointer-events-none"
                        >
                          {t('common.clear')}
                        </button>
                      </>
                    ) : (
                      <span className="truncate text-[11px] text-muted-foreground/80">
                        {t('welcome.pickOrAsk')}
                      </span>
                    )}
                  </div>

                  <div
                    data-slot="welcome-project-toolbar"
                    className="flex shrink-0 items-center gap-1"
                  >
                    <div
                      data-slot="welcome-project-search"
                      data-open={searchOpen ? 'true' : 'false'}
                      className={cn(
                        'flex h-[26px] shrink-0 items-center overflow-hidden rounded-md border',
                        effectiveMotionMode === 'off'
                          ? 'transition-none'
                          : 'transition-[width,background-color,border-color] duration-200 ease-[var(--ease-panel)]',
                        searchOpen
                          ? 'w-[144px] @[420px]/welcome-roster:w-[176px] border-border/75 bg-background/80 pr-1 focus-within:border-primary/65'
                          : 'w-[26px] border-transparent bg-transparent hover:bg-accent/70',
                      )}
                    >
                      <button
                        type="button"
                        disabled={isReadOnly}
                        data-slot="welcome-project-search-trigger"
                        onClick={handleOpenSearch}
                        aria-expanded={searchOpen}
                        aria-label={t('welcome.filterProjectsAria')}
                        title={t('welcome.filterProjectsAria')}
                        className="flex size-[24px] shrink-0 items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:text-foreground disabled:pointer-events-none"
                      >
                        <Search className="size-3.5" strokeWidth={1.8} />
                      </button>
                      <input
                        ref={searchInputRef}
                        type="text"
                        tabIndex={searchOpen ? 0 : -1}
                        aria-hidden={!searchOpen || undefined}
                        value={searchQuery}
                        onChange={(event) => setSearchQuery(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') {
                            event.stopPropagation();
                            if (searchQuery) {
                              setSearchQuery('');
                            } else {
                              setSearchOpen(false);
                            }
                          }
                        }}
                        placeholder={t('welcome.filterProjectsPlaceholder')}
                        aria-label={t('welcome.filterProjectsAria')}
                        className={cn(
                          'min-w-0 flex-1 bg-transparent text-[11.5px] text-foreground select-text outline-none placeholder:text-muted-foreground/70',
                          effectiveMotionMode === 'off'
                            ? 'transition-none'
                            : 'transition-opacity duration-150 ease-out',
                          searchOpen ? 'pr-1 opacity-100' : 'pointer-events-none opacity-0',
                        )}
                      />
                      {searchOpen ? (
                        <button
                          type="button"
                          data-slot="welcome-project-search-clear"
                          aria-label={
                            searchQuery ? t('welcome.clearFilterAria') : tCommon('actions.close')
                          }
                          title={
                            searchQuery ? t('welcome.clearFilterAria') : tCommon('actions.close')
                          }
                          onClick={() => {
                            if (searchQuery) {
                              setSearchQuery('');
                              searchInputRef.current?.focus();
                            } else {
                              setSearchOpen(false);
                            }
                          }}
                          className="flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground tx-fast hover:bg-accent/70 hover:text-foreground"
                        >
                          <X className="size-3" strokeWidth={1.9} />
                        </button>
                      ) : null}
                    </div>
                    {addProjectBtn}
                    {skillsNode}
                    <button
                      type="button"
                      data-slot="welcome-project-collapse-toggle"
                      aria-expanded="true"
                      aria-label={t('welcome.collapseCardAria')}
                      title={t('welcome.collapseCardAria')}
                      onClick={handleToggleCollapse}
                      className="flex size-[26px] items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground"
                    >
                      <m.span
                        aria-hidden="true"
                        initial={
                          hasUserToggledCollapseRef.current && effectiveMotionMode === 'full'
                            ? { rotate: 180 }
                            : false
                        }
                        animate={{ rotate: 0 }}
                        transition={chevronTransition}
                        className="inline-flex items-center justify-center"
                      >
                        <ChevronUp className="size-3.5" strokeWidth={1.8} />
                      </m.span>
                    </button>
                  </div>
                </div>

                {searchQuery.trim() && filteredRepos.length === 0 ? (
                  <div className="py-3 text-[12px] text-muted-foreground">
                    {t('welcome.noMatchingProjects', { query: searchQuery.trim() })}
                  </div>
                ) : (
                  <div
                    data-slot="welcome-repo-roster"
                    className="verdor-floating-scrollbar -my-0.5 -ml-2.5 -mr-1.5 grid max-h-[124px] grid-cols-1 gap-x-1 gap-y-0.5 overflow-x-hidden overflow-y-auto overscroll-contain py-0.5 pr-1.5 pl-1 @[280px]/welcome-roster:grid-cols-2 @[420px]/welcome-roster:grid-cols-3"
                  >
                    {filteredRepos.map((repo) => {
                      const selected = context.selectedSet.has(repo.repoId);
                      const isExtra = selected && hasIncludedWorkspace && !context.memberSet.has(repo.repoId);
                      const isPreview = hoveredMemberSet.has(repo.repoId);
                      const repoSpecs = draftSpecByRepoId.get(repo.repoId) ?? [];
                      const primarySpec = repoSpecs[0];
                      const customBranchLabel =
                        primarySpec?.createBranch ||
                        primarySpec?.worktreeBranch ||
                        (primarySpec?.worktreePath
                          ? formatShortDisplayPath(primarySpec.worktreePath)
                          : '');
                      const displayTargetPath = primarySpec?.worktreePath || repo.originRootPath;
                      const shortPath = formatShortDisplayPath(displayTargetPath);
                      const roleHint = selected
                        ? isExtra
                          ? t('welcome.roleHintExtra')
                          : t('welcome.roleHintMember')
                        : t('welcome.roleHintIdle');
                      const isGitRepo = repo.gitMeta?.isGitRepo !== false;
                      const showBranchMenu = supportsTempCloneWorktree && isGitRepo;
                      const isBranchOpen = openBranchRepoId === repo.repoId;
                      const virtualDraftMount: ProjectMount__Output | null = showBranchMenu
                        ? {
                            mountId: primarySpec?.draftId || `draft-pick:${repo.repoId}`,
                            repoId: repo.repoId,
                            mountAlias: repo.displayName || repo.originRootPath,
                            originRootPath: repo.originRootPath,
                            activeTargetPath: selected
                              ? primarySpec?.worktreePath || repo.originRootPath
                              : '',
                            activeWorktreeBranch:
                              customBranchLabel || repo.gitMeta?.currentBranch || '',
                            isWorktree: Boolean(
                              primarySpec?.worktreePath || primarySpec?.createBranch,
                            ),
                            status: 'active',
                            sortOrder: 0,
                            mountKind: 'repo_link',
                            remoteUrl: '',
                            cloneRef: '',
                            cloneDepth: 0,
                            parentMountId: '',
                            autoAttachNewWorktrees: false,
                          }
                        : null;

                      const repoButton = (
                        <button
                          key={showBranchMenu ? undefined : repo.repoId}
                          type="button"
                          disabled={isReadOnly}
                          data-slot="welcome-repo-item"
                          data-repo-id={repo.repoId}
                          data-kind={selected ? (isExtra ? 'extra' : 'member') : 'idle'}
                          aria-pressed={selected}
                          title={`${roleHint} · ${shortPath || displayTargetPath}`}
                          onClick={() => {
                            if (isReadOnly) return;
                            toggleDraftRepoId(repo.repoId, draftTargetNodeId);
                          }}
                          className={cn(
                            'group flex h-7 min-w-0 flex-1 items-center gap-[7.5px] rounded-md px-1.5 text-left text-[12.5px] tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-50',
                            !showBranchMenu && 'w-full',
                            isPreview && !selected
                              ? 'bg-lapis/10 text-lapis'
                              : isPreview && selected
                                ? 'bg-lapis/10 font-medium text-foreground'
                                : selected
                                  ? 'font-medium text-foreground hover:bg-accent/55'
                                  : 'text-muted-foreground/75 hover:bg-accent/55 hover:text-foreground',
                          )}
                        >
                          <span
                            aria-hidden="true"
                            className={cn(
                              'size-[5.5px] shrink-0 rounded-full border tx-fast',
                              isExtra
                                ? 'border-lapis bg-lapis'
                                : selected
                                  ? 'border-primary bg-primary'
                                  : isPreview
                                    ? 'border-lapis/80 bg-transparent'
                                    : 'border-muted-foreground/35 bg-transparent group-hover:border-foreground/65',
                            )}
                          />
                          <span className="min-w-0 flex-1 truncate">{repo.displayName}</span>
                          {customBranchLabel ? (
                            <span
                              data-slot="welcome-repo-branch-badge"
                              className="inline-flex max-w-[74px] shrink-0 items-center gap-0.5 truncate rounded-sm bg-emphasis/12 px-1 py-0.5 font-mono text-[9.5px] font-medium text-emphasis"
                            >
                              <GitBranch className="size-2.5 shrink-0" strokeWidth={1.8} />
                              <span className="truncate">{customBranchLabel}</span>
                            </span>
                          ) : null}
                        </button>
                      );

                      if (!showBranchMenu || !virtualDraftMount) {
                        return repoButton;
                      }

                      return (
                        <div
                          key={repo.repoId}
                          className="group/cell flex min-w-0 items-center gap-0.5"
                        >
                          {repoButton}
                          <Popover.Root
                            open={isBranchOpen}
                            onOpenChange={(nextOpen) => {
                              if (nextOpen) {
                                void handleOpenRepoBranchMenu(repo);
                              } else if (isBranchOpen) {
                                setOpenBranchRepoId(null);
                              }
                            }}
                          >
                            <Popover.Trigger
                              type="button"
                              disabled={isReadOnly}
                              data-slot="welcome-repo-branch-trigger"
                              data-repo-id={repo.repoId}
                              aria-label={t('popover.branchPopoverAria', { name: repo.displayName })}
                              title={t('popover.branchPillTitle')}
                              className={cn(
                                'flex size-6 shrink-0 items-center justify-center rounded-sm tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-45',
                                isBranchOpen || customBranchLabel
                                  ? 'bg-emphasis/12 text-emphasis'
                                  : 'text-muted-foreground/65 opacity-75 hover:bg-accent/70 hover:text-foreground group-hover/cell:opacity-100',
                              )}
                            >
                              <GitBranch className="size-3" strokeWidth={1.75} />
                            </Popover.Trigger>
                            <Popover.Portal>
                              <Popover.Positioner
                                side="bottom"
                                align="end"
                                sideOffset={6}
                                collisionPadding={12}
                                className="z-[var(--z-popover)]"
                              >
                                <Popover.Popup
                                  data-slot="project-branch-popover"
                                  aria-label={t('popover.branchPopoverAria', {
                                    name: repo.displayName,
                                  })}
                                  className="popover-glass w-[min(272px,calc(100vw-24px))] overflow-hidden rounded-xl border border-[var(--popover-border)] p-1.5 text-[12px] text-popover-foreground outline-none select-none"
                                >
                                  <ProjectBranchPopoverCard
                                    mount={virtualDraftMount}
                                    worktrees={worktreesByRepoId[repo.repoId] ?? []}
                                    loading={loadingWtRepoId === repo.repoId}
                                    busy={isReadOnly}
                                    allowCreateBranch
                                    mountedTargetPaths={repoSpecs
                                      .map((s) => s.worktreePath || repo.originRootPath)
                                      .filter(Boolean)}
                                    onSwitchWorktree={(_m, opts) =>
                                      handleDraftSelectWorktree(
                                        repo,
                                        primarySpec?.draftId,
                                        opts,
                                        false,
                                      )
                                    }
                                    onAttachWorktree={(_m, opts) =>
                                      handleDraftSelectWorktree(
                                        repo,
                                        primarySpec?.draftId,
                                        opts,
                                        true,
                                      )
                                    }
                                    onClose={() => setOpenBranchRepoId(null)}
                                  />
                                </Popover.Popup>
                              </Popover.Positioner>
                            </Popover.Portal>
                          </Popover.Root>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* 远端临时克隆草稿芯片与内联入口（仅支持 temp_clone_worktree_v1 能力位时展示） */}
                {supportsTempCloneWorktree ? (
                  <div className="mt-1 space-y-1.5">
                    {draftTempCloneMounts.length > 0 ? (
                      <div
                        data-slot="welcome-temp-clone-list"
                        className="flex flex-wrap items-center gap-1.5"
                      >
                        {draftTempCloneMounts.map((tcMount) => {
                          const displayTarget = formatMountDisplayTarget(tcMount);
                          return (
                            <span
                              key={tcMount.mountId}
                              data-slot="welcome-temp-clone-chip"
                              title={`${displayTarget}\n${t('tempClone.draftPendingHint')}`}
                              className="inline-flex h-6 max-w-full items-center gap-1.5 rounded-md border border-emphasis/30 bg-emphasis/8 pl-2 pr-1 text-[11.5px] text-foreground"
                            >
                              <Globe className="size-3 shrink-0 text-emphasis" strokeWidth={1.75} />
                              <span className="truncate font-medium">{tcMount.mountAlias}</span>
                              <span
                                data-slot="temp-clone-badge"
                                className="shrink-0 rounded-sm bg-emphasis/15 px-1 py-0.5 text-[9.5px] font-medium leading-none text-emphasis"
                              >
                                {t('tempClone.badge')}
                              </span>
                              {tcMount.cloneRef ? (
                                <span className="max-w-[72px] truncate font-mono text-[10.5px] text-muted-foreground">
                                  {tcMount.cloneRef}
                                </span>
                              ) : null}
                              <button
                                type="button"
                                disabled={isReadOnly}
                                aria-label={t('common.remove')}
                                onClick={() => removeDraftMountSpec(tcMount.mountId, draftTargetNodeId)}
                                className="flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                              >
                                <X className="size-3" strokeWidth={1.85} />
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    ) : null}

                    {tempCloneOpen ? (
                      <TempCloneInlineForm
                        mode="draft"
                        targetNodeId={effectiveTargetNodeId || undefined}
                        disabled={isReadOnly}
                        onClose={() => setTempCloneOpen(false)}
                      />
                    ) : (
                      <div className="flex items-center">
                        <button
                          type="button"
                          disabled={isReadOnly}
                          data-slot="welcome-temp-clone-trigger"
                          onClick={() => setTempCloneOpen(true)}
                          className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
                        >
                          <Globe className="size-3 shrink-0 text-emphasis" strokeWidth={1.75} />
                          <span>{t('tempClone.entryButton')}</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            </m.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
};
WelcomeProjectCard.displayName = 'WelcomeProjectCard';
