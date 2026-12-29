/**
 * `[Renderer]` `AskUserQuestion` / `ask_question` 交互式问答载荷解析与答案格式化模块。
 *
 * @remarks
 * 兼容解析两类主流代理问答载荷结构：
 * - Antigravity / Verdor `ask_question`：`{ questions: [{ question, is_multi_select, options: string[] }] }`；
 * - Claude Code `AskUserQuestion`：`{ questions: [{ header?, question, multiSelect?, options: [{ label, description? }] }], answers? }`。
 *
 * 所有对外构造的提交载荷均保证纯函数无副作用，可同时服务于阻塞式权限审批卡与时间线内联问询卡。
 */

import type { PendingApproval__Output } from '@shared/types/index';
import {
  isPlanTrackingToolCall,
  type TimelineTurn,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';

function tAsk(key: string, options?: Record<string, unknown>): string {
  return String(
    rendererI18n.t(`approval.ask.${key}`, {
      ns: 'chat',
      lng: getActiveRendererLocale(),
      ...(options ?? {}),
    }),
  );
}

// ==============================
// 导出类型定义
// ==============================

/**
 * 归一化后的单个备选答案选项模型。
 */
export interface AskQuestionOption {
  /** 同一问题内唯一的选项标识。 */
  readonly id: string;
  /** 去除推荐标记后的简洁展示文案，同时作为回传给模型的可读选值。 */
  readonly label: string;
  /** 可选选项补充说明文本。 */
  readonly description?: string;
  /** 是否被标记为推荐选项（如 `(Recommended)` 或 `（推荐）`）。 */
  readonly recommended: boolean;
  /** 原始未剥离标记的选项文案。 */
  readonly rawValue: string;
}

/**
 * 归一化后的单个待确认问题模型。
 */
export interface AskQuestionItem {
  /** 问答卡片内唯一的问题标识。 */
  readonly id: string;
  /** 可选短分类标签（如 `"认证方式"`）。 */
  readonly header?: string;
  /** 面向用户展示的问题正文。 */
  readonly question: string;
  /** 是否支持多选；`false` 为单选。 */
  readonly multiSelect: boolean;
  /** 归一化后的预设选项列表（可能为空，此时默认开启自定义输入）。 */
  readonly options: readonly AskQuestionOption[];
}

/**
 * 从工具调用输入解析得到的完整问答结构。
 */
export interface ParsedAskUserQuestion {
  /** 解析来源工具形态标识。 */
  readonly sourceFormat: 'ask_question' | 'AskUserQuestion';
  /** 归一化问题列表（至少包含 1 个有效问题）。 */
  readonly questions: readonly AskQuestionItem[];
  /** 原始参数对象中携带的预填答案映射（若有）。 */
  readonly prefilledAnswers?: Readonly<Record<string, string>>;
}

/**
 * 单道问题在交互表单中的草稿选择状态。
 */
export interface AskQuestionAnswerDraft {
  /** 已选中的预设选项 ID 列表。 */
  readonly selectedOptionIds: readonly string[];
  /** 是否勾选「其他（自定义回答）」。 */
  readonly customEnabled: boolean;
  /** 自定义输入的文本内容。 */
  readonly customText: string;
}

/**
 * 用户完成问答卡选择并点击提交时生成的统一结果载荷。
 */
export interface AskUserQuestionSubmission {
  /** 问题正文到已选答案文本的映射（与 Claude Code `answers` 结构兼容，空白跳过题目填充标准化跳过文案）。 */
  readonly answers: Readonly<Record<string, string>>;
  /** 面向对话时间线与审批横幅展示的简洁人类摘要。 */
  readonly summaryText: string;
  /** 非阻塞对话问询回传至新一轮对话的完整格式化回复文本。 */
  readonly replyPrompt: string;
  /** 支持参数改写的审批通道使用的更新后输入负载文本。 */
  readonly updatedInputJson: string;
  /** 实际作答的题目数（不含空白跳过题目）。 */
  readonly answeredCount: number;
  /** 空白跳过的题目数。 */
  readonly skippedCount: number;
  /** 是否为全部题目均未选择的空白跳过提交。 */
  readonly allSkipped: boolean;
}

/**
 * 从用户消息中解析出的已确认问答回执结构（用于替代普通用户气泡进行独特渲染）。
 */
export interface ParsedAskQuestionReplyItem {
  /** 问题标题或题干摘要。 */
  readonly question: string;
  /** 用户最终选定或填写的回答文本。 */
  readonly answer: string;
  /** 该题目是否属于空白跳过项。 */
  readonly skipped?: boolean;
}

/**
 * 从用户消息解析出的结构化问答确认回执整体载荷（对应 `design/0019`）。
 */
export interface ParsedAskQuestionReply {
  /** 结构化问答确认条目列表（至少包含 1 项）。 */
  readonly items: readonly ParsedAskQuestionReplyItem[];
  /** 是否全部条目均为空白跳过。 */
  readonly allSkipped?: boolean;
}

// ==============================
// 导出工具识别与解析函数
// ==============================

const RECOMMENDATION_PREFIX_RE =
  /^\s*(?:\(\s*recommended\s*\)|\[\s*recommended\s*\]|（\s*推荐\s*）|\(\s*推荐\s*\))\s*[:：\-—]?\s*/i;
const RECOMMENDATION_SUFFIX_RE =
  /\s*(?:[:：\-—]?\s*)?(?:\(\s*recommended\s*\)|\[\s*recommended\s*\]|（\s*推荐\s*）|\(\s*推荐\s*\))\s*$/i;

/**
 * 判断工具名称是否属于交互式向用户提问工具（与后端 `isAskQuestionToolName` 对齐，
 * 覆盖 `ask_question`、`AskUserQuestion`、`ask-user-question`、`request_user_input` 及 MCP/命名空间前缀）。
 *
 * @param toolName - 原始工具名称
 * @returns 若匹配交互提问工具则返回 `true`
 */
export function isAskUserQuestionToolName(toolName: string): boolean {
  const normalized = (toolName || '').trim().toLowerCase();
  if (!normalized) return false;
  if (normalized.includes('askuserquestion') || normalized.includes('ask_user_question')) {
    return true;
  }
  const tail = normalized.split(/(?:__|[:./])/).filter(Boolean).at(-1) ?? normalized;
  return (
    tail === 'ask_question' ||
    tail === 'askuserquestion' ||
    tail === 'ask_user_question' ||
    tail === 'ask-user-question' ||
    tail === 'request_user_input' ||
    tail === 'requestuserinput'
  );
}

/**
 * 识别并剥离选项文本前后的 `(Recommended)` / `（推荐）` 标记，保留干净可读标签。
 *
 * @param raw - 原始选项文本
 * @returns 包含干净 `label` 与是否推荐标记 `recommended` 的对象
 */
export function stripRecommendationMarker(raw: string): {
  readonly label: string;
  readonly recommended: boolean;
} {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return { label: '', recommended: false };
  }

  let recommended = false;
  let cleaned = trimmed;

  if (RECOMMENDATION_PREFIX_RE.test(cleaned)) {
    recommended = true;
    cleaned = cleaned.replace(RECOMMENDATION_PREFIX_RE, '').trim();
  }
  if (RECOMMENDATION_SUFFIX_RE.test(cleaned)) {
    recommended = true;
    cleaned = cleaned.replace(RECOMMENDATION_SUFFIX_RE, '').trim();
  }

  return {
    label: cleaned || trimmed,
    recommended,
  };
}

