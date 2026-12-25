import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { VerdorDeepLinkEvent } from '../../../src/shared/contracts/apis/deep-link';
import type { DeviceRecord } from '../../../src/shared/types/connection';
import { DesktopMainLogger } from '../../../src/main/app/logger';
import {
  DeepLinkController,
  parseVerdorDeepLink,
} from '../../../src/main/protocol/deep-link';

const VALID_FP = 'a'.repeat(64);
const VALID_PAIR_CODE = 'vpair_Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56';

function makeMockDeviceRecord(overrides: Partial<DeviceRecord> = {}): DeviceRecord {
  return {
    deviceId: 'dmn_studio_01',
    daemonId: 'dmn_studio_01',
    isLocal: false,
    hostname: 'mac-studio',
    alias: 'Mac Studio',
    colorToken: 'lapis',
    autoConnect: false,
    routePolicy: 'inherit',
    allowBrowserCookieSync: false,
    status: 'connected',
    mode: 'remote',
    isLocalTransport: false,
    activeLinkKind: 'lan',
    transportLabel: '局域网直连',
    endpointAddress: '192.168.1.50:54321',
    latencyMs: 3,
    reconnecting: false,
    reconnectAttempt: 0,
    error: null,
    connectedAtUnixMs: Date.now(),
    lastSeenUnixMs: Date.now(),
    hubUrls: [],
    onlineInHub: false,
    directEndpoints: [{ kind: 'lan', addr: '192.168.1.50:54321' }],
    directAuthReady: true,
    handshake: null,
    harnesses: [],
    ...overrides,
  };
}

describe('deep-link LONG_TERM_TOKEN_RE 拦截 vdir_ 与 vhub_', () => {
  it('拒绝 URI 任意位置携带 vdir_ 或 vhub_ 长期令牌（含 URL 编码变体）', () => {
    const blockedUrls = [
      `verdor://direct/pair?id=dmn_1&fp=${VALID_FP}&addr=192.168.1.50:54321#vdir_longterm_secret_999`,
      `verdor://direct/pair?id=dmn_1&fp=${VALID_FP}&addr=192.168.1.50:54321&code=vdir_longterm_secret_999`,
      `verdor://direct/pair?id=dmn_1&fp=${VALID_FP}&addr=192.168.1.50:54321#vdir%5flongterm_secret`,
      `verdor://direct/pair?id=dmn_1&fp=${VALID_FP}&addr=192.168.1.50:54321&label=vdir_leak#${VALID_PAIR_CODE}`,
      `verdor://session/sess-1?node_id=vdir_injected_token`,
      `verdor://hub/pair?hub=https%3A%2F%2Fhub.example.com#vhub_longterm_secret_123`,
      `verdor://connect?mode=direct&endpoint=192.168.1.50:54321&label=vhub_secret`,
    ];

    for (const raw of blockedUrls) {
      const parsed = parseVerdorDeepLink(raw);
      expect(parsed.kind, `应拦截长期凭据 URI: ${raw}`).toBe('invalid');
      if (parsed.kind === 'invalid') {
        expect(parsed.code).toBe('long_term_secret_forbidden');
      }
    }
  });
});

describe('deep-link verdor://direct/pair 解析与 SSRF 过滤', () => {
  it('解析多网卡 addr 与 #fragment / ?code= 回退，过滤全部 SSRF 危险地址', () => {
    const rawUri =
      `verdor://direct/pair?id=dmn_studio_01&fp=${VALID_FP.toUpperCase()}` +
      '&addr=127.0.0.1:54321' +
      '&addr=169.254.169.254:54321' +
      '&addr=%5B::1%5D:54321' +
      '&addr=%5Bfe80::1%5D:54321' +
      '&addr=192.168.1.50:80' +
      '&addr=192.168.1.50:54321' +
      '&addr=100.64.0.10:54321' +
      `&label=Mac+Studio#${VALID_PAIR_CODE}`;

    const parsed = parseVerdorDeepLink(rawUri);
    expect(parsed).toEqual({
      kind: 'direct_pair',
      daemonId: 'dmn_studio_01',
      certSha256: VALID_FP,
      addrs: ['192.168.1.50:54321', '100.64.0.10:54321'],
      pairCode: VALID_PAIR_CODE,
      codePrefix: 'vpair_Ab12Cd••••',
      label: 'Mac Studio',
    });

    // 兼容 ?code= 回退
    const fallbackUri =
      `verdor://direct/pair?id=dmn_02&fp=${VALID_FP}&addr=10.0.0.8:7443&code=${VALID_PAIR_CODE}`;
    const fallbackParsed = parseVerdorDeepLink(fallbackUri);
    expect(fallbackParsed).toMatchObject({
      kind: 'direct_pair',
      daemonId: 'dmn_02',
      certSha256: VALID_FP,
      addrs: ['10.0.0.8:7443'],
      pairCode: VALID_PAIR_CODE,
      codePrefix: 'vpair_Ab12Cd••••',
    });

    // 全部地址均被 SSRF 拦截时必须拒绝
    const allUnsafe = parseVerdorDeepLink(
      `verdor://direct/pair?id=dmn_03&fp=${VALID_FP}&addr=127.0.0.1:7443&addr=169.254.169.254:7443#${VALID_PAIR_CODE}`,
    );
    expect(allUnsafe.kind).toBe('invalid');

    // 无效指纹或过短配对码被拒绝
    expect(
      parseVerdorDeepLink(
        `verdor://direct/pair?id=dmn_03&fp=deadbeef&addr=192.168.1.50:54321#${VALID_PAIR_CODE}`,
      ).kind,
    ).toBe('invalid');
    expect(
      parseVerdorDeepLink(
        `verdor://direct/pair?id=dmn_03&fp=${VALID_FP}&addr=192.168.1.50:54321#vpair_short`,
      ).kind,
    ).toBe('invalid');
  });
});

