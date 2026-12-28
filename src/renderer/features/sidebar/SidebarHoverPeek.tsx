/**
 * `[Renderer]` 主侧栏折叠后的左缘悬停预览抽屉容器（精确指针 `10px` 触发热区 + 浮层锁定保护，对应 `design/0007`）。
 */

import * as React from 'react';
import { floatingShellVariants } from '@/components/ui/floating-panel';
import { cn } from '@/lib/utils';
import { ACTIVITY_BAR_WIDTH, useUiStore } from '@/stores/ui.store';
import { SidebarPanel } from './SidebarPanel';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link SidebarHoverPeek} 组件属性。
 */
export interface SidebarHoverPeekProps {
  /** 是否启用左缘悬停预览功能（通常仅在桌面端且主侧栏已折叠时为 `true`）。 */
  enabled: boolean;

  /** 点击浮动侧栏顶部的固定按钮时调用，用于恢复常驻展开模式。 */
  onPinSidebar: () => void;

  /** 完成导航跳转后的可选清理通知回调。 */
  onNavigateDone?: () => void;

  /**
   * 可选自定义悬浮预览内容渲染器（缺省回退渲染默认 {@link SidebarPanel}）。
   */
  renderContent?: (props: {
    onPinSidebar: () => void;
    onOverlayLockChange: (locked: boolean) => void;
  }) => React.ReactNode;
}

// ==============================
// 私有时间常量与媒体查询 Hook
// ==============================

const PEEK_ENTER_DELAY_MS = 120; // 指针悬停左缘热区后的滑入防抖延迟（毫秒）
const PEEK_LEAVE_GRACE_MS = 220; // 指针移出热区与抽屉后的滑出宽限延迟（毫秒）

// 检测当前指针设备是否支持精确悬停（非纯触屏设备），并在系统媒体查询变化时自动更新与注销监听
function useSupportsFineHover(): boolean {
  const [supports, setSupports] = React.useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return true;
    }
    return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  });

  React.useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia('(hover: hover) and (pointer: fine)');
    const update = () => setSupports(mql.matches);
    update();
    mql.addEventListener?.('change', update);
    return () => {
      mql.removeEventListener?.('change', update);
    };
  }, []);

  return supports;
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 桌面侧栏折叠态下的左缘悬停滑出预览面板容器。
 *
 * @remarks
 * 交互时序与状态契约（依赖 {@link useUiStore} 的 `sidebarPeekOpen` 状态）：
 * - **热区触发**：仅在 `enabled === true` 且命中 `(hover: hover) and (pointer: fine)` 桌面精确指针设备时，
 *   于窗口最左侧挂载 `10px`（`w-2.5`）透明热区；
 * - **防抖与宽限**：指针进入 `120ms` 后展开悬浮预览抽屉，移出后等待 `220ms` 自动收起；
 * - **浮层锁死保护**：当内部 {@link SidebarPanel} 存在右键菜单、弹窗或节点切换菜单开启（`overlayLocked === true`）时，
 *   挂起离开收起逻辑并在解锁后根据鼠标是否在区域内决定是否恢复延迟收起；
 * - **键盘关闭与资源清理**：支持未锁定时按 `Escape` 收起预览；禁用、切换断点或组件卸载时强制清理进入/离开定时器。
 *
 * @param props - 组件属性 {@link SidebarHoverPeekProps}
 * @returns 热区与悬浮侧栏容器；在禁用或触屏环境下返回 `null`
 */
