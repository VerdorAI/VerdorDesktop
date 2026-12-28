/**
 * `[Renderer]` 跨渠道模型切换接续顶沿托盘内容组件（收编于高权重 {@link ComposerDockedRim}）。
 *
 * @remarks
 * 严格遵循 `spec/0007`（L0–L2 自然中文零工程黑话）与 `spec/0008`（100% 语义 Token、同心圆角、无硬分割线）：
 * - 极简单开关交互：默认关闭「总结」开关，用户在下方输入消息按回车或点发送即可直接发送并切换；
 *   打开「总结」开关后改为先生成可编辑摘要、确认后再发送；
 * - 常规态仅占单行静谧顶沿轨（不叠压队列/审批托盘），仅在预览历史、审阅摘要、核对态或阻塞错误时
 *   按需向上展开紧凑内容区；
 * - 会话忙碌/队列未清空时展示温和等待提示（`waiting_idle`），不弹出红色错误条，空闲后自动恢复就绪；
 * - 所有 Hook 置于顶层（`incidents/0004`），输入法组合态（`isComposing`）屏蔽快捷键，
 *   `Esc` 按「二次确认 → 预览折叠 → 摘要审阅收起 → 取消切换」逐层退出。
 */

import * as React from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  ExternalLink,
  FileText,
  Loader2,
  Paperclip,
  RefreshCw,
  Settings,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { DockedRim, DockedRimBody, DockedRimRow } from '@/components/ui/docked-rim';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatNumberIntl } from '@/lib/formatIntl';
import { cn } from '@/lib/utils';

// ==============================
// 导出属性契约与领域类型
// ==============================

/** 用户在接续托盘上选择的交接方式：`full` 全文接续、`summary` 摘要接续、`null` 尚未选定。 */
export type ContinuationDockModeChoice = 'full' | 'summary' | null;

/** 触发跨渠道/跨模型/上下文重置接续的原因枚举。 */
export type ContinuationDockReason =
  | 'cross_provider'
  | 'recipient_changed'
  | 'context_reset_required'
  | 'CONTINUATION_REASON_CROSS_PROVIDER'
  | 'CONTINUATION_REASON_RECIPIENT_CHANGED'
  | 'CONTINUATION_REASON_CONTEXT_RESET_REQUIRED'
  | string;

/** 接续托盘全生命周期阶段枚举（按 `design/0050` 状态机流转）。 */
export type ContinuationDockPhase =
  | 'waiting_idle'
  | 'preparing_preview'
  | 'choose'
  | 'generating_summary'
  | 'review_summary'
  | 'sending_preparing'
  | 'sending_opening'
  | 'sending_dispatching'
  | 'reconcile_required'
  | 'error';

/** 目标或摘要服务接收方的脱敏披露信息。 */
export interface ContinuationDockRecipient {
  /** 面向用户展示的脱敏接收方名称。 */
  readonly displayLabel: string;
  /** 可选服务商/渠道名称。 */
  readonly providerLabel?: string;
  /** 可选托管账号别名。 */
  readonly accountAlias?: string;
  /** 可选接收方稳定脱敏指纹。 */
  readonly recipientFingerprint?: string;
}

/** 目标模型上下文窗口容量与本轮接续预算评估快照。 */
export interface ContinuationDockBudget {
  /** 目标模型的上下文窗口长度是否已知。 */
  readonly known: boolean;
  /** 目标模型总上下文窗口词元上限。 */
  readonly contextWindowTokens?: number;
  /** 扣除保留输出与系统提示后可用的输入词元预算。 */
  readonly availableInputTokens?: number;
  /** 预计完整携带全部历史所需的总词元数。 */
  readonly estimatedFullTokens: number;
  /** 预计当前输入框草稿占用的词元数。 */
  readonly estimatedDraftTokens?: number;
  /** 全文接续是否满足目标上下文预算。 */
  readonly fitsFullTranscript: boolean;
  /** 超出可用输入预算的溢出词元数。 */
  readonly overflowTokens?: number;
}

/** 接续净化管线自动剥离/脱敏的历史条目统计摘要。 */
export interface ContinuationDockExclusionSummary {
  /** 已剔除的隐藏思考链条数。 */
  readonly hiddenThinkingCount?: number;
  /** 已剔除的已回退消息条数。 */
  readonly rolledBackMessageCount?: number;
  /** 默认未携带的历史附件数量。 */
  readonly omittedAttachmentCount?: number;
  /** 自动脱敏的敏感凭据片段数量。 */
  readonly redactedSecretCount?: number;
  /** 剥离的旧渠道私有系统提示数量。 */
  readonly strippedSystemCount?: number;
}

/** 历史附件候选清单中的单条记录。 */
export interface ContinuationDockAttachmentCandidate {
  /** 附件稳定唯一键。 */
  readonly attachmentKey: string;
  /** 所属历史消息 ID。 */
  readonly messageId?: string;
  /** 所属历史轮次序号。 */
  readonly turnNumber?: number;
  /** 附件原始文件名。 */
  readonly name: string;
  /** 附件 MIME 类型。 */
  readonly mimeType?: string;
  /** 附件文件大小（字节）。 */
  readonly sizeBytes?: number;
  /** 附件原件是否仍在本地磁盘可读。 */
  readonly availableLocally: boolean;
  /** 目标模型是否支持接收该类附件。 */
  readonly supportedByTarget: boolean;
  /** 不可勾选时的自然语言说明。 */
  readonly unavailableReason?: string;
}

/** 可折叠全文分页预览中的单条净化后对话记录。 */
export interface ContinuationDockPreviewRecord {
  /** 所属轮次序号。 */
  readonly turnNumber: number;
  /** 消息唯一标识。 */
  readonly messageId: string;
  /** 消息角色（`'user'` / `'assistant'` / `'system'`）。 */
  readonly role: 'user' | 'assistant' | 'system' | string;
  /** 面向界面的发言方显示标签。 */
  readonly authorLabel: string;
  /** 经净化脱敏后的正文预览文本。 */
  readonly purifiedText: string;
  /** 该条消息所属轮次是否曾被中断。 */
  readonly interrupted?: boolean;
  /** 轮次内压缩保留的工具动作摘要列表。 */
  readonly toolSummaries?: readonly string[];
  /** 未随全文携带的附件文件名列表。 */
  readonly omittedAttachments?: readonly string[];
}

/** 流式摘要生成阶段的实时分片进度描述。 */
export interface ContinuationDockSummaryProgress {
  /** 已完成归并的分片数量。 */
  readonly completedChunks: number;
  /** 预计总分片数量。 */
  readonly totalChunks: number;
  /** 可选当前阶段自然语言文案。 */
  readonly stageLabel?: string;
}

/** L3 折叠区可选展示的脱敏技术排障信息。 */
export interface ContinuationDockTechnicalDetail {
  /** 标准化错误码（如 `CONTINUATION_ERROR_CODE_*`）。 */
  readonly code?: string;
  /** 接续操作 ID 短前缀（8 位）。 */
  readonly operationPrefix?: string;
  /** 发生异常所处的阶段标识。 */
  readonly stage?: string;
}

