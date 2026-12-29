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
import { AlertTriangle, Archive, X } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import type {
  ArchiveWorktreeAction__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { DockedRimRow, dockedRimVariants } from '@/components/ui/docked-rim';
import type { MessageTimelineItem, TimelineItem, TimelineTurn } from '@/entities/timeline/index';
import { useArchiveActions } from '@/features/archive/ArchiveProvider';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  SPRING_VELVET_CARD,
  SPRING_VELVET_DISMISS,
  SPRING_VELVET_PANEL,
  resolveVelvetTransition,
  type ResolvedMotionMode,
} from '@/lib/motion';
import { presentError, resolveSystemNoticeMessage } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { useArchiveStore } from '@/stores/archive.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出优先级常量、配置契约与标准化分层辅助
// ==============================

/**
 * 顶沿托盘内置业务优先级阶梯（数值越大优先级越高 → 在唯一壳体内越靠下、越贴近输入舱顶沿）。
 */
export const DOCKED_RIM_PRIORITY = {
  /** 执行计划轨（常驻背景参考，排在最上方）。 */
  PLAN: 10,
  /** 回退后的可恢复提示条（空闲态撤回/回退操作后提供一键恢复回退，统一收归唯一 Rim 壳体）。 */
  ROLLBACK_REDO: 18,
  /** 本机 / 远端待发暂存队列。 */
  QUEUE: 20,
  /** 对话中模型与思考深度（Effort）切换轻量单行状态提示条。 */
  MODEL_SWITCH: 22,
  /** 新对话冷启动首轮待发条。 */
  PENDING_FIRST: 25,
  /** 权限审批与子会话审批汇聚提示。 */
  APPROVAL: 30,
  /** 本轮结束后预约自动归档状态条与工作树异常取消回链提示（`design/0042` §6.2）。 */
  TURN_END_ARCHIVE: 32,
  /** 内置浏览器智能体占用与人机共驾状态条。 */
  BROWSER_CONTROL: 33,
  /** 本地电脑控制活跃态、软件首次授权确认与 120 秒交还条（紧贴输入舱顶沿）。 */
  COMPUTER_CONTROL: 35,
  /** 已收起的 Ask 交互确认摘要条。 */
  ASK_COLLAPSED: 40,
  /** 跨渠道模型切换接续托盘（高权重独占复用单一顶沿托盘，仅次于阻塞型 Ask 浮层）。 */
  CONTINUATION: 45,
  /** 所属节点保活重连中 / 已断开原地恢复托盘（`design/0094`，确保任何状态下第一时间可见）。 */
  NODE_LIVENESS: 48,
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
 * - `'floating-glass'`：唯一权威悬浮形态，绝对定位 `bottom-full` 覆于 `ChatTimeline` 之上（展开/交互态为双主题磨砂毛玻璃，单行最小紧凑/收起态自动落入时间轴内部底部伪占位并以实底呈现）；
 * - `'docked'`：历史兼容别名，内部统一收敛至唯一权威悬浮层，不再占常规文档流挤压时间轴。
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
   * 最小单行紧凑态标记（如已收起执行计划条、浏览器/电脑单行状态条、子会话审批跳转单行条）：
   * 单独展示时精准落于 `ChatTimeline` 内部底部永久预留的【伪占位】空间中，保持实底低噪材质（`surface="default"`）且不激活毛玻璃合成护栏；
   * 一旦展开为多行交互面板或与其它项并发堆叠，自动切换至磨砂毛玻璃（`surface="glass"`）向上悬浮覆盖。
   *
   * @defaultValue false
   */
  readonly compact?: boolean;
  /**
   * 连续 Sheet 收起态开关（如 Ask 确认或待发队列）：
   * 单独存在时在唯一悬浮壳体内经连贯高度过渡收展，收起态落入【伪占位】空间并转为实底单行；
   * 与其它段并发时收起态作为紧凑单行分段在唯一悬浮壳体内以 `<hr>` 分隔。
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

/** {@link resolveDockedRimLayers} 返回的唯一悬浮单壳体裁决结果（`dockedItems` 恒为空，全部托盘统一归口至唯一悬浮层）。 */
export interface ResolvedDockedRimLayers {
  /** 兼容保留字段：唯一权威悬浮架构下不再使用常规文档流占位，`dockedItems` 恒为空数组。 */
  readonly dockedItems: readonly ComposerDockedRimConfig[];
  /** 渲染于唯一悬浮 Rim 壳体内的有序分段列表（`priority` 升序，最多 3 段）。 */
  readonly floatingItems: readonly ComposerDockedRimConfig[];
  /** 兼容视图：悬浮唯一壳体内的主悬浮项；无激活项时为 `null`。 */
  readonly floatingItem: ComposerDockedRimConfig | null;
  /** 兼容保留字段：唯一单壳体架构下不再渲染独立的第二层 `stackOverlay`，恒为 `null`。 */
  readonly stackOverlay: ComposerDockedRimConfig | null;
}

function isMinimalSingleLineRim(item: ComposerDockedRimConfig): boolean {
  return Boolean(item.compact || (item.collapsed && item.collapsedContent));
}

/**
 * 规范化顶沿托盘输入：去空、按 `key` 去重、按 `priority` 升序排列（低优在上、高优在下），
 * 并将全部托盘统一收口至**唯一 1 个权威悬浮 Rim 壳体**（零常规文档流挤压、零双策略分裂、零 Rim 套 Rim）。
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

  // 1. 存在高优先级独占展开型悬浮层（如 Ask 展开态 / 跨渠道切换接续）：独占唯一悬浮壳体，其余项暂避退让；
  // BUG 0204 (N4): 若存在优先级严格高于 exclusiveExpanded 的最小单行摘要条（如已折叠的高优 Ask 摘要条
  // priority=50 面对 priority=45 接续浮层），仍须保留在壳体底沿，严禁低优浮层吞没高优待答提问。
  const exclusiveExpanded = sorted
    .filter(
      (item) =>
        item.presentation === 'floating-glass' &&
        item.floatingAnchor !== 'stack-top' &&
        !isMinimalSingleLineRim(item),
    )
    .at(-1);
  if (exclusiveExpanded) {
    const exclusivePriority = exclusiveExpanded.priority ?? 0;
    const higherPrioritySingleLine = sorted.filter(
      (item) =>
        item !== exclusiveExpanded &&
        (item.priority ?? 0) > exclusivePriority &&
        isMinimalSingleLineRim(item),
    );
    const floatingItems =
      higherPrioritySingleLine.length > 0
        ? [exclusiveExpanded, ...higherPrioritySingleLine]
        : [exclusiveExpanded];
    return {
      dockedItems: [],
      floatingItems,
      floatingItem: exclusiveExpanded,
      stackOverlay: null,
    };
  }

  // 2. 裁剪至最多 MAX_VISIBLE_DOCKED_RIM_LAYERS 段（保留优先级最高的 3 段并维持升序），
  //    全部统一收口至唯一悬浮壳体（单段走单壳/连续 Sheet，多段以 <hr> 分隔；彻底废除常规流 docked 占位策略）。
  const visibleItems =
    sorted.length > MAX_VISIBLE_DOCKED_RIM_LAYERS
      ? sorted.slice(sorted.length - MAX_VISIBLE_DOCKED_RIM_LAYERS)
      : sorted;

  const primaryFloating =
    visibleItems.filter((item) => !isMinimalSingleLineRim(item)).at(-1) ??
    visibleItems.at(-1) ??
    null;

  return {
    dockedItems: [],
    floatingItems: visibleItems,
    floatingItem: primaryFloating,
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
  if (item.collapsedContent) {
    return (
      <>
        <div
          data-slot="docked-rim-sheet-expanded"
          data-open={isCollapsed ? 'false' : 'true'}
          aria-hidden={isCollapsed || undefined}
          inert={isCollapsed || undefined}
          className="verdor-sheet-section"
        >
          <div className="verdor-sheet-section-inner">
            <div className="flex max-h-[min(66dvh,calc(100dvh-176px))] flex-col overflow-hidden">
              {item.content}
            </div>
          </div>
        </div>
        <div
          data-slot={item.collapsedDataSlot ?? 'docked-rim-sheet-collapsed'}
          data-open={isCollapsed ? 'true' : 'false'}
          aria-hidden={!isCollapsed || undefined}
          inert={!isCollapsed || undefined}
          className="verdor-sheet-section"
        >
          <div className="verdor-sheet-section-inner">
            {item.collapsedContent}
          </div>
        </div>
      </>
    );
  }
  return (
    <div className="flex max-h-[min(66dvh,calc(100dvh-176px))] flex-col overflow-hidden">
      {item.content}
    </div>
  );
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
  readonly singleMode: boolean;
  readonly shellTone: ComposerDockedRimTone;
  readonly motionMode: ResolvedMotionMode;
  readonly enterTransition: ReturnType<typeof resolveVelvetTransition>;
  readonly dismissTransition: ReturnType<typeof resolveVelvetTransition>;
}

/**
 * 唯一悬浮 Rim 壳体内的统一分段渲染器（单段与多段共享同一 DOM 与 `AnimatePresence` 骨架）。
 *
 * @remarks
 * 彻底消除「单段分支 vs 多段分支」切换时的子树销毁重建问题：
 * - 外层壳体从空到有时负责整体 `y: 100% → 0%` 滑出，`AnimatePresence initial={false}` 避免首帧双动画叠加；
 * - 壳体已在场上时，新增或独占切换不同 `key` 的分段（如已有常驻段时弹出 Ask / 审批）自动执行 `height: 0 ↔ auto`
 *   自下而上丝绒弹出与收回；
 * - 带 `collapsedContent` 的分段（如 Ask / 待发队列）无论处于单段还是并发多段，始终保留同一 `.verdor-sheet-section`
 *   DOM 实例，展开 ↔ 收起（含从并发多段切换至独占展开）保持零断层连续伸缩。
 */
const UnifiedRimSections: React.FC<UnifiedRimSectionsProps> = ({
  items,
  singleMode,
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
        const extraDataAttrs = singleMode ? {} : buildExtraDataAttrs(item.dataAttributes);
        const sectionSlot = item.dataSlot ?? 'docked-rim-section';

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
              role={singleMode ? undefined : item.role}
              aria-label={
                singleMode
                  ? undefined
                  : isCollapsed
                    ? (item.collapsedAriaLabel ?? item.ariaLabel)
                    : item.ariaLabel
              }
              data-slot={singleMode ? undefined : sectionSlot}
              data-rim-section={singleMode ? undefined : 'true'}
              data-rim-priority={singleMode ? undefined : String(item.priority ?? 0)}
              data-rim-tone={singleMode ? undefined : sectionTone}
              data-rim-sheet-collapsed={
                !singleMode && item.collapsedContent
                  ? (isCollapsed ? 'true' : 'false')
                  : undefined
              }
              {...extraDataAttrs}
              className={cn(
                'min-w-0',
                !singleMode && getSectionToneClass(sectionTone, shellTone, true),
                !singleMode && item.className,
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
// 私有本轮结束预约归档与异常回链顶沿内容（design/0042 §6.2）
// ==============================

const TURN_END_ARCHIVE_ABORTED_WORKTREE_CODE = 'turn_end_archive_aborted_worktree';

function selectActiveSessionId() {
  return useSessionStore.getState().activeSessionId;
}

function selectSessionRuntimeState() {
  return useSessionStore.getState().view.runtimeState;
}

function selectViewSession() {
  return useSessionStore.getState().view.session;
}

function selectSessionList() {
  return useSessionStore.getState().sessions;
}

function selectViewItems() {
  return useSessionStore.getState().view.items;
}

function selectViewCommittedTurns() {
  return useSessionStore.getState().view.committedTurns;
}

function selectViewActiveTurn() {
  return useSessionStore.getState().view.activeTurn;
}

function selectArchiveSnapshotRetentionDays() {
  return useArchiveStore.getState().snapshotRetentionDays;
}

/**
 * 扫描当前会话最新时间线条目，定位最近一条尚未被新一轮用户发言覆盖的
 * `turn_end_archive_aborted_worktree` 系统提醒（E6 闭环）。
 */
function findLatestWorktreeAbortedArchiveNotice(
  items: readonly TimelineItem[],
  committedTurns: readonly TimelineTurn[],
  activeTurn: TimelineTurn | null,
): MessageTimelineItem | null {
  const effectiveItems: readonly TimelineItem[] =
    items.length > 0
      ? items
      : [
          ...committedTurns.flatMap((turn) => turn.items),
          ...(activeTurn?.items ?? []),
        ];

  for (let i = effectiveItems.length - 1; i >= 0; i -= 1) {
    const item = effectiveItems[i];
    if (!item) continue;
    if (item.kind === 'user') {
      return null;
    }
    if (item.kind === 'system' && item.noticeCode) {
      if (item.noticeCode === TURN_END_ARCHIVE_ABORTED_WORKTREE_CODE) {
        return item;
      }
      if (item.noticeCode.startsWith('turn_end_archive_')) {
        return null;
      }
    }
  }
  return null;
}

interface TurnEndArchivePendingRimContentProps {
  readonly sessionId: string;
  readonly action: ArchiveWorktreeAction__Output;
  readonly snapshotRetentionDays: number;
}

const TurnEndArchivePendingRimContent: React.FC<TurnEndArchivePendingRimContentProps> = ({
  sessionId,
  action,
  snapshotRetentionDays,
}) => {
  const { t } = useAppTranslation('chat');
  const [canceling, setCanceling] = React.useState(false);
  const cancelingRef = React.useRef(false);

  const actionHint =
    action === 'ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE'
      ? t('archive.mcp.rimPendingKeepHint')
      : snapshotRetentionDays > 0
        ? t('archive.mcp.rimPendingRemoveHint', { days: snapshotRetentionDays })
        : t('archive.modal.stage4.optionSnapshotAndRemoveTitleForever');

  const handleCancel = React.useCallback(async () => {
    if (cancelingRef.current || !sessionId) return;
    cancelingRef.current = true;
    setCanceling(true);
    try {
      await useSessionStore.getState().cancelPendingArchive(sessionId);
      useUiStore.getState().pushToast(t('archive.mcp.rimCanceledToast'));
    } catch (err) {
      useUiStore
        .getState()
        .pushToast(presentError(err, t('archive.mcp.rimCancelFailedAction')).message, 'error');
    } finally {
      cancelingRef.current = false;
      setCanceling(false);
    }
  }, [sessionId, t]);

  return (
    <DockedRimRow className="py-1.5">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span
          aria-hidden="true"
          className="size-2 shrink-0 animate-pulse rounded-full bg-amber"
        />
        <Archive className="size-3.5 shrink-0 text-amber" strokeWidth={1.8} aria-hidden="true" />
        <span className="truncate text-[12px] font-medium text-foreground">
          {t('archive.mcp.rimPendingLabel')}
        </span>
        <span className="hidden truncate text-[11.5px] text-muted-foreground sm:inline">
          · {actionHint}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-slot="turn-end-archive-cancel-btn"
          aria-busy={canceling || undefined}
          disabled={canceling}
          onClick={() => void handleCancel()}
          className="h-6 px-2 text-[11.5px]"
        >
          {canceling ? t('archive.mcp.rimCanceling') : t('archive.mcp.rimCancelAction')}
        </Button>
      </div>
    </DockedRimRow>
  );
};

interface TurnEndArchiveAbortedRimContentProps {
  readonly notice: MessageTimelineItem;
  readonly activeSession: SessionSummary__Output | null;
  readonly onDismiss: () => void;
}

const TurnEndArchiveAbortedRimContent: React.FC<TurnEndArchiveAbortedRimContentProps> = ({
  notice,
  activeSession,
  onDismiss,
}) => {
  const { t } = useAppTranslation(['chat', 'common']);
  const archiveActions = useArchiveActions();

  const message =
    resolveSystemNoticeMessage({
      code: notice.noticeCode,
      params: notice.noticeParams,
      fallbackMessage: notice.noticeFallbackMessage,
    }) || t('archive.notices.turn_end_archive_aborted_worktree');

  const handleOpenArchiveModal = React.useCallback(() => {
    if (!activeSession || !archiveActions) return;
    void archiveActions.archive([activeSession]);
  }, [activeSession, archiveActions]);

  return (
    <DockedRimRow className="py-1.5">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <AlertTriangle
          className="size-3.5 shrink-0 text-amber"
          strokeWidth={1.8}
          aria-hidden="true"
        />
        <span className="truncate text-[12px] text-foreground">{message}</span>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-slot="turn-end-archive-open-modal-btn"
          disabled={!activeSession}
          onClick={handleOpenArchiveModal}
          className="h-6 px-2 text-[11.5px]"
        >
          {t('archive.mcp.rimAbortedOpenModal')}
        </Button>
        <button
          type="button"
          data-slot="turn-end-archive-aborted-dismiss-btn"
          aria-label={t('common:actions.close')}
          onClick={onDismiss}
          className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
        >
          <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
    </DockedRimRow>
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
 * `[Renderer]` 输入舱内建的唯一权威「顶沿托盘（DockedRim）」悬浮单壳体容器。
 *
 * @remarks
 * 所有顶沿托盘（权限/挂载审批、Ask 交互确认、待发队列、执行计划、跨渠道切换接续、浏览器与电脑控制、
 * 以及 AI 预约本轮结束后自动归档与工作树异常取消回链提示等）一律统一由唯一的 `FloatingRimLayer`
 * （`bottom-full`）承载，彻底取消常规文档流占位策略，避免挤压 `ChatTimeline` 视口高度；
 * 最小单行紧凑/收起态自动落入时间轴内部永久预留的【伪占位】空间。
 */
export const ComposerDockedRim: React.FC<ComposerDockedRimProps> = React.memo(
  function ComposerDockedRim({ config, layer = 'all', motionMode }) {
    // 直接基于 React.useSyncExternalStore 订阅 store 切片，保持与精简 Hook 支架的零兼容阻力。
    const activeSessionId = React.useSyncExternalStore(
      useSessionStore.subscribe,
      selectActiveSessionId,
      selectActiveSessionId,
    );
    const runtimeState = React.useSyncExternalStore(
      useSessionStore.subscribe,
      selectSessionRuntimeState,
      selectSessionRuntimeState,
    );
    const viewSession = React.useSyncExternalStore(
      useSessionStore.subscribe,
      selectViewSession,
      selectViewSession,
    );
    const sessions = React.useSyncExternalStore(
      useSessionStore.subscribe,
      selectSessionList,
      selectSessionList,
    );
    const viewItems = React.useSyncExternalStore(
      useSessionStore.subscribe,
      selectViewItems,
      selectViewItems,
    );
    const viewCommittedTurns = React.useSyncExternalStore(
      useSessionStore.subscribe,
      selectViewCommittedTurns,
      selectViewCommittedTurns,
    );
    const viewActiveTurn = React.useSyncExternalStore(
      useSessionStore.subscribe,
      selectViewActiveTurn,
      selectViewActiveTurn,
    );
    const snapshotRetentionDays = React.useSyncExternalStore(
      useArchiveStore.subscribe,
      selectArchiveSnapshotRetentionDays,
      selectArchiveSnapshotRetentionDays,
    );

    const [dismissedAbortedKeys, setDismissedAbortedKeys] = React.useState<
      Readonly<Record<string, true>>
    >({});

    const activeSession = React.useMemo<SessionSummary__Output | null>(() => {
      if (!activeSessionId) return null;
      if (viewSession && viewSession.sessionId === activeSessionId) {
        return viewSession;
      }
      return sessions.find((s) => s.sessionId === activeSessionId) ?? viewSession ?? null;
    }, [activeSessionId, sessions, viewSession]);

    const isArchivedSession = Boolean(activeSession && Number(activeSession.archivedUnixMs || 0) > 0);
    const isTurnEndArchivePending = Boolean(
      activeSessionId && !isArchivedSession && runtimeState?.turnEndArchivePending === true,
    );

    const latestAbortedNotice = React.useMemo<MessageTimelineItem | null>(() => {
      if (!activeSessionId || isArchivedSession || isTurnEndArchivePending) {
        return null;
      }
      return findLatestWorktreeAbortedArchiveNotice(
        viewItems,
        viewCommittedTurns,
        viewActiveTurn,
      );
    }, [
      activeSessionId,
      isArchivedSession,
      isTurnEndArchivePending,
      viewActiveTurn,
      viewCommittedTurns,
      viewItems,
    ]);

    const abortedNoticeKey =
      activeSessionId && latestAbortedNotice
        ? `${activeSessionId}:${latestAbortedNotice.id}`
        : '';

    const handleDismissAbortedNotice = React.useCallback(() => {
      if (!abortedNoticeKey) return;
      setDismissedAbortedKeys((prev) =>
        prev[abortedNoticeKey] ? prev : { ...prev, [abortedNoticeKey]: true },
      );
    }, [abortedNoticeKey]);

    const archiveRimConfig = React.useMemo<ComposerDockedRimConfig | null>(() => {
      if (isTurnEndArchivePending && activeSessionId) {
        return {
          key: `turn-end-archive-pending:${activeSessionId}`,
          priority: DOCKED_RIM_PRIORITY.TURN_END_ARCHIVE,
          presentation: 'floating-glass',
          floatingAnchor: 'stack-top',
          compact: true,
          tone: 'amber',
          role: 'status',
          dataSlot: 'turn-end-archive-rim',
          content: (
            <TurnEndArchivePendingRimContent
              sessionId={activeSessionId}
              action={
                runtimeState?.turnEndArchiveAction ??
                'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE'
              }
              snapshotRetentionDays={snapshotRetentionDays}
            />
          ),
        };
      }

      if (latestAbortedNotice && abortedNoticeKey && !dismissedAbortedKeys[abortedNoticeKey]) {
        return {
          key: `turn-end-archive-aborted:${abortedNoticeKey}`,
          priority: DOCKED_RIM_PRIORITY.TURN_END_ARCHIVE,
          presentation: 'floating-glass',
          floatingAnchor: 'stack-top',
          compact: true,
          tone: 'amber',
          role: 'status',
          dataSlot: 'turn-end-archive-aborted-rim',
          content: (
            <TurnEndArchiveAbortedRimContent
              notice={latestAbortedNotice}
              activeSession={activeSession}
              onDismiss={handleDismissAbortedNotice}
            />
          ),
        };
      }

      return null;
    }, [
      abortedNoticeKey,
      activeSession,
      activeSessionId,
      dismissedAbortedKeys,
      handleDismissAbortedNotice,
      isTurnEndArchivePending,
      latestAbortedNotice,
      runtimeState?.turnEndArchiveAction,
      snapshotRetentionDays,
    ]);

    const mergedConfig = React.useMemo<ComposerDockedRimInput>(() => {
      if (!archiveRimConfig) return config;
      if (!config) return [archiveRimConfig];
      return Array.isArray(config) ? [...config, archiveRimConfig] : [config, archiveRimConfig];
    }, [archiveRimConfig, config]);

    const { floatingItems } = React.useMemo(
      () => resolveDockedRimLayers(mergedConfig),
      [mergedConfig],
    );

    // 常规文档流 docked 占位层已彻底废除；仅保留 layer='floating-glass' | 'all' 的唯一权威悬浮层。
    if (layer === 'docked') {
      return null;
    }

    return <FloatingRimLayer floatingItems={floatingItems} motionMode={motionMode} />;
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
 * 判定当前唯一悬浮顶沿托盘是否正处于真实磨砂毛玻璃激活态（需跨层采样底层对话区）。
 *
 * @remarks
 * 仅当存在展开/交互型悬浮内容或多段并发堆叠（高度超出时间轴内部底部单行【伪占位】）时返回 `true`；
 * 当仅呈现单个最小单行紧凑/收起条（`compact` 或 `collapsed`）时返回 `false`，保持低噪实底并免开毛玻璃合成护栏。
 */
export function isFloatingRimGlassSurfaceActive(
  floatingItems: readonly ComposerDockedRimConfig[],
): boolean {
  if (floatingItems.length === 0) return false;
  if (floatingItems.length === 1) {
    const single = floatingItems[0]!;
    if (isMinimalSingleLineRim(single)) {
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

/** 唯一权威悬浮壳体：始终复用恒定单壳 key 杜绝双外框顶飞；单段支持连续 Sheet 收展与单行紧凑伪占位，多段块级流限高滚动并以 `<hr>` 分隔。 */
function FloatingRimLayer({
  floatingItems,
  motionMode,
}: {
  readonly floatingItems: readonly ComposerDockedRimConfig[];
  readonly motionMode: ResolvedMotionMode;
}) {
  const enterPanelTransition = resolveVelvetTransition(motionMode, SPRING_VELVET_PANEL);
  const enterCardTransition = resolveVelvetTransition(motionMode, SPRING_VELVET_CARD);
  const dismissTransition = resolveVelvetTransition(motionMode, SPRING_VELVET_DISMISS);

  const singleItem = floatingItems.length === 1 ? floatingItems[0]! : null;
  const isSingleCollapsed = Boolean(singleItem?.collapsed && singleItem.collapsedContent);
  const isSingleCompact = Boolean(singleItem && isMinimalSingleLineRim(singleItem));
  const isSingleAskFloating =
    singleItem !== null &&
    singleItem.floatingAnchor !== 'stack-top' &&
    (singleItem.priority === undefined ||
      singleItem.priority === DOCKED_RIM_PRIORITY.ASK_FLOATING);

  const shellTone = resolveShellTone(floatingItems);
  const isGlassSurfaceActive = isFloatingRimGlassSurfaceActive(floatingItems);
  const shellSurface = isGlassSurfaceActive ? 'glass' : 'default';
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
      exit:
        motionMode === 'off'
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
      data-rim-stack-count={String(floatingItems.length)}
      className="pointer-events-none absolute -inset-x-4 bottom-full -mb-3 z-[4] overflow-y-clip px-4 pt-10"
    >
      <AnimatePresence initial={false}>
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
            data-rim-tone={shellTone}
            data-rim-compact={isSingleCompact ? 'true' : undefined}
            data-rim-priority={String(maxPriority)}
            data-rim-section-count={String(floatingItems.length)}
            data-rim-sheet-collapsed={
              singleItem?.collapsedContent ? (isSingleCollapsed ? 'true' : 'false') : undefined
            }
            data-ask-floating={
              isSingleAskFloating ? (isSingleCollapsed ? 'false' : 'true') : undefined
            }
            {...(singleItem ? buildExtraDataAttrs(singleItem.dataAttributes) : {})}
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
              motionMode !== 'off' &&
                'transition-[background-color,box-shadow,border-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
              singleItem?.className,
            )}
          >
            <div
              className={cn(
                'max-h-[min(66dvh,calc(100dvh-176px))]',
                singleItem
                  ? 'flex flex-col overflow-hidden'
                  : 'overflow-y-auto overscroll-contain',
              )}
            >
              <UnifiedRimSections
                items={floatingItems}
                singleMode={singleItem !== null}
                shellTone={shellTone}
                motionMode={motionMode}
                enterTransition={singleItem ? enterPanelTransition : enterCardTransition}
                dismissTransition={dismissTransition}
              />
            </div>
          </m.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