export const SidebarHoverPeek: React.FC<SidebarHoverPeekProps> = ({
  enabled,
  onPinSidebar,
  onNavigateDone,
  renderContent,
}) => {
  const supportsFineHover = useSupportsFineHover();
  const sidebarPeekOpen = useUiStore((s) => s.sidebarPeekOpen);
  const setSidebarPeekOpen = useUiStore((s) => s.setSidebarPeekOpen);
  const sidebarWidth = useUiStore((s) => s.sidebarWidth);

  const fullMotion = useUiStore((s) => s.resolvedMotionMode === 'full');
  const [overlayLocked, setOverlayLocked] = React.useState(false);
  const isVisible = enabled && supportsFineHover && (sidebarPeekOpen || overlayLocked);
  const [retainPanel, setRetainPanel] = React.useState(false);
  const drawerRef = React.useRef<HTMLDivElement>(null);

  // 首次挂载由 @starting-style 入场；关闭时仅等待面板自身的 CSS 过渡，重开则取消回收。
  React.useLayoutEffect(() => {
    if (isVisible) {
      setRetainPanel(true);
      return;
    }
    const transitions = drawerRef.current?.firstElementChild?.getAnimations?.() ?? [];
    if (!transitions.length) {
      setRetainPanel(false);
      return;
    }
    let cancelled = false;
    void Promise.allSettled(transitions.map((animation) => animation.finished)).then(() => {
      if (!cancelled) setRetainPanel(false);
    });
    return () => { cancelled = true; };
  }, [isVisible]);

  const overlayLockedRef = React.useRef(false);
  const pointerInsideRef = React.useRef(false);
  const enterTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const leaveTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = React.useCallback(() => {
    if (enterTimerRef.current !== null) {
      clearTimeout(enterTimerRef.current);
      enterTimerRef.current = null;
    }
    if (leaveTimerRef.current !== null) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  }, []);

  const scheduleLeave = React.useCallback(() => {
    if (overlayLockedRef.current) return;
    if (leaveTimerRef.current !== null) {
      clearTimeout(leaveTimerRef.current);
    }
    leaveTimerRef.current = setTimeout(() => {
      leaveTimerRef.current = null;
      if (!overlayLockedRef.current && !pointerInsideRef.current) {
        setSidebarPeekOpen(false);
      }
    }, PEEK_LEAVE_GRACE_MS);
  }, [setSidebarPeekOpen]);

  const handleOverlayLockChange = React.useCallback(
    (locked: boolean) => {
      overlayLockedRef.current = locked;
      setOverlayLocked(locked);
      if (locked) {
        if (leaveTimerRef.current !== null) {
          clearTimeout(leaveTimerRef.current);
          leaveTimerRef.current = null;
        }
      } else if (!pointerInsideRef.current && useUiStore.getState().sidebarPeekOpen) {
        scheduleLeave();
      }
    },
    [scheduleLeave],
  );

  // 当悬停预览被禁用或不再满足精确指针设备条件时，立即清除定时器并复位预览状态
  React.useEffect(() => {
    if (!enabled || !supportsFineHover) {
      clearTimers();
      overlayLockedRef.current = false;
      pointerInsideRef.current = false;
      setOverlayLocked(false);
      if (useUiStore.getState().sidebarPeekOpen) {
        setSidebarPeekOpen(false);
      }
    }
  }, [clearTimers, enabled, setSidebarPeekOpen, supportsFineHover]);

  React.useEffect(() => {
    return () => {
      clearTimers();
    };
  }, [clearTimers]);

  // 未处于浮层锁定时支持按 Escape 立即关闭悬浮预览抽屉
  React.useEffect(() => {
    if (!enabled || !sidebarPeekOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !overlayLockedRef.current) {
        setSidebarPeekOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [enabled, setSidebarPeekOpen, sidebarPeekOpen]);

  const handleHotspotEnter = React.useCallback(() => {
    if (!enabled || !supportsFineHover) return;
    pointerInsideRef.current = true;
    if (leaveTimerRef.current !== null) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
    if (useUiStore.getState().sidebarPeekOpen) return;
    if (enterTimerRef.current !== null) {
      clearTimeout(enterTimerRef.current);
    }
    enterTimerRef.current = setTimeout(() => {
      enterTimerRef.current = null;
      setSidebarPeekOpen(true);
    }, PEEK_ENTER_DELAY_MS);
  }, [enabled, setSidebarPeekOpen, supportsFineHover]);

  const handleHotspotLeave = React.useCallback(() => {
    pointerInsideRef.current = false;
    if (enterTimerRef.current !== null) {
      clearTimeout(enterTimerRef.current);
      enterTimerRef.current = null;
    }
    if (useUiStore.getState().sidebarPeekOpen && !overlayLockedRef.current) {
      scheduleLeave();
    }
  }, [scheduleLeave]);

  const handleDrawerEnter = React.useCallback(() => {
    pointerInsideRef.current = true;
    if (leaveTimerRef.current !== null) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  }, []);

  const handleDrawerLeave = React.useCallback(() => {
    pointerInsideRef.current = false;
    if (enterTimerRef.current !== null) {
      clearTimeout(enterTimerRef.current);
      enterTimerRef.current = null;
    }
    if (!overlayLockedRef.current) {
      scheduleLeave();
    }
  }, [scheduleLeave]);

  const handlePin = React.useCallback(() => {
    clearTimers();
    setSidebarPeekOpen(false);
    onPinSidebar();
  }, [clearTimers, onPinSidebar, setSidebarPeekOpen]);

  const handleNavigateDone = React.useCallback(() => {
    clearTimers();
    setSidebarPeekOpen(false);
    onNavigateDone?.();
  }, [clearTimers, onNavigateDone, setSidebarPeekOpen]);

  if (!enabled || !supportsFineHover) {
    return null;
  }

  const slide = fullMotion ? 'starting:transform-[translateX(-115%)]' : '';
  const slideOut = fullMotion ? 'transform-[translateX(-115%)]' : '';

  return (
    <>
      <div
        data-slot="sidebar-peek-hotspot"
        onMouseEnter={handleHotspotEnter}
        onMouseLeave={handleHotspotLeave}
        className="fixed inset-y-0 z-[var(--z-side-float)] w-2.5"
        style={{ left: ACTIVITY_BAR_WIDTH }}
        aria-hidden="true"
      />

      <div
        ref={drawerRef}
        data-slot="sidebar-hover-peek"
        data-open={isVisible ? 'true' : 'false'}
        inert={!isVisible}
        className="pointer-events-none fixed inset-y-0 right-0 z-[var(--z-side-float)] transform-gpu"
        style={{ left: ACTIVITY_BAR_WIDTH }}
        onMouseEnter={handleDrawerEnter}
        onMouseLeave={handleDrawerLeave}
      >
        {(isVisible || retainPanel) &&
          (renderContent ? (
            <div
              data-slot="sidebar-peek-custom-card"
              style={{ width: sidebarWidth }}
              className={cn(
                floatingShellVariants({ surface: 'sidebar' }),
                'fixed top-2.5 left-2.5 bottom-2.5 z-[var(--z-side-float)] flex flex-col overflow-hidden bg-sidebar text-sidebar-foreground tx-panel',
                isVisible
                  ? `starting:opacity-0 pointer-events-auto ${slide}`
                  : `opacity-0 pointer-events-none ${slideOut}`,
              )}
            >
              {renderContent({
                onPinSidebar: handlePin,
                onOverlayLockChange: handleOverlayLockChange,
              })}
            </div>
          ) : (
            <SidebarPanel
              floating
              isPeek
              onPinSidebar={handlePin}
              onNavigateDone={handleNavigateDone}
              onOverlayLockChange={handleOverlayLockChange}
              className={
                isVisible
                  ? `starting:opacity-0 pointer-events-auto ${slide}`
                  : `opacity-0 pointer-events-none ${slideOut}`
              }
            />
          ))}
      </div>
    </>
  );
};
SidebarHoverPeek.displayName = 'SidebarHoverPeek';
