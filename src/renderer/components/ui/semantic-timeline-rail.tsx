/**
 * `[Renderer]` 幽篁对话时间线语义左轨基础 UI 原语（`design/0052` · `spec/0018` · `spec/0020`）。
 *
 * @remarks
 * 本文件严格属于基础 UI 原语层（`src/renderer/components/ui/`）：
 * - **零业务 Store 耦合**：不导入 `session.store` 或任何 `features/*` 模块，仅经由 Props 接收纯数据；
 * - **固定整数主轴 `x = 12px`**：`8px` 五态圆点、`2px` 零负溢出两段式接力竖线（`border-radius: 0`、`45%/55%` 中段渐变）
 *   与底端 `22px` 大圆动态 SVG 尾徽章在 1× / 2× / 3× 屏下共中心 `12.00px`；
 * - **孤立态与 4 步因果入链**：孤立块与最终回复 `chained = false` 贴左 `x = 0`；实时入链按 `CAUSAL_RAIL_TIMING` 依次推进，
 *   历史快照与虚拟滚动回挂直达终态（0 动画、0 延迟）。
 */

import * as React from 'react';
import { ChevronRight } from 'lucide-react';
import { CAUSAL_RAIL_TIMING, resolveEffectiveMotionMode } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore, type ResolvedMotionMode } from '@/stores/ui.store';
import { VelvetCollapse } from './velvet-collapse';

// ==============================
// 导出语义轨道类型契约与色板映射
// ==============================

/** 语义轨道五态圆点与进行中转圈态唯一枚举（对齐 `design/0052` §3.2）。 */
export type SemanticRailDotKind =
  | 'bamboo-solid'
  | 'cinnabar-solid'
  | 'lapis-solid'
  | 'amber-solid'
  | 'neutral-ring'
  | 'neutral-solid'
  | 'running-spin'
  | 'amber-spin';

/** 语义轨道线色令牌键（映射到双主题 CSS 变量 `--rail-*-line`）。 */
export type SemanticRailTone = 'bamboo' | 'cinnabar' | 'lapis' | 'amber' | 'neutral';

/** 单个可入链节点的语义轨道几何与接力色描述。 */
export interface SemanticRailMeta {
  /** 是否处于多节点链中；`false` 时贴左 `x = 0`，无点无线。 */
  readonly chained: boolean;
  /** 内容区左缩进档位：单行/文本/步骤组/尾徽章 `30px`，柔底卡片 `26px`。 */
  readonly indentKind: 'text' | 'card';
  /** 圆点或尾徽章纵坐标（px）：单行/文本首行 `11`，过程组头 `12`，`22px` 尾徽章 `15`，卡片 `20–22`。 */
  readonly dotTopPx: number;
  /** 当前节点语义圆点形态。 */
  readonly dotKind: SemanticRailDotKind;
  /** 上接线段前驱色（与 `fromTone` 做 `45%/55%` 混色交接；链首为 `null` 不绘上接线）。 */
  readonly prevTone: SemanticRailTone | null;
  /** 当前段主干线起始色（本节点语义色）。 */
  readonly fromTone: SemanticRailTone;
  /** 当前段下出线目标色（与下一节点 `.st-line-in` 接力；链尾为 `null` 不绘下出线）。 */
  readonly toTone: SemanticRailTone | null;
}

/** 轨道语义色键到 CSS 线色变量的唯一映射表。 */
export const SEMANTIC_RAIL_TONE_VAR: Readonly<Record<SemanticRailTone, string>> = {
  bamboo: 'var(--rail-bamboo-line)',
  cinnabar: 'var(--rail-cinnabar-line)',
  lapis: 'var(--rail-lapis-line)',
  amber: 'var(--rail-amber-line)',
  neutral: 'var(--rail-neutral-line)',
};

/**
 * {@link SemanticRailItem} 组件属性。
 */
