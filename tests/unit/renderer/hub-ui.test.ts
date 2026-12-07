import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createMemoryHistory } from '@tanstack/react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
const routerState = vi.hoisted(() => ({ navigate: vi.fn(async () => {}) }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useState: ((...a: Parameters<typeof actual.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...a) : actual.useState(...a)) as typeof actual.useState,
    useMemo: ((...a: Parameters<typeof actual.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...a) : actual.useMemo(...a)) as typeof actual.useMemo,
    useCallback: ((...a: Parameters<typeof actual.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...a) : actual.useCallback(...a)) as typeof actual.useCallback,
    useRef: ((...a: Parameters<typeof actual.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...a) : actual.useRef(...a)) as typeof actual.useRef,
    useEffect: ((...a: Parameters<typeof actual.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useEffect(...a)) as typeof actual.useEffect,
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...a) : actual.useContext(...a)) as typeof actual.useContext,
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('@tanstack/react-router', async () => {
  const actual = await vi.importActual<typeof import('@tanstack/react-router')>(
    '@tanstack/react-router',
  );
  return { ...actual, useNavigate: () => routerState.navigate };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import type {
  HubApi,
  HubMfaStatus,
  HubNodeInfo,
  HubPubKeyMismatchDetail,
  HubRelayTokenInfo,
  HubRuntimeConfig,
  HubSessionSummary,
  VerdorClient,
} from '@shared/contracts/desktop-api';
import { createVerdorRouter, validateHubSearch } from '@/app/routes';
import { HubAccountCard } from '@/features/connection/HubAccountCard';
import {
  HubAuthFlow,
  HubDevicesPanel,
  HubSecurityPanel,
  HubTokensPanel,
  PubKeyMismatchDialog,
  TotpQrCode,
  buildTotpQrPath,
} from '@/features/hub';
import { NodeSwitcher } from '@/features/sidebar/NodeSwitcher';
import {
  resetVerdorClientForTests,
  setSimulatedRuntimeOverride,
  setVerdorClientForTests,
} from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

// ==============================
// 测试夹具构造器
// ==============================

function makeUnauthSession(hubUrl = ''): HubSessionSummary {
  return {
    authenticated: false,
    status: 'unauthenticated',
    hubUrl,
    profile: null,
    availableMethods: [],
    mfaExpiresMs: null,
    mfaStatus: null,
    persistedInSecureStorage: false,
  };
}

function makeAuthSession(overrides?: Partial<HubSessionSummary>): HubSessionSummary {
  return {
    authenticated: true,
    status: 'authenticated',
    hubUrl: 'https://hub.example.com',
    profile: { userId: 'u-1', username: 'alice', role: 'owner' },
    availableMethods: ['totp', 'recovery_code'],
    mfaExpiresMs: null,
    mfaStatus: makeMfaStatus(),
    persistedInSecureStorage: true,
    ...overrides,
  };
}

function makeMfaStatus(overrides?: Partial<HubMfaStatus>): HubMfaStatus {
  return {
    mfaPolicy: 'required',
    totpEnabled: true,
    passkeyEnabled: false,
    passkeys: [],
    recoveryCodesRemaining: 10,
    availableMethods: ['totp', 'recovery_code'],
    ...overrides,
  };
}

function makeRuntimeConfig(overrides?: Partial<HubRuntimeConfig>): HubRuntimeConfig {
  return {
    defaultHubUrl: 'https://hub.example.com',
    allowCustomHubUrl: true,
    passkeySupported: false,
    ...overrides,
  };
}

function makeNode(overrides?: Partial<HubNodeInfo>): HubNodeInfo {
  return {
    daemonId: 'daemon-mac-1',
    hostname: 'MacStudio-Pro',
    osArch: 'darwin/arm64',
    daemonStaticPubKeyB64: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    pubKeyFingerprint: 'AAAA-BBBB',
    online: true,
    lastSeenUnixMs: Date.now(),
    relayTokenId: 'tok-1',
    trustedFingerprint: 'AAAA-BBBB',
    trustStatus: 'trusted',
    ...overrides,
  };
}

function makeMismatch(overrides?: Partial<HubPubKeyMismatchDetail>): HubPubKeyMismatchDetail {
  return {
    code: 'PUBKEY_MISMATCH',
    daemonId: 'daemon-mac-1',
    hubUrl: 'https://hub.example.com',
    expectedFingerprint: 'AAAA-BBBB',
    actualFingerprint: 'CCCC-DDDD',
    expectedPubKeyB64: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    actualPubKeyB64: 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC=',
    message: '设备身份密钥已变更',
    ...overrides,
  };
}

function makeMockHubApi(overrides?: Partial<HubApi>): HubApi {
  return {
    getSession: vi.fn(async () => makeUnauthSession()),
    getServerPolicy: vi.fn(async () => ({
      registrationMode: 'closed_single_owner' as const,
      ownerInitialized: true,
      hubVersion: '0.2.0',
      mfaPolicy: 'required' as const,
      passkeyEnabled: false,
      webauthnRpId: '',
    })),
    login: vi.fn(async () => ({
      status: 'mfa_enroll' as const,
      hubUrl: 'https://hub.example.com',
      profile: null,
      availableMethods: ['totp' as const],
      mfaExpiresMs: Date.now() + 300_000,
    })),
    register: vi.fn(async () => ({
      status: 'mfa_enroll' as const,
      hubUrl: 'https://hub.example.com',
      profile: null,
      availableMethods: ['totp' as const],
      mfaExpiresMs: Date.now() + 300_000,
    })),
    logout: vi.fn(async () => {}),
    changePassword: vi.fn(async () => {}),
    getMfaStatus: vi.fn(async () => makeMfaStatus()),
    beginTotpEnroll: vi.fn(async () => ({
      secretBase32: 'JBSWY3DPEHPK3PXP',
      otpauthUri: 'otpauth://totp/VerdorHub:alice?secret=JBSWY3DPEHPK3PXP&issuer=VerdorHub',
      issuer: 'VerdorHub',
      accountName: 'alice',
    })),
    confirmTotpEnroll: vi.fn(async () => ({
      recoveryCodes: [
        'ABCD-EFGH',
        'JKLM-NPQR',
        'STUV-WXYZ',
        '2345-6789',
        'AAAA-2222',
        'BBBB-3333',
        'CCCC-4444',
        'DDDD-5555',
        'EEEE-6666',
        'FFFF-7777',
      ],
      session: makeAuthSession(),
    })),
    disableTotp: vi.fn(async () => {}),
    verifyTotp: vi.fn(async () => makeAuthSession()),
    verifyRecoveryCode: vi.fn(async () => makeAuthSession()),
    regenerateRecoveryCodes: vi.fn(async () => [
      'NEW1-AAAA',
      'NEW2-BBBB',
      'NEW3-CCCC',
      'NEW4-DDDD',
      'NEW5-EEEE',
      'NEW6-FFFF',
      'NEW7-GGGG',
      'NEW8-HHHH',
      'NEW9-JJJJ',
      'NEWA-KKKK',
    ]),
    beginPasskeyRegister: vi.fn(async () => ({
      challengeId: 'ch-reg-1',
      optionsJson: '{}',
    })),
    finishPasskeyRegister: vi.fn(async () => ({
      passkey: {
        passkeyId: 'pk-1',
        label: 'Mac Touch ID',
        createdAtMs: Date.now(),
        lastUsedAtMs: 0,
      },
      recoveryCodes: [],
      session: makeAuthSession(),
    })),
    beginPasskeyLogin: vi.fn(async () => ({
      challengeId: 'ch-login-1',
      optionsJson: '{}',
    })),
    finishPasskeyLogin: vi.fn(async () => makeAuthSession()),
    deletePasskey: vi.fn(async () => {}),
    listRelayTokens: vi.fn(async () => []),
    createRelayToken: vi.fn(async (label: string) => ({
      token: {
        tokenId: 'rt-1',
        label,
        tokenPrefix: 'vhub_ab12...',
        createdAtMs: Date.now(),
        expiresAtMs: 0,
        revokedAtMs: 0,
        lastUsedAtMs: 0,
      },
      plaintextToken: 'vhub_ab1234567890secretplaintext',
    })),
    revokeRelayToken: vi.fn(async () => {}),
    listMyNodes: vi.fn(async () => [makeNode()]),
    removeMyNode: vi.fn(async () => {}),
    connectNode: vi.fn(async (daemonId: string) => ({
      ok: true as const,
      daemonId,
      hubUrl: 'https://hub.example.com',
      pubKeyFingerprint: 'AAAA-BBBB',
      firstTimePinned: false,
      connectionState: {
        status: 'connected' as const,
        mode: 'remote' as const,
        transportLabel: 'VerdorHub 加密中继',
        endpointAddress: 'https://hub.example.com',
        clientId: 'client-1',
        handshake: {
          daemonId,
          daemonEpoch: 'ep-1',
          hostname: 'MacStudio-Pro',
          ephemeral: false,
          protocolVersion: 1,
          daemonVersion: '0.1.0',
          capabilities: [],
        },
        harnesses: [],
        error: null,
        connectedAtUnixMs: Date.now(),
      },
    })),
    getKnownDaemonTrust: vi.fn(async () => null),
    trustDaemonPubKey: vi.fn(async (hubUrl: string, daemonId: string, pubKeyB64: string) => ({
      hubUrl,
      daemonId,
      pubKeyB64,
      fingerprint: 'CCCC-DDDD',
      firstSeenMs: Date.now(),
      lastVerifiedMs: Date.now(),
    })),
    forgetDaemonTrust: vi.fn(async () => true),
    getRuntimeHubConfig: vi.fn(async () => makeRuntimeConfig()),
    ...overrides,
  };
}

async function flushMicrotasks(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(() => {
  hookBridge.current = null;
  vi.restoreAllMocks();
  resetVerdorClientForTests();
  useConnectionStore.getState().reset();
  useUiStore.getState().reset();
  routerState.navigate.mockReset();
});

// ==============================
// 1. TotpQrCode 与 uqr 矩阵渲染
// ==============================

describe('TotpQrCode', () => {
  it('使用 uqr 为 otpauth URI 渲染高对比 SVG 路径，且空串安全降级', () => {
    const uri = 'otpauth://totp/VerdorHub:alice?secret=JBSWY3DPEHPK3PXP&issuer=VerdorHub';
    const qr = buildTotpQrPath(uri);
    expect(qr).not.toBeNull();
    expect(qr!.matrixSize).toBeGreaterThan(20);
    expect(qr!.pathData).toContain('M');

    const html = renderToStaticMarkup(React.createElement(TotpQrCode, { otpauthUri: uri }));
    expect(html).toContain('data-slot="totp-qr-code"');
    expect(html).toContain('<svg');
    expect(html).toContain('shape-rendering="crispEdges"');
    expect(html).toContain('bg-white');

    const emptyHtml = renderToStaticMarkup(React.createElement(TotpQrCode, { otpauthUri: '' }));
    expect(emptyHtml).toContain('data-slot="totp-qr-empty"');
    expect(emptyHtml).not.toContain('<svg');
  });
});

// ==============================
// 2. PubKeyMismatchDialog TOFU 高危阻断
// ==============================

describe('PubKeyMismatchDialog', () => {
  it('展示本地旧指纹与新指纹，默认锁定高危更新按钮，仅在勾选确认后才允许更新信任重连', async () => {
    const mismatch = makeMismatch();
    const onCancel = vi.fn();
    const onConfirmTrust = vi.fn();

    const harness = mountHookHarness(hookBridge, PubKeyMismatchDialog, {
      open: true,
      mismatch,
      deviceName: 'MacStudio-Pro',
      onCancel,
      onConfirmTrust,
    });

    const initialTree = harness.getTree();
    const expectedFp = findElement(
      initialTree,
      (el) => el.props['data-slot'] === 'pubkey-expected-fingerprint',
    );
    const actualFp = findElement(
      initialTree,
      (el) => el.props['data-slot'] === 'pubkey-actual-fingerprint',
    );
    expect(expectedFp).not.toBeNull();
    expect(actualFp).not.toBeNull();
    expect(expectedFp!.props.children).toBe('AAAA-BBBB');
    expect(actualFp!.props.children).toBe('CCCC-DDDD');

    const trustBtnLocked = findElement(
      initialTree,
      (el) => el.props['data-slot'] === 'pubkey-mismatch-trust-btn',
    );
    expect(trustBtnLocked).not.toBeNull();
    expect(trustBtnLocked!.props.disabled).toBe(true);

    const checkbox = findElement(
      initialTree,
      (el) => el.props['data-slot'] === 'pubkey-mismatch-checkbox',
    );
    expect(checkbox).not.toBeNull();
    (checkbox!.props.onChange as (e: { target: { checked: boolean } }) => void)({
      target: { checked: true },
    });

    const unlockedTree = harness.rerender();
    const trustBtnUnlocked = findElement(
      unlockedTree,
      (el) => el.props['data-slot'] === 'pubkey-mismatch-trust-btn',
    );
    expect(trustBtnUnlocked!.props.disabled).toBe(false);

    await (trustBtnUnlocked!.props.onClick as () => Promise<void>)();
    expect(onConfirmTrust).toHaveBeenCalledWith(mismatch);

    const cancelBtn = findElement(
      unlockedTree,
      (el) => el.props['data-slot'] === 'pubkey-mismatch-cancel-btn',
    );
    expect(cancelBtn).not.toBeNull();
    (cancelBtn!.props.onClick as () => void)();
    expect(onCancel).toHaveBeenCalledTimes(1);

    harness.unmount();
  });
});

// ==============================
// 3. HubAuthFlow 登录、强制绑定 MFA 与二步验证
// ==============================

describe('HubAuthFlow', () => {
  it('按服务端策略关闭注册并在密码登录后完整走通 mfa_enroll -> TOTP 扫码 -> 10 组恢复码确认', async () => {
    const hub = makeMockHubApi();
    const onAuthenticated = vi.fn();

    const harness = mountHookHarness(hookBridge, HubAuthFlow, {
      hub,
      session: makeUnauthSession('https://hub.example.com'),
      runtimeConfig: makeRuntimeConfig(),
      onAuthenticated,
    });

    await flushMicrotasks();
    const afterPolicyTree = harness.rerender();
    const afterPolicyHtml = renderToStaticMarkup(afterPolicyTree as React.ReactElement);
    expect(afterPolicyHtml).toContain('强制二次验证保护');
    expect(afterPolicyHtml).toContain('hub-registration-closed-notice');
    expect(afterPolicyHtml).not.toContain('data-slot="hub-mode-register"');

    // 填写账号密码并提交登录
    const userInput = findElement(
      afterPolicyTree,
      (el) => el.props['data-slot'] === 'hub-username-input',
    );
    const pwdInput = findElement(
      afterPolicyTree,
      (el) => el.props['data-slot'] === 'hub-password-input',
    );
    (userInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'alice' },
    });
    (pwdInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'super-secret-pass' },
    });

    const submitTree = harness.rerender();
    const submitBtn = findElement(
      submitTree,
      (el) => el.props['data-slot'] === 'hub-auth-submit-btn',
    );
    await (submitBtn!.props.onClick as () => Promise<void>)();
    expect(hub.login).toHaveBeenCalledWith('https://hub.example.com', 'alice', 'super-secret-pass');

    // 进入 mfa_enroll，触发 beginTotpEnroll 并渲染二维码与密钥
    harness.rerender();
    await flushMicrotasks();
    const enrollTree = harness.rerender();
    const enrollHtml = renderToStaticMarkup(enrollTree as React.ReactElement);
    expect(hub.beginTotpEnroll).toHaveBeenCalledTimes(1);
    expect(enrollHtml).toContain('data-slot="hub-mfa-enroll"');
    expect(enrollHtml).toContain('data-slot="totp-qr-code"');
    expect(enrollHtml).toContain('JBSWY3DPEHPK3PXP');

    // 提交 6 位 TOTP 验证码确认绑定 -> 展示 10 组恢复码（子组件 TotpEnrollSection 通过 props 驱动）
    const totpEnrollSection = findElement(
      enrollTree,
      (el) => typeof el.type === 'function' && 'totpEnroll' in el.props,
    );
    expect(totpEnrollSection).not.toBeNull();
    (totpEnrollSection!.props.onCodeChange as (value: string) => void)('123456');

    const confirmTree = harness.rerender();
    const confirmSection = findElement(
      confirmTree,
      (el) => typeof el.type === 'function' && 'totpEnroll' in el.props,
    );
    await (confirmSection!.props.onSubmit as () => Promise<void>)();
    expect(hub.confirmTotpEnroll).toHaveBeenCalledWith('123456');

    const recoveryTree = harness.rerender();
    const recoveryHtml = renderToStaticMarkup(recoveryTree as React.ReactElement);
    expect(recoveryHtml).toContain('data-slot="hub-recovery-codes-reveal"');
    expect(recoveryHtml).toContain('ABCD-EFGH');
    expect(recoveryHtml).toContain('FFFF-7777');

    // 未勾选确认保存前，继续按钮保持禁用
    const continueLocked = findElement(
      recoveryTree,
      (el) => el.props['data-slot'] === 'hub-recovery-continue-btn',
    );
    expect(continueLocked!.props.disabled).toBe(true);

    const savedCheckbox = findElement(
      recoveryTree,
      (el) => el.props['data-slot'] === 'hub-recovery-saved-checkbox',
    );
    (savedCheckbox!.props.onChange as (e: { target: { checked: boolean } }) => void)({
      target: { checked: true },
    });
    const readyTree = harness.rerender();
    const continueBtn = findElement(
      readyTree,
      (el) => el.props['data-slot'] === 'hub-recovery-continue-btn',
    );
    expect(continueBtn!.props.disabled).toBe(false);
    (continueBtn!.props.onClick as () => void)();
    expect(onAuthenticated).toHaveBeenCalledWith(expect.objectContaining({ authenticated: true }));

    harness.unmount();
  });

  it('在 mfa_verify 阶段支持切换至一次性恢复码完成二步验证', async () => {
    const hub = makeMockHubApi();
    const onAuthenticated = vi.fn();

    const harness = mountHookHarness(hookBridge, HubAuthFlow, {
      hub,
      session: {
        ...makeUnauthSession('https://hub.example.com'),
        status: 'mfa_verify',
        availableMethods: ['totp', 'recovery_code'],
      },
      runtimeConfig: makeRuntimeConfig(),
      onAuthenticated,
    });

    const verifyTree = harness.getTree();
    const recoveryTab = findElement(
      verifyTree,
      (el) => el.props['data-slot'] === 'hub-verify-tab-recovery',
    );
    (recoveryTab!.props.onClick as () => void)();

    const recoveryFormTree = harness.rerender();
    const recoveryInput = findElement(
      recoveryFormTree,
      (el) => el.props['data-slot'] === 'hub-recovery-code-input',
    );
    (recoveryInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'ABCD-EFGH' },
    });

    const submitTree = harness.rerender();
    const submitBtn = findElement(
      submitTree,
      (el) => el.props['data-slot'] === 'hub-verify-recovery-submit-btn',
    );
    await (submitBtn!.props.onClick as () => Promise<void>)();

    expect(hub.verifyRecoveryCode).toHaveBeenCalledWith('ABCD-EFGH');
    expect(onAuthenticated).toHaveBeenCalledWith(expect.objectContaining({ authenticated: true }));
    harness.unmount();
  });
});

