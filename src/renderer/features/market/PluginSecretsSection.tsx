/**
 * `[Renderer]` 通用插件隔离凭据（`secret:<key>`）状态展示与单向写入配置区块（`design/0078`）。
 *
 * @remarks
 * - 自动从 `plugin.permissions` 提取全部 `secret:<key>` 键并拉取 `GetPluginSecretStatus`；
 * - 严格遵循 Write-Only 安全边界：仅展示「已配置 / 未配置」状态，永不回显明文；
 * - 遵循 `spec/0007` 自然中文表达与 `spec/0008` 语义令牌、无机械横线约束。
 */

import * as React from 'react';
import { KeyRound, Loader2 } from 'lucide-react';
import type { PluginInfoDto, PluginSecretKeyStatusDto } from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { useMarketStore } from '@/stores/market.store';
import { useUiStore } from '@/stores/ui.store';
import { extractPluginSecretKeys, formatPluginSecretKeyLabel } from './marketHelpers';

// ==============================
// 导出属性契约与组件实现
// ==============================

export interface PluginSecretsSectionProps {
  /** 当前正在查看详情的已安装或内置插件。 */
  readonly plugin: PluginInfoDto;
  /** 工作区根目录（用于工作区级插件解析）。 */
  readonly workspaceRoot: string;
}

/**
 * `[Renderer]` 渲染插件声明的 `secret:<key>` 隔离凭据配置区；若插件未声明凭据权限则返回 `null`。
 */
