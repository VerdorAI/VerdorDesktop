import * as React from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { workspaceRows } from './workspaceSelection';

interface WorkspaceCommandRowProps {
  row: ReturnType<typeof workspaceRows>[number];
  focused: boolean;
  disabled: boolean;
  onHover: () => void;
  onAction: () => void;
}

/** 成员预览与加入分开，避免检查项目时误改本次选择。 */
export function WorkspaceCommandRow({ row, focused, disabled, onHover, onAction }: WorkspaceCommandRowProps) {
  const [expanded, setExpanded] = React.useState(false);
  const { preset, summary, repair, count, members, hits } = row;
  const action = repair ? '去修复' : count ? `加入 ${count} 个` : '已加入';
  return (
    <div data-slot="workspace-row" data-focused={focused} onMouseEnter={onHover}
      className={cn('rounded-md px-2.5 py-1.5 tx-fast', focused ? 'bg-accent/80' : 'hover:bg-accent/65')}>
      <div className="flex items-center gap-2">
        <button type="button" aria-expanded={expanded} aria-label={`查看${preset.name}的项目`}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
          onClick={() => setExpanded((value) => !value)}>
          <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground', expanded && 'rotate-90')} />
          <span className="min-w-0">
            <span className="block truncate text-[12.5px] font-medium text-foreground" title={preset.name}>{preset.name}</span>
            <span className={cn('block text-[11px]', repair ? 'text-amber' : 'text-muted-foreground')}>{summary}</span>
          </span>
        </button>
        <button type="button" data-slot="workspace-action" aria-label={`${preset.name}：${action}`}
          disabled={disabled || (!repair && !count)} onClick={onAction}
          className="shrink-0 cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-primary hover:bg-primary/10 disabled:cursor-default disabled:text-muted-foreground">
          {action}
        </button>
      </div>
      {expanded || hits.length > 0 ? (
        <ul className="mt-1 space-y-1 pl-6 text-[11px] text-muted-foreground">
          {(expanded ? members : hits).map(({ id, repo, status, matches }) => (
            <li key={id} className="flex items-center gap-2">
              <span className={cn('min-w-0 flex-1 truncate', matches && 'text-foreground')} title={repo?.originRootPath}>
                {repo?.displayName ?? '原项目'}{repo ? ` · ${repo.originRootPath}` : ''}
              </span>
              <span className="shrink-0">{status}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
