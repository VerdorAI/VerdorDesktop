import * as React from 'react';
import { animate, m, useMotionValue, type MotionValue } from 'motion/react';
import { SPRING_VELVET_DISMISS, SPRING_VELVET_PANEL } from '@/lib/motion';

const ColumnOffset = React.createContext<MotionValue<number> | null>(null);

interface CorridorMotionProps {
  viewportWidth: number;
  left: number;
  /** 包含悬浮看板占列宽，用于计算正文中心。 */
  right: number;
  /** 只有 RSide 改变滚动视口右界。 */
  rightInset: number;
  edgeX: MotionValue<number>;
  enabled: boolean;
  children: React.ReactNode;
}

/** 走廊按目标宽度排版一次。RSide 滑入时，裁切边界随面板走全程，正文只走中心差。 */
export function CorridorMotion({
  viewportWidth, left, right, rightInset, edgeX, enabled, children,
}: CorridorMotionProps) {
  const columnX = useMotionValue(0);
  const frameRef = React.useRef<HTMLDivElement>(null);
  const previous = React.useRef({ viewportWidth, left, right, rightInset });

  React.useLayoutEffect(() => {
    const from = previous.current;
    previous.current = { viewportWidth, left, right, rightInset };
    if (!enabled || from.viewportWidth !== viewportWidth) {
      edgeX.jump(0);
      columnX.jump(0);
      return;
    }

    // 中途反向时先还原屏幕上的中心，再扣掉外层位移。收起时走廊已变宽，无需额外扩展。
    const center = columnX.get() + edgeX.get() + (from.left - left + right - from.right) / 2;
    const edge = Math.max(0, edgeX.get() + rightInset - from.rightInset);
    const column = center - edge;
    edgeX.jump(edge);
    columnX.jump(column);
    if (!edge && !column) return;

    // 滚动容器不能单独设 overflow-x: visible。为反向平移预留左侧绘制空间，
    // 同量 padding 抵消负 margin，时间轴与输入舱不改变排版宽度。
    const frame = frameRef.current;
    const resetBleed = () => frame?.style.removeProperty('--corridor-bleed');
    if (column < 0) frame?.style.setProperty('--corridor-bleed', `${-column}px`);
    const opening = left !== from.left ? left > from.left : right > from.right;
    const transition = {
      ...(opening ? SPRING_VELVET_PANEL : SPRING_VELVET_DISMISS),
      restDelta: 0.5,
      restSpeed: 10,
    };
    const edgeAnimation = edge ? animate(edgeX, 0, transition) : null;
    const columnAnimation = column ? animate(columnX, 0, { ...transition, onComplete: resetBleed }) : null;
    return () => {
      edgeAnimation?.stop();
      columnAnimation?.stop();
      resetBleed();
    };
  }, [enabled, viewportWidth, left, right, rightInset, columnX, edgeX]);

  return (
    <ColumnOffset.Provider value={columnX}>
      <m.div ref={frameRef} style={{ x: edgeX }} className="relative flex min-h-0 min-w-0 flex-1">
        {children}
      </m.div>
    </ColumnOffset.Provider>
  );
}

/** 嵌套列（如欢迎页内的输入舱）只由最外层承载位移，避免重复平移。 */
export function CorridorColumn(props: Pick<React.ComponentProps<'div'>, 'className' | 'style' | 'children'>) {
  const x = React.useContext(ColumnOffset);
  if (!x) return <div {...props} />;
  const { children, style, ...attributes } = props;
  return (
    <ColumnOffset.Provider value={null}>
      <m.div {...attributes} style={{ ...style, x }}>
        {children}
      </m.div>
    </ColumnOffset.Provider>
  );
}
