/**
 * `[Renderer]` 会话链接五路分类路由器（流式拦截 / 本地文件与目录 / 插件规则 / 内置实体 / 公网 OG 与降级提示）。
 *
 * @remarks
 * 承接 `design/0015` 路由优先级与前端 SSRF 预检，以及 `design/0078 §5.3` 将第三方平台实体从 `builtin` 移交插件规则的解耦约定。
 */

import type { PluginLinkPatternRule } from '@shared/types/index';
import { emitJumpToQuickShellTask } from '@/features/composer/quickShellBridge';
import {
  compilePluginPattern,
  isIncompleteStreamdownHref,
  matchPluginLinkRules,
  safeDecodeUriComponent,
  stripUrlFragment,
  type PluginLinkMatch,
} from './linkPatterns';
import { extractDisplayHost, isPreviewablePublicWebUrl } from './linkUrlSafety';

// ==============================
// 重导出模式匹配与安全校验能力
// ==============================

export {
  compilePluginPattern,
  isIncompleteStreamdownHref,
  matchPluginLinkRules,
  stripUrlFragment,
  type PluginLinkMatch,
} from './linkPatterns';
export { extractDisplayHost, isPreviewablePublicWebUrl } from './linkUrlSafety';

// ==============================
// 导出五路分类路由类型与配置契约
// ==============================

/**
 * 链接分类路由器产出的目标类别枚举（五路正式路由 + 流式未闭合前置拦截）。
 */
export type LinkRouteKind =
  | 'incomplete'
  | 'file'
  | 'folder'
  | 'shell'
  | 'plugin'
  | 'builtin'
  | 'web_og'
  | 'fallback_tooltip';

/**
 * 解析后的快捷终端任务引用目标（`shell:<task_id>` 或 `verdor://shell/<task_id>`，`design/0104`）。
 */
export interface ShellLinkTarget {
  /** 关联快捷终端任务 ID。 */
  readonly taskId: string;
}

/**
 * 解析后的本地工作区文件链接目标（支持单行或起止行范围）。
 */
export interface FileLinkTarget {
  /** 规范化后的本地文件路径（支持相对路径、`file://` 解码路径及 Windows 盘符路径）。 */
  readonly filePath: string;
  /** 可选起始行号（1 基正整数）。 */
  readonly startLine?: number;
  /** 可选结束行号（仅当大于等于 `startLine` 时保留）。 */
  readonly endLine?: number;
}

/**
 * 解析后的本地工作区文件夹链接目标。
 */
export interface FolderLinkTarget {
  /** 规范化后的本地文件夹路径（保留 `.`、`..`、`/` 与盘符根 `C:/`，其余去除尾部冗余分隔符）。 */
  readonly folderPath: string;
}

/**
 * 内置高价值实体链接目标（仅应用内部协议对象 `verdor://session/*` 与 `verdor://artifact/*`）。
 */
export interface BuiltinLinkTarget {
  /** 内置实体子分类。 */
  readonly kind: 'session' | 'artifact';
  /** 标准化短引用标签（如 `session:sess-01` 或 `artifact:art-99`）。 */
  readonly refLabel: string;
  /** 内部 `session` 或 `artifact` 实体 ID。 */
  readonly entityId?: string;
}

/**
 * {@link classifyLinkTarget} 返回的辨析联合类型路由结果（按 `kind` 做穷尽分支判断）。
 *
 * @remarks
 * - `'incomplete'`：Streamdown 未闭合流式链接或空串，禁止发起任何 RPC 与弹层挂载；
 * - `'file'`：工作区文件及行号范围引用，路由至文件片段悬浮预览卡片；
 * - `'plugin'`：命中已启用插件声明规则，附带参数映射并触发卡片预取；
 * - `'builtin'`：命中内部会话或制品协议链接，触发内置解析预取；
 * - `'web_og'`：通过 SSRF 预检且开启网页预览的公网链接，触发 Open Graph 卡片预取；
 * - `'fallback_tooltip'`：内网/关闭网页预览/非支持协议降级为 500ms 纯文本 Tooltip（附带 `reason`）。
 */
