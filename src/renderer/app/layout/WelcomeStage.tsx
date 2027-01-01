/**
 * `[Renderer]` 工作台居中新建会话欢迎舞台组件（对应 `/nodes/$nodeId/` 默认空态路由）。
 */

import * as React from 'react';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { AnimatePresence, animate, m } from 'motion/react';
import { useNavigate } from '@tanstack/react-router';
import { Compass, History, Laptop, Sparkles, Wrench } from 'lucide-react';
import { VerdorBrandIcon } from '@/components/icons';
import { resolveDeviceColorTone } from '@/components/ui/device-color-registry';
import { TagPill } from '@/components/ui/tag-pill';
import {
  hasTempCloneMountSpec,
  toWireProjectMountSpec,
  type BootstrapAuthRequiredEvent__Output,
  type DraftMountSpec,
  type HarnessAuthMethod__Output,
  type HarnessKind,
  type ProjectMountSpecInput,
  type SessionSummary__Output,
  type TurnAttachmentInput,
} from '@shared/types/index';
import { AuthGuideCard } from '@/features/approval';
import { sanitizeBootstrapCopyText } from '@/features/chat-timeline';
import {
  consumePendingGenieMessage,
  markPendingGenieMessage,
} from '@/components/ui/magic-send-genie';
import {
  ComposerBar,
  applyDraftSkillSelection,
  buildProviderCatalog,
  isAuthRequiredError,
  type ComposerSubmitOutcome,
  type NamedProviderEntry,
} from '@/features/composer/index';
import { resolveDefaultNewSessionTargetNodeId } from '@/features/composer/ComposerBar';
import {
  rememberDraftModelPreference,
  rememberProviderSelection,
  restoreDraftProvider,
} from '@/features/composer/providerCatalog';
import { AcpAuthDialog } from '@/features/settings/index';
import {
  resolveDeviceDisplayName,
  resolveDeviceLinkLabel,
} from '@/features/sidebar/deviceDisplayHelpers';
import { extractProjectName } from '@/lib/format';
import { useCanOpenLocalFiles } from '@/lib/localFileActions';
import {
  computeLaunchEmblemFlipDelta,
  consumeLaunchEmblemSnapshot,
  type LaunchEmblemSnapshot,
} from '@/lib/launchHandoff';
import {
  CHOREO_DELAY_COMPOSER_SEC,
  CHOREO_DELAY_WELCOME_HERO_SEC,
  CHOREO_STAGGER_ITEM_SEC,
  CHOREO_STAGGER_WELCOME_PILL_SEC,
  EASE_MICRO,
  REDUCED_FADE_MAX_MS,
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
import {
  consumeDraft,
  loadDraftFromServer,
  readDraft,
  releaseDraftFilesPreviewUrls,
  restoreDraftIfEmpty,
  sessionDraftKey,
  updateDraft,
  useComposerDraft,
  welcomeDraftKey,
  type ComposerDraft,
} from '@/features/composer/composerDraft';
import { useOpenProjectsHub } from '@/features/projects';
import { useConnectionStore } from '@/stores/connection.store';
import { WelcomeProjectCard } from '@/features/project-library';
import { orderedDraftRepos } from '@/features/project-library/workspaceSelection';
import {
  hasTempCloneWorktreeCapability,
  resolveEffectiveDraftMountSpecs,
  sanitizeWorkspaceRpcRoot,
  useProjectStore,
} from '@/stores/project.store';
import { projectNodeStoresForFocus } from '@/app/Providers';
import {
  buildSessionRightSideSanitizeContext,
  enterWelcomeStage,
  handleSessionDeleted,
  handoffWelcomeRightSideToSession,
  hydrateSessionFromServer,
  resetWelcomeRightSide,
  restoreWelcomeRightSideFromBackup,
  shouldHandoffWelcomeRightSide,
  snapshotWelcomeRightSideForRollback,
} from '@/stores/right-side-session.coordinator';
import {
  onFocusWelcomeComposer,
  onFocusWelcomeProjectPicker,
} from './welcomeFocusBridge';
import {
  runSessionBootstrapStream,
  useSessionStore,
} from '@/stores/session.store';
import { parseBootstrapPhase } from '@/stores/session/bootstrap';
import type { BootstrapStepItem } from '@/stores/session/types';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { CorridorColumn } from './CorridorMotion';
import {
  beginConversationEntrance,
  cancelConversationEntrance,
  registerDeferredRightSideAction,
} from './conversationEntranceGate';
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
  readonly accountId?: string;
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
  readonly targetNodeId: string;
  readonly workspaceRoot: string;
  readonly repoIds: readonly string[];
  readonly initialMounts?: readonly ProjectMountSpecInput[];
  readonly hasLongBootstrapMounts: boolean;
  readonly initialTagIds: readonly string[];
  readonly title: string;
  readonly providerName: string;
}

export function buildInitialMountsForWelcomeDraft(
  draftMountSpecs: readonly DraftMountSpec[],
  draftRepoIds: readonly string[],
  supportsTempCloneWorktree: boolean,
): {
  readonly initialMounts?: ProjectMountSpecInput[];
  readonly hasLongBootstrapMounts: boolean;
  readonly unsupportedStructuredMounts?: boolean;
} {
  const effective = resolveEffectiveDraftMountSpecs(draftMountSpecs, draftRepoIds);
  const needsStructured = effective.some((spec) =>
    Boolean(
      spec.tempClone?.remoteUrl?.trim() ||
        spec.worktreePath?.trim() ||
        spec.createBranch?.trim() ||
        spec.autoAttachNewWorktrees,
    ),
  );
  if (!needsStructured || effective.length === 0) {
    return { hasLongBootstrapMounts: false };
  }
  if (!supportsTempCloneWorktree) {
    return {
      unsupportedStructuredMounts: true,
      hasLongBootstrapMounts: false,
    };
  }
  const initialMounts: ProjectMountSpecInput[] = effective.map((spec) => {
    const wire = toWireProjectMountSpec(spec);
    return {
      ...(wire.repoId ? { repoId: wire.repoId } : {}),
      ...(wire.mountAlias ? { mountAlias: wire.mountAlias } : {}),
      ...(wire.worktreePath ? { worktreePath: wire.worktreePath } : {}),
      ...(wire.worktreeBranch ? { worktreeBranch: wire.worktreeBranch } : {}),
      ...(wire.createBranch ? { createBranch: wire.createBranch } : {}),
      ...(wire.baseRef ? { baseRef: wire.baseRef } : {}),
      ...(wire.autoAttachNewWorktrees ? { autoAttachNewWorktrees: true } : {}),
      ...(wire.tempClone?.remoteUrl
        ? {
            tempClone: {
              remoteUrl: wire.tempClone.remoteUrl,
              ...(wire.tempClone.cloneRef ? { cloneRef: wire.tempClone.cloneRef } : {}),
              ...(wire.tempClone.depth !== undefined ? { depth: wire.tempClone.depth } : {}),
              ...(wire.tempClone.fullClone ? { fullClone: true } : {}),
              ...(wire.tempClone.mountAlias ? { mountAlias: wire.tempClone.mountAlias } : {}),
            },
          }
        : {}),
    };
  });
  const hasLongBootstrapMounts =
    hasTempCloneMountSpec(initialMounts) ||
    initialMounts.some((item) => Boolean(item.createBranch?.trim()));
  return {
    initialMounts,
    hasLongBootstrapMounts,
  };
}

type BootstrapUiPhase =
  | 'idle'
  | 'bootstrapping'
  | 'auth_required'
  | 'dispatching'
  | 'entering';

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
  return (
    cleaned ||
    String(
      rendererI18n.t('app.welcome.authReasonFallback', {
        ns: 'nav',
        lng: getActiveRendererLocale(),
      }),
    )
  );
}

const welcomeActionClass =
  'inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45';

// ==============================
// 导出欢迎舞台组件
// ==============================

