/**
 * `[Renderer]` 显式 Opt-in 前台自适应 ETag 条件轮询调度器（单作用域聚合 + 独立焦点六重门控）。
 *
 * @remarks
 * 承接 `design/0078 §9.2`、`spec/0005` 与 `BUG 0203`：
 * - **严守 `BUG 0025` / `0087` 红线**：绝不将窗口 `blur` 写入全局 `useUiStore.isWindowVisible`，
 *   仅在轮询器内部独立观测 `window` `focus`/`blur` 与用户 10 分钟闲置态实现「隐藏/失焦/闲置即停」；
 * - **单作用域共享聚合**：同一 `sliceCacheKey` 被左右双栏（如 `comment_thread` + `entity_sidebar`）
 *   同时订阅时全局仅维护 1 个 `setTimeout`，绝不发出双倍轮询 RPC；
 * - **显式 Opt-in**：仅当节点 `props.polling.enabled === true` 时启用，未声明的第三方插件与不可变切片零自动轮询。
 */

import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';
import { sharedPluginDataSliceCache } from '../viewCache';

// ==============================
// 导出显式轮询配置与元信息契约
// ==============================

/** SDUI 节点显式 Opt-in 轮询配置（源自 `ViewNode.props_json.polling`）。 */
export interface SduiPollingConfig {
  readonly enabled: boolean;
  readonly intervalMs: number;
  readonly minIntervalMs: number;
}

/** 服务端随业务载荷可选下发的轮询控制元信息（独立于 `stale_after_ms` 缓存 TTL）。 */
export interface SduiSlicePollMeta {
  readonly nextIntervalMs?: number;
  readonly stopped?: boolean;
  readonly reason?: string;
}

/** 单个消费者向调度器注册的作用域参数。 */
export interface SlicePollingRegistration {
  readonly sliceCacheKey: string;
  readonly pluginId: string;
  readonly workspaceRoot: string;
  readonly sessionId: string;
  readonly dataKey: string;
  readonly paramsJson: string;
  readonly polling: SduiPollingConfig;
  readonly isSlotVisible: boolean;
  readonly refreshNonce: number;
}

const DEFAULT_POLL_INTERVAL_MS = 30_000;
const DEFAULT_MIN_POLL_INTERVAL_MS = 15_000;
const USER_IDLE_THRESHOLD_MS = 10 * 60 * 1000;
const IDLE_CHECK_INTERVAL_MS = 60_000;
const CONDITIONAL_HINT_KEY = '__verdor_revalidate';

/**
 * 解析节点 `props.polling`：仅当显式声明 `enabled: true` 时返回合法配置，否则返回 `undefined`。
 */
export function parseSduiPollingConfig(raw: unknown): SduiPollingConfig | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  if (rec.enabled !== true) return undefined;
  const rawMin =
    typeof rec.minIntervalMs === 'number' && Number.isFinite(rec.minIntervalMs)
      ? Math.max(5_000, Math.trunc(rec.minIntervalMs))
      : DEFAULT_MIN_POLL_INTERVAL_MS;
  const rawInterval =
    typeof rec.intervalMs === 'number' && Number.isFinite(rec.intervalMs)
      ? Math.max(rawMin, Math.trunc(rec.intervalMs))
      : Math.max(rawMin, DEFAULT_POLL_INTERVAL_MS);
  return {
    enabled: true,
    intervalMs: rawInterval,
    minIntervalMs: rawMin,
  };
}

/**
 * 从切片载荷 JSON 中解析可选 `_pollMeta` 节拍/停止控制元信息。
 */
export function parseSduiSlicePollMeta(payloadJson: string | undefined): SduiSlicePollMeta | null {
  if (!payloadJson || !payloadJson.trim()) return null;
  try {
    const parsed = JSON.parse(payloadJson) as { _pollMeta?: unknown };
    const meta = parsed?._pollMeta;
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
    const rec = meta as Record<string, unknown>;
    const nextIntervalMs =
      typeof rec.nextIntervalMs === 'number' &&
      Number.isFinite(rec.nextIntervalMs) &&
      rec.nextIntervalMs > 0
        ? Math.trunc(rec.nextIntervalMs)
        : undefined;
    const stopped = rec.stopped === true;
    const reason = typeof rec.reason === 'string' && rec.reason.trim() ? rec.reason.trim() : undefined;
    if (nextIntervalMs === undefined && !stopped && !reason) return null;
    return {
      ...(nextIntervalMs !== undefined ? { nextIntervalMs } : {}),
      ...(stopped ? { stopped: true } : {}),
      ...(reason ? { reason } : {}),
    };
  } catch {
    return null;
  }
}

// ==============================
// 私有独立窗口焦点与闲置观测（零修改 isWindowVisible）
// ==============================

interface ConsumerHandle {
  reg: SlicePollingRegistration;
}

interface PollingSlot {
  readonly sliceCacheKey: string;
  readonly consumers: Set<ConsumerHandle>;
  timer: ReturnType<typeof setTimeout> | null;
  inFlight: boolean;
  stopped: boolean;
  nextIntervalMs: number;
  lastRefreshNonce: number;
}

