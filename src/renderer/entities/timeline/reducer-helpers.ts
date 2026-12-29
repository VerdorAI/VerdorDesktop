/**
 * `[Renderer]` 会话时间线归约器基础时间/序号工具与回合状态辅助模块。
 *
 * @remarks
 * 对外公开 {@link parseTimestamp}、{@link compareSeq} 与 {@link flattenTurns} 三个纯函数，
 * 并为同域 `reducer-turns` 与 `reducer` 提供 `@internal` 状态归并辅助方法，
 * 严格保持 `committedTurns` 引用稳定性以配合上层 `React.memo` 渲染优化。
 */

import { rendererI18n } from '@/i18n';
import {
  isOptimisticTurnId,
  tChat,
  type ContextBreakdownMode,
  type ContextBreakdownSubItemSummary,
  type ContextCategoryBreakdownSummary,
  type ContextCategoryKey,
  type ContextCompositionSummary,
  type ContextToolLoadMode,
  type ContextWindowSummary,
  type RepoContext,
  type SessionUsageSummary,
  type SessionViewState,
  type TimelineItem,
  type TimelineTurn,
  type TimelineTurnStatus,
  type ToolCallTimelineItem,
} from './types';

// ==============================
// 公开时间解析、BigInt 序号比较与回合扁平化
// ==============================

/**
 * 解析服务端字符串或数字格式的 Unix 毫秒时间戳。
 *
 * @param raw - 服务端 Proto 字段中的时间戳（字符串、数字或 `undefined`）
 * @returns 有效的正整数毫秒时间戳；无效或 `<= 0` 时回退为当前时间 `Date.now()`
 */
export function parseTimestamp(raw: string | number | undefined): number {
  const num = typeof raw === 'number' ? raw : Number.parseInt(raw || '0', 10);
  return Number.isFinite(num) && num > 0 ? num : Date.now();
}

/**
 * 使用 `BigInt` 精确比较两条会话事件序号字符串的先后顺序。
 *
 * @remarks
 * 避免 64 位 Proto `uint64` 序号转为 JS `Number` 后出现精度丢失，或直接字符串字典序比较时
 * `'10' < '2'` 的排序错误；非法数字字符串按 `0n` 兜底处理。
 *
 * @param a - 左侧序号字符串
 * @param b - 右侧序号字符串
 * @returns 当 `a < b` 返回 `-1`，`a > b` 返回 `1`，相等返回 `0`
 *
 * @example
 * ```ts
 * compareSeq('2', '10'); // -1
 * compareSeq('10', '10'); // 0
 * ```
 */
export function compareSeq(a: string, b: string): number {
  let ba = 0n;
  let bb = 0n;
  try {
    ba = BigInt(a || '0');
  } catch {
    ba = 0n;
  }
  try {
    bb = BigInt(b || '0');
  } catch {
    bb = 0n;
  }
  if (ba < bb) return -1;
  if (ba > bb) return 1;
  return 0;
}

/**
 * 将历史已冻结回合列表与当前活跃回合扁平化为一维 {@link TimelineItem} 数组。
 *
 * @param committedTurns - 已落盘的不可变历史回合列表
 * @param activeTurn - 当前正在流式接收增量帧的活跃回合；无活跃回合时为 `null`
 * @returns 按时间顺序拼接的一维时间线条目数组，供虚拟列表与向后兼容选择器消费
 */
export function flattenTurns(
  committedTurns: readonly TimelineTurn[],
  activeTurn: TimelineTurn | null,
): TimelineItem[] {
  const result: TimelineItem[] = [];
  for (const turn of committedTurns) {
    for (const item of turn.items) {
      result.push(item);
    }
  }
  if (activeTurn) {
    for (const item of activeTurn.items) {
      result.push(item);
    }
  }
  return result;
}

// ==============================
// 内部回合管理与上下文派生辅助（@internal）
// ==============================

