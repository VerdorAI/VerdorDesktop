/**
 * `[Renderer]` 可插拔三段式行内 Label 芯片组件模块（对应 `design/0015 §3`、`design/0019 §4.3`、`design/0029` 与 `design/0084`）。
 *
 * @remarks
 * 统一承载文件、目录、图片、会话、外链与插件实体胶囊，内置物理随风拖拽载荷启动与本地资源禁尾标硬规则。
 */

import * as React from 'react';
import {
  ArrowUpRight,
  CircleCheck,
  CircleDot,
  CircleSlash,
  ExternalLink,
  FileCode2,
  FileDiff,
  FileText,
  Folder,
  FolderOpen,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Globe,
  Hash,
  Image as ImageIcon,
  Layers,
  Link2,
  MessageSquare,
  Puzzle,
  Sparkles,
  X,
} from 'lucide-react';
import {
  splitTrailingPluginRefSuffix,
  type InlineLabelPresentation,
  type InlineLabelTone,
} from '@shared/types/index';
import {
  FileTypeColorIcon,
  FolderTypeColorIcon,
  extractSymbolLookupPath,
  resolveFileTypeSymbolKey,
} from '@/components/icons';
import {
  startPendingLabelDrag,
  useIsLabelDragSource,
  type DraggableLabelChipPayload,
} from '@/components/label-drag';
import { cn } from '@/lib/utils';
import { enforceInlineLabelTrailingPolicy } from './resolveLabelPresentation';
import './inline-label.css';

// ==============================
// 导出可插拔三段式行内 Label 属性
// ==============================

/**
 * {@link InlineLabel} 三段式行内引用芯片组件属性。
 */
export interface InlineLabelProps {
  /** 三段式行内标签展示描述符（前导图标 + 显示名称 + 可选尾部图标/徽标）。 */
  readonly presentation: InlineLabelPresentation;
  /** 可选自定义中间显示节点（如富文本或 Markdown 子节点）；省略时渲染 `presentation.displayName`。 */
  readonly children?: React.ReactNode;
  /** 是否使用更紧凑的内边距（适合输入舱行内混排芯片）。 @defaultValue `false` */
  readonly compact?: boolean;
  /** 可选移除回调（传入时在芯片末端渲染轻盈关闭按钮，适用于可编辑输入舱）。 */
  readonly onRemove?: (targetKey: string) => void;
  /** 追加至芯片根元素的自定义 CSS 类名。 */
  readonly className?: string;
  /** 可选内联样式（用于承接流式逐词揭示变量）。 */
  readonly style?: React.CSSProperties;
  /** 流式高斯模糊揭示标记。 */
  readonly 'data-sd-animate'?: boolean | string;
  /** 可选原生提示属性（默认不自动注入目标路径，避免冗余 tooltip）。 */
  readonly title?: string | null;
  /** 可选物理随风摇曳拖拽载荷；传入时允许按住整个 Label 拖入对话输入舱并禁用原生 HTML 拖拽。 */
  readonly draggablePayload?: DraggableLabelChipPayload | null;
  /** 物理拖拽正式激活时的可选回调（常用于主动收起外层悬浮预览卡片）。 */
  readonly onDragActivate?: () => void;
}

// ==============================
// 私有图标映射与样式类辅助
// ==============================

const TONE_CLASS_MAP: Record<InlineLabelTone, string> = {
  file: 'verdor-inline-label--file',
  folder: 'verdor-inline-label--folder',
  image: 'verdor-inline-label--image',
  session: 'verdor-inline-label--session',
  link: 'verdor-inline-label--link',
  plugin: 'verdor-inline-label--plugin',
  'plugin-indigo': 'verdor-inline-label--plugin-indigo',
};

