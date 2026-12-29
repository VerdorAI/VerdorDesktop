/**
 * `[Renderer]` 侧边栏会话行第 2 行右侧未提交编辑净差异微标（`+N -M`）与进/翻/退丝绒动效原语。
 *
 * @remarks
 * 严格遵循 `design/0098 §7`、`spec/0007`、`spec/0008`、`spec/0020` 与 `BUG 0191`：
 * - **无框极简数值呈现**：采用无边框纯语义排版（`text-diff-add-fg` 绿 `+N` + `text-destructive` 红 `-M`，
 *   `tabular-nums` + `select-none`），零项自动隐藏、全零返回 `null`，避免与项目胶囊及标签胶囊形成三框冲突；
 * - **严格 5 字符封顶紧凑格式化**：{@link formatCompactDiffCount} 保证任意极端行数格式化后不超过 5 个字符
 *   （含符号至多 6 字符，封顶 `99M+`），配合 `.verdor-sidebar-right-slot` 四档容器查询杜绝 `220px` 窄侧栏叠字；
 * - **虚拟滚动热路径 0 Hook**：常态 `transition === null` 走零 Hook、零 `m.*`、零 Store 订阅的纯静态 DOM 直出；
 *   仅在容器级保活的 `diff-enter`（`360ms`）/ `diff-update`（`320ms`）/ `diff-exit`（`300ms`，与标签退场对齐）
 *   瞬态窗口内惰性挂载动效子组件；
 * - **外层上下文隔离与单侧独立高斯模糊交叉切换**：动效层内嵌 `<AnimatePresence initial={true}>` 隔离外层 `WorkbenchShell`
 *   的 `initial={false}`，全部弹簧、模糊半径与曲线唯一源自 `@/lib/motion`（严格钳制 `<= 3.5px` / `<= 300ms`）；
 *   `diff-update` 按新增/删除单侧独立比对，变化一侧同步渲染聚焦入场新值与右对齐绝对定位虚化离场旧值幽灵节点，
 *   末帧经 {@link clearInlineMotionFilter} 回收滤镜。
 */

import * as React from 'react';
import { AnimatePresence, m, type Transition } from 'motion/react';
import {
  EASE_OUT_EXPO,
  SPRING_VELVET_CARD,
  SPRING_VELVET_DISMISS,
  TRANSITION_REDUCED_FADE,
  clampTransientBlurPx,
  clampTransientDurationMs,
  clearInlineMotionFilter,
  resolveEffectiveMotionMode,
  resolveVelvetTransition,
  type ResolvedMotionMode,
} from '@/lib/motion';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出常量、类型契约与纯比对算法
// ==============================

/** 首次出现（`0 → +N/-M`）动画容器级保活时长（毫秒，完整覆盖 `SPRING_VELVET_CARD`）。 */
export const SIDEBAR_EDIT_DIFF_ENTER_HOLD_MS = 360;

/** 数值跳变（`diff-update`）高斯模糊交叉切换动画容器级保活时长（毫秒，完整覆盖 `280ms` 聚焦入场与 `200ms` 幽灵虚化退场）。 */
export const SIDEBAR_EDIT_DIFF_UPDATE_HOLD_MS = 320;

/** 提交/还原核销归零退场（`diff-exit`）动画容器级保活时长（毫秒，与 `SIDEBAR_TAG_REMOVE_HOLD_MS` 同 tick 对齐）。 */
export const SIDEBAR_EDIT_DIFF_EXIT_HOLD_MS = 300;

/** `'reduced'` 减弱动效档容器级保活时长（毫秒）。 */
export const SIDEBAR_EDIT_DIFF_REDUCED_HOLD_MS = 160;

/** 侧栏编辑差异快照的最小数值视图（兼容 `SessionEditDiffSummary__Output`）。 */
export interface SidebarEditDiffSnapshot {
  readonly additions?: number;
  readonly deletions?: number;
}

/** 侧栏编辑差异瞬态过渡语义种类。 */
export type SidebarEditDiffTransitionKind = 'diff-enter' | 'diff-update' | 'diff-exit';

