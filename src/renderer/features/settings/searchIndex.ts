/**
 * `[Renderer]` 设置分类元数据与跨 15 域双语即时搜索索引（`design/0045`、`design/0076`、`design/0087`、`design/0089`）。
 *
 * @remarks
 * 对应设计与规范见 `design/0007`、`design/0024`、`design/0030`、`design/0036`、`design/0040`、
 * `design/0042`、`design/0045`、`design/0073`、`design/0076`、`design/0077`、`design/0080`、
 * `design/0087`、`design/0089` 与 `spec/0007`。
 */

import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { isMacPlatform } from '@/lib/keybindings';
import type { PlatformCapabilities } from '@/platform/capabilities';
import type { SettingsScope, SettingsSectionId } from '@/stores/ui.store';
import type {
  SettingsCapabilityGate,
  SettingsCategoryGroupId,
  SettingsNavSectionMeta,
  SettingsSearchItem,
} from './types';

// ==============================
// 导出翻译器契约与默认翻译函数
// ==============================

/** 设置模块同步翻译器契约（兼容 `useAppTranslation('settings').t` 与默认运行时翻译器）。 */
export type SettingsTranslator = (
  key: string,
  options?: Record<string, unknown>,
) => string;

/** 默认设置命名空间翻译器，按当前激活语种读取 `settings` 词典。 */
export function defaultSettingsT(
  key: string,
  options?: Record<string, unknown>,
): string {
  const result = rendererI18n.t(key, {
    ns: 'settings',
    lng: getActiveRendererLocale(),
    ...(options ?? {}),
  });
  return typeof result === 'string' ? result : String(result);
}

// ==============================
// 私有静态结构描述符（顺序与门控单一真源）
// ==============================

interface SettingsNavSectionBlueprint {
  readonly id: SettingsSectionId;
  readonly group: SettingsCategoryGroupId;
  readonly scope: SettingsScope;
  readonly icon: string;
}

interface SettingsSearchItemBlueprint {
  readonly id: string;
  readonly sectionId: SettingsSectionId;
  readonly rowId: string;
  readonly requiresCapability?: SettingsCapabilityGate;
  readonly marketTarget?: SettingsSearchItem['marketTarget'];
  readonly projectsTarget?: SettingsSearchItem['projectsTarget'];
}

const NAV_SECTION_BLUEPRINTS: readonly SettingsNavSectionBlueprint[] = Object.freeze([
  // 1. 偏好与视觉（本机生效）
  { id: 'appearance', group: 'preferences', scope: 'app', icon: 'palette' },
  { id: 'typography', group: 'preferences', scope: 'app', icon: 'type' },
  { id: 'shortcuts', group: 'preferences', scope: 'app', icon: 'keyboard' },
  { id: 'notifications', group: 'preferences', scope: 'app', icon: 'bell' },

  // 2. 模型与能力（设备专属）
  { id: 'models', group: 'models_agents', scope: 'device', icon: 'key-round' },
  { id: 'agents', group: 'models_agents', scope: 'device', icon: 'bot' },
  { id: 'advanced', group: 'models_agents', scope: 'device', icon: 'sparkles' },
  { id: 'marketplace', group: 'models_agents', scope: 'device', icon: 'store' },
  { id: 'instructions', group: 'models_agents', scope: 'device', icon: 'file-text' },

  // 3. 工作区与数据（设备专属；原「项目与工作树」已收口至独立「项目」板块，见 design/0076）
  { id: 'conversations', group: 'workspace_data', scope: 'device', icon: 'history' },
  { id: 'browser', group: 'workspace_data', scope: 'device', icon: 'globe' },
  { id: 'computer', group: 'workspace_data', scope: 'device', icon: 'monitor' },
  { id: 'proxy', group: 'workspace_data', scope: 'device', icon: 'network' },

  // 4. 系统与设备（本机管理）
  { id: 'devices', group: 'system', scope: 'app', icon: 'laptop' },
  { id: 'about', group: 'system', scope: 'app', icon: 'info' },
]);

