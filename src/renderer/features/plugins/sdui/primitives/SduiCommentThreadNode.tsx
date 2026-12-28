/**
 * `[Renderer]` GitHub 官方美学融合幽篁纸墨工艺的讨论流 SDUI 原语（`kind: "comment_thread"`）。
 *
 * @remarks
 * 承接 `design/0078` 与 `spec/0005` / `spec/0007` / `spec/0008`：
 * - 顶部呈现大号标题 + 浅色等宽编号 + 语义状态大胶囊（Open 翠绿 / Closed & Merged 绛梅紫 / Draft 柔灰）+ 作者时间元信息；
 * - 主楼描述与每条评论均以精致顶头卡片呈现，并由左偏垂直时间线轴贯通衔接；
 * - 响应右侧 {@link SduiEntitySidebarNode} 发出的 `verdor:sdui-thread-jump` 楼层跳转事件，平滑定位并轻闪柔环；
 * - 底部提供幽篁素笺风格复合回复坞（零原生 `resize` 拉手，支持 `⌘/Ctrl + Enter` 快捷提交）。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import {
  CircleCheck,
  CircleDot,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  MessageSquare,
  Send,
} from 'lucide-react';
import { VerdorMarkdown } from '@/components/markdown';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { isMacPlatform } from '@/lib/keybindings';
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
import { extractInlineAvatarMap, SduiUserAvatar } from './SduiUserAvatar';

// ==============================
// 导出楼层定位事件与属性契约
// ==============================

/** 右侧元信息/目录轨向左侧讨论流发送楼层平滑定位信号的自定义事件名。 */
export const SDUI_THREAD_JUMP_EVENT = 'verdor:sdui-thread-jump';

/** {@link SDUI_THREAD_JUMP_EVENT} 事件载荷。 */
export interface SduiThreadJumpEventDetail {
  /** 目标楼层锚点 ID（`'root'` 表示主楼，其余为评论 `id`）。 */
  readonly anchorId: string;
  /** 发起跳转的规范化视图 ID（去除 `:rail` 后缀），防止上下一分二双栏串扰。 */
  readonly viewId?: string;
}

/**
 * {@link SduiCommentThreadNode} 输入属性。
 */
export interface SduiCommentThreadProps extends Omit<SduiNodeProps, 'onAction'> {
  /** 动作派发回调（确认后端成功时返回 `true`，失败返回 `false`）。 */
  readonly onAction: SduiActionHandler;
  /** 已解析的 `propsJson` 字典。 */
  readonly props: Record<string, unknown>;
}

// ==============================
// 私有数据归一化与展示组件
// ==============================

interface NormalizedThreadComment {
  readonly id: string;
  readonly author: string;
  readonly authorAvatar?: string;
  readonly role?: string;
  readonly createdAt?: string;
  readonly body: string;
}

function normalizeThreadComments(
  raw: unknown,
  participantFallback: string,
): NormalizedThreadComment[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedThreadComment[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const body = String(rec.body ?? rec.bodyMarkdown ?? '').trim();
    if (!body) continue;
    const authorAvatar = String(rec.authorAvatar ?? '').trim() || undefined;
    const role = String(rec.role ?? rec.authorAssociation ?? '').trim() || undefined;
    const createdAt = String(rec.createdAt ?? rec.time ?? '').trim() || undefined;
    out.push({
      id: String(rec.id ?? `cm-${i}`),
      author: String(rec.author ?? participantFallback),
      ...(authorAvatar ? { authorAvatar } : {}),
      ...(role ? { role } : {}),
      ...(createdAt ? { createdAt } : {}),
      body,
    });
  }
  return out;
}

function stripLeadingNumberPrefix(title: string, num: number): string {
  const trimmed = title.trim();
  if (!trimmed || num <= 0) return trimmed;
  const prefix = `#${num}`;
  if (trimmed === prefix) return '';
  if (trimmed.startsWith(`${prefix} `)) {
    return trimmed.slice(prefix.length + 1).trim();
  }
  return trimmed;
}

