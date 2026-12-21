/**
 * `[Renderer]` 与输入舱（{@link ComposerBar}）一体化的单一共享「顶沿托盘（DockedRim）」优先级叠栈壳体（`BUG 0129`）。
 *
 * @remarks
 * 统一承载输入舱顶沿全部业务形态（Ask 交互确认、权限审批、本机/远端待发暂存队列、
 * 执行计划轨、子会话审批汇聚提示与冷启动首条待发轨），具备以下核心契约：
 * - **优先级叠栈（越靠下、越贴近输入舱优先级越高）**：接收单条配置或配置数组，
 *   按 `priority` 升序自上而下叠放——低优先级条在上方并逐级微缩进藏于下层圆角背面，
 *   高优先级条在下方紧贴输入舱顶沿，最多同时展示 3 层常驻托盘，彻底避免高优项静默吞掉低优项；
 * - **自下而上丝绒弹出 / 向下收回动效**：基于 `spec/0020` 唯一弹簧真源（`SPRING_VELVET_PANEL` /
 *   `SPRING_VELVET_CARD` / `SPRING_VELVET_DISMISS`），所有形态均通过 `AnimatePresence`
 *   从输入舱卡片背面自下而上平滑探出、退场时利落收回；
 * - **物理层叠硬约束**：所有托盘层严格控制在 `z-[1]..z-[4]`，始终位于前方实底输入舱卡片（`z-[5]`）之后、
 *   底层 `ChatTimeline` 之上；底边以 `-mb-3` + `pb-3`（12px）精准匹配 `rounded-xl` 圆角半径，
 *   接缝零漏光、绝不向输入舱表面投射阴影；
 * - **真毛玻璃无截断**：`presentation="floating-glass"` 时由承载 `.docked-rim-glass` 的
 *   `<m.div>` 自身直接滑出，外层零 `isolation: isolate` / `opacity < 1` 屏障。
 */

import * as React from 'react';
import { AnimatePresence, m } from 'motion/react';
import { dockedRimVariants } from '@/components/ui/docked-rim';
import {
  SPRING_VELVET_CARD,
  SPRING_VELVET_DISMISS,
  SPRING_VELVET_PANEL,
  resolveVelvetTransition,
  type ResolvedMotionMode,
} from '@/lib/motion';
import { cn } from '@/lib/utils';

// ==============================
// 导出优先级常量、配置契约与标准化排序辅助
// ==============================

/**
 * 顶沿托盘内置业务优先级阶梯（数值越大优先级越高 → 在视觉上越靠下、越贴近输入舱顶沿）。
 */
export const DOCKED_RIM_PRIORITY = {
  /** 执行计划轨（常驻背景参考，排在栈顶最上方）。 */
  PLAN: 10,
  /** 本机 / 远端待发暂存队列。 */
  QUEUE: 20,
  /** 新对话冷启动首轮待发条。 */
  PENDING_FIRST: 25,
  /** 权限审批与子会话审批汇聚提示。 */
  APPROVAL: 30,
  /** 内置浏览器智能体占用与人机共驾状态条。 */
  BROWSER_CONTROL: 33,
  /** 本地电脑控制活跃态、软件首次授权确认与 120 秒交还条（紧贴输入舱顶沿）。 */
  COMPUTER_CONTROL: 35,
  /** 已收起的 Ask 交互确认摘要条。 */
  ASK_COLLAPSED: 40,
  /** 跨渠道模型切换接续托盘（高权重独占复用单一顶沿托盘，高于计划/队列/审批与设备控制，仅次于阻塞型 Ask 浮层）。 */
  CONTINUATION: 45,
  /** Ask 交互确认展开态悬浮磨砂毛玻璃（最高优先级，紧贴输入舱顶沿向上覆盖时间轴）。 */
  ASK_FLOATING: 50,
} as const;

/** 常驻常显叠栈同时露出的最大层数（防止极端并发场景挤占对话舞台）。 */
export const MAX_VISIBLE_DOCKED_RIM_LAYERS = 3;

/** 悬浮顶沿托盘探出输入舱顶边的最大有效避让高度上限（像素）。 */
export const MAX_FLOATING_RIM_OVERHANG_PX = 320;

/**
 * 测量输入舱内悬浮顶沿托盘（`floating-glass` 展开/折叠态与旧式 `floatingRimSlot`）
 * 实际向上探出输入舱顶边、侵入上方 `ChatTimeline` 区域的精确像素高度。
 *
 * @remarks
 * 优先基于无 `transform` 干扰的 `offsetTop` 链式累加计算静态布局顶边，确保托盘在 `y: 100% → 0%`
 * 弹簧进场途中也能立刻返回目标探出高度而不抖动；当容器尚未具备真实布局尺寸（SSR / jsdom）时返回 `null`。
 */