// ==============================
// 4. Hub 管理三分区（设备 / 令牌 / 安全）
// ==============================

describe('Hub 管理三分区面板', () => {
  it('HubDevicesPanel 展示在线态、8 位短指纹与信任状态并触发进入工作台', async () => {
    const onConnectNode = vi.fn();
    const onlineNode = makeNode({ daemonId: 'd-online', hostname: 'Studio-M3', online: true });
    const offlineNode = makeNode({
      daemonId: 'd-offline',
      hostname: 'Linux-Box',
      online: false,
      trustStatus: 'mismatch',
      trustedFingerprint: '1111-2222',
      pubKeyFingerprint: '9999-8888',
    });

    const harness = mountHookHarness(hookBridge, HubDevicesPanel, {
      nodes: [offlineNode, onlineNode],
      loading: false,
      connectingDaemonId: null,
      activeNodeId: null,
      onRefresh: vi.fn(),
      onConnectNode,
      onRemoveNode: vi.fn(async () => {}),
    });

    const html = renderToStaticMarkup(harness.getTree() as React.ReactElement);
    expect(html).toContain('Studio-M3');
    expect(html).toContain('AAAA-BBBB');
    expect(html).toContain('已信任');
    expect(html).toContain('指纹已变更');
    expect(html).toContain('设备离线');

    const enterOnlineBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'hub-device-enter-btn-d-online',
    );
    expect(enterOnlineBtn!.props.disabled).toBe(false);
    await (enterOnlineBtn!.props.onClick as () => Promise<void>)();
    expect(onConnectNode).toHaveBeenCalledWith(onlineNode);

    const enterOfflineBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'hub-device-enter-btn-d-offline',
    );
    expect(enterOfflineBtn!.props.disabled).toBe(true);

    harness.unmount();
  });

  it('HubTokensPanel 创建令牌后一次性展示 vhub_ 明文与配置片段，并支持二次确认吊销', async () => {
    const onCreateToken = vi.fn(async (label: string) => ({
      token: {
        tokenId: 'rt-new',
        label,
        tokenPrefix: 'vhub_new1...',
        createdAtMs: Date.now(),
        expiresAtMs: 0,
        revokedAtMs: 0,
        lastUsedAtMs: 0,
      },
      plaintextToken: 'vhub_new1_complete_secret_value',
    }));
    const onRevokeToken = vi.fn(async () => {});
    const existingToken: HubRelayTokenInfo = {
      tokenId: 'rt-old',
      label: '家庭电脑',
      tokenPrefix: 'vhub_old9...',
      createdAtMs: Date.now() - 3_600_000,
      expiresAtMs: 0,
      revokedAtMs: 0,
      lastUsedAtMs: Date.now() - 120_000,
    };

    const harness = mountHookHarness(hookBridge, HubTokensPanel, {
      hubUrl: 'https://hub.example.com',
      tokens: [existingToken],
      loading: false,
      onRefresh: vi.fn(),
      onCreateToken,
      onRevokeToken,
    });

    const labelInput = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'hub-token-label-input',
    );
    (labelInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '实验室主机' },
    });
    const readyTree = harness.rerender();
    const createBtn = findElement(
      readyTree,
      (el) => el.props['data-slot'] === 'hub-token-create-btn',
    );
    await (createBtn!.props.onClick as () => Promise<void>)();
    expect(onCreateToken).toHaveBeenCalledWith('实验室主机', undefined);

    const revealHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(revealHtml).toContain('data-slot="hub-token-created-reveal"');
    expect(revealHtml).toContain('vhub_new1_complete_secret_value');
    expect(revealHtml).toContain('https://hub.example.com');

    // 二次确认吊销
    const revokeBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'hub-token-revoke-btn-rt-old',
    );
    (revokeBtn!.props.onClick as () => void)();
    const confirmRevokeTree = harness.rerender();
    const confirmRevokeBtn = findElement(
      confirmRevokeTree,
      (el) => el.props['data-slot'] === 'hub-token-revoke-confirm-rt-old',
    );
    await (confirmRevokeBtn!.props.onClick as () => Promise<void>)();
    expect(onRevokeToken).toHaveBeenCalledWith('rt-old');

    harness.unmount();
  });

  it('HubSecurityPanel 强制策略下保护最后一道验证方式并支持重新生成 10 组恢复码', async () => {
    const hub = makeMockHubApi();
    const onRefreshStatus = vi.fn(async () => {});

    const harness = mountHookHarness(hookBridge, HubSecurityPanel, {
      hub,
      session: makeAuthSession(),
      mfaStatus: makeMfaStatus({ mfaPolicy: 'required', totpEnabled: true, passkeys: [] }),
      runtimeConfig: makeRuntimeConfig({ passkeySupported: false }),
      onRefreshStatus,
      onLogout: vi.fn(async () => {}),
    });

    const html = renderToStaticMarkup(harness.getTree() as React.ReactElement);
    expect(html).toContain('data-slot="hub-totp-last-factor-hint"');
    expect(html).toContain('data-slot="hub-passkey-unavailable-hint"');
    expect(html).not.toContain('data-slot="hub-add-passkey-btn"');

    // 展开并重新生成 10 组恢复码
    const toggleRegen = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'hub-regen-recovery-toggle',
    );
    (toggleRegen!.props.onClick as () => void)();
    const regenFormTree = harness.rerender();
    const regenPwd = findElement(
      regenFormTree,
      (el) => el.props['data-slot'] === 'hub-regen-password-input',
    );
    (regenPwd!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'current-pass' },
    });
    const submitRegenTree = harness.rerender();
    const submitRegenBtn = findElement(
      submitRegenTree,
      (el) => el.props['data-slot'] === 'hub-regen-recovery-submit-btn',
    );
    await (submitRegenBtn!.props.onClick as () => Promise<void>)();

    expect(hub.regenerateRecoveryCodes).toHaveBeenCalledWith('current-pass', '');
    expect(onRefreshStatus).toHaveBeenCalledTimes(1);
    const revealedHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(revealedHtml).toContain('data-slot="hub-security-recovery-reveal"');
    expect(revealedHtml).toContain('NEW1-AAAA');

    harness.unmount();
  });
});

