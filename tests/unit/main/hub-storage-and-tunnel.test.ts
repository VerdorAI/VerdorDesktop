import crypto from 'node:crypto';
import fs from 'node:fs';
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
import { HubRpcService } from '../../../src/main/rpc/services/hub.service';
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
});

// ==============================
// 3. HubRpcService 三态登录、MFA 晋升与自动 Refresh 轮换测试
// ==============================

describe('main/rpc/services/hub.service three-state login and token refresh', () => {
  it('supports direct login, mfa_verify -> verifyTotp, and mfa_enroll -> confirmTotpEnroll', async () => {
    const dir = makeTempDir();
    const sessionStore = new HubSessionStore(
      path.join(dir, 'hub_session.enc.json'),
      makeMockSafeStorage(true),
    );
    const knownDaemons = new KnownDaemonsStore(path.join(dir, 'known_daemons.json'));

    let currentNow = 1_000_000;
    const calls: Array<{ url: string; auth: string | null; body: Record<string, unknown> }> = [];

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      calls.push({ url, auth: headers.Authorization ?? null, body });

      if (url.endsWith('/verdor.hub.v1.AuthService/Login')) {
        if (body.username === 'direct-user') {
          return makeJsonResponse({
            tokens: {
              accessToken: 'jwt-direct-1',
              accessExpiresMs: String(currentNow + 120_000),
              refreshToken: 'rt-direct-1',
              refreshExpiresMs: String(currentNow + 86_400_000),
              user: { userId: 'u-direct', username: 'direct-user', role: 'owner' },
            },
          });
        }
        if (body.username === 'verify-user') {
          return makeJsonResponse({
            mfaRequired: true,
            mfaToken: 'mfa-verify-ticket-1',
            mfaExpiresMs: String(currentNow + 300_000),
            availableMethods: ['MFA_METHOD_TOTP', 'MFA_METHOD_RECOVERY_CODE'],
          });
        }
        if (body.username === 'enroll-user') {
          return makeJsonResponse({
            mfaSetupRequired: true,
            mfaToken: 'mfa-enroll-ticket-1',
            mfaExpiresMs: String(currentNow + 600_000),
            availableMethods: ['MFA_METHOD_TOTP'],
          });
        }
      }

      if (url.endsWith('/verdor.hub.v1.MfaService/VerifyTotp')) {
        expect(headers.Authorization).toBe('Bearer mfa-verify-ticket-1');
        expect(body.code).toBe('123456');
        return makeJsonResponse({
          tokens: {
            accessToken: 'jwt-verified-1',
            accessExpiresMs: String(currentNow + 120_000),
            refreshToken: 'rt-verified-1',
            refreshExpiresMs: String(currentNow + 86_400_000),
            user: { userId: 'u-verify', username: 'verify-user', role: 'owner' },
          },
        });
      }

      if (url.endsWith('/verdor.hub.v1.MfaService/BeginTotpEnroll')) {
        expect(headers.Authorization).toBe('Bearer mfa-enroll-ticket-1');
        return makeJsonResponse({
          secretBase32: 'JBSWY3DPEHPK3PXP',
          otpauthUri: 'otpauth://totp/VerdorHub:enroll-user?secret=JBSWY3DPEHPK3PXP',
          issuer: 'VerdorHub',
          accountName: 'enroll-user',
        });
      }

      if (url.endsWith('/verdor.hub.v1.MfaService/ConfirmTotpEnroll')) {
        expect(headers.Authorization).toBe('Bearer mfa-enroll-ticket-1');
        expect(body.code).toBe('654321');
        return makeJsonResponse({
          recoveryCodes: ['AAAA-BBBB', 'CCCC-DDDD'],
          tokens: {
            accessToken: 'jwt-enrolled-1',
            accessExpiresMs: String(currentNow + 120_000),
            refreshToken: 'rt-enrolled-1',
            refreshExpiresMs: String(currentNow + 86_400_000),
            user: { userId: 'u-enroll', username: 'enroll-user', role: 'owner' },
          },
        });
      }

      if (url.endsWith('/verdor.hub.v1.AuthService/Logout')) {
        return makeJsonResponse({});
      }

      return makeJsonResponse({ code: 'not_found', message: 'unexpected rpc' }, 404);
    });

    const service = new HubRpcService({
      sessionStore,
      knownDaemons,
      fetchImpl: fetchMock as unknown as typeof globalThis.fetch,
      now: () => currentNow,
    });

    // 场景 A：直接免 MFA 登录
    const directRes = await service.login('https://hub.example.com/', 'direct-user', 'pw-1');
    expect(directRes.status).toBe('authenticated');
    expect(directRes.profile?.username).toBe('direct-user');
    const summaryA = await service.getSession();
    expect(summaryA.authenticated).toBe(true);
    expect(summaryA.persistedInSecureStorage).toBe(true);
    // 绝不向渲染层暴露任何 token 明文
    expect(JSON.stringify(summaryA)).not.toContain('jwt-direct-1');
    expect(JSON.stringify(summaryA)).not.toContain('rt-direct-1');

    // 场景 B：已绑定 MFA -> mfa_verify -> verifyTotp 晋升正式会话
    const verifyRes = await service.login('https://hub.example.com', 'verify-user', 'pw-2');
    expect(verifyRes.status).toBe('mfa_verify');
    expect(verifyRes.availableMethods).toEqual(['totp', 'recovery_code']);
    const pendingVerifySession = await service.getSession();
    expect(pendingVerifySession.authenticated).toBe(false);
    expect(pendingVerifySession.status).toBe('mfa_verify');
    expect(JSON.stringify(pendingVerifySession)).not.toContain('mfa-verify-ticket-1');

    const verifiedSession = await service.verifyTotp('123-456');
    expect(verifiedSession.authenticated).toBe(true);
    expect(verifiedSession.profile?.username).toBe('verify-user');

    // 场景 C：强制首次绑定 -> mfa_enroll -> BeginTotpEnroll -> ConfirmTotpEnroll
    const enrollRes = await service.login('https://hub.example.com', 'enroll-user', 'pw-3');
    expect(enrollRes.status).toBe('mfa_enroll');
    const enrollInfo = await service.beginTotpEnroll();
    expect(enrollInfo.secretBase32).toBe('JBSWY3DPEHPK3PXP');

    const confirmed = await service.confirmTotpEnroll('654 321');
    expect(confirmed.recoveryCodes).toEqual(['AAAA-BBBB', 'CCCC-DDDD']);
    expect(confirmed.session.authenticated).toBe(true);
    expect(confirmed.session.profile?.username).toBe('enroll-user');
    expect(sessionStore.load()?.refreshToken).toBe('rt-enrolled-1');

    // 登出清理
    await service.logout();
    expect((await service.getSession()).status).toBe('unauthenticated');
    expect(sessionStore.load()).toBeNull();
    expect(calls.some((c) => c.url.endsWith('/verdor.hub.v1.AuthService/Logout'))).toBe(true);
  });

  it('auto-rotates refresh_token via single-flight RefreshToken when access_token nears expiry', async () => {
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

    // 预置已持久化旧 refreshToken（模拟重启后内存中尚无 accessToken）
    sessionStore.save({
      hubUrl: 'https://hub.example.com',
      userId: 'u-1',
      username: 'owner',
      role: 'owner',
      refreshToken: 'rt-old-1',
      refreshExpiresMs: currentNow + 86_400_000,
    });

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};

      if (url.endsWith('/verdor.hub.v1.AuthService/RefreshToken')) {
        refreshCount += 1;
        expect(body.refreshToken).toBe('rt-old-1');
        return makeJsonResponse({
          tokens: {
            accessToken: 'jwt-rotated-2',
            accessExpiresMs: String(currentNow + 900_000),
            refreshToken: 'rt-rotated-2',
            refreshExpiresMs: String(currentNow + 86_400_000),
            user: { userId: 'u-1', username: 'owner', role: 'owner' },
          },
        });
      }

      if (url.endsWith('/verdor.hub.v1.NodeDirectoryService/ListMyNodes')) {
        expect(headers.Authorization).toBe('Bearer jwt-rotated-2');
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

      return makeJsonResponse({ code: 'not_found', message: 'unexpected' }, 404);
    });

    const service = new HubRpcService({
      sessionStore,
      knownDaemons,
      fetchImpl: fetchMock as unknown as typeof globalThis.fetch,
      now: () => currentNow,
    });

    // 并发两次 ListMyNodes，验证 single-flight 仅执行一次 RefreshToken 轮换
    const [nodesA, nodesB] = await Promise.all([service.listMyNodes(), service.listMyNodes()]);
    expect(refreshCount).toBe(1);
    expect(nodesA).toHaveLength(1);
    expect(nodesB).toHaveLength(1);
    expect(nodesA[0].trustStatus).toBe('trusted');
    expect(nodesA[0].trustedFingerprint).toBe(formatPubKeyFingerprint(nodeKey));
    expect(sessionStore.load()?.refreshToken).toBe('rt-rotated-2');
  });

  it('drops late RefreshToken responses arriving after logout via sessionGeneration (P1.5)', async () => {
    const dir = makeTempDir();
    const sessionStore = new HubSessionStore(
      path.join(dir, 'hub_session.enc.json'),
      makeMockSafeStorage(true),
    );
    const knownDaemons = new KnownDaemonsStore(path.join(dir, 'known_daemons.json'));
    const currentNow = 3_000_000;

    sessionStore.save({
      hubUrl: 'https://hub.example.com',
      userId: 'u-1',
      username: 'owner',
      role: 'owner',
      refreshToken: 'rt-before-logout',
      refreshExpiresMs: currentNow + 86_400_000,
    });

    let releaseRefresh!: (res: Response) => void;
    const refreshPending = new Promise<Response>((resolve) => {
      releaseRefresh = resolve;
    });

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/verdor.hub.v1.AuthService/RefreshToken')) {
        return refreshPending;
      }
      if (url.endsWith('/verdor.hub.v1.AuthService/Logout')) {
        return makeJsonResponse({});
      }
      return makeJsonResponse({}, 404);
    });

    const service = new HubRpcService({
      sessionStore,
      knownDaemons,
      fetchImpl: fetchMock as unknown as typeof globalThis.fetch,
      now: () => currentNow,
    });

    // 发起依赖 RefreshToken 的请求，并保持 RefreshToken 在途
    const inflightNodesPromise = service.listMyNodes();
    await Promise.resolve();
    await Promise.resolve();

    // 在 RefreshToken 尚未返回前执行 logout()
    await service.logout();
    expect((await service.getSession()).status).toBe('unauthenticated');
    expect(sessionStore.load()).toBeNull();

    // 此时迟到的 RefreshToken 成功返回新令牌：必须被丢弃且绝不可写回内存或磁盘
    releaseRefresh(
      makeJsonResponse({
        tokens: {
          accessToken: 'jwt-stale-resurrected',
          accessExpiresMs: String(currentNow + 900_000),
          refreshToken: 'rt-stale-resurrected',
          refreshExpiresMs: String(currentNow + 86_400_000),
          user: { userId: 'u-1', username: 'owner', role: 'owner' },
        },
      }),
    );

    await expect(inflightNodesPromise).rejects.toThrow();
    expect((await service.getSession()).status).toBe('unauthenticated');
    expect(sessionStore.load()).toBeNull();
  });

  it('rejects non-loopback http:// Hub URLs before sending credentials and allows http://127.0.0.1 & https:// (P1.7)', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/verdor.hub.v1.AuthService/GetServerPolicy')) {
        return makeJsonResponse({
          registrationMode: 'REGISTRATION_MODE_OPEN',
          ownerInitialized: true,
          hubVersion: '0.1.0',
          mfaPolicy: 'MFA_POLICY_REQUIRED',
        });
      }
      return makeJsonResponse({}, 404);
    });

    const service = new HubRpcService({
      fetchImpl: fetchMock as unknown as typeof globalThis.fetch,
    });

    await expect(service.login('http://hub.example.com', 'alice', 'secret123')).rejects.toMatchObject({
      code: 'INSECURE_HUB_URL',
    });
    await expect(
      service.getServerPolicy('http://192.168.1.50:8080'),
    ).rejects.toMatchObject({ code: 'INSECURE_HUB_URL' });
    expect(fetchMock).not.toHaveBeenCalled();

    // 本地回环 127.0.0.1 与 https:// 正常放行
    const loopbackPolicy = await service.getServerPolicy('http://127.0.0.1:8080');
    expect(loopbackPolicy.mfaPolicy).toBe('required');
    const httpsPolicy = await service.getServerPolicy('https://hub.example.com');
    expect(httpsPolicy.registrationMode).toBe('open');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('chains Register with empty tokens into Login and returns mfa_enroll seamlessly (P0.1)', async () => {
    const currentNow = 4_000_000;
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/verdor.hub.v1.AuthService/Register')) {
        // 服务端强制 MFA 时 Register 成功但不签发 full tokens
        return makeJsonResponse({});
      }
      if (url.endsWith('/verdor.hub.v1.AuthService/Login')) {
        return makeJsonResponse({
          mfaSetupRequired: true,
          mfaToken: 'mfa-enroll-after-register',
          mfaExpiresMs: String(currentNow + 600_000),
          availableMethods: ['MFA_METHOD_TOTP'],
        });
      }
      return makeJsonResponse({}, 404);
    });

    const service = new HubRpcService({
      fetchImpl: fetchMock as unknown as typeof globalThis.fetch,
      now: () => currentNow,
    });

    const res = await service.register('https://hub.example.com', 'new-owner', 'strong-pass-1');
    expect(res.status).toBe('mfa_enroll');
    expect(res.availableMethods).toEqual(['totp']);
    expect((await service.getSession()).status).toBe('mfa_enroll');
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