const SEARCH_ITEM_BLUEPRINTS: readonly SettingsSearchItemBlueprint[] = Object.freeze([
  // 01. 外观与布局
  { id: 'appearance-theme', sectionId: 'appearance', rowId: 'settings-row-theme' },
  { id: 'appearance-color-palette', sectionId: 'appearance', rowId: 'settings-row-color-palette' },
  { id: 'appearance-ui-language', sectionId: 'appearance', rowId: 'settings-row-ui-language' },
  { id: 'appearance-chat-timeline', sectionId: 'appearance', rowId: 'settings-row-chat-timeline' },
  {
    id: 'appearance-sidebar-group-limit',
    sectionId: 'appearance',
    rowId: 'settings-row-sidebar-group-limit',
  },
  { id: 'appearance-board-placement', sectionId: 'appearance', rowId: 'settings-row-board-placement' },
  { id: 'appearance-motion', sectionId: 'appearance', rowId: 'settings-row-motion' },
  { id: 'appearance-ambient-background', sectionId: 'appearance', rowId: 'settings-row-ambient-background' },
  { id: 'appearance-render-framerate', sectionId: 'appearance', rowId: 'settings-row-render-framerate' },

  // 02. 字体与排版
  { id: 'typography-ui-font-size', sectionId: 'typography', rowId: 'settings-row-ui-font-size' },
  { id: 'typography-markdown-scale', sectionId: 'typography', rowId: 'settings-row-markdown-scale' },
  { id: 'fonts-ui', sectionId: 'typography', rowId: 'settings-row-font-ui' },
  { id: 'fonts-prose', sectionId: 'typography', rowId: 'settings-row-font-prose' },
  { id: 'fonts-code', sectionId: 'typography', rowId: 'settings-row-font-code' },
  { id: 'fonts-code-scale', sectionId: 'typography', rowId: 'settings-row-code-scale' },
  { id: 'fonts-code-ligatures', sectionId: 'typography', rowId: 'settings-row-code-ligatures' },
  { id: 'fonts-reset', sectionId: 'typography', rowId: 'settings-row-font-reset' },

  // 03. 快捷键
  { id: 'about-shortcuts', sectionId: 'shortcuts', rowId: 'settings-row-shortcuts' },

  // 03b. 通知
  { id: 'notifications-enabled', sectionId: 'notifications', rowId: 'settings-row-notifications-enabled' },
  {
    id: 'notifications-macos-notch',
    sectionId: 'notifications',
    rowId: 'settings-row-notifications-macos-style',
    requiresCapability: 'macosNotch',
  },
  { id: 'notifications-privacy', sectionId: 'notifications', rowId: 'settings-row-notifications-lockscreen' },
  {
    id: 'notifications-badge',
    sectionId: 'notifications',
    rowId: 'settings-row-notifications-badge',
    requiresCapability: 'nativeNotifications',
  },

  // 04. 模型与服务商
  { id: 'models-default-chat', sectionId: 'models', rowId: 'settings-row-default-model' },
  { id: 'harnesses-model-providers', sectionId: 'models', rowId: 'settings-row-model-providers' },

  // 05. 智能体引擎
  { id: 'harnesses-agents-native', sectionId: 'agents', rowId: 'settings-row-agents-native' },
  { id: 'harnesses-agents-others', sectionId: 'agents', rowId: 'settings-row-agents-others' },
  { id: 'harnesses-agents-custom', sectionId: 'agents', rowId: 'settings-row-agents-custom' },

  // 06. 高阶能力
  { id: 'harnesses-bamboo-control', sectionId: 'advanced', rowId: 'settings-row-bamboo-control' },
  { id: 'advanced-ai-output-locale', sectionId: 'advanced', rowId: 'settings-row-ai-output-locale' },
  { id: 'harnesses-isolation', sectionId: 'advanced', rowId: 'settings-row-harnesses-isolation' },

  // 06a. 应用市场（设备专属：全局发现、市场源与标准文件夹自动识别，design/0087）
  { id: 'marketplace-enabled', sectionId: 'marketplace', rowId: 'settings-row-marketplace-enabled' },
  {
    id: 'marketplace-auto-use-global',
    sectionId: 'marketplace',
    rowId: 'settings-row-marketplace-auto-use-global',
  },
  {
    id: 'marketplace-trust-mode',
    sectionId: 'marketplace',
    rowId: 'settings-row-marketplace-trust-mode',
  },
  {
    id: 'marketplace-workspace-discovery',
    sectionId: 'marketplace',
    rowId: 'settings-row-marketplace-workspace-discovery',
  },
  {
    id: 'marketplace-builtin-official',
    sectionId: 'marketplace',
    rowId: 'settings-row-marketplace-builtin-official',
  },
  {
    id: 'marketplace-local-markets',
    sectionId: 'marketplace',
    rowId: 'settings-row-marketplace-local-markets',
  },
  {
    id: 'marketplace-auto-updates',
    sectionId: 'marketplace',
    rowId: 'settings-row-marketplace-auto-updates',
  },
  {
    id: 'marketplace-ecosystems',
    sectionId: 'marketplace',
    rowId: 'settings-row-marketplace-ecosystems',
  },
  {
    id: 'marketplace-custom-dirs',
    sectionId: 'marketplace',
    rowId: 'settings-row-marketplace-custom-dirs',
  },

  // 06b. 全局指令与「市场」直达引导项
  { id: 'extensions-global-instructions', sectionId: 'instructions', rowId: 'settings-row-global-instructions' },
  {
    id: 'market-discover',
    sectionId: 'marketplace',
    rowId: 'market-discover',
    marketTarget: { view: 'discover' },
  },
  {
    id: 'extensions-plugins',
    sectionId: 'marketplace',
    rowId: 'market-installed-plugins',
    marketTarget: { view: 'installed', tab: 'plugins' },
  },
  {
    id: 'extensions-mcp',
    sectionId: 'marketplace',
    rowId: 'market-installed-mcp',
    marketTarget: { view: 'installed', tab: 'mcp' },
  },
  {
    id: 'extensions-skills',
    sectionId: 'marketplace',
    rowId: 'market-installed-skills',
    marketTarget: { view: 'installed', tab: 'skills' },
  },

  // 07. 独立「项目」板块快捷引导与工作树回收策略（design/0076）
  {
    id: 'projects-library',
    sectionId: 'conversations',
    rowId: 'projects-hub-library',
    projectsTarget: { view: 'library' },
  },
  {
    id: 'projects-add',
    sectionId: 'conversations',
    rowId: 'projects-hub-add',
    projectsTarget: { view: 'library', add: true },
  },
  {
    id: 'projects-workspaces',
    sectionId: 'conversations',
    rowId: 'projects-hub-workspaces',
    projectsTarget: { view: 'workspace' },
  },
  { id: 'projects-worktree-retention', sectionId: 'conversations', rowId: 'settings-row-worktree-retention' },

  // 08. 对话、回退与隐私
  { id: 'conversations-running-send-mode', sectionId: 'conversations', rowId: 'settings-row-running-send-mode' },
  { id: 'harnesses-rollback-retention', sectionId: 'conversations', rowId: 'settings-row-rollback-retention' },
  { id: 'conversations-archiving', sectionId: 'conversations', rowId: 'settings-row-archiving' },
  {
    id: 'conversations-snapshot-retention',
    sectionId: 'conversations',
    rowId: 'settings-row-snapshot-retention',
  },
  { id: 'appearance-web-preview', sectionId: 'browser', rowId: 'settings-row-web-preview' },
  {
    id: 'appearance-browser-internal-cookies',
    sectionId: 'browser',
    rowId: 'settings-row-browser-internal-cookies',
  },
  {
    id: 'conversations-browser-use',
    sectionId: 'browser',
    rowId: 'settings-row-browser-use',
    requiresCapability: 'nativeBrowser',
  },
  {
    id: 'conversations-computer-use',
    sectionId: 'computer',
    rowId: 'settings-row-computer-use',
    requiresCapability: 'computerControl',
  },
  {
    id: 'computer-use-images',
    sectionId: 'computer',
    rowId: 'settings-row-computer-use-images',
    requiresCapability: 'computerControl',
  },
  {
    id: 'computer-use-apps',
    sectionId: 'computer',
    rowId: 'settings-row-computer-use-apps',
    requiresCapability: 'computerControl',
  },
  {
    id: 'conversations-browser-use-domains',
    sectionId: 'browser',
    rowId: 'settings-row-browser-use-domains',
    requiresCapability: 'nativeBrowser',
  },
  {
    id: 'browser-debug',
    sectionId: 'browser',
    rowId: 'settings-row-browser-debug',
    requiresCapability: 'nativeBrowser',
  },

  // 08b. 网络代理（设备专属，design/0089）
  { id: 'proxy-mode', sectionId: 'proxy', rowId: 'settings-row-proxy-mode' },
  { id: 'proxy-bypass', sectionId: 'proxy', rowId: 'settings-row-proxy-bypass' },
  { id: 'proxy-scope', sectionId: 'proxy', rowId: 'settings-row-proxy-scope' },

  // 09. 设备与连接
  { id: 'devices-nodes', sectionId: 'devices', rowId: 'settings-row-device-nodes' },
  {
    id: 'devices-add-ssh',
    sectionId: 'devices',
    rowId: 'settings-row-add-device',
    requiresCapability: 'sshTunnel',
  },
  { id: 'devices-add-https', sectionId: 'devices', rowId: 'settings-row-add-device' },
  { id: 'devices-verdorhub', sectionId: 'devices', rowId: 'settings-row-verdorhub' },

  // 10. 关于与更新
  { id: 'about-version', sectionId: 'about', rowId: 'settings-row-about-version' },
  {
    id: 'devices-local-launch-mode',
    sectionId: 'about',
    rowId: 'settings-row-local-launch-mode',
    requiresCapability: 'localDaemonControl',
  },
  { id: 'about-diagnostics-hint', sectionId: 'about', rowId: 'settings-row-diagnostics-hint' },
  { id: 'about-export-logs', sectionId: 'about', rowId: 'settings-row-export-logs' },
]);