function parseJsonRecord(rawJson: string): Record<string, unknown> | null {
  const trimmed = (rawJson || '').trim();
  if (!trimmed) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // 忽略流式半截或非结构化内容。
  }
  return null;
}

function normalizeOptions(rawOptions: unknown, questionId: string): AskQuestionOption[] {
  if (!Array.isArray(rawOptions)) return [];
  const options: AskQuestionOption[] = [];

  for (let idx = 0; idx < rawOptions.length; idx++) {
    const entry = rawOptions[idx];
    if (typeof entry === 'string') {
      const rawValue = entry.trim();
      if (!rawValue) continue;
      const { label, recommended } = stripRecommendationMarker(rawValue);
      options.push({
        id: `${questionId}-opt-${idx}`,
        label,
        recommended,
        rawValue,
      });
      continue;
    }

    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const rec = entry as Record<string, unknown>;
      const rawLabel =
        typeof rec.label === 'string'
          ? rec.label
          : typeof rec.title === 'string'
            ? rec.title
            : typeof rec.value === 'string'
              ? rec.value
              : '';
      const rawValue = rawLabel.trim();
      if (!rawValue) continue;
      const { label, recommended: markerRecommended } = stripRecommendationMarker(rawValue);
      const description =
        typeof rec.description === 'string' && rec.description.trim()
          ? rec.description.trim()
          : undefined;
      options.push({
        id: `${questionId}-opt-${idx}`,
        label,
        ...(description ? { description } : {}),
        recommended: markerRecommended || Boolean(rec.recommended),
        rawValue,
      });
    }
  }

  return options;
}

function normalizeSingleQuestion(raw: unknown, index: number): AskQuestionItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;

  const questionText =
    typeof rec.question === 'string'
      ? rec.question.trim()
      : typeof rec.prompt === 'string'
        ? rec.prompt.trim()
        : typeof rec.title === 'string'
          ? rec.title.trim()
          : '';
  if (!questionText) return null;

  const id =
    typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `question-${index}`;
  const header =
    typeof rec.header === 'string' && rec.header.trim() ? rec.header.trim() : undefined;
  const multiSelect = Boolean(rec.multiSelect ?? rec.multi_select ?? rec.is_multi_select);
  const options = normalizeOptions(rec.options, id);

  return {
    id,
    ...(header ? { header } : {}),
    question: questionText,
    multiSelect,
    options,
  };
}

/**
 * 解析工具名称与入参文本，提取结构化的交互问答列表；非提问工具或载荷不合法时返回 `null`。
 *
 * @param toolName - 原始工具名称
 * @param inputJson - 工具入参内容
 * @returns 归一化后的 {@link ParsedAskUserQuestion} 或 `null`
 */
export function parseAskUserQuestionInput(
  toolName: string,
  inputJson: string,
): ParsedAskUserQuestion | null {
  if (!isAskUserQuestionToolName(toolName)) {
    return null;
  }

  const record = parseJsonRecord(inputJson);
  if (!record) return null;

  const rawQuestions = Array.isArray(record.questions)
    ? record.questions
    : typeof record.question === 'string' ||
        typeof record.prompt === 'string' ||
        typeof record.title === 'string'
      ? [record]
      : [];

  const questions: AskQuestionItem[] = [];
  for (let idx = 0; idx < rawQuestions.length; idx++) {
    const normalized = normalizeSingleQuestion(rawQuestions[idx], idx);
    if (normalized) {
      questions.push(normalized);
    }
  }

  if (questions.length === 0) {
    return null;
  }

  let prefilledAnswers: Record<string, string> | undefined;
  if (record.answers && typeof record.answers === 'object' && !Array.isArray(record.answers)) {
    const map: Record<string, string> = {};
    for (const [k, v] of Object.entries(record.answers as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) {
        map[k] = v.trim();
      }
    }
    if (Object.keys(map).length > 0) {
      prefilledAnswers = map;
    }
  }

  const sourceFormat =
    (toolName || '').trim().toLowerCase() === 'ask_question' ? 'ask_question' : 'AskUserQuestion';

  return {
    sourceFormat,
    questions,
    ...(prefilledAnswers ? { prefilledAnswers } : {}),
  };
}

/**
 * 便捷解析待审批条目中的交互式提问载荷。
 *
 * @param approval - 待仲裁的权限审批快照
 * @returns 若该审批为交互提问请求则返回解析结果，否则返回 `null`
 */
export function parseAskUserQuestionApproval(
  approval: PendingApproval__Output,
): ParsedAskUserQuestion | null {
  return parseAskUserQuestionInput(approval.toolName, approval.inputJson);
}

// ==============================
// 导出答案草稿与提交构建辅助
// ==============================

/**
 * 为指定问题列表构建空白或预填初始草稿状态映射。
 */
export function createInitialAskQuestionDrafts(
  parsed: ParsedAskUserQuestion,
): Record<string, AskQuestionAnswerDraft> {
  const drafts: Record<string, AskQuestionAnswerDraft> = {};
  for (const question of parsed.questions) {
    const prefilled = parsed.prefilledAnswers?.[question.question];
    const selectedOptionIds: string[] = [];
    let customEnabled = question.options.length === 0;
    let customText = '';

    if (prefilled) {
      const parts = question.multiSelect
        ? prefilled
            .split(/[,，]\s*/)
            .map((s) => s.trim())
            .filter(Boolean)
        : [prefilled.trim()];
      const unmatched: string[] = [];
      for (const part of parts) {
        const matched = question.options.find(
          (opt) => opt.label === part || opt.rawValue === part,
        );
        if (matched) {
          selectedOptionIds.push(matched.id);
        } else if (part) {
          unmatched.push(part);
        }
      }
      if (unmatched.length > 0) {
        customEnabled = true;
        customText = unmatched.join('、');
      }
    }

    drafts[question.id] = {
      selectedOptionIds,
      customEnabled,
      customText,
    };
  }
  return drafts;
}

