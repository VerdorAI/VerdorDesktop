/**
 * `[Renderer]` 三段式行内 Label 呈现推导、本地资源禁尾标硬规则与插件状态前导图标语义解析模块。
 *
 * @remarks
 * 承接 `design/0015 §3`（尾标克制与禁止 Label 嵌套 Label）、`design/0078`（通用实体状态图标派生与两阶段裸 URL 语义转义）。
 */

import {
  formatFileLineRangeLabel,
  hasExplicitLineRangeInText,
  type InlineLabelIconTone,
  type InlineLabelKind,
  type InlineLabelPresentation,
  type InlineLabelTone,
  type InlineLabelTrailing,
  type LinkCardBadgeData,
  type LinkCardData,
  type LinkCardToneKind,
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
  'skill',
]);

/**
 * `[Renderer]` 强制执行 `design/0015 §3` 尾标语义克制与「禁止 Label 嵌套 Label」硬规则。
 *
 * @remarks
 * - 本地 `file` / `folder` / `diff` / `image` Label **严禁显示尾部外跳箭头或任何尾部内容**；
 * - 所有类型的 `InlineLabel` **严禁渲染尾部嵌套状态 Badge**（防御旧数据或运行期动态注入 `{ kind: 'badge' }`），
 *   实体状态统一通过前导图标类型与 {@link InlineLabelIconTone} 直接表达。
 *
 * @param kind - 行内标签语义类别
 * @param trailing - 期望的尾部呈现配置
 * @returns 经策略收敛后的尾部配置（仅允许轻量图标或 `null`）
 */
export function enforceInlineLabelTrailingPolicy(
  kind: InlineLabelKind,
  trailing: InlineLabelTrailing,
): InlineLabelTrailing {
  if (LOCAL_WORKSPACE_LABEL_KINDS.has(kind)) {
    return null;
  }
  if (!trailing || (trailing as { readonly kind?: string }).kind !== 'icon') {
    return null;
  }
  return trailing;
}

/**
 * 插件实体前导图标类型与状态语义色派生结果。
 */
export interface PluginLeadingIconState {
  /** 最终渲染的前导图标名称（如 `git-pull-request` / `git-merge` / `git-pull-request-closed` / `git-pull-request-draft`）。 */
  readonly leadingIcon: string;
  /** 可选语义状态色调（未确认或中性实体返回 `undefined`，继承胶囊文字色）。 */
  readonly leadingIconTone?: InlineLabelIconTone;
}

function normalizeLeadingIconKey(raw: string | undefined | null): string {
  if (!raw) return '';
  return raw
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[_\s]+/g, '-');
}

function mapCardToneToIconTone(tone: LinkCardToneKind | undefined): InlineLabelIconTone | undefined {
  switch (tone) {
    case 'primary':
      return 'success';
    case 'destructive':
      return 'danger';
    case 'amber':
      return 'amber';
    case 'muted':
      return 'muted';
    case 'default':
    default:
      return undefined;
  }
}

/**
 * `[Renderer]` 从插件链接卡片首条状态徽章或规则默认图标，推导行内 Label 的前导状态图标与语义色。
 *
 * @remarks
 * 保持 100% 通用语义解析（零业务插件 ID 硬编码），完整覆盖：
 * - PR 实体：Open（绿 `git-pull-request`）、Merged（紫 `git-merge`）、Closed（红 `git-pull-request-closed`）、Draft（灰 `git-pull-request-draft`）；
 * - Issue 实体：Open（绿 `circle-dot`）、Completed（紫 `circle-check`）、Not Planned（灰 `circle-slash`）；
 * - Commit 与离线未知占位：保持中性不误报绿/红；
 * - 同时向后兼容旧版仅下发泛化 `git-pull-request` / `circle-dot` 图标但携带状态文本的守护进程。
 */
