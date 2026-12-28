/**
 * `[Renderer]` 设置分类、作用域与即时搜索契约（`design/0045`、`design/0076`、`design/0087`、`design/0089`）。
 */

import type { SettingsScope, SettingsSectionId } from '@/stores/ui.store';

// ==============================
// 导出分类分组与能力裁剪标识类型
// ==============================

/** 设置左侧导览栏的 4 大一级语义分组标识。 */
export type SettingsCategoryGroupId = 'preferences' | 'models_agents' | 'workspace_data' | 'system';

/** 设置项按平台运行时裁剪的能力门控键名。 */
export type SettingsCapabilityGate =
  | 'localDaemonControl'
  | 'sshTunnel'
  | 'computerControl'
  | 'nativeBrowser'
  | 'nativeNotifications'
  | 'macosNotch';

// ==============================
// 导出导览元数据与检索条目接口
// ==============================

/** 设置中心左侧导览单个一级分类的元数据描述。 */
export interface SettingsNavSectionMeta {
  /** 一级分类唯一标识，对应 `SettingsSectionId`。 */
  readonly id: SettingsSectionId;
  /** 所属语义分组标识。 */
  readonly group: SettingsCategoryGroupId;
  /** 所属语义分组的展示名称。 */
  readonly groupLabel: string;
  /** 作用域分类：`'app'` 为本机桌面/浏览器全局生效，`'device'` 为随当前目标设备联动。 */
  readonly scope: SettingsScope;
  /** 分类主标题（严格使用面向用户的自然中文文案）。 */
  readonly title: string;
  /** 分类副标题（用于右侧吸顶页头说明与搜索补充语义）。 */
  readonly subtitle: string;
  /** 对应的 `lucide-react` 语义图标名称。 */
  readonly icon: string;
}

/** 单条设置检索配置。 */
export interface SettingsSearchItem {
  /** 搜索条目稳定唯一标识。 */
  readonly id: string;
  /** 所属设置一级分类标识。 */
  readonly sectionId: SettingsSectionId;
  /** 目标分组面板内用于 `scrollIntoView` 与焦点脉冲高亮的 DOM 行标识。 */
  readonly rowId: string;
  /** 命中卡片中展示的主标题。 */
  readonly title: string;
  /** 命中卡片中展示的简明说明文案。 */
  readonly description: string;
  /** 中英文别名及补充检索关键词列表（不区分大小写）。 */
  readonly keywords: readonly string[];
  /** 可选平台能力门控，未满足时将在当前运行时自动从检索结果中剔除。 */
  readonly requiresCapability?: SettingsCapabilityGate;
  /** 可选：该搜索条目已迁至「市场」画布时，点击直接关闭设置并跳往目标市场视图。 */
  readonly marketTarget?: {
    readonly view: 'discover' | 'installed' | 'sources';
    readonly tab?: 'plugins' | 'mcp' | 'skills';
  };
  /** 可选：该搜索条目已迁至「项目」独立板块时，点击直接关闭设置并跳往目标项目视图（`design/0076`）。 */
  readonly projectsTarget?: {
    readonly view: 'library' | 'workspace';
    readonly add?: boolean;
  };
}