export interface SemanticRailItemProps {
  /** 当前节点的语义轨道几何与色阶描述。 */
  readonly rail: SemanticRailMeta;
  /** 是否位于整链最后一个节点（为 `true` 时清零底部 `--item-gap`）。 */
  readonly isChainEnd?: boolean;
  /** 当前节点是否为展开态的过程步骤组（自动隐藏外层直通 `.st-line`，改由颈线 + 尾桥接力）。 */
  readonly isGroupOpen?: boolean;
  /** 过程组展开态颈线起始色（缺省沿用 `rail.fromTone`）。 */
  readonly neckTone?: SemanticRailTone;
  /** 过程组展开态颈线目标色（首子步语义色）。 */
  readonly neckToTone?: SemanticRailTone;
  /** 过程组展开态颈线是否以虚线样式渲染（用于 `recent` 传送带「展开更早的 M 条」头）。 */
  readonly neckDashed?: boolean;
  /** 过程组展开态底部尾桥承接色（末子步语义色，高度自动继承 `--item-gap`）。 */
  readonly tailBridgeFromTone?: SemanticRailTone;
  /** 是否为实时新到节点触发因果入链动效；历史快照/虚拟滚动回挂严禁传 `true`。 */
  readonly animateCausal?: boolean;
  /** 仅首次从孤立态升级为入链态时，执行完整 4 步（右滑→弹点→绘线→显形）；否则为链内加速追加。 */
  readonly causalFromIsolated?: boolean;
  /** 可选自定义底距（px，默认 `10`）。 */
  readonly itemGapPx?: number;
  /** 显式覆写动效档位。 */
  readonly motionMode?: ResolvedMotionMode;
  /** 节点业务内容区。 */
  readonly children: React.ReactNode;
  /** 可选折叠组体（直挂于 `.st-item` 之下，展开/收起全帧与头行圆点严格共轴 `x = 12.00px`）。 */
  readonly groupBody?: React.ReactNode;
  /** 追加至外层根元素的类名。 */
  readonly className?: string;
  /** 追加至内容区的类名。 */
  readonly contentClassName?: string;
  /** 可选自定义 `data-slot`，默认 `'semantic-rail-item'`。 */
  readonly dataSlot?: string;
}

/**
 * {@link SemanticSubStepItem} 组件属性（链内展开过程组子步骤专用）。
 */
export interface SemanticSubStepItemProps {
  /** 当前子步骤圆点形态。 */
  readonly dotKind: SemanticRailDotKind;
  /** 前驱色（用于上接线 `.st-line-in` 做 `45%/55%` 接力）。 */
  readonly prevTone: SemanticRailTone;
  /** 当前子步骤自身语义色。 */
  readonly fromTone: SemanticRailTone;
  /** 下一步语义色（末子步传 `null`）。 */
  readonly nextTone: SemanticRailTone | null;
  /** 是否为组内首个子步骤（承担顶部 `6px` 呼吸距并将圆点下移至 `17px`，与头行颈线 `bottom: 0` 零缝衔接）。 */
  readonly isFirstStep?: boolean;
  /** 是否为组内最后一个子步骤（清零底距，且末子步仅当组外仍有下节点时绘纯本色直抵底沿）。 */
  readonly isLastStep: boolean;
  /** 过程组外部下方是否还有后继链内节点（决定末子步是否绘制直抵组底的连接线）。 */
  readonly groupHasFollowingNode: boolean;
  /** 圆点纵坐标（px，默认 `11`）。 */
  readonly dotTopPx?: number;
  /** 子步骤内容。 */
  readonly children: React.ReactNode;
  /** 追加类名。 */
  readonly className?: string;
}

/**
 * {@link SemanticCollapsibleGroup} 组件属性。
 */
