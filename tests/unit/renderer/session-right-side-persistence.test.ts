import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesktopBrowserBridge } from '@shared/contracts/apis/browser';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  SESSION_RIGHT_SIDE_SCHEMA_VERSION,
  parseSessionRightSideStatePayload,
  type PersistedSessionRightPaneState,
  type SessionRightSideRecordDto,
  type SessionRightSideStatePayload,
} from '@shared/types/right-side';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { createWebAdapter } from '@/platform/web/adapter';
import { useBrowserStore } from '@/stores/browser.store';
import { useProjectStore } from '@/stores/project.store';
import {
  createDefaultSessionRightSide,
  sanitizeSessionRightSide,
  type SanitizeSessionRightSideContext,
} from '@/stores/right-side-sanitizer';
import {
  beforeLeaveSession,
  collectCurrentSessionPayload,
  enterSessionOptimistic,
  flushPendingRightSidePersistence,
  getCachedSessionRightSide,
  getRightSideSelfClientId,
  handleRightSideChangedNotice,
  hydrateSessionFromServer,
  isRightSidePersistenceUnsupported,
  markSessionRightSideDirty,
  projectRightSideGeometryForViewport,
  recordActiveDragGeometry,
  resanitizeActiveSession,
  resetCoordinatorForTest,
} from '@/stores/right-side-session.coordinator';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { EXTERNAL_WORKSPACE_ROOT, useWorkspaceStore } from '@/stores/workspace.store';

function makePane(o?: Partial<PersistedSessionRightPaneState>): PersistedSessionRightPaneState {
  return {
    open_tabs: [], active_tab: '', open_plugin_tabs: [], active_plugin_tab_id: '',
    open_file_tabs: [], sheet_open: false, custom_sheet_width: null,
    selected_item_path: '', selected_item_root: '', fs_view_mode: 'source', fs_filter: '',
    ...o,
  };
}

function makeRecord(
  sessionId: string,
  payload: SessionRightSideStatePayload,
  revision = 3,
  updatedByClientId = 'other-client',
): SessionRightSideRecordDto {
  return {
    sessionId, schemaVersion: SESSION_RIGHT_SIDE_SCHEMA_VERSION, revision,
    stateJson: JSON.stringify(payload), updatedByClientId, updatedUnixMs: 1000,
  };
}

function createMockClient(overrides?: {
  upsert?: ReturnType<typeof vi.fn>;
  getState?: ReturnType<typeof vi.fn>;
}) {
  const upsert = overrides?.upsert ?? vi.fn(async (input: { sessionId: string; stateJson: string; clientId?: string }) => ({
    state: {
      sessionId: input.sessionId, schemaVersion: SESSION_RIGHT_SIDE_SCHEMA_VERSION,
      revision: 2, stateJson: input.stateJson, updatedByClientId: input.clientId ?? '', updatedUnixMs: Date.now(),
    },
    conflict: false,
  }));
  const getState = overrides?.getState ?? vi.fn(async () => null);
  const setActiveSession = vi.fn(async () => undefined);
  const suspendSessionSurfaces = vi.fn(async () => undefined);
  const disposeSessionSurfaces = vi.fn(async () => undefined);
  const browser: Partial<DesktopBrowserBridge> = { setActiveSession, suspendSessionSurfaces, disposeSessionSurfaces };
  const client = {
    updatePreferences: vi.fn(async () => ({})),
    getSessionRightSideState: getState,
    upsertSessionRightSideState: upsert,
    deleteSessionRightSideState: vi.fn(async () => undefined),
    browser,
  } as unknown as VerdorClient;
  setVerdorClientForTests(client);
  return { upsert, getState, setActiveSession, suspendSessionSurfaces, disposeSessionSurfaces };
}

function makeCtx(o?: Partial<SanitizeSessionRightSideContext>): SanitizeSessionRightSideContext {
  return {
    validRoots: ['/repo/p1'], hasWorkspaceOrMounts: true, validMountIds: ['mnt-a1'],
    registeredPluginTabIds: ['plugin:demo-view'], pluginsReady: true,
    validTerminalTaskIds: ['task-a'], terminalTasksReady: true, isArchived: false,
    ...o,
  };
}

