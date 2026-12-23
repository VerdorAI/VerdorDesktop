/**
 * `[Renderer]` 冷启动期间贴合于输入舱顶沿的首条待发消息暂存轨（`design/0022`）。
 *
 * @remarks
 * 复用 {@link DockedRim} 顶沿轨原语（`rounded-t-xl border border-b-0`），与
 * {@link DockedPlanRimBar}、{@link WorkRimBar} 统一为同一套附着家族语言：
 * 诚实表达首条消息尚未发往服务端、正等待工作区与智能体确认就绪，
 * 支持 `default`（激活中）、`amber`（待授权）与 `destructive`（激活失败）三种语义色调，
 * 并提供即时「取消并退回编辑」无损保稿恢复入口。
 */

import * as React from 'react';
import { Undo2 } from 'lucide-react';
import { DockedRim, DockedRimRow } from '@/components/ui/docked-rim';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

// ==============================
// 导出属性契约与组件实现
// ==============================

/**
 * {@link PendingFirstTurnDock} 组件属性。
 */
export interface PendingFirstTurnDockProps {
  /** 首条待发消息摘要正文。 */
  readonly promptPreview?: string;
  /** 是否正处于 `BootstrapReadyEvent` 抵达后的正式发出阶段。 */
  readonly dispatching?: boolean;
  /** 顶沿轨语义色调（默认 `default`，授权阻塞时可用 `amber`，失败态用 `destructive`）。 */
  readonly tone?: 'default' | 'amber' | 'destructive';
  /** 可选自定义顶部状态摘要文案；省略时按 `dispatching` 自动推导。 */
  readonly statusText?: string;
  /** 点击「取消并退回编辑」恢复草稿的回调。 */
  readonly onCancelAndRestore?: () => void;
  /**
   * 是否以纯内容模式渲染（不自包 {@link DockedRim} 外壳，交由 `ComposerBar` 一体化顶沿托盘壳体统一承载，`BUG 0129`）。
   *
   * @defaultValue false
   */
  readonly bare?: boolean;
  /** 附加样式类名。 */
  readonly className?: string;
}

const DOT_TONE_CLASS: Readonly<Record<NonNullable<PendingFirstTurnDockProps['tone']>, string>> = {
  default: 'bg-primary',
  amber: 'bg-amber',
  destructive: 'bg-destructive',
};

/**
 * `[Renderer]` 贴合于冷启动输入舱顶沿的首条待发消息暂存轨（复用 {@link DockedRim}）。
 */
export const PendingFirstTurnDock: React.FC<PendingFirstTurnDockProps> = ({
  promptPreview,
  dispatching = false,
  tone = 'default',
  statusText,
  onCancelAndRestore,
  bare = false,
  className,
}) => {
  const { t } = useAppTranslation('chat');
  const resolvedStatusText =
    statusText ??
    (dispatching
      ? t('approval.pendingFirstTurn.dispatching')
      : t('approval.pendingFirstTurn.waiting'));

  const innerContent = (
    <>
      <DockedRimRow className="py-1.5 text-[11.5px]">
        <span className="flex min-w-0 items-center gap-2 font-medium">
          <span
            aria-hidden="true"
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              DOT_TONE_CLASS[tone],
              !dispatching && tone === 'default' && 'dot-running',
            )}
          />
          <span className="truncate">{resolvedStatusText}</span>
        </span>

        {onCancelAndRestore && !dispatching ? (
          <button
            type="button"
            data-slot="pending-first-turn-cancel"
            onClick={onCancelAndRestore}
            className="inline-flex shrink-0 items-center gap-1 rounded-sm px-2 py-0.5 text-[11px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            <Undo2 className="size-3" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('approval.pendingFirstTurn.cancelAndRestore')}</span>
          </button>
        ) : null}
      </DockedRimRow>

      {promptPreview ? (
        <div
          data-slot="pending-first-turn-preview"
          className="border-t border-border/60 bg-card/75 px-3.5 py-2 text-[12px] text-foreground/90 select-text"
          title={promptPreview}
        >
          <p className="line-clamp-2 break-words">{promptPreview}</p>
        </div>
      ) : null}
    </>
  );

  if (bare) {
    return (
      <div
        data-slot="pending-first-turn-dock"
        data-dispatching={dispatching ? 'true' : undefined}
        data-tone={tone}
        className={className}
      >
        {innerContent}
      </div>
    );
  }

  return (
    <DockedRim
      tone={tone}
      data-slot="pending-first-turn-dock"
      data-dispatching={dispatching ? 'true' : undefined}
      data-tone={tone}
      className={className}
    >
      {innerContent}
    </DockedRim>
  );
};
PendingFirstTurnDock.displayName = 'PendingFirstTurnDock';
