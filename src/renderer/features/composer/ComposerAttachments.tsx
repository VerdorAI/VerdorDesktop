import * as React from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Image as ImageIcon,
  Loader2,
  MessageSquareQuote,
  MousePointerClick,
  Pencil,
  Puzzle,
  X,
} from 'lucide-react';
import {
  extractFileLineRangeFromPath,
  formatFileLineRangeLabel,
  hasExplicitLineRangeInText,
} from '@shared/types/index';
import { FileTypeColorIcon } from '@/components/icons';
import {
  shouldSuppressLabelDragClick,
  startPendingLabelDrag,
} from '@/components/label-drag';
import { createInlineLabelPresentation } from '@/features/link-preview/resolveLabelPresentation';
import {
  InlineReviewCommentEditor,
  shouldEnterInlineEditOnBodyClick,
} from '@/components/ui/inline-review-comment-editor';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import {
  buildReviewQuoteUpdate,
  isReviewCommentsQuote,
  type CodeComposerQuote,
  type ComposerQuote,
  type PendingReviewComment,
  type ReviewCommentsComposerQuote,
} from '@/stores/workspace.store';
import { isArtifactReviewComment } from '@/stores/workspace/helpers';
import { formatAttachmentBytes } from './composerDraft';

export { formatAttachmentBytes };

// ==============================
// 导出外部附件与托盘属性契约
// ==============================

/**
 * 拖入、粘贴或经 `+` 菜单上传的真实外部附件条目（显示在正文右侧，与行内引用严格分流）。
 */
export interface ExternalAttachmentItem {
  /** 本地唯一标识。 */
  readonly id: string;
  /** 附件类别：图片或常规外部文件。 */
  readonly kind: 'image' | 'file';
  /** 原始文件名。 */
  readonly name: string;
  /** 可读体积字符串（如 `'312 KB'`）。 */
  readonly sizeLabel: string;
  /** 可选类型或尺寸副标（如 `'1440×900'`、`'PDF'`）。 */
  readonly metaLabel?: string;
  /** 可选本地预览 Data URL / Object URL（图片缩略图用）。 */
  readonly previewUrl?: string;
  /** 可选本机磁盘绝对路径（由 Electron `webUtils.getPathForFile` 提取，供压缩包/大文件走路径链接）。 */
  readonly localPath?: string;
  /** 标识该外部文件位于当前工作区/已挂载仓内（发送时自动归一化并入 `@mention` 零拷贝引用）。 */
  readonly isWorkspaceFile?: boolean;
  /** 原始浏览器 `File` 对象引用（供多模态图片或轻量文档编码消费）。 */
  readonly file?: File;
}

/**
 * {@link ComposerAttachments} 组件的输入属性。
 */
export interface ComposerAttachmentsProps {
  /** 从外部拖入、粘贴或上传的真实图片与文件附件列表。 */
  externalFiles?: readonly ExternalAttachmentItem[];
  /** 点击移除单个外部附件时触发。 */
  onRemoveExternalFile?: (attachmentId: string) => void;
  /** 当前 Provider 是否支持多模态图像输入（不支持时诚实提示仅作非图像附件）。 */
  supportsMultimodalImage?: boolean;
  /** 从右侧工作区视图回注的代码选区片段（保留兼容，内部严禁绘制横向分割线）。 */
  quotes?: readonly ComposerQuote[];
  /** 更新待发送审阅意见等结构化引用载荷时触发（BUG 0176 / 0177）。 */
  onUpdateQuote?: (
    quoteId: string,
    patch:
      | Partial<Omit<CodeComposerQuote, 'id' | 'kind'>>
      | Partial<Omit<ReviewCommentsComposerQuote, 'id' | 'kind'>>,
  ) => void;
  /** 点击代码选区芯片移除按钮时触发。 */
  onRemoveQuote?: (quoteId: string) => void;
  /** 所属输入舱投放区唯一标识（用于拖拽拎出附件/摘录时豁免自源重投，`design/0084`）。 */
  originContainerId?: string;
  /** 是否处于发送锁定或只读禁用态（禁用时不挂载可移除拖拽契约）。 */
  disabled?: boolean;
  /** 从顶部回收坞撤回被移除的外部附件时的恢复回调。 */
  onRestoreExternalFile?: (attachment: ExternalAttachmentItem, index: number) => void;
  /** 从顶部回收坞撤回被移除的代码/审阅引用摘录时的恢复回调。 */
  onRestoreQuote?: (quote: ComposerQuote) => void;
}

