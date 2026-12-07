/**
 * `[Renderer]` VerdorHub 账号中继真实状态摘要卡片与账号中心入口。
 *
 * @remarks
 * 正式废止早期手填 WSS 地址、节点 ID 与中继令牌的占位表单：
 * 统一从 `getVerdorClient().hub` 读取真实登录会话与 MFA 保护状态，展示已登录账号名、
 * 二次验证状态、当前通过中继连接的设备指纹（如有），并提供直达 `/hub` 账号与设备中心
 * 或安全设置分区的快捷按钮。
 */

import * as React from 'react';
import { useNavigate } from '@tanstack/react-router';
import {
  ArrowUpRight,
  Laptop,
  LogIn,
  ShieldCheck,
  ShieldQuestion,
} from 'lucide-react';
import type { HubNodeInfo, HubSessionSummary } from '@shared/contracts/desktop-api';
import { StatusIndicator } from '@/components/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出属性契约与 Hub 账号卡片组件
// ==============================

/**
 * {@link HubAccountCard} 组件的输入属性。
 */
export interface HubAccountCardProps {
  /** 保留向后兼容的连接完成回调（如上层容器需要响应连接动作）。 */
  readonly onConnected?: (nodeId: string) => void;
  /** 可选外部刷新信号：每当数值递增时自动重新拉取 Hub 登录态与在线设备摘要。 */
  readonly refreshSignal?: number;
  /** 附加到最外层卡片容器的样式类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` VerdorHub 账号登录态、MFA 安全状态与 `/hub` 账号中心直达卡片。
 */
export const HubAccountCard: React.FC<HubAccountCardProps> = ({
  refreshSignal = 0,
  className,
}) => {
  const navigate = useNavigate();
  const connection = useConnectionStore((s) => s.connection);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const closeSettingsModal = useUiStore((s) => s.closeSettingsModal);

  const [session, setSession] = React.useState<HubSessionSummary | null>(null);
  const [nodes, setNodes] = React.useState<HubNodeInfo[]>([]);
  const [loading, setLoading] = React.useState(false);

  const loadGenRef = React.useRef(0);

  React.useEffect(() => {
    const hub = getVerdorClient().hub;
    if (!hub) {
      setSession(null);
      setNodes([]);
      return;
    }

    const gen = ++loadGenRef.current;
    setLoading(true);
    void hub
      .getSession()
      .then(async (nextSession) => {
        if (loadGenRef.current !== gen) return;
        setSession(nextSession);
        if (nextSession.authenticated) {
          const nextNodes = await hub.listMyNodes().catch(() => []);
          if (loadGenRef.current !== gen) return;
          setNodes(nextNodes);
        } else {
          setNodes([]);
        }
      })
      .catch(() => {
        if (loadGenRef.current !== gen) return;
        setSession(null);
        setNodes([]);
      })
      .finally(() => {
        if (loadGenRef.current === gen) {
          setLoading(false);
        }
      });

    return () => {
      loadGenRef.current += 1;
    };
  }, [refreshSignal]);

  const isHubConnected =
    connection.status === 'connected' &&
    connection.mode === 'remote' &&
    (connection.transportLabel.toLowerCase().includes('hub') ||
      connection.transportLabel.includes('中继'));

  const currentHubNode = React.useMemo(() => {
    if (!activeNodeId) return null;
    return nodes.find((item) => item.daemonId === activeNodeId) ?? null;
  }, [activeNodeId, nodes]);

  const onlineNodeCount = React.useMemo(
    () => nodes.filter((item) => item.online).length,
    [nodes],
  );

  const mfaProtected = Boolean(
    session?.mfaStatus &&
      (session.mfaStatus.totpEnabled || session.mfaStatus.passkeys.length > 0),
  );

  const handleOpenHub = (section?: 'devices' | 'tokens' | 'security') => {
    closeSettingsModal();
    void navigate({
      to: '/hub',
      search: section ? { section } : {},
    });
  };

  const isAuthenticated = Boolean(session?.authenticated);
  const isMfaPending =
    session?.status === 'mfa_verify' || session?.status === 'mfa_enroll';

  return (
    <div
      data-slot="hub-account-card"
      className={cn(
        'rounded-lg border bg-card p-4 tx-fast select-none',
        isHubConnected || isAuthenticated ? 'border-primary/40' : 'border-border',
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusIndicator
              status={
                isHubConnected
                  ? 'connected'
                  : isAuthenticated
                    ? 'connected'
                    : isMfaPending
                      ? 'warning'
                      : 'idle'
              }
            />
            <span className="text-[14px] font-medium text-foreground">
              {isAuthenticated
                ? `VerdorHub · ${session?.profile?.username || '已登录'}`
                : isMfaPending
                  ? 'VerdorHub 账号待完成二次验证'
                  : 'VerdorHub 账号与加密中继'}
            </span>
            {isAuthenticated ? (
              <Badge
                data-slot="hub-card-mfa-badge"
                variant={mfaProtected ? 'default' : 'amber'}
              >
                {mfaProtected ? (
                  <>
                    <ShieldCheck className="size-3" strokeWidth={1.75} />
                    <span>二次验证已开启</span>
                  </>
                ) : (
                  <>
                    <ShieldQuestion className="size-3" strokeWidth={1.75} />
                    <span>
                      {session?.mfaStatus?.mfaPolicy === 'required'
                        ? '二次验证保护中'
                        : '建议开启二次验证'}
                    </span>
                  </>
                )}
              </Badge>
            ) : null}
          </div>

          {isAuthenticated && session ? (
            <div className="space-y-1 text-[12px] text-muted-foreground">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                <span className="truncate font-mono text-[11.5px]">{session.hubUrl}</span>
                <span className="inline-flex items-center gap-1 tabular">
                  <Laptop className="size-3" strokeWidth={1.75} />
                  <span>
                    在线设备 {onlineNodeCount} / 共 {nodes.length} 台
                  </span>
                </span>
              </div>
              {currentHubNode ? (
                <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
                  <span>当前中继设备：</span>
                  <span className="font-medium text-foreground">{currentHubNode.hostname}</span>
                  {currentHubNode.pubKeyFingerprint ? (
                    <code className="select-text rounded-xs border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                      {currentHubNode.pubKeyFingerprint}
                    </code>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : isMfaPending ? (
            <div className="text-[12px] text-muted-foreground">
              密码已通过校验，请前往账号中心完成二次验证后即可管理与连接名下设备。
            </div>
          ) : (
            <div className="text-[12px] leading-relaxed text-muted-foreground">
              {loading
                ? '正在检查 VerdorHub 登录状态…'
                : '登录 VerdorHub 账号后，可一键连接名下在线设备、管理验证器与通行密钥，中继服务全程不解密对话正文。'}
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {isAuthenticated ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-slot="hub-card-security-btn"
                onClick={() => handleOpenHub('security')}
              >
                <ShieldCheck className="size-3.5" strokeWidth={1.75} />
                <span>管理验证器与通行密钥</span>
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                data-slot="hub-card-open-center-btn"
                onClick={() => handleOpenHub('devices')}
              >
                <span>打开账号中心</span>
                <ArrowUpRight className="size-3.5" strokeWidth={1.75} />
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="default"
              size="sm"
              data-slot="hub-card-login-btn"
              onClick={() => handleOpenHub('devices')}
            >
              <LogIn className="size-3.5" strokeWidth={1.75} />
              <span>{isMfaPending ? '继续二次验证' : '登录 VerdorHub 账号'}</span>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
};
HubAccountCard.displayName = 'HubAccountCard';
