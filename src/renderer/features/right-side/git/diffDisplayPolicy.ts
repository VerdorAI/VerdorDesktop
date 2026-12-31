/**
 * `[Renderer]` Git 差异展示门控策略：全删默认折叠、超大纯新增（> 1000 行）按需加载与整文件单栏判定。
 *
 * @remarks
 * - 纯 TypeScript 模块，零 DOM / React / Store 依赖，供 `GitDiffSheet` 与 `FilePreviewSheet` 共用并支持毫秒级纯 Node 单测；
 * - 遵循产品规则：
 *   1. 全新文件或全删文件在分栏模式下自动收口为单栏全宽，避免浪费半屏空白；
 *   2. 全删文件默认不加载、不展开正文，点击后按需拉取并展示；
 *   3. 纯新增文件超过 1,000 行默认不展开正文，点击加载后再渲染完整内容。
 */

// ==============================
// 导出常量、类型与纯判定函数
// ==============================

/** 纯新增文件默认延迟加载的行数阈值（严格大于该值时默认收起，需点击加载）。 */
export const LARGE_ADDED_FILE_LINE_THRESHOLD = 1000;

/** 差异默认收起门控状态。 */
export interface DiffHiddenGate {
  readonly kind: 'deleted' | 'large-added';
  /** 已知行数（未预统计时为 0，界面可退化为无行数文案）。 */
  readonly lineCount: number;
}

/** 参与门控判定的最小文件原文元信息。 */
export interface DiffGateContentsLike {
  readonly oldContent: string;
  readonly newContent: string;
  readonly oldMissing?: boolean;
  readonly newMissing?: boolean;
  readonly isBinary?: boolean;
  readonly isConflict?: boolean;
}

/** 差异默认收起门控输入参数。 */
export interface DiffHiddenGateInput {
  /** 单字母 Git 状态（如 `'A'` / `'?'` / `'D'` / `'M'`），非 Git 场景可省略。 */
  readonly statusLetter?: string | null;
  /** Git 状态预统计的新增行数。 */
  readonly fileAdded?: number;
  /** Git 状态预统计的删除行数。 */
  readonly fileRemoved?: number;
  /** 补丁缓存统计的新增行数。 */
  readonly diffAdditions?: number;
  /** 补丁缓存统计的删除行数。 */
  readonly diffDeletions?: number;
  /** 已拉取的双侧完整原文快照（若尚未拉取则为空）。 */
  readonly contents?: DiffGateContentsLike | null;
  /** 用户是否已手动点击「加载差异内容」。 */
  readonly revealed: boolean;
}

/**
 * 统计文本逻辑行数（O(N) 字符扫描，零正则与数组分配，兼容 LF / CRLF 及末尾换行）。
 */
export function countDiffLines(text: string): number {
  if (!text) return 0;
  let count = 1;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) count += 1;
  }
  if (text.charCodeAt(text.length - 1) === 10) count -= 1;
  return count;
}

/**
 * 将原始 Git / 远端托管平台（如 GitHub PR API）的文件变更状态归一化为标准单字母码。
 */
export function normalizeDiffStatusLetter(rawStatus?: string | null): string | null {
  const trimmed = rawStatus?.trim() ?? '';
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === 'removed' || lower === 'deleted' || lower === 'd') return 'D';
  if (lower === 'added' || lower === 'a' || trimmed === '?' || trimmed === '??') return 'A';
  if (lower === 'modified' || lower === 'changed' || lower === 'm') return 'M';
  if (lower === 'renamed' || lower === 'r') return 'R';
  if (lower === 'copied' || lower === 'c') return 'C';
  return trimmed.toUpperCase();
}

/**
 * 判定目标文件是否属于「全删文件」。
 */
export function isAllDeletedDiffFile(
  statusLetter?: string | null,
  contents?: DiffGateContentsLike | null,
): boolean {
  if (contents?.isConflict) return false;
  if (normalizeDiffStatusLetter(statusLetter) === 'D') return true;
  if (!contents) return false;
  if (contents.newMissing && !contents.oldMissing) return true;
  return contents.newContent.length === 0 && contents.oldContent.length > 0;
}

/**
 * 判定目标文件是否属于「全新 / 纯新增文件」。
 */
export function isAllAddedDiffFile(
  statusLetter?: string | null,
  contents?: DiffGateContentsLike | null,
): boolean {
  if (contents?.isConflict) return false;
  if (normalizeDiffStatusLetter(statusLetter) === 'A') return true;
  if (!contents) return false;
  if (contents.oldMissing && !contents.newMissing) return true;
  return contents.oldContent.length === 0 && contents.newContent.length > 0;
}

/**
 * 判定当前文件在只读差异视图下是否应自动收口为单栏（全增或全删不分栏）。
 */
export function isWholeFileSingleSideDiff(
  statusLetter?: string | null,
  contents?: DiffGateContentsLike | null,
): boolean {
  return isAllAddedDiffFile(statusLetter, contents) || isAllDeletedDiffFile(statusLetter, contents);
}

/**
 * 计算当前文件是否应默认收起并等待用户点击加载。
 */
export function resolveDiffHiddenGate(input: DiffHiddenGateInput): DiffHiddenGate | null {
  if (input.revealed) return null;
  if (input.contents?.isBinary || input.contents?.isConflict) return null;

  if (isAllDeletedDiffFile(input.statusLetter, input.contents)) {
    const lineCount = input.contents
      ? countDiffLines(input.contents.oldContent)
      : Math.max(input.diffDeletions ?? 0, input.fileRemoved ?? 0);
    return { kind: 'deleted', lineCount };
  }

  if (isAllAddedDiffFile(input.statusLetter, input.contents)) {
    const lineCount = input.contents
      ? countDiffLines(input.contents.newContent)
      : Math.max(input.diffAdditions ?? 0, input.fileAdded ?? 0);
    if (lineCount > LARGE_ADDED_FILE_LINE_THRESHOLD) {
      return { kind: 'large-added', lineCount };
    }
  }

  return null;
}
