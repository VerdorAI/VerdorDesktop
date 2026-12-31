/**
 * `[Renderer]` 输入舱三路触发器（`@`/`#`/`/`）词法检测、行内标记 `{{ref:...}}` 编解码与插件 Mention 扩展注册表模块。
 *
 * @remarks
 * 承接 `design/0019`、`design/0054`（运行中发送意图 `steer` / `follow_up`）与 `spec/0005`。
 */

import {
  extractFileLineRangeFromPath,
  formatFileLineRangeLabel,
  hasExplicitLineRangeInText,
  type HarnessKind,
  type InlineLabelIconTone,
  type InlineLabelKind,
  type InlineLabelPresentation,
  type InlineLabelTone,
  type InlineLabelTrailing,
} from '@shared/types/index';
import type { HarnessIconKind } from '@/components/icons/index';
import { resolvePluginLeadingIconState } from '@/features/link-preview/resolveLabelPresentation';
import { useArtifactStore } from '@/stores/artifact.store';
import {
  collectReviewCommentMentionPaths,
  isReviewCommentsQuote,
  type ComposerQuote,
} from '@/stores/workspace.store';
import { isArtifactReviewComment } from '@/stores/workspace/helpers';
import { tComposer } from './composerI18n';

export { tComposer };

// ==============================
// 导出触发器类型、插件扩展接口与解析辅助
// ==============================

/** 对话轮次仍在运行中时，主输入栏的发送意图：本轮结束后优先发送（`'steer'`）或按序排队（`'follow_up'`），不打断当前轮次。 */
export type RunningSubmitMode = 'steer' | 'follow_up';

/** 三路行内触发符号枚举：`@`（Daemon 内置）、`#`（插件扩展）、`/`（内部指令与 Skill 兼容）。 */
export type TriggerSymbol = '@' | '#' | '/';

/**
 * 输入框光标前方识别出的三路触发器状态。
 *
 * @remarks
 * - `'mention'`（`@`）：Daemon 内置索引（工作区文件/图片及历史会话 `session:`）；
 * - `'hash'`（`#`）：插件开放扩展（Plugin Mention API）；
 * - `'slash'`（`/`）：系统内建指令与动态 Skill 兼容层。
 */
export type ActiveTrigger =
  | {
      /** 触发器类别：Daemon 内置文件/对话引用（`@`）。 */
      readonly kind: 'mention';
      /** 触发字符。 */
      readonly symbol: '@';
      /** `@` 符号在当前文本节点或字符串中的起始索引（闭区间起点）。 */
      readonly start: number;
      /** 当前光标位置索引（开区间终点）。 */
      readonly end: number;
      /** 不含 `@` 的检索关键词文本。 */
      readonly query: string;
    }
  | {
      /** 触发器类别：插件开放实体扩展（`#`）。 */
      readonly kind: 'hash';
      /** 触发字符。 */
      readonly symbol: '#';
      /** `#` 符号在当前文本节点或字符串中的起始索引（闭区间起点）。 */
      readonly start: number;
      /** 当前光标位置索引（开区间终点）。 */
      readonly end: number;
      /** 不含 `#` 的检索关键词文本。 */
      readonly query: string;
    }
  | {
      /** 触发器类别：内部指令与 Skill 兼容层（`/`）。 */
      readonly kind: 'slash';
      /** 触发字符。 */
      readonly symbol: '/';
      /** `/` 符号在当前文本节点或字符串中的起始索引（闭区间起点）。 */
      readonly start: number;
      /** 当前光标位置索引（开区间终点）。 */
      readonly end: number;
      /** 不含前导 `/` 的命令/Skill 名称前缀。 */
      readonly query: string;
    }
  | null;

/**
 * 基于输入全文（或光标所在文本节点片段）与当前光标索引，精准识别三路触发器（`@` / `#` / `/`）。
 *
 * @remarks
 * - `/` 匹配行首或空白后的斜杠指令前缀（如 `/compact` 或 `请执行 /ui-ux`）；
 * - `@` 与 `#` 允许位于行首、空白或中文/标点之后（如 `请参考@Welcome`、`关联#ENG`），
 *   但严禁在 ASCII 单词/邮箱内部误触发（如 `user@example.com` 或 `color#fff`）；
 * - 若同一片段末尾无合法触发器则返回 `null`。
 *
 * @param text - 输入框或当前文本节点的字符串内容
 * @param caret - 当前光标所处字符索引（0 基）
 * @returns 命中的三路触发器描述对象；未处于触发上下文时返回 `null`
 */
