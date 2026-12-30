/**
 * `[Renderer]` macOS 神奇效果（Genie）消息发射动效原语与全视口飞行覆盖层。
 *
 * @remarks
 * 严格遵循 `spec/0008`、`spec/0018` 与 `spec/0020`：
 * - **零业务 Store 耦合**：仅通过 `useUiStore` 读取全局动效档位（`resolvedMotionMode`）与窗口可见态
 *   （`isWindowVisible`），绝不引入业务领域 Store 或 IPC 调用；
 * - **100% 语义令牌且无边框干扰**：SVG 轮廓纯填充 `var(--secondary)`（无 `stroke` 边框、无外发光），
 *   与落位后的真实用户消息气泡做到静谧无缝融合；
 * - **无断层目标接力 + 每帧实时追踪**：当首条消息由 `FirstMessage` 在飞行中途无缝替换为真实回合
 *   `UserMessageBlock` 时，在途飞行直接接力追踪新气泡 DOM，并每帧动态读取 `getBoundingClientRect()`，
 *   彻底杜绝半空被提前中断或落位跳闪；
 * - **无障碍与离屏降级**：`'reduced'` 档自动退化为 `<= 120ms` 原地轻量淡入；`'off'` 档或窗口不可见时
 *   零帧跳过并立即显现目标气泡，绝不遗留透明元素或残留 rAF 循环。
 */

import * as React from 'react';
import { resolveEffectiveMotionMode, type ResolvedMotionMode } from '@/lib/motion';
import { useUiStore } from '@/stores/ui.store';
import {
  buildGenieFrame,
  computeGenieHandoffState,
  GENIE_CROSSFADE_START,
  GENIE_MASK_FADE,
  parseCssColorAlpha,
} from './magic-send-genie-geometry';

// ==============================
// 导出常量、状态队列与触发参数契约
// ==============================

/** macOS Genie 飞行标准时长（单位：`ms`，`full` 动效档位）。 */
export const MAGIC_SEND_GENIE_DURATION_MS = 460;

/** `'reduced'` 减弱动效档位的纯淡入时长（单位：`ms`）。 */
export const MAGIC_SEND_GENIE_REDUCED_DURATION_MS = 120;

/** 待发消息登记记录的过期时间（单位：`ms`），防止陈旧队列误触历史加载气泡。 */
const PENDING_GENIE_TTL_MS = 4500;

/** 发送按钮微后坐脉冲类名保持时长（单位：`ms`）。 */
const SEND_BTN_LAUNCH_CLASS_MS = 420;

/** 视口坐标系下的纯矩形几何快照（用于跨渲染预捕获队列项或按钮发射起点）。 */
export type GenieRect = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom' | 'width' | 'height'>;

/** 登记待发 Genie 消息时的可选精准匹配与起点锚定配置。 */
export interface PendingGenieOptions {
  /** 可选服务端持久化消息 ID 或客户端指令 ID；提供时仅与同 ID 目标气泡 1:1 匹配，避免同文案消息误触并支持纯附件消息。 */
  readonly messageId?: string;
  /** 可选预先捕获的发射起点矩形（例如插入/排队消息自顶沿托盘移除前的最后可见位置）。 */
  readonly sourceRect?: GenieRect;
  /** 可选用于触发轻脉冲的发射源按钮元素。 */
  readonly pulseEl?: HTMLElement | null;
  /**
   * 本次发射动画播放期间是否推迟显示时间线底部实时状态行（`active-turn-live-indicator`）。
   * 默认 `true`；对话运行中插队 Steer 可显式传 `false`，避免闪烁已常驻的底部状态行。
   */
  readonly blocksLiveIndicator?: boolean;
}

/**
 * {@link triggerMessageGenieLaunch} 的调用参数。
 */
export interface MessageGenieLaunchOptions {
  /** 待展示的纯文本预览内容（通过 `textContent` 安全注入，绝不解析 HTML）。 */
  readonly text: string;
  /** 目标用户消息气泡 DOM 元素（飞行期间临时隐身，落位瞬间无痕接管）。 */
  readonly targetEl: HTMLElement;
  /** 可选所属会话 ID（用于 `FirstMessage` → `UserMessageBlock` 飞行中途无缝目标接力）。 */
  readonly sessionId?: string | null;
  /** 可选消息 ID（用于纯附件消息或精确匹配中途替换接力）。 */
  readonly messageId?: string | null;
  /** 可选备选消息 ID（如 `clientCmdId`，保障乐观回合升级为服务端真实消息时零断层接力）。 */
  readonly alternateMessageId?: string | null;
  /** 可选发射起点元素；缺省时自动定位当前可见的发送/停止按钮。 */
  readonly sourceEl?: HTMLElement | null;
  /** 可选预先捕获的发射起点矩形（队列托盘已于同一渲染帧卸载时仍可精准起飞）。 */
  readonly sourceRect?: GenieRect;
  /** 可选触发脉冲动画的按钮元素（缺省时若未使用自定义 `sourceRect` 则脉冲 `sourceEl`）。 */
  readonly pulseEl?: HTMLElement | null;
  /** 可选显式覆写动效档位（单测或隔离场景使用）。 */
  readonly motionMode?: ResolvedMotionMode;
  /** 本次飞行是否门控底部实时状态行显示，默认 `true`。 */
  readonly blocksLiveIndicator?: boolean;
  /** 飞行完全落位或降级跳过后的回调。 */
  readonly onLanded?: () => void;
}

interface PendingGenieEntry {
  readonly sessionId: string;
  readonly normalizedText: string;
  readonly messageId?: string;
  readonly sourceRect?: GenieRect;
  readonly pulseEl?: HTMLElement | null;
  readonly blocksLiveIndicator: boolean;
  readonly createdAtMs: number;
}

interface CachedDeliveryOrigin {
  readonly rect: GenieRect;
  readonly capturedAtMs: number;
}