export interface SemanticCollapsibleGroupProps {
  /** 过程组头部外层语义轨道元信息。 */
  readonly rail: SemanticRailMeta;
  /** 当前是否处于展开态。 */
  readonly open: boolean;
  /** 切换展开/收起回调。 */
  readonly onToggle: (event: React.MouseEvent<HTMLButtonElement>) => void;
  /** 折叠头主标题（如「过程步骤」「展开更早的 4 条」）。 */
  readonly title: React.ReactNode;
  /** 计数胶囊内容（如 `5 项`）。 */
  readonly countBadge?: React.ReactNode;
  /** 中部摘要或全折叠活态动作微流槽（Live Ticker）。 */
  readonly summarySlot?: React.ReactNode;
  /** 右侧附加统计（如 Diff 翻页、失败微标、「展开/收起」提示）。 */
  readonly trailingSlot?: React.ReactNode;
  /** 是否处于实时运行态（启用纸墨流光扫描丝带）。 */
  readonly isLive?: boolean;
  /** `recent` 传送带刚刚吸纳旧步骤时触发一次轻克制吸纳微闪。 */
  readonly absorbFlash?: boolean;
  /** 是否允许在展开态开启实色不透明 `bg-background` 单层吸顶守卫。 */
  readonly sticky?: boolean;
  /** 过程组展开态颈线目标色（首子步语义色）。 */
  readonly neckToTone?: SemanticRailTone;
  /** 过程组展开态颈线是否用虚线（`recent` 传送带模式）。 */
  readonly neckDashed?: boolean;
  /** 过程组展开态尾桥起始色（末子步语义色）。 */
  readonly tailBridgeFromTone?: SemanticRailTone;
  /** 是否位于整链末尾。 */
  readonly isChainEnd?: boolean;
  /** 首次打开后才挂载子步骤（长会话默认折叠组节能）。 */
  readonly lazyMount?: boolean;
  /** 折叠动画落定回调（供虚拟化索引权威回写高度）。 */
  readonly onSettled?: (open: boolean) => void;
  /** 折叠区内容（通常为若干 {@link SemanticSubStepItem}）。 */
  readonly children: React.ReactNode;
  /** 追加至外层根元素的类名。 */
  readonly className?: string;
  /** 触发按钮无障碍名称。 */
  readonly ariaLabel?: string;
  /** 计数胶囊 `data-slot` 标识，默认 `'timeline-fold-count-pill'`。 */
  readonly countPillSlot?: string;
}

/**
 * {@link SemanticTailOrb} 组件属性（底端 `22px` 大圆动态 SVG 尾徽章）。
 */
export interface SemanticTailOrbProps {
  /** 当前实况阶段标识（映射到 `data-phase`，`approval` 显示琥珀描边、`stalled` 显示朱砂描边）。 */
  readonly phase: string;
  /** 面向用户展示的当前阶段中文文案（如「正在思考」「正在编辑」「正在生成回复」）。 */
  readonly stageLabel: string;
  /** 已用时间格式化文本（如 `00:08`）。 */
  readonly elapsedText: string;
  /** 本轮累计真实 Token 摘要文本（可选，缺失时不渲染分隔点）。 */
  readonly tokenText?: string;
  /** 中央 `14×14` 动态矢量图标插槽（通常传入 `<LiveActivitySvg tone="currentColor" size={14} />`）。 */
  readonly icon: React.ReactNode;
  /** 上接线段前驱色（承接上一可见节点的语义色做 `45%/55%` 接力；孤立首节点传 `null`）。 */
  readonly prevTone: SemanticRailTone | null;
  /** 控制尾徽章展开/收起（`turnSettled` 确认最终文本后切换为 `false` 零弹跳收起）。 */
  readonly open?: boolean;
  /** 收起或展开动画落定回调。 */
  readonly onSettled?: (open: boolean) => void;
  /** 追加至最外层容器的类名。 */
  readonly className?: string;
}

// ==============================
// 私有 CSS 自定义变量构造辅助
// ==============================

type RailCssVars = React.CSSProperties & Record<`--${string}`, string>;

function toneToVar(tone: SemanticRailTone): string {
  return SEMANTIC_RAIL_TONE_VAR[tone];
}

// ==============================
// 导出语义轨道核心原语组件
// ==============================

