/**
 * `[Renderer]` 六模板统一链接预览卡片组件（5 内置模板 + `custom-canvas` 双轨安全画布）与多候选切换条模块。
 *
 * @remarks
 * 承接 `design/0015`（统一光学壳体与五内置卡片模板）、`design/0078`（v2.1 零 CSP 头像展示、跨仓候选切换器与
 * `custom-canvas` 声明式 SDUI / `verdor-plugin://<originHash>/` 安全受控画布）与 `spec/0005`、`spec/0008`。
 */

import * as React from 'react';
import {
  ArrowUpRight,
  CircleCheck,
  CircleDot,
  CircleSlash,
  FileText,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Globe,
  Hash,
  Layers,
  Link2,
  Puzzle,
  Sparkles,
} from 'lucide-react';
import {
  computePluginOriginHash,
  LINK_CARD_LIMITS,
  normalizePluginViewDocument,
  normalizePluginViewNode,
  type InlineLabelIconTone,
  type LinkCardAuthorData,
  type LinkCardBadgeData,
  type LinkCardCanvasSlotData,
  type LinkCardData,
  type LinkCardDiffStatsData,
  type LinkCardFieldData,
  type LinkCardToneKind,
  type PluginViewDocumentDto,
  type PreviewLinkSourceKind,
} from '@shared/types/index';
import { SduiRenderer } from '@/features/plugins/sdui/SduiRenderer';
import { parseStateJsonSafe } from '@/features/plugins/sdui/viewCache';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';

// ==============================
// 导出卡片属性与语义色板映射
// ==============================

/**
 * 缺省编号（如 `#1234`）跨多仓匹配时的单条候选切换项描述符。
 */
export interface LinkCardCandidateOption {
  /** 候选唯一标识（如完整仓库名 `owner/repo`）。 */
  readonly id: string;
  /** 切换按钮显示的紧凑标签（如短仓库名 `VerdorDesktop`）。 */
  readonly label: string;
  /** 可选次级提示（如完整 `owner/repo`）。 */
  readonly title?: string;
  /** 可选语义状态图标（如 `git-pull-request` / `git-merge` / `circle-dot`）。 */
  readonly icon?: string;
  /** 可选语义状态图标色调。 */
  readonly iconTone?: InlineLabelIconTone;
}

/**
 * 悬浮卡片顶部的多候选切换条配置（用于缺省 `#编号` 跨仓消歧，零原生 `<select>`）。
 */
export interface LinkCardCandidateSwitcher {
  /** 全部可切换候选列表（已按 Open 优先排好序）。 */
  readonly items: readonly LinkCardCandidateOption[];
  /** 当前正在展示的候选 ID。 */
  readonly activeId: string;
  /** 用户点击切换其他候选时的回调。 */
  readonly onSelect: (id: string) => void;
}

/**
 * {@link UniversalLinkCard} 六模板统一链接预览卡片组件属性（5 内置模板 + `custom-canvas` 插件画布）。
 */
export interface UniversalLinkCardProps {
  /** 经协议层归一化与裁剪的 {@link LinkCardData} 卡片数据。 */
  readonly card: LinkCardData;
  /** 链接解析来源类别，用于在无领先徽章时选择顶部来源图标。 */
  readonly source?: PreviewLinkSourceKind;
  /** 可选来源图标提示（如插件规则声明的 `GitPullRequest` / `CircleDot` / `git-commit-horizontal`）。 */
  readonly iconHint?: string;
  /** 由插件解析产生卡片时关联的插件标识（也用于构造 `verdor-plugin://` 安全画布源）。 */
  readonly pluginId?: string;
  /**
   * 是否启用只读惰性嵌入模式（例如嵌于右键菜单顶部预览头，禁用交互与文本选择）。
   *
   * @defaultValue `false`
   */
  readonly inert?: boolean;
  /** 可选多候选切换器（缺省 `#编号` 命中多个仓库时显示于卡片顶部，支持原地切换预览）。 */
  readonly candidateSwitcher?: LinkCardCandidateSwitcher;
  /** 点击插件卡片打开动作按钮时的回调。 */
  readonly onOpenPlugin?: (pluginId?: string, canonicalUrl?: string) => void;
  /** 点击通用卡片打开网页动作时的回调（默认在右侧协作浏览器展开）。 */
  readonly onOpenInRightSide?: () => void;
  /** 追加至卡片根容器的自定义 CSS 类名。 */
  readonly className?: string;
}

/**
 * 链接卡片徽章的语义配色 CSS 变量令牌组合。
 */
export interface LinkCardToneTokens {
  /** 前景文字颜色（引用 CSS 变量）。 */
  readonly color: string;
  /** 半透明或中性背景色。 */
  readonly backgroundColor: string;
  /** 边框描边颜色。 */
  readonly borderColor: string;
}

/**
 * `[Renderer]` 将语义色调枚举映射为 Biyori / Ink Bamboo 双主题 CSS 自定义属性令牌。
 *
 * @param tone - 卡片徽章语义色调枚举
 * @returns 包含前景、背景与边框 CSS 表达式的 {@link LinkCardToneTokens}
 */
export function getLinkCardToneStyle(tone: LinkCardToneKind): LinkCardToneTokens {
  switch (tone) {
    case 'primary':
      return {
        color: 'var(--emphasis)',
        backgroundColor: 'color-mix(in srgb, var(--emphasis) 13%, transparent)',
        borderColor: 'color-mix(in srgb, var(--emphasis) 34%, transparent)',
      };
    case 'amber':
      return {
        color: 'var(--verdor-amber)',
        backgroundColor: 'color-mix(in srgb, var(--verdor-amber) 14%, transparent)',
        borderColor: 'color-mix(in srgb, var(--verdor-amber) 38%, transparent)',
      };
    case 'destructive':
      return {
        color: 'var(--destructive)',
        backgroundColor: 'color-mix(in srgb, var(--destructive) 12%, transparent)',
        borderColor: 'color-mix(in srgb, var(--destructive) 36%, transparent)',
      };
    case 'muted':
      return {
        color: 'var(--muted-foreground)',
        backgroundColor: 'var(--muted)',
        borderColor: 'var(--border)',
      };
    case 'default':
    default:
      return {
        color: 'var(--foreground)',
        backgroundColor: 'var(--secondary)',
        borderColor: 'var(--border)',
      };
  }
}

