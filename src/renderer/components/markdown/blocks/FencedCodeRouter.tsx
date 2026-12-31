/**
 * `[Renderer]` Markdown 围栏代码块智能路由器（原生 raw / Mermaid / Unified Diff / CodeBlock）。
 */

import * as React from 'react';
import { Check, Copy, FileDiff } from 'lucide-react';
import { useIsCodeFenceIncomplete } from 'streamdown';
import { CodeBlock } from '@/components/common/CodeBlock';
import { DiffViewer, parseUnifiedDiff } from '@/components/common/DiffViewer';
import { MermaidDiagram } from '@/components/common/MermaidDiagram';
import { FileTypeColorIcon } from '@/components/icons/FileTypeColorIcons';
import { cn } from '@/lib/utils';
import { decodeFenceMetaPayload, VERDOR_FENCE_META_DELIMITER } from '../preprocessor';
import type { CodeFenceMeta, MarkdownProfileConfig, MarkdownProfileId } from '../types';
import { FencedMarkdownBlock } from './FencedMarkdownBlock';
import {
  QuickShellCodeBlockHeaderActions,
  QuickShellInlineDrawer,
  isQuickShellLanguageSupported,
  isQuickShellProfileTrusted,
} from './QuickShellInlineDrawer';
import { useMarkdownPreviewContext } from './markdownPreviewContext';

// ==============================
// 导出 Props 类型与元信息/差异解析辅助函数
// ==============================

/**
 * `[Renderer]` {@link FencedCodeRouter} 围栏路由器属性契约。
 */
export interface FencedCodeRouterProps {
  /** Streamdown / react-markdown 传入的 `<pre>` 子节点（通常包含单个 `<code>` 元素）。 */
  readonly children?: React.ReactNode;
  /** 代码块渲染密度与能力等级。 */
  readonly codeBlockMode: MarkdownProfileConfig['codeBlockMode'];
  /** 当前业务场景 Profile（区分流式对话限高可滚 vs 文件精读零内部滚动）。 */
  readonly profileId?: MarkdownProfileId;
  /** 是否将合法 `diff` / `patch` 围栏自动路由至 `<DiffViewer>`。 */
  readonly routeDiffFences: boolean;
  /** 是否将 `mermaid` 围栏自动路由至 `<MermaidDiagram>`。 */
  readonly enableMermaid: boolean;
  /** 可选行级代码引用回调（仅 `codeBlockMode === 'full'` 透传）。 */
  readonly onQuoteCodeLines?: (startLine: number, endLine: number, snippet: string) => void;
  /** 可选快捷终端目标节点 ID。 */
  readonly nodeId?: string;
  /** 可选快捷终端关联会话 ID。 */
  readonly sessionId?: string;
  /** 可选快捷终端关联消息 ID。 */
  readonly sourceMessageId?: string;
  /** 可选快捷终端运行工作目录。 */
  readonly workingDir?: string;
  /** 可选工作区根目录。 */
  readonly workspaceRoot?: string;
  /** 可选当前文档/消息作用域键（拼接抗虚拟化卸载槽位键）。 */
  readonly scopeDocKey?: string;
  /** 可选确定性围栏索引解析函数。 */
  readonly resolveFenceIndex?: (language: string | undefined, code: string) => number;
  /** 当前会话是否允许写入/运行快捷命令。 */
  readonly isSessionWritable?: boolean;
  /** 节点是否支持 `quick_shell.v1` 能力位。 */
  readonly supportsQuickShell?: boolean;
  /** 当前 Markdown 块是否仍处于流式生成态。 */
  readonly isStreamingBlock?: boolean;
  /** 内联抽屉开合或拖拽落定时通知外层刷新虚拟化测高。 */
  readonly onBlockLayoutSettled?: () => void;
}

