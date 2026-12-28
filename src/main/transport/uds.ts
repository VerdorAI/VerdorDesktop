/**
 * `[Main]` 本机 Unix Domain Socket 与 Windows Named Pipe gRPC 传输拨号器（`design/0001`、`incidents/0013`）。
 */

import path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import { isWindowsNamedPipePath } from '../daemon/paths';
import { createBaseChannelOptions, type DialedTransport } from './types';

// ==============================
// 导出本地 UDS / 命名管道拨号函数
// ==============================

/**
 * `[Main]` 为本地 Unix Domain Socket 或 Windows 命名管道构造 gRPC 传输通道描述。
 *
 * @remarks
 * 跨平台路径约定：
 * - 在 `win32` 平台且目标以 `\\.\pipe\` 或 `//./pipe/` 开头时，按命名管道处理并映射为
 *   `unix:<pipeName>`，以兼容 `@grpc/grpc-js` 的 Windows 命名管道拨号格式；
 * - 其余情形均调用 `path.resolve` 规范化为绝对路径并构造 `unix://<absPath>` 目标。
 *
 * 本地进程间通信依赖文件系统 `0700`/`0600` 权限控制，因此传输凭据使用非加密通道
 * （`grpc.credentials.createInsecure()`）。
 *
 * @param socketPath - 本地 UDS 文件路径或 Windows 命名管道路径（首尾空白会被裁剪）
 * @returns 包含 `dialTarget`、非加密凭据与基础 Keepalive 选项的 {@link DialedTransport}
 * @throws `Error` 当 `socketPath` 去除空白后为空字符串时同步抛出
 */
export function dialUdsTransport(socketPath: string): DialedTransport {
  const trimmed = socketPath.trim();
  if (!trimmed) {
    throw new Error('Local UDS / Named Pipe socket path is empty');
  }

  if (process.platform === 'win32') {
    if (!isWindowsNamedPipePath(trimmed)) {
      throw new Error(
        `Windows local daemon transport requires a Named Pipe path (\\\\.\\pipe\\...), got: ${trimmed}`,
      );
    }
    // 统一归一 //./pipe/<name> 为 \\.\pipe\<name>，避免 @grpc/grpc-js uri-parser 将 unix://./pipe/... 误拆为 authority="."
    const canonicalPipe = trimmed.startsWith('//./pipe/')
      ? `\\\\.\\pipe\\${trimmed.slice('//./pipe/'.length)}`
      : trimmed;
    return {
      targetKind: 'uds',
      dialTarget: `unix:${canonicalPipe}`,
      credentials: grpc.credentials.createInsecure(),
      channelOptions: createBaseChannelOptions(),
      endpointAddress: canonicalPipe,
      transportLabel: 'Local Named Pipe',
    };
  }

  const resolvedPath = path.resolve(trimmed);
  return {
    targetKind: 'uds',
    dialTarget: `unix://${resolvedPath}`,
    credentials: grpc.credentials.createInsecure(),
    channelOptions: createBaseChannelOptions(),
    endpointAddress: resolvedPath,
    transportLabel: 'Local UDS',
  };
}
