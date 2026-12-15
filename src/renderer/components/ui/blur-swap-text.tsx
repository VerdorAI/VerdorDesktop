/**
 * `[Renderer]` 状态文案瞬态高斯模糊切换原语（`design/0052` · `spec/0020`）。
 *
 * @remarks
 * - 仅在同一组件实例内 `text` 真正发生变化时（如「思考中 → 已思考」「执行中 → 已执行」）触发一次
 *   Web Animations API 瞬态高斯模糊切换（`blur(2.4px) → none`，`220ms`，不填充结束帧，零 `filter` 残留）；
 * - 历史快照首帧挂载、虚拟滚动回收重挂载绝不误播；
 * - 严格遵守三级无障碍降级：`reduced` 档降级为 `110ms` 纯淡入，`off` 档或离屏态零动画直出。
 */

import * as React from 'react';
import {
  clampTransientBlurPx,
  EASE_OUT_EXPO,
  resolveEffectiveMotionMode,
} from '@/lib/motion';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出属性契约与高斯模糊文字切换组件
// ==============================

/** {@link BlurSwapText} 组件属性。 */
export interface BlurSwapTextProps {
  /** 待展示的当前文本；仅在同实例发生值变化时触发模糊切换。 */
  readonly text: string;
  /** 追加至 `<span>` 的样式类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 仅在文本变更瞬间播放瞬态高斯模糊过渡的轻量文字容器。
 */
export const BlurSwapText: React.FC<BlurSwapTextProps> = React.memo(function BlurSwapText({
  text,
  className,
}) {
  const ref = React.useRef<HTMLSpanElement | null>(null);
  const prevTextRef = React.useRef(text);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);

  React.useLayoutEffect(() => {
    const changed = prevTextRef.current !== text;
    prevTextRef.current = text;
    const el = ref.current;
    if (!changed || !el || effectiveMode === 'off' || typeof el.animate !== 'function') {
      return;
    }

    const keyframes: Keyframe[] =
      effectiveMode === 'reduced'
        ? [{ opacity: 0.35 }, { opacity: 1 }]
        : [
            {
              filter: `blur(${clampTransientBlurPx(2.4)}px)`,
              opacity: 0.25,
              transform: 'translate3d(0, 2px, 0)',
            },
            {
              filter: 'none',
              opacity: 1,
              transform: 'translate3d(0, 0, 0)',
            },
          ];

    const animation = el.animate(keyframes, {
      duration: effectiveMode === 'reduced' ? 110 : 220,
      easing: `cubic-bezier(${EASE_OUT_EXPO.join(',')})`,
    });
    return () => animation.cancel();
  }, [text, effectiveMode]);

  return (
    <span ref={ref} data-slot="blur-swap-text" className={className}>
      {text}
    </span>
  );
});
