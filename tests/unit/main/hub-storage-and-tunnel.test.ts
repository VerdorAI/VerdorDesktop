import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes } from '@noble/hashes/utils.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bytesToBase64,
  decodeYamuxHeader,
  encodeYamuxHeader,
  formatPubKeyFingerprint,
  NOISE_PROTOCOL_NAME,
  NOISE_RELAY_PROLOGUE,
  PubKeyMismatchError,
  verifyTofuPubKey,
  YAMUX_HEADER_SIZE,
  YamuxFlag,
  YamuxFrameType,
  type BinaryTransport,
} from '../../../src/shared/relay';
import { HubRpcError, HubRpcService } from '../../../src/main/rpc/services/hub.service';
import {
  HubSessionSecurityError,
  HubSessionStore,
  type SafeStorageAdapter,
} from '../../../src/main/storage/hub-session';
import {
  KnownDaemonsCorruptedError,
  KnownDaemonsSecurityError,
  KnownDaemonsStore,
} from '../../../src/main/storage/known-daemons';
import {
  cleanupStaleRelaySockets,
  dialHubE2eeTransport,
} from '../../../src/main/transport/hub-e2ee';

// ==============================
// 私有测试辅助：临时目录、模拟安全存储与内存 Noise NK Responder
// ==============================

const tempDirs: string[] = [];

function makeTempDir(prefix = 'verdor-hub-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeShortSocketDir(): string {
  const dir = fs.mkdtempSync(path.join('/tmp', 'vhub-t-'));
  if (process.platform !== 'win32') {
    fs.chmodSync(dir, 0o700);
  }
  tempDirs.push(dir);
  return dir;
}

function makeMockSafeStorage(available = true): SafeStorageAdapter {
  const key = crypto.createHash('sha256').update('test-safe-storage-key').digest();
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plainText: string) => {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const enc = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();
      return Buffer.concat([iv, tag, enc]);
    },
    decryptString: (encrypted: Buffer) => {
      const iv = encrypted.subarray(0, 12);
      const tag = encrypted.subarray(12, 28);
      const body = encrypted.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
    },
  };
}

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createMemoryBinaryTransportPair(): [BinaryTransport, BinaryTransport] {
  const createChannel = () => {
    const queue: Uint8Array[] = [];
    const waiters: Array<(frame: Uint8Array | null) => void> = [];
    let closed = false;
    return {
      push(frame: Uint8Array) {
        if (closed) return;
        const copy = new Uint8Array(frame);
        const w = waiters.shift();
        if (w) w(copy);
        else queue.push(copy);
      },
      recv(): Promise<Uint8Array | null> {
        if (queue.length > 0) return Promise.resolve(queue.shift()!);
        if (closed) return Promise.resolve(null);
        return new Promise((resolve) => waiters.push(resolve));
      },
      close() {
        if (closed) return;
        closed = true;
        for (const w of waiters.splice(0, waiters.length)) {
          w(null);
        }
      },
    };
  };

  const aToB = createChannel();
  const bToA = createChannel();

  const closeBoth = () => {
    aToB.close();
    bToA.close();
  };

  const client: BinaryTransport = {
    sendFrame: async (frame) => aToB.push(frame),
    recvFrame: () => bToA.recv(),
    close: () => closeBoth(),
  };
  const server: BinaryTransport = {
    sendFrame: async (frame) => bToA.push(frame),
    recvFrame: () => aToB.recv(),
    close: () => closeBoth(),
  };

  return [client, server];
}

function encodeNoiseNonce(nonce: number): Uint8Array {
  const buf = new Uint8Array(12);
  const view = new DataView(buf.buffer);
  view.setUint32(4, nonce >>> 0, true);
  view.setUint32(8, Math.floor(nonce / 0x100000000) >>> 0, true);
  return buf;
}

function noiseHkdf2(ck: Uint8Array, ikm: Uint8Array): [Uint8Array, Uint8Array] {
  const tmp = hmac(sha256, ck, ikm);
  const o1 = hmac(sha256, tmp, new Uint8Array([0x01]));
  const o2 = hmac(sha256, tmp, concatBytes(o1, new Uint8Array([0x02])));
  return [o1, o2];
}

/**
 * 极简内存 Noise_NK_25519_ChaChaPoly_SHA256 Responder（模拟 Go VerdorDaemon 服务端），
 * 用于端到端验证本地 0600 UDS -> Yamux -> Noise 双向加解密闭环。
 */
async function runMockNoiseResponder(
  transport: BinaryTransport,
  responderStaticPriv: Uint8Array,
  responderStaticPub: Uint8Array,
): Promise<{
  recvKey: Uint8Array;
  sendKey: Uint8Array;
  recvPlaintext: () => Promise<Uint8Array | null>;
  sendPlaintext: (data: Uint8Array) => Promise<void>;
}> {
  const enc = new TextEncoder();
  const protoBytes = enc.encode(NOISE_PROTOCOL_NAME);
  let h: Uint8Array = new Uint8Array(32);
  if (protoBytes.length <= 32) {
    h.set(protoBytes);
  } else {
    h = sha256(protoBytes);
  }
  let ck: Uint8Array = new Uint8Array(h);
  h = sha256(concatBytes(h, enc.encode(NOISE_RELAY_PROLOGUE)));
  h = sha256(concatBytes(h, responderStaticPub));

  // 读取 Msg 1: -> e, es
  const msg1 = await transport.recvFrame();
  if (!msg1 || msg1.length < 48) {
    throw new Error('Invalid Noise Msg 1');
  }
  const re = msg1.subarray(0, 32);
  const encPayload1 = msg1.subarray(32);
  h = sha256(concatBytes(h, re));
  const dhEs = x25519.getSharedSecret(responderStaticPriv, re);
  let k: Uint8Array;
  [ck, k] = noiseHkdf2(ck, dhEs);
  chacha20poly1305(k, encodeNoiseNonce(0), h).decrypt(encPayload1);
  h = sha256(concatBytes(h, encPayload1));

  // 发送 Msg 2: <- e, ee
  const eph = x25519.keygen();
  h = sha256(concatBytes(h, eph.publicKey));
  const dhEe = x25519.getSharedSecret(eph.secretKey, re);
  [ck, k] = noiseHkdf2(ck, dhEe);
  const encPayload2 = chacha20poly1305(k, encodeNoiseNonce(0), h).encrypt(new Uint8Array(0));
  h = sha256(concatBytes(h, encPayload2));
  await transport.sendFrame(concatBytes(eph.publicKey, encPayload2));

  // Split: cs1 = Initiator->Responder (server recv), cs2 = Responder->Initiator (server send)
  const [recvKey, sendKey] = noiseHkdf2(ck, new Uint8Array(0));
  let recvNonce = 0;
  let sendNonce = 0;

  return {
    recvKey,
    sendKey,
    recvPlaintext: async () => {
      const frame = await transport.recvFrame();
      if (frame === null) return null;
      const plain = chacha20poly1305(recvKey, encodeNoiseNonce(recvNonce), new Uint8Array(0)).decrypt(
        frame,
      );
      recvNonce += 1;
      return plain;
    },
    sendPlaintext: async (data: Uint8Array) => {
      const ct = chacha20poly1305(sendKey, encodeNoiseNonce(sendNonce), new Uint8Array(0)).encrypt(
        data,
      );
      sendNonce += 1;
      await transport.sendFrame(ct);
    },
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0, tempDirs.length)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // 忽略测试清理失败
    }
  }
});

