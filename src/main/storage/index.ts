/**
 * `[Main]` 管理桌面端非密偏好、远端节点档案与窗口几何状态的本地持久化存储入口。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，所有状态均原子落盘于 `~/.verdor/desktop/`
 * （POSIX 平台严格收紧为 `0700` 目录与 `0600` 文件权限），不得在 `preload` 或 `renderer` 引入。
 *
 * ## 核心能力分组
 *
 * - {@link DesktopStore}：读写与清洗 UI 偏好（`preferences.json`）、远端节点地址档案
 *   （`profiles.json`）及主窗口几何状态（`window-state.json`）；
 * - {@link WindowBoundsState}：主窗口尺寸、屏幕坐标与最大化标记接口。
 *
 * ## 安全与洁净边界
 *
 * 本模块**严禁存储任何模型配置、API Key、OAuth Token 或 Direct TLS Bearer Token**；
 * 所有写操作均经过字段白名单过滤与临时文件原子重命名（`fs.renameSync`），防止并发写入
 * 或敏感凭据意外落盘。
 *
 * @packageDocumentation
 */

export { DesktopStore, type WindowBoundsState } from './desktop-store';
export {
  HubSessionSecurityError,
  HubSessionStore,
  type HubSessionSaveResult,
  type PersistedHubSession,
  type SafeStorageAdapter,
} from './hub-session';
export {
  KNOWN_DAEMONS_SCHEMA_VERSION,
  KnownDaemonsCorruptedError,
  KnownDaemonsSecurityError,
  KnownDaemonsStore,
} from './known-daemons';
