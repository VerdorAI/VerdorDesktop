import * as React from 'react';
import { Check, Copy, FileCode2, PanelRightOpen } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import type { FileLinkTarget } from './linkRouter';

export const FILE_PREVIEW_MAX_LINES = 400;
export const FILE_PREVIEW_MAX_CHARS = 40_000;
export const FILE_PREVIEW_MAX_LINE_CHARS = 2_000;
export const FILE_PREVIEW_CONTEXT_BEFORE_LINES = 120;

export const FILE_PREVIEW_CACHE_TTL_MS = 15_000;
export const FILE_PREVIEW_CACHE_MAX_ENTRIES = 64;
export const FILE_PREVIEW_CACHE_MAX_BYTES = 1024 * 1024; // 1 MiB

export interface SlicedFileLine {
  readonly lineNumber: number;
  readonly text: string;
  readonly truncated: boolean;
  readonly highlighted: boolean;
}

export interface FilePreviewWindow {
  readonly lines: readonly SlicedFileLine[];
  readonly startLine: number;
  readonly endLine: number;
  readonly totalLines: number;
  readonly totalChars: number;
  readonly truncatedByLines: boolean;
  readonly truncatedByChars: boolean;
  readonly targetLine?: number;
  readonly highlightEndLine?: number;
}

/**
 * Slices raw file text into the design/0015 §3 preview window:
 * - Max 400 lines per window
 * - Max 40,000 total characters
 * - Individual lines truncated at 2,000 characters
 * - Preserves 120 lines of leading context before `targetLine`
 */
export function sliceFilePreviewWindow(
  content: string,
  targetLine?: number,
  endLine?: number,
): FilePreviewWindow {
  const normalized = content.replace(/\r\n/g, '\n');
  const rawLines = normalized.split('\n');
  if (rawLines.length > 1 && rawLines[rawLines.length - 1] === '') {
    rawLines.pop();
  }
  const totalLines = rawLines.length;

  const validTarget =
    typeof targetLine === 'number' && Number.isFinite(targetLine) && targetLine >= 1
      ? Math.min(Math.floor(targetLine), Math.max(1, totalLines))
      : undefined;
  const validEnd =
    validTarget !== undefined &&
    typeof endLine === 'number' &&
    Number.isFinite(endLine) &&
    endLine >= validTarget
      ? Math.min(Math.floor(endLine), Math.max(1, totalLines))
      : validTarget;

  const startIndex =
    validTarget !== undefined
      ? Math.max(0, validTarget - 1 - FILE_PREVIEW_CONTEXT_BEFORE_LINES)
      : 0;
  const maxEndIndex = Math.min(totalLines, startIndex + FILE_PREVIEW_MAX_LINES);
  const truncatedByLines = maxEndIndex < totalLines || startIndex > 0;

  const lines: SlicedFileLine[] = [];
  let totalChars = 0;
  let truncatedByChars = false;

  for (let idx = startIndex; idx < maxEndIndex; idx++) {
    const rawLine = rawLines[idx] ?? '';
    const lineTruncated = rawLine.length > FILE_PREVIEW_MAX_LINE_CHARS;
    const text = lineTruncated
      ? `${rawLine.slice(0, FILE_PREVIEW_MAX_LINE_CHARS - 1)}…`
      : rawLine;

    const lineCost = text.length + (lines.length > 0 ? 1 : 0);
    if (totalChars + lineCost > FILE_PREVIEW_CACHE_MAX_BYTES) {
      truncatedByChars = true;
      break;
    }

    if (totalChars + lineCost > FILE_PREVIEW_MAX_CHARS) {
      const remaining = FILE_PREVIEW_MAX_CHARS - totalChars - (lines.length > 0 ? 1 : 0);
      if (lines.length === 0 && remaining > 1) {
        const clipped = `${text.slice(0, remaining - 1)}…`;
        const lineNumber = idx + 1;
        lines.push({
          lineNumber,
          text: clipped,
          truncated: true,
          highlighted:
            validTarget !== undefined &&
            validEnd !== undefined &&
            lineNumber >= validTarget &&
            lineNumber <= validEnd,
        });
        totalChars += clipped.length;
      }
      truncatedByChars = true;
      break;
    }

    const lineNumber = idx + 1;
    lines.push({
      lineNumber,
      text,
      truncated: lineTruncated,
      highlighted:
        validTarget !== undefined &&
        validEnd !== undefined &&
        lineNumber >= validTarget &&
        lineNumber <= validEnd,
    });
    totalChars += lineCost;
  }

  const firstLineNumber = lines[0]?.lineNumber ?? startIndex + 1;
  const lastLineNumber = lines[lines.length - 1]?.lineNumber ?? firstLineNumber;

  return {
    lines,
    startLine: firstLineNumber,
    endLine: lastLineNumber,
    totalLines,
    totalChars,
    truncatedByLines,
    truncatedByChars,
    ...(validTarget !== undefined ? { targetLine: validTarget } : {}),
    ...(validEnd !== undefined ? { highlightEndLine: validEnd } : {}),
  };
}

