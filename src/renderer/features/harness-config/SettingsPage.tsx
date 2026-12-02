import * as React from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { usePetStore, type PetPlacement } from '@/stores/pet.store';
import { useUiStore, type MotionMode, type ThemeMode } from '@/stores/ui.store';
import { DiagnosticsView } from './DiagnosticsView';
import { HarnessMatrixView } from './HarnessMatrixDrawer';
import { ModelSummaryView } from './ModelSummaryView';

export type SettingsTabKey = 'harnesses' | 'models' | 'diagnostics';

export interface SettingsPageProps {
  /** Optional initial detail tab section override. */
  initialSection?: SettingsTabKey;
  className?: string;
}

function SegmentedOption({
  active,
  disabled = false,
  title,
  onClick,
  children,
}: {
  active: boolean;
  disabled?: boolean;
  title?: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={cn(
        'rounded-md px-2.5 py-1 text-[12.5px] tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-45',
        active
          ? 'bg-card font-medium text-foreground shadow-xs'
          : 'text-muted-foreground hover:text-foreground',
      )}
    >
      {children}
    </button>
  );
}

/**
 * `/nodes/$nodeId/settings` centralized Preferences & System Settings page.
 * Strictly aligned with `0006-desktop-workbench-v1.html` L799-839 and `design/0005 + 0006`.
 */
