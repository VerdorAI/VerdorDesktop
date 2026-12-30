/**
 * `[Renderer]` 实况看板「产物」分组卡片组件（`design/0071`）。
 *
 * @remarks
 * 仅展示当前会话正式创建/更新/导入的 Artifact 产物（不再把普通文件写入误登记为产物）：
 * - 正式产物条目（含 `artifactId`）：展示自然类型图标、标题、版本徽标与日期，点击直达右侧「产物」工作台
 *   并展开该产物的详情 Sheet；若该产物从工作区导入且关联了相对路径，额外保留 `@` 引用工作区文件入口；
 * - 无 `artifactId` 的遗留文件条目仅作既有组件单测兼容回退。
 */

import { useState } from 'react';
import { AtSign, FileImage, FileText, Globe, Layers, Package, Puzzle } from 'lucide-react';
import type { ArtifactTypeDescriptorDto } from '@shared/types/artifact';
import type { LiveDeliverableItem } from '@/entities/live-overview';
import { insertFileReferenceIntoActiveComposer } from '@/features/composer/composerFileRef';
import { LinkHoverCard } from '@/features/link-preview/LinkHoverCard';
import { classifyLinkTarget } from '@/features/link-preview/linkRouter';
import { resolveArtifactTypeDisplayName } from '@/features/right-side/artifacts/ArtifactList';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useArtifactStore } from '@/stores/artifact.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { BoardCard, boardActionClass } from './BoardCard';
import { BoardRecord, recordClass } from './BoardRecord';

// ==============================
// 私有图标映射辅助
// ==============================

const legacyFileIcons = {
  html_prototype: Globe,
  markdown_doc: FileText,
  image: FileImage,
  bundle: Package,
};

function renderArtifactIcon(typeName: string | undefined, kind: LiveDeliverableItem['kind']) {
  const clean = (typeName ?? '').trim().toLowerCase();
  if (clean === 'document') return <FileText size={15} />;
  if (clean === 'web') return <Globe size={15} />;
  if (clean) return <Puzzle size={15} />;
  if (kind === 'html_prototype') return <Globe size={15} />;
  if (kind === 'markdown_doc') return <FileText size={15} />;
  return <Layers size={15} />;
}

// ==============================
// 导出产物卡片组件
// ==============================

/**
 * `[Renderer]` 实况看板「产物」分组卡片。
 */
