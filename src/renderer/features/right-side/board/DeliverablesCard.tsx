import { useState } from 'react';
import { AtSign, FileImage, FileText, Globe, Package } from 'lucide-react';
import type { LiveDeliverableItem } from '@/entities/live-overview';
import { insertFileReferenceIntoActiveComposer } from '@/features/composer/composerFileRef';
import { LinkHoverCard } from '@/features/link-preview/LinkHoverCard';
import { classifyLinkTarget } from '@/features/link-preview/linkRouter';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { BoardCard, boardActionClass } from './BoardCard';
import { BoardRecord, recordClass } from './BoardRecord';

const artifactIcons = { html_prototype: Globe, markdown_doc: FileText, image: FileImage, bundle: Package };

export function DeliverablesCard({ items, paneIdx, embedded = false, overlay = false }: {
  items: readonly LiveDeliverableItem[];
  paneIdx: 0 | 1;
  embedded?: boolean;
  overlay?: boolean;
}) {
  const { t } = useAppTranslation('rightSide');
  const [open, setOpen] = useState(true);
  if (!items.length) return null;

  return (
    <BoardCard dataSlot="board-deliverables-card" title={t('board.deliverables.title')} icon={Package} embedded={embedded} overlay={overlay}
      collapsible open={open} onToggle={() => setOpen(!open)} aside={items.length}>
      {items.map((item) => {
        const Icon = artifactIcons[item.kind];
        const openFile = () => useWorkspaceStore.getState().openRightSideForFile(item.relativePath, paneIdx);
        const href = `./${item.relativePath}`;
        return (
          <div key={item.id} className="flex min-w-0 items-center">
            <LinkHoverCard href={href} route={classifyLinkTarget(href)} defaultSide="left" bareTrigger
              triggerWrapperClassName="min-w-0 flex-1" className={`${recordClass} flex-1`}
              onOpenInRightSide={openFile} onLinkClick={(event) => { event.preventDefault(); openFile(); }}>
              <BoardRecord icon={<Icon size={15} />} title={item.title} subtitle={item.relativePath}
                tail={[item.sizeLabel, item.createdAtLabel].filter(Boolean).join(' · ')} />
            </LinkHoverCard>
            <button type="button" aria-label={t('board.deliverables.quoteAria', { title: item.title })} className={`${boardActionClass} shrink-0 hover:text-primary`}
              onClick={() => {
                insertFileReferenceIntoActiveComposer({
                  filePath: item.relativePath,
                  displayName: item.title,
                });
              }}>
              <AtSign size={13} aria-hidden />
            </button>
          </div>
        );
      })}
    </BoardCard>
  );
}
