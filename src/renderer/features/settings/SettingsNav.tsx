/**
 * `[Renderer]` 设置中心左侧导览栏（`240px` 宽 · 置顶极简搜索 + 应用级分类 → 显性「设置对象」作用域分水岭 → 设备专属分类 → 底部固定「关于与更新」，对应 `design/0007`、`design/0045`、`design/0076`、`design/0087`、`design/0089`）。
 *
 * @remarks
 * - 以显性「设置对象」分水岭（内嵌无头 {@link ContextualDeviceScopePill}）直观区分本机应用级偏好与绑定当前设备的配置项；
 * - 激活态采用柔和明度高亮（`bg-accent`），移除厚重边框与左侧硬竖条；
 * - 实时消费 `useConnectionStore`、`useProjectStore` 与 `useUiStore`，
 *   仅以克制的数字微标呈现必要计数。
 */

import * as React from 'react';
import {
  Bell,
  Bot,
  ChevronRight,
  FileText,
  FolderGit2,
  Globe,
  History,
  Info,
  KeyRound,
  Keyboard,
  Laptop,
  Monitor,
  Network,
  Palette,
  Puzzle,
  Search,
  Sparkles,
  Store,
  Type,
  X,
} from 'lucide-react';
import type { NetworkProxyMode } from '@shared/types/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatKeybindingHint } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useUiStore, type SettingsSectionId } from '@/stores/ui.store';
import { ContextualDeviceScopePill } from './components/ContextualDeviceScopePill';
import { useModelRegistryOverview } from './hooks/useModelRegistryOverview';
import { getSettingsNavSections } from './searchIndex';
import { useSettingsTargetDevice } from './settingsTargetNode';
import type { SettingsCategoryGroupId, SettingsNavSectionMeta } from './types';

// ==============================
// 导出组件属性与左侧导览栏组件
// ==============================

/** {@link SettingsNav} 组件输入属性。 */
export interface SettingsNavProps {
  /** 当前激活的一级分类标识。 */
  readonly activeSection: SettingsSectionId;
  /** 切换一级分类时触发的回调。 */
  readonly onSelectSection: (section: SettingsSectionId) => void;
  /** 受控即时搜索关键词。 */
  readonly searchQuery: string;
  /** 搜索关键词变更回调。 */
  readonly onSearchQueryChange: (query: string) => void;
  /** 可选搜索输入框键盘事件（用于桌面端侧栏上下键选择与回车跳转）。 */
  readonly onSearchKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  /** 可选搜索输入框引用，供模态窗快捷键（⌘F / Ctrl+F）或清空后聚焦使用。 */
  readonly searchInputRef?: React.RefObject<HTMLInputElement | null>;
  /** 是否处于窄屏全屏双步目录模式（`< 768px` 时铺满容器宽度）。 */
  readonly isMobile?: boolean;
  /** 保持搜索框挂载，只替换分类列表。 */
  readonly searchResultsNode?: React.ReactNode;
  /** 可选额外样式类名。 */
  readonly className?: string;
}

/** 左侧导览的四段语义分组有序标识（对应 `design/0045` §2.1）。 */
const NAV_GROUP_IDS: readonly SettingsCategoryGroupId[] = Object.freeze([
  'preferences',
  'models_agents',
  'workspace_data',
  'system',
]);

/**
 * `[Renderer]` 设置中心左侧导览栏组件，承载 4 组 15 项分类导航、即时搜索与「设置对象」作用域分水岭。
 */
