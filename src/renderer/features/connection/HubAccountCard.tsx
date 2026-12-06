import * as React from 'react';
import { Radio, Shield } from 'lucide-react';
import { AsyncActionButton, StatusIndicator } from '@/components/common';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';

// ==============================
// 导出属性契约与 Hub 中继卡片组件
// ==============================

/**
 * {@link HubAccountCard} 组件的输入属性。
 */
export interface HubAccountCardProps {
  /** 通过 VerdorHub 端到端加密隧道建立连接并握手成功后的回调，参数为活跃节点 ID。 */
  onConnected?: (nodeId: string) => void;
  /** 附加到最外层卡片容器的样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` VerdorHub 零知识中继（Noise NK + yamux E2EE）节点接入卡片。
 *
 * @remarks
 * 本接入方式在 Electron 桌面端与纯静态 Web 运行态下均可用。中继服务端仅承担节点目录与
 * WSS 盲转发角色，端到端加密载荷仅由本地客户端与远端 Daemon 解密；可选填写短期中继票据
 * 与节点静态公钥以完成对端身份钉扎。
 */
export const HubAccountCard: React.FC<HubAccountCardProps> = ({ onConnected, className }) => {
  const connection = useConnectionStore((s) => s.connection);
  const connect = useConnectionStore((s) => s.connect);

  const [expanded, setExpanded] = React.useState(false);
  const [hubUrl, setHubUrl] = React.useState('wss://hub.verdor.local');
  const [nodeId, setNodeId] = React.useState('');
  const [relayToken, setRelayToken] = React.useState('');
  const [daemonStaticPubKey, setDaemonStaticPubKey] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);

  const isHubConnected =
    connection.status === 'connected' &&
    connection.mode === 'remote' &&
    (connection.transportLabel.toLowerCase().includes('hub') ||
      connection.transportLabel.includes('中继'));

  const handleConnectHub = async () => {
    setError(null);
    const trimmedHub = hubUrl.trim();
    const trimmedNode = nodeId.trim();
    if (!trimmedHub) {
      setError('请填写 VerdorHub WSS 地址');
      return;
    }
    if (!trimmedNode) {
      setError('请填写目标节点 ID');
      return;
    }

    try {
      const next = await connect({
        mode: 'remote',
        profileName: trimmedNode,
        remote: {
          transport: 'hub_zk_relay',
          hubUrl: trimmedHub,
          nodeId: trimmedNode,
          ...(relayToken.trim() ? { relayToken: relayToken.trim() } : {}),
          ...(daemonStaticPubKey.trim()
            ? { daemonStaticPubKey: daemonStaticPubKey.trim() }
            : {}),
        },
      });
      if (next.status === 'connected') {
        const connectedId = useConnectionStore.getState().activeNodeId;
        if (connectedId) onConnected?.(connectedId);
      } else if (next.status === 'error') {
        setError(next.error || '无法通过中继服务建立连接');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div
      data-slot="hub-account-card"
      className={cn(
        'rounded-lg border bg-card p-4 tx-fast',
        isHubConnected ? 'border-primary/45' : 'border-border',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-2">
            <StatusIndicator status={isHubConnected ? 'connected' : 'idle'} />
            <span className="text-[14px] font-medium text-foreground">
              中继加密连接
            </span>
          </div>
          <div className="text-[12px] text-muted-foreground">
            通过 VerdorHub 端到端加密中继访问你的其他设备，中继不解密正文
          </div>
        </div>

        <Button
          variant={expanded ? 'secondary' : 'outline'}
          size="sm"
          onClick={() => setExpanded((prev) => !prev)}
        >
          <Radio className="size-3.5" strokeWidth={1.75} />
          {expanded ? '收起配置' : '配置中继连接'}
        </Button>
      </div>

      {expanded ? (
        <div className="mt-4 space-y-3 border-t border-border pt-4">
          <div className="flex items-start gap-2 rounded-lg bg-muted/60 px-3 py-2 text-[12px] leading-relaxed text-muted-foreground">
            <Shield className="mt-0.5 size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
            <span>
              中继服务仅负责转发加密数据，所有代码与对话均经端到端加密，模型请求仍由远端设备直接发出。
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-[12px] font-medium text-muted-foreground">
                中继服务地址
              </label>
              <input
                type="url"
                value={hubUrl}
                onChange={(e) => setHubUrl(e.target.value)}
                placeholder="wss://hub.example.com"
                className={INPUT_CLASS}
              />
            </div>
            <div className="space-y-1">
              <label className="text-[12px] font-medium text-muted-foreground">
                目标设备 ID
              </label>
              <input
                type="text"
                value={nodeId}
                onChange={(e) => setNodeId(e.target.value)}
                placeholder="Home-RTX4090"
                className={INPUT_CLASS}
              />
            </div>
            <div className="space-y-1">
              <label className="text-[12px] font-medium text-muted-foreground">
                中继访问凭据（可选）
              </label>
              <input
                type="password"
                value={relayToken}
                onChange={(e) => setRelayToken(e.target.value)}
                placeholder="中继服务签发的短期凭据"
                className={INPUT_CLASS}
              />
            </div>
            <div className="space-y-1">
              <label className="text-[12px] font-medium text-muted-foreground">
                设备公钥指纹（可选）
              </label>
              <input
                type="text"
                value={daemonStaticPubKey}
                onChange={(e) => setDaemonStaticPubKey(e.target.value)}
                placeholder="输入对端设备公钥（可选）"
                className={INPUT_CLASS}
              />
            </div>
          </div>

          {error ? (
            <div
              role="alert"
              className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2.5 text-[12.5px] text-foreground"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-destructive">无法建立中继连接</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleConnectHub()}
                  className="h-7 px-2.5 text-[12px]"
                >
                  重试连接
                </Button>
              </div>
              <details className="text-[12px] text-muted-foreground">
                <summary className="cursor-pointer select-none hover:text-foreground">
                  查看详情
                </summary>
                <pre className="mt-1.5 max-h-24 select-all overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px]">
                  {error}
                </pre>
              </details>
            </div>
          ) : null}

          <div className="flex justify-end">
            <AsyncActionButton
              variant="default"
              size="sm"
              loadingText="连接中…"
              onClick={handleConnectHub}
            >
              连接远端设备
            </AsyncActionButton>
          </div>
        </div>
      ) : null}
    </div>
  );
};
HubAccountCard.displayName = 'HubAccountCard';

// ==============================
// 私有输入框样式常量
// ==============================

const INPUT_CLASS =
  'flex h-9 w-full rounded-md border border-input bg-background px-3 font-mono text-[12.5px] text-foreground placeholder:text-muted-foreground/70 focus-visible:outline-none'; // Hub 表单字段共用的等宽单行输入框样式
