/**
 * `[Renderer]` 与输入舱（{@link ComposerBar}）一体化的唯一共享「顶沿托盘（DockedRim）」单壳体容器（`BUG 0129`）。
 *
 * @remarks
 * 统一承载输入舱顶沿全部业务形态（Ask 交互确认、跨渠道切换接续、权限审批、本机/远端待发暂存队列、
 * 执行计划轨、浏览器/电脑受控提示与冷启动首条待发轨），严格遵循「永远只有一个 Rim 壳体」原则：
 * - **唯一单一壳体、零 Rim 嵌套套娃**：无论当前并发展示 1 项还是多项（最多 3 段），始终共享同一个
 *   贴合输入舱顶沿的 `mx-2.5 rounded-t-xl border border-b-0` 唯一外框，彻底杜绝多层缩进套娃与双壳重叠；
 * - **并发分段优雅分隔**：多个业务段需要同步显示时，在唯一壳体内按 `priority` 升序自上而下排布
 *   （低优先级在上、高优先级在下紧贴输入框），相邻分段之间以极细语义分割线 `<hr data-slot="docked-rim-divider" />`
 *   分隔，带告警/审批语义的分段辅以克制局部底色区分；
 * - **自下而上丝绒弹出 / 向下收回动效**：基于 `spec/0020` 唯一弹簧真源（`SPRING_VELVET_PANEL` /
 *   `SPRING_VELVET_CARD` / `SPRING_VELVET_DISMISS`），整体壳体从输入舱卡片（`z-[5]`）背面平滑探出/收回，
 *   内部并发分段动态增减时在壳体内平滑伸缩，不重建外框；
 * - **物理层叠与真毛玻璃硬约束**：托盘严格控制在 `z-[1]..z-[4]`，始终位于前方实底输入舱卡片（`z-[5]`）之后、
 *   底层 `ChatTimeline` 之上；底边以 `-mb-3` + `pb-3`（12px）精准咬合 `rounded-xl` 圆角半径；
 *   悬浮磨砂毛玻璃态下直接由承载 `.docked-rim-glass` 的 `<m.div>` 滑出，外层零 `isolation: isolate` 截断。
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
// 导出优先级常量、配置契约与标准化分层辅助
// ==============================

/**
 * 顶沿托盘内置业务优先级阶梯（数值越大优先级越高 → 在唯一壳体内越靠下、越贴近输入舱顶沿）。
 */
export const DOCKED_RIM_PRIORITY = {
  /** 执行计划轨（常驻背景参考，排在最上方）。 */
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
  /** 跨渠道模型切换接续托盘（高权重独占复用单一顶沿托盘，仅次于阻塞型 Ask 浮层）。 */
  CONTINUATION: 45,
  /** Ask 交互确认展开态悬浮磨砂毛玻璃（最高优先级，紧贴输入舱顶沿向上覆盖时间轴）。 */
  ASK_FLOATING: 50,
} as const;

