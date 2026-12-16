import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { isPackaged: true },
}));

import { ComputerHelperClient, resolveHelperExecutable } from '../../../src/main/computer/helper-client';

const ROOT = process.cwd();
const FAKE_HELPER_PATH = path.resolve(ROOT, 'native/computer-helper/fake/fake-helper.mjs');
const VECTORS_PATH = path.resolve(ROOT, 'native/computer-helper/conformance/vectors.json');
const BUILD_HELPER_URL = pathToFileURL(path.resolve(ROOT, 'scripts/build-computer-helper.mjs')).href;
const AFTER_PACK_PATH = path.resolve(ROOT, 'scripts/after-pack.cjs');
const MAC_HELPER_ARCH_KEY = process.arch === 'arm64' ? 'mac-arm64' : 'mac-x64';
const MAC_HELPER_BIN = path.resolve(ROOT, 'resources/computer-helper', MAC_HELPER_ARCH_KEY, 'verdor-computer-helper');
const MAC_HELPER_MANIFEST = path.resolve(ROOT, 'resources/computer-helper/computer-helper-manifest.json');

interface ConformanceVectorFile {
  tasks: Array<{
    id: string;
    app_kind: 'native' | 'electron';
    category: string;
    target_window_id: string;
    scenario?: Record<string, unknown>;
    steps: Array<Record<string, unknown>>;
    assertions: Record<string, unknown>;
  }>;
  security_and_failure_vectors: Array<{ id: string } & Record<string, unknown>>;
}

const tempDirs: string[] = [];
function makeTmpDir(prefix = 'verdor-cu-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

class FakeHelperClient {
  private seq = 0;
  private pending = new Map<string, (msg: Record<string, unknown>) => void>();
  public readonly stderrChunks: string[] = [];
  public readonly exitPromise: Promise<number | null>;
  public readonly child;

  constructor(envExtra: Record<string, string> = {}) {
    this.child = spawn(process.execPath, [FAKE_HELPER_PATH], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...envExtra },
    });
    this.child.stderr.on('data', (chunk) => this.stderrChunks.push(String(chunk)));
    readline.createInterface({ input: this.child.stdout, crlfDelay: Infinity }).on('line', (line) => {
      const msg = JSON.parse(line) as Record<string, unknown>;
      const resolve = this.pending.get(String(msg.id ?? ''));
      if (resolve) {
        this.pending.delete(String(msg.id));
        resolve(msg);
      }
    });
    this.exitPromise = new Promise((resolve) => this.child.on('exit', (code) => resolve(code)));
  }

  call(method: string, params: Record<string, unknown> = {}, remainingMs = 5000): Promise<Record<string, unknown>> {
    const id = `rpc-${++this.seq}`;
    const frame = JSON.stringify({ id, method, remaining_ms: remainingMs, params }) + '\n';
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`RPC timeout calling ${method}`));
      }, 8000);
      this.pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      this.child.stdin.write(frame);
    });
  }

  closeStdin(): void {
    this.child.stdin.end();
  }
}

function makeFakeBinary(format: 'macho' | 'pe' | 'elf', arch: 'arm64' | 'x64'): Buffer {
  const buf = Buffer.alloc(128, 0);
  if (format === 'macho') {
    buf.writeUInt32LE(0xfeedfacf, 0);
    buf.writeUInt32LE(arch === 'arm64' ? 0x0100000c : 0x01000007, 4);
  } else if (format === 'pe') {
    buf[0] = 0x4d;
    buf[1] = 0x5a;
    buf.writeUInt32LE(0x40, 0x3c);
    buf.write('PE\0\0', 0x40, 'ascii');
    buf.writeUInt16LE(arch === 'arm64' ? 0xaa64 : 0x8664, 0x44);
  } else {
    buf.set([0x7f, 0x45, 0x4c, 0x46, 2, 1], 0);
    buf.writeUInt16LE(arch === 'arm64' ? 0x00b7 : 0x003e, 18);
  }
  return buf;
}

