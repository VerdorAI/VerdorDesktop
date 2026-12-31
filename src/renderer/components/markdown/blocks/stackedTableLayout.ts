/**
 * `[Renderer]` 长文分块表格（`stacked`）二维排版自适应算法与字体测量辅助（`design/0023`）。
 *
 * @remarks
 * 针对建筑账本分块表「左栏列标题 + 单根垂直中轴 + 右栏正文」布局，联合全部列标题宽度、
 * 全部单元格正文分布与容器实时宽度，在弹性双栏边界内求解使整表视觉代价最小的统一竖线位置：
 * - 短标题自动收紧，把宝贵横向宽度还给右侧长正文；
 * - 中长标题在空间允许时弹性右移竖线（常规/宽容器上限 `48%`，绝对封顶 `32em`），
 *   重点消除「左标题频繁折行把行高撑开、右侧反倒空出一大片」的视觉失衡；
 * - 遇到单列离群超长标题且右侧全为长段落时，自动权衡总行数，避免盲目拉满压碎右侧正文；
 * - 同步计算序槽宽（兼容 `01–99` 与 `100+`）与容器紧缩内边距，零 React 依赖，SSR 与浏览器同源。
 */

import type * as React from 'react';

// ==============================
// 导出类型定义与基础常量
// ==============================

/** 长文分块表格左栏（列标题）自适应求解输入参数。 */
export interface StackedTableLayoutInput {
  /** 表头列标题纯文本列表（决定左栏重复标签集合）。 */
  readonly headers: readonly string[];
  /** 数据行单元格纯文本二维矩阵（用于评估右侧正文换行与留白代价）。 */
  readonly rows: readonly (readonly string[])[];
  /**
   * 表格容器当前内联宽度（单位：`em = containerWidthPx / proseFontSizePx`）。
   * 省略时按标准中廊参考宽度求解，并搭配 CSS `cqi` 容器查询作为首帧/SSR 兜底。
   */
  readonly containerWidthEm?: number;
  /**
   * 浏览器通过真实计算字体测得的各列标题单行净宽（单位：`em`，已折算为正文字号基准）。
   * 未提供或长度不匹配时自动回退至精细字符分类加权估算。
   */
  readonly measuredHeaderWidthsEm?: readonly number[];
  /**
   * 同一容器宽度与同一表头下的上一次左列宽（单位：`em`）。
   * 传入时启用流式滞回保护，避免流式逐字输出期间竖线因微小波动频繁左右跳动。
   */
  readonly previousLabelColEm?: number;
}

/** 长文分块表格自适应求解结果（全部尺寸以正文 `em` 为基准）。 */
export interface StackedTableLayoutResult {
  /** 求解出的最优左列总宽（含左序槽、标题区、右内边距与中轴线宽，单位 `em`）。 */
  readonly labelColEm: number;
  /** 允许的最小左列宽（单位 `em`）。 */
  readonly minLabelColEm: number;
  /** 允许的最大左列宽（单位 `em`）。 */
  readonly maxLabelColEm: number;
  /** 未测得容器实时宽度时用于 CSS `cqi` 容器查询封顶的最大占比（百分比整数，如 `48`）。 */
  readonly maxContainerPct: number;
  /** 左侧序槽占用的左内边距（单位 `em`，兼容 2 位与 3 位序号及窄容器）。 */
  readonly indexSlotEm: number;
  /** 标题文字到垂直中轴的右内边距（单位 `em`）。 */
  readonly labelPadRightEm: number;
  /** 垂直中轴到右侧正文的左内边距（单位 `em`）。 */
  readonly bodyPadStartEm: number;
  /** 估算的每条记录平均总视觉行数（可用于调试与单测断言）。 */
  readonly estimatedLinesPerRecord: number;
  /** 估算的每条记录平均因左标题折行撑出的右侧空白行数。 */
  readonly estimatedWastedRightLines: number;
}

/** 浏览器真实字体测量返回的字号与各列标题净宽。 */
export interface BrowserHeaderMeasurement {
  /** 表格容器当前正文字号（px）。 */
  readonly fontSizePx: number;
  /** 各列标题在当前计算字体下的单行净宽（单位 `em`，含安全余量）。 */
  readonly headerWidthsEm: readonly number[];
}

