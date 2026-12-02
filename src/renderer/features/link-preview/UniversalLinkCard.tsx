import * as React from 'react';
import {
  FileText,
  GitMerge,
  GitPullRequest,
  Globe,
  Hash,
  Layers,
  Link2,
  Puzzle,
  Sparkles,
} from 'lucide-react';
import type {
  LinkCardBadgeData,
  LinkCardData,
  LinkCardFieldData,
  LinkCardToneKind,
  PreviewLinkSourceKind,
} from '@shared/types/index';
import { cn } from '@/lib/utils';

export interface UniversalLinkCardProps {
  readonly card: LinkCardData;
  readonly source?: PreviewLinkSourceKind;
  readonly pluginId?: string;
  /** Read-only embedded mode (e.g. inside LinkContextMenu header). */
  readonly inert?: boolean;
  readonly className?: string;
}

export interface LinkCardToneTokens {
  readonly color: string;
  readonly backgroundColor: string;
  readonly borderColor: string;
}

/**
 * Strictly maps LinkCard semantic tones onto VerdorDesktop's Biyori / Ink Bamboo
 * CSS custom properties (`--primary`, `--verdor-amber`, `--destructive`, `--muted`).
 */
export function getLinkCardToneStyle(tone: LinkCardToneKind): LinkCardToneTokens {
  switch (tone) {
    case 'primary':
      return {
        color: 'var(--primary)',
        backgroundColor: 'color-mix(in srgb, var(--primary) 13%, transparent)',
        borderColor: 'color-mix(in srgb, var(--primary) 34%, transparent)',
      };
    case 'amber':
      return {
        color: 'var(--verdor-amber)',
        backgroundColor: 'color-mix(in srgb, var(--verdor-amber) 14%, transparent)',
        borderColor: 'color-mix(in srgb, var(--verdor-amber) 38%, transparent)',
      };
    case 'destructive':
      return {
        color: 'var(--destructive)',
        backgroundColor: 'color-mix(in srgb, var(--destructive) 12%, transparent)',
        borderColor: 'color-mix(in srgb, var(--destructive) 36%, transparent)',
      };
    case 'muted':
      return {
        color: 'var(--muted-foreground)',
        backgroundColor: 'var(--muted)',
        borderColor: 'var(--border)',
      };
    case 'default':
    default:
      return {
        color: 'var(--foreground)',
        backgroundColor: 'var(--secondary)',
        borderColor: 'var(--border)',
      };
  }
}

function renderSourceIcon(source?: PreviewLinkSourceKind, iconHint?: string): React.ReactNode {
  const cls = 'size-3.5 shrink-0 text-muted-foreground';
  if (iconHint === 'git-pull-request') return <GitPullRequest className={cls} strokeWidth={1.75} />;
  if (iconHint === 'git-merge') return <GitMerge className={cls} strokeWidth={1.75} />;
  if (iconHint === 'file') return <FileText className={cls} strokeWidth={1.75} />;
  if (iconHint === 'artifact') return <Layers className={cls} strokeWidth={1.75} />;
  if (iconHint === 'hash') return <Hash className={cls} strokeWidth={1.75} />;

  switch (source) {
    case 'plugin':
      return <Puzzle className={cls} strokeWidth={1.75} />;
    case 'builtin':
      return <Sparkles className={cls} strokeWidth={1.75} />;
    case 'web_og':
      return <Globe className={cls} strokeWidth={1.75} />;
    default:
      return <Link2 className={cls} strokeWidth={1.75} />;
  }
}

function ToneBadge({ badge }: { readonly badge: LinkCardBadgeData }) {
  const toneStyle = getLinkCardToneStyle(badge.tone);
  return (
    <span
      data-slot="link-card-badge"
      data-tone={badge.tone}
      style={toneStyle}
      className="inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-tight"
    >
      <span className="truncate">{badge.text}</span>
    </span>
  );
}

function InlineFieldsRow({ fields }: { readonly fields: readonly LinkCardFieldData[] }) {
  if (fields.length === 0) return null;
  return (
    <div
      data-slot="link-card-fields"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted-foreground"
    >
      {fields.map((field, idx) => (
        <span key={`${field.label}-${idx}`} className="inline-flex min-w-0 items-center gap-1">
          {field.label ? <span className="shrink-0 text-muted-foreground/80">{field.label}</span> : null}
          {field.value ? (
            <span
              className={cn(
                'truncate text-foreground/90',
                field.mono ? 'font-mono text-[11px] tabular' : '',
              )}
            >
              {field.value}
            </span>
          ) : null}
        </span>
      ))}
    </div>
  );
}

