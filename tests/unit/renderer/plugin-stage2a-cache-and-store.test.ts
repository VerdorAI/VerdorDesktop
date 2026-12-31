// @vitest-environment node
/**
 * Stage 2A 专项单元测试：
 * - 共享插件 v2 DTO 归一化与旧版守护进程默认值兼容；
 * - Electron / Web 适配器 `QueryPluginData`、`List/Track/UntrackPluginBoardStatus` 与 `UNIMPLEMENTED` 降级；
 * - `viewCache` v2（`verdor-plugin-sdui-cache-v2`）节点/工作区双层隔离、`PluginDataSliceCache` 并发去重与 ETag 304 零重传续期；
 * - `plugin.store` 会话级看板乐观登记/移除失败回滚、`revalidatingByViewKey` 与 `PluginUiEffectNotice` 联动；
 * - `ui.store` 蓝图槽位同步、`openPluginInPane` 0ms 乐观展开与 `executePluginNavigateTarget` 安全跳转拦截。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient, VerdorDesktopApi } from '@shared/contracts/desktop-api';
import {
  normalizePluginBoardStatusItem,
  normalizePluginInfo,
  normalizePluginSecretKeyStatus,
  normalizePluginUiEffectNotice,
  normalizePluginUiNavigateTarget,
  normalizePluginViewDocument,
  normalizeProtoLinkCard,
  type PluginInfoDto,
  type QueryPluginDataInput,
  type QueryPluginDataResult,
} from '@shared/types/index';
import {
  PLUGIN_VIEW_CACHE_IDB_NAME,
  buildPluginDataSliceCacheKey,
  buildPluginViewCacheKey,
  sharedPluginDataSliceCache,
  sharedPluginViewCache,
} from '@/features/plugins/sdui/viewCache';
import {
  createElectronAdapter,
  createWebAdapter,
  resetVerdorClientForTests,
  setVerdorClientForTests,
} from '@/platform';
import { registerActiveSessionIdGetter } from '@/stores/activeSessionBridge';
import { buildPluginBoardSessionKey, usePluginStore } from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { registerProjectPathContextProvider } from '@/stores/workspace/pathResolver';

function makeV2GithubPlugin(overrides: Partial<PluginInfoDto> = {}): PluginInfoDto {
  return normalizePluginInfo({
    plugin_id: 'verdor-github',
    display_name: 'GitHub',
    version: '0.2.0',
    source: 'PLUGIN_SOURCE_KIND_BUILTIN',
    runtime_kind: 'PLUGIN_RUNTIME_KIND_BUILTIN',
    state: 'PLUGIN_LIFECYCLE_STATE_READY',
    trusted: true,
    enabled: true,
    abilities_provides: ['ui.right_side@v1', 'ui.sdui@v1', 'board.status@v1'],
    right_side: {
      register: true,
      title: 'GitHub',
      icon: 'GitPullRequest',
      ui_mode: 'declarative',
      sheet_enabled: true,
      sheet_policy: 'sheet-on-select',
      default_width_ratio: 0.75,
      chrome_mode: 'edge',
      keep_alive: true,
      registered_views: [
        {
          view_id: 'pr-',
          slot: 'sheet',
          title: 'Pull Request',
          skeleton_kind: 'diff',
          stale_after_ms: 30_000,
          optimistic_title_template: '#{{number}} {{title}}',
          optimistic_subtitle_template: '{{owner}}/{{repo}}',
        },
      ],
    },
    links: [
      {
        id: 'gh-pr',
        patterns: ['https://github.com/{owner}/{repo}/pull/{number}'],
        icon: 'GitPullRequest',
        open_view_id_template: 'pr-{{owner}}/{{repo}}#{{number}}',
        open_sheet: true,
      },
    ],
    ...overrides,
  });
}

describe('Stage 2A · 插件通信全链路、切片缓存 v2、会话看板与 0ms 乐观展开基座', () => {
  beforeEach(() => {
    vi.useRealTimers();
    resetVerdorClientForTests();
    sharedPluginViewCache.clear();
    sharedPluginDataSliceCache.clear();
    usePluginStore.getState().reset();
    useUiStore.getState().reset();
    useWorkspaceStore.getState().reset();
    registerActiveSessionIdGetter(() => 'sess-active');
  });

  afterEach(() => {
    registerActiveSessionIdGetter(() => '');
    vi.restoreAllMocks();
  });

  it('归一化 v2 DTO 字段并保持旧版守护进程响应 100% 默认值兼容', () => {
    const legacy = normalizePluginInfo({
      pluginId: 'legacy-plugin',
      abilitiesProvides: ['ui.right_side@v1'],
      rightSide: { register: true, title: 'Legacy', sheetEnabled: false },
      links: [{ id: 'r1', patterns: ['https://example.com/{id}'] }],
    });
    expect(legacy.supportsBoardTracking).toBe(false);
    expect(legacy.rightSide).toMatchObject({ chromeMode: 'default', keepAlive: false, registeredViews: [] });
    expect(legacy.links[0]).toMatchObject({ openViewIdTemplate: '', openSheet: false });

    const v2 = makeV2GithubPlugin();
    expect(v2.supportsBoardTracking).toBe(true);
    expect(v2.rightSide).toMatchObject({ chromeMode: 'edge', keepAlive: true });
    expect(v2.rightSide?.registeredViews?.[0]).toMatchObject({
      viewId: 'pr-', slot: 'sheet', skeletonKind: 'diff', staleAfterMs: 30_000,
    });
    expect(v2.links[0]).toMatchObject({ openViewIdTemplate: 'pr-{{owner}}/{{repo}}#{{number}}', openSheet: true });

    expect(
      normalizePluginSecretKeyStatus({
        key: 'github_token', configured: true, updated_unix_ms: '1700000000000',
        auth_method: 'oauth_device', account_login: 'xiaolfeng', account_host: 'github.com',
      }),
    ).toEqual({
      key: 'github_token', configured: true, updatedUnixMs: 1700000000000,
      authMethod: 'oauth_device', accountLogin: 'xiaolfeng', accountHost: 'github.com',
    });

    const card = normalizeProtoLinkCard({
      template: 'reference', title: 'PR #251', openViewId: 'pr-verdor/desktop#251', openSheet: true,
    });
    expect(card).toMatchObject({ openViewId: 'pr-verdor/desktop#251', openSheet: true });

    const doc = normalizePluginViewDocument({
      view_id: 'pr-251', layout_hash: 'lh-2', data_rev: 5,
      chrome_mode: 'edge', stale_after_ms: 15_000, revalidating_hint: true,
      root: {
        id: 'tree-1', kind: 'file_tree', client_only: true,
        link_target_id: 'diff-main-go', optimistic_sheet_json: '{"viewId":"pr-251"}', data_key: 'pr:251:files',
      },
    });
    expect(doc).toMatchObject({
      chromeMode: 'edge', staleAfterMs: 15_000, revalidatingHint: true,
      root: { clientOnly: true, linkTargetId: 'diff-main-go', optimisticSheetJson: '{"viewId":"pr-251"}', dataKey: 'pr:251:files' },
    });
    expect(normalizePluginUiNavigateTarget({ module: 'shell', relativePath: 'a.ts' })).toBeNull();
    expect(normalizePluginBoardStatusItem({ plugin_id: 'gh', id: '1', label: 'PR #1' })).toMatchObject({
      pluginDisplayName: 'gh', lifecycle: 'active', trackSource: 'ambient', openSheet: false, removable: false,
    });
  });

  it('Electron 与 Web 适配器对旧版守护进程 QueryPluginData UNIMPLEMENTED 优雅降级并兼容新旧看板入参', async () => {
    const legacyElectron = createElectronAdapter({} as VerdorDesktopApi);
    await expect(
      legacyElectron.queryPluginData!({ pluginId: 'verdor-github', dataKey: 'pr:1:files' }),
    ).resolves.toMatchObject({
      notModified: false, etag: '', payloadJson: '', staleAfterMs: 0, errorReason: 'UNSUPPORTED', unimplemented: true,
    });

    const requests: Array<{ url: string; body: unknown }> = [];
    const webClient = createWebAdapter({
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        requests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : {} });
        if (url.endsWith('/Handshake')) {
          return new Response(JSON.stringify({ daemonId: 'daemon-web-1', daemonVersion: '0.2.0', protocolVersion: 'v1' }), { status: 200 });
        }
        if (url.endsWith('/QueryPluginData')) return new Response('unimplemented', { status: 501 });
        if (url.endsWith('/ListPluginBoardStatus')) {
          return new Response(JSON.stringify({
            items: [{ plugin_id: 'verdor-github', id: 'pr:251', label: '#251', lifecycle: 'completed', track_source: 'manual', open_view_id: 'pr-a/b#251', open_sheet: true, removable: true }],
          }), { status: 200 });
        }
        return new Response('{}', { status: 200 });
      }) as typeof globalThis.fetch,
    });

    await webClient.connect({
      mode: 'remote', remote: { transport: 'connect_https', baseUrl: 'https://node.example.com', bearerToken: 't' },
    });
    await expect(
      webClient.queryPluginData!({ pluginId: 'verdor-github', dataKey: 'pr:251:files' }),
    ).resolves.toMatchObject({ errorReason: 'UNSUPPORTED', unimplemented: true });

    const items = await webClient.listPluginBoardStatus!({ workspaceRoot: '/ws/app', sessionId: 'sess-9' });
    expect(requests.find((r) => r.url.endsWith('/ListPluginBoardStatus'))?.body).toEqual({ workspaceRoot: '/ws/app', sessionId: 'sess-9' });
    expect(items[0]).toMatchObject({ lifecycle: 'completed', trackSource: 'manual', openViewId: 'pr-a/b#251', openSheet: true, removable: true });
  });

  it('viewCache v2 隔离多节点/多工作区，QueryPluginData 实现并发去重、SWR 命中与 ETag 304 零重传续期', async () => {
    expect(PLUGIN_VIEW_CACHE_IDB_NAME).toBe('verdor-plugin-sdui-cache-v2');
    const k1 = buildPluginViewCacheKey('node-A', '/repo-1', 'verdor-github', 'main', 'compact');
    const k2 = buildPluginViewCacheKey('verdor-github', 'main', 'compact', 'node-A', '/repo-1');
    const kOtherRepo = buildPluginViewCacheKey({ nodeKey: 'node-A', workspaceScope: '/repo-2', pluginId: 'verdor-github', viewId: 'main', slot: 'compact' });
    expect(k1).toBe('node-A::/repo-1::verdor-github::main::compact');
    expect(k2).toBe(k1);
    expect(kOtherRepo).not.toBe(k1);

    let resolveSecondView!: (v: unknown) => void;
    const getPluginViewMock = vi.fn()
      .mockResolvedValueOnce({ notModified: false, layoutUnchanged: false, document: normalizePluginViewDocument({ viewId: 'main', layoutHash: 'lh-1', dataRev: 1, title: 'Repo 1 View' }), patches: [] })
      .mockResolvedValueOnce({ notModified: false, layoutUnchanged: false, document: normalizePluginViewDocument({ viewId: 'main', layoutHash: 'lh-2', dataRev: 1, title: 'Repo 2 View' }), patches: [] })
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecondView = resolve; }));

    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T10:00:00Z'));

    let rpcCount = 0;
    const queryPluginDataMock = vi.fn(async (req: QueryPluginDataInput): Promise<QueryPluginDataResult> => {
      rpcCount += 1;
      await Promise.resolve();
      if (req.knownEtag === 'etag-v1') return { notModified: true, etag: 'etag-v1', payloadJson: '', staleAfterMs: 10_000 };
      return { notModified: false, etag: 'etag-v1', payloadJson: '{"files":["client.go"]}', staleAfterMs: 10_000 };
    });

    setVerdorClientForTests({ getPluginView: getPluginViewMock, queryPluginData: queryPluginDataMock } as unknown as VerdorClient);

    const vRepo1 = await usePluginStore.getState().loadPluginView({ pluginId: 'verdor-github', workspaceRoot: '/repo-1', viewId: 'main', slot: 'compact' });
    const vRepo2 = await usePluginStore.getState().loadPluginView({ pluginId: 'verdor-github', workspaceRoot: '/repo-2', viewId: 'main', slot: 'compact' });
    expect(vRepo1?.document.title).toBe('Repo 1 View');
    expect(vRepo2?.document.title).toBe('Repo 2 View');
    expect(getPluginViewMock.mock.calls[1]?.[0]).toMatchObject({ workspaceRoot: '/repo-2', knownLayoutHash: '' });

    const repo1Key = buildPluginViewCacheKey('local', '/repo-1', 'verdor-github', 'main', 'compact');
    const pendingRevalidate = usePluginStore.getState().loadPluginView({ pluginId: 'verdor-github', workspaceRoot: '/repo-1', viewId: 'main', slot: 'compact' });
    expect(usePluginStore.getState().revalidatingByViewKey[repo1Key]).toBe(true);
    expect(usePluginStore.getState().views[repo1Key]?.document.title).toBe('Repo 1 View');
    resolveSecondView({ notModified: true, layoutUnchanged: true, document: null, patches: [] });
    await pendingRevalidate;
    expect(usePluginStore.getState().revalidatingByViewKey[repo1Key]).toBeUndefined();

    const [r1, r2, r3] = await Promise.all([
      usePluginStore.getState().queryPluginData({ pluginId: 'verdor-github', workspaceRoot: '/repo-1', dataKey: 'pr:251:files', paramsJson: '{"b":2,"a":1}' }),
      usePluginStore.getState().queryPluginData({ pluginId: 'verdor-github', workspaceRoot: '/repo-1', dataKey: 'pr:251:files', paramsJson: '{"a":1,"b":2}' }),
      usePluginStore.getState().queryPluginData({ pluginId: 'verdor-github', workspaceRoot: '/repo-1', dataKey: 'pr:251:files', paramsJson: '{"a":1,"b":2}' }),
    ]);
    expect(rpcCount).toBe(1);
    expect([r1.payloadJson, r2.payloadJson, r3.etag]).toEqual(['{"files":["client.go"]}', '{"files":["client.go"]}', 'etag-v1']);

    vi.advanceTimersByTime(5_000);
    const freshHit = await usePluginStore.getState().queryPluginData({ pluginId: 'verdor-github', workspaceRoot: '/repo-1', dataKey: 'pr:251:files', paramsJson: '{"a":1,"b":2}' });
    expect(rpcCount).toBe(1);
    expect(freshHit).toMatchObject({ notModified: true, payloadJson: '{"files":["client.go"]}' });

    vi.advanceTimersByTime(6_000);
    const renewedHit = await usePluginStore.getState().queryPluginData({ pluginId: 'verdor-github', workspaceRoot: '/repo-1', dataKey: 'pr:251:files', paramsJson: '{"a":1,"b":2}' });
    expect(rpcCount).toBe(2);
    expect(queryPluginDataMock).toHaveBeenLastCalledWith(expect.objectContaining({ knownEtag: 'etag-v1' }));
    expect(renewedHit).toMatchObject({ notModified: true, payloadJson: '{"files":["client.go"]}' });

    const sliceKey = buildPluginDataSliceCacheKey('local', '/repo-1', 'verdor-github', 'pr:251:files', '{"a":1,"b":2}');
    expect(sharedPluginDataSliceCache.get(sliceKey)?.etag).toBe('etag-v1');
  });

  it('会话级看板状态乐观置顶/移除回滚、0ms 乐观展开 Sheet 与 ui:navigate 安全定位', async () => {
    const plugin = makeV2GithubPlugin();
    let resolveTrack!: (v: unknown) => void;
    const listBoardMock = vi.fn(async (input?: unknown) => {
      const sid = typeof input === 'object' && input ? (input as { sessionId?: string }).sessionId : '';
      return [normalizePluginBoardStatusItem({ pluginId: 'verdor-github', id: `item-${sid || 'ws'}`, label: `PR ${sid || 'ws'}`, trackSource: 'mcp' })];
    });
    const trackMock = vi.fn(() => new Promise((resolve) => { resolveTrack = resolve; }));
    const untrackMock = vi.fn(async () => ({ ok: false, items: [], errorReason: 'PERMISSION_DENIED' }));

    setVerdorClientForTests({
      listPlugins: vi.fn(async () => ({ plugins: [plugin], pluginsEnabled: true })),
      listPluginBoardStatus: listBoardMock,
      trackPluginBoardStatus: trackMock,
      untrackPluginBoardStatus: untrackMock,
    } as unknown as VerdorClient);

    await usePluginStore.getState().refreshPlugins('/repo-1');
    const slot = useUiStore.getState().rightSidePluginSlots['plugin:verdor-github'];
    expect(slot).toMatchObject({ chromeMode: 'edge', keepAlive: true, supportsBoardTracking: true });
    expect(slot?.registeredViews).toHaveLength(1);

    const opened = useUiStore.getState().openPluginInPane(0, 'verdor-github', {
      viewId: 'pr-verdor/daemon#251', openSheet: true, optimisticTitle: '#251 开放插件 RSide v2', optimisticSubtitle: 'verdor/daemon',
    });
    expect(opened).toBe(true);
    expect(useUiStore.getState().panes[0]).toMatchObject({ activePluginTabId: 'plugin:verdor-github', selectedItemPath: 'pr-verdor/daemon#251', sheetOpen: true });
    expect(usePluginStore.getState().optimisticSheetByPlugin['verdor-github']).toEqual({
      viewId: 'pr-verdor/daemon#251', title: '#251 开放插件 RSide v2', subtitle: 'verdor/daemon', skeletonKind: 'diff',
    });

    await usePluginStore.getState().loadBoardStatus({ workspaceRoot: '/repo-1', sessionId: 'sess-active' });
    await usePluginStore.getState().loadBoardStatus({ workspaceRoot: '/repo-1', sessionId: 'sess-bg' });
    expect(usePluginStore.getState().boardStatusItems[0]?.id).toBe('item-sess-active');
    expect(usePluginStore.getState().boardStatusBySession[buildPluginBoardSessionKey('sess-bg')]?.[0]?.id).toBe('item-sess-bg');

    const trackPromise = usePluginStore.getState().trackPluginBoardStatus({
      pluginId: 'verdor-github', sessionId: 'sess-active', targetKey: 'pr:300', displayHint: '#300 Manual Pin', source: 'manual',
    });
    expect(usePluginStore.getState().boardStatusItems.map((i) => i.id)).toEqual(['pr:300', 'item-sess-active']);
    resolveTrack({ ok: true, item: normalizePluginBoardStatusItem({ pluginId: 'verdor-github', id: 'pr:300', label: '#300 Manual Pin', trackSource: 'manual' }), items: [] });
    await trackPromise;

    const untrackRes = await usePluginStore.getState().untrackPluginBoardStatus({
      pluginId: 'verdor-github', sessionId: 'sess-active', itemId: 'pr:300',
    });
    expect(untrackRes.ok).toBe(false);
    expect(usePluginStore.getState().boardStatusItems.map((i) => i.id)).toEqual(['pr:300', 'item-sess-active']);

    registerProjectPathContextProvider({
      getContext: () => ({
        focusWorkspaceRoot: '/repo-1',
        mounts: [{
          mountId: 'm-daemon', repoId: 'r1', mountAlias: 'VerdorDaemon',
          originRootPath: '/ws/VerdorDaemon', activeTargetPath: '/ws/VerdorDaemon',
          activeWorktreeBranch: 'main', isWorktree: false, status: 'active', sortOrder: 0,
          mountKind: 'repo_link', remoteUrl: '', cloneRef: '', cloneDepth: 0, parentMountId: '', autoAttachNewWorktrees: false,
        }],
        activeMount: null, projectionDirs: [], registeredRepos: [],
      }),
      switchActiveMount: vi.fn(),
    });

    expect(useUiStore.getState().executePluginNavigateTarget({ module: 'files', mountId: 'm-daemon', relativePath: '../etc/passwd', line: 10, staged: false })).toBe(false);
    expect(useUiStore.getState().executePluginNavigateTarget({ module: 'files', mountId: 'm-unauthorized', relativePath: 'cmd/main.go', line: 10, staged: false })).toBe(false);

    const effectNotice = normalizePluginUiEffectNotice({
      plugin_id: 'verdor-github', workspace_root: '/ws/VerdorDaemon', session_id: 'sess-active', refresh_board_status: true,
      navigate_target: { module: 'files', mount_id: 'm-daemon', relative_path: 'plugins/github/client.go', line: 42, staged: false },
    });
    usePluginStore.getState().handleNotice({ noticeId: '99', timestampUnixMs: '1700000000000', payload: 'pluginUiEffect', pluginUiEffect: effectNotice as never });

    expect(listBoardMock).toHaveBeenLastCalledWith({ workspaceRoot: '/ws/VerdorDaemon', sessionId: 'sess-active' });
    expect(useUiStore.getState().panes[0]).toMatchObject({
      activeTab: 'files', activePluginTabId: null, selectedItemPath: 'plugins/github/client.go', selectedItemRoot: '/ws/VerdorDaemon',
    });
    expect(useUiStore.getState().lastPluginNavigateTarget).toMatchObject({
      module: 'files', mountId: 'm-daemon', relativePath: 'plugins/github/client.go', line: 42, resolvedRoot: '/ws/VerdorDaemon',
    });
  });
});
