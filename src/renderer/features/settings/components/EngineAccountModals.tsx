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
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { useUiStore } from '@/stores/ui.store';
import { getSettingsScopedClient } from '../settingsTargetNode';
import { SettingsCheckbox } from './SettingRow';
import type { SettingsTranslateFn } from './modelProviderUtils';

// ==============================
// 私有环境变量模板与格式化辅助
// ==============================

interface EnvRowDraft {
  readonly id: string;
  readonly key: string;
  readonly value: string;
}

const DEFAULT_ENV_PRESET_KEYS: Readonly<Record<string, readonly string[]>> = {
  codex: ['OPENAI_API_KEY', 'OPENAI_BASE_URL'],
  'claude-code': ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL'],
  antigravity: ['GEMINI_API_KEY'],
  pi: ['OPENAI_API_KEY'],
};

function makeInitialEnvRows(providerId: string): EnvRowDraft[] {
  const keys = DEFAULT_ENV_PRESET_KEYS[providerId.toLowerCase()] ?? ['API_KEY'];
  return keys.map((key, idx) => ({
    id: `env-${idx}-${key}`,
    key,
    value: '',
  }));
}

function formatMigratedFieldLabel(field: string, t: SettingsTranslateFn): string {
  switch (field) {
    case 'enabled':
      return t('components.engineAccount.migratedFields.enabled');
    case 'isolation_mode':
      return t('components.engineAccount.migratedFields.isolationMode');
    case 'default_permission_mode':
      return t('components.engineAccount.migratedFields.defaultPermissionMode');
    case 'accounts':
      return t('components.engineAccount.migratedFields.accounts');
    case 'options':
      return t('components.engineAccount.migratedFields.options');
    case 'binary_path':
      return t('components.engineAccount.migratedFields.binaryPath');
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
  const { t } = useAppTranslation('settings');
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
        setErrorText(t('components.engineAccount.add.errorNeedLabel'));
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
          setErrorText(t('components.engineAccount.add.errorNeedEnv'));
          return;
        }
      }

      setSubmitting(true);
      setErrorText(null);
      try {
        const client = getSettingsScopedClient();
        if (typeof client.createHarnessAccount !== 'function') {
          throw new Error(t('components.engineAccount.add.errorUnsupported'));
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
          throw new Error(t('components.engineAccount.add.errorEmptyResult'));
        }
        pushToast(t('components.engineAccount.add.toastCreated', { label: res.account.label }));
        onOpenChange(false);
        onCreated(res.account, authType === 'oauth');
      } catch (err) {
        setErrorText(
          presentError(err, t('components.engineAccount.add.errorCreateContext')).message,
        );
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
      t,
    ],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-slot="engine-add-account-dialog" className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserPlus className="size-4 text-emphasis" strokeWidth={1.75} />
            <span>{t('components.engineAccount.add.title', { name: harness.displayName })}</span>
          </DialogTitle>
          <DialogDescription>{t('components.engineAccount.add.description')}</DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 py-1">
          <div className="space-y-1.5">
            <label htmlFor="engine-account-label" className="text-[12.5px] font-medium text-foreground">
              {t('components.engineAccount.labelField')}
            </label>
            <input
              id="engine-account-label"
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={t('components.engineAccount.add.labelPlaceholder')}
              maxLength={40}
              data-slot="engine-add-account-label-input"
              className="h-9 w-full rounded-lg border border-input bg-background px-3 text-[13px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/45"
            />
          </div>

          <div className="space-y-1.5">
            <div className="text-[12.5px] font-medium text-foreground">
              {t('components.engineAccount.add.authModeLabel')}
            </div>
            <SegmentedControl
              role="radiogroup"
              ariaLabel={t('components.engineAccount.add.authModeAria')}
              value={authType}
              onChange={setAuthType}
              options={[
                {
                  value: 'oauth',
                  label: t('components.engineAccount.add.authModeOauth'),
                  dataSlot: 'engine-add-account-mode-oauth',
                },
                {
                  value: 'env',
                  label: t('components.engineAccount.add.authModeEnv'),
                  dataSlot: 'engine-add-account-mode-env',
                },
              ]}
            />
            <p className="text-[11.5px] leading-relaxed text-muted-foreground">
              {authType === 'oauth'
                ? t('components.engineAccount.add.authModeOauthDesc')
                : t('components.engineAccount.add.authModeEnvDesc')}
            </p>
          </div>

          {authType === 'env' ? (
            <div data-slot="engine-add-account-env-list" className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium text-foreground">
                  {t('components.engineAccount.add.envCredentialsLabel')}
                </span>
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
                  {t('components.engineAccount.add.addEnvItem')}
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
                      placeholder={t('components.engineAccount.add.envKeyPlaceholder')}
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
                      placeholder={t('components.engineAccount.add.envValuePlaceholder')}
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
                  {t('components.engineAccount.add.copyModelsTitle')}
                </div>
                <div className="text-[11.5px] text-muted-foreground">
                  {t('components.engineAccount.add.copyModelsDesc')}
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
              <div className="text-[12.5px] font-medium text-foreground">
                {t('components.engineAccount.add.setDefaultTitle')}
              </div>
              <div className="text-[11.5px] text-muted-foreground">
                {t('components.engineAccount.add.setDefaultDesc')}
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
              {t('components.engineAccount.cancel')}
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={submitting}
              data-slot="engine-add-account-submit"
            >
              {submitting
                ? t('components.engineAccount.add.submitting')
                : authType === 'oauth'
                  ? t('components.engineAccount.add.createAndLogin')
                  : t('components.engineAccount.add.saveAccount')}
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
  const { t } = useAppTranslation('settings');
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
        setErrorText(t('components.engineAccount.edit.errorEmptyLabel'));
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
        const client = getSettingsScopedClient();
        if (typeof client.updateHarnessAccount !== 'function') {
          throw new Error(t('components.engineAccount.edit.errorUnsupported'));
        }
        await client.updateHarnessAccount({
          providerId: harness.id,
          accountId: account.accountId,
          label: trimmedLabel,
          ...(!isDefaultHost ? { enabled } : {}),
          ...(Object.keys(envUpdates).length > 0 ? { env: envUpdates } : {}),
        });
        pushToast(t('components.engineAccount.edit.toastUpdated', { label: trimmedLabel }));
        onOpenChange(false);
        onUpdated();
      } catch (err) {
        setErrorText(
          presentError(err, t('components.engineAccount.edit.errorUpdateContext')).message,
        );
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
      t,
    ],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-slot="engine-edit-account-dialog" className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="size-4 text-emphasis" strokeWidth={1.75} />
            <span className="truncate">
              {t('components.engineAccount.edit.title', {
                name: account?.label || account?.accountId,
              })}
            </span>
          </DialogTitle>
          <DialogDescription>{t('components.engineAccount.edit.description')}</DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 py-1">
          <div className="space-y-1.5">
            <label htmlFor="engine-edit-account-label" className="text-[12.5px] font-medium text-foreground">
              {t('components.engineAccount.labelField')}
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
                <div className="text-[12.5px] font-medium text-foreground">
                  {t('components.engineAccount.edit.enableTitle')}
                </div>
                <div className="text-[11.5px] text-muted-foreground">
                  {t('components.engineAccount.edit.enableDesc')}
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
                {t('components.engineAccount.edit.updateEnvLabel')}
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
                      placeholder={
                        account?.authHint || t('components.engineAccount.edit.envValuePlaceholder')
                      }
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
              {t('components.engineAccount.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={submitting}>
              {submitting
                ? t('components.engineAccount.edit.saving')
                : t('components.engineAccount.edit.saveChanges')}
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
  const { t } = useAppTranslation('settings');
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
      const client = getSettingsScopedClient();
      if (typeof client.deleteHarnessAccount !== 'function') {
        throw new Error(t('components.engineAccount.delete.errorUnsupported'));
      }
      await client.deleteHarnessAccount({
        providerId: harness.id,
        accountId: account.accountId,
        acknowledgeHistorySessions: ackHistory,
      });
      pushToast(
        t('components.engineAccount.delete.toastDeleted', {
          name: account.label || account.accountId,
        }),
      );
      onOpenChange(false);
      onDeleted();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/acknowledge_history_sessions|history session/i.test(msg)) {
        setNeedsHistoryAck(true);
        setErrorText(t('components.engineAccount.delete.historyAckError'));
      } else {
        setErrorText(
          presentError(err, t('components.engineAccount.delete.errorDeleteContext')).message,
        );
      }
    } finally {
      setSubmitting(false);
    }
  }, [account, ackHistory, harness.id, onDeleted, onOpenChange, pushToast, t]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-slot="engine-delete-account-dialog" className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Trash2 className="size-4 text-destructive" strokeWidth={1.75} />
            <span className="truncate">
              {t('components.engineAccount.delete.title', {
                name: account?.label || account?.accountId,
              })}
            </span>
          </DialogTitle>
          <DialogDescription>
            {account?.isDefault
              ? t('components.engineAccount.delete.descWithDefaultNote')
              : t('components.engineAccount.delete.desc')}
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
                {t('components.engineAccount.delete.historyAckCheckbox')}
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
            {t('components.engineAccount.cancel')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={submitting || (needsHistoryAck && !ackHistory)}
            data-slot="engine-delete-account-confirm"
            onClick={() => void handleConfirmDelete()}
          >
            {submitting
              ? t('components.engineAccount.delete.deleting')
              : t('components.engineAccount.delete.confirmDelete')}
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
  const { t } = useAppTranslation('settings');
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
      const res = await getSettingsScopedClient().uninstallHarness({
        providerId: harness.id,
        migrateConfigToSystem: true,
      });
      setResult(res);
      pushToast(t('components.engineAccount.migrate.toastMigrated', { name: harness.displayName }));
      onMigrated();
    } catch (err) {
      setErrorText(
        presentError(err, t('components.engineAccount.migrate.errorMigrateContext')).message,
      );
    } finally {
      setSubmitting(false);
    }
  }, [harness.displayName, harness.id, onMigrated, pushToast, t]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-slot="engine-migrate-managed-dialog" className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-emphasis" strokeWidth={1.75} />
            <span className="truncate">
              {t('components.engineAccount.migrate.title', { name: harness.displayName })}
            </span>
          </DialogTitle>
          <DialogDescription>
            {t('components.engineAccount.migrate.description')}
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-3 py-1">
            <div
              data-slot="engine-migrate-result"
              className="flex items-start gap-2.5 rounded-lg border border-emphasis/35 bg-emphasis/8 p-3 text-[12.5px] text-foreground"
            >
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emphasis" strokeWidth={2} />
              <div className="space-y-1">
                <div className="font-medium">
                  {t('components.engineAccount.migrate.resultTitle')}
                </div>
                {result.migratedFields.length > 0 ? (
                  <div className="text-[11.5px] text-muted-foreground">
                    {t('components.engineAccount.migrate.resultFields', {
                      fields: result.migratedFields
                        .map((f) => formatMigratedFieldLabel(f, t))
                        .join(t('components.engineAccount.migrate.fieldSeparator')),
                    })}
                  </div>
                ) : null}
              </div>
            </div>
            {result.requiresReauthHint ? (
              <div className="flex items-start gap-2 rounded-lg border border-amber/35 bg-amber/10 p-2.5 text-[11.5px] text-foreground">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber" strokeWidth={1.75} />
                <span>{t('components.engineAccount.migrate.reauthHint')}</span>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3 py-1 text-[12.5px] text-muted-foreground">
            <div className="rounded-lg border border-border/80 bg-muted/30 p-3 space-y-1.5">
              <div className="font-medium text-foreground">
                {t('components.engineAccount.migrate.preserveTitle')}
              </div>
              <ul className="list-disc pl-4 space-y-1 text-[12px]">
                <li>{t('components.engineAccount.migrate.preserveItem1')}</li>
                <li>{t('components.engineAccount.migrate.preserveItem2')}</li>
                <li>
                  {t('components.engineAccount.migrate.preserveItem3', {
                    version:
                      harness.managedVersion ||
                      t('components.engineAccount.migrate.managedCopyFallback'),
                  })}
                </li>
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
              {t('components.engineAccount.migrate.done')}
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
                {t('components.engineAccount.cancel')}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={submitting}
                data-slot="engine-migrate-confirm-btn"
                onClick={() => void handleMigrate()}
              >
                {submitting
                  ? t('components.engineAccount.migrate.migrating')
                  : t('components.engineAccount.migrate.confirmMigrate')}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
