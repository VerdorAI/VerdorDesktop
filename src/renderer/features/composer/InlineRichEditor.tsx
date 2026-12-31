/**
 * `[Renderer]` 输入舱光标处行内富文本混排编辑器与无 `×` 原子芯片 DOM 引擎模块。
 *
 * @remarks
 * 承接 `design/0019 §4.3`（`contentEditable` + `Range` 记忆 + 中文 IME 保护 + `@`/`#`/`/` 三路触发）、
 * `design/0084`（无 `×` 行内芯片 `.composer-chip` 物理拖拽至顶部回收坞移除与自源重投豁免）
 * 及 `design/0029`（文件/目录彩色图标芯片内嵌）。
 */

import * as React from 'react';
import {
  splitTrailingPluginRefSuffix,
  type InlineLabelPresentation,
  type InlineLabelTone,
} from '@shared/types/index';
import {
  extractSymbolLookupPath,
  hydrateChipLeadingIconElement,
  renderFileTypeSymbolSvgHtml,
  renderFolderTypeSymbolSvgHtml,
  resolveFileTypeSymbolKey,
} from '@/components/icons';
import {
  shouldSuppressLabelDragClick,
  startPendingLabelDrag,
  type DraggableLabelChipPayload,
} from '@/components/label-drag';
import {
  buildPluginLinkRulesFromPlugins,
  matchPluginLinkRules,
  resolvePluginLinkOpenTarget,
} from '@/features/link-preview/linkPatterns';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { usePluginStore } from '@/stores/plugin.store';
import {
  bindPlainAtMentionsToMarkup,
  bindPlainSkillRefsToMarkup,
  buildInlineRefToken,
  detectTrigger,
  parseMarkupSegments,
  resolveAtMentionTarget,
  resolveInlineChipPresentation,
  resolveSlashSkillTarget,
  type ActiveTrigger,
  type PluginMentionItem,
} from './composerTriggers';
import { highlightDraftMarkdown, visitDraftContent } from './draftMarkdown';
import { isQuickShellBangChar } from './quickShellState';
import './composer-editor.css';

// ==============================
// 导出行内富文本编辑器契约与纯 DOM 引擎函数
// ==============================

/**
 * 光标处检测到的带 DOM 文本节点锚点的实时触发器上下文。
 */
export interface InlineCaretTrigger {
  /** 触发器类别：`mention`（`@`）、`hash`（`#`）或 `slash`（`/`）。 */
  readonly kind: 'mention' | 'hash' | 'slash';
  /** 触发符号。 */
  readonly symbol: '@' | '#' | '/';
  /** 触发符号后的过滤查询词。 */
  readonly query: string;
  /** 触发词所在的 DOM 文本节点引用（用于精确原地替换，不破坏句中其余文本）。 */
  readonly node: Text;
  /** 触发符号在该文本节点内的起始偏移。 */
  readonly startOffset: number;
  /** 当前光标在该文本节点内的结束偏移。 */
  readonly endOffset: number;
}

/**
 * 经触发器或 `+` 菜单向当前光标处插入的行内芯片载荷。
 */
export interface InlineChipInsertPayload {
  /** 芯片规范目标键（如 `file:src/App.tsx`、`img:sketch.png`、`session:s1`、`pr:verdor-142`）。 */
  readonly targetKey: string;
  /** 可选显示名称（Markdown 别名或短文件名）。 */
  readonly displayName?: string;
  /** 可选插件扩展视觉元信息（配色、前导图标与图标语义色）。 */
  readonly pluginMeta?: Pick<
    PluginMentionItem,
    'tone' | 'leadingIcon' | 'leadingIconTone' | 'badgeText'
  >;
}

/**
 * {@link InlineRichEditor} 对外暴露的命令式操作句柄（供 `ComposerBar` 与 Wave 2 队列回填调用）。
 */
export interface InlineRichEditorHandle {
  /** 聚焦编辑器并将光标恢复至最近记忆位置或末尾。 */
  focus: () => void;
  /** 将三段式原子芯片精确插入当前光标后面（若带 `replaceTrigger` 则原地替换触发词）。 */
  insertChipAtCaret: (
    payload: InlineChipInsertPayload,
    replaceTrigger?: InlineCaretTrigger | null,
  ) => void;
  /** 根据视口落点坐标定位光标并插入三段式原子芯片（供物理 Label 拖拽投放使用）。 */
  insertChipAtPoint: (
    payload: InlineChipInsertPayload,
    clientX: number,
    clientY: number,
  ) => void;
  /** 将纯文本精确插入当前光标处（常用于 `/` 指令补全或粘贴纯文本）。 */
  insertTextAtCaret: (
    text: string,
    replaceTrigger?: InlineCaretTrigger | null,
  ) => void;
  /** 用给定纯文本同步替换整个草稿并将光标稳妥置于文本末尾（供空输入按 `Tab` 采纳预测使用）。 */
  applyTextAndFocusEnd: (text: string) => void;
  /** 清空编辑器内容并重置光标与触发状态。 */
  clear: () => void;
  /** 读取当前编辑器序列化后的 `draftMarkup` 字符串。 */
  getMarkup: () => string;
  /** 读取底层 `contentEditable` 容器 DOM 节点。 */
  getElement: () => HTMLDivElement | null;
}

/**
 * {@link InlineRichEditor} 组件属性。
 */
export interface InlineRichEditorProps {
  /** 含 `{{ref:...}}` 标记的受控草稿字符串（仅在 `syncVersion` 或 `mode` 变更时重建 DOM）。 */
  draftMarkup: string;
  /** 外部同步版本号：外部清空、切换会话、提交回滚或队列回填时递增此版本号以安全重建 DOM。 */
  syncVersion: number;
  /** 当前显示模式：欢迎态行高更舒展，对话态紧凑起步。 */
  mode?: 'welcome' | 'chat';
  /** 空态占位提示文案（由 CSS `:empty::before` 渲染）。 */
  placeholder?: string;
  /** 是否禁用输入。 */
  disabled?: boolean;
  /** 挂载时是否自动聚焦。 */
  autoFocus?: boolean;
  /** 编辑器内容变更时回传最新序列化 `draftMarkup`。 */
  onDraftMarkupChange: (nextMarkup: string) => void;
  /** 中文/东亚输入法组合态变化回调（用于在合成态即时隐藏 Ghost Text，防止与拼音预编辑重影）。 */
  onComposingChange?: (composing: boolean) => void;
  /** 非组合态 Enter 提交；⌘/Ctrl + Enter 仅反转本次运行态发送方式。 */
  onSubmit: (intent?: 'alternate') => void;
  /** 光标处 `@` / `#` / `/` 触发器上下文变化回调。 */
  onTriggerChange?: (trigger: InlineCaretTrigger | null) => void;
  /**
   * 外部补全浮层的键盘拦截回调（返回 `true` 表示事件已消费，阻止编辑器默认行为与提交）。
   */
  onTriggerKeyDown?: (event: React.KeyboardEvent<HTMLDivElement>) => boolean;
  /**
   * 空输入态按下普通 `Tab` 键采纳下一步输入预测时的回调（返回 `true` 表示已采纳并阻止焦点切走）。
   */
  onAcceptSuggestion?: () => boolean;
  /** 输入为空且按下 `Escape` 时的可选回调（如中断运行中轮次或隐藏下一步输入预测）。 */
  onEscapeEmpty?: () => void;
  /** 点击行内芯片时触发（如打开右侧文件/Diff 预览）。 */
  onChipClick?: (targetKey: string, displayName: string) => void;
  /** 鼠标悬停或离开行内芯片时触发（供桌面端 HoverCard 预览衔接）。 */
  onChipHoverChange?: (
    hovered: { readonly targetKey: string; readonly displayName: string; readonly element: HTMLElement } | null,
  ) => void;
  /** 粘贴或拖拽真实外部文件/图片时的分流回调（交由右侧 `ComposerAttachments` 附件堆叠承接）。 */
  onExternalFiles?: (files: readonly File[]) => void;
  /** 可选自定义芯片元数据解析器（用于回填历史/插件标签时恢复图标与尾标）。 */
  resolveChipMeta?: (
    targetKey: string,
    customLabel?: string,
  ) => InlineLabelPresentation;
  /** 可选已知技能名称集合（小写），用于在输入空格、粘贴或回填草稿时将 `/skill-name` 自动转为技能芯片。 */
  knownSkillNames?: ReadonlySet<string>;
  /** 所属输入舱投放区唯一标识（用于拖拽拎出芯片时标记 `originContainerId`，豁免自源重投，`design/0084`）。 */
  dropZoneId?: string;
  /** 从顶部回收坞点击「撤回」恢复被移除芯片前的草稿标记时的可选同步回调。 */
  onRestoreMarkupFromUndo?: (previousMarkup: string) => void;
  /** 是否允许在编辑器空态键入 `!` 或中文全角 `！` 时切入终端直跑模式（`design/0104`）。 */
  canEnterQuickShell?: boolean;
  /** 在编辑器空态交互式键入 `!` / `！`（非粘贴、非 IME 中间态）时回调请求切入终端直跑模式。 */
  onRequestEnterQuickShellMode?: () => void;
  /** 追加至 `contentEditable` 元素的自定义样式类名。 */
  className?: string;
}

