/**
 * `[Renderer]` Markdown 结构化富块组件流式快速自下而上入场容器（`spec/0020` 条款 6）。
 *
 * @remarks
 * 当流式回复挂载结构化组件（如 `table`、围栏代码块/Diff/Mermaid、GFM `AlertBlock`、安全图片等）时，
 * 为该富块提供独立、利落的自下而上柔焦渐入（`y: +14px → 0`、`blur(2.2px) → none`、`220ms EASE_OUT_EXPO`）：
 * - 通过 {@link MarkdownStreamingMotionContext} 读取流式状态，避免 `buildMarkdownComponents` 依赖易变状态导致已完成块重挂；
 * - 历史静态消息（挂载时 `isStreaming === false`）零包装直出，无额外 DOM 与动画开销；
 * - 流式消息在挂载瞬间锁存入场意图，回合结束切回 `isStreaming === false` 时保持同一节点形态，绝不触发组件卸载重挂；
 * - 严格遵守 `full / reduced / off` 三档降级，并在 `onAnimationComplete` 即时释放内联 `filter` 与 `willChange`。
 */

import * as React from 'react';
import { m } from 'motion/react';
import { clearInlineMotionFilter, createMarkdownBlockRevealPreset } from '@/lib/motion';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出流式富块入场上下文与包装组件
// ==============================

/** 向 Markdown 内部富块组件只读传递「当前正文是否处于实时流式输出态」的上下文。 */
export const MarkdownStreamingMotionContext = React.createContext<boolean>(false);

/** 支持独立快速自下而上入场的结构化富块类别标识。 */
export type MarkdownRichBlockKind = 'table' | 'code' | 'alert' | 'image';

/** {@link MarkdownBlockReveal} 组件属性。 */
export interface MarkdownBlockRevealProps {
  /** 结构化富块语义类型，写入 `data-block-kind` 便于观测与回归断言。 */
  readonly blockKind: MarkdownRichBlockKind;
  /** 容器宿主标签：行内上下文（如 `<p>` 内的 `<img>`）传入 `'span'` 并以 `block` 呈现，避免非法 HTML 嵌套。 */
  readonly as?: 'div' | 'span';
  /** 附加样式类名。 */
  readonly className?: string;
  /** 被包裹的结构化富块子树。 */
  readonly children?: React.ReactNode;
}

/**
 * `[Renderer]` 结构化富块独立快速自下而上渐入包装器。
 */
export const MarkdownBlockReveal = React.memo(function MarkdownBlockReveal({
  blockKind,
  as = 'div',
  className,
  children,
}: MarkdownBlockRevealProps) {
  const isStreaming = React.useContext(MarkdownStreamingMotionContext);
  // 挂载瞬间锁存是否属于流式新块：历史静态消息始终零包装直出；流式块结束后不切根标签防重挂。
  const [mountedDuringStream] = React.useState<boolean>(() => isStreaming);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const hostRef = React.useRef<HTMLDivElement | HTMLSpanElement | null>(null);

  const preset = React.useMemo(
    () => createMarkdownBlockRevealPreset(resolvedMotionMode, mountedDuringStream, isWindowVisible),
    [resolvedMotionMode, mountedDuringStream, isWindowVisible],
  );

  const handleComplete = React.useCallback(() => {
    clearInlineMotionFilter(hostRef.current);
  }, []);

  if (!mountedDuringStream) {
    return <>{children}</>;
  }

  if (as === 'span') {
    return (
      <m.span
        ref={hostRef as React.RefObject<HTMLSpanElement | null>}
        data-slot="markdown-block-reveal"
        data-block-kind={blockKind}
        initial={preset.initial}
        animate={preset.animate}
        transition={preset.transition}
        onAnimationComplete={handleComplete}
        className={className ? `block ${className}` : 'block'}
      >
        {children}
      </m.span>
    );
  }

  return (
    <m.div
      ref={hostRef as React.RefObject<HTMLDivElement | null>}
      data-slot="markdown-block-reveal"
      data-block-kind={blockKind}
      initial={preset.initial}
      animate={preset.animate}
      transition={preset.transition}
      onAnimationComplete={handleComplete}
      className={className}
    >
      {children}
    </m.div>
  );
});