describe('DeepLinkController verdor://direct/pair 零明文暂存槽与单次消费', () => {
  it('绝不向渲染事件或 desktop.log 泄露明文 vpair_，支持单次确认消费、防重放、dismiss 与 TTL 过期', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-direct-pair-log-'));
    const logPath = path.join(tmpDir, 'desktop.log');
    const fileLogger = new DesktopMainLogger({ logFilePath: logPath });

    let nowMs = 1_000_000;
    const broadcasted: VerdorDeepLinkEvent[] = [];
    const confirmCalls: Array<{ uri: string; alias?: string }> = [];

    const controller = new DeepLinkController({
      logger: fileLogger,
      now: () => nowMs,
      pairSecretTtlMs: 60_000,
      isRendererReady: () => true,
      onBroadcast: (evt) => broadcasted.push(evt),
      onConfirmDirectPair: async (pairUri, alias) => {
        confirmCalls.push({ uri: pairUri, alias });
        return makeMockDeviceRecord({ alias: alias ?? 'Mac Studio' });
      },
    });

    const rawSecret1 = 'vpair_TopSecretDirectOneTimeToken_11223344';
    const rawSecret2 = 'vpair_DismissedDirectToken_55667788';
    const rawSecret3 = 'vpair_ExpiredDirectToken_99001122';

    try {
      // 1. 冷启动排队：事件绝不含明文 vpair_
      controller.handleRawUrl(
        `verdor://direct/pair?id=dmn_studio_01&fp=${VALID_FP}&addr=127.0.0.1:7443&addr=192.168.1.50:54321&label=LabBox#${rawSecret1}`,
      );
      expect(broadcasted).toHaveLength(0);
      expect(controller.getPendingDirectPairSecretCount()).toBe(1);

      const pending = controller.takePending();
      expect(pending).toHaveLength(1);
      expect(JSON.stringify(pending)).not.toContain(rawSecret1);
      const evt1 = pending[0];
      expect(evt1.kind).toBe('direct_pair');
      if (evt1.kind !== 'direct_pair') throw new Error('expected direct_pair');
      expect(evt1.addrs).toEqual(['192.168.1.50:54321']);
      expect(evt1.codePrefix).toMatch(/^vpair_.+••••$/);

      // 2. confirmDirectPair 单次消费并立即销毁槽位（二次调用拒绝）
      const device = await controller.confirmDirectPair(evt1.requestId, 'Office Studio');
      expect(device.alias).toBe('Office Studio');
      expect(confirmCalls).toHaveLength(1);
      expect(confirmCalls[0]?.alias).toBe('Office Studio');
      expect(confirmCalls[0]?.uri).toContain(`#${rawSecret1}`);
      expect(confirmCalls[0]?.uri).toContain('addr=192.168.1.50%3A54321');
      expect(confirmCalls[0]?.uri).not.toContain('127.0.0.1');
      expect(controller.getPendingDirectPairSecretCount()).toBe(0);

      await expect(controller.confirmDirectPair(evt1.requestId)).rejects.toThrow(/失效|已处理/);

      // 3. 热唤醒推送 + dismiss 销毁槽位
      controller.handleRawUrl(
        `verdor://direct/pair?id=dmn_studio_02&fp=${VALID_FP}&addr=10.0.0.9:54321#${rawSecret2}`,
      );
      expect(broadcasted).toHaveLength(1);
      expect(JSON.stringify(broadcasted)).not.toContain(rawSecret2);
      const evt2 = broadcasted[0];
      expect(evt2.kind).toBe('direct_pair');
      if (evt2.kind !== 'direct_pair') throw new Error('expected direct_pair');
      controller.dismiss(evt2.requestId);
      expect(controller.getPendingDirectPairSecretCount()).toBe(0);
      await expect(controller.confirmDirectPair(evt2.requestId)).rejects.toThrow(/失效|已处理/);

      // 4. TTL 过期自动清零拒绝
      controller.handleRawUrl(
        `verdor://direct/pair?id=dmn_studio_03&fp=${VALID_FP}&addr=10.0.0.10:54321#${rawSecret3}`,
      );
      const evt3 = broadcasted[1];
      if (!evt3 || evt3.kind !== 'direct_pair') throw new Error('expected direct_pair');
      nowMs += 61_000;
      await expect(controller.confirmDirectPair(evt3.requestId)).rejects.toThrow(/失效|过期/);
      expect(controller.getPendingDirectPairSecretCount()).toBe(0);

      // 5. 断言 desktop.log 零明文 vpair_ 泄露
      const logContent = fs.readFileSync(logPath, 'utf8');
      expect(logContent).not.toContain(rawSecret1);
      expect(logContent).not.toContain(rawSecret2);
      expect(logContent).not.toContain(rawSecret3);
    } finally {
      controller.dispose();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