/**
 * 计算单道题目的最终可读答案字符串；未作答时返回空串。
 */
export function resolveSingleQuestionAnswer(
  question: AskQuestionItem,
  draft: AskQuestionAnswerDraft | undefined,
): string {
  if (!draft) return '';
  const values: string[] = [];

  for (const optId of draft.selectedOptionIds) {
    const matched = question.options.find((opt) => opt.id === optId);
    if (matched) {
      values.push(matched.label);
    }
  }

  if (draft.customEnabled && draft.customText.trim()) {
    values.push(draft.customText.trim());
  }

  return values.join(question.multiSelect ? '、' : '');
}

/**
 * 检测问答表单中是否存在至少一个推荐选项。
 */
export function hasAnyRecommendedOption(parsed: ParsedAskUserQuestion): boolean {
  return parsed.questions.some((q) => q.options.some((opt) => opt.recommended));
}

/**
 * 基于当前草稿批量填充全部包含推荐项的问题，无推荐项的问题保持原选择不变。
 */
export function applyRecommendedSelections(
  parsed: ParsedAskUserQuestion,
  currentDrafts: Readonly<Record<string, AskQuestionAnswerDraft>>,
): Record<string, AskQuestionAnswerDraft> {
  const next: Record<string, AskQuestionAnswerDraft> = { ...currentDrafts };
  for (const question of parsed.questions) {
    const recommendedIds = question.options
      .filter((opt) => opt.recommended)
      .map((opt) => opt.id);
    if (recommendedIds.length === 0) continue;
    next[question.id] = {
      selectedOptionIds: question.multiSelect ? recommendedIds : [recommendedIds[0]],
      customEnabled: false,
      customText: '',
    };
  }
  return next;
}

const SKIPPED_ASK_ANSWER_RE = /^(?:已跳过|空白跳过|skipped(?:\s+blank)?)$/i;

/**
 * 判断一条问答回执的答案文本是否表示用户空白跳过该题。
 */
export function isSkippedAskQuestionAnswer(answer: string): boolean {
  return SKIPPED_ASK_ANSWER_RE.test((answer || '').trim());
}

/**
 * 将用户填写的全部问题答案汇总为结构化提交载荷（支持部分跳过与全部空白跳过）。
 *
 * @param parsed - 解析后的问题集
 * @param drafts - 当前表单草稿状态
 * @param rawInputJson - 原始工具输入文本，用于在支持改写参数时回填 `answers`
 * @returns 完整的 {@link AskUserQuestionSubmission} 提交载荷
 */
export function buildAskUserQuestionSubmission(
  parsed: ParsedAskUserQuestion,
  drafts: Readonly<Record<string, AskQuestionAnswerDraft>>,
  rawInputJson = '',
): AskUserQuestionSubmission {
  const answers: Record<string, string> = {};
  const lines: string[] = [];
  let answeredCount = 0;
  let skippedCount = 0;

  const lineSep = tAsk('replyLineSep');
  const summarySep = tAsk('summarySep');
  const skippedLabel = tAsk('skippedAnswer');

  parsed.questions.forEach((question, idx) => {
    const resolved = resolveSingleQuestionAnswer(question, drafts[question.id]);
    const isSkipped = !resolved;
    const answerText = isSkipped ? skippedLabel : resolved;
    if (isSkipped) {
      skippedCount += 1;
    } else {
      answeredCount += 1;
    }
    answers[question.question] = answerText;
    const title = question.header || question.question;
    lines.push(
      parsed.questions.length > 1
        ? `${idx + 1}. ${title}${lineSep}${answerText}`
        : `${title}${lineSep}${answerText}`,
    );
  });

  const allSkipped = answeredCount === 0;
  const baseRecord = parseJsonRecord(rawInputJson) ?? {};
  const updatedInputJson = JSON.stringify({
    ...baseRecord,
    answers,
  });

  const replyPrompt = [tAsk('replyHeader'), ...lines].join('\n');

  const rawSummary = lines.join(summarySep);
  const summaryText =
    rawSummary.length > 220 ? `${rawSummary.slice(0, 217)}…` : rawSummary;

  return {
    answers,
    summaryText: allSkipped
      ? tAsk('allSkippedSummary')
      : summaryText
        ? tAsk('answeredPrefix', { summary: summaryText })
        : tAsk('answeredFallback'),
    replyPrompt,
    updatedInputJson,
    answeredCount,
    skippedCount,
    allSkipped,
  };
}

/**
 * 构造全部题目空白跳过的标准提交载荷（用于总览页「跳过全部」或全空白直接提交）。
 */
export function buildBlankAskUserQuestionSubmission(
  parsed: ParsedAskUserQuestion,
  rawInputJson = '',
): AskUserQuestionSubmission {
  const emptyDrafts: Record<string, AskQuestionAnswerDraft> = {};
  for (const question of parsed.questions) {
    emptyDrafts[question.id] = {
      selectedOptionIds: [],
      customEnabled: false,
      customText: '',
    };
  }
  return buildAskUserQuestionSubmission(parsed, emptyDrafts, rawInputJson);
}

/**
 * 判断一条阻塞式审批是否具备承载用户直答文本的能力（`supportsRewrite` 或结构化 `select/input/editor`）。
 *
 * @remarks
 * 排除仅做工具执行前权限放行（`supportsRewrite === false` 且无结构化输入槽位）的纯权限网关审批，
 * 防止输入框直接发送的回答文本在 `ALLOW` 时被上游引擎静默忽略。
 */
export function canApprovalAcceptDirectTextReply(
  approval: PendingApproval__Output | null | undefined,
): boolean {
  if (!approval || !isAskUserQuestionToolName(approval.toolName)) return false;
  if (approval.supportsRewrite) return true;
  const kind = (approval.interactionKind || '').trim().toLowerCase();
  return kind === 'select' || kind === 'input' || kind === 'editor';
}

/**
 * 当阻塞审批式 `AskUserQuestion` 等待期间用户直接在输入框发送纯文本回复时，
 * 构造同时兼容 Claude Code（`updatedInput.answers[question]`）与 Codex（`answers[id]` / `selectedValue`）
 * 的审批裁决载荷。
 */
