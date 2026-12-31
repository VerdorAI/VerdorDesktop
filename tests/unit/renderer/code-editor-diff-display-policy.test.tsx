/**
 * `[Test]` 全新文件/全删文件不分栏与全删默认收起、>1000 行纯新增按需加载纯逻辑单测。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RibbonDiffEditor } from '@/components/code-editor/diff';
import {
  LARGE_ADDED_FILE_LINE_THRESHOLD,
  countDiffLines,
  isWholeFileSingleSideDiff,
  resolveDiffHiddenGate,
} from '@/features/right-side/git/diffDisplayPolicy';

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
});