/** 唯一顶沿托盘内同时展示的最大并发业务分段数（防止极端并发挤占对话舞台）。 */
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
 * - `'docked'`：常规流紧贴输入舱顶沿的实底托盘；
 * - `'floating-glass'`：绝对定位 `bottom-full` 悬浮覆于 `ChatTimeline` 之上的双主题磨砂毛玻璃浮层。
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
  /** 稳定业务切换键（用于 `AnimatePresence` 进出场与分段身份追踪）。 */
  readonly key: string;
  /** 展示形态（常驻实底段或悬浮磨砂毛玻璃浮层）。 */
  readonly presentation: ComposerDockedRimPresentation;
  /** 非阻塞可合并浮层标记（如待发队列）：与其它常驻段并发时共享同一 Rim 壳体并以分割线分隔，不另起第二层 Rim。 */
  readonly floatingAnchor?: 'composer' | 'stack-top';
  /**
   * 展示优先级（数值越大优先级越高 → 在唯一壳体内越靠下、越贴近输入舱卡片顶沿）。
   * 省略时按默认 `0` 处理并保留原声明顺序。
   */
  readonly priority?: number;
  /** 语义色调（默认 `'default'`）。 */
  readonly tone?: ComposerDockedRimTone;
  /** 可选无障碍语义角色（如 `'region'` / `'status'`）。 */
  readonly role?: React.AriaRole;
  /** 可选无障碍区域标题。 */
  readonly ariaLabel?: string;
  /** 挂载于分段（或单段壳体）上的业务 `data-slot` 标识（默认 `'docked-rim'`）。 */
  readonly dataSlot?: string;
  /** 附加到分段（或单段壳体）上的业务 `data-*` 属性映射（值为 `undefined` 时自动忽略）。 */
  readonly dataAttributes?: Readonly<Record<string, string | undefined>>;
  /** 附加到分段（或单段壳体）上的扩展样式类名。 */
  readonly className?: string;
  /** 顶沿托盘内部渲染的纯业务内容子组件（不再自包 `<DockedRim>`）。 */
  readonly content: React.ReactNode;
  /**
   * 连续 Sheet 收起态开关（用于 `presentation === 'floating-glass'`，如 Ask 确认或待发队列）：
   * 单独存在时在唯一壳体内经连贯高度过渡收展；与其它段并发时收起态自动作为紧凑单行分段融入唯一实底壳体。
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

/** 支持单条配置或并发数组输入（保持既有单对象调用方 100% 兼容）。 */
export type ComposerDockedRimInput =
  | ComposerDockedRimConfig
  | readonly ComposerDockedRimConfig[]
  | null
  | undefined;

/** {@link resolveDockedRimLayers} 返回的唯一单壳体分层裁决结果（`dockedItems` 与 `floatingItems` 严格互斥）。 */
export interface ResolvedDockedRimLayers {
  /** 渲染于常驻实底唯一 Rim 壳体内的有序分段列表（`priority` 升序，最多 3 段）。 */
  readonly dockedItems: readonly ComposerDockedRimConfig[];
  /** 渲染于悬浮毛玻璃唯一 Rim 壳体内的有序分段列表（`priority` 升序，最多 3 段）。 */
  readonly floatingItems: readonly ComposerDockedRimConfig[];
  /** 兼容视图：悬浮唯一壳体内的主悬浮项；非悬浮态时为 `null`。 */
  readonly floatingItem: ComposerDockedRimConfig | null;
  /** 兼容保留字段：唯一单壳体架构下不再渲染独立的第二层 `stackOverlay`，恒为 `null`。 */
  readonly stackOverlay: ComposerDockedRimConfig | null;
}

/**
 * 规范化顶沿托盘输入：去空、按 `key` 去重、按 `priority` 升序排列（低优在上、高优在下），
 * 并严格保证任意时刻仅激活**唯一 1 个** Rim 壳体（`dockedItems` 与 `floatingItems` 永远互斥，绝不出现 Rim 嵌套 Rim）。
 */
