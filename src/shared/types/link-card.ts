import type { LinkCard__Output } from '../gen/zephyr/core/v1/LinkCard';
import type { LinkCardBadge__Output } from '../gen/zephyr/core/v1/LinkCardBadge';
import type { LinkCardField__Output } from '../gen/zephyr/core/v1/LinkCardField';
import type { LinkCardTemplate__Output } from '../gen/zephyr/core/v1/LinkCardTemplate';
import type { LinkCardTone__Output } from '../gen/zephyr/core/v1/LinkCardTone';
import type { PreviewLinkRequest } from '../gen/zephyr/core/v1/PreviewLinkRequest';
import type { PreviewLinkResponse__Output } from '../gen/zephyr/core/v1/PreviewLinkResponse';
import type { PreviewLinkSource__Output } from '../gen/zephyr/core/v1/PreviewLinkSource';

export type {
  LinkCard__Output,
  LinkCardBadge__Output,
  LinkCardField__Output,
  LinkCardTemplate__Output,
  LinkCardTone__Output,
  PreviewLinkRequest,
  PreviewLinkResponse__Output,
  PreviewLinkSource__Output,
};

export type LinkCardTemplateKind =
  | 'summary'
  | 'reference'
  | 'media-row'
  | 'media-banner'
  | 'grid';

export type LinkCardToneKind = 'default' | 'primary' | 'muted' | 'destructive' | 'amber';

export type PreviewLinkSourceKind = 'plugin' | 'builtin' | 'web_og' | 'unspecified';

export interface LinkCardBadgeData {
  readonly text: string;
  readonly tone: LinkCardToneKind;
  readonly icon?: string;
}

export interface LinkCardFieldData {
  readonly label: string;
  readonly value: string;
  readonly mono?: boolean;
}

export interface LinkCardData {
  readonly template: LinkCardTemplateKind;
  readonly label: string;
  readonly end: string;
  readonly title: string;
  readonly subtitle: string;
  readonly body: string;
  readonly badges: readonly LinkCardBadgeData[];
  readonly fields: readonly LinkCardFieldData[];
  readonly mediaDataUrl?: string;
  readonly mediaWidth?: number;
  readonly mediaHeight?: number;
  readonly footerText: string;
  readonly footerIconDataUrl?: string;
  readonly canonicalUrl?: string;
}

export interface PreviewLinkInput {
  readonly url: string;
  readonly workspaceId?: string;
  readonly locale?: string;
}

export interface PreviewLinkResult {
  readonly ok: boolean;
  readonly source: PreviewLinkSourceKind;
  readonly pluginId?: string;
  readonly card: LinkCardData | null;
  readonly failureReason?: string;
  /** True when the remote Daemon lacks PluginService.PreviewLink (UNIMPLEMENTED). */
  readonly unimplemented?: boolean;
}

/** Pure declarative URL matching rule registered by enabled plugins (zero process wakeup). */
export interface PluginLinkPatternRule {
  readonly pluginId: string;
  readonly ruleId: string;
  readonly patterns: readonly string[];
  readonly icon?: string;
}

/** Mandatory field truncation & count caps from design/0015. */
export const LINK_CARD_LIMITS = Object.freeze({
  urlMaxLen: 2048,
  labelMaxLen: 60,
  endMaxLen: 40,
  titleMaxLen: 200,
  subtitleMaxLen: 300,
  bodyMaxLen: 400,
  footerTextMaxLen: 80,
  failureReasonMaxLen: 300,
  maxBadges: 4,
  maxFields: 4,
});