export type ClassifiedLinkTarget =
  | {
      /** 路由分支判别标识：流式未闭合链接拦截分支。 */
      readonly kind: 'incomplete';
      /** 裁剪空白后的原始 `href` 与归一化键用字符串。 */
      readonly href: string;
      /** 归一化键用 URL（空串或流式标记原文）。 */
      readonly normalizedUrl: string;
      /** 展示用主机名（本分支固定为空串）。 */
      readonly displayHost: string;
    }
  | {
      /** 路由分支判别标识：本地工作区文件引用分支。 */
      readonly kind: 'file';
      /** 裁剪空白后的原始 `href` 字符串。 */
      readonly href: string;
      /** 含行号范围的文件引用规范字符串。 */
      readonly normalizedUrl: string;
      /** 展示用文件名或路径文本。 */
      readonly displayHost: string;
      /** 解析后的结构化文件目标 {@link FileLinkTarget}。 */
      readonly file: FileLinkTarget;
    }
  | {
      /** 路由分支判别标识：本地工作区文件夹引用分支。 */
      readonly kind: 'folder';
      /** 裁剪空白后的原始 `href` 字符串。 */
      readonly href: string;
      /** 归一化后的文件夹引用字符串。 */
      readonly normalizedUrl: string;
      /** 展示用文件夹路径文本。 */
      readonly displayHost: string;
      /** 解析后的结构化文件夹目标 {@link FolderLinkTarget}。 */
      readonly folder: FolderLinkTarget;
    }
  | {
      /** 路由分支判别标识：快捷终端输出引用分支（`shell:<task_id>`）。 */
      readonly kind: 'shell';
      /** 裁剪空白后的原始 `href` 字符串。 */
      readonly href: string;
      /** 归一化后的 `shell:<task_id>` 标识。 */
      readonly normalizedUrl: string;
      /** 展示用任务 ID。 */
      readonly displayHost: string;
      /** 解析后的结构化快捷终端目标 {@link ShellLinkTarget}。 */
      readonly shell: ShellLinkTarget;
    }
  | {
      /** 路由分支判别标识：插件模式匹配分支。 */
      readonly kind: 'plugin';
      /** 裁剪空白后的原始 `href` 字符串。 */
      readonly href: string;
      /** 剥离 `#fragment` 后的归一化缓存键 URL。 */
      readonly normalizedUrl: string;
      /** 提取自 URL 的展示主机名。 */
      readonly displayHost: string;
      /** 插件匹配详情 {@link PluginLinkMatch}。 */
      readonly plugin: PluginLinkMatch;
    }
  | {
      /** 路由分支判别标识：内置实体链接分支。 */
      readonly kind: 'builtin';
      /** 裁剪空白后的原始 `href` 字符串。 */
      readonly href: string;
      /** 剥离 `#fragment` 后的归一化缓存键 URL。 */
      readonly normalizedUrl: string;
      /** 提取自 URL 的展示主机名或内部协议名。 */
      readonly displayHost: string;
      /** 内置实体解析结果 {@link BuiltinLinkTarget}。 */
      readonly builtin: BuiltinLinkTarget;
    }
  | {
      /** 路由分支判别标识：公网 Open Graph 网页预览分支。 */
      readonly kind: 'web_og';
      /** 裁剪空白后的原始 `href` 字符串。 */
      readonly href: string;
      /** 剥离 `#fragment` 后的归一化缓存键 URL。 */
      readonly normalizedUrl: string;
      /** 提取自 URL 的公网域名（含必要端口号）。 */
      readonly displayHost: string;
    }
  | {
      /** 路由分支判别标识：纯文本降级 Tooltip 分支。 */
      readonly kind: 'fallback_tooltip';
      /** 裁剪空白后的原始 `href` 字符串。 */
      readonly href: string;
      /** 剥离 `#fragment` 后的归一化字符串。 */
      readonly normalizedUrl: string;
      /** 提取自 URL 的展示宿主名或原文。 */
      readonly displayHost: string;
      /** 触发纯文本降级的具体原因分类。 */
      readonly reason: 'intranet_or_non_public' | 'web_preview_disabled' | 'unsupported_scheme';
    };

/**
 * {@link classifyLinkTarget} 路由分类器的可选上下文选项。
 */
export interface ClassifyLinkOptions {
  /** 当前已激活插件注入的纯数据 URL 模式规则清单。 */
  readonly pluginLinkRules?: readonly PluginLinkPatternRule[];
  /** 是否允许对公网 HTTP(S) 链接请求网页 Open Graph 卡片预取。 @defaultValue `true` */
  readonly webLinkPreviewEnabled?: boolean;
}

