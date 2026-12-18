/**
 * `[Renderer]` 外部编码助手统一流式认证弹窗（支持系统浏览器授权链接与内嵌终端交互认证）。
 *
 * @remarks
 * 消费 `NodeService.StartHarnessAuth` 服务端流：
 * - `URL_REQUIRED`：提供一键拉起系统默认浏览器按钮与可复制授权链接；
 * - `TERMINAL_REQUIRED`：内嵌现有 {@link XtermViewport} 并主动调用 `claimViewport` 接管键盘焦点；
 * - `VERIFYING` / `COMPLETED` / `FAILED`：清晰阶段反馈，认证成功后自动刷新节点助手清单。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import type {
  BackgroundTaskSummary__Output,
  HarnessAuthMethod__Output,
  HarnessAuthStage__Output,
  HarnessKind,
} from '@shared/types/index';
import { HarnessBrandIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { openExternalBrowserUrl } from '@/features/approval/AuthGuideCard';
import { XtermViewport } from '@/features/terminal/XtermViewport';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出属性契约与组件实现
// ==============================

/** {@link AcpAuthDialog} 组件输入属性。 */
export interface AcpAuthDialogProps {
  /** 受控打开状态。 */
  readonly open: boolean;
  /** 打开状态变化回调。 */
  readonly onOpenChange: (open: boolean) => void;
  /** 目标编码助手规范 ID。 */
  readonly providerId: string;
  /** 面向用户展示的具名品牌名称。 */
  readonly displayName: string;
  /** 可选图标键。 */
  readonly iconKey?: string;
  /** 可选底层引擎枚举。 */
  readonly harnessKind?: HarnessKind | string;
  /** 可选目标账号 ID（`design/0068`，省略时默认认证宿主机默认账号）。 */
  readonly accountId?: string;
  /** 可选目标账号展示别名（非默认账号时显示在标题中）。 */
  readonly accountLabel?: string;
  /** 可选服务端通告的认证方式列表。 */
  readonly authMethods?: readonly HarnessAuthMethod__Output[];
  /** 认证成功完成后的可选回调。 */
  readonly onAuthCompleted?: () => void;
}

/**
 * `[Renderer]` 外部编码助手统一认证对话框。
 */
