/**
 * `[Renderer]` 对话输入舱下一步输入预测（Ghost Text）裁决与展示格式化纯函数。
 *
 * @remarks
 * 统一收口引擎原生预测（Claude Code / Codex / ACP 经 `SessionRuntimeState.promptSuggestion` 下发）
 * 与幽篁会话回顾下一步建议（`SessionRecap.nextActions[0]`）的优先级裁决、轮次新鲜度过滤及
 * `Esc` 单条忽略语义，严守 `spec/0007`（无内部术语暴露）与 `spec/0008`（轻盈克制视觉）。
 */

// ==============================
// 导出数据类型与裁决函数
// ==============================

/** 下一步输入预测的来源渠道。 */
export type PromptSuggestionSource = 'native' | 'recap';

/** 当前生效、可在空输入舱中按 `Tab` 采纳的预测提示。 */
export interface ActivePromptSuggestion {
  /** 预测的完整下一步提示文本（按 `Tab` 时无损填入输入框）。 */
  readonly text: string;
  /** 预测来源：`'native'` 为引擎原生预测，`'recap'` 为会话回顾下一步建议兜底。 */
  readonly source: PromptSuggestionSource;
  /** 稳定标识键，供单次 `Esc` 忽略且不阻挡下一轮新预测到达。 */
  readonly key: string;
}

/** 计算当前生效预测提示所需的纯输入快照。 */
export interface ResolvePromptSuggestionInput {
  /** 输入舱运行模式；仅对话态（`'chat'`）展示下一步预测。 */
  readonly mode: 'welcome' | 'chat';
  /** 当前会话是否已归档只读。 */
  readonly archived?: boolean;
  /** 当前是否存在运行中的轮次。 */
  readonly isTurnRunning?: boolean;
  /** 当前是否处于等待用户决策态（如 AskQuestion）。 */
  readonly isWaitingForDecision?: boolean;
  /** 当前是否存在阻塞门控（审批 / 问询 / 授权等）。 */
  readonly hasBlockingGate?: boolean;
  /** 当前是否处于跨渠道接续待确认态。 */
  readonly hasPendingContinuation?: boolean;
  /** 当前是否正在编辑待发队列中的条目。 */
  readonly isEditingQueueItem?: boolean;
  /** 输入舱是否处于禁用/只读/启动锁定态。 */
  readonly disabled?: boolean;
  /** 最近一条已落库轮次 ID（用于过滤上一轮的过期预测与旧回顾）。 */
  readonly lastCommittedTurnId?: string | null;
  /** Daemon 权威下发的引擎原生预测文本（`SessionRuntimeState.promptSuggestion`）。 */
  readonly nativeSuggestion?: string | null;
  /** 引擎原生预测归属的轮次 ID（`SessionRuntimeState.promptSuggestionTurnId`）。 */
  readonly nativeTurnId?: string | null;
  /** 会话回顾兜底切片（仅读取 `nextActions` 与 `throughTurnId`）。 */
  readonly recap?: {
    readonly nextActions?: readonly string[] | null;
    readonly throughTurnId?: string | null;
  } | null;
  /** 用户本轮按 `Esc` 显式忽略的预测键。 */
  readonly dismissedKey?: string | null;
}

/**
 * 裁决当前对话输入舱应显示的下一步输入预测。
 *
 * @remarks
 * 优先级与可见性规则：
 * 1. 非对话态、已归档、运行中、等待决策、存在阻塞门控、续聊待确认、队列编辑或禁用态一律不展示；
 * 2. **引擎原生预测优先**：当 `nativeSuggestion` 非空且轮次对齐时优先选用；若用户按 `Esc` 显式忽略了该原生预测，
 *    返回 `null` 保持安静，绝不立刻回退弹出回顾建议打扰用户；
 * 3. **会话回顾兜底**：当无有效引擎原生预测且 `recap.nextActions` 存在对应最新轮次的非空条目时，
 *    自动取首条作为 Ghost Text 兜底。
 */
export function resolveEffectivePromptSuggestion(
  input: ResolvePromptSuggestionInput,
): ActivePromptSuggestion | null {
  if (
    input.mode !== 'chat' ||
    input.archived ||
    input.isTurnRunning ||
    input.isWaitingForDecision ||
    input.hasBlockingGate ||
    input.hasPendingContinuation ||
    input.isEditingQueueItem ||
    input.disabled
  ) {
    return null;
  }

  const latestTurnId = (input.lastCommittedTurnId ?? '').trim();

  // 1. 优先选用引擎原生预测（Claude Code / Codex / ACP）
  const nativeText = normalizePromptSuggestionText(input.nativeSuggestion);
  const nativeTurnId = (input.nativeTurnId ?? '').trim();
  const isNativeTurnAligned = !nativeTurnId || (Boolean(latestTurnId) && nativeTurnId === latestTurnId);
  if (nativeText && isNativeTurnAligned) {
    const key = `native:${nativeTurnId}:${nativeText}`;
    if (input.dismissedKey === key) {
      return null;
    }
    return {
      text: nativeText,
      source: 'native',
      key,
    };
  }

  // 2. 无原生预测时，若已生成当前最新轮次的会话回顾下一步建议，自动取首条作为兜底
  const recap = input.recap;
  if (!recap || !Array.isArray(recap.nextActions) || recap.nextActions.length === 0) {
    return null;
  }
  const recapTurnId = (recap.throughTurnId ?? '').trim();
  if (recapTurnId && (!latestTurnId || recapTurnId !== latestTurnId)) {
    return null;
  }
  for (const candidate of recap.nextActions) {
    const recapText = normalizePromptSuggestionText(candidate);
    if (!recapText) continue;
    const key = `recap:${recapTurnId}:${recapText}`;
    if (input.dismissedKey === key) {
      return null;
    }
    return {
      text: recapText,
      source: 'recap',
      key,
    };
  }

  return null;
}

/**
 * 为空输入舱内联 Ghost Text 生成视觉预览文案。
 *
 * @remarks
 * 超长预测在视觉上柔和截断以保留末尾 `Tab` 键帽完整可见；按下 `Tab` 时仍填入未截断的完整 `text`。
 */
export function formatGhostSuggestionPreview(text: string, maxChars = 140): string {
  const normalized = normalizePromptSuggestionText(text);
  if (!normalized || maxChars <= 1) return normalized;
  const chars = Array.from(normalized);
  if (chars.length <= maxChars) return normalized;
  return `${chars.slice(0, maxChars - 1).join('').trimEnd()}…`;
}

// ==============================
// 私有文本规范化辅助
// ==============================

function normalizePromptSuggestionText(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
}