export const SettingsPage: React.FC<SettingsPageProps> = ({ initialSection, className }) => {
  const navigate = useNavigate();
  const location = useLocation();

  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const motionMode = useUiStore((s) => s.motionMode);
  const setMotionMode = useUiStore((s) => s.setMotionMode);
  const simulatedRuntime = useUiStore((s) => s.simulatedRuntime);
  const setSimulatedRuntime = useUiStore((s) => s.setSimulatedRuntime);

  const petPlacement = usePetStore((s) => s.placement);
  const setPetPlacement = usePetStore((s) => s.setPlacement);

  const capabilities = React.useMemo(
    () => getPlatformCapabilities(simulatedRuntime ?? undefined),
    [simulatedRuntime],
  );

  const routeSection = React.useMemo<SettingsTabKey>(() => {
    const search = (location.search ?? {}) as { section?: string };
    if (
      search.section === 'harnesses' ||
      search.section === 'models' ||
      search.section === 'diagnostics'
    ) {
      return search.section;
    }
    return initialSection ?? 'harnesses';
  }, [initialSection, location.search]);

  const [activeTab, setActiveTab] = React.useState<SettingsTabKey>(routeSection);

  React.useEffect(() => {
    setActiveTab(routeSection);
  }, [routeSection]);

  const themeOptions: ReadonlyArray<{ value: ThemeMode; label: string }> = [
    { value: 'light', label: '日和浅色' },
    { value: 'dark', label: '墨竹暗色' },
    { value: 'system', label: '跟随系统' },
  ];

  const motionOptions: ReadonlyArray<{ value: MotionMode; label: string }> = [
    { value: 'full', label: '标准' },
    { value: 'reduced', label: '精简' },
    { value: 'off', label: '关闭' },
    { value: 'system', label: '系统' },
  ];

  const petOptions: ReadonlyArray<{
    value: PetPlacement;
    label: string;
    disabled?: boolean;
    hint?: string;
  }> = [
    { value: 'docked', label: '侧栏停靠' },
    {
      value: 'overlay',
      label: '独立浮窗',
      disabled: !capabilities.canFloatPetWindow,
      hint: capabilities.canFloatPetWindow
        ? '在独立透明窗口中显示幽篁灵'
        : '纯静态 Web 运行态不支持独立桌面悬浮窗',
    },
    { value: 'hidden', label: '隐藏' },
  ];

  const effectiveRuntime = capabilities.runtime;

  return (
    <div
      data-slot="settings-page"
      className={cn(
        'contain-panel flex h-full w-full flex-col overflow-y-auto bg-background text-foreground',
        className,
      )}
    >
      <div className="mx-auto w-full max-w-[740px] space-y-7 px-6 py-8 sm:px-8">
        {/* Page Heading */}
        <div>
          <h1 className="text-[20px] font-medium tracking-[-0.015em] text-foreground">
            偏好与系统设置
          </h1>
          <p className="mt-1 text-[13.5px] text-muted-foreground">
            所有主题、动效降级与运行态选项集中于此，保持主工作台安静无干扰。
          </p>
        </div>

        {/* Appearance & Performance Card */}
        <section aria-label="外观与性能偏好" className="divide-y divide-border rounded-xl border border-border bg-card">
          {/* 1. Theme */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-medium text-foreground">界面主题</div>
              <div className="text-[12.5px] text-muted-foreground">
                「日和竹影」暖米纸浅色 或「墨竹夜露」暖炭暗色
              </div>
            </div>
            <div className="inline-flex shrink-0 rounded-lg bg-muted p-0.5">
              {themeOptions.map((opt) => (
                <SegmentedOption
                  key={opt.value}
                  active={theme === opt.value}
                  onClick={() => setTheme(opt.value)}
                >
                  {opt.label}
                </SegmentedOption>
              ))}
            </div>
          </div>

          {/* 2. Motion performance tier */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-medium text-foreground">动效性能档位</div>
              <div className="text-[12.5px] text-muted-foreground">
                标准（含渐进模糊与翻页）、精简（绕过滤镜仅淡入）或关闭
              </div>
            </div>
            <div className="inline-flex shrink-0 rounded-lg bg-muted p-0.5">
              {motionOptions.map((opt) => (
                <SegmentedOption
                  key={opt.value}
                  active={motionMode === opt.value}
                  onClick={() => setMotionMode(opt.value)}
                >
                  {opt.label}
                </SegmentedOption>
              ))}
            </div>
          </div>

          {/* 3. Runtime simulation preview */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-medium text-foreground">
                模拟部署运行态（原型检验）
              </div>
              <div className="text-[12.5px] text-muted-foreground">
                验证同一套静态产物在纯网页浏览器中的能力诚实降级
                {simulatedRuntime ? (
                  <button
                    type="button"
                    onClick={() => setSimulatedRuntime(null)}
                    className="ml-2 text-primary underline-offset-4 hover:underline cursor-pointer"
                  >
                    恢复真实环境
                  </button>
                ) : null}
              </div>
            </div>
            <div className="inline-flex shrink-0 rounded-lg bg-muted p-0.5">
              <SegmentedOption
                active={effectiveRuntime === 'electron'}
                onClick={() => setSimulatedRuntime('electron')}
              >
                Electron
              </SegmentedOption>
              <SegmentedOption
                active={effectiveRuntime === 'web'}
                onClick={() => setSimulatedRuntime('web')}
              >
                纯静态 Web
              </SegmentedOption>
            </div>
          </div>

          {/* 4. Pet placement */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-medium text-foreground">幽篁灵静伴位置</div>
              <div className="text-[12.5px] text-muted-foreground">
                默认停靠于侧栏底部（0fps 零功耗），桌面端可按需拉起独立透明浮窗
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <div className="inline-flex rounded-lg bg-muted p-0.5">
                {petOptions.map((opt) => (
                  <SegmentedOption
                    key={opt.value}
                    active={petPlacement === opt.value}
                    disabled={opt.disabled}
                    title={opt.hint}
                    onClick={() => setPetPlacement(opt.value)}
                  >
                    {opt.label}
                  </SegmentedOption>
                ))}
              </div>
              {capabilities.canFloatPetWindow && petPlacement === 'overlay' ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void navigate({ to: '/overlay/pet' })}
                >
                  <ExternalLink className="size-3.5" strokeWidth={1.75} />
                  打开浮窗
                </Button>
              ) : null}
            </div>
          </div>
        </section>

        {/* System Details Tabs: Harnesses / Models / Diagnostics */}
        <section aria-label="引擎与节点配置">
          <Tabs
            value={activeTab}
            onValueChange={(next) => setActiveTab(next as SettingsTabKey)}
            className="space-y-4"
          >
            <TabsList>
              <TabsTrigger value="harnesses">Harness 能力矩阵</TabsTrigger>
              <TabsTrigger value="models">脱敏模型摘要</TabsTrigger>
              <TabsTrigger value="diagnostics">节点与诊断</TabsTrigger>
            </TabsList>

            <TabsContent value="harnesses">
              <HarnessMatrixView />
            </TabsContent>
            <TabsContent value="models">
              <ModelSummaryView />
            </TabsContent>
            <TabsContent value="diagnostics">
              <DiagnosticsView />
            </TabsContent>
          </Tabs>
        </section>
      </div>
    </div>
  );
};
SettingsPage.displayName = 'SettingsPage';
