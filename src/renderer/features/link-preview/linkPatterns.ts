import {
  LINK_CARD_LIMITS,
  type LinkCardData,
  type PluginInfoDto,
  type PluginLinkPatternRule,
} from '@shared/types/index';

// ==============================
// 导出插件匹配契约与内部类型
// ==============================

/**
 * 链接命中声明式插件 URL 规则后的结构化提取结果。
 */
export interface PluginLinkMatch {
  /** 命中的规则所属插件 ID。 */
  readonly pluginId: string;
  /** 规则自身唯一标识。 */
  readonly ruleId: string;
  /** 实际匹配成功的 URL 模板串（如 `https://linear.app/{team}/issue/{issueId}`）。 */
  readonly pattern: string;
  /** 从模板 `{param}` 占位符中安全解码提取的参数键值对。 */
  readonly params: Readonly<Record<string, string>>;
  /** 可选图标名称提示。 */
  readonly icon?: string;
  /** 可选直开右侧插件视图的 `viewId` 插值模板（`design/0078`）。 */
  readonly openViewIdTemplate?: string;
  /** 可选直开右侧插件时是否立即展开宽屏 Sheet（`design/0078`）。 */
  readonly openSheet?: boolean;
}

// 已编译插件 URL 模板的内部正则缓存条目
interface CompiledPluginPattern {
  readonly regex: RegExp;             // 预编译的不含灾难性回溯的匹配正则
  readonly paramNames: readonly string[]; // 按捕获组顺序记录的占位符参数名
}

// ==============================
// 私有常量、模式缓存与解码辅助
// ==============================

const STREAMDOWN_INCOMPLETE_PREFIX = 'streamdown:'; // Streamdown 流式未闭合链接协议前缀
const MAX_PLUGIN_PATTERN_LEN = 512;                 // 插件模式模板最大字符长度上限
const MAX_PLUGIN_PATTERN_PARAMS = 12;               // 单个模板允许提取的最大占位符数量

const compiledPatternCache = new Map<string, CompiledPluginPattern | null>();

