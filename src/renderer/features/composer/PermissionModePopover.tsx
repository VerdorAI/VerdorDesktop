import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import {
  Check,
  ChevronDown,
  Compass,
  Loader2,
  Shield,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { getActiveRendererLocale } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import {
  classifyPermissionTone,
  describePermissionMode,
  isYoloPermissionModeValue,
  resolvePermissionModeOption,
  type PartialSessionConfigPatch,
  type PermissionModeTone,
  type SessionConfigOption,
} from './providerCatalog';

// ==============================
// 导出独立执行权限切换胶囊属性契约
// ==============================

/**
 * {@link PermissionModePopover} 组件的输入属性。
 */
export interface PermissionModePopoverProps {
  /** 当前所处模式：欢迎态向下附着、对话态向上附着。 */
  mode: 'welcome' | 'chat';
  /** 当前会话 ID（欢迎态为 `null`；用于 `incidents/0008` 切会话脏回包守卫）。 */
  sessionId?: string | null;
  /** 当前活跃具名 Provider ID。 */
  providerId: string;
  /** 当前生效配置项集合（用于提取权限模式选项，缺失时自动回退为标准二元选项）。 */
  configOptions: readonly SessionConfigOption[];
  /** 单项局部配置更新回调（遵循 `incidents/0008`）。 */
  onChangeOption?: (patch: PartialSessionConfigPatch) => Promise<void> | void;
  /** 是否禁用交互。 */
  disabled?: boolean;
  /** 后台是否正在异步重启引擎以应用权限切换（非阻塞展示轻微加载态）。 */
  reopening?: boolean;
  /** 渲染形态：默认弹出胶囊（`'popover'`）或内联分段速切（`'segmented'`）。 */
  variant?: 'popover' | 'segmented';
  /** 追加至触发胶囊的类名。 */
  className?: string;
}

function formatCompactPermissionLabel(
  t: (key: string) => string,
  value?: string,
  label?: string,
): string {
  switch (classifyPermissionTone(value, label)) {
    case 'yolo':
      return t('permission.compactYolo');
    case 'auto':
      return t('permission.compactAuto');
    case 'plan':
      return t('permission.compactPlan');
    default:
      return t('permission.compactDefault');
  }
}

const ASCII_ONLY_TEXT_RE = /^[\x20-\x7e]+$/;
const YOLO_LABEL_TOKEN_RE = /\(yolo\)|（yolo）|\byolo\b/i;

function localizePermissionLabel(
  t: (key: string) => string,
  value?: string,
  label?: string,
): string {
  const raw = (label ?? '').trim();
  const normalized = (value ?? '').trim().toLowerCase();
  const rawLower = raw.toLowerCase();
  if (isYoloPermissionModeValue(value) || YOLO_LABEL_TOKEN_RE.test(raw)) {
    return t('permission.labelYolo');
  }
  const isZh = getActiveRendererLocale().startsWith('zh');
  if (isZh && raw && !ASCII_ONLY_TEXT_RE.test(raw)) {
    return raw;
  }
  if (normalized === 'default' || rawLower === 'default') return t('permission.labelDefault');
  if (
    normalized === 'acceptedits' ||
    normalized === 'accept-edits' ||
    normalized === 'accept_edits' ||
    rawLower === 'accept edits'
  ) {
    return t('permission.labelAcceptEdits');
  }
  if (normalized === 'auto' || rawLower === 'auto') return t('permission.labelAuto');
  if (normalized === 'plan' || rawLower === 'plan') return t('permission.labelPlan');
  if (classifyPermissionTone(value, label) === 'yolo') return t('permission.labelYolo');
  return raw || value || t('permission.labelFallback');
}

function localizePermissionHint(value?: string, label?: string, meta?: string): string | null {
  const rawMeta = (meta ?? '').trim();
  const isZh = getActiveRendererLocale().startsWith('zh');
  if (isZh && rawMeta && !ASCII_ONLY_TEXT_RE.test(rawMeta)) {
    return rawMeta;
  }
  return describePermissionMode(value, label) ?? (rawMeta || null);
}

// ==============================
// 私有权限图标映射辅助
// ==============================

function PermissionToneIcon({
  tone,
  className,
}: {
  tone: PermissionModeTone;
  className?: string;
}) {
  switch (tone) {
    case 'yolo':
      return <Zap className={cn('size-3.5 shrink-0 text-amber', className)} strokeWidth={1.85} />;
    case 'auto':
      return (
        <ShieldCheck
          className={cn('size-3.5 shrink-0 text-primary', className)}
          strokeWidth={1.85}
        />
      );
    case 'plan':
      return (
        <Compass
          className={cn('size-3.5 shrink-0 text-lapis', className)}
          strokeWidth={1.85}
        />
      );
    default:
      return (
        <Shield
          className={cn('size-3.5 shrink-0 text-muted-foreground', className)}
          strokeWidth={1.85}
        />
      );
  }
}

// ==============================
// 导出左下角执行权限切换胶囊组件
// ==============================

/**
 * `[Renderer]` 紧邻输入舱左下角 `+` 按钮放置的执行权限切换胶囊（`@base-ui/react/popover`）。
 *
 * @remarks
 * - 从原 {@link ModelConfigPopover} 底栏拆出，直接位于 `+` 聚合入口右侧，降低高频切权限的操作深度；
 * - 严守 `incidents/0008`：每次点击仅提交 `category: 'mode'` 单项 Patch，并做会话键与单调代次双重防串台守卫。
 */
export const PermissionModePopover: React.FC<PermissionModePopoverProps> = ({
  mode,
  sessionId = null,
  providerId,
  configOptions,
  onChangeOption,
  disabled = false,
  reopening = false,
  variant = 'popover',
  className,
}) => {
  const { t, locale } = useAppTranslation('composer');
  const [open, setOpen] = React.useState(false);
  const [switching, setSwitching] = React.useState(false);
  const [pendingValue, setPendingValue] = React.useState<string | null>(null);
  const [errorText, setErrorText] = React.useState<string | null>(null);

  const sessionKey = `${sessionId ?? '__draft__'}::${providerId}`;
  const activeSessionKeyRef = React.useRef(sessionKey);
  const requestGenRef = React.useRef(0);
  const mountedRef = React.useRef(true);

  if (activeSessionKeyRef.current !== sessionKey) {
    activeSessionKeyRef.current = sessionKey;
    requestGenRef.current += 1;
  }

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  React.useEffect(() => {
    activeSessionKeyRef.current = sessionKey;
    requestGenRef.current += 1;
    setSwitching(false);
    setPendingValue(null);
    setErrorText(null);
  }, [sessionKey]);

  React.useEffect(() => {
    if (!open) return;
    useUiStore.getState().setPopoverOpen(true);
    return () => {
      useUiStore.getState().setPopoverOpen(false);
    };
  }, [open]);

  const modeOpt = React.useMemo(
    () => resolvePermissionModeOption(configOptions),
    [configOptions, locale],
  );
  const choices = modeOpt.choices ?? [];
  const effectiveValue = pendingValue ?? modeOpt.currentValue;
  const activeChoice = choices.find((c) => c.value === effectiveValue);
  const activeLabel = localizePermissionLabel(
    t,
    activeChoice?.value ?? effectiveValue,
    activeChoice?.label,
  );
  const activeTone = classifyPermissionTone(
    activeChoice?.value ?? effectiveValue,
    activeChoice?.label,
  );
  const activeHint = localizePermissionHint(
    activeChoice?.value ?? effectiveValue,
    activeChoice?.label,
    activeChoice?.meta,
  );
  const showSpinner = switching || reopening;
  const popSide = mode === 'welcome' ? 'bottom' : 'top';

  const handleSelectMode = React.useCallback(
    (nextValue: string) => {
      if (disabled || !onChangeOption) return;
      if (effectiveValue === nextValue && !switching) {
        setOpen(false);
        return;
      }

      const targetSessionKey = activeSessionKeyRef.current;
      const gen = ++requestGenRef.current;

      // 异步非阻塞切换：立即收起弹窗并展示目标权限乐观态，避免底层引擎重启阻塞前端交互。
      setOpen(false);
      setPendingValue(nextValue);
      setSwitching(true);
      setErrorText(null);

      void Promise.resolve()
        .then(() =>
          onChangeOption({
            providerId,
            optionId: modeOpt.id,
            category: 'mode',
            value: nextValue,
          }),
        )
        .catch((err) => {
          if (
            !mountedRef.current ||
            activeSessionKeyRef.current !== targetSessionKey ||
            requestGenRef.current !== gen
          ) {
            return;
          }
          const msg = err instanceof Error ? err.message : t('permission.switchFailed');
          setErrorText(msg);
          useUiStore.getState().pushToast(msg, 'error');
        })
        .finally(() => {
          if (
            mountedRef.current &&
            activeSessionKeyRef.current === targetSessionKey &&
            requestGenRef.current === gen
          ) {
            setSwitching(false);
            setPendingValue(null);
          }
        });
    },
    [disabled, effectiveValue, modeOpt.id, onChangeOption, providerId, switching, t],
  );

  if (choices.length === 0) {
    return null;
  }

  if (variant === 'segmented' && choices.length <= 4) {
    return (
      <SegmentedControl
        role="radiogroup"
        tone="bordered"
        size="xs"
        ariaLabel={t('permission.segmentedAriaLabel')}
        dataSlot="composer-permission-segmented"
        value={effectiveValue}
        disabled={disabled}
        onChange={handleSelectMode}
        dataAttributes={{
          'data-permission-mode': effectiveValue || 'default',
          'data-permission-tone': activeTone,
          'data-switching': showSpinner ? 'true' : 'false',
        }}
        className={cn('h-7 gap-0.5 rounded-md bg-muted/45 text-[11px]', className)}
        itemClassName="h-full min-h-0 gap-1 rounded-md px-2 py-0"
        activeIndicatorClassName={
          activeTone === 'yolo'
            ? 'bg-amber-soft shadow-xs ring-0'
            : 'bg-card shadow-xs ring-1 ring-border/60'
        }
        activeTextClassName="font-semibold text-foreground"
        options={choices.map((choice) => {
          const selected = effectiveValue === choice.value;
          const hint = localizePermissionHint(choice.value, choice.label, choice.meta);
          const shortLabel = formatCompactPermissionLabel(t, choice.value, choice.label);
          return {
            value: choice.value,
            dataSlot: 'permission-mode-btn',
            dataAttributes: { 'data-mode-value': choice.value },
            title:
              showSpinner && selected
                ? t('permission.switchingTitle', { label: shortLabel })
                : hint ?? localizePermissionLabel(t, choice.value, choice.label),
            label: (
              <>
                {showSpinner && selected ? (
                  <Loader2 className="size-3 shrink-0 spin-slow text-primary" strokeWidth={1.85} />
                ) : null}
                <span>{shortLabel}</span>
              </>
            ),
          };
        })}
      />
    );
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        type="button"
        disabled={disabled}
        data-slot="composer-permission-trigger"
        data-permission-mode={effectiveValue || 'default'}
        data-permission-tone={activeTone}
        data-switching={showSpinner ? 'true' : 'false'}
        aria-label={t('permission.triggerAriaLabel', { label: activeLabel })}
        title={
          showSpinner
            ? t('permission.switchingTitle', { label: activeLabel })
            : activeHint ?? t('permission.triggerAriaLabel', { label: activeLabel })
        }
        className={cn(
          'inline-flex h-7 max-w-[148px] items-center gap-1.5 whitespace-nowrap rounded-md border px-2 text-[11.5px] tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-45',
          activeTone === 'yolo'
            ? 'border-amber-soft bg-amber-soft font-medium text-foreground hover:opacity-90'
            : 'border-border/80 bg-muted/40 text-foreground/85 hover:bg-accent hover:text-foreground',
          open && activeTone !== 'yolo' && 'border-primary/45 bg-accent text-foreground',
          className,
        )}
      >
        {showSpinner ? (
          <Loader2
            className={cn(
              'size-3.5 shrink-0 spin-slow',
              activeTone === 'yolo' ? 'text-amber' : 'text-primary',
            )}
            strokeWidth={1.85}
          />
        ) : (
          <PermissionToneIcon tone={activeTone} />
        )}
        <span className="truncate">{activeLabel}</span>
        <ChevronDown className="size-3 shrink-0 opacity-60" strokeWidth={1.75} />
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Positioner
          side={popSide}
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className="z-[var(--z-popover)]"
        >
          <Popover.Popup
            data-slot="composer-permission-popover"
            className="composer-baseui-popup popover-glass w-[min(292px,calc(100vw-24px))] rounded-xl border border-[var(--popover-border)] p-1.5 text-[12px] text-popover-foreground outline-none select-none"
          >
            <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
              {t('permission.popoverTitle')}
            </div>

            {errorText ? (
              <div
                role="alert"
                className="mx-1 mb-1 rounded-lg bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive"
              >
                <ErrorMessage error={errorText} action={t('permission.switchFailed')} />
              </div>
            ) : null}

            <div role="radiogroup" aria-label={t('permission.modeRadioGroupAriaLabel')} className="space-y-0.5">
              {choices.map((choice) => {
                const selected = effectiveValue === choice.value;
                const choiceTone = classifyPermissionTone(choice.value, choice.label);
                const displayLabel = localizePermissionLabel(t, choice.value, choice.label);
                const hint = localizePermissionHint(choice.value, choice.label, choice.meta);
                return (
                  <button
                    key={choice.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={disabled}
                    data-slot="permission-mode-btn"
                    data-mode-value={choice.value}
                    onClick={() => handleSelectMode(choice.value)}
                    className={cn(
                      'flex w-full items-start justify-between gap-2 rounded-md px-2.5 py-1.5 text-left tx-fast cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/45 disabled:opacity-60',
                      selected
                        ? choiceTone === 'yolo'
                          ? 'bg-amber-soft text-foreground'
                          : 'bg-primary/10 text-foreground'
                        : 'text-foreground/90 hover:bg-accent/70',
                    )}
                  >
                    <span className="flex min-w-0 items-start gap-2">
                      <PermissionToneIcon tone={choiceTone} className="mt-0.5" />
                      <span className="min-w-0">
                        <span
                          className={cn(
                            'block truncate text-[12px] leading-snug',
                            selected ? 'font-semibold text-foreground' : 'font-medium',
                          )}
                        >
                          {displayLabel}
                        </span>
                        {hint ? (
                          <span className="mt-0.5 block text-[10.5px] leading-snug text-muted-foreground">
                            {hint}
                          </span>
                        ) : null}
                      </span>
                    </span>
                    <span className="mt-0.5 shrink-0">
                      {selected ? (
                        <Check
                          className={cn(
                            'size-3.5',
                            choiceTone === 'yolo' ? 'text-amber' : 'text-primary',
                          )}
                          strokeWidth={2.25}
                        />
                      ) : (
                        <span className="block size-3.5" aria-hidden="true" />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
};
PermissionModePopover.displayName = 'PermissionModePopover';
