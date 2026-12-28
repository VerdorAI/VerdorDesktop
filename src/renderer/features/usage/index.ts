/**
 * `[Renderer]` 幽篁「用量与订阅额度」（Usage）无框总账工作台统一入口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，仅由 `/nodes/$nodeId/usage` 路由经 `React.lazy()` 按需加载；
 * 主工作台壳层的 `UsageSidebarPanel` 经独立子路径 `@/features/usage/UsageSidebarPanel` 直接导入，
 * 严禁在主对话首屏、侧边栏或底栏微提示组件中导入本聚合入口。
 * 对应设计与规范见 `design/0056`、`design/0066`、`design/0085`、`spec/0007` 与 `spec/0008`。
 *
 * ## 核心能力分组
 *
 * - **主画布与详情视图**：{@link UsageCanvas}、{@link UsageRSide}、{@link UsageAgentDetailView}；
 * - **配额环、趋势与排行可视化**：{@link QuotaRingCard}、{@link CompactLocalUsageCard}、
 *   {@link DailyTrendChart}、{@link UsageRankings}；
 * - **配额分层与格式化纯函数**：{@link partitionProviderSnapshots}、{@link getQuotaPacingMeta}、
 *   {@link getQuotaSeverityMeta}、{@link buildTokenComposition}、{@link formatResetCountdown}。
 *
 * @packageDocumentation
 */

export { UsageCanvas } from './UsageCanvas';
export {
  UsageRSide,
  UsageAgentDetailView,
  type UsageRSideProps,
} from './UsageRSide';
export {
  QuotaRingCard,
  CompactLocalUsageCard,
  type QuotaRingCardProps,
  type CompactLocalUsageCardProps,
} from './QuotaRingCard';
export { DailyTrendChart, type DailyTrendChartProps, type UsageChartMode } from './DailyTrendChart';
export { UsageRankings, type UsageRankingsProps } from './UsageRankings';
export {
  buildRateLimitNotice,
  buildTokenComposition,
  computeWindowExpectedRemainingPercent,
  formatCooldownMinutes,
  formatDataSourceLabel,
  formatDayKeyFull,
  formatDayKeyShort,
  formatFreshness,
  formatQuotaWindowLabel,
  formatResetCountdown,
  formatSessionUpdatedLabel,
  formatUsagePercent,
  formatUsageRangeLabel,
  formatUsageTokens,
  formatUsageUsd,
  getQuotaPacingMeta,
  getQuotaSeverityMeta,
  partitionProviderSnapshots,
  sumUsageTokens,
  type PartitionedProviderSnapshots,
  type QuotaPacingMeta,
  type QuotaSeverityMeta,
  type QuotaSeverityTier,
  type TokenCompositionSegment,
} from './usageHelpers';
