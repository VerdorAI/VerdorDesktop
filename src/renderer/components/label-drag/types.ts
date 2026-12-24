/**
 * `[Renderer]` 物理随风摇曳 Label 拖拽模块类型契约定义。
 *
 * @packageDocumentation
 */

import type { InlineLabelPresentation, InlineLabelTone } from '@shared/types/index';

// ==============================
// 导出拖拽载荷、源快照与投放区契约
// ==============================

/**
 * 拖入对话输入舱后插入干净原子芯片所需的语义载荷（零 HTML / 零 CSS 样式污染）。
 */
export interface DraggableLabelChipPayload {
  /** 芯片规范目标键（如 `file:src/App.tsx`、`folder:docs/`、`img:preview.png`、`session:s1`）。 */
  readonly targetKey: string;
  /** 可选显示名称（Markdown 别名或短文件名）。 */
  readonly displayName?: string;
  /** 可选：条目所属工作区物理根目录（用于跨仓相对/绝对路径计算与多挂载识别）。 */
  readonly workspaceRoot?: string;
  /** 可选：规范路径（工作区内为相对路径，外部文件为绝对路径）。 */
  readonly filePath?: string;
  /** 可选：是否为目录条目。 */
  readonly isDir?: boolean;
  /** 可选：是否为仓库外外部路径。 */
  readonly isExternal?: boolean;
  /** 可选：多挂载仓库显示别名（用于芯片前缀与跨仓提示）。 */
  readonly mountAlias?: string;
  /** 可选：Git 变更多选批量拖拽载荷（供 Git 暂存/取消暂存投放区与输入舱复用）。 */
  readonly gitBatch?: {
    readonly root: string;
    readonly paths: readonly string[];
  };
  /** 可选：右侧内置浏览器标签拖拽元信息（同时支撑标签轨内纵向排序与拖入对话区引用）。 */
  readonly browserTab?: {
    readonly paneKey: 'pane-0' | 'pane-1';
    readonly tabId: string;
    readonly url: string;
    readonly compactRail?: boolean;
  };
  /** 可选插件扩展视觉元信息。 */
  readonly pluginMeta?: {
    readonly tone?: InlineLabelTone;
    readonly leadingIcon?: string;
    readonly badgeText?: string;
  };
}

/** 视口坐标系下的二维点坐标。 */
export interface DragPoint {
  readonly x: number;
  readonly y: number;
}

/** 视口坐标系下的矩形几何信息。 */
export interface DragRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * 启动一次物理 Label 拖拽时的完整源快照。
 */
export interface DraggableLabelSource {
  /** 当前拖拽源唯一实例 ID（用于在拖拽期间淡化原位标签占位）。 */
  readonly id: string;
  /** 三段式行内 Label 视觉描述符（用于 1:1 高保真渲染拖拽中的完整胶囊本体）。 */
  readonly presentation: InlineLabelPresentation;
  /** 落入对话输入舱时写入的干净芯片载荷。 */
  readonly chipPayload: DraggableLabelChipPayload;
  /** 起拖瞬间原始标签在视口中的精确边界盒（用于无跳变起拖与取消回弹归位）。 */
  readonly sourceRect: DragRect;
  /** 指针按下时的视口坐标。 */
  readonly pointerStart: DragPoint;
  /** 指针相对原始标签左上角的抓取偏移（用于动态锚定悬挂摇曳支点）。 */
  readonly grabOffset: DragPoint;
  /** 是否采用紧凑胶囊视觉尺度。 */
  readonly compact?: boolean;
}

/** 物理拖拽会话当前阶段。 */
export type LabelDragPhase = 'dragging' | 'settling';

/** 物理拖拽释放结算结果：成功落入对话区或取消回弹原位。 */
export type LabelDragOutcome = 'dropped' | 'cancelled';

/**
 * 全局唯一的活跃物理 Label 拖拽会话快照。
 */
export interface ActiveLabelDragSession {
  /** 单调递增的会话序号（确保连续拖拽间 React 动画实例严格隔离）。 */
  readonly sessionId: number;
  /** 当前所处阶段：跟手拖拽中或释放结算中。 */
  readonly phase: LabelDragPhase;
  /** 结算阶段的结果方向。 */
  readonly outcome?: LabelDragOutcome;
  /** 起拖源快照。 */
  readonly source: DraggableLabelSource;
  /** 拖拽启动时的时间戳（`performance.now()`，用于计算微风相位）。 */
  readonly startedAtMs: number;
  /** 实时指针视口坐标。 */
  readonly pointer: DragPoint;
  /** 当前指针悬停命中的有效投放区 ID；未命中时为 `null`。 */
  readonly hoveredZoneId: string | null;
  /** 命中并落入投放区时的最终释放点坐标。 */
  readonly dropPoint?: DragPoint;
}

/** 投放区语义分类（用于覆盖式 Sheet 自动收起决策与重叠区消歧）。 */
export type LabelDropZoneKind = 'composer' | 'editor' | 'git-stage' | 'browser-tab-list' | 'custom';

/**
 * 可承接物理 Label 投放的目标区域注册项（如对话输入框卡片、代码/Markdown 编辑器或 Git 暂存分组）。
 */
export interface LabelDropZoneRegistration {
  /** 投放区唯一标识。 */
  readonly id: string;
  /** 可选语义分类（默认 `'custom'`）。 */
  readonly kind?: LabelDropZoneKind;
  /** 可选命中优先级（数值越大越优先命中，默认 `0`；用于上层浮层/编辑器优先于底层输入舱）。 */
  readonly priority?: number;
  /** 返回投放区承载 DOM 元素用于视口命中检测。 */
  readonly getElement: () => HTMLElement | null;
  /** 可选实时禁用判断（如输入框处于离线/发送锁定态或编辑器只读时返回 `true`）。 */
  readonly isDisabled?: () => boolean;
  /** 可选载荷准入过滤；返回 `false` 时当前投放区跳过命中，交由下层投放区承接。 */
  readonly accepts?: (payload: DraggableLabelChipPayload) => boolean;
  /**
   * 拖拽标签在当前投放区内松手时触发的落点回调。
   * 返回 `false` 表示拒绝承接并触发回弹归位；其余情况视为成功承接并执行吸入动画。
   */
  readonly onDrop: (payload: DraggableLabelChipPayload, point: DragPoint) => boolean | void;
}
