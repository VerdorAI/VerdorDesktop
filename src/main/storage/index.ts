/**
 * `[Main]` 管理桌面端非密偏好、远端节点档案、窗口几何状态、Hub 加密会话与已知节点公钥库的主进程持久化入口。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，所有状态均原子落盘于 `~/.verdor/desktop/`
 * （POSIX 平台严格收紧为 `0700` 目录与 `0600` 文件权限并拒绝符号链接），不得在 `preload` 或 `renderer` 引入。
 * 对应规范与设计见 `spec/0004`、`design/0001`、`design/0004`、`design/0033` 与 `incidents/0008`。
 *
 * ## 核心能力分组
 *
 * - {@link DesktopStore} 与 {@link WindowBoundsState}：读写与清洗 UI 偏好（`preferences.json`）、
 *   远端节点地址档案（`profiles.json`）及主窗口几何与屏保状态（`window-state.json`）；
 * - {@link HubSessionStore}：依托系统 `safeStorage`（或显式注入适配器）加密持久化
 *   `verdor.hub.v1` 云端账号刷新凭据（`hub-session.bin`）；
 * - {@link KnownDaemonsStore}：维护本地直连与 Hub 零知识中继节点的 Ed25519 / TLS 指纹 TOFU 信任库
 *   （`known_daemons.json`）。
 *
 * ## 安全与洁净边界
 *
 * `DesktopStore` **严禁存储任何模型配置、API Key、OAuth Token 或 Direct TLS Bearer Token**；
 * 所有写操作均经过字段白名单过滤、符号链接拦截与临时文件原子重命名，防止并发写入损坏或凭据意外落盘。
 *
 * @packageDocumentation
 */

export { DesktopStore, type WindowBoundsState } from './desktop-store';
export {
  DirectCredentialsSecurityError,
  DirectCredentialsStore,
  type DirectCredentialsSaveResult,
  type StoredDirectCredential,
} from './direct-credentials';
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
export {
  ProxyCredentialsSecurityError,
  ProxyCredentialsStore,
  type ProxyCredentialsSaveResult,
  type StoredProxyCredential,
} from './proxy-credentials';
