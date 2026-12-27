import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  buildDiagnosticArchiveFileName,
  buildZipArchive,
  computeCrc32,
  filterDiagnosticLogLinesSince,
  normalizeZipEntryName,
  resolveSinceUnixMs,
  sanitizeDiagnosticText,
  sanitizeDiagnosticValue,
  tailTruncateUtf8OnLineBoundary,
} from '../../../src/shared/diagnostics';

interface ParsedZipEntry {
  readonly name: string;
  readonly method: number;
  readonly crc32: number;
  readonly content: string;
}

function parseZipEntries(zip: Uint8Array): ParsedZipEntry[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const decoder = new TextDecoder('utf-8');
  const results: ParsedZipEntry[] = [];
  let offset = 0;

  while (offset + 4 <= zip.byteLength && view.getUint32(offset, true) === 0x04034b50) {
    const flags = view.getUint16(offset + 6, true);
    expect(flags & 0x0800).toBe(0x0800);
    const method = view.getUint16(offset + 8, true);
    const crc32 = view.getUint32(offset + 14, true);
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const name = decoder.decode(zip.subarray(nameStart, nameStart + nameLen));
    const dataStart = nameStart + nameLen + extraLen;
    const payload = zip.subarray(dataStart, dataStart + compSize);
    const raw = method === 8 ? new Uint8Array(zlib.inflateRawSync(payload)) : payload;
    expect(computeCrc32(raw)).toBe(crc32);
    results.push({ name, method, crc32, content: decoder.decode(raw) });
    offset = dataStart + compSize;
  }

  // 确认 Central Directory 与 EOCD 签名完整存在。
  expect(view.getUint32(offset, true)).toBe(0x02014b50);
  expect(view.getUint32(zip.byteLength - 22, true)).toBe(0x06054b50);
  return results;
}