export function detectTrigger(text: string, caret: number): ActiveTrigger {
  const safeCaret = Math.max(0, Math.min(caret, text.length));
  const before = text.slice(0, safeCaret);

  // 1. 优先识别位于行首或空白字符之后的 `/` 指令与 Skill 兼容前缀。
  const slashMatch = before.match(/(?:^|\s)\/([^\s/]*)$/);
  if (slashMatch) {
    const query = slashMatch[1] ?? '';
    const start = safeCaret - query.length - 1;
    return {
      kind: 'slash',
      symbol: '/',
      start,
      end: safeCaret,
      query,
    };
  }

  // 2. 识别 `@`（Daemon 内置）与 `#`（插件开放扩展），避免命中邮箱或词中标识符。
  const inlineMatch = before.match(/(?:^|[^A-Za-z0-9_.-])([@#])([^\s@#]*)$/);
  if (inlineMatch) {
    const symbol = inlineMatch[1] as '@' | '#';
    const query = inlineMatch[2] ?? '';
    const start = safeCaret - query.length - 1;
    return symbol === '@'
      ? {
          kind: 'mention',
          symbol: '@',
          start,
          end: safeCaret,
          query,
        }
      : {
          kind: 'hash',
          symbol: '#',
          start,
          end: safeCaret,
          query,
        };
  }

  return null;
}

// ==============================
// `#` 插件开放扩展注册口（Plugin Mention API）
// ==============================

/**
 * 插件通过 `#` 触发器向输入舱提供的单个可插入实体条目。
 */
export interface PluginMentionItem {
  /** 全局唯一引用键（如 `'pr:verdor-142'`、`'plugin:linear-304'`）。 */
  readonly key: string;
  /** 行内芯片与候选列表显示名称。 */
  readonly label: string;
  /** 来源插件 ID 或名称（如 `'github-plugin'`、`'linear-plugin'`）。 */
  readonly pluginId: string;
  /** 实体简要说明。 */
  readonly note?: string;
  /** 芯片视觉配色（默认 `'plugin'`）。 */
  readonly tone?: InlineLabelTone;
  /** 前导图标键名（`'git-pull-request' | 'git-merge' | 'git-pull-request-closed' | 'git-pull-request-draft' | 'circle-dot' | 'layers' | 'puzzle' | 'globe'` 等）。 */
  readonly leadingIcon?: string;
  /** 可选前导图标状态语义色（优先于 `badgeText` 推断）。 */
  readonly leadingIconTone?: InlineLabelIconTone;
  /** 可选候选浮层辅助状态文案（不再作为行内胶囊尾部嵌套 Badge 渲染，仅用于旧来源语义色推断）。 */
  readonly badgeText?: string;
  /** 可选关联外部 URL（用于点击跳转或 HoverCard 预览）。 */
  readonly url?: string;
}

/**
 * 插件开放扩展检索提供方契约（供外部插件动态注册 `#` 实体源）。
 */
export interface PluginMentionProvider {
  /** 提供方唯一插件标识。 */
  readonly pluginId: string;
  /** 面向 UI 的插件显示名称。 */
  readonly displayName: string;
  /** 根据 `#` 后输入关键词同步或异步检索匹配实体。 */
  readonly search: (
    query: string,
    context?: { readonly workspaceRoot?: string; readonly sessionId?: string | null },
  ) => Promise<readonly PluginMentionItem[]> | readonly PluginMentionItem[];
}

const pluginMentionRegistry = new Map<string, PluginMentionProvider>();

/**
 * 向输入舱 `#` 触发器注册一个插件实体检索提供方，返回注销清理函数。
 */
export function registerPluginMentionProvider(provider: PluginMentionProvider): () => void {
  const id = provider.pluginId.trim();
  if (!id) return () => {};
  pluginMentionRegistry.set(id, provider);
  return () => {
    if (pluginMentionRegistry.get(id) === provider) {
      pluginMentionRegistry.delete(id);
    }
  };
}

/**
 * 获取当前已注册的全部插件实体检索提供方快照。
 */
export function getRegisteredPluginMentionProviders(): readonly PluginMentionProvider[] {
  return Array.from(pluginMentionRegistry.values());
}

/**
 * 清空插件实体检索注册表（仅供单测隔离环境使用）。
 */
export function clearPluginMentionProvidersForTests(): void {
  pluginMentionRegistry.clear();
}

/**
 * 并行查询所有已注册的 `#` 插件实体源并合并去重（单个插件抛错不阻塞其余结果）。
 */
export async function queryPluginMentionItems(
  query: string,
  options: {
    readonly workspaceRoot?: string;
    readonly sessionId?: string | null;
    readonly extraItems?: readonly PluginMentionItem[];
  } = {},
): Promise<PluginMentionItem[]> {
  const normalizedQuery = query.trim().toLowerCase();
  const providers = getRegisteredPluginMentionProviders();

  const settled = await Promise.allSettled(
    providers.map((provider) =>
      Promise.resolve().then(() =>
        provider.search(query, {
          workspaceRoot: options.workspaceRoot,
          sessionId: options.sessionId,
        }),
      ),
    ),
  );

  const merged: PluginMentionItem[] = [];
  const seenKeys = new Set<string>();

  const pushIfMatch = (item: PluginMentionItem) => {
    if (!item.key || seenKeys.has(item.key)) return;
    if (normalizedQuery) {
      const hay = `${item.label} ${item.pluginId} ${item.note ?? ''} ${item.key}`.toLowerCase();
      if (!hay.includes(normalizedQuery)) return;
    }
    seenKeys.add(item.key);
    merged.push(item);
  };

  for (const res of settled) {
    if (res.status === 'fulfilled' && Array.isArray(res.value)) {
      for (const item of res.value) {
        pushIfMatch(item);
      }
    }
  }

  for (const extra of options.extraItems ?? []) {
    pushIfMatch(extra);
  }

  return merged;
}

// ==============================
// 行内芯片序列化与三段式 Label 描述符
// ==============================

/**
 * 行内引用标记正则：匹配 `{{ref:<targetKey>}}` 或 `{{ref:<targetKey>|<displayName>}}`。
 */
export const INLINE_REF_TOKEN_REGEX = /\{\{ref:([^}|]+)(?:\|([^}]+))?\}\}/g;

/**
 * 可解析的行内富文本片段（普通纯文本、换行或原子行内芯片）。
 */
export type ParsedMarkupSegment =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'newline' }
  | { readonly type: 'chip'; readonly targetKey: string; readonly displayName?: string };

const IMAGE_EXTENSION_REGEX = /\.(?:png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i;

const KNOWN_FILE_EXTENSION_REGEX =
  /\.(?:tsx?|jsx?|mjs|cjs|mts|cts|go|rs|py|pyi|java|kt|kts|swift|c|cc|cpp|cxx|h|hh|hpp|cs|rb|php|dart|vue|svelte|astro|html?|css|scss|sass|less|styl|json|jsonc|json5|ya?ml|toml|xml|svg|mdx?|txt|csv|tsv|sql|sh|zsh|bash|fish|ps1|bat|cmd|proto|graphql|gql|prisma|env|ini|conf|cfg|properties|lock|sum|mod|gradle|cmake|mk|png|jpe?g|gif|webp|bmp|ico|avif|pdf|wasm|log)$/i;

const KNOWN_EXTENSIONLESS_FILENAMES = new Set([
  'dockerfile',
  'makefile',
  'justfile',
  'procfile',
  'jenkinsfile',
  'license',
  'changelog',
  'readme',
  'codeowners',
  'authors',
  'notice',
  'gemfile',
  'rakefile',
  'podfile',
  'brewfile',
]);

const TRAILING_MENTION_PUNCTUATION_REGEX = /[.,;:!?，。；：！？、)）\]】》>'"`]+$/;
const EXPLICIT_SKILL_NAMESPACE_REGEX = /^skill:([A-Za-z0-9][A-Za-z0-9._:-]{0,79})$/i;
const VALID_SKILL_TOKEN_REGEX = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;

