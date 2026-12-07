import { describe, expect, it } from 'vitest';
import {
  CURVE25519_PUBKEY_BYTES,
  PubKeyMismatchError,
  RelayProtocolError,
  assertSafeHubControlUrl,
  base64ToBytes,
  bytesToBase64,
  formatPubKeyFingerprint,
  normalizeHubUrl,
  normalizePubKeyFingerprint,
  verifyTofuPubKey,
  type KnownDaemonRecord,
  type TofuStore,
} from '../../../src/shared/relay/index';

class MemoryTofuStore implements TofuStore {
  private readonly map = new Map<string, KnownDaemonRecord>();

  private key(hubUrl: string, daemonId: string): string {
    return `${hubUrl}::${daemonId}`;
  }

  get(hubUrl: string, daemonId: string): KnownDaemonRecord | null {
    return this.map.get(this.key(hubUrl, daemonId)) ?? null;
  }

  set(record: KnownDaemonRecord): void {
    this.map.set(this.key(record.hubUrl, record.daemonId), { ...record });
  }

  delete(hubUrl: string, daemonId: string): boolean {
    return this.map.delete(this.key(hubUrl, daemonId));
  }

  size(): number {
    return this.map.size;
  }
}

describe('relay/tofu', () => {
  it('formatPubKeyFingerprint matches Go/Rust SHA-256 prefix vector and validates 32-byte length', () => {
    // 与 VerdorCLI known_daemons.rs / VerdorDaemon noise_conn.go 严格一致：SHA-256([0u8; 32]) = 66687aad...
    expect(formatPubKeyFingerprint(new Uint8Array(CURVE25519_PUBKEY_BYTES))).toBe('6668-7AAD');

    // 与真实 Go flynn/noise 生成的测试静态公钥向量一致
    const goPub = Uint8Array.from(
      Buffer.from('7b4e909bbe7ffe44c465a220037d608ee35897d31ef972f07f74892cb0f73f13', 'hex'),
    );
    expect(formatPubKeyFingerprint(goPub)).toBe('D19B-F3F0');

    expect(() => formatPubKeyFingerprint(new Uint8Array(0))).toThrow(RelayProtocolError);
    expect(() => formatPubKeyFingerprint(new Uint8Array(31))).toThrow(RelayProtocolError);
    expect(() => formatPubKeyFingerprint(new Uint8Array(33))).toThrow(RelayProtocolError);
  });

  it('normalizePubKeyFingerprint accepts separators and rejects malformed values', () => {
    expect(normalizePubKeyFingerprint(' 6668:7aad ')).toBe('6668-7AAD');
    expect(normalizePubKeyFingerprint('d19b f3f0')).toBe('D19B-F3F0');
    expect(normalizePubKeyFingerprint('A1B2C3D4')).toBe('A1B2-C3D4');

    expect(() => normalizePubKeyFingerprint('1234')).toThrow(RelayProtocolError);
    expect(() => normalizePubKeyFingerprint('ZZZZ-1234')).toThrow(RelayProtocolError);
  });

  it('normalizeHubUrl normalizes scheme/host/trailing slashes and rejects invalid schemes', () => {
    expect(normalizeHubUrl('https://Hub.Example.COM/')).toBe('https://hub.example.com');
    expect(normalizeHubUrl('http://127.0.0.1:8080/hub///?a=1#frag')).toBe(
      'http://127.0.0.1:8080/hub',
    );
    expect(() => normalizeHubUrl('')).toThrow(RelayProtocolError);
    expect(() => normalizeHubUrl('ftp://hub.example.com')).toThrow(RelayProtocolError);
  });

  it('bytesToBase64 and base64ToBytes roundtrip arbitrary byte lengths', () => {
    for (const len of [0, 1, 2, 3, 4, 31, 32, 33, 127]) {
      const sample = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        sample[i] = (i * 37 + 13) & 0xff;
      }
      const encoded = bytesToBase64(sample);
      expect(encoded).toBe(Buffer.from(sample).toString('base64'));
      expect(base64ToBytes(encoded)).toEqual(sample);
    }

    expect(() => base64ToBytes('abc')).toThrow(RelayProtocolError);
    expect(() => base64ToBytes('!!!!')).toThrow(RelayProtocolError);
  });

  it('verifyTofuPubKey pins on first use, verifies matching key, and throws PubKeyMismatchError without overwriting', async () => {
    const store = new MemoryTofuStore();
    const keyA = new Uint8Array(32).fill(0x11);
    const keyB = new Uint8Array(32).fill(0x22);

    // 1. 首次静默钉扎
    const first = await verifyTofuPubKey(
      store,
      'https://Hub.Example.COM/',
      'daemon-1',
      keyA,
      1_700_000_000_000,
    );
    expect(first.status).toBe('pinned');
    expect(first.firstTimePinned).toBe(true);
    expect(first.record.hubUrl).toBe('https://hub.example.com');
    expect(first.record.daemonId).toBe('daemon-1');
    expect(first.record.fingerprint).toBe(formatPubKeyFingerprint(keyA));
    expect(first.record.pubKeyB64).toBe(bytesToBase64(keyA));
    expect(first.record.firstSeenMs).toBe(1_700_000_000_000);
    expect(first.record.lastVerifiedMs).toBe(1_700_000_000_000);

    // 2. 相同公钥再次验证通过并更新 lastVerifiedMs
    const second = await verifyTofuPubKey(
      store,
      'https://hub.example.com',
      'daemon-1',
      keyA,
      1_700_000_050_000,
    );
    expect(second.status).toBe('verified');
    expect(second.firstTimePinned).toBe(false);
    expect(second.record.firstSeenMs).toBe(1_700_000_000_000);
    expect(second.record.lastVerifiedMs).toBe(1_700_000_050_000);

    // 3. 公钥变更立即抛出 PubKeyMismatchError 且绝不覆写本地记录
    let caught: unknown;
    try {
      await verifyTofuPubKey(store, 'https://hub.example.com', 'daemon-1', keyB, 1_700_000_100_000);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(PubKeyMismatchError);
    const mismatch = caught as PubKeyMismatchError;
    expect(mismatch.code).toBe('PUBKEY_MISMATCH');
    expect(mismatch.daemonId).toBe('daemon-1');
    expect(mismatch.expectedFingerprint).toBe(formatPubKeyFingerprint(keyA));
    expect(mismatch.actualFingerprint).toBe(formatPubKeyFingerprint(keyB));
    expect(mismatch.expectedPubKeyB64).toBe(bytesToBase64(keyA));
    expect(mismatch.actualPubKeyB64).toBe(bytesToBase64(keyB));

    // 验证信任库未被覆盖
    const persisted = store.get('https://hub.example.com', 'daemon-1');
    expect(persisted?.pubKeyB64).toBe(bytesToBase64(keyA));
    expect(persisted?.lastVerifiedMs).toBe(1_700_000_050_000);

    // 4. 不同节点互相隔离
    const otherNode = await verifyTofuPubKey(store, 'https://hub.example.com', 'daemon-2', keyB);
    expect(otherNode.firstTimePinned).toBe(true);
    expect(store.size()).toBe(2);
  });

  it('assertSafeHubControlUrl allows https and loopback http, and blocks non-loopback http (P1.7)', () => {
    expect(assertSafeHubControlUrl('HTTPS://Hub.Example.COM/')).toBe('https://hub.example.com');
    expect(assertSafeHubControlUrl('http://127.0.0.1:8080/')).toBe('http://127.0.0.1:8080');
    expect(assertSafeHubControlUrl('http://localhost:9000/api/')).toBe('http://localhost:9000/api');
    expect(assertSafeHubControlUrl('http://[::1]:8080')).toBe('http://[::1]:8080');

    expect(() => assertSafeHubControlUrl('http://hub.example.com')).toThrow(
      expect.objectContaining({ code: 'INSECURE_HUB_URL' }),
    );
    expect(() => assertSafeHubControlUrl('http://192.168.1.10:8080')).toThrow(
      expect.objectContaining({ code: 'INSECURE_HUB_URL' }),
    );
    expect(() => assertSafeHubControlUrl('http://localhost.evil.com')).toThrow(
      expect.objectContaining({ code: 'INSECURE_HUB_URL' }),
    );
    expect(() => assertSafeHubControlUrl('ws://127.0.0.1:8080')).toThrow(
      expect.objectContaining({ code: 'INVALID_ARGUMENT' }),
    );
  });
});
