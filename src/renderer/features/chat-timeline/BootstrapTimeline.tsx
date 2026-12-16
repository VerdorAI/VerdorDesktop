/**
 * `[Renderer]` 会话新建冷启动激活时间轴（`design/0022`）。
 *
 * @remarks
 * 严格复用 {@link ActivityTimeline} / {@link TimelineStep} 的无卡片垂直引线视觉原语与
 * {@link useTimelineEnterMotion} 瞬态模糊入场动效：
 * - 运行态呈现极简引导标题行与实时阶段进度；
 * - 就绪切入 `SessionChatPage` 后支持自动收拢为 1 行可点击展开的摘要刻度，且通过共享
 *   `animatedStepIds` 保证路由接管后不重播入场动画；
 * - 严格遵从 `spec/0007` SOP-1 文案脱敏，不暴露 `p/<hash>`、`ConfigOptions`、`AUTH_REQUIRED`、`Worktree` 等工程黑话。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import { m } from 'motion/react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Folder,
  GitBranch,
  Loader2,
  PlugZap,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { TimelineRailLayout } from '@/components/ui/timeline-rail';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import { formatDurationMs } from '@/lib/format';
import { resolveEffectiveMotionMode } from '@/lib/motion';
import { cn } from '@/lib/utils';
import type { BootstrapStepItem } from '@/stores/session/types';
import { useUiStore } from '@/stores/ui.store';
import { MAX_ANIMATED_STEPS_PER_BATCH, TIMELINE_STAGGER_STEP_MS } from './ActivityTimeline';
import { useTimelineEnterMotion } from './TimelineStep';

// ==============================
// 导出常量、属性契约与脱敏文案映射
// ==============================

/**
 * {@link BootstrapTimeline} 组件输入属性。
 */
export interface BootstrapTimelineProps {
  /** 按激活顺序排列的冷启动步骤数组。 */
  readonly steps: readonly BootstrapStepItem[];
  /** 当前选择的具名 Provider 展示名（如 `Antigravity`、`Bamboo`）。 */
  readonly providerName: string;
  /** 当前是否仍处于冷启动激活中。 */
  readonly isBootstrapping?: boolean;
  /** 是否使用一元 `CreateSession` 降级路径（仅展示单一诚实等待节点）。 */
  readonly isFallback?: boolean;
  /** 是否在 `SessionChatPage` 中以可折叠摘要行方式呈现。 */
  readonly collapsible?: boolean;
  /** 可折叠模式下默认是否收起（默认 `true`）。 */
  readonly defaultCollapsed?: boolean;
  /**
   * 为 `true` 且处于可折叠模式时，挂载瞬间先保持展开，并在下一帧通过 {@link VelvetCollapse}
   * 丝绒收起为单行摘要，供冷启动就绪进入会话时与右侧看板展开同步编排。
   */
  readonly autoCollapseOnMount?: boolean;
  /** 触发首次自动丝绒收起时的回调（用于消费一次性标记，防止切会话后重播）。 */
  readonly onAutoCollapseStarted?: () => void;
  /** 冷启动总耗时（毫秒）；缺省时自动汇总各步耗时。 */
  readonly totalDurationMs?: number;
  /** 跨路由共享的已播放入场动效节点 ID 集合，防止路由接管时闪烁重播。 */
  readonly animatedStepIds?: Set<string>;
  /** 是否历史已水合状态（为 `true` 时禁用入场模糊动效）。 */
  readonly isHydrated?: boolean;
  /** 激活失败时点击「重试激活」回调。 */
  readonly onRetry?: () => void;
  /** 激活失败时点击「退回调整配置」回调。 */
  readonly onBackToEdit?: () => void;
  /** 附加样式类名。 */
  readonly className?: string;
}