/** 队列项卸载前缓存发射起点矩形的有效期（单位：`ms`，覆盖 16–32ms 帧批拆分窗口）。 */
const RECENT_ORIGIN_TTL_MS = 2500;

interface ActiveGenieFlight {
  readonly sessionId: string;
  readonly normalizedText: string;
  readonly messageIds: readonly string[];
  readonly blocksLiveIndicator: boolean;
  /** 将正在飞行的动画目标无缝移交至新挂载的真实气泡 DOM（返回解除绑定函数）。 */
  readonly attachTarget: (newTargetEl: HTMLElement) => () => void;
  /** 彻底中止并清理飞行 DOM。 */
  readonly cancel: () => void;
}

// 模块级单次待发登记队列、已认领待起飞集合、活跃飞行集合、队列起飞锚点缓存与底栏门控订阅器
const pendingGenieQueue: PendingGenieEntry[] = [];
const claimedPendingEntries = new Set<PendingGenieEntry>();
const activeFlights = new Set<ActiveGenieFlight>();
const recentDeliveryOrigins = new Map<string, CachedDeliveryOrigin>();
const flightStateListeners = new Set<() => void>();
let pendingPruneTimer: number | null = null;
let overlayHostEl: HTMLDivElement | null = null;
let genieClipSeed = 0;

/**
 * 归一化用户消息文本，消除首尾空白与连续空格差异，便于精准匹配待发气泡。
 */
function normalizeGenieText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

function collectCandidateMessageIds(
  ...ids: ReadonlyArray<string | null | undefined>
): string[] {
  const result: string[] = [];
  for (const raw of ids) {
    const clean = (raw ?? '').trim();
    if (clean && !result.includes(clean)) {
      result.push(clean);
    }
  }
  return result;
}

function textsMatchForGenie(a: string, b: string): boolean {
  return a === b || a.startsWith(b) || b.startsWith(a);
}

function notifyFlightStateListeners(): void {
  for (const listener of Array.from(flightStateListeners)) {
    listener();
  }
}

function schedulePendingExpiryPrune(): void {
  if (typeof window === 'undefined') return;
  if (pendingPruneTimer !== null) {
    window.clearTimeout(pendingPruneTimer);
    pendingPruneTimer = null;
  }
  let earliestCreatedAt = Number.POSITIVE_INFINITY;
  for (const entry of pendingGenieQueue) {
    if (entry.createdAtMs < earliestCreatedAt) earliestCreatedAt = entry.createdAtMs;
  }
  for (const entry of claimedPendingEntries) {
    if (entry.createdAtMs < earliestCreatedAt) earliestCreatedAt = entry.createdAtMs;
  }
  if (!Number.isFinite(earliestCreatedAt)) return;
  const delayMs = Math.max(16, earliestCreatedAt + PENDING_GENIE_TTL_MS - Date.now() + 20);
  pendingPruneTimer = window.setTimeout(() => {
    pendingPruneTimer = null;
    if (pruneExpiredPendingEntries(Date.now())) {
      notifyFlightStateListeners();
    }
    schedulePendingExpiryPrune();
  }, delayMs);
}

function pruneExpiredPendingEntries(nowMs: number): boolean {
  let removed = false;
  for (let i = pendingGenieQueue.length - 1; i >= 0; i -= 1) {
    if (nowMs - pendingGenieQueue[i]!.createdAtMs > PENDING_GENIE_TTL_MS) {
      pendingGenieQueue.splice(i, 1);
      removed = true;
    }
  }
  for (const entry of Array.from(claimedPendingEntries)) {
    if (nowMs - entry.createdAtMs > PENDING_GENIE_TTL_MS) {
      claimedPendingEntries.delete(entry);
      removed = true;
    }
  }
  return removed;
}

/**
 * 查找同会话、同文本（或同 `messageId` / `clientCmdId`）且仍在进行中的飞行动画，
 * 供 `FirstMessage` / 乐观气泡 → 真实 `UserMessageBlock` 接力。
 */
function findMatchingActiveFlight(
  sessionId: string | null | undefined,
  rawText: string,
  messageId?: string | null,
  alternateMessageId?: string | null,
): ActiveGenieFlight | null {
  if (activeFlights.size === 0) return null;
  const cleanSessionId = (sessionId ?? '').trim();
  const normalizedText = normalizeGenieText(rawText);
  const candidateIds = collectCandidateMessageIds(messageId, alternateMessageId);
  if (!cleanSessionId || (!normalizedText && candidateIds.length === 0)) return null;
  for (const flight of activeFlights) {
    if (flight.sessionId !== cleanSessionId) continue;
    if (
      candidateIds.length > 0 &&
      flight.messageIds.length > 0 &&
      flight.messageIds.some((id) => candidateIds.includes(id))
    ) {
      return flight;
    }
    if (normalizedText && flight.normalizedText && textsMatchForGenie(flight.normalizedText, normalizedText)) {
      return flight;
    }
    if (!normalizedText && !flight.normalizedText && flight.messageIds.length === 0) {
      return flight;
    }
  }
  return null;
}

/**
 * `[Renderer]` 查询指定会话当前是否存在正在等待起飞或进行中、且需门控底部实时状态行的魔术发送动画。
 */
export function hasBlockingMagicSendGenie(sessionId: string | null | undefined): boolean {
  const cleanSessionId = (sessionId ?? '').trim();
  if (!cleanSessionId) return false;
  const ui = useUiStore.getState();
  if (resolveEffectiveMotionMode(ui.resolvedMotionMode, ui.isWindowVisible) === 'off') {
    return false;
  }
  const nowMs = Date.now();
  for (const flight of activeFlights) {
    if (flight.sessionId === cleanSessionId && flight.blocksLiveIndicator) {
      return true;
    }
  }
  for (const entry of claimedPendingEntries) {
    if (
      entry.sessionId === cleanSessionId &&
      entry.blocksLiveIndicator &&
      nowMs - entry.createdAtMs <= PENDING_GENIE_TTL_MS
    ) {
      return true;
    }
  }
  for (const entry of pendingGenieQueue) {
    if (
      entry.sessionId === cleanSessionId &&
      entry.blocksLiveIndicator &&
      nowMs - entry.createdAtMs <= PENDING_GENIE_TTL_MS
    ) {
      return true;
    }
  }
  return false;
}

