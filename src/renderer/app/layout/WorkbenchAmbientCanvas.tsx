/**
 * `[Renderer]` 工作台全视口统一环境画布与对话四态弹性动态光影组件。
 *
 * @remarks
 * 对应设计规范见 `VerdorDocument/.stitch/DESIGN.md`（§16）与 `spec/0008` 条款三：
 * - **全视口无缝底布**：挂于 {@link WorkbenchShell} 根容器最底层（`z-0`、`pointer-events-none`），
 *   自然穿透顶部 `TitleBar`、居中阅读廊以及左右悬浮 `Sidebar` / `RightSide` 四周的 `10px` 外隙，
 *   消除历史上仅对话区局部着色的矩形割裂感；
 * - **昼夜双主题分治**：色彩全部经语义 CSS 变量 `--verdor-ambient-orb-primary` /
 *   `--verdor-ambient-orb-secondary` 注入（浅色日和竹影采用极轻清竹亮绿，暗色墨竹夜露严禁绿底、
 *   切换为副色系青金石冷蓝）；
 * - **永不重建节点 + 物理弹簧连续接力**：双层光斑 `<m.div>` 在整个工作台生命周期内**严禁切换 `key`**，
 *   所有状态迁移（`idle` ↔ `starting` ↔ `streaming` 航点漫游 ↔ `completed` 收尾落定）统一通过
 *   `motion/react` 单点标量目标与真实物理弹簧（`type: 'spring'`）连续插值，始终保留当前位置与速度动量，
 *   做到零硬切、零回跳、零动态模糊重绘，并完整遵循 `resolvedMotionMode`（`'full' | 'reduced' | 'off'`）。
 */

import * as React from 'react';
import type { TargetAndTransition, Transition } from 'motion/react';
import { TRANSITION_INSTANT } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore, type ResolvedMotionMode } from '@/stores/ui.store';

// ==============================
// 导出类型、常量与纯状态机归约器
// ==============================

/**
 * 工作台底层环境光晕所响应的对话生命周期四态枚举。
 */
export type AmbientLifecyclePhase = 'idle' | 'starting' | 'streaming' | 'completed';

/**
 * 推导 {@link AmbientLifecyclePhase} 所需的纯输入快照。
 */
export interface AmbientLifecycleInput {
  /** 当前激活会话 ID；欢迎空态或草稿态为 `null`。 */
  readonly activeSessionId: string | null;
  /** 是否正处于冷启动建会阶段（`activeBootstrapHeader.status === 'bootstrapping'`）。 */
  readonly isBootstrapping: boolean;
  /** 是否刚发出指令等待流式响应。 */
  readonly isSending: boolean;
  /** 当前会话是否存在正在流式输出的活跃回合。 */
  readonly isTurnRunning: boolean;
  /** 上一次计算时的会话 ID，用于识别跨会话切换并屏蔽误触发收尾脉冲。 */
  readonly prevSessionId: string | null;
  /** 上一次计算出的环境光晕生命周期态。 */
  readonly prevPhase: AmbientLifecyclePhase;
}

/**
 * 单层环境光斑的 `motion/react` 动画目标与过渡参数对。
 */
export interface AmbientOrbMotionSpec {
  /** 传递给 `m.div` `animate` 属性的纯合成层标量变换与透明度目标（不含数组关键帧，确保连续弹性插值）。 */
  readonly animate: TargetAndTransition;
  /** 传递给 `m.div` `transition` 属性的物理弹簧或降级缓动配置。 */
  readonly transition: Transition;
}

/** 启动对话最小弹性起势节拍（毫秒），防止本地极快首帧瞬间吞掉 `starting` 俯冲动作。 */
export const AMBIENT_STARTING_MIN_MS = 650;

/** 对话进行中液态弹簧航点切换间隔（毫秒）。 */
export const AMBIENT_STREAM_STEP_MS = 3400;

/** 对话结束弹性聚拢收尾态（`completed`）保持时长（毫秒），结束后优雅回落 `idle`。 */
export const AMBIENT_COMPLETED_SETTLE_MS = 1400;

/** 对话进行中主/副光斑的 4 组大跨度对角航点（仅驱 GPU `x` / `y` / `scale` / `opacity`）。 */
const STREAMING_WAYPOINTS_PRIMARY = [
  { x: '-22%', y: '-4%', scale: 1.1, opacity: 0.96 },
  { x: '20%', y: '10%', scale: 1.16, opacity: 1 },
  { x: '10%', y: '-18%', scale: 1.04, opacity: 0.9 },
  { x: '-18%', y: '18%', scale: 1.12, opacity: 0.98 },
] as const;

