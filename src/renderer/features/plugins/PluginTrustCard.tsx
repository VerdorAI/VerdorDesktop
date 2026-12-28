/**
 * `[Renderer]` 扩展哈希钉扎首次信任审批与升级敏感权限分层复核卡片模块（`spec/0005`、`design/0088` 与 `spec/0007`）。
 */

import * as React from 'react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import {
  classifyPluginPermissionRisk,
  type PluginInfoDto,
  type SetPluginTrustInput,
} from '@shared/types/index';
import { describePluginPermissionLocalized } from '@/features/market/marketHelpers';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { usePluginStore } from '@/stores/plugin.store';

// ==============================
// 导出信任审批卡片属性
// ==============================

/**
 * {@link PluginTrustCard} 扩展信任与分层权限审核卡片的输入属性。
 */
export interface PluginTrustCardProps {
  /** 待审批的工作区随仓扩展或存在待确认敏感权限的扩展元信息 DTO。 */
  plugin: PluginInfoDto;
  /** 可选：自定义信任提交回调（市场内传入定向多机的 `setTargetPluginTrust`，缺省回退 `usePluginStore.setPluginTrust`）。 */
  onSubmitTrust?: (req: SetPluginTrustInput) => Promise<unknown>;
}

// ==============================
// 导出信任审批卡片组件
// ==============================

/**
 * `[Renderer]` 扩展哈希钉扎信任审批与升级权限分层复核卡片（`spec/0005 §4.2, §6` & `spec/0007`）。
 *
 * @remarks
 * - 首次信任与升级复核均严格执行敏感权限默认拒绝（Default-Deny）：
 *   初始仅勾选非敏感基础权限与此前已显式授予的权限，所有未授权敏感/高风险权限默认关闭；
 * - 升级复核确认仅保存授权变更，严格保留用户原有的 `enabled` 启停状态；
 * - 底层指纹与运行方式收纳在可折叠「查看验证摘要」区，保持主视图符合 `spec/0007` L0–L2 文案规范。
 */
