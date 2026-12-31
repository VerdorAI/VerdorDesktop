/**
 * `[Renderer]` 右侧协作面板空标签态模块启动台组件。
 *
 * @remarks
 * 对应设计与规范见 `design/0008`、`design/0071`、`design/0078` 与 `spec/0007`；
 * 根据 Daemon 握手能力筛选可见内置协作模块，并在存在已注册扩展时追加插件槽位入口分组。
 */

import * as React from 'react';
import { ChevronRight } from 'lucide-react';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { useRightSideActivationMap } from '@/stores/right-side-activation';
import {
  selectVisibleRightSideModules,
  useUiStore,
  type RightSideModuleId,
} from '@/stores/ui.store';
import { RightModuleIcon, RightPluginIcon } from './RightModuleIcon';

// ==============================
// 私有模块色阶配置
// ==============================

const MODULE_ICON_TONE: Readonly<Record<RightSideModuleId, string>> = {
  git: 'bg-emphasis/12 text-emphasis',
  files: 'bg-[var(--verdor-lapis)]/12 text-lapis',
  artifacts: 'bg-emphasis/12 text-emphasis',
  board: 'bg-[var(--verdor-amber)]/12 text-[var(--verdor-amber)]',
  terminal: 'bg-muted text-muted-foreground',
  browser: 'bg-[var(--verdor-plum)]/12 text-[var(--verdor-plum)]',
};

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
 * 依赖 {@link useUiStore} 与 {@link useConnectionStore} 读取并操作右侧面板状态：
 * - 按 Daemon 能力展示可见的内置协作模块（覆盖 `git`、`files`、`artifacts`、`board`、`terminal`、`browser` 共 6 个模块）及其 Sheet 策略标签；
 * - 当存在 `register === true` 的 `ui.right_side@v1` 插件槽位时追加「扩展」分组，无可用扩展时自动隐藏该区块（不会渲染空骨架）。
 *
 * @param props - 组件属性 {@link RightModuleLaunchpadProps}
 * @returns 启动台视图元素
 */
