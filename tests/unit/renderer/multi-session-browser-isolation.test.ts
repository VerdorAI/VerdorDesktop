import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesktopBrowserBridge } from '@shared/contracts/apis/browser';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { BrowserViewportBounds } from '@shared/types/browser';
import { connectBrowserSurface } from '@/features/right-side/browser/browserSurface';
import {
  resetVerdorClientForTests,
  setVerdorClientForTests,
} from '@/platform/runtime';
import {
  sessionSurfaceKey,
  useBrowserStore,
} from '@/stores/browser.store';
import {
  handleSessionArchived,
  handleSessionDeleted,
  resetCoordinatorForTest,
} from '@/stores/right-side-session.coordinator';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

const bounds: BrowserViewportBounds = { x: 200, y: 120, width: 640, height: 800, insetPx: 0 };

function createBridge() {
  return {
    navigate: vi.fn<DesktopBrowserBridge['navigate']>().mockResolvedValue(undefined),
    goBack: vi.fn<DesktopBrowserBridge['goBack']>().mockResolvedValue(undefined),
    goForward: vi.fn<DesktopBrowserBridge['goForward']>().mockResolvedValue(undefined),
    reload: vi.fn<DesktopBrowserBridge['reload']>().mockResolvedValue(undefined),
    openDevTools: vi.fn<DesktopBrowserBridge['openDevTools']>().mockResolvedValue(undefined),
    syncBounds: vi.fn<DesktopBrowserBridge['syncBounds']>().mockResolvedValue(undefined),
    setOccluded: vi.fn<DesktopBrowserBridge['setOccluded']>().mockResolvedValue({}),
    disposeView: vi.fn<DesktopBrowserBridge['disposeView']>().mockResolvedValue(undefined),
    onNavigationState: vi.fn<DesktopBrowserBridge['onNavigationState']>(() => () => {}),
    setActiveSession: vi.fn().mockResolvedValue(undefined),
    suspendSessionSurfaces: vi.fn().mockResolvedValue(undefined),
    disposeSessionSurfaces: vi.fn().mockResolvedValue(undefined),
  } satisfies DesktopBrowserBridge;
}

afterEach(() => {
  resetCoordinatorForTest();
  useUiStore.getState().reset();
  useBrowserStore.getState().reset();
  useWorkspaceStore.getState().setWorkspaceRoot('');
  resetVerdorClientForTests();
});

