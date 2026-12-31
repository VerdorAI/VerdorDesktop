/**
 * `[Renderer]` 插件讨论流正文 `@username` 提及（纯文本本人高亮 + 用户状态浮卡）与
 * `#xxx` / `owner/repo#xxx` 实体引用（直接复用对话 {@link InlineLabel} 与 {@link LinkHoverCard}）原语。
 *
 * @remarks
 * - `@username` 提及以原生行内文本呈现（`@me` 采用 `--verdor-amber` 粗体高亮，绝不做成胶囊/边框 Label），
 *   悬停通过 `@base-ui/react/preview-card` 展示用户状态与简介浮卡；
 * - `#xxx` / `owner/repo#xxx` 实体引用直接复用 `@/features/link-preview` 的 {@link InlineLabel} 与
 *   {@link LinkHoverCard}（内置 `UniversalLinkCard` `reference` 模板、右键菜单与物理拖拽），
 *   与对话消息区插件 Label 保持 100% 一致的视觉与交互；
 * - 零 `@radix-ui/*`、零硬编码 Hex、零 CSP 放宽（头像仅渲染经校验的 `data:image/(png|jpeg|webp)`）。
 */

import * as React from 'react';
import { PreviewCard as PreviewCardPrimitive } from '@base-ui/react/preview-card';
import {
  Building2,
  ExternalLink,
  Loader2,
  MapPin,
  Moon,
  Users,
} from 'lucide-react';
import type {
  InlineLabelIconTone,
  InlineLabelPresentation,
  LinkCardData,
  LinkCardToneKind,
} from '@shared/types/index';
import type { DraggableLabelChipPayload } from '@/components/label-drag';
import {
  InlineLabel,
  LinkHoverCard,
  type ClassifiedLinkTarget,
} from '@/features/link-preview';
import {
  parseThreadAnchorFromFragment,
  scheduleSduiThreadJump,
  type ParsedThreadUrlAnchor,
} from '@/features/plugins/sdui/primitives/threadJumpCoordinator';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatLocalizedDateString } from '@/lib/formatIntl';
import { cn } from '@/lib/utils';

// ==============================
// 导出实体引用与悬停浮卡上下文契约
// ==============================

/** `@username` 悬停浮卡展示信息。 */
export interface ResolvedEntityUserHoverInfo {
  readonly login: string;
  readonly name?: string;
  readonly avatarUrl?: string;
  readonly avatarDataUrl?: string;
  readonly bio?: string;
  readonly company?: string;
  readonly location?: string;
  readonly statusBusy?: boolean;
  readonly statusEmoji?: string;
  readonly statusMessage?: string;
  readonly publicRepos?: number;
  readonly followers?: number;
  readonly webUrl?: string;
  /** 是否已完成远端详情拉取（为 `false` 时表示仅来自页面种子数据，悬停时可按需补拉完整简介与状态）。 */
  readonly hydrated?: boolean;
}

/** `#xxx` / `owner/repo#xxx` 悬停浮卡展示信息。 */
export interface ResolvedEntityRefHoverInfo {
  readonly entityKind: 'pr' | 'issue';
  readonly repo: string;
  readonly number: number;
  readonly title: string;
  readonly state: 'open' | 'draft' | 'merged' | 'closed';
  readonly stateLabel?: string;
  readonly stateReason?: string;
  readonly author?: string;
  readonly authorAvatar?: string;
  readonly avatarDataUrl?: string;
  readonly createdAt?: string;
  readonly bodyExcerpt?: string;
  readonly additions?: number;
  readonly deletions?: number;
  readonly labels?: readonly { readonly name: string; readonly color?: string }[];
  readonly webUrl?: string;
  readonly openViewId?: string;
}

