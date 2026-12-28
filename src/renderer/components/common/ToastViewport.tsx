/**
 * `[Renderer]` 全局轻量 Toast 通知队列视口（悬停暂停计时、最多同时展示 3 条，对应 `spec/0008`、`spec/0020`）。
 */

import * as React from 'react';
import { AnimatePresence, m } from 'motion/react';
import { AlertCircle, AlertTriangle, Info, X } from 'lucide-react';
import {
  clearInlineMotionFilter,
  createToastMotionPreset,
  type MotionPresencePreset,
} from '@/lib/motion';
import { ErrorMessage } from './ErrorMessage';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useUiStore, type UiToast } from '@/stores/ui.store';

// ==============================
// 导出常量与 Props 类型定义
// ==============================

/** `[Renderer]` 单条全局 Toast 通知默认自动消失时长（毫秒）。 */
export const DEFAULT_TOAST_DURATION_MS = 3600;

/** `[Renderer]` 同屏最多同时展示的 Toast 通知条数上限（超出仅保留最新若干条）。 */
export const MAX_VISIBLE_TOASTS = 3;

/**
 * `[Renderer]` {@link ToastViewport} 全局通知视口组件属性。
 */
export interface ToastViewportProps {
  /**
   * 通知条自动关闭延时（毫秒）；传入 `<= 0` 时不自动关闭，须由用户手动点击关闭。
   *
   * @defaultValue 3600
   */
  durationMs?: number;

  /** 覆盖外层固定定位视口容器的额外样式类名。 */
  className?: string;
}

// ==============================
// 私有单条 Toast 渲染项与级别样式映射
// ==============================

// 内部单条通知渲染组件 Props。
interface ToastItemProps {
  toast: UiToast;                    // 来自 ui.store 的只读通知条目
  durationMs: number;                // 自动关闭超时时长（毫秒）
  motionPreset: MotionPresencePreset; // 当前动效档位下的入/离场动效 Preset
  onDismiss: (id: string) => void;   // 关闭通知回调（关联 store.dismissToast）
}

// 各通知严重级别对应的图标、图标着色与边框样式表。
const LEVEL_STYLES: Record<
  UiToast['level'],
  {
    icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
    iconClassName: string;
    borderClassName: string;
  }
> = {
  info: {
    icon: Info,
    iconClassName: 'text-emphasis',
    borderClassName: 'border-border',
  }, // 普通提示信息
  warning: {
    icon: AlertTriangle,
    iconClassName: 'text-amber',
    borderClassName: 'border-amber-soft',
  }, // 警告提示信息
  error: {
    icon: AlertCircle,
    iconClassName: 'text-destructive',
    borderClassName: 'border-destructive/35',
  }, // 错误告警信息
};

