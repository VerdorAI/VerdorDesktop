/**
 * `[Renderer]` 右侧协作面板工作区文件树与预览抽屉入口组件。
 *
 * @remarks
 * 对应设计与规范见 `design/0008`、`design/0010`、`design/0016`、`design/0024`、`spec/0007` 与 `spec/0008`。
 * 多挂载场景下不再在顶栏横向罗列项目切换器，而是将各挂载仓库作为顶层可折叠根节点直接纵向列示于同一文件树中，
 * 并在打开或切换已打开文件标签时自动展开所属项目与祖先目录并滚动定位高亮目标文件（BUG 0048 / 0049）。
 */

import * as React from 'react';
import {
  AlertTriangle,
  AtSign,
  ChevronRight,
  ChevronsDownUp,
  Copy,
  ExternalLink,
  FilePlus2,
  Folder,
  FolderGit2,
  FolderOpen,
  Home,
  Link2,
  LocateFixed,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  RotateCw,
  X,
} from 'lucide-react';
import type { DirectoryEntry__Output, MentionCandidate__Output } from '@shared/types/index';
import { FileTypeColorIcon } from '@/components/icons';
import {
  buildFileLabelDragDescriptor,
  shouldSuppressLabelDragClick,
  startPendingLabelDrag,
  useActiveLabelDrag,
} from '@/components/label-drag';
import { FileTree, FileTreeEntryLeading } from '@/components/ui/file-tree';
import {
  AnchoredContextMenu,
  type ContextMenuActionItem,
} from '@/components/ui/local-file-actions-menu';
import { ResizeHandle } from '@/components/ui/resize-handle';
import { useHorizontalRailFade } from '@/components/ui/useHorizontalRailFade';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { insertFileReferenceIntoActiveComposer } from '@/features/composer/composerFileRef';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  getRevealInFileManagerLabel,
  openLocalFileWithFeedback,
  resolvePhysicalLocalPath,
  revealLocalPathWithFeedback,
  useCanOpenLocalFiles,
} from '@/lib/localFileActions';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { resolveNodeHomeDir, useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import {
  resolveSessionFocusWorkspaceRoot,
  sanitizeWorkspaceRpcRoot,
  useEffectiveMounts,
  useProjectStore,
} from '@/stores/project.store';
import { useUiStore, type RightPaneState } from '@/stores/ui.store';
import {
  EXTERNAL_WORKSPACE_ROOT,
  isNotFoundError,
  tryNormalizeWorkspaceRelativePath,
  useWorkspaceStore,
  workspaceRelativePath,
} from '@/stores/workspace.store';
import { splitGitChanges } from '@/stores/workspace/helpers';
import {
  isBrowserAsyncRenderRuntime,
  scheduleAfterPaintTransition,
  useProgressiveCount,
  useSafeDeferredValue,
} from '@/lib/asyncRender';
import { resolveEffectiveMotionMode } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { ActionTooltip } from '@/components/ui/tooltip';
import { FileGitStatusBadge, normalizeFileGitStatus } from './files/FileGitStatusBadge';
import { FileLoadError } from './FileLoadError';
import { FilePreviewSheet } from './files/FilePreviewSheet';
import { FileTreeSearchControls } from './files/FileTreeSearchControls';
import { getFilePreviewKind } from './files/filePreview';
import {
  collectExplicitlyMentionedExcludedDirs,
  DEFAULT_EXCLUDED_DEPENDENCY_DIRS,
  DEFAULT_FILE_SEARCH_OPTIONS,
  evaluateWorkspaceFileSearch,
  extractBackendSearchQueries,
  parseWorkspaceFileSearchQuery,
  resolveBackendQueryForMount,
  type WorkspaceFileSearchOptions,
} from './files/fileSearchQuery';
import {
  buildSearchResultTree,
  collectSearchEntriesForRoot,
  computeMatchHighlightSegments,
  type SearchResultEntry,
} from './files/fileSearchTree';
import {
  clampFilesTreeWidth,
  computeFilesTreeMaxWidth,
  FILES_TREE_WIDTH_MIN,
} from './files/fileTreeLayout';
import { UnmountedWorkspaceEmptyState } from './MountRepoSwitcher';
import { getFileBasename } from './rightPaneUtils';
import { useSheetExpandPhaseContext } from './sheetExpandPhase';

// ==============================
// 导出 Props 接口
// ==============================

/**
 * {@link RightFilesPane} 组件属性。
 */
export interface RightFilesPaneProps {
  /** 所属右侧面板索引（`0` 为主面板，`1` 为分栏副面板）。 */
  paneIdx: 0 | 1;
  /** 当前面板运行时状态快照（包含激活标签、选中路径、Sheet 开合状态）。 */
  pane: RightPaneState;
  /** 是否处于大屏基础宽度内嵌直显双栏态。 */
  inlineDetail?: boolean;
  /** 是否处于移动 Web 小屏模式（`< 768px`）。 */
  isMobileViewport?: boolean;
  /** 可选附加容器类名。 */
  className?: string;
}

// ==============================
// 私有常量与挂载节点编解码辅助
// ==============================

interface MountTreeItem {
  readonly mountId: string;
  readonly root: string;
  readonly label: string;
  readonly branch: string;
  readonly isMissing: boolean;
}

/** 忽略与依赖目录穿透扫描的安全预算，避免在大型 `node_modules` 中无限遍历。 */
const IGNORED_SUPPLEMENT_MAX_DIRS = 48;
const IGNORED_SUPPLEMENT_MAX_DEPTH = 4;
const IGNORED_SUPPLEMENT_MAX_ENTRIES = 2_000;

/**
 * 当用户关闭「排除忽略与依赖目录」或显式输入 `path:vendor/` / `path:dist/` 等路径时，
 * 利用 `loadDirectory(..., includeIgnored = true)` 对被 `CompleteMention` 服务端跳过的子树执行受限广度补充扫描。
 */
async function collectIgnoredSupplementEntries(params: {
  readonly root: string;
  readonly mountId?: string;
  readonly mountLabel?: string;
  readonly includeAllIgnoredAndDeps: boolean;
  readonly explicitExcludedDirs: ReadonlySet<string>;
  readonly explicitPathPrefixes: readonly string[];
  readonly getCachedDir: (root: string, dir: string) => readonly DirectoryEntry__Output[] | undefined;
  readonly loadDirectory: (root: string, dir: string, includeIgnored: boolean) => Promise<DirectoryEntry__Output[]>;
  readonly isCancelled: () => boolean;
}): Promise<SearchResultEntry[]> {
  const {
    root,
    mountId,
    mountLabel,
    includeAllIgnoredAndDeps,
    explicitExcludedDirs,
    explicitPathPrefixes,
    getCachedDir,
    loadDirectory,
    isCancelled,
  } = params;

  const readDirSafe = async (relDir: string): Promise<readonly DirectoryEntry__Output[]> => {
    const cached = getCachedDir(root, relDir);
    if (cached) return cached;
    try {
      return await loadDirectory(root, relDir, true);
    } catch {
      return [];
    }
  };

  if (isCancelled()) return [];
  const rootEntries = await readDirSafe('');
  if (isCancelled()) return [];

  const queue: Array<{ readonly dir: string; readonly depth: number; readonly inheritedIgnored: boolean }> = [];
  const queuedDirs = new Set<string>();
  const collected: SearchResultEntry[] = [];
  const seenPaths = new Set<string>();

  const pushEntry = (entryPath: string, isDir: boolean, isIgnored: boolean) => {
    const rel = workspaceRelativePath(root, entryPath).replace(/^\/+|\/+$/g, '');
    if (!rel || seenPaths.has(rel)) return;
    seenPaths.add(rel);
    collected.push({
      root,
      mountId,
      mountLabel,
      path: rel,
      isDir,
      ...(isIgnored ? { isIgnored: true } : {}),
    });
  };

  const enqueueDir = (relDir: string, depth: number, inheritedIgnored: boolean) => {
    const clean = relDir.replace(/^\/+|\/+$/g, '');
    if (!clean || queuedDirs.has(clean)) return;
    const firstSeg = clean.split('/')[0]?.toLowerCase() ?? '';
    if (firstSeg === '.git') return;
    queuedDirs.add(clean);
    queue.push({ dir: clean, depth, inheritedIgnored });
  };

  for (const entry of rootEntries) {
    const nameLow = entry.name.toLowerCase();
    if (nameLow === '.git') continue;
    const isExcludedDep = DEFAULT_EXCLUDED_DEPENDENCY_DIRS.has(nameLow);
    const matchesExplicit = explicitExcludedDirs.has(nameLow);
    if (entry.isIgnored || isExcludedDep) {
      if (includeAllIgnoredAndDeps || matchesExplicit) {
        pushEntry(entry.path, entry.isDir, Boolean(entry.isIgnored));
        if (entry.isDir) {
          enqueueDir(entry.path, 1, Boolean(entry.isIgnored));
        }
      }
    }
  }

  // 针对显式深层路径前缀（如 `packages/vendor`、`path:third_party/legacy`）直接补充种子目录
  for (const rawPrefix of explicitPathPrefixes) {
    let clean = rawPrefix.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (mountLabel && clean.toLowerCase().startsWith(`${mountLabel.toLowerCase()}/`)) {
      clean = clean.slice(mountLabel.length + 1);
    }
    if (!clean || clean.includes('*') || clean.includes('?')) continue;
    const segs = clean.split('/').filter(Boolean);
    if (segs.some((seg) => explicitExcludedDirs.has(seg.toLowerCase()))) {
      enqueueDir(clean, 1, false);
    }
  }

  let scannedDirs = 0;
  while (
    queue.length > 0 &&
    scannedDirs < IGNORED_SUPPLEMENT_MAX_DIRS &&
    collected.length < IGNORED_SUPPLEMENT_MAX_ENTRIES
  ) {
    if (isCancelled()) return [];
    const current = queue.shift()!;
    scannedDirs += 1;
    const children = await readDirSafe(current.dir);
    if (isCancelled()) return [];

    for (const child of children) {
      if (child.name.toLowerCase() === '.git') continue;
      const childIgnored = current.inheritedIgnored || Boolean(child.isIgnored);
      pushEntry(child.path, child.isDir, childIgnored);
      if (collected.length >= IGNORED_SUPPLEMENT_MAX_ENTRIES) break;
      if (child.isDir && current.depth < IGNORED_SUPPLEMENT_MAX_DEPTH) {
        enqueueDir(child.path, current.depth + 1, childIgnored);
      }
    }
  }

  return collected;
}

const EMPTY_DIRS: string[] = [];
const EMPTY_MENTIONS_CACHE: Record<string, readonly MentionCandidate__Output[]> = Object.freeze({});
/** 兜底静默对账周期（ms）：配合 watcher + Git 增量感知 + 回合结算刷新，避免高频多仓轮询（BUG 0087）。 */
const FALLBACK_REVALIDATE_INTERVAL_MS = 12_000;
const MOUNT_NODE_SEP = '::';
const action =
  'inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-emphasis';
const headerAction =
  'inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-35';

function encodeMountNodeId(mountId: string, relPath: string): string {
  return `${mountId}${MOUNT_NODE_SEP}${relPath}`;
}

function decodeMountNodeId(nodeId: string): { mountId: string; relPath: string } | null {
  const sepIdx = nodeId.indexOf(MOUNT_NODE_SEP);
  if (sepIdx <= 0) return null;
  return {
    mountId: nodeId.slice(0, sepIdx),
    relPath: nodeId.slice(sepIdx + MOUNT_NODE_SEP.length),
  };
}

// ==============================
// 导出文件树错误归类类型与辅助函数
// ==============================

/** 局部子目录非 NOT_FOUND 错误条目（用于紧凑行内提示，避免顶出整栏错误块）。 */
export interface ScopedTreeDirError {
  readonly key: string;
  readonly root: string;
  readonly dir: string;
  readonly mountLabel?: string;
  readonly message: string;
}

/** 文件树错误分层归类结果（`BUG 0131`）。 */
export interface FileTreeErrorResolution {
  /** 仅当全部有效根目录都无法加载且文件树无内容可展示时非空，用于渲染整栏空态错误块。 */
  readonly blockingRootError: string | null;
  /** 多挂载场景下仅个别挂载根目录失败时的按根隔离错误映射。 */
  readonly mountRootErrors: Readonly<Record<string, string>>;
  /** 非空子目录的非 NOT_FOUND 错误（如单目录无权限）列表。 */
  readonly scopedDirErrors: readonly ScopedTreeDirError[];
}

// ==============================
// 私有错误文案归纳辅助
// ==============================

function summarizeTreeErrorReason(message: string): string {
  const lng = getActiveRendererLocale();
  if (/permission[_ ]?denied|EACCES|EPERM|access denied|无权限|没有.*权限|权限不足|拒绝访问/i.test(message)) {
    return rendererI18n.t('rightSide:files.tree.noPermission', { lng });
  }
  if (isNotFoundError(message)) {
    return rendererI18n.t('rightSide:files.tree.folderNotFound', { lng });
  }
  return rendererI18n.t('rightSide:files.tree.unreadable', { lng });
}

// ==============================
// 导出文件树错误分层与面板组件
// ==============================

/**
 * 将 `treeErrors` 按「整栏阻断根错误 / 多挂载单根局部错误 / 非空子目录局部错误」严格分层（`BUG 0131`）：
 * - 非空子目录的 `NOT_FOUND` 错误视作已删除陈旧目录（由 store 自动剪枝），绝不向用户报错；
 * - 仅当全部有效根目录均失败且无可展示目录内容时，才触发整栏阻断型错误卡片。
 */
export function classifyFileTreeErrors(options: {
  readonly treeErrors: Readonly<Record<string, string>>;
  readonly isMultiMount: boolean;
  readonly activeRoots: readonly string[];
  readonly mountLabelsByRoot?: ReadonlyMap<string, string>;
  readonly hasAnyLoadedDirectory: boolean;
}): FileTreeErrorResolution {
  const mountRootErrors: Record<string, string> = {};
  const scopedDirErrors: ScopedTreeDirError[] = [];

  for (const [key, message] of Object.entries(options.treeErrors)) {
    const sep = key.indexOf(MOUNT_NODE_SEP);
    if (sep <= 0) continue;
    const targetRoot = key.slice(0, sep);
    const dir = key.slice(sep + MOUNT_NODE_SEP.length);
    if (dir === '') {
      mountRootErrors[targetRoot] = message;
    } else if (!isNotFoundError(message)) {
      scopedDirErrors.push({
        key,
        root: targetRoot,
        dir,
        mountLabel: options.mountLabelsByRoot?.get(targetRoot),
        message,
      });
    }
  }

  const rootErrorValues = Object.values(mountRootErrors);
  const allActiveRootsFailed =
    options.activeRoots.length > 0 &&
    options.activeRoots.every((r) => mountRootErrors[r] !== undefined);
  const blockingRootError =
    !options.hasAnyLoadedDirectory &&
    rootErrorValues.length > 0 &&
    (!options.isMultiMount || allActiveRootsFailed)
      ? rootErrorValues[0]!
      : null;

  return {
    blockingRootError,
    mountRootErrors: blockingRootError ? {} : mountRootErrors,
    scopedDirErrors: blockingRootError ? [] : scopedDirErrors,
  };
}

/**
 * `[Renderer]` 右侧协作面板工作区文件树、增量搜索与文件预览抽屉组合容器。
 *
 * @remarks
 * 承接 `design/0008`、`design/0010`、`design/0016`、`design/0024` 与 `incidents/0017`：
 * - 多挂载仓库下以统一顶层折叠节点组织目录树，选中文件时自动展开祖先路径并滚动定位；
 * - 内置 12 秒静默兜底对账、标签拖曳引用插入与本地文件右键菜单，卸载时自动清理定时与订阅句柄；
 * - 预览抽屉展开与最大化状态与 `ui.store` 联动，切回普通模式时恢复持久化的目录折叠偏好。
 *
 * @param props - 组件属性 {@link RightFilesPaneProps}
 * @returns 工作区文件树与预览抽屉节点
 */
export const RightFilesPane: React.FC<RightFilesPaneProps> = ({
  paneIdx,
  pane,
  inlineDetail = false,
  isMobileViewport = false,
  className,
}) => {
  const { t } = useAppTranslation(['rightSide', 'common']);
  const session = useSessionStore((state) => state.view.session);
  const activeSessionId = useSessionStore((state) => state.activeSessionId);
  const storeWorkspaceRoot = useWorkspaceStore((state) => state.workspaceRoot);
  const projectsById = useProjectStore((state) => state.projectsById);
  const activeMountIdBySession = useProjectStore((state) => state.activeMountIdBySession);
  const { mounts, activeMount, setActiveMountId } = useEffectiveMounts();
  const activeNodeId = useSessionStore((s) => s.activeSessionKey?.nodeId ?? null);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId ?? s.activeNodeId);
  const targetLocalNodeId = activeNodeId ?? focusedNodeId;
  const nodeHomeDir = useConnectionStore((s) => resolveNodeHomeDir(s, targetLocalNodeId));
  const rightOpen = useUiStore((state) => state.rightOpen);
  const isWindowVisible = useUiStore((state) => state.isWindowVisible);
  const rowHeight = useUiStore((state) => state.resolvedFonts.fileTreeRowHeightPx);
  const resolvedMotionMode = useUiStore((state) => state.resolvedMotionMode);
  const filesTreeCollapsed = useUiStore((state) => state.filesTreeCollapsed);
  const filesTreeWidthPx = useUiStore((state) => state.filesTreeWidthPx);
  const rightDragging = useUiStore((state) => state.rightDragging);
  const filePreviewMaximizedPane = useUiStore((state) => state.filePreviewMaximizedPane);
  const { isExpanding: isSheetExpanding } = useSheetExpandPhaseContext();
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const isPaneMaximized = !isMobileViewport && filePreviewMaximizedPane === paneIdx;
  const [zenTreeOverrideOpen, setZenTreeOverrideOpen] = React.useState(false);
  const paneRef = React.useRef<HTMLDivElement | null>(null);
  const [paneContainerWidthPx, setPaneContainerWidthPx] = React.useState(0);
  const [dragTreeWidthPx, setDragTreeWidthPx] = React.useState<number | null>(null);
  const [isResizingTree, setIsResizingTree] = React.useState(false);
  const treeResizeCleanupRef = React.useRef<((shouldPersist?: boolean) => void) | null>(null);

  // 监测「文件」面板容器宽度以动态钳制右侧文件树上限（Sheet 缩放 / 窗口变窄防溢出，VerdorDesktop#25）。
  React.useEffect(() => {
    const el = paneRef.current;
    if (!el) return;
    const syncWidth = () => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > 0) {
        setPaneContainerWidthPx((prev) => (prev === next ? prev : next));
      }
    };
    syncWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(syncWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  React.useEffect(() => {
    return () => {
      // 卸载清理严禁覆盖用户持久化宽度偏好
      treeResizeCleanupRef.current?.(false);
    };
  }, []);

  // 进入或退出最大化预览时重置禅模式临时文件树覆写态，确保退出后严格还原用户的持久化折叠偏好（BUG 0178）。
  React.useEffect(() => {
    setZenTreeOverrideOpen(false);
  }, [isPaneMaximized]);

  // 有挂载/工作区的会话读取活跃项目；无挂载自由对话与 Welcome 未选项目时均自动回落至节点主目录（$HOME，单层懒加载）；
  // 切入新项目会话且 `view.session` 尚未水合的瞬时窗口禁止误闪 `$HOME`（design/0102）。
  const projectRoot = session
    ? resolveSessionFocusWorkspaceRoot(session, projectsById, activeMountIdBySession)
    : activeSessionId
      ? sanitizeWorkspaceRpcRoot(storeWorkspaceRoot)
      : sanitizeWorkspaceRpcRoot(activeMount?.activeTargetPath || activeMount?.originRootPath || '');
  const isHomeRoot =
    (!activeSessionId || session !== null) &&
    !projectRoot &&
    mounts.length === 0 &&
    Boolean(nodeHomeDir);
  const root = projectRoot || (isHomeRoot ? nodeHomeDir : '');

  const mountItems = React.useMemo<MountTreeItem[]>(() => {
    const out: MountTreeItem[] = [];
    const seenRoots = new Set<string>();
    for (const mount of mounts) {
      const mountRoot = (mount.activeTargetPath || mount.originRootPath || '').trim();
      if (!mountRoot || seenRoots.has(mountRoot)) continue;
      seenRoots.add(mountRoot);
      out.push({
        mountId: mount.mountId,
        root: mountRoot,
        label: mount.mountAlias || getFileBasename(mountRoot) || mount.mountId,
        branch: mount.activeWorktreeBranch || '',
        isMissing: mount.status === 'missing',
      });
    }
    return out;
  }, [mounts]);

  const isMultiMount = mountItems.length >= 2;
  const mountById = React.useMemo(() => {
    const map = new Map<string, MountTreeItem>();
    for (const item of mountItems) map.set(item.mountId, item);
    return map;
  }, [mountItems]);
  const mountByRoot = React.useMemo(() => {
    const map = new Map<string, MountTreeItem>();
    for (const item of mountItems) map.set(item.root, item);
    return map;
  }, [mountItems]);
  const activeRoots = React.useMemo(
    () => (isMultiMount ? mountItems.map((m) => m.root) : root ? [root] : []),
    [isMultiMount, mountItems, root],
  );

  // 多项目纵向文件树中各项目根节点的展开状态（默认展开活跃项目或首个项目，避免首屏过长）。
  const [expandedMountIds, setExpandedMountIds] = React.useState<string[]>(() => {
    const first = activeMount?.mountId || mountItems[0]?.mountId;
    return first ? [first] : [];
  });

  // 挂载列表变更时保留仍存在的展开项，并在首次进入多挂载时自动展开活跃项目。
  React.useEffect(() => {
    if (!isMultiMount) return;
    setExpandedMountIds((prev) => {
      const valid = prev.filter((id) => mountById.has(id));
      if (valid.length > 0) return valid;
      const fallback = activeMount?.mountId || mountItems[0]?.mountId;
      return fallback ? [fallback] : [];
    });
  }, [activeMount?.mountId, isMultiMount, mountById, mountItems]);

  const directoryCache = useWorkspaceStore((state) => state.directoryCache);
  const expandedDirsMap = useWorkspaceStore((state) => state.expandedDirs);
  const expanded = useWorkspaceStore((state) => state.expandedDirs[root] ?? EMPTY_DIRS);
  const unsupported = useWorkspaceStore((state) => state.supportsFsRpc === false);
  const revealFileRequest = useWorkspaceStore((state) => state.revealFileRequest);
  const gitStatusByRoot = useWorkspaceStore((state) => state.gitStatusByRoot);
  const gitStatus = gitStatusByRoot[root];

  const [query, setQuery] = React.useState(pane.fsFilter.trim());
  const [searchOptions, setSearchOptions] = React.useState<WorkspaceFileSearchOptions>(() => ({
    ...DEFAULT_FILE_SEARCH_OPTIONS,
  }));
  const [rawFoundEntries, setRawFoundEntries] = React.useState<SearchResultEntry[]>([]);
  const [searching, setSearching] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);
  const [searchError, setSearchError] = React.useState<string | null>(null);
  const [searchAttempt, setSearchAttempt] = React.useState(0);
  const [treeErrors, setTreeErrors] = React.useState<Record<string, string>>({});
  const lastClickedTreeTargetRef = React.useRef<string | null>(null);
  const lastAutoRevealedTargetRef = React.useRef<string | null>(null);
  const normalTreeScrollRef = React.useRef<HTMLDivElement | null>(null);
  const savedNormalScrollTopRef = React.useRef<number | null>(null);
  const skipNextScrollRestoreRef = React.useRef(false);
  const wasSearchTreeRef = React.useRef(false);
  const [searchExpandedDelta, setSearchExpandedDelta] = React.useState<{
    readonly term: string;
    readonly added: readonly string[];
    readonly removed: readonly string[];
  }>({ term: '', added: EMPTY_DIRS, removed: EMPTY_DIRS });

  const activeExternalTab = React.useMemo(
    () =>
      pane.selectedItemPath
        ? pane.openFileTabs.find(
            (tab) =>
              (tab.isExternal || tab.root === EXTERNAL_WORKSPACE_ROOT) &&
              tab.path === pane.selectedItemPath &&
              (!pane.selectedItemRoot || pane.selectedItemRoot === EXTERNAL_WORKSPACE_ROOT || tab.root === pane.selectedItemRoot),
          ) ?? null
        : null,
    [pane.openFileTabs, pane.selectedItemPath, pane.selectedItemRoot],
  );
  const activeWorkspaceTab = React.useMemo(
    () =>
      !activeExternalTab && pane.selectedItemPath
        ? pane.openFileTabs.find(
            (tab) =>
              !tab.isExternal &&
              tab.root !== EXTERNAL_WORKSPACE_ROOT &&
              tab.path === pane.selectedItemPath &&
              (!pane.selectedItemRoot || tab.root === pane.selectedItemRoot),
          ) ??
          pane.openFileTabs.find(
            (tab) =>
              !tab.isExternal &&
              tab.root !== EXTERNAL_WORKSPACE_ROOT &&
              tab.path === pane.selectedItemPath,
          ) ??
          null
        : null,
    [activeExternalTab, pane.openFileTabs, pane.selectedItemPath, pane.selectedItemRoot],
  );
  const externalTabs = React.useMemo(
    () =>
      pane.openFileTabs.filter(
        (tab) => tab.isExternal || tab.root === EXTERNAL_WORKSPACE_ROOT,
      ),
    [pane.openFileTabs],
  );
  const isExternalSheet = Boolean(activeExternalTab);
  const selectedWorkspaceRoot = !isExternalSheet
    ? (pane.selectedItemRoot && pane.selectedItemRoot !== EXTERNAL_WORKSPACE_ROOT
        ? pane.selectedItemRoot
        : activeWorkspaceTab?.root || root)
    : '';
  const selected =
    !isExternalSheet && pane.selectedItemPath && selectedWorkspaceRoot
      ? tryNormalizeWorkspaceRelativePath(selectedWorkspaceRoot, pane.selectedItemPath)
      : null;
  const activeSheetRoot = isExternalSheet ? EXTERNAL_WORKSPACE_ROOT : selectedWorkspaceRoot;
  const activeSheetPath = isExternalSheet ? activeExternalTab!.path : selected;

  const paneFilterTrimmed = pane.fsFilter.trim();
  const hasActiveTargetFilter = searchOptions.targetType !== 'all';
  const search = Boolean(paneFilterTrimmed) || hasActiveTargetFilter;
  const flat = search || unsupported;
  const term = paneFilterTrimmed ? query : '';
  const isDebouncePending = Boolean(paneFilterTrimmed) && term !== paneFilterTrimmed;
  const normalizedSearchTerm = term.normalize('NFC');
  const parsedSearchQuery = React.useMemo(
    () => parseWorkspaceFileSearchQuery(normalizedSearchTerm, searchOptions.patternMode),
    [normalizedSearchTerm, searchOptions.patternMode],
  );
  const explicitExcludedDirs = React.useMemo(
    () => collectExplicitlyMentionedExcludedDirs(parsedSearchQuery),
    [parsedSearchQuery],
  );
  const needsIgnoredSupplement =
    search &&
    !unsupported &&
    (!searchOptions.excludeIgnoredAndDeps || explicitExcludedDirs.size > 0);
  const needsExpandedRecall =
    search &&
    (searchOptions.caseSensitive ||
      searchOptions.exactMatch ||
      !searchOptions.excludeIgnoredAndDeps ||
      searchOptions.patternMode !== 'plain' ||
      searchOptions.targetType !== 'all' ||
      parsedSearchQuery.extensionGroups.length > 0 ||
      parsedSearchQuery.paths.length > 0 ||
      parsedSearchQuery.names.length > 0 ||
      parsedSearchQuery.excludeTerms.length > 0 ||
      parsedSearchQuery.excludePaths.length > 0 ||
      parsedSearchQuery.excludeNames.length > 0 ||
      parsedSearchQuery.excludeExtensions.length > 0 ||
      parsedSearchQuery.explicitTargetType !== null);
  const limit = search ? (needsExpandedRecall ? 500 : 200) : 300;
  // 仅在搜索/扁平模式下订阅 mentionsCache，避免常规文件树随 Composer `@` 补全缓存更新而重渲染（BUG 0087）。
  const mentionsCache = useWorkspaceStore((state) => (flat ? state.mentionsCache : EMPTY_MENTIONS_CACHE));
  const ws = useWorkspaceStore.getState;
  const ui = useUiStore.getState;
  const canOpenLocalFiles = useCanOpenLocalFiles(targetLocalNodeId);
  const isRemoteNode = useConnectionStore((s) => {
    const nid = (targetLocalNodeId ?? '').trim();
    if (s.devices.length > 0 && nid) {
      const dev = s.devicesById[nid];
      return Boolean(dev && !dev.isLocalTransport);
    }
    return s.connection.status === 'connected' && s.connection.isLocalTransport === false;
  });
  const canPickLocalFile =
    !isRemoteNode &&
    getPlatformCapabilities().runtime === 'electron' &&
    typeof getVerdorClient().selectFile === 'function';
  const [isExternalDragOver, setIsExternalDragOver] = React.useState(false);

  // 记录本次 revealFileRequest 触发前，多挂载模式下目标仓库根节点是否原本处于折叠态，
  // 供 FileTree 执行「先滑向折叠项目根 -> 展开 -> 逐级滑向子目录与目标文件」的平滑寻路。
  const [revealCollapsedMount, setRevealCollapsedMount] = React.useState<{
    readonly nonce: number;
    readonly mountId: string | null;
  }>({ nonce: -1, mountId: null });

  const currentRevealNonce = revealFileRequest?.nonce ?? -1;
  if (isMultiMount && revealFileRequest && revealCollapsedMount.nonce !== currentRevealNonce) {
    const matched = mountByRoot.get(revealFileRequest.root);
    const wasCollapsed = Boolean(matched && !expandedMountIds.includes(matched.mountId));
    setRevealCollapsedMount({
      nonce: currentRevealNonce,
      mountId: wasCollapsed && matched ? matched.mountId : null,
    });
  }

  // BUG 0049：当 revealFileRequest 指向多挂载中的某个仓库时，自动展开该仓库根节点。
  React.useEffect(() => {
    if (!isMultiMount || !revealFileRequest?.root) return;
    const matched = mountByRoot.get(revealFileRequest.root);
    if (!matched) return;
    setExpandedMountIds((prev) => (prev.includes(matched.mountId) ? prev : [...prev, matched.mountId]));
  }, [isMultiMount, mountByRoot, revealFileRequest]);

  // BUG 0049：当打开/切换选中的工作区文件（非树内直接点击）时，自动展开父目录并滚动定位右侧目录树。
  React.useEffect(() => {
    if (!rightOpen || isExternalSheet || !selectedWorkspaceRoot || !selected) return;
    const targetKey = `${selectedWorkspaceRoot}::${selected}`;
    if (lastClickedTreeTargetRef.current === targetKey) {
      lastClickedTreeTargetRef.current = null;
      lastAutoRevealedTargetRef.current = targetKey;
      return;
    }
    if (lastAutoRevealedTargetRef.current === targetKey) return;
    lastAutoRevealedTargetRef.current = targetKey;
    const currentReq = ws().revealFileRequest;
    if (currentReq && currentReq.root === selectedWorkspaceRoot && currentReq.path === selected) {
      return;
    }
    ws().revealFileInTree(selectedWorkspaceRoot, selected);
  }, [isExternalSheet, rightOpen, selected, selectedWorkspaceRoot, ws]);

  // 同步受控 `pane.fsFilter`（含清空与外部 Store 恢复/写入），防止外部改写 `pane.fsFilter` 后 `query` 失步死锁。
  React.useEffect(() => {
    if (!paneFilterTrimmed) {
      if (query) setQuery('');
      return;
    }
    if (query === paneFilterTrimmed) return;
    if (typeof window === 'undefined') {
      setQuery(paneFilterTrimmed);
      return;
    }
    const timer = window.setTimeout(() => {
      setQuery(paneFilterTrimmed);
    }, 160);
    return () => window.clearTimeout(timer);
  }, [paneFilterTrimmed, query]);

  // 退出搜索/扁平态时同步清空上一轮原始候选集，杜绝二次键入前 160ms 闪现旧结果树。
  React.useEffect(() => {
    if (!flat) {
      setRawFoundEntries([]);
      setSearchError(null);
      setSearching(false);
    }
  }, [flat]);

  const openPathsByRoot = React.useMemo(() => {
    const map = new Map<string, string[]>();
    for (const tab of pane.openFileTabs) {
      if (tab.isExternal || tab.root === EXTERNAL_WORKSPACE_ROOT) continue;
      const tabRoot = tab.root || root;
      if (!tabRoot) continue;
      const list = map.get(tabRoot) ?? [];
      if (!list.includes(tab.path)) list.push(tab.path);
      map.set(tabRoot, list);
    }
    if (selected && selectedWorkspaceRoot) {
      const list = map.get(selectedWorkspaceRoot) ?? [];
      if (!list.includes(selected)) list.push(selected);
      map.set(selectedWorkspaceRoot, list);
    }
    return map;
  }, [pane.openFileTabs, root, selected, selectedWorkspaceRoot]);

  // 为全部挂载项目注册监听并在面板展开时错帧异步拉取 Git 状态与工作区文件校验，避免与切页首帧争抢主线程。
  // 离开主目录（$HOME）浏览态或面板卸载时立即释放 $HOME watcher（design/0102 §2.2）。
  const activeRootsKey = activeRoots.join('\n');
  React.useEffect(() => {
    if (activeRoots.length === 0) return;
    const homeRootToCleanup = isHomeRoot && root ? root : '';
    for (const targetRoot of activeRoots) {
      ws().ensureWorkspaceWatch(targetRoot);
    }
    let cancelScheduled: (() => void) | undefined;
    if (rightOpen) {
      const triggerRefresh = () => {
        for (const targetRoot of activeRoots) {
          const isPrimary = targetRoot === root;
          if (!isHomeRoot) {
            void ws().loadWorkspaceGit(targetRoot, {
              silent: Boolean(ws().gitStatusByRoot[targetRoot]),
              background: !isPrimary,
            });
          }
          void ws().revalidateWorkspaceFiles(targetRoot, openPathsByRoot.get(targetRoot) ?? []);
        }
      };
      if (!isBrowserAsyncRenderRuntime()) {
        triggerRefresh();
      } else {
        cancelScheduled = scheduleAfterPaintTransition(triggerRefresh, 1);
      }
    }
    return () => {
      cancelScheduled?.();
      if (homeRootToCleanup) {
        ws().unwatchWorkspaceRoot(homeRootToCleanup);
      }
    };
  }, [activeRootsKey, isHomeRoot, rightOpen, root, ws]); // eslint-disable-line react-hooks/exhaustive-deps

  // BUG 0050 / 0087：前台可见且文件面板展开时，低频兜底静默对账可见目录（无变动零重渲染、不清 mentionsCache），
  // 兜底深层未监听目录或外部进程新建文件，同时在窗口隐藏/最小化时立即暂停。
  React.useEffect(() => {
    if (!rightOpen || !isWindowVisible || activeRoots.length === 0) return;
    const timer = setInterval(() => {
      for (const targetRoot of activeRoots) {
        void ws().revalidateWorkspaceFiles(targetRoot, []);
      }
    }, FALLBACK_REVALIDATE_INTERVAL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [activeRoots, activeRootsKey, isWindowVisible, rightOpen, ws]);

  // 按需加载目录树：单根加载当前 root 及其展开目录；多根加载所有已展开项目的根目录及其展开子目录。
  React.useEffect(() => {
    if (activeRoots.length === 0 || !rightOpen || flat) return;
    let active = true;
    const targets: Array<{ targetRoot: string; dir: string }> = [];
    if (isMultiMount) {
      for (const m of mountItems) {
        if (m.isMissing || !expandedMountIds.includes(m.mountId)) continue;
        const mExpanded = expandedDirsMap[m.root] ?? EMPTY_DIRS;
        for (const dir of ['', ...mExpanded]) {
          targets.push({ targetRoot: m.root, dir });
        }
      }
    } else if (root) {
      for (const dir of ['', ...expanded]) {
        targets.push({ targetRoot: root, dir });
      }
    }
    // 同一目录的在途读取由 store 合并；缓存更新后重新订阅，避免其他目录成功时丢失失败结果。
    const missing = new Set<string>();
    for (const { targetRoot, dir } of targets) {
      const key = `${targetRoot}::${dir}`;
      if (directoryCache[key]) continue;
      missing.add(key);
      if (treeErrors[key] !== undefined) continue;
      void ws().loadDirectory(targetRoot, dir).catch((error: unknown) => {
        if (!active) return;
        // BUG 0131：非空子目录已不存在时自动剪枝 expandedDirs，绝不写入全局 treeErrors。
        if (dir !== '' && isNotFoundError(error)) {
          ws().pruneExpandedDir(targetRoot, dir);
          return;
        }
        setTreeErrors((prev) => ({ ...prev, [key]: String(error) }));
      });
    }
    if (Object.keys(treeErrors).some((key) => !missing.has(key))) {
      setTreeErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => missing.has(key))));
    }
    return () => {
      active = false;
    };
  }, [
    activeRoots.length,
    treeErrors,
    directoryCache,
    expanded,
    expandedDirsMap,
    expandedMountIds,
    flat,
    isMultiMount,
    mountItems,
    rightOpen,
    root,
    ws,
  ]);

  // 树形文件/目录三阶段搜索（支持跨多仓别名剥离、限定词锚点提取、忽略/依赖目录穿透补齐与严格过滤，VerdorDesktop#26）。
  // 仅在已有非空缓存条目被外部驱逐（1 -> 0）时递增序号触发重拉，防止多仓检索中一仓回写缓存、另一仓为空时
  // 意外触发 cleanup 取消在途 Promise.all 导致永久停留在加载态（BUG 0173）。
  const allMountLabels = React.useMemo(() => mountItems.map((m) => m.label), [mountItems]);
  const backendSearchQueries = React.useMemo(
    () =>
      search
        ? extractBackendSearchQueries(parsedSearchQuery, searchOptions)
        : [''],
    [parsedSearchQuery, search, searchOptions],
  );
  const backendQueriesKey = backendSearchQueries.join('\u0000');
  const explicitExcludedDirsKey = React.useMemo(
    () => Array.from(explicitExcludedDirs).sort().join('\u0000'),
    [explicitExcludedDirs],
  );

  const resolveQueriesForRoot = React.useCallback(
    (targetRoot: string): readonly string[] => {
      if (!isMultiMount) return backendSearchQueries;
      const mountLabel = mountByRoot.get(targetRoot)?.label;
      const out: string[] = [];
      for (const bq of backendSearchQueries) {
        const resolved = resolveBackendQueryForMount(bq, mountLabel, allMountLabels);
        if (!resolved.skipMount) {
          out.push(resolved.query);
        }
      }
      return Array.from(new Set(out));
    },
    [allMountLabels, backendSearchQueries, isMultiMount, mountByRoot],
  );

  const mentionEvictionSeqRef = React.useRef(0);
  const prevSearchCacheStateRef = React.useRef<{ readonly sig: string; readonly mask: string } | null>(
    null,
  );
  const currentSearchSig = `${activeRootsKey}::${backendQueriesKey}::${limit}::${searchAttempt}::${needsIgnoredSupplement ? '1' : '0'}::${explicitExcludedDirsKey}`;
  const currentSearchCacheMask = activeRoots
    .flatMap((r) =>
      resolveQueriesForRoot(r).map((bq) =>
        mentionsCache[`${r}::${bq.normalize('NFC')}::${limit}`]?.length ? '1' : '0',
      ),
    )
    .join('');
  if (
    prevSearchCacheStateRef.current &&
    prevSearchCacheStateRef.current.sig === currentSearchSig &&
    prevSearchCacheStateRef.current.mask.length === currentSearchCacheMask.length
  ) {
    for (let i = 0; i < currentSearchCacheMask.length; i += 1) {
      if (prevSearchCacheStateRef.current.mask[i] === '1' && currentSearchCacheMask[i] === '0') {
        mentionEvictionSeqRef.current += 1;
        break;
      }
    }
  }
  prevSearchCacheStateRef.current = { sig: currentSearchSig, mask: currentSearchCacheMask };
  const mentionEvictionSeq = mentionEvictionSeqRef.current;

  React.useEffect(() => {
    if (activeRoots.length === 0 || !rightOpen || !flat || isDebouncePending) {
      return;
    }

    // 主目录模式下严禁调用 CompleteMention 或递归穿透扫描，仅基于当前已展开并缓存的目录项执行本地过滤（防 macOS TCC 弹窗）。
    if (isHomeRoot) {
      const localEntries = root
        ? collectSearchEntriesForRoot({
            root,
            term: normalizedSearchTerm,
            candidates: [],
            directoryCache,
            includeAllCachedEntries: true,
          })
        : [];
      setRawFoundEntries(localEntries);
      setSearching(false);
      setSearchError(null);
      return;
    }

    const latestMentionsCache = ws().mentionsCache;
    const toSearchEntries = (
      targetRoot: string,
      candidates: readonly MentionCandidate__Output[],
      extraEntries: readonly SearchResultEntry[] = [],
    ): SearchResultEntry[] => {
      const mount = mountByRoot.get(targetRoot);
      const base = collectSearchEntriesForRoot({
        root: targetRoot,
        term: normalizedSearchTerm,
        candidates,
        directoryCache,
        mountId: mount?.mountId,
        mountLabel: isMultiMount ? mount?.label : undefined,
        includeAllCachedEntries: search,
      });
      if (extraEntries.length === 0) return base;
      const byPath = new Map<string, SearchResultEntry>();
      for (const item of base) byPath.set(item.path, item);
      for (const item of extraEntries) {
        const prev = byPath.get(item.path);
        if (!prev) {
          byPath.set(item.path, item);
        } else {
          byPath.set(item.path, {
            ...prev,
            isDir: prev.isDir || item.isDir,
            ...(prev.isIgnored || item.isIgnored ? { isIgnored: true } : {}),
          });
        }
      }
      return Array.from(byPath.values());
    };

    const allCached =
      !needsIgnoredSupplement &&
      activeRoots.every((r) => {
        const rootQueries = resolveQueriesForRoot(r);
        return rootQueries.every((bq) =>
          Boolean(latestMentionsCache[`${r}::${bq.normalize('NFC')}::${limit}`]?.length),
        );
      });
    if (allCached) {
      const merged = activeRoots.flatMap((r) => {
        const rootQueries = resolveQueriesForRoot(r);
        if (rootQueries.length === 0) return [];
        const rootCandidates = rootQueries.flatMap(
          (bq) => latestMentionsCache[`${r}::${bq.normalize('NFC')}::${limit}`] ?? [],
        );
        return toSearchEntries(r, rootCandidates);
      });
      setRawFoundEntries(merged);
      setSearching(false);
      setSearchError(null);
      return;
    }

    setSearching(true);
    setSearchError(null);
    let active = true;
    const secondaryExtAnchor =
      search &&
      parsedSearchQuery.terms.length === 0 &&
      parsedSearchQuery.names.length === 0 &&
      parsedSearchQuery.paths.length > 0 &&
      parsedSearchQuery.extensionGroups.length > 0 &&
      parsedSearchQuery.extensionGroups[0]![0]
        ? `.${parsedSearchQuery.extensionGroups[0]![0]!.toLowerCase()}`
        : null;
    const explicitPathPrefixes = [
      ...parsedSearchQuery.paths.map((p) => p.text),
      ...parsedSearchQuery.terms.filter((t) => t.scope === 'path').map((t) => t.text),
    ];

    void Promise.all(
      activeRoots.map(async (targetRoot) => {
        const mount = mountByRoot.get(targetRoot);
        const rootQueries = resolveQueriesForRoot(targetRoot);
        if (rootQueries.length === 0) return [];
        const groups = await Promise.all(
          rootQueries.map((bq) => ws().completeMention(targetRoot, bq.normalize('NFC'), limit)),
        );
        let mergedCandidates = groups.flat();
        // 当仅用 `path:` 与 `ext:` 组合且路径初筛触顶时，补充按扩展名锚点召回并集，避免大目录下漏检。
        if (
          secondaryExtAnchor &&
          !rootQueries.includes(secondaryExtAnchor) &&
          groups.some((items) => items.length >= limit)
        ) {
          const extra = await ws().completeMention(targetRoot, secondaryExtAnchor, limit);
          mergedCandidates = [...mergedCandidates, ...extra];
        }
        let ignoredSupplement: SearchResultEntry[] = [];
        if (needsIgnoredSupplement && active) {
          const baseClient = getVerdorClient();
          const scopedNodeId = (targetLocalNodeId ?? ws().activeNodeId ?? '').trim();
          const fsClient =
            scopedNodeId && scopedNodeId !== 'default' && typeof baseClient.forNode === 'function'
              ? baseClient.forNode(scopedNodeId)
              : baseClient;
          ignoredSupplement = await collectIgnoredSupplementEntries({
            root: targetRoot,
            mountId: mount?.mountId,
            mountLabel: isMultiMount ? mount?.label : undefined,
            includeAllIgnoredAndDeps: !searchOptions.excludeIgnoredAndDeps,
            explicitExcludedDirs,
            explicitPathPrefixes,
            getCachedDir: (r, dir) => ws().directoryCache[`${r}::${dir}`],
            loadDirectory: async (r, dir, includeIgnored) => {
              if (typeof fsClient.listDirectory !== 'function') return [];
              const res = await fsClient.listDirectory({
                workspaceRoot: r,
                relativeDir: dir,
                includeIgnored,
              });
              return res?.entries ?? [];
            },
            isCancelled: () => !active,
          });
        }
        return toSearchEntries(targetRoot, mergedCandidates, ignoredSupplement);
      }),
    )
      .then(
        (groups) => {
          if (active) setRawFoundEntries(groups.flat());
        },
        (error: unknown) => {
          if (active) {
            setRawFoundEntries([]);
            setSearchError(String(error));
          }
        },
      )
      .finally(() => {
        if (active) setSearching(false);
      });
    return () => {
      active = false;
    };
  }, [
    activeRoots,
    activeRootsKey,
    backendQueriesKey,
    directoryCache,
    explicitExcludedDirs,
    explicitExcludedDirsKey,
    flat,
    isDebouncePending,
    isHomeRoot,
    isMultiMount,
    limit,
    mentionEvictionSeq,
    mountByRoot,
    needsIgnoredSupplement,
    normalizedSearchTerm,
    parsedSearchQuery,
    resolveQueriesForRoot,
    rightOpen,
    root,
    search,
    searchAttempt,
    searchOptions.excludeIgnoredAndDeps,
    targetLocalNodeId,
    ws,
  ]);

  const searchEvaluation = React.useMemo(() => {
    if (!search) {
      return {
        entries: rawFoundEntries,
        usedFuzzyFallback: false,
        syntaxError: null,
        parsed: parsedSearchQuery,
        effectiveOptions: searchOptions,
      };
    }
    // 首次键入防抖窗口期内禁止向视图透出上一轮旧缓存或未过滤项。
    if (isDebouncePending && !normalizedSearchTerm) {
      return {
        entries: [] as readonly SearchResultEntry[],
        usedFuzzyFallback: false,
        syntaxError: null,
        parsed: parsedSearchQuery,
        effectiveOptions: searchOptions,
      };
    }
    return evaluateWorkspaceFileSearch(
      rawFoundEntries,
      normalizedSearchTerm,
      isHomeRoot ? { ...searchOptions, excludeIgnoredAndDeps: false } : searchOptions,
    );
  }, [isDebouncePending, isHomeRoot, normalizedSearchTerm, parsedSearchQuery, rawFoundEntries, search, searchOptions]);
  const foundEntries = searchEvaluation.entries;
  const effectiveSearching = searching || isDebouncePending;

  // 单挂载目录映射。
  const singleDirectories = React.useMemo(() => {
    if (isMultiMount || !root) return {};
    const prefix = `${root}::`;
    return Object.fromEntries(
      Object.entries(directoryCache)
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, entries]) => [key.slice(prefix.length), entries]),
    );
  }, [directoryCache, isMultiMount, root]);

  // 多挂载合成目录树：顶层根目录列出各挂载项目，每个项目下挂载自身子目录与文件。
  const multiDirectories = React.useMemo(() => {
    if (!isMultiMount) return {};
    const out: Record<string, DirectoryEntry__Output[]> = {
      '': mountItems.map((m) => ({
        name: m.label,
        path: encodeMountNodeId(m.mountId, ''),
        isDir: true,
        sizeBytes: '0',
        modTimeUnixMs: '0',
        isIgnored: m.isMissing,
        gitStatus: '',
      })),
    };
    for (const m of mountItems) {
      const prefix = `${m.root}::`;
      for (const [key, entries] of Object.entries(directoryCache)) {
        if (!key.startsWith(prefix)) continue;
        const relDir = key.slice(prefix.length);
        const parentKey = encodeMountNodeId(m.mountId, relDir);
        out[parentKey] = entries.map((entry) => ({
          ...entry,
          path: encodeMountNodeId(m.mountId, entry.path),
        }));
      }
    }
    return out;
  }, [directoryCache, isMultiMount, mountItems]);

  const multiExpanded = React.useMemo(() => {
    if (!isMultiMount) return EMPTY_DIRS;
    const out: string[] = [];
    for (const mountId of expandedMountIds) {
      const m = mountById.get(mountId);
      if (!m) continue;
      out.push(encodeMountNodeId(mountId, ''));
      for (const dir of expandedDirsMap[m.root] ?? EMPTY_DIRS) {
        out.push(encodeMountNodeId(mountId, dir));
      }
    }
    return out;
  }, [expandedDirsMap, expandedMountIds, isMultiMount, mountById]);

  const buildGitStatusMapForRoot = React.useCallback(
    (targetRoot: string) => {
      const map = new Map<string, string>();
      const gs = gitStatusByRoot[targetRoot];
      for (const change of gs?.changes ?? []) {
        const normalized = normalizeFileGitStatus(change.status);
        if (!normalized) continue;
        const existing = map.get(change.path);
        if (existing && normalizeFileGitStatus(existing) === 'C') continue;
        map.set(change.path, change.status);
      }
      const prefix = `${targetRoot}::`;
      for (const [key, entries] of Object.entries(directoryCache)) {
        if (!key.startsWith(prefix)) continue;
        for (const entry of entries) {
          if (!entry.isDir && normalizeFileGitStatus(entry.gitStatus) && !map.has(entry.path)) {
            map.set(entry.path, entry.gitStatus);
          }
        }
      }
      return map;
    },
    [directoryCache, gitStatusByRoot],
  );

  const gitStatusMapByRoot = React.useMemo(() => {
    const map = new Map<string, Map<string, string>>();
    for (const targetRoot of activeRoots) {
      map.set(targetRoot, buildGitStatusMapForRoot(targetRoot));
    }
    return map;
  }, [activeRoots, buildGitStatusMapForRoot]);

  const singleGitStatusByPath = React.useMemo(
    () => (root ? gitStatusMapByRoot.get(root) ?? buildGitStatusMapForRoot(root) : new Map<string, string>()),
    [buildGitStatusMapForRoot, gitStatusMapByRoot, root],
  );

  const multiGitStatusByPath = React.useMemo(() => {
    if (!isMultiMount) return new Map<string, string>();
    const map = new Map<string, string>();
    for (const m of mountItems) {
      const rootMap = gitStatusMapByRoot.get(m.root) ?? buildGitStatusMapForRoot(m.root);
      for (const [relPath, status] of rootMap) {
        map.set(encodeMountNodeId(m.mountId, relPath), status);
      }
    }
    return map;
  }, [buildGitStatusMapForRoot, gitStatusMapByRoot, isMultiMount, mountItems]);

  // 列表/目录树高频刷新与搜索结果走并发延迟与渐进分批，防止大仓目录与 200+ 搜索结果卡顿交互。
  const deferredFoundEntries = useSafeDeferredValue(foundEntries);
  const visibleFlatEntryCount = useProgressiveCount(deferredFoundEntries.length, {
    initialBatch: 40,
    stepBatch: 60,
    resetKey: `${activeRootsKey}::${term}`,
    disabled: !flat,
  });
  const renderedFoundEntries = React.useMemo(
    () =>
      visibleFlatEntryCount >= deferredFoundEntries.length
        ? deferredFoundEntries
        : deferredFoundEntries.slice(0, visibleFlatEntryCount),
    [deferredFoundEntries, visibleFlatEntryCount],
  );
  const deferredTreeDirectories = useSafeDeferredValue(
    isMultiMount ? multiDirectories : singleDirectories,
  );
  const deferredTreeGitStatusByPath = useSafeDeferredValue(
    isMultiMount ? multiGitStatusByPath : singleGitStatusByPath,
  );

  const quote = (
    filePath: string,
    mountLabel?: string,
    options?: { readonly isExternal?: boolean },
  ) => {
    const inserted = insertFileReferenceIntoActiveComposer({
      filePath,
      mountAlias: mountLabel,
      isExternal: options?.isExternal,
    });
    if (inserted) {
      ui().pushToast(t('files.tree.quotedToast', { name: getFileBasename(filePath) }));
    }
  };

  const openFileInRoot = (
    targetRoot: string,
    relPath: string,
    targetMode: 'auto' | 'diff' = 'auto',
    pinned = false,
    fromTreeClick = false,
  ) => {
    const kind = getFilePreviewKind(relPath);
    const resolvedMode =
      targetMode === 'diff' ? 'diff' : kind === 'source' ? 'source' : 'render';
    if (fromTreeClick) {
      lastClickedTreeTargetRef.current = `${targetRoot}::${relPath}`;
    }
    const matchedMount = mountByRoot.get(targetRoot);
    if (matchedMount && matchedMount.mountId !== activeMount?.mountId) {
      setActiveMountId(matchedMount.mountId);
    }
    void ui()
      .openFileTabGuarded(paneIdx, targetRoot, relPath, { pinned, mode: resolvedMode })
      .then((opened) => {
        if (!opened) return;
        ws().selectFile(relPath);
        if (targetRoot) {
          ws().ensureWorkspaceWatch(targetRoot, { force: true });
        }
      });
  };

  const openDiffInRoot = (targetRoot: string, relPath: string, fromTreeClick = false) => {
    openFileInRoot(targetRoot, relPath, 'diff', false, fromTreeClick);
  };

  const refreshFiles = () => {
    if (activeRoots.length === 0 || refreshing) return;
    setRefreshing(true);
    void Promise.allSettled(
      activeRoots.flatMap((targetRoot) => [
        ws().revalidateWorkspaceFiles(targetRoot, openPathsByRoot.get(targetRoot) ?? [], { clearMentions: true }),
        ...(isHomeRoot
          ? []
          : [ws().loadWorkspaceGit(targetRoot, { silent: true, background: targetRoot !== root })]),
      ]),
    ).finally(() => setRefreshing(false));
  };

  const locate = (targetRoot: string, relPath: string) => {
    skipNextScrollRestoreRef.current = true;
    const matched = mountByRoot.get(targetRoot);
    if (matched && isMultiMount) {
      setExpandedMountIds((prev) => (prev.includes(matched.mountId) ? prev : [...prev, matched.mountId]));
    }
    ws().revealFileInTree(targetRoot, relPath);
    ui().setPaneFsFilter(paneIdx, '');
    setQuery('');
    setSearchOptions((prev) => (prev.targetType === 'all' ? prev : { ...prev, targetType: 'all' }));
  };

  const selectedGitStatus = selectedWorkspaceRoot ? gitStatusByRoot[selectedWorkspaceRoot] : gitStatus;
  const selectedChanges = splitGitChanges(
    selectedGitStatus?.changes.filter((entry) => entry.path === selected) ?? [],
  );
  const selectedFallbackGitStatus =
    selected && selectedWorkspaceRoot
      ? normalizeFileGitStatus(buildGitStatusMapForRoot(selectedWorkspaceRoot).get(selected))
      : null;
  const hasSelectedDiff = selectedChanges.length > 0 || Boolean(selectedFallbackGitStatus);

  const handlePickExternalFile = React.useCallback(async () => {
    const client = getVerdorClient();
    if (typeof client.selectFile !== 'function') return;
    try {
      const picked = await client.selectFile();
      if (picked && picked.trim()) {
        ws().openRightSideForFile(picked.trim(), paneIdx);
      }
    } catch {
      ui().pushToast(t('files.tree.pickerFailedToast'), 'error');
    }
  }, [paneIdx, t, ui, ws]);

  const hasDroppedFiles = (event: React.DragEvent): boolean =>
    Array.from(event.dataTransfer?.types ?? []).includes('Files') ||
    (event.dataTransfer?.files?.length ?? 0) > 0;

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (!hasDroppedFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    if (!isExternalDragOver) setIsExternalDragOver(true);
  };

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsExternalDragOver(false);
    }
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    setIsExternalDragOver(false);
    const files = event.dataTransfer?.files;
    if (!files || files.length === 0) return;
    event.preventDefault();
    const client = getVerdorClient();
    let opened = 0;
    for (const file of Array.from(files)) {
      const localPath = typeof client.getPathForFile === 'function' ? client.getPathForFile(file).trim() : '';
      if (localPath) {
        ws().openRightSideForFile(localPath, paneIdx);
        opened += 1;
      }
    }
    if (opened === 0) {
      ui().pushToast(t('files.tree.dropPathUnsupported'), 'info');
    }
  };

  const resolveEntryTarget = (entryPath: string): { targetRoot: string; relPath: string; mountLabel?: string } => {
    if (isMultiMount) {
      const decoded = decodeMountNodeId(entryPath);
      if (decoded) {
        const m = mountById.get(decoded.mountId);
        if (m) {
          return { targetRoot: m.root, relPath: decoded.relPath, mountLabel: m.label };
        }
      }
    }
    return { targetRoot: root, relPath: entryPath };
  };

  const renderQuote = (entry: Pick<DirectoryEntry__Output, 'isDir' | 'path'>) => {
    if (entry.isDir) return null;
    const target = resolveEntryTarget(entry.path);
    const displayPath = target.mountLabel ? `${target.mountLabel}/${target.relPath}` : target.relPath;
    return (
      <div
        data-slot="file-tree-row-actions-reveal"
        className="flex shrink-0 items-center opacity-0 pointer-events-none transition-opacity duration-150 ease-out group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto"
      >
        <ActionTooltip content={t('files.tree.quotePath', { path: displayPath })} side="left">
          <button
            type="button"
            className={action}
            aria-label={t('files.tree.quotePath', { path: displayPath })}
            onPointerDown={(event) => {
              event.stopPropagation();
            }}
            onMouseDown={(event) => {
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.stopPropagation();
              quote(target.relPath, target.mountLabel);
            }}
          >
            <AtSign className="size-3" />
          </button>
        </ActionTooltip>
      </div>
    );
  };

  const handleMultiExpandedChange = React.useCallback(
    (nextIds: string[]) => {
      const nextMounts: string[] = [];
      const subdirsByRoot = new Map<string, string[]>();
      for (const m of mountItems) subdirsByRoot.set(m.root, []);
      for (const id of nextIds) {
        const decoded = decodeMountNodeId(id);
        if (!decoded) continue;
        const m = mountById.get(decoded.mountId);
        if (!m) continue;
        if (decoded.relPath === '') {
          if (!nextMounts.includes(m.mountId)) nextMounts.push(m.mountId);
        } else {
          subdirsByRoot.get(m.root)?.push(decoded.relPath);
        }
      }
      setExpandedMountIds(nextMounts);
      for (const [mRoot, nextDirs] of subdirsByRoot) {
        const prevDirs = ws().expandedDirs[mRoot] ?? EMPTY_DIRS;
        const changed =
          prevDirs.length !== nextDirs.length ||
          prevDirs.some((d, idx) => d !== nextDirs[idx]);
        if (changed) {
          ws().setExpandedDirs(mRoot, nextDirs);
        }
      }
    },
    [mountById, mountItems, ws],
  );

  // 计算当前传给 FileTree 的 selectedPath / revealPath / revealNonce。
  const treeSelectedPath = React.useMemo(() => {
    if (!selected || !selectedWorkspaceRoot) return null;
    if (!isMultiMount) return selectedWorkspaceRoot === root ? selected : null;
    const matched = mountByRoot.get(selectedWorkspaceRoot);
    return matched ? encodeMountNodeId(matched.mountId, selected) : null;
  }, [isMultiMount, mountByRoot, root, selected, selectedWorkspaceRoot]);

  const treeReveal = React.useMemo(() => {
    if (!revealFileRequest) {
      return {
        path: null as string | null,
        nonce: undefined as number | undefined,
        collapsedAncestors: EMPTY_DIRS as readonly string[],
      };
    }
    const rawCollapsed = revealFileRequest.collapsedAncestors ?? EMPTY_DIRS;
    if (!isMultiMount) {
      return revealFileRequest.root === root
        ? {
            path: revealFileRequest.path,
            nonce: revealFileRequest.nonce,
            collapsedAncestors: rawCollapsed,
          }
        : {
            path: null,
            nonce: undefined,
            collapsedAncestors: EMPTY_DIRS as readonly string[],
          };
    }
    const matched = mountByRoot.get(revealFileRequest.root);
    if (!matched) {
      return {
        path: null,
        nonce: undefined,
        collapsedAncestors: EMPTY_DIRS as readonly string[],
      };
    }
    const mountWasCollapsed =
      revealCollapsedMount.nonce === revealFileRequest.nonce &&
      revealCollapsedMount.mountId === matched.mountId;
    const collapsedAncestors = [
      ...(mountWasCollapsed ? [encodeMountNodeId(matched.mountId, '')] : []),
      ...rawCollapsed.map((dir) => encodeMountNodeId(matched.mountId, dir)),
    ];
    return {
      path: encodeMountNodeId(matched.mountId, revealFileRequest.path),
      nonce: revealFileRequest.nonce,
      collapsedAncestors,
    };
  }, [isMultiMount, mountByRoot, revealCollapsedMount, revealFileRequest, root]);

  const hasAnyExpanded = isMultiMount
    ? expandedMountIds.length > 0 ||
      mountItems.some((m) => (expandedDirsMap[m.root]?.length ?? 0) > 0)
    : expanded.length > 0;

  const handleCollapseAll = () => {
    if (isMultiMount) {
      for (const m of mountItems) {
        if ((ws().expandedDirs[m.root]?.length ?? 0) > 0) {
          ws().setExpandedDirs(m.root, []);
        }
      }
      setExpandedMountIds([]);
    } else if (root) {
      ws().setExpandedDirs(root, []);
    }
  };

  // 单实例受控右键菜单状态（顶层唯一挂载，不包裹 FileTree 任何行，零抽屉动画回归，BUG 0172）
  const [treeContextMenu, setTreeContextMenu] = React.useState<{
    readonly x: number;
    readonly y: number;
    readonly targetRoot: string;
    readonly relPath: string;
    readonly mountLabel?: string;
    readonly isDir: boolean;
    readonly entryPath: string;
    readonly inSearchTree: boolean;
  } | null>(null);

  const openTreeRowContextMenu = React.useCallback(
    (
      event: React.MouseEvent<HTMLElement>,
      entry: { readonly path: string; readonly isDir: boolean },
      inSearchTree: boolean,
    ) => {
      event.preventDefault();
      event.stopPropagation();
      const target = resolveEntryTarget(entry.path);
      setTreeContextMenu({
        x: event.clientX,
        y: event.clientY,
        targetRoot: target.targetRoot,
        relPath: target.relPath,
        mountLabel: target.mountLabel,
        isDir: entry.isDir,
        entryPath: entry.path,
        inSearchTree,
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isMultiMount, mountById, root],
  );

  const treeContextMenuItems = React.useMemo<readonly ContextMenuActionItem[]>(() => {
    if (!treeContextMenu) return [];
    const { targetRoot, relPath, mountLabel, isDir, entryPath, inSearchTree } = treeContextMenu;
    const physicalPath = resolvePhysicalLocalPath({
      filePath: relPath || targetRoot,
      workspaceRoot: relPath ? targetRoot : undefined,
    });
    const displayRelPath = mountLabel && relPath ? `${mountLabel}/${relPath}` : relPath;
    const items: ContextMenuActionItem[] = [];

    if (!isDir && relPath) {
      items.push({
        kind: 'item',
        id: 'open-preview',
        label: t('files.tree.openInRightPreview'),
        dataSlot: 'file-tree-ctx-open-preview',
        icon: <PanelRightOpen className="size-3.5" strokeWidth={1.75} />,
        onSelect: () => openFileInRoot(targetRoot, relPath, 'auto', false, true),
      });
    } else if (isDir && !inSearchTree) {
      const activeExpanded = isMultiMount ? multiExpanded : expanded;
      const isCurrentlyExpanded = activeExpanded.includes(entryPath);
      items.push({
        kind: 'item',
        id: 'toggle-folder',
        label: isCurrentlyExpanded ? t('files.tree.collapseFolder') : t('files.tree.expandFolder'),
        dataSlot: 'file-tree-ctx-toggle-folder',
        icon: <ChevronRight className="size-3.5" strokeWidth={1.75} />,
        onSelect: () => {
          const next = isCurrentlyExpanded
            ? activeExpanded.filter((id) => id !== entryPath)
            : [...activeExpanded, entryPath];
          if (isMultiMount) {
            handleMultiExpandedChange(next);
          } else {
            ws().setExpandedDirs(root, next);
          }
        },
      });
    }

    if (canOpenLocalFiles && physicalPath) {
      if (!isDir) {
        items.push({
          kind: 'item',
          id: 'open-default-app',
          label: t('files.tree.openWithDefaultApp'),
          dataSlot: 'file-tree-ctx-open-default',
          icon: <ExternalLink className="size-3.5" strokeWidth={1.75} />,
          onSelect: () => {
            void openLocalFileWithFeedback(physicalPath, targetLocalNodeId);
          },
        });
      }
      items.push({
        kind: 'item',
        id: 'reveal-in-folder',
        label: getRevealInFileManagerLabel(),
        dataSlot: 'file-tree-ctx-reveal',
        icon: <FolderOpen className="size-3.5" strokeWidth={1.75} />,
        onSelect: () => {
          void revealLocalPathWithFeedback(physicalPath, targetLocalNodeId);
        },
      });
    }

    const tailItems: ContextMenuActionItem[] = [];
    if (!isDir && relPath) {
      tailItems.push({
        kind: 'item',
        id: 'quote-in-chat',
        label: t('files.tree.quoteToChat'),
        dataSlot: 'file-tree-ctx-quote',
        icon: <AtSign className="size-3.5" strokeWidth={1.75} />,
        onSelect: () => quote(relPath, mountLabel),
      });
    }
    if (displayRelPath) {
      tailItems.push({
        kind: 'item',
        id: 'copy-rel-path',
        label: t('files.tree.copyRelativePath'),
        dataSlot: 'file-tree-ctx-copy-rel',
        icon: <Copy className="size-3.5" strokeWidth={1.75} />,
        onSelect: () => {
          void navigator.clipboard
            ?.writeText(displayRelPath)
            .then(
              () => ui().pushToast(t('files.tree.copiedPath')),
              () => ui().pushToast(t('files.tree.copyPathFailed'), 'error'),
            );
        },
      });
    }
    if (physicalPath) {
      tailItems.push({
        kind: 'item',
        id: 'copy-full-path',
        label: t('files.tree.copyFullPath'),
        dataSlot: 'file-tree-ctx-copy-full',
        icon: <Link2 className="size-3.5" strokeWidth={1.75} />,
        onSelect: () => {
          void navigator.clipboard
            ?.writeText(physicalPath)
            .then(
              () => ui().pushToast(t('files.tree.copiedFullPath')),
              () => ui().pushToast(t('files.tree.copyPathFailed'), 'error'),
            );
        },
      });
    }

    if (items.length > 0 && tailItems.length > 0) {
      items.push({ kind: 'separator', id: 'sep-local-copy' });
    }
    items.push(...tailItems);
    return items;
  }, [
    canOpenLocalFiles,
    expanded,
    handleMultiExpandedChange,
    isMultiMount,
    multiExpanded,
    openFileInRoot,
    quote,
    root,
    treeContextMenu,
    ui,
    ws,
  ]);

  // 搜索结果树模型与独立展开状态（清空搜索后不污染原树展开状态并恢复滚动位置，BUG 0139）。
  const isSearchTreeMode = search && !unsupported;
  const activeSearchAdded = React.useMemo(
    () => (searchExpandedDelta.term === term ? new Set(searchExpandedDelta.added) : new Set<string>()),
    [searchExpandedDelta.added, searchExpandedDelta.term, term],
  );
  const activeSearchRemoved = React.useMemo(
    () => (searchExpandedDelta.term === term ? new Set(searchExpandedDelta.removed) : new Set<string>()),
    [searchExpandedDelta.removed, searchExpandedDelta.term, term],
  );

  const searchTreeModel = React.useMemo(() => {
    if (!isSearchTreeMode) return null;
    return buildSearchResultTree({
      entries: foundEntries,
      mountItems: isMultiMount
        ? mountItems
        : root
          ? [{ mountId: 'single', root, label: getFileBasename(root) || root }]
          : [],
      isMultiMount,
      directoryCache,
      encodeNodeId: encodeMountNodeId,
      userExpandedPaths: activeSearchAdded,
    });
  }, [activeSearchAdded, directoryCache, foundEntries, isMultiMount, isSearchTreeMode, mountItems, root]);

  const searchTreeExpanded = React.useMemo(() => {
    if (!searchTreeModel) return EMPTY_DIRS;
    const set = new Set<string>();
    for (const pathId of searchTreeModel.autoExpandedPaths) {
      if (!activeSearchRemoved.has(pathId)) set.add(pathId);
    }
    for (const pathId of activeSearchAdded) {
      set.add(pathId);
    }
    return Array.from(set);
  }, [activeSearchAdded, activeSearchRemoved, searchTreeModel]);

  const handleSearchExpandedChange = React.useCallback(
    (nextIds: string[]) => {
      if (!searchTreeModel) return;
      const autoSet = new Set(searchTreeModel.autoExpandedPaths);
      const nextSet = new Set(nextIds);
      const added: string[] = [];
      const removed: string[] = [];
      for (const id of nextSet) {
        if (!autoSet.has(id)) added.push(id);
      }
      for (const id of autoSet) {
        if (!nextSet.has(id)) removed.push(id);
      }
      setSearchExpandedDelta({ term, added, removed });

      // 对用户在搜索树中展开的目录按需拉取子项，允许直接展开并浏览命中目录内容。
      for (const id of nextSet) {
        const target = resolveEntryTarget(id);
        if (!target.targetRoot) continue;
        const cacheKey = `${target.targetRoot}::${target.relPath}`;
        if (!ws().directoryCache[cacheKey]) {
          void ws().loadDirectory(target.targetRoot, target.relPath).catch(() => {});
        }
      }
    },
    [resolveEntryTarget, searchTreeModel, term, ws],
  );

  // 清空搜索回到正常树时，恢复进入搜索前的滚动位置（定位跳转时跳过恢复，避免覆盖 revealFileInTree）。
  React.useEffect(() => {
    const prev = wasSearchTreeRef.current;
    wasSearchTreeRef.current = isSearchTreeMode;
    if (prev && !isSearchTreeMode) {
      if (skipNextScrollRestoreRef.current) {
        skipNextScrollRestoreRef.current = false;
        savedNormalScrollTopRef.current = null;
        return;
      }
      const savedTop = savedNormalScrollTopRef.current;
      savedNormalScrollTopRef.current = null;
      if (savedTop !== null) {
        const applyRestore = () => {
          if (normalTreeScrollRef.current) {
            normalTreeScrollRef.current.scrollTop = savedTop;
          }
        };
        applyRestore();
        if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
          window.requestAnimationFrame(applyRestore);
        }
      }
    }
  }, [isSearchTreeMode]);

  const renderSearchHighlightedName = React.useCallback(
    (entry: DirectoryEntry__Output) => {
      const segments = computeMatchHighlightSegments(entry.name, term, {
        ...searchOptions,
        fuzzy: searchEvaluation.usedFuzzyFallback,
      });
      if (segments.length <= 1 && !segments[0]?.matched) {
        return entry.name;
      }
      return (
        <>
          {segments.map((seg, idx) =>
            seg.matched ? (
              <mark
                key={idx}
                data-slot="file-search-match-highlight"
                className="rounded-xs bg-emphasis/18 px-0.5 text-foreground"
              >
                {seg.text}
              </mark>
            ) : (
              <React.Fragment key={idx}>{seg.text}</React.Fragment>
            ),
          )}
        </>
      );
    },
    [searchEvaluation.usedFuzzyFallback, searchOptions, term],
  );

  const isOverlaySheet = pane.sheetOpen && !inlineDetail;
  const showDetail = isOverlaySheet || inlineDetail;
  const canCollapseFilesTree = !isMobileViewport && showDetail && Boolean(activeSheetPath);
  const effectiveFilesTreeCollapsed =
    canCollapseFilesTree && (isPaneMaximized ? !zenTreeOverrideOpen : filesTreeCollapsed);
  const canResizeFilesTree = !isMobileViewport && showDetail && !effectiveFilesTreeCollapsed;
  const maxFilesTreeWidthPx = computeFilesTreeMaxWidth(paneContainerWidthPx);
  const effectiveTreeWidthPx = clampFilesTreeWidth(
    dragTreeWidthPx ?? filesTreeWidthPx,
    paneContainerWidthPx,
  );
  const treeCollapseTransitionClass =
    effectiveMotionMode === 'off' || isResizingTree || rightDragging || isSheetExpanding
      ? ''
      : 'transition-[width,opacity] duration-200 ease-out';

  // 右侧文件树左缘拖拽调宽（rAF 合并、零位移点击不误覆写偏好、松手单次持久化，VerdorDesktop#25）。
  const handleTreeResizeMouseDown = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (event.button !== 0 || !canResizeFilesTree) return;
      event.preventDefault();
      event.stopPropagation();

      if (typeof document === 'undefined' || typeof window === 'undefined') return;
      treeResizeCleanupRef.current?.(false);
      document.body.classList.add('resizing-col');
      setIsResizingTree(true);

      const startClientX = event.clientX;
      const startWidth = effectiveTreeWidthPx;
      let lastDraggedWidth: number | null = null;
      let pendingClientX: number | null = null;
      let rafId: number | null = null;

      const applyAtClientX = (clientX: number) => {
        const liveContainerWidth =
          paneRef.current?.getBoundingClientRect().width || paneContainerWidthPx;
        const clamped = clampFilesTreeWidth(startWidth + (startClientX - clientX), liveContainerWidth);
        lastDraggedWidth = clamped;
        setDragTreeWidthPx(clamped);
      };

      const handleMouseMove = (moveEvent: MouseEvent) => {
        pendingClientX = moveEvent.clientX;
        if (typeof window.requestAnimationFrame !== 'function') {
          applyAtClientX(pendingClientX);
          pendingClientX = null;
          return;
        }
        if (rafId !== null) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          if (pendingClientX !== null) {
            const x = pendingClientX;
            pendingClientX = null;
            applyAtClientX(x);
          }
        });
      };

      const finish = (shouldPersist = true) => {
        if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        if (pendingClientX !== null) {
          applyAtClientX(pendingClientX);
          pendingClientX = null;
        }
        document.body.classList.remove('resizing-col');
        setIsResizingTree(false);
        setDragTreeWidthPx(null);
        // 仅真实发生拖拽位移时才持久化，防止窄屏单击/双击或卸载覆写用户的宽屏偏好宽度。
        if (shouldPersist && lastDraggedWidth !== null) {
          ui().setFilesTreeWidthPx(lastDraggedWidth, { persist: true });
        }
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', onPointerEnd);
        window.removeEventListener('blur', onPointerEnd);
        treeResizeCleanupRef.current = null;
      };

      const onPointerEnd = () => finish(true);

      treeResizeCleanupRef.current = finish;
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', onPointerEnd);
      window.addEventListener('blur', onPointerEnd);
    },
    [canResizeFilesTree, effectiveTreeWidthPx, paneContainerWidthPx, ui],
  );

  const handleTreeResizeDoubleClick = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!canResizeFilesTree) return;
      event.preventDefault();
      event.stopPropagation();
      ui().resetFilesTreeWidthPx();
    },
    [canResizeFilesTree, ui],
  );

  const handleTreeResizeKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (!canResizeFilesTree) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        ui().setFilesTreeWidthPx(
          clampFilesTreeWidth(effectiveTreeWidthPx + 16, paneContainerWidthPx),
          { persist: true },
        );
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        ui().setFilesTreeWidthPx(
          clampFilesTreeWidth(effectiveTreeWidthPx - 16, paneContainerWidthPx),
          { persist: true },
        );
      } else if (event.key === 'Home') {
        event.preventDefault();
        ui().resetFilesTreeWidthPx();
      }
    },
    [canResizeFilesTree, effectiveTreeWidthPx, paneContainerWidthPx, ui],
  );

  const handleCollapseFilesTree = React.useCallback(() => {
    if (isPaneMaximized) {
      setZenTreeOverrideOpen(false);
      return;
    }
    ui().setFilesTreeCollapsed(true);
  }, [isPaneMaximized, ui]);

  const handleExpandFilesTree = React.useCallback(() => {
    if (isPaneMaximized) {
      setZenTreeOverrideOpen(true);
      return;
    }
    ui().setFilesTreeCollapsed(false);
  }, [isPaneMaximized, ui]);

  const hasWorkspace = activeRoots.length > 0;
  const activeLabelDrag = useActiveLabelDrag();
  const searchScrollRef = React.useRef<HTMLDivElement | null>(null);
  const searchHoverPlate = useHoverPlate({
    rowSelector: '[data-slot="right-files-search-row"]',
  });
  useHorizontalRailFade({
    scrollRef: searchScrollRef,
    enabled: Boolean(flat && !isSearchTreeMode),
    defaultRailWidthPx: 54,
    contentSig: `${renderedFoundEntries.length}:${term}:${isMultiMount ? 'multi' : 'single'}`,
  });
  const draggingTreeEntryPath =
    activeLabelDrag?.phase === 'dragging' &&
    activeLabelDrag.source.id.startsWith(`file-tree:${paneIdx}:`)
      ? activeLabelDrag.source.id.slice(`file-tree:${paneIdx}:`.length)
      : null;

  return (
    <div
      ref={paneRef}
      data-slot="right-files-pane"
      data-inline-detail={inlineDetail ? 'true' : 'false'}
      data-files-tree-collapsed={effectiveFilesTreeCollapsed ? 'true' : 'false'}
      data-file-preview-maximized={isPaneMaximized ? 'true' : 'false'}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cn(
        'flex min-h-0 flex-1 overflow-hidden',
        isExternalDragOver && 'ring-2 ring-inset ring-emphasis/50 bg-accent/15',
        className,
      )}
    >
      {showDetail && (
        activeSheetPath ? (
          <FilePreviewSheet
            root={activeSheetRoot}
            path={activeSheetPath}
            isExternal={isExternalSheet}
            disableReviewComments={isHomeRoot || !session}
            paneIdx={paneIdx}
            mode={pane.fsViewMode}
            hasDiff={isExternalSheet || isHomeRoot ? false : hasSelectedDiff}
            staged={!isExternalSheet && !isHomeRoot && selectedChanges.length > 0 && selectedChanges.every((change) => change.staged)}
            onQuote={() =>
              quote(
                activeSheetPath,
                !isExternalSheet && isMultiMount
                  ? mountByRoot.get(activeSheetRoot)?.label
                  : undefined,
                { isExternal: isExternalSheet },
              )
            }
            isTreeCollapsed={effectiveFilesTreeCollapsed}
            onExpandTree={canCollapseFilesTree ? handleExpandFilesTree : undefined}
          />
        ) : (
          <div data-slot="right-files-sheet-empty" className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
            <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">
              {t('files.tree.selectFileHint')}
            </div>
          </div>
        )
      )}
      {canResizeFilesTree ? (
        <div className="relative z-[var(--z-local-float)] w-0 shrink-0 self-stretch">
          <ResizeHandle
            orientation="vertical"
            active={isResizingTree}
            tabIndex={0}
            data-slot="files-tree-resize-handle"
            aria-label={t('files.tree.resizeHandleAria')}
            aria-valuemin={Math.min(FILES_TREE_WIDTH_MIN, maxFilesTreeWidthPx)}
            aria-valuemax={maxFilesTreeWidthPx}
            aria-valuenow={effectiveTreeWidthPx}
            title={t('files.tree.resizeHandleTitle')}
            onMouseDown={handleTreeResizeMouseDown}
            onDoubleClick={handleTreeResizeDoubleClick}
            onKeyDown={handleTreeResizeKeyDown}
            className="absolute top-3 bottom-3 -left-[3px] w-[7px]"
          />
        </div>
      ) : null}
      <div
        data-slot="right-files-list-shell"
        data-collapsed={effectiveFilesTreeCollapsed ? 'true' : 'false'}
        data-tree-width={showDetail ? String(effectiveTreeWidthPx) : undefined}
        aria-hidden={effectiveFilesTreeCollapsed || undefined}
        inert={effectiveFilesTreeCollapsed}
        style={
          showDetail
            ? { width: effectiveFilesTreeCollapsed ? 0 : effectiveTreeWidthPx }
            : undefined
        }
        className={cn(
          'flex min-h-0 overflow-hidden',
          treeCollapseTransitionClass,
          showDetail
            ? effectiveFilesTreeCollapsed
              ? 'w-0 shrink-0 border-l-0 opacity-0 pointer-events-none'
              : 'shrink-0 border-l border-border opacity-100'
            : 'min-w-0 flex-1 opacity-100',
        )}
      >
      <div
        data-slot="right-files-list"
        style={showDetail ? { width: effectiveTreeWidthPx } : undefined}
        className={cn(
          'flex min-w-0 flex-col overflow-hidden',
          showDetail ? 'w-[280px] shrink-0' : 'flex-1',
        )}
      >
        <div
          data-slot="right-files-list-header"
          className="flex h-10 shrink-0 items-center justify-between gap-1.5 border-b border-border px-2.5 text-xs select-none"
        >
          <span
            className="flex min-w-0 flex-1 items-center gap-1.5"
            title={isMultiMount ? mountItems.map((m) => m.root).join('\n') : root}
          >
            {isMultiMount ? (
              <FolderGit2 className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
            ) : isHomeRoot ? (
              <Home className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Folder className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
            )}
            <span className="min-w-0 flex-1 truncate font-mono text-[length:var(--code-font-size)] text-foreground/92">
              {isMultiMount
                ? t('files.tree.workspaceProjectsCount', { count: mountItems.length })
                : isHomeRoot
                  ? t('files.tree.homeRootLabel')
                  : activeMount?.mountAlias || getFileBasename(root) || t('files.tree.unmountedProject')}
            </span>
          </span>
          <div className="flex shrink-0 items-center gap-0.5">
            {canPickLocalFile ? (
              <ActionTooltip content={t('files.tree.openExternalFile')} side="bottom">
                <button
                  type="button"
                  data-slot="files-open-external-btn"
                  className={headerAction}
                  aria-label={t('files.tree.openExternalFile')}
                  onClick={() => void handlePickExternalFile()}
                >
                  <FilePlus2 className="size-3.5" strokeWidth={1.75} />
                </button>
              </ActionTooltip>
            ) : null}
            <ActionTooltip content={t('files.tree.refreshFileList')} side="bottom">
              <button
                type="button"
                data-slot="files-refresh-btn"
                className={headerAction}
                aria-label={t('files.tree.refreshFileList')}
                disabled={!hasWorkspace || refreshing}
                onClick={refreshFiles}
              >
                <RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} strokeWidth={1.75} />
              </button>
            </ActionTooltip>
            <ActionTooltip content={t('files.tree.collapseAll')} side="bottom">
              <button
                type="button"
                className={headerAction}
                aria-label={t('files.tree.collapseAll')}
                disabled={!hasWorkspace || !hasAnyExpanded}
                onClick={handleCollapseAll}
              >
                <ChevronsDownUp className="size-3.5" strokeWidth={1.75} />
              </button>
            </ActionTooltip>
            {canCollapseFilesTree ? (
              <ActionTooltip content={t('files.tree.collapseFileTree')} side="bottom">
                <button
                  type="button"
                  data-slot="files-tree-collapse-btn"
                  className={headerAction}
                  aria-label={t('files.tree.collapseFileTree')}
                  onClick={handleCollapseFilesTree}
                >
                  <PanelRightClose className="size-3.5" strokeWidth={1.75} />
                </button>
              </ActionTooltip>
            ) : null}
          </div>
        </div>
        {!hasWorkspace ? (
          <UnmountedWorkspaceEmptyState
            moduleLabel={t('files.tree.emptyModuleLabel')}
            onOpenExternalFile={canPickLocalFile ? () => void handlePickExternalFile() : undefined}
            externalTabsSlot={
              externalTabs.length > 0 ? (
                <div
                  data-slot="external-tabs-quick-list"
                  className="mt-2 w-full max-w-[260px] space-y-1 text-left"
                >
                  <div className="px-1 text-[11px] font-medium text-muted-foreground">
                    {t('files.tree.openedExternalFiles')}
                  </div>
                  {externalTabs.map((tab) => (
                    <button
                      key={tab.path}
                      type="button"
                      title={tab.path}
                      onClick={() => void ui().activateFileTabGuarded(paneIdx, tab.root, tab.path)}
                      className="flex w-full items-center gap-1.5 rounded-md border border-border/70 bg-card px-2 py-1 text-left text-[11.5px] text-foreground tx-fast cursor-pointer hover:bg-accent"
                    >
                      <FileTypeColorIcon filePath={tab.path} size={13} className="shrink-0" />
                      <span className="min-w-0 flex-1 truncate font-mono">{getFileBasename(tab.path)}</span>
                    </button>
                  ))}
                </div>
              ) : null
            }
          />
        ) : (
          <>
            <FileTreeSearchControls
              value={pane.fsFilter}
              debounceMs={160}
              options={searchOptions}
              onOptionsChange={setSearchOptions}
              syntaxError={searchEvaluation.syntaxError}
              usedFuzzyFallback={searchEvaluation.usedFuzzyFallback}
              placeholder={isHomeRoot ? t('files.tree.homeFilterPlaceholder') : undefined}
              onChange={(value) => {
                const hadSearch = Boolean(pane.fsFilter.trim());
                const willSearch = Boolean(value.trim());
                if (!hadSearch && willSearch && normalTreeScrollRef.current) {
                  savedNormalScrollTopRef.current = normalTreeScrollRef.current.scrollTop;
                }
                ui().setPaneFsFilter(paneIdx, value);
                if (!willSearch) setQuery('');
              }}
              onDebouncedChange={(value) => setQuery(value.trim())}
              disabled={!hasWorkspace}
            />
            {unsupported && (
              <p className="px-3 pb-2 text-xs text-muted-foreground">
                {t('files.tree.daemonFallbackNotice')}
              </p>
            )}
            {isSearchTreeMode ? (
              <div
                data-slot="right-files-search-tree"
                className="flex min-h-0 flex-1 flex-col overflow-hidden"
              >
                {searchError !== null && (
                  <FileLoadError
                    centered={foundEntries.length === 0}
                    operation="search"
                    message={searchError}
                    onRetry={() => setSearchAttempt((id) => id + 1)}
                  />
                )}
                {effectiveSearching && !foundEntries.length && !searchEvaluation.syntaxError && (
                  <p className="p-3 text-xs text-muted-foreground">{t('files.tree.searchingFilesAndDirs')}</p>
                )}
                {!effectiveSearching && searchError === null && !searchEvaluation.syntaxError && !foundEntries.length && (
                  <p className="p-3 text-xs text-muted-foreground">{t('files.tree.noMatchingFilesOrDirs')}</p>
                )}
                {searchTreeModel && foundEntries.length > 0 ? (
                  <FileTree
                    key={`search-tree::${isMultiMount ? activeRootsKey : root}`}
                    directories={searchTreeModel.directories}
                    expanded={searchTreeExpanded}
                    selectedPath={treeSelectedPath}
                    gitStatusByPath={isMultiMount ? multiGitStatusByPath : singleGitStatusByPath}
                    preserveRootOrder={isMultiMount}
                    estimatedActionsWidthPx={56}
                    actionsOnDirs
                    getEntryTitle={(entry) => {
                      if (!isMultiMount) return entry.path;
                      const decoded = decodeMountNodeId(entry.path);
                      if (!decoded) return entry.path;
                      const m = mountById.get(decoded.mountId);
                      if (!m) return decoded.relPath || entry.name;
                      return decoded.relPath ? `${m.label}/${decoded.relPath}` : m.root;
                    }}
                    renderLeading={(entry, isExpanded) => {
                      if (!isMultiMount) return undefined;
                      const decoded = decodeMountNodeId(entry.path);
                      if (!decoded) return undefined;
                      if (decoded.relPath === '') {
                        const m = mountById.get(decoded.mountId);
                        return (
                          <>
                            <ChevronRight
                              className={cn(
                                'size-3 shrink-0 transition-transform duration-150 ease-out',
                                isExpanded && 'rotate-90',
                              )}
                            />
                            {m?.isMissing ? (
                              <AlertTriangle className="size-3.5 shrink-0 text-amber" strokeWidth={1.75} />
                            ) : (
                              <FolderGit2 className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} />
                            )}
                          </>
                        );
                      }
                      return (
                        <FileTreeEntryLeading
                          isFolder={entry.isDir}
                          expanded={isExpanded}
                          path={decoded.relPath}
                        />
                      );
                    }}
                    renderName={(entry) => {
                      if (isMultiMount) {
                        const decoded = decodeMountNodeId(entry.path);
                        if (decoded && decoded.relPath === '') return entry.name;
                      }
                      return renderSearchHighlightedName(entry);
                    }}
                    onExpandedChange={handleSearchExpandedChange}
                    onOpen={(entry) => {
                      const target = resolveEntryTarget(entry.path);
                      if (target.relPath) {
                        openFileInRoot(target.targetRoot, target.relPath, 'auto', false, true);
                      }
                    }}
                    onPin={(entry) => {
                      const target = resolveEntryTarget(entry.path);
                      if (target.relPath) {
                        openFileInRoot(target.targetRoot, target.relPath, 'auto', true, true);
                      }
                    }}
                    draggingEntryPath={draggingTreeEntryPath}
                    onEntryPointerDown={(event, entry) => {
                      const target = resolveEntryTarget(entry.path);
                      if (!target.relPath) return;
                      const descriptor = buildFileLabelDragDescriptor({
                        sourceId: `file-tree:${paneIdx}:${entry.path}`,
                        filePath: target.relPath,
                        workspaceRoot: target.targetRoot,
                        mountAlias: isMultiMount ? target.mountLabel : undefined,
                        isDir: entry.isDir,
                      });
                      startPendingLabelDrag(event, descriptor);
                    }}
                    onEntryContextMenu={(event, entry) => openTreeRowContextMenu(event, entry, true)}
                    onOpenDiff={(entry) => {
                      const target = resolveEntryTarget(entry.path);
                      if (target.relPath) {
                        openDiffInRoot(target.targetRoot, target.relPath, true);
                      }
                    }}
                    renderActions={(entry) => {
                      if (isMultiMount) {
                        const decoded = decodeMountNodeId(entry.path);
                        if (decoded && decoded.relPath === '') {
                          const m = mountById.get(decoded.mountId);
                          if (m?.branch) {
                            return (
                              <span className="max-w-[78px] shrink-0 truncate rounded bg-muted/70 px-1 py-0.2 font-mono text-[10px] text-muted-foreground">
                                {m.branch}
                              </span>
                            );
                          }
                          return null;
                        }
                      }
                      const target = resolveEntryTarget(entry.path);
                      const displayPath = target.mountLabel
                        ? `${target.mountLabel}/${target.relPath}`
                        : target.relPath;
                      return (
                        <div
                          data-slot="file-tree-row-actions-reveal"
                          className="flex shrink-0 items-center gap-0.5 opacity-0 pointer-events-none transition-opacity duration-150 ease-out group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto"
                        >
                          <ActionTooltip content={t('files.tree.revealInOriginTree')} side="top">
                            <button
                              type="button"
                              data-slot="right-files-search-locate-btn"
                              className={action}
                              aria-label={t('files.tree.revealPath', { path: displayPath })}
                              onPointerDown={(event) => {
                                event.stopPropagation();
                              }}
                              onMouseDown={(event) => {
                                event.stopPropagation();
                              }}
                              onClick={(event) => {
                                event.stopPropagation();
                                if (!entry.isDir) {
                                  openFileInRoot(target.targetRoot, target.relPath);
                                }
                                locate(target.targetRoot, target.relPath);
                              }}
                            >
                              <LocateFixed className="size-3.5" />
                            </button>
                          </ActionTooltip>
                          <ActionTooltip content={t('files.tree.quotePath', { path: displayPath })} side="top">
                            <button
                              type="button"
                              className={action}
                              aria-label={t('files.tree.quotePath', { path: displayPath })}
                              onPointerDown={(event) => {
                                event.stopPropagation();
                              }}
                              onMouseDown={(event) => {
                                event.stopPropagation();
                              }}
                              onClick={(event) => {
                                event.stopPropagation();
                                quote(target.relPath, target.mountLabel);
                              }}
                            >
                              <AtSign className="size-3" />
                            </button>
                          </ActionTooltip>
                        </div>
                      );
                    }}
                  />
                ) : null}
              </div>
            ) : flat ? (
              <div
                ref={(node) => {
                  searchScrollRef.current = node;
                  searchHoverPlate.containerRef.current = node;
                }}
                data-slot="file-search-scroll"
                onMouseLeave={searchHoverPlate.hide}
                className="relative min-h-0 flex-1 overflow-auto"
              >
                <div
                  ref={searchHoverPlate.plateRef}
                  data-slot="file-search-hover-plate"
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 left-0 rounded-md bg-accent/60 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
                />
                {searchError !== null && (
                  <FileLoadError
                    centered={foundEntries.length === 0}
                    operation="search"
                    message={searchError}
                    onRetry={() => setSearchAttempt((id) => id + 1)}
                  />
                )}
                {effectiveSearching && !foundEntries.length && !searchEvaluation.syntaxError && (
                  <p className="p-3 text-xs text-muted-foreground">{t('files.tree.searchingFiles')}</p>
                )}
                {!effectiveSearching && searchError === null && !searchEvaluation.syntaxError && !foundEntries.length && (
                  <p className="p-3 text-xs text-muted-foreground">{t('files.tree.noMatchingFiles')}</p>
                )}
                <div className="min-w-full w-max">
                {renderedFoundEntries.map((item) => {
                  const isRowSelected =
                    selected === item.path && selectedWorkspaceRoot === item.root;
                  const rowGitStatus = gitStatusMapByRoot.get(item.root)?.get(item.path);
                  const displayPath = item.mountLabel ? `${item.mountLabel}/${item.path}` : item.path;
                  return (
                    <div
                      key={`${item.root}::${item.path}`}
                      data-slot="right-files-search-row"
                      data-entry-path={item.path}
                      onMouseEnter={(event) => searchHoverPlate.moveTo(event.currentTarget)}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        setTreeContextMenu({
                          x: event.clientX,
                          y: event.clientY,
                          targetRoot: item.root,
                          relPath: item.path,
                          mountLabel: item.mountLabel,
                          isDir: false,
                          entryPath: item.path,
                          inSearchTree: true,
                        });
                      }}
                      className={cn(
                        'group relative flex w-full items-center rounded-md text-xs',
                        isRowSelected &&
                          "bg-accent before:absolute before:inset-y-0 before:left-0 before:my-auto before:h-4 before:w-[2.5px] before:content-[''] before:rounded-full before:bg-primary",
                      )}
                      style={{ height: rowHeight }}
                    >
                      <button
                        type="button"
                        data-slot="right-files-search-open-btn"
                        className="verdor-hscroll-left-mask flex min-w-max flex-1 cursor-pointer items-center gap-1.5 pl-2 pr-2 text-left whitespace-nowrap"
                        onPointerDown={(event) => {
                          const descriptor = buildFileLabelDragDescriptor({
                            sourceId: `file-search:${paneIdx}:${item.root}:${item.path}`,
                            filePath: item.path,
                            workspaceRoot: item.root,
                            mountAlias: isMultiMount ? item.mountLabel : undefined,
                            isDir: false,
                          });
                          startPendingLabelDrag(event, descriptor);
                        }}
                        onClick={(event) => {
                          if (shouldSuppressLabelDragClick()) {
                            event.preventDefault();
                            event.stopPropagation();
                            return;
                          }
                          openFileInRoot(item.root, item.path);
                        }}
                        onDoubleClick={() => {
                          if (shouldSuppressLabelDragClick()) return;
                          openFileInRoot(item.root, item.path, 'auto', true);
                        }}
                      >
                        <FileTypeColorIcon filePath={item.path} size={14} className="shrink-0" />
                        <span
                          className="whitespace-nowrap font-mono text-[length:var(--code-font-size)]"
                          title={displayPath}
                        >
                          {displayPath}
                        </span>
                      </button>
                      <div
                        data-slot="right-files-search-row-right-rail"
                        className="sticky right-0 z-[1] flex h-full shrink-0 items-center rounded-r-md bg-transparent pl-1.5 pr-2"
                      >
                      {!unsupported && (
                        <ActionTooltip content={t('files.tree.revealInTree')} side="top">
                          <button
                            type="button"
                            className={action}
                            aria-label={t('files.tree.revealPath', { path: displayPath })}
                            onPointerDown={(event) => {
                              event.stopPropagation();
                            }}
                            onMouseDown={(event) => {
                              event.stopPropagation();
                            }}
                            onClick={(event) => {
                              event.stopPropagation();
                              openFileInRoot(item.root, item.path);
                              locate(item.root, item.path);
                            }}
                          >
                            <LocateFixed className="size-3.5" />
                          </button>
                        </ActionTooltip>
                      )}
                      <div
                        data-slot="file-tree-row-actions-reveal"
                        className="flex shrink-0 items-center opacity-0 pointer-events-none transition-opacity duration-150 ease-out group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto"
                      >
                        <ActionTooltip content={t('files.tree.quotePath', { path: displayPath })} side="top">
                          <button
                            type="button"
                            className={action}
                            aria-label={t('files.tree.quotePath', { path: displayPath })}
                            onPointerDown={(event) => {
                              event.stopPropagation();
                            }}
                            onMouseDown={(event) => {
                              event.stopPropagation();
                            }}
                            onClick={(event) => {
                              event.stopPropagation();
                              quote(item.path, item.mountLabel);
                            }}
                          >
                            <AtSign className="size-3" />
                          </button>
                        </ActionTooltip>
                      </div>
                      <FileGitStatusBadge
                        status={rowGitStatus}
                        filePath={item.path}
                        onClick={() => openDiffInRoot(item.root, item.path)}
                      />
                      </div>
                    </div>
                  );
                })}
                </div>
              </div>
            ) : (() => {
              const mountLabelsByRoot = new Map<string, string>();
              for (const m of mountItems) mountLabelsByRoot.set(m.root, m.label);
              const healthyActiveRoots = isMultiMount
                ? mountItems.filter((m) => !m.isMissing).map((m) => m.root)
                : activeRoots;
              const hasAnyLoadedDirectory = healthyActiveRoots.some((targetRoot) =>
                Boolean(directoryCache[`${targetRoot}::`]),
              );
              const errorResolution = classifyFileTreeErrors({
                treeErrors,
                isMultiMount,
                activeRoots: healthyActiveRoots,
                mountLabelsByRoot,
                hasAnyLoadedDirectory,
              });
              const hasBlockingTreeError = errorResolution.blockingRootError !== null;
              const retryTreeKey = (targetRoot: string, dir: string) => {
                const key = `${targetRoot}::${dir}`;
                setTreeErrors((prev) => {
                  const next = { ...prev };
                  delete next[key];
                  return next;
                });
              };
              const dismissTreeErrorKey = (key: string) => {
                setTreeErrors((prev) => {
                  const next = { ...prev };
                  delete next[key];
                  return next;
                });
              };

              return (
                <>
                  {hasBlockingTreeError && (
                    <FileLoadError
                      centered
                      operation="tree"
                      message={errorResolution.blockingRootError!}
                      onRetry={() => setTreeErrors({})}
                    />
                  )}
                  {!hasBlockingTreeError && errorResolution.scopedDirErrors.length > 0 && (
                    <div
                      data-slot="scoped-dir-load-error"
                      role="status"
                      className="mx-2 mt-1.5 mb-1 flex flex-col gap-1 rounded-md border border-amber/30 bg-amber/8 px-2.5 py-1.5 text-[11px] text-foreground select-none"
                    >
                      {errorResolution.scopedDirErrors.map((item) => {
                        const displayDir = item.mountLabel ? `${item.mountLabel}/${item.dir}` : item.dir;
                        return (
                          <div key={item.key} className="flex items-center justify-between gap-2">
                            <span className="flex min-w-0 items-center gap-1.5 truncate">
                              <AlertTriangle className="size-3 shrink-0 text-amber" strokeWidth={1.75} aria-hidden="true" />
                              <span className="truncate" title={displayDir}>
                                {t('files.tree.dirReadError', {
                                  dir: displayDir,
                                  reason: summarizeTreeErrorReason(item.message),
                                })}
                              </span>
                            </span>
                            <span className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                onClick={() => retryTreeKey(item.root, item.dir)}
                                className="inline-flex cursor-pointer items-center gap-0.5 rounded px-1 py-0.5 text-[10.5px] font-medium text-foreground/85 tx-fast hover:bg-accent"
                              >
                                <RotateCw className="size-2.5" aria-hidden="true" />
                                {t('common:actions.retry')}
                              </button>
                              <button
                                type="button"
                                aria-label={t('files.tree.dismissDirErrorAria')}
                                onClick={() => dismissTreeErrorKey(item.key)}
                                className="inline-flex cursor-pointer items-center rounded p-0.5 text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                              >
                                <X className="size-2.5" aria-hidden="true" />
                              </button>
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {!hasBlockingTreeError && !isMultiMount && singleDirectories['']?.length === 0 && (
                    <p className="p-3 text-xs text-muted-foreground">{t('files.tree.emptyWorkspace')}</p>
                  )}
                  {!hasBlockingTreeError ? (
                    <FileTree
                  key={isMultiMount ? `multi::${activeRootsKey}` : root}
                  scrollContainerRef={normalTreeScrollRef}
                  directories={deferredTreeDirectories}
                  expanded={isMultiMount ? multiExpanded : expanded}
                  selectedPath={treeSelectedPath}
                  revealPath={treeReveal.path}
                  revealNonce={treeReveal.nonce}
                  revealCollapsedAncestors={treeReveal.collapsedAncestors}
                  gitStatusByPath={deferredTreeGitStatusByPath}
                  preserveRootOrder={isMultiMount}
                  getEntryTitle={(entry) => {
                    if (!isMultiMount) return entry.path;
                    const decoded = decodeMountNodeId(entry.path);
                    if (!decoded) return entry.path;
                    const m = mountById.get(decoded.mountId);
                    if (!m) return decoded.relPath || entry.name;
                    return decoded.relPath ? `${m.label}/${decoded.relPath}` : m.root;
                  }}
                  renderLeading={(entry, isExpanded) => {
                    if (!isMultiMount) return undefined;
                    const decoded = decodeMountNodeId(entry.path);
                    if (!decoded) return undefined;
                    if (decoded.relPath === '') {
                      const m = mountById.get(decoded.mountId);
                      const hasRootError = Boolean(m && errorResolution.mountRootErrors[m.root]);
                      return (
                        <>
                          <ChevronRight
                            className={cn(
                              'size-3 shrink-0 transition-transform duration-150 ease-out',
                              isExpanded && 'rotate-90',
                            )}
                          />
                          {m?.isMissing || hasRootError ? (
                            <AlertTriangle className="size-3.5 shrink-0 text-amber" strokeWidth={1.75} />
                          ) : (
                            <FolderGit2 className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} />
                          )}
                        </>
                      );
                    }
                    return (
                      <FileTreeEntryLeading
                        isFolder={entry.isDir}
                        expanded={isExpanded}
                        path={decoded.relPath}
                      />
                    );
                  }}
                  onExpandedChange={
                    isMultiMount
                      ? handleMultiExpandedChange
                      : (paths) => ws().setExpandedDirs(root, paths)
                  }
                  onOpen={(entry) => {
                    const target = resolveEntryTarget(entry.path);
                    if (target.relPath) {
                      openFileInRoot(target.targetRoot, target.relPath, 'auto', false, true);
                    }
                  }}
                  onPin={(entry) => {
                    const target = resolveEntryTarget(entry.path);
                    if (target.relPath) {
                      openFileInRoot(target.targetRoot, target.relPath, 'auto', true, true);
                    }
                  }}
                  draggingEntryPath={draggingTreeEntryPath}
                  onEntryPointerDown={(event, entry) => {
                    const target = resolveEntryTarget(entry.path);
                    if (!target.relPath) return;
                    const descriptor = buildFileLabelDragDescriptor({
                      sourceId: `file-tree:${paneIdx}:${entry.path}`,
                      filePath: target.relPath,
                      workspaceRoot: target.targetRoot,
                      mountAlias: isMultiMount ? target.mountLabel : undefined,
                      isDir: entry.isDir,
                    });
                    startPendingLabelDrag(event, descriptor);
                  }}
                  onEntryContextMenu={(event, entry) => openTreeRowContextMenu(event, entry, false)}
                  onOpenDiff={(entry) => {
                    const target = resolveEntryTarget(entry.path);
                    if (target.relPath) {
                      openDiffInRoot(target.targetRoot, target.relPath, true);
                    }
                  }}
                  renderActions={(entry) => {
                    if (isMultiMount) {
                      const decoded = decodeMountNodeId(entry.path);
                      if (decoded && decoded.relPath === '') {
                        const m = mountById.get(decoded.mountId);
                        const mountRootErr = m ? errorResolution.mountRootErrors[m.root] : undefined;
                        if (m && mountRootErr) {
                          return (
                            <button
                              type="button"
                              data-slot="mount-root-load-error-retry"
                              title={t('files.tree.mountErrorRetryTitle', {
                                label: m.label,
                                reason: summarizeTreeErrorReason(mountRootErr),
                              })}
                              onClick={(event) => {
                                event.stopPropagation();
                                retryTreeKey(m.root, '');
                              }}
                              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded bg-amber/12 px-1.5 py-0.5 text-[10px] font-medium text-amber tx-fast hover:bg-amber/20"
                            >
                              <RotateCw className="size-2.5" aria-hidden="true" />
                              <span>{summarizeTreeErrorReason(mountRootErr)}</span>
                            </button>
                          );
                        }
                        if (m?.branch) {
                          return (
                            <span className="max-w-[78px] shrink-0 truncate rounded bg-muted/70 px-1 py-0.2 font-mono text-[10px] text-muted-foreground">
                              {m.branch}
                            </span>
                          );
                        }
                        return null;
                      }
                    }
                    return renderQuote(entry);
                  }}
                />
                  ) : null}
                </>
              );
            })()}
          </>
        )}
      </div>
      </div>

      <AnchoredContextMenu
        open={treeContextMenu !== null}
        anchorPoint={treeContextMenu ? { x: treeContextMenu.x, y: treeContextMenu.y } : null}
        caption={
          treeContextMenu
            ? treeContextMenu.relPath
              ? getFileBasename(treeContextMenu.relPath)
              : treeContextMenu.mountLabel || getFileBasename(treeContextMenu.targetRoot)
            : undefined
        }
        items={treeContextMenuItems}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setTreeContextMenu(null);
          }
        }}
      />
    </div>
  );
};
RightFilesPane.displayName = 'RightFilesPane';
