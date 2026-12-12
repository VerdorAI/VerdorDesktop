import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import { AtSign, ChevronsRight, Copy, SlidersHorizontal } from 'lucide-react';
import { CodeBlock } from '@/components/common/CodeBlock';
import { DiffViewer } from '@/components/common/DiffViewer';
import { FileTypeColorIcon } from '@/components/icons';
import {
  DocumentTocPopover,
  VerdorMarkdown,
  type MarkdownDocumentMeta,
  type MarkdownReadingScale,
  type MarkdownTypographyPreset,
  type TocHeading,
} from '@/components/markdown';
import { cn } from '@/lib/utils';
import { useUiStore, type RightPaneState } from '@/stores/ui.store';
import { fileDiffKey, useWorkspaceStore } from '@/stores/workspace.store';
import { dirnameExternalPath } from '@/stores/workspace/pathResolver';
import { FileLoadError } from '../FileLoadError';
import { SheetContentLoading } from '../SheetContentLoading';
import { useSheetExpandPhaseContext } from '../sheetExpandPhase';
import { getFilePreviewKind, useWorkspaceFile } from './filePreview';

const button = 'rounded px-1.5 py-1 hover:bg-accent disabled:opacity-40';

/** {@link FilePreviewSheet} 右侧文件精读浮层属性契约。 */
interface FilePreviewSheetProps {
  /** 工作区物理根目录；外部只读文件固定传 `EXTERNAL_WORKSPACE_ROOT`。 */
  root: string;
  /** 相对工作区根路径或规范化外部文件路径。 */
  path: string;
  /** 是否为仓库外外部临时只读文件（禁用 Diff、展示外部只读标记并隔离目录监听）。 */
  isExternal?: boolean;
  paneIdx: 0 | 1;
  mode: RightPaneState['fsViewMode'];
  hasDiff: boolean;
  staged: boolean;
  onQuote: () => void;
  /** 宽屏内嵌直显态隐藏覆盖型「收起预览」按钮。 */
  hideCollapseButton?: boolean;
}

