/**
 * `[Renderer]` 内置浏览器底部零遮挡毛玻璃人机共驾状态胶囊（`design/0061`）。
 *
 * @remarks
 * 渲染在原生 `WebContentsView` 下方的独立 flex 槽位中，与页面视口物理分离，
 * 确保 Electron 原生层绝不会遮挡状态提示与「暂停接管 / 继续 / 收回标签」按钮。
 */

import * as React from 'react';
import { Hand, MousePointerClick, Play, RotateCcw, Wrench } from 'lucide-react';
import type { BrowserTabControlAction } from '@shared/types/browser';
import { cn } from '@/lib/utils';
import type { BrowserDepthVisualMode } from './BrowserDepthFrame';

// ==============================
// 导出状态胶囊属性与组件
// ==============================

export interface BrowserControlPillProps {
  /** 当前浏览器视口所处的视觉与协作模式。 */
  readonly mode: BrowserDepthVisualMode;
  /** 开发者工具窗口当前是否仍处于打开态（决定提示文案与恢复按钮状态）。 */
  readonly devtoolsOpened?: boolean;
  /** 当前页签是否由用户手工移交给智能体。 */
  readonly handedOffFromUser?: boolean;
  /** 用户点击控制权切换按钮时触发。 */
  readonly onAction: (action: BrowserTabControlAction) => void;
  /** 用户在标注模式点击退出圈选时触发。 */
  readonly onCancelAnnotation?: () => void;
}

const pillActionButton =
  'inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-border/80 bg-background/85 px-2.5 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45 disabled:cursor-not-allowed';

const pillPrimaryButton =
  'inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-primary px-2.5 text-[11px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45 disabled:cursor-not-allowed';

/**
 * `[Renderer]` 位于浏览器视口下方独立槽位的人机共驾状态胶囊。
 */
export const BrowserControlPill: React.FC<BrowserControlPillProps> = ({
  mode,
  devtoolsOpened = false,
  handedOffFromUser = false,
  onAction,
  onCancelAnnotation,
}) => {
  if (mode === 'idle') return null;

  const isAgent = mode === 'agent_controlled';
  const isHuman = mode === 'paused_by_human';
  const isDevTools = mode === 'paused_by_devtools';
  const isAnnotating = mode === 'annotating';

  const statusText = isAnnotating
    ? '元素圈选已开启 · 点击页面元素添加标注，按 Esc 退出'
    : isAgent
      ? handedOffFromUser
        ? '智能体正在浏览你移交的页面 · 直接点击或输入即可接管'
        : '智能体正在浏览此页面 · 直接点击或输入即可接管'
      : isHuman
        ? '已由你接管 · 智能体已暂停操作'
        : devtoolsOpened
          ? '开发者工具已打开 · 智能体已暂停，关闭后可恢复'
          : '开发者工具已关闭 · 点击恢复后继续交由智能体';

  return (
    <div
      data-slot="browser-control-pill-slot"
      data-control-mode={mode}
      className="flex h-11 shrink-0 items-center justify-center px-3 pb-1.5"
    >
      <div
        role="status"
        aria-live="polite"
        data-slot="browser-control-pill"
        className={cn(
          'flex max-w-full items-center gap-2 rounded-full border px-3 py-1.5 backdrop-blur-md shadow-xs',
          isAgent && 'border-primary/35 bg-card/90 text-foreground',
          isHuman && 'border-amber/40 bg-card/92 text-foreground',
          isDevTools && 'border-destructive/35 bg-card/92 text-foreground',
          isAnnotating && 'border-border bg-card/92 text-foreground',
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'size-2 shrink-0 rounded-full',
            isAgent && 'bg-primary animate-pulse',
            isHuman && 'bg-amber',
            isDevTools && 'bg-destructive',
            isAnnotating && 'bg-primary',
          )}
        />

        {isAnnotating ? (
          <MousePointerClick className="size-3.5 shrink-0 text-primary" strokeWidth={1.8} aria-hidden="true" />
        ) : isDevTools ? (
          <Wrench className="size-3.5 shrink-0 text-destructive" strokeWidth={1.8} aria-hidden="true" />
        ) : null}

        <span className="truncate text-[11.5px] font-medium text-foreground">{statusText}</span>

        <div className="flex shrink-0 items-center gap-1.5">
          {isAnnotating ? (
            <button
              type="button"
              data-slot="browser-pill-exit-annotation"
              onClick={onCancelAnnotation}
              className={pillActionButton}
            >
              <span>退出圈选</span>
            </button>
          ) : null}

          {isAgent ? (
            <>
              <button
                type="button"
                data-slot="browser-pill-pause"
                onClick={() => onAction('pause')}
                className={pillActionButton}
              >
                <Hand className="size-3" strokeWidth={1.8} aria-hidden="true" />
                <span>暂停接管</span>
              </button>
              <button
                type="button"
                data-slot="browser-pill-reclaim"
                onClick={() => onAction('reclaim')}
                className={pillActionButton}
              >
                <RotateCcw className="size-3" strokeWidth={1.8} aria-hidden="true" />
                <span>收回标签</span>
              </button>
            </>
          ) : null}

          {isHuman ? (
            <>
              <button
                type="button"
                data-slot="browser-pill-resume"
                onClick={() => onAction('resume')}
                className={pillPrimaryButton}
              >
                <Play className="size-3" strokeWidth={1.8} aria-hidden="true" />
                <span>继续交由智能体</span>
              </button>
              <button
                type="button"
                data-slot="browser-pill-reclaim"
                onClick={() => onAction('reclaim')}
                className={pillActionButton}
              >
                <RotateCcw className="size-3" strokeWidth={1.8} aria-hidden="true" />
                <span>收回标签</span>
              </button>
            </>
          ) : null}

          {isDevTools ? (
            <>
              <button
                type="button"
                data-slot="browser-pill-resume"
                disabled={devtoolsOpened}
                onClick={() => onAction('resume')}
                className={pillPrimaryButton}
              >
                <Play className="size-3" strokeWidth={1.8} aria-hidden="true" />
                <span>恢复控制</span>
              </button>
              <button
                type="button"
                data-slot="browser-pill-reclaim"
                onClick={() => onAction('reclaim')}
                className={pillActionButton}
              >
                <RotateCcw className="size-3" strokeWidth={1.8} aria-hidden="true" />
                <span>收回标签</span>
              </button>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
BrowserControlPill.displayName = 'BrowserControlPill';