/** 未测得容器实时宽度时的默认参考容器宽度（对应 `chat-prose` 740px / 15px ≈ 49.3em）。 */
export const DEFAULT_STACKED_CONTAINER_WIDTH_EM = 49.3;
/** 常规/宽容器弹性双栏左栏占比上限（48%）。 */
export const STACKED_LABEL_MAX_RATIO_REGULAR = 0.48;
/** 窄容器（`< 36em`）左栏占比上限（44%），保护窄侧栏与浮卡右侧阅读宽。 */
export const STACKED_LABEL_MAX_RATIO_COMPACT = 0.44;
/** 超宽屏/全屏左栏绝对宽度封顶（`32em` ≈ 480px，避免超宽视口无谓拉长左栏）。 */
export const STACKED_LABEL_ABSOLUTE_MAX_EM = 32;
/** 标题字号相对正文字号的缩放比（与 `markdown.css` 中 `td::before { font-size: 0.88em }` 同步）。 */
export const STACKED_LABEL_FONT_SCALE = 0.88;

// ==============================
// 私有几何参数、字符宽度估算与断行模拟
// ==============================

/** 窄容器切换阈值（`36em` ≈ 540px）。 */
const COMPACT_CONTAINER_THRESHOLD_EM = 36;
/** 常规容器右侧正文区至少保留的净阅读宽度（`20em` ≈ 300px）。 */
const MIN_REGULAR_BODY_COL_EM = 20;
/** 左栏视觉舒适线（超过 38% 启用温和二次阻力，仅在显著消空洞/降总高时弹性放宽至 48%）。 */
const COMFORTABLE_LABEL_RATIO = 0.38;
/** 竖线中轴占用宽度（约 1px ≈ 0.08em）。 */
const DIVIDER_WIDTH_EM = 0.08;
/** 右侧正文右边距（与 `markdown.css` 中 `padding-right: 0.2em` 同步）。 */
const BODY_PAD_END_EM = 0.2;
/** 标题 `font-weight: 500` + `letter-spacing: 0.01em` 的微增宽系数。 */
const LABEL_WEIGHT_TRACKING_FACTOR = 1.05;
/** 防临界差 2–4px 引发最后一个字孤字换行的安全缓冲（单位 `em`）。 */
const LABEL_SAFETY_BUFFER_EM = 0.28;
/** 超过该行数的超大表格按等距采样评估代价，确保渲染耗时稳定在亚毫秒级。 */
const MAX_SAMPLED_ROWS = 60;
/** 超过该字符数的超长正文单元格直接走带断行损耗因子的 O(1) 估算。 */
const EXACT_WRAP_CHAR_LIMIT = 180;
/** 长正文因词边界与标点禁则产生的行尾有效利用率。 */
const LONG_TEXT_LINE_UTILIZATION = 0.92;

/** 代价函数权重：惩罚因左标题折行撑出的右侧整行空白。 */
const WASTED_RIGHT_LINE_WEIGHT = 1.35;
/** 代价函数权重：轻度鼓励标题保持单行完整可读。 */
const LABEL_WRAP_WEIGHT = 0.38;
/** 代价函数权重：惩罚超出最长标题单行所需的纯死空白（驱动短标题自动收紧）。 */
const OVERSHOOT_WEIGHT = 0.8;
/** 代价函数权重：温和惩罚单列离群超长标题导致其余列左侧普遍留白。 */
const AVG_LEFT_UNUSED_WEIGHT = 0.035;
/** 代价函数权重：超出 38% 视觉舒适线时的弹性二次阻力系数。 */
const RATIO_OVERFLOW_WEIGHT = 18;
/** 流式滞回阈值：新解代价至少改善 8% 才更新已有稳定竖线位置。 */
const HYSTERESIS_IMPROVEMENT_THRESHOLD = 0.08;
/** 小于该宽差（约 5px）不触发微小重排。 */
const HYSTERESIS_MIN_DELTA_EM = 0.35;

/** 窄比例 ASCII 字符集合。 */
const NARROW_ASCII_CHARS = new Set(
  "ijlIJtfr1 .,:;!|'\"`()[]{}/\\-",
);
/** 宽比例 ASCII 字符集合。 */
const WIDE_ASCII_CHARS = new Set('MWmw@%&#');

interface ContainerChromeMetrics {
  readonly isCompact: boolean;
  readonly indexSlotEm: number;
  readonly labelPadRightEm: number;
  readonly bodyPadStartEm: number;
  readonly labelChromeEm: number;
  readonly bodyPaddingEm: number;
}

interface CostMetrics {
  readonly totalCost: number;
  readonly linesPerRecord: number;
  readonly wastedRightLines: number;
}