const activeSlots = new Map<string, PollingSlot>();
let globalListenersAttached = false;
let windowFocused = true;
let lastUserActivityMs = Date.now();
let userIdle = false;
let idleCheckTimer: ReturnType<typeof setInterval> | null = null;
let unsubUiStore: (() => void) | null = null;
let unsubConnStore: (() => void) | null = null;

function isEnvironmentFocused(): boolean {
  if (typeof document === 'undefined') return true;
  if (typeof document.hasFocus === 'function') {
    return document.hasFocus();
  }
  return document.visibilityState !== 'hidden';
}

function handleWindowFocus(): void {
  windowFocused = true;
  lastUserActivityMs = Date.now();
  userIdle = false;
  rescheduleAllSlots();
}

function handleWindowBlur(): void {
  windowFocused = false;
  rescheduleAllSlots();
}

function handleUserActivity(): void {
  lastUserActivityMs = Date.now();
  if (userIdle) {
    userIdle = false;
    rescheduleAllSlots();
  }
}

function attachGlobalObservers(): void {
  if (globalListenersAttached) return;
  globalListenersAttached = true;
  windowFocused = isEnvironmentFocused();
  lastUserActivityMs = Date.now();
  userIdle = false;

  if (typeof window !== 'undefined') {
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('pointerdown', handleUserActivity, { passive: true });
    window.addEventListener('keydown', handleUserActivity, { passive: true });
    window.addEventListener('wheel', handleUserActivity, { passive: true });
  }
  idleCheckTimer = setInterval(() => {
    const nextIdle = Date.now() - lastUserActivityMs >= USER_IDLE_THRESHOLD_MS;
    if (nextIdle !== userIdle) {
      userIdle = nextIdle;
      rescheduleAllSlots();
    }
  }, IDLE_CHECK_INTERVAL_MS);

  unsubUiStore = useUiStore.subscribe((state, prev) => {
    if (state.isWindowVisible !== prev.isWindowVisible) {
      rescheduleAllSlots();
    }
  });
  unsubConnStore = useConnectionStore.subscribe((state, prev) => {
    if (state.connection.status !== prev.connection.status) {
      rescheduleAllSlots();
    }
  });
}

function detachGlobalObserversIfEmpty(): void {
  if (!globalListenersAttached || activeSlots.size > 0) return;
  globalListenersAttached = false;
  if (typeof window !== 'undefined') {
    window.removeEventListener('focus', handleWindowFocus);
    window.removeEventListener('blur', handleWindowBlur);
    window.removeEventListener('pointerdown', handleUserActivity);
    window.removeEventListener('keydown', handleUserActivity);
    window.removeEventListener('wheel', handleUserActivity);
  }
  if (idleCheckTimer !== null) {
    clearInterval(idleCheckTimer);
    idleCheckTimer = null;
  }
  unsubUiStore?.();
  unsubUiStore = null;
  unsubConnStore?.();
  unsubConnStore = null;
}

function pickActiveConsumer(slot: PollingSlot): SlicePollingRegistration | null {
  for (const handle of slot.consumers) {
    if (handle.reg.isSlotVisible && handle.reg.polling.enabled) {
      return handle.reg;
    }
  }
  return null;
}

function canSlotPollNow(slot: PollingSlot): SlicePollingRegistration | null {
  if (slot.stopped) return null;
  const activeReg = pickActiveConsumer(slot);
  if (!activeReg) return null;
  if (!windowFocused || userIdle) return null;
  if (!useUiStore.getState().isWindowVisible) return null;
  if (useConnectionStore.getState().connection.status !== 'connected') return null;
  return activeReg;
}

function clearSlotTimer(slot: PollingSlot): void {
  if (slot.timer !== null) {
    clearTimeout(slot.timer);
    slot.timer = null;
  }
}

function applyPollMetaToSlot(slot: PollingSlot, payloadJson: string | undefined, fallbackMinMs: number): void {
  const meta = parseSduiSlicePollMeta(payloadJson);
  if (!meta) return;
  if (meta.stopped) {
    slot.stopped = true;
    clearSlotTimer(slot);
    return;
  }
  if (meta.nextIntervalMs && meta.nextIntervalMs > 0) {
    slot.nextIntervalMs = Math.max(fallbackMinMs, meta.nextIntervalMs);
  }
}

function computeDelayWithPositiveJitter(baseMs: number): number {
  const safeBase = Math.max(5_000, Math.trunc(baseMs));
  // 仅向后叠加 0%~15% 正向抖动，确保绝不早于服务端最小节拍或限流冷却时间。
  const jitter = Math.trunc(safeBase * Math.random() * 0.15);
  return safeBase + jitter;
}

