import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  DesktopPreferences,
  PersistedRightPaneState,
  RemoteNodeProfile,
  RemoteTransportKind,
  RightSideModuleId,
} from '../../shared/types';
import type { ResolvedZephyrPaths } from '../daemon/paths';

export interface WindowBoundsState {
  width: number;
  height: number;
  x?: number;
  y?: number;
  isMaximized?: boolean;
}

const VALID_THEMES = new Set<NonNullable<DesktopPreferences['theme']>>([
  'dark',
  'light',
  'system',
]);
const VALID_MOTION_MODES = new Set<NonNullable<DesktopPreferences['motionMode']>>([
  'system',
  'full',
  'reduced',
  'off',
]);
const VALID_PET_PLACEMENTS = new Set<NonNullable<DesktopPreferences['petPlacement']>>([
  'docked',
  'overlay',
  'hidden',
]);
const VALID_REMOTE_TRANSPORTS = new Set<RemoteTransportKind>([
  'direct_tcp',
  'ssh_tunnel',
  'connect_https',
  'hub_zk_relay',
]);
const VALID_RIGHT_MODULES = new Set<RightSideModuleId>([
  'git',
  'files',
  'board',
  'terminal',
  'browser',
]);

function sanitizeRightPane(
  pane: Partial<PersistedRightPaneState> | undefined,
  fallback: PersistedRightPaneState,
): PersistedRightPaneState {
  if (!pane || typeof pane !== 'object') {
    return {
      openTabs: [...fallback.openTabs],
      activeTab: fallback.activeTab,
      ...(fallback.fsViewMode ? { fsViewMode: fallback.fsViewMode } : {}),
    };
  }

  const openTabs: RightSideModuleId[] = [];
  if (Array.isArray(pane.openTabs)) {
    for (const tab of pane.openTabs) {
      if (VALID_RIGHT_MODULES.has(tab as RightSideModuleId) && !openTabs.includes(tab)) {
        openTabs.push(tab);
      }
    }
  }

  const activeTab: RightSideModuleId | null =
    pane.activeTab === null
      ? null
      : pane.activeTab && openTabs.includes(pane.activeTab)
        ? pane.activeTab
        : (openTabs[0] ?? null);

  const result: PersistedRightPaneState = {
    openTabs,
    activeTab,
  };
  if (pane.fsViewMode === 'content' || pane.fsViewMode === 'diff') {
    result.fsViewMode = pane.fsViewMode;
  }
  return result;
}

function ensurePrivateDir(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  }
  if (process.platform !== 'win32') {
    fs.chmodSync(dirPath, 0o700);
  }
}

function writeJsonAtomically(filePath: string, payload: unknown): void {
  const dir = path.dirname(filePath);
  ensurePrivateDir(dir);
  const tmpPath = path.join(
    dir,
    `.zephyr-tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`,
  );
  const serialized = `${JSON.stringify(payload, null, 2)}\n`;
  fs.writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
  if (process.platform !== 'win32') {
    fs.chmodSync(tmpPath, 0o600);
  }
  fs.renameSync(tmpPath, filePath);
}

