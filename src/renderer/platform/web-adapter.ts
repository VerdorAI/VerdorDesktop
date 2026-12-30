/**
 * `[Renderer]` 纯浏览器静态 Web Connect 适配器兼容导出入口。
 *
 * @remarks
 * 本文件保持原有模块导入路径 `@/platform/web-adapter` 向后兼容，
 * 内部实现已按存储、RPC 传输、连接握手、插件降级与流式订阅拆分至 `./web/` 子目录。
 * 业务层推荐优先经由统一入口 `@/platform` 引入所需能力。
 */

export {
  VERDOR_WEB_OPEN_TASK_MANAGER_EVENT,
  WebConnectAdapter,
  createWebAdapter,
  type WebAdapterOptions,
  type WebOpenTaskManagerEventDetail,
} from './web/adapter';
