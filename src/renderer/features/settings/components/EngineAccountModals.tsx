/**
 * `[Renderer]` 智能体引擎多账号新建、编辑、删除及托管版迁移至本机确认弹窗集合（`design/0068`）。
 *
 * @remarks
 * 严格遵循 `spec/0007`（面向用户自然中文、零协议黑话）与 `spec/0008`（100% 语义 Token、
 * 零 `transition-all`、输入区显式 `select-text`）；API 密钥与自定义环境变量遵守 Write-Only 边界，
 * 仅提交至守护进程受保护存储，绝不回传明文。
 */

import * as React from 'react';
import { AlertTriangle, CheckCircle2, KeyRound, Plus, ShieldCheck, Trash2, UserPlus } from 'lucide-react';
import type {
  HarnessAccountSummary__Output,
  HarnessInfo__Output,
  UninstallHarnessResponse__Output,
} from '@shared/types/index';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { presentError } from '@/lib/presentError';
import { getVerdorClient } from '@/platform/runtime';
import { useUiStore } from '@/stores/ui.store';
import { SettingsCheckbox } from './SettingRow';

// ==============================
// 私有环境变量模板与格式化辅助
// ==============================

interface EnvRowDraft {
  readonly id: string;
  readonly key: string;
  readonly value: string;
}

const DEFAULT_ENV_PRESETS: Readonly<Record<string, readonly { readonly key: string; readonly placeholder: string }[]>> = {
  codex: [
    { key: 'OPENAI_API_KEY', placeholder: 'sk-…' },
    { key: 'OPENAI_BASE_URL', placeholder: '可选，自定义接入地址' },
  ],
  'claude-code': [
    { key: 'ANTHROPIC_API_KEY', placeholder: 'sk-ant-…' },
    { key: 'ANTHROPIC_BASE_URL', placeholder: '可选，自定义接入地址' },
  ],
  antigravity: [
    { key: 'GEMINI_API_KEY', placeholder: 'AIza…' },
  ],
  pi: [
    { key: 'OPENAI_API_KEY', placeholder: '可选，填写所需服务商密钥' },
  ],
};

function makeInitialEnvRows(providerId: string): EnvRowDraft[] {
  const presets = DEFAULT_ENV_PRESETS[providerId.toLowerCase()] ?? [
    { key: 'API_KEY', placeholder: '填写访问密钥' },
  ];
  return presets.map((preset, idx) => ({
    id: `env-${idx}-${preset.key}`,
    key: preset.key,
    value: '',
  }));
}

function formatMigratedFieldLabel(field: string): string {
  switch (field) {
    case 'enabled':
      return '启用状态';
    case 'isolation_mode':
      return '隔离与接管模式';
    case 'default_permission_mode':
      return '默认权限策略';
    case 'accounts':
      return '多账号列表与默认账号';
    case 'options':
      return '引擎专属配置参数';
    case 'binary_path':
      return '自定义程序路径';
    default:
      return field;
  }
}

// ==============================
// 导出新建账号对话框
// ==============================

/** {@link AddEngineAccountDialog} 组件属性。 */
export interface AddEngineAccountDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly harness: HarnessInfo__Output;
  readonly onCreated: (
    account: HarnessAccountSummary__Output,
    shouldStartAuth: boolean,
  ) => void;
}

/**
 * `[Renderer]` 为支持多账号的外部引擎新增独立账号对话框。
 */