function scheduleSlot(slot: PollingSlot): void {
  clearSlotTimer(slot);
  if (slot.inFlight) return;
  const reg = canSlotPollNow(slot);
  if (!reg) return;

  // 若本地已有最新缓存载荷，同步其 _pollMeta（例如初始加载就拿到了终态 stopped: true 或匿名 stopped）。
  const cached = sharedPluginDataSliceCache.get(slot.sliceCacheKey);
  if (cached?.payloadJson) {
    applyPollMetaToSlot(slot, cached.payloadJson, reg.polling.minIntervalMs);
    if (slot.stopped) return;
  }

  const baseDelay = Math.max(
    reg.polling.minIntervalMs,
    slot.nextIntervalMs || reg.polling.intervalMs,
  );
  const delayMs = computeDelayWithPositiveJitter(baseDelay);

  slot.timer = setTimeout(() => {
    slot.timer = null;
    const latestReg = canSlotPollNow(slot);
    if (!latestReg || !activeSlots.has(slot.sliceCacheKey)) {
      return;
    }
    slot.inFlight = true;
    void usePluginStore
      .getState()
      .queryPluginData({
        pluginId: latestReg.pluginId,
        workspaceRoot: latestReg.workspaceRoot,
        sessionId: latestReg.sessionId,
        dataKey: latestReg.dataKey,
        paramsJson: latestReg.paramsJson,
        revalidateMode: 'conditional',
        conditionalHintKey: CONDITIONAL_HINT_KEY,
      })
      .then((res) => {
        if (!activeSlots.has(slot.sliceCacheKey)) return;
        if (res.errorReason) {
          // 错误或限流时拉长退避节拍（封顶 300s），避免反复撞墙。
          slot.nextIntervalMs = Math.min(
            300_000,
            Math.max(120_000, (slot.nextIntervalMs || latestReg.polling.intervalMs) * 2),
          );
          return;
        }
        const effectivePayload =
          res.payloadJson || sharedPluginDataSliceCache.get(slot.sliceCacheKey)?.payloadJson || '';
        applyPollMetaToSlot(slot, effectivePayload, latestReg.polling.minIntervalMs);
      })
      .catch(() => {
        if (!activeSlots.has(slot.sliceCacheKey)) return;
        slot.nextIntervalMs = Math.min(
          300_000,
          Math.max(120_000, (slot.nextIntervalMs || latestReg.polling.intervalMs) * 2),
        );
      })
      .finally(() => {
        slot.inFlight = false;
        if (activeSlots.has(slot.sliceCacheKey)) {
          scheduleSlot(slot);
        }
      });
  }, delayMs);
}

function rescheduleAllSlots(): void {
  for (const slot of activeSlots.values()) {
    scheduleSlot(slot);
  }
}

// ==============================
// 导出调度器订阅入口与测试重置辅助
// ==============================

/**
 * 向单作用域聚合调度器注册一个显式 Opt-in 轮询消费者。
 *
 * @returns 更新注册参数与退订清理句柄
 */
export function registerSlicePollingConsumer(initialReg: SlicePollingRegistration): {
  readonly update: (nextReg: SlicePollingRegistration) => void;
  readonly unregister: () => void;
} {
  attachGlobalObservers();
  const handle: ConsumerHandle = { reg: initialReg };
  let slot = activeSlots.get(initialReg.sliceCacheKey);
  if (!slot) {
    slot = {
      sliceCacheKey: initialReg.sliceCacheKey,
      consumers: new Set(),
      timer: null,
      inFlight: false,
      stopped: false,
      nextIntervalMs: initialReg.polling.intervalMs,
      lastRefreshNonce: initialReg.refreshNonce,
    };
    activeSlots.set(initialReg.sliceCacheKey, slot);
  }
  slot.consumers.add(handle);
  if (initialReg.refreshNonce !== slot.lastRefreshNonce) {
    slot.lastRefreshNonce = initialReg.refreshNonce;
    slot.stopped = false;
    slot.nextIntervalMs = initialReg.polling.intervalMs;
  }
  scheduleSlot(slot);

  return {
    update: (nextReg) => {
      handle.reg = nextReg;
      const curSlot = activeSlots.get(initialReg.sliceCacheKey);
      if (!curSlot) return;
      if (nextReg.refreshNonce !== curSlot.lastRefreshNonce) {
        curSlot.lastRefreshNonce = nextReg.refreshNonce;
        curSlot.stopped = false;
        curSlot.nextIntervalMs = nextReg.polling.intervalMs;
      }
      scheduleSlot(curSlot);
    },
    unregister: () => {
      const curSlot = activeSlots.get(initialReg.sliceCacheKey);
      if (!curSlot) return;
      curSlot.consumers.delete(handle);
      if (curSlot.consumers.size === 0) {
        clearSlotTimer(curSlot);
        activeSlots.delete(initialReg.sliceCacheKey);
        detachGlobalObserversIfEmpty();
      } else {
        scheduleSlot(curSlot);
      }
    },
  };
}

/** 仅供单元测试观测当前活跃调度槽数量。 */
export function getActivePollingSlotCountForTests(): number {
  return activeSlots.size;
}

/** 仅供单元测试重置调度器状态与全局监听器。 */
export function resetPollingSchedulerForTests(): void {
  for (const slot of activeSlots.values()) {
    clearSlotTimer(slot);
  }
  activeSlots.clear();
  detachGlobalObserversIfEmpty();
  windowFocused = true;
  userIdle = false;
  lastUserActivityMs = Date.now();
}