export const AcpAuthDialog: React.FC<AcpAuthDialogProps> = ({
  open,
  onOpenChange,
  providerId,
  displayName,
  iconKey,
  harnessKind = 'HARNESS_KIND_ACP',
  accountId,
  accountLabel,
  authMethods = [],
  onAuthCompleted,
}) => {
  const pushToast = useUiStore((s) => s.pushToast);

  const [selectedMethodId, setSelectedMethodId] = React.useState<string>('');
  const [stage, setStage] = React.useState<HarnessAuthStage__Output>('HARNESS_AUTH_STAGE_UNSPECIFIED');
  const [statusMessage, setStatusMessage] = React.useState<string>('');
  const [authUrl, setAuthUrl] = React.useState<string>('');
  const [ptyTaskId, setPtyTaskId] = React.useState<string>('');
  const [claimedOwnerClientId, setClaimedOwnerClientId] = React.useState<string>('');
  const [claimingViewport, setClaimingViewport] = React.useState(false);
  const [viewportClaimError, setViewportClaimError] = React.useState<string>('');
  const [errorText, setErrorText] = React.useState<string>('');
  const [duplicateAccountLabel, setDuplicateAccountLabel] = React.useState<string>('');
  const [observedIdentity, setObservedIdentity] = React.useState<string>('');
  const [copiedUrl, setCopiedUrl] = React.useState(false);
  const [streamRunning, setStreamRunning] = React.useState(false);

  const requestIdRef = React.useRef<string | null>(null);
  const unsubRef = React.useRef<(() => void) | null>(null);
  const startSilenceTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = React.useRef(true);
  const completedNotifiedRef = React.useRef(false);
  const failedNotifiedRef = React.useRef(false);
  const activePtyTaskIdRef = React.useRef<string>('');

  const clearStartSilenceTimer = React.useCallback(() => {
    if (startSilenceTimerRef.current !== null) {
      clearTimeout(startSilenceTimerRef.current);
      startSilenceTimerRef.current = null;
    }
  }, []);

  // 以 Ref 保存易变回调与展示态，避免父组件因列表刷新重渲染时取消或重启进行中的认证流
  const onAuthCompletedRef = React.useRef(onAuthCompleted);
  onAuthCompletedRef.current = onAuthCompleted;
  const pushToastRef = React.useRef(pushToast);
  pushToastRef.current = pushToast;
  const displayNameRef = React.useRef(displayName);
  displayNameRef.current = displayName;
  const authMethodsRef = React.useRef(authMethods);
  authMethodsRef.current = authMethods;

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const claimAuthViewport = React.useCallback(async (taskId: string) => {
    if (!taskId) return;
    setClaimingViewport(true);
    setViewportClaimError('');
    try {
      const res = await useTerminalStore.getState().claimViewport(taskId, 80, 24);
      if (!mountedRef.current || activePtyTaskIdRef.current !== taskId) return;
      if (!res.ok) {
        setClaimedOwnerClientId(res.task?.viewportOwnerClientId ?? '');
        setViewportClaimError(res.message || '未能接管终端输入焦点，请点击重试。');
        return;
      }
      const confirmedOwner =
        res.task?.viewportOwnerClientId ||
        useTerminalStore.getState().viewportOwners[taskId] ||
        '';
      setClaimedOwnerClientId(confirmedOwner);
      setViewportClaimError('');
    } catch (err) {
      if (!mountedRef.current || activePtyTaskIdRef.current !== taskId) return;
      setClaimedOwnerClientId('');
      setViewportClaimError(
        err instanceof Error ? err.message : '接管终端输入焦点失败，请点击重试。',
      );
    } finally {
      if (mountedRef.current && activePtyTaskIdRef.current === taskId) {
        setClaimingViewport(false);
      }
    }
  }, []);

  const stopActiveStream = React.useCallback(() => {
    clearStartSilenceTimer();
    const activeId = requestIdRef.current;
    requestIdRef.current = null;
    if (unsubRef.current) {
      unsubRef.current();
      unsubRef.current = null;
    }
    if (activeId) {
      void getVerdorClient()
        .startHarnessAuthStreamCancel(activeId)
        .catch(() => {});
    }
    setStreamRunning(false);
  }, [clearStartSilenceTimer]);

  const startAuthFlow = React.useCallback(
    async (methodId?: string) => {
      if (!providerId) return;
      stopActiveStream();
      completedNotifiedRef.current = false;
      failedNotifiedRef.current = false;
      activePtyTaskIdRef.current = '';
      setStage('HARNESS_AUTH_STAGE_STARTING');
      setStatusMessage(`正在连接 ${displayNameRef.current} 并准备登录流程…`);
      setAuthUrl('');
      setPtyTaskId('');
      setClaimedOwnerClientId('');
      setClaimingViewport(false);
      setViewportClaimError('');
      setErrorText('');
      setDuplicateAccountLabel('');
      setObservedIdentity('');
      setCopiedUrl(false);
      setStreamRunning(true);

      const client = getVerdorClient();
      const clientReqId = `auth-${providerId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      requestIdRef.current = clientReqId;

      // BUG 0110：启动阶段静默超时看门狗（45 秒内既未推进阶段也未下发登录链接/终端即终止并开放重试）。
      startSilenceTimerRef.current = setTimeout(() => {
        startSilenceTimerRef.current = null;
        if (!mountedRef.current || requestIdRef.current !== clientReqId) return;
        failedNotifiedRef.current = true;
        stopActiveStream();
        setStage('HARNESS_AUTH_STAGE_FAILED');
        setErrorText('登录流程启动超时，请检查本地或远端服务状态后重试');
      }, 45_000);

      const unsub = client.onHarnessAuthFrame((envelope) => {
        if (!mountedRef.current || envelope.requestId !== requestIdRef.current) return;
        const frame = envelope.frame;
        if (frame) {
          if (
            frame.stage !== 'HARNESS_AUTH_STAGE_STARTING' ||
            Boolean(frame.authUrl) ||
            Boolean(frame.ptyTaskId)
          ) {
            clearStartSilenceTimer();
          }
          setStage(frame.stage);
          if (frame.message) {
            setStatusMessage(frame.message);
          }
          if (frame.authUrl) {
            setAuthUrl(frame.authUrl);
          }
          if (frame.ptyTaskId) {
            const isNewTask = activePtyTaskIdRef.current !== frame.ptyTaskId;
            activePtyTaskIdRef.current = frame.ptyTaskId;
            setPtyTaskId(frame.ptyTaskId);
            if (isNewTask) {
              setClaimedOwnerClientId('');
              void claimAuthViewport(frame.ptyTaskId);
            }
          }
          if (frame.stage === 'HARNESS_AUTH_STAGE_COMPLETED' || frame.completed) {
            clearStartSilenceTimer();
            setStreamRunning(false);
            if (frame.duplicateOfAccountLabel) {
              setDuplicateAccountLabel(frame.duplicateOfAccountLabel);
            }
            if (frame.maskedIdentity) {
              setObservedIdentity(frame.maskedIdentity);
            }
            if (!completedNotifiedRef.current) {
              completedNotifiedRef.current = true;
              const toastSubject = accountLabel
                ? `${displayNameRef.current}（${accountLabel}）`
                : displayNameRef.current;
              pushToastRef.current(`${toastSubject} 登录认证已完成`);
              void useConnectionStore
                .getState()
                .refreshHarnesses(true)
                .catch(() => {});
              onAuthCompletedRef.current?.();
            }
          } else if (frame.stage === 'HARNESS_AUTH_STAGE_FAILED') {
            clearStartSilenceTimer();
            failedNotifiedRef.current = true;
            setStreamRunning(false);
            setErrorText(frame.message || '登录认证未能完成，请重试');
          }
        }

        if (envelope.done) {
          clearStartSilenceTimer();
          setStreamRunning(false);
          if (envelope.error && envelope.errorCode !== 'CANCELLED') {
            failedNotifiedRef.current = true;
            setStage('HARNESS_AUTH_STAGE_FAILED');
            setErrorText(presentError(envelope.error, '登录失败', envelope.errorCode).message);
          } else if (
            envelope.errorCode !== 'CANCELLED' &&
            !completedNotifiedRef.current &&
            !failedNotifiedRef.current
          ) {
            // BUG 0110：无业务终态也无显式错误的静默 EOF 视为异常中断，避免界面停留在加载态无法重试。
            failedNotifiedRef.current = true;
            setStage('HARNESS_AUTH_STAGE_FAILED');
            setErrorText('登录流程意外中断，请点击重新发起登录');
          }
          if (unsubRef.current) {
            unsubRef.current();
            unsubRef.current = null;
          }
          requestIdRef.current = null;
        }
      });

      unsubRef.current = unsub;

      try {
        await client.startHarnessAuthStreamStart(
          {
            providerId,
            ...(methodId ? { methodId } : {}),
            ...(accountId ? { accountId } : {}),
          },
          clientReqId,
        );
      } catch (err) {
        if (!mountedRef.current) return;
        failedNotifiedRef.current = true;
        stopActiveStream();
        setStage('HARNESS_AUTH_STAGE_FAILED');
        setErrorText(err instanceof Error ? err.message : String(err));
      }
    },
    [accountId, accountLabel, claimAuthViewport, clearStartSilenceTimer, providerId, stopActiveStream],
  );

  // 打开弹窗时：单种或默认认证方式直接启动；多种认证方式先让用户选择或一键启动首选
  React.useEffect(() => {
    if (!open) {
      stopActiveStream();
      activePtyTaskIdRef.current = '';
      setStage('HARNESS_AUTH_STAGE_UNSPECIFIED');
      setAuthUrl('');
      setPtyTaskId('');
      setClaimedOwnerClientId('');
      setClaimingViewport(false);
      setViewportClaimError('');
      setErrorText('');
      setDuplicateAccountLabel('');
      setObservedIdentity('');
      setStatusMessage('');
      return;
    }

    const currentMethods = authMethodsRef.current;
    const defaultMethod = currentMethods[0]?.id ?? '';
    setSelectedMethodId(defaultMethod);
    if (currentMethods.length <= 1) {
      void startAuthFlow(defaultMethod || undefined);
    }

    return () => {
      stopActiveStream();
    };
  }, [accountId, open, providerId, startAuthFlow, stopActiveStream]);

  // 等待用户选择认证方式期间，若列表异步补齐了认证方法，自动预选首项但不中断流
  React.useEffect(() => {
    if (!open || selectedMethodId) return;
    const firstId = authMethods[0]?.id ?? '';
    if (firstId) {
      setSelectedMethodId(firstId);
    }
  }, [authMethods, open, selectedMethodId]);

  const terminalTask = React.useMemo<BackgroundTaskSummary__Output | null>(() => {
    if (!ptyTaskId) return null;
    return {
      taskId: ptyTaskId,
      sessionId: '',
      workspaceRoot: '',
      scope: 'TASK_SCOPE_WORKSPACE',
      kind: 'pty',
      title: `${displayName} 登录认证`,
      command: '',
      status:
        stage === 'HARNESS_AUTH_STAGE_COMPLETED' || stage === 'HARNESS_AUTH_STAGE_FAILED'
          ? 'TASK_STATUS_EXITED'
          : 'TASK_STATUS_RUNNING',
      exitCode: 0,
      cols: 80,
      rows: 24,
      viewportOwnerClientId: claimedOwnerClientId,
      createdUnixMs: '0',
      updatedUnixMs: '0',
    };
  }, [claimedOwnerClientId, displayName, ptyTaskId, stage]);

  const handleCopyUrl = React.useCallback(() => {
    if (!authUrl) return;
    void navigator.clipboard?.writeText(authUrl).then(() => {
      setCopiedUrl(true);
      setTimeout(() => {
        if (mountedRef.current) setCopiedUrl(false);
      }, 1800);
    });
  }, [authUrl]);

  const isCompleted = stage === 'HARNESS_AUTH_STAGE_COMPLETED';
  const isFailed = stage === 'HARNESS_AUTH_STAGE_FAILED';
  const isWaitingSelection =
    authMethods.length > 1 && stage === 'HARNESS_AUTH_STAGE_UNSPECIFIED' && !streamRunning;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-slot="acp-auth-dialog"
        className={cn(
          'max-w-lg',
          stage === 'HARNESS_AUTH_STAGE_TERMINAL_REQUIRED' && ptyTaskId && 'max-w-2xl',
        )}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <HarnessBrandIcon
              kind={String(harnessKind)}
              providerId={providerId}
              iconKey={iconKey}
              size={18}
              framed
            />
            <span>
              登录 {displayName}
              {accountLabel ? ` · ${accountLabel}` : ''}
            </span>
          </DialogTitle>
          <DialogDescription>
            登录凭据由 {displayName} 官方程序直接保存，幽篁不会截留或明文存储你的账号密钥。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3.5 py-1">
          {/* 多认证方式选择器 */}
          {authMethods.length > 1 ? (
            <div data-slot="acp-auth-methods" className="space-y-1.5">
              <div className="text-[12px] font-medium text-foreground">选择认证方式</div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {authMethods.map((method) => {
                  const active = selectedMethodId === method.id;
                  return (
                    <button
                      key={method.id}
                      type="button"
                      disabled={streamRunning}
                      onClick={() => setSelectedMethodId(method.id)}
                      className={cn(
                        'rounded-lg border px-3 py-2 text-left tx-fast cursor-pointer disabled:opacity-55',
                        active
                          ? 'border-primary bg-primary/8 text-foreground'
                          : 'border-border bg-card text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                      )}
                    >
                      <div className="text-[12.5px] font-medium text-foreground">
                        {method.name || method.id}
                      </div>
                      {method.description ? (
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          {method.description}
                        </div>
                      ) : null}
                    </button>
                  );
                })}
              </div>
              {isWaitingSelection ? (
                <div className="pt-1">
                  <Button
                    size="sm"
                    onClick={() => void startAuthFlow(selectedMethodId || undefined)}
                  >
                    <KeyRound className="size-3.5" strokeWidth={1.75} />
                    开始登录认证
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 启动中 / 校验中 */}
          {(stage === 'HARNESS_AUTH_STAGE_STARTING' ||
            stage === 'HARNESS_AUTH_STAGE_VERIFYING') && (
            <div
              data-slot="acp-auth-status-loading"
              className="flex items-center gap-2.5 rounded-lg border border-border bg-muted/40 px-3.5 py-3 text-[12.5px] text-foreground"
            >
              <Loader2 className="size-4 shrink-0 text-primary spin-slow" strokeWidth={1.75} />
              <span>
                {statusMessage ||
                  (stage === 'HARNESS_AUTH_STAGE_VERIFYING'
                    ? '正在核验登录状态…'
                    : '正在准备登录流程…')}
              </span>
            </div>
          )}

          {/* 浏览器授权链接阶段 */}
          {stage === 'HARNESS_AUTH_STAGE_URL_REQUIRED' && authUrl ? (
            <div
              data-slot="acp-auth-url-panel"
              className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-3.5"
            >
              <div className="text-[12.5px] font-medium text-foreground">
                {statusMessage || '请在系统浏览器中打开下方授权链接完成登录'}
              </div>
              <div className="flex items-center gap-2 rounded-md border border-border bg-background px-2.5 py-1.5">
                <code className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-foreground select-text">
                  {authUrl}
                </code>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleCopyUrl}
                  aria-label="复制授权链接"
                >
                  {copiedUrl ? (
                    <Check className="size-3.5 text-primary" strokeWidth={2} />
                  ) : (
                    <Copy className="size-3.5" strokeWidth={1.75} />
                  )}
                  <span>{copiedUrl ? '已复制' : '复制'}</span>
                </Button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11.5px] text-muted-foreground">
                  在浏览器完成授权后，本窗口会自动继续校验。
                </span>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => openExternalBrowserUrl(authUrl)}
                >
                  <ExternalLink className="size-3.5" strokeWidth={1.75} />
                  前往系统浏览器授权
                </Button>
              </div>
            </div>
          ) : null}

          {/* 交互式终端登录阶段 */}
          {stage === 'HARNESS_AUTH_STAGE_TERMINAL_REQUIRED' && terminalTask ? (
            <div data-slot="acp-auth-terminal-panel" className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-[12px] text-muted-foreground">
                <span>{statusMessage || '请在下方终端窗口中按照提示完成登录认证：'}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={claimingViewport}
                  data-slot="acp-auth-viewport-claim-btn"
                  onClick={() => void claimAuthViewport(terminalTask.taskId)}
                >
                  {claimingViewport ? '接管中…' : '接管输入焦点'}
                </Button>
              </div>
              {viewportClaimError ? (
                <div
                  role="alert"
                  data-slot="acp-auth-viewport-claim-error"
                  className="flex items-center justify-between gap-2 rounded-md border border-destructive/35 bg-destructive/8 px-3 py-2 text-[12px] text-destructive"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <AlertCircle className="size-3.5 shrink-0" strokeWidth={1.75} />
                    <span className="break-words">{presentError(viewportClaimError).message}</span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={claimingViewport}
                    data-slot="acp-auth-viewport-claim-retry"
                    onClick={() => void claimAuthViewport(terminalTask.taskId)}
                  >
                    <RefreshCw className="size-3.5" strokeWidth={1.75} />
                    重试接管
                  </Button>
                </div>
              ) : null}
              <div
                data-slot="acp-auth-xterm-container"
                className="h-[280px] overflow-hidden rounded-lg border border-border select-text"
              >
                <XtermViewport task={terminalTask} visible={open} canAttach={true} />
              </div>
            </div>
          ) : null}

          {/* 完成态 */}
          {isCompleted ? (
            <div className="space-y-2.5">
              <div
                data-slot="acp-auth-completed"
                className="flex items-center gap-2.5 rounded-lg border border-primary/35 bg-primary/8 px-3.5 py-3 text-[12.5px] text-foreground"
              >
                <CheckCircle2 className="size-4 shrink-0 text-primary" strokeWidth={2} />
                <span>
                  {statusMessage || `${displayName} 登录认证成功，现在可以直接发起对话。`}
                  {observedIdentity ? `（${observedIdentity}）` : ''}
                </span>
              </div>
              {duplicateAccountLabel ? (
                <div
                  data-slot="acp-auth-duplicate-warning"
                  className="flex items-start gap-2.5 rounded-lg border border-amber/35 bg-amber/10 px-3.5 py-2.5 text-[12px] text-foreground"
                >
                  <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber" strokeWidth={1.75} />
                  <span className="leading-5">
                    检测到当前登录身份与已有账号「{duplicateAccountLabel}」相同。你可以继续保留，或点击重新授权以切换为其他账号。
                  </span>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 失败态 */}
          {isFailed ? (
            <div
              role="alert"
              data-slot="acp-auth-failed"
              className="flex items-start gap-2.5 rounded-lg border border-destructive/35 bg-destructive/8 px-3.5 py-3 text-[12.5px] text-destructive"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
              <div className="min-w-0 flex-1 break-words">
                {presentError(errorText || statusMessage || '登录认证失败，请稍后重试。').message}
              </div>
            </div>
          ) : null}
        </div>

        <DialogFooter>
          {isFailed ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void startAuthFlow(selectedMethodId || undefined)}
            >
              <RefreshCw className="size-3.5" strokeWidth={1.75} />
              重新尝试
            </Button>
          ) : null}
          <Button
            type="button"
            variant={isCompleted ? 'default' : 'outline'}
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            {isCompleted ? '完成' : '关闭'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
AcpAuthDialog.displayName = 'AcpAuthDialog';