export function measureFloatingRimOverhangPx(
  composerBarEl: HTMLElement | null,
): number | null {
  if (!composerBarEl || composerBarEl.offsetHeight <= 0) {
    return null;
  }

  const candidates = composerBarEl.querySelectorAll<HTMLElement>(
    '[data-rim-presentation="floating-glass"] > [data-rim-priority], [data-slot="composer-floating-rim-slot"]:not([data-rim-presentation]) > *',
  );
  if (candidates.length === 0) {
    return 0;
  }

  let maxOverhang = 0;
  for (const cardEl of candidates) {
    if (cardEl.offsetHeight <= 0) continue;
    const layoutTop = computeLayoutOffsetTop(cardEl, composerBarEl);
    if (layoutTop !== null) {
      if (layoutTop < 0) {
        maxOverhang = Math.max(maxOverhang, -layoutTop);
      }
      continue;
    }
    const barRect = composerBarEl.getBoundingClientRect();
    const cardRect = cardEl.getBoundingClientRect();
    if (barRect.top > cardRect.top) {
      maxOverhang = Math.max(maxOverhang, barRect.top - cardRect.top);
    }
  }

  return Math.max(0, Math.min(MAX_FLOATING_RIM_OVERHANG_PX, Math.ceil(maxOverhang)));
}

function computeLayoutOffsetTop(el: HTMLElement, ancestor: HTMLElement): number | null {
  let top = 0;
  let cur: HTMLElement | null = el;
  let hops = 0;
  while (cur && cur !== ancestor && hops < 16) {
    top += cur.offsetTop;
    cur = cur.offsetParent as HTMLElement | null;
    hops += 1;
  }
  return cur === ancestor ? top : null;
}

/**
 * 顶沿托盘（`DockedRim`）展示形态：
 * - `'docked'`：常规流紧贴输入舱顶沿的优先级叠栈条（实底，支持多层自上而下按优先级由低到高叠放）；
 * - `'floating-glass'`：绝对定位 `bottom-full` 悬浮覆于 `ChatTimeline` 之上的双主题磨砂毛玻璃浮层（适配 Ask 展开态）。
 */
export type ComposerDockedRimPresentation = 'docked' | 'floating-glass';

/**
 * 顶沿托盘语义色调。
 */
export type ComposerDockedRimTone = 'default' | 'amber' | 'destructive';

/**
 * `[Renderer]` 声明式输入舱顶沿托盘（`DockedRim`）单项配置契约。
 */
export interface ComposerDockedRimConfig {
  /** 稳定业务切换键（用于 `AnimatePresence` 进出场与优先级栈身份追踪）。 */
  readonly key: string;
  /** 展示形态（常驻实底叠栈条或悬浮磨砂毛玻璃浮层）。 */
  readonly presentation: ComposerDockedRimPresentation;
  /** 非阻塞浮层锚在常驻托盘上沿，展开时覆盖时间轴，不挤占布局或遮住审批。 */
  readonly floatingAnchor?: 'composer' | 'stack-top';
  /**
   * 展示优先级（数值越大优先级越高 → 越靠下、越贴近输入舱卡片顶沿）。
   * 省略时按默认 `0` 处理并保留原声明顺序。
   */
  readonly priority?: number;
  /** 语义色调（默认 `'default'`）。 */
  readonly tone?: ComposerDockedRimTone;
  /** 可选无障碍语义角色（如 `'region'` / `'status'`）。 */
  readonly role?: React.AriaRole;
  /** 可选无障碍区域标题。 */
  readonly ariaLabel?: string;
  /** 挂载于统一顶沿托盘壳体上的业务 `data-slot` 标识（默认 `'docked-rim'`）。 */
  readonly dataSlot?: string;
  /** 附加到壳体根节点上的业务 `data-*` 属性映射（值为 `undefined` 时自动忽略）。 */
  readonly dataAttributes?: Readonly<Record<string, string | undefined>>;
  /** 附加到壳体根节点上的扩展样式类名（如内边距或自定义限高）。 */
  readonly className?: string;
  /** 顶沿托盘内部渲染的纯业务内容子组件（不再自包 `<DockedRim>`）。 */
  readonly content: React.ReactNode;
  /**
   * 连续 Sheet 收起态开关（主要用于 `presentation === 'floating-glass'`，如 Ask 确认浮层）：
   * 保持同一 `key` 与同一托盘壳体不卸载，通过连贯高度过渡在完整面板与单行摘要条之间丝滑收展。
   *
   * @defaultValue false
   */
  readonly collapsed?: boolean;
  /** 连续 Sheet 收起态下展示的单行摘要内容（与 {@link collapsed} 配套使用）。 */
  readonly collapsedContent?: React.ReactNode;
  /** 收起摘要区可选 `data-slot` 标识。 */
  readonly collapsedDataSlot?: string;
  /** 收起摘要区可选无障碍标题。 */
  readonly collapsedAriaLabel?: string;
}