// ==============================
// 导出动态工厂与兼容静态快照
// ==============================

/**
 * 动态生成设置中心左侧导览 15 个一级分类元数据（严格保持 4 组顺序与作用域不变）。
 */
export function getSettingsNavSections(
  t: SettingsTranslator = defaultSettingsT,
): readonly SettingsNavSectionMeta[] {
  return NAV_SECTION_BLUEPRINTS.map((item) => ({
    id: item.id,
    group: item.group,
    groupLabel: t(`searchIndex.groups.${item.group}`),
    scope: item.scope,
    title: t(`searchIndex.sections.${item.id}.title`),
    subtitle: t(`searchIndex.sections.${item.id}.subtitle`),
    icon: item.icon,
  }));
}

/**
 * 动态生成覆盖所有设置域的双语检索索引（每条 `keywords` 均含中英双语检索词）。
 */
export function getSettingsSearchIndex(
  t: SettingsTranslator = defaultSettingsT,
): readonly SettingsSearchItem[] {
  return SEARCH_ITEM_BLUEPRINTS.map((item) => {
    const rawKeywords = t(`searchIndex.items.${item.id}.keywords`);
    return {
      id: item.id,
      sectionId: item.sectionId,
      rowId: item.rowId,
      title: t(`searchIndex.items.${item.id}.title`),
      description: t(`searchIndex.items.${item.id}.description`),
      keywords: rawKeywords.split(/\s+/).filter(Boolean),
      ...(item.requiresCapability ? { requiresCapability: item.requiresCapability } : {}),
      ...(item.marketTarget ? { marketTarget: item.marketTarget } : {}),
      ...(item.projectsTarget ? { projectsTarget: item.projectsTarget } : {}),
    };
  });
}