function sanitizePreferences(
  input: Partial<DesktopPreferences>,
  defaults: DesktopPreferences,
): DesktopPreferences {
  const sanitized: DesktopPreferences = {
    lastMode:
      input.lastMode === 'persistent' ||
      input.lastMode === 'ephemeral' ||
      input.lastMode === 'remote'
        ? input.lastMode
        : null,
    lastWorkspaceRoot:
      typeof input.lastWorkspaceRoot === 'string' && input.lastWorkspaceRoot.trim()
        ? input.lastWorkspaceRoot
        : defaults.lastWorkspaceRoot,
    sidebarWidth:
      typeof input.sidebarWidth === 'number' &&
      Number.isFinite(input.sidebarWidth) &&
      input.sidebarWidth >= 200
        ? Math.round(input.sidebarWidth)
        : defaults.sidebarWidth,
    terminalHeight:
      typeof input.terminalHeight === 'number' &&
      Number.isFinite(input.terminalHeight) &&
      input.terminalHeight >= 140
        ? Math.round(input.terminalHeight)
        : defaults.terminalHeight,
    terminalOpen: typeof input.terminalOpen === 'boolean' ? input.terminalOpen : false,
    clientId:
      typeof input.clientId === 'string' && input.clientId.trim().length > 0
        ? input.clientId.trim()
        : defaults.clientId,
  };

  // Optional Wave-1+ UI preferences (strictly whitelisted, non-secret)
  if (input.theme !== undefined && VALID_THEMES.has(input.theme)) {
    sanitized.theme = input.theme;
  }
  if (input.motionMode !== undefined && VALID_MOTION_MODES.has(input.motionMode)) {
    sanitized.motionMode = input.motionMode;
  }
  if (
    typeof input.inspectorWidth === 'number' &&
    Number.isFinite(input.inspectorWidth) &&
    input.inspectorWidth >= 240 &&
    input.inspectorWidth <= 800
  ) {
    sanitized.inspectorWidth = Math.round(input.inspectorWidth);
  }
  if (typeof input.inspectorOpen === 'boolean') {
    sanitized.inspectorOpen = input.inspectorOpen;
  }
  if (typeof input.sidebarOpen === 'boolean') {
    sanitized.sidebarOpen = input.sidebarOpen;
  }
  if (input.petPlacement !== undefined && VALID_PET_PLACEMENTS.has(input.petPlacement)) {
    sanitized.petPlacement = input.petPlacement;
  }

  // v2 Floating Workbench preferences (strictly whitelisted, non-secret)
  if (typeof input.rightOpen === 'boolean') {
    sanitized.rightOpen = input.rightOpen;
  }
  if (
    typeof input.rightBaseWidth === 'number' &&
    Number.isFinite(input.rightBaseWidth) &&
    input.rightBaseWidth >= 240 &&
    input.rightBaseWidth <= 960
  ) {
    sanitized.rightBaseWidth = Math.max(340, Math.round(input.rightBaseWidth));
  }
  if (typeof input.rightSplit === 'boolean') {
    sanitized.rightSplit = input.rightSplit;
  }
  if (typeof input.splitRatio === 'number' && Number.isFinite(input.splitRatio)) {
    sanitized.splitRatio = Math.max(0.28, Math.min(0.72, Math.round(input.splitRatio * 1000) / 1000));
  }
  if (Array.isArray(input.rightPanes) && input.rightPanes.length === 2) {
    const defaultPane0: PersistedRightPaneState = {
      openTabs: ['git', 'files'],
      activeTab: 'git',
    };
    const defaultPane1: PersistedRightPaneState = {
      openTabs: ['files'],
      activeTab: 'files',
    };
    sanitized.rightPanes = [
      sanitizeRightPane(input.rightPanes[0], defaultPane0),
      sanitizeRightPane(input.rightPanes[1], defaultPane1),
    ];
  }
  if (Array.isArray(input.pinnedSessionIds)) {
    const uniquePins: string[] = [];
    for (const id of input.pinnedSessionIds) {
      if (typeof id === 'string') {
        const trimmed = id.trim();
        if (trimmed.length > 0 && !uniquePins.includes(trimmed)) {
          uniquePins.push(trimmed);
        }
      }
    }
    sanitized.pinnedSessionIds = uniquePins;
  }
  if (
    input.localSessionAliases &&
    typeof input.localSessionAliases === 'object' &&
    !Array.isArray(input.localSessionAliases)
  ) {
    const aliases: Record<string, string> = {};
    for (const [key, value] of Object.entries(input.localSessionAliases)) {
      const k = key.trim();
      if (k.length > 0 && typeof value === 'string') {
        const v = value.trim().slice(0, 160);
        if (v.length > 0) {
          aliases[k] = v;
        }
      }
    }
    sanitized.localSessionAliases = aliases;
  }

  return sanitized;
}

/**
 * Persists strictly non-secret desktop UI preferences, window bounds, and remote node address
 * profiles under `~/.zephyr/desktop/` (mode 0700).
 *
 * Per design/0002, this store NEVER stores model configs, API keys, OAuth tokens,
 * or bearer tokens.
 */
export class DesktopStore {
  private readonly paths: ResolvedZephyrPaths;

  constructor(paths: ResolvedZephyrPaths) {
    this.paths = paths;
  }

  public getPaths(): ResolvedZephyrPaths {
    return this.paths;
  }

  private createDefaultPreferences(): DesktopPreferences {
    return {
      lastMode: null,
      lastWorkspaceRoot: this.paths.homeDir,
      sidebarWidth: 280,
      terminalHeight: 240,
      terminalOpen: false,
      clientId: `desktop-${crypto.randomUUID()}`,
    };
  }

  public loadPreferences(): DesktopPreferences {
    const defaults = this.createDefaultPreferences();

    try {
      const raw = fs.readFileSync(this.paths.desktopPreferencesFile, 'utf8');
      const parsed = JSON.parse(raw) as Partial<DesktopPreferences>;
      const merged = sanitizePreferences(parsed ?? {}, defaults);
      if (!parsed || typeof parsed.clientId !== 'string' || !parsed.clientId.trim()) {
        this.savePreferences(merged);
      }
      return merged;
    } catch {
      // First launch: persist stable clientId under ~/.zephyr/desktop/preferences.json
      this.savePreferences(defaults);
      return defaults;
    }
  }

