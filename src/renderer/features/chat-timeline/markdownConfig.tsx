import * as React from 'react';
import {
  Streamdown,
  defaultRehypePlugins,
  type Components as StreamdownComponents,
} from 'streamdown';
import { CodeBlock } from '@/components/common/CodeBlock';
import { MermaidDiagram } from '@/components/common/MermaidDiagram';
import { SmartThreadLink } from '@/features/link-preview';
import { cn } from '@/lib/utils';

// ==============================
// 导出 Markdown 渲染配置与行内解析
// ==============================

/**
 * 面向助手长文 Streamdown 渲染器的 Rehype 插件链配置。
 *
 * @remarks
 * 在保留默认 `raw` 与 `undoubleClobberPrefix` 插件的基础上，显式扩展 `sanitize` 插件允许的
 * `href` 协议白名单（补充 `file`、`verdor`、`streamdown`），使桌面端本地文件引用与
 * 幽篁自定义实体链接能够完整透传至 {@link SmartThreadLink} 进行悬停预览与路由跳转。
 *
 * @internal
 */
export const STREAMDOWN_REHYPE_PLUGINS = buildStreamdownRehypePlugins();

/**
 * 幽篁桌面端 Streamdown Markdown 自定义组件映射表。
 *
 * @remarks
 * 统一规范链接（接管为 {@link SmartThreadLink}）、代码块（带语言标识时交给
 * {@link CodeBlock} 渲染并启用 80 行自动折叠）、标题层级降档（将 Markdown `#` 映射至语义化
 * `<h2>` 起步以避免与页面主标题冲突）以及表格横向滚动包裹容器。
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
        return <MermaidDiagram code={code} />;
      }
      return <CodeBlock code={code} language={language} collapseThreshold={80} />;
    }
    return (
      <pre className="overflow-x-auto rounded-xl border border-border bg-card p-3 font-mono text-[12px] leading-[1.65] text-foreground">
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
        className={cn(
          'rounded bg-muted px-1.5 py-0.5 font-mono text-[13px] text-foreground',
          className,
        )}
        {...rest}
      >
        {children}
      </code>
    );
  },
  h1: ({ children, className }) => (
    <h2
      className={cn(
        'pt-1 text-[19px] font-medium tracking-[-0.01em] text-foreground',
        className,
      )}
    >
      {children}
    </h2>
  ),
  h2: ({ children, className }) => (
    <h3
      className={cn(
        'pt-1 text-[17px] font-medium tracking-[-0.01em] text-foreground',
        className,
      )}
    >
      {children}
    </h3>
  ),
  h3: ({ children, className }) => (
    <h4 className={cn('pt-0.5 text-[15.5px] font-medium text-foreground', className)}>
      {children}
    </h4>
  ),
  h4: ({ children, className }) => (
    <h5 className={cn('pt-0.5 text-[15px] font-medium text-foreground', className)}>
      {children}
    </h5>
  ),
  p: ({ children, className }) => (
    <p className={cn('break-words', className)}>{children}</p>
  ),
  blockquote: ({ children, className }) => (
    <blockquote
      className={cn(
        'border-l-2 border-border pl-3.5 text-[14.5px] text-muted-foreground',
        className,
      )}
    >
      {children}
    </blockquote>
  ),
  ul: ({ children, className }) => (
    <ul className={cn('list-disc space-y-1.5 pl-5', className)}>{children}</ul>
  ),
  ol: ({ children, className }) => (
    <ol className={cn('list-decimal space-y-1.5 pl-5', className)}>{children}</ol>
  ),
  hr: ({ className }) => <hr className={cn('my-2 border-border', className)} />,
  strong: ({ children, className }) => (
    <strong className={cn('font-medium text-foreground', className)}>{children}</strong>
  ),
  table: ({ children, className }) => (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className={cn('w-full border-collapse text-[13.5px]', className)}>
        {children}
      </table>
    </div>
  ),
  th: ({ children, className }) => (
    <th
      className={cn(
        'border-b border-border bg-muted/50 px-3 py-1.5 text-left font-medium text-foreground',
        className,
      )}
    >
      {children}
    </th>
  ),
  td: ({ children, className }) => (
    <td className={cn('border-b border-border/60 px-3 py-1.5 text-foreground/90', className)}>
      {children}
    </td>
  ),
};

/**
 * 轻量解析用户消息中的单行内联 Markdown 片段（行内代码、加粗、斜体与链接）。
 *
 * @remarks
 * 用户提示词无需经过完整的异步块级 Markdown AST 解析管线；本函数通过单趟正则扫描将
 * `` `code` ``、`**bold**`、`*em*` 与 `[label](href)` 直接转换为安全的 React 节点数组，
 * 并将超链接接入 {@link SmartThreadLink} 以支持实体预览。
 *
 * @param text - 待渲染的用户消息原始文本
 * @param codeBgClass - 行内 `<code>` 标签的背景样式类名
 * @returns 可直接渲染于文本容器内的 React 节点列表
 * @internal
 */
export function renderInlineMarkdown(text: string, codeBgClass = 'bg-muted'): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRegex = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[([^\]\n]+)\]\(([^\s)]+)\)|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let keyIdx = 0;
  let match: RegExpExecArray | null = tokenRegex.exec(text);

  while (match) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={`ic-${keyIdx++}`}
          className={cn(
            'rounded px-1.5 py-0.5 font-mono text-[13px] text-foreground',
            codeBgClass,
          )}
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={`b-${keyIdx++}`} className="font-medium text-foreground">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('[') && match[2] && match[3]) {
      nodes.push(
        <SmartThreadLink key={`a-${keyIdx++}`} href={match[3]}>
          {match[2]}
        </SmartThreadLink>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={`em-${keyIdx++}`} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    } else {
      nodes.push(token);
    }

    lastIndex = match.index + token.length;
    match = tokenRegex.exec(text);
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

// ==============================
// 私有插件组装与 AST 文本提取
// ==============================

// 组装并扩充 Streamdown 的 Rehype 安全清洗白名单协议列表。
function buildStreamdownRehypePlugins() {
  const plugins: NonNullable<React.ComponentProps<typeof Streamdown>['rehypePlugins']> = [];
  if (defaultRehypePlugins.raw) {
    plugins.push(defaultRehypePlugins.raw);
  }
  const sanitizeEntry = defaultRehypePlugins.sanitize;
  if (Array.isArray(sanitizeEntry) && sanitizeEntry.length >= 2) {
    const [sanitizeFn, rawOpts] = sanitizeEntry;
    const opts = (rawOpts ?? {}) as {
      protocols?: { href?: string[]; [key: string]: unknown };
      [key: string]: unknown;
    };
    const existingHrefProtocols = Array.isArray(opts.protocols?.href)
      ? opts.protocols.href
      : ['http', 'https', 'mailto'];
    const mergedHrefProtocols = Array.from(
      new Set([...existingHrefProtocols, 'file', 'verdor', 'streamdown']),
    );
    plugins.push([
      sanitizeFn,
      {
        ...opts,
        protocols: {
          ...opts.protocols,
          href: mergedHrefProtocols,
        },
      },
    ]);
  } else if (sanitizeEntry) {
    plugins.push(sanitizeEntry);
  }
  if (defaultRehypePlugins.undoubleClobberPrefix) {
    plugins.push(defaultRehypePlugins.undoubleClobberPrefix);
  }
  return plugins;
}

// 递归抽取 React 子树中的纯文本内容，供代码块组件消费。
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
