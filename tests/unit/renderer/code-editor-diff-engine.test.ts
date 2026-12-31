/**
 * `[Test]` Wave 1 纯 TS 差分与词级高亮引擎单元测试（`design/0103`、`plan/0108`、`BUG 0149`）。
 */

import { describe, expect, it } from 'vitest';
import {
  applyLineEnding,
  computeLineHunks,
  detectDominantEol,
  splitLinesNormalized,
} from '@/components/code-editor/diff/engine/myersDiff';
import {
  computeHunkInlineMarks,
  INLINE_DIFF_MAX_LINE_CHARS,
  INLINE_DIFF_MAX_LINES,
  marksCoverLine,
} from '@/components/code-editor/diff/engine/inlineWordDiff';
import { projectUnifiedPatchToModel } from '@/components/code-editor/diff/engine/patchProjector';

describe('myersDiff · 行级差分、CRLF 免疫、锚点降级与缩进启发式', () => {
  it('T2: LF 与 CRLF 内容完全一致时零假阳性差异，且保留原主导行尾', () => {
    const lf = 'const a = 1;\nconst b = 2;\n';
    const crlf = 'const a = 1;\r\nconst b = 2;\r\n';
    expect(detectDominantEol(lf)).toBe('\n');
    expect(detectDominantEol(crlf)).toBe('\r\n');

    const hunks = computeLineHunks(splitLinesNormalized(lf), splitLinesNormalized(crlf));
    expect(hunks).toEqual([]);
    expect(applyLineEnding('line1\nline2', '\r\n')).toBe('line1\r\nline2');
  });

  it('缩进启发式将纯新增函数块滑移到空行之后而非切在上一函数结尾大括号', () => {
    const oldLines = ['function a() {', '  return 1;', '}', '', 'function c() {', '  return 3;', '}'];
    const newLines = [
      'function a() {',
      '  return 1;',
      '}',
      '',
      'function b() {',
      '  return 2;',
      '}',
      '',
      'function c() {',
      '  return 3;',
      '}',
    ];
    const hunks = computeLineHunks(oldLines, newLines, { indentHeuristic: true });
    expect(hunks).toHaveLength(1);
    expect(hunks[0]!.kind).toBe('added');
    // 新增块从 function b() 或其前导空行干净切入，不割裂 function a() 的闭合 '}'
    expect(newLines[hunks[0]!.new.start]).not.toBe('}');
  });

  it('T6: 超出 Myers maxEdits 预算时触发唯一行锚点分治且快速收敛', () => {
    const oldLines: string[] = [];
    const newLines: string[] = [];
    for (let i = 0; i < 60; i += 1) {
      oldLines.push(`anchor_unique_${i}`);
      newLines.push(`anchor_unique_${i}`);
      if (i % 3 === 0) {
        oldLines.push(`old_chunk_${i}_a`, `old_chunk_${i}_b`);
        newLines.push(`new_chunk_${i}_x`, `new_chunk_${i}_y`, `new_chunk_${i}_z`);
      }
    }
    const start = performance.now();
    const hunks = computeLineHunks(oldLines, newLines, { maxEdits: 8 });
    const elapsedMs = performance.now() - start;

    expect(elapsedMs).toBeLessThan(200);
    expect(hunks.length).toBeGreaterThan(5);
    // 验证将 hunks 应用回 oldLines 后精确还原 newLines
    const reconstructed: string[] = [];
    let cursor = 0;
    for (const h of hunks) {
      reconstructed.push(...oldLines.slice(cursor, h.old.start));
      reconstructed.push(...newLines.slice(h.new.start, h.new.end));
      cursor = h.old.end;
    }
    reconstructed.push(...oldLines.slice(cursor));
    expect(reconstructed).toEqual(newLines);
  });
});

