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
  EASE_PANEL,
  SPRING_VELVET_HERO,
  resolveEffectiveMotionMode,
  resolveVelvetTransition,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出 Props 契约与启卷冷启动组件
// ==============================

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
 * - **全视口昼夜氛围底布**：复用 `--verdor-ambient-orb-primary` / `--verdor-ambient-orb-secondary`
 *   语义变量（浅色日和竹影清竹亮绿、暗色墨竹夜露青金石冷蓝），无厚重白框与转圈加载；
 * - **共享元素衔接**：品牌徽标绑定 `layoutId="verdor-launch-emblem"` 与 {@link SPRING_VELVET_HERO}，
 *   连接就绪进入欢迎舞台时沿单段丝绒弹簧轨迹归中落位；
 * - **分级降级**：`'full'` 档展示双层柔和呼吸光环与丝绸进度轨；`'reduced'` 收敛为 `<= 120ms` 淡入；
 *   `'off'` 或窗口不可见时静止呈现，零持续帧消耗。
 */
export const LaunchSplash: React.FC<LaunchSplashProps> = ({
  launchMode,
  isElectron,
  onSwitchOtherDevice,
  className,
}) => {
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotion = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);

  // 分阶段自然推进微进度（纯感知指引，不阻断真实握手完成即刻切入）
  const [stageIndex, setStageIndex] = React.useState<0 | 1 | 2>(0);

  React.useEffect(() => {
    const t1 = window.setTimeout(() => setStageIndex(1), 460);
    const t2 = window.setTimeout(() => setStageIndex(2), 1180);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, []);

  const progressScale = stageIndex === 0 ? 0.28 : stageIndex === 1 ? 0.68 : 0.92;
  const heroTransition = resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_HERO, {
    isWindowVisible,
  });

  const dragBarStyle: React.CSSProperties | undefined = isElectron
    ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
    : undefined;

  return (
    <div
      data-slot="startup-autoconnect-card"
      data-splash-motion={effectiveMotion}
      className={cn(
        'relative flex h-full w-full flex-1 flex-col items-center justify-center overflow-hidden bg-background text-foreground select-none',
        className,
      )}
    >
      {/* 0. 全视口无缝昼夜氛围画布（浅色清竹亮绿 / 暗色青金石冷蓝，零硬编码色值） */}
      <div
        aria-hidden="true"
        data-slot="launch-splash-ambient"
        className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
      >
        <div className="verdor-ambient-orb-primary pointer-events-none absolute -top-[22%] left-[6%] h-[78%] w-[88%] opacity-95" />
        <div className="verdor-ambient-orb-secondary pointer-events-none absolute -right-[4%] -bottom-[24%] h-[68%] w-[72%] opacity-60" />
      </div>

      {/* 顶部透明无边框拖拽区（与 macOS 红绿灯中心线自然对齐，并兼容连接页顶栏契约） */}
      <header
        aria-hidden="true"
        data-slot="connect-title-bar"
        style={dragBarStyle}
        className="absolute inset-x-0 top-0 z-[1] h-[52px]"
      />

      {/* 1. 黄金视觉中心：幽篁印记 + 双层呼吸光环 + 衬线字标 + 丝带进度轨 */}
      <div className="relative z-[1] flex -translate-y-5 flex-col items-center px-6 text-center">
        <div className="relative flex size-[68px] items-center justify-center">
          {effectiveMotion === 'full' ? (
            <>
              <m.span
                aria-hidden="true"
                className="pointer-events-none absolute -inset-2.5 rounded-2xl border border-primary/20 dark:border-lapis/28"
                initial={{ scale: 0.94, opacity: 0.25 }}
                animate={{ scale: [0.94, 1.08, 1.16], opacity: [0.25, 0.85, 0] }}
                transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
              />
              <m.span
                aria-hidden="true"
                className="pointer-events-none absolute -inset-5 rounded-2xl border border-primary/10 dark:border-lapis/14"
                initial={{ scale: 0.95, opacity: 0.15 }}
                animate={{ scale: [0.95, 1.09, 1.18], opacity: [0.15, 0.6, 0] }}
                transition={{ duration: 2.4, delay: 0.38, repeat: Infinity, ease: 'easeInOut' }}
              />
            </>
          ) : (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -inset-2.5 rounded-2xl border border-primary/15 dark:border-lapis/20"
            />
          )}

          <m.div
            layoutId="verdor-launch-emblem"
            data-slot="launch-splash-emblem"
            transition={heroTransition}
            className="relative flex size-[68px] items-center justify-center rounded-2xl shadow-md"
          >
            <VerdorBrandIcon size={68} />
          </m.div>
        </div>

        <m.div
          initial={effectiveMotion === 'off' ? false : { opacity: 0, y: effectiveMotion === 'full' ? 8 : 0 }}
          animate={{ opacity: 1, y: 0 }}
          transition={
            effectiveMotion === 'off'
              ? { duration: 0 }
              : effectiveMotion === 'reduced'
                ? { duration: 0.12, ease: 'easeOut' }
                : { duration: 0.36, delay: 0.08, ease: EASE_PANEL }
          }
          className="mt-4 flex flex-col items-center"
        >
          <span className="verdor-brand-script text-[30px] leading-tight text-foreground">
            Verdor
          </span>
          <span className="mt-0.5 pl-[0.3em] text-[11.5px] tracking-[0.3em] text-muted-foreground">
            幽 篁
          </span>
        </m.div>

        <m.div
          role="status"
          aria-live="polite"
          initial={effectiveMotion === 'off' ? false : { opacity: 0, y: effectiveMotion === 'full' ? 10 : 0 }}
          animate={{ opacity: 1, y: 0 }}
          transition={
            effectiveMotion === 'off'
              ? { duration: 0 }
              : effectiveMotion === 'reduced'
                ? { duration: 0.12, ease: 'easeOut' }
                : { duration: 0.4, delay: 0.14, ease: EASE_PANEL }
          }
          className="mt-7 flex flex-col items-center"
        >
          <h1 className="text-[14.5px] font-medium tracking-[0.01em] text-foreground">
            正在启动 Verdor
          </h1>
          <p className="mt-1 text-[12px] text-muted-foreground">
            {launchMode === 'persistent'
              ? '正在连接本机后台服务，随后进入工作台'
              : '正在准备本机环境，随后进入工作台'}
          </p>

          {/* 丝绸水平细进度轨（纯合成层 scaleX 驱动，零 width 重排） */}
          <div
            aria-hidden="true"
            className="mt-3.5 h-[2.5px] w-48 overflow-hidden rounded-full bg-border"
          >
            <m.div
              className="h-full w-full origin-left rounded-full bg-primary"
              initial={effectiveMotion === 'off' ? false : { scaleX: 0.14 }}
              animate={{ scaleX: progressScale }}
              transition={
                effectiveMotion === 'off'
                  ? { duration: 0 }
                  : effectiveMotion === 'reduced'
                    ? { duration: 0.12, ease: 'easeOut' }
                    : { duration: 0.68, ease: EASE_PANEL }
              }
            />
          </div>

          {/* 三步自然语言微状态点 */}
          <div className="mt-3 flex items-center gap-2.5 text-[11.5px] text-muted-foreground">
            {SPLASH_STEPS.map((step, index) => {
              const isDone = index < stageIndex;
              const isActive = index === stageIndex;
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
                        'size-1.5 rounded-full',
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

      {/* 2. 底部静谧幽灵入口 */}
      <div className="absolute bottom-7 left-1/2 z-[1] -translate-x-1/2">
        <Button
          variant="ghost"
          size="sm"
          onClick={onSwitchOtherDevice}
          className="text-muted-foreground hover:text-foreground"
        >
          <Laptop className="size-3.5" strokeWidth={1.75} />
          <span>切换其他设备</span>
        </Button>
      </div>
    </div>
  );
};
LaunchSplash.displayName = 'LaunchSplash';