/** Markdown 实体引用解析与交互上下文。 */
export interface MarkdownEntityRefContextValue {
  /** 归属插件 ID（供复用 {@link LinkHoverCard} 与物理 Label 拖拽使用，零插件硬编码）。 */
  readonly pluginId?: string;
  readonly viewerLogin?: string;
  readonly defaultRepo?: string;
  readonly peekUser?: (login: string) => ResolvedEntityUserHoverInfo | null;
  readonly resolveUser?: (login: string) => Promise<ResolvedEntityUserHoverInfo | null>;
  readonly peekEntity?: (repo: string, number: number) => ResolvedEntityRefHoverInfo | null;
  readonly resolveEntity?: (repo: string, number: number) => Promise<ResolvedEntityRefHoverInfo | null>;
  /** 订阅实体引用悬停缓存的版本变化（用于实时同步 PR/Issue 状态与失效后 SWR 重拉）。 */
  readonly subscribeEntityCache?: (onStoreChange: () => void) => () => void;
  /** 读取实体引用悬停缓存当前版本号。 */
  readonly getEntityCacheVersion?: () => number;
  readonly onOpenEntity?: (info: {
    readonly repo: string;
    readonly number: number;
    readonly entityKind?: 'pr' | 'issue';
    readonly title?: string;
    readonly openViewId?: string;
  }) => void;
  readonly onOpenExternalUrl?: (url: string) => void;
}

/** 插件讨论流实体引用上下文；非插件讨论场景下为 `null`。 */
export const MarkdownEntityRefContext =
  React.createContext<MarkdownEntityRefContextValue | null>(null);

// ==============================
// 私有安全校验、语义图标推导与 LinkCard 适配辅助
// ==============================

const SAFE_AVATAR_DATA_URL_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i;

function MiniSafeAvatar({
  name,
  dataUrl,
}: {
  readonly name: string;
  readonly dataUrl?: string;
}) {
  const cleanName = name.replace(/^@/, '').trim() || '?';
  if (dataUrl && SAFE_AVATAR_DATA_URL_RE.test(dataUrl.trim())) {
    return (
      <img
        src={dataUrl.trim()}
        alt={cleanName}
        className="size-8 shrink-0 rounded-full border border-border/60 bg-muted object-cover"
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-border/70 bg-accent/80 font-mono text-[12px] font-semibold text-foreground/85 select-none"
    >
      {cleanName.charAt(0).toUpperCase()}
    </span>
  );
}

interface ParsedEntityTarget {
  readonly repo: string;
  readonly explicitRepo: string;
  readonly number: number;
  readonly anchor: ParsedThreadUrlAnchor | null;
}

const ENTITY_TARGET_RE =
  /^(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#([1-9]\d{0,7})(?:#([A-Za-z0-9_-]+))?$/;

function parseEntityTarget(rawTarget: string, defaultRepo?: string): ParsedEntityTarget | null {
  const m = ENTITY_TARGET_RE.exec(rawTarget.trim());
  if (!m) return null;
  const explicitRepo = (m[1] ?? '').trim();
  const num = Number.parseInt(m[2]!, 10);
  if (!Number.isFinite(num) || num <= 0) return null;
  const repo = explicitRepo || (defaultRepo ?? '').trim();
  const anchor = m[3] ? parseThreadAnchorFromFragment(m[3]) : null;
  return { repo, explicitRepo, number: num, anchor };
}

function resolveEntityInlineIconState(
  info: ResolvedEntityRefHoverInfo | null,
): { readonly leadingIcon: string; readonly leadingIconTone?: InlineLabelIconTone } {
  if (!info) {
    return { leadingIcon: 'link' };
  }
  if (info.entityKind === 'pr') {
    if (info.state === 'merged') {
      return { leadingIcon: 'git-merge', leadingIconTone: 'purple' };
    }
    if (info.state === 'closed') {
      return { leadingIcon: 'git-pull-request-closed', leadingIconTone: 'danger' };
    }
    if (info.state === 'draft') {
      return { leadingIcon: 'git-pull-request-draft', leadingIconTone: 'muted' };
    }
    return { leadingIcon: 'git-pull-request', leadingIconTone: 'success' };
  }
  if (info.state === 'closed') {
    if (info.stateReason === 'not_planned') {
      return { leadingIcon: 'circle-slash', leadingIconTone: 'muted' };
    }
    return { leadingIcon: 'circle-check', leadingIconTone: 'purple' };
  }
  return { leadingIcon: 'circle-dot', leadingIconTone: 'success' };
}

function mapEntityBadgeTone(info: ResolvedEntityRefHoverInfo): LinkCardToneKind {
  if (info.state === 'open') return 'primary';
  if (info.state === 'closed') {
    if (info.entityKind === 'pr') return 'destructive';
    return info.stateReason === 'not_planned' ? 'muted' : 'default';
  }
  if (info.state === 'merged') return 'default';
  return 'muted';
}

function extractUrlDisplayHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).host || 'github.com';
  } catch {
    return 'github.com';
  }
}