function renderIconByName(iconName: string, className: string): React.ReactNode {
  switch (iconName.trim().toLowerCase()) {
    case 'file-code':
    case 'file-code-2':
      return <FileCode2 className={className} strokeWidth={1.8} />;
    case 'folder':
    case 'dir':
    case 'directory':
      return <Folder className={className} strokeWidth={1.8} />;
    case 'folder-open':
      return <FolderOpen className={className} strokeWidth={1.8} />;
    case 'file-diff':
    case 'diff':
      return <FileDiff className={className} strokeWidth={1.8} />;
    case 'file':
    case 'file-text':
      return <FileText className={className} strokeWidth={1.8} />;
    case 'image':
      return <ImageIcon className={className} strokeWidth={1.8} />;
    case 'message-square':
    case 'session':
      return <MessageSquare className={className} strokeWidth={1.8} />;
    case 'globe':
      return <Globe className={className} strokeWidth={1.8} />;
    case 'puzzle':
    case 'plugin':
      return <Puzzle className={className} strokeWidth={1.8} />;
    case 'git-pull-request':
    case 'gitpullrequest':
    case 'pr':
    case 'pr-open':
      return <GitPullRequest className={className} strokeWidth={1.9} />;
    case 'git-pull-request-closed':
    case 'gitpullrequestclosed':
    case 'pr-closed':
      return <GitPullRequestClosed className={className} strokeWidth={1.9} />;
    case 'git-pull-request-draft':
    case 'gitpullrequestdraft':
    case 'pr-draft':
      return <GitPullRequestDraft className={className} strokeWidth={1.9} />;
    case 'git-merge':
    case 'gitmerge':
    case 'pr-merged':
      return <GitMerge className={className} strokeWidth={1.9} />;
    case 'git-commit-horizontal':
    case 'gitcommithorizontal':
    case 'git-commit':
    case 'commit':
      return <GitCommitHorizontal className={className} strokeWidth={1.85} />;
    case 'circle-dot':
    case 'circledot':
    case 'issue':
    case 'issue-open':
      return <CircleDot className={className} strokeWidth={1.9} />;
    case 'circle-check':
    case 'circlecheck':
    case 'check-circle-2':
    case 'issue-closed':
      return <CircleCheck className={className} strokeWidth={1.9} />;
    case 'circle-slash':
    case 'circleslash':
    case 'issue-not-planned':
      return <CircleSlash className={className} strokeWidth={1.9} />;
    case 'layers':
    case 'artifact':
      return <Layers className={className} strokeWidth={1.8} />;
    case 'hash':
      return <Hash className={className} strokeWidth={1.8} />;
    case 'sparkles':
      return <Sparkles className={className} strokeWidth={1.8} />;
    case 'external-link':
      return <ExternalLink className={className} strokeWidth={1.8} />;
    case 'arrow-up-right':
      return <ArrowUpRight className={className} strokeWidth={1.8} />;
    case 'link':
    case 'link-2':
    default:
      return <Link2 className={className} strokeWidth={1.8} />;
  }
}

/** 为行号范围补齐紧贴文件名的前导冒号（如 `L581–L716` → `:L581–L716`），避免重复冒号。 */
function formatLineRangeSuffix(lineRange: string): string {
  return lineRange.startsWith(':') || lineRange.startsWith('#') ? lineRange : `:${lineRange}`;
}

