/**
 * `[Renderer]` CodeMirror 6 原生镜像行号槽位扩展（`gutter({ side: 'after' })`，`design/0103`）。
 *
 * @remarks
 * - 严禁使用 CSS `flex-direction: row-reverse` 实现左栏镜像行号（会导致 `scrollLeft` 反向与选区偏移）；
 * - 统一在行号 DOM 节点标注 `data-line-number`，确保与 `GitDiffSheet` 全局指针捕获守卫完全兼容；
 * - 支持补丁投影模式下的虚拟 1-based 原文件行号表（`virtualLineNumbers`）。
 */

import { StateEffect, StateField, type Extension } from '@codemirror/state';
import { gutter, GutterMarker, type EditorView } from '@codemirror/view';

// ==============================
// 导出虚拟行号更新效应与行号槽位扩展工厂
// ==============================

/** 更新补丁投影虚拟行号映射表（下标为 0-based 文档行索引，值为 1-based 原文件行号）。 */
export const setVirtualLineNumbersEffect = StateEffect.define<readonly number[] | null>();

/** 更新单栏统一视图的逐行差异侧别映射表（下标为 0-based 文档行索引，用于精确标注 `data-diff-side`）。 */
export const setVirtualLineSidesEffect = StateEffect.define<
  readonly ('deletions' | 'additions')[] | null
>();

/** 为 `EditorState.create` 首帧直接注入初始虚拟行号映射表（避免挂后补 dispatch 引起行号跳动）。 */
export function initVirtualLineNumbers(
  numbers: readonly number[] | null,
): Extension {
  return virtualLineNumbersField.init(() => numbers);
}

/** 为 `EditorState.create` 首帧直接注入初始单栏逐行侧别映射表。 */
export function initVirtualLineSides(
  sides: readonly ('deletions' | 'additions')[] | null,
): Extension {
  return virtualLineSidesField.init(() => sides);
}

/** 构造差异视图行号槽位时的配置选项。 */
export interface DiffLineNumberGutterOptions {
  /** 行号槽位置于正文左侧（`'before'`）还是贴近中央连接带右侧（`'after'`）。 */
  readonly side: 'before' | 'after';
  /** 逻辑差异侧标识（写入 `data-diff-side`，供行号拖拽审阅判定）。 */
  readonly diffSide: 'deletions' | 'additions' | 'ours' | 'result' | 'theirs';
}

const virtualLineNumbersField = StateField.define<readonly number[] | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setVirtualLineNumbersEffect)) {
        return effect.value;
      }
    }
    return value;
  },
});

const virtualLineSidesField = StateField.define<readonly ('deletions' | 'additions')[] | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setVirtualLineSidesEffect)) {
        return effect.value;
      }
    }
    return value;
  },
});

class DiffLineNumberMarker extends GutterMarker {
  constructor(
    private readonly displayNo: number | null,
    private readonly diffSide: string,
  ) {
    super();
  }

  eq(other: DiffLineNumberMarker): boolean {
    return this.displayNo === other.displayNo && this.diffSide === other.diffSide;
  }

  toDOM(): HTMLElement {
    const el = document.createElement('span');
    el.className = 'verdor-diff-line-no';
    if (this.displayNo !== null) {
      el.dataset.lineNumber = String(this.displayNo);
      el.dataset.diffSide = this.diffSide;
      el.textContent = String(this.displayNo);
    } else {
      el.textContent = '';
    }
    return el;
  }
}

const FOLD_PLACEHOLDER_MARKER = new DiffLineNumberMarker(null, 'fold');

function resolveDisplayLineNumber(view: EditorView, docLineNumber1: number): number {
  const virtualMap = view.state.field(virtualLineNumbersField, false);
  if (virtualMap && docLineNumber1 >= 1 && docLineNumber1 <= virtualMap.length) {
    const mapped = virtualMap[docLineNumber1 - 1];
    if (typeof mapped === 'number' && Number.isFinite(mapped) && mapped > 0) {
      return mapped;
    }
  }
  return docLineNumber1;
}

function maxDigitsLabel(view: EditorView): string {
  const virtualMap = view.state.field(virtualLineNumbersField, false);
  const maxNo =
    virtualMap && virtualMap.length > 0
      ? Math.max(view.state.doc.lines, virtualMap[virtualMap.length - 1] ?? 1)
      : Math.max(1, view.state.doc.lines);
  return '9'.repeat(Math.max(2, String(maxNo).length));
}

/**
 * 构造支持原生 `side: 'before' | 'after'` 与虚拟行号映射的 CodeMirror 6 行号槽扩展。
 */
export function createDiffLineNumberGutter(options: DiffLineNumberGutterOptions): Extension {
  return [
    virtualLineNumbersField,
    virtualLineSidesField,
    gutter({
      class: 'cm-lineNumbers verdor-diff-lineNumbers',
      side: options.side,
      lineMarker(view, line) {
        const lineNo1 = view.state.doc.lineAt(line.from).number;
        const displayNo = resolveDisplayLineNumber(view, lineNo1);
        const sideMap = view.state.field(virtualLineSidesField, false);
        const diffSide =
          sideMap && lineNo1 >= 1 && lineNo1 <= sideMap.length
            ? sideMap[lineNo1 - 1]!
            : options.diffSide;
        return new DiffLineNumberMarker(displayNo, diffSide);
      },
      widgetMarker() {
        return FOLD_PLACEHOLDER_MARKER;
      },
      lineMarkerChange(update) {
        return (
          update.docChanged ||
          update.transactions.some((tr) =>
            tr.effects.some(
              (e) => e.is(setVirtualLineNumbersEffect) || e.is(setVirtualLineSidesEffect),
            ),
          )
        );
      },
      initialSpacer(view) {
        return new DiffLineNumberMarker(Number(maxDigitsLabel(view)), options.diffSide);
      },
      updateSpacer(spacer, update) {
        const nextNum = Number(maxDigitsLabel(update.view));
        const next = new DiffLineNumberMarker(nextNum, options.diffSide);
        return spacer instanceof DiffLineNumberMarker && spacer.eq(next) ? spacer : next;
      },
    }),
  ];
}