/**
 * 规范化技能名称并构造行内芯片目标键（如 `git-commit` → `skill:git-commit`；
 * Pi 引擎原生命名空间命令 `skill:git-commit` → `skill:skill:git-commit`，保证提交还原时无损保留精确调用串）。
 */
export function buildSkillRefTargetKey(commandName: string): string {
  const clean = commandName.trim().replace(/^\/+/, '');
  if (!clean) return '';
  return `skill:${clean}`;
}

/**
 * 解析 `skill:...` 芯片目标键，拆出「发往后端/引擎的精确调用命令」与「面向 UI 展示的纯净技能名」。
 *
 * @remarks
 * - `'skill:git-commit'` → `{ invokeCommand: 'git-commit', skillName: 'git-commit' }`；
 * - `'skill:skill:git-commit'`（Pi 原生命名空间）→ `{ invokeCommand: 'skill:git-commit', skillName: 'git-commit' }`；
 * - UI 胶囊统一展示纯净 `skillName`（如 `git-commit`），避免暴露命令前缀；
 * - 提交时 {@link markupToPlainPrompt} 无损还原为 `/${invokeCommand}`（如 `/git-commit` 或 `/skill:git-commit`）。
 */
export function parseSkillRefTargetKey(targetKey: string): {
  readonly invokeCommand: string;
  readonly skillName: string;
} {
  const trimmed = targetKey.trim();
  const body = (trimmed.toLowerCase().startsWith('skill:') ? trimmed.slice(6) : trimmed)
    .trim()
    .replace(/^\/+/, '');
  if (!body) {
    return { invokeCommand: '', skillName: '' };
  }
  const nsMatch = EXPLICIT_SKILL_NAMESPACE_REGEX.exec(body);
  if (nsMatch) {
    return {
      invokeCommand: body,
      skillName: nsMatch[1]!,
    };
  }
  return {
    invokeCommand: body,
    skillName: body,
  };
}

/**
 * 汇聚当前工作区技能目录与引擎动态斜杠命令中的全部已知技能名称（归一化为小写纯名称集合）。
 */
export function collectKnownSkillNames(
  skills?: readonly { readonly name?: string }[] | null,
  slashCommands?: readonly {
    readonly name?: string;
    readonly source?: string;
    readonly sourceGroup?: string;
  }[] | null,
): ReadonlySet<string> {
  const names = new Set<string>();
  const addName = (raw: string | undefined) => {
    const clean = (raw ?? '').trim().replace(/^\/+/, '');
    if (!clean) return;
    const nsMatch = EXPLICIT_SKILL_NAMESPACE_REGEX.exec(clean);
    const shortName = nsMatch ? nsMatch[1]! : clean;
    if (shortName && !shortName.includes('/') && !shortName.includes('\\')) {
      names.add(shortName.toLowerCase());
    }
  };

  for (const skill of skills ?? []) {
    addName(skill?.name);
  }
  for (const cmd of slashCommands ?? []) {
    const src = (cmd?.sourceGroup ?? cmd?.source ?? '').trim().toLowerCase();
    if (src === 'skill') {
      addName(cmd?.name);
    }
  }
  return names;
}

/**
 * 判断不含前导 `/` 的候选词元是否为合法的 Skill 引用，返回规范芯片键与纯净展示名。
 *
 * @remarks
 * - 显式 `/skill:<name>` 命名空间始终可识别（兼容列表加载中与历史回放）；
 * - 常规 `/<name>` 仅当命中 `knownSkillNames` 时识别，严禁误伤 `/compact`、`/undo` 等系统命令或路径。
 */
export function resolveSlashSkillTarget(
  rawToken: string,
  knownSkillNames?: ReadonlySet<string>,
): {
  readonly targetKey: string;
  readonly displayName: string;
  readonly invokeCommand: string;
} | null {
  const candidate = rawToken.trim().replace(/^\/+/, '');
  if (!candidate || candidate.length > 96 || /[\s/\\]/.test(candidate)) {
    return null;
  }
  const nsMatch = EXPLICIT_SKILL_NAMESPACE_REGEX.exec(candidate);
  if (nsMatch) {
    const skillName = nsMatch[1]!;
    return {
      targetKey: buildSkillRefTargetKey(candidate),
      displayName: skillName,
      invokeCommand: candidate,
    };
  }
  if (!VALID_SKILL_TOKEN_REGEX.test(candidate)) {
    return null;
  }
  if (!knownSkillNames || knownSkillNames.size === 0) {
    return null;
  }
  if (!knownSkillNames.has(candidate.toLowerCase())) {
    return null;
  }
  return {
    targetKey: buildSkillRefTargetKey(candidate),
    displayName: candidate,
    invokeCommand: candidate,
  };
}

/**
 * 将纯文本中独立出现的已知 `/skill-name` 或显式 `/skill:<name>` 原地绑定为 `{{ref:skill:...}}` 行内芯片标记。
 *
 * @remarks
 * 自动跳过围栏代码块、行内反引号、已有 `{{ref:...}}` 标记、Markdown 链接/图片、HTML 标签及裸 URL，
 * 并校验前后边界避免误伤文件路径（如 `/plan/0107`、`src/git-commit`、`//comment`）。
 */
