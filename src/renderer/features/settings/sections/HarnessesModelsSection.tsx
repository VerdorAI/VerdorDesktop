/**
 * `[Renderer]` 设置悬浮大卡片「智能体与模型」分组面板。
 *
 * @remarks
 * 在统一 {@link SettingsGroupCard} 容器中收口三大核心子域：
 * - `settings-row-harnesses-isolation`：外部智能体隔离模式（托管接管 vs 透传配置）；
 * - `settings-row-harnesses-matrix`：多智能体官方品牌图标与能力对比矩阵（支持重新探测）；
 * - `settings-row-models-summary`：只读脱敏模型与服务商摘要、零明文密钥安全条，以及在运行桥接
 *   暴露可选 `testProviderConnection` 方法时的单行连通测速能力。
 *
 * 严格遵循 `incidents/0008` 跨节点竞态守卫：当活跃节点切换时通过 `key={nodeKey}` 与
 * `(nodeKey, requestGenRef)` 双重隔离，清除旧节点报错与测速状态并丢弃迟到回包。
 */

import * as React from 'react';
import { AlertTriangle, CheckCircle2, PlugZap, RefreshCw } from 'lucide-react';
import type { GetConfigSummaryResponse__Output } from '@shared/types/index';
import { AsyncActionButton } from '@/components/common';
import { AiBrandIcon } from '@/components/icons';
import {
  HarnessIsolationPanel,
  HarnessMatrixView,
  ModelSummaryView,
} from '@/features/harness-config';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { SettingsGroupCard } from '../components/SettingRow';

// ==============================
// 导出属性契约与内部可选测速桥接类型
// ==============================

/** {@link HarnessesModelsSection} 组件输入属性。 */
export interface HarnessesModelsSectionProps {
  /** 可选：来自跨分组搜索或外部入口的定位聚焦行标识。 */
  readonly focusRowId?: string | null;
}

interface ProviderTestResponse {
  readonly ok?: boolean;
  readonly latencyMs?: number;
  readonly message?: string;
  readonly error?: string;
}

interface OptionalProviderTestClient {
  testProviderConnection?: (req: { providerId: string }) => Promise<ProviderTestResponse>;
}

interface ProviderProbeState {
  readonly status: 'idle' | 'testing' | 'ok' | 'error';
  readonly latencyMs?: number;
  readonly message?: string;
}

// ==============================
// 私有异常降级判定辅助
// ==============================

function isUnimplementedError(error: unknown): boolean {
  if (error && typeof error === 'object') {
    const errObj = error as { grpcCode?: unknown; code?: unknown; rawCode?: unknown };
    if (errObj.grpcCode === 12 || errObj.code === 12) return true;
    for (const candidate of [errObj.code, errObj.rawCode]) {
      if (typeof candidate === 'string' && candidate.trim().toLowerCase() === 'unimplemented') {
        return true;
      }
    }
  }
  const message = error instanceof Error ? error.message : String(error ?? '');
  return (
    /\bUNIMPLEMENTED\b/i.test(message) ||
    /\bHTTP\s+501\b/i.test(message) ||
    /\bunknown\s+(?:service|method)\b/i.test(message)
  );
}

// ==============================
// 导出智能体与模型设置分区组件
// ==============================

/**
 * `[Renderer]` 设置大卡片「智能体与模型」分组内容面板。
 */