/**
 * `[Renderer]` 订阅指定会话的魔术发送动画门控状态；当魔术发射正在进行时返回 `true`，
 * 播送完毕、取消、或处于 `'off'` 动效档位时立即返回 `false`。
 */
export function useHasBlockingMagicSendGenie(sessionId: string | null | undefined): boolean {
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotion = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const [, setVersion] = React.useState(0);
  const currentBlocked =
    effectiveMotion === 'off' ? false : hasBlockingMagicSendGenie(sessionId);
  const renderedBlockedRef = React.useRef(currentBlocked);
  renderedBlockedRef.current = currentBlocked;

  React.useEffect(() => {
    if (effectiveMotion === 'off' || !(sessionId ?? '').trim()) return undefined;
    const onChange = () => {
      setVersion((v) => v + 1);
    };
    flightStateListeners.add(onChange);
    // 兜底捕获渲染期与子组件 layoutEffect 之间发生的降级跳过释放，避免丢失通知导致底栏滞留隐藏。
    if (hasBlockingMagicSendGenie(sessionId) !== renderedBlockedRef.current) {
      setVersion((v) => v + 1);
    }
    return () => {
      flightStateListeners.delete(onChange);
    };
  }, [effectiveMotion, sessionId]);

  return currentBlocked;
}

/**
 * `[Renderer]` 为指定会话登记一条即将发射的用户消息，供紧随其后挂载的气泡一次性消费并触发 Genie 飞行。
 */
export function markPendingGenieMessage(
  sessionId: string | null | undefined,
  text: string,
  options?: PendingGenieOptions,
): void {
  const cleanSessionId = (sessionId ?? '').trim();
  const normalizedText = normalizeGenieText(text);
  const cleanMessageId = (options?.messageId ?? '').trim();
  if (!cleanSessionId || (!normalizedText && !cleanMessageId)) return;
  const nowMs = Date.now();
  pruneExpiredPendingEntries(nowMs);
  if (
    cleanMessageId &&
    pendingGenieQueue.some(
      (entry) => entry.sessionId === cleanSessionId && entry.messageId === cleanMessageId,
    )
  ) {
    return;
  }
  pendingGenieQueue.push({
    sessionId: cleanSessionId,
    normalizedText,
    ...(cleanMessageId ? { messageId: cleanMessageId } : {}),
    ...(options?.sourceRect ? { sourceRect: options.sourceRect } : {}),
    ...(options?.pulseEl !== undefined ? { pulseEl: options.pulseEl } : {}),
    blocksLiveIndicator: options?.blocksLiveIndicator ?? true,
    createdAtMs: nowMs,
  });
  schedulePendingExpiryPrune();
  notifyFlightStateListeners();
}

function takePendingGenieMessage(
  sessionId: string | null | undefined,
  text: string,
  messageId?: string | null,
  alternateMessageId?: string | null,
): PendingGenieEntry | null {
  if (pendingGenieQueue.length === 0) return null;
  const cleanSessionId = (sessionId ?? '').trim();
  const normalizedText = normalizeGenieText(text);
  const candidateIds = collectCandidateMessageIds(messageId, alternateMessageId);
  if (!cleanSessionId || (!normalizedText && candidateIds.length === 0)) return null;
  const nowMs = Date.now();
  pruneExpiredPendingEntries(nowMs);
  const idx = pendingGenieQueue.findIndex((entry) => {
    if (entry.sessionId !== cleanSessionId) return false;
    if (entry.messageId) {
      if (candidateIds.length > 0) {
        return candidateIds.includes(entry.messageId);
      }
      // 兼容不携带 clientCmdId 的首条占位气泡（如旧路径 FirstMessage）按文本认领，飞行仍保留 messageId 供真实气泡无缝接力（P0-3）。
      return Boolean(normalizedText) && textsMatchForGenie(entry.normalizedText, normalizedText);
    }
    return Boolean(normalizedText) && textsMatchForGenie(entry.normalizedText, normalizedText);
  });
  if (idx < 0) return null;
  return pendingGenieQueue.splice(idx, 1)[0] ?? null;
}

/**
 * `[Renderer]` 尝试按会话与文本（或精确 `messageId` / `clientCmdId`）一次性消费待发射记录；
 * 命中后立即出队，确保同一条消息绝不重播二次飞行。
 */
export function consumePendingGenieMessage(
  sessionId: string | null | undefined,
  text: string,
  messageId?: string | null,
  alternateMessageId?: string | null,
): boolean {
  const taken = takePendingGenieMessage(sessionId, text, messageId, alternateMessageId);
  if (!taken) return false;
  schedulePendingExpiryPrune();
  notifyFlightStateListeners();
  return true;
}

/**
 * `[Renderer]` 清空所有未消费的待发记录并安全中止在途飞行（用于测试清理或会话重置）。
 */
export function resetMagicSendGenieState(): void {
  pendingGenieQueue.length = 0;
  claimedPendingEntries.clear();
  recentDeliveryOrigins.clear();
  if (pendingPruneTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(pendingPruneTimer);
    pendingPruneTimer = null;
  }
  for (const flight of Array.from(activeFlights)) {
    flight.cancel();
  }
  activeFlights.clear();
  notifyFlightStateListeners();
}

/**
 * `[Renderer]` 在 `queueUpdated` 卸载队列托盘前预缓存待插入/排队条目的屏幕几何，
 * 供紧随其后（或跨帧批到达）的 `steerCommitted` / `userTurnCommitted` 无缝从原队列位置起飞。
 */
