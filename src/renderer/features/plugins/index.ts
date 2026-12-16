/**
 * `[Renderer]` 幽篁桌面端插件面板承载、信任审批与双模式渲染（`ui.iframe@v1` / `ui.sdui@v1`）入口。
 *
 * @remarks
 * 本模块仅运行于渲染进程（`[Renderer]`），承担插件在右侧栏 `compact` 与 `sheet` 槽位中的
 * 安全隔离加载、随仓插件哈希审批、外部插件导入与声明式视图渲染。
 * 对应设计与规范见 `spec/0005`、`spec/0008`、`design/0005`、`design/0008` 与 `design/0012`。
 *
 * ## 核心能力分组
 *
 * - **面板调度与安全门控**：{@link PluginPaneContent}、{@link PluginPaneContentProps}；
 * - **哈希钉扎信任审批**：{@link PluginTrustCard}、{@link PluginTrustCardProps}；
 * - **HTML 沙箱宿主机（`ui.iframe@v1`）**：{@link PluginIframeHost}、{@link PluginIframeHostProps}、
 *   {@link PluginBridgeEnvelope}、{@link PLUGIN_IFRAME_CHANNEL}、{@link collectHostThemeTokens}、
 *   {@link resolvePluginIframeTarget}；
 * - **声明式界面与缓存（`ui.sdui@v1`）**：{@link SduiRenderer}、{@link SduiRendererProps}、
 *   {@link SduiActionContext}、{@link evaluateSafeExpr}、{@link evaluateSafeBool}、
 *   {@link interpolateSafeText}、{@link PluginViewCache}、{@link sharedPluginViewCache}、
 *   {@link CachedPluginViewEntry}、{@link buildPluginViewCacheKey}、{@link parseStateJsonSafe}、
 *   {@link applyPluginViewPatches}。
 *
 * ## 沙箱与安全边界
 *
 * - `ui.iframe@v1` 通过 `<iframe sandbox="allow-scripts">` 与 `verdor-plugin://` 协议严格隔离插件脚本，
 *   禁止访问 `window.verdor` 预加载接口；每次 `postMessage` 均验证 `event.source` 与 `event.origin`；
 * - `ui.sdui@v1` 禁止任何动态 JS 求值，仅通过白名单表达式解析器与语义化样式令牌渲染视图，
 *   并在内存 + IndexedDB 双层缓存间增量同步状态；
 * - 工作区 `.verdor/plugins/` 下未经显式批准的插件一律由 {@link PluginTrustCard} 阻断运行。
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

export * from './ExternalPluginImportDialog';
export * from './PluginActionApprovalBanner';
export * from './PluginIframeHost';
export * from './PluginPaneContent';
export * from './PluginTrustCard';
export * from './sdui';