/** 支持单条配置或优先级栈数组输入（保持既有单对象调用方 100% 兼容）。 */
export type ComposerDockedRimInput =
  | ComposerDockedRimConfig
  | readonly ComposerDockedRimConfig[]
  | null
  | undefined;

/**
 * 规范化顶沿托盘输入：去空、按 `key` 去重、按 `priority` 升序排列（低优先级在上、高优先级在下），
 * 并分离出最高优先级的悬浮毛玻璃层与常驻叠栈层（最多取优先级最高的 3 层）。
 */
export function resolveDockedRimLayers(input: ComposerDockedRimInput): {
  readonly dockedItems: readonly ComposerDockedRimConfig[];
  readonly floatingItem: ComposerDockedRimConfig | null;
  readonly stackOverlay: ComposerDockedRimConfig | null;
} {
  if (!input) {
    return { dockedItems: [], floatingItem: null, stackOverlay: null };
  }
  const rawList = Array.isArray(input) ? input : [input];
  const deduped: ComposerDockedRimConfig[] = [];
  const seenKeys = new Set<string>();
  for (const item of rawList) {
    if (!item || seenKeys.has(item.key)) continue;
    seenKeys.add(item.key);
    deduped.push(item);
  }

  // 稳定升序：priority 小的在上、priority 大的在下（越靠下优先级越高）
  const sorted = deduped
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const diff = (a.item.priority ?? 0) - (b.item.priority ?? 0);
      return diff !== 0 ? diff : a.idx - b.idx;
    })
    .map((entry) => entry.item);

  const floatingList = sorted.filter((item) => item.presentation === 'floating-glass');
  const composerFloatingList = floatingList.filter((item) => item.floatingAnchor !== 'stack-top');
  const expandedFloating = composerFloatingList.filter((item) => !item.collapsed);
  const floatingItem = expandedFloating.at(-1) ?? composerFloatingList.at(-1) ?? null;

  // 若存在展开态高优先级悬浮毛玻璃层（如 Ask 提问或跨渠道切换接续），
  // 直接独占复用单一顶沿托盘，常驻叠栈与队列暂避退让，彻底避免多层 Rim 叠加；
  // 若仅剩已收起为单行摘要条的悬浮层，则允许其余低优先级常驻托盘在其上方继续按阶梯景深叠放（总计 <= 3 层）。
  if (floatingItem && !floatingItem.collapsed) {
    return { dockedItems: [], floatingItem, stackOverlay: null };
  }

  const dockedLimit = floatingItem?.collapsed
    ? Math.max(0, MAX_VISIBLE_DOCKED_RIM_LAYERS - 1)
    : MAX_VISIBLE_DOCKED_RIM_LAYERS;
  const dockedAll = sorted.filter((item) => item.presentation === 'docked');
  const dockedItems =
    dockedAll.length > dockedLimit
      ? dockedAll.slice(dockedAll.length - dockedLimit)
      : dockedAll;

  const stackOverlay = floatingList.filter((item) => item.floatingAnchor === 'stack-top').at(-1) ?? null;
  return { dockedItems, floatingItem, stackOverlay };
}

function buildExtraDataAttrs(
  dataAttributes?: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!dataAttributes) return result;
  for (const [attrKey, attrVal] of Object.entries(dataAttributes)) {
    if (attrVal !== undefined) {
      result[attrKey] = attrVal;
    }
  }
  return result;
}

// 依据距底部输入舱的层深计算阶梯水平缩进与递进 Z-index（越靠下越宽、层级越高、始终 < 输入舱 z-[5]）
const STACK_DEPTH_INSET_CLASS = ['mx-2.5', 'mx-5', 'mx-7'] as const;
const STACK_DEPTH_Z_CLASS = ['z-[3]', 'z-[2]', 'z-[1]'] as const;

// ==============================
// 导出一体化顶沿托盘壳体组件
// ==============================

/**
 * {@link ComposerDockedRim} 组件属性。
 */
