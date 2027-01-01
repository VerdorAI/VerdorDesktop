/**
 * `[Renderer]` GitHub 官方右侧元数据栏融合幽篁无框分节与 GPU 滑板目录的开放原语（`kind: "entity_sidebar"`）。
 *
 * @remarks
 * 承接 `design/0078`（v2.2 §10）与 `spec/0005` / `spec/0007` / `spec/0008`：
 * - 零业务插件硬编码，供 Issue / PR / 工单类开放插件共享复用；
 * - 直接共享左侧 `comment_thread` 的同一个 `DataKey`（如 `pr:slug#n:discussion` / `issue:slug#n:discussion`），零额外网络开销；
 * - 按右侧栏信息架构分节：状态与时间 → 审阅者（Reviewers 个人权威裁决，有效锚点可点定位，截断外/待审阅为静态行）→
 *   彩色标签胶囊 → 负责人 → 里程碑进度 → 参与者头像栈 → 带宿主同源 {@link useHoverPlate} GPU 滑动高亮底板的
 *   动态与审阅目录（覆盖主楼 / 审阅裁决 / 评论 / 合并·关闭·重开里程碑）→ 底部克制操作栏。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import {
  Ban,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleCheck,
  CircleDot,
  CircleSlash,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  FileWarning,
  GitMerge,
  LayoutGrid,
  Link2,
  MessageSquare,
  MessageSquareQuote,
  Milestone,
  Rocket,
  RotateCcw,
  RotateCw,
  Tag,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  formatLocalizedDateString,
  formatLocalizedDateTimeString,
  formatLocalizedDateTimeTooltip,
} from '@/lib/formatIntl';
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
import { useSduiBlurTransition } from './SduiBlurTransition';
import { extractInlineAvatarMap } from './SduiUserAvatar';
import {
  EntityStatePill,
  EntityUserAvatar,
  SDUI_THREAD_JUMP_EVENT,
  type SduiThreadJumpEventDetail,
} from './SduiCommentThreadNode';
import {
  normalizeReviewsSummary,
  normalizeThreadTimeline,
  type NormalizedReviewerStatus,
  type NormalizedReviewsSummary,
  type NormalizedTimelineEntry,
  type ReviewerStatusState,
  type ThreadEventType,
  type ThreadReviewState,
} from './SduiThreadTimelineParts';
import { SduiPrReviewPopover, type SduiPendingReviewDraft } from './SduiDiffReviewParts';
import {
  normalizeCodeOwners,
  normalizeDeployments,
  normalizeEntityUsers,
  normalizeLifecycleInfo,
  normalizeLinkedIssues,
  normalizeProjects,
  normalizeUserStatus,
  SduiCodeOwnerBadge,
  SduiPrLifecycleControls,
  SduiSidebarPickerPopover,
  SduiUserStatusMoonBadge,
  type NormalizedEntityMilestone,
  type NormalizedEntityUser,
} from './SduiEntitySidebarPickers';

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

interface OutlineEntry {
  readonly id: string;
  readonly author: string;
  readonly createdAt?: string;
  readonly snippet: string;
  readonly isRoot?: boolean;
  readonly entryKind?: 'root' | 'review' | 'comment' | 'event';
  readonly reviewState?: ThreadReviewState;
  readonly eventType?: ThreadEventType;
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

function normalizeMilestone(raw: unknown): NormalizedEntityMilestone | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const title = String(rec.title ?? '').trim();
  if (!title) return null;
  const numVal = Math.trunc(Number(rec.number ?? 0) || 0);
  return {
    ...(numVal > 0 ? { number: numVal } : {}),
    title,
    openIssues: Math.max(0, Math.trunc(Number(rec.openIssues ?? 0) || 0)),
    closedIssues: Math.max(0, Math.trunc(Number(rec.closedIssues ?? 0) || 0)),
  };
}

function renderDeploymentStateIcon(state: string): React.ReactNode {
  switch (state.trim().toLowerCase()) {
    case 'active':
    case 'success':
      return <CheckCircle2 className="size-3.5 shrink-0 text-[var(--verdor-done)]" strokeWidth={1.9} />;
    case 'failure':
    case 'error':
      return <XCircle className="size-3.5 shrink-0 text-destructive" strokeWidth={1.9} />;
    case 'inactive':
      return <CircleSlash className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.85} />;
    default:
      return <Clock className="size-3.5 shrink-0 text-[var(--verdor-amber)]" strokeWidth={1.85} />;
  }
}

const EMPTY_PENDING_DRAFTS: readonly SduiPendingReviewDraft[] = [];

function extractFirstLineSnippet(body: string): string {
  const firstLine = body
    .split(/\r?\n/)
    .map((ln) => ln.replace(/^[#>*`\-\s]+/, '').trim())
    .find(Boolean);
  return (firstLine || body).slice(0, 64);
}

function resolveReviewerStatusDisplay(
  state: ReviewerStatusState,
  t: (key: string) => string,
): { readonly label: string; readonly icon: React.ReactNode; readonly toneClass: string } {
  switch (state) {
    case 'approved':
      return {
        label: t('sdui.sidebar.reviewerApproved'),
        toneClass: 'text-[var(--verdor-done)]',
        icon: <CheckCircle2 className="size-3.5 shrink-0 text-[var(--verdor-done)]" strokeWidth={1.9} />,
      };
    case 'changes_requested':
      return {
        label: t('sdui.sidebar.reviewerChangesRequested'),
        toneClass: 'text-destructive',
        icon: <FileWarning className="size-3.5 shrink-0 text-destructive" strokeWidth={1.9} />,
      };
    case 'dismissed':
      return {
        label: t('sdui.sidebar.reviewerDismissed'),
        toneClass: 'text-muted-foreground',
        icon: <Ban className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.85} />,
      };
    case 'pending':
      return {
        label: t('sdui.sidebar.reviewerPending'),
        toneClass: 'text-[var(--verdor-amber)]',
        icon: <Clock className="size-3.5 shrink-0 text-[var(--verdor-amber)]" strokeWidth={1.85} />,
      };
    case 'commented':
    default:
      return {
        label: t('sdui.sidebar.reviewerCommented'),
        toneClass: 'text-muted-foreground',
        icon: <MessageSquare className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.85} />,
      };
  }
}

function buildOutlineAndParticipants(
  merged: Record<string, unknown>,
  timeline: readonly NormalizedTimelineEntry[],
  reviewsSummary: NormalizedReviewsSummary | null,
  labels: {
    readonly rootAuthorFallback: string;
    readonly rootSnippet: string;
    readonly reviewApproved: string;
    readonly reviewChangesRequested: string;
    readonly reviewCommented: string;
    readonly reviewDismissed: string;
    readonly eventMerged: string;
    readonly eventClosed: string;
    readonly eventReopened: string;
  },
): {
  readonly outline: OutlineEntry[];
  readonly participants: NormalizedUser[];
  readonly hasActivityItems: boolean;
} {
  const seen = new Map<string, NormalizedUser>();
  const addUser = (login: string, avatarUrl?: string) => {
    const clean = login.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    const existing = seen.get(key);
    if (!existing) {
      seen.set(key, { login: clean, ...(avatarUrl ? { avatarUrl } : {}) });
    } else if (!existing.avatarUrl && avatarUrl) {
      seen.set(key, { login: existing.login, avatarUrl });
    }
  };

  const outline: OutlineEntry[] = [];
  let hasActivityItems = false;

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
      entryKind: 'root',
    });
  }

  for (const entry of timeline) {
    if (entry.entryKind === 'comment') {
      addUser(entry.author, entry.authorAvatar);
      outline.push({
        id: entry.id,
        author: entry.author,
        ...(entry.createdAt ? { createdAt: entry.createdAt } : {}),
        snippet: extractFirstLineSnippet(entry.body),
        entryKind: 'comment',
      });
      continue;
    }

    if (entry.entryKind === 'review') {
      hasActivityItems = true;
      addUser(entry.author, entry.authorAvatar);
      const stateText =
        entry.stateLabel ||
        (entry.state === 'approved'
          ? labels.reviewApproved
          : entry.state === 'changes_requested'
            ? labels.reviewChangesRequested
            : entry.state === 'dismissed'
              ? labels.reviewDismissed
              : labels.reviewCommented);
      const snippet = entry.body?.trim()
        ? `${stateText} · ${extractFirstLineSnippet(entry.body)}`
        : stateText;
      outline.push({
        id: entry.id,
        author: entry.author,
        ...(entry.createdAt ? { createdAt: entry.createdAt } : {}),
        snippet: snippet.slice(0, 64),
        entryKind: 'review',
        reviewState: entry.state,
      });
      continue;
    }

    if (entry.entryKind === 'commit_group') {
      addUser(entry.actor, entry.actorAvatar);
      for (const c of entry.commits) {
        if (c.author) addUser(c.author, c.authorAvatar);
      }
      continue;
    }

    if (entry.entryKind === 'event') {
      addUser(entry.actor, entry.actorAvatar);
      if (
        entry.eventType === 'merged' ||
        entry.eventType === 'closed' ||
        entry.eventType === 'reopened'
      ) {
        hasActivityItems = true;
        const milestoneLabel =
          entry.eventType === 'merged'
            ? labels.eventMerged
            : entry.eventType === 'closed'
              ? labels.eventClosed
              : labels.eventReopened;
        outline.push({
          id: entry.id,
          author: entry.actor,
          ...(entry.createdAt ? { createdAt: entry.createdAt } : {}),
          snippet: milestoneLabel,
          entryKind: 'event',
          eventType: entry.eventType,
        });
      }
    }
  }

  for (const rev of reviewsSummary?.reviewers ?? []) {
    if (!rev.isTeam) {
      addUser(rev.login, rev.avatarUrl);
    }
  }

  return { outline, participants: Array.from(seen.values()), hasActivityItems };
}

function renderOutlineEntryIcon(item: OutlineEntry): React.ReactNode {
  if (item.isRoot) {
    return <FileText className="size-3 shrink-0 text-muted-foreground" strokeWidth={1.75} />;
  }
  if (item.entryKind === 'comment') {
    return <MessageSquare className="size-3 shrink-0 text-muted-foreground" strokeWidth={1.75} />;
  }
  if (item.entryKind === 'review') {
    switch (item.reviewState) {
      case 'approved':
        return <CheckCircle2 className="size-3 shrink-0 text-[var(--verdor-done)]" strokeWidth={1.9} />;
      case 'changes_requested':
        return <FileWarning className="size-3 shrink-0 text-destructive" strokeWidth={1.9} />;
      case 'dismissed':
        return <Ban className="size-3 shrink-0 text-muted-foreground" strokeWidth={1.85} />;
      default:
        return <MessageSquareQuote className="size-3 shrink-0 text-muted-foreground" strokeWidth={1.85} />;
    }
  }
  if (item.entryKind === 'event') {
    switch (item.eventType) {
      case 'merged':
        return (
          <GitMerge
            className="size-3 shrink-0 text-[var(--label-plugin-indigo,var(--verdor-plum))]"
            strokeWidth={1.9}
          />
        );
      case 'closed':
        return <CircleSlash className="size-3 shrink-0 text-muted-foreground" strokeWidth={1.85} />;
      case 'reopened':
        return <RotateCcw className="size-3 shrink-0 text-[var(--verdor-done)]" strokeWidth={1.9} />;
      default:
        return null;
    }
  }
  return null;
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
// 导出右侧元信息与动态目录轨组件
// ==============================

/**
 * `[Renderer]` 渲染 GitHub 风格右侧元数据分节、审阅者个人裁决与 GPU 滑板动态目录原语（`kind: "entity_sidebar"`）。
 */
