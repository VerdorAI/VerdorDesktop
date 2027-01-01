/**
 * `[Renderer]` 远端 Git 仓库临时克隆内联表单（支持欢迎草稿态加入与会话态实时克隆/进度/取消，`design/0105`）。
 *
 * @remarks
 * 严格遵循 `spec/0007`（零工程黑话）与 `spec/0008`（语义 Token、无头浮层融入、零 `transition-all`）：
 * - 当输入地址为明文非加密 `http://` 时，即时渲染醒目的琥珀色传输风险警示；
 * - 草稿态将规格写入 `useProjectStore.addDraftTempCloneSpec`，待发送首条消息时由服务端冷启动克隆；
 * - 会话态生成 `clientOperationId` + `AbortController` 调用 `attachTempCloneMount`，实时消费
 *   `tempCloneProgressByOpId[opId]` 并支持点击取消穿透中止在途克隆进程。
 */

import * as React from 'react';
import { AlertTriangle, Download, GitBranch, Globe, Loader2, X } from 'lucide-react';
import {
  deriveTempCloneAlias,
  isPlainHttpGitUrl,
  type TempCloneProgressNotice__Output,
  type TempCloneSpecInput,
} from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { useProjectStore } from '@/stores/project.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出组件属性与辅助函数
// ==============================

/**
 * {@link TempCloneInlineForm} 组件输入属性。
 */
export interface TempCloneInlineFormProps {
  /** 运行模式：`'session'` 立即克隆并关联当前对话；`'draft'` 加入待建对话草稿清单。 */
  readonly mode: 'session' | 'draft';
  /** 会话模式下的目标虚拟项目 ID。 */
  readonly projectId?: string;
  /** 可选目标设备节点 ID。 */
  readonly targetNodeId?: string;
  /** 可选初始远端仓库地址（主要用于预填或单测验证）。 */
  readonly initialUrl?: string;
  /** 可选初始分支、标签或提交引用。 */
  readonly initialRef?: string;
  /** 可选初始克隆完整度（`true` 为完整历史克隆，`false` 为快速浅克隆）。 */
  readonly initialFullClone?: boolean;
  /** 可选外部禁用开关。 */
  readonly disabled?: boolean;
  /** 成功完成临时克隆或加入草稿后的回调。 */
  readonly onCompleted?: () => void;
  /** 请求收起内联表单的回调。 */
  readonly onClose?: () => void;
  /** 可选附加根容器类名。 */
  readonly className?: string;
}

// ==============================
// 私有辅助函数
// ==============================

const KNOWN_PROGRESS_STAGES = new Set([
  'preparing',
  'cloning',
  'verifying',
  'completed',
  'cancelled',
  'failed',
]);

const PROGRESS_STAGE_ALIASES: Readonly<Record<string, string>> = {
  ready: 'completed',
  validating: 'preparing',
};

/**
 * 将服务端推送的临时克隆进度阶段名规范化为 `projects:tempClone.stages.*` 键名。
 */
export function resolveTempCloneProgressStageKey(rawStage: string | null | undefined): string {
  const normalized = (rawStage ?? '').trim().toLowerCase();
  const mapped = PROGRESS_STAGE_ALIASES[normalized] ?? normalized;
  return KNOWN_PROGRESS_STAGES.has(mapped) ? mapped : 'preparing';
}

function generateOperationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function isCancelledError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err instanceof Error && err.name === 'AbortError') return true;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /\b(?:CANCELLED|CANCELED|ABORTED)\b|user_cancelled|cancelled/i.test(msg);
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 融入挂载面板或欢迎卡底部的远端临时克隆内联表单。
 */
