import * as React from 'react';
import { FileTypeColorIcon } from '@/components/icons';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { gitStatusLetter, isGitConflict } from './gitChanges';
import { getFileBasename, type EnrichedGitFile } from '../rightPaneUtils';

export function GitChangeRow({ file, active, onSelect, children, className, style, ...props }: {
  file: EnrichedGitFile;
  active: boolean;
  onSelect: (event: React.MouseEvent<HTMLButtonElement>) => void;
} & Omit<React.ComponentPropsWithRef<'div'>, 'onSelect'>) {
  const rowHeight = useUiStore((state) => state.resolvedFonts.fileTreeRowHeightPx);
  const conflict = isGitConflict(file.status);
  return (
    <div {...props} title={file.path} data-slot="git-file-row" style={{ height: rowHeight, ...style }} className={cn(
      'group flex items-center gap-0.5 px-2 text-xs hover:bg-accent/60',
      active && 'bg-accent', conflict && 'shadow-[inset_2px_0_var(--verdor-amber)]', className,
    )}>
      <button type="button" className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        aria-pressed={active} onClick={onSelect}>
        <FileTypeColorIcon filePath={file.path} size={14} className="shrink-0 grayscale" />
        <span data-slot="git-file-name" className="truncate font-mono text-[length:var(--code-font-size)]">{getFileBasename(file.path)}</span>
      </button>
      {children}
      <span data-slot="git-file-status" className={cn('w-4 shrink-0 text-center font-mono text-[length:var(--code-font-size)] text-muted-foreground', conflict && 'text-amber')}>
        {gitStatusLetter(file.status)}
      </span>
    </div>
  );
}

export function GitChangesEmptyState({ status }: { status: 'no-root' | 'non-repo' | 'loading' | 'filtered' | 'failed' | 'clean' }) {
  const text = {
    'no-root': '请先选择工作区',
    'non-repo': '当前目录不是 Git 仓库',
    loading: '正在读取变更…',
    filtered: '当前筛选没有匹配文件',
    failed: 'Git 状态不可用',
    clean: '暂无未提交变更',
  };
  return <p className="p-3 text-xs text-muted-foreground">{text[status]}</p>;
}