// ==============================
// 私有协议排除集合与整数解析辅助
// ==============================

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
  'shell',
  'verdor',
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

function parsePositiveInt(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return undefined;
  return parsed;
}

function normalizeFolderTargetPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed === '/' || trimmed === '\\') return '/';
  if (/^[a-zA-Z]:[\\/]+$/.test(trimmed)) {
    return `${trimmed[0]}:/`;
  }
  if (trimmed === './') return '.';
  if (trimmed === '../') return '..';
  const stripped = trimmed.replace(/[\\/]+$/, '');
  return stripped || '/';
}

/**
 * `[Renderer]` 判断路径在词法形态上是否显式指向文件夹（如以 `/` 或 `\` 结尾，或 `.` / `..` 目录段）。
 *
 * @param rawPath - 剥离行号与查询参数后的路径文本
 * @returns 词法上明确为目录时返回 `true`
 */
export function isLexicalFolderPath(rawPath: string): boolean {
  const trimmed = rawPath.trim();
  if (!trimmed) return false;
  if (trimmed === '.' || trimmed === '..') return true;
  if (/[\\/]$/.test(trimmed)) return true;
  const parts = trimmed.split(/[\\/]/);
  const last = parts[parts.length - 1];
  return last === '.' || last === '..';
}

type ParsedLocalPathCandidate =
  | { readonly kind: 'file'; readonly file: FileLinkTarget }
  | { readonly kind: 'folder'; readonly folder: FolderLinkTarget };

function parseLocalPathCandidate(href: string): ParsedLocalPathCandidate | null {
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
    // 排除显式非文件协议（如 http:、https:、verdor:、mailto:、javascript: 等）
    const schemeMatch = candidate.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
    if (schemeMatch) {
      const scheme = schemeMatch[1].toLowerCase();
      if (KNOWN_NON_FILE_SCHEMES.has(scheme)) {
        return null;
      }
      // 放行 Windows 盘符路径（如 `C:\...` / `C:/...`）或 `filename.ext:42` / `filename.ext:L42-L60` 形式
      const afterColon = candidate.slice(schemeMatch[0].length);
      const isWindowsDrive = scheme.length === 1 && /^[\\/]/.test(afterColon);
      const isFilenameWithLine =
        /^L?(\d+)(?:[-–]L?(\d+)|:\d+)?(?:#.*)?$/i.test(afterColon) &&
        (scheme.includes('.') || KNOWN_EXTENSIONLESS_FILES.has(scheme));
      if (!isWindowsDrive && !isFilenameWithLine) {
        return null;
      }
    }
  }

  let startLine: number | undefined;
  let endLine: number | undefined;

  // 1. 解析 GitHub/IDE 风格的 `#L12`、`#L12-L20`、`#L12–L20` 或 `#L12C4-L20C8` 锚点后缀
  const hashIdx = candidate.indexOf('#');
  if (hashIdx >= 0) {
    const hashPart = candidate.slice(hashIdx + 1);
    candidate = candidate.slice(0, hashIdx);
    const hashLineMatch = hashPart.match(/^L(\d+)(?:C\d+)?(?:[-–]L?(\d+)(?:C\d+)?)?$/i);
    if (hashLineMatch) {
      startLine = parsePositiveInt(hashLineMatch[1]);
      endLine = parsePositiveInt(hashLineMatch[2]);
    }
  }

  // 剥离 `file://` URI 中可能附带的查询参数
  const queryIdx = candidate.indexOf('?');
  if (queryIdx >= 0) {
    candidate = candidate.slice(0, queryIdx);
  }

  // 2. 若无锚点行号，再解析冒号形式行号后缀 `:42`、`:42-60`、`:L42-L60`、`:L42-60`、`:42:10`
  if (startLine === undefined) {
    const colonLineMatch = candidate.match(/:L?(\d+)(?:[-–]L?(\d+)|:\d+)?$/i);
    if (colonLineMatch) {
      startLine = parsePositiveInt(colonLineMatch[1]);
      endLine = parsePositiveInt(colonLineMatch[2]);
      candidate = candidate.slice(0, colonLineMatch.index);
    }
  }

  const decodedPath = isFileUri ? safeDecodeUriComponent(candidate) : candidate;
  const cleanPath = decodedPath.trim();
  if (!cleanPath) return null;

  // 非 file:// 协议下过滤纯根斜杠 `/`、既无路径分隔符又无合法扩展名且非已知工程文件/目录段的裸词
  if (!isFileUri) {
    if (cleanPath === '/' || cleanPath === '\\') {
      return null;
    }
    const hasSlash = cleanPath.includes('/') || cleanPath.includes('\\');
    const baseName = cleanPath.split(/[\\/]/).pop() ?? '';
    const hasExtension = /\.[A-Za-z0-9_-]{1,16}$/.test(baseName) && !baseName.startsWith('.');
    const isKnownFile = KNOWN_EXTENSIONLESS_FILES.has(baseName.toLowerCase());
    const isDotDir = cleanPath === '.' || cleanPath === '..';
    if (!hasSlash && !hasExtension && !isKnownFile && !isDotDir) {
      return null;
    }
    // 防止将无路径和行号的裸域名（如 `example.com`）误判为本地文件
    if (!hasSlash && startLine === undefined && /\.(com|org|net|io|dev|app|ai|cn|co|gov|edu)$/i.test(baseName)) {
      return null;
    }
  }

  if (startLine === undefined && isLexicalFolderPath(cleanPath)) {
    return {
      kind: 'folder',
      folder: {
        folderPath: normalizeFolderTargetPath(cleanPath),
      },
    };
  }

  const normalizedEnd =
    startLine !== undefined && endLine !== undefined && endLine >= startLine ? endLine : undefined;

  return {
    kind: 'file',
    file: {
      filePath: cleanPath,
      ...(startLine !== undefined ? { startLine } : {}),
      ...(normalizedEnd !== undefined ? { endLine: normalizedEnd } : {}),
    },
  };
}