const RAW_TEXT_LANGUAGES = new Set(['text', 'txt', 'ascii', 'plaintext', 'diagram']);
const MARKDOWN_PREVIEW_LANGUAGES = new Set([
  'markdown',
  'md',
  'mdx',
  'mkd',
  'mkdn',
  'mdown',
  'gfm',
  'rmd',
  'qmd',
]);
const MARKDOWN_TITLE_EXT_RE = /\.(?:md|mdx|markdown)$/i;
const VERDOR_META_CLASS_PREFIX = 'verdor-meta-';
const MAX_HIGHLIGHT_LINE_NUMBER = 1_000_000;
const MAX_HIGHLIGHT_COUNT = 200;

const HUNK_HEADER_LINE_RE = /^@@\s+-\d+(?:,\d+)?\s+\+\d+(?:,\d+)?\s+@@/m;

function normalizeDiffForViewer(code: string, title?: string): string {
  const hasFileHeaders = /^---\s+/m.test(code) && /^\+\+\+\s+/m.test(code);
  if (hasFileHeaders || !HUNK_HEADER_LINE_RE.test(code)) {
    return code;
  }
  const safePath = (title?.trim() || 'snippet.diff').replace(/[\r\n]+/g, '');
  return `--- a/${safePath}\n+++ b/${safePath}\n${code}`;
}

/**
 * 解析围栏代码块信息串中的语言、标题/文件路径、起始行号与高亮行号集合。
 *
 * @remarks
 * 支持：
 * - `title="src/a.ts"`、`title='src/a.ts'`、`title=src/a.ts`、`filename="..."` 或裸路径（如 `src/main.go`）；
 * - `startLine=42`（不区分大小写，正整数）；
 * - `{3-5,8}` 高亮行区间与单行组合（升序去重，行号限幅 `[1, 1_000_000]`，单块最多 `200` 行防阻塞）。
 */
export function parseCodeFenceMeta(rawInfo: string): CodeFenceMeta {
  const input = rawInfo.trim();
  if (!input) return {};

  let remaining = input;
  let title: string | undefined;
  let startLine: number | undefined;
  let highlightLines: number[] | undefined;

  // 1. 提取高亮行集合 `{3-5,8}`（严格校验安全整数与总量上限，杜绝大整数死循环）
  const highlightSet = new Set<number>();
  remaining = remaining.replace(/\{([0-9,\s-]+)\}/g, (_match, expr: string) => {
    const parts = expr.split(',');
    for (const rawPart of parts) {
      if (highlightSet.size >= MAX_HIGHLIGHT_COUNT) break;
      const part = rawPart.trim();
      if (!part) continue;
      const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(part);
      if (rangeMatch) {
        const from = Number.parseInt(rangeMatch[1], 10);
        const to = Number.parseInt(rangeMatch[2], 10);
        if (
          Number.isSafeInteger(from) &&
          Number.isSafeInteger(to) &&
          from >= 1 &&
          to >= from &&
          to <= MAX_HIGHLIGHT_LINE_NUMBER &&
          to - from <= MAX_HIGHLIGHT_COUNT
        ) {
          for (let line = from; line <= to && highlightSet.size < MAX_HIGHLIGHT_COUNT; line += 1) {
            highlightSet.add(line);
          }
        }
        continue;
      }
      const single = Number.parseInt(part, 10);
      if (
        Number.isSafeInteger(single) &&
        single >= 1 &&
        single <= MAX_HIGHLIGHT_LINE_NUMBER &&
        highlightSet.size < MAX_HIGHLIGHT_COUNT
      ) {
        highlightSet.add(single);
      }
    }
    return ' ';
  });
  if (highlightSet.size > 0) {
    highlightLines = [...highlightSet].sort((a, b) => a - b);
  }

  // 2. 提取显式 `title="..."` / `title='...'` / `title=...` / `filename=...`
  remaining = remaining.replace(
    /\b(?:title|filename)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))/gi,
    (_match, dq?: string, sq?: string, bare?: string) => {
      const candidate = (dq ?? sq ?? bare ?? '').trim();
      if (candidate && !title) {
        title = candidate;
      }
      return ' ';
    },
  );

  // 3. 提取 `startLine=42`
  remaining = remaining.replace(/\bstartLine\s*=\s*(\d+)/gi, (_match, numStr: string) => {
    const parsed = Number.parseInt(numStr, 10);
    if (Number.isInteger(parsed) && parsed >= 1) {
      startLine = parsed;
    }
    return ' ';
  });

  // 4. 解析剩余词元：识别可选首词语言及裸文件路径（如 `src/main.go`、`README.md`）
  let language: string | undefined;
  const tokens = remaining.split(/\s+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.includes('=')) continue;

    const looksLikeFilePath =
      token.includes('/') ||
      token.includes('\\') ||
      /^[A-Za-z0-9_.-]+\.[A-Za-z0-9]{1,10}$/.test(token);

    if (looksLikeFilePath) {
      if (!title) {
        title = token;
      }
      continue;
    }

    if (i === 0 && !language && /^[A-Za-z0-9_+#.-]+$/.test(token)) {
      language = token.toLowerCase();
    }
  }

  return {
    ...(language ? { language } : {}),
    ...(title ? { title } : {}),
    ...(startLine !== undefined ? { startLine } : {}),
    ...(highlightLines ? { highlightLines } : {}),
  };
}

