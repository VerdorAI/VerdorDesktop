/**
 * `[Renderer]` 右侧「工作区项目」文件树宽度限幅与列表水平滚动几何纯算法（`VerdorDesktop#25`）。
 *
 * @remarks
 * - 统一收口右侧文件树面板的默认宽度、最小/最大拖拽宽度及按容器尺寸自适应钳制策略；
 * - 提供文件树与 Git 变更列表共用的水平滚动总宽度推导算法：
 *   `max(viewportWidth, maxFileLeftWidth + maxPinnedRightWidth + tailGap)`，
 *   确保长路径/深层目录可横向滚动阅读至末尾字符，且右侧状态徽标（如 `A`/`M`/`R`、`+N -M` 与快捷操作）
 *   始终贴附视口右缘不随文字滚走。
 */

import {
  FILES_TREE_WIDTH_DEFAULT,
  FILES_TREE_WIDTH_MAX,
  FILES_TREE_WIDTH_MIN,
} from '@shared/types/preferences';

// ==============================
// 导出文件树面板宽度边界常量
// ==============================

export {
  FILES_TREE_WIDTH_DEFAULT,
  FILES_TREE_WIDTH_MAX,
  FILES_TREE_WIDTH_MIN,
};

/** 文件树展开拖拽时必须为左侧预览内容区保留的最小可读宽度（像素）。 */
export const FILES_PREVIEW_MIN_RESERVE_PX = 300;

/** 文件树宽度占当前「文件」面板可用宽度的最大比例（避免在 Sheet 或最大化态过度挤压预览区）。 */
export const FILES_TREE_MAX_CONTAINER_RATIO = 0.48;

/** 极窄窗口兜底时为左侧预览区保留的硬性最小宽度（像素）。 */
const FILES_PREVIEW_HARD_FLOOR_PX = 180;

/** 极窄窗口兜底时的文件树最低宽度（像素）。 */
const FILES_TREE_HARD_FLOOR_PX = 160;

/** 水平滚动末尾在最长文件名与最宽右侧固定栏之间预留的呼吸间距（像素）。 */
export const HORIZONTAL_SCROLL_TAIL_GAP_PX = 12;

// ==============================
// 导出文件树宽度限幅纯函数
// ==============================

/**
 * 计算在给定「文件」面板容器宽度下，右侧文件树允许的最大宽度（像素）。
 *
 * @remarks
 * 同时受三项上限约束：全局绝对上限（`560px`）、容器比例上限（`48%`）与左侧预览区最小留白（`300px`）；
 * 容器尚未测量（`<= 0`）时返回全局持久化上限。
 *
 * @param containerWidthPx - `RightFilesPane` 容器当前像素宽度
 * @returns 允许的最大文件树宽度（像素整数）
 */
export function computeFilesTreeMaxWidth(containerWidthPx: number): number {
  if (!Number.isFinite(containerWidthPx) || containerWidthPx <= 0) {
    return FILES_TREE_WIDTH_MAX;
  }
  const byRatio = Math.floor(containerWidthPx * FILES_TREE_MAX_CONTAINER_RATIO);
  const byReserve = Math.floor(containerWidthPx - FILES_PREVIEW_MIN_RESERVE_PX);
  const dynamicCap = Math.min(FILES_TREE_WIDTH_MAX, byRatio, byReserve);
  if (dynamicCap >= FILES_TREE_WIDTH_MIN) {
    return dynamicCap;
  }
  const hardFallback = Math.max(
    FILES_TREE_HARD_FLOOR_PX,
    Math.floor(containerWidthPx - FILES_PREVIEW_HARD_FLOOR_PX),
  );
  return Math.min(FILES_TREE_WIDTH_MIN, hardFallback);
}

/**
 * 将用户偏好的文件树宽度钳制在当前容器允许的合法区间内（不改写底层持久化偏好）。
 *
 * @param preferredWidthPx - 用户设定或正在拖拽的目标宽度（像素）
 * @param containerWidthPx - 当前容器像素宽度（`<= 0` 时仅按 `[220, 560]` 钳制）
 * @returns 实际渲染应采用的文件树宽度（像素整数）
 */
