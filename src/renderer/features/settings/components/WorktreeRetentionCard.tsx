/** 当前设备的隔离工作区保留策略。只保存本次修改的字段，设备回包为准。 */
import * as React from 'react';
import { GitBranch } from 'lucide-react';
import type { GetConfigSummaryResponse__Output } from '@shared/types/index';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { SettingsGroupCard, SettingsRow } from './SettingRow';

export interface WorktreeRetentionCardProps {
  readonly nodeKey: string;
  readonly focused?: boolean;
}

type Policy = 'archivedWorktreeMaxCount' | 'archivedWorktreeTtlDays';

export const WorktreeRetentionCard: React.FC<WorktreeRetentionCardProps> = ({
  nodeKey,
  focused = false,
}) => {
  const connected = useConnectionStore((s) => s.connection.status === 'connected');
  const [summary, setSummary] = React.useState<GetConfigSummaryResponse__Output | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [status, setStatus] = React.useState('正在读取设备设置');
  const generation = React.useRef(0);

  React.useEffect(() => {
    const current = ++generation.current;
    setSummary(null);
    setSaving(false);
    setStatus(connected ? '正在读取设备设置' : '请先连接设备');
    if (connected) {
      void getVerdorClient().getConfigSummary().then((value) => {
        if (current !== generation.current) return;
        setSummary(value);
        if (!value.archiveSupported) setStatus('当前设备服务暂不支持此项，请更新服务');
      }).catch(() => {
        if (current === generation.current) setStatus('读取设备设置失败，请检查连接');
      });
    }
    return () => { ++generation.current; };
  }, [connected, nodeKey]);

  const supported = connected && summary?.archiveSupported;
  const save = async (field: Policy, value: number) => {
    if (!supported || saving || value === summary?.[field]) return;
    const current = generation.current;
    setSaving(true);
    try {
      const updated = await getVerdorClient().updateSettings({ [field]: value });
      if (current === generation.current) setSummary(updated);
    } catch (error) {
      if (current === generation.current) {
        useUiStore.getState().pushToast(`更新工作区保留策略失败：${String(error)}`, 'error');
      }
    } finally {
      if (current === generation.current) setSaving(false);
    }
  };

  function control(field: Policy, slot: string, label: string, unit: string, options: number[]) {
    const value = summary?.[field] ?? 0;
    return (
      <select
        data-slot={slot}
        aria-label={label}
        className="h-7 rounded-md border border-border bg-background px-2 text-[12px] disabled:text-muted-foreground"
        disabled={!supported || saving}
        value={supported ? value : ''}
        onChange={(event) => void save(field, Number(event.target.value))}
      >
        {!supported && <option value="">暂不可用</option>}
        {[...new Set([...options, value])].sort((a, b) => a - b).map((n) => (
          <option key={n} value={n}>{n === 0 ? '关闭' : `${n} ${unit}`}</option>
        ))}
      </select>
    );
  }

  return (
    <SettingsGroupCard
      title="隔离工作区保留策略"
      description="仅回收符合安全条件的已归档隔离工作区，保留 Git 快照"
      rowId="settings-row-worktree-retention"
      focused={focused}
      dataSlot="settings-worktree-retention-card"
    >
      <SettingsRow
        title={
          <span className="inline-flex items-center gap-2">
            <GitBranch className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
            <span>已归档隔离工作区上限</span>
          </span>
        }
        description={supported ? '超出上限时优先回收最早归档的隔离副本' : status}
      >
        {control('archivedWorktreeMaxCount', 'settings-worktree-max-count', '已归档隔离工作区上限', '个', [0, 5, 10, 15, 20, 30, 50, 100])}
      </SettingsRow>
      <SettingsRow
        title="归档副本自动过期天数"
        description={supported ? '归档满指定天数后自动回收磁盘空间' : status}
      >
        {control('archivedWorktreeTtlDays', 'settings-worktree-ttl-days', '归档副本自动过期天数', '天', [0, 7, 14, 30, 60, 90])}
      </SettingsRow>
    </SettingsGroupCard>
  );
};
WorktreeRetentionCard.displayName = 'WorktreeRetentionCard';
