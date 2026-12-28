/**
 * `[Renderer]` TipTap 混合块级 Markdown 编辑器扩展集与行内批注 Decoration 插件（`design/0055`）。
 *
 * @remarks
 * 严格单点收口于 `components/markdown-editor/` 目录，严禁聊天流组件导入本模块。
 */

import { Extension, Node, mergeAttributes, type Extensions } from '@tiptap/core';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { ReactNodeViewRenderer } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import type { PendingReviewComment } from '@/stores/workspace.store';
import { AlertBlockView } from './AlertBlockView';
import { CodeFenceView } from './CodeFenceView';
import { InlineMathView, MathBlockView } from './MathViews';
import { RawMdxBlockView } from './RawMdxBlockView';
import { WorkspaceImageView } from './WorkspaceImageView';

const PRESERVED_BLOCK_TYPES = [
  'paragraph',
  'heading',
  'blockquote',
  'bulletList',
  'orderedList',
  'taskList',
  'codeBlock',
  'horizontalRule',
  'table',
  'verdorAlert',
  'verdorMathBlock',
  'verdorRawBlock',
  'verdorImage',
];

/**
 * 为全部顶级块挂载非 DOM 渲染的原始源码与防漂移锚点元数据属性，
 * 实现未修改块的字节级原样保真与估算源码行参考。
 */
const BlockPreservationExtension = Extension.create({
  name: 'verdorBlockPreservation',
  addGlobalAttributes() {
    return [
      {
        types: PRESERVED_BLOCK_TYPES,
        attributes: {
          rawSource: { default: null, renderHTML: () => ({}) },
          originFingerprint: { default: null, renderHTML: () => ({}) },
          separatorBefore: { default: null, renderHTML: () => ({}) },
          approxStartLine: { default: 0, renderHTML: () => ({}) },
          approxEndLine: { default: 0, renderHTML: () => ({}) },
        },
      },
    ];
  },
});

const VerdorAlertNode = Node.create({
  name: 'verdorAlert',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      kind: { default: 'note' },
      title: { default: '' },
    };
  },

  parseHTML() {
    return [{ tag: 'aside[data-slot="markdown-alert"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['aside', mergeAttributes(HTMLAttributes, { 'data-slot': 'markdown-alert' }), 0];
  },

  addNodeView() {
    return ReactNodeViewRenderer(AlertBlockView);
  },
});

const VerdorMathBlockNode = Node.create({
  name: 'verdorMathBlock',
  group: 'block',
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      latex: { default: '' },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-slot="markdown-math-block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-slot': 'markdown-math-block' })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MathBlockView);
  },
});

const VerdorInlineMathNode = Node.create({
  name: 'verdorInlineMath',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      latex: { default: '' },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-slot="markdown-inline-math"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-slot': 'markdown-inline-math' })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(InlineMathView);
  },
});

const VerdorRawBlockNode = Node.create({
  name: 'verdorRawBlock',
  group: 'block',
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      raw: { default: '' },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-slot="markdown-raw-block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-slot': 'markdown-raw-block' })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(RawMdxBlockView);
  },
});