function mapEntityLabelTone(name: string, hexColor?: string): LinkCardToneKind {
  const lower = name.trim().toLowerCase();
  if (/bug|security|breaking|p0|critical/.test(lower)) return 'destructive';
  if (/wip|pending|review|perf|p1/.test(lower)) return 'amber';
  if (/feat|enhancement|approved|ready/.test(lower)) return 'primary';
  const clean = (hexColor ?? '').replace(/^#/, '').trim();
  if (/^[0-9a-f]{6}$/i.test(clean)) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    if (Math.max(r, g, b) - Math.min(r, g, b) < 32) return 'muted';
    if (r >= g && r >= b) return g > 140 && b < 110 ? 'amber' : 'destructive';
    if (g >= r && g >= b) return 'primary';
  }
  return 'default';
}

function buildEntityLinkCardData(
  info: ResolvedEntityRefHoverInfo,
  canonicalUrl: string,
  iconState: { readonly leadingIcon: string; readonly leadingIconTone?: InlineLabelIconTone },
  _labelsFieldTitle: string,
  locale: string,
): LinkCardData {
  const badges: LinkCardData['badges'][number][] = [
    {
      text: info.stateLabel || (info.entityKind === 'pr' ? 'PR' : 'Issue'),
      tone: mapEntityBadgeTone(info),
      icon: iconState.leadingIcon,
    },
  ];
  if (info.labels && info.labels.length > 0) {
    for (const lb of info.labels) {
      if (badges.length >= 4) break;
      const cleanName = lb.name.trim();
      if (!cleanName) continue;
      badges.push({
        text: cleanName,
        tone: mapEntityLabelTone(cleanName, lb.color),
      });
    }
  }
  const hasDiffStats =
    info.entityKind === 'pr' &&
    ((info.additions ?? 0) > 0 || (info.deletions ?? 0) > 0);
  const safeAvatarDataUrl =
    info.avatarDataUrl && SAFE_AVATAR_DATA_URL_RE.test(info.avatarDataUrl.trim())
      ? info.avatarDataUrl.trim()
      : undefined;

  return {
    template: 'reference',
    label: `${info.repo} · #${info.number}`,
    end: info.createdAt ? formatLocalizedDateString(info.createdAt, locale) : '',
    title: info.title,
    subtitle: '',
    body: '',
    badges,
    fields: [],
    footerText: '',
    canonicalUrl,
    ...(info.author
      ? {
          author: {
            name: `@${info.author.replace(/^@/, '')}`,
            ...(safeAvatarDataUrl ? { avatarDataUrl: safeAvatarDataUrl } : {}),
          },
        }
      : {}),
    ...(hasDiffStats
      ? {
          diffStats: {
            additions: Math.max(0, info.additions ?? 0),
            deletions: Math.max(0, info.deletions ?? 0),
          },
        }
      : {}),
    ...(info.openViewId ? { openViewId: info.openViewId, openSheet: true } : {}),
  };
}

