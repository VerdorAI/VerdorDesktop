/**
 * `[Test]` 多设备混排会话行（`SidebarSessionRow`）、复合键隔离与归档列表（`ArchiveList`）单元测试（`design/0082` · Stage 3B.1）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
const routerState = vi.hoisted(() => ({
  pathname: '/nodes/dev-local',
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

import type { DeviceRecord, SessionSummary__Output } from '@shared/types/index';
import { ArchiveList } from '@/features/archive/ArchiveList';
import { SidebarSessionRow } from '@/features/sidebar/SidebarSessionRow';
import { buildSidebarStatusSections } from '@/features/sidebar/projectTreeHelpers';
import { useArchiveStore } from '@/stores/archive.store';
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
    latencyMs: 10,
    reconnecting: overrides.reconnecting ?? false,
    reconnectAttempt: 0,
    ...overrides,
  };
}

function makeSession(overrides: Partial<SessionSummary__Output> & { sessionId: string }): SessionSummary__Output {
  return {
    title: overrides.title ?? overrides.sessionId,
    workspaceRoot: overrides.workspaceRoot ?? '/repo/demo',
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

const noopRowHandlers = {
  sectionId: 'today' as const,
  mountBadgeLabel: null,
  activeSubSessionCount: 0,
  relativeTimeLabel: '刚刚',
  isArchiving: false,
  isEditing: false,
  editingInitialTitle: '',
  isSavingRename: false,
  bgBrowserControlState: null,
  hoverCardDisabled: true,
  onHoverTarget: () => {},
  onSelectSession: () => {},
  onStartInlineRename: () => {},
  onCommitInlineRename: async () => {},
  onCancelInlineRename: () => {},
  onRowContextMenu: () => {},
  onQuickMarkRead: () => {},
  onQuickPinToggle: () => {},
  onOpenContextMenuFromButton: () => {},
};

afterEach(() => {
  vi.restoreAllMocks();
  routerState.navigate.mockReset();
  useConnectionStore.getState().reset();
  useSessionStore.getState().reset();
  useArchiveStore.getState().reset();
  useUiStore.getState().reset();
});

describe('Stage 3B.1 · SidebarSessionRow 设备徽标与离线缓存态', () => {
  const baseSession = makeSession({ sessionId: 'sess-1', title: '多设备联调任务' });

  it('仅在 showDeviceBadge=true 时于副元数据行渲染 6px 语义色点与别名，且不侵占左侧 2.5px 状态脊线', () => {
    const htmlWithBadge = renderToStaticMarkup(
      React.createElement(SidebarSessionRow, {
        ...noopRowHandlers,
        session: baseSession,
        nodeId: 'dev-studio',
        displayTitle: '多设备联调任务',
        isActive: false,
        isPinned: false,
        indicator: 'running',
        harnesses: [],
        deviceAlias: 'Mac Studio',
        deviceColorToken: 'lapis',
        showDeviceBadge: true,
      }),
    );

    const spineIdx = htmlWithBadge.indexOf('data-slot="session-status-spine"');
    const badgeIdx = htmlWithBadge.indexOf('data-slot="session-device-badge"');
    expect(spineIdx).toBeGreaterThan(-1);
    expect(badgeIdx).toBeGreaterThan(spineIdx);
    expect(htmlWithBadge).toContain('data-slot="session-device-dot"');
    expect(htmlWithBadge).toContain('var(--device-tone-lapis)');
    expect(htmlWithBadge).toContain('Mac Studio');
    expect(htmlWithBadge).not.toContain('data-slot="session-device-offline-badge"');

    // 历史 idle 行短路跳过空态 StatusSpine 挂载，仍正常渲染设备微标（BUG 0191）
    const htmlIdleWithBadge = renderToStaticMarkup(
      React.createElement(SidebarSessionRow, {
        ...noopRowHandlers,
        session: baseSession,
        nodeId: 'dev-studio',
        displayTitle: '多设备联调任务',
        isActive: false,
        isPinned: false,
        indicator: 'idle',
        harnesses: [],
        deviceAlias: 'Mac Studio',
        deviceColorToken: 'lapis',
        showDeviceBadge: true,
      }),
    );
    expect(htmlIdleWithBadge).not.toContain('data-slot="session-status-spine"');
    expect(htmlIdleWithBadge).toContain('data-slot="session-device-badge"');

    // 单设备视角下（showDeviceBadge=false）隐藏冗余设备徽标
    const htmlSingleScope = renderToStaticMarkup(
      React.createElement(SidebarSessionRow, {
        ...noopRowHandlers,
        session: baseSession,
        nodeId: 'dev-studio',
        displayTitle: '多设备联调任务',
        isActive: false,
        isPinned: false,
        indicator: 'idle',
        harnesses: [],
        deviceAlias: 'Mac Studio',
        deviceColorToken: 'lapis',
        showDeviceBadge: false,
      }),
    );
    expect(htmlSingleScope).not.toContain('data-slot="session-device-badge"');
    expect(htmlSingleScope).not.toContain('data-slot="session-device-dot"');
  });

  it('远端断连/重连中缓存会话呈现柔和置灰与重连/离线缓存微标', () => {
    const reconnectingHtml = renderToStaticMarkup(
      React.createElement(SidebarSessionRow, {
        ...noopRowHandlers,
        session: baseSession,
        nodeId: 'dev-remote',
        displayTitle: '远端任务',
        isActive: false,
        isPinned: false,
        indicator: 'idle',
        harnesses: [],
        deviceAlias: 'GPU 节点',
        deviceColorToken: 'amber',
        showDeviceBadge: true,
        deviceOffline: true,
        deviceReconnecting: true,
      }),
    );
    expect(reconnectingHtml).toContain('opacity-60');
    expect(reconnectingHtml).toContain('data-slot="session-device-offline-badge"');
    expect(reconnectingHtml).toContain('重连中');

    const offlineHtml = renderToStaticMarkup(
      React.createElement(SidebarSessionRow, {
        ...noopRowHandlers,
        session: baseSession,
        nodeId: 'dev-remote',
        displayTitle: '远端任务',
        isActive: false,
        isPinned: false,
        indicator: 'idle',
        harnesses: [],
        deviceAlias: 'GPU 节点',
        deviceColorToken: 'amber',
        showDeviceBadge: true,
        deviceOffline: true,
        deviceReconnecting: false,
      }),
    );
    expect(offlineHtml).toContain('data-slot="session-device-offline-badge"');
    expect(offlineHtml).toContain('离线缓存');
  });
});

describe('Stage 3B.1 · 复合键隔离与多设备归档列表精准跳转', () => {
  it('buildSidebarStatusSections 使用 `${nodeId}::${sessionId}` 隔离置顶与本地别名，并保留各条目真实 nodeId', () => {
    const sLocal = makeSession({ sessionId: 'sess-local', title: '本机原标题' });
    const sRemote = makeSession({ sessionId: 'sess-remote', title: '远端原标题' });

    const sections = buildSidebarStatusSections({
      sessions: [sLocal, sRemote],
      nodeIdBySessionId: { 'sess-local': 'dev-local', 'sess-remote': 'dev-remote' },
      deviceAliasByNodeId: { 'dev-local': '本机', 'dev-remote': '远端' },
      pinnedSessionIds: ['dev-remote::sess-remote'],
      localSessionAliases: { 'dev-remote::sess-remote': '远端别名' },
      sessionReadSeq: {},
      activeSessionId: null,
      query: '',
      nowUnixMs: Date.now(),
    });

    const allItems = sections.flatMap((sec) => sec.items);
    const localItem = allItems.find((item) => item.session.sessionId === 'sess-local');
    const remoteItem = allItems.find((item) => item.session.sessionId === 'sess-remote');
    expect(localItem?.nodeId).toBe('dev-local');
    expect(localItem?.isPinned).toBe(false);
    expect(localItem?.displayTitle).toBe('本机原标题');
    expect(remoteItem?.nodeId).toBe('dev-remote');
    expect(remoteItem?.isPinned).toBe(true);
    expect(remoteItem?.displayTitle).toBe('远端别名');
  });

  it('ArchiveList 在 viewScope=all 下聚合多设备归档条目并携带真实 nodeId 跳转（绝不篡改 viewScope）', () => {
    const local = makeDevice({
      deviceId: 'dev-local',
      alias: '本机工作站',
      colorToken: 'bamboo',
      isLocal: true,
    });
    const remote = makeDevice({
      deviceId: 'dev-remote',
      alias: '远端服务器',
      colorToken: 'vermilion',
      isLocal: false,
    });
    useConnectionStore.setState({
      devices: [local, remote],
      devicesById: { 'dev-local': local, 'dev-remote': remote },
      viewScope: 'all',
      localDeviceId: 'dev-local',
      focusedNodeId: 'dev-local',
      activeNodeId: 'dev-local',
    });

    const localArchived = makeSession({
      sessionId: 'arch-local-1',
      title: '本机归档',
      archivedUnixMs: '1700000001000',
    });
    const remoteArchived = makeSession({
      sessionId: 'arch-remote-1',
      title: '远端归档',
      archivedUnixMs: '1700000009000',
    });
    useArchiveStore.setState({
      activeNodeId: 'dev-local',
      supported: true,
      items: [localArchived],
      byNode: {
        'dev-local': {
          supported: true,
          previewSupported: true,
          snapshotRetentionDays: 30,
          items: [localArchived],
          loading: false,
          viewing: false,
          archivingSessionIds: {},
        },
        'dev-remote': {
          supported: true,
          previewSupported: true,
          snapshotRetentionDays: 30,
          items: [remoteArchived],
          loading: false,
          viewing: false,
          archivingSessionIds: {},
        },
      },
    });

    const harness = mountHookHarness(hookBridge, ArchiveList, {
      onNavigateDone: () => {},
    });
    const tree = harness.getTree();
    const html = renderToStaticMarkup(tree as React.ReactElement);
    expect(html).toContain('本机归档');
    expect(html).toContain('远端归档');
    expect(html).toContain('data-slot="archive-row-device-badge"');
    expect(html).toContain('远端服务器');

    // 点击远端归档行 -> 严格跳转到 dev-remote 而非 activeNodeId(dev-local)，且保持 viewScope='all'
    const remoteRow = findElement(
      tree,
      (el) =>
        el.props['data-slot'] === 'archive-list-row' &&
        el.props['data-node-id'] === 'dev-remote',
    );
    expect(remoteRow).not.toBeNull();
    (remoteRow!.props.onClick as () => void)();
    expect(routerState.navigate).toHaveBeenCalledWith({
      to: '/nodes/$nodeId/sessions/$sessionId',
      params: { nodeId: 'dev-remote', sessionId: 'arch-remote-1' },
    });
    expect(useConnectionStore.getState().viewScope).toBe('all');
    harness.unmount();
  });
});