/** 流式工具输出单条上限（512 KB 字符数，BUG 0200）。 */
export const MAX_STREAMING_TOOL_OUTPUT_CHARS = 512 * 1024;
/** 流式工具输出头尾保留策略中的头部字符配额（128 KB）。 */
export const STREAMING_TOOL_OUTPUT_HEAD_CHARS = 128 * 1024;
/** 流式工具输出头尾保留策略中的尾部字符配额（384 KB）。 */
export const STREAMING_TOOL_OUTPUT_TAIL_CHARS = 384 * 1024;

function safeSliceHead(str: string, maxLen: number): string {
  if (maxLen <= 0) return '';
  if (str.length <= maxLen) return str;
  let end = maxLen;
  const lastCode = str.charCodeAt(end - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    end -= 1;
  }
  return str.slice(0, end);
}

function safeSliceTail(str: string, maxLen: number): string {
  if (maxLen <= 0) return '';
  if (str.length <= maxLen) return str;
  let start = str.length - maxLen;
  const firstCode = str.charCodeAt(start);
  if (firstCode >= 0xdc00 && firstCode <= 0xdfff) {
    start += 1;
  }
  return str.slice(start);
}

function collectTruncationSeparators(activeSep: string): readonly string[] {
  const candidates = [activeSep];
  for (const lng of ['zh-CN', 'en-US'] as const) {
    const localized = String(rendererI18n.t('timeline.toolOutputTruncated', { ns: 'chat', lng }));
    if (localized) {
      const sep = `\n${localized}\n`;
      if (!candidates.includes(sep)) {
        candidates.push(sep);
      }
    }
  }
  return candidates;
}

function findExistingTruncationSeparator(
  current: string,
  candidates: readonly string[],
): { readonly index: number; readonly length: number } | null {
  const headCheckOffsets = [STREAMING_TOOL_OUTPUT_HEAD_CHARS, STREAMING_TOOL_OUTPUT_HEAD_CHARS - 1];
  for (const sep of candidates) {
    for (const offset of headCheckOffsets) {
      if (offset >= 0 && current.startsWith(sep, offset)) {
        return { index: offset, length: sep.length };
      }
    }
  }
  for (const sep of candidates) {
    const idx = current.indexOf(sep);
    if (idx >= 0 && idx <= STREAMING_TOOL_OUTPUT_HEAD_CHARS) {
      return { index: idx, length: sep.length };
    }
  }
  return null;
}

/**
 * 向流式工具输出追加增量片段并按 512 KB 上限执行 UTF-16 代理对安全的头尾截断（`BUG 0200`），
 * 保证截断提示语只出现一次、永不被吃进头尾区间且永不劈开 Emoji 等非 BMP 字符。
 *
 * @internal
 * @param current - 当前已累积的输出文本
 * @param delta - 本帧增量输出文本
 * @returns 追加并按上限约束后的输出文本
 */
export function appendBoundedToolOutput(current: string, delta: string): string {
  if (!delta) return current;
  if (current.length + delta.length <= MAX_STREAMING_TOOL_OUTPUT_CHARS) {
    return current + delta;
  }

  const notice = tChat('timeline.toolOutputTruncated');
  const sep = `\n${notice}\n`;
  const maxHeadLen = Math.min(
    STREAMING_TOOL_OUTPUT_HEAD_CHARS,
    Math.max(0, MAX_STREAMING_TOOL_OUTPUT_CHARS - sep.length),
  );
  const existing = findExistingTruncationSeparator(current, collectTruncationSeparators(sep));

  if (existing !== null) {
    const head = safeSliceHead(current.slice(0, existing.index), maxHeadLen);
    const tailBudget = Math.max(0, MAX_STREAMING_TOOL_OUTPUT_CHARS - head.length - sep.length);
    const prevTail = current.slice(existing.index + existing.length);
    const nextTail =
      delta.length >= tailBudget
        ? safeSliceTail(delta, tailBudget)
        : safeSliceTail(prevTail + delta, tailBudget);
    return `${head}${sep}${nextTail}`;
  }

  const combined = current + delta;
  const head = safeSliceHead(combined, maxHeadLen);
  const tailBudget = Math.max(0, MAX_STREAMING_TOOL_OUTPUT_CHARS - head.length - sep.length);
  const tail = safeSliceTail(combined, tailBudget);
  return `${head}${sep}${tail}`;
}

