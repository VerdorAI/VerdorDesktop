import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Unix Domain Socket `sun_path` safe upper bound (Linux 108B / macOS 104B).
 * Per design/0001, every Zephyr UDS path must stay strictly under 100 UTF-8 bytes.
 */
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
  desktopWindowStateFile: string;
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
 * Checks whether a Unix socket path (plus optional atomic-takeover suffix) is strictly under 100 UTF-8 bytes.
 */
export function isSocketPathWithinLimit(socketPath: string, reserveSuffix = ''): boolean {
  if (!socketPath.trim()) {
    return false;
  }
  return Buffer.byteLength(`${socketPath}${reserveSuffix}`, 'utf8') < MAX_SOCKET_PATH_BYTES;
}

/**
 * Throws if a Unix socket path reaches or exceeds the 100-byte UDS kernel safety limit.
 */
export function assertSocketPathWithinLimit(socketPath: string, reserveSuffix = ''): void {
  const effective = `${socketPath}${reserveSuffix}`;
  const byteLen = Buffer.byteLength(effective, 'utf8');
  if (!socketPath.trim() || byteLen >= MAX_SOCKET_PATH_BYTES) {
    throw new Error(
      `Unix socket path exceeds ${MAX_SOCKET_PATH_BYTES}-byte limit (${byteLen} bytes): ${socketPath}`,
    );
  }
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
    desktopWindowStateFile: path.join(desktopDir, 'window-state.json'),
  };
}