// ==============================
// 导出本地文件/目录解析、内置识别与主路由器
// ==============================

/**
 * `[Renderer]` 解析本地工作区文件引用及可选行列范围。
 *
 * @remarks
 * 支持如下常见路径格式，同时排除网络协议、空锚点、纯域名（如 `example.com`）及显式目录路径误判：
 * - 冒号行号：`src/a.ts:42`、`src/a.ts:42-60`、`src/a.ts:42:5`
 * - GitHub/IDE 锚点：`./foo/bar.go#L12-L20`、`../pkg/main.rs#L10`、`#L12C4-L20C8`
 * - `file://` URI：`file:///Users/dev/project/src/a.ts#L12-L20`（自动执行 URI 组件安全解码）
 * - 绝对路径或无扩展名常见工程文件：`/abs/path/file.tsx:10`、`README.md:12`、`Makefile:5`
 *
 * @param href - 原始链接字符串
 * @returns 解析成功的 {@link FileLinkTarget}；不属于合法本地文件引用时返回 `null`
 */
export function parseLocalFileHref(href: string): FileLinkTarget | null {
  const parsed = parseLocalPathCandidate(href);
  return parsed?.kind === 'file' ? parsed.file : null;
}

/**
 * `[Renderer]` 解析显式指向本地工作区文件夹的链接引用（如 `src/renderer/`、`./docs/`、`file:///.../dir/`、`.`、`..`）。
 *
 * @param href - 原始链接字符串
 * @returns 解析成功的 {@link FolderLinkTarget}；不属于显式目录引用时返回 `null`
 */
export function parseLocalFolderHref(href: string): FolderLinkTarget | null {
  const parsed = parseLocalPathCandidate(href);
  return parsed?.kind === 'folder' ? parsed.folder : null;
}

/**
 * `[Renderer]` 解析快捷终端输出引用目标（支持 `shell:<task_id>` 与 `verdor://shell/<task_id>`）。
 *
 * @param href - 原始链接或引用键字符串
 * @returns 解析成功的 {@link ShellLinkTarget}；非快捷终端引用时返回 `null`
 */
