import { LINK_CARD_LIMITS, type PluginLinkPatternRule } from '@shared/types/index';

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
      };
    }
  }

  return null;
}
