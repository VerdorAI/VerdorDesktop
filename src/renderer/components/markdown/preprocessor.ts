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
  bindPlainSkillRefsToMarkup,
  parseMarkupSegments,
} from '@/features/composer/composerTriggers';
import {
  isImplicitMetaFirstToken,
  splitMarkdownByCodeFences,
} from './fenceRepair';
import { extractFrontmatterDocument } from './frontmatter';
import type {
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
  options: {
    readonly isStreaming?: boolean;
    readonly mentions?: readonly string[];
    readonly knownSkillNames?: ReadonlySet<string>;
  } = {},
): PreprocessMarkdownResult {
  if (!rawInput) {
    return {
      markdown: '',
      meta: { frontmatter: null, headings: [] },
      hasBlockSyntax: false,
    };
  }

  let working = rawInput.replace(/\r\n?/g, '\n');
  let frontmatter: ParsedFrontmatter | null = null;

  // 1. 顶部合法 YAML / TOML Frontmatter 无损剥离（兼容 UTF-8 BOM、对象数组/嵌套映射/块标量与空块；未闭合原样回退）
  if (profile.parseFrontmatter) {
    const extracted = extractFrontmatterDocument(working);
    if (extracted) {
      frontmatter = extracted.frontmatter;
      working = extracted.body;
    }
  }

  // 2. 切分围栏代码块保护区与普通 Markdown 区（按 Profile 决定是否启用嵌套围栏容错升格），杜绝后续规则误伤代码内容
  const chunks = splitMarkdownByCodeFences(working, {
    repairNestedFences: profile.repairNestedCodeFences,
    isStreaming: Boolean(options.isStreaming),
  });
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

    // 5.2 chat-user / chat-prose 已知 `/skill` 与显式 `/skill:<name>` 转译为受控白名单 <verdor-skill> 胶囊
    if (profile.parseSkillRefs && segment.includes('/')) {
      segment = transformSkillRefsOutsideCodeSpans(segment, options.knownSkillNames);
    }

    // 5.5 plugin-sdui 正文 `@username` 提及与 `#xxx` / `owner/repo#xxx` 引用转译（严格跳过围栏、行内代码、URL 与 HTML 标签）
    if (profile.parseEntityRefs && (segment.includes('@') || segment.includes('#'))) {
      segment = transformPluginEntityRefsOutsideCodeSpans(segment);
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
// 私有围栏元数据编码、Alerts 与保护区转换实现
// ==============================

/**
 * 将围栏首行 `lang meta...`（或无显式语言首词的 `title="SKILL.md"` / `SKILL.md` / `{1-3}`）中的
 * 附加元信息安全编码进语言标识类名，确保 remark/rehype 传递无损且不被 `RAW_TEXT_LANGUAGES` 劫持。
 */
function encodeFenceHeaderMeta(fenceBlock: string): string {
  const firstNewline = fenceBlock.indexOf('\n');
  const firstLine = firstNewline === -1 ? fenceBlock : fenceBlock.slice(0, firstNewline);
  const rest = firstNewline === -1 ? '' : fenceBlock.slice(firstNewline);
  const prefixMatch = /^([ \t]{0,3}(?:`{3,}|~{3,}))(.*)$/.exec(firstLine);
  if (!prefixMatch) return fenceBlock;

  const prefix = prefixMatch[1]!;
  const info = (prefixMatch[2] ?? '').trim();
  if (!info || info.includes(VERDOR_FENCE_META_DELIMITER)) {
    return fenceBlock;
  }

  const firstWs = info.search(/[ \t]/);
  const firstToken = firstWs === -1 ? info : info.slice(0, firstWs);
  const trailingMeta = firstWs === -1 ? '' : info.slice(firstWs).trim();

  // 无显式语言首词（如 `title="My Skill.md"`、`SKILL.md`、`{2-4}`）：整串编码为 `__vmeta_<base64>`，严禁回退 `text`
  if (isImplicitMetaFirstToken(firstToken)) {
    const encoded = encodeFenceMetaPayload(info);
    return `${prefix}${VERDOR_FENCE_META_DELIMITER}${encoded}${rest}`;
  }

  if (!trailingMeta) {
    return fenceBlock;
  }

  const encoded = encodeFenceMetaPayload(trailingMeta);
  return `${prefix}${firstToken}${VERDOR_FENCE_META_DELIMITER}${encoded}${rest}`;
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

function transformSkillRefsOutsideCodeSpans(
  segment: string,
  knownSkillNames?: ReadonlySet<string>,
): string {
  return mapOutsideInlineCodeSpans(segment, (plain) => {
    if (!plain.includes('/')) return plain;
    const bound = bindPlainSkillRefsToMarkup(plain, { knownSkillNames });
    if (bound === plain || !bound.includes('{{ref:skill:')) return plain;
    const parts = parseMarkupSegments(bound);
    return parts
      .map((part) => {
        if (part.type === 'newline') return '\n';
        if (part.type === 'text') return part.text;
        if (!part.targetKey.startsWith('skill:')) {
          const labelPart = part.displayName ? `|${part.displayName}` : '';
          return `{{ref:${part.targetKey}${labelPart}}}`;
        }
        const keyAttr = escapeHtmlAttr(part.targetKey);
        const labelAttr = part.displayName ? ` data-label="${escapeHtmlAttr(part.displayName)}"` : '';
        return `<verdor-skill data-key="${keyAttr}"${labelAttr}></verdor-skill>`;
      })
      .join('');
  });
}

// 保护 HTML 标签、Markdown 链接/图片、裸 URL，避免在链接地址或属性内部误改 @ 与 #。
const ENTITY_REF_PROTECTED_SPAN_RE =
  /(<[^>]+>|!?\[[^\]]*\]\([^)\n]*\)|https?:\/\/[^\s<>)\]]+)/g;
const PLUGIN_USER_MENTION_RE =
  /(^|[^A-Za-z0-9_`/\\.-])@([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?(?:\/[A-Za-z0-9_-]{1,39})?)(?![A-Za-z0-9_-]|\.[A-Za-z]{2,})/g;
const PLUGIN_ENTITY_REF_RE =
  /(^|[^A-Za-z0-9_`/\\&#])(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#([1-9]\d{0,6})(?:#(issuecomment-\d+|pullrequestreview-\d+|discussion_r\d+|r\d+))?(?![A-Za-z0-9_])/gi;

function transformPluginEntityRefsOutsideCodeSpans(segment: string): string {
  return mapOutsideInlineCodeSpans(segment, (plain) => {
    const pieces = plain.split(ENTITY_REF_PROTECTED_SPAN_RE);
    return pieces
      .map((piece, idx) => {
        if (idx % 2 === 1 || !piece) return piece;
        let out = piece;
        if (out.includes('@')) {
          out = out.replace(
            PLUGIN_USER_MENTION_RE,
            (_full, lead: string, handle: string) =>
              `${lead}<verdor-entity-ref data-kind="user" data-target="${escapeHtmlAttr(handle)}" data-label="${escapeHtmlAttr(`@${handle}`)}"></verdor-entity-ref>`,
          );
        }
        if (out.includes('#')) {
          // 二次按已生成的 HTML 标签切分，避免触碰刚写入的 <verdor-entity-ref> 属性
          out = out
            .split(/(<[^>]+>)/g)
            .map((sub, subIdx) => {
              if (subIdx % 2 === 1 || !sub.includes('#')) return sub;
              return sub.replace(
                PLUGIN_ENTITY_REF_RE,
                (
                  _full,
                  lead: string,
                  repoPart: string | undefined,
                  numStr: string,
                  anchorFrag: string | undefined,
                ) => {
                  const base = repoPart ? `${repoPart}#${numStr}` : `#${numStr}`;
                  const target = anchorFrag ? `${base}#${anchorFrag}` : base;
                  return `${lead}<verdor-entity-ref data-kind="entity" data-target="${escapeHtmlAttr(target)}" data-label="${escapeHtmlAttr(target)}"></verdor-entity-ref>`;
                },
              );
            })
            .join('');
        }
        return out;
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