function CardFooter({
  card,
  pluginId,
}: {
  readonly card: LinkCardData;
  readonly pluginId?: string;
}) {
  if (!card.footerText && !card.footerIconDataUrl && !pluginId) {
    return null;
  }
  return (
    <div
      data-slot="link-card-footer"
      className="flex items-center justify-between gap-2 border-t border-border/70 px-3 py-2 text-[11.5px] text-muted-foreground"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        {card.footerIconDataUrl ? (
          <img
            src={card.footerIconDataUrl}
            alt=""
            className="size-3.5 shrink-0 rounded-sm object-cover"
            referrerPolicy="no-referrer"
            draggable={false}
          />
        ) : null}
        <span className="truncate">{card.footerText || card.label}</span>
      </div>
      {pluginId ? (
        <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground/70">
          {pluginId}
        </span>
      ) : null}
    </div>
  );
}

function TopMetaBar({
  label,
  end,
  source,
  leadingBadge,
}: {
  readonly label: string;
  readonly end: string;
  readonly source?: PreviewLinkSourceKind;
  readonly leadingBadge?: LinkCardBadgeData;
}) {
  if (!label && !end && !leadingBadge) return null;
  return (
    <div className="flex items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
      <div className="flex min-w-0 items-center gap-1.5">
        {leadingBadge ? (
          <ToneBadge badge={leadingBadge} />
        ) : (
          renderSourceIcon(source)
        )}
        {label ? <span className="truncate font-medium text-muted-foreground">{label}</span> : null}
      </div>
      {end ? (
        <span className="shrink-0 font-mono text-[11px] text-muted-foreground/80 tabular">
          {end}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Unified 5-template `LinkCard` renderer (`summary` / `reference` / `media-row` /
 * `media-banner` / `grid`) adhering to design/0015 §2 and VerdorDesktop dual-theme tokens.
 */
export const UniversalLinkCard = React.memo(function UniversalLinkCard({
  card,
  source,
  pluginId,
  inert = false,
  className,
}: UniversalLinkCardProps) {
  const effectiveTemplate =
    (card.template === 'media-row' || card.template === 'media-banner') && !card.mediaDataUrl
      ? 'summary'
      : card.template;

  return (
    <div
      data-slot="universal-link-card"
      data-template={effectiveTemplate}
      data-inert={inert ? 'true' : undefined}
      inert={inert || undefined}
      className={cn(
        'w-[min(340px,calc(100vw-24px))] max-w-[340px] overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-[var(--shadow-menu)]',
        inert && 'pointer-events-none select-none',
        className,
      )}
    >
      {effectiveTemplate === 'media-banner' && card.mediaDataUrl ? (
        <div>
          <div className="aspect-video w-full overflow-hidden border-b border-border/70 bg-muted/40">
            <img
              src={card.mediaDataUrl}
              alt={card.title || card.label || ''}
              className="h-full w-full object-cover"
              referrerPolicy="no-referrer"
              draggable={false}
            />
          </div>
          <div className="space-y-1.5 p-3">
            <TopMetaBar label={card.label} end={card.end} source={source} />
            {card.title ? (
              <div className="line-clamp-2 text-[13.5px] font-medium leading-[1.4] text-foreground">
                {card.title}
              </div>
            ) : null}
            {card.subtitle ? (
              <div className="line-clamp-1 text-[12px] text-muted-foreground">{card.subtitle}</div>
            ) : null}
            {card.body ? (
              <p className="line-clamp-3 text-[12.5px] leading-[1.5] text-muted-foreground">
                {card.body}
              </p>
            ) : null}
            {card.badges.length > 0 ? (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {card.badges.map((badge, idx) => (
                  <ToneBadge key={`${badge.text}-${idx}`} badge={badge} />
                ))}
              </div>
            ) : null}
            <InlineFieldsRow fields={card.fields} />
          </div>
          <CardFooter card={card} pluginId={pluginId} />
        </div>
      ) : effectiveTemplate === 'media-row' && card.mediaDataUrl ? (
        <div>
          <div className="flex items-start gap-3 p-3">
            <div className="min-w-0 flex-1 space-y-1">
              <TopMetaBar label={card.label} end={card.end} source={source} />
              {card.title ? (
                <div className="line-clamp-2 text-[13.5px] font-medium leading-[1.4] text-foreground">
                  {card.title}
                </div>
              ) : null}
              {card.subtitle ? (
                <div className="line-clamp-1 text-[12px] text-muted-foreground">
                  {card.subtitle}
                </div>
              ) : null}
              {card.body ? (
                <p className="line-clamp-3 text-[12px] leading-[1.5] text-muted-foreground">
                  {card.body}
                </p>
              ) : null}
            </div>
            <img
              src={card.mediaDataUrl}
              alt={card.title || card.label || ''}
              className="size-[68px] shrink-0 rounded-lg border border-border/70 bg-muted/40 object-cover"
              referrerPolicy="no-referrer"
              draggable={false}
            />
          </div>
          {card.fields.length > 0 ? (
            <div className="px-3 pb-2.5">
              <InlineFieldsRow fields={card.fields} />
            </div>
          ) : null}
          <CardFooter card={card} pluginId={pluginId} />
        </div>
      ) : effectiveTemplate === 'reference' ? (
        <div>
          <div className="space-y-2 p-3">
            <TopMetaBar
              label={card.label}
              end={card.end}
              source={source}
              leadingBadge={card.badges[0]}
            />
            {card.title ? (
              <div className="line-clamp-2 text-[13.5px] font-medium leading-[1.4] text-foreground">
                {card.title}
              </div>
            ) : null}
            {card.subtitle ? (
              <div className="line-clamp-1 text-[12px] text-muted-foreground">{card.subtitle}</div>
            ) : null}
            {card.body ? (
              <p className="line-clamp-2 text-[12px] leading-[1.5] text-muted-foreground">
                {card.body}
              </p>
            ) : null}
            {card.badges.length > 1 ? (
              <div className="flex flex-wrap gap-1">
                {card.badges.slice(1).map((badge, idx) => (
                  <ToneBadge key={`${badge.text}-${idx}`} badge={badge} />
                ))}
              </div>
            ) : null}
            <InlineFieldsRow fields={card.fields} />
          </div>
          <CardFooter card={card} pluginId={pluginId} />
        </div>
      ) : effectiveTemplate === 'grid' ? (
        <div>
          <div className="space-y-2 p-3">
            <TopMetaBar
              label={card.label}
              end={card.end}
              source={source}
              leadingBadge={card.badges[0]}
            />
            {card.title ? (
              <div className="line-clamp-2 text-[13.5px] font-medium leading-[1.4] text-foreground">
                {card.title}
              </div>
            ) : null}
            {card.subtitle ? (
              <div className="line-clamp-1 text-[12px] text-muted-foreground">{card.subtitle}</div>
            ) : null}
            {card.fields.length > 0 ? (
              <div
                data-slot="link-card-grid"
                className="grid grid-cols-2 gap-1.5 pt-0.5"
              >
                {card.fields.map((field, idx) => (
                  <div
                    key={`${field.label}-${idx}`}
                    className="rounded-lg border border-border/70 bg-muted/45 px-2.5 py-1.5"
                  >
                    <div className="truncate text-[10.5px] text-muted-foreground">
                      {field.label}
                    </div>
                    <div
                      className={cn(
                        'mt-0.5 truncate text-[12.5px] font-medium text-foreground',
                        field.mono !== false ? 'font-mono tabular' : '',
                      )}
                    >
                      {field.value}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
            {card.badges.length > 1 ? (
              <div className="flex flex-wrap gap-1">
                {card.badges.slice(1).map((badge, idx) => (
                  <ToneBadge key={`${badge.text}-${idx}`} badge={badge} />
                ))}
              </div>
            ) : null}
          </div>
          <CardFooter card={card} pluginId={pluginId} />
        </div>
      ) : (
        /* Default: `summary` template */
        <div>
          <div className="space-y-1.5 p-3">
            <TopMetaBar label={card.label} end={card.end} source={source} />
            {card.title ? (
              <div className="line-clamp-2 text-[13.5px] font-medium leading-[1.4] text-foreground">
                {card.title}
              </div>
            ) : null}
            {card.subtitle ? (
              <div className="line-clamp-1 text-[12px] text-muted-foreground">{card.subtitle}</div>
            ) : null}
            {card.body ? (
              <p className="line-clamp-3 text-[12.5px] leading-[1.55] text-muted-foreground">
                {card.body}
              </p>
            ) : null}
            {card.badges.length > 0 ? (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {card.badges.map((badge, idx) => (
                  <ToneBadge key={`${badge.text}-${idx}`} badge={badge} />
                ))}
              </div>
            ) : null}
            <InlineFieldsRow fields={card.fields} />
          </div>
          <CardFooter card={card} pluginId={pluginId} />
        </div>
      )}
    </div>
  );
});
