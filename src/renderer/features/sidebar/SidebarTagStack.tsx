/**
 * `[Renderer]` 侧边栏会话行右下角自适应标签堆叠与打标/退标丝绒动效原语。
 *
 * @remarks
 * 严格遵循 `design/0027`、`design/0067`、`design/0082`、`spec/0008`、`spec/0020` 与 `BUG 0191`：
 * - **无 `+x` 计数与上限占宽**：彻底移除 `+1`/`+2` 折叠数字，整体占宽受 `globals.css`
 *   `.verdor-sidebar-tag-group`（`max-width: min(100%, 82px)`）严格钳制，最多呈现「主标签 + 2 层后置语义叠片」；
 * - **零重排纯 CSS 空间自适应**：外层 `.verdor-sidebar-tag-slot` 声明 `container-type: inline-size`
 *   并以 `flex-1` 自动探测左侧元数据后的真实剩余宽度；空间不足以完整放下图标与标签文字时
 *   （单标 `<= 50px` / 堆叠 `<= 58px`），由 `@container sidebar-tag-slot` 直接隐藏文字并切换为
 *   `17×17px` 纯图标方徽 + 后置叠片堆叠，120Hz 侧栏调宽期间零 JS 测量、零重渲染；
 * - **打标与退标丝绒动效**：通过纯函数 {@link diffSidebarTagTransition} 精准识别首次打标、追标叠层、
 *   全部退标、减标退层与主标替换，复用 `@/lib/motion` 唯一丝绒弹簧真源（`SPRING_VELVET_CARD` /
 *   `SPRING_VELVET_DISMISS`）并完整响应 `full / reduced / off` 及窗口离屏降级；
 * - **虚拟滚动热路径 0 Hook**：容器驱动模式下常态 `transition === null` 直出纯原生 `<span>` 树，
 *   Tier 1 高频图标同步直出，仅在 `~300ms–440ms` 瞬态变化窗口惰性挂载 `m.span` 动效节点。
 */

import * as React from 'react';
import { AnimatePresence, m, type Transition } from 'motion/react';
import type { SessionTagBinding__Output } from '@shared/types/index';
import {
  EASE_OUT_EXPO,
  SPRING_VELVET_CARD,
  SPRING_VELVET_DISMISS,
  TRANSITION_REDUCED_FADE,
  clearInlineMotionFilter,
  resolveEffectiveMotionMode,
  resolveVelvetTransition,
} from '@/lib/motion';
import {
  TIER1_TAG_ICONS,
  TagLucideIcon,
  normalizeTagIconName,
  resolveTagColorOption,
} from './tagRegistry';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出常量、类型契约与纯比对算法
// ==============================

/** 侧栏标签区域允许占用的最大宽度（像素，与 `globals.css` `.verdor-sidebar-tag-group` 严格同步）。 */
export const SIDEBAR_TAG_STACK_MAX_WIDTH_PX = 82;

/** 侧栏标签堆叠在主标签之后最多展示的语义叠片层数（共最多呈现 3 层纸签）。 */
export const SIDEBAR_TAG_MAX_BACK_LAYERS = 2;

/** 打标/换标动画容器级保活时长（毫秒，完整覆盖 `SPRING_VELVET_CARD` 与叠片微错拍）。 */
export const SIDEBAR_TAG_ADD_HOLD_MS = 440;

/** 退标/减标动画容器级保活时长（毫秒，完整覆盖 `SPRING_VELVET_DISMISS` 并在消散后即时释放槽位）。 */
export const SIDEBAR_TAG_REMOVE_HOLD_MS = 300;

/** `'reduced'` 减弱动效档容器级保活时长（毫秒）。 */
export const SIDEBAR_TAG_REDUCED_HOLD_MS = 160;

/** 侧栏标签渲染与动画追踪所需的最小不可变视觉快照。 */
export interface SidebarTagVisualItem {
  /** 稳定项键（优先 `tagId`，缺失时回退规范化名称）。 */
  readonly key: string;
  readonly tagId: string;
  readonly name: string;
  readonly icon: string;
  readonly colorToken: string;
}

/** 侧栏打标 / 退标瞬态过渡语义种类。 */
export type SidebarTagTransitionKind =
  | 'tag-add-first'
  | 'tag-remove-all'
  | 'tag-add-stack'
  | 'tag-remove-stack'
  | 'tag-swap-primary';

