import { describe, expect, it } from 'vitest';
import {
  HUB_PAIRING_CODE_PREFIX,
  parseHubPairingInput,
  RelayProtocolError,
} from '../../../src/shared/relay';

describe('shared/relay/pairing parseHubPairingInput', () => {
  it('parses https daemon pairing links and normalizes host, port, and trailing slash', () => {
    const res1 = parseHubPairingInput('https://Hub.Example.COM/#vhubn_abc123_XYZ-9');
    expect(res1).toEqual({
      hubUrl: 'https://hub.example.com',
      pairingCode: 'vhubn_abc123_XYZ-9',
    });

    const res2 = parseHubPairingInput('  https://hub.example.com:8443/sub/#vhubn_token_42  ');
    expect(res2).toEqual({
      hubUrl: 'https://hub.example.com:8443/sub',
      pairingCode: 'vhubn_token_42',
    });
  });

  it('allows loopback http:// (localhost, 127.0.0.1, [::1]) and rejects non-loopback http://', () => {
    expect(parseHubPairingInput('http://localhost:8787/#vhubn_local1')).toEqual({
      hubUrl: 'http://localhost:8787',
      pairingCode: 'vhubn_local1',
    });
    expect(parseHubPairingInput('http://127.0.0.1:8787#vhubn_local2')).toEqual({
      hubUrl: 'http://127.0.0.1:8787',
      pairingCode: 'vhubn_local2',
    });
    expect(parseHubPairingInput('http://[::1]:8787/#vhubn_local3')).toEqual({
      hubUrl: 'http://[::1]:8787',
      pairingCode: 'vhubn_local3',
    });

    expect(() => parseHubPairingInput('http://hub.example.com/#vhubn_secret')).toThrowError(
      RelayProtocolError,
    );
    try {
      parseHubPairingInput('http://192.168.1.20:8787/#vhubn_secret_value_should_not_leak');
    } catch (err) {
      expect(err).toBeInstanceOf(RelayProtocolError);
      expect((err as RelayProtocolError).code).toBe('INSECURE_HUB_URL');
      expect((err as Error).message).not.toContain('vhubn_secret_value_should_not_leak');
    }
  });

  it('supports bare vhubn_ pairing codes when paired with a safe fallbackHubUrl', () => {
    const res = parseHubPairingInput('vhubn_manual_key_99', 'https://Hub.Example.COM/');
    expect(res).toEqual({
      hubUrl: 'https://hub.example.com',
      pairingCode: 'vhubn_manual_key_99',
    });

    expect(() => parseHubPairingInput('vhubn_manual_key_99')).toThrowError(RelayProtocolError);
    expect(() =>
      parseHubPairingInput('vhubn_manual_key_99', 'http://10.0.0.5:8787'),
    ).toThrowError(RelayProtocolError);
  });

  it('rejects empty inputs, missing fragment, wrong prefix, userinfo, and never leaks secret', () => {
    expect(() => parseHubPairingInput('   ')).toThrowError(RelayProtocolError);
    expect(() => parseHubPairingInput('https://hub.example.com/')).toThrowError(RelayProtocolError);
    expect(() => parseHubPairingInput('https://hub.example.com/#vhubp_legacy')).toThrowError(
      RelayProtocolError,
    );
    expect(() =>
      parseHubPairingInput(`https://hub.example.com/#${HUB_PAIRING_CODE_PREFIX}`),
    ).toThrowError(RelayProtocolError);
    expect(() =>
      parseHubPairingInput('https://user:pass@hub.example.com/#vhubn_abc123'),
    ).toThrowError(RelayProtocolError);
    expect(() =>
      parseHubPairingInput('invalid_key', 'https://hub.example.com'),
    ).toThrowError(RelayProtocolError);

    try {
      parseHubPairingInput('https://hub.example.com/#vhubn_bad$char');
    } catch (err) {
      expect(err).toBeInstanceOf(RelayProtocolError);
      expect((err as Error).message).not.toContain('vhubn_bad$char');
    }
  });

  it('supports verdor://hub/pair magic URLs with fragment or ?code= fallback and blocks unsafe inputs', () => {
    expect(
      parseHubPairingInput(
        'verdor://hub/pair?hub=https%3A%2F%2FHub.Example.COM%2F#vhubn_magic_1234',
      ),
    ).toEqual({
      hubUrl: 'https://hub.example.com',
      pairingCode: 'vhubn_magic_1234',
    });

    expect(
      parseHubPairingInput(
        'VERDOR://HUB/pair?hub=http%3A%2F%2F127.0.0.1%3A8787&code=vhubn_fallback_99',
      ),
    ).toEqual({
      hubUrl: 'http://127.0.0.1:8787',
      pairingCode: 'vhubn_fallback_99',
    });

    expect(() =>
      parseHubPairingInput('verdor://hub/pair?hub=http%3A%2F%2Fhub.example.com#vhubn_secret_123'),
    ).toThrowError(RelayProtocolError);
    expect(() =>
      parseHubPairingInput('verdor://user:pass@hub/pair?hub=https%3A%2F%2Fhub.example.com#vhubn_123456'),
    ).toThrowError(RelayProtocolError);
    expect(() =>
      parseHubPairingInput('verdor://hub:443/pair?hub=https%3A%2F%2Fhub.example.com#vhubn_123456'),
    ).toThrowError(RelayProtocolError);
    expect(() =>
      parseHubPairingInput('verdor://hub/other?hub=https%3A%2F%2Fhub.example.com#vhubn_123456'),
    ).toThrowError(RelayProtocolError);
  });
});
