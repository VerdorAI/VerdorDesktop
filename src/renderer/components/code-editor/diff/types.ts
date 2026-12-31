/**
 * `[Renderer]` JetBrains 风格连接带代码差异与三栏合并视图核心领域类型契约（`design/0103`）。
 *
 * @remarks
 * 本文件零 DOM / React / CodeMirror 依赖，可同时被纯 TS 算法引擎、ESM Web Worker、
 * CodeMirror 6 扩展与 React 视图层安全复用。
 */

import type * as React from 'react';
import type { DiffLineAnnotation, SelectedLineRange } from '@/components/common/diffTypes';
import type { CodeEditorFindHandle } from '../UnifiedCodeEditor';

// ==============================
// 导出算法核与坐标映射类型
// ==============================

/** 差异视图布局模式：无空行贝塞尔连接带 / 留空对齐分栏 / 单栏统一。 */
export type DiffLayoutMode = 'ribbon' | 'aligned' | 'unified';

/** 单个差异块的语义类别。 */
export type DiffHunkKind = 'added' | 'deleted' | 'modified';

/** 差异侧标识（0 = 左侧/旧版本，1 = 右侧/新版本）。 */
export type DiffSideIndex = 0 | 1;

/** 文本行尾风格。 */
export type LineEnding = '\r\n' | '\n';

/** 0-based 左闭右开行区间 `[start, end)`。 */
export interface LineRange {
  readonly start: number;
  readonly end: number;
}

/** 单个行级变更块（行号为 0-based 左闭右开区间）。 */
export interface DiffHunk {
  readonly index: number;
  readonly kind: DiffHunkKind;
  readonly old: LineRange;
  readonly new: LineRange;
}

/** 单行内的词级变更字符区间（0-based UTF-16 偏移 `[start, end)`）。 */
export interface InlineCharSpan {
  readonly start: number;
  readonly end: number;
  /** 是否仅为水平空白变更（并排模式下可降低不透明度以突出文字变动）。 */
  readonly whitespaceOnly?: boolean;
}

/** 单段 Hunk 两侧逐行的词级差异高亮集合。 */
export interface HunkInlineMarks {
  /** 左侧该 Hunk 内第 `i` 行（对应 `hunk.old.start + i`）的词级变更区间。 */
  readonly old: readonly (readonly InlineCharSpan[])[];
  /** 右侧该 Hunk 内第 `i` 行（对应 `hunk.new.start + i`）的词级变更区间。 */
  readonly new: readonly (readonly InlineCharSpan[])[];
  /** 跨行连续改动中，处于首尾局部修改行之间的中间行标记（单栏仍保留词级高亮）。 */
  readonly continuousOld: readonly boolean[];
  readonly continuousNew: readonly boolean[];
}

/** 经过未改动区折叠投影后的单条视觉显示行。 */
export type DiffDisplayRow =
  | {
      readonly kind: 'line';
      /** 0-based 源文档行号。 */
      readonly line: number;
      /** 所属 Hunk 下标；未改动行为 `null`。 */
      readonly hunk: number | null;
      /** 若来自 Patch 投影模式，记录真实 1-based 原文件行号。 */
      readonly displayLineNumber?: number;
    }
  | {
      readonly kind: 'fold';
      /** 所属未改动间隙编号（第 0 段改动之前为 `0`）。 */
      readonly gap: number;
      /** 该侧被折叠的 0-based 源行区间 `[start, end)`。 */
      readonly lines: LineRange;
      /** 是否来自仅补丁模式（无完整原文可展开）。 */
      readonly unexpandable?: boolean;
    };

/** 统一滚动坐标与左右显示行号之间的分段映射节点。 */
export interface KnotPoint {
  /** 统一逻辑滚动坐标（单位：行）。 */
  readonly pos: number;
  /** 左侧 0-based 视觉显示行号。 */
  readonly left: number;
  /** 右侧 0-based 视觉显示行号。 */
  readonly right: number;
}

