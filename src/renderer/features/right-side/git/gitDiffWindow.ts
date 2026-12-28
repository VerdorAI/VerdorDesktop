/**
 * `[Renderer]` Git Diff 连续流滚动步进式懒加载与离屏卸载窗口纯计算模块。
 *
 * @remarks
 * 对应设计见 `design/0009`；严格约束同时挂载重型 Diff 语法高亮节点的段落窗口大小，
 * 避免大批量变更（数十至上百文件）场景下一次性加载或平滑滚过沿途导致并发风暴与主线程卡顿。
 */

// ==============================
// 导出窗口常量、类型与步进计算函数
// ==============================

/** 锚点初次聚焦或跳转时仅加载 `[anchor - 1, anchor + 1]`（最多 3 个文件）。 */
export const DIFF_WINDOW_INITIAL_RADIUS = 1;

/** 滚动触及边界时每次步进扩展的文件数量。 */
export const DIFF_WINDOW_STEP_BATCH = 3;

/** 同时允许挂载 Diff 语法高亮节点的最大活跃窗口段落数。 */
export const DIFF_WINDOW_MAX_MOUNTED = 8;

/** 尚未渲染测量过高度的离屏段落默认占位高度（px）。 */
export const DIFF_SECTION_DEFAULT_PLACEHOLDER_HEIGHT = 128;

/** 活跃窗口闭区间 `[start, end]`（`start > end` 表示空窗口）。 */
export interface DiffRenderWindow {
  readonly start: number;
  readonly end: number;
}

/**
 * 以目标锚点索引为中心构建初始极小聚焦窗口（默认 `[anchor - 1, anchor + 1]`）。
 */
export function buildAnchorDiffWindow(
  total: number,
  anchorIndex: number,
  radius = DIFF_WINDOW_INITIAL_RADIUS,
): DiffRenderWindow {
  if (total <= 0) {
    return { start: 0, end: -1 };
  }
  const clampedAnchor = Math.max(0, Math.min(total - 1, anchorIndex));
  const safeRadius = Math.max(0, radius);
  const start = Math.max(0, clampedAnchor - safeRadius);
  const end = Math.min(total - 1, clampedAnchor + safeRadius);
  return { start, end };
}

/**
 * 按滚动方向步进扩展活跃窗口，并在超出 `maxMounted` 时从远端滑动卸载离屏段落。
 */
export function stepDiffWindow(
  current: DiffRenderWindow,
  total: number,
  direction: 'down' | 'up',
  step = DIFF_WINDOW_STEP_BATCH,
  maxMounted = DIFF_WINDOW_MAX_MOUNTED,
): DiffRenderWindow {
  if (total <= 0) {
    return { start: 0, end: -1 };
  }
  const safeStep = Math.max(1, step);
  const safeMax = Math.max(1, maxMounted);
  let start = Math.max(0, Math.min(total - 1, current.start));
  let end = Math.max(start, Math.min(total - 1, current.end));

  if (direction === 'down') {
    if (end >= total - 1) return { start, end };
    end = Math.min(total - 1, end + safeStep);
    if (end - start + 1 > safeMax) {
      start = Math.max(0, end - safeMax + 1);
    }
    return { start, end };
  }

  if (start <= 0) return { start, end };
  start = Math.max(0, start - safeStep);
  if (end - start + 1 > safeMax) {
    end = Math.min(total - 1, start + safeMax - 1);
  }
  return { start, end };
}

// ==============================
// 私有视口边缘阈值与矩形类型
// ==============================

const SCROLL_EDGE_THRESHOLD_PX = 240;

type VerticalBounds = Pick<DOMRect, 'top' | 'bottom'>;

// ==============================
// 导出视口贴合与预拉判定辅助
// ==============================

