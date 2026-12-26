/**
 * `[Renderer]` 实况看板实时秒级计时时钟 Hook。
 *
 * @remarks
 * 为右侧实况看板中的运行态卡片（{@link AgentsCard} 与 {@link TerminalsCard}）提供精准按秒跳动的本地时钟：
 * - 在 `active` 为 `false`、看板隐藏或宿主窗口不可见时完全暂停定时器，零后台空转；
 * - 激活或恢复可见的当帧立即同步 `Date.now()`，避免沿用旧挂载时刻导致首秒停滞或倒退；
 * - 以 250ms 轻量轮询比对各条目的整秒分桶指纹，仅在至少一条运行项的整秒读数真正变化时触发一次状态更新，
 *   兼顾「每秒最多渲染一次」的零抖动性能与「永不因 `setInterval(1000)` 相位漂移而卡 2 秒或跳秒」的视觉流畅度。
 */

import { useEffect, useRef, useState } from 'react';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 私有整秒指纹与轮询常量
// ==============================

const CLOCK_POLL_INTERVAL_MS = 250;

function computeElapsedSecondsSignature(
  nowMs: number,
  origins: readonly number[],
): string {
  if (origins.length === 0) return '';
  let sig = '';
  for (let i = 0; i < origins.length; i += 1) {
    const origin = origins[i];
    const sec = Math.floor(Math.max(0, nowMs - origin) / 1000);
    sig += i === 0 ? String(sec) : `,${sec}`;
  }
  return sig;
}

// ==============================
// 导出实时秒级看板时钟 Hook
// ==============================

/**
 * 在存在运行中条目的可见看板卡片内按整秒精准驱动 `now` 时间戳。
 *
 * @param active - 卡片当前是否展开且存在至少一条需要实时计时的运行中条目
 * @param origins - 当前所有需要按秒计时的条目的起始时间戳（Unix 毫秒）
 * @param boardVisible - 所属看板容器当前是否处于可见状态（默认 `true`）
 * @returns 用于计算 `durationLabel(Math.max(0, now - createdUnixMs))` 的当前时间戳（Unix 毫秒）
 */
export function useLiveBoardClock(
  active: boolean,
  origins: readonly number[],
  boardVisible = true,
): number {
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const [now, setNow] = useState(Date.now);
  const originsRef = useRef<readonly number[]>(origins);
  originsRef.current = origins;

  const shouldTick = active && boardVisible && isWindowVisible && origins.length > 0;
  const lastSigRef = useRef<string>('');

  useEffect(() => {
    if (!shouldTick) {
      lastSigRef.current = '';
      return;
    }

    const syncNow = () => {
      const current = Date.now();
      const nextSig = computeElapsedSecondsSignature(current, originsRef.current);
      if (nextSig !== lastSigRef.current) {
        lastSigRef.current = nextSig;
        setNow(current);
      }
    };

    // 激活或窗口恢复可见时立刻对齐当前时刻，消除静置后启动首秒延迟。
    const immediate = Date.now();
    lastSigRef.current = computeElapsedSecondsSignature(immediate, originsRef.current);
    setNow(immediate);

    const timer = globalThis.setInterval(syncNow, CLOCK_POLL_INTERVAL_MS);
    return () => {
      globalThis.clearInterval(timer);
    };
  }, [shouldTick]);

  return now;
}
