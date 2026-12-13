import type {
  InlineLabelKind,
  InlineLabelPresentation,
  InlineLabelTone,
  InlineLabelTrailing,
  LinkCardData,
} from '@shared/types/index';
import { isLocalImageFilePath } from './ImageHoverCard';
import type { ClassifiedLinkTarget, FileLinkTarget } from './linkRouter';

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

// ==============================
// 私有文件名格式化辅助
// ==============================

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

      base = {
        kind,
        leadingIcon,
        displayName,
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
      } else if (builtin.kind === 'artifact') {
        base = {
          kind: 'plugin',
          leadingIcon: 'layers',
          displayName: explicitMarkdownName || card?.title || builtin.refLabel,
          trailing: { kind: 'icon', icon: 'arrow-up-right' },
          tone: 'plugin-indigo',
          targetKey: route.normalizedUrl,
        };
      } else {
        const leadingIcon =
          builtin.kind === 'github_pr' ? 'git-pull-request' : 'circle-dot';
        const firstBadge = card?.badges[0];
        const trailing: InlineLabelTrailing = firstBadge
          ? { kind: 'badge', text: firstBadge.text, tone: firstBadge.tone }
          : { kind: 'icon', icon: 'external-link' };

        base = {
          kind: 'plugin',
          leadingIcon,
          displayName: explicitMarkdownName || builtin.refLabel,
          trailing,
          tone: 'plugin',
          targetKey: route.normalizedUrl,
        };
      }
      break;
    }

    case 'plugin': {
      const firstBadge = card?.badges[0];
      const trailing: InlineLabelTrailing = firstBadge
        ? { kind: 'badge', text: firstBadge.text, tone: firstBadge.tone }
        : { kind: 'icon', icon: 'arrow-up-right' };

      base = {
        kind: 'plugin',
        leadingIcon: route.plugin.icon || 'puzzle',
        displayName:
          explicitMarkdownName || card?.title || route.displayHost || route.href,
        trailing,
        tone: 'plugin-indigo',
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
  // 遵循 Markdown 显式别名优先规则；无显式 Markdown 文案时允许插件自定义显示名
  const finalDisplayName =
    explicitMarkdownName || pluginOverride.displayName?.trim() || base.displayName;
  const candidateTrailing =
    pluginOverride.trailing !== undefined ? pluginOverride.trailing : base.trailing;

  return {
    kind: finalKind,
    leadingIcon: finalLeading,
    displayName: finalDisplayName,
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

  return {
    kind: params.kind,
    leadingIcon: params.leadingIcon?.trim() || defaultLeadingMap[params.kind],
    displayName: params.displayName,
    trailing: enforceInlineLabelTrailingPolicy(params.kind, rawTrailing),
    tone: params.tone ?? defaultToneForKind(params.kind),
    targetKey: params.targetKey,
  };
}
