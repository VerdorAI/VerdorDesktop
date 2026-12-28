/**
 * `[Renderer]` GitHub 官方右侧元数据栏融合幽篁无框分节与 GPU 滑板目录的开放原语（`kind: "entity_sidebar"`）。
 *
 * @remarks
 * 承接 `design/0078` 与 `spec/0005` / `spec/0007` / `spec/0008`：
 * - 零业务插件硬编码，供 Issue / PR / 工单类开放插件共享复用；
 * - 直接共享左侧 `comment_thread` 的同一个 `DataKey`（如 `issue:24:discussion`），零额外网络开销；
 * - 按 GitHub 官方右侧栏经典信息架构分节：状态与时间 → 负责人 → 彩色标签胶囊 → 里程碑进度 → 参与者头像栈 →
 *   带宿主同源 {@link useHoverPlate} GPU 滑动高亮底板的讨论楼层导航目录（点选平滑定位左侧对应楼层）→ 底部克制操作栏。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  FileWarning,
  MessageSquare,
  MessageSquareQuote,
  Milestone,
  Tag,
  Users,
} from 'lucide-react';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import {
  buildPluginDraftViewKey,
  normalizePluginDraftViewId,
  usePluginStore,
} from '@/stores/plugin.store';
import type { SduiNodeProps } from '../sduiStyles';
import {
  useActivePluginDaemonKey,
  useSduiDataSlice,
  useSduiHostContext,
  type SduiActionHandler,
} from './context';
import { parseSduiPollingConfig } from './pollingScheduler';
import { extractInlineAvatarMap } from './SduiUserAvatar';
import {
  EntityStatePill,
  EntityUserAvatar,
  SDUI_THREAD_JUMP_EVENT,
  type SduiThreadJumpEventDetail,
} from './SduiCommentThreadNode';
import { SduiPrReviewPopover, type SduiPendingReviewDraft } from './SduiDiffReviewParts';

// ==============================
// 导出组件输入属性契约
// ==============================

/**
 * {@link SduiEntitySidebarNode} 输入属性。
 */
export interface SduiEntitySidebarProps extends Omit<SduiNodeProps, 'onAction'> {
  /** 动作派发回调（确认后端成功返回 `true`，失败返回 `false`）。 */
  readonly onAction: SduiActionHandler;
  /** 已解析的 `propsJson` 字典。 */
  readonly props: Record<string, unknown>;
}

// ==============================
// 私有数据归一化与标签配色辅助
// ==============================

interface NormalizedLabel {
  readonly name: string;
  readonly color?: string;
  readonly description?: string;
}

interface NormalizedUser {
  readonly login: string;
  readonly avatarUrl?: string;
}

interface NormalizedMilestone {
  readonly title: string;
  readonly openIssues: number;
  readonly closedIssues: number;
}

interface OutlineEntry {
  readonly id: string;
  readonly author: string;
  readonly createdAt?: string;
  readonly snippet: string;
  readonly isRoot?: boolean;
}

const HEX_COLOR_RE = /^[0-9a-fA-F]{6}$/;

function normalizeLabels(raw: unknown): NormalizedLabel[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedLabel[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const name = String(rec.name ?? '').trim();
    if (!name) continue;
    const rawHex = String(rec.color ?? '').trim().replace(/^#/, '');
    const color = HEX_COLOR_RE.test(rawHex) ? rawHex : undefined;
    const description = String(rec.description ?? '').trim() || undefined;
    out.push({ name, ...(color ? { color } : {}), ...(description ? { description } : {}) });
  }
  return out;
}

function normalizeUsers(raw: unknown): NormalizedUser[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedUser[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const login = String(rec.login ?? rec.name ?? '').trim();
    if (!login) continue;
    const avatarUrl = String(rec.avatarUrl ?? '').trim() || undefined;
    out.push({ login, ...(avatarUrl ? { avatarUrl } : {}) });
  }
  return out;
}

function normalizeMilestone(raw: unknown): NormalizedMilestone | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const title = String(rec.title ?? '').trim();
  if (!title) return null;
  return {
    title,
    openIssues: Math.max(0, Math.trunc(Number(rec.openIssues ?? 0) || 0)),
    closedIssues: Math.max(0, Math.trunc(Number(rec.closedIssues ?? 0) || 0)),
  };
}

