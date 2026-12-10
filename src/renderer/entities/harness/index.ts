/**
 * `[Renderer]` Agent Harness 能力评估与对比矩阵领域实体入口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，无 Node、DOM 或 Electron 原生依赖。
 * 负责将守护进程上报的 `HarnessInfo__Output` 或能力位图求值为界面友好的
 * 11 项能力矩阵，严格遵循 `design/0006`（§3.6 诚实降级契约）与 `spec/0007`。
 *
 * ## 核心能力分组
 *
 * - **单特性与全量求值**：{@link evaluateHarnessFeature}、{@link evaluateHarnessCapabilities}；
 * - **多端横向对比矩阵**：{@link buildHarnessComparisonMatrix}；
 * - **领域契约类型**：{@link HarnessFeatureKey}、{@link FeatureSupportBadge}、
 *   {@link HarnessFeatureEvaluation}、{@link HarnessCapabilitySummary}、
 *   {@link HarnessComparisonCell}、{@link HarnessComparisonRow}、{@link HarnessComparisonMatrix}。
 *
 * ## 降级与空值契约
 *
 * - 当 Harness 节点不可用（`available === false`）时，所有特性统一标注 `'unavailable'`
 *   并透传服务端 `unavailableReason`；
 * - 当未提供 `capabilities` 时按 `kind` 回退默认位图（仅 Bamboo 默认全开，其余保守开启流式）；
 * - 传入 `null` / `undefined` 不会抛出异常，而是生成默认降级说明。
 *
 * @example
 * ```ts
 * import { evaluateHarnessCapabilities, buildHarnessComparisonMatrix } from '@/entities/harness';
 *
 * const summary = evaluateHarnessCapabilities(selectedHarness);
 * const matrix = buildHarnessComparisonMatrix(allHarnesses);
 * ```
 *
 * @packageDocumentation
 */

export type {
  FeatureSupportBadge,
  HarnessCapabilitySummary,
  HarnessComparisonCell,
  HarnessComparisonMatrix,
  HarnessComparisonRow,
  HarnessFeatureEvaluation,
  HarnessFeatureKey,
} from './types';
export {
  buildHarnessComparisonMatrix,
  evaluateHarnessCapabilities,
  evaluateHarnessFeature,
} from './capabilities';