export function bindPlainSkillRefsToMarkup(
  text: string,
  options: { readonly knownSkillNames?: ReadonlySet<string> } = {},
): string {
  if (!text || !text.includes('/')) return text;

  const knownSkillNames = options.knownSkillNames;
  const protectedRe =
    /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`|\{\{ref:[^}]+\}\}|!?\[[^\]\n]*\]\([^)\n]*\)|<[^>]+>|https?:\/\/[^\s<>)\]]+)/g;

  const parts = text.split(protectedRe);
  return parts
    .map((part, idx) => {
      if (!part || idx % 2 === 1 || !part.includes('/')) return part;
      return part.replace(
        /(^|[\s(（[【「『《，。；：！？、])\/([A-Za-z0-9][A-Za-z0-9._:-]{0,79})(?![A-Za-z0-9._:/\\-])/g,
        (fullMatch, prefix: string, rawToken: string) => {
          const stripped = rawToken.replace(/[.,;:!?]+$/, '');
          const trailingPunct = rawToken.slice(stripped.length);
          const resolved = resolveSlashSkillTarget(stripped, knownSkillNames);
          if (!resolved) return fullMatch;
          return `${prefix}${buildInlineRefToken(resolved.targetKey, resolved.displayName)}${trailingPunct}`;
        },
      );
    })
    .join('');
}

/**
 * 判断不含前导 `@` 的候选路径是否明确指向工作区文件、目录、图片或历史会话，
 * 避免误伤邮箱、`@base-ui/react` 等 npm scope、装饰器或普通 `@用户` 提及。
 */
export function isLikelyFileMentionPath(rawPath: string): boolean {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.length > 320) return false;
  if (/[\s\u0000-\u001F]/.test(trimmed)) return false;
  if (trimmed.includes('://')) return false;
  if (trimmed.startsWith('session:')) {
    return trimmed.slice(8).trim().length > 0;
  }

  const normalized = trimmed.replace(/\\/g, '/');
  if (normalized === '/' || normalized === './' || normalized === '../') return false;
  if (/(?:^|\/)\.\.(?:\/|$)/.test(normalized)) return false;

  // 显式目录路径（以 `/` 结尾，例如 `src/renderer/`、`VerdorDocument/bugs/`）
  if (normalized.endsWith('/')) {
    const body = normalized.replace(/\/+$/, '');
    return body.length > 0 && /[A-Za-z0-9_\u4e00-\u9fff-]/.test(body);
  }

  // 剥离可选行号后缀（支持 `:42`、`:L10-L25`、`:L10–L25`、`:12:4`、`#L10-L25`、`#L10–L25`）
  const basePath = normalized.replace(
    /(?:#L\d+(?:C\d+)?(?:[-–]L?\d+(?:C\d+)?)?|:(?:L?\d+(?:[-–]L?\d+|:\d+)?))$/i,
    '',
  );
  if (!basePath || basePath.endsWith('/')) return false;

  const lastSlash = basePath.lastIndexOf('/');
  const fileName = lastSlash >= 0 ? basePath.slice(lastSlash + 1) : basePath;
  if (!fileName || fileName === '.' || fileName === '..') return false;

  if (KNOWN_FILE_EXTENSION_REGEX.test(fileName)) {
    return true;
  }
  if (KNOWN_EXTENSIONLESS_FILENAMES.has(fileName.toLowerCase())) {
    return true;
  }
  return false;
}

/**
 * 将不含前导 `@` 的引用目标解析为规范三段式芯片键与默认展示名；无法确认为文件/目录/图片/会话时返回 `null`。
 */
export function resolveAtMentionTarget(
  rawPath: string,
  knownMentions?: ReadonlySet<string>,
): { readonly targetKey: string; readonly displayName: string } | null {
  const candidate = rawPath.trim();
  if (!candidate) return null;

  const isKnown = Boolean(knownMentions && knownMentions.has(candidate));
  if (!isKnown && !isLikelyFileMentionPath(candidate)) {
    return null;
  }

  if (candidate.startsWith('session:')) {
    const sid = candidate.slice(8).trim();
    if (!sid) return null;
    return {
      targetKey: `session:${sid}`,
      displayName: tComposer('mention.sessionLabel', { title: sid.slice(0, 12) }),
    };
  }

  if (/[\\/]$/.test(candidate)) {
    const cleaned = candidate.replace(/[\\/]+$/, '');
    return {
      targetKey: `folder:${candidate}`,
      displayName: extractShortFileName(cleaned) || candidate,
    };
  }

  const baseWithoutLine = candidate.replace(
    /(?:#L\d+(?:C\d+)?(?:[-–]L?\d+(?:C\d+)?)?|:(?:L?\d+(?:[-–]L?\d+|:\d+)?))$/i,
    '',
  );
  const isImage = IMAGE_EXTENSION_REGEX.test(baseWithoutLine);
  const hasLineRange = !isImage && Boolean(extractFileLineRangeFromPath(candidate));
  return {
    targetKey: isImage ? `img:${candidate}` : `file:${candidate}`,
    displayName:
      extractShortFileName(hasLineRange ? baseWithoutLine : candidate) || candidate,
  };
}

/**
 * 将正文中的明确 `@文件 / @目录 / @图片 / @session:` 引用原地绑定为 `{{ref:...}}` 行内芯片标记。
 *
 * @remarks
 * 自动跳过围栏代码块、行内反引号代码、已有 `{{ref:...}}` 标记以及 Markdown 链接/图片内部，
 * 且剥离紧贴末尾的中英文句读标点，保证输入态与已发送消息气泡共用同一套解析规则。
 */
export function bindPlainAtMentionsToMarkup(
  text: string,
  options: { readonly knownMentions?: ReadonlySet<string> } = {},
): string {
  if (!text || !text.includes('@')) return text;

  const knownMentions = options.knownMentions;
  const protectedRe =
    /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`|\{\{ref:[^}]+\}\}|!?\[[^\]\n]*\]\([^)\n]*\))/g;

  const parts = text.split(protectedRe);
  return parts
    .map((part, idx) => {
      if (!part || idx % 2 === 1 || !part.includes('@')) return part;
      return part.replace(
        /(?<![A-Za-z0-9_.-])@([^\s@，。；：！？、（）【】《》「」『』“”‘’]+)/g,
        (fullMatch, rawToken: string) => {
          const stripped = rawToken.replace(TRAILING_MENTION_PUNCTUATION_REGEX, '');
          const trailingPunct = rawToken.slice(stripped.length);
          const resolved = resolveAtMentionTarget(stripped, knownMentions);
          if (!resolved) return fullMatch;
          return `${buildInlineRefToken(resolved.targetKey, resolved.displayName)}${trailingPunct}`;
        },
      );
    })
    .join('');
}

/**
 * 构造序列化行内芯片令牌字符串（供 `InlineRichEditor`、`LocalQueueBar` 与用户消息共享）。
 */
export function buildInlineRefToken(targetKey: string, displayName?: string): string {
  const cleanKey = targetKey.trim().replace(/[|}]/g, '');
  const cleanLabel = displayName?.trim().replace(/[}]/g, '');
  if (!cleanLabel || cleanLabel === cleanKey) {
    return `{{ref:${cleanKey}}}`;
  }
  return `{{ref:${cleanKey}|${cleanLabel}}}`;
}

/**
 * 将 `draftMarkup` 解析为有序片段数组（纯文本 / 换行 / 行内芯片），保持原句混排顺序。
 */
export function parseMarkupSegments(markup: string): ParsedMarkupSegment[] {
  if (!markup) return [];
  const segments: ParsedMarkupSegment[] = [];
  const tokenRegex = /(\{\{ref:[^}]+\}\}|\n)/g;
  const parts = markup.split(tokenRegex);

  for (const part of parts) {
    if (!part) continue;
    if (part === '\n') {
      segments.push({ type: 'newline' });
      continue;
    }
    if (part.startsWith('{{ref:') && part.endsWith('}}')) {
      const inner = part.slice(6, -2);
      const pipeIdx = inner.indexOf('|');
      const targetKey = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
      const displayName = pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() : undefined;
      if (targetKey) {
        segments.push({ type: 'chip', targetKey, displayName: displayName || undefined });
      }
      continue;
    }
    segments.push({ type: 'text', text: part });
  }

  return segments;
}

/**
 * 根据 `targetKey` 与可选元数据解析三段式行内 Label 展示契约（对齐 `design/0015 §3` 与 `design/0019 §4.3`）。
 *
 * @remarks
 * - 本地文件（`file:`）、Diff（`diff:`）与本地图片（`img:` / `image:` 或图片后缀）**`trailing` 严格为 `null`**，
 *   绝不附加尾部外跳箭头；
 * - 跨会话（`session:`）保留右上箭头尾标；
 * - 插件实体（`pr:` / `plugin:` / `linear:`）按插件声明保留状态徽标或外跳图标；
 * - 公网链接（`https://` / `http://` / `web:`）保留外跳图标。
 */
export function resolveInlineChipPresentation(
  targetKey: string,
  customLabel?: string,
  pluginMeta?: Pick<PluginMentionItem, 'tone' | 'leadingIcon' | 'leadingIconTone' | 'badgeText'>,
): InlineLabelPresentation {
  const key = targetKey.trim();

  const resolveFileChipLineRange = (rawPath: string, displayName: string): string | undefined => {
    const parsed = extractFileLineRangeFromPath(rawPath);
    if (!parsed) return undefined;
    const formatted = formatFileLineRangeLabel(parsed.startLine, parsed.endLine);
    if (!formatted || hasExplicitLineRangeInText(displayName, parsed.startLine)) {
      return undefined;
    }
    return formatted;
  };

  if (key.startsWith('diff:')) {
    const rawPath = key.slice(5);
    const displayName = customLabel?.trim() || extractShortFileName(rawPath) || key;
    const lineRange = resolveFileChipLineRange(rawPath, displayName);
    return {
      kind: 'diff',
      leadingIcon: 'diff',
      displayName,
      ...(lineRange ? { lineRange } : {}),
      trailing: null,
      tone: 'file',
      targetKey: key,
    };
  }

  if (key.startsWith('img:') || key.startsWith('image:')) {
    const rawPath = key.replace(/^images?:/, '').replace(/^img:/, '');
    return {
      kind: 'image',
      leadingIcon: 'image',
      displayName: customLabel?.trim() || extractShortFileName(rawPath) || key,
      trailing: null,
      tone: 'image',
      targetKey: key,
    };
  }

  if (key.startsWith('folder:') || key.startsWith('dir:')) {
    const rawPath = key.startsWith('folder:') ? key.slice(7) : key.slice(4);
    const cleaned = rawPath.replace(/[\\/]+$/, '') || rawPath;
    return {
      kind: 'folder',
      leadingIcon: 'folder',
      displayName: customLabel?.trim() || extractShortFileName(cleaned) || key,
      trailing: null,
      tone: 'folder',
      targetKey: key,
    };
  }

  if (key.startsWith('file:')) {
    const rawPath = key.slice(5);
    if (/[\\/]$/.test(rawPath)) {
      const cleaned = rawPath.replace(/[\\/]+$/, '') || rawPath;
      return {
        kind: 'folder',
        leadingIcon: 'folder',
        displayName: customLabel?.trim() || extractShortFileName(cleaned) || key,
        trailing: null,
        tone: 'folder',
        targetKey: key,
      };
    }
    const baseWithoutLine = rawPath.replace(/(?:#L\d+(?:C\d+)?(?:[-–]L?\d+(?:C\d+)?)?|:(?:L?\d+(?:[-–]L?\d+|:\d+)?))$/i, '');
    const isImage = IMAGE_EXTENSION_REGEX.test(baseWithoutLine);
    const displayName = customLabel?.trim() || extractShortFileName(rawPath) || key;
    const lineRange = isImage ? undefined : resolveFileChipLineRange(rawPath, displayName);
    return {
      kind: isImage ? 'image' : 'file',
      leadingIcon: isImage ? 'image' : 'file',
      displayName,
      ...(lineRange ? { lineRange } : {}),
      trailing: null,
      tone: isImage ? 'image' : 'file',
      targetKey: key,
    };
  }

  if (key.startsWith('session:')) {
    const sid = key.slice(8);
    return {
      kind: 'session',
      leadingIcon: 'session',
      displayName: customLabel?.trim() || tComposer('mention.sessionLabel', { title: sid.slice(0, 12) }),
      trailing: { kind: 'icon', icon: 'arrow-up-right' },
      tone: 'session',
      targetKey: key,
    };
  }

  if (key.startsWith('shell:')) {
    const taskId = key.slice(6).trim();
    return {
      kind: 'shell',
      leadingIcon: 'square-terminal',
      displayName: customLabel?.trim() || tComposer('quickShell.shellRefChipLabel') || taskId,
      trailing: null,
      tone: 'session',
      targetKey: key,
    };
  }

  if (key.startsWith('skill:')) {
    const parsedSkill = parseSkillRefTargetKey(key);
    const cleanedCustomLabel = customLabel
      ? parseSkillRefTargetKey(customLabel.trim().replace(/^\/+/, '')).skillName
      : '';
    return {
      kind: 'skill',
      leadingIcon: 'sparkles',
      displayName: cleanedCustomLabel || parsedSkill.skillName || key,
      trailing: null,
      tone: 'skill',
      targetKey: key,
    };
  }

  const isStructuredPluginEntityKey =
    key.startsWith('pr:') ||
    key.startsWith('issue:') ||
    key.startsWith('commit:') ||
    key.startsWith('run:') ||
    key.startsWith('stack:') ||
    key.startsWith('plugin:') ||
    key.startsWith('linear:');
  if (isStructuredPluginEntityKey || pluginMeta) {
    const tone: InlineLabelTone =
      pluginMeta?.tone ?? (key.includes('linear') ? 'plugin-indigo' : 'plugin');
    const rawIcon =
      pluginMeta?.leadingIcon ??
      (key.startsWith('pr:')
        ? 'git-pull-request'
        : key.startsWith('issue:')
          ? 'circle-dot'
          : key.startsWith('commit:')
            ? 'git-commit-horizontal'
            : key.startsWith('run:')
              ? 'play'
              : key.startsWith('stack:') || key.includes('linear')
                ? 'layers'
                : 'puzzle');
    const derived = resolvePluginLeadingIconState({
      badge: pluginMeta?.badgeText
        ? { text: pluginMeta.badgeText, tone: 'default', icon: rawIcon }
        : undefined,
      fallbackIcon: rawIcon,
    });
    const leadingIconTone = pluginMeta?.leadingIconTone ?? derived.leadingIconTone;
    // 禁止 Label 嵌套 Label：输入舱插件芯片统一以彩色状态图标表达，严禁追加嵌套文字 Badge
    return {
      kind: 'plugin',
      leadingIcon: derived.leadingIcon,
      ...(leadingIconTone ? { leadingIconTone } : {}),
      displayName:
        customLabel?.trim() || key.replace(/^(?:pr|issue|commit|run|stack|plugin|linear):/, ''),
      trailing: null,
      tone,
      targetKey: key,
    };
  }

  if (/^https?:\/\//i.test(key) || key.startsWith('web:')) {
    return {
      kind: 'link',
      leadingIcon: 'globe',
      displayName: customLabel?.trim() || key.replace(/^web:/, ''),
      trailing: { kind: 'icon', icon: 'external-link' },
      tone: 'link',
      targetKey: key,
    };
  }

  // 未带协议前缀的普通工作区相对路径：按本地文件夹、文件或图片处理，不附尾标。
  if (/[\\/]$/.test(key)) {
    const cleaned = key.replace(/[\\/]+$/, '') || key;
    return {
      kind: 'folder',
      leadingIcon: 'folder',
      displayName: customLabel?.trim() || extractShortFileName(cleaned) || key,
      trailing: null,
      tone: 'folder',
      targetKey: key,
    };
  }
  const baseWithoutLine = key.replace(/(?:#L\d+(?:C\d+)?(?:[-–]L?\d+(?:C\d+)?)?|:(?:L?\d+(?:[-–]L?\d+|:\d+)?))$/i, '');
  const isImage = IMAGE_EXTENSION_REGEX.test(baseWithoutLine);
  const kind: InlineLabelKind = isImage ? 'image' : 'file';
  const displayName = customLabel?.trim() || extractShortFileName(key) || key;
  const lineRange = isImage ? undefined : resolveFileChipLineRange(key, displayName);
  return {
    kind,
    leadingIcon: isImage ? 'image' : 'file',
    displayName,
    ...(lineRange ? { lineRange } : {}),
    trailing: null,
    tone: isImage ? 'image' : 'file',
    targetKey: key,
  };
}

/**
 * 将含 `{{ref:...}}` 芯片标记的草稿转为发送给 Daemon 的纯文本提示词（严格保留原句顺序）。
 */
export function markupToPlainPrompt(markup: string): string {
  if (!markup) return '';
  return markup.replace(INLINE_REF_TOKEN_REGEX, (fullMatch, rawKey: string, rawLabel?: string) => {
    const key = rawKey.trim();
    const label = rawLabel?.trim();
    // P0-15：保留 `{{ref:shell:<task_id>|<label>}}` 原样透传至 Daemon，绝不改写为 `@shell:...` 污染文件引用。
    if (key.startsWith('shell:')) return fullMatch;
    if (key.startsWith('skill:')) {
      const parsedSkill = parseSkillRefTargetKey(key);
      return parsedSkill.invokeCommand ? `/${parsedSkill.invokeCommand}` : fullMatch;
    }
    if (key.startsWith('folder:')) return `@${key.slice(7)}`;
    if (key.startsWith('dir:')) return `@${key.slice(4)}`;
    if (key.startsWith('file:')) return `@${key.slice(5)}`;
    if (key.startsWith('diff:')) return `@${key.slice(5)}`;
    if (key.startsWith('img:')) return `@${key.slice(4)}`;
    if (key.startsWith('image:')) return `@${key.slice(6)}`;
    if (key.startsWith('session:')) return `@${key}`;
    if (
      key.startsWith('pr:') ||
      key.startsWith('issue:') ||
      key.startsWith('commit:') ||
      key.startsWith('run:') ||
      key.startsWith('stack:') ||
      key.startsWith('plugin:') ||
      key.startsWith('linear:')
    ) {
      const stripped = key.replace(/^(?:pr|issue|commit|run|stack|plugin|linear):/, '');
      if (label) {
        if (label.startsWith('#') || label.startsWith('@')) return label;
        return key.startsWith('commit:') ? `@${label}` : `#${label}`;
      }
      return key.startsWith('commit:') ? `@${stripped}` : `#${stripped}`;
    }
    if (key.startsWith('web:')) return label || key.slice(4);
    if (/^https?:\/\//i.test(key)) return label ? `[${label}](${key})` : key;
    return `@${key}`;
  });
}

/**
 * 从 `draftMarkup` 中抽取全部去重后的文件路径与引用标识（同时兼容行内芯片与纯文本 `@path`）。
 */
export function extractMentionsFromMarkup(markup: string): string[] {
  const found = new Set<string>();
  if (!markup) return [];

  for (const seg of parseMarkupSegments(markup)) {
    if (seg.type !== 'chip') continue;
    const key = seg.targetKey;
    if (key.startsWith('folder:')) {
      const p = key.slice(7).trim();
      if (p) found.add(p);
    } else if (key.startsWith('dir:')) {
      const p = key.slice(4).trim();
      if (p) found.add(p);
    } else if (key.startsWith('file:')) {
      const p = key.slice(5).trim();
      if (p) found.add(p);
    } else if (key.startsWith('diff:')) {
      const p = key.slice(5).trim();
      if (p) found.add(p);
    } else if (key.startsWith('img:')) {
      const p = key.slice(4).trim();
      if (p) found.add(p);
    } else if (key.startsWith('image:')) {
      const p = key.slice(6).trim();
      if (p) found.add(p);
    } else if (key.startsWith('session:')) {
      found.add(key);
    } else if (key.startsWith('shell:') || key.startsWith('skill:')) {
      // 快捷终端输出引用与技能指令芯片均不计入工作区文件 mentions。
      continue;
    }
  }

  // 剥离 `{{ref:shell:...}}` 再扫描纯文本 `@mention`，避免命令标签中的 `git@github.com` / `@scope/pkg` 误入 mentions。
  const plainPromptWithoutShellRefs = markupToPlainPrompt(markup).replace(
    /\{\{ref:shell:[^}]+\}\}/g,
    ' ',
  );
  for (const plainMention of extractMentionsFromPrompt(plainPromptWithoutShellRefs)) {
    if (plainMention.startsWith('shell:')) continue;
    found.add(plainMention);
  }

  return Array.from(found);
}

/**
 * 从用户输入的提示词文本中抽取全部显式 `@path` 文件引用并去重。
 *
 * @param text - 待发送的提示词正文
 * @returns 去重后的引用路径列表（不含前导 `@`）
 */
export function extractMentionsFromPrompt(text: string): string[] {
  const found = new Set<string>();
  const regex = /(?:^|\s)@([^\s@]+)/g;
  let match: RegExpExecArray | null = regex.exec(text);
  while (match) {
    const candidate = match[1]?.trim();
    if (candidate) {
      found.add(candidate);
    }
    match = regex.exec(text);
  }
  return Array.from(found);
}

/**
 * 将 Proto 返回的数值或字符串形式 `HarnessKind` 规范化为品牌图标组件可识别的枚举字符串。
 *
 * @param kind - Harness 类型枚举（字符串、数值枚举或 `undefined`）
 * @returns 对应的 {@link HarnessIconKind} 字符串标识符
 */
export function toHarnessIconKind(kind: HarnessKind | string | undefined): HarnessIconKind {
  if (typeof kind === 'string') return kind;
  switch (kind) {
    case 1:
      return 'HARNESS_KIND_BAMBOO';
    case 2:
      return 'HARNESS_KIND_ACP';
    case 3:
      return 'HARNESS_KIND_ANTIGRAVITY';
    case 4:
      return 'HARNESS_KIND_PI';
    case 5:
      return 'HARNESS_KIND_CLAUDE_CODE';
    case 6:
      return 'HARNESS_KIND_CODEX';
    default:
      return 'HARNESS_KIND_UNSPECIFIED';
  }
}

/**
 * {@link parseSlashCommandInput} 的可选解析上下文。
 */
export interface ParseSlashCommandOptions {
  /**
   * 可选的已注册权威斜杠命令名称集合（允许带或不带前导 `/`）。
   *
   * @remarks
   * 默认情况下，凡在首段命令名中包含额外 `/` 的文本（例如 `/home/user/Downloads/example.log`、
   * `/api/v1/users`）一律视作文件系统绝对路径或路由路径而拒绝解析；
   * 若存在确实包含 `/` 的显式已注册命令，仅在精确命中本集合时予以放行。
   */
  readonly registeredCommandNames?: readonly string[];
}

/**
 * 解析以 `/` 开头的斜杠命令输入文本，拆分为命令名与空白分隔的参数数组。
 *
 * @remarks
 * 严格排除绝对路径、双斜杠前缀（`//...`）、`/` 后紧跟空白（`/ path`）及 Windows 路径分隔符 `\`，
 * 避免 Unix 绝对路径（如 `/home/user/Downloads/example.log`）或普通路由文本被误判为斜杠命令（BUG 0182）。
 * 同时完整兼容命名空间命令语法（如 `/skill:name`、`plugin:cmd`）以及显式注册的特殊命令。
 *
 * @param raw - 输入框文本
 * @param options - 可选注册表白名单参数 {@link ParseSlashCommandOptions}
 * @returns 若属于合法非空斜杠命令形态则返回 `{ name, args, rawArgs }`，否则返回 `null`
 */
export function parseSlashCommandInput(
  raw: string,
  options?: ParseSlashCommandOptions,
): { name: string; args: string[]; rawArgs: string } | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
  const body = trimmed.slice(1);
  // `/` 单独出现或紧跟空白（如 `/ foo`）属于普通文本，绝非斜杠命令。
  if (!body || /^\s/.test(body)) return null;

  const firstSpaceIdx = body.search(/\s/);
  const name = firstSpaceIdx < 0 ? body : body.slice(0, firstSpaceIdx);
  if (!name) return null;

  if (name.includes('\\')) return null;
  if (name.includes('/')) {
    const normalizedName = name.toLowerCase();
    const isExplicitlyRegistered = (options?.registeredCommandNames ?? []).some(
      (entry) => entry.trim().replace(/^\/+/, '').toLowerCase() === normalizedName,
    );
    if (!isExplicitlyRegistered) return null;
  }

  if (firstSpaceIdx < 0) {
    return { name, args: [], rawArgs: '' };
  }
  // 保留命令名后单个分隔空白之外的原始参数尾串（保留多行与内部连续空白），同时保持兼容 args 分词数组。
  const afterName = body.slice(firstSpaceIdx + 1);
  const args = afterName.trim() ? afterName.trim().split(/\s+/) : [];
  return { name, args, rawArgs: afterName };
}

/**
 * 将已挂载的代码摘录、审阅批注、浏览器标注与扩展引用注入最终提交提示词头部，并构造去重 `mentions` 合并器。
 *
 * @param trimmedPrompt - 去除首尾空白后的用户输入正文（整文件 `@` 引用已随行内芯片直接位于正文中）
 * @param quotes - 当前附着于输入区顶部的结构化/摘录引用条目列表
 * @returns 包含拼接后 `finalPrompt` 与文件路径合并函数 `mergeMentions` 的结果对象
 */
export function buildPromptWithQuotes(
  trimmedPrompt: string,
  quotes: readonly ComposerQuote[],
): {
  finalPrompt: string;
  mergeMentions: (base: string[]) => string[];
} {
  const quotePrefix =
    quotes.length > 0
      ? `${quotes
          .map((q) => {
            if (q.kind === 'browser_annotation') {
              const styleLines = q.computedStyles
                ? Object.entries(q.computedStyles)
                    .map(([k, v]) => `${k}: ${v}`)
                    .join('; ')
                : '';
              const lines = [
                tComposer('promptContext.webAnnotationHeader'),
                tComposer('promptContext.webAnnotationPage', {
                  page: q.title ? `${q.title} (${q.url})` : q.url,
                }),
                tComposer('promptContext.webAnnotationSelector', { selector: q.selector }),
                ...(q.role || q.accessibleName
                  ? [
                      tComposer('promptContext.webAnnotationRole', {
                        role: [q.role, q.accessibleName].filter(Boolean).join(' · '),
                      }),
                    ]
                  : []),
                ...(q.textPreview
                  ? [tComposer('promptContext.webAnnotationText', { text: q.textPreview })]
                  : []),
                ...(styleLines
                  ? [tComposer('promptContext.webAnnotationStyles', { styles: styleLines })]
                  : []),
                ...(q.note.trim()
                  ? [tComposer('promptContext.webAnnotationNote', { note: q.note.trim() })]
                  : []),
              ];
              return lines.join('\n');
            }
            if (q.kind === 'plugin_mention') {
              if (q.status !== 'ready') return '';
              const contextBody = (q.resolvedContext || q.previewMarkdown || '').trim();
              if (!contextBody) return '';
              const header = tComposer('promptContext.pluginMentionHeader', {
                plugin: q.pluginDisplayName || q.pluginId,
                title: q.title || q.label,
              });
              return `${header}\n${contextBody}`;
            }
            if (isReviewCommentsQuote(q)) {
              return (q.snippet ?? '').trim();
            }
            const loc =
              q.startLine !== undefined
                ? `${q.filePath}:L${q.startLine}${q.endLine && q.endLine !== q.startLine ? `-${q.endLine}` : ''}`
                : q.filePath;
            return q.snippet ? `> [${loc}]\n\`\`\`\n${q.snippet}\n\`\`\`` : `@${loc}`;
          })
          .filter(Boolean)
          .join('\n\n')}\n\n`
      : '';

  const finalPrompt = `${quotePrefix}${trimmedPrompt}`.trim();
  const mergeMentions = (base: string[]): string[] => {
    const merged = new Set(base);
    for (const q of quotes) {
      if (q.kind === 'browser_annotation' || q.kind === 'plugin_mention') continue;
      if (isReviewCommentsQuote(q) && q.reviewItems && q.reviewItems.length > 0) {
        const workspaceOnlyItems = q.reviewItems.filter((item) => !isArtifactReviewComment(item));
        for (const p of collectReviewCommentMentionPaths(workspaceOnlyItems)) {
          merged.add(p);
        }
        continue;
      }
      if (
        q.filePath &&
        !/^[a-z][a-z0-9+.-]*:\/\//i.test(q.filePath.trim()) &&
        !/^(?:[A-Za-z0-9._-]+:)?art_[0-9A-HJKMNP-TV-Z]{6,}$/i.test(q.filePath.trim())
      ) {
        merged.add(q.filePath);
      }
    }
    return Array.from(merged);
  };

  return { finalPrompt, mergeMentions };
}

/**
 * 从当前待提交输入舱引用芯片列表中提取全部仍在发送队列中的持久化统一评论 `threadId`（去重保序）。
 *
 * @remarks
 * 严格遵循 `design/0071` 两段式发送时序：若用户在输入舱中删除了某条审阅芯片，其 `threadId`
 * 不会出现在本函数返回值中，从而保持 `sent_unix_ms === 0`（待发送态）。
 */
export function collectReviewThreadIdsFromQuotes(quotes: readonly ComposerQuote[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const quote of quotes) {
    if (!isReviewCommentsQuote(quote) || !quote.reviewItems?.length) continue;
    for (const item of quote.reviewItems) {
      const tid = item.threadId?.trim();
      if (tid && !seen.has(tid)) {
        seen.add(tid);
        out.push(tid);
      }
    }
  }
  return out;
}

/**
 * 在输入舱正式提交回合成功并获服务端确认后，按本次实际发出的引用芯片批量标记统一评论线程已发送。
 *
 * @remarks
 * 仅在回合提交成功分支调用，绝不在「发给对话框」阶段或提交失败/拒单时提前调用。
 */
export async function markSubmittedReviewCommentsSent(
  quotes: readonly ComposerQuote[],
  sessionId: string | null | undefined,
): Promise<string[]> {
  const cleanSessionId = (sessionId ?? '').trim();
  const threadIds = collectReviewThreadIdsFromQuotes(quotes);
  if (!cleanSessionId || threadIds.length === 0) {
    return [];
  }
  try {
    await useArtifactStore.getState().markCommentsSent({
      threadIds,
      sessionId: cleanSessionId,
    });
  } catch {
    // 已接受的回合不因评论标记瞬态失败回滚，后续通知流与下一次刷新可自愈对齐
  }
  return threadIds;
}

// ==============================
// 私有辅助函数
// ==============================

function extractShortFileName(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, '/').replace(/\/+$/, '');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}
