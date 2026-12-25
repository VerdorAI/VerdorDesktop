/**
 * `[Renderer]` 新增或编辑自定义外部编码助手对话框（`ConfigService.UpsertCustomAcpProvider`）。
 *
 * @remarks
 * 严格遵守凭据安全边界：
 * - 编辑已有自定义助手时仅展示脱敏后的已保存环境变量键名（`envKeys`），绝不展示或回读密文值；
 * - 支持新增/覆盖环境变量键值或标记移除已保存环境变量键（`unsetEnvKeys`）。
 */

import * as React from 'react';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { Plus, Trash2, X } from 'lucide-react';
import type { CustomAcpProviderSummary__Output } from '@shared/types/index';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useUiStore } from '@/stores/ui.store';
import { getSettingsScopedClient } from '../settingsTargetNode';
import { SettingsCheckbox } from './SettingRow';

// ==============================
// 导出属性契约与对话框组件
// ==============================

/** {@link CustomAcpProviderDialog} 组件输入属性。 */
export interface CustomAcpProviderDialogProps {
  /** 受控打开状态。 */
  readonly open: boolean;
  /** 打开状态变化回调。 */
  readonly onOpenChange: (open: boolean) => void;
  /** 可选编辑目标；缺省表示新建自定义外部编码助手。 */
  readonly initialProvider?: CustomAcpProviderSummary__Output | null;
  /** 保存成功后的回调（用于刷新配置与助手清单）。 */
  readonly onSaved: () => void;
}

interface EnvEntryRow {
  readonly id: string;
  readonly key: string;
  readonly value: string;
}

/** 与服务端 `VerdorDaemon` 一致的自定义助手唯一标识正则（1–48 位，允许小写字母、数字、下划线与连字符）。 */
export const CUSTOM_ACP_SLUG_PATTERN = /^[a-z0-9][a-z0-9_-]{0,47}$/;

/** 将参数数组格式化为逐行文本（每行一个参数，完整保留参数内部空格）。 */
export function formatCustomAcpArgsLines(args: readonly string[] | undefined): string {
  return (args ?? []).join('\n');
}

/** 将逐行文本解析为参数数组（仅按换行切分，忽略空白行，完整保留含空格的单个参数）。 */
export function parseCustomAcpArgsLines(raw: string): string[] {
  return raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
}

/**
 * `[Renderer]` 新增或编辑自定义外部编码助手表单弹窗。
 */
