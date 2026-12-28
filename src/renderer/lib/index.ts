/**
 * `[Renderer]` 渲染进程纯前端基础工具库统一入口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，零 Node 或 Electron 原生依赖。除
 * {@link registerKeybindings} 需挂接浏览器 DOM 事件外，其余格式化、类名合并与组合键解析
 * 能力均为纯函数，可在无 DOM 的 Vitest 单测与选择器中安全调用。
 * 对应设计与规范见 `spec/0008`、`spec/0011`、`spec/0020`、`design/0006`（§5.2–5.4 动效与降级预算）、
 * `design/0007` 与 `design/0045`。
 *
 * ## 核心能力分组
 *
 * - **Tailwind 类名合并**：{@link cn}；
 * - **文本与度量格式化**：{@link formatRelativeTime}、{@link formatClockTime}、
 *   {@link formatDurationMs}、{@link formatTokenCount}、{@link formatBytes}、
 *   {@link formatCostUsd}、{@link extractProjectName}、{@link truncatePath}；
 * - **快捷键与 Escape 栈管理**：{@link registerKeybindings}、{@link matchesKeybinding}、
 *   {@link parseKeyCombo}、{@link dismissTopmostEscapeLayer}、{@link formatKeybindingHint}、
 *   {@link isMacPlatform}、{@link isEditableTarget} 及相关契约类型 {@link KeybindingDefinition}、
 *   {@link ParsedCombo}、{@link EscapeLayer}；
 * - **动效基础设施与预算守卫**：{@link createTransientBlurPreset}、{@link createDiffFlipPreset}、
 *   {@link createToastMotionPreset}、{@link createOverlayMotionPreset}、{@link clearInlineMotionFilter}、
 *   {@link resolveEffectiveMotionMode}、{@link resolveMotionConfigReduced}、{@link clampTransientBlurPx}、
 *   {@link clampTransientDurationMs}、{@link MotionFeatureBoundary} 及动效常量与契约类型。
 *
 * ## 资源与监听清理
 *
 * {@link registerKeybindings} 返回幂等的取消订阅回调函数；在 React 组件中使用时，
 * 必须将其放入 `useEffect` 的清理返回值中，防止热更新或路由切换造成重复监听。
 *
 * @example
 * ```ts
 * import { cn, formatDurationMs, formatKeybindingHint } from '@/lib';
 *
 * const label = formatDurationMs(1250); // '1.3s'
 * const hint = formatKeybindingHint('mod+k', true); // '⌘K'
 * const cls = cn('px-2', 'px-4'); // 'px-4'
 * ```
 *
 * @packageDocumentation
 */

export { cn } from './utils';
export {
  extractProjectName,
  formatBytes,
  formatClockTime,
  formatCostUsd,
  formatDurationMs,
  formatRelativeTime,
  formatTokenCount,
  truncatePath,
} from './format';
export {
  dismissTopmostEscapeLayer,
  formatKeybindingHint,
  isEditableTarget,
  isMacPlatform,
  matchesKeybinding,
  parseKeyCombo,
  registerKeybindings,
  type EscapeLayer,
  type KeybindingDefinition,
  type ParsedCombo,
} from './keybindings';
export {
  EASE_OUT_EXPO,
  EASE_PANEL,
  MAX_TRANSIENT_BLUR_MS,
  MAX_TRANSIENT_BLUR_PX,
  MotionFeatureBoundary,
  REDUCED_FADE_MAX_MS,
  SPRING_FLIP,
  SPRING_PANEL,
  TRANSITION_FLOAT_ENTER,
  TRANSITION_INSTANT,
  cancelElementMotion,
  clampTransientBlurPx,
  clampTransientDurationMs,
  clearInlineMotionFilter,
  createDiffFlipPreset,
  createOverlayMotionPreset,
  createToastMotionPreset,
  createTransientBlurPreset,
  resolveEffectiveMotionMode,
  resolveMotionConfigReduced,
  type MotionFeatureBoundaryProps,
  type MotionPresencePreset,
  type OverlayMotionVariant,
  type TransientBlurPreset,
  type TransientBlurPresetOptions,
} from './motion';
