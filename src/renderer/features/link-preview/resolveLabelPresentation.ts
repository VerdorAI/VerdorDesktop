import {
  formatFileLineRangeLabel,
  hasExplicitLineRangeInText,
  type InlineLabelKind,
  type InlineLabelPresentation,
  type InlineLabelTone,
  type InlineLabelTrailing,
  type LinkCardData,
} from '@shared/types/index';
import { isLocalImageFilePath } from './ImageHoverCard';
import type { ClassifiedLinkTarget, FileLinkTarget } from './linkRouter';

export { formatFileLineRangeLabel, hasExplicitLineRangeInText };

// ==============================
// 导出行内 Label 解析输入与尾标策略
// ==============================

/**
 * {@link resolveLabelPresentation} 的输入参数。
 */
export interface ResolveLabelPresentationInput {
  /** 路由器分类后的正式链接目标（不含流式未闭合 `incomplete` 分支）。 */
  readonly route: Exclude<ClassifiedLinkTarget, { kind: 'incomplete' }>;
  /** Markdown 链接显式提供的显示文案；非空时严格作为第 2 段显示名称。 */
  readonly markdownText?: string;
  /** 是否显式标记为本地 Diff 变更引用。 */
  readonly isDiff?: boolean;
  /** 可选已预取成功的通用卡片载荷（用于无 Markdown 别名时的标题兜底及状态徽标提取）。 */
  readonly card?: LinkCardData | null;
  /** 可选插件自定义三段呈现覆写；受本地文件禁尾标硬规则与 Markdown 别名优先规则约束。 */
  readonly pluginOverride?: Partial<InlineLabelPresentation> | null;
  /** 当前命中的插件是否已启用并注册了右侧协作面板槽位（支持左键点击 0ms 直开，无徽标时不挂外跳箭头）。 */
  readonly canDirectOpenPlugin?: boolean;
}

/**
 * 本地工作区文件、文件夹、Diff 与图片语义类别集合（严禁附带尾部外跳箭头）。
 */
const LOCAL_WORKSPACE_LABEL_KINDS: ReadonlySet<InlineLabelKind> = new Set([
  'file',
  'folder',
  'diff',
  'image',
]);

/**
 * `[Renderer]` 强制执行 `design/0015 §3` 尾标语义克制硬规则。
 *
 * @remarks
 * 本地 `file` / `diff` / `image` Label **严禁显示尾部外跳箭头或任何尾部徽标**，
 * 无论插件覆写与否均强制收敛为 `null`；仅外部链接、跨会话或插件特殊目标允许保留尾标。
 *
 * @param kind - 行内标签语义类别
 * @param trailing - 期望的尾部呈现配置
 * @returns 经策略收敛后的尾部配置（本地资源恒为 `null`）
 */
export function enforceInlineLabelTrailingPolicy(
  kind: InlineLabelKind,
  trailing: InlineLabelTrailing,
): InlineLabelTrailing {
  if (LOCAL_WORKSPACE_LABEL_KINDS.has(kind)) {
    return null;
  }
  return trailing ?? null;
}

/**
 * `[Renderer]` 判断当前链接在对话正文中是否应采用「下划线 + Icon」普通外链基线渲染，
 * 而不包装为胶囊式 {@link ./InlineLabel#InlineLabel | InlineLabel}（`bugs/0091`）。
 *
 * @remarks
 * - 未命中插件规则、未提供插件覆写且服务端未由插件适配返回卡片的普通公网/通用外链
 *   （`web_og` / `fallback_tooltip`）返回 `true`，走「醒目下划线 + 尾部外链图标」基线，
 *   避免与行内代码（`` `code` ``）在正文混排时视觉打架；
 * - 命中插件规则（`plugin`）、插件覆写（`pluginOverride`）、插件动态卡片（`resolvedSource === 'plugin'`）、
 *   内置语义实体（`builtin`，如 GitHub PR/Issue、跨会话、制品）及本地工作区资源（`file`/`folder`）
 *   均返回 `false`，由对应实体/插件层升级为专属三段式胶囊 Label 或卡片。
 */
export function shouldRenderExternalLinkBaseline(params: {
  readonly route: Exclude<ClassifiedLinkTarget, { kind: 'incomplete' }>;
  readonly pluginOverride?: Partial<InlineLabelPresentation> | null;
  readonly resolvedSource?: string;
}): boolean {
  const { route, pluginOverride, resolvedSource } = params;
  if (route.kind !== 'web_og' && route.kind !== 'fallback_tooltip') {
    return false;
  }
  if (pluginOverride) {
    return false;
  }
  if (resolvedSource === 'plugin') {
    return false;
  }
  return true;
}