/** 一次标签列表变化计算出的确定性动画指令。 */
export interface SidebarTagTransition {
  /** 供动效节点稳定挂载的确定性过渡键（避免同次过渡内重复重播）。 */
  readonly transitionKey: string;
  /** 变更语义种类。 */
  readonly kind: SidebarTagTransitionKind;
  /** 变更前视觉快照列表。 */
  readonly prevItems: readonly SidebarTagVisualItem[];
  /** 变更后视觉快照列表。 */
  readonly nextItems: readonly SidebarTagVisualItem[];
  /** 变更后后置叠片中属于本次新进入可见层的键集合。 */
  readonly addedBackKeys: readonly string[];
  /** 变更前处于后置叠片、变更后被移除而需向内收拢离场的叠片快照。 */
  readonly exitingBackItems: readonly SidebarTagVisualItem[];
  /** 变更后后置叠片中发生顺移（如由索引 1 补位至索引 0 或由 0 退至 1）的键及位移方向。 */
  readonly shiftedBackOffsets: Readonly<Record<string, number>>;
  /** 主标签是否属于「退标导致后排顶上」而非新标顶位。 */
  readonly primaryPromotedByRemoval: boolean;
  /** 可见前 3 层外观未变但总标签数增减（如 `3 → 4` 或 `4 → 3`），用于播放深层叠卡微触感。 */
  readonly deepStackDelta: -1 | 0 | 1;
}

/** {@link SidebarTagStack} 组件输入属性。 */
export interface SidebarTagStackProps {
  /** 当前会话已绑定标签列表。 */
  readonly tags: readonly SessionTagBinding__Output[];
  /**
   * 容器级注入的打标/退标瞬态过渡指令：
   * - 传入 `null`：常态静默模式，走零 Hook 静态 DOM 热路径（供 `ProjectTree` 虚拟滚动使用）；
   * - 传入 {@link SidebarTagTransition}：在瞬态窗口内播放对应的打标/退标丝绒动画；
   * - 省略（`undefined`）：组件内部自管理相邻渲染的标签变化检测（供独立挂载与测试使用）。
   */
  readonly transition?: SidebarTagTransition | null;
  /** 是否禁用会话详情悬浮卡（禁用时在标签容器保留原生 `title` 全量标签提示，遵循 `spec/0008` 单层悬浮铁律）。 */
  readonly hoverCardDisabled?: boolean;
  /**
   * 是否位于侧栏第 2 行右侧联合槽（`.verdor-sidebar-right-slot`）内（`design/0098 §7.3`）。
   *
   * - `false`（默认）：独立模式，保留 `.verdor-sidebar-tag-slot` 与 `flex-1` 兼容既有独立用法；
   * - `true`：联合槽模式，去除内层 `flex-1` 与内层 `container-type`，由外层 `.verdor-sidebar-right-slot`
   *   统一托管四档容器查询并紧贴 `+N -M` 右侧 `6px`。
   */
  readonly inJointSlot?: boolean;
}

/**
 * 将 `SessionTagBinding__Output` 规整为紧凑不可变的侧栏视觉快照列表。
 */
export function toSidebarTagVisualItems(
  tags: readonly SessionTagBinding__Output[] | undefined,
): readonly SidebarTagVisualItem[] {
  if (!tags || tags.length === 0) return EMPTY_VISUAL_ITEMS;
  const items: SidebarTagVisualItem[] = [];
  for (let i = 0; i < tags.length; i += 1) {
    const raw = tags[i];
    const tagId = (raw.tagId ?? '').trim();
    const name = (raw.name ?? '').trim();
    if (!tagId && !name) continue;
    items.push({
      key: tagId || `name:${name.toLowerCase()}`,
      tagId,
      name,
      icon: raw.icon ?? '',
      colorToken: raw.colorToken ?? '',
    });
  }
  return items.length > 0 ? items : EMPTY_VISUAL_ITEMS;
}

/**
 * 计算侧栏会话标签集合的紧凑视觉指纹（仅关注展示相关的 `tagId / name / icon / colorToken`）。
 */
export function computeSidebarTagsSignature(
  tags: readonly SessionTagBinding__Output[] | undefined,
): string {
  if (!tags || tags.length === 0) return '';
  let out = '';
  for (let i = 0; i < tags.length; i += 1) {
    const raw = tags[i];
    const tagId = (raw.tagId ?? '').trim();
    const name = (raw.name ?? '').trim();
    if (!tagId && !name) continue;
    if (out.length > 0) out += '\u001f';
    out += `${tagId || name}\u001e${name}\u001e${raw.icon ?? ''}\u001e${raw.colorToken ?? ''}`;
  }
  return out;
}

/**
 * 对比同一会话前后两帧的标签快照，生成精确的打标/退标动画指令；无视觉变化时返回 `null`。
 */
