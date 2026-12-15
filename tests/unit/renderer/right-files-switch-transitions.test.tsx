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
    expect(html).toContain('data-slot="markdown-save-status"');
  });
});
