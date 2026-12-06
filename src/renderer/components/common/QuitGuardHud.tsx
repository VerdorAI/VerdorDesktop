import * as React from 'react';
import { AnimatePresence, m } from 'motion/react';
import { Check, Power } from 'lucide-react';
import type { QuitGuardState } from '@shared/contracts/desktop-api';
import {
  clearInlineMotionFilter,
  EASE_OUT_EXPO,
  REDUCED_FADE_MAX_MS,
  resolveEffectiveMotionMode,
  TRANSITION_INSTANT,
  type MotionPresencePreset,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform';
import { useUiStore, type ResolvedMotionMode } from '@/stores/ui.store';

// ==============================
// 导出组件属性契约
// ==============================

/**
 * `[Renderer]` {@link QuitGuardHud} 全局快捷键退出确认灵动胶囊组件属性。
 */
export interface QuitGuardHudProps {
  /**
   * 可选受控状态快照（主要用于组件单测与故事预览）；
   * 省略时自动订阅 `@/platform` 的 `onQuitGuardState` 主进程事件流。
   */
  readonly stateOverride?: QuitGuardState | null;
  /** 可选追加至外层定位视口容器的额外样式类名。 */
  readonly className?: string;
}

// ==============================
// 私有几何常量与动效预设辅助
// ==============================

const RING_SIZE = 28;
const RING_STROKE = 2.25;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function clamp01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function createQuitHudMotionPreset(
  mode: ResolvedMotionMode,
  isWindowVisible: boolean,
): MotionPresencePreset {
  const effectiveMode = resolveEffectiveMotionMode(mode, isWindowVisible);

  if (effectiveMode === 'off') {
    return {
      initial: false,
      animate: { opacity: 1, y: 0, scale: 1, filter: 'none' },
      exit: { opacity: 1, y: 0, scale: 1, filter: 'none' },
      transition: TRANSITION_INSTANT,
      enabled: false,
      effectiveMode,
    };
  }

  if (effectiveMode === 'reduced') {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1, filter: 'none' },
      exit: { opacity: 0 },
      transition: {
        duration: REDUCED_FADE_MAX_MS / 1000,
        ease: EASE_OUT_EXPO,
      },
      enabled: true,
      effectiveMode,
    };
  }

  return {
    initial: { opacity: 0, y: -12, scale: 0.96 },
    animate: { opacity: 1, y: 0, scale: 1, filter: 'none' },
    exit: { opacity: 0, y: -8, scale: 0.96 },
    transition: {
      duration: 0.18,
      ease: EASE_OUT_EXPO,
    },
    enabled: true,
    effectiveMode,
  };
}

/** 计算给定状态下当前时刻的蓄力进度（`0..1`）与待命倒计时剩余比例（`0..1`）。 */
function computeLiveRatios(
  state: QuitGuardState | null,
  nowMs: number,
): { holdRatio: number; armedRemainingRatio: number } {
  if (!state || state.phase === 'idle') {
    return { holdRatio: 0, armedRemainingRatio: 0 };
  }
  if (state.phase === 'quitting') {
    return { holdRatio: 1, armedRemainingRatio: 0 };
  }
  if (state.phase === 'holding') {
    const duration = Math.max(1, state.holdDurationMs);
    const elapsed = Math.max(0, nowMs - state.startedAt);
    return {
      holdRatio: clamp01(elapsed / duration),
      armedRemainingRatio: 1,
    };
  }
  // phase === 'armed'
  const windowMs = Math.max(1, state.doubleTapWindowMs);
  const remainingMs = Math.max(0, state.expiresAt - nowMs);
  return {
    holdRatio: 0,
    armedRemainingRatio: clamp01(remainingMs / windowMs),
  };
}

// ==============================
// 导出纸墨轩风格退出确认灵动胶囊 HUD
// ==============================

/**
 * `[Renderer]` 幽篁桌面端顶部居中键盘退出确认灵动胶囊 HUD（层叠位于 `Toast` 之上）。
 *
 * @remarks
 * - **双模式实时动效反馈**：
 *   - `holding`（长按蓄力）：宣纸/玄墨高透胶囊浮现，左侧朱砂进度环与底层微光同步平滑蓄满，
 *     右侧 `⌘ Q` / `Ctrl Q` 键帽呈拟真下沉按压态；
 *   - `armed`（待二次确认）：键帽回弹抬起，文案提示再次按键或长按完成退出，底部纤细进度条
 *     平滑收缩展示剩余确认窗口；
 *   - `quitting`（确认退出）：圆环闭合满格并切换确认图标，胶囊轻盈收拢后交由主进程安全关闭。
 * - **零重排与节能护栏**：全部进度动画采用 `transform: scaleX(...)` 与 SVG `strokeDashoffset`，
 *   仅在胶囊激活态运行 `requestAnimationFrame`，收起或切至 `'off'` 动效档位时立即零功耗停止；
 * - **桌宠透明窗口豁免**：`#/overlay/pet` 路由下不挂载，避免小尺寸透明浮层出现裁切。
 */
