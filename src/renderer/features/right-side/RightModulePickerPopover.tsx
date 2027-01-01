/**
 * `[Renderer]` 右侧卡片顶栏 `+` 协作模块与插件扩展选择弹出菜单组件。
 *
 * @remarks
 * 对应设计与规范见 `design/0008`、`design/0078`、`spec/0007` 与 `spec/0008`；
 * 菜单开合通过 `popoverOpenCount` 同步驱动主进程原生 `WebContentsView` 遮挡信号。
 */

import * as React from 'react';
import { Check, Plus } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ActionTooltip } from '@/components/ui/tooltip';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { useRightSideActivationMap } from '@/stores/right-side-activation';
import {
  selectVisibleRightSideModules,
  useUiStore,
  type PluginTabId,
  type RightPaneState,
  type RightSideModuleId,
  type RightSidePluginSlot,
  type RightSideTabId,
} from '@/stores/ui.store';
import { RightModuleIcon, RightPluginIcon } from './RightModuleIcon';

// ==============================
// 导出组件 Props 接口（内部子组件）
// ==============================

/**
 * {@link RightModulePickerPopover} 组件属性。
 *
 * @internal
 */
export interface RightModulePickerPopoverProps {
  /** 所属右侧面板索引。 */
  paneIdx: 0 | 1;

  /** 当前面板运行时状态快照。 */
  pane: RightPaneState;

  /** 当前有效激活标签页标识（内置模块、插件标签或 `null`）。 */
  effectiveActiveTab: RightSideTabId | null;

  /** 当前已注册且允许展示在界面中的插件槽位列表。 */
  registeredPluginSlots: readonly RightSidePluginSlot[];

  /**
   * 弹出菜单相对触发按钮的水平对齐方式。
   *
   * @defaultValue 'end'
   */
  align?: 'start' | 'center' | 'end';

  /**
   * 触发按钮在顶栏中的摆放槽位：`'inline'` 为紧跟标签末尾的快捷加号，`'trailing'` 为顶栏最右侧常驻加号。
   *
   * @defaultValue 'trailing'
   */
  placement?: 'inline' | 'trailing';

  /** 可选附加到触发按钮上的自定义类名。 */
  triggerClassName?: string;
}

// ==============================
// 导出组件实现（内部子组件）
// ==============================

/**
 * `[Renderer]` 右侧卡片顶栏 `+` 协作模块与插件扩展选择弹出菜单。
 *
 * @internal
 *
 * @remarks
 * 菜单开启和关闭时通过 `popoverCountedRef` 幂等地同步增减
 * {@link useUiStore} 的 `popoverOpenCount` 计数，并在组件卸载时兜底减一，
 * 以确保 Electron 原生 `WebContentsView` 遮挡信号不会因半途卸载而永久卡在开启状态。
 *
 * @param props - 组件属性 {@link RightModulePickerPopoverProps}
 * @returns 带 Popover 触发器与菜单内容的节点
 */