export const SduiEntitySidebarNode: React.FC<SduiEntitySidebarProps> = ({
  node,
  props,
  onAction,
}) => {
  const { t, i18n } = useAppTranslation('rightSide');
  const activeLocale = i18n.language;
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
  const baseDataParams =
    props.dataParams && typeof props.dataParams === 'object' && !Array.isArray(props.dataParams)
      ? (props.dataParams as Record<string, unknown>)
      : undefined;
  const discussionDataParams = React.useMemo(
    () => (props.lazyTimeline === true ? { ...(baseDataParams ?? {}), lazyTimeline: true } : baseDataParams),
    [baseDataParams, props.lazyTimeline],
  );
  const { data: sliceData, loading } = useSduiDataSlice<Record<string, unknown>>(
    node.dataKey,
    discussionDataParams,
    { polling: pollingConfig },
  );
  const overviewDataKeyProp =
    typeof props.overviewDataKey === 'string' ? props.overviewDataKey.trim() : '';
  const activeOverviewKey = !sliceData && overviewDataKeyProp ? overviewDataKeyProp : undefined;
  const { data: overviewData, loading: overviewLoading } = useSduiDataSlice<Record<string, unknown>>(
    activeOverviewKey,
    baseDataParams,
  );
  const inlineAvatarMap = React.useMemo(() => {
    const ovMap = extractInlineAvatarMap(overviewData);
    const fullMap = extractInlineAvatarMap(sliceData);
    if (!ovMap) return fullMap;
    if (!fullMap) return ovMap;
    return { ...ovMap, ...fullMap };
  }, [overviewData, sliceData]);
  const avatarResolveDataKey =
    typeof props.avatarResolveDataKey === 'string' ? props.avatarResolveDataKey.trim() : undefined;
  const [activeAnchor, setActiveAnchor] = React.useState('root');
  const [copiedUrl, setCopiedUrl] = React.useState(false);
  const [rerequestingLogin, setRerequestingLogin] = React.useState<string | null>(null);
  const [assigningSelf, setAssigningSelf] = React.useState(false);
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

  const merged = React.useMemo(() => {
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

  const entityKind = String(merged.entityKind ?? '').trim().toLowerCase();
  const isPR = entityKind === 'pr' || entityKind === 'pull_request';
  const repoSlug = String(merged.repo ?? '').trim();
  const targetNumber =
    typeof merged.number === 'number' && Number.isFinite(merged.number)
      ? Math.trunc(merged.number)
      : 0;
  const entityState = String(merged.state ?? '').trim();
  const stateLabel = String(merged.stateLabel ?? '').trim();
  const stateReasonKey = resolveStateReasonKey(String(merged.stateReason ?? ''));
  const stateReason = stateReasonKey ? t(stateReasonKey) : '';
  const reviewsSummary = React.useMemo(
    () => normalizeReviewsSummary(merged.reviewsSummary),
    [merged.reviewsSummary],
  );
  const reviewDecisionDisplay = formatReviewDecisionDisplay(
    String(reviewsSummary?.decision ?? merged.reviewDecision ?? ''),
    String(reviewsSummary?.decisionLabel ?? merged.reviewDecisionLabel ?? '').trim(),
    t,
  );
  const author = String(merged.bodyAuthor ?? '').trim();
  const authorAvatar = String(merged.bodyAuthorAvatar ?? '').trim() || undefined;
  const authorStatus = React.useMemo(
    () => normalizeUserStatus(merged.bodyAuthorStatus),
    [merged.bodyAuthorStatus],
  );
  const viewerLogin = String(merged.viewerLogin ?? '').trim();
  const viewerAuthenticated =
    typeof merged.viewerAuthenticated === 'boolean' ? merged.viewerAuthenticated : undefined;
  const createdAt = String(merged.bodyCreatedAt ?? '').trim();
  const updatedAt = String(merged.bodyUpdatedAt ?? '').trim();
  const branchFlow = String(merged.branchFlow ?? '').trim();
  const [fallbackHeadRef, fallbackBaseRef] = React.useMemo(() => {
    if (!branchFlow.includes('→')) return ['', ''] as const;
    const parts = branchFlow.split('→').map((s) => s.trim());
    return [parts[0] ?? '', parts[1] ?? ''] as const;
  }, [branchFlow]);
  const additions = typeof merged.additions === 'number' ? merged.additions : 0;
  const deletions = typeof merged.deletions === 'number' ? merged.deletions : 0;
  const webUrl = String(merged.url ?? '').trim();
  const quoteActionId = String(merged.quoteActionId ?? '').trim();
  const quoteLabel = String(merged.quoteLabel ?? '').trim() || t('sdui.sidebar.quoteToChat');
  const openWebLabel = String(merged.openWebLabel ?? '').trim() || t('sdui.sidebar.openExternal');
  const reviewSubmitActionId = String(merged.reviewSubmitActionId ?? '').trim();
  const reviewSubmitLabel =
    String(merged.reviewSubmitLabel ?? '').trim() || t('sdui.review.triggerLabel');
  const metadataOptionsDataKey =
    typeof merged.metadataOptionsDataKey === 'string' ? merged.metadataOptionsDataKey.trim() : undefined;
  const updateReviewersActionId = String(merged.updateReviewersActionId ?? '').trim();
  const updateAssigneesActionId = String(merged.updateAssigneesActionId ?? '').trim();
  const updateLabelsActionId = String(merged.updateLabelsActionId ?? '').trim();
  const updateMilestoneActionId = String(merged.updateMilestoneActionId ?? '').trim();
  const linkIssueActionId = String(merged.linkIssueActionId ?? '').trim();
  const mergeActionId = String(merged.mergeActionId ?? '').trim();
  const updateBranchActionId = String(merged.updateBranchActionId ?? '').trim();
  const openItemActionId = String(merged.openItemActionId ?? '').trim();

  const lifecycle = React.useMemo(
    () => normalizeLifecycleInfo(merged.lifecycle),
    [merged.lifecycle],
  );

  // 白名单门控：仅开放态与草稿态 PR、已登录、仓库未归档且非 PR 发起人本人时展示审阅审批入口（作者不能自审）
  const normState = entityState.toLowerCase();
  const viewerIsAuthor = Boolean(
    viewerLogin && author && viewerLogin.toLowerCase() === author.toLowerCase(),
  );
  const canShowReviewSubmit =
    Boolean(reviewSubmitActionId) &&
    (normState === 'open' || normState === 'draft') &&
    viewerAuthenticated !== false &&
    lifecycle?.repoArchived !== true &&
    !viewerIsAuthor;

  const labels = React.useMemo(() => normalizeLabels(merged.labels), [merged.labels]);
  const assignees: NormalizedEntityUser[] = React.useMemo(
    () => normalizeEntityUsers(merged.assignees),
    [merged.assignees],
  );
  const milestone = React.useMemo(() => normalizeMilestone(merged.milestone), [merged.milestone]);
  const codeOwners = React.useMemo(() => normalizeCodeOwners(merged.codeOwners), [merged.codeOwners]);
  const projects = React.useMemo(() => normalizeProjects(merged.projects), [merged.projects]);
  const linkedIssues = React.useMemo(
    () => normalizeLinkedIssues(merged.linkedIssues),
    [merged.linkedIssues],
  );
  const deployments = React.useMemo(
    () => normalizeDeployments(merged.deployments),
    [merged.deployments],
  );
  const participantFallback = t('sdui.thread.participantFallback');
  const hasExplicitTimeline = Array.isArray(merged.timeline) && merged.timeline.length > 0;
  const timeline = React.useMemo(
    () => normalizeThreadTimeline(merged.timeline, merged.comments, participantFallback),
    [merged.comments, merged.timeline, participantFallback],
  );
  const timelineAnchorIds = React.useMemo(() => {
    const ids = new Set<string>();
    for (const entry of timeline) ids.add(entry.id);
    return ids;
  }, [timeline]);

  const outlineLabels = React.useMemo(
    () => ({
      rootAuthorFallback: t('sdui.thread.originalPost'),
      rootSnippet: t('sdui.sidebar.rootPostSnippet'),
      reviewApproved: t('sdui.sidebar.reviewerApproved'),
      reviewChangesRequested: t('sdui.sidebar.reviewerChangesRequested'),
      reviewCommented: t('sdui.sidebar.reviewerCommented'),
      reviewDismissed: t('sdui.sidebar.reviewerDismissed'),
      eventMerged: t('sdui.sidebar.outlineEventMerged'),
      eventClosed: t('sdui.sidebar.outlineEventClosed'),
      eventReopened: t('sdui.sidebar.outlineEventReopened'),
    }),
    [t],
  );
  const { outline, participants, hasActivityItems } = React.useMemo(
    () => buildOutlineAndParticipants(merged, timeline, reviewsSummary, outlineLabels),
    [merged, outlineLabels, reviewsSummary, timeline],
  );

  const reviewers: readonly NormalizedReviewerStatus[] = reviewsSummary?.reviewers ?? [];
  const showReviewersSection = isPR || reviewers.length > 0;
  const pendingUserReviewers = React.useMemo(
    () => reviewers.filter((r) => r.state === 'pending' && !r.isTeam).map((r) => r.login),
    [reviewers],
  );
  const pendingTeamReviewers = React.useMemo(
    () => reviewers.filter((r) => r.state === 'pending' && r.isTeam).map((r) => r.login),
    [reviewers],
  );
  const assigneeLogins = React.useMemo(() => assignees.map((u) => u.login), [assignees]);
  const labelNames = React.useMemo(() => labels.map((lb) => lb.name), [labels]);
  const sameRepoLinkedIssues = React.useMemo(
    () =>
      linkedIssues.filter(
        (it) => !it.repo || !repoSlug || it.repo.toLowerCase() === repoSlug.toLowerCase(),
      ),
    [linkedIssues, repoSlug],
  );
  const sameRepoLinkedIssueNumbers = React.useMemo(
    () => sameRepoLinkedIssues.map((it) => it.number),
    [sameRepoLinkedIssues],
  );
  const excludedReviewerLogins = React.useMemo(
    () => (author ? [author] : []),
    [author],
  );
  const canEditReviewers =
    Boolean(updateReviewersActionId) && (normState === 'open' || normState === 'draft');
  const viewerAlreadyAssigned = Boolean(
    viewerLogin && assignees.some((u) => u.login.toLowerCase() === viewerLogin.toLowerCase()),
  );
  const canAssignSelf = Boolean(updateAssigneesActionId) && !viewerAlreadyAssigned;

  const handleAssignSelf = async () => {
    if (!updateAssigneesActionId || assigningSelf) return;
    setAssigningSelf(true);
    try {
      await onAction({
        actionId: updateAssigneesActionId,
        actionKind: 'call_plugin_action',
        payloadJson: JSON.stringify({ repo: repoSlug, number: targetNumber, assignSelf: true }),
      });
    } finally {
      setAssigningSelf(false);
    }
  };

  const handleReRequestReview = async (rev: NormalizedReviewerStatus) => {
    if (!updateReviewersActionId || rerequestingLogin) return;
    setRerequestingLogin(rev.login);
    try {
      await onAction({
        actionId: updateReviewersActionId,
        actionKind: 'call_plugin_action',
        payloadJson: JSON.stringify({
          repo: repoSlug,
          number: targetNumber,
          reRequest: rev.login,
          ...(rev.isTeam ? { isTeam: true } : {}),
        }),
      });
    } finally {
      setRerequestingLogin(null);
    }
  };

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

  const isAwaitingViewerReview = Boolean(
    viewerLogin &&
      reviewsSummary?.reviewers.some(
        (r) =>
          !r.isTeam &&
          r.state === 'pending' &&
          r.login.toLowerCase() === viewerLogin.toLowerCase(),
      ),
  );
  const canShowFooterMerge =
    isPR &&
    normState === 'open' &&
    Boolean(mergeActionId) &&
    lifecycle?.repoArchived !== true &&
    viewerAuthenticated !== false &&
    lifecycle?.viewerCanMerge !== false &&
    (lifecycle?.allowedMergeMethods === undefined || lifecycle.allowedMergeMethods.length > 0);

  const isInitialLoading = (loading || overviewLoading) && !entityState && !author;
  const isDiscussionAsyncLoading = Boolean(node.dataKey && !sliceData && loading && (entityState || author));
  const sidebarHydrateBlurRef = useSduiBlurTransition<HTMLDivElement>(
    isInitialLoading ? 'loading' : 'ready',
    {
      radiusPx: 2.4,
      yPx: 0,
      fromOpacity: 0.36,
      durationMs: 190,
    },
  );

  return (
    <div
      data-sdui-node={node.id}
      data-sdui-kind="entity_sidebar"
      className="flex min-h-0 flex-1 flex-col overflow-hidden select-none"
    >
      <div ref={sidebarHydrateBlurRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto py-1">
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
              {entityState ? (
                <div
                  data-slot="sdui-entity-status-row"
                  className="flex items-center justify-between gap-2 text-[11.5px]"
                >
                  <span className="shrink-0 text-muted-foreground">
                    {t('sdui.sidebar.status')}
                  </span>
                  <span className="inline-flex min-w-0 flex-wrap items-center justify-end gap-1.5">
                    <EntityStatePill
                      state={entityState}
                      label={stateLabel}
                      entityKind={entityKind}
                      compact
                      bare
                    />
                    {stateReason ? (
                      <span className="text-[11px] text-muted-foreground">· {stateReason}</span>
                    ) : null}
                    {lifecycle?.repoArchived ? (
                      <span
                        data-slot="sdui-entity-archived-tag"
                        className="text-[11px] text-muted-foreground"
                      >
                        · {t('sdui.sidebar.repoArchivedTag')}
                      </span>
                    ) : null}
                  </span>
                </div>
              ) : null}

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
                    <SduiUserStatusMoonBadge
                      busy={authorStatus?.indicatesLimitedAvailability}
                      message={authorStatus?.message}
                      emoji={authorStatus?.emoji}
                    />
                  </span>
                </div>
              ) : null}

              {(() => {
                const resolvedHead = lifecycle?.headRef || fallbackHeadRef;
                const resolvedBase = lifecycle?.baseRef || fallbackBaseRef;
                const headFullTitle =
                  lifecycle?.isCrossRepository && lifecycle.headRepo && resolvedHead
                    ? `${lifecycle.headRepo}:${resolvedHead}`
                    : resolvedHead;
                if (resolvedHead || resolvedBase) {
                  return (
                    <>
                      {resolvedHead ? (
                        <div
                          data-slot="sdui-sidebar-head-branch"
                          className="flex items-center justify-between gap-2 text-[11.5px]"
                        >
                          <span className="shrink-0 text-muted-foreground">
                            {t('sdui.sidebar.sourceBranch')}
                          </span>
                          <span
                            title={headFullTitle}
                            className="min-w-0 truncate font-mono text-[11px] text-foreground/90"
                          >
                            {resolvedHead}
                          </span>
                        </div>
                      ) : null}
                      {resolvedBase ? (
                        <div
                          data-slot="sdui-sidebar-base-branch"
                          className="flex items-center justify-between gap-2 text-[11.5px]"
                        >
                          <span className="shrink-0 text-muted-foreground">
                            {t('sdui.sidebar.targetBranch')}
                          </span>
                          <span
                            title={resolvedBase}
                            className="min-w-0 truncate font-mono text-[11px] text-foreground/90"
                          >
                            {resolvedBase}
                          </span>
                        </div>
                      ) : null}
                    </>
                  );
                }
                if (!branchFlow) return null;
                return (
                  <div className="flex items-center justify-between gap-2 text-[11.5px]">
                    <span className="shrink-0 text-muted-foreground">{t('sdui.sidebar.branch')}</span>
                    <span
                      title={branchFlow}
                      className="min-w-0 truncate font-mono text-[11px] text-foreground/90"
                    >
                      {branchFlow}
                    </span>
                  </div>
                );
              })()}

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
                  <span
                    title={formatLocalizedDateTimeTooltip(createdAt, activeLocale)}
                    className="font-mono text-[11px] text-foreground/85 tabular-nums"
                  >
                    {formatLocalizedDateTimeString(createdAt, activeLocale)}
                  </span>
                </div>
              ) : null}

              {updatedAt && updatedAt !== createdAt ? (
                <div className="flex items-center justify-between gap-2 text-[11.5px]">
                  <span className="text-muted-foreground">{t('sdui.sidebar.updatedAt')}</span>
                  <span
                    title={formatLocalizedDateTimeTooltip(updatedAt, activeLocale)}
                    className="font-mono text-[11px] text-foreground/85 tabular-nums"
                  >
                    {formatLocalizedDateTimeString(updatedAt, activeLocale)}
                  </span>
                </div>
              ) : null}
            </>
          )}
        </section>

        {/* 分节 2：审阅者（Reviewers 个人权威裁决 + CODEOWNERS 盾标 + 忙碌月亮标 + 齿轮增删与一键重请） */}
        {showReviewersSection ? (
          <section data-slot="sdui-entity-reviewers" className="space-y-2 px-3 py-2">
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <UserCheck className="size-3" strokeWidth={1.75} />
                <span>{t('sdui.sidebar.reviewers')}</span>
                {reviewers.length > 0 ? (
                  <span className="font-mono tabular-nums">{reviewers.length}</span>
                ) : null}
              </span>
              {canEditReviewers ? (
                <SduiSidebarPickerPopover
                  kind="reviewers"
                  repo={repoSlug}
                  number={targetNumber}
                  actionId={updateReviewersActionId}
                  metadataOptionsDataKey={metadataOptionsDataKey}
                  dataParams={props.dataParams as Record<string, unknown> | undefined}
                  avatarResolveDataKey={avatarResolveDataKey}
                  viewerLogin={viewerLogin}
                  selectedValues={pendingUserReviewers}
                  selectedTeamValues={pendingTeamReviewers}
                  excludeLogins={excludedReviewerLogins}
                  existingReviewers={reviewers}
                  codeOwners={codeOwners}
                  onAction={onAction}
                />
              ) : null}
            </div>
            {isInitialLoading ? (
              <div className="h-5 w-28 rounded-full bg-muted/40 animate-pulse" aria-hidden="true" />
            ) : reviewers.length > 0 ? (
              <div className="space-y-1">
                {reviewers.map((rev) => {
                  const statusDisplay = resolveReviewerStatusDisplay(rev.state, t);
                  const anchorId = rev.latestReviewAnchorId;
                  const canJump = Boolean(
                    anchorId && (!hasExplicitTimeline || timelineAnchorIds.has(anchorId)),
                  );
                  const canReRequest =
                    Boolean(updateReviewersActionId) &&
                    rev.state !== 'pending' &&
                    (normState === 'open' || normState === 'draft');
                  const displayName = rev.isTeam ? rev.login : `@${rev.login}`;
                  const rowContent = (
                    <>
                      <span className="flex min-w-0 items-center gap-1.5">
                        {rev.isTeam ? (
                          <span
                            aria-hidden="true"
                            className="inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-border/70 bg-muted/60 text-muted-foreground"
                          >
                            <Users className="size-3" strokeWidth={1.8} />
                          </span>
                        ) : (
                          <EntityUserAvatar
                            name={rev.login}
                            avatarUrl={rev.avatarUrl}
                            resolveDataKey={avatarResolveDataKey}
                            inlineAvatarMap={inlineAvatarMap}
                            size="sm"
                          />
                        )}
                        <span className="truncate font-medium text-foreground">{displayName}</span>
                        <SduiCodeOwnerBadge
                          isCodeOwner={rev.isCodeOwner}
                          paths={rev.codeOwnerPaths}
                        />
                        <SduiUserStatusMoonBadge
                          busy={rev.statusBusy}
                          message={rev.statusMessage}
                          emoji={rev.statusEmoji}
                        />
                      </span>
                      <span
                        title={statusDisplay.label}
                        className={cn(
                          'inline-flex shrink-0 items-center gap-1 text-[10.5px]',
                          statusDisplay.toneClass,
                        )}
                      >
                        {statusDisplay.icon}
                        <span>{statusDisplay.label}</span>
                      </span>
                    </>
                  );

                  const rerequestBtn = canReRequest ? (
                    <button
                      type="button"
                      data-sdui-rerequest-reviewer={rev.login}
                      disabled={rerequestingLogin === rev.login}
                      title={t('sdui.sidebar.reRequestReviewTitle')}
                      aria-label={t('sdui.sidebar.reRequestReviewTitle')}
                      onClick={() => void handleReRequestReview(rev)}
                      className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:opacity-45"
                    >
                      <RotateCw
                        className={cn(
                          'size-3',
                          rerequestingLogin === rev.login && 'animate-spin',
                        )}
                        strokeWidth={1.9}
                      />
                    </button>
                  ) : null;

                  if (canJump && anchorId) {
                    return (
                      <div
                        key={`${rev.isTeam ? 'team' : 'user'}:${rev.login}`}
                        data-slot="sdui-entity-reviewer-row"
                        data-reviewer-state={rev.state}
                        className="flex w-full items-center gap-1"
                      >
                        <button
                          type="button"
                          data-sdui-reviewer-jump={anchorId}
                          onClick={() => {
                            setActiveAnchor(anchorId);
                            jumpToThreadAnchor(anchorId, canonicalViewId);
                          }}
                          className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-md px-1.5 py-1 text-left text-[11.5px] tx-fast cursor-pointer hover:bg-accent/60"
                        >
                          {rowContent}
                        </button>
                        {rerequestBtn}
                      </div>
                    );
                  }

                  return (
                    <div
                      key={`${rev.isTeam ? 'team' : 'user'}:${rev.login}`}
                      data-slot="sdui-entity-reviewer-row"
                      data-sdui-reviewer-static={rev.login}
                      data-reviewer-state={rev.state}
                      className="flex w-full items-center gap-1"
                    >
                      <div className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-md px-1.5 py-1 text-[11.5px]">
                        {rowContent}
                      </div>
                      {rerequestBtn}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="text-[11.5px] text-muted-foreground/75">
                {t('sdui.sidebar.noReviewers')}
              </div>
            )}
          </section>
        ) : null}

        {/* 分节 3：负责人（Assignees + 齿轮增删 + 一键指派给自己 + 忙碌月亮标） */}
        <section data-slot="sdui-entity-assignees" className="space-y-2 px-3 py-2">
          <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Users className="size-3" strokeWidth={1.75} />
              <span>{t('sdui.sidebar.assignees')}</span>
            </span>
            {updateAssigneesActionId ? (
              <SduiSidebarPickerPopover
                kind="assignees"
                repo={repoSlug}
                number={targetNumber}
                actionId={updateAssigneesActionId}
                metadataOptionsDataKey={metadataOptionsDataKey}
                dataParams={props.dataParams as Record<string, unknown> | undefined}
                avatarResolveDataKey={avatarResolveDataKey}
                viewerLogin={viewerLogin}
                selectedValues={assigneeLogins}
                onAction={onAction}
              />
            ) : null}
          </div>
          {isInitialLoading ? (
            <div className="h-5 w-24 rounded-full bg-muted/40 animate-pulse" aria-hidden="true" />
          ) : assignees.length > 0 ? (
            <div className="space-y-1.5">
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
                    <SduiUserStatusMoonBadge
                      busy={u.statusBusy}
                      message={u.statusMessage}
                      emoji={u.statusEmoji}
                    />
                  </span>
                ))}
              </div>
              {canAssignSelf ? (
                <button
                  type="button"
                  data-sdui-assign-self="true"
                  disabled={assigningSelf}
                  onClick={() => void handleAssignSelf()}
                  className="text-[11px] text-muted-foreground underline-offset-2 tx-fast cursor-pointer hover:text-primary hover:underline disabled:opacity-45"
                >
                  {t('sdui.sidebar.assignYourself')}
                </button>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1 text-[11.5px] text-muted-foreground/75">
              <span>{t('sdui.sidebar.noAssignees')}</span>
              {canAssignSelf ? (
                <>
                  <span>—</span>
                  <button
                    type="button"
                    data-sdui-assign-self="true"
                    disabled={assigningSelf}
                    onClick={() => void handleAssignSelf()}
                    className="text-foreground/85 underline decoration-border underline-offset-2 tx-fast cursor-pointer hover:text-primary hover:decoration-primary disabled:opacity-45"
                  >
                    {t('sdui.sidebar.assignYourself')}
                  </button>
                </>
              ) : null}
            </div>
          )}
        </section>

        {/* 分节 4：标签（真实 GitHub 彩色胶囊 + 齿轮多选） */}
        <section data-slot="sdui-entity-labels" className="space-y-2 px-3 py-2">
          <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Tag className="size-3" strokeWidth={1.75} />
              <span>{t('sdui.sidebar.labels')}</span>
            </span>
            {updateLabelsActionId ? (
              <SduiSidebarPickerPopover
                kind="labels"
                repo={repoSlug}
                number={targetNumber}
                actionId={updateLabelsActionId}
                metadataOptionsDataKey={metadataOptionsDataKey}
                dataParams={props.dataParams as Record<string, unknown> | undefined}
                selectedValues={labelNames}
                onAction={onAction}
              />
            ) : null}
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

        {/* 分节 5：项目看板（Projects v2） */}
        {isPR || projects.length > 0 ? (
          <section data-slot="sdui-entity-projects" className="space-y-2 px-3 py-2">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
              <LayoutGrid className="size-3" strokeWidth={1.75} />
              <span>{t('sdui.sidebar.projects')}</span>
            </div>
            {projects.length > 0 ? (
              <div className="space-y-1.5">
                {projects.map((proj, idx) => (
                  <div
                    key={proj.id || `${proj.projectTitle}-${idx}`}
                    data-slot="sdui-entity-project-item"
                    className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/30 px-2 py-1.5 text-[11.5px]"
                  >
                    {proj.projectUrl ? (
                      <button
                        type="button"
                        onClick={() =>
                          void onAction({
                            actionId: 'open_project_url',
                            actionKind: 'open_link',
                            payloadJson: JSON.stringify({ url: proj.projectUrl }),
                          })
                        }
                        className="min-w-0 truncate font-medium text-foreground tx-fast cursor-pointer hover:text-primary"
                      >
                        {proj.projectTitle}
                      </button>
                    ) : (
                      <span className="min-w-0 truncate font-medium text-foreground">
                        {proj.projectTitle}
                      </span>
                    )}
                    {proj.status ? (
                      <span className="shrink-0 rounded-full border border-border/75 bg-background/80 px-1.5 py-px text-[10px] font-medium text-muted-foreground">
                        {proj.status}
                      </span>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-[11.5px] text-muted-foreground/75">
                {t('sdui.sidebar.noProjects')}
              </div>
            )}
          </section>
        ) : null}

        {/* 分节 6：里程碑（常驻展示并支持齿轮设置或清除） */}
        {milestone || updateMilestoneActionId ? (
          <section data-slot="sdui-entity-milestone" className="space-y-2 px-3 py-2">
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <Milestone className="size-3" strokeWidth={1.75} />
                <span>{t('sdui.sidebar.milestone')}</span>
              </span>
              {updateMilestoneActionId ? (
                <SduiSidebarPickerPopover
                  kind="milestone"
                  repo={repoSlug}
                  number={targetNumber}
                  actionId={updateMilestoneActionId}
                  metadataOptionsDataKey={metadataOptionsDataKey}
                  dataParams={props.dataParams as Record<string, unknown> | undefined}
                  selectedMilestoneNumber={milestone?.number}
                  selectedMilestoneTitle={milestone?.title}
                  onAction={onAction}
                />
              ) : null}
            </div>
            {milestone ? (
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
                          (milestone.closedIssues /
                            (milestone.openIssues + milestone.closedIssues)) *
                            100,
                        )}%`,
                      }}
                    />
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="text-[11.5px] text-muted-foreground/75">
                {t('sdui.sidebar.noMilestone')}
              </div>
            )}
          </section>
        ) : null}

        {/* 分节 7：关联议题（Development · 合入后自动关闭的 Issue，支持站内打开与齿轮关联） */}
        {isPR || linkedIssues.length > 0 ? (
          <section data-slot="sdui-entity-development" className="space-y-2 px-3 py-2">
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <Link2 className="size-3" strokeWidth={1.75} />
                <span>{t('sdui.sidebar.development')}</span>
              </span>
              {linkIssueActionId ? (
                <SduiSidebarPickerPopover
                  kind="linked_issues"
                  repo={repoSlug}
                  number={targetNumber}
                  actionId={linkIssueActionId}
                  metadataOptionsDataKey={metadataOptionsDataKey}
                  dataParams={props.dataParams as Record<string, unknown> | undefined}
                  selectedIssueNumbers={sameRepoLinkedIssueNumbers}
                  existingLinkedIssues={sameRepoLinkedIssues}
                  onAction={onAction}
                />
              ) : null}
            </div>
            {linkedIssues.length > 0 ? (
              <div className="space-y-1">
                {linkedIssues.map((issue) => (
                  <button
                    key={`${issue.repo}#${issue.number}`}
                    type="button"
                    data-slot="sdui-linked-issue-item"
                    data-linked-issue-number={String(issue.number)}
                    onClick={() => {
                      const targetRepo = issue.repo || repoSlug;
                      if (issue.openViewId) {
                        void onAction({
                          actionId: openItemActionId || 'open_item',
                          actionKind: 'open_sheet',
                          payloadJson: JSON.stringify({
                            viewId: issue.openViewId,
                            id: issue.openViewId,
                            kind: 'issue',
                            repo: targetRepo,
                            number: issue.number,
                            optimisticTitle: `#${issue.number} ${issue.title}`.trim(),
                            optimisticSubtitle: targetRepo ? `${targetRepo} · Issue` : 'Issue',
                            skeletonKind: 'document',
                          }),
                        });
                      } else if (openItemActionId) {
                        void onAction({
                          actionId: openItemActionId,
                          actionKind: 'call_plugin_action',
                          payloadJson: JSON.stringify({
                            kind: 'issue',
                            repo: targetRepo,
                            number: issue.number,
                          }),
                        });
                      } else if (issue.url) {
                        void onAction({
                          actionId: 'open_linked_issue_url',
                          actionKind: 'open_link',
                          payloadJson: JSON.stringify({ url: issue.url }),
                        });
                      }
                    }}
                    className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11.5px] tx-fast cursor-pointer hover:bg-accent/60"
                  >
                    {issue.state === 'closed' ? (
                      <CircleCheck
                        className="size-3.5 shrink-0 text-[var(--label-plugin-indigo,var(--verdor-plum))]"
                        strokeWidth={1.9}
                      />
                    ) : (
                      <CircleDot
                        className="size-3.5 shrink-0 text-[var(--verdor-done)]"
                        strokeWidth={1.9}
                      />
                    )}
                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                      #{issue.number}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-foreground">{issue.title}</span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="text-[11.5px] text-muted-foreground/75">
                {t('sdui.sidebar.noLinkedIssues')}
              </div>
            )}
          </section>
        ) : null}

        {/* 分节 8：环境部署（Deployments） */}
        {isPR || deployments.length > 0 ? (
          <section data-slot="sdui-entity-deployments" className="space-y-2 px-3 py-2">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
              <Rocket className="size-3" strokeWidth={1.75} />
              <span>{t('sdui.sidebar.deployments')}</span>
            </div>
            {deployments.length > 0 ? (
              <div className="space-y-1.5">
                {deployments.map((dep, idx) => (
                  <div
                    key={`${dep.environment}-${idx}`}
                    data-slot="sdui-deployment-item"
                    className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/30 px-2 py-1.5 text-[11.5px]"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      {renderDeploymentStateIcon(dep.state)}
                      <div className="min-w-0">
                        <div className="truncate font-medium text-foreground">
                          {dep.environment}
                        </div>
                        {dep.updatedAt ? (
                          <div
                            title={formatLocalizedDateTimeTooltip(dep.updatedAt, activeLocale)}
                            className="truncate font-mono text-[10px] text-muted-foreground tabular-nums"
                          >
                            {formatLocalizedDateTimeString(dep.updatedAt, activeLocale)}
                          </div>
                        ) : null}
                      </div>
                    </div>
                    {dep.targetUrl ? (
                      <button
                        type="button"
                        title={t('sdui.sidebar.openDeploymentPreview')}
                        aria-label={t('sdui.sidebar.openDeploymentPreview')}
                        onClick={() =>
                          void onAction({
                            actionId: 'open_deployment_url',
                            actionKind: 'open_link',
                            payloadJson: JSON.stringify({ url: dep.targetUrl }),
                          })
                        }
                        className="flex size-5.5 shrink-0 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                      >
                        <ExternalLink className="size-3" strokeWidth={1.8} />
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-[11.5px] text-muted-foreground/75">
                {t('sdui.sidebar.noDeployments')}
              </div>
            )}
          </section>
        ) : null}

        {/* 分节 6：参与者头像栈 */}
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

        {/* 分节 7：动态与审阅导航目录（带宿主同源 GPU 滑动高亮底板） */}
        {outline.length > 0 ? (
          <section className="py-2">
            <div className="flex items-center justify-between px-3 pb-1.5 text-[11px] font-medium text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <MessageSquare className="size-3" strokeWidth={1.75} />
                <span>
                  {hasActivityItems || Boolean(reviewsSummary)
                    ? t('sdui.sidebar.activityOutline')
                    : t('sdui.sidebar.outline')}
                </span>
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
                const entryIcon = renderOutlineEntryIcon(item);
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-sdui-outline-anchor={item.id}
                    data-sdui-outline-kind={item.entryKind}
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
                        {entryIcon}
                        <span className="truncate">{item.author}</span>
                      </span>
                      {item.createdAt ? (
                        <span
                          title={formatLocalizedDateTimeTooltip(item.createdAt, activeLocale)}
                          className="shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums"
                        >
                          {formatLocalizedDateString(item.createdAt, activeLocale)}
                        </span>
                      ) : null}
                    </div>
                    <div className="truncate text-[11px] text-muted-foreground">
                      {item.snippet}
                    </div>
                  </button>
                );
              })}
              {isDiscussionAsyncLoading ? (
                <div
                  data-slot="sdui-sidebar-outline-loading"
                  aria-hidden="true"
                  className="space-y-1.5 px-2.5 py-1.5"
                >
                  <div className="h-3.5 w-3/4 rounded bg-muted/45 animate-pulse" />
                  <div className="h-3.5 w-2/3 rounded bg-muted/35 animate-pulse" />
                </div>
              ) : null}
            </div>
          </section>
        ) : null}
      </div>

      {/* 底部操作区：精简高频动作（合并按钮[按状态着色] + 审批 PR + 浏览器/引用/复制底行） */}
      {canShowFooterMerge || canShowReviewSubmit || quoteActionId || webUrl ? (
        <div
          data-slot="sdui-entity-sidebar-actions"
          className="shrink-0 space-y-1.5 border-t border-border/60 bg-background px-2.5 py-2.5"
        >
          <SduiPrLifecycleControls
            isPR={isPR}
            entityState={entityState}
            repo={repoSlug}
            number={targetNumber}
            lifecycle={lifecycle}
            reviewDecision={String(reviewsSummary?.decision ?? merged.reviewDecision ?? '').trim()}
            reviewsSummary={reviewsSummary}
            viewerLogin={viewerLogin || undefined}
            viewerAuthenticated={viewerAuthenticated}
            mergeActionId={mergeActionId || undefined}
            updateBranchActionId={updateBranchActionId || undefined}
            onAction={onAction}
          />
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
              viewerIsAuthor={viewerIsAuthor}
              onAction={onAction}
              trigger={
                <button
                  type="button"
                  data-sdui-sidebar-review-btn="true"
                  data-sdui-awaiting-your-review={isAwaitingViewerReview ? 'true' : undefined}
                  title={isAwaitingViewerReview ? t('sdui.sidebar.awaitingYourReview') : undefined}
                  className="flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-primary px-2.5 text-[12px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
                >
                  <CheckCircle2 className="size-3.5" strokeWidth={1.9} />
                  <span>{reviewSubmitLabel}</span>
                  {isAwaitingViewerReview ? (
                    <span
                      aria-hidden="true"
                      className="size-1.5 shrink-0 rounded-full bg-[var(--verdor-amber)]"
                    />
                  ) : null}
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
          {webUrl || quoteActionId ? (
            <div
              data-slot="sdui-entity-sidebar-utility-row"
              className="flex items-center gap-1.5"
            >
              {webUrl ? (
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
              ) : null}
              {quoteActionId ? (
                <button
                  type="button"
                  data-sdui-sidebar-quote-btn="true"
                  title={quoteLabel}
                  aria-label={quoteLabel}
                  onClick={() =>
                    void onAction({
                      actionId: quoteActionId,
                      actionKind: 'call_plugin_action',
                      payloadJson: '{}',
                    })
                  }
                  className="flex size-7.5 shrink-0 items-center justify-center rounded-md border border-border/60 text-muted-foreground tx-fast cursor-pointer hover:bg-accent/55 hover:text-foreground"
                >
                  <MessageSquareQuote className="size-3.5" strokeWidth={1.75} />
                </button>
              ) : null}
              {webUrl ? (
                <button
                  type="button"
                  data-sdui-sidebar-copy-btn="true"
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
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
