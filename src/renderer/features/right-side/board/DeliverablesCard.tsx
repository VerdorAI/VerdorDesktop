import { AtSign, FileImage, FileText, Globe, Package } from 'lucide-react';
import type { LiveDeliverableItem } from '@/entities/live-overview';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { BoardCard, BoardEmpty, boardActionClass, boardRowClass } from './BoardCard';

const artifactIcons = { html_prototype: Globe, markdown_doc: FileText, image: FileImage, bundle: Package };

export function DeliverablesCard({ items, paneIdx }: { items: readonly LiveDeliverableItem[]; paneIdx: 0 | 1 }) {
  return (
    <BoardCard icon={Package} title="产物">
      {!items.length && <BoardEmpty>暂无交付产物</BoardEmpty>}
      {items.map((item) => {
        const Icon = artifactIcons[item.kind];
        return (
          <div key={item.id} className={boardRowClass}>
            <button type="button" title={item.relativePath} className={`${boardActionClass} min-w-0 flex-1 justify-start text-foreground`}
              onClick={() => useWorkspaceStore.getState().openRightSideForFile(item.relativePath, paneIdx)}>
              <Icon className="size-3.5 shrink-0 text-primary" />
              <span className="truncate">{item.title}</span>
            </button>
            {item.createdAtLabel && <span className="shrink-0 text-[11px] text-muted-foreground">{item.createdAtLabel}</span>}
            <button type="button" className={boardActionClass} aria-label={`引用 ${item.title}`}
              onClick={() => useWorkspaceStore.getState().enqueueComposerQuote({
                filePath: item.relativePath, label: item.title, kind: 'file',
              })}><AtSign className="size-3.5" /></button>
          </div>
        );
      })}
    </BoardCard>
  );
}
