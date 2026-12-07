import { describe, expect, it } from 'vitest';
import {
  HUB_PAIRING_CODE_PREFIX,
  parseHubPairingInput,
  RelayProtocolError,
} from '../../../src/shared/relay';

describe('shared/relay/pairing parseHubPairingInput', () => {
  it('parses https pairing links and normalizes host, port, and trailing slash', () => {
    const res1 = parseHubPairingInput('https://Hub.Example.COM/#vhubp_abc123_XYZ-9');
    expect(res1).toEqual({
      hubUrl: 'https://hub.example.com',
      pairingCode: 'vhubp_abc123_XYZ-9',
    });

    const res2 = parseHubPairingInput('  https://hub.example.com:8443/sub/#vhubp_token_42  ');
    expect(res2).toEqual({
      hubUrl: 'https://hub.example.com:8443/sub',
      pairingCode: 'vhubp_token_42',
    });
  });

  it('allows loopback http:// (localhost, 127.0.0.1, [::1]) and rejects non-loopback http://', () => {
    expect(parseHubPairingInput('http://localhost:8787/#vhubp_local1')).toEqual({
      hubUrl: 'http://localhost:8787',
      pairingCode: 'vhubp_local1',
    });
    expect(parseHubPairingInput('http://127.0.0.1:8787#vhubp_local2')).toEqual({
      hubUrl: 'http://127.0.0.1:8787',
      pairingCode: 'vhubp_local2',
    });
    expect(parseHubPairingInput('http://[::1]:8787/#vhubp_local3')).toEqual({
      hubUrl: 'http://[::1]:8787',
      pairingCode: 'vhubp_local3',
    });

    expect(() => parseHubPairingInput('http://hub.example.com/#vhubp_secret')).toThrowError(
      RelayProtocolError,
    );
    try {
      parseHubPairingInput('http://192.168.1.20:8787/#vhubp_secret_value_should_not_leak');
    } catch (err) {
      expect(err).toBeInstanceOf(RelayProtocolError);
      expect((err as RelayProtocolError).code).toBe('INSECURE_HUB_URL');
      expect((err as Error).message).not.toContain('vhubp_secret_value_should_not_leak');
    }
  });

  it('supports bare vhubp_ pairing codes when paired with a safe fallbackHubUrl', () => {
    const res = parseHubPairingInput('vhubp_manual_key_99', 'https://Hub.Example.COM/');
    expect(res).toEqual({
      hubUrl: 'https://hub.example.com',
      pairingCode: 'vhubp_manual_key_99',
    });

    expect(() => parseHubPairingInput('vhubp_manual_key_99')).toThrowError(RelayProtocolError);
    expect(() =>
      parseHubPairingInput('vhubp_manual_key_99', 'http://10.0.0.5:8787'),
    ).toThrowError(RelayProtocolError);
  });

  it('rejects empty inputs, missing fragment, wrong prefix, userinfo, and never leaks secret', () => {
    expect(() => parseHubPairingInput('   ')).toThrowError(RelayProtocolError);
    expect(() => parseHubPairingInput('https://hub.example.com/')).toThrowError(RelayProtocolError);
    expect(() => parseHubPairingInput('https://hub.example.com/#wrong_prefix')).toThrowError(
      RelayProtocolError,
    );
    expect(() =>
      parseHubPairingInput(`https://hub.example.com/#${HUB_PAIRING_CODE_PREFIX}`),
    ).toThrowError(RelayProtocolError);
    expect(() =>
      parseHubPairingInput('https://user:pass@hub.example.com/#vhubp_abc123'),
    ).toThrowError(RelayProtocolError);
    expect(() =>
      parseHubPairingInput('invalid_key', 'https://hub.example.com'),
    ).toThrowError(RelayProtocolError);

    try {
      parseHubPairingInput('https://hub.example.com/#vhubp_bad$char');
    } catch (err) {
      expect(err).toBeInstanceOf(RelayProtocolError);
      expect((err as Error).message).not.toContain('vhubp_bad$char');
    }
  });
});
