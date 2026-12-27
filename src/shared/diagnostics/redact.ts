/**
 * `[Shared]` 幽篁诊断日志与环境信息统一脱敏引擎（零 Node/Electron/DOM 依赖，与 Go `internal/redact` 规则同构）。
 *
 * @remarks
 * 对应 `design/0077` §3.4：
 * - 无条件剥离 PEM 私钥块、HTTP 鉴权与 Cookie 请求头、`Bearer`/`Basic` 令牌、URL 内嵌凭据、
 *   `verdor://hub/pair` 配对参数、常见敏感键值对、`vhub*_`/`sk-*`/`gh*_`/`ya29.*`/`AIza*`/`AKIA*`/JWT
 *   令牌前缀以及完整邮箱地址（掩码为 `a***@domain`）；
 * - 可选开启 `maskHomeDir` 将已知宿主主目录及常见 Unix/Windows 用户目录段替换为 `~`；
 * - 全部清洗规则严格幂等（二次调用不发生改写且命中计数为 `0`）。
 */

// ==============================
// 导出常量、选项契约与脱敏函数
// ==============================

/** 敏感凭据与密钥片段被清除后的统一占位标记。 */
export const REDACTED_PLACEHOLDER = '[REDACTED]' as const;

/** {@link sanitizeDiagnosticText} 的可选配置项。 */
export interface DiagnosticRedactionOptions {
  /** 是否将用户主目录路径段替换为 `~`（默认 `false`）。 */
  readonly maskHomeDir?: boolean;
  /** 可选显式宿主主目录路径列表（仅在 `maskHomeDir` 为 `true` 时生效）。 */
  readonly homeDirs?: readonly string[];
}

/** 脱敏结果：包含清洗后的文本与累计替换命中次数。 */
export interface DiagnosticRedactionResult {
  readonly text: string;
  readonly redactionCount: number;
}

/**
 * 将原始账号或邮箱标识脱敏为适合展示与导出的掩码文本（与 Go `redact.MaskAccount` 同构）。
 */
export function maskAccountIdentifier(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return '';
  }
  const secretPass = sanitizeSecretsOnly(trimmed);
  if (secretPass.text !== trimmed) {
    return secretPass.text;
  }
  if (!/[\s]/.test(trimmed)) {
    const at = trimmed.lastIndexOf('@');
    if (at > 0 && at < trimmed.length - 1) {
      const local = trimmed.slice(0, at);
      const domain = trimmed.slice(at + 1);
      if (local.includes('***')) {
        return `${local}@${domain}`;
      }
      const chars = Array.from(local);
      if (chars.length <= 1) {
        return `***@${domain}`;
      }
      return `${chars[0]}***@${domain}`;
    }
  }
  const sanitized = sanitizeDiagnosticText(trimmed).text;
  if (sanitized.includes('***') || sanitized.includes(REDACTED_PLACEHOLDER)) {
    return sanitized;
  }
  const chars = Array.from(sanitized);
  if (chars.length > 6) {
    return `${chars.slice(0, 2).join('')}***${chars.slice(-2).join('')}`;
  }
  return sanitized;
}

/**
 * 清洗日志或诊断文本中的敏感凭据、邮箱地址及可选用户目录段，返回脱敏文本与命中计数。
 */
export function sanitizeDiagnosticText(
  raw: string,
  options: DiagnosticRedactionOptions = {},
): DiagnosticRedactionResult {
  if (!raw) {
    return { text: '', redactionCount: 0 };
  }

  let { text, redactionCount } = sanitizeSecretsOnly(raw);

  text = text.replace(RE_EMAIL_ADDRESS, (match) => {
    const masked = maskAccountIdentifier(match);
    if (masked !== match) {
      redactionCount += 1;
    }
    return masked;
  });

  if (options.maskHomeDir) {
    const homePass = maskHomePaths(text, options.homeDirs ?? []);
    text = homePass.text;
    redactionCount += homePass.redactionCount;
  }

  return { text, redactionCount };
}

/**
 * 深度遍历 JSON 兼容值，对全部字符串字段执行脱敏并汇总替换次数（绝不修改原对象）。
 */
export function sanitizeDiagnosticValue<T>(
  value: T,
  options: DiagnosticRedactionOptions = {},
): { readonly value: T; readonly redactionCount: number } {
  let total = 0;
  const walk = (node: unknown, keyName?: string): unknown => {
    if (typeof node === 'string') {
      if (keyName && RE_SENSITIVE_OBJECT_KEY.test(keyName)) {
        if (node && node !== REDACTED_PLACEHOLDER) {
          total += 1;
          return REDACTED_PLACEHOLDER;
        }
        return node;
      }
      const res = sanitizeDiagnosticText(node, options);
      total += res.redactionCount;
      return res.text;
    }
    if (Array.isArray(node)) {
      return node.map((item) => walk(item));
    }
    if (node && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        out[k] = walk(v, k);
      }
      return out;
    }
    return node;
  };
  return {
    value: walk(value) as T,
    redactionCount: total,
  };
}

// ==============================
// 私有正则规则与内部清洗辅助
// ==============================

const RE_PEM_PRIVATE_KEY =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const RE_AUTH_HEADER =
  /\b(?:Authorization|Proxy-Authorization|x-api-key|x-verdor-token)\s*:\s*[^\r\n]+/gi;