export const SettingsNav: React.FC<SettingsNavProps> = ({
  activeSection,
  onSelectSection,
  searchQuery,
  onSearchQueryChange,
  onSearchKeyDown,
  searchInputRef,
  isMobile = false,
  searchResultsNode,
  className,
}) => {
  const { t } = useAppTranslation('settings');
  const devices = useConnectionStore((s) => s.devices);
  const nodes = useConnectionStore((s) => s.nodes);
  const profiles = useConnectionStore((s) => s.profiles);
  const {
    targetNodeId,
    device: targetDevice,
    isLocalTransport: targetIsLocalTransport,
    isOfflineLocal: targetIsOfflineLocal,
    nodeKey,
    harnesses: targetHarnesses,
    configSummary: targetConfigSummary,
  } = useSettingsTargetDevice();

  const targetPluginBucket = usePluginStore((s) => {
    if (targetNodeId && s.byNode[targetNodeId]) {
      return s.byNode[targetNodeId];
    }
    if (!targetNodeId || s.activeNodeId === targetNodeId || s.activeNodeId === 'default') {
      return { plugins: s.plugins, pluginsEnabled: s.pluginsEnabled };
    }
    return null;
  });

  const marketplaceSummary = targetConfigSummary?.marketplace ?? null;
  const marketplacePluginsEnabled =
    marketplaceSummary?.pluginsEnabled ?? targetPluginBucket?.pluginsEnabled ?? true;
  const marketplacePendingApprovals = React.useMemo(() => {
    const untrustedCount = targetPluginBucket
      ? targetPluginBucket.plugins.filter(
          (p) =>
            !p.trusted ||
            p.state === 'untrusted' ||
            p.discoveryApprovalState === 'needs_approval',
        ).length
      : 0;
    return Math.max(marketplaceSummary?.liveMetrics.pendingApprovals ?? 0, untrustedCount);
  }, [marketplaceSummary?.liveMetrics.pendingApprovals, targetPluginBucket]);

  const { externalHarnessUnregisteredTotal } = useModelRegistryOverview(nodeKey);

  const customKeybindingsCount = useUiStore((s) => Object.keys(s.customKeybindings).length);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const navHoverPlate = useHoverPlate({ coalesce: true });
  const [desktopVersionLabel, setDesktopVersionLabel] = React.useState<string | null>(null);
  const [localProxyMode, setLocalProxyMode] = React.useState<NetworkProxyMode | null>(null);

  const capabilities = getPlatformCapabilities();
  const isElectron = capabilities.runtime === 'electron';
  const canUseLocalRuntime = capabilities.canProbeLocalDaemon || capabilities.canSpawnSidecar;

  React.useEffect(() => {
    if (!isElectron) return;
    let active = true;
    let unsub: (() => void) | undefined;
    try {
      const proxyBridge = getVerdorClient()?.proxy;
      if (!proxyBridge) return;
      void proxyBridge
        .getLocalConfig()
        .then((snap) => {
          if (active && snap?.config?.mode) {
            setLocalProxyMode(snap.config.mode);
          }
        })
        .catch(() => {});
      if (typeof proxyBridge.onLocalStateChanged === 'function') {
        unsub = proxyBridge.onLocalStateChanged((snap) => {
          if (active && snap?.config?.mode) {
            setLocalProxyMode(snap.config.mode);
          }
        });
      }
    } catch {
      // 测试环境或客户端未初始化时静默省略
    }
    return () => {
      active = false;
      unsub?.();
    };
  }, [isElectron]);

  const targetIsLocal =
    targetIsOfflineLocal ||
    (targetDevice !== null ? targetDevice.isLocal : targetIsLocalTransport);
  const resolvedProxyMode: NetworkProxyMode | null = targetIsOfflineLocal
    ? localProxyMode
    : (targetConfigSummary?.networkProxy?.mode ?? (targetIsLocal ? localProxyMode : null));

  const hasSearchResults = Boolean(searchResultsNode);
  React.useEffect(() => {
    navHoverPlate.hide();
  }, [hasSearchResults, isMobile, navHoverPlate.hide]);

  React.useEffect(() => {
    if (!isMobile) return;
    let active = true;
    try {
      const updater = getVerdorClient()?.updater;
      if (!updater) return;
      void updater
        .getUpdateState()
        .then((snap) => {
          if (active && snap?.desktopVersion) {
            setDesktopVersionLabel(`v${snap.desktopVersion.replace(/^v/i, '')}`);
          }
        })
        .catch(() => {});
    } catch {
      // 测试环境或客户端未初始化时静默省略
    }
    return () => {
      active = false;
    };
  }, [isMobile]);

  // 计算可用设备节点数：优先读取统一去重设备池，旧单节点态回退合并本机与支持档案
  const deviceCount = React.useMemo(() => {
    if (devices.length > 0) {
      return devices.length;
    }
    const knownIds = new Set<string>();
    if (canUseLocalRuntime) {
      knownIds.add('__local__');
    }
    const supportedProfiles = profiles.filter((profile) =>
      capabilities.supportedTransports.includes(profile.transport),
    );
    for (const profile of supportedProfiles) {
      knownIds.add(`profile:${profile.id}`);
    }
    for (const node of nodes) {
      if (node.mode === 'ephemeral' || node.mode === 'persistent') {
        knownIds.add('__local__');
      } else if (!supportedProfiles.some((p) => p.id === node.nodeId || p.name === node.label)) {
        knownIds.add(`node:${node.nodeId}`);
      }
    }
    return knownIds.size;
  }, [canUseLocalRuntime, capabilities.supportedTransports, devices.length, nodes, profiles]);

  // 统计当前目标设备已就绪的智能体引擎数（仅在 > 0 时呈现克制微标）
  const readyAgentsCount = React.useMemo(
    () => targetHarnesses.filter((h) => h.available).length,
    [targetHarnesses],
  );

  const navSections = React.useMemo(() => getSettingsNavSections(t), [t]);

  const { appGroups, deviceGroups, aboutSection } = React.useMemo(() => {
    const byGroup = new Map<SettingsCategoryGroupId, SettingsNavSectionMeta[]>();
    for (const id of NAV_GROUP_IDS) {
      byGroup.set(id, []);
    }
    let about: SettingsNavSectionMeta | null = null;
    for (const section of navSections) {
      if (section.id === 'about') {
        about = section;
        continue;
      }
      byGroup.get(section.group)?.push(section);
    }
    const buildGroups = (ids: readonly SettingsCategoryGroupId[]) =>
      ids
        .map((id) => ({
          id,
          label: t(`searchIndex.groups.${id}`),
          items: byGroup.get(id) ?? [],
        }))
        .filter((g) => g.items.length > 0);

    return {
      appGroups: buildGroups(['preferences', 'system']),
      deviceGroups: buildGroups(['models_agents', 'workspace_data']),
      aboutSection: about,
    };
  }, [navSections, t]);

  const hasSearchQuery = searchQuery.trim().length > 0;
  const escHint = formatKeybindingHint('escape') || 'Esc';
  const searchShortcutHint = formatKeybindingHint('mod+f') || '⌘F';

  const handleSelectNavItem = (sectionId: SettingsSectionId) => {
    if (searchQuery) {
      onSearchQueryChange('');
    }
    onSelectSection(sectionId);
  };

  const renderNavButton = (item: SettingsNavSectionMeta, usePlate = true) => {
    const isActive = !hasSearchQuery && activeSection === item.id;
    return (
      <button
        key={item.id}
        type="button"
        data-slot={`settings-nav-item-${item.id}`}
        data-settings-scope={item.scope}
        aria-current={isActive ? 'page' : undefined}
        onClick={() => handleSelectNavItem(item.id)}
        onMouseEnter={usePlate ? (event) => navHoverPlate.moveTo(event.currentTarget) : undefined}
        onFocus={usePlate ? (event) => navHoverPlate.moveTo(event.currentTarget) : undefined}
        className={cn(
          'relative z-[1] flex h-[32px] w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-[13px] tx-fast cursor-pointer',
          !isMobile && 'px-2 text-sm text-foreground/90',
          isActive
            ? 'bg-sidebar-accent font-medium text-foreground'
            : usePlate
              ? isMobile
                ? 'font-normal text-muted-foreground/90 hover:text-foreground'
                : 'hover:text-foreground'
              : isMobile
                ? 'font-normal text-muted-foreground/90 hover:bg-sidebar-accent/70 hover:text-foreground'
                : 'hover:bg-sidebar-accent/70 hover:text-foreground',
        )}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className={cn(
              'inline-flex shrink-0 items-center justify-center tx-fast',
              !isMobile || isActive ? 'text-foreground' : 'text-muted-foreground/80',
            )}
          >
            {renderNavIcon(item.icon)}
          </span>
          <span className="truncate">{item.title}</span>
        </span>

        <span className="flex shrink-0 items-center gap-1.5">
          {item.id === 'shortcuts' && customKeybindingsCount > 0 ? (
            <span
              data-slot="settings-nav-shortcuts-badge"
              className="tabular inline-flex min-w-[18px] items-center justify-center rounded-full bg-background/70 px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-muted-foreground"
            >
              {customKeybindingsCount}
            </span>
          ) : null}

          {item.id === 'agents' && externalHarnessUnregisteredTotal > 0 ? (
            <span
              data-slot="settings-nav-agents-unmatched-badge"
              title={t('nav.unmatchedModelsTitle', { count: externalHarnessUnregisteredTotal })}
              className="tabular inline-flex min-w-[18px] items-center justify-center rounded-full border border-amber/35 bg-amber/10 px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-amber"
            >
              {t('nav.unmatchedModelsBadge', { count: externalHarnessUnregisteredTotal })}
            </span>
          ) : null}

          {item.id === 'agents' && readyAgentsCount > 0 ? (
            <span
              data-slot="settings-nav-agents-badge"
              className="tabular inline-flex min-w-[18px] items-center justify-center rounded-full bg-background/70 px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-muted-foreground"
            >
              {readyAgentsCount}
            </span>
          ) : null}

          {item.id === 'marketplace' && !marketplacePluginsEnabled ? (
            <span
              data-slot="settings-nav-marketplace-disabled-badge"
              className="tabular inline-flex min-w-[18px] items-center justify-center rounded-full bg-background/70 px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-muted-foreground"
            >
              {t('nav.marketplaceDisabledBadge')}
            </span>
          ) : null}

          {item.id === 'marketplace' &&
          marketplacePluginsEnabled &&
          marketplacePendingApprovals > 0 ? (
            <span
              data-slot="settings-nav-marketplace-pending-badge"
              title={t('nav.marketplacePendingTitle', { count: marketplacePendingApprovals })}
              className="tabular inline-flex min-w-[18px] items-center justify-center rounded-full border border-amber/35 bg-amber/10 px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-amber"
            >
              {t('nav.marketplacePendingBadge', { count: marketplacePendingApprovals })}
            </span>
          ) : null}

          {item.id === 'proxy' &&
          (resolvedProxyMode === 'manual' || resolvedProxyMode === 'direct') ? (
            <span
              data-slot="settings-nav-proxy-badge"
              className="tabular inline-flex min-w-[18px] items-center justify-center rounded-full bg-background/70 px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-muted-foreground"
            >
              {resolvedProxyMode === 'manual'
                ? t('nav.proxyManualBadge')
                : t('nav.proxyDirectBadge')}
            </span>
          ) : null}

          {item.id === 'devices' ? (
            <span
              data-slot="settings-nav-devices-badge"
              className="tabular inline-flex min-w-[18px] items-center justify-center rounded-full bg-background/70 px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-muted-foreground"
            >
              {deviceCount}
            </span>
          ) : null}

          {isMobile ? (
            <ChevronRight
              aria-hidden="true"
              className="size-3.5 text-muted-foreground/80"
              strokeWidth={1.75}
            />
          ) : null}
        </span>
      </button>
    );
  };

  const groupHeadingClass = isMobile
    ? 'truncate px-2.5 pb-1 text-[11px] font-medium tracking-[0.01em] text-muted-foreground/70'
    : 'truncate px-2 pb-1.5 text-[13px] leading-5 text-muted-foreground';
  const renderGroup = (group: (typeof appGroups)[number]) => (
    <div key={group.id} className="flex min-w-0 shrink-0 flex-col gap-0.5">
      <div className={groupHeadingClass}>{group.label}</div>
      {group.items.map((item) => renderNavButton(item, true))}
    </div>
  );

  return (
    <aside
      aria-label={t('nav.asideAriaLabel')}
      data-slot="settings-nav"
      className={cn(
        'flex min-h-0 flex-col gap-3 bg-[var(--sidebar)] px-3.5 py-4 select-none',
        isMobile
          ? 'w-full flex-1'
          : cn('w-[240px] shrink-0 gap-0 pr-3 pb-3 pl-2', isElectron ? 'pt-[52px]' : 'pt-12'),
        className,
      )}
    >
      {!isMobile ? (
        <div className="mb-2 truncate pl-2 text-lg leading-8 font-medium text-foreground">
          {t('nav.heading')}
        </div>
      ) : null}

      {/* 置顶极简搜索框 */}
      <div className="relative flex items-center">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground/75"
          strokeWidth={1.75}
        />
        <input
          ref={searchInputRef}
          type="text"
          value={searchQuery}
          onChange={(event) => onSearchQueryChange(event.target.value)}
          onKeyDown={onSearchKeyDown}
          placeholder={isMobile ? t('nav.searchPlaceholderMobile') : t('nav.searchPlaceholderDesktop')}
          aria-label={t('nav.searchAriaLabel')}
          data-slot="settings-nav-search"
          className={cn(
            'h-8 w-full rounded-lg border border-border/60 bg-background/65 pr-11 pl-8 text-[12.5px] text-foreground placeholder:text-muted-foreground/70 select-text tx-fast',
            !isMobile && 'border-input/80 bg-background/50 text-[13px] hover:border-input',
            'focus:border-primary/60 focus:bg-background focus:outline-none',
          )}
        />
        {searchQuery.length > 0 ? (
          <button
            type="button"
            aria-label={t('nav.clearSearchAriaLabel')}
            data-slot="settings-nav-search-clear"
            onClick={() => {
              onSearchQueryChange('');
              searchInputRef?.current?.focus();
            }}
            className="absolute right-1.5 inline-flex size-5 items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            <X className="size-3" strokeWidth={1.75} aria-hidden="true" />
          </button>
        ) : !isMobile ? (
          <kbd
            aria-hidden="true"
            className="pointer-events-none absolute right-2 inline-flex h-[18px] items-center rounded-sm px-1 font-mono text-[10px] font-medium text-muted-foreground/75"
          >
            {searchShortcutHint}
          </kbd>
        ) : null}
      </div>

      {/* 通用应用级 → 显性「设置对象」作用域分水岭 → 设备专属条目 */}
      {searchResultsNode ? (
        <div className={cn('min-h-0 flex-1 overflow-y-auto', isMobile && 'rounded-lg bg-background p-2.5')}>
          {searchResultsNode}
        </div>
      ) : (
        <nav
          aria-label={t('nav.listAriaLabel')}
          className={cn(
            'flex min-h-0 flex-1 flex-col overflow-y-auto',
            isMobile ? 'no-scrollbar pr-0.5 pt-0.5' : 'pt-[22px] pb-2',
          )}
        >
          <div
            ref={navHoverPlate.containerRef}
            onMouseLeave={navHoverPlate.hide}
            className={cn('relative flex flex-col', isMobile ? 'gap-3' : 'gap-[22px]')}
          >
            <div
              ref={navHoverPlate.plateRef}
              data-slot="settings-nav-hover-plate"
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute top-0 left-0 rounded-lg bg-sidebar-accent/70 opacity-0',
                resolvedMotionMode === 'off'
                  ? 'transition-none'
                  : 'transition-[transform,height,width,opacity] duration-150 ease-out',
              )}
            />
            {appGroups.map(renderGroup)}

            {/* 显性作用域分水岭：切换当前管理的设备对象 */}
            <div
              data-slot="settings-nav-scope-divider"
              onMouseEnter={navHoverPlate.hide}
              className={cn(
                'relative z-[1] flex min-w-0 shrink-0 flex-col border-t border-sidebar-border/80',
                isMobile ? 'mt-1 gap-1.5 pt-3' : 'gap-1 pt-4',
              )}
            >
              <div className={isMobile ? 'truncate px-2.5 text-[11px] font-medium text-muted-foreground/75' : groupHeadingClass}>
                {t('nav.scopeHeading')}
              </div>
              <ContextualDeviceScopePill
                className={cn(
                  'h-8 w-full max-w-none justify-between rounded-lg shadow-none',
                  isMobile
                    ? 'border-border/65 bg-background/70 px-2.5 text-[12.5px]'
                    : 'border-border/65 bg-background/55 px-2.5 text-[13px] hover:border-input hover:bg-background/90',
                )}
              />
            </div>

            {deviceGroups.map(renderGroup)}
          </div>
        </nav>
      )}

      {/* 底部固定「关于与更新」入口与轻量快捷键脚栏 */}
      <div
        className={
          isMobile
            ? 'flex flex-col gap-2 border-t border-sidebar-border/80 pt-2.5'
            : 'shrink-0 border-t border-sidebar-border/75 pt-2.5'
        }
      >
        {aboutSection ? renderNavButton(aboutSection, false) : null}
        {isMobile && <div className="flex items-center justify-between gap-2 px-2 text-[11px] text-muted-foreground/80">
          <span className="inline-flex items-center gap-1.5">
            <span>{t('nav.escPrefix')}</span>
            <kbd className="inline-flex h-[18px] min-w-[22px] items-center justify-center rounded-sm border border-border/65 bg-background/70 px-1.5 font-mono text-[10px] font-medium text-foreground/85">
              {escHint}
            </kbd>
            <span>{t('nav.escSuffix')}</span>
          </span>
          {desktopVersionLabel ? (
            <span className="tabular font-mono text-[10.5px] text-muted-foreground/75">
              {desktopVersionLabel}
            </span>
          ) : null}
        </div>}
      </div>
    </aside>
  );
};
SettingsNav.displayName = 'SettingsNav';

