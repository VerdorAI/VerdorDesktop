import { HUB_E2EE_NOT_IMPLEMENTED } from '../../transport/hub-e2ee';

export interface HubAccountSession {
  hubUrl: string;
  accountId: string;
  displayName?: string;
}

export interface HubNodeDirectoryEntry {
  nodeId: string;
  hostname: string;
  online: boolean;
  daemonStaticPubKey: string;
}

export interface HubRelayTicket {
  nodeId: string;
  relayUrl: string;
  ticket: string;
  expiresAtUnixMs: number;
}

/**
 * Reserved client facade for `zephyr.hub.v1` account auth, node directory, and relay tickets.
 * Not active in Phase 1; every method fails explicitly with `HUB_E2EE_NOT_IMPLEMENTED`.
 */
export class HubRpcService {
  private createReservedError(method: string): Error {
    const err = new Error(
      `[${HUB_E2EE_NOT_IMPLEMENTED}] HubRpcService.${method} is reserved for future ZephyrHub integration`,
    );
    (err as Error & { code?: string }).code = HUB_E2EE_NOT_IMPLEMENTED;
    return err;
  }

  public async getAccountSession(): Promise<HubAccountSession | null> {
    return null;
  }

  public async listNodes(): Promise<HubNodeDirectoryEntry[]> {
    throw this.createReservedError('listNodes');
  }

  public async requestRelayTicket(_nodeId: string): Promise<HubRelayTicket> {
    throw this.createReservedError('requestRelayTicket');
  }
}
