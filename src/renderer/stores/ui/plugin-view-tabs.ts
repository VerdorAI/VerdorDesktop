/**
 * `[Renderer]` 右侧插件多视图标签页（`openPluginViewTabs`）的规范化实体键解析与去重辅助。
 *
 * @remarks
 * - **唯一实体键去重**：同一实体的不同入口/尾缀（例如 `pr-owner/repo#973`、`issue-owner/repo#973`、
 *   `pr-owner/repo#973#issuecomment-8212821909`、`pr-owner/repo#973/files`、`pr-owner/repo#973/changes`、
 *   `pr-owner/repo#973?tab=checks`、`pr-owner/repo#973:rail`）统一归一化到唯一实体键
 *   `entity:owner/repo#973`，确保从对话内联链接、评论锚点、变更视图或列表点击均复用同一个标签页，绝不重复开窗；
 * - **编号空间隔离**：Workflow Run（`run:owner/repo#runId`）、Stack（`stack:...`）与 Commit（`commit:owner/repo@7sha`）
 *   采用独立前缀命名空间，避免与 PR/Issue 编号撞车；
 * - **高保真视图升级**：同号 PR/Issue 合并时优先保留 `pr-` 视图 ID（避免评论链接 `/issues/973#issuecomment-...`
 *   把已打开的 PR 标签降级为 `issue-`）；Commit 合并时优先保留更完整的 SHA。
 */

import type { RightPluginViewTabEntry } from './types';

// ==============================
// 导出常量与规范化解析结果类型
// ==============================

/** 单个插件在单分栏内允许保留的最大已打开详情标签数量（超出时淘汰最早的非激活标签）。 */
export const MAX_PLUGIN_VIEW_TABS_PER_PLUGIN = 16;

/** 解析后的插件详情视图实体类别。 */
export type PluginViewTabEntityKind = 'pr' | 'issue' | 'commit' | 'run' | 'stack' | 'entity' | 'generic';

/** 从原始 `viewId` 推导出的规范化标签身份描述符。 */
export interface NormalizedPluginViewTabIdentity {
  /** 唯一去重实体键（小写规范化，如 `'entity:momentstream/engineering-docs#973'`）。 */
  readonly entityKey: string;
  /** 清洗尾缀后用于向插件拉取文档的规范 `viewId`（如 `'pr-momentstream/engineering-docs#973'`）。 */
  readonly canonicalViewId: string;
  /** 推断出的实体类别（供标签图标与标题格式化使用）。 */
  readonly kind: PluginViewTabEntityKind;
  /** 可选所属仓库全名（如 `'momentstream/engineering-docs'`）。 */
  readonly repo?: string;
  /** 可选短仓库名（如 `'engineering-docs'`，多仓同编号消歧时展示）。 */
  readonly shortRepo?: string;
  /** 可选紧凑引用编号（如 `'#973'`、`'@8a96102'`）。 */
  readonly refLabel?: string;
}

// ==============================
// 私有正则与清理辅助
// ==============================

