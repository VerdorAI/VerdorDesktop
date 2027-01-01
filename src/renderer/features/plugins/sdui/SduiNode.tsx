/**
 * `[Renderer]` `ui.sdui@v1` 声明式视图递归节点分发与基础控件渲染器内部模块。
 *
 * @remarks
 * 承接 `spec/0005`、`design/0078`（开放宿主原生原语与原槽位刷新反馈）及 `design/0091`（`sprite_sheet` 序列帧节点）。
 */

import * as React from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Copy,
  RefreshCw,
} from 'lucide-react';
import type {
  PluginSemanticSurface,
  PluginSemanticTone,
  PluginViewNodeDto,
} from '@shared/types/index';
import { MermaidDiagram } from '@/components/common/MermaidDiagram';
import { SearchFilterInput } from '@/components/common/SearchFilterInput';
import { VerdorMarkdown } from '@/components/markdown';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { resolveEffectiveMotionMode } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { evaluateSafeBool, interpolateSafeText } from './safeExpr';
import { SegmentedControl } from '@/components/ui/segmented-control';
import {
  SduiCompactListNode,
  SduiSegmentedNode,
  SduiToolbarNode,
  resolveSduiSegmentedLayout,
  resolveSduiSegmentedTone,
  useSduiInToolbar,
} from './primitives/SduiChromeNodes';
import {
  useSduiDataSlice,
  useSduiHostContext,
  type SduiActionHandler,
} from './primitives/context';
import { SduiDiffViewerNode } from './primitives/SduiDiffViewerNode';
import {
  SduiCheckListNode,
  SduiCommentThreadNode,
  SduiDeviceAuthCardNode,
  SduiEntitySidebarNode,
} from './primitives/SduiDomainNodes';
import { SduiFilePreviewNode } from './primitives/SduiFilePreviewNode';
import { SduiFileTreeNode } from './primitives/SduiFileTreeNode';
import { SduiGitGraphNode } from './primitives/SduiGitGraphNode';
import { SduiQualifierSearchInput } from './primitives/SduiQualifierSearchInput';
import { SduiSpriteSheetNode } from './primitives/SduiSpriteSheetNode';
import { SduiAccountPopoverButton } from './primitives/SduiAccountPopoverButton';
import { SduiEntityToolbarMoreButton } from './primitives/SduiEntitySidebarPickers';
import { SduiUserAvatar } from './primitives/SduiUserAvatar';
import { SduiBlurReveal, useSduiBlurTransition } from './primitives/SduiBlurTransition';
import { SduiTableNode } from './SduiTableNode';
import {
  SURFACE_CLASS,
  TONE_BADGE_CLASS,
  TONE_TEXT_CLASS,
  parseSduiProps,
  type SduiNodeProps,
} from './sduiStyles';

// ==============================
// 私有布局填充判定辅助
// ==============================

const VIEWPORT_FILL_NODE_KINDS = new Set([
  'diff_viewer',
  'file_tree',
  'compact_list',
  'git_graph',
  'comment_thread',
  'entity_sidebar',
  'check_list',
  'file_preview',
]);

function hasViewportFillDescendant(children: readonly PluginViewNodeDto[]): boolean {
  for (const ch of children) {
    if (VIEWPORT_FILL_NODE_KINDS.has(ch.kind)) return true;
    if (ch.kind === 'stack' && ch.children?.length && hasViewportFillDescendant(ch.children)) {
      return true;
    }
  }
  return false;
}

function isViewportFillNode(node: PluginViewNodeDto): boolean {
  if (VIEWPORT_FILL_NODE_KINDS.has(node.kind)) return true;
  return node.kind === 'stack' && Boolean(node.children?.length && hasViewportFillDescendant(node.children));
}

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

/**
 * 为 `stack` 内部通过 `visibleWhen` 动态切入的子分支（如 GitHub 主列表 PR/Issue/Stacks/Actions 切页、
 * PR 详情左右两栏 概览/变更/提交/检查 切页与认证卡片展开）提供零干扰局部高斯模糊入场，同时保持同级静态顶栏与搜索框纹丝不动。
 */
const SduiStackConditionalContent: React.FC<{
  readonly stackId: string;
  readonly dir: 'row' | 'col' | 'grid';
  readonly edgeChrome: boolean;
  readonly readonlyCompact: boolean;
  readonly hasMirroredSplitHeader?: boolean;
  readonly childrenNodes: readonly PluginViewNodeDto[];
  readonly state: Record<string, unknown>;
  readonly onStateChange: (stateKey: string, value: unknown) => void;
  readonly onAction: SduiActionHandler;
}> = ({
  stackId,
  dir,
  edgeChrome,
  readonlyCompact,
  hasMirroredSplitHeader = false,
  childrenNodes,
  state,
  onStateChange,
  onAction,
}) => {
  const prevVisibleRef = React.useRef<{
    readonly stackId: string;
    readonly ids: ReadonlySet<string>;
  } | null>(null);

  const visibleConditionalIds = React.useMemo(() => {
    const ids = new Set<string>();
    for (let idx = 0; idx < childrenNodes.length; idx += 1) {
      const child = childrenNodes[idx]!;
      if (!child.visibleWhen?.trim()) continue;
      if (evaluateSafeBool(child.visibleWhen, state, true)) {
        ids.add(child.id || `${stackId}-ch-${idx}`);
      }
    }
    return ids;
  }, [childrenNodes, stackId, state]);

  const prevSnapshot =
    prevVisibleRef.current && prevVisibleRef.current.stackId === stackId
      ? prevVisibleRef.current.ids
      : null;

  useIsomorphicLayoutEffect(() => {
    prevVisibleRef.current = { stackId, ids: visibleConditionalIds };
  }, [stackId, visibleConditionalIds]);

  return (
    <>
      {childrenNodes.map((child, idx) => {
        const childKey = child.id || `${stackId}-ch-${idx}`;
        const hasCondition = Boolean(child.visibleWhen?.trim());
        if (hasCondition) {
          if (!visibleConditionalIds.has(childKey)) {
            return null;
          }
          const newlyRevealed = prevSnapshot !== null && !prevSnapshot.has(childKey);
          const skipOuterRevealBlur = hasMirroredSplitHeader && child.kind === 'git_graph';
          const fillViewport =
            !readonlyCompact && edgeChrome && dir === 'col' && isViewportFillNode(child);
          return (
            <SduiBlurReveal
              key={childKey}
              animateOnMount={newlyRevealed && !skipOuterRevealBlur}
              radiusPx={2.6}
              yPx={0}
              fromOpacity={0.34}
              durationMs={200}
              className={
                fillViewport
                  ? 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden'
                  : dir === 'col'
                    ? 'min-w-0 shrink-0'
                    : 'min-w-0'
              }
            >
              <SduiNode
                node={child}
                state={state}
                onStateChange={onStateChange}
                onAction={onAction}
              />
            </SduiBlurReveal>
          );
        }
        return (
          <SduiNode
            key={childKey}
            node={child}
            state={state}
            onStateChange={onStateChange}
            onAction={onAction}
          />
        );
      })}
    </>
  );
};