export const TempCloneInlineForm: React.FC<TempCloneInlineFormProps> = ({
  mode,
  projectId,
  targetNodeId,
  initialUrl = '',
  initialRef = '',
  initialFullClone = false,
  disabled = false,
  onCompleted,
  onClose,
  className,
}) => {
  const { t } = useAppTranslation('projects');
  const cleanNodeId = (targetNodeId ?? '').trim();

  const addDraftTempCloneSpec = useProjectStore((s) => s.addDraftTempCloneSpec);
  const attachTempCloneMount = useProjectStore((s) => s.attachTempCloneMount);
  const cancelTempCloneOperation = useProjectStore((s) => s.cancelTempCloneOperation);
  const clearTempCloneProgress = useProjectStore((s) => s.clearTempCloneProgress);
  const pushToast = useUiStore((s) => s.pushToast);

  const [url, setUrl] = React.useState(initialUrl);
  const [cloneRef, setCloneRef] = React.useState(initialRef);
  const [fullClone, setFullClone] = React.useState(initialFullClone);
  const [cloning, setCloning] = React.useState(false);
  const [cancelling, setCancelling] = React.useState(false);
  const [activeOpId, setActiveOpId] = React.useState<string | null>(null);
  const [errorText, setErrorText] = React.useState<string | null>(null);

  const abortRef = React.useRef<AbortController | null>(null);
  const urlInputRef = React.useRef<HTMLInputElement | null>(null);
  const mountedRef = React.useRef(true);

  React.useEffect(() => {
    mountedRef.current = true;
    urlInputRef.current?.focus({ preventScroll: true });
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const liveProgress: TempCloneProgressNotice__Output | undefined = useProjectStore((s) => {
    if (!activeOpId) return undefined;
    if (cleanNodeId && cleanNodeId !== s.activeNodeId) {
      return s.byNode[cleanNodeId]?.tempCloneProgressByOpId[activeOpId];
    }
    return s.tempCloneProgressByOpId[activeOpId];
  });

  const plainHttp = isPlainHttpGitUrl(url);
  const isBusy = disabled || cloning;

  const progressStageText = React.useMemo(() => {
    const stageKey = resolveTempCloneProgressStageKey(liveProgress?.stage);
    return t(`tempClone.stages.${stageKey}`);
  }, [liveProgress?.stage, t]);

  const progressPercent = React.useMemo(() => {
    const raw = liveProgress?.percent ?? 0;
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    return Math.min(100, Math.max(0, Math.round(raw)));
  }, [liveProgress?.percent]);

  const handleCancelClone = React.useCallback(async () => {
    const opId = activeOpId;
    if (!cloning || cancelling) return;
    setCancelling(true);
    try {
      abortRef.current?.abort();
    } catch {
      // 忽略中止器重复触发异常。
    }
    if (opId) {
      try {
        await cancelTempCloneOperation(opId, cleanNodeId || undefined);
      } catch {
        // 取消信号已随 AbortController 穿透，服务端若已结束则忽略二次取消误差。
      }
    }
  }, [activeOpId, cancelTempCloneOperation, cancelling, cleanNodeId, cloning]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isBusy) return;

    const trimmedUrl = url.trim();
    if (!trimmedUrl) {
      setErrorText(t('tempClone.urlRequiredError'));
      return;
    }

    const trimmedRef = cloneRef.trim();
    const spec: TempCloneSpecInput = {
      remoteUrl: trimmedUrl,
      ...(trimmedRef ? { cloneRef: trimmedRef } : {}),
      ...(fullClone ? { fullClone: true } : { depth: 1 }),
    };

    setErrorText(null);

    if (mode === 'draft') {
      addDraftTempCloneSpec(spec, undefined, cleanNodeId || undefined);
      setUrl('');
      setCloneRef('');
      setFullClone(false);
      onCompleted?.();
      onClose?.();
      return;
    }

    const pid = (projectId ?? '').trim();
    if (!pid) {
      setErrorText(t('tempClone.failedToast'));
      return;
    }

    const opId = generateOperationId();
    const controller = new AbortController();
    abortRef.current = controller;
    setActiveOpId(opId);
    setCloning(true);
    setCancelling(false);

    try {
      const res = await attachTempCloneMount(
        {
          projectId: pid,
          spec,
          clientOperationId: opId,
        },
        { signal: controller.signal },
        cleanNodeId || undefined,
      );
      if (!mountedRef.current) return;
      const displayName =
        res.mount?.mountAlias || deriveTempCloneAlias(spec) || t('tempClone.remoteTargetFallback');
      if (res.insecureTransport || isPlainHttpGitUrl(trimmedUrl)) {
        pushToast(t('tempClone.attachedInsecureToast', { name: displayName }), 'warning');
      } else {
        pushToast(t('tempClone.attachedToast', { name: displayName }));
      }
      setUrl('');
      setCloneRef('');
      setFullClone(false);
      onCompleted?.();
      onClose?.();
    } catch (err) {
      if (!mountedRef.current) return;
      if (controller.signal.aborted || isCancelledError(err)) {
        pushToast(t('tempClone.cancelledToast'));
        clearTempCloneProgress(opId, cleanNodeId || undefined);
      } else {
        setErrorText(presentError(err, t('tempClone.failedToast')).message);
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      if (mountedRef.current) {
        setCloning(false);
        setCancelling(false);
        setActiveOpId(null);
      }
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      data-slot="temp-clone-inline-form"
      data-mode={mode}
      className={cn(
        'space-y-2.5 rounded-lg border border-border/75 bg-muted/40 p-2.5 text-[12px] text-foreground select-none',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[12px] font-medium text-foreground">
            <Globe className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
            <span className="truncate">{t('tempClone.formTitle')}</span>
          </div>
          <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
            {t('tempClone.formDesc')}
          </p>
        </div>
        {onClose && !cloning ? (
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.cancel')}
            className="flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            <X className="size-3.5" strokeWidth={1.75} />
          </button>
        ) : null}
      </div>

      {/* 远端仓库地址输入 */}
      <div className="space-y-1">
        <label className="block text-[11px] font-medium text-foreground/90">
          {t('tempClone.urlLabel')}
        </label>
        <input
          ref={urlInputRef}
          type="text"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            if (errorText) setErrorText(null);
          }}
          placeholder={t('tempClone.urlPlaceholder')}
          aria-label={t('tempClone.urlAria')}
          data-slot="temp-clone-url-input"
          disabled={isBusy}
          className="h-8 w-full select-text rounded-md border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground placeholder:text-muted-foreground/70 tx-fast focus:border-primary focus-visible:outline-none disabled:opacity-60"
        />
      </div>

      {/* 明文 HTTP 即时琥珀色非加密传输警示 */}
      {plainHttp ? (
        <div
          role="alert"
          data-slot="temp-clone-plain-http-warning"
          className="flex items-start gap-2 rounded-md border border-amber/40 bg-amber/10 px-2.5 py-2 text-[11px] leading-snug text-foreground"
        >
          <AlertTriangle
            className="mt-0.5 size-3.5 shrink-0 text-amber"
            strokeWidth={1.8}
            aria-hidden="true"
          />
          <div className="min-w-0 space-y-0.5">
            <div className="font-medium text-amber">{t('tempClone.plainHttpWarningTitle')}</div>
            <p className="text-muted-foreground">{t('tempClone.plainHttpWarningDesc')}</p>
          </div>
        </div>
      ) : null}

      {/* 可选分支、标签或提交引用 */}
      <div className="space-y-1">
        <label className="flex items-center gap-1 text-[11px] font-medium text-foreground/90">
          <GitBranch className="size-3 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
          <span>{t('tempClone.refLabel')}</span>
        </label>
        <input
          type="text"
          value={cloneRef}
          onChange={(e) => setCloneRef(e.target.value)}
          placeholder={t('tempClone.refPlaceholder')}
          aria-label={t('tempClone.refAria')}
          data-slot="temp-clone-ref-input"
          disabled={isBusy}
          className="h-7 w-full select-text rounded-md border border-input bg-background px-2.5 font-mono text-[11.5px] text-foreground placeholder:text-muted-foreground/70 tx-fast focus:border-primary focus-visible:outline-none disabled:opacity-60"
        />
      </div>

      {/* 浅克隆 / 完整克隆模式切换 */}
      <div className="space-y-1">
        <span className="block text-[11px] font-medium text-foreground/90">
          {t('tempClone.cloneModeLabel')}
        </span>
        <div
          data-slot="temp-clone-depth-toggle"
          className="grid grid-cols-2 gap-1.5"
        >
          <button
            type="button"
            disabled={isBusy}
            aria-pressed={!fullClone}
            title={t('tempClone.shallowHint')}
            onClick={() => setFullClone(false)}
            className={cn(
              'rounded-md border px-2 py-1.5 text-left text-[11px] tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-60',
              !fullClone
                ? 'border-primary/50 bg-primary/10 font-medium text-foreground'
                : 'border-border/70 bg-background/60 text-muted-foreground hover:bg-accent/60 hover:text-foreground',
            )}
          >
            <div className="truncate">{t('tempClone.shallowOption')}</div>
          </button>
          <button
            type="button"
            disabled={isBusy}
            aria-pressed={fullClone}
            title={t('tempClone.fullHint')}
            onClick={() => setFullClone(true)}
            className={cn(
              'rounded-md border px-2 py-1.5 text-left text-[11px] tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-60',
              fullClone
                ? 'border-primary/50 bg-primary/10 font-medium text-foreground'
                : 'border-border/70 bg-background/60 text-muted-foreground hover:bg-accent/60 hover:text-foreground',
            )}
          >
            <div className="truncate">{t('tempClone.fullOption')}</div>
          </button>
        </div>
      </div>

      {/* 会话态实时克隆进度区 */}
      {cloning ? (
        <div
          role="status"
          aria-live="polite"
          aria-label={t('tempClone.progressAria')}
          data-slot="temp-clone-progress"
          className="space-y-1.5 rounded-md border border-border/70 bg-background/75 px-2.5 py-2"
        >
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
              <Loader2 className="size-3 shrink-0 spin-slow text-emphasis" strokeWidth={1.85} />
              <span className="truncate">{progressStageText}</span>
            </span>
            {progressPercent > 0 ? (
              <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground tabular">
                {progressPercent}%
              </span>
            ) : null}
          </div>
          {progressPercent > 0 ? (
            <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-150 ease-out"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          ) : null}
          {liveProgress?.detail ? (
            <p className="truncate font-mono text-[10.5px] text-muted-foreground">
              {liveProgress.detail}
            </p>
          ) : null}
        </div>
      ) : null}

      {errorText ? (
        <div
          role="alert"
          data-slot="temp-clone-error"
          className="rounded-md bg-destructive/8 px-2.5 py-1.5 text-[11px] text-destructive"
        >
          {errorText}
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-2 pt-0.5">
        {mode === 'draft' ? (
          <span className="min-w-0 truncate text-[10.5px] text-muted-foreground">
            {t('tempClone.draftPendingHint')}
          </span>
        ) : (
          <span />
        )}
        <div className="flex shrink-0 items-center gap-1.5">
          {cloning ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-slot="temp-clone-cancel-btn"
              disabled={cancelling}
              onClick={() => void handleCancelClone()}
              className="h-7 px-2.5 text-[11px]"
            >
              {cancelling ? t('tempClone.cancellingButton') : t('tempClone.cancelButton')}
            </Button>
          ) : (
            <>
              {onClose ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={onClose}
                  className="h-7 px-2 text-[11px]"
                >
                  {t('common.cancel')}
                </Button>
              ) : null}
              <Button
                type="submit"
                size="sm"
                data-slot="temp-clone-submit-btn"
                disabled={isBusy || !url.trim()}
                className="h-7 px-2.5 text-[11px]"
              >
                <Download className="size-3" strokeWidth={1.8} />
                <span>
                  {mode === 'draft'
                    ? t('tempClone.addToDraftButton')
                    : t('tempClone.submitButton')}
                </span>
              </Button>
            </>
          )}
        </div>
      </div>
    </form>
  );
};
TempCloneInlineForm.displayName = 'TempCloneInlineForm';
