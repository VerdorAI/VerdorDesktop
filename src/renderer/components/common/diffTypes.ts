/**
 * `[Renderer]` 代码块、Diff 视图与合并冲突的统一前端类型契约与冲突块解析器（零外部依赖）。
 *
 * @remarks
 * 将 `SelectedLineRange` / `LineAnnotation` / `DiffLineAnnotation` / `MergeConflictActionPayload`
 * 解耦为纯前端契约，避免业务模块（如 `GitDiffSheet`、`CodeBlock`）越界直接导入 `@pierre/diffs`（受 `spec/0011` 单点收口约束）。
 */

// ==============================
// 导出行选区、批注与合并冲突契约
// ==============================

/** 单文件或 Diff 视图中的 1-based 行选区范围。 */
export interface SelectedLineRange {
  readonly start: number;
  readonly end: number;
  readonly side?: 'deletions' | 'additions';
  readonly endSide?: 'deletions' | 'additions';
}

/** 单文件只读代码块中的行内批注条目。 */
export interface LineAnnotation<T = unknown> {
  readonly lineNumber: number;
  readonly metadata: T;
}

/** Diff 视图中的行内审阅批注条目（区分删除侧与新增/上下文侧）。 */
export interface DiffLineAnnotation<T = unknown> {
  readonly lineNumber: number;
  readonly side?: 'deletions' | 'additions';
  readonly metadata: T;
}

/** 合并冲突处理策略。 */
export type MergeConflictResolution = 'current' | 'incoming' | 'both';

/** 解析出的单个 Git 合并冲突区块描述（1-based 原始文件行号）。 */
export interface MergeConflictRegion {
  readonly index: number;
  readonly startLineNumber: number;
  readonly endLineNumber: number;
  readonly currentLabel: string;
  readonly incomingLabel: string;
  readonly currentLines: readonly string[];
  readonly incomingLines: readonly string[];
  readonly currentStartLine: number;
  readonly incomingStartLine: number;
}

/** 用户点击合并冲突快捷处理按钮时抛出的事件载荷。 */
export interface MergeConflictActionPayload {
  readonly resolution: MergeConflictResolution;
  readonly conflict: MergeConflictRegion;
}

/** 合并冲突文档的分段表示（普通上下文段 + 冲突区块交替组成）。 */
export type MergeConflictSegment =
  | {
      readonly kind: 'normal';
      readonly startLineNumber: number;
      readonly lines: readonly string[];
    }
  | {
      readonly kind: 'conflict';
      readonly region: MergeConflictRegion;
    };

// ==============================
// 导出冲突块解析与行内词级差异边界函数
// ==============================

/**
 * 解析包含 Git 合并冲突标记（`<<<<<<<` / 可选 `|||||||` / `=======` / `>>>>>>>`）的文件正文。
 *
 * @remarks
 * 若出现未闭合冲突标记，将安全退化为普通文本段，不吞噬用户正文内容。
 */
export function parseMergeConflictDocument(content: string): readonly MergeConflictSegment[] {
  const normalized = content.replace(/\r\n/g, '\n');
  const rawLines = normalized.split('\n');
  if (rawLines.length > 1 && rawLines[rawLines.length - 1] === '') {
    rawLines.pop();
  }

  const segments: MergeConflictSegment[] = [];
  let normalStart = 1;
  let normalBuf: string[] = [];
  let conflictIndex = 0;

  const flushNormal = () => {
    if (normalBuf.length > 0) {
      segments.push({
        kind: 'normal',
        startLineNumber: normalStart,
        lines: normalBuf,
      });
      normalBuf = [];
    }
  };

  let i = 0;
  while (i < rawLines.length) {
    const line = rawLines[i] ?? '';
    if (line.startsWith('<<<<<<<')) {
      const startIdx = i;
      const currentLabel = line.slice(7).trim() || 'HEAD';
      let sepIdx = -1;
      let baseIdx = -1;
      let endIdx = -1;

      for (let j = i + 1; j < rawLines.length; j += 1) {
        const probe = rawLines[j] ?? '';
        if (probe.startsWith('|||||||') && sepIdx < 0 && baseIdx < 0) {
          baseIdx = j;
        } else if (probe.startsWith('=======') && sepIdx < 0) {
          sepIdx = j;
        } else if (probe.startsWith('>>>>>>>') && sepIdx >= 0) {
          endIdx = j;
          break;
        }
      }

      if (sepIdx >= 0 && endIdx > sepIdx) {
        flushNormal();
        const currentEndExclusive = baseIdx >= 0 ? baseIdx : sepIdx;
        const incomingLabel = (rawLines[endIdx] ?? '').slice(7).trim() || 'incoming';
        segments.push({
          kind: 'conflict',
          region: {
            index: conflictIndex,
            startLineNumber: startIdx + 1,
            endLineNumber: endIdx + 1,
            currentLabel,
            incomingLabel,
            currentLines: rawLines.slice(startIdx + 1, currentEndExclusive),
            incomingLines: rawLines.slice(sepIdx + 1, endIdx),
            currentStartLine: startIdx + 2,
            incomingStartLine: sepIdx + 2,
          },
        });
        conflictIndex += 1;
        i = endIdx + 1;
        normalStart = i + 1;
        continue;
      }
    }

    if (normalBuf.length === 0) {
      normalStart = i + 1;
    }
    normalBuf.push(line);
    i += 1;
  }

  flushNormal();
  return segments;
}

/** 单行修改的公共前后缀行内差异边界（用于配对 del/add 行的轻量字符级强调）。 */
export interface InlineDiffHighlightRange {
  readonly oldStart: number;
  readonly oldEnd: number;
  readonly newStart: number;
  readonly newEnd: number;
}

/** 计算一对相邻修改行（旧行 vs 新行）的差异起止字符下标；完全相同或长度超限时返回 `null`。 */
export function computeInlineDiffRange(
  oldText: string,
  newText: string,
): InlineDiffHighlightRange | null {
  if (
    oldText === newText ||
    oldText.length === 0 ||
    newText.length === 0 ||
    oldText.length > 2000 ||
    newText.length > 2000
  ) {
    return null;
  }

  let prefix = 0;
  const minLen = Math.min(oldText.length, newText.length);
  while (prefix < minLen && oldText.charCodeAt(prefix) === newText.charCodeAt(prefix)) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    oldText.charCodeAt(oldText.length - 1 - suffix) ===
      newText.charCodeAt(newText.length - 1 - suffix)
  ) {
    suffix += 1;
  }

  const oldEnd = oldText.length - suffix;
  const newEnd = newText.length - suffix;
  // 若几乎整行完全不同且公共前后缀均为空，无需额外加块底纹以免视觉嘈杂
  if (prefix === 0 && suffix === 0) {
    return null;
  }
  return {
    oldStart: prefix,
    oldEnd,
    newStart: prefix,
    newEnd,
  };
}