/**
 * `[Renderer]` 新建对话欢迎舞台与首条消息发送转场协调器。
 *
 * @remarks
 * - `idle` 态居中展示品牌徽标、时段问候语、输入舱与快捷起步胶囊；
 * - 提交首条消息后停留在居中欢迎舞台直接进入等待态（不提前触发布局动画，不展示初始化步骤列表），
 *   依次完成会话准备与首条 `submitTurn` 发送并收到服务端确认受理；
 * - 仅在确认消息发送出去后，才消费草稿并播放进入对话转场动画：问候抬头与起步胶囊轻盈退场，
 *   输入舱沿 `SPRING_VELVET_DOCK` 合成层 FLIP 平滑落底，落稳后无缝切入 `SessionChatPage` 并展开右侧看板；
 * - 支持等待期「取消」、`AUTH_REQUIRED` 纯 GUI 授权续跑、失败原地保稿重试与切会话自动中止隔离。
 */
export const WelcomeStage: React.FC<WelcomeStageProps> = ({ greetingName, className }) => {
  const { t } = useAppTranslation('nav');
  const { t: tCommon } = useAppTranslation('common');
  const { t: tChat } = useAppTranslation('chat');
  const { t: tProjects } = useAppTranslation('projects');
  const navigate = useNavigate();

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId);
  const nodes = useConnectionStore((s) => s.nodes);
  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const localDeviceId = useConnectionStore((s) => s.localDeviceId);
  const lastNewSessionDeviceId = useConnectionStore((s) => s.lastNewSessionDeviceId);
  const setLastNewSessionDeviceId = useConnectionStore((s) => s.setLastNewSessionDeviceId);
  const refreshConfigSummary = useConnectionStore((s) => s.refreshConfigSummary);
  const storeConnectionStatus = useConnectionStore((s) => s.connection.status);
  const storeConnectionMode = useConnectionStore((s) => s.connection.mode);
  const storeEndpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const storeHarnesses = useConnectionStore((s) => s.connection.harnesses);

  const defaultTargetNodeId = React.useMemo(
    () =>
      resolveDefaultNewSessionTargetNodeId({
        devices,
        devicesById,
        viewScope,
        lastNewSessionDeviceId,
        localDeviceId,
        focusedNodeId,
        activeNodeId,
      }),
    [
      activeNodeId,
      devices,
      devicesById,
      focusedNodeId,
      lastNewSessionDeviceId,
      localDeviceId,
      viewScope,
    ],
  );

  const [selectedTargetNodeId, setSelectedTargetNodeId] = React.useState<string>(
    () => defaultTargetNodeId || activeNodeId || '',
  );

  React.useEffect(() => {
    if (viewScope && viewScope !== 'all') {
      const scoped = devicesById[viewScope];
      if (scoped && scoped.status === 'connected' && !scoped.reconnecting) {
        if (selectedTargetNodeId !== scoped.deviceId) {
          setSelectedTargetNodeId(scoped.deviceId);
        }
        return;
      }
    }
    const currentDevice = selectedTargetNodeId ? devicesById[selectedTargetNodeId] : undefined;
    const currentStillConnected = Boolean(
      currentDevice && currentDevice.status === 'connected' && !currentDevice.reconnecting,
    );
    if (
      (!selectedTargetNodeId || (devices.length > 0 && !currentStillConnected)) &&
      defaultTargetNodeId &&
      selectedTargetNodeId !== defaultTargetNodeId
    ) {
      setSelectedTargetNodeId(defaultTargetNodeId);
    }
  }, [defaultTargetNodeId, devices.length, devicesById, selectedTargetNodeId, viewScope]);

  const effectiveTargetNodeId = selectedTargetNodeId || defaultTargetNodeId || activeNodeId || '';
  const targetDevice = effectiveTargetNodeId ? (devicesById[effectiveTargetNodeId] ?? null) : null;
  const connectionStatus = targetDevice ? targetDevice.status : storeConnectionStatus;
  const connectionMode = targetDevice ? targetDevice.mode : storeConnectionMode;
  const endpointAddress = targetDevice ? targetDevice.endpointAddress : storeEndpointAddress;
  const harnesses = targetDevice ? targetDevice.harnesses : storeHarnesses;

  const handleSelectTargetNode = React.useCallback(
    (nextNodeId: string) => {
      const clean = nextNodeId.trim();
      if (!clean) return;
      setSelectedTargetNodeId(clean);
      setLastNewSessionDeviceId(clean);
      projectNodeStoresForFocus(clean);
      enterWelcomeStage(clean);
      const projectStore = useProjectStore.getState();
      if (!projectStore.byNode?.[clean]?.loaded && typeof projectStore.loadForNode === 'function') {
        void projectStore.loadForNode(clean).catch(() => {});
      }
      if (!useConnectionStore.getState().configSummaryByNode?.[clean]) {
        void refreshConfigSummary(clean).catch(() => {});
      }
    },
    [refreshConfigSummary, setLastNewSessionDeviceId],
  );

  // 响应右侧栏引导态的「选择项目」/「开始对话」轻聚焦请求（design/0102）。
  const projectCardSlotRef = React.useRef<HTMLDivElement | null>(null);
  const [highlightProjectPicker, setHighlightProjectPicker] = React.useState(false);
  React.useEffect(() => {
    let highlightTimer: ReturnType<typeof setTimeout> | null = null;
    const unsubPicker = onFocusWelcomeProjectPicker(() => {
      const el = projectCardSlotRef.current;
      el?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      const btn = el?.querySelector?.('button') as HTMLElement | null;
      btn?.focus?.();
      setHighlightProjectPicker(true);
      if (highlightTimer !== null) clearTimeout(highlightTimer);
      highlightTimer = setTimeout(() => {
        highlightTimer = null;
        setHighlightProjectPicker(false);
      }, 1400);
    });
    const unsubComposer = onFocusWelcomeComposer(() => {
      const editor = composerDockRef.current?.querySelector?.(
        '[data-slot="composer-inline-editor"]',
      ) as HTMLElement | null;
      editor?.focus?.();
    });
    return () => {
      unsubPicker();
      unsubComposer();
      if (highlightTimer !== null) clearTimeout(highlightTimer);
    };
  }, []);

  React.useEffect(() => {
    if (!effectiveTargetNodeId || connectionStatus !== 'connected') return;
    const projectStore = useProjectStore.getState();
    if (!projectStore.byNode?.[effectiveTargetNodeId]?.loaded && typeof projectStore.loadForNode === 'function') {
      void projectStore.loadForNode(effectiveTargetNodeId).catch(() => {});
    }
  }, [connectionStatus, effectiveTargetNodeId]);

  const sessions = useSessionStore((s) => s.sessions);
  const tagDefinitions = useSessionStore((s) => s.tagDefinitions);
  const draftTagIds = useSessionStore((s) => s.draftTagIds);
  const setDraftTagIds = useSessionStore((s) => s.setDraftTagIds);
  const toggleDraftTagId = useSessionStore((s) => s.toggleDraftTagId);
  const loadTagDefinitions = useSessionStore((s) => s.loadTagDefinitions);
  const draftWorkspaceRoot = useSessionStore((s) => s.draftWorkspaceRoot);

  React.useEffect(() => {
    if (draftTagIds.length > 0 && tagDefinitions.length === 0) {
      void loadTagDefinitions();
    }
  }, [draftTagIds.length, loadTagDefinitions, tagDefinitions.length]);
  const prefill = useSessionStore((s) => s.welcomeDraftMarkup);
  const setWelcomeDraftMarkup = useSessionStore((s) => s.setWelcomeDraftMarkup);
  const openNewSessionDraft = useSessionStore((s) => s.openNewSessionDraft);
  const finalizeCreatedSession = useSessionStore((s) => s.finalizeCreatedSession);
  const sendCommand = useSessionStore((s) => s.sendCommand);

  const projectActiveNodeId = useProjectStore((s) => s.activeNodeId);
  const projectByNode = useProjectStore((s) => s.byNode);
  const storeDraftRepoIds = useProjectStore((s) => s.draftRepoIds);
  const storeDraftMountSpecs = useProjectStore((s) => s.draftMountSpecs);
  const storeRegisteredRepos = useProjectStore((s) => s.registeredRepos);
  const targetProjectBucket =
    effectiveTargetNodeId &&
    effectiveTargetNodeId !== projectActiveNodeId &&
    projectByNode?.[effectiveTargetNodeId]
      ? projectByNode[effectiveTargetNodeId]
      : null;
  const draftRepoIds = targetProjectBucket?.draftRepoIds ?? storeDraftRepoIds;
  const draftMountSpecs = targetProjectBucket?.draftMountSpecs ?? storeDraftMountSpecs;
  const registeredRepos = targetProjectBucket?.registeredRepos ?? storeRegisteredRepos;
  const unsupportedByNode = useProjectStore((s) => s.unsupportedByNode);
  const clearDraftMounts = useProjectStore((s) => s.clearDraftMounts);

  const nodeKey = effectiveTargetNodeId || endpointAddress || 'default';
  const legacyDaemonMode = Boolean(unsupportedByNode[nodeKey]);
  const canOpenLocalOnTarget = useCanOpenLocalFiles(effectiveTargetNodeId || undefined);

  const setWorkspaceRoot = useWorkspaceStore((s) => s.setWorkspaceRoot);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  // 捕获一次性冷启动入场快照，仅在启卷冷启动完成切入时执行 Act II 三段编排（spec/0020 条款 6）。
  const [playStartupIntro] = React.useState(() => useUiStore.getState().startupIntroPending);
  const { maxWidthStyle: welcomeMaxWidthStyle } = useChatStageWidth({
    columnBoardReservePxOverride: 0,
  });

  const heroMotionRef = React.useRef<HTMLDivElement | null>(null);
  const emblemFlipRef = React.useRef<HTMLDivElement | null>(null);
  const pendingEmblemSnapshotRef = React.useRef<LaunchEmblemSnapshot | null>(null);
  const emblemFlipDoneRef = React.useRef(false);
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
    const effectiveSpecs = resolveEffectiveDraftMountSpecs(draftMountSpecs, draftRepoIds);
    const firstLocalSpec = effectiveSpecs.find((spec) => !spec.tempClone?.remoteUrl?.trim() && spec.repoId);
    if (firstLocalSpec?.worktreePath?.trim()) {
      return sanitizeWorkspaceRpcRoot(firstLocalSpec.worktreePath);
    }
    if (draftRepoIds.length === 0) return '';
    const firstRepo = orderedDraftRepos(draftRepoIds, registeredRepos)[0];
    return sanitizeWorkspaceRpcRoot(firstRepo?.originRootPath);
  }, [draftMountSpecs, draftRepoIds, registeredRepos]);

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
  const [cancellingBootstrap, setCancellingBootstrap] = React.useState(false);
  const [frozenTurn, setFrozenTurn] = React.useState<FrozenPendingTurn | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [authGuide, setAuthGuide] = React.useState<PendingAuthGuideState | null>(null);
  const [pathDialogOpen, setPathDialogOpen] = React.useState(false);
  const [manualPath, setManualPath] = React.useState(effectiveWorkspaceRoot);

  // H08 / H03 同步并发锁与流生命周期控制。
  const submittingRef = React.useRef(false);
  const activeTokenRef = React.useRef(0);
  const activeStreamRef = React.useRef<{ cancel: () => void } | null>(null);
  const pendingEnterChatRef = React.useRef<{ readonly token: number; readonly run: () => void } | null>(
    null,
  );
  const pendingOutcomeResolveRef = React.useRef<((outcome: ComposerSubmitOutcome) => void) | null>(
    null,
  );
  const bootstrapPhaseRef = React.useRef<BootstrapUiPhase>('idle');
  bootstrapPhaseRef.current = bootstrapPhase;
  const completedDispatchedRef = React.useRef(false);

  const isWaitingSend = bootstrapPhase === 'bootstrapping' || bootstrapPhase === 'dispatching';
  const isEnteringChatLayout = bootstrapPhase === 'entering';

  // Act I → Act II 一次性精确 FLIP：消费启卷屏退场瞬间捕获的品牌印记视口矩形，
  // 沿全屏正中轴纯垂直单段丝绒落位并立即释放内联变换，确保 T+560ms 侧栏推入与后续开关侧栏时
  // 随 CorridorColumn 刚体同步平移零闪跳（彻底杜绝永久 layoutId 二次偏移叠加）。
  React.useLayoutEffect(() => {
    if (!playStartupIntro || emblemFlipDoneRef.current || isEnteringChatLayout) {
      return undefined;
    }
    if (!pendingEmblemSnapshotRef.current) {
      pendingEmblemSnapshotRef.current = consumeLaunchEmblemSnapshot();
    }
    const snapshot = pendingEmblemSnapshotRef.current;
    const el = emblemFlipRef.current;
    if (!snapshot || !el) {
      return undefined;
    }

    if (effectiveMotionMode === 'off') {
      pendingEmblemSnapshotRef.current = null;
      emblemFlipDoneRef.current = true;
      return undefined;
    }

    if (effectiveMotionMode === 'reduced') {
      el.style.opacity = '0';
      const finishReduced = () => {
        el.style.opacity = '';
        pendingEmblemSnapshotRef.current = null;
        emblemFlipDoneRef.current = true;
      };
      let controls: { stop: () => void } | null = null;
      const fallbackTimer = window.setTimeout(finishReduced, REDUCED_FADE_MAX_MS + 80);
      try {
        controls = animate(
          el,
          { opacity: [0, 1] },
          {
            duration: REDUCED_FADE_MAX_MS / 1000,
            ease: 'easeOut',
            onComplete: () => {
              window.clearTimeout(fallbackTimer);
              finishReduced();
            },
          },
        );
      } catch {
        window.clearTimeout(fallbackTimer);
        finishReduced();
      }
      return () => {
        window.clearTimeout(fallbackTimer);
        controls?.stop();
        el.style.opacity = '';
      };
    }

    const targetRect = el.getBoundingClientRect();
    const { deltaX, deltaY, scale } = computeLaunchEmblemFlipDelta(snapshot, targetRect);
    if (
      Math.abs(deltaX) < 0.5 &&
      Math.abs(deltaY) < 0.5 &&
      Math.abs(scale - 1) < 0.01
    ) {
      pendingEmblemSnapshotRef.current = null;
      emblemFlipDoneRef.current = true;
      return undefined;
    }

    // 首帧绘制前同步定锚至 LaunchSplash 品牌印记的最后像素坐标，确保视觉零闪烁一镜到底衔接。
    el.style.transformOrigin = 'center center';
    el.style.willChange = 'transform';
    el.style.transform = `translate3d(${deltaX}px, ${deltaY}px, 0) scale(${scale})`;

    const finish = () => {
      el.style.transform = '';
      el.style.transformOrigin = '';
      el.style.willChange = '';
      pendingEmblemSnapshotRef.current = null;
      emblemFlipDoneRef.current = true;
    };

    let controls: { stop: () => void } | null = null;
    const fallbackTimer = window.setTimeout(finish, 620);

    try {
      controls = animate(
        el,
        { x: [deltaX, 0], y: [deltaY, 0], scale: [scale, 1] },
        {
          ...logoSpringTransition,
          restDelta: 0.4,
          restSpeed: 8,
          onComplete: () => {
            window.clearTimeout(fallbackTimer);
            finish();
          },
        },
      );
    } catch {
      window.clearTimeout(fallbackTimer);
      finish();
    }

    return () => {
      window.clearTimeout(fallbackTimer);
      controls?.stop();
      el.style.transform = '';
      el.style.transformOrigin = '';
      el.style.willChange = '';
    };
  }, [effectiveMotionMode, isEnteringChatLayout, logoSpringTransition, playStartupIntro]);

  const settleSubmitOutcome = React.useCallback((outcome: ComposerSubmitOutcome) => {
    const resolver = pendingOutcomeResolveRef.current;
    pendingOutcomeResolveRef.current = null;
    if (resolver) {
      resolver(outcome);
    }
  }, []);

  // 确认消息发送出去后才触发 FLIP 合成层下移：统一通过 motion/react `animate()` 驱动 SPRING_VELVET_DOCK 真弹簧，
  // 落稳瞬间无缝切入目标会话页并展开右侧看板（spec/0020 条款 2–3）。
  React.useLayoutEffect(() => {
    if (!isEnteringChatLayout) return;
    const pendingEnter = pendingEnterChatRef.current;
    const firstTop = pendingFlipFromTopRef.current;
    pendingFlipFromTopRef.current = null;

    let entered = false;
    const commitEnter = () => {
      if (entered) return;
      entered = true;
      pendingEnterChatRef.current = null;
      pendingEnter?.run();
    };

    if (effectiveMotionMode === 'off') {
      commitEnter();
      return;
    }

    if (effectiveMotionMode === 'reduced') {
      const timer = window.setTimeout(commitEnter, 120);
      return () => {
        window.clearTimeout(timer);
      };
    }

    const el = composerDockRef.current;
    const lastTop = el ? el.getBoundingClientRect().top : null;
    const deltaY = firstTop !== null && lastTop !== null ? firstTop - lastTop : 0;
    if (!el || Math.abs(deltaY) < 2) {
      const timer = window.setTimeout(commitEnter, 240);
      return () => {
        window.clearTimeout(timer);
      };
    }

    const dockTransition = resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_DOCK, {
      isWindowVisible,
    });

    el.style.willChange = 'transform';
    let controls: { stop: () => void } | null = null;
    const fallbackTimer = window.setTimeout(() => {
      el.style.transform = '';
      el.style.willChange = '';
      commitEnter();
    }, 420);

    try {
      controls = animate(el, { y: [deltaY, 0] }, {
        ...dockTransition,
        restDelta: 0.5,
        restSpeed: 10,
        onComplete: () => {
          window.clearTimeout(fallbackTimer);
          el.style.transform = '';
          el.style.willChange = '';
          commitEnter();
        },
      });
    } catch {
      window.clearTimeout(fallbackTimer);
      el.style.transform = '';
      el.style.willChange = '';
      commitEnter();
    }

    return () => {
      window.clearTimeout(fallbackTimer);
      controls?.stop();
      el.style.transform = '';
      el.style.willChange = '';
    };
  }, [isEnteringChatLayout, effectiveMotionMode, resolvedMotionMode, isWindowVisible]);

  // 草稿留在原键下直到发送确认；切项目或卸载时同步取消旧建会流与待切入转场。
  React.useLayoutEffect(() => {
    setFrozenTurn(null);
    setBootstrapPhase('idle');
    setBootstrapSteps([]);
    setCancellingBootstrap(false);
    setAuthGuide(null);
    setError(null);
    pendingEnterChatRef.current = null;
    return () => {
      activeTokenRef.current += 1;
      pendingEnterChatRef.current = null;
      if (
        !completedDispatchedRef.current &&
        submittingRef.current &&
        bootstrapPhaseRef.current !== 'dispatching' &&
        bootstrapPhaseRef.current !== 'entering'
      ) {
        activeStreamRef.current?.cancel();
      }
      activeStreamRef.current = null;
      submittingRef.current = false;
      settleSubmitOutcome('skipped');
    };
  }, [draftKey, settleSubmitOutcome]);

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
    : t('app.welcome.chooseWorkspace');

  const allowLocalDirectoryPicker =
    devices.length > 0
      ? capabilities.canSelectLocalDir && canOpenLocalOnTarget
      : capabilities.canSelectLocalDir;

  const handleChooseWorkspace = React.useCallback(async () => {
    setError(null);
    if (allowLocalDirectoryPicker) {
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
  }, [allowLocalDirectoryPicker, effectiveWorkspaceRoot, openNewSessionDraft, setWorkspaceRoot]);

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

  const cleanupUnstartedSession = React.useCallback(
    async (sessionId: string, fallbackWorkspaceRoot: string, targetNodeId?: string) => {
      cancelConversationEntrance(sessionId);
      const baseClient = getVerdorClient();
      const client =
        targetNodeId && typeof baseClient.forNode === 'function'
          ? baseClient.forNode(targetNodeId)
          : baseClient;
      if (typeof client.deleteSession === 'function') {
        try {
          await client.deleteSession({ sessionId });
        } catch {
          // 忽略孤儿会话回收异常，后续仍同步重置当前草稿态。
        }
      }
      const store = useSessionStore.getState();
      if (store.activeSessionId === sessionId) {
        store.openNewSessionDraft(legacyDaemonMode ? fallbackWorkspaceRoot : '');
      }
      void store.refreshSessions('', '', targetNodeId || undefined);
    },
    [legacyDaemonMode],
  );

  const launchBootstrapStream = React.useCallback(
    (frozen: FrozenPendingTurn) => {
      activeStreamRef.current?.cancel();
      const token = ++activeTokenRef.current;
      completedDispatchedRef.current = false;
      pendingEnterChatRef.current = null;
      submittingRef.current = true;
      const bootstrapTargetNodeId =
        frozen.targetNodeId ||
        effectiveTargetNodeId ||
        activeNodeId ||
        useConnectionStore.getState().activeNodeId ||
        '';
      const bootstrapNodeKey = bootstrapTargetNodeId || nodeKey;

      setError(null);
      setAuthGuide(null);
      setBootstrapSteps([]);
      setCancellingBootstrap(false);
      setBootstrapPhase('bootstrapping');

      const hasStructuredMounts = Boolean(
        !legacyDaemonMode && frozen.initialMounts && frozen.initialMounts.length > 0,
      );
      if (hasStructuredMounts && !hasTempCloneWorktreeCapability(bootstrapTargetNodeId || undefined)) {
        submittingRef.current = false;
        settleSubmitOutcome('failed');
        const hint = tProjects('tempClone.unsupportedHint');
        setError(hint);
        useUiStore.getState().pushToast(hint, 'warning');
        setFrozenTurn(null);
        setBootstrapPhase('idle');
        return;
      }

      const streamHandle = runSessionBootstrapStream(
        {
          workspaceRoot: legacyDaemonMode ? frozen.workspaceRoot : '',
          ...(legacyDaemonMode
            ? {}
            : hasStructuredMounts
              ? { initialMounts: [...frozen.initialMounts!] }
              : { repoIds: [...frozen.repoIds] }),
          ...(frozen.initialTagIds.length > 0 ? { initialTagIds: [...frozen.initialTagIds] } : {}),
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
          onStepsChange: (steps) => {
            if (activeTokenRef.current !== token) return;
            setBootstrapSteps(steps);
          },
          onAuthRequired: (authEv: BootstrapAuthRequiredEvent__Output) => {
            if (activeTokenRef.current !== token) return;
            activeStreamRef.current = null;
            submittingRef.current = false;
            // BUG 0110：鉴权中断时立即结算提交通道，释放 useComposerSubmit.submittingLockRef。
            settleSubmitOutcome('failed');
            setBootstrapPhase('auth_required');
            setAuthGuide({
              providerId: authEv.providerId || frozen.payload.providerId || selectedProviderId,
              providerName: authEv.providerName || frozen.providerName,
              reason: sanitizeAuthGuideReason(authEv.reason),
              authUrl: authEv.authUrl || extractSafeAuthUrl(authEv.reason),
              authMethods: authEv.authMethods ?? [],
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
              setAuthGuide({
                providerId: frozen.payload.providerId || selectedProviderId,
                providerName: frozen.providerName,
                reason: sanitizeAuthGuideReason(err.message),
                authUrl: extractSafeAuthUrl(err.message),
              });
              return;
            }
            const errMsg =
              sanitizeBootstrapCopyText(presentError(err).message) || t('app.welcome.sendFailed');
            setError(errMsg);
            setFrozenTurn(null);
            setBootstrapPhase('idle');
          },
          onReady: (created: SessionSummary__Output) => {
            if (activeTokenRef.current !== token) return;
            activeStreamRef.current = null;
            setBootstrapPhase('dispatching');

            void (async () => {
              let sessionFinalized = false;
              const handoffNodeId = bootstrapTargetNodeId || effectiveTargetNodeId || 'default-node';
              const welcomeBackup = snapshotWelcomeRightSideForRollback(handoffNodeId);
              const draftRepoIdsSnapshot = [...useProjectStore.getState().draftRepoIds];
              const willHandoff = shouldHandoffWelcomeRightSide(handoffNodeId);
              const clientCmdId =
                typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                  ? crypto.randomUUID()
                  : `cmd-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

              try {
                // 先登记乐观首轮再水合会话，确保 selectSession 返回初始空快照时无缝保留该乐观用户气泡。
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
                  bootstrapTargetNodeId || undefined,
                  {
                    entranceMode: willHandoff ? 'welcome-handoff' : 'new-session',
                    firstMessageClientCmdId: clientCmdId,
                    beforeSelectCreated: async (createdSummary) => {
                      if (willHandoff) {
                        await handoffWelcomeRightSideToSession(
                          handoffNodeId,
                          createdSummary,
                          draftRepoIdsSnapshot,
                        );
                      } else {
                        resetWelcomeRightSide(handoffNodeId);
                      }
                    },
                  },
                );
                sessionFinalized = true;
                if (activeTokenRef.current !== token) {
                  handleSessionDeleted(created.sessionId, handoffNodeId);
                  restoreWelcomeRightSideFromBackup(welcomeBackup);
                  useSessionStore
                    .getState()
                    .rollbackOptimisticUserTurn(created.sessionId, clientCmdId);
                  void cleanupUnstartedSession(
                    created.sessionId,
                    frozen.workspaceRoot,
                    bootstrapTargetNodeId || undefined,
                  );
                  return;
                }

                // 建会就绪后固化本次实际使用的智能体与模型偏好，防止下次新开回退旧选择（BUG 0102）。
                const committedProviderId = frozen.payload.providerId || selectedProviderId;
                const committedModelValue =
                  frozen.model.modelProvider && frozen.model.modelId
                    ? `${frozen.model.modelProvider}::${frozen.model.modelId}`
                    : frozen.model.modelId || created.modelId || '';
                rememberProviderSelection(committedProviderId, bootstrapNodeKey);
                if (committedModelValue) {
                  rememberDraftModelPreference(
                    committedProviderId,
                    committedModelValue,
                    bootstrapNodeKey,
                    {
                      rememberProvider: true,
                    },
                  );
                }

                if (!legacyDaemonMode) {
                  clearDraftMounts(bootstrapTargetNodeId || undefined);
                }
                if (frozen.initialTagIds.length > 0) {
                  setDraftTagIds([]);
                }

                const capturedDraftKey = draftKey;
                const capturedFrozenDraft = frozen.draft;
                const createdSessionDraftKey = sessionDraftKey(bootstrapNodeKey, created.sessionId);
                consumeDraft(capturedDraftKey, capturedFrozenDraft, { keepPreviewUrls: true });
                setSyncVersion((v) => v + 1);

                completedDispatchedRef.current = true;
                submittingRef.current = false;
                settleSubmitOutcome('sent');

                const submitTurnPayload = {
                  prompt: frozen.payload.prompt,
                  mentions: [...frozen.payload.mentions],
                  ...(frozen.payload.attachments && frozen.payload.attachments.length > 0
                    ? { attachments: [...frozen.payload.attachments] }
                    : {}),
                  ...frozen.model,
                };

                // 后台异步应用技能并派发首条消息，不阻塞进入对话页与乐观首轮展示。
                let initialTurnSubmitFailed = false;
                void (async () => {
                  try {
                    await applyDraftSkillSelection(
                      created.sessionId,
                      frozen.payload.selectedSkillNames,
                      frozen.payload.availableSkillNames,
                      bootstrapTargetNodeId || undefined,
                    );
                    let confirmedTurnId = '';
                    try {
                      const ack = await sendCommand(
                        {
                          sessionId: created.sessionId,
                          clientCmdId,
                          submitTurn: submitTurnPayload,
                        },
                        bootstrapTargetNodeId ? { nodeId: bootstrapTargetNodeId } : undefined,
                      );
                      if (ack?.status === 'COMMAND_ACK_STATUS_REJECTED') {
                        throw new Error(ack.message || t('app.welcome.messageSendFailed'));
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
                    initialTurnSubmitFailed = true;
                    consumePendingGenieMessage(created.sessionId, frozen.firstMessage, clientCmdId);
                    useSessionStore
                      .getState()
                      .rollbackOptimisticUserTurn(created.sessionId, clientCmdId);
                    restoreDraftIfEmpty(createdSessionDraftKey, {
                      markup: capturedFrozenDraft.markup,
                      files: capturedFrozenDraft.files,
                    });
                    const errText =
                      sanitizeBootstrapCopyText(presentError(sendErr).message) ||
                      t('app.welcome.sendFailed');
                    useUiStore.getState().pushToast(errText, 'error');
                  }
                })();

                const targetNodeId = bootstrapTargetNodeId;
                if (!targetNodeId) {
                  cancelConversationEntrance(created.sessionId);
                  return;
                }

                const enterChat = () => {
                  if (activeTokenRef.current !== token) return;
                  // 欢迎态接力下使用 'welcome-handoff' 保持右侧栏零闪烁并跳过默认 session-start-board 覆盖（design/0102）。
                  beginConversationEntrance(created.sessionId, {
                    mode: willHandoff ? 'welcome-handoff' : 'new-session',
                  });
                  if (!willHandoff) {
                    const initialSanitizeCtx = buildSessionRightSideSanitizeContext(created);
                    hydrateSessionFromServer(created.sessionId, null, initialSanitizeCtx, {
                      nodeId: targetNodeId,
                      isCurrentActive: true,
                      persistIfDefaultCreated: true,
                    });
                  }
                  // 若 390ms FLIP 期间首轮发送已失败回滚，绝不再推入无气泡的幽灵 Genie 记录导致空等 900ms（P0-3）。
                  if (!initialTurnSubmitFailed) {
                    markPendingGenieMessage(created.sessionId, frozen.firstMessage, {
                      messageId: clientCmdId,
                    });
                  }
                  if (!willHandoff) {
                    registerDeferredRightSideAction(
                      created.sessionId,
                      'session-start-board',
                      () => {
                        if (useSessionStore.getState().activeSessionId === created.sessionId) {
                          useUiStore.getState().applySessionStartBoard();
                        }
                      },
                    );
                  }
                  void navigate({
                    to: '/nodes/$nodeId/sessions/$sessionId',
                    params: { nodeId: targetNodeId, sessionId: created.sessionId },
                    replace: true,
                  });
                };

                const curEffectiveMotion = resolveEffectiveMotionMode(
                  useUiStore.getState().resolvedMotionMode,
                  useUiStore.getState().isWindowVisible,
                );
                if (typeof window === 'undefined' || curEffectiveMotion === 'off') {
                  enterChat();
                  return;
                }

                // 乐观首轮就绪后立即采集输入舱纵坐标，切入底部停靠布局执行 FLIP 转场。
                pendingFlipFromTopRef.current =
                  composerDockRef.current?.getBoundingClientRect().top ?? null;
                pendingEnterChatRef.current = { token, run: enterChat };
                setBootstrapPhase('entering');
              } catch (dispatchErr) {
                if (activeTokenRef.current !== token) return;
                handleSessionDeleted(created.sessionId, handoffNodeId);
                restoreWelcomeRightSideFromBackup(welcomeBackup);
                useSessionStore
                  .getState()
                  .rollbackOptimisticUserTurn(created.sessionId, clientCmdId);
                if (sessionFinalized) {
                  void cleanupUnstartedSession(
                    created.sessionId,
                    frozen.workspaceRoot,
                    bootstrapTargetNodeId || undefined,
                  );
                }
                submittingRef.current = false;
                settleSubmitOutcome('failed');
                if (isAuthRequiredError(dispatchErr)) {
                  const rawAuthErrMsg =
                    dispatchErr instanceof Error ? dispatchErr.message : String(dispatchErr);
                  setBootstrapPhase('auth_required');
                  setAuthGuide({
                    providerId: frozen.payload.providerId || selectedProviderId,
                    providerName: frozen.providerName,
                    reason: sanitizeAuthGuideReason(rawAuthErrMsg),
                    authUrl: extractSafeAuthUrl(rawAuthErrMsg),
                  });
                  return;
                }
                const errMsg =
                  sanitizeBootstrapCopyText(presentError(dispatchErr).message) ||
                  t('app.welcome.sendFailed');
                setError(errMsg);
                setFrozenTurn(null);
                setBootstrapPhase('idle');
              }
            })();
          },
        },
        bootstrapTargetNodeId || undefined,
      );

      activeStreamRef.current = streamHandle;
    },
    [
      activeNodeId,
      cleanupUnstartedSession,
      draftKey,
      effectiveTargetNodeId,
      finalizeCreatedSession,
      legacyDaemonMode,
      navigate,
      nodeKey,
      selectedProviderId,
      sendCommand,
      clearDraftMounts,
      setDraftTagIds,
      settleSubmitOutcome,
      t,
      tProjects,
    ],
  );

  const handleCancelAndRestoreDraft = React.useCallback(() => {
    const wasLongBootstrap = Boolean(
      frozenTurn?.hasLongBootstrapMounts ||
        bootstrapSteps.some((step) => {
          const parsed = parseBootstrapPhase(step.phase, step.target);
          return parsed.kind === 'temp_clone' || parsed.kind === 'worktree_create';
        }),
    );
    setCancellingBootstrap(true);
    activeTokenRef.current += 1;
    activeStreamRef.current?.cancel();
    activeStreamRef.current = null;
    pendingEnterChatRef.current = null;
    submittingRef.current = false;

    setFrozenTurn(null);
    setBootstrapSteps([]);
    setCancellingBootstrap(false);
    setAuthGuide(null);
    setError(null);
    setBootstrapPhase('idle');
    setSyncVersion((v) => v + 1);
    settleSubmitOutcome('skipped');
    if (wasLongBootstrap) {
      useUiStore.getState().pushToast(tChat('bootstrap.cancelledNotice'));
    }
  }, [bootstrapSteps, frozenTurn?.hasLongBootstrapMounts, settleSubmitOutcome, tChat]);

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
        throw new Error(t('app.welcome.invalidModelError'));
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
        if (allowLocalDirectoryPicker) {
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
          const msg = t('app.welcome.legacyNeedWorkspace');
          setError(msg);
          setManualPath('');
          setPathDialogOpen(true);
          return 'skipped';
        }
      }

      const rawTitle =
        text || payload.attachments?.[0]?.name || t('app.welcome.attachmentChatFallback');
      const title = rawTitle.length > 36 ? `${rawTitle.slice(0, 36)}…` : rawTitle;
      const effectivePid = payload.providerId || selectedProviderId;
      const providerName = resolveHarnessDisplayName(payload.harnessKind, harnesses, effectivePid);
      const supportsTempCloneWorktree =
        !legacyDaemonMode && hasTempCloneWorktreeCapability(effectiveTargetNodeId || undefined);
      const mountResolution = legacyDaemonMode
        ? { hasLongBootstrapMounts: false }
        : buildInitialMountsForWelcomeDraft(
            draftMountSpecs,
            draftRepoIds,
            supportsTempCloneWorktree,
          );
      if (mountResolution.unsupportedStructuredMounts) {
        const hint = tProjects('tempClone.unsupportedHint');
        setError(hint);
        useUiStore.getState().pushToast(hint, 'warning');
        return 'failed';
      }
      const frozen: FrozenPendingTurn = {
        draft,
        model,
        firstMessage: payload.prompt || payload.attachments?.map((file) => file.name).join('\n') || rawTitle,
        targetNodeId: effectiveTargetNodeId,
        payload: {
          ...payload,
          providerId: effectivePid,
        },
        workspaceRoot: workspace,
        repoIds: [...draftRepoIds],
        ...(mountResolution.initialMounts
          ? { initialMounts: mountResolution.initialMounts }
          : {}),
        hasLongBootstrapMounts: mountResolution.hasLongBootstrapMounts,
        initialTagIds: [...draftTagIds],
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
      allowLocalDirectoryPicker,
      draftKey,
      draftMountSpecs,
      draftRepoIds,
      draftTagIds,
      effectiveTargetNodeId,
      effectiveWorkspaceRoot,
      harnesses,
      launchBootstrapStream,
      legacyDaemonMode,
      selectedProviderId,
      t,
      tProjects,
    ],
  );

  const handleResumeAuthSubmit = React.useCallback(() => {
    if (!frozenTurn) return;
    if (!legacyDaemonMode && useProjectStore.getState().draftSelectionWarning) {
      handleCancelAndRestoreDraft();
      return;
    }
    if (
      !legacyDaemonMode &&
      frozenTurn.initialMounts?.length &&
      !hasTempCloneWorktreeCapability(frozenTurn.targetNodeId || effectiveTargetNodeId || undefined)
    ) {
      handleCancelAndRestoreDraft();
      const hint = tProjects('tempClone.unsupportedHint');
      setError(hint);
      useUiStore.getState().pushToast(hint, 'warning');
      return;
    }
    launchBootstrapStream(frozenTurn);
  }, [
    effectiveTargetNodeId,
    frozenTurn,
    handleCancelAndRestoreDraft,
    launchBootstrapStream,
    legacyDaemonMode,
    tProjects,
  ]);

  const openProjectsHub = useOpenProjectsHub();

  const handleOpenSettings = React.useCallback(
    (section: 'projects' | 'agents') => {
      if (section === 'projects') {
        openProjectsHub({ view: 'library' });
        return;
      }
      useUiStore.getState().openSettingsModal(section);
    },
    [openProjectsHub],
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
    () => (effectiveTargetNodeId ? nodes.find((n) => n.nodeId === effectiveTargetNodeId) ?? null : null),
    [effectiveTargetNodeId, nodes],
  );
  const targetDeviceTone = targetDevice ? resolveDeviceColorTone(targetDevice.colorToken) : null;
  const welcomeDeviceLabel = targetDevice
    ? resolveDeviceDisplayName(targetDevice, tCommon('deviceScope.linkLocal'))
    : activeNode?.label?.trim() ||
      (connectionMode === 'remote' ? t('app.welcome.remoteDevice') : t('app.welcome.localDevice'));
  const welcomeReadinessMeta = React.useMemo(() => {
    if (targetDevice && connectionStatus === 'connected' && !targetDevice.reconnecting) {
      return {
        label:
          devices.length > 1
            ? resolveDeviceLinkLabel(targetDevice, tCommon)
            : t('app.welcome.statusReady'),
        dotClass: 'ring-2 ring-primary/15',
        dotColor: targetDeviceTone?.dotColor,
      };
    }
    if (connectionStatus === 'connected') {
      return {
        label: t('app.welcome.statusReady'),
        dotClass: 'bg-primary ring-2 ring-primary/20',
        dotColor: undefined,
      };
    }
    if (connectionStatus === 'connecting') {
      return {
        label: t('app.welcome.statusConnecting'),
        dotClass: 'bg-amber dot-running',
        dotColor: undefined,
      };
    }
    if (connectionStatus === 'error') {
      return {
        label: t('app.welcome.statusError'),
        dotClass: 'bg-destructive',
        dotColor: undefined,
      };
    }
    return {
      label: t('app.welcome.statusDisconnected'),
      dotClass: 'bg-muted-foreground/65',
      dotColor: undefined,
    };
  }, [connectionStatus, devices.length, t, tCommon, targetDevice, targetDeviceTone?.dotColor]);

  const activeProviderDisplayName =
    frozenTurn?.providerName ||
    resolveHarnessDisplayName(selectedHarness, harnesses, selectedProviderId);

  const handleSelectProvider = React.useCallback(
    (provider: NamedProviderEntry) => {
      userPickedProviderRef.current = true;
      setSelectedProviderId(provider.providerId);
      setSelectedHarness(provider.harnessKind);
      rememberProviderSelection(provider.providerId, nodeKey);
      if (bootstrapPhaseRef.current === 'auth_required') {
        setAuthGuide(null);
        setFrozenTurn(null);
        setError(null);
        setBootstrapPhase('idle');
      }
    },
    [nodeKey],
  );

  const welcomePlaceholder = isEnteringChatLayout
    ? t('app.welcome.placeholderEntering')
    : legacyDaemonMode
      ? effectiveWorkspaceRoot
        ? t('app.welcome.placeholderLegacyWithProject', { project: projectName })
        : t('app.welcome.placeholderLegacyEmpty')
      : t('app.welcome.placeholderDefault');

  const topDockNode = authGuide ? (
    <AuthGuideCard
      providerName={authGuide.providerName}
      reason={authGuide.reason}
      authUrl={authGuide.authUrl}
      busy={isWaitingSend}
      onStartInteractiveAuth={
        authGuide.providerId ? () => setAuthDialogOpen(true) : undefined
      }
      onResumeSubmit={handleResumeAuthSubmit}
      onDismiss={handleCancelAndRestoreDraft}
    />
  ) : null;

  return (
    <section
      data-slot="welcome-stage"
      data-bootstrap-phase={bootstrapPhase}
      className={cn('contain-panel relative flex h-full w-full flex-col pr-2', className)}
    >
      <div className="verdor-floating-scrollbar flex min-h-0 w-full flex-1 flex-col items-center overflow-x-hidden overflow-y-auto pl-6 pr-4">
        <CorridorColumn
          data-slot="welcome-stage-column"
          style={welcomeMaxWidthStyle}
          className={cn(
            'relative flex min-h-full w-full flex-col items-center',
            isEnteringChatLayout ? 'justify-end pt-4 pb-4' : 'justify-center pb-16',
          )}
        >
        <AnimatePresence mode="popLayout" initial={playStartupIntro}>
          {!isEnteringChatLayout ? (
            <m.div
              key="welcome-hero"
              ref={heroMotionRef}
              initial={false}
              animate={{ opacity: 1 }}
              exit={heroExitAnim}
              className="flex flex-col items-center select-none"
            >
              {/* 一次性精准 FLIP 品牌印记锚点：从 LaunchSplash 沿全屏中轴纯垂直单段落位，落稳即释放并随 CorridorColumn 刚体右移 */}
              <div className="relative mb-3.5 flex size-12 items-center justify-center">
                {playStartupIntro && effectiveMotionMode === 'full' ? (
                  <span
                    aria-hidden="true"
                    data-slot="welcome-emblem-settle-ripple"
                    className="verdor-emblem-settle-ripple pointer-events-none absolute -inset-1.5 rounded-2xl border"
                  />
                ) : null}
                <div
                  ref={emblemFlipRef}
                  data-slot="welcome-brand-emblem"
                  className="relative flex size-12 items-center justify-center rounded-xl shadow-xs"
                >
                  <VerdorBrandIcon size={48} />
                </div>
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
                  className="mb-4 inline-flex items-center gap-2 text-[12px] text-muted-foreground"
                >
                  <span
                    aria-hidden="true"
                    className={cn('size-1.5 shrink-0 rounded-full', welcomeReadinessMeta.dotClass)}
                    style={
                      welcomeReadinessMeta.dotColor
                        ? { backgroundColor: welcomeReadinessMeta.dotColor }
                        : undefined
                    }
                  />
                  <span className="max-w-[180px] truncate">{welcomeDeviceLabel}</span>
                  <span>{welcomeReadinessMeta.label}</span>
                </m.div>

                <m.h1
                  ref={headingBlurRef}
                  initial={headingEnterPreset.initial}
                  animate={headingEnterPreset.animate}
                  transition={headingEnterPreset.transition}
                  onAnimationComplete={() => clearInlineMotionFilter(headingBlurRef.current)}
                  className="font-serif text-[32px] font-medium tracking-[-0.015em] text-foreground"
                >
                  {resolveTimeGreeting(greetingName, t)}
                </m.h1>
                <m.p
                  ref={subtitleBlurRef}
                  initial={subtitleEnterPreset.initial}
                  animate={subtitleEnterPreset.animate}
                  transition={subtitleEnterPreset.transition}
                  onAnimationComplete={() => clearInlineMotionFilter(subtitleBlurRef.current)}
                  className="mt-1.5 text-[14px] text-muted-foreground"
                >
                  {t('app.welcome.subtitle')}
                </m.p>
              </div>
            </m.div>
          ) : null}
        </AnimatePresence>

        {/* design/0074：居中「素笺双栏」快速工作区与项目选择卡（位于问候抬头与输入舱之间，确认消息发出时同步退场） */}
        <AnimatePresence mode="popLayout" initial={playStartupIntro}>
          {!isEnteringChatLayout ? (
            <m.div
              ref={projectCardSlotRef}
              key="welcome-project-card-slot"
              initial={
                playStartupIntro && effectiveMotionMode !== 'off'
                  ? effectiveMotionMode === 'reduced'
                    ? { opacity: 0 }
                    : { opacity: 0, y: 18, scale: 0.985 }
                  : false
              }
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={heroExitAnim}
              transition={composerIntroTransition}
              className={cn(
                'mt-7 w-full rounded-xl tx-fast',
                highlightProjectPicker && 'ring-2 ring-emphasis/45 ring-offset-2 ring-offset-background',
              )}
            >
              <WelcomeProjectCard
                targetNodeId={effectiveTargetNodeId || undefined}
                legacyDaemonMode={legacyDaemonMode}
                legacyWorkspaceRoot={effectiveWorkspaceRoot}
                onChooseLegacyWorkspace={() => void handleChooseWorkspace()}
                disabled={isWaitingSend || bootstrapPhase === 'auth_required'}
                onOpenProjectSettings={() => handleOpenSettings('projects')}
              />
              {draftTagIds.length > 0 ? (
                <div
                  data-slot="welcome-draft-tags-bar"
                  className="mt-2.5 flex flex-wrap items-center gap-1.5 px-1 text-[12px] text-muted-foreground"
                >
                  <span className="shrink-0">{t('app.welcome.draftTagsLabel')}</span>
                  {draftTagIds.map((tagId) => {
                    const def = tagDefinitions.find((item) => item.tagId === tagId);
                    if (!def) return null;
                    return (
                      <TagPill
                        key={def.tagId}
                        name={def.name}
                        icon={def.icon}
                        colorToken={def.colorToken}
                        size="sm"
                        disabled={isWaitingSend}
                        onRemove={() => toggleDraftTagId(def.tagId)}
                      />
                    );
                  })}
                  <button
                    type="button"
                    disabled={isWaitingSend}
                    onClick={() => setDraftTagIds([])}
                    className="ml-1 cursor-pointer rounded-sm px-1.5 py-0.5 text-[11.5px] text-muted-foreground tx-fast hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
                  >
                    {t('app.welcome.clearDraftTags')}
                  </button>
                </div>
              ) : null}
            </m.div>
          ) : null}
        </AnimatePresence>

        {/* FLIP 与 Act II 底舱丝绒浮现容器：确认消息发出后再以 SPRING_VELVET_DOCK 沉底进入对话 */}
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
          className={cn(
            'w-full',
            !isEnteringChatLayout && 'mt-3',
            isEnteringChatLayout && 'pointer-events-none',
          )}
        >
          <ComposerBar
            mode="welcome"
            sessionId={null}
            targetNodeId={effectiveTargetNodeId || undefined}
            onTargetNodeChange={handleSelectTargetNode}
            workspaceRoot={effectiveWorkspaceRoot}
            draftKey={draftKey}
            draftMarkup={draftMarkup}
            syncVersion={syncVersion}
            onDraftMarkupChange={(next) => {
              setDraftMarkup(next);
              if (error) setError(null);
              if (bootstrapPhaseRef.current === 'auth_required') {
                setAuthGuide(null);
                setFrozenTurn(null);
                setBootstrapPhase('idle');
              }
            }}
            selectedHarnessKind={selectedHarness}
            onHarnessChange={setSelectedHarness}
            selectedProviderId={selectedProviderId}
            onProviderChange={handleSelectProvider}
            onSubmitDraft={handleSubmitDraft}
            topDockSlot={topDockNode}
            submitting={isWaitingSend}
            autoFocus={bootstrapPhase === 'idle'}
            placeholder={welcomePlaceholder}
            onChooseLegacyWorkspace={() => void handleChooseWorkspace()}
            legacyWorkspaceRoot={effectiveWorkspaceRoot}
            onOpenConnectNodes={handleOpenConnectNodes}
            onOpenProjectSettings={() => handleOpenSettings('projects')}
            onOpenSettings={() => handleOpenSettings('agents')}
            className="w-full"
          />
        </m.div>

        {error && !isEnteringChatLayout ? (
          <div
            role="alert"
            data-slot="welcome-error-alert"
            className="mt-3 w-full rounded-lg border border-destructive/30 bg-destructive/8 px-3.5 py-2 text-[12.5px] text-destructive"
          >
            {error}
          </div>
        ) : null}

        {/* 快捷起步胶囊（等待期原地保留并置为不可点击，确认消息发出进入对话时同步退场） */}
        <AnimatePresence mode="popLayout" initial={playStartupIntro}>
          {!isEnteringChatLayout ? (
            <m.div
              key="welcome-suggestions"
              ref={suggestionsMotionRef}
              data-slot="welcome-suggestions"
              initial={false}
              animate={{ opacity: 1 }}
              exit={heroExitAnim}
              onAnimationComplete={() => clearInlineMotionFilter(suggestionsMotionRef.current)}
              className="relative mt-4 flex flex-wrap justify-center gap-2 select-none"
            >
              <m.button
                type="button"
                disabled={isWaitingSend || bootstrapPhase === 'auth_required'}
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
                  const latestNodeId = latestSession
                    ? useSessionStore.getState().getSessionNodeId(latestSession.sessionId) ||
                      effectiveTargetNodeId ||
                      activeNodeId
                    : null;
                  if (latestSession && latestNodeId) {
                    void navigate({
                      to: '/nodes/$nodeId/sessions/$sessionId',
                      params: { nodeId: latestNodeId, sessionId: latestSession.sessionId },
                    });
                  } else {
                    setDraftMarkup(t('app.welcome.suggestionExplorePrompt'));
                    setSyncVersion((v) => v + 1);
                  }
                }}
                className={welcomeActionClass}
              >
                {latestSession ? (
                  <History className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Compass
                    className="size-3.5 shrink-0 text-emphasis"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                )}
                <span>
                  {latestSession
                    ? t('app.welcome.suggestionContinue', {
                        title: (latestSession.title || t('app.welcome.recentChatFallback')).slice(0, 18),
                      })
                    : t('app.welcome.suggestionExploreLabel')}
                </span>
              </m.button>

              <m.button
                type="button"
                disabled={isWaitingSend || bootstrapPhase === 'auth_required'}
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
                  setDraftMarkup(t('app.welcome.suggestionTroubleshootPrompt'));
                  setSyncVersion((v) => v + 1);
                }}
                className={welcomeActionClass}
              >
                <Wrench
                  className="size-3.5 shrink-0 text-muted-foreground"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>{t('app.welcome.suggestionTroubleshootLabel')}</span>
              </m.button>

              <m.button
                type="button"
                disabled={isWaitingSend || bootstrapPhase === 'auth_required'}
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
                  setDraftMarkup(t('app.welcome.suggestionRefactorPrompt'));
                  setSyncVersion((v) => v + 1);
                }}
                className={welcomeActionClass}
              >
                <Sparkles
                  className="size-3.5 shrink-0 text-muted-foreground"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>{t('app.welcome.suggestionRefactorLabel')}</span>
              </m.button>

              <m.button
                type="button"
                disabled={isWaitingSend || bootstrapPhase === 'auth_required'}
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
                className={welcomeActionClass}
              >
                <Laptop
                  className="size-3.5 shrink-0 text-muted-foreground"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>{t('app.welcome.suggestionConnectRemoteLabel')}</span>
              </m.button>

              {isWaitingSend ? (() => {
                const activeBootstrapStep =
                  [...bootstrapSteps].reverse().find((step) => step.status === 'running') ??
                  bootstrapSteps[bootstrapSteps.length - 1] ??
                  null;
                const parsedStep = activeBootstrapStep
                  ? parseBootstrapPhase(activeBootstrapStep.phase, activeBootstrapStep.target)
                  : null;
                let waitingLabel =
                  bootstrapPhase === 'dispatching'
                    ? t('app.welcome.waitingDispatching')
                    : t('app.welcome.waitingSending');
                let stepDetail = '';
                const showLongBootstrapCopy = Boolean(
                  frozenTurn?.hasLongBootstrapMounts ||
                    parsedStep?.kind === 'temp_clone' ||
                    parsedStep?.kind === 'worktree_create',
                );
                if (bootstrapPhase === 'bootstrapping' && activeBootstrapStep && parsedStep) {
                  if (parsedStep.kind === 'temp_clone') {
                    const alias = parsedStep.alias.trim();
                    if (activeBootstrapStep.status === 'failed') {
                      waitingLabel = alias
                        ? tChat('bootstrap.phases.temp_clone.failed', { alias })
                        : tChat('bootstrap.phases.temp_clone.failedFallback');
                    } else if (activeBootstrapStep.status === 'completed') {
                      waitingLabel = alias
                        ? tChat('bootstrap.phases.temp_clone.completed', { alias })
                        : tChat('bootstrap.phases.temp_clone.completedFallback');
                    } else {
                      waitingLabel = alias
                        ? tChat('bootstrap.phases.temp_clone.running', { alias })
                        : tChat('bootstrap.phases.temp_clone.runningFallback');
                    }
                    stepDetail = sanitizeBootstrapCopyText(activeBootstrapStep.detail);
                  } else if (parsedStep.kind === 'worktree_create') {
                    waitingLabel =
                      activeBootstrapStep.status === 'failed'
                        ? tChat('bootstrap.phases.worktree_create.failed')
                        : activeBootstrapStep.status === 'completed'
                          ? tChat('bootstrap.phases.worktree_create.completed')
                          : tChat('bootstrap.phases.worktree_create.running');
                    stepDetail = sanitizeBootstrapCopyText(activeBootstrapStep.detail);
                  }
                } else if (bootstrapPhase === 'bootstrapping' && frozenTurn?.hasLongBootstrapMounts) {
                  waitingLabel = hasTempCloneMountSpec(frozenTurn.initialMounts)
                    ? tChat('bootstrap.phases.temp_clone.runningFallback')
                    : tChat('bootstrap.phases.worktree_create.running');
                }
                const cancelText = showLongBootstrapCopy
                  ? cancellingBootstrap
                    ? tChat('bootstrap.cancelling')
                    : tChat('bootstrap.cancel')
                  : t('app.welcome.cancel');

                return (
                  <div
                    role="status"
                    aria-live="polite"
                    data-slot="welcome-waiting-status"
                    className="absolute inset-x-0 top-full mt-3 flex items-center justify-center gap-2 text-[12px] text-muted-foreground select-none"
                  >
                    <span
                      aria-hidden="true"
                      className="size-1.5 shrink-0 rounded-full bg-primary dot-running"
                    />
                    <span data-slot="welcome-waiting-label" className="truncate">
                      {waitingLabel}
                    </span>
                    {stepDetail ? (
                      <span
                        data-slot="welcome-waiting-detail"
                        className="max-w-[180px] truncate font-mono text-[11px] text-muted-foreground/80"
                      >
                        {stepDetail}
                      </span>
                    ) : null}
                    {bootstrapPhase === 'bootstrapping' ? (
                      <button
                        type="button"
                        data-slot="welcome-waiting-cancel"
                        disabled={cancellingBootstrap}
                        onClick={handleCancelAndRestoreDraft}
                        className="rounded-sm px-1.5 py-0.5 text-[11.5px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:opacity-50"
                      >
                        {cancelText}
                      </button>
                    ) : null}
                  </div>
                );
              })() : null}
            </m.div>
          ) : null}
        </AnimatePresence>
      </CorridorColumn>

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

      <ChatStageResizeHandles columnBoardReservePx={0} />
    </section>
  );
};
WelcomeStage.displayName = 'WelcomeStage';
