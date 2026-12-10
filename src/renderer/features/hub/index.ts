/**
 * `[Renderer]` VerdorHub 设备身份指纹防篡改弹窗与展示辅助模块。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，对应设计见 `design/0004`、`design/0033` 与 `spec/0004`，
 * 负责在 TOFU 公钥钉扎检测到指纹漂移时以不可绕过的安全弹窗阻断建连并引导人工核验。
 *
 * @packageDocumentation
 */

export {
  PubKeyMismatchDialog,
  type PubKeyMismatchDialogProps,
} from './PubKeyMismatchDialog';
export {
  copyHubText,
  formatHubErrorMessage,
  formatHubTimestamp,
} from './hubHelpers';
