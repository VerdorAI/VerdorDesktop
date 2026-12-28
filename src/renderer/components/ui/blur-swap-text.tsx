/**
 * `[Renderer]` 状态文案与会话标题的瞬态高斯模糊切换原语（`design/0052` · `spec/0020`）。
 *
 * @remarks
 * - 仅在同一组件实例内 `text` 真正发生变化时触发 Web Animations API 瞬态高斯模糊切换
 *   （半径经 {@link clampTransientBlurPx} 严格钳制在 `<= 3.5px`，时长 `<= 300ms`，不填充结束帧，零 `filter` 残留）；
 * - 开启 `crossfade` 时，旧文案会在 `aria-hidden` 叠层上短暂虚化淡出（`blur(0px) → blur(3.5px)`），
 *   同时新文案从虚焦清晰浮现（`blur(3.5px) → none`），完成后立即卸载旧叠层；
 * - 历史快照首帧挂载、虚拟滚动回收重挂载或通过 `key` 切换会话实例时绝不误播；
 * - 严格遵守三级无障碍降级：`reduced` 档降级为 `<= 120ms` 纯淡入淡出，`off` 档或离屏态零动画直出。
 */

import * as React from 'react';
import {
  clampTransientBlurPx,
  clampTransientDurationMs,
  EASE_OUT_EXPO,
  REDUCED_FADE_MAX_MS,
  resolveEffectiveMotionMode,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出属性契约与高斯模糊文字切换组件
// ==============================

/** {@link BlurSwapText} 组件属性。 */
export interface BlurSwapTextProps {
  /** 待展示的当前文本；仅在同实例发生值变化时触发模糊切换。 */
  readonly text: string;
  /** 追加至外层 `<span>` 的样式类名。 */
  readonly className?: string;
  /** 是否在文本变化时启用旧文案虚化淡出 + 新文案聚焦浮现的双层交叉高斯模糊替换（默认 `false`）。 */
  readonly crossfade?: boolean;
  /** `full` 档高斯模糊半径（单位 `px`，内部经 `clampTransientBlurPx` 钳制，默认 `2.4`，`crossfade` 默认 `3.5`）。 */
  readonly blurPx?: number;
  /** 多行折行场景设为 `true`（禁用 `crossfade` 内层单行 `truncate`）。 */
  readonly multiline?: boolean;
  /** 可选自定义 `data-slot` 标识（默认 `'blur-swap-text'`）。 */
  readonly dataSlot?: string;
  /**
   * 可选首次挂载基线文案（供虚拟列表热路径惰性挂载使用，见 `BUG 0191`）。
   * 传入且与首帧 `text` 不同时，组件在首帧挂载当即播放 `initialPreviousText → text` 的完整模糊切换。
   */
  readonly initialPreviousText?: string;
}

/** 单次高斯模糊文本切换的入场/退场 Web Animations API 配置。 */
export interface BlurSwapMotionConfig {
  readonly incomingKeyframes: Keyframe[];
  readonly incomingDurationMs: number;
  readonly outgoingKeyframes: Keyframe[];
  readonly outgoingDurationMs: number;
}

/**
 * 按当前有效动效档位构造 {@link BlurSwapText} 的入场与退场帧配置（`off` 档返回 `null`）。
 */
export function buildBlurSwapMotionConfig(
  effectiveMode: ReturnType<typeof resolveEffectiveMotionMode>,
  crossfade: boolean,
  blurPx?: number,
): BlurSwapMotionConfig | null {
  if (effectiveMode === 'off') {
    return null;
  }
  const resolvedBlurPx = clampTransientBlurPx(blurPx ?? (crossfade ? 3.5 : 2.4));
  if (effectiveMode === 'reduced') {
    return {
      incomingKeyframes: [{ opacity: crossfade ? 0.2 : 0.35 }, { opacity: 1 }],
      incomingDurationMs: Math.min(110, REDUCED_FADE_MAX_MS),
      outgoingKeyframes: [{ opacity: 1 }, { opacity: 0 }],
      outgoingDurationMs: Math.min(100, REDUCED_FADE_MAX_MS),
    };
  }
  return {
    incomingKeyframes: [
      {
        filter: `blur(${resolvedBlurPx}px)`,
        opacity: crossfade ? 0.08 : 0.25,
        transform: crossfade ? 'translate3d(0, 1.5px, 0)' : 'translate3d(0, 2px, 0)',
      },
      {
        filter: 'none',
        opacity: 1,
        transform: 'translate3d(0, 0, 0)',
      },
    ],
    incomingDurationMs: clampTransientDurationMs(crossfade ? 280 : 220),
    outgoingKeyframes: [
      {
        filter: 'blur(0px)',
        opacity: 1,
        transform: 'translate3d(0, 0, 0)',
      },
      {
        filter: `blur(${resolvedBlurPx}px)`,
        opacity: 0,
        transform: 'translate3d(0, -1px, 0)',
      },
    ],
    outgoingDurationMs: clampTransientDurationMs(180),
  };
}

function readEffectiveMotionMode(): ReturnType<typeof resolveEffectiveMotionMode> {
  const { resolvedMotionMode, isWindowVisible } = useUiStore.getState();
  return resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
}

/**
 * `[Renderer]` 仅在文本变更瞬间播放瞬态高斯模糊过渡的轻量文字容器。
 *
 * @remarks
 * 常态对 `useUiStore` 保持严格 `0` 订阅（避免百条列表挂出 `2N` 个高频订阅器，见 `BUG 0189` R3）；
 * 仅在 `text` 变化触发动画的 `<= 280ms` 在途窗口内临时订阅并在切入 `'off'` 或窗口离屏时即时 `cancel()`，
 * 完整遵守 `spec/0020` 条款 8。
 */
export const BlurSwapText: React.FC<BlurSwapTextProps> = React.memo(function BlurSwapText({
  text,
  className,
  crossfade = false,
  blurPx,
  multiline = false,
  dataSlot = 'blur-swap-text',
  initialPreviousText,
}) {
  const incomingRef = React.useRef<HTMLSpanElement | null>(null);
  const outgoingRef = React.useRef<HTMLSpanElement | null>(null);
  const prevTextRef = React.useRef(initialPreviousText ?? text);
  const latestTextRef = React.useRef(text);
  latestTextRef.current = text;
  const swapGenRef = React.useRef(0);
  const [outgoingText, setOutgoingText] = React.useState<string | null>(null);
  const [outgoingGen, setOutgoingGen] = React.useState(0);

  React.useLayoutEffect(() => {
    const previous = prevTextRef.current;
    const changed = previous !== text;
    prevTextRef.current = text;
    if (!changed) {
      return;
    }

    const gen = ++swapGenRef.current;
    const el = incomingRef.current;
    const effectiveMode = readEffectiveMotionMode();
    const motionConfig = buildBlurSwapMotionConfig(effectiveMode, crossfade, blurPx);
    if (!el || !motionConfig || typeof el.animate !== 'function') {
      setOutgoingText(null);
      return;
    }

    if (crossfade && previous) {
      setOutgoingText(previous);
      setOutgoingGen(gen);
    } else {
      setOutgoingText(null);
    }

    const animation = el.animate(motionConfig.incomingKeyframes, {
      duration: motionConfig.incomingDurationMs,
      easing: `cubic-bezier(${EASE_OUT_EXPO.join(',')})`,
    });

    let active = true;
    const unsubscribe =
      typeof useUiStore.subscribe === 'function'
        ? useUiStore.subscribe((state) => {
            if (!active) return;
            if (resolveEffectiveMotionMode(state.resolvedMotionMode, state.isWindowVisible) === 'off') {
              active = false;
              animation.cancel();
              if (swapGenRef.current === gen) {
                setOutgoingText(null);
              }
              unsubscribe?.();
            }
          })
        : undefined;

    if (animation.finished && typeof animation.finished.then === 'function') {
      void animation.finished.then(
        () => {
          active = false;
          unsubscribe?.();
        },
        () => {
          active = false;
          unsubscribe?.();
        },
      );
    }

    return () => {
      const interruptedBeforeFinish = active;
      active = false;
      unsubscribe?.();
      animation.cancel();
      // React.StrictMode 首帧模拟卸载重放（同 text 未切换且动画尚未自然结束）时回滚 prevTextRef，
      // 防止二次重放吞掉入场模糊动画并残留旧字重影（BUG 0191 Carbon 复核 P0-1）。
      if (interruptedBeforeFinish && latestTextRef.current === text) {
        prevTextRef.current = previous;
      }
    };
  }, [blurPx, crossfade, text]);

  React.useLayoutEffect(() => {
    if (!crossfade || outgoingText === null) {
      return;
    }
    const el = outgoingRef.current;
    const effectiveMode = readEffectiveMotionMode();
    const motionConfig = buildBlurSwapMotionConfig(effectiveMode, crossfade, blurPx);
    if (!el || !motionConfig || typeof el.animate !== 'function') {
      setOutgoingText(null);
      return;
    }

    const gen = outgoingGen;
    const animation = el.animate(motionConfig.outgoingKeyframes, {
      duration: motionConfig.outgoingDurationMs,
      easing: `cubic-bezier(${EASE_OUT_EXPO.join(',')})`,
      fill: 'forwards',
    });

    let active = true;
    const clearIfCurrent = () => {
      active = false;
      unsubscribe?.();
      if (swapGenRef.current === gen) {
        setOutgoingText(null);
      }
    };

    const unsubscribe =
      typeof useUiStore.subscribe === 'function'
        ? useUiStore.subscribe((state) => {
            if (!active) return;
            if (resolveEffectiveMotionMode(state.resolvedMotionMode, state.isWindowVisible) === 'off') {
              animation.cancel();
              clearIfCurrent();
            }
          })
        : undefined;

    const timer = window.setTimeout(clearIfCurrent, motionConfig.outgoingDurationMs + 40);
    if (animation.finished && typeof animation.finished.then === 'function') {
      void animation.finished.then(clearIfCurrent, () => {
        active = false;
        unsubscribe?.();
      });
    }

    return () => {
      active = false;
      unsubscribe?.();
      window.clearTimeout(timer);
      animation.cancel();
    };
  }, [blurPx, crossfade, outgoingGen, outgoingText]);

  if (!crossfade) {
    return (
      <span ref={incomingRef} data-slot={dataSlot} className={className}>
        {text}
      </span>
    );
  }

  return (
    <span
      data-slot={dataSlot}
      className={cn('relative block min-w-0 max-w-full', className)}
    >
      <span
        ref={incomingRef}
        className={cn('block min-w-0', multiline ? 'break-words' : 'truncate')}
      >
        {text}
      </span>
      {outgoingText !== null ? (
        <span
          ref={outgoingRef}
          aria-hidden="true"
          data-slot="blur-swap-outgoing"
          className={cn(
            'pointer-events-none absolute inset-0 block min-w-0',
            multiline ? 'break-words' : 'truncate',
          )}
        >
          {outgoingText}
        </span>
      ) : null}
    </span>
  );
});
