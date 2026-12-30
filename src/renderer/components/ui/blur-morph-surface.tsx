/**
 * `[Renderer]` 同容器原地交叉高斯模糊与平滑高度自适应通用 UI 原语（`design/0011` · `spec/0008` · `spec/0020` · `plan/0107`）。
 *
 * @remarks
 * - **React 19 提交前同步采样（零每帧开销）**：内部封装极薄类组件 `PreCommitMorphBoundary`，
 *   利用 React 唯一在 DOM Mutation 前一刻同步执行的 `getSnapshotBeforeUpdate`，**仅在 `morphKey` 真实变化时**
 *   采样上一帧真实 DOM 净化克隆与目标外壳真实高度（常态 1s 跳钟、悬停、首挂与 SSR 保持 0 克隆开销）；
 * - **克隆安全净化**：退场叠层剥离全部 `data-slot` / `data-board-key` / 实体 ID 属性并加 `aria-hidden` + `inert`，
 *   剥离 `[id]` 时严格排除 SVG `<defs>` 内部渐变/蒙版节点，防止多色品牌 SVG 在 `155ms` 退场期内变黑块；
 * - **防回写铁壁清理（`BUG 0207` 同源防线）**：平滑高度基于 `motion/react` `animate` + {@link SPRING_VELVET_CARD}，
 *   中止、交互让权（`cancelHeight` / `cancelHeightSeq`）、卸载或切入 `'off'` 时统一走
 *   `controls.cancel() + releaseElement(el) + frame.postRender` 清零内联样式，兼容 `<StrictMode>` 双挂且零残留。
 */