export function resolveDockedRimLayers(input: ComposerDockedRimInput): ResolvedDockedRimLayers {
  if (!input) {
    return { dockedItems: [], floatingItems: [], floatingItem: null, stackOverlay: null };
  }
  const rawList = Array.isArray(input) ? input : [input];
  const deduped: ComposerDockedRimConfig[] = [];
  const seenKeys = new Set<string>();
  for (const item of rawList) {
    if (!item || seenKeys.has(item.key)) continue;
    seenKeys.add(item.key);
    deduped.push(item);
  }
  if (deduped.length === 0) {
    return { dockedItems: [], floatingItems: [], floatingItem: null, stackOverlay: null };
  }

  // 稳定升序：priority 小的在上、priority 大的在下（越靠下越紧贴输入舱）
  const sorted = deduped
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const diff = (a.item.priority ?? 0) - (b.item.priority ?? 0);
      return diff !== 0 ? diff : a.idx - b.idx;
    })
    .map((entry) => entry.item);

  // 1. 存在高优先级独占展开毛玻璃浮层（Ask 展开态 / 跨渠道切换接续）：独占唯一悬浮毛玻璃壳体，常驻段暂避退让。
  const exclusiveExpanded = sorted
    .filter(
      (item) =>
        item.presentation === 'floating-glass' &&
        item.floatingAnchor !== 'stack-top' &&
        !item.collapsed,
    )
    .at(-1);
  if (exclusiveExpanded) {
    return {
      dockedItems: [],
      floatingItems: [exclusiveExpanded],
      floatingItem: exclusiveExpanded,
      stackOverlay: null,
    };
  }

  // 2. 裁剪至最多 MAX_VISIBLE_DOCKED_RIM_LAYERS 段（保留优先级最高的 3 段并维持升序）。
  const visibleItems =
    sorted.length > MAX_VISIBLE_DOCKED_RIM_LAYERS
      ? sorted.slice(sorted.length - MAX_VISIBLE_DOCKED_RIM_LAYERS)
      : sorted;

  // 3. 单一项本身为 floating-glass（如单独的 Ask 展开/收起或单独的队列展开/收起）：
  //    保留在唯一悬浮壳体内，享受连续 Sheet（0fr ↔ 1fr）无缝收展过渡与材质切换。
  if (visibleItems.length === 1 && visibleItems[0]!.presentation === 'floating-glass') {
    const singleFloating = visibleItems[0]!;
    return {
      dockedItems: [],
      floatingItems: [singleFloating],
      floatingItem: singleFloating,
      stackOverlay: null,
    };
  }

  // 4. 多项并发且包含展开态可合并浮层（如展开态待发队列 + 审批/计划）：
  //    全部合并到唯一 1 个悬浮毛玻璃壳体内以 <hr> 分隔，绝不另起第二层 Rim。
  const expandedMergeableFloating = visibleItems
    .filter((item) => item.presentation === 'floating-glass' && !item.collapsed)
    .at(-1);
  if (expandedMergeableFloating) {
    return {
      dockedItems: [],
      floatingItems: visibleItems,
      floatingItem: expandedMergeableFloating,
      stackOverlay: null,
    };
  }

  // 5. 全部为常驻段或已收起单行摘要条（如计划 + 审批 + 浏览器/电脑控制 + 已收起队列/Ask）：
  //    统一合并进唯一 1 个常驻实底 Rim 壳体内以 <hr> 分隔，不遮挡时间轴、零套娃。
  return {
    dockedItems: visibleItems,
    floatingItems: [],
    floatingItem: null,
    stackOverlay: null,
  };
}

// ==============================
// 私有壳体色调推导与分段渲染辅助
// ==============================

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

/** 计算唯一 Rim 外框的语义色调：单段或全段同色沿用该色；混色并发时外框保持中性，由对应分段内局部轻染色区分。 */
function resolveShellTone(items: readonly ComposerDockedRimConfig[]): ComposerDockedRimTone {
  if (items.length === 0) return 'default';
  const firstTone = items[0]!.tone ?? 'default';
  for (let i = 1; i < items.length; i += 1) {
    if ((items[i]!.tone ?? 'default') !== firstTone) {
      return 'default';
    }
  }
  return firstTone;
}

function renderSectionBody(item: ComposerDockedRimConfig): React.ReactNode {
  const isCollapsed = Boolean(item.collapsed && item.collapsedContent);
  return isCollapsed ? item.collapsedContent : item.content;
}

function getSectionToneClass(
  itemTone: ComposerDockedRimTone,
  shellTone: ComposerDockedRimTone,
  multiSection: boolean,
): string | undefined {
  if (!multiSection || shellTone !== 'default' || itemTone === 'default') {
    return undefined;
  }
  if (itemTone === 'destructive') {
    return 'bg-destructive/[0.09] text-destructive';
  }
  return 'bg-amber/[0.10] text-foreground';
}

interface UnifiedRimSectionsProps {
  readonly items: readonly ComposerDockedRimConfig[];
  readonly shellTone: ComposerDockedRimTone;
  readonly motionMode: ResolvedMotionMode;
  readonly enterTransition: ReturnType<typeof resolveVelvetTransition>;
  readonly dismissTransition: ReturnType<typeof resolveVelvetTransition>;
}