export const HarnessesModelsSection: React.FC<HarnessesModelsSectionProps> = ({ focusRowId }) => {
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const nodeKey = activeNodeId || endpointAddress || 'default';

  const client = getVerdorClient() as ReturnType<typeof getVerdorClient> &
    OptionalProviderTestClient;
  const supportsProviderTest = typeof client.testProviderConnection === 'function';

  const [providers, setProviders] = React.useState<GetConfigSummaryResponse__Output['providers']>(
    [],
  );
  const [probeStates, setProbeStates] = React.useState<Record<string, ProviderProbeState>>({});
  const [probeUnsupported, setProbeUnsupported] = React.useState(false);

  const summaryGenRef = React.useRef(0);
  const probeGenRef = React.useRef(0);
  const activeNodeKeyRef = React.useRef(nodeKey);

  // 节点切换时立即重置所有本地测速状态并作废在途请求（incidents/0008）
  React.useEffect(() => {
    activeNodeKeyRef.current = nodeKey;
    summaryGenRef.current += 1;
    probeGenRef.current += 1;
    setProviders([]);
    setProbeStates({});
    setProbeUnsupported(false);

    if (!supportsProviderTest) {
      return;
    }

    const gen = summaryGenRef.current;
    const expectedNodeKey = nodeKey;
    void getVerdorClient()
      .getConfigSummary()
      .then((summary) => {
        if (summaryGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
        setProviders(Array.isArray(summary?.providers) ? summary.providers : []);
      })
      .catch(() => {
        // ModelSummaryView 内部会统一展示摘要拉取异常，此处保持静默隔离避免重复告警
      });

    return () => {
      summaryGenRef.current += 1;
      probeGenRef.current += 1;
    };
  }, [nodeKey, supportsProviderTest]);

  const handleTestProvider = React.useCallback(
    async (providerId: string) => {
      const runtimeClient = getVerdorClient() as ReturnType<typeof getVerdorClient> &
        OptionalProviderTestClient;
      if (typeof runtimeClient.testProviderConnection !== 'function') return;

      const gen = ++probeGenRef.current;
      const expectedNodeKey = activeNodeKeyRef.current;
      const startedAt = Date.now();

      setProbeStates((prev) => ({
        ...prev,
        [providerId]: { status: 'testing' },
      }));

      try {
        const res = await runtimeClient.testProviderConnection({ providerId });
        if (probeGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;

        const elapsedMs =
          typeof res?.latencyMs === 'number' && Number.isFinite(res.latencyMs)
            ? Math.max(0, Math.round(res.latencyMs))
            : Math.max(1, Date.now() - startedAt);

        if (res && res.ok === false) {
          setProbeStates((prev) => ({
            ...prev,
            [providerId]: {
              status: 'error',
              latencyMs: elapsedMs,
              message: res.error || res.message || '服务商连通测试未通过',
            },
          }));
          return;
        }

        setProbeStates((prev) => ({
          ...prev,
          [providerId]: {
            status: 'ok',
            latencyMs: elapsedMs,
            message: res?.message,
          },
        }));
      } catch (err) {
        if (probeGenRef.current !== gen || activeNodeKeyRef.current !== expectedNodeKey) return;
        if (isUnimplementedError(err)) {
          setProbeUnsupported(true);
          setProbeStates((prev) => ({
            ...prev,
            [providerId]: { status: 'idle' },
          }));
          return;
        }
        setProbeStates((prev) => ({
          ...prev,
          [providerId]: {
            status: 'error',
            message: err instanceof Error ? err.message : String(err),
          },
        }));
      }
    },
    [],
  );

  return (
    <div data-slot="settings-section-harnesses" className="space-y-4">
      {/* 1. 外部智能体隔离模式 */}
      <SettingsGroupCard
        rowId="settings-row-harnesses-isolation"
        focused={focusRowId === 'settings-row-harnesses-isolation'}
        dataSlot="settings-harnesses-isolation-card"
      >
        <div className="p-4">
          <HarnessIsolationPanel key={nodeKey} />
        </div>
      </SettingsGroupCard>

      {/* 2. 智能体能力对比矩阵 */}
      <SettingsGroupCard
        rowId="settings-row-harnesses-matrix"
        focused={focusRowId === 'settings-row-harnesses-matrix'}
        dataSlot="settings-harnesses-matrix-card"
      >
        <div className="p-4">
          <HarnessMatrixView key={nodeKey} />
        </div>
      </SettingsGroupCard>

      {/* 3. 模型与服务商脱敏摘要（含按需连通测速） */}
      <SettingsGroupCard
        rowId="settings-row-models-summary"
        focused={focusRowId === 'settings-row-models-summary'}
        dataSlot="settings-models-summary-card"
      >
        <div className="space-y-4 p-4">
          <ModelSummaryView key={nodeKey} />

          {/* 仅当当前运行桥接暴露 testProviderConnection 且存在已配置服务商时渲染单行连通测速 */}
          {supportsProviderTest && providers.length > 0 ? (
            <div
              data-slot="settings-provider-connection-test"
              className="space-y-2.5 border-t border-border pt-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">
                  <PlugZap className="size-3.5 text-primary" strokeWidth={1.75} />
                  <span>服务商连通性快速检测</span>
                </div>
                <span className="text-[11.5px] text-muted-foreground">
                  仅由已连设备在服务端发起脱敏探活
                </span>
              </div>

              {probeUnsupported ? (
                <div
                  role="status"
                  className="rounded-lg border border-amber/35 bg-amber/10 px-3 py-2 text-[12px] text-foreground"
                >
                  当前连接的设备服务版本暂不支持在线测速，升级设备服务后即可使用。
                </div>
              ) : (
                <div className="divide-y divide-border rounded-lg border border-border bg-background/50">
                  {providers.map((provider) => {
                    const state = probeStates[provider.providerId] ?? { status: 'idle' };
                    return (
                      <div
                        key={provider.providerId}
                        data-slot="settings-provider-test-row"
                        data-provider-id={provider.providerId}
                        className="space-y-1.5 px-3 py-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-1 items-center gap-2.5">
                            <AiBrandIcon
                              providerId={provider.providerId}
                              fallbackName={provider.providerId}
                              size={16}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-mono text-[12.5px] font-medium text-foreground">
                                {provider.providerId}
                              </div>
                              <div className="truncate text-[11.5px] text-muted-foreground">
                                {provider.baseUrl || '默认官方端点'}
                              </div>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            {state.status === 'ok' ? (
                              <span
                                data-slot="provider-test-ok"
                                className="inline-flex items-center gap-1 text-[11.5px] text-primary"
                              >
                                <CheckCircle2 className="size-3.5" strokeWidth={1.75} />
                                <span className="font-mono tabular">
                                  连通正常 · {state.latencyMs ?? 0}ms
                                </span>
                              </span>
                            ) : state.status === 'error' ? (
                              <span
                                data-slot="provider-test-failed"
                                className="inline-flex items-center gap-1 text-[11.5px] text-destructive"
                              >
                                <AlertTriangle className="size-3.5" strokeWidth={1.75} />
                                <span>连通失败</span>
                              </span>
                            ) : null}

                            <AsyncActionButton
                              variant="outline"
                              size="sm"
                              loading={state.status === 'testing'}
                              loadingText="测试中…"
                              data-slot="provider-test-btn"
                              onClick={() => handleTestProvider(provider.providerId)}
                            >
                              <RefreshCw className="size-3" strokeWidth={1.75} />
                              <span>测试连接</span>
                            </AsyncActionButton>
                          </div>
                        </div>

                        {state.status === 'error' && state.message ? (
                          <details className="text-[11.5px] text-muted-foreground">
                            <summary className="cursor-pointer select-none hover:text-foreground">
                              查看测速详情
                            </summary>
                            <pre className="mt-1.5 max-h-20 select-all overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-card p-2 font-mono text-[11px]">
                              {state.message}
                            </pre>
                          </details>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null}
        </div>
      </SettingsGroupCard>
    </div>
  );
};
HarnessesModelsSection.displayName = 'HarnessesModelsSection';
