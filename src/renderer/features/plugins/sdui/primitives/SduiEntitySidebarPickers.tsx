/**
 * `[Renderer]` 实体侧栏元数据齿轮选择器、CODEOWNERS 徽标、成员忙碌月亮标与 PR 生命周期控制组件。
 *
 * @remarks
 * 承接 `design/0078` 与 `spec/0005` / `spec/0007` / `spec/0008` / `spec/0011`：
 * - 零业务插件硬编码，全部读写通过声明式 `dataKey`（按需懒加载候选集）与 `actionId` 完成；
 * - 使用宿主统一 `@/components/ui/popover`（`@base-ui/react`），严守零 `@radix-ui/*`、零硬编码 Hex 与零 `transition-all`；
 * - 为审阅者、负责人、标签、里程碑、关联议题提供可搜索增删浮层，并补齐合并变更、草稿转换、同步分支与开关闭环。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleCheck,
  CircleDot,
  CircleSlash,
  FileWarning,
  GitBranch,
  GitMerge,
  GitPullRequestDraft,
  Loader2,
  MessageSquare,
  Moon,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useSduiDataSlice, type SduiActionHandler } from './context';
import type { NormalizedReviewerStatus } from './SduiThreadTimelineParts';
import { extractInlineAvatarMap, SduiUserAvatar } from './SduiUserAvatar';

// ==============================
// 导出元数据归一化数据结构契约
// ==============================

/** 成员忙碌/受限可用状态（月亮标数据源）。 */
export interface NormalizedUserStatus {
  readonly indicatesLimitedAvailability: boolean;
  readonly emoji?: string;
  readonly message?: string;
}

/** 带可选忙碌状态的实体用户引用。 */
export interface NormalizedEntityUser {
  readonly login: string;
  readonly name?: string;
  readonly avatarUrl?: string;
  readonly statusBusy?: boolean;
  readonly statusEmoji?: string;
  readonly statusMessage?: string;
}

/** 仓库团队候选项。 */
export interface NormalizedEntityTeam {
  readonly slug: string;
  readonly combinedSlug: string;
  readonly name: string;
}

/** 标签候选项。 */
export interface NormalizedEntityLabel {
  readonly name: string;
  readonly color?: string;
  readonly description?: string;
}

/** 里程碑条目。 */
export interface NormalizedEntityMilestone {
  readonly number?: number;
  readonly title: string;
  readonly openIssues: number;
  readonly closedIssues: number;
}

/** CODEOWNERS 命中归属项。 */
export interface NormalizedCodeOwnerEntry {
  readonly login: string;
  readonly isTeam?: boolean;
  readonly paths?: readonly string[];
}

/** 项目看板（Projects v2）关联条目。 */
export interface NormalizedProjectItem {
  readonly id?: string;
  readonly projectTitle: string;
  readonly projectUrl?: string;
  readonly status?: string;
}

/** Development 关联议题条目。 */
export interface NormalizedLinkedIssue {
  readonly repo: string;
  readonly number: number;
  readonly title: string;
  readonly state: 'open' | 'closed';
  readonly url?: string;
  readonly openViewId?: string;
}

/** 环境部署记录条目。 */
export interface NormalizedDeploymentItem {
  readonly environment: string;
  readonly state: string;
  readonly description?: string;
  readonly updatedAt?: string;
  readonly targetUrl?: string;
  readonly creator?: string;
}

/** PR 生命周期与可合并状态元信息。 */
export interface NormalizedLifecycleInfo {
  readonly nodeId?: string;
  readonly isDraft: boolean;
  readonly isCrossRepository?: boolean;
  readonly headRepo?: string;
  readonly mergeable?: string;
  readonly mergeStateStatus?: string;
  readonly viewerCanUpdateBranch?: boolean;
  readonly autoMergeMethod?: string;
  readonly headRef?: string;
  readonly baseRef?: string;
}

const HEX_COLOR_RE = /^[0-9a-fA-F]{6}$/;
const SAFE_HTTP_URL_RE = /^https?:\/\//i;

function safeHttpUrl(raw: unknown): string | undefined {
  const s = String(raw ?? '').trim();
  return SAFE_HTTP_URL_RE.test(s) ? s : undefined;
}

/** 归一化成员忙碌状态对象。 */
export function normalizeUserStatus(raw: unknown): NormalizedUserStatus | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const busy = Boolean(rec.indicatesLimitedAvailability ?? rec.statusBusy);
  const emoji = String(rec.emoji ?? rec.statusEmoji ?? '').trim() || undefined;
  const message = String(rec.message ?? rec.statusMessage ?? '').trim() || undefined;
  if (!busy && !emoji && !message) return null;
  return {
    indicatesLimitedAvailability: busy,
    ...(emoji ? { emoji } : {}),
    ...(message ? { message } : {}),
  };
}

/** 归一化用户数组（保留忙碌月亮标元数据）。 */
export function normalizeEntityUsers(raw: unknown): NormalizedEntityUser[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedEntityUser[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const login = String(rec.login ?? rec.name ?? '').trim();
    if (!login) continue;
    const name = String(rec.name ?? '').trim() || undefined;
    const avatarUrl = String(rec.avatarUrl ?? '').trim() || undefined;
    const statusBusy = rec.statusBusy === true;
    const statusEmoji = String(rec.statusEmoji ?? '').trim() || undefined;
    const statusMessage = String(rec.statusMessage ?? '').trim() || undefined;
    out.push({
      login,
      ...(name ? { name } : {}),
      ...(avatarUrl ? { avatarUrl } : {}),
      ...(statusBusy ? { statusBusy: true } : {}),
      ...(statusEmoji ? { statusEmoji } : {}),
      ...(statusMessage ? { statusMessage } : {}),
    });
  }
  return out;
}

/** 归一化 CODEOWNERS 命中列表。 */
export function normalizeCodeOwners(raw: unknown): NormalizedCodeOwnerEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedCodeOwnerEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const login = String(rec.login ?? '').trim();
    if (!login) continue;
    const paths = Array.isArray(rec.paths)
      ? rec.paths.map((p) => String(p ?? '').trim()).filter(Boolean)
      : undefined;
    out.push({
      login,
      ...(rec.isTeam === true ? { isTeam: true } : {}),
      ...(paths && paths.length > 0 ? { paths } : {}),
    });
  }
  return out;
}

