/**
 * `[Renderer]` GitHub 官方美学融合幽篁纸墨工艺的讨论与活动时间线 SDUI 原语（`kind: "comment_thread"`）。
 *
 * @remarks
 * 承接 `design/0078`（v2.2 §10）与 `spec/0005` / `spec/0007` / `spec/0008`：
 * - 顶部呈现大号标题 + 浅色等宽编号 + 语义状态大胶囊 + 可选 PR 整体审阅结论胶囊 + 作者时间元信息；
 * - 支持统一 `timeline[]` 四类分层节点（`comment` / `review` / `commit_group` / `event`），无 `timeline` 时
 *   自动映射旧 `comments[]` 100% 向后兼容；
 * - 提供 0ms 本地「全部动态 | 仅看审阅与评论」筛选，并在收到 {@link SduiEntitySidebarNode} 发出的
 *   `verdor:sdui-thread-jump` 定位隐藏锚点时自动切回全动态并平滑滚动轻闪柔环；
 * - 通过声明式通用跨视图属性支持行批注跳往 `diff_viewer`、提交短哈希与跨引用 0ms `open_sheet` 下钻；
 * - 底部提供幽篁素笺风格复合回复坞（零原生 `resize` 拉手，支持 `⌘/Ctrl + Enter` 快捷提交）。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import {
  Check,
  CheckCircle2,
  CircleCheck,
  CircleDot,
  Clock,
  FileWarning,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Loader2,
  MessageSquare,
  Pencil,
  Send,
  X,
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
import { SDUI_DIFF_JUMP_EVENT, type SduiDiffJumpEventDetail } from './SduiDiffViewerNode';
import {
  isSafeTimelineHttpUrl,
  normalizeReviewsSummary,
  normalizeThreadTimeline,
  resolveThreadRoleLabelKey,
  SduiThreadCommitGroup,
  SduiThreadReviewCard,
  SduiThreadStatusEventRow,
  type NormalizedEventSource,
  type TimelineCommitDrillTarget,
} from './SduiThreadTimelineParts';
import { extractInlineAvatarMap, SduiUserAvatar } from './SduiUserAvatar';
import { normalizeUserStatus, SduiUserStatusMoonBadge } from './SduiEntitySidebarPickers';

// ==============================
// 导出楼层定位事件与属性契约
// ==============================

/** 右侧元信息/目录轨向左侧讨论流发送楼层平滑定位信号的自定义事件名。 */
export const SDUI_THREAD_JUMP_EVENT = 'verdor:sdui-thread-jump';