function resolveRoleLabelKey(rawRole: string | undefined): string | null {
  switch ((rawRole ?? '').trim().toUpperCase()) {
    case 'OWNER':
      return 'sdui.roles.owner';
    case 'MEMBER':
      return 'sdui.roles.member';
    case 'COLLABORATOR':
      return 'sdui.roles.collaborator';
    case 'CONTRIBUTOR':
      return 'sdui.roles.contributor';
    case 'AUTHOR':
      return 'sdui.roles.author';
    default:
      return null;
  }
}

/** 轻量圆形作者头像：安全复用 {@link SduiUserAvatar}（仅渲染经校验 `data:image/(png|jpeg|webp)`，零 CSP 放宽）。 */
export const EntityUserAvatar: React.FC<{
  readonly name: string;
  readonly avatarUrl?: string;
  readonly resolveDataKey?: string;
  readonly inlineAvatarMap?: Readonly<Record<string, string>>;
  readonly size?: 'xs' | 'sm' | 'md';
  readonly className?: string;
}> = React.memo(function EntityUserAvatar({
  name,
  avatarUrl,
  resolveDataKey,
  inlineAvatarMap,
  size = 'md',
  className,
}) {
  return (
    <SduiUserAvatar
      name={name}
      avatarUrl={avatarUrl}
      resolveDataKey={resolveDataKey}
      inlineAvatarMap={inlineAvatarMap}
      size={size}
      className={className}
    />
  );
});

/** GitHub 官方同款语义状态大胶囊（Open 翠绿 / Merged & Issue Closed 绛紫 / PR Closed 朱红 / Draft 柔灰）。 */
export const EntityStatePill: React.FC<{
  readonly state: string;
  readonly label?: string;
  readonly entityKind?: string;
  readonly compact?: boolean;
}> = React.memo(function EntityStatePill({ state, label, entityKind, compact = false }) {
  const { t } = useAppTranslation('rightSide');
  const norm = state.trim().toLowerCase();
  if (!norm) return null;

  const isMerged = norm === 'merged';
  const isClosed = norm === 'closed';
  const isDraft = norm === 'draft';
  const normKind = (entityKind ?? '').trim().toLowerCase();
  const isPR = normKind === 'pr' || normKind === 'pull_request';

  const displayLabel =
    label?.trim() ||
    (isMerged
      ? t('sdui.entityState.merged')
      : isClosed
        ? t('sdui.entityState.closed')
        : isDraft
          ? t('sdui.entityState.draft')
          : t('sdui.entityState.open'));

  const pillStyle: React.CSSProperties | undefined = isMerged
    ? {
        backgroundColor: 'color-mix(in srgb, var(--label-plugin-indigo, var(--verdor-plum)) 15%, transparent)',
        borderColor: 'color-mix(in srgb, var(--label-plugin-indigo, var(--verdor-plum)) 36%, transparent)',
        color: 'var(--label-plugin-indigo, var(--verdor-plum))',
      }
    : isClosed && isPR
      ? {
          backgroundColor: 'color-mix(in srgb, var(--destructive) 14%, transparent)',
          borderColor: 'color-mix(in srgb, var(--destructive) 36%, transparent)',
          color: 'var(--destructive)',
        }
      : isClosed
        ? {
            backgroundColor: 'color-mix(in srgb, var(--label-plugin-indigo, var(--verdor-plum)) 15%, transparent)',
            borderColor: 'color-mix(in srgb, var(--label-plugin-indigo, var(--verdor-plum)) 36%, transparent)',
            color: 'var(--label-plugin-indigo, var(--verdor-plum))',
          }
        : isDraft
          ? undefined
          : {
              backgroundColor: 'color-mix(in srgb, var(--verdor-done) 15%, transparent)',
              borderColor: 'color-mix(in srgb, var(--verdor-done) 36%, transparent)',
              color: 'var(--verdor-done)',
            };

  const iconCls = compact ? 'size-3 shrink-0' : 'size-3.5 shrink-0';
  const icon = isMerged ? (
    <GitMerge className={iconCls} strokeWidth={2} />
  ) : isClosed && isPR ? (
    <GitPullRequestClosed className={iconCls} strokeWidth={2} />
  ) : isClosed ? (
    <CircleCheck className={iconCls} strokeWidth={2} />
  ) : isDraft ? (
    <GitPullRequestDraft className={iconCls} strokeWidth={2} />
  ) : isPR ? (
    <GitPullRequest className={iconCls} strokeWidth={2} />
  ) : (
    <CircleDot className={iconCls} strokeWidth={2} />
  );

  return (
    <span
      data-slot="sdui-entity-state-pill"
      data-entity-state={norm}
      style={pillStyle}
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full border font-medium select-none',
        compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-0.5 text-[12px]',
        isDraft && 'border-border bg-muted/70 text-muted-foreground',
      )}
    >
      {icon}
      <span>{displayLabel}</span>
    </span>
  );
});

