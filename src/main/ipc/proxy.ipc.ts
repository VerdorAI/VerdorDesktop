/**
 * `[Main]` 本机桌面端网络代理配置、系统探测与连通性测试 IPC 处理器注册模块（`design/0089`）。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，仅注册 `IPC_INVOKE.proxy*` 白名单通道；
 * 本机桌面代理修改优先由主进程 {@link ConnectionManager.updateLocalNetworkProxy} 落盘并
 * 刷新三路 Electron Session，当本机 UDS Daemon 在线时自动双向收敛且绝不串写远端节点。
 */

import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type {
  DetectSystemProxyInput,
  TestNetworkProxyInput,
  UpdateLocalNetworkProxyInput,
} from '../../shared/types';
import type { ConnectionManager } from '../connection-manager';

// ==============================
// 导出本机代理 IPC 通道注册函数
// ==============================

/**
 * `[Main]` 注册本机客户端网络代理 `IPC_INVOKE.proxy*` 处理器。
 *
 * @param manager - 主进程 {@link ConnectionManager} 单例
 * @returns 本模块注册的所有 `ipcMain.handle` 通道名称列表
 */
export function registerProxyIpc(manager: ConnectionManager): string[] {
  ipcMain.handle(IPC_INVOKE.proxyGetLocalConfig, () =>
    manager.getProxyManager().getLocalState(),
  );

  ipcMain.handle(
    IPC_INVOKE.proxyUpdateLocalConfig,
    (_evt, req: UpdateLocalNetworkProxyInput) => manager.updateLocalNetworkProxy(req),
  );

  ipcMain.handle(
    IPC_INVOKE.proxyDetectLocalSystem,
    (_evt, req?: DetectSystemProxyInput) =>
      manager.getProxyManager().detectLocalSystem(Boolean(req?.forceRefresh)),
  );

  ipcMain.handle(
    IPC_INVOKE.proxyTestLocal,
    (_evt, req?: TestNetworkProxyInput) => manager.getProxyManager().testLocal(req),
  );

  return [
    IPC_INVOKE.proxyGetLocalConfig,
    IPC_INVOKE.proxyUpdateLocalConfig,
    IPC_INVOKE.proxyDetectLocalSystem,
    IPC_INVOKE.proxyTestLocal,
  ];
}
