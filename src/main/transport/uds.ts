import path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import { createBaseChannelOptions, type DialedTransport } from './types';

function isWindowsNamedPipe(target: string): boolean {
  return target.startsWith('\\\\.\\pipe\\') || target.startsWith('//./pipe/');
}

/**
 * Creates a gRPC transport target for a local Unix Domain Socket (`unix://...`)
 * or Windows Named Pipe.
 */
export function dialUdsTransport(socketPath: string): DialedTransport {
  const trimmed = socketPath.trim();
  if (!trimmed) {
    throw new Error('Local UDS / Named Pipe socket path is empty');
  }

  if (process.platform === 'win32' && isWindowsNamedPipe(trimmed)) {
    return {
      dialTarget: `unix:${trimmed}`,
      credentials: grpc.credentials.createInsecure(),
      channelOptions: createBaseChannelOptions(),
      endpointAddress: trimmed,
      transportLabel: 'Local Named Pipe',
    };
  }

  const resolvedPath = path.resolve(trimmed);
  return {
    dialTarget: `unix://${resolvedPath}`,
    credentials: grpc.credentials.createInsecure(),
    channelOptions: createBaseChannelOptions(),
    endpointAddress: resolvedPath,
    transportLabel: 'Local UDS',
  };
}
