/**
 * `[Renderer]` 讨论流开放原语（`comment_thread` / `entity_sidebar`）的统一活动时间线归一化与分层渲染子模块。
 *
 * @remarks
 * 承接 `design/0078`（v2.2 §10）与 `spec/0005` / `spec/0007` / `spec/0008` / `spec/0015`：
 * - 零插件业务硬编码，面向所有提供 `timeline[]` / `reviewsSummary` / `timelineMeta` 切片的开放插件复用；
 * - 无 `timeline` 字段时自动将旧 `comments[]` 映射为 `entryKind: "comment"`，保持 100% 向下兼容；
 * - 严格分层渲染审阅裁决语义卡（{@link SduiThreadReviewCard}）、无框连续提交组（{@link SduiThreadCommitGroup}）
 *   与无框紧凑状态流单行（{@link SduiThreadStatusEventRow}），所有正文与批注经 `<VerdorMarkdown profile="plugin-sdui">` 渲染，
 *   全部状态流文本采用纯文本节点（零 `dangerouslySetInnerHTML`），严守 `check:ui-sop`（零字面量 `#RRGGBB` 兜底色、
 *   圆标统一 `size-5 rounded-full`、零 `transition-all` 与 `ease-in`）。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import {
  Ban,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleDot,
  CircleSlash,
  Copy,
  ExternalLink,
  Eye,
  FileDiff,
  FileWarning,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequestDraft,
  Link2,
  Loader2,
  Lock,
  MessageSquare,
  MessageSquareQuote,
  Milestone,
  MoreHorizontal,
  Pencil,
  PencilLine,
  Pin,
  PinOff,
  RefreshCw,
  RotateCcw,
  Tag,
  Trash2,
  Unlock,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { VerdorMarkdown } from '@/components/markdown';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  formatLocalizedDateTimeString,
  formatLocalizedDateTimeTooltip,
} from '@/lib/formatIntl';
import { cn } from '@/lib/utils';
import { SduiUserAvatar } from './SduiUserAvatar';

// ==============================
// 导出时间线、审阅汇总与元信息契约
// ==============================

/** 统一时间线节点种类。 */
export type ThreadTimelineEntryKind = 'comment' | 'review' | 'commit_group' | 'event';

/** 单条审阅裁决状态枚举。 */
export type ThreadReviewState = 'approved' | 'changes_requested' | 'commented' | 'dismissed';

/** 侧栏审阅者个人最新裁决状态枚举（额外包含待审阅 `pending`）。 */
export type ReviewerStatusState = ThreadReviewState | 'pending';

/** 26 项标准状态流事件类型枚举（25 类具体状态事件 + `generic` 兜底）。 */
export type ThreadEventType =
  | 'renamed'
  | 'closed'
  | 'reopened'
  | 'merged'
  | 'draft'
  | 'ready_for_review'
  | 'labeled'
  | 'unlabeled'
  | 'assigned'
  | 'unassigned'
  | 'review_requested'
  | 'review_request_removed'
  | 'review_dismissed'
  | 'milestoned'
  | 'demilestoned'
  | 'base_ref_changed'
  | 'force_pushed'
  | 'branch_deleted'
  | 'branch_restored'
  | 'referenced'
  | 'cross_referenced'
  | 'locked'
  | 'unlocked'
  | 'pinned'
  | 'unpinned'
  | 'generic';

/** 审阅卡片附带的单条代码行级批注。 */
export interface NormalizedReviewInlineComment {
  readonly id: string;
  readonly path: string;
  readonly line: number;
  readonly startLine?: number;
  readonly side?: 'additions' | 'deletions';
  readonly body: string;
  readonly resolved?: boolean;
  readonly outdated?: boolean;
  readonly url?: string;
}

/** 连续提交组中的单条提交引用。 */
export interface NormalizedTimelineCommitRef {
  readonly sha: string;
  readonly shortSha: string;
  readonly message: string;
  readonly author?: string;
  readonly authorAvatar?: string;
  readonly createdAt?: string;
  readonly statusTone?: 'done' | 'destructive' | 'amber' | 'muted';
  readonly url?: string;
}

/** 状态流事件中的彩色标签项。 */
export interface NormalizedEventLabel {
  readonly name: string;
  readonly color?: string;
}

/** 状态流事件中的被指派/审阅目标用户或团队。 */
export interface NormalizedEventTarget {
  readonly login: string;
  readonly avatarUrl?: string;
  readonly isTeam?: boolean;
}

/** 跨引用状态流事件中的来源实体元数据。 */
export interface NormalizedEventSource {
  readonly repo?: string;
  readonly number?: number;
  readonly title?: string;
  readonly kind?: 'pr' | 'issue' | 'commit';
  readonly state?: 'open' | 'closed' | 'merged' | 'draft';
  readonly url?: string;
  readonly openViewId?: string;
}

/** 状态流事件结构化细节字典。 */
export interface NormalizedEventDetail {
  readonly from?: string;
  readonly to?: string;
  readonly labels?: readonly NormalizedEventLabel[];
  readonly targets?: readonly NormalizedEventTarget[];
  readonly commitSha?: string;
  readonly commitShortSha?: string;
  readonly commitUrl?: string;
  readonly commitOpenViewId?: string;
  readonly refName?: string;
  readonly stateReason?: string;
  readonly lockReason?: string;
  readonly reviewAuthor?: string;
  readonly dismissalMessage?: string;
  readonly source?: NormalizedEventSource;
}

/** 归一化后的普通评论时间线条目。 */
export interface NormalizedCommentTimelineEntry {
  readonly id: string;
  readonly entryKind: 'comment';
  readonly author: string;
  readonly authorAvatar?: string;
  readonly role?: string;
  readonly createdAt?: string;
  readonly body: string;
  readonly url?: string;
}

/** 归一化后的审阅裁决时间线条目。 */
export interface NormalizedReviewTimelineEntry {
  readonly id: string;
  readonly entryKind: 'review';
  readonly author: string;
  readonly authorAvatar?: string;
  readonly role?: string;
  readonly createdAt?: string;
  readonly state: ThreadReviewState;
  readonly stateLabel?: string;
  readonly commitShortSha?: string;
  readonly body?: string;
  readonly url?: string;
  readonly dismissedBy?: string;
  readonly dismissalMessage?: string;
  readonly inlineComments?: readonly NormalizedReviewInlineComment[];
}

/** 归一化后的连续提交组时间线条目。 */
export interface NormalizedCommitGroupTimelineEntry {
  readonly id: string;
  readonly entryKind: 'commit_group';
  readonly actor: string;
  readonly actorAvatar?: string;
  readonly createdAt?: string;
  readonly commits: readonly NormalizedTimelineCommitRef[];
}

/** 归一化后的状态流事件时间线条目。 */
export interface NormalizedStatusEventTimelineEntry {
  readonly id: string;
  readonly entryKind: 'event';
  readonly eventType: ThreadEventType;
  readonly actor: string;
  readonly actorAvatar?: string;
  readonly createdAt?: string;
  readonly summary?: string;
  readonly detail?: NormalizedEventDetail;
}

/** 统一时间线四类条目联合类型。 */
export type NormalizedTimelineEntry =
  | NormalizedCommentTimelineEntry
  | NormalizedReviewTimelineEntry
  | NormalizedCommitGroupTimelineEntry
  | NormalizedStatusEventTimelineEntry;

/** 侧栏「审阅者」分节的单条审阅者权威状态。 */
export interface NormalizedReviewerStatus {
  readonly login: string;
  readonly avatarUrl?: string;
  readonly isTeam?: boolean;
  readonly state: ReviewerStatusState;
  readonly submittedAt?: string;
  readonly latestReviewAnchorId?: string;
  readonly isCodeOwner?: boolean;
  readonly codeOwnerPaths?: readonly string[];
  readonly statusBusy?: boolean;
  readonly statusEmoji?: string;
  readonly statusMessage?: string;
}

/** PR 审阅者整体裁决与明细汇总。 */
export interface NormalizedReviewsSummary {
  readonly decision?: string;
  readonly decisionLabel?: string;
  readonly approvedCount: number;
  readonly changesRequestedCount: number;
  readonly pendingCount: number;
  readonly reviewers: readonly NormalizedReviewerStatus[];
}

/** 时间线分页截断与降级元信息。 */
export interface NormalizedTimelineMeta {
  readonly totalCount: number;
  readonly shownCount: number;
  readonly truncated: boolean;
  readonly degraded: boolean;
  readonly source?: 'graphql' | 'rest';
}

/** 提交下钻动作统一载荷参数。 */
export interface TimelineCommitDrillTarget {
  readonly sha: string;
  readonly shortSha: string;
  readonly message?: string;
  readonly author?: string;
  readonly openViewId?: string;
  readonly url?: string;
}

// ==============================
// 导出安全校验与数据归一化函数
// ==============================

const HEX_COLOR_RE = /^[0-9a-fA-F]{6}$/;
const SAFE_HTTP_URL_RE = /^https?:\/\//i;
const COMMIT_COLLAPSE_THRESHOLD = 5;

const KNOWN_EVENT_TYPES = new Set<ThreadEventType>([
  'renamed',
  'closed',
  'reopened',
  'merged',
  'draft',
  'ready_for_review',
  'labeled',
  'unlabeled',
  'assigned',
  'unassigned',
  'review_requested',
  'review_request_removed',
  'review_dismissed',
  'milestoned',
  'demilestoned',
  'base_ref_changed',
  'force_pushed',
  'branch_deleted',
  'branch_restored',
  'referenced',
  'cross_referenced',
  'locked',
  'unlocked',
  'pinned',
  'unpinned',
  'generic',
]);