/**
 * 向后兼容的设置中心一级分类静态快照（组件渲染请优先调用 {@link getSettingsNavSections}）。
 */
export const SETTINGS_NAV_SECTIONS: readonly SettingsNavSectionMeta[] = getSettingsNavSections();

/**
 * 向后兼容的设置检索索引静态快照（组件检索请优先调用 {@link getSettingsSearchIndex} 或 {@link searchSettingsItems}）。
 */
export const SETTINGS_SEARCH_INDEX: readonly SettingsSearchItem[] = getSettingsSearchIndex();

// ==============================
// 导出能力判定与跨分组检索函数
// ==============================

/**
 * 按分类 ID 动态读取设置分区元数据。
 */
export function getSettingsSectionMeta(
  sectionId: SettingsSectionId,
  t: SettingsTranslator = defaultSettingsT,
): SettingsNavSectionMeta | undefined {
  return getSettingsNavSections(t).find((section) => section.id === sectionId);
}

/**
 * 判断单条设置检索项在当前平台运行时能力矩阵下是否可见可用。
 */
export function isSettingsItemSupported(
  item: SettingsSearchItem,
  capabilities: PlatformCapabilities,
): boolean {
  switch (item.requiresCapability) {
    case 'localDaemonControl':
      return capabilities.canProbeLocalDaemon || capabilities.canSpawnSidecar;
    case 'sshTunnel':
      return capabilities.canUseSshTunnel;
    case 'nativeBrowser':
      return capabilities.canEmbedNativeBrowser;
    case 'computerControl':
      return capabilities.canUseComputerControl;
    case 'nativeNotifications':
      return capabilities.canUseNativeNotifications;
    case 'macosNotch':
      return capabilities.canUseNativeNotifications && isMacPlatform();
    default:
      return true;
  }
}

/**
 * 在当前平台能力裁剪后的动态双语设置索引中执行大小写不敏感多词即时检索。
 */
export function searchSettingsItems(
  query: string,
  capabilities: PlatformCapabilities,
  t: SettingsTranslator = defaultSettingsT,
): SettingsSearchItem[] {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const tokens = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const navSections = getSettingsNavSections(t);
  const sectionById = new Map<SettingsSectionId, SettingsNavSectionMeta>(
    navSections.map((section) => [section.id, section]),
  );
  const items = getSettingsSearchIndex(t);

  const results: SettingsSearchItem[] = [];

  for (const item of items) {
    if (!isSettingsItemSupported(item, capabilities)) {
      continue;
    }

    const section = sectionById.get(item.sectionId);
    const searchableFields = [
      item.title,
      item.description,
      ...item.keywords,
      section?.title ?? '',
      section?.groupLabel ?? '',
    ]
      .join(' ')
      .toLowerCase();

    const matched = tokens.every((token) => searchableFields.includes(token));
    if (matched) {
      results.push(item);
    }
  }

  return results;
}