// ==============================
// 1. known_daemons.json TOFU 信任库安全测试
// ==============================

describe('main/storage/known-daemons TOFU store', () => {
  it('enforces 0600 file / 0700 dir permissions and handles pin -> verify -> mismatch -> re-trust', async () => {
    const dir = makeTempDir();
    const storeDir = path.join(dir, 'desktop');
    const filePath = path.join(storeDir, 'known_daemons.json');
    const store = new KnownDaemonsStore(filePath);

    const keyA = x25519.keygen().publicKey;
    const keyB = x25519.keygen().publicKey;
    const hubUrl = 'HTTPS://Hub.Example.COM/';

    // 1. 首次静默钉扎
    const pinned = await verifyTofuPubKey(store, hubUrl, 'daemon-alpha', keyA, 1_000);
    expect(pinned.status).toBe('pinned');
    expect(pinned.firstTimePinned).toBe(true);
    expect(pinned.record.hubUrl).toBe('https://hub.example.com');
    expect(pinned.record.fingerprint).toBe(formatPubKeyFingerprint(keyA));

    if (process.platform !== 'win32') {
      const dirMode = fs.statSync(storeDir).mode & 0o777;
      const fileMode = fs.statSync(filePath).mode & 0o777;
      expect(dirMode).toBe(0o700);
      expect(fileMode).toBe(0o600);
    }

    // 2. 同公钥一致校验放行并刷新 lastVerifiedMs
    const verified = await verifyTofuPubKey(store, 'https://hub.example.com', 'daemon-alpha', keyA, 2_000);
    expect(verified.status).toBe('verified');
    expect(verified.firstTimePinned).toBe(false);
    expect(verified.record.firstSeenMs).toBe(1_000);
    expect(verified.record.lastVerifiedMs).toBe(2_000);

    // 3. 公钥被篡改：必须抛出 PubKeyMismatchError 且绝不覆写既有信任记录
    await expect(
      verifyTofuPubKey(store, hubUrl, 'daemon-alpha', keyB, 3_000),
    ).rejects.toBeInstanceOf(PubKeyMismatchError);

    const unchanged = store.get(hubUrl, 'daemon-alpha');
    expect(unchanged?.pubKeyB64).toBe(bytesToBase64(keyA));

    // 4. 用户二次核对后显式 trustPubKey 覆盖更新，随后校验放行
    store.trustPubKey(hubUrl, 'daemon-alpha', bytesToBase64(keyB), 4_000);
    const reVerified = await verifyTofuPubKey(store, hubUrl, 'daemon-alpha', keyB, 5_000);
    expect(reVerified.status).toBe('verified');
    expect(reVerified.record.fingerprint).toBe(formatPubKeyFingerprint(keyB));

    // 5. 遗忘删除
    expect(store.delete(hubUrl, 'daemon-alpha')).toBe(true);
    expect(store.get(hubUrl, 'daemon-alpha')).toBeNull();
  });

  it('rejects symlinked known_daemons.json file and symlinked parent directory', () => {
    if (process.platform === 'win32') {
      return;
    }

    const dir = makeTempDir();
    const realTarget = path.join(dir, 'real.json');
    fs.writeFileSync(realTarget, '{"schemaVersion":1,"records":{}}', 'utf8');

    const symlinkFile = path.join(dir, 'known_daemons.json');
    fs.symlinkSync(realTarget, symlinkFile);

    const store = new KnownDaemonsStore(symlinkFile);
    expect(() => store.get('https://hub.example.com', 'd-1')).toThrow(KnownDaemonsSecurityError);
    expect(() =>
      store.trustPubKey('https://hub.example.com', 'd-1', bytesToBase64(x25519.keygen().publicKey)),
    ).toThrow(KnownDaemonsSecurityError);

    // 父目录为符号链接同样必须拒绝
    const realParent = path.join(dir, 'real-dir');
    fs.mkdirSync(realParent);
    const symlinkParent = path.join(dir, 'link-dir');
    fs.symlinkSync(realParent, symlinkParent);
    const parentStore = new KnownDaemonsStore(path.join(symlinkParent, 'known_daemons.json'));
    expect(() => parentStore.get('https://hub.example.com', 'd-1')).toThrow(
      KnownDaemonsSecurityError,
    );
  });

  it('blocks connection when known_daemons.json has corrupted JSON, invalid root, or corrupted entry (P0.3)', async () => {
    const dir = makeTempDir();
    const filePath = path.join(dir, 'known_daemons.json');
    const store = new KnownDaemonsStore(filePath);
    const keyA = x25519.keygen().publicKey;
    const keyB = x25519.keygen().publicKey;

    // 1. 语法损坏 JSON 必须阻断
    fs.writeFileSync(filePath, '{not-valid-json', 'utf8');
    expect(() => store.get('https://hub.example.com', 'd-1')).toThrow(KnownDaemonsCorruptedError);
    await expect(
      verifyTofuPubKey(store, 'https://hub.example.com', 'd-1', keyA),
    ).rejects.toBeInstanceOf(KnownDaemonsCorruptedError);

    // 2. 顶层结构非法（数组 / 缺 records / 错误 schemaVersion）必须阻断，绝不静默返回空表
    fs.writeFileSync(filePath, '[]', 'utf8');
    expect(() => store.get('https://hub.example.com', 'd-1')).toThrow(KnownDaemonsCorruptedError);

    fs.writeFileSync(filePath, JSON.stringify({ schemaVersion: 99, records: {} }), 'utf8');
    expect(() => store.get('https://hub.example.com', 'd-1')).toThrow(KnownDaemonsCorruptedError);

    fs.writeFileSync(filePath, JSON.stringify({ schemaVersion: 1, records: null }), 'utf8');
    expect(() => store.get('https://hub.example.com', 'd-1')).toThrow(KnownDaemonsCorruptedError);

    // 3. 单条节点记录损坏（非法公钥长度或指纹不匹配）必须阻断，绝不静默跳过该节点
    fs.writeFileSync(
      filePath,
      JSON.stringify({
        schemaVersion: 1,
        records: {
          'https://hub.example.com|d-1': {
            hubUrl: 'https://hub.example.com',
            daemonId: 'd-1',
            pubKeyB64: 'AAAA', // 非 32 字节
            fingerprint: '0000-0000',
            firstSeenMs: 1000,
            lastVerifiedMs: 1000,
          },
        },
      }),
      'utf8',
    );
    await expect(
      verifyTofuPubKey(store, 'https://hub.example.com', 'd-1', keyA),
    ).rejects.toBeInstanceOf(KnownDaemonsCorruptedError);

    // 4. 条件轮换 rotateTrustedPubKey 校验旧公钥后原子更新
    fs.unlinkSync(filePath);
    await verifyTofuPubKey(store, 'https://hub.example.com', 'd-1', keyA, 1000);
    expect(() =>
      store.rotateTrustedPubKey(
        'https://hub.example.com',
        'd-1',
        bytesToBase64(keyB),
        bytesToBase64(keyB),
        2000,
      ),
    ).toThrow(PubKeyMismatchError);

    const rotated = store.rotateTrustedPubKey(
      'https://hub.example.com',
      'd-1',
      bytesToBase64(keyA),
      bytesToBase64(keyB),
      2000,
    );
    expect(rotated.pubKeyB64).toBe(bytesToBase64(keyB));
    expect(rotated.firstSeenMs).toBe(1000);
    expect(rotated.lastVerifiedMs).toBe(2000);
  });
});