const EMPTY_PENDING_DRAFTS: readonly SduiPendingReviewDraft[] = [];

function buildOutlineAndParticipants(
  merged: Record<string, unknown>,
  labels: {
    readonly rootAuthorFallback: string;
    readonly rootSnippet: string;
    readonly participantFallback: string;
  },
): { readonly outline: OutlineEntry[]; readonly participants: NormalizedUser[] } {
  const seen = new Map<string, NormalizedUser>();
  const addUser = (login: string, avatarUrl?: string) => {
    const clean = login.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.set(key, { login: clean, ...(avatarUrl ? { avatarUrl } : {}) });
    }
  };

  const outline: OutlineEntry[] = [];
  const author = String(merged.bodyAuthor ?? '').trim();
  const authorAvatar = String(merged.bodyAuthorAvatar ?? '').trim() || undefined;
  const createdAt = String(merged.bodyCreatedAt ?? '').trim() || undefined;
  const bodyMarkdown = String(merged.bodyMarkdown ?? '').trim();

  if (author) addUser(author, authorAvatar);
  if (bodyMarkdown || author) {
    outline.push({
      id: 'root',
      author: author || labels.rootAuthorFallback,
      ...(createdAt ? { createdAt } : {}),
      snippet: labels.rootSnippet,
      isRoot: true,
    });
  }

  if (Array.isArray(merged.comments)) {
    for (let i = 0; i < merged.comments.length; i += 1) {
      const item = merged.comments[i];
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const body = String(rec.body ?? '').trim();
      if (!body) continue;
      const cmAuthor = String(rec.author ?? labels.participantFallback).trim();
      const cmAvatar = String(rec.authorAvatar ?? '').trim() || undefined;
      addUser(cmAuthor, cmAvatar);
      const firstLine = body
        .split(/\r?\n/)
        .map((ln) => ln.replace(/^[#>*`\-\s]+/, '').trim())
        .find(Boolean);
      outline.push({
        id: String(rec.id ?? `cm-${i}`),
        author: cmAuthor,
        ...(typeof rec.createdAt === 'string' && rec.createdAt ? { createdAt: rec.createdAt } : {}),
        snippet: (firstLine || body).slice(0, 64),
      });
    }
  }

  return { outline, participants: Array.from(seen.values()) };
}

function resolveStateReasonKey(raw: string): string | null {
  switch (raw.trim().toLowerCase()) {
    case 'completed':
      return 'sdui.sidebar.stateReasonCompleted';
    case 'not_planned':
      return 'sdui.sidebar.stateReasonNotPlanned';
    case 'reopened':
      return 'sdui.sidebar.stateReasonReopened';
    default:
      return null;
  }
}

function formatReviewDecisionDisplay(
  decision: string,
  customLabel: string,
  t: (key: string) => string,
): { readonly label: string; readonly toneClass: string; readonly icon: React.ReactNode } | null {
  const norm = decision.trim().toUpperCase();
  if (!norm) return null;
  switch (norm) {
    case 'APPROVED':
      return {
        label: customLabel || t('sdui.sidebar.decisionApproved'),
        toneClass: 'text-diff-add-fg',
        icon: <CheckCircle2 className="size-3 shrink-0" strokeWidth={1.9} />,
      };
    case 'CHANGES_REQUESTED':
      return {
        label: customLabel || t('sdui.sidebar.decisionChangesRequested'),
        toneClass: 'text-[var(--diff-del-fg)]',
        icon: <FileWarning className="size-3 shrink-0" strokeWidth={1.9} />,
      };
    case 'REVIEW_REQUIRED':
      return {
        label: customLabel || t('sdui.sidebar.decisionReviewRequired'),
        toneClass: 'text-[var(--verdor-amber)]',
        icon: <Clock className="size-3 shrink-0" strokeWidth={1.85} />,
      };
    default:
      return customLabel
        ? {
            label: customLabel,
            toneClass: 'text-muted-foreground',
            icon: <Clock className="size-3 shrink-0" strokeWidth={1.8} />,
          }
        : null;
  }
}

function jumpToThreadAnchor(anchorId: string, viewId?: string): void {
  if (typeof window === 'undefined' || typeof CustomEvent === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<SduiThreadJumpEventDetail>(SDUI_THREAD_JUMP_EVENT, {
      detail: { anchorId, ...(viewId ? { viewId } : {}) },
    }),
  );
}

// ==============================
// 导出右侧元信息与讨论目录轨组件
// ==============================

/**
 * `[Renderer]` 渲染 GitHub 风格右侧元数据分节 + GPU 滑板讨论楼层目录原语（`kind: "entity_sidebar"`）。
 */
export const SduiEntitySidebarNode: React.FC<SduiEntitySidebarProps> = ({
  node,
  props,
  onAction,
}) => {
  const { t } = useAppTranslation('rightSide');
  const { pluginId, workspaceRoot, viewId, sharedStateViewId } = useSduiHostContext();
  const daemonKey = useActivePluginDaemonKey();
  const canonicalViewId = normalizePluginDraftViewId(sharedStateViewId || viewId);
  const draftViewKey = React.useMemo(
    () =>
      buildPluginDraftViewKey({
        nodeKey: daemonKey,
        workspaceRoot,
        pluginId,
        viewId: canonicalViewId,
      }),
    [canonicalViewId, daemonKey, pluginId, workspaceRoot],
  );
  const pendingReviews = usePluginStore(
    (s) => s.reviewDraftsByView[draftViewKey]?.comments ?? EMPTY_PENDING_DRAFTS,
  );
  const clearReviewDrafts = usePluginStore((s) => s.clearReviewDrafts);

  const hoverPlate = useHoverPlate();
  const pollingConfig = React.useMemo(() => parseSduiPollingConfig(props.polling), [props.polling]);
  const { data: sliceData, loading } = useSduiDataSlice<Record<string, unknown>>(
    node.dataKey,
    props.dataParams as Record<string, unknown> | undefined,
    { polling: pollingConfig },
  );
  const inlineAvatarMap = React.useMemo(() => extractInlineAvatarMap(sliceData), [sliceData]);
  const avatarResolveDataKey =
    typeof props.avatarResolveDataKey === 'string' ? props.avatarResolveDataKey.trim() : undefined;
  const [activeAnchor, setActiveAnchor] = React.useState('root');
  const [copiedUrl, setCopiedUrl] = React.useState(false);
  const copiedTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(
    () => () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    },
    [],
  );

  const merged = React.useMemo(
    () => (sliceData && typeof sliceData === 'object' ? { ...props, ...sliceData } : props),
    [props, sliceData],
  );

  const entityKind = String(merged.entityKind ?? '').trim().toLowerCase();
  const repoSlug = String(merged.repo ?? '').trim();
  const targetNumber =
    typeof merged.number === 'number' && Number.isFinite(merged.number)
      ? Math.trunc(merged.number)
      : 0;
  const entityState = String(merged.state ?? '').trim();
  const stateLabel = String(merged.stateLabel ?? '').trim();
  const stateReasonKey = resolveStateReasonKey(String(merged.stateReason ?? ''));
  const stateReason = stateReasonKey ? t(stateReasonKey) : '';
  const reviewDecisionDisplay = formatReviewDecisionDisplay(
    String(merged.reviewDecision ?? ''),
    String(merged.reviewDecisionLabel ?? '').trim(),
    t,
  );
  const author = String(merged.bodyAuthor ?? '').trim();
  const authorAvatar = String(merged.bodyAuthorAvatar ?? '').trim() || undefined;
  const createdAt = String(merged.bodyCreatedAt ?? '').trim();
  const updatedAt = String(merged.bodyUpdatedAt ?? '').trim();
  const branchFlow = String(merged.branchFlow ?? '').trim();
  const additions = typeof merged.additions === 'number' ? merged.additions : 0;
  const deletions = typeof merged.deletions === 'number' ? merged.deletions : 0;
  const webUrl = String(merged.url ?? '').trim();
  const quoteActionId = String(merged.quoteActionId ?? '').trim();
  const quoteLabel = String(merged.quoteLabel ?? '').trim() || t('sdui.sidebar.quoteToChat');
  const openWebLabel = String(merged.openWebLabel ?? '').trim() || t('sdui.sidebar.openExternal');
  const reviewSubmitActionId = String(merged.reviewSubmitActionId ?? '').trim();
  const reviewSubmitLabel =
    String(merged.reviewSubmitLabel ?? '').trim() || t('sdui.review.triggerLabel');
  // 白名单门控：仅开放态与草稿态 PR 允许展示审阅审批入口，加载中/空串/已合并/已关闭一律隐藏（P1-7）。
  const normState = entityState.toLowerCase();
  const canShowReviewSubmit =
    Boolean(reviewSubmitActionId) && (normState === 'open' || normState === 'draft');

  const labels = React.useMemo(() => normalizeLabels(merged.labels), [merged.labels]);
  const assignees = React.useMemo(() => normalizeUsers(merged.assignees), [merged.assignees]);
  const milestone = React.useMemo(() => normalizeMilestone(merged.milestone), [merged.milestone]);
  const outlineLabels = React.useMemo(
    () => ({
      rootAuthorFallback: t('sdui.thread.originalPost'),
      rootSnippet: t('sdui.sidebar.rootPostSnippet'),
      participantFallback: t('sdui.thread.participantFallback'),
    }),
    [t],
  );
  const { outline, participants } = React.useMemo(
    () => buildOutlineAndParticipants(merged, outlineLabels),
    [merged, outlineLabels],
  );

  React.useEffect(() => {
    hoverPlate.hide();
  }, [hoverPlate.hide, outline.length]);

  const handleCopyUrl = () => {
    if (!webUrl || typeof navigator === 'undefined' || !navigator.clipboard) return;
    void navigator.clipboard
      .writeText(webUrl)
      .then(() => {
        setCopiedUrl(true);
        if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = setTimeout(() => {
          copiedTimerRef.current = null;
          setCopiedUrl(false);
        }, 1500);
      })
      .catch(() => {});
  };

  const handleClearDrafts = React.useCallback(() => {
    clearReviewDrafts(draftViewKey);
  }, [clearReviewDrafts, draftViewKey]);

  const isInitialLoading = loading && !entityState && !author;

  return (
    <div
      data-sdui-node={node.id}
      data-sdui-kind="entity_sidebar"
      className="flex min-h-0 flex-1 flex-col overflow-hidden select-none"
    >
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto py-1">
        {/* 分节 1：状态、作者与时间 */}
        <section className="space-y-2.5 px-3 py-2.5">
          {isInitialLoading ? (
            <div className="space-y-2" aria-hidden="true">
              <div className="h-5 w-20 rounded-full bg-muted/50 animate-pulse" />
              <div className="h-4 w-32 rounded bg-muted/40 animate-pulse" />
              <div className="h-4 w-28 rounded bg-muted/35 animate-pulse" />
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                {entityState ? (
                  <EntityStatePill
                    state={entityState}
                    label={stateLabel}
                    entityKind={entityKind}
                    compact
                  />
                ) : null}
                {stateReason ? (
                  <span className="text-[11px] text-muted-foreground">{stateReason}</span>
                ) : null}
              </div>

              {reviewDecisionDisplay ? (
                <div
                  data-slot="sdui-entity-review-decision"
                  className="flex items-center justify-between gap-2 text-[11.5px]"
                >
                  <span className="text-muted-foreground">{t('sdui.sidebar.reviewDecision')}</span>
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 font-medium',
                      reviewDecisionDisplay.toneClass,
                    )}
                  >
                    {reviewDecisionDisplay.icon}
                    <span>{reviewDecisionDisplay.label}</span>
                  </span>
                </div>
              ) : null}

              {author ? (
                <div className="flex items-center justify-between gap-2 text-[11.5px]">
                  <span className="text-muted-foreground">{t('sdui.sidebar.author')}</span>
                  <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                    <EntityUserAvatar
                      name={author}
                      avatarUrl={authorAvatar}
                      resolveDataKey={avatarResolveDataKey}
                      inlineAvatarMap={inlineAvatarMap}
                      size="sm"
                    />
                    <span className="truncate">@{author}</span>
                  </span>
                </div>
              ) : null}

              {branchFlow ? (
                <div className="flex items-center justify-between gap-2 text-[11.5px]">
                  <span className="shrink-0 text-muted-foreground">{t('sdui.sidebar.branch')}</span>
                  <span className="truncate font-mono text-[11px] text-foreground/90">
                    {branchFlow}
                  </span>
                </div>
              ) : null}

              {additions > 0 || deletions > 0 ? (
                <div className="flex items-center justify-between gap-2 text-[11.5px]">
                  <span className="text-muted-foreground">{t('sdui.sidebar.codeChanges')}</span>
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums">
                    <span className="text-diff-add-fg">+{additions}</span>
                    <span className="text-[var(--diff-del-fg)]">-{deletions}</span>
                  </span>
                </div>
              ) : null}

              {createdAt ? (
                <div className="flex items-center justify-between gap-2 text-[11.5px]">
                  <span className="text-muted-foreground">{t('sdui.sidebar.createdAt')}</span>
                  <span className="font-mono text-[11px] text-foreground/85 tabular-nums">
                    {createdAt}
                  </span>
                </div>
              ) : null}

              {updatedAt && updatedAt !== createdAt ? (
                <div className="flex items-center justify-between gap-2 text-[11.5px]">
                  <span className="text-muted-foreground">{t('sdui.sidebar.updatedAt')}</span>
                  <span className="font-mono text-[11px] text-foreground/85 tabular-nums">
                    {updatedAt}
                  </span>
                </div>
              ) : null}
            </>
          )}
        </section>

        {/* 分节 2：标签（真实 GitHub 彩色胶囊） */}
        <section className="space-y-2 px-3 py-2">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
            <Tag className="size-3" strokeWidth={1.75} />
            <span>{t('sdui.sidebar.labels')}</span>
          </div>
          {isInitialLoading ? (
            <div className="flex gap-1.5" aria-hidden="true">
              <div className="h-5 w-14 rounded-full bg-muted/45 animate-pulse" />
              <div className="h-5 w-12 rounded-full bg-muted/40 animate-pulse" />
            </div>
          ) : labels.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {labels.map((lb) => {
                const dynamicStyle: React.CSSProperties | undefined = lb.color
                  ? {
                      backgroundColor: `color-mix(in srgb, #${lb.color} 16%, transparent)`,
                      borderColor: `color-mix(in srgb, #${lb.color} 42%, transparent)`,
                    }
                  : undefined;
                const dotStyle: React.CSSProperties | undefined = lb.color
                  ? { backgroundColor: `#${lb.color}` }
                  : undefined;
                return (
                  <span
                    key={lb.name}
                    title={lb.description || lb.name}
                    style={dynamicStyle}
                    className={cn(
                      'inline-flex max-w-full items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium text-foreground/95',
                      !lb.color && 'border-border bg-muted/50',
                    )}
                  >
                    {dotStyle ? (
                      <span
                        aria-hidden="true"
                        style={dotStyle}
                        className="size-1.5 shrink-0 rounded-full"
                      />
                    ) : null}
                    <span className="truncate">{lb.name}</span>
                  </span>
                );
              })}
            </div>
          ) : (
            <div className="text-[11.5px] text-muted-foreground/75">
              {t('sdui.sidebar.noLabels')}
            </div>
          )}
        </section>

        {/* 分节 3：负责人（Assignees） */}
        <section className="space-y-2 px-3 py-2">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
            <Users className="size-3" strokeWidth={1.75} />
            <span>{t('sdui.sidebar.assignees')}</span>
          </div>
          {isInitialLoading ? (
            <div className="h-5 w-24 rounded-full bg-muted/40 animate-pulse" aria-hidden="true" />
          ) : assignees.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {assignees.map((u) => (
                <span
                  key={u.login}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-muted/35 py-0.5 pr-2 pl-1 text-[11.5px] text-foreground"
                >
                  <EntityUserAvatar
                    name={u.login}
                    avatarUrl={u.avatarUrl}
                    resolveDataKey={avatarResolveDataKey}
                    inlineAvatarMap={inlineAvatarMap}
                    size="sm"
                  />
                  <span>@{u.login}</span>
                </span>
              ))}
            </div>
          ) : (
            <div className="text-[11.5px] text-muted-foreground/75">
              {t('sdui.sidebar.noAssignees')}
            </div>
          )}
        </section>

        {/* 分节 4：里程碑（仅存在时展示） */}
        {milestone ? (
          <section className="space-y-2 px-3 py-2">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
              <Milestone className="size-3" strokeWidth={1.75} />
              <span>{t('sdui.sidebar.milestone')}</span>
            </div>
            <div className="space-y-1.5">
              <div className="truncate text-[12px] font-medium text-foreground">
                {milestone.title}
              </div>
              {milestone.openIssues + milestone.closedIssues > 0 ? (
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-diff-add-fg"
                    style={{
                      width: `${Math.round(
                        (milestone.closedIssues / (milestone.openIssues + milestone.closedIssues)) *
                          100,
                      )}%`,
                    }}
                  />
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        {/* 分节 5：参与者头像栈 */}
        {participants.length > 0 ? (
          <section className="space-y-2 px-3 py-2">
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span>{t('sdui.sidebar.participants')}</span>
              <span className="font-mono tabular-nums">{participants.length}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {participants.slice(0, 10).map((u) => (
                <span key={u.login} title={`@${u.login}`}>
                  <EntityUserAvatar
                    name={u.login}
                    avatarUrl={u.avatarUrl}
                    resolveDataKey={avatarResolveDataKey}
                    inlineAvatarMap={inlineAvatarMap}
                    size="sm"
                  />
                </span>
              ))}
            </div>
          </section>
        ) : null}

        {/* 分节 6：讨论楼层导航目录（带宿主同源 GPU 滑动高亮底板） */}
        {outline.length > 0 ? (
          <section className="py-2">
            <div className="flex items-center justify-between px-3 pb-1.5 text-[11px] font-medium text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <MessageSquare className="size-3" strokeWidth={1.75} />
                <span>{t('sdui.sidebar.outline')}</span>
              </span>
              <span className="font-mono tabular-nums">{outline.length}</span>
            </div>
            <div
              ref={hoverPlate.containerRef}
              onMouseLeave={hoverPlate.hide}
              className="relative flex flex-col gap-0.5 px-1.5"
            >
              <div
                ref={hoverPlate.plateRef}
                data-slot="sdui-entity-outline-hover-plate"
                aria-hidden="true"
                className="pointer-events-none absolute top-0 left-0 rounded-md bg-accent/60 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
              />
              {outline.map((item) => {
                const isActive = activeAnchor === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-sdui-outline-anchor={item.id}
                    onMouseEnter={(e) => hoverPlate.moveTo(e.currentTarget)}
                    onClick={() => {
                      setActiveAnchor(item.id);
                      jumpToThreadAnchor(item.id, canonicalViewId);
                    }}
                    className={cn(
                      'relative z-[1] flex w-full flex-col gap-0.5 rounded-md px-2.5 py-1.5 text-left tx-fast cursor-pointer',
                      isActive ? 'bg-accent text-foreground' : 'text-foreground/85',
                    )}
                  >
                    {isActive ? (
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-0 left-0 my-auto h-4 w-[2.5px] rounded-full bg-primary"
                      />
                    ) : null}
                    <div className="flex items-center justify-between gap-1.5 text-[11px]">
                      <span className="inline-flex min-w-0 items-center gap-1 font-medium text-foreground">
                        {item.isRoot ? (
                          <FileText className="size-3 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                        ) : null}
                        <span className="truncate">{item.author}</span>
                      </span>
                      {item.createdAt ? (
                        <span className="shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums">
                          {item.createdAt}
                        </span>
                      ) : null}
                    </div>
                    <div className="truncate text-[11px] text-muted-foreground">
                      {item.snippet}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}
      </div>

      {/* 底部操作区：清晰区分「审阅审批」与「引用到对话」两条路径 */}
      {canShowReviewSubmit || quoteActionId || webUrl ? (
        <div
          data-slot="sdui-entity-sidebar-actions"
          className="shrink-0 space-y-1.5 border-t border-border/60 bg-background px-2.5 py-2.5"
        >
          {canShowReviewSubmit ? (
            <SduiPrReviewPopover
              side="top"
              align="end"
              repo={repoSlug || undefined}
              targetNumber={targetNumber || undefined}
              draftViewKey={draftViewKey}
              drafts={pendingReviews}
              onClearDrafts={handleClearDrafts}
              reviewSubmitActionId={reviewSubmitActionId}
              onAction={onAction}
              trigger={
                <button
                  type="button"
                  data-sdui-sidebar-review-btn="true"
                  className="flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-primary px-2.5 text-[12px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
                >
                  <CheckCircle2 className="size-3.5" strokeWidth={1.9} />
                  <span>{reviewSubmitLabel}</span>
                  {pendingReviews.length > 0 ? (
                    <span className="inline-flex h-4 min-w-4 items-center justify-center rounded bg-primary-foreground/20 px-1 font-mono text-[10px] tabular-nums">
                      {pendingReviews.length}
                    </span>
                  ) : null}
                  <ChevronDown className="size-3 opacity-80" strokeWidth={2} />
                </button>
              }
            />
          ) : null}
          {quoteActionId ? (
            <button
              type="button"
              onClick={() =>
                void onAction({
                  actionId: quoteActionId,
                  actionKind: 'call_plugin_action',
                  payloadJson: '{}',
                })
              }
              className="flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-border/80 bg-accent/65 px-2.5 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:border-ring/45 hover:bg-accent"
            >
              <MessageSquareQuote className="size-3.5 text-primary" strokeWidth={1.8} />
              <span>{quoteLabel}</span>
            </button>
          ) : null}
          {webUrl ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  void onAction({
                    actionId: 'open_entity_web',
                    actionKind: 'open_link',
                    payloadJson: JSON.stringify({ url: webUrl }),
                  })
                }
                className="flex h-7.5 flex-1 items-center justify-center gap-1.5 rounded-md border border-border/60 bg-transparent px-2 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent/55 hover:text-foreground"
              >
                <ExternalLink className="size-3" strokeWidth={1.75} />
                <span>{openWebLabel}</span>
              </button>
              <button
                type="button"
                title={t('sdui.sidebar.copyLink')}
                aria-label={t('sdui.sidebar.copyLink')}
                onClick={handleCopyUrl}
                className="flex size-7.5 shrink-0 items-center justify-center rounded-md border border-border/60 text-muted-foreground tx-fast cursor-pointer hover:bg-accent/55 hover:text-foreground"
              >
                {copiedUrl ? (
                  <Check className="size-3.5 text-diff-add-fg" strokeWidth={2} />
                ) : (
                  <Copy className="size-3" strokeWidth={1.75} />
                )}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
