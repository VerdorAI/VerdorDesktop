/**
 * `[Renderer]` 对话时间线错误展示统一归并纯函数：保证同一时间线仅保留一个核心报错展示。
 *
 * @remarks
 * 解决单次发送或回合失败时 `turn_failed_notice` 与 `view.lastError` 同时弹出两张报错卡片、
 * 以及连续失败/叠加流异常时多张虚线红框堆叠的问题：
 * - 同源或等价的 `turn_failed_notice` 与 `view.lastError` 合并为单一核心卡片；
 * - 若随后出现新的独立错误（如流断连、同步失败），由最新错误覆盖主展示，被覆盖的较早异常收拢为按需展开列表；
 * - 较早的历史失败轮默认折叠为单行按需展开条，仅在用户主动点击时展开完整卡片。
 */

import type { TimelineRenderBlock } from './timelineBlocks';

// ==============================
// 导出类型与文本标准化工具
// ==============================

/** 时间线中代表失败/意外中断回合的扁平块类型。 */
export type TurnFailedNoticeBlock = Extract<TimelineRenderBlock, { kind: 'turn_failed_notice' }>;

/** 收纳在核心报错卡片内的较早/次要异常摘要条目（默认折叠，按需展开）。 */
export interface TimelineSecondaryErrorItem {
  /** 稳定渲染键。 */
  readonly id: string;
  /** 异常语义类别，供视图层映射对应语种标题。 */
  readonly kind: 'undelivered' | 'interrupted' | 'failed';
  /** 原始错误文本（可选）。 */
  readonly errorMessage?: string | null;
  /** 结构化错误原因码（可选）。 */
  readonly errorReason?: string | null;
  /** 伴随原因码的白名单参数字典（可选）。 */
  readonly errorMetadata?: Readonly<Record<string, string>> | null;
  /** 视觉语义等级。 */
  readonly tone: 'destructive' | 'amber';
  /** 所属回合 ID。 */
  readonly turnId: string;
}

/** {@link resolveTimelineErrorPresentation} 的输入快照。 */
export interface ResolveTimelineErrorPresentationInput {
  /** 当前会话已拍平的已提交时间线渲染块序列。 */
  readonly committedBlocks: readonly TimelineRenderBlock[];
  /** 最新已提交回合 ID（不含正在运行中的活跃回合）。 */
  readonly lastCommittedTurnId: string | null;
  /** 当前是否存在正在运行中的活跃回合。 */
  readonly hasActiveTurn: boolean;
  /** 会话级最近错误原始文本（`view.lastError`）。 */
  readonly lastError: string | null;
  /** 会话级最近错误结构化原因码（`view.lastErrorReason`）。 */
  readonly lastErrorReason?: string | null;
  /** 会话级最近错误产生来源（`view.lastErrorSource`）。 */
  readonly lastErrorSource?: 'turn_settled' | 'stream' | 'snapshot' | null;
  /** 当 `lastErrorSource === 'turn_settled'` 时关联的失败回合 ID。 */
  readonly lastErrorTurnId?: string | null;
}

/** 时间线错误展示归并结果：精确指定唯一核心卡片与按需展开条目。 */
export interface TimelineErrorPresentation {
  /** 作为唯一核心报错卡片完整展开的 `turn_failed_notice` 块 key；为 `null` 时不展开任何回合失败大卡。 */
  readonly primaryFailedBlockKey: string | null;
  /** 已被更新的底部核心报错吸收并覆盖的 `turn_failed_notice` 块 key（原位隐藏避免双卡）。 */
  readonly absorbedFailedBlockKey: string | null;
  /** 是否渲染时间线底部会话级 `TimelineErrorCard`。 */
  readonly showBottomErrorCard: boolean;
  /** 收纳在底部核心报错卡片内按需展开的较早异常列表。 */
  readonly bottomSecondaryErrors: readonly TimelineSecondaryErrorItem[];
  /** 被底部核心卡片吸收的最新失败轮块，便于保留直接重试 / 填回编辑 / 撤回等恢复操作。 */
  readonly absorbedFailedTurnBlock: TurnFailedNoticeBlock | null;
}

/**
 * 规范化错误文本以便进行同源等价比对（忽略前后空白、常见 `[error]` 前缀及大小写差异）。
 */