// ==============================
// 2. safeStorage 会话持久化与无密钥链内存降级测试
// ==============================

describe('main/storage/hub-session safeStorage persistence', () => {
  it('encrypts refresh_token at rest with 0600 permissions and never writes plaintext to disk', () => {
    const dir = makeTempDir();
    const filePath = path.join(dir, 'desktop', 'hub_session.enc.json');
    const store = new HubSessionStore(filePath, makeMockSafeStorage(true));

    const saveRes = store.save({
      hubUrl: 'https://hub.example.com/',
      userId: 'u-1',
      username: 'owner',
      role: 'owner',
      refreshToken: 'rt_super_secret_token_value',
      refreshExpiresMs: 9_999_999_999,
    });
    expect(saveRes.persisted).toBe(true);
    expect(fs.existsSync(filePath)).toBe(true);

    const diskRaw = fs.readFileSync(filePath, 'utf8');
    expect(diskRaw).not.toContain('rt_super_secret_token_value');
    expect(diskRaw).toContain('electron-safeStorage');

    if (process.platform !== 'win32') {
      expect(fs.statSync(filePath).mode & 0o777).toBe(0o600);
    }

    const loaded = store.load();
    expect(loaded).toEqual({
      hubUrl: 'https://hub.example.com',
      userId: 'u-1',
      username: 'owner',
      role: 'owner',
      refreshToken: 'rt_super_secret_token_value',
      refreshExpiresMs: 9_999_999_999,
    });

    store.clear();
    expect(fs.existsSync(filePath)).toBe(false);
    expect(store.load()).toBeNull();
  });

  it('preserves optional grantId and clientName fields in encrypted session envelope', () => {
    const dir = makeTempDir();
    const filePath = path.join(dir, 'desktop', 'hub_session.enc.json');
    const store = new HubSessionStore(filePath, makeMockSafeStorage(true));

    store.save({
      hubUrl: 'https://hub.example.com/',
      userId: 'u-1',
      username: 'owner',
      role: 'owner',
      grantId: 'grant-xyz',
      clientName: 'Studio-MacBook',
      refreshToken: 'rt_grant_secret',
      refreshExpiresMs: 9_999_999_999,
    });

    expect(store.load()).toEqual({
      hubUrl: 'https://hub.example.com',
      userId: 'u-1',
      username: 'owner',
      role: 'owner',
      grantId: 'grant-xyz',
      clientName: 'Studio-MacBook',
      refreshToken: 'rt_grant_secret',
      refreshExpiresMs: 9_999_999_999,
    });
  });

  it('falls back to in-memory storage without writing plaintext when safeStorage is unavailable', () => {
    const dir = makeTempDir();
    const filePath = path.join(dir, 'desktop', 'hub_session.enc.json');
    const store = new HubSessionStore(filePath, makeMockSafeStorage(false));

    const saveRes = store.save({
      hubUrl: 'https://hub.example.com',
      userId: 'u-1',
      username: 'owner',
      role: 'owner',
      refreshToken: 'rt_memory_only_secret',
      refreshExpiresMs: 9_999_999_999,
    });

    expect(saveRes.persisted).toBe(false);
    expect(fs.existsSync(filePath)).toBe(false);
    expect(store.load()?.refreshToken).toBe('rt_memory_only_secret');
  });

  it('rejects symlinked hub_session.enc.json', () => {
    if (process.platform === 'win32') {
      return;
    }
    const dir = makeTempDir();
    const decoy = path.join(dir, 'decoy.json');
    fs.writeFileSync(decoy, '{}', 'utf8');
    const linkPath = path.join(dir, 'hub_session.enc.json');
    fs.symlinkSync(decoy, linkPath);

    const store = new HubSessionStore(linkPath, makeMockSafeStorage(true));
    expect(() => store.load()).toThrow(HubSessionSecurityError);
  });

  it('migrates legacy v1 single-session payload transparently and supports multi-Hub saveAll/loadAll without cross-Hub interference', () => {
    const dir = makeTempDir();
    const filePath = path.join(dir, 'desktop', 'hub_session.enc.json');
    const safe = makeMockSafeStorage(true);
    const store = new HubSessionStore(filePath, safe);

    // 1. 写入旧版 v1 单对象加密载荷，验证 loadAll() 可无缝兼容读取
    const v1Plain = JSON.stringify({
      authMode: 'daemon_token',
      hubUrl: 'https://hub-a.example.com',
      userId: 'u-a',
      username: 'alice',
      role: 'owner',
      grantId: 'tok-a',
      clientName: 'Mac-A',
      refreshToken: '',
      refreshExpiresMs: 0,
      relayToken: 'vhub_secret_a',
    });
    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      filePath,
      JSON.stringify({
        version: 1,
        cipher: 'electron-safeStorage',
        ciphertextB64: safe.encryptString(v1Plain).toString('base64'),
      }),
      { mode: 0o600 },
    );

    const migrated = store.loadAll();
    expect(migrated).toHaveLength(1);
    expect(migrated[0].hubUrl).toBe('https://hub-a.example.com');
    expect(migrated[0].relayToken).toBe('vhub_secret_a');

    // 2. 保存多 Hub（Hub A + Hub B），增删单个 Hub 不影响其余 Hub
    const resMulti = store.saveAll([
      migrated[0],
      {
        authMode: 'oauth',
        hubUrl: 'https://hub-b.example.com',
        userId: 'u-b',
        username: 'bob',
        role: 'member',
        grantId: 'oauth-b',
        clientName: 'Mac-B',
        refreshToken: 'vhr_secret_b',
        refreshExpiresMs: 9_999_999_999,
      },
    ]);
    expect(resMulti.persisted).toBe(true);
    const loadedAll = store.loadAll();
    expect(loadedAll.map((item) => item.hubUrl)).toEqual([
      'https://hub-a.example.com',
      'https://hub-b.example.com',
    ]);

    // 3. 移除 Hub A 仅保留 Hub B
    store.saveAll([loadedAll[1]]);
    expect(store.loadAll().map((item) => item.hubUrl)).toEqual(['https://hub-b.example.com']);
    expect(store.load()?.hubUrl).toBe('https://hub-b.example.com');

    // 4. 清空最后一条时自动删除磁盘密文信封文件
    store.saveAll([]);
    expect(fs.existsSync(filePath)).toBe(false);
    expect(store.loadAll()).toEqual([]);
  });
});

// ==============================
// 3. HubRpcService 宿主机节点兑换（vhub_）+ 纯控制端 OAuth2 PKCE + 单飞轮换与吊销测试
// ==============================