export interface FileSnippetReadParams {
  readonly workspaceRoot: string;
  readonly filePath: string;
  readonly startLine?: number;
  readonly endLine?: number;
}

export interface FileSnippetResult {
  readonly filePath: string;
  readonly content: string;
  readonly language?: string;
  readonly sourceKind: 'workspace_rpc' | 'session_context' | 'custom';
}

/**
 * Abstract file snippet provider.
 * Default implementation reads from active session timeline tool outputs/patches and any
 * registered custom reader callback; designed for zero-change cutover once `plan/0006`
 * lands `WorkspaceService.ReadWorkspaceFile`.
 */
export interface FileSnippetSource {
  readFileSnippet(params: FileSnippetReadParams): Promise<FileSnippetResult | null>;
}

interface CachedFileSnippetEntry {
  readonly key: string;
  readonly result: FileSnippetResult | null;
  readonly bytes: number;
  readonly expiresAt: number;
}

/**
 * 15s TTL / 64 entries / 1 MiB LRU cache for local file HoverCard snippets (design/0015 §3).
 */
export class FileSnippetCache {
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly map = new Map<string, CachedFileSnippetEntry>();
  private totalBytes = 0;

  constructor(
    options: {
      ttlMs?: number;
      maxEntries?: number;
      maxBytes?: number;
    } = {},
  ) {
    this.ttlMs = options.ttlMs ?? FILE_PREVIEW_CACHE_TTL_MS;
    this.maxEntries = options.maxEntries ?? FILE_PREVIEW_CACHE_MAX_ENTRIES;
    this.maxBytes = options.maxBytes ?? FILE_PREVIEW_CACHE_MAX_BYTES;
  }

  public get size(): number {
    return this.map.size;
  }

  public get byteSize(): number {
    return this.totalBytes;
  }

  public get(key: string, now = Date.now()): FileSnippetResult | null | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (now >= entry.expiresAt) {
      this.delete(key);
      return undefined;
    }
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.result;
  }

  public set(key: string, result: FileSnippetResult | null, now = Date.now()): void {
    this.delete(key);
    const bytes = result ? result.content.length * 2 : 64;
    if (bytes > this.maxBytes) {
      return;
    }
    const entry: CachedFileSnippetEntry = {
      key,
      result,
      bytes,
      expiresAt: now + this.ttlMs,
    };
    this.map.set(key, entry);
    this.totalBytes += bytes;
    this.evictIfNeeded(now);
  }

  public delete(key: string): void {
    const existing = this.map.get(key);
    if (!existing) return;
    this.map.delete(key);
    this.totalBytes = Math.max(0, this.totalBytes - existing.bytes);
  }

  public clear(): void {
    this.map.clear();
    this.totalBytes = 0;
  }

  private evictIfNeeded(now: number): void {
    for (const [k, entry] of Array.from(this.map.entries())) {
      if (now >= entry.expiresAt) {
        this.delete(k);
      }
    }
    while (this.map.size > this.maxEntries || this.totalBytes > this.maxBytes) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      this.delete(oldestKey);
    }
  }
}

export const defaultFileSnippetCache = new FileSnippetCache();

function inferLanguageFromPath(filePath: string): string | undefined {
  const ext = filePath.split('.').pop()?.toLowerCase();
  if (!ext || ext === filePath.toLowerCase()) return undefined;
  const map: Record<string, string> = {
    ts: 'typescript',
    tsx: 'tsx',
    js: 'javascript',
    jsx: 'jsx',
    go: 'go',
    rs: 'rust',
    py: 'python',
    md: 'markdown',
    json: 'json',
    css: 'css',
    html: 'html',
    yml: 'yaml',
    yaml: 'yaml',
    sh: 'bash',
    proto: 'protobuf',
  };
  return map[ext] ?? ext;
}

