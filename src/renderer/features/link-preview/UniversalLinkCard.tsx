import * as React from 'react';
import {
  ArrowUpRight,
  CircleDot,
  FileText,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  Globe,
  Hash,
  Layers,
  Link2,
  PanelRightOpen,
  Puzzle,
  Sparkles,
} from 'lucide-react';
import {
  LINK_CARD_LIMITS,
  normalizePluginViewDocument,
  normalizePluginViewNode,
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
import { cn } from '@/lib/utils';

// ==============================
// 导出卡片属性与语义色板映射
// ==============================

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
  /** 点击 `custom-canvas` 顶栏打开动作按钮时的回调。 */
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
        color: 'var(--primary)',
        backgroundColor: 'color-mix(in srgb, var(--primary) 13%, transparent)',
        borderColor: 'color-mix(in srgb, var(--primary) 34%, transparent)',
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
 * 校验并构造 `custom-canvas` 受控轻量 `<iframe sandbox="allow-scripts">` 的 `verdor-plugin://` 地址。
 *
 * @remarks
 * 严禁路径穿越（`..` / `%2e%2e`）、反斜杠、空字节及绝对协议注入；仅当 `pluginId` 与 `iframePath`
 * 同时合法时返回 `verdor-plugin://<pluginId>/<iframePath>`，否则返回 `null`。
 *
 * @param pluginId - 关联插件唯一标识
 * @param iframePath - 槽位声明的相对资产路径
 * @returns 合法的 `verdor-plugin://` URL 或 `null`
 */
export function buildSafePluginCanvasIframeSrc(
  pluginId: string | undefined | null,
  iframePath: string | undefined | null,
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

  return `verdor-plugin://${encodeURIComponent(cleanPluginId)}/${trimmedPath}`;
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
      return <GitPullRequest className={cls} strokeWidth={1.75} />;
    case 'gitmerge':
      return <GitMerge className={cls} strokeWidth={1.75} />;
    case 'gitcommithorizontal':
    case 'gitcommit':
      return <GitCommitHorizontal className={cls} strokeWidth={1.75} />;
    case 'circledot':
    case 'issue':
      return <CircleDot className={cls} strokeWidth={1.75} />;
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

function renderBadgeIcon(iconHint?: string): React.ReactNode {
  const cls = 'size-3 shrink-0';
  switch (normalizeIconHint(iconHint)) {
    case 'gitpullrequest':
    case 'pr':
      return <GitPullRequest className={cls} strokeWidth={1.75} aria-hidden="true" />;
    case 'gitmerge':
      return <GitMerge className={cls} strokeWidth={1.75} aria-hidden="true" />;
    case 'gitcommithorizontal':
    case 'gitcommit':
      return <GitCommitHorizontal className={cls} strokeWidth={1.75} aria-hidden="true" />;
    case 'circledot':
    case 'issue':
      return <CircleDot className={cls} strokeWidth={1.75} aria-hidden="true" />;
    default:
      return null;
  }
}

function ToneBadge({ badge }: { readonly badge: LinkCardBadgeData }) {
  const toneStyle = getLinkCardToneStyle(badge.tone);
  const badgeIcon = renderBadgeIcon(badge.icon);
  return (
    <span
      data-slot="link-card-badge"
      data-tone={badge.tone}
      style={{ color: toneStyle.color, backgroundColor: toneStyle.backgroundColor }}
      className="inline-flex h-[18px] max-w-full items-center gap-1 rounded-sm px-1.5 text-[10.5px] font-medium leading-none select-none"
    >
      {badgeIcon}
      <span className="truncate">{badge.text}</span>
    </span>
  );
}

function InlineFieldsRow({ fields }: { readonly fields: readonly LinkCardFieldData[] }) {
  if (fields.length === 0) return null;
  return (
    <div
      data-slot="link-card-fields"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted-foreground"
    >
      {fields.map((field, idx) => (
        <span key={`${field.label}-${idx}`} className="inline-flex min-w-0 items-center gap-1">
          {field.label ? <span className="shrink-0 text-muted-foreground/80">{field.label}</span> : null}
          {field.value ? (
            <span
              className={cn(
                'truncate text-foreground/90',
                field.mono ? 'font-mono text-[11px] tabular' : '',
              )}
            >
              {field.value}
            </span>
          ) : null}
        </span>
      ))}
    </div>
  );
}

function ReferenceAuthorBlock({ author }: { readonly author: LinkCardAuthorData }) {
  const initials = deriveAuthorInitials(author.name);
  return (
    <div
      data-slot="reference-author-block"
      className="min-w-0 space-y-1 rounded-lg bg-muted/45 px-2.5 py-2"
    >
      <div className="text-[10px] font-medium text-muted-foreground">作者</div>
      <div className="flex min-w-0 items-center gap-2">
        {author.avatarDataUrl ? (
          <img
            src={author.avatarDataUrl}
            alt={author.name || 'author'}
            data-slot="reference-author-avatar"
            referrerPolicy="no-referrer"
            draggable={false}
            className="size-5 shrink-0 rounded-full object-cover ring-1 ring-border/70"
          />
        ) : (
          <span
            data-slot="reference-author-initials"
            aria-hidden="true"
            className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/18 text-[9.5px] font-semibold tracking-tight text-primary ring-1 ring-primary/35"
          >
            {initials}
          </span>
        )}
        <span className="truncate font-mono text-[11.5px] font-medium text-foreground">
          {author.name || 'Unknown'}
        </span>
      </div>
    </div>
  );
}

function ReferenceDiffBlock({ diffStats }: { readonly diffStats: LinkCardDiffStatsData }) {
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
      className="min-w-0 space-y-1 rounded-lg bg-muted/45 px-2.5 py-2"
    >
      <div className="text-[10px] font-medium text-muted-foreground">代码变更</div>
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 font-mono text-[11.5px] font-semibold tabular">
          <span data-slot="diff-additions" style={{ color: 'var(--diff-add-fg)' }}>
            +{diffStats.additions}
          </span>
          <span data-slot="diff-deletions" style={{ color: 'var(--diff-del-fg)' }}>
            -{diffStats.deletions}
          </span>
        </div>
        {total > 0 ? (
          <div className="flex shrink-0 items-center gap-0.5" aria-hidden="true">
            {Array.from({ length: addBlocks }).map((_, i) => (
              <span
                key={`add-${i}`}
                style={{ backgroundColor: 'var(--diff-add-fg)' }}
                className="size-1.5 rounded-xs"
              />
            ))}
            {Array.from({ length: delBlocks }).map((_, i) => (
              <span
                key={`del-${i}`}
                style={{ backgroundColor: 'var(--diff-del-fg)' }}
                className="size-1.5 rounded-xs"
              />
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ReferenceMetaBlocks({
  author,
  diffStats,
  fields,
}: {
  readonly author?: LinkCardAuthorData;
  readonly diffStats?: LinkCardDiffStatsData;
  readonly fields: readonly LinkCardFieldData[];
}) {
  const hasBlocks = Boolean(author || diffStats || fields.length > 0);
  if (!hasBlocks) return null;

  return (
    <div data-slot="reference-meta-blocks" className="grid grid-cols-2 gap-1.5 pt-0.5">
      {author ? <ReferenceAuthorBlock author={author} /> : null}
      {diffStats ? <ReferenceDiffBlock diffStats={diffStats} /> : null}
      {fields.map((field, idx) => (
        <div
          key={`${field.label}-${idx}`}
          data-slot="reference-field-block"
          className="min-w-0 space-y-0.5 rounded-lg bg-muted/45 px-2.5 py-2"
        >
          {field.label ? (
            <div className="truncate text-[10px] font-medium text-muted-foreground">
              {field.label}
            </div>
          ) : null}
          {field.value ? (
            <div
              className={cn(
                'truncate text-[11.5px] font-medium text-foreground',
                field.mono ? 'font-mono tabular' : '',
              )}
            >
              {field.value}
            </div>
          ) : null}
        </div>
      ))}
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

  const sduiDoc = React.useMemo(
    () => parseCustomCanvasSduiDocument(slot.sduiViewJson),
    [slot.sduiViewJson],
  );
  const iframeSrc = React.useMemo(
    () => buildSafePluginCanvasIframeSrc(pluginId, slot.iframePath),
    [pluginId, slot.iframePath],
  );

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
      {/* 宿主无头顶行（零 border-b 与 bg-muted/45，与 FileHoverCard 保持同构） */}
      <div
        data-slot="custom-canvas-header"
        className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-2"
      >
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className="inline-flex shrink-0 items-center justify-center text-primary"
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
              <Puzzle className="size-3.5 shrink-0" strokeWidth={1.75} />
            )}
          </span>
          <span className="truncate font-mono text-[11.5px] font-medium text-foreground">
            {headerTitle}
          </span>
          {card.end ? (
            <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground tabular">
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
              className="inline-flex h-6 shrink-0 items-center gap-0.5 rounded-md px-1.5 text-[11px] font-medium text-primary tx-fast cursor-pointer hover:bg-primary/12"
              title="打开插件视图"
            >
              <span>打开</span>
              <ArrowUpRight className="size-3" strokeWidth={1.75} />
            </button>
          ) : (
            <span className="shrink-0 text-[10px] text-muted-foreground">插件视图</span>
          )}
        </div>
      </div>

      {/* 中间受控最大高度空白画布插槽（内嵌柔底圆角面，双轨渲染：SDUI 优先 → 安全 iframe → 摘要回退） */}
      <div
        data-slot="custom-canvas-body"
        data-canvas-track={activeTrack}
        data-plugin-canvas-slot={pluginId || card.label || 'plugin'}
        style={{ maxHeight: `${maxHeightPx}px` }}
        className="mx-2 overflow-auto rounded-lg bg-background/80"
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

      {/* 宿主轻盈底行（零 border-t 与底带） */}
      <div
        data-slot="custom-canvas-footer"
        data-canvas-track={activeTrack}
        className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11px] text-muted-foreground"
      >
        <span className="truncate">{card.footerText || pluginId || card.label}</span>
        <span className="shrink-0">插件视图</span>
      </div>
    </div>
  );
}

function CardFooter({
  card,
  pluginId,
  inert = false,
  onOpenInRightSide,
}: {
  readonly card: LinkCardData;
  readonly pluginId?: string;
  readonly inert?: boolean;
  readonly onOpenInRightSide?: () => void;
}) {
  const showOpenButton = !inert && Boolean(onOpenInRightSide);
  if (!card.footerText && !card.footerIconDataUrl && !pluginId && !showOpenButton) {
    return null;
  }
  return (
    <div
      data-slot="link-card-footer"
      className="flex items-center justify-between gap-2 px-3 pt-0 pb-2.5 text-[11.5px] text-muted-foreground"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        {card.footerIconDataUrl ? (
          <img
            src={card.footerIconDataUrl}
            alt=""
            className="size-3.5 shrink-0 rounded-sm object-cover"
            referrerPolicy="no-referrer"
            draggable={false}
          />
        ) : null}
        <span className="truncate">{card.footerText || card.label}</span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {pluginId ? (
          <span className="font-mono text-[10.5px] text-muted-foreground/70">
            {pluginId}
          </span>
        ) : null}
        {showOpenButton ? (
          <button
            type="button"
            data-slot="link-card-open-right-side"
            data-open-browser="true"
            onClick={onOpenInRightSide}
            className="inline-flex h-5 items-center gap-1 rounded-sm px-1.5 text-[11px] font-medium text-primary tx-fast cursor-pointer hover:bg-primary/12"
            title="在右侧浏览器打开"
          >
            <PanelRightOpen className="size-3" strokeWidth={1.75} aria-hidden="true" />
            <span>右侧打开</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

function TopMetaBar({
  label,
  end,
  source,
  iconHint,
  leadingBadge,
}: {
  readonly label: string;
  readonly end: string;
  readonly source?: PreviewLinkSourceKind;
  readonly iconHint?: string;
  readonly leadingBadge?: LinkCardBadgeData;
}) {
  if (!label && !end && !leadingBadge) return null;
  return (
    <div className="flex items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
      <div className="flex min-w-0 items-center gap-1.5">
        {leadingBadge ? (
          <ToneBadge badge={leadingBadge} />
        ) : (
          renderSourceIcon(source, iconHint)
        )}
        {label ? <span className="truncate font-medium text-muted-foreground">{label}</span> : null}
      </div>
      {end ? (
        <span className="shrink-0 font-mono text-[11px] text-muted-foreground/80 tabular">
          {end}
        </span>
      ) : null}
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

  return (
    <div
      data-slot="universal-link-card"
      data-template={effectiveTemplate}
      data-inert={inert ? 'true' : undefined}
      inert={inert || undefined}
      className={cn(
        isCustomCanvas
          ? 'w-[min(400px,calc(100vw-24px))] max-w-[400px]'
          : 'w-[min(340px,calc(100vw-24px))] max-w-[340px]',
        'popover-glass overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-[var(--shadow-menu)] select-none',
        inert && 'pointer-events-none select-none',
        className,
      )}
    >
      {isCustomCanvas ? (
        <CustomCanvasCard
          card={card}
          pluginId={pluginId}
          inert={inert}
          onOpenPlugin={onOpenPlugin}
        />
      ) : effectiveTemplate === 'media-banner' && card.mediaDataUrl ? (
        <div>
          <div className="p-1.5 pb-0">
            <div className="aspect-video w-full overflow-hidden rounded-lg bg-muted/40">
              <img
                src={card.mediaDataUrl}
                alt={card.title || card.label || ''}
                className="h-full w-full object-cover"
                referrerPolicy="no-referrer"
                draggable={false}
              />
            </div>
          </div>
          <div className="space-y-1.5 p-3">
            <TopMetaBar label={card.label} end={card.end} source={source} iconHint={resolvedIconHint} />
            {card.title ? (
              <div className="line-clamp-2 text-[13.5px] font-medium leading-[1.4] text-foreground">
                {card.title}
              </div>
            ) : null}
            {card.subtitle ? (
              <div className="line-clamp-1 text-[12px] text-muted-foreground">{card.subtitle}</div>
            ) : null}
            {card.body ? (
              <p className="line-clamp-3 text-[12.5px] leading-[1.5] text-muted-foreground">
                {card.body}
              </p>
            ) : null}
            {card.badges.length > 0 ? (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {card.badges.map((badge, idx) => (
                  <ToneBadge key={`${badge.text}-${idx}`} badge={badge} />
                ))}
              </div>
            ) : null}
            <InlineFieldsRow fields={card.fields} />
          </div>
          <CardFooter
            card={card}
            pluginId={pluginId}
            inert={inert}
            onOpenInRightSide={onOpenInRightSide}
          />
        </div>
      ) : effectiveTemplate === 'media-row' && card.mediaDataUrl ? (
        <div>
          <div className="flex items-start gap-3 p-3">
            <div className="min-w-0 flex-1 space-y-1">
              <TopMetaBar label={card.label} end={card.end} source={source} iconHint={resolvedIconHint} />
              {card.title ? (
                <div className="line-clamp-2 text-[13.5px] font-medium leading-[1.4] text-foreground">
                  {card.title}
                </div>
              ) : null}
              {card.subtitle ? (
                <div className="line-clamp-1 text-[12px] text-muted-foreground">
                  {card.subtitle}
                </div>
              ) : null}
              {card.body ? (
                <p className="line-clamp-3 text-[12px] leading-[1.5] text-muted-foreground">
                  {card.body}
                </p>
              ) : null}
            </div>
            <img
              src={card.mediaDataUrl}
              alt={card.title || card.label || ''}
              className="size-[68px] shrink-0 rounded-lg bg-muted/40 object-cover"
              referrerPolicy="no-referrer"
              draggable={false}
            />
          </div>
          {card.fields.length > 0 ? (
            <div className="px-3 pb-2.5">
              <InlineFieldsRow fields={card.fields} />
            </div>
          ) : null}
          <CardFooter
            card={card}
            pluginId={pluginId}
            inert={inert}
            onOpenInRightSide={onOpenInRightSide}
          />
        </div>
      ) : effectiveTemplate === 'reference' ? (
        <div>
          <div className="space-y-2 p-3">
            <TopMetaBar
              label={card.label}
              end={card.end}
              source={source}
              iconHint={resolvedIconHint}
              leadingBadge={card.badges[0]}
            />
            {card.title ? (
              <div className="line-clamp-2 text-[13.5px] font-medium leading-[1.4] text-foreground">
                {card.title}
              </div>
            ) : null}
            {card.subtitle ? (
              <div className="line-clamp-1 text-[12px] text-muted-foreground">{card.subtitle}</div>
            ) : null}
            {card.body ? (
              <p className="line-clamp-2 text-[12px] leading-[1.5] text-muted-foreground">
                {card.body}
              </p>
            ) : null}
            {card.badges.length > 1 ? (
              <div className="flex flex-wrap gap-1">
                {card.badges.slice(1).map((badge, idx) => (
                  <ToneBadge key={`${badge.text}-${idx}`} badge={badge} />
                ))}
              </div>
            ) : null}
            <ReferenceMetaBlocks
              author={card.author}
              diffStats={card.diffStats}
              fields={card.fields}
            />
          </div>
          <CardFooter
            card={card}
            pluginId={pluginId}
            inert={inert}
            onOpenInRightSide={onOpenInRightSide}
          />
        </div>
      ) : effectiveTemplate === 'grid' ? (
        <div>
          <div className="space-y-2 p-3">
            <TopMetaBar
              label={card.label}
              end={card.end}
              source={source}
              iconHint={resolvedIconHint}
              leadingBadge={card.badges[0]}
            />
            {card.title ? (
              <div className="line-clamp-2 text-[13.5px] font-medium leading-[1.4] text-foreground">
                {card.title}
              </div>
            ) : null}
            {card.subtitle ? (
              <div className="line-clamp-1 text-[12px] text-muted-foreground">{card.subtitle}</div>
            ) : null}
            {card.fields.length > 0 ? (
              <div
                data-slot="link-card-grid"
                className="grid grid-cols-2 gap-1.5 pt-0.5"
              >
                {card.fields.map((field, idx) => (
                  <div
                    key={`${field.label}-${idx}`}
                    className="rounded-lg bg-muted/45 px-2.5 py-1.5"
                  >
                    <div className="truncate text-[10.5px] text-muted-foreground">
                      {field.label}
                    </div>
                    <div
                      className={cn(
                        'mt-0.5 truncate text-[12.5px] font-medium text-foreground',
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
              <div className="flex flex-wrap gap-1">
                {card.badges.slice(1).map((badge, idx) => (
                  <ToneBadge key={`${badge.text}-${idx}`} badge={badge} />
                ))}
              </div>
            ) : null}
          </div>
          <CardFooter
            card={card}
            pluginId={pluginId}
            inert={inert}
            onOpenInRightSide={onOpenInRightSide}
          />
        </div>
      ) : (
        /* 默认回退分支：`summary` 摘要模板 */
        <div>
          <div className="space-y-1.5 p-3">
            <TopMetaBar label={card.label} end={card.end} source={source} iconHint={resolvedIconHint} />
            {card.title ? (
              <div className="line-clamp-2 text-[13.5px] font-medium leading-[1.4] text-foreground">
                {card.title}
              </div>
            ) : null}
            {card.subtitle ? (
              <div className="line-clamp-1 text-[12px] text-muted-foreground">{card.subtitle}</div>
            ) : null}
            {card.body ? (
              <p className="line-clamp-3 text-[12.5px] leading-[1.55] text-muted-foreground">
                {card.body}
              </p>
            ) : null}
            {card.badges.length > 0 ? (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {card.badges.map((badge, idx) => (
                  <ToneBadge key={`${badge.text}-${idx}`} badge={badge} />
                ))}
              </div>
            ) : null}
            <InlineFieldsRow fields={card.fields} />
          </div>
          <CardFooter
            card={card}
            pluginId={pluginId}
            inert={inert}
            onOpenInRightSide={onOpenInRightSide}
          />
        </div>
      )}
    </div>
  );
});
