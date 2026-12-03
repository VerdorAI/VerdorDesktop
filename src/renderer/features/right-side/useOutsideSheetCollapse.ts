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
// 导出 Custom Hook
// ==============================

/**
 * `[Renderer]` 监听文档级 `mousedown` 事件以在点击右侧卡片外部时自动收起详情 Sheet。
 *
 * @remarks
 * - 使用捕获阶段（`capture: true`）绑定 `document` 的 `mousedown` 事件，确保在内部元素阻止冒泡前可靠拦截；
 * - 当 `sheetOpen` 为 `false`、`disabled` 为 `true` 或运行于非浏览器 SSR 环境时不会注册监听器；
 * - 若点击落点位于 `cardRef.current` 内部或命中 {@link OUTSIDE_COLLAPSE_EXEMPT_SELECTORS}
 *   白名单区域（拖拽手柄、跨栏 Diff/文件触发器、命令面板、弹窗、菜单、Popover、HoverCard、Base UI Portal 或 Toast），
 *   则会豁免本次点击而不触发 `onCollapse`；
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
      const cardEl = cardRef.current;
      const target = event.target;

      if (cardEl && target instanceof Node && cardEl.contains(target)) {
        return;
      }

      if (isOutsideCollapseExemptTarget(target)) {
        return;
      }

      onCollapseRef.current();
    };

    document.addEventListener('mousedown', handleMouseDown, true);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown, true);
    };
  }, [cardRef, sheetOpen, disabled]);
}
