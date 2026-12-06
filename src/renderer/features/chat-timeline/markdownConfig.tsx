/**
 * `[Renderer]` 对话 Markdown 渲染配置向后兼容层（核心引擎已统一收口至 `@/components/markdown`）。
 *
 * @remarks
 * 原手写 4 项正则 `renderPlainInlineMarkdown` 已正式退役；本文件保留导出常量与
 * {@link renderInlineMarkdown} 薄委托以保证既有引用与历史单测 100% 平滑兼容。
 */

import * as React from 'react';
import type { Components as StreamdownComponents } from 'streamdown';
import { CodeBlock } from '@/components/common/CodeBlock';
import { MermaidDiagram } from '@/components/common/MermaidDiagram';
import {
  VERDOR_CONTROLS_WITH_TABLE,
  VERDOR_PLUGINS_WITH_MATH,
  VERDOR_REHYPE_PLUGINS,
  VERDOR_STREAMDOWN_TRANSLATIONS,
  VerdorMarkdown,
} from '@/components/markdown';
import { SmartThreadLink } from '@/features/link-preview';
import { cn } from '@/lib/utils';

// ==============================
// 导出向后兼容常量重导出
// ==============================

/** @internal */
export const STREAMDOWN_REHYPE_PLUGINS = VERDOR_REHYPE_PLUGINS;

/** @internal */
export const STREAMDOWN_PLUGINS = VERDOR_PLUGINS_WITH_MATH;

/** @internal */
export const STREAMDOWN_CONTROLS = VERDOR_CONTROLS_WITH_TABLE;

/** @internal */
export const STREAMDOWN_TRANSLATIONS = VERDOR_STREAMDOWN_TRANSLATIONS;

/**
 * 同步兼容版 Streamdown 组件映射（供历史单测与低层直接调用兼容；新代码统一使用 `<VerdorMarkdown />`）。
 *
 * @internal
 */
export const STREAMDOWN_COMPONENTS: StreamdownComponents = {
  a: SmartThreadLink,
  pre: ({ children }) => {
    const childArray = React.Children.toArray(children);
    const first = childArray[0];
    if (
      React.isValidElement<{ className?: string; children?: React.ReactNode }>(first) &&
      (first.type === 'code' || typeof first.props.className === 'string')
    ) {
      const langMatch = (first.props.className ?? '').match(/language-([A-Za-z0-9_+.-]+)/);
      const language = langMatch?.[1] || undefined;
      const code = extractCodeText(first.props.children).replace(/\n$/, '');
      if (language?.toLowerCase() === 'mermaid') {
        return <MermaidDiagram code={code} className="my-3.5" />;
      }
      return (
        <CodeBlock
          code={code}
          language={language}
          collapseThreshold={80}
          className="my-3.5"
        />
      );
    }
    return (
      <pre className="my-3.5 overflow-x-auto rounded-lg border border-border bg-card p-3 font-mono text-[12px] leading-[1.65] text-foreground">
        {children}
      </pre>
    );
  },
  code: ({ className, children, node: _node, ...rest }) => {
    const isBlockCode = typeof className === 'string' && /language-/.test(className);
    if (isBlockCode) {
      return (
        <code className={className} {...rest}>
          {children}
        </code>
      );
    }
    return (
      <code
        data-streamdown="inline-code"
        className={cn(
          'rounded-md border border-border/75 bg-muted/80 px-1.5 py-0.5 font-mono text-[0.86em] text-foreground',
          className,
        )}
        {...rest}
      >
        {children}
      </code>
    );
  },
};

/**
 * 向后兼容导出：将行内文本委托给统一 `<VerdorMarkdown profile="chat-user" />` 渲染。
 *
 * @internal
 */
export function renderInlineMarkdown(text: string): React.ReactNode[] {
  if (!text) return [];
  return [<VerdorMarkdown key="verdor-inline" profile="chat-user" content={text} />];
}

// ==============================
// 私有 AST 文本提取辅助
// ==============================

function extractCodeText(children: React.ReactNode): string {
  if (typeof children === 'string' || typeof children === 'number') {
    return String(children);
  }
  if (Array.isArray(children)) {
    return children.map(extractCodeText).join('');
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(children)) {
    return extractCodeText(children.props.children);
  }
  return '';
}
