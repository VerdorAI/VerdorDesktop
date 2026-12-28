/**
 * `[Renderer]` 对话发送「神奇效应（Magic Send Genie）」视口坐标几何与无闪烁交接纯数学模块（`spec/0020`）。
 *
 * @remarks
 * 不依赖 DOM 或动画时钟，负责计算发射轮廓、肩部渐隐与跨色彩空间透明度解析。
 */

// ==============================
// 私有几何矩形类型
// ==============================

/** 发送动画视口矩形最小几何子集。 */
type Bubble = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom' | 'width' | 'height'>;

// ==============================
// 导出交接时间窗常量、契约与纯几何计算函数
// ==============================

/** 轮廓完整贴合并开始向真实气泡交接的时刻。 */
export const GENIE_CROSSFADE_START = 0.62;

/** 不透明气泡顶层幻影在原位丝滑淡出完毕并卸除的时刻（约 110ms 交接窗口，零暗坑零重影）。 */
export const GENIE_HANDOFF_END = 0.86;

/** 预览肩部的渐隐宽度（px）。 */
export const GENIE_MASK_FADE = 24;

/** 单帧交接状态的无闪烁渲染参数。 */
export interface GenieHandoffState {
  /** 飞行轮廓填充层不透明度（飞行段由 0.94 平滑升至 1，抵达交接点时与真实气泡完全一致）。 */
  readonly shapeOpacity: number;
  /** 飞行内边框描边层不透明度（细颈段为 0，收口落位时随 `settle` 渐现至 1 贴合真实边框）。 */
  readonly borderOpacity: number;
  /** 顶层 SVG 覆盖层整体不透明度。 */
  readonly svgOpacity: number;
  /** 底层真实气泡不透明度（进入交接点立刻 100% 原位显现，杜绝双半透明暗坑）。 */
  readonly targetOpacity: number;
  /** 是否已在当前帧完成无缝交接并可安全移除 SVG 覆盖层。 */
  readonly shouldFinish: boolean;
}

/**
 * 解析 CSS `getComputedStyle(...).backgroundColor` / `borderColor` 中的不透明度通道（`0..1`），
 * 兼容 `rgb()`、`rgba()`、CSS Color 4 斜杠语法（`rgb(... / 0.75)`、`oklab(... / 75%)`、`color(srgb ... / 0.8)`）、
 * `transparent` 与 4/8 位十六进制色值。
 */
export function parseCssColorAlpha(color: string | null | undefined): number {
  const trimmed = (color ?? '').trim().toLowerCase();
  if (!trimmed || trimmed === 'transparent' || trimmed === 'none') {
    return 0;
  }
  const slashMatch = /\/\s*([\d.]+)(%?)\s*\)$/.exec(trimmed);
  if (slashMatch) {
    const raw = Number.parseFloat(slashMatch[1]!);
    if (!Number.isFinite(raw)) return 1;
    const normalized = slashMatch[2] === '%' ? raw / 100 : raw;
    return Math.max(0, Math.min(1, normalized));
  }
  const commaArgs = trimmed.match(/,/g);
  if (commaArgs && commaArgs.length === 3) {
    const legacyMatch = /,\s*([\d.]+)(%?)\s*\)$/.exec(trimmed);
    if (legacyMatch) {
      const raw = Number.parseFloat(legacyMatch[1]!);
      if (!Number.isFinite(raw)) return 1;
      const normalized = legacyMatch[2] === '%' ? raw / 100 : raw;
      return Math.max(0, Math.min(1, normalized));
    }
  }
  if (trimmed.startsWith('#')) {
    if (trimmed.length === 5) {
      const hex = Number.parseInt(trimmed[4]! + trimmed[4]!, 16);
      return Number.isFinite(hex) ? hex / 255 : 1;
    }
    if (trimmed.length === 9) {
      const hex = Number.parseInt(trimmed.slice(7, 9), 16);
      return Number.isFinite(hex) ? hex / 255 : 1;
    }
  }
  return 1;
}

/**
 * 计算 Genie 飞行与落位交接帧的各层不透明度，保证交接全程零透明暗坑、零位移重影：
 * - 飞行段（`t < GENIE_CROSSFADE_START`）：真实气泡隐藏，SVG 填充由 `0.94 -> 1`、内边框由 `0 -> 1` 随 `settle` 收口；
 * - 交接段（`t >= GENIE_CROSSFADE_START`）：
 *   - 不透明气泡（`isOpaqueBackground === true`）：底层真实气泡于原位立刻 `opacity = 1`，
 *     顶层 SVG 幻影在 `[GENIE_CROSSFADE_START, GENIE_HANDOFF_END]` 内平滑 `1 -> 0` 溶解，
 *     按 Porter-Duff `source-over` 合成总透明度恒等于 `1.0`；
 *   - 半透明气泡（`isOpaqueBackground === false`，如 Steer `bg-secondary/75`）：抵达即同帧原子切换，
 *     避免两层半透明背景叠加产生变深跳变。
 */
