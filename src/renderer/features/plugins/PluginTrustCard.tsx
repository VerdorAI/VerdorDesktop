import * as React from 'react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import {
  classifyPluginPermissionRisk,
  describePluginPermission,
  type PluginInfoDto,
} from '@shared/types/index';
import { cn } from '@/lib/utils';
import { usePluginStore } from '@/stores/plugin.store';

// ==============================
// 导出信任审批卡片属性
// ==============================

/**
 * {@link PluginTrustCard} 扩展信任与分层权限审核卡片的输入属性。
 */
export interface PluginTrustCardProps {
  /** 待审批的工作区随仓扩展或存在新增敏感权限待复核的扩展元信息 DTO。 */
  plugin: PluginInfoDto;
}

// ==============================
// 导出信任审批卡片组件
// ==============================

/**
 * `[Renderer]` 扩展哈希钉扎信任审批与升级权限分层复核卡片（`spec/0005 §4.2, §6` & `spec/0007`）。
 *
 * @remarks
 * - 对未信任工作区随仓扩展展示分层权限开关（标准 / 敏感 / 高风险），默认勾选基础权限，
 *   敏感与高风险权限需用户显式勾选确认；
 * - 对已信任但升级后新增敏感权限的扩展（`requiresPermissionReview`），高亮展示新增待确认权限差异；
 * - 底层指纹与运行环境信息收纳在可折叠「查看验证摘要」区，保持主视图符合 `spec/0007` L0–L2 文案规范。
 */
export const PluginTrustCard: React.FC<PluginTrustCardProps> = ({ plugin }) => {
  const setPluginTrust = usePluginStore((s) => s.setPluginTrust);
  const [submitting, setSubmitting] = React.useState(false);

  const isUpgradeReview = plugin.trusted && plugin.requiresPermissionReview;
  const pendingSet = React.useMemo(
    () => new Set(plugin.pendingSensitivePermissions),
    [plugin.pendingSensitivePermissions],
  );

  const initialSelected = React.useMemo(() => {
    const selected = new Set<string>();
    if (isUpgradeReview) {
      for (const perm of plugin.grantedPermissions) {
        selected.add(perm);
      }
      for (const perm of plugin.pendingSensitivePermissions) {
        selected.add(perm);
      }
      return selected;
    }
    for (const perm of plugin.permissions) {
      if (classifyPluginPermissionRisk(perm) === 'standard') {
        selected.add(perm);
      }
    }
    for (const perm of plugin.grantedPermissions) {
      selected.add(perm);
    }
    return selected;
  }, [isUpgradeReview, plugin.grantedPermissions, plugin.pendingSensitivePermissions, plugin.permissions]);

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
      await setPluginTrust({
        pluginId: plugin.pluginId,
        workspaceRoot: plugin.workspaceRoot,
        manifestHash: plugin.manifestHash,
        trusted: approve || isUpgradeReview,
        enabled: approve ? true : isUpgradeReview ? plugin.enabled : false,
        grantedPermissions,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const riskBadgeText = (risk: 'standard' | 'sensitive' | 'high_risk') => {
    if (risk === 'high_risk') return '需逐次确认';
    if (risk === 'sensitive') return '敏感权限';
    return '基础权限';
  };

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
              ? `扩展新增权限待确认 · ${plugin.displayName}`
              : `随仓扩展待确认信任 · ${plugin.displayName}`}
          </div>
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            {isUpgradeReview
              ? '该扩展更新后申请了新的敏感能力。您可以勾选要授予的新增权限，或仅保留原有权限继续使用。'
              : plugin.lastError ||
                '该扩展随当前项目提供。在您核对权限并显式启用前，系统会阻止其运行；若文件内容发生变更，信任将自动失效。'}
          </p>
        </div>
      </div>

      {plugin.permissions.length > 0 ? (
        <div className="space-y-1.5" data-slot="plugin-permission-list">
          <div className="text-[11px] font-medium text-muted-foreground">
            {isUpgradeReview ? '权限变更清单（可按需勾选）' : '申请权限（敏感与写操作默认关闭）'}
          </div>
          <div className="space-y-1">
            {plugin.permissions.map((perm) => {
              const info = describePluginPermission(perm);
              const checked = selectedPermissions.has(perm);
              const isNewPending = pendingSet.has(perm);
              return (
                <label
                  key={perm}
                  className={cn(
                    'flex cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-[11.5px]',
                    isNewPending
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
                      className="size-3.5 accent-primary"
                    />
                    <span className="truncate text-foreground">{info.label}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    {isNewPending ? (
                      <span className="rounded bg-[var(--verdor-amber)]/20 px-1.5 py-0.5 text-[10px] font-medium text-[var(--verdor-amber)]">
                        新增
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
          查看验证摘要
        </summary>
        <div className="mt-1.5 space-y-1 font-mono text-[10.5px] select-text">
          <div className="truncate">
            内容指纹：<span className="text-foreground">{plugin.manifestHash || '(未计算)'}</span>
          </div>
          <div>
            运行方式：<span className="text-foreground">{plugin.runtimeKind}</span>
          </div>
          {plugin.grantRevision > 0 ? (
            <div>
              授权版本：<span className="text-foreground">#{plugin.grantRevision}</span>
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
          {isUpgradeReview ? '暂不授予新增权限' : '保持锁定'}
        </button>
        <button
          type="button"
          data-plugin-approve-btn={plugin.pluginId}
          disabled={submitting}
          onClick={() => void handleDecision(true)}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-primary bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground cursor-pointer hover:opacity-90 disabled:opacity-50"
        >
          <ShieldCheck className="size-3.5" aria-hidden="true" />
          <span>{isUpgradeReview ? '确认权限更新' : '信任并启用'}</span>
        </button>
      </div>
    </div>
  );
};