function escapeRegexLiteral(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 安全执行 `decodeURIComponent`，遇到非法百分号编码序列时原样回退而不抛错。
 *
 * @internal
 * @param value - 待解码的原始 URI 片段
 * @returns 解码后的字符串，或解码失败时的原始输入
 */
export function safeDecodeUriComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

// ==============================
// 导出流式保护、URL 规范化与插件模式匹配
// ==============================

/**
 * `[Renderer]` 判断链接是否为 Streamdown 标记的流式未闭合链接或空链接。
 *
 * @remarks
 * 当返回 `true` 时，渲染层**必须**跳过全部 `PreviewLink` RPC 与 HoverCard 挂载，
 * 仅渲染静态文本链接占位（零 RPC 保护）。
 *
 * @param href - 原始 `href` 属性值
 * @returns 为空、纯空白或以 `streamdown:` 开头时返回 `true`
 */
export function isIncompleteStreamdownHref(href: string | undefined | null): boolean {
  if (!href) return true;
  const trimmed = href.trim();
  if (!trimmed) return true;
  return (
    trimmed === 'streamdown:incomplete-link' ||
    trimmed.toLowerCase().startsWith(STREAMDOWN_INCOMPLETE_PREFIX)
  );
}

/**
 * 剥离 URL 末尾的 `#fragment` 锚点片段，同时完整保留协议、路径与查询参数。
 *
 * @param rawUrl - 原始 URL 字符串
 * @returns 去除首尾空白并截去 `#` 及后续内容后的规范化字符串
 */
export function stripUrlFragment(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  const hashIdx = trimmed.indexOf('#');
  return hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
}

/**
 * 将包含 `{param}` 占位符与 `*` 通配符的声明式插件 URL 模板编译为有界正则。
 *
 * @remarks
 * 纯前端数据编译，绝不唤醒任何插件进程，并通过模块级 `Map` 缓存编译结果：
 * - `{param}` 编译为非斜杠/查询/锚点字符捕获组 `([^/?#]+)`；
 * - `*` 编译为非查询/锚点字符匹配 `[^?#]*`；
 * - 模板超长（> 512 字符）或参数超过 12 个时拒绝编译并返回 `null`。
 *
 * @param pattern - 声明式 URL 匹配模板
 * @returns 编译后的内部匹配结构，模板为空或非法时返回 `null`
 */
export function compilePluginPattern(pattern: string): CompiledPluginPattern | null {
  const trimmed = pattern.trim();
  if (!trimmed || trimmed.length > MAX_PLUGIN_PATTERN_LEN) {
    return null;
  }

  const cached = compiledPatternCache.get(trimmed);
  if (cached !== undefined) {
    return cached;
  }

  const paramNames: string[] = [];
  const tokenRegex = /\{([A-Za-z_][A-Za-z0-9_-]{0,31})\}|\*/g;
  let source = '^';
  let lastIndex = 0;
  let match: RegExpExecArray | null = tokenRegex.exec(trimmed);

  while (match) {
    if (match.index > lastIndex) {
      source += escapeRegexLiteral(trimmed.slice(lastIndex, match.index));
    }
    if (match[0] === '*') {
      source += '[^?#]*';
    } else if (match[1]) {
      if (paramNames.length >= MAX_PLUGIN_PATTERN_PARAMS) {
        compiledPatternCache.set(trimmed, null);
        return null;
      }
      paramNames.push(match[1]);
      source += '([^/?#]+)';
    }
    lastIndex = match.index + match[0].length;
    match = tokenRegex.exec(trimmed);
  }

  if (lastIndex < trimmed.length) {
    source += escapeRegexLiteral(trimmed.slice(lastIndex));
  }

  // 允许匹配 URL 末尾附带可选斜杠、查询参数或 hash 锚点
  source += '(?:\\/)?(?:[?#].*)?$';

  try {
    const compiled: CompiledPluginPattern = {
      regex: new RegExp(source, 'i'),
      paramNames,
    };
    compiledPatternCache.set(trimmed, compiled);
    return compiled;
  } catch {
    compiledPatternCache.set(trimmed, null);
    return null;
  }
}

/**
 * 纯基于已同步的声明式 {@link PluginLinkPatternRule} 清单匹配链接并提取参数。
 *
 * @remarks
 * 全程纯数据运算，不触发插件唤醒或 IPC 通信；按规则数组顺序返回首个命中的规则与参数映射。
 *
 * @param href - 待匹配的链接地址
 * @param rules - 可选插件 URL 匹配规则列表
 * @returns 命中结果 {@link PluginLinkMatch}；未传入规则、URL 超长或均未命中时返回 `null`
 */
export function matchPluginLinkRules(
  href: string,
  rules: readonly PluginLinkPatternRule[] | undefined,
): PluginLinkMatch | null {
  if (!rules || rules.length === 0) return null;
  const trimmed = href.trim();
  if (!trimmed || trimmed.length > LINK_CARD_LIMITS.urlMaxLen) return null;

  for (const rule of rules) {
    if (!rule.pluginId || !Array.isArray(rule.patterns)) continue;
    for (const pattern of rule.patterns) {
      const compiled = compilePluginPattern(pattern);
      if (!compiled) continue;
      const match = compiled.regex.exec(trimmed);
      if (!match) continue;

      const params: Record<string, string> = {};
      for (let i = 0; i < compiled.paramNames.length; i++) {
        const key = compiled.paramNames[i];
        const value = match[i + 1];
        if (key && value !== undefined) {
          params[key] = safeDecodeUriComponent(value);
        }
      }
      return {
        pluginId: rule.pluginId,
        ruleId: rule.ruleId,
        pattern,
        params,
        ...(rule.icon ? { icon: rule.icon } : {}),
        ...(rule.openViewIdTemplate ? { openViewIdTemplate: rule.openViewIdTemplate } : {}),
        ...(rule.openSheet !== undefined ? { openSheet: rule.openSheet } : {}),
      };
    }
  }

  return null;
}

/**
 * 从已加载的插件清单快照中提取所有已启用且受信任插件声明的链接匹配规则列表。
 */
export function buildPluginLinkRulesFromPlugins(
  plugins: readonly PluginInfoDto[] | undefined,
  pluginsEnabled = true,
): PluginLinkPatternRule[] {
  if (!pluginsEnabled || !plugins || plugins.length === 0) return [];
  const rules: PluginLinkPatternRule[] = [];
  for (const plugin of plugins) {
    if (
      !plugin.enabled ||
      plugin.trusted === false ||
      plugin.state === 'disabled' ||
      plugin.state === 'untrusted' ||
      !Array.isArray(plugin.links)
    ) {
      continue;
    }
    for (const linkRule of plugin.links) {
      if (!Array.isArray(linkRule.patterns) || linkRule.patterns.length === 0) continue;
      rules.push({
        pluginId: plugin.pluginId,
        ruleId: linkRule.id,
        patterns: linkRule.patterns,
        ...(linkRule.icon ? { icon: linkRule.icon } : {}),
        ...(linkRule.openViewIdTemplate ? { openViewIdTemplate: linkRule.openViewIdTemplate } : {}),
        ...(linkRule.openSheet !== undefined ? { openSheet: linkRule.openSheet } : {}),
      });
    }
  }
  return rules;
}

/**
 * 将插件规则声明的 `openViewIdTemplate`（支持 `{{param}}` 与 `{param}` 两种插值语法）用匹配参数展开。
 * 若模板为空或包含缺失的参数占位符，返回空字符串。
 */
export function expandPluginOpenViewIdTemplate(
  template: string | undefined | null,
  params: Readonly<Record<string, string>> | undefined,
): string {
  const trimmed = (template ?? '').trim();
  if (!trimmed) return '';
  let missing = false;
  const expanded = trimmed.replace(
    /\{\{\s*([A-Za-z_][A-Za-z0-9_-]{0,31})\s*\}\}|\{([A-Za-z_][A-Za-z0-9_-]{0,31})\}/g,
    (_full, doubleKey?: string, singleKey?: string) => {
      const key = (doubleKey ?? singleKey ?? '').trim();
      const val = params?.[key]?.trim() ?? '';
      if (!val) {
        missing = true;
        return '';
      }
      return val;
    },
  );
  return missing ? '' : expanded.trim();
}

const REPO_HOSTING_ENTITY_URL_RE =
  /^https?:\/\/[^/?#]+\/([^/?#]+)\/([^/?#]+)\/(pull|issues|commit)\/([^/?#]+)/i;

/**
 * 为已启用且注册了右侧栏的仓库托管类插件推导通用兜底 `openViewId`（兼容尚未声明 `openViewIdTemplate` 的旧版清单缓存）。
 */
export function deriveFallbackPluginOpenViewId(input: {
  readonly pluginId?: string;
  readonly ruleId?: string;
  readonly pattern?: string;
  readonly normalizedUrl?: string;
  readonly params?: Readonly<Record<string, string>>;
}): string {
  const pluginId = (input.pluginId ?? '').trim();
  if (!pluginId) return '';
  const ruleId = (input.ruleId ?? '').trim().toLowerCase();
  const pattern = (input.pattern ?? '').trim();
  const normalizedUrl = (input.normalizedUrl ?? '').trim();

  let owner = input.params?.owner?.trim() ?? '';
  let repo = input.params?.repo?.trim() ?? '';
  let num = (input.params?.number ?? input.params?.num ?? '').trim().replace(/^#/, '');
  let sha = (input.params?.sha ?? input.params?.commit ?? '').trim();
  let urlSegmentKind = '';

  if ((!owner || !repo || (!num && !sha)) && normalizedUrl) {
    const matched = REPO_HOSTING_ENTITY_URL_RE.exec(normalizedUrl);
    if (matched) {
      owner = owner || safeDecodeUriComponent(matched[1] ?? '').trim();
      repo = repo || safeDecodeUriComponent(matched[2] ?? '').trim();
      urlSegmentKind = (matched[3] ?? '').toLowerCase();
      const idPart = safeDecodeUriComponent(matched[4] ?? '').trim();
      if (urlSegmentKind === 'commit') {
        sha = sha || idPart;
      } else {
        num = num || idPart.replace(/^#/, '');
      }
    }
  }

  if (!owner || !repo) return '';
  const probe = `${pattern} ${normalizedUrl}`.toLowerCase();

  if (
    urlSegmentKind === 'pull' ||
    probe.includes('/pull/') ||
    /(?:^|[-_:])pr(?:$|[-_:])/.test(ruleId)
  ) {
    return num ? `pr-${owner}/${repo}#${num}` : '';
  }
  if (
    urlSegmentKind === 'issues' ||
    probe.includes('/issues/') ||
    /(?:^|[-_:])issues?(?:$|[-_:])/.test(ruleId)
  ) {
    return num ? `issue-${owner}/${repo}#${num}` : '';
  }
  if (
    urlSegmentKind === 'commit' ||
    probe.includes('/commit/') ||
    /(?:^|[-_:])commits?(?:$|[-_:])/.test(ruleId)
  ) {
    return sha ? `commit-${owner}/${repo}@${sha}` : '';
  }
  return '';
}

/**
 * 综合 `LinkCardData`、声明式规则模板与插件兜底规则，解析点击链接胶囊直开右侧插件时的 `viewId` 与 `openSheet` 选项。
 */
export function resolvePluginLinkOpenTarget(input: {
  readonly pluginId?: string;
  readonly ruleId?: string;
  readonly pattern?: string;
  readonly openViewIdTemplate?: string;
  readonly openSheet?: boolean;
  readonly normalizedUrl: string;
  readonly params?: Readonly<Record<string, string>>;
  readonly card?: LinkCardData | null;
  readonly canDirectOpenRightSide?: boolean;
}): {
  readonly openViewId?: string;
  readonly openSheet?: boolean;
} {
  const cardViewId = input.card?.openViewId?.trim() || '';
  const templateViewId = expandPluginOpenViewIdTemplate(input.openViewIdTemplate, input.params);
  const fallbackViewId = input.canDirectOpenRightSide
    ? deriveFallbackPluginOpenViewId({
        pluginId: input.pluginId,
        ruleId: input.ruleId,
        pattern: input.pattern,
        normalizedUrl: input.normalizedUrl,
        params: input.params,
      })
    : '';

  const openViewId = cardViewId || templateViewId || fallbackViewId || undefined;
  const openSheet =
    input.card?.openSheet !== undefined
      ? input.card.openSheet
      : input.openSheet !== undefined
        ? input.openSheet
        : openViewId
          ? true
          : undefined;

  return {
    ...(openViewId ? { openViewId } : {}),
    ...(openSheet !== undefined ? { openSheet } : {}),
  };
}
