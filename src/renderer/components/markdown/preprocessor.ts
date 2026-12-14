/**
 * `[Renderer]` 幽篁纯 TypeScript 确定性 Markdown 语义预处理器（`design/0023`）。
 *
 * @remarks
 * 严守 `spec/0009` / `spec/0011` 零新增依赖约束，在文本送入 `Streamdown` 前完成六项纯函数增强：
 * 1. **围栏代码保护区切分**：先识别 3+ 反引号 / 波浪号围栏，确保后续 Alerts、金额保护、TOC、芯片转义绝不误改代码示例；
 * 2. **YAML Frontmatter 无损剥离**：仅解析首行严格匹配且完整闭合的 `--- ... ---`，未闭合时原样回退；
 * 3. **GFM 5 类 Alerts 转译**：识别 `> [!NOTE|TIP|IMPORTANT|WARNING|CAUTION]`（支持可选自定义标题与续段），编码为受控 `<verdor-alert>` 标签；
 * 4. **围栏首行信息串编码**：提取 `title="..."` / 路径 / `startLine=N` / `{a-b,c}`，无损附加至语言标识后供 `FencedCodeRouter` 解码；
 * 5. **`{{ref:...}}` 白名单芯片与 `chat-user` 块级感知**：借助 `parseMarkupSegments` 转为 `<verdor-ref data-key="..." data-label="..."></verdor-ref>`；
 * 6. **单 `$` 金额防公式误判 & H1–H4 TOC 抽取**：保护 `$100`、`$50-$80`、`$HOME` 不被 KaTeX 误判，并生成去重标题锚点树。
 */

import {
  bindPlainAtMentionsToMarkup,
  parseMarkupSegments,
} from '@/features/composer/composerTriggers';
import type {
  FrontmatterEntry,
  MarkdownAlertKind,
  MarkdownDocumentMeta,
  MarkdownProfileConfig,
  ParsedFrontmatter,
  TocHeading,
} from './types';

// ==============================
// 导出预处理结果类型与主入口
// ==============================

/** 预处理器输出结构。 */
export interface PreprocessMarkdownResult {
  /** 经过安全转换后送入 `Streamdown` 的 Markdown 文本。 */
  readonly markdown: string;
  /** 文档结构元数据（Frontmatter 与 H1–H4 TOC 大纲）。 */
  readonly meta: MarkdownDocumentMeta;
  /** 针对 `chat-user` 的自动检测结果：内容是否包含多行围栏/列表/引用/标题等块级结构。 */
  readonly hasBlockSyntax: boolean;
}

/** 用于在语言类名中安全传递围栏元数据的前缀约定（供 `FencedCodeRouter` 解码）。 */
export const VERDOR_FENCE_META_DELIMITER = '__vmeta_';

/**
 * 按指定业务 Profile 对原始 Markdown 执行纯函数确定性预处理。
 */
export function preprocessMarkdown(
  rawInput: string,
  profile: MarkdownProfileConfig,
  options: { readonly isStreaming?: boolean; readonly mentions?: readonly string[] } = {},
): PreprocessMarkdownResult {
  if (!rawInput) {
    return {
      markdown: '',
      meta: { frontmatter: null, headings: [] },
      hasBlockSyntax: false,
    };
  }

  let working = rawInput.replace(/\r\n/g, '\n');
  let frontmatter: ParsedFrontmatter | null = null;

  // 1. 顶部合法 YAML Frontmatter 无损剥离（仅在闭合时生效）
  if (profile.parseFrontmatter) {
    const extracted = extractFrontmatter(working);
    if (extracted) {
      frontmatter = extracted.frontmatter;
      working = extracted.body;
    }
  }

  // 2. 切分围栏代码块保护区与普通 Markdown 区，杜绝后续规则误伤代码内容
  const chunks = splitByCodeFences(working);
  const headings: TocHeading[] = [];
  const slugCounts = new Map<string, number>();
  let hasBlockSyntax = false;

  const knownMentions =
    options.mentions && options.mentions.length > 0
      ? new Set(options.mentions.map((item) => item.trim()).filter(Boolean))
      : undefined;

  const processedChunks = chunks.map((chunk) => {
    if (chunk.kind === 'fence') {
      hasBlockSyntax = true;
      return encodeFenceHeaderMeta(chunk.content);
    }

    let segment = chunk.content;

    if (!hasBlockSyntax && detectBlockMarkdownSyntax(segment)) {
      hasBlockSyntax = true;
    }

    // 3. 抽取 H1–H4 标题大纲（file-reader 专属）
    if (profile.extractToc) {
      collectHeadings(segment, headings, slugCounts);
    }

    // 4. GFM Alerts 转译为受控白名单 <verdor-alert> 区块
    if (profile.parseAlerts) {
      segment = transformGfmAlerts(segment);
    }

    // 5. chat-user `{{ref:...}}` 与 `@文件/@目录/@图片/@session:` 行内引用转译为白名单 <verdor-ref>
    if (profile.parseInlineRefs && (segment.includes('{{ref:') || segment.includes('@'))) {
      segment = transformInlineRefsOutsideCodeSpans(segment, knownMentions);
    }

    // 6. 单 `$` 货币金额与环境变量防 KaTeX 误判保护（保留真实行内/块级公式）
    if (profile.enableMath && segment.includes('$')) {
      segment = protectCurrencyDollarsOutsideCodeSpans(segment);
    }

    return segment;
  });

  const rawJoined = processedChunks.join('');
  // chat-user 纯行内多行消息保留用户的单次回车换行语义，避免与旧气泡换行习惯割裂
  const markdown =
    profile.id === 'chat-user' && !hasBlockSyntax
      ? rawJoined.replace(/(?<! {2})\n(?!\n)/g, '  \n')
      : rawJoined;

  // 流式未闭合场景下若 Frontmatter 未提取则保持空值，避免闪烁
  void options.isStreaming;

  return {
    markdown,
    meta: {
      frontmatter,
      headings,
    },
    hasBlockSyntax,
  };
}

