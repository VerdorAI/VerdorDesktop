import * as React from 'react';
import { PET_MOOD_LABELS } from '@/components/icons';
import { getPlatformCapabilities } from '@/platform/runtime';
import { usePetStore, type PetMood, type PetPlacement } from '@/stores/pet.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出常量与 Hook 返回契约
// ==============================

/**
 * 幽篁灵（Zephyr Pet）六态情绪预览的固定轮询顺序。
 *
 * @remarks
 * 数组经 `Object.freeze` 冻结，供 {@link usePetMood} 的预览切换逻辑与独立浮窗状态按钮共同复用。
 */
export const PET_MOOD_ORDER: readonly PetMood[] = Object.freeze([
  'idle',
  'listening',
  'thinking',
  'running',
  'approval_needed',
  'error',
]);

/**
 * {@link usePetMood} Hook 的只读返回值结构。
 */
export interface UsePetMoodResult {
  /** 当前幽篁灵所处的六态情绪枚举值。 */
  readonly mood: PetMood;
  /** 当前情绪对应的简体中文展示标签（取自 {@link PET_MOOD_LABELS}）。 */
  readonly label: string;
  /** 当前幽篁灵停靠位置（`'docked'` | `'overlay'` | `'hidden'`）。 */
  readonly placement: PetPlacement;
  /** 当前展示的短气泡提示文案；无气泡提示时为 `null`。 */
  readonly bubbleText: string | null;
  /** 最近一次状态更新的 Unix 毫秒时间戳。 */
  readonly lastUpdatedUnixMs: number;
  /** 当前宿主运行态是否支持独立透明桌面悬浮窗（由平台能力矩阵判定）。 */
  readonly canFloatPetWindow: boolean;
  /** 更新幽篁灵情绪；传入 `null` 清空当前气泡，省略 `bubbleText` 时保留原气泡。 */
  readonly setMood: (mood: PetMood, bubbleText?: string | null) => void;
  /** 切换幽篁灵停靠位置；当不支持浮窗时 Store 会自动降级回 `'docked'`。 */
  readonly setPlacement: (placement: PetPlacement) => void;
  /** 按 {@link PET_MOOD_ORDER} 步进至下一预览情绪并返回新状态。 */
  readonly cyclePreviewMood: () => PetMood;
}

// ==============================
// 导出 Store 订阅 Hook
// ==============================

/**
 * `[Renderer]` 订阅幽篁灵（Zephyr Pet）情绪、停靠位及浮窗能力的事件驱动 Hook。
 *
 * @remarks
 * 本 Hook 严格遵循零功耗 0fps 架构（`design/0006 §4 & §5.3`）：内部不启动任何轮询定时器或
 * `requestAnimationFrame` 循环，仅通过 Zustand 精确字段选择器响应状态变更。
 *
 * - **运行前提**：仅在渲染进程环境调用，底层自动读取 {@link usePetStore} 与 {@link useUiStore}，
 *   无需额外 React Context Provider；
 * - **引用稳定性**：`setMood` 与 `setPlacement` 直接透传自 Store（引用永久稳定）；
 *   `cyclePreviewMood` 经 `React.useCallback` 缓存并在当前 `mood` 变化时更新；
 * - **预览气泡规则**：调用 `cyclePreviewMood` 切至 `'approval_needed'` 或 `'error'` 时自动附带
 *   中文预览气泡文案，切至其余状态则显式清空气泡（`null`）；
 * - **副作用**：无持久监听或定时器副作用，可在 React 19 StrictMode 下安全重放。
 *
 * @returns 包含当前情绪状态、平台浮窗能力与控制动作的 {@link UsePetMoodResult} 对象
 */
export function usePetMood(): UsePetMoodResult {
  const mood = usePetStore((s) => s.mood);
  const placement = usePetStore((s) => s.placement);
  const bubbleText = usePetStore((s) => s.bubbleText);
  const lastUpdatedUnixMs = usePetStore((s) => s.lastUpdatedUnixMs);
  const setMood = usePetStore((s) => s.setMood);
  const setPlacement = usePetStore((s) => s.setPlacement);
  const simulatedRuntime = useUiStore((s) => s.simulatedRuntime);

  const canFloatPetWindow = React.useMemo(
    () => getPlatformCapabilities(simulatedRuntime ?? undefined).canFloatPetWindow,
    [simulatedRuntime],
  );

  const cyclePreviewMood = React.useCallback((): PetMood => {
    const currentIndex = PET_MOOD_ORDER.indexOf(mood);
    const nextMood = PET_MOOD_ORDER[(currentIndex + 1) % PET_MOOD_ORDER.length];
    const previewBubble =
      nextMood === 'approval_needed'
        ? '有待决权限审批（预览态）'
        : nextMood === 'error'
          ? '节点状态异常（预览态）'
          : null;
    setMood(nextMood, previewBubble);
    return nextMood;
  }, [mood, setMood]);

  return {
    mood,
    label: PET_MOOD_LABELS[mood],
    placement,
    bubbleText,
    lastUpdatedUnixMs,
    canFloatPetWindow,
    setMood,
    setPlacement,
    cyclePreviewMood,
  };
}