export const CustomAcpProviderDialog: React.FC<CustomAcpProviderDialogProps> = ({
  open,
  onOpenChange,
  initialProvider,
  onSaved,
}) => {
  const { t } = useAppTranslation('settings');
  const pushToast = useUiStore((s) => s.pushToast);
  const isEditing = Boolean(initialProvider?.slug);

  const [displayName, setDisplayName] = React.useState('');
  const [slug, setSlug] = React.useState('');
  const [command, setCommand] = React.useState('');
  const [argsText, setArgsText] = React.useState('');
  const [allowMultiplexing, setAllowMultiplexing] = React.useState(false);
  const [existingEnvKeys, setExistingEnvKeys] = React.useState<string[]>([]);
  const [unsetEnvKeys, setUnsetEnvKeys] = React.useState<string[]>([]);
  const [newEnvRows, setNewEnvRows] = React.useState<EnvEntryRow[]>([]);
  const [saving, setSaving] = React.useState(false);
  const [errorText, setErrorText] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setDisplayName(initialProvider?.displayName ?? '');
    setSlug(initialProvider?.slug ?? '');
    setCommand(initialProvider?.command ?? '');
    setArgsText(formatCustomAcpArgsLines(initialProvider?.args));
    setAllowMultiplexing(Boolean(initialProvider?.allowMultiplexing));
    setExistingEnvKeys([...(initialProvider?.envKeys ?? [])]);
    setUnsetEnvKeys([]);
    setNewEnvRows([]);
    setErrorText(null);
    setSaving(false);
  }, [initialProvider, open]);

  const handleAddEnvRow = React.useCallback(() => {
    setNewEnvRows((prev) => [
      ...prev,
      { id: `env-${Date.now()}-${prev.length}`, key: '', value: '' },
    ]);
  }, []);

  const handleRemoveExistingEnvKey = React.useCallback((key: string) => {
    setExistingEnvKeys((prev) => prev.filter((item) => item !== key));
    setUnsetEnvKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
  }, []);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (saving) return;

      const cleanSlug = slug.trim().toLowerCase();
      const cleanName = displayName.trim();
      const cleanCommand = command.trim();

      if (!cleanName) {
        setErrorText(t('components.customAcp.errorNeedName'));
        return;
      }
      if (!CUSTOM_ACP_SLUG_PATTERN.test(cleanSlug)) {
        setErrorText(t('components.customAcp.errorInvalidSlug'));
        return;
      }
      if (!cleanCommand) {
        setErrorText(t('components.customAcp.errorNeedCommand'));
        return;
      }

      const envMap: Record<string, string> = {};
      for (const row of newEnvRows) {
        const k = row.key.trim();
        if (!k) continue;
        envMap[k] = row.value;
      }

      setSaving(true);
      setErrorText(null);
      try {
        await getSettingsScopedClient().upsertCustomAcpProvider({
          slug: cleanSlug,
          displayName: cleanName,
          command: cleanCommand,
          args: parseCustomAcpArgsLines(argsText),
          env: envMap,
          unsetEnvKeys,
          allowMultiplexing,
          enabled: initialProvider?.enabled ?? true,
        });
        pushToast(
          isEditing
            ? t('components.customAcp.toastUpdated', { name: cleanName })
            : t('components.customAcp.toastAdded', { name: cleanName }),
        );
        onOpenChange(false);
        onSaved();
      } catch (err) {
        setErrorText(err instanceof Error ? err.message : String(err));
      } finally {
        setSaving(false);
      }
    },
    [
      allowMultiplexing,
      argsText,
      command,
      displayName,
      initialProvider?.enabled,
      isEditing,
      newEnvRows,
      onOpenChange,
      onSaved,
      pushToast,
      saving,
      slug,
      t,
      unsetEnvKeys,
    ],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-slot="custom-acp-provider-dialog" className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {isEditing
              ? t('components.customAcp.editTitle')
              : t('components.customAcp.createTitle')}
          </DialogTitle>
          <DialogDescription>{t('components.customAcp.description')}</DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
          {errorText ? (
            <div
              role="alert"
              className="rounded-lg border border-destructive/35 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
            >
              <ErrorMessage error={errorText} />
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-[12px] font-medium text-foreground">
                {t('components.customAcp.displayNameLabel')}
              </span>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder={t('components.customAcp.displayNamePlaceholder')}
                className="flex h-8 w-full rounded-md border border-input bg-background px-2.5 text-[12.5px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[12px] font-medium text-foreground">
                {t('components.customAcp.slugLabel')}
              </span>
              <input
                type="text"
                value={slug}
                disabled={isEditing}
                onChange={(e) =>
                  setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 48))
                }
                maxLength={48}
                placeholder={t('components.customAcp.slugPlaceholder')}
                className="flex h-8 w-full rounded-md border border-input bg-background px-2.5 font-mono text-[12px] text-foreground select-text disabled:opacity-60 focus:outline-none focus:ring-1 focus:ring-primary/40"
              />
              {slug.trim() ? (
                <span className="block font-mono text-[10.5px] text-muted-foreground">
                  {t('components.customAcp.slugPreview', { slug: slug.trim() })}
                </span>
              ) : null}
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[12px] font-medium text-foreground">
              {t('components.customAcp.commandLabel')}
            </span>
            <input
              type="text"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder={t('components.customAcp.commandPlaceholder')}
              className="flex h-8 w-full rounded-md border border-input bg-background px-2.5 font-mono text-[12px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[12px] font-medium text-foreground">
              {t('components.customAcp.argsLabel')}
            </span>
            <textarea
              rows={3}
              data-slot="custom-provider-args-input"
              value={argsText}
              onChange={(e) => setArgsText(e.target.value)}
              placeholder={t('components.customAcp.argsPlaceholder')}
              className="flex min-h-[72px] w-full resize-y rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-[12px] leading-relaxed text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
            />
          </label>

          {/* 环境变量键值（已存键名脱敏展示 + 新增/覆盖行） */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-foreground">
                {t('components.customAcp.envLabel')}
              </span>
              <Button type="button" variant="outline" size="sm" onClick={handleAddEnvRow}>
                <Plus className="size-3.5" strokeWidth={1.75} />
                {t('components.customAcp.addEnvButton')}
              </Button>
            </div>

            {existingEnvKeys.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {existingEnvKeys.map((key) => (
                  <span
                    key={key}
                    data-slot="custom-provider-existing-env-key"
                    className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/60 px-2 py-0.5 font-mono text-[11px] text-foreground"
                  >
                    <span>{key}</span>
                    <span className="text-muted-foreground">=••••</span>
                    <button
                      type="button"
                      aria-label={t('components.customAcp.removeEnvAria', { key })}
                      onClick={() => handleRemoveExistingEnvKey(key)}
                      className="text-muted-foreground hover:text-destructive cursor-pointer"
                    >
                      <X className="size-3" strokeWidth={1.75} />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}

            {newEnvRows.length > 0 ? (
              <div className="space-y-1.5">
                {newEnvRows.map((row) => (
                  <div key={row.id} className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={row.key}
                      onChange={(e) => {
                        const nextKey = e.target.value;
                        setNewEnvRows((prev) =>
                          prev.map((item) =>
                            item.id === row.id ? { ...item, key: nextKey } : item,
                          ),
                        );
                      }}
                      placeholder="KEY_NAME"
                      className="h-8 w-2/5 rounded-md border border-input bg-background px-2 font-mono text-[11.5px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                    />
                    <input
                      type="password"
                      value={row.value}
                      onChange={(e) => {
                        const nextValue = e.target.value;
                        setNewEnvRows((prev) =>
                          prev.map((item) =>
                            item.id === row.id ? { ...item, value: nextValue } : item,
                          ),
                        );
                      }}
                      placeholder={t('components.customAcp.envValuePlaceholder')}
                      className="h-8 flex-1 rounded-md border border-input bg-background px-2 font-mono text-[11.5px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t('components.customAcp.deleteRowAria')}
                      onClick={() =>
                        setNewEnvRows((prev) => prev.filter((item) => item.id !== row.id))
                      }
                    >
                      <Trash2 className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                    </Button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <label className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-3 py-2.5 cursor-pointer">
            <div>
              <div className="text-[12.5px] font-medium text-foreground">
                {t('components.customAcp.multiplexingTitle')}
              </div>
              <div className="text-[11.5px] text-muted-foreground">
                {t('components.customAcp.multiplexingDesc')}
              </div>
            </div>
            <SettingsCheckbox
              variant="switch"
              checked={allowMultiplexing}
              onChange={(e) => setAllowMultiplexing(e.target.checked)}
            />
          </label>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              {t('components.customAcp.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={saving}>
              {saving
                ? t('components.customAcp.saving')
                : isEditing
                  ? t('components.customAcp.saveChanges')
                  : t('components.customAcp.addProvider')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
CustomAcpProviderDialog.displayName = 'CustomAcpProviderDialog';
