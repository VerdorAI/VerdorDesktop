/**
 * `[Renderer]` 桌面端左侧 52px 固定活动栏导航组件（首页 / 项目 / 产物 / 自动化 / 市场 / 用量 / 主题 / 设置，对应 `design/0007`、`design/0076`）。
 */

import { useLocation, useNavigate } from '@tanstack/react-router';
import {
  CalendarClock,
  Folders,
  Gauge,
  House,
  Layers,
  LayoutGrid,
  Moon,
  Settings,
  Sun,
} from 'lucide-react';
import { useHoverPlate, type HoverPlateHandle } from '@/components/ui/useHoverPlate';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useArchiveStore } from '@/stores/archive.store';
import {
  hasAnyLiveDeviceInStore,
  resolvePreferredTargetNodeId,
  useConnectionStore,
} from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { ACTIVITY_BAR_WIDTH, useUiStore } from '@/stores/ui.store';
import { ArtifactsBadge, MarketBadge, UsageBadge } from './NavigationBadges';

// ==============================
// 导出属性契约与活动栏组件
// ==============================

/** {@link ActivityBar} 组件输入属性。 */
export interface ActivityBarProps {
  /** 当前是否处于全页设置打开态（用于高亮底部设置图标与切换点击行为）。 */
  settings: boolean;
}

/**
 * `[Renderer]` 幽篁桌面端左侧一级板块活动栏，支持多设备聚合/具体节点路由解析与丝滑悬浮高亮滑板。
 */
