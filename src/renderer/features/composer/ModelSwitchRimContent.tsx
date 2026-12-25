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

// ==============================
// 导出模型 / 思考深度切换 Rim 状态契约
// ==============================

/** 归属于「切换模型」Rim 的切换子类型（模型与思考深度合一）。 */
export type ModelSwitchRimKind = 'model' | 'effort';

/** 模型 / 思考深度切换 Rim 当前阶段。 */
export type ModelSwitchRimPhase = 'switching' | 'pending' | 'applied' | 'error';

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
