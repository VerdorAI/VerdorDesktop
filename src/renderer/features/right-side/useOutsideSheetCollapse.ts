/**
 * `[Renderer]` 右侧覆盖式详情 Sheet 的外部点击自动收起 Hook 与纯事件判定函数。
 *
 * @remarks
 * 对应设计与规范见 `design/0008`、`spec/0008` 与 `BUG 0137`；通过文档捕获阶段监听 `mousedown`，
 * 配合豁免选择器白名单与遮罩层协调，防止点击浮层时误关 Sheet 或关闭时事件穿透底层工作区。
 */

import * as React from 'react';
import {
  OUTSIDE_COLLAPSE_EXEMPT_SELECTORS,
  isOutsideCollapseExemptTarget,
} from './rightSideHelpers';

export { OUTSIDE_COLLAPSE_EXEMPT_SELECTORS, isOutsideCollapseExemptTarget };

// ==============================
// 导出 Hook 配置接口
// ==============================

/**
 * {@link useOutsideSheetCollapse} Hook 的配置选项。
 */
export interface UseOutsideSheetCollapseOptions {
  /** 指向右侧卡片根 DOM 元素（`<aside>`）的 Ref 引用。 */
  readonly cardRef: React.RefObject<HTMLElement | null>;

  /** 当前卡片的详情 Sheet 浮层是否处于展开状态。 */
  readonly sheetOpen: boolean;

  /**
   * 发生符合条件的卡片外部 `mousedown` 时触发的收起回调。
   * 内部通过 `useRef` 同步最新引用，调用方无需强制稳定其引用即可安全响应最新状态。
   */
  readonly onCollapse: () => void;

  /**
   * 是否禁用外部点击自动收起逻辑（例如移动 Web `< 768px` 全屏 Sheet 模式下应置为 `true`）。
   *
   * @defaultValue false
   */
  readonly disabled?: boolean;
}

// ==============================
// 导出纯事件判定函数（便于无 DOM 单测与复核）
// ==============================

/**
 * 处理右侧覆盖式 Sheet 展开期间文档捕获阶段的 `mousedown` 事件。
 *
 * @internal
 */
export function handleOutsideSheetMouseDown(
  event: Pick<MouseEvent, 'target' | 'preventDefault' | 'stopPropagation'>,
  cardEl: Pick<HTMLElement, 'contains'> | null,
  onCollapse: () => void,
): 'inside' | 'backdrop' | 'exempt' | 'collapsed' {
  const target = event.target;

  if (cardEl && target && typeof cardEl.contains === 'function') {
    try {
      if (cardEl.contains(target as Node)) {
        return 'inside';
      }
    } catch {
      // 非 DOM Node 目标（如测试替身）跳过 contains 检查，交由选择器判断
    }
  }

  // 覆盖式 Sheet 遮罩层自身完整承接 pointerdown/mousedown/click 拦截并关闭 Sheet，
  // 此处不抢跑提前卸载遮罩，避免后续 mouseup/click 穿透至底层工作区（BUG 0137）。
  const targetEl = target as { closest?: (selector: string) => unknown } | null;
  if (typeof targetEl?.closest === 'function' && targetEl.closest('[data-slot="right-sheet-backdrop"]')) {
    return 'backdrop';
  }

  if (isOutsideCollapseExemptTarget(target)) {
    return 'exempt';
  }

  // 无遮罩兜底路径下同样阻断事件传播与默认聚焦，防止点击穿透触发底层控件（BUG 0137）。
  event.preventDefault();
  event.stopPropagation();
  onCollapse();
  return 'collapsed';
}

// ==============================
// 导出 Custom Hook
// ==============================

/**
 * `[Renderer]` 监听文档级 `mousedown` 事件以在点击右侧卡片外部时自动收起详情 Sheet。
 *
 * @remarks
 * - 使用捕获阶段（`capture: true`）绑定 `document` 的 `mousedown` 事件，确保在内部元素阻止冒泡前可靠拦截；
 * - 当 `sheetOpen` 为 `false`、`disabled` 为 `true` 或运行于非浏览器 SSR 环境时不会注册监听器；
 * - 若点击落点位于 `cardRef.current` 内部、命中覆盖式 Sheet 遮罩层（`[data-slot="right-sheet-backdrop"]`）
 *   或命中 {@link OUTSIDE_COLLAPSE_EXEMPT_SELECTORS} 白名单区域，则会安全放行而不重复抢跑收起；
 * - 组件卸载或依赖项变化时自动执行 `removeEventListener` 清理，兼容 React StrictMode 双次挂载。
 *
 * @param options - 外部点击收起配置项
 */
export function useOutsideSheetCollapse({
  cardRef,
  sheetOpen,
  onCollapse,
  disabled = false,
}: UseOutsideSheetCollapseOptions): void {
  const onCollapseRef = React.useRef(onCollapse);

  React.useEffect(() => {
    onCollapseRef.current = onCollapse;
  }, [onCollapse]);

  React.useEffect(() => {
    if (!sheetOpen || disabled || typeof document === 'undefined') {
      return;
    }

    const handleMouseDown = (event: MouseEvent) => {
      handleOutsideSheetMouseDown(event, cardRef.current, () => onCollapseRef.current());
    };

    document.addEventListener('mousedown', handleMouseDown, true);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown, true);
    };
  }, [cardRef, sheetOpen, disabled]);
}