/**
 * 为标题文本生成稳定且去重后的锚点 ID（兼容中文、英文与数字）。
 */
export function slugifyHeading(text: string): string {
  const cleaned = stripInlineMarkdownFormatting(text)
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]+/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return cleaned || 'section';
}

/**
 * 将普通字符串编码为安全的 Base64URL（仅含 `[A-Za-z0-9_-]`，可安全嵌入语言标识类）。
 */
export function encodeFenceMetaPayload(metaText: string): string {
  const bytes = new TextEncoder().encode(metaText);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * 解码 {@link encodeFenceMetaPayload} 产出的 Base64URL 围栏元数据字符串。
 */
export function decodeFenceMetaPayload(encoded: string): string {
  if (!encoded) return '';
  try {
    const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const binary = atob(padded + '='.repeat(padLen));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return '';
  }
}

// ==============================
// 私有解析与保护区切分实现
// ==============================

interface TextChunk {
  readonly kind: 'markdown' | 'fence';
  readonly content: string;
}

const FENCE_OPEN_RE = /^[ \t]{0,3}(`{3,}|~{3,})([^\n]*)$/;

function splitByCodeFences(input: string): TextChunk[] {
  const lines = input.split('\n');
  const chunks: TextChunk[] = [];
  let buffer: string[] = [];
  let activeFenceChar = '';
  let activeFenceLen = 0;

  const flush = (kind: 'markdown' | 'fence') => {
    if (buffer.length === 0) return;
    chunks.push({ kind, content: buffer.join('\n') });
    buffer = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!activeFenceChar) {
      const openMatch = FENCE_OPEN_RE.exec(line);
      if (openMatch) {
        const marker = openMatch[1];
        const info = openMatch[2] ?? '';
        // CommonMark 规范：反引号围栏信息串中不得包含反引号
        if (marker[0] === '`' && info.includes('`')) {
          buffer.push(line);
          continue;
        }
        // 前面若有普通正文，保留与围栏之间的换行
        if (buffer.length > 0) {
          chunks.push({ kind: 'markdown', content: `${buffer.join('\n')}\n` });
          buffer = [];
        }
        activeFenceChar = marker[0];
        activeFenceLen = marker.length;
        buffer.push(line);
        continue;
      }
      buffer.push(line);
    } else {
      buffer.push(line);
      const closeRe = new RegExp(`^[ \\t]{0,3}${activeFenceChar}{${activeFenceLen},}[ \\t]*$`);
      if (closeRe.test(line)) {
        const hasMore = i < lines.length - 1;
        chunks.push({
          kind: 'fence',
          content: hasMore ? `${buffer.join('\n')}\n` : buffer.join('\n'),
        });
        buffer = [];
        activeFenceChar = '';
        activeFenceLen = 0;
      }
    }
  }

  flush(activeFenceChar ? 'fence' : 'markdown');
  return chunks;
}

/**
 * 将围栏首行 `lang meta...` 中的附加 meta 编码附加至语言名，确保 remark/rehype 传递无损。
 */
function encodeFenceHeaderMeta(fenceBlock: string): string {
  const firstNewline = fenceBlock.indexOf('\n');
  const firstLine = firstNewline === -1 ? fenceBlock : fenceBlock.slice(0, firstNewline);
  const rest = firstNewline === -1 ? '' : fenceBlock.slice(firstNewline);
  const match = /^([ \t]{0,3}(?:`{3,}|~{3,}))[ \t]*([^\s]*)(?:[ \t]+(.+))?$/.exec(firstLine);
  if (!match) return fenceBlock;

  const prefix = match[1];
  const rawLang = (match[2] ?? '').trim();
  const rawMeta = (match[3] ?? '').trim();
  if (!rawMeta || rawLang.includes(VERDOR_FENCE_META_DELIMITER)) {
    return fenceBlock;
  }

  const safeLang = rawLang || 'text';
  const encoded = encodeFenceMetaPayload(rawMeta);
  return `${prefix}${safeLang}${VERDOR_FENCE_META_DELIMITER}${encoded}${rest}`;
}

