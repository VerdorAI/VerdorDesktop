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
  ChevronDown,
  ChevronUp,
  Copy,
  CornerDownLeft,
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
import { acquireTerminalWatch } from '@/features/terminal/useKeepAliveXterm';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import {
  getEffectiveSettingsTargetNodeId,
  getSettingsScopedClient,
} from '../settingsTargetNode';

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
 * 解析流式认证弹窗的默认认证方式 ID。
 *
 * @remarks
 * Antigravity（`agy` v1.6.1）的 `oauth-personal` 会拉起本地 `127.0.0.1/onboarding`
 * 引导页且不回传 URL Elicitation，因此默认优先选择 `terminal` 类型（如 `terminal-login`），
 * 其余引擎维持服务端返回的首项。
 */
export function selectDefaultAuthMethodId(
  providerId: string,
  methods: readonly HarnessAuthMethod__Output[],
): string {
  if (methods.length === 0) return '';
  if ((providerId || '').trim().toLowerCase() === 'antigravity') {
    const terminalMethod = methods.find(
      (method) => (method.type || '').trim().toLowerCase() === 'terminal',
    );
    if (terminalMethod?.id) return terminalMethod.id;
    const terminalById = methods.find(
      (method) => (method.id || '').trim().toLowerCase() === 'terminal-login',
    );
    if (terminalById?.id) return terminalById.id;
  }
  return methods[0]?.id ?? '';
}

const ANSI_OSC_REGEX = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
const ANSI_CSI_REGEX = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const ANSI_ESC_REGEX = /\u001b[@-Z\\-_]/g;
const MAX_PTY_AUTH_BUFFER_CHARS = 32 * 1024;

function stripAnsiForAuthParse(raw: string): string {
  return raw
    .replace(ANSI_OSC_REGEX, '')
    .replace(ANSI_CSI_REGEX, '')
    .replace(ANSI_ESC_REGEX, '')
    .replace(/\r\n?/g, '\n');
}

/**
 * 从认证终端输出文本中提取干净的外部浏览器授权链接（优先 `https:`，自动剥离 ANSI 控制符与尾随标点）。
 */