// ==============================
// 私有图标映射辅助
// ==============================

// 将分类元数据中的语义图标名映射为统一描边粗细（1.75px）的 Lucide 图标。
function renderNavIcon(iconName: string): React.ReactNode {
  const cls = 'size-[15px]';
  switch (iconName) {
    case 'palette':
      return <Palette className={cls} strokeWidth={1.75} />;
    case 'type':
      return <Type className={cls} strokeWidth={1.75} />;
    case 'keyboard':
      return <Keyboard className={cls} strokeWidth={1.75} />;
    case 'bell':
      return <Bell className={cls} strokeWidth={1.75} />;
    case 'key-round':
      return <KeyRound className={cls} strokeWidth={1.75} />;
    case 'bot':
      return <Bot className={cls} strokeWidth={1.75} />;
    case 'sparkles':
      return <Sparkles className={cls} strokeWidth={1.75} />;
    case 'store':
      return <Store className={cls} strokeWidth={1.75} />;
    case 'puzzle':
      return <Puzzle className={cls} strokeWidth={1.75} />;
    case 'file-text':
      return <FileText className={cls} strokeWidth={1.75} />;
    case 'folder-git-2':
      return <FolderGit2 className={cls} strokeWidth={1.75} />;
    case 'globe':
      return <Globe className={cls} strokeWidth={1.75} />;
    case 'monitor':
      return <Monitor className={cls} strokeWidth={1.75} />;
    case 'network':
      return <Network className={cls} strokeWidth={1.75} />;
    case 'history':
      return <History className={cls} strokeWidth={1.75} />;
    case 'laptop':
      return <Laptop className={cls} strokeWidth={1.75} />;
    case 'info':
      return <Info className={cls} strokeWidth={1.75} />;
    default:
      return <Palette className={cls} strokeWidth={1.75} />;
  }
}