/** 归一化项目看板列表。 */
export function normalizeProjects(raw: unknown): NormalizedProjectItem[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedProjectItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const projectTitle = String(rec.projectTitle ?? rec.title ?? '').trim();
    if (!projectTitle) continue;
    const id = String(rec.id ?? '').trim() || undefined;
    const projectUrl = safeHttpUrl(rec.projectUrl ?? rec.url);
    const status = String(rec.status ?? '').trim() || undefined;
    out.push({
      ...(id ? { id } : {}),
      projectTitle,
      ...(projectUrl ? { projectUrl } : {}),
      ...(status ? { status } : {}),
    });
  }
  return out;
}

/** 归一化 Development 关联议题列表。 */
export function normalizeLinkedIssues(raw: unknown): NormalizedLinkedIssue[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedLinkedIssue[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const num = Math.trunc(Number(rec.number ?? 0) || 0);
    if (num <= 0) continue;
    const repo = String(rec.repo ?? '').trim();
    const title = String(rec.title ?? '').trim() || `#${num}`;
    const rawState = String(rec.state ?? 'open').trim().toLowerCase();
    const state: 'open' | 'closed' = rawState === 'closed' ? 'closed' : 'open';
    const url = safeHttpUrl(rec.url);
    const openViewId = String(rec.openViewId ?? '').trim() || undefined;
    out.push({
      repo,
      number: num,
      title,
      state,
      ...(url ? { url } : {}),
      ...(openViewId ? { openViewId } : {}),
    });
  }
  return out;
}

/** 归一化环境部署列表。 */
export function normalizeDeployments(raw: unknown): NormalizedDeploymentItem[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedDeploymentItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const environment = String(rec.environment ?? '').trim();
    if (!environment) continue;
    const state = String(rec.state ?? '').trim().toLowerCase() || 'pending';
    const description = String(rec.description ?? '').trim() || undefined;
    const updatedAt = String(rec.updatedAt ?? '').trim() || undefined;
    const targetUrl = safeHttpUrl(rec.targetUrl);
    const creator = String(rec.creator ?? '').trim() || undefined;
    out.push({
      environment,
      state,
      ...(description ? { description } : {}),
      ...(updatedAt ? { updatedAt } : {}),
      ...(targetUrl ? { targetUrl } : {}),
      ...(creator ? { creator } : {}),
    });
  }
  return out;
}

/** 归一化 PR 生命周期与合并就绪状态。 */
export function normalizeLifecycleInfo(raw: unknown): NormalizedLifecycleInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const nodeId = String(rec.nodeId ?? '').trim() || undefined;
  const headRepo = String(rec.headRepo ?? '').trim() || undefined;
  const mergeable = String(rec.mergeable ?? '').trim().toUpperCase() || undefined;
  const mergeStateStatus = String(rec.mergeStateStatus ?? '').trim().toUpperCase() || undefined;
  const autoMergeMethod = String(rec.autoMergeMethod ?? '').trim().toLowerCase() || undefined;
  const headRef = String(rec.headRef ?? '').trim() || undefined;
  const baseRef = String(rec.baseRef ?? '').trim() || undefined;
  return {
    ...(nodeId ? { nodeId } : {}),
    isDraft: rec.isDraft === true,
    ...(rec.isCrossRepository === true ? { isCrossRepository: true } : {}),
    ...(headRepo ? { headRepo } : {}),
    ...(mergeable ? { mergeable } : {}),
    ...(mergeStateStatus ? { mergeStateStatus } : {}),
    ...(rec.viewerCanUpdateBranch === true ? { viewerCanUpdateBranch: true } : {}),
    ...(autoMergeMethod ? { autoMergeMethod } : {}),
    ...(headRef ? { headRef } : {}),
    ...(baseRef ? { baseRef } : {}),
  };
}

// ==============================
// 导出语义微徽标：忙碌月亮标与 CODEOWNERS 盾标
// ==============================

/**
 * `[Renderer]` 成员忙碌 / 受限可用月亮徽标（对应 GitHub `User.status.indicatesLimitedAvailability`）。
 */
export const SduiUserStatusMoonBadge: React.FC<{
  readonly busy?: boolean;
  readonly message?: string;
  readonly emoji?: string;
}> = React.memo(function SduiUserStatusMoonBadge({ busy, message, emoji }) {
  const { t } = useAppTranslation('rightSide');
  if (!busy) return null;
  const cleanMsg = message?.trim();
  const titleText = cleanMsg
    ? t('sdui.sidebar.userBusyWithMessage', { message: emoji ? `${emoji} ${cleanMsg}` : cleanMsg })
    : t('sdui.sidebar.userBusy');
  return (
    <span
      data-slot="sdui-user-busy-badge"
      title={titleText}
      aria-label={titleText}
      className="inline-flex shrink-0 items-center text-[var(--verdor-amber)]"
    >
      <Moon className="size-3 fill-current" strokeWidth={1.75} />
    </span>
  );
});

/**
 * `[Renderer]` CODEOWNERS 代码所有者盾标，悬停展示命中的变更文件路径清单。
 */
export const SduiCodeOwnerBadge: React.FC<{
  readonly isCodeOwner?: boolean;
  readonly paths?: readonly string[];
}> = React.memo(function SduiCodeOwnerBadge({ isCodeOwner, paths }) {
  const { t } = useAppTranslation('rightSide');
  if (!isCodeOwner) return null;
  const matched = paths ?? [];
  const titleText =
    matched.length > 0
      ? t('sdui.sidebar.codeOwnerPathsTitle', {
          count: matched.length,
          paths: matched.slice(0, 4).join(', ') + (matched.length > 4 ? '…' : ''),
        })
      : t('sdui.sidebar.codeOwnerBadge');
  return (
    <span
      data-slot="sdui-codeowner-badge"
      title={titleText}
      aria-label={titleText}
      className="inline-flex shrink-0 items-center text-primary"
    >
      <ShieldCheck className="size-3" strokeWidth={2} />
    </span>
  );
});

// ==============================
// 导出齿轮选择器浮层（Reviewers / Assignees / Labels / Milestone / Linked Issues）
// ==============================

/** 侧栏元数据齿轮选择器支持的 5 类模式。 */
export type SidebarPickerKind =
  | 'reviewers'
  | 'assignees'
  | 'labels'
  | 'milestone'
  | 'linked_issues';

export interface SduiSidebarPickerPopoverProps {
  readonly kind: SidebarPickerKind;
  readonly repo: string;
  readonly number: number;
  readonly actionId: string;
  readonly metadataOptionsDataKey?: string;
  readonly dataParams?: Record<string, unknown>;
  readonly avatarResolveDataKey?: string;
  readonly viewerLogin?: string;
  readonly selectedValues?: readonly string[];
  readonly selectedTeamValues?: readonly string[];
  readonly selectedMilestoneNumber?: number;
  readonly selectedMilestoneTitle?: string;
  readonly selectedIssueNumbers?: readonly number[];
  readonly excludeLogins?: readonly string[];
  readonly existingReviewers?: readonly NormalizedReviewerStatus[];
  readonly existingLinkedIssues?: readonly NormalizedLinkedIssue[];
  readonly codeOwners?: readonly NormalizedCodeOwnerEntry[];
  readonly onAction: SduiActionHandler;
}

