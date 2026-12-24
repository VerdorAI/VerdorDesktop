/**
 * `[E2E Helper]` 跨渠道模型切换复用单一高权重 ComposerDockedRim（不与队列叠压）视觉与几何回归夹具。
 */

import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { domMax, LazyMotion } from 'motion/react';
import {
  ComposerDockedRim,
  ContinuationConfirmDock,
  DOCKED_RIM_PRIORITY,
  type ComposerDockedRimConfig,
  type ContinuationDockPhase,
} from '@/features/composer/index';
import { initRendererI18n, rendererI18n } from '@/i18n';
import '@/styles/globals.css';

const stage = document.createElement('div');
stage.style.cssText =
  'min-height:100vh;width:100%;display:flex;align-items:flex-end;justify-content:center;padding:48px 24px 36px;background:var(--background);color:var(--foreground);';
document.body.append(stage);

const root = createRoot(stage);

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

async function settleFrames(count = 5) {
  for (let i = 0; i < count; i += 1) {
    await nextFrame();
  }
}

function setTheme(theme: 'dark' | 'light') {
  document.documentElement.dataset.theme = theme;
  document.documentElement.classList.toggle('dark', theme === 'dark');
}

export interface ContinuationRimLayoutSnapshot {
  readonly label: string;
  readonly visibleRimCount: number;
  readonly continuationExists: boolean;
  readonly continuationWidth: number;
  readonly continuationHeight: number;
  readonly continuationHorizontalOverflowPx: number;
  readonly continuationSurface: string | null;
  readonly queueExists: boolean;
  readonly continuationAboveComposer: boolean;
  readonly switchChecked: boolean | null;
}

function inspectSnapshot(label: string): ContinuationRimLayoutSnapshot {
  const contDock = document.querySelector<HTMLElement>('[data-slot="continuation-rim-dock"]');
  const contRow = document.querySelector<HTMLElement>('[data-slot="continuation-rim-row"]');
  const queueDock = document.querySelector<HTMLElement>('[data-slot="queued-messages-rim-dock"]');
  const composerCard = document.querySelector<HTMLElement>('[data-slot="mock-composer-card"]');
  const switchBtn = document.querySelector<HTMLElement>('[data-slot="continuation-summary-switch"]');
  const visibleRims = Array.from(
    document.querySelectorAll<HTMLElement>('[data-rim-surface]'),
  ).filter((el) => el.getBoundingClientRect().height > 0);

  if (!composerCard) {
    throw new Error(`[${label}] 缺少输入舱 DOM 节点`);
  }

  const cardRect = composerCard.getBoundingClientRect();
  const contRect = contDock?.getBoundingClientRect();
  const rowRect = contRow?.getBoundingClientRect();

  return {
    label,
    visibleRimCount: visibleRims.length,
    continuationExists: Boolean(contDock),
    continuationWidth: contRect ? Math.round(contRect.width) : 0,
    continuationHeight: contRect ? Math.round(contRect.height) : 0,
    continuationHorizontalOverflowPx: contDock
      ? Math.max(0, Math.round(contDock.scrollWidth - contDock.clientWidth))
      : 0,
    continuationSurface: contDock?.getAttribute('data-rim-surface') ?? null,
    queueExists: Boolean(queueDock),
    continuationAboveComposer: rowRect ? rowRect.bottom <= cardRect.top + 2 : true,
    switchChecked: switchBtn ? switchBtn.getAttribute('aria-checked') === 'true' : null,
  };
}

let seq = 1;

