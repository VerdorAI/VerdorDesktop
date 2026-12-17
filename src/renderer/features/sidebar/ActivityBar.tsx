import { useLocation, useNavigate } from '@tanstack/react-router';
import { Folders, Gauge, House, LayoutGrid, MessagesSquare, Moon, Settings, Sun } from 'lucide-react';
import { useHoverPlate, type HoverPlateHandle } from '@/components/ui/useHoverPlate';
import { cn } from '@/lib/utils';
import { useArchiveStore } from '@/stores/archive.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { ACTIVITY_BAR_WIDTH, useUiStore } from '@/stores/ui.store';
import { MarketBadge, UsageBadge } from './NavigationBadges';

export interface ActivityBarProps {
  settings: boolean;
}

export function ActivityBar({ settings }: ActivityBarProps) {
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const nodeId = useConnectionStore((s) => s.activeNodeId);
  const sessionId = useSessionStore((s) => s.activeSessionId);
  const dark = useUiStore((s) => s.resolvedTheme === 'dark');
  const projects = useUiStore((s) => s.sidebarOpen && s.sidebarKindFilter === 'project');
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const topHoverPlate = useHoverPlate();
  const footerHoverPlate = useHoverPlate();
  const active = settings ? 'settings'
    : pathname.endsWith('/market') ? 'market'
    : pathname.endsWith('/usage') ? 'usage'
    : projects ? 'projects' : sessionId ? 'chats' : 'home';

  function showConversations(projectOnly: boolean) {
    const ui = useUiStore.getState();
    useArchiveStore.getState().setViewing(false);
    if (!ui.sidebarOpen) ui.setSidebarOpen(true);
    if (projectOnly) {
      ui.setSidebarKindFilter('project');
      ui.setSidebarQuery('');
    } else {
      if (ui.sidebarKindFilter === 'project') ui.setSidebarKindFilter('all');
      ui.setSidebarRepoFilter(null);
      useProjectStore.getState().setSelectedFilterRepoId(null);
      // 等设置页卸载、折叠侧栏重新挂载后再聚焦。
      requestAnimationFrame(() => {
        document.querySelector<HTMLInputElement>('[data-integrated="true"] [data-slot="sidebar-search"] input')?.focus();
      });
    }
  }

  function activate(id: string) {
    const ui = useUiStore.getState();
    if (id === 'theme') return ui.setTheme(dark ? 'light' : 'dark');
    if (settings) {
      ui.closeSettingsModal();
      if (id === 'home' || id === 'settings') return;
    }
    if (id === 'chats' || id === 'projects') return showConversations(id === 'projects');
    if (!nodeId) return void navigate({ to: '/connect' });
    switch (id) {
      case 'home':
        useSessionStore.getState().openNewSessionDraft('');
        useProjectStore.getState().setDraftRepoIds([]);
        void navigate({ to: '/nodes/$nodeId', params: { nodeId } });
        break;
      case 'market':
        void navigate({ to: '/nodes/$nodeId/market', params: { nodeId } });
        break;
      case 'usage':
        void navigate({ to: '/nodes/$nodeId/usage', params: { nodeId } });
        break;
      case 'settings':
        ui.openSettingsModal('appearance');
        break;
    }
  }

  const navigation = [
    { id: 'home', label: settings ? '返回工作台' : '首页', Icon: House },
    { id: 'chats', label: '对话', Icon: MessagesSquare },
    { id: 'projects', label: '项目对话', Icon: Folders },
    { id: 'market', label: '市场', Icon: LayoutGrid, badge: <MarketBadge /> },
    { id: 'usage', label: '用量', Icon: Gauge, badge: <UsageBadge /> },
  ];
  const utilities = [
    { id: 'theme', label: '切换明暗主题', Icon: dark ? Sun : Moon },
    { id: 'settings', label: settings ? '关闭设置' : '设置', Icon: Settings },
  ];

  function renderAction(
    { id, label, Icon, badge }: (typeof navigation)[number],
    plate: HoverPlateHandle,
  ) {
    return (
      <button
        key={id}
        type="button"
        data-slot={`activity-${id}`}
        aria-label={label}
        aria-current={active === id ? 'page' : undefined}
        title={label}
        onClick={() => activate(id)}
        onMouseEnter={(event) => plate.moveTo(event.currentTarget)}
        onFocus={(event) => plate.moveTo(event.currentTarget)}
        className={cn(
          'relative z-[1] flex size-[34px] shrink-0 cursor-pointer items-center justify-center rounded-lg tx-fast hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          active === id && 'bg-sidebar-accent text-foreground',
        )}
      >
        <Icon className="size-[18px]" strokeWidth={1.75} />
        {badge && <span className="absolute top-1 right-1 flex">{badge}</span>}
      </button>
    );
  }

  const plateTransitionClass =
    resolvedMotionMode === 'off'
      ? 'transition-none'
      : 'transition-[transform,height,width,opacity] duration-150 ease-out';

  return (
    <nav
      data-slot="activity-bar"
      aria-label="主导航"
      style={{ width: ACTIVITY_BAR_WIDTH }}
      className="flex h-screen shrink-0 flex-col items-center bg-sidebar pb-3 text-muted-foreground select-none"
    >
      <div aria-hidden="true" className="verdor-drag-region h-[52px] w-full shrink-0" />
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto no-scrollbar">
        <div
          ref={topHoverPlate.containerRef}
          onMouseLeave={topHoverPlate.hide}
          className="relative flex flex-col gap-2"
        >
          <div
            ref={topHoverPlate.plateRef}
            data-slot="activity-nav-hover-plate"
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute top-0 left-0 rounded-lg bg-sidebar-accent/70 opacity-0',
              plateTransitionClass,
            )}
          />
          {navigation.map((item) => renderAction(item, topHoverPlate))}
        </div>
      </div>
      <div
        ref={footerHoverPlate.containerRef}
        onMouseLeave={footerHoverPlate.hide}
        data-slot="activity-footer"
        className="relative flex shrink-0 flex-col gap-2 pt-2"
      >
        <div
          ref={footerHoverPlate.plateRef}
          data-slot="activity-footer-hover-plate"
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute top-0 left-0 rounded-lg bg-sidebar-accent/70 opacity-0',
            plateTransitionClass,
          )}
        />
        {utilities.map((item) => renderAction(item, footerHoverPlate))}
      </div>
    </nav>
  );
}
