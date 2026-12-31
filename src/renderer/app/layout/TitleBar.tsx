/**
 * `[Renderer]` 48px 极简顶部上下文标题栏组件（含 Electron macOS 红绿灯安全区自适应）。
 */

import * as React from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { m, type MotionValue, type Transition } from 'motion/react';
import { ArrowLeft, FolderOpen, PanelLeftOpen, PanelRightClose, PanelRightOpen } from 'lucide-react';
import { SessionSkillsPopover } from '@/components/layout/SessionSkillsPopover';
import {
  WindowControls,
  shouldRenderCustomWindowControls,
} from '@/components/layout/WindowControls';
import { BlurSwapText } from '@/components/ui/blur-swap-text';
import { InlineTitleEditor } from '@/components/ui/inline-title-editor';
import { ProjectMountCapsule } from '@/features/project-library';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { extractProjectName } from '@/lib/format';
import { isMacPlatform } from '@/lib/keybindings';
import { isWelcomeNodeRoute } from './welcomeFocusBridge';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useArchiveStore } from '@/stores/archive.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import {
  canRenameSessionTitle,
  MAX_SESSION_TITLE_LENGTH,
  renameSessionTitle,
  resolveEditableSessionTitle,
} from '@/stores/session-title';
import { getLocalSessionAlias, useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

// ==============================
// 导出 Props 契约与标题栏组件
// ==============================

/**
 * {@link TitleBar} 的组件属性接口。
 */
export interface TitleBarProps {
  /**
   * 左侧导航栏当前是否以窄屏抽屉模式（`< 1024px`）渲染。
   *
   * @defaultValue false
   */
  isNarrowViewport?: boolean;
  /** 标题跟随导航平移；独立保留其排版宽度，右侧操作按钮不参与平移。 */
  navigation?: { width: number; transition: Transition };
  /** 右侧操作按钮组跟随 RSide 开合同步位移的只读 MotionValue（由 WorkbenchShell 驱动，避免瞬移或穿模）。 */
  rightActionsX?: MotionValue<number>;
  /** 对话页独立看板入口；不跟随右侧面板卸载。 */
  board?: { expanded: boolean; controls?: string; onToggle: () => void };
  /** 点击左侧展开边栏按钮时的回调；未传入时默认回退调用 `useUiStore.toggleSidebar`。 */
  onOpenSidebar?: () => void;
  /** 可选右侧扩展操作插槽（遵循极简视觉约束，仅放置轻量图标控件）。 */
  rightExtra?: React.ReactNode;
  /**
   * Windows / Linux 无边框桌面端是否在顶栏最右侧渲染自绘窗口控制三键；
   * 当全高 RSide 展开占据窗口右上角时置为 `false`，交由 RSide 卡片顶栏承接。
   *
   * @defaultValue true
   */
  showWindowControls?: boolean;
  /** 可选追加至标题栏 `<header>` 容器的自定义类名。 */
  className?: string;
}

/**
 * `[Renderer]` 对齐 `design/0007 §4.1` 的 48px（`h-12`）极简顶部上下文标题栏。
 *
 * @remarks
 * - **Electron 与 Web 平台差异**：
 *   - 在 Electron 桌面运行时下，`<header>` 挂载 `WebkitAppRegion: 'drag'` 与 `.verdor-drag-region`
 *     支持原生无边框窗口拖拽，空白区域可直接拖动窗口；可编辑会话标题、交互控件与右侧操作区
 *     均显式隔离为 `no-drag`，且对话标题采用单击进入就地编辑，避免在 macOS 顶栏双击误触系统窗口放大；
 *   - macOS 桌面由工作台提供固定折叠键及标题左侧动态留白；抽屉模式预留 92px 窗口控制区。
 * - **导航与 ARIA 语义**：
 *   - 左侧展示受控于路由的页面标题或 `项目名 / 对话标题` 面包屑（优先使用 `localSessionAliases` 本地别名）；
 *   - 右侧在非全屏页面仅渲染 `1.75px` 描边纯图标按钮（打开文件系统带 `data-open-file="true"`，
 *     展开/收起右侧栏按钮带 `aria-pressed` 与快捷键提示），不输出任何文字计数或干扰标签。
 * - **祖先约束**：必须在 TanStack Router 上下文内渲染（内部调用 `useLocation`）。
 */
export const TitleBar: React.FC<TitleBarProps> = ({
  isNarrowViewport = false,
  navigation,
  rightActionsX,
  board,
  onOpenSidebar,
  rightExtra,
  showWindowControls = true,
  className,
}) => {
  const { t } = useAppTranslation('nav');
  const location = useLocation();
  const navigate = useNavigate();
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const rightOpen = useUiStore((s) => s.rightOpen);
  const toggleRight = useUiStore((s) => s.toggleRight);
  const localSessionAliases = useUiStore((s) => s.localSessionAliases);
  const editSessionModalId = useUiStore((s) => s.editSessionModalId);
  const isWindowFullscreen = useUiStore((s) => s.isWindowFullscreen);

  const archivingSessionIds = useArchiveStore((s) => s.archivingSessionIds);
  const activeNodeId = useConnectionStore((s) => s.focusedNodeId ?? s.activeNodeId);
  const activeSessionNodeId = useSessionStore((s) => s.activeSessionKey?.nodeId ?? null) ?? activeNodeId;
  const session = useSessionStore((s) => s.view.session);
  const sessions = useSessionStore((s) => s.sessions);
  const draftWorkspaceRoot = useSessionStore((s) => s.draftWorkspaceRoot);
  const activeBootstrapHeader = useSessionStore((s) => s.activeBootstrapHeader);

  const capabilities = getPlatformCapabilities();

  const isElectron = capabilities.runtime === 'electron';
  const macWindow = isElectron && isMacPlatform();
  const hasMacTrafficLights = macWindow && !isWindowFullscreen;
  // 宽屏下全平台均由 WorkbenchShell 左上角固定折叠键接管；仅窄屏抽屉模式在顶栏内渲染展开键。
  const showExpandButton = isNarrowViewport;

  const pathname = location.pathname;
  const isSettingsRoute = pathname.endsWith('/settings');
  const isWorkspaceRoute = pathname.endsWith('/workspace');
  const isConnectRoute = pathname === '/connect';
  const isSessionRoute = pathname.includes('/sessions/');
  const isWelcomeRoute = isWelcomeNodeRoute(pathname);
  const canUseRightSide = isSessionRoute || isWelcomeRoute;

  const parentSessionId = (session?.parentSessionId || '').trim();
  const isSubSession = Boolean(parentSessionId);

  const parentSessionTitleRaw = React.useMemo(() => {
    if (!parentSessionId) return '';
    const alias = getLocalSessionAlias(localSessionAliases, activeSessionNodeId, parentSessionId);
    if (alias) return alias;
    const parent = sessions.find((s) => s.sessionId === parentSessionId);
    return parent?.title?.trim() || '';
  }, [activeSessionNodeId, localSessionAliases, parentSessionId, sessions]);

  const parentSessionLabel = parentSessionTitleRaw || (parentSessionId ? t('app.titleBar.parentSessionFallback') : '');

  const projectLabel = React.useMemo(() => {
    const root = session?.workspaceRoot || draftWorkspaceRoot;
    return root ? extractProjectName(root) : t('app.titleBar.workspaceFallback');
  }, [draftWorkspaceRoot, session?.workspaceRoot, t]);

  const sessionLabel = React.useMemo(() => {
    const alias = session?.sessionId
      ? getLocalSessionAlias(localSessionAliases, activeSessionNodeId, session.sessionId)
      : '';
    return alias || session?.title?.trim() || t('app.titleBar.currentSessionFallback');
  }, [activeSessionNodeId, localSessionAliases, session?.sessionId, session?.title, t]);

  const canRenameActiveTitle =
    isSessionRoute && canRenameSessionTitle(session, archivingSessionIds);
  const [editingTitle, setEditingTitle] = React.useState<{
    readonly sessionId: string;
    readonly initialTitle: string;
  } | null>(null);
  const [savingTitle, setSavingTitle] = React.useState(false);

  const isEditingActiveTitle = Boolean(
    canRenameActiveTitle &&
      editingTitle &&
      session?.sessionId &&
      editingTitle.sessionId === session.sessionId,
  );

  React.useEffect(() => {
    if (!editingTitle) return;
    if (
      !canRenameActiveTitle ||
      !session?.sessionId ||
      editingTitle.sessionId !== session.sessionId ||
      Boolean(editSessionModalId)
    ) {
      setEditingTitle(null);
      setSavingTitle(false);
    }
  }, [canRenameActiveTitle, editSessionModalId, editingTitle, session?.sessionId]);

  const handleStartTitleEdit = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      if (!canRenameActiveTitle || !session?.sessionId || savingTitle) return;
      const scopedAlias = getLocalSessionAlias(
        localSessionAliases,
        activeSessionNodeId,
        session.sessionId,
      );
      const initialTitle =
        scopedAlias || resolveEditableSessionTitle(session, localSessionAliases);
      setEditingTitle({
        sessionId: session.sessionId,
        initialTitle,
      });
    },
    [activeSessionNodeId, canRenameActiveTitle, localSessionAliases, savingTitle, session],
  );

  const handleCancelTitleEdit = React.useCallback(() => {
    setEditingTitle(null);
    setSavingTitle(false);
  }, []);

  const handleCommitTitleEdit = React.useCallback(
    async (nextTitle: string) => {
      if (!editingTitle) return;
      const target = editingTitle;
      setSavingTitle(true);
      try {
        await renameSessionTitle({
          sessionId: target.sessionId,
          nextTitle,
          currentTitle: target.initialTitle,
        });
      } finally {
        setSavingTitle(false);
        setEditingTitle((prev) =>
          prev?.sessionId === target.sessionId ? null : prev,
        );
      }
    },
    [editingTitle],
  );

  const handleReturnToParent = React.useCallback(() => {
    if (!parentSessionId) return;
    const targetNodeId = activeSessionNodeId || activeNodeId;
    if (targetNodeId) {
      void navigate({
        to: '/nodes/$nodeId/sessions/$sessionId',
        params: { nodeId: targetNodeId, sessionId: parentSessionId },
      });
    }
    void useSessionStore.getState().selectSession(parentSessionId, targetNodeId ?? undefined);
  }, [activeNodeId, activeSessionNodeId, navigate, parentSessionId]);

  const handleOpenFiles = React.useCallback(() => {
    if (!canUseRightSide) return;
    useWorkspaceStore.getState().openRightSideForFile(null, 0);
  }, [canUseRightSide]);

  const handleToggleRight = React.useCallback(() => {
    if (!canUseRightSide) return;
    toggleRight();
  }, [canUseRightSide, toggleRight]);

  const showRightActions = !isWorkspaceRoute && !isSettingsRoute && !isConnectRoute;
  const boardLabel = board?.expanded ? t('app.titleBar.hideBoard') : t('app.titleBar.showBoard');
  const rightActionsDisabled = !canUseRightSide;
  const hasCustomWindowControls = showWindowControls && shouldRenderCustomWindowControls();

  // 仅 macOS 非全屏存在左上角红绿灯时，固定折叠键位于 x=92..124，留 8px 间隔并扣除 header 自带 16px 左内边距。
  // macOS 全屏与 Windows/Linux/Web 下固定折叠键居中于 52px ActivityBar（left=10..42），无需额外避让。
  const minimumOffset = hasMacTrafficLights && !isNarrowViewport ? 116 : 0;
  const titleX = Math.max(minimumOffset, navigation?.width ?? 0);
  const headerStyle: React.CSSProperties = isElectron
    ? ({
        zIndex: 'var(--z-local-float)',
        WebkitAppRegion: 'drag',
      } as React.CSSProperties)
    : { zIndex: 'var(--z-local-float)' };

  return (
    <header
      data-slot="title-bar"
      style={headerStyle}
      className={cn(
        'relative flex shrink-0 items-center justify-between gap-3 pl-4 select-none',
        hasCustomWindowControls ? 'pr-3' : 'pr-6',
        // Electron 下 52px 顶栏内容直接垂直居中（中线 y=26px），与 macOS 原生红绿灯（y=19、高 14px）对齐。
        isElectron ? 'verdor-drag-region h-[52px]' : 'h-12',
        hasMacTrafficLights && isNarrowViewport && 'pl-[92px]',
        className,
      )}
    >
      <m.div
        data-slot="title-bar-leading"
        className="flex min-w-0 flex-1 items-center gap-2 overflow-visible"
        initial={false}
        animate={{ x: titleX }}
        transition={navigation?.transition}
        style={{ marginRight: titleX }}
      >
        {showExpandButton ? (
          <button
            type="button"
            onClick={onOpenSidebar ?? toggleSidebar}
            className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            aria-label={t('app.titleBar.expandSidebar')}
            title={t('app.titleBar.expandSidebarWithHint')}
          >
            <PanelLeftOpen className="size-4" strokeWidth={1.75} />
          </button>
        ) : null}

        <div className="flex min-w-0 items-center gap-2 overflow-visible">
          {isSettingsRoute ? (
            <span className="truncate text-[14px] font-medium text-foreground">
              {t('app.titleBar.settings')}
            </span>
          ) : isWorkspaceRoute ? (
            <span className="truncate text-[14px] font-medium text-foreground">
              {t('app.titleBar.workspaceInspector')}
            </span>
          ) : isConnectRoute ? (
            <span className="truncate text-[14px] font-medium text-foreground">
              {t('app.titleBar.nodesAndConnections')}
            </span>
          ) : isSessionRoute ? (
            <>
              {isSubSession ? (
                <button
                  type="button"
                  data-slot="return-parent-session-btn"
                  data-parent-session-id={parentSessionId}
                  onClick={handleReturnToParent}
                  title={t('app.titleBar.returnToParentWithTitle', { title: parentSessionLabel })}
                  aria-label={t('app.titleBar.returnToParentWithTitle', { title: parentSessionLabel })}
                  className="inline-flex h-7 max-w-[210px] shrink-0 items-center gap-1 rounded-full border border-border bg-card/85 px-2.5 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
                >
                  <ArrowLeft className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                  <span className="shrink-0">{t('app.titleBar.returnToParent')}</span>
                  {parentSessionTitleRaw ? (
                    <span className="truncate font-normal text-muted-foreground">
                      · {parentSessionTitleRaw}
                    </span>
                  ) : null}
                </button>
              ) : null}
              {isEditingActiveTitle && editingTitle ? (
                <InlineTitleEditor
                  key={editingTitle.sessionId}
                  initialValue={editingTitle.initialTitle}
                  maxLength={MAX_SESSION_TITLE_LENGTH}
                  disabled={savingTitle}
                  autoSize
                  dataSlot="title-bar-session-title-input"
                  ariaLabel={t('app.titleBar.editActiveTitleAria')}
                  onCommit={handleCommitTitleEdit}
                  onCancel={handleCancelTitleEdit}
                  className="-mx-1.5 min-w-[140px] max-w-[min(420px,100%)] shrink"
                  inputClassName="h-7 px-1.5 py-0.5 text-[14px] font-medium leading-[20px]"
                />
              ) : canRenameActiveTitle ? (
                <button
                  type="button"
                  data-slot="title-bar-session-title-trigger"
                  data-no-drag="true"
                  style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                  onClick={handleStartTitleEdit}
                  onDoubleClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  title={t('app.titleBar.clickToRenameTitle')}
                  aria-label={t('app.titleBar.clickToRenameTitleAria', { title: sessionLabel })}
                  className="-mx-1.5 flex min-w-0 max-w-full cursor-text items-center rounded-md px-1.5 py-0.5 text-left tx-fast hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  <BlurSwapText
                    key={session?.sessionId || 'active-session'}
                    text={sessionLabel}
                    crossfade
                    dataSlot="title-bar-session-title"
                    className="min-w-0 truncate text-[14px] font-medium text-foreground"
                  />
                </button>
              ) : (
                <BlurSwapText
                  key={session?.sessionId || 'active-session'}
                  text={sessionLabel}
                  crossfade
                  dataSlot="title-bar-session-title"
                  className="min-w-0 truncate text-[14px] font-medium text-foreground"
                />
              )}
              {session?.projectId ? (
                <ProjectMountCapsule
                  mode="session"
                  targetNodeId={activeSessionNodeId || undefined}
                />
              ) : (
                <span className="max-w-[180px] shrink-0 truncate font-mono text-[12px] text-muted-foreground">
                  {projectLabel}
                </span>
              )}
              <SessionSkillsPopover />
            </>
          ) : (
            <>
              <span
                data-slot="title-bar-draft-title"
                className="truncate text-[14px] font-medium text-foreground tx-fast"
              >
                {activeBootstrapHeader?.title || t('app.titleBar.newChat')}
              </span>
              {activeBootstrapHeader?.providerName ? (
                <span
                  data-slot="title-bar-bootstrap-provider"
                  className="shrink-0 rounded-full border border-border/80 bg-muted/50 px-2 py-0.5 text-[11px] font-medium text-muted-foreground tx-fast"
                >
                  {activeBootstrapHeader.providerName}
                </span>
              ) : null}
            </>
          )}
        </div>
      </m.div>

      <div
        className="flex shrink-0 items-center gap-1"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        <m.div
          data-slot="title-bar-actions"
          style={rightActionsX ? { x: rightActionsX } : undefined}
          className="flex shrink-0 items-center gap-1"
        >
          {rightExtra}

          {showRightActions ? (
            <>
              {board && isSessionRoute ? (
                <button
                  type="button"
                  data-slot="toggle-board"
                  aria-expanded={board.expanded}
                  aria-controls={board.controls}
                  aria-label={boardLabel}
                  title={boardLabel}
                  onClick={board.onToggle}
                  className={cn(
                    'flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md tx-fast hover:ring-1 hover:ring-emphasis/40',
                    board.expanded ? 'bg-emphasis/10 text-emphasis' : 'bg-muted text-muted-foreground',
                  )}
                >
                  <svg className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                    <rect x="3" y="4" width="18" height="16" rx="3" />
                    <path d="M15 4v16" />
                    <path fill="currentColor" stroke="none" opacity=".24" d="M15 4h5v16h-5z" />
                  </svg>
                </button>
              ) : null}
              <button
                type="button"
                data-open-file="true"
                disabled={rightActionsDisabled}
                aria-disabled={rightActionsDisabled}
                onClick={handleOpenFiles}
                aria-label={t('app.titleBar.openFile')}
                title={
                  rightActionsDisabled
                    ? t('app.titleBar.availableAfterSession')
                    : t('app.titleBar.openFile')
                }
                className={cn(
                  'flex size-8 items-center justify-center rounded-md text-muted-foreground tx-fast',
                  rightActionsDisabled
                    ? 'cursor-not-allowed opacity-40'
                    : 'cursor-pointer hover:bg-accent hover:text-foreground',
                )}
              >
                <FolderOpen className="size-4" strokeWidth={1.75} />
              </button>

              <button
                type="button"
                disabled={rightActionsDisabled}
                aria-disabled={rightActionsDisabled}
                onClick={handleToggleRight}
                aria-pressed={!rightActionsDisabled && rightOpen}
                aria-label={
                  rightOpen && !rightActionsDisabled
                    ? t('app.titleBar.collapseRightPanel')
                    : t('app.titleBar.expandRightPanel')
                }
                title={
                  rightActionsDisabled
                    ? t('app.titleBar.availableAfterSession')
                    : rightOpen
                      ? t('app.titleBar.collapseRightPanelWithHint')
                      : t('app.titleBar.expandRightPanelWithHint')
                }
                className={cn(
                  'flex size-8 items-center justify-center rounded-md tx-fast',
                  rightActionsDisabled
                    ? 'cursor-not-allowed text-muted-foreground opacity-40'
                    : rightOpen
                      ? 'cursor-pointer bg-accent/70 text-foreground hover:bg-accent'
                      : 'cursor-pointer text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                {rightOpen && !rightActionsDisabled ? (
                  <PanelRightClose className="size-4" strokeWidth={1.75} />
                ) : (
                  <PanelRightOpen className="size-4" strokeWidth={1.75} />
                )}
              </button>
            </>
          ) : null}
        </m.div>

        {hasCustomWindowControls ? (
          <WindowControls
            size="topbar"
            withDivider={showRightActions || Boolean(rightExtra)}
          />
        ) : null}
      </div>
    </header>
  );
};
TitleBar.displayName = 'TitleBar';
