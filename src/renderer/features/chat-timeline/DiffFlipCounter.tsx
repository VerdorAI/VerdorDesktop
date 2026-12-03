import * as React from 'react';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

// ==============================
// 导出属性契约与 Diff 计数翻页组件
// ==============================

/**
 * {@link DiffFlipCounter} 组件的输入属性。
 */
export interface DiffFlipCounterProps {
  /** 新增行数（内部自动取整并钳制为非负整数）。 */
  added: number;
  /** 删除行数（内部自动取整并钳制为非负整数）。 */
  removed: number;
  /** 可选的目标文件路径，用于悬停提示与点击跳转到对应 Diff 视图定位。 */
  filePath?: string;
  /** 点击计数器时触发的自定义回调；未传入时默认打开右侧检查器的 `diff` 页签并定位到 `filePath`。 */
  onOpenDiff?: (filePath?: string) => void;
  /**
   * 以非交互 `<span>` 外壳渲染（当外层已被 `<a>` / `LinkHoverCard` 包裹时避免非法嵌套 `<button>`）。
   *
   * @defaultValue false
   */
  asSpan?: boolean;
  /** 附加到按钮根元素的样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` 流式代码变更行数翻页计数器（绿色 `+N` 向上翻页，红色 `-M` 向下翻页）。
 *
 * @remarks
 * 结合 `useUiStore` 的 `resolvedMotionMode` 与 `isWindowVisible` 严格遵守低功耗动效预算：
 * - 静止状态下仅保留纯 `<span className="flip-num">`，零常驻 `will-change` 与 `filter`，保证文字 100% 锐利；
 * - 仅在数值变化且开启动效的 240ms 窗口内挂载双节点翻页动画，并在 `animationend` 或安全兜底
 *   定时器（300ms）触发后立即释放过渡节点；
 * - 点击按钮会阻止冒泡，防止误折叠外层的 `TimelineStep` 详情面板。
 */
export const DiffFlipCounter = React.memo(function DiffFlipCounter({
  added,
  removed,
  filePath,
  onOpenDiff,
  asSpan = false,
  className,
}: DiffFlipCounterProps) {
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);

  const animateEnabled = resolvedMotionMode !== 'off' && isWindowVisible;
  const safeAdded = Math.max(0, Math.round(added));
  const safeRemoved = Math.max(0, Math.round(removed));

  const handleClick = React.useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (onOpenDiff) {
        onOpenDiff(filePath);
        return;
      }
      useWorkspaceStore.getState().openRightSideForDiff(filePath ?? null, 0);
    },
    [filePath, onOpenDiff],
  );

  const content = (
    <>
      <FlipNumberSlot
        text={`+${safeAdded}`}
        direction="up"
        animateEnabled={animateEnabled}
        colorClassName="text-primary"
      />
      <FlipNumberSlot
        text={`-${safeRemoved}`}
        direction="down"
        animateEnabled={animateEnabled}
        colorClassName="text-destructive"
      />
    </>
  );

  const sharedClassName = cn(
    'inline-flex shrink-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 font-mono text-[12px] font-medium tabular tx-fast cursor-pointer hover:bg-accent',
    className,
  );
  const titleText = filePath ? `点击查看 ${filePath} 完整 Diff` : '点击打开右侧完整 Diff';
  const ariaLabel = `新增 ${safeAdded} 行，删除 ${safeRemoved} 行，点击查看差异`;

  if (asSpan) {
    return (
      <span
        data-slot="diff-flip-counter"
        data-open-diff="true"
        title={titleText}
        aria-label={ariaLabel}
        className={sharedClassName}
      >
        {content}
      </span>
    );
  }

  return (
    <button
      type="button"
      data-slot="diff-flip-counter"
      data-open-diff="true"
      onClick={handleClick}
      title={titleText}
      aria-label={ariaLabel}
      className={sharedClassName}
    >
      {content}
    </button>
  );
});

// ==============================
// 私有单列数字翻页槽位与内部状态
// ==============================

// 单个翻页数字槽位组件属性。
interface FlipSlotProps {
  text: string; // 待展示的带符号行数文本（如 "+12" / "-3"）
  direction: 'up' | 'down'; // 数值更新时的翻页方向（新增向上、删除向下）
  animateEnabled: boolean; // 当前动效档位与窗口可见性是否允许播放翻页动画
  colorClassName: string; // 区分新增/删除语义的前景色类名
}

// 单数字翻页槽位的内部过渡状态。
interface FlipState {
  prev: string | null; // 处于离场阶段的上一帧文本；静止期为 null
  curr: string; // 当前生效的目标文本
  seq: number; // 递增序列号，用于区分相邻两次翻页动画的 key
}

const FLIP_FALLBACK_CLEANUP_MS = 300; // 防止浏览器后台挂起跳过 animationend 导致离场节点残留的兜底超时

// 单个方向性数字翻页槽位：静止态零滤镜零合成层开销，仅在跳变瞬间短暂渲染离场与入场节点。
const FlipNumberSlot = React.memo(function FlipNumberSlot({
  text,
  direction,
  animateEnabled,
  colorClassName,
}: FlipSlotProps) {
  const [state, setState] = React.useState<FlipState>(() => ({
    prev: null,
    curr: text,
    seq: 0,
  }));

  React.useEffect(() => {
    setState((current) => {
      if (current.curr === text) return current;
      if (!animateEnabled) {
        return { prev: null, curr: text, seq: current.seq };
      }
      return {
        prev: current.curr,
        curr: text,
        seq: current.seq + 1,
      };
    });
  }, [text, animateEnabled]);

  // 当动效被关闭或窗口转入后台时，立刻终止进行中的翻页过渡。
  React.useEffect(() => {
    if (!animateEnabled) {
      setState((current) => (current.prev !== null ? { ...current, prev: null } : current));
    }
  }, [animateEnabled]);

  // 兜底定时器：防止标签页切后台吞掉 animationend 事件造成旧数字卡死在 DOM 中。
  React.useEffect(() => {
    if (state.prev === null) return;
    const timer = window.setTimeout(() => {
      setState((current) => (current.prev !== null ? { ...current, prev: null } : current));
    }, FLIP_FALLBACK_CLEANUP_MS);
    return () => window.clearTimeout(timer);
  }, [state.prev, state.seq]);

  const handleAnimationEnd = React.useCallback((e: React.AnimationEvent<HTMLSpanElement>) => {
    if (e.target !== e.currentTarget) return;
    setState((current) => (current.prev !== null ? { ...current, prev: null } : current));
  }, []);

  const isFlipping = state.prev !== null && animateEnabled;
  const outClass = direction === 'up' ? 'anim-up-out' : 'anim-down-out';
  const inClass = direction === 'up' ? 'anim-up-in' : 'anim-down-in';

  return (
    <span className={cn('flip-slot tabular', colorClassName)}>
      {isFlipping ? (
        <>
          <span
            key={`out-${state.seq}`}
            aria-hidden="true"
            className={cn('flip-num', outClass)}
          >
            {state.prev}
          </span>
          <span
            key={`in-${state.seq}`}
            onAnimationEnd={handleAnimationEnd}
            className={cn('flip-num', inClass)}
          >
            {state.curr}
          </span>
        </>
      ) : (
        <span className="flip-num">{state.curr}</span>
      )}
    </span>
  );
});