/**
 * 将 Proto 协议的回合状态字符串映射为渲染层 {@link TimelineTurnStatus}。
 *
 * @internal
 * @param status - 服务端原始 `TurnStatus` 枚举字符串
 * @returns 归一化后的回合状态（未知或已完成态统一归为 `'completed'`）
 */
export function mapProtoTurnStatus(status: string | undefined): TimelineTurnStatus {
  switch (status) {
    case 'TURN_STATUS_RUNNING':
      return 'running';
    case 'TURN_STATUS_ABORTED':
      return 'aborted';
    case 'TURN_STATUS_FAILED':
      return 'failed';
    default:
      return 'completed';
  }
}

/**
 * 根据工具调用提取到的 Git 事件增量更新当前活跃仓库与分支上下文。
 *
 * @internal
 * @param prev - 更新前的仓库上下文
 * @param toolItem - 刚生成或更新的工具调用条目
 * @returns 更新后的 {@link RepoContext}；未涉及仓库变化时原样返回 `prev`
 */
export function deriveNextRepoContext(
  prev: RepoContext | null,
  toolItem: ToolCallTimelineItem,
): RepoContext | null {
  const git = toolItem.gitEvent;
  if (!git) return prev;
  if (git.kind === 'git_switch_repo') {
    return {
      repo: git.switchRepo.toRepo,
      ...(git.switchRepo.toBranch ? { branch: git.switchRepo.toBranch } : {}),
      ...(git.switchRepo.worktreePath ? { worktreePath: git.switchRepo.worktreePath } : {}),
    };
  }
  if (git.kind === 'git_commit' && (git.commit.repo || git.commit.branch)) {
    return {
      repo: git.commit.repo || prev?.repo || '',
      branch: git.commit.branch || prev?.branch,
      worktreePath: prev?.worktreePath,
    };
  }
  return prev;
}

/**
 * 将服务端 Proto 用量载荷转换为渲染层数字结构 {@link SessionUsageSummary}。
 *
 * @internal
 * @param raw - 服务端返回的 Token 与费用计数原始载荷
 * @returns 规范化后的用量摘要；输入为空时返回 `null`
 */