const VerdorImageNode = Node.create<{ workspaceRoot?: string; sourceFilePath?: string }>({
  name: 'verdorImage',
  group: 'block',
  atom: true,
  selectable: true,

  addOptions() {
    return {
      workspaceRoot: undefined,
      sourceFilePath: undefined,
    };
  },

  addStorage() {
    return {
      workspaceRoot: this.options.workspaceRoot,
      sourceFilePath: this.options.sourceFilePath,
    };
  },

  addAttributes() {
    return {
      src: { default: '' },
      alt: { default: '' },
      title: { default: '' },
    };
  },

  parseHTML() {
    return [{ tag: 'figure[data-slot="markdown-image-node"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['figure', mergeAttributes(HTMLAttributes, { 'data-slot': 'markdown-image-node' })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(WorkspaceImageView);
  },
});

// ==============================
// ProseMirror 行内待发批注 Decoration 插件（零源码污染）
// ==============================

/** ProseMirror 行内审阅批注 Decoration 插件持有的只读映射状态。 */
export interface InlineReviewDecorationState {
  /** 按 1-based 顶级块序号分组的待发批注映射表。 */
  readonly byBlockIndex: ReadonlyMap<number, readonly PendingReviewComment[]>;
  /** 当前外部请求定位高亮的 1-based 顶级块序号。 */
  readonly highlightedBlock: number | null;
  /** 删除指定审阅批注的回调。 */
  readonly onRemoveComment: (id: string) => void;
  /** 点击批注微标聚焦目标块的回调。 */
  readonly onFocusBlock?: (blockIndex: number) => void;
}

/** 用于通过事务 Meta 更新行内待发批注装饰的 ProseMirror `PluginKey`。 */
export const INLINE_REVIEW_PLUGIN_KEY = new PluginKey<InlineReviewDecorationState>('verdorMarkdownInlineReviews');

function buildInlineCommentWidget(
  blockIndex: number,
  comments: readonly PendingReviewComment[],
  onRemoveComment: (id: string) => void,
): HTMLElement {
  const container = document.createElement('div');
  container.setAttribute('data-slot', 'markdown-inline-comment-slot');
  container.setAttribute('data-block-index', String(blockIndex));
  container.contentEditable = 'false';
  container.className = 'verdor-md-inline-comment-slot';

  const tEditor = (key: string) =>
    String(
      rendererI18n.t(`markdownEditor.${key}`, {
        ns: 'rightSide',
        lng: getActiveRendererLocale(),
      }),
    );

  for (const item of comments) {
    const startBlock = item.startBlock ?? blockIndex;
    const endBlock = item.endBlock ?? startBlock;
    const blockLabel = startBlock === endBlock ? `§${startBlock}` : `§${startBlock}–§${endBlock}`;

    const card = document.createElement('div');
    card.setAttribute('data-slot', 'markdown-inline-comment-card');
    card.setAttribute('data-comment-id', item.id);
    card.className = 'verdor-md-inline-comment-card';

    const header = document.createElement('div');
    header.className = 'verdor-md-inline-comment-header';

    const left = document.createElement('div');
    left.className = 'verdor-md-inline-comment-meta';

    const title = document.createElement('span');
    title.className = 'verdor-md-inline-comment-title';
    title.textContent = tEditor('reviewComments');

    const posBadge = document.createElement('span');
    posBadge.className = 'verdor-md-inline-comment-badge-lapis';
    posBadge.textContent = blockLabel;

    const statusBadge = document.createElement('span');
    statusBadge.className = 'verdor-md-inline-comment-badge-pending';
    statusBadge.textContent = tEditor('pendingSend');

    left.append(title, posBadge, statusBadge);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.setAttribute('aria-label', tEditor('deleteCommentAria'));
    removeBtn.className = 'verdor-md-inline-comment-remove';
    removeBtn.textContent = tEditor('remove');
    removeBtn.addEventListener('mousedown', (e) => e.preventDefault());
    removeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      onRemoveComment(item.id);
    });

    header.append(left, removeBtn);
    card.appendChild(header);

    if (item.quoteText?.trim()) {
      const quote = document.createElement('div');
      quote.className = 'verdor-md-inline-comment-quote';
      quote.textContent = `「${item.quoteText.trim().replace(/\s+/g, ' ')}」`;
      card.appendChild(quote);
    }

    const body = document.createElement('p');
    body.className = 'verdor-md-inline-comment-body';
    body.textContent = item.comment;
    card.appendChild(body);

    container.appendChild(card);
  }

  return container;
}

