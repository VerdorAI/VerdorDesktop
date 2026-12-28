/**
 * `[Renderer]` Markdown 围栏代码块「源码 / 预览」一体化双模容器组件（`design/0023 §4.3.2` · `BUG 0196`）。
 *
 * @remarks
 * - 对齐 `FencedCodeRouter` 内 `FencedDiffBlock` 一体化无缝透明微栏工艺，遵守 `spec/0007` 与 `spec/0008`；
 * - 自流式未闭合期起稳定挂载（零闭合卸载重挂丢失滚动/换行/展开态），流式期锁定 `source` 态并展示「生成中…」，
 *   围栏闭合后在微栏右侧原位开放无框 `源码 / 预览` 双语切换；
 * - 源码态内嵌 `<CodeBlock hideHeader surface="card" className="rounded-none border-0" />` 以保全 `from-card` 底部渐隐遮罩
 *   与单点底部展开胶囊；复制按钮无论源码态或预览态均拷贝未经升格的原始纯 Markdown 源码；
 * - 预览态通过零循环依赖注入回调渲染受限静态 Markdown，嵌套深度由 `MarkdownPreviewContext` 硬性封顶为 `1`。
 */

import * as React from 'react';
import { Check, Copy, WrapText } from 'lucide-react';
import { CodeBlock } from '@/components/common/CodeBlock';
import { FileTypeColorIcon } from '@/components/icons/FileTypeColorIcons';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出 Props 类型与双模渲染组件
// ==============================

