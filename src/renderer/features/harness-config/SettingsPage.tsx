import * as React from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { ExternalLink, FolderGit2, RefreshCw } from 'lucide-react';
import type { LocalRuntimeLaunchMode } from '@shared/types/index';
import { AsyncActionButton } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ProjectLibrarySettings } from '@/features/project-library';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { usePetStore, type PetPlacement } from '@/stores/pet.store';
import {
  useUiStore,
  type MarkdownReadingScale,
  type MarkdownStreamingStyle,
  type MarkdownTypographyPreset,
  type MotionMode,
  type ThemeMode,
} from '@/stores/ui.store';
import { HarnessIsolationPanel } from './HarnessIsolationPanel';
import { HarnessMatrixView } from './HarnessMatrixDrawer';
import { ModelSummaryView } from './ModelSummaryView';

// ==============================
// 导出标签类型、属性与设置页面
// ==============================

/** 常规设置页可见的系统详情子页签标识。 */
type VisibleSettingsTabKey = 'projects' | 'harnesses' | 'models';

/** 系统详情区域支持的子页签标识（保留 `'diagnostics'` 以兼容旧深链并自动转由按需诊断弹窗承接）。 */
export type SettingsTabKey = VisibleSettingsTabKey | 'diagnostics';

/**
 * {@link SettingsPage} 组件的输入属性。
 */
