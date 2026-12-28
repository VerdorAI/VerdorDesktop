/**
 * `[Renderer]` 全局大屏媒体与引用查看器状态库（`design/0086`，对齐 Mermaid 全屏画布体验）。
 *
 * @remarks
 * 供输入舱右侧堆叠、时间轴用户消息堆叠、输入舱行内图片芯片与 Markdown 本地图片链接共同调用，
 * 确保对话框与时间轴内的图片点击一律进入大屏缩放平移查看器，绝不错误触发右侧文件系统面板。
 */

import { create } from 'zustand';
import type {
  BrowserAnnotationQuote,
  CodeComposerQuote,
  LegacyReviewCodeComposerQuote,
  PluginMentionQuote,
  ReviewCommentsComposerQuote,
} from '@/stores/workspace.store';

// ==============================
// 导出大屏查看条目契约
// ==============================

/** 全局大屏查看器中的图片条目契约（点击严禁跳转右侧文件系统面板，对应 `design/0086`）。 */
export interface MediaLightboxImageItem {
  /** 条目在当前查看队列中的唯一标识。 */
  readonly id: string;
  /** 判别类型标识。 */
  readonly kind: 'image';
  /** 顶部标题微胶囊展示名称。 */
  readonly name: string;
  /** 可选即时内存预览或缩略图 URL。 */
  readonly src?: string;
  /** 可选工作区或外部本地路径（用于按需加载全分辨率原图）。 */
  readonly localPath?: string;
  /** 解析相对路径时的基准目录。 */
  readonly baseDir?: string;
  /** 所属工作区物理根目录。 */
  readonly workspaceRoot?: string;
  /** 可选已格式化的文件体积文案。 */
  readonly sizeLabel?: string;
  /** 可选附加副元信息文案。 */
  readonly metaLabel?: string;
  /** 图片 MIME 类型。 */
  readonly mimeType?: string;
  /** 当前模型不支持图片输入时的温和提醒文案。 */
  readonly unsupportedNotice?: string;
}

/** 全局大屏查看器中的常规文件条目契约。 */
export interface MediaLightboxFileItem {
  /** 条目唯一标识。 */
  readonly id: string;
  /** 判别类型标识。 */
  readonly kind: 'file';
  /** 文件展示名。 */
  readonly name: string;
  /** 可选本地文件路径。 */
  readonly localPath?: string;
  /** 解析相对路径时的基准目录。 */
  readonly baseDir?: string;
  /** 所属工作区物理根目录。 */
  readonly workspaceRoot?: string;
  /** 可选文件体积文案。 */
  readonly sizeLabel?: string;
  /** 可选副元信息文案。 */
  readonly metaLabel?: string;
  /** 文件 MIME 类型。 */
  readonly mimeType?: string;
  /** 拖拽或选取尚未落盘时的内存 `File` 对象。 */
  readonly file?: File;
  /** 允许用户在全屏预览内显式点击次级按钮「在文件面板中打开」（图片严禁透传此标记）。 */
  readonly allowOpenInFiles?: boolean;
}

/** 全局大屏查看器中的单批次审阅意见条目契约（支持大屏逐条原位编辑与删除）。 */
export interface MediaLightboxReviewItem {
  /** 条目唯一标识。 */
  readonly id: string;
  /** 判别类型标识。 */
  readonly kind: 'review_comments';
  /** 审阅批次展示标题。 */
  readonly name: string;
  /** 关联的审阅意见引用载荷。 */
  readonly quote: ReviewCommentsComposerQuote | LegacyReviewCodeComposerQuote;
  /** 大屏原位编辑审阅批注后回写输入舱草稿的回调。 */
  readonly onUpdateQuote?: (
    quoteId: string,
    patch: Partial<Omit<ReviewCommentsComposerQuote, 'id' | 'kind'>>,
  ) => void;
  /** 移除整批审阅引用的回调。 */
  readonly onRemoveQuote?: (quoteId: string) => void;
}

/** 全局大屏查看器中的插件实体引用条目契约（如 GitHub Issue / PR）。 */
export interface MediaLightboxPluginMentionItem {
  /** 条目唯一标识。 */
  readonly id: string;
  /** 判别类型标识。 */
  readonly kind: 'plugin_mention';
  /** 实体展示标题。 */
  readonly name: string;
  /** 插件实体引用载荷。 */
  readonly quote: PluginMentionQuote;
  /** 从输入舱草稿移除该引用的回调。 */
  readonly onRemoveQuote?: (quoteId: string) => void;
}