async function renderScenario(options: {
  theme: 'dark' | 'light';
  phase?: ContinuationDockPhase;
  withQueue: boolean;
  withContinuation?: boolean;
  generatedSummaryText?: string;
  label: string;
}): Promise<ContinuationRimLayoutSnapshot> {
  setTheme(options.theme);
  seq += 1;
  const key = seq;
  const withContinuation = options.withContinuation ?? true;
  const phase = options.phase ?? 'choose';

  const rims: ComposerDockedRimConfig[] = [];
  if (options.withQueue) {
    rims.push({
      key: 'queued-messages:demo',
      priority: DOCKED_RIM_PRIORITY.QUEUE,
      presentation: 'floating-glass',
      floatingAnchor: 'stack-top',
      tone: 'default',
      dataSlot: 'queued-messages-rim-dock',
      content: (
        <div className="space-y-1.5 px-3.5 py-2.5 text-[12px]">
          <div className="flex items-center justify-between text-foreground">
            <span className="font-medium">已受理，等待发送 1 条</span>
          </div>
          <div className="flex items-center gap-2 rounded-lg border border-border/70 bg-background/70 px-2.5 py-1.5 text-[11.5px] text-muted-foreground">
            <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10.5px] font-medium text-primary">
              排队
            </span>
            <span className="truncate">1 张图片 · 设置界面和正常对话界面的左侧空占位高度不一致</span>
          </div>
        </div>
      ),
    });
  }

  if (withContinuation) {
    rims.push({
      key: 'continuation-rim',
      priority: DOCKED_RIM_PRIORITY.CONTINUATION,
      presentation: 'floating-glass',
      tone: phase === 'reconcile_required' ? 'amber' : 'default',
      dataSlot: 'continuation-rim-dock',
      content: (
        <ContinuationConfirmDock
          key={key}
          bare
          instanceKey={`demo-${key}`}
          sourceChannelLabel="Antigravity"
          sourceModelLabel="gemini-4-neon"
          targetChannelLabel="Google Antigravity"
          targetModelLabel="Gemini Neon"
          targetRecipient={{ displayLabel: 'Google Antigravity · 工作账号' }}
          includedTurnCount={4}
          phase={phase}
          generatedSummaryText={options.generatedSummaryText}
          draftText="继续排查这个布局问题"
          onCancel={() => {}}
          onCommitFull={() => {}}
          onCommitSummary={() => {}}
          onGenerateSummary={() => {}}
        />
      ),
    });
  }

  root.render(
    <I18nextProvider i18n={rendererI18n}>
      <LazyMotion features={domMax} strict>
      <div className="relative flex w-[720px] max-w-full flex-col gap-6">
        {/* 模拟上方时间轴正文，便于双主题核验单一磨砂玻璃 Rim 的透叠层次 */}
        <div className="space-y-2 px-2 text-[13px] leading-relaxed text-muted-foreground/85 select-none">
          <p className="text-foreground/90">
            已完成工作区弹窗横向溢出与顶栏对齐修复，正在继续验证跨渠道模型切换的单一顶沿托盘。
          </p>
          <p>
            切换渠道时直接复用既有的高权重悬浮顶沿托盘，不与待发队列或计划轨叠加，取消后原有托盘平滑恢复。
          </p>
        </div>

        <div className="relative">
          <ComposerDockedRim config={rims} layer="docked" motionMode="off" />
          <div className="relative">
            <ComposerDockedRim config={rims} layer="floating-glass" motionMode="off" />
            <div
              data-slot="mock-composer-card"
              className="relative z-[5] rounded-xl border border-border/90 bg-card px-4 py-3.5 text-[13px] text-muted-foreground shadow-lg"
            >
              <div className="min-h-[44px] text-foreground">继续排查这个布局问题</div>
              <div className="mt-2 flex items-center justify-between text-[11.5px] text-muted-foreground">
                <span>+ 添加上下文</span>
                <span className="font-medium text-primary">Google Antigravity · Gemini Neon</span>
              </div>
            </div>
          </div>
        </div>
      </div>
      </LazyMotion>
    </I18nextProvider>,
  );

  await settleFrames(5);
  return inspectSnapshot(options.label);
}

declare global {
  interface Window {
    continuationRimLayoutTest?: {
      renderScenario: typeof renderScenario;
    };
  }
}

void initRendererI18n({ preference: 'zh-CN', systemLocale: 'zh-CN' }).then(() => {
  window.continuationRimLayoutTest = {
    renderScenario,
  };
});
