import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesktopBrowserBridge } from '@shared/contracts/apis/browser';
import type { BrowserOccludedResult, BrowserViewportBounds } from '@shared/types/browser';
import { isRightSideRouteVisible } from '@/app/layout/WorkbenchShell';
import { connectBrowserSurface } from '@/features/right-side/browser/browserSurface';
import { useBrowserStore } from '@/stores/browser.store';

const bounds: BrowserViewportBounds = { x: 800, y: 80, width: 520, height: 640, insetPx: 0 };

function createBridge(overrides: Partial<DesktopBrowserBridge> = {}): DesktopBrowserBridge {
  return {
    navigate: vi.fn().mockResolvedValue(undefined),
    goBack: vi.fn().mockResolvedValue(undefined),
    goForward: vi.fn().mockResolvedValue(undefined),
    reload: vi.fn().mockResolvedValue(undefined),
    openDevTools: vi.fn().mockResolvedValue(undefined),
    syncBounds: vi.fn().mockResolvedValue(undefined),
    setOccluded: vi.fn().mockResolvedValue({}),
    commitOccludedHidden: vi.fn().mockResolvedValue(undefined),
    revealSurface: vi.fn().mockResolvedValue(undefined),
    disposeView: vi.fn().mockResolvedValue(undefined),
    setActiveSession: vi.fn().mockResolvedValue(undefined),
    suspendSessionSurfaces: vi.fn().mockResolvedValue(undefined),
    disposeSessionSurfaces: vi.fn().mockResolvedValue(undefined),
    ackTabMaterialized: vi.fn().mockResolvedValue(undefined),
    onNavigationState: vi.fn(() => () => {}),
    onTabMaterializeRequest: vi.fn(() => () => {}),
    onControlStateChanged: vi.fn(() => () => {}),
    onElementAnnotated: vi.fn(() => () => {}),
    ...overrides,
  };
}

describe('BUG 0163: cross-canvas browser surface suspension and lossless reveal', () => {
  afterEach(() => {
    useBrowserStore.getState().reset();
  });

  it('hides live manual surface immediately on dispose({ preserveLiveTabs: true }) without disposeView, and reveals without reload on return', async () => {
    const bridge = createBridge();
    const store = useBrowserStore.getState();
    store.setActiveSession('sess-usage');
    const tab = store.createTab('pane-0', 'https://github.com/', { openSheet: false });

    const first = connectBrowserSurface({
      paneKey: 'pane-0',
      bridge,
      initiallyOccluded: false,
      getBounds: () => bounds,
    });
    expect(bridge.navigate).toHaveBeenCalledTimes(1);
    expect(bridge.navigate).toHaveBeenCalledWith(tab.surfaceKey, 'https://github.com/', bounds);

    // 模拟切到「用量」画布卸载 RightSideBrowserTab（preserveLiveTabs=true）：
    // 必须无 deferHide 立即调用 setOccluded(key, true) 隐藏原生视图，且绝不调用 disposeView。
    first.dispose({ preserveLiveTabs: true });
    expect(bridge.disposeView).not.toHaveBeenCalled();
    expect(bridge.setOccluded).toHaveBeenCalledWith(tab.surfaceKey, true);

    // 模拟切回原对话画布重新挂载：直接 revealSurface 无损恢复，不得重复调用 navigate 刷新页面。
    vi.mocked(bridge.revealSurface!).mockClear();
    const second = connectBrowserSurface({
      paneKey: 'pane-0',
      bridge,
      initiallyOccluded: false,
      getBounds: () => bounds,
    });
    expect(bridge.navigate).toHaveBeenCalledTimes(1);
    expect(bridge.revealSurface).toHaveBeenCalledWith(tab.surfaceKey, bounds);

    // 归档清理将存活手动标签标为 hydratedLazy 后重挂，应重新 navigate 物化。
    second.dispose({ preserveLiveTabs: true });
    useBrowserStore.getState().clearSessionControlledTabs('sess-usage');
    const third = connectBrowserSurface({
      paneKey: 'pane-0',
      bridge,
      initiallyOccluded: false,
      getBounds: () => bounds,
    });
    expect(bridge.navigate).toHaveBeenCalledTimes(2);
    third.dispose();
    expect(bridge.disposeView).toHaveBeenCalledWith(tab.surfaceKey);
  });

  it('forces immediate setOccluded(key, true) when unmounting during an in-flight two-phase deferHide', async () => {
    let resolveFreeze!: (value: BrowserOccludedResult) => void;
    const bridge = createBridge({
      setOccluded: vi.fn(
        (_key: string, _occluded: boolean, options?: { deferHide?: boolean }): Promise<BrowserOccludedResult> => {
          if (options?.deferHide) {
            return new Promise<BrowserOccludedResult>((resolve) => {
              resolveFreeze = resolve;
            });
          }
          return Promise.resolve({});
        },
      ),
    });

    const store = useBrowserStore.getState();
    store.setActiveSession('sess-defer');
    const tab = store.createTab('pane-0', 'https://example.test/', { openSheet: false });

    const surface = connectBrowserSurface({
      paneKey: 'pane-0',
      bridge,
      initiallyOccluded: false,
      getBounds: () => bounds,
    });
    surface.setOccluded(true);
    expect(bridge.setOccluded).toHaveBeenCalledWith(tab.surfaceKey, true, { deferHide: true });

    // commitOccludedHidden 尚未执行前即切换画布卸载：必须补发无 deferHide 的立即隐藏。
    surface.dispose({ preserveLiveTabs: true });
    expect(bridge.disposeView).not.toHaveBeenCalled();
    expect(bridge.setOccluded).toHaveBeenLastCalledWith(tab.surfaceKey, true);

    resolveFreeze({ freezeToken: 1, snapshotDataUrl: 'data:image/jpeg;base64,AA==' });
    await Promise.resolve();
    expect(bridge.commitOccludedHidden).not.toHaveBeenCalled();
  });

  it('explicitly excludes usage, market, workspace, settings, connect & archive routes from rightSideRouteVisible while allowing welcome route (design/0102)', () => {
    expect(isRightSideRouteVisible('/nodes/n1/sessions/s1', false)).toBe(true);
    expect(isRightSideRouteVisible('/nodes/n1/sessions/s1', true)).toBe(false);
    expect(isRightSideRouteVisible('/nodes/n1', false)).toBe(true);
    expect(isRightSideRouteVisible('/nodes/n1/', false)).toBe(true);
    expect(isRightSideRouteVisible('/nodes/n1/usage', false)).toBe(false);
    expect(isRightSideRouteVisible('/nodes/n1/market', false)).toBe(false);
    expect(isRightSideRouteVisible('/nodes/n1/workspace', false)).toBe(false);
    expect(isRightSideRouteVisible('/nodes/n1/settings', false)).toBe(false);
    expect(isRightSideRouteVisible('/nodes/n1/sessions/s1/usage', false)).toBe(false);
    expect(isRightSideRouteVisible('/connect', false)).toBe(false);
  });
});