/** 在唯一 Rim 壳体内渲染多个并发分段，分段间用发丝级语义 `<hr>` 分隔并支持平滑增减。 */
const UnifiedRimSections: React.FC<UnifiedRimSectionsProps> = ({
  items,
  shellTone,
  motionMode,
  enterTransition,
  dismissTransition,
}) => {
  return (
    <AnimatePresence initial={false}>
      {items.map((item, idx) => {
        const isCollapsed = Boolean(item.collapsed && item.collapsedContent);
        const sectionTone = item.tone ?? 'default';
        const extraDataAttrs = buildExtraDataAttrs(item.dataAttributes);
        const sectionSlot = isCollapsed
          ? (item.collapsedDataSlot ?? item.dataSlot ?? 'docked-rim-section')
          : (item.dataSlot ?? 'docked-rim-section');

        return (
          <m.div
            key={item.key}
            data-slot="composer-rim-section-motion"
            initial={
              motionMode === 'off'
                ? false
                : motionMode === 'reduced'
                  ? { opacity: 0 }
                  : { height: 0, opacity: 0 }
            }
            animate={{
              height: 'auto',
              opacity: 1,
              transition: enterTransition,
            }}
            exit={
              motionMode === 'off'
                ? { opacity: 0, transition: { duration: 0 } }
                : motionMode === 'reduced'
                  ? { opacity: 0, transition: dismissTransition }
                  : { height: 0, opacity: 0, transition: dismissTransition }
            }
            className="min-w-0 shrink-0 overflow-hidden"
          >
            {idx > 0 ? (
              <hr
                data-slot="docked-rim-divider"
                className="m-0 border-0 border-t border-border/60"
              />
            ) : null}
            <div
              role={item.role}
              aria-label={
                isCollapsed
                  ? (item.collapsedAriaLabel ?? item.ariaLabel)
                  : item.ariaLabel
              }
              data-slot={sectionSlot}
              data-rim-section="true"
              data-rim-priority={String(item.priority ?? 0)}
              data-rim-tone={sectionTone}
              data-rim-sheet-collapsed={item.collapsedContent ? (isCollapsed ? 'true' : 'false') : undefined}
              {...extraDataAttrs}
              className={cn(
                'min-w-0',
                getSectionToneClass(sectionTone, shellTone, true),
                item.className,
              )}
            >
              {renderSectionBody(item)}
            </div>
          </m.div>
        );
      })}
    </AnimatePresence>
  );
};

// ==============================
// 导出一体化唯一顶沿托盘壳体组件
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
 * `[Renderer]` 输入舱内建的唯一权威「顶沿托盘（DockedRim）」单壳体容器。
 */
