/**
 * `[Renderer]` 幽篁（Verdor）启卷冷启动加载界面（Act I · 对应 `spec/0020` 与 `.stitch/designs/0061/`）。
 */

import * as React from 'react';
import { m } from 'motion/react';
import { Laptop, Loader2, RefreshCw } from 'lucide-react';
import type { BundledDaemonInfo } from '@shared/contracts/apis/updater';
import type { LocalRuntimeLaunchMode } from '@shared/types/index';
import { useHasRootAmbientCanvas } from '@/app/layout/WorkbenchAmbientCanvas';
import { VerdorBrandIcon } from '@/components/icons';
import { WindowControls } from '@/components/layout/WindowControls';
import { Button } from '@/components/ui/button';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  CHOREO_SPLASH_EXIT_FADE_MS,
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
 * - `'connecting'`：正在连接、唤起或同步更新本机服务；
 * - `'settling'`：握手已就绪，丝绸进度轨平滑满轨至 100% 并保留 160ms 视觉确认礼仪；
 * - `'exiting'`：光环、文案、进度轨与底部入口轻柔上隐，唯留品牌印记交接至工作台单段归中。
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
  /** 可选随包内置本机服务同步状态；当处于更新中或忙碌等待确认时，停留加载屏展示对应阶段与操作。 */
  readonly bundledSync?: BundledDaemonInfo | null;
  /** 在忙碌等待态点击「立即更新并重启」时触发。 */
  readonly onForceBundledSync?: () => void;
  /** 在忙碌等待态点击「暂不更新，先进入」时触发。 */
  readonly onSkipBusyBundledSync?: () => void;
  /** 是否正在提交强制更新动作。 */
  readonly forceSyncPending?: boolean;
  /** 可选品牌徽标节点引用，供启卷退场瞬间同步测量屏幕矩形完成一次性 FLIP 交接。 */
  readonly emblemRef?: React.RefObject<HTMLDivElement | null>;
  /** 可选追加至根容器的自定义类名。 */
  readonly className?: string;
}

const LAUNCH_STEP_IDS = ['service', 'studio', 'workbench'] as const;
const UPDATE_SYNC_STEP_IDS = ['update', 'reconnect', 'workbench'] as const;

/**
 * `[Renderer]` 全视口沉浸式「正在启动 Verdor」启卷冷启动加载屏。
 *
 * @remarks
 * - **全视口昼夜氛围底布**：与 `WorkbenchAmbientCanvas` 同源定位并叠加互质轻澜呼吸层
 *   （浅色日和竹影清竹亮绿、暗色墨竹夜露青金石冷蓝），切入工作台零跳变；
 * - **纯 GPU 呼吸光晕与同心强减速涟漪**：品牌印记经 {@link SPRING_VELVET_HERO} 微落定焦，
 *   光晕底座、双层同心强减速发散环与无畸变 `translateX` 丝绸流光轨全部由纯 GPU 合成层驱动，
 *   均衡节能 / 减弱 / 关闭 / 离屏自动零消耗停帧；
 * - **随包本机服务启动期更新门控**：当随包内置服务触发强制升级时，直接停留在启卷屏内以自然语言
 *   分段呈现「更新本机服务 → 重启并连接 → 进入工作台」进度，更新就绪后再满轨礼仪展开工作台；
 * - **一次性精准交接与礼仪收束**：就绪时先推满进度轨至 `100%` 并以瞬态柔焦切换文案，
 *   随后光环与文案在 150ms 内柔和上隐，唯留纯净印记在退场瞬间捕获视口矩形，交接至欢迎舞台
 *   纯垂直单段落位并在 T+560ms 随侧栏刚体同步右移，彻底杜绝永久 `layoutId` 引发的二次偏移闪跳。
 */
