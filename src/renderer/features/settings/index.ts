/**
 * `[Renderer]` 幽篁桌面端全页设置中心、跨 15 域即时检索与 4 组作用域导览模块导出入口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，统一承载全页设置模态壳（桌面端 240px 侧栏 + 728px 正文轴、
 * 移动端双步抽屉）、上下文设备作用域胶囊、可视化预览图卡与交互微沙盒、Write-Only 模型服务商配置
 * （`design/0030`）、多账号外部智能体管理（`design/0068`）、模型上下文映射（`design/0069`）、
 * 阅读排版与三域字体（`design/0024`）、系统通知与灵动岛（`design/0073`）、应用市场治理（`design/0087`）、
 * 全链路网络代理（`design/0089`）、诊断日志导出（`design/0077`）及双轨更新检查（`design/0036` / `design/0060`）。
 * 对应设计与规范见 `design/0007`、`design/0024`、`design/0030`、`design/0036`、`design/0045`、
 * `design/0067`、`design/0068`、`design/0069`、`design/0073`、`design/0076`、`design/0077`、
 * `design/0080`、`design/0085`、`design/0087`、`design/0089`、`spec/0007`、`spec/0008` 与 `incidents/0008`。
 *
 * @packageDocumentation
 */

export {
  SettingsModal,
  SettingsModalEscapeContext,
  useSettingsInnerEscape,
  type SettingsModalProps,
} from './SettingsModal';
export {
  getEffectiveSettingsTargetNodeId,
  getSettingsScopedClient,
  isOfflineLocalSettingsTarget,
  openLocalProxySettings,
  resolveSettingsTargetNodeId,
  useSettingsTargetDevice,
  useSettingsTargetNodeId,
  useSettingsTargetNodeStore,
  type SettingsTargetDeviceSnapshot,
  type SettingsTargetNodeStoreState,
} from './settingsTargetNode';
export {
  ExportLogsDialog,
  type ExportLogsDialogProps,
} from './components/ExportLogsDialog';
export { SettingsNav, type SettingsNavProps } from './SettingsNav';
export {
  LiveAtelierDeskPreview,
  type LiveAtelierDeskPreviewProps,
} from './LiveAtelierDeskPreview';
export {
  SETTINGS_NAV_SECTIONS,
  SETTINGS_SEARCH_INDEX,
  getSettingsNavSections,
  getSettingsSearchIndex,
  getSettingsSectionMeta,
  isSettingsItemSupported,
  searchSettingsItems,
  type SettingsTranslator,
} from './searchIndex';
export type {
  SettingsCapabilityGate,
  SettingsCategoryGroupId,
  SettingsNavSectionMeta,
  SettingsSearchItem,
} from './types';
export {
  SettingsCheckbox,
  SettingsConditionalSubRow,
  SettingsGroupCard,
  SettingsNumberStepper,
  SettingsRow,
  SettingsSectionDivider,
  SettingsSegmentedControl,
  SettingsSwitch,
  type SettingsCheckboxProps,
  type SettingsConditionalSubRowProps,
  type SettingsGroupCardProps,
  type SettingsNumberStepperProps,
  type SettingsRowProps,
  type SettingsSectionDividerProps,
  type SettingsSegmentOption,
  type SettingsSegmentedControlProps,
  type SettingsSwitchProps,
} from './components/SettingRow';
export {
  SettingsSelect,
  type SettingsSelectGroup,
  type SettingsSelectOption,
  type SettingsSelectProps,
} from './components/SettingsSelect';
export {
  ContextualDeviceScopePill,
  type ContextualDeviceScopePillProps,
} from './components/ContextualDeviceScopePill';
export {
  ThemePickerGrid,
  ColorPalettePickerGrid,
  BoardPlacementPickerGrid,
  type ThemePickerGridProps,
  type ColorPalettePickerGridProps,
  type BoardPlacementPickerGridProps,
} from './components/VisualPickerCards';
export { MotionMicroDemo, type MotionMicroDemoProps } from './components/MotionMicroDemo';
export {
  LinkPreviewMicroDemo,
  type LinkPreviewMicroDemoProps,
} from './components/LinkPreviewMicroDemo';
export {
  WorktreeRetentionCard,
  type WorktreeRetentionCardProps,
} from './components/WorktreeRetentionCard';
export { AppearanceSection, type AppearanceSectionProps } from './sections/AppearanceSection';
export { TypographySection, type TypographySectionProps } from './sections/TypographySection';
export { FontsSection, type FontsSectionProps } from './sections/FontsSection';
export {
  ModelsProvidersSection,
  type ModelsProvidersSectionProps,
} from './sections/ModelsProvidersSection';
export {
  AgentsEnginesSection,
  type AgentsEnginesSectionProps,
} from './sections/AgentsEnginesSection';
export {
  AdvancedCapabilitiesSection,
  type AdvancedCapabilitiesSectionProps,
} from './sections/AdvancedCapabilitiesSection';
export {
  ConversationsPrivacySection,
  type ConversationsPrivacySectionProps,
} from './sections/ConversationsPrivacySection';
export { ComputerSection, type ComputerSectionProps } from './sections/ComputerSection';
export { BrowserSection } from './sections/BrowserSection';
export {
  NetworkProxySection,
  type NetworkProxySectionProps,
} from './sections/NetworkProxySection';
export {
  BambooControlCard,
  type BambooControlCardProps,
} from './components/BambooControlCard';
export {
  AcpAuthDialog,
  type AcpAuthDialogProps,
} from './components/AcpAuthDialog';
export {
  AcpProviderCard,
  type AcpProviderCardProps,
} from './components/AcpProviderCard';
export {
  CustomAcpProviderDialog,
  type CustomAcpProviderDialogProps,
} from './components/CustomAcpProviderDialog';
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
export {
  MarketplaceSection,
  type MarketplaceSectionProps,
} from './sections/MarketplaceSection';
export {
  GlobalInstructionsSection,
  type GlobalInstructionsSectionProps,
} from './sections/GlobalInstructionsSection';
export {
  DevicesConnectionSection,
  type DevicesConnectionSectionProps,
} from './sections/DevicesConnectionSection';
export {
  ShortcutsSection,
  DEFAULT_EDITABLE_SHORTCUTS,
  getShortcutGroups,
  getEditableShortcuts,
  type EditableShortcutItem,
  type ShortcutGroupId,
  type ShortcutGroupMeta,
  type ShortcutsSectionProps,
} from './sections/ShortcutsSection';
export {
  NotificationsSection,
  type NotificationsSectionProps,
} from './sections/NotificationsSection';
export {
  ShortcutsAboutSection,
  type ShortcutsAboutSectionProps,
} from './sections/ShortcutsAboutSection';
