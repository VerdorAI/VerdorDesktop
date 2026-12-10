/**
 * `[Renderer]` 幽篁桌面端居中悬浮设置大卡片、跨 8 域即时检索与 3 组八大设置分类模块导出入口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，统一承载全球化设置弹窗、能力裁剪搜索索引、Write-Only
 * 模型服务商配置（`design/0030`）、字体与外观定制（`design/0024` / `design/0025`）及联合检查更新。
 * 对应设计与规范见 `design/0024`、`design/0025`、`design/0030`、`design/0036`、`spec/0007` 与 `spec/0008`。
 *
 * @packageDocumentation
 */

export {
  SettingsModal,
  SettingsModalEscapeContext,
  useSettingsInnerEscape,
  type SettingsModalProps,
} from './SettingsModal';
export { SettingsNav, type SettingsNavProps } from './SettingsNav';
export {
  LiveAtelierDeskPreview,
  type LiveAtelierDeskPreviewProps,
} from './LiveAtelierDeskPreview';
export {
  SETTINGS_NAV_SECTIONS,
  SETTINGS_SEARCH_INDEX,
  isSettingsItemSupported,
  searchSettingsItems,
} from './searchIndex';
export type {
  SettingsCapabilityGate,
  SettingsCategoryGroupId,
  SettingsNavSectionMeta,
  SettingsSearchItem,
} from './types';
export {
  SettingsGroupCard,
  SettingsRow,
  SettingsSegmentedControl,
  SettingsSwitch,
  type SettingsGroupCardProps,
  type SettingsRowProps,
  type SettingsSegmentOption,
  type SettingsSegmentedControlProps,
  type SettingsSwitchProps,
} from './components/SettingRow';
export { AppearanceSection, type AppearanceSectionProps } from './sections/AppearanceSection';
export { FontsSection, type FontsSectionProps } from './sections/FontsSection';
export { ProjectsSection, type ProjectsSectionProps } from './sections/ProjectsSection';
export {
  BambooControlCard,
  type BambooControlCardProps,
} from './components/BambooControlCard';
export {
  ModelProvidersCard,
  type ModelProvidersCardProps,
} from './components/ModelProvidersCard';
export {
  ProviderEditorPanel,
  type ProviderEditorPanelProps,
} from './components/ProviderEditorPanel';
export {
  HarnessesModelsSection,
  type HarnessesModelsSectionProps,
} from './sections/HarnessesModelsSection';
export { ExtensionsSection, type ExtensionsSectionProps } from './sections/ExtensionsSection';
export {
  DevicesConnectionSection,
  type DevicesConnectionSectionProps,
} from './sections/DevicesConnectionSection';
export {
  ShortcutsSection,
  DEFAULT_EDITABLE_SHORTCUTS,
  type EditableShortcutItem,
  type ShortcutGroupId,
  type ShortcutsSectionProps,
} from './sections/ShortcutsSection';
export {
  ShortcutsAboutSection,
  type ShortcutsAboutSectionProps,
} from './sections/ShortcutsAboutSection';