export const AddEngineAccountDialog: React.FC<AddEngineAccountDialogProps> = ({
  open,
  onOpenChange,
  harness,
  onCreated,
}) => {
  const pushToast = useUiStore((s) => s.pushToast);
  const providerId = harness.id.toLowerCase();
  const isPi = providerId === 'pi' || harness.kind === 'HARNESS_KIND_PI';

  const [label, setLabel] = React.useState('');
  const [authType, setAuthType] = React.useState<'oauth' | 'env'>('oauth');
  const [envRows, setEnvRows] = React.useState<EnvRowDraft[]>(() => makeInitialEnvRows(providerId));
  const [copyModelsTemplate, setCopyModelsTemplate] = React.useState(true);
  const [setAsDefault, setSetAsDefault] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [errorText, setErrorText] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setLabel('');
    setAuthType('oauth');
    setEnvRows(makeInitialEnvRows(providerId));
    setCopyModelsTemplate(true);
    setSetAsDefault(false);
    setSubmitting(false);
    setErrorText(null);
  }, [open, providerId]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const trimmedLabel = label.trim();
      if (!trimmedLabel) {
        setErrorText('请填写便于区分的账号备注名称（例如「工作账号」「个人订阅」）。');
        return;
      }

      const envPayload: Record<string, string> = {};
      if (authType === 'env') {
        for (const row of envRows) {
          const k = row.key.trim();
          const v = row.value.trim();
          if (k && v) {
            envPayload[k] = v;
          }
        }
        if (Object.keys(envPayload).length === 0) {
          setErrorText('请至少填写一项有效的密钥或接入地址。');
          return;
        }
      }

      setSubmitting(true);
      setErrorText(null);
      try {
        const client = getVerdorClient();
        if (typeof client.createHarnessAccount !== 'function') {
          throw new Error('当前守护进程版本暂不支持多账号管理，请先升级守护进程。');
        }
        const res = await client.createHarnessAccount({
          providerId: harness.id,
          label: trimmedLabel,
          kind:
            authType === 'env'
              ? 'HARNESS_ACCOUNT_KIND_ENV_PROFILE'
              : 'HARNESS_ACCOUNT_KIND_MANAGED_ISOLATED',
          authMode: authType === 'env' ? 'env_profile' : 'oauth',
          ...(authType === 'env' ? { env: envPayload } : {}),
          copyModelsTemplate: isPi && copyModelsTemplate,
          setAsDefault,
        });
        if (!res.account) {
          throw new Error('创建账号返回空结果，请重试。');
        }
        pushToast(`已添加账号「${res.account.label}」`);
        onOpenChange(false);
        onCreated(res.account, authType === 'oauth');
      } catch (err) {
        setErrorText(presentError(err, '创建账号失败').message);
      } finally {
        setSubmitting(false);
      }
    },
    [
      authType,
      copyModelsTemplate,
      envRows,
      harness.id,
      isPi,
      label,
      onCreated,
      onOpenChange,
      pushToast,
      setAsDefault,
    ],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-slot="engine-add-account-dialog" className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserPlus className="size-4 text-primary" strokeWidth={1.75} />
            <span>添加 {harness.displayName} 账号</span>
          </DialogTitle>
          <DialogDescription>
            每个账号使用完全独立的凭据目录，与本机默认登录态及其他账号互不串号。
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 py-1">
          <div className="space-y-1.5">
            <label htmlFor="engine-account-label" className="text-[12.5px] font-medium text-foreground">
              账号备注名称
            </label>
            <input
              id="engine-account-label"
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="例如：工作账号、团队共享号"
              maxLength={40}
              data-slot="engine-add-account-label-input"
              className="h-9 w-full rounded-lg border border-input bg-background px-3 text-[13px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/45"
            />
          </div>

          <div className="space-y-1.5">
            <div className="text-[12.5px] font-medium text-foreground">登录方式</div>
            <SegmentedControl
              role="radiogroup"
              ariaLabel="选择账号登录方式"
              value={authType}
              onChange={setAuthType}
              options={[
                {
                  value: 'oauth',
                  label: '官方网页 / 终端登录',
                  dataSlot: 'engine-add-account-mode-oauth',
                },
                {
                  value: 'env',
                  label: 'API 密钥 / 自定义网关',
                  dataSlot: 'engine-add-account-mode-env',
                },
              ]}
            />
            <p className="text-[11.5px] leading-relaxed text-muted-foreground">
              {authType === 'oauth'
                ? '创建后自动拉起登录向导，在独立目录内完成官方账号授权。'
                : '密钥仅单向加密保存至本机受保护凭据文件，界面不会再次明文展示。'}
            </p>
          </div>

          {authType === 'env' ? (
            <div data-slot="engine-add-account-env-list" className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium text-foreground">环境变量凭据</span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-[11.5px]"
                  onClick={() =>
                    setEnvRows((prev) => [
                      ...prev,
                      { id: `env-${Date.now()}-${prev.length}`, key: '', value: '' },
                    ])
                  }
                >
                  <Plus className="size-3" strokeWidth={1.75} />
                  添加一项
                </Button>
              </div>
              <div className="space-y-1.5">
                {envRows.map((row, idx) => (
                  <div key={row.id} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={row.key}
                      onChange={(e) =>
                        setEnvRows((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, key: e.target.value } : item,
                          ),
                        )
                      }
                      placeholder="变量名（如 OPENAI_API_KEY）"
                      className="h-8 w-[42%] rounded-md border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/45"
                    />
                    <input
                      type="password"
                      value={row.value}
                      onChange={(e) =>
                        setEnvRows((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, value: e.target.value } : item,
                          ),
                        )
                      }
                      placeholder="填写密钥或地址"
                      className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/45"
                    />
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {isPi ? (
            <label className="flex items-center justify-between gap-3 rounded-lg border border-border/75 bg-muted/30 px-3 py-2.5 cursor-pointer">
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-foreground">
                  复制本机自定义模型清单
                </div>
                <div className="text-[11.5px] text-muted-foreground">
                  仅复制模型定义模板，绝不复制本机已有账号的登录凭据。
                </div>
              </div>
              <SettingsCheckbox
                variant="switch"
                checked={copyModelsTemplate}
                onChange={(e) => setCopyModelsTemplate(e.target.checked)}
              />
            </label>
          ) : null}

          <label className="flex items-center justify-between gap-3 rounded-lg border border-border/75 bg-muted/30 px-3 py-2.5 cursor-pointer">
            <div className="min-w-0">
              <div className="text-[12.5px] font-medium text-foreground">设为新对话默认账号</div>
              <div className="text-[11.5px] text-muted-foreground">
                新建该智能体对话时自动选用此账号，不影响已有历史对话。
              </div>
            </div>
            <SettingsCheckbox
              variant="switch"
              checked={setAsDefault}
              onChange={(e) => setSetAsDefault(e.target.checked)}
            />
          </label>

          {errorText ? (
            <div
              role="alert"
              data-slot="engine-add-account-error"
              className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
            >
              {errorText}
            </div>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={submitting}
              data-slot="engine-add-account-submit"
            >
              {submitting
                ? '创建中…'
                : authType === 'oauth'
                  ? '创建并前往登录'
                  : '保存账号'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

// ==============================
// 导出编辑账号对话框
// ==============================

/** {@link EditEngineAccountDialog} 组件属性。 */
export interface EditEngineAccountDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly harness: HarnessInfo__Output;
  readonly account: HarnessAccountSummary__Output | null;
  readonly onUpdated: () => void;
}

/**
 * `[Renderer]` 重命名账号备注、启停或旋转 API 密钥凭据的对话框。
 */
export const EditEngineAccountDialog: React.FC<EditEngineAccountDialogProps> = ({
  open,
  onOpenChange,
  harness,
  account,
  onUpdated,
}) => {
  const pushToast = useUiStore((s) => s.pushToast);
  const [label, setLabel] = React.useState('');
  const [enabled, setEnabled] = React.useState(true);
  const [envRows, setEnvRows] = React.useState<EnvRowDraft[]>([]);
  const [submitting, setSubmitting] = React.useState(false);
  const [errorText, setErrorText] = React.useState<string | null>(null);

  const isEnvProfile = account?.kind === 'HARNESS_ACCOUNT_KIND_ENV_PROFILE';
  const isDefaultHost = account?.accountId === 'default';

  React.useEffect(() => {
    if (!open || !account) return;
    setLabel(account.label || '');
    setEnabled(account.enabled);
    setEnvRows(
      account.envKeys.length > 0
        ? account.envKeys.map((k, idx) => ({ id: `edit-${idx}-${k}`, key: k, value: '' }))
        : isEnvProfile
          ? makeInitialEnvRows(harness.id)
          : [],
    );
    setSubmitting(false);
    setErrorText(null);
  }, [account, harness.id, isEnvProfile, open]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!account) return;
      const trimmedLabel = label.trim();
      if (!trimmedLabel) {
        setErrorText('账号名称不能为空。');
        return;
      }

      const envUpdates: Record<string, string> = {};
      if (isEnvProfile) {
        for (const row of envRows) {
          const k = row.key.trim();
          const v = row.value.trim();
          if (k && v) {
            envUpdates[k] = v;
          }
        }
      }

      setSubmitting(true);
      setErrorText(null);
      try {
        const client = getVerdorClient();
        if (typeof client.updateHarnessAccount !== 'function') {
          throw new Error('当前守护进程版本暂不支持修改账号配置。');
        }
        await client.updateHarnessAccount({
          providerId: harness.id,
          accountId: account.accountId,
          label: trimmedLabel,
          ...(!isDefaultHost ? { enabled } : {}),
          ...(Object.keys(envUpdates).length > 0 ? { env: envUpdates } : {}),
        });
        pushToast(`已更新账号「${trimmedLabel}」`);
        onOpenChange(false);
        onUpdated();
      } catch (err) {
        setErrorText(presentError(err, '更新账号失败').message);
      } finally {
        setSubmitting(false);
      }
    },
    [
      account,
      enabled,
      envRows,
      harness.id,
      isDefaultHost,
      isEnvProfile,
      label,
      onOpenChange,
      onUpdated,
      pushToast,
    ],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-slot="engine-edit-account-dialog" className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="size-4 text-primary" strokeWidth={1.75} />
            <span>编辑账号 · {account?.label || account?.accountId}</span>
          </DialogTitle>
          <DialogDescription>
            修改展示备注名称；若为密钥类账号，留空项将保持已保存的凭据不变。
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 py-1">
          <div className="space-y-1.5">
            <label htmlFor="engine-edit-account-label" className="text-[12.5px] font-medium text-foreground">
              账号备注名称
            </label>
            <input
              id="engine-edit-account-label"
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={40}
              className="h-9 w-full rounded-lg border border-input bg-background px-3 text-[13px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/45"
            />
          </div>

          {!isDefaultHost ? (
            <label className="flex items-center justify-between gap-3 rounded-lg border border-border/75 bg-muted/30 px-3 py-2.5 cursor-pointer">
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-foreground">启用该账号</div>
                <div className="text-[11.5px] text-muted-foreground">
                  停用后不会出现在新对话选号列表中，已有历史对话仍可只读查看。
                </div>
              </div>
              <SettingsCheckbox
                variant="switch"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
              />
            </label>
          ) : null}

          {isEnvProfile ? (
            <div className="space-y-2">
              <div className="text-[12px] font-medium text-foreground">
                更新密钥凭据（留空表示保持原有值）
              </div>
              <div className="space-y-1.5">
                {envRows.map((row, idx) => (
                  <div key={row.id} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={row.key}
                      onChange={(e) =>
                        setEnvRows((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, key: e.target.value } : item,
                          ),
                        )
                      }
                      className="h-8 w-[44%] rounded-md border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground select-text"
                    />
                    <input
                      type="password"
                      value={row.value}
                      onChange={(e) =>
                        setEnvRows((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, value: e.target.value } : item,
                          ),
                        )
                      }
                      placeholder={account?.authHint || '输入新密钥以覆盖'}
                      className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground select-text"
                    />
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {errorText ? (
            <div
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
            >
              {errorText}
            </div>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button type="submit" size="sm" disabled={submitting}>
              {submitting ? '保存中…' : '保存更改'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

// ==============================
// 导出删除账号确认对话框
// ==============================

/** {@link DeleteEngineAccountDialog} 组件属性。 */
export interface DeleteEngineAccountDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly harness: HarnessInfo__Output;
  readonly account: HarnessAccountSummary__Output | null;
  readonly onDeleted: () => void;
}

/**
 * `[Renderer]` 删除独立账号二次确认对话框（支持历史会话确认门禁与活跃回合阻断反馈）。
 */
export const DeleteEngineAccountDialog: React.FC<DeleteEngineAccountDialogProps> = ({
  open,
  onOpenChange,
  harness,
  account,
  onDeleted,
}) => {
  const pushToast = useUiStore((s) => s.pushToast);
  const [ackHistory, setAckHistory] = React.useState(false);
  const [needsHistoryAck, setNeedsHistoryAck] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [errorText, setErrorText] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setAckHistory(false);
    setNeedsHistoryAck(false);
    setSubmitting(false);
    setErrorText(null);
  }, [open, account?.accountId]);

  const handleConfirmDelete = React.useCallback(async () => {
    if (!account) return;
    setSubmitting(true);
    setErrorText(null);
    try {
      const client = getVerdorClient();
      if (typeof client.deleteHarnessAccount !== 'function') {
        throw new Error('当前守护进程版本暂不支持删除账号。');
      }
      await client.deleteHarnessAccount({
        providerId: harness.id,
        accountId: account.accountId,
        acknowledgeHistorySessions: ackHistory,
      });
      pushToast(`已删除账号「${account.label || account.accountId}」`);
      onOpenChange(false);
      onDeleted();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/acknowledge_history_sessions|history session/i.test(msg)) {
        setNeedsHistoryAck(true);
        setErrorText('该账号仍关联历史对话。勾选下方确认后即可安全移除账号目录，历史对话记录将完整保留。');
      } else {
        setErrorText(presentError(err, '删除账号失败').message);
      }
    } finally {
      setSubmitting(false);
    }
  }, [account, ackHistory, harness.id, onDeleted, onOpenChange, pushToast]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-slot="engine-delete-account-dialog" className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Trash2 className="size-4 text-destructive" strokeWidth={1.75} />
            <span>删除账号「{account?.label || account?.accountId}」</span>
          </DialogTitle>
          <DialogDescription>
            将移除该账号在幽篁中的独立凭据与配额缓存，绝不会触碰你本机的默认登录态。
            {account?.isDefault ? ' 若此账号为当前默认账号，删除后将自动切回本机默认账号。' : ''}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-1">
          {needsHistoryAck ? (
            <label
              data-slot="engine-delete-account-ack-row"
              className="flex items-start gap-2.5 rounded-lg border border-amber/35 bg-amber/10 p-3 text-[12px] text-foreground cursor-pointer"
            >
              <SettingsCheckbox
                checked={ackHistory}
                onChange={(e) => setAckHistory(e.target.checked)}
              />
              <span className="leading-5">
                我了解已有历史对话会完整保留且不会丢失，后续如需继续对话可切换至其他账号。
              </span>
            </label>
          ) : null}

          {errorText ? (
            <div
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
            >
              {errorText}
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={submitting || (needsHistoryAck && !ackHistory)}
            data-slot="engine-delete-account-confirm"
            onClick={() => void handleConfirmDelete()}
          >
            {submitting ? '删除中…' : '确认删除'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

// ==============================
// 导出托管版一键迁移至本机确认对话框
// ==============================

/** {@link MigrateManagedDialog} 组件属性。 */
export interface MigrateManagedDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly harness: HarnessInfo__Output;
  readonly onMigrated: () => void;
}

/**
 * `[Renderer]` 将幽篁托管版配置一键迁移至本机系统版并安全卸载托管副本的确认对话框（`design/0068 §2.8`）。
 */
export const MigrateManagedDialog: React.FC<MigrateManagedDialogProps> = ({
  open,
  onOpenChange,
  harness,
  onMigrated,
}) => {
  const pushToast = useUiStore((s) => s.pushToast);
  const [submitting, setSubmitting] = React.useState(false);
  const [result, setResult] = React.useState<UninstallHarnessResponse__Output | null>(null);
  const [errorText, setErrorText] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setSubmitting(false);
    setResult(null);
    setErrorText(null);
  }, [open, harness.id]);

  const handleMigrate = React.useCallback(async () => {
    setSubmitting(true);
    setErrorText(null);
    try {
      const res = await getVerdorClient().uninstallHarness({
        providerId: harness.id,
        migrateConfigToSystem: true,
      });
      setResult(res);
      pushToast(`${harness.displayName} 已切换至本机版并清理托管副本`);
      onMigrated();
    } catch (err) {
      setErrorText(presentError(err, '迁移至本机版失败').message);
    } finally {
      setSubmitting(false);
    }
  }, [harness.displayName, harness.id, onMigrated, pushToast]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-slot="engine-migrate-managed-dialog" className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-primary" strokeWidth={1.75} />
            <span>迁移至本机 {harness.displayName} 并移除托管版</span>
          </DialogTitle>
          <DialogDescription>
            检测到你的电脑已安装本机版本，可直接改为统一使用本机程序，释放冗余托管目录。
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-3 py-1">
            <div
              data-slot="engine-migrate-result"
              className="flex items-start gap-2.5 rounded-lg border border-primary/35 bg-primary/8 p-3 text-[12.5px] text-foreground"
            >
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" strokeWidth={2} />
              <div className="space-y-1">
                <div className="font-medium">已切换至本机程序并卸载旧托管副本</div>
                {result.migratedFields.length > 0 ? (
                  <div className="text-[11.5px] text-muted-foreground">
                    已完整保留：{result.migratedFields.map(formatMigratedFieldLabel).join('、')}
                  </div>
                ) : null}
              </div>
            </div>
            {result.requiresReauthHint ? (
              <div className="flex items-start gap-2 rounded-lg border border-amber/35 bg-amber/10 p-2.5 text-[11.5px] text-foreground">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber" strokeWidth={1.75} />
                <span>若本机默认账号尚未登录，可随时在上方账号列表中点击「登录」完成授权。</span>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3 py-1 text-[12.5px] text-muted-foreground">
            <div className="rounded-lg border border-border/80 bg-muted/30 p-3 space-y-1.5">
              <div className="font-medium text-foreground">迁移将保留全部既有配置：</div>
              <ul className="list-disc pl-4 space-y-1 text-[12px]">
                <li>引擎启用状态、隔离与接管模式及所有引擎专属参数</li>
                <li>全部多账号备注、独立凭据目录与默认账号设置</li>
                <li>仅清除旧托管目录（{harness.managedVersion || '托管副本'}）并切回本机程序</li>
              </ul>
            </div>

            {errorText ? (
              <div
                role="alert"
                className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
              >
                {errorText}
              </div>
            ) : null}
          </div>
        )}

        <DialogFooter>
          {result ? (
            <Button type="button" size="sm" onClick={() => onOpenChange(false)}>
              完成
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={submitting}
                onClick={() => onOpenChange(false)}
              >
                取消
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={submitting}
                data-slot="engine-migrate-confirm-btn"
                onClick={() => void handleMigrate()}
              >
                {submitting ? '迁移中…' : '迁移配置并移除托管版'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
