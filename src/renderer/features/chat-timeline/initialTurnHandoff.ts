/**
 * `[Renderer]` 冷启动会话就绪后的首轮延迟解锁与 macOS Genie 发射协调器。
 *
 * @remarks
 * 承接 `WelcomeStage` → `SessionChatPage` 跨路由交接：
 * - `WelcomeStage` 在调用 `navigate` 切入会话路由后会立即卸载，因此该调度器独立于组件生命周期运行；
 * - 切入会话瞬间保持新会话输入舱灰色锁定，等待 `BootstrapTimeline` 丝绒折叠与右侧看板
 *   （`RightSideStack` / `FloatingBoardOverlay`）完全展开落稳（`full`: `460ms`、`reduced`: `120ms`、`off`: `0ms`）后，
 *   再统一解锁输入舱、登记一次性 macOS Genie 待发记录并发出首条 `submitTurn`；
 * - 若等待窗内会话被删除或全量重置，自动取消定时器并清空锁定状态，绝不泄漏或发送脏指令。
 */

import type { SendSessionCommandInput } from '@shared/types/index';
import { markPendingGenieMessage } from '@/components/ui/magic-send-genie';
import { tChat } from '@/entities/timeline/index';
import {
  CHOREO_BOARD_FULL_EXPAND_WAIT_MS,
  CHOREO_BOARD_FULL_EXPAND_WAIT_REDUCED_MS,
  resolveEffectiveMotionMode,
} from '@/lib/motion';
import { isSessionRecentlyDeleted, useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出首轮延迟发射调度接口
// ==============================

/**
 * {@link scheduleInitialTurnAfterBoardExpand} 的调度参数。
 */
export interface InitialTurnHandoffOptions {
  /** 已创建并完成水合的目标会话 ID。 */
  readonly sessionId: string;
  /** 首条用户消息纯文本（用于登记 macOS Genie 一次性发射匹配）。 */
  readonly firstMessage: string;
  /** 待派发的 `submitTurn` 指令载荷。 */
  readonly submitTurn: NonNullable<SendSessionCommandInput['submitTurn']>;
  /** 首条消息发送启动后消费欢迎页草稿的回调。 */
  readonly onConsumeDraft?: () => void;
}

const pendingTimersBySession = new Map<string, number>();

/**
 * `[Renderer]` 取消指定会话（或全部会话）尚未触发的首轮延迟发射调度并解除对应锁定态。
 */
export function cancelInitialTurnHandoff(sessionId?: string): void {
  if (sessionId) {
    const cleanId = sessionId.trim();
    const timer = pendingTimersBySession.get(cleanId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      pendingTimersBySession.delete(cleanId);
    }
    const store = useSessionStore.getState();
    if (store.pendingInitialRevealSessionId === cleanId) {
      store.setPendingInitialRevealSessionId(null);
    }
    return;
  }

  for (const timer of pendingTimersBySession.values()) {
    window.clearTimeout(timer);
  }
  pendingTimersBySession.clear();
  useSessionStore.getState().setPendingInitialRevealSessionId(null);
}

/**
 * `[Renderer]` 锁定目标会话输入舱，待初始化折叠与右侧看板完全展开后再解锁并发射首条消息。
 */
export function scheduleInitialTurnAfterBoardExpand(options: InitialTurnHandoffOptions): void {
  const cleanSessionId = options.sessionId.trim();
  if (!cleanSessionId) return;

  cancelInitialTurnHandoff(cleanSessionId);

  const ui = useUiStore.getState();
  const effectiveMotion = resolveEffectiveMotionMode(ui.resolvedMotionMode, ui.isWindowVisible);
  const waitMs =
    typeof window === 'undefined' || effectiveMotion === 'off'
      ? 0
      : effectiveMotion === 'reduced'
        ? CHOREO_BOARD_FULL_EXPAND_WAIT_REDUCED_MS
        : CHOREO_BOARD_FULL_EXPAND_WAIT_MS;

  const dispatchNow = () => {
    pendingTimersBySession.delete(cleanSessionId);
    const store = useSessionStore.getState();
    if (store.pendingInitialRevealSessionId === cleanSessionId) {
      store.setPendingInitialRevealSessionId(null);
    }
    if (isSessionRecentlyDeleted(cleanSessionId)) {
      return;
    }

    // 登记一次性 macOS Genie 飞行目标，随后发出首条 submitTurn（会立即渲染 FirstMessage 并承接 Genie 飞行）
    markPendingGenieMessage(cleanSessionId, options.firstMessage);
    options.onConsumeDraft?.();
    void store
      .sendCommand({
        sessionId: cleanSessionId,
        submitTurn: options.submitTurn,
      })
      .catch((err) => {
        const fallback = tChat('errors.sendFailed');
        const msg = err instanceof Error ? err.message : String(err ?? fallback);
        useUiStore.getState().pushToast(msg || fallback, 'error');
      });
  };

  if (waitMs <= 0) {
    dispatchNow();
    return;
  }

  useSessionStore.getState().setPendingInitialRevealSessionId(cleanSessionId);
  const timer = window.setTimeout(dispatchNow, waitMs);
  pendingTimersBySession.set(cleanSessionId, timer);
}
