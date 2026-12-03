import * as React from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import type { GetConfigSummaryResponse__Output } from '@shared/types/index';
import { AsyncActionButton, EmptyState, KeyValueTable, type KeyValueRow } from '@/components/common';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';

// ==============================
// 导出属性契约与脱敏模型摘要视图
// ==============================

/**
 * {@link ModelSummaryView} 组件的输入属性。
 */
export interface ModelSummaryViewProps {
  /** 附加到最外层摘要视图容器的样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` 只读脱敏的模型与 Provider 配置摘要视图（对接 `ConfigService.GetConfigSummary`）。
 *
 * @remarks
 * ## 安全红线契约
 *
 * 本视图严格禁止在桌面端或纯静态 Web 端提供任何明文 API Key 输入框、明文展示或本地持久化存储；
 * 所有凭据均由宿主机侧 `verdor config` 与远端 Daemon 本地保管，前端仅呈现脱敏后的 `authConfigured`
 * 布尔状态与 `authType` 类别提示。挂载后自动发起摘要拉取，拉取异常时在顶部呈现错误横幅而不崩溃。
 */
export const ModelSummaryView: React.FC<ModelSummaryViewProps> = ({ className }) => {
  const [summary, setSummary] = React.useState<GetConfigSummaryResponse__Output | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const loadSummary = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getVerdorClient().getConfigSummary();
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const overviewRows = React.useMemo<KeyValueRow[]>(() => {
    if (!summary) return [];
    return [
      {
        key: 'default-provider',
        label: '默认 Provider',
        value: summary.defaultProvider || '未指定',
      },
      {
        key: 'default-model',
        label: '默认模型',
        value: summary.defaultModel || '未指定',
      },
      {
        key: 'default-thinking',
        label: '默认思考档位',
        value: summary.defaultThinkingLevel || 'auto',
      },
      {
        key: 'direct-tls',
        label: 'Direct TLS 监听',
        value: summary.directEnabled
          ? `${summary.directListenAddr || '已启用'}（鉴权${summary.directAuthConfigured ? '已配置' : '未配置'}）`
          : '未启用',
      },
      {
        key: 'hub-relay',
        label: 'VerdorHub 中继',
        value: summary.hubEndpoint
          ? `${summary.hubEndpoint}（凭据${summary.hubAuthConfigured ? '已配置' : '未配置'}）`
          : '未绑定',
      },
      {
        key: 'socket-path',
        label: '本机 Socket 路径',
        value: summary.socketPath || '—',
        copyValue: summary.socketPath || undefined,
      },
    ];
  }, [summary]);

  return (
    <div className={cn('space-y-4', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-medium text-foreground">脱敏模型与 Provider 摘要</h3>
          <p className="text-[12.5px] text-muted-foreground">
            模型密钥仅由远端 VerdorDaemon 本地保管，客户端仅做只读脱敏展示。
          </p>
        </div>
        <AsyncActionButton
          variant="outline"
          size="sm"
          loading={loading}
          loadingText="刷新中…"
          onClick={loadSummary}
        >
          <RefreshCw className="size-3.5" strokeWidth={1.75} />
          刷新摘要
        </AsyncActionButton>
      </div>

      <div className="flex items-start gap-2 rounded-xl border border-border bg-muted/50 px-3.5 py-2.5 text-[12.5px] text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" strokeWidth={1.75} />
        <span>
          安全红线：桌面端与纯静态 Web 端不提供明文 API Key 输入与落盘存储，请在宿主机通过{' '}
          <span className="font-mono text-foreground">verdor config</span> 管理模型凭据。
        </span>
      </div>

      {error ? (
        <div className="rounded-xl border border-destructive/35 bg-destructive/8 px-3.5 py-2.5 text-[12.5px] text-destructive">
          获取配置摘要失败：{error}
        </div>
      ) : null}

      {summary ? (
        <>
          <KeyValueTable items={overviewRows} />

          <div className="space-y-2.5">
            <div className="text-[12.5px] font-medium text-muted-foreground">
              已声明 Provider（<span className="font-mono tabular">{summary.providers.length}</span>）
            </div>

            {summary.providers.length === 0 ? (
              <EmptyState
                compact
                bordered
                title="暂无已配置模型 Provider"
                description="Daemon 尚未声明任何模型服务商。"
              />
            ) : (
              <div className="space-y-2.5">
                {summary.providers.map((provider) => {
                  const providerRows: KeyValueRow[] = [
                    {
                      key: 'base-url',
                      label: '端点 Base URL',
                      value: provider.baseUrl || '默认官方端点',
                    },
                    {
                      key: 'api',
                      label: '协议风格',
                      value: provider.api || '—',
                    },
                    {
                      key: 'auth',
                      label: '鉴权状态（脱敏）',
                      value: provider.authConfigured
                        ? `已配置 (${provider.authType || 'redacted'})`
                        : '未配置',
                      mono: false,
                    },
                    {
                      key: 'models',
                      label: '可用模型',
                      value:
                        provider.models.length > 0
                          ? provider.models
                              .slice(0, 6)
                              .map((m) => m.id || m.name)
                              .join(', ') +
                            (provider.models.length > 6
                              ? ` 等 ${provider.models.length} 个`
                              : '')
                          : '0 个',
                    },
                  ];

                  return (
                    <div key={provider.providerId} className="space-y-1.5">
                      <div className="px-1 font-mono text-[12.5px] font-medium text-foreground">
                        {provider.providerId}
                      </div>
                      <KeyValueTable dense items={providerRows} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      ) : !loading && !error ? (
        <EmptyState
          compact
          bordered
          title="暂未加载配置摘要"
          description="连接至 VerdorDaemon 后可查看脱敏后的模型目录与端点配置。"
        />
      ) : null}
    </div>
  );
};
ModelSummaryView.displayName = 'ModelSummaryView';