function roundEm(value: number): number {
  return Math.round(value * 100) / 100;
}

/** 向上取整至 0.01em，确保临界单行/双行断点绝不因浮点向下舍入 0.004em 而把最后一个字挤到下一行。 */
function ceilEm(value: number): number {
  return Math.ceil(value * 100 - 1e-9) / 100;
}

function isFullWidthCodePoint(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0x303f) ||
    (code >= 0x3040 && code <= 0x33ff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0x4e00 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7af) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe10 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    code >= 0x1f000
  );
}

function isAsciiWordChar(code: number): boolean {
  return (
    (code >= 0x30 && code <= 0x39) || // 0-9
    (code >= 0x41 && code <= 0x5a) || // A-Z
    (code >= 0x61 && code <= 0x7a) || // a-z
    code === 0x5f || // _
    code === 0x2d || // -
    code === 0x2e // .
  );
}

function estimateSingleCharWidthEm(ch: string, code: number): number {
  if (code <= 0x7f) {
    if (code <= 0x20) return 0.32;
    if (NARROW_ASCII_CHARS.has(ch)) return 0.34;
    if (WIDE_ASCII_CHARS.has(ch)) return 0.82;
    if (
      (code >= 0x41 && code <= 0x5a) ||
      (code >= 0x30 && code <= 0x39) ||
      ch === '+' ||
      ch === '=' ||
      ch === '$' ||
      ch === '_' ||
      ch === '~' ||
      ch === '^' ||
      ch === '*' ||
      ch === '<' ||
      ch === '>' ||
      ch === '?'
    ) {
      return 0.64;
    }
    return 0.55;
  }

  if (isFullWidthCodePoint(code)) {
    return 1.0;
  }
  // 全角/弯引号、破折号等中性标点
  if (code >= 0x2010 && code <= 0x2027) {
    return 0.72;
  }
  return 0.66;
}

function resolveContainerChrome(
  rowCount: number,
  containerWidthEm?: number,
): ContainerChromeMetrics {
  const isCompact =
    containerWidthEm !== undefined && containerWidthEm < COMPACT_CONTAINER_THRESHOLD_EM;
  const hasThreeDigitIndex = rowCount >= 100;
  const indexSlotEm = hasThreeDigitIndex
    ? isCompact
      ? 2.35
      : 2.55
    : isCompact
      ? 1.85
      : 2.0;
  const labelPadRightEm = isCompact ? 0.7 : 0.9;
  const bodyPadStartEm = isCompact ? 0.95 : 1.15;

  return {
    isCompact,
    indexSlotEm,
    labelPadRightEm,
    bodyPadStartEm,
    labelChromeEm: indexSlotEm + labelPadRightEm + DIVIDER_WIDTH_EM,
    bodyPaddingEm: bodyPadStartEm + BODY_PAD_END_EM,
  };
}

/**
 * 在已知 `availableEm` 净宽下模拟中英混排贪心断行，返回实际占用的视觉行数。
 */
function simulateParagraphLines(
  paragraph: string,
  availableEm: number,
  unitScale: number,
): number {
  const trimmed = paragraph.trim();
  if (!trimmed) return 1;

  let lines = 1;
  let currentLineWidth = 0;
  let idx = 0;
  const len = trimmed.length;

  while (idx < len) {
    const code = trimmed.codePointAt(idx)!;
    const chLen = code > 0xffff ? 2 : 1;

    // 连续 ASCII 单词/标识符作为一个不可随意词内断开的 token（超出行宽时按 overflow-wrap: anywhere 切行）
    if (code <= 0x7f && isAsciiWordChar(code)) {
      let tokenWidth = 0;
      let end = idx;
      while (end < len) {
        const nextCode = trimmed.charCodeAt(end);
        if (nextCode > 0x7f || !isAsciiWordChar(nextCode)) break;
        tokenWidth += estimateSingleCharWidthEm(trimmed[end]!, nextCode) * unitScale;
        end += 1;
      }

      if (currentLineWidth === 0) {
        if (tokenWidth <= availableEm) {
          currentLineWidth = tokenWidth;
        } else {
          const extraLines = Math.ceil(tokenWidth / availableEm) - 1;
          lines += extraLines;
          const remainder = tokenWidth % availableEm;
          currentLineWidth = remainder === 0 ? availableEm : remainder;
        }
      } else if (currentLineWidth + tokenWidth <= availableEm) {
        currentLineWidth += tokenWidth;
      } else {
        lines += 1;
        if (tokenWidth <= availableEm) {
          currentLineWidth = tokenWidth;
        } else {
          const extraLines = Math.ceil(tokenWidth / availableEm) - 1;
          lines += extraLines;
          const remainder = tokenWidth % availableEm;
          currentLineWidth = remainder === 0 ? availableEm : remainder;
        }
      }

      idx = end;
      continue;
    }

    // 空白段：行首空白不占位，行中空白合并为单空格
    if (code <= 0x20) {
      while (idx < len && trimmed.charCodeAt(idx) <= 0x20) {
        idx += 1;
      }
      if (currentLineWidth > 0) {
        const spaceWidth = 0.32 * unitScale;
        if (currentLineWidth + spaceWidth <= availableEm) {
          currentLineWidth += spaceWidth;
        } else {
          lines += 1;
          currentLineWidth = 0;
        }
      }
      continue;
    }

    const ch = trimmed.slice(idx, idx + chLen);
    const charWidth = estimateSingleCharWidthEm(ch, code) * unitScale;
    if (currentLineWidth > 0 && currentLineWidth + charWidth > availableEm) {
      lines += 1;
      currentLineWidth = charWidth;
    } else {
      currentLineWidth += charWidth;
    }
    idx += chLen;
  }

  return lines;
}