const SduiSliceMarkdownNode: React.FC<{
  readonly node: PluginViewNodeDto;
  readonly props: Record<string, unknown>;
  readonly fallbackText: string;
  readonly className: string;
}> = ({ node, props, fallbackText, className }) => {
  const dataParams = props.dataParams as Record<string, unknown> | undefined;
  const { data: sliceData, loading } = useSduiDataSlice<Record<string, unknown>>(
    node.dataKey,
    dataParams,
  );
  const mermaidField =
    typeof props.mermaidField === 'string' && props.mermaidField.trim()
      ? props.mermaidField.trim()
      : '';
  const headerField =
    typeof props.headerField === 'string' && props.headerField.trim()
      ? props.headerField.trim()
      : '';
  const contentField =
    typeof props.contentField === 'string' && props.contentField.trim()
      ? props.contentField.trim()
      : 'markdown';

  const rec =
    sliceData && typeof sliceData === 'object' && !Array.isArray(sliceData)
      ? sliceData
      : undefined;
  const mermaidCode =
    mermaidField && rec && typeof rec[mermaidField] === 'string'
      ? rec[mermaidField].trim()
      : '';
  const headerText =
    headerField && rec && typeof rec[headerField] === 'string'
      ? rec[headerField].trim()
      : '';
  const contentText =
    rec && typeof rec[contentField] === 'string'
      ? rec[contentField]
      : rec && typeof rec.content === 'string'
        ? rec.content
        : fallbackText;

  const slicePhase = loading && !mermaidCode && !contentText ? 'loading' : 'ready';
  const sliceBlurRef = useSduiBlurTransition<HTMLDivElement>(slicePhase, {
    radiusPx: 2.4,
    yPx: 0,
    fromOpacity: 0.36,
    durationMs: 190,
  });

  if (loading && !mermaidCode && !contentText) {
    return (
      <div
        ref={sliceBlurRef}
        data-sdui-node={node.id}
        data-sdui-kind="markdown"
        className="shrink-0 px-3 py-2.5"
        aria-hidden="true"
      >
        <div className="h-20 w-full rounded-md bg-muted/35 animate-pulse" />
      </div>
    );
  }

  return (
    <div
      ref={sliceBlurRef}
      data-sdui-node={node.id}
      data-sdui-kind="markdown"
      className={cn('shrink-0', className)}
    >
      {headerText ? (
        <div className="px-3 pt-2 pb-1 text-[11.5px] font-medium text-muted-foreground select-none">
          {headerText}
        </div>
      ) : null}
      {mermaidCode ? (
        <div data-slot="sdui-markdown-mermaid" className="px-3 py-2">
          <MermaidDiagram code={mermaidCode} />
        </div>
      ) : null}
      {contentText ? (
        <div className="px-3 py-2 select-text">
          <VerdorMarkdown profile="plugin-sdui" content={contentText} />
        </div>
      ) : null}
    </div>
  );
};

// ==============================
// 私有紧凑态顶栏下方主体切换包装器
// ==============================

const SduiRootToolbarOverlayBody: React.FC<{
  readonly modeKey: string;
  readonly isEdgeViewportFill: boolean;
  readonly overlay: React.ReactNode;
  readonly children: React.ReactNode;
}> = ({ modeKey, isEdgeViewportFill, overlay, children }) => {
  const blurRef = useSduiBlurTransition<HTMLDivElement>(modeKey, {
    radiusPx: 2.5,
    yPx: 0,
    fromOpacity: 0.36,
    durationMs: 195,
  });
  const hasOverlay = Boolean(overlay);

  return (
    <div
      ref={blurRef}
      data-slot="sdui-compact-body-stage"
      data-compact-mode={modeKey}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <div
        className={cn(
          hasOverlay
            ? 'hidden'
            : isEdgeViewportFill
              ? 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden'
              : 'flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-y-auto px-3 py-2.5',
        )}
      >
        {children}
      </div>
      {hasOverlay ? overlay : null}
    </div>
  );
};

// ==============================
// 内部递归节点渲染组件
// ==============================

/**
 * {@link SduiNode} 节点渲染属性（支持异步布尔返回值动作契约）。
 *
 * @internal
 */
export type SduiNodeRenderProps = Omit<SduiNodeProps, 'onAction'> & {
  onAction: SduiActionHandler;
};

/**
 * 归一化 `toolbar` 子节点：当同栏已存在带 `accountCardDataKey` 的账号弹出卡按钮时，
 * 收纳紧邻的独立图标刷新按钮（如旧版 Daemon 下发的 `gh-refresh-btn`），避免顶栏与卡片内出现双刷新图标；
 * 若账号弹出卡自身未声明 `refreshActionId`，则自动把被收纳按钮的 `refresh` 动作补注给账号弹出卡。
 */
function normalizeToolbarChildrenWithAccountPopover(
  children: readonly PluginViewNodeDto[],
  state: Readonly<Record<string, unknown>>,
): readonly PluginViewNodeDto[] {
  let hasAccountPopover = false;
  let standaloneRefreshActionId = '';
  let standaloneRefreshLabel = '';

  for (const child of children) {
    if (!evaluateSafeBool(child.visibleWhen, state, true)) continue;
    if ((child.kind ?? '').toLowerCase() !== 'button') continue;
    const cp = parseSduiProps(child.propsJson);
    if (typeof cp.accountCardDataKey === 'string' && cp.accountCardDataKey.trim()) {
      hasAccountPopover = true;
    } else if (
      cp.icon === 'refresh-cw' &&
      cp.iconOnly === true &&
      typeof child.actionId === 'string' &&
      child.actionId.trim() === 'refresh'
    ) {
      standaloneRefreshActionId = child.actionId.trim();
      standaloneRefreshLabel = (child.label || child.text || '').trim();
    }
  }

  if (!hasAccountPopover || !standaloneRefreshActionId) {
    return children;
  }

  const next: PluginViewNodeDto[] = [];
  for (const child of children) {
    if ((child.kind ?? '').toLowerCase() === 'button') {
      const cp = parseSduiProps(child.propsJson);
      if (
        cp.icon === 'refresh-cw' &&
        cp.iconOnly === true &&
        typeof child.actionId === 'string' &&
        child.actionId.trim() === 'refresh'
      ) {
        continue;
      }
      if (
        typeof cp.accountCardDataKey === 'string' &&
        cp.accountCardDataKey.trim() &&
        !(typeof cp.refreshActionId === 'string' && cp.refreshActionId.trim())
      ) {
        next.push({
          ...child,
          propsJson: JSON.stringify({
            ...cp,
            refreshActionId: standaloneRefreshActionId,
            ...(standaloneRefreshLabel ? { refreshLabel: standaloneRefreshLabel } : {}),
          }),
        });
        continue;
      }
    }
    next.push(child);
  }
  return next;
}