/** `[Renderer]` {@link FencedMarkdownBlock} 组件属性契约。 */
export interface FencedMarkdownBlockProps {
  /** 围栏内部原始纯 Markdown 源码（不含外层升格反引号）。 */
  readonly code: string;
  /** 围栏语言标识（如 `markdown` / `md` / `mdx`）。 */
  readonly language?: string;
  /** 可选文件名或标题（如 `SKILL.md`）。 */
  readonly filename?: string;
  /** 起始行号（默认 `1`）。 */
  readonly startLine?: number;
  /** 需要淡高亮的 1-based 行号集合。 */
  readonly highlightLines?: readonly number[];
  /** 当前围栏是否处于流式未闭合阶段；为 `true` 时锁定源码态并隐藏预览切换。 */
  readonly isStreamingIncomplete?: boolean;
  /** 是否使用紧凑密度微栏与源码内边距。 */
  readonly compact?: boolean;
  /** 可选限高可滚动最大可视高度（如 `chat-prose` 传 `240`；`file-reader` 传 `undefined` 零内部滚动）。 */
  readonly scrollableMaxHeight?: number;
  /** 是否在预览态放开限高（`file-reader` 传 `true` 零内部滚动；对话与窄卡场景默认 `false` 限高 `480px`）。 */
  readonly unboundedPreview?: boolean;
  /** 启用限高滚动的最小行数阈值。 */
  readonly scrollableLineThreshold?: number;
  /** 触发长代码折叠的行数阈值。 */
  readonly collapseThreshold?: number;
  /** 可选行级代码引用回调。 */
  readonly onQuoteLines?: (startLine: number, endLine: number, snippet: string) => void;
  /** 由顶层 `<VerdorMarkdown />` 经 `MarkdownPreviewContext` 注入的受限静态预览渲染器。 */
  readonly renderPreview: (markdown: string) => React.ReactNode;
  /** 可选外层附加类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 默认源码、闭合后可切受限预览的 Markdown 围栏代码块双模组件。
 */
export const FencedMarkdownBlock = React.memo(function FencedMarkdownBlock({
  code,
  language,
  filename,
  startLine = 1,
  highlightLines,
  isStreamingIncomplete = false,
  compact = false,
  scrollableMaxHeight,
  unboundedPreview = false,
  scrollableLineThreshold = 12,
  collapseThreshold,
  onQuoteLines,
  renderPreview,
  className,
}: FencedMarkdownBlockProps) {
  const { t } = useAppTranslation('common');
  const globalCodeWrap = useUiStore((s) => s.codeWrap);
  const [localWrap, setLocalWrap] = React.useState<boolean | null>(null);
  const effectiveWrap = localWrap ?? globalCodeWrap;

  const [viewMode, setViewMode] = React.useState<'source' | 'preview'>('source');
  const [copied, setCopied] = React.useState(false);
  const copiedTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const lineCount = React.useMemo(() => countCodeLines(code), [code]);

  // 流式未闭合期间强制锁定源码态，避免半截语法在预览里反复闪烁
  const effectiveViewMode = isStreamingIncomplete ? 'source' : viewMode;

  const handleToggleWrap = React.useCallback(() => {
    setLocalWrap((prev) => !(prev ?? globalCodeWrap));
  }, [globalCodeWrap]);

  const handleCopy = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      // 无头测试环境或剪贴板受限时静默降级
    }
  }, [code]);

  const resolvedIconPath = filename || (language ? `snippet.${language}` : 'snippet.md');
  const headerLabel = filename || language || 'markdown';

  return (
    <div
      data-slot="markdown-fenced-preview-block"
      data-view-mode={effectiveViewMode}
      data-streaming-incomplete={isStreamingIncomplete ? 'true' : undefined}
      className={cn(
        'overflow-hidden rounded-lg border border-border bg-card text-foreground [overflow-wrap:normal]',
        className,
      )}
    >
      {/* 一体化无缝透明微栏：与代码/预览正文共享同一 bg-card 纸面，零色差、零分割线、零厚重按钮 */}
      <div
        className={cn(
          'flex items-center justify-between gap-2 select-none',
          compact ? 'px-3 pt-2 pb-0.5' : 'px-3.5 pt-2.5 pb-1',
        )}
      >
        <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground/85">
          <FileTypeColorIcon
            filePath={resolvedIconPath}
            size={14}
            className="shrink-0"
            aria-hidden="true"
          />
          <span className="truncate font-mono text-muted-foreground">
            {headerLabel}
          </span>
          <span className="shrink-0 font-mono text-muted-foreground/65 tabular">
            · {t('codeBlock.lineCount', { count: lineCount })}
          </span>
          {isStreamingIncomplete ? (
            <span
              data-slot="code-block-streaming-badge"
              className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-emphasis"
            >
              <span
                aria-hidden="true"
                className="size-1.5 rounded-full bg-primary dot-running"
              />
              <span>{t('codeBlock.generating')}</span>
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {!isStreamingIncomplete ? (
            <div className="mr-1 inline-flex items-center gap-1 text-[11px]">
              <button
                type="button"
                data-slot="markdown-fence-tab-source"
                onClick={() => setViewMode('source')}
                className={cn(
                  'rounded px-1 py-0.5 tx-fast cursor-pointer',
                  effectiveViewMode === 'source'
                    ? 'font-medium text-emphasis'
                    : 'text-muted-foreground hover:text-foreground',
                )}
                aria-pressed={effectiveViewMode === 'source'}
              >
                {t('codeBlock.viewSource')}
              </button>
              <span className="text-border" aria-hidden="true">/</span>
              <button
                type="button"
                data-slot="markdown-fence-tab-preview"
                onClick={() => setViewMode('preview')}
                className={cn(
                  'rounded px-1 py-0.5 tx-fast cursor-pointer',
                  effectiveViewMode === 'preview'
                    ? 'font-medium text-emphasis'
                    : 'text-muted-foreground hover:text-foreground',
                )}
                aria-pressed={effectiveViewMode === 'preview'}
              >
                {t('codeBlock.viewPreview')}
              </button>
            </div>
          ) : null}

          {effectiveViewMode === 'source' ? (
            <button
              type="button"
              onClick={handleToggleWrap}
              aria-label={effectiveWrap ? t('codeBlock.disableWrap') : t('codeBlock.enableWrap')}
              title={effectiveWrap ? t('codeBlock.disableWrap') : t('codeBlock.enableWrap')}
              aria-pressed={effectiveWrap}
              className={cn(
                'inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] tx-fast cursor-pointer hover:bg-muted/60',
                effectiveWrap
                  ? 'font-medium text-emphasis'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <WrapText className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span className="hidden sm:inline">{t('codeBlock.wrapLines')}</span>
            </button>
          ) : null}

          <button
            type="button"
            data-slot="markdown-fence-copy-button"
            onClick={() => void handleCopy()}
            className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-muted/60 hover:text-foreground"
            aria-label={t('codeBlock.copyMarkdown')}
            title={copied ? t('actions.copied') : t('codeBlock.copyMarkdown')}
          >
            {copied ? (
              <>
                <Check className="size-3.5 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
                <span className="text-emphasis">{t('actions.copied')}</span>
              </>
            ) : (
              <>
                <Copy className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>{t('actions.copy')}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {effectiveViewMode === 'preview' ? (
        <div
          role="region"
          data-slot="markdown-fenced-preview-body"
          aria-label={t('codeBlock.markdownPreviewLabel')}
          className={cn(
            'border-t border-border/50 px-4 py-3 select-text',
            unboundedPreview ? undefined : 'max-h-[480px] overflow-y-auto verdor-code-scroll-cap',
          )}
        >
          {renderPreview(code)}
        </div>
      ) : (
        <CodeBlock
          code={code}
          language={language ?? 'markdown'}
          filename={filename}
          hideHeader
          surface="card"
          wrapLines={effectiveWrap}
          startLine={startLine}
          highlightLines={highlightLines}
          isStreamingIncomplete={isStreamingIncomplete}
          compact={compact}
          scrollableMaxHeight={scrollableMaxHeight}
          scrollableLineThreshold={scrollableLineThreshold}
          collapseThreshold={collapseThreshold}
          onQuoteLines={onQuoteLines}
          className="rounded-none border-0"
        />
      )}
    </div>
  );
});

// ==============================
// 私有行数统计辅助（与 CodeBlock 保持 100% 同口径）
// ==============================

function countCodeLines(code: string): number {
  const normalized = code.replace(/\r\n/g, '\n');
  const split = normalized.split('\n');
  if (split.length > 1 && split[split.length - 1] === '') {
    split.pop();
  }
  return split.length;
}