export interface SettingsPageProps {
  /** 初始默认选中的系统详情页签；当路由查询参数存在 `section` 时以路由参数为准。 */
  initialSection?: SettingsTabKey;
  /** 附加到最外层设置页滚动容器的样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` `/nodes/$nodeId/settings` 偏好与系统设置集中页面。
 *
 * @remarks
 * 集中收敛常规业务偏好配置，保持主对话画布安静无打扰：
 * - **外观、动效与幽篁灵偏好**：界面主题（`useUiStore.setTheme`）、动效档位（`useUiStore.setMotionMode`）
 *   与幽篁灵位置（`usePetStore.setPlacement`）；当宿主不支持独立桌面浮窗时直接隐藏对应选项；
 * - **系统详情页签**：聚合项目库、智能体能力矩阵（{@link HarnessMatrixView}）与模型摘要（{@link ModelSummaryView}）；
 *   L3 系统诊断不再作为常规设置页常驻 Tab，若路由深链指定 `section=diagnostics`，自动打开按需诊断弹窗并回落至默认页签。
 */
export const SettingsPage: React.FC<SettingsPageProps> = ({ initialSection, className }) => {
  const navigate = useNavigate();
  const location = useLocation();

  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const motionMode = useUiStore((s) => s.motionMode);
  const setMotionMode = useUiStore((s) => s.setMotionMode);
  const webPreviewEnabled = useUiStore((s) => s.webPreviewEnabled);
  const setWebPreviewEnabled = useUiStore((s) => s.setWebPreviewEnabled);
  const markdownPreset = useUiStore((s) => s.markdownPreset);
  const setMarkdownPreset = useUiStore((s) => s.setMarkdownPreset);
  const markdownScale = useUiStore((s) => s.markdownScale);
  const setMarkdownScale = useUiStore((s) => s.setMarkdownScale);
  const markdownStreamingStyle = useUiStore((s) => s.markdownStreamingStyle);
  const setMarkdownStreamingStyle = useUiStore((s) => s.setMarkdownStreamingStyle);
  const localLaunchMode = useUiStore((s) => s.localLaunchMode);
  const setLocalLaunchMode = useUiStore((s) => s.setLocalLaunchMode);
  const setDiagnosticsModalOpen = useUiStore((s) => s.setDiagnosticsModalOpen);
  const pushToast = useUiStore((s) => s.pushToast);

  const connection = useConnectionStore((s) => s.connection);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const connect = useConnectionStore((s) => s.connect);

  const petPlacement = usePetStore((s) => s.placement);
  const setPetPlacement = usePetStore((s) => s.setPlacement);

  const capabilities = getPlatformCapabilities();
  const canUseLocalRuntime = capabilities.canProbeLocalDaemon || capabilities.canSpawnSidecar;

  const [pendingSwitchMode, setPendingSwitchMode] =
    React.useState<LocalRuntimeLaunchMode | null>(null);
  const [switchingRuntime, setSwitchingRuntime] = React.useState(false);
  const [switchError, setSwitchError] = React.useState<string | null>(null);
  const switchGenRef = React.useRef(0);

  // 组件卸载或切换活跃节点时使在途回调失效，避免旧请求迟到后误弹提示或拉回设置页（incidents/0008）
  React.useEffect(() => {
    return () => {
      switchGenRef.current += 1;
    };
  }, [activeNodeId]);

  const isDiagnosticsDeepLink = React.useMemo(() => {
    const search = (location.search ?? {}) as { section?: string };
    return search.section === 'diagnostics' || (!search.section && initialSection === 'diagnostics');
  }, [initialSection, location.search]);

  const routeSection = React.useMemo<VisibleSettingsTabKey>(() => {
    const search = (location.search ?? {}) as { section?: string };
    if (
      search.section === 'projects' ||
      search.section === 'harnesses' ||
      search.section === 'models'
    ) {
      return search.section;
    }
    if (
      initialSection === 'projects' ||
      initialSection === 'harnesses' ||
      initialSection === 'models'
    ) {
      return initialSection;
    }
    return 'projects';
  }, [initialSection, location.search]);

  const [activeTab, setActiveTab] = React.useState<VisibleSettingsTabKey>(routeSection);
  const lastDiagnosticsDeepLinkRef = React.useRef(false);

  React.useEffect(() => {
    setActiveTab(routeSection);
  }, [routeSection]);

  // 兼容旧深链 `?section=diagnostics`：打开 L3 按需诊断弹窗，不在常规设置页常驻展示诊断页签。
  React.useEffect(() => {
    if (isDiagnosticsDeepLink && !lastDiagnosticsDeepLinkRef.current) {
      setDiagnosticsModalOpen(true);
    }
    lastDiagnosticsDeepLinkRef.current = isDiagnosticsDeepLink;
  }, [isDiagnosticsDeepLink, setDiagnosticsModalOpen]);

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

  const markdownPresetOptions: ReadonlyArray<{ value: MarkdownTypographyPreset; label: string }> = [
    { value: 'crisp', label: '清朗现代' },
    { value: 'editorial', label: '纸墨书卷' },
    { value: 'compact', label: '紧凑工程' },
  ];

  const markdownScaleOptions: ReadonlyArray<{ value: MarkdownReadingScale; label: string }> = [
    { value: 'sm', label: '紧凑' },
    { value: 'md', label: '标准' },
    { value: 'lg', label: '舒展' },
  ];

  const markdownStreamingOptions: ReadonlyArray<{ value: MarkdownStreamingStyle; label: string }> = [
    { value: 'smooth', label: '柔和流式' },
    { value: 'instant', label: '即时直出' },
  ];

  const petOptions: ReadonlyArray<{
    value: PetPlacement;
    label: string;
    hint?: string;
    dataSlot?: string;
  }> = capabilities.canFloatPetWindow
    ? [
        { value: 'docked', label: '侧栏停靠' },
        {
          value: 'overlay',
          label: '独立桌面浮窗',
          hint: '在独立透明窗口中显示幽篁灵',
          dataSlot: 'settings-pet-overlay-option',
        },
        { value: 'hidden', label: '隐藏' },
      ]
    : [
        { value: 'docked', label: '侧栏停靠' },
        { value: 'hidden', label: '隐藏' },
      ];

  const launchModeOptions: ReadonlyArray<{
    value: LocalRuntimeLaunchMode;
    label: string;
    hint: string;
  }> = [
    {
      value: 'ephemeral',
      label: '随应用启动与退出',
      hint: '打开 Verdor 时自动就绪，退出 Verdor 后随之退出，不占用后台资源',
    },
    {
      value: 'persistent',
      label: '后台常驻运行',
      hint: '关闭窗口后继续在后台执行任务，重新打开即可接续进度',
    },
  ];

  const activeLaunchModeHint =
    localLaunchMode === 'persistent'
      ? '关闭窗口后继续在后台执行任务，重新打开即可接续进度'
      : '打开 Verdor 时自动就绪，退出 Verdor 后随之退出，不占用后台资源';

  const handleSelectLaunchMode = (nextMode: LocalRuntimeLaunchMode) => {
    switchGenRef.current += 1;
    setLocalLaunchMode(nextMode);
    setSwitchError(null);
    if (
      canUseLocalRuntime &&
      (connection.mode === 'ephemeral' || connection.mode === 'persistent') &&
      connection.mode !== nextMode
    ) {
      setPendingSwitchMode(nextMode);
    } else {
      setPendingSwitchMode(null);
    }
  };

  const handleSwitchRuntimeNow = async () => {
    if (!pendingSwitchMode || switchingRuntime) return;
    const targetMode = pendingSwitchMode;
    const gen = ++switchGenRef.current;
    setSwitchingRuntime(true);
    setSwitchError(null);
    try {
      const next = await connect(
        targetMode === 'persistent'
          ? { mode: 'persistent', autoStart: true }
          : { mode: 'ephemeral' },
      );
      if (gen !== switchGenRef.current) return;
      if (next.status === 'connected') {
        setPendingSwitchMode(null);
        pushToast(
          targetMode === 'persistent'
            ? '已切换为后台常驻运行'
            : '已切换为随应用启动与退出',
        );
        const nextNodeId = useConnectionStore.getState().activeNodeId;
        if (nextNodeId && nextNodeId !== activeNodeId) {
          void navigate({
            to: '/nodes/$nodeId/settings',
            params: { nodeId: nextNodeId },
            search: { section: activeTab },
            replace: true,
          });
        }
      } else if (next.error) {
        setSwitchError(next.error);
      }
    } catch (err) {
      if (gen !== switchGenRef.current) return;
      setSwitchError(err instanceof Error ? err.message : String(err));
    } finally {
      if (gen === switchGenRef.current) {
        setSwitchingRuntime(false);
      }
    }
  };

  return (
    <div
      data-slot="settings-page"
      className={cn(
        'contain-panel flex h-full w-full flex-col overflow-y-auto bg-background text-foreground',
        className,
      )}
    >
      <div className="mx-auto w-full max-w-[740px] space-y-7 px-6 py-8 sm:px-8">
        {/* 页面标题区域 */}
        <div>
          <h1 className="text-[20px] font-medium tracking-[-0.015em] text-foreground">
            偏好与系统设置
          </h1>
          <p className="mt-1 text-[13.5px] text-muted-foreground">
            统一管理界面外观、动效偏好与常用配置。
          </p>
        </div>

        {/* 外观、性能与静伴偏好卡片 */}
        <section aria-label="外观与性能偏好" className="divide-y divide-border rounded-xl border border-border bg-card">
          {/* 1. 界面主题 */}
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

          {/* 2. 动效档位 */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-medium text-foreground">动效档位</div>
              <div className="text-[12.5px] text-muted-foreground">
                按需选择完整动效、减弱动效、关闭或跟随系统设置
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

          {/* 3. 幽篁灵位置 */}
          <div
            data-slot="settings-pet-placement"
            className="flex flex-wrap items-center justify-between gap-3 p-4"
          >
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-medium text-foreground">幽篁灵位置</div>
              <div className="text-[12.5px] text-muted-foreground">
                默认停靠在侧栏底部，安静陪伴你的工作流
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <div className="inline-flex rounded-lg bg-muted p-0.5">
                {petOptions.map((opt) => (
                  <SegmentedOption
                    key={opt.value}
                    active={petPlacement === opt.value}
                    title={opt.hint}
                    dataSlot={opt.dataSlot}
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

          {/* 4. 本机服务启动方式（仅支持本机运行时的桌面端展示） */}
          {canUseLocalRuntime ? (
            <div className="space-y-3 p-4" data-slot="settings-launch-mode">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-[14px] font-medium text-foreground">本机服务启动方式</div>
                  <div className="text-[12.5px] text-muted-foreground">
                    {activeLaunchModeHint}
                  </div>
                </div>
                <div className="inline-flex shrink-0 rounded-lg bg-muted p-0.5">
                  {launchModeOptions.map((opt) => (
                    <SegmentedOption
                      key={opt.value}
                      active={localLaunchMode === opt.value}
                      title={opt.hint}
                      dataSlot={`settings-launch-mode-${opt.value}`}
                      onClick={() => handleSelectLaunchMode(opt.value)}
                    >
                      {opt.label}
                    </SegmentedOption>
                  ))}
                </div>
              </div>

              {pendingSwitchMode ? (
                <div
                  data-slot="settings-launch-mode-banner"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary/8 px-3.5 py-2.5 text-[12.5px]"
                >
                  <span className="min-w-0 flex-1 text-foreground">
                    已保存为「
                    {pendingSwitchMode === 'persistent' ? '后台常驻运行' : '随应用启动与退出'}
                    」，下次打开自动生效。当前仍连接着
                    {connection.mode === 'persistent' ? '后台常驻服务' : '随应用启动服务'}
                    ，是否立即切换？
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={switchingRuntime}
                      onClick={() => {
                        switchGenRef.current += 1;
                        setPendingSwitchMode(null);
                        setSwitchError(null);
                      }}
                    >
                      稍后
                    </Button>
                    <AsyncActionButton
                      variant="default"
                      size="sm"
                      data-slot="settings-switch-runtime-btn"
                      loadingText="切换中…"
                      onClick={handleSwitchRuntimeNow}
                    >
                      <RefreshCw className="size-3.5" strokeWidth={1.75} />
                      立即切换
                    </AsyncActionButton>
                  </div>
                </div>
              ) : null}

              {switchError ? (
                <div
                  role="alert"
                  className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2.5 text-[12.5px] text-foreground"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-destructive">暂时无法切换本机启动方式</span>
                    {pendingSwitchMode ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={switchingRuntime}
                        onClick={() => void handleSwitchRuntimeNow()}
                        className="h-7 px-2.5 text-[12px]"
                      >
                        重试切换
                      </Button>
                    ) : null}
                  </div>
                  <details className="text-[11.5px] text-muted-foreground">
                    <summary className="cursor-pointer select-none hover:text-foreground">
                      查看详情
                    </summary>
                    <pre className="mt-1.5 max-h-24 select-all overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px]">
                      {switchError}
                    </pre>
                  </details>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 5. 公网链接自动预览（M03：绑定 useUiStore.webPreviewEnabled 持久化开关） */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-medium text-foreground">公网链接自动预览</div>
              <div className="text-[12.5px] text-muted-foreground">
                悬停消息中的公网网页链接时自动抓取摘要卡片，关闭后仅显示轻量域名提示
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={webPreviewEnabled}
              aria-label="公网链接自动预览"
              data-slot="settings-web-preview-switch"
              onClick={() => setWebPreviewEnabled(!webPreviewEnabled)}
              className={cn(
                'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border p-0.5 tx-fast cursor-pointer',
                webPreviewEnabled
                  ? 'border-primary bg-primary'
                  : 'border-input bg-muted',
              )}
            >
              <span
                className={cn(
                  'block size-4.5 rounded-full bg-card shadow-xs transition-transform duration-150',
                  webPreviewEnabled ? 'translate-x-5' : 'translate-x-0',
                )}
              />
            </button>
          </div>

          {/* 6. 排版风格（design/0023） */}
          <div
            data-slot="settings-markdown-preset"
            className="flex flex-wrap items-center justify-between gap-3 p-4"
          >
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-medium text-foreground">排版风格</div>
              <div className="text-[12.5px] text-muted-foreground">
                统一调节对话长文与文档阅读的标题韵律、段落呼吸感与列表层次
              </div>
            </div>
            <div className="inline-flex shrink-0 rounded-lg bg-muted p-0.5">
              {markdownPresetOptions.map((opt) => (
                <SegmentedOption
                  key={opt.value}
                  active={markdownPreset === opt.value}
                  dataSlot={`settings-markdown-preset-${opt.value}`}
                  onClick={() => setMarkdownPreset(opt.value)}
                >
                  {opt.label}
                </SegmentedOption>
              ))}
            </div>
          </div>

          {/* 7. 阅读字号（design/0023） */}
          <div
            data-slot="settings-markdown-scale"
            className="flex flex-wrap items-center justify-between gap-3 p-4"
          >
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-medium text-foreground">阅读字号</div>
              <div className="text-[12.5px] text-muted-foreground">
                按需缩放正文基准字号与行高比例，兼顾窄屏密度与长文舒适度
              </div>
            </div>
            <div className="inline-flex shrink-0 rounded-lg bg-muted p-0.5">
              {markdownScaleOptions.map((opt) => (
                <SegmentedOption
                  key={opt.value}
                  active={markdownScale === opt.value}
                  dataSlot={`settings-markdown-scale-${opt.value}`}
                  onClick={() => setMarkdownScale(opt.value)}
                >
                  {opt.label}
                </SegmentedOption>
              ))}
            </div>
          </div>

          {/* 8. 流式呈现（design/0023） */}
          <div
            data-slot="settings-markdown-streaming"
            className="flex flex-wrap items-center justify-between gap-3 p-4"
          >
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-medium text-foreground">流式呈现</div>
              <div className="text-[12.5px] text-muted-foreground">
                柔和流式以自然节奏渐显新字，即时直出则随生成结果立即呈现
              </div>
            </div>
            <div className="inline-flex shrink-0 rounded-lg bg-muted p-0.5">
              {markdownStreamingOptions.map((opt) => (
                <SegmentedOption
                  key={opt.value}
                  active={markdownStreamingStyle === opt.value}
                  dataSlot={`settings-markdown-streaming-${opt.value}`}
                  onClick={() => setMarkdownStreamingStyle(opt.value)}
                >
                  {opt.label}
                </SegmentedOption>
              ))}
            </div>
          </div>
        </section>

        {/* 系统详情标签页：项目库 / 智能体能力矩阵 / 模型配置摘要（L3 诊断已收口至全局命令面板按需弹窗） */}
        <section aria-label="项目与智能体配置" data-slot="settings-tabs-section">
          <Tabs
            value={activeTab}
            onValueChange={(next) => setActiveTab(next as VisibleSettingsTabKey)}
            className="space-y-4"
          >
            <TabsList data-slot="settings-tabs">
              <TabsTrigger value="projects" className="gap-1.5">
                <FolderGit2 className="size-3.5" strokeWidth={1.75} />
                <span>项目库</span>
              </TabsTrigger>
              <TabsTrigger value="harnesses">智能体能力矩阵</TabsTrigger>
              <TabsTrigger value="models">模型配置摘要</TabsTrigger>
            </TabsList>

            <TabsContent value="projects">
              <ProjectLibrarySettings />
            </TabsContent>
            <TabsContent value="harnesses" className="space-y-6">
              <HarnessIsolationPanel />
              <HarnessMatrixView />
            </TabsContent>
            <TabsContent value="models">
              <ModelSummaryView />
            </TabsContent>
          </Tabs>
        </section>
      </div>
    </div>
  );
};
SettingsPage.displayName = 'SettingsPage';

// ==============================
// 私有分段按钮子组件
// ==============================

// 设置项卡片内的紧凑分段切换按钮属性。
interface SegmentedOptionProps {
  active: boolean; // 是否为当前选中的激活项
  disabled?: boolean; // 是否在当前运行态下被禁用
  title?: string; // 可选悬停提示文本（常用于说明选项影响）
  dataSlot?: string; // 可选稳定测试定位属性
  onClick: () => void; // 点击选中触发的回调
  children: React.ReactNode; // 按钮展示标签内容
}

// 统一的分段选项按钮封装，保持浅色/暗色主题下的对比与禁用状态。
function SegmentedOption({
  active,
  disabled = false,
  title,
  dataSlot,
  onClick,
  children,
}: SegmentedOptionProps) {
  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      data-slot={dataSlot}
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
