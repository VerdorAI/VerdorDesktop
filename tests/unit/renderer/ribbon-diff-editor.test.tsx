/**
 * `[Test]` JetBrains 风格双栏连接带差异视图纯 Node 契约与 CM6 状态机单测（`design/0103` · `spec/0003`）。
 *
 * @remarks
 * 严格遵循 VerdorDesktop 纯 Node Vitest 基线（零 jsdom）：
 * - 通过真实 `EditorState` 验证差异整行/词级 Decoration、折叠 `Decoration.replace`、0 行锚线、
 *   `aligned` 留空占位、审阅批注 Portal 槽位与跳行高光；
 * - 验证 `extractTextBlockBounds` 精准剔除 120px 行下审阅卡片高度；
 * - 通过 `renderToStaticMarkup` 验证 `RibbonCanvas`（视口裁剪与贝塞尔路径）、`OverviewRuler`、
 *   `RibbonDiffEditor` 三模式壳层与 `FileConflictDiffDialog` 契约。
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { BlockType, EditorView, type BlockInfo, type DecorationSet } from '@codemirror/view';
import {
  OverviewRuler,
  RibbonCanvas,
  RibbonDiffEditor,
  buildBezierCurveEdge,
  buildBezierRibbonPath,
} from '@/components/code-editor/diff';
import {
  createDiffDecorationsExtension,
  extractTextBlockBounds,
  setDiffDecorationsEffect,
} from '@/components/code-editor/diff/cm6/diffDecorations';
import {
  createDiffReviewExtension,
  setDiffAnnotatedRangesEffect,
  setDiffAnnotationsEffect,
  setDiffRevealLineEffect,
  setDiffSelectedLinesEffect,
  type DiffReviewExtensionCallbacks,
} from '@/components/code-editor/diff/cm6/reviewAnnotations';
import { buildDiffComputedModel } from '@/components/code-editor/diff/engine/knotMap';
import { getCachedLanguageBundle, loadLanguageBundle } from '@/components/code-editor/languages/loadLanguage';
import { resolveLanguageProfile } from '@/components/code-editor/languages/registry';
import { buildUnifiedTextDiff } from '@/features/right-side/files/FileConflictDiffDialog';

function collectDecorationClasses(state: EditorState): Array<{ from: number; to: number; cls: string }> {
  const facets = state.facet(EditorView.decorations);
  const items: Array<{ from: number; to: number; cls: string }> = [];
  for (const source of facets) {
    if (typeof source === 'function') continue;
    const set = source as DecorationSet;
    const iter = set.iter();
    while (iter.value) {
      const spec = iter.value.spec as { class?: string; widget?: { constructor?: { name?: string } } };
      items.push({
        from: iter.from,
        to: iter.to,
        cls: spec.class ?? spec.widget?.constructor?.name ?? 'deco',
      });
      iter.next();
    }
  }
  return items;
}

describe('RibbonDiffEditor CM6 decorations, geometry & SSR contract (Wave 2)', () => {
  it('builds line/word marks, fold replace blocks, zero-line markers and aligned spacers in real EditorState', () => {
    const commonHead = Array.from({ length: 14 }, (_, i) => `const keep${i} = ${i};`);
    const oldLines = [...commonHead, 'const bounds = [10, unchanged, 20];', 'const end = true;'];
    const newLines = [
      ...commonHead,
      'const bounds = [15, unchanged, 25];',
      'const extraA = 1;',
      'const extraB = 2;',
      'const end = true;',
    ];

    const oldText = oldLines.join('\n');
    const newText = newLines.join('\n');

    const ribbonModel = buildDiffComputedModel(oldText, newText, {
      layoutMode: 'ribbon',
      collapseUnchanged: true,
    });

    const leftState = EditorState.create({
      doc: oldText,
      extensions: [createDiffDecorationsExtension()],
    }).update({
      effects: setDiffDecorationsEffect.of({
        side: 0,
        model: ribbonModel,
        layoutMode: 'ribbon',
      }),
    }).state;

    const leftDecos = collectDecorationClasses(leftState);
    expect(leftDecos.some((d) => d.cls === 'FoldBarWidget')).toBe(true);
    expect(leftDecos.some((d) => d.cls === 'verdor-diff-line-mod')).toBe(true);
    expect(leftDecos.some((d) => d.cls.includes('verdor-diff-edge-'))).toBe(false);
    expect(leftDecos.some((d) => d.cls === 'verdor-diff-word-mod')).toBe(true);

    // 多行修改块右侧统一使用无描边纯底色类，不附加任何上下轮廓边线
    const rightState = EditorState.create({
      doc: newText,
      extensions: [createDiffDecorationsExtension()],
    }).update({
      effects: setDiffDecorationsEffect.of({
        side: 1,
        model: ribbonModel,
        layoutMode: 'ribbon',
      }),
    }).state;
    const rightModLines = collectDecorationClasses(rightState)
      .filter((d) => d.cls.startsWith('verdor-diff-line-mod'))
      .map((d) => d.cls);
    expect(rightModLines).toEqual([
      'verdor-diff-line-mod',
      'verdor-diff-line-mod',
      'verdor-diff-line-mod',
    ]);

    // aligned 模式下左栏少 2 行，应插入 AlignedSpacerWidget
    const alignedModel = buildDiffComputedModel(oldText, newText, {
      layoutMode: 'aligned',
      collapseUnchanged: false,
    });
    const alignedLeft = EditorState.create({
      doc: oldText,
      extensions: [createDiffDecorationsExtension()],
    }).update({
      effects: setDiffDecorationsEffect.of({
        side: 0,
        model: alignedModel,
        layoutMode: 'aligned',
        lineHeightPx: 22,
      }),
    }).state;

    expect(collectDecorationClasses(alignedLeft).some((d) => d.cls === 'AlignedSpacerWidget')).toBe(
      true,
    );

    // 纯新增块在左栏应插入 ZeroLineMarkerWidget 锚线
    const pureAddModel = buildDiffComputedModel('a\nb', 'a\nadded1\nadded2\nb', {
      layoutMode: 'ribbon',
      collapseUnchanged: false,
    });
    const pureAddLeft = EditorState.create({
      doc: 'a\nb',
      extensions: [createDiffDecorationsExtension()],
    }).update({
      effects: setDiffDecorationsEffect.of({
        side: 0,
        model: pureAddModel,
        layoutMode: 'ribbon',
      }),
    }).state;
    expect(collectDecorationClasses(pureAddLeft).some((d) => d.cls === 'ZeroLineMarkerWidget')).toBe(
      true,
    );

    // 展开不对称变更后的未改动折叠区：左右双侧必须按各自 leftRow / rightRow 在同一对应源行同时挂出 RefoldBarWidget
    const tailGap = Array.from({ length: 16 }, (_, i) => `const tail${i} = ${i};`);
    const asymOld = ['const head = 0;', ...tailGap, 'const endOld = 1;'].join('\n');
    const asymNew = ['const head = 0;', 'const insA = 1;', 'const insB = 2;', ...tailGap, 'const endNew = 2;'].join('\n');
    const expandedModel = buildDiffComputedModel(asymOld, asymNew, {
      layoutMode: 'ribbon',
      collapseUnchanged: true,
      expandedGaps: new Set([1]),
    });
    expect(expandedModel.openFolds).toHaveLength(1);
    expect(expandedModel.openFolds[0]!.rightRow - expandedModel.openFolds[0]!.leftRow).toBe(2);
    const onCollapse = () => {};
    const expLeft = EditorState.create({
      doc: asymOld,
      extensions: [createDiffDecorationsExtension()],
    }).update({
      effects: setDiffDecorationsEffect.of({
        side: 0,
        model: expandedModel,
        layoutMode: 'ribbon',
        onCollapseFold: onCollapse,
      }),
    }).state;
    const expRight = EditorState.create({
      doc: asymNew,
      extensions: [createDiffDecorationsExtension()],
    }).update({
      effects: setDiffDecorationsEffect.of({
        side: 1,
        model: expandedModel,
        layoutMode: 'ribbon',
        onCollapseFold: onCollapse,
      }),
    }).state;
    const leftRefold = collectDecorationClasses(expLeft).find((d) => d.cls === 'RefoldBarWidget');
    const rightRefold = collectDecorationClasses(expRight).find((d) => d.cls === 'RefoldBarWidget');
    expect(leftRefold).toBeDefined();
    expect(rightRefold).toBeDefined();
    // 两侧 RefoldBarWidget 挂在完全相同的未改动内容行（tail4）之前
    expect(expLeft.doc.lineAt(leftRefold!.from).text).toBe('const tail4 = 4;');
    expect(expRight.doc.lineAt(rightRefold!.from).text).toBe('const tail4 = 4;');
  });

  it('extractTextBlockBounds ignores 120px review comment WidgetAfter sub-blocks (T4)', () => {
    const mergedBlock = {
      from: 0,
      length: 20,
      top: 100,
      height: 152,
      type: [
        { from: 0, length: 0, top: 100, height: 10, type: BlockType.WidgetBefore },
        { from: 0, length: 20, top: 110, height: 22, type: BlockType.Text },
        { from: 20, length: 0, top: 132, height: 120, type: BlockType.WidgetAfter },
      ],
    } as unknown as BlockInfo;

    const bounds = extractTextBlockBounds(mergedBlock);
    expect(bounds.top).toBe(110);
    expect(bounds.bottom).toBe(132);
  });

  it('tracks selected lines, reveal highlights and annotation portal slots with virtual line numbers', () => {
    const callbacksRef = {
      current: {
        side: 'additions',
        getVirtualLineNumbers: () => [10, 11, 12],
      } as DiffReviewExtensionCallbacks,
    };

    const state = EditorState.create({
      doc: 'first\nsecond\nthird',
      extensions: [createDiffReviewExtension(callbacksRef)],
    }).update({
      effects: [
        setDiffSelectedLinesEffect.of({ start: 10, end: 11 }),
        setDiffAnnotatedRangesEffect.of([
          { start: 10, end: 12 },
          { start: 11, end: 12 },
        ]),
        setDiffRevealLineEffect.of(12),
        setDiffAnnotationsEffect.of([
          {
            key: 'additions:11:0',
            lineNumber: 11,
            annotation: { lineNumber: 11, side: 'additions', metadata: { id: 'c1' } },
          },
        ]),
      ],
    }).state;

    const decos = collectDecorationClasses(state);
    expect(decos.filter((d) => d.cls === 'verdor-diff-line-selected')).toHaveLength(2);
    expect(decos.filter((d) => d.cls === 'verdor-diff-line-annotated')).toHaveLength(3);
    expect(decos.some((d) => d.cls === 'verdor-diff-line-reveal')).toBe(true);
    expect(decos.some((d) => d.cls === 'AnnotationPortalSlotWidget')).toBe(true);
  });

  it('renders RibbonCanvas with viewport clipping, cubic Bezier paths & hunk buttons without hex literals', () => {
    const pathD = buildBezierRibbonPath(44, 10, 50, 20, 80);
    expect(pathD).toBe('M 0 10 C 22 10, 22 20, 44 20 L 44 80 C 22 80, 22 50, 0 50 Z');
    expect(buildBezierCurveEdge(44, 10, 20)).toBe('M 0 10 C 22 10, 22 20, 44 20');

    const html = renderToStaticMarkup(
      <RibbonCanvas
        width={44}
        height={300}
        hunks={[
          {
            key: 'visible-0',
            index: 0,
            variant: 'modified',
            leftTop: 20,
            leftBottom: 60,
            leftMidY: 30,
            rightTop: 30,
            rightBottom: 90,
            rightMidY: 40,
            canApplyRight: true,
            applyRightTitle: '还原此段变更',
          },
          {
            key: 'offscreen-1',
            index: 1,
            variant: 'added',
            leftTop: 800,
            leftBottom: 820,
            leftMidY: 810,
            rightTop: 800,
            rightBottom: 840,
            rightMidY: 810,
            canApplyRight: true,
          },
        ]}
        folds={[{ key: 'fold-0', leftTop: 120, leftBottom: 144, rightTop: 130, rightBottom: 154 }]}
        onApplyRight={() => {}}
      />,
    );

    expect(html).toContain('data-slot="ribbon-canvas"');
    expect(html).toContain('data-hunk-index="0"');
    expect(html).not.toContain('data-hunk-index="1"'); // 视口外 Hunk 已裁剪
    expect(html).toContain('data-slot="ribbon-apply-right-btn"');
    expect(html).toContain('data-ribbon-role="fill"');
    expect(html).not.toContain('data-ribbon-role="top"');
    expect(html).not.toContain('data-ribbon-role="bottom"');
    expect(html).toContain('var(--diff-mod-bg)');
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });

  it('renders RibbonDiffEditor (ribbon/aligned/unified/embedded) & OverviewRuler cleanly in SSR', () => {
    const model = buildDiffComputedModel('a\nb\nc', 'a\nb2\nc\nd', {
      layoutMode: 'ribbon',
      collapseUnchanged: false,
    });
    const rulerHtml = renderToStaticMarkup(
      <OverviewRuler model={model} scrollPos={0} visibleRows={10} onSeek={() => {}} />,
    );
    expect(rulerHtml).toContain('data-slot="diff-overview-ruler"');
    expect(rulerHtml).toContain('var(--diff-mod-fg)');
    expect(rulerHtml).toContain('var(--diff-add-fg)');

    const ribbonHtml = renderToStaticMarkup(
      <RibbonDiffEditor
        filePath="src/index.ts"
        oldContent="const a = 1;"
        newContent="const a = 2;"
        sideTitles={['HEAD', '工作区']}
        layoutMode="ribbon"
        mirrorGutter
      />,
    );
    expect(ribbonHtml).toContain('data-slot="ribbon-diff-editor"');
    expect(ribbonHtml).toContain('data-layout-mode="ribbon"');
    expect(ribbonHtml).toContain('data-slot="ribbon-left-scrollbar"');
    expect(ribbonHtml).toContain('verdor-ribbon-diff-pane--mirror');
    expect(ribbonHtml).toContain('data-slot="ribbon-canvas"');
    expect(ribbonHtml).toContain('data-slot="diff-overview-ruler"');

    // 嵌入模式保留连接带，仅由外层滚动
    const embeddedHtml = renderToStaticMarkup(
      <RibbonDiffEditor
        filePath="src/index.ts"
        oldContent="const a = 1;"
        newContent="const a = 2;"
        layoutMode="ribbon"
        embeddedInFlow
      />,
    );
    expect(embeddedHtml).toContain('data-layout-mode="ribbon"');
    expect(embeddedHtml).toContain('verdor-ribbon-diff--embedded');
    expect(embeddedHtml).not.toContain('data-slot="ribbon-left-scrollbar"');
    expect(embeddedHtml).not.toContain('data-slot="diff-overview-ruler"');

    // unified 模式不渲染中央连接带
    const unifiedHtml = renderToStaticMarkup(
      <RibbonDiffEditor
        filePath="src/index.ts"
        oldContent="const a = 1;"
        newContent="const a = 2;"
        layoutMode="unified"
      />,
    );
    expect(unifiedHtml).toContain('data-layout-mode="unified"');
    expect(unifiedHtml).not.toContain('data-slot="ribbon-canvas"');

    // 向后兼容导出 buildUnifiedTextDiff 仍正常工作
    const patch = buildUnifiedTextDiff('notes/a.md', 'old\n', 'new\n');
    expect(patch).toContain('-old');
    expect(patch).toContain('+new');
  });

  it('applies initial diff decorations on frame 0, caches language sync & disables CM6 gutter transitions', async () => {
    const model = buildDiffComputedModel('const a = 1;\nconst b = 2;', 'const a = 1;\nconst b = 3;', {
      layoutMode: 'ribbon',
      collapseUnchanged: false,
    });
    const frame0 = EditorState.create({
      doc: 'const a = 1;\nconst b = 3;',
      extensions: [createDiffDecorationsExtension({ side: 1, model, layoutMode: 'ribbon' })],
    });
    expect(collectDecorationClasses(frame0).some((d) => d.cls === 'verdor-diff-line-mod')).toBe(true);

    const profile = resolveLanguageProfile('src/demo.ts', 'export const x = 1;');
    await loadLanguageBundle(profile);
    expect(getCachedLanguageBundle(profile)?.languageId).toBe(profile.id);

    const root = resolve(process.cwd(), 'src/renderer/components/code-editor');
    const diffCss = readFileSync(resolve(root, 'diff/diff.css'), 'utf8');
    const baseCss = readFileSync(resolve(root, 'renderers/base.css'), 'utf8');
    expect(diffCss).toMatch(/\.verdor-diff-lineNumbers\s+\.cm-gutterElement\s*\{[^}]*transition:\s*none;/);
    expect(baseCss).toMatch(/\.cm-lineNumbers\s+\.cm-gutterElement\s*\{[^}]*transition:\s*none;/);
  });
});
