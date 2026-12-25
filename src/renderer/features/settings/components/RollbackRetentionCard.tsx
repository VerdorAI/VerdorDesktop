/**
 * `[Renderer]` 设置悬浮大卡片「对话回退记录上限（0 ~ 50 轮）」可调配置卡（`design/0040`）。
 *
 * @remarks
 * 严格遵循：
 * - `spec/0007`：面向用户的自然中文文案，零工程黑话；
 * - `spec/0008`：100% 语义 Token、默认 `select-none`（仅数值输入域显式 `select-text`）、零 `transition-all`；
 * - `incidents/0008`：仅局部提交 `{ maxRollbackCheckpoints }` 单字段，绝不覆写其他宿主机配置。
 */

import * as React from 'react';
import {
  ERROR_REASONS,
  type GetConfigSummaryResponse__Output,
} from '@shared/types/index';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { getSettingsScopedClient } from '../settingsTargetNode';
import { SettingsGroupCard } from './SettingRow';

// ==============================
// 导出常量与组件属性契约
// ==============================

/** 单会话回退检查点硬上限（与守护进程 `contracts.MaxRollbackCheckpointsLimit` 保持一致）。 */
export const MAX_ROLLBACK_CHECKPOINTS_LIMIT = 50;

/** 快捷档位预设按钮列表。 */
const ROLLBACK_PRESET_VALUES = [0, 10, 20, 50] as const;

/** {@link RollbackRetentionCard} 组件输入属性。 */
export interface RollbackRetentionCardProps {
  /** 当前活跃节点标识，用于跨节点切换竞态隔离。 */
  readonly nodeKey: string;
  /** 已加载的宿主机脱敏配置摘要。 */
  readonly summary: GetConfigSummaryResponse__Output | null;
  /** 是否正在拉取摘要。 */
  readonly loading: boolean;
  /** 是否处于跨分组搜索聚焦状态。 */
  readonly focused?: boolean;
  /** 成功保存后触发的摘要回流回调。 */
  readonly onConfigMutated?: (nextSummary: GetConfigSummaryResponse__Output) => void;
}

// ==============================
// 导出对话回退记录保留轮数配置卡
// ==============================

/**
 * `[Renderer]` 控制单个对话可回退保留轮数上限（`0 ~ 50`，默认 `20`）的设置卡片。
 */
