/**
 * `[Renderer]` CodeMirror 6 精确语义高亮器（`verdorTagHighlighter`）、外部同步注解与行号偏移辅助。
 *
 * @remarks
 * 本模块仅依赖 `@codemirror/state`、`@codemirror/language` 与 `@lezer/highlight`，
 * 便于在纯 Node Vitest 环境中零 DOM 直接验证词法类名映射与外部同步状态机。
 */

import { syntaxHighlighting } from '@codemirror/language';
import { Annotation, type Extension } from '@codemirror/state';
import { tagHighlighter, tags as t } from '@lezer/highlight';

// ==============================
// 导出外部同步注解、行号辅助与语义高亮器
// ==============================

/** 标记来自外部状态基线的同步事务：不触发 `onChange` 回显，且不污染撤销栈。 */
export const ExternalSyncAnnotation = Annotation.define<boolean>();

/** 1-based 源码起止行号区间。 */
export interface SourceLineRange {
  readonly startLine: number;
  readonly endLine: number;
}

/** 计算给定字符偏移区间对应的 1-based 起止行号（从原 `WorkspaceSourceEditor` 迁移）。 */
export function computeLineRangeFromOffsets(
  text: string,
  selectionStart: number,
  selectionEnd: number,
): SourceLineRange {
  const safeStart = Math.max(0, Math.min(selectionStart, text.length));
  const safeEnd = Math.max(safeStart, Math.min(selectionEnd, text.length));
  let startLine = 1;
  for (let i = 0; i < safeStart; i += 1) {
    if (text.charCodeAt(i) === 10) startLine += 1;
  }
  let endLine = startLine;
  const effectiveEnd =
    safeEnd > safeStart && text.charCodeAt(safeEnd - 1) === 10 ? safeEnd - 1 : safeEnd;
  for (let i = safeStart; i < effectiveEnd; i += 1) {
    if (text.charCodeAt(i) === 10) endLine += 1;
  }
  return { startLine, endLine };
}

/**
 * 基于 `@lezer/highlight` `tagHighlighter` 的幽篁精确语义高亮器：
 * 显式区分 `.tok-control` / `.tok-keyword`、`.tok-decorator`、`.tok-variable-special`、
 * `.tok-string-special` 等细分类名，供 18 语法家族 CSS 与 `--syn-*` 动态色盘消费。
 */
export const verdorTagHighlighter = tagHighlighter([
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], class: 'tok-comment' },
  { tag: [t.punctuation, t.separator, t.bracket, t.paren, t.squareBracket, t.brace, t.angleBracket], class: 'tok-punctuation' },
  { tag: [t.controlKeyword, t.moduleKeyword], class: 'tok-control' },
  { tag: [t.keyword, t.definitionKeyword, t.modifier, t.operatorKeyword], class: 'tok-keyword' },
  { tag: [t.regexp, t.escape, t.special(t.string)], class: 'tok-string-special' },
  { tag: [t.string, t.docString, t.character, t.attributeValue], class: 'tok-string' },
  { tag: [t.number, t.integer, t.float], class: 'tok-number' },
  { tag: [t.bool], class: 'tok-bool' },
  { tag: [t.null, t.atom], class: 'tok-atom' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.standard(t.function(t.variableName))], class: 'tok-function' },
  { tag: [t.typeName, t.className, t.namespace, t.labelName, t.standard(t.typeName)], class: 'tok-type' },
  { tag: [t.propertyName, t.attributeName, t.definition(t.propertyName)], class: 'tok-property' },
  { tag: [t.self, t.special(t.variableName), t.constant(t.variableName)], class: 'tok-variable-special' },
  { tag: [t.variableName, t.local(t.variableName)], class: 'tok-variable' },
  { tag: [t.annotation, t.processingInstruction, t.macroName], class: 'tok-decorator' },
  { tag: [t.meta], class: 'tok-meta' },
  { tag: [t.tagName], class: 'tok-tag' },
  { tag: [t.operator, t.arithmeticOperator, t.logicOperator, t.bitwiseOperator, t.compareOperator, t.updateOperator, t.definitionOperator], class: 'tok-operator' },
  { tag: [t.heading, t.heading1, t.heading2, t.heading3, t.heading4, t.heading5, t.heading6], class: 'tok-heading' },
  { tag: [t.link, t.url], class: 'tok-link' },
  { tag: [t.strong], class: 'tok-strong' },
  { tag: [t.emphasis], class: 'tok-emphasis' },
  { tag: [t.strikethrough], class: 'tok-strikethrough' },
  { tag: [t.invalid], class: 'tok-invalid' },
]);

/** 封装了 {@link verdorTagHighlighter} 的 CodeMirror 6 语法高亮扩展。 */
export const verdorSyntaxHighlighting: Extension = syntaxHighlighting(verdorTagHighlighter);
