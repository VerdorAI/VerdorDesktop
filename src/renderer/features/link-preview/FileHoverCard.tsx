import * as React from 'react';
import type { SupportedLanguages } from '@pierre/diffs';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Eye,
  FileCode2,
  FileDiff,
  FileText,
  Loader2,
  PanelRightOpen,
  RefreshCw,
  WrapText,
} from 'lucide-react';
import {
  PierreBoundary,
  PierreFile,
  PierrePatch,
  canRenderPierre,
  usePierreOptions,
} from '@/components/common/pierreDiffConfig';
import { MountLabel } from '@/components/common/MountLabel';
import { VerdorMarkdown } from '@/components/markdown';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { getFilePreviewKind } from '@/features/right-side/files/filePreview';
import { cn } from '@/lib/utils';
import { formatProjectPathDisplay, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { sanitizeWorkspaceRpcRoot } from '@/stores/workspace/helpers';
import { dirnameExternalPath } from '@/stores/workspace/pathResolver';
import {
  classifySnippetReadError,
  closeDanglingMarkdownFences,
  defaultFileSnippetCache,
  formatFileReference,
  getFileSnippetSource,
  pathsMatch,
  resolveSnippetReadTarget,
  sliceFilePreviewWindow,
  type FileSnippetCache,
  type FileSnippetFailureReason,
  type FileSnippetOutcome,
  type FileSnippetResult,
  type FileSnippetSource,
  type FileSnippetUnavailable,
  type SliceFilePreviewOptions,
} from './fileSnippetCache';
import {
  buildFocusedDiffHunks,
  computeMarkdownDiffBlocks,
  type FocusedDiffHunk,
  type ToolEditChangeSet,
} from './editDiffModel';
import type { FileLinkTarget } from './linkRouter';

// ==============================
// 重导出文件切片、缓存与数据源接口
// ==============================

export {
  FILE_PREVIEW_CACHE_MAX_BYTES,
  FILE_PREVIEW_CACHE_MAX_ENTRIES,
  FILE_PREVIEW_CACHE_TTL_MS,
  FILE_PREVIEW_CONTEXT_BEFORE_LINES,
  FILE_PREVIEW_MAX_CHARS,
  FILE_PREVIEW_MAX_LINES,
  FILE_PREVIEW_MAX_LINE_CHARS,
  FileSnippetCache,
  classifySnippetReadError,
  closeDanglingMarkdownFences,
  defaultFileSnippetCache,
  defaultSessionFileSnippetSource,
  formatFileReference,
  getFileSnippetSource,
  readSnippetOutcomeFromSource,
  setFileSnippetSource,
  sliceFilePreviewWindow,
  type FilePreviewWindow,
  type FileSnippetFailureReason,
  type FileSnippetOutcome,
  type FileSnippetReadParams,
  type FileSnippetResult,
  type FileSnippetSource,
  type FileSnippetUnavailable,
  type SliceFilePreviewOptions,
  type SlicedFileLine,
} from './fileSnippetCache';

// ==============================
// 导出文件预览卡片组件属性
// ==============================

/**
 * {@link FileHoverCard} 本地工作区文件与 Diff 悬浮预览卡片的输入属性。
 */
export interface FileHoverCardProps {
  /** 解析后的目标文件路径与可选行号范围。 */
  readonly target: FileLinkTarget;
  /** 可选统一补丁（Unified Diff）文本；传入非空字符串时切换为 Diff 渲染模式。 */
  readonly patch?: string;
  /** 可选结构化编辑变更集（适配 `edit_file` / `Edits` / `write_file` 等工具调用），自动定位 Diff 与 Markdown 变更块。 */
  readonly editChangeSet?: ToolEditChangeSet;
  /** 可选覆盖当前工作区根目录；省略时从 {@link useWorkspaceStore} 读取。 */
  readonly workspaceRoot?: string;
  /** 可选当前文档所在基准目录（用于消解相对外部或工作区文件路径）。 */
  readonly baseDir?: string;
  /** 可选自定义文件片段数据源；省略时使用 {@link getFileSnippetSource} 全局活跃源。 */
  readonly snippetSource?: FileSnippetSource;
  /**
   * 覆盖默认的 15s / 64 / 1MiB 片段缓存实例。
   *
   * @defaultValue {@link defaultFileSnippetCache}
   */
  readonly cache?: FileSnippetCache;
  /** 可选受控自动换行状态；省略时默认绑定 `useUiStore.codeWrap`。 */
  readonly codeWrap?: boolean;
  /**
   * 点击卡片顶栏自动换行按钮时是否同步全局 `useUiStore.toggleCodeWrap`。
   * 设为 `false` 时仅在当前卡片内局部覆写换行模式。
   *
   * @defaultValue `true`
   */
  readonly syncGlobalWrap?: boolean;
  /** 可选受控自动换行变更回调（传入时优先回调外部状态而非修改全局 Store）。 */
  readonly onCodeWrapChange?: (wrap: boolean) => void;
  /** 是否以只读惰性态渲染（用于右键菜单内嵌预览）。 @defaultValue `false` */
  readonly inert?: boolean;
  /** 点击「在 Right Side 打开」时的回调；省略时自动调用 `useWorkspaceStore.getState().openRightSideForFile`。 */
  readonly onOpenInRightSide?: (filePath: string) => void;
  /** 追加至卡片根容器的自定义 CSS 类名。 */
  readonly className?: string;
}

// ==============================
// 私有高亮样式与补丁归一化辅助
// ==============================

function buildHighlightUnsafeCss(
  themeType: 'dark' | 'light',
  highlightStart?: number,
  highlightEnd?: number,
): string {
  const baseCss = `
    :host {
      --diffs-bg: var(--background);
    }
  `;
  if (highlightStart === undefined || highlightStart < 1) {
    return baseCss;
  }
  const end = Math.max(highlightStart, highlightEnd ?? highlightStart);
  const mixPct = themeType === 'dark' ? '16%' : '10%';
  const bg = `color-mix(in srgb, var(--verdor-lapis) ${mixPct}, transparent)`;
  const selectors: string[] = [];
  const capEnd = Math.min(end, highlightStart + 40);
  for (let ln = highlightStart; ln <= capEnd; ln++) {
    selectors.push(`[data-line="${ln}"]`);
  }
  return `
    ${baseCss}
    ${selectors.join(', ')} {
      background: ${bg} !important;
      box-shadow: inset 3px 0 0 var(--verdor-lapis);
    }
  `;
}

function extractPatchLines(patch: string): readonly string[] {
  return patch.replace(/\r\n/g, '\n').split('\n');
}

function extractFileBaseName(filePath: string): string {
  const parts = filePath.replace(/\\/g, '/').split('/');
  return parts[parts.length - 1] || filePath;
}

function getUnavailableCopy(
  reason: FileSnippetFailureReason,
  isExternalTarget: boolean,
): { readonly title: string; readonly detail: string; readonly allowRetry: boolean } {
  switch (reason) {
    case 'binary':
      return {
        title: '该文件为二进制文件，暂不支持悬浮文本预览。',
        detail: '可点击右上角「在侧栏打开」查看详情。',
        allowRetry: false,
      };
    case 'not_found':
      return {
        title: '未找到该文件，可能已移动或删除。',
        detail: '请确认路径是否有效，或点击右上角「在侧栏打开」核对。',
        allowRetry: true,
      };
    case 'is_directory':
      return {
        title: '目标是一个文件夹，暂不支持直接按文件预览。',
        detail: '可点击右上角「在侧栏打开」在文件树中定位。',
        allowRetry: false,
      };
    case 'permission_denied':
      return {
        title: '暂无权限读取该文件内容。',
        detail: '请检查文件访问权限，或点击右上角「在侧栏打开」查看详情。',
        allowRetry: false,
      };
    case 'too_large':
      return {
        title: '文件体积超出悬浮预览上限。',
        detail: '点击右上角「在侧栏打开」可在工作区面板分段浏览。',
        allowRetry: false,
      };
    case 'unimplemented':
      return {
        title: isExternalTarget
          ? '暂无法预览该外部文件内容。'
          : '当前服务版本暂不支持直接读取该文件预览。',
        detail: '可点击右上角「在侧栏打开」查看详情。',
        allowRetry: false,
      };
    case 'outside_workspace':
      return {
        title: isExternalTarget
          ? '暂无法预览该外部文件内容。'
          : '暂无法直接读取该路径内容。',
        detail: '该路径未落在当前工作区范围内，可点击右上角「在侧栏打开」查看详情。',
        allowRetry: false,
      };
    case 'transient_error':
    default:
      return {
        title: '暂时无法加载该文件内容。',
        detail: '可能是服务短暂繁忙或文件尚未就绪，可重试读取或点击右上角「在侧栏打开」。',
        allowRetry: true,
      };
  }
}

// ==============================
// 导出本地文件与 Diff 悬浮预览组件
// ==============================

/**
 * `[Renderer]` 本地工作区文件、Markdown 文档与 Diff 悬浮预览卡片（`w-[min(540px,42vw)] max-h-[min(400px,48vh)]`）。
 *
 * @remarks
 * - **Markdown 直出渲染**：`.md` / `.mdx` 非 Diff 预览直接复用 {@link VerdorMarkdown}（`file-hover` Profile），
 *   不展示原始源码，隐藏无意义的换行按钮并禁止内部嵌套二级 HoverCard；
 * - **引擎复用**：普通代码文件与 Diff 补丁严格复用 `@pierre/diffs/react` 的 `<File>` 与 `<PatchDiff>`（通过
 *   `components/common/pierreDiffConfig.tsx` 注入纸墨双主题），无 ShadowDOM 环境下平滑回退至轻量代码视图；
 * - **实时自动换行**：源码与 Diff 模式顶栏提供自动换行切换按钮（`wrap` / `scroll`），默认绑定 `useUiStore.codeWrap` 与
 *   `toggleCodeWrap`，并支持通过 `syncGlobalWrap={false}` 或 `codeWrap` / `onCodeWrapChange` 局部覆写；
 * - **行号高亮与居中定位**：预览窗口默认上限 `1,000` 行 / `100,000` 字符；当 `target.startLine` 存在时保留前置 120 行上下文并高亮目标行区间；
 * - **Hook 顺序合规**：全部 React Hook 均声明在组件顶层，无条件执行（遵循 `incidents/0004`）。
 */
export function FileHoverCard({
  target,
  patch,
  editChangeSet,
  workspaceRoot,
  baseDir,
  snippetSource,
  cache = defaultFileSnippetCache,
  codeWrap: controlledWrap,
  syncGlobalWrap = true,
  onCodeWrapChange,
  inert = false,
  onOpenInRightSide,
  className,
}: FileHoverCardProps) {
  const storeWorkspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);
  const gitStatus = useWorkspaceStore((s) => s.gitStatus);
  const currentSession = useSessionStore((s) => s.view.session);
  const projectsById = useProjectStore((s) => s.projectsById);
  const resolvedTheme = useUiStore((s) => s.resolvedTheme);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const storeCodeWrap = useUiStore((s) => s.codeWrap);
  const toggleGlobalCodeWrap = useUiStore((s) => s.toggleCodeWrap);

  const resolvedRoot =
    sanitizeWorkspaceRpcRoot(workspaceRoot) || sanitizeWorkspaceRpcRoot(storeWorkspaceRoot);
  const source = snippetSource ?? getFileSnippetSource();
  const hasRawPatch = Boolean(patch && patch.trim().length > 0);
  const hasEditChangeSet = Boolean(
    editChangeSet && (editChangeSet.rawPatch || editChangeSet.replacements.length > 0),
  );
  const hasEditDiff = hasRawPatch || hasEditChangeSet;
  const isMarkdownFile = getFilePreviewKind(target.filePath) === 'markdown';
  const [mdDiffViewMode, setMdDiffViewMode] = React.useState<'rendered' | 'source'>('rendered');
  const [activeChangeIndex, setActiveChangeIndex] = React.useState(0);
  const isMarkdownDiffPreferred = hasEditDiff && isMarkdownFile && mdDiffViewMode === 'rendered';
  const isMarkdownRender = !hasEditDiff && isMarkdownFile;
  const needsFileSnippet =
    !hasEditDiff || isMarkdownFile || editChangeSet?.kind === 'replacements';
  const resolvedSnippetTarget = React.useMemo(
    () => resolveSnippetReadTarget(resolvedRoot, target.filePath, baseDir),
    [resolvedRoot, target.filePath, baseDir],
  );
  const isExternalTarget = resolvedSnippetTarget?.kind === 'external';
  const cacheKey = React.useMemo(() => {
    if (resolvedSnippetTarget?.kind === 'workspace') {
      // 裸链接可能命中兄弟仓库，不能让显式项目链接复用该回退结果。
      const scope = target.filePath === resolvedSnippetTarget.relativePath ? '' : 'qualified\n';
      return `${scope}${resolvedSnippetTarget.workspaceRoot}\n${resolvedSnippetTarget.relativePath}`;
    }
    if (resolvedSnippetTarget?.kind === 'external') {
      return `external\n${resolvedSnippetTarget.externalPath}`;
    }
    return `${resolvedRoot}\n${target.filePath}`;
  }, [resolvedRoot, resolvedSnippetTarget, target.filePath]);

  const [snippet, setSnippet] = React.useState<FileSnippetResult | null>(() => {
    if (!needsFileSnippet) return null;
    return cache.get(cacheKey) ?? null;
  });
  const [failure, setFailure] = React.useState<FileSnippetUnavailable | null>(null);
  const [loading, setLoading] = React.useState(() => {
    if (!needsFileSnippet) return false;
    return cache.get(cacheKey) === undefined;
  });
  const [retryNonce, setRetryNonce] = React.useState(0);
  const [copied, setCopied] = React.useState(false);
  const [localWrapOverride, setLocalWrapOverride] = React.useState<boolean | null>(null);

  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const targetRowRef = React.useRef<HTMLTableRowElement | null>(null);
  const diffScrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const diffStopNodesRef = React.useRef<Map<number, HTMLDivElement>>(new Map());
  const hasUserNavigatedRef = React.useRef(false);
  const copiedTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // 切换预览文件时重置 Markdown Diff 视图模式与当前聚焦变更序号
  React.useEffect(() => {
    setMdDiffViewMode('rendered');
    setActiveChangeIndex(0);
    hasUserNavigatedRef.current = false;
  }, [target.filePath]);

  React.useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  // 当全局或外部受控 codeWrap 变更时重置局部覆盖，确保与外部状态同步
  React.useEffect(() => {
    setLocalWrapOverride(null);
  }, [storeCodeWrap, controlledWrap]);

  const effectiveWrap =
    controlledWrap !== undefined
      ? controlledWrap
      : localWrapOverride !== null
        ? localWrapOverride
        : storeCodeWrap;

  const overflowMode: 'wrap' | 'scroll' = effectiveWrap ? 'wrap' : 'scroll';

  const effectiveDisplayTarget =
    snippet?.resolvedPath ||
    (resolvedSnippetTarget?.kind === 'external' ? resolvedSnippetTarget.externalPath : target.filePath);
  const pathDisplay = React.useMemo(
    () => formatProjectPathDisplay(effectiveDisplayTarget, currentSession, projectsById),
    [currentSession, projectsById, effectiveDisplayTarget],
  );
  const fileRefText = formatFileReference({
    ...target,
    filePath: pathDisplay.fullPath || effectiveDisplayTarget,
  });

  React.useEffect(() => {
    if (!needsFileSnippet) {
      setLoading(false);
      setFailure(null);
      return;
    }

    let cancelled = false;
    const cached = cache.get(cacheKey);
    if (cached !== undefined) {
      setSnippet(cached);
      setFailure(null);
      setLoading(false);
      return;
    }

    setSnippet(null);
    setFailure(null);
    setLoading(true);
    void cache
      .load(cacheKey, source, {
        workspaceRoot: resolvedRoot,
        filePath: target.filePath,
        baseDir,
        startLine: target.startLine,
        endLine: target.endLine,
      })
      .then((outcome: FileSnippetOutcome) => {
        if (cancelled) return;
        if (outcome.kind === 'ok') {
          setSnippet(outcome.snippet);
          setFailure(null);
        } else {
          setSnippet(null);
          setFailure(outcome);
        }
        setLoading(false);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setSnippet(null);
        setFailure(classifySnippetReadError(error));
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    needsFileSnippet,
    cacheKey,
    resolvedRoot,
    target.filePath,
    baseDir,
    target.startLine,
    target.endLine,
    source,
    cache,
    retryNonce,
  ]);

  const focusedHunks = React.useMemo<FocusedDiffHunk[]>(
    () =>
      hasEditDiff
        ? buildFocusedDiffHunks({
            filePath: target.filePath,
            patch,
            editChangeSet,
            currentFileContent: snippet?.content,
          })
        : [],
    [hasEditDiff, target.filePath, patch, editChangeSet, snippet?.content],
  );

  const markdownDiffPlan = React.useMemo(() => {
    if (!isMarkdownDiffPreferred || !snippet?.content) return null;
    return computeMarkdownDiffBlocks({
      markdownContent: snippet.content,
      hunks: focusedHunks,
      editChangeSet,
    });
  }, [isMarkdownDiffPreferred, snippet?.content, focusedHunks, editChangeSet]);

  const useRenderedMarkdownDiff =
    isMarkdownDiffPreferred && Boolean(markdownDiffPlan && markdownDiffPlan.items.length > 0);
  // 若已有可即时渲染的 focusedHunks，绝不因后台补全 Markdown 全文而遮挡为 loading 态；
  // 仅当既无 hunk 也无全文时才显示加载提示。
  const isWaitingMarkdownDiff =
    isMarkdownDiffPreferred &&
    !useRenderedMarkdownDiff &&
    focusedHunks.length === 0 &&
    loading &&
    !snippet;

  const activeStops = React.useMemo(() => {
    if (useRenderedMarkdownDiff && markdownDiffPlan && markdownDiffPlan.stops.length > 0) {
      return markdownDiffPlan.stops.map((stop) => ({
        index: stop.index,
        label: stop.label,
      }));
    }
    return focusedHunks.map((hunk) => ({
      index: hunk.index,
      label: hunk.label,
    }));
  }, [useRenderedMarkdownDiff, markdownDiffPlan, focusedHunks]);

  const activeStopsCount = activeStops.length;
  const clampedChangeIndex =
    activeStopsCount > 0 ? Math.min(activeChangeIndex, activeStopsCount - 1) : 0;

  React.useEffect(() => {
    if (activeChangeIndex !== clampedChangeIndex) {
      setActiveChangeIndex(clampedChangeIndex);
    }
  }, [activeChangeIndex, clampedChangeIndex]);

  // 变更视图打开或切换上/下一处时，精准滚动卡片内部容器定位至目标变更块/Hunk
  React.useEffect(() => {
    if (!hasEditDiff || activeStopsCount === 0) return;
    const container = diffScrollContainerRef.current;
    const node = diffStopNodesRef.current.get(clampedChangeIndex);
    if (!container || !node) return;
    const smooth = hasUserNavigatedRef.current && resolvedMotionMode === 'full';
    const containerRect = container.getBoundingClientRect?.();
    const nodeRect = node.getBoundingClientRect?.();
    if (containerRect && nodeRect && containerRect.height > 0) {
      const targetTop = Math.max(0, container.scrollTop + (nodeRect.top - containerRect.top) - 8);
      if (typeof container.scrollTo === 'function') {
        container.scrollTo({ top: targetTop, behavior: smooth ? 'smooth' : 'instant' });
      } else {
        container.scrollTop = targetTop;
      }
      return;
    }
    if (typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({
        block: 'nearest',
        behavior: (smooth ? 'smooth' : 'instant') as ScrollBehavior,
      });
    }
  }, [
    hasEditDiff,
    activeStopsCount,
    clampedChangeIndex,
    useRenderedMarkdownDiff,
    resolvedMotionMode,
  ]);

  const previewWindow = React.useMemo(() => {
    if (hasEditDiff || !snippet) return null;
    return sliceFilePreviewWindow(
      snippet.content,
      target.startLine,
      target.endLine,
      isMarkdownRender ? { preserveFromStartWithinMaxLines: true } : undefined,
    );
  }, [hasEditDiff, snippet, target.startLine, target.endLine, isMarkdownRender]);

  const renderedMarkdown = React.useMemo(() => {
    if (!isMarkdownRender || !previewWindow || previewWindow.lines.length === 0) return '';
    return closeDanglingMarkdownFences(previewWindow.lines.map((line) => line.text).join('\n'));
  }, [isMarkdownRender, previewWindow]);

  const markdownPathContext = React.useMemo(() => {
    if (!isMarkdownFile) return null;
    const resolved = resolveSnippetReadTarget(
      resolvedRoot,
      snippet?.resolvedPath || snippet?.filePath || target.filePath,
      baseDir,
    );
    if (!resolved) return null;
    if (resolved.kind === 'external') {
      return {
        workspaceRoot: undefined,
        baseDir: dirnameExternalPath(snippet?.resolvedPath || resolved.externalPath),
      };
    }
    const slashIdx = resolved.relativePath.lastIndexOf('/');
    return {
      workspaceRoot: resolved.workspaceRoot,
      baseDir: slashIdx >= 0 ? resolved.relativePath.slice(0, slashIdx) : '',
    };
  }, [isMarkdownFile, resolvedRoot, snippet?.resolvedPath, snippet?.filePath, target.filePath, baseDir]);

  // 挂载及窗口更新后，自动将高亮目标行滚动居中（降级表格视图场景）
  React.useEffect(() => {
    if (isMarkdownRender) return;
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
  }, [isMarkdownRender, previewWindow?.targetLine, previewWindow?.startLine]);

  const gitChange = React.useMemo(() => {
    if (!gitStatus?.changes) return null;
    return gitStatus.changes.find((change) => pathsMatch(change.path, target.filePath)) ?? null;
  }, [gitStatus, target.filePath]);

  const relativeHighlightStart = React.useMemo(() => {
    if (isMarkdownRender || !previewWindow || previewWindow.targetLine === undefined) {
      return undefined;
    }
    return Math.max(1, previewWindow.targetLine - previewWindow.startLine + 1);
  }, [isMarkdownRender, previewWindow]);

  const relativeHighlightEnd = React.useMemo(() => {
    if (isMarkdownRender || !previewWindow || previewWindow.highlightEndLine === undefined) {
      return relativeHighlightStart;
    }
    return Math.max(1, previewWindow.highlightEndLine - previewWindow.startLine + 1);
  }, [isMarkdownRender, previewWindow, relativeHighlightStart]);

  const highlightUnsafeCss = React.useMemo(
    () => buildHighlightUnsafeCss(resolvedTheme, relativeHighlightStart, relativeHighlightEnd),
    [resolvedTheme, relativeHighlightStart, relativeHighlightEnd],
  );

  const basePierreOptions = usePierreOptions(true, highlightUnsafeCss);

  const pierreFileModel = React.useMemo(() => {
    if (isMarkdownRender || !previewWindow || previewWindow.lines.length === 0) return null;
    return {
      name: extractFileBaseName(target.filePath),
      contents: previewWindow.lines.map((line) => line.text).join('\n'),
      lang: snippet?.language as SupportedLanguages | undefined,
    };
  }, [isMarkdownRender, previewWindow, target.filePath, snippet?.language]);

  const pierreFileOptions = React.useMemo(
    () => ({
      ...basePierreOptions,
      overflow: overflowMode,
    }),
    [basePierreOptions, overflowMode],
  );

  const pierreDiffOptions = React.useMemo(
    () => ({
      ...basePierreOptions,
      diffStyle: 'unified' as const,
      hunkSeparators: 'line-info' as const,
      overflow: overflowMode,
    }),
    [basePierreOptions, overflowMode],
  );

  const normalizedPatch = React.useMemo(() => {
    const raw = hasRawPatch ? patch : editChangeSet?.rawPatch;
    if (!raw) return '';
    const diffStart = raw.indexOf('diff --git ');
    return diffStart >= 0 ? raw.slice(diffStart) : raw;
  }, [hasRawPatch, patch, editChangeSet?.rawPatch]);

  const patchLines = React.useMemo(
    () => (hasEditDiff && normalizedPatch ? extractPatchLines(normalizedPatch) : []),
    [hasEditDiff, normalizedPatch],
  );

  const handlePrevChange = React.useCallback(() => {
    if (activeStopsCount <= 1) return;
    hasUserNavigatedRef.current = true;
    setActiveChangeIndex((prev) => (prev - 1 + activeStopsCount) % activeStopsCount);
  }, [activeStopsCount]);

  const handleNextChange = React.useCallback(() => {
    if (activeStopsCount <= 1) return;
    hasUserNavigatedRef.current = true;
    setActiveChangeIndex((prev) => (prev + 1) % activeStopsCount);
  }, [activeStopsCount]);

  const handleSelectChange = React.useCallback((index: number) => {
    hasUserNavigatedRef.current = true;
    setActiveChangeIndex(index);
  }, []);

  const handleToggleMdDiffMode = React.useCallback(() => {
    hasUserNavigatedRef.current = false;
    setMdDiffViewMode((prev) => (prev === 'rendered' ? 'source' : 'rendered'));
    setActiveChangeIndex(0);
  }, []);

  const setDiffStopRef = React.useCallback(
    (stopIndex: number, node: HTMLDivElement | null) => {
      if (node) {
        diffStopNodesRef.current.set(stopIndex, node);
      } else {
        diffStopNodesRef.current.delete(stopIndex);
      }
    },
    [],
  );

  const handleToggleWrap = React.useCallback(() => {
    const next = !effectiveWrap;
    if (onCodeWrapChange) {
      onCodeWrapChange(next);
      return;
    }
    if (syncGlobalWrap && controlledWrap === undefined) {
      toggleGlobalCodeWrap();
      return;
    }
    setLocalWrapOverride(next);
  }, [effectiveWrap, onCodeWrapChange, syncGlobalWrap, controlledWrap, toggleGlobalCodeWrap]);

  const handleOpenRightSide = React.useCallback(() => {
    if (onOpenInRightSide) {
      onOpenInRightSide(target.filePath);
      return;
    }
    if (hasEditDiff) {
      useWorkspaceStore.getState().openRightSideForDiff(target.filePath, 0, {
        baseDir,
        workspaceRoot: resolvedRoot,
      });
      return;
    }
    useWorkspaceStore.getState().openRightSideForFile(target.filePath, 0, {
      baseDir,
      workspaceRoot: resolvedRoot,
    });
  }, [onOpenInRightSide, hasEditDiff, target.filePath, baseDir, resolvedRoot]);

  const handleRetry = React.useCallback(() => {
    cache.delete(cacheKey);
    setRetryNonce((prev) => prev + 1);
  }, [cache, cacheKey]);

  const handleCopyPathRef = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(fileRefText);
      setCopied(true);
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = setTimeout(() => {
        copiedTimerRef.current = null;
        setCopied(false);
      }, 1600);
    } catch {
      // 无头浏览器或受限沙箱测试环境下忽略剪贴板权限拒绝
    }
  }, [fileRefText]);

  const pierreSupported = canRenderPierre();
  const wrapCellClass = effectiveWrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre';

  const fileFallbackView = previewWindow ? (
    <div
      ref={scrollContainerRef}
      data-slot="file-hover-scroll"
      data-overflow-mode={overflowMode}
      className={cn(
        'min-h-0 flex-1 overflow-auto py-1.5 font-mono text-[12px] leading-[1.6]',
        !inert && 'select-text',
      )}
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
                className={cn(line.highlighted ? 'bg-primary/14' : 'hover:bg-muted/35')}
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
                <td className={cn('px-2.5 align-top text-foreground', wrapCellClass)}>
                  {line.text.length > 0 ? line.text : ' '}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  ) : null;

  const renderPatchLinesBlock = (rawText: string) => {
    const lines = extractPatchLines(rawText);
    return (
      <div
        data-slot="file-hover-patch-lines"
        data-overflow-mode={overflowMode}
        className={cn(
          'py-1 font-mono text-[11.5px] leading-[1.6]',
          !inert && 'select-text',
        )}
      >
        {lines.map((line, idx) => {
          const isAdd = line.startsWith('+') && !line.startsWith('+++');
          const isDel = line.startsWith('-') && !line.startsWith('---');
          const isHunk = line.startsWith('@@');
          return (
            <div
              key={`${idx}-${line.slice(0, 12)}`}
              className={cn(
                'px-3',
                wrapCellClass,
                isAdd && 'bg-[var(--diff-add-bg)] text-[var(--diff-add-fg)]',
                isDel && 'bg-[var(--diff-del-bg)] text-[var(--diff-del-fg)]',
                isHunk && 'bg-muted/50 text-muted-foreground',
                !isAdd && !isDel && !isHunk && 'text-foreground/90',
              )}
            >
              {line.length > 0 ? line : ' '}
            </div>
          );
        })}
      </div>
    );
  };

  const patchFallbackView = (
    <div
      data-slot="file-hover-patch-scroll"
      data-overflow-mode={overflowMode}
      className={cn(
        'min-h-0 flex-1 overflow-auto py-1.5 font-mono text-[11.5px] leading-[1.6]',
        !inert && 'select-text',
      )}
    >
      {patchLines.map((line, idx) => {
        const isAdd = line.startsWith('+') && !line.startsWith('+++');
        const isDel = line.startsWith('-') && !line.startsWith('---');
        const isHunk = line.startsWith('@@');
        return (
          <div
            key={`${idx}-${line.slice(0, 12)}`}
            className={cn(
              'px-3',
              wrapCellClass,
              isAdd && 'bg-[var(--diff-add-bg)] text-[var(--diff-add-fg)]',
              isDel && 'bg-[var(--diff-del-bg)] text-[var(--diff-del-fg)]',
              isHunk && 'bg-muted/50 text-muted-foreground',
              !isAdd && !isDel && !isHunk && 'text-foreground/90',
            )}
          >
            {line.length > 0 ? line : ' '}
          </div>
        );
      })}
    </div>
  );

  const wrapModeLabel = effectiveWrap ? '自动换行' : '横向滚动';
  const showWrapToggle = !isMarkdownRender && !useRenderedMarkdownDiff && !isWaitingMarkdownDiff;
  const activeStopLabel = activeStops[clampedChangeIndex]?.label ?? '';
  const cardDataMode = hasEditDiff
    ? useRenderedMarkdownDiff
      ? 'markdown-diff'
      : 'diff'
    : isMarkdownRender
      ? 'markdown'
      : 'file';

  const diffNavigationFooter = (
    <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11px] text-muted-foreground tabular">
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate">
          {activeStopLabel
            ? useRenderedMarkdownDiff
              ? `Markdown 变更 · ${activeStopLabel}`
              : `代码变更 · ${activeStopLabel}`
            : useRenderedMarkdownDiff
              ? 'Markdown 变更'
              : '代码变更'}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {activeStopsCount > 1 ? (
          !inert ? (
            <div
              data-slot="file-hover-diff-nav"
              className="inline-flex items-center gap-0.5 rounded-md border border-border/70 bg-muted/45 px-1 py-0.5"
            >
              <button
                type="button"
                data-slot="file-hover-diff-prev"
                aria-label="上一处变更"
                title="上一处变更"
                onClick={handlePrevChange}
                className="inline-flex size-4 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <ChevronUp className="size-3" strokeWidth={1.75} />
              </button>
              <span
                data-slot="file-hover-diff-counter"
                className="px-1 font-mono text-[10.5px] font-medium text-foreground tabular"
              >
                {clampedChangeIndex + 1} / {activeStopsCount}
              </span>
              <button
                type="button"
                data-slot="file-hover-diff-next"
                aria-label="下一处变更"
                title="下一处变更"
                onClick={handleNextChange}
                className="inline-flex size-4 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <ChevronDown className="size-3" strokeWidth={1.75} />
              </button>
            </div>
          ) : (
            <span data-slot="file-hover-diff-counter" className="font-mono text-[10.5px]">
              共 {activeStopsCount} 处变更
            </span>
          )
        ) : null}
        <span className="shrink-0">
          {useRenderedMarkdownDiff ? '渲染变更' : wrapModeLabel}
        </span>
      </div>
    </div>
  );

  return (
    <div
      data-slot="file-hover-card"
      data-mode={cardDataMode}
      data-code-wrap={showWrapToggle ? overflowMode : undefined}
      data-inert={inert ? 'true' : undefined}
      inert={inert || undefined}
      className={cn(
        'popover-glass flex w-[min(540px,42vw)] max-h-[min(400px,48vh)] flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-[var(--shadow-menu)] select-none',
        inert && 'pointer-events-none select-none',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className={cn(
              'inline-flex shrink-0 items-center justify-center',
              hasEditDiff ? 'text-primary' : 'text-lapis',
            )}
          >
            {hasEditDiff ? (
              <FileDiff className="size-3.5" strokeWidth={1.75} />
            ) : isMarkdownRender ? (
              <FileText className="size-3.5" strokeWidth={1.75} />
            ) : (
              <FileCode2 className="size-3.5" strokeWidth={1.75} />
            )}
          </span>
          <MountLabel alias={pathDisplay.mountAlias} />
          <span
            className="truncate font-mono text-[12px] font-medium text-foreground"
            aria-description={fileRefText}
          >
            {pathDisplay.displayPath || target.filePath}
          </span>
          {target.startLine !== undefined ? (
            <StatusMicroBadge tone="lapis" className="font-mono tabular">
              L{target.startLine}
              {target.endLine && target.endLine !== target.startLine ? `–L${target.endLine}` : ''}
            </StatusMicroBadge>
          ) : null}
          {isExternalTarget || snippet?.sourceKind === 'external_rpc' ? (
            <StatusMicroBadge tone="muted" data-slot="file-hover-external-badge">
              外部
            </StatusMicroBadge>
          ) : null}
          {gitChange ? (
            <StatusMicroBadge tone="primary" className="font-mono">
              {gitChange.status}
            </StatusMicroBadge>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {!inert ? (
            <>
              {hasEditDiff && isMarkdownFile ? (
                <button
                  type="button"
                  data-slot="file-hover-md-diff-mode"
                  aria-pressed={mdDiffViewMode === 'source'}
                  onClick={handleToggleMdDiffMode}
                  className={cn(
                    'inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium tx-fast cursor-pointer',
                    mdDiffViewMode === 'source'
                      ? 'bg-primary/14 text-primary'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                  title={
                    mdDiffViewMode === 'rendered'
                      ? '切换为源码变更对照'
                      : '切换为 Markdown 渲染变更'
                  }
                >
                  {mdDiffViewMode === 'rendered' ? (
                    <>
                      <Code2 className="size-3" strokeWidth={1.75} />
                      <span>源码</span>
                    </>
                  ) : (
                    <>
                      <Eye className="size-3" strokeWidth={1.75} />
                      <span>渲染</span>
                    </>
                  )}
                </button>
              ) : null}
              {showWrapToggle ? (
                <button
                  type="button"
                  data-slot="file-hover-wrap-toggle"
                  aria-pressed={effectiveWrap}
                  onClick={handleToggleWrap}
                  className={cn(
                    'inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium tx-fast cursor-pointer',
                    effectiveWrap
                      ? hasEditDiff
                        ? 'bg-primary/14 text-primary'
                        : 'bg-lapis/14 text-lapis'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                  title={
                    effectiveWrap
                      ? '当前：自动换行，点击切换横向滚动'
                      : '当前：横向滚动，点击开启自动换行'
                  }
                >
                  <WrapText className="size-3" strokeWidth={1.8} />
                  <span>{effectiveWrap ? '换行' : '不换行'}</span>
                </button>
              ) : null}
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
                    <span>复制</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleOpenRightSide}
                data-open-diff="true"
                className="inline-flex h-6 items-center gap-1 rounded-md bg-muted/75 px-2 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
                title={hasEditDiff ? '在侧栏审阅变更' : '在侧栏打开'}
              >
                <PanelRightOpen className="size-3" strokeWidth={1.75} />
                <span>{hasEditDiff ? '审阅变更' : '在侧栏打开'}</span>
              </button>
            </>
          ) : (
            <span className="text-[10.5px] text-muted-foreground">
              {hasEditDiff
                ? useRenderedMarkdownDiff
                  ? 'Markdown 变更'
                  : '代码变更'
                : isMarkdownRender
                  ? 'Markdown'
                  : wrapModeLabel}
            </span>
          )}
        </div>
      </div>

      {hasEditDiff ? (
        isWaitingMarkdownDiff ? (
          <div
            data-slot="file-hover-loading"
            className="flex items-center gap-2 px-3 py-4 text-[12px] text-muted-foreground"
          >
            <Loader2
              className="size-3.5 shrink-0 spin-slow text-muted-foreground"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span>正在定位文档变更块…</span>
          </div>
        ) : useRenderedMarkdownDiff && markdownDiffPlan ? (
          <>
            <div
              ref={diffScrollContainerRef}
              data-slot="file-hover-md-diff-scroll"
              className={cn(
                'mx-2 min-h-0 flex-1 space-y-2 overflow-auto rounded-lg bg-background/80 px-3 py-2.5',
                !inert && 'select-text',
              )}
            >
              {markdownDiffPlan.items.map((item) => {
                if (item.kind === 'omitted') {
                  return (
                    <div
                      key={item.key}
                      data-slot="file-hover-md-diff-omitted"
                      className="flex items-center gap-2 py-0.5 text-[10.5px] text-muted-foreground/75 select-none"
                    >
                      <span className="h-px flex-1 bg-border/60" aria-hidden="true" />
                      <span>省略 {item.omittedCount} 个未变更段落</span>
                      <span className="h-px flex-1 bg-border/60" aria-hidden="true" />
                    </div>
                  );
                }

                if (item.kind === 'deleted') {
                  const isActiveStop = item.stopIndex === clampedChangeIndex;
                  return (
                    <div
                      key={item.key}
                      ref={(node) => setDiffStopRef(item.stopIndex, node)}
                      data-slot="file-hover-md-diff-block"
                      data-diff-status="deleted"
                      data-stop-index={item.stopIndex}
                      data-active={isActiveStop ? 'true' : undefined}
                      onClick={!inert ? () => handleSelectChange(item.stopIndex) : undefined}
                      className={cn(
                        'rounded-md border-l-2 border-destructive bg-[var(--diff-del-bg)] px-2.5 py-2 text-[11.5px]',
                        isActiveStop && 'ring-1 ring-destructive/40',
                        !inert && 'cursor-pointer',
                      )}
                    >
                      <div className="mb-1 flex items-center justify-between gap-2 text-[10.5px] font-medium text-[var(--diff-del-fg)] select-none">
                        <span>已删除段落</span>
                        <span className="font-mono tabular">-{item.removed}</span>
                      </div>
                      <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-[1.55] text-[var(--diff-del-fg)]/90 line-through">
                        {item.markdown}
                      </pre>
                    </div>
                  );
                }

                const isChanged = item.status !== 'unchanged';
                const isActiveStop =
                  item.stopIndex !== undefined && item.stopIndex === clampedChangeIndex;
                return (
                  <div
                    key={item.key}
                    ref={
                      item.stopIndex !== undefined
                        ? (node) => setDiffStopRef(item.stopIndex!, node)
                        : undefined
                    }
                    data-slot="file-hover-md-diff-block"
                    data-diff-status={item.status}
                    data-stop-index={item.stopIndex}
                    data-active={isActiveStop ? 'true' : undefined}
                    onClick={
                      !inert && item.stopIndex !== undefined
                        ? () => handleSelectChange(item.stopIndex!)
                        : undefined
                    }
                    className={cn(
                      'rounded-md px-2.5 py-1.5',
                      item.status === 'unchanged' && 'opacity-70',
                      item.status === 'added' &&
                        'border-l-2 border-primary bg-[var(--diff-add-bg)]',
                      item.status === 'modified' &&
                        'border-l-2 border-amber bg-amber/10',
                      isActiveStop &&
                        (item.status === 'added'
                          ? 'ring-1 ring-primary/40'
                          : 'ring-1 ring-amber/45'),
                      !inert && isChanged && 'cursor-pointer',
                    )}
                  >
                    {isChanged ? (
                      <div className="mb-1 flex items-center justify-between gap-2 text-[10.5px] font-medium select-none">
                        <span
                          className={cn(
                            item.status === 'added' ? 'text-primary' : 'text-amber',
                          )}
                        >
                          {item.status === 'added' ? '新增区块' : '已修改区块'}
                        </span>
                        <span className="font-mono text-[10px] text-muted-foreground tabular">
                          {item.endLine > item.startLine
                            ? `L${item.startLine}–L${item.endLine}`
                            : `L${item.startLine}`}
                        </span>
                      </div>
                    ) : null}
                    <VerdorMarkdown
                      profile="file-hover"
                      content={closeDanglingMarkdownFences(item.block.raw)}
                      workspaceRoot={markdownPathContext?.workspaceRoot}
                      baseDir={markdownPathContext?.baseDir}
                    />
                  </div>
                );
              })}
            </div>
            {diffNavigationFooter}
          </>
        ) : focusedHunks.length > 0 ? (
          <>
            <div
              ref={diffScrollContainerRef}
              data-slot="file-hover-diff-scroll"
              data-overflow-mode={overflowMode}
              className="mx-2 min-h-0 flex-1 space-y-2 overflow-auto rounded-lg bg-background/80 p-1.5"
            >
              {focusedHunks.map((hunk) => {
                const isActiveHunk = hunk.index === clampedChangeIndex;
                const hunkFallback = renderPatchLinesBlock(hunk.patchText);
                return (
                  <div
                    key={`hunk-${hunk.index}-${hunk.newStart}-${hunk.added}-${hunk.removed}`}
                    ref={(node) => setDiffStopRef(hunk.index, node)}
                    data-slot="file-hover-diff-hunk"
                    data-hunk-index={hunk.index}
                    data-active={isActiveHunk ? 'true' : undefined}
                    onClick={!inert ? () => handleSelectChange(hunk.index) : undefined}
                    className={cn(
                      'overflow-hidden rounded-md border',
                      focusedHunks.length > 1 && isActiveHunk
                        ? 'border-primary/45 bg-background'
                        : 'border-border/50 bg-background/70',
                    )}
                  >
                    {focusedHunks.length > 1 ? (
                      <div
                        className={cn(
                          'flex items-center justify-between gap-2 border-b border-border/50 px-2.5 py-1 text-[10.5px] select-none',
                          isActiveHunk
                            ? 'bg-primary/10 text-foreground'
                            : 'bg-muted/35 text-muted-foreground',
                          !inert && 'cursor-pointer',
                        )}
                      >
                        <span className="font-mono font-medium tabular">
                          变更 {hunk.index + 1} · {hunk.label}
                        </span>
                        <span className="flex items-center gap-1.5 font-mono tabular">
                          {hunk.added > 0 ? (
                            <span className="text-[var(--diff-add-fg)]">+{hunk.added}</span>
                          ) : null}
                          {hunk.removed > 0 ? (
                            <span className="text-[var(--diff-del-fg)]">-{hunk.removed}</span>
                          ) : null}
                        </span>
                      </div>
                    ) : null}
                    {pierreSupported ? (
                      <div data-slot="file-hover-pierre-host" data-overflow-mode={overflowMode}>
                        <PierreBoundary
                          key={`patch-${target.filePath}-${hunk.index}-${overflowMode}`}
                          fallback={hunkFallback}
                        >
                          <React.Suspense fallback={hunkFallback}>
                            <PierrePatch
                              key={`pierre-patch-${resolvedTheme}-${overflowMode}-${hunk.index}`}
                              patch={hunk.patchText}
                              options={pierreDiffOptions}
                            />
                          </React.Suspense>
                        </PierreBoundary>
                      </div>
                    ) : (
                      hunkFallback
                    )}
                  </div>
                );
              })}
            </div>
            {diffNavigationFooter}
          </>
        ) : (
          <>
            {pierreSupported && normalizedPatch ? (
              <div
                data-slot="file-hover-pierre-host"
                data-overflow-mode={overflowMode}
                className="mx-2 min-h-0 flex-1 overflow-auto rounded-lg bg-background/80"
              >
                <PierreBoundary
                  key={`patch-${target.filePath}-${overflowMode}`}
                  fallback={patchFallbackView}
                >
                  <React.Suspense fallback={patchFallbackView}>
                    <PierrePatch
                      key={`pierre-patch-${resolvedTheme}-${overflowMode}`}
                      patch={normalizedPatch}
                      options={pierreDiffOptions}
                    />
                  </React.Suspense>
                </PierreBoundary>
              </div>
            ) : (
              patchFallbackView
            )}
            {diffNavigationFooter}
          </>
        )
      ) : loading ? (
        <div
          data-slot="file-hover-loading"
          className="flex items-center gap-2 px-3 py-4 text-[12px] text-muted-foreground"
        >
          <Loader2 className="size-3.5 shrink-0 spin-slow text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
          <span>{isMarkdownRender ? '正在读取文档内容…' : '正在读取文件内容…'}</span>
        </div>
      ) : previewWindow && previewWindow.lines.length > 0 ? (
        isMarkdownRender ? (
          <>
            <div
              data-slot="file-hover-markdown-scroll"
              className={cn(
                'mx-2 min-h-0 flex-1 overflow-auto rounded-lg bg-background/80 px-3.5 py-3',
                !inert && 'select-text',
              )}
            >
              <VerdorMarkdown
                profile="file-hover"
                content={renderedMarkdown}
                workspaceRoot={markdownPathContext?.workspaceRoot}
                baseDir={markdownPathContext?.baseDir}
              />
            </div>
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11px] text-muted-foreground tabular">
              <span>
                {previewWindow.truncatedByLines || previewWindow.truncatedByChars
                  ? `已渲染第 ${previewWindow.startLine}–${previewWindow.endLine} 行 / 共 ${previewWindow.totalLines} 行`
                  : `共 ${previewWindow.totalLines} 行 · 已直出排版`}
              </span>
              <span className="shrink-0">Markdown 文档</span>
            </div>
          </>
        ) : (
          <>
            {pierreSupported && pierreFileModel ? (
              <div
                data-slot="file-hover-pierre-host"
                data-overflow-mode={overflowMode}
                className="mx-2 min-h-0 flex-1 overflow-auto rounded-lg bg-background/80"
              >
                <PierreBoundary
                  key={`file-${target.filePath}-${previewWindow.startLine}-${overflowMode}`}
                  fallback={fileFallbackView}
                >
                  <React.Suspense fallback={fileFallbackView}>
                    <PierreFile
                      key={`pierre-file-${resolvedTheme}-${overflowMode}-${previewWindow.startLine}`}
                      file={pierreFileModel}
                      options={pierreFileOptions}
                    />
                  </React.Suspense>
                </PierreBoundary>
              </div>
            ) : (
              fileFallbackView
            )}
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11px] text-muted-foreground tabular">
              <span>
                第 {previewWindow.startLine}–{previewWindow.endLine} 行 / 共 {previewWindow.totalLines}{' '}
                行
              </span>
              <span className="shrink-0">
                {snippet?.language ? `${snippet.language} · ` : ''}
                {wrapModeLabel}
              </span>
            </div>
          </>
        )
      ) : (() => {
        const reason: FileSnippetFailureReason = failure?.reason ?? 'transient_error';
        const copy = getUnavailableCopy(reason, isExternalTarget);
        const showRetry = !inert && (failure?.retryable || copy.allowRetry);
        return (
          <div
            data-slot="file-hover-unavailable"
            data-reason={reason}
            className="space-y-2 px-3 py-3 text-[12px] text-muted-foreground"
          >
            <div className="space-y-1">
              <p className="text-foreground/90">{copy.title}</p>
              <p className="text-[11.5px] text-muted-foreground">{copy.detail}</p>
            </div>
            {showRetry ? (
              <button
                type="button"
                data-slot="file-hover-retry"
                onClick={handleRetry}
                className="inline-flex h-6 items-center gap-1 rounded-md border border-border/75 bg-secondary px-2 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
              >
                <RefreshCw className="size-3" strokeWidth={1.75} aria-hidden="true" />
                <span>重新读取</span>
              </button>
            ) : null}
          </div>
        );
      })()}
    </div>
  );
}