export function diffSidebarTagTransition(
  prevTags: readonly SessionTagBinding__Output[] | undefined,
  nextTags: readonly SessionTagBinding__Output[] | undefined,
): SidebarTagTransition | null {
  const prevSig = computeSidebarTagsSignature(prevTags);
  const nextSig = computeSidebarTagsSignature(nextTags);
  if (prevSig === nextSig) {
    return null;
  }

  const prevItems = toSidebarTagVisualItems(prevTags);
  const nextItems = toSidebarTagVisualItems(nextTags);
  if (prevItems.length === 0 && nextItems.length === 0) {
    return null;
  }

  const transitionKey = `${prevSig}=>${nextSig}`;

  // 1) 0 -> 1..N：首次打标
  if (prevItems.length === 0) {
    return {
      transitionKey,
      kind: 'tag-add-first',
      prevItems,
      nextItems,
      addedBackKeys: nextItems.slice(1, 1 + SIDEBAR_TAG_MAX_BACK_LAYERS).map((item) => item.key),
      exitingBackItems: EMPTY_VISUAL_ITEMS,
      shiftedBackOffsets: EMPTY_SHIFT_OFFSETS,
      primaryPromotedByRemoval: false,
      deepStackDelta: 0,
    };
  }

  // 2) 1..N -> 0：全部退标
  if (nextItems.length === 0) {
    return {
      transitionKey,
      kind: 'tag-remove-all',
      prevItems,
      nextItems,
      addedBackKeys: EMPTY_KEY_LIST,
      exitingBackItems: prevItems.slice(1, 1 + SIDEBAR_TAG_MAX_BACK_LAYERS),
      shiftedBackOffsets: EMPTY_SHIFT_OFFSETS,
      primaryPromotedByRemoval: false,
      deepStackDelta: 0,
    };
  }

  const prevPrimary = prevItems[0];
  const nextPrimary = nextItems[0];
  const prevBack = prevItems.slice(1, 1 + SIDEBAR_TAG_MAX_BACK_LAYERS);
  const nextBack = nextItems.slice(1, 1 + SIDEBAR_TAG_MAX_BACK_LAYERS);

  const prevBackIdxByKey = new Map<string, number>();
  for (let i = 0; i < prevBack.length; i += 1) {
    prevBackIdxByKey.set(prevBack[i].key, i);
  }
  const nextBackKeySet = new Set<string>();
  for (let i = 0; i < nextBack.length; i += 1) {
    nextBackKeySet.add(nextBack[i].key);
  }

  const addedBackKeys: string[] = [];
  const shiftedBackOffsets: Record<string, number> = {};
  for (let i = 0; i < nextBack.length; i += 1) {
    const item = nextBack[i];
    const oldIdx = prevBackIdxByKey.get(item.key);
    if (oldIdx === undefined) {
      addedBackKeys.push(item.key);
    } else if (oldIdx !== i) {
      // 旧层索引大于新索引表示向左补位（起点 +4px -> 0），反之表示向右让位（起点 -4px -> 0）
      shiftedBackOffsets[item.key] = (oldIdx - i) * BACK_LAYER_VISIBLE_STEP_PX;
    }
  }

  const exitingBackItems = prevBack.filter(
    (item) => !nextBackKeySet.has(item.key) && item.key !== nextPrimary.key,
  );

  // 3) 主标签本身发生变更（替换、移除首标次标顶上、或新标插至首位）
  const primaryVisualChanged =
    prevPrimary.key !== nextPrimary.key ||
    prevPrimary.name !== nextPrimary.name ||
    prevPrimary.icon !== nextPrimary.icon ||
    prevPrimary.colorToken !== nextPrimary.colorToken;

  if (primaryVisualChanged) {
    const nextHasOldPrimary = nextItems.some((item) => item.key === prevPrimary.key);
    const prevHadNewPrimary = prevItems.some((item) => item.key === nextPrimary.key);
    return {
      transitionKey,
      kind: 'tag-swap-primary',
      prevItems,
      nextItems,
      addedBackKeys,
      exitingBackItems,
      shiftedBackOffsets,
      primaryPromotedByRemoval: !nextHasOldPrimary && prevHadNewPrimary,
      deepStackDelta: 0,
    };
  }

  // 4) 主标签不变：区分追标叠层（新增）与减标退层（移除）
  const isRemoving =
    nextItems.length < prevItems.length ||
    (exitingBackItems.length > 0 && addedBackKeys.length === 0);
  const deepStackDelta: -1 | 0 | 1 =
    addedBackKeys.length === 0 && exitingBackItems.length === 0
      ? nextItems.length > prevItems.length
        ? 1
        : nextItems.length < prevItems.length
          ? -1
          : 0
      : 0;

  return {
    transitionKey,
    kind: isRemoving ? 'tag-remove-stack' : 'tag-add-stack',
    prevItems,
    nextItems,
    addedBackKeys,
    exitingBackItems,
    shiftedBackOffsets,
    primaryPromotedByRemoval: false,
    deepStackDelta,
  };
}