/** 已展开但允许一键重新收起的未改动段标记。 */
export interface OpenFoldMarker {
  readonly gap: number;
  /** 重新收起后第一个被隐藏的行在左侧的 0-based 视觉行号。 */
  readonly leftRow: number;
  /** 重新收起后第一个被隐藏的行在右侧的 0-based 视觉行号。 */
  readonly rightRow: number;
}

/** 完整的双栏/单栏差异计算结果与折叠/坐标映射模型。 */
export interface DiffComputedModel {
  readonly layoutMode: DiffLayoutMode;
  readonly oldLines: readonly string[];
  readonly newLines: readonly string[];
  readonly oldEol: LineEnding;
  readonly newEol: LineEnding;
  readonly hunks: readonly DiffHunk[];
  readonly inline: readonly (HunkInlineMarks | null)[];
  /** 两侧折叠后的视觉显示行序列 `[leftRows, rightRows]`。 */
  readonly rows: readonly [readonly DiffDisplayRow[], readonly DiffDisplayRow[]];
  /** 每个 Hunk 在两侧视觉行序列中的区间 `[leftHunkRows, rightHunkRows]`。 */
  readonly hunkRows: readonly [readonly LineRange[], readonly LineRange[]];
  /** 两侧成对出现的折叠行在各自 `rows` 中的索引对 `[leftRowIdx, rightRowIdx]`。 */
  readonly foldPairs: readonly (readonly [number, number])[];
  /** 已展开且可重新收起的未改动间隙锚点。 */
  readonly openFolds: readonly OpenFoldMarker[];
  /** 分段线性同步滚动映射节点表。 */
  readonly knots: readonly KnotPoint[];
  /** 统一滚动轴总行数。 */
  readonly totalScrollRows: number;
  /** 补丁投影模式下的 1-based 原文件行号表（全文模式为 `undefined`）。 */
  readonly virtualLineNumbers?: readonly [readonly number[], readonly number[]];
  /** 是否源自仅补丁投影。 */
  readonly isPatchProjected?: boolean;
}

// ==============================
// 导出三栏合并（diff3）领域类型
// ==============================

/** 三栏合并槽位语义类型。 */
export type MergeSlotKind = 'equal' | 'auto-ours' | 'auto-theirs' | 'conflict';

/** 冲突槽位解决方式。 */
export type MergeSlotResolution = 'ours' | 'theirs' | 'both' | 'manual' | 'dismissed';

/** 三栏合并中的单个语义区块。 */
export interface MergeSlot {
  readonly id: number;
  readonly kind: MergeSlotKind;
  readonly base: LineRange;
  readonly ours: LineRange;
  readonly theirs: LineRange;
  /** 在初始中栏结果文本中的 0-based 行区间。 */
  readonly result: LineRange;
  readonly resolved: boolean;
  readonly resolution?: MergeSlotResolution;
}

/** 三栏统一同步滚动分段点（以中栏 Result 为主轴）。 */
export interface KnotPoint3 {
  readonly pos: number;
  readonly ours: number;
  readonly result: number;
  readonly theirs: number;
}

/** 三栏合并完整初始计算结果。 */
export interface Merge3Model {
  readonly baseLines: readonly string[];
  readonly oursLines: readonly string[];
  readonly theirsLines: readonly string[];
  readonly resultLines: readonly string[];
  readonly resultEol: LineEnding;
  readonly initialResult: string;
  readonly slots: readonly MergeSlot[];
  readonly conflictCount: number;
  readonly knots3: readonly KnotPoint3[];
  readonly totalScrollRows: number;
}

// ==============================
// 导出视图组件 Props 与命令式句柄契约
// ==============================

/** 双栏/单栏连接带差异视图命令式控制句柄（兼容统一悬浮查找条）。 */
export interface RibbonDiffEditorHandle extends CodeEditorFindHandle {
  /** 跨虚拟视口与折叠区精确定位并脉冲高亮指定侧的 1-based 源行号。 */
  readonly revealLine: (line: number, side: 'deletions' | 'additions') => void;
  /** 跳转至上一处或下一处差异 Hunk。 */
  readonly navigateHunk: (direction: 'prev' | 'next') => void;
}