function AttachmentIcon({ attachment }: { attachment: ExternalAttachmentItem }) {
  if (attachment.kind === 'file') {
    return <FileTypeColorIcon filePath={attachment.name} size={18} />;
  }
  return attachment.previewUrl ? (
    <img src={attachment.previewUrl} alt="" draggable={false} className="size-full object-cover" />
  ) : (
    <ImageIcon className="size-4" strokeWidth={1.75} />
  );
}

/** 外部附件在正文右侧堆叠，展开后按原顺序查看和移除。代码摘录仍在正文上方。 */
export function ComposerAttachments({
  externalFiles = [],
  onRemoveExternalFile,
  supportsMultimodalImage = true,
  quotes = [],
  onUpdateQuote,
  onRemoveQuote,
  originContainerId,
  disabled = false,
  onRestoreExternalFile,
  onRestoreQuote,
}: ComposerAttachmentsProps) {
  const { t } = useAppTranslation('composer');
  const visibleQuotes = quotes.filter((quote) => (quote.kind as string) !== 'file');
  if (externalFiles.length === 0 && visibleQuotes.length === 0) {
    return null;
  }

  const startAttachmentDrag = (
    event: React.PointerEvent<HTMLElement>,
    att: ExternalAttachmentItem,
    idx: number,
  ) => {
    if (disabled || !onRemoveExternalFile) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest?.('button[data-attachment-remove="true"]')) return;
    const targetKey = `${att.kind === 'image' ? 'img' : 'file'}:${att.localPath || att.name}`;
    startPendingLabelDrag(event, {
      sourceId: `composer-attachment:${originContainerId || 'composer'}:${att.id}`,
      presentation: createInlineLabelPresentation({
        kind: att.kind === 'image' ? 'image' : 'file',
        displayName: att.name,
        targetKey,
      }),
      chipPayload: {
        targetKey,
        displayName: att.name,
      },
      compact: true,
      discard: {
        kind: 'composer-attachment',
        originContainerId,
        itemLabel: att.name,
        confirmHint: t('trash.removeAttachment'),
        onDiscard: () => {
          onRemoveExternalFile(att.id);
          return onRestoreExternalFile ? () => onRestoreExternalFile(att, idx) : undefined;
        },
      },
    });
  };

  const hasUnsupported = !supportsMultimodalImage && externalFiles.some((file) => file.kind === 'image');
  return (
    <>
      {externalFiles.length > 0 ? (
        <Popover>
          <PopoverTrigger
            type="button"
            data-slot="composer-attachment-stack"
            aria-label={t('attachments.viewStackAriaLabel', {
              count: externalFiles.length,
              unsupportedSuffix: hasUnsupported ? t('attachments.viewStackUnsupportedSuffix') : '',
            })}
            onPointerDown={
              externalFiles.length === 1
                ? (e) => startAttachmentDrag(e, externalFiles[0]!, 0)
                : undefined
            }
            onClick={(e) => {
              if (shouldSuppressLabelDragClick()) {
                e.preventDefault();
                e.stopPropagation();
              }
            }}
            className="relative flex h-12 shrink-0 cursor-pointer items-center rounded-lg focus-visible:ring-2 focus-visible:ring-ring"
          >
            {externalFiles.slice(-3).map((file) => (
              <span
                key={file.id}
                aria-hidden="true"
                className={cn(
                  'flex size-10 shrink-0 -ml-8 first:ml-0 items-center justify-center overflow-hidden rounded-lg border bg-card shadow-sm',
                  hasUnsupported ? 'border-amber' : 'border-border',
                )}
              >
                <AttachmentIcon attachment={file} />
              </span>
            ))}
            {externalFiles.length > 1 ? (
              <span aria-hidden="true" className="absolute -right-1 bottom-0 min-w-4 rounded-full bg-foreground px-1 text-center text-[10px] leading-4 text-background tabular-nums">
                {externalFiles.length}
              </span>
            ) : null}
          </PopoverTrigger>
          <PopoverContent side="top" align="end" aria-label={t('attachments.popoverAriaLabel')} className="max-h-[min(50vh,320px)] max-w-[calc(100vw-2rem)] space-y-1 overflow-y-auto">
            {externalFiles.map((att, idx) => (
              <AttachmentRow
                key={att.id}
                att={att}
                imageUnsupported={att.kind === 'image' && !supportsMultimodalImage}
                onRemoveExternalFile={onRemoveExternalFile}
                onPointerDown={(e) => startAttachmentDrag(e, att, idx)}
              />
            ))}
          </PopoverContent>
        </Popover>
      ) : null}
      {visibleQuotes.length > 0 ? (
        <QuoteTray
          quotes={visibleQuotes}
          onUpdateQuote={onUpdateQuote}
          onRemoveQuote={onRemoveQuote}
          originContainerId={originContainerId}
          disabled={disabled}
          onRestoreQuote={onRestoreQuote}
        />
      ) : null}
    </>
  );
}

