import * as React from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { RIGHT_SIDE_MODULES, useUiStore } from '@/stores/ui.store';
import { RightModuleIcon, RightPluginIcon } from './RightModuleIcon';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link RightModuleLaunchpad} 组件属性。
 */
export interface RightModuleLaunchpadProps {
  /** 目标右侧面板索引（`0` 为上方/主面板，`1` 为上下一分二时的下方副面板）。 */
  paneIdx: 0 | 1;

  /** 可选附加容器类名。 */
  className?: string;
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 右侧卡片全部标签关闭后展示的空状态协作模块启动台。
 *
 * @remarks
 * 依赖 {@link useUiStore} 读取并操作右侧面板状态：
 * - 展示 5 个内置协作模块（`git`、`files`、`board`、`terminal`、`browser`）及其 Sheet 策略标签；
 * - 当存在 `register === true` 的 `ui.right_side@v1` 插件槽位时追加「扩展」分组，无可用扩展时自动隐藏该区块（不会渲染空骨架）。
 *
 * @param props - 组件属性 {@link RightModuleLaunchpadProps}
 * @returns 启动台视图元素
 */
export const RightModuleLaunchpad: React.FC<RightModuleLaunchpadProps> = ({
  paneIdx,
  className,
}) => {
  const openModuleInPane = useUiStore((s) => s.openModuleInPane);
  const openPluginInPane = useUiStore((s) => s.openPluginInPane);
  const rightSidePluginSlots = useUiStore((s) => s.rightSidePluginSlots);

  const registeredPlugins = React.useMemo(
    () => Object.values(rightSidePluginSlots).filter((slot) => slot.register),
    [rightSidePluginSlots],
  );

  return (
    <div
      data-slot="right-module-launchpad"
      className={cn(
        'flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto p-5',
        className,
      )}
    >
      <div className="w-full max-w-[300px] space-y-3">
        <div className="space-y-1 text-center">
          <div className="text-[13.5px] font-medium text-foreground">打开协作模块</div>
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            当前标签已全部关闭，点击任一模块重新打开
          </p>
        </div>

        <div className="space-y-1.5">
          {RIGHT_SIDE_MODULES.map((mod) => {
            const isSheetCapable = mod.policy === 'sheet-on-select';
            return (
              <button
                key={mod.id}
                type="button"
                data-pane-open-mod={mod.id}
                onClick={() => openModuleInPane(paneIdx, mod.id)}
                className="flex w-full items-center justify-between gap-2 rounded-md border border-border bg-background/60 px-3 py-2 text-left tx-fast cursor-pointer hover:border-primary/45 hover:bg-accent/55"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted/75 text-foreground/85">
                    <RightModuleIcon moduleId={mod.id} className="size-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-medium text-foreground">
                      <span>{mod.label}</span>
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.5 text-[10px] font-normal',
                          isSheetCapable
                            ? 'bg-primary/12 text-primary'
                            : 'bg-muted/80 text-muted-foreground',
                        )}
                      >
                        {isSheetCapable ? '弹出 Sheet' : '锁定紧凑'}
                      </span>
                    </div>
                    <div className="truncate text-[11px] text-muted-foreground">
                      {mod.description}
                    </div>
                  </div>
                </div>
                <ChevronRight
                  className="size-3.5 shrink-0 text-muted-foreground"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              </button>
            );
          })}
        </div>

        {registeredPlugins.length > 0 ? (
          <div data-slot="right-launchpad-extensions" className="space-y-1.5 pt-1">
            <div className="px-1 text-[11px] font-medium text-muted-foreground">扩展</div>
            <div className="space-y-1.5">
              {registeredPlugins.map((slot) => {
                const isSheetCapable =
                  slot.sheet.enabled && slot.sheet.policy !== 'locked-compact';
                return (
                  <button
                    key={slot.tabId}
                    type="button"
                    data-pane-open-plugin={slot.pluginId}
                    onClick={() => openPluginInPane(paneIdx, slot.tabId)}
                    className="flex w-full items-center justify-between gap-2 rounded-md border border-border bg-background/60 px-3 py-2 text-left tx-fast cursor-pointer hover:border-primary/45 hover:bg-accent/55"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted/75 text-foreground/85">
                        <RightPluginIcon icon={slot.icon} className="size-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-medium text-foreground">
                          <span>{slot.title}</span>
                          <span
                            className={cn(
                              'rounded px-1.5 py-0.5 text-[10px] font-normal',
                              isSheetCapable
                                ? 'bg-primary/12 text-primary'
                                : 'bg-muted/80 text-muted-foreground',
                            )}
                          >
                            {isSheetCapable ? '弹出 Sheet' : '锁定紧凑'}
                          </span>
                        </div>
                        <div className="truncate text-[11px] text-muted-foreground">
                          {slot.description || `插件扩展 · ${slot.pluginId}`}
                        </div>
                      </div>
                    </div>
                    <ChevronRight
                      className="size-3.5 shrink-0 text-muted-foreground"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
};
RightModuleLaunchpad.displayName = 'RightModuleLaunchpad';