/** 一次会话未提交差异变化推导出的确定性动画指令。 */
export interface SidebarEditDiffTransition {
  /** 供动效节点稳定挂载的确定性过渡键（避免同次过渡内重复重播）。 */
  readonly transitionKey: string;
  /** 变更语义种类：首次出现、数值跳变或提交核销归零退场。 */
  readonly kind: SidebarEditDiffTransitionKind;
  /** 变更前新增行数。 */
  readonly prevAdditions: number;
  /** 变更前删除行数。 */
  readonly prevDeletions: number;
  /** 变更后新增行数。 */
  readonly nextAdditions: number;
  /** 变更后删除行数。 */
  readonly nextDeletions: number;
}

/** {@link SidebarEditDiffBadge} 组件输入属性。 */
export interface SidebarEditDiffBadgeProps {
  /** 当前会话未提交净新增行数。 */
  readonly additions: number;
  /** 当前会话未提交净删除行数。 */
  readonly deletions: number;
  /**
   * 容器级注入的差异变化瞬态过渡指令：
   * - `null` 或省略：常态静默模式，走零 Hook 静态 DOM 热路径；
   * - {@link SidebarEditDiffTransition}：在瞬态窗口内惰性挂载 `m.*` 播放丝绒进/翻/退动效。
   */
  readonly transition?: SidebarEditDiffTransition | null;
  /** 无障碍读屏标签（仅存在非零差异且未处于退场态时传入，常态无差异行零 `t()` 调用）。 */
  readonly ariaLabel?: string;
  /** 仅当禁用详情悬浮卡时传入的原生 `title` 兜底提示（遵守 `spec/0008` 单层悬浮铁律）。 */
  readonly title?: string;
}

/**
 * 将增删行数格式化为严格封顶 5 字符的紧凑数字串（`design/0098 §7.2`）。
 *
 * @remarks
 * 分段规则：
 * - `< 10_000`：原样输出（如 `48`、`2480`、`9999`）；
 * - `10_000..99_949`：保留 1 位小数并去除 `.0`（如 `10k`、`12.4k`、`99.9k`）；
 * - `99_950..999_999`：整数千位 `k`（如 `100k`、`128k`、`999k`）；
 * - `>= 1_000_000`：百万位 `M`（如 `1M`、`1.2M`、`99.9M`），达到 `99_950_000` 及以上封顶 `'99M+'`。
 *
 * @param count - 原始增删行数（非有限值或负数自动钳制为 `0`）
 * @returns 长度不超过 5 个字符的紧凑表示
 */
export function formatCompactDiffCount(count: number): string {
  const n = sanitizeDiffCount(count);
  if (n < 10_000) {
    return String(n);
  }
  if (n < 99_950) {
    const tenths = Math.round(n / 100);
    const whole = Math.floor(tenths / 10);
    const frac = tenths % 10;
    return frac === 0 ? `${whole}k` : `${whole}.${frac}k`;
  }
  if (n < 1_000_000) {
    const thousands = Math.min(999, Math.round(n / 1_000));
    return `${thousands}k`;
  }
  if (n >= 99_950_000) {
    return '99M+';
  }
  const tenths = Math.round(n / 100_000);
  const whole = Math.floor(tenths / 10);
  const frac = tenths % 10;
  return frac === 0 ? `${whole}M` : `${whole}.${frac}M`;
}

/**
 * 对比同一会话前后两帧的未提交增删行快照，生成精确的进/翻/退动画指令；无可见变化时返回 `null`。
 *
 * @param prev - 变更前快照
 * @param next - 变更后快照
 * @returns 确定性过渡指令或 `null`
 */
export function diffSidebarEditDiffTransition(
  prev: SidebarEditDiffSnapshot | null | undefined,
  next: SidebarEditDiffSnapshot | null | undefined,
): SidebarEditDiffTransition | null {
  const prevAdditions = sanitizeDiffCount(prev?.additions);
  const prevDeletions = sanitizeDiffCount(prev?.deletions);
  const nextAdditions = sanitizeDiffCount(next?.additions);
  const nextDeletions = sanitizeDiffCount(next?.deletions);

  if (prevAdditions === nextAdditions && prevDeletions === nextDeletions) {
    return null;
  }

  const hadVisible = prevAdditions > 0 || prevDeletions > 0;
  const hasVisible = nextAdditions > 0 || nextDeletions > 0;
  if (!hadVisible && !hasVisible) {
    return null;
  }

  const kind: SidebarEditDiffTransitionKind = !hadVisible
    ? 'diff-enter'
    : !hasVisible
      ? 'diff-exit'
      : 'diff-update';

  return {
    transitionKey: `${prevAdditions}:${prevDeletions}=>${nextAdditions}:${nextDeletions}`,
    kind,
    prevAdditions,
    prevDeletions,
    nextAdditions,
    nextDeletions,
  };
}

