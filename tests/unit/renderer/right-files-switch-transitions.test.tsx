// @vitest-environment node
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Node SSR 环境下代理 zustand.create，令 renderToStaticMarkup 实时读取最新 store.getState()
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

import { splitFileBreadcrumbDiff } from '@/features/right-side/files/filePreview';
import { FilePreviewSheet } from '@/features/right-side/files/FilePreviewSheet';
import { RightSideCardHeader } from '@/features/right-side/RightSideCardHeader';
import { useUiStore, type RightPaneState } from '@/stores/ui.store';
import { useWorkspaceStore, workspaceCacheKey } from '@/stores/workspace.store';

function createFilesPaneState(overrides: Partial<RightPaneState> = {}): RightPaneState {
  return {
    openTabs: ['files'],
    activeTab: 'files',
    openPluginTabs: [],
    activePluginTabId: null,
    sheetOpen: true,
    selectedItemPath: 'bugs/0121-demo.md',
    selectedItemRoot: '/repo/demo',
    openFileTabs: [
      {
        root: '/repo/demo',
        path: 'README.md',
        pinned: true,
        mode: 'render',
      },
      {
        root: '/repo/demo',
        path: 'bugs/0121-demo.md',
        pinned: false,
        mode: 'render',
      },
    ],
    fsViewMode: 'render',
    fsFilter: '',
    customSheetWidth: null,
    ...overrides,
  };
}

