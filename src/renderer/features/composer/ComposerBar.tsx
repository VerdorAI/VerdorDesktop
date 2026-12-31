/**
 * `[Renderer]` 幽篁对话输入舱主组件（光标处行内富文本编辑、三路触发器与上下文底座带）。
 *
 * @remarks
 * 对应设计与故障复盘见 `design/0019`、`design/0016`、`design/0030`、`spec/0008` 与 `incidents/0008`。
 */

import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import { AnimatePresence } from 'motion/react';
import {
  supportsQuickShellCapability,
  type DeviceRecord,
  type HarnessCapabilities__Output,
  type HarnessInfo__Output,
  type HarnessKind,
  type MentionCandidate__Output,
  type PluginMentionCandidateDto,
  type SessionConfigOption__Output as ProtoSessionConfigOption__Output,
  type SlashCommandInfo__Output,
  type TurnAttachmentInput,
} from '@shared/types/index';
import { CorridorColumn } from '@/app/layout/CorridorMotion';
import { useChatStageWidth } from '@/app/layout/chatStageWidth';
import { useLabelDropZone } from '@/components/label-drag';
import { evaluateHarnessCapabilities } from '@/entities/harness/capabilities';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities, getVerdorClient } from '@/platform';
import { DEFAULT_BROWSER_SESSION_ID, useBrowserStore } from '@/stores/browser.store';
import { useComputerStore } from '@/stores/computer.store';
import { resolveNodeHomeDir, useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import {
  resolveActiveMountForSession,
  resolveSessionFocusWorkspaceRoot,
  resolveSessionMounts,
  sanitizeWorkspaceRpcRoot,
  useProjectStore,
} from '@/stores/project.store';
import { orderedDraftRepos } from '@/features/project-library/workspaceSelection';
import { useSessionStore } from '@/stores/session.store';
import {
  selectMergedTasksForContext,
  useTerminalStore,
} from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import {
  filterComposerQuotesForSession,
  isReviewCommentsQuote,
  tryNormalizeWorkspaceRelativePath,
  useWorkspaceStore,
} from '@/stores/workspace.store';
import { BrowserUseRimContent, selectActiveBrowserRimTarget } from './BrowserUseRimContent';
import { isImageFilePath } from '@/components/common/mediaAssetLoader';
import { openMediaLightbox } from '@/components/common/mediaLightbox.store';
import { derivePluginMentionOpenViewId } from '@/components/common/pluginMentionVisual';
import {
  buildPluginLinkRulesFromPlugins,
  matchPluginLinkRules,
} from '@/features/link-preview/linkPatterns';
import { ShellRefHoverCard } from '@/features/link-preview/ShellRefHoverCard';
import {
  SkillRefHoverCard,
  resolveSkillChipInfo,
} from '@/features/link-preview/SkillRefHoverCard';
import {
  parseGitHubEntityUrlWithAnchor,
  scheduleSduiThreadJump,
} from '@/features/plugins/sdui/primitives/threadJumpCoordinator';
import { ComposerAttachments, formatAttachmentBytes, type ExternalAttachmentItem } from './ComposerAttachments';
import { ComputerUseRimContent, selectComputerConfirmation } from './ComputerUseRimContent';
import {
  consumeDraft,
  ensureLiveAttachmentPreviewUrl,
  readDraft,
  registerActiveInlineChipInserter,
  releaseDraftFilesPreviewUrls,
  restoreDraftIfEmpty,
  sessionDraftKey,
  updateDraft,
  useComposerDraft,
  welcomeDraftKey,
} from './composerDraft';
import {
  ComposerDockedRim,
  DOCKED_RIM_PRIORITY,
  isFloatingRimGlassSurfaceActive,
  measureFloatingRimOverhangPx,
  resolveDockedRimLayers,
  shouldMeasureOnFloatingRimTransitionEnd,
  type ComposerDockedRimConfig,
  type ComposerDockedRimInput,
} from './ComposerDockedRim';
import { ComposerToolbar } from './ComposerToolbar';
import {
  ContinuationConfirmDock,
  type ContinuationConfirmDockHandle,
  type ContinuationConfirmDockProps,
} from './ContinuationConfirmDock';
import type { ContinuationTargetSelection } from './ModelConfigPopover';
import {
  classifyModelSwitchAck,
  doesAuthoritativeConfigOptionMatch,
  evaluateModelSwitchProgress,
  ModelSwitchRimContent,
  type ActiveModelSwitchTracker,
  type ModelSwitchRimState,
} from './ModelSwitchRimContent';
import {
  buildSkillRefTargetKey,
  collectKnownSkillNames,
  markupToPlainPrompt,
  parseSkillRefTargetKey,
  queryPluginMentionItems,
  resolveInlineChipPresentation,
  type PluginMentionItem,
  type RunningSubmitMode,
} from './composerTriggers';
import {
  HashMentionPopover,
  type HashMentionPopoverHandle,
} from './HashMentionPopover';
import {
  InlineRichEditor,
  type InlineCaretTrigger,
  type InlineRichEditorHandle,
} from './InlineRichEditor';
import {
  MentionPopover,
  type MentionPopoverHandle,
  type MentionWorkspaceTarget,
} from './MentionPopover';
import {
  applyPartialConfigOptionChange,
  bindSessionModelToConfigOptions,
  buildProviderCatalog,
  collectModelMetadataQueries,
  enrichConfigOptionsWithResolvedMetadata,
  evaluateComposerImageSupport,
  extractDraftCreateOptions,
  formatEffortTriggerLabel,
  loadCachedProviderConfigOptions,
  buildBambooConfigOptionsFromSummary,
  isModelEffortKnown,
  mergeBambooChatConfigOptions,
  mergeWarmedConfigOptions,
  restorePiModelChoices,
  protoConfigOptionsToSessionConfigOptions,
  recordModelEffortCacheFromOptions,
  rememberModelEffortPreference,
  rememberModelSelection,
  restoreDraftModel,
  resolveActiveModelMetadata,
  saveCachedProviderConfigOptions,
  splitCompositeModelValue,
  stripDuplicateModelProviderPrefix,
  syncEffortOptionForActiveModel,
  type ModelEffortCacheScope,
  type NamedProviderEntry,
  type PartialSessionConfigPatch,
  type SessionConfigOption,
} from './providerCatalog';
import { useResolvedModelsMetadata } from './useModelMetadataCatalog';
import {
  formatGhostSuggestionPreview,
  type ActivePromptSuggestion,
} from './promptSuggestion';
import {
  SessionContextStrip,
  type ContextWindowUsageInfo,
} from './SessionContextStrip';
import {
  buildMergedSlashCommands,
  mergeRemoteSlashCommands,
  SlashCommandPopover,
  type SlashCommandEntry,
  type SlashCommandPopoverHandle,
} from './SlashCommandPopover';
import {
  useComposerSubmit,
  type ComposerSubmitOutcome,
  type LocalQueueEnqueuePayload,
} from './useComposerSubmit';
import { QuickShellComposerPane } from './QuickShellComposerPane';
import {
  emitJumpToQuickShellTask,
  subscribeInsertShellRef,
} from './quickShellBridge';
import {
  clearQuickShellDraft,
  getQuickShellAutoContinue,
  getQuickShellDraft,
  getQuickShellHistory,
  pushQuickShellHistory,
  resolveQuickShellPlaceholderShellName,
  setQuickShellAutoContinue,
  setQuickShellDraft,
  type QuickShellCwdOption,
} from './quickShellState';
import './composer-editor.css';

// ==============================
// 导出属性契约与主输入栏组件
// ==============================

export type { ComposerSubmitOutcome, LocalQueueEnqueuePayload, RunningSubmitMode };

/**
 * {@link ComposerBar} 组件的输入属性（兼容既有会话页与欢迎页，并为 Wave 2 预留受控回填与队列口）。
 */
export interface ComposerBarProps {
  /**
   * 显式指定视觉与交互阶段：`'welcome'`（欢迎态）或 `'chat'`（对话态）。
   * 未传入时按 `effectiveSessionId` 自动推导。
   */
  mode?: 'welcome' | 'chat';
  /**
   * 显式指定目标会话 ID（受控覆盖）。
   * 未传入（`undefined`）时默认读取 `useSessionStore` 的 `activeSessionId`；传入 `null` 表示处于草稿/欢迎页状态。
   */
  sessionId?: string | null;
  /**
   * 可选目标运行设备 ID（多设备在线时用于新建对话目标路由，或对话态绑定真实会话归属设备）。
   */
  targetNodeId?: string | null;
  /**
   * 欢迎/草稿态用户在工具栏「运行设备」胶囊中切换目标运行设备时的回调。
   */
  onTargetNodeChange?: (nodeId: string) => void;
  /**
   * 显式覆盖 `@mention` 文件补全使用的工作区根目录路径。
   */
  workspaceRoot?: string;
  /** 窗口内草稿归属；变更时同步重建输入舱。 */
  draftKey?: string;
  /** 受控草稿正文（含行内引用）；省略时由组件内部托管。 */
  draftMarkup?: string;
  /**
   * 受控外部同步版本号（递增时触发 `InlineRichEditor` 安全重建 DOM，如 Wave 2 队列回填或清空）。
   */
  syncVersion?: number;
  /** 草稿 `draftMarkup` 变化时回调。 */
  onDraftMarkupChange?: (nextMarkup: string) => void;
  /**
   * 草稿模式下受控预选的 Harness 引擎类型；未传入时自动选用首个就绪具名 Provider。
   */
  selectedHarnessKind?: HarnessKind;
  /** 用户在草稿模式下切换 Harness 引擎时触发的回调。 */
  onHarnessChange?: (kind: HarnessKind) => void;
  /** 可选受控具名 Provider ID。 */
  selectedProviderId?: string;
  /** 用户切换具名 Provider 时的细粒度回调。 */
  onProviderChange?: (provider: NamedProviderEntry) => void;
  /** 可选外部注入或会话握手水合后的动态配置项列表（覆盖默认预探项）。 */
  hydratedConfigOptions?: readonly SessionConfigOption[];
  /** 可选单项配置局部变更回调（遵循 `incidents/0008`）；未提供时在本地会话态平滑生效。 */
  onConfigOptionChange?: (patch: PartialSessionConfigPatch) => Promise<void> | void;
  /** 对话态点击「携当前工作区与摘要，换用其他 Provider 新建对话 →」时触发。 */
  onForkToWelcome?: () => void;
  /** 自定义草稿提交处理器（例如欢迎空态页拦截首条消息创建会话并导航）。 */
  onSubmitDraft?: (payload: {
    /** 已合并顶部附着引用的最终纯文本提示词。 */
    prompt: string;
    /** 保留行内芯片混排顺序的原始 `draftMarkup`。 */
    markup?: string;
    /** 从提示词正文、行内芯片与附着引用中提取去重后的文件路径列表。 */
    mentions: string[];
    /** 经载体分流后的外部图片/本地路径链接/轻量暂存文件载荷（可选）。 */
    attachments?: TurnAttachmentInput[];
    /** 提交时当前生效的 Harness 引擎类型。 */
    harnessKind: HarnessKind;
    /** 提交时当前生效的规范助手标识（可选）。 */
    providerId?: string;
    /** 提交时当前选定的外部引擎账号 ID（`design/0068`，可选）。 */
    accountId?: string;
    /** 选定的模型提供方 ID（可选）。 */
    modelProvider?: string;
    /** 选定的模型 ID（可选）。 */
    modelId?: string;
    /** 创建会话时附带的 Harness 扩展配置（如 `effort` / `mode` 等）。 */
    harnessOptions?: Record<string, string>;
  }) => Promise<ComposerSubmitOutcome | void> | ComposerSubmitOutcome | void;
  /** 无服务端队列的 ACP Provider 在流式运行中提交时触发（供 Wave 2 `LocalQueueBar` 接入）。 */
  onLocalQueueEnqueue?: (payload: LocalQueueEnqueuePayload) => boolean | void;
  hasLocalQueue?: boolean;
  /** 当前会话是否处于待用户决策的非阻塞问答态（BUG 0097）。 */
  hasPendingAskQuestion?: boolean;
  /** 遇到 `AUTH_REQUIRED` 时的可选回调（用于 Wave 2 拉起 `AuthGuideCard`，草稿 100% 保留）。 */
  onAuthRequired?: (error: unknown) => void;
  /** 外部提交加载态（例如欢迎页建会中）。 */
  submitting?: boolean;
  /** 停靠于独立浮起输入卡片正上方的扩展槽位（供 Wave 2 挂载审批/问询/授权/本机队列浮卡）。 */
  topDockSlot?: React.ReactNode;
  /** 是否在对话态模型选择器中开启跨渠道对话接续目标点选（`design/0050`）。 */
  continuationEnabled?: boolean;
  /** 对话态在模型选择器中点选其他渠道具体模型时触发。 */
  onSelectContinuationTarget?: (target: ContinuationTargetSelection) => void;
  /** 当前已点选但尚未确认的待切换目标标识（用于在选择器保留「当前」/「待切换」标注）。 */
  pendingContinuationTarget?: {
    readonly providerId: string;
    readonly accountId?: string;
    readonly modelValue?: string;
    readonly modelId?: string;
  } | null;
  /** 贴附于 `topDockSlot` 的跨渠道对话接续确认面板属性；非空时拦截所有直接发送入口。 */
  continuationDockProps?:
    | (Omit<
        ContinuationConfirmDockProps,
        'draftText' | 'hasNewAttachments' | 'onApplyEmptyDraftSuggestion' | 'onRestoreComposerFocus'
      > & {
        readonly draftText?: string;
        readonly hasNewAttachments?: boolean;
        readonly onApplyEmptyDraftSuggestion?: (suggestion: string) => void;
        readonly onRestoreComposerFocus?: () => void;
      })
    | null;
  /**
   * 输入舱一体化「顶沿托盘（`DockedRim`）」声明式配置（`BUG 0129`）：
   * 统一承载 Ask 悬浮毛玻璃浮层、权限审批、待发队列、执行计划轨等业务内容，
   * 由输入舱单一壳体统一管控物理层叠（始终在输入舱卡片之后）、真毛玻璃与接缝咬合。
   */
  dockedRim?: ComposerDockedRimInput;
  /** 紧贴输入卡片顶沿的实时脉搏条槽位（向后兼容旧直传模式；新接入优先使用 {@link dockedRim}）。 */
  workRimSlot?: React.ReactNode;
  /** 贴合输入卡片顶沿向上浮起的悬浮弹出槽位（向后兼容旧直传模式；新接入优先使用 {@link dockedRim}）。 */
  floatingRimSlot?: React.ReactNode;
  /**
   * 悬浮顶沿托盘（`floating-glass` 展开或折叠态）向上探出输入舱顶边进入时间轴区域时的像素高度回传，
   * 供上方 `ChatTimeline` 动态抬高「回到底部」按钮，避免被折叠摘要条或悬浮队列遮挡。
   */
  onFloatingRimOverhangChange?: (overhangPx: number | null) => void;
  /** 可选自定义 `#` 插件实体候选项。 */
  extraPluginMentionItems?: readonly PluginMentionItem[];
  /** 可选上下文窗口用量覆盖。 */
  contextUsage?: ContextWindowUsageInfo | null;
  /** 是否显示独立卡片正下方的轻盈会话上下文底座带，默认 `true`。 */
  showContextStrip?: boolean;
  /** 独立卡片正下方底座带左侧可选轻量扩展槽位（如会话执行计划胶囊）。 */
  contextStripLeftSlot?: React.ReactNode;
  /** 旧版守护进程降级态下点击工作区选择器的回调。 */
  onChooseLegacyWorkspace?: () => void;
  /** 旧版守护进程降级态下当前已选工作区路径。 */
  legacyWorkspaceRoot?: string;
  /** 点击主机菜单「连接或切换远端节点…」回调。 */
  onOpenConnectNodes?: () => void;
  /** 点击项目菜单「管理项目库…」回调。 */
  onOpenProjectSettings?: () => void;
  /** 点击 Provider 未就绪项「设置」入口回调。 */
  onOpenSettings?: () => void;
  /** 自定义空输入提示占位文本。 */
  placeholder?: string;
  /** 当前对话可采纳的下一步输入预测（空草稿时以灰色 Ghost Text + `Tab` 键帽内联展示）。 */
  promptSuggestion?: ActivePromptSuggestion | null;
  /** 用户在空输入态按 `Esc` 显式忽略当前预测提示时触发（携带该预测稳定键）。 */
  onDismissPromptSuggestion?: (key: string) => void;
  /** 挂载时是否自动聚焦编辑器，默认 `false`。 */
  autoFocus?: boolean;
  /** 附加到最外层浮动输入容器的自定义样式类名。 */
  className?: string;
  /** 附加到最外层浮动输入容器的内联样式（如悬浮看板独立占列时的右侧避让）。 */
  style?: React.CSSProperties;
}

const IMAGE_MIME_OR_EXT = /^image\/|\.(?:png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i;
const EMPTY_PROTO_CONFIG_OPTIONS: readonly ProtoSessionConfigOption__Output[] = [];
const EMPTY_PROTO_AVAILABLE_COMMANDS: readonly SlashCommandInfo__Output[] = [];

/**
 * 解析新建会话默认选中的目标运行设备 ID（`design/0085`）。
 *
 * @remarks
 * 优先级严格遵循：`viewScope !== 'all' ? viewScope : (lastNewSessionDeviceId || localDeviceId || firstConnected)`，
 * 单节点或空设备池场景下平滑回落至 `focusedNodeId || activeNodeId`。
 */
export function resolveDefaultNewSessionTargetNodeId(state: {
  readonly devices: readonly DeviceRecord[];
  readonly devicesById: Readonly<Record<string, DeviceRecord>>;
  readonly viewScope: 'all' | string;
  readonly lastNewSessionDeviceId: string | null;
  readonly localDeviceId: string | null;
  readonly focusedNodeId: string | null;
  readonly activeNodeId: string | null;
}): string | null {
  if (state.devices.length > 0) {
    if (state.viewScope && state.viewScope !== 'all') {
      const scoped = state.devicesById[state.viewScope];
      if (scoped && scoped.status === 'connected' && !scoped.reconnecting) {
        return scoped.deviceId;
      }
    }
    if (state.lastNewSessionDeviceId) {
      const last = state.devicesById[state.lastNewSessionDeviceId];
      if (last && last.status === 'connected' && !last.reconnecting) {
        return last.deviceId;
      }
    }
    if (state.localDeviceId) {
      const local = state.devicesById[state.localDeviceId];
      if (local && local.status === 'connected' && !local.reconnecting) {
        return local.deviceId;
      }
    }
    const firstConnected = state.devices.find(
      (dev) => dev.status === 'connected' && !dev.reconnecting,
    );
    if (firstConnected) return firstConnected.deviceId;
    if (state.viewScope && state.viewScope !== 'all' && state.devicesById[state.viewScope]) {
      return state.viewScope;
    }
    return state.focusedNodeId || state.activeNodeId || state.devices[0]?.deviceId || null;
  }
  return state.focusedNodeId || state.activeNodeId || null;
}

/**
 * `[Renderer]` 幽篁桌面端高保真输入舱组件（`design/0019`、`design/0084`、`design/0085`、`design/0086`）。
 *
 * @remarks
 * - **独立浮起零 `hr` 输入卡片**：单一纯净圆角纸片（`var(--shadow-float-composer)`），内部严禁任何
 *   `<hr>` 或横向 `border-t`/`border-b` 分割线；
 * - **光标处行内混排富文本与右侧媒体堆叠**：内部由 {@link InlineRichEditor} 驱动三路触发器（`@`/`#`/`/`）
 *   与无内部 `×` 的原子芯片键盘/拖拽移除，外部附件与结构化引用收口于正文右侧 {@link ComposerAttachments} 堆叠坞；
 * - **认知顺序工具栏**：左侧单一 `+` 聚合菜单，右侧严格遵循 **`Provider` 在前 → `模型/Effort/速度` 在后 → 发送**；
 * - **卡片下方会话上下文底座带**：由 {@link SessionContextStrip} 呈现左侧极简套餐剩余额度胶囊与无头浮卡，
 *   以及右侧对话态上下文占比（百分比居左、圆环居右）与一键 `/compact` 压缩。
 */
export const ComposerBar = React.memo(function ComposerBar(props: ComposerBarProps) {
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const lastNewSessionDeviceId = useConnectionStore((s) => s.lastNewSessionDeviceId);
  const localDeviceId = useConnectionStore((s) => s.localDeviceId);
  const activeId = useSessionStore((s) => s.activeSessionId);
  const id = props.sessionId === undefined ? activeId : props.sessionId;
  const sessionNodeId = useSessionStore((s) =>
    id
      ? (s.activeSessionKey?.sessionId === id && s.activeSessionKey.nodeId) ||
        s.nodeIdBySessionId[id]
      : undefined,
  );
  const explicitTargetNode = (props.targetNodeId ?? '').trim();
  const node =
    explicitTargetNode ||
    (id
      ? sessionNodeId || activeNodeId || endpointAddress || 'default'
      : resolveDefaultNewSessionTargetNodeId({
          devices,
          devicesById,
          viewScope,
          lastNewSessionDeviceId,
          localDeviceId,
          focusedNodeId,
          activeNodeId,
        }) ||
        activeNodeId ||
        endpointAddress ||
        'default');
  const draftKey = props.draftKey ?? (id ? sessionDraftKey(node, id) : welcomeDraftKey(node));
  return <DraftComposer key={draftKey} {...props} draftKey={draftKey} />;
});

const DraftComposer = React.memo(function DraftComposer({
  draftKey,
  mode: propMode,
  sessionId: propSessionId,
  targetNodeId: propTargetNodeId,
  onTargetNodeChange,
  workspaceRoot: propWorkspaceRoot,
  draftMarkup: controlledDraftMarkup,
  syncVersion: controlledSyncVersion,
  onDraftMarkupChange,
  selectedHarnessKind: propSelectedHarnessKind,
  onHarnessChange,
  selectedProviderId: propSelectedProviderId,
  onProviderChange,
  hydratedConfigOptions,
  onConfigOptionChange,
  onForkToWelcome,
  onSubmitDraft,
  onLocalQueueEnqueue,
  hasLocalQueue,
  hasPendingAskQuestion,
  onAuthRequired,
  submitting: externalSubmitting = false,
  topDockSlot,
  continuationEnabled = false,
  onSelectContinuationTarget,
  pendingContinuationTarget = null,
  continuationDockProps = null,
  dockedRim,
  workRimSlot,
  floatingRimSlot,
  onFloatingRimOverhangChange,
  extraPluginMentionItems,
  contextUsage,
  showContextStrip = true,
  contextStripLeftSlot,
  onChooseLegacyWorkspace,
  legacyWorkspaceRoot,
  onOpenConnectNodes,
  onOpenProjectSettings,
  onOpenSettings,
  placeholder,
  promptSuggestion = null,
  onDismissPromptSuggestion,
  autoFocus = false,
  className,
  style,
}: ComposerBarProps & { draftKey: string }) {
  const { t, locale } = useAppTranslation('composer');
  const storeActiveSessionId = useSessionStore((s) => s.activeSessionId);
  const draftWorkspaceRoot = useSessionStore((s) => s.draftWorkspaceRoot);
  const sessionSummary = useSessionStore((s) => s.view.session);
  const sessionCaps = useSessionStore((s) => s.view.capabilities);
  const viewConfigOptions = useSessionStore(
    (s) => s.view?.configOptions ?? EMPTY_PROTO_CONFIG_OPTIONS,
  );
  const viewAvailableCommands = useSessionStore(
    (s) => s.view?.availableCommands ?? EMPTY_PROTO_AVAILABLE_COMMANDS,
  );
  const runtimeHarnessState = useSessionStore((s) => s.view?.runtimeState?.harnessState);
  const serverReopenCompletedSeq = useSessionStore((s) => s.view?.reopenCompletedSeq ?? 0);
  const isRuntimeReopening = runtimeHarnessState === 'HARNESS_RUNTIME_STATE_REOPENING';
  const isRuntimeSwitchPending = useSessionStore(
    (s) => Boolean(s.view?.runtimeState?.modeSwitchPending),
  );
  const isHarnessModeReopening = isRuntimeReopening || isRuntimeSwitchPending;
  const turnStatus = useSessionStore((s) => s.view.turnStatus);
  const activeTurnStatus = useSessionStore((s) => s.activeTurn?.status ?? null);
  const foregroundPhase = useSessionStore(
    (s) => s.view.runtimeState?.foregroundPhase ?? s.view.session?.foregroundPhase ?? null,
  );
  // Q-12：仅在旧版 Daemon 未下发权威 foregroundPhase 时读取低频布尔状态，
  // 保持零流式高频重渲染的同时与 ActiveTurnTail 的本地后台等待静默语义一致。
  const hasLegacyQuietAsyncWait = useSessionStore((s) => {
    const fg = s.view.runtimeState?.foregroundPhase ?? s.view.session?.foregroundPhase ?? null;
    if (fg && fg !== 'SESSION_FOREGROUND_PHASE_UNSPECIFIED' && String(fg) !== '0') {
      return false;
    }
    if (s.view.pendingApprovals.length > 0 || s.view.runtimeState?.waitingForDecision) {
      return false;
    }
    if (!s.view.turnDispatchedAsyncWaiter) {
      return false;
    }
    const activeTurn = s.activeTurn;
    if (!activeTurn || activeTurn.status !== 'running') {
      return false;
    }
    const hasRunningMainTool = activeTurn.items.some(
      (item) => item.kind === 'tool_call' && item.status === 'running',
    );
    if (hasRunningMainTool) {
      return false;
    }
    return Object.values(s.view.externalSubagents).some(
      (sub) => sub.state === 'running' || sub.state === 'requires_action',
    );
  });
  const hasLegacyRunningSessionBgTask = useTerminalStore((s) => {
    const sid = propSessionId !== undefined ? propSessionId : storeActiveSessionId;
    if (!sid) return false;
    const bucket = s.sessionTasksBySessionId[sid];
    const merged = selectMergedTasksForContext(
      { tasks: s.tasks, sessionTasksBySessionId: bucket ? { [sid]: bucket } : {} },
      sid,
      null,
    );
    return merged.some(
      (task) =>
        task.scope === 'TASK_SCOPE_SESSION' &&
        task.sessionId === sid &&
        task.status === 'TASK_STATUS_RUNNING' &&
        !task.scheduleMeta?.durable &&
        String(task.kind ?? '').toLowerCase() !== 'daemon',
    );
  });
  // BUG 0110：按当前会话 ID 读取在途命令态，其他会话发送不阻塞当前输入框。
  const targetSessionIdForSend = propSessionId !== undefined ? propSessionId : storeActiveSessionId;
  const storeSendingCommand = useSessionStore((s) =>
    targetSessionIdForSend
      ? (s.inFlightCommandsBySession?.[targetSessionIdForSend] ?? 0) > 0
      : s.sendingCommand,
  );
  const isBootstrapping = useSessionStore(
    (s) => s.activeBootstrapHeader?.status === 'bootstrapping',
  );
  const sendCommand = useSessionStore((s) => s.sendCommand);

  const storeHarnesses = useConnectionStore((s) => s.connection.harnesses);
  const storeHandshake = useConnectionStore((s) => s.connection.handshake);
  const storeConnectionStatus = useConnectionStore((s) => s.connection.status);
  const storeConnectionReconnecting = useConnectionStore((s) => Boolean(s.connection.reconnecting));
  const storeConnectionMode = useConnectionStore((s) => s.connection.mode);
  const storeIsLocalTransport = useConnectionStore((s) => s.connection.isLocalTransport === true);
  const storeConnectionEndpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId);
  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const localDeviceId = useConnectionStore((s) => s.localDeviceId);
  const lastNewSessionDeviceId = useConnectionStore((s) => s.lastNewSessionDeviceId);
  const setLastNewSessionDeviceId = useConnectionStore((s) => s.setLastNewSessionDeviceId);
  const storeConfigSummary = useConnectionStore((s) => s.configSummary);
  const storeConfigSummaryNodeId = useConnectionStore((s) => s.configSummaryNodeId);
  const configSummaryByNode = useConnectionStore((s) => s.configSummaryByNode);
  const refreshConfigSummary = useConnectionStore((s) => s.refreshConfigSummary);

  const effectiveSessionId = propSessionId !== undefined ? propSessionId : storeActiveSessionId;
  const resolvedMode: 'welcome' | 'chat' =
    propMode ?? (effectiveSessionId ? 'chat' : 'welcome');
  const sessionNodeIdFromStore = useSessionStore((s) => {
    if (!effectiveSessionId) return undefined;
    if (s.activeSessionKey?.sessionId === effectiveSessionId && s.activeSessionKey.nodeId) {
      return s.activeSessionKey.nodeId;
    }
    return s.nodeIdBySessionId[effectiveSessionId];
  });

  const defaultWelcomeTargetNodeId = React.useMemo(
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

  const [internalTargetNodeId, setInternalTargetNodeId] = React.useState<string>(
    () => (propTargetNodeId ?? '').trim() || defaultWelcomeTargetNodeId || activeNodeId || '',
  );

  React.useEffect(() => {
    if (resolvedMode !== 'welcome' || propTargetNodeId !== undefined) return;
    if (viewScope && viewScope !== 'all') {
      const scoped = devicesById[viewScope];
      if (scoped && scoped.status === 'connected' && !scoped.reconnecting) {
        if (internalTargetNodeId !== scoped.deviceId) {
          setInternalTargetNodeId(scoped.deviceId);
        }
        return;
      }
    }
    const currentDevice = internalTargetNodeId ? devicesById[internalTargetNodeId] : undefined;
    const currentStillConnected = Boolean(
      currentDevice && currentDevice.status === 'connected' && !currentDevice.reconnecting,
    );
    if (
      (!internalTargetNodeId || (devices.length > 0 && !currentStillConnected)) &&
      defaultWelcomeTargetNodeId &&
      internalTargetNodeId !== defaultWelcomeTargetNodeId
    ) {
      setInternalTargetNodeId(defaultWelcomeTargetNodeId);
    }
  }, [
    defaultWelcomeTargetNodeId,
    devices.length,
    devicesById,
    internalTargetNodeId,
    propTargetNodeId,
    resolvedMode,
    viewScope,
  ]);

  const effectiveTargetNodeId =
    resolvedMode === 'chat'
      ? (propTargetNodeId ?? '').trim() || sessionNodeIdFromStore || activeNodeId || ''
      : (propTargetNodeId ?? '').trim() ||
        internalTargetNodeId ||
        defaultWelcomeTargetNodeId ||
        activeNodeId ||
        '';

  const targetDevice = effectiveTargetNodeId ? (devicesById[effectiveTargetNodeId] ?? null) : null;
  const activeNodeHandshake = targetDevice?.handshake ?? storeHandshake;
  const supportsQuickShell = supportsQuickShellCapability(activeNodeHandshake?.capabilities);
  const nodeHomeDir = useConnectionStore((s) =>
    resolveNodeHomeDir(s, effectiveTargetNodeId || undefined),
  );
  const quickShellPlaceholderName = React.useMemo(
    () => resolveQuickShellPlaceholderShellName(activeNodeHandshake?.daemonOs),
    [activeNodeHandshake?.daemonOs],
  );
  const harnesses = targetDevice ? targetDevice.harnesses : storeHarnesses;
  const connectionStatus = targetDevice ? targetDevice.status : storeConnectionStatus;
  const nodeReconnecting = targetDevice
    ? Boolean(targetDevice.reconnecting)
    : storeConnectionReconnecting;
  const connectionMode = targetDevice ? targetDevice.mode : storeConnectionMode;
  const isLocalTransport = targetDevice
    ? targetDevice.isLocalTransport === true
    : storeIsLocalTransport;
  const connectionEndpointAddress = targetDevice
    ? targetDevice.endpointAddress
    : storeConnectionEndpointAddress;
  const isLocalDaemon = targetDevice
    ? targetDevice.isLocal || targetDevice.mode !== 'remote'
    : connectionMode !== 'remote';

  const handleSelectTargetDevice = React.useCallback(
    (nextDeviceId: string) => {
      const clean = nextDeviceId.trim();
      if (!clean) return;
      setLastNewSessionDeviceId(clean);
      if (propTargetNodeId === undefined) {
        setInternalTargetNodeId(clean);
      }
      const projectStore = useProjectStore.getState();
      if (typeof projectStore.projectNode === 'function') {
        projectStore.projectNode(clean);
      }
      if (!projectStore.byNode?.[clean]?.loaded && typeof projectStore.loadForNode === 'function') {
        void projectStore.loadForNode(clean).catch(() => {});
      }
      if (!useConnectionStore.getState().configSummaryByNode?.[clean]) {
        void refreshConfigSummary(clean).catch(() => {});
      }
      onTargetNodeChange?.(clean);
    },
    [onTargetNodeChange, propTargetNodeId, refreshConfigSummary, setLastNewSessionDeviceId],
  );

  const canUseComputerControl = getPlatformCapabilities().canUseComputerControl;
  const computerGateEligible =
    canUseComputerControl && isLocalTransport && connectionStatus === 'connected';
  const computerActiveLease = useComputerStore((s) => s.activeLease);
  const computerHandbackHint = useComputerStore((s) => s.handbackHint);
  const computerPendingConfirm = useComputerStore((s) => s.pendingLocalConfirm);

  React.useEffect(() => {
    if (!computerGateEligible) return;
    const store = useComputerStore.getState();
    const unbind = store.bindBridge();
    void store.refreshStatus(targetSessionIdForSend ?? undefined);
    return unbind;
  }, [computerGateEligible, targetSessionIdForSend]);

  const storeWorkspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);
  const slashCommands = useWorkspaceStore((s) => s.slashCommands);
  const slashCommandsSessionId = useWorkspaceStore((s) => s.slashCommandsSessionId);
  const workspaceSkills = useWorkspaceStore((s) => s.skills);
  const loadSlashCommands = useWorkspaceStore((s) => s.loadSlashCommands);
  const loadSessionSkills = useWorkspaceStore((s) => s.loadSessionSkills);
  const loadDraftSkills = useWorkspaceStore((s) => s.loadDraftSkills);
  const completeMention = useWorkspaceStore((s) => s.completeMention);
  const composerQuotes = useWorkspaceStore((s) => s.composerQuotes);
  const enqueueComposerQuote = useWorkspaceStore((s) => s.enqueueComposerQuote);
  const updateComposerQuote = useWorkspaceStore((s) => s.updateComposerQuote);
  const removeComposerQuote = useWorkspaceStore((s) => s.removeComposerQuote);
  const pluginSlashCommands = usePluginStore((s) => s.slashCommands);
  const pendingPluginComposeQuote = usePluginStore((s) => s.pendingComposeQuote);
  const setPendingPluginComposeQuote = usePluginStore((s) => s.setPendingComposeQuote);
  const resolvePluginMention = usePluginStore((s) => s.resolvePluginMention);
  const openRightSideForFile = useWorkspaceStore((s) => s.openRightSideForFile);
  const openRightSideForFolder = useWorkspaceStore((s) => s.openRightSideForFolder);

  const projectActiveNodeId = useProjectStore((s) => s.activeNodeId);
  const projectByNode = useProjectStore((s) => s.byNode);
  const storeRegisteredRepos = useProjectStore((s) => s.registeredRepos);
  const storeDraftRepoIds = useProjectStore((s) => s.draftRepoIds);
  const storeProjectsById = useProjectStore((s) => s.projectsById);
  const storeActiveMountIdBySession = useProjectStore((s) => s.activeMountIdBySession);
  const targetProjectBucket =
    effectiveTargetNodeId &&
    effectiveTargetNodeId !== projectActiveNodeId &&
    projectByNode?.[effectiveTargetNodeId]
      ? projectByNode[effectiveTargetNodeId]
      : null;
  const registeredRepos = targetProjectBucket?.registeredRepos ?? storeRegisteredRepos;
  const draftRepoIds = targetProjectBucket?.draftRepoIds ?? storeDraftRepoIds;
  const projectsById = targetProjectBucket?.projectsById ?? storeProjectsById;
  const activeMountIdBySession =
    targetProjectBucket?.activeMountIdBySession ?? storeActiveMountIdBySession;
  const pushToast = useUiStore((s) => s.pushToast);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const ambientBackgroundMode = useUiStore((s) => s.ambientBackgroundMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);

  const browserSessionKey = effectiveSessionId ?? DEFAULT_BROWSER_SESSION_ID;
  const sessionBrowserByPane = useBrowserStore(
    (s) =>
      s.bySession[browserSessionKey]?.byPane ??
      (s.activeSessionId === browserSessionKey ? s.byPane : null),
  );
  const remoteBrowserControlMap = useBrowserStore((s) =>
    effectiveSessionId ? (s.remoteControlBySession[effectiveSessionId] ?? null) : null,
  );
  const activeBrowserRimTarget = React.useMemo(
    () => selectActiveBrowserRimTarget(sessionBrowserByPane, remoteBrowserControlMap),
    [remoteBrowserControlMap, sessionBrowserByPane],
  );

  const sessionMounts = React.useMemo(
    () => resolveSessionMounts(sessionSummary, projectsById),
    [projectsById, sessionSummary],
  );
  const activeSessionMount = React.useMemo(
    () => resolveActiveMountForSession(sessionSummary, projectsById, activeMountIdBySession),
    [activeMountIdBySession, projectsById, sessionSummary],
  );
  const sessionFocusRoot = sessionSummary
    ? resolveSessionFocusWorkspaceRoot(sessionSummary, projectsById, activeMountIdBySession)
    : '';
  const explicitWorkspaceRoot = sanitizeWorkspaceRpcRoot(propWorkspaceRoot);
  // 对话态严格以当前会话聚焦工作区为准（0 挂载为空）；欢迎态以显式传入的预选项目或降级草稿目录为准，绝不误读残留旧仓。
  const effectiveWorkspaceRoot =
    resolvedMode === 'welcome'
      ? explicitWorkspaceRoot
      : explicitWorkspaceRoot || (sessionSummary ? sessionFocusRoot : sanitizeWorkspaceRpcRoot(storeWorkspaceRoot || draftWorkspaceRoot));

  // `@` 文件补全检索目标：多挂载会话覆盖全部非缺失挂载仓，欢迎态覆盖全部已选预建仓库（BUG 0173）。
  const mentionWorkspaceTargets = React.useMemo<readonly MentionWorkspaceTarget[]>(() => {
    if (resolvedMode === 'welcome') {
      const draftTargets = orderedDraftRepos(draftRepoIds, registeredRepos)
        .map((repo) => ({
          root: sanitizeWorkspaceRpcRoot(repo.originRootPath),
          mountId: repo.repoId,
          mountAlias: draftRepoIds.length >= 2 ? repo.displayName || undefined : undefined,
        }))
        .filter((item) => Boolean(item.root));
      if (draftTargets.length > 0) return draftTargets;
      return effectiveWorkspaceRoot ? [{ root: effectiveWorkspaceRoot }] : [];
    }
    const mountTargets = sessionMounts
      .filter((mount) => mount.status !== 'missing')
      .map((mount) => ({
        root: sanitizeWorkspaceRpcRoot(mount.activeTargetPath || mount.originRootPath),
        mountId: mount.mountId,
        mountAlias: sessionMounts.length >= 2 ? mount.mountAlias || undefined : undefined,
      }))
      .filter((item) => Boolean(item.root));
    if (mountTargets.length > 0) return mountTargets;
    return effectiveWorkspaceRoot
      ? [
          {
            root: effectiveWorkspaceRoot,
            mountAlias: sessionMounts.length >= 2 ? activeSessionMount?.mountAlias : undefined,
          },
        ]
      : [];
  }, [
    activeSessionMount?.mountAlias,
    draftRepoIds,
    effectiveWorkspaceRoot,
    registeredRepos,
    resolvedMode,
    sessionMounts,
  ]);

  const isTurnRunning =
    Boolean(effectiveSessionId) &&
    (turnStatus === 'TURN_STATUS_RUNNING' || activeTurnStatus === 'running');
  // 前景处于异步等待态（WAITING_ASYNC）或兼容旧版 Daemon 的本地静默后台等待态时，
  // 主对话本段已收束、仅后台 SubAgent/定时任务仍在看板推进：
  // 此时主对话视作已结束，输入舱恢复空闲光效、占位提示与发送按钮，并允许直接 0ms 乐观发送新消息。
  const isAuthoritativeForegroundPhase = Boolean(
    foregroundPhase &&
      foregroundPhase !== 'SESSION_FOREGROUND_PHASE_UNSPECIFIED' &&
      String(foregroundPhase) !== '0',
  );
  const isForegroundWaitingAsync =
    isTurnRunning &&
    (foregroundPhase === 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC' ||
      String(foregroundPhase ?? '') === '4' ||
      (!isAuthoritativeForegroundPhase &&
        (hasLegacyQuietAsyncWait || hasLegacyRunningSessionBgTask)));
  const isMainTurnRunning = isTurnRunning && !isForegroundWaitingAsync;
  const isComposerAmbientActive =
    resolvedMode === 'chat' && (isMainTurnRunning || storeSendingCommand || isBootstrapping);

  // 受控 / 非受控兼容草稿状态（H06：合并外部与内部 syncVersion，失败回填必触发 DOM 重建且带会话守卫）
  const snapshot = useComposerDraft(draftKey);
  const internalDraftMarkup = snapshot.markup;
  const setInternalDraftMarkup = React.useCallback((markup: string) => {
    updateDraft(draftKey, { markup });
  }, [draftKey]);
  const [internalSyncVersion, setInternalSyncVersion] = React.useState(0);
  const draftMarkup =
    controlledDraftMarkup !== undefined ? controlledDraftMarkup : internalDraftMarkup;
  const syncVersion =
    (controlledSyncVersion ?? 0) + internalSyncVersion + (snapshot.hydratedVersion ?? 0);
  const activeSessionIdRef = React.useRef<string | null>(effectiveSessionId ?? null);
  activeSessionIdRef.current = effectiveSessionId ?? null;

  const setDraftMarkupOnly = React.useCallback(
    (next: string) => {
      if (controlledDraftMarkup === undefined) {
        setInternalDraftMarkup(next);
      }
      onDraftMarkupChange?.(next);
    },
    [controlledDraftMarkup, onDraftMarkupChange, setInternalDraftMarkup],
  );

  const setDraftWithSync = React.useCallback(
    (next: string, expectedSessionId?: string | null) => {
      // H06：切会话后若旧会话 RPC 失败回滚，必须丢弃旧回填，绝不覆写当前新会话草稿。
      if (expectedSessionId !== undefined && activeSessionIdRef.current !== expectedSessionId) {
        return;
      }
      if (controlledDraftMarkup === undefined) {
        setInternalDraftMarkup(next);
      } else {
        onDraftMarkupChange?.(next);
      }
      // H06：无论外部是否受控 syncVersion，均递增内部版本确保 InlineRichEditor 重建可见 DOM。
      setInternalSyncVersion((v) => v + 1);
      if (editorRef.current && next === '') {
        editorRef.current.clear();
      }
    },
    [controlledDraftMarkup, onDraftMarkupChange, setInternalDraftMarkup],
  );

  // 触发器、外部附件与本地配置状态
  const [caretTrigger, setCaretTrigger] = React.useState<InlineCaretTrigger | null>(null);
  const [isImeComposing, setIsImeComposing] = React.useState(false);
  const [manualPopover, setManualPopover] = React.useState<'mention' | 'hash' | 'slash' | null>(
    null,
  );
  const externalFiles = snapshot.files;
  const draftSkillNames = useSessionStore((s) => s.draftSkillNames);
  const setDraftSkillNames = useSessionStore((s) => s.setDraftSkillNames);
  const toggleDraftSkill = useSessionStore((s) => s.toggleDraftSkill);
  const currentConfigNodeKey = effectiveTargetNodeId || connectionEndpointAddress || 'default';
  const targetNodeConfigSummary = effectiveTargetNodeId
    ? (configSummaryByNode?.[effectiveTargetNodeId] ?? null)
    : null;
  const configSummary =
    targetNodeConfigSummary ??
    (storeConfigSummary &&
    (!storeConfigSummaryNodeId || storeConfigSummaryNodeId === currentConfigNodeKey)
      ? storeConfigSummary
      : null);
  const [configOverridesByProvider, setConfigOverridesByProvider] = React.useState<
    Record<string, readonly SessionConfigOption[]>
  >(() => loadCachedProviderConfigOptions());
  const [warmingProviderId, setWarmingProviderId] = React.useState<string | null>(null);
  const [warmupAuthRequiredByProvider, setWarmupAuthRequiredByProvider] = React.useState<
    Record<string, boolean>
  >({});
  const [warmedCapabilitiesBySlot, setWarmedCapabilitiesBySlot] = React.useState<
    Record<string, HarnessCapabilities__Output>
  >({});
  const warmupGenRef = React.useRef(0);
  const warmupSessionEpochRef = React.useRef(0);
  const warmedProviderKeysRef = React.useRef<Set<string>>(new Set());
  const inflightWarmupKeysRef = React.useRef<Set<string>>(new Set());
  const mountedRef = React.useRef(true);
  React.useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [optimisticChatPatches, setOptimisticChatPatches] = React.useState<{
    readonly sessionId: string;
    readonly patches: Readonly<
      Record<
        string,
        {
          readonly optionId: string;
          readonly category: SessionConfigOption['category'];
          readonly value: string | boolean;
        }
      >
    >;
  } | null>(null);
  const [reopenCategoriesBySession, setReopenCategoriesBySession] = React.useState<{
    readonly sessionId: string;
    readonly mode: boolean;
    readonly model: boolean;
    readonly thoughtLevel: boolean;
  } | null>(null);
  const [modelSwitchRim, setModelSwitchRim] = React.useState<ModelSwitchRimState | null>(null);
  const modelSwitchRimTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const modelSwitchSafetyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeModelRimTargetRef = React.useRef<ActiveModelSwitchTracker | null>(null);
  const latestRuntimeReopenRef = React.useRef(isHarnessModeReopening);
  latestRuntimeReopenRef.current = isHarnessModeReopening;
  const latestRuntimeSwitchPendingRef = React.useRef(isRuntimeSwitchPending);
  latestRuntimeSwitchPendingRef.current = isRuntimeSwitchPending;
  const latestRuntimeHarnessStateRef = React.useRef(runtimeHarnessState);
  latestRuntimeHarnessStateRef.current = runtimeHarnessState;
  const latestServerReopenSeqRef = React.useRef(serverReopenCompletedSeq);
  latestServerReopenSeqRef.current = serverReopenCompletedSeq;
  const latestSessionSummaryRef = React.useRef(sessionSummary);
  latestSessionSummaryRef.current = sessionSummary;
  const prevRuntimeReopenRef = React.useRef(isHarnessModeReopening);
  const configPatchGenByCategoryRef = React.useRef<Record<string, number>>({});
  const inflightOptionKeysRef = React.useRef<Set<string>>(new Set());
  const bambooModelSwitchGenRef = React.useRef(0);

  const clearModelSwitchRimTimer = React.useCallback(() => {
    if (modelSwitchRimTimerRef.current !== null) {
      clearTimeout(modelSwitchRimTimerRef.current);
      modelSwitchRimTimerRef.current = null;
    }
    if (modelSwitchSafetyTimerRef.current !== null) {
      clearTimeout(modelSwitchSafetyTimerRef.current);
      modelSwitchSafetyTimerRef.current = null;
    }
  }, []);

  const scheduleModelSwitchRimAutoHide = React.useCallback(
    (sessionId: string) => {
      clearModelSwitchRimTimer();
      modelSwitchRimTimerRef.current = setTimeout(() => {
        modelSwitchRimTimerRef.current = null;
        if (!mountedRef.current) return;
        setModelSwitchRim((prev) =>
          prev && prev.sessionId === sessionId && prev.phase === 'applied' ? null : prev,
        );
      }, 2600);
    },
    [clearModelSwitchRimTimer],
  );

  React.useEffect(() => () => clearModelSwitchRimTimer(), [clearModelSwitchRimTimer]);
  // H04：记录用户在当前活跃会话中显式切换过的模型覆盖；切换会话时清空，绝不用节点默认覆盖已有会话。
  const [modelSwitch, setModelSwitch] = React.useState<{
    sessionId: string;
    confirmation: Promise<{ modelProvider: string; modelId: string }>;
  } | null>(null);
  const [explicitModelBySession, setExplicitModelBySession] = React.useState<{
    readonly sessionId: string;
    readonly modelProvider?: string;
    readonly modelId?: string;
  } | null>(null);
  const [localProviderId, setLocalProviderId] = React.useState<string>(
    propSelectedProviderId ?? '',
  );
  const [quickMentions, setQuickMentions] = React.useState<readonly MentionCandidate__Output[]>([]);
  const [quickPlugins, setQuickPlugins] = React.useState<readonly PluginMentionItem[]>([]);

  const editorRef = React.useRef<InlineRichEditorHandle | null>(null);
  const floatingCardRef = React.useRef<HTMLDivElement | null>(null);
  const dropZoneId = React.useId();
  const continuationDockRef = React.useRef<ContinuationConfirmDockHandle | null>(null);
  const [continuationInterceptHint, setContinuationInterceptHint] = React.useState<string | null>(
    null,
  );
  const hasPendingContinuation = Boolean(continuationDockProps || pendingContinuationTarget);
  const isContinuationSending =
    continuationDockProps?.phase === 'sending_preparing' ||
    continuationDockProps?.phase === 'sending_opening' ||
    continuationDockProps?.phase === 'sending_dispatching';

  React.useEffect(() => {
    if (!hasPendingContinuation) {
      setContinuationInterceptHint(null);
    }
  }, [hasPendingContinuation, continuationDockProps?.instanceKey]);
  // 切回后才收到原实例的成功回执时，也同步清除当前实例的 contentEditable。
  React.useLayoutEffect(() => {
    if (!draftMarkup && editorRef.current?.getMarkup()) editorRef.current.clear();
  }, [draftMarkup]);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const mentionPopoverRef = React.useRef<MentionPopoverHandle | null>(null);
  const hashPopoverRef = React.useRef<HashMentionPopoverHandle | null>(null);
  const slashPopoverRef = React.useRef<SlashCommandPopoverHandle | null>(null);
  const chipLabelCacheRef = React.useRef<
    Map<string, Pick<PluginMentionItem, 'tone' | 'leadingIcon' | 'leadingIconTone' | 'badgeText'>>
  >(new Map());

  // 拉取脱敏模型目录摘要到全局响应式 Store，驱动 Bamboo 三段式模型选择面板（设置修改时由全局 Store 即时同步）。
  React.useEffect(() => {
    if (connectionStatus !== 'connected') return;
    void refreshConfigSummary(effectiveTargetNodeId || undefined).catch(() => {
      // 旧版或离线测试环境下静默回退，绝不阻塞输入。
    });
  }, [connectionEndpointAddress, connectionStatus, effectiveTargetNodeId, refreshConfigSummary]);

  // 活跃会话或欢迎态预选项目变化时同步拉取斜杠命令与可用技能，确保底座技能按钮与 / 补全均非空。
  const draftSkillRoots = React.useMemo(() => {
    const roots = orderedDraftRepos(draftRepoIds, registeredRepos)
      .map((repo) => sanitizeWorkspaceRpcRoot(repo.originRootPath))
      .filter(Boolean);
    if (roots.length === 0 && effectiveWorkspaceRoot) {
      roots.push(effectiveWorkspaceRoot);
    }
    return roots;
  }, [draftRepoIds, effectiveWorkspaceRoot, registeredRepos]);

  const matchedSessionProjectId =
    effectiveSessionId && sessionSummary?.sessionId === effectiveSessionId
      ? sessionSummary.projectId || undefined
      : undefined;
  const matchedSessionLegacyRoot =
    effectiveSessionId && sessionSummary?.sessionId === effectiveSessionId && !sessionSummary.projectId
      ? sanitizeWorkspaceRpcRoot(sessionSummary.workspaceRoot || sessionSummary.effectiveCwd) || undefined
      : undefined;
  const pluginContextWorkspaceRoot =
    effectiveWorkspaceRoot || mentionWorkspaceTargets[0]?.root || '';

  React.useEffect(() => {
    if (effectiveSessionId) {
      void loadSlashCommands(effectiveSessionId);
      if (connectionStatus === 'connected') {
        void loadSessionSkills({
          sessionId: effectiveSessionId,
          projectId: matchedSessionProjectId,
          workspacePath: matchedSessionLegacyRoot,
        });
      }
      return;
    }
    if (connectionStatus === 'connected') {
      void loadDraftSkills(draftSkillRoots);
    }
  }, [
    connectionStatus,
    draftSkillRoots,
    effectiveSessionId,
    loadDraftSkills,
    loadSessionSkills,
    loadSlashCommands,
    matchedSessionLegacyRoot,
    matchedSessionProjectId,
  ]);

  // 为 `+` 聚合菜单预热少量 `@` 与 `#` 快速候选。
  React.useEffect(() => {
    let active = true;
    void queryPluginMentionItems('', {
      workspaceRoot: pluginContextWorkspaceRoot,
      sessionId: effectiveSessionId,
      extraItems: extraPluginMentionItems,
    })
      .then((items) => {
        if (active) setQuickPlugins(items);
      })
      .catch(() => {});
    if (effectiveWorkspaceRoot && connectionStatus === 'connected') {
      void completeMention(effectiveWorkspaceRoot, '', 8)
        .then((list) => {
          if (active) setQuickMentions(list);
        })
        .catch(() => {});
    } else {
      setQuickMentions([]);
    }
    return () => {
      active = false;
    };
  }, [
    completeMention,
    connectionStatus,
    effectiveSessionId,
    effectiveWorkspaceRoot,
    extraPluginMentionItems,
    pluginContextWorkspaceRoot,
  ]);

  const [selectedAccountByProvider, setSelectedAccountByProvider] = React.useState<
    Record<string, string>
  >({});

  const warmupNodeKey = effectiveTargetNodeId || connectionEndpointAddress || 'default';

  // 断连或切入未连接态时失效预热能力与已预热键，防止重连或升级远端 Daemon 后旧预热值反压新探测（BUG 0206）。
  React.useEffect(() => {
    if (connectionStatus === 'connected') return;
    warmupSessionEpochRef.current += 1;
    warmedProviderKeysRef.current.clear();
    setWarmedCapabilitiesBySlot((prev) => (Object.keys(prev).length === 0 ? prev : {}));
  }, [connectionStatus]);

  const buildWarmupRuntimeFingerprint = React.useCallback((h?: HarnessInfo__Output | null) => {
    return `${(h?.protocol || '').trim().toLowerCase()}::${(h?.resolvedBinary || '').trim()}::${(h?.version || '').trim()}`;
  }, []);

  const warmedCapabilitiesByProvider = React.useMemo<
    Readonly<Record<string, HarnessCapabilities__Output>>
  >(() => {
    const out: Record<string, HarnessCapabilities__Output> = {};
    for (const h of harnesses) {
      const pidLower = (h.id || '').trim().toLowerCase();
      if (!pidLower) continue;
      const acctId = (
        resolvedMode === 'chat' &&
        (sessionSummary?.providerId || '').trim().toLowerCase() === pidLower &&
        sessionSummary?.accountId
          ? sessionSummary.accountId
          : selectedAccountByProvider[pidLower] || h.defaultAccountId || 'default'
      )
        .trim()
        .toLowerCase() || 'default';
      const fp = buildWarmupRuntimeFingerprint(h);
      const slotKey = `${warmupNodeKey}::${pidLower}::${acctId}::${fp}`;
      const cap = warmedCapabilitiesBySlot[slotKey];
      if (cap) {
        out[pidLower] = cap;
      }
    }
    return out;
  }, [
    buildWarmupRuntimeFingerprint,
    harnesses,
    resolvedMode,
    selectedAccountByProvider,
    sessionSummary?.accountId,
    sessionSummary?.providerId,
    warmedCapabilitiesBySlot,
    warmupNodeKey,
  ]);

  // 构建彻底过滤裸 ACP 后的具名 Provider 目录。
  const providerCatalog = React.useMemo(
    () =>
      buildProviderCatalog(harnesses, {
        configSummary,
        hydratedOptionsByProvider: configOverridesByProvider,
        warmedCapabilitiesByProvider,
        sessionCapabilities: sessionCaps,
        activeHarnessKind: sessionSummary?.harnessKind as HarnessKind | undefined,
        activeProviderId: sessionSummary?.providerId || undefined,
      }),
    [
      configOverridesByProvider,
      configSummary,
      harnesses,
      sessionCaps,
      sessionSummary?.harnessKind,
      sessionSummary?.providerId,
      warmedCapabilitiesByProvider,
      locale,
    ],
  );

  // 推导当前活跃具名 Provider（对话态锁定会话绑定，欢迎态支持自由切换）。
  const baseActiveProvider = React.useMemo<NamedProviderEntry>(() => {
    if (resolvedMode === 'chat') {
      const boundProviderId = (sessionSummary?.providerId || '').trim().toLowerCase();
      if (boundProviderId) {
        const bySessionProvider = providerCatalog.find(
          (p) => p.providerId.toLowerCase() === boundProviderId,
        );
        if (bySessionProvider) return bySessionProvider;
      }
      if (sessionSummary?.harnessKind) {
        const byKind = providerCatalog.find((p) => p.harnessKind === sessionSummary.harnessKind);
        if (byKind) return byKind;
      }
    }
    const preferredId = (propSelectedProviderId || localProviderId).trim().toLowerCase();
    if (preferredId) {
      const byId = providerCatalog.find((p) => p.providerId.toLowerCase() === preferredId);
      if (byId) return byId;
    }
    if (propSelectedHarnessKind) {
      const byPropKind = providerCatalog.find((p) => p.harnessKind === propSelectedHarnessKind);
      if (byPropKind) return byPropKind;
    }
    return (
      providerCatalog.find((p) => p.available && p.authStatus === 'ready') ??
      providerCatalog[0]!
    );
  }, [
    localProviderId,
    propSelectedHarnessKind,
    propSelectedProviderId,
    providerCatalog,
    resolvedMode,
    sessionSummary?.harnessKind,
    sessionSummary?.providerId,
  ]);

  const activeProvider = React.useMemo<NamedProviderEntry>(() => {
    if (warmupAuthRequiredByProvider[baseActiveProvider.providerId]) {
      return {
        ...baseActiveProvider,
        authStatus: 'auth_required',
      };
    }
    return baseActiveProvider;
  }, [baseActiveProvider, warmupAuthRequiredByProvider]);

  const activeProviderHarness = React.useMemo(() => {
    const pid = activeProvider.providerId.trim().toLowerCase();
    return harnesses.find((h) => h.id.trim().toLowerCase() === pid) ?? null;
  }, [activeProvider.providerId, harnesses]);

  const activeAccountId = React.useMemo(() => {
    const pid = activeProvider.providerId.trim().toLowerCase();
    if (resolvedMode === 'chat' && sessionSummary?.accountId) {
      return sessionSummary.accountId.trim().toLowerCase() || 'default';
    }
    const chosen = selectedAccountByProvider[pid];
    if (chosen) return chosen;
    const def = activeProviderHarness?.defaultAccountId?.trim().toLowerCase();
    return def || 'default';
  }, [
    activeProvider.providerId,
    activeProviderHarness?.defaultAccountId,
    resolvedMode,
    selectedAccountByProvider,
    sessionSummary?.accountId,
  ]);

  const triggerProviderWarmup = React.useCallback(
    (target: NamedProviderEntry, forceRefresh = false, overrideAccountId?: string) => {
      if (connectionStatus !== 'connected') return;
      if (resolvedMode !== 'welcome' && target.harnessKind !== 'HARNESS_KIND_PI') return;
      if (
        !target.available ||
        target.authStatus === 'auth_required' ||
        typeof target.harnessKind !== 'string' ||
        target.harnessKind === 'HARNESS_KIND_UNSPECIFIED'
      ) {
        warmupGenRef.current += 1;
        setWarmingProviderId(null);
        return;
      }

      // Bamboo 等使用核心模型目录的内置智能体：若最新 ConfigSummary 已有可选模型且非强制刷新则直接复用，
      // 仅在摘要尚未就绪或显式强制刷新时走 WarmupHarness 兜底补齐模型清单（绝不造成重渲染循环）。
      if (target.usesCoreModelCatalog) {
        const hasLiveModelChoices = target.configOptions.some(
          (opt) => opt.category === 'model' && (opt.choices?.length ?? 0) > 0,
        );
        if (forceRefresh) {
          void refreshConfigSummary(effectiveTargetNodeId || undefined).catch(() => {});
        }
        if (hasLiveModelChoices && !forceRefresh) {
          warmupGenRef.current += 1;
          setWarmingProviderId(null);
          return;
        }
      }

      const baseClient = getVerdorClient();
      const client =
        effectiveTargetNodeId && typeof baseClient.forNode === 'function'
          ? baseClient.forNode(effectiveTargetNodeId)
          : baseClient;
      if (typeof client.warmupHarness !== 'function') return;

      const targetPidLower = target.providerId.trim().toLowerCase();
      const targetHarness =
        harnesses.find((h) => (h.id || '').trim().toLowerCase() === targetPidLower) ?? null;
      const targetAccountId =
        (
          overrideAccountId ??
          selectedAccountByProvider[targetPidLower] ??
          targetHarness?.defaultAccountId ??
          ''
        )
          .trim()
          .toLowerCase() || 'default';
      const targetFingerprint = buildWarmupRuntimeFingerprint(targetHarness);
      const slotKey = `${warmupNodeKey}::${targetPidLower}::${targetAccountId}::${targetFingerprint}`;
      const cacheKey = `${slotKey}::${target.harnessKind}`;
      if (!forceRefresh) {
        if (warmedProviderKeysRef.current.has(cacheKey)) {
          warmupGenRef.current += 1;
          setWarmingProviderId(null);
          return;
        }
        if (inflightWarmupKeysRef.current.has(cacheKey)) {
          setWarmingProviderId(target.providerId);
          return;
        }
      }

      const gen = ++warmupGenRef.current;
      const startEpoch = warmupSessionEpochRef.current;
      inflightWarmupKeysRef.current.add(cacheKey);
      setWarmingProviderId(target.providerId);

      void client
        .warmupHarness({
          harnessKind: target.harnessKind,
          providerId: target.providerId,
          ...(targetAccountId && targetAccountId !== 'default'
            ? { accountId: targetAccountId }
            : {}),
          forceRefresh: forceRefresh || target.usesCoreModelCatalog,
        })
        .then((res) => {
          if (!mountedRef.current || warmupSessionEpochRef.current !== startEpoch) return;
          if (res.capabilities) {
            const observedCaps = res.capabilities;
            setWarmedCapabilitiesBySlot((prev) => ({
              ...prev,
              [slotKey]: observedCaps,
            }));
          }
          if (res.authRequired) {
            setWarmupAuthRequiredByProvider((prev) => ({
              ...prev,
              [target.providerId]: true,
            }));
            return;
          }
          if (res.ready) {
            warmedProviderKeysRef.current.add(cacheKey);
            setWarmupAuthRequiredByProvider((prev) => {
              if (!prev[target.providerId]) return prev;
              const next = { ...prev };
              delete next[target.providerId];
              return next;
            });
          }
          const freshOptions = protoConfigOptionsToSessionConfigOptions(res.configOptions ?? []);
          if (freshOptions.length > 0) {
            const warmupEffortScope: ModelEffortCacheScope = {
              nodeKey: warmupNodeKey,
              providerId: target.providerId,
              accountId: targetAccountId,
            };
            recordModelEffortCacheFromOptions(freshOptions, warmupEffortScope);
            setConfigOverridesByProvider((prev) => {
              const merged = mergeWarmedConfigOptions(freshOptions, prev[target.providerId]);
              const synced = syncEffortOptionForActiveModel(
                restoreDraftModel(target.providerId, merged, currentConfigNodeKey),
                warmupEffortScope,
              );
              saveCachedProviderConfigOptions(target.providerId, synced);
              return {
                ...prev,
                [target.providerId]: synced,
              };
            });
          }
        })
        .catch(() => {
          // 预热失败静默降级至本地缓存/兜底引导，不打断欢迎页输入与发信主流程。
        })
        .finally(() => {
          inflightWarmupKeysRef.current.delete(cacheKey);
          if (mountedRef.current && warmupGenRef.current === gen) {
            setWarmingProviderId(null);
          }
        });
    },
    [
      buildWarmupRuntimeFingerprint,
      connectionStatus,
      currentConfigNodeKey,
      effectiveTargetNodeId,
      harnesses,
      refreshConfigSummary,
      resolvedMode,
      selectedAccountByProvider,
      warmupNodeKey,
    ],
  );

  const activeEffortCacheScope = React.useMemo<ModelEffortCacheScope>(
    () => ({
      nodeKey: warmupNodeKey,
      providerId: activeProvider.providerId,
      accountId: activeAccountId,
    }),
    [activeAccountId, activeProvider.providerId, warmupNodeKey],
  );

  const handleSelectAccount = React.useCallback(
    (providerId: string, accountId: string) => {
      const pid = providerId.trim().toLowerCase();
      const aid = accountId.trim().toLowerCase() || 'default';
      setSelectedAccountByProvider((prev) => ({ ...prev, [pid]: aid }));
      if (resolvedMode === 'welcome' && pid === activeProvider.providerId.trim().toLowerCase()) {
        triggerProviderWarmup(activeProvider, false, aid);
      }
    },
    [activeProvider, resolvedMode, triggerProviderWarmup],
  );

  const effectiveHarnessKind: HarnessKind =
    (resolvedMode === 'chat'
      ? (sessionSummary?.harnessKind as HarnessKind | undefined)
      : undefined) ?? activeProvider.harnessKind;

  // 目录未加载时 activeProvider 可能只是占位项，不能让外部会话走 Bamboo 路由。
  const isBamboo = resolvedMode === 'chat'
    ? (sessionSummary?.providerId || '').trim() === 'bamboo' ||
      (!sessionSummary?.providerId && effectiveHarnessKind === 'HARNESS_KIND_BAMBOO')
    : activeProvider.providerId === 'bamboo';

  const activeHarnessInfo: HarnessInfo__Output | null = React.useMemo(() => {
    if (harnesses.length === 0) return null;
    // 对话态已绑定特定引擎时，仅按会话绑定的 providerId / harnessKind 精确匹配，
    // 严禁回退借用默认 Bamboo 能力位图，避免误报 Steer/FollowUp。
    if (resolvedMode === 'chat' && (sessionSummary?.providerId || sessionSummary?.harnessKind)) {
      const boundPid = (sessionSummary.providerId || '').trim().toLowerCase();
      if (boundPid) {
        const byBoundPid = harnesses.find((h) => (h.id || '').trim().toLowerCase() === boundPid);
        if (byBoundPid) return byBoundPid;
      }
      if (sessionSummary.harnessKind && sessionSummary.harnessKind !== 'HARNESS_KIND_ACP') {
        const byBoundKind = harnesses.find((h) => h.kind === sessionSummary.harnessKind);
        if (byBoundKind) return byBoundKind;
      }
      return null;
    }
    const targetPid = (activeProvider.providerId || '').trim().toLowerCase();
    if (targetPid) {
      const byPid = harnesses.find((h) => (h.id || '').trim().toLowerCase() === targetPid);
      if (byPid) return byPid;
    }
    const exact = harnesses.find((h) => h.kind === effectiveHarnessKind);
    if (exact) return exact;
    return harnesses.find((h) => h.available) ?? harnesses[0] ?? null;
  }, [
    activeProvider.providerId,
    effectiveHarnessKind,
    harnesses,
    resolvedMode,
    sessionSummary?.harnessKind,
    sessionSummary?.providerId,
  ]);

  const capabilitySummary = React.useMemo(
    () => evaluateHarnessCapabilities(activeHarnessInfo, sessionCaps),
    [activeHarnessInfo, sessionCaps],
  );

  const rawSessionConfigOptions =
    viewConfigOptions.length > 0
      ? viewConfigOptions
      : sessionSummary?.configOptions ?? EMPTY_PROTO_CONFIG_OPTIONS;
  const sessionConfigOptions = React.useMemo<readonly SessionConfigOption[]>(
    () => protoConfigOptionsToSessionConfigOptions(rawSessionConfigOptions),
    [rawSessionConfigOptions],
  );
  const latestSessionConfigOptionsRef = React.useRef(sessionConfigOptions);
  latestSessionConfigOptionsRef.current = sessionConfigOptions;

  const applyOptimisticPatches = React.useCallback(
    (
      base: readonly SessionConfigOption[],
      patchesMap: Readonly<
        Record<
          string,
          {
            readonly optionId: string;
            readonly category: SessionConfigOption['category'];
            readonly value: string | boolean;
          }
        >
      >,
    ): readonly SessionConfigOption[] => {
      const entries = Object.values(patchesMap);
      if (entries.length === 0) return base;
      // 模型补丁先于思考深度补丁应用，防止 syncEffortOptionForActiveModel 覆盖并发点选的新思考深度。
      const ordered = [...entries].sort((a, b) =>
        a.category === 'model' && b.category !== 'model'
          ? -1
          : b.category === 'model' && a.category !== 'model'
            ? 1
            : 0,
      );
      let current = base;
      for (const entry of ordered) {
        current = applyPartialConfigOptionChange(current, entry.optionId, entry.value);
        if (entry.category === 'model') {
          current = syncEffortOptionForActiveModel(current, activeEffortCacheScope);
        }
      }
      return current;
    },
    [activeEffortCacheScope],
  );

  const piNeedsCatalog =
    resolvedMode === 'chat' &&
    activeProvider.harnessKind === 'HARNESS_KIND_PI' &&
    (sessionConfigOptions.find((opt) => opt.category === 'model')?.choices?.length ?? 0) <= 1;

  // 欢迎态预热；Pi 历史会话缺少完整目录时复用同节点、同 Provider 的预热请求。
  React.useEffect(() => {
    if ((resolvedMode !== 'welcome' && !piNeedsCatalog) || connectionStatus !== 'connected') {
      warmupGenRef.current += 1;
      setWarmingProviderId(null);
      return;
    }
    triggerProviderWarmup(baseActiveProvider);
  }, [baseActiveProvider, connectionStatus, piNeedsCatalog, resolvedMode, triggerProviderWarmup]);

  // 会话切换时清除旧会话的显式模型覆盖、乐观补丁与切换 Rim 标记，防止跨会话串台（H04 / incidents/0008）。
  React.useEffect(() => {
    setIsImeComposing(false);
    setExplicitModelBySession((prev) =>
      prev && prev.sessionId === (effectiveSessionId ?? '') ? prev : null,
    );
    setOptimisticChatPatches((prev) =>
      prev && prev.sessionId === (effectiveSessionId ?? '') ? prev : null,
    );
    setReopenCategoriesBySession((prev) =>
      prev && prev.sessionId === (effectiveSessionId ?? '') ? prev : null,
    );
    clearModelSwitchRimTimer();
    activeModelRimTargetRef.current =
      activeModelRimTargetRef.current?.sessionId === (effectiveSessionId ?? '')
        ? activeModelRimTargetRef.current
        : null;
    setModelSwitchRim((prev) =>
      prev && prev.sessionId === (effectiveSessionId ?? '') ? prev : null,
    );
  }, [clearModelSwitchRimTimer, effectiveSessionId]);

  // 严格按服务端权威运行态与配置快照收敛「切换模型 / 思考深度」Rim：
  // - 仅在真实离开 REOPENING/modeSwitchPending 时释放 reopenCategoriesBySession（避免发起瞬间误清）；
  // - 异步重启与工具安全边界挂起必须观测到 serverReopenCompletedSeq 递增且状态稳定；
  // - 同步热切必须观测到权威 configOptions / sessionSummary 实际匹配目标值，绝不在实际切换完成前提前消失 Rim。
  React.useEffect(() => {
    const wasReopening = prevRuntimeReopenRef.current;
    prevRuntimeReopenRef.current = isHarnessModeReopening;
    if (wasReopening && !isHarnessModeReopening) {
      setReopenCategoriesBySession(null);
    }

    const tracker = activeModelRimTargetRef.current;
    if (!effectiveSessionId || !tracker || tracker.sessionId !== effectiveSessionId) {
      return;
    }
    if (tracker.stage === 'settled') {
      return;
    }

    const decision = evaluateModelSwitchProgress({
      tracker,
      runtimeHarnessState,
      isRuntimeSwitchPending,
      serverReopenCompletedSeq,
      sessionConfigOptions,
      sessionSummary,
    });

    if (decision === 'keep_pending' || decision === 'keep_switching') {
      const nextPhase = decision === 'keep_pending' ? 'pending' : 'switching';
      setModelSwitchRim((prev) =>
        prev &&
        prev.sessionId === effectiveSessionId &&
        (prev.phase === 'switching' || prev.phase === 'pending') &&
        prev.phase !== nextPhase
          ? { ...prev, phase: nextPhase }
          : prev,
      );
      return;
    }

    if (decision === 'applied' || decision === 'error') {
      tracker.stage = 'settled';
      clearModelSwitchRimTimer();
      setReopenCategoriesBySession((prev) => {
        if (!prev || prev.sessionId !== effectiveSessionId) return prev;
        const next = {
          ...prev,
          model: tracker.category === 'model' ? false : prev.model,
          thoughtLevel: tracker.category === 'thought_level' ? false : prev.thoughtLevel,
        };
        return next.mode || next.model || next.thoughtLevel ? next : null;
      });
      if (decision === 'error') {
        setModelSwitchRim({
          sessionId: effectiveSessionId,
          kind: tracker.kind,
          phase: 'error',
          targetLabel: tracker.targetLabel,
          modelId: tracker.modelId,
          modelProvider: tracker.modelProvider,
          appliesNext: false,
          errorMessage:
            tracker.kind === 'model'
              ? t('modelSwitchRim.failedModel')
              : t('modelSwitchRim.failedEffort'),
        });
      } else {
        setModelSwitchRim({
          sessionId: effectiveSessionId,
          kind: tracker.kind,
          phase: 'applied',
          targetLabel: tracker.targetLabel,
          modelId: tracker.modelId,
          modelProvider: tracker.modelProvider,
          appliesNext: tracker.appliesNext,
        });
        scheduleModelSwitchRimAutoHide(effectiveSessionId);
      }
    }
  }, [
    clearModelSwitchRimTimer,
    effectiveSessionId,
    isHarnessModeReopening,
    isRuntimeSwitchPending,
    runtimeHarnessState,
    scheduleModelSwitchRimAutoHide,
    serverReopenCompletedSeq,
    sessionConfigOptions,
    sessionSummary,
    t,
  ]);

  // 服务端会话摘要模型绑定更新后（含切换生效或失败回滚），清除暂存的显式模型覆盖以严格对齐服务端权威态。
  React.useEffect(() => {
    setExplicitModelBySession(null);
  }, [sessionSummary?.modelId, sessionSummary?.modelProvider]);

  // 会话水合态下按选项维度清理已收敛或非在途的乐观补丁，防止并发切换（如 model -> effort）互相误抹。
  React.useEffect(() => {
    setOptimisticChatPatches((prev) => {
      if (!prev || prev.sessionId !== (effectiveSessionId ?? '')) return null;
      const remaining: Record<
        string,
        {
          readonly optionId: string;
          readonly category: SessionConfigOption['category'];
          readonly value: string | boolean;
        }
      > = {};
      let kept = 0;
      for (const [key, entry] of Object.entries(prev.patches)) {
        const inflightKey = `${prev.sessionId}::${entry.optionId}`;
        if (inflightOptionKeysRef.current.has(inflightKey)) {
          remaining[key] = entry;
          kept += 1;
        }
      }
      return kept > 0 ? { sessionId: prev.sessionId, patches: remaining } : null;
    });
    if (resolvedMode === 'chat' && !piNeedsCatalog && sessionConfigOptions.length > 0) {
      recordModelEffortCacheFromOptions(sessionConfigOptions, activeEffortCacheScope);
      saveCachedProviderConfigOptions(activeProvider.providerId, sessionConfigOptions);
    }
  }, [
    activeEffortCacheScope,
    activeProvider.providerId,
    effectiveSessionId,
    hydratedConfigOptions,
    piNeedsCatalog,
    resolvedMode,
    sessionConfigOptions,
  ]);

  // 当前 Provider 生效配置选项（H04：对话态严格优先已有会话绑定的 session.modelId，绝不用节点默认或草稿缓存覆盖）。
  const baseActiveConfigOptions = React.useMemo<readonly SessionConfigOption[]>(() => {
    const activePatches =
      optimisticChatPatches && optimisticChatPatches.sessionId === effectiveSessionId
        ? optimisticChatPatches.patches
        : null;
    if (hydratedConfigOptions && hydratedConfigOptions.length > 0) {
      const baseHydrated =
        resolvedMode === 'welcome'
          ? syncEffortOptionForActiveModel(
              restoreDraftModel(activeProvider.providerId, hydratedConfigOptions, currentConfigNodeKey),
              activeEffortCacheScope,
            )
          : hydratedConfigOptions;
      return resolvedMode === 'chat' && activePatches
        ? applyOptimisticPatches(baseHydrated, activePatches)
        : baseHydrated;
    }
    if (resolvedMode === 'chat') {
      const boundProvider =
        explicitModelBySession &&
        explicitModelBySession.sessionId === effectiveSessionId &&
        explicitModelBySession.modelId
          ? explicitModelBySession.modelProvider
          : sessionSummary?.modelProvider;
      const boundModel =
        explicitModelBySession &&
        explicitModelBySession.sessionId === effectiveSessionId &&
        explicitModelBySession.modelId
          ? explicitModelBySession.modelId
          : sessionSummary?.modelId;

      if (isBamboo) {
        const merged = mergeBambooChatConfigOptions(
          sessionConfigOptions,
          activeProvider.configOptions,
          boundProvider,
          boundModel,
        );
        return activePatches ? applyOptimisticPatches(merged, activePatches) : merged;
      }
      if (sessionConfigOptions.length > 0) {
        const options = piNeedsCatalog
          ? restorePiModelChoices(sessionConfigOptions, activeProvider.configOptions)
          : sessionConfigOptions;
        const hasModelCurrent = options.some(
          (o) => o.category === 'model' && Boolean(o.currentValue),
        );
        const boundOpts =
          !hasModelCurrent && sessionSummary?.modelId
            ? bindSessionModelToConfigOptions(
                options,
                sessionSummary.modelProvider,
                sessionSummary.modelId,
              )
            : options;
        return activePatches ? applyOptimisticPatches(boundOpts, activePatches) : boundOpts;
      }
      // 对话态 Bamboo 等目录型引擎：初始化为 sessionSummary 绑定的模型，而非欢迎页草稿缓存或节点默认模型。
      const baseCatalogOptions = activeProvider.configOptions;
      const boundCatalog = boundModel
        ? bindSessionModelToConfigOptions(baseCatalogOptions, boundProvider, boundModel)
        : baseCatalogOptions;
      return activePatches ? applyOptimisticPatches(boundCatalog, activePatches) : boundCatalog;
    }
    // 核心模型目录型智能体（Bamboo）始终返回由最新 configSummary 合并用户偏好值后的权威列表，
    // 严禁用 localStorage 历史整包快照遮蔽设置页新增的模型。
    const localOverride = configOverridesByProvider[activeProvider.providerId];
    const draftOptions = !activeProvider.usesCoreModelCatalog && localOverride?.length
      ? localOverride
      : activeProvider.configOptions;
    return syncEffortOptionForActiveModel(
      restoreDraftModel(activeProvider.providerId, draftOptions, currentConfigNodeKey),
      activeEffortCacheScope,
    );
  }, [
    activeEffortCacheScope,
    activeProvider,
    applyOptimisticPatches,
    configOverridesByProvider,
    currentConfigNodeKey,
    effectiveSessionId,
    explicitModelBySession,
    hydratedConfigOptions,
    isBamboo,
    optimisticChatPatches,
    piNeedsCatalog,
    resolvedMode,
    sessionConfigOptions,
    sessionSummary?.modelId,
    sessionSummary?.modelProvider,
  ]);

  const hasExplicitSessionModelOverride =
    resolvedMode === 'chat' &&
    Boolean(effectiveSessionId) &&
    explicitModelBySession?.sessionId === effectiveSessionId &&
    Boolean(explicitModelBySession?.modelId);
  const effectiveSessionModelId = hasExplicitSessionModelOverride
    ? explicitModelBySession?.modelId
    : sessionSummary?.modelId;
  const effectiveSessionModelProvider = hasExplicitSessionModelOverride
    ? explicitModelBySession?.modelProvider
    : sessionSummary?.modelProvider;

  const metadataAccountId = isBamboo ? '' : activeAccountId;
  const metadataScopeProviderId = isBamboo
    ? effectiveSessionModelProvider
    : activeProvider.providerId;
  const modelMetadataQueries = React.useMemo(
    () =>
      collectModelMetadataQueries(
        baseActiveConfigOptions,
        activeProvider.providerId,
        {
          providerId: metadataScopeProviderId,
          modelId: effectiveSessionModelId,
          accountId: metadataAccountId,
        },
        metadataAccountId,
      ),
    [
      activeProvider.providerId,
      baseActiveConfigOptions,
      effectiveSessionModelId,
      metadataAccountId,
      metadataScopeProviderId,
    ],
  );
  const resolvedModelCatalog = useResolvedModelsMetadata(modelMetadataQueries, {
    enabled: connectionStatus === 'connected',
    nodeKey: warmupNodeKey,
    targetNodeId: effectiveTargetNodeId || undefined,
  });
  const activeConfigOptions = React.useMemo<readonly SessionConfigOption[]>(
    () =>
      enrichConfigOptionsWithResolvedMetadata(
        baseActiveConfigOptions,
        resolvedModelCatalog,
        activeProvider.providerId,
        metadataAccountId,
      ),
    [activeProvider.providerId, baseActiveConfigOptions, metadataAccountId, resolvedModelCatalog],
  );
  const activeModelMetadata = React.useMemo(
    () =>
      resolveActiveModelMetadata({
        configOptions: activeConfigOptions,
        modelProvider: metadataScopeProviderId,
        modelId: effectiveSessionModelId,
        fallbackProviderId: activeProvider.providerId,
        accountId: metadataAccountId,
        resolvedByKey: resolvedModelCatalog,
      }),
    [
      activeConfigOptions,
      activeProvider.providerId,
      effectiveSessionModelId,
      metadataAccountId,
      metadataScopeProviderId,
      resolvedModelCatalog,
    ],
  );
  const composerImageSupport = React.useMemo(
    () =>
      evaluateComposerImageSupport({
        providerSupportsImage: activeProvider.capabilities.supportsMultimodalImage,
        activeModelMetadata,
      }),
    [activeModelMetadata, activeProvider.capabilities.supportsMultimodalImage],
  );

  const bambooModel = isBamboo
    ? activeConfigOptions.find((opt) => opt.category === 'model')?.currentValue
    : undefined;
  const modelUnavailable = React.useMemo(() => {
    if (!configSummary || !bambooModel) return false;
    const catalog = buildBambooConfigOptionsFromSummary(configSummary);
    return !catalog.find((opt) => opt.category === 'model')?.choices?.some(
      (choice) => choice.value === bambooModel,
    );
  }, [bambooModel, configSummary]);

  const selectedDraftMeta = React.useMemo(() => {
    const extracted = extractDraftCreateOptions(activeConfigOptions);
    if (resolvedMode === 'chat') {
      return {
        modelProvider: hasExplicitSessionModelOverride
          ? explicitModelBySession?.modelProvider
          : undefined,
        modelId: hasExplicitSessionModelOverride
          ? explicitModelBySession?.modelId
          : undefined,
        harnessOptions: extracted.harnessOptions,
      };
    }
    return {
      modelProvider: extracted.modelProvider,
      modelId: extracted.modelId,
      harnessOptions: extracted.harnessOptions,
    };
  }, [
    activeConfigOptions,
    explicitModelBySession?.modelId,
    explicitModelBySession?.modelProvider,
    hasExplicitSessionModelOverride,
    resolvedMode,
  ]);

  const effectiveRemoteSlashCommands = React.useMemo(() => {
    const loadedForSession =
      !effectiveSessionId || !slashCommandsSessionId || slashCommandsSessionId === effectiveSessionId
        ? slashCommands
        : EMPTY_PROTO_AVAILABLE_COMMANDS;
    const liveForSession =
      effectiveSessionId && sessionSummary?.sessionId === effectiveSessionId
        ? viewAvailableCommands
        : EMPTY_PROTO_AVAILABLE_COMMANDS;
    return mergeRemoteSlashCommands(loadedForSession, liveForSession);
  }, [
    effectiveSessionId,
    sessionSummary?.sessionId,
    slashCommands,
    slashCommandsSessionId,
    viewAvailableCommands,
  ]);

  const mergedSlashCommands = React.useMemo(
    () =>
      buildMergedSlashCommands(
        effectiveRemoteSlashCommands,
        activeHarnessInfo,
        sessionCaps,
        workspaceSkills,
        pluginSlashCommands,
      ),
    [
      activeHarnessInfo,
      effectiveRemoteSlashCommands,
      pluginSlashCommands,
      sessionCaps,
      workspaceSkills,
      locale,
    ],
  );

  // 汇聚当前工作区与会话可用技能名（小写），供输入舱在手打空格、粘贴与草稿还原时自动转为 Skill 原子芯片。
  const knownSkillNames = React.useMemo(
    () => collectKnownSkillNames(workspaceSkills, mergedSlashCommands),
    [mergedSlashCommands, workspaceSkills],
  );

  const handleChangeConfigOption = React.useCallback(
    async (patch: PartialSessionConfigPatch) => {
      const resolveRimTargetMeta = (
        baseOptions: readonly SessionConfigOption[],
      ): {
        readonly targetLabel: string;
        readonly modelId?: string;
        readonly modelProvider?: string;
      } => {
        const modelOpt = baseOptions.find((o) => o.category === 'model');
        const currentModelVal = modelOpt?.currentValue || sessionSummary?.modelId || '';
        const currentModelParts = splitCompositeModelValue(currentModelVal);
        if (patch.category === 'model' && typeof patch.value === 'string') {
          const matchedChoice = modelOpt?.choices?.find((c) => c.value === patch.value);
          const parts = splitCompositeModelValue(patch.value);
          return {
            targetLabel: matchedChoice?.label || parts.modelId || patch.value,
            modelId: parts.modelId || patch.value,
            modelProvider: matchedChoice?.providerId || patch.modelProvider || parts.modelProvider,
          };
        }
        const effortOpt = baseOptions.find((o) => o.category === 'thought_level');
        const rawEffort = typeof patch.value === 'string' ? patch.value : '';
        const matchedEffort = effortOpt?.choices?.find((c) => c.value === rawEffort);
        const effortLabel =
          formatEffortTriggerLabel(rawEffort, matchedEffort?.label) ||
          matchedEffort?.label ||
          rawEffort;
        return {
          targetLabel: effortLabel,
          ...(currentModelParts.modelId || currentModelVal
            ? { modelId: currentModelParts.modelId || currentModelVal }
            : {}),
          ...(currentModelParts.modelProvider || sessionSummary?.modelProvider
            ? { modelProvider: currentModelParts.modelProvider || sessionSummary?.modelProvider }
            : {}),
        };
      };

      const markReopenCategory = (
        targetSessionId: string,
        category: 'mode' | 'model' | 'thought_level',
        active: boolean,
      ) => {
        setReopenCategoriesBySession((prev) => {
          const base =
            prev && prev.sessionId === targetSessionId
              ? prev
              : { sessionId: targetSessionId, mode: false, model: false, thoughtLevel: false };
          const next = {
            sessionId: targetSessionId,
            mode: category === 'mode' ? active : base.mode,
            model: category === 'model' ? active : base.model,
            thoughtLevel: category === 'thought_level' ? active : base.thoughtLevel,
          };
          return next.mode || next.model || next.thoughtLevel ? next : null;
        });
      };

      if (
        resolvedMode === 'chat' && effectiveSessionId && isBamboo &&
        patch.category === 'model' && typeof patch.value === 'string'
      ) {
        const { modelProvider, modelId } = splitCompositeModelValue(patch.value);
        if (!modelProvider || !modelId) throw new Error(t('submit.modelUnavailable'));
        const targetSessionId = effectiveSessionId;
        const switchGen = ++bambooModelSwitchGenRef.current;
        const rimMeta = resolveRimTargetMeta(activeConfigOptions);
        clearModelSwitchRimTimer();
        const bambooTargetValue = `${modelProvider}::${modelId}`;
        const bambooTracker: ActiveModelSwitchTracker = {
          sessionId: targetSessionId,
          kind: 'model',
          optionId: patch.optionId,
          category: 'model',
          targetValue: bambooTargetValue,
          targetLabel: rimMeta.targetLabel,
          modelId,
          modelProvider,
          stage: 'inflight',
          ackKind: 'immediate',
          reopenSeqAtStart: latestServerReopenSeqRef.current,
          appliesNext: isTurnRunning,
        };
        activeModelRimTargetRef.current = bambooTracker;
        markReopenCategory(targetSessionId, 'model', true);
        setModelSwitchRim({
          sessionId: targetSessionId,
          kind: 'model',
          phase: 'switching',
          targetLabel: rimMeta.targetLabel,
          modelId,
          modelProvider,
        });
        const confirmation = (async () => {
          if (onConfigOptionChange) {
            await onConfigOptionChange(patch);
          } else {
            const ack = await sendCommand({
              sessionId: targetSessionId,
              setConfigOption: {
                optionId: patch.optionId, value: bambooTargetValue,
                isBool: false, boolValue: false,
              },
            });
            if (ack?.status !== 'COMMAND_ACK_STATUS_ACCEPTED') {
              throw new Error(ack?.message || t('submit.modelSwitchFailed'));
            }
          }
          return { modelProvider, modelId };
        })();
        setModelSwitch({ sessionId: targetSessionId, confirmation });
        try {
          const pair = await confirmation;
          if (
            activeSessionIdRef.current !== targetSessionId ||
            bambooModelSwitchGenRef.current !== switchGen
          ) {
            return;
          }
          setExplicitModelBySession({ sessionId: targetSessionId, ...pair });
          rememberModelSelection(patch, currentConfigNodeKey);
          bambooTracker.stage = 'await_authoritative';
          bambooTracker.appliesNext = isTurnRunning;
          const bambooMatch = doesAuthoritativeConfigOptionMatch(
            latestSessionConfigOptionsRef.current,
            patch.optionId,
            'model',
            bambooTargetValue,
            latestSessionSummaryRef.current,
          );
          if (onConfigOptionChange || bambooMatch === 'matched') {
            bambooTracker.stage = 'settled';
            markReopenCategory(targetSessionId, 'model', false);
            setModelSwitchRim({
              sessionId: targetSessionId,
              kind: 'model',
              phase: 'applied',
              targetLabel: rimMeta.targetLabel,
              modelId,
              modelProvider,
              appliesNext: isTurnRunning,
            });
            scheduleModelSwitchRimAutoHide(targetSessionId);
          } else {
            // 等待事件流权威 configOptions / sessionSummary 落地后再翻为 applied 消失；
            // 若旧版/无流推送则 1800ms 后按权威匹配态安全收敛（仅 unknown 视为生效，mismatched 报失败）。
            modelSwitchSafetyTimerRef.current = setTimeout(() => {
              modelSwitchSafetyTimerRef.current = null;
              if (
                !mountedRef.current ||
                activeSessionIdRef.current !== targetSessionId ||
                activeModelRimTargetRef.current !== bambooTracker ||
                bambooTracker.stage === 'settled'
              ) {
                return;
              }
              const latestMatch = doesAuthoritativeConfigOptionMatch(
                latestSessionConfigOptionsRef.current,
                patch.optionId,
                'model',
                bambooTargetValue,
                latestSessionSummaryRef.current,
              );
              bambooTracker.stage = 'settled';
              markReopenCategory(targetSessionId, 'model', false);
              if (latestMatch === 'mismatched') {
                setModelSwitchRim({
                  sessionId: targetSessionId,
                  kind: 'model',
                  phase: 'error',
                  targetLabel: rimMeta.targetLabel,
                  modelId,
                  modelProvider,
                  errorMessage: t('modelSwitchRim.failedModel'),
                });
              } else {
                setModelSwitchRim({
                  sessionId: targetSessionId,
                  kind: 'model',
                  phase: 'applied',
                  targetLabel: rimMeta.targetLabel,
                  modelId,
                  modelProvider,
                  appliesNext: isTurnRunning,
                });
                scheduleModelSwitchRimAutoHide(targetSessionId);
              }
            }, 1800);
          }
        } catch (err) {
          if (
            mountedRef.current &&
            activeSessionIdRef.current === targetSessionId &&
            bambooModelSwitchGenRef.current === switchGen
          ) {
            bambooTracker.stage = 'settled';
            markReopenCategory(targetSessionId, 'model', false);
            setModelSwitchRim({
              sessionId: targetSessionId,
              kind: 'model',
              phase: 'error',
              targetLabel: rimMeta.targetLabel,
              modelId,
              modelProvider,
              errorMessage: presentError(err, t('modelSwitchRim.failedModel')).message,
            });
          }
          throw err;
        } finally {
          setModelSwitch((prev) => prev?.confirmation === confirmation ? null : prev);
        }
        return;
      }

      // 遵循 incidents/0008：仅局部更新用户点选的那 1 项配置键。
      // 对话态切换执行权限（含 YOLO）、模型与思考深度（Effort），即使后端初始未水合 configOptions，
      // 也必须下发 setConfigOption 由 Daemon 持久化并走统一切换机制。
      const canHotSwitchInChat =
        sessionConfigOptions.length > 0 ||
        patch.category === 'mode' ||
        patch.category === 'model' ||
        patch.category === 'thought_level';
      if (
        resolvedMode === 'chat' &&
        canHotSwitchInChat &&
        effectiveSessionId &&
        !onConfigOptionChange
      ) {
        const targetSessionId = effectiveSessionId;
        const categoryKey = patch.category || patch.optionId;
        const patchGen = (configPatchGenByCategoryRef.current[categoryKey] ?? 0) + 1;
        configPatchGenByCategoryRef.current[categoryKey] = patchGen;
        const inflightKey = `${targetSessionId}::${patch.optionId}`;
        inflightOptionKeysRef.current.add(inflightKey);
        const reopenSeqAtStart = latestServerReopenSeqRef.current;
        const isModelOrEffortPatch =
          patch.category === 'model' || patch.category === 'thought_level';
        const rimKind = patch.category === 'model' ? 'model' : 'effort';
        if (
          patch.category === 'mode' ||
          patch.category === 'model' ||
          patch.category === 'thought_level'
        ) {
          markReopenCategory(targetSessionId, patch.category, true);
        }
        const fallbackBase =
          activeProvider.usesCoreModelCatalog || activeProvider.harnessKind === 'HARNESS_KIND_PI'
            ? baseActiveConfigOptions
            : sessionConfigOptions.length > 0
              ? sessionConfigOptions
              : activeConfigOptions;
        const rimMeta = isModelOrEffortPatch ? resolveRimTargetMeta(fallbackBase) : null;
        let currentTracker: ActiveModelSwitchTracker | null = null;
        if (isModelOrEffortPatch && rimMeta) {
          clearModelSwitchRimTimer();
          currentTracker = {
            sessionId: targetSessionId,
            kind: rimKind,
            optionId: patch.optionId,
            category: patch.category,
            targetValue: String(patch.value),
            targetLabel: rimMeta.targetLabel,
            modelId: rimMeta.modelId,
            modelProvider: rimMeta.modelProvider,
            stage: 'inflight',
            ackKind: 'immediate',
            reopenSeqAtStart,
            appliesNext: isTurnRunning,
          };
          activeModelRimTargetRef.current = currentTracker;
          setModelSwitchRim({
            sessionId: targetSessionId,
            kind: rimKind,
            phase: 'switching',
            targetLabel: rimMeta.targetLabel,
            modelId: rimMeta.modelId,
            modelProvider: rimMeta.modelProvider,
          });
        }
        setOptimisticChatPatches((prev) => {
          const prevPatches = prev?.sessionId === targetSessionId ? prev.patches : {};
          return {
            sessionId: targetSessionId,
            patches: {
              ...prevPatches,
              [patch.optionId]: {
                optionId: patch.optionId,
                category: patch.category,
                value: patch.value,
              },
            },
          };
        });
        const nextOptions = applyPartialConfigOptionChange(fallbackBase, patch.optionId, patch.value);
        const currentModelBeforePatch =
          fallbackBase.find((o) => o.category === 'model')?.currentValue ?? '';
        try {
          const ack = await sendCommand(
            {
              sessionId: targetSessionId,
              setConfigOption: {
                optionId: patch.optionId,
                isBool: typeof patch.value === 'boolean',
                value: typeof patch.value === 'string' ? patch.value : '',
                boolValue: typeof patch.value === 'boolean' ? patch.value : false,
              },
            },
            effectiveTargetNodeId ? { nodeId: effectiveTargetNodeId } : undefined,
          );
          if (ack?.status === 'COMMAND_ACK_STATUS_REJECTED') {
            throw new Error(ack.message || t('submit.configSwitchFailed'));
          }
          if (
            mountedRef.current &&
            activeSessionIdRef.current === targetSessionId &&
            configPatchGenByCategoryRef.current[categoryKey] === patchGen
          ) {
            if (patch.category === 'model' && typeof patch.value === 'string') {
              const split = splitCompositeModelValue(patch.value);
              const explicitProvider = patch.modelProvider ?? split.modelProvider;
              const explicitModelId = stripDuplicateModelProviderPrefix(
                split.modelId,
                explicitProvider,
              );
              setExplicitModelBySession({
                sessionId: targetSessionId,
                modelProvider: explicitProvider,
                modelId: explicitModelId,
              });
            }
            if (
              patch.category === 'thought_level' &&
              typeof patch.value === 'string' &&
              currentModelBeforePatch
            ) {
              rememberModelEffortPreference(
                activeEffortCacheScope,
                currentModelBeforePatch,
                patch.value,
              );
            }
            const ackKind = classifyModelSwitchAck(ack?.message);
            const isAsyncReopenScheduled =
              ackKind === 'boundary_pending' || ackKind === 'async_reopen';
            if (
              !isAsyncReopenScheduled &&
              !isModelOrEffortPatch &&
              patch.category === 'mode'
            ) {
              markReopenCategory(targetSessionId, patch.category, false);
            }
            if (isModelOrEffortPatch && rimMeta && currentTracker) {
              currentTracker.ackKind = ackKind;
              if (isAsyncReopenScheduled) {
                currentTracker.stage = 'await_reopen';
                currentTracker.appliesNext = false;
              } else {
                currentTracker.stage = 'await_authoritative';
                currentTracker.appliesNext = isTurnRunning;
              }

              const decision = evaluateModelSwitchProgress({
                tracker: currentTracker,
                runtimeHarnessState: latestRuntimeHarnessStateRef.current,
                isRuntimeSwitchPending: latestRuntimeSwitchPendingRef.current,
                serverReopenCompletedSeq: latestServerReopenSeqRef.current,
                sessionConfigOptions: latestSessionConfigOptionsRef.current,
                sessionSummary: latestSessionSummaryRef.current,
              });

              if (decision === 'applied') {
                currentTracker.stage = 'settled';
                markReopenCategory(
                  targetSessionId,
                  patch.category as 'model' | 'thought_level',
                  false,
                );
                setModelSwitchRim({
                  sessionId: targetSessionId,
                  kind: rimKind,
                  phase: 'applied',
                  targetLabel: rimMeta.targetLabel,
                  modelId: rimMeta.modelId,
                  modelProvider: rimMeta.modelProvider,
                  appliesNext: currentTracker.appliesNext,
                });
                scheduleModelSwitchRimAutoHide(targetSessionId);
              } else if (decision === 'error') {
                currentTracker.stage = 'settled';
                markReopenCategory(
                  targetSessionId,
                  patch.category as 'model' | 'thought_level',
                  false,
                );
                setModelSwitchRim({
                  sessionId: targetSessionId,
                  kind: rimKind,
                  phase: 'error',
                  targetLabel: rimMeta.targetLabel,
                  modelId: rimMeta.modelId,
                  modelProvider: rimMeta.modelProvider,
                  errorMessage:
                    rimKind === 'model'
                      ? t('modelSwitchRim.failedModel')
                      : t('modelSwitchRim.failedEffort'),
                });
              } else {
                setModelSwitchRim({
                  sessionId: targetSessionId,
                  kind: rimKind,
                  phase: decision === 'keep_pending' ? 'pending' : 'switching',
                  targetLabel: rimMeta.targetLabel,
                  modelId: rimMeta.modelId,
                  modelProvider: rimMeta.modelProvider,
                });
                if (!isAsyncReopenScheduled) {
                  // 同步热切 / 休眠落盘：等待服务端 configOptionsUpdated 流帧确认；
                  // 若 1800ms 后权威状态仍为 unknown（如旧版无推流）则按同步 ACK 收敛，若明确 mismatched 则报失败。
                  const pendingTracker = currentTracker;
                  modelSwitchSafetyTimerRef.current = setTimeout(() => {
                    modelSwitchSafetyTimerRef.current = null;
                    if (
                      !mountedRef.current ||
                      activeSessionIdRef.current !== targetSessionId ||
                      activeModelRimTargetRef.current !== pendingTracker ||
                      pendingTracker.stage === 'settled'
                    ) {
                      return;
                    }
                    const latestMatch = doesAuthoritativeConfigOptionMatch(
                      latestSessionConfigOptionsRef.current,
                      patch.optionId,
                      patch.category,
                      String(patch.value),
                      latestSessionSummaryRef.current,
                    );
                    pendingTracker.stage = 'settled';
                    markReopenCategory(
                      targetSessionId,
                      patch.category as 'model' | 'thought_level',
                      false,
                    );
                    if (latestMatch === 'mismatched') {
                      setModelSwitchRim({
                        sessionId: targetSessionId,
                        kind: rimKind,
                        phase: 'error',
                        targetLabel: rimMeta.targetLabel,
                        modelId: rimMeta.modelId,
                        modelProvider: rimMeta.modelProvider,
                        errorMessage:
                          rimKind === 'model'
                            ? t('modelSwitchRim.failedModel')
                            : t('modelSwitchRim.failedEffort'),
                      });
                    } else {
                      setModelSwitchRim({
                        sessionId: targetSessionId,
                        kind: rimKind,
                        phase: 'applied',
                        targetLabel: rimMeta.targetLabel,
                        modelId: rimMeta.modelId,
                        modelProvider: rimMeta.modelProvider,
                        appliesNext: pendingTracker.appliesNext,
                      });
                      scheduleModelSwitchRimAutoHide(targetSessionId);
                    }
                  }, 1800);
                } else if (ackKind === 'async_reopen') {
                  // 异步重启中绝不提前假装完成消失；仅在超过 Daemon 30s 硬超时仍彻底失联时兜底翻为错误态。
                  const pendingTracker = currentTracker;
                  modelSwitchSafetyTimerRef.current = setTimeout(() => {
                    modelSwitchSafetyTimerRef.current = null;
                    if (
                      !mountedRef.current ||
                      activeSessionIdRef.current !== targetSessionId ||
                      activeModelRimTargetRef.current !== pendingTracker ||
                      pendingTracker.stage === 'settled' ||
                      latestRuntimeReopenRef.current
                    ) {
                      return;
                    }
                    pendingTracker.stage = 'settled';
                    markReopenCategory(
                      targetSessionId,
                      patch.category as 'model' | 'thought_level',
                      false,
                    );
                    setModelSwitchRim({
                      sessionId: targetSessionId,
                      kind: rimKind,
                      phase: 'error',
                      targetLabel: rimMeta.targetLabel,
                      modelId: rimMeta.modelId,
                      modelProvider: rimMeta.modelProvider,
                      errorMessage:
                        rimKind === 'model'
                          ? t('modelSwitchRim.failedModel')
                          : t('modelSwitchRim.failedEffort'),
                    });
                  }, 36_000);
                }
              }
            }
            rememberModelSelection(patch, currentConfigNodeKey);
            saveCachedProviderConfigOptions(patch.providerId, nextOptions);
          }
        } catch (err) {
          if (
            mountedRef.current &&
            activeSessionIdRef.current === targetSessionId &&
            configPatchGenByCategoryRef.current[categoryKey] === patchGen
          ) {
            if (currentTracker) {
              currentTracker.stage = 'settled';
            }
            setOptimisticChatPatches((prev) => {
              if (!prev || prev.sessionId !== targetSessionId) return prev;
              const nextPatches = { ...prev.patches };
              delete nextPatches[patch.optionId];
              return Object.keys(nextPatches).length > 0
                ? { sessionId: targetSessionId, patches: nextPatches }
                : null;
            });
            if (
              patch.category === 'mode' ||
              patch.category === 'model' ||
              patch.category === 'thought_level'
            ) {
              markReopenCategory(targetSessionId, patch.category, false);
            }
            if (isModelOrEffortPatch && rimMeta) {
              setModelSwitchRim({
                sessionId: targetSessionId,
                kind: rimKind,
                phase: 'error',
                targetLabel: rimMeta.targetLabel,
                modelId: rimMeta.modelId,
                modelProvider: rimMeta.modelProvider,
                errorMessage: presentError(
                  err,
                  rimKind === 'model'
                    ? t('modelSwitchRim.failedModel')
                    : t('modelSwitchRim.failedEffort'),
                ).message,
              });
            }
          }
          throw err;
        } finally {
          inflightOptionKeysRef.current.delete(inflightKey);
        }
        return;
      }

      if (resolvedMode === 'chat' && effectiveSessionId && !onConfigOptionChange) {
        const base = activeConfigOptions;
        if (patch.category === 'thought_level' && typeof patch.value === 'string') {
          const activeModelVal = base.find((o) => o.category === 'model')?.currentValue ?? '';
          if (activeModelVal) {
            rememberModelEffortPreference(activeEffortCacheScope, activeModelVal, patch.value);
          }
        }
        setOptimisticChatPatches((prev) => ({
          sessionId: effectiveSessionId,
          patches: {
            ...(prev?.sessionId === effectiveSessionId ? prev.patches : {}),
            [patch.optionId]: {
              optionId: patch.optionId,
              category: patch.category,
              value: patch.value,
            },
          },
        }));
        rememberModelSelection(patch, currentConfigNodeKey);
        return;
      }

      if (onConfigOptionChange) {
        if (resolvedMode === 'chat' && effectiveSessionId) {
          const targetSessionId = effectiveSessionId;
          const inflightKey = `${targetSessionId}::${patch.optionId}`;
          inflightOptionKeysRef.current.add(inflightKey);
          setOptimisticChatPatches((prev) => ({
            sessionId: targetSessionId,
            patches: {
              ...(prev?.sessionId === targetSessionId ? prev.patches : {}),
              [patch.optionId]: {
                optionId: patch.optionId,
                category: patch.category,
                value: patch.value,
              },
            },
          }));
          try {
            await onConfigOptionChange(patch);
            if (
              mountedRef.current &&
              activeSessionIdRef.current === targetSessionId &&
              patch.category === 'model' &&
              typeof patch.value === 'string'
            ) {
              const split = splitCompositeModelValue(patch.value);
              const explicitProvider = patch.modelProvider ?? split.modelProvider;
              const explicitModelId = stripDuplicateModelProviderPrefix(
                split.modelId,
                explicitProvider,
              );
              setExplicitModelBySession({
                sessionId: targetSessionId,
                modelProvider: explicitProvider,
                modelId: explicitModelId,
              });
            }
          } catch (err) {
            if (mountedRef.current && activeSessionIdRef.current === targetSessionId) {
              setOptimisticChatPatches((prev) => {
                if (!prev || prev.sessionId !== targetSessionId) return prev;
                const nextPatches = { ...prev.patches };
                delete nextPatches[patch.optionId];
                return Object.keys(nextPatches).length > 0
                  ? { sessionId: targetSessionId, patches: nextPatches }
                  : null;
              });
            }
            throw err;
          } finally {
            inflightOptionKeysRef.current.delete(inflightKey);
          }
        } else {
          await onConfigOptionChange(patch);
        }
      }
      rememberModelSelection(patch, currentConfigNodeKey);
      const activeModelBeforePatch =
        activeConfigOptions.find((o) => o.category === 'model')?.currentValue ?? '';
      if (
        patch.category === 'thought_level' &&
        typeof patch.value === 'string' &&
        activeModelBeforePatch
      ) {
        rememberModelEffortPreference(activeEffortCacheScope, activeModelBeforePatch, patch.value);
      }
      const nextModelForProbe =
        resolvedMode === 'welcome' &&
        patch.category === 'model' &&
        typeof patch.value === 'string' &&
        patch.value.trim() &&
        !activeProvider.usesCoreModelCatalog &&
        !isModelEffortKnown(baseActiveConfigOptions, patch.value, activeEffortCacheScope)
          ? patch.value.trim()
          : '';
      setConfigOverridesByProvider((prev) => {
        const base = activeProvider.usesCoreModelCatalog
          ? activeProvider.configOptions
          : prev[patch.providerId] ?? activeProvider.configOptions;
        let nextOptions = applyPartialConfigOptionChange(base, patch.optionId, patch.value);
        if (patch.category === 'model') {
          nextOptions = syncEffortOptionForActiveModel(nextOptions, activeEffortCacheScope);
        }
        saveCachedProviderConfigOptions(patch.providerId, nextOptions);
        return {
          ...prev,
          [patch.providerId]: nextOptions,
        };
      });
      // 若欢迎态切到了尚未探测且缓存未命中的长尾模型，异步按需触发一次精准模型探测并回填缓存。
      if (
        nextModelForProbe &&
        connectionStatus === 'connected' &&
        activeProvider.available &&
        activeProvider.authStatus !== 'auth_required' &&
        typeof activeProvider.harnessKind === 'string' &&
        activeProvider.harnessKind !== 'HARNESS_KIND_UNSPECIFIED'
      ) {
        const baseClient = getVerdorClient();
        const client =
          effectiveTargetNodeId && typeof baseClient.forNode === 'function'
            ? baseClient.forNode(effectiveTargetNodeId)
            : baseClient;
        if (typeof client.warmupHarness === 'function') {
          const targetProviderId = activeProvider.providerId;
          const targetScope = activeEffortCacheScope;
          const startEpoch = warmupSessionEpochRef.current;
          const targetPidLower = targetProviderId.trim().toLowerCase();
          const targetAccountId = (activeAccountId || 'default').trim().toLowerCase() || 'default';
          const targetFp = buildWarmupRuntimeFingerprint(activeProviderHarness);
          const slotKey = `${warmupNodeKey}::${targetPidLower}::${targetAccountId}::${targetFp}`;
          void client
            .warmupHarness({
              harnessKind: activeProvider.harnessKind,
              providerId: targetProviderId,
              ...(activeAccountId && activeAccountId !== 'default'
                ? { accountId: activeAccountId }
                : {}),
              forceRefresh: true,
              harnessOptions: { model: nextModelForProbe },
            })
            .then((res) => {
              if (!mountedRef.current || warmupSessionEpochRef.current !== startEpoch) return;
              if (res.capabilities) {
                const observedCaps = res.capabilities;
                setWarmedCapabilitiesBySlot((prev) => ({
                  ...prev,
                  [slotKey]: observedCaps,
                }));
              }
              if (!res.configOptions?.length) return;
              const freshOptions = protoConfigOptionsToSessionConfigOptions(res.configOptions);
              if (freshOptions.length === 0) return;
              recordModelEffortCacheFromOptions(freshOptions, targetScope);
              setConfigOverridesByProvider((prev) => {
                const merged = mergeWarmedConfigOptions(freshOptions, prev[targetProviderId]);
                const synced = syncEffortOptionForActiveModel(merged, targetScope);
                saveCachedProviderConfigOptions(targetProviderId, synced);
                return {
                  ...prev,
                  [targetProviderId]: synced,
                };
              });
            })
            .catch(() => {
              // 按需模型探测失败静默降级，不打断欢迎页交互。
            });
        }
      }
    },
    [
      activeAccountId,
      activeConfigOptions,
      activeEffortCacheScope,
      activeProvider.authStatus,
      activeProvider.available,
      activeProvider.configOptions,
      activeProvider.harnessKind,
      activeProvider.providerId,
      activeProviderHarness,
      buildWarmupRuntimeFingerprint,
      clearModelSwitchRimTimer,
      connectionStatus,
      currentConfigNodeKey,
      effectiveTargetNodeId,
      warmupNodeKey,
      isBamboo,
      isTurnRunning,
      activeProvider.usesCoreModelCatalog,
      baseActiveConfigOptions,
      effectiveSessionId,
      onConfigOptionChange,
      resolvedMode,
      scheduleModelSwitchRimAutoHide,
      sendCommand,
      sessionConfigOptions,
      sessionSummary?.modelId,
      sessionSummary?.modelProvider,
      t,
    ],
  );

  const mentionOpen = caretTrigger?.kind === 'mention' || manualPopover === 'mention';
  const hashOpen = !mentionOpen && (caretTrigger?.kind === 'hash' || manualPopover === 'hash');
  const slashOpen =
    !mentionOpen && !hashOpen && (caretTrigger?.kind === 'slash' || manualPopover === 'slash');

  // M12：将 @ / # / / 三路补全菜单的合并打开态成对登记至 useUiStore 遮挡计数，防止 WebContentsView 穿透。
  const anyTriggerPopoverOpen = mentionOpen || hashOpen || slashOpen;
  React.useEffect(() => {
    if (!anyTriggerPopoverOpen) return;
    useUiStore.getState().setPopoverOpen(true);
    return () => {
      useUiStore.getState().setPopoverOpen(false);
    };
  }, [anyTriggerPopoverOpen]);

  const mentionQuery = caretTrigger?.kind === 'mention' ? caretTrigger.query : '';
  const hashQuery = caretTrigger?.kind === 'hash' ? caretTrigger.query : '';
  const slashQuery = caretTrigger?.kind === 'slash' ? caretTrigger.query : '';

  const closePopovers = React.useCallback(() => {
    setCaretTrigger(null);
    setManualPopover(null);
  }, []);

  const handleAddExternalFiles = React.useCallback(
    (files: readonly File[]) => {
      if (!mountedRef.current || files.length === 0) return;
      const client = getVerdorClient();
      const nextItems: ExternalAttachmentItem[] = [];
      let warningImageCount = 0;

      for (const file of files) {
        const isImage = IMAGE_MIME_OR_EXT.test(file.type || file.name);
        if (isImage && composerImageSupport.status !== 'supported') {
          warningImageCount += 1;
        }
        const previewUrl =
          isImage && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
            ? URL.createObjectURL(file)
            : undefined;
        const localPath =
          typeof client.getPathForFile === 'function' ? client.getPathForFile(file).trim() : '';
        const isWorkspaceFile = Boolean(
          !isImage &&
            localPath &&
            effectiveWorkspaceRoot &&
            tryNormalizeWorkspaceRelativePath(effectiveWorkspaceRoot, localPath),
        );
        const ext = file.name.includes('.')
          ? file.name.slice(file.name.lastIndexOf('.') + 1).toUpperCase()
          : undefined;
        nextItems.push({
          id: `ext-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          kind: isImage ? 'image' : 'file',
          name: file.name,
          sizeLabel: formatAttachmentBytes(file.size),
          metaLabel: isImage ? ext || 'IMG' : ext || 'FILE',
          previewUrl,
          ...(localPath ? { localPath } : {}),
          ...(isWorkspaceFile ? { isWorkspaceFile: true } : {}),
          file,
        });
      }

      updateDraft(draftKey, { files: [...readDraft(draftKey).files, ...nextItems] });
      if (warningImageCount > 0) {
        if (composerImageSupport.status === 'provider_unsupported') {
          pushToast(
            t('submit.unsupportedImageToast', { provider: activeProvider.displayName }),
            'warning',
          );
        } else if (composerImageSupport.status === 'model_unsupported') {
          pushToast(
            t('submit.unsupportedModelImageToast', {
              model: composerImageSupport.modelLabel || t('input.currentModelFallback'),
            }),
            'warning',
          );
        }
      }
    },
    [
      draftKey,
      composerImageSupport.modelLabel,
      composerImageSupport.status,
      activeProvider.displayName,
      effectiveWorkspaceRoot,
      pushToast,
      t,
    ],
  );

  const handleRemoveExternalFile = React.useCallback((attachmentId: string) => {
    if (!mountedRef.current) return;
    updateDraft(draftKey, { files: readDraft(draftKey).files.filter((item) => item.id !== attachmentId) });
  }, [draftKey]);

  const handleRestoreExternalFile = React.useCallback(
    (attachment: ExternalAttachmentItem, index: number) => {
      if (!mountedRef.current) return;
      const cur = readDraft(draftKey).files;
      if (cur.some((item) => item.id === attachment.id)) return;
      const next = [...cur];
      const clampedIdx = Math.max(0, Math.min(index, next.length));
      next.splice(clampedIdx, 0, ensureLiveAttachmentPreviewUrl(attachment));
      updateDraft(draftKey, { files: next });
    },
    [draftKey],
  );

  const handleClearExternalFiles = React.useCallback(() => {
    updateDraft(draftKey, { files: [] });
  }, [draftKey]);

  const handleClearDraft = React.useCallback(() => {
    setDraftWithSync('');
    handleClearExternalFiles();
    useWorkspaceStore.getState().clearComposerQuotes(effectiveSessionId ?? '');
    closePopovers();
  }, [closePopovers, effectiveSessionId, handleClearExternalFiles, setDraftWithSync]);

  const {
    runningMode,
    steerSupported,
    isLocalQueueMode,
    canSendRunning,
    interrupting,
    sendingCommand,
    submittingQuickShell,
    handleInterrupt,
    handleSubmit,
    submitQuickShell,
  } = useComposerSubmit({
    draftMarkup,
    setDraftWithSync,
    effectiveSessionId,
    targetNodeId: effectiveTargetNodeId || undefined,
    effectiveWorkspaceRoot,
    fallbackWorkspaceRoot: mentionWorkspaceTargets[0]?.root ?? '',
    effectiveHarnessKind,
    effectiveProviderId: activeProvider.providerId,
    effectiveAccountId: activeAccountId,
    selectedModelProvider: selectedDraftMeta.modelProvider,
    selectedModelId: selectedDraftMeta.modelId,
    includeModelOverrideInTurn: hasExplicitSessionModelOverride,
    pendingModelSwitch: modelSwitch && modelSwitch.sessionId === effectiveSessionId
      ? modelSwitch.confirmation : undefined,
    modelUnavailable,
    selectedHarnessOptions: selectedDraftMeta.harnessOptions,
    selectedSkillNames: draftSkillNames,
    availableSkillNames: workspaceSkills.map((item) => item.name).filter(Boolean),
    isTurnRunning: isMainTurnRunning,
    capabilitySummary,
    activeHarness: activeHarnessInfo,
    closePopovers,
    externalFiles,
    isDraftCurrent: () => mountedRef.current && readDraft(draftKey) === snapshot,
    onClearExternalFiles: () => consumeDraft(draftKey, snapshot),
    onConsumeSubmittedDraft: () => consumeDraft(draftKey, snapshot),
    onOptimisticConsumeDraft: () => {
      consumeDraft(draftKey, snapshot, { keepPreviewUrls: true });
      if (controlledDraftMarkup !== undefined) {
        onDraftMarkupChange?.('');
      }
      if (mountedRef.current) {
        setInternalSyncVersion((v) => v + 1);
        editorRef.current?.clear();
      }
    },
    onFinalizeSubmittedDraft: (submittedFiles) => {
      releaseDraftFilesPreviewUrls(draftKey, submittedFiles);
    },
    onRestoreSubmittedDraft: (backup) => {
      const restored = restoreDraftIfEmpty(draftKey, backup);
      if (restored && activeSessionIdRef.current === (effectiveSessionId ?? null)) {
        if (controlledDraftMarkup !== undefined) {
          onDraftMarkupChange?.(backup.markup);
        }
        if (mountedRef.current) {
          setInternalSyncVersion((v) => v + 1);
        }
      }
      return restored;
    },
    supportsMultimodalImage: activeProvider.capabilities.supportsMultimodalImage,
    isLocalDaemon,
    onClearDraft: handleClearDraft,
    onSubmitDraft,
    onLocalQueueEnqueue,
    hasLocalQueue,
  hasPendingAskQuestion,
    onAuthRequired,
  });

  const handleSubmitWithDraftReset = React.useCallback((intent?: 'alternate') => {
    if (hasPendingContinuation) {
      const handled = continuationDockRef.current?.submitFromComposer();
      if (!handled) {
        continuationDockRef.current?.focusPrimaryControl();
      }
      return;
    }
    void handleSubmit(intent).then((outcome) => {
      if (outcome === 'sent' && !effectiveSessionId) {
        setDraftSkillNames([]);
      }
    });
  }, [effectiveSessionId, handleSubmit, hasPendingContinuation]);

  const handleSelectMention = React.useCallback(
    (candidate: MentionCandidate__Output, meta?: { readonly mountAlias?: string }) => {
      const normalizedPath = candidate.path.replace(/\\/g, '/').replace(/^\/+/, '');
      const resolvedAlias =
        sessionMounts.length >= 2
          ? (meta?.mountAlias || activeSessionMount?.mountAlias || '')
          : '';
      const mentionPath =
        resolvedAlias && !normalizedPath.startsWith(`${resolvedAlias}/`)
          ? `${resolvedAlias}/${normalizedPath}`
          : candidate.path;
      const isDir =
        candidate.kind === 'dir' ||
        candidate.kind === 'directory' ||
        /[\\/]$/.test(mentionPath);
      const isImage = !isDir && IMAGE_MIME_OR_EXT.test(mentionPath);
      const targetKey =
        candidate.kind === 'session'
          ? mentionPath.startsWith('session:')
            ? mentionPath
            : `session:${mentionPath}`
          : isDir
            ? `folder:${mentionPath}`
            : isImage
              ? `img:${mentionPath}`
              : `file:${mentionPath}`;

      editorRef.current?.insertChipAtCaret(
        {
          targetKey,
          displayName: candidate.label || mentionPath.replace(/[\\/]+$/, '').split('/').pop() || mentionPath,
        },
        caretTrigger?.kind === 'mention' ? caretTrigger : null,
      );
      closePopovers();
    },
    [activeSessionMount?.mountAlias, caretTrigger, closePopovers, sessionMounts.length],
  );

  const handleSelectMentionSession = React.useCallback(
    (session: { readonly sessionId: string; readonly title: string }) => {
      editorRef.current?.insertChipAtCaret(
        {
          targetKey: `session:${session.sessionId}`,
          displayName: session.title,
        },
        caretTrigger?.kind === 'mention' ? caretTrigger : null,
      );
      closePopovers();
    },
    [caretTrigger, closePopovers],
  );

  const handleSelectPluginMention = React.useCallback(
    (item: PluginMentionItem) => {
      const meta = {
        tone: item.tone,
        leadingIcon: item.leadingIcon,
        leadingIconTone: item.leadingIconTone,
        badgeText: item.badgeText,
      };
      chipLabelCacheRef.current.set(item.key, meta);
      editorRef.current?.insertChipAtCaret(
        {
          targetKey: item.key,
          displayName: item.label,
          pluginMeta: meta,
        },
        caretTrigger?.kind === 'hash' ? caretTrigger : null,
      );
      closePopovers();
    },
    [caretTrigger, closePopovers],
  );

  // 协议级扩展 `#` 引用（context.mention@v1）：清除 `#query` 触发文本并入队 resolving 占位卡片，
  // 异步解析完成后展示可见预览，预览与最终上下文严格分离且按会话与节点隔离，绝不静默注入隐藏上下文或串会话。
  const handleSelectHashPluginCandidate = React.useCallback(
    (candidate: PluginMentionCandidateDto) => {
      const token = candidate.insertToken || `plugin:${candidate.pluginId}:${candidate.id}`;
      const targetSessionId = effectiveSessionId ?? '';
      const expectedNodeKey =
        useConnectionStore.getState().activeNodeId ||
        useConnectionStore.getState().connection.endpointAddress ||
        'default';

      if (caretTrigger?.kind === 'hash') {
        editorRef.current?.insertTextAtCaret('', caretTrigger);
      }

      const derivedOpenViewId = derivePluginMentionOpenViewId(candidate.id);
      const quoteId = enqueueComposerQuote({
        kind: 'plugin_mention',
        pluginId: candidate.pluginId,
        pluginDisplayName: candidate.pluginDisplayName || candidate.pluginId,
        mentionId: candidate.id,
        insertToken: token,
        sourceSessionId: targetSessionId,
        label: candidate.label || candidate.id,
        title: candidate.label || candidate.id,
        previewMarkdown: '',
        resolvedContext: '',
        status: 'resolving',
        filePath: token,
        ...(candidate.icon ? { icon: candidate.icon } : {}),
        ...(derivedOpenViewId ? { openViewId: derivedOpenViewId } : {}),
      });
      closePopovers();

      void resolvePluginMention({
        pluginId: candidate.pluginId,
        workspaceRoot: pluginContextWorkspaceRoot,
        projectId: matchedSessionProjectId ?? '',
        sessionId: targetSessionId,
        mentionId: candidate.id,
        insertToken: candidate.insertToken,
      })
        .then((res) => {
          const currentNodeKey =
            useConnectionStore.getState().activeNodeId ||
            useConnectionStore.getState().connection.endpointAddress ||
            'default';
          if (currentNodeKey !== expectedNodeKey) {
            return;
          }
          if (!res || !res.ok) {
            const errMsg = res?.errorMessage || t('submit.resolvePluginMentionFailed');
            updateComposerQuote(quoteId, { status: 'failed', errorMessage: errMsg });
            pushToast(errMsg, 'warning');
            return;
          }
          updateComposerQuote(quoteId, {
            title: res.title || candidate.label || candidate.id,
            previewMarkdown: res.previewMarkdown || res.resolvedContext || '',
            resolvedContext: res.resolvedContext || res.previewMarkdown || '',
            status: 'ready',
          });
        })
        .catch((err) => {
          const currentNodeKey =
            useConnectionStore.getState().activeNodeId ||
            useConnectionStore.getState().connection.endpointAddress ||
            'default';
          if (currentNodeKey !== expectedNodeKey) {
            return;
          }
          const errMsg = err instanceof Error ? err.message : t('submit.resolvePluginMentionError');
          updateComposerQuote(quoteId, { status: 'failed', errorMessage: errMsg });
          pushToast(errMsg, 'warning');
        });
    },
    [
      caretTrigger,
      closePopovers,
      effectiveSessionId,
      enqueueComposerQuote,
      matchedSessionProjectId,
      pluginContextWorkspaceRoot,
      pushToast,
      resolvePluginMention,
      updateComposerQuote,
    ],
  );

  // 消费插件动作或斜杠命令注入的待填入引用文本（严格校验发起会话匹配，切会话绝不串写，BUG 0174）。
  React.useEffect(() => {
    if (!pendingPluginComposeQuote) return;
    if (!editorRef.current) return;
    const expectedSessionId = (effectiveSessionId ?? '').trim();
    if (pendingPluginComposeQuote.sessionId !== expectedSessionId) return;
    const text = pendingPluginComposeQuote.text;
    editorRef.current.insertTextAtCaret(text);
    editorRef.current.focus();
    setPendingPluginComposeQuote(null);
  }, [effectiveSessionId, pendingPluginComposeQuote, setPendingPluginComposeQuote]);

  const handleCompactContext = React.useCallback(() => {
    if (!effectiveSessionId || sendingCommand) return;
    void sendCommand(
      {
        sessionId: effectiveSessionId,
        slashCommand: {
          name: 'compact',
          args: [],
          rawInput: '/compact',
        },
      },
      effectiveTargetNodeId ? { nodeId: effectiveTargetNodeId } : undefined,
    ).catch((err) => {
      pushToast(err instanceof Error ? err.message : t('submit.compactFailed'), 'error');
    });
  }, [effectiveSessionId, effectiveTargetNodeId, pushToast, sendCommand, sendingCommand, t]);

  const handleSelectSlash = React.useCallback(
    (command: SlashCommandEntry) => {
      if (!command.available) return;
      const replaceTarget = caretTrigger?.kind === 'slash' ? caretTrigger : null;
      closePopovers();

      if (command.name === 'clear-draft') {
        handleClearDraft();
        pushToast(t('submit.draftCleared'));
        return;
      }

      if (command.name === 'compact' && effectiveSessionId && !draftMarkup.trim().replace(/^\/[^\s]*/, '')) {
        editorRef.current?.insertTextAtCaret('', replaceTarget);
        handleCompactContext();
        return;
      }

      // Skill 条目以三段式原子行内 Label 芯片插入输入框（而非纯文本 `/skill` 指令），提交时再无损还原为权威斜杠串。
      if (command.sourceGroup === 'skill') {
        const targetKey = buildSkillRefTargetKey(command.name);
        const { skillName } = parseSkillRefTargetKey(targetKey);
        if (targetKey && skillName) {
          editorRef.current?.insertChipAtCaret(
            {
              targetKey,
              displayName: skillName,
            },
            replaceTarget,
          );
          return;
        }
      }

      editorRef.current?.insertTextAtCaret(`/${command.name} `, replaceTarget);
    },
    [
      caretTrigger,
      closePopovers,
      draftMarkup,
      effectiveSessionId,
      handleClearDraft,
      handleCompactContext,
      pushToast,
    ],
  );

  const handleTriggerShortcut = React.useCallback(
    (kind: 'mention' | 'hash' | 'slash') => {
      const symbol = kind === 'mention' ? '@' : kind === 'hash' ? '#' : '/';
      editorRef.current?.insertTextAtCaret(symbol);
      setManualPopover(kind);
    },
    [],
  );

  const handleTriggerKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>): boolean => {
      if (mentionOpen && mentionPopoverRef.current?.handleKeyDown(event)) {
        return true;
      }
      if (hashOpen && hashPopoverRef.current?.handleKeyDown(event)) {
        return true;
      }
      if (slashOpen && slashPopoverRef.current?.handleKeyDown(event)) {
        return true;
      }
      return false;
    },
    [hashOpen, mentionOpen, slashOpen],
  );

  const handleSelectProvider = React.useCallback(
    (nextProvider: NamedProviderEntry) => {
      setLocalProviderId(nextProvider.providerId);
      onProviderChange?.(nextProvider);
      onHarnessChange?.(nextProvider.harnessKind);
      if (nextProvider.usesCoreModelCatalog && connectionStatus === 'connected') {
        void refreshConfigSummary(effectiveTargetNodeId || undefined).catch(() => {});
      }
      triggerProviderWarmup(nextProvider, false);
    },
    [
      connectionStatus,
      effectiveTargetNodeId,
      onHarnessChange,
      onProviderChange,
      refreshConfigSummary,
      triggerProviderWarmup,
    ],
  );

  const resolveChipMeta = React.useCallback(
    (targetKey: string, customLabel?: string) =>
      resolveInlineChipPresentation(
        targetKey,
        customLabel,
        chipLabelCacheRef.current.get(targetKey),
      ),
    [],
  );

  const handleChipClick = React.useCallback(
    (targetKey: string) => {
      if (targetKey.startsWith('folder:')) {
        openRightSideForFolder(targetKey.slice(7));
      } else if (targetKey.startsWith('dir:')) {
        openRightSideForFolder(targetKey.slice(4));
      } else if (targetKey.startsWith('img:') || targetKey.startsWith('image:')) {
        const imgPath = targetKey.startsWith('img:') ? targetKey.slice(4) : targetKey.slice(6);
        const name = imgPath.split(/[\\/]/).pop() || imgPath;
        openMediaLightbox([
          {
            id: `chip-img:${imgPath}`,
            kind: 'image',
            name,
            localPath: imgPath,
            workspaceRoot: effectiveWorkspaceRoot || undefined,
          },
        ]);
      } else if (targetKey.startsWith('file:') || targetKey.startsWith('diff:')) {
        const rawPath = targetKey.slice(5);
        if (targetKey.startsWith('file:') && isImageFilePath(rawPath)) {
          const name = rawPath.split(/[\\/]/).pop() || rawPath;
          openMediaLightbox([
            {
              id: `chip-img:${rawPath}`,
              kind: 'image',
              name,
              localPath: rawPath,
              workspaceRoot: effectiveWorkspaceRoot || undefined,
            },
          ]);
        } else {
          openRightSideForFile(rawPath);
        }
      } else if (targetKey.startsWith('shell:')) {
        const taskId = targetKey.slice(6).trim();
        if (taskId) {
          emitJumpToQuickShellTask(taskId);
        }
      } else if (targetKey.startsWith('skill:')) {
        const info = resolveSkillChipInfo(
          targetKey,
          workspaceSkills,
          effectiveRemoteSlashCommands,
          viewAvailableCommands,
        );
        if (info.path) {
          openRightSideForFile(info.path);
        }
      } else if (/^https?:\/\//i.test(targetKey)) {
        const pluginState = usePluginStore.getState();
        const rules = buildPluginLinkRulesFromPlugins(
          pluginState.plugins,
          pluginState.pluginsEnabled,
        );
        const ruleMatch = matchPluginLinkRules(targetKey, rules);
        if (ruleMatch) {
          const parsedGh = parseGitHubEntityUrlWithAnchor(targetKey);
          const opened = useUiStore.getState().openPluginInPane(0, ruleMatch.pluginId, {
            ...(parsedGh?.openViewId ? { viewId: parsedGh.openViewId } : {}),
            openSheet: true,
            canonicalUrl: targetKey,
          });
          if (opened) {
            if (parsedGh?.anchor) {
              scheduleSduiThreadJump({
                viewId: parsedGh.openViewId,
                anchorId: parsedGh.anchor.anchorId,
                rawFragment: parsedGh.anchor.rawFragment,
                kind: parsedGh.anchor.kind,
                ...(parsedGh.anchor.numericId ? { numericId: parsedGh.anchor.numericId } : {}),
              });
            }
            return;
          }
        }
        useBrowserStore.getState().openUrlInRightBrowser(targetKey);
      }
    },
    [
      effectiveRemoteSlashCommands,
      effectiveWorkspaceRoot,
      openRightSideForFile,
      openRightSideForFolder,
      viewAvailableCommands,
      workspaceSkills,
    ],
  );

  const isDisconnected = connectionStatus !== 'connected' && !onSubmitDraft;
  const isNodeUnavailable = isDisconnected || nodeReconnecting;
  const composerDropZoneId = `composer-drop-zone-${dropZoneId}`;
  const { isDraggingAny: isLabelDragReady, isHovered: isLabelDropHovered } = useLabelDropZone({
    id: composerDropZoneId,
    kind: 'composer',
    priority: 0,
    elementRef: floatingCardRef,
    disabled: isDisconnected || isContinuationSending || externalSubmitting || nodeReconnecting,
    accepts: (payload, source) => {
      if (source?.discard?.originContainerId === composerDropZoneId) {
        return false;
      }
      return !payload.browserTab || /^https?:\/\//i.test(payload.targetKey);
    },
    onDrop: (payload, point) => {
      if (payload.terminalTask) {
        const { taskId, title, snippet, totalLines, isSchedule } = payload.terminalTask;
        const cleanSnippet = (snippet ?? '').trim();
        const text = cleanSnippet || title;
        const lineCount = text.split('\n').length;
        const endLine = Math.max(1, totalLines ?? lineCount);
        const startLine = Math.max(1, endLine - lineCount + 1);
        const targetSessionId = effectiveSessionId ?? '';
        const filePath = isSchedule ? `schedule://${taskId}` : `terminal://${taskId}`;
        const quoteId = useWorkspaceStore.getState().enqueueComposerQuote({
          filePath,
          startLine,
          endLine,
          snippet: text,
          label: title,
          kind: 'code',
          sourceSessionId: targetSessionId,
        });
        if (!cleanSnippet && !isSchedule) {
          void useTerminalStore
            .getState()
            .loadTaskHistory(taskId)
            .then((history) => {
              if (!history?.chunks?.length) return;
              const decoder = new TextDecoder('utf-8');
              const raw = history.chunks.map((c) => decoder.decode(c.data, { stream: true })).join('') + decoder.decode();
              // eslint-disable-next-line no-control-regex
              const stripped = raw.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r\n?/g, '\n');
              const lines = stripped.split('\n').filter((line, idx, arr) => idx < arr.length - 1 || line.length > 0);
              const tail = lines.slice(-40).join('\n').trim();
              if (!tail) return;
              const end = Math.max(1, lines.length);
              const start = Math.max(1, end - tail.split('\n').length + 1);
              useWorkspaceStore.getState().updateComposerQuote(quoteId, {
                snippet: tail,
                startLine: start,
                endLine: end,
              });
            })
            .catch(() => {});
        }
        useUiStore.getState().pushToast(
          payload.terminalTask.quotedToast || title,
          'info',
        );
        return true;
      }
      if (!editorRef.current) return false;
      if (payload.pluginMeta) {
        chipLabelCacheRef.current.set(payload.targetKey, payload.pluginMeta);
      }
      if (payload.gitBatch && payload.gitBatch.paths.length > 1) {
        for (const itemPath of payload.gitBatch.paths) {
          const qualified = payload.mountAlias ? `${payload.mountAlias}/${itemPath}` : itemPath;
          const baseName = itemPath.split('/').at(-1) ?? itemPath;
          editorRef.current.insertChipAtPoint(
            {
              targetKey: `diff:${qualified}`,
              displayName: baseName,
            },
            point.x,
            point.y,
          );
        }
        return true;
      }
      editorRef.current.insertChipAtPoint(payload, point.x, point.y);
      return true;
    },
  });
  const visibleComposerQuotes = React.useMemo(
    () => filterComposerQuotesForSession(composerQuotes, effectiveSessionId),
    [composerQuotes, effectiveSessionId],
  );
  const hasResolvingPluginMention = visibleComposerQuotes.some(
    (q) => q.kind === 'plugin_mention' && q.status === 'resolving',
  );
  const hasContent =
    Boolean(markupToPlainPrompt(draftMarkup).trim()) ||
    externalFiles.length > 0 ||
    visibleComposerQuotes.some(
      (q) =>
        q.kind === 'code' ||
        q.kind === 'browser_annotation' ||
        (q.kind === 'plugin_mention' && q.status === 'ready') ||
        isReviewCommentsQuote(q),
    );
  const isBusySubmitting = sendingCommand || externalSubmitting || submittingQuickShell;
  const isStartupLocked = externalSubmitting;
  const isEditorDisabled = isDisconnected || isContinuationSending || isStartupLocked;
  const isEditorDisabledRef = React.useRef(isEditorDisabled);
  isEditorDisabledRef.current = isEditorDisabled;

  // 快捷终端（! / ！）多仓工作目录候选清单与统一准入门禁（design/0104 · P0-14）。
  const quickShellCwdOptions = React.useMemo<readonly QuickShellCwdOption[]>(() => {
    const out: QuickShellCwdOption[] = [];
    const seen = new Set<string>();
    const pushOption = (opt: QuickShellCwdOption) => {
      const cleanPath = opt.path.trim();
      if (!cleanPath || seen.has(cleanPath)) return;
      seen.add(cleanPath);
      out.push(opt);
    };

    for (const target of mentionWorkspaceTargets) {
      const cleanRoot = target.root.trim();
      if (!cleanRoot) continue;
      const baseLabel =
        target.mountAlias?.trim() ||
        cleanRoot.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ||
        cleanRoot;
      pushOption({
        id: target.mountId || cleanRoot,
        label: baseLabel,
        path: cleanRoot,
        workspaceRoot: cleanRoot,
      });
    }

    if (out.length === 0 && effectiveWorkspaceRoot) {
      const baseLabel =
        effectiveWorkspaceRoot.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ||
        effectiveWorkspaceRoot;
      pushOption({
        id: effectiveWorkspaceRoot,
        label: baseLabel,
        path: effectiveWorkspaceRoot,
        workspaceRoot: effectiveWorkspaceRoot,
      });
    }

    if (out.length === 0 && nodeHomeDir) {
      pushOption({
        id: '__home__',
        label: '~',
        path: nodeHomeDir,
        workspaceRoot: nodeHomeDir,
        isHome: true,
      });
    }

    return out;
  }, [effectiveWorkspaceRoot, mentionWorkspaceTargets, nodeHomeDir]);

  const [selectedQuickShellCwdId, setSelectedQuickShellCwdId] = React.useState<string>('');
  const activeQuickShellCwd = React.useMemo<QuickShellCwdOption | null>(
    () =>
      quickShellCwdOptions.find((opt) => opt.id === selectedQuickShellCwdId) ??
      quickShellCwdOptions[0] ??
      null,
    [quickShellCwdOptions, selectedQuickShellCwdId],
  );

  const isSessionWritableForQuickShell =
    resolvedMode === 'welcome'
      ? quickShellCwdOptions.length > 0
      : Boolean(
          effectiveSessionId &&
            !(sessionSummary?.archivedUnixMs && Number(sessionSummary.archivedUnixMs) !== 0) &&
            sessionSummary?.controlMode !== 'SESSION_CONTROL_MODE_AI_MANAGED',
        );

  const canEnterQuickShell = Boolean(
    supportsQuickShell &&
      !isDisconnected &&
      !nodeReconnecting &&
      !isStartupLocked &&
      !isContinuationSending &&
      isSessionWritableForQuickShell &&
      !continuationDockProps &&
      !hasPendingContinuation &&
      externalFiles.length === 0 &&
      visibleComposerQuotes.length === 0,
  );

  const [composerMode, setComposerMode] = React.useState<'chat' | 'quick-shell'>('chat');
  const composerModeRef = React.useRef(composerMode);
  composerModeRef.current = composerMode;
  const [quickShellCommand, setQuickShellCommandState] = React.useState<string>(() =>
    getQuickShellDraft(draftKey),
  );
  const [quickShellAutoContinue, setQuickShellAutoContinueState] = React.useState<boolean>(() =>
    getQuickShellAutoContinue(draftKey),
  );
  const [quickShellHistoryVersion, setQuickShellHistoryVersion] = React.useState(0);
  const quickShellHistory = React.useMemo(
    () => getQuickShellHistory(draftKey),
    [draftKey, quickShellHistoryVersion],
  );

  const pendingShellRefInsertRef = React.useRef<{
    readonly targetKey: string;
    readonly displayName: string;
  } | null>(null);
  const [pendingShellRefTick, setPendingShellRefTick] = React.useState(0);

  const [hoveredShellChip, setHoveredShellChip] = React.useState<{
    readonly taskId: string;
    readonly displayName: string;
    readonly element: HTMLElement;
  } | null>(null);
  const [hoveredSkillChip, setHoveredSkillChip] = React.useState<{
    readonly targetKey: string;
    readonly displayName: string;
    readonly element: HTMLElement;
  } | null>(null);
  const shellHoverCloseTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearShellHoverCloseTimer = React.useCallback(() => {
    if (shellHoverCloseTimerRef.current !== null) {
      clearTimeout(shellHoverCloseTimerRef.current);
      shellHoverCloseTimerRef.current = null;
    }
  }, []);

  React.useEffect(() => () => clearShellHoverCloseTimer(), [clearShellHoverCloseTimer]);

  React.useEffect(() => {
    if (!hoveredShellChip && !hoveredSkillChip) return;
    useUiStore.getState().setPopoverOpen(true);
    return () => {
      useUiStore.getState().setPopoverOpen(false);
    };
  }, [hoveredShellChip, hoveredSkillChip]);

  const handleChipHoverChange = React.useCallback(
    (
      hovered: {
        readonly targetKey: string;
        readonly displayName: string;
        readonly element: HTMLElement;
      } | null,
    ) => {
      clearShellHoverCloseTimer();
      if (hovered && hovered.targetKey.startsWith('shell:')) {
        const taskId = hovered.targetKey.slice(6).trim();
        if (taskId) {
          setHoveredSkillChip(null);
          setHoveredShellChip({
            taskId,
            displayName: hovered.displayName,
            element: hovered.element,
          });
          return;
        }
      }
      if (hovered && hovered.targetKey.startsWith('skill:')) {
        setHoveredShellChip(null);
        setHoveredSkillChip({
          targetKey: hovered.targetKey,
          displayName: hovered.displayName,
          element: hovered.element,
        });
        return;
      }
      shellHoverCloseTimerRef.current = setTimeout(() => {
        shellHoverCloseTimerRef.current = null;
        setHoveredShellChip(null);
        setHoveredSkillChip(null);
      }, 180);
    },
    [clearShellHoverCloseTimer],
  );

  // 当准入门禁不再满足（如断连、归档、进入续接确认坞）时，自动安全退回对话态。
  React.useEffect(() => {
    if (composerMode === 'quick-shell' && !canEnterQuickShell) {
      setComposerMode('chat');
    }
  }, [canEnterQuickShell, composerMode]);

  const handleEnterQuickShellMode = React.useCallback(() => {
    if (!canEnterQuickShell) return;
    closePopovers();
    clearShellHoverCloseTimer();
    setHoveredShellChip(null);
    setComposerMode('quick-shell');
  }, [canEnterQuickShell, clearShellHoverCloseTimer, closePopovers]);

  const handleExitQuickShellMode = React.useCallback(() => {
    setComposerMode('chat');
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        editorRef.current?.focus();
      });
    } else {
      editorRef.current?.focus();
    }
  }, []);

  const handleQuickShellCommandChange = React.useCallback(
    (nextCommand: string) => {
      // P0-14：仅写内存 Map，严禁触发 updateDraft / upsertComposerDraft 落盘 session_drafts。
      setQuickShellDraft(draftKey, nextCommand);
      setQuickShellCommandState(nextCommand);
    },
    [draftKey],
  );

  const handleToggleQuickShellAutoContinue = React.useCallback(() => {
    setQuickShellAutoContinueState((prev) => {
      const next = !prev;
      setQuickShellAutoContinue(draftKey, next);
      return next;
    });
  }, [draftKey]);

  const handleSubmitQuickShellCommand = React.useCallback(
    (rawCommand: string) => {
      const trimmed = rawCommand.trim();
      if (!trimmed) return;
      const cwd = activeQuickShellCwd;
      void submitQuickShell({
        command: trimmed,
        ...(cwd?.path ? { workingDir: cwd.path } : {}),
        ...(cwd?.workspaceRoot ? { workspaceRoot: cwd.workspaceRoot } : {}),
        autoContinueAi: quickShellAutoContinue,
      }).then((outcome) => {
        if (outcome === 'sent') {
          pushQuickShellHistory(draftKey, trimmed);
          setQuickShellHistoryVersion((v) => v + 1);
          clearQuickShellDraft(draftKey);
          setQuickShellCommandState('');
          setComposerMode('chat');
          if (!effectiveSessionId && quickShellAutoContinue) {
            setDraftSkillNames([]);
          }
        }
      });
    },
    [
      activeQuickShellCwd,
      draftKey,
      effectiveSessionId,
      quickShellAutoContinue,
      setDraftSkillNames,
      submitQuickShell,
    ],
  );

  // 订阅快捷终端抽屉/卡片/右侧终端发起的「附带说明追问」芯片插入请求（design/0104）。
  React.useEffect(() => {
    return subscribeInsertShellRef((payload) => {
      const taskId = payload.taskId.trim();
      if (!taskId) return;
      const targetSid = payload.sessionId.trim();
      const currentSid = (effectiveSessionId ?? '').trim();
      if (targetSid && targetSid !== currentSid) return;
      const label = payload.label.trim() || t('quickShell.shellRefChipLabel');
      const chipPayload = {
        targetKey: `shell:${taskId}`,
        displayName: label,
      };
      if (composerModeRef.current === 'chat' && editorRef.current && !isEditorDisabledRef.current) {
        editorRef.current.insertChipAtCaret(chipPayload);
        editorRef.current.focus();
        return;
      }
      pendingShellRefInsertRef.current = chipPayload;
      setPendingShellRefTick((v) => v + 1);
      setComposerMode('chat');
    });
  }, [effectiveSessionId, t]);

  React.useLayoutEffect(() => {
    if (composerMode !== 'chat' || !pendingShellRefInsertRef.current) return;
    if (!editorRef.current || isEditorDisabledRef.current) return;
    const pending = pendingShellRefInsertRef.current;
    pendingShellRefInsertRef.current = null;
    editorRef.current.insertChipAtCaret(pending);
    editorRef.current.focus();
  }, [composerMode, pendingShellRefTick]);

  // 注册当前草稿槽位的实时光标插入器，供右侧文件树/预览/产物卡等 `@引用` 直插行内芯片至光标之后（BUG 0174 纠偏）。
  React.useLayoutEffect(() => {
    return registerActiveInlineChipInserter(draftKey, (payload) => {
      if (!editorRef.current || isEditorDisabledRef.current) {
        return 'blocked';
      }
      editorRef.current.insertChipAtCaret(payload);
      return 'inserted';
    });
  }, [draftKey]);
  const prevStartupLockedRef = React.useRef(isStartupLocked);
  React.useEffect(() => {
    if (prevStartupLockedRef.current === isStartupLocked) return;
    prevStartupLockedRef.current = isStartupLocked;
    if (isStartupLocked) {
      if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
        if (floatingCardRef.current?.contains(document.activeElement)) {
          document.activeElement.blur();
        }
      }
    }
  }, [isStartupLocked]);
  const selectionWarning = useProjectStore((s) => effectiveSessionId ? null : s.draftSelectionWarning);
  const submitDisabled =
    Boolean(selectionWarning) ||
    !hasContent ||
    hasResolvingPluginMention ||
    isBusySubmitting ||
    isNodeUnavailable ||
    !canSendRunning;

  const hasDaemonFollowUp = Boolean((sessionCaps ?? sessionSummary?.harnessCapabilities)?.daemonFollowUp);
  const computedPlaceholder =
    placeholder ??
    (resolvedMode === 'welcome'
      ? t('input.welcomePlaceholder')
      : isMainTurnRunning
        ? runningMode === 'steer'
          ? !isLocalQueueMode && hasDaemonFollowUp
            ? t('input.steerPlaceholder')
            : t('input.steerFallbackPlaceholder')
          : !isLocalQueueMode && hasDaemonFollowUp
            ? t('input.followUpPlaceholder')
            : t('input.followUpFallbackPlaceholder')
        : t('input.chatPlaceholder'));

  const showGhostSuggestion = Boolean(
    resolvedMode === 'chat' &&
      promptSuggestion?.text &&
      !isImeComposing &&
      !draftMarkup &&
      !hasContent &&
      externalFiles.length === 0 &&
      visibleComposerQuotes.length === 0 &&
      !isEditorDisabled &&
      !isStartupLocked &&
      !isTurnRunning &&
      !hasPendingContinuation &&
      !anyTriggerPopoverOpen,
  );
  const ghostSuggestionPreview = React.useMemo(
    () => (showGhostSuggestion && promptSuggestion ? formatGhostSuggestionPreview(promptSuggestion.text) : ''),
    [promptSuggestion, showGhostSuggestion],
  );
  const handleAcceptPromptSuggestion = React.useCallback((): boolean => {
    if (!showGhostSuggestion || !promptSuggestion?.text) {
      return false;
    }
    if (editorRef.current) {
      editorRef.current.applyTextAndFocusEnd(promptSuggestion.text);
    } else {
      setDraftWithSync(promptSuggestion.text);
    }
    return true;
  }, [promptSuggestion, setDraftWithSync, showGhostSuggestion]);

  const canSwitchProvider = resolvedMode === 'welcome' && providerCatalog.length > 0;
  const { maxWidthStyle: composerMaxWidthStyle } = useChatStageWidth();

  const continuationDockedRimConfig = React.useMemo<ComposerDockedRimConfig | null>(() => {
    if (!continuationDockProps) return null;
    const tone: ComposerDockedRimConfig['tone'] =
      continuationDockProps.phase === 'reconcile_required'
        ? 'amber'
        : Boolean(continuationDockProps.errorText) &&
            continuationDockProps.phase !== 'waiting_idle' &&
            !isContinuationSending
          ? 'destructive'
          : 'default';

    return {
      key: 'continuation-rim',
      priority: DOCKED_RIM_PRIORITY.CONTINUATION,
      presentation: 'floating-glass',
      tone,
      role: 'region',
      ariaLabel: t('submit.continuationRegionAriaLabel', {
        target: continuationDockProps.targetChannelLabel,
      }),
      dataSlot: 'continuation-rim-dock',
      content: (
        <ContinuationConfirmDock
          ref={continuationDockRef}
          {...continuationDockProps}
          bare
          draftText={continuationDockProps.draftText ?? markupToPlainPrompt(draftMarkup)}
          hasNewAttachments={continuationDockProps.hasNewAttachments ?? externalFiles.length > 0}
          submitInterceptHint={
            continuationDockProps.submitInterceptHint ?? continuationInterceptHint
          }
          onApplyEmptyDraftSuggestion={(suggestion) => {
            setContinuationInterceptHint(null);
            if (continuationDockProps.onApplyEmptyDraftSuggestion) {
              continuationDockProps.onApplyEmptyDraftSuggestion(suggestion);
            } else {
              setDraftWithSync(suggestion);
              editorRef.current?.focus();
            }
          }}
          onSelectionChange={(nextMode) => {
            setContinuationInterceptHint(null);
            continuationDockProps.onSelectionChange?.(nextMode);
          }}
          onCancel={(info) => {
            setContinuationInterceptHint(null);
            continuationDockProps.onCancel(info);
            editorRef.current?.focus();
          }}
          onRestoreComposerFocus={() => {
            continuationDockProps.onRestoreComposerFocus?.();
            editorRef.current?.focus();
          }}
        />
      ),
    };
  }, [
    continuationDockProps,
    continuationInterceptHint,
    draftMarkup,
    externalFiles.length,
    isContinuationSending,
    setDraftWithSync,
  ]);

  // 前台可见时，将本会话相关的本地电脑控制状态、一次一确认卡片与 120 秒交还条统一收口至输入舱 DockedRim，
  // 彻底消除“顶部外部胶囊 + 输入舱重复胶囊”的双轨重复呈现。
  const effectiveComputerLease =
    computerGateEligible &&
    computerActiveLease &&
    (!effectiveSessionId ||
      !computerActiveLease.sessionId ||
      computerActiveLease.sessionId === effectiveSessionId)
      ? computerActiveLease
      : null;

  const effectiveComputerPendingConfirm = computerGateEligible
    ? selectComputerConfirmation(computerPendingConfirm, effectiveSessionId, effectiveComputerLease)
    : null;

  const effectiveComputerHandbackHint =
    computerGateEligible &&
    !effectiveComputerLease &&
    !effectiveComputerPendingConfirm &&
    computerHandbackHint &&
    (!effectiveSessionId ||
      !computerHandbackHint.sessionId ||
      computerHandbackHint.sessionId === effectiveSessionId)
      ? computerHandbackHint
      : null;

  const computerDockedRimConfig = React.useMemo<ComposerDockedRimConfig | null>(() => {
    if (!effectiveComputerPendingConfirm && !effectiveComputerLease && !effectiveComputerHandbackHint) {
      return null;
    }
    const tone: ComposerDockedRimConfig['tone'] = effectiveComputerPendingConfirm
      ? 'amber'
      : effectiveComputerLease?.state === 'unknown'
        ? 'destructive'
        : effectiveComputerHandbackHint
          ? 'amber'
          : 'default';
    const key = effectiveComputerPendingConfirm
      ? `computer-confirm:${effectiveComputerPendingConfirm.confirmId}`
      : effectiveComputerLease
        ? `computer-lease:${effectiveComputerLease.leaseId}`
        : `computer-handback:${effectiveComputerHandbackHint!.leaseId}`;

    return {
      key,
      priority: DOCKED_RIM_PRIORITY.COMPUTER_CONTROL,
      presentation: 'floating-glass',
      floatingAnchor: 'stack-top',
      compact: !effectiveComputerPendingConfirm,
      tone,
      role: 'region',
      ariaLabel: t('submit.computerRegionAriaLabel'),
      dataSlot: 'computer-use-rim-dock',
      content: (
        <ComputerUseRimContent
          activeLease={effectiveComputerLease}
          pendingConfirm={effectiveComputerPendingConfirm}
          handbackHint={effectiveComputerHandbackHint}
          onRespondConfirmation={(confirmId, decision) => {
            void useComputerStore
              .getState()
              .respondConfirmation(confirmId, decision)
              .then((res) => {
                if (!res.ok) {
                  pushToast(res.errorMessage || t('submit.computerConfirmFailed'), 'warning');
                }
              })
              .catch((err) => {
                pushToast(
                  err instanceof Error ? err.message : t('submit.computerConfirmFailed'),
                  'warning',
                );
              });
          }}
          onTakeover={(leaseId) => {
            void useComputerStore.getState().takeover(leaseId);
          }}
          onStop={(leaseId) => {
            void useComputerStore.getState().stop(leaseId);
          }}
          onConfirmHandback={(leaseId) => {
            void useComputerStore
              .getState()
              .confirmHandback(leaseId)
              .then((res) => {
                if (!res.ok) {
                  pushToast(res.errorMessage || t('submit.computerHandbackUnavailable'), 'warning');
                }
              })
              .catch((err) => {
                pushToast(
                  err instanceof Error ? err.message : t('submit.computerHandbackFailed'),
                  'warning',
                );
              });
          }}
          onDismissHandback={(leaseId) =>
            void useComputerStore.getState().dismissHandback(leaseId)
          }
        />
      ),
    };
  }, [
    effectiveComputerHandbackHint,
    effectiveComputerLease,
    effectiveComputerPendingConfirm,
    pushToast,
  ]);

  const browserDockedRimConfig = React.useMemo<ComposerDockedRimConfig | null>(() => {
    if (!activeBrowserRimTarget) {
      return null;
    }
    const tone: ComposerDockedRimConfig['tone'] =
      activeBrowserRimTarget.controlState === 'paused_by_devtools'
        ? 'destructive'
        : activeBrowserRimTarget.controlState === 'paused_by_human'
          ? 'amber'
          : 'default';
    const nativeBrowserBridge = getPlatformCapabilities().canEmbedNativeBrowser
      ? getVerdorClient().browser
      : undefined;

    return {
      key: `browser-control:${browserSessionKey}`,
      priority: DOCKED_RIM_PRIORITY.BROWSER_CONTROL,
      presentation: 'floating-glass',
      floatingAnchor: 'stack-top',
      compact: true,
      tone,
      role: 'region',
      ariaLabel: t('submit.browserRegionAriaLabel'),
      dataSlot: 'browser-use-rim-dock',
      content: (
        <BrowserUseRimContent
          target={activeBrowserRimTarget}
          onFocusTab={(paneKey, tabId) => {
            const browser = useBrowserStore.getState();
            if (browser.activeSessionId === browserSessionKey) {
              browser.selectTab(paneKey, tabId, { openSheet: true });
            }
          }}
          onAction={
            nativeBrowserBridge?.setTabControlState
              ? (surfaceKey, action) => {
                  void nativeBrowserBridge
                    .setTabControlState!(surfaceKey, action, effectiveSessionId ?? undefined)
                    .then((event) => {
                      useBrowserStore.getState().applyControlStateEvent(event);
                    })
                    .catch((err) => {
                      pushToast(
                        err instanceof Error ? err.message : t('submit.browserControlFailed'),
                        'warning',
                      );
                    });
                }
              : undefined
          }
        />
      ),
    };
  }, [activeBrowserRimTarget, browserSessionKey, effectiveSessionId, pushToast, t]);

  const modelSwitchDockedRimConfig = React.useMemo<ComposerDockedRimConfig | null>(() => {
    if (
      resolvedMode !== 'chat' ||
      !effectiveSessionId ||
      !modelSwitchRim ||
      modelSwitchRim.sessionId !== effectiveSessionId
    ) {
      return null;
    }
    return {
      key: `model-switch:${effectiveSessionId}`,
      priority: DOCKED_RIM_PRIORITY.MODEL_SWITCH,
      presentation: 'floating-glass',
      floatingAnchor: 'stack-top',
      compact: true,
      tone: modelSwitchRim.phase === 'error' ? 'destructive' : 'default',
      role: 'status',
      ariaLabel: t('modelSwitchRim.regionAriaLabel'),
      dataSlot: 'model-switch-rim-dock',
      dataAttributes: {
        'data-switch-kind': modelSwitchRim.kind,
        'data-switch-phase': modelSwitchRim.phase,
      },
      content: (
        <ModelSwitchRimContent
          state={modelSwitchRim}
          onDismiss={() => {
            clearModelSwitchRimTimer();
            activeModelRimTargetRef.current = null;
            setModelSwitchRim(null);
          }}
        />
      ),
    };
  }, [clearModelSwitchRimTimer, effectiveSessionId, modelSwitchRim, resolvedMode, t]);

  const effectiveDockedRim = React.useMemo<ComposerDockedRimInput>(() => {
    const extras: ComposerDockedRimConfig[] = [];
    if (modelSwitchDockedRimConfig) extras.push(modelSwitchDockedRimConfig);
    if (browserDockedRimConfig) extras.push(browserDockedRimConfig);
    if (computerDockedRimConfig) extras.push(computerDockedRimConfig);
    if (continuationDockedRimConfig) extras.push(continuationDockedRimConfig);
    if (extras.length === 0) {
      return dockedRim;
    }
    if (!dockedRim) {
      return extras;
    }
    return Array.isArray(dockedRim) ? [...dockedRim, ...extras] : [dockedRim, ...extras];
  }, [
    browserDockedRimConfig,
    computerDockedRimConfig,
    continuationDockedRimConfig,
    dockedRim,
    modelSwitchDockedRimConfig,
  ]);

  const composerBarRef = React.useRef<HTMLDivElement | null>(null);
  const onFloatingRimOverhangChangeRef = React.useRef(onFloatingRimOverhangChange);
  onFloatingRimOverhangChangeRef.current = onFloatingRimOverhangChange;
  const lastReportedOverhangRef = React.useRef<number | null | undefined>(undefined);
  const hasOverhangListener = Boolean(onFloatingRimOverhangChange);

  const { hasFloatingRimLayer, hasActiveFloatingGlassRim, floatingRimStructureKey } =
    React.useMemo(() => {
      const layers = resolveDockedRimLayers(effectiveDockedRim);
      const hasFloating = Boolean(floatingRimSlot || layers.floatingItems.length > 0);
      const hasGlass = Boolean(
        floatingRimSlot || isFloatingRimGlassSurfaceActive(layers.floatingItems),
      );
      const key = [
        floatingRimSlot ? 'slot:1' : 'slot:0',
        layers.floatingItems
          .map((item) => `f:${item.key}:${item.collapsed ? '1' : '0'}:${item.compact ? '1' : '0'}`)
          .join(','),
      ].join('|');
      return {
        hasFloatingRimLayer: hasFloating,
        hasActiveFloatingGlassRim: hasGlass,
        floatingRimStructureKey: key,
      };
    }, [effectiveDockedRim, floatingRimSlot]);

  React.useLayoutEffect(() => {
    if (!hasOverhangListener) return;
    let rafId: number | null = null;

    const cancelPendingMeasure = () => {
      if (rafId !== null) {
        if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
          window.cancelAnimationFrame(rafId);
        }
        rafId = null;
      }
    };

    const report = (next: number | null) => {
      if (lastReportedOverhangRef.current === next) return;
      lastReportedOverhangRef.current = next;
      onFloatingRimOverhangChangeRef.current?.(next);
    };

    if (!hasFloatingRimLayer) {
      report(0);
      return;
    }

    const barEl = composerBarRef.current;
    if (!barEl) return;

    const measureNow = () => {
      cancelPendingMeasure();
      report(measureFloatingRimOverhangPx(barEl));
    };

    // 将同一帧内的 ResizeObserver / MutationObserver 多次回调合并为单次 rAF，既保持「回到底部」按钮实时跟手，又避免同帧重复同步布局读取。
    const scheduleMeasure = () => {
      if (rafId !== null) return;
      const run = () => {
        rafId = null;
        report(measureFloatingRimOverhangPx(barEl));
      };
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        rafId = window.requestAnimationFrame(run);
      } else {
        run();
      }
    };

    measureNow();

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleMeasure) : null;
    const observedEls = new Set<Element>();

    const syncResizeTargets = () => {
      if (!resizeObserver) return;
      const nextTargets = new Set<Element>([barEl]);
      barEl
        .querySelectorAll<HTMLElement>(
          '[data-rim-presentation="floating-glass"], [data-rim-presentation="floating-glass"] > [data-rim-priority], [data-slot="composer-floating-rim-slot"]:not([data-rim-presentation]) > *',
        )
        .forEach((node) => nextTargets.add(node));

      for (const el of observedEls) {
        if (!nextTargets.has(el)) {
          resizeObserver.unobserve(el);
          observedEls.delete(el);
        }
      }
      for (const el of nextTargets) {
        if (!observedEls.has(el)) {
          resizeObserver.observe(el);
          observedEls.add(el);
        }
      }
    };

    syncResizeTargets();

    const floatingSlots = Array.from(
      barEl.querySelectorAll<HTMLElement>(
        '[data-rim-presentation="floating-glass"], [data-slot="composer-floating-rim-slot"]',
      ),
    );
    const mutationObserver =
      typeof MutationObserver !== 'undefined' && floatingSlots.length > 0
        ? new MutationObserver(() => {
            syncResizeTargets();
            scheduleMeasure();
          })
        : null;
    // 仅响应连续 Sheet 自身的 grid-template-rows 收展结束事件并走 rAF 合并测量，
    // 阻断浮层内按钮 .tx-fast Hover 冒泡导致的冗余同步布局回流。
    const handleSlotTransitionEnd = (event: TransitionEvent) => {
      if (!shouldMeasureOnFloatingRimTransitionEnd(event)) return;
      scheduleMeasure();
    };
    for (const slotEl of floatingSlots) {
      mutationObserver?.observe(slotEl, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-open', 'data-rim-sheet-collapsed'],
      });
      slotEl.addEventListener('transitionend', handleSlotTransitionEnd);
    }

    return () => {
      cancelPendingMeasure();
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      for (const slotEl of floatingSlots) {
        slotEl.removeEventListener('transitionend', handleSlotTransitionEnd);
      }
    };
  }, [floatingRimStructureKey, hasFloatingRimLayer, hasOverhangListener]);

  return (
    <div
      ref={composerBarRef}
      data-slot="composer-bar"
      data-mode={resolvedMode}
      style={style}
      className={cn(
        resolvedMode === 'chat'
          ? cn(
              'composer-fade-mask relative z-[var(--z-local-float)] shrink-0 px-6 pt-2',
              showContextStrip ? 'pb-2' : 'pb-4',
            )
          : 'relative z-[var(--z-local-float)] w-full',
        className,
      )}
    >
      <CorridorColumn
        data-slot="composer-bar-inner"
        style={composerMaxWidthStyle}
        className="relative mx-auto w-full"
      >
        {topDockSlot ? (
          <div data-slot="composer-top-dock-slot" className="mb-2.5 w-full space-y-2">
            {topDockSlot}
          </div>
        ) : null}

        <div className="relative">
          {effectiveDockedRim === undefined && workRimSlot ? (
            <div data-slot="composer-work-rim-slot" className="relative z-[1] w-full">
              {workRimSlot}
            </div>
          ) : null}

          <div className="relative">
            {/* 对话启动/进行中背后的微弱同色系呼吸光晕（仅贴合输入卡片自身，不随常驻 Rim 拉高；
                悬浮毛玻璃 Rim 激活时自动暂歇，避免高频 scale 脏区从背面穿入 blur 采样核引发 macOS 合成闪切，BUG 0087） */}
            {ambientBackgroundMode !== 'off' ? (
              <div
                aria-hidden="true"
                data-slot="composer-ambient-aura"
                data-ambient-mode={ambientBackgroundMode}
                data-active={isComposerAmbientActive ? 'true' : 'false'}
                data-glass-suspended={hasActiveFloatingGlassRim ? 'true' : undefined}
                className={cn(
                  'verdor-ambient-composer-aura pointer-events-none absolute -inset-x-6 -top-2.5 -bottom-1.5 z-0 rounded-full',
                  isWindowVisible &&
                    ambientBackgroundMode === 'dynamic' &&
                    resolvedMotionMode === 'full' &&
                    isComposerAmbientActive &&
                    isMainTurnRunning &&
                    !hasActiveFloatingGlassRim &&
                    'verdor-ambient-composer-aura-running',
                )}
                style={
                  !isWindowVisible ||
                  resolvedMotionMode !== 'full' ||
                  !isComposerAmbientActive ||
                  hasActiveFloatingGlassRim
                    ? { opacity: 0, transform: 'translate3d(0, 4px, 0) scale(0.92)' }
                    : { opacity: 0.92, transform: 'translate3d(0, 0, 0) scale(1.04)' }
                }
              />
            ) : null}

            {effectiveDockedRim !== undefined ? (
              <ComposerDockedRim
                config={effectiveDockedRim}
                layer="floating-glass"
                motionMode={isWindowVisible ? resolvedMotionMode : 'off'}
              />
            ) : floatingRimSlot ? (
              <div
                data-slot="composer-floating-rim-slot"
                className="pointer-events-auto absolute inset-x-0 bottom-full -mb-3 z-[4] w-full"
              >
                {floatingRimSlot}
              </div>
            ) : null}

            {/* 1. 独立浮起的纯净圆角输入卡片（z-[5] 永远高于后方 z-[1..4] 全部顶沿托盘叠栈，内部严禁任何 <hr> 或横向分割线） */}
            <div
              ref={floatingCardRef}
            data-slot="composer-floating-card"
            data-quick-shell-mode={composerMode === 'quick-shell' ? 'true' : undefined}
            data-disabled={isDisconnected ? 'true' : undefined}
            data-locked={isStartupLocked ? 'true' : undefined}
            data-label-drop-ready={isLabelDragReady ? 'true' : undefined}
            data-label-drop-hover={isLabelDropHovered ? 'true' : undefined}
            onClick={(e) => {
              if (!isStartupLocked && e.target === e.currentTarget && composerMode === 'chat') {
                editorRef.current?.focus();
              }
            }}
            style={
              isLabelDropHovered
                ? {
                    boxShadow:
                      'var(--shadow-float-composer), 0 0 0 2px color-mix(in srgb, var(--primary) 24%, transparent)',
                  }
                : { boxShadow: 'var(--shadow-float-composer)' }
            }
            className={cn(
              'relative z-[5] rounded-xl border bg-card transition-[background-color,border-color,opacity] duration-200 ease-out',
              composerMode === 'quick-shell' ? 'border-emphasis/55' : 'border-border/90',
              isStartupLocked && 'cursor-wait',
              isDisconnected && 'opacity-70',
            )}
          >
            {isLabelDropHovered ? (
              <div
                aria-hidden="true"
                data-slot="composer-label-drop-hint"
                className="pointer-events-none absolute -top-2.5 right-4 z-[6] inline-flex items-center rounded-md border border-emphasis/40 bg-card px-2 py-0.5 text-[11px] font-medium text-emphasis shadow-sm"
              >
                {t('input.dropHint')}
              </div>
            ) : null}

            {/* 三路实时触发补全浮层：@ (Daemon 内置) / # (插件扩展) / / (内部指令 + Skill 兼容) */}
            <MentionPopover
              ref={mentionPopoverRef}
              open={mentionOpen}
              workspaceRoot={effectiveWorkspaceRoot}
              workspaceTargets={mentionWorkspaceTargets}
              mountAlias={sessionMounts.length >= 2 ? activeSessionMount?.mountAlias : undefined}
              currentSessionId={effectiveSessionId}
              query={mentionQuery}
              onSelect={handleSelectMention}
              onSelectSession={handleSelectMentionSession}
              onClose={closePopovers}
            />

            <HashMentionPopover
              ref={hashPopoverRef}
              open={hashOpen}
              query={hashQuery}
              workspaceRoot={pluginContextWorkspaceRoot}
              projectId={matchedSessionProjectId ?? ''}
              sessionId={effectiveSessionId}
              extraItems={extraPluginMentionItems}
              onSelect={handleSelectPluginMention}
              onSelectPluginCandidate={handleSelectHashPluginCandidate}
              onClose={closePopovers}
            />

            <SlashCommandPopover
              ref={slashPopoverRef}
              open={slashOpen}
              query={slashQuery}
              commands={effectiveRemoteSlashCommands}
              skills={workspaceSkills}
              pluginCommands={pluginSlashCommands}
              harness={activeHarnessInfo}
              capabilities={sessionCaps}
              onSelect={handleSelectSlash}
              onClose={closePopovers}
            />

            {/* 隐藏原生文件选择输入，服务 + 菜单「添加外部图片 / 文件」 */}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              tabIndex={-1}
              aria-hidden="true"
              className="hidden"
              onChange={(e) => {
                const files = e.target.files ? Array.from(e.target.files) : [];
                handleAddExternalFiles(files);
                e.target.value = '';
              }}
            />

            {/* 输入舱内 `shell:<task_id>` 芯片悬浮预览卡片（@base-ui/react 无头浮层） */}
            <Popover.Root
              open={Boolean(hoveredShellChip)}
              onOpenChange={(nextOpen) => {
                if (!nextOpen) {
                  clearShellHoverCloseTimer();
                  setHoveredShellChip(null);
                }
              }}
            >
              <Popover.Portal>
                <Popover.Positioner
                  anchor={hoveredShellChip?.element ?? null}
                  positionMethod="fixed"
                  side={resolvedMode === 'welcome' ? 'bottom' : 'top'}
                  align="start"
                  sideOffset={8}
                  collisionPadding={12}
                  className="z-[var(--z-popover)] outline-none"
                >
                  <Popover.Popup
                    data-slot="composer-shell-chip-hover-popup"
                    onMouseEnter={clearShellHoverCloseTimer}
                    onMouseLeave={() => {
                      clearShellHoverCloseTimer();
                      shellHoverCloseTimerRef.current = setTimeout(() => {
                        shellHoverCloseTimerRef.current = null;
                        setHoveredShellChip(null);
                      }, 140);
                    }}
                    className="composer-baseui-popup outline-none"
                  >
                    {hoveredShellChip ? (
                      <ShellRefHoverCard
                        taskId={hoveredShellChip.taskId}
                        label={hoveredShellChip.displayName}
                        targetNodeId={effectiveTargetNodeId || undefined}
                        onOpenInTerminal={() => {
                          const targetTaskId = hoveredShellChip.taskId;
                          clearShellHoverCloseTimer();
                          setHoveredShellChip(null);
                          useTerminalStore.getState().setActiveTask(targetTaskId);
                          const ui = useUiStore.getState();
                          ui.openModuleInPane(0, 'terminal');
                          ui.selectItemForSheet(0, targetTaskId);
                        }}
                      />
                    ) : null}
                  </Popover.Popup>
                </Popover.Positioner>
              </Popover.Portal>
            </Popover.Root>

            {/* 输入舱内 `skill:<name>` 芯片悬浮预览卡片（@base-ui/react 无头浮层） */}
            <Popover.Root
              open={Boolean(hoveredSkillChip)}
              onOpenChange={(nextOpen) => {
                if (!nextOpen) {
                  clearShellHoverCloseTimer();
                  setHoveredSkillChip(null);
                }
              }}
            >
              <Popover.Portal>
                <Popover.Positioner
                  anchor={hoveredSkillChip?.element ?? null}
                  positionMethod="fixed"
                  side={resolvedMode === 'welcome' ? 'bottom' : 'top'}
                  align="start"
                  sideOffset={8}
                  collisionPadding={12}
                  className="z-[var(--z-popover)] outline-none"
                >
                  <Popover.Popup
                    data-slot="composer-skill-chip-hover-popup"
                    onMouseEnter={clearShellHoverCloseTimer}
                    onMouseLeave={() => {
                      clearShellHoverCloseTimer();
                      shellHoverCloseTimerRef.current = setTimeout(() => {
                        shellHoverCloseTimerRef.current = null;
                        setHoveredSkillChip(null);
                      }, 140);
                    }}
                    className="composer-baseui-popup outline-none"
                  >
                    {hoveredSkillChip ? (
                      <SkillRefHoverCard
                        targetKey={hoveredSkillChip.targetKey}
                        label={hoveredSkillChip.displayName}
                        onOpenSkillDoc={(skillPath) => {
                          clearShellHoverCloseTimer();
                          setHoveredSkillChip(null);
                          openRightSideForFile(skillPath);
                        }}
                      />
                    ) : null}
                  </Popover.Popup>
                </Popover.Positioner>
              </Popover.Portal>
            </Popover.Root>

            {composerMode === 'quick-shell' ? (
              <AnimatePresence mode="wait" initial={false}>
                <QuickShellComposerPane
                  mode={resolvedMode}
                  command={quickShellCommand}
                  onCommandChange={handleQuickShellCommandChange}
                  commandHistory={quickShellHistory}
                  cwdOptions={quickShellCwdOptions}
                  selectedCwd={activeQuickShellCwd}
                  onSelectCwd={(opt) => setSelectedQuickShellCwdId(opt.id)}
                  shellName={quickShellPlaceholderName}
                  autoContinueAi={quickShellAutoContinue}
                  onToggleAutoContinue={handleToggleQuickShellAutoContinue}
                  disabled={isEditorDisabled || isNodeUnavailable}
                  submitting={submittingQuickShell}
                  onExitMode={handleExitQuickShellMode}
                  onSubmitCommand={handleSubmitQuickShellCommand}
                />
              </AnimatePresence>
            ) : (
              <>
            {/* 顶栏彻底废弃：外部图片/文件、审阅意见、GitHub/扩展实体引用与代码摘录统一收口至右侧堆叠区 */}
            <div
              data-slot="composer-writing-area"
              className={cn(
                'flex items-start gap-3 px-4 pt-3.5 pb-1.5 sm:px-4.5 transition-opacity duration-200 ease-out',
                isStartupLocked && 'pointer-events-none select-none opacity-75',
              )}
            >
              <div className="relative min-w-0 flex-1">
                {showGhostSuggestion && promptSuggestion ? (
                  <div
                    aria-hidden="true"
                    data-slot="composer-ghost-suggestion"
                    data-suggestion-source={promptSuggestion.source}
                    className="pointer-events-none select-none absolute inset-x-0 top-0 flex max-h-[3.44em] items-start gap-1.5 overflow-hidden text-[14.5px] leading-[1.72] text-muted-foreground/65"
                    style={{ fontFamily: 'var(--font-prose)' }}
                  >
                    <span className="line-clamp-2 min-w-0 max-w-full break-words">
                      {ghostSuggestionPreview}
                    </span>
                    <kbd
                      data-slot="composer-ghost-tab-hint"
                      className="mt-[3px] inline-flex h-[18px] shrink-0 items-center rounded border border-border/80 bg-muted/65 px-1.5 font-mono text-[10.5px] font-medium leading-none text-muted-foreground/90"
                    >
                      Tab
                    </kbd>
                  </div>
                ) : null}
                <InlineRichEditor
                  className="min-w-0 w-full"
                  ref={editorRef}
                  draftMarkup={draftMarkup}
                  syncVersion={syncVersion}
                  mode={resolvedMode}
                  placeholder={showGhostSuggestion ? '' : computedPlaceholder}
                  disabled={isEditorDisabled}
                  autoFocus={autoFocus && !isStartupLocked}
                  canEnterQuickShell={canEnterQuickShell}
                  onRequestEnterQuickShellMode={handleEnterQuickShellMode}
                  onDraftMarkupChange={(next) => {
                    if (isStartupLocked) return;
                    setDraftMarkupOnly(next);
                    setManualPopover(null);
                  }}
                  onComposingChange={setIsImeComposing}
                  onSubmit={handleSubmitWithDraftReset}
                  onTriggerChange={setCaretTrigger}
                  onTriggerKeyDown={handleTriggerKeyDown}
                  onAcceptSuggestion={showGhostSuggestion ? handleAcceptPromptSuggestion : undefined}
                  onEscapeEmpty={
                    isMainTurnRunning && !isNodeUnavailable
                      ? () => {
                          void handleInterrupt();
                        }
                      : showGhostSuggestion && promptSuggestion
                        ? () => {
                            onDismissPromptSuggestion?.(promptSuggestion.key);
                          }
                        : undefined
                  }
                  onChipClick={handleChipClick}
                  onChipHoverChange={handleChipHoverChange}
                  onExternalFiles={handleAddExternalFiles}
                  resolveChipMeta={resolveChipMeta}
                  knownSkillNames={knownSkillNames}
                  dropZoneId={composerDropZoneId}
                  onRestoreMarkupFromUndo={(prevMarkup) => setDraftWithSync(prevMarkup)}
                />
              </div>
              <ComposerAttachments
                externalFiles={externalFiles}
                onRemoveExternalFile={isStartupLocked ? undefined : handleRemoveExternalFile}
                supportsMultimodalImage={composerImageSupport.providerSupportsImage}
                imageSupportStatus={composerImageSupport.status}
                quotes={visibleComposerQuotes}
                onUpdateQuote={isStartupLocked ? undefined : updateComposerQuote}
                onRemoveQuote={isStartupLocked ? undefined : removeComposerQuote}
                originContainerId={composerDropZoneId}
                disabled={isEditorDisabled}
                onRestoreExternalFile={isStartupLocked ? undefined : handleRestoreExternalFile}
                onRestoreQuote={isStartupLocked ? undefined : enqueueComposerQuote}
              />
            </div>

            {/* 卡片底部极简操作行（零 border-t / 零 hr）：左 +，右 Provider → 模型/Effort/速度 → 发送 */}
            <ComposerToolbar
              mode={resolvedMode}
              sessionId={effectiveSessionId}
              targetNodeId={effectiveTargetNodeId || undefined}
              targetDevices={devices}
              onSelectTargetDevice={handleSelectTargetDevice}
              isDisconnected={isDisconnected}
              interruptDisabled={isNodeUnavailable}
              isSubmitting={isBusySubmitting}
              isTurnRunning={isMainTurnRunning}
              runningMode={runningMode}
              steerSupported={steerSupported}
              isLocalQueueMode={isLocalQueueMode}
              capabilitySummary={capabilitySummary}
              activeProvider={activeProvider}
              providers={providerCatalog}
              canSwitchProvider={canSwitchProvider}
              onSelectProvider={handleSelectProvider}
              selectedAccountId={activeAccountId}
              onSelectAccount={handleSelectAccount}
              continuationEnabled={resolvedMode === 'chat' && continuationEnabled}
              onSelectContinuationTarget={onSelectContinuationTarget}
              pendingContinuationTarget={pendingContinuationTarget}
              onCancelPendingContinuation={
                continuationDockProps
                  ? () => {
                      setContinuationInterceptHint(null);
                      continuationDockProps.onCancel({
                        hadGeneratedSummary: Boolean(
                          continuationDockProps.generatedSummaryText?.trim() ||
                            continuationDockProps.summaryText?.trim(),
                        ),
                      });
                      editorRef.current?.focus();
                    }
                  : undefined
              }
              hasPendingContinuation={hasPendingContinuation}
              onForkToWelcome={onForkToWelcome}
              onOpenSettings={onOpenSettings}
              configOptions={activeConfigOptions}
              permissionSwitching={
                resolvedMode === 'chat' &&
                isHarnessModeReopening &&
                (reopenCategoriesBySession?.sessionId === effectiveSessionId
                  ? reopenCategoriesBySession.mode ||
                    (!reopenCategoriesBySession.model && !reopenCategoriesBySession.thoughtLevel)
                  : true)
              }
              modelSwitching={
                resolvedMode === 'chat' &&
                ((isHarnessModeReopening &&
                  reopenCategoriesBySession?.sessionId === effectiveSessionId &&
                  (reopenCategoriesBySession.model || reopenCategoriesBySession.thoughtLevel)) ||
                  Boolean(
                    modelSwitchRim &&
                      modelSwitchRim.sessionId === effectiveSessionId &&
                      (modelSwitchRim.phase === 'switching' || modelSwitchRim.phase === 'pending'),
                  ))
              }
              effortSwitching={
                resolvedMode === 'chat' &&
                ((isHarnessModeReopening &&
                  reopenCategoriesBySession?.sessionId === effectiveSessionId &&
                  reopenCategoriesBySession.thoughtLevel) ||
                  Boolean(
                    modelSwitchRim &&
                      modelSwitchRim.sessionId === effectiveSessionId &&
                      modelSwitchRim.kind === 'effort' &&
                      (modelSwitchRim.phase === 'switching' || modelSwitchRim.phase === 'pending'),
                  ))
              }
              warmingUp={resolvedMode === 'welcome' && warmingProviderId === activeProvider.providerId}
              fallbackModelLabel={sessionSummary?.modelId || undefined}
              onChangeConfigOption={handleChangeConfigOption}
              onPickExternalFiles={() => fileInputRef.current?.click()}
              onTriggerShortcut={handleTriggerShortcut}
              quickMentionCandidates={quickMentions}
              onQuickSelectMention={handleSelectMention}
              quickPluginItems={quickPlugins}
              onQuickSelectPluginItem={handleSelectPluginMention}
              quickSlashCommands={mergedSlashCommands}
              onQuickSelectSlashCommand={handleSelectSlash}
              interrupting={interrupting}
              onInterrupt={() => void handleInterrupt()}
              submitDisabled={submitDisabled}
              onSubmit={() => handleSubmitWithDraftReset()}
              canEnterQuickShell={canEnterQuickShell}
              onEnterQuickShellMode={handleEnterQuickShellMode}
            />
              </>
            )}
          </div>
          </div>
        </div>

        {selectionWarning ? (
          <div role="alert" data-slot="draft-selection-warning" className="mt-2 flex items-center gap-2 rounded-md bg-amber/10 px-3 py-2 text-xs text-foreground">
            <span className="min-w-0 flex-1 break-words">{selectionWarning}</span>
            <button type="button" className="shrink-0 cursor-pointer underline"
              onClick={() => useProjectStore.getState().clearDraftSelectionWarning()}>
              {t('input.warningAcknowledge')}
            </button>
          </div>
        ) : null}
        {/* 2. 独立浮起输入卡片正下方的轻盈会话上下文底座带 */}
        {showContextStrip ? (
          <SessionContextStrip
            mode={resolvedMode}
            sessionId={effectiveSessionId}
            targetNodeId={effectiveTargetNodeId || undefined}
            providerId={activeProvider.providerId}
            accountId={activeAccountId}
            accountLabel={sessionSummary?.accountLabel || null}
            onSwitchAccount={
              resolvedMode === 'welcome'
                ? (acct) => handleSelectAccount(activeProvider.providerId, acct.accountId)
                : continuationEnabled && onSelectContinuationTarget
                  ? (acct) => {
                      const curModelId =
                        selectedDraftMeta.modelId || sessionSummary?.modelId || '';
                      const curModelProvider =
                        selectedDraftMeta.modelProvider || sessionSummary?.modelProvider || '';
                      const modelValue = curModelProvider && curModelId
                        ? `${curModelProvider}::${curModelId}`
                        : curModelId;
                      onSelectContinuationTarget({
                        provider: activeProvider,
                        accountId: acct.accountId,
                        accountLabel: acct.label,
                        modelValue,
                        modelLabel: curModelId || t('input.currentModelFallback'),
                        ...(curModelProvider ? { modelProvider: curModelProvider } : {}),
                        modelId: curModelId,
                      });
                    }
                  : undefined
            }
            modelId={selectedDraftMeta.modelId || sessionSummary?.modelId || null}
            contextUsage={contextUsage}
            modelMetadata={activeModelMetadata}
            onCompactContext={effectiveSessionId ? handleCompactContext : undefined}
            compactDisabled={isNodeUnavailable || sendingCommand}
            leftSlot={contextStripLeftSlot}
            className="mt-1.5"
          />
        ) : null}
      </CorridorColumn>
    </div>
  );
});
