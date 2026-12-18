import { describe, expect, it } from 'vitest';
import {
  buildGenieFrame,
  computeGenieFunnelSlice,
  GENIE_CROSSFADE_START,
  GENIE_MASK_FADE,
} from '@/components/ui/magic-send-genie-geometry';

const neck = { right: 510, width: 20, y: 500 };

function bubble(width: number, height: number, top: number, right = 510) {
  return { left: right - width, right, top, bottom: top + height, width, height };
}

describe('BUG 0155 · Genie 空间漏斗', () => {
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
});
