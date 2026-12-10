/**
 * `[Renderer]` 48px 极简顶部上下文标题栏组件（含 Electron macOS 红绿灯安全区自适应）。
 */

import * as React from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, FolderOpen, PanelLeftOpen, PanelRightClose, PanelRightOpen } from 'lucide-react';
import { SessionSkillsPopover } from '@/components/layout/SessionSkillsPopover';
import { ProjectMountCapsule } from '@/features/project-library';
import { extractProjectName } from '@/lib/format';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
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
  /** 点击左侧展开边栏按钮时的回调；未传入时默认回退调用 `useUiStore.toggleSidebar`。 */
  onOpenSidebar?: () => void;
  /** 可选右侧扩展操作插槽（遵循极简视觉约束，仅放置轻量图标控件）。 */
  rightExtra?: React.ReactNode;
  /** 可选追加至标题栏 `<header>` 容器的自定义类名。 */
  className?: string;
}

/**
 * `[Renderer]` 对齐 `design/0007 §4.1` 的 48px（`h-12`）极简顶部上下文标题栏。
 *
 * @remarks
 * - **Electron 与 Web 平台差异**：
 *   - 在 Electron 桌面运行时下，`<header>` 挂载 `WebkitAppRegion: 'drag'` 支持原生无边框窗口拖拽，
 *     左右交互按钮区域显式隔离为 `WebkitAppRegion: 'no-drag'`；
 *   - 当左侧浮动导航栏收起或视口处于窄屏 Drawer 模式时，TitleBar 在 Electron 运行时自动应用 `pl-[76px]`
 *     为 macOS 左上角红绿灯窗口控件保留安全区；在纯 Web 运行时中自动回收该 76px 留白。
 * - **导航与 ARIA 语义**：
 *   - 左侧展示受控于路由的页面标题或 `项目名 / 对话标题` 面包屑（优先使用 `localSessionAliases` 本地别名）；
 *   - 右侧在非全屏页面仅渲染 `1.75px` 描边纯图标按钮（打开文件系统带 `data-open-file="true"`，
 *     展开/收起右侧栏按钮带 `aria-pressed` 与快捷键提示），不输出任何文字计数或干扰标签。
 * - **祖先约束**：必须在 TanStack Router 上下文内渲染（内部调用 `useLocation`）。
 */