export const QuitGuardHud: React.FC<QuitGuardHudProps> = ({ stateOverride, className }) => {
  const [subscribedState, setSubscribedState] = React.useState<QuitGuardState | null>(null);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const capsuleRef = React.useRef<HTMLDivElement | null>(null);

  const isPetOverlayRoute =
    typeof window !== 'undefined' && window.location.hash.startsWith('#/overlay/pet');

  React.useEffect(() => {
    if (stateOverride !== undefined || isPetOverlayRoute) {
      return;
    }
    let unsub: (() => void) | undefined;
    try {
      const client = getVerdorClient();
      unsub = client.onQuitGuardState?.((nextState) => {
        setSubscribedState(nextState);
      });
    } catch {
      // 平台客户端未就绪（例如早期挂载或纯测试环境）时保持静默。
    }
    return () => {
      unsub?.();
    };
  }, [stateOverride, isPetOverlayRoute]);

  const activeState = stateOverride !== undefined ? stateOverride : subscribedState;
  const visible = Boolean(activeState && activeState.phase !== 'idle') && !isPetOverlayRoute;
  const effectiveMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);

  const [ratios, setRatios] = React.useState(() =>
    computeLiveRatios(activeState, Date.now()),
  );

  React.useEffect(() => {
    if (!visible || !activeState) {
      setRatios({ holdRatio: 0, armedRemainingRatio: 0 });
      return;
    }

    setRatios(computeLiveRatios(activeState, Date.now()));

    if (
      effectiveMode === 'off' ||
      activeState.phase === 'quitting' ||
      typeof window === 'undefined' ||
      typeof window.requestAnimationFrame !== 'function'
    ) {
      return;
    }

    let rafId = 0;
    const tick = () => {
      const next = computeLiveRatios(activeState, Date.now());
      setRatios(next);
      if (
        (activeState.phase === 'holding' && next.holdRatio < 1) ||
        (activeState.phase === 'armed' && next.armedRemainingRatio > 0)
      ) {
        rafId = window.requestAnimationFrame(tick);
      }
    };
    rafId = window.requestAnimationFrame(tick);

    return () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [activeState, visible, effectiveMode]);

  const motionPreset = React.useMemo(
    () => createQuitHudMotionPreset(resolvedMotionMode, isWindowVisible),
    [resolvedMotionMode, isWindowVisible],
  );

  React.useEffect(() => {
    if (!motionPreset.enabled) {
      clearInlineMotionFilter(capsuleRef.current);
    }
  }, [motionPreset.enabled]);

  if (isPetOverlayRoute) {
    return null;
  }

  const phase = activeState?.phase ?? 'idle';
  const isMac = (activeState?.platform ?? 'darwin') === 'darwin';
  const isHolding = phase === 'holding';
  const isQuitting = phase === 'quitting';
  const isArmed = phase === 'armed';

  const ringProgress = isQuitting
    ? 1
    : isHolding
      ? ratios.holdRatio
      : ratios.armedRemainingRatio;
  const ringDashOffset = RING_CIRCUMFERENCE * (1 - clamp01(ringProgress));
  const fillScaleX = isQuitting ? 1 : isHolding ? ratios.holdRatio : 0;
  const bottomBarScaleX = isQuitting
    ? 1
    : isHolding
      ? ratios.holdRatio
      : ratios.armedRemainingRatio;

  const titleText = isQuitting
    ? '正在退出幽篁…'
    : isHolding
      ? '继续按住退出幽篁'
      : '再按一次退出幽篁';

  const subtitleText = isQuitting
    ? '即将安全关闭'
    : isHolding
      ? '或松开后再按一次'
      : '也可长按完成退出 · Esc 取消';

  const modKeyLabel = isMac ? '⌘' : 'Ctrl';

  return (
    <div
      data-slot="quit-guard-viewport"
      className={cn(
        'pointer-events-none fixed top-3.5 left-1/2 -translate-x-1/2 z-[calc(var(--z-toast)+1)] flex justify-center select-none',
        className,
      )}
    >
      <AnimatePresence>
        {visible && activeState ? (
          <m.div
            key="quit-guard-capsule"
            ref={capsuleRef}
            data-slot="quit-guard-hud"
            data-phase={phase}
            data-confirm-reason={activeState.confirmReason ?? ''}
            role="status"
            aria-live="assertive"
            aria-atomic="true"
            initial={motionPreset.initial}
            animate={
              isQuitting && effectiveMode === 'full'
                ? { opacity: 1, y: 0, scale: 0.985, filter: 'none' }
                : motionPreset.animate
            }
            exit={motionPreset.exit}
            transition={motionPreset.transition}
            onAnimationComplete={() => clearInlineMotionFilter(capsuleRef.current)}
            style={{ boxShadow: 'var(--shadow-popover)' }}
            className={cn(
              'relative flex min-w-[276px] max-w-[min(360px,calc(100vw-32px))] items-center gap-3 overflow-hidden rounded-2xl border bg-popover/95 px-3.5 py-2.5 text-popover-foreground backdrop-blur-md transition-colors duration-150',
              isQuitting
                ? 'border-destructive/65'
                : isHolding
                  ? 'border-destructive/45'
                  : 'border-border',
            )}
          >
            {/* 长按蓄力底层朱砂柔光（纯 transform 合成层，零重排） */}
            <div
              aria-hidden="true"
              data-slot="quit-guard-charge-fill"
              className="pointer-events-none absolute inset-0 origin-left bg-destructive/10 transition-opacity duration-150"
              style={{
                opacity: isHolding || isQuitting ? 1 : 0,
                transform: `scaleX(${fillScaleX})`,
              }}
            />

            {/* 左侧环形进度与电源/确认微标 */}
            <div className="relative z-[1] flex size-7 shrink-0 items-center justify-center">
              <svg
                width={RING_SIZE}
                height={RING_SIZE}
                viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
                aria-hidden="true"
                className="-rotate-90"
              >
                <circle
                  cx={RING_SIZE / 2}
                  cy={RING_SIZE / 2}
                  r={RING_RADIUS}
                  fill="none"
                  strokeWidth={RING_STROKE}
                  className="stroke-border"
                />
                <circle
                  data-slot="quit-guard-ring"
                  cx={RING_SIZE / 2}
                  cy={RING_SIZE / 2}
                  r={RING_RADIUS}
                  fill="none"
                  strokeWidth={RING_STROKE}
                  strokeLinecap="round"
                  strokeDasharray={RING_CIRCUMFERENCE}
                  strokeDashoffset={ringDashOffset}
                  className={cn(
                    'transition-colors duration-150',
                    isArmed ? 'stroke-primary/70' : 'stroke-destructive',
                  )}
                />
              </svg>
              <m.span
                aria-hidden="true"
                animate={
                  effectiveMode === 'full'
                    ? {
                        scale: isQuitting ? 1.05 : isHolding ? 0.9 : 1,
                      }
                    : undefined
                }
                transition={
                  effectiveMode === 'full'
                    ? { duration: 0.14, ease: EASE_OUT_EXPO }
                    : TRANSITION_INSTANT
                }
                className={cn(
                  'absolute inset-0 flex items-center justify-center transition-colors duration-150',
                  isQuitting || isHolding ? 'text-destructive' : 'text-foreground',
                )}
              >
                {isQuitting ? (
                  <Check className="size-3.5" strokeWidth={2.25} />
                ) : (
                  <Power className="size-3.5" strokeWidth={1.9} />
                )}
              </m.span>
            </div>

            {/* 中段双行清晰文案 */}
            <div className="relative z-[1] min-w-0 flex-1">
              <div
                data-slot="quit-guard-title"
                className="truncate text-[12.5px] font-medium leading-tight text-foreground"
              >
                {titleText}
              </div>
              <div
                data-slot="quit-guard-subtitle"
                className="mt-0.5 truncate text-[11px] leading-tight text-muted-foreground tabular"
              >
                {subtitleText}
              </div>
            </div>

            {/* 右侧拟真按压键帽组（⌘ Q / Ctrl Q） */}
            <m.div
              data-slot="quit-guard-keys"
              animate={
                effectiveMode === 'full'
                  ? {
                      y: isHolding ? 1 : 0,
                      scale: isQuitting ? 0.96 : isHolding ? 0.94 : 1,
                    }
                  : undefined
              }
              transition={
                effectiveMode === 'full'
                  ? { duration: 0.12, ease: EASE_OUT_EXPO }
                  : TRANSITION_INSTANT
              }
              className="relative z-[1] inline-flex shrink-0 items-center gap-1"
            >
              {[modKeyLabel, 'Q'].map((keyLabel) => (
                <kbd
                  key={keyLabel}
                  className={cn(
                    'inline-flex h-6 min-w-6 items-center justify-center rounded-md border px-1.5 font-mono text-[11px] font-medium leading-none transition-colors duration-150 tabular',
                    isQuitting
                      ? 'border-destructive/70 bg-destructive text-destructive-foreground'
                      : isHolding
                        ? 'border-destructive/50 bg-destructive/15 text-destructive'
                        : 'border-border bg-muted/80 text-foreground',
                  )}
                >
                  {keyLabel}
                </kbd>
              ))}
            </m.div>

            {/* 底部边缘超纤细合成层进度条（蓄力正向增长 / 待命窗口倒计时收缩） */}
            <div
              aria-hidden="true"
              data-slot="quit-guard-progress-bar"
              className={cn(
                'pointer-events-none absolute right-0 bottom-0 left-0 h-[2px] origin-left transition-colors duration-150',
                isArmed ? 'bg-primary/65' : 'bg-destructive',
              )}
              style={{
                transform: `scaleX(${clamp01(bottomBarScaleX)})`,
              }}
            />
          </m.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
};
QuitGuardHud.displayName = 'QuitGuardHud';