const PR_OR_ISSUE_VIEW_RE =
  /^(pr|pull|issue)-([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)#([1-9][0-9]*)(?:[/?#].*)?$/i;
const RUN_VIEW_RE =
  /^run-([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)#([1-9][0-9]*)(?:[/?#].*)?$/i;
const COMMIT_VIEW_RE =
  /^commit-(?:([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)@)?([0-9a-fA-F]{7,40})(?:[/?#].*)?$/i;
const STACK_REPO_NUM_RE =
  /^stack-([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)#([1-9][0-9]*)(?:[/?#].*)?$/i;
const STACK_BARE_NUM_RE = /^stack-#?([1-9][0-9]*)(?:[/?#].*)?$/i;
const STACK_VIEW_RE = /^stack-([^?#]+?)(?:[?#].*)?$/i;
const BARE_REPO_NUM_RE =
  /^([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)#([1-9][0-9]*)(?:[/?#].*)?$/i;

function extractShortRepo(repo: string): string {
  const idx = repo.lastIndexOf('/');
  return idx >= 0 ? repo.slice(idx + 1) : repo;
}

function stripRailSuffix(raw: string): string {
  return raw.replace(/:rail$/i, '').trim();
}

// ==============================
// 导出规范化解析、标题清洗与标签集合操作
// ==============================

/**
 * 将插件视图 ID（含可能附带的评论锚点、子路径、查询串或 `:rail` 尾缀）归一化为稳定唯一实体身份。
 *
 * @remarks
 * 空串与 `'main'`（紧凑列表主视图）返回 `null`，不会产生详情标签页。
 */
export function normalizePluginViewTabIdentity(
  rawViewId: string | null | undefined,
): NormalizedPluginViewTabIdentity | null {
  const cleaned = stripRailSuffix((rawViewId ?? '').trim());
  if (!cleaned || cleaned.toLowerCase() === 'main') {
    return null;
  }

  // 1. PR / Issue 统一收敛到 `entity:<repo>#<num>`（跨 pr-/issue- 及评论/变更尾缀去重）
  const prIssueMatch = PR_OR_ISSUE_VIEW_RE.exec(cleaned);
  if (prIssueMatch) {
    const rawKind = prIssueMatch[1].toLowerCase();
    const kind = rawKind === 'pr' || rawKind === 'pull' ? 'pr' : 'issue';
    const repo = prIssueMatch[2];
    const num = prIssueMatch[3];
    return {
      entityKey: `entity:${repo.toLowerCase()}#${num}`,
      canonicalViewId: `${kind}-${repo}#${num}`,
      kind,
      repo,
      shortRepo: extractShortRepo(repo),
      refLabel: `#${num}`,
    };
  }

  // 2. Workflow Run 独立命名空间 `run:<repo>#<runId>`
  const runMatch = RUN_VIEW_RE.exec(cleaned);
  if (runMatch) {
    const repo = runMatch[1];
    const runId = runMatch[2];
    return {
      entityKey: `run:${repo.toLowerCase()}#${runId}`,
      canonicalViewId: `run-${repo}#${runId}`,
      kind: 'run',
      repo,
      shortRepo: extractShortRepo(repo),
      refLabel: `#${runId}`,
    };
  }

  // 3. Commit 统一按 7 位短 SHA 去重（同时兼容含 `owner/repo@` 的远端仓与纯本地 `commit-<sha>`）
  const commitMatch = COMMIT_VIEW_RE.exec(cleaned);
  if (commitMatch) {
    const repo = commitMatch[1] ?? '';
    const sha = commitMatch[2];
    const shortSha = sha.slice(0, 7).toLowerCase();
    return {
      entityKey: repo ? `commit:${repo.toLowerCase()}@${shortSha}` : `commit:@${shortSha}`,
      canonicalViewId: repo ? `commit-${repo}@${sha}` : `commit-${sha}`,
      kind: 'commit',
      ...(repo ? { repo, shortRepo: extractShortRepo(repo) } : {}),
      refLabel: `@${shortSha}`,
    };
  }

  // 4. Stack 视图（必须完整保留首段 `#<rootNum>`，仅剥离查询串与二次锚点）
  const stackRepoMatch = STACK_REPO_NUM_RE.exec(cleaned);
  if (stackRepoMatch) {
    const repo = stackRepoMatch[1];
    const num = stackRepoMatch[2];
    return {
      entityKey: `stack:${repo.toLowerCase()}#${num}`,
      canonicalViewId: `stack-${repo}#${num}`,
      kind: 'stack',
      repo,
      shortRepo: extractShortRepo(repo),
      refLabel: `#${num}`,
    };
  }
  const stackBareMatch = STACK_BARE_NUM_RE.exec(cleaned);
  if (stackBareMatch) {
    const num = stackBareMatch[1];
    return {
      entityKey: `stack:#${num}`,
      canonicalViewId: `stack-${num}`,
      kind: 'stack',
      refLabel: `#${num}`,
    };
  }
  const stackMatch = STACK_VIEW_RE.exec(cleaned);
  if (stackMatch) {
    const rest = stackMatch[1].trim();
    return {
      entityKey: `stack:${rest.toLowerCase()}`,
      canonicalViewId: `stack-${rest}`,
      kind: 'stack',
      ...(rest.includes('/') ? { repo: rest, shortRepo: extractShortRepo(rest) } : {}),
    };
  }

  // 5. 裸 `owner/repo#number`
  const bareMatch = BARE_REPO_NUM_RE.exec(cleaned);
  if (bareMatch) {
    const repo = bareMatch[1];
    const num = bareMatch[2];
    return {
      entityKey: `entity:${repo.toLowerCase()}#${num}`,
      canonicalViewId: `${repo}#${num}`,
      kind: 'entity',
      repo,
      shortRepo: extractShortRepo(repo),
      refLabel: `#${num}`,
    };
  }

  // 6. 通用插件视图兜底（去除查询串与尾部锚点，保留首段 `#` 编号如 `issue-VER-208`）
  const queryIdx = cleaned.indexOf('?');
  const withoutQuery = queryIdx >= 0 ? cleaned.slice(0, queryIdx) : cleaned;
  const firstHash = withoutQuery.indexOf('#');
  const secondHash = firstHash >= 0 ? withoutQuery.indexOf('#', firstHash + 1) : -1;
  const baseView = (secondHash >= 0 ? withoutQuery.slice(0, secondHash) : withoutQuery).trim();
  if (!baseView || baseView.toLowerCase() === 'main') {
    return null;
  }
  return {
    entityKey: `view:${baseView.toLowerCase()}`,
    canonicalViewId: baseView,
    kind: 'generic',
  };
}

/**
 * 合并已有标签与新传入视图的 `viewId`，确保 `pr-` 不被评论链接 `issue-` 降级且完整 Commit SHA 不被截短。
 */
export function mergePreferredPluginViewId(existingViewId: string, incomingViewId: string): string {
  const existingNorm = normalizePluginViewTabIdentity(existingViewId);
  const incomingNorm = normalizePluginViewTabIdentity(incomingViewId);
  if (!incomingNorm) return existingViewId;
  if (!existingNorm || existingNorm.entityKey !== incomingNorm.entityKey) {
    return incomingNorm.canonicalViewId;
  }
  // PR 与 Issue 共用编号：已明确为 PR 时，评论锚点（通常携带 issue- 前缀）不得降级为 issue-；
  // 已具备 pr-/issue- 类型前缀时，裸 owner/repo#num 引用也不得降级覆盖。
  if (existingNorm.kind === 'pr' && incomingNorm.kind === 'issue') {
    return existingNorm.canonicalViewId;
  }
  if ((existingNorm.kind === 'pr' || existingNorm.kind === 'issue') && incomingNorm.kind === 'entity') {
    return existingNorm.canonicalViewId;
  }
  // Commit 同 7 位短哈希：优先保留更长的完整 SHA
  if (
    existingNorm.kind === 'commit' &&
    incomingNorm.kind === 'commit' &&
    existingNorm.canonicalViewId.length > incomingNorm.canonicalViewId.length
  ) {
    return existingNorm.canonicalViewId;
  }
  return incomingNorm.canonicalViewId;
}

const RAW_URL_TITLE_RE = /^https?:\/\/\S+$/i;
const RAW_ENTITY_REF_TITLE_RE =
  /^(?:[A-Za-z0-9._-]+\/)?[A-Za-z0-9._-]+\s*(?:#[1-9][0-9]*|@[0-9a-fA-F]{7,40})(?:[/?#].*)?$/;
const SKELETON_PLACEHOLDER_TITLE_RE =
  /^(?:pull request|pr|issue|commit|workflow run|action|stack)(?:\s*(?:#[1-9][0-9]*|@?[0-9a-fA-F]{7,40}))?$/i;

function stripUrlFragment(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  const hashIdx = trimmed.indexOf('#');
  return hashIdx >= 0 ? trimmed.slice(0, hashIdx).trim() : trimmed;
}

/**
 * 根据列表/事件传入的语义图标或状态文本推导初始实体状态（用于 0ms 首帧即呈现准确彩色图标，并驱动 Actions Run 状态图标）。
 */
export function derivePluginViewTabInitialState(
  rawState?: string | null,
  rawIcon?: string | null,
): string {
  const icon = (rawIcon ?? '').trim().toLowerCase();
  switch (icon) {
    case 'pr-merged':
    case 'git-merge':
      return 'merged';
    case 'pr-closed':
    case 'git-pull-request-closed':
    case 'issue-closed':
    case 'circle-check':
      return 'closed';
    case 'pr-draft':
    case 'git-pull-request-draft':
      return 'draft';
    case 'pr-open':
    case 'git-pull-request':
    case 'issue-open':
    case 'circle-dot':
      return 'open';
    case 'issue-not-planned':
    case 'circle-slash':
      return 'not_planned';
    case 'action-pass':
    case 'check-circle-2':
      return 'success';
    case 'action-fail':
    case 'x-circle':
      return 'failure';
    case 'action-pending':
    case 'loader-2':
      return 'in_progress';
    case 'action-skipped':
    case 'minus-circle':
      return 'cancelled';
    default:
      break;
  }
  return (rawState ?? '').trim().toLowerCase();
}

/**
 * 清理标签展示标题：去除与左侧等宽 `refLabel` 重复的前置 `#123` / `@8a96102` / 裸短 SHA 前缀，
 * 并屏蔽纯占位骨架名（如 `'Pull Request #973'`、`'Action #9001'`、`'Stack #101'`、`'GitHub'`）
 * 以及裸 URL / 仓库引用尾缀串（含带空格的 `'owner/repo #973'` 与 `'engineering-docs#969#issuecomment-...'`）。
 */
export function sanitizePluginViewTabTitle(
  rawTitle: string | undefined | null,
  refLabel?: string,
  slotTitle?: string,
): string {
  let text = (rawTitle ?? '').trim();
  if (!text) return '';
  if (
    RAW_URL_TITLE_RE.test(text) ||
    RAW_ENTITY_REF_TITLE_RE.test(text) ||
    SKELETON_PLACEHOLDER_TITLE_RE.test(text)
  ) {
    return '';
  }
  if (refLabel) {
    const escaped = refLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(new RegExp(`^${escaped}(?:\\s*[:·—–-]\\s*|\\s+)`, 'i'), '').trim();
    if (refLabel.startsWith('@') && refLabel.length >= 8) {
      const bareSha = refLabel.slice(1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      text = text.replace(new RegExp(`^${bareSha}(?:\\s*[:·—–-]\\s*|\\s+)`, 'i'), '').trim();
      if (text.toLowerCase() === refLabel.slice(1).toLowerCase()) {
        return '';
      }
    }
    if (text.toLowerCase() === refLabel.toLowerCase()) {
      return '';
    }
  }
  if (SKELETON_PLACEHOLDER_TITLE_RE.test(text)) {
    return '';
  }
  const lower = text.toLowerCase();
  if (slotTitle && lower === slotTitle.trim().toLowerCase()) {
    return '';
  }
  return text;
}

/**
 * 在已有标签列表中按 `(pluginId, entityKey)` 幂等新增或更新标签，返回更新后的标签数组与最终激活 `viewId`。
 */
export function upsertPluginViewTab(
  tabs: readonly RightPluginViewTabEntry[],
  params: {
    readonly pluginId: string;
    readonly viewId: string;
    readonly title?: string;
    readonly subtitle?: string;
    readonly entityState?: string;
    readonly entityKind?: string;
    readonly canonicalUrl?: string;
    readonly targetKey?: string;
    readonly slotTitle?: string;
    readonly activeEntityKey?: string | null;
  },
): {
  readonly tabs: RightPluginViewTabEntry[];
  readonly resolvedViewId: string;
  readonly entityKey: string | null;
} {
  const cleanPluginId = params.pluginId.trim();
  const norm = normalizePluginViewTabIdentity(params.viewId);
  if (!cleanPluginId || !norm) {
    return {
      tabs: [...tabs],
      resolvedViewId: params.viewId.trim(),
      entityKey: null,
    };
  }

  const cleanTitle = sanitizePluginViewTabTitle(params.title, norm.refLabel, params.slotTitle);
  const cleanSubtitle = (params.subtitle ?? '').trim();
  const cleanState = (params.entityState ?? '').trim().toLowerCase();
  const cleanKind = (params.entityKind ?? '').trim().toLowerCase();
  const cleanCanonicalUrl = stripUrlFragment(params.canonicalUrl ?? '');
  const cleanTargetKey = (params.targetKey ?? '').trim();

  const existingIdx = tabs.findIndex(
    (t) => t.pluginId === cleanPluginId && t.entityKey === norm.entityKey,
  );

  if (existingIdx !== -1) {
    const existing = tabs[existingIdx];
    const preferredViewId = mergePreferredPluginViewId(existing.viewId, norm.canonicalViewId);
    const existingIsPr =
      normalizePluginViewTabIdentity(preferredViewId)?.kind === 'pr' ||
      existing.entityKind === 'pr';
    // 已确认是 PR 时，绝不用评论链接自带的 `/issues/<n>` 覆盖已有的 `/pull/<n>` 规范链接。
    const shouldKeepExistingUrl =
      existingIsPr &&
      Boolean(existing.canonicalUrl && /\/pull\/\d+/i.test(existing.canonicalUrl)) &&
      Boolean(cleanCanonicalUrl && /\/issues\/\d+/i.test(cleanCanonicalUrl));
    const nextEntry: RightPluginViewTabEntry = {
      ...existing,
      viewId: preferredViewId,
      ...(cleanTitle ? { title: cleanTitle } : {}),
      ...(cleanSubtitle ? { subtitle: cleanSubtitle } : {}),
      ...(cleanState ? { entityState: cleanState } : {}),
      ...(cleanKind ? { entityKind: cleanKind } : {}),
      ...(cleanCanonicalUrl && !shouldKeepExistingUrl ? { canonicalUrl: cleanCanonicalUrl } : {}),
      ...(cleanTargetKey ? { targetKey: cleanTargetKey } : {}),
    };
    const nextTabs = tabs.map((t, idx) => (idx === existingIdx ? nextEntry : t));
    return {
      tabs: nextTabs,
      resolvedViewId: preferredViewId,
      entityKey: norm.entityKey,
    };
  }

  const newEntry: RightPluginViewTabEntry = {
    pluginId: cleanPluginId,
    entityKey: norm.entityKey,
    viewId: norm.canonicalViewId,
    ...(cleanTitle ? { title: cleanTitle } : {}),
    ...(cleanSubtitle ? { subtitle: cleanSubtitle } : {}),
    ...(cleanState ? { entityState: cleanState } : {}),
    ...(cleanKind ? { entityKind: cleanKind } : {}),
    ...(cleanCanonicalUrl ? { canonicalUrl: cleanCanonicalUrl } : {}),
    ...(cleanTargetKey ? { targetKey: cleanTargetKey } : {}),
  };

  let nextTabs = [...tabs, newEntry];
  const pluginCount = nextTabs.filter((t) => t.pluginId === cleanPluginId).length;
  if (pluginCount > MAX_PLUGIN_VIEW_TABS_PER_PLUGIN) {
    const protectedActiveKey = params.activeEntityKey?.trim() || '';
    const dropIdx = nextTabs.findIndex(
      (t) =>
        t.pluginId === cleanPluginId &&
        t.entityKey !== norm.entityKey &&
        (!protectedActiveKey || t.entityKey !== protectedActiveKey),
    );
    const fallbackDropIdx =
      dropIdx !== -1
        ? dropIdx
        : nextTabs.findIndex(
            (t) => t.pluginId === cleanPluginId && t.entityKey !== norm.entityKey,
          );
    if (fallbackDropIdx !== -1) {
      nextTabs = nextTabs.filter((_, i) => i !== fallbackDropIdx);
    }
  }

  return {
    tabs: nextTabs,
    resolvedViewId: norm.canonicalViewId,
    entityKey: norm.entityKey,
  };
}

/**
 * 依据水平坐标与各标签的边界盒中点计算插入槽位下标（`0..rects.length`）。
 */
export function computeHorizontalTabInsertIndex(
  clientX: number,
  rects: readonly { readonly left: number; readonly width: number }[],
): number {
  for (let i = 0; i < rects.length; i += 1) {
    const midX = rects[i].left + rects[i].width / 2;
    if (clientX < midX) return i;
  }
  return rects.length;
}

/**
 * 判断一次横向标签重排是否属于原地无变化（落在自身左侧或右侧紧邻槽位）。
 */
export function isNoopHorizontalTabReorder(fromIndex: number, insertIndex: number): boolean {
  return fromIndex < 0 || insertIndex === fromIndex || insertIndex === fromIndex + 1;
}

/**
 * 按同插件可见槽位顺序重排单个插件详情标签（不打乱其他插件的标签槽位）。
 */
export function reorderPluginViewTabs(
  tabs: readonly RightPluginViewTabEntry[],
  pluginId: string,
  entityKey: string,
  insertIndex: number,
): RightPluginViewTabEntry[] {
  const cleanPluginId = pluginId.trim();
  const cleanKey = entityKey.trim();
  if (!cleanPluginId || !cleanKey) return [...tabs];

  const slotIndices: number[] = [];
  const pluginTabs: RightPluginViewTabEntry[] = [];
  for (let i = 0; i < tabs.length; i += 1) {
    if (tabs[i].pluginId === cleanPluginId) {
      slotIndices.push(i);
      pluginTabs.push(tabs[i]);
    }
  }

  const fromIndex = pluginTabs.findIndex((t) => t.entityKey === cleanKey);
  const clampedInsert = Math.max(0, Math.min(pluginTabs.length, Math.trunc(insertIndex)));
  if (isNoopHorizontalTabReorder(fromIndex, clampedInsert)) {
    return [...tabs];
  }

  const reordered = [...pluginTabs];
  const [moved] = reordered.splice(fromIndex, 1);
  const destIndex = fromIndex < clampedInsert ? clampedInsert - 1 : clampedInsert;
  reordered.splice(destIndex, 0, moved);

  const next = [...tabs];
  for (let i = 0; i < slotIndices.length; i += 1) {
    next[slotIndices[i]] = reordered[i];
  }
  return next;
}

/** 插件视图标签拖入对话或看板时的语义实体描述符。 */
export interface PluginViewTabDragEntityInfo {
  readonly targetKey: string;
  readonly canonicalUrl: string;
  readonly displayName: string;
  readonly iconKind: string;
  readonly ruleId?: string;
}

/**
 * 从 {@link RightPluginViewTabEntry} 推导拖入对话输入舱与实况看板所需的 `targetKey`、`canonicalUrl`、
 * 显示名及语义图标键（优先使用水合的真实链接，缺省时为 GitHub 标准视图推算规范地址）。
 */
export function resolvePluginViewTabEntityDragInfo(
  tab: RightPluginViewTabEntry,
): PluginViewTabDragEntityInfo {
  const norm = normalizePluginViewTabIdentity(tab.viewId);
  const effectiveKind: PluginViewTabEntityKind =
    tab.entityKind === 'pr' || tab.entityKind === 'pull_request'
      ? 'pr'
      : tab.entityKind === 'issue'
        ? 'issue'
        : tab.entityKind === 'commit'
          ? 'commit'
          : tab.entityKind === 'run'
            ? 'run'
            : tab.entityKind === 'stack'
              ? 'stack'
              : (norm?.kind ?? 'generic');
  const normState = (tab.entityState ?? '').trim().toLowerCase();

  let iconKind = 'puzzle';
  if (effectiveKind === 'pr') {
    iconKind =
      normState === 'merged'
        ? 'pr-merged'
        : normState === 'closed'
          ? 'pr-closed'
          : normState === 'draft'
            ? 'pr-draft'
            : 'pr-open';
  } else if (effectiveKind === 'issue') {
    iconKind =
      normState === 'not_planned'
        ? 'issue-not-planned'
        : normState === 'closed' || normState === 'completed'
          ? 'issue-closed'
          : 'issue-open';
  } else if (effectiveKind === 'commit') {
    iconKind = 'commit';
  } else if (effectiveKind === 'run') {
    iconKind =
      normState === 'success' || normState === 'completed'
        ? 'action-pass'
        : normState === 'failure' || normState === 'failed' || normState === 'timed_out'
          ? 'action-fail'
          : normState === 'in_progress' || normState === 'queued' || normState === 'pending'
            ? 'action-pending'
            : 'play';
  } else if (effectiveKind === 'stack') {
    iconKind = 'stack';
  }

  const refLabel = norm?.refLabel ?? '';
  const cleanTitle = tab.title?.trim() ?? '';
  const displayName =
    refLabel && cleanTitle
      ? `${refLabel} ${cleanTitle}`
      : cleanTitle || refLabel || tab.viewId;

  const isGithubPlugin = tab.pluginId === 'verdor-github';
  let derivedTargetKey = tab.targetKey?.trim() ?? '';
  let derivedCanonicalUrl = tab.canonicalUrl?.trim() ?? '';
  let ruleId: string | undefined;

  if (norm?.repo && norm.refLabel) {
    const num = norm.refLabel.startsWith('#') ? norm.refLabel.slice(1) : '';
    const sha = norm.refLabel.startsWith('@')
      ? norm.canonicalViewId.slice(norm.canonicalViewId.indexOf('@') + 1)
      : '';
    if (effectiveKind === 'pr' && num) {
      if (!derivedTargetKey) derivedTargetKey = `pr:${norm.repo}#${num}`;
      if (!derivedCanonicalUrl && isGithubPlugin) {
        derivedCanonicalUrl = `https://github.com/${norm.repo}/pull/${num}`;
      }
      if (isGithubPlugin) ruleId = 'verdor-github-pr';
    } else if (effectiveKind === 'issue' && num) {
      if (!derivedTargetKey) derivedTargetKey = `issue:${norm.repo}#${num}`;
      if (!derivedCanonicalUrl && isGithubPlugin) {
        derivedCanonicalUrl = `https://github.com/${norm.repo}/issues/${num}`;
      }
      if (isGithubPlugin) ruleId = 'verdor-github-issue';
    } else if (effectiveKind === 'commit' && sha) {
      if (!derivedTargetKey) derivedTargetKey = `commit:${norm.repo}@${sha.slice(0, 7)}`;
      if (!derivedCanonicalUrl && isGithubPlugin) {
        derivedCanonicalUrl = `https://github.com/${norm.repo}/commit/${sha}`;
      }
      if (isGithubPlugin) ruleId = 'verdor-github-commit';
    } else if (effectiveKind === 'run' && num) {
      if (!derivedTargetKey) derivedTargetKey = `run:${norm.repo}#${num}`;
      if (!derivedCanonicalUrl && isGithubPlugin) {
        derivedCanonicalUrl = `https://github.com/${norm.repo}/actions/runs/${num}`;
      }
      if (isGithubPlugin) ruleId = 'verdor-github-run';
    } else if (effectiveKind === 'stack' && num) {
      if (!derivedTargetKey) derivedTargetKey = `pr:${norm.repo}#${num}`;
      if (!derivedCanonicalUrl && isGithubPlugin) {
        derivedCanonicalUrl = `https://github.com/${norm.repo}/pull/${num}`;
      }
      if (isGithubPlugin) ruleId = 'verdor-github-pr';
    }
  }

  const finalTargetKey = derivedTargetKey || `plugin:${tab.pluginId}:${tab.viewId}`;
  const finalCanonicalUrl = derivedCanonicalUrl || finalTargetKey;

  return {
    targetKey: finalTargetKey,
    canonicalUrl: finalCanonicalUrl,
    displayName,
    iconKind,
    ...(ruleId ? { ruleId } : {}),
  };
}
