/**
 * `[Renderer]` 首页欢迎舞台「素笺双栏」快速工作区与项目选择卡组件。
 *
 * @remarks
 * 承接 `design/0074`（`rfc`）、`design/0051`（虚拟工作区预设）与 `design/0057`（无头悬浮卡片），
 * 严格遵循 `spec/0007`、`spec/0008`、`spec/0015` 与 `spec/0020`：
 * - 欢迎态顶栏收口后，本卡片居中位于问候语与输入舱之间，与输入舱保持同宽与 `16px` 左光学轴对齐；
 * - 左右分栏零内框结构：左窄栏靠极轻表面明度差承托虚拟工作区，右主区以 3 列纯排版花名册承托项目
 *   （空心微环 `○` → 竹青实点 `●` 基准成员 / 青金石实点 `●` 额外追加），全程同屏直选、零切页弹窗；
 * - 右栏顶行集成原地搜索、右上角无头 `SessionSkillsPopover`（`mode="draft"`）及单行书签条折叠键；
 * - 零后端协议变更，复用 `useProjectStore` 与 `useSessionStore` 既有状态切片。
 */

import * as React from 'react';
import { ChevronUp, FolderOpen, Plus, Search, X } from 'lucide-react';
import type { RegisteredRepo__Output, WorkspacePreset__Output } from '@shared/types/index';
import { SessionSkillsPopover } from '@/components/layout/SessionSkillsPopover';
import { extractProjectName } from '@/lib/format';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useUiStore } from '@/stores/ui.store';
import { formatShortDisplayPath } from './ProjectCommandPopoverBody';

// ==============================
// 常量与纯状态推导辅助函数
// ==============================

const COLLAPSE_STORAGE_KEY = 'verdor.welcome-project-card.collapsed';

/**
 * {@link WelcomeProjectCard} 组件属性。
 */
export interface WelcomeProjectCardProps {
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
  /** 可选打开「设置 → 项目与工作树」管理页回调。 */
  onOpenProjectSettings?: () => void;
  /** 可选追加至根容器的自定义类名。 */
  className?: string;
}

/**
 * 基于当前草稿选集推导出的欢迎卡工作区与额外项目语义上下文。
 */
export interface WelcomeWorkspaceContext {
  /** 当前已勾选项目 ID 集合。 */
  readonly selectedSet: ReadonlySet<string>;
  /** 匹配到的当前基准虚拟工作区（未完全包含任何工作区时为 `null`）。 */
  readonly anchorPreset: WorkspacePreset__Output | null;
  /** 基准工作区内的有效成员 ID 集合。 */
  readonly memberSet: ReadonlySet<string>;
  /** 归属在基准工作区之外的额外追加项目 ID 列表（保留原选择顺序）。 */
  readonly extraRepoIds: readonly string[];
  /** 每个工作区 ID 对应的已失效/已移出项目数量（用于左栏温和琥珀提示）。 */
  readonly missingCountByWorkspaceId: Readonly<Record<string, number>>;
}

/**
 * 推导当前已选项目集合与虚拟工作区的基准/额外包含关系。
 *
 * @remarks
 * - 若调用方显式指定了 `preferredAnchorId` 且其有效成员全部位于 `selectedSet` 中，则优先保留该基准；
 * - 否则优先命中成员集合完全一致的精确工作区，其次回退至首个被完整包含的工作区；
 * - 含失效成员的工作区不作为自动基准，以免误导「已全部包含」视觉提示。
 */
export function resolveWelcomeWorkspaceContext(
  draftRepoIds: readonly string[],
  presets: readonly WorkspacePreset__Output[],
  registeredRepos: readonly RegisteredRepo__Output[],
  preferredAnchorId?: string | null,
): WelcomeWorkspaceContext {
  const registeredSet = new Set(registeredRepos.map((repo) => repo.repoId));
  const selectedSet = new Set(draftRepoIds);
  const missingCountByWorkspaceId: Record<string, number> = {};

  const validPresets: WorkspacePreset__Output[] = [];
  for (const preset of presets) {
    const missing = preset.repoIds.filter((id) => !registeredSet.has(id)).length;
    missingCountByWorkspaceId[preset.workspaceId] = missing;
    if (preset.repoIds.length > 0 && missing === 0) {
      validPresets.push(preset);
    }
  }

  let anchorPreset: WorkspacePreset__Output | null = null;
  if (preferredAnchorId) {
    const candidate = validPresets.find((preset) => preset.workspaceId === preferredAnchorId);
    if (candidate && candidate.repoIds.every((id) => selectedSet.has(id))) {
      anchorPreset = candidate;
    }
  }
  if (!anchorPreset) {
    anchorPreset =
      validPresets.find(
        (preset) =>
          preset.repoIds.length === selectedSet.size &&
          preset.repoIds.every((id) => selectedSet.has(id)),
      ) ??
      validPresets.find((preset) => preset.repoIds.every((id) => selectedSet.has(id))) ??
      null;
  }

  const memberSet = new Set(anchorPreset ? anchorPreset.repoIds : []);
  const extraRepoIds = anchorPreset
    ? draftRepoIds.filter((id) => !memberSet.has(id))
    : [];

  return {
    selectedSet,
    anchorPreset,
    memberSet,
    extraRepoIds,
    missingCountByWorkspaceId,
  };
}