/**
 * 判断代码文本是否为合法的 Unified Diff 补丁内容。
 *
 * @remarks
 * 包含 `@@ -a,b +c,d @@` 区块头，或包含成对 `+` / `-` 变更行（含 `--- ` / `+++ ` 文件头）时返回 `true`。
 */
export function isUnifiedDiffContent(code: string): boolean {
  const normalized = code.replace(/\r\n/g, '\n');
  if (!normalized.trim()) return false;
  if (HUNK_HEADER_LINE_RE.test(normalized)) {
    return true;
  }

  const lines = normalized.split('\n');
  let hasAddLine = false;
  let hasDelLine = false;
  let hasFileHeaders = false;
  let sawMinusHeader = false;

  for (const line of lines) {
    if (line.startsWith('--- ')) {
      sawMinusHeader = true;
      continue;
    }
    if (line.startsWith('+++ ')) {
      if (sawMinusHeader) hasFileHeaders = true;
      continue;
    }
    if (line.startsWith('+')) {
      hasAddLine = true;
    } else if (line.startsWith('-')) {
      hasDelLine = true;
    }
  }

  return (hasAddLine && hasDelLine) || (hasFileHeaders && (hasAddLine || hasDelLine));
}

// ==============================
// 私有 AST 子节点提取与 Diff 围栏包装组件
// ==============================

interface ExtractedCodeNode {
  readonly code: string;
  readonly language?: string;
  readonly meta: CodeFenceMeta;
}

interface HastCodeNodeLike {
  readonly data?: {
    readonly meta?: unknown;
  };
}

interface CodeElementPropsLike {
  readonly className?: string;
  readonly children?: React.ReactNode;
  readonly node?: HastCodeNodeLike;
  readonly metastring?: string;
  readonly 'data-meta'?: string;
}

function extractPlainText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractPlainText).join('');
  }
  if (React.isValidElement<{ readonly children?: React.ReactNode }>(node)) {
    return extractPlainText(node.props.children);
  }
  return '';
}

function findFirstCodeElement(
  children: React.ReactNode,
): React.ReactElement<CodeElementPropsLike> | null {
  const items = React.Children.toArray(children);
  for (const child of items) {
    if (!React.isValidElement(child)) continue;
    if (child.type === 'code') {
      return child as React.ReactElement<CodeElementPropsLike>;
    }
  }
  for (const child of items) {
    if (React.isValidElement(child)) {
      return child as React.ReactElement<CodeElementPropsLike>;
    }
  }
  return null;
}

