/**
 * `[Renderer]` 三栏合并冲突槽位（`ConflictSlots`）CodeMirror 6 状态追踪与装饰扩展（`design/0103`）。
 *
 * @remarks
 * - 在中栏 `Result` 可编辑文档上维护所有 `MergeSlot` 的精确字符偏移 `[from, to]`，
 *   并在每次 `tr.docChanged` 时通过 `tr.changes.mapPos` 自动重映射，保证用户任意手改中栏后
 *   所有未解决冲突槽与左右连接带依然像素级精准锚定；
 * - 严格遵守四配色双主题语义：`Ours` 走独立黛蓝 `--diff-ours-*`、`Theirs` 走固定绿 `--diff-add-*`、
 *   未解决冲突走朱砂红 `--diff-del-*`。
 */

import {
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type Range,
  type Text,
} from '@codemirror/state';
import { Decoration, type DecorationSet } from '@codemirror/view';
import { diffLineExtensions } from './diffDecorations';
import type { LineRange, Merge3Model, MergeSlot, MergeSlotKind, MergeSlotResolution } from '../types';

// ==============================
// 导出冲突槽位契约、状态效应与扩展工厂
// ==============================

/** 中栏 `Result` 文档内受实时追踪的单个合并槽位。 */
export interface TrackedConflictSlot {
  readonly id: number;
  readonly kind: MergeSlotKind;
  readonly base: LineRange;
  readonly ours: LineRange;
  readonly theirs: LineRange;
  /** 在当前中栏 `Result` 文档中的起始字符偏移（含）。 */
  readonly from: number;
  /** 在当前中栏 `Result` 文档中的结束字符偏移（含）。 */
  readonly to: number;
  /** 该槽位是否为空（0 行插入点）。 */
  readonly empty: boolean;
  readonly resolved: boolean;
  readonly resolution?: MergeSlotResolution;
}

/** 初始化三栏合并追踪槽位集合的 StateEffect。 */
export const initConflictSlotsEffect = StateEffect.define<readonly TrackedConflictSlot[]>();

/** 将指定槽位标记为已解决并记录解决方式的 StateEffect。 */
export const markConflictSlotResolvedEffect = StateEffect.define<{
  readonly id: number;
  readonly resolution: MergeSlotResolution;
  readonly nextEmpty?: boolean;
}>();

/** 根据初始 {@link Merge3Model} 与中栏 `Result` 文档构建受追踪槽位表。 */
export function buildInitialTrackedSlots(
  doc: Text,
  model: Merge3Model,
): readonly TrackedConflictSlot[] {
  const result: TrackedConflictSlot[] = [];
  for (const slot of model.slots) {
    if (slot.kind === 'equal') continue;
    const { from, to, empty } = lineRangeToDocSpan(doc, slot.result);
    result.push({
      id: slot.id,
      kind: slot.kind,
      base: slot.base,
      ours: slot.ours,
      theirs: slot.theirs,
      from,
      to,
      empty,
      resolved: slot.resolved,
      resolution: slot.resolution,
    });
  }
  return result;
}

/** 将追踪槽位的当前字符跨度转换为 0-based 左闭右开行区间 `[start, end)`，供 SVG 连接带测量。 */
export function trackedSlotToLineRange(doc: Text, slot: TrackedConflictSlot): LineRange {
  if (doc.length === 0 && slot.empty) {
    return { start: 0, end: 0 };
  }
  const safeFrom = clamp(slot.from, 0, doc.length);
  const safeTo = clamp(slot.to, safeFrom, doc.length);
  if (slot.empty || (safeFrom === safeTo && doc.lineAt(safeFrom).length === 0 && slot.empty)) {
    const lineIdx0 = doc.lineAt(safeFrom).number - 1;
    return { start: lineIdx0, end: lineIdx0 };
  }
  const startLine0 = doc.lineAt(safeFrom).number - 1;
  const endLine0 = doc.lineAt(safeTo).number;
  return { start: startLine0, end: Math.max(startLine0, endLine0) };
}

