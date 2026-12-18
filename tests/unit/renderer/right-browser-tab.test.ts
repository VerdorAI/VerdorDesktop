import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesktopBrowserBridge } from '@shared/contracts/apis/browser';
import type {
  BrowserNavigationState,
  BrowserOccludedResult,
  BrowserViewportBounds,
} from '@shared/types/browser';
import { computeBrowserPresetRect, validateBrowserInputUrl } from '@/features/right-side/browser/browserHelpers';
import { connectBrowserSurface, getNativeBrowserBridge } from '@/features/right-side/browser/browserSurface';
import { resetVerdorClientForTests } from '@/platform/runtime';
import { formatBrowserIssuesForQuote, normalizeAllowedBrowserUrl, useBrowserStore } from '@/stores/browser.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

const target = 'http://localhost:5173/preview';
const initialBounds = { x: 230, y: 190, width: 622, height: 936 };
const snapshotDataUrl = 'data:image/png;base64,AA==';
const warning = { level: 'warning', message: '使用了旧的接口', sourceId: 'http://localhost:5173/app.js', line: 17 } as const;
const error = { level: 'error', message: '请求失败\n请重试', sourceId: '', line: 0 } as const;
const navigation: BrowserNavigationState = {
  paneKey: 'pane-0', url: target, title: '项目预览', isLoading: false,
  canGoBack: true, canGoForward: false, recentConsoleErrors: [warning],
};

afterEach(() => {
  useUiStore.getState().reset();
  useWorkspaceStore.getState().setWorkspaceRoot('');
  useBrowserStore.getState().reset();
  resetVerdorClientForTests();
});

describe('浏览器地址与视口', () => {
  it.each([
    [' http://127.0.0.1:8080 ', 'http://127.0.0.1:8080/'],
    ['https://example.test/dashboard', 'https://example.test/dashboard'],
    ['localhost:4173/preview', 'http://localhost:4173/preview'],
    ['docs.example.test:8080', 'http://docs.example.test:8080/'],
  ])('将 %s 规范化为 %s', (raw, url) => {
    expect(validateBrowserInputUrl(raw)).toEqual({ ok: true, url });
    expect(normalizeAllowedBrowserUrl(raw)).toBe(url);
  });

  it.each([
    ['file:///etc/passwd', 'file:'],
    ['javascript:alert(1)', 'javascript:'],
    ['data:text/html,preview', 'data:'],
    ['electron://settings', 'electron:'],
  ])('拒绝非 HTTP 协议 %s', (raw, scheme) => {
    expect(normalizeAllowedBrowserUrl(raw)).toBeNull();
    expect(validateBrowserInputUrl(raw)).toEqual({
      ok: false, error: `浏览器预览不支持 ${scheme} 协议，请使用 HTTP 或 HTTPS 地址。`,
    });
  });

  it('将缺失主机的 HTTPS 地址提示为格式错误', () => {
    expect(validateBrowserInputUrl('https://')).toEqual({
      ok: false, error: '请输入有效的 HTTP 或 HTTPS 地址。',
    });
  });

  it('填充预设保留宿主宽高与相对坐标', () => {
    expect(computeBrowserPresetRect(initialBounds, 'fill')).toEqual(initialBounds);
  });

  it.each([
    [initialBounds, { x: 346, y: 236, width: 390, height: 844 }],
    [{ x: 11, y: 29, width: 201, height: 917 }, { x: 11, y: 65.5, width: 201, height: 844 }],
    [{ x: 46, y: 71, width: 611, height: 248 }, { x: 156.5, y: 71, width: 390, height: 248 }],
  ])('在宽窄宿主中独立钳位并居中手机视口', (host, expected) => {
    expect(computeBrowserPresetRect(host, 'mobile_390')).toEqual(expected);
  });
});

