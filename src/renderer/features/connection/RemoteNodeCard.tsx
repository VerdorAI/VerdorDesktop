/**
 * `[Renderer]` 远端直连节点（Connect HTTPS / Direct TLS 指纹钉扎 / SSH 隧道）连接与档案管理卡片（`design/0001`、`spec/0002`）。
 */

import * as React from 'react';
import { Globe, Plus } from 'lucide-react';
import type { RemoteNodeProfile } from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { supportsTransport, type PlatformCapabilities } from '@/platform/capabilities';
import { useConnectionStore } from '@/stores/connection.store';
import {
  buildProfileOnlyPayload,
  buildRemoteConnectionConfig,
  type DirectRemoteTab,
  type RemoteNodeFormValues,
} from './remoteNodeConfig';
import { RemoteNodeForms } from './RemoteNodeForms';
import { SavedProfilesSection } from './SavedProfilesSection';

// ==============================
// 导出属性契约与远端连接卡片组件
// ==============================

/**
 * {@link RemoteNodeCard} 组件的输入属性。
 */
export interface RemoteNodeCardProps {
  /** 当前宿主环境能力矩阵，决定可开启的传输协议选项卡（如 Web 下隐藏 Direct TLS 与 SSH）。 */
  capabilities: PlatformCapabilities;
  /** 远端节点连接并握手成功后的回调，参数为活跃节点 ID。 */
  onConnected?: (nodeId: string) => void;
  /** 附加到最外层卡片容器的样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` 直连远端节点管理与接入卡片。
 *
 * @remarks
 * 根据 `capabilities` 动态裁切可使用的直连协议：
 * - **Connect HTTPS**：Electron 桌面端与纯静态 Web 端均可用；
 * - **Direct TLS**：仅桌面端可用，且强制要求服务端叶子证书 SHA-256 指纹钉扎校验；
 * - **SSH 隧道**：由 `capabilities.canUseSshTunnel` 门控，仅桌面端可拉起系统 `ssh` 子进程隧道。
 *
 * 已保存节点档案由 {@link SavedProfilesSection} 呈现，表单输入与校验逻辑由
 * {@link RemoteNodeForms} 承担；为符合安全红线，所有认证凭据（`bearerToken`）仅存留于内存会话态，
 * 落盘保存配置档案时自动剥离。
 */
export const RemoteNodeCard: React.FC<RemoteNodeCardProps> = ({
  capabilities,
  onConnected,
  className,
}) => {
  const { t } = useAppTranslation('nav');
  const profiles = useConnectionStore((s) => s.profiles);
  const connection = useConnectionStore((s) => s.connection);
  const connect = useConnectionStore((s) => s.connect);
  const saveProfile = useConnectionStore((s) => s.saveProfile);
  const deleteProfile = useConnectionStore((s) => s.deleteProfile);
  const pendingDeepLinkDraft = useConnectionStore((s) => s.pendingDeepLinkDraft);
  const consumePendingDeepLinkDraft = useConnectionStore((s) => s.consumePendingDeepLinkDraft);

  const availableTabs = React.useMemo<DirectRemoteTab[]>(() => {
    const tabs: DirectRemoteTab[] = [];
    if (supportsTransport(capabilities, 'connect_https')) tabs.push('connect_https');
    if (supportsTransport(capabilities, 'direct_tcp')) tabs.push('direct_tcp');
    if (capabilities.canUseSshTunnel && supportsTransport(capabilities, 'ssh_tunnel')) {
      tabs.push('ssh_tunnel');
    }
    return tabs;
  }, [capabilities]);

  const [transport, setTransport] = React.useState<DirectRemoteTab>(
    () => availableTabs[0] ?? 'connect_https',
  );
  const [formOpen, setFormOpen] = React.useState(false);

  React.useEffect(() => {
    if (!availableTabs.includes(transport)) {
      setTransport(availableTabs[0] ?? 'connect_https');
    }
  }, [availableTabs, transport]);

  const [values, setValues] = React.useState<RemoteNodeFormValues>(EMPTY_FORM_VALUES);
  const [formError, setFormError] = React.useState<string | null>(null);

  // 消费来自 verdor://connect?mode=direct 确认弹窗的瞬态预填草稿
  React.useEffect(() => {
    if (!pendingDeepLinkDraft || pendingDeepLinkDraft.kind !== 'connect' || pendingDeepLinkDraft.mode !== 'direct') {
      return;
    }
    const draft = consumePendingDeepLinkDraft('connect');
    if (!draft) return;
    const rawEndpoint = draft.endpoint ?? '';
    const isHttpEndpoint = /^https?:\/\//i.test(rawEndpoint);
    const desiredTab: DirectRemoteTab =
      (!isHttpEndpoint || Boolean(draft.fingerprint)) && availableTabs.includes('direct_tcp')
        ? 'direct_tcp'
        : availableTabs[0] ?? 'connect_https';
    setTransport(desiredTab);
    setValues({
      ...EMPTY_FORM_VALUES,
      profileName: draft.label ?? '',
      address: rawEndpoint,
      certSha256: draft.fingerprint ?? '',
    });
    setFormError(null);
    setFormOpen(true);
  }, [availableTabs, consumePendingDeepLinkDraft, pendingDeepLinkDraft]);

  const directProfiles = React.useMemo(
    () => profiles.filter((p) => p.transport !== 'hub_zk_relay'),
    [profiles],
  );

  const handleFieldChange = React.useCallback(
    <K extends keyof RemoteNodeFormValues>(field: K, value: RemoteNodeFormValues[K]) => {
      setValues((prev) => ({ ...prev, [field]: value }));
    },
    [],
  );

  const resetForm = React.useCallback(() => {
    setValues(EMPTY_FORM_VALUES);
    setFormError(null);
  }, []);

  const loadProfileIntoForm = React.useCallback(
    (profile: RemoteNodeProfile) => {
      if (profile.transport === 'hub_zk_relay') return;
      if (
        profile.transport === 'connect_https' ||
        profile.transport === 'direct_tcp' ||
        profile.transport === 'ssh_tunnel'
      ) {
        if (availableTabs.includes(profile.transport)) {
          setTransport(profile.transport);
        }
      }
      setValues({
        profileId: profile.id,
        profileName: profile.name,
        address: profile.address ?? '',
        certSha256: profile.certSha256 ?? '',
        serverName: profile.serverName ?? '',
        bearerToken: '',
        sshTarget: profile.sshTarget ?? '',
        remoteSocketPath: profile.remoteSocketPath ?? '',
        sshPort: profile.sshPort ? String(profile.sshPort) : '',
        identityFile: profile.identityFile ?? '',
      });
      setFormError(null);
      setFormOpen(true);
    },
    [availableTabs],
  );

  const handleSaveOnly = async () => {
    setFormError(null);
    const built = buildProfileOnlyPayload(transport, values);
    if (!built.ok) {
      setFormError(built.error);
      return;
    }
    await saveProfile(built.profilePayload);
    resetForm();
    setFormOpen(false);
  };

  const handleConnectSubmit = async () => {
    setFormError(null);
    const built = buildRemoteConnectionConfig(transport, values);
    if (!built.ok) {
      setFormError(built.error);
      return;
    }
    try {
      await saveProfile(built.profilePayload).catch(() => {});
      const next = await connect(built.config);
      if (next.status === 'connected' && !next.error) {
        const nodeId = useConnectionStore.getState().activeNodeId;
        if (nodeId) onConnected?.(nodeId);
      } else if (next.error) {
        setFormError(next.error);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleQuickConnectProfile = async (profile: RemoteNodeProfile) => {
    if (!supportsTransport(capabilities, profile.transport)) return;
    if (profile.transport === 'ssh_tunnel' && profile.sshTarget && profile.remoteSocketPath) {
      setFormError(null);
      try {
        const next = await connect({
          mode: 'remote',
          profileId: profile.id,
          profileName: profile.name,
          remote: {
            transport: 'ssh_tunnel',
            sshTarget: profile.sshTarget,
            remoteSocketPath: profile.remoteSocketPath,
            ...(profile.sshPort ? { sshPort: profile.sshPort } : {}),
            ...(profile.identityFile ? { identityFile: profile.identityFile } : {}),
          },
        });
        if (next.status === 'connected' && !next.error) {
          const nodeId = useConnectionStore.getState().activeNodeId;
          if (nodeId) onConnected?.(nodeId);
        } else if (next.error) {
          setFormError(next.error);
        }
      } catch (err) {
        setFormError(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    // Direct TLS 与 Connect HTTPS 需在界面填入运行时内存 Bearer Token 后连接。
    loadProfileIntoForm(profile);
  };

  return (
    <div className={cn('space-y-2.5', className)}>
      <div className="rounded-lg border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Globe className="size-4 text-muted-foreground" strokeWidth={1.75} />
              <span className="text-[14px] font-medium text-foreground">
                {capabilities.canUseSshTunnel
                  ? t('connection.remote.cardTitleWithSsh')
                  : t('connection.remote.cardTitleNoSsh')}
              </span>
            </div>
            <p className="text-[12.5px] text-muted-foreground">
              {capabilities.runtime === 'web'
                ? t('connection.remote.descWeb')
                : t('connection.remote.descDesktop')}
            </p>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              if (formOpen) {
                resetForm();
                setFormOpen(false);
              } else {
                setFormOpen(true);
              }
            }}
          >
            <Plus className="size-3.5" strokeWidth={1.75} />
            {formOpen ? t('connection.remote.collapseForm') : t('connection.remote.newConfig')}
          </Button>
        </div>

        <SavedProfilesSection
          profiles={directProfiles}
          capabilities={capabilities}
          connection={connection}
          onQuickConnect={handleQuickConnectProfile}
          onDelete={(id) => void deleteProfile(id)}
        />

        {formOpen ? (
          <RemoteNodeForms
            availableTabs={availableTabs}
            transport={transport}
            onTransportChange={(tab) => {
              setTransport(tab);
              setFormError(null);
            }}
            values={values}
            onFieldChange={handleFieldChange}
            formError={formError}
            onReset={resetForm}
            onSaveOnly={handleSaveOnly}
            onConnectSubmit={handleConnectSubmit}
          />
        ) : null}
      </div>
    </div>
  );
};
RemoteNodeCard.displayName = 'RemoteNodeCard';

// ==============================
// 私有初始表单状态常量
// ==============================

// 重置与初始化新建远端节点表单使用的空字段快照。
const EMPTY_FORM_VALUES: RemoteNodeFormValues = {
  profileId: '',
  profileName: '',
  address: '',
  certSha256: '',
  serverName: '',
  bearerToken: '',
  sshTarget: '',
  remoteSocketPath: '',
  sshPort: '',
  identityFile: '',
};