export function computeGenieHandoffState(
  rawT: number,
  isOpaqueBackground: boolean,
): GenieHandoffState {
  const t = Math.max(0, Math.min(1, rawT));
  if (t < GENIE_CROSSFADE_START) {
    const settle = smootherstep((t - 0.42) / (GENIE_CROSSFADE_START - 0.42));
    return {
      shapeOpacity: mix(0.94, 1, settle),
      borderOpacity: settle,
      svgOpacity: 1,
      targetOpacity: 0,
      shouldFinish: false,
    };
  }

  if (!isOpaqueBackground) {
    return {
      shapeOpacity: 1,
      borderOpacity: 1,
      svgOpacity: 0,
      targetOpacity: 1,
      shouldFinish: true,
    };
  }

  const progress = Math.max(
    0,
    Math.min(1, (t - GENIE_CROSSFADE_START) / (GENIE_HANDOFF_END - GENIE_CROSSFADE_START)),
  );
  if (progress >= 1) {
    return {
      shapeOpacity: 1,
      borderOpacity: 1,
      svgOpacity: 0,
      targetOpacity: 1,
      shouldFinish: true,
    };
  }

  return {
    shapeOpacity: 1,
    borderOpacity: 1,
    svgOpacity: 1 - smootherstep(progress),
    targetOpacity: 1,
    shouldFinish: false,
  };
}

interface Neck {
  readonly right: number;
  readonly width: number;
  readonly y: number;
}

function mix(a: number, b: number, t: number): number {
  return t === 1 ? b : a + (b - a) * t;
}

function smootherstep(t: number): number {
  // 对称求值，避免接近 1 时多项式舍入导致宽度或透明度越界。
  const v = Math.max(0, Math.min(t, 1 - t));
  const value = v * v * v * (10 + v * (6 * v - 15));
  return t > 0.5 ? 1 - value : value;
}

/** 从按钮向上采样。右缘独立贴合；以右缘和宽度定义左缘，短气泡也不会反向交叉。 */
export function computeGenieFunnelSlice(neck: Neck, target: Bubble, u: number, settle = 0) {
  const distance = neck.y - target.top;
  const neckEnd = 0.38 * smootherstep(distance / 120);
  const flare = mix(smootherstep((u - neckEnd) / (0.94 - neckEnd)), 1, settle);
  const right = mix(neck.right, target.right, mix(smootherstep(u), 1, settle));
  const width = mix(neck.width, target.width, flare);
  return { left: right - width, right, width, flare };
}

/** 以等高切片的中点连接二次曲线。两侧使用相同的纵坐标及权重，插值不会过冲。 */
export function buildGenieFrame(neck: Neck, target: Bubble, radius: number, t: number) {
  const lead = 1 - Math.pow(1 - Math.min(1, t / GENIE_CROSSFADE_START), 2.25);
  const trail = lead * smootherstep((t - 0.18) / (GENIE_CROSSFADE_START - 0.18));
  const distance = neck.y - target.top;
  // 极近或反向时退化为整体展开，避免上下沿颠倒或在几像素内横拉整条肩部。
  const travel = smootherstep(distance / 96);
  const topY = mix(neck.y, target.top, lead);
  const bottomY = mix(neck.y, target.bottom, mix(lead, trail, travel));
  const height = bottomY - topY;
  // 长消息的底部可能仍处于空间细颈内，交接前须释放整个包络，而不只展开顶端。
  const settle = smootherstep((t - 0.42) / (GENIE_CROSSFADE_START - 0.42));
  const bottomU = mix(lead, (neck.y - bottomY) / Math.max(1, distance), travel);
  const slice = (p: number) => computeGenieFunnelSlice(neck, target, mix(lead, bottomU, p), settle);
  const top = slice(0);
  const bottom = slice(1);
  const sideLimit = height * (settle === 1 ? 0.5 : 0.45);
  const rt = Math.min(radius, top.width / 2, sideLimit);
  const rb = Math.min(radius, bottom.width / 2, sideLimit);
  const start = topY + rt;
  const end = bottomY - rb;
  let right = '';
  let left = '';
  let prev = top;
  let y = start;
  const count = settle === 1 ? 1 : 16;
  for (let i = 1; i <= count; i++) {
    const next = i === count ? bottom : slice(i / count);
    const nextY = mix(start, end, i / count);
    const midY = (y + nextY) / 2;
    right += ` Q ${prev.right} ${y} ${(prev.right + next.right) / 2} ${midY}`;
    left = ` Q ${next.left} ${nextY} ${(prev.left + next.left) / 2} ${midY}` + left;
    prev = next;
    y = nextY;
  }
  const d = [
    `M ${top.left + rt} ${topY} L ${top.right - rt} ${topY}`,
    `Q ${top.right} ${topY} ${top.right} ${start}`,
    right, `L ${bottom.right} ${end}`,
    `Q ${bottom.right} ${bottomY} ${bottom.right - rb} ${bottomY}`,
    `L ${bottom.left + rb} ${bottomY}`,
    `Q ${bottom.left} ${bottomY} ${bottom.left} ${end}`,
    left, `L ${top.left} ${start}`,
    `Q ${top.left} ${topY} ${top.left + rt} ${topY} Z`,
  ].join(' ');

  const scale = Math.min(1, top.width / target.width, height / target.height);
  // SVG 负责精确裁边；同时让预览在肩部渐隐，避免细颈露出零碎文字。
  const shoulder = Math.max(0, (lead - 0.62) * distance);
  const reveal = mix(Math.min(target.height, shoulder), target.height + GENIE_MASK_FADE, settle);
  return {
    d, top, bottom, topY, bottomY,
    preview: {
      x: top.right - target.width * scale,
      reveal,
      scale,
      opacity: smootherstep((top.flare - 0.55) / 0.45) * smootherstep((scale - 0.55) / 0.45),
    },
  };
}