export function buildUsage(
  raw:
    | {
        inputTokens?: string | number;
        input_tokens?: string | number;
        outputTokens?: string | number;
        output_tokens?: string | number;
        cacheReadTokens?: string | number;
        cache_read_tokens?: string | number;
        cacheWriteTokens?: string | number;
        cache_write_tokens?: string | number;
        thoughtTokens?: string | number;
        thought_tokens?: string | number;
        costUsd?: number | string;
        cost_usd?: number | string;
      }
    | null
    | undefined,
): SessionUsageSummary | null {
  if (!raw) return null;
  const parseCount = (camel: string | number | undefined, snake: string | number | undefined): number => {
    const val = camel ?? snake;
    if (typeof val === 'number') return Number.isFinite(val) && val > 0 ? Math.round(val) : 0;
    const parsed = Number.parseInt(val || '0', 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  };
  const rawCost = raw.costUsd ?? raw.cost_usd;
  const costUsd = typeof rawCost === 'number' && Number.isFinite(rawCost) ? rawCost : Number(rawCost ?? 0) || 0;
  return {
    inputTokens: parseCount(raw.inputTokens, raw.input_tokens),
    outputTokens: parseCount(raw.outputTokens, raw.output_tokens),
    cacheReadTokens: parseCount(raw.cacheReadTokens, raw.cache_read_tokens),
    cacheWriteTokens: parseCount(raw.cacheWriteTokens, raw.cache_write_tokens),
    thoughtTokens: parseCount(raw.thoughtTokens, raw.thought_tokens),
    costUsd,
  };
}

function parseNonNegInt(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
  }
  if (typeof raw === 'string') {
    const parsed = Number.parseInt(raw.trim() || '0', 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  if (typeof raw === 'bigint' && raw > 0n) {
    return Number(raw);
  }
  return 0;
}

function parseContextCategoryKey(raw: unknown): ContextCategoryKey | null {
  if (typeof raw === 'number') {
    switch (raw) {
      case 1:
        return 'system_instructions';
      case 2:
        return 'skills';
      case 3:
        return 'tools_and_mcp';
      case 4:
        return 'conversation';
      case 5:
        return 'tool_activity';
      case 6:
        return 'host_and_other';
      default:
        return null;
    }
  }
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toUpperCase();
  if (/^\d+$/.test(normalized)) {
    return parseContextCategoryKey(Number.parseInt(normalized, 10));
  }
  switch (normalized) {
    case 'CONTEXT_CATEGORY_SYSTEM_INSTRUCTIONS':
    case 'SYSTEM_INSTRUCTIONS':
      return 'system_instructions';
    case 'CONTEXT_CATEGORY_SKILLS':
    case 'SKILLS':
      return 'skills';
    case 'CONTEXT_CATEGORY_TOOLS_AND_MCP':
    case 'TOOLS_AND_MCP':
      return 'tools_and_mcp';
    case 'CONTEXT_CATEGORY_CONVERSATION':
    case 'CONVERSATION':
      return 'conversation';
    case 'CONTEXT_CATEGORY_TOOL_ACTIVITY':
    case 'TOOL_ACTIVITY':
      return 'tool_activity';
    case 'CONTEXT_CATEGORY_HOST_AND_OTHER':
    case 'HOST_AND_OTHER':
      return 'host_and_other';
    default:
      return null;
  }
}

function parseContextBreakdownMode(raw: unknown): ContextBreakdownMode | null {
  if (typeof raw === 'number') {
    switch (raw) {
      case 1:
        return 'hybrid_anchored';
      case 2:
        return 'transparent_calibrated';
      case 3:
        return 'estimated_only';
      case 4:
        return 'scaled_to_total';
      default:
        return null;
    }
  }
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toUpperCase();
  if (/^\d+$/.test(normalized)) {
    return parseContextBreakdownMode(Number.parseInt(normalized, 10));
  }
  switch (normalized) {
    case 'CONTEXT_BREAKDOWN_MODE_HYBRID_ANCHORED':
    case 'HYBRID_ANCHORED':
      return 'hybrid_anchored';
    case 'CONTEXT_BREAKDOWN_MODE_TRANSPARENT_CALIBRATED':
    case 'TRANSPARENT_CALIBRATED':
      return 'transparent_calibrated';
    case 'CONTEXT_BREAKDOWN_MODE_ESTIMATED_ONLY':
    case 'ESTIMATED_ONLY':
      return 'estimated_only';
    case 'CONTEXT_BREAKDOWN_MODE_SCALED_TO_TOTAL':
    case 'SCALED_TO_TOTAL':
      return 'scaled_to_total';
    default:
      return null;
  }
}

function parseContextToolLoadMode(raw: unknown): ContextToolLoadMode {
  if (typeof raw === 'number') {
    if (raw === 1) return 'eager';
    if (raw === 2) return 'lazy';
    return 'unspecified';
  }
  if (typeof raw !== 'string') return 'unspecified';
  const normalized = raw.trim().toUpperCase();
  if (/^\d+$/.test(normalized)) {
    return parseContextToolLoadMode(Number.parseInt(normalized, 10));
  }
  if (normalized === 'TOOL_SCHEMA_LOAD_MODE_EAGER' || normalized === 'EAGER') return 'eager';
  if (normalized === 'TOOL_SCHEMA_LOAD_MODE_LAZY' || normalized === 'LAZY') return 'lazy';
  return 'unspecified';
}

function buildContextComposition(raw: unknown): ContextCompositionSummary | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const rawCategories = Array.isArray(rec.categories) ? rec.categories : [];
  const categories: ContextCategoryBreakdownSummary[] = [];
  for (const entry of rawCategories) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const catRec = entry as Record<string, unknown>;
    const category = parseContextCategoryKey(catRec.category);
    if (!category) continue;
    const rawSubs = catRec.subItems ?? catRec.sub_items;
    const subItems: ContextBreakdownSubItemSummary[] = Array.isArray(rawSubs)
      ? rawSubs
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((sub) => ({
            key: String(sub.key ?? ''),
            label: String(sub.label ?? ''),
            kind: String(sub.kind ?? ''),
            tokens: parseNonNegInt(sub.tokens),
            itemCount: parseNonNegInt(sub.itemCount ?? sub.item_count),
            activeCount: parseNonNegInt(sub.activeCount ?? sub.active_count),
          }))
      : [];
    categories.push({
      category,
      tokens: parseNonNegInt(catRec.tokens),
      estimated: Boolean(catRec.estimated),
      toolLoadMode: parseContextToolLoadMode(catRec.toolLoadMode ?? catRec.tool_load_mode),
      itemCount: parseNonNegInt(catRec.itemCount ?? catRec.item_count),
      activeCount: parseNonNegInt(catRec.activeCount ?? catRec.active_count),
      subItems,
    });
  }

  const parsedMode = parseContextBreakdownMode(rec.mode);
  const anchoredTotalTokens = parseNonNegInt(
    rec.anchoredTotalTokens ?? rec.anchored_total_tokens,
  );
  const rawEstimatedTokens = parseNonNegInt(rec.rawEstimatedTokens ?? rec.raw_estimated_tokens);
  if (!parsedMode && categories.length === 0) {
    return null;
  }
  return {
    mode: parsedMode ?? 'hybrid_anchored',
    anchoredTotalTokens,
    rawEstimatedTokens,
    categories,
  };
}