/**
 * 计算给定侧栏标签过渡在当前有效动效模式下应保持的容器保活时长（毫秒）；`'off'` 档返回 `0`。
 */
export function resolveSidebarTagHoldMs(
  transition: SidebarTagTransition,
  effectiveMode: ReturnType<typeof resolveEffectiveMotionMode>,
): number {
  if (effectiveMode === 'off') return 0;
  if (effectiveMode === 'reduced') return SIDEBAR_TAG_REDUCED_HOLD_MS;
  if (transition.kind === 'tag-remove-all' || transition.kind === 'tag-remove-stack') {
    return SIDEBAR_TAG_REMOVE_HOLD_MS;
  }
  return SIDEBAR_TAG_ADD_HOLD_MS;
}

// ==============================
// 私有常量与极轻图标渲染器
// ==============================

const EMPTY_VISUAL_ITEMS: readonly SidebarTagVisualItem[] = [];
const EMPTY_KEY_LIST: readonly string[] = [];
const EMPTY_SHIFT_OFFSETS: Readonly<Record<string, number>> = {};

/** 后置叠片每层净露出宽度（像素：`w-[8px]` 配合 `-ml-[4px]` 净露 `4px`）。 */
const BACK_LAYER_VISIBLE_STEP_PX = 4;
/** 叠片错拍基准延迟（秒）。 */
const BACK_LAYER_STAGGER_BASE_SEC = 0.05;
/** 叠片之间错拍步长（秒，2 层最大延迟 95ms，远低于 spec/0020 220ms 上限）。 */
const BACK_LAYER_STAGGER_STEP_SEC = 0.045;

const SLOT_BASE_CLASS =
  'verdor-sidebar-tag-slot flex h-[17px] flex-1 items-center justify-end';
const SLOT_MIN_W_1_CLASS = `${SLOT_BASE_CLASS} min-w-[18px]`;
const SLOT_MIN_W_2_CLASS = `${SLOT_BASE_CLASS} min-w-[22px]`;
const SLOT_MIN_W_3_CLASS = `${SLOT_BASE_CLASS} min-w-[26px]`;
const JOINT_SLOT_CLASS =
  'inline-flex h-[17px] max-w-[82px] min-w-0 shrink items-center justify-end';

const GROUP_BASE_CLASS = 'verdor-sidebar-tag-group relative inline-flex items-center';
const PILL_BASE_CLASS =
  'verdor-sidebar-tag-pill relative z-[3] inline-flex h-[17px] min-w-0 items-center gap-1 rounded-sm px-1.5 text-[10.5px] leading-none';
const GHOST_PILL_BASE_CLASS =
  'verdor-sidebar-tag-pill pointer-events-none absolute top-0 left-0 z-[4] inline-flex h-[17px] max-w-full min-w-0 items-center gap-1 rounded-sm px-1.5 text-[10.5px] leading-none';
const LABEL_CLASS = 'verdor-sidebar-tag-label min-w-0 truncate';
const LAYER_BASE_CLASS =
  'relative -ml-[4px] inline-block h-[17px] w-[8px] shrink-0 rounded-r-sm verdor-tag-stack-layer';
const LAYER_EXITING_BASE_CLASS =
  'pointer-events-none relative -ml-[4px] inline-block h-[17px] w-[8px] shrink-0 rounded-r-sm verdor-tag-stack-layer';

const BLUR_FADE_IN_TRANSITION: Transition = {
  duration: 0.2,
  ease: EASE_OUT_EXPO,
};

const BLUR_FADE_OUT_TRANSITION: Transition = {
  duration: 0.17,
  ease: EASE_OUT_EXPO,
};

const PRIMARY_ADD_PULSE_TRANSITION: Transition = {
  duration: 0.24,
  times: [0, 0.35, 1],
  ease: EASE_OUT_EXPO,
};

const PRIMARY_REMOVE_PULSE_TRANSITION: Transition = {
  duration: 0.2,
  times: [0, 0.35, 1],
  ease: EASE_OUT_EXPO,
};

function resolveSlotClassName(visualLayerCount: number, inJointSlot: boolean): string {
  if (inJointSlot) return JOINT_SLOT_CLASS;
  if (visualLayerCount >= 3) return SLOT_MIN_W_3_CLASS;
  if (visualLayerCount === 2) return SLOT_MIN_W_2_CLASS;
  return SLOT_MIN_W_1_CLASS;
}

function buildTagSummaryLabel(items: readonly SidebarTagVisualItem[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0].name;
  return items.map((item) => item.name).join(' · ');
}

