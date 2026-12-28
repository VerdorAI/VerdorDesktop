/**
 * `[Renderer]` Markdown 渲染视图左侧顶级内容块段落号轨道（`design/0055 §2.3`）。
 *
 * @remarks
 * - 轨道固定宽度 `44px`（`>= 1000` 段自动扩至 `52px`），强制 `user-select: none`；
 * - 按顶级内容块顺次编号 `1, 2, 3…`（`tabular-nums`），通过测量对应 DOM 块的垂直位置对齐基线；
 * - 悬停淡入 `MessageSquarePlus` 添加评论按钮（支持 `Shift + 点击` 连续多段 `§start–§end`）；
 * - 已有待发批注的段落展示青金石藏蓝（`--verdor-lapis`）计数微标，点击定位并高亮对应批注卡片。
 */

import * as React from 'react';
import { MessageSquarePlus } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import type { TopLevelBlockMeta } from './serializer';

/** 单个顶级内容块在段落号轨道中的垂直测量位置。 */
export interface GutterRowPosition {
  /** 1-based 顶级内容块序号。 */
  readonly blockIndex: number;
  /** 块相对正文容器顶部的偏移量（像素）。 */
  readonly top: number;
  /** 块渲染高度（像素）。 */
  readonly height: number;
}

/** {@link ParagraphGutter} 组件输入属性。 */
export interface ParagraphGutterProps {
  /** 文档全部顶级内容块元信息列表。 */
  readonly blocks: readonly TopLevelBlockMeta[];
  /** 已测量的顶级块垂直坐标快照列表。 */
  readonly positions: readonly GutterRowPosition[];
  /** 各顶级块序号对应的待发批注数量映射。 */
  readonly commentCountByBlock: ReadonlyMap<number, number>;
  /** 当前鼠标悬停的顶级块序号。 */
  readonly hoveredBlock: number | null;
  /** 当前通过 `Shift + 点击` 选中的连续段落范围。 */
  readonly selectedRange?: { readonly startBlock: number; readonly endBlock: number } | null;
  /** 悬停进入或离开指定段落编号时的回调。 */
  readonly onHoverBlock: (blockIndex: number | null) => void;
  /** 点击添加批注按钮时的回调（携带 `shiftKey` 以支持连续多段批注）。 */
  readonly onRequestComment: (blockIndex: number, shiftKey: boolean) => void;
  /** 点击已有批注计数微标定位对应批注卡片的回调。 */
  readonly onFocusComment: (blockIndex: number) => void;
  /** 附加到轨道容器的样式类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` Markdown 编辑器左侧顶级块段落编号与批注触发轨道组件（`design/0055`）。
 */
export function ParagraphGutter({
  blocks,
  positions,
  commentCountByBlock,
  hoveredBlock,
  selectedRange,
  onHoverBlock,
  onRequestComment,
  onFocusComment,
  className,
}: ParagraphGutterProps) {
  const { t } = useAppTranslation('rightSide');
  const wide = blocks.length >= 1000;
  const posByBlock = React.useMemo(() => {
    const map = new Map<number, GutterRowPosition>();
    for (const p of positions) map.set(p.blockIndex, p);
    return map;
  }, [positions]);

  return (
    <div
      data-slot="markdown-paragraph-gutter"
      aria-label={t('markdownEditor.paragraphGutterAria')}
      className={cn(
        'relative shrink-0 select-none',
        wide ? 'w-[52px]' : 'w-[44px]',
        className,
      )}
    >
      {blocks.map((block, idx) => {
        const measured = posByBlock.get(block.blockIndex);
        const top = measured ? measured.top : idx * 28;
        const count = commentCountByBlock.get(block.blockIndex) ?? 0;
        const isHovered = hoveredBlock === block.blockIndex;
        const isInRange =
          selectedRange !== null &&
          selectedRange !== undefined &&
          block.blockIndex >= Math.min(selectedRange.startBlock, selectedRange.endBlock) &&
          block.blockIndex <= Math.max(selectedRange.startBlock, selectedRange.endBlock);

        const lineHint =
          block.approxStartLine > 0
            ? block.approxStartLine === block.approxEndLine
              ? t('markdownEditor.approxSingleLine', { line: block.approxStartLine })
              : t('markdownEditor.approxLineRange', {
                  start: block.approxStartLine,
                  end: block.approxEndLine,
                })
            : '';
        const tooltip = t('markdownEditor.gutterBlockTooltip', {
          index: block.blockIndex,
          lineHint,
        });

        return (
          <div
            key={block.blockIndex}
            data-slot="markdown-gutter-row"
            data-block-index={block.blockIndex}
            style={{ top }}
            onMouseEnter={() => onHoverBlock(block.blockIndex)}
            onMouseLeave={() => onHoverBlock(null)}
            className={cn(
              'absolute left-0 right-0 flex h-[24px] items-center justify-end gap-0.5 pr-2 font-mono text-[11px] tabular',
              isInRange ? 'text-[var(--verdor-lapis)] font-medium' : 'text-muted-foreground/60',
            )}
          >
            {count > 0 && !isHovered ? (
              <button
                type="button"
                data-slot="markdown-gutter-count"
                title={t('markdownEditor.gutterBlockCommentsTitle', {
                  index: block.blockIndex,
                  count,
                })}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onFocusComment(block.blockIndex)}
                className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--verdor-lapis)]/16 px-1 font-mono text-[10px] font-semibold text-[var(--verdor-lapis)] tx-fast cursor-pointer hover:bg-[var(--verdor-lapis)]/25"
              >
                {count}
              </button>
            ) : null}

            <button
              type="button"
              data-slot="markdown-gutter-add-comment"
              aria-label={t('markdownEditor.addBlockCommentAria', { index: block.blockIndex })}
              title={tooltip}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => onRequestComment(block.blockIndex, e.shiftKey)}
              className={cn(
                'inline-flex size-5 items-center justify-center rounded text-[var(--verdor-lapis)] transition-opacity duration-120 ease-out cursor-pointer hover:bg-accent',
                isHovered || isInRange ? 'opacity-100' : 'opacity-0 pointer-events-none',
              )}
            >
              <MessageSquarePlus className="size-3.5" strokeWidth={1.75} />
            </button>

            <button
              type="button"
              data-slot="markdown-gutter-number"
              title={tooltip}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => onRequestComment(block.blockIndex, e.shiftKey)}
              className={cn(
                'min-w-[16px] text-right leading-none cursor-pointer hover:text-foreground',
                isHovered && 'text-foreground/85',
              )}
            >
              {block.blockIndex}
            </button>
          </div>
        );
      })}
    </div>
  );
}
