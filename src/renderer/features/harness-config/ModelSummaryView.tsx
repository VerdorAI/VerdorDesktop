/**
 * `[Renderer]` 只读脱敏模型与 Provider 配置摘要视图（历史诊断与兼容展示，严守 `design/0030` 零明文密钥红线）。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { GetConfigSummaryResponse__Output } from '@shared/types/index';
import { AsyncActionButton, EmptyState, KeyValueTable, type KeyValueRow } from '@/components/common';
import { AiBrandIcon } from '@/components/icons';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';

// ==============================
// 导出属性契约与脱敏模型摘要视图
// ==============================

/**
 * {@link ModelSummaryView} 组件的输入属性。
 */
export interface ModelSummaryViewProps {
  /** 可选定向查询的目标设备 ID（缺省回落当前聚焦设备）。 */
  targetNodeId?: string | null;
  /** 附加到最外层摘要视图容器的样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` 只读脱敏的模型与 Provider 配置摘要视图（对接 `ConfigService.GetConfigSummary`）。
 *
 * @remarks
 * ## 安全红线契约（历史只读摘要视图）
 *
 * 本视图严格禁止在桌面端或纯静态 Web 端提供任何明文 API Key 输入框、明文展示或本地持久化存储；
 * 仅呈现脱敏后的 `authConfigured` 布尔状态与 `authType` 类别提示（Write-Only 凭据编辑已由
 * `design/0030` 统一收口至全局设置模态窗 `HarnessesModelsSection`）。挂载后自动发起摘要拉取，
 * 拉取异常时在顶部呈现错误横幅而不崩溃。
 */
export const ModelSummaryView: React.FC<ModelSummaryViewProps> = ({
  targetNodeId,
  className,
}) => {
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId ?? s.activeNodeId);
  const effectiveNodeId = React.useMemo(() => {
    const explicit = targetNodeId?.trim() || '';
    if (explicit && explicit !== 'default' && explicit !== 'all') {
      return explicit;
    }
    return focusedNodeId || null;
  }, [focusedNodeId, targetNodeId]);

  const [summary, setSummary] = React.useState<GetConfigSummaryResponse__Output | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const loadSummary = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const baseClient = getVerdorClient();
      const forNode = baseClient.forNode as ((nodeId: string) => VerdorClient) | undefined;
      const client =
        effectiveNodeId && typeof forNode === 'function'
          ? forNode.call(baseClient, effectiveNodeId)
          : baseClient;
      const data = await client.getConfigSummary();
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [effectiveNodeId]);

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
        label: 'TLS 直连监听',
        value: summary.directEnabled
          ? `${summary.directListenAddr || '已启用'}（鉴权${summary.directAuthConfigured ? '已配置' : '未配置'}）`
          : '未启用',
      },
      {
        key: 'hub-relay',
        label: '中继连接',
        value: summary.hubEndpoint
          ? `${summary.hubEndpoint}（凭据${summary.hubAuthConfigured ? '已配置' : '未配置'}）`
          : '未绑定',
      },
    ];
  }, [summary]);

  return (
    <div className={cn('space-y-4', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-medium text-foreground">模型与服务商配置摘要</h3>
          <p className="text-[12.5px] text-muted-foreground">
            模型凭据仅由设备本地保管，客户端仅展示脱敏后的配置状态。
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

      <div
        data-slot="model-summary-legacy-notice"
        className="flex items-start gap-2 rounded-lg border border-border bg-muted/50 px-3.5 py-2.5 text-[12.5px] text-muted-foreground"
      >
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emphasis" strokeWidth={1.75} />
        <span>
          当前设备服务版本暂不支持在线编辑服务商，升级后即可在设置中直接管理。
        </span>
      </div>

      {error ? (
        <div
          role="alert"
          className="space-y-2 rounded-lg border border-destructive/35 bg-destructive/8 px-3.5 py-2.5 text-[12.5px] text-foreground"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-destructive">暂时无法获取模型配置摘要</span>
            <button
              type="button"
              onClick={() => void loadSummary()}
              className="rounded-sm border border-border bg-card px-2 py-0.5 text-[11.5px] text-foreground hover:bg-accent"
            >
              重试
            </button>
          </div>
          <details className="text-[11.5px] text-muted-foreground">
            <summary className="cursor-pointer select-none hover:text-foreground">查看详情</summary>
            <pre className="mt-1.5 max-h-24 select-all overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px]">
              {presentError(error).message}
            </pre>
          </details>
        </div>
      ) : null}

      {summary ? (
        <>
          <KeyValueTable items={overviewRows} />

          <div className="space-y-2.5">
            <div className="text-[12.5px] font-medium text-muted-foreground">
              已配置模型服务商（<span className="font-mono tabular">{summary.providers.length}</span>）
            </div>

            {summary.providers.length === 0 ? (
              <EmptyState
                compact
                bordered
                title="暂无已配置模型服务商"
                description="当前设备尚未配置任何模型服务商。"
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
                      label: '密钥状态',
                      value: provider.authConfigured
                        ? provider.authHint
                          ? `已保存 · ${provider.authHint}`
                          : '已保存密钥'
                        : provider.authOptional
                          ? '免密钥（本机）'
                          : '未配置密钥',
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

                  const providerTitle = provider.displayName || provider.providerId;
                  return (
                    <div key={provider.providerId} className="space-y-1.5">
                      <div className="flex items-center gap-2 px-1 text-[12.5px] font-medium text-foreground">
                        <AiBrandIcon
                          brand={provider.presetId || undefined}
                          providerId={provider.providerId}
                          fallbackName={providerTitle}
                          size={16}
                        />
                        <span className="truncate">{providerTitle}</span>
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
          description="连接至设备服务后可查看脱敏后的模型目录与端点配置。"
        />
      ) : null}
    </div>
  );
};
ModelSummaryView.displayName = 'ModelSummaryView';
