/**
 * `[Renderer]` 本地电脑控制（Computer Use）窗口预锁定、活跃租约、120 秒交还提醒与桥接状态仓库。
 *
 * @remarks
 * 统一托管主窗口输入框与设置面板读取的本机电脑控制状态；当在纯浏览器（Web）或远程连接模式下，
 * `getVerdorClient().computer` 为空或 `localTransportReady` 为 `false`，所有读取操作均安全降级。
 */

import { create } from 'zustand';
import type {
  ComputerActionResult,
  ComputerArmedWindowSelection,
  ComputerConfirmDecision,
  ComputerConfirmRequest,
  ComputerControlStatusSnapshot,
  ComputerEligibleWindow,
  ComputerHandbackHint,
  ComputerLeaseStatus,
  ComputerPermissionKind,
} from '@shared/types/computer';
import { getVerdorClient } from '@/platform/runtime';

// ==============================
// 导出常量与会话键辅助函数
// ==============================

/** 欢迎态（尚未创建持久化会话 ID）使用的本机临时窗口锁定键。 */
export const WELCOME_ARMED_SESSION_KEY = '__welcome__';

/** 将可选会话 ID 规范化为窗口锁定索引键。 */
export function resolveArmedSessionKey(sessionId?: string | null): string {
  const trimmed = typeof sessionId === 'string' ? sessionId.trim() : '';
  return trimmed || WELCOME_ARMED_SESSION_KEY;
}

// ==============================
// 导出电脑控制 Store 状态模型
// ==============================

/** `[Renderer]` 本机电脑控制（Computer Use）授权窗口、租约状态与人工接管提示 Zustand Store 状态契约（`design/0062`）。 */
export interface ComputerStoreState {
  readonly status: ComputerControlStatusSnapshot | null;
  readonly windows: readonly ComputerEligibleWindow[];
  readonly armedBySession: Readonly<Record<string, ComputerArmedWindowSelection>>;
  readonly activeLease: ComputerLeaseStatus | null;
  readonly handbackHint: ComputerHandbackHint | null;
  readonly pendingLocalConfirm: ComputerConfirmRequest | null;
  readonly loadingWindows: boolean;
  readonly loadingStatus: boolean;
  readonly windowsError: string | null;

  getArmedWindow: (sessionId?: string | null) => ComputerArmedWindowSelection | null;
  refreshStatus: (sessionId?: string) => Promise<ComputerControlStatusSnapshot | null>;
  refreshWindows: () => Promise<readonly ComputerEligibleWindow[]>;
  armWindowForTurn: (
    sessionId: string | null | undefined,
    win: ComputerEligibleWindow,
  ) => Promise<ComputerArmedWindowSelection | null>;
  clearArmedWindow: (sessionId?: string | null) => Promise<void>;
  clearArmedWindowLocal: (sessionId?: string | null) => void;
  confirmHandback: (leaseId: string) => Promise<ComputerActionResult>;
  dismissHandback: (leaseId: string) => Promise<ComputerActionResult>;
  takeover: (leaseId?: string) => Promise<ComputerActionResult>;
  stop: (leaseId?: string) => Promise<ComputerActionResult>;
  respondConfirmation: (
    confirmId: string,
    decision: ComputerConfirmDecision,
  ) => Promise<ComputerActionResult>;
  openSystemPermissionSettings: (kind: ComputerPermissionKind) => Promise<ComputerActionResult>;
  applyStatusSnapshot: (snapshot: ComputerControlStatusSnapshot) => void;
  applyHandbackHint: (hint: ComputerHandbackHint | null) => void;
  bindBridge: () => () => void;
  reset: () => void;
}

const INITIAL_COMPUTER_STATE = {
  status: null,
  windows: [] as readonly ComputerEligibleWindow[],
  armedBySession: {} as Readonly<Record<string, ComputerArmedWindowSelection>>,
  activeLease: null as ComputerLeaseStatus | null,
  handbackHint: null as ComputerHandbackHint | null,
  pendingLocalConfirm: null as ComputerConfirmRequest | null,
  loadingWindows: false,
  loadingStatus: false,
  windowsError: null as string | null,
};

let activeBridgeSubscribers = 0;
let teardownBridgeListeners: (() => void) | null = null;

/**
 * `[Renderer]` 本地电脑控制状态 Store。
 */
