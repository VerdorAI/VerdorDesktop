import { LINK_CARD_LIMITS, type PluginLinkPatternRule } from '@shared/types/index';

export type LinkRouteKind =
  | 'incomplete'
  | 'file'
  | 'plugin'
  | 'builtin'
  | 'web_og'
  | 'fallback_tooltip';

export interface FileLinkTarget {
  readonly filePath: string;
  readonly startLine?: number;
  readonly endLine?: number;
}

export interface PluginLinkMatch {
  readonly pluginId: string;
  readonly ruleId: string;
  readonly pattern: string;
  readonly params: Readonly<Record<string, string>>;
  readonly icon?: string;
}

export interface BuiltinLinkTarget {
  readonly kind: 'github_pr' | 'github_issue' | 'session' | 'artifact';
  readonly refLabel: string;
  readonly owner?: string;
  readonly repo?: string;
  readonly number?: number;
  readonly entityId?: string;
}

export type ClassifiedLinkTarget =
  | {
      readonly kind: 'incomplete';
      readonly href: string;
      readonly normalizedUrl: string;
      readonly displayHost: string;
    }
  | {
      readonly kind: 'file';
      readonly href: string;
      readonly normalizedUrl: string;
      readonly displayHost: string;
      readonly file: FileLinkTarget;
    }
  | {
      readonly kind: 'plugin';
      readonly href: string;
      readonly normalizedUrl: string;
      readonly displayHost: string;
      readonly plugin: PluginLinkMatch;
    }
  | {
      readonly kind: 'builtin';
      readonly href: string;
      readonly normalizedUrl: string;
      readonly displayHost: string;
      readonly builtin: BuiltinLinkTarget;
    }
  | {
      readonly kind: 'web_og';
      readonly href: string;
      readonly normalizedUrl: string;
      readonly displayHost: string;
    }
  | {
      readonly kind: 'fallback_tooltip';
      readonly href: string;
      readonly normalizedUrl: string;
      readonly displayHost: string;
      readonly reason: 'intranet_or_non_public' | 'web_preview_disabled' | 'unsupported_scheme';
    };

export interface ClassifyLinkOptions {
  readonly pluginLinkRules?: readonly PluginLinkPatternRule[];
  readonly webLinkPreviewEnabled?: boolean;
}

const STREAMDOWN_INCOMPLETE_PREFIX = 'streamdown:';
const MAX_PLUGIN_PATTERN_LEN = 512;
const MAX_PLUGIN_PATTERN_PARAMS = 12;

const RESERVED_LOCAL_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.lan',
  '.home.arpa',
  '.intranet',
  '.corp',
  '.home',
  '.localdomain',
  '.invalid',
  '.test',
  '.example',
] as const;

const KNOWN_NON_FILE_SCHEMES = new Set([
  'http',
  'https',
  'mailto',
  'tel',
  'javascript',
  'vbscript',
  'data',
  'blob',
  'about',
  'ws',
  'wss',
  'ftp',
  'sftp',
  'ssh',
  'verdor',
  'zephyr',
  'streamdown',
]);

const KNOWN_EXTENSIONLESS_FILES = new Set([
  'makefile',
  'dockerfile',
  'readme',
  'license',
  'changelog',
  'gemfile',
  'procfile',
  'rakefile',
  'justfile',
  'vagrantfile',
  'brewfile',
]);

/**
 * Returns true when Streamdown marks an unclosed streaming link or href is empty.
 * Rendering layer MUST skip all RPCs and PreviewCard mounting for these targets.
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
 * Strips `#fragment` from a URL while preserving query strings and path.
 */
export function stripUrlFragment(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  const hashIdx = trimmed.indexOf('#');
  return hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
}

function safeDecodeUriComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parsePositiveInt(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return undefined;
  return parsed;
}

/**
 * Parses local workspace file references with optional line ranges:
 * - `src/a.ts:42`, `src/a.ts:42-60`, `src/a.ts:42:5`
 * - `./foo/bar.go#L12-L20`, `../pkg/main.rs#L10`
 * - `file:///Users/dev/project/src/a.ts#L12-L20`
 * - `/abs/path/file.tsx:10`
 */
