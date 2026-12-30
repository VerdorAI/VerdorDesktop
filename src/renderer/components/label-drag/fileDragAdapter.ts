/**
 * `[Renderer]` 面向文件系统、已打开文件标签与 Git Diff 的通用物理 Label 拖拽源工厂与覆盖式 Sheet 自动收起策略。
 *
 * @remarks
 * 严格复用 {@link startPendingLabelDrag} 与 `LabelDragOverlay` 物理摇曳底座，零重复手写指针监听或弹簧动画。
 *
 * @packageDocumentation
 */

import type { InlineLabelPresentation, InlineLabelTone } from '@shared/types/index';
import {
  EXTERNAL_WORKSPACE_ROOT,
  useWorkspaceStore,
  workspaceCacheKey,
} from '@/stores/workspace.store';
import type {
  ActiveLabelDragSession,
  DragRect,
  DraggableLabelChipPayload,
} from './types';

// ==============================
// 导出文件/目录/Diff 拖拽源构造工厂
// ==============================

const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i;

/**
 * 判断路径是否为可渲染图片文件。
 */
export function isDraggableImageFilePath(filePath: string): boolean {
  return IMAGE_EXT_RE.test(filePath.trim());
}

/**
 * 提取路径末段基名（同时兼容正反斜杠与尾随斜杠）。
 */
export function getDragFileBasename(filePath: string): string {
  const cleaned = filePath.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  const idx = cleaned.lastIndexOf('/');
  return idx >= 0 ? cleaned.slice(idx + 1) : cleaned;
}

/**
 * 构造统一文件/目录/Diff 拖拽源描述符的输入参数。
 */
export interface BuildFileLabelDragParams {
  /** 唯一拖拽源实例 ID（供原位轻淡占位判断）。 */
  readonly sourceId: string;
  /** 规范文件路径（工作区内为相对路径，外部文件为绝对路径）。 */
  readonly filePath: string;
  /** 可选所属工作区物理根目录。 */
  readonly workspaceRoot?: string;
  /** 可选多挂载仓库显示别名（非空时同时附加至 `targetKey` 与纸签前缀）。 */
  readonly mountAlias?: string;
  /** 是否为目录条目。 */
  readonly isDir?: boolean;
  /** 是否为仓库外外部文件。 */
  readonly isExternal?: boolean;
  /** 可选覆写显示文本（省略时默认取末段文件名）。 */
  readonly displayName?: string;
  /** 可选 Git 变更多选批量拖拽载荷（多选时胶囊自动显示「N 个文件」）。 */
  readonly gitBatch?: {
    readonly root: string;
    readonly paths: readonly string[];
  };
  /** 是否来自 Diff / Git 变更语义（为 `true` 时纸签使用 `diff` 色系与图标语义）。 */
  readonly isDiff?: boolean;
}

/**
 * `buildFileLabelDragDescriptor` 的返回结构，可直接解构透传给 `startPendingLabelDrag`。
 */
export interface FileLabelDragDescriptor {
  readonly sourceId: string;
  readonly presentation: InlineLabelPresentation;
  readonly chipPayload: DraggableLabelChipPayload;
  readonly compact: boolean;
}

/**
 * 将文件系统条目、已打开标签或 Git Diff 变更项统一封装为物理 Label 拖拽源快照。
 */
