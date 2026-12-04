import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ArrowLeft, Pin } from 'lucide-react';
import { PET_MOOD_LABELS, PetMoodIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { PET_MOOD_ORDER, usePetMood } from './usePetMood';

// ==============================
// 导出浮窗路由属性接口
// ==============================

/**
 * {@link PetOverlayPage} 独立悬浮窗路由组件的输入属性。
 */
export interface PetOverlayPageProps {
  /** 可选返回主工作台回调；未传入时默认将停靠位置置为 `'docked'` 并替换导航至 `'/'`。 */
  onReturnToWorkbench?: () => void;
}

// ==============================
// 导出独立悬浮窗路由组件
// ==============================

/**
 * `[Renderer]` 幽篁灵独立透明悬浮窗路由视图（`#/overlay/pet`）。
 *
 * @remarks
 * 本组件为 Electron 桌面浮窗专属视图，需配合以下前置约束运行：
 * - **路由上下文依赖**：内部调用 TanStack Router 的 `useNavigate`，必须在路由 Provider 子树内渲染；
 * - **能力边界与 Web 降级**：依据 {@link usePetMood} 返回的 `canFloatPetWindow` 判定能力边界；在纯 Web
 *   或不支持透明浮窗的环境中降级渲染诚实的不可用提示卡片，提供一键返回主工作台按钮；
 * - **桌面端窗口拖拽区**：悬浮卡片外层容器设置 `WebkitAppRegion: 'drag'` 以支持拖动无边框窗口，
 *   内部六态切换网格与「停靠回侧栏」按钮区域显式声明 `WebkitAppRegion: 'no-drag'` 保障交互命中。
 *
 * @param props - 路由页面配置属性，详见 {@link PetOverlayPageProps}
 * @returns 独立透明悬浮窗页面或能力受限降级视图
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
      <div
        data-slot="pet-overlay-unavailable"
        className="contain-panel flex h-screen w-screen items-center justify-center bg-background p-6 text-foreground"
      >
        <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-5 text-center shadow-sm">
          <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl bg-muted/70">
            <PetMoodIcon mood={mood} size={32} />
          </div>
          <h1 className="text-[15px] font-medium text-foreground">独立桌面浮窗暂不可用</h1>
          <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
            当前环境不支持独立桌面浮窗，幽篁灵已自动停靠在主窗口侧栏底部。
          </p>
          <div className="mt-4 flex justify-center">
            <Button
              variant="outline"
              size="sm"
              data-slot="pet-overlay-return-btn"
              onClick={handleReturn}
            >
              <ArrowLeft className="size-3.5" strokeWidth={1.75} />
              返回主窗口
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-slot="pet-overlay-page"
      className="contain-panel flex h-screen w-screen select-none flex-col items-center justify-center bg-transparent p-3 text-foreground"
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      <div className="flex w-full max-w-[260px] flex-col items-center rounded-2xl border border-border bg-card/95 p-4 text-center shadow-lg">
        <div className="flex w-full items-center justify-between text-[11px] text-muted-foreground">
          <span className="font-medium text-foreground/85">幽篁灵</span>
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