export function resolvePluginLeadingIconState(params: {
  readonly badge?: Pick<LinkCardBadgeData, 'text' | 'tone' | 'icon'> | null;
  readonly fallbackIcon?: string;
}): PluginLeadingIconState {
  const { badge, fallbackIcon } = params;
  const rawIcon = (badge?.icon?.trim() || fallbackIcon?.trim() || 'puzzle').trim();
  const iconNorm = normalizeLeadingIconKey(rawIcon);
  const textNorm = (badge?.text ?? '').trim().toLowerCase();
  const isGenericPlaceholder = textNorm === 'pr' || textNorm === 'issue' || textNorm === 'commit';

  const isPrFamily =
    iconNorm === 'pr' ||
    iconNorm === 'git-pull-request' ||
    iconNorm === 'git-pull-request-closed' ||
    iconNorm === 'git-pull-request-draft' ||
    iconNorm === 'git-merge' ||
    iconNorm === 'pr-open' ||
    iconNorm === 'pr-merged' ||
    iconNorm === 'pr-closed' ||
    iconNorm === 'pr-draft';

  if (isPrFamily) {
    if (
      iconNorm === 'git-merge' ||
      iconNorm === 'pr-merged' ||
      textNorm === 'merged' ||
      textNorm === '已合并'
    ) {
      return { leadingIcon: 'git-merge', leadingIconTone: 'purple' };
    }
    if (
      iconNorm === 'git-pull-request-closed' ||
      iconNorm === 'pr-closed' ||
      badge?.tone === 'destructive' ||
      textNorm === 'closed' ||
      textNorm === '已关闭'
    ) {
      return { leadingIcon: 'git-pull-request-closed', leadingIconTone: 'danger' };
    }
    if (
      iconNorm === 'git-pull-request-draft' ||
      iconNorm === 'pr-draft' ||
      textNorm === 'draft' ||
      textNorm === '草稿'
    ) {
      return { leadingIcon: 'git-pull-request-draft', leadingIconTone: 'muted' };
    }
    if (
      iconNorm === 'pr-open' ||
      (!isGenericPlaceholder &&
        (badge?.tone === 'primary' || textNorm === 'open' || textNorm === '开放中'))
    ) {
      return { leadingIcon: 'git-pull-request', leadingIconTone: 'success' };
    }
    return { leadingIcon: 'git-pull-request' };
  }

  const isIssueFamily =
    iconNorm === 'issue' ||
    iconNorm === 'circle-dot' ||
    iconNorm === 'circle-check' ||
    (iconNorm === 'check-circle-2' && badge?.tone !== 'primary') ||
    iconNorm === 'circle-slash' ||
    iconNorm === 'issue-open' ||
    iconNorm === 'issue-closed' ||
    iconNorm === 'issue-not-planned';

  if (isIssueFamily) {
    if (iconNorm === 'circle-slash' || iconNorm === 'issue-not-planned') {
      return { leadingIcon: 'circle-slash', leadingIconTone: 'muted' };
    }
    if (
      iconNorm === 'circle-check' ||
      iconNorm === 'check-circle-2' ||
      iconNorm === 'issue-closed' ||
      textNorm === 'closed' ||
      textNorm === '已关闭' ||
      textNorm === 'completed' ||
      textNorm === '已完成'
    ) {
      return { leadingIcon: 'circle-check', leadingIconTone: 'purple' };
    }
    if (
      iconNorm === 'issue-open' ||
      (!isGenericPlaceholder &&
        (badge?.tone === 'primary' || textNorm === 'open' || textNorm === '开放中'))
    ) {
      return { leadingIcon: 'circle-dot', leadingIconTone: 'success' };
    }
    return { leadingIcon: 'circle-dot' };
  }

  if (iconNorm === 'commit' || iconNorm === 'git-commit' || iconNorm === 'git-commit-horizontal') {
    return { leadingIcon: 'git-commit-horizontal' };
  }

  const isActionFamily =
    iconNorm === 'play' ||
    iconNorm === 'check-circle-2' ||
    iconNorm === 'action-success' ||
    iconNorm === 'action-pass' ||
    iconNorm === 'action-failure' ||
    iconNorm === 'action-fail' ||
    iconNorm === 'action-running' ||
    iconNorm === 'action-queued' ||
    iconNorm === 'action-pending' ||
    iconNorm === 'action-cancelled' ||
    iconNorm === 'action-skipped' ||
    iconNorm === 'loader-2' ||
    iconNorm === 'x-circle' ||
    iconNorm === 'minus-circle';

  if (isActionFamily) {
    if (
      iconNorm === 'action-failure' ||
      iconNorm === 'action-fail' ||
      iconNorm === 'x-circle' ||
      badge?.tone === 'destructive'
    ) {
      return { leadingIcon: 'x-circle', leadingIconTone: 'danger' };
    }
    if (
      iconNorm === 'action-running' ||
      iconNorm === 'action-queued' ||
      iconNorm === 'action-pending' ||
      iconNorm === 'loader-2' ||
      badge?.tone === 'amber'
    ) {
      return { leadingIcon: 'loader-2', leadingIconTone: 'amber' };
    }
    if (
      iconNorm === 'action-success' ||
      iconNorm === 'action-pass' ||
      iconNorm === 'check-circle-2' ||
      (!isGenericPlaceholder && badge?.tone === 'primary')
    ) {
      return { leadingIcon: 'check-circle-2', leadingIconTone: 'success' };
    }
    if (
      iconNorm === 'action-cancelled' ||
      iconNorm === 'action-skipped' ||
      iconNorm === 'minus-circle' ||
      textNorm === 'cancelled' ||
      textNorm === 'canceled' ||
      textNorm === '已取消' ||
      textNorm === 'skipped' ||
      textNorm === '已跳过' ||
      (badge?.tone === 'muted' && textNorm !== '' && textNorm !== 'action')
    ) {
      return { leadingIcon: 'minus-circle', leadingIconTone: 'muted' };
    }
    if (textNorm === 'action') {
      return { leadingIcon: 'play' };
    }
    const mappedActionTone = mapCardToneToIconTone(badge?.tone);
    return {
      leadingIcon: 'play',
      ...(mappedActionTone ? { leadingIconTone: mappedActionTone } : {}),
    };
  }

  const mappedTone = !isGenericPlaceholder ? mapCardToneToIconTone(badge?.tone) : undefined;
  return {
    leadingIcon: rawIcon,
    ...(mappedTone ? { leadingIconTone: mappedTone } : {}),
  };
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
  // 当 `label` 已携带实体编号或提交哈希（如 `verdor-ai/verdor-desktop · #142`、`repo · 8a96102`）时，
  // `end` 存放的是相对时间（如 `2 小时前`），行内标签只保留紧凑实体标识，不拼入相对时间。
  if (label && /\s+·\s+(?:#\d+|@?[0-9a-f]{7,}|[A-Z][A-Z0-9]+-\d+)$/i.test(label)) {
    return label.replace(/\s+·\s+/, ' ');
  }
  if (card.template === 'grid' && label && end) {
    return `${label} · ${end}`;
  }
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
    case 'shell':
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
      // 禁止 Label 嵌套 Label：状态改由前导图标类型 + 语义色表达，尾部不再套状态徽标胶囊
      const trailing: InlineLabelTrailing = directOpenCapable
        ? null
        : { kind: 'icon', icon: 'arrow-up-right' };
      const leadingState = resolvePluginLeadingIconState({
        badge: firstBadge,
        fallbackIcon: route.plugin.icon || 'puzzle',
      });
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
        leadingIcon: leadingState.leadingIcon,
        ...(leadingState.leadingIconTone ? { leadingIconTone: leadingState.leadingIconTone } : {}),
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
  const finalLeadingIconTone =
    pluginOverride.leadingIconTone !== undefined
      ? pluginOverride.leadingIconTone
      : base.leadingIconTone;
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
    ...(finalLeadingIconTone ? { leadingIconTone: finalLeadingIconTone } : {}),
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
 * 供 Wave 2 输入舱与时间轴节点直接复用，同样内置本地资源禁尾标与禁嵌套 Badge 硬规则。
 */
export function createInlineLabelPresentation(
  params: {
    readonly kind: InlineLabelKind;
    readonly displayName: string;
    readonly lineRange?: string;
    readonly targetKey: string;
    readonly leadingIcon?: string;
    readonly leadingIconTone?: InlineLabelIconTone;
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
    shell: 'square-terminal',
    skill: 'sparkles',
  };
  const defaultTrailingMap: Record<InlineLabelKind, InlineLabelTrailing> = {
    file: null,
    folder: null,
    diff: null,
    image: null,
    session: { kind: 'icon', icon: 'arrow-up-right' },
    link: { kind: 'icon', icon: 'external-link' },
    plugin: { kind: 'icon', icon: 'arrow-up-right' },
    shell: null,
    skill: null,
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
    ...(params.leadingIconTone ? { leadingIconTone: params.leadingIconTone } : {}),
    displayName: params.displayName,
    ...(finalLineRange ? { lineRange: finalLineRange } : {}),
    trailing: enforceInlineLabelTrailingPolicy(params.kind, rawTrailing),
    tone: params.tone ?? defaultToneForKind(params.kind),
    targetKey: params.targetKey,
  };
}
