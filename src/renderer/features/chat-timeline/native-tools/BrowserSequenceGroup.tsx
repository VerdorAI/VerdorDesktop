/**
 * `[Renderer]` 连续 `>= 3` 步常规浏览器操作零跳动可展开聚合轨组件（`design/0093` §6.1）。
 *
 * @remarks
 * - **零跳动与防闪烁铁律**：组件 React `key` 与 `data-browser-group-anchor` 固定锚定首步 `firstNode.id`，
 *   并继承 `animatedStepIds.has(firstNode.id)` 入场去重，从 2 步升至 3 步升级为聚合轨绝不触发二次模糊重入场；
 * - **双轨道模式支持**：在 `FlowTimelineBlockView` 中经 `SemanticCollapsibleGroup` + `SemanticSubStepItem` 精准共轴 `x = 12px`，
 *   在独立 `ActivityTimeline` 与单测中以平滑 `VelvetCollapse` 展开/收起并在 `onSettled` 回写单层虚拟视口测高。
 */

import * as React from 'react';
import { ChevronRight, Globe } from 'lucide-react';
import {
  SemanticCollapsibleGroup,
  SemanticSubStepItem,
  type SemanticRailMeta,
  type SemanticRailTone,
} from '@/components/ui/semantic-timeline-rail';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import type { ToolCallTimelineItem } from '@/entities/timeline/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { BrowserToolCard } from './BrowserToolCard';

// ==============================
// 导出浏览器操作轨段落数据与组件属性
// ==============================

/** 连续 `>= 3` 步常规浏览器步骤聚合形成的段落描述。 */
export interface BrowserSequenceSegment {
  readonly kind: 'browser_group';
  /** 固定锚定首步 ID（`browser-seq:${firstNodeId}`），防止 2 步升 3 步触发重挂载。 */
  readonly id: string;
  /** 序列首步节点 ID，用于 `animatedStepIds` 入场去重与稳定锚点。 */
  readonly firstNodeId: string;
  readonly nodes: readonly ToolCallTimelineItem[];
  readonly displayHost: string;
  readonly hasRunning: boolean;
  readonly hasError: boolean;
}

/** {@link BrowserSequenceGroup} 组件输入属性。 */
export interface BrowserSequenceGroupProps {
  /** 连续浏览器操作轨段落快照（`nodes.length >= 3`）。 */
  readonly group: BrowserSequenceSegment;
  /** 当前是否处于展开状态（活态尾部默认展开，历史态由正向 `expandedBrowserGroups` 控制）。 */
  readonly expanded: boolean;
  /** 是否处于活跃回合尾部平滑可见态。 */
  readonly isLiveTail?: boolean;
  /** 首步是否已播放过入场动效（为 `true` 时强制禁用二次入场模糊闪烁）。 */
  readonly skipEnterAnimation?: boolean;
  /** 切换展开/收起回调。 */
  readonly onToggle: (event: React.MouseEvent<HTMLButtonElement>) => void;
  /** 折叠过渡落定后通知单层虚拟化索引回写实测高度。 */
  readonly onSettled?: () => void;
  /** 语义轨道元信息（传入时以 `SemanticCollapsibleGroup` 渲染共轴左轨）。 */
  readonly rail?: SemanticRailMeta;
  /** 展开态颈线目标色（首子步语义色）。 */
  readonly neckToTone?: SemanticRailTone;
  /** 展开态尾桥起始色（末子步语义色）。 */
  readonly tailBridgeFromTone?: SemanticRailTone;
  /** 待审批工具 ID 集合。 */
  readonly pendingApprovalToolIds?: ReadonlySet<string>;
  /** 轮级步骤详情展开缓存。 */
  readonly expandedDetails?: Set<string>;
  /** 独立时间轴模式下是否绘制下方连接线。 */
  readonly showTrailingConnector?: boolean;
  readonly className?: string;
}