/**
 * `[Renderer]` 幽篁语义时间线左轨单节点容器（`x = 12px` 整数主轴、`8px` 五态点、`2px` 两段接力竖线）。
 */
export const SemanticRailItem: React.FC<SemanticRailItemProps> = React.memo(
  function SemanticRailItem({
    rail,
    isChainEnd = false,
    isGroupOpen = false,
    neckTone,
    neckToTone,
    neckDashed = false,
    tailBridgeFromTone,
    animateCausal = false,
    causalFromIsolated = false,
    itemGapPx,
    motionMode,
    children,
    groupBody,
    className,
    contentClassName,
    dataSlot = 'semantic-rail-item',
  }) {
    const storeMotionMode = useUiStore((s) => s.resolvedMotionMode);
    const isWindowVisible = useUiStore((s) => s.isWindowVisible);
    const effectiveMode = resolveEffectiveMotionMode(motionMode ?? storeMotionMode, isWindowVisible);

    // 实时新到节点在 full 模式下执行严格因果时序；历史态、reduced/off 或未入链态直达稳态。
    const shouldAnimateOnMount = animateCausal && rail.chained && effectiveMode === 'full';
    const [dotShown, setDotShown] = React.useState(rail.chained && !shouldAnimateOnMount);
    const [lineDrawn, setLineDrawn] = React.useState(rail.chained && !shouldAnimateOnMount);
    const [revealed, setRevealed] = React.useState(!shouldAnimateOnMount);
    const [beamActive, setBeamActive] = React.useState(false);
    const prevChainedRef = React.useRef(rail.chained);
    // 记录同实例是否已在链内落位显现，避免窗口焦点切换或外部动效档位波动时对已落位节点重播初次入链光束。
    const settledInChainRef = React.useRef(rail.chained && !shouldAnimateOnMount);

    React.useEffect(() => {
      const wasChained = prevChainedRef.current;
      prevChainedRef.current = rail.chained;

      // 未入链（孤立块 / 乐观结项文本）：内容立即可见、无点无线，准备随时平滑升级入链
      if (!rail.chained) {
        settledInChainRef.current = false;
        setDotShown(false);
        setLineDrawn(false);
        setRevealed(true);
        setBeamActive(false);
        return;
      }

      const animateNow = animateCausal && effectiveMode === 'full';
      if (!animateNow) {
        settledInChainRef.current = true;
        setDotShown(true);
        setLineDrawn(true);
        setRevealed(true);
        setBeamActive(false);
        return;
      }

      if (wasChained && settledInChainRef.current) {
        setDotShown(true);
        setLineDrawn(true);
        setRevealed(true);
        return;
      }

      const timers: number[] = [];
      const upgradedFromUnchained = !wasChained && rail.chained;

      if (upgradedFromUnchained) {
        // 乐观结项文本/孤立块原位升级入链：保持正文始终可见，先右滑让位(0ms) → 弹圆点并接上接线(180ms) → 向下绘线接通后续工具(300ms)
        setRevealed(true);
        setDotShown(false);
        setLineDrawn(false);
        setBeamActive(false);
        timers.push(window.setTimeout(() => setDotShown(true), CAUSAL_RAIL_TIMING.dotDelayMs));
        timers.push(
          window.setTimeout(() => {
            settledInChainRef.current = true;
            setLineDrawn(true);
            setBeamActive(true);
          }, CAUSAL_RAIL_TIMING.lineDelayMs),
        );
        timers.push(
          window.setTimeout(
            () => setBeamActive(false),
            CAUSAL_RAIL_TIMING.lineDelayMs + 420,
          ),
        );
      } else if (causalFromIsolated) {
        // 严格 4 步因果入链：右滑(0ms) → 弹点(180ms) → 绘线(300ms) → 显形(460ms)
        timers.push(window.setTimeout(() => setDotShown(true), CAUSAL_RAIL_TIMING.dotDelayMs));
        timers.push(
          window.setTimeout(() => {
            setLineDrawn(true);
            setBeamActive(true);
          }, CAUSAL_RAIL_TIMING.lineDelayMs),
        );
        timers.push(
          window.setTimeout(() => {
            settledInChainRef.current = true;
            setRevealed(true);
          }, CAUSAL_RAIL_TIMING.revealDelayMs),
        );
        timers.push(
          window.setTimeout(
            () => setBeamActive(false),
            CAUSAL_RAIL_TIMING.lineDelayMs + 420,
          ),
        );
      } else {
        // 链内连续追加加速：即刻弹点并顺线柔焦显现
        setDotShown(true);
        timers.push(
          window.setTimeout(() => {
            settledInChainRef.current = true;
            setLineDrawn(true);
            setBeamActive(true);
            setRevealed(true);
          }, 24),
        );
        timers.push(window.setTimeout(() => setBeamActive(false), 420));
      }

      return () => {
        for (const id of timers) {
          window.clearTimeout(id);
        }
      };
    }, [rail.chained, animateCausal, effectiveMode, causalFromIsolated]);

    const hasIncomingLine = rail.chained && rail.prevTone !== null;
    const hasOutgoingLine = rail.chained && rail.toTone !== null;

    const style: RailCssVars = {
      '--dot-top': `${rail.dotTopPx}px`,
      '--seg-from': toneToVar(rail.fromTone),
      '--seg-to': toneToVar(rail.toTone ?? rail.fromTone),
      '--prev-tone': toneToVar(rail.prevTone ?? rail.fromTone),
      ...(itemGapPx !== undefined ? { '--item-gap': `${itemGapPx}px` } : {}),
      ...(neckTone ? { '--neck-color': toneToVar(neckTone) } : {}),
      ...(neckToTone ? { '--neck-to': toneToVar(neckToTone) } : {}),
      ...(tailBridgeFromTone ? { '--tail-from': toneToVar(tailBridgeFromTone) } : {}),
    };

    return (
      <div
        data-slot={dataSlot}
        data-chained={rail.chained ? 'true' : 'false'}
        data-indent={rail.indentKind}
        data-dot={rail.chained && dotShown ? 'shown' : 'hidden'}
        data-in={hasIncomingLine ? 'shown' : 'none'}
        data-line={hasOutgoingLine && lineDrawn ? 'drawn' : 'none'}
        data-beam={hasOutgoingLine && beamActive ? 'true' : 'false'}
        data-reveal={revealed ? 'visible' : 'hidden'}
        data-group-open={isGroupOpen ? 'true' : 'false'}
        data-chain-end={isChainEnd ? 'true' : 'false'}
        data-dot-kind={rail.dotKind}
        style={style}
        className={cn('st-item', className)}
      >
        {groupBody ? (
          <>
            <div className="st-head-wrap">
              {rail.chained ? (
                <>
                  {hasIncomingLine ? <span className="st-line-in" aria-hidden="true" /> : null}
                  <span className="st-dot" data-kind={rail.dotKind} data-tone={rail.fromTone} aria-hidden="true" />
                  {isGroupOpen ? (
                    <span
                      className="st-group-neck"
                      data-dashed={neckDashed ? 'true' : 'false'}
                      aria-hidden="true"
                    />
                  ) : null}
                </>
              ) : null}
              <div className={cn('st-content', contentClassName)}>{children}</div>
            </div>
            {rail.chained && hasOutgoingLine && !isGroupOpen ? (
              <span className="st-line" aria-hidden="true" />
            ) : null}
            <div className="st-group-body-wrap">{groupBody}</div>
            {rail.chained && isGroupOpen && hasOutgoingLine ? (
              <span className="st-tail-bridge" aria-hidden="true" />
            ) : null}
          </>
        ) : (
          <>
            {rail.chained ? (
              <>
                {hasIncomingLine ? <span className="st-line-in" aria-hidden="true" /> : null}
                <span className="st-dot" data-kind={rail.dotKind} data-tone={rail.fromTone} aria-hidden="true" />
                {hasOutgoingLine ? <span className="st-line" aria-hidden="true" /> : null}
                {isGroupOpen ? (
                  <span
                    className="st-group-neck"
                    data-dashed={neckDashed ? 'true' : 'false'}
                    aria-hidden="true"
                  />
                ) : null}
              </>
            ) : null}
            <div className={cn('st-content', contentClassName)}>{children}</div>
          </>
        )}
      </div>
    );
  },
);