describe('浏览器分栏状态', () => {
  it('一分二时保留上栏终端并在下栏载入本地地址', () => {
    const ui = useUiStore.getState();
    ui.setRightSplit(true);
    ui.openModuleInPane(0, 'terminal');
    useBrowserStore.getState().openUrlInRightBrowser('localhost:5173/preview');

    expect(useUiStore.getState()).toMatchObject({
      rightOpen: true,
      panes: [{ activeTab: 'terminal' }, { activeTab: 'browser' }],
    });
    expect(useBrowserStore.getState().byPane['pane-1']).toMatchObject({ url: target, inputValue: target });
  });

  it('显式指定分栏时遵循调用方的选择', () => {
    const ui = useUiStore.getState();
    ui.setRightSplit(true);
    ui.openModuleInPane(0, 'terminal');
    useBrowserStore.getState().openUrlInRightBrowser('localhost:5173/preview', 'pane-0');

    expect(useUiStore.getState().panes[0].activeTab).toBe('browser');
    expect(useBrowserStore.getState().byPane['pane-0'].url).toBe(target);
  });

  it('按最近探测顺序去重，最多保留 12 个回环地址', () => {
    const { recordDetectedLocalUrl } = useBrowserStore.getState();
    for (let port = 5100; port <= 5112; port += 1) recordDetectedLocalUrl(`localhost:${port}`);
    recordDetectedLocalUrl('http://localhost:5108/');
    recordDetectedLocalUrl('https://example.test/');

    const { detectedLocalUrls } = useBrowserStore.getState();
    expect(detectedLocalUrls).toHaveLength(12);
    expect(detectedLocalUrls.slice(0, 3)).toEqual([
      'http://localhost:5108/', 'http://localhost:5112/', 'http://localhost:5111/',
    ]);
    expect(detectedLocalUrls.at(-1)).toBe('http://localhost:5101/');
    expect(detectedLocalUrls.filter((url) => url === 'http://localhost:5108/')).toHaveLength(1);
  });

  it('主进程推送地址时保留正在编辑的输入草稿', () => {
    const store = useBrowserStore.getState();
    store.setPaneUrl('pane-0', target);
    store.setInputValue('pane-0', 'localhost:3000/settings');
    store.applyNavigationState({ ...navigation, url: 'http://localhost:5173/redirected' });
    expect(useBrowserStore.getState().byPane['pane-0']).toMatchObject({
      url: 'http://localhost:5173/redirected',
      inputValue: 'localhost:3000/settings',
    });
  });

  it('清除后忽略原生滚动缓冲中的旧报错，仍接收新增记录', () => {
    const store = useBrowserStore.getState();
    store.applyNavigationState({ ...navigation, lastError: 'ERR_CONNECTION_REFUSED' });
    store.clearRecentErrors('pane-0');
    store.applyNavigationState({
      ...navigation, lastError: 'ERR_CONNECTION_REFUSED', recentConsoleErrors: [warning, error],
    });

    expect(useBrowserStore.getState().byPane['pane-0'].navState?.recentConsoleErrors).toEqual([error]);
    expect(useBrowserStore.getState().byPane['pane-0'].navState?.lastError).toBeUndefined();
  });

  it('将加载失败、级别和脚本定位整理为一条引用', () => {
    expect(formatBrowserIssuesForQuote(target, [warning, error], 'ERR_CONNECTION_REFUSED')).toEqual({
      filePath: target,
      label: '浏览器报错 · localhost:5173',
      kind: 'code',
      snippet: [
        '页面：http://localhost:5173/preview',
        '加载失败：ERR_CONNECTION_REFUSED',
        '[警告] 使用了旧的接口（http://localhost:5173/app.js:17）',
        '[错误] 请求失败 请重试',
      ].join('\n'),
    });
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => { resolve = complete; });
  return { promise, resolve };
}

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
  } satisfies DesktopBrowserBridge;
}

