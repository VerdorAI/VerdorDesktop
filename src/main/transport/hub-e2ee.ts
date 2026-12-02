import type { HubZkRelayRemoteConfig } from '../../shared/types';
import type { DialedTransport } from './types';

export const HUB_E2EE_NOT_IMPLEMENTED = 'HUB_E2EE_NOT_IMPLEMENTED' as const;

export interface HubE2eeDialOptions {
  config: HubZkRelayRemoteConfig;
  connectTimeoutMs?: number;
}

export interface HubE2eeTransportHandle {
  readonly nodeId: string;
  readonly hubUrl: string;
  readonly localBridgeSocketPath: string;
  close(): Promise<void>;
}

/**
 * Explicit error raised when attempting to dial a ZephyrHub Noise NK + yamux E2EE tunnel
 * before Wave-Next Hub relay integration is implemented.
 */
export class HubE2eeNotImplementedError extends Error {
  public readonly code = HUB_E2EE_NOT_IMPLEMENTED;

  constructor(nodeId?: string) {
    super(
      nodeId
        ? `[${HUB_E2EE_NOT_IMPLEMENTED}] ZephyrHub Noise NK + yamux E2EE tunnel is reserved for a future milestone (nodeId=${nodeId})`
        : `[${HUB_E2EE_NOT_IMPLEMENTED}] ZephyrHub Noise NK + yamux E2EE tunnel is not implemented yet`,
    );
    this.name = 'HubE2eeNotImplementedError';
  }
}

/**
 * Reserved transport entry point for Tier-5 ZephyrHub zero-knowledge WSS + Noise NK + yamux relay.
 */
export async function dialHubE2eeTransport(
  config: HubZkRelayRemoteConfig,
): Promise<DialedTransport> {
  throw new HubE2eeNotImplementedError(config.nodeId);
}