function normalizePathForCompare(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

function pathsMatch(candidatePath: string, targetPath: string): boolean {
  const a = normalizePathForCompare(candidatePath);
  const b = normalizePathForCompare(targetPath);
  if (!a || !b) return false;
  return a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
}

/**
 * Extracts best-effort file content from active session tool-call history (read/write/edit
 * outputs & patches) until `plan/0006` introduces `WorkspaceService.ReadWorkspaceFile`.
 */
function readSnippetFromSessionContext(filePath: string): FileSnippetResult | null {
  const { view } = useSessionStore.getState();
  const items = view.items;

  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item.kind !== 'tool_call') continue;

    let inputPath = '';
    let inputContent = '';
    if (item.inputJson) {
      try {
        const parsed = JSON.parse(item.inputJson) as Record<string, unknown>;
        const rawPath =
          parsed.file_path ?? parsed.filePath ?? parsed.path ?? parsed.target_file ?? '';
        if (typeof rawPath === 'string') {
          inputPath = rawPath;
        }
        const rawContent = parsed.content ?? parsed.new_string ?? parsed.Replacement ?? '';
        if (typeof rawContent === 'string') {
          inputContent = rawContent;
        }
      } catch {
        // Ignore malformed streaming JSON
      }
    }

    const candidatePath = inputPath || item.activity?.target || '';
    if (!candidatePath || !pathsMatch(candidatePath, filePath)) {
      continue;
    }

    const body = item.output?.trim() ? item.output : inputContent;
    if (body) {
      return {
        filePath,
        content: body,
        language: inferLanguageFromPath(filePath),
        sourceKind: 'session_context',
      };
    }
  }

  return null;
}

/**
 * Default FileSnippetSource bridging session/workspace patch context and ready to swap
 * cleanly to `WorkspaceService.ReadWorkspaceFile` when `plan/0006` lands.
 */
export const defaultSessionFileSnippetSource: FileSnippetSource = {
  async readFileSnippet(params) {
    return readSnippetFromSessionContext(params.filePath);
  },
};

let activeFileSnippetSource: FileSnippetSource = defaultSessionFileSnippetSource;

export function setFileSnippetSource(source: FileSnippetSource): void {
  activeFileSnippetSource = source;
}

export function getFileSnippetSource(): FileSnippetSource {
  return activeFileSnippetSource;
}

export function formatFileReference(target: FileLinkTarget): string {
  if (target.startLine === undefined) return target.filePath;
  if (target.endLine !== undefined && target.endLine !== target.startLine) {
    return `${target.filePath}:${target.startLine}-${target.endLine}`;
  }
  return `${target.filePath}:${target.startLine}`;
}

export interface FileHoverCardProps {
  readonly target: FileLinkTarget;
  readonly workspaceRoot?: string;
  readonly snippetSource?: FileSnippetSource;
  readonly cache?: FileSnippetCache;
  readonly onOpenInRightSide?: (filePath: string) => void;
  readonly className?: string;
}

/**
 * Local workspace file snippet HoverCard (`w-[min(540px,42vw)] max-h-[min(400px,48vh)]`)
 * with line-range highlighting, auto-centered scroll on mount, and Right Side open action.
 */
