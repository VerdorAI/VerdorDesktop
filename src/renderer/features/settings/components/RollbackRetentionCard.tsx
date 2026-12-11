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
import { History } from 'lucide-react';
import type { GetConfigSummaryResponse__Output } from '@shared/types/index';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { useUiStore } from '@/stores/ui.store';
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
  const pushToast = useUiStore((s) => s.pushToast);
  const serverValue = clampLimit(summary?.maxRollbackCheckpoints ?? 20);

  const [draftValue, setDraftValue] = React.useState<number>(serverValue);
  const [inputText, setInputText] = React.useState<string>(String(serverValue));
  const [saving, setSaving] = React.useState(false);
  const saveGenRef = React.useRef(0);
  const nodeKeyRef = React.useRef(nodeKey);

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
      try {
        const nextSummary = await getVerdorClient().updateSettings({
          maxRollbackCheckpoints: clamped,
        });
        if (saveGenRef.current !== myGen || nodeKeyRef.current !== expectedNode) {
          return;
        }
        onConfigMutated?.(nextSummary);
        pushToast(
          clamped === 0
            ? '已关闭外部智能体的回退记录备份'
            : `已将单个对话最多保留回退轮数设为 ${clamped} 轮`,
        );
      } catch (err) {
        if (saveGenRef.current === myGen && nodeKeyRef.current === expectedNode) {
          setDraftValue(serverValue);
          setInputText(String(serverValue));
          pushToast(err instanceof Error ? err.message : '保存回退保留轮数失败', 'error');
        }
      } finally {
        if (saveGenRef.current === myGen && nodeKeyRef.current === expectedNode) {
          setSaving(false);
        }
      }
    },
    [onConfigMutated, pushToast, saving, serverValue],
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
      rowId="settings-row-rollback-retention"
      focused={focused}
      dataSlot="settings-rollback-retention-card"
    >
      <div className="space-y-3.5 p-4 select-none">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-2.5">
            <span
              aria-hidden="true"
              className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-primary/25 bg-primary/10 text-primary"
            >
              <History className="size-3.5" strokeWidth={1.75} />
            </span>
            <div className="min-w-0">
              <div className="text-[13.5px] font-medium text-foreground">对话回退记录上限</div>
              <p className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">
                控制单个对话最多保留多少轮可无损回退的上下文节点（上限 50 轮）。设为 0
                可关闭外部智能体的回合前备份，进一步节省本地磁盘空间。
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <input
              type="number"
              min={0}
              max={MAX_ROLLBACK_CHECKPOINTS_LIMIT}
              step={1}
              disabled={loading || saving}
              aria-label="对话回退保留轮数上限"
              data-slot="rollback-checkpoints-input"
              value={inputText}
              onChange={(e) => {
                setInputText(e.target.value);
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
              className="h-8 w-[64px] rounded-md border border-border bg-background px-2 text-right font-mono text-[12.5px] text-foreground tabular select-text tx-fast focus:border-primary/70 focus:outline-none disabled:opacity-55"
            />
            <span className="text-[12px] text-muted-foreground">轮</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
          <div className="flex min-w-[180px] flex-1 items-center gap-2.5">
            <span className="font-mono text-[11px] text-muted-foreground tabular">0</span>
            <input
              type="range"
              min={0}
              max={MAX_ROLLBACK_CHECKPOINTS_LIMIT}
              step={1}
              disabled={loading || saving}
              aria-label="滑动调节回退记录上限"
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
                      ? 'border-primary/50 bg-primary/12 text-primary'
                      : 'border-border bg-background/80 text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  {preset === 0 ? '关闭 (0)' : `${preset} 轮`}
                </button>
              );
            })}
          </div>
        </div>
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