/** 双栏/单栏连接带代码差异编辑器属性。 */
export interface RibbonDiffEditorProps {
  /** 目标文件路径（用于 Lezer 18 家族语言识别与顶栏显示）。 */
  readonly filePath: string;
  /** 左侧基准完整文本（全文模式）。 */
  readonly oldContent?: string;
  /** 右侧目标完整文本（全文模式）。 */
  readonly newContent?: string;
  /** 仅补丁模式下的标准 Unified Diff（无完整原文时自动经 patchProjector 投影）。 */
  readonly unifiedPatch?: string;
  /** 左右两侧标题（例如「HEAD」「工作区」「最新磁盘版本」「本地草稿」）。 */
  readonly sideTitles?: readonly [left: string, right: string];
  /** 哪一侧在此版本中不存在该文件。 */
  readonly missingSide?: 'left' | 'right' | null;
  /** 视图布局模式：`'ribbon'`（默认无空行丝带）| `'aligned'`（留空对齐）| `'unified'`（单栏）。 */
  readonly layoutMode?: DiffLayoutMode;
  /** 允许直接编辑的侧：仅工作树实时态允许 `'right'`，暂存/历史强锁 `'none'`。 */
  readonly editableSide?: 'none' | 'right' | 'both';
  /** 左侧行号是否通过 CM6 原生 `gutter({ side: 'after' })` 贴近中间连接带。 @defaultValue `true` */
  readonly mirrorGutter?: boolean;
  /** 是否默认折叠长未改动区间（保留上下各 4 行上下文）。 @defaultValue `true` */
  readonly collapseUnchanged?: boolean;
  /** 是否显示行号槽位。 @defaultValue `true` */
  readonly showLineNumbers?: boolean;
  /** 是否开启软换行。 @defaultValue `false` */
  readonly wrapLines?: boolean;
  /** 是否展示右侧概览标尺（Overview Ruler）。 @defaultValue `true` */
  readonly showOverviewRuler?: boolean;
  /** 是否嵌入外部滚动流（强切 `aligned` 且禁用内层垂直滚动条）。 @defaultValue `false` */
  readonly embeddedInFlow?: boolean;
  /** 可编辑侧文本变更回调（已自动还原原文件行尾）。 */
  readonly onChange?: (side: 'left' | 'right', nextContent: string) => void;
  /** 触发保存回调（`⌘S` / `Ctrl+S`）。 */
  readonly onSave?: (side: 'left' | 'right', content: string) => void;
  /** 行号区拖选回调（兼容 `GitDiffSheet` 审阅批注流）。 */
  readonly onLineSelectionEnd?: (range: SelectedLineRange | null) => void;
  readonly selectedLines?: SelectedLineRange | null;
  /** 已加入待发批注的行区间集合（以朱批柔和底色与侧边竖线持续高亮）。 */
  readonly annotatedRanges?: readonly SelectedLineRange[];
  readonly lineAnnotations?: readonly DiffLineAnnotation<unknown>[];
  readonly renderAnnotation?: (annotation: DiffLineAnnotation<unknown>) => React.ReactNode;
  /** 查找状态或文本变更时通知外层刷新悬浮查找条计数。 */
  readonly onContentVersionChange?: (version: number) => void;
  readonly className?: string;
}

/** 三栏合并冲突解决器属性（`Ours | Result | Theirs`）。 */
export interface ThreeWayMergeEditorProps {
  readonly filePath: string;
  readonly baseContent: string;
  readonly oursContent: string;
  readonly theirsContent: string;
  readonly baseMissing?: boolean;
  readonly oursMissing?: boolean;
  readonly theirsMissing?: boolean;
  readonly sideTitles?: readonly [ours: string, result: string, theirs: string];
  readonly wrapLines?: boolean;
  readonly onResultChange?: (nextResult: string, remainingConflicts: number) => void;
  /** 点击保存/标记解决回调；`markStaged` 为 `true` 时联动 `StageWorkspaceFiles` 清除未合并索引。 */
  readonly onApplyResolved?: (resolvedContent: string, markStaged: boolean) => Promise<void> | void;
  readonly onClose?: () => void;
  readonly className?: string;
}