function extractCodeFenceData(children: React.ReactNode): ExtractedCodeNode {
  const codeEl = findFirstCodeElement(children);
  if (!codeEl) {
    return {
      code: extractPlainText(children),
      meta: {},
    };
  }

  const props = codeEl.props;
  const code = extractPlainText(props.children).replace(/\n$/, '');
  const classTokens = (props.className ?? '').split(/\s+/).filter(Boolean);

  let rawLang: string | undefined;
  const metaSegments: string[] = [];

  for (const token of classTokens) {
    if (token.startsWith('language-')) {
      const langValue = token.slice('language-'.length);
      const delimIdx = langValue.indexOf(VERDOR_FENCE_META_DELIMITER);
      if (delimIdx !== -1) {
        const langPart = langValue.slice(0, delimIdx).trim();
        const encodedPart = langValue.slice(delimIdx + VERDOR_FENCE_META_DELIMITER.length);
        if (langPart) {
          rawLang = langPart.toLowerCase();
        }
        const decoded = decodeFenceMetaPayload(encodedPart);
        if (decoded) {
          metaSegments.push(decoded);
        }
      } else if (langValue.trim()) {
        rawLang = langValue.trim().toLowerCase();
      }
      continue;
    }

    if (token.startsWith(VERDOR_META_CLASS_PREFIX)) {
      const encodedPart = token.slice(VERDOR_META_CLASS_PREFIX.length);
      const decoded = decodeFenceMetaPayload(encodedPart);
      if (decoded) {
        metaSegments.push(decoded);
      }
    }
  }

  const nodeMeta = typeof props.node?.data?.meta === 'string' ? props.node.data.meta.trim() : '';
  const propMeta = typeof props.metastring === 'string' ? props.metastring.trim() : '';
  const dataMeta = typeof props['data-meta'] === 'string' ? props['data-meta'].trim() : '';

  if (nodeMeta) metaSegments.push(nodeMeta);
  if (propMeta) metaSegments.push(propMeta);
  if (dataMeta) metaSegments.push(dataMeta);

  const parsedMeta = parseCodeFenceMeta(metaSegments.join(' '));
  const resolvedLanguage = rawLang || parsedMeta.language;

  return {
    code,
    language: resolvedLanguage,
    meta: {
      ...parsedMeta,
      ...(resolvedLanguage ? { language: resolvedLanguage } : {}),
    },
  };
}

interface FencedDiffBlockProps {
  readonly code: string;
  readonly language: string;
  readonly title?: string;
  readonly unboundedHeight?: boolean;
}

