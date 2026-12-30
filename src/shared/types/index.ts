/**
 * `[Shared]` VerdorDesktop 全领域共享数据类型、DTO 与协议归一化入口。
 *
 * @remarks
 * 本目录运行于 `[Shared]` 共享层，仅允许重导出纯 TypeScript 类型与纯数据归一化函数，
 * 严禁引入 Node 原生模块、Electron 主进程/预加载运行时 API、DOM 全局对象或 `@grpc/*`
 * 运行时依赖。`main`、`preload` 与 `renderer` 均应通过本入口（或 `@shared/index`）
 * 获取领域模型，避免直接穿透引用 `src/shared/gen/` 下自动生成的内部文件路径。
 * 对应设计与规范见 `design/0001`、`design/0005`、`design/0013`、`design/0016`、`design/0019`、`spec/0002` 与 `spec/0005`。
 *
 * ## 核心领域分组
 *
 * - 连接与探活（`./connection`）：{@link ConnectionConfig}、{@link ConnectionState}、{@link LocalDaemonProbeResult}；
 * - 会话与指令（`./session`）：{@link CreateSessionInput}、{@link SendSessionCommandInput}、{@link SessionSnapshotRefreshEvent}；
 * - 工作区与 Git（`./workspace`）：{@link GetGitStatusResponse__Output}、{@link WorktreeInfo__Output}、{@link MentionCandidate__Output}、{@link ListGitCommitsResponse__Output}、{@link GetGitCommitDetailResponse__Output}；
 * - 虚拟项目与项目库（`./project`）：{@link RegisteredRepo__Output}、{@link ProjectSummary__Output}、{@link ProjectMount__Output}；
 * - 内置浏览器桥接（`./browser`）：{@link BrowserTabDto}、{@link BrowserStateSnapshot}、{@link BrowserBoundsRect}（`design/0013`）；
 * - 后台任务与 PTY（`./background`）：{@link SerializedBackgroundFrame}、{@link BackgroundTaskSummary__Output}；
 * - 本地偏好与脱敏配置（`./preferences`）：{@link DesktopPreferences}、{@link RemoteNodeProfile}、{@link GetConfigSummaryResponse__Output}；
 * - 链接预览卡片（`./link-card`）：{@link LinkCardData}、{@link LINK_CARD_LIMITS}、{@link normalizePreviewLinkResponse}；
 * - 对话输入舱与队列契约（`./chat-composer`）：{@link InlineLabelPresentation}、{@link ProviderDisplayMeta}、{@link PersistedLocalQueueItem}；
 * - 插件治理与 SDUI（`./plugin`）：{@link PluginInfoDto}、{@link PluginViewDocumentDto}、{@link normalizePluginInfo}；
 * - 智能体用量与订阅配额（`./usage`）：{@link UsageOverviewDto}、{@link ProviderQuotaSnapshotDto}、{@link ProviderUsageDetailDto}（`design/0056`）；
 * - 本地电脑控制（`./computer`）：{@link ComputerControlStatusSnapshot}、{@link ComputerEligibleWindow}、{@link ComputerHandbackHint}。
 *
 * @packageDocumentation
 */

export * from './connection';
export * from './session';
export * from './archive';
export * from './workspace';
export * from './background';
export * from './preferences';
export * from './link-card';
export * from './chat-composer';
export * from './plugin';
export * from './browser';
export * from './right-side';
export * from './project';
export * from './usage';
export * from './computer';
export * from './automation';
export * from './artifact';
export * from './native-tool';
export * from './notifications';
export * from './proxy';
export * from './task-manager';
export * from './error-info';
export * from './error-reasons';