export function DeliverablesCard({
  items,
  typesCatalog,
  paneIdx,
  embedded = false,
  overlay = false,
  morphKey,
  syncPending = false,
}: {
  items: readonly LiveDeliverableItem[];
  typesCatalog?: readonly ArtifactTypeDescriptorDto[];
  paneIdx: 0 | 1;
  embedded?: boolean;
  overlay?: boolean;
  morphKey?: string;
  syncPending?: boolean;
}) {
  const { t } = useAppTranslation('rightSide');
  const resolvedTypesCatalog = typesCatalog ?? useArtifactStore.getState().typesCatalog;
  const [open, setOpen] = useState(true);
  if (!items.length) return null;

  const unreadCount = items.filter((item) =>
    Boolean(item.artifactId?.trim() && item.version && item.seenVersion !== undefined && item.version > item.seenVersion),
  ).length;

  return (
    <BoardCard
      dataSlot="board-deliverables-card"
      title={t('board.deliverables.title')}
      icon={Package}
      embedded={embedded}
      overlay={overlay}
      morphKey={morphKey}
      syncPending={syncPending}
      collapsible
      open={open}
      onToggle={() => setOpen(!open)}
      liveTone={unreadCount > 0 ? 'primary' : null}
      badge={
        unreadCount > 0 ? (
          <span className="text-[11px] font-medium text-emphasis">
            {t('board.deliverables.unreadCount', { count: unreadCount })}
          </span>
        ) : null
      }
      aside={items.length}
    >
      {items.map((item) => {
        const artifactId = item.artifactId?.trim() || '';
        if (artifactId) {
          const typeLabel = resolveArtifactTypeDisplayName(
            item.typeName ?? '',
            resolvedTypesCatalog,
            t,
          );
          const resolvedTitle = item.title || typeLabel;
          const versionBadge =
            item.version && item.version > 0
              ? t('artifacts.sessionCard.versionBadge', { version: item.version })
              : '';
          const hasUnread = Boolean(
            item.version &&
              item.seenVersion !== undefined &&
              item.version > item.seenVersion,
          );
          const linkedPath =
            item.relativePath &&
            !/^(?:\/|\\\\|[a-zA-Z]:[\\/])/.test(item.relativePath.trim())
              ? item.relativePath
              : '';
          const subtitle = linkedPath ? `${typeLabel} · ${linkedPath}` : typeLabel;

          const openArtifact = () => {
            const artifactStore = useArtifactStore.getState();
            const existing = artifactStore.artifactsById[artifactId];
            artifactStore.selectArtifact(artifactId, null);
            const seenTarget = Math.max(item.version ?? 0, existing?.headVersion ?? 0);
            if (seenTarget > 0) {
              void artifactStore.markArtifactSeen(artifactId, seenTarget);
            }
            const ui = useUiStore.getState();
            ui.openModuleInPane(paneIdx, 'artifacts');
            ui.selectItemForSheet(paneIdx, artifactId);
          };

          return (
            <div key={item.id} className="group/deliverable flex min-w-0 items-center">
              <button
                type="button"
                data-slot="board-deliverable-artifact"
                data-artifact-id={artifactId}
                aria-label={t('artifacts.sessionCard.openAria', { title: resolvedTitle })}
                onClick={openArtifact}
                className={`${recordClass} flex-1 cursor-pointer`}
              >
                <BoardRecord
                  icon={renderArtifactIcon(item.typeName, item.kind)}
                  title={resolvedTitle}
                  badge={
                    versionBadge || hasUnread ? (
                      <span className="inline-flex shrink-0 items-center gap-1">
                        {hasUnread ? (
                          <span
                            data-slot="board-deliverable-unread-dot"
                            aria-hidden="true"
                            className="size-1.5 rounded-full bg-primary"
                          />
                        ) : null}
                        {versionBadge ? (
                          <span
                            data-slot="board-deliverable-version"
                            className="rounded-sm bg-muted px-1.5 py-[1px] font-mono text-[10.5px] leading-[17px] text-muted-foreground tabular-nums"
                          >
                            {versionBadge}
                          </span>
                        ) : null}
                      </span>
                    ) : undefined
                  }
                  subtitle={subtitle}
                  tail={
                    item.createdAtLabel ? (
                      <span className="shrink-0 font-mono text-[11px] tabular-nums">
                        {item.createdAtLabel}
                      </span>
                    ) : undefined
                  }
                />
              </button>
              {linkedPath ? (
                <button
                  type="button"
                  aria-label={t('board.deliverables.quoteAria', { title: resolvedTitle })}
                  className={`${boardActionClass} shrink-0 opacity-65 group-hover/deliverable:opacity-100 focus-visible:opacity-100 hover:text-emphasis`}
                  onClick={() => {
                    insertFileReferenceIntoActiveComposer({
                      filePath: linkedPath,
                      displayName: resolvedTitle,
                    });
                  }}
                >
                  <AtSign size={13} aria-hidden />
                </button>
              ) : null}
            </div>
          );
        }

        const Icon = legacyFileIcons[item.kind];
        const openFile = () => useWorkspaceStore.getState().openRightSideForFile(item.relativePath, paneIdx);
        const href = `./${item.relativePath}`;
        return (
          <div key={item.id} className="flex min-w-0 items-center">
            <LinkHoverCard
              href={href}
              route={classifyLinkTarget(href)}
              defaultSide="left"
              bareTrigger
              triggerWrapperClassName="min-w-0 flex-1"
              className={`${recordClass} flex-1`}
              onOpenInRightSide={openFile}
              onLinkClick={(event) => { event.preventDefault(); openFile(); }}
            >
              <BoardRecord
                icon={<Icon size={15} />}
                title={item.title}
                subtitle={item.relativePath}
                tail={[item.sizeLabel, item.createdAtLabel].filter(Boolean).join(' · ')}
              />
            </LinkHoverCard>
            <button
              type="button"
              aria-label={t('board.deliverables.quoteAria', { title: item.title })}
              className={`${boardActionClass} shrink-0 hover:text-emphasis`}
              onClick={() => {
                insertFileReferenceIntoActiveComposer({
                  filePath: item.relativePath,
                  displayName: item.title,
                });
              }}
            >
              <AtSign size={13} aria-hidden />
            </button>
          </div>
        );
      })}
    </BoardCard>
  );
}