export const PluginTrustCard: React.FC<PluginTrustCardProps> = ({ plugin, onSubmitTrust }) => {
  const { t } = useAppTranslation('market');
  const setPluginTrust = usePluginStore((s) => s.setPluginTrust);
  const submitTrust = onSubmitTrust ?? setPluginTrust;
  const [submitting, setSubmitting] = React.useState(false);

  const isUpgradeReview = plugin.trusted && plugin.requiresPermissionReview;
  const isWorkspaceSource = plugin.source === 'workspace';
  const pendingSet = React.useMemo(
    () => new Set(plugin.pendingSensitivePermissions),
    [plugin.pendingSensitivePermissions],
  );

  // 严格遵守 Default-Deny：无论首次信任还是升级复核，未获授权的敏感与高风险权限一律默认不勾选。
  const initialSelected = React.useMemo(() => {
    const selected = new Set<string>();
    for (const perm of plugin.grantedPermissions) {
      selected.add(perm);
    }
    if (!isUpgradeReview) {
      for (const perm of plugin.permissions) {
        if (classifyPluginPermissionRisk(perm) === 'standard') {
          selected.add(perm);
        }
      }
    }
    return selected;
  }, [isUpgradeReview, plugin.grantedPermissions, plugin.permissions]);

  const [selectedPermissions, setSelectedPermissions] = React.useState<Set<string>>(initialSelected);

  React.useEffect(() => {
    setSelectedPermissions(initialSelected);
  }, [initialSelected]);

  const togglePermission = (perm: string) => {
    setSelectedPermissions((prev) => {
      const next = new Set(prev);
      if (next.has(perm)) {
        next.delete(perm);
      } else {
        next.add(perm);
      }
      return next;
    });
  };

  const handleDecision = async (approve: boolean) => {
    setSubmitting(true);
    try {
      const grantedPermissions = approve
        ? plugin.permissions.filter((p) => selectedPermissions.has(p))
        : isUpgradeReview
          ? [...plugin.grantedPermissions]
          : [];
      await submitTrust({
        pluginId: plugin.pluginId,
        workspaceRoot: plugin.workspaceRoot,
        manifestHash: plugin.manifestHash,
        trusted: approve || isUpgradeReview,
        // 升级复核严格保持原启停状态与 enabledMode，绝不擅自重新启用或锁死默认态（design/0088）。
        enabled: isUpgradeReview ? plugin.enabled : approve,
        grantedPermissions,
        enabledOverrideOp: isUpgradeReview ? 'preserve' : 'set_explicit',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const riskBadgeText = (risk: 'standard' | 'sensitive' | 'high_risk') => {
    if (risk === 'high_risk') return t('plugins.trust.riskHigh');
    if (risk === 'sensitive') return t('plugins.trust.riskSensitive');
    return t('plugins.trust.riskStandard');
  };

  const runtimeKindLabel = (() => {
    switch (plugin.runtimeKind) {
      case 'builtin':
        return t('plugins.trust.runtimeBuiltin');
      case 'grpc':
        return t('plugins.trust.runtimeGrpc');
      case 'wasm':
        return t('plugins.trust.runtimeWasm');
      case 'mcp':
        return t('plugins.trust.runtimeMcp');
      case 'assets':
        return t('plugins.trust.runtimeAssets');
      default:
        return t('plugins.trust.runtimeDefault');
    }
  })();

  return (
    <div
      data-slot="plugin-trust-card"
      data-plugin-id={plugin.pluginId}
      className="space-y-3 rounded-lg border border-[var(--verdor-amber)]/40 bg-card p-3.5 text-[12px]"
    >
      <div className="flex items-start gap-2">
        <ShieldAlert
          className="mt-0.5 size-4 shrink-0 text-[var(--verdor-amber)]"
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="font-medium text-foreground">
            {isUpgradeReview
              ? t('plugins.trust.titleUpgrade', { name: plugin.displayName })
              : isWorkspaceSource
                ? t('plugins.trust.titleWorkspace', { name: plugin.displayName })
                : t('plugins.trust.titleGeneric', { name: plugin.displayName })}
          </div>
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            {isUpgradeReview
              ? t('plugins.trust.descUpgrade')
              : isWorkspaceSource
                ? t('plugins.trust.descWorkspace')
                : t('plugins.trust.descGeneric')}
          </p>
        </div>
      </div>

      {plugin.permissions.length > 0 ? (
        <div className="space-y-1.5" data-slot="plugin-permission-list">
          <div className="text-[11px] font-medium text-muted-foreground">
            {isUpgradeReview ? t('plugins.trust.permHeaderUpgrade') : t('plugins.trust.permHeaderFirst')}
          </div>
          <div className="space-y-1">
            {plugin.permissions.map((perm) => {
              const info = describePluginPermissionLocalized(perm);
              const checked = selectedPermissions.has(perm);
              const isUnapprovedSensitive = pendingSet.has(perm);
              return (
                <label
                  key={perm}
                  className={cn(
                    'flex cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-[11.5px]',
                    isUnapprovedSensitive
                      ? 'border-[var(--verdor-amber)]/45 bg-[var(--verdor-amber)]/10'
                      : 'border-border bg-muted/35',
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={submitting}
                      onChange={() => togglePermission(perm)}
                      className="size-3.5 shrink-0 accent-primary"
                    />
                    <span className="break-words text-foreground">{info.label}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    {isUnapprovedSensitive ? (
                      <span className="rounded bg-[var(--verdor-amber)]/20 px-1.5 py-0.5 text-[10px] font-medium text-[var(--verdor-amber)]">
                        {t('plugins.trust.ungranted')}
                      </span>
                    ) : null}
                    <span
                      className={cn(
                        'rounded px-1.5 py-0.5 text-[10px] font-medium',
                        info.risk === 'high_risk'
                          ? 'bg-destructive/15 text-destructive'
                          : info.risk === 'sensitive'
                            ? 'bg-[var(--verdor-amber)]/15 text-[var(--verdor-amber)]'
                            : 'bg-muted text-muted-foreground',
                      )}
                    >
                      {riskBadgeText(info.risk)}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      ) : null}

      <details className="rounded-md border border-border/70 bg-muted/30 px-2.5 py-1.5 text-[11px] text-muted-foreground">
        <summary className="cursor-pointer select-none hover:text-foreground">
          {t('plugins.trust.viewSummary')}
        </summary>
        <div className="mt-1.5 space-y-1 font-mono text-[10.5px] select-text">
          <div className="truncate">
            {t('plugins.trust.manifestHashLabel')}
            <span className="text-foreground">
              {plugin.manifestHash || t('plugins.trust.manifestHashEmpty')}
            </span>
          </div>
          <div>
            {t('plugins.trust.runtimeLabel')}
            <span className="text-foreground">{runtimeKindLabel}</span>
          </div>
          {plugin.grantRevision > 0 ? (
            <div>
              {t('plugins.trust.grantRevisionLabel')}
              <span className="text-foreground">#{plugin.grantRevision}</span>
            </div>
          ) : null}
        </div>
      </details>

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleDecision(false)}
          className="inline-flex h-7 items-center rounded-md border border-border bg-background px-2.5 text-[11.5px] text-muted-foreground cursor-pointer hover:text-foreground disabled:opacity-50"
        >
          {isUpgradeReview ? t('plugins.trust.keepExisting') : t('plugins.trust.keepLocked')}
        </button>
        <button
          type="button"
          data-plugin-approve-btn={plugin.pluginId}
          disabled={submitting}
          onClick={() => void handleDecision(true)}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-primary bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground cursor-pointer hover:opacity-90 disabled:opacity-50"
        >
          <ShieldCheck className="size-3.5" aria-hidden="true" />
          <span>
            {isUpgradeReview ? t('plugins.trust.savePermissions') : t('plugins.trust.trustAndEnable')}
          </span>
        </button>
      </div>
    </div>
  );
};
