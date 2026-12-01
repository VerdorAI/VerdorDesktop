import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  DesktopPreferences,
  EndpointRecord,
  RemoteNodeProfile,
} from '../shared/types';

export const MAX_SOCKET_PATH_BYTES = 100;

export interface ResolvedZephyrPaths {
  homeDir: string;
  zephyrRootDir: string;
  daemonDir: string;
  hostHash: string;
  hostDir: string;
  endpointFile: string;
  lockFile: string;
  defaultSocketPath: string;
  desktopDir: string;
  desktopPreferencesFile: string;
  desktopProfilesFile: string;
}

function mapNodePlatformToGoos(platform: NodeJS.Platform): string {
  switch (platform) {
    case 'win32':
      return 'windows';
    case 'darwin':
      return 'darwin';
    case 'linux':
      return 'linux';
    default:
      return platform;
  }
}

function mapNodeArchToGoarch(arch: string): string {
  switch (arch) {
    case 'x64':
      return 'amd64';
    case 'ia32':
      return '386';
    case 'arm64':
      return 'arm64';
    default:
      return arch;
  }
}

const IO_PLATFORM_UUID_RE = /"IOPlatformUUID"\s*=\s*"([^"]+)"/;

/**
 * Computes machineId identically to ZephyrDaemon/internal/config/paths.go:detectMachineID.
 */
export function detectMachineId(hostnameOverride?: string): string {
  // 1. Linux machine-id paths
  for (const candidate of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
    try {
      const content = fs.readFileSync(candidate, 'utf8').trim();
      if (content.length > 0) {
        return content;
      }
    } catch {
      // ignore missing/unreadable candidate
    }
  }

  // 2. macOS IOPlatformUUID via ioreg
  if (process.platform === 'darwin') {
    try {
      const out = execFileSync('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], {
        encoding: 'utf8',
        timeout: 2000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const match = IO_PLATFORM_UUID_RE.exec(out);
      if (match && match[1]) {
        const id = match[1].trim();
        if (id.length > 0) {
          return id;
        }
      }
    } catch {
      // fall through to hostname fallback
    }
  }

  // 3. Deterministic fallback matching Go runtime.GOOS / runtime.GOARCH
  const hostname = (hostnameOverride ?? os.hostname() ?? 'localhost').trim() || 'localhost';
  const goos = mapNodePlatformToGoos(process.platform);
  const goarch = mapNodeArchToGoarch(process.arch);
  return `${hostname}:${goos}:${goarch}`;
}

/**
 * Computes the 16-character lowercase hex SHA-256 prefix matching ZephyrDaemon's ComputeHostHash.
 */
export function computeHostHash(machineId?: string): string {
  const effectiveId = (machineId ?? detectMachineId()).trim();
  return crypto.createHash('sha256').update(effectiveId, 'utf8').digest('hex').slice(0, 16);
}

/**
 * Resolves ~/.zephyr/daemon and ~/.zephyr/desktop paths without touching disk.
 */
export function resolveZephyrPaths(options?: {
  homeDir?: string;
  machineId?: string;
}): ResolvedZephyrPaths {
  const homeDir = path.resolve(options?.homeDir?.trim() || os.homedir());
  const hostHash = computeHostHash(options?.machineId);
  const zephyrRootDir = path.join(homeDir, '.zephyr');
  const daemonDir = path.join(zephyrRootDir, 'daemon');
  const hostDir = path.join(daemonDir, 'hosts', hostHash);
  const desktopDir = path.join(zephyrRootDir, 'desktop');

  return {
    homeDir,
    zephyrRootDir,
    daemonDir,
    hostHash,
    hostDir,
    endpointFile: path.join(hostDir, 'endpoint.json'),
    lockFile: path.join(hostDir, 'daemon.lock'),
    defaultSocketPath: path.join(daemonDir, `d-${hostHash}.sock`),
    desktopDir,
    desktopPreferencesFile: path.join(desktopDir, 'preferences.json'),
    desktopProfilesFile: path.join(desktopDir, 'profiles.json'),
  };
}

/**
 * Reads and validates daemon/hosts/<hosthash>/endpoint.json without following symlinks.
 */
export function readEndpointRecord(endpointFile: string): EndpointRecord | null {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(endpointFile);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return null;
    }
    throw err;
  }

  if (stat.isSymbolicLink()) {
    throw new Error(`Refusing to follow symlink for endpoint file: ${endpointFile}`);
  }
  if (!stat.isFile()) {
    throw new Error(`Endpoint path is not a regular file: ${endpointFile}`);
  }

  const raw = fs.readFileSync(endpointFile, 'utf8');
  const parsed = JSON.parse(raw) as Partial<EndpointRecord>;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(`Invalid endpoint.json payload in ${endpointFile}`);
  }
  if (!parsed.daemon_id || !parsed.daemon_epoch || !parsed.transport || !parsed.address) {
    throw new Error(`Incomplete endpoint.json record in ${endpointFile}`);
  }

  return {
    schema_version: typeof parsed.schema_version === 'number' ? parsed.schema_version : 1,
    daemon_id: String(parsed.daemon_id),
    daemon_epoch: String(parsed.daemon_epoch),
    pid: typeof parsed.pid === 'number' ? parsed.pid : 0,
    transport: String(parsed.transport),
    address: String(parsed.address),
    started_unix_ms: typeof parsed.started_unix_ms === 'number' ? parsed.started_unix_ms : 0,
  };
}

