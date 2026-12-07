/**
 * `[Renderer]` VerdorHub 账号认证、强制二次验证（TOTP / Passkey / 恢复码）、
 * 设备目录、中继令牌与 TOFU 安全校验统一视图模块。
 *
 * @remarks
 * 本模块面向 Electron 桌面端与纯静态 Web 网页端提供一致的 `/hub` 账号中心与管理界面，
 * 所有后端通信统一经 `getVerdorClient().hub` 完成，绝不直接持有明文访问令牌或跳过 TOFU 公钥校验。
 *
 * @packageDocumentation
 */

export { HubPage, type HubPageProps, type HubPageSection } from './HubPage';
export { HubAuthFlow, type HubAuthFlowProps } from './HubAuthFlow';
export { HubDevicesPanel, type HubDevicesPanelProps } from './HubDevicesPanel';
export { HubTokensPanel, type HubTokensPanelProps } from './HubTokensPanel';
export { HubSecurityPanel, type HubSecurityPanelProps } from './HubSecurityPanel';
export { TotpQrCode, buildTotpQrPath, type TotpQrCodeProps } from './TotpQrCode';
export {
  PubKeyMismatchDialog,
  type PubKeyMismatchDialogProps,
} from './PubKeyMismatchDialog';
export {
  buildDaemonHubConfigSnippet,
  copyHubText,
  createPasskeyCredentialJson,
  downloadRecoveryCodesText,
  formatHubErrorMessage,
  formatHubTimestamp,
  getPasskeyAssertionJson,
  isBrowserPasskeySupported,
} from './hub-passkey-browser';
