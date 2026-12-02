import type { GetConfigSummaryResponse__Output } from '../gen/zephyr/core/v1/GetConfigSummaryResponse';
import type { GetDiagnosticsResponse__Output } from '../gen/zephyr/core/v1/GetDiagnosticsResponse';
import type { GetIdentityResponse__Output } from '../gen/zephyr/core/v1/GetIdentityResponse';
import type { ConnectionMode, RemoteTransportKind } from './connection';

export type {
  GetConfigSummaryResponse__Output,
  GetDiagnosticsResponse__Output,
  GetIdentityResponse__Output,
};

/**
 * Saved remote node connection profile stored under ~/.zephyr/desktop/profiles.json.
 * Note: Per design/0002, `~/.zephyr/desktop/` NEVER stores model configs, model API keys,
 * or OAuth tokens — only UI preferences and desktop remote node address profiles.
 * Bearer tokens for direct_tcp are held in-memory per session unless user explicitly enters them.
 */
export interface RemoteNodeProfile {
  id: string;
  name: string;
  transport: RemoteTransportKind;
  address?: string;
  certSha256?: string;
  serverName?: string;
  sshTarget?: string;
  remoteSocketPath?: string;
  sshPort?: number;
  identityFile?: string;
  updatedUnixMs: number;
}

export interface DesktopPreferences {
  lastMode: ConnectionMode | null;
  lastWorkspaceRoot: string;
  sidebarWidth: number;
  terminalHeight: number;
  terminalOpen: boolean;
  clientId: string;
  theme?: 'dark' | 'light' | 'system';
  motionMode?: 'system' | 'full' | 'reduced' | 'off';
  inspectorWidth?: number;
  inspectorOpen?: boolean;
  sidebarOpen?: boolean;
  petPlacement?: 'docked' | 'overlay' | 'hidden';
}
