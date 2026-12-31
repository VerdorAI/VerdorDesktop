/**
 * `[Renderer]` 通用插件实体实时状态同步总线与链接卡片原位补丁模块。
 *
 * @remarks
 * 本模块保持零业务插件 ID 硬编码与零单向环依赖，统一解决会话内联链接标签（`SmartThreadLink`）、
 * 缺省编号跨仓胶囊（`BareRepoRefChip`）与 SDUI 讨论正文引用芯片（`MarkdownEntityLabelChip`）
 * 各自缓存孤岛问题：
 * - 看板状态、SDUI 详情页或紧凑列表拿到最新实体状态时，经 {@link emitLivePluginEntitySnapshots}
 *   以 0ms 零额外 RPC 同步修补所有匹配缓存条目并触发平滑高斯微变形；
 * - 自动识别并兼容 `/pull/{n}` 与 `/issues/{n}`、`pr-{repo}#{n}` 与 `issue-{repo}#{n}` 跨类型升格；
 * - 从看板同步时严格隔离 CI 检查比例文案（`✓ 4/4` / `✕ 1/3` / `◌ 2/4`）与 CI 色调，
 *   严禁将 Open PR 的 CI 失败红标误写成 PR 已关闭状态。
 */

import type {
  InlineLabelIconTone,
  LinkCardBadgeData,
  LinkCardData,
  LinkCardToneKind,
  PluginBoardStatusItemDto,
} from '@shared/types/index';

// ==============================
// 导出实时实体同步契约与总线类型
// ==============================

/**
 * 归一化后的单条实时实体状态快照（由看板、SDUI 详情、紧凑列表等生产方产出）。
 */
export interface LivePluginEntitySnapshot {
  /** 归属插件标识（可选，用于精确过滤同插件缓存条目）。 */
  readonly pluginId?: string;
  /** 实体规范 URL（如 `https://github.com/owner/repo/pull/123`）。 */
  readonly canonicalUrl?: string;
  /** 实体在右侧插件面板中的视图 ID（如 `pr-owner/repo#123`）。 */
  readonly openViewId?: string;
  /** 实体语义类别（如 `'pr'` / `'issue'` / `'action'` / `'commit'`）。 */
  readonly kind?: string;
  /** 实体状态（如 `'open'` / `'draft'` / `'merged'` / `'closed'` / `'success'` / `'failure'` / `'running'` / `'cancelled'`）。 */
  readonly state?: string;
  /** 关闭原因（如 `'completed'` / `'not_planned'` / `'duplicate'`）。 */
  readonly stateReason?: string;
  /** 已本地化的实体状态短标签（如 `'已合并'` / `'Merged'`；严禁传入 CI 检查比例）。 */
  readonly stateLabel?: string;
  /** 语义状态图标名（如 `'pr-merged'` / `'issue-not-planned'` / `'action-failure'`）。 */
  readonly icon?: string;
  /** 实体状态语义色调（仅无强语义图标时的兜底提示）。 */
  readonly tone?: string;
  /** 可选最新实体标题（不含 `#123 ` 前缀）。 */
  readonly title?: string;
  /** 可选看板生命周期（`'active'` / `'completed'`）。 */
  readonly lifecycle?: string;
}

/**
 * 经过语义归一化的实体状态投影（用于同步修补 `LinkCardData`、`BareRepoRefCandidate` 与 `ResolvedEntityRefHoverInfo`）。
 */
export interface NormalizedLiveEntityState {
  /** 归一化实体类别。 */
  readonly kind: 'pr' | 'issue' | 'action';
  /** 归一化实体状态。 */
  readonly state: string;
  /** 可选关闭原因（如 `'not_planned'`）。 */
  readonly stateReason?: string;
  /** 归一化后的 Lucide 前导图标名称。 */
  readonly icon: string;
  /** 归一化后的行内前导图标色调。 */
  readonly iconTone: InlineLabelIconTone;
  /** 写入 `LinkCardData.badges[0].tone` 的规范卡片色调（确保 `resolvePluginLeadingIconState` 无歧义回推）。 */
  readonly badgeTone: LinkCardToneKind;
  /** 英文状态默认短文案。 */
  readonly defaultTextEn: string;
  /** 中文状态默认短文案。 */
  readonly defaultTextZh: string;
}

/**
 * 实体身份匹配描述，用于跨 URL / `openViewId` / `/pull/`↔`/issues/` 精确匹配。
 */