export function rememberDeliveryGenieOrigin(
  deliveryId?: string | null,
  kind: 'steer' | 'follow_up' = 'steer',
): void {
  const rect = queryLiveDeliveryOriginRect(deliveryId, kind);
  if (!rect) return;
  const nowMs = Date.now();
  pruneExpiredDeliveryOrigins(nowMs);
  const cleanId = (deliveryId ?? '').trim();
  if (cleanId) {
    recentDeliveryOrigins.set(`id:${cleanId}`, { rect, capturedAtMs: nowMs });
  }
  recentDeliveryOrigins.set(`kind:${kind}`, { rect, capturedAtMs: nowMs });
}

/**
 * `[Renderer]` 捕获待插入/排队消息确认受理瞬间的 Genie 起飞起点矩形与可选脉冲按钮：
 * 优先取当前可见队列行 → 跨帧预缓存队列行 → 折叠队列摘要条 → 发送/停止按钮 → 输入舱右上沿。
 */
export function captureDeliveryGenieOrigin(
  deliveryId?: string | null,
  kind: 'steer' | 'follow_up' = 'steer',
): { readonly sourceRect?: GenieRect; readonly pulseEl?: HTMLElement | null } {
  const nowMs = Date.now();
  pruneExpiredDeliveryOrigins(nowMs);
  const cleanId = (deliveryId ?? '').trim();
  const liveQueueRect = queryLiveDeliveryOriginRect(cleanId, kind);
  if (liveQueueRect) {
    return { sourceRect: liveQueueRect, pulseEl: null };
  }
  if (cleanId) {
    const cachedById = recentDeliveryOrigins.get(`id:${cleanId}`);
    if (cachedById) {
      recentDeliveryOrigins.delete(`id:${cleanId}`);
      const cachedByKind = recentDeliveryOrigins.get(`kind:${kind}`);
      if (cachedByKind && cachedByKind.capturedAtMs === cachedById.capturedAtMs) {
        recentDeliveryOrigins.delete(`kind:${kind}`);
      }
      return { sourceRect: cachedById.rect, pulseEl: null };
    }
  }
  const cachedByKind = recentDeliveryOrigins.get(`kind:${kind}`);
  if (cachedByKind) {
    recentDeliveryOrigins.delete(`kind:${kind}`);
    return { sourceRect: cachedByKind.rect, pulseEl: null };
  }
  const anchorBtn = findVisibleComposerLaunchAnchor();
  if (anchorBtn) {
    const rect = anchorBtn.getBoundingClientRect();
    if (rect.width >= 4 && rect.height >= 4) {
      return {
        sourceRect: {
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        },
        pulseEl: anchorBtn,
      };
    }
  }
  const card = findLastVisibleElement('[data-slot="composer-floating-card"], [data-slot="composer-bar"]');
  if (card) {
    const rect = card.getBoundingClientRect();
    if (rect.width >= 4 && rect.height >= 4) {
      return { sourceRect: toCompactGenieOriginRect(rect), pulseEl: null };
    }
  }
  return {};
}

// ==============================
// 导出目标气泡挂载 Hook 与飞行发射器
// ==============================

type GenieInitAction =
  | { readonly kind: 'none' }
  | { readonly kind: 'launch'; readonly entry: PendingGenieEntry }
  | { readonly kind: 'handoff'; readonly flight: ActiveGenieFlight };

/**
 * `[Renderer]` 挂载在用户消息气泡上的轻量 Hook：
 * - 优先检测是否有同会话同文本的在途飞行（如 `FirstMessage` 飞行途中被真实 `UserMessageBlock` 替换），
 *   若是则零断层接管目标元素继续飞至落位；
 * - 否则仅在首次挂载且命中一次性待发记录时自动触发 macOS Genie 飞行。
 *
 * @remarks
 * 历史快照恢复、分页加载或切换会话时队列与活跃飞行均为空，仅做 `O(1)` 判空即返回，零性能开销。
 */
export function useMagicSendGenieTarget(
  targetRef: React.RefObject<HTMLElement | null>,
  sessionId: string | null | undefined,
  rawText: string,
  enabled = true,
  messageId?: string | null,
  alternateMessageId?: string | null,
): boolean {
  const initActionRef = React.useRef<GenieInitAction | null>(null);
  if (initActionRef.current === null) {
    if (!enabled) {
      initActionRef.current = { kind: 'none' };
    } else {
      const existingFlight = findMatchingActiveFlight(
        sessionId,
        rawText,
        messageId,
        alternateMessageId,
      );
      if (existingFlight) {
        initActionRef.current = { kind: 'handoff', flight: existingFlight };
      } else {
        const pendingEntry = takePendingGenieMessage(
          sessionId,
          rawText,
          messageId,
          alternateMessageId,
        );
        if (pendingEntry) {
          // 渲染期同步挂入已认领待起飞集合，杜绝渲染到 layoutEffect 之间的 1 帧门控空窗。
          claimedPendingEntries.add(pendingEntry);
          initActionRef.current = { kind: 'launch', entry: pendingEntry };
        } else {
          initActionRef.current = { kind: 'none' };
        }
      }
    }
  }

  React.useLayoutEffect(() => {
    const action = initActionRef.current;
    if (!action) return undefined;
    const el = targetRef.current;
    if (!enabled || !el) {
      if (action.kind === 'launch' && claimedPendingEntries.delete(action.entry)) {
        schedulePendingExpiryPrune();
        notifyFlightStateListeners();
      }
      return undefined;
    }
    if (action.kind === 'none') {
      return findMatchingActiveFlight(
        sessionId,
        rawText,
        messageId,
        alternateMessageId,
      )?.attachTarget(el);
    }

    // StrictMode 重放布局效果时接回原飞行，后续更新不能再次触发 launch。
    const flight = action.kind === 'handoff'
      ? action.flight
      : findMatchingActiveFlight(sessionId, rawText, messageId, alternateMessageId);
    const launchEntry = action.kind === 'launch' ? action.entry : null;
    initActionRef.current = { kind: 'none' };
    if (flight) {
      if (launchEntry && claimedPendingEntries.delete(launchEntry)) {
        schedulePendingExpiryPrune();
      }
      return flight.attachTarget(el);
    }

    const cleanup = triggerMessageGenieLaunch({
      text: rawText,
      targetEl: el,
      sessionId,
      messageId: launchEntry?.messageId ?? messageId,
      alternateMessageId:
        launchEntry?.messageId && messageId && launchEntry.messageId !== messageId
          ? messageId
          : alternateMessageId,
      ...(launchEntry
        ? {
            sourceRect: launchEntry.sourceRect,
            pulseEl: launchEntry.pulseEl,
            blocksLiveIndicator: launchEntry.blocksLiveIndicator,
          }
        : {}),
    });
    // 无论实际起飞（已登记 activeFlights）还是降级跳过，均在此释放已认领占位并同步通知底栏门控。
    if (launchEntry && claimedPendingEntries.delete(launchEntry)) {
      schedulePendingExpiryPrune();
      notifyFlightStateListeners();
    }
    return cleanup;
  }, [alternateMessageId, enabled, messageId, rawText, sessionId, targetRef]);

  return initActionRef.current !== null && initActionRef.current.kind !== 'none';
}