afterEach(() => {
  vi.useRealTimers();
  resetCoordinatorForTest();
  useUiStore.getState().reset();
  useBrowserStore.getState().reset();
  useTerminalStore.getState().reset();
  useWorkspaceStore.getState().setWorkspaceRoot('');
  useProjectStore.setState({ activeMountIdBySession: {} });
  resetVerdorClientForTests();
});

describe('会话级 Right Side 持久化、净化与协调器', () => {
  it('A/B/C 三会话（项目 1 / 项目 2 / 自由对话）往返切换 100% 独立无串味', () => {
    const mocks = createMockClient();
    const payloadA: SessionRightSideStatePayload = {
      right_open: true, right_base_width: 460, right_split: true, split_ratio: 0.45,
      panes: [
        makePane({
          open_tabs: ['files', 'git', 'browser'], active_tab: 'files',
          open_file_tabs: [
            { root: '/repo/p1', path: 'src/a.ts', pinned: true, mode: 'source', is_external: false },
            { root: '/repo/p1', path: 'src/b.ts', pinned: false, mode: 'diff', is_external: false },
            { root: EXTERNAL_WORKSPACE_ROOT, path: '/tmp/notes.md', pinned: true, mode: 'render', is_external: true },
          ],
          sheet_open: true, custom_sheet_width: 920,
          selected_item_path: 'src/a.ts', selected_item_root: '/repo/p1', fs_filter: 'src/',
        }),
        makePane({ open_tabs: ['terminal'], active_tab: 'terminal' }),
      ],
      git: { sub_view: 'history', diff_filter: 'staged', diff_view_mode: 'split' },
      terminal: { active_task_id: 'task-a' },
      workspace_context: { active_mount_id: 'mnt-a1' },
      browser: {
        'pane-0': {
          active_tab_id: 'tab-a2', preset: 'fill',
          tabs: [
            { id: 'tab-a1', url: 'http://localhost:5173/', title: 'Vite', preset: 'fill' },
            { id: 'tab-a2', url: 'https://docs.example.test/', title: 'Docs', preset: 'mobile_390' },
          ],
        },
        'pane-1': { active_tab_id: '', preset: 'fill', tabs: [] },
      },
    };

    enterSessionOptimistic('sess-A');
    hydrateSessionFromServer('sess-A', makeRecord('sess-A', payloadA, 3), makeCtx());
    expect(useUiStore.getState().rightBaseWidth).toBe(460);
    expect(useUiStore.getState().rightSplit).toBe(true);
    expect(useUiStore.getState().panes[0].openFileTabs).toHaveLength(3);
    expect(useBrowserStore.getState().byPane['pane-0'].tabs).toHaveLength(2);

    // 切会话 B（项目 2 默认模板）：未命中缓存先收起上一会话瞬态 Sheet
    beforeLeaveSession('sess-A');
    expect(mocks.suspendSessionSurfaces).toHaveBeenCalledWith('sess-A');
    enterSessionOptimistic('sess-B');
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
    expect(useUiStore.getState().panes[0].openFileTabs).toEqual([]);
    hydrateSessionFromServer(
      'sess-B', null,
      makeCtx({ validRoots: ['/repo/p2'], validMountIds: ['mnt-b1'], validTerminalTaskIds: [] }),
      { defaultCtx: { hasWorkspaceOrMounts: true, boardPlacement: 'embedded', fallbackBaseWidth: 380 } },
    );
    expect(useUiStore.getState().panes[0].openTabs).toEqual(['board', 'git', 'files']);
    expect(useWorkspaceStore.getState().gitSubView).toBe('changes');
    expect(useBrowserStore.getState().byPane['pane-0'].tabs).toHaveLength(0);

    // 切会话 C（自由对话悬浮看板模板）
    beforeLeaveSession('sess-B');
    enterSessionOptimistic('sess-C');
    hydrateSessionFromServer(
      'sess-C', null,
      makeCtx({ validRoots: [], hasWorkspaceOrMounts: false, validMountIds: [], validTerminalTaskIds: [] }),
      { defaultCtx: { hasWorkspaceOrMounts: false, boardPlacement: 'floating' } },
    );
    expect(useUiStore.getState().rightOpen).toBe(false);
    expect(useUiStore.getState().panes[0].openTabs).toEqual(['browser']);

    // 切回会话 A：0ms 命中热缓存瞬切还原全部模块态
    beforeLeaveSession('sess-C');
    expect(enterSessionOptimistic('sess-A')).not.toBeNull();
    expect(useUiStore.getState().rightBaseWidth).toBe(460);
    expect(useUiStore.getState().rightSplit).toBe(true);
    expect(useUiStore.getState().panes[0].selectedItemPath).toBe('src/a.ts');
    expect(useWorkspaceStore.getState().gitSubView).toBe('history');
    expect(useTerminalStore.getState().activeTaskId).toBe('task-a');
    expect(useProjectStore.getState().activeMountIdBySession['sess-A']).toBe('mnt-a1');
    expect(useBrowserStore.getState().byPane['pane-0'].tabs.map((t) => t.id)).toEqual(['tab-a1', 'tab-a2']);
  });

  it('挂载仓移除、插件卸载与归档态净化严格遵循 7 条确定性规则', () => {
    const raw: SessionRightSideStatePayload = {
      ...createDefaultSessionRightSide({ hasWorkspaceOrMounts: true, boardPlacement: 'embedded' }),
      right_split: true,
      panes: [
        makePane({ open_plugin_tabs: ['plugin:removed'], active_plugin_tab_id: 'plugin:removed', sheet_open: true }),
        makePane({
          open_tabs: ['files', 'git'], active_tab: 'files',
          open_file_tabs: [
            { root: '/repo/detached', path: 'orphan.ts', pinned: true, mode: 'source', is_external: false },
            { root: EXTERNAL_WORKSPACE_ROOT, path: '/outside/spec.md', pinned: false, mode: 'render', is_external: true },
          ],
          sheet_open: true, selected_item_path: 'orphan.ts', selected_item_root: '/repo/detached',
        }),
      ],
      terminal: { active_task_id: 'dead-task' },
      workspace_context: { active_mount_id: 'detached-mount' },
    };

    const cold = sanitizeSessionRightSide(raw, makeCtx({ pluginsReady: false, terminalTasksReady: false }));
    expect(cold.payload.panes[0].open_plugin_tabs).toEqual(['plugin:removed']);
    expect(cold.payload.terminal.active_task_id).toBe('dead-task');

    const clean = sanitizeSessionRightSide(raw, makeCtx({
      validRoots: ['/repo/alive'], validMountIds: ['mnt-alive'],
      registeredPluginTabIds: [], validTerminalTaskIds: ['task-alive'], isArchived: true,
    }));
    expect(clean.readOnlyFiles).toBe(true);
    expect(clean.browserAutomationDisabled).toBe(true);
    expect(clean.prunedPluginTabIds).toEqual(['plugin:removed']);
    expect(clean.prunedFileTabCount).toBe(1);
    expect(clean.payload.right_split).toBe(false);
    expect(clean.payload.panes[0].open_tabs).toEqual(['files', 'git']);
    expect(clean.payload.panes[0].open_file_tabs.map((t) => t.path)).toEqual(['/outside/spec.md']);
    expect(clean.payload.panes[0].selected_item_path).toBe('/outside/spec.md');
    expect(clean.payload.workspace_context.active_mount_id).toBe('mnt-alive');
    expect(clean.payload.terminal.active_task_id).toBe('task-alive');

    const freeRes = sanitizeSessionRightSide({
      ...createDefaultSessionRightSide({ hasWorkspaceOrMounts: true, boardPlacement: 'embedded' }),
      panes: [
        makePane({
          open_tabs: ['files'], active_tab: 'files',
          open_file_tabs: [{ root: '/repo/p1', path: 'index.ts', pinned: true, mode: 'source', is_external: false }],
          sheet_open: true, selected_item_path: 'index.ts', selected_item_root: '/repo/p1',
        }),
        makePane(),
      ],
    }, makeCtx({ validRoots: [], hasWorkspaceOrMounts: false, validMountIds: [] }));
    expect(freeRes.payload.panes[0].open_file_tabs).toEqual([]);
    expect(freeRes.payload.panes[0].selected_item_path).toBe('');
    expect(freeRes.payload.panes[0].sheet_open).toBe(false);

    // 历史持久化 JSON 残留的 worktrees 子视图与 commit: 前缀选中态必须安全净化回落
    const legacyRaw: SessionRightSideStatePayload = {
      ...createDefaultSessionRightSide({ hasWorkspaceOrMounts: true, boardPlacement: 'embedded' }),
      panes: [
        makePane({
          open_tabs: ['git'],
          active_tab: 'git',
          sheet_open: true,
          selected_item_path: 'commit:abc1234',
          selected_item_root: '/repo/p1',
        }),
        makePane(),
      ],
      git: { sub_view: 'worktrees' as unknown as 'changes', diff_filter: 'all', diff_view_mode: 'auto' },
    };
    const legacyParsed = parseSessionRightSideStatePayload(JSON.stringify(legacyRaw));
    expect(legacyParsed?.git.sub_view).toBe('changes');
    const legacySanitized = sanitizeSessionRightSide(legacyParsed!, makeCtx());
    expect(legacySanitized.payload.git.sub_view).toBe('changes');
    expect(legacySanitized.payload.panes[0].selected_item_path).toBe('');
    expect(legacySanitized.payload.panes[0].selected_item_root).toBe('');
    expect(legacySanitized.payload.panes[0].sheet_open).toBe(false);

    const legacyDirect = sanitizeSessionRightSide(legacyRaw, makeCtx());
    expect(legacyDirect.changed).toBe(true);
    expect(legacyDirect.payload.git.sub_view).toBe('changes');
    expect(legacyDirect.payload.panes[0].selected_item_path).toBe('');
    expect(legacyDirect.payload.panes[0].selected_item_root).toBe('');
    expect(legacyDirect.payload.panes[0].sheet_open).toBe(false);
  });

  it('小屏视口钳制绝不覆写大屏 storedRightBaseWidth，仅主动拖拽才触发写回', async () => {
    const mocks = createMockClient();
    const widePayload = {
      ...createDefaultSessionRightSide({ hasWorkspaceOrMounts: true, boardPlacement: 'embedded', fallbackBaseWidth: 520 }),
      right_base_width: 520,
    };
    enterSessionOptimistic('sess-wide');
    hydrateSessionFromServer('sess-wide', makeRecord('sess-wide', widePayload, 4), makeCtx());

    const projected = projectRightSideGeometryForViewport('sess-wide', {
      viewportWidth: 1024, sidebarOpen: true, sidebarWidth: 264,
    });
    expect(projected.effectiveRightBaseWidth).toBeLessThan(520);
    expect(projected.storedRightBaseWidth).toBe(520);
    expect(getCachedSessionRightSide('sess-wide')?.dirty).toBe(false);

    useUiStore.setState({ rightBaseWidth: projected.effectiveRightBaseWidth });
    expect(collectCurrentSessionPayload('sess-wide').right_base_width).toBe(520);
    await flushPendingRightSidePersistence('sess-wide');
    expect(mocks.upsert).not.toHaveBeenCalled();

    recordActiveDragGeometry('sess-wide', { rightBaseWidth: 480, scheduleSave: false });
    markSessionRightSideDirty('sess-wide', { immediate: true });
    await flushPendingRightSidePersistence('sess-wide');
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    const written = JSON.parse(mocks.upsert.mock.calls[0][0].stateJson) as SessionRightSideStatePayload;
    expect(written.right_base_width).toBe(480);
  });

  it('旧版 Daemon UNIMPLEMENTED 静默降级、多端回声过滤与迟到快照守卫', async () => {
    const upsertUnimpl = vi.fn(async () => {
      throw new Error('12 UNIMPLEMENTED: SessionService.UpsertSessionRightSideState');
    });
    createMockClient({ upsert: upsertUnimpl });

    enterSessionOptimistic('sess-legacy');
    markSessionRightSideDirty('sess-legacy', { immediate: true });
    await flushPendingRightSidePersistence('sess-legacy');
    expect(isRightSidePersistenceUnsupported()).toBe(true);
    markSessionRightSideDirty('sess-legacy', { immediate: true });
    await flushPendingRightSidePersistence('sess-legacy');
    expect(upsertUnimpl).toHaveBeenCalledTimes(1);

    resetCoordinatorForTest();
    const remotePayload = {
      ...createDefaultSessionRightSide({ hasWorkspaceOrMounts: true, boardPlacement: 'embedded' }),
      right_base_width: 500,
    };
    const remoteRecord = makeRecord('sess-sync', remotePayload, 8, 'other-device');
    const mocks = createMockClient({ getState: vi.fn(async () => remoteRecord) });
    enterSessionOptimistic('sess-sync');
    hydrateSessionFromServer('sess-sync', { ...remoteRecord, revision: 5 }, makeCtx());

    expect(await handleRightSideChangedNotice(
      { sessionId: 'sess-sync', revision: '9', updatedByClientId: getRightSideSelfClientId() },
      'sess-sync', makeCtx(),
    )).toBe(false);
    expect(mocks.getState).not.toHaveBeenCalled();

    expect(await handleRightSideChangedNotice(
      { sessionId: 'sess-sync', revision: '8', updatedByClientId: 'other-device' },
      'sess-sync', makeCtx(),
    )).toBe(true);
    expect(getCachedSessionRightSide('sess-sync')?.revision).toBe(8);

    hydrateSessionFromServer('sess-bg', { ...remoteRecord, sessionId: 'sess-bg', revision: 2 }, makeCtx(), { isCurrentActive: false });
    expect(getCachedSessionRightSide('sess-bg')?.revision).toBe(2);
    resanitizeActiveSession('sess-sync', makeCtx({ isArchived: true }));
    expect(getCachedSessionRightSide('sess-sync')?.readOnlyFiles).toBe(true);
  });

  it('纯 WebConnectAdapter 透传 rightSideState 并对接三个 RightSide Connect RPC', async () => {
    const fetchMock = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith('/Handshake')) return new Response(JSON.stringify({ daemonId: 'd-web', protocolVersion: 1 }));
      if (url.endsWith('/ListHarnesses')) return new Response(JSON.stringify({ harnesses: [] }));
      if (url.endsWith('/GetSessionSnapshot')) {
        return new Response(JSON.stringify({
          latestSeq: '1',
          rightSideState: { sessionId: 'sess-web', schemaVersion: 1, revision: '7', stateJson: '{"right_open":true}', updatedByClientId: 'cli-1', updatedUnixMs: '12345' },
        }));
      }
      if (url.endsWith('/UpsertSessionRightSideState')) {
        return new Response(JSON.stringify({
          conflict: false,
          state: { sessionId: 'sess-web', schemaVersion: 1, revision: '8', stateJson: '{"right_open":false}', updatedByClientId: 'web-1', updatedUnixMs: '12346' },
        }));
      }
      return new Response(JSON.stringify({}));
    });

    const adapter = createWebAdapter({ fetchImpl: fetchMock });
    await adapter.connect({ mode: 'remote', remote: { transport: 'connect_https', baseUrl: 'https://daemon.example.test', bearerToken: 'tok' } });
    expect((await adapter.getSessionSnapshot('sess-web')).rightSideState?.revision).toBe('7');
    const upserted = await adapter.upsertSessionRightSideState({ sessionId: 'sess-web', stateJson: '{"right_open":false}', clientId: 'web-1' });
    expect(upserted.conflict).toBe(false);
    expect(upserted.state?.revision).toBe(8);
    await adapter.deleteSessionRightSideState('sess-web');
    expect(adapter.browser).toBeUndefined();
    adapter.dispose();
  });
});
