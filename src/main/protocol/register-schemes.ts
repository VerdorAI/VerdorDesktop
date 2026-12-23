/**
 * `[Main]` 统一单次特权自定义协议注册入口（`design/0071` · `plan/0083 Stage 3.1`）。
 *
 * @remarks
 * Electron 强制要求 `protocol.registerSchemesAsPrivileged` 必须在 `app.whenReady()` 之前
 * **至多调用一次**；重复调用会覆盖先前配置或导致启动期异常。
 * 本模块合并 `verdor-plugin://` 与 `verdor-artifact://` 两个进程内特权标准协议配置并在单一入口注册。
 */

import { protocol } from 'electron';
import { ARTIFACT_PRIVILEGED_SCHEME } from './artifact-protocol';
import { PLUGIN_PRIVILEGED_SCHEME } from './plugin-protocol';

/** 合并后的全量进程内特权协议描述符元组（只读）。 */
export const VERDOR_PRIVILEGED_SCHEMES = [
  PLUGIN_PRIVILEGED_SCHEME,
  ARTIFACT_PRIVILEGED_SCHEME,
] as const;

let registered = false;

/**
 * `[Main]` 在 `app.whenReady()` 之前同步单次注册 `verdor-plugin://` 与 `verdor-artifact://` 特权协议。
 */
export function registerVerdorPrivilegedSchemes(): void {
  if (registered) {
    return;
  }
  registered = true;
  protocol.registerSchemesAsPrivileged([
    PLUGIN_PRIVILEGED_SCHEME,
    ARTIFACT_PRIVILEGED_SCHEME,
  ]);
}

/** 仅供单元测试重置单次注册防重入状态。 @internal */
export function resetPrivilegedSchemesRegistrationForTest(): void {
  registered = false;
}