function renderTagIconFast(iconName: string): React.ReactNode {
  const normalized = normalizeTagIconName(iconName);
  const Tier1Comp = TIER1_TAG_ICONS[normalized];
  if (Tier1Comp) {
    return (
      <Tier1Comp
        className="size-[10px] shrink-0 opacity-90"
        strokeWidth={1.85}
        aria-hidden="true"
      />
    );
  }
  return (
    <TagLucideIcon
      name={normalized}
      className="size-[10px] shrink-0 opacity-90"
      strokeWidth={1.85}
      aria-hidden="true"
    />
  );
}

// ==============================
// 私有静态热路径与瞬态动效渲染器
// ==============================

interface SidebarTagStackStaticProps {
  readonly items: readonly SidebarTagVisualItem[];
  readonly hoverCardDisabled: boolean;
  readonly inJointSlot: boolean;
}

function SidebarTagStackStatic({
  items,
  hoverCardDisabled,
  inJointSlot,
}: SidebarTagStackStaticProps) {
  if (items.length === 0) return null;
  const primary = items[0];
  const backLayers = items.slice(1, 1 + SIDEBAR_TAG_MAX_BACK_LAYERS);
  const stacked = backLayers.length > 0;
  const primaryColor = resolveTagColorOption(primary.colorToken);
  const summaryLabel = buildTagSummaryLabel(items);

  return (
    <span
      data-slot="session-sidebar-tag-slot"
      data-tag-count={items.length}
      data-stacked={stacked ? 'true' : 'false'}
      className={resolveSlotClassName(1 + backLayers.length, inJointSlot)}
    >
      <span
        data-slot={stacked ? 'session-sidebar-tag-stack' : 'session-sidebar-tag-wrap'}
        data-tag-count={items.length}
        data-stacked={stacked ? 'true' : 'false'}
        aria-label={summaryLabel || undefined}
        title={hoverCardDisabled ? summaryLabel : undefined}
        className={GROUP_BASE_CLASS}
      >
        <span
          data-slot="session-sidebar-tag"
          className={`${PILL_BASE_CLASS} ${primaryColor.pillClassName}${stacked ? ' verdor-tag-stack-front' : ''}`}
        >
          {renderTagIconFast(primary.icon)}
          <span data-slot="session-sidebar-tag-label" className={LABEL_CLASS}>
            {primary.name}
          </span>
        </span>
        {backLayers.map((extraTag, stackIdx) => {
          const extraColor = resolveTagColorOption(extraTag.colorToken);
          return (
            <span
              key={extraTag.key || `${extraTag.name}-${stackIdx}`}
              aria-hidden="true"
              data-slot="session-sidebar-tag-stack-layer"
              className={`${LAYER_BASE_CLASS} ${stackIdx === 0 ? 'z-[2]' : 'z-[1] opacity-85'} ${extraColor.pillClassName}`}
            />
          );
        })}
      </span>
    </span>
  );
}

interface SidebarTagStackAnimatedProps {
  readonly items: readonly SidebarTagVisualItem[];
  readonly transition: SidebarTagTransition;
  readonly hoverCardDisabled: boolean;
  readonly inJointSlot: boolean;
}