/** {@link SDUI_THREAD_JUMP_EVENT} 事件载荷。 */
export interface SduiThreadJumpEventDetail {
  /** 目标楼层锚点 ID（`'root'` 表示主楼，其余为评论、审阅或状态流节点 `id`）。 */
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
// 私有标题规整与审阅结论样式辅助
// ==============================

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

function buildHeaderReviewDecisionSpec(
  rawDecision: string,
  customLabel: string,
  t: (key: string) => string,
): {
  readonly label: string;
  readonly style?: React.CSSProperties;
  readonly className?: string;
  readonly icon: React.ReactNode;
} | null {
  const norm = rawDecision.trim().toUpperCase();
  if (!norm && !customLabel) return null;
  switch (norm) {
    case 'APPROVED':
      return {
        label: customLabel || t('sdui.sidebar.decisionApproved'),
        style: {
          backgroundColor: 'color-mix(in srgb, var(--verdor-done) 14%, transparent)',
          borderColor: 'color-mix(in srgb, var(--verdor-done) 35%, transparent)',
          color: 'var(--verdor-done)',
        },
        icon: <CheckCircle2 className="size-3 shrink-0" strokeWidth={2} />,
      };
    case 'CHANGES_REQUESTED':
      return {
        label: customLabel || t('sdui.sidebar.decisionChangesRequested'),
        style: {
          backgroundColor: 'color-mix(in srgb, var(--destructive) 14%, transparent)',
          borderColor: 'color-mix(in srgb, var(--destructive) 35%, transparent)',
          color: 'var(--destructive)',
        },
        icon: <FileWarning className="size-3 shrink-0" strokeWidth={2} />,
      };
    case 'REVIEW_REQUIRED':
      return {
        label: customLabel || t('sdui.sidebar.decisionReviewRequired'),
        style: {
          backgroundColor: 'color-mix(in srgb, var(--verdor-amber) 14%, transparent)',
          borderColor: 'color-mix(in srgb, var(--verdor-amber) 35%, transparent)',
          color: 'var(--verdor-amber)',
        },
        icon: <Clock className="size-3 shrink-0" strokeWidth={1.9} />,
      };
    default:
      return customLabel
        ? {
            label: customLabel,
            className: 'border-border bg-muted/60 text-muted-foreground',
            icon: <Clock className="size-3 shrink-0" strokeWidth={1.85} />,
          }
        : null;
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
// 导出 GitHub 风格讨论与活动流原语组件
// ==============================

/**
 * `[Renderer]` 渲染 Issue / PR 审阅裁决、活动状态流与讨论主画幅及幽篁素笺回复坞（`kind: "comment_thread"`）。
 */
export const SduiCommentThreadNode: React.FC<SduiCommentThreadProps> = ({
  node,
  props,
  onStateChange,
  onAction,
}) => {
  const { t } = useAppTranslation('rightSide');
  const { pluginId, workspaceRoot, viewId, sharedStateViewId, reportInlineEditing } =
    useSduiHostContext();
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
  const { data: sliceData, loading: threadLoading, errorReason: threadError } = useSduiDataSlice<
    Record<string, unknown>
  >(node.dataKey, props.dataParams as Record<string, unknown> | undefined, {
    polling: pollingConfig,
  });
  const inlineAvatarMap = React.useMemo(() => extractInlineAvatarMap(sliceData), [sliceData]);
  const avatarResolveDataKey =
    typeof props.avatarResolveDataKey === 'string' ? props.avatarResolveDataKey.trim() : undefined;
  const [submitting, setSubmitting] = React.useState(false);
  const submittingRef = React.useRef(false);
  const [isEditingContent, setIsEditingContent] = React.useState(false);
  const [editTitle, setEditTitle] = React.useState('');
  const [editBody, setEditBody] = React.useState('');
  const [savingContent, setSavingContent] = React.useState(false);
  const [filterMode, setFilterMode] = React.useState<'all' | 'discussions'>('all');
  const filterModeRef = React.useRef(filterMode);
  filterModeRef.current = filterMode;
  const [highlightedAnchor, setHighlightedAnchor] = React.useState<string | null>(null);
  const highlightTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingJumpAnchorRef = React.useRef<string | null>(null);
  const scrollRef = React.useRef<HTMLDivElement>(null);

  const mergedSource =
    sliceData && typeof sliceData === 'object' ? { ...props, ...sliceData } : props;

  // 通用跨视图声明式导航属性（零业务插件硬编码）
  const diffTabStateKey =
    typeof props.diffTabStateKey === 'string' ? props.diffTabStateKey.trim() : '';
  const diffTabValue =
    typeof props.diffTabValue === 'string' && props.diffTabValue.trim()
      ? props.diffTabValue.trim()
      : 'changes';
  const diffFileStateKey =
    typeof props.diffFileStateKey === 'string' ? props.diffFileStateKey.trim() : '';
  const diffTargetId = typeof props.diffTargetId === 'string' ? props.diffTargetId.trim() : '';
  const commitViewIdPrefix =
    typeof props.commitViewIdPrefix === 'string' ? props.commitViewIdPrefix.trim() : '';
  const commitDrillActionId =
    typeof props.commitDrillActionId === 'string' ? props.commitDrillActionId.trim() : '';
  const openItemActionId =
    typeof props.openItemActionId === 'string' ? props.openItemActionId.trim() : '';
  const editContentActionId =
    typeof props.editContentActionId === 'string' ? props.editContentActionId.trim() : '';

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
  const bodyAuthorStatus = React.useMemo(
    () => normalizeUserStatus(mergedSource.bodyAuthorStatus),
    [mergedSource.bodyAuthorStatus],
  );
  const bodyAuthorRoleKey = resolveThreadRoleLabelKey(String(mergedSource.bodyAuthorRole ?? ''));
  const bodyAuthorRole = bodyAuthorRoleKey ? t(bodyAuthorRoleKey) : '';
  const bodyCreatedAt = String(mergedSource.bodyCreatedAt ?? '').trim();
  const bodyMarkdown = String(
    mergedSource.bodyMarkdown ?? mergedSource.body ?? node.text ?? '',
  ).trim();
  const bodyRaw =
    typeof mergedSource.bodyRaw === 'string' ? mergedSource.bodyRaw : bodyMarkdown;

  const entityIdentityKey = `${canonicalViewId}::${repoSlug}#${number}`;
  const prevEntityIdentityRef = React.useRef(entityIdentityKey);
  React.useEffect(() => {
    if (prevEntityIdentityRef.current !== entityIdentityKey) {
      prevEntityIdentityRef.current = entityIdentityKey;
      setIsEditingContent(false);
      setEditTitle('');
      setEditBody('');
      setFilterMode('all');
      setHighlightedAnchor(null);
      reportInlineEditing?.(false);
    }
  }, [entityIdentityKey, reportInlineEditing]);

  React.useEffect(() => {
    reportInlineEditing?.(isEditingContent);
    return () => {
      if (isEditingContent) reportInlineEditing?.(false);
    };
  }, [isEditingContent, reportInlineEditing]);

  const handleStartEditContent = React.useCallback(() => {
    setEditTitle(displayTitle);
    setEditBody(bodyRaw);
    setIsEditingContent(true);
  }, [bodyRaw, displayTitle]);

  const handleCancelEditContent = React.useCallback(() => {
    setIsEditingContent(false);
  }, []);

  const handleSaveEditContent = React.useCallback(async () => {
    const cleanTitle = editTitle.trim();
    if (!editContentActionId || !cleanTitle || savingContent) return;
    setSavingContent(true);
    try {
      const ok = await onAction({
        actionId: editContentActionId,
        actionKind: 'call_plugin_action',
        payloadJson: JSON.stringify({
          repo: repoSlug,
          number,
          title: cleanTitle,
          body: editBody,
        }),
      });
      if (ok !== false) {
        setIsEditingContent(false);
      }
    } finally {
      setSavingContent(false);
    }
  }, [editBody, editContentActionId, editTitle, number, onAction, repoSlug, savingContent]);
  const participantFallback = t('sdui.thread.participantFallback');

  const timeline = React.useMemo(
    () =>
      normalizeThreadTimeline(
        mergedSource.timeline,
        mergedSource.comments,
        participantFallback,
      ),
    [mergedSource.comments, mergedSource.timeline, participantFallback],
  );
  const timelineRef = React.useRef(timeline);
  timelineRef.current = timeline;

  const reviewsSummary = React.useMemo(
    () => normalizeReviewsSummary(mergedSource.reviewsSummary),
    [mergedSource.reviewsSummary],
  );

  const { commentOrdinals, commentCount, reviewCount, hasNonDiscussionEntries, latestReviewAnchorId } =
    React.useMemo(() => {
      const ordinals = new Map<string, number>();
      let cCount = 0;
      let rCount = 0;
      let nonDisc = false;
      let latestRev: string | null = null;
      for (const entry of timeline) {
        if (entry.entryKind === 'comment') {
          cCount += 1;
          ordinals.set(entry.id, cCount);
        } else if (entry.entryKind === 'review') {
          rCount += 1;
          latestRev = entry.id;
        } else {
          nonDisc = true;
        }
      }
      return {
        commentOrdinals: ordinals,
        commentCount: cCount,
        reviewCount: rCount,
        hasNonDiscussionEntries: nonDisc,
        latestReviewAnchorId: latestRev,
      };
    }, [timeline]);

  const discussionCount = commentCount + reviewCount;
  const visibleTimeline = React.useMemo(
    () =>
      filterMode === 'discussions'
        ? timeline.filter((e) => e.entryKind === 'comment' || e.entryKind === 'review')
        : timeline,
    [filterMode, timeline],
  );

  const reviewDecisionSpec = buildHeaderReviewDecisionSpec(
    String(reviewsSummary?.decision ?? mergedSource.reviewDecision ?? ''),
    String(reviewsSummary?.decisionLabel ?? mergedSource.reviewDecisionLabel ?? '').trim(),
    t,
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

  const canJumpToDiff = Boolean(diffTabStateKey || diffFileStateKey || diffTargetId);
  const canDrillCommit = Boolean(commitViewIdPrefix || commitDrillActionId);

  const performAnchorScroll = React.useCallback((anchorId: string): boolean => {
    if (!anchorId || !scrollRef.current) return false;
    const escaped =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(anchorId)
        : anchorId.replace(/"/g, '\\"');
    const target = scrollRef.current.querySelector<HTMLElement>(
      `[data-sdui-thread-anchor="${escaped}"]`,
    );
    if (!target) return false;
    if (typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    setHighlightedAnchor(anchorId);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      highlightTimerRef.current = null;
      setHighlightedAnchor(null);
    }, 1200);
    return true;
  }, []);

  const handleJumpToDiffFile = React.useCallback(
    (filePath: string) => {
      const cleanPath = filePath.trim().replace(/^\/+/, '');
      if (!cleanPath) return;
      if (diffFileStateKey) {
        onStateChange(diffFileStateKey, cleanPath);
      }
      if (diffTabStateKey) {
        onStateChange(diffTabStateKey, diffTabValue);
      }
      if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent<SduiDiffJumpEventDetail>(SDUI_DIFF_JUMP_EVENT, {
            detail: { targetId: diffTargetId, path: cleanPath },
          }),
        );
      }
    },
    [diffFileStateKey, diffTabStateKey, diffTabValue, diffTargetId, onStateChange],
  );

  const handleDrillCommit = React.useCallback(
    (target: TimelineCommitDrillTarget) => {
      const commitRef = target.shortSha || target.sha;
      const openViewId =
        target.openViewId || (commitViewIdPrefix && commitRef ? `${commitViewIdPrefix}${commitRef}` : '');
      if (openViewId) {
        void onAction({
          actionId: commitDrillActionId || 'drill_commit',
          actionKind: 'open_sheet',
          payloadJson: JSON.stringify({
            viewId: openViewId,
            optimisticTitle: `${commitRef} ${target.message ?? ''}`.trim(),
            ...(target.author ? { optimisticSubtitle: target.author } : {}),
            hash: target.sha,
            shortHash: target.shortSha,
            ...(repoSlug ? { repo: repoSlug } : {}),
          }),
        });
        return;
      }
      if (commitDrillActionId) {
        void onAction({
          actionId: commitDrillActionId,
          actionKind: 'call_plugin_action',
          payloadJson: JSON.stringify({
            hash: target.sha,
            shortHash: target.shortSha,
            ...(repoSlug ? { repo: repoSlug } : {}),
          }),
        });
        return;
      }
      if (isSafeTimelineHttpUrl(target.url)) {
        void onAction({
          actionId: 'open_commit_url',
          actionKind: 'open_link',
          payloadJson: JSON.stringify({ url: target.url }),
        });
      }
    },
    [commitDrillActionId, commitViewIdPrefix, onAction, repoSlug],
  );

  const handleOpenReference = React.useCallback(
    (source: NormalizedEventSource) => {
      if (source.openViewId) {
        const titleHint = source.number
          ? `#${source.number} ${source.title ?? ''}`.trim()
          : (source.title ?? source.openViewId);
        void onAction({
          actionId: openItemActionId || 'open_item',
          actionKind: 'open_sheet',
          payloadJson: JSON.stringify({
            viewId: source.openViewId,
            optimisticTitle: titleHint,
            ...(source.repo ? { optimisticSubtitle: source.repo, repo: source.repo } : {}),
          }),
        });
        return;
      }
      if (openItemActionId && source.number) {
        void onAction({
          actionId: openItemActionId,
          actionKind: 'call_plugin_action',
          payloadJson: JSON.stringify({
            repo: source.repo || repoSlug,
            number: source.number,
            kind: source.kind || 'issue',
          }),
        });
        return;
      }
      if (isSafeTimelineHttpUrl(source.url)) {
        void onAction({
          actionId: 'open_reference_url',
          actionKind: 'open_link',
          payloadJson: JSON.stringify({ url: source.url }),
        });
      }
    },
    [onAction, openItemActionId, repoSlug],
  );

  // 监听右侧目录点击触发的楼层定位事件：若目标节点当前被筛选隐藏，则自动切回「全部动态」并在下一帧落位高亮。
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleJump = (ev: Event) => {
      const detail = (ev as CustomEvent<SduiThreadJumpEventDetail>).detail;
      const anchorId = detail?.anchorId;
      if (!anchorId) return;
      if (detail.viewId && canonicalViewId && detail.viewId !== canonicalViewId) {
        return;
      }
      if (performAnchorScroll(anchorId)) {
        pendingJumpAnchorRef.current = null;
        return;
      }
      if (
        anchorId !== 'root' &&
        filterModeRef.current === 'discussions' &&
        timelineRef.current.some((e) => e.id === anchorId)
      ) {
        pendingJumpAnchorRef.current = anchorId;
        setFilterMode('all');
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
  }, [canonicalViewId, performAnchorScroll]);

  React.useEffect(() => {
    const pendingAnchor = pendingJumpAnchorRef.current;
    if (!pendingAnchor) return;
    if (performAnchorScroll(pendingAnchor)) {
      pendingJumpAnchorRef.current = null;
      return;
    }
    if (typeof requestAnimationFrame !== 'function') return;
    const rafId = requestAnimationFrame(() => {
      const target = pendingJumpAnchorRef.current;
      if (target && performAnchorScroll(target)) {
        pendingJumpAnchorRef.current = null;
      }
    });
    return () => {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
    };
  }, [filterMode, performAnchorScroll, visibleTimeline]);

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
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      void submitReply();
    }
  };