describe('inlineWordDiff · 跨行多区间词级高亮与 BUG 0149 防回归', () => {
  it('T1 (BUG 0149): 单行两处不连续修改绝不标亮中间未改动片段', () => {
    const oldLines = ['const bounds = [10, unchanged, 20];'];
    const newLines = ['const bounds = [15, unchanged, 25];'];
    const hunks = computeLineHunks(oldLines, newLines);
    expect(hunks).toHaveLength(1);

    const marks = computeHunkInlineMarks(oldLines, newLines, hunks[0]!);
    expect(marks).not.toBeNull();

    const oldHighlights = marks!.old[0]!.map((s) => oldLines[0]!.slice(s.start, s.end));
    const newHighlights = marks!.new[0]!.map((s) => newLines[0]!.slice(s.start, s.end));
    expect(oldHighlights).toEqual(['10', '20']);
    expect(newHighlights).toEqual(['15', '25']);
    expect(marksCoverLine(oldLines[0]!, marks!.old[0]!)).toBe(false);
  });

  it('T2: 单行拆多行且缩进增加时仅标亮真实改名参数，不因缩进导致词元错配', () => {
    const oldLines = ['call(alpha, beta, gamma);'];
    const newLines = ['call(', '  alpha,', '  betaRenamed,', '  gamma', ');'];
    const hunks = computeLineHunks(oldLines, newLines);
    expect(hunks).toHaveLength(1);

    const marks = computeHunkInlineMarks(oldLines, newLines, hunks[0]!);
    expect(marks).not.toBeNull();

    const oldChangedText = marks!.old[0]!
      .filter((s) => !s.whitespaceOnly)
      .map((s) => oldLines[0]!.slice(s.start, s.end));
    const newChangedLine2 = marks!.new[2]!
      .filter((s) => !s.whitespaceOnly)
      .map((s) => newLines[2]!.slice(s.start, s.end));

    expect(oldChangedText).toContain('beta');
    expect(oldChangedText).not.toContain('alpha');
    expect(oldChangedText).not.toContain('gamma');
    expect(newChangedLine2).toEqual(['betaRenamed']);
  });

  it('支持中文标识符与标点切分，纯空白缩进变化标记为 whitespaceOnly', () => {
    const oldLines = ['  const 名称 = "旧值";'];
    const newLines = ['    const 名称 = "新值";'];
    const [hunk] = computeLineHunks(oldLines, newLines);
    const marks = computeHunkInlineMarks(oldLines, newLines, hunk!);
    expect(marks).not.toBeNull();

    const wsSpans = marks!.new[0]!.filter((s) => s.whitespaceOnly);
    const textSpans = marks!.new[0]!
      .filter((s) => !s.whitespaceOnly)
      .map((s) => newLines[0]!.slice(s.start, s.end));

    expect(wsSpans.length).toBeGreaterThanOrEqual(1);
    expect(textSpans).toEqual(['新值']);
  });

  it('T6: 超过 200 行或单行超过 4,000 字符的压缩文件立即熔断返回 null', () => {
    const bigOld = Array.from({ length: INLINE_DIFF_MAX_LINES + 1 }, (_, i) => `old_${i}`);
    const bigNew = Array.from({ length: INLINE_DIFF_MAX_LINES + 1 }, (_, i) => `new_${i}`);
    expect(
      computeHunkInlineMarks(bigOld, bigNew, {
        index: 0,
        kind: 'modified',
        old: { start: 0, end: bigOld.length },
        new: { start: 0, end: bigNew.length },
      }),
    ).toBeNull();

    const minifiedOld = ['a'.repeat(INLINE_DIFF_MAX_LINE_CHARS + 50)];
    const minifiedNew = ['b'.repeat(INLINE_DIFF_MAX_LINE_CHARS + 50)];
    expect(
      computeHunkInlineMarks(minifiedOld, minifiedNew, {
        index: 0,
        kind: 'modified',
        old: { start: 0, end: 1 },
        new: { start: 0, end: 1 },
      }),
    ).toBeNull();
  });
});

describe('patchProjector · 仅 Unified Patch 虚拟双文档投影', () => {
  it('将多 Hunk 补丁投影为带真实原文件行号与不可展开省略条的模型', () => {
    const patch = [
      'diff --git a/demo.ts b/demo.ts',
      '--- a/demo.ts',
      '+++ b/demo.ts',
      '@@ -10,3 +10,3 @@',
      ' const a = 1;',
      '-const b = 10;',
      '+const b = 20;',
      ' const c = 3;',
      '@@ -50,2 +50,3 @@',
      ' function end() {',
      '+  return true;',
      ' }',
    ].join('\n');

    const model = projectUnifiedPatchToModel(patch, 'ribbon');
    expect(model.isPatchProjected).toBe(true);
    expect(model.hunks).toHaveLength(2);
    expect(model.foldPairs.length).toBeGreaterThanOrEqual(2);
    expect(model.inline[0]?.old[0]?.map((s) => model.oldLines[1]!.slice(s.start, s.end))).toEqual([
      '10',
    ]);
    expect(model.inline[0]?.new[0]?.map((s) => model.newLines[1]!.slice(s.start, s.end))).toEqual([
      '20',
    ]);
  });
});
