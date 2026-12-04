import * as React from 'react';
import { AnimatePresence, m } from 'motion/react';
import { clearInlineMotionFilter, createDiffFlipPreset } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore, type ResolvedMotionMode } from '@/stores/ui.store';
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
 * 基于 `motion/react`（`<AnimatePresence mode="popLayout" initial={false}>` + `m.span`）与
 * {@link createDiffFlipPreset} 统一驱动，严格遵守低功耗动效预算：
 * - 静止状态下零常驻 `will-change` 与 `filter`，每次翻页完成后经 {@link clearInlineMotionFilter}
 *   立即清理内联滤镜与合成层，保证文字 100% 锐利；
 * - `'reduced'` 档降级为 `<= 120ms` 纯淡入淡出，`'off'` 档或窗口不可见时立即跳过动画并回收滤镜；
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
        resolvedMotionMode={resolvedMotionMode}
        isWindowVisible={isWindowVisible}
        colorClassName="text-primary"
      />
      <FlipNumberSlot
        text={`-${safeRemoved}`}
        direction="down"
        resolvedMotionMode={resolvedMotionMode}
        isWindowVisible={isWindowVisible}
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
// 私有单列数字翻页槽位
// ==============================

// 单个翻页数字槽位组件属性。
interface FlipSlotProps {
  text: string; // 待展示的带符号行数文本（如 "+12" / "-3"）
  direction: 'up' | 'down'; // 数值更新时的翻页方向（新增向上、删除向下）
  resolvedMotionMode: ResolvedMotionMode; // 当前解析后的动效档位
  isWindowVisible: boolean; // 当前宿主窗口是否处于可见激活态
  colorClassName: string; // 区分新增/删除语义的前景色类名
}

// 单个方向性数字翻页槽位：基于 AnimatePresence(popLayout) 驱动，完成后即时清理内联滤镜与合成层。
const FlipNumberSlot = React.memo(function FlipNumberSlot({
  text,
  direction,
  resolvedMotionMode,
  isWindowVisible,
  colorClassName,
}: FlipSlotProps) {
  const nodeMapRef = React.useRef<Map<string, HTMLSpanElement>>(new Map());
  const preset = React.useMemo(
    () => createDiffFlipPreset(resolvedMotionMode, direction, isWindowVisible),
    [resolvedMotionMode, direction, isWindowVisible],
  );

  // 当动效被关闭或窗口不可见时，立刻清理残留的内联 filter 与 willChange，保持文字 100% 锐利。
  React.useEffect(() => {
    if (!preset.enabled) {
      for (const node of nodeMapRef.current.values()) {
        clearInlineMotionFilter(node);
      }
    }
  }, [preset.enabled]);

  return (
    <span className={cn('flip-slot tabular', colorClassName)}>
      <AnimatePresence mode="popLayout" initial={false}>
        <m.span
          key={text}
          ref={(node) => {
            if (node) {
              nodeMapRef.current.set(text, node);
            } else {
              nodeMapRef.current.delete(text);
            }
          }}
          initial={preset.initial}
          animate={preset.animate}
          exit={preset.exit}
          transition={preset.transition}
          onAnimationComplete={() => clearInlineMotionFilter(nodeMapRef.current.get(text))}
          className="flip-num"
        >
          {text}
        </m.span>
      </AnimatePresence>
    </span>
  );
});