describe('main/rpc/services/hub.service daemon token pairing, OAuth2 PKCE, refresh, and revocation', () => {
  it('host mode: verifies persistent local daemon first, exchanges vhubn_ for vhub_, pushes SetHubRelayConfig, remotes via Bearer vhub_, and handles revocation', async () => {
    const dir = makeTempDir();
    const sessionStore = new HubSessionStore(
      path.join(dir, 'hub_session.enc.json'),
      makeMockSafeStorage(true),
    );
    const knownDaemons = new KnownDaemonsStore(path.join(dir, 'known_daemons.json'));
    const nodeKey = x25519.keygen().publicKey;

    const appliedConfigs: Array<{ hubEndpoint: string; relayToken: string; clear?: boolean }> = [];
    let tokenRevoked = false;

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};

      if (url.endsWith('/verdor.hub.v1.DaemonPairingService/ExchangeDaemonPairingKey')) {
        expect(body.pairingCode).toBe('vhubn_host_once_1');
        expect(body.daemonId).toBe('daemon-host-mac');
        expect(body.hostname).toBe('Mac-Studio');
        return makeJsonResponse({
          relayToken: 'vhub_long_term_secret_token_99',
          token: { tokenId: 'rtok-host-1', label: 'Mac Studio' },
          hubVersion: '0.2.1',
          username: 'xiao_lfeng',
        });
      }

      if (url.endsWith('/verdor.hub.v1.NodeDirectoryService/ListMyNodes')) {
        expect(headers.Authorization).toBe('Bearer vhub_long_term_secret_token_99');
        if (tokenRevoked) {
          return makeJsonResponse(
            { code: 'unauthenticated', message: 'verdor hub: token revoked' },
            401,
          );
        }
        return makeJsonResponse({
          nodes: [
            {
              daemonId: 'daemon-other-1',
              hostname: 'Linux-GPU',
              osArch: 'linux/amd64',
              daemonStaticPubkey: bytesToBase64(nodeKey),
              pubkeyFingerprint: formatPubKeyFingerprint(nodeKey),
              online: true,
              lastSeenUnixMs: '1700000000000',
              relayTokenId: 'rtok-other-1',
            },
          ],
        });
      }

      return makeJsonResponse({ code: 'not_found', message: 'unexpected rpc' }, 404);
    });

    // 先验证若本机无持久化后台（返回 null），绝不触发网络兑换以免白白作废一次性 vhubn_ 码
    const noDaemonService = new HubRpcService({
      sessionStore,
      knownDaemons,
      fetchImpl: fetchMock as unknown as typeof globalThis.fetch,
      localDaemon: {
        probePersistentIdentity: async () => null,
        setHubRelayConfig: async () => {},
      },
    });
    await expect(
      noDaemonService.pairWithLink('https://Hub.Example.COM/#vhubn_host_once_1'),
    ).rejects.toMatchObject({ code: 'failed_precondition' });
    expect(fetchMock).not.toHaveBeenCalled();

    const service = new HubRpcService({
      sessionStore,
      knownDaemons,
      fetchImpl: fetchMock as unknown as typeof globalThis.fetch,
      localDaemon: {
        probePersistentIdentity: async () => ({
          daemonId: 'daemon-host-mac',
          hostname: 'Mac-Studio',
          osArch: 'darwin/arm64',
        }),
        setHubRelayConfig: async (cfg) => {
          appliedConfigs.push(cfg);
        },
      },
    });

    const paired = await service.pairWithLink(
      'https://Hub.Example.COM/#vhubn_host_once_1',
      'Studio Node',
    );
    expect(paired.paired).toBe(true);
    expect(paired.authMode).toBe('daemon_token');
    expect(paired.hubUrl).toBe('https://hub.example.com');
    expect(paired.grantId).toBe('rtok-host-1');
    expect(paired.profile?.username).toBe('xiao_lfeng');
    expect(paired.persistedInSecureStorage).toBe(true);
    expect(JSON.stringify(paired)).not.toContain('vhub_long_term_secret_token_99');

    expect(appliedConfigs).toEqual([
      {
        hubEndpoint: 'https://hub.example.com',
        relayToken: 'vhub_long_term_secret_token_99',
        clear: false,
      },
    ]);

    // 同一把长期 vhub_ 令牌无需 OAuth 登录直接查询远端设备
    const nodes = await service.listMyNodes();
    expect(nodes).toHaveLength(1);
    expect(nodes[0].daemonId).toBe('daemon-other-1');

    // 重新实例化的 HubRpcService 能从 safeStorage 加密恢复 daemon_token
    const reloaded = new HubRpcService({
      sessionStore,
      knownDaemons,
      fetchImpl: fetchMock as unknown as typeof globalThis.fetch,
    });
    const reloadedSummary = await reloaded.getSession();
    expect(reloadedSummary.paired).toBe(true);
    expect(reloadedSummary.authMode).toBe('daemon_token');

    // 模拟在 Hub 网页吊销该 vhub_ 令牌 -> 立马标记 expired 并清空安全存储
    tokenRevoked = true;
    await expect(service.listMyNodes()).rejects.toMatchObject({ code: 'unauthenticated' });
    const expired = await service.getSession();
    expect(expired.paired).toBe(false);
    expect(expired.status).toBe('expired');
    expect(sessionStore.load()).toBeNull();

    // 重新配对后再 unpair：自动清退本机后台 Hub 配置
    tokenRevoked = false;
    await service.pairWithLink('https://hub.example.com/#vhubn_host_once_1');
    await service.unpair();
    expect((await service.getSession()).status).toBe('unauthenticated');
    expect(appliedConfigs.at(-1)).toEqual({ hubEndpoint: '', relayToken: '', clear: true });
  });

  it('pure controller OAuth2 PKCE: binds 127.0.0.1 callback, exchanges code+verifier, single-flight refreshes, drops stale refresh after unpair, and handles grant revocation', async () => {
    const dir = makeTempDir();
    const sessionStore = new HubSessionStore(
      path.join(dir, 'hub_session.enc.json'),
      makeMockSafeStorage(true),
    );
    const knownDaemons = new KnownDaemonsStore(path.join(dir, 'known_daemons.json'));
    const nodeKey = x25519.keygen().publicKey;
    knownDaemons.trustPubKey('https://hub.example.com', 'daemon-1', bytesToBase64(nodeKey));

    let currentNow = 2_000_000;
    let refreshCount = 0;
    let grantRevoked = false;
    const revokeCalls: string[] = [];

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;

      if (url.endsWith('/oauth/token')) {
        const params = new URLSearchParams(String(init?.body ?? ''));
        if (params.get('grant_type') === 'authorization_code') {
          expect(params.get('client_id')).toBe('verdor-desktop');
          expect(params.get('code')).toBe('vhuba_code_1');
          expect(params.get('code_verifier')?.length).toBeGreaterThanOrEqual(43);
          return makeJsonResponse({
            access_token: 'jwt-oauth-1',
            access_expires_ms: String(currentNow + 40_000),
            refresh_token: 'vhr-oauth-1',
            refresh_expires_ms: String(currentNow + 86_400_000),
            grant_id: 'oauth-grant-1',
            user_id: 'u-1',
            username: 'owner',
            role: 'owner',
          });
        }
        if (params.get('grant_type') === 'refresh_token') {
          refreshCount += 1;
          expect(['vhr-oauth-1', 'vhr-oauth-2']).toContain(params.get('refresh_token'));
          if (grantRevoked) {
            return makeJsonResponse({ error: 'invalid_grant' }, 400);
          }
          return makeJsonResponse({
            access_token: 'jwt-oauth-2',
            access_expires_ms: String(currentNow + 900_000),
            refresh_token: 'vhr-oauth-2',
            refresh_expires_ms: String(currentNow + 86_400_000),
            grant_id: 'oauth-grant-1',
            user_id: 'u-1',
            username: 'owner',
            role: 'owner',
          });
        }
      }

      if (url.endsWith('/oauth/revoke')) {
        const params = new URLSearchParams(String(init?.body ?? ''));
        revokeCalls.push(params.get('token') ?? '');
        return makeJsonResponse({ revoked: true });
      }

      if (url.endsWith('/verdor.hub.v1.NodeDirectoryService/ListMyNodes')) {
        if (grantRevoked) {
          return makeJsonResponse(
            { code: 'unauthenticated', message: 'verdor hub: token revoked' },
            401,
          );
        }
        expect(headers.Authorization).toBe('Bearer jwt-oauth-2');
        return makeJsonResponse({
          nodes: [
            {
              daemonId: 'daemon-1',
              hostname: 'mac-studio',
              osArch: 'darwin/arm64',
              daemonStaticPubkey: bytesToBase64(nodeKey),
              pubkeyFingerprint: formatPubKeyFingerprint(nodeKey),
              online: true,
              lastSeenUnixMs: String(currentNow),
              relayTokenId: 'tok-1',
            },
          ],
        });
      }

      return makeJsonResponse({}, 404);
    });

    const service = new HubRpcService({
      sessionStore,
      knownDaemons,
      fetchImpl: fetchMock as unknown as typeof globalThis.fetch,
      now: () => currentNow,
      openExternalUrl: async (rawAuthorizeUrl) => {
        const authUrl = new URL(rawAuthorizeUrl);
        expect(authUrl.pathname).toBe('/oauth/authorize');
        expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
        const redirectUri = new URL(authUrl.searchParams.get('redirect_uri')!);
        expect(redirectUri.hostname).toBe('127.0.0.1');
        redirectUri.searchParams.set('code', 'vhuba_code_1');
        redirectUri.searchParams.set('state', authUrl.searchParams.get('state')!);

        await new Promise<void>((resolve, reject) => {
          const req = http.get(redirectUri, (res) => {
            expect(res.statusCode).toBe(200);
            res.resume();
            res.on('end', () => resolve());
          });
          req.on('error', reject);
        });
      },
    });

    // 1. 完成 OAuth2 登录并安全持久化
    const loggedIn = await service.loginWithOAuth('https://Hub.Example.COM/', 'Travel MacBook');
    expect(loggedIn.paired).toBe(true);
    expect(loggedIn.authMode).toBe('oauth');
    expect(loggedIn.grantId).toBe('oauth-grant-1');
    expect(sessionStore.load()?.refreshToken).toBe('vhr-oauth-1');

    // 2. 推进时间进入 30s 预刷新窗口：并发 ListMyNodes 仅触发 1 次单飞 /oauth/token refresh
    currentNow += 20_000;
    const [nodesA, nodesB] = await Promise.all([service.listMyNodes(), service.listMyNodes()]);
    expect(refreshCount).toBe(1);
    expect(nodesA[0].trustStatus).toBe('trusted');
    expect(nodesB).toHaveLength(1);
    expect(sessionStore.load()?.refreshToken).toBe('vhr-oauth-2');

    // 3. RevokeOAuthGrant 即时吊销标记 expired
    grantRevoked = true;
    await expect(service.listMyNodes()).rejects.toMatchObject({ code: 'unauthenticated' });
    expect((await service.getSession()).status).toBe('expired');
    expect(sessionStore.load()).toBeNull();

    // 4. unpair 时调用 /oauth/revoke 且竞态延迟响应绝不覆盖本地退出态
    grantRevoked = false;
    let releaseSlowRefresh!: (res: Response) => void;
    const slowRefresh = new Promise<Response>((resolve) => {
      releaseSlowRefresh = resolve;
    });
    const raceStore = new HubSessionStore(
      path.join(dir, 'race_session.enc.json'),
      makeMockSafeStorage(true),
    );
    raceStore.save({
      authMode: 'oauth',
      hubUrl: 'https://hub.example.com',
      userId: 'u-1',
      username: 'owner',
      role: 'owner',
      grantId: 'oauth-race-1',
      refreshToken: 'vhr-before-unpair',
      refreshExpiresMs: currentNow + 86_400_000,
    });
    const raceFetch = vi.fn(async (input: string | URL | Request) => {
      if (String(input).endsWith('/oauth/token')) return slowRefresh;
      if (String(input).endsWith('/oauth/revoke')) return makeJsonResponse({ revoked: true });
      return makeJsonResponse({}, 404);
    });
    const raceSvc = new HubRpcService({
      sessionStore: raceStore,
      knownDaemons,
      fetchImpl: raceFetch as unknown as typeof globalThis.fetch,
      now: () => currentNow,
    });
    const inflight = raceSvc.listMyNodes();
    await Promise.resolve();
    await Promise.resolve();
    await raceSvc.unpair();
    releaseSlowRefresh(
      makeJsonResponse({
        access_token: 'stale-jwt',
        access_expires_ms: String(currentNow + 900_000),
        refresh_token: 'stale-vhr',
        refresh_expires_ms: String(currentNow + 86_400_000),
      }),
    );
    await expect(inflight).rejects.toThrow();
    expect((await raceSvc.getSession()).status).toBe('unauthenticated');
    expect(raceStore.load()).toBeNull();
  });

  it('supports multi-Hub parallel pairing, atomic replaceHubUrl, isolated 401 cleanup, forced expired unpair daemon cleanup, and daemon status fusion', async () => {
    const dir = makeTempDir();
    const sessionStore = new HubSessionStore(
      path.join(dir, 'hub_session.enc.json'),
      makeMockSafeStorage(true),
    );
    const knownDaemons = new KnownDaemonsStore(path.join(dir, 'known_daemons.json'));
    const keyA = x25519.keygen().publicKey;
    const keyB = x25519.keygen().publicKey;
    const keyC = x25519.keygen().publicKey;

    const appliedConfigs: Array<{
      hubEndpoint: string;
      relayToken: string;
      clear?: boolean;
      replaceHubEndpoint?: string;
    }> = [];
    let daemonStatusEntries: Array<{
      hubEndpoint: string;
      configured: boolean;
      state: 'disconnected' | 'connecting' | 'connected' | 'revoked' | 'stopped' | 'unknown';
      lastReason: string;
      tokenPrefix: string;
    }> = [];
    let failStatusCheck = false;
    let hubARevokedAtRpc = false;

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};

      if (url.startsWith('https://hub-a.example.com/verdor.hub.v1.DaemonPairingService/ExchangeDaemonPairingKey')) {
        return makeJsonResponse({
          relayToken: 'vhub_token_a_1',
          token: { tokenId: 'tok-a-1', label: 'Node-A' },
          username: 'alice',
        });
      }
      if (url.startsWith('https://hub-b.example.com/verdor.hub.v1.DaemonPairingService/ExchangeDaemonPairingKey')) {
        return makeJsonResponse({
          relayToken: 'vhub_token_b_1',
          token: { tokenId: 'tok-b-1', label: 'Node-B' },
          username: 'bob',
        });
      }
      if (url.startsWith('https://hub-c.example.com/verdor.hub.v1.DaemonPairingService/ExchangeDaemonPairingKey')) {
        expect(body.pairingCode).toBe('vhubn_c_replace');
        return makeJsonResponse({
          relayToken: 'vhub_token_c_1',
          token: { tokenId: 'tok-c-1', label: 'Node-C' },
          username: 'carol',
        });
      }

      if (url.startsWith('https://hub-a.example.com/verdor.hub.v1.NodeDirectoryService/ListMyNodes')) {
        if (hubARevokedAtRpc) {
          return makeJsonResponse({ code: 'unauthenticated', message: 'revoked' }, 401);
        }
        expect(headers.Authorization).toBe('Bearer vhub_token_a_1');
        return makeJsonResponse({
          nodes: [
            {
              daemonId: 'daemon-a',
              hostname: 'Host-A',
              osArch: 'darwin/arm64',
              daemonStaticPubkey: bytesToBase64(keyA),
              pubkeyFingerprint: formatPubKeyFingerprint(keyA),
              online: true,
              lastSeenUnixMs: '1700000000000',
              relayTokenId: 'tok-a-1',
            },
          ],
        });
      }

      if (url.startsWith('https://hub-b.example.com/verdor.hub.v1.NodeDirectoryService/ListMyNodes')) {
        expect(headers.Authorization).toBe('Bearer vhub_token_b_1');
        return makeJsonResponse({
          nodes: [
            {
              daemonId: 'daemon-b',
              hostname: 'Host-B',
              osArch: 'linux/amd64',
              daemonStaticPubkey: bytesToBase64(keyB),
              pubkeyFingerprint: formatPubKeyFingerprint(keyB),
              online: true,
              lastSeenUnixMs: '1700000000000',
              relayTokenId: 'tok-b-1',
            },
          ],
        });
      }

      if (url.startsWith('https://hub-c.example.com/verdor.hub.v1.NodeDirectoryService/ListMyNodes')) {
        expect(headers.Authorization).toBe('Bearer vhub_token_c_1');
        return makeJsonResponse({
          nodes: [
            {
              daemonId: 'daemon-c',
              hostname: 'Host-C',
              osArch: 'linux/arm64',
              daemonStaticPubkey: bytesToBase64(keyC),
              pubkeyFingerprint: formatPubKeyFingerprint(keyC),
              online: true,
              lastSeenUnixMs: '1700000000000',
              relayTokenId: 'tok-c-1',
            },
          ],
        });
      }

      if (url.startsWith('https://hub-b.example.com/verdor.hub.v1.NodeDirectoryService/OpenRelaySession')) {
        return makeJsonResponse({
          sessionId: 'sess-b',
          clientTicket: 'ticket-b-1',
          daemonStaticPubkey: bytesToBase64(keyB),
          relayWsPath: '/bridge/v1/relay/client',
          expiresAtUnixMs: '1700000030000',
        });
      }

      return makeJsonResponse({ code: 'not_found', message: 'unexpected rpc' }, 404);
    });

    const getHubRelayStatusSpy = vi.fn(async (options?: { strict?: boolean }) => {
      if (options?.strict && failStatusCheck) {
        throw new Error('daemon config channel unavailable');
      }
      return daemonStatusEntries;
    });

    const service = new HubRpcService({
      sessionStore,
      knownDaemons,
      fetchImpl: fetchMock as unknown as typeof globalThis.fetch,
      localDaemon: {
        probePersistentIdentity: async () => ({
          daemonId: 'local-mac',
          hostname: 'Local-Mac',
          osArch: 'darwin/arm64',
        }),
        setHubRelayConfig: async (cfg) => {
          appliedConfigs.push(cfg);
        },
        getHubRelayStatus: getHubRelayStatusSpy,
      },
    });

    // 0. 前置严格模式通道探测（strict: true）失败时绝不消耗一次性配对链接
    failStatusCheck = true;
    await expect(
      service.pairWithLink('https://hub-a.example.com/#vhubn_a_never_spent'),
    ).rejects.toMatchObject({ code: 'failed_precondition' });
    expect(getHubRelayStatusSpy).toHaveBeenCalledWith({ strict: true });
    expect(fetchMock).not.toHaveBeenCalled();
    failStatusCheck = false;

    // 1. 并行接入 Hub A 与 Hub B
    await service.pairWithLink('https://hub-a.example.com/#vhubn_a_1', 'Node-A');
    await service.pairWithLink('https://hub-b.example.com/#vhubn_b_1', 'Node-B');
    expect(sessionStore.loadAll().map((s) => s.hubUrl)).toEqual([
      'https://hub-a.example.com',
      'https://hub-b.example.com',
    ]);

    const allNodes = await service.listMyNodes();
    expect(allNodes).toHaveLength(2);
    expect(allNodes.map((n) => [n.hubUrl, n.daemonId])).toEqual([
      ['https://hub-a.example.com', 'daemon-a'],
      ['https://hub-b.example.com', 'daemon-b'],
    ]);

    const onlyB = await service.listMyNodes('https://hub-b.example.com');
    expect(onlyB).toHaveLength(1);
    expect(onlyB[0].daemonId).toBe('daemon-b');

    const ticketB = await service.openRelaySession('daemon-b', 'https://hub-b.example.com');
    expect(ticketB.hubUrl).toBe('https://hub-b.example.com');
    expect(ticketB.clientTicket).toBe('ticket-b-1');

    // 2. 跨地址原子替换 Hub A -> Hub C（保留 Hub B，且透传 replaceHubEndpoint）
    const replacedC = await service.pairWithLink(
      'https://hub-c.example.com/#vhubn_c_replace',
      'Node-C',
      undefined,
      'https://hub-a.example.com',
    );
    expect(replacedC.hubUrl).toBe('https://hub-c.example.com');
    expect(appliedConfigs.at(-1)).toEqual({
      hubEndpoint: 'https://hub-c.example.com',
      relayToken: 'vhub_token_c_1',
      clear: false,
      replaceHubEndpoint: 'https://hub-a.example.com',
    });
    expect(sessionStore.loadAll().map((s) => s.hubUrl)).toEqual([
      'https://hub-c.example.com',
      'https://hub-b.example.com',
    ]);

    // 3. 重新接回 Hub A 并验证单 Hub 401 失效：仅清理 Hub A 与本机后台 Hub A，不污染 Hub B / Hub C
    await service.pairWithLink('https://hub-a.example.com/#vhubn_a_2', 'Node-A');
    hubARevokedAtRpc = true;
    await expect(service.listMyNodes('https://hub-a.example.com')).rejects.toMatchObject({
      code: 'unauthenticated',
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(appliedConfigs).toContainEqual({
      hubEndpoint: 'https://hub-a.example.com',
      relayToken: '',
      clear: true,
    });
    expect(sessionStore.loadAll().map((s) => s.hubUrl)).toEqual([
      'https://hub-c.example.com',
      'https://hub-b.example.com',
    ]);

    // 4. 对已过期（authMode === 'none'）的 Hub A 调用 unpair(hubA) 仍强制清退本机后台
    const clearsBefore = appliedConfigs.length;
    await service.unpair('https://hub-a.example.com');
    expect(appliedConfigs.slice(clearsBefore)).toEqual([
      {
        hubEndpoint: 'https://hub-a.example.com',
        relayToken: '',
        clear: true,
      },
    ]);

    // 5. listSessions() 融合本机 Daemon GetHubRelayStatus：revoked 标失效并曝光孤立后台条目
    daemonStatusEntries = [
      {
        hubEndpoint: 'https://hub-c.example.com',
        configured: true,
        state: 'revoked',
        lastReason: 'token revoked by admin',
        tokenPrefix: 'vhub_tok...',
      },
      {
        hubEndpoint: 'https://hub-orphan.example.com',
        configured: true,
        state: 'connected',
        lastReason: '',
        tokenPrefix: 'vhub_orp...',
      },
    ];
    const fused = await service.listSessions();
    const hubC = fused.find((item) => item.hubUrl === 'https://hub-c.example.com');
    const hubB = fused.find((item) => item.hubUrl === 'https://hub-b.example.com');
    const hubOrphan = fused.find((item) => item.hubUrl === 'https://hub-orphan.example.com');

    expect(hubC?.status).toBe('expired');
    expect(hubC?.paired).toBe(false);
    expect(hubC?.daemonRelayState).toBe('revoked');
    expect(hubC?.daemonTokenPrefix).toBe('vhub_tok...');
    expect(hubB?.paired).toBe(true);
    expect(hubB?.daemonOnly).toBeUndefined();
    expect(hubOrphan?.paired).toBe(true);
    expect(hubOrphan?.daemonOnly).toBe(true);
    expect(hubOrphan?.daemonRelayState).toBe('connected');
    expect(hubOrphan?.daemonTokenPrefix).toBe('vhub_orp...');
  });

  it('pairWithLink retries setHubRelayConfig once on transient failure without re-exchanging vhubn_', async () => {
    const dir = makeTempDir();
    const sessionStore = new HubSessionStore(
      path.join(dir, 'hub_session.enc.json'),
      makeMockSafeStorage(true),
    );
    const knownDaemons = new KnownDaemonsStore(path.join(dir, 'known_daemons.json'));

    let exchangeCalls = 0;
    let setConfigCalls = 0;

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/verdor.hub.v1.DaemonPairingService/ExchangeDaemonPairingKey')) {
        exchangeCalls += 1;
        return makeJsonResponse({
          relayToken: 'vhub_retry_secret_token_1',
          token: { tokenId: 'rtok-retry-1', label: 'Retry Node' },
          hubVersion: '0.3.0',
          username: 'alice',
        });
      }
      return makeJsonResponse({ code: 'not_found', message: 'unexpected rpc' }, 404);
    });

    const service = new HubRpcService({
      sessionStore,
      knownDaemons,
      daemonConfigRetryDelayMs: 0,
      fetchImpl: fetchMock as unknown as typeof globalThis.fetch,
      localDaemon: {
        probePersistentIdentity: async () => ({
          daemonId: 'daemon-retry-1',
          hostname: 'Retry-Mac',
          osArch: 'darwin/arm64',
        }),
        getHubRelayStatus: async () => [],
        setHubRelayConfig: async () => {
          setConfigCalls += 1;
          if (setConfigCalls === 1) {
            throw new Error('transient daemon socket reconnect');
          }
        },
      },
    });

    const paired = await service.pairWithLink('https://hub.example.com/#vhubn_retry_once_1');
    expect(paired.paired).toBe(true);
    expect(paired.hubUrl).toBe('https://hub.example.com');
    expect(paired.grantId).toBe('rtok-retry-1');
    expect(exchangeCalls).toBe(1);
    expect(setConfigCalls).toBe(2);
    expect(sessionStore.loadAll()).toHaveLength(1);
  });

  it('pairWithLink returns sanitized recovery guidance without leaking vhub_ token when setHubRelayConfig fails twice', async () => {
    const dir = makeTempDir();
    const sessionStore = new HubSessionStore(
      path.join(dir, 'hub_session.enc.json'),
      makeMockSafeStorage(true),
    );
    const knownDaemons = new KnownDaemonsStore(path.join(dir, 'known_daemons.json'));

    let setConfigCalls = 0;

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/verdor.hub.v1.DaemonPairingService/ExchangeDaemonPairingKey')) {
        return makeJsonResponse({
          relayToken: 'vhub_double_fail_secret_99',
          token: { tokenId: 'rtok-fail-1', label: 'Fail Node' },
          hubVersion: '0.3.0',
          username: 'alice',
        });
      }
      return makeJsonResponse({ code: 'not_found', message: 'unexpected rpc' }, 404);
    });

    const service = new HubRpcService({
      sessionStore,
      knownDaemons,
      daemonConfigRetryDelayMs: 0,
      fetchImpl: fetchMock as unknown as typeof globalThis.fetch,
      localDaemon: {
        probePersistentIdentity: async () => ({
          daemonId: 'daemon-fail-1',
          hostname: 'Fail-Mac',
          osArch: 'darwin/arm64',
        }),
        getHubRelayStatus: async () => [],
        setHubRelayConfig: async () => {
          setConfigCalls += 1;
          throw new Error(
            'write lock conflict for vhub_double_fail_secret_99 and vhubn_pairing_leak_99',
          );
        },
      },
    });

    let caught: unknown;
    try {
      await service.pairWithLink('https://hub.example.com/#vhubn_pairing_leak_99');
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(HubRpcError);
    const err = caught as HubRpcError;
    expect(err.code).toBe('internal');
    expect(err.message).toContain('已从 Hub 兑换新节点令牌，但写入本机后台服务配置失败');
    expect(err.message).toContain('当前配对链接已失效');
    expect(err.message).toContain('作废并重新生成链接');
    expect(err.message).toContain('***');
    expect(err.message).not.toContain('vhub_double_fail_secret_99');
    expect(err.message).not.toContain('vhubn_pairing_leak_99');
    expect(err.message).not.toContain('vhub_');
    expect(setConfigCalls).toBe(2);
    expect(sessionStore.loadAll()).toEqual([]);
  });
});