export function parseLocalFileHref(href: string): FileLinkTarget | null {
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) {
    return null;
  }

  let candidate = trimmed;
  let isFileUri = false;

  if (/^file:\/\//i.test(candidate)) {
    isFileUri = true;
    candidate = candidate.replace(/^file:\/\/(?:localhost)?/i, '');
  } else {
    // Reject explicit URL schemes (http:, https:, verdor:, mailto:, javascript:, etc.)
    const schemeMatch = candidate.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
    if (schemeMatch) {
      const scheme = schemeMatch[1].toLowerCase();
      if (KNOWN_NON_FILE_SCHEMES.has(scheme)) {
        return null;
      }
      // Allow Windows drive letters like `C:\...` or `C:/...`, or `filename.ext:42`
      const afterColon = candidate.slice(schemeMatch[0].length);
      const isWindowsDrive = scheme.length === 1 && /^[\\/]/.test(afterColon);
      const isFilenameWithLine =
        /^(\d+)(?:-(\d+)|:\d+)?(?:#.*)?$/.test(afterColon) &&
        (scheme.includes('.') || KNOWN_EXTENSIONLESS_FILES.has(scheme));
      if (!isWindowsDrive && !isFilenameWithLine) {
        return null;
      }
    }
  }

  let startLine: number | undefined;
  let endLine: number | undefined;

  // 1. Parse GitHub/IDE hash line suffix: `#L12` or `#L12-L20` or `#L12C4-L20C8`
  const hashIdx = candidate.indexOf('#');
  if (hashIdx >= 0) {
    const hashPart = candidate.slice(hashIdx + 1);
    candidate = candidate.slice(0, hashIdx);
    const hashLineMatch = hashPart.match(/^L(\d+)(?:C\d+)?(?:-L?(\d+)(?:C\d+)?)?$/i);
    if (hashLineMatch) {
      startLine = parsePositiveInt(hashLineMatch[1]);
      endLine = parsePositiveInt(hashLineMatch[2]);
    }
  }

  // Strip query string if present on file:// URI
  const queryIdx = candidate.indexOf('?');
  if (queryIdx >= 0) {
    candidate = candidate.slice(0, queryIdx);
  }

  // 2. Parse colon line suffix: `:42`, `:42-60`, `:42:10`
  if (startLine === undefined) {
    const colonLineMatch = candidate.match(/:(\d+)(?:-(\d+)|:\d+)?$/);
    if (colonLineMatch) {
      startLine = parsePositiveInt(colonLineMatch[1]);
      endLine = parsePositiveInt(colonLineMatch[2]);
      candidate = candidate.slice(0, colonLineMatch.index);
    }
  }

  const decodedPath = isFileUri ? safeDecodeUriComponent(candidate) : candidate;
  const cleanPath = decodedPath.trim();
  if (!cleanPath) return null;

  // Reject bare strings without path separator, extension, or known extensionless file name
  if (!isFileUri) {
    const hasSlash = cleanPath.includes('/') || cleanPath.includes('\\');
    const baseName = cleanPath.split(/[\\/]/).pop() ?? '';
    const hasExtension = /\.[A-Za-z0-9_-]{1,16}$/.test(baseName) && !baseName.startsWith('.');
    const isKnownFile = KNOWN_EXTENSIONLESS_FILES.has(baseName.toLowerCase());
    if (!hasSlash && !hasExtension && !isKnownFile) {
      return null;
    }
    // Avoid mistaking bare domains like `example.com` without path or line for local files
    if (!hasSlash && startLine === undefined && /\.(com|org|net|io|dev|app|ai|cn|co|gov|edu)$/i.test(baseName)) {
      return null;
    }
  }

  const normalizedEnd =
    startLine !== undefined && endLine !== undefined && endLine >= startLine ? endLine : undefined;

  return {
    filePath: cleanPath,
    ...(startLine !== undefined ? { startLine } : {}),
    ...(normalizedEnd !== undefined ? { endLine: normalizedEnd } : {}),
  };
}

interface CompiledPluginPattern {
  readonly regex: RegExp;
  readonly paramNames: readonly string[];
}

const compiledPatternCache = new Map<string, CompiledPluginPattern | null>();

