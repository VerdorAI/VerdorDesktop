import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Node 环境下 renderToStaticMarkup 默认读取 getInitialState()，代理 zustand.create 使其读取实时 getState()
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
  return {
    ...actual,
    create: createLive,
  };
});

import {
  normalizeBackgroundTaskSummary,
  type BackgroundTaskSummary__Output,
} from '@shared/types/index';
import {
  buildBrowserTabLabelDragDescriptor,
  hasActiveDropZoneOfKind,
  isFileOrFolderDragPayload,
  registerLabelDropZone,
  resetLabelDragManagerForTests,
  shouldAutoCollapseOverlaySheetOnDrag,
  type ActiveLabelDragSession,
} from '@/components/label-drag';
import {
  buildInlineRefToken,
  markupToPlainPrompt,
  resolveInlineChipPresentation,
} from '@/features/composer/composerTriggers';
import { BrowserControlPill } from '@/features/right-side/browser/BrowserControlPill';
import {
  computeVerticalInsertIndex,
  extractDroppedBrowserUrl,
  isNoopTabReorder,
} from '@/features/right-side/browser/browserTabDnd';
import { selectRunningTerminalOpenPorts } from '@/features/right-side/browser/terminalOpenPorts';
import { RightSideBrowserTab } from '@/features/right-side/RightSideBrowserTab';
import { useBrowserStore } from '@/stores/browser.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

function makeTask(
  overrides: Partial<BackgroundTaskSummary__Output> & { taskId: string },
): BackgroundTaskSummary__Output {
  return normalizeBackgroundTaskSummary({
    taskId: overrides.taskId,
    scope: overrides.scope ?? 'TASK_SCOPE_WORKSPACE',
    sessionId: overrides.sessionId ?? '',
    workspaceRoot: overrides.workspaceRoot ?? '/workspace/verdor',
    command: overrides.command ?? 'pnpm dev',
    title: overrides.title ?? 'pnpm dev',
    status: overrides.status ?? 'TASK_STATUS_RUNNING',
    exitCode: overrides.exitCode ?? 0,
    createdUnixMs: '1000',
    updatedUnixMs: overrides.updatedUnixMs ?? '2000',
    finishedUnixMs: '0',
    detectedLocalUrl: overrides.detectedLocalUrl ?? '',
    kind: overrides.kind ?? 'pty',
  });
}

afterEach(() => {
  resetLabelDragManagerForTests();
  useBrowserStore.getState().reset();
  useUiStore.getState().reset();
  useWorkspaceStore.getState().setWorkspaceRoot('');
  useTerminalStore.setState({
    tasks: [],
    sessionTasksBySessionId: {},
    detectedLocalUrls: {},
  });
  useSessionStore.setState({ activeSessionId: null });
});