// ==============================
// 导出画布解析、插件安全协议源与作者首字母辅助
// ==============================

const SAFE_PLUGIN_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

/** `custom-canvas` 轻量 `<iframe>` 加载超时自动回退阈值（毫秒）。 */
export const CUSTOM_CANVAS_IFRAME_TIMEOUT_MS = 2_500;

/**
 * 从作者显示名提取最多 2 字符首字母徽标（如 `xiao_lfeng` → `XL`，`Alice Chen` → `AC`）。
 *
 * @param name - 作者名称字符串
 * @returns 大写首字母缩写；名称为空时回退 `'?'`
 */
export function deriveAuthorInitials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';
  const tokens = trimmed.split(/[\s._-]+/).filter(Boolean);
  if (tokens.length >= 2) {
    return `${tokens[0][0] ?? ''}${tokens[1][0] ?? ''}`.toUpperCase();
  }
  return trimmed.slice(0, 2).toUpperCase();
}

/**
 * 解析并归一化 `custom-canvas` 提供的 `sduiViewJson` 声明式视图字符串。
 *
 * @remarks
 * 同时兼容完整 `PluginViewDocument`（含 `root` 字段）与精简单 `ViewNode`（含 `kind` 字段）两种 JSON 形态；
 * 任何 JSON 语法错误或空结构均安全返回 `null`，不抛出异常。
 *
 * @param rawJson - `canvasSlot.sduiViewJson` 原始字符串
 * @returns 可直接交付 {@link SduiRenderer} 的规范化视图文档，或 `null`
 */
export function parseCustomCanvasSduiDocument(
  rawJson: string | undefined | null,
): PluginViewDocumentDto | null {
  if (!rawJson || typeof rawJson !== 'string') return null;
  const trimmed = rawJson.trim();
  if (!trimmed) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  // 1. 完整文档形态：包含 root 对象
  if (record.root && typeof record.root === 'object') {
    const doc = normalizePluginViewDocument(record);
    return doc?.root ? doc : null;
  }

  // 2. 轻量单节点形态：直接以 ViewNode 作为画布根节点
  if (typeof record.kind === 'string' && record.kind.trim().length > 0) {
    const rootNode = normalizePluginViewNode(record);
    if (!rootNode) return null;
    return {
      viewId: rootNode.id || 'link-card-canvas',
      layoutHash: '',
      dataRev: 0,
      title: '',
      subtitle: '',
      stateJson: typeof record.stateJson === 'string' ? record.stateJson : '{}',
      root: rootNode,
      footerActions: [],
    };
  }

  return null;
}

/**
 * 校验并构造 `custom-canvas` 受控轻量 `<iframe sandbox="allow-scripts">` 的按 `(daemonId, pluginId)` 隔离的 `verdor-plugin://<originHash>/` 地址。
 *
 * @remarks
 * 严禁路径穿越（`..` / `%2e%2e`）、反斜杠、空字节及绝对协议注入；仅当 `pluginId` 与 `iframePath`
 * 同时合法时返回 `verdor-plugin://<originHash>/<iframePath>`，否则返回 `null`。
 *
 * @param pluginId - 关联插件唯一标识
 * @param iframePath - 槽位声明的相对资产路径
 * @param daemonId - 归属守护进程 ID（缺省回退 `'local'`）
 * @returns 合法的按设备与插件隔离的 `verdor-plugin://` URL 或 `null`
 */
export function buildSafePluginCanvasIframeSrc(
  pluginId: string | undefined | null,
  iframePath: string | undefined | null,
  daemonId = 'local',
): string | null {
  if (!pluginId || !iframePath) return null;
  const cleanPluginId = pluginId.trim();
  if (!SAFE_PLUGIN_ID_RE.test(cleanPluginId)) return null;

  const trimmedPath = iframePath.trim().replace(/^\.\//, '');
  if (!trimmedPath) return null;
  if (
    /[\0\\]/.test(trimmedPath) ||
    trimmedPath.startsWith('/') ||
    trimmedPath.startsWith('//') ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmedPath) ||
    /(?:^|\/)\.\.(?:\/|$)|%2e%2e/i.test(trimmedPath)
  ) {
    return null;
  }

  try {
    const decoded = decodeURIComponent(trimmedPath);
    if (
      /[\0\\]/.test(decoded) ||
      decoded.startsWith('/') ||
      decoded.startsWith('//') ||
      /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(decoded) ||
      /(?:^|\/)\.\.(?:\/|$)/.test(decoded)
    ) {
      return null;
    }
  } catch {
    return null;
  }

  const originHash = computePluginOriginHash((daemonId || 'local').trim() || 'local', cleanPluginId);
  return `verdor-plugin://${originHash}/${trimmedPath}`;
}

// ==============================
// 私有图标选择、分块元信息与双轨画布渲染子组件
// ==============================

function normalizeIconHint(iconHint: string | undefined): string {
  if (!iconHint) return '';
  return iconHint.trim().toLowerCase().replace(/[-_\s]+/g, '');
}

function renderSourceIcon(source?: PreviewLinkSourceKind, iconHint?: string): React.ReactNode {
  const cls = 'size-3.5 shrink-0 text-muted-foreground';
  switch (normalizeIconHint(iconHint)) {
    case 'gitpullrequest':
    case 'pr':
    case 'propen':
      return <GitPullRequest className={cls} strokeWidth={1.75} />;
    case 'gitpullrequestclosed':
    case 'prclosed':
      return <GitPullRequestClosed className={cls} strokeWidth={1.75} />;
    case 'gitpullrequestdraft':
    case 'prdraft':
      return <GitPullRequestDraft className={cls} strokeWidth={1.75} />;
    case 'gitmerge':
    case 'prmerged':
      return <GitMerge className={cls} strokeWidth={1.75} />;
    case 'gitcommithorizontal':
    case 'gitcommit':
    case 'commit':
      return <GitCommitHorizontal className={cls} strokeWidth={1.75} />;
    case 'circledot':
    case 'issue':
    case 'issueopen':
      return <CircleDot className={cls} strokeWidth={1.75} />;
    case 'circlecheck':
    case 'checkcircle2':
    case 'issueclosed':
      return <CircleCheck className={cls} strokeWidth={1.75} />;
    case 'circleslash':
    case 'issuenotplanned':
      return <CircleSlash className={cls} strokeWidth={1.75} />;
    case 'file':
    case 'filetext':
      return <FileText className={cls} strokeWidth={1.75} />;
    case 'artifact':
    case 'layers':
      return <Layers className={cls} strokeWidth={1.75} />;
    case 'hash':
      return <Hash className={cls} strokeWidth={1.75} />;
    default:
      break;
  }

  switch (source) {
    case 'plugin':
      return <Puzzle className={cls} strokeWidth={1.75} />;
    case 'builtin':
      return <Sparkles className={cls} strokeWidth={1.75} />;
    case 'web_og':
      return <Globe className={cls} strokeWidth={1.75} />;
    default:
      return <Link2 className={cls} strokeWidth={1.75} />;
  }
}