describe('diagnostics shared redaction, time filtering and zip archiver', () => {
  it('redacts secrets, emails and home paths idempotently with accurate counts', () => {
    const raw = [
      'Authorization: Bearer sk-ant-oat01-SECRET_ALPHA',
      'Cookie: sid=cookie_secret_99',
      'relay=vhubn_token123456789 pair=verdor://hub/pair?hub=https://hub.verdor.dev&code=PAIR7788',
      'proxy=https://bob:pass1234@proxy.local:8080/v1',
      'jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sigABCDEF123456',
      '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcw\n-----END PRIVATE KEY-----',
      'email=alice@company.com access_token=tok_abc refresh_token=tok_xyz',
      'unix=/Users/xiaolfeng/.verdor/desktop/logs/desktop.log win=C:\\Users\\xiaolfeng\\.verdor\\a.log',
    ].join('\n');

    const first = sanitizeDiagnosticText(raw, {
      maskHomeDir: true,
      homeDirs: ['/Users/xiaolfeng'],
    });
    expect(first.redactionCount).toBeGreaterThan(0);

    for (const leaked of [
      'SECRET_ALPHA',
      'cookie_secret_99',
      'vhubn_token123456789',
      'PAIR7788',
      'pass1234',
      'eyJhbGciOiJIUzI1NiJ9',
      'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcw',
      'alice@company.com',
      'tok_abc',
      'tok_xyz',
      '/Users/xiaolfeng',
      'C:\\Users\\xiaolfeng',
    ]) {
      expect(first.text).not.toContain(leaked);
    }

    expect(first.text).toContain('a***@company.com');
    expect(first.text).toContain('~/.verdor/desktop/logs/desktop.log');
    expect(first.text).toContain('~\\.verdor\\a.log');

    const second = sanitizeDiagnosticText(first.text, {
      maskHomeDir: true,
      homeDirs: ['/Users/xiaolfeng'],
    });
    expect(second.text).toBe(first.text);
    expect(second.redactionCount).toBe(0);
  });

  it('redacts extended proxy URL protocols and single-token userinfo idempotently', () => {
    const raw = [
      'socks4a=socks4a://singleToken@proxy.internal:1080',
      'socks4=socks4://tok2@10.0.0.1:1080',
      'socks5h=socks5h://alice:s3cr3t@127.0.0.1:1081',
      'bridge=http://vprx:0123456789abcdef0123456789abcdef@127.0.0.1:12345',
      'ws=wss://relayToken@hub.verdor.dev/bridge',
    ].join('\n');

    const first = sanitizeDiagnosticText(raw);
    expect(first.redactionCount).toBe(5);
    expect(first.text).toContain('socks4a://[REDACTED]@proxy.internal:1080');
    expect(first.text).toContain('socks4://[REDACTED]@10.0.0.1:1080');
    expect(first.text).toContain('socks5h://[REDACTED]@127.0.0.1:1081');
    expect(first.text).toContain('http://[REDACTED]@127.0.0.1:12345');
    expect(first.text).toContain('wss://[REDACTED]@hub.verdor.dev/bridge');
    for (const leaked of ['singleToken', 'tok2', 's3cr3t', '0123456789abcdef']) {
      expect(first.text).not.toContain(leaked);
    }

    const second = sanitizeDiagnosticText(first.text);
    expect(second.text).toBe(first.text);
    expect(second.redactionCount).toBe(0);
  });

  it('redacts URL userinfo containing @ in password idempotently without eating adjacent emails', () => {
    const raw = [
      'proxy=http://alice:P@ssw0rd!@proxy.corp:8080/v1',
      'multi=https://bob:a@b@c@10.0.0.9:3128/api?ok=1',
      'url=https://verdor.dev/docs email=alice@company.com',
    ].join('\n');

    const first = sanitizeDiagnosticText(raw);
    expect(first.text).toContain('proxy=http://[REDACTED]@proxy.corp:8080/v1');
    expect(first.text).toContain('multi=https://[REDACTED]@10.0.0.9:3128/api?ok=1');
    expect(first.text).toContain('url=https://verdor.dev/docs email=a***@company.com');
    for (const leaked of ['alice:P', 'ssw0rd!', 'a@b@c', 'alice@company.com']) {
      expect(first.text).not.toContain(leaked);
    }

    const second = sanitizeDiagnosticText(first.text);
    expect(second.text).toBe(first.text);
    expect(second.redactionCount).toBe(0);
  });

  it('deep-redacts sensitive object keys in diagnostics JSON without mutating input', () => {
    const input = {
      path: '/Users/xiaolfeng/.verdor/daemon',
      nested: { authToken: 'super-secret-value', safe: 'ok' },
    };
    const res = sanitizeDiagnosticValue(input, {
      maskHomeDir: true,
      homeDirs: ['/Users/xiaolfeng'],
    });
    expect(res.value.path).toBe('~/.verdor/daemon');
    expect(res.value.nested.authToken).toBe('[REDACTED]');
    expect(res.value.nested.safe).toBe('ok');
    expect(input.nested.authToken).toBe('super-secret-value');
  });

  it('filters timestamped log lines while preserving multiline stack frames and line boundaries', () => {
    const baseMs = Date.parse('2026-12-21T12:00:00.000Z');
    expect(resolveSinceUnixMs('1h', baseMs)).toBe(baseMs - 3_600_000);
    expect(resolveSinceUnixMs('24h', baseMs)).toBe(baseMs - 86_400_000);
    expect(resolveSinceUnixMs('all', baseMs)).toBe(0);

    const sample = [
      '[2026-12-20T10:00:00.000Z] [INFO] [app] old message',
      '    at oldStack (old.ts:1)',
      '[2026-12-21T11:30:00.000Z] [ERROR] [app] recent failure',
      '    at recentStack (new.ts:42)',
      'time=2026-12-21T11:45:00.000Z level=WARN msg="daemon warn"',
    ].join('\n');

    const filtered = filterDiagnosticLogLinesSince(sample, resolveSinceUnixMs('1h', baseMs));
    expect(filtered).not.toContain('old message');
    expect(filtered).not.toContain('oldStack');
    expect(filtered).toContain('recent failure');
    expect(filtered).toContain('recentStack');
    expect(filtered).toContain('daemon warn');

    const longUtf8 = `${'幽篁日志行-0123456789\n'.repeat(30)}FINAL_LINE\n`;
    const truncated = tailTruncateUtf8OnLineBoundary(longUtf8, 120);
    expect(truncated.truncated).toBe(true);
    expect(truncated.text).toContain('FINAL_LINE');
    expect(truncated.text).not.toContain('\uFFFD');
  });

  it('builds valid DEFLATE and STORE zip archives and rejects unsafe entry paths', async () => {
    const repetitive = 'time=2026-12-21T12:00:00Z level=INFO msg="verdor log line"\n'.repeat(40);
    const zip = await buildZipArchive(
      [
        { name: 'manifest.json', data: '{"schemaVersion":1}\n' },
        { name: 'daemon/daemon.log', data: repetitive },
        { name: 'desktop/中文说明.txt', data: '幽篁诊断日志' },
      ],
      { deflateRaw: (buf) => new Uint8Array(zlib.deflateRawSync(buf, { level: 6 })) },
    );

    const parsed = parseZipEntries(zip);
    expect(parsed.map((p) => p.name)).toEqual([
      'manifest.json',
      'daemon/daemon.log',
      'desktop/中文说明.txt',
    ]);
    expect(parsed[1]!.method).toBe(8);
    expect(parsed[1]!.content).toBe(repetitive);
    expect(parsed[2]!.content).toBe('幽篁诊断日志');

    expect(() => normalizeZipEntryName('../escape.txt')).toThrow();
    expect(() => normalizeZipEntryName('/etc/passwd')).toThrow();
    expect(() => normalizeZipEntryName('a\\b.txt')).toThrow();
    expect(buildDiagnosticArchiveFileName(new Date(2026, 11, 21, 9, 5, 3))).toBe(
      'verdor-logs-20261221-090503.zip',
    );
  });
});