describe('多会话 Browser 分桶隔离、后台静默物化与懒加载持久化', () => {
  it('不同 workspaceRoot 切换绝不清空 useBrowserStore，且会话间标签与受控态完全隔离', () => {
    const store = useBrowserStore.getState();
    store.setActiveSession('sess-A');
    useWorkspaceStore.getState().setWorkspaceRoot('/repo/project-a');
    const tabA = store.createTab('pane-0', 'http://localhost:5173/a', { openSheet: false });
    expect(tabA.surfaceKey).toBe(sessionSurfaceKey('sess-A', 'pane-0', tabA.id));
    expect(tabA.surfaceKey.startsWith('s:sess-A::pane-0::')).toBe(true);

    // 切换工作区路径与会话 B：会话 A 标签原封不动保活，会话 B 列表干净无串入
    useWorkspaceStore.getState().setWorkspaceRoot('/repo/project-b');
    store.setActiveSession('sess-B');
    expect(useBrowserStore.getState().byPane['pane-0'].tabs).toHaveLength(0);
    expect(useBrowserStore.getState().bySession['sess-A']?.byPane['pane-0'].tabs).toHaveLength(1);

    const tabB = store.createTab('pane-0', 'http://localhost:3000/b', { openSheet: false });
    expect(tabB.surfaceKey.startsWith('s:sess-B::pane-0::')).toBe(true);

    // 切回会话 A：仅见会话 A 的标签，绝不混入会 B
    store.setActiveSession('sess-A');
    expect(useBrowserStore.getState().byPane['pane-0'].tabs.map((t) => t.url)).toEqual([
      'http://localhost:5173/a',
    ]);
  });

  it('后台会话物化（background=true 或非活跃会话）绝不抢占前台 useUiStore、不回执 ack 且不串入他会话', () => {
    const ui = useUiStore.getState();
    ui.openModuleInPane(0, 'files');
    ui.collapseAllSheets();

    const store = useBrowserStore.getState();
    store.setActiveSession('sess-B');

    // 后台会话 A 通过离屏轨道发起物化（background: true）
    store.materializeControlledTab({
      requestId: 'bg-req-1',
      sessionId: 'sess-A',
      tabId: 'ai-bg-1',
      surfaceKey: sessionSurfaceKey('sess-A', 'pane-0', 'ai-bg-1'),
      url: 'https://bg.example.test/dashboard',
      viewport: 'fill',
      background: true,
    });

    // 即使未显式传 background，只要 sessionId !== activeSessionId 也必须走后台静默轨道
    store.materializeControlledTab({
      requestId: 'bg-req-2',
      sessionId: 'sess-A',
      tabId: 'ai-bg-2',
      surfaceKey: sessionSurfaceKey('sess-A', 'pane-0', 'ai-bg-2'),
      url: 'https://bg.example.test/settings',
      viewport: 'mobile_390',
    });

    // 前台会话 B 的 UI、Sheet、浏览器列表与待回执队列均零干扰
    expect(useUiStore.getState().panes[0].activeTab).toBe('files');
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
    expect(useBrowserStore.getState().byPane['pane-0'].tabs).toHaveLength(0);
    expect(useBrowserStore.getState().pendingMaterializations).toHaveLength(0);

    // 后台会话 A 收到受控状态变更同样仅更新 A 的分桶，不污染前台 B
    store.applyControlStateEvent({
      surfaceKey: sessionSurfaceKey('sess-A', 'pane-0', 'ai-bg-1'),
      tabId: 'ai-bg-1',
      ownerSessionId: 'sess-A',
      handedOffFromUser: false,
      controlState: 'paused_by_human',
      controlEpoch: 2,
      stateRevision: 3,
      displayHost: 'bg.example.test',
    });
    expect(useBrowserStore.getState().byPane['pane-0'].tabs).toHaveLength(0);
    expect(useBrowserStore.getState().getSessionControlledTabCount('sess-A')).toBe(2);

    // 用户切回会话 A 后瞬间看到全部后台受控标签及其最新状态
    store.setActiveSession('sess-A');
    const aTabs = useBrowserStore.getState().byPane['pane-0'].tabs;
    expect(aTabs.map((t) => t.id)).toEqual(['ai-bg-1', 'ai-bg-2']);
    expect(aTabs[0].controlState).toBe('paused_by_human');
  });

  it('手动与移交手动标签重启懒加载还原（hydratedLazy=true），AI 专属隔离标签绝不落盘', () => {
    const store = useBrowserStore.getState();
    store.setActiveSession('sess-persist');

    // 1. 普通手动标签
    const manual = store.createTab('pane-0', 'http://localhost:5173/manual', { openSheet: false });
    // 2. 用户移交给 AI 的手动标签
    const handedOff = store.createTab('pane-0', 'https://app.example.test/login', { openSheet: false });
    store.applyControlStateEvent({
      surfaceKey: handedOff.surfaceKey,
      tabId: handedOff.id,
      ownerSessionId: 'sess-persist',
      handedOffFromUser: true,
      controlState: 'agent_controlled',
      controlEpoch: 1,
      stateRevision: 2,
      displayHost: 'app.example.test',
    });
    // 3. 空白标签（不应落盘）
    store.createTab('pane-0', '', { openSheet: false });
    // 4. AI 专属隔离标签（严禁落盘）
    store.materializeControlledTab({
      requestId: 'fg-ai-1',
      sessionId: 'sess-persist',
      tabId: 'ai-isolated-1',
      surfaceKey: sessionSurfaceKey('sess-persist', 'pane-0', 'ai-isolated-1'),
      url: 'https://isolated.example.test/search',
      viewport: 'fill',
    });

    const exported = store.exportPersistableBrowserState('sess-persist');
    expect(exported['pane-0'].tabs.map((t) => t.id)).toEqual([manual.id, handedOff.id]);
    expect(exported['pane-0'].tabs.some((t) => t.id === 'ai-isolated-1')).toBe(false);

    // 模拟应用重启：清空 Store 并水合持久化手动标签
    store.reset();
    store.setActiveSession('sess-persist');
    store.hydrateSessionManualTabs('sess-persist', exported);

    const restoredTabs = useBrowserStore.getState().byPane['pane-0'].tabs;
    expect(restoredTabs).toHaveLength(2);
    expect(restoredTabs.every((t) => t.hydratedLazy === true)).toBe(true);
    expect(restoredTabs.every((t) => t.controlState === 'idle' && !t.managedByAgent)).toBe(true);

    // 折叠/遮挡态下挂载原生表面控制器，绝不为懒加载标签发起 navigate
    const bridge = createBridge();
    const surface = connectBrowserSurface({
      paneKey: 'pane-0',
      bridge,
      initiallyOccluded: true,
      getBounds: () => bounds,
    });
    try {
      expect(bridge.navigate).not.toHaveBeenCalled();

      // 展开可见后才真正首次创建并加载当前激活标签，后台标签保持 hydratedLazy=true
      surface.setOccluded(false);
      expect(bridge.navigate).toHaveBeenCalledTimes(1);
      expect(bridge.navigate).toHaveBeenCalledWith(
        sessionSurfaceKey('sess-persist', 'pane-0', manual.id),
        'http://localhost:5173/manual',
        bounds,
      );
      const afterOpen = useBrowserStore.getState().byPane['pane-0'].tabs;
      expect(afterOpen[0].hydratedLazy).toBe(false);
      expect(afterOpen[1].hydratedLazy).toBe(true);
    } finally {
      surface.dispose();
    }
  });

  it('水合手动标签时无损保留内存存活的 AI 受控标签，LRU 驱逐仅复位 hydratedLazy 而不删条目', () => {
    const store = useBrowserStore.getState();
    store.setActiveSession('sess-lru');
    store.materializeControlledTab({
      requestId: 'live-ai',
      sessionId: 'sess-lru',
      tabId: 'ai-live',
      surfaceKey: sessionSurfaceKey('sess-lru', 'pane-0', 'ai-live'),
      url: 'https://live.example.test/',
    });

    store.hydrateSessionManualTabs('sess-lru', {
      'pane-0': {
        active_tab_id: 'manual-1',
        preset: 'fill',
        tabs: [{ id: 'manual-1', url: 'https://manual.example.test/', title: 'Manual', preset: 'fill' }],
      },
      'pane-1': { active_tab_id: '', preset: 'fill', tabs: [] },
    });

    const merged = useBrowserStore.getState().byPane['pane-0'].tabs;
    expect(merged.map((t) => t.id)).toEqual(['ai-live', 'manual-1']);

    // 激活 manual-1 后模拟主进程 16 表面 LRU 驱逐该空闲手动表面
    store.selectTab('pane-0', 'manual-1', { openSheet: false });
    expect(useBrowserStore.getState().byPane['pane-0'].tabs[1].hydratedLazy).toBe(false);

    const manualKey = sessionSurfaceKey('sess-lru', 'pane-0', 'manual-1');
    store.markSurfaceEvicted(manualKey);
    const afterEvict = useBrowserStore.getState().byPane['pane-0'].tabs;
    expect(afterEvict).toHaveLength(2);
    expect(afterEvict.find((t) => t.id === 'manual-1')?.hydratedLazy).toBe(true);
  });

  it('切会话跳过 disposeView 保持原生视图存活，归档清 AI 受控保留手动，删除彻底回收', () => {
    const bridge = createBridge();
    setVerdorClientForTests({
      updatePreferences: vi.fn(async () => ({})),
      browser: bridge,
    } as unknown as VerdorClient);

    const store = useBrowserStore.getState();
    store.setActiveSession('sess-1');
    const manual1 = store.createTab('pane-0', 'http://localhost:5173/s1', { openSheet: false });
    store.materializeControlledTab({
      requestId: 'mat-s1',
      sessionId: 'sess-1',
      tabId: 'ai-s1',
      surfaceKey: sessionSurfaceKey('sess-1', 'pane-0', 'ai-s1'),
      url: 'https://ai.example.test/',
    });

    const surface = connectBrowserSurface({
      paneKey: 'pane-0',
      bridge,
      initiallyOccluded: false,
      getBounds: () => bounds,
    });
    // 切换至会话 2 并卸载视图控制器（preserveLiveTabs=true）：严禁调用 disposeView
    store.setActiveSession('sess-2');
    surface.dispose({ preserveLiveTabs: true });
    expect(bridge.disposeView).not.toHaveBeenCalled();

    // 归档会话 1：移除 AI 专属隔离标签，保留手动标签供只读查看，并释放主进程受控租约
    handleSessionArchived('sess-1');
    const afterArchive = useBrowserStore.getState().bySession['sess-1']?.byPane['pane-0'].tabs ?? [];
    expect(afterArchive.map((t) => t.id)).toEqual([manual1.id]);
    expect(bridge.disposeSessionSurfaces).toHaveBeenCalledWith('sess-1');

    // 删除会话 1：彻底清理会话分桶
    handleSessionDeleted('sess-1');
    expect(useBrowserStore.getState().bySession['sess-1']).toBeUndefined();
  });
});
