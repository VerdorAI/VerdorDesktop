/**
 * `[Renderer]` 项目管理画板右侧原地直聊面板（Wave 3B · 严格复用输入舱与时间线，零 RightSide）。
 *
 * @remarks
 * - 新建直聊态（`sessionId === null`）：复用真实 {@link ComposerBar} 与 `runSessionBootstrapStream`，
 *   使用局部 `scopedRepoIds` 控制「本次带入」范围，绝不污染首页全局 `useProjectStore.draftRepoIds`；
 *   建会并确认首条消息送达后，经 `onSessionCreated` 原地切入会话直聊态，不离开 `/projects` 路由；
 * - 进行中 / 已有对话直聊态（`sessionId !== null`）：直接挂载 `<SessionChatPage embeddedInWorkspace />`，
 *   拦截所有尝试打开右侧面板的入口，点击变更统计切回画板「变更」页签。
 */

import * as React from 'react';
import { ChevronLeft } from 'lucide-react';
import type {
  BootstrapAuthRequiredEvent__Output,
  HarnessAuthMethod__Output,
  HarnessKind,
  SessionSummary__Output,
  TurnAttachmentInput,
} from '@shared/types/index';
import { AuthGuideCard } from '@/features/approval';
import { LabelTrashDropDock } from '@/components/label-drag';
import {
  SessionChatPage,
  sanitizeBootstrapCopyText,
} from '@/features/chat-timeline';
import {
  ComposerBar,
  applyDraftSkillSelection,
  buildProviderCatalog,
  isAuthRequiredError,
  type ComposerSubmitOutcome,
  type NamedProviderEntry,
} from '@/features/composer';
import {
  consumeDraft,
  readDraft,
  releaseDraftFilesPreviewUrls,
  restoreDraftIfEmpty,
  sessionDraftKey,
  updateDraft,
  useComposerDraft,
  type ComposerDraft,
} from '@/features/composer/composerDraft';
import {
  rememberDraftModelPreference,
  rememberProviderSelection,
  restoreDraftProvider,
} from '@/features/composer/providerCatalog';
import { AcpAuthDialog } from '@/features/settings';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import {
  runSessionBootstrapStream,
  useSessionStore,
} from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useOpenProjectsHub } from './navigation';
import type { WorkspaceInlineChatPaneProps } from './types';
import { buildDefaultChatScopeRepoIds } from './workspaceCanvasHelpers';

// ==============================
// 私有建会辅助状态类型
// ==============================

interface InlineDraftSubmitPayload {
  readonly prompt: string;
  readonly markup?: string;
  readonly mentions: string[];
  readonly attachments?: TurnAttachmentInput[];
  readonly harnessKind: HarnessKind;
  readonly providerId?: string;
  readonly accountId?: string;
  readonly modelProvider?: string;
  readonly modelId?: string;
  readonly harnessOptions?: Record<string, string>;
  readonly selectedSkillNames?: readonly string[];
  readonly availableSkillNames?: readonly string[];
}

interface FrozenInlineTurn {
  readonly draft: ComposerDraft;
  readonly payload: InlineDraftSubmitPayload;
  readonly model: Pick<InlineDraftSubmitPayload, 'modelProvider' | 'modelId'>;
  readonly firstMessage: string;
  readonly workspaceRoot: string;
  readonly repoIds: readonly string[];
  readonly title: string;
  readonly providerName: string;
}

interface InlineAuthGuideState {
  readonly providerId?: string;
  readonly providerName: string;
  readonly reason: string;
  readonly authUrl?: string;
  readonly authMethods?: readonly HarnessAuthMethod__Output[];
}

const HTTP_URL_REGEX = /https?:\/\/[^\s"'<>)]+/i;

function extractSafeAuthUrl(rawText: string | undefined): string | undefined {
  const msg = (rawText ?? '').trim();
  if (!msg) return undefined;
  return msg.match(HTTP_URL_REGEX)?.[0];
}

function sanitizeAuthGuideReason(rawText: string | undefined, fallback: string): string {
  const cleaned = sanitizeBootstrapCopyText(rawText)
    .replace(HTTP_URL_REGEX, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\uFF1A:\uFF0C,\u3002\s]+|[\uFF1A:\uFF0C,\s]+$/g, '')
    .trim();
  return cleaned || fallback;
}