export const RightModuleLaunchpad: React.FC<RightModuleLaunchpadProps> = ({
  paneIdx,
  className,
}) => {
  const { t } = useAppTranslation('rightSide');
  const openModuleInPane = useUiStore((s) => s.openModuleInPane);
  const openPluginInPane = useUiStore((s) => s.openPluginInPane);
  const rightSidePluginSlots = useUiStore((s) => s.rightSidePluginSlots);
  const daemonCapabilities = useConnectionStore((s) => s.connection.handshake?.capabilities);
  const visibleModules = selectVisibleRightSideModules(daemonCapabilities);
  const { getDecision } = useRightSideActivationMap();

  const registeredPlugins = React.useMemo(
    () => Object.values(rightSidePluginSlots).filter((slot) => slot.register),
    [rightSidePluginSlots],
  );

  return (
    <div
      data-slot="right-module-launchpad"
      className={cn(
        'flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto p-5 select-none',
        className,
      )}
    >
      <div className="w-full max-w-[316px] space-y-3.5">
        <div className="space-y-1 text-center">
          <div className="text-[14px] font-semibold text-foreground">{t('shell.openModuleTitle')}</div>
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            {t('shell.openModuleSubtitle')}
          </p>
        </div>

        <div className="space-y-2">
          {visibleModules.map((mod) => {
            const decision = getDecision(mod.id);
            const disabled = !decision.active;
            const badgeTone =
              mod.policy === 'sheet-on-select'
                ? 'primary'
                : mod.policy === 'sheet-optional'
                  ? 'lapis'
                  : 'muted';
            const badgeLabel =
              mod.policy === 'sheet-on-select'
                ? t('shell.policySheetOnSelect')
                : mod.policy === 'sheet-optional'
                  ? t('shell.policySheetOptional')
                  : t('shell.policyLockedCompact');
            return (
              <button
                key={mod.id}
                type="button"
                disabled={disabled}
                aria-disabled={disabled || undefined}
                data-pane-open-mod={mod.id}
                data-activation-state={disabled ? 'inactive' : 'active'}
                title={disabled ? decision.reasonMessage : undefined}
                onClick={() => {
                  if (disabled) return;
                  React.startTransition(() => openModuleInPane(paneIdx, mod.id));
                }}
                className={cn(
                  'flex w-full items-center justify-between gap-2.5 rounded-xl border border-border bg-background/60 px-3 py-2.5 text-left tx-fast',
                  disabled
                    ? 'cursor-not-allowed opacity-55'
                    : 'cursor-pointer hover:border-emphasis/45 hover:bg-accent/55',
                )}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={cn(
                      'flex size-7 shrink-0 items-center justify-center rounded-lg',
                      disabled ? 'bg-muted text-muted-foreground' : MODULE_ICON_TONE[mod.id],
                    )}
                  >
                    <RightModuleIcon moduleId={mod.id} className="size-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
                      <span>{t(`modules.${mod.id}`)}</span>
                      {disabled ? (
                        <StatusMicroBadge tone="muted">{t('activation.badgeUnavailable')}</StatusMicroBadge>
                      ) : (
                        <StatusMicroBadge tone={badgeTone}>{badgeLabel}</StatusMicroBadge>
                      )}
                    </div>
                    <div className="truncate text-[11px] text-muted-foreground">
                      {disabled ? decision.reasonMessage : t(`moduleDescriptions.${mod.id}`)}
                    </div>
                  </div>
                </div>
                {!disabled ? (
                  <ChevronRight
                    className="size-3.5 shrink-0 text-muted-foreground"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                ) : null}
              </button>
            );
          })}
        </div>

        {registeredPlugins.length > 0 ? (
          <div data-slot="right-launchpad-extensions" className="space-y-2 pt-1">
            <div className="px-1 text-[11px] font-medium text-muted-foreground">
              {t('shell.extensionModules')}
            </div>
            <div className="space-y-2">
              {registeredPlugins.map((slot) => {
                const decision = getDecision(slot.tabId);
                const disabled = !decision.active;
                const isSheetCapable =
                  slot.sheet.enabled && slot.sheet.policy !== 'locked-compact';
                return (
                  <button
                    key={slot.tabId}
                    type="button"
                    disabled={disabled}
                    aria-disabled={disabled || undefined}
                    data-pane-open-plugin={slot.pluginId}
                    data-activation-state={disabled ? 'inactive' : 'active'}
                    title={disabled ? decision.reasonMessage : undefined}
                    onClick={() => {
                      if (disabled) return;
                      React.startTransition(() => {
                        openPluginInPane(paneIdx, slot.tabId);
                      });
                    }}
                    className={cn(
                      'flex w-full items-center justify-between gap-2.5 rounded-xl border border-border bg-background/60 px-3 py-2.5 text-left tx-fast',
                      disabled
                        ? 'cursor-not-allowed opacity-55'
                        : 'cursor-pointer hover:border-emphasis/45 hover:bg-accent/55',
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={cn(
                          'flex size-7 shrink-0 items-center justify-center rounded-lg',
                          disabled ? 'bg-muted text-muted-foreground' : 'bg-emphasis/12 text-emphasis',
                        )}
                      >
                        <RightPluginIcon icon={slot.icon} className="size-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
                          <span className="truncate">{slot.title}</span>
                          {disabled ? (
                            <StatusMicroBadge tone="muted">{t('activation.badgeUnavailable')}</StatusMicroBadge>
                          ) : (
                            <StatusMicroBadge tone={isSheetCapable ? 'primary' : 'muted'}>
                              {isSheetCapable
                                ? t('shell.policySheetOnSelect')
                                : t('shell.policyLockedCompact')}
                            </StatusMicroBadge>
                          )}
                        </div>
                        <div className="truncate text-[11px] text-muted-foreground">
                          {disabled
                            ? decision.reasonMessage
                            : slot.description ||
                              t('shell.pluginFallbackDesc', { pluginId: slot.pluginId })}
                        </div>
                      </div>
                    </div>
                    {!disabled ? (
                      <ChevronRight
                        className="size-3.5 shrink-0 text-muted-foreground"
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                    ) : null}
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