function escapeRegexLiteral(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Compiles a declarative `{param}` URL template into a bounded non-backtracking RegExp.
 * Pure data compilation with zero plugin process invocation.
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

  // Allow optional trailing slash, query string, or hash fragment on matched URLs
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
 * Matches a URL purely against declarative `PluginLinkPatternRule[]` manifests
 * without waking any plugin process.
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

/**
 * Matches built-in high-value entity links:
 * - GitHub PR / Issue: `https://github.com/{owner}/{repo}/pull/{num}` or `/issues/{num}`
 * - Internal Verdor/Zephyr references: `verdor://session/{id}`, `verdor://artifact/{id}`,
 *   `zephyr://session/{id}`, `zephyr://artifact/{id}`
 */
export function matchBuiltinEntityHref(href: string): BuiltinLinkTarget | null {
  const trimmed = href.trim();
  if (!trimmed) return null;

  // 1. Internal verdor:// or zephyr:// session/artifact links
  const internalMatch = trimmed.match(/^(?:verdor|zephyr):\/\/(session|artifact)\/([^/?#]+)/i);
  if (internalMatch) {
    const entityKind = internalMatch[1].toLowerCase() as 'session' | 'artifact';
    const entityId = safeDecodeUriComponent(internalMatch[2]);
    return {
      kind: entityKind,
      entityId,
      refLabel: `${entityKind}:${entityId}`,
    };
  }

  // 2. GitHub PR / Issue links
  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    const host = parsed.hostname.toLowerCase();
    if (
      (protocol === 'https:' || protocol === 'http:') &&
      (host === 'github.com' || host === 'www.github.com') &&
      !parsed.username &&
      !parsed.password &&
      (parsed.port === '' ||
        (protocol === 'https:' && parsed.port === '443') ||
        (protocol === 'http:' && parsed.port === '80'))
    ) {
      const ghMatch = parsed.pathname.match(
        /^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/(pull|issues)\/(\d+)(?:\/.*)?$/i,
      );
      if (ghMatch) {
        const owner = ghMatch[1];
        const repo = ghMatch[2];
        const segment = ghMatch[3].toLowerCase();
        const num = Number.parseInt(ghMatch[4], 10);
        if (Number.isFinite(num) && num > 0) {
          return {
            kind: segment === 'pull' ? 'github_pr' : 'github_issue',
            owner,
            repo,
            number: num,
            refLabel: `${owner}/${repo}#${num}`,
          };
        }
      }
    }
  } catch {
    return null;
  }

  return null;
}

function isIpLiteralHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (!host) return true;
  // IPv6 bracketed or colon-containing literal
  if (host.startsWith('[') || host.endsWith(']') || host.includes(':')) {
    return true;
  }
  // Standard dotted IPv4 or partial/octal/hex numeric IPv4 (e.g. 127.0.0.1, 0x7f000001, 2130706433)
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return true;
  }
  const labels = host.split('.');
  if (labels.length <= 4 && labels.every((part) => /^(?:\d+|0x[0-9a-f]+)$/i.test(part))) {
    return true;
  }
  return false;
}

/**
 * Frontend SSRF fast pre-filter mirroring Daemon `isPreviewableWebUrl`:
 * - Only `http:` / `https:`
 * - Rejects `username` / `password` userinfo
 * - Rejects non-default ports (only empty, 80 for http, 443 for https)
 * - Rejects IPv4 / IPv6 literals
 * - Rejects `localhost`, `*.local`, `*.internal`, single-label hosts, and non-public TLDs
 */
export function isPreviewablePublicWebUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > LINK_CARD_LIMITS.urlMaxLen) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== 'http:' && protocol !== 'https:') {
    return false;
  }

  if (parsed.username || parsed.password) {
    return false;
  }

  if (parsed.port !== '') {
    const isDefaultPort =
      (protocol === 'http:' && parsed.port === '80') ||
      (protocol === 'https:' && parsed.port === '443');
    if (!isDefaultPort) {
      return false;
    }
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!hostname || hostname === 'localhost') {
    return false;
  }

  if (isIpLiteralHostname(hostname)) {
    return false;
  }

  for (const suffix of RESERVED_LOCAL_SUFFIXES) {
    if (hostname.endsWith(suffix)) {
      return false;
    }
  }

  const labels = hostname.split('.');
  if (labels.length < 2) {
    return false;
  }

  const tld = labels[labels.length - 1];
  const validTld = /^[a-z]{2,63}$/.test(tld) || /^xn--[a-z0-9-]{2,59}$/.test(tld);
  if (!validTld) {
    return false;
  }

  return labels.every(
    (label) =>
      label.length > 0 &&
      label.length <= 63 &&
      /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label),
  );
}