const SANITIZE_HASH_PATH_RE = /(?:~?\/[\w.-]+)*\/?p\/[0-9a-f]{8,}\/?/gi;
const SANITIZE_CLI_PATH_HINT_RE = /（[^）]*(?:\/tmp\/|\/\.gemini|\/\.claude|\/\.codex)[^）]*）/g;
const SANITIZE_CLI_CMD_HINT_RE =
  /(?:请先)?(?:运行|执行)\s*`[^`]+`\s*(?:完成授权)?[，,]?\s*(?:或在设置中切换为\s*passthrough\s*模式)?/gi;
const SANITIZE_HARNESS_PREFIX_RE =
  /^open harness [^:]+:\s*(?:precondition failed:\s*)?(?:[a-z0-9_-]+\s+auth required:\s*)?/i;

/**
 * 脱敏阶段客体与错误文本，杜绝 `p/<hash>`、内部协议名与环境变量路径裸露至界面。
 */
export function sanitizeBootstrapCopyText(raw: string | undefined): string {
  const text = (raw ?? '').trim();
  if (!text) return '';
  return text
    .replace(SANITIZE_HARNESS_PREFIX_RE, '')
    .replace(SANITIZE_HASH_PATH_RE, '会话工作区')
    .replace(SANITIZE_CLI_PATH_HINT_RE, '')
    .replace(SANITIZE_CLI_CMD_HINT_RE, '')
    .replace(/\bAUTH_REQUIRED\b/gi, '登录状态已过期')
    .replace(/\bConfigOptions\b/g, '会话选项')
    .replace(/\bWorktree\b/gi, '独立工作目录')
    .replace(/\bstdio\b/gi, '本地通道')
    .replace(/\s+/g, ' ')
    .replace(/^[：:，,。\s]+|[：:，,\s]+$/g, '')
    .trim();
}

interface PhaseCopyResolution {
  readonly label: string;
  readonly detail: string;
}

/**
 * 将内部阶段键映射为符合 `spec/0007` 的自然中文动词短语。
 */
export function resolveBootstrapStepCopy(
  step: BootstrapStepItem,
  providerName: string,
): PhaseCopyResolution {
  const safeTarget = sanitizeBootstrapCopyText(step.target);
  const safeDetail = sanitizeBootstrapCopyText(step.detail);
  const resolvedProvider = safeTarget || providerName || '智能体';

  switch (step.phase) {
    case 'project_projection':
      return {
        label:
          step.status === 'failed'
            ? '准备会话工作区失败'
            : step.status === 'completed'
              ? '已准备会话工作区'
              : '正在准备会话工作区',
        detail: safeDetail || safeTarget || '未关联项目',
      };
    case 'worktree_create':
      return {
        label:
          step.status === 'failed'
            ? '创建独立工作目录失败'
            : step.status === 'completed'
              ? '已创建独立工作目录'
              : '正在创建独立工作目录',
        detail: safeDetail || safeTarget,
      };
    case 'project_fetch':
      return {
        label:
          step.status === 'failed'
            ? '同步项目更新失败'
            : step.status === 'completed'
              ? '已同步项目更新'
              : '正在同步项目更新',
        detail: safeDetail || safeTarget,
      };
    case 'skill_mcp_prepare':
      return {
        label:
          step.status === 'failed'
            ? '加载技能与工具失败'
            : step.status === 'completed'
              ? '已加载技能与工具'
              : '正在加载技能与工具',
        detail: safeDetail || safeTarget,
      };
    case 'harness_launch':
      return {
        label:
          step.status === 'failed'
            ? `启动 ${resolvedProvider} 失败`
            : step.status === 'completed'
              ? `已启动 ${resolvedProvider}`
              : `正在启动 ${resolvedProvider}`,
        detail: safeDetail,
      };
    case 'acp_handshake':
      return {
        label:
          step.status === 'auth_required'
            ? `需要完成 ${resolvedProvider} 授权`
            : step.status === 'failed'
              ? `连接 ${resolvedProvider} 失败`
              : step.status === 'completed'
                ? `${resolvedProvider} 已就绪`
                : `正在连接 ${resolvedProvider}`,
        detail: safeDetail,
      };
    case 'ready':
      return {
        label: step.status === 'failed' ? '会话初始化失败' : '会话环境已就绪',
        detail: safeDetail,
      };
    case 'fallback_create':
    default:
      return {
        label:
          step.status === 'failed'
            ? '创建会话失败'
            : step.status === 'completed'
              ? '会话环境已就绪'
              : '正在创建会话与准备环境…',
        detail: safeDetail || safeTarget,
      };
  }
}

function renderPhaseIcon(step: BootstrapStepItem): React.ReactNode {
  if (step.status === 'auth_required') {
    return <AlertCircle className="size-3.5 text-amber" strokeWidth={1.75} />;
  }
  if (step.status === 'failed') {
    return <AlertCircle className="size-3.5 text-destructive" strokeWidth={1.75} />;
  }
  if (step.status === 'running') {
    return <Loader2 className="size-3.5 text-primary spin-slow" strokeWidth={1.75} />;
  }
  if (step.phase === 'ready') {
    return <CheckCircle2 className="size-3.5 text-primary" strokeWidth={1.75} />;
  }

  switch (step.phase) {
    case 'project_projection':
      return <Folder className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
    case 'worktree_create':
      return <GitBranch className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
    case 'project_fetch':
      return <RefreshCw className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
    case 'skill_mcp_prepare':
      return <Sparkles className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
    case 'harness_launch':
      return <Terminal className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
    case 'acp_handshake':
      return <PlugZap className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
    default:
      return <Check className="size-3.5 text-primary" strokeWidth={1.85} />;
  }
}

interface BootstrapStepRowProps {
  readonly step: BootstrapStepItem;
  readonly providerName: string;
  readonly showConnector: boolean;
  readonly enterDelayMs: number | null;
}

const BootstrapStepRow: React.FC<BootstrapStepRowProps> = ({
  step,
  providerName,
  showConnector,
  enterDelayMs,
}) => {
  const enterMotion = useTimelineEnterMotion(enterDelayMs);
  const copy = resolveBootstrapStepCopy(step, providerName);
  const safeErr = step.errorMessage && sanitizeBootstrapCopyText(presentError(step.errorMessage).message);

  return (
    <m.div
      ref={enterMotion.ref}
      role="listitem"
      data-slot="bootstrap-step"
      data-bootstrap-phase={step.phase}
      data-bootstrap-status={step.status}
      data-motion-settling={enterMotion.entering ? 'true' : undefined}
      initial={enterMotion.initial}
      animate={enterMotion.animate}
      transition={enterMotion.transition}
      onAnimationComplete={enterMotion.onAnimationComplete}
      className="relative flex gap-3 text-[13px]"
    >
      <TimelineRailLayout
        icon={renderPhaseIcon(step)}
        showConnector={showConnector}
        connectorSpacing="compact"
      >
        <div className="flex min-h-6 items-center justify-between gap-2">
          <div className="flex min-w-0 items-baseline gap-2">
            <span
              className={cn(
                'truncate font-medium',
                step.status === 'auth_required'
                  ? 'text-amber'
                  : step.status === 'failed'
                    ? 'text-destructive'
                    : step.status === 'running'
                      ? 'text-foreground'
                      : 'text-foreground/88',
              )}
            >
              {copy.label}
            </span>
            {copy.detail ? (
              <span className="truncate text-[12px] text-muted-foreground">{copy.detail}</span>
            ) : null}
          </div>

          {step.durationMs > 0 ? (
            <span className="shrink-0 font-mono text-[11.5px] text-muted-foreground tabular">
              {formatDurationMs(step.durationMs)}
            </span>
          ) : null}
        </div>

        {safeErr && step.status === 'failed' ? (
          <p className="mt-1 text-[12px] leading-relaxed text-destructive/90 select-text">
            {safeErr}
          </p>
        ) : null}
      </TimelineRailLayout>
    </m.div>
  );
};

// ==============================
// 导出冷启动激活时间轴主组件
// ==============================

/**
 * `[Renderer]` 会话新建冷启动激活时间轴组件（兼容活跃引导态与接管后的折叠摘要态）。
 */
export const BootstrapTimeline: React.FC<BootstrapTimelineProps> = ({
  steps,
  providerName,
  isBootstrapping = false,
  isFallback = false,
  collapsible = false,
  defaultCollapsed = true,
  autoCollapseOnMount = false,
  onAutoCollapseStarted,
  totalDurationMs,
  animatedStepIds,
  isHydrated = false,
  onRetry,
  onBackToEdit,
  className,
}) => {
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const shouldPlayAutoCollapse =
    collapsible && autoCollapseOnMount && effectiveMotionMode !== 'off';
  const [collapsed, setCollapsed] = React.useState(() => {
    if (!collapsible) return false;
    if (shouldPlayAutoCollapse) return false;
    return defaultCollapsed;
  });
  const autoCollapseTriggeredRef = React.useRef(false);
  const localAnimatedRef = React.useRef<Set<string>>(new Set());
  const seenSet = animatedStepIds ?? localAnimatedRef.current;
  const delayMapRef = React.useRef<Map<string, number | null>>(new Map());

  React.useEffect(() => {
    if (!shouldPlayAutoCollapse || autoCollapseTriggeredRef.current) return undefined;
    autoCollapseTriggeredRef.current = true;
    onAutoCollapseStarted?.();
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      setCollapsed(true);
      return undefined;
    }
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setCollapsed(true);
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [onAutoCollapseStarted, shouldPlayAutoCollapse]);

  const stepDelays = React.useMemo(() => {
    const delays = new Map<string, number | null>();
    if (isHydrated) {
      for (const step of steps) {
        delays.set(step.id, null);
      }
      return delays;
    }

    let batchIndex = 0;
    for (const step of steps) {
      if (seenSet.has(step.id)) {
        delays.set(step.id, null);
        continue;
      }
      if (delayMapRef.current.has(step.id)) {
        delays.set(step.id, delayMapRef.current.get(step.id) ?? null);
        continue;
      }
      if (batchIndex < MAX_ANIMATED_STEPS_PER_BATCH) {
        const delay = batchIndex * TIMELINE_STAGGER_STEP_MS;
        delays.set(step.id, delay);
        delayMapRef.current.set(step.id, delay);
        batchIndex += 1;
      } else {
        delays.set(step.id, null);
        delayMapRef.current.set(step.id, null);
      }
    }
    return delays;
  }, [steps, isHydrated, seenSet]);

  React.useEffect(() => {
    for (const step of steps) {
      seenSet.add(step.id);
    }
    delayMapRef.current.clear();
  }, [steps, seenSet]);

  if (steps.length === 0) {
    return null;
  }

  const hasFailure = steps.some((step) => step.status === 'failed');
  const hasAuthRequired = steps.some((step) => step.status === 'auth_required');
  const computedTotalMs =
    totalDurationMs ??
    steps.reduce((acc, item) => (item.phase === 'ready' ? acc : acc + (item.durationMs || 0)), 0);
  const completedCount = steps.filter(
    (step) => step.status === 'completed' && step.phase !== 'ready',
  ).length;

  return (
    <div
      data-slot="bootstrap-timeline"
      data-fallback={isFallback ? 'true' : undefined}
      className={cn('w-full', className)}
    >
      {collapsible ? (
        <div className="space-y-2">
          <button
            type="button"
            data-slot="bootstrap-summary-toggle"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[12px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground"
          >
            <CheckCircle2 className="size-3.5 text-primary" strokeWidth={1.75} />
            <span>
              会话初始化完成
              {completedCount > 0 ? `（${completedCount} 步` : '（'}
              {computedTotalMs > 0
                ? `${completedCount > 0 ? ' · ' : ''}${formatDurationMs(computedTotalMs)}）`
                : '）'}
            </span>
            <ChevronDown
              className={cn(
                'size-3.5 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
                collapsed ? '-rotate-90' : 'rotate-0',
              )}
              strokeWidth={1.75}
            />
          </button>

          <VelvetCollapse
            open={!collapsed}
            dataSlot="bootstrap-steps-collapse"
            innerClassName="pl-1 pt-0.5"
          >
            <div role="list" aria-label="会话初始化阶段">
              {steps.map((step, index) => (
                <BootstrapStepRow
                  key={step.id}
                  step={step}
                  providerName={providerName}
                  showConnector={index < steps.length - 1}
                  enterDelayMs={stepDelays.get(step.id) ?? null}
                />
              ))}
            </div>
          </VelvetCollapse>
        </div>
      ) : (
        <div className="space-y-2.5 select-none">
          <div className="flex items-center justify-between gap-2 text-[12.5px] text-muted-foreground">
            <span className="flex min-w-0 items-center gap-2">
              {hasAuthRequired ? (
                <StatusMicroBadge tone="amber">需授权</StatusMicroBadge>
              ) : hasFailure ? (
                <StatusMicroBadge tone="destructive">未完成</StatusMicroBadge>
              ) : isBootstrapping ? (
                <StatusMicroBadge tone="primary" pulseDot>
                  激活中
                </StatusMicroBadge>
              ) : (
                <StatusMicroBadge tone="primary">已就绪</StatusMicroBadge>
              )}
              <span className="truncate">
                {hasAuthRequired
                  ? `${providerName || '会话'} 等待完成授权`
                  : hasFailure
                    ? `${providerName || '会话'} 环境激活未完成`
                    : isBootstrapping
                      ? `正在激活 ${providerName || '会话'} 会话环境…`
                      : `${providerName || '会话'} 会话环境已就绪`}
              </span>
            </span>
            {computedTotalMs > 0 ? (
              <span className="shrink-0 font-mono text-[11.5px] tabular">
                {formatDurationMs(computedTotalMs)}
              </span>
            ) : null}
          </div>

          <div role="list" aria-label="会话激活时间轴">
            {steps.map((step, index) => (
              <BootstrapStepRow
                key={step.id}
                step={step}
                providerName={providerName}
                showConnector={index < steps.length - 1}
                enterDelayMs={stepDelays.get(step.id) ?? null}
              />
            ))}
          </div>

          {hasFailure && (onRetry || onBackToEdit) ? (
            <div
              data-slot="bootstrap-failure-actions"
              className="flex flex-wrap items-center gap-2 pt-1 pl-7"
            >
              {onRetry ? (
                <button
                  type="button"
                  data-slot="bootstrap-retry-btn"
                  onClick={onRetry}
                  className="inline-flex h-7 items-center gap-1.5 rounded-md bg-primary px-3 text-[12px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
                >
                  <RotateCcw className="size-3" strokeWidth={1.85} />
                  <span>重试激活</span>
                </button>
              ) : null}
              {onBackToEdit ? (
                <button
                  type="button"
                  data-slot="bootstrap-back-edit-btn"
                  onClick={onBackToEdit}
                  className="inline-flex h-7 items-center rounded-md border border-border bg-card px-3 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
                >
                  <span>退回调整配置</span>
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
};
BootstrapTimeline.displayName = 'BootstrapTimeline';