/** 校验外部链接是否符合 `http://` 或 `https://` 白名单协议。 */
export function isSafeTimelineHttpUrl(url: string | undefined): url is string {
  return Boolean(url && SAFE_HTTP_URL_RE.test(url.trim()));
}

/** 将后端角色关联枚举映射为 `rightSide` 命名空间的 i18n 键名。 */
export function resolveThreadRoleLabelKey(rawRole: string | undefined): string | null {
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

/**
 * 归一化统一时间线数组；当切片未提供 `timeline` 时自动将旧 `comments[]` 映射为 `entryKind: "comment"`，
 * 确保与旧版插件及历史切片载荷 100% 向下兼容。
 */
export function normalizeThreadTimeline(
  rawTimeline: unknown,
  rawComments: unknown,
  participantFallback: string,
): NormalizedTimelineEntry[] {
  const hasExplicitTimeline = Array.isArray(rawTimeline) && rawTimeline.length > 0;
  if (!hasExplicitTimeline) {
    if (Array.isArray(rawComments) && rawComments.length > 0) {
      return normalizeLegacyCommentsAsTimeline(rawComments, participantFallback);
    }
    return [];
  }

  const out: NormalizedTimelineEntry[] = [];
  for (let i = 0; i < rawTimeline.length; i += 1) {
    const raw = rawTimeline[i];
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    const kind = String(rec.entryKind ?? 'comment').trim().toLowerCase();

    if (kind === 'comment') {
      const normalized = normalizeCommentEntry(rec, i, participantFallback);
      if (normalized) out.push(normalized);
      continue;
    }

    if (kind === 'review') {
      const normalized = normalizeReviewEntry(rec, i, participantFallback);
      if (normalized) out.push(normalized);
      continue;
    }

    if (kind === 'commit_group') {
      const normalized = normalizeCommitGroupEntry(rec, i, participantFallback);
      if (normalized) out.push(normalized);
      continue;
    }

    if (kind === 'event') {
      const normalized = normalizeStatusEventEntry(rec, i, participantFallback);
      if (normalized) out.push(normalized);
    }
  }
  return out;
}

/** 归一化 `reviewsSummary` 切片字段。 */
export function normalizeReviewsSummary(raw: unknown): NormalizedReviewsSummary | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const decision = String(rec.decision ?? '').trim() || undefined;
  const decisionLabel = String(rec.decisionLabel ?? '').trim() || undefined;
  const approvedCount = Math.max(0, Math.trunc(Number(rec.approvedCount ?? 0) || 0));
  const changesRequestedCount = Math.max(
    0,
    Math.trunc(Number(rec.changesRequestedCount ?? 0) || 0),
  );
  const pendingCount = Math.max(0, Math.trunc(Number(rec.pendingCount ?? 0) || 0));

  const reviewers: NormalizedReviewerStatus[] = [];
  if (Array.isArray(rec.reviewers)) {
    for (const item of rec.reviewers) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const login = String(r.login ?? '').trim();
      if (!login) continue;
      const state = normalizeReviewerStatusState(String(r.state ?? ''));
      if (!state) continue;
      const avatarUrl = String(r.avatarUrl ?? '').trim() || undefined;
      const submittedAt = String(r.submittedAt ?? '').trim() || undefined;
      const latestReviewAnchorId = String(r.latestReviewAnchorId ?? '').trim() || undefined;
      const codeOwnerPaths = Array.isArray(r.codeOwnerPaths)
        ? r.codeOwnerPaths.map((p) => String(p ?? '').trim()).filter(Boolean)
        : undefined;
      const statusEmoji = String(r.statusEmoji ?? '').trim() || undefined;
      const statusMessage = String(r.statusMessage ?? '').trim() || undefined;
      reviewers.push({
        login,
        ...(avatarUrl ? { avatarUrl } : {}),
        ...(r.isTeam === true ? { isTeam: true } : {}),
        state,
        ...(submittedAt ? { submittedAt } : {}),
        ...(latestReviewAnchorId ? { latestReviewAnchorId } : {}),
        ...(r.isCodeOwner === true ? { isCodeOwner: true } : {}),
        ...(codeOwnerPaths && codeOwnerPaths.length > 0 ? { codeOwnerPaths } : {}),
        ...(r.statusBusy === true ? { statusBusy: true } : {}),
        ...(statusEmoji ? { statusEmoji } : {}),
        ...(statusMessage ? { statusMessage } : {}),
      });
    }
  }

  return {
    ...(decision ? { decision } : {}),
    ...(decisionLabel ? { decisionLabel } : {}),
    approvedCount,
    changesRequestedCount,
    pendingCount,
    reviewers,
  };
}

/** 归一化 `timelineMeta` 切片元信息。 */
export function normalizeTimelineMeta(raw: unknown): NormalizedTimelineMeta | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const totalCount = Math.max(0, Math.trunc(Number(rec.totalCount ?? 0) || 0));
  const shownCount = Math.max(0, Math.trunc(Number(rec.shownCount ?? 0) || 0));
  const rawSource = String(rec.source ?? '').trim().toLowerCase();
  const source: 'graphql' | 'rest' | undefined =
    rawSource === 'graphql' || rawSource === 'rest' ? rawSource : undefined;
  return {
    totalCount,
    shownCount,
    truncated: Boolean(rec.truncated),
    degraded: Boolean(rec.degraded),
    ...(source ? { source } : {}),
  };
}

// ==============================
// 私有数据解析与事件视觉辅助
// ==============================

function normalizeReviewState(raw: string): ThreadReviewState | null {
  switch (raw.trim().toLowerCase()) {
    case 'approved':
      return 'approved';
    case 'changes_requested':
      return 'changes_requested';
    case 'commented':
      return 'commented';
    case 'dismissed':
      return 'dismissed';
    default:
      return null;
  }
}

function normalizeReviewerStatusState(raw: string): ReviewerStatusState | null {
  const clean = raw.trim().toLowerCase();
  if (clean === 'pending') return 'pending';
  return normalizeReviewState(clean);
}

function normalizeSafeUrl(raw: unknown): string | undefined {
  const s = String(raw ?? '').trim();
  return isSafeTimelineHttpUrl(s) ? s : undefined;
}

function normalizeCommentEntry(
  rec: Record<string, unknown>,
  idx: number,
  participantFallback: string,
): NormalizedCommentTimelineEntry | null {
  const body = String(rec.body ?? rec.bodyMarkdown ?? '').trim();
  if (!body) return null;
  const authorAvatar = String(rec.authorAvatar ?? '').trim() || undefined;
  const role = String(rec.role ?? rec.authorAssociation ?? '').trim() || undefined;
  const createdAt = String(rec.createdAt ?? rec.time ?? '').trim() || undefined;
  const url = normalizeSafeUrl(rec.url);
  return {
    id: String(rec.id ?? `cm-${idx}`),
    entryKind: 'comment',
    author: String(rec.author ?? '').trim() || participantFallback,
    ...(authorAvatar ? { authorAvatar } : {}),
    ...(role ? { role } : {}),
    ...(createdAt ? { createdAt } : {}),
    body,
    ...(url ? { url } : {}),
  };
}

function normalizeLegacyCommentsAsTimeline(
  rawComments: readonly unknown[],
  participantFallback: string,
): NormalizedCommentTimelineEntry[] {
  const out: NormalizedCommentTimelineEntry[] = [];
  for (let i = 0; i < rawComments.length; i += 1) {
    const entry = rawComments[i];
    if (!entry || typeof entry !== 'object') continue;
    const normalized = normalizeCommentEntry(
      entry as Record<string, unknown>,
      i,
      participantFallback,
    );
    if (normalized) out.push(normalized);
  }
  return out;
}

function normalizeReviewInlineComments(raw: unknown): NormalizedReviewInlineComment[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedReviewInlineComment[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const path = String(rec.path ?? '').trim().replace(/^\/+/, '');
    const body = String(rec.body ?? '').trim();
    if (!path || !body) continue;
    const line = Math.max(0, Math.trunc(Number(rec.line ?? 0) || 0));
    const startLine = Math.max(0, Math.trunc(Number(rec.startLine ?? rec.start_line ?? 0) || 0));
    const rawSide = String(rec.side ?? '').trim().toLowerCase();
    const side: 'additions' | 'deletions' | undefined =
      rawSide === 'deletions' || rawSide === 'left'
        ? 'deletions'
        : rawSide === 'additions' || rawSide === 'right'
          ? 'additions'
          : undefined;
    const url = normalizeSafeUrl(rec.url);
    out.push({
      id: String(rec.id ?? `ic-${i}`),
      path,
      line,
      ...(startLine > 0 ? { startLine } : {}),
      ...(side ? { side } : {}),
      body,
      ...(rec.resolved === true ? { resolved: true } : {}),
      ...(rec.outdated === true ? { outdated: true } : {}),
      ...(url ? { url } : {}),
    });
  }
  return out;
}