export function FileHoverCard({
  target,
  workspaceRoot,
  snippetSource,
  cache = defaultFileSnippetCache,
  onOpenInRightSide,
  className,
}: FileHoverCardProps) {
  const storeWorkspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);
  const gitStatus = useWorkspaceStore((s) => s.gitStatus);
  const resolvedRoot = workspaceRoot ?? storeWorkspaceRoot;
  const source = snippetSource ?? activeFileSnippetSource;

  const [snippet, setSnippet] = React.useState<FileSnippetResult | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [copied, setCopied] = React.useState(false);

  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const targetRowRef = React.useRef<HTMLTableRowElement | null>(null);

  const fileRefText = formatFileReference(target);

  React.useEffect(() => {
    let cancelled = false;
    const cacheKey = `${resolvedRoot}\n${target.filePath}`;
    const cached = cache.get(cacheKey);
    if (cached !== undefined) {
      setSnippet(cached);
      setLoading(false);
      return;
    }

    setLoading(true);
    void source
      .readFileSnippet({
        workspaceRoot: resolvedRoot,
        filePath: target.filePath,
        startLine: target.startLine,
        endLine: target.endLine,
      })
      .then((res) => {
        if (cancelled) return;
        cache.set(cacheKey, res);
        setSnippet(res);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setSnippet(null);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [resolvedRoot, target.filePath, target.startLine, target.endLine, source, cache]);

  const previewWindow = React.useMemo(() => {
    if (!snippet) return null;
    return sliceFilePreviewWindow(snippet.content, target.startLine, target.endLine);
  }, [snippet, target.startLine, target.endLine]);

  // Auto-center scroll on highlighted target line after mount / window update
  React.useEffect(() => {
    const container = scrollContainerRef.current;
    const row = targetRowRef.current;
    if (!container || !row) return;

    if (typeof row.scrollIntoView === 'function') {
      row.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
      return;
    }

    const rowTop = row.offsetTop;
    const rowHeight = row.offsetHeight || 20;
    container.scrollTop = Math.max(0, rowTop - container.clientHeight / 2 + rowHeight / 2);
  }, [previewWindow?.targetLine, previewWindow?.startLine]);

  const gitChange = React.useMemo(() => {
    if (!gitStatus?.changes) return null;
    return gitStatus.changes.find((change) => pathsMatch(change.path, target.filePath)) ?? null;
  }, [gitStatus, target.filePath]);

  const handleOpenRightSide = React.useCallback(() => {
    if (onOpenInRightSide) {
      onOpenInRightSide(target.filePath);
      return;
    }
    useWorkspaceStore.getState().openRightSideForFile(target.filePath);
  }, [onOpenInRightSide, target.filePath]);

  const handleCopyPathRef = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(fileRefText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard may be unavailable in headless tests
    }
  }, [fileRefText]);

  return (
    <div
      data-slot="file-hover-card"
      className={cn(
        'flex w-[min(540px,42vw)] max-h-[min(400px,48vh)] flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-[var(--shadow-menu)]',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/45 px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <FileCode2 className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
          <span
            className="truncate font-mono text-[12px] font-medium text-foreground"
            title={fileRefText}
          >
            {target.filePath}
          </span>
          {target.startLine !== undefined ? (
            <span className="shrink-0 rounded bg-secondary px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground tabular">
              L{target.startLine}
              {target.endLine && target.endLine !== target.startLine ? `-L${target.endLine}` : ''}
            </span>
          ) : null}
          {gitChange ? (
            <span className="shrink-0 rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10px] text-primary">
              {gitChange.status}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void handleCopyPathRef()}
            className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            title="复制路径引用"
          >
            {copied ? (
              <>
                <Check className="size-3 text-primary" strokeWidth={1.75} />
                <span className="text-primary">已复制</span>
              </>
            ) : (
              <>
                <Copy className="size-3" strokeWidth={1.75} />
                <span>复制路径引用</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={handleOpenRightSide}
            data-open-diff="true"
            className="inline-flex h-6 items-center gap-1 rounded-md bg-secondary px-2 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
            title="在 Right Side 打开"
          >
            <PanelRightOpen className="size-3" strokeWidth={1.75} />
            <span>在 Right Side 打开</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="px-3 py-4 text-[12px] text-muted-foreground">正在读取代码片段…</div>
      ) : previewWindow && previewWindow.lines.length > 0 ? (
        <>
          <div
            ref={scrollContainerRef}
            data-slot="file-hover-scroll"
            className="min-h-0 flex-1 overflow-auto py-1.5 font-mono text-[12px] leading-[1.6]"
          >
            <table className="w-full border-collapse">
              <tbody>
                {previewWindow.lines.map((line) => {
                  const isTargetRow = previewWindow.targetLine === line.lineNumber;
                  return (
                    <tr
                      key={line.lineNumber}
                      ref={isTargetRow ? targetRowRef : undefined}
                      data-line-number={line.lineNumber}
                      data-highlighted={line.highlighted ? 'true' : undefined}
                      className={cn(
                        line.highlighted
                          ? 'bg-primary/14'
                          : 'hover:bg-muted/35',
                      )}
                    >
                      <td
                        aria-hidden="true"
                        className={cn(
                          'w-[1%] min-w-[3.4ch] select-none px-2.5 text-right align-top text-[11px] tabular',
                          line.highlighted
                            ? 'font-medium text-primary'
                            : 'text-muted-foreground/65',
                        )}
                      >
                        {line.lineNumber}
                      </td>
                      <td className="px-2.5 align-top whitespace-pre text-foreground">
                        {line.text.length > 0 ? line.text : ' '}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-border/70 bg-muted/30 px-3 py-1 text-[11px] text-muted-foreground tabular">
            <span>
              第 {previewWindow.startLine}–{previewWindow.endLine} 行 / 共 {previewWindow.totalLines}{' '}
              行
            </span>
            {snippet?.language ? <span className="font-mono">{snippet.language}</span> : null}
          </div>
        </>
      ) : (
        <div className="space-y-1.5 px-3 py-3 text-[12px] text-muted-foreground">
          <p className="text-foreground/90">当前会话缓存中暂无该文件的完整正文快照。</p>
          <p className="text-[11.5px] text-muted-foreground">
            点击右上角「在 Right Side 打开」可在工作区文件面板直接浏览与高亮定位。
          </p>
        </div>
      )}
    </div>
  );
}
