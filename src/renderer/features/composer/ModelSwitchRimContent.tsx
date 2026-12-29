/**
 * `[Renderer]` 供 {@link ComposerDockedRim} 直接承载的「切换模型 / 思考深度」轻量单行状态提示条（不自包外层壳体）。
 *
 * @remarks
 * 将对话态同渠道「切换模型」与「切换思考深度（Effort）」统一归入同一提示范畴，
 * 与插入消息（`QueueCollapsedRimContent`）采用完全一致的单行紧凑视觉节奏与语义 Token，
 * 全程静默不弹 Toast：
 * - `switching`：正在热切或后台重启切换中（旋转加载微图标 + 模型标识 + 目标名称）；
 * - `pending`：回合运行中存在在途步骤，将在当前步骤完成后安全边界自动切档续跑（脉动主色圆点 + 「自动继续」微标）；
 * - `applied`：已生效确认（主色对勾 + 可选「后续回复生效」副标 + 关闭按钮，外层约 2.6 秒后自动平滑收回）；
 * - `error`：切换失败并已静默回滚（局部告警图标 + 脱敏友好提示 + 关闭按钮）。
 */

import * as React from 'react';
import { AlertTriangle, Check, Loader2, X } from 'lucide-react';
import { ModelBrandIcon } from '@/components/icons/index';
import { DockedRimRow } from '@/components/ui/docked-rim';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  splitCompositeModelValue,
  type SessionConfigOption,
} from './providerCatalog';

// ==============================
// 导出模型 / 思考深度切换 Rim 状态契约与收敛纯函数
// ==============================

/** 归属于「切换模型」Rim 的切换子类型（模型与思考深度合一）。 */
export type ModelSwitchRimKind = 'model' | 'effort';

/** 模型 / 思考深度切换 Rim 当前阶段。 */
export type ModelSwitchRimPhase = 'switching' | 'pending' | 'applied' | 'error';

/** 服务端 `setConfigOption` ACK 分类结果。 */
export type ModelSwitchAckKind = 'boundary_pending' | 'async_reopen' | 'immediate';

/** 权威配置与目标值的三态比对结果。 */
export type AuthoritativeConfigMatchState = 'matched' | 'mismatched' | 'unknown';

/** 前端追踪一次模型 / 思考深度实际切换收敛的内部上下文快照。 */
export interface ActiveModelSwitchTracker {
  readonly sessionId: string;
  readonly kind: ModelSwitchRimKind;
  readonly optionId: string;
  readonly category: SessionConfigOption['category'];
  readonly targetValue: string;
  readonly targetLabel: string;
  readonly modelId?: string;
  readonly modelProvider?: string;
  /**
   * 后端收敛阶段：
   * - `'inflight'`：RPC 尚未收到 ACK；
   * - `'await_reopen'`：已收到异步重启/工具边界挂起 ACK，必须观测到真实重启离开 REOPENING 才允许收敛；
   * - `'await_authoritative'`：已收到同步热切/休眠落盘 ACK，等待事件流中的权威配置值对齐；
   * - `'settled'`：已收敛为终态（成功或失败）。
   */
  stage: 'inflight' | 'await_reopen' | 'await_authoritative' | 'settled';
  /** ACK 返回后的调度类型。 */
  ackKind: ModelSwitchAckKind;
  /** 发起本次切换时记录的服务端 `reopenCompletedSeq` 基线。 */
  readonly reopenSeqAtStart: number;
  /** 本次切换是否将在下一轮回复生效。 */
  appliesNext: boolean;
}

/**
 * 供 {@link ComposerBar} 与 {@link ModelSwitchRimContent} 共享的切换状态快照。
 */
export interface ModelSwitchRimState {
  /** 所属会话 ID（严格遵循 `incidents/0008` 切会话隔离）。 */
  readonly sessionId: string;
  /** 切换维度：模型或思考深度。 */
  readonly kind: ModelSwitchRimKind;
  /** 当前流转阶段。 */
  readonly phase: ModelSwitchRimPhase;
  /** 面向用户展示的目标名称（如 `Gemini Neon` 或 `Extra`）。 */
  readonly targetLabel: string;
  /** 可选目标或当前模型 ID（用于在单行条中渲染模型品牌图标）。 */
  readonly modelId?: string;
  /** 可选底层模型服务商 ID（配合 `modelId` 匹配图标）。 */
  readonly modelProvider?: string;
  /** 是否在当前运行中回合热切成功、将于后续回复生效。 */
  readonly appliesNext?: boolean;
  /** 失败态经 `presentError` 脱敏后的友好文案。 */
  readonly errorMessage?: string;
}

/**
 * 解析 Daemon `setConfigOption` ACK 文本所属的切换调度模式。
 */
export function classifyModelSwitchAck(message?: string | null): ModelSwitchAckKind {
  const ackMsg = (message ?? '').trim().toLowerCase();
  if (ackMsg.includes('scheduled at tool boundary')) {
    return 'boundary_pending';
  }
  if (
    ackMsg.includes('switch scheduled') ||
    ackMsg.includes('switch rescheduled') ||
    ackMsg.includes('turn resumed')
  ) {
    return 'async_reopen';
  }
  return 'immediate';
}