function isExecutableFile(candidate: string): boolean {
  try {
    const stat = fs.statSync(candidate);
    if (!stat.isFile()) {
      return false;
    }
    if (process.platform === 'win32') {
      return true;
    }
    fs.accessSync(candidate, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Locates the local `zephyr` daemon binary:
 * 1. `ZEPHYR_DAEMON_BIN` env var
 * 2. Sibling `../ZephyrDaemon/bin/zephyr` (relative to project root or cwd)
 * 3. `PATH` lookup
 */
export function findZephyrDaemonBinary(extraCandidates: string[] = []): string | null {
  const binName = process.platform === 'win32' ? 'zephyr.exe' : 'zephyr';
  const candidates: string[] = [];

  if (process.env.ZEPHYR_DAEMON_BIN?.trim()) {
    candidates.push(path.resolve(process.env.ZEPHYR_DAEMON_BIN.trim()));
  }

  for (const extra of extraCandidates) {
    if (extra.trim()) {
      candidates.push(path.resolve(extra.trim()));
    }
  }

  // Sibling repo candidates from cwd and from compiled/source module dir
  const baseDirs = [
    process.cwd(),
    path.resolve(__dirname, '../..'),
    path.resolve(__dirname, '../../..'),
  ];
  for (const base of baseDirs) {
    candidates.push(path.resolve(base, '../ZephyrDaemon/bin', binName));
    candidates.push(path.resolve(base, 'ZephyrDaemon/bin', binName));
  }

  // PATH candidates
  const pathEnv = process.env.PATH || '';
  for (const segment of pathEnv.split(path.delimiter)) {
    if (segment.trim()) {
      candidates.push(path.join(segment.trim(), binName));
    }
  }

  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (seen.has(candidate)) {
      continue;
    }
    seen.add(candidate);
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Resolves the `proto/` root containing `zephyr/core/v1/*.proto`.
 */
export function resolveProtoRootDir(explicitDir?: string): string {
  const candidates: string[] = [];
  if (explicitDir?.trim()) {
    candidates.push(path.resolve(explicitDir.trim()));
  }
  candidates.push(
    path.resolve(__dirname, '../../proto'),
    path.resolve(__dirname, '../proto'),
    path.resolve(process.cwd(), 'proto'),
  );
  if (typeof process.resourcesPath === 'string' && process.resourcesPath.length > 0) {
    candidates.push(path.join(process.resourcesPath, 'proto'));
  }

  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'zephyr/core/v1/node.proto'))) {
      return candidate;
    }
  }
  throw new Error(`Unable to locate zephyr.core.v1 proto directory (checked: ${candidates.join(', ')})`);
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
  const tmpPath = path.join(dir, `.zephyr-tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
  const serialized = `${JSON.stringify(payload, null, 2)}\n`;
  fs.writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
  if (process.platform !== 'win32') {
    fs.chmodSync(tmpPath, 0o600);
  }
  fs.renameSync(tmpPath, filePath);
}

/**
 * Persists strictly non-secret desktop UI preferences and remote node address profiles
 * under `~/.zephyr/desktop/` (mode 0700).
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

  public loadPreferences(): DesktopPreferences {
    const defaults: DesktopPreferences = {
      lastMode: null,
      lastWorkspaceRoot: this.paths.homeDir,
      sidebarWidth: 280,
      terminalHeight: 240,
      terminalOpen: false,
      clientId: `desktop-${crypto.randomUUID()}`,
    };

    try {
      const raw = fs.readFileSync(this.paths.desktopPreferencesFile, 'utf8');
      const parsed = JSON.parse(raw) as Partial<DesktopPreferences>;
      const merged: DesktopPreferences = {
        lastMode:
          parsed.lastMode === 'persistent' ||
          parsed.lastMode === 'ephemeral' ||
          parsed.lastMode === 'remote'
            ? parsed.lastMode
            : null,
        lastWorkspaceRoot:
          typeof parsed.lastWorkspaceRoot === 'string' && parsed.lastWorkspaceRoot.trim()
            ? parsed.lastWorkspaceRoot
            : defaults.lastWorkspaceRoot,
        sidebarWidth:
          typeof parsed.sidebarWidth === 'number' && parsed.sidebarWidth >= 200
            ? parsed.sidebarWidth
            : defaults.sidebarWidth,
        terminalHeight:
          typeof parsed.terminalHeight === 'number' && parsed.terminalHeight >= 140
            ? parsed.terminalHeight
            : defaults.terminalHeight,
        terminalOpen: typeof parsed.terminalOpen === 'boolean' ? parsed.terminalOpen : false,
        clientId:
          typeof parsed.clientId === 'string' && parsed.clientId.trim().length > 0
            ? parsed.clientId
            : defaults.clientId,
      };
      if (!parsed.clientId) {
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
    // Whitelist strictly UI preference fields only
    const sanitized: DesktopPreferences = {
      lastMode: prefs.lastMode,
      lastWorkspaceRoot: prefs.lastWorkspaceRoot,
      sidebarWidth: prefs.sidebarWidth,
      terminalHeight: prefs.terminalHeight,
      terminalOpen: prefs.terminalOpen,
      clientId: prefs.clientId,
    };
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
          (item.transport === 'direct_tcp' || item.transport === 'ssh_tunnel'),
      );
    } catch {
      return [];
    }
  }

  public saveProfile(profile: Omit<RemoteNodeProfile, 'updatedUnixMs'>): RemoteNodeProfile[] {
    const existing = this.listProfiles();
    // Whitelist non-secret fields only; never persist bearer tokens or API keys
    const sanitized: RemoteNodeProfile = {
      id: profile.id || crypto.randomUUID(),
      name: profile.name.trim() || 'Remote Node',
      transport: profile.transport,
      address: profile.address?.trim() || undefined,
      certSha256: profile.certSha256?.trim().toLowerCase().replace(/:/g, '') || undefined,
      serverName: profile.serverName?.trim() || undefined,
      sshTarget: profile.sshTarget?.trim() || undefined,
      remoteSocketPath: profile.remoteSocketPath?.trim() || undefined,
      sshPort: typeof profile.sshPort === 'number' && profile.sshPort > 0 ? profile.sshPort : undefined,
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
}
