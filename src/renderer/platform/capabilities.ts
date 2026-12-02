import type { RemoteTransportKind } from '@shared/types/connection';

export type RuntimeKind = 'electron' | 'web';

export type SupportedTransport = 'local_uds' | RemoteTransportKind;

export const UNSUPPORTED_IN_WEB_RUNTIME = 'UNSUPPORTED_IN_WEB_RUNTIME' as const;

export type PlatformErrorCode = typeof UNSUPPORTED_IN_WEB_RUNTIME;

export interface PlatformCapabilities {
  readonly runtime: RuntimeKind;
  readonly canProbeLocalDaemon: boolean;
  readonly canSpawnSidecar: boolean;
  readonly canUseSshTunnel: boolean;
  readonly canSelectLocalDir: boolean;
  readonly canFloatPetWindow: boolean;
  readonly supportedTransports: readonly SupportedTransport[];
}

export class UnsupportedInWebRuntimeError extends Error {
  readonly code: PlatformErrorCode = UNSUPPORTED_IN_WEB_RUNTIME;
  readonly feature: string;

  constructor(feature: string, detail?: string) {
    const suffix = detail ? `：${detail}` : '';
    super(`[${UNSUPPORTED_IN_WEB_RUNTIME}] "${feature}" 仅在 Electron 桌面运行时可用${suffix}`);
    this.name = 'UnsupportedInWebRuntimeError';
    this.feature = feature;
  }
}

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

/**
 * Generates an immutable PlatformCapabilities matrix for the given runtime.
 */
export function createPlatformCapabilities(runtime: RuntimeKind): PlatformCapabilities {
  if (runtime === 'electron') {
    return Object.freeze({
      runtime: 'electron',
      canProbeLocalDaemon: true,
      canSpawnSidecar: true,
      canUseSshTunnel: true,
      canSelectLocalDir: true,
      canFloatPetWindow: true,
      supportedTransports: ELECTRON_TRANSPORTS,
    });
  }

  return Object.freeze({
    runtime: 'web',
    canProbeLocalDaemon: false,
    canSpawnSidecar: false,
    canUseSshTunnel: false,
    canSelectLocalDir: false,
    canFloatPetWindow: false,
    supportedTransports: WEB_TRANSPORTS,
  });
}

export function supportsTransport(
  capabilities: PlatformCapabilities,
  transport: SupportedTransport,
): boolean {
  return capabilities.supportedTransports.includes(transport);
}
