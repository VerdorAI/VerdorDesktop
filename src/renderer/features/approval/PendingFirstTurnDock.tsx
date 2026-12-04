/**
 * `[Renderer]` 冷启动期间停靠于输入舱正上方的首条待发消息暂存卡（`design/0022`）。
 *
 * @remarks
 * 视觉复用 {@link LocalQueueBar} 的轻盈停靠风格，诚实表达首条消息尚未发往服务端、
 * 正等待工作区与智能体确认就绪，并提供即时「取消并退回编辑」无损保稿恢复入口。
 */

import * as React from 'react';
import { Undo2 } from 'lucide-react';
import { cn } from '@/lib/utils';

// ==============================
// 导出属性契约与组件实现
// ==============================

/**
 * {@link PendingFirstTurnDock} 组件属性。
 */
export interface PendingFirstTurnDockProps {
  /** 首条待发消息摘要正文。 */
  readonly promptPreview: string;
  /** 是否正处于 `BootstrapReadyEvent` 抵达后的正式发出阶段。 */
  readonly dispatching?: boolean;
  /** 点击「取消并退回编辑」恢复草稿的回调。 */
  readonly onCancelAndRestore?: () => void;
  /** 附加样式类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 停靠于冷启动输入舱正上方的首条待发消息卡片。
 */
export const PendingFirstTurnDock: React.FC<PendingFirstTurnDockProps> = ({
  promptPreview,
  dispatching = false,
  onCancelAndRestore,
  className,
}) => (
  <div
    data-slot="pending-first-turn-dock"
    data-dispatching={dispatching ? 'true' : undefined}
    className={cn(
      'space-y-1.5 rounded-xl border border-border bg-card/92 px-3 py-2 text-[12px] text-foreground',
      className,
    )}
  >
    <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
      <span className="flex min-w-0 items-center gap-2 font-medium text-foreground">
        <span
          aria-hidden="true"
          className={cn(
            'size-1.5 shrink-0 rounded-full bg-primary',
            !dispatching && 'dot-running',
          )}
        />
        <span className="truncate">
          {dispatching
            ? '环境已就绪 · 正在发出首条消息…'
            : '待发送 · 等待会话准备就绪后自动发出'}
        </span>
      </span>

      {onCancelAndRestore && !dispatching ? (
        <button
          type="button"
          data-slot="pending-first-turn-cancel"
          onClick={onCancelAndRestore}
          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
        >
          <Undo2 className="size-3" strokeWidth={1.75} />
          <span>取消并退回编辑</span>
        </button>
      ) : null}
    </div>

    <div
      data-slot="pending-first-turn-preview"
      className="rounded-lg bg-muted/50 px-2.5 py-1.5 text-[12px] text-foreground/90"
      title={promptPreview}
    >
      <p className="line-clamp-2 break-words">{promptPreview}</p>
    </div>
  </div>
);
PendingFirstTurnDock.displayName = 'PendingFirstTurnDock';