function AttachmentRow({ att, imageUnsupported, onRemoveExternalFile, onPointerDown }: {
  att: ExternalAttachmentItem;
  imageUnsupported: boolean;
  onRemoveExternalFile?: ComposerAttachmentsProps['onRemoveExternalFile'];
  onPointerDown?: React.PointerEventHandler<HTMLDivElement>;
}) {
  const { t } = useAppTranslation('composer');
  const fileType = att.isWorkspaceFile
    ? t('attachments.typeWorkspaceRef')
    : att.kind === 'file' && att.localPath
      ? t('attachments.typeLocalPath')
      : att.metaLabel;
  const description = imageUnsupported
    ? att.localPath
      ? t('attachments.imageUnsupportedWithPath')
      : t('attachments.imageUnsupported')
    : [fileType, att.sizeLabel].filter(Boolean).join(' · ');

  return (
    <div
      data-slot="composer-external-attachment"
      data-attachment-kind={att.kind}
      onPointerDown={onPointerDown}
      className={cn('flex items-center gap-2 rounded-md p-1.5 text-xs', imageUnsupported && 'bg-amber-soft')}
    >
      <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
        <AttachmentIcon attachment={att} />
      </div>
      <div className="min-w-0 flex-1 leading-tight" title={att.name}>
        <div className="truncate font-medium text-foreground">{att.name}</div>
        <div className="mt-0.5 text-[11px] text-muted-foreground">{description}</div>
      </div>
      {onRemoveExternalFile ? (
        <button
          type="button"
          data-attachment-remove="true"
          onClick={() => onRemoveExternalFile(att.id)}
          aria-label={t('attachments.removeExternalAriaLabel', { name: att.name })}
          className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
        >
          <X className="size-3.5" strokeWidth={1.75} />
        </button>
      ) : null}
    </div>
  );
}