// ==============================
// 纯 DOM 原子芯片构建、序列化与光标操作辅助（导出供单测直接验证）
// ==============================

const PR_OPEN_SVG =
  '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><line x1="6" x2="6" y1="9" y2="21"/></svg>';
const PR_CLOSED_SVG =
  '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="3"/><path d="M6 9v12"/><path d="m21 3-6 6"/><path d="m21 9-6-6"/><path d="M18 11.5V15"/><circle cx="18" cy="18" r="3"/></svg>';
const PR_DRAFT_SVG =
  '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M18 6V5"/><path d="M18 11v-1"/><line x1="6" x2="6" y1="9" y2="21"/></svg>';
const GIT_MERGE_SVG =
  '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M6 21V9a9 9 0 0 0 9 9"/></svg>';
const GIT_COMMIT_SVG =
  '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><line x1="3" x2="9" y1="12" y2="12"/><line x1="15" x2="21" y1="12" y2="12"/></svg>';
const ISSUE_OPEN_SVG =
  '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="1"/></svg>';
const ISSUE_CLOSED_SVG =
  '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>';
const ISSUE_NOT_PLANNED_SVG =
  '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="9" x2="15" y1="15" y2="9"/></svg>';
const ACTION_SUCCESS_SVG =
  '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>';
const ACTION_FAILURE_SVG =
  '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg>';
const ACTION_RUNNING_SVG =
  '<svg viewBox="0 0 24 24" class="size-3 shrink-0 verdor-inline-label__spin" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>';
const ACTION_CANCELLED_SVG =
  '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M8 12h8"/></svg>';
const ACTION_PLAY_SVG =
  '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 3 20 12 6 21 6 3"/></svg>';

const CHIP_SVG_MAP: Readonly<Record<string, string>> = Object.freeze({
  file: '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 12.5 8 15l2 2.5"/><path d="m14 12.5 2 2.5-2 2.5"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z"/></svg>',
  folder: '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>',
  diff: '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M9 10h6"/><path d="M12 13V7"/><path d="M9 17h6"/></svg>',
  image: '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>',
  session: '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
  'square-terminal': '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m7 11 2-2-2-2"/><path d="M11 13h4"/><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/></svg>',
  shell: '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m7 11 2-2-2-2"/><path d="M11 13h4"/><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/></svg>',
  pr: PR_OPEN_SVG,
  'pr-open': PR_OPEN_SVG,
  'git-pull-request': PR_OPEN_SVG,
  'pr-closed': PR_CLOSED_SVG,
  'git-pull-request-closed': PR_CLOSED_SVG,
  'pr-draft': PR_DRAFT_SVG,
  'git-pull-request-draft': PR_DRAFT_SVG,
  'pr-merged': GIT_MERGE_SVG,
  'git-merge': GIT_MERGE_SVG,
  commit: GIT_COMMIT_SVG,
  'git-commit': GIT_COMMIT_SVG,
  'git-commit-horizontal': GIT_COMMIT_SVG,
  issue: ISSUE_OPEN_SVG,
  'issue-open': ISSUE_OPEN_SVG,
  'circle-dot': ISSUE_OPEN_SVG,
  'issue-closed': ISSUE_CLOSED_SVG,
  'circle-check': ISSUE_CLOSED_SVG,
  'check-circle-2': ACTION_SUCCESS_SVG,
  'action-success': ACTION_SUCCESS_SVG,
  'action-pass': ACTION_SUCCESS_SVG,
  'x-circle': ACTION_FAILURE_SVG,
  'action-failure': ACTION_FAILURE_SVG,
  'action-fail': ACTION_FAILURE_SVG,
  'loader-2': ACTION_RUNNING_SVG,
  'action-running': ACTION_RUNNING_SVG,
  'action-queued': ACTION_RUNNING_SVG,
  'action-pending': ACTION_RUNNING_SVG,
  'minus-circle': ACTION_CANCELLED_SVG,
  'action-cancelled': ACTION_CANCELLED_SVG,
  'action-skipped': ACTION_CANCELLED_SVG,
  play: ACTION_PLAY_SVG,
  'issue-not-planned': ISSUE_NOT_PLANNED_SVG,
  'circle-slash': ISSUE_NOT_PLANNED_SVG,
  layers: '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/></svg>',
  sparkles: '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/><path d="M4 17v2"/><path d="M5 18H3"/></svg>',
  skill: '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/><path d="M4 17v2"/><path d="M5 18H3"/></svg>',
  puzzle: '<svg viewBox="0 0 24 24" class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19.439 7.85c-.049.322.059.648.289.878l1.568 1.568c.47.47.706 1.087.706 1.704s-.235 1.233-.706 1.704l-1.611 1.611a.98.98 0 0 1-.837.276c-.47-.07-.802-.48-.968-.925a2.501 2.501 0 1 0-3.214 3.214c.446.166.855.497.925.968a.979.979 0 0 1-.276.837l-1.61 1.61a2.404 2.404 0 0 1-1.705.707 2.402 2.402 0 0 1-1.704-.706l-1.568-1.568a1.026 1.026 0 0 0-.877-.29c-.493.074-.84.504-1.02.968a2.5 2.5 0 1 1-3.237-3.237c.464-.18.894-.527.967-1.02a1.026 1.026 0 0 0-.289-.877l-1.568-1.568A2.402 2.402 0 0 1 1.998 12c0-.617.236-1.234.706-1.704L4.23 8.77c.24-.24.581-.353.917-.303.515.077.877.528 1.073 1.01a2.5 2.5 0 1 0 3.259-3.259c-.482-.196-.933-.558-1.01-1.073-.05-.336.062-.676.303-.917l1.525-1.525A2.402 2.402 0 0 1 12 1.998c.617 0 1.234.236 1.704.706l1.568 1.568c.23.23.556.338.877.29.493-.074.84-.504 1.02-.968a2.5 2.5 0 1 1 3.237 3.237c-.464.18-.894.527-.967 1.02Z"/></svg>',
  globe: '<svg viewBox="0 0 24 24" class="size-3 shrink-0 opacity-85" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>',
  'arrow-up-right': '<svg viewBox="0 0 24 24" class="size-3 shrink-0 opacity-65" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h10v10"/><path d="M7 17 17 7"/></svg>',
  'external-link': '<svg viewBox="0 0 24 24" class="size-2.5 shrink-0 opacity-70" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>',
});

function toneToClassName(tone: InlineLabelTone): string {
  switch (tone) {
    case 'file':
      return 'label-file';
    case 'folder':
      return 'label-folder';
    case 'image':
      return 'label-image';
    case 'session':
      return 'label-session';
    case 'plugin':
      return 'label-plugin';
    case 'plugin-indigo':
      return 'label-plugin-indigo';
    case 'skill':
      return 'label-skill';
    case 'link':
    default:
      return 'label-link';
  }
}

/**
 * 构建不可编辑的原子行内芯片 DOM 元素。
 *
 * @remarks
 * - 设置 `contentEditable="false"` 与 `.composer-chip`（`user-select: all`）；
 * - **严禁绘制任何内部 `×` 删除按钮**，作为特殊原子文本随 `Backspace` / `Delete` 或框选覆盖自然移除；
 * - 本地文件 / Diff / 图片的 `presentation.trailing` 为 `null`，不渲染尾部外跳箭头。
 */
