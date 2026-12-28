/**
 * `[Renderer]` 本地工作区文件、Markdown 文档与代码 Diff 悬浮预览卡片组件模块。
 *
 * @remarks
 * 承接 `design/0015`（文件与变更 HoverCard）、`design/0059`（复用主力 CodeMirror 6 / Lezer 高亮）、
 * `design/0086`（复用 `FileHoverCard` 执行输入舱/时间轴 Quick Look 预览）及 `incidents/0004`。
 */

import * as React from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Code2,
  Copy,
  Eye,
  FileCode2,
  FileDiff,
  FileQuestion,
  FileText,
  Folder,
  Image as ImageIcon,
  Loader2,
  LockKeyhole,
  PanelRightOpen,
  RefreshCw,
  WrapText,
} from 'lucide-react';
import {
  extractFirstLine,
  resolveLanguageMetadata,
} from '@/components/code-editor/languages/detect';
import { DiffViewer } from '@/components/common/DiffViewer';
import { MountLabel } from '@/components/common/MountLabel';
import { VerdorMarkdown, extractFrontmatterDocument } from '@/components/markdown';
import { LocalFileActionsMenuButton } from '@/components/ui/local-file-actions-menu';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { getFilePreviewKind } from '@/features/right-side/files/filePreview';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { resolvePhysicalLocalPath } from '@/lib/localFileActions';
import { cn } from '@/lib/utils';
import {
  formatProjectPathDisplay,
  resolveSessionMounts,
  useProjectStore,
} from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { createPreviewUrl, sanitizeWorkspaceRpcRoot } from '@/stores/workspace/helpers';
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
import { isSafeImagePreviewSrc } from './ImageHoverCard';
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
  /** 内部子操作菜单开关通知（供外层 `LinkHoverCard` 在 `...` 菜单展开期间保持悬浮卡不提前关闭）。 */
  readonly onChildMenuOpenChange?: (open: boolean) => void;
  /** 点击「在 Right Side 打开」时的回调；省略时自动调用 `useWorkspaceStore.getState().openRightSideForFile`。 */
  readonly onOpenInRightSide?: (filePath: string) => void;
  /** 追加至卡片根容器的自定义 CSS 类名。 */
  readonly className?: string;
}

// ==============================
// 私有高亮样式、源码预览懒加载与补丁归一化辅助
// ==============================

const LazyCodeSourcePreview = React.lazy(
  () => import('@/components/code-editor/CodeSourcePreview'),
);

