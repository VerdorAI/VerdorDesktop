/**
 * `[Renderer]` 幽篁（Verdor）启卷冷启动加载界面（Act I · 对应 `spec/0020` 与 `.stitch/designs/0061/`）。
 */

import * as React from 'react';
import { m } from 'motion/react';
import { Laptop } from 'lucide-react';
import type { LocalRuntimeLaunchMode } from '@shared/types/index';
import { VerdorBrandIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  EASE_MICRO,
  EASE_OUT_EXPO,
  EASE_PANEL,
  SPRING_VELVET_CARD,
  SPRING_VELVET_HERO,
  clearInlineMotionFilter,
  createTransientBlurPreset,
  resolveEffectiveMotionMode,
  resolveVelvetTransition,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出 Props 契约与启卷冷启动组件
// ==============================

/**
 * 启卷冷启动屏的生命周期阶段：
 * - `'connecting'`：正在连接或唤起本机服务；
 * - `'settling'`：握手已就绪，丝绸进度轨平滑满轨至 100% 并保留 160ms 视觉确认礼仪；
 * - `'exiting'`：文案、进度轨与底部入口轻柔上隐，唯留品牌印记交接至工作台单段归中。
 */
export type LaunchSplashPhase = 'connecting' | 'settling' | 'exiting';

/**
 * {@link LaunchSplash} 的组件属性接口。
 */
export interface LaunchSplashProps {
  /** 用户配置的本机服务启动偏好（仅用于调整自然语言阶段说明，不暴露工程参数）。 */
  readonly launchMode: LocalRuntimeLaunchMode;
  /** 是否运行在 Electron 无边框窗口宿主中（顶部挂载可拖拽透明标题条）。 */
  readonly isElectron: boolean;
  /** 点击底部「切换其他设备」时触发的回调，切回手动节点选择视图。 */
  readonly onSwitchOtherDevice: () => void;
  /** 启卷阶段态（默认 `'connecting'`），用于驱动 100% 满轨礼仪停顿与文案柔和上隐退场。 */
  readonly phase?: LaunchSplashPhase;
  /** 可选追加至根容器的自定义类名。 */
  readonly className?: string;
}

const SPLASH_STEPS = [
  { id: 'service', label: '唤起本机服务' },
  { id: 'studio', label: '准备数字书斋' },
  { id: 'workbench', label: '进入工作台' },
] as const;

/**
 * `[Renderer]` 全视口沉浸式「正在启动 Verdor」启卷冷启动加载屏。
 *
 * @remarks
 * - **全视口昼夜氛围底布**：与 `WorkbenchAmbientCanvas` 同源定位并叠加互质轻澜呼吸层
 *   （浅色日和竹影清竹亮绿、暗色墨竹夜露青金石冷蓝），切入工作台零跳变；
 * - **纯 GPU 呼吸光晕与强减速涟漪**：品牌印记经 {@link SPRING_VELVET_HERO} 微落定焦，
 *   光晕底座、双层强减速发散环与丝绸流光扫掠全部由纯 CSS GPU 合成层驱动，均衡节能 / 减弱 / 关闭 / 离屏自动零消耗停帧；
 * - **共享元素与礼仪收束**：品牌徽标绑定 `layoutId="verdor-launch-emblem"`，就绪时先推满进度轨至 `100%`
 *   并以瞬态柔焦切换文案，随后文案柔和上隐，印记无缝垂直飞渡至欢迎舞台全屏正中。
 */
export const LaunchSplash: React.FC<LaunchSplashProps> = ({
  launchMode,
  isElectron,
  onSwitchOtherDevice,
  phase = 'connecting',
  className,
}) => {
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const renderFrameRateMode = useUiStore((s) => s.renderFrameRateMode);
  const ambientBackgroundMode = useUiStore((s) => s.ambientBackgroundMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotion = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const allowGpuAmbientLoop =
    effectiveMotion === 'full' && renderFrameRateMode === 'native' && isWindowVisible;
  const allowAmbientBackgroundWave = allowGpuAmbientLoop && ambientBackgroundMode === 'dynamic';
  const splashAmbientMotion = ambientBackgroundMode === 'dynamic' ? effectiveMotion : 'off';

  // 分阶段自然推进微进度（纯感知指引，不阻断真实握手完成即刻推满收束）
  const [stageIndex, setStageIndex] = React.useState<0 | 1 | 2>(0);
  const wordmarkBlurRef = React.useRef<HTMLSpanElement | null>(null);

  React.useEffect(() => {
    if (phase !== 'connecting') return undefined;
    const t1 = window.setTimeout(() => setStageIndex(1), 460);
    const t2 = window.setTimeout(() => setStageIndex(2), 1080);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [phase]);

  const isSettled = phase === 'settling' || phase === 'exiting';
  const isExiting = phase === 'exiting';
  const effectiveStageIndex: 0 | 1 | 2 = isSettled ? 2 : stageIndex;
  const progressScale = isSettled
    ? 1
    : effectiveStageIndex === 0
      ? 0.24
      : effectiveStageIndex === 1
        ? 0.64
        : 0.9;

  const heroTransition = resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_HERO, {
    isWindowVisible,
  });
  const cardTransition = resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_CARD, {
    delaySec: 0.18,
    isWindowVisible,
  });
  const wordmarkPreset = React.useMemo(
    () =>
      createTransientBlurPreset(resolvedMotionMode, {
        radiusPx: 2.4,
        yPx: 10,
        durationMs: 280,
        delayMs: 90,
        isWindowVisible,
      }),
    [resolvedMotionMode, isWindowVisible],
  );

  React.useEffect(() => {
    if (!wordmarkPreset.enabled) {
      clearInlineMotionFilter(wordmarkBlurRef.current);
    }
  }, [wordmarkPreset.enabled]);

  const exitTransition =
    effectiveMotion === 'off'
      ? { duration: 0 }
      : effectiveMotion === 'reduced'
        ? { duration: 0.1, ease: 'easeOut' as const }
        : { duration: 0.18, ease: EASE_MICRO };

  const dragBarStyle: React.CSSProperties | undefined = isElectron
    ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
    : undefined;

  const statusHeading = isSettled ? '已就绪，正在展开工作台' : '正在启动 Verdor';
  const statusSubtitle = isSettled
    ? '本机服务连接就绪，准备进入工作台'
    : launchMode === 'persistent'
      ? '正在连接本机后台服务，随后进入工作台'
      : '正在准备本机环境，随后进入工作台';

  return (
    <div
      data-slot="startup-autoconnect-card"
      data-splash-motion={effectiveMotion}
      data-splash-phase={phase}
      className={cn(
        'relative flex h-full w-full flex-1 flex-col items-center justify-center overflow-hidden bg-background text-foreground select-none',
        className,
      )}
    >
      {/* 0. 全视口无缝昼夜氛围画布（与 WorkbenchAmbientCanvas 同源定位与轻澜层，切页零跳变） */}
      {ambientBackgroundMode !== 'off' ? (
        <div
          aria-hidden="true"
          data-slot="launch-splash-ambient"
          data-ambient-mode={ambientBackgroundMode}
          data-ambient-motion={splashAmbientMotion}
          className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
        >
          <div className="pointer-events-none absolute -top-[22%] left-[6%] h-[78%] w-[88%] opacity-95">
            <div
              className={cn(
                'verdor-ambient-orb-primary pointer-events-none size-full',
                allowAmbientBackgroundWave && 'verdor-ambient-orb-primary-ambient',
              )}
            />
          </div>
          <div className="pointer-events-none absolute -right-[4%] -bottom-[24%] h-[68%] w-[72%] opacity-60">
            <div
              className={cn(
                'verdor-ambient-orb-secondary pointer-events-none size-full',
                allowAmbientBackgroundWave && 'verdor-ambient-orb-secondary-ambient',
              )}
            />
          </div>
        </div>
      ) : null}

      {/* 顶部透明无边框拖拽区（与 macOS 红绿灯中心线自然对齐，并兼容连接页顶栏契约） */}
      <header
        aria-hidden="true"
        data-slot="connect-title-bar"
        style={dragBarStyle}
        className="absolute inset-x-0 top-0 z-[1] h-[52px]"
      />

      {/* 1. 黄金视觉中心：柔光底座 + 纯 GPU 双环强减速涟漪 + 幽篁印记 + 衬线字标 + 丝带进度轨 */}
      <div className="relative z-[1] flex -translate-y-6 flex-col items-center px-6 text-center">
        <div className="relative flex size-[68px] items-center justify-center">
          {/* 宣纸/玄墨透光晕底与双层强减速涟漪（退场时轻柔敛去，仅留印记本体飞渡） */}
          <m.span
            aria-hidden="true"
            initial={effectiveMotion === 'full' ? { opacity: 0, scale: 0.78 } : false}
            animate={isExiting ? { opacity: 0, scale: 1.1 } : { opacity: 1, scale: 1 }}
            transition={isExiting ? exitTransition : heroTransition}
            className={cn(
              'verdor-splash-emblem-aura pointer-events-none absolute -inset-9 rounded-full',
              allowGpuAmbientLoop && !isExiting && 'verdor-splash-emblem-aura-active',
            )}
          />
          {effectiveMotion === 'full' && !isExiting ? (
            <>
              <span
                aria-hidden="true"
                className={cn(
                  'verdor-splash-ring-inner pointer-events-none absolute -inset-2.5 rounded-2xl border',
                  allowGpuAmbientLoop && 'verdor-splash-ring-inner-active',
                )}
              />
              <span
                aria-hidden="true"
                className={cn(
                  'verdor-splash-ring-outer pointer-events-none absolute -inset-5 rounded-2xl border',
                  allowGpuAmbientLoop && 'verdor-splash-ring-outer-active',
                )}
              />
            </>
          ) : !isExiting ? (
            <span
              aria-hidden="true"
              className="verdor-splash-ring-inner pointer-events-none absolute -inset-2.5 rounded-2xl border opacity-60"
            />
          ) : null}

          <m.div
            layoutId="verdor-launch-emblem"
            data-slot="launch-splash-emblem"
            initial={effectiveMotion === 'full' ? { opacity: 0, scale: 0.88, y: 10 } : false}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={heroTransition}
            className="relative flex size-[68px] items-center justify-center rounded-2xl shadow-md"
          >
            <VerdorBrandIcon size={68} />
          </m.div>
        </div>

        {/* 品牌花体字标与中文副标（启卷柔焦沁出；退场时轻柔上隐） */}
        <m.div
          animate={
            isExiting
              ? { opacity: 0, y: effectiveMotion === 'full' ? -12 : 0 }
              : { opacity: 1, y: 0 }
          }
          transition={exitTransition}
          className="mt-4 flex flex-col items-center"
        >
          <m.span
            ref={wordmarkBlurRef}
            initial={wordmarkPreset.initial}
            animate={wordmarkPreset.animate}
            transition={wordmarkPreset.transition}
            onAnimationComplete={() => clearInlineMotionFilter(wordmarkBlurRef.current)}
            className="verdor-brand-script text-[30px] leading-tight text-foreground"
          >
            Verdor
          </m.span>
          <m.span
            initial={effectiveMotion === 'off' ? false : { opacity: 0, y: effectiveMotion === 'full' ? 6 : 0 }}
            animate={{ opacity: 1, y: 0 }}
            transition={
              effectiveMotion === 'off'
                ? { duration: 0 }
                : effectiveMotion === 'reduced'
                  ? { duration: 0.12, ease: 'easeOut' }
                  : { duration: 0.3, delay: 0.14, ease: EASE_OUT_EXPO }
            }
            className="mt-0.5 pl-[0.34em] text-[11.5px] tracking-[0.34em] text-muted-foreground"
          >
            幽 篁
          </m.span>
        </m.div>

        {/* 丝绸流光进度轨与三步自然语言微状态点 */}
        <m.div
          role="status"
          aria-live="polite"
          initial={effectiveMotion === 'off' ? false : { opacity: 0, y: effectiveMotion === 'full' ? 12 : 0 }}
          animate={
            isExiting
              ? { opacity: 0, y: effectiveMotion === 'full' ? -12 : 0 }
              : { opacity: 1, y: 0 }
          }
          transition={isExiting ? exitTransition : cardTransition}
          className="mt-7 flex flex-col items-center"
        >
          <h1
            key={statusHeading}
            className={cn(
              'text-[14.5px] font-medium tracking-[0.01em] text-foreground',
              isSettled && effectiveMotion === 'full' && 'verdor-splash-status-swap',
            )}
          >
            {statusHeading}
          </h1>
          <p className="mt-1 text-[12px] text-muted-foreground">{statusSubtitle}</p>

          {/* 丝绸水平细进度轨（纯合成层 scaleX 驱动，零 width 重排，含纯 GPU 流光扫掠与满轨微光） */}
          <div
            aria-hidden="true"
            className={cn(
              'relative mt-3.5 h-[2.5px] w-52 overflow-hidden rounded-full bg-border transition-shadow duration-200',
              isSettled && effectiveMotion === 'full' && 'verdor-splash-silk-track-complete',
            )}
          >
            <m.div
              className={cn(
                'verdor-splash-silk-fill relative h-full w-full origin-left overflow-hidden rounded-full',
                allowGpuAmbientLoop && !isExiting && 'verdor-splash-silk-fill-sheen',
              )}
              initial={effectiveMotion === 'off' ? false : { scaleX: 0.14 }}
              animate={{ scaleX: progressScale }}
              transition={
                effectiveMotion === 'off'
                  ? { duration: 0 }
                  : effectiveMotion === 'reduced'
                    ? { duration: 0.12, ease: 'easeOut' }
                    : { duration: isSettled ? 0.24 : 0.56, ease: EASE_PANEL }
              }
            />
          </div>

          {/* 三步自然语言微状态点 */}
          <div className="mt-3 flex items-center gap-2.5 text-[11.5px] text-muted-foreground">
            {SPLASH_STEPS.map((step, index) => {
              const isDone = isSettled || index < effectiveStageIndex;
              const isActive = !isSettled && index === effectiveStageIndex;
              return (
                <React.Fragment key={step.id}>
                  {index > 0 ? (
                    <span aria-hidden="true" className="text-border">
                      ·
                    </span>
                  ) : null}
                  <span
                    className={cn(
                      'inline-flex items-center gap-1.5 transition-colors duration-200',
                      isDone && 'text-primary',
                      isActive && 'font-medium text-foreground',
                      !isDone && !isActive && 'text-muted-foreground/65',
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'size-1.5 rounded-full transition-colors duration-200',
                        isDone && 'bg-primary',
                        isActive && 'bg-primary ring-2 ring-primary/20',
                        !isDone && !isActive && 'bg-muted-foreground/40',
                      )}
                    />
                    <span>{step.label}</span>
                  </span>
                </React.Fragment>
              );
            })}
          </div>
        </m.div>
      </div>

      {/* 2. 底部静谧幽灵入口（延迟 240ms 低噪淡入，退场时同步上隐） */}
      <m.div
        initial={effectiveMotion === 'off' ? false : { opacity: 0, y: effectiveMotion === 'full' ? 8 : 0 }}
        animate={
          isExiting
            ? { opacity: 0, y: effectiveMotion === 'full' ? -8 : 0 }
            : { opacity: 1, y: 0 }
        }
        transition={
          isExiting
            ? exitTransition
            : effectiveMotion === 'off'
              ? { duration: 0 }
              : effectiveMotion === 'reduced'
                ? { duration: 0.12, ease: 'easeOut' }
                : { duration: 0.26, delay: 0.24, ease: EASE_OUT_EXPO }
        }
        className="absolute bottom-7 left-1/2 z-[1] -translate-x-1/2"
      >
        <Button
          variant="ghost"
          size="sm"
          onClick={onSwitchOtherDevice}
          className="text-muted-foreground hover:text-foreground"
        >
          <Laptop className="size-3.5" strokeWidth={1.75} />
          <span>切换其他设备</span>
        </Button>
      </m.div>
    </div>
  );
};
LaunchSplash.displayName = 'LaunchSplash';
