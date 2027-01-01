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
import { ScrollEdgeBlurFade } from '@/components/common/ScrollEdgeBlurFade';
import { VerdorMarkdown } from '@/components/markdown';
import { emitLivePluginEntitySnapshots } from '@/features/link-preview/pluginEntitySync';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  formatLocalizedDateTimeString,
  formatLocalizedDateTimeTooltip,
} from '@/lib/formatIntl';
import { isMacPlatform } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import {
  buildPluginDraftViewKey,
  normalizePluginDraftViewId,
  usePluginStore,
} from '@/stores/plugin.store';
import { normalizePluginViewTabIdentity, useUiStore } from '@/stores/ui.store';
import type { SduiNodeProps } from '../sduiStyles';
import {
  useActivePluginDaemonKey,
  useSduiDataSlice,
  useSduiHostContext,
  type SduiActionHandler,
} from './context';
import { parseSduiPollingConfig } from './pollingScheduler';
import { useSduiBlurTransition } from './SduiBlurTransition';
import {
  SduiThreadWidthResizeHandles,
  usePluginDetailStageWidth,
} from './SduiThreadWidthResize';
import { SDUI_DIFF_JUMP_EVENT, type SduiDiffJumpEventDetail } from './SduiDiffViewerNode';
import {
  isSafeTimelineHttpUrl,
  normalizeReviewsSummary,
  normalizeThreadTimeline,
  resolveThreadRoleLabelKey,
  SduiThreadCommitGroup,
  SduiThreadPostActionsMenu,
  SduiThreadReviewCard,
  SduiThreadStatusEventRow,
  type NormalizedEventSource,
  type NormalizedTimelineEntry,
  type TimelineCommitDrillTarget,
} from './SduiThreadTimelineParts';
import {
  consumePendingSduiThreadJump,
  isMatchingJumpView,
  peekPendingSduiThreadJump,
  SDUI_THREAD_JUMP_EVENT,
  urlMatchesThreadFragment,
  type PendingSduiThreadJump,
  type SduiThreadJumpEventDetail,
} from './threadJumpCoordinator';
import { extractInlineAvatarMap, SduiUserAvatar } from './SduiUserAvatar';
import { SduiRemoteImageProvider } from './SduiRemoteImageResolver';
import { SduiEntityRefProvider } from './SduiEntityRefProvider';
import {
  normalizePrChecksSummary,
  normalizePrReadinessLifecycle,
  SduiPrReadinessBar,
} from './SduiPrReadinessBar';
import {
  normalizeCodeOwners,
  normalizeEntityUsers,
  normalizeLifecycleInfo,
  normalizeUserStatus,
  SduiUserStatusMoonBadge,
} from './SduiEntitySidebarPickers';
import type { ResolvedEntityUserHoverInfo } from '@/components/markdown';

// ==============================
// 导出楼层定位事件与属性契约
// ==============================

export { SDUI_THREAD_JUMP_EVENT, type SduiThreadJumpEventDetail } from './threadJumpCoordinator';

interface ResolvedTimelineJump {
  readonly domAnchorId: string;
  readonly entryId?: string;
  readonly expandReviewId?: string;
}