function classifyBrowserStepTone(
  node: ToolCallTimelineItem,
  pendingApprovalToolIds?: ReadonlySet<string>,
): { readonly dotKind: SemanticRailMeta['dotKind']; readonly tone: SemanticRailTone } {
  const phase = node.toolMeta?.phase;
  if (
    pendingApprovalToolIds?.has(node.toolCallId) ||
    phase === 'NATIVE_TOOL_PHASE_WAITING_APPROVAL' ||
    phase === 'NATIVE_TOOL_PHASE_WAITING_HUMAN'
  ) {
    return { dotKind: 'amber-spin', tone: 'amber' };
  }
  if (node.isError || phase === 'NATIVE_TOOL_PHASE_FAILED' || phase === 'NATIVE_TOOL_PHASE_DENIED') {
    return { dotKind: 'cinnabar-solid', tone: 'cinnabar' };
  }
  if (node.status === 'aborted' || phase === 'NATIVE_TOOL_PHASE_CANCELLED') {
    return { dotKind: 'neutral-solid', tone: 'neutral' };
  }
  const running =
    node.status === 'running' ||
    phase === 'NATIVE_TOOL_PHASE_PREPARING' ||
    phase === 'NATIVE_TOOL_PHASE_RUNNING';
  return {
    dotKind: running ? 'running-spin' : 'lapis-solid',
    tone: 'lapis',
  };
}

// ==============================
// 导出浏览器操作轨聚合组件
// ==============================

/**
 * `[Renderer]` 连续 `>= 3` 步常规浏览器动作的零跳动可展开操作轨组件。
 */
