/**
 * `[Renderer]` 工作台底部可选低噪状态栏组件。
 */

import * as React from 'react';
import { StatusIndicator, type StatusKind } from '@/components/common';
import { HarnessBrandIcon } from '@/components/icons';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';

// ==============================
// 导出 Props 契约与状态栏组件
// ==============================

/**
 * {@link StatusBar} 的组件属性接口。
 */
export interface StatusBarProps {
  /** 可选追加至底部栏容器的自定义样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` 工作台底部 28px（`h-7`）低噪状态栏。
 *
 * @remarks
 * 采用语义化 `<footer>` 元素（`data-slot="status-bar"`），左侧显示节点连接状态（含节点级保活重连中/已断开态）
 * 与主机名或传输标签（底层运行参数收口至 L3 诊断弹窗，遵循 `spec/0007`）；右侧显示当前会话绑定的执行引擎品牌图标。
 * 仅依赖全局 Store 与内部 `React.useMemo`，无需额外注入专用 Context。
 */
export const StatusBar: React.FC<StatusBarProps> = ({ className }) => {
  const { t } = useAppTranslation('nav');
  const connection = useConnectionStore((s) => s.connection);
  const session = useSessionStore((s) => s.view.session);

  const hs = connection.handshake;
  const activeHarness = React.useMemo(
    () => connection.harnesses.find((h) => h.kind === session?.harnessKind) ?? null,
    [connection.harnesses, session?.harnessKind],
  );

  const hostLabel = hs?.hostname || connection.transportLabel || '';
  const statusLabel = connection.reconnecting
    ? hostLabel
      ? `${hostLabel} · ${t('app.statusBar.reconnecting')}`
      : t('app.statusBar.reconnecting')
    : connection.status === 'error'
      ? hostLabel
        ? `${hostLabel} · ${t('app.statusBar.serviceDisconnected')}`
        : t('app.statusBar.serviceDisconnected')
      : hostLabel || t('app.statusBar.disconnected');

  return (
    <footer
      data-slot="status-bar"
      data-reconnecting={connection.reconnecting ? 'true' : undefined}
      className={cn(
        'contain-panel flex h-7 shrink-0 items-center justify-between gap-3 border-t border-border bg-sidebar/55 px-3 text-[11.5px] text-muted-foreground select-none',
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <StatusIndicator
          status={mapStatus(connection.status, Boolean(connection.reconnecting))}
          label={statusLabel}
          className="text-[11.5px]"
        />
      </div>

      <div className="flex shrink-0 items-center gap-2.5">
        {session?.harnessKind ? (
          <span className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
            <HarnessBrandIcon
              kind={session.harnessKind}
              providerId={activeHarness?.id}
              size={14}
              variant="mono"
            />
            <span className="hidden sm:inline">
              {activeHarness?.displayName || session.harnessKind.replace('HARNESS_KIND_', '')}
            </span>
          </span>
        ) : null}
      </div>
    </footer>
  );
};
StatusBar.displayName = 'StatusBar';

// ==============================
// 私有状态枚举映射辅助
// ==============================

// 将连接层状态机枚举与节点保活重连标志映射为通用 StatusIndicator 视觉状态。
function mapStatus(
  status: 'disconnected' | 'connecting' | 'connected' | 'error',
  reconnecting: boolean,
): StatusKind {
  if (reconnecting) return 'connecting';
  if (status === 'connected') return 'connected';
  if (status === 'connecting') return 'connecting';
  if (status === 'error') return 'error';
  return 'idle';
}