export const ComposerDockedRim: React.FC<ComposerDockedRimProps> = React.memo(
  function ComposerDockedRim({ config, layer = 'all', motionMode }) {
    const { dockedItems, floatingItems } = React.useMemo(
      () => resolveDockedRimLayers(config),
      [config],
    );

    const enterCardTransition = resolveVelvetTransition(motionMode, SPRING_VELVET_CARD);
    const dismissTransition = resolveVelvetTransition(motionMode, SPRING_VELVET_DISMISS);

    const showDocked = layer === 'docked' || layer === 'all';
    const showFloating = layer === 'floating-glass' || layer === 'all';

    const singleDocked = dockedItems.length === 1 ? dockedItems[0]! : null;
    const dockedShellTone = resolveShellTone(dockedItems);
    const dockedMaxPriority =
      dockedItems.length > 0 ? Math.max(...dockedItems.map((i) => i.priority ?? 0)) : 0;
    const hasFloatingActive = floatingItems.length > 0;
    const hasDockedActive = dockedItems.length > 0;

    // 跨层直接交接（docked ↔ floating-glass）时由 AnimatePresence custom 实时告知退场旧层 0ms 即时退让，
    // 彻底杜绝 255ms 退场过渡期内新旧两层 Rim 外框同屏透叠；仅当彻底退回全局无 Rim 时保留丝绒收回动效。
    const dockedShellVariants = React.useMemo(
      () => ({
        initial:
          motionMode === 'off'
            ? { opacity: 1, height: 'auto', y: 0 }
            : motionMode === 'reduced'
              ? { opacity: 0 }
              : { height: 0, y: 18 },
        animate: {
          height: 'auto',
          opacity: 1,
          y: 0,
          transition: enterCardTransition,
        },
        exit: (otherLayerActive: boolean) =>
          otherLayerActive || motionMode === 'off'
            ? { height: 0, opacity: 0, transition: { duration: 0 } }
            : motionMode === 'reduced'
              ? { opacity: 0, transition: dismissTransition }
              : { height: 0, y: 18, transition: dismissTransition },
      }),
      [dismissTransition, enterCardTransition, motionMode],
    );

    return (
      <>
        {showDocked ? (
          <div
            data-slot="composer-work-rim-slot"
            data-rim-presentation="docked"
            data-rim-stack-count={String(dockedItems.length)}
            className="relative z-[1] flex w-full flex-col"
          >
            <AnimatePresence initial={false} custom={hasFloatingActive}>
              {dockedItems.length > 0 ? (
                <m.div
                  key="unified-docked-rim"
                  data-slot="composer-docked-rim-layer"
                  data-rim-priority={String(dockedMaxPriority)}
                  custom={hasFloatingActive}
                  variants={dockedShellVariants}
                  initial={motionMode === 'off' ? false : 'initial'}
                  animate="animate"
                  exit="exit"
                  className="relative z-[3] -mb-3 w-full overflow-hidden"
                >
                  {singleDocked ? (
                    (() => {
                      const isCollapsed = Boolean(
                        singleDocked.collapsed && singleDocked.collapsedContent,
                      );
                      const extraDataAttrs = buildExtraDataAttrs(singleDocked.dataAttributes);
                      return (
                        <div
                          role={singleDocked.role}
                          aria-label={
                            isCollapsed
                              ? (singleDocked.collapsedAriaLabel ?? singleDocked.ariaLabel)
                              : singleDocked.ariaLabel
                          }
                          data-slot={
                            isCollapsed
                              ? (singleDocked.collapsedDataSlot ??
                                singleDocked.dataSlot ??
                                'docked-rim')
                              : (singleDocked.dataSlot ?? 'docked-rim')
                          }
                          data-rim-surface="default"
                          data-rim-priority={String(singleDocked.priority ?? 0)}
                          data-rim-section-count="1"
                          {...extraDataAttrs}
                          className={cn(
                            dockedRimVariants({ tone: dockedShellTone, surface: 'default' }),
                            'pb-3',
                            singleDocked.className,
                          )}
                        >
                          {renderSectionBody(singleDocked)}
                        </div>
                      );
                    })()
                  ) : (
                    <div
                      data-slot="composer-unified-rim"
                      data-rim-surface="default"
                      data-rim-priority={String(dockedMaxPriority)}
                      data-rim-section-count={String(dockedItems.length)}
                      className={cn(
                        dockedRimVariants({ tone: dockedShellTone, surface: 'default' }),
                        'pb-3',
                      )}
                    >
                      <div className="max-h-[min(60dvh,calc(100dvh-200px))] overflow-y-auto overscroll-contain">
                        <UnifiedRimSections
                          items={dockedItems}
                          shellTone={dockedShellTone}
                          motionMode={motionMode}
                          enterTransition={enterCardTransition}
                          dismissTransition={dismissTransition}
                        />
                      </div>
                    </div>
                  )}
                </m.div>
              ) : null}
            </AnimatePresence>
          </div>
        ) : null}

        {showFloating ? (
          <FloatingRimLayer
            floatingItems={floatingItems}
            hasDockedActive={hasDockedActive}
            motionMode={motionMode}
          />
        ) : null}
      </>
    );
  },
);
ComposerDockedRim.displayName = 'ComposerDockedRim';

/**
 * 判定悬浮顶沿托盘槽位捕获到的 `transitionend` 事件是否属于可改变探出高度的连续 Sheet 伸缩过渡。
 *
 * @remarks
 * 仅响应 `.verdor-sheet-section` 自身的 `grid-template-rows` 过渡结束，过滤内部按钮 `.tx-fast` Hover 等冒泡事件，
 * 避免鼠标划过交互控件时触发冗余同步布局读取。
 */
export function shouldMeasureOnFloatingRimTransitionEnd(event: {
  readonly propertyName?: string;
  readonly target: EventTarget | null;
}): boolean {
  if (event.propertyName !== 'grid-template-rows') return false;
  const target = event.target as { classList?: { contains?: (cls: string) => boolean } } | null;
  return Boolean(target?.classList?.contains?.('verdor-sheet-section'));
}