function renderBadgeIcon(iconHint?: string, className = 'size-3 shrink-0'): React.ReactNode {
  switch (normalizeIconHint(iconHint)) {
    case 'gitpullrequest':
    case 'pr':
    case 'propen':
      return <GitPullRequest className={className} strokeWidth={1.8} aria-hidden="true" />;
    case 'gitpullrequestclosed':
    case 'prclosed':
      return <GitPullRequestClosed className={className} strokeWidth={1.8} aria-hidden="true" />;
    case 'gitpullrequestdraft':
    case 'prdraft':
      return <GitPullRequestDraft className={className} strokeWidth={1.8} aria-hidden="true" />;
    case 'gitmerge':
    case 'prmerged':
      return <GitMerge className={className} strokeWidth={1.8} aria-hidden="true" />;
    case 'gitcommithorizontal':
    case 'gitcommit':
    case 'commit':
      return <GitCommitHorizontal className={className} strokeWidth={1.8} aria-hidden="true" />;
    case 'circledot':
    case 'issue':
    case 'issueopen':
      return <CircleDot className={className} strokeWidth={1.8} aria-hidden="true" />;
    case 'circlecheck':
    case 'checkcircle2':
    case 'issueclosed':
      return <CircleCheck className={className} strokeWidth={1.8} aria-hidden="true" />;
    case 'circleslash':
    case 'issuenotplanned':
      return <CircleSlash className={className} strokeWidth={1.8} aria-hidden="true" />;
    default:
      return null;
  }
}

function getToneAccentColor(tone: LinkCardToneKind, iconHint?: string): string {
  const normIcon = normalizeIconHint(iconHint);
  if (
    tone === 'default' &&
    (normIcon === 'gitmerge' ||
      normIcon === 'prmerged' ||
      normIcon === 'circlecheck' ||
      normIcon === 'checkcircle2' ||
      normIcon === 'issueclosed')
  ) {
    return 'var(--label-plugin-indigo, var(--verdor-plum))';
  }
  switch (tone) {
    case 'primary':
      return 'var(--verdor-done)';
    case 'amber':
      return 'var(--verdor-amber)';
    case 'destructive':
      return 'var(--destructive)';
    case 'muted':
      return 'var(--muted-foreground)';
    case 'default':
    default:
      return 'var(--verdor-lapis)';
  }
}

function ToneBadge({
  badge,
  compact = false,
}: {
  readonly badge: LinkCardBadgeData;
  readonly compact?: boolean;
}) {
  const accentColor = getToneAccentColor(badge.tone, badge.icon);
  const badgeIcon = renderBadgeIcon(badge.icon, 'size-3 shrink-0');
  return (
    <span
      data-slot="link-card-badge"
      data-tone={badge.tone}
      className={cn(
        'inline-flex max-w-full items-center rounded-sm bg-foreground/[0.055] font-medium leading-none text-foreground/80 select-none',
        compact ? 'h-[18px] gap-1 px-[5px] text-[10px]' : 'h-5 gap-[5px] px-1.5 text-[11px]',
      )}
    >
      {badgeIcon ? (
        <span style={{ color: accentColor }} className="inline-flex shrink-0 items-center">
          {badgeIcon}
        </span>
      ) : (
        <span
          aria-hidden="true"
          style={{ backgroundColor: accentColor }}
          className={cn('shrink-0 rounded-full', compact ? 'size-[5px]' : 'size-[5.5px]')}
        />
      )}
      <span className="truncate">{badge.text}</span>
    </span>
  );
}

function InlineFieldsRow({ fields }: { readonly fields: readonly LinkCardFieldData[] }) {
  if (fields.length === 0) return null;
  return (
    <div
      data-slot="link-card-fields"
      className="mt-3 flex min-h-3.5 flex-wrap items-center gap-x-1.5 gap-y-1 text-[11.5px] leading-none text-muted-foreground"
    >
      {fields.map((field, idx) => (
        <React.Fragment key={`${field.label}-${idx}`}>
          {idx > 0 ? (
            <span aria-hidden="true" className="text-muted-foreground/55">
              ·
            </span>
          ) : null}
          <span className="inline-flex min-w-0 items-center gap-1">
            {field.label ? <span className="shrink-0 text-muted-foreground/80">{field.label}</span> : null}
            {field.value ? (
              <span
                className={cn(
                  'truncate text-foreground/85',
                  field.mono ? 'font-mono text-[11px] tabular' : '',
                )}
              >
                {field.value}
              </span>
            ) : null}
          </span>
        </React.Fragment>
      ))}
    </div>
  );
}

function ReferenceAuthorInline({ author }: { readonly author: LinkCardAuthorData }) {
  const initials = deriveAuthorInitials(author.name);
  return (
    <div data-slot="reference-author-block" className="flex min-w-0 items-center gap-[7px]">
      {author.avatarDataUrl ? (
        <img
          src={author.avatarDataUrl}
          alt={author.name || 'author'}
          data-slot="reference-author-avatar"
          referrerPolicy="no-referrer"
          draggable={false}
          className="size-[18px] shrink-0 rounded-full object-cover ring-1 ring-border/70"
        />
      ) : (
        <span
          data-slot="reference-author-initials"
          aria-hidden="true"
          className="flex size-[18px] shrink-0 items-center justify-center rounded-full bg-[var(--verdor-lapis)]/16 text-[9px] font-semibold tracking-tight text-[var(--verdor-lapis)]"
        >
          {initials}
        </span>
      )}
      <span className="truncate font-mono text-[11.5px] font-medium text-foreground/85">
        {author.name || 'Unknown'}
      </span>
    </div>
  );
}