/**
 * `[Renderer]` 从发送按钮或待发队列起飞点向目标用户气泡发射一次 macOS 神奇效果（Genie）曲线飞行动画。
 *
 * @returns 用于解除初始目标绑定（若后续有真实气泡接力则无缝续飞）的清理函数。
 */
export function triggerMessageGenieLaunch({
  text,
  targetEl,
  sessionId,
  messageId,
  alternateMessageId,
  sourceEl,
  sourceRect,
  pulseEl,
  motionMode,
  blocksLiveIndicator = true,
  onLanded,
}: MessageGenieLaunchOptions): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    onLanded?.();
    return () => {};
  }

  const ui = useUiStore.getState();
  const effectiveMotion = resolveEffectiveMotionMode(
    motionMode ?? ui.resolvedMotionMode,
    ui.isWindowVisible,
  );

  if (effectiveMotion === 'off' || typeof window.requestAnimationFrame !== 'function') {
    targetEl.style.opacity = '';
    onLanded?.();
    return () => {};
  }

  const flightMessageIds = collectCandidateMessageIds(messageId, alternateMessageId);

  // `'reduced'` 减弱动效档：零形变、零长距离飞行，仅执行 <= 120ms 原地轻量淡入并同步纳入活跃飞行门控
  if (effectiveMotion === 'reduced') {
    let finished = false;
    let currentEl: HTMLElement | null = targetEl;
    let rafId = 0;
    let timer = 0;

    const finishReduced = (invokeCallback: boolean) => {
      if (finished) return;
      finished = true;
      activeFlights.delete(reducedFlightHandle);
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (timer) {
        window.clearTimeout(timer);
        timer = 0;
      }
      if (currentEl) {
        currentEl.style.transition = '';
        currentEl.style.opacity = '';
        currentEl = null;
      }
      notifyFlightStateListeners();
      if (invokeCallback) {
        onLanded?.();
      }
    };

    const reducedFlightHandle: ActiveGenieFlight = {
      sessionId: (sessionId ?? '').trim(),
      normalizedText: normalizeGenieText(text),
      messageIds: flightMessageIds,
      blocksLiveIndicator,
      attachTarget: (newEl) => {
        if (finished) {
          newEl.style.opacity = '';
          return () => {};
        }
        if (currentEl && currentEl !== newEl) {
          currentEl.style.transition = '';
          currentEl.style.opacity = '';
        }
        currentEl = newEl;
        newEl.style.transition = `opacity ${MAGIC_SEND_GENIE_REDUCED_DURATION_MS}ms ease-out`;
        newEl.style.opacity = '1';
        return () => {
          if (currentEl === newEl) {
            newEl.style.transition = '';
            newEl.style.opacity = '';
            currentEl = null;
          }
        };
      },
      cancel: () => finishReduced(false),
    };

    activeFlights.add(reducedFlightHandle);
    notifyFlightStateListeners();
    targetEl.style.opacity = '0';
    targetEl.style.transition = `opacity ${MAGIC_SEND_GENIE_REDUCED_DURATION_MS}ms ease-out`;
    rafId = window.requestAnimationFrame(() => {
      if (finished || !currentEl) return;
      currentEl.style.opacity = '1';
    });
    timer = window.setTimeout(() => {
      finishReduced(true);
    }, MAGIC_SEND_GENIE_REDUCED_DURATION_MS + 20);
    return () => {
      finishReduced(false);
    };
  }

  const host = overlayHostEl;
  const resolvedSourceEl = sourceRect ? null : (sourceEl ?? findVisibleComposerLaunchAnchor());
  if (!host || (!sourceRect && !resolvedSourceEl)) {
    targetEl.style.opacity = '';
    onLanded?.();
    return () => {};
  }

  const initialTargetRect = targetEl.getBoundingClientRect();
  const srcRect = sourceRect ?? resolvedSourceEl!.getBoundingClientRect();
  const viewportHeight = window.innerHeight || 0;
  const isTargetOffscreen =
    viewportHeight > 0 &&
    (initialTargetRect.bottom < -120 || initialTargetRect.top > viewportHeight + 240);
  if (
    isTargetOffscreen ||
    initialTargetRect.width < 4 ||
    initialTargetRect.height < 4 ||
    srcRect.width < 4 ||
    srcRect.height < 4
  ) {
    targetEl.style.opacity = '';
    onLanded?.();
    return () => {};
  }

  // 发送按钮触发一次性物理微后坐与墨绿波纹环（队列托盘起飞时避免向已卸载行写类名）
  const resolvedPulseEl = pulseEl !== undefined ? pulseEl : resolvedSourceEl;
  if (resolvedPulseEl && resolvedPulseEl.isConnected) {
    triggerSendButtonPulse(resolvedPulseEl);
  }

  // 动态目标引用：支持飞行中途由 FirstMessage / 乐观回合无缝交接给真实 UserMessageBlock，绝不半空闪断
  let currentTargetEl: HTMLElement | null = targetEl;
  let savedTargetOpacity = targetEl.style.opacity;
  let activeTargetOpacity = '0';
  let detachedAtMs: number | null = null;
  targetEl.style.opacity = activeTargetOpacity;

  let lastRect = {
    left: initialTargetRect.left,
    top: initialTargetRect.top,
    right: initialTargetRect.right,
    bottom: initialTargetRect.bottom,
    width: initialTargetRect.width,
    height: initialTargetRect.height,
  };

  const neck = {
    right: srcRect.right - srcRect.width * 0.14,
    width: Math.max(8, srcRect.width * 0.6),
    y: srcRect.top + srcRect.height / 2,
  };
  let borderRadiusPx = 12;
  let isOpaqueBackground = true;
  let hasBorder = false;
  let isCompositeTarget = false;

  const clipId = `verdor-genie-clip-${++genieClipSeed}`;
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('class', 'verdor-genie-svg');
  svg.setAttribute('width', String(window.innerWidth));
  svg.setAttribute('height', String(window.innerHeight));
  svg.setAttribute('viewBox', `0 0 ${window.innerWidth} ${window.innerHeight}`);
  svg.setAttribute('aria-hidden', 'true');

  const defs = document.createElementNS(svgNS, 'defs');
  const clipPath = document.createElementNS(svgNS, 'clipPath');
  clipPath.setAttribute('id', clipId);
  const clipShape = document.createElementNS(svgNS, 'path');
  clipPath.appendChild(clipShape);
  defs.appendChild(clipPath);
  svg.appendChild(defs);

  const shapePath = document.createElementNS(svgNS, 'path');
  shapePath.setAttribute('class', 'verdor-genie-shape');
  svg.appendChild(shapePath);

  const foreignObject = document.createElementNS(svgNS, 'foreignObject');
  foreignObject.setAttribute('clip-path', `url(#${clipId})`);
  foreignObject.setAttribute('x', '0');
  foreignObject.setAttribute('y', '0');
  foreignObject.setAttribute('width', String(window.innerWidth));
  foreignObject.setAttribute('height', String(window.innerHeight));

  const textLayer = document.createElement('div');
  textLayer.className = 'verdor-genie-text-layer';
  textLayer.style.opacity = '0';

  const foText = document.createElement('div');
  foText.className = 'verdor-genie-text';
  foText.inert = true;

  // 内缩 1px 精确边框层：以 2x 线宽配合 clipPath 裁掉外半边，落位瞬间与 CSS box-sizing: border-box 1px 边框逐像素贴合
  const borderPath = document.createElementNS(svgNS, 'path');
  borderPath.setAttribute('class', 'verdor-genie-border');
  borderPath.setAttribute('clip-path', `url(#${clipId})`);
  borderPath.style.opacity = '0';

  // 克隆完整气泡壳体（保留原有全部 className 与子节点，支持单/多子节点、Steer 标题+正文以及顶部媒体堆叠复合容器；
  // 仅将最外层背景与边框色置透明交由外层 SVG 动态形变路径绘制），保证交接前后排版与字距 0px 偏差。
  const syncPreview = (bubble: HTMLElement, rect: DOMRect) => {
    const style = window.getComputedStyle(bubble);
    isCompositeTarget = bubble.dataset.genieComposite === 'true';

    if (isCompositeTarget) {
      // 复合目标（气泡上方媒体堆叠 + 文字气泡，或纯媒体堆叠）：
      // 内部卡片与气泡保留各自真实背景/阴影/缩略图，SVG 外轮廓仅作细颈丝带并在内容展开时淡出，抵达即同帧原子交接。
      borderRadiusPx = 12;
      shapePath.style.fill = '';
      isOpaqueBackground = false;
      borderPath.style.stroke = 'none';
      borderPath.style.strokeWidth = '0px';
      hasBorder = false;
    } else {
      borderRadiusPx = parseFloat(style.borderRadius) || 12;

      const bgColor = (style.backgroundColor || '').trim();
      const bgAlpha = parseCssColorAlpha(bgColor);
      if (bgColor && bgAlpha > 0) {
        shapePath.style.fill = bgColor;
        isOpaqueBackground = bgAlpha >= 0.99;
      } else {
        shapePath.style.fill = '';
        isOpaqueBackground = true;
      }

      const borderWidth = parseFloat(style.borderTopWidth) || 0;
      const borderColor = (style.borderTopColor || '').trim();
      if (borderWidth > 0 && borderColor && parseCssColorAlpha(borderColor) > 0) {
        borderPath.style.stroke = borderColor;
        borderPath.style.strokeWidth = `${borderWidth * 2}px`;
        hasBorder = true;
      } else {
        borderPath.style.stroke = 'none';
        borderPath.style.strokeWidth = '0px';
        hasBorder = false;
      }
    }

    if (bubble.childNodes.length > 0 && rect.width > 0) {
      const clonedBubble = bubble.cloneNode(true) as HTMLElement;
      sanitizeClonedPreviewTree(clonedBubble);
      clonedBubble.style.margin = '0';
      clonedBubble.style.width = `${rect.width}px`;
      clonedBubble.style.height = `${rect.height}px`;
      clonedBubble.style.maxWidth = 'none';
      clonedBubble.style.minWidth = '0';
      clonedBubble.style.boxSizing = 'border-box';
      clonedBubble.style.overflow = isCompositeTarget ? 'visible' : 'hidden';
      clonedBubble.style.background = 'transparent';
      clonedBubble.style.backgroundColor = 'transparent';
      clonedBubble.style.borderColor = 'transparent';
      clonedBubble.style.boxShadow = 'none';
      clonedBubble.style.opacity = '1';
      clonedBubble.style.transform = 'none';
      clonedBubble.style.transition = 'none';
      clonedBubble.style.animation = 'none';
      clonedBubble.style.pointerEvents = 'none';
      foText.replaceChildren(clonedBubble);
      foText.style.width = `${rect.width}px`;
      foText.style.height = `${rect.height}px`;
      foText.style.left = '0';
      foText.style.top = '0';
      foText.style.padding = '0';
      foText.style.whiteSpace = 'normal';
    } else {
      foText.style.font = style.font;
      foText.style.letterSpacing = style.letterSpacing;
      foText.textContent = text;
      foText.style.width = `${rect.width}px`;
      foText.style.height = '';
      foText.style.left = '0';
      foText.style.top = '0';
      foText.style.padding = [
        `calc(${style.paddingTop} + ${style.borderTopWidth})`,
        `calc(${style.paddingRight} + ${style.borderRightWidth})`,
        `calc(${style.paddingBottom} + ${style.borderBottomWidth})`,
        `calc(${style.paddingLeft} + ${style.borderLeftWidth})`,
      ].join(' ');
      foText.style.whiteSpace = 'pre-wrap';
    }
  };
  textLayer.appendChild(foText);
  syncPreview(targetEl, initialTargetRect);
  foreignObject.appendChild(textLayer);
  svg.appendChild(foreignObject);
  svg.appendChild(borderPath);
  host.appendChild(svg);

  const startTime = performance.now();
  let rafId = 0;
  let finished = false;

  const restoreCurrentTarget = () => {
    if (currentTargetEl) {
      currentTargetEl.style.opacity = savedTargetOpacity;
      currentTargetEl = null;
    }
  };

  const finishFlight = (invokeCallback: boolean) => {
    if (finished) return;
    finished = true;
    activeTargetOpacity = '';
    activeFlights.delete(flightHandle);
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    // 先恢复真实气泡完全可见，再同帧移除 SVG 幻影，确保 0 帧空档零闪烁；随后通知底栏门控解除
    restoreCurrentTarget();
    svg.remove();
    notifyFlightStateListeners();
    if (invokeCallback) {
      onLanded?.();
    }
  };

  const attachTarget = (newTargetEl: HTMLElement): (() => void) => {
    if (finished) {
      newTargetEl.style.opacity = '';
      return () => {};
    }
    // 若先前绑定了旧元素（如 FirstMessage 或乐观回合），安全恢复其样式后无缝接管新元素
    if (currentTargetEl && currentTargetEl !== newTargetEl) {
      currentTargetEl.style.opacity = savedTargetOpacity;
    }
    currentTargetEl = newTargetEl;
    detachedAtMs = null;
    savedTargetOpacity = newTargetEl.style.opacity;
    // 继承当前飞行帧的真实目标透明度：若已进入交接段，新挂载的真实气泡保持可见，杜绝中途替换闪黑 1 帧
    newTargetEl.style.opacity = activeTargetOpacity;

    const nextRect = newTargetEl.getBoundingClientRect();
    if (nextRect.width >= 4 && nextRect.height >= 4) {
      lastRect = {
        left: nextRect.left,
        top: nextRect.top,
        right: nextRect.right,
        bottom: nextRect.bottom,
        width: nextRect.width,
        height: nextRect.height,
      };
      syncPreview(newTargetEl, nextRect);
    }

    return () => {
      if (currentTargetEl === newTargetEl) {
        newTargetEl.style.opacity = savedTargetOpacity;
        currentTargetEl = null;
        detachedAtMs = performance.now();
      }
    };
  };

  const flightHandle: ActiveGenieFlight = {
    sessionId: (sessionId ?? '').trim(),
    normalizedText: normalizeGenieText(text),
    messageIds: flightMessageIds,
    blocksLiveIndicator,
    attachTarget,
    cancel: () => finishFlight(false),
  };
  activeFlights.add(flightHandle);
  notifyFlightStateListeners();

  const step = (now: number) => {
    if (finished) return;

    // 若旧元素卸载后超过 80ms 仍无新气泡接力（例如切离当前会话），立即静默收尾避免跨会话残影
    if (!currentTargetEl && detachedAtMs !== null) {
      if (now - detachedAtMs > 80) finishFlight(false);
      else rafId = window.requestAnimationFrame(step);
      return;
    }

    // 每帧实时读取最新目标矩形，仅当尺寸实质变化（>0.5px）时才重克隆预览，避免亚像素抖动触发重绘闪烁
    if (currentTargetEl && currentTargetEl.isConnected) {
      const liveRect = currentTargetEl.getBoundingClientRect();
      if (liveRect.width >= 4 && liveRect.height >= 4) {
        if (
          Math.abs(liveRect.width - lastRect.width) > 0.5 ||
          Math.abs(liveRect.height - lastRect.height) > 0.5
        ) {
          syncPreview(currentTargetEl, liveRect);
        }
        lastRect = {
          left: liveRect.left,
          top: liveRect.top,
          right: liveRect.right,
          bottom: liveRect.bottom,
          width: liveRect.width,
          height: liveRect.height,
        };
      }
    }

    const rawT = Math.max(0, Math.min(1, (now - startTime) / MAGIC_SEND_GENIE_DURATION_MS));
    const handoff = computeGenieHandoffState(rawT, isOpaqueBackground);

    if (handoff.shouldFinish) {
      finishFlight(true);
      return;
    }

    const { d, preview, topY } = buildGenieFrame(neck, lastRect, borderRadiusPx, rawT);

    shapePath.setAttribute('d', d);
    clipShape.setAttribute('d', d);
    if (isCompositeTarget) {
      const ribbonOpacity =
        rawT >= GENIE_CROSSFADE_START
          ? 0
          : handoff.shapeOpacity * Math.max(0, 1 - preview.opacity) * 0.85;
      shapePath.style.opacity = String(ribbonOpacity);
    } else {
      shapePath.style.opacity = String(handoff.shapeOpacity);
    }

    if (hasBorder) {
      borderPath.setAttribute('d', d);
      borderPath.style.opacity = String(handoff.borderOpacity);
    }

    textLayer.style.width = `${lastRect.width}px`;
    textLayer.style.height = `${lastRect.height}px`;
    if (rawT >= GENIE_CROSSFADE_START) {
      // 已完全贴合目标：移除 scale 与 mask 合成，保持与真实气泡 0px 对齐并仅由顶层平滑淡出
      textLayer.style.transform = `translate3d(${lastRect.left}px, ${lastRect.top}px, 0)`;
      textLayer.style.maskImage = 'none';
      textLayer.style.opacity = '1';
    } else {
      // 等比缩放且与轮廓共用裁切路径，颈部未舒展前不显示预览。
      textLayer.style.transform = `translate3d(${preview.x}px, ${topY}px, 0) scale(${preview.scale})`;
      textLayer.style.maskImage = `linear-gradient(black ${preview.reveal - GENIE_MASK_FADE}px, transparent ${preview.reveal}px)`;
      textLayer.style.opacity = String(preview.opacity);
    }

    svg.style.opacity = String(handoff.svgOpacity);
    activeTargetOpacity = handoff.targetOpacity >= 1 ? '1' : String(handoff.targetOpacity);
    if (currentTargetEl) {
      currentTargetEl.style.opacity = activeTargetOpacity;
    }

    rafId = window.requestAnimationFrame(step);
  };

  rafId = window.requestAnimationFrame(step);

  // 初始元素卸载时仅解绑旧目标引用，允许同会话同文本的 UserMessageBlock 接力续飞至终帧
  return () => {
    if (currentTargetEl === targetEl) {
      targetEl.style.opacity = savedTargetOpacity;
      currentTargetEl = null;
      detachedAtMs = performance.now();
    }
  };
}