const InlineReviewDecorationsExtension = Extension.create<{
  onRemoveComment: (id: string) => void;
}>({
  name: 'verdorInlineReviewDecorations',

  addOptions() {
    return {
      onRemoveComment: () => {},
    };
  },

  addProseMirrorPlugins() {
    const defaultRemove = this.options.onRemoveComment;
    return [
      new Plugin<InlineReviewDecorationState>({
        key: INLINE_REVIEW_PLUGIN_KEY,
        state: {
          init: () => ({
            byBlockIndex: new Map(),
            highlightedBlock: null,
            onRemoveComment: defaultRemove,
          }),
          apply(tr, prev) {
            const meta = tr.getMeta(INLINE_REVIEW_PLUGIN_KEY) as Partial<InlineReviewDecorationState> | undefined;
            if (!meta) return prev;
            return {
              ...prev,
              ...meta,
            };
          },
        },
        props: {
          decorations(state) {
            const pluginState = INLINE_REVIEW_PLUGIN_KEY.getState(state);
            if (!pluginState) return DecorationSet.empty;

            const decos: Decoration[] = [];
            let blockIdx = 0;
            state.doc.forEach((child, offset) => {
              blockIdx += 1;
              const startPos = offset;
              const endPos = offset + child.nodeSize;

              // 为每个顶级块附加 data-block-index 与高亮类（供段落号轨道精准测量对齐）
              const attrs: Record<string, string> = {
                'data-block-index': String(blockIdx),
              };
              if (pluginState.highlightedBlock === blockIdx) {
                attrs.class = 'verdor-md-block-highlight';
              }
              decos.push(Decoration.node(startPos, endPos, attrs));

              const blockComments = pluginState.byBlockIndex.get(blockIdx);
              if (blockComments && blockComments.length > 0) {
                const key = `comment-${blockIdx}-${blockComments.map((c) => c.id).join(',')}`;
                decos.push(
                  Decoration.widget(
                    endPos,
                    () => buildInlineCommentWidget(blockIdx, blockComments, pluginState.onRemoveComment),
                    { side: -1, key },
                  ),
                );
              }
            });

            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
    ];
  },
});

/** {@link buildMarkdownEditorExtensions} 的工作区路径与批注回调配置。 */
export interface BuildMarkdownExtensionsOptions {
  /** 当前会话工作区物理根目录（供图片节点安全解析相对路径）。 */
  readonly workspaceRoot?: string;
  /** 当前编辑文档相对路径。 */
  readonly sourceFilePath?: string;
  /** 删除指定行内待发批注的回调。 */
  readonly onRemoveComment: (id: string) => void;
}

/** 构造 TipTap 混合块级编辑器完整扩展链。 */
export function buildMarkdownEditorExtensions(options: BuildMarkdownExtensionsOptions): Extensions {
  // 通过 StarterKit 扩展并覆写 CodeBlock 的 ReactNodeViewRenderer 与 fence 元数据属性
  const CustomCodeBlock = Node.create({
    name: 'codeBlock',
    group: 'block',
    content: 'text*',
    marks: '',
    code: true,
    defining: true,

    addAttributes() {
      return {
        language: { default: null },
        meta: { default: '' },
        fenceChar: { default: '`' },
        fenceLen: { default: 3 },
      };
    },

    parseHTML() {
      return [{ tag: 'pre', preserveWhitespace: 'full' }];
    },

    renderHTML({ HTMLAttributes }) {
      return ['pre', mergeAttributes(HTMLAttributes), ['code', 0]];
    },

    addNodeView() {
      return ReactNodeViewRenderer(CodeFenceView);
    },
  });

  return [
    StarterKit.configure({
      codeBlock: false,
      link: {
        openOnClick: false,
        HTMLAttributes: {
          rel: 'noopener noreferrer nofollow',
        },
      },
    }),
    CustomCodeBlock,
    TaskList,
    TaskItem.configure({ nested: true }),
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader,
    TableCell,
    VerdorAlertNode,
    VerdorMathBlockNode,
    VerdorInlineMathNode,
    VerdorRawBlockNode,
    VerdorImageNode.configure({
      workspaceRoot: options.workspaceRoot,
      sourceFilePath: options.sourceFilePath,
    }),
    BlockPreservationExtension,
    InlineReviewDecorationsExtension.configure({
      onRemoveComment: options.onRemoveComment,
    }),
  ];
}
