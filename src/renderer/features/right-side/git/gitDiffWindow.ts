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

/** 视口上下保留的邻近离屏预热文件缓冲数（超出该缓冲的远端 Diff 立即卸载以控内存与帧率）。 */
export const DIFF_VISIBLE_OFFSCREEN_BUFFER = 1;

/** 判定高速甩滚/快拖滚动条的速度阈值（px/ms，约 2400px/s）；超阈值暂缓沿途新建重型编辑器。 */
export const DIFF_FAST_SCROLL_VELOCITY_PX_PER_MS = 2.4;

/** 高速甩滚减速或停滚后立即装载当前停靠视口的稳定延时（ms）。 */
export const DIFF_FAST_SCROLL_SETTLE_MS = 100;

/** 后台低优渐进预拉最多排入的紧邻文件数（停滚后温和预热，避免一口气塞几十个离屏 RPC）。 */
export const DIFF_PROGRESSIVE_PREFETCH_CAP = 6;

/** 活跃窗口闭区间 `[start, end]`（`start > end` 表示空窗口）。 */
export interface DiffRenderWindow {
  readonly start: number;
  readonly end: number;
}

/** 视口内真实可见项的闭区间（用于脱节自愈与虚拟列表可见必加载）。 */
export interface VisibleIndexRange {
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

/**
 * 基于当前真实可见索引区间执行紧致装载与及时卸载：
 * - `[visible.start, visible.end]` 内全部可见文件 100% 保持挂载（零可见空白盒）；
 * - 仅在可见区上下各额外保留 `buffer`（默认 `1`）个邻近预热文件；
 * - 超出该紧致范围的远端文件立即卸载回精确高度占位，防止长列表反复上下滚动时 DOM/CM6 越积越多。
 */
export function pruneDiffWindowToVisible(
  current: DiffRenderWindow,
  total: number,
  visible: VisibleIndexRange | null,
  buffer = DIFF_VISIBLE_OFFSCREEN_BUFFER,
): DiffRenderWindow {
  if (total <= 0) return { start: 0, end: -1 };
  if (!visible || visible.start > visible.end) return current;
  const safeBuffer = Math.max(0, buffer);
  const visStart = Math.max(0, Math.min(total - 1, visible.start));
  const visEnd = Math.max(visStart, Math.min(total - 1, visible.end));
  const start = Math.max(0, visStart - safeBuffer);
  const end = Math.min(total - 1, visEnd + safeBuffer);
  if (current.start === start && current.end === end) return current;
  return { start, end };
}

/**
 * 判定当前滚动瞬时速率是否属于高速甩滚/快拖滚动条。
 */
export function isFastDiffScrollVelocity(deltaPx: number, elapsedMs: number): boolean {
  if (deltaPx === 0) return false;
  const safeDt = Math.max(8, elapsedMs);
  return Math.abs(deltaPx) / safeDt > DIFF_FAST_SCROLL_VELOCITY_PX_PER_MS;
}

/**
 * 当已知当前视口内可见的索引闭区间 `[visibleStart, visibleEnd]` 时，
 * 确保活跃挂载窗口至少覆盖整个可见区间（同时按上限尽量保留临近预热项），
 * 彻底杜绝「肉眼可见区域仍停留在空白占位盒」的窗口脱节死锁。
 */
export function ensureVisibleRangeInDiffWindow(
  current: DiffRenderWindow,
  total: number,
  visible: VisibleIndexRange | null,
  maxMounted = DIFF_WINDOW_MAX_MOUNTED,
): DiffRenderWindow {
  if (total <= 0) return { start: 0, end: -1 };
  if (!visible || visible.start > visible.end) return current;
  const visStart = Math.max(0, Math.min(total - 1, visible.start));
  const visEnd = Math.max(visStart, Math.min(total - 1, visible.end));

  // 已完整覆盖当前可见区间：无需变动，避免无谓重渲染。
  if (current.start <= visStart && current.end >= visEnd && current.start <= current.end) {
    return current;
  }

  // 与当前窗口完全脱节时，直接以可见区间为核重新锚定（并视余量附带 ±1 预热）。
  const visibleCount = visEnd - visStart + 1;
  const budget = Math.max(visibleCount, Math.max(1, maxMounted));
  const disjoint = current.start > current.end || current.end < visStart - 1 || current.start > visEnd + 1;

  if (disjoint) {
    let start = visStart;
    let end = visEnd;
    if (end - start + 1 < budget && end < total - 1) {
      end += 1;
    }
    if (end - start + 1 < budget && start > 0) {
      start -= 1;
    }
    return { start, end };
  }

  // 有交集但可见区超出当前窗口边缘：向可见区扩展，超预算时仅裁剪完全在可见区之外的远端。
  let start = Math.min(current.start, visStart);
  let end = Math.max(current.end, visEnd);
  while (end - start + 1 > budget) {
    if (start < visStart && (end === visEnd || visStart - start >= end - visEnd)) {
      start += 1;
    } else if (end > visEnd) {
      end -= 1;
    } else {
      break;
    }
  }
  return start === current.start && end === current.end ? current : { start, end };
}

/**
 * 判定某个 Diff 段落高度变化时是否应反向补偿 `scrollTop`（向上挤压）：
 * - 严格位于当前锚点上方（`itemIndex < anchorIndex`）的段落变化：必须补偿 `scrollTop += delta`（向上挤压），
 *   使当前正在浏览或点选的锚定文件在视口中纹丝不动；
 * - 锚点本身或位于其下方（`itemIndex >= anchorIndex`）的段落变化：不补偿（向下自然延伸），当前界面原位保留。
 */
export function shouldCompensateScrollForItemResize(params: {
  readonly itemIndex: number;
  readonly anchorIndex: number;
}): boolean {
  return params.itemIndex < params.anchorIndex;
}

/** 按实测视口补齐锚点附近的内容。预加载时保留对侧缓冲区，有可见缺口或窗口脱节时立即自愈。 */
export function fitDiffWindowToViewport(
  current: DiffRenderWindow,
  total: number,
  viewport: VerticalBounds,
  boundsAt: (index: number) => VerticalBounds | undefined,
  visibleRangeHint?: VisibleIndexRange | null,
): DiffRenderWindow {
  if (viewport.bottom <= viewport.top || current.start > current.end) return current;
  const head = boundsAt(current.start);
  const tail = boundsAt(current.end);
  if (!head || !tail || head.top >= viewport.bottom || tail.bottom <= viewport.top) {
    // 窗口与当前视口完全脱节：优先采用外部可见区间提示，否则实测扫描当前视口内可见项并立即自愈。
    if (visibleRangeHint && visibleRangeHint.start <= visibleRangeHint.end) {
      return ensureVisibleRangeInDiffWindow(current, total, visibleRangeHint);
    }
    let visStart = -1;
    let visEnd = -1;
    for (let i = 0; i < total; i++) {
      const rect = boundsAt(i);
      if (!rect) continue;
      if (rect.bottom > viewport.top && rect.top < viewport.bottom) {
        if (visStart === -1) visStart = i;
        visEnd = i;
      } else if (visStart !== -1 && rect.top >= viewport.bottom) {
        break;
      }
    }
    if (visStart !== -1) {
      return ensureVisibleRangeInDiffWindow(current, total, { start: visStart, end: visEnd });
    }
    return current;
  }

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
  if (room <= 0) {
    // 若视口内存在超出默认窗口上限的显著空白缺口（整段可见文件未挂载，如多个极短文件同屏），
    // 临时扩展窗口保障肉眼可见项全部加载；仅有微小像素边缘缝隙时保持稳定避免反复换窗。
    if (visibleRangeHint && (visibleRangeHint.start < current.start || visibleRangeHint.end > current.end)) {
      return ensureVisibleRangeInDiffWindow(current, total, visibleRangeHint);
    }
    if (gap >= DIFF_SECTION_DEFAULT_PLACEHOLDER_HEIGHT) {
      return stepDiffWindow(
        current,
        total,
        down ? 'down' : 'up',
        1,
        Math.max(DIFF_WINDOW_MAX_MOUNTED, current.end - current.start + 2),
      );
    }
    return current;
  }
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
