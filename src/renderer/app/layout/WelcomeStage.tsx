/**
 * `[Renderer]` 工作台居中新建会话欢迎舞台组件（对应 `/nodes/$nodeId/` 默认空态路由）。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import { AnimatePresence, animate, m } from 'motion/react';
import { useNavigate } from '@tanstack/react-router';
import { Compass, History, Laptop, Sparkles, Wrench } from 'lucide-react';
import { VerdorBrandIcon } from '@/components/icons';
import type {
  BootstrapAuthRequiredEvent__Output,
  HarnessAuthMethod__Output,
  HarnessKind,
  SessionSummary__Output,
  TurnAttachmentInput,
} from '@shared/types/index';
import { AuthGuideCard, PendingFirstTurnDock } from '@/features/approval';
import { BootstrapTimeline, sanitizeBootstrapCopyText } from '@/features/chat-timeline';
import { scheduleInitialTurnAfterBoardExpand } from '@/features/chat-timeline/initialTurnHandoff';
import {
  ComposerBar,
  DOCKED_RIM_PRIORITY,
  applyDraftSkillSelection,
  buildProviderCatalog,
  isAuthRequiredError,
  type ComposerSubmitOutcome,
  type NamedProviderEntry,
} from '@/features/composer/index';
import {
  rememberDraftModelPreference,
  rememberProviderSelection,
  restoreDraftProvider,
} from '@/features/composer/providerCatalog';
import { AcpAuthDialog } from '@/features/settings/index';
import { extractProjectName } from '@/lib/format';
import {
  CHOREO_DELAY_COMPOSER_SEC,
  CHOREO_DELAY_WELCOME_HERO_SEC,
  CHOREO_STAGGER_ITEM_SEC,
  CHOREO_STAGGER_WELCOME_PILL_SEC,
  EASE_MICRO,
  SPRING_VELVET_CARD,
  SPRING_VELVET_COMPOSER,
  SPRING_VELVET_DOCK,
  SPRING_VELVET_HERO,
  clearInlineMotionFilter,
  computeStaggerDelaySec,
  createTransientBlurPreset,
  resolveEffectiveMotionMode,
  resolveVelvetTransition,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { consumeDraft, loadDraftFromServer, readDraft, updateDraft, useComposerDraft, welcomeDraftKey, type ComposerDraft } from '@/features/composer/composerDraft';
import { useConnectionStore } from '@/stores/connection.store';
import { orderedDraftRepos } from '@/features/project-library/workspaceSelection';
import { sanitizeWorkspaceRpcRoot, useProjectStore } from '@/stores/project.store';
import {
  buildSessionRightSideSanitizeContext,
  hydrateSessionFromServer,
} from '@/stores/right-side-session.coordinator';
import {
  runSessionBootstrapStream,
  useSessionStore,
  type BootstrapStepItem,
} from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { ChatStageResizeHandles, useChatStageWidth } from './chatStageWidth';
import {
  ManualWorkspacePathDialog,
  resolveHarnessDisplayName,
  resolveTimeGreeting,
} from './WelcomeStageParts';

// ==============================
// 导出 Props 契约与私有冷启动状态模型
// ==============================

/**
 * {@link WelcomeStage} 的组件属性接口。
 */
export interface WelcomeStageProps {
  /** 可选自定义问候称呼（缺省时显示「欢迎回到幽篁」）。 */
  greetingName?: string;
  /** 可选追加至根 `<section>` 容器的自定义类名。 */
  className?: string;
}

interface WelcomeDraftSubmitPayload {
  readonly prompt: string;
  readonly markup?: string;
  readonly mentions: string[];
  readonly attachments?: TurnAttachmentInput[];
  readonly harnessKind: HarnessKind;
  readonly providerId?: string;
  readonly modelProvider?: string;
  readonly modelId?: string;
  readonly harnessOptions?: Record<string, string>;
  readonly selectedSkillNames?: readonly string[];
  readonly availableSkillNames?: readonly string[];
}

interface FrozenPendingTurn {
  readonly draft: ComposerDraft;
  readonly payload: WelcomeDraftSubmitPayload;
  readonly model: Pick<WelcomeDraftSubmitPayload, 'modelProvider' | 'modelId'>;
  readonly firstMessage: string;
  readonly workspaceRoot: string;
  readonly repoIds: readonly string[];
  readonly title: string;
  readonly providerName: string;
}

type BootstrapUiPhase =
  | 'idle'
  | 'bootstrapping'
  | 'auth_required'
  | 'failed'
  | 'dispatching';

interface PendingAuthGuideState {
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
  const matched = msg.match(HTTP_URL_REGEX);
  return matched?.[0];
}

function sanitizeAuthGuideReason(rawText: string | undefined): string {
  const cleaned = sanitizeBootstrapCopyText(rawText)
    .replace(HTTP_URL_REGEX, '')
    .replace(/\s+/g, ' ')
    .replace(/^[：:，,。\s]+|[：:，,\s]+$/g, '')
    .trim();
  return cleaned || '当前智能体凭证未就绪或已过期';
}

// ==============================
// 导出欢迎舞台组件
// ==============================

/**
 * `[Renderer]` 新建对话欢迎舞台与冷启动转场协调器（承接 `design/0022`）。
 *
 * @remarks
 * - `idle` 态居中展示品牌徽标、时段问候语、输入舱与快捷起步胶囊；
 * - 提交首条消息瞬间（`T = 0ms`）采集 `getBoundingClientRect().top`，切入底部停靠布局并通过
 *   合成层 FLIP `transform: translateY`（`full`: `280ms`，`reduced`: `140ms`，`off`: `0ms`）平滑落位；
 * - 激活时间轴 {@link BootstrapTimeline} 与输入舱上方 {@link PendingFirstTurnDock} 并行工作，
 *   严格在收到 `BootstrapReadyEvent` 且水合 `ConfigOptions` 后才发出首条 `submitTurn`；
 * - 支持冷启动期无损「取消并退回编辑」、`AUTH_REQUIRED` 纯 GUI 授权续跑、切会话自动中止隔离。
 */