describe('right-side files granular switch transitions', () => {
  it('splits breadcrumb paths so unchanged prefixes stay static and only changed suffixes animate', () => {
    expect(splitFileBreadcrumbDiff(null, 'bugs/0121.md')).toEqual({
      unchangedPrefix: 'bugs › 0121.md',
      changedSuffix: '',
      hasChanged: false,
    });

    expect(splitFileBreadcrumbDiff('bugs/0121.md', 'bugs/0121.md')).toEqual({
      unchangedPrefix: 'bugs › 0121.md',
      changedSuffix: '',
      hasChanged: false,
    });

    expect(splitFileBreadcrumbDiff('bugs/0121.md', 'bugs/0122.md')).toEqual({
      unchangedPrefix: 'bugs › ',
      changedSuffix: '0122.md',
      hasChanged: true,
    });

    expect(
      splitFileBreadcrumbDiff('src/renderer/features/a/one.ts', 'src/renderer/features/b/two.ts'),
    ).toEqual({
      unchangedPrefix: 'src › renderer › features › ',
      changedSuffix: 'b › two.ts',
      hasChanged: true,
    });

    expect(splitFileBreadcrumbDiff('src/a.ts', 'tests/b.ts')).toEqual({
      unchangedPrefix: '',
      changedSuffix: 'tests › b.ts',
      hasChanged: true,
    });

    expect(splitFileBreadcrumbDiff('', 'bugs/0122.md')).toEqual({
      unchangedPrefix: '',
      changedSuffix: 'bugs › 0122.md',
      hasChanged: true,
    });

    expect(splitFileBreadcrumbDiff('/Users/xiao/docs/a.md', '/Users/xiao/docs/b.md', true)).toEqual({
      unchangedPrefix: '/Users/xiao/docs/',
      changedSuffix: 'b.md',
      hasChanged: true,
    });

    expect(
      splitFileBreadcrumbDiff('C:\\work\\docs\\a.md', 'C:\\work\\docs\\b.md', true),
    ).toEqual({
      unchangedPrefix: 'C:\\work\\docs\\',
      changedSuffix: 'b.md',
      hasChanged: true,
    });
  });

  it('renders dedicated inner filename slots for italic preview tabs and non-italic pinned tabs', () => {
    const pane = createFilesPaneState();
    const headerTitleRef = React.createRef<HTMLDivElement>();
    const html = renderToStaticMarkup(
      <RightSideCardHeader
        paneIdx={0}
        pane={pane}
        effectiveActiveTab="files"
        registeredPluginSlots={[]}
        activePluginSlot={null}
        isMobileViewport={false}
        isMobileFullscreenSheet={false}
        inlineDetail={false}
        headerTitleRef={headerTitleRef}
      />,
    );

    expect(html).toContain('data-slot="files-open-tabs-bar"');
    expect(html).toContain('data-pinned="false"');
    expect(html).toContain('data-pinned="true"');
    expect(html).toContain('data-slot="files-open-tab-name"');
    expect(html).toMatch(/data-slot="files-open-tab-name"[^>]*italic/);
    expect(html).toMatch(/data-slot="files-open-tab-name"[^>]*not-italic/);
  });

  it('renders granular breadcrumb diff slots and slide-fade toolbar wrappers in FilePreviewSheet', () => {
    const root = '/repo/demo';
    const path = 'bugs/0121-demo.md';
    useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: true });
    useWorkspaceStore.setState({
      supportsFileWriteRpc: true,
      filePreviewCache: {
        [workspaceCacheKey(root, path)]: {
          path,
          textContent: '# Demo\n\nHello',
          sha256: 'sha-demo',
          totalBytes: 14,
          truncated: false,
          isBinary: false,
          detectedMime: 'text/markdown',
          fetchedUnixMs: Date.now(),
          loadedFromStart: true,
        },
      },
    });

    const html = renderToStaticMarkup(
      <FilePreviewSheet
        root={root}
        path={path}
        paneIdx={0}
        mode="render"
        hasDiff={false}
        staged={false}
        onQuote={() => {}}
      />,
    );

    expect(html).toContain('data-slot="file-preview-breadcrumb"');
    expect(html).toContain('data-slot="file-breadcrumb-unchanged"');
    expect(html).toContain('data-slot="file-breadcrumb-changed"');
    expect(html).toContain('bugs › 0121-demo.md');
    expect(html).toContain('data-slot="file-toolbar-action-motion"');
    // 未修改干净态的 Markdown 不显示多余「已保存」提示与保存按钮；产生未保存草稿后才滑入显现
    expect(html).not.toContain('data-slot="markdown-save-status"');
    expect(html).not.toContain('data-slot="markdown-editor-save-btn"');

    const mdDraftKey = workspaceCacheKey(root, path);
    useWorkspaceStore.setState((prev) => ({
      ...prev,
      fileDrafts: {
        ...prev.fileDrafts,
        [mdDraftKey]: {
          key: mdDraftKey,
          workspaceRoot: root,
          filePath: path,
          baseSha256: 'sha-demo',
          savedContent: '# Demo\n\nHello',
          draftContent: '# Demo\n\nHello edited',
          draftRevision: 1,
          savingRevision: null,
          inFlight: false,
          requestGen: 0,
          lastWrittenSha256: 'sha-demo',
          saveState: 'dirty',
          loadedFromStart: true,
          isComplete: true,
        },
      },
    }));
    const dirtyMdHtml = renderToStaticMarkup(
      <FilePreviewSheet
        root={root}
        path={path}
        paneIdx={0}
        mode="render"
        hasDiff={false}
        staged={false}
        onQuote={() => {}}
      />,
    );
    // 统一由自动保存接管，顶栏不再展示「已保存/未保存」提示与手动保存按钮
    expect(dirtyMdHtml).not.toContain('data-slot="markdown-save-status"');
    expect(dirtyMdHtml).not.toContain('data-slot="markdown-editor-save-btn"');
    expect(html).toContain('data-slot="file-preview-dynamic-actions"');
    expect(html).toContain('data-slot="file-preview-mode-group"');
    expect(html).toContain('data-slot="file-preview-fixed-actions"');
    expect(html).toContain('data-mode="source"');
    expect(html).toContain('data-mode="diff"');
    expect(html).toContain('差异');
    expect(html).toContain('data-mode="render"');
    expect(html).toMatch(/disabled=""[^>]*data-mode="diff"|data-mode="diff"[^>]*disabled=""/);
    // 严格顺序：左侧动态区 -> 固定三态视图模式分段（源码·差异·渲染） -> 右侧固定组（🔍 ··· ⤢）
    const dynIdx = html.indexOf('data-slot="file-preview-dynamic-actions"');
    const modeIdx = html.indexOf('data-slot="file-preview-mode-group"');
    const fixedIdx = html.indexOf('data-slot="file-preview-fixed-actions"');
    expect(dynIdx).toBeGreaterThan(-1);
    expect(modeIdx).toBeGreaterThan(dynIdx);
    expect(fixedIdx).toBeGreaterThan(modeIdx);
  });

  it('always renders fixed 源码/差异/渲染 mode group with unavailable modes disabled while hiding idle save ghost button', () => {
    const root = '/repo/demo';
    const path = 'config/device.json';
    useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: true });
    useWorkspaceStore.setState({
      supportsFileWriteRpc: true,
      filePreviewCache: {
        [workspaceCacheKey(root, path)]: {
          path,
          textContent: '{"deviceId":"demo"}\n',
          sha256: 'sha-json',
          totalBytes: 20,
          truncated: false,
          isBinary: false,
          detectedMime: 'application/json',
          fetchedUnixMs: Date.now(),
          loadedFromStart: true,
        },
      },
    });

    const plainHtml = renderToStaticMarkup(
      <FilePreviewSheet
        root={root}
        path={path}
        paneIdx={0}
        mode="source"
        hasDiff={false}
        staged={false}
        onQuote={() => {}}
      />,
    );
    expect(plainHtml).toContain('data-slot="file-preview-toolbar"');
    expect(plainHtml).toContain('data-slot="file-preview-mode-group"');
    expect(plainHtml).toContain('差异');
    expect(plainHtml).toMatch(/disabled=""[^>]*data-mode="diff"|data-mode="diff"[^>]*disabled=""/);
    expect(plainHtml).toMatch(/disabled=""[^>]*data-mode="render"|data-mode="render"[^>]*disabled=""/);
    expect(plainHtml).not.toContain('data-slot="source-editor-save-btn"');
    expect(plainHtml).toContain('data-slot="file-preview-dynamic-actions"');
    expect(plainHtml).toContain('data-slot="file-preview-fixed-actions"');
    expect(plainHtml).toContain('data-slot="file-preview-find-btn"');
    expect(plainHtml).toContain('data-slot="file-preview-local-actions"');
    expect(plainHtml).not.toContain('data-slot="file-preview-quote-btn"');

    const diffableHtml = renderToStaticMarkup(
      <FilePreviewSheet
        root={root}
        path={path}
        paneIdx={0}
        mode="source"
        hasDiff
        staged={false}
        onQuote={() => {}}
      />,
    );
    expect(diffableHtml).toContain('data-slot="file-preview-mode-group"');
    expect(diffableHtml).toContain('data-mode="source"');
    expect(diffableHtml).toContain('data-mode="diff"');
    expect(diffableHtml).not.toMatch(/disabled=""[^>]*data-mode="diff"|data-mode="diff"[^>]*disabled=""/);
    expect(diffableHtml).toMatch(/disabled=""[^>]*data-mode="render"|data-mode="render"[^>]*disabled=""/);
  });
});
