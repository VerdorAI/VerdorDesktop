/**
 * `[Renderer]` 幽篁桌面端插件面板承载、信任审批、写操作审批、自由浮动窗层与双模式渲染（`ui.iframe@v1` / `ui.sdui@v1`）入口。
 *
 * @remarks
 * 本模块仅运行于渲染进程（`[Renderer]`），承担插件在右侧栏 `compact` / `sheet` 槽位与独立浮动窗中的
 * 安全隔离加载、随仓插件哈希审批、扩展高风险写操作审批与声明式视图渲染。
 * 对应设计与规范见 `spec/0005`、`spec/0008`、`design/0005`、`design/0008`、`design/0014`、
 * `design/0078`（v2.1 注册式原语、原槽位 SWR 刷新、条件轮询与零 CSP 头像代理）、`design/0088` 与 `design/0091`。
 *
 * ## 核心能力分组
 *
 * - **面板调度与安全门控**：{@link PluginPaneContent}、{@link PluginPaneContentProps}；
 * - **哈希钉扎信任审批与写操作审批**：{@link PluginTrustCard}、{@link PluginTrustCardProps}、
 *   {@link PluginActionApprovalBanner}、{@link PluginActionApprovalBannerProps}；
 * - **纯 Web 自由浮动多窗层（`ui.window@v1` / `host.window@v1`）**：{@link PluginFloatingPanelLayer}、
 *   {@link PluginFloatingPanelLayerProps}、{@link clampFloatingPanelRect}、{@link applyFloatingPanelResize}、
 *   {@link computeEdgeSnappedOverlayPosition}；
 * - **HTML 沙箱宿主机（`ui.iframe@v1`）**：{@link PluginIframeHost}、{@link PluginIframeHostProps}、
 *   {@link PluginBridgeEnvelope}、{@link PLUGIN_IFRAME_CHANNEL}、{@link collectHostThemeTokens}、
 *   {@link resolvePluginIframeTarget}、{@link resolvePluginIframeSandbox}；
 * - **声明式界面与缓存（`ui.sdui@v1`）**：{@link SduiRenderer}、{@link SduiRendererProps}、
 *   {@link SduiActionContext}、{@link evaluateSafeExpr}、{@link evaluateSafeBool}、
 *   {@link interpolateSafeText}、{@link SduiSpriteSheetNode}、{@link useSduiHostActivity}、
 *   {@link PluginViewCache}、{@link sharedPluginViewCache}、{@link CachedPluginViewEntry}、
 *   {@link buildPluginViewCacheKey}、{@link parseStateJsonSafe}、{@link applyPluginViewPatches}。
 *
 * ## 沙箱与安全边界
 *
 * - `ui.iframe@v1` 在 Electron 桌面端采用 26 位 `<originHash>` 独占 `verdor-plugin://` 协议源并强校验
 *   `event.source` 与 `event.origin`，在纯 Web SPA 中锁死 `sandbox="allow-scripts"` 不透明源加 `MessageChannel` 端口隔离，
 *   始终禁止插件访问 `window.verdor` 预加载接口；
 * - `ui.sdui@v1` 禁止任何动态 JS 求值，仅通过白名单表达式解析器、受控宿主原语与语义化样式令牌渲染视图，
 *   并在内存 + IndexedDB 双层缓存间增量同步状态；
 * - 工作区 `.verdor/plugins/` 下未经显式批准或存在未授敏感权限的插件一律由 {@link PluginTrustCard} 阻断运行。
 *
 * @example
 * ```tsx
 * import { PluginPaneContent } from '@/features/plugins';
 *
 * function PluginSlot({ pluginId }: { pluginId: string }) {
 *   return <PluginPaneContent pluginId={pluginId} slot="compact" />;
 * }
 * ```
 *
 * @packageDocumentation
 */

export * from './PluginActionApprovalBanner';
export * from './PluginFloatingPanelLayer';
export * from './PluginIframeHost';
export * from './PluginPaneContent';
export * from './PluginTrustCard';
export * from './sdui';
