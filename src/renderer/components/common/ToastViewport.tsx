/**
 * `[Renderer]` 全局统一 Toast 通知队列视口（素笺叠笺 Paper Slip Stack · `L-Above` 左下浮底栏上，对应 `design/0099`、`spec/0007`、`spec/0008`、`spec/0015`、`spec/0020`）。
 *
 * @remarks
 * - **唯一同步真源**：直接订阅 `useUiStore.toasts`（不走 `@base-ui/react/toast` 的 `Toast.Portal` / `role="dialog"`，
 *   确保 Node SSR `renderToStaticMarkup`、首帧同步推入与 `SettingsModal` / `ArchiveProvider` 快捷键守卫 100% 兼容）；
 * - **方向 A 素笺叠笺**：不透明纸墨光学卡片（`bg-popover`）、零左侧竖脊、5 级语义（含固定完成绿 `success` 与旋转 `loading`）、
 *   最多同屏 3 层叠笺（背面藏字并按前景高度钳制防高卡戳出、带缩放露头补偿、超出汇总 `+N`）、悬停/聚焦丝绒展开并冻结计时、
 *   减弱动效（`reduced`）退化为静态垂直排列、手势滑除（桌面左滑 / `<640px` 上滑，顺势离场不回弹）；
 * - **克制倒计时微丝**：仅带 `action` 按钮的定时条目（`durationMs > 0 && Boolean(toast.action)`）在底沿渲染 1.5px 同心倒计时微丝，
 *   由 `performance.now()` 单调单时钟源（`setTimeout` + `requestAnimationFrame` 直改 `scaleX`）驱动，普通提示零进度线；
 * - **结构化错误安全边界**：遵循 `design/0079`，仅对结构化/传输错误与 `error` 级条目执行三层解析与敏感路径/凭据脱敏，
 *   绝不误伤普通 `warning` 业务方括号文案，展开详情区自动锁停倒计时；
 * - **透明子窗友好协作**：订阅主透明子窗单活租约变更，绝不抢占在场 HoverCard，被临时接管时即刻退回主窗口 DOM 并在释放后无缝恢复提层。
 */