export function extractAuthUrlFromPtyText(raw: string): string {
  const cleaned = stripAnsiForAuthParse(raw);
  if (!cleaned) return '';

  const pickBest = (pattern: RegExp): string => {
    let fallbackHttp = '';
    for (const match of cleaned.matchAll(pattern)) {
      const candidate = (match[1] ?? match[0] ?? '').replace(/[.,;:!?]+$/, '');
      if (!candidate) continue;
      try {
        const parsed = new URL(candidate);
        const proto = parsed.protocol.toLowerCase();
        if (proto === 'https:') return parsed.toString();
        if (proto === 'http:' && !fallbackHttp) fallbackHttp = parsed.toString();
      } catch {
        // 忽略无效片段
      }
    }
    return fallbackHttp;
  };

  return (
    pickBest(/(https?:\/\/[^\s"'<>`)\]]+)(?=\s)/gi) ||
    pickBest(/https?:\/\/[^\s"'<>`)\]]+/gi)
  );
}

/**
 * 判断终端认证输出是否包含粘贴授权码或回调链接的提示语。
 */
export function detectPtyPasteCodePrompt(raw: string): boolean {
  const cleaned = stripAnsiForAuthParse(raw);
  return /(?:paste\s+(?:the\s+)?authorization\s+code|paste.*full\s+url|enter\s+(?:the\s+)?(?:authorization|verification)\s+code|\u7c98\u8d34.*(?:\u6388\u6743\u7801|\u56de\u8c03))/i.test(
    cleaned,
  );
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
  const { t } = useAppTranslation('settings');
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
  const [detectedPtyUrl, setDetectedPtyUrl] = React.useState<string>('');
  const [detectedPastePrompt, setDetectedPastePrompt] = React.useState(false);
  const [authCodeInput, setAuthCodeInput] = React.useState<string>('');
  const [submittingCode, setSubmittingCode] = React.useState(false);
  const [codeSubmitted, setCodeSubmitted] = React.useState(false);
  const [codeSubmitError, setCodeSubmitError] = React.useState<string>('');
  const [showRawTerminal, setShowRawTerminal] = React.useState(false);
  const [authTargetNodeId, setAuthTargetNodeId] = React.useState<string | null>(() =>
    getEffectiveSettingsTargetNodeId(),
  );

  const requestIdRef = React.useRef<string | null>(null);
  const authTargetNodeIdRef = React.useRef<string | null>(authTargetNodeId);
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
  const tRef = React.useRef(t);
  tRef.current = t;

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const claimAuthViewport = React.useCallback(async (taskId: string, explicitNodeId?: string | null) => {
    if (!taskId) return;
    const targetNodeId = explicitNodeId ?? authTargetNodeIdRef.current ?? getEffectiveSettingsTargetNodeId();
    setClaimingViewport(true);
    setViewportClaimError('');
    try {
      const res = await useTerminalStore
        .getState()
        .claimViewport(taskId, 80, 24, targetNodeId ?? undefined);
      if (!mountedRef.current || activePtyTaskIdRef.current !== taskId) return;
      if (!res.ok) {
        setClaimedOwnerClientId(res.task?.viewportOwnerClientId ?? '');
        setViewportClaimError(res.message || tRef.current('components.acpAuth.claimViewportFailed'));
        return;
      }
      const storeState = useTerminalStore.getState();
      const bucketOwner =
        targetNodeId && targetNodeId !== 'default'
          ? storeState.byNode[targetNodeId]?.viewportOwners[taskId]
          : undefined;
      const confirmedOwner =
        res.task?.viewportOwnerClientId ||
        bucketOwner ||
        storeState.viewportOwners[taskId] ||
        useConnectionStore.getState().connection.clientId ||
        '';
      setClaimedOwnerClientId(confirmedOwner);
      setViewportClaimError('');
    } catch (err) {
      if (!mountedRef.current || activePtyTaskIdRef.current !== taskId) return;
      setClaimedOwnerClientId('');
      setViewportClaimError(
        err instanceof Error
          ? err.message
          : tRef.current('components.acpAuth.claimViewportError'),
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
    const cancelNodeId = authTargetNodeIdRef.current;
    requestIdRef.current = null;
    if (unsubRef.current) {
      unsubRef.current();
      unsubRef.current = null;
    }
    if (activeId) {
      void getSettingsScopedClient(cancelNodeId)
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
      setStatusMessage(
        tRef.current('components.acpAuth.connectingStatus', { name: displayNameRef.current }),
      );
      setAuthUrl('');
      setPtyTaskId('');
      setClaimedOwnerClientId('');
      setClaimingViewport(false);
      setViewportClaimError('');
      setErrorText('');
      setDuplicateAccountLabel('');
      setObservedIdentity('');
      setCopiedUrl(false);
      setDetectedPtyUrl('');
      setDetectedPastePrompt(false);
      setAuthCodeInput('');
      setSubmittingCode(false);
      setCodeSubmitted(false);
      setCodeSubmitError('');
      setShowRawTerminal(false);
      setStreamRunning(true);

      const targetNodeId = getEffectiveSettingsTargetNodeId();
      authTargetNodeIdRef.current = targetNodeId;
      setAuthTargetNodeId(targetNodeId);
      const client = getSettingsScopedClient(targetNodeId);
      const clientReqId = `auth-${providerId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      requestIdRef.current = clientReqId;

      // BUG 0110：启动阶段静默超时看门狗（45 秒内既未推进阶段也未下发登录链接/终端即终止并开放重试）。
      startSilenceTimerRef.current = setTimeout(() => {
        startSilenceTimerRef.current = null;
        if (!mountedRef.current || requestIdRef.current !== clientReqId) return;
        failedNotifiedRef.current = true;
        stopActiveStream();
        setStage('HARNESS_AUTH_STAGE_FAILED');
        setErrorText(tRef.current('components.acpAuth.startTimeoutError'));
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
              void claimAuthViewport(frame.ptyTaskId, targetNodeId);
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
                ? tRef.current('components.acpAuth.toastSubjectWithAccount', {
                    name: displayNameRef.current,
                    account: accountLabel,
                  })
                : displayNameRef.current;
              pushToastRef.current(
                tRef.current('components.acpAuth.toastCompleted', { subject: toastSubject }),
              );
              void useConnectionStore
                .getState()
                .refreshHarnesses(true, targetNodeId ?? undefined)
                .catch(() => {});
              onAuthCompletedRef.current?.();
            }
          } else if (frame.stage === 'HARNESS_AUTH_STAGE_FAILED') {
            clearStartSilenceTimer();
            failedNotifiedRef.current = true;
            setStreamRunning(false);
            setErrorText(frame.message || tRef.current('components.acpAuth.failedRetryFallback'));
          }
        }

        if (envelope.done) {
          clearStartSilenceTimer();
          setStreamRunning(false);
          if (envelope.error && envelope.errorCode !== 'CANCELLED') {
            failedNotifiedRef.current = true;
            setStage('HARNESS_AUTH_STAGE_FAILED');
            setErrorText(
              presentError(
                envelope.error,
                tRef.current('components.acpAuth.loginFailedContext'),
                envelope.errorCode,
              ).message,
            );
          } else if (
            envelope.errorCode !== 'CANCELLED' &&
            !completedNotifiedRef.current &&
            !failedNotifiedRef.current
          ) {
            // BUG 0110：无业务终态也无显式错误的静默 EOF 视为异常中断，避免界面停留在加载态无法重试。
            failedNotifiedRef.current = true;
            setStage('HARNESS_AUTH_STAGE_FAILED');
            setErrorText(tRef.current('components.acpAuth.unexpectedEofError'));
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
      setDetectedPtyUrl('');
      setDetectedPastePrompt(false);
      setAuthCodeInput('');
      setSubmittingCode(false);
      setCodeSubmitted(false);
      setCodeSubmitError('');
      setShowRawTerminal(false);
      return;
    }

    const currentMethods = authMethodsRef.current;
    const defaultMethod = selectDefaultAuthMethodId(providerId, currentMethods);
    setSelectedMethodId(defaultMethod);
    if (currentMethods.length <= 1) {
      void startAuthFlow(defaultMethod || undefined);
    }

    return () => {
      stopActiveStream();
    };
  }, [accountId, open, providerId, startAuthFlow, stopActiveStream]);

  // 等待用户选择认证方式期间，若列表异步补齐了认证方法，自动预选默认项但不中断流
  React.useEffect(() => {
    if (!open || selectedMethodId) return;
    const preferredId = selectDefaultAuthMethodId(providerId, authMethods);
    if (preferredId) {
      setSelectedMethodId(preferredId);
    }
  }, [authMethods, open, providerId, selectedMethodId]);

  // 订阅认证终端实时输出，自动提取浏览器授权链接与粘贴授权码提示，支持原生表单直填提交
  React.useEffect(() => {
    if (!open || !ptyTaskId) return;
    const store = useTerminalStore.getState();
    const decoder = new TextDecoder('utf-8');
    let accumulated = '';

    const handleChunk = (chunk: Uint8Array) => {
      if (!mountedRef.current || activePtyTaskIdRef.current !== ptyTaskId) return;
      accumulated += decoder.decode(chunk, { stream: true });
      if (accumulated.length > MAX_PTY_AUTH_BUFFER_CHARS) {
        accumulated = accumulated.slice(-MAX_PTY_AUTH_BUFFER_CHARS);
      }
      const nextUrl = extractAuthUrlFromPtyText(accumulated);
      if (nextUrl) {
        setDetectedPtyUrl((prev) => (prev === nextUrl ? prev : nextUrl));
      }
      if (detectPtyPasteCodePrompt(accumulated)) {
        setDetectedPastePrompt(true);
      }
    };

    const unsub =
      typeof store.subscribeTaskOutput === 'function'
        ? store.subscribeTaskOutput(ptyTaskId, handleChunk, true, authTargetNodeId ?? undefined)
        : null;

    const client = getSettingsScopedClient(authTargetNodeId);
    const canWatch = typeof client.watchBackground === 'function';
    const releaseSharedWatch = canWatch
      ? acquireTerminalWatch(ptyTaskId, authTargetNodeId)
      : null;

    return () => {
      unsub?.();
      releaseSharedWatch?.();
    };
  }, [authTargetNodeId, open, ptyTaskId]);

  const terminalTask = React.useMemo<BackgroundTaskSummary__Output | null>(() => {
    if (!ptyTaskId) return null;
    return {
      taskId: ptyTaskId,
      sessionId: '',
      workspaceRoot: '',
      scope: 'TASK_SCOPE_WORKSPACE',
      kind: 'pty',
      title: t('components.acpAuth.terminalTaskTitle', { name: displayName }),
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
      category: 'TASK_CATEGORY_USER_PTY',
      logFormat: 'TASK_LOG_FORMAT_ANSI_STREAM',
      capabilities: {
        canWriteInput:
          stage !== 'HARNESS_AUTH_STAGE_COMPLETED' && stage !== 'HARNESS_AUTH_STAGE_FAILED',
        canResizeViewport:
          stage !== 'HARNESS_AUTH_STAGE_COMPLETED' && stage !== 'HARNESS_AUTH_STAGE_FAILED',
        canStopDirectly:
          stage !== 'HARNESS_AUTH_STAGE_COMPLETED' && stage !== 'HARNESS_AUTH_STAGE_FAILED',
        canRequestAgentStop: false,
      },
      sourceEngine: 'verdor',
      externalTaskId: '',
      toolCallId: '',
      subagentId: '',
      detectedLocalUrl: '',
      scheduleMeta: null,
      hasExitCode:
        stage === 'HARNESS_AUTH_STAGE_COMPLETED' || stage === 'HARNESS_AUTH_STAGE_FAILED',
      logTruncated: false,
      logSizeBytes: '0',
      finishedUnixMs: '0',
      statusReason: '',
      workingDir: '',
      quickShellSource: 'QUICK_SHELL_SOURCE_UNSPECIFIED',
      transcriptAvailable: false,
      transcriptSizeBytes: '0',
      transcriptTotalLines: 0,
      sourceMessageId: '',
      sourceBlockIndex: 0,
    };
  }, [claimedOwnerClientId, displayName, ptyTaskId, stage, t]);

  // 将认证终端任务同步注册入目标节点分桶，确保 useKeepAliveXterm 的 findTaskInStore 命中并开放键盘输入与尺寸同步
  React.useEffect(() => {
    if (!open || !terminalTask) return;
    const store = useTerminalStore.getState();
    if (typeof store.upsertSessionTask === 'function') {
      const targetNode = authTargetNodeId ?? authTargetNodeIdRef.current ?? undefined;
      const existingOwner =
        (targetNode && targetNode !== 'default'
          ? store.byNode[targetNode]?.viewportOwners[terminalTask.taskId]
          : undefined) ?? store.viewportOwners[terminalTask.taskId];
      const mergedTask =
        existingOwner && !terminalTask.viewportOwnerClientId
          ? { ...terminalTask, viewportOwnerClientId: existingOwner }
          : terminalTask;
      store.upsertSessionTask(mergedTask, targetNode);
    }
  }, [authTargetNodeId, open, terminalTask]);

  const handleCopyUrl = React.useCallback((targetUrl?: string) => {
    const value = targetUrl || authUrl;
    if (!value) return;
    void navigator.clipboard?.writeText(value).then(() => {
      setCopiedUrl(true);
      setTimeout(() => {
        if (mountedRef.current) setCopiedUrl(false);
      }, 1800);
    });
  }, [authUrl]);

  const handleSubmitAuthCode = React.useCallback(
    async (e?: React.FormEvent) => {
      e?.preventDefault();
      const cleaned = authCodeInput.replace(/[\r\n]+/g, '').trim();
      if (!cleaned || !ptyTaskId || submittingCode) return;
      setSubmittingCode(true);
      setCodeSubmitError('');
      const targetNode = authTargetNodeId ?? authTargetNodeIdRef.current ?? undefined;
      try {
        const res = await useTerminalStore
          .getState()
          .writeInput(ptyTaskId, `${cleaned}\r`, targetNode);
        if (!mountedRef.current) return;
        if (res && res.ok === false) {
          setCodeSubmitError(res.message || t('components.acpAuth.codeSubmitFailed'));
          return;
        }
        setCodeSubmitted(true);
        setAuthCodeInput('');
      } catch (err) {
        if (!mountedRef.current) return;
        setCodeSubmitError(
          err instanceof Error ? err.message : t('components.acpAuth.codeSubmitFailed'),
        );
      } finally {
        if (mountedRef.current) {
          setSubmittingCode(false);
        }
      }
    },
    [authCodeInput, authTargetNodeId, ptyTaskId, submittingCode, t],
  );

  const isCompleted = stage === 'HARNESS_AUTH_STAGE_COMPLETED';
  const isFailed = stage === 'HARNESS_AUTH_STAGE_FAILED';
  const isWaitingSelection =
    authMethods.length > 1 && stage === 'HARNESS_AUTH_STAGE_UNSPECIFIED' && !streamRunning;
  const isGuidedCodeAuth =
    providerId.trim().toLowerCase() === 'antigravity' || detectedPastePrompt;
  const shouldShowXterm = !isGuidedCodeAuth || showRawTerminal;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-slot="acp-auth-dialog"
        className={cn(
          'grid-cols-1 max-w-lg overflow-hidden',
          stage === 'HARNESS_AUTH_STAGE_TERMINAL_REQUIRED' &&
            ptyTaskId &&
            (shouldShowXterm ? 'max-w-2xl' : 'max-w-xl'),
        )}
      >
        <DialogHeader className="min-w-0">
          <DialogTitle className="flex min-w-0 items-center gap-2">
            <HarnessBrandIcon
              kind={String(harnessKind)}
              providerId={providerId}
              iconKey={iconKey}
              size={18}
              framed
            />
            <span className="truncate">
              {accountLabel
                ? t('components.acpAuth.titleWithAccount', {
                    name: displayName,
                    account: accountLabel,
                  })
                : t('components.acpAuth.title', { name: displayName })}
            </span>
          </DialogTitle>
          <DialogDescription>
            {t('components.acpAuth.description', { name: displayName })}
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-3.5 py-1">
          {/* 多认证方式选择器 */}
          {authMethods.length > 1 ? (
            <div data-slot="acp-auth-methods" className="space-y-1.5">
              <div className="text-[12px] font-medium text-foreground">
                {t('components.acpAuth.selectMethodLabel')}
              </div>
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
                          ? 'border-emphasis bg-emphasis/8 text-foreground'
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
                    {t('components.acpAuth.startAuthButton')}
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
              <Loader2 className="size-4 shrink-0 text-emphasis spin-slow" strokeWidth={1.75} />
              <span>
                {statusMessage ||
                  (stage === 'HARNESS_AUTH_STAGE_VERIFYING'
                    ? t('components.acpAuth.verifyingFallback')
                    : t('components.acpAuth.preparingFallback'))}
              </span>
            </div>
          )}

          {/* 浏览器授权链接阶段 */}
          {stage === 'HARNESS_AUTH_STAGE_URL_REQUIRED' && authUrl ? (
            <div
              data-slot="acp-auth-url-panel"
              className="min-w-0 space-y-3 overflow-hidden rounded-lg border border-emphasis/30 bg-emphasis/5 p-3.5"
            >
              <div className="text-[12.5px] font-medium text-foreground">
                {statusMessage || t('components.acpAuth.urlPromptFallback')}
              </div>
              <div className="flex w-full min-w-0 items-center gap-2 rounded-md border border-border bg-background px-2.5 py-1.5">
                <code className="block min-w-0 flex-1 truncate font-mono text-[11.5px] text-foreground select-text">
                  {authUrl}
                </code>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="shrink-0"
                  onClick={() => handleCopyUrl(authUrl)}
                  aria-label={t('components.acpAuth.copyUrlAria')}
                >
                  {copiedUrl ? (
                    <Check className="size-3.5 text-emphasis" strokeWidth={2} />
                  ) : (
                    <Copy className="size-3.5" strokeWidth={1.75} />
                  )}
                  <span>
                    {copiedUrl
                      ? t('components.acpAuth.copied')
                      : t('components.acpAuth.copy')}
                  </span>
                </Button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11.5px] text-muted-foreground">
                  {t('components.acpAuth.urlAutoVerifyHint')}
                </span>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => openExternalBrowserUrl(authUrl)}
                >
                  <ExternalLink className="size-3.5" strokeWidth={1.75} />
                  {t('components.acpAuth.openBrowserButton')}
                </Button>
              </div>
            </div>
          ) : null}

          {/* 交互式终端登录阶段 */}
          {stage === 'HARNESS_AUTH_STAGE_TERMINAL_REQUIRED' && terminalTask ? (
            <div data-slot="acp-auth-terminal-panel" className="min-w-0 space-y-3">
              {isGuidedCodeAuth ? (
                <div data-slot="acp-auth-guided-code-panel" className="min-w-0 space-y-3">
                  {/* 第 1 步：打开授权链接 */}
                  <div className="min-w-0 space-y-2.5 overflow-hidden rounded-lg border border-emphasis/30 bg-emphasis/5 p-3.5">
                    <div className="text-[12.5px] font-medium text-foreground">
                      {t('components.acpAuth.guidedStep1Title')}
                    </div>
                    {detectedPtyUrl ? (
                      <>
                        <div className="flex w-full min-w-0 items-center gap-2 rounded-md border border-border bg-background px-2.5 py-1.5">
                          <code
                            data-slot="acp-auth-detected-url"
                            className="block min-w-0 flex-1 truncate font-mono text-[11.5px] text-foreground select-text"
                          >
                            {detectedPtyUrl}
                          </code>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="shrink-0"
                            data-slot="acp-auth-copy-detected-url-btn"
                            onClick={() => handleCopyUrl(detectedPtyUrl)}
                            aria-label={t('components.acpAuth.copyUrlAria')}
                          >
                            {copiedUrl ? (
                              <Check className="size-3.5 text-emphasis" strokeWidth={2} />
                            ) : (
                              <Copy className="size-3.5" strokeWidth={1.75} />
                            )}
                            <span>
                              {copiedUrl
                                ? t('components.acpAuth.copied')
                                : t('components.acpAuth.copy')}
                            </span>
                          </Button>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="min-w-0 flex-1 text-[11.5px] text-muted-foreground">
                            {t('components.acpAuth.guidedStep1Hint')}
                          </span>
                          <Button
                            type="button"
                            size="sm"
                            className="shrink-0"
                            data-slot="acp-auth-open-detected-url-btn"
                            onClick={() => openExternalBrowserUrl(detectedPtyUrl)}
                          >
                            <ExternalLink className="size-3.5" strokeWidth={1.75} />
                            {t('components.acpAuth.openBrowserButton')}
                          </Button>
                        </div>
                      </>
                    ) : (
                      <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
                        <Loader2 className="size-3.5 shrink-0 text-emphasis spin-slow" strokeWidth={1.75} />
                        <span>{t('components.acpAuth.fetchingUrlStatus')}</span>
                      </div>
                    )}
                  </div>

                  {/* 第 2 步：粘贴授权码或完整回调链接并提交 */}
                  <form
                    onSubmit={(e) => void handleSubmitAuthCode(e)}
                    className="min-w-0 space-y-2 overflow-hidden rounded-lg border border-border bg-card/60 p-3.5"
                  >
                    <label
                      htmlFor="acp-auth-code-input"
                      className="block text-[12.5px] font-medium text-foreground"
                    >
                      {t('components.acpAuth.guidedStep2Title')}
                    </label>
                    <div className="flex w-full min-w-0 items-center gap-2">
                      <input
                        id="acp-auth-code-input"
                        type="text"
                        value={authCodeInput}
                        disabled={submittingCode}
                        onChange={(e) => {
                          setAuthCodeInput(e.target.value);
                          if (codeSubmitError) setCodeSubmitError('');
                          if (codeSubmitted) setCodeSubmitted(false);
                        }}
                        placeholder={t('components.acpAuth.codeInputPlaceholder')}
                        data-slot="acp-auth-code-input"
                        className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 font-mono text-[12px] text-foreground select-text focus:outline-none focus:ring-1 focus:ring-primary/45 disabled:opacity-60"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        disabled={!authCodeInput.trim() || submittingCode}
                        data-slot="acp-auth-code-submit-btn"
                        className="h-9 shrink-0 px-3"
                      >
                        {submittingCode ? (
                          <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} />
                        ) : (
                          <CornerDownLeft className="size-3.5" strokeWidth={1.75} />
                        )}
                        <span>
                          {submittingCode
                            ? t('components.acpAuth.submittingCode')
                            : t('components.acpAuth.completeLoginButton')}
                        </span>
                      </Button>
                    </div>
                    {codeSubmitted ? (
                      <div
                        data-slot="acp-auth-code-submitted"
                        className="flex items-center gap-2 text-[12px] text-emphasis"
                      >
                        <Loader2 className="size-3.5 shrink-0 spin-slow" strokeWidth={1.75} />
                        <span>{t('components.acpAuth.codeSubmittedStatus')}</span>
                      </div>
                    ) : null}
                    {codeSubmitError ? (
                      <div
                        role="alert"
                        data-slot="acp-auth-code-submit-error"
                        className="flex items-center gap-1.5 text-[12px] text-destructive"
                      >
                        <AlertCircle className="size-3.5 shrink-0" strokeWidth={1.75} />
                        <span>{presentError(codeSubmitError).message}</span>
                      </div>
                    ) : null}
                  </form>

                  {/* 折叠的原始认证输出入口 */}
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      data-slot="acp-auth-toggle-raw-terminal-btn"
                      onClick={() => setShowRawTerminal((prev) => !prev)}
                      className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground tx-fast hover:text-foreground cursor-pointer"
                    >
                      {showRawTerminal ? (
                        <ChevronUp className="size-3.5" strokeWidth={1.75} />
                      ) : (
                        <ChevronDown className="size-3.5" strokeWidth={1.75} />
                      )}
                      <span>
                        {showRawTerminal
                          ? t('components.acpAuth.collapseRawOutput')
                          : t('components.acpAuth.expandRawOutput')}
                      </span>
                    </button>
                    {showRawTerminal ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={claimingViewport}
                        data-slot="acp-auth-viewport-claim-btn"
                        onClick={() => void claimAuthViewport(terminalTask.taskId)}
                      >
                        {claimingViewport
                          ? t('components.acpAuth.claimingViewport')
                          : t('components.acpAuth.claimViewport')}
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2 text-[12px] text-muted-foreground">
                  <span>{statusMessage || t('components.acpAuth.terminalPromptFallback')}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={claimingViewport}
                    data-slot="acp-auth-viewport-claim-btn"
                    onClick={() => void claimAuthViewport(terminalTask.taskId)}
                  >
                    {claimingViewport
                      ? t('components.acpAuth.claimingViewport')
                      : t('components.acpAuth.claimViewport')}
                  </Button>
                </div>
              )}

              {shouldShowXterm && viewportClaimError ? (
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
                    {t('components.acpAuth.retryClaim')}
                  </Button>
                </div>
              ) : null}
              {shouldShowXterm ? (
                <div
                  data-slot="acp-auth-xterm-container"
                  className="h-[280px] overflow-hidden rounded-lg border border-border select-text"
                >
                  <XtermViewport
                    task={terminalTask}
                    nodeId={authTargetNodeId ?? undefined}
                    visible={open}
                    canAttach={true}
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 完成态 */}
          {isCompleted ? (
            <div className="space-y-2.5">
              <div
                data-slot="acp-auth-completed"
                className="flex items-center gap-2.5 rounded-lg border border-emphasis/35 bg-emphasis/8 px-3.5 py-3 text-[12.5px] text-foreground"
              >
                <CheckCircle2 className="size-4 shrink-0 text-emphasis" strokeWidth={2} />
                <span>
                  {observedIdentity
                    ? t('components.acpAuth.completedWithIdentity', {
                        message:
                          statusMessage ||
                          t('components.acpAuth.completedFallback', { name: displayName }),
                        identity: observedIdentity,
                      })
                    : statusMessage ||
                      t('components.acpAuth.completedFallback', { name: displayName })}
                </span>
              </div>
              {duplicateAccountLabel ? (
                <div
                  data-slot="acp-auth-duplicate-warning"
                  className="flex items-start gap-2.5 rounded-lg border border-amber/35 bg-amber/10 px-3.5 py-2.5 text-[12px] text-foreground"
                >
                  <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber" strokeWidth={1.75} />
                  <span className="leading-5">
                    {t('components.acpAuth.duplicateWarning', { label: duplicateAccountLabel })}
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
                {presentError(
                  errorText || statusMessage || t('components.acpAuth.failedGenericFallback'),
                ).message}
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
              {t('components.acpAuth.retryButton')}
            </Button>
          ) : null}
          <Button
            type="button"
            variant={isCompleted ? 'default' : 'outline'}
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            {isCompleted ? t('components.acpAuth.doneButton') : t('components.acpAuth.closeButton')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
AcpAuthDialog.displayName = 'AcpAuthDialog';