/** 按实测视口补齐锚点附近的内容。预加载时保留对侧缓冲区，有可见缺口时才借用它。 */
export function fitDiffWindowToViewport(
  current: DiffRenderWindow,
  total: number,
  viewport: VerticalBounds,
  boundsAt: (index: number) => VerticalBounds | undefined,
): DiffRenderWindow {
  if (viewport.bottom <= viewport.top || current.start > current.end) return current;
  const head = boundsAt(current.start);
  const tail = boundsAt(current.end);
  if (!head || !tail || head.top >= viewport.bottom || tail.bottom <= viewport.top) return current;

  const above = current.start > 0 ? head.top - viewport.top : -Infinity;
  const below = current.end < total - 1 ? viewport.bottom - tail.bottom : -Infinity;
  const gap = Math.max(above, below);
  if (gap <= -SCROLL_EDGE_THRESHOLD_PX) return current;

  // 两端同时靠近边界时优先填较大的缺口，绝不为扩窗卸载视口内的正文，避免来回换窗。
  const down = below >= above;
  const buffer = gap > 0 ? 0 : SCROLL_EDGE_THRESHOLD_PX;
  let room = DIFF_WINDOW_MAX_MOUNTED - (current.end - current.start + 1);
  for (let offset = 0; room < DIFF_WINDOW_STEP_BATCH; offset++) {
    const rect = boundsAt(down ? current.start + offset : current.end - offset);
    if (!rect || (down ? rect.bottom > viewport.top - buffer : rect.top < viewport.bottom + buffer)) break;
    room++;
  }
  if (room <= 0) return current;
  return stepDiffWindow(current, total, down ? 'down' : 'up', Math.min(room, DIFF_WINDOW_STEP_BATCH));
}

/**
 * 判断指定文件索引是否位于当前活跃渲染窗口内。
 */
export function isIndexInDiffWindow(index: number, win: DiffRenderWindow): boolean {
  return index >= win.start && index <= win.end;
}

/**
 * 当文件列表长度变化时将已有窗口安全钳位至合法下标范围。
 */
export function clampDiffWindow(
  current: DiffRenderWindow,
  total: number,
  fallbackAnchor = 0,
): DiffRenderWindow {
  if (total <= 0) {
    return { start: 0, end: -1 };
  }
  if (current.start > current.end) {
    return buildAnchorDiffWindow(total, fallbackAnchor);
  }
  const start = Math.max(0, Math.min(total - 1, current.start));
  const end = Math.max(start, Math.min(total - 1, current.end));
  return { start, end };
}

/** 右侧 Git 变更列表视口步进预拉的判定输入。 */
export interface GitListPrefetchInput {
  /** 应用窗口/页面当前是否可见（缺省视为 `true` 以保持单测向后兼容）。 */
  readonly isWindowVisible?: boolean;
  readonly rightOpen: boolean;
  readonly root: string;
  readonly subView: 'changes' | 'history' | 'checkpoints';
  readonly sheetOpen: boolean;
  readonly isGitRepo: boolean;
  readonly fileCount: number;
}

/**
 * 判断是否应在右侧 Git 变更列表中启用视口可见行步进式 Diff 预拉（严格遵守 `sheet-on-select`，绝不自动打开 Sheet）。
 *
 * @remarks
 * - 仅当窗口可见、右侧栏已打开、位于 `changes` 子视图、存在变更文件且 Sheet 处于合上态（`!sheetOpen`）时返回 `true`；
 * - 一旦用户主动点击文件展开 Sheet（`sheetOpen === true`），列表背景预拉立即让路，
 *   将并发调度通道全部留给用户当前点选的目标文件与 Sheet 步进窗口。
 */
export function shouldPrefetchGitListDiffs(input: GitListPrefetchInput): boolean {
  return (
    input.isWindowVisible !== false &&
    input.rightOpen &&
    Boolean(input.root) &&
    input.subView === 'changes' &&
    !input.sheetOpen &&
    input.isGitRepo &&
    input.fileCount > 0
  );
}
