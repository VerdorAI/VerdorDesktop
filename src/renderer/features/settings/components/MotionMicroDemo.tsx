/**
 * `[Renderer]` 动效档位水平物理示范滑轨（1:1 复刻 `design/0045` Stitch 定稿）。
 *
 * @remarks
 * 切换动效档位或点击「试演一次」时，主色胶囊沿水平细轨真实往复滑动：
 * - `full`：`450ms EASE_OUT_EXPO` 丝滑滑行；
 * - `reduced`：`140ms` 纯透明度淡入，零长距离位移；
 * - `off`：瞬时直达终点，零过渡时间。
 */

import * as React from 'react';
import { m } from 'motion/react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { EASE_OUT_EXPO, REDUCED_FADE_MAX_MS, TRANSITION_INSTANT } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore, type MotionMode } from '@/stores/ui.store';

// ==============================
// 导出属性契约与动效微演示轨道组件
// ==============================

/** {@link MotionMicroDemo} 组件属性。 */
export interface MotionMicroDemoProps {
  /** 当前用户选择的动效档位。 */
  readonly motionMode: MotionMode;
  /** 可选额外样式类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 动效档位行内物理演示滑轨。
 */
export const MotionMicroDemo: React.FC<MotionMicroDemoProps> = ({ motionMode, className }) => {
  const { t } = useAppTranslation('settings');
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const [atEnd, setAtEnd] = React.useState(false);
  const [fadeNonce, setFadeNonce] = React.useState(0);
  const prevModeRef = React.useRef<MotionMode>(motionMode);

  // 每次切换动效档位时自动触发一次演示
  React.useEffect(() => {
    if (prevModeRef.current !== motionMode) {
      prevModeRef.current = motionMode;
      setAtEnd((prev) => !prev);
      setFadeNonce((n) => n + 1);
    }
  }, [motionMode]);

  const handleReplay = () => {
    setAtEnd((prev) => !prev);
    setFadeNonce((n) => n + 1);
  };

  const curveLabel =
    resolvedMotionMode === 'off'
      ? t('components.microDemo.motion.instant')
      : resolvedMotionMode === 'reduced'
        ? t('components.microDemo.motion.reduced')
        : t('components.microDemo.motion.full');

  const pillMotion =
    resolvedMotionMode === 'off'
      ? {
          initial: false as const,
          animate: { left: atEnd ? 'calc(100% - 56px)' : '0px', opacity: 1 },
          transition: TRANSITION_INSTANT,
        }
      : resolvedMotionMode === 'reduced'
        ? {
            initial: { opacity: 0.25 },
            animate: { opacity: 1, left: atEnd ? 'calc(100% - 56px)' : '0px' },
            transition: {
              opacity: { duration: REDUCED_FADE_MAX_MS / 1000, ease: EASE_OUT_EXPO },
              left: TRANSITION_INSTANT,
            },
          }
        : {
            initial: false as const,
            animate: { left: atEnd ? 'calc(100% - 56px)' : '0px', opacity: 1 },
            transition: { duration: 0.45, ease: EASE_OUT_EXPO },
          };

  return (
    <div
      data-slot="settings-motion-micro-demo"
      data-resolved-motion={resolvedMotionMode}
      className={cn(
        'flex items-center justify-between gap-4 border-l border-border/75 py-2 pl-4',
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span className="shrink-0 text-[12px] font-medium text-muted-foreground">
          {curveLabel}
        </span>
        <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
          <m.div
            key={resolvedMotionMode === 'reduced' ? `reduced-${fadeNonce}` : resolvedMotionMode}
            data-slot="settings-motion-demo-toast"
            initial={pillMotion.initial}
            animate={pillMotion.animate}
            transition={pillMotion.transition}
            className="absolute top-0 h-full w-14 rounded-full bg-primary"
          />
        </div>
      </div>

      <button
        type="button"
        data-slot="settings-motion-replay-btn"
        onClick={handleReplay}
        className="inline-flex h-7 shrink-0 items-center rounded-md border border-border/80 bg-background/80 px-2.5 text-[12px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-accent/70"
      >
        {t('components.microDemo.motion.replay')}
      </button>
    </div>
  );
};
MotionMicroDemo.displayName = 'MotionMicroDemo';
