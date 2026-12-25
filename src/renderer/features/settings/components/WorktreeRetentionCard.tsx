/** 当前设备的隔离工作区保留策略。只保存本次修改的字段，设备回包为准。 */
import * as React from 'react';
import { GitBranch } from 'lucide-react';
import type { GetConfigSummaryResponse__Output } from '@shared/types/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useUiStore } from '@/stores/ui.store';
import { getSettingsScopedClient, useSettingsTargetDevice } from '../settingsTargetNode';
import { SettingsGroupCard, SettingsRow } from './SettingRow';
import { SettingsSelect } from './SettingsSelect';

export interface WorktreeRetentionCardProps {
  readonly nodeKey: string;
  readonly focused?: boolean;
}

type Policy = 'archivedWorktreeMaxCount' | 'archivedWorktreeTtlDays';
type WorktreeStatusKey = 'loading' | 'disconnected' | 'unsupported' | 'loadFailed';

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
