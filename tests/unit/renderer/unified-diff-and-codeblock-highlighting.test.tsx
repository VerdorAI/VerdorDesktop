import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { highlightCodeLines } from '@/components/code-editor/highlightLines';
import { resolveLanguageMetadataByHint } from '@/components/code-editor/languages/detect';
import { CodeBlock } from '@/components/common/CodeBlock';
import { DiffViewer } from '@/components/common/DiffViewer';
import {
  computeInlineDiffRange,
  parseMergeConflictDocument,
} from '@/components/common/diffTypes';
import { projectUnifiedPatchToModel } from '@/components/code-editor/diff/engine/patchProjector';

const SAMPLE_YAML_LINES = [
  'name: Release',
  'on:',
  '  push:',
  '    tags:',
  '      - "v*"',
  '  workflow_dispatch:',
  '    inputs:',
  '      dry_run: true',
  '      retries: 3',
  '      note: null',
];

describe('代码高亮与 Diff 渲染统一底座：CodeBlock 与 DiffViewer（CM6/Lezer 单引擎）', () => {
  it('package.json 与源码已彻底移除 @pierre/diffs，源码、代码块与 Diff 统一收敛至 CM6/Lezer 且语言别名收口至 detect.ts', () => {
    const pkgJson = readFileSync(resolve(__dirname, '../../../package.json'), 'utf8');
    expect(pkgJson).not.toContain('"@pierre/diffs"');

    const codeBlockSrc = readFileSync(
      resolve(__dirname, '../../../src/renderer/components/common/CodeBlock.tsx'),
      'utf8',
    );
    expect(codeBlockSrc).not.toContain('@pierre/diffs');
    const diffViewerSrc = readFileSync(
      resolve(__dirname, '../../../src/renderer/components/common/DiffViewer.tsx'),
      'utf8',
    );
    expect(diffViewerSrc).not.toContain('pierreDiffConfig');
    expect(diffViewerSrc).not.toContain('diffs-container');
    const hoverCardSrc = readFileSync(
      resolve(__dirname, '../../../src/renderer/features/link-preview/FileHoverCard.tsx'),
      'utf8',
    );
    expect(hoverCardSrc).not.toContain('@pierre/diffs');

    expect(resolveLanguageMetadataByHint('yml')?.id).toBe('yaml');
    expect(resolveLanguageMetadataByHint('ts')?.id).toBe('typescript');
    expect(resolveLanguageMetadataByHint('bash')?.id).toBe('shell');
    expect(resolveLanguageMetadataByHint('py')?.id).toBe('python');
  });

  it('BUG 0149：CM6 Diff 样式表零硬编码色值且完整配对四配色双主题与查找高亮，多处行内修改不误标中间未改动文本', () => {
    const diffCss = readFileSync(
      resolve(__dirname, '../../../src/renderer/components/code-editor/diff/diff.css'),
      'utf8',
    );
    // 零硬编码静态 Hex 色值
    expect(diffCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    // 绑定随四配色双主题切换的增/删/改/Ours/审阅语义令牌
    expect(diffCss).toContain('var(--diff-add-bg)');
    expect(diffCss).toContain('var(--diff-add-fg)');
    expect(diffCss).toContain('var(--diff-del-bg)');
    expect(diffCss).toContain('var(--diff-del-fg)');
    expect(diffCss).toContain('var(--diff-mod-bg)');
    expect(diffCss).toContain('var(--diff-mod-fg)');
    expect(diffCss).toContain('var(--diff-ours-bg)');
    expect(diffCss).toContain('var(--diff-ours-fg)');
    expect(diffCss).toContain('var(--review)');

    // Light DOM 下全局 CSS Custom Highlight API 直接作用于 Diff 代码行
    const globalsCss = readFileSync(
      resolve(__dirname, '../../../src/renderer/styles/globals.css'),
      'utf8',
    );
    expect(globalsCss).toContain('::highlight(verdor-find-match)');
    expect(globalsCss).toContain('::highlight(verdor-find-current)');
    expect(globalsCss).toContain("[data-verdor-find-active-line='true']");

    // 仅含 @@ 块头的局部补丁直接由 CM6 补丁投影器解析并输出多区间词级高亮
    const barePatch = [
      '@@ -1,2 +1,2 @@',
      ' const a = 1;',
      '-const bounds = [10, unchanged, 20];',
      '+const bounds = [15, unchanged, 25];',
      '',
    ].join('\n');

    // 验证 BUG 0149 复现用例在 unified 与 ribbon 两种模式下均只高亮 10/20 与 15/25，绝不误标 unchanged
    for (const layoutMode of ['unified', 'ribbon'] as const) {
      const model = projectUnifiedPatchToModel(barePatch, layoutMode);
      expect(model.hunks).toHaveLength(1);
      const hunk = model.hunks[0]!;
      const marks = model.inline[hunk.index];
      expect(marks).toBeTruthy();

      const oldLine = model.oldLines[hunk.old.start] ?? '';
      const newLine = model.newLines[hunk.new.start] ?? '';
      const oldTexts = (marks?.old[0] ?? []).map((s) => oldLine.slice(s.start, s.end));
      const newTexts = (marks?.new[0] ?? []).map((s) => newLine.slice(s.start, s.end));
      const combined = [...oldTexts, ...newTexts].join('|');

      expect(oldTexts).toEqual(['10', '20']);
      expect(newTexts).toEqual(['15', '25']);
      expect(combined).not.toContain('unchanged');
    }
  });

  it('highlightCodeLines 为 YAML 与 TypeScript 输出与编辑器一致的语义与层级类', async () => {
    const yamlRes = await highlightCodeLines(SAMPLE_YAML_LINES, {
      filePath: '.github/workflows/release.yml',
    });
    expect(yamlRes.languageId).toBe('yaml');
    expect(yamlRes.lines[0]?.some((s) => s.text === 'name' && s.className?.includes('tok-depth-0'))).toBe(true);
    expect(yamlRes.lines[0]?.some((s) => s.text === 'Release' && s.className?.includes('tok-lang-yaml-string'))).toBe(true);
    expect(yamlRes.lines[2]?.some((s) => s.text === 'push' && s.className?.includes('tok-depth-1'))).toBe(true);
    expect(yamlRes.lines[3]?.some((s) => s.text === 'tags' && s.className?.includes('tok-depth-2'))).toBe(true);
    expect(yamlRes.lines[7]?.some((s) => s.text === 'dry_run' && s.className?.includes('tok-depth-3'))).toBe(true);
    expect(yamlRes.lines[7]?.some((s) => s.text === 'true' && s.className?.includes('tok-lang-yaml-bool'))).toBe(true);
    expect(yamlRes.lines[8]?.some((s) => s.text === '3' && s.className?.includes('tok-lang-yaml-number'))).toBe(true);
    expect(yamlRes.lines[9]?.some((s) => s.text === 'null' && s.className?.includes('tok-lang-yaml-null'))).toBe(true);

    const tsRes = await highlightCodeLines(['export const count: number = 42;'], {
      languageHint: 'ts',
    });
    expect(tsRes.languageId).toBe('typescript');
    expect(tsRes.lines[0]?.some((s) => s.text === 'export' && s.className?.includes('tok-control'))).toBe(true);
    expect(tsRes.lines[0]?.some((s) => s.text === 'const' && s.className?.includes('tok-keyword'))).toBe(true);
    expect(tsRes.lines[0]?.some((s) => s.text === '42' && s.className?.includes('tok-number'))).toBe(true);
  });

  it('CodeBlock 与 DiffViewer（Unified / Split / 批注）输出标准 DOM 与 .verdor-code-editor，零 Shadow DOM', () => {
    const blockHtml = renderToStaticMarkup(
      React.createElement(CodeBlock, {
        code: SAMPLE_YAML_LINES.join('\n'),
        language: 'yml',
        extraLineAnnotations: [{ lineNumber: 1, metadata: 'note' }],
        renderExtraAnnotation: () => React.createElement('div', { 'data-slot': 'cb-note' }, '代码块批注'),
      }),
    );
    expect(blockHtml).toContain('verdor-code-editor');
    expect(blockHtml).toContain('data-lang="yaml"');
    expect(blockHtml).toContain('data-slot="cb-note"');
    expect(blockHtml).not.toContain('diffs-container');

    const patch = [
      '@@ -1,3 +1,3 @@',
      ' name: Release',
      '-      retries: 3',
      '+      retries: 5',
    ].join('\n');
    const diffHtml = renderToStaticMarkup(
      React.createElement(DiffViewer, {
        filePath: '.github/workflows/release.yml',
        diff: patch,
        mode: 'split',
        lineAnnotations: [
          { lineNumber: 2, side: 'additions', metadata: { id: 'c1', startLine: 2, endLine: 2 } },
        ],
        renderAnnotation: () => React.createElement('div', { 'data-slot': 'diff-note' }, '批注内容'),
      }),
    );
    expect(diffHtml).toContain('verdor-code-editor');
    expect(diffHtml).toContain('data-lang="yaml"');
    expect(diffHtml).toContain('data-slot="diff-line-content"');
    expect(diffHtml).toContain('data-slot="diff-note"');
    expect(diffHtml).not.toContain('diffs-container');
  });

  it('自动换行时行号和增删符号与首行代码顶部对齐，不改横向滚动模式', () => {
    const render = (wrapLines: boolean) => renderToStaticMarkup(
      React.createElement(DiffViewer, {
        filePath: 'example.ts', mode: 'unified', hideHeader: true, wrapLines,
        diff: `@@ -724 +726 @@\n-${'old '.repeat(40)}\n+${'new '.repeat(40)}\n`,
      }),
    );
    const wrapped = render(true);
    expect(wrapped).toContain('data-column-number="724"');
    expect(wrapped).toContain('data-column-number="726"');
    expect(wrapped).toContain('[&amp;_tr[data-slot=diff-code-line]&gt;td]:align-top');
    expect(render(false)).not.toContain(']:align-top');
  });

  it('parseMergeConflictDocument 与 DiffViewer 合并冲突视图支持标准冲突、diff3 与三选一按钮，computeInlineDiffRange 精准定位变更', () => {
    const conflictText = [
      'name: Release',
      '<<<<<<< HEAD',
      '  retries: 3',
      '||||||| base',
      '  retries: 1',
      '=======',
      '  retries: 5',
      '>>>>>>> feature/retry',
      'jobs:',
    ].join('\n');

    const segments = parseMergeConflictDocument(conflictText);
    expect(segments.map((s) => s.kind)).toEqual(['normal', 'conflict', 'normal']);
    if (segments[1]?.kind === 'conflict') {
      expect(segments[1].region.currentLabel).toBe('HEAD');
      expect(segments[1].region.incomingLabel).toBe('feature/retry');
      expect(segments[1].region.currentLines).toEqual(['  retries: 3']);
      expect(segments[1].region.incomingLines).toEqual(['  retries: 5']);
      expect(segments[1].region.startLineNumber).toBe(2);
      expect(segments[1].region.endLineNumber).toBe(8);
    }

    // 未闭合冲突标记安全退化为普通段
    const unclosed = parseMergeConflictDocument('<<<<<<< HEAD\n  retries: 3');
    expect(unclosed).toHaveLength(1);
    expect(unclosed[0]?.kind).toBe('normal');

    const conflictHtml = renderToStaticMarkup(
      React.createElement(DiffViewer, {
        filePath: '.github/workflows/release.yml',
        conflictContent: conflictText,
        onMergeConflictAction: () => {},
      }),
    );
    expect(conflictHtml).toContain('data-slot="diff-conflict-view"');
    expect(conflictHtml).toContain('data-slot="diff-conflict-action-current"');
    expect(conflictHtml).toContain('data-slot="diff-conflict-action-incoming"');
    expect(conflictHtml).toContain('data-slot="diff-conflict-action-both"');

    expect(computeInlineDiffRange('retries: 3', 'retries: 5')).toEqual({
      oldStart: 9,
      oldEnd: 10,
      newStart: 9,
      newEnd: 10,
    });
    expect(computeInlineDiffRange('same', 'same')).toBeNull();
  });
});