export function parseShellTaskHref(href: string): ShellLinkTarget | null {
  const trimmed = href.trim();
  if (!trimmed) return null;

  const shortMatch = trimmed.match(/^shell:([^/?#\s]+)$/i);
  if (shortMatch) {
    const taskId = safeDecodeUriComponent(shortMatch[1]).trim();
    return taskId ? { taskId } : null;
  }

  const uriMatch = trimmed.match(/^verdor:\/\/shell\/([^/?#\s]+)/i);
  if (uriMatch) {
    const taskId = safeDecodeUriComponent(uriMatch[1]).trim();
    return taskId ? { taskId } : null;
  }

  return null;
}

/**
 * `[Renderer]` 处理快捷终端引用链接点击事件：通过零耦合事件桥通知对话时间线定位至对应命令卡片。
 */
export function openShellTaskLink(taskId: string): void {
  const cleanId = taskId.trim();
  if (!cleanId) return;
  emitJumpToQuickShellTask(cleanId);
}

/**
 * `[Renderer]` 识别应用内部协议实体链接（`verdor://session/{id}` 与 `verdor://artifact/{id}`）。
 *
 * @remarks
 * GitHub PR / Issue 等第三方平台链接由对应插件（如 `verdor-github`）通过 `pluginLinkRules`
 * 按需识别，不再硬编码在 `builtin` 路由中（`design/0078 §5.3`）。
 *
 * @param href - 原始链接字符串
 * @returns 识别成功的 {@link BuiltinLinkTarget}；未命中时返回 `null`
 */
export function matchBuiltinEntityHref(href: string): BuiltinLinkTarget | null {
  const trimmed = href.trim();
  if (!trimmed) return null;

  // 匹配内部 verdor:// 会话与制品协议链接
  const internalMatch = trimmed.match(/^verdor:\/\/(session|artifact)\/([^/?#]+)/i);
  if (internalMatch) {
    const entityKind = internalMatch[1].toLowerCase() as 'session' | 'artifact';
    const entityId = safeDecodeUriComponent(internalMatch[2]);
    return {
      kind: entityKind,
      entityId,
      refLabel: `${entityKind}:${entityId}`,
    };
  }

  return null;
}

/**
 * `[Renderer]` 按 `design/0015` 五路分类路由策略（叠加流式零 RPC 拦截）对链接进行精确分类。
 *
 * @remarks
 * 优先级由高到低严格依次判定：
 * 1. **流式拦截**（{@link isIncompleteStreamdownHref}）：返回 `incomplete`；
 * 2. **本地文件**（{@link parseLocalFileHref}）：返回 `file`；
 * 3. **插件模式规则**（{@link matchPluginLinkRules}）：纯数据匹配，返回 `plugin`；
 * 4. **内置实体**（{@link matchBuiltinEntityHref}）：返回 `builtin`；
 * 5. **公网网页 / 降级提示**：HTTP(S) 链接先经 {@link isPreviewablePublicWebUrl} 执行前端 SSRF 预过滤，
 *    通过且 `webLinkPreviewEnabled !== false` 时返回 `web_og`，否则按原因分别降级为 `fallback_tooltip`。
 *
 * @param href - 待分类的链接地址（允许 `undefined` / `null`）
 * @param options - 分类配置项，详见 {@link ClassifyLinkOptions}
 * @returns 结构化路由决策对象 {@link ClassifiedLinkTarget}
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

  // 路由 0：快捷终端输出引用（shell:<task_id> 或 verdor://shell/<task_id>）
  const shellTarget = parseShellTaskHref(trimmed);
  if (shellTarget) {
    return {
      kind: 'shell',
      href: trimmed,
      normalizedUrl: `shell:${shellTarget.taskId}`,
      displayHost: shellTarget.taskId,
      shell: shellTarget,
    };
  }

  // 路由 1：本地工作区文件或文件夹引用
  const localCandidate = parseLocalPathCandidate(trimmed);
  if (localCandidate?.kind === 'folder') {
    return {
      kind: 'folder',
      href: trimmed,
      normalizedUrl: localCandidate.folder.folderPath,
      displayHost: localCandidate.folder.folderPath,
      folder: localCandidate.folder,
    };
  }
  if (localCandidate?.kind === 'file') {
    const fileTarget = localCandidate.file;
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

  // 路由 2：声明式插件 URL 模板匹配（零插件进程唤醒）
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

  // 路由 3：应用内部 Verdor 会话与制品链接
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

  // 路由 4：公网 HTTP(S) 网页 Open Graph 卡片预览（需通过 SSRF 预检且允许网页预览）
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

  // 路由 5：未知或不支持协议兜底降级为 500ms 纯文本提示
  return {
    kind: 'fallback_tooltip',
    href: trimmed,
    normalizedUrl: stripUrlFragment(trimmed),
    displayHost: extractDisplayHost(trimmed),
    reason: 'unsupported_scheme',
  };
}