const FencedDiffBlock = React.memo(function FencedDiffBlock({
  code,
  language,
  title,
  unboundedHeight = false,
}: FencedDiffBlockProps) {
  const [viewMode, setViewMode] = React.useState<'diff' | 'source'>('diff');
  const [copied, setCopied] = React.useState(false);
  const copiedTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const handleCopy = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      // 剪贴板不可用时静默降级
    }
  }, [code]);

  const diffStats = React.useMemo(() => parseUnifiedDiff(code), [code]);

  return (
    <div
      data-slot="markdown-diff-fence"
      className="my-3.5 overflow-hidden rounded-lg border border-border bg-card text-foreground [overflow-wrap:normal]"
    >
      {/* 一体化无缝透明微栏（对齐 Artifact 04 小节）：与差异正文共享同一 bg-card 表面，零色差、零厚重按钮 */}
      <div className="flex items-center justify-between gap-2 px-3.5 pt-2.5 pb-1 select-none">
        <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground/85">
          {title ? (
            <FileTypeColorIcon filePath={title} size={14} className="shrink-0" aria-hidden="true" />
          ) : (
            <FileDiff
              className="size-3.5 shrink-0 text-emphasis/80"
              strokeWidth={1.75}
              aria-hidden="true"
            />
          )}
          <span className="truncate font-mono text-muted-foreground">
            {title || '代码差异'}
          </span>
          {diffStats.additions > 0 ? (
            <span className="shrink-0 font-mono font-medium text-emphasis tabular">
              +{diffStats.additions}
            </span>
          ) : null}
          {diffStats.deletions > 0 ? (
            <span className="shrink-0 font-mono font-medium text-destructive tabular">
              -{diffStats.deletions}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <div className="mr-1 inline-flex items-center gap-1 text-[11px]">
            <button
              type="button"
              onClick={() => setViewMode('diff')}
              className={cn(
                'rounded px-1 py-0.5 tx-fast cursor-pointer',
                viewMode === 'diff'
                  ? 'font-medium text-emphasis'
                  : 'text-muted-foreground hover:text-foreground',
              )}
              aria-pressed={viewMode === 'diff'}
            >
              差异
            </button>
            <span className="text-border" aria-hidden="true">/</span>
            <button
              type="button"
              onClick={() => setViewMode('source')}
              className={cn(
                'rounded px-1 py-0.5 tx-fast cursor-pointer',
                viewMode === 'source'
                  ? 'font-medium text-emphasis'
                  : 'text-muted-foreground hover:text-foreground',
              )}
              aria-pressed={viewMode === 'source'}
            >
              源码
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-muted/70 hover:text-foreground"
            aria-label="复制补丁"
            title={copied ? '已复制' : '复制补丁'}
          >
            {copied ? (
              <Check className="size-3.5 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Copy className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {viewMode === 'diff' ? (
        <DiffViewer
          diff={normalizeDiffForViewer(code, title)}
          filePath={title}
          hideHeader
          maxHeight={unboundedHeight ? undefined : 480}
          className="rounded-none border-0 bg-transparent"
        />
      ) : (
        <CodeBlock
          code={code}
          language={language}
          filename={title}
          hideFilename
          hideHeader
          defaultExpanded
          className="rounded-none border-0 bg-transparent"
        />
      )}
    </div>
  );
});

// ==============================
// 导出围栏代码块路由组件
// ==============================