function SidebarTagStackAnimated({
  items,
  transition,
  hoverCardDisabled,
  inJointSlot,
}: SidebarTagStackAnimatedProps) {
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const primaryPillRef = React.useRef<HTMLSpanElement | null>(null);
  const ghostPillRef = React.useRef<HTMLSpanElement | null>(null);

  if (effectiveMode === 'off') {
    return (
      <SidebarTagStackStatic
        items={items}
        hoverCardDisabled={hoverCardDisabled}
        inJointSlot={inJointSlot}
      />
    );
  }

  const isReduced = effectiveMode === 'reduced';
  const isRemovingAll = transition.kind === 'tag-remove-all';
  const activeItems = isRemovingAll ? transition.prevItems : items;
  if (activeItems.length === 0) return null;

  const primary = activeItems[0];
  const activeBackLayers = activeItems.slice(1, 1 + SIDEBAR_TAG_MAX_BACK_LAYERS);
  const exitingBackLayers = isRemovingAll
    ? EMPTY_VISUAL_ITEMS
    : transition.exitingBackItems.slice(
        0,
        Math.max(0, SIDEBAR_TAG_MAX_BACK_LAYERS - activeBackLayers.length),
      );
  const totalBackLayers = activeBackLayers.length + exitingBackLayers.length;
  const stacked = totalBackLayers > 0;
  const primaryColor = resolveTagColorOption(primary.colorToken);
  const summaryLabel = buildTagSummaryLabel(items);

  const enterSpring = resolveVelvetTransition(effectiveMode, SPRING_VELVET_CARD, {
    isWindowVisible,
  });
  const dismissSpring = resolveVelvetTransition(effectiveMode, SPRING_VELVET_DISMISS, {
    isWindowVisible,
  });

  // 主标签动画关键帧（根据打标/退标/追标/换标精确编排）
  let primaryInitial: Record<string, string | number> | false = false;
  let primaryAnimate: Record<string, string | number | number[]> = {
    opacity: 1,
    x: 0,
    scale: 1,
    filter: 'none',
  };
  let primaryTransition: Transition = enterSpring;

  if (isRemovingAll) {
    const dismissDelay = !isReduced && activeBackLayers.length > 0 ? 0.025 : 0;
    primaryInitial = isReduced
      ? { opacity: 1 }
      : { opacity: 1, x: 0, scale: 1, filter: 'blur(0px)' };
    primaryAnimate = isReduced
      ? { opacity: 0 }
      : { opacity: 0, x: 10, scale: 0.84, filter: 'blur(2px)' };
    primaryTransition = isReduced
      ? TRANSITION_REDUCED_FADE
      : {
          ...resolveVelvetTransition(effectiveMode, SPRING_VELVET_DISMISS, {
            delaySec: dismissDelay,
            isWindowVisible,
          }),
          opacity: { ...BLUR_FADE_OUT_TRANSITION, delay: dismissDelay },
          filter: { ...BLUR_FADE_OUT_TRANSITION, delay: dismissDelay },
        };
  } else if (transition.kind === 'tag-add-first') {
    primaryInitial = isReduced
      ? { opacity: 0 }
      : { opacity: 0, x: 10, scale: 0.84, filter: 'blur(2px)' };
    primaryAnimate = isReduced
      ? { opacity: 1 }
      : { opacity: 1, x: 0, scale: 1, filter: 'none' };
    primaryTransition = isReduced
      ? TRANSITION_REDUCED_FADE
      : {
          ...enterSpring,
          opacity: BLUR_FADE_IN_TRANSITION,
          filter: BLUR_FADE_IN_TRANSITION,
        };
  } else if (transition.kind === 'tag-swap-primary') {
    const startX = transition.primaryPromotedByRemoval ? 6 : 8;
    const startScale = transition.primaryPromotedByRemoval ? 0.92 : 0.86;
    primaryInitial = isReduced
      ? { opacity: 0 }
      : { opacity: 0.08, x: startX, scale: startScale, filter: 'blur(2px)' };
    primaryAnimate = isReduced
      ? { opacity: 1 }
      : { opacity: 1, x: 0, scale: 1, filter: 'none' };
    primaryTransition = isReduced
      ? TRANSITION_REDUCED_FADE
      : {
          ...enterSpring,
          opacity: BLUR_FADE_IN_TRANSITION,
          filter: BLUR_FADE_IN_TRANSITION,
        };
  } else if (transition.kind === 'tag-add-stack' && !isReduced) {
    primaryInitial = { scale: 1 };
    primaryAnimate = { scale: [1, 1.05, 1] };
    primaryTransition = PRIMARY_ADD_PULSE_TRANSITION;
  } else if (transition.kind === 'tag-remove-stack' && !isReduced) {
    primaryInitial = { scale: 1 };
    primaryAnimate = { scale: [1, 0.96, 1] };
    primaryTransition = PRIMARY_REMOVE_PULSE_TRANSITION;
  }

  const prevPrimaryGhost =
    transition.kind === 'tag-swap-primary' && transition.prevItems.length > 0
      ? transition.prevItems[0]
      : null;
  const ghostColor = prevPrimaryGhost ? resolveTagColorOption(prevPrimaryGhost.colorToken) : null;
  const addedBackKeySet = new Set(transition.addedBackKeys);

  return (
    <span
      data-slot="session-sidebar-tag-slot"
      data-tag-count={items.length}
      data-stacked={stacked ? 'true' : 'false'}
      data-tag-transition={transition.kind}
      data-tag-exiting={isRemovingAll ? 'true' : undefined}
      className={resolveSlotClassName(
        1 + Math.min(totalBackLayers, SIDEBAR_TAG_MAX_BACK_LAYERS),
        inJointSlot,
      )}
    >
      {/* 隔离 WorkbenchShell 外层 <AnimatePresence initial={false}> 永久下传的 PresenceContext.initial=false，确保行内打标/退标首帧完整播物理弹簧 */}
      <AnimatePresence initial={true}>
        <span
          key="sidebar-tag-motion-scope"
          data-slot={stacked ? 'session-sidebar-tag-stack' : 'session-sidebar-tag-wrap'}
          data-tag-count={items.length}
          data-stacked={stacked ? 'true' : 'false'}
          data-tag-transition={transition.kind}
          aria-hidden={isRemovingAll ? 'true' : undefined}
          aria-label={!isRemovingAll ? summaryLabel || undefined : undefined}
          title={!isRemovingAll && hoverCardDisabled ? summaryLabel : undefined}
          className={GROUP_BASE_CLASS}
        >
        {/* 主标签（首次打标落印 / 全部退标揭走 / 换标柔焦入位 / 追减标轻触感） */}
        <m.span
          key={`${transition.transitionKey}::primary::${primary.key}`}
          ref={primaryPillRef}
          data-slot="session-sidebar-tag"
          data-tag-motion={transition.kind}
          initial={primaryInitial}
          animate={primaryAnimate}
          transition={primaryTransition}
          onAnimationComplete={() => {
            clearInlineMotionFilter(primaryPillRef.current);
          }}
          className={`${PILL_BASE_CLASS} ${primaryColor.pillClassName}${stacked ? ' verdor-tag-stack-front' : ''}`}
        >
          {renderTagIconFast(primary.icon)}
          <span data-slot="session-sidebar-tag-label" className={LABEL_CLASS}>
            {primary.name}
          </span>
        </m.span>

        {/* 主标替换时的旧主标幽灵离场叠层（绝对定位零占宽，轻扬虚化揭走） */}
        {prevPrimaryGhost && ghostColor ? (
          <m.span
            key={`${transition.transitionKey}::ghost::${prevPrimaryGhost.key}`}
            ref={ghostPillRef}
            aria-hidden="true"
            data-slot="session-sidebar-tag-exiting-primary"
            initial={
              isReduced
                ? { opacity: 0.9 }
                : { opacity: 0.94, y: 0, x: 0, scale: 1, filter: 'blur(0px)' }
            }
            animate={
              isReduced
                ? { opacity: 0 }
                : { opacity: 0, y: -5, x: 4, scale: 0.88, filter: 'blur(2px)' }
            }
            transition={
              isReduced
                ? TRANSITION_REDUCED_FADE
                : {
                    ...dismissSpring,
                    opacity: BLUR_FADE_OUT_TRANSITION,
                    filter: BLUR_FADE_OUT_TRANSITION,
                  }
            }
            onAnimationComplete={() => {
              clearInlineMotionFilter(ghostPillRef.current);
            }}
            className={`${GHOST_PILL_BASE_CLASS} ${ghostColor.pillClassName}${stacked ? ' verdor-tag-stack-front' : ''}`}
          >
            {renderTagIconFast(prevPrimaryGhost.icon)}
            <span data-slot="session-sidebar-tag-label" className={LABEL_CLASS}>
              {prevPrimaryGhost.name}
            </span>
          </m.span>
        ) : null}

        {/* 当前保留或新增的后置叠片（最多 2 层） */}
        {activeBackLayers.map((extraTag, stackIdx) => {
          const extraColor = resolveTagColorOption(extraTag.colorToken);
          const restingOpacity = stackIdx === 0 ? 1 : 0.85;
          const isAdded = addedBackKeySet.has(extraTag.key);
          const shiftFromX = transition.shiftedBackOffsets[extraTag.key];

          let layerInitial: Record<string, number> | false = false;
          let layerAnimate: Record<string, number | number[]> = {
            opacity: restingOpacity,
            x: 0,
            scale: 1,
          };
          let layerTransition: Transition = enterSpring;

          if (isRemovingAll) {
            layerInitial = isReduced
              ? { opacity: restingOpacity }
              : { opacity: restingOpacity, x: 0, scale: 1 };
            layerAnimate = isReduced ? { opacity: 0 } : { opacity: 0, x: -7, scale: 0.84 };
            layerTransition = isReduced ? TRANSITION_REDUCED_FADE : dismissSpring;
          } else if (isAdded) {
            const delaySec =
              transition.kind === 'tag-add-first'
                ? BACK_LAYER_STAGGER_BASE_SEC + stackIdx * BACK_LAYER_STAGGER_STEP_SEC
                : stackIdx * BACK_LAYER_STAGGER_STEP_SEC;
            layerInitial = isReduced ? { opacity: 0 } : { opacity: 0, x: -8, scale: 0.84 };
            layerAnimate = isReduced
              ? { opacity: restingOpacity }
              : { opacity: restingOpacity, x: 0, scale: 1 };
            layerTransition = resolveVelvetTransition(effectiveMode, SPRING_VELVET_CARD, {
              delaySec,
              isWindowVisible,
            });
          } else if (shiftFromX !== undefined && !isReduced) {
            layerInitial = { opacity: restingOpacity, x: shiftFromX };
            layerAnimate = { opacity: restingOpacity, x: 0 };
            layerTransition = shiftFromX > 0 ? dismissSpring : enterSpring;
          } else if (transition.deepStackDelta !== 0 && !isReduced) {
            const kickX = transition.deepStackDelta > 0 ? 3 : -2.5;
            layerInitial = { x: 0 };
            layerAnimate = { x: [0, kickX, 0] };
            layerTransition =
              transition.deepStackDelta > 0
                ? PRIMARY_ADD_PULSE_TRANSITION
                : PRIMARY_REMOVE_PULSE_TRANSITION;
          }

          return (
            <m.span
              key={`${transition.transitionKey}::layer::${extraTag.key || stackIdx}`}
              aria-hidden="true"
              data-slot="session-sidebar-tag-stack-layer"
              initial={layerInitial}
              animate={layerAnimate}
              transition={layerTransition}
              className={`${LAYER_BASE_CLASS} ${stackIdx === 0 ? 'z-[2]' : 'z-[1]'} ${extraColor.pillClassName}`}
            />
          );
        })}

        {/* 部分退标时被抽走的后置叠片（向内缩回主标背后消散，避免闪烁硬拔） */}
        {exitingBackLayers.map((exitingTag, exitIdx) => {
          const extraColor = resolveTagColorOption(exitingTag.colorToken);
          const layerSlotIdx = activeBackLayers.length + exitIdx;
          const startOpacity = layerSlotIdx === 0 ? 1 : 0.85;
          return (
            <m.span
              key={`${transition.transitionKey}::exiting-layer::${exitingTag.key || exitIdx}`}
              aria-hidden="true"
              data-slot="session-sidebar-tag-stack-layer-exiting"
              initial={isReduced ? { opacity: startOpacity } : { opacity: startOpacity, x: 0, scale: 1 }}
              animate={isReduced ? { opacity: 0 } : { opacity: 0, x: -7, scale: 0.84 }}
              transition={isReduced ? TRANSITION_REDUCED_FADE : dismissSpring}
              className={`${LAYER_EXITING_BASE_CLASS} ${layerSlotIdx === 0 ? 'z-[2]' : 'z-[1]'} ${extraColor.pillClassName}`}
            />
          );
        })}
        </span>
      </AnimatePresence>
    </span>
  );
}

