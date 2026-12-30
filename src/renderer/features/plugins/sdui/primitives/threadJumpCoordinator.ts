/**
 * `[Renderer]` GitHub / 插件讨论流精准定位协调器（评论 `#issuecomment-*`、审阅 `#pullrequestreview-*`、
 * 代码行级批注 `#discussion_r*` / `#r*` 与时间线事件 `#event-*`）。
 *
 * @remarks
 * 解决从对话链接、行内短代码或讨论正文中点击携带评论/审查锚点的 URL 时，详情 Sheet 尚未挂载、
 * 停留在「变更/检查」子标签页或讨论切片尚未完成异步水合导致的跳转丢失问题：
 * - 同时按规范化 `viewId` 与跨类型实体键（`owner/repo#number`，兼容 `/issues/969` 实际为 PR 升格为 `pr-...#969`）索引；
 * - 带 20s TTL 自动过期与单次消费清理，防止陈旧跳转在后续视图误触发。
 */

// ==============================
// 导出事件名、锚点解析与待定位队列契约
// ==============================

/** 向左侧讨论流发送楼层平滑定位信号的自定义事件名。 */
export const SDUI_THREAD_JUMP_EVENT = 'verdor:sdui-thread-jump';

/** 解析出的讨论流锚点类别。 */
export type ParsedThreadAnchorKind = 'comment' | 'review' | 'inline_comment' | 'event' | 'root';

/** 从 URL `#fragment` 或引用后缀解析出的结构化讨论锚点。 */
export interface ParsedThreadUrlAnchor {
  /** 归一化锚点 ID（例如 `'8212821909'`、`'review-302'`、`'inline-comment-7001'`、`'root'`）。 */
  readonly anchorId: string;
  /** 原始不带 `#` 的 fragment 字符串，用于按 `entry.url` / `ic.url` 精确后缀兜底匹配。 */
  readonly rawFragment: string;
  /** 锚点语义类别。 */
  readonly kind: ParsedThreadAnchorKind;
  /** 可选提取出的数字 ID（评论/审阅/批注/事件数据库 ID）。 */
  readonly numericId?: string;
}

/** {@link SDUI_THREAD_JUMP_EVENT} 事件载荷（兼容右侧目录仅传 `{ anchorId, viewId }`）。 */
export interface SduiThreadJumpEventDetail {
  /** 目标楼层锚点 ID（`'root'` 表示主楼，其余为评论、审阅、行内批注或状态流节点 ID）。 */
  readonly anchorId: string;
  /** 发起跳转的规范化视图 ID（去除 `:rail` 后缀），防止双栏串扰。 */
  readonly viewId?: string;
  /** 可选原始 URL fragment（不带 `#`），用于兜底匹配 `entry.url` / `inlineComments[].url`。 */
  readonly rawFragment?: string;
  /** 可选锚点类别。 */
  readonly kind?: ParsedThreadAnchorKind;
  /** 可选数字数据库 ID。 */
  readonly numericId?: string;
}

/** 队列中等待详情挂载或切片水合完成后执行的待定位跳转记录。 */
export interface PendingSduiThreadJump extends SduiThreadJumpEventDetail {
  readonly seq: number;
  readonly normalizedViewId: string;
  readonly entityKey: string;
  readonly createdAt: number;
}

/** 解析出的 GitHub（或自建 GHE）PR / Issue 链接及可选评论/审查锚点。 */
export interface ParsedGitHubEntityUrl {
  readonly repo: string;
  readonly number: number;
  readonly entityKind: 'pr' | 'issue';
  readonly openViewId: string;
  readonly anchor: ParsedThreadUrlAnchor | null;
}

// ==============================
// 私有常量、正则与内存待跳表
// ==============================