function configValuesEquivalent(
  currentRaw: string,
  targetRaw: string,
  isModelCategory: boolean,
): boolean {
  const cur = currentRaw.trim().toLowerCase();
  const tgt = targetRaw.trim().toLowerCase();
  if (cur === tgt) return true;
  if (!cur || !tgt || !isModelCategory) return false;

  const curParts = splitCompositeModelValue(cur);
  const tgtParts = splitCompositeModelValue(tgt);
  const normalizeModelTail = (modelId?: string, provider?: string): string => {
    const clean = (modelId ?? '').trim().toLowerCase();
    const prov = (provider ?? '').trim().toLowerCase();
    if (prov && clean.startsWith(`${prov}/`)) {
      return clean.slice(prov.length + 1);
    }
    return clean;
  };
  const curTail = normalizeModelTail(curParts.modelId, curParts.modelProvider);
  const tgtTail = normalizeModelTail(tgtParts.modelId, tgtParts.modelProvider);
  if (!curTail || !tgtTail || curTail !== tgtTail) {
    return false;
  }
  if (curParts.modelProvider && tgtParts.modelProvider) {
    return curParts.modelProvider.toLowerCase() === tgtParts.modelProvider.toLowerCase();
  }
  return true;
}

/**
 * 核对服务端权威 `sessionConfigOptions`（与 `sessionSummary` 绑定模型）是否已实际收敛至目标配置值。
 */
export function doesAuthoritativeConfigOptionMatch(
  opts: readonly SessionConfigOption[],
  optionId: string,
  category: SessionConfigOption['category'],
  targetValue: string,
  sessionSummary?: {
    readonly modelId?: string | null;
    readonly modelProvider?: string | null;
  } | null,
): AuthoritativeConfigMatchState {
  const isModel = category === 'model';
  const matched =
    opts.find((o) => o.id === optionId) ?? opts.find((o) => o.category === category);
  if (matched) {
    return configValuesEquivalent(matched.currentValue ?? '', targetValue, isModel)
      ? 'matched'
      : 'mismatched';
  }
  if (isModel && sessionSummary?.modelId?.trim()) {
    const summaryVal = sessionSummary.modelProvider?.trim()
      ? `${sessionSummary.modelProvider.trim()}::${sessionSummary.modelId.trim()}`
      : sessionSummary.modelId.trim();
    return configValuesEquivalent(summaryVal, targetValue, true) ? 'matched' : 'mismatched';
  }
  return 'unknown';
}

/** {@link evaluateModelSwitchProgress} 的输入快照。 */
export interface EvaluateModelSwitchProgressInput {
  readonly tracker: ActiveModelSwitchTracker;
  readonly runtimeHarnessState?: string | null;
  readonly isRuntimeSwitchPending: boolean;
  readonly serverReopenCompletedSeq: number;
  readonly sessionConfigOptions: readonly SessionConfigOption[];
  readonly sessionSummary?: {
    readonly modelId?: string | null;
    readonly modelProvider?: string | null;
  } | null;
}

/** 每次服务端运行态或权威配置更新后的 Rim 推进决策。 */
export type ModelSwitchProgressDecision =
  | 'keep_switching'
  | 'keep_pending'
  | 'applied'
  | 'error'
  | 'noop';

/**
 * 根据服务端权威运行态与配置快照评估当前模型/思考深度切换是否已**实际完成**。
 *
 * @remarks
 * 核心铁律：
 * - 异步重建与工具安全边界挂起期间（`await_reopen`）绝不依赖短定时器臆测完成，
 *   必须真实观测到 `serverReopenCompletedSeq > tracker.reopenSeqAtStart` 且已离开 `REOPENING`/`modeSwitchPending`；
 * - 同步热切或休眠落盘期间（`await_authoritative`）必须等到权威 `configOptions`（或 `sessionSummary`）
 *   真正反映目标值后才允许进入 `'applied'` 并启动收起计时。
 */
export function evaluateModelSwitchProgress({
  tracker,
  runtimeHarnessState,
  isRuntimeSwitchPending,
  serverReopenCompletedSeq,
  sessionConfigOptions,
  sessionSummary,
}: EvaluateModelSwitchProgressInput): ModelSwitchProgressDecision {
  if (tracker.stage === 'settled') return 'noop';

  const isReopening = runtimeHarnessState === 'HARNESS_RUNTIME_STATE_REOPENING';
  const isDormant = runtimeHarnessState === 'HARNESS_RUNTIME_STATE_DORMANT';
  const matchState = doesAuthoritativeConfigOptionMatch(
    sessionConfigOptions,
    tracker.optionId,
    tracker.category,
    tracker.targetValue,
    sessionSummary,
  );

  if (tracker.stage === 'inflight') {
    return isRuntimeSwitchPending ? 'keep_pending' : 'keep_switching';
  }

  if (tracker.stage === 'await_reopen') {
    if (isRuntimeSwitchPending) return 'keep_pending';
    if (isReopening) return 'keep_switching';
    if (serverReopenCompletedSeq > tracker.reopenSeqAtStart) {
      if (isDormant || matchState === 'mismatched') {
        return 'error';
      }
      return 'applied';
    }
    return tracker.ackKind === 'boundary_pending' ? 'keep_pending' : 'keep_switching';
  }

  // stage === 'await_authoritative'
  if (isRuntimeSwitchPending) return 'keep_pending';
  if (isReopening) return 'keep_switching';
  if (matchState === 'matched') {
    return 'applied';
  }
  return 'keep_switching';
}

