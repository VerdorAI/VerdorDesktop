import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import {
  buildDirectMetadataCanonicalPayload,
  DirectMetadataReplayGuard,
  DirectPairUriError,
  filterSafeDirectEndpoints,
  parseDirectPairUri,
  verifyDirectMetadataSignature,
} from '../../../src/main/routing/endpoint-verify';
import { DesktopStore } from '../../../src/main/storage/desktop-store';
import {
  DirectCredentialsSecurityError,
  DirectCredentialsStore,
  type StoredDirectCredential,
} from '../../../src/main/storage/direct-credentials';
import type { SafeStorageAdapter } from '../../../src/main/storage/hub-session';
import type { DirectEndpointHintDto } from '../../../src/shared/types/connection';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'verdor-routing-sec-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createFakeSafeStorage(available = true): SafeStorageAdapter {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plain) => {
      const buf = Buffer.from(plain, 'utf8');
      return Buffer.concat([Buffer.from('ENC:'), Buffer.from(buf).reverse()]);
    },
    decryptString: (enc) => {
      if (!enc.subarray(0, 4).equals(Buffer.from('ENC:'))) {
        throw new Error('corrupted ciphertext');
      }
      return Buffer.from(enc.subarray(4)).reverse().toString('utf8');
    },
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Stage 2A routing security: P-256 verify, SSRF filter, pair URI & safeStorage credentials', () => {
  it('verifies ECDSA P-256 direct_meta_sig matching Daemon canonical format and rejects tampering/stale/replay', () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
    });
    const spkiDer = publicKey.export({ format: 'der', type: 'spki' });
    const certSha256 = 'a'.repeat(64);
    const daemonId = 'daemon-p256-test';
    const tsMs = 1_750_000_000_000;
    const endpoints: DirectEndpointHintDto[] = [
      { kind: 'tailscale', addr: '100.88.1.2:54321' },
      { kind: 'lan', addr: '192.168.1.42:54321' },
    ];

    const canonical = buildDirectMetadataCanonicalPayload({
      daemonId,
      tsMs,
      certSha256: certSha256.toUpperCase(),
      endpoints,
    });
    expect(canonical).toBe(
      `verdor-direct-meta-v1\n${daemonId}\n${tsMs}\n${certSha256}\nlan|192.168.1.42:54321\ntailscale|100.88.1.2:54321`,
    );

    const sig = crypto.sign('sha256', Buffer.from(canonical, 'utf8'), privateKey);
    const guard = new DirectMetadataReplayGuard();

    const valid = verifyDirectMetadataSignature({
      daemonId,
      tsMs,
      certSha256,
      endpoints: [...endpoints].reverse(), // 乱序输入应经规范排序验签通过
      signature: sig.toString('base64'),
      spkiDer: spkiDer.toString('base64'),
      nowMs: tsMs + 10_000,
      lastAcceptedTsMs: guard.getLastAcceptedTsMs(daemonId),
    });
    expect(valid.ok).toBe(true);
    guard.recordAcceptedTsMs(daemonId, tsMs);

    // 1. 篡改任意端点必须验签失败
    const tampered = verifyDirectMetadataSignature({
      daemonId,
      tsMs,
      certSha256,
      endpoints: [{ kind: 'lan', addr: '192.168.1.99:54321' }],
      signature: sig,
      spkiDer,
      nowMs: tsMs + 10_000,
    });
    expect(tampered.ok).toBe(false);
    if (!tampered.ok) expect(tampered.reason).toBe('invalid_signature');

    // 2. 超出时钟偏差（>10min）必须拒绝
    const stale = verifyDirectMetadataSignature({
      daemonId,
      tsMs,
      certSha256,
      endpoints,
      signature: sig,
      spkiDer,
      nowMs: tsMs + 15 * 60_000,
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.reason).toBe('stale_timestamp');

    // 3. 回退旧时间戳必须被单调防重放拦截
    const replayTs = tsMs - 5_000;
    const replayCanonical = buildDirectMetadataCanonicalPayload({
      daemonId,
      tsMs: replayTs,
      certSha256,
      endpoints,
    });
    const replaySig = crypto.sign('sha256', Buffer.from(replayCanonical, 'utf8'), privateKey);
    const replayed = verifyDirectMetadataSignature({
      daemonId,
      tsMs: replayTs,
      certSha256,
      endpoints,
      signature: replaySig,
      spkiDer,
      nowMs: tsMs,
      lastAcceptedTsMs: guard.getLastAcceptedTsMs(daemonId),
    });
    expect(replayed.ok).toBe(false);
    if (!replayed.ok) expect(replayed.reason).toBe('replay_timestamp');

    // 4. 非 P-256 公钥（如 P-384）必须拒绝
    const wrongCurve = crypto.generateKeyPairSync('ec', { namedCurve: 'secp384r1' });
    const wrongCurveRes = verifyDirectMetadataSignature({
      daemonId,
      tsMs,
      certSha256,
      endpoints,
      signature: sig,
      spkiDer: wrongCurve.publicKey.export({ format: 'der', type: 'spki' }),
      nowMs: tsMs,
    });
    expect(wrongCurveRes.ok).toBe(false);
    if (!wrongCurveRes.ok) expect(wrongCurveRes.reason).toBe('invalid_public_key');
  });

  it('filterSafeDirectEndpoints blocks loopback, metadata, link-local, multicast, broadcast, low ports, and caps at 8', () => {
    const candidates: DirectEndpointHintDto[] = [
      // 必须拒绝的 SSRF / 危险地址
      { kind: 'lan', addr: '127.0.0.1:7443' },
      { kind: 'lan', addr: '127.5.6.7:7443' },
      { kind: 'lan', addr: '[::1]:7443' },
      { kind: 'lan', addr: 'localhost:7443' },
      { kind: 'lan', addr: '169.254.169.254:8080' },
      { kind: 'lan', addr: '[fe80::1]:7443' },
      { kind: 'lan', addr: '[::ffff:127.0.0.1]:7443' },
      { kind: 'lan', addr: '[::ffff:169.254.169.254]:7443' },
      { kind: 'lan', addr: '224.0.0.251:5353' },
      { kind: 'lan', addr: '[ff02::1]:7443' },
      { kind: 'lan', addr: '255.255.255.255:7443' },
      { kind: 'lan', addr: '0.0.0.0:7443' },
      { kind: 'lan', addr: '[::]:7443' },
      { kind: 'lan', addr: '192.168.1.10:443' }, // 端口 < 1024
      { kind: 'lan', addr: '192.168.1.10:70000' }, // 端口 > 65535
      { kind: 'lan', addr: '0177.0.0.1:7443' }, // 八进制绕过
      // 合法端点（含重复与超 8 条测试）
      { kind: 'lan', addr: '192.168.1.10:54321' },
      { kind: 'lan', addr: '192.168.1.10:54321' }, // 去重
      { kind: 'tailscale', addr: '100.64.1.2:54321' },
      { kind: 'tailscale', addr: '[fd7a:115c:a1e0::1]:54321' },
      { kind: 'lan', addr: '10.0.0.2:54321' },
      { kind: 'lan', addr: '10.0.0.3:54321' },
      { kind: 'lan', addr: '10.0.0.4:54321' },
      { kind: 'lan', addr: '10.0.0.5:54321' },
      { kind: 'lan', addr: '10.0.0.6:54321' },
      { kind: 'lan', addr: '10.0.0.7:54321' }, // 第 9 条合法，应被截断
    ];

    const filtered = filterSafeDirectEndpoints(candidates);
    expect(filtered).toHaveLength(8);
    expect(filtered.map((e) => e.addr)).toEqual([
      '192.168.1.10:54321',
      '100.64.1.2:54321',
      '[fd7a:115c:a1e0::1]:54321',
      '10.0.0.2:54321',
      '10.0.0.3:54321',
      '10.0.0.4:54321',
      '10.0.0.5:54321',
      '10.0.0.6:54321',
    ]);
  });

  it('parseDirectPairUri parses multi-addr + #vpair_ and rejects vdir_/vhub_ or unsafe endpoints', () => {
    const fp = 'b'.repeat(64);
    const pairCode = 'vpair_AbCdEfGhIjKlMnOpQrStUvWxYz012345';
    const uri =
      `verdor://direct/pair?id=daemon-studio&fp=${fp.toUpperCase()}` +
      `&addr=127.0.0.1:54321&addr=192.168.10.5:54321&addr=100.77.1.8:54321&label=Mac+Studio#${pairCode}`;

    const parsed = parseDirectPairUri(uri);
    expect(parsed.daemonId).toBe('daemon-studio');
    expect(parsed.certSha256).toBe(fp);
    expect(parsed.pairCode).toBe(pairCode);
    expect(parsed.label).toBe('Mac Studio');
    expect(parsed.addrs).toEqual(['192.168.10.5:54321', '100.77.1.8:54321']);
    expect(parsed.endpoints.map((e) => e.kind)).toEqual(['lan', 'tailscale']);

    // 兼容 ?code=vpair_... 回退
    const fallbackUri = `verdor://direct/pair?id=d1&fp=${fp}&addr=10.0.0.9:54321&code=${pairCode}`;
    expect(parseDirectPairUri(fallbackUri).pairCode).toBe(pairCode);

    // 坚决拒绝长期 vdir_ 与 vhub_ 令牌
    expect(() =>
      parseDirectPairUri(
        `verdor://direct/pair?id=d1&fp=${fp}&addr=10.0.0.9:54321#vdir_longterm_secret_token_123456`,
      ),
    ).toThrow(DirectPairUriError);
    expect(() =>
      parseDirectPairUri(
        `verdor://direct/pair?id=d1&fp=${fp}&addr=10.0.0.9:54321#vhub_longterm_secret_token_123456`,
      ),
    ).toThrow(DirectPairUriError);

    // 仅含危险地址时拒绝
    expect(() =>
      parseDirectPairUri(`verdor://direct/pair?id=d1&fp=${fp}&addr=169.254.169.254:8080#${pairCode}`),
    ).toThrow(/NO_SAFE_ENDPOINTS/);
  });

  it('DirectCredentialsStore encrypts via safeStorage, rejects symlinks, and falls back to memory without plaintext disk writes', () => {
    const dir = makeTempDir();
    const paths = resolveVerdorPaths({ verdorRootDir: path.join(dir, '.verdor') });
    const cred: StoredDirectCredential = {
      daemonId: 'daemon-1',
      credentialId: 'cred-1',
      bearerToken: 'vdir_secret_token_abcdef1234567890',
      tokenPrefix: 'vdir_secret',
      certSha256: 'c'.repeat(64),
      certSpkiDerB64: Buffer.from('spki-der-mock').toString('base64'),
      cachedEndpoints: [{ kind: 'lan', addr: '192.168.1.50:54321' }],
      expiresUnixMs: Date.now() + 86_400_000,
      updatedUnixMs: Date.now(),
    };

    // 1. safeStorage 可用：加密落盘，磁盘绝不包含明文 vdir_ 令牌
    const fakeSafe = createFakeSafeStorage(true);
    const encryptedStore = new DirectCredentialsStore(paths.desktopDirectCredentialsFile, fakeSafe);
    const saveRes = encryptedStore.set('daemon-1', cred);
    expect(saveRes.persisted).toBe(true);
    expect(encryptedStore.isPersistedInSecureStorage()).toBe(true);
    expect(fs.existsSync(paths.desktopDirectCredentialsFile)).toBe(true);
    const diskContent = fs.readFileSync(paths.desktopDirectCredentialsFile, 'utf8');
    expect(diskContent).not.toContain('vdir_secret_token_abcdef1234567890');
    expect(diskContent).toContain('electron-safeStorage');

    const reloadedStore = new DirectCredentialsStore(paths.desktopDirectCredentialsFile, fakeSafe);
    expect(reloadedStore.get('daemon-1')?.bearerToken).toBe(cred.bearerToken);
    expect(reloadedStore.listDaemonIds()).toEqual(['daemon-1']);
    expect(reloadedStore.delete('daemon-1')).toBe(true);
    expect(reloadedStore.get('daemon-1')).toBeNull();

    // 2. safeStorage 不可用：纯内存降级，绝不写磁盘
    const memPath = path.join(dir, 'mem-only', 'direct_credentials.enc.json');
    const memStore = new DirectCredentialsStore(memPath, createFakeSafeStorage(false));
    const memSave = memStore.set('daemon-1', cred);
    expect(memSave.persisted).toBe(false);
    expect(memStore.isPersistedInSecureStorage()).toBe(false);
    expect(fs.existsSync(memPath)).toBe(false);
    expect(memStore.get('daemon-1')?.bearerToken).toBe(cred.bearerToken);
    memStore.clear();
    expect(memStore.listDaemonIds()).toEqual([]);

    // 3. 拒绝符号链接文件
    if (process.platform !== 'win32') {
      const realTarget = path.join(dir, 'decoy.json');
      const symlinkPath = path.join(dir, 'link.enc.json');
      fs.writeFileSync(realTarget, '{}');
      fs.symlinkSync(realTarget, symlinkPath);
      const symStore = new DirectCredentialsStore(symlinkPath, fakeSafe);
      expect(() => symStore.get('daemon-1')).toThrow(DirectCredentialsSecurityError);
    }
  });

  it('DesktopStore sanitizes devices.json whitelist, preferences routing/viewScope, and profile lastKnownDaemonId', () => {
    const dir = makeTempDir();
    const paths = resolveVerdorPaths({ verdorRootDir: path.join(dir, '.verdor') });
    const store = new DesktopStore(paths);

    const savedMeta = store.updateDeviceMeta('daemon-remote-1', {
      alias: '  Build Server  ',
      colorToken: 'lapis',
      autoConnect: true,
      routePolicy: 'lan_tailscale_relay',
      lastKnownHostname: 'build-box',
      lastSeenUnixMs: 1_750_000_123_456,
      ...({ bearerToken: 'vdir_leak', apiKey: 'sk-leak' } as Record<string, unknown>),
    });
    expect(savedMeta.alias).toBe('Build Server');
    expect(savedMeta.colorToken).toBe('lapis');
    expect(savedMeta.allowBrowserCookieSync).toBe(false);
    const rawDevices = fs.readFileSync(paths.desktopDevicesFile, 'utf8');
    expect(rawDevices).not.toContain('vdir_leak');
    expect(rawDevices).not.toContain('sk-leak');

    const prefs = store.updatePreferences({
      routing: { lanFirst: true, remoteOrder: 'relay_first', autoPromote: false },
      viewScope: 'all',
      lastNewSessionDeviceId: 'daemon-remote-1',
    });
    expect(prefs.routing).toEqual({
      lanFirst: true,
      remoteOrder: 'relay_first',
      autoPromote: false,
    });
    expect(prefs.viewScope).toBe('all');
    expect(prefs.lastNewSessionDeviceId).toBe('daemon-remote-1');

    const profiles = store.saveProfile({
      id: 'prof-1',
      name: 'Lab Box',
      transport: 'direct_tcp',
      address: '192.168.1.9:54321',
      certSha256: 'd'.repeat(64),
      lastKnownDaemonId: 'daemon-lab',
    });
    expect(profiles[0]?.lastKnownDaemonId).toBe('daemon-lab');
    expect(store.listProfiles()[0]?.lastKnownDaemonId).toBe('daemon-lab');
  });
});
