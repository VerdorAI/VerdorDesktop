/**
 * `[Main]` 管理插件静态资源的自定义特权协议 `verdor-plugin://`。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，协同渲染进程插件容器 iframe 实现安全的插件静态资源加载。
 * 对应设计见 `spec/0005`（插件体系契约）与 `design/0001`。
 *
 * ## 核心能力分组
 *
 * - {@link VERDOR_PLUGIN_SCHEME}：自定义协议 Scheme 常量（`'verdor-plugin'`）；
 * - {@link registerPluginProtocolScheme}：在 `app.whenReady()` 之前注册特权标准安全 Scheme；
 * - {@link parseVerdorPluginUrl}：解析插件 URL 并阻断任何 `..` / `%2e%2e` 路径穿越企图；
 * - {@link registerPluginProtocolHandler}：在 `app.whenReady()` 之后挂载协议处理器并返回注销函数。
 *
 * ## 安全与生命周期边界
 *
 * 1. **调用顺序**：必须先于 `app.whenReady()` 同步调用 {@link registerPluginProtocolScheme}，
 *    并在应用就绪后调用 {@link registerPluginProtocolHandler}；退出前通过返回的回调调用
 *    `protocol.unhandle` 释放协议处理器；
 * 2. **零本地磁盘直接访问**：所有资产内容必须通过 Daemon gRPC `readPluginAsset` 获取，
 *    由 Daemon 执行插件信任校验、白名单目录校验及资源字节流读取；
 * 3. **严格隔离响应头**：所有响应注入 `connect-src 'none'`、`object-src 'none'`、
 *    `base-uri 'none'`、`X-Content-Type-Options: nosniff` 与 `Referrer-Policy: no-referrer`。
 *
 * @packageDocumentation
 */

export {
  parseVerdorPluginUrl,
  registerPluginProtocolHandler,
  registerPluginProtocolScheme,
  VERDOR_PLUGIN_SCHEME,
} from './plugin-protocol';
