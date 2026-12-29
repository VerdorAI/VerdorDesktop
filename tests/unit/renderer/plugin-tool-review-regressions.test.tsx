// @vitest-environment node
/**
 * Carbon Post-Implementation Review 回归测试（P0-1 / P1-1 / P1-2 / P1-3 / P2-1 / P2-2 / P2-3）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((init?: unknown) => {
    if (typeof init !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(init as never);
    return Object.assign((sel?: (s: unknown) => unknown) => (sel ? sel(store.getState()) : store.getState()), store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { DeviceRecord } from '@shared/types/connection';
import {
  normalizePluginInfo,
  normalizePluginToolProgressCallback,
  normalizePluginViewDocument,
  normalizeToolInvocationMeta,
  type PluginInfoDto,
  type ToolInvocationMeta__Output,
} from '@shared/types/index';
import { projectNodeStoresForFocus } from '@/app/Providers';
import { classifyActivityStep, type ToolCallTimelineItem } from '@/entities/timeline/index';
import {
  CompactTimelineSdui,
  PluginToolStepCard,
  executePluginToolAction,
  resolvePluginTimelineActionContext,
  sanitizeCompactTimelineSduiNodes,
} from '@/features/chat-timeline/native-tools';
import { runPluginToolCardAction } from '@/features/chat-timeline/native-tools/PluginToolStepCard';
import { buildPluginViewCacheKey, sharedPluginViewCache } from '@/features/plugins/sdui/viewCache';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform';
import { registerActiveSessionIdGetter } from '@/stores/activeSessionBridge';
import { useConnectionStore } from '@/stores/connection.store';
import {
  selectPluginToolProgress,
  usePluginToolProgressStore,
} from '@/stores/plugin-tool-progress.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { registerProjectPathContextProvider } from '@/stores/workspace/pathResolver';
import { makeSessionSummary } from './helpers/timeline-fixtures';

const VIRTUAL_PROJ_ROOT = '/Users/dev/.verdor/daemon/p/0123456789abcdef';

function makeGithubPlugin(overrides: Partial<PluginInfoDto> = {}): PluginInfoDto {
  return normalizePluginInfo({
    plugin_id: 'verdor-github', display_name: 'GitHub', version: '0.3.0',
    source: 'PLUGIN_SOURCE_KIND_BUILTIN', runtime_kind: 'PLUGIN_RUNTIME_KIND_BUILTIN',
    state: 'PLUGIN_LIFECYCLE_STATE_READY', trusted: true, enabled: true,
    abilities_provides: ['ai.tools@v1', 'ui.right_side@v1', 'ui.sdui@v1', 'ui.window@v1'],
    granted_permissions: ['ui:navigate'],
    right_side: {
      register: true, title: 'GitHub', icon: 'git-pull-request', ui_mode: 'declarative',
      sheet_enabled: true, sheet_policy: 'sheet-on-select',
      registered_views: [
        { view_id: 'main', slot: 'compact', title: 'GitHub' },
        { view_id: 'pr-*', slot: 'sheet', title: 'Pull Request' },
      ],
    },
    windows: [{ window_key: 'checks-panel', preset: 'panel', ui_mode: 'declarative', title: 'CI', view_id: 'main' }],
    ...overrides,
  });
}

function makeDevice(deviceId: string, status: DeviceRecord['status']): DeviceRecord {
  return {
    deviceId, daemonId: `daemon-${deviceId}`, alias: deviceId, mode: 'remote',
    isLocalTransport: false, status, isDefault: false, harnesses: [],
  } as unknown as DeviceRecord;
}

function makeTool(meta: ToolInvocationMeta__Output): ToolCallTimelineItem {
  return {
    id: 'item-reg-1', kind: 'tool_call', turnId: 'turn-1', timestampUnixMs: 1_700_000_000_000,
    toolCallId: 'tc-reg-1', toolName: 'plugin__verdor-github__get_pr_checks', inputJson: '{}',
    output: '', status: 'completed', isError: false,
    activity: classifyActivityStep('plugin__verdor-github__get_pr_checks', '{}'), toolMeta: meta,
  };
}

function resetAll() {
  resetVerdorClientForTests();
  sharedPluginViewCache.clear();
  usePluginToolProgressStore.getState().reset();
  usePluginStore.getState().reset();
  useSessionStore.getState().reset();
  useWorkspaceStore.getState().reset();
  useUiStore.getState().reset();
  useConnectionStore.setState({
    devices: [], devicesById: {}, focusedNodeId: null, activeNodeId: null,
    connection: { ...useConnectionStore.getState().connection, status: 'disconnected' },
  });
  registerActiveSessionIdGetter(() => 'sess-1');
}

describe('P0-1 / P1-2 / P1-3：虚拟项目根清洗、种子防回滚、0挂载 Fail-Closed 与错误 Toast', () => {
  beforeEach(resetAll);
  afterEach(() => {
    registerActiveSessionIdGetter(() => '');
    vi.restoreAllMocks();
  });

  it('[P0-1] 虚拟项目会话下优先取 sanitizeWorkspaceRpcRoot(ws.workspaceRoot)，绝不传递 p/<hash> 投影根', async () => {
    usePluginStore.setState({ activeNodeId: 'node-1', plugins: [makeGithubPlugin()] });
    useSessionStore.setState({
      activeSessionId: 'sess-1',
      activeSessionKey: { nodeId: 'node-1', sessionId: 'sess-1' },
      view: { ...useSessionStore.getState().view, session: makeSessionSummary({ sessionId: 'sess-1', workspaceRoot: VIRTUAL_PROJ_ROOT }) },
    });

    // 1) ws.workspaceRoot 有真实挂载根时优先采用，并过滤传入的虚拟投影根覆写
    useWorkspaceStore.setState({ workspaceRoot: '/ws/mounted-repo' });
    expect(resolvePluginTimelineActionContext({ workspaceRoot: VIRTUAL_PROJ_ROOT }).workspaceRoot).toBe('/ws/mounted-repo');

    // 2) ws.workspaceRoot 为空且 session.workspaceRoot 为虚拟投影根时归一化为空串，与 PluginPaneContent 键对齐
    useWorkspaceStore.setState({ workspaceRoot: '' });
    expect(resolvePluginTimelineActionContext({ workspaceRoot: VIRTUAL_PROJ_ROOT }).workspaceRoot).toBe('');

    const invokeSpy = vi.fn(async () => ({ ok: true, patches: [], updatedDocument: null }));
    const getViewSpy = vi.fn(async () => ({
      notModified: false, layoutUnchanged: false, patches: [],
      document: normalizePluginViewDocument({
        view_id: 'pr-1', layout_hash: 'h1', data_rev: 1, title: 'PR #1',
        state_json: JSON.stringify({ detail_tab: 'overview' }),
      }),
    }));
    const scoped = { invokePluginAction: invokeSpy, getPluginView: getViewSpy };
    setVerdorClientForTests({ ...scoped, forNode: vi.fn(() => scoped) } as unknown as VerdorClient);

    const openRes = await executePluginToolAction({
      pluginId: 'verdor-github', nodeId: 'node-1', sessionId: 'sess-1', workspaceRoot: VIRTUAL_PROJ_ROOT,
      action: {
        id: 'a1', label: '查看检查', icon: 'shield-check', tone: 'primary',
        kind: 'PLUGIN_TOOL_ACTION_KIND_OPEN_VIEW', targetId: 'pr-1',
        payloadJson: JSON.stringify({ openSheet: true, initialState: { detail_tab: 'checks' } }),
        requiresConfirmation: false,
      },
    });
    expect(openRes.ok).toBe(true);
    const loaded = await usePluginStore.getState().loadPluginView({
      pluginId: 'verdor-github', workspaceRoot: '', sessionId: 'sess-1', viewId: 'pr-1', slot: 'sheet',
    });
    expect(loaded?.state.detail_tab).toBe('checks');

    await executePluginToolAction({
      pluginId: 'verdor-github', nodeId: 'node-1', sessionId: 'sess-1', workspaceRoot: VIRTUAL_PROJ_ROOT,
      action: {
        id: 'a2', label: '重跑', icon: 'play', tone: 'primary',
        kind: 'PLUGIN_TOOL_ACTION_KIND_INVOKE_ACTION', targetId: 'rerun', payloadJson: '{}', requiresConfirmation: false,
      },
    });
    expect(invokeSpy).toHaveBeenCalledWith(expect.objectContaining({ workspaceRoot: '' }));
  });

  it('[P1-2] 已缓存视图命中 seedPendingViewState 不滞留种子，且 updateLocalViewState 清理残留种子不回滚手切 Tab', async () => {
    usePluginStore.setState({ activeNodeId: 'node-1', plugins: [makeGithubPlugin()] });
    const viewKey = buildPluginViewCacheKey('verdor-github', 'pr-10', 'sheet', 'node-1', '/ws/repo');
    const doc = normalizePluginViewDocument({
      view_id: 'pr-10', layout_hash: 'h-10', data_rev: 1, title: 'PR #10',
      state_json: JSON.stringify({ detail_tab: 'overview' }),
    })!;
    usePluginStore.setState((s) => ({
      views: {
        ...s.views,
        [viewKey]: {
          key: viewKey, daemonId: 'node-1', nodeKey: 'node-1', workspaceScope: '/ws/repo',
          pluginId: 'verdor-github', viewId: 'pr-10', slot: 'sheet', layoutHash: 'h-10',
          dataRev: 1, document: doc, state: { detail_tab: 'overview' }, updatedAt: Date.now(),
        },
      },
    }));

    const scoped = {
      getPluginView: vi.fn(async () => ({ notModified: true, layoutUnchanged: false, patches: [], document: null })),
    };
    setVerdorClientForTests({ ...scoped, forNode: vi.fn(() => scoped) } as unknown as VerdorClient);

    usePluginStore.getState().seedPendingViewState('verdor-github', 'pr-10', 'sheet', { detail_tab: 'checks' }, '/ws/repo', 'node-1');
    expect(usePluginStore.getState().views[viewKey]?.state.detail_tab).toBe('checks');

    // 用户手切至 files，后续 SWR notModified 不得将 Tab 回滚为 checks
    usePluginStore.getState().updateLocalViewState('verdor-github', 'pr-10', 'sheet', 'detail_tab', 'files', '/ws/repo');
    const afterSwr = await usePluginStore.getState().loadPluginView({
      pluginId: 'verdor-github', workspaceRoot: '/ws/repo', viewId: 'pr-10', slot: 'sheet',
    });
    expect(afterSwr?.state.detail_tab).toBe('files');

    // 未缓存视图写入 pending 种子后，若先触发 updateLocalViewState 应顺手清除该 key 残留种子
    usePluginStore.getState().seedPendingViewState('verdor-github', 'pr-11', 'sheet', { detail_tab: 'checks' }, '/ws/repo', 'node-1');
    usePluginStore.getState().updateLocalViewState('verdor-github', 'pr-11', 'sheet', 'detail_tab', 'files', '/ws/repo');
    scoped.getPluginView.mockResolvedValueOnce({
      notModified: false, layoutUnchanged: false, patches: [],
      document: normalizePluginViewDocument({
        view_id: 'pr-11', layout_hash: 'h-11', data_rev: 1, title: 'PR #11',
        state_json: JSON.stringify({ detail_tab: 'overview' }),
      }) as never,
    });
    const loaded11 = await usePluginStore.getState().loadPluginView({
      pluginId: 'verdor-github', workspaceRoot: '/ws/repo', viewId: 'pr-11', slot: 'sheet',
    });
    expect(loaded11?.state.detail_tab).toBe('overview');
  });

  it('[P1-3] executePluginNavigateTarget 0 挂载严格 Fail-Closed，且动作抛错/失败捕获后推非阻塞错误 Toast', async () => {
    registerProjectPathContextProvider({
      getContext: () => ({ focusWorkspaceRoot: '/ws/repo', mounts: [], activeMount: null, projectionDirs: [], registeredRepos: [] }),
      switchActiveMount: vi.fn(),
    });
    expect(
      useUiStore.getState().executePluginNavigateTarget({
        module: 'files', mountId: 'm-removed', relativePath: 'src/a.ts', line: 1, staged: false,
      }),
    ).toBe(false);

    usePluginStore.setState({ activeNodeId: 'node-1', plugins: [makeGithubPlugin()] });
    const scoped = { invokePluginAction: vi.fn(async () => { throw new Error('rpc down'); }) };
    setVerdorClientForTests({ ...scoped, forNode: vi.fn(() => scoped) } as unknown as VerdorClient);

    const invokeAct = {
      id: 'inv-fail', label: '重跑检查', icon: 'play', tone: 'primary',
      kind: 'PLUGIN_TOOL_ACTION_KIND_INVOKE_ACTION' as const, targetId: 'rerun', payloadJson: '{}', requiresConfirmation: false,
    };
    const res = await executePluginToolAction({ pluginId: 'verdor-github', nodeId: 'node-1', action: invokeAct });
    expect(res).toEqual({ ok: false, reason: 'rpc down' });

    const ok = await runPluginToolCardAction({
      pluginId: 'verdor-github', action: invokeAct, nodeId: 'node-1', sessionId: 'sess-1',
      workspaceRoot: '/ws/repo', failureToastMessage: '未能完成「重跑检查」，请稍后重试',
    });
    expect(ok).toBe(false);
    expect(useUiStore.getState().toasts.at(-1)).toMatchObject({
      level: 'error', message: '未能完成「重跑检查」，请稍后重试',
    });
  });
});

describe('P1-1 / P2-1 / P2-2 / P2-3：多机按需刷新、水合门控、通配清理、list 子节点与有限 percent', () => {
  beforeEach(resetAll);
  afterEach(() => {
    registerActiveSessionIdGetter(() => '');
    vi.restoreAllMocks();
  });

  it('[P1-1] 切入已在线但未水合的远端节点自动触发一次 refreshPlugins，且 loading 水合期不误显已停用提示', async () => {
    const devA = makeDevice('node-a', 'connected');
    const devB = makeDevice('node-b', 'connected');
    const devC = makeDevice('node-c', 'disconnected');
    useConnectionStore.setState({
      devices: [devA, devB, devC],
      devicesById: { 'node-a': devA, 'node-b': devB, 'node-c': devC },
      focusedNodeId: 'node-a', activeNodeId: 'node-a',
    });

    const listPluginsB = vi.fn(async () => ({ plugins: [makeGithubPlugin()], pluginsEnabled: true }));
    const listPluginsC = vi.fn(async () => ({ plugins: [], pluginsEnabled: true }));
    setVerdorClientForTests({
      forNode: vi.fn((nid: string) => ({
        listPlugins: nid === 'node-b' ? listPluginsB : listPluginsC,
        listPluginSlashCommands: vi.fn(async () => ({ commands: [] })),
        listPendingPluginApprovals: vi.fn(async () => ({ approvals: [] })),
      })),
    } as unknown as VerdorClient);

    projectNodeStoresForFocus('node-b');
    expect(listPluginsB).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    await Promise.resolve();
    expect(usePluginStore.getState().plugins).toHaveLength(1);
    expect(usePluginStore.getState().pluginsLoaded).toBe(true);

    // 切离再切回已水合节点不重复拉取；切至离线节点不触发拉取
    projectNodeStoresForFocus('node-c');
    expect(listPluginsC).not.toHaveBeenCalled();
    projectNodeStoresForFocus('node-b');
    expect(listPluginsB).toHaveBeenCalledTimes(1);

    // loading=true 且 plugins=[] 期间绝不误显「该扩展当前已停用」
    usePluginStore.setState({ activeNodeId: 'node-b', plugins: [], loading: true, pluginsLoaded: false });
    const meta = normalizeToolInvocationMeta({
      origin: 'TOOL_ORIGIN_VERDOR_PLUGIN', phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
      plugin: {
        plugin_id: 'verdor-github', title: 'PR 检查完成', card_schema_version: 1,
        actions: [{ id: 'o1', label: '查看详情', kind: 1, target_id: 'pr-1' }],
      },
    })!;
    const hydratingHtml = renderToStaticMarkup(
      React.createElement(PluginToolStepCard, { tool: makeTool(meta), meta, detail: meta.plugin, nodeId: 'node-b', sessionId: 'sess-1' }),
    );
    expect(hydratingHtml).not.toContain('plugin-tool-disabled-hint');
    expect(hydratingHtml).not.toContain('该扩展当前已停用');

    // 首轮加载结束仍无该插件时才显示停用降级提示
    usePluginStore.setState({ activeNodeId: 'node-b', plugins: [], loading: false, pluginsLoaded: true });
    const settledHtml = renderToStaticMarkup(
      React.createElement(PluginToolStepCard, { tool: makeTool(meta), meta, detail: meta.plugin, nodeId: 'node-b', sessionId: 'sess-1' }),
    );
    expect(settledHtml).toContain('data-slot="plugin-tool-disabled-hint"');
    expect(settledHtml).toContain('该扩展当前已停用');
  });

  it('[P2-1] plugin-tool-progress.store 将 default 与空 nodeId 作为未定节点通配，且 deleteSession 顺手清进度', async () => {
    const pStore = usePluginToolProgressStore.getState();
    const makeCb = (nodeId: string | undefined, sid: string, eid: string, tcid: string) => ({
      ...(nodeId !== undefined ? { nodeId } : {}),
      callbackId: '1', timestampUnixMs: '1700000001000', sessionId: sid, turnId: 't1',
      topic: 'CALLBACK_TOPIC_PLUGIN_TOOL_PROGRESS' as const, payload: 'pluginToolProgress' as const,
      pluginToolProgress: normalizePluginToolProgressCallback({
        execution_id: eid, tool_call_id: tcid, plugin_id: 'verdor-github', seq: '1',
        phase: 'NATIVE_TOOL_PHASE_RUNNING', headline: '运行中',
      })!,
    });

    pStore.ingestCallbackFrame(makeCb('node-1', 'sess-w', 'exec-1', 'tc-1'));
    expect(selectPluginToolProgress(usePluginToolProgressStore.getState(), { nodeId: 'default', sessionId: 'sess-w', executionId: 'exec-1' })?.executionId).toBe('exec-1');
    expect(selectPluginToolProgress(usePluginToolProgressStore.getState(), { nodeId: '', sessionId: 'sess-w', toolCallId: 'tc-1' })?.executionId).toBe('exec-1');
    expect(selectPluginToolProgress(usePluginToolProgressStore.getState(), { nodeId: 'node-2', sessionId: 'sess-w', executionId: 'exec-1' })).toBeNull();

    pStore.clearExecution({ nodeId: 'default', sessionId: 'sess-w', executionId: 'exec-1' });
    expect(Object.keys(usePluginToolProgressStore.getState().byExecutionKey)).toHaveLength(0);

    // clearSession('sess-w', 'default') 通配清除具体节点条目
    pStore.ingestCallbackFrame(makeCb('node-1', 'sess-w', 'exec-2', 'tc-2'));
    pStore.clearSession('sess-w', 'default');
    expect(Object.keys(usePluginToolProgressStore.getState().byExecutionKey)).toHaveLength(0);

    // deleteSession 与 sessionChanged(deleted) 均顺手清理进度
    pStore.ingestCallbackFrame(makeCb('node-1', 'sess-del', 'exec-del', 'tc-del'));
    const delClient = { deleteSession: vi.fn(async () => ({})), listSessions: vi.fn(async () => ({ sessions: [] })) };
    setVerdorClientForTests({ ...delClient, forNode: vi.fn(() => delClient) } as unknown as VerdorClient);
    await useSessionStore.getState().deleteSession({ sessionId: 'sess-del', nodeId: 'node-1' });
    expect(Object.keys(usePluginToolProgressStore.getState().byExecutionKey)).toHaveLength(0);
  });

  it('[P2-2 / P2-3] CompactTimelineSdui 放行 list.children（上限 12）且 normalizePluginToolProgressCallback 拒绝残缺 _percent 产出 NaN', () => {
    const rawList = JSON.stringify({
      id: 'l1', kind: 'list', label: '检查列表',
      children: [
        { id: 'bad-btn', kind: 'button', label: '禁渲染', action_id: 'evil' },
        ...Array.from({ length: 15 }, (_, i) => ({
          id: `t-${i}`, kind: 'text', text: `第 ${i + 1} 项`, action_id: 'strip_me', data_key: 'strip_key',
        })),
      ],
    });
    const cleaned = sanitizeCompactTimelineSduiNodes(rawList);
    expect(cleaned).toHaveLength(1);
    expect(cleaned[0]?.children).toHaveLength(12);
    expect(cleaned[0]?.children?.every((c) => c.kind === 'text' && !c.actionId && !c.dataKey)).toBe(true);
    const html = renderToStaticMarkup(React.createElement(CompactTimelineSdui, { compactSduiJson: rawList }));
    expect(html).toContain('第 12 项');
    expect(html).not.toContain('第 13 项');
    expect(html).not.toContain('<button');

    // [P2-3] 残缺 { _percent: 'percent' } 或非有限值绝不产出 NaN
    expect(normalizePluginToolProgressCallback({ execution_id: 'e1', _percent: 'percent' })?.percent).toBeUndefined();
    expect(normalizePluginToolProgressCallback({ execution_id: 'e1', _percent: 'percent' })?._percent).toBeUndefined();
    expect(normalizePluginToolProgressCallback({ execution_id: 'e1', _percent: 'percent', percent: 'abc' })?.percent).toBeUndefined();
    expect(normalizePluginToolProgressCallback({ execution_id: 'e1', _percent: 'percent', percent: Number.NaN })?.percent).toBeUndefined();
    expect(normalizePluginToolProgressCallback({ execution_id: 'e1', percent: '42.4' })).toMatchObject({ percent: 42, _percent: 'percent' });
  });
});
