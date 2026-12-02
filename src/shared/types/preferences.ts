import type { GetConfigSummaryResponse__Output } from '../gen/zephyr/core/v1/GetConfigSummaryResponse';
import type { GetDiagnosticsResponse__Output } from '../gen/zephyr/core/v1/GetDiagnosticsResponse';
import type { GetIdentityResponse__Output } from '../gen/zephyr/core/v1/GetIdentityResponse';
import type { ConnectionMode, RemoteTransportKind } from './connection';

export type {
  GetConfigSummaryResponse__Output,
  GetDiagnosticsResponse__Output,
  GetIdentityResponse__Output,
};

export type RightSideModuleId = 'git' | 'files' | 'board' | 'terminal' | 'browser';
export type RightSideFsViewMode = 'content' | 'source' | 'diff' | 'render';

export interface PersistedRightPaneState {
  openTabs: RightSideModuleId[];
  activeTab: RightSideModuleId | null;
  fsViewMode?: RightSideFsViewMode;
}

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
  /** @deprecated Legacy v1 field migrated into rightBaseWidth (>= 340). */
  inspectorWidth?: number;
  /** @deprecated Legacy v1 field migrated into rightOpen. */
  inspectorOpen?: boolean;
  sidebarOpen?: boolean;
  petPlacement?: 'docked' | 'overlay' | 'hidden';
  /** v2 Right Side open flag (PanelRightClose / PanelRightOpen). */
  rightOpen?: boolean;
  /** v2 Right Side base width (>= 340px). */
  rightBaseWidth?: number;
  /** v2 Right Side vertical 1-to-2 split toggle. */
  rightSplit?: boolean;
  /** v2 Right Side split top/bottom ratio in [0.28, 0.72]. */
  splitRatio?: number;
  /** v2 Right Side persisted pane tabs for pane 0 (top/primary) and pane 1 (bottom). */
  rightPanes?: [PersistedRightPaneState, PersistedRightPaneState];
  /** v2 Sidebar pinned conversation IDs (folders/projects are strictly forbidden from pinning). */
  pinnedSessionIds?: string[];
  /** v2 Local-only session title aliases fallback when Daemon lacks UpdateSessionMetadata RPC. */
  localSessionAliases?: Record<string, string>;
  /** design/0015: Whether public Web URL OG link preview is enabled (default true). */
  webLinkPreviewEnabled?: boolean;
}
