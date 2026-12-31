// @vitest-environment node
/**
 * `design/0097` / `plan/0102` Wave 3A：`<PluginToolStepCard />`、只读 `<CompactTimelineSdui />`、
 * 通配蓝图匹配、`seedPendingViewState`、受治理 4 类动作路由与时间线里程碑升格单测。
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
import {
  normalizePluginInfo,
  normalizePluginViewDocument,
  normalizeToolInvocationMeta,
  type PluginInfoDto,
  type ToolInvocationMeta__Output,
} from '@shared/types/index';
import { classifyActivityStep, type ToolCallTimelineItem } from '@/entities/timeline/index';
import {
  isMilestoneNativeToolNode,
  partitionActivityTimelineNodes,
} from '@/features/chat-timeline/ActivityTimeline';
import {
  CompactTimelineSdui,
  NativeToolStepCard,
  PLUGIN_TOOL_ICON_MAP,
  PluginToolStepCard,
  executePluginToolAction,
  resolvePluginToolIcon,
  sanitizeCompactTimelineSduiNodes,
} from '@/features/chat-timeline/native-tools';
import { buildPluginViewCacheKey, sharedPluginViewCache } from '@/features/plugins/sdui/viewCache';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform';
import { registerActiveSessionIdGetter } from '@/stores/activeSessionBridge';
import { usePluginToolProgressStore } from '@/stores/plugin-tool-progress.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import { matchPluginRegisteredView, useUiStore } from '@/stores/ui.store';
import { registerProjectPathContextProvider } from '@/stores/workspace/pathResolver';

function makePluginTool(
  meta: ToolInvocationMeta__Output,
  overrides: Partial<ToolCallTimelineItem> = {},
): ToolCallTimelineItem {
  return {
    id: 'item-plugin-1', kind: 'tool_call', turnId: 'turn-1', timestampUnixMs: 1_700_000_000_000,
    toolCallId: 'tc-p1', toolName: 'plugin__verdor-github__get_pr_checks', inputJson: '{}',
    output: '', status: 'completed', isError: false,
    activity: classifyActivityStep('plugin__verdor-github__get_pr_checks', '{}'),
    toolMeta: meta, ...overrides,
  };
}

function makeRichGithubPlugin(overrides: Partial<PluginInfoDto> = {}): PluginInfoDto {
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
        { view_id: 'pr-*', slot: 'sheet', title: 'Pull Request', skeleton_kind: 'diff' },
        { view_id: 'issue-{{owner}}/{{repo}}#{{number}}', slot: 'sheet', title: 'Issue' },
      ],
    },
    windows: [
      { window_key: 'checks-panel', preset: 'panel', ui_mode: 'declarative', title: 'CI 检查', view_id: 'main' },
    ],
    ...overrides,
  });
}

function resetAllStores() {
  resetVerdorClientForTests();
  sharedPluginViewCache.clear();
  usePluginToolProgressStore.getState().reset();
  usePluginStore.getState().reset();
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
  registerActiveSessionIdGetter(() => 'sess-1');
}

describe('PluginToolStepCard · 兼容降级、运行态单通道扫光与只读紧凑 SDUI', () => {
  beforeEach(resetAllStores);
  afterEach(() => {
    registerActiveSessionIdGetter(() => '');
    vi.restoreAllMocks();
  });

  it('无实时进度且无扩展字段时退化为极简单行，且 23 项白名单图标齐全', () => {
    expect(Object.keys(PLUGIN_TOOL_ICON_MAP)).toHaveLength(23);
    expect(resolvePluginToolIcon('unknown-icon-xyz')).toBe(PLUGIN_TOOL_ICON_MAP.puzzle);

    const legacyMeta = normalizeToolInvocationMeta({
      origin: 'TOOL_ORIGIN_VERDOR_PLUGIN', phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
      plugin: { plugin_id: 'legacy-ext', plugin_display_name: '旧扩展', tool_name: 'sync_data' },
    })!;
    const html = renderToStaticMarkup(
      React.createElement(NativeToolStepCard, { tool: makePluginTool(legacyMeta), meta: legacyMeta }),
    );
    expect(html).toContain('data-slot="plugin-tool-legacy-row"');
    expect(html).toContain('sync_data');
    expect(html).toContain('扩展 · 旧扩展');
  });

  it('运行态仅标题组挂扫光、徽标禁加 shimmer-text、细轨与 steps 在扫光组外，WAITING_HUMAN 停扫光切琥珀态', () => {
    usePluginToolProgressStore.getState().ingestCallbackFrame({
      nodeId: 'node-1', callbackId: '1', timestampUnixMs: '1700000001000',
      sessionId: 'sess-1', turnId: 'turn-1', topic: 'CALLBACK_TOPIC_PLUGIN_TOOL_PROGRESS',
      payload: 'pluginToolProgress',
      pluginToolProgress: {
        executionId: 'exec-live-1', toolCallId: 'tc-p1', pluginId: 'verdor-github',
        pluginDisplayName: 'GitHub', toolName: 'get_pr_checks', seq: '2',
        phase: 'NATIVE_TOOL_PHASE_RUNNING', headline: '正在检查 PR #251',
        detailText: '拉取 12 项工作流', icon: 'shield-check', tone: 'primary',
        percent: 60, _percent: 'percent', currentStep: 2, totalSteps: 3,
        badges: [{ label: '10 通过', tone: 'done' }],
        steps: [
          { id: 's1', label: '定位提交', status: 'PLUGIN_TOOL_STEP_STATUS_DONE', detail: '8a96102' },
          { id: 's2', label: '查询 CI', status: 'PLUGIN_TOOL_STEP_STATUS_RUNNING', detail: '12 项' },
        ],
        ttlMs: 15_000,
      },
    });

    const runningMeta = normalizeToolInvocationMeta({
      origin: 'TOOL_ORIGIN_VERDOR_PLUGIN', phase: 'NATIVE_TOOL_PHASE_RUNNING',
      native_execution_id: 'exec-live-1',
      plugin: { plugin_id: 'verdor-github', tool_name: 'get_pr_checks' },
    })!;
    const runningHtml = renderToStaticMarkup(
      React.createElement(PluginToolStepCard, {
        tool: makePluginTool(runningMeta, { status: 'running' }),
        meta: runningMeta, detail: runningMeta.plugin, nodeId: 'node-1', sessionId: 'sess-1',
      }),
    );

    expect(runningHtml).toContain('verdor-step-shimmer-group');
    expect(runningHtml).toContain('verdor-step-text-shimmer');
    expect(runningHtml).toContain('verdor-step-text-shimmer-muted');
    const badgeTag = runningHtml.match(/<span[^>]*data-slot="plugin-tool-badge"[^>]*>/)?.[0] ?? '';
    expect(badgeTag).toContain('var(--verdor-done)');
    expect(badgeTag).not.toContain('verdor-step-text-shimmer');
    expect(runningHtml).toContain('data-slot="plugin-tool-progress-track"');
    expect(runningHtml).toContain('h-0.5 w-full overflow-hidden rounded-full');
    expect(runningHtml).toContain('data-slot="plugin-tool-progress-steps"');
    expect(runningHtml).toContain('60%');
    expect(runningHtml).toContain('2/3');

    const waitingMeta = normalizeToolInvocationMeta({
      origin: 'TOOL_ORIGIN_VERDOR_PLUGIN', phase: 'NATIVE_TOOL_PHASE_WAITING_HUMAN',
      native_execution_id: 'exec-live-1',
      plugin: { plugin_id: 'verdor-github', title: '等待外部授权确认', card_schema_version: 1 },
    })!;
    const waitingHtml = renderToStaticMarkup(
      React.createElement(PluginToolStepCard, {
        tool: makePluginTool(waitingMeta, { status: 'running' }),
        meta: waitingMeta, detail: waitingMeta.plugin, nodeId: 'node-1', sessionId: 'sess-1',
      }),
    );
    expect(waitingHtml).not.toContain('verdor-step-shimmer-group');
    expect(waitingHtml).toContain('data-slot="plugin-tool-waiting-human"');
    expect(waitingHtml).toContain('var(--verdor-amber)');
  });

  it('CompactTimelineSdui 物理断网、10 项白名单过滤、禁交互按钮与输入框，且禁用插件动作降级为只读', () => {
    const querySpy = vi.fn();
    setVerdorClientForTests({ queryPluginData: querySpy } as unknown as VerdorClient);

    const dirtySduiJson = JSON.stringify([
      {
        id: 'root', kind: 'stack', props_json: JSON.stringify({ direction: 'horizontal' }),
        children: [
          { id: 'b1', kind: 'badge', text: '通过', tone: 'done', action_id: 'evil', data_key: 'leak:1' },
          { id: 'kv1', kind: 'kv_list', props_json: JSON.stringify({ items: [{ key: '分支', value: 'main' }] }) },
          { id: 'st1', kind: 'stat', label: '通过数', text: '10', action_id: 'click_stat' },
          { id: 'btn-evil', kind: 'button', label: '危险按钮', action_id: 'rm_rf' },
          { id: 'diff-evil', kind: 'diff_viewer', data_key: 'pr:1:diff' },
          { id: 'list1', kind: 'list', action_id: 'open', props_json: JSON.stringify({ items: [{ id: '1', title: 'lint', status: 'ok' }] }) },
          { id: 'tbl1', kind: 'table', action_id: 'row', props_json: JSON.stringify({ columns: [{ key: 'name', label: '检查项' }], rows: [{ id: '1', name: 'build' }] }) },
          { id: 'md1', kind: 'markdown', text: '检查摘要', data_key: 'leak:md', props_json: JSON.stringify({ mermaidField: 'graph' }) },
        ],
      },
    ]);

    const cleaned = sanitizeCompactTimelineSduiNodes(dirtySduiJson);
    expect(cleaned[0]?.children?.map((c) => c.kind)).toEqual(['badge', 'kv', 'stat', 'list', 'table', 'markdown']);
    expect(cleaned[0]?.children?.every((c) => !c.dataKey && !c.actionId)).toBe(true);

    const sduiHtml = renderToStaticMarkup(React.createElement(CompactTimelineSdui, { compactSduiJson: dirtySduiJson }));
    expect(sduiHtml).toContain('data-slot="compact-timeline-sdui"');
    expect(sduiHtml).toContain('select-text');
    expect(sduiHtml).not.toContain('<input');
    expect(sduiHtml).not.toContain('<button');
    expect(sduiHtml).not.toContain('危险按钮');
    expect(querySpy).not.toHaveBeenCalled();

    // 启用态：合法动作正常渲染，越权动作被 Fail-Closed 过滤
    usePluginStore.setState({ activeNodeId: 'node-1', plugins: [makeRichGithubPlugin({ grantedPermissions: [] })] });
    const terminalMeta = normalizeToolInvocationMeta({
      origin: 'TOOL_ORIGIN_VERDOR_PLUGIN', phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
      plugin: {
        plugin_id: 'verdor-github', title: '已检查 PR #251', card_schema_version: 1,
        fields: [{ label: '提交', value: '8a96102', monospace: true }],
        actions: [
          { id: 'open-pr', label: '打开 PR', kind: 1, target_id: 'pr-a/b#251' },
          { id: 'nav-unauth', label: '越权跳转', kind: 4, payload_json: '{"module":"files","mountId":"m1","relativePath":"a.ts"}' },
        ],
        compact_sdui_json: dirtySduiJson,
      },
    })!;
    const enabledHtml = renderToStaticMarkup(
      React.createElement(PluginToolStepCard, {
        tool: makePluginTool(terminalMeta), meta: terminalMeta, detail: terminalMeta.plugin,
        nodeId: 'node-1', sessionId: 'sess-1', expandedDetails: new Set(['plugin-sdui:item-plugin-1']),
      }),
    );
    expect(enabledHtml).toContain('data-slot="plugin-tool-action-btn"');
    expect(enabledHtml).toContain('打开 PR');
    expect(enabledHtml).not.toContain('越权跳转');
    expect(enabledHtml).toContain('data-slot="compact-timeline-sdui"');

    // 停用态：历史卡片动作自动降级为只读禁用并显示提示
    usePluginStore.setState({ activeNodeId: 'node-1', plugins: [makeRichGithubPlugin({ enabled: false, state: 'disabled' })] });
    const disabledHtml = renderToStaticMarkup(
      React.createElement(PluginToolStepCard, {
        tool: makePluginTool(terminalMeta), meta: terminalMeta, detail: terminalMeta.plugin,
        nodeId: 'node-1', sessionId: 'sess-1', expandedDetails: new Set(['plugin-sdui:item-plugin-1']),
      }),
    );
    expect(disabledHtml).toContain('data-slot="plugin-tool-fields"');
    expect(disabledHtml).toContain('data-slot="plugin-tool-action-disabled"');
    expect(disabledHtml).toContain('该扩展当前已停用');
    expect(disabledHtml).toContain('data-slot="compact-timeline-sdui"');
  });
});

describe('通配蓝图匹配、seedPendingViewState、4 类受治理动作路由与里程碑升格', () => {
  beforeEach(resetAllStores);
  afterEach(() => {
    registerActiveSessionIdGetter(() => '');
    vi.restoreAllMocks();
  });

  it('matchPluginRegisteredView 支持精确、末尾 * 通配、{param}/{{param}} 模板及空表仅放行 main', () => {
    const views = makeRichGithubPlugin().rightSide!.registeredViews!;
    expect(matchPluginRegisteredView(views, 'main').matched).toBe(true);
    expect(matchPluginRegisteredView(views, 'pr-VerdorAI/VerdorDaemon#251')).toMatchObject({
      matched: true, view: { viewId: 'pr-*', slot: 'sheet' },
    });
    expect(matchPluginRegisteredView(views, 'issue-VerdorAI/VerdorDaemon#42').matched).toBe(true);
    expect(matchPluginRegisteredView(views, 'unknown-123').matched).toBe(false);
    expect(matchPluginRegisteredView([], 'main', { rightSideRegister: true }).matched).toBe(true);
    expect(matchPluginRegisteredView([], 'pr-1', { rightSideRegister: true }).matched).toBe(false);
  });

  it('4 类动作 Fail-Closed 校验：OPEN_VIEW 通配+预种子、OPEN_WINDOW 禁回退、INVOKE_ACTION 不污染 main、NAVIGATE 验权', async () => {
    const plugin = makeRichGithubPlugin();
    usePluginStore.setState({ activeNodeId: 'node-1', plugins: [plugin] });
    useSessionStore.setState({ activeSessionId: 'sess-1', activeSessionKey: { nodeId: 'node-1', sessionId: 'sess-1' } });

    const mainKey = buildPluginViewCacheKey('verdor-github', 'main', 'compact', 'node-1', '/ws/repo');
    const mainDoc = normalizePluginViewDocument({ view_id: 'main', layout_hash: 'h-main', data_rev: 1, title: 'Original Main' })!;
    usePluginStore.setState((s) => ({
      views: {
        ...s.views,
        [mainKey]: {
          key: mainKey, daemonId: 'node-1', nodeKey: 'node-1', workspaceScope: '/ws/repo',
          pluginId: 'verdor-github', viewId: 'main', slot: 'compact', layoutHash: 'h-main',
          dataRev: 1, document: mainDoc, state: { tab: 'prs' }, updatedAt: Date.now(),
        },
      },
    }));

    const scopedClient = {
      getPluginView: vi.fn(async () => ({
        notModified: false, layoutUnchanged: false, patches: [],
        document: normalizePluginViewDocument({
          view_id: 'pr-VerdorAI/VerdorDaemon#251', layout_hash: 'h-pr', data_rev: 1, title: 'PR #251',
          state_json: JSON.stringify({ detail_tab: 'overview', author: 'xiaolfeng' }),
        }),
      })),
      invokePluginAction: vi.fn(async () => ({
        ok: true, patches: [],
        updatedDocument: normalizePluginViewDocument({ view_id: '', layout_hash: 'h-bad', data_rev: 9, title: 'Overwrite' }),
      })),
    };
    setVerdorClientForTests({ ...scopedClient, forNode: vi.fn(() => scopedClient) } as unknown as VerdorClient);

    const openViewRes = await executePluginToolAction({
      pluginId: 'verdor-github', nodeId: 'node-1', sessionId: 'sess-1', workspaceRoot: '/ws/repo',
      action: {
        id: 'a-view', label: '查看检查', icon: 'shield-check', tone: 'primary',
        kind: 'PLUGIN_TOOL_ACTION_KIND_OPEN_VIEW', targetId: 'pr-VerdorAI/VerdorDaemon#251',
        payloadJson: JSON.stringify({ openSheet: true, initialState: { detail_tab: 'checks' } }),
        requiresConfirmation: false,
      },
    });
    expect(openViewRes.ok).toBe(true);
    expect(useUiStore.getState().panes[0]).toMatchObject({
      activePluginTabId: 'plugin:verdor-github', selectedItemPath: 'pr-VerdorAI/VerdorDaemon#251', sheetOpen: true,
    });
    const loadedView = await usePluginStore.getState().loadPluginView({
      pluginId: 'verdor-github', workspaceRoot: '/ws/repo', sessionId: 'sess-1',
      viewId: 'pr-VerdorAI/VerdorDaemon#251', slot: 'sheet',
    });
    expect(loadedView?.state).toMatchObject({ author: 'xiaolfeng', detail_tab: 'checks' });

    const badWin = await executePluginToolAction({
      pluginId: 'verdor-github', nodeId: 'node-1',
      action: { id: 'w1', label: '非法窗', icon: '', tone: 'default', kind: 'PLUGIN_TOOL_ACTION_KIND_OPEN_WINDOW', targetId: 'missing', payloadJson: '{}', requiresConfirmation: false },
    });
    expect(badWin).toEqual({ ok: false, reason: 'window_not_registered' });

    const okWin = await executePluginToolAction({
      pluginId: 'verdor-github', nodeId: 'node-1',
      action: { id: 'w2', label: '独立窗', icon: '', tone: 'default', kind: 'PLUGIN_TOOL_ACTION_KIND_OPEN_WINDOW', targetId: 'checks-panel', payloadJson: '{}', requiresConfirmation: false },
    });
    expect(okWin.ok).toBe(true);

    const inv = await executePluginToolAction({
      pluginId: 'verdor-github', nodeId: 'node-1', sessionId: 'sess-1', workspaceRoot: '/ws/repo',
      action: { id: 'i1', label: '重试', icon: 'play', tone: 'primary', kind: 'PLUGIN_TOOL_ACTION_KIND_INVOKE_ACTION', targetId: 'rerun_checks', payloadJson: '{"pr":251}', requiresConfirmation: false },
    });
    expect(inv.ok).toBe(true);
    expect(usePluginStore.getState().views[mainKey]?.document.title).toBe('Original Main');

    registerProjectPathContextProvider({
      getContext: () => ({
        focusWorkspaceRoot: '/ws/repo',
        mounts: [{ mountId: 'm-1', repoId: 'r-1', mountAlias: 'repo', originRootPath: '/ws/repo', activeTargetPath: '/ws/repo', activeWorktreeBranch: 'main', isWorktree: false, status: 'active', sortOrder: 0, mountKind: 'repo_link', remoteUrl: '', cloneRef: '', cloneDepth: 0, parentMountId: '', autoAttachNewWorktrees: false }],
        activeMount: null, projectionDirs: [], registeredRepos: [],
      }),
      switchActiveMount: vi.fn(),
    });
    const badNav = await executePluginToolAction({
      pluginId: 'verdor-github', nodeId: 'node-1',
      action: { id: 'n1', label: '跳转', icon: '', tone: 'default', kind: 'PLUGIN_TOOL_ACTION_KIND_NAVIGATE_TARGET', targetId: '', payloadJson: JSON.stringify({ module: 'files', mountId: '', relativePath: 'src/a.ts' }), requiresConfirmation: false },
    });
    expect(badNav).toEqual({ ok: false, reason: 'navigate_forbidden' });

    const okNav = await executePluginToolAction({
      pluginId: 'verdor-github', nodeId: 'node-1',
      action: { id: 'n2', label: '跳转', icon: 'file-code', tone: 'default', kind: 'PLUGIN_TOOL_ACTION_KIND_NAVIGATE_TARGET', targetId: '', payloadJson: JSON.stringify({ module: 'files', mountId: 'm-1', relativePath: 'src/a.ts', line: 12 }), requiresConfirmation: false },
    });
    expect(okNav.ok).toBe(true);
  });

  it('isMilestoneNativeToolNode 仅升格富插件卡片与异常/待协助节点，旧版轻量插件保持可折叠归组', () => {
    const leg1 = makePluginTool(normalizeToolInvocationMeta({ origin: 'TOOL_ORIGIN_VERDOR_PLUGIN', phase: 'NATIVE_TOOL_PHASE_SUCCEEDED', plugin: { plugin_id: 'p1', tool_name: 'list' } })!, { id: 'leg-1' });
    const leg2 = makePluginTool(normalizeToolInvocationMeta({ origin: 'TOOL_ORIGIN_VERDOR_PLUGIN', phase: 'NATIVE_TOOL_PHASE_SUCCEEDED', plugin: { plugin_id: 'p1', tool_name: 'get' } })!, { id: 'leg-2' });
    const rich = makePluginTool(normalizeToolInvocationMeta({ origin: 'TOOL_ORIGIN_VERDOR_PLUGIN', phase: 'NATIVE_TOOL_PHASE_SUCCEEDED', plugin: { plugin_id: 'verdor-github', title: '已创建 PR #252', card_schema_version: 1, actions: [{ id: 'o', label: '查看 PR', kind: 1, target_id: 'pr-a/b#252' }] } })!, { id: 'rich-1' });
    expect(isMilestoneNativeToolNode(leg1)).toBe(false);
    expect(isMilestoneNativeToolNode(rich)).toBe(true);
    expect(partitionActivityTimelineNodes([leg1, leg2, rich]).map((s) => s.kind)).toEqual(['tool_group', 'milestone']);
  });
});
