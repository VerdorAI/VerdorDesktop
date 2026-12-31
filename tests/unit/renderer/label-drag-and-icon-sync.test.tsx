import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return typeof selector === 'function' ? selector(state) : state;
    };
    Object.assign(useLiveStore, store);
    return useLiveStore;
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import {
  extractSymbolLookupPath,
  renderFileTypeSymbolSvgHtml,
  renderFolderTypeSymbolSvgHtml,
} from '@/components/icons';
import {
  DRAG_LIFT_SCALE,
  DRAG_OVER_TARGET_SCALE,
  LABEL_DRAG_THRESHOLD_PX,
  LabelDragOverlay,
  MAX_WIND_SKEW_X_DEG,
  MAX_WIND_SWAY_ROTATE_DEG,
  computeSwayTransformOrigin,
  computeWindSwayState,
  hasExceededDragThreshold,
  isPointInsideRect,
  resetLabelDragManagerForTests,
} from '@/components/label-drag';
import { ComposerAttachments, createInlineChipElement, resolveInlineChipPresentation } from '@/features/composer';
import { InlineRefChipLink } from '@/components/markdown/streamdownConfig';
import { InlineLabel } from '@/features/link-preview/InlineLabel';
import { MotionFeatureBoundary } from '@/lib/motion';
import { useUiStore } from '@/stores/ui.store';

interface SimpleFakeNode {
  nodeType: number;
  className: string;
  contentEditable: string;
  dataset: Record<string, string>;
  attributes: Map<string, string>;
  innerHTML: string;
  textContent: string;
  childNodes: SimpleFakeNode[];
  setAttribute: (name: string, value: string) => void;
  appendChild: (child: SimpleFakeNode) => SimpleFakeNode;
}

function createSimpleFakeDocument(): Document {
  const makeEl = (): SimpleFakeNode => ({
    nodeType: 1,
    className: '',
    contentEditable: 'inherit',
    dataset: {},
    attributes: new Map(),
    innerHTML: '',
    textContent: '',
    childNodes: [],
    setAttribute(name, value) {
      this.attributes.set(name.toLowerCase(), value);
    },
    appendChild(child) {
      this.childNodes.push(child);
      return child;
    },
  });
  return {
    createElement: () => makeEl(),
  } as unknown as Document;
}

afterEach(() => {
  resetLabelDragManagerForTests();
  useUiStore.getState().reset();
});