// ==============================
// 4. hub-e2ee.ts 0600 本地 UDS 桥接、端到端双向流、退出清理与孤儿清扫测试
// ==============================

describe('main/transport/hub-e2ee local 0600 UDS bridge and cleanup', () => {
  it('establishes Noise NK + Yamux tunnel over local 0600 UDS, relays data, and unlinks on close', async () => {
    const tmpDir = makeTempDir();
    const sockDir = makeShortSocketDir();
    const tofuStore = new KnownDaemonsStore(path.join(tmpDir, 'known_daemons.json'));

    const daemonKeyPair = x25519.keygen();
    const daemonPubB64 = bytesToBase64(daemonKeyPair.publicKey);
    const [clientTransport, serverTransport] = createMemoryBinaryTransportPair();

    // 并行启动内存模拟 Daemon（Noise NK Responder + 简易 Yamux 回声）
    const responderPromise = runMockNoiseResponder(
      serverTransport,
      daemonKeyPair.secretKey,
      daemonKeyPair.publicKey,
    );

    const dialed = await dialHubE2eeTransport(
      {
        transport: 'hub_zk_relay',
        hubUrl: 'https://hub.example.com',
        nodeId: 'daemon-studio',
        relayToken: 'one-time-client-ticket',
        daemonStaticPubKey: daemonPubB64,
        relayWsPath: '/bridge/v1/relay/client',
      },
      {
        tofuStore,
        socketBaseDir: sockDir,
        yamuxOptions: { keepAliveIntervalMs: 0 },
        createBinaryTransport: async (wsUrl) => {
          expect(wsUrl).toBe('wss://hub.example.com/bridge/v1/relay/client?ticket=one-time-client-ticket');
          return clientTransport;
        },
      },
    );

    const responder = await responderPromise;
    expect(dialed.dialTarget.startsWith('unix://')).toBe(true);
    const localSocketPath = dialed.dialTarget.replace(/^unix:\/\//, '');

    // 验证本地 UDS 存在且权限严格为 0600
    expect(fs.existsSync(localSocketPath)).toBe(true);
    if (process.platform !== 'win32') {
      expect(fs.statSync(localSocketPath).mode & 0o777).toBe(0o600);
    }

    // 验证 TOFU 已静默钉扎
    const pinned = tofuStore.get('https://hub.example.com', 'daemon-studio');
    expect(pinned?.fingerprint).toBe(formatPubKeyFingerprint(daemonKeyPair.publicKey));

    // 启动模拟 Daemon 侧读取一条 Yamux SYN + Data 帧并经 Noise 加密回复一条 Data 帧
    const daemonEchoTask = (async () => {
      let buf = new Uint8Array(0);
      const readExact = async (n: number): Promise<Uint8Array> => {
        while (buf.length < n) {
          const chunk = await responder.recvPlaintext();
          if (!chunk) throw new Error('unexpected EOF');
          buf = concatBytes(buf, chunk);
        }
        const out = buf.subarray(0, n);
        buf = buf.subarray(n);
        return out;
      };

      // 帧 1: WindowUpdate(SYN)
      const h1 = decodeYamuxHeader(await readExact(YAMUX_HEADER_SIZE));
      expect(h1.type).toBe(YamuxFrameType.WindowUpdate);
      expect(h1.flags & YamuxFlag.SYN).toBe(YamuxFlag.SYN);
      expect(h1.streamId).toBe(1);

      // 回复 WindowUpdate(ACK)
      await responder.sendPlaintext(
        encodeYamuxHeader(YamuxFrameType.WindowUpdate, YamuxFlag.ACK, h1.streamId, 0),
      );

      // 帧 2: Data("hello-via-uds")
      const h2 = decodeYamuxHeader(await readExact(YAMUX_HEADER_SIZE));
      expect(h2.type).toBe(YamuxFrameType.Data);
      const payload = await readExact(h2.length);
      expect(Buffer.from(payload).toString('utf8')).toBe('hello-via-uds');

      // 回写加密后的 Yamux Data 响应并半关闭 FIN
      const replyBytes = Buffer.from('pong-from-daemon', 'utf8');
      await responder.sendPlaintext(
        concatBytes(
          encodeYamuxHeader(YamuxFrameType.Data, YamuxFlag.FIN, h1.streamId, replyBytes.length),
          replyBytes,
        ),
      );
    })();

    // 通过本地 UDS 套接字发起连接并收发数据
    const receivedFromLocalUds = await new Promise<string>((resolve, reject) => {
      const sock = net.createConnection(localSocketPath);
      const chunks: Buffer[] = [];
      sock.once('error', reject);
      sock.once('connect', () => {
        sock.write('hello-via-uds');
      });
      sock.on('data', (chunk: Buffer) => chunks.push(chunk));
      sock.once('end', () => {
        sock.end();
        resolve(Buffer.concat(chunks).toString('utf8'));
      });
    });

    await daemonEchoTask;
    expect(receivedFromLocalUds).toBe('pong-from-daemon');

    // 清理关闭后：本地 .sock 必须自动 unlink 清除
    expect(dialed.cleanup).toBeDefined();
    await dialed.cleanup?.();
    expect(fs.existsSync(localSocketPath)).toBe(false);
  });

  it('blocks dialHubE2eeTransport immediately on TOFU PubKeyMismatch without opening WebSocket', async () => {
    const tmpDir = makeTempDir();
    const tofuStore = new KnownDaemonsStore(path.join(tmpDir, 'known_daemons.json'));
    const trustedKey = x25519.keygen().publicKey;
    const rogueKey = x25519.keygen().publicKey;
    tofuStore.trustPubKey('https://hub.example.com', 'daemon-studio', bytesToBase64(trustedKey));

    const createTransportSpy = vi.fn();

    await expect(
      dialHubE2eeTransport(
        {
          transport: 'hub_zk_relay',
          hubUrl: 'https://hub.example.com',
          nodeId: 'daemon-studio',
          relayToken: 'ticket-1',
          daemonStaticPubKey: bytesToBase64(rogueKey),
        },
        {
          tofuStore,
          createBinaryTransport: createTransportSpy,
        },
      ),
    ).rejects.toBeInstanceOf(PubKeyMismatchError);

    expect(createTransportSpy).not.toHaveBeenCalled();
  });

  it('cleans up stale relay sockets from dead PIDs while preserving active PID sockets and symlinks', () => {
    if (process.platform === 'win32') {
      return;
    }
    const sockDir = makeShortSocketDir();
    // 极大且不可能存活的 PID 作为孤儿文件
    const staleSock = path.join(sockDir, 'r-9999999-aabbccddeeff.sock');
    const liveSock = path.join(sockDir, `r-${process.pid}-112233445566.sock`);
    const targetFile = path.join(sockDir, 'do-not-delete.txt');
    const symlinkSock = path.join(sockDir, 'r-9999998-deadbeef0000.sock');

    fs.writeFileSync(staleSock, '', { mode: 0o600 });
    fs.writeFileSync(liveSock, '', { mode: 0o600 });
    fs.writeFileSync(targetFile, 'keep', { mode: 0o600 });
    fs.symlinkSync(targetFile, symlinkSock);

    const removed = cleanupStaleRelaySockets(sockDir);
    expect(removed).toBe(1);
    expect(fs.existsSync(staleSock)).toBe(false);
    expect(fs.existsSync(liveSock)).toBe(true);
    expect(fs.existsSync(symlinkSock)).toBe(true);
    expect(fs.existsSync(targetFile)).toBe(true);
  });
});
