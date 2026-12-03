import * as React from 'react';
import { cjk } from '@streamdown/cjk';
import { math } from '@streamdown/math';
import {
  Streamdown,
  defaultRehypePlugins,
  type Components as StreamdownComponents,
  type ControlsConfig,
  type PluginConfig,
  type StreamdownTranslations,
} from 'streamdown';
import { CodeBlock } from '@/components/common/CodeBlock';
import { MermaidDiagram } from '@/components/common/MermaidDiagram';
import {
  parseMarkupSegments,
  resolveInlineChipPresentation,
} from '@/features/composer/composerTriggers';
import {
  InlineLabel,
  LinkHoverCard,
  SmartThreadLink,
  classifyLinkTarget,
} from '@/features/link-preview';
import { cn } from '@/lib/utils';
import { useWorkspaceStore } from '@/stores/workspace.store';

// ==============================
// 导出 Markdown 渲染配置与行内解析
// ==============================

/**
 * 面向助手长文 Streamdown 渲染器的 Rehype 插件链配置。
 *
 * @internal
 */
export const STREAMDOWN_REHYPE_PLUGINS = buildStreamdownRehypePlugins();

/**
 * 幽篁桌面端 Streamdown 官方能力插件集（CJK 混排边界 + KaTeX 数学公式）。
 *
 * @remarks
 * 代码块与 Mermaid 图表由 {@link STREAMDOWN_COMPONENTS.pre} 分别路由至 `@pierre/diffs`
 * {@link CodeBlock} 与 `pele` {@link MermaidDiagram}，故此处不额外挂载重复插件。
 *
 * @internal
 */
export const STREAMDOWN_PLUGINS: PluginConfig = {
  cjk,
  math,
};

/**
 * 幽篁桌面端 Streamdown 内置控件开关（保留表格复制/导出/全屏，代码与图表由自有容器承接）。
 *
 * @internal
 */
export const STREAMDOWN_CONTROLS: ControlsConfig = {
  table: true,
  code: false,
  mermaid: false,
  image: false,
};

/**
 * 幽篁桌面端 Streamdown 中文界面文案映射。
 *
 * @internal
 */
export const STREAMDOWN_TRANSLATIONS: Partial<StreamdownTranslations> = {
  close: '关闭',
  copied: '已复制',
  copyCode: '复制代码',
  copyLink: '复制链接',
  copyTable: '复制表格',
  copyTableAsCsv: '复制为 CSV',
  copyTableAsMarkdown: '复制为 Markdown',
  copyTableAsTsv: '复制为 TSV',
  downloadFile: '下载文件',
  downloadImage: '下载图片',
  downloadTable: '导出表格',
  downloadTableAsCsv: '导出为 CSV',
  downloadTableAsMarkdown: '导出为 Markdown',
  exitFullscreen: '退出全屏',
  externalLinkWarning: '即将打开外部链接',
  imageNotAvailable: '图片暂不可用',
  openExternalLink: '打开外部链接',
  openLink: '打开链接',
  tableFormatCsv: 'CSV',
  tableFormatMarkdown: 'Markdown',
  tableFormatTsv: 'TSV',
  viewFullscreen: '全屏查看',
};

