import * as React from 'react';
import { Globe, Lock, Plus, ShieldCheck, Terminal, Trash2 } from 'lucide-react';
import type { RemoteNodeProfile, RemoteTransportKind } from '@shared/types/index';
import { AsyncActionButton, StatusIndicator } from '@/components/common';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { supportsTransport, type PlatformCapabilities } from '@/platform/capabilities';
import { useConnectionStore } from '@/stores/connection.store';

export interface RemoteNodeCardProps {
  capabilities: PlatformCapabilities;
  onConnected?: (nodeId: string) => void;
  className?: string;
}

type DirectRemoteTab = 'connect_https' | 'direct_tcp' | 'ssh_tunnel';

const TRANSPORT_LABEL: Record<RemoteTransportKind, string> = {
  connect_https: 'Connect HTTPS',
  direct_tcp: 'Direct TLS',
  ssh_tunnel: 'SSH 隧道',
  hub_zk_relay: 'Hub E2EE',
};

const INPUT_CLASS =
  'flex h-9 w-full rounded-lg border border-input bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground/70 focus-visible:outline-none';

/**
 * Remote node connection panel supporting:
 * - Connect HTTPS (available on both Electron & pure static Web)
 * - Direct TLS with mandatory pinned SHA-256 certificate fingerprint (Electron)
 * - SSH Tunnel (gated by `capabilities.canUseSshTunnel`)
 * Plus saved `RemoteNodeProfile` management.
 */
