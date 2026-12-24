/**
 * `[Renderer]` 对话上下文窗口占用百分比的统一三段语义色阶真源。
 *
 * @remarks
 * 由实况看板（`ProjectContextCard`）、输入舱底栏（`SessionContextStrip`）与
 * 合并详情浮卡（`SessionUsageContextCard`）共同消费，确保所有上下文指示器的变色阈值完全一致：
 * - `< 75%`：`normal`（主色 `--primary`）
 * - `75% – 89%`：`warning`（熟琥珀 `--verdor-amber`）
 * - `>= 90%`：`critical`（朱砂红 `--destructive`）
 */

/** 上下文窗口占用告警分级。 */
export type ContextUsageSeverity = 'normal' | 'warning' | 'critical';

/** 上下文进入熟琥珀警告态的百分比阈值（含）。 */
export const CONTEXT_USAGE_WARNING_PERCENT = 75;

/** 上下文进入朱砂红危急态的百分比阈值（含）。 */
export const CONTEXT_USAGE_CRITICAL_PERCENT = 90;

/**
 * 按统一阈值将上下文占用百分比映射为三段语义分级。
 *
 * @param percent - 上下文已用百分比（`0–100`）；为空、非法或未匹配上下文上限时按 `normal` 处理
 * @param isUnmatched - 是否未识别当前模型上下文上限
 * @returns 统一的 {@link ContextUsageSeverity} 分级
 */
export function resolveContextUsageSeverity(
  percent: number | null | undefined,
  isUnmatched = false,
): ContextUsageSeverity {
  if (isUnmatched || percent === null || percent === undefined || !Number.isFinite(percent)) {
    return 'normal';
  }
  if (percent >= CONTEXT_USAGE_CRITICAL_PERCENT) {
    return 'critical';
  }
  if (percent >= CONTEXT_USAGE_WARNING_PERCENT) {
    return 'warning';
  }
  return 'normal';
}