// ==============================
// 导出 GitHub 风格讨论流原语组件
// ==============================

/**
 * `[Renderer]` 渲染 GitHub 官方风格 Issue / PR 讨论主画幅与幽篁素笺回复坞（`kind: "comment_thread"`）。
 */
export const SduiCommentThreadNode: React.FC<SduiCommentThreadProps> = ({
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
  const replyDraft = usePluginStore((s) => s.replyDraftsByView[draftViewKey] ?? '');
  const setReplyDraft = usePluginStore((s) => s.setReplyDraft);
  const clearReplyDraft = usePluginStore((s) => s.clearReplyDraft);

  const pollingConfig = React.useMemo(() => parseSduiPollingConfig(props.polling), [props.polling]);
  const { data: sliceData, loading: threadLoading } = useSduiDataSlice<Record<string, unknown>>(
    node.dataKey,
    props.dataParams as Record<string, unknown> | undefined,
    { polling: pollingConfig },
  );
  const inlineAvatarMap = React.useMemo(() => extractInlineAvatarMap(sliceData), [sliceData]);
  const avatarResolveDataKey =
    typeof props.avatarResolveDataKey === 'string' ? props.avatarResolveDataKey.trim() : undefined;
  const [submitting, setSubmitting] = React.useState(false);
  const submittingRef = React.useRef(false);
  const [highlightedAnchor, setHighlightedAnchor] = React.useState<string | null>(null);
  const highlightTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRef = React.useRef<HTMLDivElement>(null);

  const mergedSource =
    sliceData && typeof sliceData === 'object' ? { ...props, ...sliceData } : props;

  const entityKind = String(mergedSource.entityKind ?? '').trim().toLowerCase();
  const repoSlug = String(mergedSource.repo ?? '').trim();
  const number = Math.max(0, Math.trunc(Number(mergedSource.number ?? 0) || 0));
  const rawTitle = String(mergedSource.title ?? mergedSource.bodyTitle ?? '').trim();
  const displayTitle = stripLeadingNumberPrefix(rawTitle, number);
  const entityState = String(mergedSource.state ?? '').trim();
  const stateLabel = String(mergedSource.stateLabel ?? '').trim();
  const branchFlow = String(mergedSource.branchFlow ?? '').trim();
  const bodyAuthor = String(mergedSource.bodyAuthor ?? '').trim();
  const bodyAuthorAvatar = String(mergedSource.bodyAuthorAvatar ?? '').trim() || undefined;
  const bodyAuthorRoleKey = resolveRoleLabelKey(String(mergedSource.bodyAuthorRole ?? ''));
  const bodyAuthorRole = bodyAuthorRoleKey ? t(bodyAuthorRoleKey) : '';
  const bodyCreatedAt = String(mergedSource.bodyCreatedAt ?? '').trim();
  const bodyMarkdown = String(
    mergedSource.bodyMarkdown ?? mergedSource.body ?? node.text ?? '',
  ).trim();
  const participantFallback = t('sdui.thread.participantFallback');
  const comments = React.useMemo(
    () => normalizeThreadComments(mergedSource.comments, participantFallback),
    [mergedSource.comments, participantFallback],
  );
  const replyActionId = String(mergedSource.replyActionId ?? node.actionId ?? '').trim();
  const replyPlaceholder =
    typeof mergedSource.replyPlaceholder === 'string' && mergedSource.replyPlaceholder
      ? mergedSource.replyPlaceholder
      : t('sdui.thread.replyPlaceholder');
  const replySubmitLabel =
    typeof mergedSource.replySubmitLabel === 'string' && mergedSource.replySubmitLabel
      ? mergedSource.replySubmitLabel
      : t('sdui.thread.replySubmit');
  const replyPayload =
    mergedSource.replyPayload && typeof mergedSource.replyPayload === 'object'
      ? (mergedSource.replyPayload as Record<string, unknown>)
      : {};
  const submitShortcut = isMacPlatform() ? '⌘↵' : 'Ctrl+↵';

  // 监听右侧讨论目录点击触发的楼层定位事件（按规范化 viewId 作用域过滤防止一分二双栏串扰）
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleJump = (ev: Event) => {
      const detail = (ev as CustomEvent<SduiThreadJumpEventDetail>).detail;
      const anchorId = detail?.anchorId;
      if (!anchorId || !scrollRef.current) return;
      if (detail.viewId && canonicalViewId && detail.viewId !== canonicalViewId) {
        return;
      }
      const target = scrollRef.current.querySelector<HTMLElement>(
        `[data-sdui-thread-anchor="${CSS.escape ? CSS.escape(anchorId) : anchorId}"]`,
      );
      if (target && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        setHighlightedAnchor(anchorId);
        if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = setTimeout(() => {
          highlightTimerRef.current = null;
          setHighlightedAnchor(null);
        }, 1200);
      }
    };
    window.addEventListener(SDUI_THREAD_JUMP_EVENT, handleJump);
    return () => {
      window.removeEventListener(SDUI_THREAD_JUMP_EVENT, handleJump);
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }
    };
  }, [canonicalViewId]);

  const submitReply = React.useCallback(async () => {
    const clean = replyDraft.trim();
    if (!clean || !replyActionId || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const ok = await onAction({
        actionId: replyActionId,
        actionKind: node.actionKind || 'call_plugin_action',
        payloadJson: JSON.stringify({ ...replyPayload, body: clean }),
      });
      if (ok === true) {
        clearReplyDraft(draftViewKey);
      }
    } catch {
      // 失败时完好保留草稿（spec/0008）
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }, [clearReplyDraft, draftViewKey, node.actionKind, onAction, replyActionId, replyDraft, replyPayload]);

  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault();
    void submitReply();
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      void submitReply();
    }
  };

  const isInitialLoading = threadLoading && !displayTitle && !bodyMarkdown && comments.length === 0;
  const hasHeader = Boolean(displayTitle || number > 0 || entityState);

  return (
    <div
      data-sdui-node={node.id}
      data-sdui-kind="comment_thread"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
    >
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[840px] px-6 py-5">
          {isInitialLoading ? (
            <div className="space-y-4 py-2 select-none" aria-hidden="true">
              <div className="space-y-2.5 border-b border-border/60 pb-4">
                <div className="h-6 w-3/4 rounded-md bg-muted/55 animate-pulse" />
                <div className="flex items-center gap-2">
                  <div className="h-5 w-16 rounded-full bg-muted/50 animate-pulse" />
                  <div className="h-4 w-40 rounded bg-muted/40 animate-pulse" />
                </div>
              </div>
              <div className="rounded-lg border border-border/60 p-4 space-y-2.5">
                <div className="h-4 w-1/3 rounded bg-muted/50 animate-pulse" />
                <div className="h-3.5 w-full rounded bg-muted/40 animate-pulse" />
                <div className="h-3.5 w-5/6 rounded bg-muted/35 animate-pulse" />
                <div className="h-3.5 w-2/3 rounded bg-muted/30 animate-pulse" />
              </div>
            </div>
          ) : (
            <>
              {/* GitHub 官方同款大号标题 + 状态胶囊头 */}
              {hasHeader ? (
                <header
                  data-slot="sdui-thread-header"
                  className="mb-5 space-y-2.5 border-b border-border/60 pb-4"
                >
                  {repoSlug ? (
                    <div className="font-mono text-[11.5px] text-muted-foreground select-none">
                      {repoSlug}
                    </div>
                  ) : null}
                  <h2 className="text-[19px] font-semibold leading-snug tracking-tight text-foreground select-text">
                    <span>{displayTitle || (number > 0 ? `#${number}` : '')}</span>
                    {displayTitle && number > 0 ? (
                      <span className="ml-2 font-mono text-[17px] font-normal text-muted-foreground/75">
                        #{number}
                      </span>
                    ) : null}
                  </h2>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[12px] text-muted-foreground select-none">
                    {entityState ? (
                      <EntityStatePill
                        state={entityState}
                        label={stateLabel}
                        entityKind={entityKind}
                      />
                    ) : null}
                    {branchFlow ? (
                      <span className="inline-flex items-center rounded-md border border-border/70 bg-muted/50 px-2 py-0.5 font-mono text-[11px] text-foreground/85">
                        {branchFlow}
                      </span>
                    ) : null}
                    {bodyAuthor ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="font-medium text-foreground">{bodyAuthor}</span>
                        {bodyCreatedAt ? (
                          <span>{t('sdui.thread.createdAt', { time: bodyCreatedAt })}</span>
                        ) : null}
                      </span>
                    ) : bodyCreatedAt ? (
                      <span>{t('sdui.thread.createdAt', { time: bodyCreatedAt })}</span>
                    ) : null}
                    <span className="inline-flex items-center gap-1 font-mono text-[11.5px] text-muted-foreground/85 tabular-nums">
                      <MessageSquare className="size-3" strokeWidth={1.75} />
                      <span>{t('sdui.thread.commentCount', { count: comments.length })}</span>
                    </span>
                  </div>
                </header>
              ) : null}

              {/* 主楼描述卡片 */}
              {bodyMarkdown || bodyAuthor ? (
                <article
                  data-slot="sdui-thread-root-post"
                  data-sdui-thread-anchor="root"
                  className={cn(
                    'overflow-hidden rounded-lg border border-border/75 bg-card/55 transition-[border-color,box-shadow] duration-200',
                    highlightedAnchor === 'root' && 'border-ring/70 ring-2 ring-ring/20',
                  )}
                >
                  <div className="flex h-9 items-center justify-between gap-2 border-b border-border/55 bg-muted/35 px-4 text-[12px] select-none">
                    <div className="flex min-w-0 items-center gap-2">
                      <EntityUserAvatar
                        name={bodyAuthor || t('sdui.thread.authorFallback')}
                        avatarUrl={bodyAuthorAvatar}
                        resolveDataKey={avatarResolveDataKey}
                        inlineAvatarMap={inlineAvatarMap}
                        size="sm"
                      />
                      <span className="truncate font-medium text-foreground">
                        {bodyAuthor || t('sdui.thread.authorFallback')}
                      </span>
                      {bodyCreatedAt ? (
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                          {bodyCreatedAt}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {bodyAuthorRole ? (
                        <span className="rounded-full border border-border/80 bg-background/60 px-2 py-px text-[10px] text-muted-foreground">
                          {bodyAuthorRole}
                        </span>
                      ) : null}
                      <span className="rounded-full border border-border/80 bg-muted/65 px-2 py-px text-[10px] font-medium text-foreground/80">
                        {t('sdui.thread.originalPost')}
                      </span>
                    </div>
                  </div>
                  <div className="px-5 py-4 text-[13px] leading-relaxed text-foreground select-text">
                    {bodyMarkdown ? (
                      <VerdorMarkdown profile="plugin-sdui" content={bodyMarkdown} />
                    ) : (
                      <p className="italic text-muted-foreground/75">
                        {t('sdui.thread.noDescription')}
                      </p>
                    )}
                  </div>
                </article>
              ) : null}

              {/* GitHub 标志性垂直讨论时间线与评论卡片 */}
              {comments.length > 0 ? (
                <div className="relative">
                  {comments.map((cm, idx) => {
                    const roleKey = resolveRoleLabelKey(cm.role);
                    const roleText = roleKey ? t(roleKey) : '';
                    const isAuthor =
                      Boolean(bodyAuthor) &&
                      cm.author.toLowerCase() === bodyAuthor.toLowerCase();
                    return (
                      <div key={cm.id} className="relative">
                        {/* 连接上一楼层的 GitHub 垂直细轴线 */}
                        <div
                          aria-hidden="true"
                          className="ml-6 h-4 w-[1.5px] bg-border/70"
                        />
                        <article
                          data-sdui-thread-comment={cm.id}
                          data-sdui-thread-anchor={cm.id}
                          className={cn(
                            'overflow-hidden rounded-lg border border-border/70 bg-card/45 transition-[border-color,box-shadow] duration-200',
                            highlightedAnchor === cm.id &&
                              'border-ring/70 ring-2 ring-ring/20',
                          )}
                        >
                          <div className="flex h-9 items-center justify-between gap-2 border-b border-border/50 bg-muted/25 px-4 text-[12px] select-none">
                            <div className="flex min-w-0 items-center gap-2">
                              <EntityUserAvatar
                                name={cm.author}
                                avatarUrl={cm.authorAvatar}
                                resolveDataKey={avatarResolveDataKey}
                                inlineAvatarMap={inlineAvatarMap}
                                size="sm"
                              />
                              <span className="truncate font-medium text-foreground">
                                {cm.author}
                              </span>
                              {cm.createdAt ? (
                                <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                                  {cm.createdAt}
                                </span>
                              ) : null}
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {roleText ? (
                                <span className="rounded-full border border-border/75 bg-background/60 px-2 py-px text-[10px] text-muted-foreground">
                                  {roleText}
                                </span>
                              ) : null}
                              {isAuthor ? (
                                <span className="rounded-full border border-border/80 bg-muted/65 px-2 py-px text-[10px] font-medium text-foreground/80">
                                  {t('sdui.thread.authorFallback')}
                                </span>
                              ) : null}
                              <span className="font-mono text-[10.5px] text-muted-foreground/70 tabular-nums">
                                #{idx + 1}
                              </span>
                            </div>
                          </div>
                          <div className="px-5 py-3.5 text-[13px] leading-relaxed text-foreground select-text">
                            <VerdorMarkdown profile="plugin-sdui" content={cm.body} />
                          </div>
                        </article>
                      </div>
                    );
                  })}
                </div>
              ) : bodyMarkdown || bodyAuthor ? (
                <div className="relative select-none">
                  <div aria-hidden="true" className="ml-6 h-5 w-[1.5px] bg-border/60" />
                  <div className="ml-[19px] flex items-center gap-2.5 text-[11.5px] text-muted-foreground/80">
                    <span className="size-2.5 rounded-full border border-border bg-muted" />
                    <span>{t('sdui.thread.noFollowUp')}</span>
                  </div>
                </div>
              ) : (
                <div className="py-10 text-center text-[12px] text-muted-foreground select-none">
                  {t('sdui.thread.empty')}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* 幽篁素笺风格复合回复坞（零原生 resize 拉手，支持跨平台快捷键发送） */}
      {replyActionId ? (
        <form
          onSubmit={handleSubmitForm}
          data-slot="sdui-thread-reply-bar"
          className="shrink-0 border-t border-border/60 bg-background/95 px-6 py-3 select-none"
        >
          <div className="mx-auto w-full max-w-[840px] overflow-hidden rounded-lg border border-border/80 bg-card/65 transition-[border-color,box-shadow] duration-150 focus-within:border-ring/65 focus-within:ring-1 focus-within:ring-ring/20">
            <textarea
              rows={2}
              data-sdui-thread-reply-input={node.id}
              value={replyDraft}
              disabled={submitting}
              onChange={(e) => setReplyDraft(draftViewKey, e.target.value)}
              onKeyDown={handleTextareaKeyDown}
              placeholder={replyPlaceholder}
              className="block w-full resize-none bg-transparent px-3.5 pt-2.5 pb-1 text-[12.5px] leading-relaxed text-foreground placeholder:text-muted-foreground/80 focus:outline-none select-text disabled:opacity-60"
            />
            <div className="flex items-center justify-between gap-2 px-3 pb-2 pt-1">
              <span className="text-[11px] text-muted-foreground/75">
                {t('sdui.thread.markdownShortcutHint', { shortcut: submitShortcut })}
              </span>
              <button
                type="submit"
                disabled={!replyDraft.trim() || submitting}
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-md px-3 text-[12px] font-medium tx-fast',
                  replyDraft.trim() && !submitting
                    ? 'cursor-pointer bg-primary text-primary-foreground hover:opacity-90'
                    : 'cursor-not-allowed bg-muted/70 text-muted-foreground',
                )}
              >
                <Send className="size-3" strokeWidth={1.85} />
                <span>{submitting ? t('sdui.thread.submitting') : replySubmitLabel}</span>
              </button>
            </div>
          </div>
        </form>
      ) : null}
    </div>
  );
};