import * as React from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, m } from 'motion/react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Info,
  Loader2,
  X,
} from 'lucide-react';
import { extractStructuredErrorInfo, redactErrorDetailSummary } from '@shared/types/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  acquireOverlayPortalHost,
  getOverlayPortalActiveOwnerId,
  isElectronOverlayPortalAvailable,
  releaseOverlayPortalHost,
  subscribeOverlayPortalOwner,
  syncOverlayPortalBounds,
  type OverlayPortalSlotHandle,
} from '@/lib/electronOverlayPortal';
import { detectHostPlatform } from '@/lib/localFileActions';
import {
  SPRING_VELVET_CARD,
  SPRING_VELVET_DISMISS,
  TRANSITION_INSTANT,
  clearInlineMotionFilter,
  createToastMotionPreset,
  resolveVelvetTransition,
  type MotionPresencePreset,
  type ResolvedMotionMode,
} from '@/lib/motion';
import { presentError, presentStructuredError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { getRuntimeProfile } from '@/platform/runtime';
import { useActiveNativeBrowserRects } from '@/features/right-side/browser/browserViewportRegistry';
import {
  resolveDefaultToastDurationMs,
  useUiStore,
  type UiToast,
  type UiToastLevel,
} from '@/stores/ui.store';
import {
  computeToastViewportPlacement,
  type ToastSwipeDirection,
  type ToastViewportPlacement,
} from './toastPlacement';

// ==============================
// 导出常量、类型与纯呈现解析工具
// ==============================

/** `[Renderer]` 单条普通全局 Toast 通知默认自动消失时长（毫秒，对齐 `design/0099`）。 */
export const DEFAULT_TOAST_DURATION_MS = 3600;

/** `[Renderer]` 同屏最多同时展示的 Toast 叠笺层数上限（超出汇总至 `+N` 溢出胶囊）。 */
export const MAX_VISIBLE_TOASTS = 3;

/**
 * `[Renderer]` {@link ToastViewport} 全局通知视口组件属性。
 */
export interface ToastViewportProps {
  /**
   * 全局覆盖自动关闭延时（毫秒）；缺省时按每条 Toast 的 `durationMs` 及严重级别/动作状态自动推导；
   * 显式传入 `<= 0` 时禁止所有条目自动关闭。
   */
  durationMs?: number;

  /** 覆盖外层固定定位视口容器的额外样式类名。 */
  className?: string;

  /** 当前路由是否挂载常驻 `52px` 左侧 `ActivityBar`（`/nodes/*` 为 `true`，`/connect` 为 `false`），默认 `true`。 */
  hasActivityBar?: boolean;

  /** 当前是否处于 `/connect` 连接引导路由，默认 `false`。 */
  isConnectRoute?: boolean;
}

/** 单条 Toast 经错误边界与脱敏清洗后的展示结果。 */
export interface ResolvedToastPresentation {
  /** 向用户展示的主文案（已本地化，不含裸错误码或未脱敏凭据/宿主机路径）。 */
  readonly message: string;
  /** 可选简洁副文（纯业务补充说明）。 */
  readonly description?: string;
  /** 可选 L3 折叠排障详情（正式态仅白名单诊断标识，隔离态经脱敏清洗）。 */
  readonly detail?: string;
}

const TRANSPORT_OR_PROTOCOL_ERROR_RE =
  /\[gRPC\s+[\w-]+\]|rpc error:\s*code\s*=|(?:Connect RPC|WatchSession|WatchNotices).*?HTTP \d{3}|\b(?:daemon_restarted_interrupted|daemon_shutdown_interrupted|ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|ERR_TLS_CERT_ALTNAME_INVALID)\b|^(?:TypeError:\s*)?(?:failed to fetch|network error|load failed|fetch failed)$/i;

const SENSITIVE_TEXT_PATTERN_RE =
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+|\b(?:Authorization|Cookie|Set-Cookie)\s*:|[?&](?:token|access_token|refresh_token|api_key|apikey|password|secret|key|auth)=|\bhttps?:\/\/[^:@/\s]+:[^@/\s]+@|\b(?:gh[pousr]_[A-Za-z0-9_]{12,}|sk-[A-Za-z0-9_-]{12,}|vhub_[A-Za-z0-9_-]{8,})\b|\/(?:Users|home)\/[^/\s"'`]+|[A-Za-z]:\\Users\\[^\\\s"'`]+/i;

function looksLikeStructuredOrTransportError(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (extractStructuredErrorInfo(trimmed)) return true;
  if (TRANSPORT_OR_PROTOCOL_ERROR_RE.test(trimmed)) return true;
  const lower = trimmed.toLowerCase();
  return (
    lower.includes("media attachments can't answer") ||
    lower.includes('the running prompt is waiting for a permission or question answer')
  );
}

function redactFallbackErrorMessage(text: string): string {
  if (!SENSITIVE_TEXT_PATTERN_RE.test(text)) {
    return text;
  }
  return redactErrorDetailSummary(text) ?? text;
}

/**
 * 解析单条 Toast 的用户可见文案与脱敏排障详情（`design/0079` · `design/0099`）。
 *
 * @remarks
 * - 显式携带 `errorReason` 时始终走 {@link presentStructuredError}；
 * - `error` 级或消息文本确含结构化/传输错误特征时走 {@link presentError}，普通 `warning` / `info` 业务文案
 *   （如含 `[internal]` / `[ok]` 等方括号业务词）绝不误触发状态码覆写；
 * - `error` 级若回退至原始文案，自动对敏感凭据、URL 账号与宿主机路径执行脱敏兜底；
 * - 显式 `errorDetail` 在正式态（`production`）仅提取白名单诊断摘要，隔离态（`isolated`）经 {@link redactErrorDetailSummary} 清洗后展示。
 */
export function resolveToastPresentation(toast: UiToast): ResolvedToastPresentation {
  const description = toast.description?.trim() || undefined;
  const hasExplicitReason = Boolean(toast.errorReason?.trim());
  const hasExplicitDetail = Boolean(toast.errorDetail?.trim());
  const isTransportMessage = looksLikeStructuredOrTransportError(toast.message);
  const shouldParseMessage =
    hasExplicitReason ||
    isTransportMessage ||
    (toast.level === 'error' && !hasExplicitDetail) ||
    (toast.level === 'error' && isTransportMessage);

  if (!shouldParseMessage && !hasExplicitDetail && toast.level !== 'error') {
    return {
      message: toast.message,
      ...(description ? { description } : {}),
    };
  }

  let resolvedMessage = toast.message;
  const detailParts: string[] = [];

  if (hasExplicitReason) {
    const presented = presentStructuredError({
      errorReason: toast.errorReason,
      errorMetadata: toast.errorMetadata,
      fallbackMessage: toast.message,
    });
    resolvedMessage = presented.message || toast.message;
    if (presented.detail) {
      detailParts.push(presented.detail);
    }
  } else if (shouldParseMessage) {
    const presented = presentError(toast.message);
    resolvedMessage = presented.message || toast.message;
    if (presented.detail) {
      detailParts.push(presented.detail);
    }
  }

  if (toast.level === 'error') {
    resolvedMessage = redactFallbackErrorMessage(resolvedMessage);
  }

  if (hasExplicitDetail) {
    const rawDetail = toast.errorDetail!.trim();
    if (getRuntimeProfile() === 'isolated') {
      const redacted = redactErrorDetailSummary(rawDetail);
      if (redacted && !detailParts.includes(redacted)) {
        detailParts.push(redacted);
      }
    } else {
      const safeWhitelisted = presentError(rawDetail).detail;
      if (safeWhitelisted && !detailParts.includes(safeWhitelisted)) {
        detailParts.push(safeWhitelisted);
      }
    }
  }

  return {
    message: resolvedMessage,
    ...(description ? { description } : {}),
    ...(detailParts.length > 0 ? { detail: detailParts.join(' · ') } : {}),
  };
}

// ==============================
// 私有几何常量、级别样式表与辅助钩子
// ==============================

const DEFAULT_SLIP_HEIGHT_PX = 50;
const COLLAPSED_PEEK_STEP_PX = 9;
const EXPANDED_STACK_GAP_PX = 8;
const OVERFLOW_PILL_HEIGHT_PX = 24;
const OVERFLOW_PILL_GAP_PX = 6;
const SWIPE_ACTIVATION_PX = 6;
const SWIPE_DISMISS_LEFT_PX = -56;
const SWIPE_DISMISS_UP_PX = -44;
const SWIPE_DISMISS_VELOCITY_PX_PER_MS = -0.45;
const OVERLAY_PORTAL_OWNER_ID = 'toast-viewport';

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

function monotonicNowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

interface ToastLevelStyle {
  readonly icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  readonly iconClassName: string;
  readonly iconWrapClassName: string;
  readonly borderClassName: string;
  readonly countdownClassName: string;
  readonly spin?: boolean;
}

// 5 级语义样式映射（零左侧竖脊、100% 语义 Token；success 锁定 --verdor-done 绿，对齐 design/0099）
const LEVEL_STYLES: Record<UiToastLevel, ToastLevelStyle> = {
  info: {
    icon: Info,
    iconClassName: 'text-emphasis',
    iconWrapClassName: 'bg-emphasis/10',
    borderClassName: 'border-[var(--popover-border,var(--border))]',
    countdownClassName: 'bg-emphasis/60',
  },
  success: {
    icon: CheckCircle2,
    iconClassName: 'text-done',
    iconWrapClassName: 'bg-done/12',
    borderClassName: 'border-done/32',
    countdownClassName: 'bg-done/70',
  },
  warning: {
    icon: AlertTriangle,
    iconClassName: 'text-amber',
    iconWrapClassName: 'bg-amber/12',
    borderClassName: 'border-amber-soft',
    countdownClassName: 'bg-amber/70',
  },
  error: {
    icon: AlertCircle,
    iconClassName: 'text-destructive',
    iconWrapClassName: 'bg-destructive/12',
    borderClassName: 'border-destructive/38',
    countdownClassName: 'bg-destructive/70',
  },
  loading: {
    icon: Loader2,
    iconClassName: 'text-muted-foreground',
    iconWrapClassName: 'bg-muted',
    borderClassName: 'border-[var(--popover-border,var(--border))]',
    countdownClassName: 'bg-emphasis/50',
    spin: true,
  },
};

// 读取当前宿主窗口视口尺寸（宽 + 高，SSR 兜底 1280×800）
function useViewportSize(): { readonly width: number; readonly height: number } {
  const [size, setSize] = React.useState<{ readonly width: number; readonly height: number }>(() =>
    typeof window !== 'undefined' &&
    Number.isFinite(window.innerWidth) &&
    window.innerWidth > 0 &&
    Number.isFinite(window.innerHeight) &&
    window.innerHeight > 0
      ? { width: window.innerWidth, height: window.innerHeight }
      : { width: 1280, height: 800 },
  );

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResize = () => {
      const nextWidth =
        Number.isFinite(window.innerWidth) && window.innerWidth > 0 ? window.innerWidth : 1280;
      const nextHeight =
        Number.isFinite(window.innerHeight) && window.innerHeight > 0 ? window.innerHeight : 800;
      setSize((prev) =>
        prev.width === nextWidth && prev.height === nextHeight
          ? prev
          : { width: nextWidth, height: nextHeight },
      );
    };
    handleResize();
    window.addEventListener('resize', handleResize, { passive: true });
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  return size;
}

function readUiFontDeltaPx(): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 0;
  const raw = window
    .getComputedStyle(document.documentElement)
    .getPropertyValue('--ui-font-delta')
    .trim();
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

function computeEffectiveDurationMs(
  toast: UiToast,
  viewportOverrideDurationMs: number | undefined,
): number {
  if (viewportOverrideDurationMs !== undefined) {
    if (viewportOverrideDurationMs <= 0) return 0;
    if (toast.durationMs !== undefined) return toast.durationMs;
    return viewportOverrideDurationMs;
  }
  if (toast.durationMs !== undefined) {
    return toast.durationMs;
  }
  return resolveDefaultToastDurationMs(toast.level, Boolean(toast.action));
}

// ==============================
// 私有单条素笺叠笺卡片组件
// ==============================

interface ToastItemProps {
  readonly toast: UiToast;
  readonly frontIndex: number;
  readonly stackExpanded: boolean;
  readonly stackPaused: boolean;
  readonly anchorEdge: 'bottom' | 'top';
  readonly swipeDirection: ToastSwipeDirection;
  readonly stackOffsetY: number;
  readonly stackScale: number;
  readonly stackOpacity: number;
  readonly collapsedMaxHeight?: number;
  readonly effectiveDurationMs: number;
  readonly resolvedMotionMode: ResolvedMotionMode;
  readonly isWindowVisible: boolean;
  readonly motionPreset: MotionPresencePreset;
  readonly onHeightChange: (id: string, height: number) => void;
  readonly onDetailExpandedChange: (id: string, expanded: boolean) => void;
  readonly onDismiss: (id: string) => void;
}

const ToastItem: React.FC<ToastItemProps> = React.memo(
  ({
    toast,
    frontIndex,
    stackExpanded,
    stackPaused,
    anchorEdge,
    swipeDirection,
    stackOffsetY,
    stackScale,
    stackOpacity,
    collapsedMaxHeight,
    effectiveDurationMs,
    resolvedMotionMode,
    isWindowVisible,
    motionPreset,
    onHeightChange,
    onDetailExpandedChange,
    onDismiss,
  }) => {
    const { t, i18n } = useAppTranslation('common');
    const itemRef = React.useRef<HTMLDivElement | null>(null);
    const innerRef = React.useRef<HTMLDivElement | null>(null);
    const fillRef = React.useRef<HTMLSpanElement | null>(null);
    const mountedRef = React.useRef(true);
    const dismissedRef = React.useRef(false);
    const swipedDismissOffsetRef = React.useRef<number | null>(null);
    const copyTimerRef = React.useRef<number | null>(null);

    const [detailExpanded, setDetailExpanded] = React.useState(false);
    const [copiedDetail, setCopiedDetail] = React.useState(false);
    const [actionPending, setActionPending] = React.useState(false);
    const [dragDeltaPx, setDragDeltaPx] = React.useState(0);
    const [isDragging, setIsDragging] = React.useState(false);

    const pointerDragRef = React.useRef<{
      pointerId: number;
      startX: number;
      startY: number;
      startMs: number;
      active: boolean;
    } | null>(null);

    const isFront = frontIndex === 0;
    const hideBackContent = !isFront && !stackExpanded;
    const showCountdownHairline = effectiveDurationMs > 0 && Boolean(toast.action);

    React.useEffect(() => {
      mountedRef.current = true;
      dismissedRef.current = false;
      swipedDismissOffsetRef.current = null;
      return () => {
        mountedRef.current = false;
        if (copyTimerRef.current !== null && typeof window !== 'undefined') {
          window.clearTimeout(copyTimerRef.current);
          copyTimerRef.current = null;
        }
      };
    }, []);

    const triggerDismiss = React.useCallback(
      (reason: 'user' | 'timer' = 'user') => {
        if (dismissedRef.current) return;
        dismissedRef.current = true;
        if (reason === 'user' && toast.onUserDismiss) {
          try {
            toast.onUserDismiss();
          } catch {
            // 忽略用户关闭回调中的异常，确保 Toast 正常关闭
          }
        }
        onDismiss(toast.id);
      },
      [onDismiss, toast.id, toast.onUserDismiss],
    );

    // 解析展示文案与脱敏排障详情（随语种热切自动更新）
    const presentation = React.useMemo(
      () => resolveToastPresentation(toast),
      [
        toast.level,
        toast.message,
        toast.description,
        toast.errorDetail,
        toast.errorReason,
        toast.errorMetadata,
        i18n.language,
      ],
    );

    // 展开详情区时通知视口锁停自动倒计时，卸载或无详情时自动释放
    React.useEffect(() => {
      const effectiveExpanded = Boolean(presentation.detail) && detailExpanded;
      onDetailExpandedChange(toast.id, effectiveExpanded);
      return () => {
        onDetailExpandedChange(toast.id, false);
      };
    }, [toast.id, presentation.detail, detailExpanded, onDetailExpandedChange]);

    // 测量内层无裁剪包裹节点的真实自然高度（折叠态外层 maxHeight 钳制不影响展开高度记忆）
    useIsomorphicLayoutEffect(() => {
      const el = innerRef.current;
      if (!el) return;
      const reportHeight = () => {
        const h = Math.ceil(el.offsetHeight || el.getBoundingClientRect().height);
        if (h > 0) {
          onHeightChange(toast.id, h);
        }
      };
      reportHeight();
      if (typeof ResizeObserver !== 'function') return;
      const observer = new ResizeObserver(reportHeight);
      observer.observe(el);
      return () => {
        observer.disconnect();
      };
    }, [toast.id, onHeightChange, detailExpanded, toast.message, toast.description]);

    // 动效关闭档及时释放内联 filter
    React.useEffect(() => {
      if (!motionPreset.enabled) {
        clearInlineMotionFilter(itemRef.current);
      }
    }, [motionPreset.enabled]);

    // 单调单时钟源（performance.now()）：setTimeout 与 rAF 共享剩余时间，抗系统 NTP 校时且完整兼容假时钟单测
    const anchorKey = `${toast.id}:${toast.updatedUnixMs}:${effectiveDurationMs}`;
    const remainingMsRef = React.useRef<number>(effectiveDurationMs);
    const lastAnchorKeyRef = React.useRef<string>(anchorKey);

    if (lastAnchorKeyRef.current !== anchorKey) {
      lastAnchorKeyRef.current = anchorKey;
      remainingMsRef.current = effectiveDurationMs;
    }

    React.useEffect(() => {
      if (fillRef.current && showCountdownHairline) {
        const ratio =
          effectiveDurationMs > 0
            ? Math.max(0, Math.min(1, remainingMsRef.current / effectiveDurationMs))
            : 0;
        fillRef.current.style.transform = `scaleX(${ratio})`;
      }
    }, [anchorKey, showCountdownHairline, effectiveDurationMs]);

    React.useEffect(() => {
      if (effectiveDurationMs <= 0) return;

      const effectivePaused = stackPaused || isDragging || actionPending;
      if (effectivePaused) {
        if (fillRef.current && showCountdownHairline) {
          const ratio = Math.max(0, Math.min(1, remainingMsRef.current / effectiveDurationMs));
          fillRef.current.style.transform = `scaleX(${ratio})`;
        }
        return;
      }

      const budgetAtResume = remainingMsRef.current;
      if (budgetAtResume <= 0) {
        triggerDismiss('timer');
        return;
      }

      const startedAt = monotonicNowMs();
      let settled = false;
      let rafId: number | null = null;

      const timer = window.setTimeout(() => {
        settled = true;
        remainingMsRef.current = 0;
        if (fillRef.current && showCountdownHairline) {
          fillRef.current.style.transform = 'scaleX(0)';
        }
        triggerDismiss('timer');
      }, budgetAtResume);

      if (
        showCountdownHairline &&
        resolvedMotionMode !== 'off' &&
        isWindowVisible &&
        typeof window.requestAnimationFrame === 'function'
      ) {
        const stepFrame = () => {
          if (settled) return;
          const elapsed = Math.max(0, monotonicNowMs() - startedAt);
          const ratio = Math.max(0, Math.min(1, (budgetAtResume - elapsed) / effectiveDurationMs));
          if (fillRef.current) {
            fillRef.current.style.transform = `scaleX(${ratio})`;
          }
          if (ratio > 0) {
            rafId = window.requestAnimationFrame(stepFrame);
          }
        };
        rafId = window.requestAnimationFrame(stepFrame);
      }

      return () => {
        window.clearTimeout(timer);
        if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
          window.cancelAnimationFrame(rafId);
        }
        if (!settled) {
          const elapsed = Math.max(0, monotonicNowMs() - startedAt);
          remainingMsRef.current = Math.max(0, budgetAtResume - elapsed);
        }
      };
    }, [
      anchorKey,
      effectiveDurationMs,
      stackPaused,
      isDragging,
      actionPending,
      showCountdownHairline,
      resolvedMotionMode,
      isWindowVisible,
      triggerDismiss,
    ]);

    // 快捷动作按钮：防退场期连点 + 异步等待锁停倒计时 + 异常兜底防 UnhandledRejection
    const handleActionClick = React.useCallback(() => {
      const action = toast.action;
      if (!action || actionPending || dismissedRef.current) return;
      const shouldDismiss = action.dismissOnClick !== false;

      if (shouldDismiss) {
        dismissedRef.current = true;
      }

      let result: void | Promise<void>;
      try {
        result = action.onClick();
      } catch {
        if (shouldDismiss) {
          onDismiss(toast.id);
        }
        return;
      }

      const isPromiseLike =
        result !== null &&
        typeof result === 'object' &&
        typeof (result as PromiseLike<void>).then === 'function';

      if (shouldDismiss) {
        if (isPromiseLike) {
          void Promise.resolve(result).catch(() => {});
        }
        onDismiss(toast.id);
        return;
      }

      if (isPromiseLike) {
        setActionPending(true);
        void Promise.resolve(result)
          .catch(() => {})
          .finally(() => {
            if (mountedRef.current) {
              setActionPending(false);
            }
          });
      }
    }, [toast.action, toast.id, actionPending, onDismiss]);

    // 复制脱敏排障详情（定时器经 ref 受控清理）
    const handleCopyDetail = React.useCallback(() => {
      if (!presentation.detail) return;
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return;
      void navigator.clipboard
        .writeText(presentation.detail)
        .then(() => {
          if (!mountedRef.current) return;
          setCopiedDetail(true);
          if (copyTimerRef.current !== null) {
            window.clearTimeout(copyTimerRef.current);
          }
          copyTimerRef.current = window.setTimeout(() => {
            copyTimerRef.current = null;
            if (mountedRef.current) {
              setCopiedDetail(false);
            }
          }, 1600);
        })
        .catch(() => {});
    }, [presentation.detail]);

    // 指针拖拽手势（单指针锁定防多指卡死；达阈值后沿滑出方向顺势离场不回弹）
    const handlePointerDown = React.useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        if (pointerDragRef.current !== null) return;
        if (e.button !== 0 || detailExpanded || hideBackContent || dismissedRef.current) return;
        const target = e.target as HTMLElement | null;
        if (target?.closest('button, a, input, textarea, [data-toast-interactive="true"]')) {
          return;
        }
        pointerDragRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          startMs: monotonicNowMs(),
          active: false,
        };
      },
      [detailExpanded, hideBackContent],
    );

    const handlePointerMove = React.useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        const drag = pointerDragRef.current;
        if (!drag || drag.pointerId !== e.pointerId) return;
        const dx = e.clientX - drag.startX;
        const dy = e.clientY - drag.startY;
        const primary = swipeDirection === 'up' ? dy : dx;
        const secondary = swipeDirection === 'up' ? Math.abs(dx) : Math.abs(dy);

        if (!drag.active) {
          if (primary < -SWIPE_ACTIVATION_PX && Math.abs(primary) >= secondary) {
            drag.active = true;
            setIsDragging(true);
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // 非标准指针测试环境安全降级
            }
          } else {
            return;
          }
        }

        setDragDeltaPx(Math.min(0, primary));
      },
      [swipeDirection],
    );

    const finishPointerDrag = React.useCallback(
      (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
        const drag = pointerDragRef.current;
        if (!drag || drag.pointerId !== e.pointerId) return;
        pointerDragRef.current = null;
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
          try {
            e.currentTarget.releasePointerCapture(e.pointerId);
          } catch {
            // 忽略释放失败
          }
        }

        if (!drag.active) {
          return;
        }

        const primary = Math.min(
          0,
          swipeDirection === 'up' ? e.clientY - drag.startY : e.clientX - drag.startX,
        );
        const elapsedMs = Math.max(1, monotonicNowMs() - drag.startMs);
        const velocity = primary / elapsedMs;
        const threshold = swipeDirection === 'up' ? SWIPE_DISMISS_UP_PX : SWIPE_DISMISS_LEFT_PX;

        setIsDragging(false);

        if (!cancelled && (primary <= threshold || velocity <= SWIPE_DISMISS_VELOCITY_PX_PER_MS)) {
          // 保留滑出终点并沿同方向丝绒离场，绝不清零回弹
          swipedDismissOffsetRef.current = primary;
          triggerDismiss('user');
          return;
        }

        setDragDeltaPx(0);
      },
      [swipeDirection, triggerDismiss],
    );

    const levelStyle = LEVEL_STYLES[toast.level];
    const Icon = levelStyle.icon;

    const dragX = swipeDirection === 'left' ? dragDeltaPx : 0;
    const dragY = swipeDirection === 'up' ? dragDeltaPx : 0;
    const dragOpacityFactor =
      isDragging && dragDeltaPx < 0 ? Math.max(0.35, 1 + dragDeltaPx / 160) : 1;

    const positionTransition = isDragging
      ? TRANSITION_INSTANT
      : resolveVelvetTransition(
          resolvedMotionMode,
          stackExpanded ? SPRING_VELVET_CARD : SPRING_VELVET_DISMISS,
          { isWindowVisible },
        );

    const swipedOffset = swipedDismissOffsetRef.current;
    const exitTarget =
      motionPreset.enabled && resolvedMotionMode === 'full'
        ? {
            opacity: 0,
            x:
              swipeDirection === 'left'
                ? swipedOffset !== null
                  ? Math.min(-32, swipedOffset - 64)
                  : -18
                : 0,
            y:
              swipeDirection === 'up' && swipedOffset !== null
                ? stackOffsetY + Math.min(-24, swipedOffset - 48)
                : anchorEdge === 'top'
                  ? stackOffsetY - 10
                  : stackOffsetY + 8,
            scale: 0.96,
            transition: resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_DISMISS, {
              isWindowVisible,
            }),
          }
        : motionPreset.exit;

    const initialTarget =
      motionPreset.initial === false
        ? false
        : {
            ...(motionPreset.initial as Record<string, unknown>),
            y:
              typeof (motionPreset.initial as { y?: number }).y === 'number'
                ? stackOffsetY + (motionPreset.initial as { y: number }).y
                : stackOffsetY,
          };

    return (
      <m.div
        ref={itemRef}
        data-slot="toast-item"
        data-level={toast.level}
        data-front={isFront ? 'true' : 'false'}
        data-collapsed-back={hideBackContent ? 'true' : 'false'}
        role={toast.level === 'error' ? 'alert' : 'status'}
        initial={initialTarget}
        animate={{
          opacity: stackOpacity * dragOpacityFactor,
          x: dragX,
          y: stackOffsetY + dragY,
          scale: stackScale,
          filter: 'none',
        }}
        exit={exitTarget}
        transition={positionTransition}
        onAnimationComplete={() => clearInlineMotionFilter(itemRef.current)}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishPointerDrag(e, false)}
        onPointerCancel={(e) => finishPointerDrag(e, true)}
        style={{
          zIndex: Math.max(1, 9 - frontIndex),
          boxShadow: 'var(--shadow-popover)',
          transformOrigin: anchorEdge === 'top' ? 'top center' : 'bottom center',
          ...(hideBackContent && collapsedMaxHeight ? { maxHeight: collapsedMaxHeight } : {}),
        }}
        className={cn(
          'pointer-events-auto absolute inset-x-0 overflow-hidden rounded-xl border bg-popover text-popover-foreground select-none',
          anchorEdge === 'top' ? 'top-0' : 'bottom-0',
          levelStyle.borderClassName,
          hideBackContent && 'pointer-events-none',
        )}
      >
        <div
          ref={innerRef}
          aria-hidden={hideBackContent || undefined}
          className={cn(
            'px-3 py-2.5',
            showCountdownHairline && 'pb-3',
            hideBackContent && 'opacity-0',
          )}
        >
          <div className="flex items-start gap-2.5">
            <span
              className={cn(
                'mt-px flex size-[22px] shrink-0 items-center justify-center rounded-full',
                levelStyle.iconWrapClassName,
              )}
            >
              <Icon
                className={cn('size-3.5', levelStyle.iconClassName, levelStyle.spin && 'spin-slow')}
                strokeWidth={1.85}
              />
            </span>

            <div className="min-w-0 flex-1">
              <div className="flex items-start gap-1.5">
                <p className="min-w-0 flex-1 break-words text-[12.5px] font-medium leading-snug text-foreground">
                  {presentation.message}
                </p>
                {toast.repeatCount > 1 ? (
                  <span
                    data-slot="toast-repeat-badge"
                    className="mt-px shrink-0 rounded-sm bg-muted px-1.5 py-px font-mono text-[10.5px] font-medium leading-tight tabular-nums text-muted-foreground"
                  >
                    ×{toast.repeatCount}
                  </span>
                ) : null}
              </div>

              {presentation.description ? (
                <p className="mt-0.5 line-clamp-2 break-words text-[11.5px] leading-relaxed text-muted-foreground">
                  {presentation.description}
                </p>
              ) : null}

              {toast.action || presentation.detail ? (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {toast.action ? (
                    <button
                      type="button"
                      data-slot="toast-action-btn"
                      disabled={actionPending}
                      onClick={handleActionClick}
                      className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md bg-emphasis/10 px-2 text-[11.5px] font-medium text-emphasis tx-fast select-none hover:bg-emphasis/18 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {actionPending ? (
                        <Loader2 className="size-3 spin-slow" strokeWidth={1.85} />
                      ) : null}
                      <span>{toast.action.label}</span>
                    </button>
                  ) : null}

                  {presentation.detail ? (
                    <button
                      type="button"
                      data-slot="toast-detail-toggle"
                      aria-expanded={detailExpanded}
                      onClick={() => setDetailExpanded((prev) => !prev)}
                      className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-0.5 rounded-md px-1.5 text-[11px] text-muted-foreground tx-fast select-none hover:bg-accent hover:text-foreground"
                    >
                      <span>
                        {detailExpanded ? t('toast.collapseDetail') : t('toast.expandDetail')}
                      </span>
                      {detailExpanded ? (
                        <ChevronUp className="size-3" strokeWidth={1.75} />
                      ) : (
                        <ChevronDown className="size-3" strokeWidth={1.75} />
                      )}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>

            <button
              type="button"
              data-slot="toast-dismiss-btn"
              onClick={() => triggerDismiss('user')}
              aria-label={t('toast.dismiss')}
              title={t('toast.dismiss')}
              className="-mr-1 -mt-0.5 flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
            >
              <X className="size-3.5" strokeWidth={1.75} />
            </button>
          </div>

          {presentation.detail && detailExpanded ? (
            <div
              data-slot="toast-detail-well"
              data-toast-interactive="true"
              className="hovercard-well mt-2 rounded-lg p-2"
            >
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="text-[10.5px] text-muted-foreground">
                  {t('toast.pausedHint')}
                </span>
                <button
                  type="button"
                  data-slot="toast-copy-detail-btn"
                  onClick={handleCopyDetail}
                  className="inline-flex h-5 cursor-pointer items-center gap-1 rounded-sm px-1.5 text-[10.5px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                >
                  {copiedDetail ? (
                    <>
                      <Check className="size-3 text-done" strokeWidth={2} />
                      <span className="text-done">{t('toast.copiedDetail')}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="size-3" strokeWidth={1.75} />
                      <span>{t('toast.copyDetail')}</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="max-h-32 select-text overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-muted-foreground">
                {presentation.detail}
              </pre>
            </div>
          ) : null}
        </div>

        {showCountdownHairline ? (
          <span
            data-slot="toast-countdown-bar"
            aria-hidden="true"
            className="verdor-toast-countdown-bar"
          >
            <span
              ref={fillRef}
              className={cn('verdor-toast-countdown-fill', levelStyle.countdownClassName)}
              style={{ transform: 'scaleX(1)' }}
            />
          </span>
        ) : null}
      </m.div>
    );
  },
);
ToastItem.displayName = 'ToastItem';

// ==============================
// 导出全局统一通知视口组件
// ==============================

/**
 * `[Renderer]` 幽篁桌面端全局统一悬浮通知队列视口（层叠级别 `Z-50` · `L-Above` 素笺叠笺）。
 *
 * @remarks
 * 直接订阅 `useUiStore` 的 `toasts`、侧栏几何态、全页设置态、字体缩放与动效档位：
 * - 桌面展开侧栏默认锚定于左侧导航栏底沿（`NodeSwitcher` 与设置入口）上方，宽度随侧栏自适应且零侵入主画布；
 * - 最多同屏叠放最新 {@link MAX_VISIBLE_TOASTS}（3）张素笺，悬停或键盘聚焦丝绒展开并同步冻结倒计时，减弱动效档自动保持静态垂直排列，超出条数汇总至 `+N` 胶囊；
 * - 与右侧活跃原生 `WebContentsView` 碰撞且可用走廊不足 `220px` 时，按需租用 Electron 透明子窗口提层，并与 `HoverCard` 单活租约协作让位与无缝恢复，空队列立即释放；
 * - 声明 `role="region"` 与 `aria-live="polite"`，绝不注入 `role="dialog"` 干扰全局弹窗或归档快捷键守卫。
 *
 * @example
 * ```tsx
 * <ToastViewport hasActivityBar={isWorkbenchRoute} isConnectRoute={location.pathname === '/connect'} />
 * ```
 */
export const ToastViewport: React.FC<ToastViewportProps> = ({
  durationMs,
  className,
  hasActivityBar = true,
  isConnectRoute = false,
}) => {
  const { t } = useAppTranslation('common');
  const toasts = useUiStore((s) => s.toasts);
  const dismissToast = useUiStore((s) => s.dismissToast);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const sidebarWidth = useUiStore((s) => s.sidebarWidth);
  const sidebarPeekOpen = useUiStore((s) => s.sidebarPeekOpen);
  const sidebarDragging = useUiStore((s) => s.sidebarDragging);
  const settingsModalOpen = useUiStore((s) => s.settingsModalOpen);
  const uiFontSizePx = useUiStore((s) => s.fontPreferences.uiFontSizePx);

  const viewportSize = useViewportSize();
  const activeBrowserRects = useActiveNativeBrowserRects();

  const [isHovered, setIsHovered] = React.useState(false);
  const [isFocused, setIsFocused] = React.useState(false);
  const [manualExpanded, setManualExpanded] = React.useState(false);
  const [expandedDetailCount, setExpandedDetailCount] = React.useState(0);
  const [portalHandle, setPortalHandle] = React.useState<OverlayPortalSlotHandle | null>(null);
  const [activePortalOwner, setActivePortalOwner] = React.useState<string | null>(() =>
    getOverlayPortalActiveOwnerId(),
  );
  const [heightsVersion, setHeightsVersion] = React.useState(0);

  const viewportRef = React.useRef<HTMLDivElement | null>(null);
  const heightsMapRef = React.useRef<Map<string, number>>(new Map());
  const expandedDetailIdsRef = React.useRef<Set<string>>(new Set());

  // 监听主透明子窗单活租约变更：HoverCard 临时接管时立刻退回主窗口 DOM，释放后无缝恢复提层（P0-1）
  React.useEffect(() => {
    setActivePortalOwner(getOverlayPortalActiveOwnerId());
    return subscribeOverlayPortalOwner((nextOwner) => {
      setActivePortalOwner(nextOwner);
    });
  }, []);

  // 倒序取最新 MAX_VISIBLE_TOASTS 条用于前端叠笺（frontIndex === 0 为最新）
  const visibleToasts = React.useMemo(
    () => [...toasts].reverse().slice(0, MAX_VISIBLE_TOASTS),
    [toasts],
  );
  const overflowCount = Math.max(0, toasts.length - MAX_VISIBLE_TOASTS);

  // 队列变更时清理陈旧高度与交互锁定状态，并核查焦点节点卸载后的聚焦残留（P1-5）
  React.useEffect(() => {
    const activeIds = new Set(toasts.map((item) => item.id));
    for (const id of [...heightsMapRef.current.keys()]) {
      if (!activeIds.has(id)) {
        heightsMapRef.current.delete(id);
      }
    }
    let detailChanged = false;
    for (const id of [...expandedDetailIdsRef.current]) {
      if (!activeIds.has(id)) {
        expandedDetailIdsRef.current.delete(id);
        detailChanged = true;
      }
    }
    if (detailChanged) {
      setExpandedDetailCount(expandedDetailIdsRef.current.size);
    }
    if (toasts.length === 0) {
      setIsHovered(false);
      setIsFocused(false);
      setManualExpanded(false);
    } else {
      if (visibleToasts.length <= 1) {
        setManualExpanded(false);
      }
      if (
        typeof document !== 'undefined' &&
        viewportRef.current &&
        !viewportRef.current.contains(document.activeElement)
      ) {
        setIsFocused(false);
      }
    }
  }, [toasts, visibleToasts.length]);

  const handleHeightChange = React.useCallback((id: string, height: number) => {
    if (heightsMapRef.current.get(id) === height) return;
    heightsMapRef.current.set(id, height);
    setHeightsVersion((v) => v + 1);
  }, []);

  const handleDetailExpandedChange = React.useCallback((id: string, expanded: boolean) => {
    const setRef = expandedDetailIdsRef.current;
    const had = setRef.has(id);
    if (expanded && !had) {
      setRef.add(id);
      setExpandedDetailCount(setRef.size);
    } else if (!expanded && had) {
      setRef.delete(id);
      setExpandedDetailCount(setRef.size);
    }
  }, []);

  const nativeBrowserLeftPx = React.useMemo(() => {
    let minLeft: number | null = null;
    for (const rect of activeBrowserRects) {
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (minLeft === null || rect.left < minLeft) {
        minLeft = rect.left;
      }
    }
    return minLeft;
  }, [activeBrowserRects]);

  const placement: ToastViewportPlacement = React.useMemo(
    () =>
      computeToastViewportPlacement({
        viewportWidth: viewportSize.width,
        sidebarOpen,
        sidebarWidth,
        sidebarPeekOpen,
        hasActivityBar,
        settingsModalOpen,
        isConnectRoute,
        nativeBrowserLeftPx,
      }),
    [
      viewportSize.width,
      sidebarOpen,
      sidebarWidth,
      sidebarPeekOpen,
      hasActivityBar,
      settingsModalOpen,
      isConnectRoute,
      nativeBrowserLeftPx,
    ],
  );

  const motionPreset = React.useMemo(
    () => createToastMotionPreset(resolvedMotionMode, isWindowVisible, placement.anchorEdge),
    [resolvedMotionMode, isWindowVisible, placement.anchorEdge],
  );

  // 减弱动效档禁用叠层偏转与缩放，始终以静态垂直队列呈现（P1-2 · design/0099 §3.4）
  const stackExpanded =
    visibleToasts.length > 1 &&
    (resolvedMotionMode === 'reduced' ||
      isHovered ||
      isFocused ||
      manualExpanded ||
      expandedDetailCount > 0);
  const stackPaused = isHovered || isFocused || !isWindowVisible || expandedDetailCount > 0;

  // 计算每张可见叠笺在折叠态/展开态下的位移、缩放与总视口高度（含后卡高度钳制与 scale 露头精确补偿，P1-1）
  const stackLayout = React.useMemo(() => {
    void heightsVersion;
    const heights = visibleToasts.map(
      (item) => heightsMapRef.current.get(item.id) ?? DEFAULT_SLIP_HEIGHT_PX,
    );
    const frontHeight = heights[0] ?? 0;
    const sign = placement.anchorEdge === 'top' ? 1 : -1;

    const offsets: number[] = [];
    const scales: number[] = [];
    const opacities: number[] = [];

    if (stackExpanded) {
      let cursor = 0;
      for (let i = 0; i < visibleToasts.length; i += 1) {
        offsets.push(sign * cursor);
        scales.push(1);
        opacities.push(1);
        cursor += (heights[i] ?? DEFAULT_SLIP_HEIGHT_PX) + EXPANDED_STACK_GAP_PX;
      }
      const totalHeight = Math.max(0, cursor - EXPANDED_STACK_GAP_PX);
      return { offsets, scales, opacities, stackHeight: totalHeight, frontHeight };
    }

    for (let i = 0; i < visibleToasts.length; i += 1) {
      const ownHeight = heights[i] ?? DEFAULT_SLIP_HEIGHT_PX;
      if (i === 0) {
        offsets.push(0);
        scales.push(1);
        opacities.push(1);
      } else {
        const scale = i === 1 ? 0.955 : 0.91;
        const opacity = i === 1 ? 0.9 : 0.72;
        const visibleBackHeight = Math.min(ownHeight, frontHeight);
        const extraAlign = Math.max(0, frontHeight - visibleBackHeight);
        const scaleShrinkCompensation = (1 - scale) * visibleBackHeight;
        offsets.push(
          sign * Math.round(extraAlign + scaleShrinkCompensation + i * COLLAPSED_PEEK_STEP_PX),
        );
        scales.push(scale);
        opacities.push(opacity);
      }
    }

    const collapsedHeight =
      visibleToasts.length === 0
        ? 0
        : frontHeight + Math.max(0, visibleToasts.length - 1) * COLLAPSED_PEEK_STEP_PX;

    return { offsets, scales, opacities, stackHeight: collapsedHeight, frontHeight };
  }, [visibleToasts, stackExpanded, placement.anchorEdge, heightsVersion]);

  const totalVisualHeight =
    stackLayout.stackHeight +
    (overflowCount > 0 ? OVERFLOW_PILL_GAP_PX + OVERFLOW_PILL_HEIGHT_PX : 0);

  // 原生浏览器碰撞提层（Linux 遵循 bugs/0170 统一降级；与 HoverCard 单活租约友好让位与自动恢复，P0-1）
  const wantsPortalElevation =
    placement.useOverlayPortal &&
    visibleToasts.length > 0 &&
    detectHostPlatform() !== 'linux' &&
    isElectronOverlayPortalAvailable();
  const canHoldPortalLease =
    activePortalOwner === null || activePortalOwner === OVERLAY_PORTAL_OWNER_ID;
  const shouldElevatePortal = wantsPortalElevation && canHoldPortalLease;

  useIsomorphicLayoutEffect(() => {
    if (!shouldElevatePortal) {
      setPortalHandle(null);
      if (activePortalOwner === OVERLAY_PORTAL_OWNER_ID) {
        releaseOverlayPortalHost(OVERLAY_PORTAL_OWNER_ID);
      }
      return;
    }
    const handle = acquireOverlayPortalHost(OVERLAY_PORTAL_OWNER_ID);
    setPortalHandle(handle);
  }, [shouldElevatePortal, activePortalOwner]);

  React.useEffect(() => {
    return () => {
      releaseOverlayPortalHost(OVERLAY_PORTAL_OWNER_ID);
    };
  }, []);

  useIsomorphicLayoutEffect(() => {
    if (!portalHandle || !shouldElevatePortal || typeof window === 'undefined') return;
    if (portalHandle.portalWindow.closed) {
      setPortalHandle(null);
      return;
    }
    const height = Math.max(DEFAULT_SLIP_HEIGHT_PX, totalVisualHeight);
    let y: number;
    if (placement.anchorEdge === 'top') {
      y = placement.top ?? 12;
    } else {
      const baseBottom = placement.bottom ?? 14;
      const fontOffset = placement.applyFontScaleBottomOffset
        ? Math.max(0, readUiFontDeltaPx() * 1.5)
        : 0;
      y = Math.max(8, viewportSize.height - baseBottom - fontOffset - height);
    }
    void syncOverlayPortalBounds(OVERLAY_PORTAL_OWNER_ID, {
      x: placement.left,
      y,
      width: placement.width,
      height,
    });
  }, [
    portalHandle,
    shouldElevatePortal,
    placement,
    totalVisualHeight,
    viewportSize.height,
    uiFontSizePx,
  ]);

  const handleFocusCapture = React.useCallback(() => {
    setIsFocused(true);
  }, []);

  const handleBlurCapture = React.useCallback((e: React.FocusEvent<HTMLDivElement>) => {
    const nextFocused = e.relatedTarget as Node | null;
    if (!nextFocused || !e.currentTarget.contains(nextFocused)) {
      setIsFocused(false);
    }
  }, []);

  const stackBody = (
    <div
      className={cn(
        'relative w-full',
        visibleToasts.length > 0 ? 'pointer-events-auto' : 'pointer-events-none',
      )}
      style={{ height: stackLayout.stackHeight }}
    >
      {overflowCount > 0 ? (
        <button
          type="button"
          data-slot="toast-overflow-pill"
          onClick={() => setManualExpanded((prev) => !prev)}
          style={
            placement.anchorEdge === 'top'
              ? { top: stackLayout.stackHeight + OVERFLOW_PILL_GAP_PX, zIndex: 9 }
              : { bottom: stackLayout.stackHeight + OVERFLOW_PILL_GAP_PX, zIndex: 9 }
          }
          className="pointer-events-auto absolute left-1/2 -translate-x-1/2 inline-flex h-6 cursor-pointer items-center rounded-full border border-[var(--popover-border,var(--border))] bg-popover px-2.5 text-[11px] font-medium tabular-nums text-muted-foreground shadow-sm tx-fast select-none hover:text-foreground"
        >
          {t('toast.overflowCount', { count: overflowCount })}
        </button>
      ) : null}

      <AnimatePresence initial={false}>
        {visibleToasts.map((toast, frontIndex) => (
          <ToastItem
            key={toast.id}
            toast={toast}
            frontIndex={frontIndex}
            stackExpanded={stackExpanded}
            stackPaused={stackPaused}
            anchorEdge={placement.anchorEdge}
            swipeDirection={placement.swipeDirection}
            stackOffsetY={stackLayout.offsets[frontIndex] ?? 0}
            stackScale={stackLayout.scales[frontIndex] ?? 1}
            stackOpacity={stackLayout.opacities[frontIndex] ?? 1}
            collapsedMaxHeight={stackLayout.frontHeight || undefined}
            effectiveDurationMs={computeEffectiveDurationMs(toast, durationMs)}
            resolvedMotionMode={resolvedMotionMode}
            isWindowVisible={isWindowVisible}
            motionPreset={motionPreset}
            onHeightChange={handleHeightChange}
            onDetailExpandedChange={handleDetailExpandedChange}
            onDismiss={dismissToast}
          />
        ))}
      </AnimatePresence>
    </div>
  );

  if (portalHandle && shouldElevatePortal) {
    return createPortal(
      <div
        ref={viewportRef}
        data-slot="toast-viewport"
        data-placement-mode={placement.mode}
        data-anchor-edge={placement.anchorEdge}
        data-stack-expanded={stackExpanded ? 'true' : 'false'}
        data-paused={stackPaused ? 'true' : 'false'}
        data-overlay-portal="true"
        role="region"
        aria-label={t('toast.regionAria')}
        aria-live="polite"
        onMouseEnter={() => {
          if (visibleToasts.length > 0) setIsHovered(true);
        }}
        onMouseLeave={() => setIsHovered(false)}
        onFocusCapture={handleFocusCapture}
        onBlurCapture={handleBlurCapture}
        style={{
          position: 'relative',
          width: placement.width,
          height: totalVisualHeight,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: placement.anchorEdge === 'top' ? 'flex-start' : 'flex-end',
        }}
        className={cn('pointer-events-none select-none', className)}
      >
        {stackBody}
      </div>,
      portalHandle.slotElement,
    );
  }

  const viewportStyle: React.CSSProperties & { '--verdor-toast-bottom'?: string } =
    placement.anchorEdge === 'top'
      ? {
          left: placement.left,
          right: placement.right,
          top: placement.top,
        }
      : {
          left: placement.left,
          width: placement.width,
          '--verdor-toast-bottom': `${placement.bottom ?? 14}px`,
        };

  return (
    <div
      ref={viewportRef}
      data-slot="toast-viewport"
      data-placement-mode={placement.mode}
      data-anchor-edge={placement.anchorEdge}
      data-font-scale-bottom={placement.applyFontScaleBottomOffset ? 'true' : 'false'}
      data-sidebar-dragging={sidebarDragging ? 'true' : 'false'}
      data-stack-expanded={stackExpanded ? 'true' : 'false'}
      data-paused={stackPaused ? 'true' : 'false'}
      role="region"
      aria-label={t('toast.regionAria')}
      aria-live="polite"
      onMouseEnter={() => {
        if (visibleToasts.length > 0) setIsHovered(true);
      }}
      onMouseLeave={() => setIsHovered(false)}
      onFocusCapture={handleFocusCapture}
      onBlurCapture={handleBlurCapture}
      style={viewportStyle}
      className={cn(
        'verdor-toast-viewport pointer-events-none fixed z-[var(--z-toast)] select-none',
        className,
      )}
    >
      {stackBody}
    </div>
  );
};
ToastViewport.displayName = 'ToastViewport';
