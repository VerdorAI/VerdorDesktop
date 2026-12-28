/**
 * `[Renderer]` 当前设备的隔离工作区（Worktree）保留策略卡片，仅提交本次修改字段并以设备回包为准（`design/0042`、`design/0076`）。
 */

import * as React from 'react';
import { GitBranch } from 'lucide-react';
import type { GetConfigSummaryResponse__Output } from '@shared/types/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useUiStore } from '@/stores/ui.store';
import { getSettingsScopedClient, useSettingsTargetDevice } from '../settingsTargetNode';
import { SettingsGroupCard, SettingsRow } from './SettingRow';
import { SettingsSelect } from './SettingsSelect';

// ==============================
// 导出属性契约与保留策略卡片组件
// ==============================

/** {@link WorktreeRetentionCard} 组件输入属性。 */
export interface WorktreeRetentionCardProps {
  /** 当前设置目标节点的稳定标识键。 */
  readonly nodeKey: string;
  /** 是否处于跨分组搜索命中脉冲聚焦态。 */
  readonly focused?: boolean;
}

// ==============================
// 私有字段与状态枚举类型
// ==============================

type Policy = 'archivedWorktreeMaxCount' | 'archivedWorktreeTtlDays';
type WorktreeStatusKey = 'loading' | 'disconnected' | 'unsupported' | 'loadFailed';

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 已归档会话隔离工作树数量上限与过期天数保留策略配置卡（并入「对话、回退与隐私」分区）。
 */
export const WorktreeRetentionCard: React.FC<WorktreeRetentionCardProps> = ({
  nodeKey,
  focused = false,
}) => {
  const { t } = useAppTranslation('settings');
  const { isConnected: connected, targetNodeId } = useSettingsTargetDevice(
    nodeKey && nodeKey !== 'default' ? nodeKey : undefined,
  );
  const [summary, setSummary] = React.useState<GetConfigSummaryResponse__Output | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [statusKey, setStatusKey] = React.useState<WorktreeStatusKey>('loading');
  const generation = React.useRef(0);
  const effectiveNodeId = targetNodeId ?? (nodeKey && nodeKey !== 'default' ? nodeKey : null);

  React.useEffect(() => {
    const current = ++generation.current;
    setSummary(null);
    setSaving(false);
    setStatusKey(connected ? 'loading' : 'disconnected');
    if (connected) {
      void getSettingsScopedClient(effectiveNodeId).getConfigSummary().then((value) => {
        if (current !== generation.current) return;
        setSummary(value);
        if (!value.archiveSupported) setStatusKey('unsupported');
      }).catch(() => {
        if (current === generation.current) setStatusKey('loadFailed');
      });
    }
    return () => { ++generation.current; };
  }, [connected, effectiveNodeId, nodeKey]);

  const statusText = t(`components.retention.worktree.status.${statusKey}`);
  const supported = connected && summary?.archiveSupported;
  const save = async (field: Policy, value: number) => {
    if (!supported || saving || value === summary?.[field]) return;
    const current = generation.current;
    setSaving(true);
    try {
      const updated = await getSettingsScopedClient(effectiveNodeId).updateSettings({ [field]: value });
      if (current === generation.current) setSummary(updated);
    } catch (error) {
      if (current === generation.current) {
        useUiStore.getState().pushToast(
          t('components.retention.worktree.updateFailed', { error: String(error) }),
          'error',
        );
      }
    } finally {
      if (current === generation.current) setSaving(false);
    }
  };

  function control(field: Policy, slot: string, label: string, unitKey: 'count' | 'days', options: number[]) {
    const value = summary?.[field] ?? 0;
    const selectOptions = [...new Set([...options, value])]
      .sort((a, b) => a - b)
      .map((n) => ({
        value: String(n),
        label:
          n === 0
            ? t('components.retention.worktree.off')
            : t(`components.retention.worktree.optionWithUnit.${unitKey}`, { count: n }),
      }));

    return (
      <SettingsSelect
        dataSlot={slot}
        ariaLabel={label}
        disabled={!supported || saving}
        value={supported ? String(value) : ''}
        placeholder={t('components.retention.worktree.unavailable')}
        options={selectOptions}
        onValueChange={(next) => void save(field, Number(next))}
      />
    );
  }

  return (
    <SettingsGroupCard
      title={t('components.retention.worktree.title')}
      description={t('components.retention.worktree.description')}
      rowId="settings-row-worktree-retention"
      focused={focused}
      dataSlot="settings-worktree-retention-card"
    >
      <SettingsRow
        title={
          <span className="inline-flex items-center gap-2">
            <GitBranch className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
            <span>{t('components.retention.worktree.maxCountTitle')}</span>
          </span>
        }
        description={supported ? t('components.retention.worktree.maxCountDesc') : statusText}
      >
        {control(
          'archivedWorktreeMaxCount',
          'settings-worktree-max-count',
          t('components.retention.worktree.maxCountTitle'),
          'count',
          [0, 5, 10, 15, 20, 30, 50, 100],
        )}
      </SettingsRow>
      <SettingsRow
        title={t('components.retention.worktree.ttlDaysTitle')}
        description={supported ? t('components.retention.worktree.ttlDaysDesc') : statusText}
      >
        {control(
          'archivedWorktreeTtlDays',
          'settings-worktree-ttl-days',
          t('components.retention.worktree.ttlDaysTitle'),
          'days',
          [0, 7, 14, 30, 60, 90],
        )}
      </SettingsRow>
    </SettingsGroupCard>
  );
};
WorktreeRetentionCard.displayName = 'WorktreeRetentionCard';
