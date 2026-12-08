/**
 * `[Renderer]` 设置悬浮大卡片左侧导览栏（活跃设备切换头 + 跨 7 域即时搜索 + 3 组 7 大分类，对应 `design/0025`）。
 */

import * as React from 'react';
import {
  Bot,
  ChevronRight,
  FolderOpen,
  Info,
  Keyboard,
  Laptop,
  Palette,
  Puzzle,
  Search,
  Type,
  X,
} from 'lucide-react';
import { StatusSpine } from '@/components/ui/status-badge';
import { formatKeybindingHint } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useProjectStore } from '@/stores/project.store';
import type { SettingsSectionId } from '@/stores/ui.store';
import { SETTINGS_NAV_SECTIONS } from './searchIndex';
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
  /** 可选搜索输入框引用，供模态窗快捷键或清空后聚焦使用。 */
  readonly searchInputRef?: React.RefObject<HTMLInputElement | null>;
  /** 是否处于窄屏全屏双步目录模式（`< 768px` 时铺满容器宽度）。 */
  readonly isMobile?: boolean;
  /** 可选窄屏搜索结果节点：传入时保持头部搜索框挂载且仅替换下方分组导览区域，防止输入焦点与输入法中断。 */
  readonly mobileSearchResultsNode?: React.ReactNode;
  /** 可选额外样式类名。 */
  readonly className?: string;
}

/** 左侧导览的三段语义分组有序定义。 */
const NAV_GROUP_ORDER: readonly {
  readonly id: SettingsCategoryGroupId;
  readonly label: string;
}[] = Object.freeze([
  { id: 'preferences', label: '偏好与视觉' },
  { id: 'workspace', label: '工作区与能力' },
  { id: 'system', label: '系统与连接' },
]);

/** 桌面端脚栏轻量版本展示标识。 */
const DESKTOP_VERSION_LABEL = 'v0.1.0';

/**
 * `[Renderer]` 设置大卡片左侧导览栏：统一收口活跃设备头、即时搜索框与 3 组 7 大一级分类。
 *
 * @remarks
 * - 桌面宽屏固定 `232px` 宽，表面使用 `--sidebar` 与右侧内容区形成清晰层级对比；
 * - 窄屏 `< 768px` 目录步中铺满展示，点击任一分类或设备切换头即可进入对应详情步；
 * - 实时消费 `useConnectionStore`、`useProjectStore` 与 `usePluginStore`，展示已授权项目数、
 *   可用设备数以及待确认信任插件的琥珀提示点。
 */