  public savePreferences(prefs: DesktopPreferences): DesktopPreferences {
    const defaults = this.createDefaultPreferences();
    // Whitelist strictly non-secret UI preference fields only
    const sanitized = sanitizePreferences(prefs, defaults);
    ensurePrivateDir(this.paths.zephyrRootDir);
    ensurePrivateDir(this.paths.desktopDir);
    writeJsonAtomically(this.paths.desktopPreferencesFile, sanitized);
    return sanitized;
  }

  public updatePreferences(patch: Partial<DesktopPreferences>): DesktopPreferences {
    const current = this.loadPreferences();
    return this.savePreferences({
      ...current,
      ...patch,
      clientId: current.clientId,
    });
  }

  public listProfiles(): RemoteNodeProfile[] {
    try {
      const raw = fs.readFileSync(this.paths.desktopProfilesFile, 'utf8');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return [];
      }
      return parsed.filter(
        (item): item is RemoteNodeProfile =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.name === 'string' &&
          VALID_REMOTE_TRANSPORTS.has(item.transport as RemoteTransportKind),
      );
    } catch {
      return [];
    }
  }

  public saveProfile(profile: Omit<RemoteNodeProfile, 'updatedUnixMs'>): RemoteNodeProfile[] {
    const existing = this.listProfiles();
    // Whitelist non-secret fields only; never persist bearer tokens, OAuth tokens, or API keys
    const sanitized: RemoteNodeProfile = {
      id: profile.id || crypto.randomUUID(),
      name: profile.name.trim() || 'Remote Node',
      transport: profile.transport,
      address: profile.address?.trim() || undefined,
      certSha256: profile.certSha256?.trim().toLowerCase().replace(/:/g, '') || undefined,
      serverName: profile.serverName?.trim() || undefined,
      sshTarget: profile.sshTarget?.trim() || undefined,
      remoteSocketPath: profile.remoteSocketPath?.trim() || undefined,
      sshPort:
        typeof profile.sshPort === 'number' && profile.sshPort > 0 ? profile.sshPort : undefined,
      identityFile: profile.identityFile?.trim() || undefined,
      updatedUnixMs: Date.now(),
    };

    const next = existing.filter((item) => item.id !== sanitized.id);
    next.unshift(sanitized);
    ensurePrivateDir(this.paths.zephyrRootDir);
    ensurePrivateDir(this.paths.desktopDir);
    writeJsonAtomically(this.paths.desktopProfilesFile, next);
    return next;
  }

  public deleteProfile(id: string): RemoteNodeProfile[] {
    const next = this.listProfiles().filter((item) => item.id !== id);
    ensurePrivateDir(this.paths.zephyrRootDir);
    ensurePrivateDir(this.paths.desktopDir);
    writeJsonAtomically(this.paths.desktopProfilesFile, next);
    return next;
  }

  public loadWindowBounds(): WindowBoundsState | null {
    try {
      const raw = fs.readFileSync(this.paths.desktopWindowStateFile, 'utf8');
      const parsed = JSON.parse(raw) as Partial<WindowBoundsState>;
      if (
        !parsed ||
        typeof parsed.width !== 'number' ||
        typeof parsed.height !== 'number' ||
        !Number.isFinite(parsed.width) ||
        !Number.isFinite(parsed.height)
      ) {
        return null;
      }
      return {
        width: Math.max(1024, Math.round(parsed.width)),
        height: Math.max(680, Math.round(parsed.height)),
        x: typeof parsed.x === 'number' && Number.isFinite(parsed.x) ? Math.round(parsed.x) : undefined,
        y: typeof parsed.y === 'number' && Number.isFinite(parsed.y) ? Math.round(parsed.y) : undefined,
        isMaximized: Boolean(parsed.isMaximized),
      };
    } catch {
      return null;
    }
  }

  public saveWindowBounds(bounds: WindowBoundsState): void {
    const sanitized: WindowBoundsState = {
      width: Math.max(1024, Math.round(bounds.width)),
      height: Math.max(680, Math.round(bounds.height)),
      x: typeof bounds.x === 'number' && Number.isFinite(bounds.x) ? Math.round(bounds.x) : undefined,
      y: typeof bounds.y === 'number' && Number.isFinite(bounds.y) ? Math.round(bounds.y) : undefined,
      isMaximized: Boolean(bounds.isMaximized),
    };
    ensurePrivateDir(this.paths.zephyrRootDir);
    ensurePrivateDir(this.paths.desktopDir);
    writeJsonAtomically(this.paths.desktopWindowStateFile, sanitized);
  }
}