/** 通过 `ref` 暴露给 {@link ComposerBar} 的命令式接续托盘句柄。 */
export interface ContinuationConfirmDockHandle {
  /** 将焦点引导至接续托盘当前首要交互控件。 */
  readonly focusPrimaryControl: () => void;
  /**
   * 响应下方输入舱回车/点击发送：
   * - 开关关闭（默认）：直接发送全文并切换；
   * - 开关打开：未生成摘要时自动生成摘要，已在审阅态时发送摘要并切换；
   * 返回 `true` 表示已触发动作，`false` 表示当前需用户补全草稿或等待就绪。
   */
  readonly submitFromComposer: () => boolean;
}

/** {@link ContinuationConfirmDock} 组件属性。 */
export interface ContinuationConfirmDockProps {
  /** 实例键（目标变更时重置开关为默认直发与局部展开状态）。 */
  readonly instanceKey?: string;
  /** 触发接续的原因类型。 */
  readonly reason?: ContinuationDockReason;
  /** 源渠道显示名（如 `Codex`）。 */
  readonly sourceChannelLabel: string;
  /** 源模型显示名（如 `GPT-5`）。 */
  readonly sourceModelLabel: string;
  /** 目标渠道显示名（如 `Pi`）。 */
  readonly targetChannelLabel: string;
  /** 目标模型显示名（如 `Claude Sonnet`）。 */
  readonly targetModelLabel: string;
  /** 目标接收方脱敏披露信息（用于悬停提示与预览说明）。 */
  readonly targetRecipient?: ContinuationDockRecipient | null;
  /** 将纳入接续范围的有效对话轮数。 */
  readonly includedTurnCount: number;
  /** 目标模型上下文窗口预算评估。 */
  readonly targetBudget?: ContinuationDockBudget | null;
  /** 是否允许全文接续（缺省由 `targetBudget.fitsFullTranscript` 推导）。 */
  readonly fullTranscriptAvailable?: boolean;
  /** 全文接续不可用时的说明文案。 */
  readonly fullTranscriptBlockedReason?: string;
  /** 平台摘要能力是否可用。 */
  readonly summaryAvailable?: boolean;
  /** 平台摘要能力不可用时的说明文案。 */
  readonly summaryBlockedReason?: string;
  /** 摘要服务接收方脱敏披露信息。 */
  readonly summaryRecipient?: ContinuationDockRecipient | null;
  /** 摘要服务是否与目标渠道为同一接收方。 */
  readonly summarySameAsTarget?: boolean;
  /** 净化与脱敏排除项统计。 */
  readonly exclusions?: ContinuationDockExclusionSummary | null;
  /** 历史附件候选清单（默认均不勾选，仅本机可用且目标支持的附件开放勾选）。 */
  readonly historyAttachments?: readonly ContinuationDockAttachmentCandidate[];
  /** 受控已勾选历史附件键列表（省略时由面板内部维护）。 */
  readonly selectedHistoryAttachmentKeys?: readonly string[];
  /** 切换历史附件勾选状态时回调。 */
  readonly onToggleHistoryAttachment?: (attachmentKey: string, selected: boolean) => void;
  /** 可折叠全文分页预览记录列表。 */
  readonly previewRecords?: readonly ContinuationDockPreviewRecord[];
  /** 分页预览是否正在加载。 */
  readonly previewLoading?: boolean;
  /** 分页预览是否仍有更多记录。 */
  readonly previewHasMore?: boolean;
  /** 展开预览或加载下一页时触发。 */
  readonly onLoadPreview?: () => Promise<void> | void;
  /** 当前阶段（缺省 `'choose'`）。 */
  readonly phase?: ContinuationDockPhase;
  /** 摘要生成中的流式分片进度。 */
  readonly summaryProgress?: ContinuationDockSummaryProgress | null;
  /** 服务端生成的原始摘要草案（用于检测手改并在重新生成前二次确认）。 */
  readonly generatedSummaryText?: string;
  /** 受控当前摘要正文；省略时内部跟随 `generatedSummaryText` 同步并允许编辑。 */
  readonly summaryText?: string;
  /** 用户编辑摘要正文时回调。 */
  readonly onSummaryTextChange?: (nextText: string) => void;
  /** 摘要是否满足目标模型上下文预算。 */
  readonly summaryFitsTargetBudget?: boolean;
  /** 摘要模式估算输入词元数。 */
  readonly estimatedSummaryTokens?: number;
  /** 下方新消息输入框当前纯文本草稿。 */
  readonly draftText: string;
  /** 下方新消息输入框是否附带本轮新附件。 */
  readonly hasNewAttachments?: boolean;
  /** 草稿为空时的一键填入建议文本。 */
  readonly emptyDraftSuggestion?: string;
  /** 点击一键填入空草稿建议时回调。 */
  readonly onApplyEmptyDraftSuggestion?: (suggestion: string) => void;
  /** 面向用户的脱敏错误提示。 */
  readonly errorText?: string | null;
  /** 错误态附带的快捷恢复动作文案（如「重新核对」「前往设置」）。 */
  readonly errorActionLabel?: string;
  /** 点击错误态快捷恢复动作回调。 */
  readonly onErrorAction?: () => void;
  /** L3 折叠区可选脱敏技术详情（仅未知异常时呈现）。 */
  readonly technicalDetail?: ContinuationDockTechnicalDetail | null;
  /** 点击取消切换或按 Esc 关闭时回调。 */
  readonly onCancel: (info: { readonly hadGeneratedSummary: boolean }) => void;
  /** 从摘要审阅阶段切回常规态时回调（可选）。 */
  readonly onBackToChoose?: () => void;
  /** 点击「生成摘要」或确认「重新生成」时回调。 */
  readonly onGenerateSummary?: () => Promise<void> | void;
  /** 触发全文直接发送并切换时回调。 */
  readonly onCommitFull?: (payload: {
    readonly selectedHistoryAttachmentKeys: readonly string[];
  }) => Promise<void> | void;
  /** 触发摘要发送并切换时回调。 */
  readonly onCommitSummary?: (payload: {
    readonly summaryText: string;
    readonly selectedHistoryAttachmentKeys: readonly string[];
  }) => Promise<void> | void;
  /** 摘要未配置时点击「前往设置」回调。 */
  readonly onOpenSettings?: () => void;
  /** 核对态点击「查看目标记录」回调。 */
  readonly onViewTargetHistory?: () => void;
  /** 核对态点击「结束核对，保留原渠道」回调。 */
  readonly onAbandonReconcile?: () => Promise<void> | void;
  /** 模式开关切换通知（`'full'` / `'summary'`）。 */
  readonly onSelectionChange?: (mode: ContinuationDockModeChoice) => void;
  /** 取消后请求恢复下方编辑器焦点回调。 */
  readonly onRestoreComposerFocus?: () => void;
  /** 外部拦截提交时的短提示文案（如草稿为空或等待空闲）。 */
  readonly submitInterceptHint?: string | null;
  /** 是否由外层 {@link ComposerDockedRim} 提供壳体（为 `true` 时不自包边框圆角）。 */
  readonly bare?: boolean;
  /** 自定义外层类名。 */
  readonly className?: string;
}