/**
 * 将服务端 Proto `ContextWindowMetrics`（兼容 Electron 字符串枚举与 Web SPA 数字枚举/蛇形字段）
 * 转换为渲染层数字结构 {@link ContextWindowSummary}（`design/0095`）。
 *
 * @internal
 */
export function buildContextWindow(
  raw:
    | {
        usedTokens?: string | number;
        used_tokens?: string | number;
        maxTokens?: string | number;
        max_tokens?: string | number;
        inputTokens?: string | number;
        input_tokens?: string | number;
        outputTokens?: string | number;
        output_tokens?: string | number;
        thoughtTokens?: string | number;
        thought_tokens?: string | number;
        cacheReadTokens?: string | number;
        cache_read_tokens?: string | number;
        cacheWriteTokens?: string | number;
        cache_write_tokens?: string | number;
        compacted?: boolean;
        composition?: unknown;
      }
    | null
    | undefined,
): ContextWindowSummary | null {
  if (!raw) return null;
  const composition = buildContextComposition(raw.composition);
  return {
    usedTokens: parseNonNegInt(raw.usedTokens ?? raw.used_tokens),
    maxTokens: parseNonNegInt(raw.maxTokens ?? raw.max_tokens),
    inputTokens: parseNonNegInt(raw.inputTokens ?? raw.input_tokens),
    outputTokens: parseNonNegInt(raw.outputTokens ?? raw.output_tokens),
    thoughtTokens: parseNonNegInt(raw.thoughtTokens ?? raw.thought_tokens),
    cacheReadTokens: parseNonNegInt(raw.cacheReadTokens ?? raw.cache_read_tokens),
    cacheWriteTokens: parseNonNegInt(raw.cacheWriteTokens ?? raw.cache_write_tokens),
    compacted: Boolean(raw.compacted),
    ...(composition ? { composition } : {}),
  };
}

/**
 * 确保当前视图存在对应 `turnId` 的活跃回合，同时保证历史 `committedTurns` 引用稳定性。
 *
 * @remarks
 * 当 `prev.activeTurn` 已匹配目标 `turnId` 时，直接按原引用（`===`）返回 `prev.committedTurns`，
 * 不做任何数组拷贝；若存在旧的遗留 `activeTurn`，则将其冻结追加至 `committedTurns` 后再新建活跃回合。
 *
 * @internal
 * @param prev - 更新前的会话视图状态
 * @param turnId - 目标回合 ID
 * @param ts - 当前事件毫秒时间戳
 * @returns 冻结后的历史回合数组与可用的目标活跃回合
 */