const PENDING_JUMP_TTL_MS = 20_000;
const ENTITY_KEY_RE = /^(?:pr|issue)-([^#]+#[1-9]\d*)(?::rail)?$/i;
const GITHUB_ENTITY_URL_RE =
  /^https?:\/\/[^/?#]+\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/(issues|pull)\/([1-9]\d*)(?:\/(?:files|changes|commits|checks))?(?:\/)?(?:\?[^#]*)?(?:#([A-Za-z0-9_-]+))?$/i;

let jumpSeq = 0;
const pendingJumpsByViewKey = new Map<string, PendingSduiThreadJump>();
const pendingJumpsByEntityKey = new Map<string, PendingSduiThreadJump>();

function pruneExpiredJumps(now = Date.now()): void {
  for (const [k, v] of pendingJumpsByViewKey.entries()) {
    if (now - v.createdAt > PENDING_JUMP_TTL_MS) {
      pendingJumpsByViewKey.delete(k);
    }
  }
  for (const [k, v] of pendingJumpsByEntityKey.entries()) {
    if (now - v.createdAt > PENDING_JUMP_TTL_MS) {
      pendingJumpsByEntityKey.delete(k);
    }
  }
}

// ==============================
// 导出规范化、解析与待定位队列函数
// ==============================

/** 规范化视图 ID（去除 `:rail` 后缀并裁剪空白）。 */
export function normalizeJumpViewId(viewId?: string | null): string {
  const trimmed = (viewId ?? '').trim();
  if (!trimmed) return '';
  return trimmed.endsWith(':rail') ? trimmed.slice(0, -5) : trimmed;
}

/** 提取 `pr-owner/repo#969` 或 `issue-owner/repo#969` 的跨类型实体键 `owner/repo#969`（小写）。 */
export function extractJumpEntityKey(viewId?: string | null): string {
  const norm = normalizeJumpViewId(viewId);
  if (!norm) return '';
  const m = ENTITY_KEY_RE.exec(norm);
  return m ? m[1]!.toLowerCase() : '';
}

/** 判断跳转目标 `targetViewId` 是否命中当前视图 `currentViewId`（兼容 `issue-` 自动升格为 `pr-`）。 */
export function isMatchingJumpView(
  targetViewId: string | undefined | null,
  currentViewId: string | undefined | null,
): boolean {
  const targetNorm = normalizeJumpViewId(targetViewId);
  const currentNorm = normalizeJumpViewId(currentViewId);
  if (!targetNorm || !currentNorm) return true;
  if (targetNorm.toLowerCase() === currentNorm.toLowerCase()) return true;
  const targetEntity = extractJumpEntityKey(targetNorm);
  const currentEntity = extractJumpEntityKey(currentNorm);
  return Boolean(targetEntity && currentEntity && targetEntity === currentEntity);
}

/**
 * 将不带 `#` 的 GitHub / 通用讨论 fragment 解析为结构化锚点。
 *
 * @example
 * - `issuecomment-8212821909` -> `{ anchorId: '8212821909', kind: 'comment', numericId: '8212821909' }`
 * - `pullrequestreview-302`   -> `{ anchorId: 'review-302', kind: 'review', numericId: '302' }`
 * - `discussion_r7001`        -> `{ anchorId: 'inline-comment-7001', kind: 'inline_comment', numericId: '7001' }`
 */
export function parseThreadAnchorFromFragment(
  rawFragment: string | undefined | null,
): ParsedThreadUrlAnchor | null {
  const clean = (rawFragment ?? '').trim().replace(/^#/, '');
  if (!clean) return null;

  const issueCommentMatch = /^issuecomment-(\d+)$/i.exec(clean);
  if (issueCommentMatch) {
    const id = issueCommentMatch[1]!;
    return { anchorId: id, rawFragment: clean, kind: 'comment', numericId: id };
  }

  const reviewMatch = /^(?:pullrequestreview|review)-(\d+)$/i.exec(clean);
  if (reviewMatch) {
    const id = reviewMatch[1]!;
    return { anchorId: `review-${id}`, rawFragment: clean, kind: 'review', numericId: id };
  }

  const inlineMatch = /^(?:discussion_r|r)(\d+)$/i.exec(clean);
  if (inlineMatch) {
    const id = inlineMatch[1]!;
    return {
      anchorId: `inline-comment-${id}`,
      rawFragment: clean,
      kind: 'inline_comment',
      numericId: id,
    };
  }

  const eventMatch = /^event-(\d+)$/i.exec(clean);
  if (eventMatch) {
    const id = eventMatch[1]!;
    return { anchorId: `event-${id}`, rawFragment: clean, kind: 'event', numericId: id };
  }

  if (/^(?:issue|pullrequest)-\d+$/i.test(clean) || /^top$/i.test(clean)) {
    return { anchorId: 'root', rawFragment: clean, kind: 'root' };
  }

  return null;
}

/** 从完整 URL 提取携带的评论/审阅/行内批注/事件锚点。 */
export function parseThreadAnchorFromUrl(
  rawUrl: string | undefined | null,
): ParsedThreadUrlAnchor | null {
  const trimmed = (rawUrl ?? '').trim();
  const hashIdx = trimmed.indexOf('#');
  if (hashIdx < 0) return null;
  const fragment = trimmed.slice(hashIdx + 1).trim();
  if (!fragment) return null;
  return parseThreadAnchorFromFragment(fragment);
}

/** 解析 GitHub / GHE 的 PR 或 Issue 链接（可携带 `#issuecomment-*` / `#pullrequestreview-*` / `#discussion_r*`）。 */
export function parseGitHubEntityUrlWithAnchor(
  rawUrl: string | undefined | null,
): ParsedGitHubEntityUrl | null {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return null;
  const m = GITHUB_ENTITY_URL_RE.exec(trimmed);
  if (!m) return null;
  const repo = `${m[1]!}/${m[2]!}`;
  const seg = m[3]!.toLowerCase();
  const number = Number.parseInt(m[4]!, 10);
  if (!Number.isFinite(number) || number <= 0) return null;
  const anchor = m[5] ? parseThreadAnchorFromFragment(m[5]) : null;
  // 行级批注（#discussion_r* / #r*）与审阅卡片（#pullrequestreview-*）仅可能属于 PR，直接按 PR 视图路由
  const isPrOnlyAnchor = anchor?.kind === 'review' || anchor?.kind === 'inline_comment';
  const entityKind: 'pr' | 'issue' = seg === 'pull' || isPrOnlyAnchor ? 'pr' : 'issue';
  const openViewId = `${entityKind === 'pr' ? 'pr' : 'issue'}-${repo}#${number}`;
  return { repo, number, entityKind, openViewId, anchor };
}

/** 判断目标 URL 字符串尾部是否携带指定 fragment（忽略大小写）。 */
export function urlMatchesThreadFragment(
  rawUrl: string | undefined | null,
  rawFragment: string | undefined | null,
): boolean {
  const cleanUrl = (rawUrl ?? '').trim();
  const cleanFrag = (rawFragment ?? '').trim().replace(/^#/, '');
  if (!cleanUrl || !cleanFrag) return false;
  const hashIdx = cleanUrl.lastIndexOf('#');
  if (hashIdx < 0) return false;
  return cleanUrl.slice(hashIdx + 1).trim().toLowerCase() === cleanFrag.toLowerCase();
}

/**
 * 登记一条带 TTL 的跨组件待定位跳转，并立即通过 `SDUI_THREAD_JUMP_EVENT` 通知已挂载的视图与讨论流。
 */
export function scheduleSduiThreadJump(detail: SduiThreadJumpEventDetail): PendingSduiThreadJump | null {
  const anchorId = (detail.anchorId ?? '').trim();
  if (!anchorId) return null;

  pruneExpiredJumps();
  const normalizedViewId = normalizeJumpViewId(detail.viewId);
  const entityKey = extractJumpEntityKey(normalizedViewId);
  const pending: PendingSduiThreadJump = {
    ...detail,
    anchorId,
    ...(normalizedViewId ? { viewId: normalizedViewId } : {}),
    seq: ++jumpSeq,
    normalizedViewId,
    entityKey,
    createdAt: Date.now(),
  };

  if (normalizedViewId) {
    pendingJumpsByViewKey.set(normalizedViewId.toLowerCase(), pending);
  }
  if (entityKey) {
    pendingJumpsByEntityKey.set(entityKey, pending);
  }

  if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<SduiThreadJumpEventDetail>(SDUI_THREAD_JUMP_EVENT, {
        detail: {
          anchorId: pending.anchorId,
          ...(normalizedViewId ? { viewId: normalizedViewId } : {}),
          ...(pending.rawFragment ? { rawFragment: pending.rawFragment } : {}),
          ...(pending.kind ? { kind: pending.kind } : {}),
          ...(pending.numericId ? { numericId: pending.numericId } : {}),
        },
      }),
    );
  }

  return pending;
}

/** 查询当前视图是否存在尚未消费的待定位跳转（兼容 `issue-` / `pr-` 实体键对齐）。 */
export function peekPendingSduiThreadJump(
  currentViewId?: string | null,
): PendingSduiThreadJump | null {
  pruneExpiredJumps();
  const norm = normalizeJumpViewId(currentViewId);
  if (!norm) return null;
  const direct = pendingJumpsByViewKey.get(norm.toLowerCase());
  const entityKey = extractJumpEntityKey(norm);
  const byEntity = entityKey ? pendingJumpsByEntityKey.get(entityKey) : undefined;
  if (direct && byEntity) {
    return direct.seq >= byEntity.seq ? direct : byEntity;
  }
  return direct ?? byEntity ?? null;
}

/** 消费已成功滚动落位的待定位跳转，避免后续重渲染重复滚动。 */
export function consumePendingSduiThreadJump(seq: number): void {
  for (const [k, v] of pendingJumpsByViewKey.entries()) {
    if (v.seq === seq) pendingJumpsByViewKey.delete(k);
  }
  for (const [k, v] of pendingJumpsByEntityKey.entries()) {
    if (v.seq === seq) pendingJumpsByEntityKey.delete(k);
  }
}

/** 仅供单元测试清空内存待定位跳转表。 */
export function clearPendingSduiThreadJumpsForTests(): void {
  pendingJumpsByViewKey.clear();
  pendingJumpsByEntityKey.clear();
  jumpSeq = 0;
}
