import * as React from 'react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import type { PluginInfoDto } from '@shared/types/index';
import { usePluginStore } from '@/stores/plugin.store';

// ==============================
// 导出信任审批卡片属性
// ==============================

/**
 * {@link PluginTrustCard} 工作区插件信任审批卡片的输入属性。
 */
export interface PluginTrustCardProps {
  /** 待审批的工作区随仓插件元信息 DTO（含清单哈希、运行环境及申请权限列表）。 */
  plugin: PluginInfoDto;
}

// ==============================
// 导出信任审批卡片组件
// ==============================

/**
 * `[Renderer]` 工作区随仓插件哈希钉扎信任审批卡片（`spec/0005 §6` & `design/0014 §1`）。
 *
 * @remarks
 * 当工作区 `.verdor/plugins/` 下存在未信任（`!trusted` 或 `state === 'untrusted'`）插件时，
 * 渲染此阻断式审批卡片供用户核查 `manifestHash`（SHA-256 指纹）与声明权限。
 * - 点击「信任并启用」或「保持锁定」会调用 {@link usePluginStore} 的 `setPluginTrust` 提交决策，
 *   并在请求进行期间禁用按钮以防止重复提交；
 * - 一旦插件源码变动导致后端重新计算的哈希不匹配，Daemon 将自动撤销信任并重新触发本审批门控。
 *
 * @param props - 审批卡片属性，详见 {@link PluginTrustCardProps}
 * @returns 插件哈希信任审批提示卡片
 */
export const PluginTrustCard: React.FC<PluginTrustCardProps> = ({ plugin }) => {
  const setPluginTrust = usePluginStore((s) => s.setPluginTrust);
  const [submitting, setSubmitting] = React.useState(false);

  const handleDecision = async (approve: boolean) => {
    setSubmitting(true);
    try {
      await setPluginTrust({
        pluginId: plugin.pluginId,
        workspaceRoot: plugin.workspaceRoot,
        manifestHash: plugin.manifestHash,
        trusted: approve,
        enabled: approve,
        grantedPermissions: approve ? plugin.permissions : [],
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-slot="plugin-trust-card"
      data-plugin-id={plugin.pluginId}
      className="space-y-3 rounded-xl border border-[var(--verdor-amber)]/40 bg-card p-3.5 text-[12px]"
    >
      <div className="flex items-start gap-2">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-[var(--verdor-amber)]" aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="font-medium text-foreground">
            随仓插件待哈希信任审批 · {plugin.displayName}
          </div>
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            {plugin.lastError ||
              '该插件来自当前工作区 .verdor/plugins/ 目录。在您核对权限与哈希并显式批准前，Daemon 会阻止执行任何能力；后续若文件变动任意字节将自动撤销信任。'}
          </p>
        </div>
      </div>

      <div className="space-y-1 rounded-lg border border-border bg-muted/40 p-2 font-mono text-[11px]">
        <div className="truncate text-muted-foreground">
          SHA-256: <span className="text-foreground">{plugin.manifestHash || '(未计算)'}</span>
        </div>
        <div className="text-muted-foreground">
          运行时: <span className="text-foreground">{plugin.runtimeKind}</span>
        </div>
      </div>

      {plugin.permissions.length > 0 ? (
        <div className="space-y-1">
          <div className="text-[11px] font-medium text-muted-foreground">申请权限</div>
          <div className="flex flex-wrap gap-1">
            {plugin.permissions.map((perm) => (
              <span
                key={perm}
                className="rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono text-[10.5px] text-foreground"
              >
                {perm}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleDecision(false)}
          className="inline-flex h-7 items-center rounded-lg border border-border bg-background px-2.5 text-[11.5px] text-muted-foreground cursor-pointer hover:text-foreground disabled:opacity-50"
        >
          保持锁定
        </button>
        <button
          type="button"
          data-plugin-approve-btn={plugin.pluginId}
          disabled={submitting}
          onClick={() => void handleDecision(true)}
          className="inline-flex h-7 items-center gap-1 rounded-lg border border-primary bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground cursor-pointer hover:opacity-90 disabled:opacity-50"
        >
          <ShieldCheck className="size-3.5" aria-hidden="true" />
          <span>信任并启用</span>
        </button>
      </div>
    </div>
  );
};