export function clampFilesTreeWidth(
  preferredWidthPx: number,
  containerWidthPx: number,
): number {
  const safePreferred = Number.isFinite(preferredWidthPx)
    ? Math.round(preferredWidthPx)
    : FILES_TREE_WIDTH_DEFAULT;
  const maxWidth = computeFilesTreeMaxWidth(containerWidthPx);
  const minWidth = Math.min(FILES_TREE_WIDTH_MIN, maxWidth);
  return Math.max(minWidth, Math.min(maxWidth, safePreferred));
}

// ==============================
// 导出水平滚动内容总宽推导纯函数
// ==============================

/**
 * 估算等宽字体文本的渲染像素宽度（用于虚拟列表离屏行的高速零回流宽估）。
 *
 * @remarks
 * 中日韩及全角字符按 `1.05em` 估算，ASCII 等宽字符按 `0.62em` 估算，
 * 已挂载可见行将由真实 DOM `scrollWidth` 精确覆盖。
 *
 * @param text - 待估算文本
 * @param fontSizePx - 当前代码区字体像素大小
 * @returns 估算像素宽度（向上取整）
 */
export function estimateMonospaceTextWidth(text: string, fontSizePx: number): number {
  if (!text) return 0;
  const safeFont = Number.isFinite(fontSizePx) && fontSizePx > 0 ? fontSizePx : 12;
  let units = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    // 覆盖 CJK 统一表意文字、全角标点与常用宽字符区间
    units += code > 0x2e7f ? 1.05 : 0.62;
  }
  return Math.ceil(units * safeFont);
}

/**
 * 计算列表水平滚动容器内部画布的目标宽度与溢出状态。
 *
 * @remarks
 * 严格遵循「左侧最长文本所需宽度 + 全列表最宽右侧固定栏（如 `+N -M` / `A/R` / 快捷按钮）+ 尾距」公式：
 * - 当所需总宽不超过视口宽度时返回 `contentWidthPx: null`（维持 `100%`，零水平滚动条）；
 * - 当所需总宽超出视口宽度时返回精确像素值，使用户滚到最右端时最长文件名末尾刚好清晰避开右侧固定栏。
 */
export function computeHorizontalScrollContentWidth(params: {
  /** 滚动视口当前可用宽度（`clientWidth`，`<= 0` 表示尚未测量）。 */
  readonly viewportWidthPx: number;
  /** 全列表（含离屏估算与在屏实测）最宽的左侧内容像素宽度。 */
  readonly maxLeftWidthPx: number;
  /** 全列表最宽的右侧固定栏（状态胶囊 / Diff 增删统计 / 行尾按钮）像素宽度。 */
  readonly maxPinnedRightWidthPx: number;
  /** 可选尾部留白像素值，默认 {@link HORIZONTAL_SCROLL_TAIL_GAP_PX}。 */
  readonly tailGapPx?: number;
}): {
  /** 需要强制撑开的画布宽度（px）；未溢出时为 `null`。 */
  readonly contentWidthPx: number | null;
  /** 当前列表是否发生水平溢出（用于控制右侧固定栏左侧柔隐遮罩）。 */
  readonly overflowing: boolean;
} {
  const {
    viewportWidthPx,
    maxLeftWidthPx,
    maxPinnedRightWidthPx,
    tailGapPx = HORIZONTAL_SCROLL_TAIL_GAP_PX,
  } = params;
  if (!Number.isFinite(viewportWidthPx) || viewportWidthPx <= 0) {
    return { contentWidthPx: null, overflowing: false };
  }
  const safeLeft = Math.max(0, Number.isFinite(maxLeftWidthPx) ? maxLeftWidthPx : 0);
  const safeRight = Math.max(0, Number.isFinite(maxPinnedRightWidthPx) ? maxPinnedRightWidthPx : 0);
  const safeGap = Math.max(0, Number.isFinite(tailGapPx) ? tailGapPx : HORIZONTAL_SCROLL_TAIL_GAP_PX);
  const needed = Math.ceil(safeLeft + safeRight + safeGap);
  if (needed <= Math.floor(viewportWidthPx) + 1) {
    return { contentWidthPx: null, overflowing: false };
  }
  return { contentWidthPx: needed, overflowing: true };
}