export function buildDirectAskQuestionApprovalPayload(
  approval: Pick<PendingApproval__Output, 'toolName' | 'inputJson' | 'supportsRewrite'>,
  directText: string,
): {
  readonly updatedInputJson?: string;
  readonly selectedValue: string;
  readonly reason: string;
} {
  const trimmed = directText.trim();
  const parsed = parseAskUserQuestionInput(approval.toolName, approval.inputJson);
  const baseRecord = parseJsonRecord(approval.inputJson) ?? {};
  let updatedInputJson: string | undefined;
  if (approval.supportsRewrite) {
    const answers: Record<string, string> = {};
    if (parsed && parsed.questions.length > 0) {
      for (const q of parsed.questions) {
        answers[q.question] = trimmed;
      }
    } else {
      answers.answer = trimmed;
    }
    updatedInputJson = JSON.stringify({
      ...baseRecord,
      answers,
    });
  }
  const summary = trimmed.length > 220 ? `${trimmed.slice(0, 217)}…` : trimmed;
  return {
    ...(updatedInputJson ? { updatedInputJson } : {}),
    selectedValue: trimmed,
    reason: summary,
  };
}

// ==============================
// 导出冗余文本清洗与回执解析辅助
// ==============================

const ASK_REPLY_HEADER_RE = /^(?:【问答确认】|\[Q&A Confirmation\]|以下是我的选择[：:])\s*$/;
const ASK_REPLY_SINGLE_LEGACY_RE = /^关于「(.+?)」[，,]?\s*我的选择是[：:]\s*([\s\S]+)$/;
const ASK_REPLY_NUMBERED_LINE_RE = /^(?:\d+[.、)）]\s*|[-*•]\s*)(.+)$/;

function splitQuestionAnswerLine(line: string): ParsedAskQuestionReplyItem | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const numMatch = ASK_REPLY_NUMBERED_LINE_RE.exec(trimmed);
  const content = (numMatch ? numMatch[1] : trimmed).trim();
  if (!content) return null;

  // 优先匹配全角冒号，其次匹配半角冒号（跳过 URL 中的 ://）。
  const cnColonIdx = content.indexOf('：');
  let splitIdx = cnColonIdx;
  if (splitIdx < 0) {
    const enMatch = /:/.exec(content);
    if (enMatch && !content.slice(enMatch.index).startsWith('://')) {
      splitIdx = enMatch.index;
    }
  }
  if (splitIdx <= 0) return null;

  const question = content.slice(0, splitIdx).trim();
  const answer = content.slice(splitIdx + 1).trim();
  if (!question || !answer) return null;
  const skipped = isSkippedAskQuestionAnswer(answer);
  return skipped ? { question, answer, skipped: true } : { question, answer };
}

/**
 * 解析由 `AskUserQuestionCard` 提交生成的结构化问答确认消息。
 *
 * @remarks
 * 同时兼容新版标准格式（`【问答确认】\n1. 问题：答案`）与既有历史格式
 * （`以下是我的选择：\n1. 问题：答案` 及 `关于「问题」，我的选择是：答案`），
 * 使对话时间线将其作为独特决策确认块而非普通用户输入气泡展示。
 */
export function parseAskUserQuestionReplyMessage(text: string): ParsedAskQuestionReply | null {
  const trimmed = (text || '').trim();
  if (!trimmed) return null;

  const legacySingle = ASK_REPLY_SINGLE_LEGACY_RE.exec(trimmed);
  if (legacySingle) {
    const question = legacySingle[1].trim();
    const answer = legacySingle[2].trim();
    if (question && answer) {
      const skipped = isSkippedAskQuestionAnswer(answer);
      return {
        items: [skipped ? { question, answer, skipped: true } : { question, answer }],
        ...(skipped ? { allSkipped: true } : {}),
      };
    }
  }

  const rawLines = trimmed.split(/\r?\n/);
  if (rawLines.length < 2 || !ASK_REPLY_HEADER_RE.test(rawLines[0]!.trim())) {
    return null;
  }

  const items: ParsedAskQuestionReplyItem[] = [];
  for (let i = 1; i < rawLines.length; i++) {
    const line = rawLines[i]!.trim();
    if (!line) continue;
    const parsedLine = splitQuestionAnswerLine(line);
    if (parsedLine) {
      items.push(parsedLine);
    } else if (items.length > 0) {
      // 续行附加到上一条答案
      const last = items[items.length - 1]!;
      items[items.length - 1] = {
        question: last.question,
        answer: `${last.answer}\n${line}`,
      };
    } else {
      return null;
    }
  }

  if (items.length === 0) return null;
  const allSkipped = items.every((item) => Boolean(item.skipped));
  return allSkipped ? { items, allSkipped: true } : { items };
}

function normalizeQuestionLineForMatch(raw: string): string {
  return raw
    .trim()
    .replace(/^#+\s*/, '')
    .replace(/^(?:[-*•]\s*)?(?:\[\s*(?:\d+|[xX ]?)\s*\]\s*|\d+[.、)）]\s*|[A-Za-z][.、)）]\s*)?/, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const OPTION_LIST_PREFIX_RE = /^\s*(?:[-*•]\s*(?:\[\s*(?:\d+|[xX ]?)\s*\]\s*)?|\[\s*\d+\s*\]\s*|\d+[.、)）]\s*)/;
const TRAILING_QUESTION_HINT_RE =
  /^(?:请(?:直接)?(?:回复|选择|输入|确认).*|可多选.*|支持多选.*|\(?select all that apply\)?\.?)$/i;

/**
 * 清洗上游 Harness 在 `ask_question` / `AskUserQuestion` 工具调用后重复回吐的纯文本题目与编号选项列表。
 *
 * @remarks
 * - 精准匹配并移除与 `parsedList` 题干及选项重合的回退文本块，避免卡片上方重复输出一模一样的纯文本列表；
 * - 若模型在提问前还附带了有价值的调研说明或背景铺垫，完整保留该说明段落；
 * - 若整段正文全部由重复的题目与选项构成，则返回空字符串以便上层跳过渲染。
 */