class HoverCodePreviewBoundary extends React.Component<
  { readonly fallback: React.ReactNode; readonly children: React.ReactNode },
  { readonly failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function canRenderCodePreview(): boolean {
  return typeof document !== 'undefined' && typeof HTMLElement !== 'undefined';
}

function extractContextPrefixBeforeLine(content: string, startLine: number): string {
  if (!content || startLine <= 1) return '';
  const rawLines = content.replace(/\r\n/g, '\n').split('\n');
  return rawLines.slice(0, startLine - 1).join('\n');
}

function extractPatchLines(patch: string): readonly string[] {
  return patch.replace(/\r\n/g, '\n').split('\n');
}

function inferImageMimeFromPath(filePath: string): string {
  const clean = filePath.split(/[?#]/)[0]?.toLowerCase() ?? '';
  if (clean.endsWith('.png')) return 'image/png';
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
  if (clean.endsWith('.webp')) return 'image/webp';
  if (clean.endsWith('.gif')) return 'image/gif';
  if (clean.endsWith('.ico')) return 'image/x-icon';
  if (clean.endsWith('.svg')) return 'image/svg+xml';
  return '';
}

type FileHoverT = (key: string, options?: Record<string, unknown>) => string;

function formatHoverImageTypeLabel(t: FileHoverT, mime?: string, filePath?: string): string {
  const normalized = (mime || (filePath ? inferImageMimeFromPath(filePath) : '')).toLowerCase();
  switch (normalized) {
    case 'image/png':
      return t('fileHover.imageTypePng');
    case 'image/jpeg':
      return t('fileHover.imageTypeJpeg');
    case 'image/webp':
      return t('fileHover.imageTypeWebp');
    case 'image/gif':
      return t('fileHover.imageTypeGif');
    case 'image/x-icon':
    case 'image/vnd.microsoft.icon':
      return t('fileHover.imageTypeIco');
    case 'image/svg+xml':
      return t('fileHover.imageTypeSvg');
    default:
      return t('fileHover.imageTypeDefault');
  }
}

function formatHoverFileSize(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getUnavailableCopy(
  t: FileHoverT,
  reason: FileSnippetFailureReason,
  isExternalTarget: boolean,
  isImageTarget = false,
): {
  readonly Icon: React.ComponentType<{ className?: string; strokeWidth?: number; 'aria-hidden'?: boolean }>;
  readonly title: string;
  readonly detail: string;
  readonly allowRetry: boolean;
} {
  const noun = isImageTarget ? t('fileHover.nounImage') : t('fileHover.nounFile');
  switch (reason) {
    case 'binary':
      return {
        Icon: CircleAlert,
        title: isImageTarget
          ? t('fileHover.unavailable.binaryImageTitle')
          : t('fileHover.unavailable.binaryFileTitle'),
        detail: t('fileHover.unavailable.openInSidebarDetail'),
        allowRetry: false,
      };
    case 'not_found':
      return {
        Icon: FileQuestion,
        title: t('fileHover.unavailable.notFoundTitle', { noun }),
        detail: t('fileHover.unavailable.notFoundDetail'),
        allowRetry: true,
      };
    case 'is_directory':
      return {
        Icon: Folder,
        title: t('fileHover.unavailable.isDirTitle'),
        detail: t('fileHover.unavailable.isDirDetail'),
        allowRetry: false,
      };
    case 'permission_denied':
      return {
        Icon: LockKeyhole,
        title: t('fileHover.unavailable.permTitle', { noun }),
        detail: t('fileHover.unavailable.permDetail', { noun }),
        allowRetry: false,
      };
    case 'too_large':
      return {
        Icon: CircleAlert,
        title: t('fileHover.unavailable.tooLargeTitle', { noun }),
        detail: t('fileHover.unavailable.tooLargeDetail'),
        allowRetry: false,
      };
    case 'unimplemented':
      return {
        Icon: CircleAlert,
        title: isExternalTarget
          ? t('fileHover.unavailable.unimplExternalTitle', { noun })
          : t('fileHover.unavailable.unimplLocalTitle', { noun }),
        detail: t('fileHover.unavailable.openInSidebarDetail'),
        allowRetry: false,
      };
    case 'outside_workspace':
      return {
        Icon: CircleAlert,
        title: isExternalTarget
          ? t('fileHover.unavailable.unimplExternalTitle', { noun })
          : t('fileHover.unavailable.outsideLocalTitle'),
        detail: t('fileHover.unavailable.outsideDetail'),
        allowRetry: false,
      };
    case 'transient_error':
    default:
      return {
        Icon: CircleAlert,
        title: t('fileHover.unavailable.transientTitle', { noun }),
        detail: t('fileHover.unavailable.transientDetail'),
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
 * - **引擎复用**：普通源码与代码 Diff 悬浮预览全面复用主力 CodeMirror 6 / Lezer 统一高亮与层级着色管线
 *   （`components/code-editor/CodeSourcePreview.tsx` 与 `components/common/DiffViewer.tsx`），无 DOM 环境下平滑回退至轻量视图；
 * - **实时自动换行**：源码与 Diff 模式顶栏提供自动换行切换按钮（`wrap` / `scroll`），默认绑定 `useUiStore.codeWrap` 与
 *   `toggleCodeWrap`，并支持通过 `syncGlobalWrap={false}` 或 `codeWrap` / `onCodeWrapChange` 局部覆写；
 * - **行号高亮与居中定位**：预览窗口默认上限 `999` 行 / `100,000` 字符（保持首窗 3 位行号宽度）；当 `target.startLine` 存在时保留前置 120 行上下文并高亮目标行区间；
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
  onChildMenuOpenChange,
  onOpenInRightSide,
  className,
}: FileHoverCardProps) {
  const { t } = useAppTranslation('rightSide');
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
  const previewKind = getFilePreviewKind(target.filePath);
  const isMarkdownFile = previewKind === 'markdown';
  const isBitmapImageFile = previewKind === 'image';
  const isSvgFile = previewKind === 'svg';
  const isImageFile = isBitmapImageFile || isSvgFile;
  const [mdDiffViewMode, setMdDiffViewMode] = React.useState<'rendered' | 'source'>('rendered');
  const [svgViewMode, setSvgViewMode] = React.useState<'image' | 'source'>('image');
  const [activeChangeIndex, setActiveChangeIndex] = React.useState(0);
  const isMarkdownDiffPreferred = hasEditDiff && isMarkdownFile && mdDiffViewMode === 'rendered';
  const isMarkdownRender = !hasEditDiff && isMarkdownFile;
  const isImageRender = !hasEditDiff && (isBitmapImageFile || (isSvgFile && svgViewMode === 'image'));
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
  const [imageObjectUrl, setImageObjectUrl] = React.useState<string | null>(null);
  const [imageDims, setImageDims] = React.useState<{ width: number; height: number } | null>(null);
  const [imageLoadError, setImageLoadError] = React.useState(false);

  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const targetRowRef = React.useRef<HTMLTableRowElement | null>(null);
  const diffScrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const diffStopNodesRef = React.useRef<Map<number, HTMLDivElement>>(new Map());
  const hasUserNavigatedRef = React.useRef(false);
  const copiedTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // 切换预览文件时重置 Markdown Diff / SVG 视图模式、图片测量状态与当前聚焦变更序号
  React.useEffect(() => {
    setMdDiffViewMode('rendered');
    setSvgViewMode('image');
    setActiveChangeIndex(0);
    setImageDims(null);
    setImageLoadError(false);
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
  const physicalLocalPath = React.useMemo(() => {
    const mounts = resolveSessionMounts(currentSession, projectsById);
    if (resolvedSnippetTarget?.kind === 'external') {
      return resolvePhysicalLocalPath({
        filePath: snippet?.resolvedPath || resolvedSnippetTarget.externalPath,
        mounts,
      });
    }
    if (resolvedSnippetTarget?.kind === 'workspace') {
      return resolvePhysicalLocalPath({
        filePath: snippet?.resolvedPath || resolvedSnippetTarget.relativePath,
        workspaceRoot: resolvedSnippetTarget.workspaceRoot,
        mounts,
      });
    }
    return resolvePhysicalLocalPath({
      filePath: snippet?.resolvedPath || pathDisplay.fullPath || target.filePath,
      workspaceRoot: resolvedRoot,
      baseDir,
      mounts,
    });
  }, [
    baseDir,
    currentSession,
    pathDisplay.fullPath,
    projectsById,
    resolvedRoot,
    resolvedSnippetTarget,
    snippet?.resolvedPath,
    target.filePath,
  ]);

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
        allowImage: isImageFile,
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
    isImageFile,
  ]);

  const directImageUrl = React.useMemo(() => {
    if (!isImageRender) return null;
    const raw = snippet?.imageDataUrl?.trim() ?? '';
    if (!raw) return null;
    if (isSafeImagePreviewSrc(raw)) return raw;
    if (/^data:image\/(?:gif|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/=]+$/i.test(raw)) {
      return raw;
    }
    return null;
  }, [isImageRender, snippet?.imageDataUrl]);

  React.useEffect(() => {
    setImageDims(null);
    setImageLoadError(false);
    if (!isImageRender || directImageUrl || !snippet) {
      setImageObjectUrl(null);
      return;
    }
    const mime = snippet.imageMime || inferImageMimeFromPath(snippet.resolvedPath || target.filePath);
    const hasBytes = Boolean(snippet.imageBytes && snippet.imageBytes.byteLength > 0);
    const hasSvgText = mime === 'image/svg+xml' && snippet.content.trim().length > 0;
    if (!hasBytes && !hasSvgText) {
      setImageObjectUrl(null);
      return;
    }
    const url = createPreviewUrl(
      mime,
      snippet.imageBytes ?? new Uint8Array(),
      hasSvgText ? snippet.content : '',
      false,
    );
    if (!url) {
      setImageObjectUrl(null);
      return;
    }
    setImageObjectUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [
    directImageUrl,
    isImageRender,
    snippet,
    target.filePath,
  ]);

  const effectiveImageUrl = directImageUrl || imageObjectUrl;
  const hasRawImagePayload = Boolean(
    isImageRender &&
      snippet &&
      (directImageUrl ||
        (snippet.imageBytes && snippet.imageBytes.byteLength > 0) ||
        (isSvgFile && snippet.content.trim().length > 0)),
  );
  const isPreparingImageUrl =
    hasRawImagePayload && !effectiveImageUrl && !imageLoadError && !failure;

  const handleImagePreviewLoad = React.useCallback((event: React.SyntheticEvent<HTMLImageElement>) => {
    const img = event.currentTarget;
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      setImageDims({ width: img.naturalWidth, height: img.naturalHeight });
    }
  }, []);

  const handleImagePreviewError = React.useCallback(() => {
    setImageLoadError(true);
  }, []);

  const handleToggleSvgViewMode = React.useCallback(() => {
    setSvgViewMode((prev) => (prev === 'image' ? 'source' : 'image'));
  }, []);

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

  // 变更视图打开或切换上/下一处时：
  // - 代码 Diff 单页翻页直出当前变更块，切页后立即归顶；
  // - Markdown 渲染态变更保留段落上下文，精准滚动定位至目标变更块。
  React.useEffect(() => {
    if (!hasEditDiff || activeStopsCount === 0) return;
    const container = diffScrollContainerRef.current;
    if (!container) return;
    if (!useRenderedMarkdownDiff) {
      if (typeof container.scrollTo === 'function') {
        container.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
      } else {
        container.scrollTop = 0;
      }
      return;
    }
    const node = diffStopNodesRef.current.get(clampedChangeIndex);
    if (!node) return;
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
    if (hasEditDiff || isImageRender || !snippet) return null;
    return sliceFilePreviewWindow(
      snippet.content,
      target.startLine,
      target.endLine,
      isMarkdownRender ? { preserveFromStartWithinMaxLines: true } : undefined,
    );
  }, [hasEditDiff, isImageRender, snippet, target.startLine, target.endLine, isMarkdownRender]);

  const renderedMarkdown = React.useMemo(() => {
    if (!isMarkdownRender || !previewWindow || previewWindow.lines.length === 0) return '';
    return closeDanglingMarkdownFences(previewWindow.lines.map((line) => line.text).join('\n'));
  }, [isMarkdownRender, previewWindow]);

  const hasCollapsedFrontmatter = React.useMemo(() => {
    if (!isMarkdownRender || !renderedMarkdown) return false;
    const extracted = extractFrontmatterDocument(renderedMarkdown);
    return extracted !== null && extracted.frontmatter.entries.length > 0;
  }, [isMarkdownRender, renderedMarkdown]);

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

  const sourcePreviewModel = React.useMemo(() => {
    if (isMarkdownRender || !previewWindow || previewWindow.lines.length === 0) return null;
    const fullContent = snippet?.content ?? '';
    return {
      filePath: snippet?.resolvedPath || target.filePath,
      value: previewWindow.lines.map((line) => line.text).join('\n'),
      firstLine: extractFirstLine(fullContent),
      contextPrefix: extractContextPrefixBeforeLine(fullContent, previewWindow.startLine),
      startLine: previewWindow.startLine,
      highlightStartLine: previewWindow.targetLine,
      highlightEndLine: previewWindow.highlightEndLine,
    };
  }, [isMarkdownRender, previewWindow, snippet?.content, snippet?.resolvedPath, target.filePath]);

  const detectedLanguageLabel = React.useMemo(() => {
    const meta = resolveLanguageMetadata(
      snippet?.resolvedPath || target.filePath,
      extractFirstLine(snippet?.content),
    );
    if (meta.id !== 'plaintext') {
      return meta.displayName;
    }
    return snippet?.language ?? '';
  }, [snippet?.resolvedPath, snippet?.content, snippet?.language, target.filePath]);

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
      startLine: target.startLine,
    });
  }, [onOpenInRightSide, hasEditDiff, target.filePath, target.startLine, baseDir, resolvedRoot]);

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

  const codePreviewSupported = canRenderCodePreview();
  const wrapCellClass = effectiveWrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre';

  const fileFallbackView = previewWindow ? (
    <div
      ref={scrollContainerRef}
      data-slot="file-hover-scroll"
      data-overflow-mode={overflowMode}
      className={cn(
        'hovercard-well mx-3 min-h-0 flex-1 overflow-auto rounded-lg py-1.5 font-mono text-[11.5px] leading-[1.65]',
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
                className={cn(line.highlighted ? 'bg-[var(--verdor-lapis)]/10' : 'hover:bg-foreground/[0.03]')}
              >
                <td
                  aria-hidden="true"
                  className={cn(
                    'w-[1%] min-w-[3.4ch] select-none px-2.5 text-right align-top text-[10.5px] tabular',
                    line.highlighted
                      ? 'hovercard-target-ln font-semibold text-[var(--verdor-lapis)]'
                      : 'text-muted-foreground/65',
                  )}
                >
                  {line.lineNumber}
                </td>
                <td className={cn('px-2.5 align-top text-foreground/85', wrapCellClass)}>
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
        'hovercard-well mx-3 min-h-0 flex-1 overflow-auto rounded-lg py-1.5 font-mono text-[11.5px] leading-[1.65]',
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

  const wrapModeLabel = effectiveWrap ? t('fileHover.wrapModeWrap') : t('fileHover.wrapModeScroll');
  const showWrapToggle =
    !isMarkdownRender &&
    !isImageRender &&
    !useRenderedMarkdownDiff &&
    !isWaitingMarkdownDiff &&
    (hasEditDiff || Boolean(previewWindow && previewWindow.lines.length > 0));
  const activeStopLabel = activeStops[clampedChangeIndex]?.label ?? '';
  const activeFocusedHunk =
    !useRenderedMarkdownDiff && focusedHunks.length > 0
      ? (focusedHunks[clampedChangeIndex] ?? focusedHunks[0] ?? null)
      : null;
  const cardDataMode = hasEditDiff
    ? useRenderedMarkdownDiff
      ? 'markdown-diff'
      : 'diff'
    : isImageRender
      ? 'image'
      : isMarkdownRender
        ? 'markdown'
        : 'file';

  const diffNavigationFooter = (
    <div className="flex min-h-3.5 shrink-0 items-center justify-between gap-2.5 px-3 pt-2 pb-3 text-[11px] leading-none text-muted-foreground/80 tabular">
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate">
          {activeStopLabel
            ? useRenderedMarkdownDiff
              ? t('fileHover.mdDiffWithLabel', { label: activeStopLabel })
              : t('fileHover.codeDiffWithLabel', { label: activeStopLabel })
            : useRenderedMarkdownDiff
              ? t('fileHover.mdDiff')
              : t('fileHover.codeDiff')}
        </span>
        {activeFocusedHunk && (activeFocusedHunk.added > 0 || activeFocusedHunk.removed > 0) ? (
          <span
            data-slot="file-hover-diff-hunk-stats"
            className="inline-flex shrink-0 items-center gap-1 font-mono text-[10.5px] tabular"
          >
            {activeFocusedHunk.added > 0 ? (
              <span className="text-[var(--diff-add-fg)]">+{activeFocusedHunk.added}</span>
            ) : null}
            {activeFocusedHunk.removed > 0 ? (
              <span className="text-[var(--diff-del-fg)]">-{activeFocusedHunk.removed}</span>
            ) : null}
          </span>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {activeStopsCount > 1 ? (
          !inert ? (
            <div
              data-slot="file-hover-diff-nav"
              className="-my-1 inline-flex items-center gap-0.5 rounded-md bg-foreground/[0.055] p-0.5 text-foreground"
            >
              <button
                type="button"
                data-slot="file-hover-diff-prev"
                aria-label={t('fileHover.prevChange')}
                title={t('fileHover.prevChange')}
                onClick={handlePrevChange}
                className="inline-flex size-[18px] items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-foreground/[0.06] hover:text-foreground"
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
                aria-label={t('fileHover.nextChange')}
                title={t('fileHover.nextChange')}
                onClick={handleNextChange}
                className="inline-flex size-[18px] items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-foreground/[0.06] hover:text-foreground"
              >
                <ChevronDown className="size-3" strokeWidth={1.75} />
              </button>
            </div>
          ) : (
            <span data-slot="file-hover-diff-counter" className="font-mono text-[10.5px]">
              {t('fileHover.totalChanges', { count: activeStopsCount })}
            </span>
          )
        ) : null}
        <span className="shrink-0">
          {useRenderedMarkdownDiff ? t('fileHover.renderedDiff') : wrapModeLabel}
        </span>
      </div>
    </div>
  );

  const shownDisplayPath = pathDisplay.displayPath || target.filePath;
  const pathSlashIdx = shownDisplayPath.lastIndexOf('/');
  const pathDirPrefix = pathSlashIdx >= 0 ? shownDisplayPath.slice(0, pathSlashIdx + 1) : '';
  const pathFileName = pathSlashIdx >= 0 ? shownDisplayPath.slice(pathSlashIdx + 1) : shownDisplayPath;

  return (
    <div
      data-slot="file-hover-card"
      data-mode={cardDataMode}
      data-code-wrap={showWrapToggle ? overflowMode : undefined}
      data-inert={inert ? 'true' : undefined}
      inert={inert || undefined}
      className={cn(
        'popover-glass flex w-[min(520px,42vw)] max-h-[min(400px,48vh)] flex-col overflow-hidden rounded-xl border border-[var(--popover-border,var(--border))] text-popover-foreground select-none',
        inert && 'pointer-events-none select-none',
        className,
      )}
    >
      <div className="flex shrink-0 items-center justify-between gap-2.5 px-3 pt-3 pb-2">
        <div className="flex min-w-0 flex-1 items-center gap-[7px]">
          <span
            aria-hidden="true"
            className={cn(
              '-ml-[1.5px] inline-flex shrink-0 items-center justify-center',
              hasEditDiff
                ? 'text-[var(--verdor-done)]'
                : isImageRender
                  ? 'text-[var(--label-image)]'
                  : 'text-lapis',
            )}
          >
            {hasEditDiff ? (
              <FileDiff className="size-3.5" strokeWidth={1.75} />
            ) : isImageRender ? (
              <ImageIcon className="size-3.5" strokeWidth={1.75} />
            ) : isMarkdownRender ? (
              <FileText className="size-3.5" strokeWidth={1.75} />
            ) : (
              <FileCode2 className="size-3.5" strokeWidth={1.75} />
            )}
          </span>
          <MountLabel alias={pathDisplay.mountAlias} />
          <span
            className="flex min-w-0 items-baseline font-mono text-[12px] leading-[1.3]"
            aria-description={fileRefText}
          >
            {pathDirPrefix ? (
              <span className="min-w-0 shrink truncate text-muted-foreground/75">
                {pathDirPrefix}
              </span>
            ) : null}
            <span className="max-w-full shrink-0 truncate font-semibold text-foreground">
              {pathFileName}
            </span>
          </span>
          {target.startLine !== undefined ? (
            <StatusMicroBadge tone="lapis" className="font-mono tabular">
              L{target.startLine}
              {target.endLine && target.endLine !== target.startLine ? `–L${target.endLine}` : ''}
            </StatusMicroBadge>
          ) : null}
          {isExternalTarget || snippet?.sourceKind === 'external_rpc' ? (
            <StatusMicroBadge tone="muted" data-slot="file-hover-external-badge">
              {t('fileHover.externalBadge')}
            </StatusMicroBadge>
          ) : null}
          {gitChange ? (
            <StatusMicroBadge tone="primary" className="font-mono">
              {gitChange.status}
            </StatusMicroBadge>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {!inert ? (
            <>
              {hasEditDiff && isMarkdownFile ? (
                <button
                  type="button"
                  data-slot="file-hover-md-diff-mode"
                  aria-pressed={mdDiffViewMode === 'source'}
                  onClick={handleToggleMdDiffMode}
                  className={cn(
                    'inline-flex h-[22px] items-center gap-1 rounded-md px-1.5 text-[11px] font-medium tx-fast cursor-pointer',
                    mdDiffViewMode === 'source'
                      ? 'bg-[var(--verdor-lapis)]/13 text-[var(--verdor-lapis)]'
                      : 'text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground',
                  )}
                  title={
                    mdDiffViewMode === 'rendered'
                      ? t('fileHover.switchToSourceDiff')
                      : t('fileHover.switchToMdDiff')
                  }
                >
                  {mdDiffViewMode === 'rendered' ? (
                    <>
                      <Code2 className="size-3" strokeWidth={1.75} />
                      <span>{t('fileHover.modeSource')}</span>
                    </>
                  ) : (
                    <>
                      <Eye className="size-3" strokeWidth={1.75} />
                      <span>{t('fileHover.modeRendered')}</span>
                    </>
                  )}
                </button>
              ) : null}
              {!hasEditDiff && isSvgFile && snippet?.content ? (
                <button
                  type="button"
                  data-slot="file-hover-svg-mode"
                  aria-pressed={svgViewMode === 'source'}
                  onClick={handleToggleSvgViewMode}
                  className={cn(
                    'inline-flex h-[22px] items-center gap-1 rounded-md px-1.5 text-[11px] font-medium tx-fast cursor-pointer',
                    svgViewMode === 'source'
                      ? 'bg-lapis/14 text-lapis'
                      : 'text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground',
                  )}
                  title={
                    svgViewMode === 'image'
                      ? t('fileHover.viewSvgSource')
                      : t('fileHover.switchToImagePreview')
                  }
                >
                  {svgViewMode === 'image' ? (
                    <>
                      <Code2 className="size-3" strokeWidth={1.75} />
                      <span>{t('fileHover.modeSource')}</span>
                    </>
                  ) : (
                    <>
                      <Eye className="size-3" strokeWidth={1.75} />
                      <span>{t('fileHover.modePreview')}</span>
                    </>
                  )}
                </button>
              ) : null}
              {showWrapToggle ? (
                <button
                  type="button"
                  data-slot="file-hover-wrap-toggle"
                  aria-pressed={effectiveWrap}
                  aria-label={effectiveWrap ? t('fileHover.wrapShort') : t('fileHover.noWrapShort')}
                  onClick={handleToggleWrap}
                  className={cn(
                    'inline-flex size-[22px] items-center justify-center rounded-md tx-fast cursor-pointer',
                    effectiveWrap
                      ? 'bg-[var(--verdor-lapis)]/13 text-[var(--verdor-lapis)]'
                      : 'text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground',
                  )}
                  title={
                    effectiveWrap ? t('fileHover.wrapTooltipOn') : t('fileHover.wrapTooltipOff')
                  }
                >
                  <WrapText className="size-[13px]" strokeWidth={1.75} aria-hidden="true" />
                  <span className="sr-only">
                    {effectiveWrap ? t('fileHover.wrapShort') : t('fileHover.noWrapShort')}
                  </span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void handleCopyPathRef()}
                aria-label={copied ? t('fileHover.copied') : t('fileHover.copyPathRef')}
                className={cn(
                  'inline-flex size-[22px] items-center justify-center rounded-md tx-fast cursor-pointer',
                  copied
                    ? 'text-[var(--verdor-done)]'
                    : 'text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground',
                )}
                title={copied ? t('fileHover.copied') : t('fileHover.copyPathRef')}
              >
                {copied ? (
                  <Check className="size-[13px]" strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Copy className="size-[13px]" strokeWidth={1.75} aria-hidden="true" />
                )}
                <span className="sr-only">
                  {copied ? t('fileHover.copied') : t('fileHover.copy')}
                </span>
              </button>
              <LocalFileActionsMenuButton
                physicalPath={physicalLocalPath}
                dataSlot="file-hover-local-actions"
                buttonClassName="size-[22px]"
                onOpenChange={onChildMenuOpenChange}
                onActionTriggered={() => onChildMenuOpenChange?.(false)}
              />
              <span
                aria-hidden="true"
                className="mx-1 h-[13px] w-px shrink-0 bg-[var(--hovercard-hairline)]"
              />
              <button
                type="button"
                onClick={handleOpenRightSide}
                data-open-diff="true"
                className="inline-flex h-[22px] items-center gap-1 rounded-md bg-foreground/[0.06] px-2 text-[11.5px] font-medium leading-none text-foreground tx-fast cursor-pointer hover:bg-foreground/[0.11]"
                title={hasEditDiff ? t('fileHover.reviewInSidebarTitle') : t('fileHover.openInSidebarTitle')}
              >
                <PanelRightOpen className="size-3" strokeWidth={1.75} aria-hidden="true" />
                <span>{hasEditDiff ? t('fileHover.reviewChanges') : t('fileHover.openInSidebarTitle')}</span>
              </button>
            </>
          ) : (
            <span className="text-[10.5px] text-muted-foreground">
              {hasEditDiff
                ? useRenderedMarkdownDiff
                  ? t('fileHover.mdDiff')
                  : t('fileHover.codeDiff')
                : isImageRender
                  ? t('fileHover.imageTag')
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
            className="hovercard-well mx-3 mb-3 flex items-center gap-2 rounded-lg px-3.5 py-4 text-[12px] text-muted-foreground"
          >
            <Loader2
              className="size-3.5 shrink-0 spin-slow text-muted-foreground"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span>{t('fileHover.locatingMdDiff')}</span>
          </div>
        ) : useRenderedMarkdownDiff && markdownDiffPlan ? (
          <>
            <div
              ref={diffScrollContainerRef}
              data-slot="file-hover-md-diff-scroll"
              className={cn(
                'hovercard-well mx-3 min-h-0 flex-1 overflow-auto rounded-lg py-1.5',
                !inert && 'select-text',
              )}
            >
              {markdownDiffPlan.items.map((item) => {
                if (item.kind === 'omitted') {
                  return (
                    <div
                      key={item.key}
                      data-slot="file-hover-md-diff-omitted"
                      className="my-1 bg-muted/35 px-3.5 py-1 text-[10.5px] text-muted-foreground/80 select-none"
                    >
                      {t('fileHover.omittedParagraphs', { count: item.omittedCount })}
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
                        'w-full border-l-[3px] border-[var(--diff-del-fg)] bg-[var(--diff-del-bg)] pl-[calc(0.875rem-3px)] pr-3.5 py-2 text-[11.5px]',
                        !inert && 'cursor-pointer',
                      )}
                    >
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
                      'w-full',
                      item.status === 'unchanged' && 'px-3.5 py-1.5 opacity-75',
                      isChanged &&
                        'border-l-[3px] border-[var(--diff-add-fg)] bg-[var(--diff-add-bg)] pl-[calc(0.875rem-3px)] pr-3.5 py-2',
                      !inert && isChanged && 'cursor-pointer',
                    )}
                  >
                    <VerdorMarkdown
                      profile="file-hover"
                      content={closeDanglingMarkdownFences(item.block.raw)}
                      workspaceRoot={markdownPathContext?.workspaceRoot}
                      baseDir={markdownPathContext?.baseDir}
                      inert={inert}
                    />
                  </div>
                );
              })}
            </div>
            {diffNavigationFooter}
          </>
        ) : activeFocusedHunk ? (
          <>
            <div
              ref={diffScrollContainerRef}
              data-slot="file-hover-diff-scroll"
              data-overflow-mode={overflowMode}
              className="hovercard-well mx-3 min-h-0 flex-1 overflow-auto rounded-lg"
            >
              {(() => {
                const hunk = activeFocusedHunk;
                const hunkFallback = renderPatchLinesBlock(hunk.patchText);
                return (
                  <div
                    key={`hunk-${hunk.index}-${hunk.newStart}-${hunk.added}-${hunk.removed}`}
                    ref={(node) => setDiffStopRef(hunk.index, node)}
                    data-slot="file-hover-diff-hunk"
                    data-hunk-index={hunk.index}
                    data-active="true"
                  >
                    {codePreviewSupported ? (
                      <div data-slot="file-hover-diff-host" data-overflow-mode={overflowMode}>
                        <HoverCodePreviewBoundary
                          key={`patch-${target.filePath}-${hunk.index}-${overflowMode}`}
                          fallback={hunkFallback}
                        >
                          <DiffViewer
                            filePath={target.filePath}
                            diff={hunk.patchText}
                            mode="unified"
                            hideHeader
                            wrapLines={effectiveWrap}
                          />
                        </HoverCodePreviewBoundary>
                      </div>
                    ) : (
                      hunkFallback
                    )}
                  </div>
                );
              })()}
            </div>
            {diffNavigationFooter}
          </>
        ) : (
          <>
            {codePreviewSupported && normalizedPatch ? (
              <div
                data-slot="file-hover-diff-host"
                data-overflow-mode={overflowMode}
                className="hovercard-well mx-3 min-h-0 flex-1 overflow-auto rounded-lg"
              >
                <HoverCodePreviewBoundary
                  key={`patch-${target.filePath}-${overflowMode}`}
                  fallback={patchFallbackView}
                >
                  <DiffViewer
                    filePath={target.filePath}
                    diff={normalizedPatch}
                    mode="unified"
                    hideHeader
                    wrapLines={effectiveWrap}
                  />
                </HoverCodePreviewBoundary>
              </div>
            ) : (
              patchFallbackView
            )}
            {diffNavigationFooter}
          </>
        )
      ) : loading || isPreparingImageUrl ? (
        <>
          <div
            data-slot="file-hover-loading"
            className="hovercard-well mx-3 flex min-h-[124px] flex-1 flex-col justify-center gap-2.5 rounded-lg px-4 py-3.5"
          >
            <div className="hovercard-skel h-[11px] w-[44%]" aria-hidden="true" />
            <div className="hovercard-skel h-[11px] w-[82%]" aria-hidden="true" />
            <div className="hovercard-skel h-[11px] w-[68%]" aria-hidden="true" />
            <div className="hovercard-skel h-[11px] w-[90%]" aria-hidden="true" />
            <div className="hovercard-skel h-[11px] w-[54%]" aria-hidden="true" />
          </div>
          <div className="flex min-h-3.5 shrink-0 items-center justify-between gap-2 px-3 pt-2 pb-3 text-[11px] leading-none text-muted-foreground/80">
            <span className="inline-flex items-center gap-1.5">
              <Loader2
                className="size-3 shrink-0 spin-slow text-muted-foreground"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span>
                {isImageRender
                  ? t('fileHover.loadingImage')
                  : isMarkdownRender
                    ? t('fileHover.loadingDoc')
                    : t('fileHover.loadingFile')}
              </span>
            </span>
            {detectedLanguageLabel ? <span className="shrink-0">{detectedLanguageLabel}</span> : null}
          </div>
        </>
      ) : isImageRender && effectiveImageUrl && !imageLoadError ? (
        <>
          <div
            data-slot="file-hover-image-stage"
            className="hovercard-well mx-3 flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-lg bg-[repeating-conic-gradient(var(--muted)_0%_25%,transparent_0%_50%)] bg-[length:16px_16px] p-2"
          >
            <img
              src={effectiveImageUrl}
              alt={pathDisplay.displayPath || target.filePath}
              data-slot="file-hover-image-preview"
              draggable={false}
              referrerPolicy="no-referrer"
              onLoad={handleImagePreviewLoad}
              onError={handleImagePreviewError}
              className="block max-h-[min(280px,calc(48vh-96px))] max-w-full rounded-md object-contain"
            />
          </div>
          <div
            data-slot="file-hover-image-footer"
            className="flex min-h-3.5 shrink-0 items-center justify-between gap-2.5 px-3 pt-2 pb-3 text-[11px] leading-none text-muted-foreground/80 tabular"
          >
            <span className="truncate font-mono">
              {[
                imageDims ? `${imageDims.width} × ${imageDims.height}` : '',
                formatHoverFileSize(snippet?.totalBytes ?? snippet?.imageBytes?.byteLength),
              ]
                .filter(Boolean)
                .join(' · ') || t('fileHover.imageReady')}
            </span>
            <span className="shrink-0">
              {formatHoverImageTypeLabel(
                t,
                snippet?.imageMime,
                snippet?.resolvedPath || target.filePath,
              )}
            </span>
          </div>
        </>
      ) : previewWindow && previewWindow.lines.length > 0 ? (
        isMarkdownRender ? (
          <>
            <div
              data-slot="file-hover-markdown-scroll"
              className={cn(
                'hovercard-well mx-3 min-h-0 flex-1 overflow-auto rounded-lg px-3.5 py-3',
                !inert && 'select-text',
              )}
            >
              <VerdorMarkdown
                profile="file-hover"
                content={renderedMarkdown}
                workspaceRoot={markdownPathContext?.workspaceRoot}
                baseDir={markdownPathContext?.baseDir}
                inert={inert}
              />
            </div>
            <div className="flex min-h-3.5 shrink-0 items-center justify-between gap-2.5 px-3 pt-2 pb-3 text-[11px] leading-none text-muted-foreground/80 tabular">
              <span className="truncate">
                {previewWindow.truncatedByLines || previewWindow.truncatedByChars
                  ? t('fileHover.mdLinesTruncated', {
                      start: previewWindow.startLine,
                      end: previewWindow.endLine,
                      total: previewWindow.totalLines,
                    })
                  : t('fileHover.mdLinesFull', { total: previewWindow.totalLines })}
                {hasCollapsedFrontmatter ? t('fileHover.frontmatterCollapsed') : ''}
              </span>
              <span className="shrink-0">{t('fileHover.mdDocument')}</span>
            </div>
          </>
        ) : (
          <>
            {codePreviewSupported && sourcePreviewModel ? (
              <div
                data-slot="file-hover-code-host"
                data-overflow-mode={overflowMode}
                className="hovercard-well mx-3 flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg"
              >
                <HoverCodePreviewBoundary
                  key={`file-${sourcePreviewModel.filePath}-${sourcePreviewModel.startLine}`}
                  fallback={fileFallbackView}
                >
                  <React.Suspense fallback={fileFallbackView}>
                    <LazyCodeSourcePreview
                      filePath={sourcePreviewModel.filePath}
                      value={sourcePreviewModel.value}
                      firstLine={sourcePreviewModel.firstLine}
                      contextPrefix={sourcePreviewModel.contextPrefix}
                      startLine={sourcePreviewModel.startLine}
                      highlightStartLine={sourcePreviewModel.highlightStartLine}
                      highlightEndLine={sourcePreviewModel.highlightEndLine}
                      wrapLines={effectiveWrap}
                      inert={inert}
                    />
                  </React.Suspense>
                </HoverCodePreviewBoundary>
              </div>
            ) : (
              fileFallbackView
            )}
            <div className="flex min-h-3.5 shrink-0 items-center justify-between gap-2.5 px-3 pt-2 pb-3 text-[11px] leading-none text-muted-foreground/80 tabular">
              <span>
                {t('fileHover.codeLinesRange', {
                  start: previewWindow.startLine,
                  end: previewWindow.endLine,
                  total: previewWindow.totalLines,
                })}
              </span>
              <span className="shrink-0">
                {detectedLanguageLabel ? `${detectedLanguageLabel} · ` : ''}
                {wrapModeLabel}
              </span>
            </div>
          </>
        )
      ) : (() => {
        const reason: FileSnippetFailureReason = imageLoadError
          ? 'binary'
          : (failure?.reason ?? 'transient_error');
        const copy = getUnavailableCopy(t, reason, isExternalTarget, isImageFile);
        const StatusIcon = copy.Icon;
        const showRetry = !inert && !imageLoadError && (failure?.retryable || copy.allowRetry);
        return (
          <div
            data-slot="file-hover-unavailable"
            data-reason={reason}
            role="alert"
            className="hovercard-well mx-3 mb-3 flex min-h-[148px] flex-1 flex-col items-center justify-center gap-1.5 rounded-lg px-5 py-6 text-center text-[12px] text-muted-foreground select-none"
          >
            <StatusIcon
              aria-hidden={true}
              className="mb-0.5 size-[18px] shrink-0 text-muted-foreground"
              strokeWidth={1.7}
            />
            <p className="text-[13px] font-medium text-foreground">{copy.title}</p>
            <p className="max-w-[320px] text-balance text-[11.5px] leading-relaxed text-muted-foreground">
              {copy.detail}
            </p>
            {showRetry ? (
              <button
                type="button"
                data-slot="file-hover-retry"
                onClick={handleRetry}
                className="mt-1 inline-flex h-6 items-center gap-1.5 rounded-md bg-foreground/[0.06] px-2.5 text-[11.5px] font-medium leading-none text-foreground tx-fast cursor-pointer hover:bg-foreground/[0.11]"
              >
                <RefreshCw className="size-3" strokeWidth={1.75} aria-hidden="true" />
                <span>{t('fileHover.retryRead')}</span>
              </button>
            ) : null}
          </div>
        );
      })()}
    </div>
  );
}