function quickHashString(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/**
 * `[Renderer]` 统一接管 Markdown `<pre>` 围栏渲染，按语言与流式状态智能路由至对应富块视图。
 */
export function FencedCodeRouter({
  children,
  codeBlockMode,
  profileId,
  routeDiffFences,
  enableMermaid,
  onQuoteCodeLines,
  nodeId,
  sessionId,
  sourceMessageId,
  workingDir,
  workspaceRoot,
  scopeDocKey,
  resolveFenceIndex,
  isSessionWritable,
  supportsQuickShell,
  isStreamingBlock,
  onBlockLayoutSettled,
}: FencedCodeRouterProps) {
  const isFenceIncomplete = useIsCodeFenceIncomplete();
  const previewCtx = useMarkdownPreviewContext();
  const [isCodeFolded, setIsCodeFolded] = React.useState(false);
  const { code, language, meta } = extractCodeFenceData(children);
  const isFileReader = profileId === 'file-reader';
  const isChatProse = profileId === 'chat-prose';
  const hasRichMeta = Boolean(
    meta.title || meta.startLine !== undefined || (meta.highlightLines && meta.highlightLines.length > 0),
  );
  const hasMarkdownFileTitle = Boolean(meta.title && MARKDOWN_TITLE_EXT_RE.test(meta.title.trim()));

  const fenceIndex = React.useMemo(
    () => (resolveFenceIndex ? resolveFenceIndex(language, code) : 0),
    [resolveFenceIndex, language, code],
  );
  const blockKey = React.useMemo(
    () =>
      `${scopeDocKey || profileId || 'md'}::f${fenceIndex}::${quickHashString(`${language ?? ''}\0${code.trim()}`)}`,
    [scopeDocKey, profileId, fenceIndex, language, code],
  );
  const canRenderQuickShell =
    Boolean(supportsQuickShell) &&
    !isFenceIncomplete &&
    !isStreamingBlock &&
    previewCtx.depth === 0 &&
    isQuickShellProfileTrusted(profileId) &&
    isQuickShellLanguageSupported(language);
  const quickShellSource = 'QUICK_SHELL_SOURCE_CODE_BLOCK' as const;

  if (language && RAW_TEXT_LANGUAGES.has(language) && !hasRichMeta) {
    return (
      <pre
        data-slot="markdown-raw-code-block"
        className={cn(
          'my-3.5 overflow-x-auto rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 verdor-code-surface text-foreground [overflow-wrap:normal]',
        )}
      >
        <code className="whitespace-pre">{code}</code>
      </pre>
    );
  }

  if (enableMermaid && language === 'mermaid') {
    return (
      <MermaidDiagram
        code={code}
        isStreamingIncomplete={isFenceIncomplete}
        className="my-3.5"
      />
    );
  }

  if (
    routeDiffFences &&
    (language === 'diff' || language === 'patch') &&
    !isFenceIncomplete &&
    isUnifiedDiffContent(code)
  ) {
    return (
      <FencedDiffBlock
        code={code}
        language={language}
        title={meta.title}
        unboundedHeight={isFileReader}
      />
    );
  }

  const isMarkdownFence =
    (language !== undefined && MARKDOWN_PREVIEW_LANGUAGES.has(language)) ||
    ((language === undefined || RAW_TEXT_LANGUAGES.has(language)) && hasMarkdownFileTitle);

  if (
    isMarkdownFence &&
    previewCtx.renderPreview !== null &&
    previewCtx.depth < previewCtx.maxDepth
  ) {
    return (
      <FencedMarkdownBlock
        code={code}
        language={language && !RAW_TEXT_LANGUAGES.has(language) ? language : 'markdown'}
        filename={meta.title}
        startLine={meta.startLine ?? 1}
        highlightLines={meta.highlightLines}
        isStreamingIncomplete={isFenceIncomplete}
        compact={codeBlockMode !== 'full'}
        scrollableMaxHeight={isChatProse ? 240 : undefined}
        unboundedPreview={isFileReader}
        scrollableLineThreshold={12}
        collapseThreshold={isFileReader ? Number.POSITIVE_INFINITY : codeBlockMode === 'full' ? 80 : 32}
        onQuoteLines={codeBlockMode === 'full' ? onQuoteCodeLines : undefined}
        renderPreview={previewCtx.renderPreview}
        className="my-3.5"
      />
    );
  }

  return (
    <CodeBlock
      code={code}
      language={language}
      filename={meta.title}
      startLine={meta.startLine ?? 1}
      highlightLines={meta.highlightLines}
      isStreamingIncomplete={isFenceIncomplete}
      compact={codeBlockMode !== 'full'}
      scrollableMaxHeight={isChatProse ? 240 : undefined}
      scrollableLineThreshold={12}
      collapseThreshold={isFileReader ? Number.POSITIVE_INFINITY : codeBlockMode === 'full' ? 80 : 32}
      onQuoteLines={codeBlockMode === 'full' ? onQuoteCodeLines : undefined}
      onFoldedChange={canRenderQuickShell ? setIsCodeFolded : undefined}
      headerActions={
        canRenderQuickShell ? (
          <QuickShellCodeBlockHeaderActions
            blockKey={blockKey}
            code={code}
            language={language}
            isFolded={isCodeFolded}
            nodeId={nodeId}
            sessionId={sessionId}
            workingDir={workingDir}
            workspaceRoot={workspaceRoot}
            source={quickShellSource}
            sourceMessageId={sourceMessageId}
            sourceBlockIndex={fenceIndex}
            isSessionWritable={isSessionWritable}
            supportsQuickShell={supportsQuickShell}
            isStreamingBlock={Boolean(isStreamingBlock || isFenceIncomplete)}
            compact={codeBlockMode !== 'full'}
          />
        ) : undefined
      }
      footerSlot={
        canRenderQuickShell ? (
          <QuickShellInlineDrawer
            blockKey={blockKey}
            nodeId={nodeId}
            sessionId={sessionId}
            isSessionWritable={isSessionWritable}
            onLayoutSettled={onBlockLayoutSettled}
          />
        ) : undefined
      }
      className="my-3.5"
    />
  );
}