/** 计算在 `Result` 文档中用目标行集合替换某追踪槽位所需的精确 CM6 变更对象。 */
export function buildSlotReplacementChange(
  doc: Text,
  slot: TrackedConflictSlot,
  replacementLines: readonly string[],
): { readonly from: number; readonly to: number; readonly insert: string; readonly nextEmpty: boolean } {
  const insertText = replacementLines.join('\n');
  const range = trackedSlotToLineRange(doc, slot);
  const rangeLen = range.end - range.start;

  if (doc.length === 0 && rangeLen === 0) {
    return { from: 0, to: 0, insert: insertText, nextEmpty: replacementLines.length === 0 };
  }

  if (slot.empty || rangeLen === 0) {
    if (replacementLines.length === 0) {
      return { from: slot.from, to: slot.from, insert: '', nextEmpty: true };
    }
    const lineNo = clamp(range.start + 1, 1, doc.lines);
    if (range.start < doc.lines) {
      const pos = doc.line(lineNo).from;
      return { from: pos, to: pos, insert: `${insertText}\n`, nextEmpty: false };
    }
    const endPos = doc.line(doc.lines).to;
    return { from: endPos, to: endPos, insert: `\n${insertText}`, nextEmpty: false };
  }

  const startNo = clamp(range.start + 1, 1, doc.lines);
  const endNo = clamp(range.end, startNo, doc.lines);

  if (replacementLines.length === 0) {
    if (endNo < doc.lines) {
      return {
        from: doc.line(startNo).from,
        to: doc.line(endNo + 1).from,
        insert: '',
        nextEmpty: true,
      };
    }
    if (startNo > 1) {
      return {
        from: doc.line(startNo - 1).to,
        to: doc.line(endNo).to,
        insert: '',
        nextEmpty: true,
      };
    }
    return { from: 0, to: doc.length, insert: '', nextEmpty: true };
  }

  return {
    from: doc.line(startNo).from,
    to: doc.line(endNo).to,
    insert: insertText,
    nextEmpty: false,
  };
}

/** 追踪中栏 `Result` 文档内合并槽位偏移与解决状态的 CM6 `StateField`。 */
export const conflictSlotsField = StateField.define<readonly TrackedConflictSlot[]>({
  create: () => [],
  update(slots, tr) {
    let next = slots;
    for (const eff of tr.effects) {
      if (eff.is(initConflictSlotsEffect)) {
        next = eff.value;
      }
    }

    if (tr.docChanged && next.length > 0) {
      const docLen = tr.state.doc.length;
      next = next.map((slot) => {
        const mappedFrom = clamp(tr.changes.mapPos(slot.from, 1), 0, docLen);
        const mappedTo = clamp(tr.changes.mapPos(slot.to, -1), mappedFrom, docLen);
        return {
          ...slot,
          from: mappedFrom,
          to: mappedTo,
        };
      });
    }

    for (const eff of tr.effects) {
      if (eff.is(markConflictSlotResolvedEffect)) {
        next = next.map((slot) =>
          slot.id === eff.value.id
            ? {
                ...slot,
                resolved: true,
                resolution: eff.value.resolution,
                empty: eff.value.nextEmpty ?? slot.empty,
              }
            : slot,
        );
      }
    }

    return next;
  },
});

/** 统计当前 `EditorState` 中尚未解决的冲突槽位数量。 */
export function countRemainingConflicts(state: EditorState): number {
  const slots = state.field(conflictSlotsField, false) ?? [];
  let count = 0;
  for (const s of slots) {
    if (s.kind === 'conflict' && !s.resolved) count += 1;
  }
  return count;
}

function makeMergeLineSet(baseClass: string) {
  return {
    mid: Decoration.line({ class: baseClass }),
    top: Decoration.line({ class: `${baseClass} verdor-diff-edge-top` }),
    bottom: Decoration.line({ class: `${baseClass} verdor-diff-edge-bottom` }),
    single: Decoration.line({ class: `${baseClass} verdor-diff-edge-top verdor-diff-edge-bottom` }),
  } as const;
}

const RESULT_LINE_OURS = makeMergeLineSet('verdor-diff-line-ours');
const RESULT_LINE_THEIRS = makeMergeLineSet('verdor-diff-line-add');
const RESULT_LINE_CONFLICT = makeMergeLineSet('verdor-diff-line-conflict');
const RESULT_LINE_RESOLVED = makeMergeLineSet('verdor-diff-line-mod');

function pickEdgeDec(
  set: ReturnType<typeof makeMergeLineSet>,
  ln0: number,
  range: LineRange,
): Decoration {
  const isFirst = ln0 === range.start;
  const isLast = ln0 === range.end - 1;
  if (isFirst && isLast) return set.single;
  if (isFirst) return set.top;
  if (isLast) return set.bottom;
  return set.mid;
}