export const WelcomeStage: React.FC<WelcomeStageProps> = ({ greetingName, className }) => {
  const navigate = useNavigate();

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const nodes = useConnectionStore((s) => s.nodes);
  const connectionStatus = useConnectionStore((s) => s.connection.status);
  const connectionMode = useConnectionStore((s) => s.connection.mode);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const harnesses = useConnectionStore((s) => s.connection.harnesses);
  const sessions = useSessionStore((s) => s.sessions);
  const draftWorkspaceRoot = useSessionStore((s) => s.draftWorkspaceRoot);
  const prefill = useSessionStore((s) => s.welcomeDraftMarkup);
  const setWelcomeDraftMarkup = useSessionStore((s) => s.setWelcomeDraftMarkup);
  const openNewSessionDraft = useSessionStore((s) => s.openNewSessionDraft);
  const finalizeCreatedSession = useSessionStore((s) => s.finalizeCreatedSession);
  const setSessionBootstrapRecord = useSessionStore((s) => s.setSessionBootstrapRecord);
  const setActiveBootstrapHeader = useSessionStore((s) => s.setActiveBootstrapHeader);
  const sendCommand = useSessionStore((s) => s.sendCommand);

  const draftRepoIds = useProjectStore((s) => s.draftRepoIds);
  const registeredRepos = useProjectStore((s) => s.registeredRepos);
  const unsupportedByNode = useProjectStore((s) => s.unsupportedByNode);
  const setDraftRepoIds = useProjectStore((s) => s.setDraftRepoIds);

  const nodeKey = activeNodeId || endpointAddress || 'default';
  const legacyDaemonMode = Boolean(unsupportedByNode[nodeKey]);

  const setWorkspaceRoot = useWorkspaceStore((s) => s.setWorkspaceRoot);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  // 捕获一次性冷启动入场快照，仅在启卷冷启动完成切入时执行 Act II 三段编排（spec/0020 条款 6）。
  const [playStartupIntro] = React.useState(() => useUiStore.getState().startupIntroPending);
  const { maxWidthStyle: welcomeMaxWidthStyle } = useChatStageWidth({
    chatStageStyleOverride: 'quiet-tactile',
    columnBoardReservePxOverride: 0,
  });

  const heroMotionRef = React.useRef<HTMLDivElement | null>(null);
  const headingBlurRef = React.useRef<HTMLHeadingElement | null>(null);
  const subtitleBlurRef = React.useRef<HTMLParagraphElement | null>(null);
  const suggestionsMotionRef = React.useRef<HTMLDivElement | null>(null);
  const composerDockRef = React.useRef<HTMLDivElement | null>(null);
  const pendingFlipFromTopRef = React.useRef<number | null>(null);

  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);

  // Act II 三层景深微错拍：状态胶囊 (+140ms) → 衬线问候语柔焦沁出 (+180ms) → 副标题轻落 (+215ms)
  const heroDelayBaseMs = playStartupIntro ? Math.round(CHOREO_DELAY_WELCOME_HERO_SEC * 1000) : 0;

  const statusPillTransition = React.useMemo(
    () =>
      resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_CARD, {
        delaySec: playStartupIntro ? CHOREO_DELAY_WELCOME_HERO_SEC : 0,
        isWindowVisible,
      }),
    [resolvedMotionMode, isWindowVisible, playStartupIntro],
  );

  const headingEnterPreset = React.useMemo(
    () =>
      createTransientBlurPreset(resolvedMotionMode, {
        radiusPx: playStartupIntro ? 2.5 : 0,
        yPx: playStartupIntro ? 12 : 6,
        durationMs: playStartupIntro ? 260 : 180,
        delayMs: playStartupIntro ? heroDelayBaseMs + 40 : 0,
        isWindowVisible,
      }),
    [resolvedMotionMode, isWindowVisible, playStartupIntro, heroDelayBaseMs],
  );

  const subtitleEnterPreset = React.useMemo(
    () =>
      createTransientBlurPreset(resolvedMotionMode, {
        radiusPx: playStartupIntro ? 1.8 : 0,
        yPx: playStartupIntro ? 8 : 4,
        durationMs: playStartupIntro ? 240 : 160,
        delayMs: playStartupIntro ? heroDelayBaseMs + 75 : 0,
        isWindowVisible,
      }),
    [resolvedMotionMode, isWindowVisible, playStartupIntro, heroDelayBaseMs],
  );

  const logoSpringTransition = React.useMemo(
    () => resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_HERO, { isWindowVisible }),
    [resolvedMotionMode, isWindowVisible],
  );

  const composerIntroTransition = React.useMemo(
    () =>
      resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_COMPOSER, {
        delaySec: playStartupIntro ? CHOREO_DELAY_COMPOSER_SEC : 0,
        isWindowVisible,
      }),
    [resolvedMotionMode, isWindowVisible, playStartupIntro],
  );

  const buildSuggestionTransition = React.useCallback(
    (index: number) =>
      resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_CARD, {
        delaySec: playStartupIntro
          ? CHOREO_DELAY_COMPOSER_SEC +
            0.03 +
            computeStaggerDelaySec(index, CHOREO_STAGGER_WELCOME_PILL_SEC)
          : computeStaggerDelaySec(index, CHOREO_STAGGER_ITEM_SEC),
        isWindowVisible,
      }),
    [resolvedMotionMode, isWindowVisible, playStartupIntro],
  );

  const heroExitAnim = React.useMemo(() => {
    if (effectiveMotionMode === 'off') {
      return undefined;
    }
    if (effectiveMotionMode === 'reduced') {
      return {
        opacity: 0,
        y: -8,
        filter: 'none',
        transition: { duration: 0.12, ease: EASE_MICRO },
      };
    }
    return {
      opacity: 0,
      y: -16,
      filter: 'none',
      transition: { duration: 0.24, ease: EASE_MICRO },
    };
  }, [effectiveMotionMode]);

  React.useEffect(() => {
    if (!headingEnterPreset.enabled) {
      clearInlineMotionFilter(heroMotionRef.current);
      clearInlineMotionFilter(headingBlurRef.current);
      clearInlineMotionFilter(subtitleBlurRef.current);
      clearInlineMotionFilter(suggestionsMotionRef.current);
    }
  }, [headingEnterPreset.enabled]);

  const capabilities = getPlatformCapabilities();

  const draftSelectedRoot = React.useMemo(() => {
    if (draftRepoIds.length === 0) return '';
    const firstRepo = orderedDraftRepos(draftRepoIds, registeredRepos)[0];
    return sanitizeWorkspaceRpcRoot(firstRepo?.originRootPath);
  }, [draftRepoIds, registeredRepos]);

  // 正常虚拟项目模式下默认 0 挂载纯对话（不继承历史会话的 p/<hash> 投影目录）；仅在旧版 Daemon 降级态回退历史路径。
  const effectiveWorkspaceRoot = legacyDaemonMode
    ? sanitizeWorkspaceRpcRoot(draftWorkspaceRoot || sessions[0]?.workspaceRoot)
    : draftSelectedRoot;

  const providerCatalog = React.useMemo(() => buildProviderCatalog(harnesses), [harnesses]);

  const defaultProvider = React.useMemo(() => {
    return (
      providerCatalog.find((p) => p.available && p.authStatus === 'ready') ??
      providerCatalog.find((p) => p.authStatus === 'auth_required') ??
      providerCatalog[0]
    );
  }, [providerCatalog]);

  const restoredProvider = React.useMemo(
    () => restoreDraftProvider(providerCatalog, defaultProvider, nodeKey),
    [defaultProvider, nodeKey, providerCatalog],
  );

  const defaultHarnessKind: HarnessKind =
    restoredProvider?.harnessKind ?? defaultProvider?.harnessKind ?? 'HARNESS_KIND_BAMBOO';
  const defaultProviderId: string =
    restoredProvider?.providerId ?? defaultProvider?.providerId ?? 'bamboo';

  const draftKey = welcomeDraftKey(nodeKey);
  const { markup: draftMarkup } = useComposerDraft(draftKey);
  const setDraftMarkup = React.useCallback((markup: string) => {
    updateDraft(draftKey, { markup });
  }, [draftKey]);
  // BUG 0133：连接就绪或切换节点时，从 Daemon SQLite 水合欢迎页持久化草稿（不覆盖用户已敲入内容）。
  React.useEffect(() => {
    if (connectionStatus !== 'connected') return;
    void loadDraftFromServer(draftKey);
  }, [connectionStatus, draftKey]);
  const [syncVersion, setSyncVersion] = React.useState(0);
  // 全局字段仅消费外部入口的预填，避免下一项目沿用当前正文。
  React.useLayoutEffect(() => {
    if (!prefill) return;
    setDraftMarkup(prefill);
    setWelcomeDraftMarkup('');
    setSyncVersion((v) => v + 1);
  }, [prefill, setDraftMarkup, setWelcomeDraftMarkup]);
  const [selectedHarness, setSelectedHarness] = React.useState<HarnessKind>(defaultHarnessKind);
  const [selectedProviderId, setSelectedProviderId] = React.useState<string>(defaultProviderId);
  const userPickedProviderRef = React.useRef(false);
  const prevNodeKeyRef = React.useRef(nodeKey);
  const [authDialogOpen, setAuthDialogOpen] = React.useState(false);
  const [bootstrapPhase, setBootstrapPhase] = React.useState<BootstrapUiPhase>('idle');
  const [bootstrapSteps, setBootstrapSteps] = React.useState<readonly BootstrapStepItem[]>([]);
  const [bootstrapFallback, setBootstrapFallback] = React.useState(false);
  const [frozenTurn, setFrozenTurn] = React.useState<FrozenPendingTurn | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [authGuide, setAuthGuide] = React.useState<PendingAuthGuideState | null>(null);
  const [pathDialogOpen, setPathDialogOpen] = React.useState(false);
  const [manualPath, setManualPath] = React.useState(effectiveWorkspaceRoot);

  // H08 / H03 同步并发锁与流生命周期控制。
  const submittingRef = React.useRef(false);
  const activeTokenRef = React.useRef(0);
  const activeStreamRef = React.useRef<{ cancel: () => void } | null>(null);
  const bootstrapStartMsRef = React.useRef(0);
  const bootstrapAnimatedIdsRef = React.useRef<Set<string>>(new Set());
  const pendingOutcomeResolveRef = React.useRef<((outcome: ComposerSubmitOutcome) => void) | null>(
    null,
  );
  const bootstrapPhaseRef = React.useRef<BootstrapUiPhase>('idle');
  bootstrapPhaseRef.current = bootstrapPhase;
  const completedDispatchedRef = React.useRef(false);

  const isBootstrappingLayout = bootstrapPhase !== 'idle';

  const settleSubmitOutcome = React.useCallback((outcome: ComposerSubmitOutcome) => {
    const resolver = pendingOutcomeResolveRef.current;
    pendingOutcomeResolveRef.current = null;
    if (resolver) {
      resolver(outcome);
    }
  }, []);

  // FLIP 合成层下移：统一通过 motion/react `animate()` 驱动 SPRING_VELVET_DOCK 真弹簧（spec/0020 条款 2–3）。
  React.useLayoutEffect(() => {
    if (!isBootstrappingLayout) return;
    const firstTop = pendingFlipFromTopRef.current;
    pendingFlipFromTopRef.current = null;
    const el = composerDockRef.current;
    if (firstTop === null || !el) return;

    const lastTop = el.getBoundingClientRect().top;
    const deltaY = firstTop - lastTop;
    if (effectiveMotionMode === 'off' || Math.abs(deltaY) < 2) {
      return;
    }

    const dockTransition = resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_DOCK, {
      isWindowVisible,
    });

    el.style.willChange = 'transform';
    let controls: { stop: () => void } | null = null;
    try {
      controls = animate(el, { y: [deltaY, 0] }, {
        ...dockTransition,
        onComplete: () => {
          el.style.transform = '';
          el.style.willChange = '';
        },
      });
    } catch {
      el.style.transform = '';
      el.style.willChange = '';
    }

    return () => {
      controls?.stop();
      el.style.transform = '';
      el.style.willChange = '';
    };
  }, [isBootstrappingLayout, effectiveMotionMode, resolvedMotionMode, isWindowVisible]);

  // 草稿留在原键下直到发送确认；切项目时同步取消旧建会流和冻结界面。
  React.useLayoutEffect(() => {
    setFrozenTurn(null);
    setBootstrapPhase('idle');
    setAuthGuide(null);
    setError(null);
    return () => {
      activeTokenRef.current += 1;
      if (!completedDispatchedRef.current && submittingRef.current && bootstrapPhaseRef.current !== 'dispatching') {
        activeStreamRef.current?.cancel();
      }
      activeStreamRef.current = null;
      submittingRef.current = false;
      settleSubmitOutcome('skipped');
      setActiveBootstrapHeader(null);
    };
  }, [draftKey, setActiveBootstrapHeader, settleSubmitOutcome]);

  React.useEffect(() => {
    const nodeChanged = prevNodeKeyRef.current !== nodeKey;
    if (nodeChanged) {
      prevNodeKeyRef.current = nodeKey;
      userPickedProviderRef.current = false;
    }
    const hasSelected = providerCatalog.some(
      (p) =>
        p.providerId.toLowerCase() === selectedProviderId.toLowerCase() &&
        (p.available || p.authStatus === 'auth_required'),
    );
    if (providerCatalog.length > 0 && (nodeChanged || !hasSelected || !userPickedProviderRef.current)) {
      const target = restoredProvider ?? defaultProvider;
      if (
        target &&
        (target.providerId.toLowerCase() !== selectedProviderId.toLowerCase() ||
          target.harnessKind !== selectedHarness)
      ) {
        setSelectedProviderId(target.providerId);
        setSelectedHarness(target.harnessKind);
      }
    }
  }, [
    defaultProvider,
    nodeKey,
    providerCatalog,
    restoredProvider,
    selectedHarness,
    selectedProviderId,
  ]);

  const projectName = effectiveWorkspaceRoot
    ? extractProjectName(effectiveWorkspaceRoot)
    : '选择工作区';

  const handleChooseWorkspace = React.useCallback(async () => {
    setError(null);
    if (capabilities.canSelectLocalDir) {
      try {
        const token = activeTokenRef.current;
        const picked = await getVerdorClient().selectDirectory();
        if (token !== activeTokenRef.current) return;
        if (picked) {
          openNewSessionDraft(picked);
          setWorkspaceRoot(picked);
        }
        return;
      } catch {
        // 原生目录弹窗不可用时安全降级为手动路径输入弹窗。
      }
    }
    setManualPath(effectiveWorkspaceRoot);
    setPathDialogOpen(true);
  }, [capabilities.canSelectLocalDir, effectiveWorkspaceRoot, openNewSessionDraft, setWorkspaceRoot]);

  const handleConfirmManualPath = React.useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = manualPath.trim();
      if (!trimmed) return;
      openNewSessionDraft(trimmed);
      setWorkspaceRoot(trimmed);
      setPathDialogOpen(false);
    },
    [manualPath, openNewSessionDraft, setWorkspaceRoot],
  );

  const launchBootstrapStream = React.useCallback(
    (frozen: FrozenPendingTurn) => {
      activeStreamRef.current?.cancel();
      const token = ++activeTokenRef.current;
      completedDispatchedRef.current = false;
      submittingRef.current = true;
      bootstrapStartMsRef.current = Date.now();
      bootstrapAnimatedIdsRef.current = new Set();

      setError(null);
      setAuthGuide(null);
      setBootstrapFallback(false);
      setBootstrapSteps([]);
      setBootstrapPhase('bootstrapping');
      setActiveBootstrapHeader({
        title: frozen.title,
        providerName: frozen.providerName,
        status: 'bootstrapping',
      });

      let latestSteps: readonly BootstrapStepItem[] = [];
      let latestFallback = false;

      const streamHandle = runSessionBootstrapStream(
        {
          workspaceRoot: legacyDaemonMode ? frozen.workspaceRoot : '',
          ...(legacyDaemonMode ? {} : { repoIds: [...frozen.repoIds] }),
          harnessKind: frozen.payload.harnessKind,
          ...(frozen.payload.providerId ? { providerId: frozen.payload.providerId } : {}),
          ...frozen.model,
          ...(frozen.payload.harnessOptions &&
          Object.keys(frozen.payload.harnessOptions).length > 0
            ? { harnessOptions: frozen.payload.harnessOptions }
            : {}),
          title: frozen.title,
        },
        {
          onStepsChange: (steps, isFallback) => {
            if (activeTokenRef.current !== token) return;
            latestSteps = steps;
            latestFallback = isFallback;
            setBootstrapSteps(steps);
            setBootstrapFallback(isFallback);
          },
          onAuthRequired: (authEv: BootstrapAuthRequiredEvent__Output) => {
            if (activeTokenRef.current !== token) return;
            activeStreamRef.current = null;
            submittingRef.current = false;
            // BUG 0110：鉴权中断时立即结算提交通道，释放 useComposerSubmit.submittingLockRef。
            settleSubmitOutcome('failed');
            setBootstrapPhase('auth_required');
            setBootstrapSteps((prev) =>
              prev.map((step) =>
                step.phase === (authEv.failedPhase || 'acp_handshake') || step.status === 'running'
                  ? {
                      ...step,
                      status: 'auth_required',
                      errorMessage: undefined,
                    }
                  : step,
              ),
            );
            setAuthGuide({
              providerId: authEv.providerId || frozen.payload.providerId || selectedProviderId,
              providerName: authEv.providerName || frozen.providerName,
              reason: sanitizeAuthGuideReason(authEv.reason),
              authUrl: authEv.authUrl || extractSafeAuthUrl(authEv.reason),
              authMethods: authEv.authMethods ?? [],
            });
            setActiveBootstrapHeader({
              title: frozen.title,
              providerName: frozen.providerName,
              status: 'auth_required',
            });
          },
          onError: (err) => {
            if (activeTokenRef.current !== token) return;
            activeStreamRef.current = null;
            submittingRef.current = false;
            // BUG 0110：无论是 AUTH_REQUIRED 还是普通建会失败，均立即结算提交通道防止锁死输入栏。
            settleSubmitOutcome('failed');
            if (isAuthRequiredError(err)) {
              setBootstrapPhase('auth_required');
              setBootstrapSteps((prev) =>
                prev.map((step) =>
                  step.status === 'running' || step.phase === 'acp_handshake'
                    ? { ...step, status: 'auth_required', errorMessage: undefined }
                    : step,
                ),
              );
              setAuthGuide({
                providerId: frozen.payload.providerId || selectedProviderId,
                providerName: frozen.providerName,
                reason: sanitizeAuthGuideReason(err.message),
                authUrl: extractSafeAuthUrl(err.message),
              });
              setActiveBootstrapHeader({
                title: frozen.title,
                providerName: frozen.providerName,
                status: 'auth_required',
              });
              return;
            }
            const errMsg = sanitizeBootstrapCopyText(presentError(err).message) || '激活会话环境失败';
            setBootstrapPhase('failed');
            setError(errMsg);
            setBootstrapSteps((prev) => {
              if (prev.some((item) => item.status === 'failed')) return prev;
              const runningIdx = prev.findIndex((item) => item.status === 'running');
              if (runningIdx >= 0) {
                return prev.map((item, idx) =>
                  idx === runningIdx
                    ? { ...item, status: 'failed', errorMessage: errMsg }
                    : item,
                );
              }
              return [
                ...prev,
                {
                  id: 'bs-fallback_create',
                  phase: 'fallback_create',
                  status: 'failed',
                  target: frozen.providerName,
                  detail: '',
                  durationMs: Math.max(0, Date.now() - bootstrapStartMsRef.current),
                  startedAtMs: bootstrapStartMsRef.current,
                  errorMessage: errMsg,
                },
              ];
            });
            setActiveBootstrapHeader({
              title: frozen.title,
              providerName: frozen.providerName,
              status: 'failed',
            });
          },
          onReady: (created: SessionSummary__Output, isFallback: boolean) => {
            if (activeTokenRef.current !== token) return;
            activeStreamRef.current = null;
            setBootstrapPhase('dispatching');

            const totalDurationMs = Math.max(0, Date.now() - bootstrapStartMsRef.current);
            const settledSteps = latestSteps.map((step) =>
              step.status === 'running'
                ? {
                    ...step,
                    status: 'completed' as const,
                    durationMs:
                      step.durationMs > 0
                        ? step.durationMs
                        : Math.max(0, Date.now() - step.startedAtMs),
                  }
                : step,
            );
            const effectiveFallback = isFallback || latestFallback;
            const hasReadyOrFallback = settledSteps.some(
              (s) => s.phase === 'ready' || (effectiveFallback && s.phase === 'fallback_create'),
            );
            const finalSteps: BootstrapStepItem[] = hasReadyOrFallback
              ? settledSteps
              : [
                  ...settledSteps,
                  {
                    id: 'bs-ready',
                    phase: 'ready',
                    status: 'completed',
                    target: frozen.providerName,
                    detail: '',
                    durationMs: totalDurationMs,
                    startedAtMs: bootstrapStartMsRef.current,
                  },
                ];
            setBootstrapSteps(finalSteps);

            const animatedIds = Array.from(
              new Set([
                ...bootstrapAnimatedIdsRef.current,
                ...finalSteps.map((step) => step.id),
              ]),
            );
            setSessionBootstrapRecord(created.sessionId, {
              sessionId: created.sessionId,
              steps: finalSteps,
              animatedStepIds: animatedIds,
              totalDurationMs,
              isFallback: effectiveFallback,
              animateCollapse: true,
            });

            void (async () => {
              try {
                // Act III 丝绒同步编排（对齐 0061 v7）：先完成会话水合且不提前渲染首条气泡，
                // 切入会话后由初始化时间轴丝绒折叠与右侧看板同步展开，待完全展开后再解锁输入舱并由 macOS Genie 发射首条消息。
                await finalizeCreatedSession(created, frozen.workspaceRoot, '');
                if (activeTokenRef.current !== token) return;

                await applyDraftSkillSelection(
                  created.sessionId,
                  frozen.payload.selectedSkillNames,
                  frozen.payload.availableSkillNames,
                );
                if (activeTokenRef.current !== token) return;

                // 建会就绪后固化本次实际使用的智能体与模型偏好，防止下次新开回退旧选择（BUG 0102）。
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

                if (!legacyDaemonMode) {
                  setDraftRepoIds([]);
                }

                const submitTurnPayload = {
                  prompt: frozen.payload.prompt,
                  mentions: [...frozen.payload.mentions],
                  ...(frozen.payload.attachments && frozen.payload.attachments.length > 0
                    ? { attachments: [...frozen.payload.attachments] }
                    : {}),
                  ...frozen.model,
                };
                const capturedDraftKey = draftKey;
                const capturedFrozenDraft = frozen.draft;

                completedDispatchedRef.current = true;
                setActiveBootstrapHeader(null);
                submittingRef.current = false;
                settleSubmitOutcome('sent');

                const targetNodeId =
                  activeNodeId || useConnectionStore.getState().activeNodeId;
                if (targetNodeId) {
                  const initialSanitizeCtx = buildSessionRightSideSanitizeContext(created);
                  hydrateSessionFromServer(created.sessionId, null, initialSanitizeCtx, {
                    isCurrentActive: true,
                    persistIfDefaultCreated: true,
                  });
                  useUiStore.getState().applySessionStartBoard();
                  scheduleInitialTurnAfterBoardExpand({
                    sessionId: created.sessionId,
                    firstMessage: frozen.firstMessage,
                    submitTurn: submitTurnPayload,
                    onConsumeDraft: () => consumeDraft(capturedDraftKey, capturedFrozenDraft),
                  });
                  void navigate({
                    to: '/nodes/$nodeId/sessions/$sessionId',
                    params: { nodeId: targetNodeId, sessionId: created.sessionId },
                    replace: true,
                  });
                } else {
                  await sendCommand({
                    sessionId: created.sessionId,
                    submitTurn: submitTurnPayload,
                  });
                  consumeDraft(capturedDraftKey, capturedFrozenDraft);
                }
              } catch (dispatchErr) {
                if (activeTokenRef.current !== token) return;
                submittingRef.current = false;
                setActiveBootstrapHeader(null);
                settleSubmitOutcome('failed');
                setError(
                  dispatchErr instanceof Error ? dispatchErr.message : String(dispatchErr),
                );
                setBootstrapPhase('failed');
              }
            })();
          },
        },
      );

      activeStreamRef.current = streamHandle;
    },
    [
      activeNodeId,
      finalizeCreatedSession,
      legacyDaemonMode,
      navigate,
      sendCommand,
      setActiveBootstrapHeader,
      draftKey,
      setDraftRepoIds,
      setSessionBootstrapRecord,
      settleSubmitOutcome,
    ],
  );

  const handleCancelAndRestoreDraft = React.useCallback(() => {
    activeTokenRef.current += 1;
    activeStreamRef.current?.cancel();
    activeStreamRef.current = null;
    submittingRef.current = false;

    setFrozenTurn(null);
    setBootstrapSteps([]);
    setAuthGuide(null);
    setError(null);
    setBootstrapPhase('idle');
    setActiveBootstrapHeader(null);
    setSyncVersion((v) => v + 1);
    settleSubmitOutcome('skipped');
  }, [setActiveBootstrapHeader, settleSubmitOutcome]);

  const handleSubmitDraft = React.useCallback(
    async (payload: WelcomeDraftSubmitPayload): Promise<ComposerSubmitOutcome> => {
      const text = payload.prompt.trim();
      // 在目录选择、登录与建会异步操作前冻结，首轮和重试均复用同一份原始值。
      const model = {
        ...(payload.modelProvider ? { modelProvider: payload.modelProvider } : {}),
        ...(payload.modelId ? { modelId: payload.modelId } : {}),
      };
      if ((payload.providerId || selectedProviderId) === 'bamboo' &&
          Boolean(model.modelProvider) !== Boolean(model.modelId)) {
        throw new Error('所选模型不可用，请重新选择');
      }
      const hasAttachments = Boolean(payload.attachments && payload.attachments.length > 0);
      if ((!text && !hasAttachments) || submittingRef.current || bootstrapPhaseRef.current !== 'idle') {
        return 'skipped';
      }

      if (!legacyDaemonMode && useProjectStore.getState().draftSelectionWarning) return 'skipped';
      const draft = readDraft(draftKey);
      const token = activeTokenRef.current;
      let workspace = legacyDaemonMode ? effectiveWorkspaceRoot.trim() : '';
      if (legacyDaemonMode && !workspace) {
        if (capabilities.canSelectLocalDir) {
          try {
            const picked = await getVerdorClient().selectDirectory();
            if (token !== activeTokenRef.current || draft !== readDraft(draftKey)) return 'skipped';
            // 只绑定本次建会参数，提前切换草稿目录会取消正在提交的快照。
            if (picked) workspace = picked;
          } catch {
            // 降级进入下方的手动工作区路径引导。
          }
        }
        if (token !== activeTokenRef.current) return 'skipped';
        if (!workspace) {
          const msg = '当前连接的服务版本较旧，请先选择项目文件夹再开启对话。';
          setError(msg);
          setManualPath('');
          setPathDialogOpen(true);
          return 'skipped';
        }
      }

      // 在切入 bootstrapping 布局前精确测量输入舱几何纵坐标，驱动 FLIP 下移。
      pendingFlipFromTopRef.current =
        composerDockRef.current?.getBoundingClientRect().top ?? null;

      const rawTitle = text || payload.attachments?.[0]?.name || '附件对话';
      const title = rawTitle.length > 36 ? `${rawTitle.slice(0, 36)}…` : rawTitle;
      const effectivePid = payload.providerId || selectedProviderId;
      const providerName = resolveHarnessDisplayName(payload.harnessKind, harnesses, effectivePid);
      const frozen: FrozenPendingTurn = {
        draft,
        model,
        firstMessage: payload.prompt || payload.attachments?.map((file) => file.name).join('\n') || rawTitle,
        payload: {
          ...payload,
          providerId: effectivePid,
        },
        workspaceRoot: workspace,
        repoIds: [...draftRepoIds],
        title,
        providerName,
      };

      // 冻结期间禁用编辑，不提前删除可重试的原始文件与正文。
      setFrozenTurn(frozen);

      return new Promise<ComposerSubmitOutcome>((resolve) => {
        pendingOutcomeResolveRef.current = resolve;
        launchBootstrapStream(frozen);
      });
    },
    [
      capabilities.canSelectLocalDir,
      draftKey,
      draftRepoIds,
      effectiveWorkspaceRoot,
      harnesses,
      launchBootstrapStream,
      legacyDaemonMode,
    ],
  );

  const handleResumeAuthSubmit = React.useCallback(() => {
    if (!frozenTurn) return;
    if (!legacyDaemonMode && useProjectStore.getState().draftSelectionWarning) {
      handleCancelAndRestoreDraft();
      return;
    }
    launchBootstrapStream(frozenTurn);
  }, [frozenTurn, handleCancelAndRestoreDraft, launchBootstrapStream, legacyDaemonMode]);

  const handleRetryBootstrap = handleResumeAuthSubmit;

  const handleOpenSettings = React.useCallback(
    (section: 'projects' | 'agents') => {
      useUiStore.getState().openSettingsModal(section);
    },
    [],
  );

  const handleOpenConnectNodes = React.useCallback(() => {
    const targetNodeId = activeNodeId || useConnectionStore.getState().activeNodeId;
    if (targetNodeId) {
      useUiStore.getState().openSettingsModal('devices');
    } else {
      void navigate({ to: '/connect' });
    }
  }, [activeNodeId, navigate]);

  const latestSession = sessions[0] ?? null;
  const activeNode = React.useMemo(
    () => (activeNodeId ? nodes.find((n) => n.nodeId === activeNodeId) ?? null : null),
    [activeNodeId, nodes],
  );
  const welcomeDeviceLabel =
    activeNode?.label?.trim() || (connectionMode === 'remote' ? '远端设备' : '本机设备');
  const welcomeReadinessMeta = React.useMemo(() => {
    if (connectionStatus === 'connected') {
      return {
        label: '已就绪',
        dotClass: 'bg-primary ring-2 ring-primary/20',
      };
    }
    if (connectionStatus === 'connecting') {
      return {
        label: '正在连接',
        dotClass: 'bg-amber dot-running',
      };
    }
    if (connectionStatus === 'error') {
      return {
        label: '连接异常',
        dotClass: 'bg-destructive',
      };
    }
    return {
      label: '未连接',
      dotClass: 'bg-muted-foreground/65',
    };
  }, [connectionStatus]);

  const activeProviderDisplayName =
    frozenTurn?.providerName ||
    resolveHarnessDisplayName(selectedHarness, harnesses, selectedProviderId);

  const handleSelectProvider = React.useCallback(
    (provider: NamedProviderEntry) => {
      userPickedProviderRef.current = true;
      setSelectedProviderId(provider.providerId);
      setSelectedHarness(provider.harnessKind);
      rememberProviderSelection(provider.providerId, nodeKey);
    },
    [nodeKey],
  );

  const welcomePlaceholder = isBootstrappingLayout
    ? '正在启动会话环境，就绪后自动发出…'
    : legacyDaemonMode
      ? effectiveWorkspaceRoot
        ? `你想在 ${projectName} 中处理哪项任务？`
        : '选择项目文件夹，输入任务开启新对话…'
      : '有什么可以帮你？输入 @ 引用文件，/ 使用指令…';

  const topDockNode = authGuide ? (
    <AuthGuideCard
      providerName={authGuide.providerName}
      reason={authGuide.reason}
      authUrl={authGuide.authUrl}
      busy={bootstrapPhase === 'bootstrapping'}
      onStartInteractiveAuth={
        authGuide.providerId ? () => setAuthDialogOpen(true) : undefined
      }
      onResumeSubmit={handleResumeAuthSubmit}
      onDismiss={handleCancelAndRestoreDraft}
    />
  ) : null;

  const welcomeDockedRim =
    !authGuide && isBootstrappingLayout && frozenTurn
      ? [
          {
            key: `pending-first-turn:${bootstrapPhase}`,
            priority: DOCKED_RIM_PRIORITY.PENDING_FIRST,
            presentation: 'docked' as const,
            tone: bootstrapPhase === 'failed' ? ('destructive' as const) : ('default' as const),
            dataSlot: 'pending-first-turn-rim-shell',
            content: (
              <PendingFirstTurnDock
                bare
                dispatching={bootstrapPhase === 'dispatching'}
                tone={bootstrapPhase === 'failed' ? 'destructive' : 'default'}
                statusText={
                  bootstrapPhase === 'failed' ? '激活失败 · 首条消息尚未发出，草稿已保留' : undefined
                }
                onCancelAndRestore={handleCancelAndRestoreDraft}
              />
            ),
          },
        ]
      : [];

  return (
    <section
      data-slot="welcome-stage"
      data-bootstrap-phase={bootstrapPhase}
      className={cn('contain-panel relative flex h-full w-full flex-col pr-2', className)}
    >
      <div
        className={cn(
          'verdor-floating-scrollbar flex min-h-0 w-full flex-1 flex-col items-center overflow-y-auto pl-6 pr-4',
          isBootstrappingLayout ? 'justify-between pt-4 pb-4' : 'justify-center pb-16',
        )}
      >
        {isBootstrappingLayout ? (
          <div
            data-slot="welcome-bootstrap-canvas"
            style={welcomeMaxWidthStyle}
            className="verdor-floating-scrollbar flex min-h-0 w-full flex-1 flex-col justify-start overflow-y-auto pr-2 pt-4 pb-6"
          >
            {/* 冷启动期间仅展示会话环境激活进度，绝不提前渲染已发出的用户气泡；待启动就绪正式发送后再于对话页呈现。 */}
            <BootstrapTimeline
              steps={bootstrapSteps}
              providerName={activeProviderDisplayName}
              isBootstrapping={bootstrapPhase === 'bootstrapping' || bootstrapPhase === 'dispatching'}
              isFallback={bootstrapFallback}
              animatedStepIds={bootstrapAnimatedIdsRef.current}
              onRetry={bootstrapPhase === 'failed' ? handleRetryBootstrap : undefined}
              onBackToEdit={bootstrapPhase === 'failed' ? handleCancelAndRestoreDraft : undefined}
            />
          </div>
        ) : null}

      <div
        data-slot="welcome-stage-column"
        style={welcomeMaxWidthStyle}
        className={cn(
          'flex w-full flex-col items-center',
          isBootstrappingLayout && 'shrink-0',
        )}
      >
        <AnimatePresence initial={playStartupIntro}>
          {!isBootstrappingLayout ? (
            <m.div
              key="welcome-hero"
              ref={heroMotionRef}
              initial={false}
              animate={{ opacity: 1 }}
              exit={heroExitAnim}
              className="flex flex-col items-center select-none"
            >
              {/* 共享品牌印记锚点：从 LaunchSplash 以 SPRING_VELVET_HERO 沿全屏中轴垂直飞渡落位，触位扩散一次落印轻漪 */}
              <div className="relative mb-3.5 flex size-12 items-center justify-center">
                {playStartupIntro && effectiveMotionMode === 'full' ? (
                  <span
                    aria-hidden="true"
                    data-slot="welcome-emblem-settle-ripple"
                    className="verdor-emblem-settle-ripple pointer-events-none absolute -inset-1.5 rounded-2xl border"
                  />
                ) : null}
                <m.div
                  layoutId="verdor-launch-emblem"
                  data-slot="welcome-brand-emblem"
                  initial={false}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  transition={logoSpringTransition}
                  className="relative flex size-12 items-center justify-center rounded-xl shadow-xs"
                >
                  <VerdorBrandIcon size={48} />
                </m.div>
              </div>

              <div className="flex flex-col items-center">
                <m.div
                  data-slot="welcome-status-pill"
                  initial={
                    playStartupIntro && effectiveMotionMode !== 'off'
                      ? effectiveMotionMode === 'reduced'
                        ? { opacity: 0 }
                        : { opacity: 0, y: 10, scale: 0.97 }
                      : false
                  }
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={statusPillTransition}
                  className="mb-3.5 inline-flex items-center gap-2 rounded-full border border-border/80 bg-card/85 px-3 py-1 text-[11.5px] text-muted-foreground shadow-2xs"
                >
                  <span
                    aria-hidden="true"
                    className={cn('size-1.5 shrink-0 rounded-full', welcomeReadinessMeta.dotClass)}
                  />
                  <span className="font-serif text-[12.5px] italic text-primary">Verdor</span>
                  <span aria-hidden="true" className="text-border">
                    ·
                  </span>
                  <span className="font-medium text-foreground/85">{welcomeReadinessMeta.label}</span>
                  <span aria-hidden="true" className="text-border">
                    ·
                  </span>
                  <span className="max-w-[180px] truncate">{welcomeDeviceLabel}</span>
                </m.div>

                <m.h1
                  ref={headingBlurRef}
                  initial={headingEnterPreset.initial}
                  animate={headingEnterPreset.animate}
                  transition={headingEnterPreset.transition}
                  onAnimationComplete={() => clearInlineMotionFilter(headingBlurRef.current)}
                  className="font-serif text-[32px] font-medium tracking-[-0.015em] text-foreground"
                >
                  {resolveTimeGreeting(greetingName)}
                </m.h1>
                <m.p
                  ref={subtitleBlurRef}
                  initial={subtitleEnterPreset.initial}
                  animate={subtitleEnterPreset.animate}
                  transition={subtitleEnterPreset.transition}
                  onAnimationComplete={() => clearInlineMotionFilter(subtitleBlurRef.current)}
                  className="mt-1.5 text-[14px] text-muted-foreground"
                >
                  隐于数字幽篁之中，以静谧之心破解代码繁局
                </m.p>
              </div>
            </m.div>
          ) : null}
        </AnimatePresence>

        {/* FLIP 与 Act II 底舱丝绒浮现容器：冷启动首进以 SPRING_VELVET_COMPOSER 托起，发送后以 SPRING_VELVET_DOCK 沉底 */}
        <m.div
          ref={composerDockRef}
          data-slot="welcome-composer-dock"
          initial={
            playStartupIntro && effectiveMotionMode !== 'off'
              ? effectiveMotionMode === 'reduced'
                ? { opacity: 0 }
                : { opacity: 0, y: 24, scale: 0.978 }
              : false
          }
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={composerIntroTransition}
          className={cn('w-full', !isBootstrappingLayout && 'mt-7')}
        >
          <ComposerBar
            mode="welcome"
            sessionId={null}
            workspaceRoot={effectiveWorkspaceRoot}
            draftKey={draftKey}
            draftMarkup={draftMarkup}
            syncVersion={syncVersion}
            onDraftMarkupChange={setDraftMarkup}
            selectedHarnessKind={selectedHarness}
            onHarnessChange={setSelectedHarness}
            selectedProviderId={selectedProviderId}
            onProviderChange={handleSelectProvider}
            onSubmitDraft={handleSubmitDraft}
            topDockSlot={topDockNode}
            dockedRim={welcomeDockedRim}
            submitting={isBootstrappingLayout}
            autoFocus={!isBootstrappingLayout}
            placeholder={welcomePlaceholder}
            onChooseLegacyWorkspace={() => void handleChooseWorkspace()}
            legacyWorkspaceRoot={effectiveWorkspaceRoot}
            onOpenConnectNodes={handleOpenConnectNodes}
            onOpenProjectSettings={() => handleOpenSettings('projects')}
            onOpenSettings={() => handleOpenSettings('agents')}
            className="w-full"
          />
        </m.div>

        {error && !isBootstrappingLayout ? (
          <div
            role="alert"
            className="mt-3 w-full rounded-lg border border-destructive/30 bg-destructive/8 px-3.5 py-2 text-[12.5px] text-destructive"
          >
            {presentError(error).message}
          </div>
        ) : null}

        {/* 快捷起步胶囊（仅在 welcome 静息态展示，冷启动首进以 55ms 错拍浮现，冷启动提交瞬间同步退场） */}
        <AnimatePresence initial={playStartupIntro}>
          {!isBootstrappingLayout ? (
            <m.div
              key="welcome-suggestions"
              ref={suggestionsMotionRef}
              data-slot="welcome-suggestions"
              initial={false}
              animate={{ opacity: 1 }}
              exit={heroExitAnim}
              onAnimationComplete={() => clearInlineMotionFilter(suggestionsMotionRef.current)}
              className="mt-4 flex flex-wrap justify-center gap-2 select-none"
            >
              <m.button
                type="button"
                data-slot="welcome-suggestion-primary"
                initial={
                  playStartupIntro && effectiveMotionMode !== 'off'
                    ? effectiveMotionMode === 'reduced'
                      ? { opacity: 0 }
                      : { opacity: 0, y: 14 }
                    : false
                }
                animate={{ opacity: 1, y: 0 }}
                transition={buildSuggestionTransition(0)}
                onClick={() => {
                  if (latestSession && activeNodeId) {
                    void navigate({
                      to: '/nodes/$nodeId/sessions/$sessionId',
                      params: { nodeId: activeNodeId, sessionId: latestSession.sessionId },
                    });
                  } else {
                    setDraftMarkup('帮我梳理当前项目的目录结构与模块职责。');
                    setSyncVersion((v) => v + 1);
                  }
                }}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[12.5px] font-medium tx-fast cursor-pointer',
                  latestSession
                    ? 'border-primary/25 bg-primary/10 text-primary hover:bg-primary/15'
                    : 'border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                {latestSession ? (
                  <History className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Compass
                    className="size-3.5 shrink-0 text-primary"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                )}
                <span>
                  {latestSession
                    ? `继续「${(latestSession.title || '最近对话').slice(0, 18)}」`
                    : '梳理项目目录与模块职责'}
                </span>
              </m.button>

              <m.button
                type="button"
                data-slot="welcome-suggestion-troubleshoot"
                initial={
                  playStartupIntro && effectiveMotionMode !== 'off'
                    ? effectiveMotionMode === 'reduced'
                      ? { opacity: 0 }
                      : { opacity: 0, y: 14 }
                    : false
                }
                animate={{ opacity: 1, y: 0 }}
                transition={buildSuggestionTransition(1)}
                onClick={() => {
                  setDraftMarkup('帮我排查最近的构建或测试报错，定位根因并给出修复方案。');
                  setSyncVersion((v) => v + 1);
                }}
                className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5 text-[12.5px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <Wrench
                  className="size-3.5 shrink-0 text-muted-foreground"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>排查构建或测试报错</span>
              </m.button>

              <m.button
                type="button"
                data-slot="welcome-suggestion-refactor"
                initial={
                  playStartupIntro && effectiveMotionMode !== 'off'
                    ? effectiveMotionMode === 'reduced'
                      ? { opacity: 0 }
                      : { opacity: 0, y: 14 }
                    : false
                }
                animate={{ opacity: 1, y: 0 }}
                transition={buildSuggestionTransition(2)}
                onClick={() => {
                  setDraftMarkup('帮我评审近期改动，排查潜在边界问题并给出结构优化建议。');
                  setSyncVersion((v) => v + 1);
                }}
                className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5 text-[12.5px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <Sparkles
                  className="size-3.5 shrink-0 text-muted-foreground"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>评审与重构近期改动</span>
              </m.button>

              <m.button
                type="button"
                data-slot="welcome-suggestion-connect-remote"
                initial={
                  playStartupIntro && effectiveMotionMode !== 'off'
                    ? effectiveMotionMode === 'reduced'
                      ? { opacity: 0 }
                      : { opacity: 0, y: 14 }
                    : false
                }
                animate={{ opacity: 1, y: 0 }}
                transition={buildSuggestionTransition(3)}
                onClick={handleOpenConnectNodes}
                className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5 text-[12.5px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <Laptop
                  className="size-3.5 shrink-0 text-muted-foreground"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>连接远端设备</span>
              </m.button>
            </m.div>
          ) : null}
        </AnimatePresence>
      </div>

      <ManualWorkspacePathDialog
        open={pathDialogOpen}
        onOpenChange={setPathDialogOpen}
        manualPath={manualPath}
        onManualPathChange={setManualPath}
        onSubmit={handleConfirmManualPath}
      />

      <AcpAuthDialog
        open={authDialogOpen && Boolean(authGuide?.providerId)}
        onOpenChange={setAuthDialogOpen}
        providerId={authGuide?.providerId ?? ''}
        displayName={authGuide?.providerName || activeProviderDisplayName}
        harnessKind={frozenTurn?.payload.harnessKind ?? selectedHarness}
        authMethods={authGuide?.authMethods ?? []}
        onAuthCompleted={() => {
          setAuthDialogOpen(false);
          handleResumeAuthSubmit();
        }}
      />
      </div>

      <ChatStageResizeHandles chatStageStyleOverride="quiet-tactile" columnBoardReservePx={0} />
    </section>
  );
};
WelcomeStage.displayName = 'WelcomeStage';