/** 全局大屏查看器中的代码片段摘录条目契约。 */
export interface MediaLightboxCodeQuoteItem {
  /** 条目唯一标识。 */
  readonly id: string;
  /** 判别类型标识。 */
  readonly kind: 'code_quote';
  /** 源码文件名或标题。 */
  readonly name: string;
  /** 可选行区间标签（如 `L12–L28`）。 */
  readonly lineRange?: string;
  /** 代码摘录引用载荷。 */
  readonly quote: CodeComposerQuote | ReviewCommentsComposerQuote;
  /** 从输入舱草稿移除该摘录的回调。 */
  readonly onRemoveQuote?: (quoteId: string) => void;
}

/** 全局大屏查看器中的内置浏览器元素标注条目契约。 */
export interface MediaLightboxBrowserAnnotationItem {
  /** 条目唯一标识。 */
  readonly id: string;
  /** 判别类型标识。 */
  readonly kind: 'browser_annotation';
  /** 标注页面或元素展示名。 */
  readonly name: string;
  /** 浏览器元素圈选标注载荷。 */
  readonly quote: BrowserAnnotationQuote;
  /** 从输入舱草稿移除该标注的回调。 */
  readonly onRemoveQuote?: (quoteId: string) => void;
}

/** 全局大屏查看器支持的全部媒体与结构化引用辨析联合类型（以 `kind` 判别）。 */
export type MediaLightboxItem =
  | MediaLightboxImageItem
  | MediaLightboxFileItem
  | MediaLightboxReviewItem
  | MediaLightboxPluginMentionItem
  | MediaLightboxCodeQuoteItem
  | MediaLightboxBrowserAnnotationItem;

// ==============================
// 导出状态库与命令式入口
// ==============================

interface MediaLightboxState {
  readonly open: boolean;
  readonly items: readonly MediaLightboxItem[];
  readonly activeIndex: number;
  readonly openItems: (items: readonly MediaLightboxItem[], initialIndex?: number) => void;
  readonly setActiveIndex: (index: number) => void;
  readonly step: (delta: -1 | 1) => void;
  readonly removeItem: (id: string) => void;
  readonly close: () => void;
}

/** 全局大屏媒体与引用查看器 Zustand Store（由 `GlobalMediaLightboxHost` 唯一消费渲染）。 */
export const useMediaLightboxStore = create<MediaLightboxState>((set) => ({
  open: false,
  items: [],
  activeIndex: 0,
  openItems: (items, initialIndex = 0) => {
    if (items.length === 0) return;
    const clamped = Math.max(0, Math.min(Math.trunc(initialIndex), items.length - 1));
    set({ open: true, items, activeIndex: clamped });
  },
  setActiveIndex: (index) =>
    set((state) => {
      if (state.items.length === 0) return state;
      const clamped = Math.max(0, Math.min(Math.trunc(index), state.items.length - 1));
      return clamped === state.activeIndex ? state : { activeIndex: clamped };
    }),
  step: (delta) =>
    set((state) => {
      const len = state.items.length;
      if (len <= 1) return state;
      return { activeIndex: (state.activeIndex + delta + len) % len };
    }),
  removeItem: (id) =>
    set((state) => {
      const idx = state.items.findIndex((entry) => entry.id === id);
      if (idx < 0) return state;
      const nextItems = state.items.filter((entry) => entry.id !== id);
      if (nextItems.length === 0) {
        return { open: false, items: [], activeIndex: 0 };
      }
      const nextIndex =
        idx < state.activeIndex
          ? state.activeIndex - 1
          : Math.min(state.activeIndex, nextItems.length - 1);
      return { items: nextItems, activeIndex: Math.max(0, nextIndex) };
    }),
  close: () => set({ open: false, items: [], activeIndex: 0 }),
}));

/**
 * 命令式打开全屏媒体/引用大屏查看器（支持单张或多条目画廊切换）。
 */
export function openMediaLightbox(
  items: readonly MediaLightboxItem[],
  initialIndex = 0,
): void {
  useMediaLightboxStore.getState().openItems(items, initialIndex);
}
