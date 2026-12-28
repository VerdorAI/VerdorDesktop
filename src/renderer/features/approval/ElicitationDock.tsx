/**
 * `[Renderer]` ACP `CreateElicitation` 表单与防钓鱼主机名高亮 URL 问询停靠卡模块（对应 `design/0019 §5.3`、`incidents/0004`）。
 */

import * as React from 'react';
import {
  AlertTriangle,
  ExternalLink,
  FileText,
  Link2,
  ShieldAlert,
} from 'lucide-react';
import type { PendingApproval__Output } from '@shared/types/index';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { openExternalBrowserUrl } from './AuthGuideCard';

// ==============================
// 导出 ACP Elicitation 类型与主机名解析器
// ==============================

/**
 * 判断一条待审批项是否属于 ACP Elicitation（表单/外链问询），而非普通工具审批或 AskUserQuestion。
 */
export function isElicitationApproval(
  approval: Pick<PendingApproval__Output, 'interactionKind' | 'elicitationId' | 'elicitationUrl'>,
): boolean {
  const kind = (approval.interactionKind || '').trim().toLowerCase();
  return (
    kind === 'elicitation_form' ||
    kind === 'elicitation_url' ||
    Boolean((approval.elicitationId || '').trim()) ||
    Boolean((approval.elicitationUrl || '').trim())
  );
}

/** Elicitation 阻塞问询的标准化三态用户裁决动作。 */
export type ElicitationDecision = 'accept' | 'decline' | 'cancel';

/**
 * ACP `Form` Elicitation JSON Schema 单个受限字段描述符。
 */
export interface ElicitationFormFieldSchema {
  /** 字段键名（作为提交表单 JSON 的属性名）。 */
  readonly name: string;
  /** 面向人类展示的字段标签；缺省回退 `name`。 */
  readonly title?: string;
  /** 字段补充说明文本。 */
  readonly description?: string;
  /** 字段值类型：文本、布尔开关或有限枚举下拉。 */
  readonly type: 'string' | 'boolean' | 'enum';
  /** 当 `type === 'enum'` 时的可选取值列表。 */
  readonly options?: readonly (string | { readonly value: string; readonly label?: string })[];
  /** 是否必填（仅文本/枚举字段校验非空）。 */
  readonly required?: boolean;
  /** 可选默认值。 */
  readonly defaultValue?: string | boolean;
  /** 可选输入框占位提示文案。 */
  readonly placeholder?: string;
}

/** 结构化表单问询请求（`Form` 模式）。 */
export interface ElicitationFormRequest {
  readonly kind: 'form';
  readonly elicitationId: string;
  readonly providerName?: string;
  readonly title: string;
  readonly description?: string;
  readonly fields: readonly ElicitationFormFieldSchema[];
}

/** 外部链接授权问询请求（`Url` 模式）。 */
export interface ElicitationUrlRequest {
  readonly kind: 'url';
  readonly elicitationId: string;
  readonly providerName?: string;
  readonly title: string;
  readonly description?: string;
  readonly url: string;
}

/** 未知扩展模式的安全降级描述符（仅允许取消，严禁强行渲染或自动外跳）。 */
export interface ElicitationUnknownRequest {
  readonly kind: 'unknown';
  readonly elicitationId: string;
  readonly providerName?: string;
  readonly title?: string;
  readonly rawKind?: string;
}

/** 统一 ACP `CreateElicitation` 问询请求联合类型。 */
export type ElicitationRequest =
  | ElicitationFormRequest
  | ElicitationUrlRequest
  | ElicitationUnknownRequest;

/** 用户对问询卡提交的结构化响应载荷。 */
export interface ElicitationResponsePayload {
  readonly elicitationId: string;
  readonly decision: ElicitationDecision;
  readonly values?: Record<string, string | boolean>;
}

/**
 * {@link ElicitationDock} 组件属性。
 */
export interface ElicitationDockProps {
  /** 待处理问询队列；同一时段仅高亮聚焦最前沿 1 条并显示队列计数。 */
  readonly requests: readonly ElicitationRequest[];
  /** 提交裁决（`accept` / `decline` / `cancel`）的异步回调。 */
  readonly onRespond: (payload: ElicitationResponsePayload) => Promise<void> | void;
  /** 可选自定义系统默认浏览器打开回调（用于单测或主进程桥接）；省略时调用 {@link openExternalBrowserUrl}。 */
  readonly onOpenExternalUrl?: (url: string) => boolean | Promise<boolean> | void;
  /** 附加到停靠容器的样式类名。 */
  readonly className?: string;
}

