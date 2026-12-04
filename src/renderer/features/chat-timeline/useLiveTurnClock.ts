import * as React from 'react';
import { LIVE_STALL_THRESHOLD_MS } from '@/entities/timeline/index';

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

function computePulseIntensity(nowMs: number, lastFrameReceivedUnixMs?: number): number {
  if (!lastFrameReceivedUnixMs || !Number.isFinite(lastFrameReceivedUnixMs)) {
    return 1;
  }
  const ageMs = Math.max(0, nowMs - lastFrameReceivedUnixMs);
  if (ageMs < 1500) return 3;
  if (ageMs < 5000) return 2;
  if (ageMs < LIVE_STALL_THRESHOLD_MS) return 1;
  return 0;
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
 */
export function useLiveTurnClock(
  isActive: boolean,
  lastFrameReceivedUnixMs?: number,
): LiveTurnClockState {
  const [state, setState] = React.useState<LiveTurnClockState>(() => ({
    nowMs: Date.now(),
    recentTicks: INITIAL_TICKS,
  }));

  const lastFrameRef = React.useRef<number | undefined>(lastFrameReceivedUnixMs);
  lastFrameRef.current = lastFrameReceivedUnixMs;

  React.useEffect(() => {
    if (!isActive) {
      setState((prev) =>
        prev.recentTicks === INITIAL_TICKS ? prev : { nowMs: Date.now(), recentTicks: INITIAL_TICKS },
      );
      return;
    }

    const sampleNow = () => {
      const nowMs = Date.now();
      const intensity = computePulseIntensity(nowMs, lastFrameRef.current);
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
