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
  /** 问题正文到已选答案文本的映射（与 Claude Code `answers` 结构兼容）。 */
  readonly answers: Readonly<Record<string, string>>;
  /** 面向对话时间线与审批横幅展示的简洁人类摘要。 */
  readonly summaryText: string;
  /** 非阻塞对话问询回传至新一轮对话的完整格式化回复文本。 */
  readonly replyPrompt: string;
  /** 支持参数改写的审批通道使用的更新后输入负载文本。 */
  readonly updatedInputJson: string;
}

// ==============================
// 导出工具识别与解析函数
// ==============================

const RECOMMENDATION_PREFIX_RE =
  /^\s*(?:\(\s*recommended\s*\)|\[\s*recommended\s*\]|（\s*推荐\s*）|\(\s*推荐\s*\))\s*[:：\-—]?\s*/i;
const RECOMMENDATION_SUFFIX_RE =
  /\s*(?:[:：\-—]?\s*)?(?:\(\s*recommended\s*\)|\[\s*recommended\s*\]|（\s*推荐\s*）|\(\s*推荐\s*\))\s*$/i;

/**
 * 判断工具名称是否属于交互式向用户提问工具（如 `ask_question` 或 `AskUserQuestion`）。
 *
 * @param toolName - 原始工具名称
 * @returns 若匹配交互提问工具则返回 `true`
 */
export function isAskUserQuestionToolName(toolName: string): boolean {
  const normalized = (toolName || '').trim().toLowerCase();
  if (!normalized) return false;
  return (
    normalized === 'ask_question' ||
    normalized === 'askuserquestion' ||
    normalized === 'ask_user_question' ||
    normalized.endsWith(':ask_question') ||
    normalized.endsWith('.ask_question') ||
    normalized.endsWith(':askuserquestion') ||
    normalized.endsWith('.askuserquestion') ||
    normalized.includes('askuserquestion')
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
    : typeof record.question === 'string'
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

/**
 * 将用户填写的全部问题答案汇总为结构化提交载荷。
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

  parsed.questions.forEach((question, idx) => {
    const answer = resolveSingleQuestionAnswer(question, drafts[question.id]);
    if (!answer) return;
    answers[question.question] = answer;
    const title = question.header || question.question;
    lines.push(parsed.questions.length > 1 ? `${idx + 1}. ${title}：${answer}` : `${title}：${answer}`);
  });

  const baseRecord = parseJsonRecord(rawInputJson) ?? {};
  const updatedInputJson = JSON.stringify({
    ...baseRecord,
    answers,
  });

  const replyPrompt =
    lines.length === 1 && parsed.questions.length === 1
      ? `关于「${parsed.questions[0].header || parsed.questions[0].question}」，我的选择是：${
          Object.values(answers)[0] ?? ''
        }`
      : ['以下是我的选择：', ...lines].join('\n');

  const rawSummary = lines.join('；');
  const summaryText =
    rawSummary.length > 220 ? `${rawSummary.slice(0, 217)}…` : rawSummary;

  return {
    answers,
    summaryText: summaryText ? `已回答：${summaryText}` : '已完成问答确认',
    replyPrompt,
    updatedInputJson,
  };
}
