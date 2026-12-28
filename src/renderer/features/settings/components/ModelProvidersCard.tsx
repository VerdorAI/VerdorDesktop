/**
 * `[Renderer]` 设置页「智能体与模型」卡片二：模型服务商与 API 密钥管理卡（Write-Only）。
 *
 * @remarks
 * - 展示脱敏服务商清单（品牌图标、展示名、协议标签、域名、脱敏密钥状态、已选模型数）与单行测速、编辑、删除确认弹窗；
 * - 内联展开 {@link ProviderEditorPanel} 完成预置快选、密钥/环境变量 Write-Only 录入、在线获取模型列表与保存前测速；
 * - 严格遵守 `incidents/0008` 切节点 `(nodeKey, requestGenRef)` 竞态守卫，切节点时立即收起编辑器清空草稿密钥并作废旧回包；
 * - 连接旧版设备服务返回 `UNIMPLEMENTED` 时无缝降级为 {@link ModelSummaryView} 只读视图并提示升级。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type {
  GetConfigSummaryResponse__Output,
  ModelProviderSummary__Output,
} from '@shared/types/index';
import { AsyncActionButton } from '@/components/common';
import { AiBrandIcon } from '@/components/icons';
import {
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui';
import { ModelSummaryView } from '@/features/harness-config';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useUiStore } from '@/stores/ui.store';
import { getSettingsScopedClient } from '../settingsTargetNode';
import { ProviderEditorPanel } from './ProviderEditorPanel';
import { SettingsGroupCard } from './SettingRow';
import {
  extractEndpointDomain,
  formatApiProtocolLabel,
  formatAuthStatusPresentation,
  isConfigRpcUnimplemented,
} from './modelProviderUtils';

// ==============================
// 导出组件属性与内部状态类型
// ==============================

/** {@link ModelProvidersCard} 组件输入属性。 */
export interface ModelProvidersCardProps {
  /** 当前活跃节点稳定键（切节点时重置全部局部状态并作废在途请求）。 */
  readonly nodeKey: string;
  /** 当前节点脱敏配置摘要。 */
  readonly summary: GetConfigSummaryResponse__Output | null;
  /** 摘要是否正在加载。 */
  readonly loading?: boolean;
  /** 摘要拉取错误消息。 */
  readonly loadError?: string | null;
  /** 是否处于搜索命中聚焦态。 */
  readonly focused?: boolean;
  /** 外部递增信号（如卡片一点击「添加服务商」）触发打开新建编辑器。 */
  readonly openCreateSignal?: number;
  /** 重试拉取配置摘要回调。 */
  readonly onRetryLoad: () => void;
  /** 任意配置变更（增删改服务商 / 清密钥）成功后通知父级刷新摘要与智能体矩阵。 */
  readonly onConfigMutated: () => void;
}

interface ProviderProbeState {
  readonly status: 'idle' | 'testing' | 'ok' | 'error';
  readonly latencyMs?: number;
  readonly message?: string;
}

type EditorState =
  | { readonly open: false }
  | { readonly open: true; readonly mode: 'create'; readonly presetId: string | null }
  | { readonly open: true; readonly mode: 'edit'; readonly provider: ModelProviderSummary__Output };

// ==============================
// 导出模型服务商与密钥管理卡组件
// ==============================

/**
 * `[Renderer]` 模型服务商列表与 Write-Only 凭据管理卡组件，支持官方预设快捷新建、连通性测速与行内编辑（`design/0030`、`design/0069`）。
 */
