/**
 * `[Renderer]` 幽篁桌宠（Verdor Pet）六态心情状态机与展示位置状态管理模块。
 *
 * @remarks
 * 本模块遵循零轮询（Zero-Polling）事件驱动架构，通过跨 Store 订阅与关键节点回调触发
 * {@link PetStoreState.syncPetMoodFromAppState} 刷新桌宠表情与提示气泡。
 */

import { create } from 'zustand';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from './connection.store';
import { useSessionStore } from './session.store';

// ==============================
// 导出类型与纯状态推导
// ==============================

/**
 * 幽篁桌宠支持的六种互斥视觉心情状态（对应 `design/0006 §4`）。
 *
 * @remarks
 * 状态按优先级由高到低依次为：
 * `'approval_needed'` > `'error'` > `'thinking'` / `'running'` > `'listening'` > `'idle'`。
 */
export type PetMood =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'running'
  | 'approval_needed'
  | 'error';

/**
 * 幽篁桌宠在界面中的挂载停靠位置策略。
 *
 * @remarks
 * - `'docked'`：停靠在底部状态栏或应用内紧凑槽位；
 * - `'overlay'`：独立悬浮透明桌面窗口（仅 Electron 环境支持，Web 运行时将自动降级为 `'docked'`）；
 * - `'hidden'`：隐藏桌宠渲染。
 */
export type PetPlacement = 'docked' | 'overlay' | 'hidden';

/**
 * 用于纯函数推导桌宠当前心情的跨 Store 只读快照输入。
 */
export interface PetMoodSnapshotInput {
  /** 守护进程主连接当前所处状态。 */
  readonly connectionStatus: 'disconnected' | 'connecting' | 'connected' | 'error';
  /** 连接层最近的异常提示信息；无错误时为 `null`。 */
  readonly connectionError: string | null;
  /** 当前是否存在已选中的活跃会话。 */
  readonly hasActiveSession: boolean;
  /** 跨所有会话累计待处理的权限审批总数。 */
  readonly pendingApprovalCount: number;
  /** 当前活跃会话最近一轮的流式状态枚举字符串。 */
  readonly turnStatus: string;
  /** 活跃回合中最后一条时间线项的类别（如 `'thinking'`、`'assistant'`、`'tool_call'`）。 */
  readonly lastItemKind?: string;
  /** 活跃回合中是否存在仍在执行中的工具调用项。 */
  readonly hasRunningTool: boolean;
  /** 当前会话视图报告的异常文本；无异常时为 `null`。 */
  readonly sessionError: string | null;
  /** 输入框当前是否处于聚焦输入状态。 */
  readonly composerFocused?: boolean;
  /** 新建对话冷启动临时状态（用于引导期桌宠心情同步）。 */
  readonly bootstrapStatus?: 'bootstrapping' | 'auth_required' | 'failed' | null;
}

/**
 * 根据应用运行态快照以纯事件驱动方式推导幽篁桌宠的六态心情（`design/0006 §4`）。
 *
 * @remarks
 * 推导遵循严格互斥优先级：`approval_needed` > `error` > `thinking` / `running` > `listening` > `idle`。
 * 当回合处于 `TURN_STATUS_RUNNING` 时，若存在执行中工具或末尾项为 `assistant` 则判定为 `'running'`，
 * 其余情况判定为 `'thinking'`。
 *
 * @param input - 汇总连接态、待审批计数、回合状态与输入聚焦的只读快照
 * @returns 计算得到的目标 {@link PetMood} 状态
 */
export function derivePetMoodFromAppState(input: PetMoodSnapshotInput): PetMood {
  if (input.pendingApprovalCount > 0 || input.bootstrapStatus === 'auth_required') {
    return 'approval_needed';
  }

  if (
    input.connectionStatus === 'error' ||
    Boolean(input.connectionError) ||
    input.turnStatus === 'TURN_STATUS_FAILED' ||
    Boolean(input.sessionError) ||
    input.bootstrapStatus === 'failed'
  ) {
    return 'error';
  }

  if (input.bootstrapStatus === 'bootstrapping') {
    return 'running';
  }

  if (input.turnStatus === 'TURN_STATUS_RUNNING') {
    if (input.hasRunningTool) {
      return 'running';
    }
    if (input.lastItemKind === 'thinking') {
      return 'thinking';
    }
    if (input.lastItemKind === 'assistant') {
      return 'running';
    }
    return 'thinking';
  }

  if (input.composerFocused && input.connectionStatus === 'connected') {
    return 'listening';
  }

  return 'idle';
}

// ==============================
// 导出 Store 契约与实例
// ==============================

/**
 * 幽篁桌宠状态库（{@link usePetStore}）的状态字段与操作契约。
 */
export interface PetStoreState {
  /** 当前桌宠心情状态。 */
  mood: PetMood;
  /** 当前桌宠展示位置策略。 */
  placement: PetPlacement;
  /** 气泡提示文案；无提示内容时为 `null`。 */
  bubbleText: string | null;
  /** 对话输入区当前是否获得焦点（用于触发 `'listening'` 状态）。 */
  composerFocused: boolean;
  /** 上次心情或气泡文案更新的 Unix 毫秒时间戳。 */
  lastUpdatedUnixMs: number;