// ==============================
// 私有文案与格式化辅助
// ==============================

function isSendingPhase(phase: ContinuationDockPhase): boolean {
  return (
    phase === 'sending_preparing' ||
    phase === 'sending_opening' ||
    phase === 'sending_dispatching'
  );
}

function formatTokenCount(tokens: number, locale?: string): string {
  const safe = Number.isFinite(tokens) && tokens > 0 ? Math.round(tokens) : 0;
  if (safe >= 10000) {
    return `${(safe / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return formatNumberIntl(safe, { locale });
}

function formatBytesShort(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function buildExclusionParts(
  t: (key: string, options?: Record<string, unknown>) => string,
  exclusions?: ContinuationDockExclusionSummary | null,
): string[] {
  if (!exclusions) return [];
  const parts: string[] = [];
  if (exclusions.hiddenThinkingCount && exclusions.hiddenThinkingCount > 0) {
    parts.push(t('continuationDock.excludedThinking', { count: exclusions.hiddenThinkingCount }));
  }
  if (exclusions.rolledBackMessageCount && exclusions.rolledBackMessageCount > 0) {
    parts.push(
      t('continuationDock.excludedRolledBack', { count: exclusions.rolledBackMessageCount }),
    );
  }
  if (exclusions.omittedAttachmentCount && exclusions.omittedAttachmentCount > 0) {
    parts.push(
      t('continuationDock.omittedAttachments', { count: exclusions.omittedAttachmentCount }),
    );
  }
  if (exclusions.redactedSecretCount && exclusions.redactedSecretCount > 0) {
    parts.push(t('continuationDock.redactedSecrets', { count: exclusions.redactedSecretCount }));
  }
  if (exclusions.strippedSystemCount && exclusions.strippedSystemCount > 0) {
    parts.push(t('continuationDock.strippedSystem', { count: exclusions.strippedSystemCount }));
  }
  return parts;
}

// ==============================
// 导出单开关顶沿托盘接续组件
// ==============================

/**
 * `[Renderer]` 贴合于输入舱顶沿的跨渠道/跨模型单开关对话接续确认托盘（`design/0050`）。
 *
 * @remarks
 * 通过 `ref` 暴露 {@link ContinuationConfirmDockHandle} 供 `ComposerBar` 在回车发送时直接协同触发全文或摘要接续。
 */
export const ContinuationConfirmDock = React.forwardRef<
  ContinuationConfirmDockHandle,
  ContinuationConfirmDockProps
>(function ContinuationConfirmDock(
  {
    instanceKey = 'default',
    sourceChannelLabel,
    sourceModelLabel,
    targetChannelLabel,
    targetModelLabel,
    targetRecipient = null,
    includedTurnCount,
    targetBudget = null,
    fullTranscriptAvailable,
    fullTranscriptBlockedReason,
    summaryAvailable = true,
    summaryBlockedReason,
    summaryRecipient = null,
    summarySameAsTarget = false,
    exclusions = null,
    historyAttachments = [],
    selectedHistoryAttachmentKeys: controlledAttachmentKeys,
    onToggleHistoryAttachment,
    previewRecords = [],
    previewLoading = false,
    previewHasMore = false,
    onLoadPreview,
    phase = 'choose',
    summaryProgress = null,
    generatedSummaryText = '',
    summaryText: controlledSummaryText,
    onSummaryTextChange,
    summaryFitsTargetBudget = true,
    estimatedSummaryTokens,
    draftText,
    hasNewAttachments = false,
    emptyDraftSuggestion,
    onApplyEmptyDraftSuggestion,
    errorText = null,
    errorActionLabel,
    onErrorAction,
    technicalDetail = null,
    onCancel,
    onBackToChoose,
    onGenerateSummary,
    onCommitFull,
    onCommitSummary,
    onOpenSettings,
    onViewTargetHistory,
    onAbandonReconcile,
    onSelectionChange,
    onRestoreComposerFocus,
    submitInterceptHint = null,
    bare = false,
    className,
  },
  ref,
) {
  const { t, locale } = useAppTranslation('composer');
  const budgetExceedsFull = Boolean(
    targetBudget && targetBudget.known && !targetBudget.fitsFullTranscript,
  );
  const isFullAllowed =
    fullTranscriptAvailable !== undefined
      ? fullTranscriptAvailable && !budgetExceedsFull
      : !budgetExceedsFull;
  const isSummaryAllowed = summaryAvailable !== false;

  // 默认关闭（直接发送）；打开后改为先总结再发送。若全文超预算或已处于摘要阶段，默认处于总结态。
  const [summarizeBeforeSend, setSummarizeBeforeSend] = React.useState<boolean>(
    () =>
      phase === 'review_summary' ||
      phase === 'generating_summary' ||
      (!isFullAllowed && isSummaryAllowed),
  );
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [previewRequested, setPreviewRequested] = React.useState(false);
  const [internalAttachmentKeys, setInternalAttachmentKeys] = React.useState<readonly string[]>([]);
  const [internalSummaryText, setInternalSummaryText] = React.useState(generatedSummaryText);
  const [localReviewDismissed, setLocalReviewDismissed] = React.useState(false);
  const [confirmingRegenerate, setConfirmingRegenerate] = React.useState(false);
  const [abandoningReconcile, setAbandoningReconcile] = React.useState(false);
  const [localDraftHint, setLocalDraftHint] = React.useState<string | null>(null);

  const summarySwitchRef = React.useRef<HTMLButtonElement | null>(null);
  const summaryEditorRef = React.useRef<HTMLTextAreaElement | null>(null);
  const primaryButtonRef = React.useRef<HTMLButtonElement | null>(null);

  React.useEffect(() => {
    setSummarizeBeforeSend(!isFullAllowed && isSummaryAllowed);
    setPreviewOpen(false);
    setPreviewRequested(false);
    setInternalAttachmentKeys([]);
    setConfirmingRegenerate(false);
    setLocalReviewDismissed(false);
    setLocalDraftHint(null);
  }, [instanceKey]);

  React.useEffect(() => {
    if (!isFullAllowed && isSummaryAllowed) {
      setSummarizeBeforeSend(true);
    }
  }, [isFullAllowed, isSummaryAllowed]);

  React.useEffect(() => {
    if (controlledSummaryText === undefined) {
      setInternalSummaryText(generatedSummaryText);
    }
    setConfirmingRegenerate(false);
  }, [controlledSummaryText, generatedSummaryText]);

  React.useEffect(() => {
    if (phase === 'review_summary') {
      setLocalReviewDismissed(false);
      setSummarizeBeforeSend(true);
    } else if (phase === 'generating_summary') {
      setSummarizeBeforeSend(true);
      setLocalReviewDismissed(false);
      setConfirmingRegenerate(false);
    }
  }, [phase]);

  const effectivePhase: ContinuationDockPhase =
    phase === 'review_summary' && localReviewDismissed ? 'choose' : phase;

  const effectiveSummaryText =
    controlledSummaryText !== undefined ? controlledSummaryText : internalSummaryText;

  const selectedAttachmentKeys =
    controlledAttachmentKeys !== undefined ? controlledAttachmentKeys : internalAttachmentKeys;

  const selectedAttachmentSet = React.useMemo(
    () => new Set(selectedAttachmentKeys),
    [selectedAttachmentKeys],
  );

  const hasDraftOrAttachment = Boolean(draftText.trim()) || hasNewAttachments;
  const suggestionText = (
    emptyDraftSuggestion || t('continuationDock.defaultEmptyDraftSuggestion')
  ).trim();
  const isWaitingIdle = effectivePhase === 'waiting_idle';
  const isPreparingPreview = effectivePhase === 'preparing_preview';
  const isSending = isSendingPhase(effectivePhase);
  const isReconciling = effectivePhase === 'reconcile_required';
  const isGenerating = effectivePhase === 'generating_summary';
  const isReviewing = effectivePhase === 'review_summary';
  const selectedMode: 'full' | 'summary' = summarizeBeforeSend ? 'summary' : 'full';

  React.useEffect(() => {
    if (hasDraftOrAttachment && localDraftHint) {
      setLocalDraftHint(null);
    }
  }, [hasDraftOrAttachment, localDraftHint]);

  const hasEditedSummary =
    Boolean(generatedSummaryText.trim()) &&
    effectiveSummaryText.trim() !== generatedSummaryText.trim();

  const hadGeneratedSummary = Boolean(generatedSummaryText.trim() || effectiveSummaryText.trim());

  const handleToggleSummarySwitch = React.useCallback(() => {
    if (isSending || isGenerating || isReconciling) return;
    setLocalDraftHint(null);
    setSummarizeBeforeSend((prev) => {
      const next = !prev;
      if (!next && !isFullAllowed) {
        return prev;
      }
      if (next && !isSummaryAllowed) {
        return prev;
      }
      if (!next && isReviewing) {
        setLocalReviewDismissed(true);
        onBackToChoose?.();
      } else if (next && effectiveSummaryText.trim() && localReviewDismissed) {
        setLocalReviewDismissed(false);
      }
      onSelectionChange?.(next ? 'summary' : 'full');
      return next;
    });
  }, [
    effectiveSummaryText,
    isFullAllowed,
    isGenerating,
    isReconciling,
    isReviewing,
    isSending,
    isSummaryAllowed,
    localReviewDismissed,
    onBackToChoose,
    onSelectionChange,
  ]);

  const handleTogglePreview = React.useCallback(() => {
    setPreviewOpen((prev) => {
      const next = !prev;
      if (next && !previewRequested && previewRecords.length === 0 && onLoadPreview) {
        setPreviewRequested(true);
        void onLoadPreview();
      }
      return next;
    });
  }, [onLoadPreview, previewRecords.length, previewRequested]);

  const handleToggleAttachment = React.useCallback(
    (candidate: ContinuationDockAttachmentCandidate) => {
      if (!candidate.availableLocally || !candidate.supportedByTarget) return;
      const nextSelected = !selectedAttachmentSet.has(candidate.attachmentKey);
      if (controlledAttachmentKeys === undefined) {
        setInternalAttachmentKeys((prev) =>
          nextSelected
            ? [...prev, candidate.attachmentKey]
            : prev.filter((k) => k !== candidate.attachmentKey),
        );
      }
      onToggleHistoryAttachment?.(candidate.attachmentKey, nextSelected);
    },
    [controlledAttachmentKeys, onToggleHistoryAttachment, selectedAttachmentSet],
  );

  const handleSummaryChange = React.useCallback(
    (nextText: string) => {
      if (controlledSummaryText === undefined) {
        setInternalSummaryText(nextText);
      }
      onSummaryTextChange?.(nextText);
    },
    [controlledSummaryText, onSummaryTextChange],
  );

  const handleBackToChoose = React.useCallback(() => {
    setConfirmingRegenerate(false);
    setLocalReviewDismissed(true);
    setSummarizeBeforeSend(false);
    onBackToChoose?.();
    onSelectionChange?.('full');
  }, [onBackToChoose, onSelectionChange]);

  const handleRequestRegenerate = React.useCallback(() => {
    if (hasEditedSummary) {
      setConfirmingRegenerate(true);
      return;
    }
    setConfirmingRegenerate(false);
    void onGenerateSummary?.();
  }, [hasEditedSummary, onGenerateSummary]);

  const handleConfirmRegenerate = React.useCallback(() => {
    setConfirmingRegenerate(false);
    void onGenerateSummary?.();
  }, [onGenerateSummary]);

  const handleCancel = React.useCallback(() => {
    if (isSending || isReconciling) return;
    setConfirmingRegenerate(false);
    onCancel({ hadGeneratedSummary });
    onRestoreComposerFocus?.();
  }, [hadGeneratedSummary, isReconciling, isSending, onCancel, onRestoreComposerFocus]);

  const submitFromComposer = React.useCallback((): boolean => {
    if (isSending || isGenerating || isReconciling) {
      return false;
    }
    if (isWaitingIdle) {
      setLocalDraftHint(t('continuationDock.hintWaitingIdle'));
      return false;
    }
    if (isPreparingPreview) {
      setLocalDraftHint(t('continuationDock.hintPreparing'));
      return false;
    }

    // 已处于摘要审阅态时优先提交已确认摘要，避免首帧状态同步滞后。
    if (isReviewing) {
      if (!effectiveSummaryText.trim() || !summaryFitsTargetBudget) return false;
      if (!hasDraftOrAttachment) {
        setLocalDraftHint(t('continuationDock.hintNeedNewMessage'));
        return false;
      }
      setLocalDraftHint(null);
      void onCommitSummary?.({
        summaryText: effectiveSummaryText,
        selectedHistoryAttachmentKeys: selectedAttachmentKeys,
      });
      return true;
    }

    // 摘要模式：开启总结开关且尚未生成摘要时，触发流式生成摘要。
    if (summarizeBeforeSend) {
      if (!isSummaryAllowed) {
        setLocalDraftHint(summaryBlockedReason?.trim() || t('continuationDock.hintNoSummaryModel'));
        return false;
      }
      if (effectiveSummaryText.trim() && localReviewDismissed) {
        setLocalReviewDismissed(false);
        return true;
      }
      setLocalDraftHint(null);
      void onGenerateSummary?.();
      return true;
    }

    // 直接发送模式（默认开关关闭）：直接携带全文发往目标渠道。
    if (!isFullAllowed) {
      setLocalDraftHint(t('continuationDock.hintOverflowNeedSummary'));
      return false;
    }
    if (!hasDraftOrAttachment) {
      setLocalDraftHint(t('continuationDock.hintNeedNewMessage'));
      return false;
    }
    setLocalDraftHint(null);
    void onCommitFull?.({
      selectedHistoryAttachmentKeys: selectedAttachmentKeys,
    });
    return true;
  }, [
    effectiveSummaryText,
    hasDraftOrAttachment,
    isFullAllowed,
    isGenerating,
    isPreparingPreview,
    isReconciling,
    isReviewing,
    isSending,
    isSummaryAllowed,
    isWaitingIdle,
    localReviewDismissed,
    onCommitFull,
    onCommitSummary,
    onGenerateSummary,
    selectedAttachmentKeys,
    summarizeBeforeSend,
    summaryBlockedReason,
    summaryFitsTargetBudget,
  ]);

  React.useImperativeHandle(
    ref,
    () => ({
      focusPrimaryControl: () => {
        if (isReviewing && summaryEditorRef.current) {
          summaryEditorRef.current.focus({ preventScroll: true });
          return;
        }
        if (primaryButtonRef.current && !primaryButtonRef.current.disabled) {
          primaryButtonRef.current.focus({ preventScroll: true });
          return;
        }
        summarySwitchRef.current?.focus({ preventScroll: true });
      },
      submitFromComposer,
    }),
    [isReviewing, submitFromComposer],
  );

  const handleAbandonReconcile = React.useCallback(async () => {
    if (abandoningReconcile || !onAbandonReconcile) return;
    setAbandoningReconcile(true);
    try {
      await onAbandonReconcile();
    } finally {
      setAbandoningReconcile(false);
    }
  }, [abandoningReconcile, onAbandonReconcile]);

  const handleKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      const nativeEvent = event.nativeEvent as KeyboardEvent | undefined;
      if (nativeEvent?.isComposing || event.keyCode === 229) {
        return;
      }
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();

      if (confirmingRegenerate) {
        setConfirmingRegenerate(false);
        return;
      }
      if (previewOpen) {
        setPreviewOpen(false);
        return;
      }
      if (isReviewing) {
        handleBackToChoose();
        return;
      }
      if (!isSending && !isReconciling) {
        handleCancel();
      }
    },
    [
      confirmingRegenerate,
      handleBackToChoose,
      handleCancel,
      isReconciling,
      isReviewing,
      isSending,
      previewOpen,
    ],
  );

  const fullOverflowNotice = React.useMemo(() => {
    if (isFullAllowed) return null;
    if (fullTranscriptBlockedReason && fullTranscriptBlockedReason.trim()) {
      return fullTranscriptBlockedReason.trim();
    }
    const overflow = targetBudget?.overflowTokens ?? 0;
    if (overflow > 0) {
      return t('continuationDock.overflowWithTokens', {
        target: targetChannelLabel,
        tokens: formatTokenCount(overflow, locale),
      });
    }
    return t('continuationDock.overflowGeneric', { target: targetChannelLabel });
  }, [
    fullTranscriptBlockedReason,
    isFullAllowed,
    locale,
    t,
    targetBudget?.overflowTokens,
    targetChannelLabel,
  ]);

  const sendingStatusText = React.useMemo(() => {
    if (effectivePhase === 'sending_preparing') return t('continuationDock.sendingPreparing');
    if (effectivePhase === 'sending_opening') {
      return t('continuationDock.sendingOpening', { target: targetChannelLabel });
    }
    if (effectivePhase === 'sending_dispatching') {
      return t('continuationDock.sendingDispatching', { target: targetChannelLabel });
    }
    return '';
  }, [effectivePhase, t, targetChannelLabel]);

  const generatingStatusText = React.useMemo(() => {
    if (!isGenerating) return '';
    if (summaryProgress?.stageLabel?.trim()) {
      return summaryProgress.stageLabel.trim();
    }
    if (summaryProgress && summaryProgress.totalChunks > 1) {
      const current = Math.min(
        summaryProgress.totalChunks,
        Math.max(1, summaryProgress.completedChunks + 1),
      );
      return t('continuationDock.generatingChunk', {
        current,
        total: summaryProgress.totalChunks,
      });
    }
    return t('continuationDock.generatingTurns', { turns: Math.max(1, includedTurnCount) });
  }, [includedTurnCount, isGenerating, summaryProgress, t]);

  const exclusionParts = React.useMemo(
    () => buildExclusionParts(t, exclusions),
    [exclusions, t],
  );

  const routeTooltip = React.useMemo(() => {
    const base = `${sourceChannelLabel} · ${sourceModelLabel} → ${targetChannelLabel} · ${targetModelLabel}`;
    return targetRecipient?.displayLabel
      ? `${base}${t('continuationDock.routeRecipientSuffix', { recipient: targetRecipient.displayLabel })}`
      : base;
  }, [sourceChannelLabel, sourceModelLabel, t, targetChannelLabel, targetModelLabel, targetRecipient?.displayLabel]);

  const compactMetaLabel = React.useMemo(() => {
    if (isWaitingIdle) return t('continuationDock.metaWaitingIdle');
    if (isPreparingPreview) return t('continuationDock.metaPreparing');
    if (localDraftHint) return localDraftHint;
    if (submitInterceptHint) return submitInterceptHint;
    if (!isFullAllowed && !isSummaryAllowed) return t('continuationDock.metaOverflowNoSummary');
    if (!isFullAllowed) return t('continuationDock.metaAutoSummary');
    if (includedTurnCount > 0) {
      if (targetBudget?.known && targetBudget.estimatedFullTokens > 0) {
        return t('continuationDock.metaTurnsWithTokens', {
          turns: includedTurnCount,
          tokens: formatTokenCount(targetBudget.estimatedFullTokens, locale),
        });
      }
      return t('continuationDock.metaTurnsOnly', { turns: includedTurnCount });
    }
    return null;
  }, [
    includedTurnCount,
    isFullAllowed,
    isPreparingPreview,
    isSummaryAllowed,
    isWaitingIdle,
    localDraftHint,
    locale,
    submitInterceptHint,
    t,
    targetBudget,
  ]);

  const showOverflowBanner = !isFullAllowed && !isReconciling && !isSending && !isReviewing;
  const showErrorBanner = Boolean(errorText) && !isWaitingIdle && !isSending;
  const showTopBody =
    isReconciling || isReviewing || previewOpen || showErrorBanner || showOverflowBanner;

  const canCommitReviewSummary =
    isReviewing &&
    Boolean(effectiveSummaryText.trim()) &&
    hasDraftOrAttachment &&
    summaryFitsTargetBudget;

  const dockContent = (
    <div
      data-slot="continuation-confirm-dock"
      data-phase={effectivePhase}
      data-selected-mode={selectedMode}
      data-bare={bare ? 'true' : 'false'}
      onKeyDown={handleKeyDown}
      className={cn('w-full text-[12px] text-foreground select-none', bare && className)}
    >
      {/* 1. 按需上展内容区（默认收起，仅在核对态、审阅摘要、手动预览或真正阻塞错误时展开） */}
      {showTopBody ? (
        <DockedRimBody className="max-h-[280px] space-y-2.5 border-border/50 bg-transparent px-3.5 py-2.5 text-[12px]">
          {/* 1a. 投递状态未知核对卡 */}
          {isReconciling ? (
            <div data-slot="continuation-reconcile-card" className="space-y-2">
              <div className="flex items-start gap-2">
                <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber" strokeWidth={1.8} />
                <div className="min-w-0 space-y-0.5">
                  <p role="status" className="text-[12px] font-medium text-foreground">
                    {t('continuationDock.reconcileHeading', { target: targetChannelLabel })}
                  </p>
                  <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                    {t('continuationDock.reconcileBody')}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onViewTargetHistory ? (
                  <button
                    type="button"
                    data-slot="continuation-reconcile-view-btn"
                    onClick={onViewTargetHistory}
                    className="inline-flex h-6.5 items-center gap-1 rounded-md border border-border bg-card px-2 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
                  >
                    <ExternalLink className="size-3" strokeWidth={1.75} aria-hidden="true" />
                    <span>{t('continuationDock.reconcileViewTarget')}</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  data-slot="continuation-reconcile-abandon-btn"
                  disabled={abandoningReconcile || !onAbandonReconcile}
                  onClick={() => void handleAbandonReconcile()}
                  className="inline-flex h-6.5 items-center gap-1 rounded-md bg-muted px-2 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent disabled:pointer-events-none disabled:opacity-50"
                >
                  {abandoningReconcile ? (
                    <Loader2 className="size-3 spin-slow" aria-hidden="true" />
                  ) : null}
                  <span>{t('continuationDock.reconcileAbandon')}</span>
                </button>
              </div>
            </div>
          ) : null}

          {/* 1b. 摘要审阅与原位编辑 */}
          {isReviewing ? (
            <div data-slot="continuation-summary-review" className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="text-[12px] font-medium text-foreground">
                    {t('continuationDock.reviewHeading')}
                  </span>
                  {estimatedSummaryTokens && estimatedSummaryTokens > 0 ? (
                    <span className="text-[11px] text-muted-foreground tabular">
                      {t('continuationDock.estimatedTokens', {
                        tokens: formatTokenCount(estimatedSummaryTokens, locale),
                      })}
                    </span>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    data-slot="continuation-regenerate-btn"
                    onClick={handleRequestRegenerate}
                    className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  >
                    <RefreshCw className="size-3" strokeWidth={1.75} aria-hidden="true" />
                    <span>{t('continuationDock.regenerate')}</span>
                  </button>
                  <button
                    type="button"
                    data-slot="continuation-back-to-choose-btn"
                    onClick={handleBackToChoose}
                    className="inline-flex h-6 items-center rounded-md px-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  >
                    {t('continuationDock.switchToDirect')}
                  </button>
                </div>
              </div>

              <textarea
                ref={summaryEditorRef}
                data-slot="continuation-summary-editor"
                aria-label={t('continuationDock.summaryEditorAriaLabel')}
                rows={4}
                value={effectiveSummaryText}
                onChange={(e) => handleSummaryChange(e.target.value)}
                placeholder={t('continuationDock.summaryEditorPlaceholder')}
                className="w-full resize-y rounded-lg border border-border/80 bg-background/80 px-2.5 py-2 text-[12px] leading-relaxed text-foreground outline-none select-text focus:border-primary"
              />

              {!summaryFitsTargetBudget ? (
                <p
                  role="alert"
                  data-slot="continuation-summary-budget-warning"
                  className="text-[11.5px] text-destructive"
                >
                  {t('continuationDock.summaryBudgetWarning', { target: targetChannelLabel })}
                </p>
              ) : null}

              {confirmingRegenerate ? (
                <div
                  data-slot="continuation-regenerate-confirm"
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber/35 bg-amber/10 px-2.5 py-1.5 text-[11.5px]"
                >
                  <span className="text-foreground">{t('continuationDock.regenerateConfirmText')}</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-slot="continuation-regenerate-cancel-btn"
                      onClick={() => setConfirmingRegenerate(false)}
                      className="rounded-md px-2 py-0.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                    >
                      {t('continuationDock.keepCurrentEdits')}
                    </button>
                    <button
                      type="button"
                      data-slot="continuation-regenerate-confirm-btn"
                      onClick={handleConfirmRegenerate}
                      className="rounded-md bg-primary px-2 py-0.5 text-[11px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
                    >
                      {t('continuationDock.confirmRegenerate')}
                    </button>
                  </div>
                </div>
              ) : null}

              {!hasDraftOrAttachment && onApplyEmptyDraftSuggestion ? (
                <div
                  data-slot="continuation-empty-draft-suggestion"
                  className="flex items-center justify-between gap-2 rounded-md bg-muted/50 px-2.5 py-1.5 text-[11px] text-muted-foreground"
                >
                  <span className="flex min-w-0 items-center gap-1.5 truncate">
                    <Sparkles className="size-3 shrink-0 text-emphasis" strokeWidth={1.75} />
                    <span className="truncate">
                      {t('continuationDock.emptyDraftSuggestionPrefix', { suggestion: suggestionText })}
                    </span>
                  </span>
                  <button
                    type="button"
                    data-slot="continuation-apply-suggestion-btn"
                    onClick={() => onApplyEmptyDraftSuggestion(suggestionText)}
                    className="shrink-0 rounded bg-emphasis/12 px-1.5 py-0.5 text-[11px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/20"
                  >
                    {t('continuationDock.applySuggestion')}
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 1c. 手动展开的历史正文预览与附件勾选 */}
          {previewOpen ? (
            <div data-slot="continuation-preview-panel" className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span className="truncate">
                  {summarizeBeforeSend
                    ? t('continuationDock.previewSummaryHeader', {
                        recipient:
                          summaryRecipient?.displayLabel?.trim() ||
                          t('continuationDock.previewConfiguredSummaryModel'),
                        sameAsTargetSuffix: summarySameAsTarget
                          ? t('continuationDock.previewSameAsTarget')
                          : '',
                      })
                    : t('continuationDock.previewDirectHeader', {
                        target: targetChannelLabel,
                        model: targetModelLabel,
                      })}
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewOpen(false)}
                  className="shrink-0 cursor-pointer text-[11px] text-muted-foreground hover:text-foreground"
                >
                  {t('continuationDock.collapse')}
                </button>
              </div>

              {previewLoading && previewRecords.length === 0 ? (
                <div className="flex items-center gap-2 py-1.5 text-[11.5px] text-muted-foreground">
                  <Loader2 className="size-3.5 spin-slow text-emphasis" aria-hidden="true" />
                  <span>{t('continuationDock.loadingPreview')}</span>
                </div>
              ) : previewRecords.length > 0 ? (
                <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                  {previewRecords.map((record) => (
                    <div
                      key={record.messageId || `${record.turnNumber}-${record.role}`}
                      data-slot="continuation-preview-record"
                      className="rounded-md bg-muted/45 px-2.5 py-1.5 text-[11.5px]"
                    >
                      <div className="mb-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
                        <span className="font-medium text-foreground">
                          {t('continuationDock.previewTurnAuthor', {
                            turn: record.turnNumber,
                            author: record.authorLabel,
                          })}
                        </span>
                        {record.interrupted ? (
                          <span
                            data-slot="continuation-preview-interrupted"
                            className="rounded-sm bg-amber/15 px-1 py-0.5 text-[10px] font-medium text-amber"
                          >
                            {t('continuationDock.previewInterrupted')}
                          </span>
                        ) : null}
                      </div>
                      <p className="select-text whitespace-pre-wrap break-words leading-relaxed text-foreground/90">
                        {record.purifiedText}
                      </p>
                      {record.toolSummaries && record.toolSummaries.length > 0 ? (
                        <div className="mt-0.5 space-y-0.5 text-[10.5px] text-muted-foreground select-text">
                          {record.toolSummaries.map((summary, i) => (
                            <div key={i} className="truncate">
                              · {summary}
                            </div>
                          ))}
                        </div>
                      ) : null}
                      {record.omittedAttachments && record.omittedAttachments.length > 0 ? (
                        <div className="mt-0.5 text-[10.5px] text-muted-foreground">
                          {t('continuationDock.previewOmittedAttachments', {
                            list: record.omittedAttachments.join(locale.startsWith('zh') ? '、' : ', '),
                          })}
                        </div>
                      ) : null}
                    </div>
                  ))}
                  {previewHasMore && onLoadPreview ? (
                    <div className="flex justify-center pt-0.5">
                      <button
                        type="button"
                        data-slot="continuation-preview-load-more"
                        disabled={previewLoading}
                        onClick={() => void onLoadPreview()}
                        className="inline-flex h-6 items-center gap-1 rounded-md bg-muted px-2 text-[11px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-accent disabled:opacity-50"
                      >
                        {previewLoading ? (
                          <Loader2 className="size-3 spin-slow" aria-hidden="true" />
                        ) : null}
                        <span>{t('continuationDock.loadMore')}</span>
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : (
                <p className="text-[11.5px] text-muted-foreground">
                  {t('continuationDock.previewFallbackBody')}
                </p>
              )}

              {historyAttachments.length > 0 ? (
                <div
                  data-slot="continuation-history-attachments"
                  className="space-y-1 rounded-md bg-muted/40 p-2"
                >
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-foreground">
                    <Paperclip className="size-3 text-muted-foreground" strokeWidth={1.75} />
                    <span>{t('continuationDock.historyAttachmentsHeader')}</span>
                  </div>
                  <div className="space-y-0.5">
                    {historyAttachments.map((att) => {
                      const canCheck = att.availableLocally && att.supportedByTarget;
                      const checked = canCheck && selectedAttachmentSet.has(att.attachmentKey);
                      const reasonText = !canCheck
                        ? att.unavailableReason?.trim() ||
                          (!att.availableLocally
                            ? t('continuationDock.attachmentUnavailableLocally')
                            : t('continuationDock.attachmentUnsupportedByTarget', {
                                target: targetChannelLabel,
                              }))
                        : null;
                      return (
                        <label
                          key={att.attachmentKey}
                          data-slot="continuation-history-attachment-row"
                          data-selectable={canCheck ? 'true' : 'false'}
                          className={cn(
                            'flex items-center justify-between gap-2 rounded-sm px-1.5 py-0.5 text-[11px]',
                            canCheck
                              ? 'cursor-pointer hover:bg-muted/70'
                              : 'cursor-not-allowed opacity-60',
                          )}
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={!canCheck}
                              onChange={() => handleToggleAttachment(att)}
                              className="size-3.5 shrink-0 accent-primary"
                            />
                            <FileText
                              className="size-3 shrink-0 text-muted-foreground"
                              strokeWidth={1.75}
                              aria-hidden="true"
                            />
                            <span className="truncate text-foreground">{att.name}</span>
                            {att.sizeBytes ? (
                              <span className="shrink-0 font-mono text-[10px] text-muted-foreground tabular">
                                {formatBytesShort(att.sizeBytes)}
                              </span>
                            ) : null}
                          </span>
                          {reasonText ? (
                            <span className="shrink-0 text-[10px] text-muted-foreground">
                              {reasonText}
                            </span>
                          ) : null}
                        </label>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {exclusionParts.length > 0 ? (
                <div
                  data-slot="continuation-exclusion-summary"
                  className="text-[10.5px] leading-relaxed text-muted-foreground"
                >
                  {t('continuationDock.exclusionPrefix', { summary: exclusionParts.join(' · ') })}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 1d. 全文超预算提醒（仅超预算时精简呈现） */}
          {showOverflowBanner && fullOverflowNotice ? (
            <div
              data-slot="continuation-budget-overflow"
              className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-amber"
            >
              <span className="min-w-0 flex-1 break-words">{fullOverflowNotice}</span>
              {!isSummaryAllowed && onOpenSettings ? (
                <button
                  type="button"
                  data-slot="continuation-open-settings-btn"
                  onClick={onOpenSettings}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md bg-emphasis/12 px-2 py-0.5 text-[11px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/20"
                >
                  <Settings className="size-3" strokeWidth={1.8} aria-hidden="true" />
                  <span>{t('continuationDock.openSettings')}</span>
                </button>
              ) : null}
            </div>
          ) : null}

          {/* 1e. 仅真实阻塞性错误才呈现紧凑提示行 */}
          {showErrorBanner && errorText ? (
            <div
              role="alert"
              data-slot="continuation-error-banner"
              className="space-y-1 text-[11.5px] text-destructive"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <AlertTriangle className="size-3.5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                  <span className="break-words">{errorText}</span>
                </div>
                {errorActionLabel && onErrorAction ? (
                  <button
                    type="button"
                    data-slot="continuation-error-action-btn"
                    onClick={onErrorAction}
                    className="shrink-0 rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
                  >
                    {errorActionLabel}
                  </button>
                ) : null}
              </div>
              {technicalDetail &&
              (technicalDetail.code || technicalDetail.operationPrefix || technicalDetail.stage) ? (
                <details
                  data-slot="continuation-technical-details"
                  className="text-[10.5px] text-muted-foreground"
                >
                  <summary className="cursor-pointer select-none hover:text-foreground">
                    {t('continuationDock.technicalDetails')}
                  </summary>
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[10px] select-text">
                    {technicalDetail.code ? (
                      <span>{t('continuationDock.techCode', { code: technicalDetail.code })}</span>
                    ) : null}
                    {technicalDetail.operationPrefix ? (
                      <span>
                        {t('continuationDock.techOperation', {
                          operation: technicalDetail.operationPrefix,
                        })}
                      </span>
                    ) : null}
                    {technicalDetail.stage ? (
                      <span>{t('continuationDock.techStage', { stage: technicalDetail.stage })}</span>
                    ) : null}
                  </div>
                </details>
              ) : null}
            </div>
          ) : null}
        </DockedRimBody>
      ) : null}

      {/* 2. 常驻单行极简顶沿轨：目标模型 + 单开关（关=直接发送 / 开=总结后继续） + 取消 */}
      <DockedRimRow
        data-slot="continuation-rim-row"
        className="min-w-0 gap-2 py-2"
      >
        <div
          data-slot="continuation-route"
          title={routeTooltip}
          className="flex min-w-0 flex-1 items-center gap-2"
        >
          {isSending || isGenerating || isPreparingPreview ? (
            <Loader2
              className="size-3.5 shrink-0 spin-slow text-emphasis"
              strokeWidth={1.9}
              aria-hidden="true"
            />
          ) : isReconciling ? (
            <ShieldAlert
              className="size-3.5 shrink-0 text-amber"
              strokeWidth={1.9}
              aria-hidden="true"
            />
          ) : showErrorBanner ? (
            <AlertTriangle
              className="size-3.5 shrink-0 text-destructive"
              strokeWidth={1.9}
              aria-hidden="true"
            />
          ) : (
            <ArrowRightLeft
              className="size-3.5 shrink-0 text-emphasis"
              strokeWidth={1.9}
              aria-hidden="true"
            />
          )}

          {isSending ? (
            <span
              data-slot="continuation-sending-status"
              role="status"
              aria-live="polite"
              className="truncate font-medium text-emphasis"
            >
              {sendingStatusText}
            </span>
          ) : isGenerating ? (
            <span
              data-slot="continuation-summary-progress"
              role="status"
              aria-live="polite"
              className="truncate font-medium text-emphasis"
            >
              {generatingStatusText}
            </span>
          ) : (
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 text-muted-foreground">{t('continuationDock.switchTo')}</span>
              <span className="truncate font-medium text-foreground">
                {targetChannelLabel} · {targetModelLabel}
              </span>
              {compactMetaLabel ? (
                <span
                  data-slot="continuation-live-region"
                  role="status"
                  aria-live="polite"
                  className={cn(
                    'hidden truncate text-[11px] sm:inline',
                    localDraftHint || submitInterceptHint
                      ? 'text-amber'
                      : 'text-muted-foreground',
                  )}
                >
                  · {compactMetaLabel}
                </span>
              ) : null}
            </div>
          )}
        </div>

        {/* 右侧极简操作组：按需轻动作 + 单开关（关=直发 / 开=总结） + 低调预览 + 取消 */}
        <div className="flex shrink-0 items-center gap-2">
          {!isSending && !isGenerating && !isReconciling ? (
            <>
              {isReviewing ? (
                <button
                  ref={primaryButtonRef}
                  type="button"
                  data-slot="continuation-primary-btn"
                  disabled={!canCommitReviewSummary}
                  onClick={() => void submitFromComposer()}
                  className="inline-flex h-6 items-center rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:pointer-events-none disabled:opacity-45"
                >
                  {t('continuationDock.sendSummary')}
                </button>
              ) : summarizeBeforeSend && isSummaryAllowed && !isWaitingIdle && !isPreparingPreview ? (
                <button
                  ref={primaryButtonRef}
                  type="button"
                  data-slot="continuation-primary-btn"
                  onClick={() => void onGenerateSummary?.()}
                  className="inline-flex h-6 items-center gap-1 rounded-md bg-emphasis/12 px-2 text-[11.5px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/20"
                >
                  <Sparkles className="size-3" strokeWidth={1.8} aria-hidden="true" />
                  <span>{t('continuationDock.generateSummary')}</span>
                </button>
              ) : null}

              {!isSummaryAllowed && onOpenSettings && !showOverflowBanner ? (
                <button
                  type="button"
                  data-slot="continuation-open-settings-btn"
                  onClick={onOpenSettings}
                  title={summaryBlockedReason?.trim() || t('continuationDock.hintNoSummaryModel')}
                  className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                >
                  <Settings className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('continuationDock.configureSummary')}</span>
                </button>
              ) : null}

              {/* 核心单开关：关=默认直接发送，开=总结后继续 */}
              <div
                className={cn(
                  'inline-flex items-center gap-1.5',
                  (!isSummaryAllowed && !summarizeBeforeSend) && 'opacity-50',
                )}
                title={
                  !isSummaryAllowed
                    ? summaryBlockedReason?.trim() || t('continuationDock.hintNoSummaryModel')
                    : summarizeBeforeSend
                      ? t('continuationDock.switchTitleActive')
                      : t('continuationDock.switchTitleInactive')
                }
              >
                <button
                  ref={summarySwitchRef}
                  type="button"
                  role="switch"
                  aria-checked={summarizeBeforeSend}
                  aria-label={t('continuationDock.summarySwitchAriaLabel')}
                  data-slot="continuation-summary-switch"
                  disabled={
                    (!isSummaryAllowed && !summarizeBeforeSend) ||
                    (!isFullAllowed && summarizeBeforeSend)
                  }
                  onClick={handleToggleSummarySwitch}
                  className={cn(
                    'relative inline-flex h-4 w-7 shrink-0 items-center rounded-full border p-0.5 tx-fast cursor-pointer disabled:cursor-not-allowed disabled:opacity-55',
                    summarizeBeforeSend
                      ? 'border-primary bg-primary'
                      : 'border-input bg-background/70',
                  )}
                >
                  <span
                    className={cn(
                      'block size-2.5 rounded-full shadow-2xs transition-transform duration-150',
                      summarizeBeforeSend
                        ? 'translate-x-3 bg-primary-foreground'
                        : 'translate-x-0 bg-muted-foreground/80',
                    )}
                  />
                </button>
                <span
                  onClick={handleToggleSummarySwitch}
                  className={cn(
                    'text-[11.5px] leading-none tx-fast',
                    (!isSummaryAllowed && !summarizeBeforeSend)
                      ? 'cursor-not-allowed text-muted-foreground'
                      : summarizeBeforeSend
                        ? 'cursor-pointer font-medium text-emphasis'
                        : 'cursor-pointer text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t('continuationDock.summarySwitchLabel')}
                </span>
              </div>

              {/* 低调按需查看历史正文与附件 */}
              {!isWaitingIdle ? (
                <button
                  type="button"
                  data-slot="continuation-preview-toggle"
                  aria-expanded={previewOpen}
                  aria-label={t('continuationDock.previewToggleAriaLabel')}
                  title={t('continuationDock.previewToggleTitle')}
                  onClick={handleTogglePreview}
                  className={cn(
                    'inline-flex size-6 items-center justify-center rounded-md tx-fast cursor-pointer',
                    previewOpen
                      ? 'bg-emphasis/12 text-emphasis'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  <FileText className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                </button>
              ) : null}
            </>
          ) : null}

          {!isReconciling ? (
            <button
              type="button"
              data-slot="continuation-cancel-btn"
              disabled={isSending}
              aria-label={t('continuationDock.cancelAriaLabel')}
              title={t('continuationDock.cancelAriaLabel')}
              onClick={handleCancel}
              className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
            >
              <X className="size-3.5" strokeWidth={1.85} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </DockedRimRow>
    </div>
  );

  if (bare) {
    return dockContent;
  }

  return (
    <DockedRim
      surface="glass"
      tone={isReconciling ? 'amber' : showErrorBanner ? 'destructive' : 'default'}
      className={className}
    >
      {dockContent}
    </DockedRim>
  );
});
ContinuationConfirmDock.displayName = 'ContinuationConfirmDock';