/**
 * 判定当前悬浮顶沿托盘层是否正处于真实磨砂毛玻璃激活态（需跨层采样底层对话区）。
 *
 * @remarks
 * 仅当存在悬浮项且未收起为单行实底摘要条时返回 `true`，供 `FloatingRimLayer` 与 `ComposerBar`
 * 同步暂停底层高频动画、稳住 macOS Chromium GPU 合成层。
 */
export function isFloatingRimGlassSurfaceActive(
  floatingItems: readonly ComposerDockedRimConfig[],
): boolean {
  if (floatingItems.length === 0) return false;
  if (floatingItems.length === 1) {
    const single = floatingItems[0]!;
    if (single.collapsed && single.collapsedContent) {
      return false;
    }
  }
  return true;
}

let activeFloatingGlassRimCount = 0;

/**
 * 引用计数同步 `document.documentElement[data-floating-glass-rim]` 标记，
 * 确保任意多实例挂载（如工作区多窗格）共存或卸载时准确开关底层合成稳态护栏。
 */
function acquireFloatingGlassRimDocFlag(): () => void {
  if (typeof document === 'undefined' || !document.documentElement) {
    return () => {};
  }
  activeFloatingGlassRimCount += 1;
  document.documentElement.dataset.floatingGlassRim = 'true';
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeFloatingGlassRimCount = Math.max(0, activeFloatingGlassRimCount - 1);
    if (activeFloatingGlassRimCount === 0 && typeof document !== 'undefined' && document.documentElement) {
      delete document.documentElement.dataset.floatingGlassRim;
    }
  };
}

/** 保持悬浮毛玻璃壳体在弹簧落稳后依然驻留独立 3D GPU 合成层，避免 motion/react 写回 transform: none 触发 macOS 拆层闪跳。 */
function preserveGlassGpuTransform(_: unknown, generated: string): string {
  if (!generated || generated === 'none') {
    return 'translate3d(0, 0, 0)';
  }
  return `${generated} translateZ(0)`;
}