function normalizeReviewEntry(
  rec: Record<string, unknown>,
  idx: number,
  participantFallback: string,
): NormalizedReviewTimelineEntry | null {
  const state = normalizeReviewState(String(rec.state ?? ''));
  if (!state) return null;
  const authorAvatar = String(rec.authorAvatar ?? '').trim() || undefined;
  const role = String(rec.role ?? rec.authorAssociation ?? '').trim() || undefined;
  const createdAt = String(rec.createdAt ?? rec.submittedAt ?? '').trim() || undefined;
  const stateLabel = String(rec.stateLabel ?? '').trim() || undefined;
  const commitShortSha = String(rec.commitShortSha ?? '').trim() || undefined;
  const body = String(rec.body ?? '').trim() || undefined;
  const url = normalizeSafeUrl(rec.url);
  const dismissedBy = String(rec.dismissedBy ?? '').trim() || undefined;
  const dismissalMessage = String(rec.dismissalMessage ?? '').trim() || undefined;
  const inlineComments = normalizeReviewInlineComments(rec.inlineComments);

  return {
    id: String(rec.id ?? `rev-${idx}`),
    entryKind: 'review',
    author: String(rec.author ?? '').trim() || participantFallback,
    ...(authorAvatar ? { authorAvatar } : {}),
    ...(role ? { role } : {}),
    ...(createdAt ? { createdAt } : {}),
    state,
    ...(stateLabel ? { stateLabel } : {}),
    ...(commitShortSha ? { commitShortSha } : {}),
    ...(body ? { body } : {}),
    ...(url ? { url } : {}),
    ...(dismissedBy ? { dismissedBy } : {}),
    ...(dismissalMessage ? { dismissalMessage } : {}),
    ...(inlineComments.length > 0 ? { inlineComments } : {}),
  };
}

function normalizeCommitGroupEntry(
  rec: Record<string, unknown>,
  idx: number,
  participantFallback: string,
): NormalizedCommitGroupTimelineEntry | null {
  if (!Array.isArray(rec.commits) || rec.commits.length === 0) return null;
  const commits: NormalizedTimelineCommitRef[] = [];
  for (const item of rec.commits) {
    if (!item || typeof item !== 'object') continue;
    const c = item as Record<string, unknown>;
    const sha = String(c.sha ?? c.hash ?? '').trim();
    const shortSha = String(c.shortSha ?? c.shortHash ?? sha.slice(0, 7)).trim();
    if (!sha && !shortSha) continue;
    const rawTone = String(c.statusTone ?? '').trim().toLowerCase();
    const statusTone: NormalizedTimelineCommitRef['statusTone'] =
      rawTone === 'done' || rawTone === 'destructive' || rawTone === 'amber' || rawTone === 'muted'
        ? rawTone
        : undefined;
    const author = String(c.author ?? '').trim() || undefined;
    const authorAvatar = String(c.authorAvatar ?? '').trim() || undefined;
    const createdAt = String(c.createdAt ?? '').trim() || undefined;
    const url = normalizeSafeUrl(c.url);
    commits.push({
      sha: sha || shortSha,
      shortSha: shortSha || sha.slice(0, 7),
      message: String(c.message ?? c.subject ?? '').trim(),
      ...(author ? { author } : {}),
      ...(authorAvatar ? { authorAvatar } : {}),
      ...(createdAt ? { createdAt } : {}),
      ...(statusTone ? { statusTone } : {}),
      ...(url ? { url } : {}),
    });
  }
  if (commits.length === 0) return null;

  const actorAvatar = String(rec.actorAvatar ?? '').trim() || undefined;
  const createdAt = String(rec.createdAt ?? '').trim() || undefined;
  return {
    id: String(rec.id ?? `cg-${idx}`),
    entryKind: 'commit_group',
    actor: String(rec.actor ?? '').trim() || commits[0]?.author || participantFallback,
    ...(actorAvatar ? { actorAvatar } : {}),
    ...(createdAt ? { createdAt } : {}),
    commits,
  };
}

function normalizeEventDetail(raw: unknown): NormalizedEventDetail | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const from = String(rec.from ?? '').trim() || undefined;
  const to = String(rec.to ?? '').trim() || undefined;
  const commitSha = String(rec.commitSha ?? '').trim() || undefined;
  const commitShortSha =
    String(rec.commitShortSha ?? '').trim() || (commitSha ? commitSha.slice(0, 7) : undefined);
  const commitUrl = normalizeSafeUrl(rec.commitUrl);
  const commitOpenViewId = String(rec.commitOpenViewId ?? '').trim() || undefined;
  const refName = String(rec.refName ?? '').trim() || undefined;
  const stateReason = String(rec.stateReason ?? '').trim() || undefined;
  const lockReason = String(rec.lockReason ?? '').trim() || undefined;
  const reviewAuthor = String(rec.reviewAuthor ?? '').trim() || undefined;
  const dismissalMessage = String(rec.dismissalMessage ?? '').trim() || undefined;

  const labels: NormalizedEventLabel[] = [];
  if (Array.isArray(rec.labels)) {
    for (const item of rec.labels) {
      if (!item || typeof item !== 'object') continue;
      const lb = item as Record<string, unknown>;
      const name = String(lb.name ?? '').trim();
      if (!name) continue;
      const rawHex = String(lb.color ?? '').trim().replace(/^#/, '');
      const color = HEX_COLOR_RE.test(rawHex) ? rawHex : undefined;
      labels.push({ name, ...(color ? { color } : {}) });
    }
  }

  const targets: NormalizedEventTarget[] = [];
  if (Array.isArray(rec.targets)) {
    for (const item of rec.targets) {
      if (!item || typeof item !== 'object') continue;
      const tg = item as Record<string, unknown>;
      const login = String(tg.login ?? tg.name ?? '').trim();
      if (!login) continue;
      const avatarUrl = String(tg.avatarUrl ?? '').trim() || undefined;
      targets.push({
        login,
        ...(avatarUrl ? { avatarUrl } : {}),
        ...(tg.isTeam === true ? { isTeam: true } : {}),
      });
    }
  }

  let source: NormalizedEventSource | undefined;
  if (rec.source && typeof rec.source === 'object' && !Array.isArray(rec.source)) {
    const s = rec.source as Record<string, unknown>;
    const repo = String(s.repo ?? '').trim() || undefined;
    const rawNum = Math.trunc(Number(s.number ?? 0) || 0);
    const number = rawNum > 0 ? rawNum : undefined;
    const title = String(s.title ?? '').trim() || undefined;
    const rawKind = String(s.kind ?? '').trim().toLowerCase();
    const kind: NormalizedEventSource['kind'] =
      rawKind === 'pr' || rawKind === 'issue' || rawKind === 'commit' ? rawKind : undefined;
    const rawState = String(s.state ?? '').trim().toLowerCase();
    const state: NormalizedEventSource['state'] =
      rawState === 'open' ||
      rawState === 'closed' ||
      rawState === 'merged' ||
      rawState === 'draft'
        ? rawState
        : undefined;
    const url = normalizeSafeUrl(s.url);
    const openViewId = String(s.openViewId ?? '').trim() || undefined;
    if (repo || number || title || url || openViewId) {
      source = {
        ...(repo ? { repo } : {}),
        ...(number ? { number } : {}),
        ...(title ? { title } : {}),
        ...(kind ? { kind } : {}),
        ...(state ? { state } : {}),
        ...(url ? { url } : {}),
        ...(openViewId ? { openViewId } : {}),
      };
    }
  }

  return {
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(labels.length > 0 ? { labels } : {}),
    ...(targets.length > 0 ? { targets } : {}),
    ...(commitSha ? { commitSha } : {}),
    ...(commitShortSha ? { commitShortSha } : {}),
    ...(commitUrl ? { commitUrl } : {}),
    ...(commitOpenViewId ? { commitOpenViewId } : {}),
    ...(refName ? { refName } : {}),
    ...(stateReason ? { stateReason } : {}),
    ...(lockReason ? { lockReason } : {}),
    ...(reviewAuthor ? { reviewAuthor } : {}),
    ...(dismissalMessage ? { dismissalMessage } : {}),
    ...(source ? { source } : {}),
  };
}

