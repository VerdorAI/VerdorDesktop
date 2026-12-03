import * as React from 'react';
import { AtSign, ChevronsRight, Copy } from 'lucide-react';
import { Streamdown } from 'streamdown';
import { CodeBlock } from '@/components/common/CodeBlock';
import { DiffViewer } from '@/components/common/DiffViewer';
import { FileTypeColorIcon } from '@/components/icons';
import {
  STREAMDOWN_COMPONENTS,
  STREAMDOWN_CONTROLS,
  STREAMDOWN_PLUGINS,
  STREAMDOWN_REHYPE_PLUGINS,
  STREAMDOWN_TRANSLATIONS,
} from '@/features/chat-timeline/markdownConfig';
import { useUiStore, type RightPaneState } from '@/stores/ui.store';
import { fileDiffKey, useWorkspaceStore } from '@/stores/workspace.store';
import { cn } from '@/lib/utils';
import { getFilePreviewKind, useWorkspaceFile } from './filePreview';

const button = 'rounded px-1.5 py-1 hover:bg-accent disabled:opacity-40';

const FILE_PREVIEW_COMPONENTS: typeof STREAMDOWN_COMPONENTS = {
  ...STREAMDOWN_COMPONENTS,
  img: ({ alt }) =>
    alt ? (
      <span className="inline-flex items-center rounded-md border border-border bg-muted/40 px-2 py-0.5 text-xs text-muted-foreground">
        [图片: {alt}]
      </span>
    ) : null,
};

interface FilePreviewSheetProps {
  root: string;
  path: string;
  paneIdx: 0 | 1;
  mode: RightPaneState['fsViewMode'];
  hasDiff: boolean;
  staged: boolean;
  onQuote: () => void;
}

export function FilePreviewSheet({ root, path, paneIdx, mode, hasDiff, staged, onQuote }: FilePreviewSheetProps) {
  const kind = getFilePreviewKind(path);
  const canRender = kind !== 'source';
  const currentMode = mode === 'diff' && !hasDiff || mode === 'render' && !canRender ? 'source' : mode;
  const image = kind === 'image' || kind === 'svg';
  const { preview, unsupported, error, appending, loadNext } = useWorkspaceFile(root, currentMode !== 'diff' ? path : null, image);
  const diff = useWorkspaceStore((state) => state.fileDiffCache[fileDiffKey(root, path, staged)]);
  const [diffError, setDiffError] = React.useState<string | null>(null);
  const [actualSize, setActualSize] = React.useState(false);
  const [dimensions, setDimensions] = React.useState('');
  const ui = useUiStore.getState;

  React.useEffect(() => {
    if (!root || currentMode !== 'diff' || diff) return;
    let cancelled = false;
    void useWorkspaceStore.getState().loadFileDiff(root, path, staged).catch((err: unknown) => {
      if (!cancelled) setDiffError(String(err));
    });
    return () => { cancelled = true; };
  }, [root, path, staged, currentMode, diff]);

  return (
    <div data-slot="right-files-sheet" className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-1 border-b border-border px-2 text-xs">
        <FileTypeColorIcon filePath={path} size={15} className="shrink-0" />
        <div title={path} className="min-w-20 flex-1 truncate font-mono">{path.split('/').join(' › ')}</div>
        {([['source', '源码', true], ['diff', 'Diff', hasDiff], ['render', '渲染', canRender]] as const)
          .map(([value, label, enabled]) => (
            <button key={value} type="button" aria-pressed={currentMode === value} disabled={!enabled}
              className={cn(button, currentMode === value && 'bg-accent text-foreground')}
              onClick={() => ui().setPaneFsViewMode(paneIdx, value)}>{label}</button>
          ))}
        <button type="button" className={button} title="@引用" aria-label="@引用" onClick={onQuote}><AtSign className="size-3.5" /></button>
        <button type="button" className={button} title="复制路径" aria-label="复制路径"
          onClick={() => void navigator.clipboard.writeText(path).then(() => ui().pushToast('已复制路径'), () => ui().pushToast('复制路径失败', 'error'))}><Copy className="size-3.5" /></button>
        <button type="button" className={button} title="收起预览" aria-label="收起预览"
          onClick={() => ui().collapsePaneSheet(paneIdx)}><ChevronsRight className="size-4" /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto select-text">
        {currentMode === 'diff' ? (
          diffError ? <p role="alert" className="p-3 text-sm text-destructive">{diffError}</p>
            : !diff ? <p className="p-3 text-sm text-muted-foreground">正在读取差异…</p>
            : diff.isBinary ? <p className="p-3 text-sm">不支持的文件属性 · 二进制文件</p>
            : <><DiffViewer filePath={path} diff={diff.unifiedDiff} hideHeader />
              {diff.truncated && <p className="p-3 text-xs text-muted-foreground">差异已截断</p>}</>
        ) : (
          <>
            {error && <p role="alert" className="p-3 text-sm text-destructive">{error}</p>}
            {!preview && !error && <p className="p-3 text-sm text-muted-foreground">
              {unsupported ? '当前 Daemon 仅支持路径补全。升级后可预览文件。' : '正在读取文件…'}
            </p>}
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
            ) : currentMode === 'render' && kind === 'markdown' ? (
              <Streamdown
                mode="static"
                controls={STREAMDOWN_CONTROLS}
                plugins={STREAMDOWN_PLUGINS}
                translations={STREAMDOWN_TRANSLATIONS}
                rehypePlugins={STREAMDOWN_REHYPE_PLUGINS}
                components={FILE_PREVIEW_COMPONENTS}
                className="verdor-markdown p-4 text-[14px] leading-[1.68] text-foreground"
              >
                {preview.textContent}
              </Streamdown>
            ) : (
              <CodeBlock code={preview.textContent} filename={path} hideFilename defaultExpanded
                className="rounded-none border-0"
                onQuoteLines={(startLine, endLine, snippet) => {
                  useWorkspaceStore.getState().enqueueComposerQuote({
                    filePath: path, startLine, endLine, snippet, label: `${path}:L${startLine}–L${endLine}`, kind: 'code',
                  });
                  ui().pushToast('已引用所选代码行');
                }} />
            ))}
            {preview?.truncated && !preview.isBinary && <button type="button" className="m-3 rounded border border-border px-3 py-1.5 text-xs hover:bg-accent"
              disabled={appending} onClick={() => void loadNext()}>
              {appending ? '正在读取…' : '继续加载后续 256 KiB'}
            </button>}
          </>
        )}
      </div>
    </div>
  );
}