// ==============================
// 导出工作区原地直聊组件
// ==============================

/**
 * `[Renderer]` 工作区画板右侧原地直接对话面板（严格无 RightSide）。
 */
export const WorkspaceInlineChatPane: React.FC<WorkspaceInlineChatPaneProps> = ({
  workspace,
  workspaceNodeId,
  repos,
  focusRepoId,
  sessionId,
  onExitChat,
  onSessionCreated,
  onOpenChangesTab,
}) => {
  const { t } = useAppTranslation('projects');
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const targetNodeId = (workspaceNodeId ?? '').trim() || activeNodeId || endpointAddress || 'default';
  const targetDevice = devicesById[targetNodeId];
  const fallbackHarnesses = useConnectionStore((s) => s.connection.harnesses);
  const harnesses = targetDevice?.harnesses?.length ? targetDevice.harnesses : fallbackHarnesses;
  const nodeKey = targetNodeId;

  const isNodeUnsupported = useProjectStore((s) => s.isNodeUnsupported);
  const legacyDaemonMode = isNodeUnsupported(targetNodeId);

  const sessions = useSessionStore((s) => s.sessions);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const selectSession = useSessionStore((s) => s.selectSession);
  const finalizeCreatedSession = useSessionStore((s) => s.finalizeCreatedSession);
  const sendCommand = useSessionStore((s) => s.sendCommand);

  const openSettingsModal = useUiStore((s) => s.openSettingsModal);
  const openProjectsHub = useOpenProjectsHub();

  const registeredRepoIds = React.useMemo(() => repos.map((r) => r.repoId), [repos]);

  // 局部作用域项目多选，严禁读写首页全局 useProjectStore.draftRepoIds
  const [scopedRepoIds, setScopedRepoIds] = React.useState<string[]>(() =>
    buildDefaultChatScopeRepoIds(workspace, registeredRepoIds, focusRepoId),
  );

  React.useEffect(() => {
    setScopedRepoIds(buildDefaultChatScopeRepoIds(workspace, registeredRepoIds, focusRepoId));
  }, [focusRepoId, registeredRepoIds, workspace.workspaceId, workspace.repoIds]);

  const scopedRepos = React.useMemo(() => {
    const selectedSet = new Set(scopedRepoIds);
    return repos.filter((r) => selectedSet.has(r.repoId));
  }, [repos, scopedRepoIds]);

  const primaryWorkspaceRoot = scopedRepos[0]?.originRootPath ?? repos[0]?.originRootPath ?? '';

  // 会话态确保同步选中目标会话（绑定所属设备节点；项目页内嵌直聊无 RightSide，显式豁免入场门禁）
  React.useEffect(() => {
    if (!sessionId) return;
    if (activeSessionId !== sessionId) {
      void selectSession(
        sessionId,
        targetNodeId !== 'default' ? targetNodeId : undefined,
        { entranceMode: 'none' },
      );
    }
  }, [activeSessionId, selectSession, sessionId, targetNodeId]);

  const activeSessionSummary = React.useMemo(
    () => (sessionId ? sessions.find((s) => s.sessionId === sessionId) ?? null : null),
    [sessionId, sessions],
  );

  // ---- 新建态 Provider / 草稿 / 流式建会 ----

  const providerCatalog = React.useMemo(() => buildProviderCatalog(harnesses), [harnesses]);
  const defaultProvider = React.useMemo(
    () =>
      providerCatalog.find((p) => p.available && p.authStatus === 'ready') ??
      providerCatalog.find((p) => p.authStatus === 'auth_required') ??
      providerCatalog[0],
    [providerCatalog],
  );
  const restoredProvider = React.useMemo(
    () => restoreDraftProvider(providerCatalog, defaultProvider, nodeKey),
    [defaultProvider, nodeKey, providerCatalog],
  );

  const [selectedHarness, setSelectedHarness] = React.useState<HarnessKind>(
    restoredProvider?.harnessKind ?? defaultProvider?.harnessKind ?? 'HARNESS_KIND_BAMBOO',
  );
  const [selectedProviderId, setSelectedProviderId] = React.useState<string>(
    restoredProvider?.providerId ?? defaultProvider?.providerId ?? 'bamboo',
  );
  const userPickedProviderRef = React.useRef(false);

  React.useEffect(() => {
    const hasSelected = providerCatalog.some(
      (p) =>
        p.providerId.toLowerCase() === selectedProviderId.toLowerCase() &&
        (p.available || p.authStatus === 'auth_required'),
    );
    if (providerCatalog.length > 0 && (!hasSelected || !userPickedProviderRef.current)) {
      const target = restoredProvider ?? defaultProvider;
      if (target) {
        setSelectedProviderId(target.providerId);
        setSelectedHarness(target.harnessKind);
      }
    }
  }, [defaultProvider, providerCatalog, restoredProvider, selectedProviderId]);

  const draftKey = `workspace-inline:${nodeKey}:${workspace.workspaceId}`;
  const { markup: draftMarkup } = useComposerDraft(draftKey);
  const setDraftMarkup = React.useCallback(
    (markup: string) => {
      updateDraft(draftKey, { markup });
    },
    [draftKey],
  );

  const [syncVersion, setSyncVersion] = React.useState(0);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [authGuide, setAuthGuide] = React.useState<InlineAuthGuideState | null>(null);
  const [authDialogOpen, setAuthDialogOpen] = React.useState(false);
  const [frozenTurn, setFrozenTurn] = React.useState<FrozenInlineTurn | null>(null);

  const activeTokenRef = React.useRef(0);
  const activeStreamRef = React.useRef<{ cancel: () => void } | null>(null);
  const pendingOutcomeResolveRef = React.useRef<((outcome: ComposerSubmitOutcome) => void) | null>(
    null,
  );

  const settleSubmitOutcome = React.useCallback((outcome: ComposerSubmitOutcome) => {
    const resolve = pendingOutcomeResolveRef.current;
    pendingOutcomeResolveRef.current = null;
    resolve?.(outcome);
  }, []);

  React.useEffect(() => {
    return () => {
      activeTokenRef.current += 1;
      activeStreamRef.current?.cancel();
      activeStreamRef.current = null;
      settleSubmitOutcome('skipped');
    };
  }, [draftKey, settleSubmitOutcome]);

  const cleanupUnstartedSession = React.useCallback(async (createdSessionId: string) => {
    const baseClient = getVerdorClient();
    const scopedClient =
      targetNodeId !== 'default' && typeof baseClient.forNode === 'function'
        ? baseClient.forNode(targetNodeId)
        : baseClient;
    if (typeof scopedClient.deleteSession === 'function') {
      try {
        await scopedClient.deleteSession({ sessionId: createdSessionId });
      } catch {
        // 忽略回收异常
      }
    }
    void useSessionStore
      .getState()
      .refreshSessions('', '', targetNodeId !== 'default' ? targetNodeId : undefined);
  }, [targetNodeId]);

  const launchBootstrapStream = React.useCallback(
    (frozen: FrozenInlineTurn) => {
      activeStreamRef.current?.cancel();
      const token = ++activeTokenRef.current;
      setSubmitting(true);
      setError(null);
      setAuthGuide(null);

      const handle = runSessionBootstrapStream(
        {
          workspaceRoot: legacyDaemonMode ? frozen.workspaceRoot : '',
          ...(legacyDaemonMode ? {} : { repoIds: [...frozen.repoIds] }),
          workspaceId: workspace.workspaceId,
          harnessKind: frozen.payload.harnessKind,
          ...(frozen.payload.providerId ? { providerId: frozen.payload.providerId } : {}),
          ...(frozen.payload.accountId ? { accountId: frozen.payload.accountId } : {}),
          ...frozen.model,
          ...(frozen.payload.harnessOptions &&
          Object.keys(frozen.payload.harnessOptions).length > 0
            ? { harnessOptions: frozen.payload.harnessOptions }
            : {}),
          title: frozen.title,
          titleIsPreview: true,
          deferHarnessOpen: true,
        },
        {
          onStepsChange: () => {},
          onAuthRequired: (authEv: BootstrapAuthRequiredEvent__Output) => {
            if (activeTokenRef.current !== token) return;
            activeStreamRef.current = null;
            setSubmitting(false);
            settleSubmitOutcome('failed');
            setAuthGuide({
              providerId: authEv.providerId || frozen.payload.providerId || selectedProviderId,
              providerName: authEv.providerName || frozen.providerName,
              reason: sanitizeAuthGuideReason(authEv.reason, t('inlineChat.authReasonFallback')),
              authUrl: authEv.authUrl || extractSafeAuthUrl(authEv.reason),
              authMethods: authEv.authMethods ?? [],
            });
          },
          onError: (err) => {
            if (activeTokenRef.current !== token) return;
            activeStreamRef.current = null;
            setSubmitting(false);
            settleSubmitOutcome('failed');
            if (isAuthRequiredError(err)) {
              setAuthGuide({
                providerId: frozen.payload.providerId || selectedProviderId,
                providerName: frozen.providerName,
                reason: sanitizeAuthGuideReason(err.message, t('inlineChat.authReasonFallback')),
                authUrl: extractSafeAuthUrl(err.message),
              });
              return;
            }
            setError(sanitizeBootstrapCopyText(presentError(err).message) || t('inlineChat.sendFailed'));
            setFrozenTurn(null);
          },
          onReady: (created: SessionSummary__Output) => {
            if (activeTokenRef.current !== token) return;
            activeStreamRef.current = null;

            void (async () => {
              const clientCmdId =
                typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                  ? crypto.randomUUID()
                  : `cmd-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

              try {
                // 先登记乐观首轮再水合会话，切入直聊后首帧立刻展示用户消息与心跳状态。
                useSessionStore.getState().recordOptimisticUserTurn({
                  sessionId: created.sessionId,
                  clientCmdId,
                  prompt: frozen.firstMessage,
                  mentions: frozen.payload.mentions,
                  attachments: frozen.payload.attachments,
                });

                await finalizeCreatedSession(
                  created,
                  frozen.workspaceRoot,
                  frozen.firstMessage,
                  targetNodeId !== 'default' ? targetNodeId : undefined,
                  { entranceMode: 'none' },
                );
                if (activeTokenRef.current !== token) {
                  useSessionStore
                    .getState()
                    .rollbackOptimisticUserTurn(created.sessionId, clientCmdId);
                  void cleanupUnstartedSession(created.sessionId);
                  return;
                }

                const committedProviderId = frozen.payload.providerId || selectedProviderId;
                const committedModelValue =
                  frozen.model.modelProvider && frozen.model.modelId
                    ? `${frozen.model.modelProvider}::${frozen.model.modelId}`
                    : frozen.model.modelId || created.modelId || '';
                rememberProviderSelection(committedProviderId, nodeKey);
                if (committedModelValue) {
                  rememberDraftModelPreference(committedProviderId, committedModelValue, nodeKey, {
                    rememberProvider: true,
                  });
                }

                const capturedDraftKey = draftKey;
                const capturedFrozenDraft = frozen.draft;
                const createdSessionDraftKey = sessionDraftKey(nodeKey, created.sessionId);
                consumeDraft(capturedDraftKey, capturedFrozenDraft, { keepPreviewUrls: true });
                setSyncVersion((v) => v + 1);
                setSubmitting(false);
                setFrozenTurn(null);
                settleSubmitOutcome('sent');
                onSessionCreated(created.sessionId);

                const submitTurnPayload = {
                  prompt: frozen.payload.prompt,
                  mentions: [...frozen.payload.mentions],
                  ...(frozen.payload.attachments && frozen.payload.attachments.length > 0
                    ? { attachments: [...frozen.payload.attachments] }
                    : {}),
                  ...frozen.model,
                };

                void (async () => {
                  try {
                    await applyDraftSkillSelection(
                      created.sessionId,
                      frozen.payload.selectedSkillNames,
                      frozen.payload.availableSkillNames,
                    );
                    let confirmedTurnId = '';
                    try {
                      const ack = await sendCommand({
                        sessionId: created.sessionId,
                        clientCmdId,
                        submitTurn: submitTurnPayload,
                      });
                      if (ack?.status === 'COMMAND_ACK_STATUS_REJECTED') {
                        throw new Error(ack.message || t('inlineChat.sendRejected'));
                      }
                      confirmedTurnId = ack?.turnId?.trim() ?? '';
                    } catch (sendErr) {
                      const reconciled = await useSessionStore
                        .getState()
                        .getCommandResult(created.sessionId, clientCmdId)
                        .catch(() => null);
                      const reconciledPersistedTurn = Boolean(
                        reconciled?.found &&
                          (reconciled.turnId?.trim() || (reconciled.seq && reconciled.seq !== '0')),
                      );
                      const confirmedViaReconcile = Boolean(
                        reconciled?.found &&
                          reconciled.operationState !== 'COMMAND_OPERATION_STATE_REJECTED' &&
                          (reconciled.operationState !== 'COMMAND_OPERATION_STATE_FAILED' ||
                            reconciledPersistedTurn),
                      );
                      if (!confirmedViaReconcile) {
                        throw sendErr;
                      }
                      confirmedTurnId = reconciled?.turnId?.trim() ?? '';
                    }
                    if (confirmedTurnId) {
                      useSessionStore.getState().recordOptimisticUserTurn({
                        sessionId: created.sessionId,
                        turnId: confirmedTurnId,
                        clientCmdId,
                        prompt: frozen.firstMessage,
                        mentions: frozen.payload.mentions,
                        attachments: frozen.payload.attachments,
                      });
                    }
                    releaseDraftFilesPreviewUrls(capturedDraftKey, capturedFrozenDraft.files);
                    releaseDraftFilesPreviewUrls(createdSessionDraftKey, capturedFrozenDraft.files);
                  } catch (sendErr) {
                    useSessionStore
                      .getState()
                      .rollbackOptimisticUserTurn(created.sessionId, clientCmdId);
                    restoreDraftIfEmpty(createdSessionDraftKey, {
                      markup: capturedFrozenDraft.markup,
                      files: capturedFrozenDraft.files,
                    });
                    useUiStore
                      .getState()
                      .pushToast(
                        sanitizeBootstrapCopyText(presentError(sendErr).message) || t('inlineChat.sendFailed'),
                        'error',
                      );
                  }
                })();
              } catch (sendErr) {
                if (activeTokenRef.current !== token) return;
                useSessionStore
                  .getState()
                  .rollbackOptimisticUserTurn(created.sessionId, clientCmdId);
                void cleanupUnstartedSession(created.sessionId);
                setSubmitting(false);
                settleSubmitOutcome('failed');
                setError(
                  sanitizeBootstrapCopyText(presentError(sendErr).message) || t('inlineChat.sendFailed'),
                );
              }
            })();
          },
        },
        targetNodeId !== 'default' ? targetNodeId : undefined,
      );

      activeStreamRef.current = handle;
    },
    [
      cleanupUnstartedSession,
      draftKey,
      finalizeCreatedSession,
      legacyDaemonMode,
      nodeKey,
      onSessionCreated,
      selectedProviderId,
      sendCommand,
      settleSubmitOutcome,
      t,
      workspace.workspaceId,
    ],
  );

  const handleSubmitDraft = React.useCallback(
    (payload: InlineDraftSubmitPayload): Promise<ComposerSubmitOutcome> => {
      if (submitting) return Promise.resolve('skipped');
      const trimmedPrompt = payload.prompt.trim();
      if (!trimmedPrompt && !(payload.attachments && payload.attachments.length > 0)) {
        return Promise.resolve('skipped');
      }

      const matchedProvider = providerCatalog.find(
        (p) =>
          p.providerId.toLowerCase() === (payload.providerId || selectedProviderId).toLowerCase(),
      );
      const titlePreview =
        trimmedPrompt.length > 24 ? `${trimmedPrompt.slice(0, 24)}…` : trimmedPrompt || t('inlineChat.newChatTitle');
      const frozen: FrozenInlineTurn = {
        draft: readDraft(draftKey),
        payload,
        model: {
          ...(payload.modelProvider ? { modelProvider: payload.modelProvider } : {}),
          ...(payload.modelId ? { modelId: payload.modelId } : {}),
        },
        firstMessage: trimmedPrompt,
        workspaceRoot: primaryWorkspaceRoot,
        repoIds: [...scopedRepoIds],
        title: titlePreview,
        providerName: matchedProvider?.displayName || t('inlineChat.currentAgentFallback'),
      };
      setFrozenTurn(frozen);

      return new Promise<ComposerSubmitOutcome>((resolve) => {
        pendingOutcomeResolveRef.current = resolve;
        launchBootstrapStream(frozen);
      });
    },
    [
      draftKey,
      launchBootstrapStream,
      primaryWorkspaceRoot,
      providerCatalog,
      scopedRepoIds,
      selectedProviderId,
      submitting,
      t,
    ],
  );

  const handleSelectProvider = React.useCallback((provider: NamedProviderEntry) => {
    userPickedProviderRef.current = true;
    setSelectedProviderId(provider.providerId);
    setSelectedHarness(provider.harnessKind);
  }, []);

  const handleToggleScopeRepo = React.useCallback((repoId: string) => {
    setScopedRepoIds((prev) =>
      prev.includes(repoId) ? prev.filter((id) => id !== repoId) : [...prev, repoId],
    );
  }, []);

  const quickPrompts = React.useMemo(
    () =>
      repos.length > 0
        ? [
            t('inlineChat.quickPromptDiff'),
            t('inlineChat.quickPromptAlign'),
            t('inlineChat.quickPromptTasks'),
          ]
        : [t('inlineChat.quickPromptPlan'), t('inlineChat.quickPromptChecklist')],
    [repos.length, t],
  );

  const activeSessionMountCount = React.useMemo(() => {
    if (!activeSessionSummary) return scopedRepos.length;
    return (activeSessionSummary.mountedRepos ?? []).filter((m) => m.status !== 'detached').length;
  }, [activeSessionSummary, scopedRepos.length]);

  const headerProjectLabel = sessionId
    ? activeSessionMountCount > 0
      ? t('inlineChat.includedCount', { count: activeSessionMountCount })
      : t('inlineChat.includedNone')
    : scopedRepos.length > 0
      ? t('inlineChat.includedCount', { count: scopedRepos.length })
      : t('inlineChat.includedNone');

  const authTopDock = authGuide ? (
    <AuthGuideCard
      providerName={authGuide.providerName}
      reason={authGuide.reason}
      authUrl={authGuide.authUrl}
      busy={submitting}
      onStartInteractiveAuth={
        authGuide.providerId && (authGuide.authMethods?.length ?? 0) > 0
          ? () => setAuthDialogOpen(true)
          : undefined
      }
      onResumeSubmit={() => {
        if (frozenTurn) launchBootstrapStream(frozenTurn);
      }}
      onDismiss={() => setAuthGuide(null)}
    />
  ) : null;

  return (
    <section
      data-slot="workspace-inline-chat-pane"
      aria-label={activeSessionSummary?.title || t('inlineChat.paneAriaFallback')}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* 子栏：返回 + 标题 + 已带入项目数（严禁任何 RightSide / 看板开关） */}
      <div
        data-slot="workspace-inline-chat-header"
        className="flex min-h-[52px] shrink-0 items-center justify-between gap-3 border-b border-border/55 px-6 py-2.5"
      >
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            data-slot="workspace-chat-back-btn"
            onClick={onExitChat}
            className="-ml-1.5 inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[12.5px] font-medium text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
          >
            <ChevronLeft className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('inlineChat.back')}</span>
          </button>
          <span className="truncate text-[14.5px] font-medium text-foreground">
            {sessionId ? activeSessionSummary?.title || t('common.chatFallback') : t('inlineChat.newChatTitle')}
          </span>
        </div>

        <span className="shrink-0 text-[12px] text-muted-foreground">{headerProjectLabel}</span>
      </div>

      {/* 主区域：进行中会话直聊 vs 新建直聊 */}
      {sessionId ? (
        <SessionChatPage
          sessionId={sessionId}
          embeddedInWorkspace
          onOpenDiff={() => onOpenChangesTab()}
          onOpenCheckpoints={() => onOpenChangesTab()}
          composerProps={{
            onOpenProjectSettings: () => openProjectsHub({ view: 'library' }),
          }}
          className="min-h-0 flex-1"
        />
      ) : (
        <div
          data-slot="workspace-inline-chat-new"
          className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-8 pb-16"
        >
          <LabelTrashDropDock />
          <div className="flex w-full max-w-[740px] flex-col gap-3">
            <div className="mb-2 text-center">
              <div className="mb-3 inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
                <span>
                  {workspace.name}
                  {scopedRepos.length > 0 ? ` · ${t('common.projectCount', { count: scopedRepos.length })}` : ''}
                </span>
              </div>
              <h2 className="font-serif text-[28px] font-medium leading-snug tracking-[0.015em] text-foreground">
                {t('inlineChat.greeting')}
              </h2>
              <p className="mt-1.5 text-[13.5px] text-muted-foreground">
                {t('inlineChat.greetingSubtitle')}
              </p>
            </div>

            <ComposerBar
              mode="welcome"
              sessionId={null}
              draftKey={draftKey}
              workspaceRoot={primaryWorkspaceRoot}
              draftMarkup={draftMarkup}
              syncVersion={syncVersion}
              onDraftMarkupChange={(next) => {
                setDraftMarkup(next);
                if (error) setError(null);
              }}
              selectedHarnessKind={selectedHarness}
              onHarnessChange={setSelectedHarness}
              selectedProviderId={selectedProviderId}
              onProviderChange={handleSelectProvider}
              onSubmitDraft={handleSubmitDraft}
              topDockSlot={authTopDock}
              submitting={submitting}
              showContextStrip={false}
              autoFocus
              placeholder={t('inlineChat.composerPlaceholder')}
              onOpenProjectSettings={() => openProjectsHub({ view: 'library' })}
              onOpenSettings={() => openSettingsModal('agents')}
              className="w-full"
            />

            {error ? (
              <div
                role="alert"
                className="rounded-lg border border-destructive/30 bg-destructive/8 px-3.5 py-2 text-[12.5px] text-destructive"
              >
                {error}
              </div>
            ) : null}

            {/* 工作区局部「本次带入」项目胶囊 */}
            {repos.length > 0 ? (
              <div
                data-slot="workspace-chat-scope-strip"
                className="flex flex-wrap items-center gap-1.5 px-1 pt-0.5"
              >
                <span className="mr-1 text-[11.5px] text-muted-foreground">{t('inlineChat.scopeLabel')}</span>
                {repos.map((repo) => {
                  const checked = scopedRepoIds.includes(repo.repoId);
                  return (
                    <button
                      key={repo.repoId}
                      type="button"
                      data-slot="workspace-chat-scope-btn"
                      aria-pressed={checked}
                      disabled={submitting}
                      onClick={() => handleToggleScopeRepo(repo.repoId)}
                      className={cn(
                        'h-6 cursor-pointer rounded-full border px-2.5 text-[11.5px] tx-fast',
                        checked
                          ? 'border-emphasis/45 bg-emphasis/12 font-medium text-emphasis'
                          : 'border-border bg-transparent text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                      )}
                    >
                      {repo.displayName}
                    </button>
                  );
                })}
              </div>
            ) : null}

            {/* 无边框极简起步提示 */}
            <div className="mt-2 flex flex-wrap justify-center gap-2">
              {quickPrompts.map((promptText) => (
                <button
                  key={promptText}
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setDraftMarkup(promptText);
                    setSyncVersion((v) => v + 1);
                  }}
                  className="h-8 cursor-pointer rounded-md px-3 text-[12.5px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
                >
                  {promptText}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {authGuide?.providerId ? (
        <AcpAuthDialog
          open={authDialogOpen}
          onOpenChange={setAuthDialogOpen}
          providerId={authGuide.providerId}
          displayName={authGuide.providerName}
          authMethods={authGuide.authMethods ?? []}
          onAuthCompleted={() => {
            setAuthDialogOpen(false);
            if (frozenTurn) launchBootstrapStream(frozenTurn);
          }}
        />
      ) : null}
    </section>
  );
};
WorkspaceInlineChatPane.displayName = 'WorkspaceInlineChatPane';