function normalizeStatusEventEntry(
  rec: Record<string, unknown>,
  idx: number,
  participantFallback: string,
): NormalizedStatusEventTimelineEntry {
  const rawType = String(rec.eventType ?? 'generic').trim().toLowerCase() as ThreadEventType;
  const eventType: ThreadEventType = KNOWN_EVENT_TYPES.has(rawType) ? rawType : 'generic';
  const actorAvatar = String(rec.actorAvatar ?? '').trim() || undefined;
  const createdAt = String(rec.createdAt ?? '').trim() || undefined;
  const summary = String(rec.summary ?? '').trim() || undefined;
  const detail = normalizeEventDetail(rec.detail);
  return {
    id: String(rec.id ?? `ev-${idx}`),
    entryKind: 'event',
    eventType,
    actor: String(rec.actor ?? '').trim() || participantFallback,
    ...(actorAvatar ? { actorAvatar } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(summary ? { summary } : {}),
    ...(detail ? { detail } : {}),
  };
}

function resolveCommitStatusDotClass(tone: NormalizedTimelineCommitRef['statusTone']): string {
  switch (tone) {
    case 'done':
      return 'bg-[var(--verdor-done)]';
    case 'destructive':
      return 'bg-destructive';
    case 'amber':
      return 'bg-[var(--verdor-amber)]';
    default:
      return 'bg-muted-foreground/50';
  }
}

interface EventIconBadgeSpec {
  readonly icon: React.ReactNode;
  readonly style?: React.CSSProperties;
  readonly className?: string;
}

function resolveEventBadgeSpec(
  eventType: ThreadEventType,
  stateReason?: string,
): EventIconBadgeSpec {
  const cls = 'size-3 shrink-0';
  switch (eventType) {
    case 'merged':
      return {
        icon: <GitMerge className={cls} strokeWidth={2} />,
        style: {
          backgroundColor:
            'color-mix(in srgb, var(--label-plugin-indigo, var(--verdor-plum)) 16%, transparent)',
          borderColor:
            'color-mix(in srgb, var(--label-plugin-indigo, var(--verdor-plum)) 38%, transparent)',
          color: 'var(--label-plugin-indigo, var(--verdor-plum))',
        },
      };
    case 'closed':
      return stateReason === 'not_planned'
        ? {
            icon: <CircleSlash className={cls} strokeWidth={1.9} />,
            className: 'border-border bg-muted/80 text-muted-foreground',
          }
        : {
            icon: <CircleCheck className={cls} strokeWidth={1.9} />,
            style: {
              backgroundColor:
                'color-mix(in srgb, var(--label-plugin-indigo, var(--verdor-plum)) 14%, transparent)',
              borderColor:
                'color-mix(in srgb, var(--label-plugin-indigo, var(--verdor-plum)) 34%, transparent)',
              color: 'var(--label-plugin-indigo, var(--verdor-plum))',
            },
          };
    case 'reopened':
      return {
        icon: <RotateCcw className={cls} strokeWidth={1.9} />,
        style: {
          backgroundColor: 'color-mix(in srgb, var(--verdor-done) 15%, transparent)',
          borderColor: 'color-mix(in srgb, var(--verdor-done) 35%, transparent)',
          color: 'var(--verdor-done)',
        },
      };
    case 'draft':
      return {
        icon: <GitPullRequestDraft className={cls} strokeWidth={1.85} />,
        className: 'border-border bg-muted/80 text-muted-foreground',
      };
    case 'ready_for_review':
      return {
        icon: <Eye className={cls} strokeWidth={1.9} />,
        style: {
          backgroundColor: 'color-mix(in srgb, var(--verdor-done) 14%, transparent)',
          borderColor: 'color-mix(in srgb, var(--verdor-done) 34%, transparent)',
          color: 'var(--verdor-done)',
        },
      };
    case 'renamed':
      return {
        icon: <PencilLine className={cls} strokeWidth={1.85} />,
        className: 'border-border bg-muted/75 text-muted-foreground',
      };
    case 'labeled':
    case 'unlabeled':
      return {
        icon: <Tag className={cls} strokeWidth={1.85} />,
        className: 'border-border bg-muted/75 text-muted-foreground',
      };
    case 'assigned':
      return {
        icon: <UserPlus className={cls} strokeWidth={1.85} />,
        className: 'border-border bg-muted/75 text-muted-foreground',
      };
    case 'unassigned':
    case 'review_request_removed':
      return {
        icon: <UserMinus className={cls} strokeWidth={1.85} />,
        className: 'border-border bg-muted/75 text-muted-foreground',
      };
    case 'review_requested':
      return {
        icon: <UserCheck className={cls} strokeWidth={1.85} />,
        style: {
          backgroundColor: 'color-mix(in srgb, var(--verdor-amber) 14%, transparent)',
          borderColor: 'color-mix(in srgb, var(--verdor-amber) 35%, transparent)',
          color: 'var(--verdor-amber)',
        },
      };
    case 'review_dismissed':
      return {
        icon: <Ban className={cls} strokeWidth={1.85} />,
        className: 'border-border bg-muted/75 text-muted-foreground',
      };
    case 'milestoned':
    case 'demilestoned':
      return {
        icon: <Milestone className={cls} strokeWidth={1.85} />,
        className: 'border-border bg-muted/75 text-muted-foreground',
      };
    case 'force_pushed':
      return {
        icon: <RefreshCw className={cls} strokeWidth={1.85} />,
        style: {
          backgroundColor: 'color-mix(in srgb, var(--verdor-amber) 14%, transparent)',
          borderColor: 'color-mix(in srgb, var(--verdor-amber) 35%, transparent)',
          color: 'var(--verdor-amber)',
        },
      };
    case 'base_ref_changed':
    case 'branch_deleted':
    case 'branch_restored':
      return {
        icon: <GitBranch className={cls} strokeWidth={1.85} />,
        className: 'border-border bg-muted/75 text-muted-foreground',
      };
    case 'referenced':
      return {
        icon: <Bookmark className={cls} strokeWidth={1.85} />,
        className: 'border-border bg-muted/75 text-muted-foreground',
      };
    case 'cross_referenced':
      return {
        icon: <Link2 className={cls} strokeWidth={1.85} />,
        className: 'border-border bg-muted/75 text-emphasis',
      };
    case 'locked':
      return {
        icon: <Lock className={cls} strokeWidth={1.85} />,
        className: 'border-border bg-muted/75 text-muted-foreground',
      };
    case 'unlocked':
      return {
        icon: <Unlock className={cls} strokeWidth={1.85} />,
        className: 'border-border bg-muted/75 text-muted-foreground',
      };
    case 'pinned':
      return {
        icon: <Pin className={cls} strokeWidth={1.85} />,
        className: 'border-border bg-muted/75 text-muted-foreground',
      };
    case 'unpinned':
      return {
        icon: <PinOff className={cls} strokeWidth={1.85} />,
        className: 'border-border bg-muted/75 text-muted-foreground',
      };
    case 'generic':
    default:
      return {
        icon: <CircleDot className={cls} strokeWidth={1.85} />,
        className: 'border-border bg-muted/75 text-muted-foreground',
      };
  }
}

function resolveSourceStateClass(state: NormalizedEventSource['state']): string {
  switch (state) {
    case 'open':
      return 'border-[var(--verdor-done)]/35 bg-[var(--verdor-done)]/12 text-[var(--verdor-done)]';
    case 'merged':
      return 'border-[var(--verdor-plum)]/35 bg-[var(--verdor-plum)]/12 text-[var(--verdor-plum)]';
    case 'closed':
      return 'border-border bg-muted/70 text-muted-foreground';
    case 'draft':
    default:
      return 'border-border bg-muted/55 text-muted-foreground';
  }
}

// ==============================
// 导出楼层/评论通用 ⋯ 操作浮层（对齐 GitHub：复制链接 / 引用回复 / 编辑 / 二次确认删除）
// ==============================

/** {@link SduiThreadPostActionsMenu} 输入属性。 */
export interface SduiThreadPostActionsMenuProps {
  /** 楼层或评论锚点标识（`'root'` 或评论/审阅 `id`）。 */
  readonly anchorId: string;
  /** 可选直达外部链接（存在时展示「复制链接」）。 */
  readonly url?: string;
  /** 是否允许引用回复至底部评论框。 */
  readonly canQuote?: boolean;
  /** 点击「引用回复」回调。 */
  readonly onQuote?: () => void;
  /** 是否允许编辑该条目正文（主楼 / 本人或有权限评论 / 本人审阅）。 */
  readonly canEdit?: boolean;
  /** 点击「编辑」进入行内编辑态回调。 */
  readonly onEdit?: () => void;
  /** 是否允许删除该评论（仅评论，主楼与已提交审阅按 GitHub 语义不支持删除）。 */
  readonly canDelete?: boolean;
  /** 确认删除回调（返回 `true` 时关闭浮层）。 */
  readonly onDelete?: () => Promise<boolean>;
}

/**
 * `[Renderer]` 主楼、评论与审阅卡片右上角 `⋯` 操作浮层（对齐 GitHub：复制链接 / 引用回复 / 编辑 / 二次确认删除）。
 */
export const SduiThreadPostActionsMenu: React.FC<SduiThreadPostActionsMenuProps> = ({
  anchorId,
  url,
  canQuote = false,
  onQuote,
  canEdit = false,
  onEdit,
  canDelete = false,
  onDelete,
}) => {
  const { t } = useAppTranslation('rightSide');
  const [open, setOpen] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);

  const hasCopy = Boolean(url && isSafeTimelineHttpUrl(url));
  const hasQuote = Boolean(canQuote && onQuote);
  const hasEdit = Boolean(canEdit && onEdit);
  const hasDelete = Boolean(canDelete && onDelete);

  if (!hasCopy && !hasQuote && !hasEdit && !hasDelete) {
    return null;
  }

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setConfirmDelete(false);
    }
  };

  const handleCopy = () => {
    if (!url || typeof navigator === 'undefined' || !navigator.clipboard) return;
    void navigator.clipboard.writeText(url).catch(() => {});
    setOpen(false);
  };

  const handleQuote = () => {
    onQuote?.();
    setOpen(false);
  };

  const handleEdit = () => {
    onEdit?.();
    setOpen(false);
  };

  const handleDeleteClick = async () => {
    if (!onDelete || deleting) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setDeleting(true);
    try {
      const ok = await onDelete();
      if (ok) {
        setOpen(false);
        setConfirmDelete(false);
      }
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        render={
          <button
            type="button"
            data-sdui-post-menu-trigger={anchorId}
            title={t('sdui.thread.postActionsTitle')}
            aria-label={t('sdui.thread.postActionsTitle')}
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/75 tx-fast cursor-pointer hover:bg-accent/65 hover:text-foreground"
          >
            <MoreHorizontal className="size-3.5" strokeWidth={1.85} />
          </button>
        }
      />
      <PopoverContent
        side="bottom"
        align="end"
        sideOffset={4}
        data-sdui-post-menu-popover={anchorId}
        className="w-40 overflow-hidden p-1 select-none"
      >
        {hasCopy ? (
          <button
            type="button"
            data-sdui-post-copy-btn={anchorId}
            onClick={handleCopy}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11.5px] text-foreground tx-fast cursor-pointer hover:bg-accent/65"
          >
            <Copy className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.8} />
            <span className="truncate">{t('sdui.thread.postCopyLink')}</span>
          </button>
        ) : null}

        {hasQuote ? (
          <button
            type="button"
            data-sdui-post-quote-btn={anchorId}
            onClick={handleQuote}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11.5px] text-foreground tx-fast cursor-pointer hover:bg-accent/65"
          >
            <MessageSquareQuote className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.8} />
            <span className="truncate">{t('sdui.thread.postQuoteReply')}</span>
          </button>
        ) : null}

        {(hasCopy || hasQuote) && (hasEdit || hasDelete) ? (
          <div className="my-1 border-t border-border/50" />
        ) : null}

        {hasEdit ? (
          <button
            type="button"
            data-sdui-post-edit-btn={anchorId}
            onClick={handleEdit}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11.5px] text-foreground tx-fast cursor-pointer hover:bg-accent/65"
          >
            <Pencil className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.8} />
            <span className="truncate">{t('sdui.thread.postEdit')}</span>
          </button>
        ) : null}

        {hasDelete ? (
          <button
            type="button"
            data-sdui-post-delete-btn={anchorId}
            data-sdui-post-delete-confirm={confirmDelete ? anchorId : undefined}
            disabled={deleting}
            onClick={() => void handleDeleteClick()}
            className={cn(
              'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11.5px] tx-fast cursor-pointer disabled:opacity-50',
              confirmDelete
                ? 'bg-destructive/15 font-medium text-destructive hover:bg-destructive/20'
                : 'text-muted-foreground hover:bg-destructive/10 hover:text-destructive',
            )}
          >
            {deleting ? (
              <Loader2 className="size-3.5 shrink-0 animate-spin" />
            ) : (
              <Trash2 className="size-3.5 shrink-0" strokeWidth={1.8} />
            )}
            <span className="truncate">
              {confirmDelete ? t('sdui.thread.postDeleteConfirm') : t('sdui.thread.postDelete')}
            </span>
          </button>
        ) : null}
      </PopoverContent>
    </Popover>
  );
};