/**
 * 二分求取使 `headerText` 恰好折行不超过 `targetLines` 行的最小净文本宽度（单位 `em`）。
 */
function findMinTextWidthForLines(
  headerText: string,
  targetLines: number,
  singleLineWidthEm: number,
  minTextEm: number,
): number {
  if (targetLines <= 1 || singleLineWidthEm <= minTextEm) {
    return singleLineWidthEm;
  }
  const lowInit = Math.max(minTextEm, singleLineWidthEm / (targetLines + 0.35));
  if (estimateStackedWrappedLines(headerText, lowInit, true, singleLineWidthEm) <= targetLines) {
    return lowInit;
  }

  let lo = lowInit;
  let hi = singleLineWidthEm;
  for (let step = 0; step < 10; step += 1) {
    const mid = (lo + hi) / 2;
    if (estimateStackedWrappedLines(headerText, mid, true, singleLineWidthEm) <= targetLines) {
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return hi;
}

function sampleRows(rows: readonly (readonly string[])[]): readonly (readonly string[])[] {
  if (rows.length <= MAX_SAMPLED_ROWS) {
    return rows;
  }
  const sampled: (readonly string[])[] = [];
  const stride = (rows.length - 1) / (MAX_SAMPLED_ROWS - 1);
  for (let i = 0; i < MAX_SAMPLED_ROWS; i += 1) {
    sampled.push(rows[Math.round(i * stride)]!);
  }
  return sampled;
}

// ==============================
// 导出宽度估算、二维求解器与样式构建辅助
// ==============================

/**
 * 按中英文及窄宽字符类别估算文本在正文 `1em` 字号下的自然单行视觉宽度（单位 `em`）。
 *
 * @param text - 待估算纯文本（支持多行，多行时取最长单行宽度）
 * @returns 估算的单行视觉宽度（单位 `em`）
 */
export function estimateStackedTextWidthEm(text: string): number {
  const normalized = text.trim();
  if (!normalized) return 0;

  let maxLineWidth = 0;
  let currentWidth = 0;
  let prevWasSpace = false;

  for (let i = 0; i < normalized.length; ) {
    const code = normalized.codePointAt(i)!;
    const chLen = code > 0xffff ? 2 : 1;
    if (code === 0x0a) {
      if (currentWidth > maxLineWidth) {
        maxLineWidth = currentWidth;
      }
      currentWidth = 0;
      prevWasSpace = false;
      i += chLen;
      continue;
    }
    if (code <= 0x20) {
      if (!prevWasSpace && currentWidth > 0) {
        currentWidth += 0.32;
        prevWasSpace = true;
      }
      i += chLen;
      continue;
    }
    prevWasSpace = false;
    const ch = normalized.slice(i, i + chLen);
    currentWidth += estimateSingleCharWidthEm(ch, code);
    i += chLen;
  }

  return Math.max(maxLineWidth, currentWidth);
}

/**
 * 估算单列标题在左栏（`0.88em`、`font-weight: 500`、`letter-spacing: 0.01em`）中的单行净宽（单位 `em`）。
 */
export function estimateStackedHeaderWidthEm(headerText: string): number {
  const raw = estimateStackedTextWidthEm(headerText);
  if (raw <= 0) return 0;
  return raw * STACKED_LABEL_FONT_SCALE * LABEL_WEIGHT_TRACKING_FACTOR + LABEL_SAFETY_BUFFER_EM;
}

/**
 * 估算文本在给定净宽 `availableEm` 下折行后的视觉行数。
 *
 * @param text - 单元格或标题纯文本
 * @param availableEm - 可用净宽度（单位 `em`）
 * @param isHeader - 是否按左栏标题字号缩放并校准实测宽
 * @param calibratedWidthEm - 可选已校准的单行净宽（如浏览器真实字体测量值）
 */
export function estimateStackedWrappedLines(
  text: string,
  availableEm: number,
  isHeader = false,
  calibratedWidthEm?: number,
): number {
  const trimmed = text.trim();
  if (!trimmed) return 1;

  const safeWidth = Math.max(availableEm, 1.5);
  const baseEstimated = estimateStackedTextWidthEm(trimmed);
  const defaultScaled = isHeader
    ? baseEstimated * STACKED_LABEL_FONT_SCALE * LABEL_WEIGHT_TRACKING_FACTOR +
      LABEL_SAFETY_BUFFER_EM
    : baseEstimated;
  const totalWidth =
    calibratedWidthEm !== undefined && calibratedWidthEm > 0 ? calibratedWidthEm : defaultScaled;

  // 单行即可容纳且无显式换行时零误差直出
  if (!trimmed.includes('\n') && totalWidth <= safeWidth) {
    return 1;
  }

  // 超长正文段落走带词尾折行效率校正的 O(1) 估算
  if (!isHeader && trimmed.length > EXACT_WRAP_CHAR_LIMIT) {
    const paragraphs = trimmed.split('\n');
    let lines = 0;
    for (const para of paragraphs) {
      const pWidth = estimateStackedTextWidthEm(para);
      lines += Math.max(1, Math.ceil(pWidth / Math.max(safeWidth * LONG_TEXT_LINE_UTILIZATION, 1.5)));
    }
    return Math.max(1, lines);
  }

  // 若提供真实字体实测宽，按实测/估算比例缩放单字宽，使贪心词断行与真实渲染字体严格对齐
  const effectiveScale =
    baseEstimated > 0
      ? totalWidth / baseEstimated
      : isHeader
        ? STACKED_LABEL_FONT_SCALE * LABEL_WEIGHT_TRACKING_FACTOR
        : 1.0;

  const paragraphs = trimmed.split('\n');
  let totalLines = 0;
  for (const para of paragraphs) {
    totalLines += simulateParagraphLines(para, safeWidth, effectiveScale);
  }
  return Math.max(1, totalLines);
}

/**
 * 求解长文分块表格的最优左栏（标题列）宽度与配套容器内边距参数。
 *
 * @remarks
 * 算法采用「候选相变断点 + 二维综合排版代价最小化」：
 * 1. 基于弹性双栏约束确定合法左栏区间 `[minLabelColEm, maxLabelColEm]`；
 * 2. 收集各列标题刚好 1 行 / 2 行 / 3 行不折行的临界断点与区间锚点；
 * 3. 对每个候选竖线位置，评估整张表的每条记录平均行高、因左标题折行撑出的右侧空白行数、
 *    标题折行次数、左栏死空白与超过 38% 视觉舒适线的弹性阻力，选出全局最优解；
 * 4. 当传入 `previousLabelColEm` 时启用 8% 滞回门槛，防止流式逐字生成期间竖线抖动。
 */
export function solveStackedLabelWidth(
  input: StackedTableLayoutInput,
): StackedTableLayoutResult {
  const { headers, rows, containerWidthEm, measuredHeaderWidthsEm, previousLabelColEm } = input;
  const chrome = resolveContainerChrome(rows.length, containerWidthEm);
  const effectiveContainerEm =
    containerWidthEm !== undefined && Number.isFinite(containerWidthEm) && containerWidthEm > 12
      ? containerWidthEm
      : DEFAULT_STACKED_CONTAINER_WIDTH_EM;

  const maxRatio = chrome.isCompact
    ? STACKED_LABEL_MAX_RATIO_COMPACT
    : STACKED_LABEL_MAX_RATIO_REGULAR;
  const maxContainerPct = Math.round(maxRatio * 100);

  const rawMinLabelColEm = chrome.labelChromeEm + 3.2;
  const rawMaxByContainer = chrome.isCompact
    ? effectiveContainerEm * maxRatio
    : Math.min(
        effectiveContainerEm * maxRatio,
        effectiveContainerEm - MIN_REGULAR_BODY_COL_EM,
        STACKED_LABEL_ABSOLUTE_MAX_EM,
      );
  const maxLabelColEm = roundEm(
    Math.max(Math.min(rawMinLabelColEm, effectiveContainerEm * 0.48), rawMaxByContainer),
  );
  const minLabelColEm = roundEm(Math.min(rawMinLabelColEm, maxLabelColEm));

  if (headers.length === 0) {
    const fallback = roundEm(Math.min(Math.max(10.5, minLabelColEm), maxLabelColEm));
    return {
      labelColEm: fallback,
      minLabelColEm,
      maxLabelColEm,
      maxContainerPct,
      indexSlotEm: chrome.indexSlotEm,
      labelPadRightEm: chrome.labelPadRightEm,
      bodyPadStartEm: chrome.bodyPadStartEm,
      estimatedLinesPerRecord: 1,
      estimatedWastedRightLines: 0,
    };
  }

  const useMeasured =
    measuredHeaderWidthsEm !== undefined && measuredHeaderWidthsEm.length === headers.length;
  const headerWidthsEm = headers.map((header, idx) => {
    const measured = useMeasured ? measuredHeaderWidthsEm[idx] : undefined;
    if (measured !== undefined && Number.isFinite(measured) && measured > 0) {
      return measured;
    }
    return estimateStackedHeaderWidthEm(header);
  });

  const maxHeaderWidthEm = headerWidthsEm.reduce((acc, w) => Math.max(acc, w), 0);
  const minTextEm = Math.max(2.0, minLabelColEm - chrome.labelChromeEm);

  // 构建候选竖线宽度集合（各标题 1/2/3 行精确向上取整临界断点 + 边界 + 区间锚点）
  const rawCandidates: number[] = [minLabelColEm, maxLabelColEm];
  for (let colIdx = 0; colIdx < headers.length; colIdx += 1) {
    const header = headers[colIdx]!;
    const singleW = headerWidthsEm[colIdx]!;
    rawCandidates.push(ceilEm(chrome.labelChromeEm + singleW));
    if (chrome.labelChromeEm + singleW > minLabelColEm) {
      const twoLineW = findMinTextWidthForLines(header, 2, singleW, minTextEm);
      rawCandidates.push(ceilEm(chrome.labelChromeEm + twoLineW));
      if (singleW > (maxLabelColEm - chrome.labelChromeEm) * 1.15) {
        const threeLineW = findMinTextWidthForLines(header, 3, singleW, minTextEm);
        rawCandidates.push(ceilEm(chrome.labelChromeEm + threeLineW));
      }
    }
  }

  for (const ratio of [0.22, 0.28, 0.34, 0.38, 0.42, 0.46]) {
    rawCandidates.push(ceilEm(effectiveContainerEm * ratio));
  }
  if (
    previousLabelColEm !== undefined &&
    Number.isFinite(previousLabelColEm) &&
    previousLabelColEm >= minLabelColEm &&
    previousLabelColEm <= maxLabelColEm
  ) {
    rawCandidates.push(previousLabelColEm);
  }

  // Clamp 并按 0.01em 精确去重排序，绝不吞掉紧邻的标题折行相变点
  const clampedSorted = rawCandidates
    .map((v) => Math.min(Math.max(v, minLabelColEm), maxLabelColEm))
    .sort((a, b) => a - b);

  const candidates: number[] = [];
  for (const val of clampedSorted) {
    if (candidates.length === 0 || val - candidates[candidates.length - 1]! >= 0.01) {
      candidates.push(val);
    }
  }
  if (
    candidates.length === 0 ||
    Math.abs(candidates[candidates.length - 1]! - maxLabelColEm) >= 0.01
  ) {
    candidates.push(maxLabelColEm);
  }

  const sampledRows = sampleRows(rows);
  const colCount = headers.length;

  const evaluateCandidate = (labelColEm: number): CostMetrics => {
    const labelTextEm = Math.max(1.5, labelColEm - chrome.labelChromeEm);
    const bodyTextEm = Math.max(6.0, effectiveContainerEm - labelColEm - chrome.bodyPaddingEm);

    const labelLinesByCol = new Array<number>(colCount);
    let totalLabelWrapPenalty = 0;
    let totalLeftUnused = 0;

    for (let colIdx = 0; colIdx < colCount; colIdx += 1) {
      const hWidth = headerWidthsEm[colIdx]!;
      const lLines = estimateStackedWrappedLines(headers[colIdx]!, labelTextEm, true, hWidth);
      labelLinesByCol[colIdx] = lLines;
      totalLabelWrapPenalty += lLines - 1;
      totalLeftUnused += Math.max(0, labelTextEm - Math.min(hWidth, labelTextEm));
    }

    let linesPerRecord = 0;
    let wastedRightLines = 0;

    if (sampledRows.length > 0) {
      let sumLines = 0;
      let sumWasted = 0;
      for (let rowIdx = 0; rowIdx < sampledRows.length; rowIdx += 1) {
        const row = sampledRows[rowIdx]!;
        for (let colIdx = 0; colIdx < colCount; colIdx += 1) {
          const cellText = row[colIdx] ?? '';
          const lLines = labelLinesByCol[colIdx]!;
          const bodyEffectiveWidth = colIdx === 0 ? bodyTextEm / 1.04 : bodyTextEm;
          const bLines = estimateStackedWrappedLines(cellText, bodyEffectiveWidth, false);
          sumLines += lLines >= bLines ? lLines : bLines;
          if (lLines > bLines) {
            sumWasted += lLines - bLines;
          }
        }
      }
      linesPerRecord = sumLines / sampledRows.length;
      wastedRightLines = sumWasted / sampledRows.length;
    } else {
      // 尚未收到数据行时（流式表头刚闭合），假设每格 1 行正文，优先令标题舒展不折行
      for (let colIdx = 0; colIdx < colCount; colIdx += 1) {
        const lLines = labelLinesByCol[colIdx]!;
        linesPerRecord += lLines;
        wastedRightLines += Math.max(0, lLines - 1);
      }
    }

    const overshootEm = Math.max(0, labelTextEm - maxHeaderWidthEm);
    const avgLeftUnusedEm = totalLeftUnused / colCount;
    const ratioOverflow = Math.max(0, labelColEm / effectiveContainerEm - COMFORTABLE_LABEL_RATIO);
    const ratioPenalty = ratioOverflow * ratioOverflow * RATIO_OVERFLOW_WEIGHT;

    const totalCost =
      linesPerRecord +
      WASTED_RIGHT_LINE_WEIGHT * wastedRightLines +
      LABEL_WRAP_WEIGHT * totalLabelWrapPenalty +
      OVERSHOOT_WEIGHT * overshootEm +
      AVG_LEFT_UNUSED_WEIGHT * avgLeftUnusedEm +
      ratioPenalty;

    return {
      totalCost,
      linesPerRecord,
      wastedRightLines,
    };
  };

  let bestColEm = candidates[0]!;
  let bestMetrics = evaluateCandidate(bestColEm);

  for (let i = 1; i < candidates.length; i += 1) {
    const candidate = candidates[i]!;
    const metrics = evaluateCandidate(candidate);
    if (metrics.totalCost < bestMetrics.totalCost - 1e-6) {
      bestColEm = candidate;
      bestMetrics = metrics;
    }
  }

  // 流式稳定滞回：在同容器与同表头下，只有新解显著更优才移动竖线
  if (
    previousLabelColEm !== undefined &&
    Number.isFinite(previousLabelColEm) &&
    previousLabelColEm >= minLabelColEm &&
    previousLabelColEm <= maxLabelColEm
  ) {
    const delta = Math.abs(bestColEm - previousLabelColEm);
    if (delta < HYSTERESIS_MIN_DELTA_EM) {
      bestColEm = previousLabelColEm;
      bestMetrics = evaluateCandidate(previousLabelColEm);
    } else {
      const prevMetrics = evaluateCandidate(previousLabelColEm);
      const improvementRatio =
        prevMetrics.totalCost > 0
          ? (prevMetrics.totalCost - bestMetrics.totalCost) / prevMetrics.totalCost
          : 0;
      if (improvementRatio < HYSTERESIS_IMPROVEMENT_THRESHOLD) {
        bestColEm = previousLabelColEm;
        bestMetrics = prevMetrics;
      }
    }
  }

  return {
    labelColEm: Math.min(maxLabelColEm, ceilEm(bestColEm)),
    minLabelColEm,
    maxLabelColEm,
    maxContainerPct,
    indexSlotEm: chrome.indexSlotEm,
    labelPadRightEm: chrome.labelPadRightEm,
    bodyPadStartEm: chrome.bodyPadStartEm,
    estimatedLinesPerRecord: roundEm(bestMetrics.linesPerRecord),
    estimatedWastedRightLines: roundEm(bestMetrics.wastedRightLines),
  };
}

/**
 * 将求解结果映射为可直接挂载到 `[data-slot="markdown-table-card"]` 的 CSS 自定义属性。
 *
 * @param layout - {@link solveStackedLabelWidth} 求解结果
 * @param hasMeasuredContainer - 是否已获得浏览器真实容器宽度（未获得时自动输出 `clamp(..., cqi)` 兜底）
 */
export function buildStackedTableStyleVars(
  layout: StackedTableLayoutResult,
  hasMeasuredContainer: boolean,
): React.CSSProperties {
  const labelColValue = hasMeasuredContainer
    ? `${layout.labelColEm}em`
    : `clamp(${layout.minLabelColEm}em, ${layout.labelColEm}em, min(${layout.maxLabelColEm}em, ${layout.maxContainerPct}cqi))`;

  return {
    '--verdor-table-label-col': labelColValue,
    '--verdor-table-index-pad': `${layout.indexSlotEm}em`,
    '--verdor-table-label-pad-end': `${layout.labelPadRightEm}em`,
    '--verdor-table-body-pad-start': `${layout.bodyPadStartEm}em`,
  } as React.CSSProperties;
}

// ==============================
// 导出浏览器真实字体测量辅助（安全降级）
// ==============================

let sharedMeasureCtx: CanvasRenderingContext2D | null | undefined;

function getSharedMeasureContext(): CanvasRenderingContext2D | null {
  if (sharedMeasureCtx !== undefined) {
    return sharedMeasureCtx;
  }
  if (typeof document === 'undefined') {
    sharedMeasureCtx = null;
    return null;
  }
  try {
    const canvas = document.createElement('canvas');
    sharedMeasureCtx = canvas.getContext('2d');
  } catch {
    sharedMeasureCtx = null;
  }
  return sharedMeasureCtx;
}

/**
 * 使用容器真实计算字体在离屏 Canvas 上测量各列标题的单行净宽（零 DOM 重排）。
 *
 * @remarks
 * 在 SSR、无头测试或 Canvas 不可用环境中安全返回 `null`，由调用方回退至字符分类估算。
 */
export function measureHeaderWidthsEmInBrowser(
  containerElement: HTMLElement | null,
  headers: readonly string[],
): BrowserHeaderMeasurement | null {
  if (!containerElement || typeof window === 'undefined' || headers.length === 0) {
    return null;
  }

  let fontSizePx = 15;
  let fontFamily = 'sans-serif';
  try {
    const computed = window.getComputedStyle(containerElement);
    const parsedSize = Number.parseFloat(computed.fontSize);
    if (Number.isFinite(parsedSize) && parsedSize > 0) {
      fontSizePx = parsedSize;
    }
    if (computed.fontFamily) {
      fontFamily = computed.fontFamily;
    }
  } catch {
    return null;
  }

  const ctx = getSharedMeasureContext();
  if (!ctx || typeof ctx.measureText !== 'function') {
    return {
      fontSizePx,
      headerWidthsEm: headers.map((h) => estimateStackedHeaderWidthEm(h)),
    };
  }

  const labelFontSizePx = fontSizePx * STACKED_LABEL_FONT_SCALE;
  ctx.font = `500 ${labelFontSizePx}px ${fontFamily}`;

  const headerWidthsEm = headers.map((header) => {
    const trimmed = header.trim();
    if (!trimmed) return 0;
    const measuredPx = ctx.measureText(trimmed).width;
    if (!Number.isFinite(measuredPx) || measuredPx <= 0) {
      return estimateStackedHeaderWidthEm(trimmed);
    }
    // 叠加 CSS letter-spacing: 0.01em 与防临界孤字换行的 0.28em 安全缓冲
    const trackingPx = Math.max(0, trimmed.length - 1) * labelFontSizePx * 0.01;
    const safetyPx = LABEL_SAFETY_BUFFER_EM * fontSizePx;
    return (measuredPx + trackingPx + safetyPx) / fontSizePx;
  });

  return {
    fontSizePx,
    headerWidthsEm,
  };
}
