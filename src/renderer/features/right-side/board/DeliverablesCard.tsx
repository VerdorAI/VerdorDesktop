import { useState } from 'react';
import { AtSign, FileImage, FileText, Globe, Package } from 'lucide-react';
import type { LiveDeliverableItem } from '@/entities/live-overview';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { BoardCard, BoardEmpty } from './BoardCard';

const artifactIcons = {
  html_prototype: Globe,
  markdown_doc: FileText,
  image: FileImage,
  bundle: Package,
};

export function DeliverablesCard({
  items,
  paneIdx,
  embedded = false,
  overlay = false,
}: {
  items: readonly LiveDeliverableItem[];
  paneIdx: 0 | 1;
  embedded?: boolean;
  overlay?: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <BoardCard
      dataSlot="board-deliverables-card"
      title="产物"
      embedded={embedded}
      overlay={overlay}
      collapsible
      open={open}
      onToggle={() => setOpen((prev) => !prev)}
      aside={<span className="font-mono text-[11px] tabular-nums">{items.length}</span>}
    >
      {!items.length ? (
        <BoardEmpty>当前会话暂无生成的原型、文档或导出产物</BoardEmpty>
      ) : (
        <div className="flex flex-col divide-y divide-border/45">
          {items.map((item) => {
            const Icon = artifactIcons[item.kind];
            return (
              <div
                key={item.id}
                className="flex min-w-0 items-center justify-between gap-2 rounded-lg px-2 py-2 transition-colors duration-150 hover:bg-accent/40"
              >
                <button
                  type="button"
                  title={item.relativePath}
                  onClick={() => useWorkspaceStore.getState().openRightSideForFile(item.relativePath, paneIdx)}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <Icon className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-xs font-medium text-foreground">{item.title}</div>
                    {item.createdAtLabel ? (
                      <div className="truncate text-[10.5px] text-muted-foreground">{item.createdAtLabel}</div>
                    ) : null}
                  </div>
                </button>

                <button
                  type="button"
                  title={`引用 ${item.title} 到对话输入舱`}
                  aria-label={`引用 ${item.title}`}
                  onClick={() =>
                    useWorkspaceStore.getState().enqueueComposerQuote({
                      filePath: item.relativePath,
                      label: item.title,
                      kind: 'file',
                    })
                  }
                  className="inline-flex h-6 shrink-0 items-center justify-center rounded-md border border-border bg-background/70 px-1.5 font-mono text-[10.5px] text-muted-foreground transition-colors duration-150 hover:border-primary/40 hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <AtSign className="size-3" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </BoardCard>
  );
}
