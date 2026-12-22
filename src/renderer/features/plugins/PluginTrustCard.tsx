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
  /** 待审批的工作区随仓扩展或存在待确认敏感权限的扩展元信息 DTO。 */
  plugin: PluginInfoDto;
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
export const PluginTrustCard: React.FC<PluginTrustCardProps> = ({ plugin }) => {
  const setPluginTrust = usePluginStore((s) => s.setPluginTrust);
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
      await setPluginTrust({
        pluginId: plugin.pluginId,
        workspaceRoot: plugin.workspaceRoot,
        manifestHash: plugin.manifestHash,
        trusted: approve || isUpgradeReview,
        // 升级复核严格保持原启停状态，绝不擅自重新启用已停用扩展。
        enabled: isUpgradeReview ? plugin.enabled : approve,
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

  const runtimeKindLabel = (() => {
    switch (plugin.runtimeKind) {
      case 'builtin':
        return '内置';
      case 'grpc':
        return '原生扩展进程';
      case 'wasm':
        return '沙箱组件';
      case 'mcp':
        return 'MCP 扩展服务';
      case 'assets':
        return '静态技能包';
      default:
        return '扩展组件';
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
              ? `扩展权限待复核 · ${plugin.displayName}`
              : isWorkspaceSource
                ? `随仓扩展待确认信任 · ${plugin.displayName}`
                : `扩展待确认信任 · ${plugin.displayName}`}
          </div>
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            {isUpgradeReview
              ? '该扩展版本包含尚未授予的敏感能力。未勾选权限默认保持关闭，您可按需勾选后保存，或保持当前授权继续使用。'
              : isWorkspaceSource
                ? '该扩展随当前项目提供。在您核对权限并显式启用前，系统会阻止其运行；若文件内容发生变更，信任将自动失效。'
                : '在您核对权限并显式确认前，系统会阻止该扩展运行。敏感与写操作权限默认关闭，可按需逐项开启。'}
          </p>
        </div>
      </div>

      {plugin.permissions.length > 0 ? (
        <div className="space-y-1.5" data-slot="plugin-permission-list">
          <div className="text-[11px] font-medium text-muted-foreground">
            {isUpgradeReview ? '权限清单（未授予敏感权限默认关闭）' : '申请权限（敏感与写操作默认关闭）'}
          </div>
          <div className="space-y-1">
            {plugin.permissions.map((perm) => {
              const info = describePluginPermission(perm);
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
                        未授予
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
            运行方式：<span className="text-foreground">{runtimeKindLabel}</span>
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
          {isUpgradeReview ? '保持现有授权' : '保持锁定'}
        </button>
        <button
          type="button"
          data-plugin-approve-btn={plugin.pluginId}
          disabled={submitting}
          onClick={() => void handleDecision(true)}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-primary bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground cursor-pointer hover:opacity-90 disabled:opacity-50"
        >
          <ShieldCheck className="size-3.5" aria-hidden="true" />
          <span>{isUpgradeReview ? '保存权限设置' : '信任并启用'}</span>
        </button>
      </div>
    </div>
  );
};