export const RemoteNodeCard: React.FC<RemoteNodeCardProps> = ({
  capabilities,
  onConnected,
  className,
}) => {
  const profiles = useConnectionStore((s) => s.profiles);
  const connection = useConnectionStore((s) => s.connection);
  const connect = useConnectionStore((s) => s.connect);
  const saveProfile = useConnectionStore((s) => s.saveProfile);
  const deleteProfile = useConnectionStore((s) => s.deleteProfile);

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

  // Shared form fields
  const [profileId, setProfileId] = React.useState('');
  const [profileName, setProfileName] = React.useState('');
  const [address, setAddress] = React.useState('');
  const [certSha256, setCertSha256] = React.useState('');
  const [serverName, setServerName] = React.useState('');
  const [bearerToken, setBearerToken] = React.useState('');
  const [sshTarget, setSshTarget] = React.useState('');
  const [remoteSocketPath, setRemoteSocketPath] = React.useState('');
  const [sshPort, setSshPort] = React.useState('');
  const [identityFile, setIdentityFile] = React.useState('');
  const [formError, setFormError] = React.useState<string | null>(null);

  const directProfiles = React.useMemo(
    () => profiles.filter((p) => p.transport !== 'hub_zk_relay'),
    [profiles],
  );

  const loadProfileIntoForm = (profile: RemoteNodeProfile) => {
    if (profile.transport === 'hub_zk_relay') return;
    setProfileId(profile.id);
    setProfileName(profile.name);
    if (
      profile.transport === 'connect_https' ||
      profile.transport === 'direct_tcp' ||
      profile.transport === 'ssh_tunnel'
    ) {
      if (availableTabs.includes(profile.transport)) {
        setTransport(profile.transport);
      }
    }
    setAddress(profile.address ?? '');
    setCertSha256(profile.certSha256 ?? '');
    setServerName(profile.serverName ?? '');
    setSshTarget(profile.sshTarget ?? '');
    setRemoteSocketPath(profile.remoteSocketPath ?? '');
    setSshPort(profile.sshPort ? String(profile.sshPort) : '');
    setIdentityFile(profile.identityFile ?? '');
    setFormError(null);
    setFormOpen(true);
  };

  const resetForm = () => {
    setProfileId('');
    setProfileName('');
    setAddress('');
    setCertSha256('');
    setServerName('');
    setBearerToken('');
    setSshTarget('');
    setRemoteSocketPath('');
    setSshPort('');
    setIdentityFile('');
    setFormError(null);
  };

  const validateAndBuildConfig = () => {
    if (transport === 'connect_https') {
      const baseUrl = address.trim();
      const token = bearerToken.trim();
      if (!baseUrl) return { error: '请填写 Connect HTTPS 端点地址（例如 https://daemon.example.com:7443）' };
      if (!token) return { error: '请填写远端节点的 Bearer Token（仅内存持有，不落盘明文密钥）' };
      return {
        config: {
          mode: 'remote' as const,
          profileId: profileId || undefined,
          profileName: profileName.trim() || baseUrl,
          remote: {
            transport: 'connect_https' as const,
            baseUrl,
            bearerToken: token,
          },
        },
        profilePayload: {
          id: profileId || `remote-${Date.now()}`,
          name: profileName.trim() || baseUrl,
          transport: 'connect_https' as const,
          address: baseUrl,
        },
      };
    }

    if (transport === 'direct_tcp') {
      const addr = address.trim();
      const sha = certSha256.trim();
      const token = bearerToken.trim();
      if (!addr) return { error: '请填写 Direct TLS 地址（host:port）' };
      if (!sha) return { error: 'Direct TLS 强制要求填写服务端证书 SHA-256 指纹（钉扎校验）' };
      if (!token) return { error: '请填写远端节点的 Bearer Token' };
      return {
        config: {
          mode: 'remote' as const,
          profileId: profileId || undefined,
          profileName: profileName.trim() || addr,
          remote: {
            transport: 'direct_tcp' as const,
            address: addr,
            certSha256: sha,
            bearerToken: token,
            ...(serverName.trim() ? { serverName: serverName.trim() } : {}),
          },
        },
        profilePayload: {
          id: profileId || `remote-${Date.now()}`,
          name: profileName.trim() || addr,
          transport: 'direct_tcp' as const,
          address: addr,
          certSha256: sha,
          ...(serverName.trim() ? { serverName: serverName.trim() } : {}),
        },
      };
    }

    // ssh_tunnel
    const target = sshTarget.trim();
    const sock = remoteSocketPath.trim();
    if (!target) return { error: '请填写 SSH 目标（例如 dev@my-server）' };
    if (!sock) return { error: '请填写远端 Daemon Unix Socket 路径' };
    const parsedPort = sshPort.trim() ? Number.parseInt(sshPort.trim(), 10) : undefined;
    if (sshPort.trim() && (!parsedPort || parsedPort <= 0 || parsedPort > 65535)) {
      return { error: 'SSH 端口必须是 1–65535 之间的有效整数' };
    }
    return {
      config: {
        mode: 'remote' as const,
        profileId: profileId || undefined,
        profileName: profileName.trim() || target,
        remote: {
          transport: 'ssh_tunnel' as const,
          sshTarget: target,
          remoteSocketPath: sock,
          ...(parsedPort ? { sshPort: parsedPort } : {}),
          ...(identityFile.trim() ? { identityFile: identityFile.trim() } : {}),
        },
      },
      profilePayload: {
        id: profileId || `remote-${Date.now()}`,
        name: profileName.trim() || target,
        transport: 'ssh_tunnel' as const,
        sshTarget: target,
        remoteSocketPath: sock,
        ...(parsedPort ? { sshPort: parsedPort } : {}),
        ...(identityFile.trim() ? { identityFile: identityFile.trim() } : {}),
      },
    };
  };

  const handleSaveOnly = async () => {
    setFormError(null);
    const built = validateAndBuildConfig();
    if ('error' in built) {
      // Allow saving profile without ephemeral bearerToken when only storing address/fingerprint
      if (transport !== 'ssh_tunnel' && address.trim()) {
        if (transport === 'direct_tcp' && !certSha256.trim()) {
          setFormError('Direct TLS 配置必须包含 SHA-256 证书指纹');
          return;
        }
        await saveProfile({
          id: profileId || `remote-${Date.now()}`,
          name: profileName.trim() || address.trim(),
          transport,
          address: address.trim(),
          ...(transport === 'direct_tcp' ? { certSha256: certSha256.trim() } : {}),
          ...(serverName.trim() ? { serverName: serverName.trim() } : {}),
        });
        resetForm();
        setFormOpen(false);
        return;
      }
      setFormError(built.error ?? '请检查表单输入');
      return;
    }
    await saveProfile(built.profilePayload);
    resetForm();
    setFormOpen(false);
  };

  const handleConnectSubmit = async () => {
    setFormError(null);
    const built = validateAndBuildConfig();
    if ('error' in built) {
      setFormError(built.error ?? '请检查表单输入');
      return;
    }
    try {
      await saveProfile(built.profilePayload).catch(() => {});
      const next = await connect(built.config);
      if (next.status === 'connected') {
        const nodeId = useConnectionStore.getState().activeNodeId;
        if (nodeId) onConnected?.(nodeId);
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
        if (next.status === 'connected') {
          const nodeId = useConnectionStore.getState().activeNodeId;
          if (nodeId) onConnected?.(nodeId);
        }
      } catch (err) {
        setFormError(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    // Direct TLS / Connect HTTPS require runtime bearer token entry
    loadProfileIntoForm(profile);
  };

  return (
    <div className={cn('space-y-2.5', className)}>
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Globe className="size-4 text-muted-foreground" strokeWidth={1.75} />
              <span className="text-[14px] font-medium text-foreground">
                直连远端节点（HTTPS / Direct TLS{capabilities.canUseSshTunnel ? ' / SSH' : ''}）
              </span>
            </div>
            <p className="text-[12.5px] text-muted-foreground">
              {capabilities.runtime === 'web'
                ? '纯静态 Web 运行态支持 Connect HTTPS 直连远端守护进程。'
                : '支持 Connect HTTPS、强制证书指纹钉扎的 Direct TLS 及本机 SSH 隧道。'}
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
            {formOpen ? '收起表单' : '新建远端配置'}
          </Button>
        </div>

        {/* Saved remote profiles */}
        {directProfiles.length > 0 ? (
          <div className="mt-3.5 divide-y divide-border rounded-lg border border-border bg-background/50">
            {directProfiles.map((profile) => {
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
                            ? '立即建立 SSH 隧道连接'
                            : '载入并填写 Bearer Token 连接'
                          : '当前纯静态 Web 运行态不支持该传输协议'
                      }
                      onClick={() => handleQuickConnectProfile(profile)}
                    >
                      {supported
                        ? profile.transport === 'ssh_tunnel'
                          ? '连接'
                          : '载入连接'
                        : '仅桌面端'}
                    </AsyncActionButton>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => void deleteProfile(profile.id)}
                      aria-label={`删除配置 ${profile.name}`}
                      title="删除配置"
                    >
                      <Trash2 className="size-3.5" strokeWidth={1.75} />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}

        {/* New / Edit Remote Form */}
        {formOpen ? (
          <div className="mt-4 space-y-3.5 border-t border-border pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg bg-muted p-0.5">
                {availableTabs.map((tab) => {
                  const active = transport === tab;
                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => {
                        setTransport(tab);
                        setFormError(null);
                      }}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12.5px] tx-fast cursor-pointer',
                        active
                          ? 'bg-card font-medium text-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {tab === 'connect_https' ? (
                        <Globe className="size-3.5" strokeWidth={1.75} />
                      ) : tab === 'direct_tcp' ? (
                        <ShieldCheck className="size-3.5" strokeWidth={1.75} />
                      ) : (
                        <Terminal className="size-3.5" strokeWidth={1.75} />
                      )}
                      <span>{TRANSPORT_LABEL[tab]}</span>
                    </button>
                  );
                })}
              </div>
              <span className="text-[11.5px] text-muted-foreground">
                凭据仅内存会话持有，不落盘模型密钥
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-[12px] font-medium text-muted-foreground">
                  节点名称（可选）
                </label>
                <input
                  type="text"
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  placeholder="例如：Office-Linux-Build"
                  className={INPUT_CLASS}
                />
              </div>

              {transport === 'connect_https' ? (
                <div className="space-y-1">
                  <label className="text-[12px] font-medium text-muted-foreground">
                    Connect HTTPS 地址
                  </label>
                  <input
                    type="url"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="https://daemon.example.com:7443"
                    className={cn(INPUT_CLASS, 'font-mono text-[12.5px]')}
                  />
                </div>
              ) : null}

              {transport === 'direct_tcp' ? (
                <div className="space-y-1">
                  <label className="text-[12px] font-medium text-muted-foreground">
                    Direct TLS 地址 (host:port)
                  </label>
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="100.64.0.2:7443"
                    className={cn(INPUT_CLASS, 'font-mono text-[12.5px]')}
                  />
                </div>
              ) : null}

              {transport === 'ssh_tunnel' ? (
                <div className="space-y-1">
                  <label className="text-[12px] font-medium text-muted-foreground">
                    SSH 目标
                  </label>
                  <input
                    type="text"
                    value={sshTarget}
                    onChange={(e) => setSshTarget(e.target.value)}
                    placeholder="dev@gpu-workstation"
                    className={cn(INPUT_CLASS, 'font-mono text-[12.5px]')}
                  />
                </div>
              ) : null}
            </div>

            {transport === 'direct_tcp' ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1 sm:col-span-2">
                  <label className="flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                    <Lock className="size-3 text-primary" strokeWidth={1.75} />
                    服务端叶子证书 SHA-256 指纹（必填钉扎校验）
                  </label>
                  <input
                    type="text"
                    value={certSha256}
                    onChange={(e) => setCertSha256(e.target.value)}
                    placeholder="64 位十六进制 SHA-256 指纹（支持带冒号分隔）"
                    className={cn(INPUT_CLASS, 'font-mono text-[12px]')}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[12px] font-medium text-muted-foreground">
                    SNI ServerName（可选）
                  </label>
                  <input
                    type="text"
                    value={serverName}
                    onChange={(e) => setServerName(e.target.value)}
                    placeholder="daemon.internal"
                    className={cn(INPUT_CLASS, 'font-mono text-[12.5px]')}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[12px] font-medium text-muted-foreground">
                    Bearer Token
                  </label>
                  <input
                    type="password"
                    value={bearerToken}
                    onChange={(e) => setBearerToken(e.target.value)}
                    placeholder="远端 auth.json 中的 direct.bearer_token"
                    className={cn(INPUT_CLASS, 'font-mono text-[12.5px]')}
                  />
                </div>
              </div>
            ) : null}

            {transport === 'connect_https' ? (
              <div className="space-y-1">
                <label className="text-[12px] font-medium text-muted-foreground">
                  Bearer Token
                </label>
                <input
                  type="password"
                  value={bearerToken}
                  onChange={(e) => setBearerToken(e.target.value)}
                  placeholder="远端 auth.json 中的 direct.bearer_token"
                  className={cn(INPUT_CLASS, 'font-mono text-[12.5px]')}
                />
              </div>
            ) : null}

            {transport === 'ssh_tunnel' ? (
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1 sm:col-span-2">
                  <label className="text-[12px] font-medium text-muted-foreground">
                    远端 Unix Socket 路径
                  </label>
                  <input
                    type="text"
                    value={remoteSocketPath}
                    onChange={(e) => setRemoteSocketPath(e.target.value)}
                    placeholder="/home/dev/.zephyr/daemon/d-8f41c.sock"
                    className={cn(INPUT_CLASS, 'font-mono text-[12px]')}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[12px] font-medium text-muted-foreground">
                    SSH 端口（可选）
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={sshPort}
                    onChange={(e) => setSshPort(e.target.value)}
                    placeholder="22"
                    className={cn(INPUT_CLASS, 'font-mono text-[12.5px] tabular')}
                  />
                </div>
                <div className="space-y-1 sm:col-span-3">
                  <label className="text-[12px] font-medium text-muted-foreground">
                    私钥路径 -i（可选）
                  </label>
                  <input
                    type="text"
                    value={identityFile}
                    onChange={(e) => setIdentityFile(e.target.value)}
                    placeholder="~/.ssh/id_ed25519"
                    className={cn(INPUT_CLASS, 'font-mono text-[12px]')}
                  />
                </div>
              </div>
            ) : null}

            {formError ? (
              <div className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12.5px] text-destructive">
                {formError}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={resetForm}>
                清空
              </Button>
              <AsyncActionButton variant="outline" size="sm" onClick={handleSaveOnly}>
                仅保存配置
              </AsyncActionButton>
              <AsyncActionButton
                variant="default"
                size="sm"
                loadingText="握手中…"
                onClick={handleConnectSubmit}
              >
                保存并连接
              </AsyncActionButton>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
};
RemoteNodeCard.displayName = 'RemoteNodeCard';
