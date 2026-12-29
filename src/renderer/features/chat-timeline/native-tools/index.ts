/**
 * `[Renderer]` 幽篁第一方原生强类型工具卡片族出口（`design/0093` §6）。
 *
 * @remarks
 * 承接 `design/0093`（`ToolInvocationMeta` 判别联合与跨端强类型投影）、`design/0061` / `design/0090`
 * （Browser Use 21 动作单行卡、`>= 3` 步聚合轨与 `temporary_release` 人工接力卡）、`design/0062`
 * （Computer Use C5 脱敏卡）及 `design/0071`（Artifact 运行态防误触呼吸出卡）。
 *
 * ## 核心导出
 *
 * - {@link NativeToolStepCard} / {@link shouldRenderNativeToolCard}：原生工具卡片总分发器；
 * - {@link BrowserToolCard} / {@link BrowserSequenceGroup} / {@link resolveBrowserActionI18nKey}：内置浏览器单步与连续操作折叠轨；
 * - {@link ComputerToolCard}：受控桌面操作（Computer Use）脱敏卡片；
 * - {@link GenericNativeToolCard}：产物、评论、挂载、自动化、子会话与技能等原生领域通用卡片。
 *
 * @packageDocumentation
 */

export {
  BrowserSequenceGroup,
  type BrowserSequenceGroupProps,
  type BrowserSequenceSegment,
} from './BrowserSequenceGroup';
export {
  BrowserToolCard,
  resolveBrowserActionI18nKey,
  type BrowserToolCardProps,
} from './BrowserToolCard';
export {
  ComputerToolCard,
  type ComputerToolCardProps,
} from './ComputerToolCard';
export {
  CompactTimelineSdui,
  COMPACT_SDUI_ALLOWED_KINDS,
  sanitizeCompactTimelineSduiNodes,
  type CompactTimelineSduiProps,
} from './CompactTimelineSdui';
export {
  GenericNativeToolCard,
  type GenericNativeToolCardProps,
} from './GenericNativeToolCard';
export {
  NativeToolStepCard,
  shouldRenderNativeToolCard,
  type NativeToolStepCardProps,
} from './NativeToolStepCard';
export {
  PluginToolStepCard,
  PLUGIN_TOOL_ICON_MAP,
  resolvePluginToolIcon,
  type PluginToolStepCardProps,
} from './PluginToolStepCard';
export {
  ensurePluginRightSideSlotRegistered,
  executePluginToolAction,
  findPluginForNodeBucket,
  isPluginAvailableForTimelineActions,
  resolvePluginTimelineActionContext,
  validatePluginToolAction,
  type PluginTimelineActionContext,
  type PluginToolActionExecutionResult,
  type PluginToolActionValidation,
} from './plugin-tool-action-router';
