/**
 * `[Test]` 全新文件/全删文件不分栏与全删默认收起、>1000 行纯新增按需加载纯逻辑单测。
 */

import * as React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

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

import { RibbonDiffEditor } from '@/components/code-editor/diff';
import { GitDiffSheet } from '@/features/right-side/git/GitDiffSheet';
import {
  LARGE_ADDED_FILE_LINE_THRESHOLD,
  countDiffLines,
  isWholeFileSingleSideDiff,
  resolveDiffHiddenGate,
} from '@/features/right-side/git/diffDisplayPolicy';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { resetVerdorClientForTests, setSimulatedRuntimeOverride } from '@/platform';

describe('diffDisplayPolicy · 全增/全删单栏收口与默认延迟加载门控', () => {
  it('准确统计 LF / CRLF / 尾换行与空文本行数', () => {
    expect(countDiffLines('')).toBe(0);
    expect(countDiffLines('one')).toBe(1);
    expect(countDiffLines('a\nb\n')).toBe(2);
    expect(countDiffLines('a\r\nb\r\nc')).toBe(3);
  });

  it('全删文件默认收起，点击 revealed 后放行；冲突文件不受影响', () => {
    expect(
      resolveDiffHiddenGate({
        statusLetter: 'D',
        fileRemoved: 42,
        revealed: false,
      }),
    ).toEqual({ kind: 'deleted', lineCount: 42 });

    expect(
      resolveDiffHiddenGate({
        statusLetter: 'D',
        fileRemoved: 42,
        revealed: true,
      }),
    ).toBeNull();

    expect(
      resolveDiffHiddenGate({
        contents: { oldContent: 'a\nb\n', newContent: '', newMissing: true },
        revealed: false,
      }),
    ).toEqual({ kind: 'deleted', lineCount: 2 });

    expect(
      resolveDiffHiddenGate({
        statusLetter: 'D',
        contents: { oldContent: 'a\n', newContent: '', isConflict: true },
        revealed: false,
      }),
    ).toBeNull();
  });

  it('纯新增文件 <= 1000 行直接显示，> 1000 行默认收起且点击后放行', () => {
    const exact1000 = Array.from({ length: LARGE_ADDED_FILE_LINE_THRESHOLD }, (_, i) => `l${i}`).join('\n') + '\n';
    const over1000 = `${exact1000}extra\n`;

    expect(
      resolveDiffHiddenGate({
        statusLetter: 'A',
        fileAdded: 1000,
        revealed: false,
      }),
    ).toBeNull();

    expect(
      resolveDiffHiddenGate({
        statusLetter: 'A',
        fileAdded: 1001,
        revealed: false,
      }),
    ).toEqual({ kind: 'large-added', lineCount: 1001 });

    expect(
      resolveDiffHiddenGate({
        statusLetter: '?',
        contents: { oldContent: '', newContent: exact1000, oldMissing: true },
        revealed: false,
      }),
    ).toBeNull();

    expect(
      resolveDiffHiddenGate({
        statusLetter: '?',
        contents: { oldContent: '', newContent: over1000, oldMissing: true },
        revealed: false,
      }),
    ).toEqual({ kind: 'large-added', lineCount: 1001 });

    expect(
      resolveDiffHiddenGate({
        statusLetter: 'A',
        contents: { oldContent: '', newContent: over1000, oldMissing: true },
        revealed: true,
      }),
    ).toBeNull();

    // 普通修改文件即使新增 > 1000 行也不属于全新增门控
    expect(
      resolveDiffHiddenGate({
        statusLetter: 'M',
        fileAdded: 1500,
        contents: { oldContent: 'old\n', newContent: over1000 },
        revealed: false,
      }),
    ).toBeNull();
  });

  it('只读 RibbonDiffEditor 对全新文件与全删文件在分栏模式下自动收口为全宽单栏', () => {
    expect(isWholeFileSingleSideDiff('A', null)).toBe(true);
    expect(isWholeFileSingleSideDiff('D', null)).toBe(true);
    expect(isWholeFileSingleSideDiff('M', { oldContent: 'a', newContent: 'b' })).toBe(false);

    const addedHtml = renderToStaticMarkup(
      <RibbonDiffEditor
        filePath="src/new.ts"
        oldContent=""
        newContent="export const x = 1;"
        missingSide="left"
        layoutMode="ribbon"
        editableSide="none"
      />,
    );
    expect(addedHtml).toContain('data-layout-mode="unified"');
    expect(addedHtml).toContain('data-slot="ribbon-diff-unified-pane"');
    expect(addedHtml).not.toContain('data-slot="ribbon-canvas"');

    const deletedHtml = renderToStaticMarkup(
      <RibbonDiffEditor
        filePath="src/old.ts"
        oldContent="export const y = 2;"
        newContent=""
        missingSide="right"
        layoutMode="ribbon"
        editableSide="none"
      />,
    );
    expect(deletedHtml).toContain('data-layout-mode="unified"');
    expect(deletedHtml).toContain('data-slot="ribbon-diff-unified-pane"');
    expect(deletedHtml).not.toContain('data-slot="ribbon-canvas"');

    // 写盘冲突等可编辑对比弹窗仍保留双栏以便合并编辑
    const editableAddedHtml = renderToStaticMarkup(
      <RibbonDiffEditor
        filePath="src/new.ts"
        oldContent=""
        newContent="export const x = 1;"
        missingSide="left"
        layoutMode="ribbon"
        editableSide="right"
      />,
    );
    expect(editableAddedHtml).toContain('data-layout-mode="ribbon"');
    expect(editableAddedHtml).toContain('data-slot="ribbon-canvas"');
  });

  it('GitDiffSheet 提供跳转文件、默认软件打开与自动换行切换，移除单文件专注模式与文件头多余批注按钮；FilePreviewSheet Diff 禁止折叠未改动行', () => {
    setSimulatedRuntimeOverride('electron');
    useConnectionStore.setState({
      activeNodeId: 'local-1',
      focusedNodeId: 'local-1',
      connection: { status: 'connected', isLocalTransport: true } as never,
      devices: [{ nodeId: 'local-1', status: 'connected', isLocalTransport: true } as never],
      devicesById: { 'local-1': { nodeId: 'local-1', status: 'connected', isLocalTransport: true } as never },
    });
    useUiStore.setState({ codeWrap: false });

    try {
      const html = renderToStaticMarkup(
        <GitDiffSheet
          root="/tmp/demo-repo"
          files={[
            { path: 'src/app.ts', status: 'M', staged: false, added: 5, removed: 2 },
            { path: 'src/removed.ts', status: 'D', staged: false, added: 0, removed: 12 },
          ]}
          active="unstaged::src/app.ts"
          comments={[]}
          moveTo={null}
          onActive={vi.fn()}
          onNavigate={vi.fn()}
          onComment={vi.fn()}
          onOpenInFiles={vi.fn()}
          onClose={vi.fn()}
          onStage={vi.fn()}
          writable
          pendingReview={null}
        />,
      );

      // 1. 文件头状态徽标使用语义彩色方块（M 琥珀橙 / D 朱砂红），文件间具备明确分隔带
      expect(html).toContain('data-slot="git-diff-section-status" data-git-status="M"');
      expect(html).toContain('bg-amber/14 text-amber');
      expect(html).toContain('data-slot="git-diff-section-status" data-git-status="D"');
      expect(html).toContain('bg-destructive/14 text-destructive');
      expect(html.match(/data-slot="git-diff-section-divider"/g)).toHaveLength(1);

      // 2. 顶栏布局：搜索/换行/折叠三图标成排，行内/双栏以 ButtonGroup 纯图标收尾（>> 移至右侧列表头刷新按钮之后），且无「评论」文字按钮
      const utilityIdx = html.indexOf('data-slot="git-diff-utility-actions"');
      const findIdx = html.indexOf('data-slot="git-diff-find-btn"');
      const wrapIdx = html.indexOf('data-slot="git-diff-wrap-toggle"');
      const collapseAllIdx = html.indexOf('data-slot="git-diff-collapse-all-btn"');
      const modeGroupIdx = html.indexOf('data-slot="git-diff-mode-group"');
      expect(utilityIdx).toBeGreaterThan(-1);
      expect(findIdx).toBeGreaterThan(utilityIdx);
      expect(wrapIdx).toBeGreaterThan(findIdx);
      expect(collapseAllIdx).toBeGreaterThan(wrapIdx);
      expect(modeGroupIdx).toBeGreaterThan(collapseAllIdx);
      expect(html).not.toContain('data-slot="git-diff-collapse-detail-btn"');
      expect(html).toContain('data-slot="git-diff-mode-unified"');
      expect(html).toContain('data-slot="git-diff-mode-split"');
      expect(html).not.toContain('data-slot="git-diff-comment-trigger"');
      expect(html).not.toContain('>评论<');
      expect(html).not.toContain('>行内对比<');
      expect(html).not.toContain('>双栏对比<');
      expect(html).not.toContain('>全部折叠<');

      expect(html).toContain('data-slot="git-section-open-in-files-btn"');
      expect(html).toContain('data-slot="git-section-open-default-btn"');
      // 已删文件不显示「在文件中打开」和「默认软件打开」，因此两类按钮均仅出现 1 次（对应 src/app.ts）
      expect(html.match(/data-slot="git-section-open-in-files-btn"/g)).toHaveLength(1);
      expect(html.match(/data-slot="git-section-open-default-btn"/g)).toHaveLength(1);
      // 单文件专注对比按钮与视图已彻底移除，文件头仅保留跳转/默认打开与更多菜单
      expect(html).not.toContain('data-slot="git-diff-focus-toggle"');
      expect(html).not.toContain('data-slot="git-section-focus-btn"');
      expect(html).not.toContain('data-slot="git-diff-focus-viewport"');

      const filePreviewSrc = readFileSync(
        resolve(__dirname, '../../../src/renderer/features/right-side/files/FilePreviewSheet.tsx'),
        'utf8',
      );
      expect(filePreviewSrc).toContain('collapseUnchanged={false}');
      expect(filePreviewSrc).not.toMatch(/<LazyRibbonDiffEditor[\s\S]*?\bcollapseUnchanged\s*\n/);
    } finally {
      resetVerdorClientForTests();
      useUiStore.getState().reset();
    }
  });
});
