/**
 * `[Renderer]` 渲染层双运行时能力矩阵、受支持传输协议与 Web 诚实拒绝错误模块。
 *
 * @remarks
 * 根据运行宿主是 Electron 原生桌面环境还是纯浏览器静态 Web SPA，显式声明各本地能力开关
 * 与允许的传输通道白名单，并在 Web 端触发桌面独占能力时抛出 {@link UnsupportedInWebRuntimeError}。
 */

import type { RemoteTransportKind } from '@shared/types/connection';

// ==============================
// 导出类型、错误码与能力矩阵模型
// ==============================

/**
 * 渲染器当前所处的宿主运行时环境标识。
 *
 * @remarks
 * - `'electron'`：运行于 Electron 桌面窗口且已注入 `window.verdor` Preload 桥接；
 * - `'web'`：独立静态 Web SPA 或单元测试中无 Preload 桥接的纯浏览器模式。
 */
export type RuntimeKind = 'electron' | 'web';

/**
 * 客户端支持的守护进程连接传输协议类型（涵盖本机 UDS 与四种远程传输方式）。
 */
export type SupportedTransport = 'local_uds' | RemoteTransportKind;

/**
 * 纯 Web 运行时显式拒绝桌面独占能力时携带的稳定错误码常量。
 */
export const UNSUPPORTED_IN_WEB_RUNTIME = 'UNSUPPORTED_IN_WEB_RUNTIME' as const;

/**
 * 平台能力层抛出的机器可读错误码联合类型。
 */
export type PlatformErrorCode = typeof UNSUPPORTED_IN_WEB_RUNTIME;

/**
 * 描述当前渲染器运行时能力开关与传输白名单的不可变矩阵。
 */
export interface PlatformCapabilities {
  /** 当前能力矩阵对应的运行时类型。 */
  readonly runtime: RuntimeKind;
  /** 是否允许探测本机常驻 Daemon 的 Unix Domain Socket 与 `endpoint.json`。 */
  readonly canProbeLocalDaemon: boolean;
  /** 是否允许拉起随桌面生命周期管理的 `--ephemeral` 本地边车进程。 */
  readonly canSpawnSidecar: boolean;
  /** 是否允许创建本地 SSH 端口或 UDS 转发隧道子进程。 */
  readonly canUseSshTunnel: boolean;
  /** 是否允许调起系统原生目录选择对话框。 */
  readonly canSelectLocalDir: boolean;
  /** 是否允许调用操作系统默认应用打开或文件管理器定位本机文件（Electron 为 `true`，纯 Web 为 `false`）。 */
  readonly canOpenLocalPath: boolean;
  /** 是否允许直接打开本机桌面日志目录并在文件管理器定位导出的压缩包（Electron 为 `true`，纯 Web 为 `false`）。 */
  readonly canOpenLocalLogsDir: boolean;
  /** 是否支持嵌入 Electron 主进程原生 `WebContentsView` 浏览器预览视图。 */
  readonly canEmbedNativeBrowser: boolean;
  /** 是否支持本地连接下的单窗口电脑控制（Electron 为 `true`，纯 Web 为 `false`）。 */
  readonly canUseComputerControl: boolean;
  /** 是否支持创建操作系统级独立插件窗口与透明悬浮表面（Electron 为 `true`，纯 Web 降级为工作台内浮动层并设为 `false`）。 */
  readonly canFloatWindow: boolean;
  /** 是否支持附着到守护进程交互式 PTY 终端并接收流式输出。 */
  readonly canAttachPty: boolean;
  /** 是否允许无需浏览器权限弹窗直接静默枚举本机已安装字体（Electron 为 `true`，纯 Web 为 `false`）。 */
  readonly canAutoEnumerateLocalFonts: boolean;
  /** 是否支持通过操作系统原生通知中心与桌面级角标投递提醒（Electron 为 `true`，纯 Web 使用浏览器通知并设为 `false`）。 */
  readonly canUseNativeNotifications: boolean;
  /** 当前运行时允许选用的传输协议只读列表。 */
  readonly supportedTransports: readonly SupportedTransport[];
}

/**
 * 表示纯 Web 运行时明确拒绝某项仅 Electron 桌面端可用能力的结构化异常。
 *
 * @remarks
 * 上层 UI 与 Store 可通过 {@link isUnsupportedInWebRuntimeError} 识别此异常，
 * 并向用户诚实展示功能不可用说明或引导切换远端连接模式。
 */