import * as React from 'react';
import { animate, frame, releaseElement } from 'motion/react';
import {
  SPRING_VELVET_CARD,
  createBoardCrossBlurKeyframes,
  resolveEffectiveMotionMode,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 私有常量与样式清理辅助
// ==============================

const STRIPPED_CLONE_ATTRS = [
  'data-slot',
  'data-board-key',
  'data-board-slot',
  'data-board-surface',
  'data-board-sync-layer',
  'data-board-sync-pending',
  'data-board-toggle',
  'data-board-header',
  'data-no-sort-drag',
  'data-approval-id',
  'data-subsession-id',
  'data-external-subagent-id',
  'data-task-id',
  'data-item-id',
  'data-artifact-id',
] as const;

let nextHeightRunId = 0;

interface MorphSnapshot {
  readonly outgoingClone: HTMLElement | null;
  readonly prevHeight: number | null;
}

interface HeightAnimationControls {
  cancel?: () => void;
  stop?: () => void;
  finished?: Promise<unknown>;
}

function readEffectiveMotionMode() {
  const { resolvedMotionMode, isWindowVisible } = useUiStore.getState();
  return resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
}

function clearInlineMorphStyles(el: HTMLElement | null | undefined): void {
  if (!el) return;
  el.style.removeProperty('filter');
  el.style.removeProperty('opacity');
  el.style.removeProperty('transform');
  el.style.removeProperty('will-change');
}

function clearInlineHeightStyles(el: HTMLElement | null | undefined, runId?: string): void {
  if (!el) return;
  if (runId && el.dataset.morphHeightRunId && el.dataset.morphHeightRunId !== runId) {
    return;
  }
  el.style.removeProperty('height');
  el.style.removeProperty('overflow');
  delete el.dataset.morphHeightRunId;
}

// ==============================
// 导出属性契约与克隆净化辅助
// ==============================

/**
 * 净化离场快照克隆：剥离测试/交互选择器与非 SVG `id`，保留 SVG `<defs>` 内部引用防渐变断裂变黑。
 */
export function sanitizeMorphClone(sourceEl: HTMLElement): HTMLElement {
  const clone = sourceEl.cloneNode(true) as HTMLElement;
  clone.classList.add('board-blur-morph-outgoing');
  clone.setAttribute('aria-hidden', 'true');
  (clone as HTMLElement & { inert?: boolean }).inert = true;

  const stripElement = (el: Element) => {
    for (const attr of STRIPPED_CLONE_ATTRS) {
      if (el.hasAttribute(attr)) {
        el.removeAttribute(attr);
      }
    }
    if (el.hasAttribute('id') && el.closest('svg') === null) {
      el.removeAttribute('id');
    }
    if (typeof HTMLElement !== 'undefined' && el instanceof HTMLElement) {
      el.tabIndex = -1;
    } else if ('tabIndex' in el) {
      (el as HTMLElement).tabIndex = -1;
    }
  };

  stripElement(clone);
  clone.querySelectorAll('*').forEach(stripElement);
  return clone;
}

/**
 * {@link BlurMorphSurface} 组件属性。
 */
export interface BlurMorphSurfaceProps {
  /**
   * 仅当同一实例内 `morphKey` 发生真实变更且 `enabled !== false` 时，触发交叉高斯模糊与平滑高度过渡。
   * 缺省或为 `undefined` 时完全静默直出，零动画与 DOM 克隆开销。
   */
  readonly morphKey?: string;
  /** 是否启用动效（如折叠关闭态传 `false` 跳过克隆与模糊），默认 `true`。 */
  readonly enabled?: boolean;
  /** 可选需要随内容变更平滑过渡高度的外壳容器引用（例如卡片外框或内层 `overflow-hidden` 容器）。 */
  readonly heightTargetRef?: React.RefObject<HTMLElement | null>;
  /** 正在拖拽调宽或用户直接操控高度时传 `true`，立即取消在途卡高弹簧让权。 */
  readonly cancelHeight?: boolean;
  /** 单调递增的外部取消序号（例如点击卡片头手动折叠时递增），立即释放高度锁让权给 `VelvetCollapse`。 */
  readonly cancelHeightSeq?: number;
  /** 是否为主内容节点标记 `data-board-sync-layer` 响应慢网轻柔同步态，默认 `true`。 */
  readonly markSyncLayer?: boolean;
  /** 追加至外层舞台容器（`.board-blur-morph-stage`）的类名。 */
  readonly className?: string;
  /** 追加至内部主内容层的类名。 */
  readonly contentClassName?: string;
  /** 受包裹的动态内容。 */
  readonly children: React.ReactNode;
}

// ==============================
// 私有提交前采样类边界（React 19 getSnapshotBeforeUpdate）
// ==============================

class PreCommitMorphBoundary extends React.Component<BlurMorphSurfaceProps> {
  private readonly stageRef = React.createRef<HTMLDivElement>();
  private readonly contentRef = React.createRef<HTMLDivElement>();
  private outgoingClone: HTMLElement | null = null;
  private outgoingAnim: Animation | null = null;
  private incomingAnim: Animation | null = null;
  private heightControls: HeightAnimationControls | null = null;
  private activeHeightEl: HTMLElement | null = null;
  private activeHeightRunId = '';
  private offUnsubscribe: (() => void) | null = null;

  private cleanupStoreSubscription(): void {
    this.offUnsubscribe?.();
    this.offUnsubscribe = null;
  }

  private cleanupBlurAnimations(): void {
    try {
      this.outgoingAnim?.cancel();
    } catch {
      // 忽略单测或已结束 WAAPI 对象异常
    }
    this.outgoingAnim = null;

    try {
      this.incomingAnim?.cancel();
    } catch {
      // 忽略单测或已结束 WAAPI 对象异常
    }
    this.incomingAnim = null;

    if (this.outgoingClone) {
      this.outgoingClone.remove();
      this.outgoingClone = null;
    }
    const stage = this.stageRef.current;
    if (stage) {
      stage.querySelectorAll('.board-blur-morph-outgoing').forEach((node) => node.remove());
    }
    clearInlineMorphStyles(this.contentRef.current);
  }

  private abortHeightAnimation(): void {
    const controls = this.heightControls;
    const el = this.activeHeightEl;
    const runId = this.activeHeightRunId;
    this.heightControls = null;
    this.activeHeightEl = null;
    this.activeHeightRunId = '';

    if (controls) {
      try {
        if (typeof controls.cancel === 'function') {
          controls.cancel();
        } else {
          controls.stop?.();
        }
      } catch {
        // 忽略底层动画已回收异常
      }
    }
    if (el) {
      try {
        if (typeof releaseElement === 'function') {
          releaseElement(el);
        }
      } catch {
        // 单测环境安全降级
      }
      clearInlineHeightStyles(el, runId);
      if (typeof frame?.postRender === 'function') {
        frame.postRender(() => {
          if (!el.dataset.morphHeightRunId) {
            el.style.removeProperty('height');
            el.style.removeProperty('overflow');
          }
        });
      }
    }
  }

  private cleanupAll(): void {
    this.cleanupStoreSubscription();
    this.cleanupBlurAnimations();
    this.abortHeightAnimation();
  }

  private ensureOffModeSubscription(): void {
    if (this.offUnsubscribe || typeof useUiStore.subscribe !== 'function') return;
    this.offUnsubscribe = useUiStore.subscribe((state) => {
      if (resolveEffectiveMotionMode(state.resolvedMotionMode, state.isWindowVisible) === 'off') {
        this.cleanupAll();
      }
    });
  }

  override getSnapshotBeforeUpdate(prevProps: BlurMorphSurfaceProps): MorphSnapshot | null {
    // 要求更新前后两帧均为展开启用态，防止折叠态切会话自动展开时误克隆隐藏旧 DOM 并与 VelvetCollapse 双引擎抢高（P1-5）。
    const enabled = this.props.enabled !== false && prevProps.enabled !== false;
    if (
      !enabled ||
      !prevProps.morphKey ||
      !this.props.morphKey ||
      prevProps.morphKey === this.props.morphKey
    ) {
      return null;
    }

    const effectiveMode = readEffectiveMotionMode();
    if (effectiveMode === 'off') {
      return null;
    }

    const contentEl = this.contentRef.current;
    if (!contentEl) {
      return null;
    }

    // 在 React 改写 DOM 前一微秒，先捕获外壳实时高度与主内容真实盒高，避免高卡切矮卡第 0 帧被截断（P0-2）。
    let prevHeight: number | null = null;
    const heightEl = !this.props.cancelHeight ? this.props.heightTargetRef?.current ?? null : null;
    if (heightEl && typeof heightEl.getBoundingClientRect === 'function') {
      const measured = heightEl.getBoundingClientRect().height;
      if (Number.isFinite(measured) && measured > 0) {
        prevHeight = measured;
      }
    }

    const contentHeight =
      typeof contentEl.getBoundingClientRect === 'function'
        ? contentEl.getBoundingClientRect().height
        : 0;
    const outgoingClone =
      typeof contentEl.animate === 'function' ? sanitizeMorphClone(contentEl) : null;
    if (outgoingClone && Number.isFinite(contentHeight) && contentHeight > 0) {
      outgoingClone.style.height = `${contentHeight.toFixed(1)}px`;
    }
    return { outgoingClone, prevHeight };
  }

  override componentDidUpdate(
    prevProps: BlurMorphSurfaceProps,
    _prevState: Record<string, never>,
    snapshot: MorphSnapshot | null,
  ): void {
    if (
      (this.props.cancelHeight && !prevProps.cancelHeight) ||
      this.props.cancelHeightSeq !== prevProps.cancelHeightSeq
    ) {
      this.abortHeightAnimation();
    }

    if (!snapshot) return;

    this.cleanupAll();

    const effectiveMode = readEffectiveMotionMode();
    const keyframes = createBoardCrossBlurKeyframes(effectiveMode);
    if (!keyframes) return;

    const stageEl = this.stageRef.current;
    const contentEl = this.contentRef.current;
    if (!stageEl || !contentEl) return;

    let anyRunning = false;

    // 1. 外壳平滑高度过渡（仅 full 档且高度差 >= 1px，终帧严格释放 height / overflow）
    const heightEl = !this.props.cancelHeight ? this.props.heightTargetRef?.current ?? null : null;
    if (
      effectiveMode === 'full' &&
      heightEl &&
      snapshot.prevHeight !== null &&
      typeof heightEl.getBoundingClientRect === 'function'
    ) {
      const nextHeight = heightEl.getBoundingClientRect().height;
      if (
        Number.isFinite(nextHeight) &&
        nextHeight > 0 &&
        Math.abs(nextHeight - snapshot.prevHeight) >= 1
      ) {
        const runId = String(++nextHeightRunId);
        this.activeHeightEl = heightEl;
        this.activeHeightRunId = runId;
        heightEl.dataset.morphHeightRunId = runId;
        heightEl.style.overflow = 'hidden';
        try {
          const controls = animate(
            heightEl,
            { height: [`${snapshot.prevHeight.toFixed(1)}px`, `${nextHeight.toFixed(1)}px`] },
            SPRING_VELVET_CARD,
          ) as unknown as HeightAnimationControls;
          this.heightControls = controls;
          anyRunning = true;
          const finishHeight = () => {
            if (this.activeHeightRunId !== runId) return;
            this.heightControls = null;
            this.activeHeightEl = null;
            this.activeHeightRunId = '';
            try {
              if (typeof releaseElement === 'function') {
                releaseElement(heightEl);
              }
            } catch {
              // 忽略单测环境
            }
            clearInlineHeightStyles(heightEl, runId);
            if (!this.outgoingAnim && !this.incomingAnim) {
              this.cleanupStoreSubscription();
            }
          };
          if (controls.finished && typeof controls.finished.then === 'function') {
            void controls.finished.then(finishHeight, finishHeight);
          } else {
            finishHeight();
          }
        } catch {
          clearInlineHeightStyles(heightEl, runId);
          this.activeHeightEl = null;
          this.activeHeightRunId = '';
        }
      }
    }

    // 2. 双层 WAAPI 交叉高斯模糊（旧克隆虚隐卸载 ∥ 新内容真身聚焦显影）
    if (typeof contentEl.animate === 'function') {
      if (snapshot.outgoingClone) {
        const clone = snapshot.outgoingClone;
        this.outgoingClone = clone;
        stageEl.appendChild(clone);
        const outAnim = clone.animate(keyframes.outgoingKeyframes, {
          duration: keyframes.outgoingDurationMs,
          easing: keyframes.easing,
          fill: 'forwards',
        });
        this.outgoingAnim = outAnim;
        anyRunning = true;
        const clearOutgoing = () => {
          if (this.outgoingClone === clone) {
            this.outgoingClone = null;
          }
          if (this.outgoingAnim === outAnim) {
            this.outgoingAnim = null;
          }
          clone.remove();
          if (!this.incomingAnim && !this.heightControls) {
            this.cleanupStoreSubscription();
          }
        };
        if (outAnim.finished && typeof outAnim.finished.then === 'function') {
          void outAnim.finished.then(clearOutgoing, clearOutgoing);
        } else {
          outAnim.onfinish = clearOutgoing;
          outAnim.oncancel = clearOutgoing;
        }
      }

      const inAnim = contentEl.animate(keyframes.incomingKeyframes, {
        duration: keyframes.incomingDurationMs,
        easing: keyframes.easing,
      });
      this.incomingAnim = inAnim;
      anyRunning = true;
      const clearIncoming = () => {
        if (this.incomingAnim === inAnim) {
          this.incomingAnim = null;
        }
        clearInlineMorphStyles(contentEl);
        if (!this.outgoingAnim && !this.heightControls) {
          this.cleanupStoreSubscription();
        }
      };
      if (inAnim.finished && typeof inAnim.finished.then === 'function') {
        void inAnim.finished.then(clearIncoming, clearIncoming);
      } else {
        inAnim.onfinish = clearIncoming;
        inAnim.oncancel = clearIncoming;
      }
    }

    if (anyRunning) {
      this.ensureOffModeSubscription();
    }
  }

  override componentWillUnmount(): void {
    this.cleanupAll();
  }

  override render(): React.ReactNode {
    const { className, contentClassName, markSyncLayer = true, children } = this.props;
    return (
      <div ref={this.stageRef} className={cn('board-blur-morph-stage', className)}>
        <div
          ref={this.contentRef}
          data-board-sync-layer={markSyncLayer ? '' : undefined}
          className={cn('min-w-0', contentClassName)}
        >
          {children}
        </div>
      </div>
    );
  }
}

// ==============================
// 导出通用交叉高斯模糊表面组件
// ==============================

/**
 * `[Renderer]` 同容器原地交叉高斯模糊与平滑高度自适应组件。
 */
export const BlurMorphSurface: React.FC<BlurMorphSurfaceProps> = React.memo(
  function BlurMorphSurface(props) {
    return <PreCommitMorphBoundary {...props} />;
  },
);