function ReferenceDiffInline({ diffStats }: { readonly diffStats: LinkCardDiffStatsData }) {
  const total = diffStats.additions + diffStats.deletions;
  const addBlocks =
    total <= 0
      ? 0
      : diffStats.additions === 0
        ? 0
        : diffStats.deletions === 0
          ? 5
          : Math.max(1, Math.min(4, Math.round((diffStats.additions / total) * 5)));
  const delBlocks = total <= 0 ? 0 : 5 - addBlocks;

  return (
    <div
      data-slot="reference-diff-block"
      className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] font-semibold tabular"
    >
      <span data-slot="diff-additions" style={{ color: 'var(--diff-add-fg)' }}>
        +{diffStats.additions}
      </span>
      <span data-slot="diff-deletions" style={{ color: 'var(--diff-del-fg)' }}>
        -{diffStats.deletions}
      </span>
      {total > 0 ? (
        <span className="ml-0.5 inline-flex shrink-0 items-center gap-0.5" aria-hidden="true">
          {Array.from({ length: addBlocks }).map((_, i) => (
            <span
              key={`add-${i}`}
              style={{ backgroundColor: 'var(--diff-add-fg)' }}
              className="h-2 w-[3px] rounded-xs"
            />
          ))}
          {Array.from({ length: delBlocks }).map((_, i) => (
            <span
              key={`del-${i}`}
              style={{ backgroundColor: 'var(--diff-del-fg)' }}
              className="h-2 w-[3px] rounded-xs"
            />
          ))}
        </span>
      ) : null}
    </div>
  );
}

function ReferenceMetaBlocks({
  author,
  diffStats,
  badges,
  fields,
}: {
  readonly author?: LinkCardAuthorData;
  readonly diffStats?: LinkCardDiffStatsData;
  readonly badges: readonly LinkCardBadgeData[];
  readonly fields: readonly LinkCardFieldData[];
}) {
  const hasStreamRow = Boolean(author || diffStats);
  const hasBadges = badges.length > 0;
  const hasFields = fields.length > 0;
  if (!hasStreamRow && !hasBadges && !hasFields) return null;

  return (
    <div data-slot="reference-meta-blocks" className="mt-3 space-y-2.5">
      {hasStreamRow ? (
        <div className="flex items-center justify-between gap-2.5 text-[11.5px]">
          {author ? <ReferenceAuthorInline author={author} /> : <span />}
          {diffStats ? <ReferenceDiffInline diffStats={diffStats} /> : null}
        </div>
      ) : null}

      {hasBadges ? (
        <div className="flex flex-wrap gap-1.5">
          {badges.map((badge, idx) => (
            <ToneBadge key={`${badge.text}-${idx}`} badge={badge} />
          ))}
        </div>
      ) : null}

      {hasFields ? (
        <div className="flex min-h-3.5 flex-wrap items-center gap-x-1.5 gap-y-1 text-[11.5px] leading-none text-muted-foreground">
          {fields.map((field, idx) => (
            <React.Fragment key={`${field.label}-${idx}`}>
              {idx > 0 ? (
                <span aria-hidden="true" className="text-muted-foreground/55">
                  ·
                </span>
              ) : null}
              <span
                data-slot="reference-field-block"
                className="inline-flex min-w-0 items-center gap-1"
              >
                {field.label ? (
                  <span className="shrink-0 text-muted-foreground/75">{field.label}</span>
                ) : null}
                {field.value ? (
                  <span
                    className={cn(
                      'truncate font-medium text-foreground/85',
                      field.mono ? 'font-mono text-[11px] tabular' : '',
                    )}
                  >
                    {field.value}
                  </span>
                ) : null}
              </span>
            </React.Fragment>
          ))}
        </div>
      ) : null}
    </div>
  );
}