/**
 * {@link ModelSwitchRimContent} 组件输入属性。
 */
export interface ModelSwitchRimContentProps {
  /** 当前模型 / 思考深度切换状态。 */
  readonly state: ModelSwitchRimState;
  /** 点击右侧关闭按钮主动收起（`applied` / `error` 态展示）。 */
  readonly onDismiss?: () => void;
}

// ==============================
// 导出纯业务内容组件（绝不自包 <DockedRim>）
// ==============================

/**
 * `[Renderer]` 输入舱顶沿「切换模型 / 思考深度」轻量单行状态提示条纯内容组件。
 */
export const ModelSwitchRimContent: React.FC<ModelSwitchRimContentProps> = React.memo(
  function ModelSwitchRimContent({ state, onDismiss }) {
    const { t } = useAppTranslation('composer');
    const { kind, phase, targetLabel, modelId, modelProvider, appliesNext, errorMessage } = state;

    const primaryText = React.useMemo(() => {
      if (phase === 'error') {
        return (
          errorMessage?.trim() ||
          (kind === 'model' ? t('modelSwitchRim.failedModel') : t('modelSwitchRim.failedEffort'))
        );
      }
      if (phase === 'pending') {
        return kind === 'model'
          ? t('modelSwitchRim.pendingModel', { target: targetLabel })
          : t('modelSwitchRim.pendingEffort', { target: targetLabel });
      }
      if (phase === 'applied') {
        return kind === 'model'
          ? t('modelSwitchRim.appliedModel', { target: targetLabel })
          : t('modelSwitchRim.appliedEffort', { target: targetLabel });
      }
      return kind === 'model'
        ? t('modelSwitchRim.switchingModel', { target: targetLabel })
        : t('modelSwitchRim.switchingEffort', { target: targetLabel });
    }, [errorMessage, kind, phase, t, targetLabel]);

    const showDismiss = Boolean(onDismiss && (phase === 'applied' || phase === 'error'));

    return (
      <DockedRimRow className="py-1.5 text-[11.5px]">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {phase === 'switching' ? (
            <Loader2
              data-slot="model-switch-rim-spinner"
              className="size-3.5 shrink-0 spin-slow text-primary"
              strokeWidth={1.85}
              aria-hidden="true"
            />
          ) : phase === 'pending' ? (
            <span
              data-slot="model-switch-rim-pulse"
              aria-hidden="true"
              className="size-1.5 shrink-0 rounded-full bg-primary dot-running"
            />
          ) : phase === 'applied' ? (
            <Check
              data-slot="model-switch-rim-check"
              className="size-3.5 shrink-0 text-primary"
              strokeWidth={2.2}
              aria-hidden="true"
            />
          ) : (
            <AlertTriangle
              data-slot="model-switch-rim-error-icon"
              className="size-3.5 shrink-0 text-destructive"
              strokeWidth={1.85}
              aria-hidden="true"
            />
          )}

          {phase !== 'error' && modelId ? (
            <ModelBrandIcon
              modelId={modelId}
              modelProvider={modelProvider}
              size={14}
            />
          ) : null}

          <span
            data-slot="model-switch-rim-label"
            className="truncate font-medium text-foreground"
          >
            {primaryText}
          </span>

          {phase === 'applied' && appliesNext ? (
            <span
              data-slot="model-switch-rim-next-hint"
              className="hidden shrink-0 text-[11px] text-muted-foreground sm:inline"
            >
              · {t('modelSwitchRim.appliesNextHint')}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {phase === 'pending' ? (
            <span
              data-slot="model-switch-rim-auto-resume"
              className="hidden rounded-sm bg-primary/10 px-1.5 py-0.5 text-[10.5px] font-medium text-primary sm:inline-flex"
            >
              {t('modelSwitchRim.pendingAutoResumeBadge')}
            </span>
          ) : null}

          {showDismiss ? (
            <button
              type="button"
              data-slot="model-switch-rim-dismiss-btn"
              aria-label={t('modelSwitchRim.dismissAriaLabel')}
              onClick={onDismiss}
              className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
            >
              <X className="size-3" strokeWidth={1.85} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </DockedRimRow>
    );
  },
);
ModelSwitchRimContent.displayName = 'ModelSwitchRimContent';