// ==============================
// 导出时间线分层节点渲染组件
// ==============================

/** {@link SduiThreadReviewCard} 输入属性。 */
export interface SduiThreadReviewCardProps {
  /** 归一化后的审阅裁决条目。 */
  readonly entry: NormalizedReviewTimelineEntry;
  /** 是否处于右侧目录点击后的柔环高亮态。 */
  readonly highlighted: boolean;
  /** 可选头像批量解析切片键。 */
  readonly avatarResolveDataKey?: string;
  /** 可选切片内联去重 `avatarMap`。 */
  readonly inlineAvatarMap?: Readonly<Record<string, string>>;
  /** 是否允许从行批注一键跳往「变更」Tab。 */
  readonly canJumpToDiff: boolean;
  /** 点击行级批注文件路径或「在变更中查看」时触发。 */
  readonly onJumpToDiffFile: (path: string) => void;
  /** 可选引用回复审阅正文回调。 */
  readonly onQuote?: (body: string) => void;
  /** 可选由外层锚点跳转强制展开行级批注折叠区（定位 `#discussion_r*` 批注时启用，向后兼容旧布尔）。 */
  readonly forceExpandInline?: boolean;
  /** 单调递增的强制展开序号，确保用户手动折叠后再次点击 `#discussion_r*` 仍可重新展开。 */
  readonly forceExpandSeq?: number;
  /** 可选当前高亮中的行级批注锚点 ID（形如 `inline-comment-7001`）。 */
  readonly highlightedInlineAnchorId?: string | null;
  /** 是否允许编辑本人审阅正文（对齐 GitHub：已提交审阅仅支持编辑正文，不支持删除）。 */
  readonly canEdit?: boolean;
  /** 是否正处于本卡片行内编辑态。 */
  readonly isEditing?: boolean;
  /** 行内编辑草稿内容。 */
  readonly editDraft?: string;
  /** 是否正在保存审阅正文。 */
  readonly savingEdit?: boolean;
  /** 进入审阅正文编辑态回调。 */
  readonly onStartEdit?: () => void;
  /** 修改审阅草稿回调。 */
  readonly onEditDraftChange?: (next: string) => void;
  /** 取消审阅编辑回调。 */
  readonly onCancelEdit?: () => void;
  /** 保存审阅正文回调。 */
  readonly onSaveEdit?: () => Promise<void>;
}

/**
 * `[Renderer]` 渲染单条审阅裁决卡片（支持语义配色、无正文紧凑态、撤销说明、可展开行级批注与 `⋯` 菜单）。
 */
