/**
 * `[Renderer]` 堆叠与扇形/网格共用的迷你略缩卡片视觉原语（对齐 macOS Dock 略缩质感与幽篁语义 Token）。
 *
 * @remarks
 * 按条目类型提供差异化辨识卡面：
 * - 图片：满幅圆角实景略缩图；
 * - 文件：带扩展名角标与色彩类型图标的文件略缩卡；
 * - 审阅意见批次：独立「朱批/青金审阅单」卡面，右上角标明本批次评论条数；
 * - GitHub Issue / PR / 扩展引用：独立实体略缩卡，清晰呈现来源图标与 `#编号`/短标题；
 * - 代码摘录与网页标注：独立代码行或元素抓图略缩卡。
 */

import * as React from 'react';
import {
  AlertCircle,
  GitPullRequest,
  Image as ImageIcon,
  Loader2,
  MessageSquareQuote,
  MousePointerClick,
  Puzzle,
} from 'lucide-react';
import { FileTypeColorIcon } from '@/components/icons';
import { cn } from '@/lib/utils';
import { extractFileExtBadge } from './mediaAssetLoader';
import type { MediaLightboxItem } from './mediaLightbox.store';

// ==============================
// 导出辅助识别与略缩卡片组件
// ==============================

const ISSUE_OR_PR_NUMBER_RE = /#\d+\b/;

function extractEntityBadgeText(label: string): string {
  const m = ISSUE_OR_PR_NUMBER_RE.exec(label);
  if (m) return m[0];
  const clean = label.trim();
  return clean.length > 8 ? `${clean.slice(0, 7)}…` : clean;
}

export interface MediaStackThumbCardProps {
  /** 对应的统一媒体或引用条目。 */
  readonly item: MediaLightboxItem;
  /** 卡片视觉尺寸档位。 */
  readonly size?: 'sm' | 'md' | 'lg';
  /** 当前模型不支持图片时的琥珀色提示边框。 */
  readonly warningTone?: boolean;
  readonly className?: string;
}

const SIZE_CLASSES: Readonly<Record<'sm' | 'md' | 'lg', string>> = {
  sm: 'size-11 rounded-lg',
  md: 'size-14 rounded-xl',
  lg: 'size-[72px] rounded-xl',
};

/**
 * `[Renderer]` 渲染单张媒体/文件/审阅意见/扩展实体的略缩卡片面。
 */