const RE_COOKIE_HEADER = /\b(?:Set-)?Cookie\s*:\s*[^\r\n]+/gi;
const RE_BEARER_OR_BASIC = /\b(?:Bearer|Basic)\s+[^\s"',;)\]}]+/gi;
const RE_URL_USERINFO =
  /\b((?:https?|wss?|socks(?:4a?|5h?)?|ssh|ftp):\/\/)([^\s/?#@"'<>]+)@/gi;
const RE_VERDOR_PAIR_PARAM =
  /(verdor:\/\/hub\/pair[^\s"'<>]*?[?&](?:code|token|pairing_code)=)([^&\s"'<>]+)/gi;
const RE_KV_SECRET =
  /\b(access_token|refresh_token|id_token|api_key|apikey|client_secret|session_token|oauth_token|password|passwd|secret|webhook_secret|pairing_code|pairingCode|auth_code|authCode|code_verifier|codeVerifier|ticket|private_key|x-verdor-token)("?\s*[:=]\s*"?)(\[REDACTED\]|[^\s"',;&}\]]+)/gi;
const RE_TOKEN_PREFIX =
  /\bvhub[a-z]?_[A-Za-z0-9._-]{6,}|sk-(?:ant|proj|live|test|svcacct)-[A-Za-z0-9._-]+|\bsk-[A-Za-z0-9._-]{4,}|(?:gh[opusr]_|github_pat_)[A-Za-z0-9_]+|ya29\.[A-Za-z0-9._-]+|AIza[A-Za-z0-9_-]{16,}|\bAKIA[0-9A-Z]{16}\b|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const RE_EMAIL_ADDRESS = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const RE_UNIX_HOME_PATH = /(?:\/Users|\/home)\/[^/\s"'`\\,;)\]}]+/g;
const RE_WIN_HOME_PATH_ESCAPED = /[A-Za-z]:\\\\Users\\\\[^\\\s"'`,;)\]}]+/g;
const RE_WIN_HOME_PATH = /[A-Za-z]:\\Users\\[^\\\s"'`,;)\]}]+/g;
const RE_SENSITIVE_OBJECT_KEY =
  /(token|password|passwd|secret|authorization|cookie|ticket|pairingcode|authcode|codeverifier|apikey|api_key|privatekey|private_key)/i;

function replaceAllCounting(
  input: string,
  pattern: RegExp,
  replacement: string,
): { text: string; hits: number } {
  let hits = 0;
  const text = input.replace(pattern, (match) => {
    if (match === replacement) {
      return match;
    }
    hits += 1;
    return replacement;
  });
  return { text, hits };
}

function sanitizeSecretsOnly(raw: string): DiagnosticRedactionResult {
  let text = raw;
  let total = 0;

  for (const pattern of [
    RE_PEM_PRIVATE_KEY,
    RE_AUTH_HEADER,
    RE_COOKIE_HEADER,
    RE_BEARER_OR_BASIC,
  ]) {
    const pass = replaceAllCounting(text, pattern, REDACTED_PLACEHOLDER);
    text = pass.text;
    total += pass.hits;
  }

  text = text.replace(RE_URL_USERINFO, (match, scheme: string, userinfo: string) => {
    const normalized = userinfo.toUpperCase();
    if (
      normalized === REDACTED_PLACEHOLDER ||
      normalized === `${REDACTED_PLACEHOLDER}:${REDACTED_PLACEHOLDER}`
    ) {
      return match;
    }
    total += 1;
    return `${scheme}${REDACTED_PLACEHOLDER}@`;
  });

  text = text.replace(RE_VERDOR_PAIR_PARAM, (match, prefix: string, value: string) => {
    if (value.toUpperCase() === REDACTED_PLACEHOLDER) {
      return match;
    }
    total += 1;
    return `${prefix}${REDACTED_PLACEHOLDER}`;
  });

  text = text.replace(RE_KV_SECRET, (match, key: string, sep: string, value: string) => {
    const cleanVal = value.replace(/^"|"$/g, '');
    if (!cleanVal || cleanVal.toUpperCase() === REDACTED_PLACEHOLDER) {
      return match;
    }
    total += 1;
    return `${key}${sep}${REDACTED_PLACEHOLDER}`;
  });

  const tokenPass = replaceAllCounting(text, RE_TOKEN_PREFIX, REDACTED_PLACEHOLDER);
  text = tokenPass.text;
  total += tokenPass.hits;

  return { text, redactionCount: total };
}

function maskHomePaths(input: string, homeDirs: readonly string[]): DiagnosticRedactionResult {
  let text = input;
  let total = 0;

  const normalized = Array.from(
    new Set(
      homeDirs
        .map((dir) => dir.trim().replace(/[/\\]+$/, ''))
        .filter((dir) => dir.length >= 3),
    ),
  ).sort((a, b) => b.length - a.length);

  for (const home of normalized) {
    if (text.includes(home)) {
      const parts = text.split(home);
      total += parts.length - 1;
      text = parts.join('~');
    }
    if (home.includes('\\')) {
      const escaped = home.replace(/\\/g, '\\\\');
      if (text.includes(escaped)) {
        const parts = text.split(escaped);
        total += parts.length - 1;
        text = parts.join('~');
      }
    }
  }

  for (const pattern of [RE_UNIX_HOME_PATH, RE_WIN_HOME_PATH_ESCAPED, RE_WIN_HOME_PATH]) {
    text = text.replace(pattern, () => {
      total += 1;
      return '~';
    });
  }

  return { text, redactionCount: total };
}