/** 将待定位评论/审阅/批注/事件锚点解析为时间线内可滚动 DOM 锚点及需展开的审阅卡片 ID。 */
export function resolveTimelineJumpTarget(
  jump: Pick<SduiThreadJumpEventDetail, 'anchorId' | 'rawFragment' | 'kind' | 'numericId'>,
  timeline: readonly NormalizedTimelineEntry[],
): ResolvedTimelineJump | null {
  const cleanAnchor = (jump.anchorId ?? '').trim();
  if (!cleanAnchor) return null;
  if (cleanAnchor === 'root' || jump.kind === 'root') {
    return { domAnchorId: 'root' };
  }
  const direct = timeline.find((e) => e.id === cleanAnchor);
  if (direct) {
    return { domAnchorId: direct.id, entryId: direct.id };
  }
  const inlineNumericId =
    jump.kind === 'inline_comment' && jump.numericId
      ? jump.numericId
      : cleanAnchor.startsWith('inline-comment-')
        ? cleanAnchor.slice('inline-comment-'.length)
        : undefined;
  for (const entry of timeline) {
    if (entry.entryKind !== 'review' || !entry.inlineComments?.length) continue;
    for (const ic of entry.inlineComments) {
      if (
        (inlineNumericId && ic.id === inlineNumericId) ||
        (jump.rawFragment && urlMatchesThreadFragment(ic.url, jump.rawFragment))
      ) {
        return {
          domAnchorId: `inline-comment-${ic.id}`,
          entryId: entry.id,
          expandReviewId: entry.id,
        };
      }
    }
  }
  if (jump.rawFragment) {
    const byUrl = timeline.find(
      (e) =>
        (e.entryKind === 'comment' || e.entryKind === 'review') &&
        urlMatchesThreadFragment(e.url, jump.rawFragment),
    );
    if (byUrl) {
      return { domAnchorId: byUrl.id, entryId: byUrl.id };
    }
  }
  if (jump.numericId) {
    if (jump.kind === 'review') {
      const rev = timeline.find(
        (e) =>
          e.entryKind === 'review' &&
          (e.id === `review-${jump.numericId}` || e.id === jump.numericId),
      );
      if (rev) return { domAnchorId: rev.id, entryId: rev.id };
    } else if (jump.kind === 'comment') {
      const cmt = timeline.find(
        (e) =>
          e.entryKind === 'comment' &&
          (e.id === jump.numericId || e.id === `comment-${jump.numericId}`),
      );
      if (cmt) return { domAnchorId: cmt.id, entryId: cmt.id };
    } else if (jump.kind === 'event') {
      const evt = timeline.find(
        (e) =>
          e.entryKind === 'event' &&
          (e.id === `event-${jump.numericId}` ||
            e.id === `ev-${jump.numericId}` ||
            e.id === jump.numericId),
      );
      if (evt) return { domAnchorId: evt.id, entryId: evt.id };
    }
  }
  return null;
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
  readonly bare?: boolean;
}> = React.memo(function EntityStatePill({
  state,
  label,
  entityKind,
  compact = false,
  bare = false,
}) {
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

  if (bare) {
    return (
      <span
        data-slot="sdui-entity-state-text"
        data-entity-state={norm}
        style={pillStyle ? { color: pillStyle.color } : undefined}
        className={cn(
          'inline-flex shrink-0 items-center gap-1 text-[11.5px] font-medium select-none',
          isDraft && 'text-muted-foreground',
        )}
      >
        {icon}
        <span>{displayLabel}</span>
      </span>
    );
  }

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
  const { t, i18n } = useAppTranslation('rightSide');
  const activeLocale = i18n.language;
  const { pluginId, workspaceRoot, sessionId, repoIds, viewId, sharedStateViewId, paneIdx, reportInlineEditing } =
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
  const baseDataParams =
    props.dataParams && typeof props.dataParams === 'object' && !Array.isArray(props.dataParams)
      ? (props.dataParams as Record<string, unknown>)
      : undefined;
  const discussionDataParams = React.useMemo(
    () => (props.lazyTimeline === true ? { ...(baseDataParams ?? {}), lazyTimeline: true } : baseDataParams),
    [baseDataParams, props.lazyTimeline],
  );
  const { data: sliceData, loading: threadLoading, errorReason: threadError } = useSduiDataSlice<
    Record<string, unknown>
  >(node.dataKey, discussionDataParams, {
    polling: pollingConfig,
  });
  const overviewDataKeyProp =
    typeof props.overviewDataKey === 'string' ? props.overviewDataKey.trim() : '';
  const activeOverviewKey = !sliceData && overviewDataKeyProp ? overviewDataKeyProp : undefined;
  const { data: overviewData, loading: overviewLoading } = useSduiDataSlice<
    Record<string, unknown>
  >(activeOverviewKey, baseDataParams);

  const timelinePageDataKey =
    typeof props.timelinePageDataKey === 'string' ? props.timelinePageDataKey.trim() : '';
  const timelineChunkSize =
    typeof props.timelineChunkSize === 'number' && Number.isFinite(props.timelineChunkSize)
      ? Math.max(4, Math.min(100, Math.trunc(props.timelineChunkSize)))
      : 16;

  const [extraTimelineEntries, setExtraTimelineEntries] = React.useState<
    readonly NormalizedTimelineEntry[]
  >([]);
  const [extraAvatarMap, setExtraAvatarMap] = React.useState<Readonly<Record<string, string>>>({});
  const [remotePageOverride, setRemotePageOverride] = React.useState<{
    readonly sliceRef: unknown;
    readonly hasMore: boolean;
    readonly nextCursor: string;
    readonly nextPage: number;
  } | null>(null);
  const [loadingMoreRemote, setLoadingMoreRemote] = React.useState(false);
  const [loadMoreRemoteError, setLoadMoreRemoteError] = React.useState<string | null>(null);
  const loadingMoreRemoteRef = React.useRef(false);
  const [renderedCount, setRenderedCount] = React.useState<number>(timelineChunkSize);
  const renderedCountRef = React.useRef(renderedCount);
  renderedCountRef.current = renderedCount;
  const loadMoreSentinelRef = React.useRef<HTMLDivElement>(null);

  const inlineAvatarMap = React.useMemo(() => {
    const ovMap = extractInlineAvatarMap(overviewData);
    const fullMap = extractInlineAvatarMap(sliceData);
    const hasExtra = Object.keys(extraAvatarMap).length > 0;
    if (!ovMap && !fullMap && !hasExtra) return undefined;
    return {
      ...(ovMap ?? {}),
      ...(fullMap ?? {}),
      ...(hasExtra ? extraAvatarMap : {}),
    };
  }, [extraAvatarMap, overviewData, sliceData]);
  const avatarResolveDataKey =
    typeof props.avatarResolveDataKey === 'string' ? props.avatarResolveDataKey.trim() : undefined;
  const imageResolveDataKey =
    typeof props.imageResolveDataKey === 'string' ? props.imageResolveDataKey.trim() : undefined;
  const userHovercardDataKey =
    typeof props.userHovercardDataKey === 'string' ? props.userHovercardDataKey.trim() : undefined;
  const entityHovercardDataKey =
    typeof props.entityHovercardDataKey === 'string'
      ? props.entityHovercardDataKey.trim()
      : undefined;
  const [submitting, setSubmitting] = React.useState(false);
  const submittingRef = React.useRef(false);
  const [isEditingTitle, setIsEditingTitle] = React.useState(false);
  const [editTitle, setEditTitle] = React.useState('');
  const [savingTitle, setSavingTitle] = React.useState(false);
  const [isEditingBody, setIsEditingBody] = React.useState(false);
  const [editBody, setEditBody] = React.useState('');
  const [savingBody, setSavingBody] = React.useState(false);
  const [editingCommentId, setEditingCommentId] = React.useState<string | null>(null);
  const [editCommentBody, setEditCommentBody] = React.useState('');
  const [savingComment, setSavingComment] = React.useState(false);
  const [editingReviewId, setEditingReviewId] = React.useState<string | null>(null);
  const [editReviewBody, setEditReviewBody] = React.useState('');
  const [savingReview, setSavingReview] = React.useState(false);
  const [filterMode, setFilterMode] = React.useState<'all' | 'discussions'>('all');
  const filterModeRef = React.useRef(filterMode);
  filterModeRef.current = filterMode;
  const [highlightedAnchor, setHighlightedAnchor] = React.useState<string | null>(null);
  const [forceExpandSeqByReviewId, setForceExpandSeqByReviewId] = React.useState<
    Readonly<Record<string, number>>
  >({});
  const highlightTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingJumpRef = React.useRef<
    (SduiThreadJumpEventDetail & { readonly seq?: number }) | null
  >(null);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const replyInputRef = React.useRef<HTMLTextAreaElement>(null);

  const mergedSource = React.useMemo(() => {
    if (sliceData && typeof sliceData === 'object') {
      return overviewData && typeof overviewData === 'object'
        ? { ...props, ...overviewData, ...sliceData }
        : { ...props, ...sliceData };
    }
    if (overviewData && typeof overviewData === 'object') {
      return { ...props, ...overviewData };
    }
    return props;
  }, [overviewData, props, sliceData]);

  // 通用跨视图声明式导航属性（零业务插件硬编码）
  const diffTabStateKey =
    typeof props.diffTabStateKey === 'string' ? props.diffTabStateKey.trim() : '';
  const diffTabValue =
    typeof props.diffTabValue === 'string' && props.diffTabValue.trim()
      ? props.diffTabValue.trim()
      : 'changes';
  const checksTabValue =
    typeof props.checksTabValue === 'string' && props.checksTabValue.trim()
      ? props.checksTabValue.trim()
      : 'checks';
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
  const editCommentActionId =
    typeof props.editCommentActionId === 'string' ? props.editCommentActionId.trim() : '';
  const deleteCommentActionId =
    typeof props.deleteCommentActionId === 'string' ? props.deleteCommentActionId.trim() : '';
  const editReviewActionId =
    typeof props.editReviewActionId === 'string' ? props.editReviewActionId.trim() : '';
  const mergeActionId =
    typeof props.mergeActionId === 'string' ? props.mergeActionId.trim() : '';
  const updateBranchActionId =
    typeof props.updateBranchActionId === 'string' ? props.updateBranchActionId.trim() : '';
  const toggleDraftActionId =
    typeof props.toggleDraftActionId === 'string' ? props.toggleDraftActionId.trim() : '';

  const entityKind = String(mergedSource.entityKind ?? '').trim().toLowerCase();
  const repoSlug = String(mergedSource.repo ?? '').trim();
  const number = Math.max(0, Math.trunc(Number(mergedSource.number ?? 0) || 0));
  const entityWebUrl = String(mergedSource.url ?? '').trim();
  const viewerLogin = String(mergedSource.viewerLogin ?? '').trim();
  const viewerAuthenticated =
    typeof mergedSource.viewerAuthenticated === 'boolean'
      ? mergedSource.viewerAuthenticated
      : undefined;
  const lifecycle = React.useMemo(
    () => normalizeLifecycleInfo(mergedSource.lifecycle),
    [mergedSource.lifecycle],
  );
  const rawTitle = String(mergedSource.title ?? mergedSource.bodyTitle ?? '').trim();
  const displayTitle = stripLeadingNumberPrefix(rawTitle, number);
  const entityState = String(mergedSource.state ?? '').trim();
  const entityStateReason = String(mergedSource.stateReason ?? '').trim();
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

  const isAnyInlineEditing =
    isEditingTitle || isEditingBody || editingCommentId !== null || editingReviewId !== null;

  const entityIdentityKey = `${canonicalViewId}::${repoSlug}#${number}`;
  const prevEntityIdentityRef = React.useRef(entityIdentityKey);
  React.useEffect(() => {
    if (prevEntityIdentityRef.current !== entityIdentityKey) {
      prevEntityIdentityRef.current = entityIdentityKey;
      setIsEditingTitle(false);
      setIsEditingBody(false);
      setEditingCommentId(null);
      setEditingReviewId(null);
      setEditTitle('');
      setEditBody('');
      setEditCommentBody('');
      setEditReviewBody('');
      setFilterMode('all');
      setHighlightedAnchor(null);
      setExtraTimelineEntries([]);
      setExtraAvatarMap({});
      setRemotePageOverride(null);
      setLoadMoreRemoteError(null);
      setRenderedCount(timelineChunkSize);
      reportInlineEditing?.(false);
    }
  }, [entityIdentityKey, reportInlineEditing, timelineChunkSize]);

  React.useEffect(() => {
    reportInlineEditing?.(isAnyInlineEditing);
    return () => {
      if (isAnyInlineEditing) reportInlineEditing?.(false);
    };
  }, [isAnyInlineEditing, reportInlineEditing]);

  // 仅当真实切片数据已到达且 (repo, number) 与当前视图身份精确匹配时，回写顶部多视图标签元信息，
  // 杜绝跨 Tab 切换瞬间旧切片残影污染新 Tab；若 `issue-` 视图水合后确认实为 PR，自动原地升格至完整 PR Sheet 视图。
  const promotedPrViewRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!sliceData || !pluginId || !canonicalViewId || canonicalViewId === 'main') return;
    const viewNorm = normalizePluginViewTabIdentity(canonicalViewId);
    if (viewNorm?.repo && repoSlug && viewNorm.repo.toLowerCase() !== repoSlug.toLowerCase()) {
      return;
    }
    if (viewNorm?.refLabel && number > 0 && viewNorm.refLabel !== `#${number}`) {
      return;
    }
    if (displayTitle || entityState || entityKind || entityWebUrl) {
      useUiStore.getState().updatePluginViewTabMetaInPane(paneIdx, pluginId, canonicalViewId, {
        ...(displayTitle ? { title: displayTitle } : {}),
        ...(entityState ? { entityState } : {}),
        ...(entityKind ? { entityKind } : {}),
        ...(entityWebUrl ? { canonicalUrl: entityWebUrl } : {}),
      });
      if (entityState) {
        const conn = useConnectionStore.getState();
        const syncHostIds = [
          conn.focusedNodeId,
          conn.activeNodeId,
          conn.connection.endpointAddress,
          'default',
        ].filter((h): h is string => Boolean(h && h.trim()));
        emitLivePluginEntitySnapshots(syncHostIds, [
          {
            pluginId,
            ...(entityWebUrl ? { canonicalUrl: entityWebUrl } : {}),
            openViewId: canonicalViewId,
            ...(entityKind ? { kind: entityKind } : {}),
            state: entityState,
            ...(entityStateReason ? { stateReason: entityStateReason } : {}),
            ...(stateLabel ? { stateLabel } : {}),
            ...(displayTitle ? { title: displayTitle } : {}),
          },
        ]);
      }
    }
    if (
      entityKind === 'pr' &&
      /^issue-/i.test(canonicalViewId) &&
      promotedPrViewRef.current !== canonicalViewId
    ) {
      promotedPrViewRef.current = canonicalViewId;
      const upgradedViewId = canonicalViewId.replace(/^issue-/i, 'pr-');
      useUiStore.getState().openPluginInPane(paneIdx, pluginId, {
        viewId: upgradedViewId,
        openSheet: true,
        ...(displayTitle ? { optimisticTitle: displayTitle } : {}),
        ...(entityWebUrl ? { canonicalUrl: entityWebUrl } : {}),
        entityKind: 'pr',
        ...(entityState ? { entityState } : {}),
      });
    }
  }, [
    canonicalViewId,
    displayTitle,
    entityKind,
    entityState,
    entityStateReason,
    entityWebUrl,
    number,
    paneIdx,
    pluginId,
    repoSlug,
    sliceData,
    stateLabel,
  ]);

  const handleStartEditTitle = React.useCallback(() => {
    setEditTitle(displayTitle);
    setIsEditingTitle(true);
  }, [displayTitle]);

  const handleCancelEditTitle = React.useCallback(() => {
    setIsEditingTitle(false);
  }, []);

  const handleSaveEditTitle = React.useCallback(async () => {
    const cleanTitle = editTitle.trim();
    if (!editContentActionId || !cleanTitle || savingTitle) return;
    setSavingTitle(true);
    try {
      const ok = await onAction({
        actionId: editContentActionId,
        actionKind: 'call_plugin_action',
        payloadJson: JSON.stringify({
          repo: repoSlug,
          number,
          title: cleanTitle,
        }),
      });
      if (ok !== false) {
        setIsEditingTitle(false);
      }
    } finally {
      setSavingTitle(false);
    }
  }, [editContentActionId, editTitle, number, onAction, repoSlug, savingTitle]);

  const handleStartEditBody = React.useCallback(() => {
    setEditBody(bodyRaw);
    setIsEditingBody(true);
  }, [bodyRaw]);

  const handleCancelEditBody = React.useCallback(() => {
    setIsEditingBody(false);
  }, []);

  const handleSaveEditBody = React.useCallback(async () => {
    if (!editContentActionId || savingBody) return;
    setSavingBody(true);
    try {
      const ok = await onAction({
        actionId: editContentActionId,
        actionKind: 'call_plugin_action',
        payloadJson: JSON.stringify({
          repo: repoSlug,
          number,
          body: editBody,
        }),
      });
      if (ok !== false) {
        setIsEditingBody(false);
      }
    } finally {
      setSavingBody(false);
    }
  }, [editBody, editContentActionId, number, onAction, repoSlug, savingBody]);

  const handleQuoteMarkdown = React.useCallback(
    (sourceText: string) => {
      const trimmed = sourceText.trim();
      if (!trimmed) return;
      const quoted = trimmed
        .split(/\r?\n/)
        .map((ln) => `> ${ln}`)
        .join('\n');
      const existing = replyDraft.trimEnd();
      const nextDraft = existing ? `${existing}\n\n${quoted}\n\n` : `${quoted}\n\n`;
      setReplyDraft(draftViewKey, nextDraft);
      replyInputRef.current?.focus();
    },
    [draftViewKey, replyDraft, setReplyDraft],
  );

  const handleSaveEditComment = React.useCallback(
    async (commentId: number) => {
      const clean = editCommentBody.trim();
      if (!editCommentActionId || commentId <= 0 || !clean || savingComment) return;
      setSavingComment(true);
      try {
        const ok = await onAction({
          actionId: editCommentActionId,
          actionKind: 'call_plugin_action',
          payloadJson: JSON.stringify({
            repo: repoSlug,
            number,
            commentId,
            body: editCommentBody,
          }),
        });
        if (ok !== false) {
          setEditingCommentId(null);
          setEditCommentBody('');
        }
      } finally {
        setSavingComment(false);
      }
    },
    [editCommentActionId, editCommentBody, number, onAction, repoSlug, savingComment],
  );

  const handleDeleteComment = React.useCallback(
    async (commentId: number): Promise<boolean> => {
      if (!deleteCommentActionId || commentId <= 0) return false;
      const ok = await onAction({
        actionId: deleteCommentActionId,
        actionKind: 'call_plugin_action',
        payloadJson: JSON.stringify({
          repo: repoSlug,
          number,
          commentId,
        }),
      });
      return ok !== false;
    },
    [deleteCommentActionId, number, onAction, repoSlug],
  );

  const handleSaveEditReview = React.useCallback(
    async (reviewId: number) => {
      const clean = editReviewBody.trim();
      if (!editReviewActionId || reviewId <= 0 || !clean || savingReview) return;
      setSavingReview(true);
      try {
        const ok = await onAction({
          actionId: editReviewActionId,
          actionKind: 'call_plugin_action',
          payloadJson: JSON.stringify({
            repo: repoSlug,
            number,
            reviewId,
            body: editReviewBody,
          }),
        });
        if (ok !== false) {
          setEditingReviewId(null);
          setEditReviewBody('');
        }
      } finally {
        setSavingReview(false);
      }
    },
    [editReviewActionId, editReviewBody, number, onAction, repoSlug, savingReview],
  );
  const participantFallback = t('sdui.thread.participantFallback');

  const baseTimeline = React.useMemo(
    () =>
      normalizeThreadTimeline(
        mergedSource.timeline,
        mergedSource.comments,
        participantFallback,
      ),
    [mergedSource.comments, mergedSource.timeline, participantFallback],
  );
  const timeline = React.useMemo(() => {
    if (extraTimelineEntries.length === 0) return baseTimeline;
    const seen = new Set<string>(baseTimeline.map((e) => e.id));
    const mergedList = [...baseTimeline];
    for (const extra of extraTimelineEntries) {
      if (!seen.has(extra.id)) {
        seen.add(extra.id);
        mergedList.push(extra);
      }
    }
    return mergedList;
  }, [baseTimeline, extraTimelineEntries]);
  const timelineRef = React.useRef(timeline);
  timelineRef.current = timeline;

  const baseTimelineMeta = React.useMemo(() => {
    const raw = mergedSource.timelineMeta;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { totalCount: 0, shownCount: 0, hasMore: false, nextCursor: '', nextPage: 0 };
    }
    const rec = raw as Record<string, unknown>;
    return {
      totalCount: Math.max(0, Math.trunc(Number(rec.totalCount ?? 0) || 0)),
      shownCount: Math.max(0, Math.trunc(Number(rec.shownCount ?? 0) || 0)),
      hasMore: rec.hasMore === true,
      nextCursor: typeof rec.nextCursor === 'string' ? rec.nextCursor.trim() : '',
      nextPage: Math.max(0, Math.trunc(Number(rec.nextPage ?? 0) || 0)),
    };
  }, [mergedSource.timelineMeta]);

  const effectiveRemoteMeta =
    remotePageOverride && remotePageOverride.sliceRef === sliceData
      ? remotePageOverride
      : {
          hasMore: baseTimelineMeta.hasMore,
          nextCursor: baseTimelineMeta.nextCursor,
          nextPage: baseTimelineMeta.nextPage,
        };
  const effectiveRemoteHasMore = Boolean(
    timelinePageDataKey &&
      effectiveRemoteMeta.hasMore &&
      (effectiveRemoteMeta.nextCursor || effectiveRemoteMeta.nextPage > 0),
  );
  const effectiveRemoteHasMoreRef = React.useRef(effectiveRemoteHasMore);
  effectiveRemoteHasMoreRef.current = effectiveRemoteHasMore;

  const previewCommentsCount = Math.max(
    0,
    Math.trunc(Number(mergedSource.commentsCount ?? 0) || 0),
  );

  const reviewsSummary = React.useMemo(
    () => normalizeReviewsSummary(mergedSource.reviewsSummary),
    [mergedSource.reviewsSummary],
  );
  const readinessLifecycle = React.useMemo(
    () => normalizePrReadinessLifecycle(mergedSource.lifecycle),
    [mergedSource.lifecycle],
  );
  const readinessChecksSummary = React.useMemo(
    () => normalizePrChecksSummary(mergedSource.checksSummary),
    [mergedSource.checksSummary],
  );
  const readinessCodeOwners = React.useMemo(
    () => normalizeCodeOwners(mergedSource.codeOwners),
    [mergedSource.codeOwners],
  );

  const {
    commentOrdinals,
    commentCount,
    reviewCount,
    hasNonDiscussionEntries,
    latestReviewAnchorId,
    firstUnresolvedReviewAnchorId,
    firstDiscussionAnchorId,
  } = React.useMemo(() => {
    const ordinals = new Map<string, number>();
    let cCount = 0;
    let rCount = 0;
    let nonDisc = false;
    let latestRev: string | null = null;
    let firstUnresolved: string | null = null;
    let firstDisc: string | null = null;
    for (const entry of timeline) {
      if (entry.entryKind === 'comment') {
        cCount += 1;
        ordinals.set(entry.id, cCount);
        if (!firstDisc) firstDisc = entry.id;
      } else if (entry.entryKind === 'review') {
        rCount += 1;
        latestRev = entry.id;
        if (!firstDisc) firstDisc = entry.id;
        if (!firstUnresolved && entry.inlineComments?.some((ic) => !ic.resolved)) {
          firstUnresolved = entry.id;
        }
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
      firstUnresolvedReviewAnchorId: firstUnresolved,
      firstDiscussionAnchorId: firstDisc,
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
  const visibleTimelineRef = React.useRef(visibleTimeline);
  visibleTimelineRef.current = visibleTimeline;

  const effectiveRenderedCount = Math.min(visibleTimeline.length, renderedCount);
  const renderedTimeline = React.useMemo(
    () => visibleTimeline.slice(0, effectiveRenderedCount),
    [effectiveRenderedCount, visibleTimeline],
  );
  const hasLocalMore = effectiveRenderedCount < visibleTimeline.length;
  const hasAnyMore = hasLocalMore || effectiveRemoteHasMore;
  const totalKnownTimelineCount = Math.max(
    visibleTimeline.length,
    filterMode === 'all' ? baseTimelineMeta.totalCount : visibleTimeline.length,
  );

  // 切换筛选模式时重置初始渲染窗口，避免切回「全部动态」一次性渲染全部节点卡主线程
  const prevFilterModeRef = React.useRef(filterMode);
  React.useEffect(() => {
    if (prevFilterModeRef.current !== filterMode) {
      prevFilterModeRef.current = filterMode;
      setRenderedCount(timelineChunkSize);
    }
  }, [filterMode, timelineChunkSize]);

  const loadNextRemotePage = React.useCallback(async (): Promise<boolean> => {
    if (
      !timelinePageDataKey ||
      !pluginId ||
      !effectiveRemoteMeta.hasMore ||
      loadingMoreRemoteRef.current
    ) {
      return false;
    }
    const cursor = effectiveRemoteMeta.nextCursor;
    const nextPage = effectiveRemoteMeta.nextPage;
    if (!cursor && nextPage <= 0) return false;

    loadingMoreRemoteRef.current = true;
    setLoadingMoreRemote(true);
    setLoadMoreRemoteError(null);
    const activeSliceAtStart = sliceData;
    try {
      const pageParams: Record<string, unknown> = {
        ...(baseDataParams ?? {}),
        ...(cursor ? { cursor } : { page: nextPage }),
      };
      const res = await usePluginStore.getState().queryPluginData({
        pluginId,
        workspaceRoot,
        sessionId,
        ...(repoIds && repoIds.length > 0 ? { repoIds } : {}),
        dataKey: timelinePageDataKey,
        paramsJson: JSON.stringify(pageParams),
      });
      if (res.errorReason || !res.payloadJson) {
        setLoadMoreRemoteError(res.errorReason || 'load_more_failed');
        return false;
      }
      const parsed = JSON.parse(res.payloadJson) as Record<string, unknown>;
      const pageEntries = normalizeThreadTimeline(parsed.timeline, undefined, participantFallback);
      const pageAvatars = extractInlineAvatarMap(parsed);
      const metaRaw =
        parsed.timelineMeta && typeof parsed.timelineMeta === 'object'
          ? (parsed.timelineMeta as Record<string, unknown>)
          : {};
      const nextHasMore = metaRaw.hasMore === true;
      const nextCur = typeof metaRaw.nextCursor === 'string' ? metaRaw.nextCursor.trim() : '';
      const nextPg = Math.max(0, Math.trunc(Number(metaRaw.nextPage ?? 0) || 0));

      if (pageEntries.length > 0) {
        setExtraTimelineEntries((prev) => {
          const seen = new Set(prev.map((e) => e.id));
          const merged = [...prev];
          for (const item of pageEntries) {
            if (!seen.has(item.id)) {
              seen.add(item.id);
              merged.push(item);
            }
          }
          return merged;
        });
        setRenderedCount((c) => c + timelineChunkSize);
      }
      if (pageAvatars && Object.keys(pageAvatars).length > 0) {
        setExtraAvatarMap((prev) => ({ ...prev, ...pageAvatars }));
      }
      setRemotePageOverride({
        sliceRef: activeSliceAtStart,
        hasMore: nextHasMore && Boolean(nextCur || nextPg > 0),
        nextCursor: nextCur,
        nextPage: nextPg,
      });
      return true;
    } catch {
      setLoadMoreRemoteError('load_more_failed');
      return false;
    } finally {
      loadingMoreRemoteRef.current = false;
      setLoadingMoreRemote(false);
    }
  }, [
    baseDataParams,
    effectiveRemoteMeta.hasMore,
    effectiveRemoteMeta.nextCursor,
    effectiveRemoteMeta.nextPage,
    participantFallback,
    pluginId,
    repoIds,
    sessionId,
    sliceData,
    timelineChunkSize,
    timelinePageDataKey,
    workspaceRoot,
  ]);
  const loadNextRemotePageRef = React.useRef(loadNextRemotePage);
  loadNextRemotePageRef.current = loadNextRemotePage;

  const handleLoadMoreTimeline = React.useCallback(() => {
    if (renderedCountRef.current < visibleTimelineRef.current.length) {
      setRenderedCount((prev) => prev + timelineChunkSize);
      return;
    }
    if (effectiveRemoteHasMoreRef.current) {
      void loadNextRemotePageRef.current();
    }
  }, [timelineChunkSize]);

  const handleExpandAllLocalTimeline = React.useCallback(() => {
    setRenderedCount(Math.max(renderedCountRef.current, visibleTimelineRef.current.length));
  }, []);

  // 滚动接近已挂载时间线底部（提前 280px）时自动渐进展开下一批或触发远端分页续拉
  React.useEffect(() => {
    if (!hasAnyMore || loadingMoreRemote || loadMoreRemoteError) return;
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          handleLoadMoreTimeline();
        }
      },
      {
        root: scrollRef.current ?? null,
        rootMargin: '280px 0px',
      },
    );
    observer.observe(sentinel);
    return () => {
      observer.disconnect();
    };
  }, [
    effectiveRenderedCount,
    handleLoadMoreTimeline,
    hasAnyMore,
    loadMoreRemoteError,
    loadingMoreRemote,
  ]);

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
      target.scrollIntoView({
        behavior: 'smooth',
        block: anchorId === 'root' ? 'start' : 'center',
      });
    }
    setHighlightedAnchor(anchorId);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      highlightTimerRef.current = null;
      setHighlightedAnchor(null);
    }, 2200);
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

  const handleOpenReadinessChecks = React.useMemo(
    () =>
      diffTabStateKey
        ? () => {
            onStateChange(diffTabStateKey, checksTabValue);
          }
        : undefined,
    [checksTabValue, diffTabStateKey, onStateChange],
  );

  const handleOpenReadinessComments = React.useCallback(() => {
    if (firstUnresolvedReviewAnchorId) {
      performAnchorScroll(firstUnresolvedReviewAnchorId);
      return;
    }
    if ((readinessLifecycle?.unresolvedThreadCount ?? 0) > 0 && diffTabStateKey) {
      onStateChange(diffTabStateKey, diffTabValue);
      return;
    }
    if (firstDiscussionAnchorId) {
      performAnchorScroll(firstDiscussionAnchorId);
      return;
    }
    replyInputRef.current?.focus();
  }, [
    diffTabStateKey,
    diffTabValue,
    firstDiscussionAnchorId,
    firstUnresolvedReviewAnchorId,
    onStateChange,
    performAnchorScroll,
    readinessLifecycle?.unresolvedThreadCount,
  ]);

  const handleOpenReadinessApprovals = React.useMemo(() => {
    if (latestReviewAnchorId) {
      return () => {
        performAnchorScroll(latestReviewAnchorId);
      };
    }
    if (diffTabStateKey) {
      return () => {
        onStateChange(diffTabStateKey, diffTabValue);
      };
    }
    return undefined;
  }, [diffTabStateKey, diffTabValue, latestReviewAnchorId, onStateChange, performAnchorScroll]);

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

  const effectiveJumpViewId = React.useMemo(() => {
    if (canonicalViewId) return canonicalViewId;
    if (repoSlug && number > 0) {
      return `${entityKind === 'pr' ? 'pr' : 'issue'}-${repoSlug}#${number}`;
    }
    return '';
  }, [canonicalViewId, entityKind, number, repoSlug]);

  const tryExecuteThreadJump = React.useCallback(
    (
      jump: SduiThreadJumpEventDetail & { readonly seq?: number },
    ): 'scrolled' | 'deferred' | 'missed' => {
      const resolved = resolveTimelineJumpTarget(jump, timelineRef.current);
      const targetAnchorId = resolved?.domAnchorId ?? jump.anchorId;

      let stateMigrated = false;
      // 若目标为折叠中的审阅行级批注（#discussion_r*），递增该审阅卡展开序号（支持手动折叠后二次重展）。
      if (resolved?.expandReviewId) {
        const revId = resolved.expandReviewId;
        const alreadyMounted = Boolean(
          scrollRef.current?.querySelector(`[data-thread-anchor="${CSS.escape(targetAnchorId)}"]`),
        );
        if (!alreadyMounted) {
          stateMigrated = true;
          setForceExpandSeqByReviewId((prev) => ({
            ...prev,
            [revId]: (prev[revId] ?? 0) + 1,
          }));
        }
      }
      // 若目标被「仅看审阅与评论」筛选隐藏（例如 #event-* 锚点），先自动切回「全部动态」。
      if (
        resolved?.entryId &&
        filterModeRef.current === 'discussions' &&
        !timelineRef.current.some(
          (e) =>
            e.id === resolved.entryId && (e.entryKind === 'comment' || e.entryKind === 'review'),
        )
      ) {
        setFilterMode('all');
        return 'deferred';
      }
      // 若目标位于尚未渐进挂载的懒渲染窗口之后，自动一次性扩窗覆盖目标条目再滚动定位。
      if (resolved?.entryId) {
        const listForLookup =
          filterModeRef.current === 'discussions'
            ? visibleTimelineRef.current
            : timelineRef.current;
        const targetIdx = listForLookup.findIndex((e) => e.id === resolved.entryId);
        if (targetIdx >= renderedCountRef.current) {
          setRenderedCount(Math.max(renderedCountRef.current, targetIdx + 6));
          return 'deferred';
        }
      } else if (
        targetAnchorId !== 'root' &&
        effectiveRemoteHasMoreRef.current &&
        !loadingMoreRemoteRef.current
      ) {
        // 若当前已拉取页未命中目标锚点且远端还有分页，自动后台续拉下一页直到命中或结束。
        void loadNextRemotePageRef.current();
        return 'deferred';
      }
      if (performAnchorScroll(targetAnchorId)) {
        if (jump.seq !== undefined) {
          consumePendingSduiThreadJump(jump.seq);
        }
        return 'scrolled';
      }
      return stateMigrated ? 'deferred' : 'missed';
    },
    [performAnchorScroll],
  );

  const handleJumpReadinessAnchor = React.useCallback(
    (anchorId: string) => {
      const clean = anchorId.trim();
      if (!clean) return;
      const detail: SduiThreadJumpEventDetail = {
        anchorId: clean,
        ...(effectiveJumpViewId ? { viewId: effectiveJumpViewId } : {}),
      };
      if (tryExecuteThreadJump(detail) === 'scrolled') {
        pendingJumpRef.current = null;
        return;
      }
      pendingJumpRef.current = detail;
    },
    [effectiveJumpViewId, tryExecuteThreadJump],
  );

  // 监听外部链接与右侧目录触发的评论/审阅定位事件，并支持首次打开详情时的待定位队列。
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleJump = (ev: Event) => {
      const detail = (ev as CustomEvent<SduiThreadJumpEventDetail>).detail;
      if (!detail?.anchorId) return;
      if (!isMatchingJumpView(detail.viewId, effectiveJumpViewId)) {
        return;
      }
      const queued: PendingSduiThreadJump | null = effectiveJumpViewId
        ? peekPendingSduiThreadJump(effectiveJumpViewId)
        : null;
      const candidate =
        queued && queued.anchorId === detail.anchorId
          ? queued
          : { ...detail };
      if (tryExecuteThreadJump(candidate) === 'scrolled') {
        pendingJumpRef.current = null;
        return;
      }
      pendingJumpRef.current = candidate;
    };
    window.addEventListener(SDUI_THREAD_JUMP_EVENT, handleJump);
    return () => {
      window.removeEventListener(SDUI_THREAD_JUMP_EVENT, handleJump);
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }
    };
  }, [effectiveJumpViewId, tryExecuteThreadJump]);

  // 切换详情视图时清空旧视图的强制展开状态与陈旧待跳句柄
  React.useEffect(() => {
    setForceExpandSeqByReviewId({});
    pendingJumpRef.current = null;
  }, [effectiveJumpViewId]);

  // 挂载完成、讨论切片异步水合、筛选切回或行级批注展开后，立即消费当前视图的待定位跳转。
  React.useEffect(() => {
    const queued = effectiveJumpViewId ? peekPendingSduiThreadJump(effectiveJumpViewId) : null;
    const activeJump = pendingJumpRef.current ?? queued;
    if (!activeJump) return;
    if (!isMatchingJumpView(activeJump.viewId, effectiveJumpViewId)) {
      pendingJumpRef.current = null;
      return;
    }
    const firstTry = tryExecuteThreadJump(activeJump);
    if (firstTry === 'scrolled') {
      pendingJumpRef.current = null;
      return;
    }
    pendingJumpRef.current = activeJump;
    if (typeof requestAnimationFrame !== 'function') return;
    const rafId = requestAnimationFrame(() => {
      const latest =
        pendingJumpRef.current ??
        (effectiveJumpViewId ? peekPendingSduiThreadJump(effectiveJumpViewId) : null);
      if (!latest) return;
      const secondTry = tryExecuteThreadJump(latest);
      if (secondTry === 'scrolled') {
        pendingJumpRef.current = null;
      } else if (
        secondTry === 'missed' &&
        !threadLoading &&
        !loadingMoreRemote &&
        !effectiveRemoteHasMore &&
        sliceData !== null
      ) {
        // 讨论切片与远端分页均已就绪且无待展折叠项仍未找到目标锚点，主动消费并释放避免长驻挂起
        if (latest.seq !== undefined) {
          consumePendingSduiThreadJump(latest.seq);
        }
        pendingJumpRef.current = null;
      }
    });
    return () => {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
    };
  }, [
    effectiveJumpViewId,
    effectiveRemoteHasMore,
    effectiveRenderedCount,
    filterMode,
    forceExpandSeqByReviewId,
    loadingMoreRemote,
    sliceData,
    threadLoading,
    tryExecuteThreadJump,
    visibleTimeline,
  ]);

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

  const isInitialLoading =
    (threadLoading || overviewLoading) && !displayTitle && !bodyMarkdown && timeline.length === 0;
  const isDiscussionAsyncLoading = Boolean(
    node.dataKey &&
      !sliceData &&
      threadLoading &&
      !threadError &&
      (displayTitle || bodyMarkdown || bodyAuthor),
  );
  const hasHeader = Boolean(displayTitle || number > 0 || entityState);
  const isArchived = lifecycle?.repoArchived === true;
  const isUnauthenticated = viewerAuthenticated === false;
  const viewerHasModerationPerm =
    lifecycle?.viewerPermission === 'WRITE' ||
    lifecycle?.viewerPermission === 'MAINTAIN' ||
    lifecycle?.viewerPermission === 'ADMIN';
  const viewerIsBodyAuthor = Boolean(
    viewerLogin && bodyAuthor && viewerLogin.toLowerCase() === bodyAuthor.toLowerCase(),
  );
  const canEditContent =
    Boolean(editContentActionId) &&
    !isInitialLoading &&
    !threadError &&
    !isArchived &&
    !isUnauthenticated &&
    Boolean(displayTitle || bodyAuthor || entityState) &&
    (lifecycle?.viewerCanUpdate === true ||
      (lifecycle?.viewerCanUpdate !== false &&
        (!viewerLogin || !bodyAuthor || viewerIsBodyAuthor || viewerHasModerationPerm)));
  const canQuoteToReply = Boolean(replyActionId) && !isArchived && !isUnauthenticated;

  const seededHoverUsers = React.useMemo<ResolvedEntityUserHoverInfo[]>(() => {
    const out: ResolvedEntityUserHoverInfo[] = [];
    if (bodyAuthor) {
      out.push({
        login: bodyAuthor,
        ...(bodyAuthorAvatar ? { avatarUrl: bodyAuthorAvatar } : {}),
        ...(bodyAuthorStatus?.indicatesLimitedAvailability ? { statusBusy: true } : {}),
        ...(bodyAuthorStatus?.emoji ? { statusEmoji: bodyAuthorStatus.emoji } : {}),
        ...(bodyAuthorStatus?.message ? { statusMessage: bodyAuthorStatus.message } : {}),
      });
    }
    for (const u of normalizeEntityUsers(mergedSource.assignees)) {
      out.push({
        login: u.login,
        ...(u.name ? { name: u.name } : {}),
        ...(u.avatarUrl ? { avatarUrl: u.avatarUrl } : {}),
        ...(u.statusBusy ? { statusBusy: true } : {}),
        ...(u.statusEmoji ? { statusEmoji: u.statusEmoji } : {}),
        ...(u.statusMessage ? { statusMessage: u.statusMessage } : {}),
      });
    }
    for (const rev of reviewsSummary?.reviewers ?? []) {
      if (rev.isTeam) continue;
      out.push({
        login: rev.login,
        ...(rev.avatarUrl ? { avatarUrl: rev.avatarUrl } : {}),
        ...(rev.statusBusy ? { statusBusy: true } : {}),
        ...(rev.statusEmoji ? { statusEmoji: rev.statusEmoji } : {}),
        ...(rev.statusMessage ? { statusMessage: rev.statusMessage } : {}),
      });
    }
    for (const entry of timeline) {
      if (entry.entryKind === 'comment' || entry.entryKind === 'review') {
        if (entry.author) {
          out.push({
            login: entry.author,
            ...(entry.authorAvatar ? { avatarUrl: entry.authorAvatar } : {}),
          });
        }
      }
    }
    return out;
  }, [
    bodyAuthor,
    bodyAuthorAvatar,
    bodyAuthorStatus,
    mergedSource.assignees,
    reviewsSummary?.reviewers,
    timeline,
  ]);

  const threadHydrateBlurRef = useSduiBlurTransition<HTMLDivElement>(
    isInitialLoading ? 'loading' : 'ready',
    {
      radiusPx: 2.4,
      yPx: 0,
      fromOpacity: 0.36,
      durationMs: 190,
    },
  );
  const timelineFilterBlurRef = useSduiBlurTransition<HTMLDivElement>(
    `${filterMode}::${isDiscussionAsyncLoading ? 'async-loading' : 'ready'}`,
    {
      radiusPx: 2.2,
      yPx: 0,
      fromOpacity: 0.4,
      durationMs: 180,
    },
  );

  const stageRootRef = React.useRef<HTMLDivElement | null>(null);
  const detailStageWidth = usePluginDetailStageWidth(stageRootRef);

  return (
    <SduiRemoteImageProvider resolveDataKey={imageResolveDataKey}>
    <SduiEntityRefProvider
      viewerLogin={viewerLogin || undefined}
      defaultRepo={repoSlug || undefined}
      userHovercardDataKey={userHovercardDataKey}
      entityHovercardDataKey={entityHovercardDataKey}
      inlineAvatarMap={inlineAvatarMap}
      seededUsers={seededHoverUsers}
      openItemActionId={openItemActionId || undefined}
      onAction={onAction}
    >
    <div
      ref={stageRootRef}
      data-sdui-node={node.id}
      data-sdui-kind="comment_thread"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
    >
      <div className="relative flex min-h-0 flex-1 flex-col">
        <SduiThreadWidthResizeHandles widthState={detailStageWidth} />
        <div
          ref={scrollRef}
          className="min-h-0 flex-1 overflow-y-auto px-6"
        >
          <div
            ref={threadHydrateBlurRef}
            style={detailStageWidth.maxWidthStyle}
            className="mx-auto w-full pt-5 pb-4"
          >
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
              {/* 顶部元信息行（双胶囊 + 仓库名左置，#编号右置）+ 悬停裸图标编辑标题 + 精简副信息行 */}
              {hasHeader ? (
                <header
                  data-slot="sdui-thread-header"
                  className="mb-5 space-y-2 border-b border-border/60 pb-4"
                >
                  <div
                    data-slot="sdui-thread-header-top"
                    className="flex flex-wrap items-center justify-between gap-2 select-none"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      {entityState ? (
                        <EntityStatePill
                          state={entityState}
                          label={stateLabel}
                          entityKind={entityKind}
                          compact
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
                              'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium tx-fast cursor-pointer hover:opacity-85',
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
                              'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium',
                              reviewDecisionSpec.className,
                            )}
                          >
                            {reviewDecisionSpec.icon}
                            <span>{reviewDecisionSpec.label}</span>
                          </span>
                        )
                      ) : null}
                      {repoSlug ? (
                        <span className="truncate font-mono text-[11.5px] text-muted-foreground">
                          {repoSlug}
                        </span>
                      ) : null}
                    </div>
                    {number > 0 ? (
                      <span
                        data-slot="sdui-thread-header-number"
                        className="shrink-0 font-mono text-[12px] font-medium text-muted-foreground/80 tabular-nums"
                      >
                        #{number}
                      </span>
                    ) : null}
                  </div>

                  <div className="group/title flex items-center justify-between gap-2">
                    {isEditingTitle ? (
                      <div
                        data-slot="sdui-thread-title-editor"
                        className="flex min-w-0 flex-1 items-center gap-1.5"
                      >
                        <input
                          type="text"
                          data-sdui-edit-title-input="true"
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleSaveEditTitle();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              handleCancelEditTitle();
                            }
                          }}
                          placeholder={t('sdui.thread.editTitlePlaceholder')}
                          className="min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 py-1 text-[17px] font-semibold leading-snug text-foreground outline-none select-text focus:border-ring"
                        />
                        <button
                          type="button"
                          data-sdui-edit-title-save-btn="true"
                          disabled={!editTitle.trim() || savingTitle}
                          title={t('sdui.thread.editContentSave')}
                          aria-label={t('sdui.thread.editContentSave')}
                          onClick={() => void handleSaveEditTitle()}
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          {savingTitle ? (
                            <Loader2 className="size-3 animate-spin" />
                          ) : (
                            <Check className="size-3" strokeWidth={2.2} />
                          )}
                          <span>{t('sdui.thread.editContentSave')}</span>
                        </button>
                        <button
                          type="button"
                          data-sdui-edit-title-cancel-btn="true"
                          disabled={savingTitle}
                          title={t('sdui.review.cancel')}
                          aria-label={t('sdui.review.cancel')}
                          onClick={handleCancelEditTitle}
                          className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:opacity-45"
                        >
                          <X className="size-3.5" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <h2 className="min-w-0 flex-1 text-[19px] font-semibold leading-snug tracking-tight text-foreground select-text">
                          {displayTitle || (number > 0 ? `#${number}` : '')}
                        </h2>
                        {canEditContent ? (
                          <button
                            type="button"
                            data-sdui-edit-title-btn="true"
                            title={t('sdui.thread.editTitleBtn')}
                            aria-label={t('sdui.thread.editTitleBtn')}
                            onClick={handleStartEditTitle}
                            className="inline-flex size-6 shrink-0 items-center justify-center text-muted-foreground/75 opacity-0 transition-opacity duration-150 cursor-pointer select-none group-hover/title:opacity-100 focus-visible:opacity-100 hover:text-foreground"
                          >
                            <Pencil className="size-3.5" strokeWidth={1.85} />
                          </button>
                        ) : null}
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[12px] text-muted-foreground select-none">
                    {branchFlow ? (
                      <span className="inline-flex items-center rounded-md border border-border/70 bg-muted/50 px-2 py-0.5 font-mono text-[11px] text-foreground/85">
                        {branchFlow}
                      </span>
                    ) : null}
                    {bodyAuthor ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="font-medium text-foreground">{bodyAuthor}</span>
                        {bodyCreatedAt ? (
                          <span title={formatLocalizedDateTimeTooltip(bodyCreatedAt, activeLocale)}>
                            {t('sdui.thread.createdAt', {
                              time: formatLocalizedDateTimeString(bodyCreatedAt, activeLocale),
                            })}
                          </span>
                        ) : null}
                      </span>
                    ) : bodyCreatedAt ? (
                      <span title={formatLocalizedDateTimeTooltip(bodyCreatedAt, activeLocale)}>
                        {t('sdui.thread.createdAt', {
                          time: formatLocalizedDateTimeString(bodyCreatedAt, activeLocale),
                        })}
                      </span>
                    ) : null}
                    <span className="inline-flex items-center gap-1 font-mono text-[11.5px] text-muted-foreground/85 tabular-nums">
                      <MessageSquare className="size-3" strokeWidth={1.75} />
                      <span>
                        {isDiscussionAsyncLoading
                          ? previewCommentsCount > 0
                            ? t('sdui.thread.commentCount', { count: previewCommentsCount })
                            : t('sdui.thread.loadingDiscussion')
                          : hasNonDiscussionEntries
                            ? t('sdui.thread.activityCount', {
                                count: Math.max(timeline.length, baseTimelineMeta.totalCount),
                              })
                            : t('sdui.thread.commentCount', {
                                count: Math.max(commentCount, previewCommentsCount),
                              })}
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

              {/* PR 顶部实时合并就绪卡（状态横幅 + Checks / Comments / Approvals 悬停预览 / 点击固定） */}
              {entityKind === 'pr' ? (
                <SduiPrReadinessBar
                  entityState={entityState || 'open'}
                  lifecycle={readinessLifecycle}
                  fullLifecycle={lifecycle}
                  checksSummary={readinessChecksSummary}
                  timeline={timeline}
                  codeOwners={readinessCodeOwners}
                  reviewsSummary={reviewsSummary}
                  reviewDecision={String(mergedSource.reviewDecision ?? '')}
                  commentCount={Math.max(commentCount, previewCommentsCount)}
                  inlineAvatarMap={inlineAvatarMap}
                  avatarResolveDataKey={avatarResolveDataKey}
                  repo={repoSlug}
                  number={number}
                  viewerLogin={viewerLogin || undefined}
                  viewerAuthenticated={viewerAuthenticated}
                  mergeActionId={mergeActionId || undefined}
                  updateBranchActionId={updateBranchActionId || undefined}
                  toggleDraftActionId={toggleDraftActionId || undefined}
                  onAction={onAction}
                  onOpenChecks={handleOpenReadinessChecks}
                  onOpenComments={handleOpenReadinessComments}
                  onOpenApprovals={handleOpenReadinessApprovals}
                  onJumpToAnchor={handleJumpReadinessAnchor}
                  onJumpToDiffFile={canJumpToDiff ? handleJumpToDiffFile : undefined}
                />
              ) : null}

              {/* 主楼描述卡片（独立通过右上角 ⋯ 菜单触发正文编辑、引用回复与复制链接） */}
              {isEditingBody || bodyMarkdown || bodyAuthor ? (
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
                      <SduiThreadPostActionsMenu
                        anchorId="root"
                        url={entityWebUrl || undefined}
                        canQuote={canQuoteToReply && Boolean(bodyRaw.trim())}
                        onQuote={() => handleQuoteMarkdown(bodyRaw)}
                        canEdit={canEditContent && !isEditingBody}
                        onEdit={handleStartEditBody}
                      />
                    </div>
                  </div>
                  <div className="px-5 py-4 text-[13px] leading-relaxed text-foreground select-text">
                    {isEditingBody ? (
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
                              void handleSaveEditBody();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              handleCancelEditBody();
                            }
                          }}
                          placeholder={t('sdui.thread.editBodyPlaceholder')}
                          className="w-full resize-none rounded-md border border-border bg-background p-3 font-mono text-[12.5px] leading-relaxed text-foreground placeholder:text-muted-foreground/75 outline-none select-text focus:border-ring"
                        />
                        <div className="flex items-center justify-end gap-2 select-none">
                          <button
                            type="button"
                            data-sdui-edit-cancel-btn="true"
                            disabled={savingBody}
                            onClick={handleCancelEditBody}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-border/70 px-2.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:opacity-45"
                          >
                            <X className="size-3" />
                            <span>{t('sdui.review.cancel')}</span>
                          </button>
                          <button
                            type="button"
                            data-sdui-edit-save-btn="true"
                            disabled={savingBody}
                            onClick={() => void handleSaveEditBody()}
                            className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-3 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            {savingBody ? (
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

              {/* 统一垂直时间线：支持主楼秒开后的评论异步加载、本地滚动渐进挂载与远端分页续拉 */}
              {isDiscussionAsyncLoading ? (
                <div
                  data-slot="sdui-thread-discussion-loading"
                  className="relative select-none"
                >
                  <div aria-hidden="true" className="ml-6 h-5 w-0.5 bg-border/65" />
                  <div className="ml-[18px] flex items-center gap-2 text-[11.5px] text-muted-foreground">
                    <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground/80" />
                    <span>
                      {previewCommentsCount > 0
                        ? t('sdui.thread.loadingDiscussionCount', { count: previewCommentsCount })
                        : t('sdui.thread.loadingDiscussion')}
                    </span>
                  </div>
                  <div className="mt-3 space-y-3" aria-hidden="true">
                    <div className="rounded-lg border border-border/55 bg-card/35 p-3.5 space-y-2">
                      <div className="h-3.5 w-36 rounded bg-muted/45 animate-pulse" />
                      <div className="h-3 w-full rounded bg-muted/35 animate-pulse" />
                      <div className="h-3 w-4/5 rounded bg-muted/30 animate-pulse" />
                    </div>
                    <div className="rounded-lg border border-border/50 bg-card/25 p-3.5 space-y-2">
                      <div className="h-3.5 w-28 rounded bg-muted/40 animate-pulse" />
                      <div className="h-3 w-3/4 rounded bg-muted/30 animate-pulse" />
                    </div>
                  </div>
                </div>
              ) : renderedTimeline.length > 0 ? (
                <div ref={timelineFilterBlurRef} className="relative">
                  {renderedTimeline.map((entry, idx) => {
                    const isOpenRow =
                      entry.entryKind === 'event' || entry.entryKind === 'commit_group';
                    const prevEntry = idx > 0 ? renderedTimeline[idx - 1] : null;
                    const prevIsOpenRow =
                      prevEntry !== null &&
                      (prevEntry.entryKind === 'event' || prevEntry.entryKind === 'commit_group');
                    const hasNextItem = idx < renderedTimeline.length - 1 || hasAnyMore;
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
                      const reviewIdMatch = /^review-(\d+)$/.exec(entry.id);
                      const numericReviewId = reviewIdMatch ? Number(reviewIdMatch[1]) : 0;
                      const isReviewOwner = Boolean(
                        viewerLogin &&
                          entry.author &&
                          viewerLogin.toLowerCase() === entry.author.toLowerCase(),
                      );
                      const canEditThisReview =
                        numericReviewId > 0 &&
                        Boolean(editReviewActionId) &&
                        !isArchived &&
                        !isUnauthenticated &&
                        isReviewOwner;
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
                            forceExpandSeq={forceExpandSeqByReviewId[entry.id] ?? 0}
                            highlightedInlineAnchorId={highlightedAnchor}
                            avatarResolveDataKey={avatarResolveDataKey}
                            inlineAvatarMap={inlineAvatarMap}
                            canJumpToDiff={canJumpToDiff}
                            onJumpToDiffFile={handleJumpToDiffFile}
                            onQuote={canQuoteToReply ? handleQuoteMarkdown : undefined}
                            canEdit={canEditThisReview}
                            isEditing={editingReviewId === entry.id}
                            editDraft={editingReviewId === entry.id ? editReviewBody : ''}
                            savingEdit={savingReview}
                            onStartEdit={() => {
                              setEditingReviewId(entry.id);
                              setEditReviewBody(entry.body ?? '');
                            }}
                            onEditDraftChange={setEditReviewBody}
                            onCancelEdit={() => setEditingReviewId(null)}
                            onSaveEdit={() => handleSaveEditReview(numericReviewId)}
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
                    const numericCommentId = /^\d+$/.test(entry.id) ? Number(entry.id) : 0;
                    const isCommentOwner = Boolean(
                      viewerLogin &&
                        entry.author &&
                        viewerLogin.toLowerCase() === entry.author.toLowerCase(),
                    );
                    const canManageComment =
                      numericCommentId > 0 &&
                      !isArchived &&
                      !isUnauthenticated &&
                      (isCommentOwner || viewerHasModerationPerm);
                    const isEditingThisComment = editingCommentId === entry.id;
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
                                <span
                                  title={formatLocalizedDateTimeTooltip(entry.createdAt, activeLocale)}
                                  className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums"
                                >
                                  {formatLocalizedDateTimeString(entry.createdAt, activeLocale)}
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
                              <SduiThreadPostActionsMenu
                                anchorId={entry.id}
                                url={entry.url}
                                canQuote={canQuoteToReply && Boolean(entry.body.trim())}
                                onQuote={() => handleQuoteMarkdown(entry.body)}
                                canEdit={
                                  Boolean(editCommentActionId) &&
                                  canManageComment &&
                                  !isEditingThisComment
                                }
                                onEdit={() => {
                                  setEditingCommentId(entry.id);
                                  setEditCommentBody(entry.body);
                                }}
                                canDelete={Boolean(deleteCommentActionId) && canManageComment}
                                onDelete={() => handleDeleteComment(numericCommentId)}
                              />
                            </div>
                          </div>
                          <div className="px-5 py-3.5 text-[13px] leading-relaxed text-foreground select-text">
                            {isEditingThisComment ? (
                              <div data-slot="sdui-comment-inline-editor" className="space-y-2">
                                <textarea
                                  rows={4}
                                  data-sdui-edit-comment-input={entry.id}
                                  value={editCommentBody}
                                  onChange={(e) => setEditCommentBody(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                                      e.preventDefault();
                                      void handleSaveEditComment(numericCommentId);
                                    } else if (e.key === 'Escape') {
                                      e.preventDefault();
                                      setEditingCommentId(null);
                                    }
                                  }}
                                  placeholder={t('sdui.thread.editCommentPlaceholder')}
                                  className="w-full resize-none rounded-md border border-border bg-background p-2.5 font-mono text-[12.5px] leading-relaxed text-foreground placeholder:text-muted-foreground/75 outline-none select-text focus:border-ring"
                                />
                                <div className="flex items-center justify-end gap-2 select-none">
                                  <button
                                    type="button"
                                    disabled={savingComment}
                                    onClick={() => setEditingCommentId(null)}
                                    className="inline-flex h-7 items-center gap-1 rounded-md border border-border/70 px-2.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:opacity-45"
                                  >
                                    <X className="size-3" />
                                    <span>{t('sdui.review.cancel')}</span>
                                  </button>
                                  <button
                                    type="button"
                                    data-sdui-edit-comment-save-btn={entry.id}
                                    disabled={!editCommentBody.trim() || savingComment}
                                    onClick={() => void handleSaveEditComment(numericCommentId)}
                                    className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-3 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                                  >
                                    {savingComment ? (
                                      <Loader2 className="size-3 animate-spin" />
                                    ) : (
                                      <Check className="size-3" strokeWidth={2.2} />
                                    )}
                                    <span>{t('sdui.thread.editContentSave')}</span>
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <VerdorMarkdown profile="plugin-sdui" content={entry.body} />
                            )}
                          </div>
                        </article>
                      </div>
                    );
                  })}

                  {/* 滚动懒加载哨兵与交互式续载控件（本地渐进展开 + 远端分页续拉） */}
                  {hasAnyMore || loadingMoreRemote || loadMoreRemoteError ? (
                    <div
                      ref={loadMoreSentinelRef}
                      data-slot="sdui-thread-lazy-footer"
                      className="relative select-none"
                    >
                      <div aria-hidden="true" className="ml-6 h-4 w-0.5 bg-border/65" />
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/25 px-3.5 py-2 text-[11.5px] text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                          {loadingMoreRemote ? (
                            <>
                              <Loader2 className="size-3.5 animate-spin" />
                              <span>{t('sdui.thread.loadingMoreTimeline')}</span>
                            </>
                          ) : loadMoreRemoteError ? (
                            <span className="text-destructive">
                              {t('sdui.thread.timelineLoadMoreFailed')}
                            </span>
                          ) : (
                            <span>
                              {t('sdui.thread.loadedTimelineSummary', {
                                shown: renderedTimeline.length,
                                total: totalKnownTimelineCount,
                              })}
                            </span>
                          )}
                        </span>
                        <div className="inline-flex items-center gap-1.5">
                          {loadMoreRemoteError ? (
                            <button
                              type="button"
                              data-sdui-thread-retry-more="true"
                              onClick={() => void loadNextRemotePage()}
                              className="inline-flex h-6 items-center rounded-md border border-border/75 bg-card px-2 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
                            >
                              {t('sdui.thread.retryLoadMore')}
                            </button>
                          ) : hasAnyMore && !loadingMoreRemote ? (
                            <>
                              <button
                                type="button"
                                data-sdui-thread-load-more="true"
                                onClick={handleLoadMoreTimeline}
                                className="inline-flex h-6 items-center rounded-md border border-border/75 bg-card px-2 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
                              >
                                {t('sdui.thread.loadMoreTimeline')}
                              </button>
                              {hasLocalMore && !effectiveRemoteHasMore ? (
                                <button
                                  type="button"
                                  data-sdui-thread-expand-all="true"
                                  onClick={handleExpandAllLocalTimeline}
                                  className="inline-flex h-6 items-center rounded-md px-2 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                                >
                                  {t('sdui.thread.expandAllTimeline')}
                                </button>
                              ) : null}
                            </>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  ) : null}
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
      <ScrollEdgeBlurFade
        scrollRef={scrollRef}
        observeKey={`${effectiveJumpViewId}:${effectiveRenderedCount}:${filterMode}`}
        topHeightPx={28}
        bottomHeightPx={36}
      />
      </div>

      {/* 幽篁素笺风格无分割线悬浮回复坞（与主对话一致贴边柔隐衔接，零顶沿留白，最宽时左右与底部同为 12px 留白） */}
      {replyActionId ? (
        <form
          onSubmit={handleSubmitForm}
          data-slot="sdui-thread-reply-bar"
          className="composer-fade-mask relative z-[var(--z-local-float)] shrink-0 px-3 pt-0 pb-3 select-none"
        >
          <div
            style={detailStageWidth.composerMaxWidthStyle}
            className="mx-auto w-full overflow-hidden rounded-xl border border-border/80 bg-card shadow-xs transition-[border-color,box-shadow] duration-150 focus-within:border-ring/65 focus-within:ring-1 focus-within:ring-ring/20"
          >
            <textarea
              ref={replyInputRef}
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
    </SduiEntityRefProvider>
    </SduiRemoteImageProvider>
  );
};