const resultSlotDecorationsField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(_deco, tr) {
    const slots = tr.state.field(conflictSlotsField);
    if (slots.length === 0) return Decoration.none;
    const doc = tr.state.doc;
    const ranges: Range<Decoration>[] = [];
    for (const slot of slots) {
      if (slot.empty) continue;
      const lineRange = trackedSlotToLineRange(doc, slot);
      const decSet = resolveResultSlotDecoration(slot);
      for (let ln0 = lineRange.start; ln0 < lineRange.end; ln0 += 1) {
        const lineNo = ln0 + 1;
        if (lineNo < 1 || lineNo > doc.lines) continue;
        ranges.push(pickEdgeDec(decSet, ln0, lineRange).range(doc.line(lineNo).from));
      }
    }
    return Decoration.set(ranges, true);
  },
  provide: diffLineExtensions,
});

/** 构造中栏 `Result` 可编辑文档的冲突槽位追踪与语义高亮组合扩展。 */
export function createResultConflictSlotsExtension(): Extension {
  return [conflictSlotsField, resultSlotDecorationsField];
}

// ==============================
// 导出左右只读侧（Ours / Theirs）合并高亮扩展
// ==============================

/** 更新左右只读合并栏（Ours / Theirs）行底色的 StateEffect。 */
export const setMergeSideSlotsEffect = StateEffect.define<{
  readonly side: 'ours' | 'theirs';
  readonly slots: readonly MergeSlot[];
  readonly resolvedIds: ReadonlySet<number>;
}>();

/** 构造左栏 `Ours`（黛蓝 `--diff-ours-*`）或右栏 `Theirs`（固定绿 `--diff-add-*`）只读高亮扩展。 */
export function createMergeSideDecorationsExtension(): Extension {
  return StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(deco, tr) {
      let payload: {
        readonly side: 'ours' | 'theirs';
        readonly slots: readonly MergeSlot[];
        readonly resolvedIds: ReadonlySet<number>;
      } | null = null;
      for (const eff of tr.effects) {
        if (eff.is(setMergeSideSlotsEffect)) payload = eff.value;
      }
      if (!payload) return deco;
      const doc = tr.state.doc;
      const ranges: Range<Decoration>[] = [];
      for (const slot of payload.slots) {
        if (slot.kind === 'equal') continue;
        const lineRange = payload.side === 'ours' ? slot.ours : slot.theirs;
        if (lineRange.start >= lineRange.end) continue;
        let decSet: ReturnType<typeof makeMergeLineSet>;
        if (slot.kind === 'conflict' && !payload.resolvedIds.has(slot.id)) {
          decSet = RESULT_LINE_CONFLICT;
        } else if (payload.side === 'ours') {
          decSet = RESULT_LINE_OURS;
        } else {
          decSet = RESULT_LINE_THEIRS;
        }
        for (let ln0 = lineRange.start; ln0 < lineRange.end; ln0 += 1) {
          const lineNo = ln0 + 1;
          if (lineNo < 1 || lineNo > doc.lines) continue;
          ranges.push(pickEdgeDec(decSet, ln0, lineRange).range(doc.line(lineNo).from));
        }
      }
      return Decoration.set(ranges, true);
    },
    provide: diffLineExtensions,
  });
}

// ==============================
// 私有辅助
// ==============================

function lineRangeToDocSpan(
  doc: Text,
  range: LineRange,
): { readonly from: number; readonly to: number; readonly empty: boolean } {
  if (range.start >= range.end) {
    if (doc.length === 0) return { from: 0, to: 0, empty: true };
    if (range.start < doc.lines) {
      const pos = doc.line(range.start + 1).from;
      return { from: pos, to: pos, empty: true };
    }
    const endPos = doc.line(doc.lines).to;
    return { from: endPos, to: endPos, empty: true };
  }
  const startNo = clamp(range.start + 1, 1, doc.lines);
  const endNo = clamp(range.end, startNo, doc.lines);
  return {
    from: doc.line(startNo).from,
    to: doc.line(endNo).to,
    empty: false,
  };
}

function resolveResultSlotDecoration(slot: TrackedConflictSlot) {
  if (slot.kind === 'conflict' && !slot.resolved) return RESULT_LINE_CONFLICT;
  if (slot.kind === 'auto-ours' || slot.resolution === 'ours') return RESULT_LINE_OURS;
  if (slot.kind === 'auto-theirs' || slot.resolution === 'theirs') return RESULT_LINE_THEIRS;
  return RESULT_LINE_RESOLVED;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}