export function stripRedundantAskQuestionFallbackText(
  assistantText: string,
  parsedList: readonly ParsedAskUserQuestion[],
): string {
  const source = assistantText || '';
  if (!source.trim() || parsedList.length === 0) {
    return source;
  }

  const questionNorms: string[] = [];
  const optionNorms: string[] = [];

  for (const parsed of parsedList) {
    for (const q of parsed.questions) {
      const qNorm = normalizeQuestionLineForMatch(q.question);
      if (qNorm.length >= 4) {
        questionNorms.push(qNorm);
      }
      for (const opt of q.options) {
        const labelNorm = normalizeQuestionLineForMatch(opt.label);
        const rawNorm = normalizeQuestionLineForMatch(opt.rawValue);
        if (labelNorm.length >= 2) optionNorms.push(labelNorm);
        if (rawNorm.length >= 2 && rawNorm !== labelNorm) optionNorms.push(rawNorm);
      }
    }
  }

  if (questionNorms.length === 0) {
    return source;
  }

  const isMatchedQuestionLine = (norm: string): boolean =>
    norm.length >= 4 &&
    questionNorms.some((qNorm) => norm === qNorm || norm.includes(qNorm) || qNorm.includes(norm));

  const isMatchedOptionLine = (rawLine: string, norm: string): boolean => {
    if (!norm) return false;
    if (
      optionNorms.some(
        (optNorm) =>
          norm === optNorm ||
          (OPTION_LIST_PREFIX_RE.test(rawLine) &&
            (norm.includes(optNorm) || optNorm.includes(norm))),
      )
    ) {
      return true;
    }
    if (OPTION_LIST_PREFIX_RE.test(rawLine) && /^(?:other|其他|自定义)/i.test(norm)) {
      return true;
    }
    return false;
  };

  const lines = source.split(/\r?\n/);
  const kept: string[] = [];
  let inMatchedQuestionBlock = false;
  let strippedAnyQuestion = false;

  for (const line of lines) {
    const trimmed = line.trim();
    const norm = normalizeQuestionLineForMatch(trimmed);

    if (!trimmed) {
      if (inMatchedQuestionBlock) {
        inMatchedQuestionBlock = false;
        continue;
      }
      kept.push(line);
      continue;
    }

    if (isMatchedQuestionLine(norm)) {
      inMatchedQuestionBlock = true;
      strippedAnyQuestion = true;
      continue;
    }

    if (inMatchedQuestionBlock) {
      if (isMatchedOptionLine(trimmed, norm) || TRAILING_QUESTION_HINT_RE.test(trimmed)) {
        continue;
      }
      inMatchedQuestionBlock = false;
    }

    if (OPTION_LIST_PREFIX_RE.test(trimmed) && isMatchedOptionLine(trimmed, norm)) {
      strippedAnyQuestion = true;
      continue;
    }

    kept.push(line);
  }

  if (!strippedAnyQuestion) {
    return source;
  }

  const cleanedLines = kept
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!cleanedLines) {
    return '';
  }

  // 若移除所有题目块后仅剩一句纯引导语（如「请确认上述问题后继续。」），一并收敛。
  const nonEmptyRemaining = cleanedLines
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (
    nonEmptyRemaining.length === 1 &&
    TRAILING_QUESTION_HINT_RE.test(nonEmptyRemaining[0]!)
  ) {
    return '';
  }

  return cleanedLines;
}

/**
 * 计算问答分步向导的下一步索引（单题不设总览页保持在 `0`，多题支持逐题推进及总览页封顶）。
 */
export function resolveNextAskQuestionStep(currentStep: number, totalQuestions: number): number {
  if (totalQuestions <= 1) return 0;
  return Math.min(totalQuestions, Math.max(0, currentStep + 1));
}

/** 实时态非阻塞交互问答（需停靠至输入舱顶沿 DockedRim 托盘）的定位信息。 */
export interface PendingTurnAskQuestion {
  readonly turnId: string;
  readonly tool: ToolCallTimelineItem;
  readonly parsed: ParsedAskUserQuestion;
}

const CONTEXT_DELTA_PREFIX_RE =
  /^[ \t]*【本轮上下文变更[：:]\s*[^】]+】(?:[ \t]*\r?\n+([\s\S]*)|[ \t]*)$/;

function stripContextDeltaPrefix(text: string): string {
  const match = CONTEXT_DELTA_PREFIX_RE.exec(text);
  return match ? (match[1] ?? '').trim() : text;
}

/** 判断指定轮次是否以交互式问答回执消息开场（用于通知上一轮收敛末尾提问步骤，bugs/0092）。 */
export function turnStartsWithAskQuestionReply(turn: TimelineTurn | null | undefined): boolean {
  if (!turn || turn.items.length === 0) return false;
  for (const item of turn.items) {
    if (item.kind === 'user' || item.kind === 'steer' || item.kind === 'follow_up') {
      if (item.kind === 'user' && item.attachments?.length) return false;
      const body = item.kind === 'user' ? stripContextDeltaPrefix(item.text) : item.text;
      return Boolean(parseAskUserQuestionReplyMessage(body));
    }
    break;
  }
  return false;
}

/**
 * 从当前会话的最新一轮提取尚未作答的实时态交互问答（用于停靠在输入舱顶沿 `DockedRim`，bugs/0092）。
 *
 * @remarks
 * - 若最新提问已被审批通道接管（`blockedQuestionToolIds`）、本地已提交（`submittedQuestionIds`），
 *   或同一轮中在该提问之后已出现问答回执消息，均返回 `null`。
 */
/**
 * 判断一条已进入 `completed` 状态的 `ask_question` 工具调用是否实际仍属于“非阻塞等待用户答复”态（BUG 0097）。
 *
 * @remarks
 * Antigravity / ACP 等非阻塞式提问工具在发出提问后会立刻返回 `ToolCallCompleted` 并结算本段，
 * 随后等待用户通过下一轮输入作答；相反，若工具调用失败、输出已明确包含用户答复、或其后已出现新的非提问工具，
 * 则表明该提问已经解决，不得再重复弹窗或阻塞队列。
 */
const PLACEHOLDER_ANSWER_VALUE_RE =
  /^(?:pending|waiting(?:_for_user)?|null|none|\{\}|\[\]|nil)(?:\s+.*)?$/i;

function isMeaningfulAnswerValue(value: unknown): boolean {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 && !PLACEHOLDER_ANSWER_VALUE_RE.test(trimmed);
  }
  if (Array.isArray(value)) {
    return value.some((entry) => isMeaningfulAnswerValue(entry));
  }
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).some((entry) =>
      isMeaningfulAnswerValue(entry),
    );
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return true;
  }
  return false;
}