export const RightModulePickerPopover: React.FC<RightModulePickerPopoverProps> = ({
  paneIdx,
  pane,
  effectiveActiveTab,
  registeredPluginSlots,
  align = 'end',
  placement = 'trailing',
  triggerClassName,
}) => {
  const { t } = useAppTranslation('rightSide');
  const openModuleInPane = useUiStore((s) => s.openModuleInPane);
  const openPluginInPane = useUiStore((s) => s.openPluginInPane);
  const adjustPopoverOpenCount = useUiStore((s) => s.adjustPopoverOpenCount);
  const daemonCapabilities = useConnectionStore((s) => s.connection.handshake?.capabilities);
  const visibleModules = selectVisibleRightSideModules(daemonCapabilities);
  const { getDecision } = useRightSideActivationMap();

  const [pickerOpen, setPickerOpen] = React.useState(false);
  const popoverCountedRef = React.useRef(false);

  // 同步 `+` 弹出菜单开启计数至 ui.store，驱动原生 WebContentsView 遮挡挂起
  const handlePickerOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      setPickerOpen(nextOpen);
      if (nextOpen && !popoverCountedRef.current) {
        popoverCountedRef.current = true;
        adjustPopoverOpenCount(1);
      } else if (!nextOpen && popoverCountedRef.current) {
        popoverCountedRef.current = false;
        adjustPopoverOpenCount(-1);
      }
    },
    [adjustPopoverOpenCount],
  );

  React.useEffect(() => {
    return () => {
      if (popoverCountedRef.current) {
        popoverCountedRef.current = false;
        useUiStore.getState().adjustPopoverOpenCount(-1);
      }
    };
  }, []);

  const handleOpenModuleFromMenu = (moduleId: RightSideModuleId) => {
    handlePickerOpenChange(false);
    React.startTransition(() => {
      openModuleInPane(paneIdx, moduleId);
    });
  };

  const handleOpenPluginFromMenu = (pluginTabId: PluginTabId) => {
    handlePickerOpenChange(false);
    React.startTransition(() => {
      openPluginInPane(paneIdx, pluginTabId);
    });
  };

  return (
    <Popover open={pickerOpen} onOpenChange={handlePickerOpenChange}>
      <ActionTooltip content={t('shell.openModuleTitle')} side="bottom" disabled={pickerOpen}>
        <PopoverTrigger
          render={
            <button
              type="button"
              data-slot={
                placement === 'inline'
                  ? 'right-side-tab-add-btn'
                  : 'right-side-toolbar-add-btn'
              }
              data-picker-placement={placement}
              aria-label={t('shell.addOrSwitchModule')}
              aria-haspopup="menu"
              aria-expanded={pickerOpen}
              className={cn(
                'flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground',
                triggerClassName,
              )}
            />
          }
        >
          <Plus className="size-4" strokeWidth={1.75} aria-hidden="true" />
        </PopoverTrigger>
      </ActionTooltip>
      <PopoverContent
        align={align}
        sideOffset={6}
        role="menu"
        aria-label={t('shell.selectRightModuleAria')}
        className="popover-glass w-60 rounded-xl border border-border p-1.5 select-none"
      >
        <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
          {t('shell.collabModules')}
        </div>
        <div className="space-y-0.5">
          {visibleModules.map((mod) => {
            const isOpen = pane.openTabs.includes(mod.id);
            const isActive = effectiveActiveTab === mod.id;
            const decision = getDecision(mod.id);
            const disabled = !decision.active;
            return (
              <button
                key={mod.id}
                type="button"
                role="menuitem"
                disabled={disabled}
                aria-disabled={disabled || undefined}
                data-module-id={mod.id}
                data-activation-state={disabled ? 'inactive' : 'active'}
                title={disabled ? decision.reasonMessage : undefined}
                onClick={() => {
                  if (disabled) return;
                  handleOpenModuleFromMenu(mod.id);
                }}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] tx-fast',
                  disabled
                    ? 'cursor-not-allowed text-muted-foreground opacity-55'
                    : isActive
                      ? 'cursor-pointer bg-accent font-medium text-foreground'
                      : 'cursor-pointer text-foreground/90 hover:bg-accent/65',
                )}
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex min-w-0 items-center gap-2">
                    <RightModuleIcon
                      moduleId={mod.id}
                      className={cn(
                        'size-3.5 shrink-0',
                        !disabled && isActive ? 'text-emphasis' : 'text-muted-foreground',
                      )}
                    />
                    <span className="truncate">{t(`modules.${mod.id}`)}</span>
                  </span>
                  {disabled && decision.reasonMessage ? (
                    <span className="truncate pl-5.5 text-[10.5px] text-muted-foreground">
                      {decision.reasonMessage}
                    </span>
                  ) : null}
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {isOpen ? (
                    <Check
                      className="size-3.5 text-emphasis"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>

        {registeredPluginSlots.length > 0 ? (
          <div data-slot="right-menu-extensions" className="mt-1.5 border-t border-border pt-1.5">
            <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
              {t('shell.extensions')}
            </div>
            <div className="space-y-0.5">
              {registeredPluginSlots.map((slot) => {
                const isOpen = pane.openPluginTabs.includes(slot.tabId);
                const isActive = effectiveActiveTab === slot.tabId;
                const decision = getDecision(slot.tabId);
                const disabled = !decision.active;
                return (
                  <button
                    key={slot.tabId}
                    type="button"
                    role="menuitem"
                    disabled={disabled}
                    aria-disabled={disabled || undefined}
                    data-menu-plugin-id={slot.pluginId}
                    data-activation-state={disabled ? 'inactive' : 'active'}
                    title={disabled ? decision.reasonMessage : undefined}
                    onClick={() => {
                      if (disabled) return;
                      handleOpenPluginFromMenu(slot.tabId);
                    }}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] tx-fast',
                      disabled
                        ? 'cursor-not-allowed text-muted-foreground opacity-55'
                        : isActive
                          ? 'cursor-pointer bg-accent font-medium text-foreground'
                          : 'cursor-pointer text-foreground/90 hover:bg-accent/65',
                    )}
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="flex min-w-0 items-center gap-2">
                        <RightPluginIcon
                          icon={slot.icon}
                          className={cn(
                            'size-3.5 shrink-0',
                            !disabled && isActive ? 'text-emphasis' : 'text-muted-foreground',
                          )}
                        />
                        <span className="truncate">{slot.title}</span>
                      </span>
                      {disabled && decision.reasonMessage ? (
                        <span className="truncate pl-5.5 text-[10.5px] text-muted-foreground">
                          {decision.reasonMessage}
                        </span>
                      ) : null}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      {isOpen ? (
                        <Check
                          className="size-3.5 text-emphasis"
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
};
RightModulePickerPopover.displayName = 'RightModulePickerPopover';