export const SduiThreadReviewCard: React.FC<SduiThreadReviewCardProps> = React.memo(
  function SduiThreadReviewCard({
    entry,
    highlighted,
    avatarResolveDataKey,
    inlineAvatarMap,
    canJumpToDiff,
    onJumpToDiffFile,
    onQuote,
    forceExpandInline = false,
    forceExpandSeq = 0,
    highlightedInlineAnchorId = null,
    canEdit = false,
    isEditing = false,
    editDraft = '',
    savingEdit = false,
    onStartEdit,
    onEditDraftChange,
    onCancelEdit,
    onSaveEdit,
  }) {
    const { t, i18n } = useAppTranslation('rightSide');
    const activeLocale = i18n.language;
    const [inlineExpanded, setInlineExpanded] = React.useState(
      forceExpandInline || forceExpandSeq > 0,
    );

    React.useEffect(() => {
      if (forceExpandInline || forceExpandSeq > 0) {
        setInlineExpanded(true);
      }
    }, [forceExpandInline, forceExpandSeq]);

    const hasBody = Boolean(entry.body && entry.body.trim());
    const inlineComments = entry.inlineComments ?? [];
    const hasDismissalInfo =
      entry.state === 'dismissed' && Boolean(entry.dismissedBy || entry.dismissalMessage);
    const isCompact = !hasBody && !isEditing && inlineComments.length === 0 && !hasDismissalInfo;

    const roleKey = resolveThreadRoleLabelKey(entry.role);
    const roleText = roleKey ? t(roleKey) : '';

    const defaultActionText =
      entry.state === 'approved'
        ? t('sdui.thread.reviewApprovedAction')
        : entry.state === 'changes_requested'
          ? t('sdui.thread.reviewChangesRequestedAction')
          : entry.state === 'dismissed'
            ? t('sdui.thread.reviewDismissedAction')
            : t('sdui.thread.reviewCommentedAction');
    const actionText = entry.stateLabel || defaultActionText;

    const cardBorderStyle: React.CSSProperties | undefined =
      entry.state === 'approved'
        ? { borderColor: 'color-mix(in srgb, var(--verdor-done) 35%, transparent)' }
        : entry.state === 'changes_requested'
          ? { borderColor: 'color-mix(in srgb, var(--destructive) 35%, transparent)' }
          : undefined;

    const headerBgStyle: React.CSSProperties | undefined =
      entry.state === 'approved'
        ? { backgroundColor: 'color-mix(in srgb, var(--verdor-done) 10%, transparent)' }
        : entry.state === 'changes_requested'
          ? { backgroundColor: 'color-mix(in srgb, var(--destructive) 10%, transparent)' }
          : undefined;

    const badgeStyle: React.CSSProperties | undefined =
      entry.state === 'approved'
        ? {
            backgroundColor: 'color-mix(in srgb, var(--verdor-done) 18%, transparent)',
            color: 'var(--verdor-done)',
          }
        : entry.state === 'changes_requested'
          ? {
              backgroundColor: 'color-mix(in srgb, var(--destructive) 18%, transparent)',
              color: 'var(--destructive)',
            }
          : undefined;

    const badgeIcon =
      entry.state === 'approved' ? (
        <Check className="size-3" strokeWidth={2.25} />
      ) : entry.state === 'changes_requested' ? (
        <FileWarning className="size-3" strokeWidth={2} />
      ) : entry.state === 'dismissed' ? (
        <Ban className="size-3" strokeWidth={1.9} />
      ) : (
        <MessageSquare className="size-3" strokeWidth={1.85} />
      );

    return (
      <article
        data-slot="sdui-thread-review-card"
        data-sdui-thread-review={entry.id}
        data-sdui-thread-anchor={entry.id}
        data-review-state={entry.state}
        data-review-compact={isCompact ? 'true' : undefined}
        style={cardBorderStyle}
        className={cn(
          'overflow-hidden rounded-lg border border-border/70 bg-card/45 transition-[border-color,box-shadow] duration-200',
          highlighted && 'border-ring/70 ring-2 ring-ring/20',
        )}
      >
        <div
          style={headerBgStyle}
          className={cn(
            'flex min-h-9 flex-wrap items-center justify-between gap-2 px-3.5 py-1.5 text-[12px] select-none',
            !isCompact && 'border-b border-border/50',
            entry.state === 'commented' && 'bg-muted/30',
            entry.state === 'dismissed' && 'bg-muted/25',
          )}
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span
              aria-hidden="true"
              style={badgeStyle}
              className={cn(
                'inline-flex size-5 shrink-0 items-center justify-center rounded-full',
                (entry.state === 'commented' || entry.state === 'dismissed') &&
                  'bg-muted text-muted-foreground',
              )}
            >
              {badgeIcon}
            </span>
            <SduiUserAvatar
              name={entry.author}
              avatarUrl={entry.authorAvatar}
              resolveDataKey={avatarResolveDataKey}
              inlineAvatarMap={inlineAvatarMap}
              size="sm"
            />
            <span className="truncate font-medium text-foreground">{entry.author}</span>
            <span
              className={cn(
                'text-[11.5px] font-medium',
                entry.state === 'approved' && 'text-[var(--verdor-done)]',
                entry.state === 'changes_requested' && 'text-destructive',
                entry.state === 'commented' && 'text-muted-foreground',
                entry.state === 'dismissed' && 'text-muted-foreground line-through',
              )}
            >
              {actionText}
            </span>
            {entry.commitShortSha ? (
              <span className="rounded bg-muted/65 px-1.5 py-px font-mono text-[10.5px] text-muted-foreground tabular-nums">
                {t('sdui.thread.reviewOnCommit', { sha: entry.commitShortSha })}
              </span>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {roleText ? (
              <span className="rounded-full border border-border/75 bg-background/60 px-2 py-px text-[10px] text-muted-foreground">
                {roleText}
              </span>
            ) : null}
            {entry.createdAt ? (
              <span
                title={formatLocalizedDateTimeTooltip(entry.createdAt, activeLocale)}
                className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums"
              >
                {formatLocalizedDateTimeString(entry.createdAt, activeLocale)}
              </span>
            ) : null}
            <SduiThreadPostActionsMenu
              anchorId={entry.id}
              url={entry.url}
              canQuote={Boolean(hasBody && onQuote)}
              onQuote={hasBody && onQuote ? () => onQuote(entry.body!) : undefined}
              canEdit={Boolean(canEdit && hasBody && !isEditing && onStartEdit)}
              onEdit={onStartEdit}
            />
          </div>
        </div>

        {hasDismissalInfo ? (
          <div
            data-slot="sdui-thread-review-dismissal"
            className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 border-b border-border/40 bg-muted/20 px-4 py-2 text-[11.5px] text-muted-foreground select-none"
          >
            <span className="font-medium">
              {entry.dismissedBy
                ? t('sdui.thread.reviewDismissedBy', { actor: entry.dismissedBy })
                : t('sdui.thread.reviewDismissedGeneric')}
            </span>
            {entry.dismissalMessage ? (
              <span className="text-foreground/80 select-text">{entry.dismissalMessage}</span>
            ) : null}
          </div>
        ) : null}

        {isEditing ? (
          <div data-slot="sdui-review-inline-editor" className="space-y-2 px-5 py-3.5">
            <textarea
              rows={4}
              data-sdui-edit-review-input={entry.id}
              value={editDraft}
              onChange={(e) => onEditDraftChange?.(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void onSaveEdit?.();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  onCancelEdit?.();
                }
              }}
              placeholder={t('sdui.thread.editCommentPlaceholder')}
              className="w-full resize-none rounded-md border border-border bg-background p-2.5 font-mono text-[12.5px] leading-relaxed text-foreground placeholder:text-muted-foreground/75 outline-none select-text focus:border-ring"
            />
            <div className="flex items-center justify-end gap-2 select-none">
              <button
                type="button"
                disabled={savingEdit}
                onClick={onCancelEdit}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-border/70 px-2.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:opacity-45"
              >
                <X className="size-3" />
                <span>{t('sdui.review.cancel')}</span>
              </button>
              <button
                type="button"
                data-sdui-edit-review-save-btn={entry.id}
                disabled={!editDraft.trim() || savingEdit}
                onClick={() => void onSaveEdit?.()}
                className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-3 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {savingEdit ? (
                  <Loader2 className="size-3 animate-spin" />
                ) : (
                  <Check className="size-3" strokeWidth={2.2} />
                )}
                <span>{t('sdui.thread.editContentSave')}</span>
              </button>
            </div>
          </div>
        ) : hasBody ? (
          <div className="px-5 py-3.5 text-[13px] leading-relaxed text-foreground select-text">
            <VerdorMarkdown profile="plugin-sdui" content={entry.body!} />
          </div>
        ) : null}

        {inlineComments.length > 0 ? (
          <div
            data-slot="sdui-thread-review-inline-section"
            className={cn(hasBody && 'border-t border-border/45', 'bg-muted/15 select-none')}
          >
            <button
              type="button"
              aria-expanded={inlineExpanded}
              data-sdui-review-inline-toggle={entry.id}
              onClick={() => setInlineExpanded((v) => !v)}
              className="flex w-full items-center gap-1.5 px-4 py-2 text-left text-[11.5px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent/40 hover:text-foreground"
            >
              {inlineExpanded ? (
                <ChevronDown className="size-3.5 shrink-0" strokeWidth={1.85} />
              ) : (
                <ChevronRight className="size-3.5 shrink-0" strokeWidth={1.85} />
              )}
              <span>{t('sdui.thread.reviewInlineCount', { count: inlineComments.length })}</span>
            </button>
            {inlineExpanded ? (
              <div className="divide-y divide-border/40 border-t border-border/40">
                {inlineComments.map((ic) => {
                  const lineBadge =
                    ic.startLine && ic.startLine !== ic.line
                      ? `L${ic.startLine}-L${ic.line}`
                      : ic.line > 0
                        ? `L${ic.line}`
                        : '';
                  const pathLabel = lineBadge ? `${ic.path}:${lineBadge}` : ic.path;
                  const inlineAnchorId = `inline-comment-${ic.id}`;
                  const isInlineHighlighted = highlightedInlineAnchorId === inlineAnchorId;
                  return (
                    <div
                      key={ic.id}
                      data-slot="sdui-thread-review-inline-item"
                      data-sdui-thread-anchor={inlineAnchorId}
                      data-sdui-inline-highlighted={isInlineHighlighted ? 'true' : undefined}
                      className={cn(
                        'space-y-1.5 px-4 py-2.5 transition-[background-color,box-shadow] duration-200',
                        isInlineHighlighted && 'bg-accent/55 ring-1 ring-inset ring-ring/50',
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          {canJumpToDiff ? (
                            <button
                              type="button"
                              data-sdui-review-inline-jump={ic.path}
                              onClick={() => onJumpToDiffFile(ic.path)}
                              className="truncate font-mono text-[11px] font-medium text-emphasis underline-offset-2 tx-fast cursor-pointer hover:underline"
                            >
                              {pathLabel}
                            </button>
                          ) : (
                            <span className="truncate font-mono text-[11px] font-medium text-foreground/85 select-text">
                              {pathLabel}
                            </span>
                          )}
                          {ic.resolved ? (
                            <span className="rounded-full border border-[var(--verdor-done)]/35 bg-[var(--verdor-done)]/12 px-1.5 py-px text-[10px] font-medium text-[var(--verdor-done)]">
                              {t('sdui.thread.reviewInlineResolved')}
                            </span>
                          ) : null}
                          {ic.outdated ? (
                            <span className="rounded-full border border-border bg-muted/65 px-1.5 py-px text-[10px] text-muted-foreground">
                              {t('sdui.thread.reviewInlineOutdated')}
                            </span>
                          ) : null}
                        </div>
                        {canJumpToDiff ? (
                          <button
                            type="button"
                            data-sdui-review-inline-view-changes={ic.path}
                            onClick={() => onJumpToDiffFile(ic.path)}
                            className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                          >
                            <FileDiff className="size-3" strokeWidth={1.8} />
                            <span>{t('sdui.thread.reviewInlineViewInChanges')}</span>
                          </button>
                        ) : null}
                      </div>
                      <div className="text-[12.5px] leading-relaxed text-foreground/95 select-text">
                        <VerdorMarkdown profile="plugin-sdui" content={ic.body} />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : null}
      </article>
    );
  },
);

/** {@link SduiThreadCommitGroup} 输入属性。 */
export interface SduiThreadCommitGroupProps {
  /** 归一化后的连续提交组条目。 */
  readonly entry: NormalizedCommitGroupTimelineEntry;
  /** 是否处于高亮定位态。 */
  readonly highlighted: boolean;
  /** 是否向上衔接时间线竖轨（从行顶连通至图标圆环上沿）。 */
  readonly showTopRail?: boolean;
  /** 是否向下衔接时间线竖轨（从图标圆环下沿贯穿整行至行底）。 */
  readonly showBottomRail?: boolean;
  /** 可选头像批量解析切片键。 */
  readonly avatarResolveDataKey?: string;
  /** 可选切片内联去重 `avatarMap`。 */
  readonly inlineAvatarMap?: Readonly<Record<string, string>>;
  /** 是否支持点击提交短哈希下钻差异。 */
  readonly canDrillCommit: boolean;
  /** 点击某条提交短哈希时触发。 */
  readonly onDrillCommit: (target: TimelineCommitDrillTarget) => void;
}

/**
 * `[Renderer]` 渲染无重框紧凑连续提交块（超 5 条本地 0ms 折叠展开，支持点击短 SHA 下钻）。
 */
export const SduiThreadCommitGroup: React.FC<SduiThreadCommitGroupProps> = React.memo(
  function SduiThreadCommitGroup({
    entry,
    highlighted,
    showTopRail = false,
    showBottomRail = false,
    avatarResolveDataKey,
    inlineAvatarMap,
    canDrillCommit,
    onDrillCommit,
  }) {
    const { t, i18n } = useAppTranslation('rightSide');
    const activeLocale = i18n.language;
    const [expanded, setExpanded] = React.useState(false);

    const shouldFold = entry.commits.length > COMMIT_COLLAPSE_THRESHOLD;
    const headCommits = shouldFold && !expanded ? entry.commits.slice(0, 2) : entry.commits;
    const tailCommits = shouldFold && !expanded ? entry.commits.slice(-2) : [];
    const hiddenCount = shouldFold ? entry.commits.length - 4 : 0;

    const renderCommitRow = (commit: NormalizedTimelineCommitRef) => {
      const clickable = canDrillCommit || isSafeTimelineHttpUrl(commit.url);
      const displayMessage = commit.message || t('sdui.thread.commitEmptyMessage');
      return (
        <div
          key={commit.sha}
          data-slot="sdui-thread-commit-row"
          className="flex min-h-6 items-center gap-2 text-[12px]"
        >
          <SduiUserAvatar
            name={commit.author || entry.actor}
            avatarUrl={commit.authorAvatar || entry.actorAvatar}
            resolveDataKey={avatarResolveDataKey}
            inlineAvatarMap={inlineAvatarMap}
            size="xs"
          />
          {clickable ? (
            <button
              type="button"
              data-sdui-commit-sha={commit.shortSha}
              title={t('sdui.thread.commitOpenDiffTitle', { sha: commit.shortSha })}
              onClick={() =>
                onDrillCommit({
                  sha: commit.sha,
                  shortSha: commit.shortSha,
                  message: commit.message,
                  author: commit.author || entry.actor,
                  url: commit.url,
                })
              }
              className="shrink-0 rounded border border-border/75 bg-muted/55 px-1.5 py-px font-mono text-[10.5px] text-foreground/90 tabular-nums tx-fast cursor-pointer hover:border-emphasis/45 hover:bg-accent hover:text-emphasis"
            >
              {commit.shortSha}
            </button>
          ) : (
            <span className="shrink-0 rounded border border-border/70 bg-muted/45 px-1.5 py-px font-mono text-[10.5px] text-muted-foreground tabular-nums">
              {commit.shortSha}
            </span>
          )}
          <span className="min-w-0 flex-1 truncate text-foreground/90 select-text">
            {displayMessage}
          </span>
          {commit.statusTone ? (
            <span
              aria-hidden="true"
              data-commit-status-tone={commit.statusTone}
              className={cn(
                'size-2 shrink-0 rounded-full',
                resolveCommitStatusDotClass(commit.statusTone),
              )}
            />
          ) : null}
        </div>
      );
    };

    return (
      <div
        data-slot="sdui-thread-commit-group"
        data-sdui-thread-anchor={entry.id}
        className={cn(
          'relative flex items-start gap-2.5 py-1.5 pl-[15px] select-none rounded-md transition-[background-color,box-shadow] duration-200',
          highlighted && 'bg-accent/55 ring-2 ring-ring/20',
        )}
      >
        {showTopRail ? (
          <span
            aria-hidden="true"
            data-slot="sdui-thread-rail-top"
            className="pointer-events-none absolute top-0 left-6 h-1.5 w-0.5 bg-border/70"
          />
        ) : null}
        {showBottomRail ? (
          <span
            aria-hidden="true"
            data-slot="sdui-thread-rail-bottom"
            className="pointer-events-none absolute top-[26px] bottom-0 left-6 w-0.5 bg-border/70"
          />
        ) : null}
        <span
          aria-hidden="true"
          className="relative z-[1] inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-border/80 bg-muted/75 text-muted-foreground"
        >
          <GitCommitHorizontal className="size-3" strokeWidth={1.9} />
        </span>
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex min-h-5 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] leading-5 text-muted-foreground">
            <span className="font-medium text-foreground">{entry.actor}</span>
            <span>{t('sdui.thread.commitGroupSummary', { count: entry.commits.length })}</span>
            {entry.createdAt ? (
              <span
                title={formatLocalizedDateTimeTooltip(entry.createdAt, activeLocale)}
                className="font-mono text-[10.5px] leading-5 text-muted-foreground/80 tabular-nums"
              >
                {formatLocalizedDateTimeString(entry.createdAt, activeLocale)}
              </span>
            ) : null}
          </div>
          <div className="space-y-1">
            {headCommits.map(renderCommitRow)}
            {shouldFold && !expanded ? (
              <button
                type="button"
                data-sdui-commit-group-toggle={entry.id}
                onClick={() => setExpanded(true)}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent/60 hover:text-foreground"
              >
                <ChevronRight className="size-3" strokeWidth={1.85} />
                <span>{t('sdui.thread.commitGroupExpand', { count: hiddenCount })}</span>
              </button>
            ) : null}
            {tailCommits.map(renderCommitRow)}
            {shouldFold && expanded ? (
              <button
                type="button"
                data-sdui-commit-group-toggle={entry.id}
                onClick={() => setExpanded(false)}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent/60 hover:text-foreground"
              >
                <ChevronDown className="size-3" strokeWidth={1.85} />
                <span>{t('sdui.thread.commitGroupCollapse')}</span>
              </button>
            ) : null}
          </div>
        </div>
      </div>
    );
  },
);

/** {@link SduiThreadStatusEventRow} 输入属性。 */
export interface SduiThreadStatusEventRowProps {
  /** 归一化后的状态流事件条目。 */
  readonly entry: NormalizedStatusEventTimelineEntry;
  /** 是否处于高亮定位态。 */
  readonly highlighted: boolean;
  /** 是否向上衔接时间线竖轨（从行顶连通至图标圆环上沿）。 */
  readonly showTopRail?: boolean;
  /** 是否向下衔接时间线竖轨（从图标圆环下沿贯穿整行至行底）。 */
  readonly showBottomRail?: boolean;
  /** 可选头像批量解析切片键。 */
  readonly avatarResolveDataKey?: string;
  /** 可选切片内联去重 `avatarMap`。 */
  readonly inlineAvatarMap?: Readonly<Record<string, string>>;
  /** 点击事件附带的提交短哈希时触发。 */
  readonly onDrillCommit: (target: TimelineCommitDrillTarget) => void;
  /** 点击跨引用实体链接时触发。 */
  readonly onOpenReference: (source: NormalizedEventSource) => void;
}

/**
 * `[Renderer]` 渲染无重框紧凑单行状态流事件（覆盖全部 26 项 `eventType`，严守零 `dangerouslySetInnerHTML`）。
 */
export const SduiThreadStatusEventRow: React.FC<SduiThreadStatusEventRowProps> = React.memo(
  function SduiThreadStatusEventRow({
    entry,
    highlighted,
    showTopRail = false,
    showBottomRail = false,
    avatarResolveDataKey,
    inlineAvatarMap,
    onDrillCommit,
    onOpenReference,
  }) {
    const { t, i18n } = useAppTranslation('rightSide');
    const activeLocale = i18n.language;
    const detail = entry.detail;
    const badgeSpec = resolveEventBadgeSpec(entry.eventType, detail?.stateReason);

    const renderCommitPill = () => {
      const sha = detail?.commitSha || detail?.commitShortSha;
      const shortSha = detail?.commitShortSha || (sha ? sha.slice(0, 7) : '');
      if (!shortSha) return null;
      const drillable = Boolean(
        detail?.commitOpenViewId || sha || isSafeTimelineHttpUrl(detail?.commitUrl),
      );
      if (!drillable) {
        return (
          <span className="rounded border border-border/70 bg-muted/50 px-1.5 py-px font-mono text-[10.5px] text-foreground/85 tabular-nums">
            {shortSha}
          </span>
        );
      }
      return (
        <button
          type="button"
          data-sdui-event-commit={shortSha}
          onClick={() =>
            onDrillCommit({
              sha: sha || shortSha,
              shortSha,
              openViewId: detail?.commitOpenViewId,
              url: detail?.commitUrl,
            })
          }
          className="rounded border border-border/75 bg-muted/55 px-1.5 py-px font-mono text-[10.5px] text-foreground/90 tabular-nums tx-fast cursor-pointer hover:border-emphasis/45 hover:bg-accent hover:text-emphasis"
        >
          {shortSha}
        </button>
      );
    };

    const renderSourceReference = (source: NormalizedEventSource | undefined) => {
      if (!source) return null;
      const refNum = source.number ? `#${source.number}` : '';
      const labelText = [source.repo, refNum].filter(Boolean).join(' ') || source.title || '';
      const canNavigate = Boolean(
        source.openViewId || source.number || isSafeTimelineHttpUrl(source.url),
      );
      const stateLabelKey =
        source.state === 'merged'
          ? 'sdui.entityState.merged'
          : source.state === 'closed'
            ? 'sdui.entityState.closed'
            : source.state === 'draft'
              ? 'sdui.entityState.draft'
              : source.state === 'open'
                ? 'sdui.entityState.open'
                : null;

      const content = (
        <div className="flex min-w-0 flex-col gap-0.5">
          {source.title ? (
            <span className="text-[12px] font-medium leading-snug text-foreground select-text">
              {source.title}
            </span>
          ) : null}
          {labelText || stateLabelKey ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {labelText && labelText !== source.title ? (
                <span className="font-mono text-[11px] leading-4 text-muted-foreground tabular-nums">
                  {labelText}
                </span>
              ) : null}
              {stateLabelKey ? (
                <span
                  className={cn(
                    'inline-flex items-center rounded-full border px-1.5 py-px text-[10px] font-medium leading-3.5',
                    resolveSourceStateClass(source.state),
                  )}
                >
                  {t(stateLabelKey)}
                </span>
              ) : null}
              {canNavigate && !source.openViewId && isSafeTimelineHttpUrl(source.url) ? (
                <ExternalLink className="size-3 shrink-0 opacity-70" strokeWidth={1.75} />
              ) : null}
            </div>
          ) : null}
        </div>
      );

      if (!canNavigate) {
        return <div className="pt-0.5">{content}</div>;
      }

      return (
        <button
          type="button"
          data-sdui-event-reference={source.openViewId || source.url || refNum}
          onClick={() => onOpenReference(source)}
          className="-mx-1.5 mt-0.5 flex max-w-full rounded-md px-1.5 py-1 text-left tx-fast cursor-pointer hover:bg-accent/65"
        >
          {content}
        </button>
      );
    };

    const renderEventBody = (): React.ReactNode => {
      switch (entry.eventType) {
        case 'renamed':
          if (detail?.from && detail?.to) {
            return (
              <>
                <span>{t('sdui.thread.eventRenamedFrom')}</span>
                <del className="text-muted-foreground/85 line-through select-text">
                  {detail.from}
                </del>
                <span aria-hidden="true" className="text-muted-foreground/70">
                  →
                </span>
                <span className="font-medium text-foreground select-text">{detail.to}</span>
              </>
            );
          }
          return <span>{entry.summary || t('sdui.thread.eventRenamedGeneric')}</span>;

        case 'labeled':
        case 'unlabeled': {
          const verb =
            entry.eventType === 'labeled'
              ? t('sdui.thread.eventLabeled')
              : t('sdui.thread.eventUnlabeled');
          return (
            <>
              <span>{verb}</span>
              {(detail?.labels ?? []).map((lb) => {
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
                    data-slot="sdui-thread-event-label"
                    style={dynamicStyle}
                    className={cn(
                      'inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-px text-[11px] font-medium text-foreground/95',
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
            </>
          );
        }

        case 'assigned':
        case 'unassigned':
        case 'review_requested':
        case 'review_request_removed': {
          const verb =
            entry.eventType === 'assigned'
              ? t('sdui.thread.eventAssigned')
              : entry.eventType === 'unassigned'
                ? t('sdui.thread.eventUnassigned')
                : entry.eventType === 'review_requested'
                  ? t('sdui.thread.eventReviewRequested')
                  : t('sdui.thread.eventReviewRequestRemoved');
          return (
            <>
              <span>{verb}</span>
              {(detail?.targets ?? []).map((tg) => (
                <span
                  key={tg.login}
                  className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-muted/40 py-px pr-2 pl-1 text-[11px] font-medium text-foreground"
                >
                  {tg.isTeam ? (
                    <Users className="ml-0.5 size-3 text-muted-foreground" strokeWidth={1.8} />
                  ) : (
                    <SduiUserAvatar
                      name={tg.login}
                      avatarUrl={tg.avatarUrl}
                      resolveDataKey={avatarResolveDataKey}
                      inlineAvatarMap={inlineAvatarMap}
                      size="xs"
                    />
                  )}
                  <span>{tg.isTeam ? tg.login : `@${tg.login}`}</span>
                </span>
              ))}
            </>
          );
        }

        case 'merged':
          return (
            <>
              <span>
                {detail?.refName
                  ? t('sdui.thread.eventMergedInto', { ref: detail.refName })
                  : t('sdui.thread.eventMerged')}
              </span>
              {renderCommitPill()}
            </>
          );

        case 'closed':
          if (detail?.commitShortSha) {
            return (
              <>
                <span>
                  {t('sdui.thread.eventClosedWithCommit', { sha: detail.commitShortSha })}
                </span>
                {renderCommitPill()}
              </>
            );
          }
          if (detail?.stateReason === 'completed') {
            return <span>{t('sdui.thread.eventClosedCompleted')}</span>;
          }
          if (detail?.stateReason === 'not_planned') {
            return <span>{t('sdui.thread.eventClosedNotPlanned')}</span>;
          }
          return <span>{t('sdui.thread.eventClosed')}</span>;

        case 'reopened':
          return <span>{t('sdui.thread.eventReopened')}</span>;

        case 'draft':
          return <span>{t('sdui.thread.eventDraft')}</span>;

        case 'ready_for_review':
          return <span>{t('sdui.thread.eventReadyForReview')}</span>;

        case 'review_dismissed':
          return (
            <>
              <span>
                {detail?.reviewAuthor
                  ? t('sdui.thread.eventReviewDismissedWithAuthor', {
                      author: detail.reviewAuthor,
                    })
                  : t('sdui.thread.eventReviewDismissedGeneric')}
              </span>
              {detail?.dismissalMessage ? (
                <span className="text-foreground/80 select-text">{detail.dismissalMessage}</span>
              ) : null}
            </>
          );

        case 'milestoned': {
          const title = detail?.to || detail?.refName;
          return (
            <span>
              {title
                ? t('sdui.thread.eventMilestoned', { title })
                : t('sdui.thread.eventMilestonedGeneric')}
            </span>
          );
        }

        case 'demilestoned': {
          const title = detail?.from || detail?.to || detail?.refName;
          return (
            <span>
              {title
                ? t('sdui.thread.eventDemilestoned', { title })
                : t('sdui.thread.eventDemilestonedGeneric')}
            </span>
          );
        }

        case 'base_ref_changed':
          return (
            <span>
              {detail?.from && detail?.to
                ? t('sdui.thread.eventBaseRefChangedRange', { from: detail.from, to: detail.to })
                : t('sdui.thread.eventBaseRefChangedGeneric')}
            </span>
          );

        case 'force_pushed':
          return (
            <span className="tabular-nums">
              {detail?.from && detail?.to
                ? t('sdui.thread.eventForcePushedRange', { from: detail.from, to: detail.to })
                : detail?.to
                  ? t('sdui.thread.eventForcePushedTo', { to: detail.to })
                  : t('sdui.thread.eventForcePushedGeneric')}
            </span>
          );

        case 'branch_deleted':
          return (
            <span>
              {detail?.refName
                ? t('sdui.thread.eventBranchDeleted', { ref: detail.refName })
                : t('sdui.thread.eventBranchDeletedGeneric')}
            </span>
          );

        case 'branch_restored':
          return (
            <span>
              {detail?.refName
                ? t('sdui.thread.eventBranchRestored', { ref: detail.refName })
                : t('sdui.thread.eventBranchRestoredGeneric')}
            </span>
          );

        case 'referenced':
          return (
            <>
              <span>{t('sdui.thread.eventReferenced')}</span>
              {renderCommitPill()}
            </>
          );

        case 'cross_referenced':
          return <span>{t('sdui.thread.eventCrossReferenced')}</span>;

        case 'locked':
          return (
            <span>
              {detail?.lockReason
                ? t('sdui.thread.eventLockedWithReason', { reason: detail.lockReason })
                : t('sdui.thread.eventLocked')}
            </span>
          );

        case 'unlocked':
          return <span>{t('sdui.thread.eventUnlocked')}</span>;

        case 'pinned':
          return <span>{t('sdui.thread.eventPinned')}</span>;

        case 'unpinned':
          return <span>{t('sdui.thread.eventUnpinned')}</span>;

        case 'generic':
        default:
          return <span>{entry.summary || t('sdui.thread.eventGeneric')}</span>;
      }
    };

    const hasSourceBlock =
      (entry.eventType === 'referenced' || entry.eventType === 'cross_referenced') &&
      Boolean(detail?.source);

    return (
      <div
        data-slot="sdui-thread-event-row"
        data-sdui-thread-event-type={entry.eventType}
        data-sdui-thread-anchor={entry.id}
        className={cn(
          'relative flex items-start gap-2.5 py-1.5 pl-[15px] select-none rounded-md transition-[background-color,box-shadow] duration-200',
          highlighted && 'bg-accent/55 ring-2 ring-ring/20',
        )}
      >
        {showTopRail ? (
          <span
            aria-hidden="true"
            data-slot="sdui-thread-rail-top"
            className="pointer-events-none absolute top-0 left-6 h-1.5 w-0.5 bg-border/70"
          />
        ) : null}
        {showBottomRail ? (
          <span
            aria-hidden="true"
            data-slot="sdui-thread-rail-bottom"
            className="pointer-events-none absolute top-[26px] bottom-0 left-6 w-0.5 bg-border/70"
          />
        ) : null}
        <span
          aria-hidden="true"
          style={badgeSpec.style}
          className={cn(
            'relative z-[1] inline-flex size-5 shrink-0 items-center justify-center rounded-full border',
            badgeSpec.className,
          )}
        >
          {badgeSpec.icon}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-h-5 flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] leading-5 text-muted-foreground">
            <SduiUserAvatar
              name={entry.actor}
              avatarUrl={entry.actorAvatar}
              resolveDataKey={avatarResolveDataKey}
              inlineAvatarMap={inlineAvatarMap}
              size="xs"
            />
            <span className="font-medium text-foreground">{entry.actor}</span>
            {renderEventBody()}
            {entry.createdAt ? (
              <span
                title={formatLocalizedDateTimeTooltip(entry.createdAt, activeLocale)}
                className="font-mono text-[10.5px] leading-5 text-muted-foreground/75 tabular-nums"
              >
                {formatLocalizedDateTimeString(entry.createdAt, activeLocale)}
              </span>
            ) : null}
          </div>
          {hasSourceBlock ? renderSourceReference(detail?.source) : null}
        </div>
      </div>
    );
  },
);