export function createInlineChipElement(
  doc: Document,
  presentation: InlineLabelPresentation,
): HTMLSpanElement {
  const chip = doc.createElement('span');
  chip.setAttribute('contenteditable', 'false');
  chip.contentEditable = 'false';
  chip.className = `verdor-label ${toneToClassName(presentation.tone)} composer-chip`;
  chip.dataset.refKey = presentation.targetKey;
  chip.dataset.refLabel = presentation.displayName;
  chip.dataset.refKind = presentation.kind;
  chip.dataset.hoverKey = presentation.targetKey;

  const leadSpan = doc.createElement('span');
  leadSpan.className = 'composer-chip-leading inline-flex items-center justify-center leading-none shrink-0';
  leadSpan.dataset.leadingIcon = presentation.leadingIcon;
  if (presentation.leadingIconTone) {
    leadSpan.dataset.leadingIconTone = presentation.leadingIconTone;
  }

  const lookupPath = extractSymbolLookupPath(presentation.targetKey, presentation.displayName);
  if (presentation.kind === 'folder') {
    const rendered = renderFolderTypeSymbolSvgHtml(lookupPath, false, 13);
    leadSpan.innerHTML = rendered.html;
    if (rendered.isPendingTier2) {
      hydrateChipLeadingIconElement(leadSpan, 'folder', lookupPath, 13);
    }
  } else if (
    (presentation.kind === 'file' || presentation.kind === 'image' || presentation.kind === 'diff') &&
    lookupPath &&
    (resolveFileTypeSymbolKey(lookupPath) !== 'generic' ||
      /\.[a-z0-9]{1,10}$/i.test(lookupPath) ||
      lookupPath.includes('/'))
  ) {
    const rendered = renderFileTypeSymbolSvgHtml(lookupPath, 13);
    leadSpan.innerHTML = rendered.html;
    if (rendered.isPendingTier2) {
      hydrateChipLeadingIconElement(leadSpan, 'file', lookupPath, 13);
    }
  } else {
    const iconKey = presentation.leadingIcon.trim().toLowerCase();
    leadSpan.innerHTML = CHIP_SVG_MAP[iconKey] ?? CHIP_SVG_MAP.file;
  }
  chip.appendChild(leadSpan);

  const textGroup = doc.createElement('span');
  textGroup.className = 'composer-chip-text inline-flex items-baseline min-w-0';

  const resolvedLineRange = presentation.lineRange?.trim();
  const pluginRefSplit =
    !resolvedLineRange && presentation.kind === 'plugin'
      ? splitTrailingPluginRefSuffix(presentation.displayName)
      : null;

  const nameSpan = doc.createElement('span');
  nameSpan.className = 'composer-chip-name';
  nameSpan.textContent = pluginRefSplit ? pluginRefSplit.base : presentation.displayName;
  textGroup.appendChild(nameSpan);

  if (resolvedLineRange) {
    const lineRangeSpan = doc.createElement('span');
    lineRangeSpan.className = 'composer-chip-line-range';
    lineRangeSpan.dataset.slot = 'composer-chip-line-range';
    lineRangeSpan.textContent = resolvedLineRange.startsWith(':')
      ? resolvedLineRange
      : `:${resolvedLineRange}`;
    textGroup.appendChild(lineRangeSpan);
  } else if (pluginRefSplit) {
    const refSuffixSpan = doc.createElement('span');
    refSuffixSpan.className = 'composer-chip-ref-suffix';
    refSuffixSpan.dataset.slot = 'composer-chip-ref-suffix';
    refSuffixSpan.textContent = pluginRefSplit.suffix;
    textGroup.appendChild(refSuffixSpan);
  }
  chip.appendChild(textGroup);

  if (presentation.trailing && presentation.trailing.kind === 'icon') {
    const trailSpan = doc.createElement('span');
    trailSpan.className = 'composer-chip-trailing inline-flex items-center justify-center leading-none shrink-0';
    trailSpan.dataset.chipTrailing = presentation.trailing.kind;
    trailSpan.innerHTML =
      CHIP_SVG_MAP[presentation.trailing.icon] ?? CHIP_SVG_MAP['external-link'];
    chip.appendChild(trailSpan);
  }

  return chip;
}

/**
 * 将序列化 `draftMarkup` 重建渲染进 `contentEditable` 容器 DOM（仅外部 `syncVersion` 变更时调用）。
 */
export function renderMarkupIntoEditor(
  editorEl: HTMLElement,
  markup: string,
  resolveMeta: (key: string, label?: string) => InlineLabelPresentation = resolveInlineChipPresentation,
  knownSkillNames?: ReadonlySet<string>,
): void {
  const doc = editorEl.ownerDocument;
  editorEl.innerHTML = '';
  if (!markup) return;

  let normalizedMarkup = markup.includes('@') ? bindPlainAtMentionsToMarkup(markup) : markup;
  if (normalizedMarkup.includes('/')) {
    normalizedMarkup = bindPlainSkillRefsToMarkup(normalizedMarkup, { knownSkillNames });
  }

  for (const segment of parseMarkupSegments(normalizedMarkup)) {
    if (segment.type === 'newline') {
      const br = doc.createElement('br');
      br.dataset.draftBreak = 'true';
      editorEl.appendChild(br);
    } else if (segment.type === 'chip') {
      const presentation = resolveMeta(segment.targetKey, segment.displayName);
      const chip = createInlineChipElement(doc, presentation);
      chip.dataset.draftToken = buildInlineRefToken(segment.targetKey, segment.displayName);
      editorEl.appendChild(chip);
    } else {
      editorEl.appendChild(doc.createTextNode(segment.text));
    }
  }
}

/**
 * 将 `contentEditable` DOM 树按原句节点顺序序列化回 `draftMarkup`。
 */
export function serializeEditorToMarkup(editorEl: HTMLElement): string {
  const out: string[] = [];

  visitDraftContent(editorEl, (node) => {
    if (!node) out.push('\n');
    else if (isInlineChipNode(node)) {
      out.push(node.dataset.draftToken ?? buildInlineRefToken(node.dataset.refKey!, node.dataset.refLabel));
    } else {
      out.push(node.textContent ?? '');
    }
  });
  return out.join('');
}

/**
 * 判断 DOM 节点是否为本编辑器生成的原子行内芯片。
 */
export function isInlineChipNode(node: Node | null | undefined): node is HTMLElement {
  return Boolean(
    node &&
      node.nodeType === 1 &&
      (node as HTMLElement).dataset &&
      typeof (node as HTMLElement).dataset.refKey === 'string' &&
      (node as HTMLElement).dataset.refKey!.length > 0,
  );
}

/**
 * 在纯逻辑字符串层面执行「光标中段插入行内芯片」，返回新 `markup` 与新光标位置（无 DOM 依赖，供单测与队列复用）。
 */
export function insertChipIntoMarkupAtOffset(
  markup: string,
  caretOffset: number,
  chip: { readonly targetKey: string; readonly displayName?: string },
  replaceRange?: { readonly start: number; readonly end: number } | null,
): { readonly nextMarkup: string; readonly nextCaret: number } {
  const start = replaceRange
    ? Math.max(0, Math.min(replaceRange.start, markup.length))
    : Math.max(0, Math.min(caretOffset, markup.length));
  const end = replaceRange
    ? Math.max(start, Math.min(replaceRange.end, markup.length))
    : start;

  const prefix = markup.slice(0, start);
  const suffix = markup.slice(end);
  const needsLeadSpace = prefix.length > 0 && !/\s$/.test(prefix);
  const token = buildInlineRefToken(chip.targetKey, chip.displayName);
  const inserted = `${needsLeadSpace ? ' ' : ''}${token} `;

  return {
    nextMarkup: `${prefix}${inserted}${suffix}`,
    nextCaret: prefix.length + inserted.length,
  };
}

/**
 * 判断在指定折叠光标落点插入行内原子芯片前是否需要补齐一个前导空格，
 * 避免紧贴正文非空白字符或相邻原子芯片粘连（同时兼容文本节点与容器元素落点）。
 */