// 稳定冻结空集合常量：杜绝每次渲染新建 [] 引用触发 useEffect/useMemo 死循环。
const EMPTY_STRINGS: readonly string[] = Object.freeze([]);
const EMPTY_NUMBERS: readonly number[] = Object.freeze([]);
const EMPTY_CODE_OWNERS: readonly NormalizedCodeOwnerEntry[] = Object.freeze([]);
const EMPTY_REVIEWERS: readonly NormalizedReviewerStatus[] = Object.freeze([]);
const EMPTY_LINKED_ISSUES: readonly NormalizedLinkedIssue[] = Object.freeze([]);

function normalizeTeamCanonical(raw: string, repoOwner: string): string {
  const clean = raw.trim().replace(/^@/, '');
  if (!clean) return '';
  if (clean.includes('/') || !repoOwner) return clean;
  return `${repoOwner}/${clean}`;
}

function normalizeTeamKey(raw: string, repoOwner: string): string {
  return normalizeTeamCanonical(raw, repoOwner).toLowerCase();
}

function normalizeTeamOptions(raw: unknown): NormalizedEntityTeam[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedEntityTeam[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const slug = String(rec.slug ?? '').trim();
    const combinedSlug = String(rec.combinedSlug ?? slug).trim();
    if (!slug && !combinedSlug) continue;
    out.push({
      slug: slug || combinedSlug,
      combinedSlug: combinedSlug || slug,
      name: String(rec.name ?? slug ?? combinedSlug).trim(),
    });
  }
  return out;
}