export const RollbackRetentionCard: React.FC<RollbackRetentionCardProps> = ({
  nodeKey,
  summary,
  loading,
  focused = false,
  onConfigMutated,
}) => {
  const { t, i18n } = useAppTranslation(['settings', 'errors']);
  const pushToast = useUiStore((s) => s.pushToast);
  const serverValue = clampLimit(summary?.maxRollbackCheckpoints ?? 20);

  const [draftValue, setDraftValue] = React.useState<number>(serverValue);
  const [inputText, setInputText] = React.useState<string>(String(serverValue));
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<unknown>(null);
  const saveGenRef = React.useRef(0);
  const nodeKeyRef = React.useRef(nodeKey);

  const presentedSaveError = React.useMemo(
    () => (saveError ? presentError(saveError) : null),
    [i18n.language, saveError],
  );
  const limitFieldError =
    presentedSaveError?.fieldErrors?.max_rollback_checkpoints ??
    (presentedSaveError?.reason === ERROR_REASONS.CONFIG_ROLLBACK_LIMIT_OUT_OF_RANGE
      ? presentedSaveError.message
      : null);

  React.useEffect(() => {
    nodeKeyRef.current = nodeKey;
    saveGenRef.current += 1;
  }, [nodeKey]);

  React.useEffect(() => {
    setDraftValue(serverValue);
    setInputText(String(serverValue));
  }, [serverValue]);

  const commitValue = React.useCallback(
    async (rawNext: number) => {
      const clamped = clampLimit(rawNext);
      setDraftValue(clamped);
      setInputText(String(clamped));
      if (clamped === serverValue || saving) {
        return;
      }

      const myGen = ++saveGenRef.current;
      const expectedNode = nodeKeyRef.current;
      setSaving(true);
      setSaveError(null);
      try {
        const nextSummary = await getSettingsScopedClient(expectedNode).updateSettings({
          maxRollbackCheckpoints: clamped,
        });
        if (saveGenRef.current !== myGen || nodeKeyRef.current !== expectedNode) {
          return;
        }
        onConfigMutated?.(nextSummary);
        pushToast(
          clamped === 0
            ? t('components.retention.rollback.toastDisabled')
            : t('components.retention.rollback.toastUpdated', { count: clamped }),
        );
      } catch (err) {
        if (saveGenRef.current === myGen && nodeKeyRef.current === expectedNode) {
          setDraftValue(serverValue);
          setInputText(String(serverValue));
          setSaveError(err);
          pushToast(presentError(err).message, 'error');
        }
      } finally {
        if (saveGenRef.current === myGen && nodeKeyRef.current === expectedNode) {
          setSaving(false);
        }
      }
    },
    [onConfigMutated, pushToast, saving, serverValue, t],
  );

  const handleNumberBlur = () => {
    const parsed = Number.parseInt(inputText.trim(), 10);
    if (Number.isNaN(parsed)) {
      setInputText(String(draftValue));
      return;
    }
    void commitValue(parsed);
  };

  return (
    <SettingsGroupCard
      title={t('components.retention.rollback.title')}
      description={t('components.retention.rollback.description')}
      headerRight={
        <div className="flex shrink-0 items-center gap-1.5">
          <input
            type="number"
            min={0}
            max={MAX_ROLLBACK_CHECKPOINTS_LIMIT}
            step={1}
            disabled={loading || saving}
            aria-label={t('components.retention.rollback.inputAria')}
            aria-invalid={Boolean(limitFieldError) || undefined}
            data-slot="rollback-checkpoints-input"
            value={inputText}
            onChange={(e) => {
              setInputText(e.target.value);
              if (saveError) setSaveError(null);
              const parsed = Number.parseInt(e.target.value.trim(), 10);
              if (!Number.isNaN(parsed)) {
                setDraftValue(clampLimit(parsed));
              }
            }}
            onBlur={handleNumberBlur}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.currentTarget.blur();
              }
            }}
            className={cn(
              'h-8 w-[64px] rounded-md border bg-background px-2 text-right font-mono text-[12.5px] text-foreground tabular select-text tx-fast focus:outline-none disabled:opacity-55',
              limitFieldError
                ? 'border-destructive focus:border-destructive'
                : 'border-input focus:border-primary/70',
            )}
          />
          <span className="text-[12.5px] text-muted-foreground">
            {t('components.retention.rollback.unit')}
          </span>
        </div>
      }
      rowId="settings-row-rollback-retention"
      focused={focused}
      dataSlot="settings-rollback-retention-card"
    >
      <div className="rounded-lg border border-border/60 bg-secondary/30 px-4 py-3 select-none">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-[180px] flex-1 items-center gap-2.5">
            <span className="font-mono text-[11px] text-muted-foreground tabular">0</span>
            <input
              type="range"
              min={0}
              max={MAX_ROLLBACK_CHECKPOINTS_LIMIT}
              step={1}
              disabled={loading || saving}
              aria-label={t('components.retention.rollback.sliderAria')}
              data-slot="rollback-checkpoints-slider"
              value={draftValue}
              onChange={(e) => {
                const next = clampLimit(Number(e.target.value));
                setDraftValue(next);
                setInputText(String(next));
              }}
              onMouseUp={() => void commitValue(draftValue)}
              onTouchEnd={() => void commitValue(draftValue)}
              onKeyUp={() => void commitValue(draftValue)}
              style={{
                background: `linear-gradient(to right, var(--primary) 0%, var(--primary) ${Math.round((draftValue / MAX_ROLLBACK_CHECKPOINTS_LIMIT) * 100)}%, var(--muted) ${Math.round((draftValue / MAX_ROLLBACK_CHECKPOINTS_LIMIT) * 100)}%, var(--muted) 100%)`,
              }}
              className="verdor-slider flex-1 cursor-pointer disabled:opacity-55"
            />
            <span className="font-mono text-[11px] text-muted-foreground tabular">50</span>
          </div>

          <div className="flex items-center gap-1.5">
            {ROLLBACK_PRESET_VALUES.map((preset) => {
              const active = draftValue === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  disabled={loading || saving}
                  data-slot={`rollback-preset-${preset}`}
                  onClick={() => void commitValue(preset)}
                  className={cn(
                    'h-7 rounded-md border px-2 text-[11.5px] font-medium tabular tx-fast cursor-pointer disabled:opacity-55',
                    active
                      ? 'border-emphasis/50 bg-emphasis/12 text-emphasis'
                      : 'border-border bg-background/80 text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  {preset === 0
                    ? t('components.retention.rollback.presetOff')
                    : t('components.retention.rollback.presetCount', { count: preset })}
                </button>
              );
            })}
          </div>
        </div>
        {saveError ? (
          <p
            role="alert"
            data-slot="rollback-retention-error"
            className="mt-2 text-[11.5px] text-destructive"
          >
            <ErrorMessage error={saveError} />
          </p>
        ) : null}
      </div>
    </SettingsGroupCard>
  );
};
RollbackRetentionCard.displayName = 'RollbackRetentionCard';

// ==============================
// 私有边界钳制辅助
// ==============================

function clampLimit(val: number): number {
  if (!Number.isFinite(val) || val < 0) return 0;
  if (val > MAX_ROLLBACK_CHECKPOINTS_LIMIT) return MAX_ROLLBACK_CHECKPOINTS_LIMIT;
  return Math.trunc(val);
}