describe('右侧浏览器单行垂直标签、悬浮控制条与实时终端开放端口', () => {
  it('展示 Chrome 单行垂直标签、真实 Favicon 与下方 + 按钮，彻底移除手动交接与静态端口推荐', () => {
    useSessionStore.setState({ activeSessionId: 'sess-ui' });
    useBrowserStore.getState().setActiveSession('sess-ui');
    useBrowserStore.getState().openUrlInRightBrowser('https://github.com/verdor/app', 'pane-0', {
      openSheet: true,
      title: 'Verdor App · GitHub',
    });
    const tab = useBrowserStore.getState().byPane['pane-0'].tabs[0]!;
    useBrowserStore.getState().applyNavigationState({
      paneKey: tab.surfaceKey,
      url: 'https://github.com/verdor/app',
      title: 'Verdor App · GitHub',
      faviconUrl: 'data:image/png;base64,iVBORw0KGgo=',
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      recentConsoleErrors: [],
    });
    useBrowserStore.getState().applyControlStateEvent({
      surfaceKey: tab.surfaceKey,
      tabId: tab.id,
      ownerSessionId: 'sess-ui',
      handedOffFromUser: true,
      controlState: 'agent_controlled',
      controlEpoch: 1,
      stateRevision: 1,
      displayHost: 'github.com',
    });

    const html = renderToStaticMarkup(<RightSideBrowserTab paneIdx={0} visible />);

    // 1. 彻底移除机器人手动交接按钮、标签内交接按钮与静态常用本地预览
    expect(html).not.toContain('data-slot="right-browser-handoff-toggle"');
    expect(html).not.toContain('data-slot="right-browser-tab-handoff"');
    expect(html).not.toContain('data-slot="right-browser-handoff-confirm"');
    expect(html).not.toContain('常用本地预览');
    expect(html).not.toContain('localhost:4173');

    // 2. 展示真实 Favicon 图片与右下角 AI 受控语义圆点，而非替换图标
    expect(html).toContain('data-slot="right-browser-tab-favicon-img"');
    expect(html).toContain('src="data:image/png;base64,iVBORw0KGgo="');
    expect(html).toContain('data-slot="right-browser-tab-ai-dot"');

    // 3. 右侧标签栏顶栏具备收起图标轨按钮与收起网页 >> 按钮，+ 新建按钮在列表下方，且具备 Sidebar 同款滑板与 label-drag 可拖拽标签
    expect(html).toContain('data-slot="right-browser-rail-toggle"');
    expect(html).toContain('data-slot="right-browser-collapse-sheet"');
    expect(html).toContain('data-slot="right-browser-tab-hover-plate"');
    expect(html).toContain('data-label-draggable="true"');
    expect(html).toContain('data-slot="right-browser-new-tab"');
    const tabIndex = html.indexOf('data-slot="right-browser-tab-item"');
    const newTabIndex = html.indexOf('data-slot="right-browser-new-tab"');
    expect(tabIndex).toBeGreaterThan(-1);
    expect(newTabIndex).toBeGreaterThan(tabIndex);

    // 4. 无运行中终端开放端口时彻底隐藏底部端口区
    expect(html).not.toContain('data-slot="right-browser-terminal-ports"');
  });

  it('仅识别运行中终端开放端口并以全宽单行渲染，自动将 0.0.0.0 归一为 localhost', () => {
    const runningVite = makeTask({
      taskId: 't-vite',
      title: 'pnpm dev',
      command: 'pnpm dev --port 5173',
      status: 'TASK_STATUS_RUNNING',
      detectedLocalUrl: 'http://0.0.0.0:5173/app',
    });
    const runningApi = makeTask({
      taskId: 't-api',
      title: 'api-server',
      command: 'go run ./cmd/api --port 8080',
      status: 'TASK_STATUS_RUNNING',
    });
    const exitedServer = makeTask({
      taskId: 't-old',
      title: 'old-server',
      command: 'vite --port 4173',
      status: 'TASK_STATUS_EXITED',
    });

    const ports = selectRunningTerminalOpenPorts({
      tasks: [runningVite, runningApi, exitedServer],
      sessionTasksBySessionId: {},
      detectedLocalUrls: {},
      sessionId: 'sess-ports',
      workspaceRoot: '/workspace/verdor',
    });
    expect(ports).toEqual([
      { port: '5173', url: 'http://localhost:5173/app', label: 'pnpm dev', taskId: 't-vite' },
      { port: '8080', url: 'http://localhost:8080/', label: 'api-server', taskId: 't-api' },
    ]);

    useSessionStore.setState({ activeSessionId: 'sess-ports' });
    useWorkspaceStore.getState().setWorkspaceRoot('/workspace/verdor');
    useTerminalStore.setState({
      tasks: [runningVite, runningApi, exitedServer],
      sessionTasksBySessionId: {},
      detectedLocalUrls: {},
    });
    useBrowserStore.getState().setActiveSession('sess-ports');
    useBrowserStore.getState().openUrlInRightBrowser('http://localhost:5173/app', 'pane-0', {
      openSheet: true,
    });

    const html = renderToStaticMarkup(<RightSideBrowserTab paneIdx={0} visible />);
    expect(html).toContain('data-slot="right-browser-terminal-ports"');
    expect(html).toContain('data-slot="right-browser-port-hover-plate"');
    expect(html).toContain('终端开放端口');
    expect(html).toContain('data-port="5173"');
    expect(html).toContain('data-port="8080"');
    expect(html).not.toContain('data-port="4173"');
  });

  it('悬浮控制条符合 spec/0015 8px/6px 同心圆角与纯图标按钮（无可见按钮文字）', () => {
    const html = renderToStaticMarkup(
      <BrowserControlPill mode="agent_controlled" onAction={() => {}} />,
    );
    expect(html).toContain('data-slot="browser-control-pill-overlay"');
    expect(html).toContain('z-[var(--z-local-float)]');
    expect(html).toContain('rounded-lg');
    expect(html).toContain('rounded-md');
    expect(html).toContain('aria-label="暂停接管"');
    expect(html).toContain('aria-label="取消控制"');
    expect(html).not.toContain('<span>暂停接管</span>');
    expect(html).not.toContain('<span>取消控制</span>');
  });

  it('Linux 原生态停靠模式渲染在视口下方零遮挡紧凑槽（data-slot="browser-control-pill-docked"），不走视口内 absolute 覆层', () => {
    const dockedHtml = renderToStaticMarkup(
      <BrowserControlPill mode="agent_controlled" dockedBelowViewport onAction={() => {}} />,
    );
    expect(dockedHtml).toContain('data-slot="browser-control-pill-docked"');
    expect(dockedHtml).not.toContain('data-slot="browser-control-pill-overlay"');
    expect(dockedHtml).toContain('data-slot="browser-control-pill"');
    expect(dockedHtml).toContain('rounded-lg');
  });

  it('支持中键在源标签正下方后台建 Tab、拖链接定向插入建 Tab 与零刷新拖拽排序', () => {
    useSessionStore.setState({ activeSessionId: 'sess-dnd' });
    useBrowserStore.getState().setActiveSession('sess-dnd');
    const store = useBrowserStore.getState();

    const t1 = store.createTab('pane-0', 'https://a.example.test', { openSheet: false });
    const t2 = store.createTab('pane-0', 'https://b.example.test', { openSheet: false });
    store.selectTab('pane-0', t1.id, { openSheet: false });

    // 1. 中键后台在 t1 正下方新建标签，不抢走 t1 的激活态
    const mid = store.openLinkInNewTabFromSurface(t1.surfaceKey, 'https://mid.example.test', {
      activate: false,
    });
    expect(mid).not.toBeNull();
    let pane = useBrowserStore.getState().byPane['pane-0'];
    expect(pane.tabs.map((t) => t.id)).toEqual([t1.id, mid!.id, t2.id]);
    expect(pane.activeTabId).toBe(t1.id);

    // 2. 拖入链接到顶部位置（index=0）插入并激活
    const inserted = store.insertTabAt('pane-0', 'https://top.example.test', 0, {
      activate: true,
      openSheet: false,
    });
    pane = useBrowserStore.getState().byPane['pane-0'];
    expect(pane.tabs.map((t) => t.id)).toEqual([inserted.id, t1.id, mid!.id, t2.id]);
    expect(pane.activeTabId).toBe(inserted.id);

    // 3. 拖拽排序将末尾 t2 移至 index=1，保留原 surfaceKey 与当前激活态
    const originalSurfaceKey = t2.surfaceKey;
    store.reorderTab('pane-0', t2.id, 1);
    pane = useBrowserStore.getState().byPane['pane-0'];
    expect(pane.tabs.map((t) => t.id)).toEqual([inserted.id, t2.id, t1.id, mid!.id]);
    expect(pane.tabs[1]?.surfaceKey).toBe(originalSurfaceKey);
    expect(pane.activeTabId).toBe(inserted.id);

    // 4. 拖拽 URL 解析与插入位置几何纯函数
    expect(
      extractDroppedBrowserUrl({
        getData: (type) =>
          type === 'text/uri-list' ? '# comment\nhttps://docs.verdor.dev/guide\n' : '',
      }),
    ).toBe('https://docs.verdor.dev/guide');
    expect(
      extractDroppedBrowserUrl({
        getData: (type) => (type === 'text/plain' ? 'just normal sentence' : ''),
      }),
    ).toBeNull();
    expect(
      extractDroppedBrowserUrl({
        getData: (type) => (type === 'text/plain' ? 'localhost:5173/demo' : ''),
      }),
    ).toBe('http://localhost:5173/demo');

    const rects = [
      { top: 100, height: 34 },
      { top: 136, height: 34 },
    ];
    expect(computeVerticalInsertIndex(110, rects)).toBe(0);
    expect(computeVerticalInsertIndex(125, rects)).toBe(1);
    expect(computeVerticalInsertIndex(165, rects)).toBe(2);
    expect(isNoopTabReorder(1, 1)).toBe(true);
    expect(isNoopTabReorder(1, 2)).toBe(true);
    expect(isNoopTabReorder(1, 0)).toBe(false);
  });

  it('浏览器标签接入 label-drag：支持轨内不收起排序、拖出左缘自动收起 Sheet 并落入对话区生成链接芯片', () => {
    const validDesc = buildBrowserTabLabelDragDescriptor({
      sourceId: 'browser-tab:0:tab-1',
      paneKey: 'pane-0',
      tabId: 'tab-1',
      url: 'https://verdor.dev/docs/arch',
      title: '零号台 | 产品问题记录与跟进',
      compactRail: false,
    });
    expect(validDesc.presentation.kind).toBe('link');
    expect(validDesc.presentation.leadingIcon).toBe('globe');
    expect(validDesc.presentation.tone).toBe('link');
    expect(validDesc.presentation.trailing).toEqual({ kind: 'icon', icon: 'external-link' });
    expect(validDesc.chipPayload.targetKey).toBe('https://verdor.dev/docs/arch');
    expect(validDesc.chipPayload.displayName).toBe('零号台 | 产品问题记录与跟进');
    expect(validDesc.chipPayload.browserTab).toEqual({
      paneKey: 'pane-0',
      tabId: 'tab-1',
      url: 'https://verdor.dev/docs/arch',
      compactRail: false,
    });
    // 浏览器标签不属于本地文件载荷，不会被代码/Markdown 编辑器误吞
    expect(isFileOrFolderDragPayload(validDesc.chipPayload)).toBe(false);

    // 空白新标签页仍可走 label-drag 做轨内排序，但 targetKey 为空、不带外跳尾标
    const blankDesc = buildBrowserTabLabelDragDescriptor({
      sourceId: 'browser-tab:0:tab-blank',
      paneKey: 'pane-0',
      tabId: 'tab-blank',
      url: '',
      title: '新标签页',
    });
    expect(blankDesc.chipPayload.targetKey).toBe('');
    expect(blankDesc.presentation.trailing).toBeNull();

    // 落入对话输入舱后可精确还原链接芯片外观并序列化为 Markdown 链接
    const token = buildInlineRefToken(
      validDesc.chipPayload.targetKey,
      validDesc.chipPayload.displayName,
    );
    expect(markupToPlainPrompt(`请帮我看看 ${token} 里的方案`)).toBe(
      '请帮我看看 [零号台 | 产品问题记录与跟进](https://verdor.dev/docs/arch) 里的方案',
    );
    const chipMeta = resolveInlineChipPresentation(
      validDesc.chipPayload.targetKey,
      validDesc.chipPayload.displayName,
    );
    expect(chipMeta.kind).toBe('link');
    expect(chipMeta.leadingIcon).toBe('globe');
    expect(chipMeta.displayName).toBe('零号台 | 产品问题记录与跟进');

    const sheetRect = { left: 320, top: 48, width: 960, height: 760 };
    const makeDragSession = (
      desc: typeof validDesc,
      pointer: { x: number; y: number },
      hoveredZoneId: string | null = null,
    ): ActiveLabelDragSession => ({
      sessionId: 42,
      phase: 'dragging',
      startedAtMs: 100,
      pointer,
      hoveredZoneId,
      source: {
        ...desc,
        id: desc.sourceId,
        sourceRect: { left: 1040, top: 140, width: 220, height: 34 },
        pointerStart: { x: 1100, y: 156 },
        grabOffset: { x: 60, y: 16 },
      },
    });

    // 1. 悬停在右侧标签轨投放区内：保持覆盖式浏览器 Sheet 展开以便纵向排序
    expect(
      shouldAutoCollapseOverlaySheetOnDrag({
        isOverlaySheet: true,
        dragSession: makeDragSession(validDesc, { x: 1120, y: 220 }, 'browser-tab-list-pane-0'),
        hasActiveEditorDropZone: false,
        isHoveredOnEditorZone: false,
        sheetRect,
      }),
    ).toBe(false);

    // 2. 携带有效 URL 向左拖出 260px 标签轨（朝向对话区）：立即自动收起覆盖式 Sheet 露出对话区
    expect(
      shouldAutoCollapseOverlaySheetOnDrag({
        isOverlaySheet: true,
        dragSession: makeDragSession(validDesc, { x: 860, y: 220 }, null),
        hasActiveEditorDropZone: false,
        isHoveredOnEditorZone: false,
        sheetRect,
      }),
    ).toBe(true);

    // 3. 50px 紧凑图标轨向左离开 64px 即可自动收起 Sheet，不必拖满 260px
    const compactDesc = buildBrowserTabLabelDragDescriptor({
      sourceId: 'browser-tab:0:tab-compact',
      paneKey: 'pane-0',
      tabId: 'tab-compact',
      url: 'https://github.com/verdor/app',
      title: 'Verdor App',
      compactRail: true,
    });
    expect(
      shouldAutoCollapseOverlaySheetOnDrag({
        isOverlaySheet: true,
        dragSession: makeDragSession(compactDesc, { x: 1150, y: 220 }, null),
        hasActiveEditorDropZone: false,
        isHoveredOnEditorZone: false,
        sheetRect,
      }),
    ).toBe(true);

    // 4. 空白新标签页即便拖出右轨也不收起 Sheet（对话区不接收无 URL 的空白页）
    expect(
      shouldAutoCollapseOverlaySheetOnDrag({
        isOverlaySheet: true,
        dragSession: makeDragSession(blankDesc, { x: 500, y: 220 }, null),
        hasActiveEditorDropZone: false,
        isHoveredOnEditorZone: false,
        sheetRect,
      }),
    ).toBe(false);

    // 5. 校验 browser-tab-list 与 composer 投放区准入隔离
    const fakeEl = {
      isConnected: true,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }),
    } as unknown as HTMLElement;
    const unregList = registerLabelDropZone({
      id: 'browser-tab-list-pane-0',
      kind: 'browser-tab-list',
      priority: 30,
      getElement: () => fakeEl,
      accepts: (p) => p.browserTab?.paneKey === 'pane-0',
      onDrop: () => true,
    });
    const unregComposer = registerLabelDropZone({
      id: 'composer-drop-zone-test',
      kind: 'composer',
      priority: 0,
      getElement: () => fakeEl,
      accepts: (p) => !p.browserTab || /^https?:\/\//i.test(p.targetKey),
      onDrop: () => true,
    });

    expect(hasActiveDropZoneOfKind('browser-tab-list', validDesc.chipPayload)).toBe(true);
    expect(hasActiveDropZoneOfKind('browser-tab-list', blankDesc.chipPayload)).toBe(true);
    expect(hasActiveDropZoneOfKind('composer', validDesc.chipPayload)).toBe(true);
    expect(hasActiveDropZoneOfKind('composer', blankDesc.chipPayload)).toBe(false);

    unregList();
    unregComposer();
  });
});