const STREAMING_WAYPOINTS_SECONDARY = [
  { x: '20%', y: '16%', scale: 1.04, opacity: 0.78 },
  { x: '-24%', y: '-14%', scale: 1.12, opacity: 0.9 },
  { x: '-14%', y: '24%', scale: 0.98, opacity: 0.72 },
  { x: '22%', y: '-10%', scale: 1.08, opacity: 0.86 },
] as const;

// 分阶段物理弹簧参数（均具备温润的阻尼与自然微弹性，绝不生硬硬切）
const SPRING_IDLE: Transition = { type: 'spring', stiffness: 46, damping: 14, mass: 1.25 };
const SPRING_STARTING: Transition = { type: 'spring', stiffness: 72, damping: 12, mass: 1.05 };
const SPRING_STREAMING: Transition = { type: 'spring', stiffness: 20, damping: 10, mass: 1.8 };
const SPRING_COMPLETED: Transition = { type: 'spring', stiffness: 56, damping: 12, mass: 1.15 };

/**
 * 根据会话实时信号与前序状态，纯函数推导当前对话生命周期光影阶段。
 *
 * @remarks
 * - 优先级：`streaming`（活跃流式输出） > `starting`（冷启动或刚提交提示） > `completed`（同会话刚结束） > `idle`；
 * - 跨会话切换（`activeSessionId !== prevSessionId`）时立即以目标会话真实运行态起步，
 *   严禁对新切入的历史会话误播一次 `completed` 收尾动画。
 *
 * @param input - 当前会话信号与前序阶段快照
 * @returns 下一步应呈现的环境光晕生命周期阶段
 */
export function resolveAmbientLifecyclePhase(
  input: AmbientLifecycleInput,
): AmbientLifecyclePhase {
  if (input.isTurnRunning) {
    return 'streaming';
  }
  if (input.isBootstrapping || input.isSending) {
    return 'starting';
  }
  const sameSession = input.prevSessionId === input.activeSessionId;
  if (sameSession && (input.prevPhase === 'streaming' || input.prevPhase === 'starting')) {
    return 'completed';
  }
  if (sameSession && input.prevPhase === 'completed') {
    return 'completed';
  }
  return 'idle';
}

/**
 * 为指定光斑层级（主光斑 / 副呼应光斑）构造连续弹性弹簧 `motion/react` 目标。
 *
 * @param phase - 当前对话生命周期阶段
 * @param motionMode - 全局解析后的动效档位（`'full' | 'reduced' | 'off'`）
 * @param role - 光斑层级：`'primary'`（主光斑）或 `'secondary'`（副呼应光斑）
 * @param driftStep - `streaming` 阶段的航点序号（`0–3`），用于在持续输出期间平滑推进液态位移
 * @param hasActiveSession - 是否处于具体会话页（用于区分欢迎空态与已有会话静息锚点）
 * @returns 纯 GPU 合成层标量动画目标与弹簧过渡配置
 */
export function createAmbientOrbMotion(
  phase: AmbientLifecyclePhase,
  motionMode: ResolvedMotionMode,
  role: 'primary' | 'secondary',
  driftStep = 0,
  hasActiveSession = false,
): AmbientOrbMotionSpec {
  const isPrimary = role === 'primary';

  if (motionMode === 'off') {
    return {
      animate: isPrimary
        ? { x: '0%', y: '-10%', scale: 0.96, opacity: 0.82 }
        : { x: '22%', y: '24%', scale: 0.86, opacity: 0.44 },
      transition: TRANSITION_INSTANT,
    };
  }

  if (motionMode === 'reduced') {
    const isActive = phase === 'starting' || phase === 'streaming';
    return {
      animate: isPrimary
        ? { x: '0%', y: '-8%', scale: 1, opacity: isActive ? 0.96 : 0.82 }
        : { x: '18%', y: '20%', scale: 0.9, opacity: isActive ? 0.68 : 0.44 },
      transition: { duration: 0.22, ease: 'easeOut' },
    };
  }

  switch (phase) {
    case 'starting':
      return isPrimary
        ? {
            animate: { x: '-10%', y: '28%', scale: 1.16, opacity: 1 },
            transition: SPRING_STARTING,
          }
        : {
            animate: { x: '18%', y: '-22%', scale: 1.08, opacity: 0.88 },
            transition: SPRING_STARTING,
          };

    case 'streaming': {
      const waypoints = isPrimary ? STREAMING_WAYPOINTS_PRIMARY : STREAMING_WAYPOINTS_SECONDARY;
      const idx = ((driftStep % waypoints.length) + waypoints.length) % waypoints.length;
      const target = waypoints[idx];
      return {
        animate: { x: target.x, y: target.y, scale: target.scale, opacity: target.opacity },
        transition: SPRING_STREAMING,
      };
    }

    case 'completed':
      return isPrimary
        ? {
            animate: { x: '0%', y: '-16%', scale: 1.14, opacity: 1 },
            transition: SPRING_COMPLETED,
          }
        : {
            animate: { x: '-4%', y: '14%', scale: 0.96, opacity: 0.74 },
            transition: SPRING_COMPLETED,
          };

    case 'idle':
    default:
      return isPrimary
        ? {
            animate: hasActiveSession
              ? { x: '-8%', y: '-14%', scale: 0.98, opacity: 0.84 }
              : { x: '0%', y: '-8%', scale: 0.96, opacity: 0.82 },
            transition: SPRING_IDLE,
          }
        : {
            animate: hasActiveSession
              ? { x: '18%', y: '18%', scale: 0.88, opacity: 0.48 }
              : { x: '22%', y: '24%', scale: 0.86, opacity: 0.44 },
            transition: SPRING_IDLE,
          };
  }
}