// 单条悬浮 Toast 条目：支持鼠标悬停暂停计时、Motion 入退场过渡，并在卸载时自动清理定时器。
const ToastItem: React.FC<ToastItemProps> = React.memo(
  ({ toast, durationMs, motionPreset, onDismiss }) => {
    const { t } = useAppTranslation('common');
    const [paused, setPaused] = React.useState(false);
    const itemRef = React.useRef<HTMLDivElement | null>(null);

    React.useEffect(() => {
      if (!motionPreset.enabled) {
        clearInlineMotionFilter(itemRef.current);
      }
    }, [motionPreset.enabled]);

    React.useEffect(() => {
      if (paused || durationMs <= 0) return;
      const timer = window.setTimeout(() => {
        onDismiss(toast.id);
      }, durationMs);
      return () => {
        window.clearTimeout(timer);
      };
    }, [toast.id, durationMs, paused, onDismiss]);

    const { icon: Icon, iconClassName, borderClassName } = LEVEL_STYLES[toast.level];

    return (
      <m.div
        ref={itemRef}
        data-slot="toast-item"
        data-level={toast.level}
        role={toast.level === 'error' ? 'alert' : 'status'}
        initial={motionPreset.initial}
        animate={motionPreset.animate}
        exit={motionPreset.exit}
        transition={motionPreset.transition}
        onAnimationComplete={() => clearInlineMotionFilter(itemRef.current)}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        style={{ boxShadow: 'var(--shadow-popover)' }}
        className={cn(
          'pointer-events-auto flex max-w-[min(460px,calc(100vw-32px))] items-center gap-2 rounded-xl border bg-card/98 px-3 py-2 text-[12.5px] leading-snug text-foreground',
          borderClassName,
        )}
      >
        <Icon className={cn('size-4 shrink-0', iconClassName)} strokeWidth={1.75} />
        <span className="min-w-0 flex-1 break-words">
          {toast.level === 'error' || toast.level === 'warning' ? (
            <ErrorMessage error={toast.message} />
          ) : toast.message}
        </span>
        {toast.action ? (
          <button
            type="button"
            data-slot="toast-action-btn"
            onClick={() => {
              toast.action?.onClick();
              onDismiss(toast.id);
            }}
            className="shrink-0 cursor-pointer rounded-md bg-emphasis/10 px-2 py-0.5 text-[11.5px] font-medium text-emphasis tx-fast select-none hover:bg-emphasis/18"
          >
            {toast.action.label}
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => onDismiss(toast.id)}
          aria-label={t('toast.dismiss')}
          title={t('toast.dismiss')}
          className="flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
        >
          <X className="size-3.5" strokeWidth={1.75} />
        </button>
      </m.div>
    );
  },
);
ToastItem.displayName = 'ToastItem';

// ==============================
// 导出全局通知队列视口组件
// ==============================

/**
 * `[Renderer]` 幽篁桌面端全局悬浮通知队列视口（层叠级别 `Z-50`）。
 *
 * @remarks
 * 直接订阅 `useUiStore` 的 `toasts` 与 `dismissToast` 维护通知渲染：
 * - 固定停靠在窗口顶部水平居中位置（`top-3 left-1/2 -translate-x-1/2`、`z-[var(--z-toast)]`），
 *   避开底部对话输入栏与右侧辅助区操作按钮；
 * - 最多同时显示最近 {@link MAX_VISIBLE_TOASTS}（3）条通知，支持鼠标悬停暂停自动关闭与手动点击消除；
 * - 外层区域声明 `role="region"` 与 `aria-live="polite"`，其中 `error` 级条目使用 `role="alert"` 优先播报。
 *
 * @defaultValue `durationMs = 3600`
 *
 * @example
 * ```tsx
 * // 挂载于 WorkbenchShell 全局根布局中，配合 useUiStore().pushToast(...) 触发通知
 * <ToastViewport />
 * ```
 */
export const ToastViewport: React.FC<ToastViewportProps> = ({
  durationMs = DEFAULT_TOAST_DURATION_MS,
  className,
}) => {
  const { t } = useAppTranslation('common');
  const toasts = useUiStore((s) => s.toasts);
  const dismissToast = useUiStore((s) => s.dismissToast);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);

  const visibleToasts = React.useMemo(
    () => toasts.slice(-MAX_VISIBLE_TOASTS),
    [toasts],
  );

  const motionPreset = React.useMemo(
    () => createToastMotionPreset(resolvedMotionMode, isWindowVisible),
    [resolvedMotionMode, isWindowVisible],
  );

  return (
    <div
      data-slot="toast-viewport"
      role="region"
      aria-label={t('toast.regionAria')}
      aria-live="polite"
      className={cn(
        'pointer-events-none fixed top-3 left-1/2 -translate-x-1/2 z-[var(--z-toast)] flex flex-col items-center gap-2',
        className,
      )}
    >
      <AnimatePresence initial={false}>
        {visibleToasts.map((toast) => (
          <ToastItem
            key={toast.id}
            toast={toast}
            durationMs={durationMs}
            motionPreset={motionPreset}
            onDismiss={dismissToast}
          />
        ))}
      </AnimatePresence>
    </div>
  );
};
ToastViewport.displayName = 'ToastViewport';