/**
 * `[Renderer]` 链内展开过程组子步骤容器（`left: -18px` 圆点、`left: -19px` 两段零裁剪竖线）。
 */
export const SemanticSubStepItem: React.FC<SemanticSubStepItemProps> = React.memo(
  function SemanticSubStepItem({
    dotKind,
    prevTone,
    fromTone,
    nextTone,
    isFirstStep = false,
    isLastStep,
    groupHasFollowingNode,
    dotTopPx = 11,
    children,
    className,
  }) {
    const drawBottomLine = !isLastStep || groupHasFollowingNode;
    const effectiveDotTopPx = isFirstStep ? dotTopPx + 6 : dotTopPx;
    const style: RailCssVars = {
      '--dot-top': `${effectiveDotTopPx}px`,
      '--sub-prev': toneToVar(prevTone),
      '--sub-from': toneToVar(fromTone),
      '--sub-next': toneToVar(nextTone ?? fromTone),
    };

    return (
      <div
        data-slot="semantic-sub-step"
        data-dot="shown"
        data-line={drawBottomLine ? 'drawn' : 'none'}
        data-first-step={isFirstStep ? 'true' : 'false'}
        data-last-step={isLastStep ? 'true' : 'false'}
        data-dot-kind={dotKind}
        style={style}
        className={cn('st-sub-step', className)}
      >
        <span className="st-line-in" aria-hidden="true" />
        <span className="st-dot" data-kind={dotKind} data-tone={fromTone} aria-hidden="true" />
        {drawBottomLine ? <span className="st-line" aria-hidden="true" /> : null}
        {children}
      </div>
    );
  },
);