function isCompletedNonBlockingQuestionStillPending(
  item: Extract<TimelineTurn['items'][number], { kind: 'tool_call' }>,
  sawSubsequentToolCall: boolean,
): boolean {
  if (item.isError || sawSubsequentToolCall) return false;
  const output = (item.output ?? '').trim();
  if (!output) return true;
  if (parseAskUserQuestionReplyMessage(output)) return false;
  // BUG 0204 (N1): 结构化 JSON 先按值判非空有效答案——既承认 {"answers":{"Q":"A"}} 已作答，
  // 又杜绝 {"status":"pending","answers":{}}、{"answers":null}、{"selected_value":null} 遭正则误杀。
  if (output.startsWith('{') && output.endsWith('}')) {
    try {
      const parsed = JSON.parse(output) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        for (const key of ['answers', 'answer', 'selected_value', 'selectedValue']) {
          if (key in record && isMeaningfulAnswerValue(record[key])) {
            return false;
          }
        }
        return !/\buser\s+(?:has\s+)?answered\b|用户已回答|已选择/i.test(output);
      }
    } catch {
      // 非合法 JSON，继续走纯文本启发式检查
    }
  }
  // BUG 0204 (N1): 严禁匹配裸「用户回答」（误杀「请等待用户回答」）或句中 `answer:`（误杀 `"Waiting for user's answer: ..."`）。
  if (/\b(?:user\s+(?:has\s+)?answered|selected_value|selectedValue)\b|用户已回答|已选择/i.test(output)) {
    return false;
  }
  if (
    /^\s*(?:answers?|a1)\s*:\s*(?!(?:pending|waiting(?:_for_user)?|null|none|\{\}|\[\]|nil)(?:[\s,"'}\]|]|$))["']?\S/im.test(
      output,
    )
  ) {
    return false;
  }
  return true;
}

function collectAnsweredQuestionNormsBeforeIndex(
  items: readonly TimelineTurn['items'][number][],
  endExclusive: number,
): Set<string> | null {
  let answered: Set<string> | null = null;
  for (let i = 0; i < endExclusive; i += 1) {
    const entry = items[i];
    if (!entry) continue;
    if (entry.kind !== 'user' && entry.kind !== 'steer' && entry.kind !== 'follow_up') {
      continue;
    }
    const body = entry.kind === 'user' ? stripContextDeltaPrefix(entry.text) : entry.text;
    const reply = parseAskUserQuestionReplyMessage(body);
    if (!reply) continue;
    if (answered === null) answered = new Set<string>();
    for (const qa of reply.items) {
      const norm = normalizeQuestionLineForMatch(qa.question);
      if (norm) answered.add(norm);
    }
  }
  return answered;
}

function isParsedQuestionCoveredByAnsweredSet(
  parsed: ParsedAskUserQuestion | null,
  answeredNorms: ReadonlySet<string> | null,
): boolean {
  if (!parsed || parsed.questions.length === 0 || !answeredNorms || answeredNorms.size === 0) {
    return false;
  }
  return parsed.questions.every((q) => {
    const norm = normalizeQuestionLineForMatch(q.question);
    return Boolean(norm && answeredNorms.has(norm));
  });
}

function isNonBlockingSubsequentTool(
  item: Extract<TimelineTurn['items'][number], { kind: 'tool_call' }>,
): boolean {
  return Boolean(item.toolMeta?.synthetic) || isPlanTrackingToolCall(item.toolName);
}

function collectResolvedApprovalToolCallIds(turn: TimelineTurn): Set<string> {
  const ids = new Set<string>();
  for (const item of turn.items) {
    if (item.kind === 'approval_resolved' && item.toolCallId) {
      ids.add(item.toolCallId);
    }
  }
  return ids;
}

function isQuestionToolSettledByApproval(
  item: Extract<TimelineTurn['items'][number], { kind: 'tool_call' }>,
  resolvedApprovalToolCallIds: ReadonlySet<string>,
): boolean {
  if (item.approvalGranted || Boolean(item.approvalId)) {
    return true;
  }
  return Boolean(item.toolCallId && resolvedApprovalToolCallIds.has(item.toolCallId));
}

/**
 * 判断某历史轮次是否属于「未送达上游 / 零助手响应的失败孤儿轮次」（BUG 0159）。
 *
 * @remarks
 * 当上游在提问等待态拒收消息（如 ACP `-32602`）或启动失败导致本轮以 `failed` 终态落库、
 * 且轮内没有任何助手文本、思考链、工具调用或审批回执时，视为未送达上游的失败轮次：
 * 既不得冲掉上一轮仍在等待的 `AskUserQuestionCard`，也应在时间线中显式标记未送达提示。
 */
export function isUndeliveredFailedTurn(turn: TimelineTurn | null | undefined): boolean {
  if (!turn || turn.status !== 'failed') return false;
  return !turn.items.some(
    (item) =>
      item.kind === 'assistant' ||
      item.kind === 'thinking' ||
      item.kind === 'tool_call' ||
      item.kind === 'approval_resolved',
  );
}

/** {@link findPendingTurnAskQuestion} 与 {@link hasPendingAskQuestionDecision} 共享的判定选项。 */
export interface PendingAskQuestionOptions {
  /** 已进入阻塞审批通道、无需再渲染非阻塞问答卡的 `toolCallId` 集合。 */
  readonly blockedQuestionToolIds?: ReadonlySet<string>;
  /** 本会话已提交作答的 `toolCallId` 列表。 */
  readonly submittedQuestionIds?: readonly string[];
  /** 在途乐观隐藏的阻塞式提问审批关联的 toolCallId 集合（无 toolCallId 时包含 `'__ask_question_dismissed__'`），防止降级复活为非阻塞问答卡或把侧栏反写回「需处理」。 */
  readonly dismissedQuestionToolIds?: ReadonlySet<string>;
  /** 来自 Daemon 权威 `SessionRuntimeState.waitingForDecision` 的实时决策等待标记（BUG 0159）。 */
  readonly runtimeWaitingForDecision?: boolean;
  /** 来自 Daemon 权威 `SessionRuntimeState.waitingDecisionTurnId` 的原始提问回合 ID（BUG 0159）。 */
  readonly runtimeWaitingDecisionTurnId?: string;
}

function resolveDecisionCandidateTurn(
  committedTurns: readonly TimelineTurn[],
  activeTurn: TimelineTurn | null,
  options?: PendingAskQuestionOptions,
): TimelineTurn | null {
  const authoritativeTurnId = options?.runtimeWaitingDecisionTurnId?.trim() ?? '';
  if (authoritativeTurnId && options?.runtimeWaitingForDecision !== false) {
    if (activeTurn?.turnId === authoritativeTurnId) return activeTurn;
    for (let i = committedTurns.length - 1; i >= 0; i -= 1) {
      const candidate = committedTurns[i];
      if (candidate?.turnId === authoritativeTurnId) return candidate;
    }
  }

  if (activeTurn) return activeTurn;

  // 跳过尾部连续的未送达失败轮次，确保上游拒单落库的孤儿失败轮绝不冲掉仍在等待的问答卡片（BUG 0159）。
  for (let i = committedTurns.length - 1; i >= 0; i -= 1) {
    const candidate = committedTurns[i];
    if (!candidate) continue;
    if (isUndeliveredFailedTurn(candidate)) continue;
    return candidate;
  }
  return null;
}

/**
 * 从最新候选回合中查找尚未得到答复的非阻塞 `AskUserQuestion` / `ask_question` 工具调用并解析题目结构。
 *
 * @param committedTurns - 已提交的历史回合列表
 * @param activeTurn - 当前正在运行或待收敛的活跃回合（为空时扫描尾部非孤儿失败回合）
 * @param options - 阻塞审批屏蔽、已提交/已关闭集合及服务端权威等待态选项
 * @returns 待回答的问答元数据；无待回答提问时返回 `null`
 */
export function findPendingTurnAskQuestion(
  committedTurns: readonly TimelineTurn[],
  activeTurn: TimelineTurn | null,
  options?: PendingAskQuestionOptions,
): PendingTurnAskQuestion | null {
  const latestTurn = resolveDecisionCandidateTurn(committedTurns, activeTurn, options);
  if (!latestTurn || latestTurn.status === 'aborted') return null;

  const blocked = options?.blockedQuestionToolIds;
  if (blocked?.has('__ask_question_pending__')) return null;
  const dismissed = options?.dismissedQuestionToolIds;
  if (
    dismissed?.has('__ask_question_dismissed__') ||
    (latestTurn.turnId && dismissed?.has(`__ask_question_dismissed_turn__:${latestTurn.turnId}`))
  ) {
    return null;
  }
  const submitted = options?.submittedQuestionIds ?? [];
  const resolvedApprovalToolCallIds = collectResolvedApprovalToolCallIds(latestTurn);

  let sawSubsequentToolCall = false;
  for (let i = latestTurn.items.length - 1; i >= 0; i -= 1) {
    const item = latestTurn.items[i];
    if (!item) continue;
    // 若在最新提问之后已出现用户/追问问答回执，则该问答已经完成，不再弹出实时托盘。
    if (item.kind === 'user' || item.kind === 'steer' || item.kind === 'follow_up') {
      const body = item.kind === 'user' ? stripContextDeltaPrefix(item.text) : item.text;
      if (parseAskUserQuestionReplyMessage(body)) {
        return null;
      }
      continue;
    }
    if (item.kind !== 'tool_call') continue;
    const isQuestionTool =
      isAskUserQuestionToolName(item.toolName) || Boolean(parseAskUserQuestionInput(item.toolName, item.inputJson));
    if (!isQuestionTool) {
      if (!isNonBlockingSubsequentTool(item)) {
        sawSubsequentToolCall = true;
      }
      continue;
    }
    if (isQuestionToolSettledByApproval(item, resolvedApprovalToolCallIds)) {
      continue;
    }
    if (
      item.status === 'completed' &&
      !isCompletedNonBlockingQuestionStillPending(item, sawSubsequentToolCall)
    ) {
      continue;
    }
    if (submitted.includes(item.toolCallId)) continue;
    if (dismissed?.has(item.toolCallId)) continue;
    if (blocked?.has(item.toolCallId)) continue;
    const parsed = parseAskUserQuestionInput(item.toolName, item.inputJson);
    if (parsed) {
      // BUG 0092 + BUG 0204 (#5c): 若同轮更早出现的问答回执已覆盖该提问的全部题目（如回执后落定的重复终态工具帧），
      // 跳过它；若为同轮 Steer 作答旧题后发起的全新题目，则保留并弹出。
      if (
        isParsedQuestionCoveredByAnsweredSet(
          parsed,
          collectAnsweredQuestionNormsBeforeIndex(latestTurn.items, i),
        )
      ) {
        continue;
      }
      return { turnId: latestTurn.turnId, tool: item, parsed };
    }
  }
  return null;
}

const EMPTY_PENDING_QUESTION_IDS: readonly string[] = [];
const pendingQuestionCandidatesCache = new WeakMap<TimelineTurn, readonly string[]>();

/**
 * 对单轮不可变 `TimelineTurn` 执行一次倒序扫描并缓存未决问答 `toolCallId` 列表（`BUG 0189` R5）。
 *
 * @remarks
 * - 同帧内 `session.store.isViewWaitingForDecision`、`ProjectTree` 与 `SessionChatPage` 持相同 `TimelineTurn`
 *   引用重复调用时 O(1) 命中 `WeakMap`；
 * - 常规不含 `ask_question` 工具的流式回合仅做单遍倒序检查，不分配 `Set`、不执行多余遍历。
 */
function resolveTurnPendingQuestionToolCallIds(turn: TimelineTurn): readonly string[] {
  const cached = pendingQuestionCandidatesCache.get(turn);
  if (cached !== undefined) return cached;

  let resolvedApprovalIds: Set<string> | null = null;
  let sawSubsequentToolCall = false;
  let candidates: string[] | null = null;

  for (let i = turn.items.length - 1; i >= 0; i -= 1) {
    const item = turn.items[i];
    if (!item) continue;
    if (item.kind === 'user' || item.kind === 'steer' || item.kind === 'follow_up') {
      const body = item.kind === 'user' ? stripContextDeltaPrefix(item.text) : item.text;
      if (parseAskUserQuestionReplyMessage(body)) {
        break;
      }
      continue;
    }
    if (item.kind !== 'tool_call') continue;
    const isQuestionTool =
      isAskUserQuestionToolName(item.toolName) || Boolean(parseAskUserQuestionInput(item.toolName, item.inputJson));
    if (!isQuestionTool) {
      if (!isNonBlockingSubsequentTool(item)) {
        sawSubsequentToolCall = true;
      }
      continue;
    }
    if (resolvedApprovalIds === null) {
      resolvedApprovalIds = collectResolvedApprovalToolCallIds(turn);
    }
    if (isQuestionToolSettledByApproval(item, resolvedApprovalIds)) {
      continue;
    }
    if (item.status === 'completed') {
      if (!isCompletedNonBlockingQuestionStillPending(item, sawSubsequentToolCall)) {
        continue;
      }
    }
    const parsed = parseAskUserQuestionInput(item.toolName, item.inputJson);
    if (
      parsed &&
      isParsedQuestionCoveredByAnsweredSet(
        parsed,
        collectAnsweredQuestionNormsBeforeIndex(turn.items, i),
      )
    ) {
      continue;
    }
    if (candidates === null) candidates = [];
    candidates.push(item.toolCallId);
  }

  const result = candidates ?? EMPTY_PENDING_QUESTION_IDS;
  pendingQuestionCandidatesCache.set(turn, result);
  return result;
}

/**
 * 提取当前候选回合中仍处于未决状态的提问 `toolCallId` 列表，供 Store 快照对账回收陈旧抑制项（`BUG 0204` #5b）。
 */
export function collectCandidatePendingQuestionToolIds(
  committedTurns: readonly TimelineTurn[],
  activeTurn: TimelineTurn | null,
  options?: Pick<
    PendingAskQuestionOptions,
    'runtimeWaitingForDecision' | 'runtimeWaitingDecisionTurnId'
  >,
): readonly string[] {
  const latestTurn = resolveDecisionCandidateTurn(committedTurns, activeTurn, options);
  if (!latestTurn || latestTurn.status === 'aborted') {
    return EMPTY_PENDING_QUESTION_IDS;
  }
  return resolveTurnPendingQuestionToolCallIds(latestTurn);
}

/**
 * 判断本地已提交/乐观隐藏集合是否**精准命中**当前候选回合的待答提问（`BUG 0204` #5b）。
 *
 * @remarks
 * 避免历史会话残留的旧 `submittedQuestionIds` 仅因数组非空就一刀切抹杀后续新轮次的 `runtimeWaitingForDecision`。
 */
export function hasActiveLocalQuestionSuppression(
  committedTurns: readonly TimelineTurn[],
  activeTurn: TimelineTurn | null,
  options?: PendingAskQuestionOptions,
): boolean {
  const dismissed = options?.dismissedQuestionToolIds;
  const submitted = options?.submittedQuestionIds;
  if ((!dismissed || dismissed.size === 0) && (!submitted || submitted.length === 0)) {
    return false;
  }
  if (dismissed?.has('__ask_question_dismissed__')) {
    return true;
  }
  const latestTurn = resolveDecisionCandidateTurn(committedTurns, activeTurn, options);
  if (!latestTurn || latestTurn.status === 'aborted') {
    return false;
  }
  if (latestTurn.turnId && dismissed?.has(`__ask_question_dismissed_turn__:${latestTurn.turnId}`)) {
    return true;
  }
  const candidates = resolveTurnPendingQuestionToolCallIds(latestTurn);
  for (let i = 0; i < candidates.length; i += 1) {
    const toolCallId = candidates[i]!;
    if (dismissed?.has(toolCallId) || submitted?.includes(toolCallId)) {
      return true;
    }
  }
  return false;
}

/**
 * 判断当前会话最新回合是否存在尚未作答的 `AskUserQuestion` / `ask_question` 待用户决策工具调用。
 *
 * @remarks
 * 专用于本机待发队列门控（`hasBlockingGate`）：比 {@link findPendingTurnAskQuestion} 更保守——
 * 只要最新一轮中出现尚未完成（或非阻塞式已完成但尚待用户答复）的问答工具调用（即便 `inputJson` 仍在流式拼接中），
 * 即刻返回 `true`，杜绝回合收敛瞬间待发队列抢先自动发出而冲掉用户决策。
 */
export function hasPendingAskQuestionDecision(
  committedTurns: readonly TimelineTurn[],
  activeTurn: TimelineTurn | null,
  options?: PendingAskQuestionOptions,
): boolean {
  const blocked = options?.blockedQuestionToolIds;
  if (blocked?.has('__ask_question_pending__')) return true;
  const dismissed = options?.dismissedQuestionToolIds;
  if (dismissed?.has('__ask_question_dismissed__')) return false;

  const latestTurn = resolveDecisionCandidateTurn(committedTurns, activeTurn, options);
  if (!latestTurn) {
    return options?.runtimeWaitingForDecision === true;
  }
  if (latestTurn.status === 'aborted') {
    return false;
  }
  if (latestTurn.turnId && dismissed?.has(`__ask_question_dismissed_turn__:${latestTurn.turnId}`)) {
    return false;
  }

  const candidates = resolveTurnPendingQuestionToolCallIds(latestTurn);
  if (candidates.length === 0) {
    return options?.runtimeWaitingForDecision === true;
  }

  const submitted = options?.submittedQuestionIds ?? [];
  for (let i = 0; i < candidates.length; i += 1) {
    const toolCallId = candidates[i]!;
    if (submitted.includes(toolCallId)) continue;
    if (dismissed?.has(toolCallId)) continue;
    if (blocked?.has(toolCallId)) return true;
    return true;
  }
  return options?.runtimeWaitingForDecision === true;
}

// ==============================
// 问答草稿内存保持（支持浮层暂收后无损恢复）
// ==============================

/** 单个问答实例在浮层收起/重展期间暂存的草稿与当前步骤快照。 */
export interface CachedAskQuestionDraftState {
  readonly signature: string;
  readonly drafts: Record<string, AskQuestionAnswerDraft>;
  readonly activeStep: number;
  readonly skippedQuestionIds?: readonly string[];
}

const MAX_CACHED_ASK_DRAFT_ENTRIES = 32;
const askQuestionDraftCache = new Map<string, CachedAskQuestionDraftState>();

/**
 * 读取指定提问键暂存的草稿与步骤快照（校验题目签名一致后返回）。
 */
export function readCachedAskQuestionState(
  cacheKey: string | undefined,
  signature: string,
): CachedAskQuestionDraftState | null {
  if (!cacheKey) return null;
  const cached = askQuestionDraftCache.get(cacheKey);
  if (!cached || cached.signature !== signature) return null;
  return cached;
}

/**
 * 写入指定提问键的草稿与步骤快照，供用户点击「暂收」回看上下文后再展开时无损恢复。
 */
export function writeCachedAskQuestionState(
  cacheKey: string | undefined,
  state: CachedAskQuestionDraftState,
): void {
  if (!cacheKey) return;
  if (askQuestionDraftCache.has(cacheKey)) {
    askQuestionDraftCache.delete(cacheKey);
  }
  askQuestionDraftCache.set(cacheKey, state);
  if (askQuestionDraftCache.size > MAX_CACHED_ASK_DRAFT_ENTRIES) {
    const oldest = askQuestionDraftCache.keys().next().value;
    if (oldest !== undefined) {
      askQuestionDraftCache.delete(oldest);
    }
  }
}

/**
 * 清理指定提问键暂存的草稿快照（提交成功或取消后调用）。
 */
export function clearCachedAskQuestionState(cacheKey: string | undefined): void {
  if (!cacheKey) return;
  askQuestionDraftCache.delete(cacheKey);
}
