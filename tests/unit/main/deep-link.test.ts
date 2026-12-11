import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { VerdorDeepLinkEvent } from '../../../src/shared/contracts/apis/deep-link';
import type { HubSessionSummary } from '../../../src/shared/contracts/apis/hub';
import { DesktopMainLogger } from '../../../src/main/app/logger';
import {
  DeepLinkController,
  extractVerdorDeepLinkFromArgv,
  parseVerdorDeepLink,
  registerDeepLinkProtocolClient,
  VERDOR_DEEP_LINK_MAX_BYTES,
  VERDOR_DEEP_LINK_SCHEME,
  VERDOR_OAUTH_CALLBACK_URI,
} from '../../../src/main/protocol/deep-link';
import { HubRpcService } from '../../../src/main/rpc/services/hub.service';

describe('main/protocol/deep-link parseVerdorDeepLink', () => {
  it('parses all 6 allowlisted verdor:// routes cleanly', () => {
    expect(
      parseVerdorDeepLink('verdor://oauth/callback?code=vhuba_secretCode1234&state=st_abc12345'),
    ).toEqual({
      kind: 'oauth_callback',
      code: 'vhuba_secretCode1234',
      state: 'st_abc12345',
    });

    expect(
      parseVerdorDeepLink(
        'verdor://hub/pair?hub=https%3A%2F%2FHub.Example.COM&label=Mac+Studio#vhubn_Ab12Cd34Ef56',
      ),
    ).toEqual({
      kind: 'hub_pair',
      hubUrl: 'https://hub.example.com',
      pairingCode: 'vhubn_Ab12Cd34Ef56',
      codePrefix: 'vhubn_Ab••••',
      label: 'Mac Studio',
    });

    // Fragment 截断回退读取 ?code=vhubn_...
    expect(
      parseVerdorDeepLink(
        'verdor://hub/pair?hub=http%3A%2F%2F127.0.0.1%3A8787&code=vhubn_FallbackCode99',
      ),
    ).toMatchObject({
      kind: 'hub_pair',
      hubUrl: 'http://127.0.0.1:8787',
      pairingCode: 'vhubn_FallbackCode99',
    });

    expect(
      parseVerdorDeepLink('verdor://hub/login?hub=https%3A%2F%2Fhub.example.com%2F'),
    ).toEqual({
      kind: 'hub_login',
      hubUrl: 'https://hub.example.com',
    });

    expect(
      parseVerdorDeepLink(
        'verdor://connect?mode=direct&endpoint=10.0.0.8%3A7443&fingerprint=AA:BB:CC:DD:EE:FF&label=GPU+Box',
      ),
    ).toEqual({
      kind: 'connect',
      mode: 'direct',
      endpoint: '10.0.0.8:7443',
      fingerprint: 'AA:BB:CC:DD:EE:FF',
      label: 'GPU Box',
    });

    expect(
      parseVerdorDeepLink('verdor://session/sess-01?node_id=node-a&approval_id=apr-99'),
    ).toEqual({
      kind: 'session',
      sessionId: 'sess-01',
      nodeId: 'node-a',
      approvalId: 'apr-99',
    });

    expect(
      parseVerdorDeepLink('verdor://artifact/art-77?session_id=sess-01&node_id=node-a'),
    ).toEqual({
      kind: 'artifact',
      artifactId: 'art-77',
      sessionId: 'sess-01',
      nodeId: 'node-a',
    });
  });

  it('rejects oversized, malformed, traversal, userinfo, insecure http, long-term tokens, and plugin scheme', () => {
    const oversized = `verdor://session/${'a'.repeat(VERDOR_DEEP_LINK_MAX_BYTES)}`;
    const invalidInputs = [
      oversized,
      'verdor-plugin://demo/index.html',
      'https://hub.example.com/#vhubn_12345678',
      'verdor://session/sess-1\nINJECT',
      'verdor://session/sess-1\\..\\etc',
      'verdor://session/../secret',
      'verdor://session/%2e%2e/secret',
      'verdor://user:pass@hub/login?hub=https%3A%2F%2Fhub.example.com',
      'verdor://hub/pair?hub=http%3A%2F%2Fhub.example.com#vhubn_Ab12Cd34Ef56',
      'verdor://hub/pair?hub=https%3A%2F%2Fhub.example.com#vhub_longterm_secret_token_999',
      'verdor://oauth/callback?code=vhub%5fencoded_longterm_token&state=st_12345',
      'verdor://session/vhub_longterm_in_path',
      'verdor://hub/login?hub=https%3A%2F%2Fhub.example.com&token=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature12345',
      'verdor://oauth/callback?code=bad%20quote%22&state=st_12345',
      'verdor://oauth/callback?error=access_denied',
      'verdor://oauth/callback?code=vhuba_valid12345&state=st_12345#frag',
      'verdor://unknown/action',
      'verdor://connect?mode=direct&endpoint=http%3A%2F%2Fpublic.example.com',
      'verdor://connect?mode=direct&endpoint=10.0.0.1:99999',
      'verdor://connect?mode=hub',
    ];

    for (const raw of invalidInputs) {
      const parsed = parseVerdorDeepLink(raw);
      expect(parsed.kind, `expected invalid for: ${raw.slice(0, 80)}`).toBe('invalid');
    }
  });
});