/**
 * `[Renderer]` 语义轨道可折叠过程组（集成零弹跳 `VelvetCollapse(railAware)`、活态仪表头与实色吸顶守卫）。
 */
export const SemanticCollapsibleGroup: React.FC<SemanticCollapsibleGroupProps> = React.memo(
  function SemanticCollapsibleGroup({
    rail,
    open,
    onToggle,
    title,
    countBadge,
    summarySlot,
    trailingSlot,
    isLive = false,
    absorbFlash = false,
    sticky = false,
    neckToTone,
    neckDashed = false,
    tailBridgeFromTone,
    isChainEnd = false,
    lazyMount = false,
    onSettled,
    children,
    className,
    ariaLabel,
    countPillSlot = 'timeline-fold-count-pill',
  }) {
    return (
      <SemanticRailItem
        rail={rail}
        isGroupOpen={open}
        isChainEnd={isChainEnd}
        neckTone={rail.fromTone}
        neckToTone={neckToTone ?? rail.fromTone}
        neckDashed={neckDashed}
        tailBridgeFromTone={tailBridgeFromTone ?? rail.fromTone}
        itemGapPx={6}
        className={className}
        dataSlot="semantic-collapsible-group"
        groupBody={
          <VelvetCollapse
            open={open}
            lazyMount={lazyMount}
            onSettled={onSettled}
          >
            <div className="st-group-body-inner flex flex-col">{children}</div>
          </VelvetCollapse>
        }
      >
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-label={ariaLabel}
          data-slot="semantic-group-header"
          data-live={isLive ? 'true' : 'false'}
          data-timeline-hover-row={sticky && open ? undefined : 'true'}
          className={cn(
            'relative flex min-h-6 w-[calc(100%+0.5rem)] items-center justify-between gap-2.5 overflow-hidden rounded-md px-1.5 py-0.5 -ml-1.5 text-left text-[12.5px] text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground',
            isLive && 'verdor-group-head-live',
            absorbFlash && 'verdor-group-head-absorb',
            sticky && open && 'sticky top-0 z-[var(--z-local-float)] bg-background pb-1.5',
          )}
        >
          <span className="relative z-[1] flex min-w-0 flex-1 items-center gap-1.5">
            <ChevronRight
              aria-hidden="true"
              className={cn(
                'h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-200',
                open && 'rotate-90',
              )}
              strokeWidth={1.75}
            />
            <span className="shrink-0 font-medium text-foreground/90">{title}</span>
            {countBadge !== undefined ? (
              <span
                data-slot={countPillSlot}
                className="inline-flex h-[19px] shrink-0 items-center justify-center rounded-full bg-muted px-1.5 font-mono text-[10.5px] leading-none tabular-nums text-muted-foreground"
              >
                {countBadge}
              </span>
            ) : null}
            {summarySlot ? (
              <span className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground/85">
                {summarySlot}
              </span>
            ) : null}
          </span>
          {trailingSlot ? (
            <span className="relative z-[1] inline-flex shrink-0 items-center gap-2 text-[11.5px]">
              {trailingSlot}
            </span>
          ) : null}
        </button>
      </SemanticRailItem>
    );
  },
);