/**
 * 解析 `Url` Elicitation 目标地址提取用于防钓鱼高亮的主机名与安全元数据。
 */
export interface ParsedElicitationHost {
  /** 解析出的规范主机名（含非默认端口）；非法 URL 时返回空串。 */
  readonly host: string;
  /** 协议名（如 `'https:'` / `'http:'`）。 */
  readonly protocol: string;
  /** 是否为 HTTPS 加密通道。 */
  readonly isHttps: boolean;
  /** 是否为允许外部浏览器打开的合法 HTTP(S) URL。 */
  readonly isValidHttp: boolean;
  /** 规范化后的完整 URL。 */
  readonly normalizedUrl: string;
}

/**
 * `[Renderer]` 严格解析并提取 `Url` Elicitation 的目标主机名，用于醒目防钓鱼展示（`design/0019 §5.3`）。
 *
 * @param rawUrl - 代理下发的授权或验证目标 URL
 * @returns 包含规范主机名与协议合法性判定的 {@link ParsedElicitationHost}
 */
export function extractElicitationDisplayHost(rawUrl: string): ParsedElicitationHost {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { host: '', protocol: '', isHttps: false, isValidHttp: false, normalizedUrl: '' };
  }
  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    const isValidHttp = protocol === 'https:' || protocol === 'http:';
    if (!isValidHttp) {
      return { host: '', protocol, isHttps: false, isValidHttp: false, normalizedUrl: '' };
    }
    return {
      host: parsed.host,
      protocol,
      isHttps: protocol === 'https:',
      isValidHttp: true,
      normalizedUrl: parsed.toString(),
    };
  } catch {
    return { host: '', protocol: '', isHttps: false, isValidHttp: false, normalizedUrl: '' };
  }
}

/**
 * `[Renderer]` 尝试通过外部浏览器打开 `Url` Elicitation 链接并返回是否成功拉起（M07 防误确认）。
 *
 * @remarks
 * 当外部打开器显式返回 `false` 或抛出异常时返回 `false`，调用方必须保持问询卡打开且严禁提交 `accept`。
 */
export async function tryOpenElicitationExternalUrl(
  url: string,
  onOpenExternalUrl?: (url: string) => boolean | Promise<boolean> | void,
): Promise<boolean> {
  if (onOpenExternalUrl) {
    try {
      const outcome = await onOpenExternalUrl(url);
      return outcome !== false;
    } catch {
      return false;
    }
  }
  return openExternalBrowserUrl(url);
}

// ==============================
// 私有表单初始值与选项归一化辅助
// ==============================

function buildInitialFormValues(
  request: ElicitationRequest | undefined,
): Record<string, string | boolean> {
  if (!request || request.kind !== 'form') return {};
  const init: Record<string, string | boolean> = {};
  for (const field of request.fields) {
    if (field.type === 'boolean') {
      init[field.name] = Boolean(field.defaultValue);
    } else if (field.type === 'enum') {
      if (typeof field.defaultValue === 'string') {
        init[field.name] = field.defaultValue;
      } else {
        const first = field.options?.[0];
        init[field.name] = typeof first === 'string' ? first : first?.value ?? '';
      }
    } else {
      init[field.name] = typeof field.defaultValue === 'string' ? field.defaultValue : '';
    }
  }
  return init;
}

function normalizeEnumOption(
  option: string | { readonly value: string; readonly label?: string },
): { readonly value: string; readonly label: string } {
  if (typeof option === 'string') {
    return { value: option, label: option };
  }
  return { value: option.value, label: option.label || option.value };
}

// ==============================
// 导出 ACP 交互式问询停靠卡组件
// ==============================