export const useComputerStore = create<ComputerStoreState>((set, get) => ({
  ...INITIAL_COMPUTER_STATE,

  getArmedWindow: (sessionId) => {
    const key = resolveArmedSessionKey(sessionId);
    return get().armedBySession[key] ?? null;
  },

  refreshStatus: async (sessionId) => {
    const bridge = getVerdorClient().computer;
    if (!bridge) {
      set({ status: null, activeLease: null, handbackHint: null, pendingLocalConfirm: null });
      return null;
    }
    set({ loadingStatus: true });
    try {
      const snapshot = await bridge.getStatus(sessionId);
      get().applyStatusSnapshot(snapshot);
      return snapshot;
    } catch {
      return null;
    } finally {
      set({ loadingStatus: false });
    }
  },

  refreshWindows: async () => {
    const bridge = getVerdorClient().computer;
    if (!bridge) {
      set({ windows: [], loadingWindows: false, windowsError: null });
      return [];
    }
    set({ loadingWindows: true, windowsError: null });
    try {
      const list = await bridge.listWindows();
      const normalized = Array.isArray(list) ? list : [];
      set({ windows: normalized, loadingWindows: false, windowsError: null });
      return normalized;
    } catch (error) {
      const message = error instanceof Error ? error.message : '读取当前打开的应用窗口失败';
      set({ windows: [], loadingWindows: false, windowsError: message });
      return [];
    }
  },

  armWindowForTurn: async (sessionId, win) => {
    const key = resolveArmedSessionKey(sessionId);
    const bridge = getVerdorClient().computer;
    if (!bridge) {
      return null;
    }
    const armed = await bridge.armWindowForTurn({
      sessionId: key,
      targetId: win.targetId,
      alias: win.alias,
      fingerprint: win.fingerprint,
    });
    set((state) => ({
      armedBySession: {
        ...state.armedBySession,
        [key]: armed,
      },
    }));
    return armed;
  },

  clearArmedWindowLocal: (sessionId) => {
    const key = resolveArmedSessionKey(sessionId);
    set((state) => {
      if (!state.armedBySession[key]) return state;
      const next = { ...state.armedBySession };
      delete next[key];
      return { armedBySession: next };
    });
  },

  clearArmedWindow: async (sessionId) => {
    const key = resolveArmedSessionKey(sessionId);
    get().clearArmedWindowLocal(key);
    const bridge = getVerdorClient().computer;
    if (!bridge) return;
    await bridge.clearArmedWindow(key).catch(() => {});
  },

  confirmHandback: async (leaseId) => {
    const bridge = getVerdorClient().computer;
    if (!bridge) {
      return { ok: false, errorCode: 'UNAVAILABLE', errorMessage: '当前环境暂不支持本地电脑控制' };
    }
    return bridge.confirmHandback(leaseId);
  },

  dismissHandback: async (leaseId) => {
    const bridge = getVerdorClient().computer;
    if (!bridge) {
      set({ handbackHint: null });
      return { ok: false, errorCode: 'UNAVAILABLE', errorMessage: '当前环境暂不支持本地电脑控制' };
    }
    const res = await bridge.dismissHandback(leaseId);
    if (res.ok) {
      set((state) =>
        state.handbackHint?.leaseId === leaseId ? { handbackHint: null } : state,
      );
    }
    return res;
  },

  takeover: async (leaseId) => {
    const bridge = getVerdorClient().computer;
    if (!bridge) {
      return { ok: false, errorCode: 'UNAVAILABLE', errorMessage: '当前环境暂不支持本地电脑控制' };
    }
    return bridge.takeover(leaseId);
  },

  stop: async (leaseId) => {
    const bridge = getVerdorClient().computer;
    if (!bridge) {
      return { ok: false, errorCode: 'UNAVAILABLE', errorMessage: '当前环境暂不支持本地电脑控制' };
    }
    return bridge.stop(leaseId);
  },

  respondConfirmation: async (confirmId, decision) => {
    const bridge = getVerdorClient().computer;
    if (!bridge || typeof bridge.respondConfirmation !== 'function') {
      return { ok: false, errorCode: 'UNAVAILABLE', errorMessage: '当前环境暂不支持提交本地确认' };
    }
    const res = await bridge.respondConfirmation(confirmId, decision);
    if (res.ok) {
      set((state) =>
        state.pendingLocalConfirm?.confirmId === confirmId ? { pendingLocalConfirm: null } : state,
      );
    }
    return res;
  },

  openSystemPermissionSettings: async (kind) => {
    const bridge = getVerdorClient().computer;
    if (!bridge) {
      return { ok: false, errorCode: 'UNAVAILABLE', errorMessage: '当前环境暂不支持打开系统权限设置' };
    }
    return bridge.openSystemPermissionSettings(kind);
  },

  applyStatusSnapshot: (snapshot) => {
    set({
      status: snapshot,
      activeLease: snapshot.activeLease ?? null,
      handbackHint: snapshot.handbackHint ?? null,
      pendingLocalConfirm: snapshot.pendingConfirm ?? null,
    });
  },

  applyHandbackHint: (hint) => {
    set({ handbackHint: hint });
  },

  bindBridge: () => {
    activeBridgeSubscribers += 1;
    if (activeBridgeSubscribers === 1 && !teardownBridgeListeners) {
      const bridge = getVerdorClient().computer;
      if (bridge) {
        const unsubState = bridge.onStateChanged((snapshot) => {
          get().applyStatusSnapshot(snapshot);
        });
        const unsubHint = bridge.onHandbackHintChanged((hint) => {
          get().applyHandbackHint(hint);
        });
        teardownBridgeListeners = () => {
          try {
            unsubState();
          } catch {
            // 忽略清理异常
          }
          try {
            unsubHint();
          } catch {
            // 忽略清理异常
          }
        };
      }
    }

    let released = false;
    return () => {
      if (released) return;
      released = true;
      activeBridgeSubscribers = Math.max(0, activeBridgeSubscribers - 1);
      if (activeBridgeSubscribers === 0 && teardownBridgeListeners) {
        const cleanup = teardownBridgeListeners;
        teardownBridgeListeners = null;
        cleanup();
      }
    };
  },

  reset: () => {
    set({ ...INITIAL_COMPUTER_STATE });
  },
}));