// ==============================
// 导出全视口飞行覆盖层组件
// ==============================

function setMagicSendGenieOverlayHost(node: HTMLDivElement | null): void {
  overlayHostEl = node;
  if (!node) {
    for (const flight of Array.from(activeFlights)) {
      flight.cancel();
    }
    activeFlights.clear();
    notifyFlightStateListeners();
  }
}

/**
 * `[Renderer]` 承载 macOS Genie 飞行幻影的全视口无阻挡覆盖层（在工作台根壳层挂载一次即可）。
 */
export const MagicSendGenieOverlay: React.FC = React.memo(function MagicSendGenieOverlay() {
  return (
    <div
      ref={setMagicSendGenieOverlayHost}
      data-slot="magic-send-genie-layer"
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[var(--z-popover)] overflow-hidden select-none"
    />
  );
});
MagicSendGenieOverlay.displayName = 'MagicSendGenieOverlay';

// ==============================
// 私有 DOM 辅助函数
// ==============================

function pruneExpiredDeliveryOrigins(nowMs: number): void {
  for (const [key, entry] of recentDeliveryOrigins) {
    if (nowMs - entry.capturedAtMs > RECENT_ORIGIN_TTL_MS) {
      recentDeliveryOrigins.delete(key);
    }
  }
}

function findLastVisibleElement(selector: string): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const candidates = document.querySelectorAll<HTMLElement>(selector);
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const el = candidates[i]!;
    const rect = el.getBoundingClientRect();
    if (rect.width >= 4 && rect.height >= 4) {
      return el;
    }
  }
  return null;
}