export class UnsupportedInWebRuntimeError extends Error {
  /** 机器可读的稳定平台错误码，固定为 {@link UNSUPPORTED_IN_WEB_RUNTIME}。 */
  readonly code: PlatformErrorCode = UNSUPPORTED_IN_WEB_RUNTIME;

  /** 被拒绝的桌面独占功能名称或调用标识（如 `'probeLocalDaemon'`、`'connect(ssh_tunnel)'`）。 */
  readonly feature: string;

  /**
   * 构造纯 Web 不支持桌面能力的错误实例。
   *
   * @param feature - 触发拒绝的功能或操作名称
   * @param detail - 可选补充原因说明，将附加在错误消息末尾
   */
  constructor(feature: string, detail?: string) {
    const suffix = detail ? `：${detail}` : '';
    super(`[${UNSUPPORTED_IN_WEB_RUNTIME}] "${feature}" 仅在 Electron 桌面运行时可用${suffix}`);
    this.name = 'UnsupportedInWebRuntimeError';
    this.feature = feature;
  }
}

// ==============================
// 私有运行时传输通道白名单映射
// ==============================

const ELECTRON_TRANSPORTS: readonly SupportedTransport[] = Object.freeze([
  'local_uds',
  'direct_tcp',
  'ssh_tunnel',
  'connect_https',
  'hub_zk_relay',
]);

const WEB_TRANSPORTS: readonly SupportedTransport[] = Object.freeze([
  'connect_https',
  'hub_zk_relay',
]);

// ==============================
// 公开能力判定与矩阵构造函数
// ==============================

/**
 * 判断未知异常是否为 {@link UnsupportedInWebRuntimeError}（兼容跨边界结构化错误对象）。
 *
 * @param error - 待判定的捕获异常对象
 * @returns 若属于纯 Web 不支持错误则返回 `true`（收窄类型为 {@link UnsupportedInWebRuntimeError}）
 */
export function isUnsupportedInWebRuntimeError(
  error: unknown,
): error is UnsupportedInWebRuntimeError {
  return (
    error instanceof UnsupportedInWebRuntimeError ||
    (typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: unknown }).code === UNSUPPORTED_IN_WEB_RUNTIME)
  );
}

/**
 * 为指定运行时环境生成冻结不可变的 {@link PlatformCapabilities} 能力矩阵。
 *
 * @param runtime - 目标运行时环境（`'electron'` 或 `'web'`）
 * @returns 经 `Object.freeze` 冻结的不可变能力矩阵对象
 *
 * @example
 * ```ts
 * const webCaps = createPlatformCapabilities('web');
 * webCaps.canSpawnSidecar; // false
 * webCaps.supportedTransports; // ['connect_https', 'hub_zk_relay']
 * ```
 */
export function createPlatformCapabilities(runtime: RuntimeKind): PlatformCapabilities {
  if (runtime === 'electron') {
    return Object.freeze({
      runtime: 'electron',
      canProbeLocalDaemon: true,
      canSpawnSidecar: true,
      canUseSshTunnel: true,
      canSelectLocalDir: true,
      canOpenLocalPath: true,
      canOpenLocalLogsDir: true,
      canEmbedNativeBrowser: true,
      canUseComputerControl: true,
      canFloatWindow: true,
      canAttachPty: true,
      canAutoEnumerateLocalFonts: true,
      canUseNativeNotifications: true,
      supportedTransports: ELECTRON_TRANSPORTS,
    });
  }

  return Object.freeze({
    runtime: 'web',
    canProbeLocalDaemon: false,
    canSpawnSidecar: false,
    canUseSshTunnel: false,
    canSelectLocalDir: false,
    canOpenLocalPath: false,
    canOpenLocalLogsDir: false,
    canEmbedNativeBrowser: false,
    canUseComputerControl: false,
    canFloatWindow: false,
    canAttachPty: true,
    canAutoEnumerateLocalFonts: false,
    canUseNativeNotifications: false,
    supportedTransports: WEB_TRANSPORTS,
  });
}

/**
 * 判断给定能力矩阵是否支持指定的传输协议。
 *
 * @param capabilities - 目标运行时能力矩阵
 * @param transport - 待检查的传输协议标识
 * @returns 若 `capabilities.supportedTransports` 包含该协议则返回 `true`
 */
export function supportsTransport(
  capabilities: PlatformCapabilities,
  transport: SupportedTransport,
): boolean {
  return capabilities.supportedTransports.includes(transport);
}