/**
 * 计算给定编辑差异过渡在当前有效动效模式下应维持的容器级保活时长（毫秒）；`'off'` 档返回 `0`。
 *
 * @param transition - 编辑差异过渡指令
 * @param effectiveMode - 结合窗口可见性解析后的有效动效模式
 * @returns 保活毫秒数
 */
export function resolveSidebarEditDiffHoldMs(
  transition: SidebarEditDiffTransition,
  effectiveMode: ResolvedMotionMode,
): number {
  if (effectiveMode === 'off') return 0;
  if (effectiveMode === 'reduced') return SIDEBAR_EDIT_DIFF_REDUCED_HOLD_MS;
  if (transition.kind === 'diff-enter') return SIDEBAR_EDIT_DIFF_ENTER_HOLD_MS;
  if (transition.kind === 'diff-exit') return SIDEBAR_EDIT_DIFF_EXIT_HOLD_MS;
  return SIDEBAR_EDIT_DIFF_UPDATE_HOLD_MS;
}

// ==============================
// 私有常量与数值规范化辅助
// ==============================

const BADGE_BASE_CLASS =
  'inline-flex h-[17px] shrink-0 items-center gap-1 font-mono text-[10.5px] font-medium leading-none tabular-nums select-none';

const ADD_TEXT_CLASS = 'text-diff-add-fg';
const DEL_TEXT_CLASS = 'text-destructive';

const DIFF_ENTER_BLUR_PX = clampTransientBlurPx(3.5);
const DIFF_UPDATE_BLUR_PX = clampTransientBlurPx(3.5);
const DIFF_EXIT_BLUR_PX = clampTransientBlurPx(3.2);

const BLUR_FADE_IN_TRANSITION: Transition = {
  duration: clampTransientDurationMs(280) / 1000,
  ease: EASE_OUT_EXPO,
};

const BLUR_SWAP_IN_TRANSITION: Transition = {
  duration: clampTransientDurationMs(280) / 1000,
  ease: EASE_OUT_EXPO,
};

const BLUR_SWAP_OUT_TRANSITION: Transition = {
  duration: clampTransientDurationMs(200) / 1000,
  ease: EASE_OUT_EXPO,
};

const BLUR_FADE_OUT_TRANSITION: Transition = {
  duration: clampTransientDurationMs(240) / 1000,
  ease: EASE_OUT_EXPO,
};

function sanitizeDiffCount(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.trunc(value);
}

// ==============================
// 私有静态热路径与瞬态动效渲染器
// ==============================

interface SidebarEditDiffBadgeStaticProps {
  readonly additions: number;
  readonly deletions: number;
  readonly ariaLabel?: string;
  readonly title?: string;
}

function SidebarEditDiffBadgeStatic({
  additions,
  deletions,
  ariaLabel,
  title,
}: SidebarEditDiffBadgeStaticProps) {
  const safeAdd = sanitizeDiffCount(additions);
  const safeDel = sanitizeDiffCount(deletions);
  if (safeAdd === 0 && safeDel === 0) return null;

  return (
    <span
      data-slot="session-sidebar-edit-diff"
      data-diff-add={safeAdd}
      data-diff-del={safeDel}
      aria-label={ariaLabel}
      title={title}
      className={BADGE_BASE_CLASS}
    >
      {safeAdd > 0 ? (
        <span data-slot="session-sidebar-edit-diff-add" className={ADD_TEXT_CLASS}>
          {`+${formatCompactDiffCount(safeAdd)}`}
        </span>
      ) : null}
      {safeDel > 0 ? (
        <span data-slot="session-sidebar-edit-diff-del" className={DEL_TEXT_CLASS}>
          {`-${formatCompactDiffCount(safeDel)}`}
        </span>
      ) : null}
    </span>
  );
}

