import * as React from 'react';
import { PET_MOOD_LABELS } from '@/components/icons';
import { getPlatformCapabilities } from '@/platform/runtime';
import { usePetStore, type PetMood, type PetPlacement } from '@/stores/pet.store';
import { useUiStore } from '@/stores/ui.store';

export const PET_MOOD_ORDER: readonly PetMood[] = Object.freeze([
  'idle',
  'listening',
  'thinking',
  'running',
  'approval_needed',
  'error',
]);

export interface UsePetMoodResult {
  readonly mood: PetMood;
  readonly label: string;
  readonly placement: PetPlacement;
  readonly bubbleText: string | null;
  readonly lastUpdatedUnixMs: number;
  readonly canFloatPetWindow: boolean;
  readonly setMood: (mood: PetMood, bubbleText?: string | null) => void;
  readonly setPlacement: (placement: PetPlacement) => void;
  readonly cyclePreviewMood: () => PetMood;
}

/**
 * Pure store subscription hook for 幽篁灵 (Zephyr Pet).
 * Zero polling timers, zero 60fps requestAnimationFrame loops (design/0006 §4 & §5.3).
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