/**
 * `[Renderer]` 判断链接的 Markdown 文本是否属于「无显式自定义别名的裸 URL」（`design/0078 §5.3`）。
 *
 * @remarks
 * 当满足任一条件时返回 `true`（允许插件按两阶段自动转义为紧凑语义名）：
 * - 文本为空或仅空白；
 * - 文本（剥离可选尖括号 `<...>` 后）与 `href` 规范等价（忽略协议大小写、主机大小写、默认端口与尾随斜杠）；
 * - 文本自身即为一条无空白的 `http://` 或 `https://` 裸 URL；
 * - 文本等于剥离协议头后的 `href`（如 `[github.com/a/b/pull/1](https://github.com/a/b/pull/1)`）。
 *
 * 显式自定义别名（如 `计价重构 PR`、`VER-91`、`PR #251`）恒返回 `false`，确保按原文保留。
 */
export function isBareUrlLabelText(
  markdownText: string | undefined | null,
  href: string,
): boolean {
  const raw = (markdownText ?? '').trim();
  if (!raw) return true;
  const candidate = raw.startsWith('<') && raw.endsWith('>') ? raw.slice(1, -1).trim() : raw;
  if (!candidate) return true;

  const trimmedHref = href.trim();
  if (candidate === trimmedHref) return true;
  if (/^https?:\/\/\S+$/i.test(candidate)) return true;

  const normCandidate = normalizeComparableUrl(candidate);
  const normHref = normalizeComparableUrl(trimmedHref);
  if (normCandidate && normHref && normCandidate === normHref) {
    return true;
  }

  const strippedHref = trimmedHref.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const strippedCandidate = candidate.replace(/\/+$/, '');
  if (strippedHref && strippedCandidate.toLowerCase() === strippedHref.toLowerCase()) {
    return true;
  }

  return false;
}

// ==============================
// 私有文件名与插件语义名格式化辅助
// ==============================

function normalizeComparableUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    const protocol = parsed.protocol.toLowerCase();
    if (protocol !== 'http:' && protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    const port =
      (protocol === 'https:' && parsed.port === '443') ||
      (protocol === 'http:' && parsed.port === '80')
        ? ''
        : parsed.port;
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return `${protocol}//${host}${port ? `:${port}` : ''}${pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

function formatPluginCardDisplayName(card: LinkCardData | null | undefined): string {
  if (!card) return '';
  const label = card.label?.trim() ?? '';
  const end = card.end?.trim() ?? '';
  if (label && end) {
    return `${label} ${end}`;
  }
  const title = card.title?.trim() ?? '';
  if (title) return title;
  if (label) return label;
  if (end) return end;
  return '';
}

function formatPluginParamsDisplayName(
  params: Readonly<Record<string, string>> | undefined,
): string {
  if (!params) return '';
  const owner = params.owner?.trim() ?? '';
  const repo = params.repo?.trim() ?? '';
  const num = (params.number ?? params.num ?? '').trim();
  const sha = (params.sha ?? params.commit ?? '').trim();

  if (owner && repo && num) {
    return `${owner}/${repo} #${num.replace(/^#/, '')}`;
  }
  if (owner && repo && sha) {
    return `${owner}/${repo} @${sha.slice(0, 7)}`;
  }
  if (owner && repo) {
    return `${owner}/${repo}`;
  }

  const values: string[] = [];
  for (const rawVal of Object.values(params)) {
    const v = rawVal.trim();
    if (!v) continue;
    values.push(v.length > 24 ? `${v.slice(0, 12)}…` : v);
    if (values.length >= 3) break;
  }
  return values.join(' / ');
}

function formatShortFileDisplayName(file: FileLinkTarget): string {
  const normalized = file.filePath.replace(/\\/g, '/');
  const baseName = normalized.split('/').filter(Boolean).pop() || file.filePath;
  if (file.startLine === undefined) {
    return baseName;
  }
  if (file.endLine !== undefined && file.endLine !== file.startLine) {
    return `${baseName}:L${file.startLine}-${file.endLine}`;
  }
  return `${baseName}:L${file.startLine}`;
}

function formatShortFolderDisplayName(folderPath: string): string {
  const normalized = folderPath.replace(/\\/g, '/');
  if (normalized === '.' || normalized === '..' || normalized === '/') {
    return normalized;
  }
  return normalized.split('/').filter(Boolean).pop() || folderPath;
}

