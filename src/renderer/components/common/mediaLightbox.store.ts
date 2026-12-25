/**
 * `[Renderer]` 全局大屏媒体与引用查看器状态库（对齐 Mermaid 全屏画布体验）。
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

export interface MediaLightboxImageItem {
  readonly id: string;
  readonly kind: 'image';
  readonly name: string;
  readonly src?: string;
  readonly localPath?: string;
  readonly baseDir?: string;
  readonly workspaceRoot?: string;
  readonly sizeLabel?: string;
  readonly metaLabel?: string;
  readonly mimeType?: string;
  readonly unsupportedNotice?: string;
}

export interface MediaLightboxFileItem {
  readonly id: string;
  readonly kind: 'file';
  readonly name: string;
  readonly localPath?: string;
  readonly baseDir?: string;
  readonly workspaceRoot?: string;
  readonly sizeLabel?: string;
  readonly metaLabel?: string;
  readonly mimeType?: string;
  readonly file?: File;
  /** 允许用户在全屏预览内显式点击次级按钮「在文件面板中打开」（图片严禁透传此标记）。 */
  readonly allowOpenInFiles?: boolean;
}

export interface MediaLightboxReviewItem {
  readonly id: string;
  readonly kind: 'review_comments';
  readonly name: string;
  readonly quote: ReviewCommentsComposerQuote | LegacyReviewCodeComposerQuote;
  readonly onUpdateQuote?: (
    quoteId: string,
    patch: Partial<Omit<ReviewCommentsComposerQuote, 'id' | 'kind'>>,
  ) => void;
  readonly onRemoveQuote?: (quoteId: string) => void;
}

export interface MediaLightboxPluginMentionItem {
  readonly id: string;
  readonly kind: 'plugin_mention';
  readonly name: string;
  readonly quote: PluginMentionQuote;
  readonly onRemoveQuote?: (quoteId: string) => void;
}

export interface MediaLightboxCodeQuoteItem {
  readonly id: string;
  readonly kind: 'code_quote';
  readonly name: string;
  readonly lineRange?: string;
  readonly quote: CodeComposerQuote | ReviewCommentsComposerQuote;
  readonly onRemoveQuote?: (quoteId: string) => void;
}

export interface MediaLightboxBrowserAnnotationItem {
  readonly id: string;
  readonly kind: 'browser_annotation';
  readonly name: string;
  readonly quote: BrowserAnnotationQuote;
  readonly onRemoveQuote?: (quoteId: string) => void;
}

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
