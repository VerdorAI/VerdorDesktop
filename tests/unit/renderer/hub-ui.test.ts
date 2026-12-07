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
  HubNodeInfo,
  HubPubKeyMismatchDetail,
  HubSessionSummary,
  VerdorClient,
} from '@shared/contracts/desktop-api';
import { createVerdorRouter } from '@/app/routes';
import { HubAccountCard } from '@/features/connection/HubAccountCard';
import { PubKeyMismatchDialog } from '@/features/hub';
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

function makeUnpairedSession(hubUrl = ''): HubSessionSummary {
  return {
    paired: false,
    status: 'unauthenticated',
    authMode: 'none',
    hubUrl,
    grantId: '',
    clientName: '',
    profile: null,
    expiredReason: null,
    persistedInSecureStorage: false,
  };
}

function makePairedSession(overrides?: Partial<HubSessionSummary>): HubSessionSummary {
  return {
    paired: true,
    status: 'paired',
    authMode: 'daemon_token',
    hubUrl: 'https://hub.example.com',
    grantId: 'grant-1',
    clientName: 'My-MacBook',
    profile: { userId: 'u-1', username: 'alice', role: 'owner' },
    expiredReason: null,
    persistedInSecureStorage: true,
    ...overrides,
  };
}

function makeExpiredSession(overrides?: Partial<HubSessionSummary>): HubSessionSummary {
  return {
    paired: false,
    status: 'expired',
    authMode: 'none',
    hubUrl: 'https://hub.example.com',
    grantId: '',
    clientName: 'My-MacBook',
    profile: null,
    expiredReason: '当前主机的 Hub 节点令牌已失效或已被吊销，请重新生成节点配对链接并重新接入。',
    persistedInSecureStorage: false,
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
    getSession: vi.fn(async () => makeUnpairedSession()),
    pairWithLink: vi.fn(async () => makePairedSession()),
    loginWithOAuth: vi.fn(async () => makePairedSession({ authMode: 'oauth' })),
    unpair: vi.fn(async () => {}),
    listMyNodes: vi.fn(async () => [makeNode()]),
    connectNode: vi.fn(async (daemonId: string) => ({
      ok: true as const,
      daemonId,
      hubUrl: 'https://hub.example.com',
      pubKeyFingerprint: 'AAAA-BBBB',
      firstTimePinned: false,
      connectionState: {
        status: 'connected' as const,
        mode: 'remote' as const,
        transportLabel: '中继加密连接',
        endpointAddress: 'https://hub.example.com',
        clientId: 'client-1',
        handshake: {
          daemonId,
          daemonEpoch: 'ep-1',
          hostname: 'MacStudio-Pro',
          ephemeral: false,
          protocolVersion: 1,
          daemonVersion: '0.2.0',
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
// 1. PubKeyMismatchDialog TOFU 高危阻断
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
// 2. HubAccountCard 极简配对接入与设备连接
// ==============================

describe('HubAccountCard 宿主机节点接入与纯控制机 OAuth2 登录卡片', () => {
  it('宿主机模式（本机持久后台在线）：仅展示节点配对链接表单（vhubn_），绝不展示 OAuth2 表单', async () => {
    setSimulatedRuntimeOverride('electron');
    useConnectionStore.setState({
      probeResult: {
        hostHash: 'host-1',
        endpointFile: '/tmp/endpoint.json',
        endpointFound: true,
        endpoint: null,
        daemonBinaryPath: '/usr/local/bin/verdor',
        alive: true,
        handshake: {
          daemonId: 'daemon-local-1',
          daemonEpoch: 'ep-local',
          hostname: 'Studio',
          ephemeral: false,
          protocolVersion: 1,
          daemonVersion: '0.2.1',
          capabilities: [],
        },
        error: null,
      },
    });

    const hub = makeMockHubApi({
      getSession: vi.fn(async () => makeUnpairedSession()),
      pairWithLink: vi.fn(async () => makePairedSession({ clientName: '书房 Mac' })),
      listMyNodes: vi.fn(async () => [makeNode()]),
    });
    setVerdorClientForTests({
      hub,
      probeLocalDaemon: vi.fn(async () => useConnectionStore.getState().probeResult),
    } as unknown as VerdorClient);

    const harness = mountHookHarness(hookBridge, HubAccountCard, {});
    await flushMicrotasks();

    const initialTree = harness.rerender();
    const initialHtml = renderToStaticMarkup(initialTree as React.ReactElement);
    expect(initialHtml).toContain('data-slot="hub-pairing-input"');
    expect(initialHtml).not.toContain('data-slot="hub-oauth-form"');

    const linkInput = findElement(
      initialTree,
      (el) => el.props['data-slot'] === 'hub-pairing-input',
    );
    const nameInput = findElement(
      initialTree,
      (el) => el.props['data-slot'] === 'hub-client-name-input',
    );
    expect(String(linkInput!.props.className)).toContain('select-text');
    expect(String(nameInput!.props.className)).toContain('select-text');

    // 输入非回环 http:// 时实时展示拦截提示且提交按钮禁用
    (linkInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'http://hub.example.com/#vhubn_insecure_1' },
    });
    const invalidTree = harness.rerender();
    const invalidHtml = renderToStaticMarkup(invalidTree as React.ReactElement);
    expect(invalidHtml).toContain('data-slot="hub-pairing-hint"');
    const disabledSubmitBtn = findElement(
      invalidTree,
      (el) => el.props['data-slot'] === 'hub-pair-submit-btn',
    );
    expect(disabledSubmitBtn!.props.disabled).toBe(true);

    // 粘贴合法 https://#vhubn_ 配对链接与备注后预览归一化地址并提交配对
    (linkInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'https://Hub.Example.COM/#vhubn_demo_key_1' },
    });
    (nameInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '书房 Mac' },
    });

    const readyTree = harness.rerender();
    const readyHtml = renderToStaticMarkup(readyTree as React.ReactElement);
    expect(readyHtml).toContain('data-slot="hub-pairing-preview"');
    expect(readyHtml).toContain('https://hub.example.com');

    const submitBtn = findElement(
      readyTree,
      (el) => el.props['data-slot'] === 'hub-pair-submit-btn',
    );
    expect(submitBtn!.props.disabled).toBe(false);
    await (submitBtn!.props.onClick as () => Promise<void>)();
    await flushMicrotasks();

    expect(hub.pairWithLink).toHaveBeenCalledWith(
      'https://Hub.Example.COM/#vhubn_demo_key_1',
      '书房 Mac',
      undefined,
    );

    const pairedHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(pairedHtml).toContain('VerdorHub · 书房 Mac');
    expect(pairedHtml).toContain('MacStudio-Pro');
    expect(pairedHtml).toContain('AAAA-BBBB');
    expect(pairedHtml).toContain('连接工作台');

    harness.unmount();
  });

  it('纯控制端模式（无本地后台服务 / Web SPA）：仅展示 OAuth2 登录表单并隐藏节点配对链路', async () => {
    setSimulatedRuntimeOverride('web');

    const hub = makeMockHubApi({
      getSession: vi.fn(async () => makeUnpairedSession()),
      loginWithOAuth: vi.fn(async () => makePairedSession({ authMode: 'oauth', clientName: '轻薄本' })),
      listMyNodes: vi.fn(async () => [makeNode()]),
    });
    setVerdorClientForTests({ hub } as unknown as VerdorClient);

    const harness = mountHookHarness(hookBridge, HubAccountCard, {});
    await flushMicrotasks();

    const tree = harness.rerender();
    const html = renderToStaticMarkup(tree as React.ReactElement);
    expect(html).toContain('data-slot="hub-oauth-form"');
    expect(html).not.toContain('data-slot="hub-pairing-input"');

    const urlInput = findElement(
      tree,
      (el) => el.props['data-slot'] === 'hub-oauth-url-input',
    );
    const devInput = findElement(
      tree,
      (el) => el.props['data-slot'] === 'hub-oauth-device-name-input',
    );
    (urlInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'https://Verdor-Hub.X-Lf.Com/' },
    });
    (devInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '轻薄本' },
    });

    const readyTree = harness.rerender();
    const readyHtml = renderToStaticMarkup(readyTree as React.ReactElement);
    expect(readyHtml).toContain('data-slot="hub-oauth-preview"');
    expect(readyHtml).toContain('https://verdor-hub.x-lf.com');

    const loginBtn = findElement(
      readyTree,
      (el) => el.props['data-slot'] === 'hub-oauth-login-btn',
    );
    await (loginBtn!.props.onClick as () => Promise<void>)();
    await flushMicrotasks();

    expect(hub.loginWithOAuth).toHaveBeenCalledWith('https://verdor-hub.x-lf.com', '轻薄本');
    const authedHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(authedHtml).toContain('OAuth2 授权');
    expect(authedHtml).toContain('MacStudio-Pro');

    harness.unmount();
  });

  it('已配对态支持连接工作台、弹出指纹变更阻断弹窗与解除配对', async () => {
    setSimulatedRuntimeOverride('electron');
    useConnectionStore.setState({
      probeResult: {
        hostHash: 'host-1',
        endpointFile: '/tmp/endpoint.json',
        endpointFound: true,
        endpoint: null,
        daemonBinaryPath: '/usr/local/bin/verdor',
        alive: true,
        handshake: null,
        error: null,
      },
    });
    const mismatch = makeMismatch({ daemonId: 'daemon-1' });
    const onConnected = vi.fn();
    let currentSession: HubSessionSummary = makePairedSession();
    const hub = makeMockHubApi({
      getSession: vi.fn(async () => currentSession),
      listMyNodes: vi.fn(async () => [
        makeNode({ daemonId: 'daemon-1', hostname: 'Lab-Linux', online: true }),
        makeNode({ daemonId: 'daemon-2', hostname: 'Sleep-Mac', online: false }),
      ]),
      connectNode: vi
        .fn()
        .mockResolvedValueOnce({ ok: false, mismatch, error: '指纹不一致' })
        .mockResolvedValueOnce({
          ok: true,
          daemonId: 'daemon-1',
          hubUrl: 'https://hub.example.com',
          pubKeyFingerprint: 'CCCC-DDDD',
          firstTimePinned: false,
          connectionState: {
            status: 'connected',
            mode: 'remote',
            transportLabel: '中继加密连接',
            endpointAddress: 'https://hub.example.com',
            clientId: 'client-1',
            handshake: {
              daemonId: 'daemon-1',
              daemonEpoch: 'ep-2',
              hostname: 'Lab-Linux',
              ephemeral: false,
              protocolVersion: 1,
              daemonVersion: '0.2.0',
              capabilities: [],
            },
            harnesses: [],
            error: null,
            connectedAtUnixMs: Date.now(),
          },
        }),
      unpair: vi.fn(async () => {
        currentSession = makeUnpairedSession();
      }),
    });
    setVerdorClientForTests({
      hub,
      probeLocalDaemon: vi.fn(async () => useConnectionStore.getState().probeResult),
    } as unknown as VerdorClient);

    const harness = mountHookHarness(hookBridge, HubAccountCard, { onConnected });
    await flushMicrotasks();

    const tree = harness.rerender();
    const html = renderToStaticMarkup(tree as React.ReactElement);
    expect(html).toContain('在线设备 1 / 共 2 台');
    expect(html).toContain('data-slot="hub-node-fingerprint-daemon-1"');

    const offlineBtn = findElement(
      tree,
      (el) => el.props['data-slot'] === 'hub-node-connect-btn-daemon-2',
    );
    expect(offlineBtn!.props.disabled).toBe(true);

    const onlineBtn = findElement(
      tree,
      (el) => el.props['data-slot'] === 'hub-node-connect-btn-daemon-1',
    );
    await (onlineBtn!.props.onClick as () => Promise<void>)();

    const afterMismatch = harness.rerender();
    const dialog = findElement(afterMismatch, (el) => el.type === PubKeyMismatchDialog);
    expect(dialog!.props.open).toBe(true);

    await (dialog!.props.onConfirmTrust as (m: HubPubKeyMismatchDetail) => Promise<void>)(
      mismatch,
    );
    expect(hub.connectNode).toHaveBeenNthCalledWith(2, 'daemon-1', {
      trustNewPubKey: true,
      expectedPubKeyB64: mismatch.actualPubKeyB64,
    });
    expect(onConnected).toHaveBeenCalledWith('daemon-1');

    const unpairBtn = findElement(
      harness.rerender(),
      (el) => el.props['data-slot'] === 'hub-card-unpair-btn',
    );
    await (unpairBtn!.props.onClick as () => Promise<void>)();
    await flushMicrotasks();

    expect(hub.unpair).toHaveBeenCalledTimes(1);
    const unpairedHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(unpairedHtml).toContain('data-slot="hub-pairing-input"');

    harness.unmount();
  });

  it('授权失效（expired）态展示重连提示横幅', async () => {
    setSimulatedRuntimeOverride('electron');
    useConnectionStore.setState({
      probeResult: {
        hostHash: 'host-1',
        endpointFile: '/tmp/endpoint.json',
        endpointFound: true,
        endpoint: null,
        daemonBinaryPath: '/usr/local/bin/verdor',
        alive: true,
        handshake: null,
        error: null,
      },
    });
    const hub = makeMockHubApi({
      getSession: vi.fn(async () => makeExpiredSession()),
    });
    setVerdorClientForTests({
      hub,
      probeLocalDaemon: vi.fn(async () => useConnectionStore.getState().probeResult),
    } as unknown as VerdorClient);

    const harness = mountHookHarness(hookBridge, HubAccountCard, {});
    await flushMicrotasks();

    const html = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(html).toContain('data-slot="hub-card-expired-banner"');
    expect(html).toContain('节点配对链接');
    expect(html).toContain('data-slot="hub-pairing-input"');

    harness.unmount();
  });
});