class CanvasSduiErrorBoundary extends React.Component<
  { readonly children: React.ReactNode; readonly fallback: React.ReactNode },
  { readonly failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

type CustomCanvasTrack = 'sdui' | 'iframe' | 'fallback';

function CustomCanvasCard({
  card,
  pluginId,
  inert,
  onOpenPlugin,
}: {
  readonly card: LinkCardData;
  readonly pluginId?: string;
  readonly inert: boolean;
  readonly onOpenPlugin?: (pluginId?: string, canonicalUrl?: string) => void;
}) {
  const slot: LinkCardCanvasSlotData = card.canvasSlot ?? {
    maxHeightPx: LINK_CARD_LIMITS.canvasDefaultHeightPx,
  };
  const maxHeightPx = Math.min(
    LINK_CARD_LIMITS.canvasMaxHeightPx,
    Math.max(LINK_CARD_LIMITS.canvasMinHeightPx, slot.maxHeightPx || LINK_CARD_LIMITS.canvasDefaultHeightPx),
  );

  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId ?? s.activeNodeId);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const handshakeDaemonId = useConnectionStore((s) => s.connection.handshake?.daemonId);
  const targetDaemonId =
    (focusedNodeId ? devicesById[focusedNodeId]?.daemonId : undefined) ||
    handshakeDaemonId ||
    focusedNodeId ||
    'local';

  const sduiDoc = React.useMemo(
    () => parseCustomCanvasSduiDocument(slot.sduiViewJson),
    [slot.sduiViewJson],
  );
  const fallbackIframeSrc = React.useMemo(
    () => buildSafePluginCanvasIframeSrc(pluginId, slot.iframePath, targetDaemonId),
    [pluginId, slot.iframePath, targetDaemonId],
  );
  const [iframeSrc, setIframeSrc] = React.useState<string | null>(fallbackIframeSrc);

  React.useEffect(() => {
    setIframeSrc(fallbackIframeSrc);
    if (!fallbackIframeSrc || !pluginId || !slot.iframePath || sduiDoc || inert) {
      return;
    }
    let cancelled = false;
    let client;
    try {
      const base = getVerdorClient();
      client =
        focusedNodeId && typeof base.forNode === 'function' ? base.forNode(focusedNodeId) : base;
    } catch {
      return;
    }
    if (typeof client.buildPluginAssetUrl !== 'function') {
      return;
    }
    void client
      .buildPluginAssetUrl({
        ...(focusedNodeId ? { nodeId: focusedNodeId } : {}),
        daemonId: targetDaemonId,
        pluginId,
        entry: slot.iframePath,
      })
      .then((res) => {
        if (!cancelled && res?.url) {
          setIframeSrc(res.url);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [fallbackIframeSrc, focusedNodeId, inert, pluginId, sduiDoc, slot.iframePath, targetDaemonId]);

  const [sduiState, setSduiState] = React.useState<Record<string, unknown>>(() =>
    parseStateJsonSafe(sduiDoc?.stateJson),
  );
  const [iframeErrored, setIframeErrored] = React.useState(false);
  const [iframeLoaded, setIframeLoaded] = React.useState(false);

  React.useEffect(() => {
    setSduiState(parseStateJsonSafe(sduiDoc?.stateJson));
  }, [sduiDoc]);

  React.useEffect(() => {
    setIframeErrored(false);
    setIframeLoaded(false);
  }, [iframeSrc]);

  const shouldMountIframe = !sduiDoc && Boolean(iframeSrc) && !iframeErrored && !inert;

  // M11：受控 iframe 超时未完成加载时自动降级展示 fallbackSummary，卸载或加载完成即刻清理定时器
  React.useEffect(() => {
    if (!shouldMountIframe || iframeLoaded || typeof window === 'undefined') {
      return;
    }
    const timer = window.setTimeout(() => {
      setIframeErrored(true);
    }, CUSTOM_CANVAS_IFRAME_TIMEOUT_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [shouldMountIframe, iframeLoaded, iframeSrc]);

  const handleSduiStateChange = React.useCallback((stateKey: string, value: unknown) => {
    setSduiState((prev) => ({ ...prev, [stateKey]: value }));
  }, []);

  const handleSduiAction = React.useCallback(() => {
    onOpenPlugin?.(pluginId, card.canonicalUrl);
  }, [onOpenPlugin, pluginId, card.canonicalUrl]);

  const handleOpenClick = React.useCallback(() => {
    onOpenPlugin?.(pluginId, card.canonicalUrl);
  }, [onOpenPlugin, pluginId, card.canonicalUrl]);

  const activeTrack: CustomCanvasTrack = sduiDoc
    ? 'sdui'
    : shouldMountIframe
      ? 'iframe'
      : 'fallback';

  const fallbackText =
    slot.fallbackSummary || card.body || card.title || '插件画布内容暂不可用';

  const fallbackNode = (
    <div
      data-slot="custom-canvas-fallback"
      data-canvas-track="fallback"
      className="flex min-h-[120px] flex-col items-center justify-center gap-1.5 px-4 py-5 text-center"
    >
      <div className="flex size-7 items-center justify-center rounded-md border border-dashed border-border bg-card/85 text-muted-foreground">
        <Puzzle className="size-3.5" strokeWidth={1.65} />
      </div>
      {card.title ? (
        <div className="line-clamp-1 font-mono text-[11.5px] font-medium text-foreground/90">
          {card.title}
        </div>
      ) : null}
      <p className="max-w-[300px] text-[11.5px] leading-relaxed text-muted-foreground">
        {fallbackText}
      </p>
    </div>
  );

  const headerTitle = card.label || card.title || pluginId || 'Plugin Canvas';

  return (
    <div data-slot="custom-canvas-shell" className="flex flex-col">
      {/* 宿主统一 12px 基准轨顶行（p = 12px >= R_outer 12px，与 FileHoverCard 保持同构） */}
      <div
        data-slot="custom-canvas-header"
        className="flex min-h-[18px] items-center justify-between gap-2.5 px-3 pt-3 pb-2 leading-none"
      >
        <div className="flex min-w-0 items-center gap-[7px]">
          <span
            aria-hidden="true"
            className="-ml-px inline-flex shrink-0 items-center justify-center text-[var(--verdor-lapis)]"
          >
            {card.footerIconDataUrl ? (
              <img
                src={card.footerIconDataUrl}
                alt=""
                referrerPolicy="no-referrer"
                draggable={false}
                className="size-3.5 shrink-0 rounded-sm object-cover"
              />
            ) : (
              <Puzzle className="size-[15px] shrink-0" strokeWidth={1.75} />
            )}
          </span>
          <span className="truncate text-[12.5px] font-semibold text-foreground">
            {headerTitle}
          </span>
          {card.end ? (
            <span className="shrink-0 rounded-sm bg-foreground/[0.055] px-[5px] py-0.5 font-mono text-[10px] text-muted-foreground tabular">
              {card.end}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {!inert ? (
            <button
              type="button"
              data-slot="custom-canvas-open"
              onClick={handleOpenClick}
              className="-my-[5px] -mr-1.5 inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium leading-none text-muted-foreground tx-fast cursor-pointer group-hover/hc:text-foreground hover:bg-foreground/[0.06] hover:text-foreground"
              title="打开插件视图"
            >
              <span>打开</span>
              <ArrowUpRight className="-mr-0.5 size-3" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : (
            <span className="shrink-0 text-[10.5px] text-muted-foreground">插件视图</span>
          )}
        </div>
      </div>

      {/* 中间受控最大高度空白画布插槽（mx-3 + rounded-lg 严格对齐 spec/0015 条款 6） */}
      <div
        data-slot="custom-canvas-body"
        data-canvas-track={activeTrack}
        data-plugin-canvas-slot={pluginId || card.label || 'plugin'}
        style={{ maxHeight: `${maxHeightPx}px` }}
        className="hovercard-well mx-3 overflow-auto rounded-lg"
      >
        {activeTrack === 'sdui' && sduiDoc ? (
          <CanvasSduiErrorBoundary fallback={fallbackNode}>
            <div data-slot="custom-canvas-sdui" className="p-3">
              <SduiRenderer
                document={sduiDoc}
                state={sduiState}
                onStateChange={handleSduiStateChange}
                onAction={handleSduiAction}
              />
            </div>
          </CanvasSduiErrorBoundary>
        ) : activeTrack === 'iframe' && iframeSrc ? (
          <iframe
            data-slot="custom-canvas-iframe"
            data-iframe-timeout-ms={CUSTOM_CANVAS_IFRAME_TIMEOUT_MS}
            src={iframeSrc}
            title={card.title || headerTitle}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            onLoad={() => setIframeLoaded(true)}
            onError={() => setIframeErrored(true)}
            style={{ height: `${maxHeightPx}px`, maxHeight: `${maxHeightPx}px` }}
            className="block w-full border-0 bg-transparent"
          />
        ) : (
          fallbackNode
        )}
      </div>

      {/* 宿主统一 12px 底行（零 border-t 与底带，L1 自然中文「插件视图」） */}
      <div
        data-slot="custom-canvas-footer"
        data-canvas-track={activeTrack}
        className="flex min-h-3.5 items-center justify-between gap-2 px-3 pt-2 pb-3 text-[11px] leading-none text-muted-foreground/80"
      >
        <span className="truncate">{card.footerText || card.label}</span>
        <span className="shrink-0">插件视图</span>
      </div>
    </div>
  );
}

function CardFooter({
  card,
  source,
  pluginId,
  inert = false,
  onOpenPlugin,
  onOpenInRightSide,
}: {
  readonly card: LinkCardData;
  readonly source?: PreviewLinkSourceKind;
  readonly pluginId?: string;
  readonly inert?: boolean;
  readonly onOpenPlugin?: (pluginId?: string, canonicalUrl?: string) => void;
  readonly onOpenInRightSide?: () => void;
}) {
  const { t } = useAppTranslation('rightSide');
  const canOpenPluginPanel =
    !inert && Boolean(onOpenPlugin) && (source === 'plugin' || Boolean(card.openViewId?.trim()));
  const showOpenBrowserButton = !inert && !canOpenPluginPanel && Boolean(onOpenInRightSide);
  const rawFooter = card.footerText?.trim() ?? '';
  const rawLabel = card.label?.trim() ?? '';
  const isDuplicateSite =
    Boolean(rawFooter) && Boolean(rawLabel) && rawFooter.toLowerCase() === rawLabel.toLowerCase();
  const displayFooter = isDuplicateSite ? '' : rawFooter;

  if (!displayFooter && !canOpenPluginPanel && !showOpenBrowserButton) {
    return null;
  }

  return (
    <div
      data-slot="link-card-footer"
      className="mt-3 flex min-h-3.5 items-center justify-between gap-2.5 text-[11.5px] leading-none text-muted-foreground/80"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        {displayFooter ? <span className="truncate">{displayFooter}</span> : null}
      </div>
      {canOpenPluginPanel ? (
        <button
          type="button"
          data-slot="link-card-open-plugin"
          data-open-plugin="true"
          onClick={() => onOpenPlugin?.(pluginId, card.canonicalUrl)}
          className="-my-[5px] -mr-1.5 inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium leading-none text-muted-foreground tx-fast cursor-pointer group-hover/hc:text-foreground hover:bg-foreground/[0.06] hover:text-foreground"
          title={t('sdui.linkCard.openPluginTitle')}
        >
          <span>{t('sdui.linkCard.openPluginLabel')}</span>
          <ArrowUpRight className="-mr-0.5 size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        </button>
      ) : showOpenBrowserButton ? (
        <button
          type="button"
          data-slot="link-card-open-right-side"
          data-open-browser="true"
          onClick={onOpenInRightSide}
          className="-my-[5px] -mr-1.5 inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium leading-none text-muted-foreground tx-fast cursor-pointer group-hover/hc:text-foreground hover:bg-foreground/[0.06] hover:text-foreground"
          title={t('sdui.linkCard.openRightSideTitle')}
        >
          <span>{t('sdui.linkCard.openRightSideLabel')}</span>
          <ArrowUpRight className="-mr-0.5 size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

function TopMetaBar({
  label,
  end,
  source,
  iconHint,
  faviconDataUrl,
  leadingStatusDot,
  leadingStatusText,
  leadingBadge,
}: {
  readonly label: string;
  readonly end: string;
  readonly source?: PreviewLinkSourceKind;
  readonly iconHint?: string;
  readonly faviconDataUrl?: string;
  readonly leadingStatusDot?: string;
  readonly leadingStatusText?: string;
  readonly leadingBadge?: LinkCardBadgeData;
}) {
  if (!label && !end && !leadingBadge && !leadingStatusText && !faviconDataUrl) return null;
  return (
    <div className="flex min-h-4 items-center justify-between gap-2.5 text-[11.5px] leading-none text-muted-foreground">
      <div className="flex min-w-0 items-center gap-1.5">
        {leadingStatusDot && leadingStatusText ? (
          <>
            <span
              aria-hidden="true"
              style={{ backgroundColor: leadingStatusDot }}
              className="size-[7px] shrink-0 rounded-full"
            />
            <span style={{ color: leadingStatusDot }} className="shrink-0 font-medium">
              {leadingStatusText}
            </span>
            {label ? (
              <span aria-hidden="true" className="text-muted-foreground/55">
                ·
              </span>
            ) : null}
          </>
        ) : iconHint ? (
          renderSourceIcon(source, iconHint)
        ) : faviconDataUrl ? (
          <img
            src={faviconDataUrl}
            alt=""
            referrerPolicy="no-referrer"
            draggable={false}
            className="size-4 shrink-0 rounded-sm object-cover"
          />
        ) : (
          renderSourceIcon(source, iconHint)
        )}
        {label ? <span className="truncate font-medium text-muted-foreground">{label}</span> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {leadingBadge ? <ToneBadge badge={leadingBadge} compact /> : null}
        {end ? (
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground/75 tabular">
            {end}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function getCandidateIconColor(tone?: InlineLabelIconTone): string {
  switch (tone) {
    case 'success':
      return 'var(--verdor-done)';
    case 'danger':
      return 'var(--destructive)';
    case 'purple':
      return 'var(--label-plugin-indigo, var(--verdor-plum))';
    case 'amber':
      return 'var(--verdor-amber)';
    case 'muted':
    default:
      return 'var(--muted-foreground)';
  }
}

function CandidateSwitcherBar({
  switcher,
}: {
  readonly switcher: LinkCardCandidateSwitcher;
}) {
  const { t } = useAppTranslation('rightSide');
  if (switcher.items.length <= 1) return null;

  return (
    <div
      data-slot="link-card-candidate-switcher"
      className="flex flex-col gap-1.5 border-b border-[var(--hovercard-hairline,var(--border))] bg-foreground/[0.025] px-3 py-2"
    >
      <div className="flex items-center justify-between gap-2 text-[10.5px] leading-none text-muted-foreground">
        <span>{t('sdui.linkCard.candidateCountHint', { count: switcher.items.length })}</span>
      </div>
      <div
        role="tablist"
        aria-label={t('sdui.linkCard.candidateSwitchAria')}
        className="flex flex-wrap items-center gap-1"
      >
        {switcher.items.map((item) => {
          const isActive = item.id === switcher.activeId;
          const iconNode = renderBadgeIcon(item.icon, 'size-3 shrink-0');
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-slot="link-card-candidate-option"
              data-candidate-id={item.id}
              data-active={isActive ? 'true' : 'false'}
              title={item.title || item.label}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                switcher.onSelect(item.id);
              }}
              className={cn(
                'inline-flex max-w-[144px] items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium leading-none tx-fast cursor-pointer',
                isActive
                  ? 'bg-background text-foreground shadow-2xs ring-1 ring-border/75'
                  : 'text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground',
              )}
            >
              {iconNode ? (
                <span
                  aria-hidden="true"
                  style={{ color: getCandidateIconColor(item.iconTone) }}
                  className="inline-flex shrink-0 items-center"
                >
                  {iconNode}
                </span>
              ) : null}
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ==============================
// 导出六模板统一链接预览卡片组件
// ==============================

/**
 * `[Renderer]` 统一六模板 `LinkCard` 渲染器（对齐 `design/0015 §2` 与双主题设计令牌）。
 *
 * @remarks
 * - **5 内置模板 + 第 6 类插件画布**：支持 `summary`、`reference`（带作者头像与彩色 Diff 分块元信息组）、
 *   `media-row`、`media-banner`、`grid` 与 `custom-canvas`（SDUI 声明式视图 → 受控 `verdor-plugin://`
 *   `<iframe sandbox="allow-scripts">` → 静态摘要回退三段通道）；
 * - **惰性只读与记忆化**：通过 `React.memo` 避免高频流式重绘开销，传入 `inert` 时注入原生 `inert`
 *   属性并禁用指针与选中，便于安全嵌于右键上下文菜单顶部。
 */
export const UniversalLinkCard = React.memo(function UniversalLinkCard({
  card,
  source,
  iconHint,
  pluginId,
  inert = false,
  candidateSwitcher,
  onOpenPlugin,
  onOpenInRightSide,
  className,
}: UniversalLinkCardProps) {
  const resolvedIconHint = iconHint || card.badges[0]?.icon;
  const hasUsableCanvas = Boolean(
    card.canvasSlot &&
      (card.canvasSlot.sduiViewJson ||
        card.canvasSlot.iframePath ||
        card.canvasSlot.fallbackSummary),
  );

  const effectiveTemplate =
    (card.template === 'media-row' || card.template === 'media-banner') && !card.mediaDataUrl
      ? 'summary'
      : card.template === 'custom-canvas' && !hasUsableCanvas
        ? 'summary'
        : card.template;

  const isCustomCanvas = effectiveTemplate === 'custom-canvas';
  const refLeadBadge = card.badges[0];
  const refStatusIcon =
    renderBadgeIcon(refLeadBadge?.icon || resolvedIconHint, 'size-4 shrink-0') ??
    (refLeadBadge ? <CircleDot className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" /> : null);
  const refStatusColor = refLeadBadge
    ? getToneAccentColor(refLeadBadge.tone, refLeadBadge.icon || resolvedIconHint)
    : 'var(--verdor-done)';

  return (
    <div
      data-slot="universal-link-card"
      data-template={effectiveTemplate}
      data-inert={inert ? 'true' : undefined}
      inert={inert || undefined}
      className={cn(
        isCustomCanvas
          ? 'w-[min(392px,calc(100vw-24px))] max-w-[392px]'
          : 'w-[min(344px,calc(100vw-24px))] max-w-[344px]',
        inert
          ? 'pointer-events-none bg-[var(--hovercard-well)] select-none'
          : 'popover-glass',
        'group/hc overflow-hidden rounded-xl border border-[var(--popover-border,var(--border))] text-popover-foreground select-none',
        className,
      )}
    >
      {!inert && candidateSwitcher && candidateSwitcher.items.length > 1 ? (
        <CandidateSwitcherBar switcher={candidateSwitcher} />
      ) : null}
      {isCustomCanvas ? (
        <CustomCanvasCard
          card={card}
          pluginId={pluginId}
          inert={inert}
          onOpenPlugin={onOpenPlugin}
        />
      ) : effectiveTemplate === 'media-banner' && card.mediaDataUrl ? (
        <div>
          <div className="aspect-video w-full overflow-hidden border-b border-[var(--hovercard-hairline)] bg-[var(--hovercard-well)]">
            <img
              src={card.mediaDataUrl}
              alt={card.title || card.label || ''}
              className="block h-full w-full object-cover"
              referrerPolicy="no-referrer"
              draggable={false}
            />
          </div>
          <div className="p-4">
            <TopMetaBar
              label={card.label}
              end={card.end}
              source={source}
              iconHint={resolvedIconHint}
              faviconDataUrl={card.footerIconDataUrl}
              leadingBadge={card.badges.length === 1 ? card.badges[0] : undefined}
            />
            {card.title ? (
              <div className="mt-2.5 line-clamp-2 text-[14px] font-semibold tracking-[-0.015em] leading-[1.38] text-foreground">
                {card.title}
              </div>
            ) : null}
            {card.subtitle ? (
              <div className="mt-1 line-clamp-1 text-[12px] text-muted-foreground">{card.subtitle}</div>
            ) : null}
            {card.body ? (
              <p className="mt-1.5 line-clamp-2 text-[12.5px] leading-[1.56] text-muted-foreground">
                {card.body}
              </p>
            ) : null}
            {card.badges.length > 1 ? (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {card.badges.map((badge, idx) => (
                  <ToneBadge key={`${badge.text}-${idx}`} badge={badge} />
                ))}
              </div>
            ) : null}
            <InlineFieldsRow fields={card.fields} />
            <CardFooter
              card={card}
              source={source}
              pluginId={pluginId}
              inert={inert}
              onOpenPlugin={onOpenPlugin}
              onOpenInRightSide={onOpenInRightSide}
            />
          </div>
        </div>
      ) : effectiveTemplate === 'media-row' && card.mediaDataUrl ? (
        <div className="p-4">
          <div className="mb-2.5">
            <TopMetaBar
              label={card.label}
              end={card.end}
              source={source}
              iconHint={resolvedIconHint}
              faviconDataUrl={card.footerIconDataUrl}
            />
          </div>
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              {card.title ? (
                <div className="line-clamp-2 text-[13.5px] font-semibold tracking-[-0.015em] leading-[1.38] text-foreground">
                  {card.title}
                </div>
              ) : null}
              {card.subtitle ? (
                <div className="mt-1 line-clamp-1 text-[12px] text-muted-foreground">
                  {card.subtitle}
                </div>
              ) : null}
              {card.body ? (
                <p className="mt-1.5 line-clamp-2 text-[12px] leading-[1.54] text-muted-foreground">
                  {card.body}
                </p>
              ) : null}
            </div>
            <img
              src={card.mediaDataUrl}
              alt={card.title || card.label || ''}
              className="mt-px size-[72px] shrink-0 rounded-lg bg-[var(--hovercard-well)] object-cover ring-1 ring-inset ring-[var(--hovercard-well-border)]"
              referrerPolicy="no-referrer"
              draggable={false}
            />
          </div>
          <InlineFieldsRow fields={card.fields} />
          <CardFooter
            card={card}
            source={source}
            pluginId={pluginId}
            inert={inert}
            onOpenPlugin={onOpenPlugin}
            onOpenInRightSide={onOpenInRightSide}
          />
        </div>
      ) : effectiveTemplate === 'reference' ? (
        <div className="p-4">
          <TopMetaBar
            label={card.label}
            end={card.end}
            source={source}
            iconHint={resolvedIconHint}
            faviconDataUrl={card.footerIconDataUrl}
          />
          {card.title ? (
            <div className="mt-2.5 flex items-start gap-2">
              {refStatusIcon ? (
                <span
                  aria-hidden="true"
                  style={{ color: refStatusColor }}
                  className="mt-0.5 inline-flex shrink-0"
                >
                  {refStatusIcon}
                </span>
              ) : null}
              <div className="line-clamp-2 text-[14px] font-semibold tracking-[-0.015em] leading-[1.38] text-foreground">
                {card.title}
              </div>
            </div>
          ) : null}
          {card.subtitle ? (
            <div className="mt-1 line-clamp-1 text-[12px] text-muted-foreground">{card.subtitle}</div>
          ) : null}
          {card.body ? (
            <p className="mt-1.5 line-clamp-2 text-[12.5px] leading-[1.56] text-muted-foreground">
              {card.body}
            </p>
          ) : null}
          <ReferenceMetaBlocks
            author={card.author}
            diffStats={card.diffStats}
            badges={card.badges}
            fields={card.fields}
          />
          <CardFooter
            card={card}
            source={source}
            pluginId={pluginId}
            inert={inert}
            onOpenPlugin={onOpenPlugin}
            onOpenInRightSide={onOpenInRightSide}
          />
        </div>
      ) : effectiveTemplate === 'grid' ? (
        <div className="p-4">
          <TopMetaBar
            label={card.label}
            end={card.end}
            source={source}
            iconHint={resolvedIconHint}
            faviconDataUrl={card.footerIconDataUrl}
            leadingStatusDot={
              card.badges[0]
                ? getToneAccentColor(card.badges[0].tone, card.badges[0].icon)
                : undefined
            }
            leadingStatusText={card.badges[0]?.text}
          />
          {card.title ? (
            <div className="mt-2.5 line-clamp-2 text-[14px] font-semibold tracking-[-0.015em] leading-[1.38] text-foreground">
              {card.title}
            </div>
          ) : null}
          {card.subtitle ? (
            <div className="mt-1 line-clamp-1 text-[12px] text-muted-foreground">{card.subtitle}</div>
          ) : null}
          {card.fields.length > 0 ? (
            <div
              data-slot="link-card-grid"
              className="hovercard-well mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-lg p-3"
            >
              {card.fields.map((field, idx) => (
                <div key={`${field.label}-${idx}`} className="min-w-0">
                  <div className="truncate text-[10.5px] leading-[1.3] text-muted-foreground/80">
                    {field.label}
                  </div>
                  <div
                    className={cn(
                      'mt-0.5 truncate text-[12.5px] font-semibold tracking-[-0.01em] text-foreground',
                      field.mono !== false ? 'font-mono tabular' : '',
                    )}
                  >
                    {field.value}
                  </div>
                </div>
              ))}
            </div>
          ) : null}
          {card.badges.length > 1 ? (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {card.badges.slice(1).map((badge, idx) => (
                <ToneBadge key={`${badge.text}-${idx}`} badge={badge} />
              ))}
            </div>
          ) : null}
          <CardFooter
            card={card}
            source={source}
            pluginId={pluginId}
            inert={inert}
            onOpenPlugin={onOpenPlugin}
            onOpenInRightSide={onOpenInRightSide}
          />
        </div>
      ) : (
        /* 默认回退分支：`summary` 摘要模板 */
        <div className="p-4">
          <TopMetaBar
            label={card.label}
            end={card.end}
            source={source}
            iconHint={resolvedIconHint}
            faviconDataUrl={card.footerIconDataUrl}
          />
          {card.title ? (
            <div className="mt-2.5 line-clamp-2 text-[14px] font-semibold tracking-[-0.015em] leading-[1.38] text-foreground">
              {card.title}
            </div>
          ) : null}
          {card.subtitle ? (
            <div className="mt-1 line-clamp-1 text-[12px] text-muted-foreground">{card.subtitle}</div>
          ) : null}
          {card.body ? (
            <p className="mt-1.5 line-clamp-3 text-[12.5px] leading-[1.56] text-muted-foreground">
              {card.body}
            </p>
          ) : null}
          {card.badges.length > 0 ? (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {card.badges.map((badge, idx) => (
                <ToneBadge key={`${badge.text}-${idx}`} badge={badge} />
              ))}
            </div>
          ) : null}
          <InlineFieldsRow fields={card.fields} />
          <CardFooter
            card={card}
            source={source}
            pluginId={pluginId}
            inert={inert}
            onOpenPlugin={onOpenPlugin}
            onOpenInRightSide={onOpenInRightSide}
          />
        </div>
      )}
    </div>
  );
});