describe('原生浏览器遮挡协调与多标签保活', () => {
  it('遮挡时保存末帧，恢复前用最新边界同步原生视图', async () => {
    const bridge = createBridge();
    bridge.setOccluded.mockImplementation(async (_, hidden) => hidden ? { snapshotDataUrl } : {});
    useBrowserStore.getState().setPaneUrl('pane-0', target);
    const surfaceKey = useBrowserStore.getState().byPane['pane-0'].tabs[0]!.surfaceKey;
    let bounds = initialBounds;
    const surface = connectBrowserSurface({
      paneKey: 'pane-0', bridge, initiallyOccluded: false, getBounds: () => bounds,
    });
    try {
      surface.setOccluded(true);
      expect(bridge.setOccluded).toHaveBeenLastCalledWith(surfaceKey, true);
      await vi.waitFor(() => expect(useBrowserStore.getState().byPane['pane-0'].snapshotDataUrl).toBe(snapshotDataUrl));

      bounds = { x: 279, y: 209, width: 480, height: 618 };
      bridge.syncBounds.mockClear();
      surface.refresh();
      expect(bridge.syncBounds).not.toHaveBeenCalled();

      const synchronization = deferred<void>();
      bridge.syncBounds.mockReturnValueOnce(synchronization.promise);
      surface.setOccluded(false);
      expect(bridge.syncBounds).toHaveBeenCalledWith(surfaceKey, bounds);
      expect(useBrowserStore.getState().byPane['pane-0'].snapshotDataUrl).toBe(snapshotDataUrl);
      synchronization.resolve();
      await vi.waitFor(() => expect(bridge.setOccluded).toHaveBeenLastCalledWith(surfaceKey, false));
      expect(bridge.syncBounds.mock.invocationCallOrder[0]).toBeLessThan(bridge.setOccluded.mock.invocationCallOrder.at(-1)!);
      expect(useBrowserStore.getState().byPane['pane-0'].snapshotDataUrl).toBeNull();
    } finally {
      surface.dispose();
    }
  });

  it('遮挡期间先隐藏再创建视图，快速恢复后丢弃迟到的快照', async () => {
    const bridge = createBridge();
    const capture = deferred<BrowserOccludedResult>();
    bridge.setOccluded.mockImplementation((_, hidden) => hidden ? capture.promise : Promise.resolve({}));
    useBrowserStore.getState().setPaneUrl('pane-1', target);
    const surfaceKey = useBrowserStore.getState().byPane['pane-1'].tabs[0]!.surfaceKey;
    const surface = connectBrowserSurface({
      paneKey: 'pane-1', bridge, initiallyOccluded: true, getBounds: () => initialBounds,
    });
    try {
      expect(bridge.navigate).toHaveBeenCalledWith(surfaceKey, target, initialBounds);
      expect(bridge.setOccluded.mock.invocationCallOrder[0]).toBeLessThan(bridge.navigate.mock.invocationCallOrder[0]);
      surface.setOccluded(false);
      await vi.waitFor(() => expect(bridge.setOccluded).toHaveBeenLastCalledWith(surfaceKey, false));
      capture.resolve({ snapshotDataUrl });
      await capture.promise;
      expect(useBrowserStore.getState().byPane['pane-1'].snapshotDataUrl).toBeNull();
    } finally {
      surface.dispose();
    }
  });

  it('同步边界期间再次遮挡时保持隐藏', async () => {
    const bridge = createBridge();
    const resize = deferred<void>();
    bridge.syncBounds.mockReturnValue(resize.promise);
    useBrowserStore.getState().setPaneUrl('pane-0', target);
    const surfaceKey = useBrowserStore.getState().byPane['pane-0'].tabs[0]!.surfaceKey;
    const surface = connectBrowserSurface({
      paneKey: 'pane-0', bridge, initiallyOccluded: true, getBounds: () => initialBounds,
    });
    try {
      surface.setOccluded(false);
      surface.setOccluded(true);
      resize.resolve();
      await resize.promise;
      expect(bridge.syncBounds).toHaveBeenCalledWith(surfaceKey, initialBounds);
      expect(bridge.setOccluded).not.toHaveBeenCalledWith(surfaceKey, false);
    } finally {
      surface.dispose();
    }
  });

  it('折叠 Sheet 与切换多个标签页时保留原生视图实例且不重复 navigate 刷新', async () => {
    const bridge = createBridge();
    useBrowserStore.getState().openUrlInRightBrowser('https://a.example.test/docs', 'pane-0');
    useBrowserStore.getState().openUrlInRightBrowser('https://b.example.test/app', 'pane-0');
    const [tabA, tabB] = useBrowserStore.getState().byPane['pane-0'].tabs;
    let bounds: BrowserViewportBounds | null = initialBounds;

    const surface = connectBrowserSurface({
      paneKey: 'pane-0', bridge, initiallyOccluded: false, getBounds: () => bounds,
    });
    try {
      expect(bridge.navigate).toHaveBeenCalledTimes(1);
      expect(bridge.navigate).toHaveBeenLastCalledWith(tabB.surfaceKey, 'https://b.example.test/app', initialBounds);

      // 折叠 Sheet（隐藏且 bounds 为 null）：不得销毁、不得重载
      bounds = null;
      surface.setOccluded(true);
      expect(bridge.disposeView).not.toHaveBeenCalled();

      // 再次展开 Sheet 回到 tabB：直接恢复边界和可见性，不重新 navigate
      bounds = initialBounds;
      surface.setOccluded(false);
      expect(bridge.navigate).toHaveBeenCalledTimes(1);

      // 切换到 tabA，再切回 tabB：tabB 保持隐藏保活不销毁，切回时也不重新 navigate
      useBrowserStore.getState().selectTab('pane-0', tabA.id);
      expect(bridge.navigate).toHaveBeenCalledTimes(2);
      expect(bridge.setOccluded).toHaveBeenCalledWith(tabB.surfaceKey, true);
      expect(bridge.disposeView).not.toHaveBeenCalled();

      useBrowserStore.getState().selectTab('pane-0', tabB.id);
      expect(bridge.navigate).toHaveBeenCalledTimes(2);
      expect(bridge.disposeView).not.toHaveBeenCalled();

      // 仅在显式关闭 tabA 时才销毁 tabA 的原生视图
      useBrowserStore.getState().closeTab('pane-0', tabA.id);
      expect(bridge.disposeView).toHaveBeenCalledExactlyOnceWith(tabA.surfaceKey);
    } finally {
      surface.dispose();
    }
  });

  it.each(['close', 'clearSession'] as const)('释放原生视图并丢弃 %s 后迟到的导航状态', (reason) => {
    const bridge = createBridge();
    useWorkspaceStore.getState().setWorkspaceRoot('/projects/old');
    useBrowserStore.getState().openUrlInRightBrowser(target);
    const surfaceKey = useBrowserStore.getState().byPane['pane-0'].tabs[0]!.surfaceKey;
    const surface = connectBrowserSurface({
      paneKey: 'pane-0', bridge, initiallyOccluded: false, getBounds: () => initialBounds,
    });
    try {
      if (reason === 'close') {
        useUiStore.getState().closeTabInPane(0, 'browser');
      } else {
        useBrowserStore.getState().clearSessionBucket(useBrowserStore.getState().activeSessionId);
      }

      bridge.onNavigationState.mock.calls[0][0]({ ...navigation, paneKey: surfaceKey });
      expect(bridge.disposeView).toHaveBeenCalledWith(surfaceKey);
      expect(useBrowserStore.getState().byPane['pane-0']).toMatchObject({ url: '', navState: null, tabs: [] });
    } finally {
      surface.dispose();
    }
  });

  it('切换 workspaceRoot 不再清空浏览器分桶或销毁原生视图（design/0063）', () => {
    const bridge = createBridge();
    useWorkspaceStore.getState().setWorkspaceRoot('/projects/old');
    useBrowserStore.getState().openUrlInRightBrowser(target);
    const surface = connectBrowserSurface({
      paneKey: 'pane-0', bridge, initiallyOccluded: false, getBounds: () => initialBounds,
    });
    try {
      useWorkspaceStore.getState().setWorkspaceRoot('/projects/new');
      expect(bridge.disposeView).not.toHaveBeenCalled();
      expect(useBrowserStore.getState().byPane['pane-0'].tabs).toHaveLength(1);
    } finally {
      surface.dispose();
    }
  });

  it('无 window.verdor 时选择 Web 预览，联动打开地址自动创建标签并展开 Sheet', () => {
    expect(getNativeBrowserBridge()).toBeUndefined();
    useBrowserStore.getState().openUrlInRightBrowser('localhost:5173/preview');
    const pane = useBrowserStore.getState().byPane['pane-0'];
    expect(pane.url).toBe(target);
    expect(pane.tabs).toHaveLength(1);
    expect(useUiStore.getState().panes[0].activeTab).toBe('browser');
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);
    expect(useUiStore.getState().panes[0].selectedItemPath).toBe(pane.tabs[0]!.id);
  });

  it('BUG 0156 · 两阶段双缓冲冻结采用 JPEG Blob URL、落屏回执后隐藏、单跳原子恢复后释放 Blob URL', async () => {
    const createObjectURL = vi.fn(() => 'blob:verdor/snapshot-1');
    const revokeObjectURL = vi.fn();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;

    try {
      const commitOccludedHidden = vi.fn<NonNullable<DesktopBrowserBridge['commitOccludedHidden']>>()
        .mockResolvedValue(undefined);
      const revealDeferred = deferred<void>();
      const revealSurface = vi.fn<NonNullable<DesktopBrowserBridge['revealSurface']>>()
        .mockReturnValue(revealDeferred.promise);
      const bridge: DesktopBrowserBridge = {
        ...createBridge(),
        commitOccludedHidden,
        revealSurface,
      };
      bridge.setOccluded = vi.fn<DesktopBrowserBridge['setOccluded']>(async () => ({
        snapshotBytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
        snapshotMimeType: 'image/jpeg',
        freezeToken: 7,
      }));

      useBrowserStore.getState().setPaneUrl('pane-0', target);
      const surfaceKey = useBrowserStore.getState().byPane['pane-0'].tabs[0]!.surfaceKey;
      let currentBounds = initialBounds;
      const surface = connectBrowserSurface({
        paneKey: 'pane-0',
        bridge,
        initiallyOccluded: false,
        getBounds: () => currentBounds,
      });
      try {
        // 1. 触发两阶段冻结：携带 deferHide: true，生成 Blob URL 写入 Store 后才回执 commitOccludedHidden
        surface.setOccluded(true);
        expect(bridge.setOccluded).toHaveBeenCalledWith(surfaceKey, true, { deferHide: true });
        await vi.waitFor(() => expect(commitOccludedHidden).toHaveBeenCalledWith(surfaceKey, 7));
        expect(createObjectURL).toHaveBeenCalledOnce();
        expect(useBrowserStore.getState().byPane['pane-0'].snapshotDataUrl).toBe(
          'blob:verdor/snapshot-1',
        );

        // 2. 解除遮挡走单跳原子 revealSurface（带最新边界），resolve 前快照保持垫底不提前卸载，resolve 后清空并 revokeObjectURL
        currentBounds = { x: 260, y: 180, width: 520, height: 640 };
        bridge.syncBounds = vi.fn<DesktopBrowserBridge['syncBounds']>().mockResolvedValue(undefined);
        surface.setOccluded(false);
        expect(revealSurface).toHaveBeenCalledWith(surfaceKey, currentBounds);
        expect(bridge.syncBounds).not.toHaveBeenCalled();
        expect(useBrowserStore.getState().byPane['pane-0'].snapshotDataUrl).toBe(
          'blob:verdor/snapshot-1',
        );
        expect(revokeObjectURL).not.toHaveBeenCalled();

        revealDeferred.resolve();
        await vi.waitFor(() =>
          expect(useBrowserStore.getState().byPane['pane-0'].snapshotDataUrl).toBeNull(),
        );
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:verdor/snapshot-1');
      } finally {
        surface.dispose();
      }
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });
});