/**
 * 仅剥离文档最顶部合法且完整闭合的 YAML Frontmatter（`---\n...\n---`）。
 */
function extractFrontmatter(
  input: string,
): { readonly frontmatter: ParsedFrontmatter; readonly body: string } | null {
  if (!input.startsWith('---\n')) return null;
  const lines = input.split('\n');
  let closeIdx = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (/^---\s*$/.test(lines[i])) {
      closeIdx = i;
      break;
    }
    // 防止在无 Frontmatter 的长文档里扫完整篇把普通 hr 误判为 Frontmatter
    if (i > 40) return null;
  }
  if (closeIdx <= 1) return null;

  const rawLines = lines.slice(1, closeIdx);
  const entries = parseSimpleYamlFrontmatter(rawLines);
  if (!entries || entries.length === 0) return null;

  const body = lines.slice(closeIdx + 1).join('\n').replace(/^\n+/, '');
  return {
    frontmatter: {
      raw: rawLines.join('\n'),
      entries,
    },
    body,
  };
}

function parseSimpleYamlFrontmatter(lines: readonly string[]): FrontmatterEntry[] | null {
  const entries: FrontmatterEntry[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      i += 1;
      continue;
    }

    const kvMatch = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line);
    if (!kvMatch) {
      // 存在非法行（如 Markdown 正文段落），说明并非合法 Frontmatter，回退原文
      return null;
    }

    const key = kvMatch[1].trim();
    const rawVal = kvMatch[2].trim();

    if (!rawVal) {
      // 检查后续是否为缩进列表 `- item`
      const listItems: string[] = [];
      let j = i + 1;
      while (j < lines.length) {
        const listMatch = /^\s+-\s+(.+)$/.exec(lines[j]);
        if (!listMatch) break;
        listItems.push(unquoteYamlScalar(listMatch[1].trim()));
        j += 1;
      }
      if (listItems.length > 0) {
        entries.push({ key, value: listItems });
        i = j;
        continue;
      }
      entries.push({ key, value: '' });
      i += 1;
      continue;
    }

    // 行内数组 `[a, b, c]`
    if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
      const inner = rawVal.slice(1, -1).trim();
      const items = inner
        ? inner.split(',').map((item) => unquoteYamlScalar(item.trim())).filter(Boolean)
        : [];
      entries.push({ key, value: items });
      i += 1;
      continue;
    }

    entries.push({ key, value: unquoteYamlScalar(rawVal) });
    i += 1;
  }

  return entries;
}

function unquoteYamlScalar(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
    (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
  ) {
    return value.slice(1, -1);
  }
  return value;
}

const ALERT_START_RE = /^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]+(.+))?\s*$/i;

function transformGfmAlerts(segment: string): string {
  const lines = segment.split('\n');
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const startMatch = ALERT_START_RE.exec(lines[i]);
    if (!startMatch) {
      out.push(lines[i]);
      i += 1;
      continue;
    }

    const kind = startMatch[1].toLowerCase() as MarkdownAlertKind;
    const customTitle = (startMatch[2] ?? '').trim();
    const bodyLines: string[] = [];
    i += 1;

    while (i < lines.length && /^>/.test(lines[i])) {
      bodyLines.push(lines[i].replace(/^>[ \t]?/, ''));
      i += 1;
    }

    const titleAttr = customTitle ? ` data-title="${escapeHtmlAttr(customTitle)}"` : '';
    const innerMarkdown = bodyLines.join('\n').trim();
    // 上下留空行以确保 CommonMark HTML 块内嵌 Markdown 正常解析
    out.push('');
    out.push(`<verdor-alert data-kind="${kind}"${titleAttr}>`);
    out.push('');
    if (innerMarkdown) {
      out.push(innerMarkdown);
      out.push('');
    }
    out.push('</verdor-alert>');
    out.push('');
  }

  return out.join('\n');
}