export function ensureActiveTurn(
  prev: SessionViewState,
  turnId: string,
  ts: number,
): { committedTurns: readonly TimelineTurn[]; activeTurn: TimelineTurn } {
  const resolvedTurnId = turnId || prev.activeTurn?.turnId || `turn-${ts}`;
  if (prev.activeTurn && prev.activeTurn.turnId === resolvedTurnId) {
    return {
      committedTurns: prev.committedTurns,
      activeTurn: prev.activeTurn,
    };
  }

  // 若先前活跃回合是尚未绑定真实 turnId 的纯本地乐观占位轮，而当前帧携带了全新的服务端真实 turnId
  // （例如部分外部引擎先发思考/正文增量或工具事件，尚未收到 ACK 绑定），原位升级该乐观轮 ID，
  // 绝不把临时乐观轮冻结进 committedTurns 导致用户消息与回复被割裂为两个回合。
  if (
    prev.activeTurn &&
    isOptimisticTurnId(prev.activeTurn.turnId) &&
    !isOptimisticTurnId(resolvedTurnId) &&
    prev.activeTurn.items.length > 0 &&
    prev.activeTurn.items.every((item) => item.kind === 'user' && item.optimistic === true) &&
    !prev.committedTurns.some((turn) => turn.turnId === resolvedTurnId)
  ) {
    return {
      committedTurns: prev.committedTurns,
      activeTurn: {
        ...prev.activeTurn,
        turnId: resolvedTurnId,
        items: prev.activeTurn.items.map((item) => ({ ...item, turnId: resolvedTurnId })),
      },
    };
  }

  // 若先前活跃回合属于更早的 turnId，先将其冻结落盘为已提交历史回合，并收敛残留运行中工具调用
  const nextCommitted = prev.activeTurn
    ? [
        ...prev.committedTurns,
        (() => {
          const settledStatus =
            prev.activeTurn.status === 'running'
              ? ('completed' as const)
              : prev.activeTurn.status;
          return {
            ...prev.activeTurn,
            status: settledStatus,
            items: settleRunningItemsForTerminalTurn(prev.activeTurn.items, settledStatus),
            settledUnixMs: prev.activeTurn.settledUnixMs ?? ts,
          };
        })(),
      ]
    : prev.committedTurns;

  return {
    committedTurns: nextCommitted,
    activeTurn: {
      turnId: resolvedTurnId,
      status: 'running',
      items: [],
      startedUnixMs: ts,
    },
  };
}

/**
 * 收敛已终结回合中仍停留在 `status === 'running'` 的在途工具调用条目（`design/0052` · 关闭 `BUG 0128` 伴随线索）。
 *
 * @remarks
 * 当收到 `turnAborted`、`turnSettled` 或历史快照水合发现已终结回合存在未闭环 `running` 工具时，
 * 自动将其收敛为非运行终态（中断态标为 `'aborted'`，完成/失败态标为 `'completed'` 并清除实时流式编辑进度），
 * 杜绝时间线残留永动旋转行；若回合内无在途工具则零拷贝返回原引用。
 *
 * @internal
 * @param items - 目标回合的原始条目序列
 * @param terminalStatus - 目标回合终态（`'aborted' | 'completed' | 'failed'`）
 * @returns 收敛后的不可变条目序列
 */
export function settleRunningItemsForTerminalTurn(
  items: readonly TimelineItem[],
  terminalStatus: 'aborted' | 'completed' | 'failed',
): readonly TimelineItem[] {
  let changed = false;
  const next = items.map((item) => {
    if (item.kind !== 'tool_call' || item.status !== 'running') {
      return item;
    }
    changed = true;
    const { liveEditProgress: _dropped, ...rest } = item;
    if (terminalStatus === 'aborted') {
      return {
        ...rest,
        status: 'aborted' as const,
      };
    }
    return {
      ...rest,
      status: 'completed' as const,
      isError: terminalStatus === 'failed' ? true : item.isError,
    };
  });
  return changed ? next : items;
}

