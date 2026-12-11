/**
 * `[Renderer]` 设置悬浮大卡片左侧导览栏 V2（置顶无框搜索 + 4 组 · 10 项扁平分类，对应 `design/0045`）。
 *
 * @remarks
 * - 彻底移除旧版左上角设备卡片，避免对本机/应用级偏好项产生作用域误导；
 * - 顶部直置搜索框并展示快捷键提示，下方为 4 组 10 项无嵌套扁平菜单；
 * - 实时消费 `useConnectionStore`、`useProjectStore`、`usePluginStore` 与 `useUiStore`，
 *   仅以克制的数字微标或琥珀提示点呈现必要计数与待处理状态。
 */

import * as React from 'react';
import {
  Bot,
  ChevronRight,
  FolderGit2,
  History,
  Info,
  KeyRound,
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
import { useUiStore, type SettingsSectionId } from '@/stores/ui.store';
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
  /** 可选搜索输入框引用，供模态窗快捷键（⌘F / Ctrl+F）或清空后聚焦使用。 */
  readonly searchInputRef?: React.RefObject<HTMLInputElement | null>;
  /** 是否处于窄屏全屏双步目录模式（`< 768px` 时铺满容器宽度）。 */
  readonly isMobile?: boolean;
  /** 可选窄屏搜索结果节点：传入时保持头部搜索框挂载且仅替换下方分组导览区域，防止输入焦点与输入法中断。 */
  readonly mobileSearchResultsNode?: React.ReactNode;
  /** 可选额外样式类名。 */
  readonly className?: string;
}

/** 左侧导览的四段语义分组有序定义（对应 `design/0045` §2.1）。 */
const NAV_GROUP_ORDER: readonly {
  readonly id: SettingsCategoryGroupId;
  readonly label: string;
}[] = Object.freeze([
  { id: 'preferences', label: '偏好与视觉' },
  { id: 'models_agents', label: '模型与能力' },
  { id: 'workspace_data', label: '工作区与数据' },
  { id: 'system', label: '系统与设备' },
]);

/** 桌面端脚栏轻量版本展示标识。 */
const DESKTOP_VERSION_LABEL = 'v0.1.0';

/**
 * `[Renderer]` 设置大卡片左侧导览栏 V2：置顶搜索框 + 4 组 10 项扁平菜单。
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
  const nodes = useConnectionStore((s) => s.nodes);
  const profiles = useConnectionStore((s) => s.profiles);

  const registeredRepoCount = useProjectStore((s) => s.registeredRepos.length);
  const hasUntrustedPlugins = usePluginStore((s) =>
    s.plugins.some((plugin) => !plugin.trusted || plugin.state === 'untrusted'),
  );
  const customKeybindingsCount = useUiStore((s) => Object.keys(s.customKeybindings).length);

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

  // 统计当前已就绪的智能体引擎数（仅在 > 0 时呈现克制微标）
  const readyAgentsCount = React.useMemo(
    () => connection.harnesses.filter((h) => h.available).length,
    [connection.harnesses],
  );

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
  const searchShortcutHint = formatKeybindingHint('mod+f') || '⌘F';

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
        'flex min-h-0 flex-col gap-3 bg-[var(--sidebar)] p-3 select-none',
        isMobile ? 'w-full flex-1' : 'w-[232px] shrink-0 border-r border-border/75',
        className,
      )}
    >
      {/* 置顶无框即时搜索框（不再放置误导作用域的顶部设备卡片） */}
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
            'h-8 w-full rounded-lg border border-border/80 bg-card pr-11 pl-8 text-[13px] text-foreground placeholder:text-muted-foreground/75 select-text tx-fast',
            'focus:border-primary/70 focus:outline-none',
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
        ) : !isMobile ? (
          <kbd
            aria-hidden="true"
            className="pointer-events-none absolute right-2 inline-flex h-[18px] items-center rounded-sm border border-border/80 bg-secondary px-1 font-mono text-[10px] font-medium text-muted-foreground"
          >
            {searchShortcutHint}
          </kbd>
        ) : null}
      </div>

      {/* 4 组 10 项一级分类导览或窄屏搜索结果面板 */}
      {mobileSearchResultsNode ? (
        <div className="min-h-0 flex-1 overflow-y-auto rounded-lg bg-background p-2.5">
          {mobileSearchResultsNode}
        </div>
      ) : (
        <nav
          aria-label="设置分组列表"
          className="no-scrollbar flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto pr-0.5 pt-0.5"
        >
          {groupedSections.map((group) => (
            <div key={group.id} className="flex flex-col gap-0.5">
              <div className="px-2.5 pb-1 text-[11.5px] font-medium tracking-[0.01em] text-muted-foreground/80">
                {group.label}
              </div>
              {group.items.map((item) => {
                const isActive = !hasSearchQuery && activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-slot={`settings-nav-item-${item.id}`}
                    data-settings-scope={item.scope}
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => handleSelectNavItem(item.id)}
                    className={cn(
                      'relative flex h-[33px] w-full items-center justify-between gap-2 overflow-hidden rounded-lg pl-3 pr-2.5 text-left text-[13px] tx-fast cursor-pointer',
                      isActive
                        ? 'border border-border/70 bg-card font-medium text-primary shadow-2xs dark:text-foreground'
                        : 'border border-transparent font-normal text-muted-foreground hover:bg-secondary/90 hover:text-foreground',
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
                      {item.id === 'shortcuts' && customKeybindingsCount > 0 ? (
                        <span
                          data-slot="settings-nav-shortcuts-badge"
                          className="tabular inline-flex min-w-[20px] items-center justify-center rounded-full bg-secondary px-1.5 py-0.5 text-[11px] font-medium leading-none text-muted-foreground"
                        >
                          {customKeybindingsCount}
                        </span>
                      ) : null}

                      {item.id === 'agents' && readyAgentsCount > 0 ? (
                        <span
                          data-slot="settings-nav-agents-badge"
                          className="tabular inline-flex min-w-[20px] items-center justify-center rounded-full bg-secondary px-1.5 py-0.5 text-[11px] font-medium leading-none text-muted-foreground"
                        >
                          {readyAgentsCount}
                        </span>
                      ) : null}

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
    case 'keyboard':
      return <Keyboard className={cls} strokeWidth={1.75} />;
    case 'key-round':
      return <KeyRound className={cls} strokeWidth={1.75} />;
    case 'bot':
      return <Bot className={cls} strokeWidth={1.75} />;
    case 'puzzle':
      return <Puzzle className={cls} strokeWidth={1.75} />;
    case 'folder-git-2':
      return <FolderGit2 className={cls} strokeWidth={1.75} />;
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