export function shouldInsertLeadingSpaceBeforeRange(
  range: Pick<Range, 'startContainer' | 'startOffset'>,
): boolean {
  if (range.startOffset <= 0) return false;
  const TEXT_NODE_TYPE = 3;
  const ELEMENT_NODE_TYPE = 1;
  if (range.startContainer.nodeType === TEXT_NODE_TYPE) {
    const prevChar = (range.startContainer.textContent || '')[range.startOffset - 1];
    return Boolean(prevChar && !/\s/.test(prevChar));
  }
  if (range.startContainer.nodeType === ELEMENT_NODE_TYPE) {
    const prevNode = range.startContainer.childNodes[range.startOffset - 1];
    if (prevNode?.nodeType === TEXT_NODE_TYPE) {
      const text = prevNode.textContent || '';
      return text.length > 0 && !/\s$/.test(text);
    }
    if (isInlineChipNode(prevNode)) {
      return true;
    }
  }
  return false;
}

/**
 * 从当前折叠选区解析光标所在的文本节点与偏移量（兼容光标紧贴芯片后落在外层 Element 的场景，BUG 0173）。
 */
export function resolveCaretTextPosition(
  rootEl: HTMLElement,
  range: Pick<Range, 'startContainer' | 'startOffset'>,
): { readonly node: Text; readonly offset: number } | null {
  if (!rootEl.contains(range.startContainer)) {
    return null;
  }
  const TEXT_NODE_TYPE = 3;
  const ELEMENT_NODE_TYPE = 1;
  if (range.startContainer.nodeType === TEXT_NODE_TYPE) {
    return { node: range.startContainer as Text, offset: range.startOffset };
  }
  if (
    range.startContainer.nodeType === ELEMENT_NODE_TYPE &&
    range.startOffset > 0 &&
    !(range.startContainer as HTMLElement).closest?.('[data-inline-chip="true"]')
  ) {
    const prevNode = range.startContainer.childNodes[range.startOffset - 1];
    if (prevNode && prevNode.nodeType === TEXT_NODE_TYPE) {
      return {
        node: prevNode as Text,
        offset: (prevNode.textContent || '').length,
      };
    }
  }
  return null;
}

/**
 * 判断键盘事件是否处于中文/日文等 IME 输入法合成态（M08：兼容 `isComposing` 与 `keyCode === 229`）。
 */
export function isImeComposingKeyEvent(
  isComposingRefCurrent: boolean,
  event: Pick<React.KeyboardEvent<HTMLElement>, 'key' | 'keyCode' | 'nativeEvent'>,
): boolean {
  if (isComposingRefCurrent) return true;
  if (event.key === 'Process') return true;
  if (event.keyCode === 229) return true;
  const native = event.nativeEvent as { isComposing?: boolean; keyCode?: number } | undefined;
  if (native?.isComposing) return true;
  if (native?.keyCode === 229) return true;
  return false;
}

/**
 * 在给定折叠光标位置执行 `Backspace`（`'backward'`）或 `Delete`（`'forward'`）原子芯片整块删除。
 *
 * @remarks
 * 兼容真实浏览器 DOM `Range` 与轻量结构化 DOM 替身，保证原子芯片在键盘触发时一步整块移除并归位光标。
 */
export function deleteAdjacentChipAtCaret(
  editorEl: HTMLElement,
  caret: { readonly container: Node; readonly offset: number },
  direction: 'backward' | 'forward',
): {
  readonly deleted: boolean;
  readonly removedKey?: string;
  readonly nextParent?: Node;
  readonly nextOffset?: number;
} {
  let targetChip: HTMLElement | null = null;

  if (direction === 'backward') {
    if (caret.container.nodeType === 3 && caret.offset === 0) {
      if (isInlineChipNode(caret.container.previousSibling)) {
        targetChip = caret.container.previousSibling;
      }
    } else if (caret.container === editorEl && caret.offset > 0) {
      const prev = editorEl.childNodes[caret.offset - 1];
      if (isInlineChipNode(prev)) {
        targetChip = prev;
      }
    }
  } else {
    if (
      caret.container.nodeType === 3 &&
      caret.offset === (caret.container.textContent || '').length
    ) {
      if (isInlineChipNode(caret.container.nextSibling)) {
        targetChip = caret.container.nextSibling;
      }
    } else if (caret.container === editorEl && caret.offset < editorEl.childNodes.length) {
      const next = editorEl.childNodes[caret.offset];
      if (isInlineChipNode(next)) {
        targetChip = next;
      }
    }
  }

  if (!targetChip || !targetChip.parentNode) {
    return { deleted: false };
  }

  const parent = targetChip.parentNode;
  const removedKey = targetChip.dataset.refKey;
  const idx = Array.from(parent.childNodes).indexOf(targetChip);
  parent.removeChild(targetChip);
  const nextOffset = Math.max(0, Math.min(idx, parent.childNodes.length));

  return {
    deleted: true,
    removedKey,
    nextParent: parent,
    nextOffset,
  };
}

// ==============================
// 导出行内富文本编辑器组件
// ==============================

/**
 * `[Renderer]` 光标处行内混排富文本编辑器（支持 `selectionchange` 光标记忆、中文 IME 保护与原子芯片）。
 *
 * @remarks
 * - 仅在 `syncVersion` 或 `mode` 改变时从 `draftMarkup` 重建 DOM，用户输入期间绝不覆写 DOM；
 * - 监听 `document.selectionchange` 实时克隆保存有效 `Range`，使点击左下 `+` 菜单或外部浮层后
 *   仍能精准将行内 Label 插入到用户刚刚停留的光标后面（绝不堆叠在输入框最前面）；
 * - 完整遵守 `incidents/0004` 红线：所有 React Hook 无条件位于组件顶层。
 */