  /**
   * 手动设置桌宠心情状态，并可选同步更新气泡文案。
   *
   * @param mood - 目标心情状态
   * @param bubbleText - 可选气泡文案；传入 `undefined` 时保留原有文案，传入 `null` 时清除
   */
  setMood: (mood: PetMood, bubbleText?: string | null) => void;
  /**
   * 切换桌宠停靠位置策略并异步持久化到偏好设置。
   *
   * @remarks
   * 当传入 `'overlay'` 但当前平台能力 `canFloatPetWindow` 为 `false`（如纯 Web 环境）时，
   * 自动降级为 `'docked'`。
   */
  setPlacement: (placement: PetPlacement) => void;
  /** 直接更新桌宠气泡提示文案。 */
  setBubbleText: (bubbleText: string | null) => void;
  /** 更新输入框聚焦标记，并在状态变化时立即触发一次心情同步。 */
  setComposerFocused: (focused: boolean) => void;
  /**
   * 基于 `useConnectionStore` 与 `useSessionStore` 的最新状态进行零轮询事件驱动同步。
   *
   * @remarks
   * 仅当推导出的 `mood` 或 `bubbleText` 确实发生变化时才调用 `set()`，避免无效重渲染。
   *
   * @returns 同步后的最终心情状态
   */
  syncPetMoodFromAppState: () => PetMood;
  /** 将桌宠状态重置为初始 `'idle'` 与 `'docked'`（不覆盖已持久化磁盘偏好）。 */
  reset: () => void;
}

/**
 * 管理幽篁桌宠心情状态机、悬浮停靠策略与提示气泡的 Zustand Store。
 *
 * @remarks
 * 由应用根部 `Providers` 建立对 {@link useConnectionStore} 与 {@link useSessionStore} 的订阅，
 * 当外部状态变化时在渲染外通过 `usePetStore.getState().syncPetMoodFromAppState()` 驱动状态刷新。
 */
export const usePetStore = create<PetStoreState>((set, get) => ({
  mood: 'idle',
  placement: 'docked',
  bubbleText: null,
  composerFocused: false,
  lastUpdatedUnixMs: Date.now(),

  setMood: (mood, bubbleText) => {
    set((prev) => ({
      mood,
      bubbleText: bubbleText !== undefined ? bubbleText : prev.bubbleText,
      lastUpdatedUnixMs: Date.now(),
    }));
  },

  setPlacement: (requested) => {
    const caps = getPlatformCapabilities();
    const placement: PetPlacement =
      requested === 'overlay' && !caps.canFloatPetWindow ? 'docked' : requested;
    set({ placement });
    void getVerdorClient()
      .updatePreferences({ petPlacement: placement })
      .catch(() => {});
  },

  setBubbleText: (bubbleText) => {
    set({ bubbleText });
  },

  setComposerFocused: (composerFocused) => {
    if (get().composerFocused === composerFocused) return;
    set({ composerFocused });
    get().syncPetMoodFromAppState();
  },

  syncPetMoodFromAppState: () => {
    const conn = useConnectionStore.getState();
    const sess = useSessionStore.getState();

    const activeItems = sess.activeTurn?.items ?? sess.view.items;
    const lastItem = activeItems[activeItems.length - 1];
    const hasRunningTool = activeItems.some(
      (item) => item.kind === 'tool_call' && item.status === 'running',
    );

    const totalPendingApprovals =
      sess.view.pendingApprovals.length +
      Object.entries(sess.pendingApprovalBySession)
        .filter(([sid]) => sid !== sess.activeSessionId)
        .reduce((acc, [, count]) => acc + count, 0);

    const nextMood = derivePetMoodFromAppState({
      connectionStatus: conn.connection.status,
      connectionError: conn.connection.error,
      hasActiveSession: Boolean(sess.activeSessionId),
      pendingApprovalCount: totalPendingApprovals,
      turnStatus: sess.view.turnStatus,
      lastItemKind: lastItem?.kind,
      hasRunningTool,
      sessionError: sess.view.lastError,
      composerFocused: get().composerFocused,
      bootstrapStatus: sess.activeBootstrapHeader?.status ?? null,
    });

    const bubbleText =
      nextMood === 'approval_needed'
        ? sess.activeBootstrapHeader?.status === 'auth_required'
          ? '等待完成智能体授权'
          : `有 ${totalPendingApprovals} 项权限待审批`
        : nextMood === 'error'
          ? conn.connection.error || sess.view.lastError || '发生异常，请查看详情'
          : null;

    if (get().mood !== nextMood || get().bubbleText !== bubbleText) {
      set({
        mood: nextMood,
        bubbleText,
        lastUpdatedUnixMs: Date.now(),
      });
    }

    return nextMood;
  },

  reset: () => {
    set({
      mood: 'idle',
      placement: 'docked',
      bubbleText: null,
      composerFocused: false,
      lastUpdatedUnixMs: Date.now(),
    });
  },
}));