export interface PluginEntityIdentity {
  /** 规范化后的完整 URL（去锚点、去尾斜杠、小写主机与路径）。 */
  readonly normalizedUrl?: string;
  /** 规范化后的 `openViewId`（小写）。 */
  readonly openViewId?: string;
  /** 规范化后的主机名（存在 URL 时填充，用于跨实例防撞）。 */
  readonly host?: string;
  /** 规范化后的仓库标识 `owner/repo`（小写）。 */
  readonly repoSlug?: string;
  /** PR / Issue 编号（正整数）。 */
  readonly issueOrPrNumber?: number;
  /** 工作流运行编号（正整数）。 */
  readonly actionRunId?: number;
}

/**
 * 实时实体状态同步总线广播事件载荷。
 */
export interface LivePluginEntitySyncEvent {
  /** 生效节点标识列表（支持 `'*'` 广播或去重后的节点 ID 数组）。 */
  readonly hostIds: readonly string[];
  /** 本批次同步的实体状态快照集合。 */
  readonly snapshots: readonly LivePluginEntitySnapshot[];
}

/** 实时实体状态同步监听器签名。 */
export type LivePluginEntitySyncListener = (event: LivePluginEntitySyncEvent) => void;

// ==============================
// 私有正则、身份抽取与语义归一化辅助
// ==============================

const CI_RATIO_VALUE_RE = /^[✓✕◌]\s*\d+\/\d+$/;
const GH_ISSUE_OR_PR_URL_RE =
  /^https?:\/\/([^/]+)\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/(pull|issues)\/([1-9]\d{0,9})(?:\/.*)?$/i;
const GH_ACTION_RUN_URL_RE =
  /^https?:\/\/([^/]+)\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/actions\/runs\/([1-9]\d{0,15})(?:\/.*)?$/i;