export function normalizeErrorComparisonText(text: string | null | undefined): string {
  if (!text) return '';
  return text
    .trim()
    .replace(/^\[error\]\s*/i, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

// ==============================
// 归并纯函数与内部辅助判定
// ==============================

function toSecondaryErrorItem(block: TurnFailedNoticeBlock): TimelineSecondaryErrorItem {
  const kind: TimelineSecondaryErrorItem['kind'] = block.undelivered
    ? 'undelivered'
    : block.interrupted
      ? 'interrupted'
      : 'failed';
  return {
    id: `secondary:${block.key}`,
    kind,
    errorMessage: block.errorMessage,
    errorReason: block.errorReason,
    errorMetadata: block.errorMetadata,
    tone: block.interrupted ? 'amber' : 'destructive',
    turnId: block.turnId,
  };
}

function isDuplicateOfFailedBlock(
  block: TurnFailedNoticeBlock,
  input: Pick<
    ResolveTimelineErrorPresentationInput,
    'lastError' | 'lastErrorReason' | 'lastErrorSource' | 'lastErrorTurnId'
  >,
): boolean {
  if (input.lastErrorSource === 'turn_settled') {
    if (!input.lastErrorTurnId || input.lastErrorTurnId === block.turnId) {
      return true;
    }
  }
  const blockReason = (block.errorReason ?? '').trim();
  const lastReason = (input.lastErrorReason ?? '').trim();
  if (blockReason && lastReason && blockReason === lastReason) {
    return true;
  }
  const normalizedBlockMsg = normalizeErrorComparisonText(block.errorMessage);
  const normalizedLastMsg = normalizeErrorComparisonText(input.lastError);
  if (normalizedBlockMsg && normalizedLastMsg && normalizedBlockMsg === normalizedLastMsg) {
    return true;
  }
  return false;
}

/**
 * 计算当前时间线唯一的核心报错展示策略。
 *
 * @remarks
 * 同一时间线内严格保证最多仅存在一个完整展开的核心报错卡片：
 * 1. 无 `lastError` 时，仅当最后一轮为失败/意外中断轮且当前无活跃新轮次，才展开该轮失败卡片；更早历史失败轮默认折叠按需展开。
 * 2. 有 `lastError` 且与最新失败轮同源或等价时，彻底抑制底部重复报错卡片，由该失败轮承载唯一核心展示。
 * 3. 有 `lastError` 且为更新的独立错误（如流断连、同步失败）时，由底部核心卡片覆盖主展示；若紧邻未处理失败轮，则隐藏其原位大卡并将其收纳至底部卡片的按需展开区。
 */
export function resolveTimelineErrorPresentation(
  input: ResolveTimelineErrorPresentationInput,
): TimelineErrorPresentation {
  const failedBlocks: TurnFailedNoticeBlock[] = [];
  for (const block of input.committedBlocks) {
    if (block.kind === 'turn_failed_notice') {
      failedBlocks.push(block);
    }
  }

  const latestFailedBlock = failedBlocks.length > 0 ? failedBlocks[failedBlocks.length - 1]! : null;
  const isLatestTurnFailed =
    !input.hasActiveTurn &&
    Boolean(latestFailedBlock && latestFailedBlock.turnId === input.lastCommittedTurnId);

  const hasLastError = Boolean(
    (input.lastError ?? '').trim() || (input.lastErrorReason ?? '').trim(),
  );

  // 若 lastError 明确指向某已提交的失败轮，先尝试直接定位匹配块（兼容晚到的乱序帧）
  const matchedFailedBlock =
    input.lastErrorTurnId
      ? failedBlocks.find((b) => b.turnId === input.lastErrorTurnId) ?? latestFailedBlock
      : latestFailedBlock;

  if (!hasLastError) {
    return {
      primaryFailedBlockKey: isLatestTurnFailed && latestFailedBlock ? latestFailedBlock.key : null,
      absorbedFailedBlockKey: null,
      showBottomErrorCard: false,
      bottomSecondaryErrors: [],
      absorbedFailedTurnBlock: null,
    };
  }

  // 有 lastError 且与已存在的失败轮同源/等价：合并为唯一核心卡片，禁止出现第二个报错框
  if (matchedFailedBlock && isDuplicateOfFailedBlock(matchedFailedBlock, input)) {
    const canShowMatchedAsPrimary =
      !input.hasActiveTurn &&
      (matchedFailedBlock.turnId === input.lastCommittedTurnId ||
        input.lastErrorSource === 'turn_settled');
    return {
      primaryFailedBlockKey: canShowMatchedAsPrimary ? matchedFailedBlock.key : null,
      absorbedFailedBlockKey: null,
      showBottomErrorCard: false,
      bottomSecondaryErrors: [],
      absorbedFailedTurnBlock: null,
    };
  }

  // 有更新且独立的 lastError（如流断连、同步异常）：覆盖成为唯一核心展示；
  // 若紧邻最新失败轮，将其吸收进按需展开区并隐藏原位重复大卡，同时保留失败轮的恢复操作。
  if (isLatestTurnFailed && latestFailedBlock) {
    return {
      primaryFailedBlockKey: null,
      absorbedFailedBlockKey: latestFailedBlock.key,
      showBottomErrorCard: true,
      bottomSecondaryErrors: [toSecondaryErrorItem(latestFailedBlock)],
      absorbedFailedTurnBlock: latestFailedBlock,
    };
  }

  return {
    primaryFailedBlockKey: null,
    absorbedFailedBlockKey: null,
    showBottomErrorCard: true,
    bottomSecondaryErrors: [],
    absorbedFailedTurnBlock: null,
  };
}