export interface ComposerDockedRimProps {
  /** 当前激活的单条或多条顶沿托盘配置；为空时平滑退场。 */
  readonly config: ComposerDockedRimInput;
  /** 仅渲染指定层（供 `ComposerBar` 在输入舱卡片前后精准安放），默认 `'all'`。 */
  readonly layer?: 'docked' | 'floating-glass' | 'all';
  /** 当前窗口解析后的动效档位（严格遵守 `spec/0008` 与 `spec/0020`）。 */
  readonly motionMode: ResolvedMotionMode;
}

/**
 * `[Renderer]` 输入舱内建的唯一权威「顶沿托盘（DockedRim）」优先级叠栈壳体。
 */
export const ComposerDockedRim: React.FC<ComposerDockedRimProps> = React.memo(
  function ComposerDockedRim({ config, layer = 'all', motionMode }) {
    const { dockedItems, floatingItem, stackOverlay } = React.useMemo(
      () => resolveDockedRimLayers(config),
      [config],
    );

    const enterCardTransition = resolveVelvetTransition(motionMode, SPRING_VELVET_CARD);
    const dismissTransition = resolveVelvetTransition(motionMode, SPRING_VELVET_DISMISS);

    const showDocked = layer === 'docked' || layer === 'all';
    const showFloating = layer === 'floating-glass' || layer === 'all';
    const isFloatingCollapsed = Boolean(floatingItem?.collapsed && floatingItem.collapsedContent);

    return (
      <>
        {showDocked ? (
          <div
            data-slot="composer-work-rim-slot"
            data-rim-presentation="docked"
            data-rim-stack-count={String(dockedItems.length)}
            className={cn(
              'relative z-[1] flex w-full flex-col transition-[margin] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]',
              isFloatingCollapsed && dockedItems.length > 0 && 'mb-6',
            )}
          >
            <FloatingRimLayer
              floatingItem={stackOverlay}
              motionMode={motionMode}
              stackDepth={dockedItems.length + (isFloatingCollapsed ? 1 : 0)}
              aboveSummary={isFloatingCollapsed && dockedItems.length === 0}
            />
            <AnimatePresence initial={false}>
              {dockedItems.map((item, idx) => {
                const depthFromBottom =
                  dockedItems.length - 1 - idx + (isFloatingCollapsed ? 1 : 0);
                const clampedDepth = Math.min(depthFromBottom, STACK_DEPTH_INSET_CLASS.length - 1);
                const insetClass = STACK_DEPTH_INSET_CLASS[clampedDepth]!;
                const zClass = STACK_DEPTH_Z_CLASS[clampedDepth]!;
                const tone = item.tone ?? 'default';
                const extraDataAttrs = buildExtraDataAttrs(item.dataAttributes);

                return (
                  <m.div
                    key={item.key}
                    data-slot="composer-docked-rim-layer"
                    data-rim-priority={String(item.priority ?? 0)}
                    data-rim-stack-depth={String(depthFromBottom)}
                    initial={
                      motionMode === 'off'
                        ? false
                        : motionMode === 'reduced'
                          ? { opacity: 0 }
                          : { height: 0, y: 18 }
                    }
                    animate={{
                      height: 'auto',
                      opacity: 1,
                      y: 0,
                      transition: enterCardTransition,
                    }}
                    exit={
                      motionMode === 'off'
                        ? { opacity: 0, transition: { duration: 0 } }
                        : motionMode === 'reduced'
                          ? { opacity: 0, transition: dismissTransition }
                          : { height: 0, y: 18, transition: dismissTransition }
                    }
                    className={cn(
                      'relative w-full overflow-hidden',
                      zClass,
                      depthFromBottom === 0 ? '-mb-3' : '-mb-2.5',
                    )}
                  >
                    <div
                      role={item.role}
                      aria-label={item.ariaLabel}
                      data-slot={item.dataSlot ?? 'docked-rim'}
                      data-rim-surface="default"
                      data-rim-priority={String(item.priority ?? 0)}
                      data-rim-stack-depth={String(depthFromBottom)}
                      {...extraDataAttrs}
                      className={cn(
                        dockedRimVariants({ tone, surface: 'default' }),
                        insetClass,
                        depthFromBottom === 0 ? 'pb-3' : 'docked-rim-stacked-upper pb-2.5',
                        item.className,
                      )}
                    >
                      {item.content}
                    </div>
                  </m.div>
                );
              })}
            </AnimatePresence>
          </div>
        ) : null}

        {showFloating ? <FloatingRimLayer floatingItem={floatingItem} motionMode={motionMode} /> : null}
      </>
    );
  },
);
ComposerDockedRim.displayName = 'ComposerDockedRim';