/**
 * 计算点击虚拟工作区后的下一步草稿选集与基准工作区 ID。
 *
 * @remarks
 * - **普通点击**：若当前选集恰好等于该工作区，则清空（`[]`）；否则切换为该工作区作为新基准；
 * - **叠加点击（`additive: true`，如按住 `Shift` / `⌘` / `Ctrl`）**：遵循 `design/0051` 并集语义，
 *   有未加入成员时按顺序追加缺失成员，全部已在选集中时移除该工作区成员。
 */
export function toggleWelcomeWorkspaceSelection(
  currentRepoIds: readonly string[],
  preset: WorkspacePreset__Output,
  options: { readonly additive: boolean },
): {
  readonly nextRepoIds: string[];
  readonly nextAnchorId: string | null;
  readonly addedCount: number;
  readonly cleared: boolean;
} {
  const selectedSet = new Set(currentRepoIds);
  const missing = preset.repoIds.filter((id) => !selectedSet.has(id));
  const isExact = missing.length === 0 && selectedSet.size === preset.repoIds.length;

  if (options.additive) {
    if (missing.length > 0) {
      return {
        nextRepoIds: [...currentRepoIds, ...missing],
        nextAnchorId: preset.workspaceId,
        addedCount: missing.length,
        cleared: false,
      };
    }
    const presetSet = new Set(preset.repoIds);
    return {
      nextRepoIds: currentRepoIds.filter((id) => !presetSet.has(id)),
      nextAnchorId: null,
      addedCount: 0,
      cleared: false,
    };
  }

  if (isExact) {
    return {
      nextRepoIds: [],
      nextAnchorId: null,
      addedCount: 0,
      cleared: true,
    };
  }

  return {
    nextRepoIds: [...preset.repoIds],
    nextAnchorId: preset.workspaceId,
    addedCount: missing.length,
    cleared: false,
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
  legacyDaemonMode = false,
  legacyWorkspaceRoot = '',
  onChooseLegacyWorkspace,
  disabled = false,
  defaultCollapsed,
  onOpenProjectSettings,
  className,
}) => {
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const connectionStatus = useConnectionStore((s) => s.connection.status);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);

  const registeredRepos = useProjectStore((s) => s.registeredRepos);
  const workspacePresets = useProjectStore((s) => s.workspacePresets);
  const draftRepoIds = useProjectStore((s) => s.draftRepoIds);
  const presetsUnsupported = useProjectStore((s) => s.presetsUnsupported);
  const loadingRepos = useProjectStore((s) => s.loadingRepos);
  const setDraftRepoIds = useProjectStore((s) => s.setDraftRepoIds);
  const toggleDraftRepoId = useProjectStore((s) => s.toggleDraftRepoId);
  const loadRegisteredRepos = useProjectStore((s) => s.loadRegisteredRepos);
  const loadWorkspacePresets = useProjectStore((s) => s.loadWorkspacePresets);
  const registerRepo = useProjectStore((s) => s.registerRepo);
  const pushToast = useUiStore((s) => s.pushToast);

  const nodeKey = activeNodeId || endpointAddress || 'default';
  const capabilities = getPlatformCapabilities();

  const [preferredAnchorId, setPreferredAnchorId] = React.useState<string | null>(null);
  const [hoveredWsId, setHoveredWsId] = React.useState<string | null>(null);
  const [collapsed, setCollapsed] = React.useState<boolean>(() =>
    defaultCollapsed !== undefined ? defaultCollapsed : readCollapsedPreference(false),
  );
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [addingRepo, setAddingRepo] = React.useState(false);
  const searchInputRef = React.useRef<HTMLInputElement | null>(null);

  // 连接就绪或切换节点时拉取完整项目库与工作区预设，避免左栏空等浮层触发。
  React.useEffect(() => {
    if (legacyDaemonMode || connectionStatus !== 'connected') return;
    void loadRegisteredRepos();
    void loadWorkspacePresets();
  }, [connectionStatus, legacyDaemonMode, loadRegisteredRepos, loadWorkspacePresets, nodeKey]);

  // 节点切换时清空局部基准与筛选词。
  React.useEffect(() => {
    setPreferredAnchorId(null);
    setHoveredWsId(null);
    setSearchOpen(false);
    setSearchQuery('');
  }, [nodeKey]);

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
        preferredAnchorId,
      ),
    [draftRepoIds, preferredAnchorId, registeredRepos, workspacePresets],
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
  const isReadOnly = disabled || connectionStatus === 'connecting';

  const handleToggleCollapse = React.useCallback(() => {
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

  const handleOpenSettings = React.useCallback(
    (highlightRowId?: string) => {
      if (highlightRowId) {
        useUiStore.getState().openSettingsModal('projects', highlightRowId);
        return;
      }
      if (onOpenProjectSettings) {
        onOpenProjectSettings();
        return;
      }
      useUiStore.getState().openSettingsModal('projects');
    },
    [onOpenProjectSettings],
  );

  const handleWorkspaceClick = React.useCallback(
    (preset: WorkspacePreset__Output, event: React.MouseEvent<HTMLButtonElement>) => {
      if (isReadOnly) return;
      const missingCount = context.missingCountByWorkspaceId[preset.workspaceId] ?? 0;
      if (missingCount > 0) {
        pushToast(`「${preset.name}」中有 ${missingCount} 个项目已移出，请前往修复`, 'warning');
        handleOpenSettings('settings-row-projects-workspaces');
        return;
      }
      if (preset.repoIds.length === 0) {
        pushToast(`「${preset.name}」尚未添加项目，可先前往配置`);
        handleOpenSettings('settings-row-projects-workspaces');
        return;
      }
      const additive = event.metaKey || event.ctrlKey || event.shiftKey;
      const { nextRepoIds, nextAnchorId, addedCount } = toggleWelcomeWorkspaceSelection(
        draftRepoIds,
        preset,
        { additive },
      );
      setDraftRepoIds(nextRepoIds);
      setPreferredAnchorId(nextAnchorId);
      if (additive && addedCount > 0) {
        pushToast(`已并入「${preset.name}」的 ${addedCount} 个项目`);
      }
    },
    [context.missingCountByWorkspaceId, draftRepoIds, handleOpenSettings, isReadOnly, pushToast, setDraftRepoIds],
  );

  const handleClearSelection = React.useCallback(() => {
    if (isReadOnly) return;
    setDraftRepoIds([]);
    setPreferredAnchorId(null);
  }, [isReadOnly, setDraftRepoIds]);

  const handleAddProject = React.useCallback(async () => {
    if (isReadOnly || addingRepo) return;
    if (!capabilities.canSelectLocalDir) {
      handleOpenSettings();
      return;
    }
    setAddingRepo(true);
    try {
      const picked = await getVerdorClient().selectDirectory();
      if (!picked) return;
      const created = await registerRepo({ originRootPath: picked });
      if (created.repoId && !useProjectStore.getState().draftRepoIds.includes(created.repoId)) {
        toggleDraftRepoId(created.repoId);
      }
      pushToast(`已添加并关联「${created.displayName}」`);
    } catch (err) {
      pushToast(presentError(err).message || '添加项目失败，请在项目库中手动登记', 'warning');
    } finally {
      setAddingRepo(false);
    }
  }, [addingRepo, capabilities.canSelectLocalDir, handleOpenSettings, isReadOnly, pushToast, registerRepo, toggleDraftRepoId]);

  const skillsNode = (
    <div className={cn(isReadOnly && 'pointer-events-none opacity-55')}>
      <SessionSkillsPopover
        mode="draft"
        align="end"
        triggerLabel="技能"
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
        aria-label="选择项目文件夹"
        className={cn(
          'flex min-h-[42px] w-full items-center justify-between gap-3 rounded-2xl border border-border/55 bg-muted/25 px-4 py-2 select-none',
          disabled && 'opacity-70',
          className,
        )}
      >
        <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
          <FolderOpen className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
          <span className="truncate text-foreground">
            {folderName ? `工作区：${folderName}` : '未选择项目文件夹'}
          </span>
          {onChooseLegacyWorkspace ? (
            <button
              type="button"
              disabled={disabled}
              onClick={onChooseLegacyWorkspace}
              className="shrink-0 rounded-md px-2 py-0.5 text-[12px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
            >
              {folderName ? '更换' : '选择'}
            </button>
          ) : null}
        </div>
        {skillsNode}
      </section>
    );
  }

  // 2. 项目库为空（首次启动）
  if (!loadingRepos && registeredRepos.length === 0) {
    return (
      <section
        data-slot="welcome-project-card"
        data-mode="empty-library"
        aria-label="添加本地项目"
        className={cn(
          'flex min-h-[44px] w-full flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/55 bg-muted/25 px-4 py-2.5 select-none',
          isReadOnly && 'opacity-70',
          className,
        )}
      >
        <div className="flex min-w-0 items-center gap-2.5 text-[12.5px] text-muted-foreground">
          <span className="truncate">添加本地项目文件夹，或直接在下方开始对话</span>
          <button
            type="button"
            disabled={isReadOnly || addingRepo}
            data-slot="welcome-add-repo-btn"
            onClick={() => void handleAddProject()}
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent/80 disabled:pointer-events-none disabled:opacity-45"
          >
            <Plus className="size-3.5" strokeWidth={1.85} />
            <span>添加项目</span>
          </button>
        </div>
        {skillsNode}
      </section>
    );
  }

  // 3. 折叠态：单行书签条（保留工作区直切、青金石 +N 角标、计数清空、搜索与技能）
  if (collapsed) {
    return (
      <section
        data-slot="welcome-project-card"
        data-collapsed="true"
        aria-label="工作区与项目快速选择"
        className={cn(
          'flex min-h-[42px] w-full items-center justify-between gap-3 rounded-2xl border border-border/55 bg-muted/25 px-4 py-2 select-none',
          isReadOnly && 'opacity-70',
          className,
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-3 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {showWorkspaceRail ? (
            <>
              <span className="shrink-0 text-[10.5px] tracking-[0.05em] text-muted-foreground/75">
                工作区
              </span>
              {workspacePresets.map((preset) => {
                const isAnchor = context.anchorPreset?.workspaceId === preset.workspaceId;
                const extraCount = isAnchor ? context.extraRepoIds.length : 0;
                const missingCount = context.missingCountByWorkspaceId[preset.workspaceId] ?? 0;
                return (
                  <button
                    key={preset.workspaceId}
                    type="button"
                    disabled={isReadOnly}
                    data-slot="welcome-workspace-item"
                    data-workspace-id={preset.workspaceId}
                    onClick={(event) => handleWorkspaceClick(preset, event)}
                    className={cn(
                      'relative inline-flex h-6 shrink-0 items-baseline gap-1 whitespace-nowrap px-0.5 text-[12.5px] tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-50',
                      isAnchor
                        ? 'font-medium text-foreground'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <span>{preset.name}</span>
                    {missingCount > 0 ? (
                      <span
                        aria-hidden="true"
                        className="mb-0.5 size-1.5 shrink-0 self-center rounded-full bg-amber"
                      />
                    ) : (
                      <span className="font-mono text-[10.5px] text-muted-foreground/75 tabular">
                        {preset.repoIds.length}
                      </span>
                    )}
                    {extraCount > 0 ? (
                      <span className="font-mono text-[10px] font-medium text-lapis tabular">
                        +{extraCount}
                      </span>
                    ) : null}
                    {isAnchor ? (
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
            <span className="truncate text-[12px] text-muted-foreground">
              {draftRepoIds.length > 0
                ? `已选 ${draftRepoIds.length} 个项目`
                : '未关联项目 · 可直接提问'}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {draftRepoIds.length > 0 ? (
            <>
              <span className="font-mono text-[11px] text-muted-foreground tabular">
                {draftRepoIds.length} 项
              </span>
              <button
                type="button"
                disabled={isReadOnly}
                data-slot="welcome-project-clear"
                onClick={handleClearSelection}
                className="rounded-md px-1 py-0.5 text-[11.5px] text-muted-foreground/80 tx-fast cursor-pointer hover:text-foreground disabled:pointer-events-none"
              >
                清空
              </button>
            </>
          ) : null}
          <button
            type="button"
            disabled={isReadOnly}
            onClick={handleOpenSearch}
            aria-label="展开并筛选项目"
            title="展开并筛选项目"
            className="flex size-[26px] items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground disabled:pointer-events-none"
          >
            <Search className="size-3.5" strokeWidth={1.8} />
          </button>
          {skillsNode}
          <button
            type="button"
            data-slot="welcome-project-collapse-toggle"
            aria-expanded="false"
            aria-label="展开工作区与项目双栏"
            title="展开工作区与项目双栏"
            onClick={handleToggleCollapse}
            className="flex size-[26px] items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground"
          >
            <ChevronUp
              className="size-3.5 rotate-180 transition-transform duration-150"
              strokeWidth={1.8}
            />
          </button>
        </div>
      </section>
    );
  }

  // 4. 定稿展开态：左右分栏「素笺双栏」（左窄栏工作区 + 右主区 3 列零内框空心环花名册）
  const extraCount = context.anchorPreset ? context.extraRepoIds.length : 0;

  return (
    <section
      data-slot="welcome-project-card"
      data-collapsed="false"
      aria-label="工作区与项目快速选择"
      className={cn(
        'flex w-full flex-col items-stretch rounded-2xl border border-border/55 bg-muted/25 select-none md:flex-row',
        isReadOnly && 'opacity-75',
        className,
      )}
    >
      {showWorkspaceRail ? (
        <aside
          aria-label="虚拟工作区"
          data-slot="welcome-workspace-rail"
          onMouseLeave={() => setHoveredWsId(null)}
          className="flex shrink-0 flex-row flex-wrap gap-0.5 rounded-t-2xl bg-muted/35 px-[7px] py-3 md:w-[168px] md:flex-col md:flex-nowrap md:rounded-l-2xl md:rounded-tr-none md:pr-2 md:pl-[7px]"
        >
          <div className="mb-1 flex h-[22px] w-full items-center px-[9px] text-[10.5px] tracking-[0.05em] text-muted-foreground/75 md:w-auto">
            工作区
          </div>
          {workspacePresets.map((preset) => {
            const isAnchor = context.anchorPreset?.workspaceId === preset.workspaceId;
            const isExact = isAnchor && context.extraRepoIds.length === 0;
            const rowExtraCount = isAnchor ? context.extraRepoIds.length : 0;
            const missingCount = context.missingCountByWorkspaceId[preset.workspaceId] ?? 0;
            const memberNames = preset.repoIds
              .map((id) => repoById.get(id)?.displayName)
              .filter(Boolean)
              .join(' · ');
            const tooltip =
              missingCount > 0
                ? `${preset.name}：有 ${missingCount} 个项目已移出，点击前往修复`
                : `${preset.name}（${preset.repoIds.length} 项）${memberNames ? `：${memberNames}` : ''}\n点击切换基准；按住 Shift 或 ⌘ 点击可叠加`;

            return (
              <button
                key={preset.workspaceId}
                type="button"
                disabled={isReadOnly}
                data-slot="welcome-workspace-item"
                data-workspace-id={preset.workspaceId}
                data-state={isExact ? 'exact' : isAnchor ? 'included' : 'idle'}
                aria-pressed={isAnchor}
                title={tooltip}
                onMouseEnter={() => setHoveredWsId(preset.workspaceId)}
                onClick={(event) => handleWorkspaceClick(preset, event)}
                className={cn(
                  'group flex h-7 items-center justify-between gap-1.5 rounded-md px-[9px] text-left text-[12.5px] tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-50 md:w-full',
                  isAnchor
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
                        : isAnchor
                          ? 'border-primary bg-primary'
                          : 'border-muted-foreground/35 bg-transparent group-hover:border-foreground/60',
                    )}
                  />
                  <span className="truncate">{preset.name}</span>
                </span>
                <span className="inline-flex shrink-0 items-baseline gap-0.5 tabular">
                  <span className="font-mono text-[10.5px] text-muted-foreground/75">
                    {preset.repoIds.length}
                  </span>
                  {rowExtraCount > 0 ? (
                    <span className="font-mono text-[10px] font-medium text-lapis">
                      +{rowExtraCount}
                    </span>
                  ) : null}
                </span>
              </button>
            );
          })}
        </aside>
      ) : null}

      <div
        className={cn(
          'flex min-w-0 flex-1 flex-col gap-1.5 px-4 py-3',
          showWorkspaceRail && 'md:pl-[18px]',
        )}
      >
        <div className="flex min-h-[22px] items-center justify-between gap-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {searchOpen ? (
              <div className="flex h-6 min-w-0 max-w-[240px] flex-1 items-center gap-1.5 rounded-md bg-muted/65 px-2 text-muted-foreground">
                <Search className="size-3 shrink-0" strokeWidth={1.8} />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      event.stopPropagation();
                      setSearchQuery('');
                      setSearchOpen(false);
                    }
                  }}
                  placeholder="筛选项目…"
                  aria-label="筛选项目"
                  className="min-w-0 flex-1 bg-transparent text-[11.5px] text-foreground outline-none placeholder:text-muted-foreground/70"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    aria-label="清空筛选"
                    onClick={() => setSearchQuery('')}
                    className="flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-3" strokeWidth={1.9} />
                  </button>
                ) : null}
              </div>
            ) : (
              <>
                <span className="shrink-0 text-[10.5px] tracking-[0.05em] text-muted-foreground/75">
                  项目
                </span>
                {draftRepoIds.length > 0 ? (
                  <>
                    <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground tabular">
                      <span>
                        已选 <strong className="font-medium text-foreground">{draftRepoIds.length}</strong>
                      </span>
                      {extraCount > 0 ? (
                        <span
                          data-slot="welcome-extra-count"
                          className="font-mono text-[10.5px] text-lapis"
                        >
                          含 {extraCount} 额外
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
                      清空
                    </button>
                  </>
                ) : (
                  <span className="truncate text-[11px] text-muted-foreground/80">
                    点选或直接提问
                  </span>
                )}
              </>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={isReadOnly}
              onClick={handleOpenSearch}
              aria-label="筛选项目"
              title="筛选项目"
              className={cn(
                'flex size-[26px] items-center justify-center rounded-md tx-fast cursor-pointer disabled:pointer-events-none',
                searchOpen
                  ? 'bg-accent text-foreground'
                  : 'text-muted-foreground hover:bg-accent/70 hover:text-foreground',
              )}
            >
              <Search className="size-3.5" strokeWidth={1.8} />
            </button>
            {skillsNode}
            <button
              type="button"
              data-slot="welcome-project-collapse-toggle"
              aria-expanded="true"
              aria-label="收起为单行书签条"
              title="收起为单行书签条"
              onClick={handleToggleCollapse}
              className="flex size-[26px] items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground"
            >
              <ChevronUp className="size-3.5 transition-transform duration-150" strokeWidth={1.8} />
            </button>
          </div>
        </div>

        {searchQuery.trim() && filteredRepos.length === 0 ? (
          <div className="py-3 text-[12px] text-muted-foreground">
            未找到匹配「{searchQuery.trim()}」的项目
          </div>
        ) : (
          <div
            data-slot="welcome-repo-roster"
            className="grid max-h-[118px] grid-cols-2 gap-x-3.5 gap-y-0.5 overflow-y-auto sm:grid-cols-3"
          >
            {filteredRepos.map((repo) => {
              const selected = context.selectedSet.has(repo.repoId);
              const isExtra = selected && Boolean(context.anchorPreset) && !context.memberSet.has(repo.repoId);
              const isPreview = hoveredMemberSet.has(repo.repoId);
              const shortPath = formatShortDisplayPath(repo.originRootPath);
              const roleHint = selected
                ? isExtra
                  ? '额外添加 · 点击移除'
                  : '工作区成员 · 点击移除'
                : '点击加入';

              return (
                <button
                  key={repo.repoId}
                  type="button"
                  disabled={isReadOnly}
                  data-slot="welcome-repo-item"
                  data-repo-id={repo.repoId}
                  data-kind={selected ? (isExtra ? 'extra' : 'member') : 'idle'}
                  aria-pressed={selected}
                  title={`${roleHint} · ${shortPath || repo.originRootPath}`}
                  onClick={() => {
                    if (isReadOnly) return;
                    toggleDraftRepoId(repo.repoId);
                  }}
                  className={cn(
                    'group -mx-1.5 flex h-7 min-w-0 items-center gap-[7.5px] rounded-md px-1.5 text-left text-[12.5px] tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-50',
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
                </button>
              );
            })}

            {!searchQuery.trim() ? (
              <button
                type="button"
                disabled={isReadOnly || addingRepo}
                data-slot="welcome-add-repo-btn"
                title="登记新的本地项目文件夹"
                onClick={() => void handleAddProject()}
                className="-mx-1.5 flex h-7 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-left text-[12px] text-muted-foreground/80 tx-fast cursor-pointer hover:bg-accent/55 hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
              >
                <Plus className="-ml-0.5 size-3.5 shrink-0" strokeWidth={1.8} />
                <span className="truncate">{addingRepo ? '正在打开…' : '添加项目'}</span>
              </button>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
};
WelcomeProjectCard.displayName = 'WelcomeProjectCard';
