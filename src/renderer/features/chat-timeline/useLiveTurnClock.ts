/**
 * `[Renderer]` 活跃回合 1 秒局部计时与节点保活联动脉搏采样 Hook 模块（对应 `design/0019`、`design/0094`）。
 */

import * as React from 'react';

// ==============================
// 导出局部 1 秒运行态时钟与心跳条采样 Hook
// ==============================

/**
 * {@link useLiveTurnClock} 返回的局部时钟与最近 12 秒心跳强度快照。
 */
export interface LiveTurnClockState {
  /** 当前本地时钟时间戳（Unix 毫秒）。 */
  readonly nowMs: number;
  /** 最近 12 秒的心跳活跃强度采样（取值 `0`–`3`，供 12 格心跳卡渲染）。 */
  readonly recentTicks: readonly number[];
}

const HEARTBEAT_BUCKET_COUNT = 12;
const INITIAL_TICKS: readonly number[] = Object.freeze(
  Array.from({ length: HEARTBEAT_BUCKET_COUNT }, () => 0),
);

function computePulseIntensity(
  nowMs: number,
  lastFrameReceivedUnixMs?: number,
  isNodeOnline = true,
): number {
  if (!isNodeOnline) {
    return 0;
  }
  if (!lastFrameReceivedUnixMs || !Number.isFinite(lastFrameReceivedUnixMs)) {
    return 1;
  }
  const ageMs = Math.max(0, nowMs - lastFrameReceivedUnixMs);
  if (ageMs < 1500) return 3;
  if (ageMs < 5000) return 2;
  // 节点保活在线时保持柔和常亮脉搏，不再因 30s 静默归零染红（design/0094）
  return 1;
}

/**
 * `[Renderer]` 仅在活跃回合运行期间启用 1 秒局部计时的隔离时钟 Hook。
 *
 * @remarks
 * - 不向任何全局 Store 写入状态，严格保证流式期间历史 `committedTurns` 保持 **0 次重渲染**；
 * - 当 `isActive` 为 `false` 时立即清除 `setInterval`，不残留后台定时开销。
 *
 * @param isActive - 当前是否存在活跃运行中的回合
 * @param lastFrameReceivedUnixMs - 最近一次收到实时帧或心跳的本地时间戳
 * @param isNodeOnline - 当前会话所属节点是否保活在线（默认 `true`）
 */
export function useLiveTurnClock(
  isActive: boolean,
  lastFrameReceivedUnixMs?: number,
  isNodeOnline = true,
): LiveTurnClockState {
  const [state, setState] = React.useState<LiveTurnClockState>(() => ({
    nowMs: Date.now(),
    recentTicks: INITIAL_TICKS,
  }));

  const lastFrameRef = React.useRef<number | undefined>(lastFrameReceivedUnixMs);
  lastFrameRef.current = lastFrameReceivedUnixMs;
  const isNodeOnlineRef = React.useRef<boolean>(isNodeOnline);
  isNodeOnlineRef.current = isNodeOnline;

  React.useEffect(() => {
    if (!isActive) {
      setState((prev) =>
        prev.recentTicks === INITIAL_TICKS ? prev : { nowMs: Date.now(), recentTicks: INITIAL_TICKS },
      );
      return;
    }

    const sampleNow = () => {
      const nowMs = Date.now();
      const intensity = computePulseIntensity(nowMs, lastFrameRef.current, isNodeOnlineRef.current);
      setState((prev) => ({
        nowMs,
        recentTicks: [...prev.recentTicks.slice(1), intensity],
      }));
    };

    sampleNow();
    const timer = window.setInterval(sampleNow, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [isActive]);

  return state;
}
