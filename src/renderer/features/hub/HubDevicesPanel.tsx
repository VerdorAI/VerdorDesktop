/**
 * `[Renderer]` VerdorHub 已登录管理视图分区一：我的设备列表与一键进入工作台面板。
 */

import * as React from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  KeyRound,
  Laptop,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { HubNodeInfo } from '@shared/contracts/desktop-api';
import { AsyncActionButton, StatusIndicator } from '@/components/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { copyHubText, formatHubTimestamp } from './hub-passkey-browser';

// ==============================
// 导出属性契约与组件实现
// ==============================

/**
 * {@link HubDevicesPanel} 组件输入属性。
 */
export interface HubDevicesPanelProps {
  /** 当前账号名下的已登记设备节点清单。 */
  readonly nodes: readonly HubNodeInfo[];
  /** 是否正在拉取或刷新设备列表。 */
  readonly loading: boolean;
  /** 正在发起建连的 `daemonId`；无进行中连接时为 `null`。 */
  readonly connectingDaemonId: string | null;
  /** 当前工作台活跃连接的节点 ID（用于标注「当前所在设备」）。 */
  readonly activeNodeId: string | null;
  /** 刷新设备列表回调。 */
  readonly onRefresh: () => Promise<void> | void;
  /** 点击在线设备「进入工作台」时的建连回调。 */
  readonly onConnectNode: (node: HubNodeInfo) => Promise<void> | void;
  /** 二次确认后移除指定设备节点的回调。 */
  readonly onRemoveNode: (daemonId: string) => Promise<void>;
  /** 当列表为空时引导用户跳转到「设备接入令牌」分区的回调。 */
  readonly onGoToTokens?: () => void;
}

/**
 * `[Renderer]` VerdorHub「我的设备」管理面板（零过程可见性：仅展示设备元信息、在线态与指纹）。
 */
