/**
 * `[Renderer]` 隔离工作区（Worktree）归档保留策略设置卡（对应 `design/0042` 与 `design/0045`）。
 *
 * @remarks
 * 当目标设备服务尚未开放 Worktree 归档保留字段时，严格遵循 `spec/0007` 与 `design/0041`
 * 零负担原则，直接将控件置为不可用并仅给出简明更新提示，不额外渲染技术告警或兼容统计。
 */

import * as React from 'react';
import { GitBranch } from 'lucide-react';
import type { GetConfigSummaryResponse__Output } from '@shared/types/index';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { SettingsGroupCard, SettingsRow } from './SettingRow';

// ==============================
// 导出属性契约与 Worktree 保留策略卡
// ==============================

/** {@link WorktreeRetentionCard} 组件属性。 */
export interface WorktreeRetentionCardProps {
  /** 当前活跃节点稳定键。 */
  readonly nodeKey: string;
  /** 是否处于跨分组搜索命中高亮态。 */
  readonly focused?: boolean;
}

interface OptionalWorktreeSummaryFields {
  readonly archivedWorktreeMaxCount?: number;
  readonly archivedWorktreeTtlDays?: number;
}

/**
 * `[Renderer]` 隔离工作区归档副本保留策略卡。
 */
export const WorktreeRetentionCard: React.FC<WorktreeRetentionCardProps> = ({
  nodeKey,
  focused = false,
}) => {
  const connectionStatus = useConnectionStore((s) => s.connection.status);
  const isConnected = connectionStatus === 'connected';

  const [maxCount, setMaxCount] = React.useState<number | null>(null);
  const [ttlDays, setTtlDays] = React.useState<number | null>(null);
  const requestGenRef = React.useRef(0);

  React.useEffect(() => {
    if (!isConnected) {
      setMaxCount(null);
      setTtlDays(null);
      return;
    }
    const gen = ++requestGenRef.current;
    void getVerdorClient()
      .getConfigSummary()
      .then((summary: GetConfigSummaryResponse__Output) => {
        if (requestGenRef.current !== gen) return;
        const ext = summary as GetConfigSummaryResponse__Output & OptionalWorktreeSummaryFields;
        setMaxCount(
          typeof ext.archivedWorktreeMaxCount === 'number' ? ext.archivedWorktreeMaxCount : null,
        );
        setTtlDays(
          typeof ext.archivedWorktreeTtlDays === 'number' ? ext.archivedWorktreeTtlDays : null,
        );
      })
      .catch(() => {
        if (requestGenRef.current !== gen) return;
        setMaxCount(null);
        setTtlDays(null);
      });
  }, [isConnected, nodeKey]);

  const supported = isConnected && (maxCount !== null || ttlDays !== null);

  return (
    <SettingsGroupCard
      title="隔离工作区保留策略"
      description="管理并行任务产生的隔离分支副本保留数量与自动清理周期"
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
        description={
          supported
            ? '超出上限时按时间顺序自动清理最早的已归档隔离副本'
            : '当前设备服务暂不支持自定义此项，更新服务后即可调整'
        }
      >
        <span
          data-slot="settings-worktree-max-count"
          className="inline-flex h-7 items-center rounded-md border border-border bg-muted/50 px-2.5 font-mono text-[12px] text-muted-foreground tabular"
        >
          {supported && maxCount !== null ? `${maxCount} 个` : '暂不可用'}
        </span>
      </SettingsRow>

      <SettingsRow
        title="归档副本自动过期天数"
        description={
          supported
            ? '超过指定天数未再访问的已归档隔离工作区将自动回收磁盘空间'
            : '当前设备服务暂不支持自定义此项，更新服务后即可调整'
        }
      >
        <span
          data-slot="settings-worktree-ttl-days"
          className="inline-flex h-7 items-center rounded-md border border-border bg-muted/50 px-2.5 font-mono text-[12px] text-muted-foreground tabular"
        >
          {supported && ttlDays !== null ? `${ttlDays} 天` : '暂不可用'}
        </span>
      </SettingsRow>
    </SettingsGroupCard>
  );
};
WorktreeRetentionCard.displayName = 'WorktreeRetentionCard';