function defaultToneForKind(kind: InlineLabelKind): InlineLabelTone {
  switch (kind) {
    case 'file':
    case 'diff':
      return 'file';
    case 'folder':
      return 'folder';
    case 'image':
      return 'image';
    case 'session':
      return 'session';
    case 'plugin':
      return 'plugin';
    case 'link':
    default:
      return 'link';
  }
}

// ==============================
// 导出三段式行内 Label 解析器
// ==============================

/**
 * `[Renderer]` 将已分类的链接路由、Markdown 别名、卡片元数据与插件覆写解析为统一三段式
 * {@link InlineLabelPresentation} 描述符（`design/0015 §3`）。
 *
 * @remarks
 * - **Markdown 别名优先**：当 `markdownText` 非空白时，第 2 段 `displayName` 严格遵循 Markdown 输出；
 * - **色系语义隔离**：`file`/`diff`（青瓷蓝灰）、`image`（鸢尾紫）、`session`（琥珀砂）、
 *   `link`（幽篁竹绿）、`plugin`（翠绿 / 靛蓝）；
 * - **克制尾标硬规则**：`file` / `diff` / `image` 的 `trailing` 恒为 `null`；`link` / `session` /
 *   `plugin` 保留 `external-link` / `arrow-up-right` 或卡片状态微标。
 *
 * @param input - 解析上下文参数，详见 {@link ResolveLabelPresentationInput}
 * @returns 规范化的三段式行内 Label 描述符
 */
export function resolveLabelPresentation(
  input: ResolveLabelPresentationInput,
): InlineLabelPresentation {
  const { route, card, isDiff = false, pluginOverride } = input;
  const explicitMarkdownName = input.markdownText?.trim() ?? '';

  let base: InlineLabelPresentation;

  switch (route.kind) {
    case 'file': {
      const isImage = !isDiff && isLocalImageFilePath(route.file.filePath);
      const kind: InlineLabelKind = isDiff ? 'diff' : isImage ? 'image' : 'file';
      const tone: InlineLabelTone = isImage ? 'image' : 'file';
      const leadingIcon = isDiff ? 'file-diff' : isImage ? 'image' : 'file-code';
      const displayName = explicitMarkdownName || formatShortFileDisplayName(route.file);
      const formattedLineRange = !isImage
        ? formatFileLineRangeLabel(route.file.startLine, route.file.endLine)
        : undefined;
      const lineRange =
        formattedLineRange && !hasExplicitLineRangeInText(displayName, route.file.startLine)
          ? formattedLineRange
          : undefined;

      base = {
        kind,
        leadingIcon,
        displayName,
        ...(lineRange ? { lineRange } : {}),
        trailing: null,
        tone,
        targetKey: route.normalizedUrl,
      };
      break;
    }

    case 'folder': {
      base = {
        kind: 'folder',
        leadingIcon: 'folder',
        displayName: explicitMarkdownName || formatShortFolderDisplayName(route.folder.folderPath),
        trailing: null,
        tone: 'folder',
        targetKey: route.normalizedUrl,
      };
      break;
    }

    case 'builtin': {
      const { builtin } = route;
      if (builtin.kind === 'session') {
        base = {
          kind: 'session',
          leadingIcon: 'message-square',
          displayName: explicitMarkdownName || card?.title || builtin.refLabel,
          trailing: { kind: 'icon', icon: 'arrow-up-right' },
          tone: 'session',
          targetKey: route.normalizedUrl,
        };
      } else {
        base = {
          kind: 'plugin',
          leadingIcon: 'layers',
          displayName: explicitMarkdownName || card?.title || builtin.refLabel,
          trailing: { kind: 'icon', icon: 'arrow-up-right' },
          tone: 'plugin-indigo',
          targetKey: route.normalizedUrl,
        };
      }
      break;
    }

    case 'plugin': {
      const firstBadge = card?.badges[0];
      const directOpenCapable =
        input.canDirectOpenPlugin === true ||
        (input.canDirectOpenPlugin !== false &&
          Boolean(
            card?.openViewId?.trim() ||
              route.plugin.openViewIdTemplate?.trim() ||
              route.plugin.openSheet,
          ));
      const trailing: InlineLabelTrailing = firstBadge
        ? { kind: 'badge', text: firstBadge.text, tone: firstBadge.tone }
        : directOpenCapable
          ? null
          : { kind: 'icon', icon: 'arrow-up-right' };
      const hasExplicitAlias =
        Boolean(explicitMarkdownName) && !isBareUrlLabelText(explicitMarkdownName, route.href);
      const displayName = hasExplicitAlias
        ? explicitMarkdownName
        : formatPluginCardDisplayName(card) ||
          formatPluginParamsDisplayName(route.plugin.params) ||
          route.displayHost ||
          route.href;

      base = {
        kind: 'plugin',
        leadingIcon: route.plugin.icon || 'puzzle',
        displayName,
        trailing,
        tone: 'plugin',
        targetKey: route.normalizedUrl,
      };
      break;
    }

    case 'web_og':
    case 'fallback_tooltip':
    default: {
      const isHttp = /^https?:\/\//i.test(route.href);
      base = {
        kind: 'link',
        leadingIcon: 'globe',
        displayName:
          explicitMarkdownName || card?.title || route.displayHost || route.href,
        trailing: { kind: 'icon', icon: isHttp ? 'external-link' : 'arrow-up-right' },
        tone: 'link',
        targetKey: route.normalizedUrl,
      };
      break;
    }
  }

  if (!pluginOverride) {
    return {
      ...base,
      trailing: enforceInlineLabelTrailingPolicy(base.kind, base.trailing),
    };
  }

  const finalKind = pluginOverride.kind ?? base.kind;
  const finalTone = pluginOverride.tone ?? (pluginOverride.kind ? defaultToneForKind(finalKind) : base.tone);
  const finalLeading = pluginOverride.leadingIcon?.trim() || base.leadingIcon;
  const effectiveAlias =
    route.kind === 'plugin' && isBareUrlLabelText(explicitMarkdownName, route.href)
      ? ''
      : explicitMarkdownName;
  // 遵循 Markdown 显式别名优先规则；无显式 Markdown 别名（含裸 URL）时允许插件自定义显示名
  const finalDisplayName =
    effectiveAlias || pluginOverride.displayName?.trim() || base.displayName;
  const candidateTrailing =
    pluginOverride.trailing !== undefined ? pluginOverride.trailing : base.trailing;
  const targetStartLine = route.kind === 'file' ? route.file.startLine : undefined;
  const finalLineRange =
    pluginOverride.lineRange !== undefined
      ? pluginOverride.lineRange?.trim() || undefined
      : base.lineRange && !hasExplicitLineRangeInText(finalDisplayName, targetStartLine)
        ? base.lineRange
        : undefined;

  return {
    kind: finalKind,
    leadingIcon: finalLeading,
    displayName: finalDisplayName,
    ...(finalLineRange ? { lineRange: finalLineRange } : {}),
    trailing: enforceInlineLabelTrailingPolicy(finalKind, candidateTrailing),
    tone: finalTone,
    targetKey: pluginOverride.targetKey?.trim() || base.targetKey,
  };
}