export const HubDevicesPanel: React.FC<HubDevicesPanelProps> = ({
  nodes,
  loading,
  connectingDaemonId,
  activeNodeId,
  onRefresh,
  onConnectNode,
  onRemoveNode,
  onGoToTokens,
}) => {
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const [removingNode, setRemovingNode] = React.useState<HubNodeInfo | null>(null);

  const onlineCount = React.useMemo(() => nodes.filter((n) => n.online).length, [nodes]);
  const sortedNodes = React.useMemo(
    () =>
      [...nodes].sort((a, b) => {
        if (a.online !== b.online) return a.online ? -1 : 1;
        return b.lastSeenUnixMs - a.lastSeenUnixMs;
      }),
    [nodes],
  );

  const handleCopyFingerprint = async (node: HubNodeInfo) => {
    const ok = await copyHubText(node.pubKeyFingerprint);
    if (ok) {
      setCopiedId(node.daemonId);
      window.setTimeout(() => {
        setCopiedId((current) => (current === node.daemonId ? null : current));
      }, 1600);
    }
  };

  const handleConfirmRemove = async () => {
    if (!removingNode) return;
    await onRemoveNode(removingNode.daemonId);
    setRemovingNode(null);
  };

  return (
    <section data-slot="hub-devices-panel" className="space-y-4 select-none">
      {/* 顶部统计与刷新栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <h2 className="text-[15px] font-semibold text-foreground">我的设备</h2>
            <Badge variant="muted" className="tabular">
              在线 {onlineCount} / 共 {nodes.length}
            </Badge>
          </div>
          <p className="text-[12px] text-muted-foreground">
            选择任意在线电脑进入工作台，本地完成端到端加密解密，中继服务无法查看对话与代码。
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          data-slot="hub-devices-refresh-btn"
          disabled={loading}
          onClick={() => void onRefresh()}
        >
          <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} strokeWidth={1.75} />
          <span>刷新列表</span>
        </Button>
      </div>

      {/* 零过程可见性安心提示 */}
      <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/45 px-3.5 py-2.5 text-[12px] leading-relaxed text-muted-foreground">
        <Shield className="mt-0.5 size-3.5 shrink-0 text-primary" strokeWidth={1.75} />
        <span>
          账号中心仅展示设备主机名、在线状态与 8 位身份指纹；所有会话、文件与终端数据均由本机与目标设备端到端加密通信。
        </span>
      </div>

      {/* 设备卡片列表或空态 */}
      {sortedNodes.length === 0 ? (
        <div
          data-slot="hub-devices-empty"
          className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card px-6 py-10 text-center"
        >
          <span
            aria-hidden="true"
            className="flex size-10 items-center justify-center rounded-lg border border-border bg-muted/50 text-muted-foreground"
          >
            <Laptop className="size-5" strokeWidth={1.75} />
          </span>
          <div className="mt-3 text-[14px] font-medium text-foreground">暂未接入任何设备</div>
          <p className="mt-1 max-w-[380px] text-[12.5px] leading-relaxed text-muted-foreground">
            先前往「设备接入令牌」生成一条专用令牌并写入目标电脑配置，启动服务后设备将自动出现在此处。
          </p>
          {onGoToTokens ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-4"
              onClick={onGoToTokens}
            >
              <KeyRound className="size-3.5" strokeWidth={1.75} />
              <span>前往创建接入令牌</span>
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="space-y-2.5">
          {sortedNodes.map((node) => {
            const isConnecting = connectingDaemonId === node.daemonId;
            const isCurrent = Boolean(activeNodeId && activeNodeId === node.daemonId);

            return (
              <div
                key={node.daemonId}
                data-slot={`hub-device-row-${node.daemonId}`}
                className={cn(
                  'rounded-xl border bg-card p-4 tx-fast',
                  node.trustStatus === 'mismatch'
                    ? 'border-destructive/45'
                    : isCurrent
                      ? 'border-primary/45'
                      : 'border-border',
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusIndicator status={node.online ? 'connected' : 'idle'} size="sm" />
                      <span className="truncate text-[14px] font-semibold text-foreground">
                        {node.hostname || node.daemonId}
                      </span>
                      {node.osArch ? (
                        <Badge variant="muted" className="font-mono text-[11px]">
                          {node.osArch}
                        </Badge>
                      ) : null}
                      {isCurrent ? <Badge variant="default">当前工作台</Badge> : null}
                      <TrustStatusBadge status={node.trustStatus} />
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1.5">
                        <span>身份指纹：</span>
                        <code
                          data-slot={`hub-device-fp-${node.daemonId}`}
                          className="select-text rounded-xs border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[11.5px] font-medium tracking-[0.04em] text-foreground"
                        >
                          {node.pubKeyFingerprint || '未上报'}
                        </code>
                        {node.pubKeyFingerprint ? (
                          <button
                            type="button"
                            aria-label={`复制 ${node.hostname} 身份指纹`}
                            onClick={() => void handleCopyFingerprint(node)}
                            className="inline-flex items-center rounded-sm p-0.5 text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                          >
                            {copiedId === node.daemonId ? (
                              <Check className="size-3 text-primary" strokeWidth={2} />
                            ) : (
                              <Copy className="size-3" strokeWidth={1.75} />
                            )}
                          </button>
                        ) : null}
                      </span>

                      <span className="tabular">
                        {node.online
                          ? '当前在线'
                          : `最近在线：${formatHubTimestamp(node.lastSeenUnixMs)}`}
                      </span>
                    </div>

                    {node.trustStatus === 'mismatch' && node.trustedFingerprint ? (
                      <div className="flex items-center gap-1.5 text-[11.5px] text-destructive">
                        <ShieldAlert className="size-3.5 shrink-0" strokeWidth={1.75} />
                        <span>
                          与本机已记录指纹（
                          <span className="select-text font-mono">{node.trustedFingerprint}</span>
                          ）不符，进入工作台前将提示您核对确认。
                        </span>
                      </div>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`移除设备 ${node.hostname || node.daemonId}`}
                      data-slot={`hub-device-remove-btn-${node.daemonId}`}
                      disabled={isConnecting}
                      onClick={() => setRemovingNode(node)}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="size-3.5" strokeWidth={1.75} />
                    </Button>

                    <AsyncActionButton
                      variant={node.online ? 'default' : 'outline'}
                      size="sm"
                      data-slot={`hub-device-enter-btn-${node.daemonId}`}
                      disabled={!node.online || Boolean(connectingDaemonId)}
                      loading={isConnecting}
                      loadingText="正在加密连接…"
                      onClick={() => onConnectNode(node)}
                    >
                      <span>{node.online ? '进入工作台' : '设备离线'}</span>
                      {node.online ? <ArrowRight className="size-3.5" strokeWidth={1.75} /> : null}
                    </AsyncActionButton>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 移除设备二次确认弹窗 */}
      <Dialog
        open={Boolean(removingNode)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setRemovingNode(null);
        }}
      >
        <DialogContent data-slot="hub-remove-device-dialog" className="max-w-[440px] select-none">
          <DialogHeader>
            <DialogTitle>移除设备「{removingNode?.hostname || removingNode?.daemonId}」？</DialogTitle>
            <DialogDescription>
              移除后该设备将立即从账号目录中注销并断开中继连接；如需重新接入，可在目标电脑重启服务。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setRemovingNode(null)}>
              取消
            </Button>
            <AsyncActionButton
              variant="destructive"
              size="sm"
              data-slot="hub-remove-device-confirm-btn"
              loadingText="正在移除…"
              onClick={handleConfirmRemove}
            >
              确认移除
            </AsyncActionButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
};
HubDevicesPanel.displayName = 'HubDevicesPanel';

// ==============================
// 私有信任状态徽章
// ==============================

function TrustStatusBadge({ status }: { readonly status: HubNodeInfo['trustStatus'] }) {
  if (status === 'trusted') {
    return (
      <Badge variant="default">
        <ShieldCheck className="size-3" strokeWidth={1.75} />
        已信任
      </Badge>
    );
  }
  if (status === 'mismatch') {
    return (
      <Badge variant="destructive">
        <ShieldAlert className="size-3" strokeWidth={1.75} />
        指纹已变更
      </Badge>
    );
  }
  return <Badge variant="outline">首次连接</Badge>;
}