/** `[Renderer]` 右侧栏多模态文件精读 Sheet（支持源码高亮、Git Diff、Markdown 与安全图片预览）。 */
export function FilePreviewSheet({
  root,
  path,
  isExternal = false,
  paneIdx,
  mode,
  hasDiff,
  staged,
  onQuote,
  hideCollapseButton = false,
}: FilePreviewSheetProps) {
  const { contentReady } = useSheetExpandPhaseContext();
  const kind = getFilePreviewKind(path);
  const canRender = kind !== 'source';
  const effectiveHasDiff = !isExternal && hasDiff;
  const currentMode = (mode === 'diff' && !effectiveHasDiff) || (mode === 'render' && !canRender) ? 'source' : mode;
  const image = kind === 'image' || kind === 'svg';
  const isMarkdownRender = currentMode === 'render' && kind === 'markdown';
  const loadingVariant = currentMode === 'diff' ? 'diff' : isMarkdownRender ? 'document' : 'code';

  const { preview, unsupported, error, appending, loadNext, retry } = useWorkspaceFile(
    root,
    currentMode !== 'diff' ? path : null,
    image,
    isExternal,
  );
  const diff = useWorkspaceStore((state) =>
    isExternal ? undefined : state.fileDiffCache[fileDiffKey(root, path, staged)],
  );
  const [diffAttempt, setDiffAttempt] = React.useState(0);
  const [diffError, setDiffError] = React.useState<string | null>(null);
  const [actualSize, setActualSize] = React.useState(false);
  const [dimensions, setDimensions] = React.useState('');
  const docKey = `${root}::${path}`;
  const [docMetaState, setDocMetaState] = React.useState<{
    readonly key: string;
    readonly meta: MarkdownDocumentMeta;
  }>({
    key: docKey,
    meta: { frontmatter: null, headings: [] },
  });
  const docMeta = React.useMemo<MarkdownDocumentMeta>(
    () => (docMetaState.key === docKey ? docMetaState.meta : { frontmatter: null, headings: [] }),
    [docMetaState, docKey],
  );
  const [activeHeadingState, setActiveHeadingState] = React.useState<{
    readonly key: string;
    readonly id: string | null;
  }>({ key: docKey, id: null });
  const activeHeadingId = activeHeadingState.key === docKey ? activeHeadingState.id : null;
  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const ui = useUiStore.getState;

  const handleDocumentMetaChange = React.useCallback(
    (meta: MarkdownDocumentMeta) => {
      setDocMetaState({ key: docKey, meta });
    },
    [docKey],
  );

  // 长文精读滚动时同步高亮当前阅读章节（rAF 节流）；Sheet 展开动画期间暂缓绑定避免无谓 DOM 查询
  React.useEffect(() => {
    if (!contentReady || !isMarkdownRender || docMeta.headings.length === 0) return;
    const container = scrollContainerRef.current;
    if (!container) return;

    let rafId: number | null = null;
    const updateActiveHeading = () => {
      rafId = null;
      const containerTop = container.getBoundingClientRect().top;
      let currentId: string | null = docMeta.headings[0]?.id ?? null;
      for (const heading of docMeta.headings) {
        const el = container.querySelector<HTMLElement>(`[id="${CSS.escape(heading.id)}"]`);
        if (!el) continue;
        if (el.getBoundingClientRect().top - containerTop <= 48) {
          currentId = heading.id;
        } else {
          break;
        }
      }
      setActiveHeadingState((prev) =>
        prev.key === docKey && prev.id === currentId ? prev : { key: docKey, id: currentId },
      );
    };

    const handleScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(updateActiveHeading);
    };

    container.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      container.removeEventListener('scroll', handleScroll);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [contentReady, isMarkdownRender, docMeta.headings, docKey]);

  React.useEffect(() => {
    setDiffError(null);
    if (!root || isExternal || currentMode !== 'diff' || diff) return;
    let cancelled = false;
    void useWorkspaceStore.getState().loadFileDiff(root, path, staged).catch((err: unknown) => {
      if (!cancelled) setDiffError(String(err));
    });
    return () => { cancelled = true; };
  }, [root, path, staged, isExternal, currentMode, diff, diffAttempt]);

  const handleSelectHeading = React.useCallback((heading: TocHeading) => {
    setActiveHeadingState({ key: docKey, id: heading.id });
    const container = scrollContainerRef.current;
    const target = container
      ? container.querySelector<HTMLElement>(`[id="${CSS.escape(heading.id)}"]`)
      : document.getElementById(heading.id);
    if (!target) return;
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    target.classList.remove('verdor-md-heading-highlight');
    // 触发短暂聚焦高亮
    void target.offsetWidth;
    target.classList.add('verdor-md-heading-highlight');
  }, [docKey]);

  const handleQuoteCodeLines = React.useCallback(
    (startLine: number, endLine: number, snippet: string) => {
      useWorkspaceStore.getState().enqueueComposerQuote({
        filePath: path,
        startLine,
        endLine,
        snippet,
        label: `${path}:L${startLine}–L${endLine}`,
        kind: 'code',
      });
      ui().pushToast('已引用所选代码行');
    },
    [path, ui],
  );

  // Markdown 渲染态围栏内部行号并非整份 .md 绝对行号，诚实标注为代码片段引用
  const handleQuoteMarkdownCodeLines = React.useCallback(
    (startLine: number, endLine: number, snippet: string) => {
      useWorkspaceStore.getState().enqueueComposerQuote({
        filePath: path,
        startLine,
        endLine,
        snippet,
        label: `${path}（代码片段 L${startLine}–L${endLine}）`,
        kind: 'code',
      });
      ui().pushToast('已引用代码片段');
    },
    [path, ui],
  );

  const displayPath = isExternal ? preview?.resolvedPath || path : path;
  const baseDir = React.useMemo(
    () => (isExternal ? dirnameExternalPath(displayPath) : dirnamePosix(path)),
    [displayPath, isExternal, path],
  );
  const pathTitle =
    isExternal && preview?.resolvedPath && preview.resolvedPath !== path
      ? `${preview.resolvedPath}（源路径：${path}）`
      : displayPath;

  return (
    <div data-slot="right-files-sheet" className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-1 border-b border-border px-2 text-xs">
        <FileTypeColorIcon filePath={path} size={15} className="shrink-0" />
        {isExternal ? (
          <span
            data-slot="file-preview-external-badge"
            className="shrink-0 rounded border border-border/80 bg-muted px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground"
          >
            外部 · 只读
          </span>
        ) : null}
        <div title={pathTitle} className="min-w-20 flex-1 truncate font-mono text-[length:var(--code-font-size)]">
          {isExternal ? displayPath : path.split('/').join(' › ')}
        </div>
        {([['source', '源码', true], ['diff', 'Diff', effectiveHasDiff], ['render', '渲染', canRender]] as const)
          .map(([value, label, enabled]) => (
            <button key={value} type="button" data-slot="file-preview-mode-btn" data-mode={value} aria-pressed={currentMode === value} disabled={!enabled}
              className={cn(button, currentMode === value && 'bg-accent text-foreground')}
              onClick={() => ui().setPaneFsViewMode(paneIdx, value)}>{label}</button>
          ))}
        {isMarkdownRender ? (
          <>
            <DocumentTocPopover
              headings={docMeta.headings}
              activeHeadingId={activeHeadingId}
              onSelectHeading={handleSelectHeading}
            />
            <ReaderTypographyPopover />
          </>
        ) : null}
        <button type="button" className={button} title="@引用" aria-label="@引用" onClick={onQuote}><AtSign className="size-3.5" /></button>
        <button type="button" className={button} title="复制路径" aria-label="复制路径"
          onClick={() => void navigator.clipboard.writeText(displayPath).then(() => ui().pushToast('已复制路径'), () => ui().pushToast('复制路径失败', 'error'))}><Copy className="size-3.5" /></button>
        {!hideCollapseButton ? (
          <button type="button" className={button} title="收起预览" aria-label="收起预览"
            onClick={() => ui().collapsePaneSheet(paneIdx)}><ChevronsRight className="size-4" /></button>
        ) : null}
      </div>
      <div ref={scrollContainerRef} className="min-h-0 flex-1 overflow-auto select-text">
        {!contentReady ? (
          <SheetContentLoading
            variant={loadingVariant}
            label={currentMode === 'diff' ? '正在读取差异…' : '正在读取文件…'}
          />
        ) : currentMode === 'diff' ? (
          diffError !== null && !diff ? <FileLoadError operation="diff" message={diffError} onRetry={() => setDiffAttempt((id) => id + 1)} />
            : !diff ? <SheetContentLoading variant="diff" label="正在读取差异…" />
            : diff.isBinary ? <p className="p-3 text-sm">不支持的文件属性 · 二进制文件</p>
            : <><DiffViewer filePath={path} diff={diff.unifiedDiff} hideHeader />
              {diff.truncated && <p className="p-3 text-xs text-muted-foreground">差异已截断</p>}</>
        ) : (
          <>
            {error && !error.append && <FileLoadError operation="preview" message={error.message} onRetry={retry} />}
            {!preview && !error && (
              unsupported ? (
                <p className="p-3 text-sm text-muted-foreground">
                  当前服务版本仅支持路径补全，升级后可预览文件。
                </p>
              ) : (
                <SheetContentLoading variant={loadingVariant} label="正在读取文件…" />
              )
            )}
            {preview && (image && currentMode === 'render' && preview.binaryObjectUrl ? (
              <div className="flex min-h-full flex-col">
                <div className="flex items-center justify-end gap-2 px-3 py-2 text-xs text-muted-foreground">
                  <span>{dimensions} · {preview.totalBytes.toLocaleString()} B</span>
                  <button type="button" className={button} onClick={() => setActualSize((prev) => !prev)}>
                    {actualSize ? '适应窗口' : '1:1'}
                  </button>
                </div>
                <div className="flex min-h-48 flex-1 items-center justify-center overflow-auto p-4 bg-[repeating-conic-gradient(var(--muted)_0%_25%,transparent_0%_50%)] bg-[length:18px_18px]">
                  <img alt={path} src={preview.binaryObjectUrl} className={actualSize ? 'max-w-none' : 'max-h-[70vh] max-w-full object-contain'}
                    onLoad={({ currentTarget: img }) => setDimensions(`${img.naturalWidth} × ${img.naturalHeight}`)} />
                </div>
              </div>
            ) : preview.isBinary ? (
              <dl className="space-y-1 p-4 text-sm">
                <dt>不支持的文件属性</dt>
                <dd className="text-muted-foreground">{preview.detectedMime} · {preview.totalBytes.toLocaleString()} B</dd>
                {preview.truncated && <dd className="text-muted-foreground">文件超过预览大小上限</dd>}
                {preview.binaryObjectUrl && <dd><button className={button} type="button"
                  onClick={() => ui().setPaneFsViewMode(paneIdx, 'render')}>查看图片</button></dd>}
              </dl>
            ) : isMarkdownRender ? (
              <VerdorMarkdown
                key={docKey}
                profile="file-reader"
                content={preview.textContent}
                workspaceRoot={isExternal ? undefined : root}
                baseDir={baseDir}
                onDocumentMetaChange={handleDocumentMetaChange}
                onQuoteCodeLines={handleQuoteMarkdownCodeLines}
                className="p-5"
              />
            ) : (
              <CodeBlock code={preview.textContent} filename={path} hideFilename defaultExpanded
                className="rounded-none border-0"
                onQuoteLines={handleQuoteCodeLines} />
            ))}
            {error?.append && <FileLoadError operation="append" message={error.message} onRetry={retry} />}
            {!error && preview?.truncated && !preview.isBinary && <button type="button" className="m-3 rounded border border-border px-3 py-1.5 text-xs hover:bg-accent"
              disabled={appending} onClick={() => void loadNext()}>
              {appending ? '正在读取…' : '继续加载后续 256 KiB'}
            </button>}
          </>
        )}
      </div>
    </div>
  );
}

