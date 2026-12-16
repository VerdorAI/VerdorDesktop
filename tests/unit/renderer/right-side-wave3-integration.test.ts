import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setVerdorClientForTests } from '@/platform/runtime';
import {
  resolveSessionBackgroundBrowserControlState,
  useBrowserStore,
} from '@/stores/browser.store';
import {
  hydrateSessionFromServer,
  resetCoordinatorForTest,
  startRightSideStoreAutoSync,
} from '@/stores/right-side-session.coordinator';
import { useUiStore } from '@/stores/ui.store';

describe('Wave 3 右侧栏会话自动同步与侧边栏后台浏览微感知联调', () => {
  const updatePreferences = vi.fn(async () => ({}) as never);
  const upsertSessionRightSideState = vi.fn(async (input: { sessionId: string; stateJson: string; clientId?: string }) => ({
    state: {
      sessionId: input.sessionId,
      schemaVersion: 1,
      revision: 2,
      stateJson: input.stateJson,
      updatedByClientId: input.clientId ?? '',
      updatedUnixMs: Date.now(),
    },
    conflict: false,
  }));

  beforeEach(() => {
    vi.useFakeTimers();
    updatePreferences.mockClear();
    upsertSessionRightSideState.mockClear();
    resetCoordinatorForTest();
    useBrowserStore.getState().reset();
    setVerdorClientForTests({
      updatePreferences,
      upsertSessionRightSideState,
    } as never);
  });

  afterEach(() => {
    vi.useRealTimers();
    resetCoordinatorForTest();
    useBrowserStore.getState().reset();
    setVerdorClientForTests(null);
  });

  it('活跃会话内修改右侧栏不再污染全局 desktop-store，但设备级 boardPlacement 照常写偏好，且 400ms 防抖写入会话表', async () => {
    let activeSid: string | null = 'sess-wave3-a';
    const stopSync = startRightSideStoreAutoSync(() => activeSid);
    try {
      hydrateSessionFromServer(
        'sess-wave3-a',
        null,
        {
          validRoots: ['/repo/a'],
          hasWorkspaceOrMounts: true,
          validMountIds: [],
          registeredPluginTabIds: [],
          pluginsReady: false,
          validTerminalTaskIds: [],
          terminalTasksReady: false,
          isArchived: false,
        },
        { isCurrentActive: true },
      );

      // 会话级交互变更：不写 desktop-store，走 400ms 防抖写入 session_right_sides
      useUiStore.getState().openModuleInPane(0, 'terminal');
      expect(updatePreferences).not.toHaveBeenCalled();

      // 设备级偏好：照常写 desktop-store
      useUiStore.getState().setBoardPlacement('floating');
      expect(updatePreferences).toHaveBeenCalledWith({ boardPlacement: 'floating' });

      await vi.advanceTimersByTimeAsync(450);
      expect(upsertSessionRightSideState).toHaveBeenCalledTimes(1);
      expect(upsertSessionRightSideState.mock.calls[0]?.[0].sessionId).toBe('sess-wave3-a');
      expect(upsertSessionRightSideState.mock.calls[0]?.[0].stateJson).toContain('"terminal"');

      // 切回欢迎页（activeSid = null）后，修改右侧栏恢复写入兜底偏好
      activeSid = null;
      updatePreferences.mockClear();
      useUiStore.getState().setRightOpen(false);
      expect(updatePreferences).toHaveBeenCalledWith({ rightOpen: false, inspectorOpen: false });
    } finally {
      stopSync();
    }
  });

  it('后台会话收到 BrowserControlStateNotice 后驱动侧边栏微感知态，恢复 idle 后清除', () => {
    useBrowserStore.getState().setActiveSession('sess-foreground');

    useBrowserStore.getState().recordRemoteControlStateNotice({
      sessionId: 'sess-bg-1',
      tabId: 'ai-tab-1',
      controlState: 'agent_controlled',
      displayHost: 'example.com',
    });
    expect(
      resolveSessionBackgroundBrowserControlState(useBrowserStore.getState(), 'sess-bg-1'),
    ).toBe('agent_controlled');

    // paused_by_human 优先级高于 agent_controlled
    useBrowserStore.getState().recordRemoteControlStateNotice({
      sessionId: 'sess-bg-1',
      tabId: 'ai-tab-2',
      controlState: 'paused_by_human',
      displayHost: 'example.com',
    });
    expect(
      resolveSessionBackgroundBrowserControlState(useBrowserStore.getState(), 'sess-bg-1'),
    ).toBe('paused_by_human');

    useBrowserStore.getState().recordRemoteControlStateNotice({
      sessionId: 'sess-bg-1',
      tabId: 'ai-tab-1',
      controlState: 'idle',
    });
    useBrowserStore.getState().recordRemoteControlStateNotice({
      sessionId: 'sess-bg-1',
      tabId: 'ai-tab-2',
      controlState: 'idle',
    });
    expect(
      resolveSessionBackgroundBrowserControlState(useBrowserStore.getState(), 'sess-bg-1'),
    ).toBeNull();
  });

  it('主进程 LRU 驱逐通知（surfaceDestroyed + idle）将手动标签无损复位为 hydratedLazy 且保留条目', () => {
    useBrowserStore.getState().setActiveSession('sess-lru-1');
    const tab = useBrowserStore.getState().createTab('pane-0', 'http://localhost:5173/');
    expect(tab.hydratedLazy).toBeFalsy();

    useBrowserStore.getState().applyControlStateEvent({
      surfaceKey: tab.surfaceKey,
      tabId: tab.id,
      ownerSessionId: '',
      handedOffFromUser: false,
      controlState: 'idle',
      controlEpoch: 0,
      stateRevision: 0,
      displayHost: '',
      pauseReason: 'lru_evicted',
      surfaceDestroyed: true,
    });

    const after = useBrowserStore.getState().bySession['sess-lru-1'].byPane['pane-0'].tabs;
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(tab.id);
    expect(after[0].url).toBe('http://localhost:5173/');
    expect(after[0].hydratedLazy).toBe(true);
  });
});