describe('Computer Use Fake Helper Conformance Suite (20 tasks + C1/C3/C4/C5/Security)', () => {
  const vectors = JSON.parse(fs.readFileSync(VECTORS_PATH, 'utf8')) as ConformanceVectorFile;

  it('vectors.json defines exactly 20 tasks (10 native + 10 electron) and 10 security vectors', () => {
    expect(vectors.tasks).toHaveLength(20);
    expect(vectors.tasks.filter((t) => t.app_kind === 'native')).toHaveLength(10);
    expect(vectors.tasks.filter((t) => t.app_kind === 'electron')).toHaveLength(10);
    expect(vectors.security_and_failure_vectors).toHaveLength(10);
  });

  it.each(vectors.tasks)('conformance task: $id ($app_kind / $category)', async (task) => {
    const tmp = makeTmpDir('verdor-task-');
    const stateFile = path.join(tmp, 'state.json');
    const lockFile = path.join(tmp, 'session.lock');
    const client = new FakeHelperClient({
      VERDOR_FAKE_HELPER_STATE_FILE: stateFile,
      VERDOR_FAKE_HELPER_SCENARIO: JSON.stringify(task.scenario ?? {}),
    });

    const windows = ((await client.call('list_windows')).result as { windows: Array<Record<string, unknown>> }).windows;
    const winById = new Map(windows.map((w) => [String(w.window_id), w]));
    let activeLease = `lease-${task.id}`;
    let lastObs: Record<string, unknown> | null = null;
    let lastAct: Record<string, unknown> | null = null;
    let lastPoll: Record<string, unknown> | null = null;
    let lastRelease: Record<string, unknown> | null = null;
    let lastHandshake: Record<string, unknown> | null = null;
    let prepareOutcome: Record<string, unknown> | null = null;
    const capturedSnapshots = new Map<string, Record<string, unknown>>();

    for (const step of task.steps) {
      const method = String(step.method);
      if (method === 'handshake') {
        lastHandshake = (await client.call('handshake')).result as Record<string, unknown>;
      } else if (method === 'bind_window') {
        activeLease = String(step.lease_id ?? activeLease);
        const target = winById.get(String(step.target_window_id ?? task.target_window_id))!;
        const res = await client.call('bind_window', { fingerprint: target.fingerprint, lease_id: activeLease, local_lock_path: lockFile });
        expect(res.ok).toBe(true);
      } else if (method === 'observe') {
        const res = await client.call('observe', { lease_id: String(step.lease_id ?? activeLease), ...((step.params as Record<string, unknown>) ?? {}) });
        expect(res.ok).toBe(true);
        lastObs = res.result as Record<string, unknown>;
        if (step.capture_as) capturedSnapshots.set(String(step.capture_as), lastObs);
      } else if (method === 'act') {
        const snap = step.use_captured_snapshot ? capturedSnapshots.get(String(step.use_captured_snapshot))! : lastObs!;
        const node = (snap.nodes as Array<Record<string, unknown>>).find((n) => n.label === step.control_label)!;
        const res = await client.call('act', {
          lease_id: activeLease,
          request_id: String(step.request_id ?? `req-${Math.random()}`),
          snapshot_id: snap.snapshot_id,
          ref: node.ref,
          action: step.action,
          value: step.value,
          expected_value: step.expected_value,
          prepare_only: Boolean(step.prepare_only),
        });
        expect(res.ok).toBe(true);
        lastAct = res.result as Record<string, unknown>;
        if (step.prepare_only) prepareOutcome = lastAct;
      } else if (method === 'poll_window_state') {
        lastPoll = (await client.call('poll_window_state', { lease_id: activeLease })).result as Record<string, unknown>;
      } else if (method === 'release') {
        lastRelease = (await client.call('release', { lease_id: String(step.lease_id ?? activeLease), ...((step.params as Record<string, unknown>) ?? {}) })).result as Record<string, unknown>;
      } else if (method === 'shutdown') {
        expect((await client.call('shutdown', (step.params as Record<string, unknown>) ?? {})).ok).toBe(true);
      }
    }

    if (task.steps.every((s) => s.method !== 'shutdown')) await client.call('shutdown', { reason: 'test_done' });
    const exitCode = await client.exitPromise;

    const a = task.assertions;
    if (a.expected_exit_code !== undefined) expect(exitCode).toBe(a.expected_exit_code);
    if (a.expected_node_count !== undefined) expect((lastObs!.nodes as unknown[]).length).toBe(a.expected_node_count);
    if (a.expected_target_alive !== undefined) expect(lastObs!.target_alive).toBe(a.expected_target_alive);
    if (a.expected_labels) {
      const labels = (lastObs!.nodes as Array<Record<string, unknown>>).map((n) => n.label);
      for (const lbl of a.expected_labels as string[]) expect(labels).toContain(lbl);
    }
    if (a.expected_values) {
      const nodes = lastObs!.nodes as Array<Record<string, unknown>>;
      for (const [lbl, val] of Object.entries(a.expected_values as Record<string, string>)) {
        expect(nodes.find((n) => n.label === lbl)?.value).toBe(val);
      }
    }
    if (a.expected_prepare_delivery) expect(prepareOutcome?.delivery).toBe(a.expected_prepare_delivery);
    if (a.expected_delivery) expect(lastAct?.delivery).toBe(a.expected_delivery);
    if (a.expected_ok !== undefined) expect(lastAct?.ok).toBe(a.expected_ok);
    if (a.expected_error_code) expect(lastAct?.error_code).toBe(a.expected_error_code);
    if (a.expected_image_mime_type) {
      expect(lastObs!.image_mime_type).toBe(a.expected_image_mime_type);
      const decoded = Buffer.from(String(lastObs!.image_png_base64), 'base64');
      expect(decoded.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(true);
      expect(decoded.length).toBeLessThanOrEqual(Number(a.expected_max_image_bytes));
    }
    if (a.expected_overlay_positioning !== undefined) {
      expect((lastHandshake!.capabilities as Record<string, unknown>).overlay_positioning).toBe(a.expected_overlay_positioning);
    }
    if (a.expected_user_intervened !== undefined) expect(lastPoll?.user_intervened).toBe(a.expected_user_intervened);
    if (a.expected_released !== undefined) expect(lastRelease?.released).toBe(a.expected_released);

    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8')) as { counts: Record<string, number> };
    for (const [k, cnt] of Object.entries((a.expected_dispatch_counts as Record<string, number>) ?? {})) {
      expect(state.counts[k] ?? 0).toBe(cnt);
    }
  });

  it('enforces session lock contention, denylist, elevation guard & password redaction', async () => {
    const lockDir = makeTmpDir('verdor-lock-');
    const sharedLock = path.join(lockDir, 'session.lock');
    const holder = new FakeHelperClient();
    const contender = new FakeHelperClient();
    const windows = ((await holder.call('list_windows')).result as { windows: Array<Record<string, unknown>> }).windows;
    const fpA = String(windows[0]!.fingerprint);
    const titles = windows.map((w) => String(w.app_name).toLowerCase());
    for (const denied of ['safari', 'google chrome', 'arc', 'firefox', 'terminal', 'iterm2', 'verdor', '1password']) {
      expect(titles).not.toContain(denied);
    }

    expect((await holder.call('bind_window', { fingerprint: fpA, lease_id: 'l1', local_lock_path: sharedLock })).ok).toBe(true);
    const busy = await contender.call('bind_window', { fingerprint: fpA, lease_id: 'l2', local_lock_path: sharedLock });
    expect(busy.ok).toBe(false);
    expect((busy.error as { code: string }).code).toBe('lock_busy');

    expect(((await contender.call('bind_window', { fingerprint: 'denied:com.google.Chrome', lease_id: 'ld' })).error as { code: string }).code).toBe('denied_target');
    expect(((await contender.call('bind_window', { fingerprint: 'fake:49999:1734330099000:w_elevated_admin', lease_id: 'le' })).error as { code: string }).code).toBe('elevated_target');

    const obs = (await holder.call('observe', { lease_id: 'l1', include_image: false, max_image_bytes: 1048576 })).result as { snapshot_id: string; nodes: Array<Record<string, unknown>> };
    const pwNode = obs.nodes.find((n) => n.role === 'password_field')!;
    expect(pwNode.value).toBeUndefined();
    expect(pwNode.actions).toEqual([]);
    const pwAct = (await holder.call('act', { lease_id: 'l1', request_id: 'rpw', snapshot_id: obs.snapshot_id, ref: pwNode.ref, action: 'set_value', value: 'x' })).result as Record<string, unknown>;
    expect(pwAct).toMatchObject({ delivery: 'not_dispatched', error_code: 'password_field_forbidden' });

    await holder.call('shutdown', { reason: 'done' });
    await contender.call('shutdown', { reason: 'done' });
    expect(holder.stderrChunks.join('')).not.toContain('super-secret-fixture-password');
  });

  it.each([
    ['duplicate_window_swap', 'target_lost', 'not_dispatched', 0],
    ['control_rebuilt', 'control_rebuilt', 'not_dispatched', 0],
    ['value_changed_before_dispatch', 'value_changed_before_dispatch', 'not_dispatched', 0],
    ['post_dispatch_unknown', 'post_dispatch_unknown', 'unknown', 1],
  ] as const)('security vector %s -> %s (%s)', async (vecId, expectedErr, expectedDelivery, expectedCount) => {
    const vec = vectors.security_and_failure_vectors.find((v) => v.id === vecId)!;
    const tmp = makeTmpDir(`vec-${vecId}-`);
    const stateFile = path.join(tmp, 'state.json');
    const c = new FakeHelperClient({ VERDOR_FAKE_HELPER_STATE_FILE: stateFile, VERDOR_FAKE_HELPER_SCENARIO: JSON.stringify(vec.scenario) });
    const fpA = String(((await c.call('list_windows')).result as { windows: Array<{ fingerprint: string }> }).windows[0]!.fingerprint);
    await c.call('bind_window', { fingerprint: fpA, lease_id: 'lv', local_lock_path: path.join(tmp, 'l.lock') });
    const o = (await c.call('observe', { lease_id: 'lv', include_image: false, max_image_bytes: 1048576 })).result as { snapshot_id: string; nodes: Array<Record<string, unknown>> };
    const desc = o.nodes.find((n) => n.label === '说明')!;
    const actRes = (await c.call('act', { lease_id: 'lv', request_id: `r-${vecId}`, snapshot_id: o.snapshot_id, ref: desc.ref, action: 'set_value', value: 'new', expected_value: '待审核草稿' })).result as Record<string, unknown>;
    expect(actRes.error_code).toBe(expectedErr);
    expect(actRes.delivery).toBe(expectedDelivery);
    await c.call('shutdown', { reason: 'done' });
    const st = JSON.parse(fs.readFileSync(stateFile, 'utf8')) as { counts: Record<string, number> };
    expect(st.counts['w_ticket_a:说明:set_value'] ?? 0).toBe(expectedCount);
  });

  it('handles pre_dispatch_cancel, stdin_eof_exit, screen_locked_revoked & degraded X11 capabilities', async () => {
    const tmp = makeTmpDir('vec-cancel-');
    const lockPath = path.join(tmp, 'c.lock');
    const c = new FakeHelperClient({ VERDOR_FAKE_HELPER_SCENARIO: JSON.stringify({ delay_dispatch_ms: 150 }) });
    const fpA = String(((await c.call('list_windows')).result as { windows: Array<{ fingerprint: string }> }).windows[0]!.fingerprint);
    await c.call('bind_window', { fingerprint: fpA, lease_id: 'lc', local_lock_path: lockPath });
    const co = (await c.call('observe', { lease_id: 'lc', include_image: false, max_image_bytes: 1048576 })).result as { snapshot_id: string; nodes: Array<Record<string, unknown>> };
    const cBtn = co.nodes.find((n) => n.label === '发送')!;
    const actPromise = c.call('act', { lease_id: 'lc', request_id: 'req-cancel', snapshot_id: co.snapshot_id, ref: cBtn.ref, action: 'press' });
    const cancelRes = (await c.call('cancel', { request_id: 'req-cancel', lease_id: 'lc', reason: 'stop' })).result as Record<string, unknown>;
    expect(cancelRes).toMatchObject({ cancelled: true, delivery: 'not_dispatched' });
    expect((await actPromise).result).toMatchObject({ ok: false, delivery: 'not_dispatched', error_code: 'cancelled' });
    c.closeStdin();
    expect(await c.exitPromise).toBe(0);
    expect(fs.existsSync(lockPath)).toBe(false);

    const lockClient = new FakeHelperClient({ VERDOR_FAKE_HELPER_SCENARIO: JSON.stringify({ simulate_screen_lock: true }) });
    expect((await lockClient.call('bind_window', { fingerprint: fpA, lease_id: 'll' })).error).toMatchObject({ code: 'screen_locked' });
    await lockClient.call('shutdown', { reason: 'done' });

    const x11Client = new FakeHelperClient({ VERDOR_FAKE_HELPER_SCENARIO: JSON.stringify({ x11_no_compositor: true, missing_stop_entry: true }) });
    const x11Hs = (await x11Client.call('handshake')).result as { capabilities: Record<string, unknown> };
    expect(x11Hs.capabilities).toMatchObject({ overlay_positioning: false, independent_stop_ready: false, semantic_write: false });
    await x11Client.call('shutdown', { reason: 'done' });
  });
});

describe('Computer Use Helper Build, ABI Checks & Independent Packaging', () => {
  it('validates Mach-O/PE/ELF headers, Debian 12 GLIBC ceiling, manifest tampering & afterPack signing order', async () => {
    const mod = (await import(BUILD_HELPER_URL)) as {
      verifyBinaryArchitecture: (buf: Buffer | string, p: string, a: string) => { format: string; arch: string };
      assertLinuxLddAndGlibc: (ldd: string, objdump: string) => { major: number; minor: number };
      writeComputerHelperManifest: (dir: string, entry: Record<string, unknown>) => { manifestPath: string };
      verifyPackagedHelperAgainstManifest: (opts: {
        helperPath: string;
        manifestPath: string;
        platform: string;
        arch: string;
      }) => { sha256: string; size: number };
    };

    expect(mod.verifyBinaryArchitecture(makeFakeBinary('macho', 'arm64'), 'mac', 'arm64').arch).toBe('arm64');
    expect(mod.verifyBinaryArchitecture(makeFakeBinary('pe', 'x64'), 'win', 'x64').format).toBe('pe');
    expect(mod.verifyBinaryArchitecture(makeFakeBinary('elf', 'arm64'), 'linux', 'arm64').format).toBe('elf');
    expect(() => mod.verifyBinaryArchitecture(makeFakeBinary('macho', 'x64'), 'mac', 'arm64')).toThrow(/mismatch/);
    expect(() => mod.assertLinuxLddAndGlibc('libatspi.so.0 => /lib/libatspi.so.0', 'GLIBC_2.38')).toThrow(/GLIBC_2\.38/);
    expect(() => mod.assertLinuxLddAndGlibc('libxdo.so.3 => /lib/libxdo.so.3', 'GLIBC_2.36')).toThrow(/libxdo/);
    expect(mod.assertLinuxLddAndGlibc('libatspi.so.0 => /lib/libatspi.so.0', 'GLIBC_2.34')).toEqual({ major: 2, minor: 34 });

    const pkgTmp = makeTmpDir('verdor-afterpack-');
    const appPath = path.join(pkgTmp, 'Verdor.app');
    const helpersDir = path.join(appPath, 'Contents', 'Helpers');
    const resHelperDir = path.join(appPath, 'Contents', 'Resources', 'computer-helper');
    const packagedManifestPath = path.join(resHelperDir, 'computer-helper-manifest.json');
    fs.mkdirSync(helpersDir, { recursive: true });
    fs.mkdirSync(resHelperDir, { recursive: true });

    const helperBinPath = path.join(helpersDir, 'verdor-computer-helper');
    const binBytes = makeFakeBinary('macho', 'arm64');
    fs.writeFileSync(helperBinPath, binBytes);
    mod.writeComputerHelperManifest(resHelperDir, {
      platform: 'mac',
      arch: 'arm64',
      targetKey: 'mac-arm64',
      relativePath: 'mac-arm64/verdor-computer-helper',
      binaryName: 'verdor-computer-helper',
      format: 'macho',
      sha256: crypto.createHash('sha256').update(binBytes).digest('hex'),
      size: binBytes.length,
    });

    const afterPackMod = require(AFTER_PACK_PATH) as {
      default: (ctx: Record<string, unknown>, opts?: Record<string, unknown>) => Promise<void>;
    };

    const prevCscLink = process.env.CSC_LINK;
    try {
      type ManifestSnapshot = { targets: Record<string, { sha256: string; size: number }> };
      // 1. Ad-hoc 签名：验证 codesign 改写二进制字节后，清单已在外包封口前同步为签后 SHA-256。
      delete process.env.CSC_LINK;
      const adhocCalls: string[][] = [];
      let manifestAtOuterSeal = null as ManifestSnapshot | null;
      await afterPackMod.default(
        { electronPlatformName: 'darwin', arch: 3, appOutDir: pkgTmp, packager: { appInfo: { productFilename: 'Verdor' } } },
        {
          execFileSync: (_cmd: string, args: string[]) => {
            adhocCalls.push(args);
            const target = args.at(-1);
            if (target === helperBinPath) {
              fs.appendFileSync(helperBinPath, Buffer.from('ADHOC_SIG'));
            } else if (target === appPath && !args.includes('--deep')) {
              manifestAtOuterSeal = JSON.parse(fs.readFileSync(packagedManifestPath, 'utf8'));
            }
          },
        },
      );

      expect(adhocCalls).toHaveLength(3);
      expect(adhocCalls[0]).toContain('--deep');
      expect(adhocCalls[0]!.at(-1)).toBe(appPath);
      expect(adhocCalls[1]!.at(-1)).toBe(helperBinPath);
      expect(adhocCalls[2]).not.toContain('--deep');
      expect(adhocCalls[2]!.at(-1)).toBe(appPath);

      const postAdhocBytes = fs.readFileSync(helperBinPath);
      const postAdhocSha = crypto.createHash('sha256').update(postAdhocBytes).digest('hex');
      expect(manifestAtOuterSeal?.targets?.['mac-arm64']?.sha256).toBe(postAdhocSha);
      expect(manifestAtOuterSeal?.targets?.['mac-arm64']?.size).toBe(postAdhocBytes.length);
      expect(
        mod.verifyPackagedHelperAgainstManifest({
          helperPath: helperBinPath,
          manifestPath: packagedManifestPath,
          platform: 'mac',
          arch: 'arm64',
        }).sha256,
      ).toBe(postAdhocSha);

      // 2. Developer ID 商业签名：先签 helper + hardened runtime，同步清单，再封口外层 .app（无 --deep）。
      fs.writeFileSync(helperBinPath, binBytes);
      mod.writeComputerHelperManifest(resHelperDir, {
        platform: 'mac',
        arch: 'arm64',
        targetKey: 'mac-arm64',
        relativePath: 'mac-arm64/verdor-computer-helper',
        binaryName: 'verdor-computer-helper',
        format: 'macho',
        sha256: crypto.createHash('sha256').update(binBytes).digest('hex'),
        size: binBytes.length,
      });
      process.env.CSC_LINK = 'mock-csc-link';
      const commercialCalls: string[][] = [];
      let manifestAtCommercialSeal = null as ManifestSnapshot | null;
      await afterPackMod.default(
        { electronPlatformName: 'darwin', arch: 3, appOutDir: pkgTmp, packager: { appInfo: { productFilename: 'Verdor' } } },
        {
          signingContext: { identity: 'Developer ID Application: Verdor Test' },
          execFileSync: (_cmd: string, args: string[]) => {
            commercialCalls.push(args);
            const target = args.at(-1);
            if (target === helperBinPath) {
              fs.appendFileSync(helperBinPath, Buffer.from('DEVID_SIG'));
            } else if (target === appPath) {
              manifestAtCommercialSeal = JSON.parse(fs.readFileSync(packagedManifestPath, 'utf8'));
            }
          },
        },
      );

      expect(commercialCalls).toHaveLength(2);
      expect(commercialCalls[0]).toContain('--options');
      expect(commercialCalls[0]).toContain('runtime');
      expect(commercialCalls[0]).toContain('--timestamp');
      expect(commercialCalls[0]!.at(-1)).toBe(helperBinPath);
      expect(commercialCalls[1]).not.toContain('--deep');
      expect(commercialCalls[1]!.at(-1)).toBe(appPath);

      const postDevBytes = fs.readFileSync(helperBinPath);
      const postDevSha = crypto.createHash('sha256').update(postDevBytes).digest('hex');
      expect(manifestAtCommercialSeal?.targets?.['mac-arm64']?.sha256).toBe(postDevSha);
      expect(manifestAtCommercialSeal?.targets?.['mac-arm64']?.size).toBe(postDevBytes.length);

      // 3. 签前篡改必须继续被拦截。
      delete process.env.CSC_LINK;
      fs.writeFileSync(helperBinPath, Buffer.concat([binBytes.subarray(0, 127), Buffer.from([0xff])]));
      await expect(
        afterPackMod.default(
          { electronPlatformName: 'darwin', arch: 3, appOutDir: pkgTmp, packager: { appInfo: { productFilename: 'Verdor' } } },
          { execFileSync: () => {} },
        ),
      ).rejects.toThrow(/SHA-256 mismatch/);
    } finally {
      if (prevCscLink === undefined) delete process.env.CSC_LINK;
      else process.env.CSC_LINK = prevCscLink;
    }

    const ebYml = fs.readFileSync(path.resolve(ROOT, 'electron-builder.yml'), 'utf8');
    expect(ebYml).toContain('verdor.gz');
    expect(ebYml).toContain('computer-helper-manifest.json');
    expect(ebYml).toContain('to: Helpers');
    expect(ebYml).toContain('signIgnore:');
    expect(ebYml).toContain('Contents/Helpers/verdor-computer-helper$');
    const relYml = fs.readFileSync(path.resolve(ROOT, '.github/workflows/release.yml'), 'utf8');
    expect(relYml).toContain('prepare-daemon-sidecar.mjs');
    expect(relYml).toContain('build-computer-helper.mjs');
    expect(relYml).toContain('debian:12');
  });

  it.runIf(process.platform === 'darwin' && fs.existsSync(MAC_HELPER_BIN) && fs.existsSync(MAC_HELPER_MANIFEST))(
    'performs real macOS codesign on packaged .app bundle, syncs manifest SHA-256, and passes packaged launch',
    async () => {
      const realTmp = makeTmpDir('verdor-real-app-');
      const appPath = path.join(realTmp, 'Verdor.app');
      const contentsDir = path.join(appPath, 'Contents');
      const macOsDir = path.join(contentsDir, 'MacOS');
      const helpersDir = path.join(contentsDir, 'Helpers');
      const resHelperDir = path.join(contentsDir, 'Resources', 'computer-helper');

      fs.mkdirSync(macOsDir, { recursive: true });
      fs.mkdirSync(helpersDir, { recursive: true });
      fs.mkdirSync(resHelperDir, { recursive: true });

      fs.writeFileSync(
        path.join(contentsDir, 'Info.plist'),
        [
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
          '<plist version="1.0"><dict>',
          '<key>CFBundleExecutable</key><string>Verdor</string>',
          '<key>CFBundleIdentifier</key><string>dev.verdor.desktop.test</string>',
          '<key>CFBundleName</key><string>Verdor</string>',
          '<key>CFBundlePackageType</key><string>APPL</string>',
          '<key>CFBundleShortVersionString</key><string>1.0.0</string>',
          '<key>CFBundleVersion</key><string>1.0.0</string>',
          '</dict></plist>',
        ].join('\n'),
        'utf8',
      );

      const mainExecPath = path.join(macOsDir, 'Verdor');
      const packagedHelperPath = path.join(helpersDir, 'verdor-computer-helper');
      const packagedManifestPath = path.join(resHelperDir, 'computer-helper-manifest.json');
      fs.copyFileSync(MAC_HELPER_BIN, mainExecPath);
      fs.chmodSync(mainExecPath, 0o755);
      fs.copyFileSync(MAC_HELPER_BIN, packagedHelperPath);
      fs.chmodSync(packagedHelperPath, 0o755);
      fs.copyFileSync(MAC_HELPER_MANIFEST, packagedManifestPath);

      const afterPackMod = require(AFTER_PACK_PATH) as {
        default: (ctx: Record<string, unknown>, opts?: Record<string, unknown>) => Promise<void>;
      };

      const prevCscLink = process.env.CSC_LINK;
      const client = new ComputerHelperClient({
        isPackaged: true,
        resourcesPath: path.join(contentsDir, 'Resources'),
        platform: 'darwin',
        arch: process.arch,
      });

      try {
        delete process.env.CSC_LINK;
        await afterPackMod.default({
          electronPlatformName: 'darwin',
          arch: process.arch,
          appOutDir: realTmp,
          packager: { appInfo: { productFilename: 'Verdor' } },
        });

        execFileSync('codesign', ['--verify', '--strict', packagedHelperPath], { stdio: 'pipe' });
        execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'pipe' });

        const actualSha = crypto.createHash('sha256').update(fs.readFileSync(packagedHelperPath)).digest('hex');
        const resolved = resolveHelperExecutable({
          isPackaged: true,
          resourcesPath: path.join(contentsDir, 'Resources'),
          platform: 'darwin',
          arch: process.arch,
        });
        expect(resolved.binaryPath).toBe(packagedHelperPath);
        expect(resolved.verifiedSha256).toBe(actualSha);

        const hs = await client.handshake();
        expect(hs.protocolVersion).toBe(1);
        expect(hs.platform).toBe('darwin');
        expect(hs.helperVersion).toBe('0.1.0');
        await client.shutdown('packaged_test_done');
      } finally {
        await client.shutdown('cleanup').catch(() => {});
        if (prevCscLink === undefined) delete process.env.CSC_LINK;
        else process.env.CSC_LINK = prevCscLink;
      }
    },
  );
});