// ==============================
// 私有阅读排版快捷浮层与路径辅助
// ==============================

const PRESET_OPTIONS: ReadonlyArray<{ readonly value: MarkdownTypographyPreset; readonly label: string }> = [
  { value: 'crisp', label: '清朗现代' },
  { value: 'editorial', label: '纸墨书卷' },
  { value: 'compact', label: '紧凑工程' },
];

const SCALE_OPTIONS: ReadonlyArray<{ readonly value: MarkdownReadingScale; readonly label: string }> = [
  { value: 'sm', label: '紧凑' },
  { value: 'md', label: '标准' },
  { value: 'lg', label: '舒展' },
];

function ReaderTypographyPopover() {
  const [open, setOpen] = React.useState(false);
  const countedRef = React.useRef(false);

  const preset = useUiStore((s) => s.markdownPreset);
  const setPreset = useUiStore((s) => s.setMarkdownPreset);
  const scale = useUiStore((s) => s.markdownScale);
  const setScale = useUiStore((s) => s.setMarkdownScale);
  const codeWrap = useUiStore((s) => s.codeWrap);
  const setCodeWrap = useUiStore((s) => s.setCodeWrap);

  const syncOpenCount = React.useCallback((nextOpen: boolean) => {
    if (nextOpen && !countedRef.current) {
      countedRef.current = true;
      useUiStore.getState().adjustPopoverOpenCount(1);
    } else if (!nextOpen && countedRef.current) {
      countedRef.current = false;
      useUiStore.getState().adjustPopoverOpenCount(-1);
    }
  }, []);

  React.useEffect(() => {
    return () => {
      if (countedRef.current) {
        countedRef.current = false;
        useUiStore.getState().adjustPopoverOpenCount(-1);
      }
    };
  }, []);

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        syncOpenCount(next);
      }}
    >
      <Popover.Trigger
        type="button"
        title="排版偏好"
        aria-label="排版偏好"
        data-slot="reader-typography-trigger"
        className={cn(button, open && 'bg-accent text-foreground')}
      >
        <SlidersHorizontal className="size-3.5" strokeWidth={1.75} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={6} className="z-[var(--z-popover)]">
          <Popover.Popup
            data-slot="reader-typography-popover"
            className="w-64 space-y-3 rounded-xl border border-popover-border bg-popover p-3 text-popover-foreground shadow-lg outline-none"
          >
            <div className="space-y-1.5">
              <div className="text-[11.5px] font-medium text-muted-foreground">排版风格</div>
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-0.5">
                {PRESET_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setPreset(opt.value)}
                    className={cn(
                      'rounded-md py-1 text-[11.5px] tx-fast cursor-pointer',
                      preset === opt.value
                        ? 'bg-card font-medium text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11.5px] font-medium text-muted-foreground">阅读字号</div>
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-0.5">
                {SCALE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setScale(opt.value)}
                    className={cn(
                      'rounded-md py-1 text-[11.5px] tx-fast cursor-pointer',
                      scale === opt.value
                        ? 'bg-card font-medium text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-2.5">
              <span className="text-[12px] text-foreground">代码自动换行</span>
              <button
                type="button"
                role="switch"
                aria-checked={codeWrap}
                aria-label="代码自动换行"
                onClick={() => setCodeWrap(!codeWrap)}
                className={cn(
                  'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border p-0.5 tx-fast cursor-pointer',
                  codeWrap ? 'border-primary bg-primary' : 'border-input bg-muted',
                )}
              >
                <span
                  className={cn(
                    'block size-3.5 rounded-full bg-card shadow-xs transition-transform duration-150',
                    codeWrap ? 'translate-x-4' : 'translate-x-0',
                  )}
                />
              </button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function dirnamePosix(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx <= 0 ? '' : normalized.slice(0, idx);
}