export const SettingsNav: React.FC<SettingsNavProps> = ({
  activeSection,
  onSelectSection,
  searchQuery,
  onSearchQueryChange,
  searchInputRef,
  isMobile = false,
  mobileSearchResultsNode,
  className,
}) => {
  const connection = useConnectionStore((s) => s.connection);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const nodes = useConnectionStore((s) => s.nodes);
  const profiles = useConnectionStore((s) => s.profiles);

  const registeredRepoCount = useProjectStore((s) => s.registeredRepos.length);
  const hasUntrustedPlugins = usePluginStore((s) =>
    s.plugins.some((plugin) => !plugin.trusted || plugin.state === 'untrusted'),
  );

  const capabilities = getPlatformCapabilities();
  const canUseLocalRuntime = capabilities.canProbeLocalDaemon || capabilities.canSpawnSidecar;

  // 计算可用设备节点数：合并本机设备、当前平台支持传输协议的远端档案与额外节点
  const deviceCount = React.useMemo(() => {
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
  }, [canUseLocalRuntime, capabilities.supportedTransports, nodes, profiles]);

  // 推导顶部活跃设备切换头的友好名称、副标与连通状态点
  const deviceHeader = React.useMemo(() => {
    const activeNode = activeNodeId
      ? nodes.find((node) => node.nodeId === activeNodeId)
      : undefined;
    const matchedProfile = activeNode
      ? profiles.find((p) => p.id === activeNode.nodeId || p.name === activeNode.label)
      : undefined;

    let name = '未连接设备';
    let subLabel = '点击管理设备与连接';

    if (connection.mode === 'persistent') {
      name = '本机设备 · 后台常驻';
      subLabel =
        connection.status === 'connected'
          ? '本机服务运行中'
          : connection.status === 'connecting'
            ? '正在连接本机服务…'
            : '连接异常，点击查看';
    } else if (connection.mode === 'ephemeral') {
      name = '本机设备 · 随应用运行';
      subLabel =
        connection.status === 'connected'
          ? '本机服务已就绪'
          : connection.status === 'connecting'
            ? '正在启动本机服务…'
            : '连接异常，点击查看';
    } else if (connection.mode === 'remote') {
      name =
        matchedProfile?.name ||
        activeNode?.label ||
        connection.handshake?.hostname ||
        '远端设备';
      subLabel =
        connection.status === 'connected'
          ? '远端设备已连接'
          : connection.status === 'connecting'
            ? '正在建立远端连接…'
            : '远端连接异常';
    } else if (activeNode) {
      name = activeNode.label || '本机设备';
      subLabel = activeNode.status === 'connected' ? '已连接' : '未连接';
    }

    const dotClass =
      connection.status === 'connected'
        ? 'bg-primary'
        : connection.status === 'connecting'
          ? 'bg-[var(--verdor-amber)] dot-running'
          : connection.status === 'error'
            ? 'bg-destructive'
            : 'bg-muted-foreground/55';

    return { name, subLabel, dotClass };
  }, [activeNodeId, connection, nodes, profiles]);

  const groupedSections = React.useMemo(() => {
    const byGroup = new Map<SettingsCategoryGroupId, SettingsNavSectionMeta[]>();
    for (const group of NAV_GROUP_ORDER) {
      byGroup.set(group.id, []);
    }
    for (const section of SETTINGS_NAV_SECTIONS) {
      byGroup.get(section.group)?.push(section);
    }
    return NAV_GROUP_ORDER.map((group) => ({
      ...group,
      items: byGroup.get(group.id) ?? [],
    }));
  }, []);

  const hasSearchQuery = searchQuery.trim().length > 0;
  const escHint = formatKeybindingHint('escape') || 'Esc';

  const handleDeviceHeadClick = () => {
    if (searchQuery) {
      onSearchQueryChange('');
    }
    onSelectSection('devices');
  };

  const handleSelectNavItem = (sectionId: SettingsSectionId) => {
    if (searchQuery) {
      onSearchQueryChange('');
    }
    onSelectSection(sectionId);
  };

  return (
    <aside
      aria-label="设置分类导览"
      data-slot="settings-nav"
      className={cn(
        'flex min-h-0 flex-col gap-2.5 bg-[var(--sidebar)] px-2.5 pt-3 pb-2.5 select-none',
        isMobile ? 'w-full flex-1' : 'w-[232px] shrink-0 border-r border-border',
        className,
      )}
    >
      {/* 顶部活跃设备切换头 */}
      <button
        type="button"
        data-slot="settings-nav-device-head"
        onClick={handleDeviceHeadClick}
        className={cn(
          'group flex w-full items-center justify-between gap-2 rounded-md border border-border bg-card px-2.5 py-2 text-left tx-fast cursor-pointer',
          'hover:border-input hover:bg-accent/70',
          !hasSearchQuery && activeSection === 'devices' && 'border-primary/45 bg-accent/60',
        )}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-primary/25 bg-primary/12 text-primary"
          >
            <Laptop className="size-3.5" strokeWidth={1.75} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[12.5px] font-medium leading-tight text-foreground">
              {deviceHeader.name}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] leading-tight text-muted-foreground">
              <span
                aria-hidden="true"
                className={cn('size-[7px] shrink-0 rounded-full', deviceHeader.dotClass)}
              />
              <span className="truncate">{deviceHeader.subLabel}</span>
            </div>
          </div>
        </div>
        <ChevronRight
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground tx-fast group-hover:translate-x-0.5 group-hover:text-foreground"
          strokeWidth={1.75}
        />
      </button>

      {/* 置顶无框即时搜索框 */}
      <div className="relative flex items-center">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
          strokeWidth={1.75}
        />
        <input
          ref={searchInputRef}
          type="text"
          value={searchQuery}
          onChange={(event) => onSearchQueryChange(event.target.value)}
          placeholder="搜索设置项…"
          aria-label="搜索设置项"
          data-slot="settings-nav-search"
          className={cn(
            'h-8 w-full rounded-md border border-border bg-background/85 pr-7 pl-8 text-[12.5px] text-foreground placeholder:text-muted-foreground tx-fast',
            'focus:border-primary/70 focus:bg-card focus:outline-none',
          )}
        />
        {searchQuery.length > 0 ? (
          <button
            type="button"
            aria-label="清空搜索"
            data-slot="settings-nav-search-clear"
            onClick={() => {
              onSearchQueryChange('');
              searchInputRef?.current?.focus();
            }}
            className="absolute right-1.5 inline-flex size-5 items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            <X className="size-3" strokeWidth={1.75} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {/* 3 组 7 大一级分类导览或窄屏搜索结果面板 */}
      {mobileSearchResultsNode ? (
        <div className="min-h-0 flex-1 overflow-y-auto rounded-lg bg-background p-2.5">
          {mobileSearchResultsNode}
        </div>
      ) : (
        <nav aria-label="设置分组列表" className="no-scrollbar flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-0.5">
          {groupedSections.map((group) => (
            <div key={group.id} className="flex flex-col gap-0.5">
              <div className="px-2.5 pt-0.5 pb-1 text-[11.5px] font-medium tracking-[0.01em] text-muted-foreground">
                {group.label}
              </div>
              {group.items.map((item) => {
                const isActive = !hasSearchQuery && activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-slot={`settings-nav-item-${item.id}`}
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => handleSelectNavItem(item.id)}
                    className={cn(
                      'relative flex h-[34px] w-full items-center justify-between gap-2 rounded-md pl-3 pr-2.5 text-left text-[13px] tx-fast cursor-pointer',
                      isActive
                        ? 'bg-card font-medium text-foreground shadow-2xs'
                        : 'font-normal text-muted-foreground hover:bg-secondary/80 hover:text-foreground',
                    )}
                  >
                    <StatusSpine
                      tone={isActive ? 'primary' : 'none'}
                      className="top-1.5 bottom-1.5"
                    />
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span
                        aria-hidden="true"
                        className={cn(
                          'inline-flex shrink-0 items-center justify-center tx-fast',
                          isActive ? 'text-primary' : 'text-muted-foreground',
                        )}
                      >
                        {renderNavIcon(item.icon)}
                      </span>
                      <span className="truncate">{item.title}</span>
                    </span>

                    <span className="flex shrink-0 items-center gap-1.5">
                      {item.id === 'projects' ? (
                        <span
                          data-slot="settings-nav-projects-badge"
                          className="tabular inline-flex min-w-[20px] items-center justify-center rounded-full bg-secondary px-1.5 py-0.5 text-[11px] font-medium leading-none text-muted-foreground"
                        >
                          {registeredRepoCount}
                        </span>
                      ) : null}

                      {item.id === 'devices' ? (
                        <span
                          data-slot="settings-nav-devices-badge"
                          className="tabular inline-flex min-w-[20px] items-center justify-center rounded-full bg-secondary px-1.5 py-0.5 text-[11px] font-medium leading-none text-muted-foreground"
                        >
                          {deviceCount}
                        </span>
                      ) : null}

                      {item.id === 'extensions' && hasUntrustedPlugins ? (
                        <span
                          data-slot="settings-nav-extensions-alert"
                          aria-label="存在待确认信任的插件"
                          title="存在待确认信任的插件"
                          className="size-[7px] rounded-full bg-[var(--verdor-amber)]"
                        />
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
              })}
            </div>
          ))}
        </nav>
      )}

      {/* 脚栏：Esc 返回对话提示 + 轻量版本号 */}
      <div className="flex items-center justify-between gap-2 border-t border-border px-1.5 pt-2.5 text-[11.5px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span>按</span>
          <kbd className="inline-flex h-[19px] min-w-[24px] items-center justify-center rounded-sm border border-border bg-secondary px-1.5 font-mono text-[10.5px] font-medium text-foreground">
            {escHint}
          </kbd>
          <span>返回对话</span>
        </span>
        <span className="tabular font-mono text-[11px] text-muted-foreground/85">
          {DESKTOP_VERSION_LABEL}
        </span>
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
    case 'folder-open':
      return <FolderOpen className={cls} strokeWidth={1.75} />;
    case 'bot':
      return <Bot className={cls} strokeWidth={1.75} />;
    case 'puzzle':
      return <Puzzle className={cls} strokeWidth={1.75} />;
    case 'laptop':
      return <Laptop className={cls} strokeWidth={1.75} />;
    case 'keyboard':
      return <Keyboard className={cls} strokeWidth={1.75} />;
    case 'info':
      return <Info className={cls} strokeWidth={1.75} />;
    default:
      return <Palette className={cls} strokeWidth={1.75} />;
  }
}
