/**
 * `[Preload]` 守护进程脱敏配置摘要、节点身份与诊断检查桥接命名空间。
 *
 * @remarks
 * 本模块运行于 Electron `preload` 受限隔离层，所有方法均为 `invoke` 方向请求-响应调用，
 * 通过白名单 {@link IPC_INVOKE} 通道路由至主进程 `config.ipc.ts`。依据 `design/0002` 安全准则，
 * 仅暴露严格脱敏后的配置摘要与诊断元数据，永不向渲染进程传递明文模型密钥或认证令牌。
 */

import { ipcRenderer } from 'electron';
import type { ConfigWriteBridge } from '../../shared/contracts/apis/workspace-config';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { VerdorDesktopApi } from '../../shared/contracts/desktop-api';

// ==============================
// 配置与诊断命名空间类型与实现
// ==============================

/**
 * `[Preload]` 脱敏配置摘要、Harness 隔离模式更新、节点指纹身份与健康诊断接口子集。
 */
export type ConfigPreloadApi = Pick<
  VerdorDesktopApi,
  'getConfigSummary' | 'getIdentity' | 'getDiagnostics'
> &
  ConfigWriteBridge;

/**
 * `[Preload]` 挂载到 `window.verdor` 的脱敏配置与诊断桥接实现（纯 `invoke` 请求-响应）。
 */
export const configApi: ConfigPreloadApi = {
  getConfigSummary: () => ipcRenderer.invoke(IPC_INVOKE.configGetSummary),
  updateHarnessConfig: (req) => ipcRenderer.invoke(IPC_INVOKE.configUpdateHarness, req),
  getIdentity: () => ipcRenderer.invoke(IPC_INVOKE.configGetIdentity),
  getDiagnostics: () => ipcRenderer.invoke(IPC_INVOKE.configGetDiagnostics),
};