/** 复用同一悬浮壳体和动效，锚点由外层相对定位容器决定。 */
function FloatingRimLayer({ floatingItem, motionMode, stackDepth, aboveSummary }: {
  floatingItem: ComposerDockedRimConfig | null;
  motionMode: ResolvedMotionMode;
  stackDepth?: number;
  aboveSummary?: boolean;
}) {
  const isFloatingCollapsed = Boolean(floatingItem?.collapsed && floatingItem.collapsedContent);
  const isAskFloatingItem =
    stackDepth === undefined &&
    floatingItem !== null &&
    (floatingItem.priority === undefined ||
      floatingItem.priority === DOCKED_RIM_PRIORITY.ASK_FLOATING);
  const enterPanelTransition = resolveVelvetTransition(motionMode, SPRING_VELVET_PANEL);
  const dismissTransition = resolveVelvetTransition(motionMode, SPRING_VELVET_DISMISS);
  return (
    <div
      data-slot={stackDepth === undefined ? 'composer-floating-rim-slot' : 'composer-stack-overlay-slot'}
      data-rim-presentation="floating-glass"
      className={cn(
        'pointer-events-none absolute -inset-x-4 bottom-full -mb-3 z-[4] overflow-y-clip px-4 pt-10',
        stackDepth !== undefined && 'z-0',
        aboveSummary && 'mb-6',
      )}
    >
      <AnimatePresence initial={false}>
        {floatingItem ? (
          <m.div
            key={floatingItem.key}
            role={floatingItem.role}
            aria-label={
              isFloatingCollapsed
                ? (floatingItem.collapsedAriaLabel ?? floatingItem.ariaLabel)
                : floatingItem.ariaLabel
            }
            data-slot={floatingItem.dataSlot ?? 'docked-rim'}
            data-rim-surface={isFloatingCollapsed ? 'default' : 'glass'}
            data-rim-priority={String(floatingItem.priority ?? DOCKED_RIM_PRIORITY.ASK_FLOATING)}
            data-rim-sheet-collapsed={isFloatingCollapsed ? 'true' : 'false'}
            data-ask-floating={isAskFloatingItem ? (isFloatingCollapsed ? 'false' : 'true') : undefined}
            {...buildExtraDataAttrs(floatingItem.dataAttributes)}
            initial={
              motionMode === 'off'
                ? false
                : motionMode === 'reduced'
                  ? { opacity: 0 }
                  : { y: '100%' }
            }
            animate={
              motionMode === 'reduced'
                ? { opacity: 1, transition: enterPanelTransition }
                : { y: '0%', transition: enterPanelTransition }
            }
            exit={
              motionMode === 'off'
                ? { opacity: 0, transition: { duration: 0 } }
                : motionMode === 'reduced'
                  ? { opacity: 0, transition: dismissTransition }
                  : { y: '100%', transition: dismissTransition }
            }
            className={cn(
              dockedRimVariants({
                tone: floatingItem.tone ?? 'default',
                surface: isFloatingCollapsed ? 'default' : 'glass',
              }),
              'pointer-events-auto flex flex-col overflow-hidden pb-3 transition-[background-color,box-shadow,border-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
              stackDepth !== undefined && STACK_DEPTH_INSET_CLASS[Math.min(stackDepth, STACK_DEPTH_INSET_CLASS.length - 1)],
              floatingItem.className,
            )}
          >
            {floatingItem.collapsedContent ? (
              <>
                <div
                  data-slot="docked-rim-sheet-expanded"
                  data-open={isFloatingCollapsed ? 'false' : 'true'}
                  aria-hidden={isFloatingCollapsed || undefined}
                  inert={isFloatingCollapsed || undefined}
                  className="verdor-sheet-section"
                >
                  <div className="verdor-sheet-section-inner">
                    <div className="flex max-h-[min(66dvh,calc(100dvh-176px))] flex-col overflow-hidden">
                      {floatingItem.content}
                    </div>
                  </div>
                </div>
                <div
                  data-slot={floatingItem.collapsedDataSlot ?? 'docked-rim-sheet-collapsed'}
                  data-open={isFloatingCollapsed ? 'true' : 'false'}
                  aria-hidden={!isFloatingCollapsed || undefined}
                  inert={!isFloatingCollapsed || undefined}
                  className="verdor-sheet-section"
                >
                  <div className="verdor-sheet-section-inner">
                    {floatingItem.collapsedContent}
                  </div>
                </div>
              </>
            ) : (
              <div className="flex max-h-[min(66dvh,calc(100dvh-176px))] flex-col overflow-hidden">
                {floatingItem.content}
              </div>
            )}
          </m.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