function truncateText(value: string | undefined | null, maxLen: number): string {
  if (!value) return '';
  const trimmed = value.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

function isSafeDataImageUrl(value: string | undefined | null): boolean {
  if (!value) return false;
  return /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(value.trim());
}

export function normalizeLinkCardTemplate(
  raw: string | number | undefined | null,
): LinkCardTemplateKind {
  switch (raw) {
    case 'reference':
    case 'LINK_CARD_TEMPLATE_REFERENCE':
    case 2:
      return 'reference';
    case 'media-row':
    case 'media_row':
    case 'LINK_CARD_TEMPLATE_MEDIA_ROW':
    case 3:
      return 'media-row';
    case 'media-banner':
    case 'media_banner':
    case 'LINK_CARD_TEMPLATE_MEDIA_BANNER':
    case 4:
      return 'media-banner';
    case 'grid':
    case 'LINK_CARD_TEMPLATE_GRID':
    case 5:
      return 'grid';
    case 'summary':
    case 'LINK_CARD_TEMPLATE_SUMMARY':
    case 1:
    default:
      return 'summary';
  }
}

export function normalizeLinkCardTone(raw: string | number | undefined | null): LinkCardToneKind {
  switch (raw) {
    case 'primary':
    case 'LINK_CARD_TONE_PRIMARY':
    case 2:
      return 'primary';
    case 'muted':
    case 'LINK_CARD_TONE_MUTED':
    case 3:
      return 'muted';
    case 'destructive':
    case 'LINK_CARD_TONE_DESTRUCTIVE':
    case 4:
      return 'destructive';
    case 'amber':
    case 'LINK_CARD_TONE_AMBER':
    case 5:
      return 'amber';
    case 'default':
    case 'LINK_CARD_TONE_DEFAULT':
    case 1:
    default:
      return 'default';
  }
}

export function normalizePreviewLinkSource(
  raw: string | number | undefined | null,
): PreviewLinkSourceKind {
  switch (raw) {
    case 'plugin':
    case 'PREVIEW_LINK_SOURCE_PLUGIN':
    case 1:
      return 'plugin';
    case 'builtin':
    case 'PREVIEW_LINK_SOURCE_BUILTIN':
    case 2:
      return 'builtin';
    case 'web_og':
    case 'PREVIEW_LINK_SOURCE_WEB_OG':
    case 3:
      return 'web_og';
    default:
      return 'unspecified';
  }
}

export function normalizeProtoLinkCard(
  raw: Partial<LinkCard__Output> | null | undefined,
): LinkCardData | null {
  if (!raw) return null;

  const mediaDataUrl = isSafeDataImageUrl(raw.mediaDataUrl) ? raw.mediaDataUrl!.trim() : undefined;
  const footerIconDataUrl = isSafeDataImageUrl(raw.footerIconDataUrl)
    ? raw.footerIconDataUrl!.trim()
    : undefined;

  let template = normalizeLinkCardTemplate(raw.template);
  // Gracefully downgrade media templates to summary if image was stripped/invalid
  if ((template === 'media-row' || template === 'media-banner') && !mediaDataUrl) {
    template = 'summary';
  }

  const badges: LinkCardBadgeData[] = Array.isArray(raw.badges)
    ? raw.badges
        .slice(0, LINK_CARD_LIMITS.maxBadges)
        .map((badge) => ({
          text: truncateText(badge.text, 40),
          tone: normalizeLinkCardTone(badge.tone),
          ...(badge.icon ? { icon: badge.icon.trim() } : {}),
        }))
        .filter((badge) => badge.text.length > 0)
    : [];

  const fields: LinkCardFieldData[] = Array.isArray(raw.fields)
    ? raw.fields
        .slice(0, LINK_CARD_LIMITS.maxFields)
        .map((field) => ({
          label: truncateText(field.label, 40),
          value: truncateText(field.value, 80),
          mono: Boolean(field.mono),
        }))
        .filter((field) => field.label.length > 0 || field.value.length > 0)
    : [];

  return {
    template,
    label: truncateText(raw.label, LINK_CARD_LIMITS.labelMaxLen),
    end: truncateText(raw.end, LINK_CARD_LIMITS.endMaxLen),
    title: truncateText(raw.title, LINK_CARD_LIMITS.titleMaxLen),
    subtitle: truncateText(raw.subtitle, LINK_CARD_LIMITS.subtitleMaxLen),
    body: truncateText(raw.body, LINK_CARD_LIMITS.bodyMaxLen),
    badges,
    fields,
    ...(mediaDataUrl ? { mediaDataUrl } : {}),
    ...(typeof raw.mediaWidth === 'number' && raw.mediaWidth > 0 ? { mediaWidth: raw.mediaWidth } : {}),
    ...(typeof raw.mediaHeight === 'number' && raw.mediaHeight > 0
      ? { mediaHeight: raw.mediaHeight }
      : {}),
    footerText: truncateText(raw.footerText, LINK_CARD_LIMITS.footerTextMaxLen),
    ...(footerIconDataUrl ? { footerIconDataUrl } : {}),
    ...(raw.canonicalUrl ? { canonicalUrl: raw.canonicalUrl.trim() } : {}),
  };
}

export function normalizePreviewLinkResponse(
  raw: Partial<PreviewLinkResponse__Output> | null | undefined,
): PreviewLinkResult {
  if (!raw) {
    return {
      ok: false,
      source: 'unspecified',
      card: null,
      failureReason: 'Empty preview response',
    };
  }
  const card = normalizeProtoLinkCard(raw.card);
  const ok = Boolean(raw.ok) && card !== null;
  return {
    ok,
    source: normalizePreviewLinkSource(raw.source),
    ...(raw.pluginId ? { pluginId: raw.pluginId.trim() } : {}),
    card,
    ...(raw.failureReason
      ? { failureReason: truncateText(raw.failureReason, LINK_CARD_LIMITS.failureReasonMaxLen) }
      : {}),
  };
}
