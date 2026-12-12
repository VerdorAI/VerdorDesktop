import { useState } from 'react';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import type { LiveBoardStatusItem } from '@/entities/live-overview';
import { usePluginStore } from '@/stores/plugin.store';
import { BoardCard, BoardEmpty, boardBadgeClass } from './BoardCard';

const toneClasses: Record<LiveBoardStatusItem['tone'], string> = {
  default: 'text-foreground',
  muted: 'text-muted-foreground',
  primary: 'text-primary bg-primary/12',
  amber: 'text-amber bg-amber/12',
  destructive: 'text-destructive bg-destructive/12',
};

export function PluginStatusCard({
  items,
  workspaceRoot,
  sessionId,
  embedded = false,
  overlay = false,
}: {
  items: readonly LiveBoardStatusItem[];
  workspaceRoot: string;
  sessionId?: string;
  embedded?: boolean;
  overlay?: boolean;
}) {
  const [error, setError] = useState('');
  const [open, setOpen] = useState(!overlay && items.length > 0);

  const primarySource = items[0]?.pluginLabel || items[0]?.pluginId;

  return (
    <BoardCard
      dataSlot="board-status-card"
      title="状态"
      embedded={embedded}
      overlay={overlay}
      collapsible
      open={open}
      onToggle={() => setOpen((prev) => !prev)}
      badge={primarySource ? <span className={boardBadgeClass}>{primarySource}</span> : null}
      aside={
        <span className="font-mono text-[11px] tabular-nums">
          {items.length > 0 ? `+${items.length}` : '0'}
        </span>
      }
    >
      {!items.length ? (
        <BoardEmpty>暂未接入外部状态插件，可在插件中心启用 GitHub 或部署状态扩展</BoardEmpty>
      ) : (
        <div className="flex flex-col divide-y divide-border/45">
          {items.map((item) => {
            const external =
              item.actionUrl && /^https?:\/\//i.test(item.actionUrl) ? item.actionUrl : undefined;
            const body = (
              <>
                <div className="min-w-0 flex-1 text-left">
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-foreground">{item.label}</span>
                    {item.value ? (
                      <span
                        title={item.value}
                        className={`shrink-0 rounded-sm px-1.5 py-0.5 text-[10.5px] font-medium ${toneClasses[item.tone]}`}
                      >
                        {item.value}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-0.5 flex min-w-0 items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span title={item.detail || undefined} className="min-w-0 flex-1 truncate">
                      {item.detail || item.pluginLabel || item.pluginId}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] opacity-75">
                      {item.pluginLabel || item.pluginId}
                    </span>
                  </div>
                </div>
              </>
            );

            const rowCls =
              'flex w-full min-w-0 items-start gap-2 rounded-lg px-2 py-2 text-xs transition-colors duration-150 hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-primary';
            const key = `${item.pluginId}:${item.id}`;

            if (external) {
              return (
                <a
                  key={key}
                  className={rowCls}
                  href={external}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {body}
                </a>
              );
            }
            if (!item.actionId) {
              return (
                <div key={key} className={rowCls}>
                  {body}
                </div>
              );
            }
            return (
              <button
                key={key}
                type="button"
                className={rowCls}
                onClick={async () => {
                  setError('');
                  try {
                    const result = await usePluginStore.getState().invokePluginAction({
                      pluginId: item.pluginId,
                      workspaceRoot,
                      sessionId,
                      actionId: item.actionId,
                    });
                    if (!result?.ok) setError(result?.errorMessage || '插件动作暂不可用');
                  } catch (cause) {
                    setError(cause instanceof Error ? cause.message : '插件动作执行失败');
                  }
                }}
              >
                {body}
              </button>
            );
          })}
        </div>
      )}
      {error ? (
        <p role="alert" className="px-2 pt-1 text-xs text-destructive">
          <ErrorMessage error={error} action="插件操作失败" />
        </p>
      ) : null}
    </BoardCard>
  );
}
