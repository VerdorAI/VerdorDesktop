/**
 * `[Renderer]` 共用行内上下文上限快捷填配表单（`design/0069`）。
 *
 * @remarks
 * 复用于 Codex / Claude Code / Pi 单引擎详情页与 Bamboo `ProviderEditorPanel` 模型行：
 * 提供 `32K / 64K / 128K / 200K / 1M` 快捷档位与自定义数值输入，展开期间接入
 * {@link useSettingsInnerEscape} 保证按 `Escape` 仅收起行内表单而不误关外层设置大窗。
 */

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useSettingsInnerEscape } from '../SettingsModal';

// ==============================
// 常量与导出属性契约
// ==============================

/** 上下文长度行内编辑器的常用预设档位列表（32K / 64K / 128K / 200K / 1M Token，对应 `design/0069`）。 */
export const CONTEXT_WINDOW_PRESETS = [
  { label: '32K', value: 32_768 },
  { label: '64K', value: 65_536 },
  { label: '128K', value: 131_072 },
  { label: '200K', value: 200_000 },
  { label: '1M', value: 1_048_576 },
] as const;

const MIN_CONTEXT_WINDOW = 1024;
const MAX_CONTEXT_WINDOW = 100_000_000;

/** {@link InlineContextWindowEditor} 组件输入属性。 */
export interface InlineContextWindowEditorProps {
  /** 初始上下文上限（Token 数，0 或缺省时预填 131072）。 */
  readonly initialContextWindow?: number;
  /** 顶部轻提示说明（例如告知 Codex 随保存写回原生配置或其余保存至幽篁）。 */
  readonly saveModeHint: string;
  /** 确认按钮文案（例如 `'保存'` 或 `'应用到草稿'`）。 */
  readonly confirmLabel?: string;
  /** 是否显示「恢复自动」清除按钮。 */
  readonly canClear?: boolean;
  /** 是否处于保存中。 */
  readonly saving?: boolean;
  /** 确认保存合法正整数上限时的回调。 */
  readonly onConfirm: (contextWindow: number) => void | Promise<void>;
  /** 取消收起回调。 */
  readonly onCancel: () => void;
  /** 可选：点击「恢复自动」回调。 */
  readonly onClear?: () => void | Promise<void>;
}

/**
 * `[Renderer]` 模型行内展开的上下文长度快捷编辑卡片。
 */
export const InlineContextWindowEditor: React.FC<InlineContextWindowEditorProps> = ({
  initialContextWindow = 0,
  saveModeHint,
  confirmLabel,
  canClear = false,
  saving = false,
  onConfirm,
  onCancel,
  onClear,
}) => {
  const { t } = useAppTranslation('settings');
  const resolvedConfirmLabel = confirmLabel ?? t('components.contextWindow.defaultConfirm');
  const [draftValue, setDraftValue] = React.useState<string>(() =>
    initialContextWindow > 0 ? String(initialContextWindow) : '131072',
  );
  const [errorText, setErrorText] = React.useState<string | null>(null);

  useSettingsInnerEscape(true, onCancel);

  const parsedNum = Number(draftValue.trim());
  const isValid =
    Number.isFinite(parsedNum) &&
    Number.isInteger(parsedNum) &&
    parsedNum >= MIN_CONTEXT_WINDOW &&
    parsedNum <= MAX_CONTEXT_WINDOW;

  const handleSubmit = React.useCallback(() => {
    if (!isValid) {
      setErrorText(
        t('components.contextWindow.invalidRange', {
          min: MIN_CONTEXT_WINDOW,
          max: MAX_CONTEXT_WINDOW,
        }),
      );
      return;
    }
    setErrorText(null);
    void onConfirm(parsedNum);
  }, [isValid, onConfirm, parsedNum, t]);

  return (
    <div
      data-slot="inline-context-window-editor"
      className="mt-2.5 space-y-2.5 rounded-xl border border-border/80 bg-muted/40 p-3"
    >
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="space-y-1">
          <label className="block text-[11.5px] font-medium text-foreground">
            {t('components.contextWindow.label')}
          </label>
          <input
            type="number"
            min={MIN_CONTEXT_WINDOW}
            max={MAX_CONTEXT_WINDOW}
            step={1024}
            value={draftValue}
            disabled={saving}
            data-slot="inline-context-window-input"
            onChange={(e) => {
              setDraftValue(e.target.value);
              if (errorText) setErrorText(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSubmit();
              }
            }}
            className="h-8 w-full rounded-lg border border-input bg-background px-2.5 font-mono text-[12px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/40"
          />
        </div>
        <div className="space-y-1">
          <div className="text-[11.5px] font-medium text-foreground">
            {t('components.contextWindow.saveModeLabel')}
          </div>
          <div className="flex h-8 items-center rounded-lg border border-border/75 bg-background/60 px-2.5 text-[11.5px] text-muted-foreground">
            <span className="truncate">{saveModeHint}</span>
          </div>
        </div>
      </div>

      {errorText ? (
        <div role="alert" className="text-[11.5px] text-destructive">
          {errorText}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {CONTEXT_WINDOW_PRESETS.map((preset) => {
            const active = parsedNum === preset.value;
            return (
              <button
                key={preset.label}
                type="button"
                disabled={saving}
                data-slot={`context-preset-${preset.label}`}
                onClick={() => {
                  setDraftValue(String(preset.value));
                  setErrorText(null);
                }}
                className={cn(
                  'h-6 rounded-md border px-2 font-mono text-[11px] font-medium cursor-pointer tx-fast',
                  active
                    ? 'border-emphasis/50 bg-emphasis/12 text-emphasis'
                    : 'border-border bg-card text-muted-foreground hover:border-input hover:text-foreground',
                )}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          {canClear && onClear ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={saving}
              data-slot="inline-context-window-clear"
              className="h-7 px-2 text-[11.5px] text-destructive hover:text-destructive"
              onClick={() => void onClear()}
            >
              {t('components.contextWindow.clearAuto')}
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={saving}
            className="h-7 px-2 text-[11.5px]"
            onClick={onCancel}
          >
            {t('components.contextWindow.cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={saving || !isValid}
            data-slot="inline-context-window-confirm"
            className="h-7 px-2.5 text-[11.5px]"
            onClick={handleSubmit}
          >
            {resolvedConfirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
};
InlineContextWindowEditor.displayName = 'InlineContextWindowEditor';
