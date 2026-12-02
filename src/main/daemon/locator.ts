import fs from 'node:fs';
import path from 'node:path';
import type { EndpointRecord } from '../../shared/types';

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
 * 1. `VERDOR_DAEMON_BIN` / `ZEPHYR_DAEMON_BIN` env var
 * 2. Caller-provided extraCandidates
 * 3. Sibling `../VerdorDaemon/bin/zephyr` or `../ZephyrDaemon/bin/zephyr`
 *    (relative to project root, bundle dir, or cwd)
 * 4. `PATH` lookup
 */
export function findZephyrDaemonBinary(extraCandidates: string[] = []): string | null {
  const binName = process.platform === 'win32' ? 'zephyr.exe' : 'zephyr';
  const candidates: string[] = [];

  if (process.env.VERDOR_DAEMON_BIN?.trim()) {
    candidates.push(path.resolve(process.env.VERDOR_DAEMON_BIN.trim()));
  }
  if (process.env.ZEPHYR_DAEMON_BIN?.trim()) {
    candidates.push(path.resolve(process.env.ZEPHYR_DAEMON_BIN.trim()));
  }

  for (const extra of extraCandidates) {
    if (extra.trim()) {
      candidates.push(path.resolve(extra.trim()));
    }
  }

  // Sibling repo candidates from cwd and both unbundled (src/main/daemon) & bundled (dist/main) dirs
  const baseDirs = [
    process.cwd(),
    path.resolve(__dirname, '../..'),
    path.resolve(__dirname, '../../..'),
    path.resolve(__dirname, '../../../..'),
  ];
  for (const base of baseDirs) {
    candidates.push(path.resolve(base, '../VerdorDaemon/bin', binName));
    candidates.push(path.resolve(base, 'VerdorDaemon/bin', binName));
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
    path.resolve(__dirname, '../../../proto'),
    path.resolve(__dirname, '../../proto'),
    path.resolve(__dirname, '../proto'),
    path.resolve(process.cwd(), 'proto'),
  );
  if (typeof process.resourcesPath === 'string' && process.resourcesPath.length > 0) {
    candidates.push(path.join(process.resourcesPath, 'proto'));
  }

  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (seen.has(candidate)) {
      continue;
    }
    seen.add(candidate);
    if (fs.existsSync(path.join(candidate, 'zephyr/core/v1/node.proto'))) {
      return candidate;
    }
  }
  throw new Error(
    `Unable to locate zephyr.core.v1 proto directory (checked: ${candidates.join(', ')})`,
  );
}