/** 唯一悬浮毛玻璃壳体：始终复用恒定单壳 key 杜绝双毛玻璃外框顶飞；单段支持连续 Sheet 收展，多段块级流限高滚动并以 `<hr>` 分隔。 */
function FloatingRimLayer({
  floatingItems,
  hasDockedActive,
  motionMode,
}: {
  readonly floatingItems: readonly ComposerDockedRimConfig[];
  readonly hasDockedActive: boolean;
  readonly motionMode: ResolvedMotionMode;
}) {
  const enterPanelTransition = resolveVelvetTransition(motionMode, SPRING_VELVET_PANEL);
  const enterCardTransition = resolveVelvetTransition(motionMode, SPRING_VELVET_CARD);
  const dismissTransition = resolveVelvetTransition(motionMode, SPRING_VELVET_DISMISS);

  const singleItem = floatingItems.length === 1 ? floatingItems[0]! : null;
  const isSingleCollapsed = Boolean(singleItem?.collapsed && singleItem.collapsedContent);
  const isSingleAskFloating =
    singleItem !== null &&
    singleItem.floatingAnchor !== 'stack-top' &&
    (singleItem.priority === undefined ||
      singleItem.priority === DOCKED_RIM_PRIORITY.ASK_FLOATING);

  const shellTone = resolveShellTone(floatingItems);
  const isGlassSurfaceActive = isFloatingRimGlassSurfaceActive(floatingItems);
  const shellSurface = isGlassSurfaceActive ? 'glass' : 'default';
  const hasCollapsibleSheet = Boolean(singleItem?.collapsedContent);
  const maxPriority =
    floatingItems.length > 0
      ? Math.max(...floatingItems.map((i) => i.priority ?? DOCKED_RIM_PRIORITY.ASK_FLOATING))
      : DOCKED_RIM_PRIORITY.ASK_FLOATING;

  const useIsomorphicLayoutEffect =
    typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

  useIsomorphicLayoutEffect(() => {
    if (!isGlassSurfaceActive) return undefined;
    return acquireFloatingGlassRimDocFlag();
  }, [isGlassSurfaceActive]);

  const floatingShellVariants = React.useMemo(
    () => ({
      initial:
        motionMode === 'off'
          ? { opacity: 1, y: '0%' }
          : motionMode === 'reduced'
            ? { opacity: 0 }
            : { y: '100%' },
      animate:
        motionMode === 'reduced'
          ? { opacity: 1, transition: enterPanelTransition }
          : { y: '0%', transition: enterPanelTransition },
      exit: (otherLayerActive: boolean) =>
        otherLayerActive || motionMode === 'off'
          ? { opacity: 0, transition: { duration: 0 } }
          : motionMode === 'reduced'
            ? { opacity: 0, transition: dismissTransition }
            : { y: '100%', transition: dismissTransition },
    }),
    [dismissTransition, enterPanelTransition, motionMode],
  );

  return (
    <div
      data-slot="composer-floating-rim-slot"
      data-rim-presentation="floating-glass"
      className="pointer-events-none absolute -inset-x-4 bottom-full -mb-3 z-[4] overflow-y-clip px-4 pt-10"
    >
      <AnimatePresence initial={false} custom={hasDockedActive}>
        {floatingItems.length > 0 ? (
          <m.div
            key="unified-floating-rim"
            role={singleItem ? singleItem.role : undefined}
            aria-label={
              singleItem
                ? isSingleCollapsed
                  ? (singleItem.collapsedAriaLabel ?? singleItem.ariaLabel)
                  : singleItem.ariaLabel
                : undefined
            }
            data-slot={singleItem ? (singleItem.dataSlot ?? 'docked-rim') : 'composer-unified-rim'}
            data-rim-surface={shellSurface}
            data-rim-priority={String(maxPriority)}
            data-rim-section-count={String(floatingItems.length)}
            data-rim-sheet-collapsed={
              singleItem ? (isSingleCollapsed ? 'true' : 'false') : undefined
            }
            data-ask-floating={
              isSingleAskFloating ? (isSingleCollapsed ? 'false' : 'true') : undefined
            }
            {...(singleItem ? buildExtraDataAttrs(singleItem.dataAttributes) : {})}
            custom={hasDockedActive}
            variants={floatingShellVariants}
            transformTemplate={isGlassSurfaceActive ? preserveGlassGpuTransform : undefined}
            initial={motionMode === 'off' ? false : 'initial'}
            animate="animate"
            exit="exit"
            className={cn(
              dockedRimVariants({
                tone: shellTone,
                surface: shellSurface,
              }),
              'pointer-events-auto flex flex-col overflow-hidden pb-3',
              hasCollapsibleSheet &&
                'transition-[background-color,box-shadow,border-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
              singleItem?.className,
            )}
          >
            {singleItem ? (
              singleItem.collapsedContent ? (
                <>
                  <div
                    data-slot="docked-rim-sheet-expanded"
                    data-open={isSingleCollapsed ? 'false' : 'true'}
                    aria-hidden={isSingleCollapsed || undefined}
                    inert={isSingleCollapsed || undefined}
                    className="verdor-sheet-section"
                  >
                    <div className="verdor-sheet-section-inner">
                      <div className="flex max-h-[min(66dvh,calc(100dvh-176px))] flex-col overflow-hidden">
                        {singleItem.content}
                      </div>
                    </div>
                  </div>
                  <div
                    data-slot={singleItem.collapsedDataSlot ?? 'docked-rim-sheet-collapsed'}
                    data-open={isSingleCollapsed ? 'true' : 'false'}
                    aria-hidden={!isSingleCollapsed || undefined}
                    inert={!isSingleCollapsed || undefined}
                    className="verdor-sheet-section"
                  >
                    <div className="verdor-sheet-section-inner">
                      {singleItem.collapsedContent}
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex max-h-[min(66dvh,calc(100dvh-176px))] flex-col overflow-hidden">
                  {singleItem.content}
                </div>
              )
            ) : (
              <div className="max-h-[min(66dvh,calc(100dvh-176px))] overflow-y-auto overscroll-contain">
                <UnifiedRimSections
                  items={floatingItems}
                  shellTone={shellTone}
                  motionMode={motionMode}
                  enterTransition={enterCardTransition}
                  dismissTransition={dismissTransition}
                />
              </div>
            )}
          </m.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
