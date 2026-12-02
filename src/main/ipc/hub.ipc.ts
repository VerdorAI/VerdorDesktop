import type { ConnectionManager } from '../connection-manager';

/**
 * Reserved IPC registrar for future `zephyr.hub.v1` account login & node directory channels.
 * Kept as a clean no-op in Phase 1 so frozen `IPC_INVOKE` contracts remain untouched.
 */
export function registerHubIpc(_manager: ConnectionManager): string[] {
  return [];
}