export const InlineRichEditor = React.forwardRef<InlineRichEditorHandle, InlineRichEditorProps>(
  function InlineRichEditor(
    {
      draftMarkup,
      syncVersion,
      mode = 'chat',
      placeholder,
      disabled = false,
      autoFocus = false,
      onDraftMarkupChange,
      onComposingChange,
      onSubmit,
      onTriggerChange,
      onTriggerKeyDown,
      onAcceptSuggestion,
      onEscapeEmpty,
      onChipClick,
      onChipHoverChange,
      onExternalFiles,
      resolveChipMeta = resolveInlineChipPresentation,
      knownSkillNames,
      dropZoneId,
      onRestoreMarkupFromUndo,
      canEnterQuickShell = false,
      onRequestEnterQuickShellMode,
      className,
    },
    ref,
  ) {
    const { t } = useAppTranslation('composer');
    const resolvedPlaceholder = placeholder ?? t('input.defaultPlaceholder');
    const editorRef = React.useRef<HTMLDivElement | null>(null);
    const savedRangeRef = React.useRef<Range | null>(null);
    const isComposingRef = React.useRef(false);
    const wasEmptyAtCompositionStartRef = React.useRef(false);
    const isPastingRef = React.useRef(false);
    const blurTimerRef = React.useRef<number | null>(null);
    const draftMarkupRef = React.useRef(draftMarkup);
    draftMarkupRef.current = draftMarkup;

    const canEnterQuickShellRef = React.useRef(canEnterQuickShell);
    canEnterQuickShellRef.current = canEnterQuickShell;
    const onRequestEnterQuickShellModeRef = React.useRef(onRequestEnterQuickShellMode);
    onRequestEnterQuickShellModeRef.current = onRequestEnterQuickShellMode;

    const resolveMetaRef = React.useRef(resolveChipMeta);
    resolveMetaRef.current = resolveChipMeta;
    const knownSkillNamesRef = React.useRef<ReadonlySet<string> | undefined>(knownSkillNames);
    knownSkillNamesRef.current = knownSkillNames;

    const resetTriggerRef = React.useRef(onTriggerChange);
    resetTriggerRef.current = onTriggerChange;
    const onComposingChangeRef = React.useRef(onComposingChange);
    onComposingChangeRef.current = onComposingChange;
    const clearHighlights = React.useRef<(() => void) | null>(null);
    const refreshHighlights = React.useCallback((el: HTMLElement) => {
      clearHighlights.current?.();
      clearHighlights.current = highlightDraftMarkdown(el);
    }, []);

    // 仅在外部 syncVersion 或 mode 变更时重建 DOM，避免输入期破坏光标与中文 IME。
    React.useEffect(() => {
      const el = editorRef.current;
      if (!el) return;
      isComposingRef.current = false;
      onComposingChangeRef.current?.(false);
      renderMarkupIntoEditor(
        el,
        draftMarkupRef.current,
        resolveMetaRef.current,
        knownSkillNamesRef.current,
      );
      refreshHighlights(el);
      savedRangeRef.current = null;
      resetTriggerRef.current?.(null);
      return () => {
        clearHighlights.current?.();
        clearHighlights.current = null;
      };
    }, [mode, syncVersion, refreshHighlights]);

    React.useEffect(() => {
      if (!autoFocus) return;
      const el = editorRef.current;
      if (!el) return;
      el.focus();
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      const sel = window.getSelection();
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(range);
      }
      savedRangeRef.current = range.cloneRange();
    }, [autoFocus]);

    const saveCurrentCaret = React.useCallback(() => {
      const el = editorRef.current;
      if (!el || typeof window === 'undefined') return;
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        if (el.contains(range.startContainer) && el.contains(range.endContainer)) {
          savedRangeRef.current = range.cloneRange();
        }
      }
    }, []);

    React.useEffect(() => {
      if (typeof document === 'undefined') return;
      const onSelChange = () => saveCurrentCaret();
      document.addEventListener('selectionchange', onSelChange);
      return () => {
        document.removeEventListener('selectionchange', onSelChange);
        if (blurTimerRef.current !== null) {
          window.clearTimeout(blurTimerRef.current);
        }
      };
    }, [saveCurrentCaret]);

    const syncMarkupFromEditor = React.useCallback(() => {
      const el = editorRef.current;
      if (!el) return;
      // 清除浏览器删空 contentEditable 时遗留的单个 <br>，使 :empty placeholder 正常显现。
      if (el.childNodes.length === 1 && el.firstChild?.nodeName === 'BR') {
        el.innerHTML = '';
      }
      refreshHighlights(el);
      const nextMarkup = serializeEditorToMarkup(el);
      draftMarkupRef.current = nextMarkup;
      onDraftMarkupChange(nextMarkup);
    }, [onDraftMarkupChange, refreshHighlights]);

    const detectTriggerAtCaret = React.useCallback(() => {
      const el = editorRef.current;
      if (!el || isComposingRef.current || typeof window === 'undefined') {
        onTriggerChange?.(null);
        return;
      }
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) {
        onTriggerChange?.(null);
        return;
      }
      const range = sel.getRangeAt(0);
      const resolvedCaret = resolveCaretTextPosition(el, range);
      if (!resolvedCaret) {
        onTriggerChange?.(null);
        return;
      }
      const { node: textNode, offset: caretOffset } = resolvedCaret;
      const detected: ActiveTrigger = detectTrigger(textNode.textContent || '', caretOffset);
      if (!detected) {
        onTriggerChange?.(null);
        return;
      }
      onTriggerChange?.({
        kind: detected.kind,
        symbol: detected.symbol,
        query: detected.query,
        node: textNode,
        startOffset: detected.start,
        endOffset: detected.end,
      });
    }, [onTriggerChange]);

    const resolveTargetRange = React.useCallback(
      (el: HTMLDivElement, replaceTrigger?: InlineCaretTrigger | null): Range => {
        if (replaceTrigger && replaceTrigger.node && el.contains(replaceTrigger.node)) {
          const r = document.createRange();
          const len = (replaceTrigger.node.textContent || '').length;
          r.setStart(replaceTrigger.node, Math.min(replaceTrigger.startOffset, len));
          r.setEnd(replaceTrigger.node, Math.min(replaceTrigger.endOffset, len));
          r.deleteContents();
          return r;
        }
        if (savedRangeRef.current && el.contains(savedRangeRef.current.startContainer)) {
          const r = savedRangeRef.current.cloneRange();
          r.deleteContents();
          return r;
        }
        const r = document.createRange();
        r.selectNodeContents(el);
        r.collapse(false);
        return r;
      },
      [],
    );

    const resolveCaretRangeAtPoint = React.useCallback(
      (el: HTMLDivElement, clientX: number, clientY: number): Range | null => {
        const doc = el.ownerDocument as Document & {
          caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
          caretRangeFromPoint?: (x: number, y: number) => Range | null;
        };
        let pointRange: Range | null = null;
        if (typeof doc.caretRangeFromPoint === 'function') {
          pointRange = doc.caretRangeFromPoint(clientX, clientY);
        } else if (typeof doc.caretPositionFromPoint === 'function') {
          const pos = doc.caretPositionFromPoint(clientX, clientY);
          if (pos && pos.offsetNode) {
            pointRange = doc.createRange();
            pointRange.setStart(pos.offsetNode, pos.offset);
            pointRange.collapse(true);
          }
        }
        if (!pointRange || !el.contains(pointRange.startContainer)) {
          return null;
        }
        // 若命中已存在的不可编辑原子芯片内部，安全归位至该芯片之后，严禁嵌套写入芯片内部
        const startEl =
          pointRange.startContainer.nodeType === Node.ELEMENT_NODE
            ? (pointRange.startContainer as HTMLElement)
            : pointRange.startContainer.parentElement;
        const enclosingChip = startEl?.closest?.('[data-ref-key]') as HTMLElement | null;
        if (enclosingChip && el.contains(enclosingChip)) {
          const safeRange = doc.createRange();
          safeRange.setStartAfter(enclosingChip);
          safeRange.collapse(true);
          return safeRange;
        }
        return pointRange;
      },
      [],
    );

    const insertChipIntoRange = React.useCallback(
      (el: HTMLDivElement, range: Range, payload: InlineChipInsertPayload) => {
        const sel = window.getSelection();

        // 若光标前紧贴非空白字符或相邻原子芯片，先补一个轻盈空格避免行内标签粘连（兼容恢复草稿后落点在容器元素的场景）。
        if (shouldInsertLeadingSpaceBeforeRange(range)) {
          const leadSpace = document.createTextNode(' ');
          range.insertNode(leadSpace);
          range.setStartAfter(leadSpace);
          range.collapse(true);
        }

        const presentation = payload.pluginMeta
          ? resolveInlineChipPresentation(payload.targetKey, payload.displayName, payload.pluginMeta)
          : resolveMetaRef.current(payload.targetKey, payload.displayName);
        const chipEl = createInlineChipElement(el.ownerDocument, presentation);
        chipEl.dataset.draftToken = buildInlineRefToken(payload.targetKey, payload.displayName);
        range.insertNode(chipEl);

        const afterSpace = document.createTextNode(' ');
        const caretRange = document.createRange();
        caretRange.setStartAfter(chipEl);
        caretRange.collapse(true);
        caretRange.insertNode(afterSpace);

        const finalRange = document.createRange();
        finalRange.setStart(afterSpace, 1);
        finalRange.collapse(true);
        if (sel) {
          sel.removeAllRanges();
          sel.addRange(finalRange);
        }
        savedRangeRef.current = finalRange.cloneRange();
        onTriggerChange?.(null);
        syncMarkupFromEditor();
      },
      [onTriggerChange, syncMarkupFromEditor],
    );

    const insertChipAtCaret = React.useCallback(
      (payload: InlineChipInsertPayload, replaceTrigger: InlineCaretTrigger | null = null) => {
        const el = editorRef.current;
        if (!el || disabled) return;
        el.focus();
        const range = resolveTargetRange(el, replaceTrigger);
        insertChipIntoRange(el, range, payload);
      },
      [disabled, insertChipIntoRange, resolveTargetRange],
    );

    const insertChipAtPoint = React.useCallback(
      (payload: InlineChipInsertPayload, clientX: number, clientY: number) => {
        const el = editorRef.current;
        if (!el || disabled) return;
        el.focus();
        const range =
          resolveCaretRangeAtPoint(el, clientX, clientY) ?? resolveTargetRange(el, null);
        insertChipIntoRange(el, range, payload);
      },
      [disabled, insertChipIntoRange, resolveCaretRangeAtPoint, resolveTargetRange],
    );

    const insertTextAtCaret = React.useCallback(
      (text: string, replaceTrigger: InlineCaretTrigger | null = null) => {
        const el = editorRef.current;
        if (!el || disabled) return;
        el.focus();
        const sel = window.getSelection();
        const range = resolveTargetRange(el, replaceTrigger);

        const textNode = document.createTextNode(text);
        range.insertNode(textNode);

        const finalRange = document.createRange();
        finalRange.setStart(textNode, text.length);
        finalRange.collapse(true);
        if (sel) {
          sel.removeAllRanges();
          sel.addRange(finalRange);
        }
        savedRangeRef.current = finalRange.cloneRange();
        onTriggerChange?.(null);
        syncMarkupFromEditor();
        detectTriggerAtCaret();
      },
      [detectTriggerAtCaret, disabled, onTriggerChange, resolveTargetRange, syncMarkupFromEditor],
    );

    const applyTextAndFocusEnd = React.useCallback(
      (text: string) => {
        const el = editorRef.current;
        if (!el || disabled) return;
        renderMarkupIntoEditor(el, text, resolveMetaRef.current, knownSkillNamesRef.current);
        refreshHighlights(el);
        el.focus();
        if (typeof document !== 'undefined' && typeof window !== 'undefined') {
          const range = document.createRange();
          range.selectNodeContents(el);
          range.collapse(false);
          const sel = window.getSelection();
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(range);
          }
          savedRangeRef.current = range.cloneRange();
        } else {
          savedRangeRef.current = null;
        }
        const serialized = serializeEditorToMarkup(el);
        draftMarkupRef.current = serialized;
        onTriggerChange?.(null);
        onDraftMarkupChange(serialized);
      },
      [disabled, onDraftMarkupChange, onTriggerChange, refreshHighlights],
    );

    const clear = React.useCallback(() => {
      const el = editorRef.current;
      if (el) {
        el.innerHTML = '';
      }
      isComposingRef.current = false;
      onComposingChangeRef.current?.(false);
      clearHighlights.current?.();
      clearHighlights.current = null;
      savedRangeRef.current = null;
      draftMarkupRef.current = '';
      onTriggerChange?.(null);
      onDraftMarkupChange('');
    }, [onDraftMarkupChange, onTriggerChange]);

    React.useImperativeHandle(
      ref,
      () => ({
        focus: () => {
          const el = editorRef.current;
          if (!el) return;
          el.focus();
          const sel = window.getSelection();
          if (sel && savedRangeRef.current && el.contains(savedRangeRef.current.startContainer)) {
            sel.removeAllRanges();
            sel.addRange(savedRangeRef.current.cloneRange());
          }
        },
        insertChipAtCaret,
        insertChipAtPoint,
        insertTextAtCaret,
        applyTextAndFocusEnd,
        clear,
        getMarkup: () => {
          const el = editorRef.current;
          return el ? serializeEditorToMarkup(el) : draftMarkupRef.current;
        },
        getElement: () => editorRef.current,
      }),
      [applyTextAndFocusEnd, clear, insertChipAtCaret, insertChipAtPoint, insertTextAtCaret],
    );

    const tryConvertCompletedAtMentionAtCaret = React.useCallback((): boolean => {
      const el = editorRef.current;
      if (!el || disabled || typeof window === 'undefined') return false;
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return false;
      const range = sel.getRangeAt(0);
      if (!el.contains(range.startContainer) || range.startContainer.nodeType !== Node.TEXT_NODE) {
        return false;
      }
      const textNode = range.startContainer as Text;
      const offset = range.startOffset;
      const before = (textNode.textContent || '').slice(0, offset);
      // 仅在刚键入空白符结束明确 `@文件路径` 时原地转为原子 Label，不打断正在检索补全的输入过程。
      const match = /(?<![A-Za-z0-9_.-])@([^\s@，。；：！？、（）【】《》「」『』“”‘’]+)([ \u00A0])$/.exec(before);
      if (!match) return false;

      const rawToken = match[1];
      const trailingSpace = match[2];
      const stripped = rawToken.replace(/[.,;:!?，。；：！？、)）\]】》>'"`]+$/, '');
      const trailingPunct = rawToken.slice(stripped.length);
      const resolved = resolveAtMentionTarget(stripped);
      if (!resolved) return false;

      const tokenStart = offset - rawToken.length - trailingSpace.length - 1;
      const tokenEnd = offset;
      const replaceRange = document.createRange();
      replaceRange.setStart(textNode, Math.max(0, tokenStart));
      replaceRange.setEnd(textNode, tokenEnd);
      replaceRange.deleteContents();

      const presentation = resolveMetaRef.current(resolved.targetKey, resolved.displayName);
      const chipEl = createInlineChipElement(el.ownerDocument, presentation);
      chipEl.dataset.draftToken = buildInlineRefToken(resolved.targetKey, resolved.displayName);
      replaceRange.insertNode(chipEl);

      const afterNode = document.createTextNode(`${trailingPunct}${trailingSpace}`);
      const afterRange = document.createRange();
      afterRange.setStartAfter(chipEl);
      afterRange.collapse(true);
      afterRange.insertNode(afterNode);

      const finalRange = document.createRange();
      finalRange.setStart(afterNode, afterNode.textContent?.length ?? 0);
      finalRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(finalRange);
      savedRangeRef.current = finalRange.cloneRange();
      return true;
    }, [disabled]);

    const tryConvertCompletedSkillAtCaret = React.useCallback((): boolean => {
      const el = editorRef.current;
      if (!el || disabled || typeof window === 'undefined') return false;
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return false;
      const range = sel.getRangeAt(0);
      if (!el.contains(range.startContainer) || range.startContainer.nodeType !== Node.TEXT_NODE) {
        return false;
      }
      const textNode = range.startContainer as Text;
      const offset = range.startOffset;
      const before = (textNode.textContent || '').slice(0, offset);
      // 仅在键入空白结束明确 `/skill-name` 或 `/skill:<name>` 时原地转换为原子 Skill 芯片，不打断补全检索。
      const match =
        /(?:^|[\s(（[【「『《，。；：！？、])\/([A-Za-z0-9][A-Za-z0-9._:-]{0,79})([ \u00A0])$/.exec(
          before,
        );
      if (!match) return false;

      const rawToken = match[1]!;
      const trailingSpace = match[2]!;
      const stripped = rawToken.replace(/[.,;:!?]+$/, '');
      const trailingPunct = rawToken.slice(stripped.length);
      const resolved = resolveSlashSkillTarget(stripped, knownSkillNamesRef.current);
      if (!resolved) return false;

      const tokenStart = offset - rawToken.length - trailingSpace.length - 1;
      const tokenEnd = offset;
      const replaceRange = document.createRange();
      replaceRange.setStart(textNode, Math.max(0, tokenStart));
      replaceRange.setEnd(textNode, tokenEnd);
      replaceRange.deleteContents();

      const presentation = resolveMetaRef.current(resolved.targetKey, resolved.displayName);
      const chipEl = createInlineChipElement(el.ownerDocument, presentation);
      chipEl.dataset.draftToken = buildInlineRefToken(resolved.targetKey, resolved.displayName);
      replaceRange.insertNode(chipEl);

      const afterNode = document.createTextNode(`${trailingPunct}${trailingSpace}`);
      const afterRange = document.createRange();
      afterRange.setStartAfter(chipEl);
      afterRange.collapse(true);
      afterRange.insertNode(afterNode);

      const finalRange = document.createRange();
      finalRange.setStart(afterNode, afterNode.textContent?.length ?? 0);
      finalRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(finalRange);
      savedRangeRef.current = finalRange.cloneRange();
      return true;
    }, [disabled]);

    const handleInput = React.useCallback(
      (
        event?: React.FormEvent<HTMLDivElement>,
        meta?: { readonly fromCompositionEnd?: boolean; readonly compositionData?: string },
      ) => {
        const nativeInput = event?.nativeEvent as InputEvent | undefined;
        if (isComposingRef.current || nativeInput?.isComposing) return;

        // design/0104：空态交互式键入 `!` 或中文全角 `！`（U+FF01）时切入独立「终端直跑」态；
        // 严格排除粘贴（isPastingRef / insertFromPaste）、拖入与删除回退，防止粘贴 "!important" 误触。
        const inputType = nativeInput?.inputType ?? '';
        const isPasteOrDropOrDelete =
          isPastingRef.current ||
          inputType === 'insertFromPaste' ||
          inputType === 'insertFromPasteAsQuotation' ||
          inputType === 'insertFromDrop' ||
          inputType.startsWith('delete');
        if (
          !disabled &&
          !isPasteOrDropOrDelete &&
          canEnterQuickShellRef.current &&
          onRequestEnterQuickShellModeRef.current
        ) {
          const el = editorRef.current;
          const wasEmpty = meta?.fromCompositionEnd
            ? wasEmptyAtCompositionStartRef.current
            : draftMarkupRef.current.length === 0;
          const hasChips = Boolean(el?.querySelector('[data-ref-key]'));
          const candidateText = el
            ? serializeEditorToMarkup(el)
            : (meta?.compositionData ?? '');
          if (wasEmpty && !hasChips && isQuickShellBangChar(candidateText)) {
            if (el) {
              el.innerHTML = '';
            }
            clearHighlights.current?.();
            clearHighlights.current = null;
            savedRangeRef.current = null;
            draftMarkupRef.current = '';
            onTriggerChange?.(null);
            onDraftMarkupChange('');
            onRequestEnterQuickShellModeRef.current();
            return;
          }
        }

        if (!tryConvertCompletedAtMentionAtCaret()) {
          tryConvertCompletedSkillAtCaret();
        }
        saveCurrentCaret();
        syncMarkupFromEditor();
        detectTriggerAtCaret();
      },
      [
        detectTriggerAtCaret,
        disabled,
        onDraftMarkupChange,
        onTriggerChange,
        saveCurrentCaret,
        syncMarkupFromEditor,
        tryConvertCompletedAtMentionAtCaret,
        tryConvertCompletedSkillAtCaret,
      ],
    );

    const handleKeyDown = React.useCallback(
      (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (disabled) return;

        // 0. M08：中文 IME 合成态守卫位于最顶部（早于 @/#// 补全菜单键盘委派），绝不拦截选词回车或方向键。
        if (isImeComposingKeyEvent(isComposingRef.current, event)) {
          return;
        }

        // 1. 补全浮层优先消费方向键、回车、Tab 与 Esc。
        if (onTriggerKeyDown?.(event)) {
          return;
        }

        // 1.5 空输入态按普通 Tab 键采纳预测的下一步输入内容（仅填充为可编辑草稿，不自动发送）。
        if (
          event.key === 'Tab' &&
          !event.shiftKey &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey &&
          !draftMarkupRef.current &&
          !(editorRef.current?.textContent || '').trim()
        ) {
          if (onAcceptSuggestion?.()) {
            event.preventDefault();
            return;
          }
        }

        // 2. Backspace / Delete 顺滑整块删除相邻原子芯片（无内部 × 按钮）。
        if (event.key === 'Backspace' || event.key === 'Delete') {
          const el = editorRef.current;
          const sel = window.getSelection();
          if (el && sel && sel.rangeCount > 0 && sel.isCollapsed) {
            const range = sel.getRangeAt(0);
            const result = deleteAdjacentChipAtCaret(
              el,
              { container: range.startContainer, offset: range.startOffset },
              event.key === 'Backspace' ? 'backward' : 'forward',
            );
            if (result.deleted && result.nextParent) {
              event.preventDefault();
              onChipHoverChange?.(null);
              const nextRange = document.createRange();
              nextRange.setStart(result.nextParent, result.nextOffset ?? 0);
              nextRange.collapse(true);
              sel.removeAllRanges();
              sel.addRange(nextRange);
              savedRangeRef.current = nextRange.cloneRange();
              syncMarkupFromEditor();
              detectTriggerAtCaret();
              return;
            }
          }
        }

        // 3. 空内容按 Escape 触发可选中断行为。
        if (event.key === 'Escape' && !draftMarkupRef.current.trim()) {
          event.preventDefault();
          onEscapeEmpty?.();
          return;
        }

        // 4. 非中文 IME 合成态下 Enter 提交（Shift+Enter 换行）。
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          onSubmit(event.metaKey || event.ctrlKey ? 'alternate' : undefined);
        }
      },
      [
        detectTriggerAtCaret,
        disabled,
        onAcceptSuggestion,
        onChipHoverChange,
        onEscapeEmpty,
        onSubmit,
        onTriggerKeyDown,
        syncMarkupFromEditor,
      ],
    );

    const insertSanitizedPlainTextIntoRange = React.useCallback(
      (el: HTMLDivElement, range: Range, plain: string) => {
        if (!plain) return;
        let boundMarkup = plain.includes('@') ? bindPlainAtMentionsToMarkup(plain) : plain;
        if (boundMarkup.includes('/')) {
          boundMarkup = bindPlainSkillRefsToMarkup(boundMarkup, {
            knownSkillNames: knownSkillNamesRef.current,
          });
        }
        const sel = window.getSelection();
        let lastNode: Node | null = null;
        for (const segment of parseMarkupSegments(boundMarkup)) {
          let insertedNode: Node;
          if (segment.type === 'newline') {
            const br = el.ownerDocument.createElement('br');
            br.dataset.draftBreak = 'true';
            insertedNode = br;
          } else if (segment.type === 'chip') {
            const presentation = resolveMetaRef.current(segment.targetKey, segment.displayName);
            const chip = createInlineChipElement(el.ownerDocument, presentation);
            chip.dataset.draftToken = buildInlineRefToken(segment.targetKey, segment.displayName);
            insertedNode = chip;
          } else {
            insertedNode = el.ownerDocument.createTextNode(segment.text);
          }
          range.insertNode(insertedNode);
          range.setStartAfter(insertedNode);
          range.collapse(true);
          lastNode = insertedNode;
        }
        if (lastNode) {
          const finalRange = document.createRange();
          finalRange.setStartAfter(lastNode);
          finalRange.collapse(true);
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(finalRange);
          }
          savedRangeRef.current = finalRange.cloneRange();
        }
        syncMarkupFromEditor();
        detectTriggerAtCaret();
      },
      [detectTriggerAtCaret, syncMarkupFromEditor],
    );

    const handlePaste = React.useCallback(
      (event: React.ClipboardEvent<HTMLDivElement>) => {
        if (disabled) return;
        let files = event.clipboardData?.files
          ? Array.from(event.clipboardData.files)
          : [];
        if (files.length === 0 && event.clipboardData?.items) {
          files = Array.from(event.clipboardData.items)
            .filter((item) => item.kind === 'file')
            .map((item) => item.getAsFile())
            .filter((f): f is File => Boolean(f));
        }
        if (files.length > 0 && onExternalFiles) {
          event.preventDefault();
          onExternalFiles(files);
          return;
        }
        event.preventDefault();
        const plain = event.clipboardData?.getData('text/plain') ?? '';
        if (plain) {
          isPastingRef.current = true;
          try {
            let boundMarkup = plain.includes('@') ? bindPlainAtMentionsToMarkup(plain) : plain;
            if (boundMarkup.includes('/')) {
              boundMarkup = bindPlainSkillRefsToMarkup(boundMarkup, {
                knownSkillNames: knownSkillNamesRef.current,
              });
            }
            if (boundMarkup !== plain && editorRef.current) {
              const el = editorRef.current;
              el.focus();
              const range = resolveTargetRange(el, null);
              insertSanitizedPlainTextIntoRange(el, range, plain);
              return;
            }
            // 优先使用原生编辑事务，粘贴替换选区后仍可一步撤销。
            const doc = event.currentTarget.ownerDocument;
            if (!doc.execCommand?.('insertText', false, plain)) {
              saveCurrentCaret();
              insertTextAtCaret(plain);
            }
          } finally {
            isPastingRef.current = false;
          }
        }
      },
      [
        disabled,
        insertSanitizedPlainTextIntoRange,
        insertTextAtCaret,
        onExternalFiles,
        resolveTargetRange,
        saveCurrentCaret,
      ],
    );

    const handleDrop = React.useCallback(
      (event: React.DragEvent<HTMLDivElement>) => {
        // 严格阻断浏览器原生 contentEditable HTML 拖入，彻底杜绝携带 computed CSS / 脏样式节点注入
        event.preventDefault();
        if (disabled) return;

        const files = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : [];
        if (files.length > 0) {
          onExternalFiles?.(files);
          return;
        }

        const plain = event.dataTransfer?.getData('text/plain') ?? '';
        const el = editorRef.current;
        if (!plain || !el) return;

        el.focus();
        const targetRange =
          resolveCaretRangeAtPoint(el, event.clientX, event.clientY) ??
          resolveTargetRange(el, null);
        insertSanitizedPlainTextIntoRange(el, targetRange, plain);
      },
      [
        disabled,
        insertSanitizedPlainTextIntoRange,
        onExternalFiles,
        resolveCaretRangeAtPoint,
        resolveTargetRange,
      ],
    );

    const removeChipElementWithUndo = React.useCallback(
      (chip: HTMLElement) => {
        const el = editorRef.current;
        if (!el || !el.contains(chip)) return false;
        const snapshotBefore = serializeEditorToMarkup(el);
        const nextSibling = chip.nextSibling;
        const prevSibling = chip.previousSibling;
        if (
          nextSibling &&
          nextSibling.nodeType === Node.TEXT_NODE &&
          (nextSibling.textContent || '').startsWith(' ') &&
          (!prevSibling ||
            (prevSibling.nodeType === Node.TEXT_NODE &&
              /\s$/.test(prevSibling.textContent || '')))
        ) {
          const rest = (nextSibling.textContent || '').slice(1);
          if (rest) {
            nextSibling.textContent = rest;
          } else {
            nextSibling.parentNode?.removeChild(nextSibling);
          }
        }
        chip.parentNode?.removeChild(chip);
        onChipHoverChange?.(null);
        syncMarkupFromEditor();

        return () => {
          if (onRestoreMarkupFromUndo) {
            onRestoreMarkupFromUndo(snapshotBefore);
            return;
          }
          const currentEl = editorRef.current;
          if (!currentEl) return;
          renderMarkupIntoEditor(
            currentEl,
            snapshotBefore,
            resolveMetaRef.current,
            knownSkillNamesRef.current,
          );
          refreshHighlights(currentEl);
          syncMarkupFromEditor();
        };
      },
      [onChipHoverChange, onRestoreMarkupFromUndo, refreshHighlights, syncMarkupFromEditor],
    );

    const handlePointerDown = React.useCallback(
      (event: React.PointerEvent<HTMLDivElement>) => {
        if (
          disabled ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          event.shiftKey
        ) {
          return;
        }
        const target = event.target as HTMLElement | null;
        const chip = target?.closest?.('[data-ref-key]') as HTMLElement | null;
        const el = editorRef.current;
        if (!chip || !el || !el.contains(chip)) {
          return;
        }

        const refKey = chip.dataset.refKey || '';
        if (!refKey) return;
        const refLabel = chip.dataset.refLabel || refKey;
        const presentation = resolveMetaRef.current(refKey, refLabel);

        const pluginState = usePluginStore.getState();
        const rules = buildPluginLinkRulesFromPlugins(
          pluginState.plugins,
          pluginState.pluginsEnabled,
        );
        const matchedPlugin = /^https?:\/\//i.test(refKey)
          ? matchPluginLinkRules(refKey, rules)
          : null;
        const openTarget = matchedPlugin
          ? resolvePluginLinkOpenTarget({
              pluginId: matchedPlugin.pluginId,
              ruleId: matchedPlugin.ruleId,
              pattern: matchedPlugin.pattern,
              openViewIdTemplate: matchedPlugin.openViewIdTemplate,
              openSheet: matchedPlugin.openSheet,
              normalizedUrl: refKey,
              params: matchedPlugin.params,
              canDirectOpenRightSide: true,
            })
          : null;

        const chipPayload: DraggableLabelChipPayload = {
          targetKey: refKey,
          displayName: presentation.displayName || refLabel,
          ...(presentation.kind === 'plugin'
            ? {
                pluginMeta: {
                  tone: presentation.tone,
                  leadingIcon: presentation.leadingIcon,
                  ...(presentation.leadingIconTone
                    ? { leadingIconTone: presentation.leadingIconTone }
                    : {}),
                },
              }
            : {}),
          ...(matchedPlugin
            ? {
                pluginEntity: {
                  pluginId: matchedPlugin.pluginId,
                  canonicalUrl: refKey,
                  targetKey: refKey,
                  ruleId: matchedPlugin.ruleId,
                  ...(Object.keys(matchedPlugin.params).length > 0
                    ? { params: matchedPlugin.params }
                    : {}),
                  ...(openTarget?.openViewId ? { openViewId: openTarget.openViewId } : {}),
                },
              }
            : {}),
        };

        const chipIndex = Array.from(el.querySelectorAll('[data-ref-key]')).indexOf(chip);
        startPendingLabelDrag(event, {
          sourceId: `composer-chip:${dropZoneId || 'editor'}:${chipIndex}:${refKey}`,
          targetElement: chip,
          presentation,
          chipPayload,
          compact: false,
          discard: {
            kind: 'composer-chip',
            originContainerId: dropZoneId,
            itemLabel: presentation.displayName || refLabel,
            confirmHint: t('trash.removeFromDraft'),
            onDiscard: () => removeChipElementWithUndo(chip),
          },
        });
      },
      [disabled, dropZoneId, removeChipElementWithUndo, t],
    );

    const handleClick = React.useCallback(
      (event: React.MouseEvent<HTMLDivElement>) => {
        if (shouldSuppressLabelDragClick()) {
          event.preventDefault();
          return;
        }
        const target = event.target as HTMLElement | null;
        const chip = target?.closest?.('[data-ref-key]') as HTMLElement | null;
        if (chip && editorRef.current?.contains(chip)) {
          event.preventDefault();
          const key = chip.dataset.refKey || '';
          const label = chip.dataset.refLabel || key;
          onChipClick?.(key, label);
          return;
        }
        saveCurrentCaret();
        detectTriggerAtCaret();
      },
      [detectTriggerAtCaret, onChipClick, saveCurrentCaret],
    );

    const handleMouseOver = React.useCallback(
      (event: React.MouseEvent<HTMLDivElement>) => {
        if (!onChipHoverChange) return;
        const target = event.target as HTMLElement | null;
        const chip = target?.closest?.('[data-ref-key]') as HTMLElement | null;
        if (chip && editorRef.current?.contains(chip)) {
          onChipHoverChange({
            targetKey: chip.dataset.refKey || '',
            displayName: chip.dataset.refLabel || chip.dataset.refKey || '',
            element: chip,
          });
        }
      },
      [onChipHoverChange],
    );

    const handleMouseOut = React.useCallback(
      (event: React.MouseEvent<HTMLDivElement>) => {
        if (!onChipHoverChange) return;
        const target = event.target as HTMLElement | null;
        const chip = target?.closest?.('[data-ref-key]') as HTMLElement | null;
        if (!chip) return;
        const related = event.relatedTarget as Node | null;
        if (related && chip.contains(related)) return;
        onChipHoverChange(null);
      },
      [onChipHoverChange],
    );

    return (
      <div
        ref={editorRef}
        data-slot="composer-inline-editor"
        data-composer-mode={mode}
        contentEditable={!disabled}
        suppressContentEditableWarning
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        role="textbox"
        aria-multiline="true"
        aria-disabled={disabled ? 'true' : undefined}
        aria-label={t('input.editorAriaLabel')}
        data-placeholder={resolvedPlaceholder}
        onInput={handleInput}
        onKeyDown={handleKeyDown}
        onKeyUp={() => {
          saveCurrentCaret();
          detectTriggerAtCaret();
        }}
        onMouseUp={() => {
          saveCurrentCaret();
          detectTriggerAtCaret();
        }}
        onPointerDown={handlePointerDown}
        onClick={handleClick}
        onPaste={handlePaste}
        onDrop={handleDrop}
        onDragOver={(e) => {
          if (!disabled) {
            e.preventDefault();
          }
        }}
        onCompositionStart={() => {
          wasEmptyAtCompositionStartRef.current =
            draftMarkupRef.current.length === 0 &&
            !(editorRef.current?.querySelector('[data-ref-key]'));
          isComposingRef.current = true;
          onComposingChangeRef.current?.(true);
          onTriggerChange?.(null);
        }}
        onCompositionEnd={(event) => {
          isComposingRef.current = false;
          onComposingChangeRef.current?.(false);
          handleInput(undefined, {
            fromCompositionEnd: true,
            compositionData: event.data,
          });
          wasEmptyAtCompositionStartRef.current = false;
        }}
        onBlur={() => {
          saveCurrentCaret();
          if (blurTimerRef.current !== null) {
            window.clearTimeout(blurTimerRef.current);
          }
          blurTimerRef.current = window.setTimeout(() => {
            onTriggerChange?.(null);
          }, 160);
        }}
        onMouseOver={handleMouseOver}
        onMouseOut={handleMouseOut}
        className={cn(
          'composer-editable w-full select-text bg-transparent text-[14.5px] leading-[1.72] text-foreground',
          mode === 'chat' && 'composer-editable-chat',
          className,
        )}
      />
    );
  },
);
InlineRichEditor.displayName = 'InlineRichEditor';