interface SidebarTagStackSelfManagedProps {
  readonly tags: readonly SessionTagBinding__Output[];
  readonly hoverCardDisabled: boolean;
  readonly inJointSlot: boolean;
}

function SidebarTagStackSelfManaged({
  tags,
  hoverCardDisabled,
  inJointSlot,
}: SidebarTagStackSelfManagedProps) {
  const prevTagsRef = React.useRef<readonly SessionTagBinding__Output[]>(tags);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [activeTransition, setActiveTransition] = React.useState<SidebarTagTransition | null>(null);

  const signature = computeSidebarTagsSignature(tags);

  React.useEffect(() => {
    const prevTags = prevTagsRef.current;
    prevTagsRef.current = tags;

    const nextTransition = diffSidebarTagTransition(prevTags, tags);
    if (!nextTransition) return;

    const { resolvedMotionMode, isWindowVisible } = useUiStore.getState();
    const effectiveMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
    const holdMs = resolveSidebarTagHoldMs(nextTransition, effectiveMode);
    if (holdMs <= 0) {
      setActiveTransition(null);
      return;
    }

    setActiveTransition(nextTransition);
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setActiveTransition(null);
    }, holdMs);
  }, [signature, tags]);

  React.useEffect(
    () => () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    },
    [],
  );

  const items = toSidebarTagVisualItems(tags);
  if (activeTransition) {
    return (
      <SidebarTagStackAnimated
        items={items}
        transition={activeTransition}
        hoverCardDisabled={hoverCardDisabled}
        inJointSlot={inJointSlot}
      />
    );
  }
  return (
    <SidebarTagStackStatic
      items={items}
      hoverCardDisabled={hoverCardDisabled}
      inJointSlot={inJointSlot}
    />
  );
}

// ==============================
// 导出自适应标签堆叠主组件
// ==============================

/**
 * `[Renderer]` 侧边栏会话行右下角自适应标签堆叠组件（无 `+x`、上限 `82px`、空间不足切纯图标堆叠、支持打标/退标动效）。
 */
export const SidebarTagStack = React.memo(function SidebarTagStack({
  tags,
  transition,
  hoverCardDisabled = false,
  inJointSlot = false,
}: SidebarTagStackProps) {
  if (transition === undefined) {
    return (
      <SidebarTagStackSelfManaged
        tags={tags}
        hoverCardDisabled={hoverCardDisabled}
        inJointSlot={inJointSlot}
      />
    );
  }
  const items = toSidebarTagVisualItems(tags);
  if (transition) {
    return (
      <SidebarTagStackAnimated
        items={items}
        transition={transition}
        hoverCardDisabled={hoverCardDisabled}
        inJointSlot={inJointSlot}
      />
    );
  }
  return (
    <SidebarTagStackStatic
      items={items}
      hoverCardDisabled={hoverCardDisabled}
      inJointSlot={inJointSlot}
    />
  );
});
SidebarTagStack.displayName = 'SidebarTagStack';
