/**
 * `[Renderer]` 设置悬浮大卡片的一级分组元数据与跨 7 域即时搜索契约类型定义。
 */

import type { SettingsSectionId } from '@/stores/ui.store';

// ==============================
// 导出分类分组与能力裁剪标识类型
// ==============================

/** 设置左侧导览栏的一级语义分组标识。 */
export type SettingsCategoryGroupId = 'preferences' | 'workspace' | 'system';

/** 设置项按平台运行时裁剪的能力门控键名。 */
export type SettingsCapabilityGate = 'localDaemonControl' | 'sshTunnel' | 'floatPetWindow';

// ==============================
// 导出导览元数据与检索条目接口
// ==============================

/** 设置悬浮大卡片左侧导览单个一级分类的元数据描述。 */
export interface SettingsNavSectionMeta {
  /** 一级分类唯一标识，对应 `SettingsSectionId`。 */
  readonly id: SettingsSectionId;
  /** 所属语义分组标识。 */
  readonly group: SettingsCategoryGroupId;
  /** 所属语义分组的展示名称。 */
  readonly groupLabel: string;
  /** 分类主标题（严格使用面向用户的自然中文文案）。 */
  readonly title: string;
  /** 分类副标题（用于右侧头部说明与搜索补充语义）。 */
  readonly subtitle: string;
  /** 对应的 `lucide-react` 语义图标名称。 */
  readonly icon: string;
}

/** 跨 7 域设置即时检索索引的单条声明式配置项。 */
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
}