export const ModelProvidersCard: React.FC<ModelProvidersCardProps> = ({
  nodeKey,
  summary,
  loading = false,
  loadError = null,
  focused = false,
  openCreateSignal = 0,
  onRetryLoad,
  onConfigMutated,
}) => {
  const { t } = useAppTranslation('settings');
  const pushToast = useUiStore((s) => s.pushToast);

  const emptyQuickPresets = React.useMemo(
    () => [
      { presetId: 'openai', label: 'OpenAI' },
      { presetId: 'anthropic', label: 'Anthropic' },
      { presetId: 'google', label: 'Google Gemini' },
      { presetId: 'custom_openai', label: t('components.modelProviders.customEndpointPreset') },
    ],
    [t],
  );

  const [editorState, setEditorState] = React.useState<EditorState>({ open: false });
  const [probeStates, setProbeStates] = React.useState<Record<string, ProviderProbeState>>({});
  const [deleteTarget, setDeleteTarget] = React.useState<ModelProviderSummary__Output | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const [allowDismissWhileDeleting, setAllowDismissWhileDeleting] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const [legacyReadOnly, setLegacyReadOnly] = React.useState(false);

  // BUG 0111：严格分离节点失效代次、按 providerId 隔离的测速 token 与独立删除 token。
  const mountedRef = React.useRef(true);
  const nodeEpochRef = React.useRef(0);
  const probeGenByIdRef = React.useRef<Map<string, number>>(new Map());
  const deleteGenRef = React.useRef(0);
  const activeNodeKeyRef = React.useRef(nodeKey);
  const lastCreateSignalRef = React.useRef(openCreateSignal);

  React.useEffect(() => {
    if (!deleting) {
      setAllowDismissWhileDeleting(false);
      return;
    }
    const timer = setTimeout(() => setAllowDismissWhileDeleting(true), 5_000);
    return () => clearTimeout(timer);
  }, [deleting]);

  // 切节点或卸载时立即关闭编辑器（清空草稿密钥）、重置测速与删除弹窗并作废在途请求（incidents/0008, BUG 0111）
  React.useEffect(() => {
    mountedRef.current = true;
    activeNodeKeyRef.current = nodeKey;
    nodeEpochRef.current += 1;
    probeGenByIdRef.current.clear();
    setEditorState({ open: false });
    setProbeStates({});
    setDeleteTarget(null);
    setDeleting(false);
    setDeleteError(null);
    setLegacyReadOnly(false);
    return () => {
      mountedRef.current = false;
      nodeEpochRef.current += 1;
    };
  }, [nodeKey]);

  // 响应卡片一「添加服务商」快捷引导信号
  React.useEffect(() => {
    if (openCreateSignal > lastCreateSignalRef.current) {
      lastCreateSignalRef.current = openCreateSignal;
      if (!legacyReadOnly) {
        setEditorState({ open: true, mode: 'create', presetId: 'openai' });
      }
    }
  }, [legacyReadOnly, openCreateSignal]);

  const providers = React.useMemo(() => summary?.providers ?? [], [summary]);
  const existingProviderIds = React.useMemo(
    () => new Set(providers.map((p) => p.providerId)),
    [providers],
  );

  const openCreateEditor = React.useCallback((presetId: string | null = 'openai') => {
    setEditorState({ open: true, mode: 'create', presetId });
  }, []);

  const openEditEditor = React.useCallback((provider: ModelProviderSummary__Output) => {
    setEditorState({ open: true, mode: 'edit', provider });
  }, []);

  const closeEditor = React.useCallback(() => {
    setEditorState({ open: false });
  }, []);

  const handleTestProvider = React.useCallback(async (providerId: string) => {
    const epoch = nodeEpochRef.current;
    const token = (probeGenByIdRef.current.get(providerId) ?? 0) + 1;
    probeGenByIdRef.current.set(providerId, token);
    const expectedNode = activeNodeKeyRef.current;
    const isStale = () =>
      !mountedRef.current ||
      nodeEpochRef.current !== epoch ||
      probeGenByIdRef.current.get(providerId) !== token ||
      activeNodeKeyRef.current !== expectedNode;
    const startedAt = Date.now();
    let settled = false;

    setProbeStates((prev) => ({
      ...prev,
      [providerId]: { status: 'testing' },
    }));

    try {
      const res = await getSettingsScopedClient(expectedNode).testProviderConnection({ providerId });
      if (isStale()) return;

      const parsedLatency = Number(res.latencyMs);
      const elapsedMs =
        Number.isFinite(parsedLatency) && parsedLatency > 0
          ? Math.round(parsedLatency)
          : Math.max(1, Date.now() - startedAt);

      if (!res.ok) {
        settled = true;
        setProbeStates((prev) => ({
          ...prev,
          [providerId]: {
            status: 'error',
            latencyMs: elapsedMs,
            message: res.message || t('components.modelProviders.probeFailedFallback'),
          },
        }));
        return;
      }

      settled = true;
      setProbeStates((prev) => ({
        ...prev,
        [providerId]: {
          status: 'ok',
          latencyMs: elapsedMs,
          message: res.message,
        },
      }));
    } catch (err) {
      if (isStale()) return;
      if (isConfigRpcUnimplemented(err)) {
        settled = true;
        setLegacyReadOnly(true);
        setProbeStates({});
        return;
      }
      settled = true;
      setProbeStates((prev) => ({
        ...prev,
        [providerId]: {
          status: 'error',
          message: err instanceof Error ? err.message : String(err),
        },
      }));
    } finally {
      if (!settled && !isStale()) {
        setProbeStates((prev) => {
          if (prev[providerId]?.status !== 'testing') return prev;
          const next = { ...prev };
          delete next[providerId];
          return next;
        });
      }
    }
  }, [t]);

  const handleConfirmDelete = React.useCallback(async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    const epoch = nodeEpochRef.current;
    const token = ++deleteGenRef.current;
    const expectedNode = activeNodeKeyRef.current;
    const isStale = () =>
      !mountedRef.current ||
      nodeEpochRef.current !== epoch ||
      deleteGenRef.current !== token ||
      activeNodeKeyRef.current !== expectedNode;
    setDeleting(true);
    setDeleteError(null);

    try {
      const res = await getSettingsScopedClient(expectedNode).deleteModelProvider({
        providerId: target.providerId,
        deleteAuth: true,
      });
      if (isStale()) return;

      setDeleteTarget(null);
      setEditorState((prev) =>
        prev.open && prev.mode === 'edit' && prev.provider.providerId === target.providerId
          ? { open: false }
          : prev,
      );

      const name = target.displayName || target.providerId;
      pushToast(
        res.clearedDefaultChatModel || res.clearedCapabilityModel
          ? t('components.modelProviders.toastDeletedWithDefaultHint', { name })
          : t('components.modelProviders.toastDeleted', { name }),
        'info',
      );
      onConfigMutated();
    } catch (err) {
      if (isStale()) return;
      if (isConfigRpcUnimplemented(err)) {
        setDeleteTarget(null);
        setLegacyReadOnly(true);
        return;
      }
      setDeleteError(err instanceof Error ? err.message : String(err));
    } finally {
      if (!isStale()) {
        setDeleting(false);
      }
    }
  }, [deleteTarget, onConfigMutated, pushToast, t]);

  const isTargetReferencedAsDefault = React.useMemo(() => {
    if (!deleteTarget || !summary) return false;
    return (
      summary.defaultProvider === deleteTarget.providerId ||
      summary.bambooCapabilities?.providerId === deleteTarget.providerId
    );
  }, [deleteTarget, summary]);

  if (legacyReadOnly) {
    return (
      <SettingsGroupCard
        rowId="settings-row-model-providers"
        focused={focused}
        dataSlot="settings-model-providers-card"
      >
        <div data-slot="model-providers-legacy-fallback" className="p-4">
          <ModelSummaryView key={nodeKey} targetNodeId={nodeKey !== 'default' ? nodeKey : undefined} />
        </div>
      </SettingsGroupCard>
    );
  }

  return (
    <>
      <SettingsGroupCard
        rowId="settings-row-model-providers"
        focused={focused}
        dataSlot="settings-model-providers-card"
        title={t('components.modelProviders.title')}
        description={t('components.modelProviders.description')}
        headerRight={
          <Button
            size="sm"
            data-slot="add-provider-btn"
            onClick={() => openCreateEditor('openai')}
          >
            <Plus className="size-3.5" strokeWidth={1.75} />
            <span>{t('components.modelProviders.addProvider')}</span>
          </Button>
        }
      >
        {/* 加载态：2 行轻量骨架占位 */}
        {loading && !summary ? (
          <div
            data-slot="model-providers-loading"
            className="space-y-3 rounded-xl border border-border/65 bg-card/50 p-4"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="h-4 w-48 animate-pulse rounded bg-muted" />
              <div className="h-7 w-28 animate-pulse rounded bg-muted" />
            </div>
            <div className="flex items-center justify-between gap-3">
              <div className="h-4 w-40 animate-pulse rounded bg-muted/80" />
              <div className="h-7 w-24 animate-pulse rounded bg-muted/80" />
            </div>
          </div>
        ) : null}

        {/* 异常态：三段式错误卡 */}
        {loadError && !summary ? (
          <div
            role="alert"
            data-slot="model-providers-error"
            className="space-y-2 rounded-xl border border-destructive/30 bg-destructive/8 p-4 text-[12.5px] text-foreground"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-destructive">
                {t('components.modelProviders.loadErrorTitle')}
              </span>
              <Button variant="outline" size="sm" onClick={onRetryLoad}>
                {t('components.modelProviders.retry')}
              </Button>
            </div>
            <details className="text-[11.5px] text-muted-foreground">
              <summary className="cursor-pointer select-none hover:text-foreground">
                {t('components.modelProviders.viewDetails')}
              </summary>
              <pre className="mt-1.5 max-h-24 select-text overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px]">
                {presentError(loadError).message}
              </pre>
            </details>
          </div>
        ) : null}

        {/* 内联添加 / 编辑面板 */}
        {editorState.open ? (
          <ProviderEditorPanel
            key={
              editorState.mode === 'edit'
                ? `${nodeKey}:edit:${editorState.provider.providerId}`
                : `${nodeKey}:create:${editorState.presetId ?? 'default'}`
            }
            nodeKey={nodeKey}
            editingProvider={editorState.mode === 'edit' ? editorState.provider : null}
            initialPresetId={editorState.mode === 'create' ? editorState.presetId : null}
            existingProviderIds={existingProviderIds}
            onCancel={closeEditor}
            onSaved={() => {
              closeEditor();
              onConfigMutated();
            }}
            onAuthCleared={onConfigMutated}
            onUnimplemented={() => {
              closeEditor();
              setLegacyReadOnly(true);
            }}
          />
        ) : null}

        {/* 空态：居中柔和提示 + 4 个高频预置快捷芯片 */}
        {summary && providers.length === 0 && !editorState.open ? (
          <div
            data-slot="model-providers-empty"
            className="flex flex-col items-center justify-center rounded-xl border border-border/65 bg-card/50 px-6 py-8 text-center"
          >
            <span
              aria-hidden="true"
              className="inline-flex size-10 items-center justify-center rounded-full border border-border bg-secondary text-muted-foreground"
            >
              <KeyRound className="size-4" strokeWidth={1.75} />
            </span>
            <div className="mt-3 text-[13.5px] font-medium text-foreground">
              {t('components.modelProviders.emptyTitle')}
            </div>
            <div className="mt-1 text-[12px] text-muted-foreground">
              {t('components.modelProviders.emptyDesc')}
            </div>
            <div className="mt-4">
              <Button size="sm" onClick={() => openCreateEditor('openai')}>
                <Plus className="size-3.5" strokeWidth={1.75} />
                <span>{t('components.modelProviders.addProvider')}</span>
              </Button>
            </div>
            <div className="mt-3.5 flex flex-wrap items-center justify-center gap-1.5">
              {emptyQuickPresets.map((preset) => (
                <button
                  key={preset.presetId}
                  type="button"
                  data-slot={`empty-quick-preset-${preset.presetId}`}
                  onClick={() => openCreateEditor(preset.presetId)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-[12px] text-foreground tx-fast cursor-pointer hover:border-emphasis/45 hover:bg-emphasis/8"
                >
                  <AiBrandIcon
                    brand={preset.presetId}
                    providerId={preset.presetId}
                    fallbackName={preset.label}
                    size={13}
                  />
                  <span>{preset.label}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {/* 正常稳态：已配置服务商列表 */}
        {providers.length > 0 ? (
          <div
            data-slot="model-providers-list"
            className="divide-y divide-border/65 overflow-hidden rounded-xl border border-border/65 bg-card/60"
          >
            {providers.map((provider) => {
              const displayName = provider.displayName || provider.providerId;
              const protocolLabel = formatApiProtocolLabel(provider.api, t);
              const domainLabel = extractEndpointDomain(provider.baseUrl, t);
              const authStatus = formatAuthStatusPresentation(provider, t);
              const probe = probeStates[provider.providerId] ?? { status: 'idle' };

              return (
                <div
                  key={provider.providerId}
                  data-slot="model-provider-row"
                  data-provider-id={provider.providerId}
                  className="space-y-2 px-4 py-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <AiBrandIcon
                        brand={provider.presetId || undefined}
                        providerId={provider.providerId}
                        fallbackName={displayName}
                        size={20}
                        framed
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-[13px] font-medium text-foreground">
                            {displayName}
                          </span>
                          <Badge variant="outline">{protocolLabel}</Badge>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-muted-foreground">
                          <span className="truncate font-mono">{domainLabel}</span>
                          <span aria-hidden="true">·</span>
                          <span
                            data-slot="provider-auth-status"
                            className={
                              authStatus.tone === 'ready'
                                ? 'text-emphasis'
                                : authStatus.tone === 'local'
                                  ? 'text-foreground'
                                  : 'text-amber'
                            }
                          >
                            {authStatus.label}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular">
                            {t('components.modelProviders.selectedModelsCount', {
                              count: provider.models.length,
                            })}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {probe.status === 'ok' ? (
                        <span
                          data-slot="provider-test-ok"
                          className="mr-1 inline-flex items-center gap-1 text-[11.5px] text-emphasis"
                        >
                          <CheckCircle2 className="size-3.5" strokeWidth={1.75} />
                          <span className="font-mono tabular">
                            {t('components.modelProviders.probeOkWithLatency', {
                              latencyMs: probe.latencyMs ?? 0,
                            })}
                          </span>
                        </span>
                      ) : probe.status === 'error' ? (
                        <span
                          data-slot="provider-test-failed"
                          className="mr-1 inline-flex items-center gap-1 text-[11.5px] text-destructive"
                        >
                          <AlertTriangle className="size-3.5" strokeWidth={1.75} />
                          <span>{t('components.modelProviders.probeFailed')}</span>
                        </span>
                      ) : null}

                      <AsyncActionButton
                        variant="outline"
                        size="sm"
                        loading={probe.status === 'testing'}
                        loadingText={t('components.modelProviders.testing')}
                        data-slot="provider-test-btn"
                        onClick={() => handleTestProvider(provider.providerId)}
                      >
                        <RefreshCw className="size-3" strokeWidth={1.75} />
                        <span>{t('components.modelProviders.testConnection')}</span>
                      </AsyncActionButton>

                      <Button
                        variant="ghost"
                        size="sm"
                        data-slot="provider-edit-btn"
                        onClick={() => openEditEditor(provider)}
                      >
                        <Pencil className="size-3.5" strokeWidth={1.75} />
                        <span>{t('components.modelProviders.edit')}</span>
                      </Button>

                      <Button
                        variant="ghost"
                        size="sm"
                        data-slot="provider-delete-btn"
                        onClick={() => {
                          setDeleteError(null);
                          setDeleteTarget(provider);
                        }}
                      >
                        <Trash2 className="size-3.5 text-destructive" strokeWidth={1.75} />
                        <span>{t('components.modelProviders.delete')}</span>
                      </Button>
                    </div>
                  </div>

                  {probe.status === 'error' && probe.message ? (
                    <details className="pl-7 text-[11.5px] text-muted-foreground">
                      <summary className="cursor-pointer select-none hover:text-foreground">
                        {t('components.modelProviders.viewDetails')}
                      </summary>
                      <pre className="mt-1.5 max-h-20 select-text overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px]">
                        {presentError(probe.message).message}
                      </pre>
                    </details>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </SettingsGroupCard>

      {/* 删除服务商确认弹窗 */}
      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && (!deleting || allowDismissWhileDeleting)) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
      >
        <DialogContent data-slot="delete-provider-dialog">
          <DialogHeader>
            <DialogTitle>{t('components.modelProviders.deleteDialogTitle')}</DialogTitle>
            <DialogDescription>
              {t('components.modelProviders.deleteDialogDesc', {
                name: deleteTarget?.displayName || deleteTarget?.providerId,
              })}
            </DialogDescription>
          </DialogHeader>

          {isTargetReferencedAsDefault ? (
            <div
              role="status"
              data-slot="delete-provider-default-warning"
              className="flex items-start gap-2 rounded-lg border border-amber/35 bg-amber/10 px-3 py-2.5 text-[12.5px] text-foreground"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber" strokeWidth={1.75} />
              <span>{t('components.modelProviders.deleteDefaultWarning')}</span>
            </div>
          ) : null}

          {deleteError ? (
            <div
              role="alert"
              className="rounded-lg border border-destructive/35 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
            >
              {presentError(deleteError).message}
            </div>
          ) : null}

          <DialogFooter>
            <DialogClose render={<Button variant="ghost" disabled={deleting && !allowDismissWhileDeleting} />}>
              {deleting && allowDismissWhileDeleting
                ? t('components.modelProviders.deleteInBackgroundClose')
                : t('components.modelProviders.cancel')}
            </DialogClose>
            <AsyncActionButton
              variant="destructive"
              loading={deleting}
              loadingText={t('components.modelProviders.deleting')}
              data-slot="confirm-delete-provider-btn"
              onClick={handleConfirmDelete}
            >
              {t('components.modelProviders.confirmDelete')}
            </AsyncActionButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
ModelProvidersCard.displayName = 'ModelProvidersCard';
