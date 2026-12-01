import React, { useEffect, useState } from 'react';
import {
  Cpu,
  Globe,
  HardDrive,
  KeyRound,
  RefreshCw,
  Save,
  ShieldCheck,
  Terminal,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  ConnectionConfig,
  ConnectionMode,
  ConnectionState,
  LocalDaemonProbeResult,
  RemoteNodeProfile,
  RemoteTransportKind,
} from '../../shared/types';

interface ConnectionPanelProps {
  connectionState: ConnectionState;
  onConnect: (config: ConnectionConfig) => Promise<void>;
}

export const ConnectionPanel: React.FC<ConnectionPanelProps> = ({
  connectionState,
  onConnect,
}) => {
  const [selectedMode, setSelectedMode] = useState<ConnectionMode>('persistent');
  const [autoStart, setAutoStart] = useState(true);
  const [probe, setProbe] = useState<LocalDaemonProbeResult | null>(null);
  const [probing, setProbing] = useState(false);

  // Remote config state
  const [remoteTransport, setRemoteTransport] = useState<RemoteTransportKind>('direct_tcp');
  const [profileName, setProfileName] = useState('');
  const [address, setAddress] = useState('127.0.0.1:7443');
  const [certSha256, setCertSha256] = useState('');
  const [bearerToken, setBearerToken] = useState('');
  const [serverName, setServerName] = useState('');
  const [sshTarget, setSshTarget] = useState('');
  const [remoteSocketPath, setRemoteSocketPath] = useState('');
  const [sshPort, setSshPort] = useState('');
  const [identityFile, setIdentityFile] = useState('');

  const [profiles, setProfiles] = useState<RemoteNodeProfile[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);

  const runProbe = async () => {
    setProbing(true);
    try {
      const res = await window.zephyr.probeLocalDaemon();
      setProbe(res);
    } catch (err) {
      setLocalError((err as Error).message);
    } finally {
      setProbing(false);
    }
  };

  useEffect(() => {
    void runProbe();
    void window.zephyr.listProfiles().then(setProfiles).catch(() => {});
  }, []);

  const isConnecting = connectionState.status === 'connecting';

  const handleConnect = async () => {
    setLocalError(null);
    try {
      if (selectedMode === 'persistent') {
        await onConnect({ mode: 'persistent', autoStart });
        return;
      }
      if (selectedMode === 'ephemeral') {
        await onConnect({ mode: 'ephemeral' });
        return;
      }

      if (remoteTransport === 'direct_tcp') {
        if (!address.trim() || !certSha256.trim() || !bearerToken.trim()) {
          setLocalError('Direct TLS 直连必须填写地址、证书 SHA-256 指纹与 Bearer Token。');
          return;
        }
        await onConnect({
          mode: 'remote',
          profileName: profileName.trim() || address.trim(),
          remote: {
            transport: 'direct_tcp',
            address: address.trim(),
            certSha256: certSha256.trim(),
            bearerToken: bearerToken.trim(),
            serverName: serverName.trim() || undefined,
          },
        });
      } else {
        if (!sshTarget.trim() || !remoteSocketPath.trim()) {
          setLocalError('SSH 隧道模式必须填写 SSH 目标主机与远端 Socket 路径。');
          return;
        }
        const parsedPort = sshPort.trim() ? Number.parseInt(sshPort.trim(), 10) : undefined;
        await onConnect({
          mode: 'remote',
          profileName: profileName.trim() || sshTarget.trim(),
          remote: {
            transport: 'ssh_tunnel',
            sshTarget: sshTarget.trim(),
            remoteSocketPath: remoteSocketPath.trim(),
            sshPort: parsedPort && Number.isInteger(parsedPort) ? parsedPort : undefined,
            identityFile: identityFile.trim() || undefined,
          },
        });
      }
    } catch (err) {
      setLocalError((err as Error).message);
    }
  };

  const handleSaveProfile = async () => {
    const name =
      profileName.trim() ||
      (remoteTransport === 'direct_tcp' ? address.trim() : sshTarget.trim()) ||
      'Remote Daemon';
    const next = await window.zephyr.saveProfile({
      id: `${remoteTransport}-${name}`.toLowerCase().replace(/[^a-z0-9-_]/g, '-'),
      name,
      transport: remoteTransport,
      address: remoteTransport === 'direct_tcp' ? address.trim() : undefined,
      certSha256: remoteTransport === 'direct_tcp' ? certSha256.trim() : undefined,
      serverName: remoteTransport === 'direct_tcp' ? serverName.trim() || undefined : undefined,
      sshTarget: remoteTransport === 'ssh_tunnel' ? sshTarget.trim() : undefined,
      remoteSocketPath: remoteTransport === 'ssh_tunnel' ? remoteSocketPath.trim() : undefined,
      sshPort:
        remoteTransport === 'ssh_tunnel' && sshPort.trim()
          ? Number.parseInt(sshPort.trim(), 10)
          : undefined,
      identityFile:
        remoteTransport === 'ssh_tunnel' ? identityFile.trim() || undefined : undefined,
    });
    setProfiles(next);
  };

  const applyProfile = (p: RemoteNodeProfile) => {
    setSelectedMode('remote');
    setRemoteTransport(p.transport);
    setProfileName(p.name);
    if (p.transport === 'direct_tcp') {
      setAddress(p.address ?? '');
      setCertSha256(p.certSha256 ?? '');
      setServerName(p.serverName ?? '');
    } else {
      setSshTarget(p.sshTarget ?? '');
      setRemoteSocketPath(p.remoteSocketPath ?? '');
      setSshPort(p.sshPort ? String(p.sshPort) : '');
      setIdentityFile(p.identityFile ?? '');
    }
  };

  const handleDeleteProfile = async (id: string) => {
    const next = await window.zephyr.deleteProfile(id);
    setProfiles(next);
  };

  const displayedError = localError || connectionState.error;

  return (
    <div className="connect-screen">
      <div className="connect-hero">
        <h1>幽篁 · Zephyr</h1>
        <p>隐于数字幽篁之中，以静谧之心破解代码繁局。请选择本地或远端 ZephyrDaemon 接入模式。</p>
      </div>

      <div className="mode-grid">
        <button
          type="button"
          className={`mode-card ${selectedMode === 'persistent' ? 'selected' : ''}`}
          onClick={() => setSelectedMode('persistent')}
        >
          <div className="mode-card-title">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <HardDrive size={16} color="#3fb984" />
              常驻 Daemon
            </span>
            <span className={`badge ${probe?.alive ? 'ok' : ''}`}>
              {probe?.alive ? '已运行' : '本地守护'}
            </span>
          </div>
          <div className="mode-card-desc">
            自动读取同源 <code style={{ fontFamily: 'var(--font-mono)' }}>endpoint.json</code> 连接本机常驻{' '}
            <code style={{ fontFamily: 'var(--font-mono)' }}>ZephyrDaemon</code>，未运行时可一键后台拉起；关闭桌面窗口后会话与 PTY 继续存活。
          </div>
        </button>

        <button
          type="button"
          className={`mode-card ${selectedMode === 'ephemeral' ? 'selected' : ''}`}
          onClick={() => setSelectedMode('ephemeral')}
        >
          <div className="mode-card-title">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Zap size={16} color="#e6ab42" />
              临时边车
            </span>
            <span className="badge warn">--ephemeral</span>
          </div>
          <div className="mode-card-desc">
            零侵入隔离体验：以独立临时 Socket 启动受管边车，绝不抢占{' '}
            <code style={{ fontFamily: 'var(--font-mono)' }}>daemon.lock</code> 与{' '}
            <code style={{ fontFamily: 'var(--font-mono)' }}>endpoint.json</code>，切换模式或退出桌面端时自动优雅回收。
          </div>
        </button>

        <button
          type="button"
          className={`mode-card ${selectedMode === 'remote' ? 'selected' : ''}`}
          onClick={() => setSelectedMode('remote')}
        >
          <div className="mode-card-title">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Globe size={16} color="#5eb3e4" />
              纯远控节点
            </span>
            <span className="badge">TLS / SSH</span>
          </div>
          <div className="mode-card-desc">
            不启动任何本地守护进程，通过 Tailscale / frp Direct TLS（强制证书 SHA-256 指纹钉扎 + Bearer Token）或托管 SSH UDS 隧道直连远端节点。
          </div>
        </button>
      </div>

      <div className="connect-config-card">
        {selectedMode === 'persistent' && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Cpu size={15} color="#3fb984" />
                本机常驻 Daemon 探测
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={runProbe}
                disabled={probing}
              >
                <RefreshCw size={12} />
                {probing ? '探测中...' : '重新探测'}
              </button>
            </div>

            <div className="info-box">
              <div>
                Host Hash:{' '}
                <code style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-primary)' }}>
                  {probe?.hostHash ?? '计算中...'}
                </code>
              </div>
              <div>
                Endpoint 文件:{' '}
                <code style={{ fontFamily: 'var(--font-mono)' }}>
                  {probe?.endpointFile ?? '~/.zephyr/daemon/hosts/<hosthash>/endpoint.json'}
                </code>
              </div>
              <div>
                状态:{' '}
                {probe?.alive && probe.handshake ? (
                  <span style={{ color: 'var(--accent-bamboo)' }}>
                    在线 · daemon_id={probe.handshake.daemonId.slice(0, 8)} · epoch=
                    {probe.handshake.daemonEpoch.slice(0, 12)} · host={probe.handshake.hostname}
                  </span>
                ) : (
                  <span style={{ color: 'var(--accent-amber)' }}>
                    {probe?.endpointFound
                      ? `端点不可达 (${probe.error || '连接失败'})`
                      : '尚未检测到运行中的常驻 Daemon'}
                  </span>
                )}
              </div>
              <div>
                本地二进制:{' '}
                <code style={{ fontFamily: 'var(--font-mono)' }}>
                  {probe?.daemonBinaryPath ?? '未在 ZEPHYR_DAEMON_BIN / PATH 中发现 zephyr'}
                </code>
              </div>
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={autoStart}
                onChange={(e) => setAutoStart(e.target.checked)}
              />
              <span>若本机常驻 Daemon 未启动，连接时自动在后台拉起（detached，关闭窗口不停止守护）</span>
            </label>
          </>
        )}

        {selectedMode === 'ephemeral' && (
          <>
            <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Zap size={15} color="#e6ab42" />
              隔离临时边车模式（--ephemeral）
            </div>
            <div className="info-box">
              <div>
                边车二进制:{' '}
                <code style={{ fontFamily: 'var(--font-mono)' }}>
                  {probe?.daemonBinaryPath ?? '未找到 zephyr 可执行文件'}
                </code>
              </div>
              <div style={{ marginTop: 4 }}>
                边车将在短临时目录创建私有 UDS，通过父进程 stdin 管道绑定生命周期；可与同机常驻 Daemon 并发运行且互不抢锁。
              </div>
            </div>
          </>
        )}

        {selectedMode === 'remote' && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className={`btn btn-sm ${remoteTransport === 'direct_tcp' ? 'btn-primary' : ''}`}
                  onClick={() => setRemoteTransport('direct_tcp')}
                >
                  <ShieldCheck size={13} />
                  Direct TLS TCP (Tailscale / frp)
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${remoteTransport === 'ssh_tunnel' ? 'btn-primary' : ''}`}
                  onClick={() => setRemoteTransport('ssh_tunnel')}
                >
                  <Terminal size={13} />
                  SSH UDS 隧道
                </button>
              </div>
              <button type="button" className="btn btn-sm" onClick={handleSaveProfile}>
                <Save size={12} />
                保存节点档案（不含令牌）
              </button>
            </div>

            {profiles.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {profiles.map((p) => (
                  <div
                    key={p.id}
                    className="badge"
                    style={{ padding: '4px 8px', gap: 6, cursor: 'pointer' }}
                  >
                    <span onClick={() => applyProfile(p)}>
                      {p.name} ({p.transport === 'direct_tcp' ? 'TLS' : 'SSH'})
                    </span>
                    <Trash2
                      size={11}
                      style={{ cursor: 'pointer', opacity: 0.75 }}
                      onClick={() => void handleDeleteProfile(p.id)}
                    />
                  </div>
                ))}
              </div>
            )}

            <div className="form-grid">
              <div className="field">
                <label>节点备注名（可选）</label>
                <input
                  className="input"
                  placeholder="例如：Studio Workhorse / Tailscale Dev"
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                />
              </div>

              {remoteTransport === 'direct_tcp' ? (
                <>
                  <div className="field">
                    <label>远端 Direct TLS 地址 (host:port)</label>
                    <input
                      className="input mono"
                      placeholder="100.64.0.2:7443"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                    />
                  </div>
                  <div className="field full">
                    <label>证书 SHA-256 指纹钉扎（必填，64 位十六进制）</label>
                    <input
                      className="input mono"
                      placeholder="通过远端 `zephyr ctl identity` 获取 direct_cert_sha256"
                      value={certSha256}
                      onChange={(e) => setCertSha256(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <KeyRound size={11} />
                        Direct Bearer Token（仅内存持有，不落盘 ~/.zephyr/desktop/）
                      </span>
                    </label>
                    <input
                      className="input mono"
                      type="password"
                      placeholder="输入远端 auth.json direct.bearer_token"
                      value={bearerToken}
                      onChange={(e) => setBearerToken(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label>TLS ServerName / SNI（可选）</label>
                    <input
                      className="input mono"
                      placeholder="留空默认自动适配"
                      value={serverName}
                      onChange={(e) => setServerName(e.target.value)}
                    />
                  </div>
                </>
              ) : (
                <>
                  <div className="field">
                    <label>SSH 目标 (user@host 或 SSH Alias)</label>
                    <input
                      className="input mono"
                      placeholder="dev@10.0.0.12"
                      value={sshTarget}
                      onChange={(e) => setSshTarget(e.target.value)}
                    />
                  </div>
                  <div className="field full">
                    <label>远端 Daemon UDS 路径</label>
                    <input
                      className="input mono"
                      placeholder="/home/dev/.zephyr/daemon/d-<hosthash>.sock"
                      value={remoteSocketPath}
                      onChange={(e) => setRemoteSocketPath(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label>SSH 端口（可选）</label>
                    <input
                      className="input mono"
                      placeholder="22"
                      value={sshPort}
                      onChange={(e) => setSshPort(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label>SSH 私钥路径 -i（可选）</label>
                    <input
                      className="input mono"
                      placeholder="~/.ssh/id_ed25519"
                      value={identityFile}
                      onChange={(e) => setIdentityFile(e.target.value)}
                    />
                  </div>
                </>
              )}
            </div>
          </>
        )}

        {displayedError && <div className="error-banner">{displayedError}</div>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={isConnecting}
            onClick={() => void handleConnect()}
          >
            {isConnecting ? '正在握手连接...' : '连接进入幽篁工作台'}
          </button>
        </div>
      </div>
    </div>
  );
};