/**
 * 基于更新后的 `committedTurns` 与 `activeTurn` 构造新的不可变 {@link SessionViewState}。
 *
 * @internal
 * @param prev - 前一会话视图状态
 * @param committedTurns - 历史已冻结回合列表
 * @param activeTurn - 更新后的活跃回合或 `null`
 * @param extra - 需要同步合并的附加顶层状态字段
 * @returns 同步刷新 `items` 扁平视图后的新 {@link SessionViewState}
 */
export function withUpdatedActiveTurn(
  prev: SessionViewState,
  committedTurns: readonly TimelineTurn[],
  activeTurn: TimelineTurn | null,
  extra: Partial<SessionViewState>,
  options?: { readonly preserveItems?: boolean },
): SessionViewState {
  // BUG 0100: 高频流式字符增量（textDelta / thinkingDelta / toolCallDelta 原位追加）期间，
  // 复用既有 prev.items 引用，避免每 20ms 全量 flattenTurns 分配整段历史数组并击穿顶层隔离。
  const items =
    options?.preserveItems && prev.committedTurns === committedTurns
      ? prev.items
      : flattenTurns(committedTurns, activeTurn);
  return {
    ...prev,
    ...extra,
    committedTurns,
    activeTurn,
    items,
  };
}

/**
 * 检查指定 `approvalId` 是否已经在任意活跃或历史回合中落盘过审批收敛横幅。
 *
 * @remarks
 * 用于保障 First-Decision-Wins 幂等收敛语义：后续迟到的重复审批请求或审批结果帧
 * 不会再次生成挂起卡片或重复横幅。
 *
 * @internal
 * @param state - 当前会话视图状态
 * @param approvalId - 目标审批请求 ID
 * @returns 已存在审批结果横幅时返回 `true`
 */
export function isAllowedApprovalDecision(decision: string | number | undefined): boolean {
  return (
    decision === 'APPROVAL_DECISION_KIND_ALLOW' ||
    decision === 'APPROVAL_DECISION_KIND_ALLOW_ALWAYS' ||
    decision === 1 ||
    decision === 2
  );
}

/**
 * 尝试将一条「允许」裁决直接原地合入回合中唯一匹配的 `tool_call` 条目。
 *
 * @remarks
 * 仅当裁决属于允许分支、具备非空 `toolCallId` 且该回合中恰好存在 1 条匹配 `tool_call` 时返回新数组；
 * 拒绝、无调用 ID 或存在多个同名调用 ID 均返回 `null`，交由调用方保留独立可读审计行。
 */
export function mergeAllowedApprovalIntoTurnItems(
  items: readonly TimelineItem[],
  banner: { readonly approvalId: string; readonly toolCallId: string; readonly decision: string | number },
): TimelineItem[] | null {
  const cleanTcId = banner.toolCallId.trim();
  if (!cleanTcId || !isAllowedApprovalDecision(banner.decision)) return null;
  let matchIdx = -1;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item && item.kind === 'tool_call' && item.toolCallId.trim() === cleanTcId) {
      if (matchIdx >= 0) return null; // 多条同 ID 存在歧义，不误标
      matchIdx = i;
    }
  }
  if (matchIdx < 0) return null;
  const target = items[matchIdx];
  if (!target || target.kind !== 'tool_call') return null;
  const next = [...items];
  next[matchIdx] = {
    ...target,
    approvalGranted: true,
    approvalId: banner.approvalId,
  };
  return next;
}

/** 判断指定 `approvalId` 是否已在活跃回合或已提交历史回合中存在对应解决横幅或已批准工具项。 */
export function hasResolvedApproval(state: SessionViewState, approvalId: string): boolean {
  const matchesItem = (item: TimelineItem) =>
    (item.kind === 'approval_resolved' && item.approvalId === approvalId) ||
    (item.kind === 'tool_call' && item.approvalId === approvalId);
  if (state.activeTurn?.items.some(matchesItem)) {
    return true;
  }
  for (let i = state.committedTurns.length - 1; i >= 0; i--) {
    const turn = state.committedTurns[i];
    if (turn.items.some(matchesItem)) {
      return true;
    }
  }
  return false;
}
