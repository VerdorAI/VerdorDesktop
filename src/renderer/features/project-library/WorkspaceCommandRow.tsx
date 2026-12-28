/**
 * `[Renderer]` 项目选择浮层中的单条虚拟工作区预设行组件（支持成员展开预览与一键批量挂载，对应 `design/0051`、`design/0057`）。
 */

import * as React from 'react';
import { ChevronRight } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import type { workspaceRows } from './workspaceSelection';

// ==============================
// 私有属性类型定义
// ==============================

interface WorkspaceCommandRowProps {
  row: ReturnType<typeof workspaceRows>[number];
  focused: boolean;
  disabled: boolean;
  onHover: () => void;
  onAction: () => void;
}

// ==============================
// 导出工作区命令选项行组件
// ==============================

/** 成员预览与加入分开，避免检查项目时误改本次选择。 */
export function WorkspaceCommandRow({ row, focused, disabled, onHover, onAction }: WorkspaceCommandRowProps) {
  const { t } = useAppTranslation('projects');
  const [expanded, setExpanded] = React.useState(false);
  const { preset, summary, repair, count, members, hits } = row;
  const action = repair
    ? t('popover.wsRowRepair')
    : count
      ? t('popover.wsRowAddCount', { count })
      : t('popover.wsRowAdded');
  return (
    <div data-slot="workspace-row" data-focused={focused} onMouseEnter={onHover}
      className={cn('rounded-md px-2.5 py-1.5 tx-fast', focused ? 'bg-accent/80' : 'hover:bg-accent/65')}>
      <div className="flex items-center gap-2">
        <button type="button" aria-expanded={expanded} aria-label={t('popover.wsRowInspectAria', { name: preset.name })}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
          onClick={() => setExpanded((value) => !value)}>
          <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground', expanded && 'rotate-90')} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12.5px] font-medium text-foreground" title={preset.name}>{preset.name}</span>
            <span className={cn('block truncate text-[11px]', repair ? 'text-amber' : 'text-muted-foreground')}>{summary}</span>
          </span>
        </button>
        <button type="button" data-slot="workspace-action" aria-label={t('popover.wsRowActionAria', { name: preset.name, action })}
          disabled={disabled || (!repair && !count)} onClick={onAction}
          className="shrink-0 cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-emphasis hover:bg-emphasis/10 disabled:cursor-default disabled:text-muted-foreground">
          {action}
        </button>
      </div>
      {expanded || hits.length > 0 ? (
        <ul className="mt-1 space-y-1 pl-6 text-[11px] text-muted-foreground">
          {(expanded ? members : hits).map(({ id, repo, status, matches }) => (
            <li key={id} className="flex items-center gap-2">
              <span className={cn('min-w-0 flex-1 truncate', matches && 'text-foreground')} title={repo?.originRootPath}>
                {repo?.displayName ?? t('popover.wsRowOriginalProject')}{repo ? ` · ${repo.originRootPath}` : ''}
              </span>
              <span className="shrink-0">{status}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