export const MediaStackThumbCard: React.FC<MediaStackThumbCardProps> = ({
  item,
  size = 'md',
  warningTone = false,
  className,
}) => {
  const sizeCls = SIZE_CLASSES[size];

  if (item.kind === 'image') {
    return (
      <span
        className={cn(
          'relative flex shrink-0 items-center justify-center overflow-hidden border bg-card shadow-sm select-none',
          warningTone ? 'border-amber' : 'border-border/90',
          sizeCls,
          className,
        )}
      >
        {item.src ? (
          <img
            src={item.src}
            alt=""
            draggable={false}
            className="size-full object-cover"
          />
        ) : (
          <ImageIcon className="size-5 text-muted-foreground" strokeWidth={1.7} aria-hidden="true" />
        )}
      </span>
    );
  }

  if (item.kind === 'review_comments') {
    const count = item.quote.reviewItems?.length ?? item.quote.reviewIds?.length ?? 1;
    return (
      <span
        className={cn(
          'relative flex shrink-0 flex-col items-center justify-center gap-1 overflow-hidden border border-[var(--verdor-lapis)]/45 bg-card p-1.5 shadow-sm select-none',
          sizeCls,
          className,
        )}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[var(--verdor-lapis)]/10"
        />
        <MessageSquareQuote
          className={cn(
            'relative text-[var(--verdor-lapis)]',
            size === 'lg' ? 'size-5' : size === 'md' ? 'size-4' : 'size-3.5',
          )}
          strokeWidth={1.85}
          aria-hidden="true"
        />
        <span className="relative flex w-4/5 flex-col gap-0.5 opacity-60" aria-hidden="true">
          <span className="h-[2px] w-full rounded-full bg-[var(--verdor-lapis)]" />
          <span className="h-[2px] w-3/4 rounded-full bg-muted-foreground" />
        </span>
        <span
          aria-hidden="true"
          className="absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--verdor-lapis)] px-1 font-mono text-[9.5px] font-semibold leading-none text-primary-foreground tabular-nums"
        >
          {count}
        </span>
      </span>
    );
  }

  if (item.kind === 'plugin_mention') {
    const isGithub =
      item.quote.pluginId.toLowerCase().includes('github') ||
      (item.quote.pluginDisplayName ?? '').toLowerCase().includes('github');
    const isResolving = item.quote.status === 'resolving';
    const isFailed = item.quote.status === 'failed';
    const badge = extractEntityBadgeText(item.quote.title || item.quote.label);
    return (
      <span
        className={cn(
          'relative flex shrink-0 flex-col items-center justify-center gap-1 overflow-hidden border bg-card p-1.5 shadow-sm select-none',
          isFailed ? 'border-destructive/50' : 'border-emphasis/40',
          sizeCls,
          className,
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute inset-0',
            isFailed ? 'bg-destructive/10' : 'bg-emphasis/10',
          )}
        />
        {isResolving ? (
          <Loader2 className="relative size-4 spin-slow text-emphasis" aria-hidden="true" />
        ) : isFailed ? (
          <AlertCircle className="relative size-4 text-destructive" aria-hidden="true" />
        ) : isGithub ? (
          <GitPullRequest
            className={cn('relative text-emphasis', size === 'lg' ? 'size-5' : 'size-4')}
            strokeWidth={1.8}
            aria-hidden="true"
          />
        ) : (
          <Puzzle
            className={cn('relative text-emphasis', size === 'lg' ? 'size-5' : 'size-4')}
            strokeWidth={1.8}
            aria-hidden="true"
          />
        )}
        <span className="relative max-w-full truncate px-0.5 font-mono text-[9.5px] font-medium leading-none text-foreground/90">
          {badge}
        </span>
      </span>
    );
  }

  if (item.kind === 'code_quote') {
    return (
      <span
        className={cn(
          'relative flex shrink-0 flex-col items-center justify-center gap-1 overflow-hidden border border-border/90 bg-card p-1.5 shadow-sm select-none',
          sizeCls,
          className,
        )}
      >
        <FileTypeColorIcon
          filePath={item.quote.filePath || item.name}
          size={size === 'lg' ? 24 : size === 'md' ? 19 : 16}
        />
        {item.lineRange ? (
          <span className="max-w-full truncate rounded bg-muted/85 px-1 py-px font-mono text-[9px] font-medium leading-none text-muted-foreground tabular-nums">
            {item.lineRange}
          </span>
        ) : (
          <span className="max-w-full truncate font-mono text-[9px] leading-none text-muted-foreground">
            {extractFileExtBadge(item.quote.filePath || item.name)}
          </span>
        )}
      </span>
    );
  }

  if (item.kind === 'browser_annotation') {
    return (
      <span
        className={cn(
          'relative flex shrink-0 items-center justify-center overflow-hidden border border-emphasis/40 bg-card shadow-sm select-none',
          sizeCls,
          className,
        )}
      >
        {item.quote.elementSnapshotDataUrl ? (
          <img
            src={item.quote.elementSnapshotDataUrl}
            alt=""
            draggable={false}
            className="size-full object-cover"
          />
        ) : (
          <MousePointerClick className="size-4 text-emphasis" strokeWidth={1.8} aria-hidden="true" />
        )}
      </span>
    );
  }

  // 默认：外部/工作区常规文件略缩卡（仿 macOS 纸张文件图标 + 扩展名角标）
  const ext = extractFileExtBadge(item.name);
  return (
    <span
      className={cn(
        'relative flex shrink-0 flex-col items-center justify-center gap-1 overflow-hidden border border-border/90 bg-card p-1.5 shadow-sm select-none',
        sizeCls,
        className,
      )}
    >
      <FileTypeColorIcon
        filePath={item.name}
        size={size === 'lg' ? 28 : size === 'md' ? 22 : 18}
      />
      <span className="max-w-full truncate rounded bg-muted/80 px-1 py-px font-mono text-[9px] font-semibold leading-none text-muted-foreground">
        {ext}
      </span>
    </span>
  );
};