// ==============================
// 5. HubAccountCard 废止旧占位表单 & NodeSwitcher 热切换
// ==============================

describe('HubAccountCard 与 NodeSwitcher 集成', () => {
  it('HubAccountCard 彻底废止旧版手填 WSS/Token/NodeID 表单并展示真实登录态与 /hub 入口', async () => {
    const hub = makeMockHubApi({
      getSession: vi.fn(async () => makeAuthSession()),
      listMyNodes: vi.fn(async () => [makeNode()]),
    });
    setVerdorClientForTests({ hub } as unknown as VerdorClient);
    useUiStore.getState().openSettingsModal('devices');

    const harness = mountHookHarness(hookBridge, HubAccountCard, {});
    await flushMicrotasks();
    const tree = harness.rerender();
    const html = renderToStaticMarkup(tree as React.ReactElement);

    expect(html).toContain('VerdorHub · alice');
    expect(html).toContain('二次验证已开启');
    expect(html).toContain('在线设备 1 / 共 1 台');
    expect(html).not.toContain('wss://hub.verdor.local');
    expect(html).not.toContain('目标设备 ID');
    expect(html).not.toContain('中继访问凭据');

    const openCenterBtn = findElement(
      tree,
      (el) => el.props['data-slot'] === 'hub-card-open-center-btn',
    );
    expect(openCenterBtn).not.toBeNull();
    (openCenterBtn!.props.onClick as () => void)();

    expect(useUiStore.getState().settingsModalOpen).toBe(false);
    expect(routerState.navigate).toHaveBeenCalledWith({
      to: '/hub',
      search: { section: 'devices' },
    });

    harness.unmount();
  });

  it('NodeSwitcher 展示同账号在线 Hub 设备一键热切换、TOFU 篡改阻断保护与返回 Hub 入口', async () => {
    const mismatch = makeMismatch({ daemonId: 'daemon-tampered' });
    const hub = makeMockHubApi({
      getSession: vi.fn(async () => makeAuthSession()),
      listMyNodes: vi.fn(async () => [
        makeNode({ daemonId: 'daemon-tampered', hostname: 'Lab-GPU', online: true }),
      ]),
      connectNode: vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          mismatch,
          error: '公钥已变更',
        })
        .mockResolvedValueOnce({
          ok: true,
          daemonId: 'daemon-tampered',
          hubUrl: 'https://hub.example.com',
          pubKeyFingerprint: 'CCCC-DDDD',
          firstTimePinned: false,
          connectionState: {
            status: 'connected',
            mode: 'remote',
            transportLabel: 'VerdorHub 加密中继',
            endpointAddress: 'https://hub.example.com',
            clientId: 'client-1',
            handshake: {
              daemonId: 'daemon-tampered',
              daemonEpoch: 'ep-2',
              hostname: 'Lab-GPU',
              ephemeral: false,
              protocolVersion: 1,
              daemonVersion: '0.1.0',
              capabilities: [],
            },
            harnesses: [],
            error: null,
            connectedAtUnixMs: Date.now(),
          },
        }),
    });
    setVerdorClientForTests({ hub } as unknown as VerdorClient);

    const harness = mountHookHarness(hookBridge, NodeSwitcher, {});
    await flushMicrotasks();
    const tree = harness.rerender();

    // 1. 列出在线 Hub 设备并点击触发 connectNode -> 遇 mismatch 弹出阻断弹窗
    const hubNodeBtn = findElement(
      tree,
      (el) => el.props['data-slot'] === 'node-switcher-hub-node-daemon-tampered',
    );
    expect(hubNodeBtn).not.toBeNull();
    await (hubNodeBtn!.props.onClick as () => Promise<void>)();

    const afterMismatchTree = harness.rerender();
    const mismatchDialog = findElement(
      afterMismatchTree,
      (el) => el.type === PubKeyMismatchDialog,
    );
    expect(mismatchDialog).not.toBeNull();
    expect(mismatchDialog!.props.open).toBe(true);
    expect(mismatchDialog!.props.mismatch).toEqual(mismatch);

    // 2. 确认更新信任后携带 expectedPubKeyB64 重连并跳转工作台
    await (mismatchDialog!.props.onConfirmTrust as (m: HubPubKeyMismatchDetail) => Promise<void>)(
      mismatch,
    );
    expect(hub.connectNode).toHaveBeenNthCalledWith(2, 'daemon-tampered', {
      trustNewPubKey: true,
      expectedPubKeyB64: mismatch.actualPubKeyB64,
    });
    expect(routerState.navigate).toHaveBeenCalledWith({
      to: '/nodes/$nodeId',
      params: { nodeId: 'daemon-tampered' },
    });

    // 3. 点击「返回 Hub 设备管理」导航至 /hub
    const manageHubBtn = findElement(
      harness.rerender(),
      (el) => el.props['data-slot'] === 'node-switcher-hub-manage',
    );
    expect(manageHubBtn).not.toBeNull();
    (manageHubBtn!.props.onClick as () => void)();
    expect(routerState.navigate).toHaveBeenCalledWith({ to: '/hub' });

    harness.unmount();
  });
});