/**
 * `[Renderer]` 递归渲染单个 `ui.sdui@v1` 声明式视图节点。
 *
 * @remarks
 * - **安全条件裁剪**：依据 {@link evaluateSafeBool} 评估 `visibleWhen` 与 `disabledWhen`，
 *   动态控制显隐与禁用态；文本插值通过 {@link interpolateSafeText} 在白名单下展开；
 * - **支持节点类别**：宿主原生原语（`file_tree` / `diff_viewer` / `git_graph` / `file_preview` /
 *   `toolbar` / `segmented` / `compact_list` / `check_list` / `comment_thread` / `entity_sidebar` /
 *   `device_auth_card` / `sprite_sheet`）、容器类（`stack` / `split` / `tabs` / `scroll` / `collapsible` / `action_bar`）、
 *   展示类（`divider` / `text` / `markdown` / `badge` / `stat` / `kv` / `table` / `list` / `code` /
 *   `progress` / `empty`）与表单交互类（`button` / `input` / `search` / `select` / `checkbox` / `switch`）；
 * - **未知节点降级**：遇到未定义 `kind` 时安全回退为文本与子节点容器，避免渲染崩溃。
 *
 * @internal
 */
export const SduiNode: React.FC<SduiNodeRenderProps> = ({
  node,
  isRoot = false,
  state,
  onStateChange,
  onAction,
}) => {
  const { t } = useAppTranslation('market');
  const {
    slot,
    edgeChrome,
    isRefreshing = false,
    readonlyCompact = false,
    compactBodyOverlay,
    compactBodyModeKey,
    railHeaderOnly = false,
    mirroredSplitRightHeader,
  } = useSduiHostContext();
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const inToolbar = useSduiInToolbar();
  const [localCollapsed, setLocalCollapsed] = React.useState(false);
  const [selectOpen, setSelectOpen] = React.useState(false);
  const [buttonBusy, setButtonBusy] = React.useState(false);
  const buttonBusyRef = React.useRef(false);
  const mountedRef = React.useRef(true);

  React.useEffect(
    () => () => {
      mountedRef.current = false;
    },
    [],
  );

  if (!evaluateSafeBool(node.visibleWhen, state, true)) {
    return null;
  }

  const disabled = evaluateSafeBool(node.disabledWhen, state, false);
  const props = parseSduiProps(node.propsJson);
  const tone: PluginSemanticTone = node.tone ?? 'default';
  const surface: PluginSemanticSurface = node.surface ?? 'base';
  const label = interpolateSafeText(node.label, state);
  const text = interpolateSafeText(node.text, state);
  const children = node.children ?? [];

  const renderChildren = () =>
    children.map((child, idx) => (
      <SduiNode
        key={child.id || `${node.id}-ch-${idx}`}
        node={child}
        state={state}
        onStateChange={onStateChange}
        onAction={onAction}
      />
    ));

  const surfaceCls = surface !== 'base' ? SURFACE_CLASS[surface] : '';

  switch (node.kind) {
    case 'file_tree':
      return (
        <SduiFileTreeNode
          node={node}
          props={props}
          state={state}
          onStateChange={onStateChange}
          onAction={onAction}
        />
      );

    case 'diff_viewer':
      return (
        <SduiDiffViewerNode
          node={node}
          props={props}
          state={state}
          onStateChange={onStateChange}
          onAction={onAction}
        />
      );

    case 'git_graph':
      return (
        <SduiGitGraphNode
          node={node}
          props={props}
          state={state}
          onStateChange={onStateChange}
          onAction={onAction}
        />
      );

    case 'file_preview':
      return (
        <SduiFilePreviewNode
          node={node}
          props={props}
          state={state}
          onStateChange={onStateChange}
          onAction={onAction}
        />
      );

    case 'toolbar': {
      const toolbarChildren = normalizeToolbarChildrenWithAccountPopover(children, state);
      return (
        <SduiToolbarNode node={node} props={props} titleText={text || label}>
          {toolbarChildren.map((child, idx) => (
            <SduiNode
              key={child.id || `${node.id}-ch-${idx}`}
              node={child}
              state={state}
              onStateChange={onStateChange}
              onAction={onAction}
            />
          ))}
        </SduiToolbarNode>
      );
    }

    case 'segmented':
      return (
        <SduiSegmentedNode
          node={node}
          props={props}
          state={state}
          onStateChange={onStateChange}
          onAction={onAction}
          renderChildNode={(child, idx) => (
            <SduiNode
              key={child.id || `${node.id}-seg-${idx}`}
              node={child}
              state={state}
              onStateChange={onStateChange}
              onAction={onAction}
            />
          )}
        />
      );

    case 'compact_list':
      return (
        <SduiCompactListNode
          node={node}
          props={props}
          state={state}
          onStateChange={onStateChange}
          onAction={onAction}
        />
      );

    case 'check_list':
      return (
        <SduiCheckListNode
          node={node}
          props={props}
          state={state}
          onStateChange={onStateChange}
          onAction={onAction}
        />
      );

    case 'comment_thread':
      return (
        <SduiCommentThreadNode
          node={node}
          props={props}
          state={state}
          onStateChange={onStateChange}
          onAction={onAction}
        />
      );

    case 'entity_sidebar':
      return (
        <SduiEntitySidebarNode
          node={node}
          props={props}
          state={state}
          onStateChange={onStateChange}
          onAction={onAction}
        />
      );

    case 'device_auth_card':
      return (
        <SduiDeviceAuthCardNode
          node={node}
          props={props}
          state={state}
          onStateChange={onStateChange}
          onAction={onAction}
        />
      );

    case 'stack': {
      if (isRoot && railHeaderOnly) {
        const headerChildren: PluginViewNodeDto[] = [];
        for (const ch of children) {
          if (ch.kind === 'divider' || Boolean(ch.visibleWhen?.trim())) break;
          headerChildren.push(ch);
        }
        return (
          <div
            data-sdui-node={node.id}
            data-sdui-kind="stack"
            data-rail-header-only="true"
            className={cn('flex min-w-0 flex-col', surfaceCls)}
          >
            {headerChildren.map((child, idx) => (
              <SduiNode
                key={child.id || `${node.id}-hdr-${idx}`}
                node={child}
                state={state}
                onStateChange={onStateChange}
                onAction={onAction}
              />
            ))}
          </div>
        );
      }
      const rawDir = String(props.direction ?? 'col').trim().toLowerCase();
      const dir =
        rawDir === 'row' || rawDir === 'horizontal'
          ? 'row'
          : rawDir === 'grid' && !readonlyCompact
            ? 'grid'
            : 'col';
      const isCompact = Boolean(props.compact);
      const isFlushTop = Boolean(props.flushTop);
      const isEdgeViewportFill =
        !readonlyCompact && edgeChrome && dir === 'col' && !isCompact && hasViewportFillDescendant(children);
      const hasConditionalChildren =
        !readonlyCompact && children.some((ch) => Boolean(ch.visibleWhen?.trim()));
      const splitHostBodyOverlay = Boolean(
        isRoot &&
          !readonlyCompact &&
          slot === 'compact' &&
          dir === 'col' &&
          !isCompact &&
          children.length > 0 &&
          children[0]?.kind === 'toolbar' &&
          (compactBodyOverlay !== undefined || Boolean(compactBodyModeKey)),
      );
      if (splitHostBodyOverlay) {
        const leadingToolbar = children[0]!;
        const restChildren = children.slice(1);
        const restHasConditional = restChildren.some((ch) => Boolean(ch.visibleWhen?.trim()));
        return (
          <div
            data-sdui-node={node.id}
            data-sdui-kind="stack"
            className={cn('flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden', surfaceCls)}
          >
            <SduiNode
              key={leadingToolbar.id || `${node.id}-ch-0`}
              node={leadingToolbar}
              state={state}
              onStateChange={onStateChange}
              onAction={onAction}
            />
            <SduiRootToolbarOverlayBody
              modeKey={compactBodyModeKey || 'browse'}
              isEdgeViewportFill={isEdgeViewportFill}
              overlay={compactBodyOverlay}
            >
              {restHasConditional ? (
                <SduiStackConditionalContent
                  stackId={node.id}
                  dir={dir}
                  edgeChrome={edgeChrome}
                  readonlyCompact={readonlyCompact}
                  childrenNodes={restChildren}
                  state={state}
                  onStateChange={onStateChange}
                  onAction={onAction}
                />
              ) : (
                restChildren.map((child, idx) => (
                  <SduiNode
                    key={child.id || `${node.id}-ch-${idx + 1}`}
                    node={child}
                    state={state}
                    onStateChange={onStateChange}
                    onAction={onAction}
                  />
                ))
              )}
            </SduiRootToolbarOverlayBody>
          </div>
        );
      }
      return (
        <div
          data-sdui-node={node.id}
          data-sdui-kind="stack"
          className={cn(
            dir === 'row'
              ? readonlyCompact
                ? 'flex flex-wrap items-center gap-1.5'
                : 'flex flex-wrap items-center gap-2'
              : dir === 'grid'
                ? 'grid grid-cols-2 gap-2'
                : readonlyCompact
                  ? 'flex flex-col gap-1.5'
                  : isEdgeViewportFill
                    ? 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden'
                    : isCompact && edgeChrome
                      ? cn(
                          'flex shrink-0 flex-col gap-1.5 border-b border-border/50 px-2.5',
                          isFlushTop ? 'pt-0.5 pb-2' : 'py-2',
                        )
                      : edgeChrome
                        ? 'flex flex-col gap-2 overflow-y-auto px-3 py-2.5'
                        : 'flex flex-col gap-2',
            surfaceCls,
          )}
        >
          {hasConditionalChildren ? (
            <SduiStackConditionalContent
              stackId={node.id}
              dir={dir}
              edgeChrome={edgeChrome}
              readonlyCompact={readonlyCompact}
              hasMirroredSplitHeader={Boolean(mirroredSplitRightHeader)}
              childrenNodes={children}
              state={state}
              onStateChange={onStateChange}
              onAction={onAction}
            />
          ) : (
            renderChildren()
          )}
        </div>
      );
    }

    case 'split':
      return (
        <div
          data-sdui-node={node.id}
          data-sdui-kind="split"
          className={cn('grid grid-cols-1 gap-3 md:grid-cols-2', surfaceCls)}
        >
          {renderChildren()}
        </div>
      );

    case 'tabs': {
      const stateKey = node.stateKey || `${node.id}_tab`;
      const activeTab = String(state[stateKey] ?? children[0]?.id ?? '');
      const tabsTone = resolveSduiSegmentedTone(props);
      const tabsLayout = resolveSduiSegmentedLayout(props, inToolbar);
      const tabOptions = children.map((tab) => ({
        value: tab.id,
        label: interpolateSafeText(tab.label || tab.id, state),
        dataAttributes: { 'data-sdui-tab': tab.id },
      }));
      return (
        <div data-sdui-node={node.id} data-sdui-kind="tabs" className={cn('space-y-2.5', surfaceCls)}>
          <SegmentedControl
            role="tablist"
            tone={tabsTone}
            layout={tabsLayout}
            size={props.size === 'md' ? 'md' : props.size === 'sm' ? 'sm' : 'xs'}
            ariaLabel={label || stateKey}
            value={activeTab}
            options={tabOptions}
            onChange={(nextTab) => {
              onStateChange(stateKey, nextTab);
              if (!node.clientOnly && node.actionId) {
                onAction({
                  actionId: node.actionId,
                  actionKind: node.actionKind || 'call_plugin_action',
                  payloadJson: JSON.stringify({ value: nextTab, [stateKey]: nextTab }),
                });
              }
            }}
          />
          <SduiBlurReveal
            triggerKey={activeTab}
            radiusPx={2.6}
            yPx={0}
            fromOpacity={0.34}
            durationMs={200}
            className="min-w-0"
          >
            {children
              .filter((tab) => tab.id === activeTab)
              .map((tab) => (
                <div key={tab.id} role="tabpanel" className="space-y-2">
                  {(tab.children ?? []).map((c, i) => (
                    <SduiNode
                      key={c.id || `${tab.id}-${i}`}
                      node={c}
                      state={state}
                      onStateChange={onStateChange}
                      onAction={onAction}
                    />
                  ))}
                </div>
              ))}
          </SduiBlurReveal>
        </div>
      );
    }

    case 'scroll':
      return (
        <div
          data-sdui-node={node.id}
          data-sdui-kind="scroll"
          className={cn('max-h-72 overflow-y-auto pr-1', surfaceCls)}
        >
          {renderChildren()}
        </div>
      );

    case 'collapsible': {
      const stateKey = node.stateKey;
      const collapsed = stateKey ? Boolean(state[stateKey]) : localCollapsed;
      const toggle = () => {
        if (stateKey) {
          onStateChange(stateKey, !collapsed);
        } else {
          setLocalCollapsed((v) => !v);
        }
      };
      return (
        <div data-sdui-node={node.id} data-sdui-kind="collapsible" className={cn('rounded-lg border border-border bg-card', surfaceCls)}>
          <button
            type="button"
            onClick={toggle}
            className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-[12.5px] font-medium text-foreground cursor-pointer hover:bg-accent/40"
          >
            {collapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
            <span>{label || t('plugins.sdui.toggleCollapse')}</span>
          </button>
          {!collapsed ? (
            <SduiBlurReveal
              animateOnMount
              radiusPx={2.2}
              yPx={0}
              fromOpacity={0.38}
              durationMs={185}
              className="space-y-2 border-t border-border p-3"
            >
              {renderChildren()}
            </SduiBlurReveal>
          ) : null}
        </div>
      );
    }

    case 'divider':
      return (
        <hr
          data-sdui-node={node.id}
          className={cn('w-full shrink-0', edgeChrome ? 'border-border/60' : 'border-border')}
        />
      );

    case 'text':
      return (
        <p
          data-sdui-node={node.id}
          data-sdui-tone={tone}
          className={cn(
            readonlyCompact ? 'text-[12px] leading-snug select-text' : 'text-[12.5px] leading-relaxed',
            TONE_TEXT_CLASS[tone],
          )}
        >
          {text || label}
        </p>
      );

    case 'markdown':
      if (!readonlyCompact && node.dataKey) {
        return (
          <SduiSliceMarkdownNode
            node={node}
            props={props}
            fallbackText={text}
            className={cn(TONE_TEXT_CLASS[tone], surfaceCls)}
          />
        );
      }
      return (
        <div
          data-sdui-node={node.id}
          data-sdui-kind="markdown"
          className={cn(TONE_TEXT_CLASS[tone], surfaceCls, readonlyCompact && 'select-text text-[12px]')}
        >
          <VerdorMarkdown profile="plugin-sdui" content={text} />
        </div>
      );

    case 'badge':
      if (inToolbar) {
        return (
          <span
            data-sdui-node={node.id}
            data-sdui-tone={tone}
            className={cn(
              'inline-flex w-fit shrink-0 items-center px-1.5 font-mono text-[11.5px] font-medium leading-4 tabular-nums',
              tone === 'primary'
                ? 'text-foreground/90'
                : tone === 'muted' || tone === 'default'
                  ? 'text-muted-foreground'
                  : TONE_TEXT_CLASS[tone],
            )}
          >
            {text || label}
          </span>
        );
      }
      return (
        <span
          data-sdui-node={node.id}
          data-sdui-tone={tone}
          className={cn(
            'inline-flex w-fit shrink-0 items-center rounded-md border px-2 py-0.5 text-[11px] font-medium leading-4',
            TONE_BADGE_CLASS[tone],
          )}
        >
          {text || label}
        </span>
      );

    case 'stat': {
      const statBody = (
        <>
          <div className="truncate text-[11px] text-muted-foreground">{label}</div>
          <div
            className={cn(
              'mt-1 font-mono font-semibold leading-none tabular-nums',
              readonlyCompact ? 'text-[15px] select-text' : 'text-[18px]',
              TONE_TEXT_CLASS[tone],
            )}
          >
            {text || String(props.value ?? '')}
          </div>
          {typeof props.trend === 'string' && props.trend ? (
            <div className="mt-1 truncate text-[10.5px] text-muted-foreground">{props.trend}</div>
          ) : null}
        </>
      );
      if (!readonlyCompact && node.actionId) {
        return (
          <button
            type="button"
            data-sdui-node={node.id}
            disabled={disabled}
            onClick={() =>
              onAction({
                actionId: node.actionId!,
                actionKind: node.actionKind || 'call_plugin_action',
                payloadJson: node.actionPayloadJson || '{}',
              })
            }
            className="w-full rounded-lg border border-border/80 bg-card px-3 py-2.5 text-left tx-fast cursor-pointer hover:border-emphasis/45 hover:bg-accent/35 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {statBody}
          </button>
        );
      }
      return (
        <div
          data-sdui-node={node.id}
          className={cn(
            'rounded-lg border border-border/80 bg-card',
            readonlyCompact ? 'px-2.5 py-1.5' : 'px-3 py-2.5',
          )}
        >
          {statBody}
        </div>
      );
    }

    case 'kv':
    case 'kv_list': {
      const entries = Array.isArray(props.items)
        ? (props.items as Array<{ key?: string; label?: string; value?: string }>).map((item) => ({
            key: String(item.key ?? item.label ?? ''),
            value: String(item.value ?? ''),
          }))
        : [{ key: label, value: text }];
      return (
        <dl
          data-sdui-node={node.id}
          data-sdui-kind="kv"
          className={cn(
            'grid grid-cols-[auto_1fr] gap-x-3 gap-y-1',
            readonlyCompact ? 'text-[11.5px]' : 'text-[12px]',
            surfaceCls,
          )}
        >
          {entries.map((item, idx) => (
            <React.Fragment key={`${item.key}-${idx}`}>
              <dt className="text-muted-foreground">{item.key}</dt>
              <dd className={cn('font-mono text-foreground', readonlyCompact && 'select-text')}>
                {interpolateSafeText(item.value, state)}
              </dd>
            </React.Fragment>
          ))}
        </dl>
      );
    }

    case 'table':
      return <SduiTableNode node={node} props={props} state={state} onStateChange={onStateChange} onAction={onAction} />;

    case 'list': {
      const stateItems = !readonlyCompact && node.stateKey && Array.isArray(state[node.stateKey])
        ? (state[node.stateKey] as Array<Record<string, unknown>>)
        : null;
      const rawItems = stateItems ?? (Array.isArray(props.items) ? (props.items as Array<Record<string, unknown>>) : []);
      const items = readonlyCompact ? rawItems.slice(0, 12) : rawItems;
      const rowKey = typeof props.row_key === 'string' && props.row_key ? props.row_key : 'id';
      const selectedItemId = readonlyCompact ? '' : String(state.selectedItemId ?? '');
      const nextCursor = readonlyCompact
        ? ''
        : (typeof state.__cursor === 'string' && state.__cursor) ||
          (typeof props.cursor === 'string' ? props.cursor : '');
      return (
        <div data-sdui-node={node.id} data-sdui-kind="list" className={readonlyCompact ? 'space-y-1' : 'space-y-1.5'}>
          {label ? (
            <div className="flex items-center justify-between px-0.5 text-[11px] font-medium text-muted-foreground">
              <span>{label}</span>
              {items.length > 0 ? (
                <span className="font-mono text-[10.5px] tabular-nums">{items.length}</span>
              ) : null}
            </div>
          ) : null}
          {items.length > 0
            ? items.map((item, idx) => {
                const itemId = String(item[rowKey] ?? idx);
                const isSelected = Boolean(selectedItemId && selectedItemId === itemId);
                const itemNumber = item.number !== undefined && item.number !== null ? String(item.number) : '';
                const itemTitle = String(item.title ?? item.label ?? item[rowKey] ?? '');
                const itemSubtitle = item.subtitle ? String(item.subtitle) : '';
                const itemBadge = item.badge ? String(item.badge) : item.status ? String(item.status) : '';
                const rawBadgeTone = String(item.badgeTone ?? 'muted') as PluginSemanticTone;
                const badgeCls = TONE_BADGE_CLASS[rawBadgeTone] ?? TONE_BADGE_CLASS.muted;
                const itemLabels = Array.isArray(item.labels)
                  ? (item.labels as unknown[]).map((l) => String(l)).filter(Boolean).slice(0, 3)
                  : [];
                const itemContent = (
                  <>
                    <div className="flex items-start justify-between gap-2">
                      <div
                        className={cn(
                          'min-w-0 flex-1 font-medium leading-snug text-foreground',
                          readonlyCompact ? 'text-[12px] select-text' : 'text-[12.5px]',
                        )}
                      >
                        {itemNumber ? (
                          <span className="mr-1.5 font-mono text-[11.5px] font-normal text-muted-foreground">
                            #{itemNumber}
                          </span>
                        ) : null}
                        <span className="break-words">{itemTitle}</span>
                      </div>
                      {itemBadge ? (
                        <span
                          className={cn(
                            'inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 text-[10px] font-medium leading-3.5',
                            badgeCls,
                          )}
                        >
                          {itemBadge}
                        </span>
                      ) : null}
                    </div>
                    {itemSubtitle || itemLabels.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                        {itemSubtitle ? (
                          <span className={cn('truncate font-mono text-[10.5px]', readonlyCompact && 'select-text')}>
                            {itemSubtitle}
                          </span>
                        ) : null}
                        {itemLabels.map((lb) => (
                          <span
                            key={lb}
                            className="inline-flex items-center rounded bg-muted px-1.5 py-px text-[10px] text-muted-foreground"
                          >
                            {lb}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </>
                );
                if (readonlyCompact) {
                  return (
                    <div
                      key={itemId}
                      data-sdui-list-item={itemId}
                      className="flex w-full flex-col gap-0.5 rounded-md border border-border/75 bg-card/80 px-2.5 py-1.5 text-left"
                    >
                      {itemContent}
                    </div>
                  );
                }
                return (
                  <button
                    key={itemId}
                    type="button"
                    data-sdui-list-item={itemId}
                    data-selected={isSelected ? 'true' : undefined}
                    onClick={() => {
                      if (node.actionId) {
                        onAction({
                          actionId: node.actionId,
                          actionKind: node.actionKind || 'call_plugin_action',
                          payloadJson: JSON.stringify(item),
                        });
                      }
                    }}
                    className={cn(
                      'flex w-full flex-col gap-1 rounded-lg border px-3 py-2.5 text-left tx-fast cursor-pointer',
                      isSelected
                        ? 'border-emphasis/45 bg-emphasis/6'
                        : 'border-border/80 bg-card hover:border-emphasis/35 hover:bg-accent/40',
                    )}
                  >
                    {itemContent}
                  </button>
                );
              })
            : children.length > 0
              ? renderChildren()
              : null}
          {!readonlyCompact && nextCursor && node.actionId ? (
            <button
              type="button"
              onClick={() =>
                onAction({
                  actionId: typeof props.load_more_action === 'string' ? props.load_more_action : node.actionId || 'load_more',
                  actionKind: 'call_plugin_action',
                  payloadJson: JSON.stringify({ cursor: nextCursor }),
                  cursor: nextCursor,
                })
              }
              className="inline-flex h-7 items-center rounded-md border border-border bg-card px-2.5 text-[11.5px] text-foreground cursor-pointer hover:text-emphasis"
            >
              {t('plugins.sdui.loadNextPage')}
            </button>
          ) : null}
        </div>
      );
    }

    case 'code':
      return (
        <div data-sdui-node={node.id} className="overflow-hidden rounded-lg border border-border bg-muted/40">
          <div className="flex items-center justify-between border-b border-border px-2.5 py-1 text-[11px] text-muted-foreground">
            <span className="font-mono">{String(props.language ?? label ?? 'code')}</span>
            <button
              type="button"
              onClick={() =>
                onAction({
                  actionId: node.actionId || 'quote_code',
                  actionKind: 'compose_quote',
                  payloadJson: JSON.stringify({ text }),
                })
              }
              className="inline-flex items-center gap-1 cursor-pointer hover:text-foreground"
            >
              <Copy className="size-3" />
              <span>{t('plugins.sdui.quote')}</span>
            </button>
          </div>
          <pre className="overflow-x-auto p-2.5 font-mono text-[11.5px] text-foreground">{text}</pre>
        </div>
      );

    case 'progress': {
      const value = Number(props.value ?? (node.stateKey ? state[node.stateKey] : 0) ?? 0);
      const max = Math.max(1, Number(props.max ?? 100));
      const pct = Math.max(0, Math.min(100, Math.round((value / max) * 100)));
      return (
        <div data-sdui-node={node.id} className="space-y-1">
          {label ? (
            <div className="flex justify-between text-[11.5px] text-muted-foreground">
              <span>{label}</span>
              <span className="font-mono">{pct}%</span>
            </div>
          ) : null}
          <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary tx-fast" style={{ width: `${pct}%` }} />
          </div>
        </div>
      );
    }

    case 'empty':
      return (
        <div
          data-sdui-node={node.id}
          className="rounded-lg border border-dashed border-border/75 bg-muted/20 px-3.5 py-5 text-center text-[12px] leading-relaxed text-muted-foreground"
        >
          {text || label || t('plugins.sdui.noData')}
        </div>
      );

    case 'button': {
      const rawBtnLabel = label || text || t('plugins.sdui.execute');
      const isGhostButton = inToolbar || props.variant === 'ghost';
      const iconName = typeof props.icon === 'string' ? props.icon.trim().toLowerCase() : '';
      const iconOnly = Boolean(props.iconOnly && iconName);
      const isRefreshButton = iconName === 'refresh-cw' || node.actionId === 'refresh';
      const isRefreshBusy = isRefreshButton && (buttonBusy || isRefreshing);
      const effectiveDisabled = disabled || isRefreshBusy;
      const shouldSpinRefresh = isRefreshBusy && effectiveMotionMode === 'full';
      const hasLeadingBackArrow = isGhostButton && rawBtnLabel.startsWith('←');
      const displayBtnLabel = hasLeadingBackArrow
        ? rawBtnLabel.replace(/^←\s*/, '').trim() || rawBtnLabel
        : rawBtnLabel;
      const avatarDataUrl =
        typeof props.avatarDataUrl === 'string' ? props.avatarDataUrl.trim() : '';
      const avatarResolveDataKey =
        typeof props.avatarResolveDataKey === 'string'
          ? props.avatarResolveDataKey.trim()
          : undefined;
      const avatarResolveTarget =
        typeof props.avatarResolveTarget === 'string'
          ? props.avatarResolveTarget.trim()
          : undefined;
      const accountCardDataKey =
        typeof props.accountCardDataKey === 'string' ? props.accountCardDataKey.trim() : '';
      const hasButtonAvatar = Boolean(avatarDataUrl || (avatarResolveDataKey && avatarResolveTarget));
      const buttonClassName = cn(
        'inline-flex items-center justify-center gap-1.5 rounded-md text-[12px] font-medium tx-fast cursor-pointer disabled:cursor-not-allowed disabled:opacity-50',
        isGhostButton
          ? tone === 'primary'
            ? 'h-6.5 bg-primary px-2.5 text-[11.5px] text-primary-foreground hover:opacity-90'
            : tone === 'destructive'
              ? 'h-7 px-2 text-destructive hover:bg-destructive/12'
              : cn(
                  'h-7 text-muted-foreground hover:bg-accent/70 hover:text-foreground',
                  iconOnly ? 'w-7 px-0' : 'px-2',
                )
          : cn(
              'h-7 border px-2.5',
              tone === 'primary'
                ? 'border-primary bg-primary text-primary-foreground hover:opacity-90'
                : tone === 'destructive'
                  ? 'border-destructive/40 bg-destructive/12 text-destructive hover:bg-destructive/20'
                  : 'border-border bg-card text-foreground hover:border-emphasis/50 hover:text-emphasis',
            ),
      );
      if (accountCardDataKey) {
        const accountLabel =
          typeof props.accountLogin === 'string' && props.accountLogin.trim()
            ? `@${props.accountLogin.trim().replace(/^@/, '')}`
            : label || text || '';
        return (
          <SduiAccountPopoverButton
            nodeId={node.id}
            displayLabel={accountLabel}
            buttonClassName={buttonClassName}
            disabled={effectiveDisabled}
            accountCardDataKey={accountCardDataKey}
            avatarDataUrl={avatarDataUrl || undefined}
            avatarResolveDataKey={avatarResolveDataKey}
            avatarResolveTarget={avatarResolveTarget}
            accountLogin={typeof props.accountLogin === 'string' ? props.accountLogin : undefined}
            accountHost={typeof props.accountHost === 'string' ? props.accountHost : undefined}
            authMethod={typeof props.authMethod === 'string' ? props.authMethod : undefined}
            authMethodLabel={
              typeof props.authMethodLabel === 'string' ? props.authMethodLabel : undefined
            }
            profileWebUrl={
              typeof props.profileWebUrl === 'string' ? props.profileWebUrl : undefined
            }
            refreshActionId={
              typeof props.refreshActionId === 'string' ? props.refreshActionId : undefined
            }
            refreshLabel={typeof props.refreshLabel === 'string' ? props.refreshLabel : undefined}
            onAction={onAction}
          />
        );
      }
      if (props.entityActionsMenu === true) {
        return (
          <SduiEntityToolbarMoreButton
            node={node}
            props={props}
            displayLabel={displayBtnLabel}
            buttonClassName={buttonClassName}
            disabled={effectiveDisabled}
            onAction={onAction}
          />
        );
      }
      const btnIcon =
        iconName === 'refresh-cw' ? (
          <RefreshCw
            className={cn(
              'size-3.5 shrink-0',
              shouldSpinRefresh && 'motion-safe:animate-spin',
            )}
            strokeWidth={1.8}
            aria-hidden="true"
          />
        ) : hasLeadingBackArrow ? (
          <ArrowLeft className="size-3.5 shrink-0" strokeWidth={1.85} aria-hidden="true" />
        ) : hasButtonAvatar ? (
          <SduiUserAvatar
            name={displayBtnLabel}
            avatarUrl={avatarDataUrl || avatarResolveTarget}
            resolveDataKey={avatarResolveDataKey}
            size="xs"
          />
        ) : null;

      return (
        <button
          type="button"
          data-sdui-node={node.id}
          data-sdui-refresh-busy={isRefreshBusy ? 'true' : undefined}
          disabled={effectiveDisabled}
          aria-busy={isRefreshBusy || undefined}
          title={iconOnly ? rawBtnLabel : undefined}
          aria-label={iconOnly || isRefreshButton ? rawBtnLabel : undefined}
          onClick={() => {
            if (isRefreshButton) {
              if (buttonBusyRef.current) return;
              buttonBusyRef.current = true;
              setButtonBusy(true);
              void Promise.resolve(
                onAction({
                  actionId: node.actionId || node.id,
                  actionKind: node.actionKind || 'call_plugin_action',
                  payloadJson: node.actionPayloadJson || '{}',
                }),
              ).finally(() => {
                buttonBusyRef.current = false;
                if (mountedRef.current) {
                  setButtonBusy(false);
                }
              });
              return;
            }
            onAction({
              actionId: node.actionId || node.id,
              actionKind: node.actionKind || 'call_plugin_action',
              payloadJson: node.actionPayloadJson || '{}',
            });
          }}
          className={buttonClassName}
        >
          {btnIcon}
          {!iconOnly ? <span className="truncate">{displayBtnLabel}</span> : null}
        </button>
      );
    }

    case 'search': {
      const stateKey = node.stateKey || node.id;
      const val = String(state[stateKey] ?? '');
      const handleSearchVal = (nextVal: string) => {
        onStateChange(stateKey, nextVal);
        if (!node.clientOnly && node.actionId) {
          onAction({
            actionId: node.actionId,
            actionKind: node.actionKind || 'call_plugin_action',
            payloadJson: JSON.stringify({ value: nextVal, [stateKey]: nextVal }),
          });
        }
      };
      if (props.mode === 'qualifier') {
        const scopeKey =
          typeof props.scopeStateKey === 'string' && props.scopeStateKey.trim()
            ? props.scopeStateKey.trim()
            : '';
        const activeScope = scopeKey ? String(state[scopeKey] ?? '') : undefined;
        return (
          <div
            data-sdui-node={node.id}
            className={cn('block space-y-1', props.variant === 'flush' && 'px-2.5 py-1')}
          >
            {label ? <span className="block text-[11.5px] text-muted-foreground">{label}</span> : null}
            <SduiQualifierSearchInput
              disabled={disabled}
              value={val}
              props={props}
              activeScope={activeScope}
              onChange={handleSearchVal}
            />
          </div>
        );
      }
      return (
        <div
          data-sdui-node={node.id}
          className={cn('block space-y-1', props.variant === 'flush' && 'px-2.5 py-1')}
        >
          {label ? <span className="block text-[11.5px] text-muted-foreground">{label}</span> : null}
          <SearchFilterInput
            disabled={disabled}
            value={val}
            debounceMs={0}
            placeholder={typeof props.placeholder === 'string' ? props.placeholder : ''}
            onChange={handleSearchVal}
            className="h-7.5 px-2"
            inputClassName="text-[12px]"
          />
        </div>
      );
    }

    case 'input': {
      const stateKey = node.stateKey || node.id;
      const val = String(state[stateKey] ?? '');
      return (
        <label data-sdui-node={node.id} className={cn('block space-y-1', props.variant === 'flush' && 'px-2.5 py-1')}>
          {label ? <span className="text-[11.5px] text-muted-foreground">{label}</span> : null}
          <input
            type="text"
            disabled={disabled}
            value={val}
            placeholder={typeof props.placeholder === 'string' ? props.placeholder : ''}
            onChange={(e) => {
              const nextVal = e.target.value;
              onStateChange(stateKey, nextVal);
              if (!node.clientOnly && node.actionId) {
                onAction({
                  actionId: node.actionId,
                  actionKind: node.actionKind || 'call_plugin_action',
                  payloadJson: JSON.stringify({ value: nextVal, [stateKey]: nextVal }),
                });
              }
            }}
            className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-[12px] text-foreground placeholder:text-muted-foreground focus:border-ring/70 focus:outline-none select-text"
          />
        </label>
      );
    }

    case 'select': {
      const stateKey = node.stateKey || node.id;
      const val = String(state[stateKey] ?? '');
      const options = Array.isArray(props.options)
        ? (props.options as Array<{ value: string; label?: string; description?: string }>)
        : [];
      const placeholder =
        typeof props.placeholder === 'string' && props.placeholder
          ? props.placeholder
          : t('plugins.sdui.selectPlaceholder');
      const selectedOpt = options.find((opt) => opt.value === val) ?? null;
      return (
        <div data-sdui-node={node.id} data-sdui-kind="select" className="space-y-1">
          {label ? <span className="block text-[11.5px] text-muted-foreground">{label}</span> : null}
          <Popover open={selectOpen} onOpenChange={setSelectOpen}>
            <PopoverTrigger
              render={
                <button
                  type="button"
                  disabled={disabled}
                  data-sdui-select-trigger={node.id}
                  className={cn(
                    'flex items-center justify-between gap-1.5 text-left text-[12px] text-foreground tx-fast cursor-pointer focus:outline-none disabled:cursor-not-allowed disabled:opacity-50',
                    inToolbar
                      ? 'h-7 min-w-0 max-w-full rounded-md px-2 hover:bg-accent/70'
                      : 'h-8 w-full rounded-lg border border-border bg-card px-2.5 hover:border-emphasis/45 focus:border-primary',
                  )}
                />
              }
            >
              <span className="truncate font-medium">
                {selectedOpt ? selectedOpt.label || selectedOpt.value : placeholder}
              </span>
              <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </PopoverTrigger>
            <PopoverContent
              align="start"
              sideOffset={4}
              className="w-[var(--anchor-width)] min-w-[210px] max-w-[320px] p-1"
            >
              <div role="listbox" className="max-h-60 space-y-0.5 overflow-y-auto">
                {options.map((opt) => {
                  const active = opt.value === val;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={active}
                      data-sdui-select-option={opt.value}
                      onClick={() => {
                        setSelectOpen(false);
                        onStateChange(stateKey, opt.value);
                        if (!node.clientOnly && node.actionId) {
                          onAction({
                            actionId: node.actionId,
                            actionKind: node.actionKind || 'call_plugin_action',
                            payloadJson: JSON.stringify({ value: opt.value, [stateKey]: opt.value }),
                          });
                        }
                      }}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[12px] tx-fast cursor-pointer',
                        active
                          ? 'bg-accent font-medium text-foreground'
                          : 'text-foreground/90 hover:bg-accent/60',
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{opt.label || opt.value}</span>
                        {opt.description ? (
                          <span className="block truncate font-mono text-[10.5px] font-normal text-muted-foreground">
                            {opt.description}
                          </span>
                        ) : null}
                      </span>
                      {active ? <Check className="size-3.5 shrink-0 text-emphasis" aria-hidden="true" /> : null}
                    </button>
                  );
                })}
              </div>
            </PopoverContent>
          </Popover>
        </div>
      );
    }

    case 'checkbox':
    case 'switch': {
      const stateKey = node.stateKey || node.id;
      const checked = Boolean(state[stateKey]);
      return (
        <label data-sdui-node={node.id} className="inline-flex items-center gap-2 text-[12px] text-foreground cursor-pointer">
          <input
            type="checkbox"
            disabled={disabled}
            checked={checked}
            onChange={(e) => onStateChange(stateKey, e.target.checked)}
            className="size-3.5 rounded border-input accent-primary"
          />
          <span>{label || text}</span>
        </label>
      );
    }

    case 'action_bar':
      return (
        <div data-sdui-node={node.id} className="flex flex-wrap items-center justify-end gap-2 pt-1">
          {renderChildren()}
        </div>
      );

    case 'sprite_sheet':
      return <SduiSpriteSheetNode node={node} state={state} onAction={onAction} />;

    default:
      return (
        <div data-sdui-node={node.id} className="text-[12px] text-muted-foreground">
          {text || label}
          {renderChildren()}
        </div>
      );
  }
};