/**
 * 幽篁桌面端 Streamdown Markdown 自定义组件映射表。
 *
 * @remarks
 * 仅覆写需要接入幽篁链路的能力节点（`a` 五路智能链接、`pre` 代码/Mermaid 路由、`code` 行内高亮）；
 * 其余标题、列表、引用、表格、脚注等语义节点保留 Streamdown 原生组件与 `data-streamdown` 钩子，
 * 并通过全局 `.verdor-markdown` 排版系统统一视觉层次。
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
      <pre className="my-3.5 overflow-x-auto rounded-xl border border-border bg-card p-3 font-mono text-[12px] leading-[1.65] text-foreground">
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

// ==============================
// 导出用户消息行内 Markdown 与 {{ref:...}} 芯片解析
// ==============================

function resolveChipHref(targetKey: string): string {
  const key = targetKey.trim();
  if (key.startsWith('file:')) return key.slice(5);
  if (key.startsWith('diff:')) return key.slice(5);
  if (key.startsWith('img:')) return key.slice(4);
  if (key.startsWith('image:')) return key.slice(6);
  if (key.startsWith('session:')) return `verdor://session/${key.slice(8)}`;
  if (key.startsWith('web:')) return key.slice(4);
  return key;
}

function InlineRefChipLink({
  targetKey,
  displayName,
}: {
  readonly targetKey: string;
  readonly displayName?: string;
}) {
  const presentation = React.useMemo(
    () => resolveInlineChipPresentation(targetKey, displayName),
    [targetKey, displayName],
  );
  const href = React.useMemo(() => resolveChipHref(targetKey), [targetKey]);
  const route = React.useMemo(() => classifyLinkTarget(href), [href]);

  const handleClick = React.useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (route.kind === 'file') {
        e.preventDefault();
        useWorkspaceStore.getState().openRightSideForFile(route.file.filePath);
      } else if (
        route.kind === 'builtin' &&
        (route.builtin.kind === 'session' || route.builtin.kind === 'artifact')
      ) {
        e.preventDefault();
      }
    },
    [route],
  );

  if (route.kind === 'incomplete') {
    return <InlineLabel presentation={presentation} compact />;
  }

  return (
    <LinkHoverCard
      href={route.href}
      route={route}
      linkText={presentation.displayName}
      bareTrigger
      onLinkClick={handleClick}
    >
      <InlineLabel presentation={presentation} compact />
    </LinkHoverCard>
  );
}

function renderPlainInlineMarkdown(
  text: string,
  codeBgClass: string,
  keyPrefix: string,
): React.ReactNode[] {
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
          key={`${keyPrefix}-ic-${keyIdx++}`}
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
        <strong key={`${keyPrefix}-b-${keyIdx++}`} className="font-medium text-foreground">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('[') && match[2] && match[3]) {
      nodes.push(
        <SmartThreadLink key={`${keyPrefix}-a-${keyIdx++}`} href={match[3]}>
          {match[2]}
        </SmartThreadLink>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={`${keyPrefix}-em-${keyIdx++}`} className="italic">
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

/**
 * 轻量解析用户消息中的内联 Markdown 片段（行内代码、加粗、斜体、链接）与 `{{ref:...}}` 行内引用芯片。
 *
 * @remarks
 * 用户消息中嵌入的 `{{ref:file:src/a.ts|a.ts}}` 等标记会保留原句混排顺序，渲染为可悬停的
 * {@link InlineLabel} + {@link LinkHoverCard}（本地文件/Diff/图片严禁附带尾部外跳箭头）。
 *
 * @param text - 待渲染的用户消息原始文本
 * @param codeBgClass - 行内 `<code>` 标签的背景样式类名
 * @returns 可直接渲染于文本容器内的 React 节点列表
 * @internal
 */
export function renderInlineMarkdown(text: string, codeBgClass = 'bg-muted'): React.ReactNode[] {
  if (!text) return [];
  if (!text.includes('{{ref:')) {
    return renderPlainInlineMarkdown(text, codeBgClass, 'plain');
  }

  const segments = parseMarkupSegments(text);
  const nodes: React.ReactNode[] = [];

  segments.forEach((seg, idx) => {
    if (seg.type === 'newline') {
      nodes.push('\n');
      return;
    }
    if (seg.type === 'chip') {
      nodes.push(
        <InlineRefChipLink
          key={`chip-${idx}-${seg.targetKey}`}
          targetKey={seg.targetKey}
          displayName={seg.displayName}
        />,
      );
      return;
    }
    nodes.push(...renderPlainInlineMarkdown(seg.text, codeBgClass, `seg-${idx}`));
  });

  return nodes;
}

// ==============================
// 私有插件组装与 AST 文本提取
// ==============================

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