/**
 * 为输入舱附件或非链接直接构造本地文件/Diff/图片/会话/外链/插件三段式 {@link InlineLabelPresentation}。
 *
 * @remarks
 * 供 Wave 2 输入舱与时间轴节点直接复用，同样内置本地资源禁尾标硬规则。
 */
export function createInlineLabelPresentation(
  params: {
    readonly kind: InlineLabelKind;
    readonly displayName: string;
    readonly lineRange?: string;
    readonly targetKey: string;
    readonly leadingIcon?: string;
    readonly tone?: InlineLabelTone;
    readonly trailing?: InlineLabelTrailing;
  },
): InlineLabelPresentation {
  const defaultLeadingMap: Record<InlineLabelKind, string> = {
    file: 'file-code',
    folder: 'folder',
    diff: 'file-diff',
    image: 'image',
    session: 'message-square',
    link: 'globe',
    plugin: 'puzzle',
  };
  const defaultTrailingMap: Record<InlineLabelKind, InlineLabelTrailing> = {
    file: null,
    folder: null,
    diff: null,
    image: null,
    session: { kind: 'icon', icon: 'arrow-up-right' },
    link: { kind: 'icon', icon: 'external-link' },
    plugin: { kind: 'icon', icon: 'arrow-up-right' },
  };

  const rawTrailing =
    params.trailing !== undefined ? params.trailing : defaultTrailingMap[params.kind];
  const trimmedLineRange = params.lineRange?.trim() || undefined;
  const finalLineRange =
    trimmedLineRange && !hasExplicitLineRangeInText(params.displayName)
      ? trimmedLineRange
      : undefined;

  return {
    kind: params.kind,
    leadingIcon: params.leadingIcon?.trim() || defaultLeadingMap[params.kind],
    displayName: params.displayName,
    ...(finalLineRange ? { lineRange: finalLineRange } : {}),
    trailing: enforceInlineLabelTrailingPolicy(params.kind, rawTrailing),
    tone: params.tone ?? defaultToneForKind(params.kind),
    targetKey: params.targetKey,
  };
}