/**
 * `[Renderer]` 底端 `22px` 大圆动态 SVG 活态尾徽章（运行中恒挂于 `x = 12px` 主轴最底端）。
 */
export const SemanticTailOrb: React.FC<SemanticTailOrbProps> = React.memo(function SemanticTailOrb({
  phase,
  stageLabel,
  elapsedText,
  tokenText,
  icon,
  prevTone,
  open = true,
  onSettled,
  className,
}) {
  const selfTone: SemanticRailTone =
    phase === 'approval' || phase === 'reconnecting'
      ? 'amber'
      : phase === 'stalled' || phase === 'disconnected'
        ? 'cinnabar'
        : 'neutral';
  const style: RailCssVars = {
    '--dot-top': '15px',
    '--prev-tone': toneToVar(prevTone ?? selfTone),
    '--seg-from': toneToVar(selfTone),
    '--seg-to': toneToVar(selfTone),
    '--item-gap': '0px',
  };

  return (
    <VelvetCollapse
      open={open}
      tailClip
      onSettled={onSettled}
      className={className}
      dataSlot="semantic-tail-orb-collapse"
    >
      <div
        data-slot="semantic-tail-orb-row"
        data-chained="true"
        data-indent="text"
        data-dot="shown"
        data-in={prevTone !== null ? 'shown' : 'none'}
        data-line="none"
        data-reveal="visible"
        data-chain-end="true"
        data-phase={phase}
        style={style}
        className="st-item"
      >
        {prevTone !== null ? <span className="st-line-in" aria-hidden="true" /> : null}
        <span className="st-tail-orb" data-slot="semantic-tail-orb" data-phase={phase} aria-hidden="true">
          <span className="relative flex h-3.5 w-3.5 items-center justify-center">{icon}</span>
        </span>
        <div className="st-content">
          <div className="flex min-h-[30px] items-center gap-1.5 text-[12.5px] text-muted-foreground">
            <span className="font-medium text-foreground/85">{stageLabel}</span>
            <span aria-hidden="true" className="text-[11px] text-muted-foreground/55">
              ·
            </span>
            <span className="font-mono text-[11.5px] tabular-nums text-muted-foreground/85">
              {elapsedText}
            </span>
            {tokenText ? (
              <>
                <span aria-hidden="true" className="text-[11px] text-muted-foreground/55">
                  ·
                </span>
                <span
                  data-slot="semantic-tail-orb-tokens"
                  className="font-mono text-[11.5px] tabular-nums text-muted-foreground/85"
                >
                  {tokenText}
                </span>
              </>
            ) : null}
          </div>
        </div>
      </div>
    </VelvetCollapse>
  );
});
