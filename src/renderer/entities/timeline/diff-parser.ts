/**
 * `[Renderer]` 工具调用输入输出 JSON 解析与流式 Diff 增删行数统计模块。
 *
 * @remarks
 * 本模块提供对外公开的 {@link parseDiffStats} 纯解析函数，以及供同域
 * `git-event-parser` 与 `classifier` 复用的 JSON 与路径字段提取 `@internal` 辅助函数。
 */

import type { DiffStats } from './types';

// ==============================
// 内部 JSON 与路径解析辅助（@internal）
// ==============================

/**
 * 解析工具 JSON 载荷时使用的通用对象字典类型。
 *
 * @internal
 */
export type JsonRecord = Record<string, unknown>;

/**
 * 安全解析工具调用的原始 JSON 字符串为普通键值对象。
 *
 * @internal
 * @param raw - 原始 JSON 字符串
 * @returns 解析后的非数组对象；为空串、非法 JSON 或非对象类型时返回 `null`
 */
export function safeParseJson(raw: string): JsonRecord | null {
  if (!raw || raw.trim().length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as JsonRecord;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * 按候选键名优先顺序从对象中读取首个非空去除空白的字符串字段。
 *
 * @remarks
 * 优先按 `keys` 顺序精确匹配键名（零额外分配）；若均未命中，再按 `keys` 优先级执行
 * 大小写不敏感回退匹配，兼容不同 Harness 的 snake_case / camelCase / PascalCase 命名差异。
 *
 * @internal
 * @param obj - 已解析的 JSON 对象（允许为 `null`）
 * @param keys - 候选字段名列表，按优先级依次探测
 * @returns 首个命中的非空字符串；均未命中时返回 `''`
 */
export function readStringField(obj: JsonRecord | null, keys: readonly string[]): string {
  if (!obj) return '';
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  const lowerKeyMap = new Map<string, string>();
  for (const [entryKey, entryVal] of Object.entries(obj)) {
    if (typeof entryVal !== 'string' || entryVal.trim().length === 0) continue;
    const lowered = entryKey.toLowerCase();
    if (!lowerKeyMap.has(lowered)) {
      lowerKeyMap.set(lowered, entryVal.trim());
    }
  }
  for (const key of keys) {
    const matched = lowerKeyMap.get(key.toLowerCase());
    if (matched) return matched;
  }
  return '';
}

function readOptionalStringField(
  obj: JsonRecord | null,
  keys: readonly string[],
): string | undefined {
  if (!obj) return undefined;
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string') {
      return val;
    }
  }
  const lowerKeyMap = new Map<string, string>();
  for (const [entryKey, entryVal] of Object.entries(obj)) {
    if (typeof entryVal !== 'string') continue;
    const lowered = entryKey.toLowerCase();
    if (!lowerKeyMap.has(lowered)) {
      lowerKeyMap.set(lowered, entryVal);
    }
  }
  for (const key of keys) {
    const matched = lowerKeyMap.get(key.toLowerCase());
    if (matched !== undefined) return matched;
  }
  return undefined;
}

function readArrayField(obj: JsonRecord | null, keys: readonly string[]): unknown[] | null {
  if (!obj) return null;
  for (const key of keys) {
    const val = obj[key];
    if (Array.isArray(val)) {
      return val;
    }
  }
  const lowerKeyMap = new Map<string, unknown[]>();
  for (const [entryKey, entryVal] of Object.entries(obj)) {
    if (!Array.isArray(entryVal)) continue;
    const lowered = entryKey.toLowerCase();
    if (!lowerKeyMap.has(lowered)) {
      lowerKeyMap.set(lowered, entryVal);
    }
  }
  for (const key of keys) {
    const matched = lowerKeyMap.get(key.toLowerCase());
    if (matched) return matched;
  }
  return null;
}

const OLD_TEXT_FIELD_KEYS = [
  'old_string',
  'oldString',
  'old_str',
  'oldStr',
  'oldText',
  'old_text',
  'old_content',
  'oldContent',
  'OldContent',
  'target',
  'Target',
  'TargetContent',
  'target_content',
  'targetContent',
  'search',
  'OldString',
] as const;

const NEW_TEXT_FIELD_KEYS = [
  'new_string',
  'newString',
  'new_str',
  'newStr',
  'newText',
  'new_text',
  'new_content',
  'newContent',
  'NewContent',
  'replacement',
  'Replacement',
  'ReplacementContent',
  'replacement_content',
  'replacementContent',
  'replace',
  'NewString',
  'new_source',
  'newSource',
] as const;

const MULTI_EDIT_ARRAY_KEYS = [
  'edits',
  'Edits',
  'ReplacementChunks',
  'replacement_chunks',
  'changes',
] as const;