describe('main/protocol/deep-link argv, protocol registration & DeepLinkController', () => {
  it('extracts verdor:// URI from argv while ignoring CLI flags and registers only verdor scheme', () => {
    expect(
      extractVerdorDeepLinkFromArgv([
        '/Applications/Verdor.app/Contents/MacOS/Verdor',
        '--flag=verdor://hub/login',
        'verdor://session/sess-42',
      ]),
    ).toBe('verdor://session/sess-42');
    expect(extractVerdorDeepLinkFromArgv(['verdor', '--inspect'])).toBeNull();

    const setAsDefaultProtocolClient = vi.fn(() => true);
    expect(
      registerDeepLinkProtocolClient({ setAsDefaultProtocolClient }, ['electron', 'dist/main/index.cjs'], '/bin/electron', true),
    ).toBe(true);
    expect(setAsDefaultProtocolClient).toHaveBeenCalledWith(
      VERDOR_DEEP_LINK_SCHEME,
      '/bin/electron',
      [path.resolve('dist/main/index.cjs')],
    );

    setAsDefaultProtocolClient.mockClear();
    expect(registerDeepLinkProtocolClient({ setAsDefaultProtocolClient }, ['Verdor'], '/bin/Verdor', false)).toBe(true);
    expect(setAsDefaultProtocolClient).toHaveBeenCalledWith('verdor');
  });

  it('queues cold-start events, keeps vhubn_ out of IPC & desktop.log, and wipes secrets on confirm/dismiss', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-deeplink-log-'));
    const logPath = path.join(tmpDir, 'desktop.log');
    const fileLogger = new DesktopMainLogger({ logFilePath: logPath });

    const broadcasted: VerdorDeepLinkEvent[] = [];
    const confirmCalls: Array<{ hubUrl: string; pairingCode: string; clientName?: string }> = [];
    const focusSpy = vi.fn();

    const mockSummary: HubSessionSummary = {
      paired: true,
      status: 'paired',
      authMode: 'daemon_token',
      hubUrl: 'https://hub.example.com',
      grantId: 'tok-1',
      clientName: 'Studio',
      profile: { userId: 'u1', username: 'owner', role: 'owner' },
      expiredReason: null,
      persistedInSecureStorage: true,
    };

    const controller = new DeepLinkController({
      logger: fileLogger,
      onFocusWindow: focusSpy,
      isRendererReady: () => true,
      onBroadcast: (evt) => broadcasted.push(evt),
      onConfirmHubPair: async (hubUrl, pairingCode, clientName) => {
        confirmCalls.push({ hubUrl, pairingCode, clientName });
        return mockSummary;
      },
    });

    const rawSecretCode = 'vhubn_TopSecretPairValue_99887766';
    const rawOAuthCode = 'vhuba_TopSecretAuthCode_11223344';

    // 1. 冷启动尚未 takePending：先入队不丢失，且队列事件零明文
    controller.handleRawUrl(
      `verdor://hub/pair?hub=https%3A%2F%2Fhub.example.com&label=Studio#${rawSecretCode}`,
    );
    expect(broadcasted).toHaveLength(0);
    expect(controller.getPendingPairSecretCount()).toBe(1);

    const pending = controller.takePending();
    expect(pending).toHaveLength(1);
    expect(JSON.stringify(pending)).not.toContain(rawSecretCode);
    const pairEvent = pending[0];
    expect(pairEvent.kind).toBe('hub_pair');
    if (pairEvent.kind !== 'hub_pair') throw new Error('expected hub_pair');

    // 2. 用户确认后主进程直接兑牌并即刻清空暂存槽（防重放）
    const res = await controller.confirmHubPair(pairEvent.requestId);
    expect(res.hubUrl).toBe('https://hub.example.com');
    expect(confirmCalls).toEqual([
      {
        hubUrl: 'https://hub.example.com',
        pairingCode: rawSecretCode,
        clientName: 'Studio',
      },
    ]);
    expect(controller.getPendingPairSecretCount()).toBe(0);
    await expect(controller.confirmHubPair(pairEvent.requestId)).rejects.toThrow(/失效|已处理/);

    // 3. 热唤醒推送 + dismiss 即刻销毁暂存槽
    const secondSecret = 'vhubn_DismissedSecret_55443322';
    controller.handleRawUrl(`verdor://hub/pair?hub=https%3A%2F%2Fhub.example.com#${secondSecret}`);
    expect(broadcasted).toHaveLength(1);
    const hotEvent = broadcasted[0];
    expect(hotEvent.kind).toBe('hub_pair');
    if (hotEvent.kind !== 'hub_pair') throw new Error('expected hub_pair');
    controller.dismiss(hotEvent.requestId);
    expect(controller.getPendingPairSecretCount()).toBe(0);

    // 4. OAuth 回调直走主进程，绝不泄漏码值至日志
    const oauthSpy = vi.fn(() => ({ handled: true }));
    controller.setOAuthCallbackHandler(oauthSpy);
    controller.handleRawUrl(`verdor://oauth/callback?code=${rawOAuthCode}&state=st_xyz98765`);
    expect(oauthSpy).toHaveBeenCalledWith({
      code: rawOAuthCode,
      state: 'st_xyz98765',
      error: undefined,
      errorDescription: undefined,
    });

    // 5. 断言持久化 desktop.log 中零明文 vhubn_ / vhuba_ 泄漏
    const logContent = fs.readFileSync(logPath, 'utf8');
    expect(logContent).not.toContain(rawSecretCode);
    expect(logContent).not.toContain(secondSecret);
    expect(logContent).not.toContain(rawOAuthCode);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});

describe('HubRpcService verdor://oauth/callback custom scheme flow', () => {
  it('completes OAuth2 PKCE token exchange via handleOAuthDeepLinkCallback and rejects mismatched state', async () => {
    let capturedAuthorizeUrl = '';
    const tokenRequests: Array<{ url: string; body: string }> = [];

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = typeof init?.body === 'string' ? init.body : '';
      tokenRequests.push({ url, body });
      return new Response(
        JSON.stringify({
          access_token: 'jwt_access_ok',
          access_expires_ms: Date.now() + 900_000,
          refresh_token: 'rt_refresh_ok',
          refresh_expires_ms: Date.now() + 86_400_000,
          grant_id: 'grant-custom-1',
          user_id: 'u1',
          username: 'xiao_lfeng',
          role: 'owner',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as unknown as typeof globalThis.fetch;

    const hubService = new HubRpcService({
      fetchImpl: mockFetch,
      openExternalUrl: (url) => {
        capturedAuthorizeUrl = url;
      },
      oauthCallbackTimeoutMs: 5_000,
    });

    const loginPromise = hubService.loginWithOAuth(
      'https://hub.example.com',
      'Test Laptop',
      undefined,
      { useCustomSchemeCallback: true },
    );

    // 等待 authorize URL 触发
    await vi.waitFor(() => {
      expect(capturedAuthorizeUrl).toContain('/oauth/authorize');
    });
    const parsedAuth = new URL(capturedAuthorizeUrl);
    expect(parsedAuth.searchParams.get('redirect_uri')).toBe(VERDOR_OAUTH_CALLBACK_URI);
    const expectedState = parsedAuth.searchParams.get('state') ?? '';
    expect(expectedState.length).toBeGreaterThan(8);

    // 错误 state 或无 state 的错误回调均被丢弃，不中断正常登录等待（防外部 DoS）
    expect(
      hubService.handleOAuthDeepLinkCallback({
        error: 'access_denied',
      }),
    ).toEqual({ handled: false });
    expect(
      hubService.handleOAuthDeepLinkCallback({
        code: 'vhuba_forged_code_12345',
        state: 'wrong_state_value',
      }),
    ).toEqual({ handled: false });

    // 正确 state 完成换票
    expect(
      hubService.handleOAuthDeepLinkCallback({
        code: 'vhuba_valid_code_67890',
        state: expectedState,
      }),
    ).toEqual({ handled: true });

    const summary = await loginPromise;
    expect(summary.paired).toBe(true);
    expect(summary.authMode).toBe('oauth');
    expect(summary.hubUrl).toBe('https://hub.example.com');
    expect(tokenRequests).toHaveLength(1);
    const form = new URLSearchParams(tokenRequests[0].body);
    expect(form.get('redirect_uri')).toBe(VERDOR_OAUTH_CALLBACK_URI);
    expect(form.get('code')).toBe('vhuba_valid_code_67890');
    expect((form.get('code_verifier') ?? '').length).toBeGreaterThanOrEqual(43);
  });
});