interface DiffUpdateSideSlotProps {
  readonly side: 'add' | 'del';
  readonly prefix: '+' | '-';
  readonly prevCount: number;
  readonly nextCount: number;
  readonly transitionKey: string;
  readonly colorClassName: string;
  readonly effectiveMode: ResolvedMotionMode;
  readonly isWindowVisible: boolean;
}

function DiffUpdateSideSlot({
  side,
  prefix,
  prevCount,
  nextCount,
  transitionKey,
  colorClassName,
  effectiveMode,
  isWindowVisible,
}: DiffUpdateSideSlotProps) {
  const enterRef = React.useRef<HTMLSpanElement | null>(null);
  const ghostRef = React.useRef<HTMLSpanElement | null>(null);

  if (prevCount === 0 && nextCount === 0) {
    return null;
  }

  const prevText = prevCount > 0 ? `${prefix}${formatCompactDiffCount(prevCount)}` : '';
  const nextText = nextCount > 0 ? `${prefix}${formatCompactDiffCount(nextCount)}` : '';

  // 未变化的一侧（含紧凑格式下字符未变的情况）直出零动画静态 <span>
  if (prevCount === nextCount || (prevCount > 0 && nextCount > 0 && prevText === nextText)) {
    return (
      <span data-slot={`session-sidebar-edit-diff-${side}`} className={colorClassName}>
        {nextText}
      </span>
    );
  }

  const direction: 'up' | 'down' =
    side === 'add'
      ? nextCount >= prevCount
        ? 'up'
        : 'down'
      : nextCount >= prevCount
        ? 'down'
        : 'up';
  const isReduced = effectiveMode === 'reduced';
  const enterY = direction === 'up' ? 2 : -2;
  const exitY = direction === 'up' ? -2 : 2;
  const enterInitial = isReduced
    ? { opacity: 0 }
    : { opacity: 0, y: enterY, scale: 0.96, filter: `blur(${DIFF_UPDATE_BLUR_PX}px)` };
  const enterAnimate = isReduced
    ? { opacity: 1, filter: 'none' }
    : {
        opacity: 1,
        y: 0,
        scale: 1,
        filter: 'none',
        transitionEnd: {
          filter: 'none',
          willChange: 'auto',
        },
      };
  const enterTransition = isReduced ? TRANSITION_REDUCED_FADE : BLUR_SWAP_IN_TRANSITION;
  const ghostInitial = isReduced
    ? { opacity: 1 }
    : { opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' };
  const ghostExit = isReduced
    ? { opacity: 0 }
    : { opacity: 0, y: exitY, scale: 1.03, filter: `blur(${DIFF_UPDATE_BLUR_PX}px)` };
  const ghostTransition = isReduced ? TRANSITION_REDUCED_FADE : BLUR_SWAP_OUT_TRANSITION;
  void isWindowVisible;

  if (nextCount > 0) {
    // 位数缩减（如 -1240 -> -3）时按等宽字符数保底旧值宽，避免右对齐离场幽灵向左溢出叠压左侧绿字 +N。
    const slotMinWidthStyle =
      prevCount > 0 && prevText.length > nextText.length
        ? ({ minWidth: `${prevText.length}ch` } as React.CSSProperties)
        : undefined;
    return (
      <span
        className="relative inline-flex items-center justify-end"
        style={slotMinWidthStyle}
      >
        <m.span
          key={`${transitionKey}::${side}::in::${nextText}`}
          ref={enterRef}
          data-slot={`session-sidebar-edit-diff-${side}`}
          data-diff-motion="diff-update"
          initial={enterInitial}
          animate={enterAnimate}
          transition={enterTransition}
          onAnimationComplete={() => {
            clearInlineMotionFilter(enterRef.current);
          }}
          className={colorClassName}
        >
          {nextText}
        </m.span>
        {prevCount > 0 ? (
          <m.span
            key={`${transitionKey}::${side}::ghost::${prevText}`}
            ref={ghostRef}
            aria-hidden="true"
            data-slot={`session-sidebar-edit-diff-${side}-exiting`}
            initial={ghostInitial}
            animate={ghostExit}
            transition={ghostTransition}
            onAnimationComplete={() => {
              clearInlineMotionFilter(ghostRef.current);
            }}
            className={`pointer-events-none absolute inset-0 inline-flex items-center justify-end whitespace-nowrap ${colorClassName}`}
          >
            {prevText}
          </m.span>
        ) : null}
      </span>
    );
  }

  return (
    <m.span
      key={`${transitionKey}::${side}::ghost::${prevText}`}
      ref={ghostRef}
      aria-hidden="true"
      data-slot={`session-sidebar-edit-diff-${side}-exiting`}
      initial={ghostInitial}
      animate={ghostExit}
      transition={ghostTransition}
      onAnimationComplete={() => {
        clearInlineMotionFilter(ghostRef.current);
      }}
      className={`pointer-events-none inline-flex items-center whitespace-nowrap ${colorClassName}`}
    >
      {prevText}
    </m.span>
  );
}

interface SidebarEditDiffBadgeAnimatedProps {
  readonly additions: number;
  readonly deletions: number;
  readonly transition: SidebarEditDiffTransition;
  readonly ariaLabel?: string;
  readonly title?: string;
}

function SidebarEditDiffBadgeAnimated({
  additions,
  deletions,
  transition,
  ariaLabel,
  title,
}: SidebarEditDiffBadgeAnimatedProps) {
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const containerRef = React.useRef<HTMLSpanElement | null>(null);
  const effectiveMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);

  const safeAdd = sanitizeDiffCount(additions);
  const safeDel = sanitizeDiffCount(deletions);

  if (effectiveMode === 'off') {
    return (
      <SidebarEditDiffBadgeStatic
        additions={safeAdd}
        deletions={safeDel}
        ariaLabel={ariaLabel}
        title={title}
      />
    );
  }

  const isReduced = effectiveMode === 'reduced';
  const isExiting = transition.kind === 'diff-exit';

  let content: React.ReactNode = null;
  if (isExiting) {
    const exitAdd = sanitizeDiffCount(transition.prevAdditions);
    const exitDel = sanitizeDiffCount(transition.prevDeletions);
    if (exitAdd === 0 && exitDel === 0) return null;

    const dismissSpring = resolveVelvetTransition(effectiveMode, SPRING_VELVET_DISMISS, {
      isWindowVisible,
    });
    const exitTransition: Transition = isReduced
      ? TRANSITION_REDUCED_FADE
      : {
          ...dismissSpring,
          opacity: BLUR_FADE_OUT_TRANSITION,
          filter: BLUR_FADE_OUT_TRANSITION,
        };

    content = (
      <m.span
        key={`${transition.transitionKey}::exit`}
        ref={containerRef}
        aria-hidden="true"
        data-slot="session-sidebar-edit-diff"
        data-diff-add={exitAdd}
        data-diff-del={exitDel}
        data-diff-transition="diff-exit"
        data-diff-motion="diff-exit"
        data-diff-exiting="true"
        initial={
          isReduced ? { opacity: 1 } : { opacity: 1, x: 0, scale: 1, filter: 'blur(0px)' }
        }
        animate={
          isReduced
            ? { opacity: 0 }
            : { opacity: 0, x: 5, scale: 0.88, filter: `blur(${DIFF_EXIT_BLUR_PX}px)` }
        }
        transition={exitTransition}
        onAnimationComplete={() => {
          clearInlineMotionFilter(containerRef.current);
        }}
        className={BADGE_BASE_CLASS}
      >
        {exitAdd > 0 ? (
          <span data-slot="session-sidebar-edit-diff-add" className={ADD_TEXT_CLASS}>
            {`+${formatCompactDiffCount(exitAdd)}`}
          </span>
        ) : null}
        {exitDel > 0 ? (
          <span data-slot="session-sidebar-edit-diff-del" className={DEL_TEXT_CLASS}>
            {`-${formatCompactDiffCount(exitDel)}`}
          </span>
        ) : null}
      </m.span>
    );
  } else if (transition.kind === 'diff-enter') {
    if (safeAdd === 0 && safeDel === 0) return null;
    const enterSpring = resolveVelvetTransition(effectiveMode, SPRING_VELVET_CARD, {
      isWindowVisible,
    });
    const enterTransition: Transition = isReduced
      ? TRANSITION_REDUCED_FADE
      : {
          ...enterSpring,
          opacity: BLUR_FADE_IN_TRANSITION,
          filter: BLUR_FADE_IN_TRANSITION,
        };

    content = (
      <m.span
        key={`${transition.transitionKey}::enter`}
        ref={containerRef}
        data-slot="session-sidebar-edit-diff"
        data-diff-add={safeAdd}
        data-diff-del={safeDel}
        data-diff-transition="diff-enter"
        data-diff-motion="diff-enter"
        aria-label={ariaLabel}
        title={title}
        initial={
          isReduced
            ? { opacity: 0 }
            : { opacity: 0, x: 6, scale: 0.92, filter: `blur(${DIFF_ENTER_BLUR_PX}px)` }
        }
        animate={
          isReduced
            ? { opacity: 1, filter: 'none' }
            : {
                opacity: 1,
                x: 0,
                scale: 1,
                filter: 'none',
                transitionEnd: { filter: 'none', willChange: 'auto' },
              }
        }
        transition={enterTransition}
        onAnimationComplete={() => {
          clearInlineMotionFilter(containerRef.current);
        }}
        className={BADGE_BASE_CLASS}
      >
        {safeAdd > 0 ? (
          <span data-slot="session-sidebar-edit-diff-add" className={ADD_TEXT_CLASS}>
            {`+${formatCompactDiffCount(safeAdd)}`}
          </span>
        ) : null}
        {safeDel > 0 ? (
          <span data-slot="session-sidebar-edit-diff-del" className={DEL_TEXT_CLASS}>
            {`-${formatCompactDiffCount(safeDel)}`}
          </span>
        ) : null}
      </m.span>
    );
  } else {
    // diff-update：按新增/删除单侧独立比对，变化一侧同步渲染入场新值与绝对定位离场旧值幽灵节点
    if (safeAdd === 0 && safeDel === 0) return null;
    content = (
      <span
        data-slot="session-sidebar-edit-diff"
        data-diff-add={safeAdd}
        data-diff-del={safeDel}
        data-diff-transition="diff-update"
        aria-label={ariaLabel}
        title={title}
        className={BADGE_BASE_CLASS}
      >
        <DiffUpdateSideSlot
          side="add"
          prefix="+"
          prevCount={sanitizeDiffCount(transition.prevAdditions)}
          nextCount={safeAdd}
          transitionKey={transition.transitionKey}
          colorClassName={ADD_TEXT_CLASS}
          effectiveMode={effectiveMode}
          isWindowVisible={isWindowVisible}
        />
        <DiffUpdateSideSlot
          side="del"
          prefix="-"
          prevCount={sanitizeDiffCount(transition.prevDeletions)}
          nextCount={safeDel}
          transitionKey={transition.transitionKey}
          colorClassName={DEL_TEXT_CLASS}
          effectiveMode={effectiveMode}
          isWindowVisible={isWindowVisible}
        />
      </span>
    );
  }

  return (
    /* 隔离 WorkbenchShell 外层 <AnimatePresence initial={false}>，且固定唯一常量直属子 key，
     * 防止高频连续刷新跨态切换（如 diff-enter -> diff-update）时 AnimatePresence 同屏并排滞留旧节点 1 帧。 */
    <AnimatePresence initial={true}>
      <span key="sidebar-edit-diff-presence-scope" className="contents">
        {content}
      </span>
    </AnimatePresence>
  );
}

// ==============================
// 导出编辑差异微标主组件
// ==============================

/**
 * `[Renderer]` 侧边栏会话行第 2 行右侧未提交编辑净差异微标（`+N -M`，常态 0 Hook、变化态丝绒进/翻/退）。
 */
export const SidebarEditDiffBadge = React.memo(function SidebarEditDiffBadge({
  additions,
  deletions,
  transition = null,
  ariaLabel,
  title,
}: SidebarEditDiffBadgeProps) {
  if (transition) {
    return (
      <SidebarEditDiffBadgeAnimated
        additions={additions}
        deletions={deletions}
        transition={transition}
        ariaLabel={ariaLabel}
        title={title}
      />
    );
  }
  return (
    <SidebarEditDiffBadgeStatic
      additions={additions}
      deletions={deletions}
      ariaLabel={ariaLabel}
      title={title}
    />
  );
});
SidebarEditDiffBadge.displayName = 'SidebarEditDiffBadge';
