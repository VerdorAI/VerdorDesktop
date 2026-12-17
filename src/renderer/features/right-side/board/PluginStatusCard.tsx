import { normalizeBoardLimit } from '@shared/board-preferences';
import { useState } from 'react';
import { Activity, CircleDot } from 'lucide-react';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import type { LiveBoardStatusItem } from '@/entities/live-overview';
import { LinkHoverCard } from '@/features/link-preview/LinkHoverCard';
import { classifyLinkTarget } from '@/features/link-preview/linkRouter';
import { SessionDetailHoverCard } from '@/features/sidebar/SessionDetailHoverCard';
import { usePluginStore } from '@/stores/plugin.store';
import { BoardCard, BoardCompleted } from './BoardCard';
import { BoardRecord, recordClass } from './BoardRecord';

const toneClasses = {
  default: 'text-foreground bg-muted', muted: 'text-muted-foreground bg-muted',
  primary: 'text-primary bg-primary/10', amber: 'text-amber bg-amber/10',
  destructive: 'text-destructive bg-destructive/10',
};

// 插件契约没有独立的生命周期字段，不按颜色或详情猜测完成状态。
function isCompleted(item: LiveBoardStatusItem) {
  return /^(已完成|已关闭|已合并|completed|done|closed|merged)$/i.test(item.value.trim());
}

export function PluginStatusCard({ items, workspaceRoot, sessionId, statusLimit = 3, embedded = false, overlay = false }: {
  items: readonly LiveBoardStatusItem[];
  workspaceRoot: string;
  sessionId?: string;
  statusLimit?: number;
  embedded?: boolean;
  overlay?: boolean;
}) {
  const [error, setError] = useState('');
  const [open, setOpen] = useState(true);
  const limit = normalizeBoardLimit(statusLimit);
  const active = items.filter((item) => !isCompleted(item)).slice(0, limit);
  const completed = items.filter(isCompleted);
  if (!items.length) return null;

  async function invoke({ pluginId, actionId }: LiveBoardStatusItem) {
    setError('');
    try {
      const result = await usePluginStore.getState().invokePluginAction({ pluginId, workspaceRoot, sessionId, actionId });
      if (!result?.ok) setError(result?.errorMessage || '插件动作暂不可用');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '插件动作执行失败');
    }
  }

  function renderStatus(item: LiveBoardStatusItem) {
    const key = `${item.pluginId}:${item.id}`;
    const source = item.pluginLabel || item.pluginId;
    const body = <BoardRecord icon={<CircleDot size={15} />} title={item.label}
      badge={item.value && <span className={`max-w-[45%] truncate rounded px-1.5 text-[11px] leading-[19px] ${toneClasses[item.tone]}`}>{item.value}</span>}
      subtitle={item.detail || source} tail={item.detail && <span className="max-w-[42%] truncate">{source}</span>} />;
    const url = item.actionUrl;
    if (url && /^https?:\/\//i.test(url)) {
      return <LinkHoverCard key={key} href={url} route={classifyLinkTarget(url)} bareTrigger defaultSide="left"
        className={recordClass} triggerWrapperClassName="block w-full" source="plugin" pluginId={item.pluginId}
        card={{ template: 'summary', label: source, title: item.label, end: '', subtitle: '', body: item.detail,
          badges: item.value ? [{ text: item.value, tone: item.tone }] : [], fields: [], footerText: url, canonicalUrl: url }}>
        {body}
      </LinkHoverCard>;
    }
    return <SessionDetailHoverCard key={key} side="left" displayTitle={item.label} activity={{
      status: { label: item.value || source, tone: item.tone === 'default' ? 'muted' : item.tone, dotClassName: 'bg-current' },
      detail: item.detail, footer: source,
    }}>
      {item.actionId ? <button type="button" className={recordClass} onClick={() => invoke(item)}>{body}</button>
        : <div className={recordClass}>{body}</div>}
    </SessionDetailHoverCard>;
  }

  return (
    <BoardCard dataSlot="board-status-card" icon={Activity} title="状态" embedded={embedded} overlay={overlay}
      collapsible open={open} onToggle={() => setOpen(!open)} aside={active.length + completed.length}>
      {active.map(renderStatus)}
      {completed.length > 0 && <BoardCompleted count={completed.length}>{completed.map(renderStatus)}</BoardCompleted>}
      {error && <p role="alert" className="px-2 pt-1 text-xs text-destructive"><ErrorMessage error={error} action="插件操作失败" /></p>}
    </BoardCard>
  );
}