export function extractDisplayHost(href: string): string {
  const trimmed = href.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.host) {
      return parsed.host;
    }
    return parsed.protocol.replace(/:$/, '');
  } catch {
    return trimmed;
  }
}

/**
 * Classifies a Markdown / thread link into the design/0015 five-way router
 * (plus the `incomplete` Streamdown zero-RPC guard).
 */
export function classifyLinkTarget(
  href: string | undefined | null,
  options: ClassifyLinkOptions = {},
): ClassifiedLinkTarget {
  if (isIncompleteStreamdownHref(href)) {
    const raw = (href ?? '').trim();
    return {
      kind: 'incomplete',
      href: raw,
      normalizedUrl: raw,
      displayHost: '',
    };
  }

  const trimmed = href!.trim();

  // Route 1: Local workspace file or file:line reference
  const fileTarget = parseLocalFileHref(trimmed);
  if (fileTarget) {
    const normalizedFileRef =
      fileTarget.startLine !== undefined
        ? fileTarget.endLine !== undefined
          ? `${fileTarget.filePath}:${fileTarget.startLine}-${fileTarget.endLine}`
          : `${fileTarget.filePath}:${fileTarget.startLine}`
        : fileTarget.filePath;
    return {
      kind: 'file',
      href: trimmed,
      normalizedUrl: normalizedFileRef,
      displayHost: fileTarget.filePath,
      file: fileTarget,
    };
  }

  // Route 2: Declarative plugin URL pattern match (zero plugin wakeup)
  const pluginMatch = matchPluginLinkRules(trimmed, options.pluginLinkRules);
  if (pluginMatch) {
    return {
      kind: 'plugin',
      href: trimmed,
      normalizedUrl: stripUrlFragment(trimmed),
      displayHost: extractDisplayHost(trimmed),
      plugin: pluginMatch,
    };
  }

  // Route 3: Built-in GitHub PR/Issue or internal Verdor/Zephyr Session/Artifact
  const builtinMatch = matchBuiltinEntityHref(trimmed);
  if (builtinMatch) {
    return {
      kind: 'builtin',
      href: trimmed,
      normalizedUrl: stripUrlFragment(trimmed),
      displayHost: extractDisplayHost(trimmed),
      builtin: builtinMatch,
    };
  }

  // Route 4: Public Web URL OG preview (when enabled & passes SSRF pre-filter)
  const isHttp = /^https?:\/\//i.test(trimmed);
  if (isHttp) {
    const publicWeb = isPreviewablePublicWebUrl(trimmed);
    if (!publicWeb) {
      return {
        kind: 'fallback_tooltip',
        href: trimmed,
        normalizedUrl: stripUrlFragment(trimmed),
        displayHost: extractDisplayHost(trimmed),
        reason: 'intranet_or_non_public',
      };
    }
    if (options.webLinkPreviewEnabled === false) {
      return {
        kind: 'fallback_tooltip',
        href: trimmed,
        normalizedUrl: stripUrlFragment(trimmed),
        displayHost: extractDisplayHost(trimmed),
        reason: 'web_preview_disabled',
      };
    }
    return {
      kind: 'web_og',
      href: trimmed,
      normalizedUrl: stripUrlFragment(trimmed),
      displayHost: extractDisplayHost(trimmed),
    };
  }

  // Route 5: Fallback 500ms plain-text tooltip
  return {
    kind: 'fallback_tooltip',
    href: trimmed,
    normalizedUrl: stripUrlFragment(trimmed),
    displayHost: extractDisplayHost(trimmed),
    reason: 'unsupported_scheme',
  };
}
