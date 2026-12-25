/**
 * `[Test]` 新建对话目标设备选择器、按节点隔离的模型元数据缓存与跨设备 `⌘K` 单元测试（`design/0082` · Stage 3B.2）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
const routerState = vi.hoisted(() => ({
  pathname: '/nodes/all/projects',
  navigate: vi.fn(async () => {}),
}));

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
    useLayoutEffect: ((...a: Parameters<typeof actual.useLayoutEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useLayoutEffect(...a)) as typeof actual.useLayoutEffect,
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...a) : actual.useContext(...a)) as typeof actual.useContext,
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('@tanstack/react-router', async () => {
  const actual = await vi.importActual<typeof import('@tanstack/react-router')>(
    '@tanstack/react-router',
  );
  return {
    ...actual,
    useNavigate: () => routerState.navigate,
    useLocation: (opts?: { select?: (loc: { pathname: string; searchStr: string }) => unknown }) => {
      const loc = { pathname: routerState.pathname, searchStr: '' };
      return opts?.select ? opts.select(loc) : loc;
    },
  };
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

import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { DeviceRecord, SessionSummary__Output } from '@shared/types/index';
import { CommandPalette } from '@/components/common/CommandPalette';
import { buildCommandPaletteActionGroups } from '@/components/common/commandPaletteItems';
import { resolveDefaultNewSessionTargetNodeId } from '@/features/composer/ComposerBar';
import { ComposerToolbar } from '@/features/composer/ComposerToolbar';
import {
  invalidateModelMetadataCatalog,
  useResolvedModelsMetadata,
} from '@/features/composer/useModelMetadataCatalog';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

function makeDevice(overrides: Partial<DeviceRecord> & { deviceId: string }): DeviceRecord {
  return {
    daemonId: overrides.deviceId,
    alias: overrides.alias ?? overrides.deviceId,
    hostname: overrides.hostname ?? overrides.deviceId,
    colorToken: overrides.colorToken ?? 'bamboo',
    autoConnect: false,
    routePolicy: 'inherit',
    allowBrowserCookieSync: false,
    isLocal: overrides.isLocal ?? false,
    isLocalTransport: overrides.isLocalTransport ?? overrides.isLocal ?? false,
    status: overrides.status ?? 'connected',
    mode: overrides.isLocal ? 'persistent' : 'remote',
    activeLinkKind: overrides.activeLinkKind ?? (overrides.isLocal ? 'local_uds' : 'lan'),
    transportLabel: overrides.transportLabel ?? (overrides.isLocal ? '本机' : '局域网直连'),
    endpointAddress: overrides.endpointAddress ?? `tcp://${overrides.deviceId}`,
    handshake: null,
    harnesses: [],
    error: null,
    connectedAtUnixMs: Date.now(),
    lastSeenUnixMs: null,
    hubUrls: [],
    onlineInHub: false,
    directEndpoints: [],
    directAuthReady: false,
    latencyMs: 8,
    reconnecting: false,
    reconnectAttempt: 0,
    ...overrides,
  };
}

function makeSession(overrides: Partial<SessionSummary__Output> & { sessionId: string }): SessionSummary__Output {
  return {
    title: overrides.title ?? overrides.sessionId,
    workspaceRoot: overrides.workspaceRoot ?? '/repo/app',
    harnessKind: 'HARNESS_KIND_BAMBOO',
    providerId: 'bamboo',
    turnStatus: 'TURN_STATUS_IDLE',
    updatedUnixMs: String(Date.now()),
    createdUnixMs: String(Date.now()),
    latestEventSeq: '1',
    pendingApprovalCount: 0,
    pendingQuestionCount: 0,
    archivedUnixMs: '0',
    tags: [],
    ...overrides,
  } as SessionSummary__Output;
}

const flushMicrotasks = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
};

afterEach(() => {
  vi.restoreAllMocks();
  routerState.navigate.mockReset();
  routerState.pathname = '/nodes/all/projects';
  invalidateModelMetadataCatalog();
  resetVerdorClientForTests();
  useConnectionStore.getState().reset();
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
});

describe('Stage 3B.2 · 新建对话目标设备优先级与工具栏选择器', () => {
  const local = makeDevice({ deviceId: 'dev-local', alias: '本机', colorToken: 'bamboo', isLocal: true });
  const remote = makeDevice({ deviceId: 'dev-remote', alias: 'Mac Studio', colorToken: 'lapis', isLocal: false });

  it('resolveDefaultNewSessionTargetNodeId 遵循 viewScope > lastNewSessionDeviceId > localDeviceId > firstConnected', () => {
    const devices = [local, remote];
    const devicesById = { 'dev-local': local, 'dev-remote': remote };
    const base = { devices, devicesById, localDeviceId: 'dev-local', focusedNodeId: 'dev-local', activeNodeId: 'dev-local' };

    expect(resolveDefaultNewSessionTargetNodeId({ ...base, viewScope: 'dev-remote', lastNewSessionDeviceId: 'dev-local' })).toBe('dev-remote');
    expect(resolveDefaultNewSessionTargetNodeId({ ...base, viewScope: 'all', lastNewSessionDeviceId: 'dev-remote' })).toBe('dev-remote');
    expect(resolveDefaultNewSessionTargetNodeId({ ...base, viewScope: 'all', lastNewSessionDeviceId: null })).toBe('dev-local');
  });

  it('ComposerToolbar 在多设备欢迎态展示运行设备胶囊，切换目标设备时触发回调', () => {
    const onSelectTargetDevice = vi.fn();
    const provider = {
      providerId: 'bamboo',
      displayName: 'Bamboo',
      harnessKind: 'HARNESS_KIND_BAMBOO' as const,
      available: true,
      authStatus: 'ready' as const,
      usesCoreModelCatalog: true,
      configOptions: [],
      capabilities: { supportsMultimodalImage: true, supportsSteer: true, supportsFollowUp: true, supportsSlashCommands: true },
    };

    const harness = mountHookHarness(hookBridge, ComposerToolbar, {
      mode: 'welcome',
      sessionId: null,
      targetNodeId: 'dev-local',
      targetDevices: [local, remote],
      onSelectTargetDevice,
      isDisconnected: false,
      isTurnRunning: false,
      capabilitySummary: { supportsSteer: true, supportsFollowUp: true, supportsSlashCommands: true, supportsMultimodalImage: true, canSteerNow: false, canFollowUpNow: false } as never,
      activeProvider: provider as never,
      providers: [provider] as never,
      canSwitchProvider: true,
      onSelectProvider: () => {},
      configOptions: [],
      onPickExternalFiles: () => {},
      onTriggerShortcut: () => {},
      interrupting: false,
      onInterrupt: () => {},
      submitDisabled: true,
      onSubmit: () => {},
    });

    const tree = harness.getTree();
    const trigger = findElement(tree, (el) => el.props['data-slot'] === 'composer-target-device-trigger');
    expect(trigger).not.toBeNull();
    const triggerHtml = renderToStaticMarkup(
      React.createElement(React.Fragment, null, trigger!.props.children as React.ReactNode),
    );
    expect(triggerHtml).toContain('本机');
    expect(triggerHtml).toContain('var(--device-tone-bamboo)');

    const remoteOption = findElement(tree, (el) => el.props['data-slot'] === 'composer-target-device-option-dev-remote');
    expect(remoteOption).not.toBeNull();
    (remoteOption!.props.onClick as () => void)();
    expect(onSelectTargetDevice).toHaveBeenCalledWith('dev-remote');
    harness.unmount();
  });
});

describe('Stage 3B.2 · useResolvedModelsMetadata 按 nodeId 严格路由与缓存隔离', () => {
  it('同一 provider/model 在两台设备间通过 forNode(targetNodeId) 独立查询且绝不共享/污染缓存', async () => {
    const resolveLocal = vi.fn(async () => ({
      catalogModelCount: 10,
      results: [
        {
          queryProviderId: 'openai',
          queryModelId: 'gpt-5',
          matched: true,
          matchedProvider: 'openai',
          matchSource: 'catalog',
          catalogRef: 'openai/gpt-5',
          candidates: [],
          model: { id: 'gpt-5', name: 'GPT-5 Local', contextWindow: 128_000 },
        },
      ],
    }));
    const resolveRemote = vi.fn(async () => ({
      catalogModelCount: 10,
      results: [
        {
          queryProviderId: 'openai',
          queryModelId: 'gpt-5',
          matched: true,
          matchedProvider: 'openai',
          matchSource: 'catalog',
          catalogRef: 'openai/gpt-5',
          candidates: [],
          model: { id: 'gpt-5', name: 'GPT-5 Remote', contextWindow: 400_000 },
        },
      ],
    }));

    const forNode = vi.fn((nodeId: string) => ({
      resolveModelMetadata: nodeId === 'dev-remote' ? resolveRemote : resolveLocal,
    }));
    setVerdorClientForTests({ forNode, resolveModelMetadata: resolveLocal } as unknown as VerdorClient);

    const Probe: React.FC<{ targetNodeId: string }> = ({ targetNodeId }) => {
      const map = useResolvedModelsMetadata(
        [{ providerId: 'openai', modelId: 'gpt-5', accountId: '' }],
        { enabled: true, nodeKey: targetNodeId, targetNodeId },
      );
      const item = Array.from(map.values())[0];
      return React.createElement('div', {
        'data-slot': 'meta-probe',
        'data-ctx': item?.model?.contextWindow ?? 0,
        'data-name': item?.model?.name ?? '',
      });
    };

    const hLocal = mountHookHarness(hookBridge, Probe, { targetNodeId: 'dev-local' });
    await flushMicrotasks();
    const localEl = hLocal.rerender({ targetNodeId: 'dev-local' }) as React.ReactElement<Record<string, unknown>>;
    expect(forNode).toHaveBeenCalledWith('dev-local');
    expect(resolveLocal).toHaveBeenCalledTimes(1);
    expect(localEl.props['data-ctx']).toBe(128_000);

    const hRemote = mountHookHarness(hookBridge, Probe, { targetNodeId: 'dev-remote' });
    await flushMicrotasks();
    const remoteEl = hRemote.rerender({ targetNodeId: 'dev-remote' }) as React.ReactElement<Record<string, unknown>>;
    expect(forNode).toHaveBeenCalledWith('dev-remote');
    expect(resolveRemote).toHaveBeenCalledTimes(1);
    expect(remoteEl.props['data-ctx']).toBe(400_000);

    // 再次读取本机缓存，验证未被远端 400k 覆盖污染
    const localAgain = hLocal.rerender({ targetNodeId: 'dev-local' }) as React.ReactElement<Record<string, unknown>>;
    expect(localAgain.props['data-ctx']).toBe(128_000);
    hLocal.unmount();
    hRemote.unmount();
  });
});

describe('Stage 3B.2 · ⌘K 命令面板跨设备聚合会话导航与视角快捷切换', () => {
  it('聚合 sessionsByNode 全部设备会话、展示设备微标并直跳真实归属 nodeId，同时提供视角切换命令', () => {
    const local = makeDevice({ deviceId: 'dev-local', alias: '本机', colorToken: 'bamboo', isLocal: true });
    const remote = makeDevice({ deviceId: 'dev-remote', alias: '远端 GPU', colorToken: 'amber', isLocal: false });
    useConnectionStore.setState({
      devices: [local, remote],
      devicesById: { 'dev-local': local, 'dev-remote': remote },
      viewScope: 'all',
      localDeviceId: 'dev-local',
      focusedNodeId: 'dev-local',
      activeNodeId: 'dev-local',
    });

    const sLocal = makeSession({ sessionId: 'sess-local-1', title: '本机任务' });
    const sRemote = makeSession({ sessionId: 'sess-remote-2', title: '远端训练脚本' });
    useSessionStore.setState({
      sessions: [sLocal],
      sessionsByNode: { 'dev-local': [sLocal], 'dev-remote': [sRemote] },
      nodeIdBySessionId: { 'sess-local-1': 'dev-local', 'sess-remote-2': 'dev-remote' },
    });
    useUiStore.setState({ commandPaletteOpen: true });

    const harness = mountHookHarness(hookBridge, CommandPalette, {});
    const tree = harness.getTree();

    const remoteItem = findElement(tree, (el) => el.props['data-slot'] === 'command-session-sess-remote-2');
    expect(remoteItem).not.toBeNull();
    expect(findElement(remoteItem, (el) => el.props['data-slot'] === 'command-session-device-badge')).not.toBeNull();

    (remoteItem!.props.onSelect as () => void)();
    expect(routerState.navigate).toHaveBeenCalledWith({
      to: '/nodes/$nodeId/sessions/$sessionId',
      params: { nodeId: 'dev-remote', sessionId: 'sess-remote-2' },
    });

    const onSelectViewScope = vi.fn();
    const navigateTo = vi.fn();
    const groups = buildCommandPaletteActionGroups({
      effectiveNodeId: 'all',
      activeNodeId: 'dev-local',
      nodes: [],
      devices: [local, remote],
      viewScope: 'all',
      onSelectViewScope,
      preferredTargetNodeId: 'dev-local',
      resolvedTheme: 'dark',
      sidebarOpen: true,
      rightOpen: false,
      rightSplit: false,
      boardPlacement: 'embedded',
      setBoardPlacement: () => {},
      motionMode: 'full',
      resolvedMotionMode: 'full',
      shortcutSidebar: '⌘\\',
      shortcutRight: '⌘.',
      runAndClose: (fn) => fn(),
      openModuleInPane: () => {},
      setRightOpen: () => {},
      toggleRightSplit: () => {},
      toggleRight: () => {},
      setTheme: () => {},
      toggleSidebar: () => {},
      setMotionMode: () => {},
      pushToast: () => {},
      openDiagnosticsModal: () => {},
      navigateTo,
    });

    const scopeAllItem = groups.nodeItems.find((i) => i.dataSlot === 'command-item-scope-all');
    const scopeRemoteItem = groups.nodeItems.find((i) => i.dataSlot === 'command-item-scope-dev-remote');
    expect(scopeAllItem?.selected).toBe(true);
    expect(scopeRemoteItem).toBeDefined();
    scopeRemoteItem!.onSelect();
    expect(onSelectViewScope).toHaveBeenCalledWith('dev-remote');

    const marketItem = groups.workbenchItems.find((i) => i.dataSlot === 'command-item-market');
    marketItem!.onSelect();
    expect(navigateTo).toHaveBeenCalledWith({
      to: '/nodes/$nodeId/market',
      params: { nodeId: 'dev-local' },
      search: { view: 'discover' },
    });
    harness.unmount();
  });
});