export const BrowserSequenceGroup: React.FC<BrowserSequenceGroupProps> = React.memo(
  function BrowserSequenceGroup({
    group,
    expanded,
    isLiveTail = false,
    skipEnterAnimation = false,
    onToggle,
    onSettled,
    rail,
    neckToTone = 'lapis',
    tailBridgeFromTone = 'lapis',
    pendingApprovalToolIds,
    expandedDetails,
    showTrailingConnector = false,
    className,
  }) {
    const { t } = useAppTranslation('chat');
    const stepCount = group.nodes.length;

    const titleText = group.hasRunning
      ? t('nativeTools.browser.sequenceRunning', { count: stepCount })
      : group.displayHost
        ? t('nativeTools.browser.sequenceSummaryWithHost', {
            host: group.displayHost,
            count: stepCount,
          })
        : t('nativeTools.browser.sequenceSummary', { count: stepCount });

    const actionHint = expanded
      ? t('nativeTools.browser.sequenceCollapse')
      : t('nativeTools.browser.sequenceExpand', { count: stepCount });

    const renderBrowserChild = (child: ToolCallTimelineItem, childRailMode: 'legacy' | 'semantic') => {
      const meta = child.toolMeta;
      const detail = meta?.browser;
      if (!meta || !detail) return null;
      return (
        <BrowserToolCard
          tool={child}
          meta={meta}
          detail={detail}
          railMode={childRailMode}
          showConnector={false}
          isWaitingApproval={Boolean(pendingApprovalToolIds?.has(child.toolCallId))}
          expandedDetails={expandedDetails}
          onDetailSettled={onSettled}
        />
      );
    };

    // 模式 A：单层文档流语义轨道集成模式（FlowTimelineBlockView）
    if (rail) {
      return (
        <div
          data-slot="browser-sequence-group"
          data-group-id={group.id}
          data-browser-group-anchor={group.firstNodeId}
          data-browser-group-expanded={expanded ? 'true' : 'false'}
          data-browser-group-live-tail={isLiveTail ? 'true' : 'false'}
          data-skip-enter-animation={skipEnterAnimation ? 'true' : 'false'}
          data-timeline-node={group.firstNodeId}
          data-timeline-declarative-motion="true"
          className={className}
        >
          <SemanticCollapsibleGroup
            rail={rail}
            open={expanded}
            onToggle={onToggle}
            title={
              <span className="inline-flex items-center gap-1.5">
                <Globe className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
                <span>{titleText}</span>
              </span>
            }
            countBadge={t('timeline.itemCount', { count: stepCount })}
            isLive={group.hasRunning && !expanded}
            neckToTone={neckToTone}
            tailBridgeFromTone={tailBridgeFromTone}
            isChainEnd={rail.toTone === null}
            lazyMount={!expanded}
            onSettled={() => onSettled?.()}
            trailingSlot={
              <span className="text-[11px] text-muted-foreground/75">{actionHint}</span>
            }
          >
            {group.nodes.map((child, idx) => {
              const childRail = classifyBrowserStepTone(child, pendingApprovalToolIds);
              const prevChild = idx > 0 ? group.nodes[idx - 1] : null;
              const prevTone = prevChild
                ? classifyBrowserStepTone(prevChild, pendingApprovalToolIds).tone
                : rail.fromTone;
              const nextChild = idx + 1 < group.nodes.length ? group.nodes[idx + 1] : null;
              const nextTone = nextChild
                ? classifyBrowserStepTone(nextChild, pendingApprovalToolIds).tone
                : null;
              return (
                <SemanticSubStepItem
                  key={child.id}
                  dotKind={childRail.dotKind}
                  prevTone={prevTone}
                  fromTone={childRail.tone}
                  nextTone={nextTone}
                  isFirstStep={idx === 0}
                  isLastStep={idx === group.nodes.length - 1}
                  groupHasFollowingNode={rail.toTone !== null}
                >
                  <div data-timeline-node={child.id}>
                    {renderBrowserChild(child, 'semantic')}
                  </div>
                </SemanticSubStepItem>
              );
            })}
          </SemanticCollapsibleGroup>
        </div>
      );
    }

    // 模式 B：独立 ActivityTimeline 经典左引线模式
    return (
      <div
        data-slot="browser-sequence-group"
        data-group-id={group.id}
        data-browser-group-anchor={group.firstNodeId}
        data-browser-group-expanded={expanded ? 'true' : 'false'}
        data-browser-group-live-tail={isLiveTail ? 'true' : 'false'}
        data-skip-enter-animation={skipEnterAnimation ? 'true' : 'false'}
        data-timeline-node={group.firstNodeId}
        data-timeline-declarative-motion="true"
        className={cn('group flex gap-3 select-none', className)}
      >
        <div className="flex w-5 shrink-0 flex-col items-center">
          <div className="mt-[3px] flex size-5 items-center justify-center" aria-hidden="true">
            <Globe className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
          </div>
          {showTrailingConnector || expanded ? <div className="my-1 w-px flex-1 bg-border" /> : null}
        </div>

        <div className={cn('min-w-0 flex-1', showTrailingConnector ? 'pb-3' : 'pb-0.5')}>
          <button
            type="button"
            data-slot="browser-sequence-toggle"
            data-timeline-hover-row="true"
            aria-expanded={expanded}
            onClick={onToggle}
            className="flex min-h-[24px] w-full cursor-pointer items-center justify-between gap-2 rounded-md px-1.5 py-0.5 -ml-1.5 text-left text-[12.5px] text-muted-foreground tx-fast hover:bg-muted hover:text-foreground"
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <ChevronRight
                aria-hidden="true"
                className={cn(
                  'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
                  expanded && 'rotate-90',
                )}
                strokeWidth={1.75}
              />
              <span className="truncate font-medium text-foreground/90">{titleText}</span>
              <span className="inline-flex h-[18px] shrink-0 items-center rounded-full bg-muted px-1.5 font-mono text-[10px] leading-none text-muted-foreground tabular">
                {t('timeline.itemCount', { count: stepCount })}
              </span>
            </span>
            <span className="shrink-0 text-[11px] text-muted-foreground/75">{actionHint}</span>
          </button>

          <VelvetCollapse
            open={expanded}
            lazyMount={!expanded}
            onSettled={() => onSettled?.()}
            dataSlot="browser-sequence-collapse"
          >
            <div className="mt-1.5 flex flex-col gap-1.5 pl-1">
              {group.nodes.map((child) => (
                <div key={child.id} data-timeline-node={child.id}>
                  {renderBrowserChild(child, 'semantic')}
                </div>
              ))}
            </div>
          </VelvetCollapse>
        </div>
      </div>
    );
  },
);
BrowserSequenceGroup.displayName = 'BrowserSequenceGroup';
