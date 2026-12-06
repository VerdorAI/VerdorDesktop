import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { QuitGuardState } from '@shared/contracts/desktop-api';
import { QuitGuardHud } from '@/components/common/QuitGuardHud';
import { MotionFeatureBoundary } from '@/lib/motion';

function renderHud(state: QuitGuardState | null): string {
  return renderToStaticMarkup(
    <MotionFeatureBoundary reducedMotion="never">
      <QuitGuardHud stateOverride={state} />
    </MotionFeatureBoundary>,
  );
}

describe('Renderer · QuitGuardHud 纸墨轩顶部居中灵动胶囊', () => {
  it('idle 或 null 状态时不渲染胶囊本体，仅保留无指针穿透定位视口', () => {
    const htmlNull = renderHud(null);
    expect(htmlNull).toContain('data-slot="quit-guard-viewport"');
    expect(htmlNull).not.toContain('data-slot="quit-guard-hud"');

    const htmlIdle = renderHud({
      phase: 'idle',
      sequence: 1,
      holdDurationMs: 900,
      doubleTapWindowMs: 1800,
      startedAt: Date.now(),
      expiresAt: Date.now(),
      holdProgress: 0,
      platform: 'darwin',
      confirmReason: null,
    });
    expect(htmlIdle).not.toContain('data-slot="quit-guard-hud"');
  });

  it('holding 状态展示统一朱砂红蓄力提示、⌘ Q 键帽、环形进度与底层柔光', () => {
    const now = Date.now();
    const html = renderHud({
      phase: 'holding',
      sequence: 2,
      holdDurationMs: 900,
      doubleTapWindowMs: 1800,
      startedAt: now - 300,
      expiresAt: now + 600,
      holdProgress: 0,
      platform: 'darwin',
      confirmReason: null,
    });

    expect(html).toContain('data-slot="quit-guard-hud"');
    expect(html).toContain('data-phase="holding"');
    expect(html).toContain('再次按下或长按退出幽篁');
    expect(html).toContain('长按蓄满或再按一次确认 · Esc 取消');
    expect(html).toContain('>⌘</kbd>');
    expect(html).toContain('>Q</kbd>');
    expect(html).toContain('data-slot="quit-guard-ring"');
    expect(html).toContain('stroke-destructive');
    expect(html).toContain('data-slot="quit-guard-charge-fill"');
    expect(html).toContain('data-slot="quit-guard-progress-bar"');
    expect(html).toContain('z-[calc(var(--z-toast)+1)]');
  });

  it('armed 状态保持同一红色动画体系与稳定文案（不切绿色）并支持跨平台 Ctrl Q 键帽', () => {
    const now = Date.now();
    const html = renderHud({
      phase: 'armed',
      sequence: 3,
      holdDurationMs: 900,
      doubleTapWindowMs: 1800,
      startedAt: now,
      expiresAt: now + 1800,
      holdProgress: 0.2,
      platform: 'win32',
      confirmReason: null,
    });

    expect(html).toContain('data-phase="armed"');
    expect(html).toContain('再次按下或长按退出幽篁');
    expect(html).toContain('长按蓄满或再按一次确认 · Esc 取消');
    expect(html).toContain('stroke-destructive');
    expect(html).toContain('bg-destructive');
    expect(html).not.toContain('stroke-primary');
    expect(html).not.toContain('bg-primary');
    expect(html).toContain('>Ctrl</kbd>');
    expect(html).toContain('>Q</kbd>');
  });

  it('quitting 状态展示确认退出文案、来源标记与满格进度条', () => {
    const now = Date.now();
    const html = renderHud({
      phase: 'quitting',
      sequence: 4,
      holdDurationMs: 900,
      doubleTapWindowMs: 1800,
      startedAt: now,
      expiresAt: now + 160,
      holdProgress: 1,
      platform: 'darwin',
      confirmReason: 'hold',
    });

    expect(html).toContain('data-phase="quitting"');
    expect(html).toContain('data-confirm-reason="hold"');
    expect(html).toContain('正在退出幽篁…');
    expect(html).toContain('即将安全关闭');
    expect(html).toContain('scaleX(1)');
  });
});
