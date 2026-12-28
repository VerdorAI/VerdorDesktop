/**
 * `[Renderer]` 已保存直连远端节点档案清单区（`RemoteNodeCard` 内部拆分，按运行时能力诚实裁切不可用协议）。
 */

import { Trash2 } from 'lucide-react';
import type { ConnectionState, RemoteNodeProfile } from '@shared/types/index';
import { AsyncActionButton, StatusIndicator } from '@/components/common';
import { Button } from '@/components/ui/button';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { supportsTransport, type PlatformCapabilities } from '@/platform/capabilities';
import { TRANSPORT_LABEL } from './remoteNodeConfig';

// ==============================
// 导出属性契约与已保存配置列表区
// ==============================

/**
 * {@link SavedProfilesSection} 组件的输入属性。
 *
 * @internal
 */
export interface SavedProfilesSectionProps {
  /** 已过滤（排除 `hub_zk_relay`）的直连远端配置档案列表。 */
  profiles: readonly RemoteNodeProfile[];
  /** 当前宿主平台运行态能力矩阵，用于判断每条配置的协议是否在当前环境可用。 */
  capabilities: PlatformCapabilities;
  /** 当前连接状态快照，用于高亮已连中的远端配置行。 */
  connection: ConnectionState;
  /** 点击快捷「连接 / 载入连接」按钮时触发的异步处理函数。 */
  onQuickConnect: (profile: RemoteNodeProfile) => Promise<void>;
  /** 点击删除配置垃圾桶图标时触发的删除动作，传入档案 `id`。 */
  onDelete: (profileId: string) => void;
}

/**
 * `[Renderer]` 渲染已保存的直连远端节点档案列表并提供快速连接与删除操作。
 *
 * @remarks
 * 根据 `capabilities` 对当前运行态不支持的协议（如纯静态 Web 态中的 `direct_tcp` 与
 * `ssh_tunnel`）诚实置灰禁用并展示「仅桌面端」标签；`profiles` 为空时返回 `null`。
 *
 * @param props - 组件属性，参见 {@link SavedProfilesSectionProps}
 * @returns 已保存节点配置列表；无数据时返回 `null`
 * @internal
 */
export function SavedProfilesSection({
  profiles,
  capabilities,
  connection,
  onQuickConnect,
  onDelete,
}: SavedProfilesSectionProps) {
  const { t } = useAppTranslation('nav');
  if (profiles.length === 0) return null;

  return (
    <div className="mt-3.5 divide-y divide-border rounded-lg border border-border bg-background/50">
      {profiles.map((profile) => {
        const supported = supportsTransport(capabilities, profile.transport);
        const isConnectedHere =
          connection.status === 'connected' &&
          connection.endpointAddress === (profile.address || profile.sshTarget);

        return (
          <div
            key={profile.id}
            className={cn(
              'flex items-center justify-between gap-3 px-3 py-2.5',
              !supported && 'opacity-55',
            )}
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center gap-2">
                <StatusIndicator status={isConnectedHere ? 'connected' : 'idle'} />
                <span className="truncate text-[13px] font-medium text-foreground">
                  {profile.name}
                </span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  {TRANSPORT_LABEL[profile.transport]}
                </span>
              </div>
              <div className="truncate font-mono text-[11.5px] text-muted-foreground">
                {profile.address || `${profile.sshTarget} → ${profile.remoteSocketPath}`}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <AsyncActionButton
                variant="outline"
                size="sm"
                disabled={!supported}
                title={
                  supported
                    ? profile.transport === 'ssh_tunnel'
                      ? t('connection.savedProfiles.sshConnectTitle')
                      : t('connection.savedProfiles.loadTokenTitle')
                    : t('connection.savedProfiles.webUnsupportedTitle')
                }
                onClick={() => onQuickConnect(profile)}
              >
                {supported
                  ? profile.transport === 'ssh_tunnel'
                    ? t('connection.savedProfiles.connect')
                    : t('connection.savedProfiles.loadAndConnect')
                  : t('connection.savedProfiles.desktopOnly')}
              </AsyncActionButton>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => onDelete(profile.id)}
                aria-label={t('connection.savedProfiles.deleteAria', { name: profile.name })}
                title={t('connection.savedProfiles.deleteTitle')}
              >
                <Trash2 className="size-3.5" strokeWidth={1.75} />
              </Button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