// ==============================
// 3. NodeSwitcher 热切换与 /connect 路由收敛
// ==============================

describe('NodeSwitcher 与路由收敛校验', () => {
  it('NodeSwitcher 展示已配对 Hub 在线设备热切换、TOFU 阻断保护并跳转设备连接页（无 /hub 路由）', async () => {
    const mismatch = makeMismatch({ daemonId: 'daemon-tampered' });
    const hub = makeMockHubApi({
      getSession: vi.fn(async () => makePairedSession()),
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
            transportLabel: '中继加密连接',
            endpointAddress: 'https://hub.example.com',
            clientId: 'client-1',
            handshake: {
              daemonId: 'daemon-tampered',
              daemonEpoch: 'ep-2',
              hostname: 'Lab-GPU',
              ephemeral: false,
              protocolVersion: 1,
              daemonVersion: '0.2.0',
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

    // 0. 未连接时点击底部 Hub 入口应跳转 /connect?mode=hub
    const disconnectedManageBtn = findElement(
      tree,
      (el) => el.props['data-slot'] === 'node-switcher-hub-manage',
    );
    expect(disconnectedManageBtn).not.toBeNull();
    (disconnectedManageBtn!.props.onClick as () => void)();
    expect(routerState.navigate).toHaveBeenCalledWith({
      to: '/connect',
      search: { mode: 'hub' },
    });

    // 1. 点击在线设备触发 connectNode 并弹出 TOFU 阻断弹窗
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

    await (mismatchDialog!.props.onConfirmTrust as (m: HubPubKeyMismatchDetail) => Promise<void>)(
      mismatch,
    );
    expect(routerState.navigate).toHaveBeenCalledWith({
      to: '/nodes/$nodeId',
      params: { nodeId: 'daemon-tampered' },
    });

    // 2. 已连接节点后点击底部 Hub 入口直接打开设置「设备与连接」中继行
    const connectedManageBtn = findElement(
      harness.rerender(),
      (el) => el.props['data-slot'] === 'node-switcher-hub-manage',
    );
    expect(connectedManageBtn).not.toBeNull();
    (connectedManageBtn!.props.onClick as () => void)();
    expect(useUiStore.getState().settingsModalOpen).toBe(true);
    expect(useUiStore.getState().settingsActiveSection).toBe('devices');
    expect(useUiStore.getState().settingsFocusRowId).toBe('settings-row-verdorhub');

    harness.unmount();
  });

  it('已移除 /hub 路由，纯 Web 与 Electron 未连节点访问 / 统一落地 /connect', async () => {
    setSimulatedRuntimeOverride('web');
    const webRouter = createVerdorRouter(undefined, {
      history: createMemoryHistory({ initialEntries: ['/'] }),
    });
    await webRouter.load();
    expect(webRouter.state.location.pathname).toBe('/connect');

    setSimulatedRuntimeOverride('electron');
    const electronRouter = createVerdorRouter(undefined, {
      history: createMemoryHistory({ initialEntries: ['/'] }),
    });
    await electronRouter.load();
    expect(electronRouter.state.location.pathname).toBe('/connect');
  });
});