export function buildFileLabelDragDescriptor(
  params: BuildFileLabelDragParams,
): FileLabelDragDescriptor {
  const normalizedPath = params.filePath.trim().replace(/\\/g, '/').replace(/^\/+(?=[^/])/, (m) =>
    params.isExternal ? m : '',
  );
  const cleanRelOrExternal = params.isExternal
    ? params.filePath.trim().replace(/\\/g, '/')
    : normalizedPath.replace(/^\.\//, '');
  const baseName = params.displayName?.trim() || getDragFileBasename(cleanRelOrExternal) || cleanRelOrExternal;
  const isImage = !params.isDir && isDraggableImageFilePath(cleanRelOrExternal);
  const batchCount = params.gitBatch?.paths.length ?? 0;
  const isMultiGitBatch = batchCount > 1;

  const qualifiedForChip =
    !params.isExternal && params.mountAlias && cleanRelOrExternal
      ? `${params.mountAlias}/${cleanRelOrExternal}`
      : cleanRelOrExternal;

  const targetKey = params.isDir
    ? `folder:${qualifiedForChip}`
    : isImage
      ? `img:${qualifiedForChip}`
      : params.isDiff
        ? `diff:${qualifiedForChip}`
        : `file:${qualifiedForChip}`;

  const presentation: InlineLabelPresentation = {
    kind: params.isDir ? 'folder' : isImage ? 'image' : params.isDiff ? 'diff' : 'file',
    leadingIcon: params.isDir ? 'folder' : isImage ? 'image' : params.isDiff ? 'file-diff' : 'file-code',
    displayName: isMultiGitBatch ? `${batchCount} 个文件` : baseName,
    trailing: null,
    tone: params.isDir ? 'folder' : isImage ? 'image' : 'file',
    targetKey,
  };

  const chipPayload: DraggableLabelChipPayload = {
    targetKey,
    displayName: isMultiGitBatch ? `${batchCount} 个文件` : baseName,
    workspaceRoot: params.workspaceRoot?.trim() || undefined,
    filePath: cleanRelOrExternal,
    isDir: Boolean(params.isDir),
    isExternal: Boolean(params.isExternal),
    mountAlias: params.mountAlias?.trim() || undefined,
    gitBatch: params.gitBatch,
  };

  return {
    sourceId: params.sourceId,
    presentation,
    chipPayload,
    compact: true,
  };
}

/**
 * 尝试从当前工作区草稿与预览缓存中同步读取被拖入 Markdown 文件的正文，供编辑器即时提取首条标题。
 */
export function lookupCachedMarkdownContentForDrop(
  payload: DraggableLabelChipPayload,
): string | null {
  const relOrAbs = payload.filePath?.trim();
  if (!relOrAbs || payload.isDir || !/\.(?:md|mdx|markdown)$/i.test(relOrAbs)) {
    return null;
  }
  const ws = useWorkspaceStore.getState();
  const root = payload.isExternal
    ? EXTERNAL_WORKSPACE_ROOT
    : (payload.workspaceRoot?.trim() || ws.workspaceRoot || '');
  if (!root) return null;
  const key = workspaceCacheKey(root, relOrAbs);
  const draft = ws.fileDrafts[key];
  if (draft && typeof draft.draftContent === 'string' && draft.draftContent.length > 0) {
    return draft.draftContent;
  }
  const preview = ws.filePreviewCache[key];
  if (preview && typeof preview.textContent === 'string' && preview.textContent.length > 0) {
    return preview.textContent;
  }
  return null;
}

/**
 * 当用户拖起工作区内的 `.md`/`.mdx` 文件且尚无本地预览缓存时，后台静默预热首片以便松手瞬间提取文档标题。
 */
export function prefetchMarkdownTitleForDrag(payload: DraggableLabelChipPayload): void {
  const relPath = payload.filePath?.trim();
  if (!relPath || payload.isDir || !/\.(?:md|mdx|markdown)$/i.test(relPath)) {
    return;
  }
  if (lookupCachedMarkdownContentForDrop(payload) !== null) return;
  const ws = useWorkspaceStore.getState();
  if (payload.isExternal) {
    if (typeof ws.readExternalFile === 'function') {
      void ws.readExternalFile(relPath, { allowImage: false }).catch(() => {});
    }
    return;
  }
  const root = payload.workspaceRoot?.trim();
  if (!root) return;
  if (typeof ws.readWorkspaceFile === 'function') {
    void ws.readWorkspaceFile(root, relPath, { allowImage: false }).catch(() => {});
  }
}

/**
 * 构造浏览器标签页拖拽源描述符的输入参数。
 */
export interface BuildBrowserTabLabelDragParams {
  /** 唯一拖拽源实例 ID（供原位标签淡化占位判断）。 */
  readonly sourceId: string;
  /** 所属右侧分栏键（`'pane-0' | 'pane-1'`）。 */
  readonly paneKey: 'pane-0' | 'pane-1';
  /** 标签页唯一 ID。 */
  readonly tabId: string;
  /** 当前标签页完整 URL（空白新标签页为空字符串）。 */
  readonly url: string;
  /** 可选标签页标题（优先使用页面标题，缺失时回退主机名或默认标题）。 */
  readonly title?: string;
  /** 当前是否处于 50px 紧凑图标轨（用于覆盖式 Sheet 自动收起边界判定）。 */
  readonly compactRail?: boolean;
}

/**
 * `buildBrowserTabLabelDragDescriptor` 的返回结构，可直接解构透传给 `startPendingLabelDrag`。
 */
export interface BrowserTabLabelDragDescriptor {
  readonly sourceId: string;
  readonly presentation: InlineLabelPresentation;
  readonly chipPayload: DraggableLabelChipPayload;
  readonly compact: boolean;
}

const HTTP_URL_RE = /^https?:\/\//i;
const MAX_BROWSER_TAB_DRAG_LABEL_LEN = 48;

function normalizeBrowserTabDragTitle(rawTitle: string | undefined, url: string): string {
  const collapsed = (rawTitle ?? '').replace(/\s+/g, ' ').trim();
  let candidate = collapsed;
  if (!candidate && url) {
    try {
      const parsed = new URL(url);
      const suffix = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
      candidate = `${parsed.host}${suffix}`;
    } catch {
      candidate = url;
    }
  }
  if (!candidate) {
    candidate = '新标签页';
  }
  if (candidate.length > MAX_BROWSER_TAB_DRAG_LABEL_LEN) {
    return `${candidate.slice(0, MAX_BROWSER_TAB_DRAG_LABEL_LEN - 1)}…`;
  }
  return candidate;
}

/**
 * 将右侧浏览器标签页封装为物理 Label 拖拽源快照，同时承载轨内排序与对话区网页引用语义。
 */
export function buildBrowserTabLabelDragDescriptor(
  params: BuildBrowserTabLabelDragParams,
): BrowserTabLabelDragDescriptor {
  const trimmedUrl = params.url.trim();
  const hasHttpUrl = HTTP_URL_RE.test(trimmedUrl);
  const targetKey = hasHttpUrl ? trimmedUrl : '';
  const displayName = normalizeBrowserTabDragTitle(params.title, trimmedUrl);

  const presentation: InlineLabelPresentation = {
    kind: 'link',
    leadingIcon: 'globe',
    displayName,
    trailing: hasHttpUrl ? { kind: 'icon', icon: 'external-link' } : null,
    tone: 'link',
    targetKey,
  };

  const chipPayload: DraggableLabelChipPayload = {
    targetKey,
    displayName,
    browserTab: {
      paneKey: params.paneKey,
      tabId: params.tabId,
      url: trimmedUrl,
      compactRail: Boolean(params.compactRail),
    },
  };

  return {
    sourceId: params.sourceId,
    presentation,
    chipPayload,
    compact: true,
  };
}

/**
 * 构造右侧终端/后台任务拖拽源描述符的输入参数（`design/0012`）。
 */
export interface BuildTerminalTaskLabelDragParams {
  /** 唯一拖拽源实例 ID（供原位列表项淡化占位判断）。 */
  readonly sourceId: string;
  /** 所属右侧分栏键（`'pane-0' | 'pane-1'`）。 */
  readonly paneKey: 'pane-0' | 'pane-1';
  /** 目标任务 ID。 */
  readonly taskId: string;
  /** 所属排序子分组。 */
  readonly groupKey: 'user' | 'agent-active' | 'agent-history' | 'schedule';
  /** 面向用户的可读标题。 */
  readonly title: string;
  /** 可选分类图标键（`'square-terminal' | 'radar' | 'clock' | 'repeat'`）。 */
  readonly leadingIcon: 'square-terminal' | 'radar' | 'clock' | 'repeat';
  /** 可选端口或副标后缀（如 `':5173'`）。 */
  readonly refSuffix?: string;
  /** 可选附带的末尾输出摘要（拖入对话输入舱时直接引用）。 */
  readonly snippet?: string;
  /** 可选总行数（用于构造引用行号区间）。 */
  readonly totalLines?: number;
  /** 是否属于定时/调度任务（用于投递至输入舱时写入 `schedule://` 协议）。 */
  readonly isSchedule?: boolean;
  /** 引用成功后的本地化提示文案。 */
  readonly quotedToast?: string;
  /** 当前是否处于 50px 紧凑图标轨。 */
  readonly compactRail?: boolean;
}

/**
 * `buildTerminalTaskLabelDragDescriptor` 的返回结构，可直接解构透传给 `startPendingLabelDrag`。
 */
export interface TerminalTaskLabelDragDescriptor {
  readonly sourceId: string;
  readonly presentation: InlineLabelPresentation;
  readonly chipPayload: DraggableLabelChipPayload;
  readonly compact: boolean;
}

/**
 * 将右侧终端或后台任务项封装为物理 Label 拖拽源快照，同时承载同组纵向排序与对话区日志引用语义。
 */
export function buildTerminalTaskLabelDragDescriptor(
  params: BuildTerminalTaskLabelDragParams,
): TerminalTaskLabelDragDescriptor {
  const collapsed = params.title.replace(/\s+/g, ' ').trim() || '终端';
  const displayName =
    collapsed.length > MAX_BROWSER_TAB_DRAG_LABEL_LEN
      ? `${collapsed.slice(0, MAX_BROWSER_TAB_DRAG_LABEL_LEN - 1)}…`
      : collapsed;
  const tone: InlineLabelTone =
    params.groupKey === 'schedule'
      ? 'plugin-indigo'
      : params.groupKey === 'user'
        ? 'link'
        : 'session';
  const targetKey = params.isSchedule
    ? `schedule://${params.taskId}`
    : `terminal://${params.taskId}`;

  const presentation: InlineLabelPresentation = {
    kind: 'plugin',
    leadingIcon: params.leadingIcon,
    displayName: params.refSuffix ? `${displayName} ${params.refSuffix}` : displayName,
    trailing: null,
    tone,
    targetKey,
  };

  const chipPayload: DraggableLabelChipPayload = {
    targetKey,
    displayName,
    terminalTask: {
      paneKey: params.paneKey,
      taskId: params.taskId,
      groupKey: params.groupKey,
      title: displayName,
      snippet: params.snippet,
      totalLines: params.totalLines,
      isSchedule: Boolean(params.isSchedule),
      quotedToast: params.quotedToast,
      compactRail: Boolean(params.compactRail),
    },
  };

  return {
    sourceId: params.sourceId,
    presentation,
    chipPayload,
    compact: true,
  };
}

/**
 * 判断物理拖拽载荷是否携带本地文件或目录路径（供代码/Markdown 编辑器投放区准入过滤）。
 */
export function isFileOrFolderDragPayload(payload: DraggableLabelChipPayload): boolean {
  if (payload.filePath && payload.filePath.trim().length > 0) return true;
  if (payload.gitBatch && payload.gitBatch.paths.length > 0) return true;
  return (
    payload.targetKey.startsWith('file:') ||
    payload.targetKey.startsWith('diff:') ||
    payload.targetKey.startsWith('folder:') ||
    payload.targetKey.startsWith('dir:') ||
    payload.targetKey.startsWith('img:')
  );
}

// ==============================
// 导出覆盖式 Sheet 拖拽自动收起判定纯函数
// ==============================

/** 指针朝向左侧主对话区移出覆盖式 Sheet 时的触发边距（像素）。 */
export const OVERLAY_SHEET_LEFT_ESCAPE_MARGIN_PX = 24;

/** 指针朝向底部输入舱移出覆盖式 Sheet 时的触发边距（像素）。 */
export const OVERLAY_SHEET_BOTTOM_ESCAPE_MARGIN_PX = 12;

/**
 * 判定覆盖式 Sheet 在当前物理 Label 拖拽状态下是否应自动收起以露出底部主对话输入舱。
 *
 * @remarks
 * - **无可用编辑器投放区**（例如 Diff 审阅视图、只读预览、图片预览或终端/浏览器）：
 *   拖拽一启动立刻返回 `true` 自动收起覆盖式 Sheet，彻底解除对底部对话框的遮挡；
 * - **当前 Sheet 正在展示可编辑的代码/Markdown 编辑器**：
 *   保持 Sheet 展开，允许用户直接把文件树条目或文件标签拖入当前编辑器；
 *   一旦指针向左越出 Sheet 左缘（朝向主对话区）或向下越出 Sheet 底缘（朝向底部输入舱）且未悬停在编辑器上，
 *   立即自动收起覆盖式 Sheet 露出主对话框。
 */
export function shouldAutoCollapseOverlaySheetOnDrag(params: {
  readonly isOverlaySheet: boolean;
  readonly dragSession: ActiveLabelDragSession | null;
  readonly hasActiveEditorDropZone: boolean;
  readonly isHoveredOnEditorZone: boolean;
  readonly sheetRect: DragRect | null;
}): boolean {
  const {
    isOverlaySheet,
    dragSession,
    hasActiveEditorDropZone,
    isHoveredOnEditorZone,
    sheetRect,
  } = params;

  if (!isOverlaySheet || !dragSession || dragSession.phase !== 'dragging') {
    return false;
  }

  // 插件顶部多视图标签拖拽：指针仍在顶部标签条内（含最左槽位）时始终保持 Sheet 展开以支持横向重排；
  // 一旦向下或向左滑离顶部标签带朝向主对话输入舱或看板，立即收起覆盖式 Sheet 露出目标投放区。
  if (dragSession.source.chipPayload.pluginViewTab) {
    if (dragSession.hoveredZoneId?.startsWith('plugin-view-tab-list-')) {
      return false;
    }
    if (
      sheetRect &&
      dragSession.pointer.y <= sheetRect.top + 96 &&
      dragSession.pointer.x >= sheetRect.left - 12
    ) {
      return false;
    }
    return true;
  }

  // 非编辑器 Sheet（如 Diff 视图 / 只读视图 / 图片视图 / 浏览器 / 插件）：只要不是正在右栏内部拖拽排序，起拖即自动收起露底
  if (!hasActiveEditorDropZone) {
    // 浏览器标签拖拽：空白标签无法投放到对话区不收起；指针仍在右侧标签轨内时保持展开以支持纵向排序；
    // 一旦携有效 URL 向左滑出标签轨，立即收起覆盖式 Sheet（同时释放原生 WebContentsView 遮挡）露出主对话框。
    if (dragSession.source.chipPayload.browserTab) {
      if (!HTTP_URL_RE.test(dragSession.source.chipPayload.targetKey)) {
        return false;
      }
      if (dragSession.hoveredZoneId?.startsWith('browser-tab-list-')) {
        return false;
      }
      if (sheetRect) {
        const railWidth = dragSession.source.chipPayload.browserTab.compactRail ? 64 : 260;
        const tabRailLeft = sheetRect.left + sheetRect.width - railWidth;
        if (dragSession.pointer.x >= tabRailLeft) {
          return false;
        }
      }
      return true;
    }

    // 终端/后台任务标签拖拽：指针仍在右侧终端栏内时保持展开以支持同组纵向排序；
    // 一旦向左滑出右栏朝向主对话输入舱，立即自动收起覆盖式 Sheet 露出底部输入舱。
    if (dragSession.source.chipPayload.terminalTask) {
      if (dragSession.hoveredZoneId?.startsWith('terminal-task-list-')) {
        return false;
      }
      if (sheetRect) {
        const railWidth = dragSession.source.chipPayload.terminalTask.compactRail ? 64 : 260;
        const termRailLeft = sheetRect.left + sheetRect.width - railWidth;
        if (dragSession.pointer.x >= termRailLeft) {
          return false;
        }
      }
      return true;
    }

    // 若用户刚在右侧 Git 列表列内部短距离垂直拖动（企图暂存/取消暂存），且指针仍在列表右栏内，则暂不强制收起；
    // 一旦指针滑离右栏或为非 gitBatch 拖拽，立即收起覆盖式 Sheet。
    if (dragSession.source.chipPayload.gitBatch && sheetRect) {
      const gitListLeft = sheetRect.left + sheetRect.width - 280;
      if (dragSession.pointer.x >= gitListLeft) {
        return false;
      }
    }
    return true;
  }

  if (isHoveredOnEditorZone) {
    return false;
  }

  if (!sheetRect) {
    return false;
  }

  const escapedLeft = dragSession.pointer.x <= sheetRect.left + OVERLAY_SHEET_LEFT_ESCAPE_MARGIN_PX;
  const escapedBottom =
    dragSession.pointer.y >= sheetRect.top + sheetRect.height - OVERLAY_SHEET_BOTTOM_ESCAPE_MARGIN_PX;
  return escapedLeft || escapedBottom;
}