export const TitleBar: React.FC<TitleBarProps> = ({
  isNarrowViewport = false,
  onOpenSidebar,
  rightExtra,
  className,
}) => {
  const location = useLocation();
  const navigate = useNavigate();
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const rightOpen = useUiStore((s) => s.rightOpen);
  const toggleRight = useUiStore((s) => s.toggleRight);
  const localSessionAliases = useUiStore((s) => s.localSessionAliases);

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const session = useSessionStore((s) => s.view.session);
  const sessions = useSessionStore((s) => s.sessions);
  const draftWorkspaceRoot = useSessionStore((s) => s.draftWorkspaceRoot);
  const activeBootstrapHeader = useSessionStore((s) => s.activeBootstrapHeader);

  const capabilities = getPlatformCapabilities();

  const isElectron = capabilities.runtime === 'electron';
  const showExpandButton = isNarrowViewport || !sidebarOpen;
  // Electron macOS 下左侧浮动边栏隐藏时，由 TitleBar 承接左上角 92px 红绿灯安全让位区（与 x=20..79 红绿灯对齐）。
  const needsTrafficLightOffset = isElectron && showExpandButton;

  const pathname = location.pathname;
  const isSettingsRoute = pathname.endsWith('/settings');
  const isWorkspaceRoute = pathname.endsWith('/workspace');
  const isConnectRoute = pathname === '/connect';
  const isSessionRoute = pathname.includes('/sessions/');

  const parentSessionId = (session?.parentSessionId || '').trim();
  const isSubSession = Boolean(parentSessionId);

  const parentSessionLabel = React.useMemo(() => {
    if (!parentSessionId) return '';
    const alias = localSessionAliases[parentSessionId]?.trim();
    if (alias) return alias;
    const parent = sessions.find((s) => s.sessionId === parentSessionId);
    const title = parent?.title?.trim();
    return title || '父会话';
  }, [localSessionAliases, parentSessionId, sessions]);

  const projectLabel = React.useMemo(() => {
    const root = session?.workspaceRoot || draftWorkspaceRoot;
    return root ? extractProjectName(root) : '幽篁工作区';
  }, [draftWorkspaceRoot, session?.workspaceRoot]);

  const sessionLabel = React.useMemo(() => {
    const alias = session?.sessionId ? localSessionAliases[session.sessionId]?.trim() : '';
    return alias || session?.title?.trim() || '当前对话';
  }, [localSessionAliases, session?.sessionId, session?.title]);

  const handleReturnToParent = React.useCallback(() => {
    if (!parentSessionId) return;
    if (activeNodeId) {
      void navigate({
        to: '/nodes/$nodeId/sessions/$sessionId',
        params: { nodeId: activeNodeId, sessionId: parentSessionId },
      });
    }
    void useSessionStore.getState().selectSession(parentSessionId);
  }, [activeNodeId, navigate, parentSessionId]);

  const handleOpenFiles = React.useCallback(() => {
    if (!isSessionRoute) return;
    useWorkspaceStore.getState().openRightSideForFile(null, 0);
  }, [isSessionRoute]);

  const handleToggleRight = React.useCallback(() => {
    if (!isSessionRoute) return;
    toggleRight();
  }, [isSessionRoute, toggleRight]);

  const showRightActions = !isWorkspaceRoute && !isSettingsRoute && !isConnectRoute;
  const rightActionsDisabled = !isSessionRoute;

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
        'relative flex shrink-0 items-center justify-between gap-3 pl-4 pr-6 select-none',
        isElectron ? 'h-[52px] pt-2.5' : 'h-12',
        needsTrafficLightOffset && 'pl-[92px]',
        className,
      )}
    >
      <div
        className="flex min-w-0 flex-1 items-center gap-2 overflow-visible"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        {showExpandButton ? (
          <button
            type="button"
            onClick={onOpenSidebar ?? toggleSidebar}
            className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            aria-label="展开侧边栏"
            title="展开侧边栏 (⌘\)"
          >
            <PanelLeftOpen className="size-4" strokeWidth={1.75} />
          </button>
        ) : null}

        <div className="flex min-w-0 items-center gap-2 overflow-visible">
          {isSettingsRoute ? (
            <span className="truncate text-[14px] font-medium text-foreground">偏好设置</span>
          ) : isWorkspaceRoute ? (
            <span className="truncate text-[14px] font-medium text-foreground">工作区检查器</span>
          ) : isConnectRoute ? (
            <span className="truncate text-[14px] font-medium text-foreground">节点与连接</span>
          ) : isSessionRoute ? (
            <>
              {isSubSession ? (
                <button
                  type="button"
                  data-slot="return-parent-session-btn"
                  data-parent-session-id={parentSessionId}
                  onClick={handleReturnToParent}
                  title={`返回父会话：${parentSessionLabel}`}
                  aria-label={`返回父会话：${parentSessionLabel}`}
                  className="inline-flex h-7 max-w-[210px] shrink-0 items-center gap-1 rounded-full border border-border bg-card/85 px-2.5 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
                >
                  <ArrowLeft className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                  <span className="shrink-0">返回父会话</span>
                  {parentSessionLabel && parentSessionLabel !== '父会话' ? (
                    <span className="truncate font-normal text-muted-foreground">
                      · {parentSessionLabel}
                    </span>
                  ) : null}
                </button>
              ) : null}
              <span className="truncate text-[14px] font-medium text-foreground">
                {sessionLabel}
              </span>
              {session?.projectId ? (
                <ProjectMountCapsule mode="session" />
              ) : (
                <span className="shrink-0 font-mono text-[12px] text-muted-foreground">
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
                {activeBootstrapHeader?.title || '新对话'}
              </span>
              {activeBootstrapHeader?.providerName ? (
                <span
                  data-slot="title-bar-bootstrap-provider"
                  className="shrink-0 rounded-full border border-border/80 bg-muted/50 px-2 py-0.5 text-[11px] font-medium text-muted-foreground tx-fast"
                >
                  {activeBootstrapHeader.providerName}
                </span>
              ) : null}
              <ProjectMountCapsule mode="draft" />
            </>
          )}
        </div>
      </div>

      <div
        className="flex shrink-0 items-center gap-1"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        {rightExtra}

        {showRightActions ? (
          <>
            <button
              type="button"
              data-open-file="true"
              disabled={rightActionsDisabled}
              aria-disabled={rightActionsDisabled}
              onClick={handleOpenFiles}
              aria-label="打开文件系统"
              title={rightActionsDisabled ? '开启对话后可用' : '打开文件系统'}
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
              aria-label={rightOpen && !rightActionsDisabled ? '收起右侧面板' : '展开右侧面板'}
              title={
                rightActionsDisabled
                  ? '开启对话后可用'
                  : rightOpen
                    ? '收起右侧面板 (⌘.)'
                    : '展开右侧面板 (⌘.)'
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
      </div>
    </header>
  );
};
TitleBar.displayName = 'TitleBar';