// ==============================
// 6. 路由与纯 Web 默认落地 /hub 校验
// ==============================

describe('routes /hub 一级路由与纯 Web 默认落点', () => {
  it('纯 Web 环境未连节点访问 / 时默认落地 /hub，保留 /connect，且 Electron 仍落 /connect', async () => {
    expect(validateHubSearch({ section: 'security' })).toEqual({ section: 'security' });
    expect(validateHubSearch({ section: 'invalid' })).toEqual({});

    // 纯 Web 环境默认未连接访问 / -> /hub
    setSimulatedRuntimeOverride('web');
    const webRouter = createVerdorRouter(
      { HubView: () => React.createElement('div', { 'data-slot': 'hub-slot' }) },
      { history: createMemoryHistory({ initialEntries: ['/'] }) },
    );
    await webRouter.load();
    expect(webRouter.state.location.pathname).toBe('/hub');

    // 纯 Web 环境显式访问 /connect 仍保留直连入口
    const webConnectRouter = createVerdorRouter(
      { HubView: () => React.createElement('div', { 'data-slot': 'hub-slot' }) },
      { history: createMemoryHistory({ initialEntries: ['/connect'] }) },
    );
    await webConnectRouter.load();
    expect(webConnectRouter.state.location.pathname).toBe('/connect');

    // Electron 桌面端未连接访问 / 仍落 /connect
    setSimulatedRuntimeOverride('electron');
    const electronRouter = createVerdorRouter(
      { HubView: () => React.createElement('div', { 'data-slot': 'hub-slot' }) },
      { history: createMemoryHistory({ initialEntries: ['/'] }) },
    );
    await electronRouter.load();
    expect(electronRouter.state.location.pathname).toBe('/connect');
  });
});
