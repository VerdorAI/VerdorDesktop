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

describe('统一单引擎代码高亮：CodeBlock / DiffViewer / 合并冲突（彻底移除 @pierre/diffs）', () => {
  it('package.json 已卸载 @pierre/diffs，短别名识别统一收口至 detect.ts', () => {
    const pkgJson = readFileSync(resolve(__dirname, '../../../package.json'), 'utf8');
    expect(pkgJson).not.toContain('@pierre/diffs');

    expect(resolveLanguageMetadataByHint('yml')?.id).toBe('yaml');
    expect(resolveLanguageMetadataByHint('ts')?.id).toBe('typescript');
    expect(resolveLanguageMetadataByHint('bash')?.id).toBe('shell');
    expect(resolveLanguageMetadataByHint('py')?.id).toBe('python');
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
