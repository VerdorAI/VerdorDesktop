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
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import {
  classifyPermissionTone,
  describePermissionMode,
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
  /** 追加至触发胶囊的类名。 */
  className?: string;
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
  className,
}) => {
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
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
    setBusy(false);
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
    [configOptions],
  );
  const choices = modeOpt.choices ?? [];
  const activeChoice = choices.find((c) => c.value === modeOpt.currentValue);
  const activeLabel = activeChoice?.label || modeOpt.currentValue || '按需确认';
  const activeTone = classifyPermissionTone(
    activeChoice?.value ?? modeOpt.currentValue,
    activeChoice?.label,
  );
  const activeHint = describePermissionMode(
    activeChoice?.value ?? modeOpt.currentValue,
    activeChoice?.label,
  );
  const popSide = mode === 'welcome' ? 'bottom' : 'top';

  const handleSelectMode = React.useCallback(
    async (nextValue: string) => {
      if (disabled || !onChangeOption) return;
      if (modeOpt.currentValue === nextValue) {
        setOpen(false);
        return;
      }

      const targetSessionKey = activeSessionKeyRef.current;
      const gen = ++requestGenRef.current;
      setBusy(true);
      setErrorText(null);

      try {
        await onChangeOption({
          providerId,
          optionId: modeOpt.id,
          category: 'mode',
          value: nextValue,
        });
        if (
          mountedRef.current &&
          activeSessionKeyRef.current === targetSessionKey &&
          requestGenRef.current === gen
        ) {
          setOpen(false);
        }
      } catch (err) {
        if (
          !mountedRef.current ||
          activeSessionKeyRef.current !== targetSessionKey ||
          requestGenRef.current !== gen
        ) {
          return;
        }
        setErrorText(err instanceof Error ? err.message : '切换执行权限失败');
      } finally {
        if (
          mountedRef.current &&
          activeSessionKeyRef.current === targetSessionKey &&
          requestGenRef.current === gen
        ) {
          setBusy(false);
        }
      }
    },
    [disabled, modeOpt.currentValue, modeOpt.id, onChangeOption, providerId],
  );

  if (choices.length === 0) {
    return null;
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        type="button"
        disabled={disabled || busy}
        data-slot="composer-permission-trigger"
        data-permission-mode={modeOpt.currentValue || 'default'}
        data-permission-tone={activeTone}
        aria-label={`执行权限：${activeLabel}`}
        title={activeHint ?? `执行权限：${activeLabel}`}
        className={cn(
          'inline-flex h-7 max-w-[148px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-2 text-[11.5px] tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-45',
          activeTone === 'yolo'
            ? 'border-amber-soft bg-amber-soft font-medium text-foreground hover:opacity-90'
            : 'border-border/80 bg-muted/40 text-foreground/85 hover:bg-accent hover:text-foreground',
          open && activeTone !== 'yolo' && 'border-primary/45 bg-accent text-foreground',
          className,
        )}
      >
        {busy ? (
          <Loader2 className="size-3.5 shrink-0 spin-slow text-primary" strokeWidth={1.85} />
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
            className="composer-baseui-popup popover-glass w-[min(292px,calc(100vw-24px))] rounded-xl border border-[var(--popover-border)] p-1.5 text-[12px] text-popover-foreground outline-none"
          >
            <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
              执行权限
            </div>

            {errorText ? (
              <div
                role="alert"
                className="mx-1 mb-1 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive"
              >
                {errorText}
              </div>
            ) : null}

            <div role="radiogroup" aria-label="执行权限模式" className="space-y-0.5">
              {choices.map((choice) => {
                const selected = modeOpt.currentValue === choice.value;
                const choiceTone = classifyPermissionTone(choice.value, choice.label);
                const hint =
                  choice.meta || describePermissionMode(choice.value, choice.label);
                return (
                  <button
                    key={choice.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={busy}
                    data-slot="permission-mode-btn"
                    data-mode-value={choice.value}
                    onClick={() => void handleSelectMode(choice.value)}
                    className={cn(
                      'flex w-full items-start justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left tx-fast cursor-pointer disabled:opacity-60',
                      selected
                        ? choiceTone === 'yolo'
                          ? 'bg-amber-soft text-foreground ring-1 border-amber-soft'
                          : 'bg-primary/12 text-foreground ring-1 ring-primary/30'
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
                          {choice.label}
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
