/** BUG 0155：发送动画的视口坐标几何，不依赖 DOM 或动画时钟。 */
type Bubble = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom' | 'width' | 'height'>;

/** 轮廓完整贴合并开始向真实气泡交叉溶解的时刻。 */
export const GENIE_CROSSFADE_START = 0.62;

/** 预览肩部的渐隐宽度（px）。 */
export const GENIE_MASK_FADE = 24;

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
