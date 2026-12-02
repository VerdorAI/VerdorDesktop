import crypto from 'node:crypto';
import type tls from 'node:tls';
import { describe, expect, it } from 'vitest';
import {
  isValidSha256Hex,
  normalizeSha256Hex,
  parseHostPort,
  verifyPeerCertificateFingerprint,
} from '../../../src/main/transport/direct-tls';
import {
  dialHubE2eeTransport,
  HUB_E2EE_NOT_IMPLEMENTED,
  HubE2eeNotImplementedError,
} from '../../../src/main/transport/hub-e2ee';

function makeMockCert(raw: Buffer): tls.PeerCertificate {
  return {
    raw,
    subject: { CN: 'zephyr-daemon' },
    issuer: { CN: 'zephyr-daemon' },
    valid_from: 'Jan  1 00:00:00 2026 GMT',
    valid_to: 'Jan  1 00:00:00 2027 GMT',
    fingerprint: '',
    fingerprint256: '',
    fingerprint512: '',
    serialNumber: '01',
    subjectaltname: 'DNS:localhost',
  } as unknown as tls.PeerCertificate;
}

describe('main/transport/direct-tls certificate SHA-256 pinning', () => {
  it('normalizes SHA-256 fingerprints across case, colons, whitespace, and sha256: prefix', () => {
    const rawHex = '0123456789abcdef'.repeat(4);
    const colonUpper = rawHex
      .toUpperCase()
      .match(/.{2}/g)!
      .join(':');

    expect(normalizeSha256Hex(colonUpper)).toBe(rawHex);
    expect(normalizeSha256Hex(`  sha256:${colonUpper}  `)).toBe(rawHex);
    expect(normalizeSha256Hex(`SHA-256=${rawHex.slice(0, 32)} ${rawHex.slice(32)}`)).toBe(rawHex);
    expect(isValidSha256Hex(normalizeSha256Hex(colonUpper))).toBe(true);
    expect(isValidSha256Hex('abcd')).toBe(false);
    expect(isValidSha256Hex('g'.repeat(64))).toBe(false);
  });

  it('accepts a peer certificate whose DER SHA-256 matches the pinned fingerprint', () => {
    const mockDer = Buffer.from('mock-zephyr-leaf-certificate-der-payload', 'utf8');
    const expectedHex = crypto.createHash('sha256').update(mockDer).digest('hex');
    const colonFormatted = expectedHex
      .toUpperCase()
      .match(/.{2}/g)!
      .join(':');

    const cert = makeMockCert(mockDer);
    expect(verifyPeerCertificateFingerprint(cert, expectedHex)).toBeUndefined();
    expect(verifyPeerCertificateFingerprint(cert, `SHA256:${colonFormatted}`)).toBeUndefined();
  });

  it('rejects mismatched fingerprints, missing DER bytes, and malformed expected hashes', () => {
    const mockDer = Buffer.from('mock-zephyr-leaf-certificate-der-payload', 'utf8');
    const actualHex = crypto.createHash('sha256').update(mockDer).digest('hex');
    // Flip last hex char to simulate single-bit / cert mismatch
    const wrongHex = `${actualHex.slice(0, 63)}${actualHex.endsWith('0') ? '1' : '0'}`;

    const cert = makeMockCert(mockDer);
    const mismatchErr = verifyPeerCertificateFingerprint(cert, wrongHex);
    expect(mismatchErr).toBeInstanceOf(Error);
    expect(mismatchErr?.message).toMatch(/fingerprint mismatch/i);

    const emptyCertErr = verifyPeerCertificateFingerprint(makeMockCert(Buffer.alloc(0)), actualHex);
    expect(emptyCertErr).toBeInstanceOf(Error);
    expect(emptyCertErr?.message).toMatch(/missing raw DER/i);

    const malformedErr = verifyPeerCertificateFingerprint(cert, 'not-a-valid-sha256');
    expect(malformedErr).toBeInstanceOf(Error);
    expect(malformedErr?.message).toMatch(/Invalid expected TLS SHA-256/i);
  });

  it('parses IPv4, hostname, and IPv6 host:port addresses strictly', () => {
    expect(parseHostPort('100.64.0.2:7443')).toEqual({ host: '100.64.0.2', port: 7443 });
    expect(parseHostPort('daemon.zephyr.local:443')).toEqual({
      host: 'daemon.zephyr.local',
      port: 443,
    });
    expect(parseHostPort('[::1]:7443')).toEqual({ host: '::1', port: 7443 });

    expect(() => parseHostPort('')).toThrow();
    expect(() => parseHostPort('127.0.0.1')).toThrow();
    expect(() => parseHostPort('127.0.0.1:0')).toThrow();
    expect(() => parseHostPort('127.0.0.1:70000')).toThrow();
    expect(() => parseHostPort('[::1]7443')).toThrow();
  });

  it('exposes reserved Hub E2EE transport with explicit HUB_E2EE_NOT_IMPLEMENTED error code', async () => {
    await expect(
      dialHubE2eeTransport({
        transport: 'hub_zk_relay',
        hubUrl: 'wss://hub.example.com',
        nodeId: 'node-studio-01',
      }),
    ).rejects.toMatchObject({
      name: 'HubE2eeNotImplementedError',
      code: HUB_E2EE_NOT_IMPLEMENTED,
    });

    const err = new HubE2eeNotImplementedError('node-1');
    expect(err.code).toBe(HUB_E2EE_NOT_IMPLEMENTED);
  });
});