/** 仅对纯文本文件名末尾已自带的 `:Lxx-Lyy` / `:304-315` / `#Lxx-Lyy` 拆分灰化后缀，保持单层无缝展示。 */
const INLINE_FILE_LINE_SUFFIX_RE =
  /^(.+[./\\][^\s:/\\]+)(:(?:L?\d+(?:[-–]L?\d+|:\d+)?)|#L\d+(?:C\d+)?(?:[-–]L?\d+(?:C\d+)?)?)$/i;

function splitTrailingFileLineSuffix(
  text: string,
): { readonly base: string; readonly suffix: string } | null {
  const match = INLINE_FILE_LINE_SUFFIX_RE.exec(text);
  if (!match) return null;
  return { base: match[1]!, suffix: match[2]! };
}

function renderLeadingIcon(presentation: InlineLabelPresentation): React.ReactNode {
  const lookupPath = extractSymbolLookupPath(presentation.targetKey, presentation.displayName);
  if (presentation.kind === 'folder') {
    return (
      <FolderTypeColorIcon
        folderPath={lookupPath}
        size={13}
        className="block shrink-0"
      />
    );
  }
  if (
    presentation.kind === 'file' ||
    presentation.kind === 'image' ||
    presentation.kind === 'diff'
  ) {
    if (
      lookupPath &&
      (resolveFileTypeSymbolKey(lookupPath) !== 'generic' ||
        /\.[a-z0-9]{1,10}$/i.test(lookupPath) ||
        lookupPath.includes('/'))
    ) {
      return <FileTypeColorIcon filePath={lookupPath} size={13} className="block shrink-0" />;
    }
  }
  return renderIconByName(presentation.leadingIcon, 'block size-3 shrink-0');
}

// ==============================
// 导出可插拔三段式行内 Label 组件
// ==============================

/**
 * `[Renderer]` 可插拔三段式行内 Label 芯片组件（`design/0015 §3` & `design/0019 §4.3`）。
 *
 * @remarks
 * - **三段式结构**：`[前导图标]` + `[显示名称（Markdown 别名优先）]` + `[可选尾部图标/状态徽标]`；
 * - **色系明确分离**：本地文件/Diff（青瓷蓝灰等宽）、图片（鸢尾紫等宽）、会话（琥珀砂）、
 *   外链（幽篁竹绿）、插件（翠绿 / 靛蓝）；
 * - **本地资源禁尾标硬规则**：渲染层再次通过 {@link enforceInlineLabelTrailingPolicy} 强制收敛，
 *   确保 `file` / `diff` / `image` 永不出现尾部外跳箭头。
 */
export const InlineLabel = React.memo(function InlineLabel({
  presentation,
  children,
  compact = false,
  onRemove,
  className,
  style,
  'data-sd-animate': sdAnimate,
  title,
  draggablePayload = null,
  onDragActivate,
}: InlineLabelProps) {
  const dragSourceId = React.useId();
  const isDragEnabled = Boolean(draggablePayload);
  const isLifted = useIsLabelDragSource(isDragEnabled ? dragSourceId : null);
  const safeTrailing = enforceInlineLabelTrailingPolicy(presentation.kind, presentation.trailing);
  const resolvedLineRange = presentation.lineRange?.trim() || undefined;
  const toneClass = TONE_CLASS_MAP[presentation.tone] ?? TONE_CLASS_MAP.link;

  const handleRemove = React.useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.stopPropagation();
      onRemove?.(presentation.targetKey);
    },
    [onRemove, presentation.targetKey],
  );

  const handlePointerDown = React.useCallback(
    (e: React.PointerEvent<HTMLSpanElement>) => {
      if (!draggablePayload) return;
      startPendingLabelDrag(e, {
        sourceId: dragSourceId,
        presentation,
        chipPayload: draggablePayload,
        compact,
        onActivate: onDragActivate,
      });
    },
    [compact, dragSourceId, draggablePayload, onDragActivate, presentation],
  );

  const handleNativeDragStart = React.useCallback((e: React.DragEvent<HTMLSpanElement>) => {
    e.preventDefault();
  }, []);

  const resolvedTitle = title === null ? undefined : title;
  const rawNameNode =
    children !== undefined && children !== null ? children : presentation.displayName;
  const splitInlineSuffix =
    !resolvedLineRange &&
    (presentation.kind === 'file' || presentation.kind === 'diff') &&
    typeof rawNameNode === 'string'
      ? splitTrailingFileLineSuffix(rawNameNode)
      : null;
  const splitPluginRefSuffix =
    !resolvedLineRange &&
    !splitInlineSuffix &&
    presentation.kind === 'plugin' &&
    typeof rawNameNode === 'string'
      ? splitTrailingPluginRefSuffix(rawNameNode)
      : null;
  const formattedLineRangeSuffix = resolvedLineRange
    ? formatLineRangeSuffix(resolvedLineRange)
    : undefined;

  return (
    <span
      data-slot="inline-label"
      data-label-kind={presentation.kind}
      data-label-tone={presentation.tone}
      data-target-key={presentation.targetKey}
      data-draggable-label={isDragEnabled ? 'true' : undefined}
      data-label-lifted={isLifted ? 'true' : undefined}
      data-sd-animate={sdAnimate}
      style={style}
      draggable={isDragEnabled ? false : undefined}
      onDragStart={isDragEnabled ? handleNativeDragStart : undefined}
      onPointerDown={isDragEnabled ? handlePointerDown : undefined}
      title={resolvedTitle}
      className={cn(
        'verdor-inline-label',
        toneClass,
        compact && 'verdor-inline-label--compact',
        className,
      )}
    >
      <span
        data-slot="inline-label-leading"
        data-leading-icon={presentation.leadingIcon}
        data-leading-icon-tone={presentation.leadingIconTone}
        className="verdor-inline-label__leading"
        aria-hidden="true"
      >
        {renderLeadingIcon(presentation)}
      </span>

      <span className="verdor-inline-label__text">
        <span data-slot="inline-label-name" className="verdor-inline-label__name">
          {splitInlineSuffix
            ? splitInlineSuffix.base
            : splitPluginRefSuffix
              ? splitPluginRefSuffix.base
              : rawNameNode}
        </span>

        {formattedLineRangeSuffix ? (
          <span data-slot="inline-label-line-range" className="verdor-inline-label__line-range">
            {formattedLineRangeSuffix}
          </span>
        ) : splitInlineSuffix ? (
          <span className="verdor-inline-label__line-range">
            {splitInlineSuffix.suffix}
          </span>
        ) : splitPluginRefSuffix ? (
          <span data-slot="inline-label-ref-suffix" className="verdor-inline-label__ref-suffix">
            {splitPluginRefSuffix.suffix}
          </span>
        ) : null}
      </span>

      {safeTrailing ? (
        <span
          data-slot="inline-label-trailing"
          data-trailing-kind={safeTrailing.kind}
          className="verdor-inline-label__trailing"
        >
          {renderIconByName(safeTrailing.icon, 'size-3 shrink-0')}
        </span>
      ) : null}

      {onRemove ? (
        <button
          type="button"
          data-slot="inline-label-remove"
          aria-label={`移除 ${formattedLineRangeSuffix ? `${presentation.displayName}${formattedLineRangeSuffix}` : presentation.displayName}`}
          onClick={handleRemove}
          className="ml-0.5 inline-flex size-3.5 shrink-0 items-center justify-center rounded-sm opacity-65 transition-opacity hover:opacity-100 cursor-pointer"
        >
          <X className="size-2.5" strokeWidth={2} />
        </button>
      ) : null}
    </span>
  );
});