const WHOLE_CONTENT_FIELD_KEYS = [
  'content',
  'Content',
  'CodeContent',
  'code_content',
  'file_content',
  'fileContent',
  'text',
] as const;

/**
 * 按候选键名优先顺序从对象中读取首个有限整数数值（兼容数字字符串）。
 *
 * @internal
 * @param obj - 已解析的 JSON 对象（允许为 `null`）
 * @param keys - 候选字段名列表
 * @returns 解析到的数值；未命中或非有限数时返回 `undefined`
 */
export function readNumberField(obj: JsonRecord | null, keys: readonly string[]): number | undefined {
  if (!obj) return undefined;
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val;
    }
    if (typeof val === 'string' && val.trim().length > 0) {
      const parsed = Number.parseInt(val, 10);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return undefined;
}

/**
 * 从文件系统路径中提取末级目录名称作为仓库短名。
 *
 * @internal
 * @param pathStr - 仓库或工作区目录路径
 * @returns 规范化后的末级目录名；空路径返回 `''`
 */
export function extractRepoNameFromPath(pathStr: string): string {
  const normalized = pathStr.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!normalized) return '';
  const segments = normalized.split('/').filter(Boolean);
  return segments[segments.length - 1] ?? normalized;
}

// ==============================
// 私有行级 LCS 与 Unified Diff 算法
// ==============================

function countLines(text: string): number {
  if (!text) return 0;
  const normalized = text.replace(/\r\n/g, '\n');
  const trimmed = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
  if (!trimmed) return 0;
  return trimmed.split('\n').length;
}

// 使用行级 LCS 计算两段文本之间的精确增删行数；当矩阵规模超过 250,000 单元格时
// 降级为 O(N) 行频次多集比较，保证流式场景下主线程不卡顿。
function computeLineDiffStats(oldText: string, newText: string): DiffStats {
  const oldLines = oldText ? oldText.replace(/\r\n/g, '\n').split('\n') : [];
  const newLines = newText ? newText.replace(/\r\n/g, '\n').split('\n') : [];

  if (oldLines.length === 0 && newLines.length === 0) {
    return { added: 0, removed: 0 };
  }

  // 常规编辑规模下计算精确 LCS；超大文件切换频次统计避免内存与耗时爆炸
  if (oldLines.length * newLines.length <= 250_000) {
    const m = oldLines.length;
    const n = newLines.length;
    let prev = new Int32Array(n + 1);
    let curr = new Int32Array(n + 1);

    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        if (oldLines[i - 1] === newLines[j - 1]) {
          curr[j] = prev[j - 1] + 1;
        } else {
          curr[j] = prev[j] >= curr[j - 1] ? prev[j] : curr[j - 1];
        }
      }
      const swap = prev;
      prev = curr;
      curr = swap;
      curr.fill(0);
    }

    const lcs = prev[n];
    return {
      added: Math.max(0, n - lcs),
      removed: Math.max(0, m - lcs),
    };
  }

  const freq = new Map<string, number>();
  for (const line of oldLines) {
    freq.set(line, (freq.get(line) ?? 0) + 1);
  }
  let common = 0;
  for (const line of newLines) {
    const count = freq.get(line) ?? 0;
    if (count > 0) {
      common += 1;
      freq.set(line, count - 1);
    }
  }
  return {
    added: Math.max(0, newLines.length - common),
    removed: Math.max(0, oldLines.length - common),
  };
}

function parseUnifiedDiff(diffText: string): DiffStats | null {
  if (!diffText) return null;
  let added = 0;
  let removed = 0;
  let sawDiffMarker = false;

  const lines = diffText.replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) {
    if (
      line.startsWith('@@ ') ||
      line.startsWith('diff --git ') ||
      line.startsWith('*** Begin Patch') ||
      line.startsWith('*** Update File:') ||
      line.startsWith('*** Add File:') ||
      line.startsWith('*** Delete File:')
    ) {
      sawDiffMarker = true;
      continue;
    }
    if (line.startsWith('+++') || line.startsWith('---')) {
      sawDiffMarker = true;
      continue;
    }
    if (line.startsWith('+')) {
      added += 1;
    } else if (line.startsWith('-')) {
      removed += 1;
    }
  }

  if (sawDiffMarker && (added > 0 || removed > 0)) {
    return { added, removed };
  }
  return null;
}

// ==============================
// 公开流式 Diff 统计解析函数
// ==============================