function normalizeLabelOptions(raw: unknown): NormalizedEntityLabel[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedEntityLabel[] = [];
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

function normalizeMilestoneOptions(raw: unknown): NormalizedEntityMilestone[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedEntityMilestone[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const title = String(rec.title ?? '').trim();
    if (!title) continue;
    const numVal = Math.trunc(Number(rec.number ?? 0) || 0);
    out.push({
      ...(numVal > 0 ? { number: numVal } : {}),
      title,
      openIssues: Math.max(0, Math.trunc(Number(rec.openIssues ?? 0) || 0)),
      closedIssues: Math.max(0, Math.trunc(Number(rec.closedIssues ?? 0) || 0)),
    });
  }
  return out;
}

/**
 * `[Renderer]` 侧栏元数据齿轮增删选择器浮层（点击 `⚙️` 后才按需懒加载仓库候选集）。
 */
export const SduiSidebarPickerPopover: React.FC<SduiSidebarPickerPopoverProps> = ({
  kind,
  repo,
  number,
  actionId,
  metadataOptionsDataKey,
  dataParams,
  avatarResolveDataKey,
  viewerLogin,
  selectedValues = EMPTY_STRINGS,
  selectedTeamValues = EMPTY_STRINGS,
  selectedMilestoneNumber,
  selectedMilestoneTitle,
  selectedIssueNumbers = EMPTY_NUMBERS,
  excludeLogins = EMPTY_STRINGS,
  existingReviewers = EMPTY_REVIEWERS,
  existingLinkedIssues = EMPTY_LINKED_ISSUES,
  codeOwners = EMPTY_CODE_OWNERS,
  onAction,
}) => {
  const { t } = useAppTranslation('rightSide');
  const [open, setOpen] = React.useState(false);
  const [searchText, setSearchText] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [draftUsers, setDraftUsers] = React.useState<string[]>([]);
  const [draftTeams, setDraftTeams] = React.useState<string[]>([]);
  const [draftLabels, setDraftLabels] = React.useState<string[]>([]);
  const prevOpenRef = React.useRef(false);

  const repoOwner = React.useMemo(() => {
    const slash = repo.indexOf('/');
    return slash > 0 ? repo.slice(0, slash).trim() : '';
  }, [repo]);

  const normalizedSelectedTeams = React.useMemo(
    () =>
      selectedTeamValues
        .map((v) => normalizeTeamCanonical(v, repoOwner))
        .filter(Boolean),
    [repoOwner, selectedTeamValues],
  );

  // 仅在浮层展开时激活切片拉取，避免常规打开 PR 时额外请求仓库候选元数据。
  const { data: optionsSlice, loading } = useSduiDataSlice<Record<string, unknown>>(
    open ? metadataOptionsDataKey : undefined,
    dataParams,
  );
  const inlineAvatarMap = React.useMemo(() => extractInlineAvatarMap(optionsSlice), [optionsSlice]);

  const initialUsersKey = React.useMemo(
    () => selectedValues.map((v) => v.toLowerCase()).sort().join('|'),
    [selectedValues],
  );
  const initialTeamsKey = React.useMemo(
    () => normalizedSelectedTeams.map((v) => v.toLowerCase()).sort().join('|'),
    [normalizedSelectedTeams],
  );

  // 仅在浮层由关闭进入打开（false -> true 上升沿）时初始化搜索词与勾选草稿，
  // 防止打开期间父组件悬停或后台轮询重渲染抹掉用户尚未点击「应用」的编辑草稿。
  React.useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;
    if (!wasOpen && open) {
      setSearchText('');
      setDraftUsers([...selectedValues]);
      setDraftTeams([...normalizedSelectedTeams]);
      setDraftLabels([...selectedValues]);
    }
  }, [normalizedSelectedTeams, open, selectedValues]);

  const excludedLoginSet = React.useMemo(
    () => new Set(excludeLogins.map((v) => v.trim().toLowerCase()).filter(Boolean)),
    [excludeLogins],
  );

  const existingReviewerStateByLogin = React.useMemo(() => {
    const map = new Map<string, NormalizedReviewerStatus>();
    for (const r of existingReviewers) {
      if (r.isTeam) continue;
      map.set(r.login.toLowerCase(), r);
    }
    return map;
  }, [existingReviewers]);

  const codeOwnerPathMap = React.useMemo(() => {
    const map = new Map<string, readonly string[]>();
    for (const co of codeOwners) {
      const k = co.isTeam
        ? `team:${normalizeTeamKey(co.login, repoOwner)}`
        : co.login.toLowerCase();
      map.set(k, co.paths ?? []);
    }
    return map;
  }, [codeOwners, repoOwner]);

  const userCandidates = React.useMemo(() => {
    const fromSlice = normalizeEntityUsers(optionsSlice?.users);
    const seen = new Map<string, NormalizedEntityUser>();
    const addCandidate = (u: NormalizedEntityUser) => {
      const k = u.login.toLowerCase();
      if (!k) return;
      if (kind === 'reviewers' && excludedLoginSet.has(k)) return;
      const existing = seen.get(k);
      if (!existing) {
        seen.set(k, u);
      } else if (!existing.statusBusy && u.statusBusy) {
        seen.set(k, { ...existing, ...u });
      }
    };
    for (const u of fromSlice) addCandidate(u);
    for (const login of selectedValues) addCandidate({ login });
    if (kind === 'reviewers') {
      for (const rev of existingReviewers) {
        if (rev.isTeam) continue;
        addCandidate({
          login: rev.login,
          avatarUrl: rev.avatarUrl,
          statusBusy: rev.statusBusy,
          statusEmoji: rev.statusEmoji,
          statusMessage: rev.statusMessage,
        });
      }
      for (const co of codeOwners) {
        if (co.isTeam) continue;
        addCandidate({ login: co.login });
      }
    }
    const list = Array.from(seen.values());
    const viewerLower = (viewerLogin ?? '').toLowerCase();
    list.sort((a, b) => {
      if (kind === 'reviewers') {
        const aCO = codeOwnerPathMap.has(a.login.toLowerCase()) ? 0 : 1;
        const bCO = codeOwnerPathMap.has(b.login.toLowerCase()) ? 0 : 1;
        if (aCO !== bCO) return aCO - bCO;
      }
      if (kind === 'assignees' && viewerLower) {
        const aMe = a.login.toLowerCase() === viewerLower ? 0 : 1;
        const bMe = b.login.toLowerCase() === viewerLower ? 0 : 1;
        if (aMe !== bMe) return aMe - bMe;
      }
      return a.login.toLowerCase().localeCompare(b.login.toLowerCase());
    });
    return list;
  }, [
    codeOwnerPathMap,
    codeOwners,
    excludedLoginSet,
    existingReviewers,
    kind,
    optionsSlice?.users,
    selectedValues,
    viewerLogin,
  ]);

  const teamCandidates = React.useMemo(() => {
    const fromSlice = normalizeTeamOptions(optionsSlice?.teams);
    const seen = new Map<string, NormalizedEntityTeam>();
    const addTeam = (rawSlug: string, rawCombined?: string, rawName?: string) => {
      const combined = normalizeTeamCanonical(rawCombined || rawSlug, repoOwner);
      if (!combined) return;
      const k = combined.toLowerCase();
      if (seen.has(k)) return;
      const shortSlug = combined.includes('/') ? combined.split('/').pop() || combined : combined;
      seen.set(k, { slug: shortSlug, combinedSlug: combined, name: rawName || combined });
    };
    for (const tm of fromSlice) addTeam(tm.slug, tm.combinedSlug, tm.name);
    // 兜底并入当前已请求的团队，确保无 /teams 读权限时仍可在浮层中看到并移除。
    for (const selectedTeam of normalizedSelectedTeams) addTeam(selectedTeam, selectedTeam, selectedTeam);
    for (const co of codeOwners) {
      if (!co.isTeam) continue;
      addTeam(co.login, co.login, co.login);
    }
    return Array.from(seen.values());
  }, [codeOwners, normalizedSelectedTeams, optionsSlice?.teams, repoOwner]);

  const labelCandidates = React.useMemo(() => {
    const fromSlice = normalizeLabelOptions(optionsSlice?.labels);
    const seen = new Map<string, NormalizedEntityLabel>();
    for (const lb of fromSlice) seen.set(lb.name.toLowerCase(), lb);
    for (const name of selectedValues) {
      if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), { name });
    }
    return Array.from(seen.values());
  }, [optionsSlice?.labels, selectedValues]);

  const milestoneCandidates = React.useMemo(
    () => normalizeMilestoneOptions(optionsSlice?.milestones),
    [optionsSlice?.milestones],
  );

  const issueCandidates = React.useMemo(() => {
    const fromSlice = normalizeLinkedIssues(optionsSlice?.issues);
    const byNum = new Map<number, NormalizedLinkedIssue>();
    // 优先并入已关联的同仓议题，确保较早或已关闭的关联议题也可在浮层中被定位与解绑。
    for (const it of existingLinkedIssues) {
      byNum.set(it.number, it);
    }
    for (const it of fromSlice) {
      if (!byNum.has(it.number)) byNum.set(it.number, it);
    }
    return Array.from(byNum.values());
  }, [existingLinkedIssues, optionsSlice?.issues]);

  const q = searchText.trim().toLowerCase();
  const isDirty = React.useMemo(() => {
    if (kind === 'labels') {
      return draftLabels.map((v) => v.toLowerCase()).sort().join('|') !== initialUsersKey;
    }
    if (kind === 'reviewers') {
      const nextU = draftUsers.map((v) => v.toLowerCase()).sort().join('|');
      const nextT = draftTeams.map((v) => v.toLowerCase()).sort().join('|');
      return nextU !== initialUsersKey || nextT !== initialTeamsKey;
    }
    if (kind === 'assignees') {
      return draftUsers.map((v) => v.toLowerCase()).sort().join('|') !== initialUsersKey;
    }
    return false;
  }, [draftLabels, draftTeams, draftUsers, initialTeamsKey, initialUsersKey, kind]);

  const toggleInList = (list: string[], value: string): string[] => {
    const lower = value.toLowerCase();
    return list.some((x) => x.toLowerCase() === lower)
      ? list.filter((x) => x.toLowerCase() !== lower)
      : [...list, value];
  };

  const handleApplyMulti = async () => {
    if (submitting || !isDirty) return;
    setSubmitting(true);
    try {
      let payload: Record<string, unknown> = { repo, number };
      if (kind === 'labels') {
        payload = { repo, number, labels: draftLabels };
      } else if (kind === 'assignees') {
        const origSet = new Set(selectedValues.map((v) => v.toLowerCase()));
        const nextSet = new Set(draftUsers.map((v) => v.toLowerCase()));
        const add = draftUsers.filter((v) => !origSet.has(v.toLowerCase()));
        const remove = selectedValues.filter((v) => !nextSet.has(v.toLowerCase()));
        payload = { repo, number, add, remove };
      } else if (kind === 'reviewers') {
        const origU = new Set(selectedValues.map((v) => v.toLowerCase()));
        const nextU = new Set(draftUsers.map((v) => v.toLowerCase()));
        const origT = new Set(normalizedSelectedTeams.map((v) => v.toLowerCase()));
        const nextT = new Set(draftTeams.map((v) => v.toLowerCase()));
        payload = {
          repo,
          number,
          add: draftUsers.filter((v) => !origU.has(v.toLowerCase())),
          remove: selectedValues.filter((v) => !nextU.has(v.toLowerCase())),
          addTeams: draftTeams.filter((v) => !origT.has(v.toLowerCase())),
          removeTeams: normalizedSelectedTeams.filter((v) => !nextT.has(v.toLowerCase())),
        };
      }
      const ok = await onAction({
        actionId,
        actionKind: 'call_plugin_action',
        payloadJson: JSON.stringify(payload),
      });
      if (ok !== false) {
        setOpen(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSelectMilestone = async (milestoneNum: number | null) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const ok = await onAction({
        actionId,
        actionKind: 'call_plugin_action',
        payloadJson: JSON.stringify({ repo, number, milestone: milestoneNum }),
      });
      if (ok !== false) {
        setOpen(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleLinkedIssue = async (issueNumber: number, currentlyLinked: boolean) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const ok = await onAction({
        actionId,
        actionKind: 'call_plugin_action',
        payloadJson: JSON.stringify({ repo, number, issueNumber, linked: !currentlyLinked }),
      });
      if (ok !== false) {
        setOpen(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const pickerTitle =
    kind === 'reviewers'
      ? t('sdui.sidebar.pickerTitleReviewers')
      : kind === 'assignees'
        ? t('sdui.sidebar.pickerTitleAssignees')
        : kind === 'labels'
          ? t('sdui.sidebar.pickerTitleLabels')
          : kind === 'milestone'
            ? t('sdui.sidebar.pickerTitleMilestone')
            : t('sdui.sidebar.pickerTitleLinkedIssues');

  const isMulti = kind === 'reviewers' || kind === 'assignees' || kind === 'labels';

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            data-sdui-picker-trigger={kind}
            title={pickerTitle}
            aria-label={pickerTitle}
            className="flex size-5 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent/65 hover:text-foreground"
          >
            <Settings className="size-3" strokeWidth={1.8} />
          </button>
        }
      />
      <PopoverContent
        side="left"
        align="start"
        sideOffset={8}
        data-sdui-picker-popover={kind}
        className="w-64 overflow-hidden p-0 select-none"
      >
        <div className="flex items-center justify-between border-b border-border/60 px-2.5 py-2">
          <span className="text-[11.5px] font-medium text-foreground">{pickerTitle}</span>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label={t('sdui.review.cancel')}
            className="flex size-5 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            <X className="size-3" />
          </button>
        </div>

        <div className="border-b border-border/50 px-2 py-1.5">
          <div className="flex items-center gap-1.5 rounded-md border border-border/70 bg-background px-2 py-1">
            <Search className="size-3 shrink-0 text-muted-foreground" strokeWidth={1.8} />
            <input
              type="text"
              data-sdui-picker-search={kind}
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder={t('sdui.sidebar.pickerSearchPlaceholder')}
              className="w-full bg-transparent text-[11.5px] text-foreground placeholder:text-muted-foreground/75 outline-none select-text"
            />
          </div>
        </div>

        <div className="max-h-56 overflow-y-auto p-1">
          {loading && !optionsSlice ? (
            <div className="flex items-center justify-center gap-1.5 py-5 text-[11.5px] text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              <span>{t('sdui.sidebar.pickerLoading')}</span>
            </div>
          ) : kind === 'reviewers' || kind === 'assignees' ? (
            <>
              {userCandidates
                .filter(
                  (u) =>
                    !q ||
                    u.login.toLowerCase().includes(q) ||
                    (u.name ?? '').toLowerCase().includes(q),
                )
                .map((u) => {
                  const selected = draftUsers.some(
                    (x) => x.toLowerCase() === u.login.toLowerCase(),
                  );
                  const coPaths = codeOwnerPathMap.get(u.login.toLowerCase());
                  const isCO = kind === 'reviewers' && coPaths !== undefined;
                  const existingRev =
                    kind === 'reviewers'
                      ? existingReviewerStateByLogin.get(u.login.toLowerCase())
                      : undefined;
                  return (
                    <button
                      key={`u:${u.login}`}
                      type="button"
                      data-sdui-picker-option={u.login}
                      onClick={() => setDraftUsers((prev) => toggleInList(prev, u.login))}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[11.5px] tx-fast cursor-pointer hover:bg-accent/65',
                        selected && 'bg-accent/45',
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <SduiUserAvatar
                          name={u.login}
                          avatarUrl={u.avatarUrl}
                          resolveDataKey={avatarResolveDataKey}
                          inlineAvatarMap={inlineAvatarMap}
                          size="xs"
                        />
                        <span className="truncate font-medium text-foreground">@{u.login}</span>
                        {isCO ? <SduiCodeOwnerBadge isCodeOwner paths={coPaths} /> : null}
                        <SduiUserStatusMoonBadge
                          busy={u.statusBusy}
                          message={u.statusMessage}
                          emoji={u.statusEmoji}
                        />
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1">
                        {!selected && existingRev && existingRev.state !== 'pending' ? (
                          existingRev.state === 'approved' ? (
                            <CheckCircle2
                              className="size-3 text-[var(--verdor-done)] opacity-75"
                              strokeWidth={1.9}
                            />
                          ) : existingRev.state === 'changes_requested' ? (
                            <FileWarning
                              className="size-3 text-destructive opacity-75"
                              strokeWidth={1.9}
                            />
                          ) : existingRev.state === 'dismissed' ? (
                            <Ban className="size-3 text-muted-foreground opacity-70" strokeWidth={1.85} />
                          ) : (
                            <MessageSquare
                              className="size-3 text-muted-foreground opacity-70"
                              strokeWidth={1.85}
                            />
                          )
                        ) : null}
                        {selected ? (
                          <Check className="size-3.5 shrink-0 text-primary" strokeWidth={2.2} />
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              {kind === 'reviewers' &&
                teamCandidates
                  .filter(
                    (tm) =>
                      !q ||
                      tm.combinedSlug.toLowerCase().includes(q) ||
                      tm.name.toLowerCase().includes(q),
                  )
                  .map((tm) => {
                    const selected = draftTeams.some(
                      (x) => normalizeTeamKey(x, repoOwner) === normalizeTeamKey(tm.combinedSlug, repoOwner),
                    );
                    const coPaths = codeOwnerPathMap.get(`team:${normalizeTeamKey(tm.combinedSlug, repoOwner)}`);
                    const isCO = coPaths !== undefined;
                    return (
                      <button
                        key={`t:${tm.combinedSlug}`}
                        type="button"
                        data-sdui-picker-option={`team:${tm.combinedSlug}`}
                        onClick={() =>
                          setDraftTeams((prev) => {
                            const targetKey = normalizeTeamKey(tm.combinedSlug, repoOwner);
                            const exists = prev.some(
                              (x) => normalizeTeamKey(x, repoOwner) === targetKey,
                            );
                            return exists
                              ? prev.filter((x) => normalizeTeamKey(x, repoOwner) !== targetKey)
                              : [...prev, tm.combinedSlug];
                          })
                        }
                        className={cn(
                          'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[11.5px] tx-fast cursor-pointer hover:bg-accent/65',
                          selected && 'bg-accent/45',
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="inline-flex size-4 shrink-0 items-center justify-center rounded-full border border-border/70 bg-muted/60 text-muted-foreground">
                            <Users className="size-2.5" strokeWidth={1.8} />
                          </span>
                          <span className="truncate font-medium text-foreground">
                            {tm.combinedSlug}
                          </span>
                          {isCO ? <SduiCodeOwnerBadge isCodeOwner paths={coPaths} /> : null}
                        </span>
                        {selected ? (
                          <Check className="size-3.5 shrink-0 text-primary" strokeWidth={2.2} />
                        ) : null}
                      </button>
                    );
                  })}
              {userCandidates.length === 0 && teamCandidates.length === 0 ? (
                <div className="py-4 text-center text-[11.5px] text-muted-foreground">
                  {t('sdui.sidebar.pickerEmpty')}
                </div>
              ) : null}
            </>
          ) : kind === 'labels' ? (
            <>
              {labelCandidates
                .filter(
                  (lb) =>
                    !q ||
                    lb.name.toLowerCase().includes(q) ||
                    (lb.description ?? '').toLowerCase().includes(q),
                )
                .map((lb) => {
                  const selected = draftLabels.some(
                    (x) => x.toLowerCase() === lb.name.toLowerCase(),
                  );
                  const dotStyle: React.CSSProperties | undefined = lb.color
                    ? { backgroundColor: `#${lb.color}` }
                    : undefined;
                  return (
                    <button
                      key={lb.name}
                      type="button"
                      data-sdui-picker-option={lb.name}
                      onClick={() => setDraftLabels((prev) => toggleInList(prev, lb.name))}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[11.5px] tx-fast cursor-pointer hover:bg-accent/65',
                        selected && 'bg-accent/45',
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          aria-hidden="true"
                          style={dotStyle}
                          className={cn(
                            'size-2.5 shrink-0 rounded-full',
                            !dotStyle && 'bg-muted-foreground/50',
                          )}
                        />
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-foreground">
                            {lb.name}
                          </span>
                          {lb.description ? (
                            <span className="block truncate text-[10.5px] text-muted-foreground">
                              {lb.description}
                            </span>
                          ) : null}
                        </span>
                      </span>
                      {selected ? (
                        <Check className="size-3.5 shrink-0 text-primary" strokeWidth={2.2} />
                      ) : null}
                    </button>
                  );
                })}
              {labelCandidates.length === 0 ? (
                <div className="py-4 text-center text-[11.5px] text-muted-foreground">
                  {t('sdui.sidebar.pickerEmpty')}
                </div>
              ) : null}
            </>
          ) : kind === 'milestone' ? (
            <>
              {selectedMilestoneTitle ? (
                <button
                  type="button"
                  data-sdui-picker-clear="milestone"
                  disabled={submitting}
                  onClick={() => void handleSelectMilestone(null)}
                  className="mb-1 flex w-full items-center gap-1.5 rounded-md border border-border/60 px-2 py-1.5 text-left text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent/60 hover:text-foreground disabled:opacity-50"
                >
                  <X className="size-3 shrink-0" />
                  <span>{t('sdui.sidebar.clearMilestone')}</span>
                </button>
              ) : null}
              {milestoneCandidates
                .filter((ms) => !q || ms.title.toLowerCase().includes(q))
                .map((ms) => {
                  const isSelected =
                    (selectedMilestoneNumber !== undefined &&
                      ms.number === selectedMilestoneNumber) ||
                    (selectedMilestoneTitle !== undefined &&
                      ms.title.toLowerCase() === selectedMilestoneTitle.toLowerCase());
                  const total = ms.openIssues + ms.closedIssues;
                  const pct = total > 0 ? Math.round((ms.closedIssues / total) * 100) : 0;
                  return (
                    <button
                      key={`${ms.number ?? ms.title}`}
                      type="button"
                      data-sdui-picker-option={ms.title}
                      disabled={submitting || !ms.number}
                      onClick={() => ms.number && void handleSelectMilestone(ms.number)}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[11.5px] tx-fast cursor-pointer hover:bg-accent/65 disabled:opacity-50',
                        isSelected && 'bg-accent/45',
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-foreground">
                          {ms.title}
                        </span>
                        {total > 0 ? (
                          <span className="block font-mono text-[10px] text-muted-foreground tabular-nums">
                            {pct}% ({ms.closedIssues}/{total})
                          </span>
                        ) : null}
                      </span>
                      {isSelected ? (
                        <Check className="size-3.5 shrink-0 text-primary" strokeWidth={2.2} />
                      ) : null}
                    </button>
                  );
                })}
              {milestoneCandidates.length === 0 ? (
                <div className="py-4 text-center text-[11.5px] text-muted-foreground">
                  {t('sdui.sidebar.pickerEmpty')}
                </div>
              ) : null}
            </>
          ) : (
            <>
              {issueCandidates
                .filter(
                  (it) =>
                    !q ||
                    it.title.toLowerCase().includes(q) ||
                    String(it.number).includes(q),
                )
                .map((it) => {
                  const isLinked = selectedIssueNumbers.includes(it.number);
                  return (
                    <button
                      key={it.number}
                      type="button"
                      data-sdui-picker-option={String(it.number)}
                      disabled={submitting}
                      onClick={() => void handleToggleLinkedIssue(it.number, isLinked)}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[11.5px] tx-fast cursor-pointer hover:bg-accent/65 disabled:opacity-50',
                        isLinked && 'bg-accent/45',
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        {it.state === 'closed' ? (
                          <CircleCheck
                            className="size-3 shrink-0 text-[var(--label-plugin-indigo,var(--verdor-plum))]"
                            strokeWidth={2}
                          />
                        ) : (
                          <CircleDot
                            className="size-3 shrink-0 text-[var(--verdor-done)]"
                            strokeWidth={2}
                          />
                        )}
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                          #{it.number}
                        </span>
                        <span className="truncate text-foreground">{it.title}</span>
                      </span>
                      {isLinked ? (
                        <Check className="size-3.5 shrink-0 text-primary" strokeWidth={2.2} />
                      ) : null}
                    </button>
                  );
                })}
              {issueCandidates.length === 0 ? (
                <div className="py-4 text-center text-[11.5px] text-muted-foreground">
                  {t('sdui.sidebar.pickerEmpty')}
                </div>
              ) : null}
            </>
          )}
        </div>

        {isMulti ? (
          <div className="flex items-center justify-end gap-1.5 border-t border-border/60 px-2.5 py-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="h-6.5 rounded-md px-2 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              {t('sdui.review.cancel')}
            </button>
            <button
              type="button"
              data-sdui-picker-apply={kind}
              disabled={!isDirty || submitting}
              onClick={() => void handleApplyMulti()}
              className="inline-flex h-6.5 items-center gap-1 rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {submitting ? <Loader2 className="size-3 animate-spin" /> : null}
              <span>{t('sdui.sidebar.pickerApply')}</span>
            </button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
};

// ==============================
// 导出 PR / Issue 全生命周期操作坞（合并 / 同步分支 / 草稿互转 / 关闭与重开）
// ==============================

export interface SduiPrLifecycleControlsProps {
  readonly isPR: boolean;
  readonly entityState: string;
  readonly repo: string;
  readonly number: number;
  readonly lifecycle?: NormalizedLifecycleInfo | null;
  readonly mergeActionId?: string;
  readonly toggleDraftActionId?: string;
  readonly setStateActionId?: string;
  readonly updateBranchActionId?: string;
  readonly onAction: SduiActionHandler;
}

type MergeMethodOption = 'merge' | 'squash' | 'rebase';

/**
 * `[Renderer]` 渲染 PR 合并策略浮层、冲突与分支同步提示、草稿切换以及 PR / Issue 关闭重开操作条。
 */
export const SduiPrLifecycleControls: React.FC<SduiPrLifecycleControlsProps> = ({
  isPR,
  entityState,
  repo,
  number,
  lifecycle,
  mergeActionId,
  toggleDraftActionId,
  setStateActionId,
  updateBranchActionId,
  onAction,
}) => {
  const { t } = useAppTranslation('rightSide');
  const [mergeOpen, setMergeOpen] = React.useState(false);
  const [mergeMethod, setMergeMethod] = React.useState<MergeMethodOption>('squash');
  const [commitTitle, setCommitTitle] = React.useState('');
  const [deleteBranch, setDeleteBranch] = React.useState(false);
  const [busyAction, setBusyAction] = React.useState<string | null>(null);

  // 切换目标实体时复位合并浮层草稿，防止残留上一条 PR 的自定义标题与删分支勾选。
  React.useEffect(() => {
    setMergeOpen(false);
    setCommitTitle('');
    setDeleteBranch(false);
  }, [repo, number]);

  const normState = entityState.trim().toLowerCase();
  if (!normState || normState === 'merged') {
    return null;
  }

  const isConflicting =
    isPR &&
    (lifecycle?.mergeable === 'CONFLICTING' || lifecycle?.mergeStateStatus === 'DIRTY');
  const isBehind =
    isPR &&
    normState === 'open' &&
    (lifecycle?.mergeStateStatus === 'BEHIND' || lifecycle?.viewerCanUpdateBranch === true);

  const canMerge = isPR && normState === 'open' && Boolean(mergeActionId);
  const canToggleDraft =
    isPR && (normState === 'open' || normState === 'draft') && Boolean(toggleDraftActionId);
  const canToggleState = Boolean(setStateActionId);

  if (!canMerge && !canToggleDraft && !canToggleState && !isConflicting && !isBehind) {
    return null;
  }

  const runAction = async (key: string, actionId: string, payload: Record<string, unknown>) => {
    if (busyAction) return false;
    setBusyAction(key);
    try {
      const ok = await onAction({
        actionId,
        actionKind: 'call_plugin_action',
        payloadJson: JSON.stringify({ repo, number, ...payload }),
      });
      return ok !== false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmMerge = async () => {
    if (!mergeActionId) return;
    const ok = await runAction('merge', mergeActionId, {
      mergeMethod,
      ...(commitTitle.trim() ? { commitTitle: commitTitle.trim() } : {}),
      deleteBranch,
      ...(lifecycle?.headRef ? { headRef: lifecycle.headRef } : {}),
    });
    if (ok) {
      setMergeOpen(false);
      setCommitTitle('');
    }
  };

  return (
    <div data-slot="sdui-entity-lifecycle-controls" className="space-y-1.5">
      {/* 合并冲突提示 */}
      {isConflicting ? (
        <div
          data-slot="sdui-pr-conflict-banner"
          className="flex items-center gap-1.5 rounded-md border border-destructive/35 bg-destructive/10 px-2 py-1.5 text-[11px] text-destructive"
        >
          <AlertTriangle className="size-3.5 shrink-0" strokeWidth={1.9} />
          <span>{t('sdui.sidebar.mergeConflictWarning')}</span>
        </div>
      ) : null}

      {/* 分支落后于基线：一键同步基线提交 */}
      {isBehind && updateBranchActionId ? (
        <button
          type="button"
          data-sdui-update-branch-btn="true"
          disabled={Boolean(busyAction)}
          onClick={() => void runAction('update_branch', updateBranchActionId, {})}
          className="flex h-7.5 w-full items-center justify-center gap-1.5 rounded-md border border-border/80 bg-muted/45 px-2.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent disabled:opacity-50"
        >
          {busyAction === 'update_branch' ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <GitBranch className="size-3.5 text-[var(--verdor-amber)]" strokeWidth={1.9} />
          )}
          <span>{t('sdui.sidebar.updateBranchBtn')}</span>
        </button>
      ) : null}

      {/* PR 合并策略浮层 */}
      {canMerge && mergeActionId ? (
        <Popover open={mergeOpen} onOpenChange={setMergeOpen}>
          <PopoverTrigger
            render={
              <button
                type="button"
                data-sdui-merge-pr-trigger="true"
                disabled={isConflicting || Boolean(busyAction)}
                style={
                  !isConflicting
                    ? {
                        backgroundColor: 'color-mix(in srgb, var(--verdor-done) 16%, transparent)',
                        borderColor: 'color-mix(in srgb, var(--verdor-done) 42%, transparent)',
                        color: 'var(--verdor-done)',
                      }
                    : undefined
                }
                className={cn(
                  'flex h-8 w-full items-center justify-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45',
                  isConflicting && 'border-border bg-muted/50 text-muted-foreground',
                )}
              >
                <GitMerge className="size-3.5" strokeWidth={2} />
                <span>{t('sdui.sidebar.mergePrBtn')}</span>
                <ChevronDown className="size-3 opacity-80" strokeWidth={2} />
              </button>
            }
          />
          <PopoverContent
            side="top"
            align="end"
            sideOffset={8}
            data-sdui-merge-popover="true"
            className="w-72 space-y-2.5 p-3 select-none"
          >
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold text-foreground">
                {t('sdui.sidebar.mergePopoverTitle')}
              </span>
              <button
                type="button"
                onClick={() => setMergeOpen(false)}
                className="flex size-5 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            </div>

            <div className="space-y-1">
              {(
                [
                  {
                    value: 'squash' as const,
                    label: t('sdui.sidebar.mergeMethodSquash'),
                    hint: t('sdui.sidebar.mergeMethodSquashHint'),
                  },
                  {
                    value: 'merge' as const,
                    label: t('sdui.sidebar.mergeMethodMerge'),
                    hint: t('sdui.sidebar.mergeMethodMergeHint'),
                  },
                  {
                    value: 'rebase' as const,
                    label: t('sdui.sidebar.mergeMethodRebase'),
                    hint: t('sdui.sidebar.mergeMethodRebaseHint'),
                  },
                ] as const
              ).map((opt) => {
                const active = mergeMethod === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    data-sdui-merge-method={opt.value}
                    onClick={() => setMergeMethod(opt.value)}
                    className={cn(
                      'flex w-full items-start gap-2 rounded-md border px-2 py-1.5 text-left tx-fast cursor-pointer',
                      active
                        ? 'border-primary/60 bg-primary/10'
                        : 'border-border/60 bg-background hover:bg-accent/50',
                    )}
                  >
                    <span
                      className={cn(
                        'mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-full border',
                        active
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border',
                      )}
                    >
                      {active ? <Check className="size-2.5" strokeWidth={2.5} /> : null}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[11.5px] font-medium text-foreground">
                        {opt.label}
                      </span>
                      <span className="block text-[10.5px] text-muted-foreground">{opt.hint}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            {mergeMethod !== 'rebase' ? (
              <input
                type="text"
                value={commitTitle}
                onChange={(e) => setCommitTitle(e.target.value)}
                placeholder={t('sdui.sidebar.mergeCommitTitlePlaceholder')}
                className="w-full rounded-md border border-border/75 bg-background px-2.5 py-1.5 text-[11.5px] text-foreground placeholder:text-muted-foreground/75 outline-none select-text focus:border-ring"
              />
            ) : null}

            {!lifecycle?.isCrossRepository ? (
              <label className="flex items-center gap-2 text-[11.5px] text-foreground/90 cursor-pointer">
                <input
                  type="checkbox"
                  checked={deleteBranch}
                  onChange={(e) => setDeleteBranch(e.target.checked)}
                  className="size-3.5 accent-primary"
                />
                <span>{t('sdui.sidebar.mergeDeleteBranchLabel')}</span>
              </label>
            ) : null}

            <div className="flex items-center justify-end gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={() => setMergeOpen(false)}
                className="h-7 rounded-md px-2.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                {t('sdui.review.cancel')}
              </button>
              <button
                type="button"
                data-sdui-merge-confirm-btn="true"
                disabled={busyAction === 'merge'}
                onClick={() => void handleConfirmMerge()}
                className="inline-flex h-7 items-center gap-1.5 rounded-md bg-primary px-3 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:opacity-50"
              >
                {busyAction === 'merge' ? (
                  <Loader2 className="size-3 animate-spin" />
                ) : (
                  <GitMerge className="size-3" strokeWidth={2} />
                )}
                <span>{t('sdui.sidebar.mergeConfirmBtn')}</span>
              </button>
            </div>
          </PopoverContent>
        </Popover>
      ) : null}

      {/* 草稿互转 & 关闭/重开 */}
      {canToggleDraft || canToggleState ? (
        <div className="flex items-center gap-1.5">
          {canToggleDraft && toggleDraftActionId ? (
            <button
              type="button"
              data-sdui-toggle-draft-btn={normState === 'draft' ? 'ready' : 'draft'}
              disabled={Boolean(busyAction)}
              onClick={() =>
                void runAction('draft', toggleDraftActionId, {
                  draft: normState !== 'draft',
                  ...(lifecycle?.nodeId ? { nodeId: lifecycle.nodeId } : {}),
                })
              }
              className="flex h-7.5 flex-1 items-center justify-center gap-1 rounded-md border border-border/70 bg-transparent px-2 text-[11.5px] text-foreground/90 tx-fast cursor-pointer hover:bg-accent/55 disabled:opacity-50"
            >
              {busyAction === 'draft' ? (
                <Loader2 className="size-3 animate-spin" />
              ) : normState === 'draft' ? (
                <CheckCircle2 className="size-3 text-[var(--verdor-done)]" strokeWidth={1.9} />
              ) : (
                <GitPullRequestDraft className="size-3 text-muted-foreground" strokeWidth={1.85} />
              )}
              <span className="truncate">
                {normState === 'draft'
                  ? t('sdui.sidebar.markReadyBtn')
                  : t('sdui.sidebar.convertToDraftBtn')}
              </span>
            </button>
          ) : null}

          {canToggleState && setStateActionId ? (
            <button
              type="button"
              data-sdui-toggle-state-btn={normState === 'closed' ? 'open' : 'closed'}
              disabled={Boolean(busyAction)}
              onClick={() =>
                void runAction('state', setStateActionId, {
                  state: normState === 'closed' ? 'open' : 'closed',
                  ...(!isPR && normState !== 'closed' ? { stateReason: 'completed' } : {}),
                })
              }
              className={cn(
                'flex h-7.5 items-center justify-center gap-1 rounded-md border border-border/70 bg-transparent px-2 text-[11.5px] tx-fast cursor-pointer hover:bg-accent/55 disabled:opacity-50',
                canToggleDraft ? 'shrink-0' : 'flex-1',
                normState === 'closed' ? 'text-[var(--verdor-done)]' : 'text-muted-foreground hover:text-destructive',
              )}
            >
              {busyAction === 'state' ? (
                <Loader2 className="size-3 animate-spin" />
              ) : normState === 'closed' ? (
                <RotateCcw className="size-3" strokeWidth={1.9} />
              ) : isPR ? (
                <CircleSlash className="size-3" strokeWidth={1.85} />
              ) : (
                <CircleCheck className="size-3" strokeWidth={1.85} />
              )}
              <span>
                {normState === 'closed'
                  ? t('sdui.sidebar.reopenEntityBtn')
                  : t('sdui.sidebar.closeEntityBtn')}
              </span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