// ==============================
// 导出 Props 契约与全局环境画布组件
// ==============================

/**
 * {@link WorkbenchAmbientCanvas} 的组件属性接口。
 */
export interface WorkbenchAmbientCanvasProps {
  /** 可选覆盖外部类名。 */
  className?: string;
}

/**
 * `[Renderer]` 幽篁工作台全视口统一环境画布层（`z-0` 底层，位于双侧悬浮面板与主内容走廊之后）。
 */
export const WorkbenchAmbientCanvas: React.FC<WorkbenchAmbientCanvasProps> = ({ className }) => {
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const isBootstrapping = useSessionStore(
    (s) => s.activeBootstrapHeader?.status === 'bootstrapping',
  );
  const isSending = useSessionStore((s) => s.sendingCommand);
  const activeTurnStatus = useSessionStore((s) => s.activeTurn?.status ?? null);
  const turnStatus = useSessionStore((s) => s.view.turnStatus);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const renderFrameRateMode = useUiStore((s) => s.renderFrameRateMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  // 窗口明确不可见（最小化/隐藏）时强制收敛为 off，彻底停止全视口环境层过渡与定时器（BUG 0087）。
  const effectiveMotionMode: ResolvedMotionMode = isWindowVisible ? resolvedMotionMode : 'off';
  const allowStreamingDrift =
    effectiveMotionMode === 'full' && renderFrameRateMode === 'native' && isWindowVisible;

  const isTurnRunning =
    Boolean(activeSessionId) &&
    (activeTurnStatus === 'running' || turnStatus === 'TURN_STATUS_RUNNING');

  const [phase, setPhase] = React.useState<AmbientLifecyclePhase>(() =>
    resolveAmbientLifecyclePhase({
      activeSessionId,
      isBootstrapping,
      isSending,
      isTurnRunning,
      prevSessionId: activeSessionId,
      prevPhase: 'idle',
    }),
  );

  const prevRef = React.useRef<{
    sessionId: string | null;
    phase: AmbientLifecyclePhase;
  }>({
    sessionId: activeSessionId,
    phase,
  });

  // 记录最近一次进入 `starting` 的时间戳，用于保证极快首帧下仍能完整走出 650ms 弹性起势
  const startingEnteredAtRef = React.useRef<number>(0);

  React.useEffect(() => {
    const rawNextPhase = resolveAmbientLifecyclePhase({
      activeSessionId,
      isBootstrapping,
      isSending,
      isTurnRunning,
      prevSessionId: prevRef.current.sessionId,
      prevPhase: prevRef.current.phase,
    });

    const isSameSession = prevRef.current.sessionId === activeSessionId;
    const isFreshLaunch =
      effectiveMotionMode === 'full' &&
      rawNextPhase === 'streaming' &&
      isSameSession &&
      prevRef.current.phase === 'idle';

    // 若从 idle 一步直跳 streaming（首帧极快到达），先补一段 650ms starting 起势再平滑落位 streaming
    if (isFreshLaunch) {
      startingEnteredAtRef.current = Date.now();
      prevRef.current = { sessionId: activeSessionId, phase: 'starting' };
      setPhase('starting');
      const launchTimer = window.setTimeout(() => {
        prevRef.current = { sessionId: activeSessionId, phase: 'streaming' };
        setPhase('streaming');
      }, AMBIENT_STARTING_MIN_MS);
      return () => {
        window.clearTimeout(launchTimer);
      };
    }

    // 若当前已在 starting 且未满最小起势节拍，平滑延后切入 streaming，保留完整起势
    if (
      effectiveMotionMode === 'full' &&
      rawNextPhase === 'streaming' &&
      isSameSession &&
      prevRef.current.phase === 'starting'
    ) {
      const elapsed = Date.now() - startingEnteredAtRef.current;
      const remainMs = Math.max(0, AMBIENT_STARTING_MIN_MS - elapsed);
      if (remainMs > 40) {
        const holdTimer = window.setTimeout(() => {
          prevRef.current = { sessionId: activeSessionId, phase: 'streaming' };
          setPhase('streaming');
        }, remainMs);
        return () => {
          window.clearTimeout(holdTimer);
        };
      }
    }

    if (rawNextPhase === 'starting' && prevRef.current.phase !== 'starting') {
      startingEnteredAtRef.current = Date.now();
    }

    prevRef.current = { sessionId: activeSessionId, phase: rawNextPhase };
    setPhase(rawNextPhase);

    if (rawNextPhase !== 'completed') {
      return undefined;
    }

    const settleMs = effectiveMotionMode === 'off' ? 0 : AMBIENT_COMPLETED_SETTLE_MS;
    if (settleMs === 0) {
      prevRef.current = { sessionId: activeSessionId, phase: 'idle' };
      setPhase('idle');
      return undefined;
    }

    const timer = window.setTimeout(() => {
      prevRef.current = { sessionId: activeSessionId, phase: 'idle' };
      setPhase('idle');
    }, settleMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [activeSessionId, isBootstrapping, isSending, isTurnRunning, effectiveMotionMode]);

  const hasActiveSession = Boolean(activeSessionId);
  const [driftStep, setDriftStep] = React.useState(0);

  // 原生高刷 + 标准动效档位在活跃流式输出期间恢复液态航点动态呼应（每 3.4s 步进，纯 GPU transform/opacity）；
  // 均衡节能 / 精简 / 关闭 / 后台不可见或离开 streaming 阶段时立即归零并释放定时器（BUG 0105）。
  React.useEffect(() => {
    if (!allowStreamingDrift || phase !== 'streaming') {
      setDriftStep(0);
      return undefined;
    }
    const timer = window.setInterval(() => {
      setDriftStep((step) => (step + 1) % STREAMING_WAYPOINTS_PRIMARY.length);
    }, AMBIENT_STREAM_STEP_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [allowStreamingDrift, phase]);

  const activeDriftStep = allowStreamingDrift && phase === 'streaming' ? driftStep : 0;

  const primaryMotion = React.useMemo(
    () =>
      createAmbientOrbMotion(phase, effectiveMotionMode, 'primary', activeDriftStep, hasActiveSession),
    [phase, effectiveMotionMode, activeDriftStep, hasActiveSession],
  );
  const secondaryMotion = React.useMemo(
    () =>
      createAmbientOrbMotion(
        phase,
        effectiveMotionMode,
        'secondary',
        activeDriftStep,
        hasActiveSession,
      ),
    [phase, effectiveMotionMode, activeDriftStep, hasActiveSession],
  );

  const primaryStyle = React.useMemo(
    () => ambientTargetToStyle(primaryMotion.animate),
    [primaryMotion.animate],
  );
  const secondaryStyle = React.useMemo(
    () => ambientTargetToStyle(secondaryMotion.animate),
    [secondaryMotion.animate],
  );

  return (
    <div
      aria-hidden="true"
      data-slot="workbench-ambient-canvas"
      data-ambient-phase={phase}
      data-ambient-motion={effectiveMotionMode}
      className={cn(
        'pointer-events-none fixed inset-0 z-0 overflow-hidden select-none',
        className,
      )}
    >
      {/* 主光斑：纯 CSS compositor 过渡，仅在阶段切换时执行一次有限平滑位移，idle/稳态零帧零显存常驻 */}
      <div
        data-slot="workbench-ambient-orb-primary"
        className="verdor-ambient-orb-primary pointer-events-none absolute -top-[22%] left-[6%] h-[78%] w-[88%]"
        style={primaryStyle}
      />

      {/* 副呼应光斑：与主光斑形成对角呼应，贯穿双侧悬浮面板四周 10px 边距 */}
      <div
        data-slot="workbench-ambient-orb-secondary"
        className="verdor-ambient-orb-secondary pointer-events-none absolute -right-[4%] -bottom-[24%] h-[68%] w-[72%]"
        style={secondaryStyle}
      />
    </div>
  );
};

function ambientTargetToStyle(target: TargetAndTransition): React.CSSProperties {
  const x = typeof target.x === 'string' || typeof target.x === 'number' ? target.x : '0%';
  const y = typeof target.y === 'string' || typeof target.y === 'number' ? target.y : '0%';
  const scale = typeof target.scale === 'number' ? target.scale : 1;
  const opacity = typeof target.opacity === 'number' ? target.opacity : 1;
  const xStr = typeof x === 'number' ? `${x}px` : x;
  const yStr = typeof y === 'number' ? `${y}px` : y;
  return {
    transform: `translate3d(${xStr}, ${yStr}, 0) scale(${scale})`,
    opacity,
  };
}