// ==============================
// 私有 @用户提及与 #实体 Label 子组件
// ==============================

const MarkdownUserMentionChip = React.memo(function MarkdownUserMentionChip({
  target,
  label,
}: {
  readonly target: string;
  readonly label: string;
}) {
  const ctx = React.useContext(MarkdownEntityRefContext);
  const { t } = useAppTranslation('rightSide');
  const [open, setOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [userInfo, setUserInfo] = React.useState<ResolvedEntityUserHoverInfo | null>(null);
  const [failed, setFailed] = React.useState(false);

  const cleanLogin = target.replace(/^@/, '').trim();
  const isTeamMention = cleanLogin.includes('/');
  const isSelfMention = Boolean(
    !isTeamMention &&
      ctx?.viewerLogin &&
      cleanLogin.toLowerCase() === ctx.viewerLogin.toLowerCase(),
  );

  React.useEffect(() => {
    setUserInfo(null);
    setFailed(false);
  }, [cleanLogin]);

  React.useEffect(() => {
    if (!open || !ctx || !cleanLogin || isTeamMention) return;
    let cancelled = false;

    const seeded = ctx.peekUser?.(cleanLogin) ?? null;
    if (seeded) {
      setUserInfo(seeded);
      if (seeded.hydrated) return;
    }
    if (!ctx.resolveUser) return;
    setLoading(!seeded);
    setFailed(false);
    void ctx
      .resolveUser(cleanLogin)
      .then((res) => {
        if (cancelled) return;
        if (res) {
          setUserInfo(res);
          setFailed(false);
        } else if (!seeded) {
          setFailed(true);
        }
      })
      .catch(() => {
        if (!cancelled && !seeded) setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [cleanLogin, ctx, isTeamMention, open]);

  // 纯行内文本呈现（`@me` 直接文字琥珀高亮，绝不套边框或胶囊 Label）
  const triggerEl = (
    <span
      data-slot="sdui-user-mention"
      data-sdui-mention-login={cleanLogin}
      data-sdui-self-mention={isSelfMention ? 'true' : undefined}
      className={cn(
        'inline font-semibold underline-offset-2 tx-fast hover:underline',
        isSelfMention
          ? 'text-[var(--verdor-amber)]'
          : 'text-foreground/95 hover:text-emphasis',
        !isTeamMention && ctx?.resolveUser ? 'cursor-pointer' : 'cursor-default',
      )}
    >
      {label || `@${cleanLogin}`}
    </span>
  );

  if (isTeamMention || !ctx?.resolveUser) {
    return triggerEl;
  }

  const displayUser = userInfo ?? ctx.peekUser?.(cleanLogin) ?? null;
  const hasStatus = Boolean(
    displayUser &&
      (displayUser.statusBusy || displayUser.statusEmoji || displayUser.statusMessage),
  );

  return (
    <PreviewCardPrimitive.Root open={open} onOpenChange={setOpen}>
      <PreviewCardPrimitive.Trigger delay={240} closeDelay={140} render={triggerEl} />
      <PreviewCardPrimitive.Portal>
        <PreviewCardPrimitive.Positioner
          side="top"
          align="start"
          sideOffset={6}
          className="z-[var(--z-popover)]"
        >
          <PreviewCardPrimitive.Popup
            data-slot="sdui-user-hovercard"
            className="verdor-baseui-popup w-68 space-y-2 rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-lg select-none focus:outline-none"
          >
            {loading && !displayUser ? (
              <div className="flex items-center gap-2 py-1 text-[11.5px] text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" />
                <span>{t('sdui.hovercard.loading')}</span>
              </div>
            ) : displayUser ? (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <MiniSafeAvatar
                      name={displayUser.name || displayUser.login}
                      dataUrl={displayUser.avatarDataUrl}
                    />
                    <div className="min-w-0">
                      <div className="truncate text-[12.5px] font-semibold text-foreground">
                        {displayUser.name || displayUser.login}
                      </div>
                      <div className="truncate font-mono text-[11px] text-muted-foreground">
                        @{displayUser.login}
                      </div>
                    </div>
                  </div>
                  {displayUser.webUrl && ctx.onOpenExternalUrl ? (
                    <button
                      type="button"
                      title={t('sdui.hovercard.openInGitHub')}
                      aria-label={t('sdui.hovercard.openInGitHub')}
                      onClick={() => ctx.onOpenExternalUrl?.(displayUser.webUrl!)}
                      className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                    >
                      <ExternalLink className="size-3.5" strokeWidth={1.8} />
                    </button>
                  ) : null}
                </div>

                {hasStatus ? (
                  <div
                    data-slot="sdui-user-hovercard-status"
                    className="flex items-center gap-1.5 rounded-md border border-border/65 bg-muted/40 px-2 py-1 text-[11px] text-foreground/90"
                  >
                    {displayUser.statusEmoji ? (
                      <span className="shrink-0">{displayUser.statusEmoji}</span>
                    ) : null}
                    {displayUser.statusBusy ? (
                      <Moon
                        className="size-3 shrink-0 fill-current text-[var(--verdor-amber)]"
                        strokeWidth={1.75}
                      />
                    ) : null}
                    <span className="min-w-0 truncate">
                      {displayUser.statusMessage || t('sdui.hovercard.userStatusBusy')}
                    </span>
                  </div>
                ) : null}

                {displayUser.bio ? (
                  <p className="line-clamp-2 text-[11.5px] leading-snug text-muted-foreground">
                    {displayUser.bio}
                  </p>
                ) : null}

                {displayUser.company || displayUser.location ? (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                    {displayUser.company ? (
                      <span className="inline-flex min-w-0 items-center gap-1">
                        <Building2 className="size-3 shrink-0" strokeWidth={1.75} />
                        <span className="truncate">{displayUser.company}</span>
                      </span>
                    ) : null}
                    {displayUser.location ? (
                      <span className="inline-flex min-w-0 items-center gap-1">
                        <MapPin className="size-3 shrink-0" strokeWidth={1.75} />
                        <span className="truncate">{displayUser.location}</span>
                      </span>
                    ) : null}
                  </div>
                ) : null}

                {displayUser.publicRepos !== undefined || displayUser.followers !== undefined ? (
                  <div className="flex items-center gap-3 border-t border-border/55 pt-1.5 font-mono text-[10.5px] text-muted-foreground tabular-nums">
                    {displayUser.publicRepos !== undefined ? (
                      <span>
                        {t('sdui.hovercard.publicRepos', { count: displayUser.publicRepos })}
                      </span>
                    ) : null}
                    {displayUser.followers !== undefined ? (
                      <span className="inline-flex items-center gap-1">
                        <Users className="size-3 shrink-0" strokeWidth={1.75} />
                        <span>
                          {t('sdui.hovercard.followers', { count: displayUser.followers })}
                        </span>
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </>
            ) : (
              <div className="text-[11.5px] text-muted-foreground">
                {failed ? t('sdui.hovercard.unavailable') : `@${cleanLogin}`}
              </div>
            )}
          </PreviewCardPrimitive.Popup>
        </PreviewCardPrimitive.Positioner>
      </PreviewCardPrimitive.Portal>
    </PreviewCardPrimitive.Root>
  );
});

const MarkdownEntityLabelChip = React.memo(function MarkdownEntityLabelChip({
  target,
  label,
}: {
  readonly target: string;
  readonly label: string;
}) {
  const ctx = React.useContext(MarkdownEntityRefContext);
  const { t, i18n } = useAppTranslation('rightSide');
  const activeLocale = i18n.language;
  const triggerRef = React.useRef<HTMLAnchorElement | null>(null);
  const requestedIdentityRef = React.useRef<string>('');
  const [entityCacheVersion, setEntityCacheVersion] = React.useState<number>(
    () => ctx?.getEntityCacheVersion?.() ?? 0,
  );
  const prevCacheVersionRef = React.useRef(entityCacheVersion);

  React.useEffect(() => {
    const subscribe = ctx?.subscribeEntityCache;
    if (!subscribe) return;
    return subscribe(() => {
      setEntityCacheVersion((v) => ctx?.getEntityCacheVersion?.() ?? v + 1);
    });
  }, [ctx]);

  const parsedEntity = React.useMemo(
    () => parseEntityTarget(target, ctx?.defaultRepo),
    [ctx?.defaultRepo, target],
  );
  const refKey = parsedEntity && parsedEntity.repo ? `${parsedEntity.repo}#${parsedEntity.number}` : '';

  const [resolvedState, setResolvedState] = React.useState<{
    readonly key: string;
    readonly info: ResolvedEntityRefHoverInfo | null;
  }>(() => ({
    key: refKey,
    info:
      parsedEntity && parsedEntity.repo
        ? (ctx?.peekEntity?.(parsedEntity.repo, parsedEntity.number) ?? null)
        : null,
  }));

  const displayEntity = React.useMemo(() => {
    if (!parsedEntity || !parsedEntity.repo) return null;
    const warm = ctx?.peekEntity?.(parsedEntity.repo, parsedEntity.number) ?? null;
    if (warm) {
      return warm;
    }
    if (resolvedState.key === refKey && resolvedState.info) {
      return resolvedState.info;
    }
    return null;
  }, [ctx, entityCacheVersion, parsedEntity, refKey, resolvedState]);

  const ensureResolvedEntity = React.useCallback(
    (forceRevalidate = false) => {
      if (!parsedEntity || !parsedEntity.repo || !ctx?.resolveEntity) return;
      const warm = ctx.peekEntity?.(parsedEntity.repo, parsedEntity.number) ?? null;
      if (warm) {
        setResolvedState((prev) =>
          prev.key === refKey && prev.info === warm ? prev : { key: refKey, info: warm },
        );
        return;
      }
      if (!forceRevalidate && requestedIdentityRef.current === refKey) return;
      requestedIdentityRef.current = refKey;
      const currentKey = refKey;
      void ctx
        .resolveEntity(parsedEntity.repo, parsedEntity.number)
        .then((res) => {
          if (res) {
            setResolvedState({ key: currentKey, info: res });
          }
        })
        .catch(() => {
          if (requestedIdentityRef.current === currentKey) {
            requestedIdentityRef.current = '';
          }
        });
    },
    [ctx, parsedEntity, refKey],
  );

  // 缓存原位修补或刷新失效时：若有热值则 0ms 同步，若已失效清空则对曾解析过的可见芯片静默 SWR 重拉（不闪灰）
  React.useEffect(() => {
    if (prevCacheVersionRef.current === entityCacheVersion) return;
    prevCacheVersionRef.current = entityCacheVersion;
    if (!parsedEntity || !parsedEntity.repo || !refKey) return;

    const warm = ctx?.peekEntity?.(parsedEntity.repo, parsedEntity.number) ?? null;
    if (warm) {
      setResolvedState((prev) =>
        prev.key === refKey && prev.info === warm ? prev : { key: refKey, info: warm },
      );
      return;
    }

    if (requestedIdentityRef.current === refKey || (resolvedState.key === refKey && resolvedState.info)) {
      ensureResolvedEntity(true);
    }
  }, [
    ctx,
    ensureResolvedEntity,
    entityCacheVersion,
    parsedEntity,
    refKey,
    resolvedState.info,
    resolvedState.key,
  ]);

  // 视口进入即自动解析语义状态图标（与对话区 BareRepoRefChip / SmartThreadLink 对齐，零离屏请求浪费）
  React.useEffect(() => {
    if (!refKey || !ctx?.resolveEntity) return;
    if (displayEntity) return;
    const el = triggerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          ensureResolvedEntity();
          observer.disconnect();
        }
      },
      { rootMargin: '120px' },
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [ctx?.resolveEntity, displayEntity, ensureResolvedEntity, refKey]);

  const iconState = React.useMemo(
    () => resolveEntityInlineIconState(displayEntity),
    [displayEntity],
  );

  const canonicalUrl = React.useMemo(() => {
    if (!parsedEntity || !parsedEntity.repo) return '';
    const fragmentSuffix = parsedEntity.anchor?.rawFragment
      ? `#${parsedEntity.anchor.rawFragment}`
      : '';
    if (displayEntity?.webUrl) {
      const base = displayEntity.webUrl.replace(/#.*$/, '');
      return `${base}${fragmentSuffix}`;
    }
    const seg = displayEntity?.entityKind === 'pr' ? 'pull' : 'issues';
    return `https://github.com/${parsedEntity.repo}/${seg}/${parsedEntity.number}${fragmentSuffix}`;
  }, [displayEntity?.entityKind, displayEntity?.webUrl, parsedEntity]);

  const shortRepo = React.useMemo(() => {
    if (!parsedEntity?.repo) return '';
    return parsedEntity.repo.split('/').pop() || parsedEntity.repo;
  }, [parsedEntity?.repo]);

  const displayName = React.useMemo(() => {
    if (!parsedEntity) return label || target;
    if (parsedEntity.explicitRepo) {
      return `${shortRepo} #${parsedEntity.number}`;
    }
    return `#${parsedEntity.number}`;
  }, [label, parsedEntity, shortRepo, target]);

  const presentation = React.useMemo<InlineLabelPresentation | null>(() => {
    if (!parsedEntity || !parsedEntity.repo) return null;
    return {
      kind: 'plugin',
      leadingIcon: iconState.leadingIcon,
      ...(iconState.leadingIconTone ? { leadingIconTone: iconState.leadingIconTone } : {}),
      displayName,
      trailing: null,
      tone: 'plugin',
      targetKey: canonicalUrl,
    };
  }, [canonicalUrl, displayName, iconState.leadingIcon, iconState.leadingIconTone, parsedEntity]);

  const route = React.useMemo<ClassifiedLinkTarget | null>(() => {
    if (!parsedEntity || !parsedEntity.repo || !canonicalUrl) return null;
    const [ownerPart = '', repoPart = shortRepo] = parsedEntity.repo.split('/');
    return {
      kind: 'plugin',
      href: canonicalUrl,
      normalizedUrl: canonicalUrl,
      displayHost: extractUrlDisplayHost(canonicalUrl),
      plugin: {
        pluginId: ctx?.pluginId || '',
        ruleId: 'sdui-entity-ref',
        pattern: 'https://github.com/{owner}/{repo}/issues/{number}',
        icon: iconState.leadingIcon,
        params: {
          owner: ownerPart,
          repo: repoPart,
          number: String(parsedEntity.number),
        },
        ...(displayEntity?.openViewId ? { openViewIdTemplate: displayEntity.openViewId } : {}),
        openSheet: true,
      },
    };
  }, [
    canonicalUrl,
    ctx?.pluginId,
    displayEntity?.openViewId,
    iconState.leadingIcon,
    parsedEntity,
    shortRepo,
  ]);

  const labelsFieldTitle = t('sdui.sidebar.labels');
  const card = React.useMemo<LinkCardData | null>(() => {
    if (!displayEntity || !canonicalUrl) return null;
    return buildEntityLinkCardData(
      displayEntity,
      canonicalUrl,
      iconState,
      labelsFieldTitle,
      activeLocale,
    );
  }, [activeLocale, canonicalUrl, displayEntity, iconState, labelsFieldTitle]);

  const draggablePayload = React.useMemo<DraggableLabelChipPayload | null>(() => {
    if (!presentation || !canonicalUrl) return null;
    const effectivePluginId = ctx?.pluginId?.trim();
    if (!effectivePluginId) return null;
    return {
      targetKey: presentation.targetKey,
      displayName: presentation.displayName,
      pluginMeta: {
        tone: presentation.tone,
        leadingIcon: presentation.leadingIcon,
        ...(presentation.leadingIconTone
          ? { leadingIconTone: presentation.leadingIconTone }
          : {}),
      },
      pluginEntity: {
        pluginId: effectivePluginId,
        canonicalUrl,
        targetKey: presentation.targetKey,
        ...(displayEntity?.openViewId ? { openViewId: displayEntity.openViewId } : {}),
      },
    };
  }, [canonicalUrl, ctx?.pluginId, displayEntity?.openViewId, presentation]);

  const openTargetEntity = React.useCallback(() => {
    if (!parsedEntity || !parsedEntity.repo) return;
    const targetKind = displayEntity?.entityKind ?? 'issue';
    const targetViewId =
      displayEntity?.openViewId ||
      `${targetKind === 'pr' ? 'pr' : 'issue'}-${parsedEntity.repo}#${parsedEntity.number}`;
    ctx?.onOpenEntity?.({
      repo: parsedEntity.repo,
      number: parsedEntity.number,
      entityKind: displayEntity?.entityKind,
      title: displayEntity?.title,
      openViewId: displayEntity?.openViewId,
    });
    if (parsedEntity.anchor) {
      scheduleSduiThreadJump({
        viewId: targetViewId,
        anchorId: parsedEntity.anchor.anchorId,
        rawFragment: parsedEntity.anchor.rawFragment,
        kind: parsedEntity.anchor.kind,
        ...(parsedEntity.anchor.numericId ? { numericId: parsedEntity.anchor.numericId } : {}),
      });
    }
  }, [
    ctx,
    displayEntity?.entityKind,
    displayEntity?.openViewId,
    displayEntity?.title,
    parsedEntity,
  ]);

  const handleLinkClick = React.useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey ||
        e.button !== 0 ||
        !ctx?.onOpenEntity
      ) {
        return;
      }
      e.preventDefault();
      openTargetEntity();
    },
    [ctx?.onOpenEntity, openTargetEntity],
  );

  if (!parsedEntity || !parsedEntity.repo || !presentation || !route) {
    return <span>{label || target}</span>;
  }

  return (
    <LinkHoverCard
      href={canonicalUrl}
      route={route}
      card={card}
      source="plugin"
      pluginId={ctx?.pluginId}
      linkText={presentation.displayName}
      triggerRef={triggerRef}
      bareTrigger
      disableNativeDrag
      onHoverStart={() => ensureResolvedEntity(true)}
      onLinkClick={handleLinkClick}
      onOpenPlugin={ctx?.onOpenEntity ? openTargetEntity : undefined}
    >
      <InlineLabel
        presentation={presentation}
        draggablePayload={draggablePayload}
        morphOnChange
      />
    </LinkHoverCard>
  );
});

// ==============================
// 导出行内 @用户提及 与 #编号引用 入口芯片
// ==============================

export interface MarkdownEntityRefChipProps {
  readonly kind: 'user' | 'entity';
  readonly target: string;
  readonly label: string;
}

/**
 * `[Renderer]` 渲染插件讨论正文中的 `@username` 提及（纯文本高亮 + 用户状态浮卡）
 * 或 `#xxx` / `owner/repo#xxx` 引用（直接复用对话 {@link InlineLabel} 与 {@link LinkHoverCard}）。
 */
export const MarkdownEntityRefChip: React.FC<MarkdownEntityRefChipProps> = React.memo(
  function MarkdownEntityRefChip({ kind, target, label }) {
    if (kind === 'user') {
      return <MarkdownUserMentionChip target={target} label={label} />;
    }
    return <MarkdownEntityLabelChip target={target} label={label} />;
  },
);