/**
 * `[Renderer]` 承接 ACP `CreateElicitation` 的结构化表单（`Form`）与外链授权（`Url`）阻塞停靠卡（`design/0019 §5.3`）。
 *
 * @remarks
 * - **聚焦单卡与排队计数**：同一时段仅展示队首 1 张待裁决问询卡并显示 `1/N` 队列计数；
 * - **URL 防钓鱼主机名高亮**：强制解析并加粗等宽高亮目标主机名，默认经系统默认浏览器打开；
 * - **First-Decision-Wins 150ms 收敛**：提交决策后防止重复提交并在 150ms 内柔和淡出（`off` 档瞬时收敛）；
 * - **Hook 顺序严格合规**：所有 React Hook 均置于任何早期 `return` 之前（遵循 `incidents/0004`）。
 */
export const ElicitationDock = React.memo(function ElicitationDock({
  requests,
  onRespond,
  onOpenExternalUrl,
  className,
}: ElicitationDockProps) {
  const { t } = useAppTranslation('chat');
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);

  const primary = requests[0];
  const primaryId = primary?.elicitationId ?? '';

  const [formValues, setFormValues] = React.useState<Record<string, string | boolean>>(() =>
    buildInitialFormValues(primary),
  );
  const [validationError, setValidationError] = React.useState<string | null>(null);
  const [urlOpenError, setUrlOpenError] = React.useState<string | null>(null);
  const [submittingId, setSubmittingId] = React.useState<string | null>(null);
  const [fadingOutId, setFadingOutId] = React.useState<string | null>(null);
  const fadeTimerRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    setFormValues(buildInitialFormValues(primary));
    setValidationError(null);
    setUrlOpenError(null);
  }, [primaryId, primary]);

  React.useEffect(() => {
    return () => {
      if (fadeTimerRef.current !== null) {
        window.clearTimeout(fadeTimerRef.current);
        fadeTimerRef.current = null;
      }
    };
  }, []);

  const parsedUrl = React.useMemo(
    () => (primary?.kind === 'url' ? extractElicitationDisplayHost(primary.url) : null),
    [primary],
  );

  const submitDecision = React.useCallback(
    async (decision: ElicitationDecision, values?: Record<string, string | boolean>) => {
      if (!primary || submittingId === primary.elicitationId) return;

      if (decision === 'accept' && primary.kind === 'form') {
        for (const field of primary.fields) {
          if (field.required && field.type !== 'boolean') {
            const val = String(values?.[field.name] ?? '').trim();
            if (!val) {
              setValidationError(
                t('approval.promptDock.requiredFieldError', { field: field.title || field.name }),
              );
              return;
            }
          }
        }
      }

      setValidationError(null);
      setSubmittingId(primary.elicitationId);

      const instant = resolvedMotionMode === 'off' || !isWindowVisible;
      if (!instant) {
        setFadingOutId(primary.elicitationId);
      }

      try {
        await onRespond({
          elicitationId: primary.elicitationId,
          decision,
          ...(values ? { values } : {}),
        });
      } finally {
        if (instant) {
          setSubmittingId(null);
          setFadingOutId(null);
        } else {
          if (fadeTimerRef.current !== null) {
            window.clearTimeout(fadeTimerRef.current);
          }
          fadeTimerRef.current = window.setTimeout(() => {
            setSubmittingId(null);
            setFadingOutId(null);
            fadeTimerRef.current = null;
          }, 150);
        }
      }
    },
    [primary, submittingId, resolvedMotionMode, isWindowVisible, onRespond, t],
  );

  const handleOpenUrlAndAccept = React.useCallback(async () => {
    if (!primary || primary.kind !== 'url' || !parsedUrl?.isValidHttp) return;
    setUrlOpenError(null);
    const opened = await tryOpenElicitationExternalUrl(
      parsedUrl.normalizedUrl,
      onOpenExternalUrl,
    );
    // M07：若外部浏览器未能成功打开，保持问询卡开启并提示用户，严禁无条件提交 accept
    if (!opened) {
      setUrlOpenError(t('approval.promptDock.browserOpenError'));
      return;
    }
    await submitDecision('accept');
  }, [primary, parsedUrl, onOpenExternalUrl, submitDecision, t]);

  if (!primary) {
    return null;
  }

  const isBusy = submittingId === primary.elicitationId;
  const isFading = fadingOutId === primary.elicitationId;
  const queueBadge = requests.length > 1 ? `1/${requests.length}` : null;

  return (
    <div
      role="region"
      aria-label={
        primary.title ||
        (primary.kind === 'url'
          ? t('approval.promptDock.urlTitle')
          : t('approval.promptDock.formTitle'))
      }
      data-slot="elicitation-dock"
      data-elicitation-kind={primary.kind}
      data-elicitation-id={primary.elicitationId}
      style={{ boxShadow: 'var(--shadow-float-composer)' }}
      className={cn(
        'space-y-3 rounded-xl border border-amber-soft bg-card p-4 text-foreground select-none transition-[opacity,transform] duration-150',
        isFading && 'pointer-events-none scale-[0.985] opacity-0',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-[13.5px] font-semibold text-foreground">
          <span
            aria-hidden="true"
            className="flex size-6 shrink-0 items-center justify-center rounded-md bg-amber-soft text-amber"
          >
            {primary.kind === 'form' ? (
              <FileText className="size-3.5" strokeWidth={1.75} />
            ) : primary.kind === 'url' ? (
              <Link2 className="size-3.5" strokeWidth={1.75} />
            ) : (
              <ShieldAlert className="size-3.5" strokeWidth={1.75} />
            )}
          </span>
          <span className="truncate">
            {primary.title ||
              (primary.kind === 'url'
                ? t('approval.promptDock.urlTitle')
                : primary.kind === 'form'
                  ? t('approval.promptDock.formTitle')
                  : t('approval.promptDock.unknownTitle'))}
          </span>
          <StatusMicroBadge tone="amber">
            {primary.kind === 'url'
              ? t('approval.promptDock.badgeVerifyHost')
              : primary.kind === 'form'
                ? t('approval.promptDock.badgeForm')
                : t('approval.promptDock.badgeBlocked')}
          </StatusMicroBadge>
          {queueBadge ? (
            <StatusMicroBadge tone="muted" data-slot="elicitation-queue-count" className="font-mono tabular">
              {queueBadge}
            </StatusMicroBadge>
          ) : null}
        </div>

        {primary.kind === 'url' && parsedUrl?.host ? (
          <span
            data-slot="elicitation-url-host"
            className="rounded border border-amber-soft bg-amber-soft px-2 py-0.5 font-mono text-[11.5px] font-semibold text-amber"
          >
            {parsedUrl.host}
          </span>
        ) : null}
      </div>

      {primary.kind === 'form' ? (
        <>
          {primary.description ? (
            <p className="text-[12px] leading-relaxed text-muted-foreground">{primary.description}</p>
          ) : null}

          <div className="grid grid-cols-1 gap-2.5 text-[12px] sm:grid-cols-2">
            {primary.fields.map((field) => {
              const labelText = field.title || field.name;
              if (field.type === 'boolean') {
                const checked = Boolean(formValues[field.name]);
                return (
                  <div
                    key={field.name}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border/80 bg-background/70 px-2.5 py-2 sm:col-span-2"
                  >
                    <div className="min-w-0">
                      <div className="text-[12px] font-medium text-foreground">{labelText}</div>
                      {field.description ? (
                        <div className="text-[11px] text-muted-foreground">{field.description}</div>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={checked}
                      aria-label={labelText}
                      data-elicitation-field={field.name}
                      disabled={isBusy}
                      onClick={() =>
                        setFormValues((prev) => ({ ...prev, [field.name]: !Boolean(prev[field.name]) }))
                      }
                      className={cn(
                        'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors cursor-pointer',
                        checked
                          ? 'border-primary bg-primary'
                          : 'border-border bg-muted',
                      )}
                    >
                      <span
                        className={cn(
                          'inline-block size-3.5 rounded-full bg-card shadow-xs transition-transform',
                          checked ? 'translate-x-4' : 'translate-x-0.5',
                        )}
                      />
                    </button>
                  </div>
                );
              }

              if (field.type === 'enum') {
                const options = (field.options ?? []).map(normalizeEnumOption);
                return (
                  <label key={field.name} className="space-y-1">
                    <span className="flex items-center gap-1 text-muted-foreground">
                      <span>{labelText}</span>
                      {field.required ? <span className="text-destructive">*</span> : null}
                    </span>
                    <select
                      data-elicitation-field={field.name}
                      disabled={isBusy}
                      value={String(formValues[field.name] ?? '')}
                      onChange={(e) =>
                        setFormValues((prev) => ({ ...prev, [field.name]: e.target.value }))
                      }
                      className="h-8 w-full rounded-md border border-border bg-background px-2 text-foreground focus:border-primary focus:outline-none"
                    >
                      {options.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              }

              return (
                <label key={field.name} className="space-y-1">
                  <span className="flex items-center gap-1 text-muted-foreground">
                    <span>{labelText}</span>
                    {field.required ? <span className="text-destructive">*</span> : null}
                  </span>
                  <input
                    type="text"
                    data-elicitation-field={field.name}
                    disabled={isBusy}
                    value={String(formValues[field.name] ?? '')}
                    placeholder={field.placeholder}
                    onChange={(e) =>
                      setFormValues((prev) => ({ ...prev, [field.name]: e.target.value }))
                    }
                    className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
                  />
                </label>
              );
            })}
          </div>

          {validationError ? (
            <div
              role="alert"
              data-slot="elicitation-validation-error"
              className="flex items-center gap-1.5 text-[11.5px] text-destructive"
            >
              <AlertTriangle className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span>{validationError}</span>
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              data-slot="elicitation-cancel"
              disabled={isBusy}
              onClick={() => void submitDecision('cancel')}
              className="h-7 rounded-md px-2.5 text-[12px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              {t('approval.promptDock.cancel')}
            </button>
            <button
              type="button"
              data-slot="elicitation-decline"
              disabled={isBusy}
              onClick={() => void submitDecision('decline')}
              className="h-7 rounded-md border border-border px-2.5 text-[12px] text-destructive tx-fast cursor-pointer hover:bg-destructive/10 disabled:opacity-50"
            >
              {t('approval.promptDock.decline')}
            </button>
            <button
              type="button"
              data-slot="elicitation-submit"
              disabled={isBusy}
              onClick={() => void submitDecision('accept', formValues)}
              className="h-7 rounded-md bg-primary px-3 text-[12px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:opacity-50"
            >
              {t('approval.promptDock.submit')}
            </button>
          </div>
        </>
      ) : primary.kind === 'url' ? (
        <>
          <p className="text-[12px] leading-relaxed text-muted-foreground">
            {primary.description || t('approval.promptDock.urlDefaultDesc')}
          </p>

          {parsedUrl?.isValidHttp ? (
            <div className="rounded-lg border border-border/75 bg-muted/40 px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground break-all">
              {parsedUrl.normalizedUrl}
            </div>
          ) : (
            <div
              role="alert"
              className="flex items-center gap-1.5 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-[11.5px] text-destructive"
            >
              <AlertTriangle className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span>{t('approval.promptDock.invalidUrlError')}</span>
            </div>
          )}

          {urlOpenError ? (
            <div
              role="alert"
              data-slot="elicitation-url-error"
              className="flex items-center gap-1.5 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-[11.5px] text-destructive"
            >
              <AlertTriangle className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span>{urlOpenError}</span>
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              data-slot="elicitation-cancel"
              disabled={isBusy}
              onClick={() => void submitDecision('cancel')}
              className="h-7 rounded-md border border-border px-2.5 text-[12px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              {t('approval.promptDock.cancel')}
            </button>
            <button
              type="button"
              data-slot="elicitation-open-url"
              disabled={isBusy || !parsedUrl?.isValidHttp}
              onClick={() => void handleOpenUrlAndAccept()}
              className="inline-flex h-7 items-center gap-1.5 rounded-md bg-primary px-3 text-[12px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ExternalLink className="size-3.5" strokeWidth={1.75} />
              <span>{t('approval.promptDock.openBrowserAndContinue')}</span>
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="text-[12px] leading-relaxed text-muted-foreground">
            {t('approval.promptDock.unsupportedDesc')}
          </p>
          <div className="flex items-center justify-end">
            <button
              type="button"
              data-slot="elicitation-cancel"
              disabled={isBusy}
              onClick={() => void submitDecision('cancel')}
              className="h-7 rounded-md border border-border px-2.5 text-[12px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              {t('approval.promptDock.cancel')}
            </button>
          </div>
        </>
      )}
    </div>
  );
});