/**
 * 从编辑、补丁或写文件工具的输入 JSON 与累计输出文本中解析 `+N` / `-M` 行级变更统计。
 *
 * @remarks
 * 按以下优先级依次回退尝试解析：
 * 1. 输入 JSON 中显式携带的数值字段（`added`、`addedLines`、`insertions`、`removed` 等）；
 * 2. 输入 JSON 中内联的 Unified Diff 字符串（`patch`、`diff`、`unifiedDiff` 等）；
 * 3. 单块替换字段（`old_string`/`new_string`、`oldText`/`newText`、`TargetContent`/`ReplacementContent`）
 *    或多段替换数组（`edits`、`ReplacementChunks`）的行级 LCS 对比；
 * 4. 整文件创建或覆写字段（`content`、`CodeContent`）的总行数统计；
 * 5. 工具输出中的 Unified Diff 标记、`git diff --stat` 摘要或紧凑 `+N -M` 格式。
 *
 * @param inputJson - 工具调用入参 JSON 字符串
 * @param output - 工具累计标准输出文本
 * @returns 解析到的 {@link DiffStats}；无法提取任何有效变更信息时返回 `undefined`
 *
 * @example
 * ```ts
 * parseDiffStats(
 *   JSON.stringify({ old_string: 'a\nb', new_string: 'a\nc\nd' }),
 *   '',
 * ); // => { added: 2, removed: 1 }
 * ```
 */
export function parseDiffStats(inputJson: string, output: string): DiffStats | undefined {
  const input = safeParseJson(inputJson);

  // 1. JSON 载荷中的显式统计数值字段
  const explicitAdded = readNumberField(input, ['added', 'addedLines', 'insertions', 'linesAdded']);
  const explicitRemoved = readNumberField(input, [
    'removed',
    'removedLines',
    'deletions',
    'linesRemoved',
  ]);
  if (explicitAdded !== undefined || explicitRemoved !== undefined) {
    return {
      added: Math.max(0, explicitAdded ?? 0),
      removed: Math.max(0, explicitRemoved ?? 0),
    };
  }

  // 2. 输入 JSON 中包含的 Unified Patch / Diff 文本
  const patchField = readStringField(input, [
    'patch',
    'patchText',
    'patch_text',
    'diff',
    'unifiedDiff',
    'unified_diff',
    'input',
  ]);
  if (patchField) {
    const parsed = parseUnifiedDiff(patchField);
    if (parsed) return parsed;
  }

  // 3. 单段或多段新旧文本替换载荷（兼容 snake_case / camelCase / Antigravity PascalCase，全键大小写回退）
  if (input) {
    const oldStr = readOptionalStringField(input, OLD_TEXT_FIELD_KEYS);
    const newStr = readOptionalStringField(input, NEW_TEXT_FIELD_KEYS);

    if (oldStr !== undefined || newStr !== undefined) {
      return computeLineDiffStats(oldStr ?? '', newStr ?? '');
    }

    // 多段编辑数组（`edits` / `Edits` / `ReplacementChunks` / `replacement_chunks` / `changes`）
    const chunks = readArrayField(input, MULTI_EDIT_ARRAY_KEYS);
    if (chunks && chunks.length > 0) {
      let totalAdded = 0;
      let totalRemoved = 0;
      for (const rawChunk of chunks) {
        if (!rawChunk || typeof rawChunk !== 'object') continue;
        const c = rawChunk as JsonRecord;
        const chunkOld = readOptionalStringField(c, OLD_TEXT_FIELD_KEYS) ?? '';
        const chunkNew = readOptionalStringField(c, NEW_TEXT_FIELD_KEYS) ?? '';
        const stats = computeLineDiffStats(chunkOld, chunkNew);
        totalAdded += stats.added;
        totalRemoved += stats.removed;
      }
      return { added: totalAdded, removed: totalRemoved };
    }

    // 整文件新建或覆写（`content` / `Content` / `CodeContent` / `file_content` / `text`）
    const content = readOptionalStringField(input, WHOLE_CONTENT_FIELD_KEYS);
    if (content !== undefined) {
      return { added: countLines(content), removed: 0 };
    }
  }

  // 4. 从工具输出中提取 Unified Diff 或汇总行标记
  if (output) {
    const unifiedFromOutput = parseUnifiedDiff(output);
    if (unifiedFromOutput) return unifiedFromOutput;

    const gitStatMatch = output.match(
      /(\d+)\s+insertions?\(\+\)(?:,\s*(\d+)\s+deletions?\(-\))?|(\d+)\s+deletions?\(-\)/,
    );
    if (gitStatMatch) {
      const added = gitStatMatch[1] ? Number.parseInt(gitStatMatch[1], 10) : 0;
      const removed = gitStatMatch[2]
        ? Number.parseInt(gitStatMatch[2], 10)
        : gitStatMatch[3]
          ? Number.parseInt(gitStatMatch[3], 10)
          : 0;
      return { added, removed };
    }

    const compactMatch = output.match(/\+(\d+)\s+-(\d+)/);
    if (compactMatch) {
      return {
        added: Number.parseInt(compactMatch[1], 10),
        removed: Number.parseInt(compactMatch[2], 10),
      };
    }
  }

  return undefined;
}