function toCompactGenieOriginRect(rect: DOMRect | GenieRect): GenieRect {
  if (rect.width <= 48 && rect.height <= 48) {
    return {
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
    };
  }
  const width = 30;
  const height = Math.min(28, Math.max(20, rect.height));
  const right = Math.max(rect.left + width, rect.right - 10);
  const left = right - width;
  const top = rect.top + (rect.height - height) / 2;
  return {
    left,
    right,
    top,
    bottom: top + height,
    width,
    height,
  };
}

function queryLiveDeliveryOriginRect(
  deliveryId?: string | null,
  kind: 'steer' | 'follow_up' = 'steer',
): GenieRect | null {
  if (typeof document === 'undefined') return null;
  const cleanId = (deliveryId ?? '').trim();
  const queueItems = document.querySelectorAll<HTMLElement>('[data-slot="remote-queue-item"]');
  if (cleanId) {
    for (let i = queueItems.length - 1; i >= 0; i -= 1) {
      const el = queueItems[i]!;
      if (el.dataset.deliveryId !== cleanId) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width >= 4 && rect.height >= 4) {
        return toCompactGenieOriginRect(rect);
      }
    }
  }
  for (let i = 0; i < queueItems.length; i += 1) {
    const el = queueItems[i]!;
    if (el.dataset.deliveryKind !== kind) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width >= 4 && rect.height >= 4) {
      return toCompactGenieOriginRect(rect);
    }
  }
  const fallbackQueue = findLastVisibleElement(
    '[data-slot="remote-queue-item"], [data-slot="remote-queue-bar"], [data-slot="queued-messages-expand-row"]',
  );
  if (fallbackQueue) {
    return toCompactGenieOriginRect(fallbackQueue.getBoundingClientRect());
  }
  return null;
}

function findVisibleComposerLaunchAnchor(): HTMLElement | null {
  return (
    findLastVisibleElement('[data-slot="composer-send-btn"]') ??
    findLastVisibleElement('[data-slot="composer-interrupt-btn"]')
  );
}

function triggerSendButtonPulse(btn: HTMLElement): void {
  btn.classList.remove('verdor-send-btn-launching');
  void btn.offsetWidth;
  btn.classList.add('verdor-send-btn-launching');
  window.setTimeout(() => {
    btn.classList.remove('verdor-send-btn-launching');
  }, SEND_BTN_LAUNCH_CLASS_MS);
}

/** 清理克隆预览子树中的唯一标识与测试定位槽位，避免与真实消息 DOM 冲突。 */
function sanitizeClonedPreviewTree(root: Element): void {
  root.removeAttribute('id');
  root.removeAttribute('data-slot');
  root.querySelectorAll('[id],[data-slot]').forEach((node) => {
    node.removeAttribute('id');
    node.removeAttribute('data-slot');
  });
}