  const isInitialLoading = threadLoading && !displayTitle && !bodyMarkdown && timeline.length === 0;
  const hasHeader = Boolean(displayTitle || number > 0 || entityState);
  const canEditContent =
    Boolean(editContentActionId) &&
    !isInitialLoading &&
    !threadError &&
    Boolean(displayTitle || bodyAuthor || entityState);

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
              {/* GitHub 官方同款大号标题 + 状态与整体审阅结论胶囊头 */}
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
                  <div className="flex items-start justify-between gap-2">
                    {isEditingContent ? (
                      <input
                        type="text"
                        data-sdui-edit-title-input="true"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                            e.preventDefault();
                            void handleSaveEditContent();
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            handleCancelEditContent();
                          }
                        }}
                        placeholder={t('sdui.thread.editTitlePlaceholder')}
                        className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-[17px] font-semibold leading-snug text-foreground outline-none select-text focus:border-ring"
                      />
                    ) : (
                      <h2 className="min-w-0 flex-1 text-[19px] font-semibold leading-snug tracking-tight text-foreground select-text">
                        <span>{displayTitle || (number > 0 ? `#${number}` : '')}</span>
                        {displayTitle && number > 0 ? (
                          <span className="ml-2 font-mono text-[17px] font-normal text-muted-foreground/75">
                            #{number}
                          </span>
                        ) : null}
                      </h2>
                    )}
                    {canEditContent && !isEditingContent ? (
                      <button
                        type="button"
                        data-sdui-edit-content-btn="true"
                        title={t('sdui.thread.editContentBtn')}
                        onClick={handleStartEditContent}
                        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border/70 bg-background px-2 text-[11.5px] font-medium text-muted-foreground tx-fast cursor-pointer select-none hover:bg-accent/60 hover:text-foreground"
                      >
                        <Pencil className="size-3" strokeWidth={1.85} />
                        <span>{t('sdui.thread.editContentBtn')}</span>
                      </button>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[12px] text-muted-foreground select-none">
                    {entityState ? (
                      <EntityStatePill
                        state={entityState}
                        label={stateLabel}
                        entityKind={entityKind}
                      />
                    ) : null}
                    {reviewDecisionSpec ? (
                      latestReviewAnchorId ? (
                        <button
                          type="button"
                          data-slot="sdui-thread-review-decision"
                          data-clickable="true"
                          title={t('sdui.thread.jumpLatestReviewTitle')}
                          style={reviewDecisionSpec.style}
                          onClick={() => performAnchorScroll(latestReviewAnchorId)}
                          className={cn(
                            'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11.5px] font-medium tx-fast cursor-pointer hover:opacity-85',
                            reviewDecisionSpec.className,
                          )}
                        >
                          {reviewDecisionSpec.icon}
                          <span>{reviewDecisionSpec.label}</span>
                        </button>
                      ) : (
                        <span
                          data-slot="sdui-thread-review-decision"
                          style={reviewDecisionSpec.style}
                          className={cn(
                            'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11.5px] font-medium',
                            reviewDecisionSpec.className,
                          )}
                        >
                          {reviewDecisionSpec.icon}
                          <span>{reviewDecisionSpec.label}</span>
                        </span>
                      )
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
                      <span>
                        {hasNonDiscussionEntries
                          ? t('sdui.thread.activityCount', { count: timeline.length })
                          : t('sdui.thread.commentCount', { count: commentCount })}
                      </span>
                    </span>
                    {reviewCount > 0 ? (
                      <span className="font-mono text-[11.5px] text-muted-foreground/80 tabular-nums">
                        {t('sdui.thread.reviewCount', { count: reviewCount })}
                      </span>
                    ) : null}
                  </div>
                </header>
              ) : null}

              {/* 主楼描述卡片（编辑态常驻渲染以保证正文输入区与保存/取消按钮始终可达） */}
              {isEditingContent || bodyMarkdown || bodyAuthor ? (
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
                      <SduiUserStatusMoonBadge
                        busy={bodyAuthorStatus?.indicatesLimitedAvailability}
                        message={bodyAuthorStatus?.message}
                        emoji={bodyAuthorStatus?.emoji}
                      />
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
                    {isEditingContent ? (
                      <div data-slot="sdui-thread-inline-editor" className="space-y-2.5">
                        <textarea
                          rows={6}
                          data-sdui-edit-body-input="true"
                          value={editBody}
                          onChange={(e) => setEditBody(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                              e.preventDefault();
                              void handleSaveEditContent();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              handleCancelEditContent();
                            }
                          }}
                          placeholder={t('sdui.thread.editBodyPlaceholder')}
                          className="w-full resize-none rounded-md border border-border bg-background p-3 font-mono text-[12.5px] leading-relaxed text-foreground placeholder:text-muted-foreground/75 outline-none select-text focus:border-ring"
                        />
                        <div className="flex items-center justify-end gap-2 select-none">
                          <button
                            type="button"
                            data-sdui-edit-cancel-btn="true"
                            disabled={savingContent}
                            onClick={handleCancelEditContent}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-border/70 px-2.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:opacity-45"
                          >
                            <X className="size-3" />
                            <span>{t('sdui.review.cancel')}</span>
                          </button>
                          <button
                            type="button"
                            data-sdui-edit-save-btn="true"
                            disabled={!editTitle.trim() || savingContent}
                            onClick={() => void handleSaveEditContent()}
                            className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-3 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            {savingContent ? (
                              <Loader2 className="size-3 animate-spin" />
                            ) : (
                              <Check className="size-3" strokeWidth={2.2} />
                            )}
                            <span>{t('sdui.thread.editContentSave')}</span>
                          </button>
                        </div>
                      </div>
                    ) : bodyMarkdown ? (
                      <VerdorMarkdown profile="plugin-sdui" content={bodyMarkdown} />
                    ) : (
                      <p className="italic text-muted-foreground/75">
                        {t('sdui.thread.noDescription')}
                      </p>
                    )}
                  </div>
                </article>
              ) : null}

              {/* 0ms 本地活动筛选条（仅当时间线含提交或状态流节点时展示） */}
              {hasNonDiscussionEntries ? (
                <div
                  data-slot="sdui-thread-filter-bar"
                  role="group"
                  aria-label={t('sdui.thread.filterAria')}
                  className="relative flex items-center justify-between gap-2 select-none"
                >
                  <div aria-hidden="true" className="ml-6 h-8 w-0.5 bg-border/70" />
                  <div className="inline-flex items-center gap-1 rounded-md bg-muted/45 p-0.5 text-[11.5px]">
                    <button
                      type="button"
                      data-sdui-thread-filter="all"
                      aria-pressed={filterMode === 'all'}
                      onClick={() => setFilterMode('all')}
                      className={cn(
                        'inline-flex items-center gap-1 rounded px-2 py-0.5 tx-fast cursor-pointer',
                        filterMode === 'all'
                          ? 'bg-card font-medium text-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      <span>{t('sdui.thread.filterAll')}</span>
                      <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                        {timeline.length}
                      </span>
                    </button>
                    <button
                      type="button"
                      data-sdui-thread-filter="discussions"
                      aria-pressed={filterMode === 'discussions'}
                      onClick={() => setFilterMode('discussions')}
                      className={cn(
                        'inline-flex items-center gap-1 rounded px-2 py-0.5 tx-fast cursor-pointer',
                        filterMode === 'discussions'
                          ? 'bg-card font-medium text-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      <span>{t('sdui.thread.filterDiscussionsOnly')}</span>
                      <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                        {discussionCount}
                      </span>
                    </button>
                  </div>
                </div>
              ) : null}

              {/* 统一垂直时间线：支持普通评论、审阅裁决卡、连续提交组与状态流单行 */}
              {visibleTimeline.length > 0 ? (
                <div className="relative">
                  {visibleTimeline.map((entry, idx) => {
                    const isOpenRow =
                      entry.entryKind === 'event' || entry.entryKind === 'commit_group';
                    const prevEntry = idx > 0 ? visibleTimeline[idx - 1] : null;
                    const prevIsOpenRow =
                      prevEntry !== null &&
                      (prevEntry.entryKind === 'event' || prevEntry.entryKind === 'commit_group');
                    const hasNextItem = idx < visibleTimeline.length - 1;
                    const connectorHeight = isOpenRow
                      ? prevIsOpenRow
                        ? ''
                        : idx === 0 && hasNonDiscussionEntries
                          ? 'h-1'
                          : 'h-1.5'
                      : prevIsOpenRow
                        ? 'h-2'
                        : idx === 0 && hasNonDiscussionEntries
                          ? 'h-2'
                          : 'h-4';

                    if (entry.entryKind === 'review') {
                      return (
                        <div key={entry.id} className="relative">
                          {connectorHeight ? (
                            <div
                              aria-hidden="true"
                              className={cn('ml-6 w-0.5 bg-border/70', connectorHeight)}
                            />
                          ) : null}
                          <SduiThreadReviewCard
                            entry={entry}
                            highlighted={highlightedAnchor === entry.id}
                            avatarResolveDataKey={avatarResolveDataKey}
                            inlineAvatarMap={inlineAvatarMap}
                            canJumpToDiff={canJumpToDiff}
                            onJumpToDiffFile={handleJumpToDiffFile}
                          />
                        </div>
                      );
                    }

                    if (entry.entryKind === 'commit_group') {
                      return (
                        <div key={entry.id} className="relative">
                          {connectorHeight ? (
                            <div
                              aria-hidden="true"
                              className={cn('ml-6 w-0.5 bg-border/70', connectorHeight)}
                            />
                          ) : null}
                          <SduiThreadCommitGroup
                            entry={entry}
                            highlighted={highlightedAnchor === entry.id}
                            showTopRail
                            showBottomRail={hasNextItem}
                            avatarResolveDataKey={avatarResolveDataKey}
                            inlineAvatarMap={inlineAvatarMap}
                            canDrillCommit={canDrillCommit}
                            onDrillCommit={handleDrillCommit}
                          />
                        </div>
                      );
                    }

                    if (entry.entryKind === 'event') {
                      return (
                        <div key={entry.id} className="relative">
                          {connectorHeight ? (
                            <div
                              aria-hidden="true"
                              className={cn('ml-6 w-0.5 bg-border/70', connectorHeight)}
                            />
                          ) : null}
                          <SduiThreadStatusEventRow
                            entry={entry}
                            highlighted={highlightedAnchor === entry.id}
                            showTopRail
                            showBottomRail={hasNextItem}
                            avatarResolveDataKey={avatarResolveDataKey}
                            inlineAvatarMap={inlineAvatarMap}
                            onDrillCommit={handleDrillCommit}
                            onOpenReference={handleOpenReference}
                          />
                        </div>
                      );
                    }

                    const roleKey = resolveThreadRoleLabelKey(entry.role);
                    const roleText = roleKey ? t(roleKey) : '';
                    const isAuthor =
                      Boolean(bodyAuthor) &&
                      entry.author.toLowerCase() === bodyAuthor.toLowerCase();
                    const ordinal = commentOrdinals.get(entry.id) ?? idx + 1;
                    return (
                      <div key={entry.id} className="relative">
                        {connectorHeight ? (
                          <div
                            aria-hidden="true"
                            className={cn('ml-6 w-0.5 bg-border/70', connectorHeight)}
                          />
                        ) : null}
                        <article
                          data-sdui-thread-comment={entry.id}
                          data-sdui-thread-anchor={entry.id}
                          className={cn(
                            'overflow-hidden rounded-lg border border-border/70 bg-card/45 transition-[border-color,box-shadow] duration-200',
                            highlightedAnchor === entry.id &&
                              'border-ring/70 ring-2 ring-ring/20',
                          )}
                        >
                          <div className="flex h-9 items-center justify-between gap-2 border-b border-border/50 bg-muted/25 px-4 text-[12px] select-none">
                            <div className="flex min-w-0 items-center gap-2">
                              <EntityUserAvatar
                                name={entry.author}
                                avatarUrl={entry.authorAvatar}
                                resolveDataKey={avatarResolveDataKey}
                                inlineAvatarMap={inlineAvatarMap}
                                size="sm"
                              />
                              <span className="truncate font-medium text-foreground">
                                {entry.author}
                              </span>
                              {entry.createdAt ? (
                                <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                                  {entry.createdAt}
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
                                #{ordinal}
                              </span>
                            </div>
                          </div>
                          <div className="px-5 py-3.5 text-[13px] leading-relaxed text-foreground select-text">
                            <VerdorMarkdown profile="plugin-sdui" content={entry.body} />
                          </div>
                        </article>
                      </div>
                    );
                  })}
                </div>
              ) : timeline.length > 0 ? (
                <div
                  data-slot="sdui-thread-filtered-empty"
                  className="relative select-none"
                >
                  <div aria-hidden="true" className="ml-6 h-4 w-0.5 bg-border/65" />
                  <div className="ml-[20px] flex flex-wrap items-center gap-2 text-[11.5px] text-muted-foreground/85">
                    <span className="size-2.5 rounded-full border border-border bg-muted" />
                    <span>{t('sdui.thread.noFilteredDiscussions')}</span>
                    <button
                      type="button"
                      onClick={() => setFilterMode('all')}
                      className="font-medium text-emphasis tx-fast cursor-pointer hover:underline"
                    >
                      {t('sdui.thread.filterAll')}
                    </button>
                  </div>
                </div>
              ) : bodyMarkdown || bodyAuthor ? (
                <div className="relative select-none">
                  <div aria-hidden="true" className="ml-6 h-5 w-0.5 bg-border/65" />
                  <div className="ml-[20px] flex items-center gap-2.5 text-[11.5px] text-muted-foreground/80">
                    <span className="size-2.5 rounded-full border border-border bg-muted" />
                    <span>{t('sdui.thread.noActivity')}</span>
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