export const LaunchSplash: React.FC<LaunchSplashProps> = ({
  launchMode,
  isElectron,
  onSwitchOtherDevice,
  phase = 'connecting',
  bundledSync = null,
  onForceBundledSync,
  onSkipBusyBundledSync,
  forceSyncPending = false,
  emblemRef,
  className,
}) => {
  const { t } = useAppTranslation('nav');
  const hasRootAmbient = useHasRootAmbientCanvas();
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const renderFrameRateMode = useUiStore((s) => s.renderFrameRateMode);
  const ambientBackgroundMode = useUiStore((s) => s.ambientBackgroundMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotion = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const allowGpuAmbientLoop =
    effectiveMotion === 'full' && renderFrameRateMode === 'native' && isWindowVisible;
  const allowAmbientBackgroundWave = allowGpuAmbientLoop && ambientBackgroundMode === 'dynamic';
  const splashAmbientMotion = ambientBackgroundMode === 'dynamic' ? effectiveMotion : 'off';

  const isSettled = phase === 'settling' || phase === 'exiting';
  const isExiting = phase === 'exiting';
  const isUpdatingBundled = !isSettled && bundledSync?.syncStatus === 'syncing';
  const isBusyBlocked = !isSettled && bundledSync?.syncStatus === 'blocked_busy';

  // 记录本次启卷周期是否经历过随包服务更新，用于在就绪礼仪态给出精准的「已更新至 vX.Y.Z」收束文案
  const sawBundledUpdateRef = React.useRef(isUpdatingBundled);
  if (isUpdatingBundled) {
    sawBundledUpdateRef.current = true;
  }

  // 分阶段自然推进微进度（常规连接态作为感知指引；进入随包更新态时完全由真实同步阶段驱动）
  const [stageIndex, setStageIndex] = React.useState<0 | 1 | 2>(0);
  const wordmarkBlurRef = React.useRef<HTMLSpanElement | null>(null);

  React.useEffect(() => {
    if (phase !== 'connecting' || isUpdatingBundled || isBusyBlocked) return undefined;
    setStageIndex(0);
    const t1 = window.setTimeout(() => setStageIndex(1), 460);
    const t2 = window.setTimeout(() => setStageIndex(2), 1080);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [isBusyBlocked, isUpdatingBundled, phase]);

  const showUpdateSteps = isUpdatingBundled || isBusyBlocked || sawBundledUpdateRef.current;
  const activeStepIds = showUpdateSteps ? UPDATE_SYNC_STEP_IDS : LAUNCH_STEP_IDS;
  const activeSteps = activeStepIds.map((id) => ({
    id,
    label: t(`connection.splash.steps.${id}`),
  }));

  let effectiveStageIndex: 0 | 1 | 2;
  let progressScale: number;
  if (isSettled) {
    effectiveStageIndex = 2;
    progressScale = 1;
  } else if (isUpdatingBundled) {
    const syncStage = bundledSync?.syncStage;
    if (syncStage === 'checking') {
      effectiveStageIndex = 0;
      progressScale = 0.24;
    } else if (syncStage === 'restarting') {
      effectiveStageIndex = 1;
      progressScale = 0.72;
    } else if (syncStage === 'reconnecting') {
      effectiveStageIndex = 1;
      progressScale = 0.88;
    } else {
      effectiveStageIndex = 0;
      progressScale = 0.48;
    }
  } else if (isBusyBlocked) {
    effectiveStageIndex = 0;
    progressScale = 0.34;
  } else {
    effectiveStageIndex = stageIndex;
    progressScale =
      effectiveStageIndex === 0 ? 0.24 : effectiveStageIndex === 1 ? 0.64 : 0.9;
  }

  const heroTransition = resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_HERO, {
    isWindowVisible,
  });
  const cardTransition = resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_CARD, {
    delaySec: 0.16,
    isWindowVisible,
  });
  const wordmarkPreset = React.useMemo(
    () =>
      createTransientBlurPreset(resolvedMotionMode, {
        radiusPx: 2.4,
        yPx: 10,
        durationMs: 280,
        delayMs: 85,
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
        ? { duration: 0.08, ease: 'easeOut' as const }
        : { duration: CHOREO_SPLASH_EXIT_FADE_MS / 1000, ease: EASE_MICRO };

  const dragBarStyle: React.CSSProperties | undefined = isElectron
    ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
    : undefined;

  const targetVerLabel = bundledSync?.version ? `v${bundledSync.version}` : '';
  const installedVerLabel =
    bundledSync?.installedVersion && bundledSync.installedVersion !== bundledSync.version
      ? `v${bundledSync.installedVersion}`
      : '';
  const busyTaskCount = Math.max(
    1,
    (bundledSync?.activeTurnCount ?? 0) + (bundledSync?.runningTaskCount ?? 0),
  );

  let statusHeading: string;
  let statusSubtitle: string;
  if (isSettled) {
    statusHeading = t('connection.splash.settledHeading');
    statusSubtitle =
      sawBundledUpdateRef.current && targetVerLabel
        ? t('connection.splash.settledSubtitleUpdated', { version: targetVerLabel })
        : t('connection.splash.settledSubtitleDefault');
  } else if (isUpdatingBundled) {
    const syncStage = bundledSync?.syncStage;
    if (syncStage === 'checking') {
      statusHeading = t('connection.splash.checkingHeading');
      statusSubtitle = t('connection.splash.checkingSubtitle');
    } else if (syncStage === 'restarting') {
      statusHeading = t('connection.splash.restartingHeading');
      statusSubtitle = targetVerLabel
        ? t('connection.splash.restartingSubtitleVersion', { version: targetVerLabel })
        : t('connection.splash.restartingSubtitleDefault');
    } else if (syncStage === 'reconnecting') {
      statusHeading = t('connection.splash.reconnectingHeading');
      statusSubtitle = targetVerLabel
        ? t('connection.splash.reconnectingSubtitleVersion', { version: targetVerLabel })
        : t('connection.splash.reconnectingSubtitleDefault');
    } else {
      statusHeading = t('connection.splash.updatingHeading');
      statusSubtitle =
        installedVerLabel && targetVerLabel
          ? t('connection.splash.updatingSubtitleFromTo', {
              from: installedVerLabel,
              to: targetVerLabel,
            })
          : targetVerLabel
            ? t('connection.splash.updatingSubtitleTo', { version: targetVerLabel })
            : t('connection.splash.updatingSubtitleDefault');
    }
  } else if (isBusyBlocked) {
    statusHeading = t('connection.splash.busyHeading');
    statusSubtitle = targetVerLabel
      ? t('connection.splash.busySubtitleVersion', {
          count: busyTaskCount,
          version: targetVerLabel,
        })
      : t('connection.splash.busySubtitleDefault', { count: busyTaskCount });
  } else {
    statusHeading = t('connection.splash.startingHeading');
    statusSubtitle =
      launchMode === 'persistent'
        ? t('connection.splash.startingSubtitlePersistent')
        : t('connection.splash.startingSubtitleEphemeral');
  }

  // 仅在状态文案发生后续切换时触发柔焦换词，首帧由外层 SPRING_VELVET_CARD 统一入场避免重影
  const initialHeadingRef = React.useRef(statusHeading);
  const statusSwapTriggeredRef = React.useRef(false);
  if (statusHeading !== initialHeadingRef.current) {
    statusSwapTriggeredRef.current = true;
  }
  const shouldAnimateStatusSwap =
    effectiveMotion === 'full' && (isSettled || statusSwapTriggeredRef.current);

  const progressOffsetPct = `${(progressScale - 1) * 100}%`;
  const splashDataState = isBusyBlocked
    ? 'bundled-busy'
    : isUpdatingBundled
      ? `bundled-${bundledSync?.syncStage ?? 'extracting'}`
      : phase;

  return (
    <div
      data-slot="startup-autoconnect-card"
      data-splash-motion={effectiveMotion}
      data-splash-phase={phase}
      data-splash-state={splashDataState}
      className={cn(
        'relative flex h-full w-full flex-1 flex-col items-center justify-center overflow-hidden text-foreground select-none',
        hasRootAmbient ? 'bg-transparent' : 'bg-background',
        className,
      )}
    >
      {/* 0. 全视口无缝昼夜氛围画布：根壳层已常驻时透出唯一画布零重挂载，独立挂载时本地自包含兜底 */}
      {!hasRootAmbient && ambientBackgroundMode !== 'off' ? (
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

      {/* 顶部透明无边框拖拽区（与 macOS 红绿灯中心线自然对齐，并在 Windows/Linux 右上角承载窗口控制三键） */}
      <header
        data-slot="connect-title-bar"
        style={dragBarStyle}
        className="verdor-drag-region absolute inset-x-0 top-0 z-[1] flex h-[52px] items-center justify-end pr-3"
      >
        <WindowControls size="topbar" withDivider={false} />
      </header>

      {/* 1. 黄金视觉中心：柔光底座 + 同心双环强减速涟漪 + 幽篁印记 + 衬线字标 + 丝带进度轨 */}
      <div className="relative z-[1] flex -translate-y-6 flex-col items-center px-6 text-center">
        <div className="relative flex size-[68px] items-center justify-center">
          {/* 宣纸/玄墨透光晕底（退场时轻柔敛去，仅留印记本体飞渡） */}
          <m.span
            aria-hidden="true"
            initial={effectiveMotion === 'full' ? { opacity: 0, scale: 0.78 } : false}
            animate={isExiting ? { opacity: 0, scale: 1.12 } : { opacity: 1, scale: 1 }}
            transition={isExiting ? exitTransition : heroTransition}
            className={cn(
              'verdor-splash-emblem-aura pointer-events-none absolute -inset-9 rounded-full',
              allowGpuAmbientLoop && !isExiting && !isBusyBlocked && 'verdor-splash-emblem-aura-active',
            )}
          />

          {/* 双层同心强减速脉冲环（光学百分比圆角与 68px 徽标严格同心；退场平滑扩散敛去绝不硬删） */}
          <m.div
            aria-hidden="true"
            initial={false}
            animate={isExiting ? { opacity: 0, scale: 1.12 } : { opacity: 1, scale: 1 }}
            transition={exitTransition}
            className="pointer-events-none absolute inset-0"
          >
            {effectiveMotion === 'full' ? (
              <>
                <span
                  className={cn(
                    'verdor-splash-ring-inner pointer-events-none absolute -inset-2.5 rounded-[25%] border',
                    allowGpuAmbientLoop && !isExiting && !isBusyBlocked
                      ? 'verdor-splash-ring-inner-active'
                      : 'opacity-45',
                  )}
                />
                <span
                  className={cn(
                    'verdor-splash-ring-outer pointer-events-none absolute -inset-5 rounded-[26%] border',
                    allowGpuAmbientLoop && !isExiting && !isBusyBlocked
                      ? 'verdor-splash-ring-outer-active'
                      : 'opacity-25',
                  )}
                />
              </>
            ) : (
              <span className="verdor-splash-ring-inner pointer-events-none absolute -inset-2.5 rounded-[25%] border opacity-55" />
            )}
          </m.div>

          <m.div
            ref={emblemRef}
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
            initial={
              effectiveMotion === 'off'
                ? false
                : { opacity: 0, y: effectiveMotion === 'full' ? 6 : 0 }
            }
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
            {t('connection.splash.brandSubtitle')}
          </m.span>
        </m.div>

        {/* 丝绸流光进度轨与自然语言微状态点 */}
        <m.div
          role="status"
          aria-live="polite"
          initial={
            effectiveMotion === 'off'
              ? false
              : { opacity: 0, y: effectiveMotion === 'full' ? 12 : 0 }
          }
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
              'min-h-[22px] text-[14.5px] font-medium tracking-[0.01em] text-foreground',
              shouldAnimateStatusSwap && 'verdor-splash-status-swap',
            )}
          >
            {statusHeading}
          </h1>
          <p
            key={statusSubtitle}
            className={cn(
              'mt-1 min-h-[18px] max-w-[360px] text-[12px] text-muted-foreground',
              shouldAnimateStatusSwap && 'verdor-splash-status-swap',
            )}
          >
            {statusSubtitle}
          </p>

          {/* 丝绸水平细进度轨（纯合成层 translateX 驱动，零 width 重排、零圆角压扁、流光扫掠 1:1 无畸变） */}
          <div
            aria-hidden="true"
            className={cn(
              'relative mt-3.5 h-[2.5px] w-52 overflow-hidden rounded-full bg-border transition-shadow duration-200',
              isSettled && effectiveMotion === 'full' && 'verdor-splash-silk-track-complete',
            )}
          >
            <m.div
              className={cn(
                'verdor-splash-silk-fill relative h-full w-full overflow-hidden rounded-full',
                allowGpuAmbientLoop &&
                  !isExiting &&
                  !isBusyBlocked &&
                  'verdor-splash-silk-fill-sheen',
              )}
              initial={effectiveMotion === 'off' ? false : { x: '-86%' }}
              animate={{ x: progressOffsetPct }}
              transition={
                effectiveMotion === 'off'
                  ? { duration: 0 }
                  : effectiveMotion === 'reduced'
                    ? { duration: 0.12, ease: 'easeOut' }
                    : { duration: isSettled ? 0.22 : 0.48, ease: EASE_PANEL }
              }
            />
          </div>

          {/* 三步自然语言微状态点 */}
          <div className="mt-3 flex items-center gap-2.5 text-[11.5px] text-muted-foreground">
            {activeSteps.map((step, index) => {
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
                        isActive &&
                          (isBusyBlocked
                            ? 'bg-amber ring-2 ring-amber/25'
                            : 'bg-primary ring-2 ring-primary/20'),
                        !isDone && !isActive && 'bg-muted-foreground/40',
                      )}
                    />
                    <span>{step.label}</span>
                  </span>
                </React.Fragment>
              );
            })}
          </div>

          {/* 其他窗口占用本机常驻服务时的温和确认入口（避免粗暴中断正在进行的任务） */}
          {isBusyBlocked ? (
            <div
              data-slot="launch-splash-busy-actions"
              className="mt-5 flex flex-wrap items-center justify-center gap-2.5"
            >
              {onForceBundledSync ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={forceSyncPending}
                  data-slot="launch-splash-force-update-btn"
                  onClick={onForceBundledSync}
                >
                  {forceSyncPending ? (
                    <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                  ) : (
                    <RefreshCw className="size-3.5" strokeWidth={1.75} />
                  )}
                  <span>
                    {forceSyncPending
                      ? t('connection.splash.updatingBtn')
                      : t('connection.splash.forceUpdateBtn')}
                  </span>
                </Button>
              ) : null}
              {onSkipBusyBundledSync ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={forceSyncPending}
                  data-slot="launch-splash-skip-busy-btn"
                  onClick={onSkipBusyBundledSync}
                  className="text-muted-foreground hover:text-foreground"
                >
                  {t('connection.splash.skipBusyBtn')}
                </Button>
              ) : null}
            </div>
          ) : null}
        </m.div>
      </div>

      {/* 2. 底部静谧入口：随包服务正在写入/重启时收敛为温和等待提示，避免中途切换引发竞态 */}
      <m.div
        initial={
          effectiveMotion === 'off'
            ? false
            : { opacity: 0, y: effectiveMotion === 'full' ? 8 : 0 }
        }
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
                : { duration: 0.26, delay: 0.22, ease: EASE_OUT_EXPO }
        }
        className="absolute bottom-7 left-1/2 z-[1] -translate-x-1/2"
      >
        {isUpdatingBundled ? (
          <span
            data-slot="launch-splash-updating-hint"
            className="text-[12px] text-muted-foreground/85"
          >
            {t('connection.splash.autoUpdatingHint')}
          </span>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            onClick={onSwitchOtherDevice}
            className="text-muted-foreground hover:text-foreground"
          >
            <Laptop className="size-3.5" strokeWidth={1.75} />
            <span>{t('connection.splash.switchOtherDevice')}</span>
          </Button>
        )}
      </m.div>
    </div>
  );
};
LaunchSplash.displayName = 'LaunchSplash';
