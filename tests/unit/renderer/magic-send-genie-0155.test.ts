import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildGenieFrame,
  computeGenieFunnelSlice,
  computeGenieHandoffState,
  GENIE_CROSSFADE_START,
  GENIE_HANDOFF_END,
  GENIE_MASK_FADE,
  parseCssColorAlpha,
} from '@/components/ui/magic-send-genie-geometry';

const neck = { right: 510, width: 20, y: 500 };

function bubble(width: number, height: number, top: number, right = 510) {
  return { left: right - width, right, top, bottom: top + height, width, height };
}

describe('BUG 0155 · Genie 空间漏斗与无缝交接', () => {
  it('下段保持竖直窄颈，肩部平滑单调展开，右缘不漂移', () => {
    const target = bubble(420, 80, 60);
    const at = (u: number) => computeGenieFunnelSlice(neck, target, u);
    expect(at(0.3).left).toBe(490);
    expect(at(0.4).left).toBeGreaterThan(489);
    expect(at(0.85).left - target.left).toBeLessThan(15);
    expect(at(0.95).left).toBe(target.left);
    for (let i = 1; i <= 100; i++) {
      expect(at(i / 100).left).toBeLessThanOrEqual(at((i - 1) / 100).left);
      expect(at(i / 100).right).toBe(neck.right);
    }
  });

  it('先抽出细颈，再显示等比预览；文字与图片不延伸至尾端', () => {
    const target = bubble(420, 400, 60);
    const early = buildGenieFrame(neck, target, 12, 0.15);
    expect(early.bottomY).toBe(neck.y);
    expect(early.preview.opacity).toBe(0);
    const { preview, top, bottom, topY, bottomY } = buildGenieFrame(neck, target, 12, 0.45);
    expect(top.width).toBe(target.width);
    expect(bottom.width).toBeLessThan(40);
    expect(preview.opacity).toBeGreaterThan(0.9);
    expect(preview.x).toBeGreaterThanOrEqual(top.left);
    expect(topY + preview.scale * preview.reveal).toBeLessThan(bottomY);
  });

  it.each([bubble(420, 430, 60), bubble(380, 620, -100), bubble(8, 32, 500)])(
    '交叉溶解全程完整覆盖目标和最后一行：%o',
    (target) => {
      for (const t of [GENIE_CROSSFADE_START, 0.65, 0.85, 1]) {
        const frame = buildGenieFrame(neck, target, 12, t);
        expect(frame.topY).toBe(target.top);
        expect(frame.bottomY).toBe(target.bottom);
        for (const edge of [frame.top, frame.bottom]) {
          expect(edge.left).toBe(target.left);
          expect(edge.right).toBe(target.right);
        }
        expect(frame.preview).toMatchObject({ x: target.left, scale: 1, opacity: 1 });
        expect(frame.preview.reveal - GENIE_MASK_FADE).toBeGreaterThanOrEqual(target.height);
      }
    },
  );

  it('短消息、极窄间距、重叠和反向目标全程有序且有限', () => {
    for (const target of [
      bubble(8, 4, 494, 440),
      bubble(24, 16, 499.9, 540),
      bubble(460, 340, 500),
      bubble(400, 50, 510),
      bubble(12, 30, 160, 460),
    ]) {
      for (let i = 0; i <= 100; i++) {
        const frame = buildGenieFrame(neck, target, 12, i / 100);
        expect(frame.d).not.toMatch(/NaN|Infinity/);
        expect(frame.topY).toBeLessThanOrEqual(frame.bottomY);
        expect(frame.preview.scale).toBeGreaterThanOrEqual(0);
        expect(frame.preview.scale).toBeLessThanOrEqual(1);
        const slice = computeGenieFunnelSlice(neck, target, i / 100);
        expect(slice.right - slice.left).toBeGreaterThanOrEqual(8);
      }
    }
  });

  it('正确解析现代与经典 CSS 颜色字符串中的 alpha 通道', () => {
    expect(parseCssColorAlpha('rgb(35, 38, 44)')).toBe(1);
    expect(parseCssColorAlpha('rgba(35, 38, 44, 0.75)')).toBeCloseTo(0.75, 5);
    expect(parseCssColorAlpha('rgb(35 38 44 / 0.75)')).toBeCloseTo(0.75, 5);
    expect(parseCssColorAlpha('oklab(0.26 -0.002 -0.01 / 75%)')).toBeCloseTo(0.75, 5);
    expect(parseCssColorAlpha('color(srgb 0.14 0.15 0.17 / 0.6)')).toBeCloseTo(0.6, 5);
    expect(parseCssColorAlpha('transparent')).toBe(0);
    expect(parseCssColorAlpha('')).toBe(0);
    expect(parseCssColorAlpha('#23262c')).toBe(1);
    expect(parseCssColorAlpha('#23262c80')).toBeCloseTo(128 / 255, 5);
    expect(parseCssColorAlpha('#2328')).toBeCloseTo(0x88 / 255, 5);
  });

  it('不透明气泡交接全程满足零透明度暗坑（合成总不透明度恒为 1.0），且半透明气泡到达即原子交接', () => {
    // 1. 飞行收口段：背景从 0.94 单调升至 1，边框从 0 单调升至 1，目标保持隐藏
    let prevShape = 0;
    let prevBorder = -1;
    for (let i = 0; i < 62; i++) {
      const state = computeGenieHandoffState(i / 100, true);
      expect(state.shouldFinish).toBe(false);
      expect(state.targetOpacity).toBe(0);
      expect(state.svgOpacity).toBe(1);
      expect(state.shapeOpacity).toBeGreaterThanOrEqual(prevShape);
      expect(state.borderOpacity).toBeGreaterThanOrEqual(prevBorder);
      prevShape = state.shapeOpacity;
      prevBorder = state.borderOpacity;
    }
    expect(prevShape).toBeGreaterThan(0.99);
    expect(prevBorder).toBeGreaterThan(0.95);

    // 2. 不透明气泡交接段：进入 GENIE_CROSSFADE_START 当帧真实气泡即 100% 就位，顶层 SVG 单调平滑退场
    let prevSvgOpacity = 1;
    for (let t = GENIE_CROSSFADE_START; t < GENIE_HANDOFF_END - 0.001; t += 0.01) {
      const state = computeGenieHandoffState(t, true);
      expect(state.shouldFinish).toBe(false);
      expect(state.targetOpacity).toBe(1);
      expect(state.shapeOpacity).toBe(1);
      expect(state.borderOpacity).toBe(1);
      expect(state.svgOpacity).toBeLessThanOrEqual(prevSvgOpacity + 1e-12);
      // Porter-Duff source-over 合成不透明度必须恒等于 1.0，杜绝闪暗凹陷
      const compositeAlpha =
        state.svgOpacity * state.shapeOpacity +
        state.targetOpacity * (1 - state.svgOpacity * state.shapeOpacity);
      expect(compositeAlpha).toBeCloseTo(1, 6);
      prevSvgOpacity = state.svgOpacity;
    }
    expect(computeGenieHandoffState(GENIE_HANDOFF_END, true)).toMatchObject({
      shouldFinish: true,
      targetOpacity: 1,
      svgOpacity: 0,
    });

    // 3. 半透明气泡（如 Steer bg-secondary/75）：抵达即同帧原子交接，绝不两层半透明叠暗
    const translucentBefore = computeGenieHandoffState(GENIE_CROSSFADE_START - 0.01, false);
    expect(translucentBefore.shouldFinish).toBe(false);
    expect(translucentBefore.targetOpacity).toBe(0);

    const translucentAtLanding = computeGenieHandoffState(GENIE_CROSSFADE_START, false);
    expect(translucentAtLanding).toMatchObject({
      shouldFinish: true,
      targetOpacity: 1,
      svgOpacity: 0,
    });
  });

  it('渲染层守护：杜绝 6px 错位重影、中途接力闪黑 1 帧、Steer 正文漏克隆与交接升层抖动', () => {
    const genieSource = readFileSync(
      resolve(process.cwd(), 'src/renderer/components/ui/magic-send-genie.tsx'),
      'utf8',
    );
    const cssSource = readFileSync(
      resolve(process.cwd(), 'src/renderer/styles/globals.css'),
      'utf8',
    );

    // 禁止残留延迟淡入与纵向错位漂移常量
    expect(genieSource).not.toContain('TARGET_ENTER_START');
    expect(genieSource).not.toContain('TARGET_ENTER_OFFSET_PX');

    // attachTarget 必须继承当前飞行目标透明度而非粗暴归零
    expect(genieSource).toContain('newTargetEl.style.opacity = activeTargetOpacity;');
    expect(genieSource).not.toContain("newTargetEl.style.opacity = '0';");

    // 完整克隆气泡节点并剥离 data-slot/id，同时同步真实边框
    expect(genieSource).toContain('const clonedBubble = bubble.cloneNode(true) as HTMLElement;');
    expect(genieSource).toContain('sanitizeClonedPreviewTree(clonedBubble);');
    expect(genieSource).toContain('verdor-genie-border');

    // SVG 覆盖层预置 will-change: opacity 防止交接帧临时升层重光栅化
    expect(cssSource).toMatch(/\.verdor-genie-svg\s*\{[^}]*will-change:\s*opacity;/s);
  });
});