const ISSUE_OR_PR_VIEW_ID_RE = /^(?:pr|issue)-([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#([1-9]\d{0,9})$/i;
const ACTION_VIEW_ID_RE = /^(?:action|run)-([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#([1-9]\d{0,15})$/i;
const BOARD_TITLE_PREFIX_RE = /^#\d+\s+(.+)$/;
const BOARD_PLACEHOLDER_LABEL_RE = /^(?:PR|Issue|Action)\s+#\d+$/i;
const BOARD_COMMIT_PLACEHOLDER_RE = /^Commit\s+@[0-9a-f]{4,}$/i;
const CJK_RE = /[\u4e00-\u9fff]/;

const liveEntitySyncListeners = new Set<LivePluginEntitySyncListener>();

function stripUrlFragmentLocal(rawUrl: string): string {
  const hashIdx = rawUrl.indexOf('#');
  return hashIdx >= 0 ? rawUrl.slice(0, hashIdx) : rawUrl;
}

function normalizeToken(raw: string | undefined | null): string {
  if (!raw) return '';
  return raw
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[_\s]+/g, '-');
}

function normalizeUrlForEntityMatch(rawUrl: string | undefined | null): string {
  const clean = stripUrlFragmentLocal(rawUrl ?? '').trim();
  if (!clean) return '';
  try {
    const parsed = new URL(clean);
    const protocol = parsed.protocol.toLowerCase();
    const host = parsed.hostname.toLowerCase();
    const port =
      (protocol === 'https:' && parsed.port === '443') ||
      (protocol === 'http:' && parsed.port === '80')
        ? ''
        : parsed.port;
    const pathname = parsed.pathname.replace(/\/+$/, '').toLowerCase() || '/';
    return `${protocol}//${host}${port ? `:${port}` : ''}${pathname}${parsed.search}`;
  } catch {
    return clean.replace(/\/+$/, '').toLowerCase();
  }
}

/** 检测给定文案是否为看板紧凑 CI 检查比例（如 `✓ 4/4` / `✕ 1/3` / `◌ 2/4`）。 */
export function isBoardCiRatioText(raw: string | undefined | null): boolean {
  const trimmed = (raw ?? '').trim();
  return trimmed !== '' && CI_RATIO_VALUE_RE.test(trimmed);
}

function extractCleanBoardTitle(rawLabel: string | undefined | null): string | undefined {
  const trimmed = (rawLabel ?? '').trim();
  if (!trimmed) return undefined;
  if (BOARD_PLACEHOLDER_LABEL_RE.test(trimmed) || BOARD_COMMIT_PLACEHOLDER_RE.test(trimmed)) {
    return undefined;
  }
  const prefixed = BOARD_TITLE_PREFIX_RE.exec(trimmed);
  if (prefixed && prefixed[1]?.trim()) {
    return prefixed[1].trim();
  }
  return undefined;
}

function normalizeHostIdList(hostIds: string | readonly string[]): readonly string[] {
  const list = typeof hostIds === 'string' ? [hostIds] : hostIds;
  const deduped: string[] = [];
  for (const raw of list) {
    const clean = (raw ?? '').trim();
    if (!clean) continue;
    if (clean === '*') return ['*'];
    if (!deduped.includes(clean)) {
      deduped.push(clean);
    }
  }
  return deduped.length > 0 ? deduped : ['default'];
}

// ==============================
// 导出实体身份解析与匹配工具
// ==============================

/**
 * 从 URL 与/或 `openViewId` 提取归一化实体身份（含跨 `/pull/{n}` ↔ `/issues/{n}` 编号键）。
 */
export function extractPluginEntityIdentity(input: {
  readonly canonicalUrl?: string | null;
  readonly openViewId?: string | null;
}): PluginEntityIdentity {
  const rawUrl = stripUrlFragmentLocal(input.canonicalUrl ?? '').trim();
  const normalizedUrl = rawUrl ? normalizeUrlForEntityMatch(rawUrl) : undefined;
  const rawViewId = (input.openViewId ?? '').trim();
  const openViewId = rawViewId ? rawViewId.toLowerCase() : undefined;

  let host: string | undefined;
  let repoSlug: string | undefined;
  let issueOrPrNumber: number | undefined;
  let actionRunId: number | undefined;

  if (rawUrl) {
    const numMatch = GH_ISSUE_OR_PR_URL_RE.exec(rawUrl);
    if (numMatch) {
      host = numMatch[1]!.toLowerCase();
      repoSlug = numMatch[2]!.toLowerCase();
      issueOrPrNumber = Number.parseInt(numMatch[4]!, 10);
    } else {
      const runMatch = GH_ACTION_RUN_URL_RE.exec(rawUrl);
      if (runMatch) {
        host = runMatch[1]!.toLowerCase();
        repoSlug = runMatch[2]!.toLowerCase();
        actionRunId = Number.parseInt(runMatch[3]!, 10);
      }
    }
  }

  if (rawViewId && (!repoSlug || (!issueOrPrNumber && !actionRunId))) {
    const viewNumMatch = ISSUE_OR_PR_VIEW_ID_RE.exec(rawViewId);
    if (viewNumMatch) {
      repoSlug = repoSlug ?? viewNumMatch[1]!.toLowerCase();
      issueOrPrNumber = issueOrPrNumber ?? Number.parseInt(viewNumMatch[2]!, 10);
    } else {
      const viewRunMatch = ACTION_VIEW_ID_RE.exec(rawViewId);
      if (viewRunMatch) {
        repoSlug = repoSlug ?? viewRunMatch[1]!.toLowerCase();
        actionRunId = actionRunId ?? Number.parseInt(viewRunMatch[2]!, 10);
      }
    }
  }

  return {
    ...(normalizedUrl ? { normalizedUrl } : {}),
    ...(openViewId ? { openViewId } : {}),
    ...(host ? { host } : {}),
    ...(repoSlug ? { repoSlug } : {}),
    ...(issueOrPrNumber ? { issueOrPrNumber } : {}),
    ...(actionRunId ? { actionRunId } : {}),
  };
}

/**
 * 判断两个实体身份是否指向同一远端资源（兼容 `/issues/{n}` ↔ `/pull/{n}` 升格与同仓编号匹配）。
 */
export function doPluginEntityIdentitiesMatch(
  a: PluginEntityIdentity,
  b: PluginEntityIdentity,
): boolean {
  if (a.normalizedUrl && b.normalizedUrl && a.normalizedUrl === b.normalizedUrl) {
    return true;
  }
  if (a.openViewId && b.openViewId && a.openViewId === b.openViewId) {
    return true;
  }
  // 两者都携带主机名时强制要求主机一致，避免自建企业版实例与公有实例编号误撞
  if (a.host && b.host && a.host !== b.host) {
    return false;
  }
  if (
    a.repoSlug &&
    b.repoSlug &&
    a.repoSlug === b.repoSlug &&
    a.issueOrPrNumber !== undefined &&
    b.issueOrPrNumber !== undefined &&
    a.issueOrPrNumber === b.issueOrPrNumber
  ) {
    return true;
  }
  if (
    a.repoSlug &&
    b.repoSlug &&
    a.repoSlug === b.repoSlug &&
    a.actionRunId !== undefined &&
    b.actionRunId !== undefined &&
    a.actionRunId === b.actionRunId
  ) {
    return true;
  }
  return false;
}

/**
 * 判断某目标节点 ID 是否命中本次同步广播的 `hostIds` 集合。
 */
export function doesSyncHostMatch(
  targetHostId: string,
  syncHostIds: readonly string[],
): boolean {
  const cleanTarget = (targetHostId || 'default').trim() || 'default';
  for (const h of syncHostIds) {
    if (h === '*' || h === cleanTarget) {
      return true;
    }
  }
  return false;
}

// ==============================
// 导出状态语义归一化与卡片原位补丁
// ==============================

/**
 * 将看板/SDUI 产出的实时实体快照归一化为无歧义图标、色调与状态描述。
 *
 * @remarks
 * - 优先依据强语义图标名（如 `pr-open`/`pr-merged`/`pr-closed`/`pr-draft`/`issue-not-planned`/`action-failure`），
 *   其次依据 `kind` + `state`（+ `stateReason`）；
 * - 对 Commit 等无状态变换实体返回 `null`，避免覆盖其默认中性外观。
 */
export function normalizeLiveEntityState(
  snapshot: LivePluginEntitySnapshot,
): NormalizedLiveEntityState | null {
  const iconNorm = normalizeToken(snapshot.icon);
  const kindNorm = normalizeToken(snapshot.kind);
  const stateNorm = normalizeToken(snapshot.state);
  const reasonNorm = normalizeToken(snapshot.stateReason);

  // 1. 强语义图标直映射（绝对免疫看板 CI tone 污染）
  switch (iconNorm) {
    case 'pr-open':
      return {
        kind: 'pr',
        state: 'open',
        icon: 'git-pull-request',
        iconTone: 'success',
        badgeTone: 'primary',
        defaultTextEn: 'Open',
        defaultTextZh: '开放中',
      };
    case 'pr-merged':
    case 'git-merge':
      return {
        kind: 'pr',
        state: 'merged',
        icon: 'git-merge',
        iconTone: 'purple',
        badgeTone: 'default',
        defaultTextEn: 'Merged',
        defaultTextZh: '已合并',
      };
    case 'pr-closed':
    case 'git-pull-request-closed':
      return {
        kind: 'pr',
        state: 'closed',
        icon: 'git-pull-request-closed',
        iconTone: 'danger',
        badgeTone: 'destructive',
        defaultTextEn: 'Closed',
        defaultTextZh: '已关闭',
      };
    case 'pr-draft':
    case 'git-pull-request-draft':
      return {
        kind: 'pr',
        state: 'draft',
        icon: 'git-pull-request-draft',
        iconTone: 'muted',
        badgeTone: 'muted',
        defaultTextEn: 'Draft',
        defaultTextZh: '草稿',
      };
    case 'issue-open':
      return {
        kind: 'issue',
        state: 'open',
        icon: 'circle-dot',
        iconTone: 'success',
        badgeTone: 'primary',
        defaultTextEn: 'Open',
        defaultTextZh: '开放中',
      };
    case 'issue-closed':
    case 'circle-check':
      return {
        kind: 'issue',
        state: 'closed',
        icon: 'circle-check',
        iconTone: 'purple',
        badgeTone: 'default',
        defaultTextEn: 'Closed',
        defaultTextZh: '已关闭',
      };
    case 'issue-not-planned':
    case 'circle-slash':
      return {
        kind: 'issue',
        state: 'closed',
        stateReason: 'not_planned',
        icon: 'circle-slash',
        iconTone: 'muted',
        badgeTone: 'muted',
        defaultTextEn: 'Not Planned',
        defaultTextZh: '不计划处理',
      };
    case 'action-success':
    case 'action-pass':
      return {
        kind: 'action',
        state: 'success',
        icon: 'check-circle-2',
        iconTone: 'success',
        badgeTone: 'primary',
        defaultTextEn: 'Passed',
        defaultTextZh: '通过',
      };
    case 'action-failure':
    case 'action-fail':
    case 'x-circle':
      return {
        kind: 'action',
        state: 'failure',
        icon: 'x-circle',
        iconTone: 'danger',
        badgeTone: 'destructive',
        defaultTextEn: 'Failed',
        defaultTextZh: '失败',
      };
    case 'action-running':
    case 'action-pending':
    case 'action-queued':
    case 'loader-2':
      return {
        kind: 'action',
        state: 'running',
        icon: 'loader-2',
        iconTone: 'amber',
        badgeTone: 'amber',
        defaultTextEn: 'Running',
        defaultTextZh: '运行中',
      };
    case 'action-cancelled':
    case 'action-skipped':
    case 'minus-circle':
      return {
        kind: 'action',
        state: 'cancelled',
        icon: 'minus-circle',
        iconTone: 'muted',
        badgeTone: 'muted',
        defaultTextEn: 'Cancelled',
        defaultTextZh: '已取消',
      };
    default:
      break;
  }

  // 2. 依据实体类别 + 状态（及关闭原因）归一化
  const urlLower = (snapshot.canonicalUrl ?? '').toLowerCase();
  const viewLower = (snapshot.openViewId ?? '').toLowerCase();
  const inferredKind: 'pr' | 'issue' | 'action' | '' =
    kindNorm === 'pr' || kindNorm === 'pull-request' || kindNorm === 'pull'
      ? 'pr'
      : kindNorm === 'issue'
        ? 'issue'
        : kindNorm === 'action' || kindNorm === 'run' || kindNorm === 'workflow-run'
          ? 'action'
          : iconNorm === 'git-pull-request' ||
              viewLower.startsWith('pr-') ||
              /\/pull\/\d+/i.test(urlLower)
            ? 'pr'
            : iconNorm === 'circle-dot' ||
                viewLower.startsWith('issue-') ||
                /\/issues\/\d+/i.test(urlLower)
              ? 'issue'
              : iconNorm === 'play' ||
                  iconNorm === 'check-circle-2' ||
                  viewLower.startsWith('action-') ||
                  viewLower.startsWith('run-') ||
                  /\/actions\/runs\/\d+/i.test(urlLower)
                ? 'action'
                : '';

  if (inferredKind === 'pr') {
    if (stateNorm === 'merged') {
      return {
        kind: 'pr',
        state: 'merged',
        icon: 'git-merge',
        iconTone: 'purple',
        badgeTone: 'default',
        defaultTextEn: 'Merged',
        defaultTextZh: '已合并',
      };
    }
    if (stateNorm === 'closed') {
      return {
        kind: 'pr',
        state: 'closed',
        icon: 'git-pull-request-closed',
        iconTone: 'danger',
        badgeTone: 'destructive',
        defaultTextEn: 'Closed',
        defaultTextZh: '已关闭',
      };
    }
    if (stateNorm === 'draft') {
      return {
        kind: 'pr',
        state: 'draft',
        icon: 'git-pull-request-draft',
        iconTone: 'muted',
        badgeTone: 'muted',
        defaultTextEn: 'Draft',
        defaultTextZh: '草稿',
      };
    }
    if (stateNorm === 'open') {
      return {
        kind: 'pr',
        state: 'open',
        icon: 'git-pull-request',
        iconTone: 'success',
        badgeTone: 'primary',
        defaultTextEn: 'Open',
        defaultTextZh: '开放中',
      };
    }
  }

  if (inferredKind === 'issue') {
    if (stateNorm === 'closed' || stateNorm === 'completed') {
      if (reasonNorm === 'not-planned' || reasonNorm === 'duplicate') {
        return {
          kind: 'issue',
          state: 'closed',
          stateReason: 'not_planned',
          icon: 'circle-slash',
          iconTone: 'muted',
          badgeTone: 'muted',
          defaultTextEn: 'Not Planned',
          defaultTextZh: '不计划处理',
        };
      }
      return {
        kind: 'issue',
        state: 'closed',
        icon: 'circle-check',
        iconTone: 'purple',
        badgeTone: 'default',
        defaultTextEn: 'Closed',
        defaultTextZh: '已关闭',
      };
    }
    if (stateNorm === 'open') {
      return {
        kind: 'issue',
        state: 'open',
        icon: 'circle-dot',
        iconTone: 'success',
        badgeTone: 'primary',
        defaultTextEn: 'Open',
        defaultTextZh: '开放中',
      };
    }
  }

  if (inferredKind === 'action') {
    if (stateNorm === 'success' || stateNorm === 'passed' || stateNorm === 'pass') {
      return {
        kind: 'action',
        state: 'success',
        icon: 'check-circle-2',
        iconTone: 'success',
        badgeTone: 'primary',
        defaultTextEn: 'Passed',
        defaultTextZh: '通过',
      };
    }
    if (
      stateNorm === 'failure' ||
      stateNorm === 'failed' ||
      stateNorm === 'fail' ||
      stateNorm === 'timed-out' ||
      stateNorm === 'startup-failure' ||
      stateNorm === 'action-required'
    ) {
      return {
        kind: 'action',
        state: 'failure',
        icon: 'x-circle',
        iconTone: 'danger',
        badgeTone: 'destructive',
        defaultTextEn: 'Failed',
        defaultTextZh: '失败',
      };
    }
    if (
      stateNorm === 'cancelled' ||
      stateNorm === 'canceled' ||
      stateNorm === 'skipped' ||
      stateNorm === 'neutral'
    ) {
      return {
        kind: 'action',
        state: 'cancelled',
        icon: 'minus-circle',
        iconTone: 'muted',
        badgeTone: 'muted',
        defaultTextEn: 'Cancelled',
        defaultTextZh: '已取消',
      };
    }
    if (
      stateNorm === 'running' ||
      stateNorm === 'in-progress' ||
      stateNorm === 'queued' ||
      stateNorm === 'pending' ||
      stateNorm === 'waiting' ||
      stateNorm === 'requested'
    ) {
      return {
        kind: 'action',
        state: 'running',
        icon: 'loader-2',
        iconTone: 'amber',
        badgeTone: 'amber',
        defaultTextEn: 'Running',
        defaultTextZh: '运行中',
      };
    }
  }

  return null;
}

/**
 * 将看板状态列表转换为可广播的实时实体状态快照列表。
 *
 * @remarks
 * - 自动过滤 `ambient` 环境汇总项与无实体目标的占位项；
 * - 严格忽略 `item.value` 为 CI 检查比例时的文案及 `item.tone`（避免 CI 失败红标误覆写 Open PR 状态）。
 */
export function buildLiveSnapshotsFromBoardItems(
  items: readonly PluginBoardStatusItemDto[],
): LivePluginEntitySnapshot[] {
  const out: LivePluginEntitySnapshot[] = [];
  for (const item of items) {
    if (!item || item.trackSource === 'ambient') continue;
    const canonicalUrl = (item.canonicalUrl ?? '').trim();
    const openViewId = (item.openViewId ?? '').trim();
    if (!canonicalUrl && (!openViewId || openViewId === 'main')) continue;

    const cleanIcon = (item.icon ?? '').trim();
    const cleanValue = (item.value ?? '').trim();
    const isCiValue = isBoardCiRatioText(cleanValue);
    const cleanTitle = extractCleanBoardTitle(item.label);

    const snapshot: LivePluginEntitySnapshot = {
      ...(item.pluginId?.trim() ? { pluginId: item.pluginId.trim() } : {}),
      ...(canonicalUrl ? { canonicalUrl } : {}),
      ...(openViewId ? { openViewId } : {}),
      ...(cleanIcon ? { icon: cleanIcon } : {}),
      ...(!isCiValue && cleanValue ? { stateLabel: cleanValue } : {}),
      ...(!isCiValue && item.tone ? { tone: item.tone } : {}),
      ...(cleanTitle ? { title: cleanTitle } : {}),
      ...(item.lifecycle ? { lifecycle: item.lifecycle } : {}),
    };

    if (normalizeLiveEntityState(snapshot)) {
      out.push(snapshot);
    }
  }
  return out;
}

/**
 * 使用实时实体状态快照不可变修补 {@link LinkCardData}，仅在实际字段变更时返回新对象。
 */
export function patchLinkCardWithLiveSnapshot(
  card: LinkCardData,
  snapshot: LivePluginEntitySnapshot,
): { readonly card: LinkCardData; readonly changed: boolean } {
  const normalized = normalizeLiveEntityState(snapshot);
  if (!normalized) {
    return { card, changed: false };
  }

  let changed = false;
  const prevFirstBadge = card.badges[0];
  const prevBadgeIconNorm = normalizeToken(prevFirstBadge?.icon);
  const stateVisuallyChanged =
    !prevFirstBadge ||
    prevBadgeIconNorm !== normalized.icon ||
    prevFirstBadge.tone !== normalized.badgeTone;

  const rawStateLabel = (snapshot.stateLabel ?? '').trim();
  const explicitLabel = rawStateLabel && !isBoardCiRatioText(rawStateLabel) ? rawStateLabel : '';
  const preferZh = CJK_RE.test(prevFirstBadge?.text ?? '');
  const fallbackStateText = preferZh ? normalized.defaultTextZh : normalized.defaultTextEn;

  const nextBadgeText = explicitLabel
    ? explicitLabel
    : stateVisuallyChanged || !prevFirstBadge?.text
      ? fallbackStateText
      : prevFirstBadge.text;

  const nextFirstBadge: LinkCardBadgeData = {
    text: nextBadgeText,
    tone: normalized.badgeTone,
    icon: normalized.icon,
  };

  let nextBadges = card.badges;
  if (
    !prevFirstBadge ||
    prevFirstBadge.text !== nextFirstBadge.text ||
    prevFirstBadge.tone !== nextFirstBadge.tone ||
    prevFirstBadge.icon !== nextFirstBadge.icon
  ) {
    nextBadges = [nextFirstBadge, ...card.badges.slice(1)];
    changed = true;
  }

  let nextTitle = card.title;
  const incomingTitle = (snapshot.title ?? '').trim();
  if (incomingTitle && incomingTitle !== card.title) {
    nextTitle = incomingTitle;
    changed = true;
  }

  let nextCanonicalUrl = card.canonicalUrl;
  const incomingUrl = stripUrlFragmentLocal(snapshot.canonicalUrl ?? '').trim();
  if (
    incomingUrl &&
    (!card.canonicalUrl ||
      (normalized.kind === 'pr' &&
        /\/issues\/\d+/i.test(card.canonicalUrl) &&
        /\/pull\/\d+/i.test(incomingUrl)))
  ) {
    if (incomingUrl !== card.canonicalUrl) {
      nextCanonicalUrl = incomingUrl;
      changed = true;
    }
  }

  let nextOpenViewId = card.openViewId;
  const incomingViewId = (snapshot.openViewId ?? '').trim();
  if (
    incomingViewId &&
    (!card.openViewId ||
      (normalized.kind === 'pr' &&
        /^issue-/i.test(card.openViewId) &&
        /^pr-/i.test(incomingViewId)))
  ) {
    if (incomingViewId !== card.openViewId) {
      nextOpenViewId = incomingViewId;
      changed = true;
    }
  }

  if (!changed) {
    return { card, changed: false };
  }

  return {
    card: {
      ...card,
      title: nextTitle,
      badges: nextBadges,
      ...(nextCanonicalUrl ? { canonicalUrl: nextCanonicalUrl } : {}),
      ...(nextOpenViewId ? { openViewId: nextOpenViewId } : {}),
    },
    changed: true,
  };
}

// ==============================
// 导出实时实体同步总线订阅与广播接口
// ==============================

/**
 * 订阅全局插件实体实时状态更新（供 `linkPreviewCache`、`BareRepoRefChip` 与 `SduiEntityRefProvider` 接入）。
 *
 * @param listener - 收到批量实体状态快照时触发的回调函数
 * @returns 幂等的取消订阅函数
 */
export function subscribeLivePluginEntitySnapshots(
  listener: LivePluginEntitySyncListener,
): () => void {
  liveEntitySyncListeners.add(listener);
  return () => {
    liveEntitySyncListeners.delete(listener);
  };
}

/**
 * 向所有已订阅的行内缓存与引用组件广播一批最新实体状态快照（0ms 原位修补，零额外 RPC）。
 *
 * @param hostIds - 目标节点标识（单节点 ID、等价节点 ID 列表或 `'*'`）
 * @param snapshots - 最新实体状态快照列表
 */
export function emitLivePluginEntitySnapshots(
  hostIds: string | readonly string[],
  snapshots: readonly LivePluginEntitySnapshot[],
): void {
  if (!snapshots || snapshots.length === 0) return;
  const normalizedHosts = normalizeHostIdList(hostIds);
  const event: LivePluginEntitySyncEvent = {
    hostIds: normalizedHosts,
    snapshots,
  };
  for (const listener of Array.from(liveEntitySyncListeners)) {
    try {
      listener(event);
    } catch {
      // 隔离单个订阅方异常，确保其余内联缓存与胶囊同步不受阻断
    }
  }
}