describe('物理随风摇曳 Label 拖拽模块与文件引用图标一致性', () => {
  describe('物理随风摇曳引擎（physics.ts）', () => {
    it('拖拽阈值与视口投放区命中检测精确生效', () => {
      expect(hasExceededDragThreshold({ x: 100, y: 100 }, { x: 103, y: 102 })).toBe(false);
      expect(
        hasExceededDragThreshold(
          { x: 100, y: 100 },
          { x: 100 + LABEL_DRAG_THRESHOLD_PX, y: 100 },
        ),
      ).toBe(true);

      const rect = { left: 200, top: 400, width: 500, height: 120 };
      expect(isPointInsideRect({ x: 250, y: 460 }, rect)).toBe(true);
      expect(isPointInsideRect({ x: 196, y: 450 }, rect, 6)).toBe(true);
      expect(isPointInsideRect({ x: 100, y: 100 }, rect)).toBe(false);
    });

    it('悬挂支点根据抓取位置钳制在 [18%, 82%] × 22%', () => {
      const leftGrab = computeSwayTransformOrigin({ x: 0, y: 10 }, { width: 120, height: 22 });
      expect(leftGrab.originXPercent).toBe(18);
      expect(leftGrab.originYPercent).toBe(22);
      expect(leftGrab.transformOrigin).toBe('18% 22%');

      const centerGrab = computeSwayTransformOrigin({ x: 60, y: 10 }, { width: 120, height: 22 });
      expect(centerGrab.originXPercent).toBe(50);

      const rightGrab = computeSwayTransformOrigin({ x: 120, y: 10 }, { width: 120, height: 22 });
      expect(rightGrab.originXPercent).toBe(82);
    });

    it('full 档下支持空气阻力摆角、微风随风摇曳与投放区收敛', () => {
      const rightSwing = computeWindSwayState({
        velocityX: 900,
        velocityY: 0,
        grabRatioX: 0.5,
        elapsedSec: 0,
        isOverDropZone: false,
        effectiveMode: 'full',
      });
      expect(rightSwing.rotateDeg).toBeGreaterThan(10);
      expect(rightSwing.rotateDeg).toBeLessThanOrEqual(MAX_WIND_SWAY_ROTATE_DEG);
      expect(Math.abs(rightSwing.skewXDeg)).toBeLessThanOrEqual(MAX_WIND_SKEW_X_DEG);
      expect(rightSwing.scale).toBe(DRAG_LIFT_SCALE);

      const extremeLeft = computeWindSwayState({
        velocityX: -5000,
        velocityY: 2000,
        grabRatioX: 0.1,
        elapsedSec: 0.5,
        isOverDropZone: false,
        effectiveMode: 'full',
      });
      expect(extremeLeft.rotateDeg).toBeGreaterThanOrEqual(-MAX_WIND_SWAY_ROTATE_DEG);
      expect(extremeLeft.rotateDeg).toBeLessThan(0);

      // 静止悬空时仍有自然微风摇曳，进入对话投放区时幅度收敛且缩放降至 1.02
      const airBreeze = computeWindSwayState({
        velocityX: 0,
        velocityY: 0,
        grabRatioX: 0.5,
        elapsedSec: 0.5,
        isOverDropZone: false,
        effectiveMode: 'full',
      });
      const overTarget = computeWindSwayState({
        velocityX: 0,
        velocityY: 0,
        grabRatioX: 0.5,
        elapsedSec: 0.5,
        isOverDropZone: true,
        effectiveMode: 'full',
      });
      expect(Math.abs(airBreeze.rotateDeg)).toBeGreaterThan(0.5);
      expect(Math.abs(overTarget.rotateDeg)).toBeLessThan(Math.abs(airBreeze.rotateDeg));
      expect(overTarget.scale).toBe(DRAG_OVER_TARGET_SCALE);
    });

    it('reduced 与 off 动效档强制归零摇曳倾角与剪切角', () => {
      for (const mode of ['reduced', 'off'] as const) {
        const res = computeWindSwayState({
          velocityX: 1200,
          velocityY: 600,
          grabRatioX: 0.8,
          elapsedSec: 1.2,
          isOverDropZone: false,
          effectiveMode: mode,
        });
        expect(res.rotateDeg).toBe(0);
        expect(res.skewXDeg).toBe(0);
        expect(res.scale).toBe(1);
      }
    });
  });

  describe('文件/目录引用 Label 图标全端一致性', () => {
    it('extractSymbolLookupPath 准确剥离协议前缀与 #L / :L 行号后缀', () => {
      expect(extractSymbolLookupPath('file:///Users/dev/VerdorDaemon/INITDEEP.md#L10-L20')).toBe(
        '/Users/dev/VerdorDaemon/INITDEEP.md',
      );
      expect(extractSymbolLookupPath('file:src/App.tsx:L12-L30')).toBe('src/App.tsx');
      expect(extractSymbolLookupPath('diff:cmd/main.go:42:3')).toBe('cmd/main.go');
      expect(extractSymbolLookupPath('folder:src/components/')).toBe('src/components/');
    });

    it('输入舱原子芯片 createInlineChipElement 与消息正文 InlineLabel 使用完全一致的文件类型图标', () => {
      const doc = createSimpleFakeDocument();
      const cases = [
        { key: 'file:INITDEEP.md', expectedIcon: 'markdown' },
        { key: 'file:src/App.tsx:L10-L24', expectedIcon: 'react-ts' },
        { key: 'file:cmd/verdor/main.go', expectedIcon: 'go' },
        { key: 'file:Dockerfile', expectedIcon: 'docker' },
        { key: 'folder:src/components', expectedIcon: 'folder-components' },
      ];

      for (const item of cases) {
        const presentation = resolveInlineChipPresentation(item.key);
        const chipEl = createInlineChipElement(doc, presentation) as unknown as SimpleFakeNode;
        const leadingHtml = chipEl.childNodes[0]?.innerHTML ?? '';
        expect(leadingHtml).toContain(`data-icon-key="${item.expectedIcon}"`);

        const inlineLabelHtml = renderToStaticMarkup(
          <InlineLabel
            presentation={presentation}
            draggablePayload={{ targetKey: item.key, displayName: presentation.displayName }}
          />,
        );
        expect(inlineLabelHtml).toContain(`data-icon-key="${item.expectedIcon}"`);
        expect(inlineLabelHtml).toContain('data-draggable-label="true"');
        expect(inlineLabelHtml).toContain('draggable="false"');
      }
    });

    it('renderFileTypeSymbolSvgHtml / renderFolderTypeSymbolSvgHtml 与 QuoteTray 代码摘录图标对齐', () => {
      const mdSvg = renderFileTypeSymbolSvgHtml('INITDEEP.md', 13);
      expect(mdSvg.symbolKey).toBe('markdown');
      expect(mdSvg.html).toContain('<svg');
      expect(mdSvg.html).toContain('data-icon-key="markdown"');

      const srcDirSvg = renderFolderTypeSymbolSvgHtml('src', false, 13);
      expect(srcDirSvg.symbolKey).toBe('folder-src');
      expect(srcDirSvg.html).toContain('data-slot="folder-type-icon"');

      const quoteHtml = renderToStaticMarkup(
        <ComposerAttachments
          quotes={[
            {
              id: 'q1',
              kind: 'code',
              filePath: 'VerdorDaemon/INITDEEP.md',
              startLine: 1,
              endLine: 5,
              snippet: '# VerdorDaemon',
              label: 'INITDEEP.md:L1–L5',
            },
          ]}
        />,
      );
      expect(quoteHtml).toContain('data-slot="composer-attachment-stack"');
      expect(quoteHtml).toContain('data-slot="file-type-icon"');
      expect(quoteHtml).toContain('data-icon-key="markdown"');
      expect(quoteHtml).toContain('>L1–L5<');
    });

    it('输入舱原子芯片与对话 InlineLabel 全名展示零 180px 略缩截断，且尺寸与字体分域 1:1 对齐', () => {
      const doc = createSimpleFakeDocument();
      const longFile = '0083-mobile-dual-palette-theme-system-and-switching-design.md';
      const fileChip = createInlineChipElement(
        doc,
        resolveInlineChipPresentation(`file:docs/${longFile}`, longFile),
      ) as unknown as SimpleFakeNode;
      const textGroup = fileChip.childNodes[1];
      const nameNode = textGroup?.childNodes[0];

      // 严禁固定像素截断类（如 max-w-[180px]），保持与正文 InlineLabel 相同的全名展示行为
      expect(nameNode?.className).toBe('composer-chip-name');
      expect(nameNode?.className).not.toContain('max-w-');
      expect(nameNode?.textContent).toBe(longFile);

      // 对话内芯片渲染采用标准正文尺码（非 compact），与输入舱及正文 SmartThreadLink 视觉 1:1 对齐
      const inlineFileHtml = renderToStaticMarkup(
        <InlineRefChipLink targetKey={`file:docs/${longFile}`} displayName={longFile} />,
      );
      expect(inlineFileHtml).toContain('verdor-inline-label--file');
      expect(inlineFileHtml).not.toContain('verdor-inline-label--compact');
      expect(inlineFileHtml).toContain(longFile);

      const inlineSkillHtml = renderToStaticMarkup(
        <InlineRefChipLink targetKey="skill:editorial-report" displayName="editorial-report" />,
      );
      expect(inlineSkillHtml).toContain('verdor-inline-label--skill');
      expect(inlineSkillHtml).not.toContain('verdor-inline-label--compact');

      // CSS 契约对账：.verdor-label 与 .verdor-inline-label 基础尺寸对齐，且 .composer-chip 不覆写 font-family
      const composerCss = readFileSync(
        resolve(__dirname, '../../../src/renderer/features/composer/composer-editor.css'),
        'utf8',
      );
      expect(composerCss).toMatch(/\.verdor-label\s*\{[\s\S]*?gap:\s*5px;[\s\S]*?padding:\s*2px 7px 2px 6px;[\s\S]*?font-size:\s*12\.5px;/);
      expect(composerCss).not.toMatch(/\.composer-chip\s*\{[^}]*font-family:/s);
    });

    it('LabelDragOverlay 无活跃拖拽时零挂载输出', () => {
      const html = renderToStaticMarkup(
        <MotionFeatureBoundary>
          <LabelDragOverlay />
        </MotionFeatureBoundary>,
      );
      expect(html).toBe('');
    });
  });
});