function transformInlineRefsOutsideCodeSpans(
  segment: string,
  knownMentions?: ReadonlySet<string>,
): string {
  return mapOutsideInlineCodeSpans(segment, (plain) => {
    const bound = plain.includes('@')
      ? bindPlainAtMentionsToMarkup(plain, { knownMentions })
      : plain;
    if (!bound.includes('{{ref:')) return bound;
    const parts = parseMarkupSegments(bound);
    return parts
      .map((part) => {
        if (part.type === 'newline') return '\n';
        if (part.type === 'text') return part.text;
        const keyAttr = escapeHtmlAttr(part.targetKey);
        const labelAttr = part.displayName ? ` data-label="${escapeHtmlAttr(part.displayName)}"` : '';
        return `<verdor-ref data-key="${keyAttr}"${labelAttr}></verdor-ref>`;
      })
      .join('');
  });
}

/**
 * 保护非公式用途的单 `$` 货币金额（如 `$100`、`$50 - $80`）与环境变量（如 `$HOME`），
 * 保留 `$$...$$` 块级公式及合法闭合的行内公式（如 `$E = mc^2$`）。
 */
function protectCurrencyDollarsOutsideCodeSpans(segment: string): string {
  return mapOutsideInlineCodeSpans(segment, (plain) => {
    // 先跳过 $$...$$ 块级公式，再对剩余区保护明确货币/变量模式
    const parts = plain.split(/(\$\$[\s\S]*?\$\$)/g);
    return parts
      .map((part, idx) => {
        if (idx % 2 === 1) return part;
        // 1. 货币数字：$100 / $1,200.50 / $50-$80（避免两个价格之间被误匹配为行内公式）
        let safe = part.replace(/(?<!\\)\$(?=\d[\d,.]*(?:\s|$|[-–—/+,.;:!?）)】，。；：！？]|(?:k|K|m|M|b|B|元|美元|刀)\b))/g, '\\$');
        // 2. Shell 环境变量：$HOME / $PATH / $VERDOR_TOKEN（独立标识符后无闭合 $）
        safe = safe.replace(
          /(?<!\\)\$([A-Z_][A-Z0-9_]{1,})(?![^$\n]*\$)/g,
          (_match, name: string) => `\\$${name}`,
        );
        return safe;
      })
      .join('');
  });
}

function mapOutsideInlineCodeSpans(text: string, transform: (plain: string) => string): string {
  let result = '';
  let plainStart = 0;
  let i = 0;

  while (i < text.length) {
    if (text[i] === '`') {
      let tickLen = 1;
      while (i + tickLen < text.length && text[i + tickLen] === '`') {
        tickLen += 1;
      }
      const closer = '`'.repeat(tickLen);
      const closeIdx = text.indexOf(closer, i + tickLen);
      if (closeIdx !== -1) {
        if (i > plainStart) {
          result += transform(text.slice(plainStart, i));
        }
        result += text.slice(i, closeIdx + tickLen);
        i = closeIdx + tickLen;
        plainStart = i;
        continue;
      }
      i += tickLen;
      continue;
    }
    i += 1;
  }

  if (plainStart < text.length) {
    result += transform(text.slice(plainStart));
  }
  return result;
}

const HEADING_RE = /^[ \t]{0,3}(#{1,4})[ \t]+(.+?)[ \t]*#*$/;

function collectHeadings(
  segment: string,
  headings: TocHeading[],
  slugCounts: Map<string, number>,
): void {
  const lines = segment.split('\n');
  for (const line of lines) {
    const match = HEADING_RE.exec(line);
    if (!match) continue;
    const level = match[1].length as 1 | 2 | 3 | 4;
    const text = stripInlineMarkdownFormatting(match[2]).trim();
    if (!text) continue;
    const baseSlug = slugifyHeading(text);
    const seen = slugCounts.get(baseSlug) ?? 0;
    slugCounts.set(baseSlug, seen + 1);
    const id = seen === 0 ? baseSlug : `${baseSlug}-${seen + 1}`;
    headings.push({ id, level, text });
  }
}

function stripInlineMarkdownFormatting(text: string): string {
  return text
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|\*|_|~~)/g, '')
    .replace(/<[^>]+>/g, '');
}

const BLOCK_SYNTAX_RE =
  /^[ \t]{0,3}(?:#{1,6}[ \t]+\S|>\s?\S|(?:[-*+]|\d+\.)[ \t]+\S|(?:---|\*\*\*|___)\s*$|\|.+\|)/m;

function detectBlockMarkdownSyntax(segment: string): boolean {
  return BLOCK_SYNTAX_RE.test(segment);
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