function formatQuoteReviewLocation(item: PendingReviewComment): string {
  const artifactVerSuffix =
    isArtifactReviewComment(item) && item.artifactVersion && item.artifactVersion > 0
      ? ` · v${item.artifactVersion}`
      : '';
  if (item.anchorKind === 'paragraph') {
    const startBlock = Math.max(1, item.startBlock ?? 1);
    const endBlock = Math.max(startBlock, item.endBlock ?? startBlock);
    const blockLabel = endBlock > startBlock ? `§${startBlock}–§${endBlock}` : `§${startBlock}`;
    return `${item.filePath}${artifactVerSuffix} · ${blockLabel}`;
  }
  if (isArtifactReviewComment(item) && !(item.startLine > 0)) {
    return `${item.filePath}${artifactVerSuffix}`;
  }
  const lineLabel =
    item.endLine > item.startLine ? `L${item.startLine}–L${item.endLine}` : `L${item.startLine}`;
  return `${item.filePath}${artifactVerSuffix}:${lineLabel}`;
}

function QuoteTray({
  quotes = [],
  onUpdateQuote,
  onRemoveQuote,
  originContainerId,
  disabled = false,
  onRestoreQuote,
}: Pick<
  ComposerAttachmentsProps,
  | 'quotes'
  | 'onUpdateQuote'
  | 'onRemoveQuote'
  | 'originContainerId'
  | 'disabled'
  | 'onRestoreQuote'
>) {
  const { t } = useAppTranslation('composer');
  const [expandedIds, setExpandedIds] = React.useState<ReadonlySet<string>>(() => new Set());
  const [editingReviewKey, setEditingReviewKey] = React.useState<string | null>(null);
  const toggleExpanded = React.useCallback((id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const startQuoteDrag = (
    event: React.PointerEvent<HTMLElement>,
    quote: ComposerQuote,
    displayName: string,
    lineRange?: string,
  ) => {
    if (disabled || !onRemoveQuote) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest?.('button, input, textarea, [contenteditable="true"]')) return;
    const isPlugin = quote.kind === 'plugin_mention';
    const filePath = 'filePath' in quote && quote.filePath ? quote.filePath : displayName;
    const targetKey = isPlugin ? `plugin:${quote.id}` : `diff:${filePath}`;
    startPendingLabelDrag(event, {
      sourceId: `composer-quote:${originContainerId || 'composer'}:${quote.id}`,
      presentation: createInlineLabelPresentation({
        kind: isPlugin ? 'plugin' : 'diff',
        displayName,
        ...(lineRange ? { lineRange } : {}),
        targetKey,
      }),
      chipPayload: {
        targetKey,
        displayName,
      },
      compact: true,
      discard: {
        kind: 'composer-quote',
        originContainerId,
        itemLabel: displayName,
        confirmHint: t('trash.removeQuote'),
        onDiscard: () => {
          onRemoveQuote(quote.id);
          return onRestoreQuote ? () => onRestoreQuote(quote) : undefined;
        },
      },
    });
  };

  return (
    <div data-slot="composer-attachments-tray" className="flex flex-wrap items-start gap-2 px-3.5 pt-3.5 sm:px-4">
      {quotes.map((quote) => {
        if (isReviewCommentsQuote(quote) && quote.reviewItems && quote.reviewItems.length > 0) {
          const expanded = expandedIds.has(quote.id);
          const items = quote.reviewItems;
          const handleUpdateReviewItem = (itemId: string, nextComment: string) => {
            if (!onUpdateQuote) return;
            const nextItems = items.map((entry) =>
              entry.id === itemId ? { ...entry, comment: nextComment } : entry,
            );
            onUpdateQuote(quote.id, buildReviewQuoteUpdate(nextItems));
          };
          const handleRemoveReviewItem = (itemId: string) => {
            const nextItems = items.filter((entry) => entry.id !== itemId);
            if (nextItems.length === 0) {
              onRemoveQuote?.(quote.id);
              return;
            }
            onUpdateQuote?.(quote.id, buildReviewQuoteUpdate(nextItems));
          };

          return (
            <div
              key={quote.id}
              data-slot="composer-review-quote-card"
              data-expanded={expanded ? 'true' : 'false'}
              onPointerDown={(e) => startQuoteDrag(e, quote, quote.label)}
              className="flex max-w-full flex-col gap-1.5 rounded-lg border border-[var(--verdor-lapis)]/35 bg-[var(--verdor-lapis)]/8 px-2.5 py-1.5 text-[11.5px] text-foreground"
            >
              <div className="flex items-center gap-1.5 leading-none">
                <MessageSquareQuote
                  className="size-3.5 shrink-0 text-[var(--verdor-lapis)]"
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                <span className="max-w-[220px] truncate font-medium leading-[1.35]">
                  {quote.label}
                </span>
                <button
                  type="button"
                  data-slot="composer-review-quote-toggle"
                  aria-expanded={expanded}
                  onClick={() => toggleExpanded(quote.id)}
                  className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[10.5px] text-[var(--verdor-lapis)] tx-fast cursor-pointer hover:bg-accent"
                >
                  {expanded ? (
                    <ChevronDown className="size-3" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="size-3" aria-hidden="true" />
                  )}
                  <span>{expanded ? t('attachments.collapse') : t('attachments.viewAndEdit')}</span>
                </button>
                {onRemoveQuote ? (
                  <button
                    type="button"
                    onClick={() => onRemoveQuote(quote.id)}
                    aria-label={t('attachments.removeQuoteAriaLabel', { label: quote.label })}
                    title={t('attachments.removeAllReviewCommentsTitle')}
                    className="ml-auto flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  >
                    <X className="size-3" strokeWidth={1.75} />
                  </button>
                ) : null}
              </div>

              {expanded ? (
                <ul
                  data-slot="composer-review-quote-list"
                  className="max-h-48 w-[min(420px,calc(100vw-64px))] space-y-1.5 overflow-y-auto pt-1"
                >
                  {items.map((item) => {
                    const rowKey = `${quote.id}::${item.id}`;
                    const isEditing = editingReviewKey === rowKey;
                    const loc = formatQuoteReviewLocation(item);
                    return (
                      <li
                        key={item.id}
                        data-slot="composer-review-quote-item"
                        data-thread-id={item.threadId ?? undefined}
                        data-target-kind={item.targetKind ?? undefined}
                        className="rounded-md border border-border/70 bg-card/90 px-2 py-1.5"
                      >
                        <div className="mb-0.5 flex items-center justify-between gap-2">
                          <span
                            className="truncate font-mono text-[10.5px] text-[var(--verdor-lapis)]"
                            title={loc}
                          >
                            {loc}
                          </span>
                          {!isEditing ? (
                            <div className="flex shrink-0 items-center gap-0.5">
                              {onUpdateQuote ? (
                                <button
                                  type="button"
                                  data-slot="review-comment-edit-btn"
                                  aria-label={t('attachments.editCommentAriaLabel')}
                                  title={t('attachments.editCommentAriaLabel')}
                                  onClick={() => setEditingReviewKey(rowKey)}
                                  className="rounded p-0.5 text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                                >
                                  <Pencil className="size-3" strokeWidth={1.75} />
                                </button>
                              ) : null}
                              {onRemoveQuote || onUpdateQuote ? (
                                <button
                                  type="button"
                                  aria-label={t('attachments.removeCommentAriaLabel')}
                                  title={t('attachments.removeCommentAriaLabel')}
                                  onClick={() => handleRemoveReviewItem(item.id)}
                                  className="rounded p-0.5 text-muted-foreground tx-fast cursor-pointer hover:text-destructive"
                                >
                                  <X className="size-3" strokeWidth={1.75} />
                                </button>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                        {isEditing && onUpdateQuote ? (
                          <InlineReviewCommentEditor
                            initialValue={item.comment}
                            compact
                            onSave={(nextText) => {
                              handleUpdateReviewItem(item.id, nextText);
                              setEditingReviewKey(null);
                            }}
                            onCancel={() => setEditingReviewKey(null)}
                            onRemove={() => {
                              handleRemoveReviewItem(item.id);
                              setEditingReviewKey(null);
                            }}
                          />
                        ) : (
                          <p
                            title={onUpdateQuote ? t('attachments.clickToEditCommentTitle') : undefined}
                            onClick={() => {
                              if (onUpdateQuote && shouldEnterInlineEditOnBodyClick()) {
                                setEditingReviewKey(rowKey);
                              }
                            }}
                            className={cn(
                              'select-text whitespace-pre-wrap break-words text-[11.5px] leading-relaxed text-foreground/90',
                              onUpdateQuote && 'cursor-text',
                            )}
                          >
                            {item.comment}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          );
        }

        if (quote.kind === 'plugin_mention') {
          const previewText = (quote.previewMarkdown || quote.resolvedContext || '').trim();
          const expanded = expandedIds.has(quote.id);
          return (
            <div
              key={quote.id}
              data-slot="composer-plugin-mention-card"
              data-status={quote.status}
              onPointerDown={(e) => startQuoteDrag(e, quote, quote.title || quote.label)}
              className={cn(
                'flex max-w-full flex-col gap-1 rounded-lg border px-2.5 py-1.5 text-[11.5px] text-foreground',
                quote.status === 'failed'
                  ? 'border-destructive/40 bg-destructive/10'
                  : 'border-emphasis/30 bg-emphasis/8',
              )}
            >
              <div className="flex items-center gap-1.5 leading-none">
                {quote.status === 'resolving' ? (
                  <Loader2 className="size-3.5 shrink-0 spin-slow text-emphasis" aria-hidden="true" />
                ) : quote.status === 'failed' ? (
                  <AlertCircle className="size-3.5 shrink-0 text-destructive" aria-hidden="true" />
                ) : (
                  <Puzzle className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.8} aria-hidden="true" />
                )}
                <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] font-medium text-muted-foreground">
                  {quote.pluginDisplayName || quote.pluginId}
                </span>
                <span className="max-w-[220px] truncate font-medium leading-[1.35]">
                  {quote.title || quote.label}
                </span>
                {quote.status === 'resolving' ? (
                  <span className="text-[10.5px] text-muted-foreground">{t('attachments.resolvingPreview')}</span>
                ) : quote.status === 'failed' ? (
                  <span className="text-[10.5px] text-destructive">
                    {quote.errorMessage || t('attachments.resolveFailed')}
                  </span>
                ) : previewText ? (
                  <button
                    type="button"
                    onClick={() => toggleExpanded(quote.id)}
                    className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[10.5px] text-emphasis cursor-pointer hover:bg-emphasis/10"
                  >
                    {expanded ? (
                      <ChevronDown className="size-3" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="size-3" aria-hidden="true" />
                    )}
                    <span>{expanded ? t('attachments.collapsePreview') : t('attachments.viewPreview')}</span>
                  </button>
                ) : null}
                {onRemoveQuote ? (
                  <button
                    type="button"
                    onClick={() => onRemoveQuote(quote.id)}
                    aria-label={t('attachments.removePluginMentionAriaLabel', { label: quote.label })}
                    title={t('attachments.removePluginMentionTitle')}
                    className="ml-auto flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  >
                    <X className="size-3" strokeWidth={1.75} />
                  </button>
                ) : null}
              </div>
              {quote.status === 'ready' && previewText ? (
                <div
                  data-slot="composer-plugin-mention-preview"
                  className={cn(
                    'select-text whitespace-pre-wrap break-words rounded border border-border/60 bg-background/80 px-2 py-1 font-mono text-[11px] leading-snug text-muted-foreground',
                    expanded ? 'max-h-40 overflow-y-auto' : 'line-clamp-2 max-w-[360px]',
                  )}
                >
                  {previewText}
                </div>
              ) : null}
            </div>
          );
        }

        const isBrowserAnnotation = quote.kind === 'browser_annotation';
        let quoteDisplayName = quote.label;
        let quoteLineRange: string | undefined;
        let quoteTooltip = isBrowserAnnotation
          ? `${quote.selector} (${quote.url})`
          : quote.filePath;

        if (!isBrowserAnnotation) {
          const parsedFromLabel = extractFileLineRangeFromPath(quote.label);
          const rawStart = 'startLine' in quote ? quote.startLine : undefined;
          const rawEnd = 'endLine' in quote ? quote.endLine : undefined;
          const effectiveStart = rawStart ?? parsedFromLabel?.startLine;
          const effectiveEnd = rawEnd ?? parsedFromLabel?.endLine;
          const formattedRange = formatFileLineRangeLabel(effectiveStart, effectiveEnd);
          const cleanPath = (quote.filePath || '').trim().replace(/\\/g, '/');
          const baseName = cleanPath.split('/').filter(Boolean).pop() || cleanPath;
          const labelWithoutLine = quote.label
            .trim()
            .replace(/(?:#L\d+(?:C\d+)?(?:[-–]L?\d+(?:C\d+)?)?|:(?:L?\d+(?:[-–]L?\d+|:\d+)?))$/i, '')
            .trim();
          const labelMatchesPath =
            !labelWithoutLine ||
            labelWithoutLine.replace(/\\/g, '/') === cleanPath ||
            labelWithoutLine.replace(/\\/g, '/') === baseName;

          if (formattedRange) {
            quoteDisplayName = labelMatchesPath
              ? baseName || labelWithoutLine || quote.label
              : hasExplicitLineRangeInText(quote.label, effectiveStart)
                ? labelWithoutLine || baseName || quote.label
                : quote.label;
            quoteLineRange = formattedRange;
            quoteTooltip = cleanPath ? `${cleanPath} (${formattedRange})` : quote.label;
          } else if (baseName && quote.label.trim().replace(/\\/g, '/') === cleanPath) {
            quoteDisplayName = baseName;
          }
        }

        return (
          <span
            key={quote.id}
            data-slot={isBrowserAnnotation ? 'composer-browser-annotation-chip' : 'composer-quote-chip'}
            title={quoteTooltip}
            onPointerDown={(e) => startQuoteDrag(e, quote, quoteDisplayName, quoteLineRange)}
            className={cn(
              'inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2 py-1 text-[11.5px] leading-none text-foreground',
              isBrowserAnnotation
                ? 'border-emphasis/35 bg-emphasis/10'
                : 'border-border/80 bg-secondary/75 font-mono',
            )}
          >
            {isBrowserAnnotation ? (
              <MousePointerClick className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.8} aria-hidden="true" />
            ) : (
              <FileTypeColorIcon filePath={quote.filePath} size={13} className="block shrink-0" />
            )}
            <span className="inline-flex min-w-0 items-baseline">
              <span
                data-slot={isBrowserAnnotation ? undefined : 'composer-quote-name'}
                className="max-w-[180px] truncate leading-[1.35]"
              >
                {quoteDisplayName}
              </span>
              {quoteLineRange ? (
                <span
                  data-slot="composer-quote-line-range"
                  className="shrink-0 font-normal tabular leading-[1.35] text-muted-foreground"
                >
                  :{quoteLineRange}
                </span>
              ) : null}
            </span>
            {onRemoveQuote ? (
              <button
                type="button"
                onClick={() => onRemoveQuote(quote.id)}
                aria-label={t('attachments.removeQuoteAriaLabel', {
                  label: quoteLineRange ? `${quoteDisplayName} ${quoteLineRange}` : quoteDisplayName,
                })}
                title={t('attachments.removeQuoteTitle')}
                className="flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <X className="size-3" strokeWidth={1.75} />
              </button>
            ) : null}
          </span>
        );
      })}
    </div>
  );
}