export function ActivityBar({ settings }: ActivityBarProps) {
  const { t } = useAppTranslation('nav');
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const nodeId = useConnectionStore((s) => s.activeNodeId);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const devices = useConnectionStore((s) => s.devices);
  const dark = useUiStore((s) => s.resolvedTheme === 'dark');
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isElectron = getPlatformCapabilities().runtime === 'electron';
  const topHoverPlate = useHoverPlate();
  const footerHoverPlate = useHoverPlate();
  // Home 统一承载全部对话与首页入口；独立「对话」图标已合并移除。
  const active = settings ? 'settings'
    : pathname.endsWith('/market') ? 'market'
    : pathname.endsWith('/usage') ? 'usage'
    : pathname.endsWith('/projects') ? 'projects'
    : pathname.endsWith('/artifacts') ? 'artifacts'
    : pathname.endsWith('/automations') ? 'automations' : 'home';

  function resolveAggregateNodeParam(): string | null {
    const conn = useConnectionStore.getState();
    if (devices.length > 0) {
      if (!hasAnyLiveDeviceInStore(conn)) return null;
      return viewScope === 'all' ? 'all' : viewScope;
    }
    return nodeId;
  }

  function resolveConcreteTargetNodeId(): string | null {
    const conn = useConnectionStore.getState();
    const preferred = resolvePreferredTargetNodeId(conn);
    if (preferred && preferred !== 'all') return preferred;
    return nodeId && nodeId !== 'all' ? nodeId : null;
  }

  function showConversations() {
    const ui = useUiStore.getState();
    useArchiveStore.getState().setViewing(false);
    if (!ui.sidebarOpen) ui.setSidebarOpen(true);
    if (ui.sidebarKindFilter !== 'all') ui.setSidebarKindFilter('all');
    ui.setSidebarRepoFilter(null);
    useProjectStore.getState().setSelectedFilterRepoId(null);
  }

  function activate(id: string) {
    const ui = useUiStore.getState();
    if (id === 'theme') return ui.setTheme(dark ? 'light' : 'dark');
    if (settings) {
      ui.closeSettingsModal();
      if (id === 'home' || id === 'settings') return;
    }
    const scopeNodeId = resolveAggregateNodeParam();
    const concreteTargetNodeId = resolveConcreteTargetNodeId();
    if (id === 'projects') {
      useArchiveStore.getState().setViewing(false);
      if (!scopeNodeId) return void navigate({ to: '/connect' });
      void navigate({ to: '/nodes/$nodeId/projects', params: { nodeId: scopeNodeId } });
      return;
    }
    if (id === 'artifacts') {
      useArchiveStore.getState().setViewing(false);
      if (!scopeNodeId) return void navigate({ to: '/connect' });
      void navigate({ to: '/nodes/$nodeId/artifacts', params: { nodeId: scopeNodeId } });
      return;
    }
    if (id === 'home') {
      showConversations();
      if (!scopeNodeId) return void navigate({ to: '/connect' });
      const leavingStandaloneCanvas =
        pathname.endsWith('/market') ||
        pathname.endsWith('/usage') ||
        pathname.endsWith('/workspace') ||
        pathname.endsWith('/projects') ||
        pathname.endsWith('/artifacts') ||
        pathname.endsWith('/automations');
      if (leavingStandaloneCanvas) {
        const sessionState = useSessionStore.getState();
        const activeSessionId = sessionState.activeSessionId;
        const activeSessionNodeId =
          sessionState.activeSessionKey?.nodeId ||
          (activeSessionId ? sessionState.getSessionNodeId(activeSessionId) : null) ||
          concreteTargetNodeId;
        if (activeSessionId && activeSessionNodeId) {
          void navigate({
            to: '/nodes/$nodeId/sessions/$sessionId',
            params: { nodeId: activeSessionNodeId, sessionId: activeSessionId },
          });
        } else {
          void navigate({ to: '/nodes/$nodeId', params: { nodeId: scopeNodeId } });
        }
      }
      return;
    }
    switch (id) {
      case 'market':
        if (!concreteTargetNodeId) return void navigate({ to: '/connect' });
        void navigate({ to: '/nodes/$nodeId/market', params: { nodeId: concreteTargetNodeId } });
        break;
      case 'usage':
        if (!scopeNodeId) return void navigate({ to: '/connect' });
        void navigate({ to: '/nodes/$nodeId/usage', params: { nodeId: scopeNodeId } });
        break;
      case 'automations':
        if (!scopeNodeId) return void navigate({ to: '/connect' });
        void navigate({ to: '/nodes/$nodeId/automations', params: { nodeId: scopeNodeId } });
        break;
      case 'settings':
        if (!concreteTargetNodeId && !scopeNodeId) return void navigate({ to: '/connect' });
        ui.openSettingsModal('appearance');
        break;
    }
  }

  const navigation = [
    {
      id: 'home',
      label: settings ? t('sidebar.activity.returnWorkbench') : t('sidebar.activity.home'),
      Icon: House,
    },
    { id: 'projects', label: t('sidebar.activity.projects'), Icon: Folders },
    {
      id: 'artifacts',
      label: t('sidebar.activity.artifacts'),
      Icon: Layers,
      badge: <ArtifactsBadge />,
    },
    { id: 'automations', label: t('sidebar.activity.automations'), Icon: CalendarClock },
    {
      id: 'market',
      label: t('sidebar.activity.market'),
      Icon: LayoutGrid,
      badge: <MarketBadge />,
    },
    { id: 'usage', label: t('sidebar.activity.usage'), Icon: Gauge, badge: <UsageBadge /> },
  ];
  const utilities = [
    { id: 'theme', label: t('sidebar.activity.toggleTheme'), Icon: dark ? Sun : Moon },
    {
      id: 'settings',
      label: settings ? t('sidebar.activity.closeSettings') : t('sidebar.activity.settings'),
      Icon: Settings,
    },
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
      aria-label={t('sidebar.activity.navLabel')}
      style={{ width: ACTIVITY_BAR_WIDTH }}
      className="flex h-screen shrink-0 flex-col items-center bg-sidebar pb-3 text-muted-foreground select-none"
    >
      <div
        aria-hidden="true"
        className={cn('verdor-drag-region w-full shrink-0', isElectron ? 'h-[52px]' : 'h-12')}
      />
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
