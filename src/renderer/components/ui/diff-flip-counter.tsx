import * as React from 'react';
import { AnimatePresence, m } from 'motion/react';
import { clearInlineMotionFilter, createDiffFlipPreset } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore, type ResolvedMotionMode } from '@/stores/ui.store';
import { resolveNativeTitle, useSuppressNativeTitle } from './custom-hover-context';

// ==============================
// 导出属性契约与纯 UI 翻页计数原语
// ==============================

/**
 * `[Renderer]` {@link DiffFlipStat} 组件属性（零业务 Store 耦合的纯 UI 增删行翻页原语）。
 */
export interface DiffFlipStatProps {
  /** 新增行数（内部自动取整并钳制为非负整数）。 */
  added: number;
  /** 删除行数（内部自动取整并钳制为非负整数）。 */
  removed: number;
  /**
   * 为 `true` 时隐藏值为 `0` 的单侧槽位（纯新增仅显 `+N`，纯删除仅显 `-M`，皆为 `0` 时返回 `null`）。
   *
   * @defaultValue false
   */
  hideZero?: boolean;
  /**
   * 以非交互 `<span>` 外壳渲染（当外层已位于交互容器或链接内部时避免嵌套 `<button>`）。
   *
   * @defaultValue false
   */
  asSpan?: boolean;
  /** 点击回调（仅在 `asSpan === false` 时生效；内部默认阻止事件冒泡以防误触发外层折叠）。 */
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  /** 可选悬停提示文本。 */
  title?: string;
  /** 可选无障碍标签；省略时自动生成中文读屏文本。 */
  'aria-label'?: string;
  /** 可选覆盖根节点的 `data-slot` 标识，默认 `'diff-flip-counter'`。 */
  dataSlot?: string;
  /** 是否附带 `data-open-diff="true"` 钩子属性，默认 `true`。 */
  dataOpenDiff?: boolean;
  /** 附加到根元素的样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` 流式代码变更行数双向高斯模糊翻页计数原语（绿色 `+N` 向上翻页、红色 `-M` 向下翻页）。
 *
 * @remarks
 * 基于 `motion/react`（`<AnimatePresence mode="popLayout" initial={false}>` + `m.span`）与
 * {@link createDiffFlipPreset} 统一驱动，仅读取 `useUiStore` 的全局动效档位与窗口可见性切片，
 * 不耦合任何业务 Store：
 * - 静止状态下零常驻 `will-change` 与 `filter`，每次翻页完成后经 {@link clearInlineMotionFilter}
 *   立即回收滤镜与合成层，保证文字 100% 锐利；
 * - `'reduced'` 档降级为 `<= 120ms` 纯淡入淡出，`'off'` 档或窗口不可见时立即跳过动画。
 *
 * @example
 * ```tsx
 * <DiffFlipStat added={48} removed={12} hideZero onClick={() => openDiff()} />
 * ```
 */
export const DiffFlipStat = React.memo(function DiffFlipStat({
  added,
  removed,
  hideZero = false,
  asSpan = false,
  onClick,
  title,
  'aria-label': ariaLabelProp,
  dataSlot = 'diff-flip-counter',
  dataOpenDiff = true,
  className,
}: DiffFlipStatProps) {
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const suppressNativeTitle = useSuppressNativeTitle();
  const effectiveTitle = resolveNativeTitle(title, suppressNativeTitle);

  const safeAdded = Math.max(0, Math.round(added));
  const safeRemoved = Math.max(0, Math.round(removed));
  const showAdded = !hideZero || safeAdded > 0;
  const showRemoved = !hideZero || safeRemoved > 0;

  const handleClick = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      onClick?.(event);
    },
    [onClick],
  );

  if (hideZero && !showAdded && !showRemoved) {
    return null;
  }

  const content = (
    <>
      {showAdded ? (
        <FlipNumberSlot
          text={`+${safeAdded}`}
          direction="up"
          resolvedMotionMode={resolvedMotionMode}
          isWindowVisible={isWindowVisible}
          colorClassName="text-primary"
        />
      ) : null}
      {showRemoved ? (
        <FlipNumberSlot
          text={`-${safeRemoved}`}
          direction="down"
          resolvedMotionMode={resolvedMotionMode}
          isWindowVisible={isWindowVisible}
          colorClassName="text-destructive"
        />
      ) : null}
    </>
  );

  const sharedClassName = cn(
    'inline-flex shrink-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 font-mono text-[12px] font-medium tabular select-none tx-fast',
    !asSpan && 'cursor-pointer hover:bg-accent',
    className,
  );
  const ariaLabel = ariaLabelProp ?? `新增 ${safeAdded} 行，删除 ${safeRemoved} 行，点击查看差异`;
  const openDiffAttr = dataOpenDiff ? 'true' : undefined;

  if (asSpan) {
    return (
      <span
        data-slot={dataSlot}
        data-open-diff={openDiffAttr}
        title={effectiveTitle}
        aria-label={ariaLabel}
        aria-description={suppressNativeTitle && title ? title : undefined}
        className={sharedClassName}
      >
        {content}
      </span>
    );
  }

  return (
    <button
      type="button"
      data-slot={dataSlot}
      data-open-diff={openDiffAttr}
      onClick={handleClick}
      title={effectiveTitle}
      aria-label={ariaLabel}
      aria-description={suppressNativeTitle && title ? title : undefined}
      className={sharedClassName}
    >
      {content}
    </button>
  );
});

// ==============================
// 私有单列数字翻页槽位
// ==============================

interface FlipSlotProps {
  text: string;
  direction: 'up' | 'down';
  resolvedMotionMode: ResolvedMotionMode;
  isWindowVisible: boolean;
  colorClassName: string;
}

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
          onAnimationComplete={() => {
            const node = nodeMapRef.current.get(text);
            if (node) {
              clearInlineMotionFilter(node);
            }
          }}
          className="flip-num"
        >
          {text}
        </m.span>
      </AnimatePresence>
    </span>
  );
});
