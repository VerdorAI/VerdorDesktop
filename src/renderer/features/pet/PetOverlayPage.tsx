import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ArrowLeft, Pin } from 'lucide-react';
import { PET_MOOD_LABELS, PetMoodIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { PET_MOOD_ORDER, usePetMood } from './usePetMood';

export interface PetOverlayPageProps {
  /** Optional handler invoked when returning to the main workbench window. */
  onReturnToWorkbench?: () => void;
}

/**
 * Standalone transparent floating Pet route view (`#/overlay/pet`).
 * Electron-only (guarded by `PlatformCapabilities.canFloatPetWindow`); degrades honestly in Web mode.
 */
export const PetOverlayPage: React.FC<PetOverlayPageProps> = ({ onReturnToWorkbench }) => {
  const navigate = useNavigate();
  const { mood, label, bubbleText, canFloatPetWindow, setMood, setPlacement } = usePetMood();

  const handleReturn = React.useCallback(() => {
    if (onReturnToWorkbench) {
      onReturnToWorkbench();
      return;
    }
    setPlacement('docked');
    void navigate({ to: '/', replace: true });
  }, [navigate, onReturnToWorkbench, setPlacement]);

  if (!canFloatPetWindow) {
    return (
      <div className="contain-panel flex h-screen w-screen items-center justify-center bg-background p-6 text-foreground">
        <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-5 text-center shadow-sm">
          <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl bg-muted/70">
            <PetMoodIcon mood={mood} size={32} />
          </div>
          <h1 className="text-[15px] font-medium text-foreground">独立幽篁灵浮窗不可用</h1>
          <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
            当前运行态不支持透明桌面悬浮窗（<span className="font-mono text-foreground">canFloatPetWindow = false</span>），幽篁灵已自动停靠于主界面侧栏底部。
          </p>
          <div className="mt-4 flex justify-center">
            <Button variant="outline" size="sm" onClick={handleReturn}>
              <ArrowLeft className="size-3.5" strokeWidth={1.75} />
              返回主工作台
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="contain-panel flex h-screen w-screen select-none flex-col items-center justify-center bg-transparent p-3 text-foreground"
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      <div className="flex w-full max-w-[260px] flex-col items-center rounded-2xl border border-border bg-card/95 p-4 text-center shadow-lg">
        <div className="flex w-full items-center justify-between text-[11px] text-muted-foreground">
          <span className="font-medium text-foreground/85">幽篁灵</span>
          <span className="font-mono opacity-75 tabular">0fps · 事件驱动</span>
        </div>

        <div className="my-3 flex flex-col items-center gap-2">
          <PetMoodIcon mood={mood} size={52} />
          <div className="text-[13.5px] font-medium text-foreground">{label}</div>
          {bubbleText ? (
            <p className="rounded-lg bg-muted/70 px-2.5 py-1 text-[12px] leading-snug text-muted-foreground">
              {bubbleText}
            </p>
          ) : null}
        </div>

        <div
          className="grid w-full grid-cols-3 gap-1"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          {PET_MOOD_ORDER.map((candidate) => {
            const active = candidate === mood;
            return (
              <button
                key={candidate}
                type="button"
                onClick={() => setMood(candidate, null)}
                className={cn(
                  'rounded-md px-1.5 py-1 text-[11px] tx-fast cursor-pointer',
                  active
                    ? 'bg-primary/15 font-medium text-primary'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                {PET_MOOD_LABELS[candidate]}
              </button>
            );
          })}
        </div>

        <div
          className="mt-3 flex w-full items-center justify-center border-t border-border pt-2.5"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <Button variant="ghost" size="sm" onClick={handleReturn} className="h-7 text-[12px]">
            <Pin className="size-3.5" strokeWidth={1.75} />
            停靠回侧栏
          </Button>
        </div>
      </div>
    </div>
  );
};
PetOverlayPage.displayName = 'PetOverlayPage';