export const PluginSecretsSection: React.FC<PluginSecretsSectionProps> = ({
  plugin,
  workspaceRoot,
}) => {
  const { t } = useAppTranslation('market');
  const pushToast = useUiStore((s) => s.pushToast);
  const targetNodeId = useMarketStore((s) => s.targetNodeId);
  const getPluginSecretStatus = useMarketStore((s) => s.getTargetPluginSecretStatus);
  const setPluginSecrets = useMarketStore((s) => s.setTargetPluginSecrets);

  const declaredKeys = React.useMemo(
    () => extractPluginSecretKeys(plugin.permissions),
    [plugin.permissions],
  );

  const [statusByKey, setStatusByKey] = React.useState<
    Readonly<Record<string, PluginSecretKeyStatusDto>>
  >({});
  const [draftValues, setDraftValues] = React.useState<Readonly<Record<string, string>>>({});
  const [loading, setLoading] = React.useState(false);
  const [unimplemented, setUnimplemented] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [busyKey, setBusyKey] = React.useState<string | null>(null);

  const effectiveWorkspaceRoot = plugin.workspaceRoot || workspaceRoot;
  const targetKey = `${targetNodeId ?? ''}:${plugin.pluginId}:${plugin.workspaceRoot}`;
  const mountedRef = React.useRef(true);
  const activeTargetRef = React.useRef(targetKey);
  activeTargetRef.current = targetKey;

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  React.useEffect(() => {
    setDraftValues({});
    setLoadError(null);
    setUnimplemented(false);
    setBusyKey(null);
    if (declaredKeys.length === 0) {
      setStatusByKey({});
      setLoading(false);
      return;
    }

    let cancelled = false;
    const expectedTarget = activeTargetRef.current;
    setLoading(true);
    void getPluginSecretStatus({
      pluginId: plugin.pluginId,
      workspaceRoot: effectiveWorkspaceRoot,
    })
      .then((res) => {
        if (cancelled || !mountedRef.current || activeTargetRef.current !== expectedTarget) return;
        setUnimplemented(Boolean(res.unimplemented));
        const next: Record<string, PluginSecretKeyStatusDto> = {};
        for (const item of res.keys) {
          if (item.key) next[item.key] = item;
        }
        setStatusByKey(next);
      })
      .catch((err) => {
        if (cancelled || !mountedRef.current || activeTargetRef.current !== expectedTarget) return;
        setLoadError(presentError(err, t('market.secrets.loadError')).message);
      })
      .finally(() => {
        if (!cancelled && mountedRef.current && activeTargetRef.current === expectedTarget) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [declaredKeys, effectiveWorkspaceRoot, getPluginSecretStatus, plugin.pluginId, targetNodeId]);

  if (declaredKeys.length === 0) return null;

  const applyReturnedStatuses = (keys: readonly PluginSecretKeyStatusDto[]) => {
    setStatusByKey((prev) => {
      const next = { ...prev };
      for (const item of keys) {
        if (item.key) next[item.key] = item;
      }
      return next;
    });
  };

  const handleSave = async (secretKey: string) => {
    const rawValue = (draftValues[secretKey] ?? '').trim();
    if (!rawValue || busyKey) return;
    const expectedTarget = activeTargetRef.current;
    setBusyKey(secretKey);
    setLoadError(null);
    try {
      const res = await setPluginSecrets({
        pluginId: plugin.pluginId,
        workspaceRoot: effectiveWorkspaceRoot,
        setValues: { [secretKey]: rawValue },
      });
      if (!mountedRef.current || activeTargetRef.current !== expectedTarget) return;
      applyReturnedStatuses(res.keys);
      // 写入成功后立即清空前端明文输入态，绝不滞留内存与输入框。
      setDraftValues((prev) => ({ ...prev, [secretKey]: '' }));
      pushToast(t('market.secrets.savedToast', { label: formatPluginSecretKeyLabel(secretKey) }));
    } catch (err) {
      if (!mountedRef.current || activeTargetRef.current !== expectedTarget) return;
      const msg = presentError(err, t('market.secrets.saveError')).message;
      setLoadError(msg);
      pushToast(msg, 'error');
    } finally {
      if (mountedRef.current && activeTargetRef.current === expectedTarget) {
        setBusyKey(null);
      }
    }
  };

  const handleClear = async (secretKey: string) => {
    if (busyKey) return;
    const expectedTarget = activeTargetRef.current;
    setBusyKey(secretKey);
    setLoadError(null);
    try {
      const res = await setPluginSecrets({
        pluginId: plugin.pluginId,
        workspaceRoot: effectiveWorkspaceRoot,
        deleteKeys: [secretKey],
      });
      if (!mountedRef.current || activeTargetRef.current !== expectedTarget) return;
      applyReturnedStatuses(res.keys);
      setDraftValues((prev) => ({ ...prev, [secretKey]: '' }));
      pushToast(t('market.secrets.clearedToast', { label: formatPluginSecretKeyLabel(secretKey) }));
    } catch (err) {
      if (!mountedRef.current || activeTargetRef.current !== expectedTarget) return;
      const msg = presentError(err, t('market.secrets.clearError')).message;
      setLoadError(msg);
      pushToast(msg, 'error');
    } finally {
      if (mountedRef.current && activeTargetRef.current === expectedTarget) {
        setBusyKey(null);
      }
    }
  };

  return (
    <section
      data-slot="market-plugin-secrets"
      data-plugin-id={plugin.pluginId}
      className="space-y-3 rounded-lg border border-border/80 bg-background/50 p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-foreground">
          <KeyRound className="size-3.5 text-emphasis" strokeWidth={1.75} />
          <span>{t('market.secrets.title')}</span>
        </div>
        {loading ? (
          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <Loader2 className="size-3 animate-spin text-emphasis" strokeWidth={1.75} />
            <span>{t('market.secrets.checking')}</span>
          </span>
        ) : (
          <span className="text-[11px] text-muted-foreground">{t('market.secrets.writeOnlyHint')}</span>
        )}
      </div>

      {unimplemented ? (
        <div
          role="status"
          data-slot="plugin-secrets-unimplemented"
          className="rounded-md bg-secondary/50 px-3 py-2 text-[11.5px] text-muted-foreground"
        >
          {t('market.secrets.unimplemented')}
        </div>
      ) : (
        <div className="space-y-3">
          {declaredKeys.map((secretKey) => {
            const status = statusByKey[secretKey];
            const configured = Boolean(status?.configured);
            const value = draftValues[secretKey] ?? '';
            const isBusy = busyKey === secretKey;
            const friendlyLabel = formatPluginSecretKeyLabel(secretKey);

            return (
              <div
                key={secretKey}
                data-slot="plugin-secret-item"
                data-secret-key={secretKey}
                className="space-y-1.5 rounded-md bg-card/80 p-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor={`plugin-secret-${plugin.pluginId}-${secretKey}`}
                    className="truncate text-[12px] font-medium text-foreground"
                  >
                    {friendlyLabel}
                  </label>
                  <span
                    data-slot="plugin-secret-status"
                    data-configured={configured ? 'true' : 'false'}
                    className={cn(
                      'shrink-0 rounded-sm border px-1.5 py-0.5 text-[10.5px] font-medium',
                      configured
                        ? 'border-emphasis/30 bg-emphasis/10 text-emphasis'
                        : 'border-border bg-secondary text-muted-foreground',
                    )}
                  >
                    {configured ? t('market.secrets.configured') : t('market.secrets.unconfigured')}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <input
                    id={`plugin-secret-${plugin.pluginId}-${secretKey}`}
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    data-slot="plugin-secret-input"
                    value={value}
                    disabled={isBusy}
                    onChange={(e) =>
                      setDraftValues((prev) => ({ ...prev, [secretKey]: e.target.value }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && value.trim()) {
                        e.preventDefault();
                        void handleSave(secretKey);
                      }
                    }}
                    placeholder={
                      configured
                        ? t('market.secrets.placeholderUpdate')
                        : t('market.secrets.placeholderNew')
                    }
                    className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 font-mono text-[12px] text-foreground placeholder:font-sans placeholder:text-muted-foreground/75 select-text tx-fast focus:border-primary/70 focus:outline-none"
                  />
                  <Button
                    type="button"
                    size="sm"
                    data-slot="plugin-secret-save"
                    disabled={isBusy || !value.trim()}
                    onClick={() => void handleSave(secretKey)}
                  >
                    {isBusy ? <Loader2 className="size-3 animate-spin" strokeWidth={1.75} /> : null}
                    <span>{t('market.secrets.save')}</span>
                  </Button>
                  {configured ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-slot="plugin-secret-clear"
                      disabled={isBusy}
                      onClick={() => void handleClear(secretKey)}
                    >
                      <span>{t('market.secrets.clear')}</span>
                    </Button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {loadError ? (
        <div role="alert" className="text-[11.5px] text-destructive">
          {loadError}
        </div>
      ) : null}
    </section>
  );
};
