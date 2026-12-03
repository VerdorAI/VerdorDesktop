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
    connection.transportLabel.toLowerCase().includes('hub');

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
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div
      className={cn(
        'rounded-xl border bg-card p-4 tx-fast',
        isHubConnected ? 'border-primary/45' : 'border-border',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-2">
            <StatusIndicator status={isHubConnected ? 'connected' : 'idle'} />
            <span className="text-[14px] font-medium text-foreground">
              VerdorHub 零知识中继（E2EE）
            </span>
          </div>
          <div className="font-mono text-[12px] text-muted-foreground">
            hub_zk_relay · Noise NK + yamux E2EE · 盲转发不解密正文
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
              Hub 仅提供节点目录与 WSS 盲转发，所有代码对话均经 Noise NK 端到端加密，模型流量由远端 Daemon 直连上游网关。
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-[12px] font-medium text-muted-foreground">
                Hub WSS 端点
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
                目标节点 ID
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
                中继票据 Relay Token（可选）
              </label>
              <input
                type="password"
                value={relayToken}
                onChange={(e) => setRelayToken(e.target.value)}
                placeholder="Hub 签发的短期票据"
                className={INPUT_CLASS}
              />
            </div>
            <div className="space-y-1">
              <label className="text-[12px] font-medium text-muted-foreground">
                节点静态公钥 Noise NK（可选）
              </label>
              <input
                type="text"
                value={daemonStaticPubKey}
                onChange={(e) => setDaemonStaticPubKey(e.target.value)}
                placeholder="Daemon static public key (hex/base64)"
                className={INPUT_CLASS}
              />
            </div>
          </div>

          {error ? (
            <div className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12.5px] text-destructive">
              {error}
            </div>
          ) : null}

          <div className="flex justify-end">
            <AsyncActionButton
              variant="default"
              size="sm"
              loadingText="建立隧道…"
              onClick={handleConnectHub}
            >
              通过 Hub 连接节点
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
  'flex h-9 w-full rounded-lg border border-input bg-background px-3 font-mono text-[12.5px] text-foreground placeholder:text-muted-foreground/70 focus-visible:outline-none'; // Hub 表单字段共用的等宽单行输入框样式
