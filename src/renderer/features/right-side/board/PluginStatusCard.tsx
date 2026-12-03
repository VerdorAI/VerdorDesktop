import { Activity } from 'lucide-react';
import { useState } from 'react';
import type { LiveBoardStatusItem } from '@/entities/live-overview';
import { usePluginStore } from '@/stores/plugin.store';
import { BoardCard, BoardEmpty, boardActionClass, boardBadgeClass, boardRowClass } from './BoardCard';

const toneClasses: Record<LiveBoardStatusItem['tone'], string> = {
  default: 'text-foreground', muted: 'text-muted-foreground', primary: 'text-primary',
  amber: 'text-amber', destructive: 'text-destructive',
};

export function PluginStatusCard({ items, workspaceRoot, sessionId }: {
  items: readonly LiveBoardStatusItem[];
  workspaceRoot: string;
  sessionId?: string;
}) {
  const [error, setError] = useState('');
  return (
    <BoardCard icon={Activity} title="状态">
      {!items.length && <BoardEmpty>暂无插件或 GitHub 状态（可在插件设置启用 <code>board.status@v1</code>）</BoardEmpty>}
      {items.map((item) => {
        const external = item.actionUrl && /^https?:\/\//i.test(item.actionUrl) ? item.actionUrl : undefined;
        const body = (
          <>
            <span className={boardBadgeClass}>{item.pluginLabel || item.pluginId}</span>
            <span className="min-w-0 flex-1 text-left">
              <span className="block truncate">{item.label}</span>
              {item.detail && <span title={item.detail} className="block truncate text-[11px] text-muted-foreground">{item.detail}</span>}
            </span>
            {item.value && <span className={`${boardBadgeClass} max-w-[40%] truncate ${toneClasses[item.tone]}`} title={item.value}>{item.value}</span>}
          </>
        );
        const className = `${boardRowClass} min-h-8 w-full px-1 text-xs`;
        const key = `${item.pluginId}:${item.id}`;
        if (external) return <a key={key} className={`${className} ${boardActionClass}`} href={external} target="_blank" rel="noopener noreferrer">{body}</a>;
        if (!item.actionId) return <div key={key} className={className}>{body}</div>;
        return (
          <button key={key} type="button" className={`${className} ${boardActionClass}`} onClick={async () => {
            setError('');
            try {
              const result = await usePluginStore.getState().invokePluginAction({
                pluginId: item.pluginId, workspaceRoot, sessionId, actionId: item.actionId,
              });
              if (!result?.ok) setError(result?.errorMessage || '插件动作暂不可用');
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : '插件动作执行失败');
            }
          }}>{body}</button>
        );
      })}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </BoardCard>
  );
}
