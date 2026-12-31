/**
 * `[Renderer]` 右侧浮动卡片顶部标签栏、页签拖曳交互与 Sheet 分层副标题栏组件。
 *
 * @remarks
 * 对应设计与规范见 `design/0008`、`design/0063`、`design/0084`、`spec/0007` 与 `spec/0008`；
 * 统一承载桌面/移动双态顶栏、未保存文件关闭二次确认对话框挂载及跨分栏页签拖放。
 */

import * as React from 'react';
import { Dialog } from '@base-ui/react/dialog';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronsRight,
  CircleCheck,
  CircleDot,
  CircleSlash,
  Clock,
  ExternalLink,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Layers,
  PanelRightClose,
  Play,
  X,
  XCircle,
} from 'lucide-react';
import { FileTypeColorIcon } from '@/components/icons';
import {
  buildFileLabelDragDescriptor,
  isPointInsideRect,
  shouldSuppressLabelDragClick,
  startPendingLabelDrag,
  useActiveLabelDrag,
  useLabelDropZone,
} from '@/components/label-drag';
import {
  createInlineLabelPresentation,
  resolvePluginLeadingIconState,
} from '@/features/link-preview/resolveLabelPresentation';
import {
  WindowControls,
  shouldRenderCustomWindowControls,
} from '@/components/layout/WindowControls';
import { isMacPlatform } from '@/lib/keybindings';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { detectRuntime } from '@/platform/runtime';
import { useArtifactStore } from '@/stores/artifact.store';
import { useBrowserStore } from '@/stores/browser.store';
import { resolveNodeHomeDir, useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import {
  resolveSessionFocusWorkspaceRoot,
  sanitizeWorkspaceRpcRoot,
  useEffectiveMounts,
  useProjectStore,
} from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { selectMergedTasksForContext, useTerminalStore } from '@/stores/terminal.store';
import {
  computeHorizontalTabInsertIndex,
  getRightSideModuleMeta,
  isNoopHorizontalTabReorder,
  normalizePluginViewTabIdentity,
  resolvePluginViewTabEntityDragInfo,
  useUiStore,
  type PluginViewTabEntityKind,
  type RightPaneState,
  type RightSidePluginSlot,
  type RightSideTabId,
} from '@/stores/ui.store';
import {
  setUnsavedFileClosePromptHandler,
  useWorkspaceStore,
  workspaceCacheKey,
  type UnsavedFileClosePromptChoice,
} from '@/stores/workspace.store';
import { EXTERNAL_WORKSPACE_ROOT } from '@/stores/workspace/helpers';
import { RightModuleIcon, RightPluginIcon } from './RightModuleIcon';
import { RightModulePickerPopover } from './RightModulePickerPopover';
import { useRightTabDragContext } from './RightTabDragContext';
import { useTransientLocalBlur } from './files/filePreview';
import { splitSheetItemPath } from './rightSideHelpers';

// ==============================
// 导出组件 Props 接口（内部子组件）
// ==============================

/**
 * {@link RightSideCardHeader} 组件属性。
 *
 * @internal
 */
export interface RightSideCardHeaderProps {
  /** 所属右侧面板索引（`0` 为主面板，`1` 为上下分栏副面板）。 */
  paneIdx: 0 | 1;

  /** 当前面板运行时状态快照。 */
  pane: RightPaneState;

  /** 当前有效激活的标签页标识（内置模块、插件标签或 `null` 启动台）。 */
  effectiveActiveTab: RightSideTabId | null;

  /** 当前已注册且允许展示的插件槽位元信息数组。 */
  registeredPluginSlots: readonly RightSidePluginSlot[];

  /** 当前激活标签对应的插件槽位信息；若当前为内置模块或启动台则为 `null`。 */
  activePluginSlot: RightSidePluginSlot | null;

  /** 是否处于移动 Web 小屏模式（`< 768px`）。 */
  isMobileViewport: boolean;

  /** 是否处于移动全屏 Sheet 推进视图态（`isMobileViewport && pane.sheetOpen`）。 */
  isMobileFullscreenSheet: boolean;

  /** 是否处于宽屏基础宽度内嵌直显双栏态。 */
  inlineDetail?: boolean;

  /** 当前面板是否正处于应用内文件预览最大化（禅模式）全宽展示态（BUG 0178）。 */
  isFilePreviewMaximized?: boolean;

  /** 当前激活标签是否处于上下文不可激活态（为 `true` 时临时隐藏二级子标签栏、Sheet 展收钮与独立窗口拆出钮，`design/0102`）。 */
  activeTabInactive?: boolean;

  /**
   * Windows / Linux 无边框桌面端是否在本卡片右上角渲染窗口控制三键
   * （全高 RSide 展开时由占据窗口右上角的卡片承接）。
   */
  showWindowControls?: boolean;

  /** 绑定至 Sheet 分层标题区域 DOM 的 Ref，供 `RightSideCard` 原地驱动命令式局部模糊动效。 */
  headerTitleRef: React.RefObject<HTMLDivElement | null>;
}

// ==============================
// 导出组件实现（内部子组件）
// ==============================

/**
 * `[Renderer]` 右侧浮动卡片的顶部栏、可关闭模块标签栏与分层 Sheet 副标题栏。
 *
 * @internal
 *
 * @remarks
 * 根据运行视口与 Sheet 展开状态渲染两套标题结构：
 * - **移动全屏 Sheet 模式**：渲染含「返回列表」、文件名/目录双行标题及「关闭回对话」按钮的推进式顶栏；
 * - **标准桌面/移动列表模式**：渲染包含 `role="tablist"` 可横向滚动且支持桌面拖拽分栏/重排的标签栏（支持内置模块与插件扩展标签，有可见标签时末尾紧跟行内 {@link RightModulePickerPopover} 加号）、
 *   右侧固定工具组中的 {@link RightModulePickerPopover} 模块选择器、桌面端收起 Sheet 按钮与右上角关闭右侧面板按钮（`PanelRightClose`），或移动端关闭面板按钮；
 * - **桌面 Sheet 分层副标题栏**：当桌面端展开 Sheet 时追加展示文件基名与父级目录路径条，在切换条目时通过
 *   `headerTitleRef` 独立播放 `<= 2.5px` 命令式瞬态模糊过渡。
 *
 * @param props - 组件属性 {@link RightSideCardHeaderProps}
 * @returns 头部与可选 Sheet 分层副标题栏片段
 */
export const RightSideCardHeader: React.FC<RightSideCardHeaderProps> = ({
  paneIdx,
  pane,
  effectiveActiveTab,
  registeredPluginSlots,
  activePluginSlot,
  isMobileViewport,
  isMobileFullscreenSheet,
  inlineDetail = false,
  isFilePreviewMaximized = false,
  activeTabInactive = false,
  showWindowControls = false,
  headerTitleRef,
}) => {
  const { t } = useAppTranslation(['rightSide', 'common']);
  const rightSidePluginSlots = useUiStore((s) => s.rightSidePluginSlots);
  const isWindowFullscreen = useUiStore((s) => s.isWindowFullscreen);
  const setRightOpen = useUiStore((s) => s.setRightOpen);
  const openModuleInPane = useUiStore((s) => s.openModuleInPane);
  const closeTabInPane = useUiStore((s) => s.closeTabInPane);
  const openPluginInPane = useUiStore((s) => s.openPluginInPane);
  const closePluginTabInPane = useUiStore((s) => s.closePluginTabInPane);
  const pushToast = useUiStore((s) => s.pushToast);
  const activePluginInfo = usePluginStore((s) =>
    activePluginSlot
      ? s.plugins.find((p) => p.pluginId === activePluginSlot.pluginId) ?? null
      : null,
  );
  const popOutBlueprint = React.useMemo(() => {
    if (!activePluginInfo || !activePluginInfo.enabled || !activePluginInfo.trusted) {
      return null;
    }
    if (!activePluginInfo.abilitiesProvides.includes('ui.window@v1')) {
      return null;
    }
    return (
      activePluginInfo.windows?.find(
        (w) => w.preset === 'panel' && w.allowPopOutFromTab,
      ) ?? null
    );
  }, [activePluginInfo]);
  const handlePopOutPluginTab = React.useCallback(async () => {
    if (!activePluginSlot || !activePluginInfo || !popOutBlueprint) return;
    const res = await usePluginStore.getState().popOutPluginTab({
      pluginId: activePluginInfo.pluginId,
      pluginDisplayName: activePluginInfo.displayName || activePluginSlot.title,
      pluginIcon: popOutBlueprint.icon || activePluginSlot.icon,
      workspaceRoot: activePluginInfo.workspaceRoot || useWorkspaceStore.getState().workspaceRoot,
      sessionId: useSessionStore.getState().activeSessionId ?? '',
      windowKey: popOutBlueprint.windowKey,
      blueprint: popOutBlueprint,
      title: popOutBlueprint.title || activePluginSlot.title,
      uiMode: popOutBlueprint.uiMode,
      viewId: (pane.selectedItemPath && pane.selectedItemPath !== 'main'
        ? pane.selectedItemPath
        : popOutBlueprint.viewId) || 'main',
      entry: popOutBlueprint.entry,
      grantedPermissions: activePluginInfo.grantedPermissions,
    });
    if (res.ok) {
      closePluginTabInPane(paneIdx, activePluginSlot.tabId);
    } else {
      pushToast(t('shell.popOutToWindowFailed'), 'warning');
    }
  }, [
    activePluginInfo,
    activePluginSlot,
    closePluginTabInPane,
    pane.selectedItemPath,
    paneIdx,
    popOutBlueprint,
    pushToast,
    t,
  ]);
  const activateFileTabGuarded = useUiStore((s) => s.activateFileTabGuarded);
  const pinFileTabInPane = useUiStore((s) => s.pinFileTabInPane);
  const closeFileTabGuarded = useUiStore((s) => s.closeFileTabGuarded);
  const activatePluginViewTabInPane = useUiStore((s) => s.activatePluginViewTabInPane);
  const closePluginViewTabInPane = useUiStore((s) => s.closePluginViewTabInPane);
  const reorderPluginViewTabInPane = useUiStore((s) => s.reorderPluginViewTabInPane);
  const collapsePaneSheet = useUiStore((s) => s.collapsePaneSheet);
  const { activeDrag, dropTarget, startTabPointerDown } = useRightTabDragContext();
  const fileDrafts = useWorkspaceStore((s) => s.fileDrafts);
  const [unsavedClosePrompt, setUnsavedClosePrompt] = React.useState<{
    readonly root: string;
    readonly path: string;
    readonly resolve: (choice: UnsavedFileClosePromptChoice) => void;
  } | null>(null);
  const unsavedPromptRef = React.useRef(unsavedClosePrompt);
  unsavedPromptRef.current = unsavedClosePrompt;

  React.useEffect(() => {
    if (paneIdx !== 0) return;
    const handler = (root: string, path: string): Promise<UnsavedFileClosePromptChoice> => {
      if (unsavedPromptRef.current) {
        unsavedPromptRef.current.resolve('cancel');
      }
      return new Promise<UnsavedFileClosePromptChoice>((resolve) => {
        setUnsavedClosePrompt({ root, path, resolve });
      });
    };
    setUnsavedFileClosePromptHandler(handler);
    return () => {
      if (unsavedPromptRef.current) {
        unsavedPromptRef.current.resolve('cancel');
      }
      setUnsavedFileClosePromptHandler(null);
    };
  }, [paneIdx]);

  const resolveUnsavedClosePrompt = React.useCallback((choice: UnsavedFileClosePromptChoice) => {
    const cur = unsavedPromptRef.current;
    if (!cur) return;
    setUnsavedClosePrompt(null);
    cur.resolve(choice);
  }, []);

  const session = useSessionStore((s) => s.view.session);
  const projectsById = useProjectStore((s) => s.projectsById);
  const activeMountIdBySession = useProjectStore((s) => s.activeMountIdBySession);
  const { mounts: effectiveMounts, activeMount } = useEffectiveMounts();
  const sessionNodeId = useSessionStore((s) => s.activeSessionKey?.nodeId ?? null);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId ?? s.activeNodeId);
  const headerNodeId = sessionNodeId ?? focusedNodeId;
  const nodeHomeDir = useConnectionStore((s) => resolveNodeHomeDir(s, headerNodeId));
  const activeSessionIdForHeader = useSessionStore((s) => s.activeSessionId);
  const activeFilesRoot = React.useMemo(() => {
    const resolvedProjectRoot = session
      ? resolveSessionFocusWorkspaceRoot(session, projectsById, activeMountIdBySession)
      : sanitizeWorkspaceRpcRoot(
          activeMount?.activeTargetPath || activeMount?.originRootPath || '',
        );
    if (resolvedProjectRoot) return resolvedProjectRoot;
    if ((!activeSessionIdForHeader || session !== null) && effectiveMounts.length === 0) {
      return nodeHomeDir;
    }
    return '';
  }, [
    activeMount,
    activeMountIdBySession,
    activeSessionIdForHeader,
    effectiveMounts.length,
    nodeHomeDir,
    projectsById,
    session,
  ]);

  const sessionMountRootSet = React.useMemo(() => {
    const roots = new Set<string>();
    for (const mount of effectiveMounts) {
      const r = (mount.activeTargetPath || mount.originRootPath || '').trim();
      if (r) roots.add(r);
    }
    if (activeFilesRoot) roots.add(activeFilesRoot);
    return roots;
  }, [activeFilesRoot, effectiveMounts]);

  const visibleFileTabs = React.useMemo(() => {
    if (activePluginSlot || effectiveActiveTab !== 'files') return [];
    return pane.openFileTabs.filter(
      (tab) =>
        tab.isExternal ||
        tab.root === EXTERNAL_WORKSPACE_ROOT ||
        sessionMountRootSet.size === 0 ||
        sessionMountRootSet.has(tab.root),
    );
  }, [activePluginSlot, effectiveActiveTab, pane.openFileTabs, sessionMountRootSet]);

  const duplicateFileBasenames = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const tab of visibleFileTabs) {
      const { fileName } = splitSheetItemPath(tab.path);
      counts.set(fileName, (counts.get(fileName) ?? 0) + 1);
    }
    return counts;
  }, [visibleFileTabs]);

  const paneKey = paneIdx === 0 ? 'pane-0' : 'pane-1';
  const browserActiveTab = useBrowserStore((s) => {
    const rec = s.byPane[paneKey];
    if (!rec.activeTabId) return null;
    return rec.tabs.find((t) => t.id === rec.activeTabId) ?? null;
  });
  const isBrowserTabActive = !activePluginSlot && pane.activeTab === 'browser';
  const isTerminalTabActive = !activePluginSlot && pane.activeTab === 'terminal';
  const isArtifactsTabActive = !activePluginSlot && effectiveActiveTab === 'artifacts';
  const activeArtifactTitle = useArtifactStore((s) => {
    if (!isArtifactsTabActive || !pane.selectedItemPath) return '';
    return s.artifactsById[pane.selectedItemPath]?.title ?? '';
  });
  const terminalTasks = useTerminalStore((s) => s.tasks);
  const terminalSessionTasks = useTerminalStore((s) => s.sessionTasksBySessionId);
  const terminalActiveTaskId = useTerminalStore((s) => s.activeTaskId);
  const activeSessionIdForTerminal = useSessionStore((s) => s.activeSessionId);
  const storeWorkspaceRootForTerminal = useWorkspaceStore((s) => s.workspaceRoot);
  const activeFilesRootForTerminal = activeFilesRoot || storeWorkspaceRootForTerminal;
  const activeTerminalTask = React.useMemo(() => {
    if (!isTerminalTabActive) return null;
    const merged = selectMergedTasksForContext(
      { tasks: terminalTasks, sessionTasksBySessionId: terminalSessionTasks },
      activeSessionIdForTerminal,
      activeFilesRootForTerminal,
    );
    const targetId = pane.selectedItemPath || terminalActiveTaskId;
    if (!targetId) return null;
    return merged.find((t) => t.taskId === targetId) ?? null;
  }, [
    activeFilesRootForTerminal,
    activeSessionIdForTerminal,
    isTerminalTabActive,
    pane.selectedItemPath,
    terminalActiveTaskId,
    terminalSessionTasks,
    terminalTasks,
  ]);
  const activeFileTab = !activePluginSlot && effectiveActiveTab === 'files' && pane.selectedItemPath
    ? visibleFileTabs.find(
        (tab) =>
          tab.path === pane.selectedItemPath &&
          (!pane.selectedItemRoot || tab.root === pane.selectedItemRoot),
      ) ?? visibleFileTabs.find((tab) => tab.path === pane.selectedItemPath) ?? null
    : null;
  const isHistorySplitActive =
    !activePluginSlot &&
    effectiveActiveTab === 'git' &&
    pane.selectedItemPath === 'commit:history';
  const isCommitSelected =
    !activePluginSlot &&
    effectiveActiveTab === 'git' &&
    !isHistorySplitActive &&
    Boolean(pane.selectedItemPath?.startsWith('commit:'));
  const commitShortHash = isCommitSelected
    ? pane.selectedItemPath!.slice('commit:'.length).trim()
    : '';
  const splitItem = splitSheetItemPath(pane.selectedItemPath);
  const sheetTitleFallback = activePluginSlot
    ? activePluginSlot.title
    : pane.activeTab
      ? t(`modules.${pane.activeTab}`, { defaultValue: getRightSideModuleMeta(pane.activeTab).label })
      : t('shell.detailFallback');
  const sheetFileName = isBrowserTabActive
    ? browserActiveTab?.navState?.title || browserActiveTab?.title || browserActiveTab?.url || t('browser.newTab')
    : isTerminalTabActive
      ? activeTerminalTask?.title || activeTerminalTask?.command || t('modules.terminal')
      : isArtifactsTabActive
        ? activeArtifactTitle || sheetTitleFallback
        : isCommitSelected
          ? commitShortHash
            ? t('shell.commitTitle', { hash: commitShortHash })
            : t('shell.commitDetailFallback')
          : splitItem.fileName;
  const sheetDirPath = isBrowserTabActive
    ? browserActiveTab?.url && browserActiveTab.url !== sheetFileName
      ? browserActiveTab.url
      : ''
    : isTerminalTabActive
      ? activeTerminalTask?.command && activeTerminalTask.command !== sheetFileName
        ? activeTerminalTask.command
        : ''
      : isArtifactsTabActive || isCommitSelected
        ? ''
        : activeFileTab?.isExternal
          ? splitItem.dirPath
            ? t('shell.externalReadOnlyWithDir', { dir: splitItem.dirPath })
            : t('shell.externalReadOnly')
          : splitItem.dirPath;
  const isOverlaySheet = pane.sheetOpen && !inlineDetail;
  const allowPluginDetail = Boolean(
    activePluginSlot &&
      activePluginSlot.sheet.enabled &&
      activePluginSlot.sheet.policy !== 'locked-compact',
  );
  const showDesktopFilesTabsBar =
    !activeTabInactive &&
    !isMobileViewport &&
    (isOverlaySheet || inlineDetail) &&
    !activePluginSlot &&
    effectiveActiveTab === 'files' &&
    visibleFileTabs.length > 0;
  const visiblePluginViewTabs = React.useMemo(() => {
    if (!activePluginSlot || !allowPluginDetail) return [];
    return (pane.openPluginViewTabs ?? []).filter(
      (tab) => tab.pluginId === activePluginSlot.pluginId,
    );
  }, [activePluginSlot, allowPluginDetail, pane.openPluginViewTabs]);
  const activePluginEntityKey = React.useMemo(() => {
    if (!activePluginSlot || !allowPluginDetail) return null;
    if (!isOverlaySheet && !inlineDetail) return null;
    if (!pane.selectedItemPath) return null;
    return normalizePluginViewTabIdentity(pane.selectedItemPath)?.entityKey ?? null;
  }, [activePluginSlot, allowPluginDetail, inlineDetail, isOverlaySheet, pane.selectedItemPath]);
  const duplicatePluginRefCounts = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const tab of visiblePluginViewTabs) {
      const norm = normalizePluginViewTabIdentity(tab.viewId);
      if (norm?.refLabel) {
        counts.set(norm.refLabel, (counts.get(norm.refLabel) ?? 0) + 1);
      }
    }
    return counts;
  }, [visiblePluginViewTabs]);
  const showDesktopPluginViewTabsBar =
    !activeTabInactive &&
    !isMobileViewport &&
    Boolean(activePluginSlot && allowPluginDetail && visiblePluginViewTabs.length > 0);
  const pluginTabsBarRef = React.useRef<HTMLDivElement | null>(null);
  const pluginViewTabDropZoneId = `plugin-view-tab-list-pane-${paneIdx}`;
  const resolvePluginTabInsertIndex = React.useCallback(
    (clientX: number): number => {
      const barEl = pluginTabsBarRef.current;
      if (!barEl) return visiblePluginViewTabs.length;
      const tabEls = barEl.querySelectorAll<HTMLElement>('[data-slot="plugin-open-tab"]');
      const rects = Array.from(tabEls).map((el) => {
        const box = el.getBoundingClientRect();
        return { left: box.left, width: box.width };
      });
      return computeHorizontalTabInsertIndex(clientX, rects);
    },
    [visiblePluginViewTabs.length],
  );
  useLabelDropZone({
    id: pluginViewTabDropZoneId,
    kind: 'plugin-view-tab-list',
    priority: 30,
    elementRef: pluginTabsBarRef,
    disabled: !showDesktopPluginViewTabsBar || !activePluginSlot,
    accepts: (payload) =>
      Boolean(
        activePluginSlot &&
          payload.pluginViewTab &&
          payload.pluginViewTab.paneIdx === paneIdx &&
          payload.pluginViewTab.pluginId === activePluginSlot.pluginId,
      ),
    onDrop: (payload, point) => {
      if (
        !activePluginSlot ||
        !payload.pluginViewTab ||
        payload.pluginViewTab.paneIdx !== paneIdx ||
        payload.pluginViewTab.pluginId !== activePluginSlot.pluginId
      ) {
        return false;
      }
      const insertIndex = resolvePluginTabInsertIndex(point.x);
      reorderPluginViewTabInPane(
        paneIdx,
        activePluginSlot.pluginId,
        payload.pluginViewTab.entityKey,
        insertIndex,
      );
      return true;
    },
  });
  React.useEffect(() => {
    if (!showDesktopPluginViewTabsBar || !activePluginEntityKey) return;
    const container = pluginTabsBarRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>(
      '[data-slot="plugin-open-tab"][data-active="true"]',
    );
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [activePluginEntityKey, showDesktopPluginViewTabsBar]);
  const showDesktopDetailTitleBar =
    !activeTabInactive &&
    !isMobileViewport &&
    !showDesktopFilesTabsBar &&
    !showDesktopPluginViewTabsBar &&
    !isHistorySplitActive &&
    !activePluginSlot &&
    effectiveActiveTab !== 'artifacts' &&
    effectiveActiveTab !== 'terminal' &&
    effectiveActiveTab !== 'browser' &&
    (isOverlaySheet ||
      (inlineDetail && effectiveActiveTab === 'git' && Boolean(pane.selectedItemPath)));
  const activeLabelDrag = useActiveLabelDrag();
  const activePluginViewTabDrag =
    activeLabelDrag?.phase === 'dragging' &&
    activePluginSlot &&
    activeLabelDrag.source.chipPayload.pluginViewTab?.paneIdx === paneIdx &&
    activeLabelDrag.source.chipPayload.pluginViewTab?.pluginId === activePluginSlot.pluginId
      ? activeLabelDrag.source.chipPayload.pluginViewTab
      : null;
  const pluginTabDropInsertIndex = React.useMemo<number | null>(() => {
    if (
      !activePluginViewTabDrag ||
      !activeLabelDrag ||
      activeLabelDrag.phase !== 'dragging' ||
      activeLabelDrag.hoveredZoneId !== pluginViewTabDropZoneId
    ) {
      return null;
    }
    const insertIndex = resolvePluginTabInsertIndex(activeLabelDrag.pointer.x);
    const fromIndex = visiblePluginViewTabs.findIndex(
      (tab) => tab.entityKey === activePluginViewTabDrag.entityKey,
    );
    if (isNoopHorizontalTabReorder(fromIndex, insertIndex)) {
      return null;
    }
    return insertIndex;
  }, [
    activeLabelDrag,
    activePluginViewTabDrag,
    pluginViewTabDropZoneId,
    resolvePluginTabInsertIndex,
    visiblePluginViewTabs,
  ]);
  const boardTabRef = React.useRef<HTMLDivElement | null>(null);
  const [isBoardTabPluginDragHover, setIsBoardTabPluginDragHover] = React.useState(false);

  // 当拖拽携带 pluginEntity 的标签悬停在顶栏「看板」页签上达 320ms 时自动切入看板以便一步落槽（design/0078 §8.2）。
  React.useEffect(() => {
    const isPluginDrag = Boolean(
      !isMobileViewport &&
        effectiveActiveTab !== 'board' &&
        activeLabelDrag?.phase === 'dragging' &&
        activeLabelDrag.source.chipPayload.pluginEntity,
    );
    if (!isPluginDrag || !activeLabelDrag) {
      setIsBoardTabPluginDragHover((prev) => (prev ? false : prev));
      return;
    }
    const el = boardTabRef.current;
    const rect = el?.getBoundingClientRect();
    const inside = Boolean(
      rect &&
        rect.width > 0 &&
        rect.height > 0 &&
        isPointInsideRect(activeLabelDrag.pointer, rect, 4),
    );
    setIsBoardTabPluginDragHover((prev) => (prev === inside ? prev : inside));
  }, [activeLabelDrag, effectiveActiveTab, isMobileViewport]);

  React.useEffect(() => {
    if (!isBoardTabPluginDragHover || effectiveActiveTab === 'board') return;
    const timer = window.setTimeout(() => {
      setIsBoardTabPluginDragHover(false);
      React.startTransition(() => {
        openModuleInPane(paneIdx, 'board');
      });
    }, 320);
    return () => window.clearTimeout(timer);
  }, [effectiveActiveTab, isBoardTabPluginDragHover, openModuleInPane, paneIdx]);
  const hasCustomWindowControls = showWindowControls && shouldRenderCustomWindowControls();
  const isElectronRuntime = detectRuntime() === 'electron';
  const hasMaximizedMacTrafficLights =
    isFilePreviewMaximized &&
    !isMobileViewport &&
    isElectronRuntime &&
    isMacPlatform() &&
    !isWindowFullscreen;
  const enableHeaderDrag =
    hasCustomWindowControls || (isFilePreviewMaximized && !isMobileViewport && isElectronRuntime);
  const hasVisibleTabs =
    pane.openTabs.length > 0 ||
    pane.openPluginTabs.some((pluginTabId) => Boolean(rightSidePluginSlots[pluginTabId]?.register));

  return (
    <>
      {isMobileFullscreenSheet ? (
        <header
          data-pane-header={paneIdx}
          data-mobile-sheet-header={paneIdx}
          className="relative flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-2.5"
        >
          <button
            type="button"
            data-mobile-sheet-back="true"
            onClick={() => collapsePaneSheet(paneIdx)}
            aria-label={t('shell.backToList')}
            title={t('shell.backToList')}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-[12.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
          >
            <ArrowLeft className="size-4" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('shell.backToList')}</span>
          </button>

          <div
            ref={headerTitleRef}
            data-sheet-header-title={paneIdx}
            className="min-w-0 flex-1 text-center"
          >
            <div className="truncate font-mono text-[12px] font-medium text-foreground">
              {sheetFileName || sheetTitleFallback}
            </div>
            {sheetDirPath ? (
              <div className="truncate font-mono text-[10px] text-muted-foreground">
                {sheetDirPath}
              </div>
            ) : null}
          </div>

          <button
            type="button"
            data-mobile-sheet-close="true"
            onClick={() => setRightOpen(false)}
            aria-label={t('shell.closeBackToChat')}
            title={t('shell.closeBackToChat')}
            className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </header>
      ) : (
        <header
          data-pane-header={paneIdx}
          data-file-preview-maximized={isFilePreviewMaximized ? 'true' : undefined}
          style={
            isElectronRuntime
              ? ({
                  WebkitAppRegion: enableHeaderDrag ? 'drag' : 'no-drag',
                } as React.CSSProperties)
              : undefined
          }
          className={cn(
            'relative flex shrink-0 items-center justify-between gap-1.5 border-b border-border px-2.5 select-none',
            hasMaximizedMacTrafficLights ? 'h-[52px] pl-[92px]' : 'h-11',
            enableHeaderDrag && 'verdor-drag-region',
          )}
        >
          {/* 外层 flex-1 保留空白拖窗走廊，仅内层真实页签轨道阻断 drag（spec/0008 条款 3，P1-12） */}
          <div className="flex min-w-0 flex-1 items-center">
            <div
              role="tablist"
              data-pane-tablist={paneIdx}
              aria-label={t('shell.paneTablistAria', { index: paneIdx + 1 })}
              style={
                isElectronRuntime
                  ? ({ WebkitAppRegion: 'no-drag' } as React.CSSProperties)
                  : undefined
              }
              className="no-scrollbar inline-flex max-w-full items-center gap-1 overflow-x-auto"
            >
            {pane.openTabs.map((tabId, tabIdx) => {
              const meta = getRightSideModuleMeta(tabId);
              const tabLabel = t(`modules.${tabId}`, { defaultValue: meta.label });
              const isActive = effectiveActiveTab === tabId;
              const isDraggingThis =
                activeDrag?.fromPaneIdx === paneIdx && activeDrag.tabId === tabId;
              const showInsertBefore =
                dropTarget?.kind === 'reorder' &&
                dropTarget.paneIdx === paneIdx &&
                dropTarget.insertIndex === tabIdx;
              const showInsertAfter =
                dropTarget?.kind === 'reorder' &&
                dropTarget.paneIdx === paneIdx &&
                pane.openPluginTabs.length === 0 &&
                tabIdx === pane.openTabs.length - 1 &&
                dropTarget.insertIndex === pane.openTabs.length;
              return (
                <div
                  key={tabId}
                  ref={tabId === 'board' ? boardTabRef : undefined}
                  data-tab-id={tabId}
                  data-plugin-drag-hover={
                    tabId === 'board' && isBoardTabPluginDragHover ? 'true' : undefined
                  }
                  onPointerEnter={
                    tabId === 'board' &&
                    effectiveActiveTab !== 'board' &&
                    activeLabelDrag?.phase === 'dragging' &&
                    Boolean(activeLabelDrag.source.chipPayload.pluginEntity)
                      ? () => setIsBoardTabPluginDragHover(true)
                      : undefined
                  }
                  onPointerLeave={
                    tabId === 'board' && isBoardTabPluginDragHover
                      ? () => setIsBoardTabPluginDragHover(false)
                      : undefined
                  }
                  onPointerDown={
                    isMobileViewport ? undefined : (e) => startTabPointerDown(e, paneIdx, tabId)
                  }
                  className={cn(
                    'group relative inline-flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-[12.5px] tx-fast',
                    isActive
                      ? 'border-border bg-accent/85 font-medium text-foreground'
                      : tabId === 'board' && isBoardTabPluginDragHover
                        ? 'border-emphasis/50 bg-emphasis/10 font-medium text-emphasis'
                        : 'border-transparent text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                    isDraggingThis && 'opacity-45',
                  )}
                >
                  {showInsertBefore ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -left-0.5 top-1 bottom-1 w-0.5 rounded-full bg-primary"
                    />
                  ) : null}
                  {showInsertAfter ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -right-0.5 top-1 bottom-1 w-0.5 rounded-full bg-primary"
                    />
                  ) : null}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => React.startTransition(() => openModuleInPane(paneIdx, tabId))}
                    className="inline-flex items-center gap-1.5 cursor-pointer focus:outline-none"
                  >
                    <RightModuleIcon
                      moduleId={tabId}
                      className={cn('size-3.5 shrink-0', isActive ? 'text-emphasis' : '')}
                    />
                    <span className="whitespace-nowrap">{tabLabel}</span>
                  </button>
                  <button
                    type="button"
                    data-tab-close="true"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTabInPane(paneIdx, tabId);
                    }}
                    aria-label={t('shell.closeTab', { label: tabLabel })}
                    title={t('shell.closeTab', { label: tabLabel })}
                    className="ml-0.5 flex size-4 items-center justify-center rounded text-muted-foreground/80 tx-fast cursor-pointer hover:bg-background/80 hover:text-foreground"
                  >
                    <X className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </div>
              );
            })}

            {pane.openPluginTabs.map((pluginTabId, pluginIdx) => {
              const slot = rightSidePluginSlots[pluginTabId];
              if (!slot || !slot.register) return null;
              const isActive = effectiveActiveTab === pluginTabId;
              const combinedIdx = pane.openTabs.length + pluginIdx;
              const totalCombined = pane.openTabs.length + pane.openPluginTabs.length;
              const isDraggingThis =
                activeDrag?.fromPaneIdx === paneIdx && activeDrag.tabId === pluginTabId;
              const showInsertBefore =
                dropTarget?.kind === 'reorder' &&
                dropTarget.paneIdx === paneIdx &&
                dropTarget.insertIndex === combinedIdx;
              const showInsertAfter =
                dropTarget?.kind === 'reorder' &&
                dropTarget.paneIdx === paneIdx &&
                combinedIdx === totalCombined - 1 &&
                dropTarget.insertIndex === totalCombined;
              return (
                <div
                  key={pluginTabId}
                  data-tab-id={pluginTabId}
                  data-plugin-tab={slot.pluginId}
                  onPointerDown={
                    isMobileViewport
                      ? undefined
                      : (e) => startTabPointerDown(e, paneIdx, pluginTabId)
                  }
                  className={cn(
                    'group relative inline-flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-[12.5px] tx-fast',
                    isActive
                      ? 'border-border bg-accent/85 font-medium text-foreground'
                      : 'border-transparent text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                    isDraggingThis && 'opacity-45',
                  )}
                >
                  {showInsertBefore ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -left-0.5 top-1 bottom-1 w-0.5 rounded-full bg-primary"
                    />
                  ) : null}
                  {showInsertAfter ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -right-0.5 top-1 bottom-1 w-0.5 rounded-full bg-primary"
                    />
                  ) : null}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() =>
                      React.startTransition(() => {
                        openPluginInPane(paneIdx, pluginTabId);
                      })
                    }
                    className="inline-flex items-center gap-1.5 cursor-pointer focus:outline-none"
                  >
                    <RightPluginIcon
                      icon={slot.icon}
                      className={cn('size-3.5 shrink-0', isActive ? 'text-emphasis' : '')}
                    />
                    <span className="whitespace-nowrap">{slot.title}</span>
                  </button>
                  <button
                    type="button"
                    data-tab-close="true"
                    onClick={(e) => {
                      e.stopPropagation();
                      closePluginTabInPane(paneIdx, pluginTabId);
                    }}
                    aria-label={t('shell.closeTab', { label: slot.title })}
                    title={t('shell.closeTab', { label: slot.title })}
                    className="ml-0.5 flex size-4 items-center justify-center rounded text-muted-foreground/80 tx-fast cursor-pointer hover:bg-background/80 hover:text-foreground"
                  >
                    <X className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </div>
              );
            })}

            {hasVisibleTabs ? (
              <RightModulePickerPopover
                paneIdx={paneIdx}
                pane={pane}
                effectiveActiveTab={effectiveActiveTab}
                registeredPluginSlots={registeredPluginSlots}
                align="start"
                placement="inline"
              />
            ) : null}
            </div>
          </div>

          {/* 右侧控制按钮组：常驻添加模块弹出菜单 + 收起 Sheet + 关闭右侧面板 / 移动端关闭 */}
          <div
            style={
              isElectronRuntime
                ? ({ WebkitAppRegion: 'no-drag' } as React.CSSProperties)
                : undefined
            }
            className="flex shrink-0 items-center gap-0.5"
          >
            <RightModulePickerPopover
              paneIdx={paneIdx}
              pane={pane}
              effectiveActiveTab={effectiveActiveTab}
              registeredPluginSlots={registeredPluginSlots}
              align="end"
              placement="trailing"
            />

            {!activeTabInactive && !isMobileViewport && activePluginSlot && popOutBlueprint ? (
              <button
                type="button"
                data-slot="right-plugin-pop-out-btn"
                data-plugin-id={activePluginSlot.pluginId}
                onClick={() => void handlePopOutPluginTab()}
                aria-label={t('shell.popOutToWindow')}
                title={t('shell.popOutToWindow')}
                className="flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <ExternalLink className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}

            {!activeTabInactive &&
            !isMobileViewport &&
            isOverlaySheet &&
            !isFilePreviewMaximized &&
            !(
              !activePluginSlot &&
              (effectiveActiveTab === 'terminal' || effectiveActiveTab === 'browser')
            ) ? (
              <button
                type="button"
                onClick={() => collapsePaneSheet(paneIdx)}
                aria-label={t('shell.collapseDetail')}
                title={t('shell.collapseDetail')}
                className="flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <ChevronsRight className="size-4" strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}

            {!isMobileViewport && (paneIdx === 0 || isOverlaySheet || isFilePreviewMaximized) ? (
              <button
                type="button"
                data-right-close="true"
                onClick={() => setRightOpen(false)}
                aria-label={t('shell.closeRightPanel')}
                title={t('shell.closeRightPanelShortcut')}
                className="flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <PanelRightClose className="size-4" strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}

            {isMobileViewport ? (
              <button
                type="button"
                data-mobile-right-close="true"
                onClick={() => setRightOpen(false)}
                aria-label={t('shell.closeBackToChat')}
                title={t('shell.closeBackToChat')}
                className="flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}

            {hasCustomWindowControls ? <WindowControls size="card" withDivider /> : null}
          </div>
        </header>
      )}

      {/* 桌面端覆盖 Sheet 或宽屏内嵌直显态下的多文件标签栏（文件系统）或分层文件名路径条 */}
      {showDesktopFilesTabsBar ? (
          <div
            ref={headerTitleRef}
            data-sheet-header-bar={paneIdx}
            data-sheet-header-title={paneIdx}
            data-slot="files-open-tabs-bar"
            role="tablist"
            aria-label={t('shell.openFileTabsAria')}
            className="no-scrollbar flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-border/70 bg-muted/25 px-2 text-[11.5px]"
          >
            {(() => {
              const previewOrdinalByRoot = new Map<string, number>();
              return visibleFileTabs.map((fileTab) => {
              const { fileName, dirPath } = splitSheetItemPath(fileTab.path);
              const isActive =
                pane.selectedItemPath === fileTab.path &&
                (!pane.selectedItemRoot || pane.selectedItemRoot === fileTab.root);
              const tabDraft =
                !fileTab.isExternal && fileTab.root !== EXTERNAL_WORKSPACE_ROOT
                  ? fileDrafts[workspaceCacheKey(fileTab.root, fileTab.path)]
                  : undefined;
              const isTabDirty = Boolean(
                tabDraft &&
                  (tabDraft.saveState === 'dirty' ||
                    tabDraft.saveState === 'conflict' ||
                    tabDraft.saveState === 'deleted' ||
                    tabDraft.saveState === 'error'),
              );
              const isTabConflict = Boolean(
                tabDraft && (tabDraft.saveState === 'conflict' || tabDraft.saveState === 'deleted'),
              );
              const hasDuplicateName = (duplicateFileBasenames.get(fileName) ?? 0) > 1;
              const matchedMount = effectiveMounts.find(
                (m) => (m.activeTargetPath || m.originRootPath) === fileTab.root,
              );
              const duplicateLabel =
                effectiveMounts.length >= 2 && matchedMount?.mountAlias
                  ? dirPath
                    ? `${matchedMount.mountAlias}/${dirPath}`
                    : matchedMount.mountAlias
                  : dirPath;
              // 斜体预览标签按工作区复用稳定槽位 key，切换预览文件时外框与关闭按钮保持静止，仅内部文件名局部模糊切换。
              const tabKey = fileTab.pinned
                ? `${fileTab.root}::${fileTab.path}`
                : (() => {
                    const ord = previewOrdinalByRoot.get(fileTab.root) ?? 0;
                    previewOrdinalByRoot.set(fileTab.root, ord + 1);
                    return `${fileTab.root}::__preview__::${ord}`;
                  })();
              const dragSourceId = `open-file-tab:${paneIdx}:${fileTab.root}:${fileTab.path}`;
              const isDraggingFileTab =
                activeLabelDrag?.phase === 'dragging' &&
                activeLabelDrag.source.id === dragSourceId;
              return (
                <div
                  key={tabKey}
                  data-slot="files-open-tab"
                  data-file-path={fileTab.path}
                  data-external={fileTab.isExternal ? 'true' : undefined}
                  data-pinned={fileTab.pinned ? 'true' : 'false'}
                  data-label-dragging-source={isDraggingFileTab ? 'true' : undefined}
                  title={`${fileTab.path}${fileTab.isExternal ? t('shell.externalReadOnlySuffix') : ''}${fileTab.pinned ? t('shell.pinnedSuffix') : t('shell.previewDoubleClickPinSuffix')}`}
                  onMouseDown={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      void closeFileTabGuarded(paneIdx, fileTab.root, fileTab.path, {
                        activeRoot: activeFilesRoot,
                      });
                    }
                  }}
                  className={cn(
                    'group inline-flex h-7 max-w-[240px] shrink-0 items-center gap-1.5 rounded-md border px-2 tx-fast',
                    isActive
                      ? 'border-border bg-card text-foreground shadow-xs'
                      : 'border-transparent text-muted-foreground hover:bg-accent/55 hover:text-foreground',
                    isDraggingFileTab && 'opacity-45',
                  )}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onPointerDown={
                      isMobileViewport
                        ? undefined
                        : (event) => {
                            const isExternal =
                              Boolean(fileTab.isExternal) ||
                              fileTab.root === EXTERNAL_WORKSPACE_ROOT;
                            const descriptor = buildFileLabelDragDescriptor({
                              sourceId: dragSourceId,
                              filePath: fileTab.path,
                              workspaceRoot: isExternal ? undefined : fileTab.root,
                              mountAlias:
                                !isExternal && effectiveMounts.length >= 2
                                  ? matchedMount?.mountAlias
                                  : undefined,
                              isDir: false,
                              isExternal,
                            });
                            startPendingLabelDrag(event, descriptor);
                          }
                    }
                    onClick={(event) => {
                      if (shouldSuppressLabelDragClick()) {
                        event.preventDefault();
                        event.stopPropagation();
                        return;
                      }
                      void activateFileTabGuarded(paneIdx, fileTab.root, fileTab.path).then((ok) => {
                        // BUG 0049：切换已打开的工作区文件标签时，同步展开并滚动定位右侧目录树到该文件。
                        if (ok && !fileTab.isExternal && fileTab.root && fileTab.root !== EXTERNAL_WORKSPACE_ROOT) {
                          useWorkspaceStore.getState().revealFileInTree(fileTab.root, fileTab.path);
                        }
                      });
                    }}
                    onDoubleClick={() => {
                      if (shouldSuppressLabelDragClick()) return;
                      pinFileTabInPane(paneIdx, fileTab.root, fileTab.path);
                    }}
                    className="inline-flex min-w-0 items-center gap-1.5 cursor-pointer focus:outline-none"
                  >
                    <FileTypeColorIcon filePath={fileTab.path} size={13} className="shrink-0" />
                    <FileOpenTabName
                      filePath={fileTab.path}
                      fileName={fileName || fileTab.path}
                      pinned={fileTab.pinned}
                    />
                    {isTabDirty ? (
                      <span
                        data-slot="files-open-tab-dirty-dot"
                        aria-label={isTabConflict ? t('shell.unresolvedConflictHint') : t('shell.unsavedChangesHint')}
                        title={isTabConflict ? t('shell.unresolvedConflictHint') : t('shell.unsavedChangesHint')}
                        className={cn(
                          'size-1.5 shrink-0 rounded-full',
                          isTabConflict ? 'bg-amber' : 'bg-primary',
                        )}
                      />
                    ) : null}
                    {fileTab.isExternal ? (
                      <span
                        data-slot="files-open-tab-external-badge"
                        className="shrink-0 rounded bg-accent px-1 py-px text-[9.5px] font-medium text-muted-foreground"
                      >
                        {t('shell.externalTag')}
                      </span>
                    ) : null}
                    {hasDuplicateName && duplicateLabel ? (
                      <span className="max-w-[96px] truncate font-mono text-[10px] text-muted-foreground/75">
                        {duplicateLabel}
                      </span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    data-file-tab-close="true"
                    onClick={(e) => {
                      e.stopPropagation();
                      void closeFileTabGuarded(paneIdx, fileTab.root, fileTab.path, {
                        activeRoot: activeFilesRoot,
                      });
                    }}
                    aria-label={t('shell.closeTab', { label: fileName || fileTab.path })}
                    title={t('shell.closeTab', { label: fileName || fileTab.path })}
                    className="ml-0.5 flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground/80 tx-fast cursor-pointer hover:bg-background/80 hover:text-foreground"
                  >
                    <X className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </div>
              );
            });
            })()}
          </div>
        ) : showDesktopPluginViewTabsBar && activePluginSlot ? (
          <div
            ref={pluginTabsBarRef}
            data-slot="plugin-open-tabs-bar"
            data-plugin-id={activePluginSlot.pluginId}
            role="tablist"
            aria-label={t('shell.openPluginViewTabsAria')}
            className="no-scrollbar flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b border-border/70 bg-muted/25 px-2 text-[11.5px] select-none"
          >
            {visiblePluginViewTabs.map((viewTab, tabIdx) => {
              const norm = normalizePluginViewTabIdentity(viewTab.viewId);
              const isActive =
                activePluginEntityKey !== null && viewTab.entityKey === activePluginEntityKey;
              const effectiveKind: PluginViewTabEntityKind =
                viewTab.entityKind === 'pr' || viewTab.entityKind === 'pull_request'
                  ? 'pr'
                  : viewTab.entityKind === 'issue'
                    ? 'issue'
                    : viewTab.entityKind === 'commit'
                      ? 'commit'
                      : viewTab.entityKind === 'run'
                        ? 'run'
                        : viewTab.entityKind === 'stack'
                          ? 'stack'
                          : (norm?.kind ?? 'generic');
              const refLabel = norm?.refLabel ?? '';
              const displayTitle = viewTab.title?.trim() ?? '';
              const hasDuplicateRef = Boolean(
                refLabel && (duplicatePluginRefCounts.get(refLabel) ?? 0) > 1,
              );
              const closeLabel = [refLabel, displayTitle].filter(Boolean).join(' ') || viewTab.viewId;
              const tooltipParts = [
                norm?.repo && refLabel ? `${norm.repo} ${refLabel}` : norm?.repo || refLabel || viewTab.viewId,
                displayTitle,
              ].filter(Boolean);
              const tooltipText = tooltipParts.join(' · ');
              const dragSourceId = `open-plugin-view-tab:${paneIdx}:${viewTab.pluginId}:${viewTab.entityKey}`;
              const isDraggingPluginTab =
                activeLabelDrag?.phase === 'dragging' &&
                activeLabelDrag.source.id === dragSourceId;
              return (
                <React.Fragment key={`${viewTab.pluginId}::${viewTab.entityKey}`}>
                  <div
                    data-slot="plugin-open-tab"
                    data-entity-key={viewTab.entityKey}
                    data-view-id={viewTab.viewId}
                    data-active={isActive ? 'true' : 'false'}
                    data-label-dragging-source={isDraggingPluginTab ? 'true' : undefined}
                    title={tooltipText}
                    onMouseDown={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        closePluginViewTabInPane(paneIdx, activePluginSlot.pluginId, viewTab.entityKey);
                      }
                    }}
                    onPointerDown={
                      isMobileViewport
                        ? undefined
                        : (event) => {
                            const target = event.target as HTMLElement | null;
                            if (target?.closest?.('[data-plugin-view-tab-close="true"]')) return;
                            const dragInfo = resolvePluginViewTabEntityDragInfo(viewTab);
                            const iconState = resolvePluginLeadingIconState({
                              fallbackIcon: dragInfo.iconKind,
                            });
                            const chipTargetKey = /^https?:\/\//i.test(dragInfo.canonicalUrl)
                              ? dragInfo.canonicalUrl
                              : dragInfo.targetKey;
                            startPendingLabelDrag(event, {
                              sourceId: dragSourceId,
                              targetElement: event.currentTarget,
                              ghostMode: 'clone',
                              presentation: createInlineLabelPresentation({
                                kind: 'plugin',
                                displayName: dragInfo.displayName,
                                targetKey: chipTargetKey,
                                leadingIcon: iconState.leadingIcon,
                                ...(iconState.leadingIconTone
                                  ? { leadingIconTone: iconState.leadingIconTone }
                                  : {}),
                                tone: 'plugin',
                                trailing: null,
                              }),
                              chipPayload: {
                                targetKey: chipTargetKey,
                                displayName: dragInfo.displayName,
                                pluginMeta: {
                                  tone: 'plugin',
                                  leadingIcon: iconState.leadingIcon,
                                  ...(iconState.leadingIconTone
                                    ? { leadingIconTone: iconState.leadingIconTone }
                                    : {}),
                                },
                                pluginEntity: {
                                  pluginId: viewTab.pluginId,
                                  canonicalUrl: dragInfo.canonicalUrl,
                                  targetKey: dragInfo.targetKey,
                                  openViewId: viewTab.viewId,
                                  ...(dragInfo.ruleId ? { ruleId: dragInfo.ruleId } : {}),
                                },
                                pluginViewTab: {
                                  paneIdx,
                                  pluginId: viewTab.pluginId,
                                  entityKey: viewTab.entityKey,
                                  viewId: viewTab.viewId,
                                },
                              },
                            });
                          }
                    }
                    className={cn(
                      'group relative inline-flex h-7 max-w-[240px] shrink-0 items-center gap-1.5 rounded-md border px-2 tx-fast active:cursor-grabbing',
                      isActive
                        ? 'border-border bg-card text-foreground shadow-xs'
                        : 'border-transparent text-muted-foreground hover:bg-accent/55 hover:text-foreground',
                      isDraggingPluginTab && 'border-dashed border-emphasis/45 opacity-30',
                    )}
                  >
                    {pluginTabDropInsertIndex === tabIdx ? (
                      <span
                        data-slot="plugin-open-tab-drop-indicator"
                        aria-hidden="true"
                        className="pointer-events-none absolute -left-[3px] top-1 bottom-1 w-0.5 rounded-full bg-emphasis"
                      />
                    ) : null}
                    {tabIdx === visiblePluginViewTabs.length - 1 &&
                    pluginTabDropInsertIndex === visiblePluginViewTabs.length ? (
                      <span
                        data-slot="plugin-open-tab-drop-indicator"
                        aria-hidden="true"
                        className="pointer-events-none absolute -right-[3px] top-1 bottom-1 w-0.5 rounded-full bg-emphasis"
                      />
                    ) : null}
                    <button
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={(event) => {
                        if (shouldSuppressLabelDragClick()) {
                          event.preventDefault();
                          event.stopPropagation();
                          return;
                        }
                        activatePluginViewTabInPane(
                          paneIdx,
                          activePluginSlot.pluginId,
                          viewTab.entityKey,
                        );
                      }}
                      className="inline-flex min-w-0 items-center gap-1.5 cursor-pointer focus:outline-none"
                    >
                      <PluginViewTabIcon
                        kind={effectiveKind}
                        state={viewTab.entityState}
                        fallbackIcon={activePluginSlot.icon}
                      />
                      {refLabel ? (
                        <span
                          data-slot="plugin-open-tab-ref"
                          className={cn(
                            'shrink-0 font-mono text-[11px]',
                            isActive ? 'font-medium text-foreground' : 'text-muted-foreground',
                          )}
                        >
                          {refLabel}
                        </span>
                      ) : null}
                      {displayTitle ? (
                        <span
                          data-slot="plugin-open-tab-title"
                          className={cn(
                            'truncate text-[11.5px]',
                            isActive ? 'font-medium' : 'font-normal',
                          )}
                        >
                          {displayTitle}
                        </span>
                      ) : !refLabel ? (
                        <span
                          data-slot="plugin-open-tab-title"
                          className="truncate font-mono text-[11.5px] font-medium"
                        >
                          {viewTab.viewId}
                        </span>
                      ) : null}
                      {hasDuplicateRef && norm?.shortRepo ? (
                        <span
                          data-slot="plugin-open-tab-repo"
                          className="max-w-[92px] shrink-0 truncate font-mono text-[10px] text-muted-foreground/75"
                        >
                          {norm.shortRepo}
                        </span>
                      ) : null}
                    </button>
                    <button
                      type="button"
                      data-plugin-view-tab-close="true"
                      onClick={(e) => {
                        e.stopPropagation();
                        closePluginViewTabInPane(
                          paneIdx,
                          activePluginSlot.pluginId,
                          viewTab.entityKey,
                        );
                      }}
                      aria-label={t('shell.closeTab', { label: closeLabel })}
                      title={t('shell.closeTab', { label: closeLabel })}
                      className="ml-0.5 flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground/80 tx-fast cursor-pointer hover:bg-background/80 hover:text-foreground"
                    >
                      <X className="size-3" strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </div>
                </React.Fragment>
              );
            })}
          </div>
        ) : showDesktopDetailTitleBar ? (
          <div
            data-sheet-header-bar={paneIdx}
            className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-muted/25 px-3 text-[11.5px]"
          >
            <div
              ref={headerTitleRef}
              data-sheet-header-title={paneIdx}
              className="flex min-w-0 items-baseline gap-2"
            >
              <span className="truncate font-mono font-medium text-foreground">
                {sheetFileName || sheetTitleFallback}
              </span>
              {sheetDirPath ? (
                <span className="truncate font-mono text-[10.5px] text-muted-foreground">
                  {sheetDirPath}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
      {paneIdx === 0 && unsavedClosePrompt ? (
        <Dialog.Root
          open
          onOpenChange={(nextOpen) => {
            if (!nextOpen) {
              resolveUnsavedClosePrompt('cancel');
            }
          }}
        >
          <Dialog.Portal>
            <Dialog.Backdrop className="fixed inset-0 z-[var(--z-modal)] bg-background/60 backdrop-blur-[2px]" />
            <Dialog.Popup
              data-slot="unsaved-file-close-dialog"
              className="fixed left-1/2 top-1/2 z-[var(--z-modal)] flex w-[min(420px,92vw)] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-xl outline-none select-none"
            >
              <div className="space-y-1">
                <Dialog.Title className="text-sm font-semibold text-foreground">
                  {t('shell.unsavedCloseTitle')}
                </Dialog.Title>
                <Dialog.Description className="break-all font-mono text-xs text-muted-foreground">
                  {t('shell.unsavedCloseDescription', { path: unsavedClosePrompt.path })}
                </Dialog.Description>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  data-slot="unsaved-close-cancel-btn"
                  onClick={() => resolveUnsavedClosePrompt('cancel')}
                  className="h-8 rounded-md px-3 text-xs text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                >
                  {t('common:actions.cancel')}
                </button>
                <button
                  type="button"
                  data-slot="unsaved-close-discard-btn"
                  onClick={() => resolveUnsavedClosePrompt('discard')}
                  className="h-8 rounded-md border border-border bg-secondary px-3 text-xs font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
                >
                  {t('shell.discardChanges')}
                </button>
                <button
                  type="button"
                  data-slot="unsaved-close-save-btn"
                  onClick={() => resolveUnsavedClosePrompt('save')}
                  className="h-8 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
                >
                  {t('common:actions.save')}
                </button>
              </div>
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
      ) : null}
    </>
  );
};
RightSideCardHeader.displayName = 'RightSideCardHeader';

// ==============================
// 私有斜体预览标签内部文件名模糊切换组件
// ==============================

interface FileOpenTabNameProps {
  readonly filePath: string;
  readonly fileName: string;
  readonly pinned: boolean;
}

function FileOpenTabName({ filePath, fileName, pinned }: FileOpenTabNameProps) {
  const blurRef = useTransientLocalBlur<HTMLSpanElement>(filePath, {
    enabled: !pinned,
    radiusPx: 2.2,
    durationMs: 180,
    fromOpacity: 0.34,
  });

  return (
    <span
      ref={blurRef}
      data-slot="files-open-tab-name"
      className={cn(
        'truncate font-mono text-[11.5px]',
        pinned ? 'font-medium not-italic' : 'italic pr-0.5',
      )}
    >
      {fileName}
    </span>
  );
}

// ==============================
// 私有插件多视图标签语义状态图标
// ==============================

interface PluginViewTabIconProps {
  readonly kind: PluginViewTabEntityKind;
  readonly state?: string;
  readonly fallbackIcon?: string;
}

function PluginViewTabIcon({ kind, state, fallbackIcon }: PluginViewTabIconProps) {
  const normState = (state ?? '').trim().toLowerCase();
  const iconCls = 'size-3.5 shrink-0';

  if (kind === 'pr') {
    if (normState === 'merged') {
      return (
        <GitMerge
          className={iconCls}
          style={{ color: 'var(--label-plugin-indigo, var(--verdor-plum))' }}
          strokeWidth={2}
          aria-hidden="true"
        />
      );
    }
    if (normState === 'closed') {
      return (
        <GitPullRequestClosed
          className={iconCls}
          style={{ color: 'var(--destructive)' }}
          strokeWidth={2}
          aria-hidden="true"
        />
      );
    }
    if (normState === 'draft') {
      return (
        <GitPullRequestDraft
          className={cn(iconCls, 'text-muted-foreground')}
          strokeWidth={2}
          aria-hidden="true"
        />
      );
    }
    return (
      <GitPullRequest
        className={iconCls}
        style={{ color: 'var(--verdor-done)' }}
        strokeWidth={2}
        aria-hidden="true"
      />
    );
  }

  if (kind === 'issue') {
    if (normState === 'not_planned') {
      return (
        <CircleSlash
          className={cn(iconCls, 'text-muted-foreground')}
          strokeWidth={2}
          aria-hidden="true"
        />
      );
    }
    if (normState === 'closed' || normState === 'completed') {
      return (
        <CircleCheck
          className={iconCls}
          style={{ color: 'var(--label-plugin-indigo, var(--verdor-plum))' }}
          strokeWidth={2}
          aria-hidden="true"
        />
      );
    }
    return (
      <CircleDot
        className={iconCls}
        style={{ color: 'var(--verdor-done)' }}
        strokeWidth={2}
        aria-hidden="true"
      />
    );
  }

  if (kind === 'commit') {
    return (
      <GitCommitHorizontal
        className={cn(iconCls, 'text-muted-foreground')}
        strokeWidth={2}
        aria-hidden="true"
      />
    );
  }

  if (kind === 'run') {
    if (normState === 'success' || normState === 'completed') {
      return (
        <CheckCircle2
          className={iconCls}
          style={{ color: 'var(--verdor-done)' }}
          strokeWidth={2}
          aria-hidden="true"
        />
      );
    }
    if (
      normState === 'failure' ||
      normState === 'failed' ||
      normState === 'timed_out' ||
      normState === 'cancelled'
    ) {
      return (
        <XCircle
          className={iconCls}
          style={{ color: 'var(--destructive)' }}
          strokeWidth={2}
          aria-hidden="true"
        />
      );
    }
    if (
      normState === 'in_progress' ||
      normState === 'queued' ||
      normState === 'pending' ||
      normState === 'waiting'
    ) {
      return (
        <Clock
          className={cn(iconCls, 'text-amber')}
          strokeWidth={2}
          aria-hidden="true"
        />
      );
    }
    return (
      <Play
        className={cn(iconCls, 'text-muted-foreground')}
        strokeWidth={2}
        aria-hidden="true"
      />
    );
  }

  if (kind === 'stack') {
    return (
      <Layers
        className={cn(iconCls, 'text-muted-foreground')}
        strokeWidth={2}
        aria-hidden="true"
      />
    );
  }

  return <RightPluginIcon icon={fallbackIcon} className={cn(iconCls, 'text-muted-foreground')} />;
}
