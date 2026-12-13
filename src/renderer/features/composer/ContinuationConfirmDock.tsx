/**
 * `[Renderer]` 跨渠道对话接续贴附式双路径确认面板（挂载于 `ComposerBar.topDockSlot`）。
 *
 * @remarks
 * 严格遵循 `design/0050 §2.2`、`§2.3`（`spec/0007` 双栏文案隔离）、`spec/0008` 与 `spec/0015`：
 * - 首次展开绝不预选接续方式，不记忆跨渠道外发授权；
 * - 100% 语义 Token、同心圆角（无 `<hr>` 硬割裂线）、容器宽度 `< 560px` 自动纵排；
 * - 所有 Hook 置于顶层（`incidents/0004`），输入法组合态（`isComposing`）屏蔽快捷键，
 *   `Esc` 按「二次确认 → 预览折叠 → 摘要审阅退回选择 → 关闭面板」逐层退出。
 */

import * as React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronRight,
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
import { cn } from '@/lib/utils';

// ==============================
// 导出属性契约与领域类型
// ==============================

export type ContinuationDockModeChoice = 'full' | 'summary' | null;

export type ContinuationDockReason =
  | 'cross_provider'
  | 'recipient_changed'
  | 'context_reset_required'
  | 'CONTINUATION_REASON_CROSS_PROVIDER'
  | 'CONTINUATION_REASON_RECIPIENT_CHANGED'
  | 'CONTINUATION_REASON_CONTEXT_RESET_REQUIRED'
  | string;

export type ContinuationDockPhase =
  | 'preparing_preview'
  | 'choose'
  | 'generating_summary'
  | 'review_summary'
  | 'sending_preparing'
  | 'sending_opening'
  | 'sending_dispatching'
  | 'reconcile_required'
  | 'error';

export interface ContinuationDockRecipient {
  readonly displayLabel: string;
  readonly providerLabel?: string;
  readonly accountAlias?: string;
  readonly recipientFingerprint?: string;
}

export interface ContinuationDockBudget {
  readonly known: boolean;
  readonly contextWindowTokens?: number;
  readonly availableInputTokens?: number;
  readonly estimatedFullTokens: number;
  readonly estimatedDraftTokens?: number;
  readonly fitsFullTranscript: boolean;
  readonly overflowTokens?: number;
}

export interface ContinuationDockExclusionSummary {
  readonly hiddenThinkingCount?: number;
  readonly rolledBackMessageCount?: number;
  readonly omittedAttachmentCount?: number;
  readonly redactedSecretCount?: number;
  readonly strippedSystemCount?: number;
}

export interface ContinuationDockAttachmentCandidate {
  readonly attachmentKey: string;
  readonly messageId?: string;
  readonly turnNumber?: number;
  readonly name: string;
  readonly mimeType?: string;
  readonly sizeBytes?: number;
  readonly availableLocally: boolean;
  readonly supportedByTarget: boolean;
  readonly unavailableReason?: string;
}

export interface ContinuationDockPreviewRecord {
  readonly turnNumber: number;
  readonly messageId: string;
  readonly role: 'user' | 'assistant' | 'system' | string;
  readonly authorLabel: string;
  readonly purifiedText: string;
  readonly interrupted?: boolean;
  readonly toolSummaries?: readonly string[];
  readonly omittedAttachments?: readonly string[];
}

export interface ContinuationDockSummaryProgress {
  readonly completedChunks: number;
  readonly totalChunks: number;
  readonly stageLabel?: string;
}

export interface ContinuationDockTechnicalDetail {
  readonly code?: string;
  readonly operationPrefix?: string;
  readonly stage?: string;
}

export interface ContinuationConfirmDockHandle {
  /** 将焦点引导至接续确认面板的当前首要交互控件（供输入栏拦截回车/发送时调用）。 */
  readonly focusPrimaryControl: () => void;
}

export interface ContinuationConfirmDockProps {
  /** 面板实例键（如 `previewId` 或目标变更序号）；变化时强制重置方式选择，严禁预选或沿用上次授权。 */
  readonly instanceKey?: string;
  /** 触发接续确认的原因类型。 */
  readonly reason?: ContinuationDockReason;
  /** 源渠道显示名（如 `Codex`）。 */
  readonly sourceChannelLabel: string;
  /** 源模型显示名（如 `GPT-5`）。 */
  readonly sourceModelLabel: string;
  /** 目标渠道显示名（如 `Pi`）。 */
  readonly targetChannelLabel: string;
  /** 目标模型显示名（如 `Claude Sonnet`）。 */
  readonly targetModelLabel: string;
  /** 目标接收方脱敏披露信息（服务商与账号别名）。 */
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
  /** 当前面板阶段（缺省 `'choose'`）。 */
  readonly phase?: ContinuationDockPhase;
  /** 摘要生成中的流式分片进度。 */
  readonly summaryProgress?: ContinuationDockSummaryProgress | null;
  /** 服务端生成的原始摘要草案（用于检测用户手改并在重新生成前二次确认）。 */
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
  /** 面向用户的脱敏错误或状态提示。 */
  readonly errorText?: string | null;
  /** 错误态附带的快捷恢复动作文案（如「重新核对」）。 */
  readonly errorActionLabel?: string;
  /** 点击错误态快捷恢复动作回调。 */
  readonly onErrorAction?: () => void;
  /** L3 折叠区可选脱敏技术详情（仅安全分类码、短前缀与阶段名）。 */
  readonly technicalDetail?: ContinuationDockTechnicalDetail | null;
  /** 点击取消切换或按 Esc 关闭面板时回调。 */
  readonly onCancel: (info: { readonly hadGeneratedSummary: boolean }) => void;
  /** 从摘要审阅阶段返回方式选择时回调（可选）。 */
  readonly onBackToChoose?: () => void;
  /** 点击「生成摘要」或确认「重新生成」时回调。 */
  readonly onGenerateSummary?: () => Promise<void> | void;
  /** 点击「发送全文并切换到〔目标〕」时回调。 */
  readonly onCommitFull?: (payload: {
    readonly selectedHistoryAttachmentKeys: readonly string[];
  }) => Promise<void> | void;
  /** 点击「发送摘要并切换到〔目标〕」时回调。 */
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
  /** 选择方式变更通知（可选）。 */
  readonly onSelectionChange?: (mode: ContinuationDockModeChoice) => void;
  /** 取消面板后请求恢复下方编辑器焦点回调。 */
  readonly onRestoreComposerFocus?: () => void;
  /** 外部拦截提交时的提示文案（如在输入区按回车但未确认）。 */
  readonly submitInterceptHint?: string | null;
  /** 自定义外层类名。 */
  readonly className?: string;
}

// ==============================
// 私有文案与格式化辅助
// ==============================

const DEFAULT_EMPTY_DRAFT_SUGGESTION = '请从上一轮停下的地方继续。';

function isContextResetReason(reason?: ContinuationDockReason): boolean {
  return (
    reason === 'context_reset_required' ||
    reason === 'CONTINUATION_REASON_CONTEXT_RESET_REQUIRED'
  );
}

function isSendingPhase(phase: ContinuationDockPhase): boolean {
  return (
    phase === 'sending_preparing' ||
    phase === 'sending_opening' ||
    phase === 'sending_dispatching'
  );
}

function formatTokenCount(tokens: number): string {
  const safe = Number.isFinite(tokens) && tokens > 0 ? Math.round(tokens) : 0;
  if (safe >= 10000) {
    return `${(safe / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return safe.toLocaleString('en-US');
}

function formatBytesShort(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function buildExclusionParts(exclusions?: ContinuationDockExclusionSummary | null): string[] {
  if (!exclusions) return [];
  const parts: string[] = [];
  if (exclusions.hiddenThinkingCount && exclusions.hiddenThinkingCount > 0) {
    parts.push(`已排除 ${exclusions.hiddenThinkingCount} 段隐藏思考`);
  }
  if (exclusions.rolledBackMessageCount && exclusions.rolledBackMessageCount > 0) {
    parts.push(`已排除 ${exclusions.rolledBackMessageCount} 条已回退消息`);
  }
  if (exclusions.omittedAttachmentCount && exclusions.omittedAttachmentCount > 0) {
    parts.push(`默认未携带 ${exclusions.omittedAttachmentCount} 个历史附件`);
  }
  if (exclusions.redactedSecretCount && exclusions.redactedSecretCount > 0) {
    parts.push(`已脱敏 ${exclusions.redactedSecretCount} 处敏感信息`);
  }
  if (exclusions.strippedSystemCount && exclusions.strippedSystemCount > 0) {
    parts.push(`已过滤 ${exclusions.strippedSystemCount} 条系统指令`);
  }
  return parts;
}

// ==============================
// 导出贴附式双路径接续确认面板组件
// ==============================

export const ContinuationConfirmDock = React.forwardRef<
  ContinuationConfirmDockHandle,
  ContinuationConfirmDockProps
>(function ContinuationConfirmDock(
  {
    instanceKey = 'default',
    reason = 'cross_provider',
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
    className,
  },
  ref,
) {
  // 首次展开绝不预选；instanceKey 变更时重置本地状态，严禁跨次记忆授权。
  const [selectedMode, setSelectedMode] = React.useState<ContinuationDockModeChoice>(null);
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [previewRequested, setPreviewRequested] = React.useState(false);
  const [internalAttachmentKeys, setInternalAttachmentKeys] = React.useState<readonly string[]>([]);
  const [internalSummaryText, setInternalSummaryText] = React.useState(generatedSummaryText);
  const [localReviewDismissed, setLocalReviewDismissed] = React.useState(false);
  const [confirmingRegenerate, setConfirmingRegenerate] = React.useState(false);
  const [abandoningReconcile, setAbandoningReconcile] = React.useState(false);

  const fullRadioRef = React.useRef<HTMLInputElement | null>(null);
  const summaryRadioRef = React.useRef<HTMLInputElement | null>(null);
  const summaryEditorRef = React.useRef<HTMLTextAreaElement | null>(null);
  const primaryButtonRef = React.useRef<HTMLButtonElement | null>(null);

  React.useEffect(() => {
    setSelectedMode(null);
    setPreviewOpen(false);
    setPreviewRequested(false);
    setInternalAttachmentKeys([]);
    setConfirmingRegenerate(false);
    setLocalReviewDismissed(false);
  }, [instanceKey]);

  React.useEffect(() => {
    if (controlledSummaryText === undefined) {
      setInternalSummaryText(generatedSummaryText);
    }
    setConfirmingRegenerate(false);
  }, [controlledSummaryText, generatedSummaryText]);

  React.useEffect(() => {
    if (phase === 'review_summary') {
      setLocalReviewDismissed(false);
      setSelectedMode('summary');
    } else if (phase === 'generating_summary') {
      setSelectedMode('summary');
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

  const budgetExceedsFull = Boolean(
    targetBudget && targetBudget.known && !targetBudget.fitsFullTranscript,
  );
  const isFullAllowed =
    fullTranscriptAvailable !== undefined ? fullTranscriptAvailable && !budgetExceedsFull : !budgetExceedsFull;
  const isSummaryAllowed = summaryAvailable !== false;

  const hasDraftOrAttachment = Boolean(draftText.trim()) || hasNewAttachments;
  const suggestionText = (emptyDraftSuggestion || DEFAULT_EMPTY_DRAFT_SUGGESTION).trim();
  const isSending = isSendingPhase(effectivePhase);
  const isReconciling = effectivePhase === 'reconcile_required';
  const isGenerating = effectivePhase === 'generating_summary';
  const isReviewing = effectivePhase === 'review_summary';
  const isPreparingPreview = effectivePhase === 'preparing_preview';
  const isChoosing = effectivePhase === 'choose' || effectivePhase === 'error';

  const hasEditedSummary =
    Boolean(generatedSummaryText.trim()) &&
    effectiveSummaryText.trim() !== generatedSummaryText.trim();

  const hadGeneratedSummary = Boolean(generatedSummaryText.trim() || effectiveSummaryText.trim());

  React.useImperativeHandle(
    ref,
    () => ({
      focusPrimaryControl: () => {
        if (isReviewing && summaryEditorRef.current) {
          summaryEditorRef.current.focus();
          return;
        }
        if (selectedMode === null) {
          if (isFullAllowed && fullRadioRef.current) {
            fullRadioRef.current.focus();
            return;
          }
          if (isSummaryAllowed && summaryRadioRef.current) {
            summaryRadioRef.current.focus();
            return;
          }
        }
        primaryButtonRef.current?.focus();
      },
    }),
    [isFullAllowed, isReviewing, isSummaryAllowed, selectedMode],
  );

  const handleSelectMode = React.useCallback(
    (next: 'full' | 'summary') => {
      if (next === 'full' && !isFullAllowed) return;
      if (next === 'summary' && !isSummaryAllowed) return;
      setSelectedMode(next);
      onSelectionChange?.(next);
    },
    [isFullAllowed, isSummaryAllowed, onSelectionChange],
  );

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
    setSelectedMode('summary');
    onBackToChoose?.();
  }, [onBackToChoose]);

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

  const handlePrimaryAction = React.useCallback(() => {
    if (isSending || isGenerating || isPreparingPreview || isReconciling) return;
    if (isReviewing) {
      if (!effectiveSummaryText.trim() || !hasDraftOrAttachment || !summaryFitsTargetBudget) return;
      void onCommitSummary?.({
        summaryText: effectiveSummaryText,
        selectedHistoryAttachmentKeys: selectedAttachmentKeys,
      });
      return;
    }
    if (selectedMode === 'full') {
      if (!isFullAllowed || !hasDraftOrAttachment) return;
      void onCommitFull?.({
        selectedHistoryAttachmentKeys: selectedAttachmentKeys,
      });
      return;
    }
    if (selectedMode === 'summary') {
      if (!isSummaryAllowed) return;
      if (effectiveSummaryText.trim() && localReviewDismissed) {
        setLocalReviewDismissed(false);
        return;
      }
      void onGenerateSummary?.();
    }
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
    localReviewDismissed,
    onCommitFull,
    onCommitSummary,
    onGenerateSummary,
    selectedAttachmentKeys,
    selectedMode,
    summaryFitsTargetBudget,
  ]);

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

  // 派生文案（严格对齐 design/0050 §2.3 左栏）
  const headingText = isContextResetReason(reason)
    ? '换用新模型后，如何接续对话？'
    : '即将切换渠道';

  const fullOverflowNotice = React.useMemo(() => {
    if (isFullAllowed) return null;
    if (fullTranscriptBlockedReason && fullTranscriptBlockedReason.trim()) {
      return fullTranscriptBlockedReason.trim();
    }
    const overflow = targetBudget?.overflowTokens ?? 0;
    if (overflow > 0) {
      return `全部对话超出${targetChannelLabel}当前上下文上限（约超出 ${formatTokenCount(overflow)} 词元），请改用摘要接续或新开对话。`;
    }
    return `全部对话超出${targetChannelLabel}当前上下文上限，请改用摘要接续或新开对话。`;
  }, [fullTranscriptBlockedReason, isFullAllowed, targetBudget?.overflowTokens, targetChannelLabel]);

  const fullCardSubtitle = React.useMemo(() => {
    const turnCount = Math.max(0, includedTurnCount);
    if (targetBudget && targetBudget.known) {
      const totalTokens =
        (targetBudget.estimatedFullTokens || 0) + (targetBudget.estimatedDraftTokens || 0);
      return `携带全部 ${turnCount} 轮对话原文和新消息 · 约 ${formatTokenCount(totalTokens)} 词元`;
    }
    return `携带全部 ${turnCount} 轮对话原文和新消息 · 上下文上限未知`;
  }, [includedTurnCount, targetBudget]);

  const disclosureNotice = React.useMemo(() => {
    if (selectedMode === 'full') {
      return `${targetChannelLabel}将收到这 ${Math.max(0, includedTurnCount)} 轮对话的全部正文和新消息。`;
    }
    if (selectedMode === 'summary') {
      const summaryLabel = summaryRecipient?.displayLabel?.trim() || '已配置的摘要模型';
      const base = `摘要服务「${summaryLabel}」将读取截至本轮的对话原文。新消息不会参与总结。`;
      return summarySameAsTarget ? `${base}该服务生成摘要时也会收到原文。` : base;
    }
    return null;
  }, [
    includedTurnCount,
    selectedMode,
    summaryRecipient?.displayLabel,
    summarySameAsTarget,
    targetChannelLabel,
  ]);

  const sendingStatusText = React.useMemo(() => {
    if (effectivePhase === 'sending_preparing') return '正在整理对话…';
    if (effectivePhase === 'sending_opening') return `正在连接 ${targetChannelLabel}…`;
    if (effectivePhase === 'sending_dispatching') return `正在发送给 ${targetChannelLabel}…`;
    return '';
  }, [effectivePhase, targetChannelLabel]);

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
      return `正在总结第 ${current}/${summaryProgress.totalChunks} 批…`;
    }
    return `正在总结第 1–${Math.max(1, includedTurnCount)} 轮…`;
  }, [includedTurnCount, isGenerating, summaryProgress]);

  const primaryButtonLabel = React.useMemo(() => {
    if (isPreparingPreview) return '正在准备…';
    if (isSending) return '发送中…';
    if (isGenerating) return '正在总结…';
    if (isReviewing) return `发送摘要并切换到 ${targetChannelLabel}`;
    if (selectedMode === 'full') return `发送全文并切换到 ${targetChannelLabel}`;
    if (selectedMode === 'summary') return '生成摘要';
    return '选择接续方式';
  }, [isGenerating, isPreparingPreview, isReviewing, isSending, selectedMode, targetChannelLabel]);

  const primaryButtonDisabled = React.useMemo(() => {
    if (isPreparingPreview || isSending || isGenerating || isReconciling) return true;
    if (isReviewing) {
      return !effectiveSummaryText.trim() || !hasDraftOrAttachment || !summaryFitsTargetBudget;
    }
    if (selectedMode === 'full') {
      return !isFullAllowed || !hasDraftOrAttachment;
    }
    if (selectedMode === 'summary') {
      return !isSummaryAllowed;
    }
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
    selectedMode,
    summaryFitsTargetBudget,
  ]);

  const exclusionParts = React.useMemo(() => buildExclusionParts(exclusions), [exclusions]);

  const liveAnnouncement =
    errorText ||
    sendingStatusText ||
    generatingStatusText ||
    (isReconciling
      ? `正在确认 ${targetChannelLabel} 是否已收到消息，暂勿重复发送`
      : submitInterceptHint || '');

  return (
    <section
      data-slot="continuation-confirm-dock"
      data-phase={effectivePhase}
      data-selected-mode={selectedMode ?? 'none'}
      aria-label={headingText}
      onKeyDown={handleKeyDown}
      className={cn(
        '@container w-full rounded-xl border border-border/90 bg-card/95 p-3.5 text-[12.5px] text-foreground shadow-sm select-none',
        className,
      )}
    >
      {/* 1. 抬头与取消切换 */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <h2
            data-slot="continuation-heading"
            className="text-[14px] font-semibold leading-snug text-foreground"
          >
            {headingText}
          </h2>
          <div
            data-slot="continuation-route"
            className="flex flex-wrap items-center gap-1.5 text-[12.5px] leading-snug"
          >
            <span className="text-muted-foreground">
              {sourceChannelLabel} · {sourceModelLabel}
            </span>
            <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="font-medium text-primary">
              {targetChannelLabel} · {targetModelLabel}
            </span>
          </div>
          {targetRecipient?.displayLabel ? (
            <div
              data-slot="continuation-recipient"
              className="text-[11.5px] text-muted-foreground"
            >
              接收方 {targetRecipient.displayLabel}
            </div>
          ) : null}
        </div>

        {!isReconciling ? (
          <button
            type="button"
            data-slot="continuation-cancel-btn"
            disabled={isSending}
            onClick={handleCancel}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[12px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
          >
            <span>取消切换</span>
            <X className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {/* 2. 投递状态未知核对卡（reconcile_required） */}
      {isReconciling ? (
        <div
          data-slot="continuation-reconcile-card"
          className="mt-3 space-y-2.5 rounded-lg border border-amber/35 bg-amber/10 p-3"
        >
          <div className="flex items-start gap-2">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber" strokeWidth={1.8} />
            <div className="min-w-0 space-y-1">
              <p role="status" className="text-[12.5px] font-medium text-foreground">
                正在确认 {targetChannelLabel} 是否已收到消息，暂勿重复发送
              </p>
              <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                目标可能已收到本次消息，重复发送可能产生额外消耗。
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {onViewTargetHistory ? (
              <button
                type="button"
                data-slot="continuation-reconcile-view-btn"
                onClick={onViewTargetHistory}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2.5 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
              >
                <ExternalLink className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>查看目标记录</span>
              </button>
            ) : null}
            <button
              type="button"
              data-slot="continuation-reconcile-abandon-btn"
              disabled={abandoningReconcile || !onAbandonReconcile}
              onClick={() => void handleAbandonReconcile()}
              className="inline-flex h-7 items-center gap-1 rounded-md bg-muted px-2.5 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent disabled:pointer-events-none disabled:opacity-50"
            >
              {abandoningReconcile ? (
                <Loader2 className="size-3.5 spin-slow" aria-hidden="true" />
              ) : null}
              <span>结束核对，保留原渠道</span>
            </button>
          </div>
        </div>
      ) : null}

      {/* 3. 准备预览中 */}
      {isPreparingPreview ? (
        <div
          data-slot="continuation-preparing-preview"
          role="status"
          className="mt-3 flex items-center gap-2 rounded-lg bg-muted/55 px-3 py-2.5 text-[12px] text-muted-foreground"
        >
          <Loader2 className="size-3.5 shrink-0 spin-slow text-primary" aria-hidden="true" />
          <span>正在整理对话范围与预算…</span>
        </div>
      ) : null}

      {/* 4. 双路径单选卡（容器 < 560px 自动纵排，首次展开绝不预选） */}
      {isChoosing ? (
        <div className="mt-3 space-y-2.5">
          <fieldset
            data-slot="continuation-mode-fieldset"
            aria-label="选择接续方式"
            className="grid grid-cols-1 gap-2.5 @[560px]:grid-cols-2"
          >
            {/* 选项一：直接发送，接续对话 */}
            <label
              data-slot="continuation-mode-card-full"
              data-selected={selectedMode === 'full' ? 'true' : 'false'}
              data-disabled={!isFullAllowed ? 'true' : 'false'}
              className={cn(
                'flex items-start gap-2.5 rounded-lg border p-3 transition-colors duration-150',
                !isFullAllowed
                  ? 'cursor-not-allowed border-border/60 bg-muted/35 opacity-75'
                  : selectedMode === 'full'
                    ? 'cursor-pointer border-primary bg-primary/10'
                    : 'cursor-pointer border-border/80 bg-muted/30 hover:border-primary/50 hover:bg-muted/50',
              )}
            >
              <input
                ref={fullRadioRef}
                type="radio"
                name={`continuation-mode-${instanceKey}`}
                value="full"
                data-slot="continuation-mode-radio-full"
                checked={selectedMode === 'full'}
                disabled={!isFullAllowed}
                onChange={() => handleSelectMode('full')}
                className="mt-0.5 size-4 shrink-0 accent-primary"
              />
              <span className="min-w-0 flex-1 space-y-1">
                <span className="block text-[13px] font-medium text-foreground">
                  直接发送，接续对话
                </span>
                <span className="block text-[11.5px] leading-relaxed text-muted-foreground">
                  {fullCardSubtitle}
                </span>
                {fullOverflowNotice ? (
                  <span
                    data-slot="continuation-budget-overflow"
                    className="block text-[11.5px] leading-relaxed text-destructive"
                  >
                    {fullOverflowNotice}
                  </span>
                ) : null}
              </span>
            </label>

            {/* 选项二：总结当前轮次后继续 */}
            <label
              data-slot="continuation-mode-card-summary"
              data-selected={selectedMode === 'summary' ? 'true' : 'false'}
              data-disabled={!isSummaryAllowed ? 'true' : 'false'}
              className={cn(
                'flex items-start gap-2.5 rounded-lg border p-3 transition-colors duration-150',
                !isSummaryAllowed
                  ? 'cursor-not-allowed border-border/60 bg-muted/35 opacity-80'
                  : selectedMode === 'summary'
                    ? 'cursor-pointer border-primary bg-primary/10'
                    : 'cursor-pointer border-border/80 bg-muted/30 hover:border-primary/50 hover:bg-muted/50',
              )}
            >
              <input
                ref={summaryRadioRef}
                type="radio"
                name={`continuation-mode-${instanceKey}`}
                value="summary"
                data-slot="continuation-mode-radio-summary"
                checked={selectedMode === 'summary'}
                disabled={!isSummaryAllowed}
                onChange={() => handleSelectMode('summary')}
                className="mt-0.5 size-4 shrink-0 accent-primary"
              />
              <span className="min-w-0 flex-1 space-y-1">
                <span className="block text-[13px] font-medium text-foreground">
                  总结当前轮次后继续
                </span>
                <span className="block text-[11.5px] leading-relaxed text-muted-foreground">
                  先生成摘要，确认后再发送给 {targetChannelLabel}
                </span>
                {!isSummaryAllowed ? (
                  <span
                    data-slot="continuation-summary-unconfigured"
                    className="flex flex-wrap items-center gap-2 pt-0.5 text-[11.5px] text-amber"
                  >
                    <span>{summaryBlockedReason?.trim() || '尚未设置摘要模型'}</span>
                    {onOpenSettings ? (
                      <button
                        type="button"
                        data-slot="continuation-open-settings-btn"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          onOpenSettings();
                        }}
                        className="inline-flex items-center gap-1 rounded-sm bg-primary/12 px-1.5 py-0.5 text-[11px] font-medium text-primary tx-fast cursor-pointer hover:bg-primary/20"
                      >
                        <Settings className="size-3" strokeWidth={1.8} aria-hidden="true" />
                        <span>前往设置</span>
                      </button>
                    ) : null}
                  </span>
                ) : null}
              </span>
            </label>
          </fieldset>

          {/* 隐私与接收方披露说明 */}
          {disclosureNotice ? (
            <p
              data-slot="continuation-disclosure-notice"
              className="text-[11.5px] leading-relaxed text-muted-foreground"
            >
              {disclosureNotice}
            </p>
          ) : null}

          {/* 可折叠全文分页预览 + 历史附件清单 + 脱敏统计 */}
          <div className="space-y-2">
            <button
              type="button"
              data-slot="continuation-preview-toggle"
              aria-expanded={previewOpen}
              onClick={handleTogglePreview}
              className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-[12px] font-medium text-primary tx-fast cursor-pointer hover:bg-primary/10"
            >
              {previewOpen ? (
                <ChevronDown className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
              ) : (
                <ChevronRight className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
              )}
              <span>
                {selectedMode === 'summary'
                  ? '查看将交给摘要服务的原文'
                  : '查看将发送的历史内容'}
              </span>
            </button>

            {previewOpen ? (
              <div
                data-slot="continuation-preview-panel"
                className="space-y-2.5 rounded-lg border border-border/75 bg-muted/35 p-3"
              >
                {previewLoading && previewRecords.length === 0 ? (
                  <div className="flex items-center gap-2 py-2 text-[12px] text-muted-foreground">
                    <Loader2 className="size-3.5 spin-slow text-primary" aria-hidden="true" />
                    <span>正在加载历史正文预览…</span>
                  </div>
                ) : previewRecords.length > 0 ? (
                  <div className="max-h-52 space-y-2 overflow-y-auto pr-1">
                    {previewRecords.map((record) => (
                      <div
                        key={record.messageId || `${record.turnNumber}-${record.role}`}
                        data-slot="continuation-preview-record"
                        className="rounded-md bg-card/85 px-2.5 py-2 text-[12px]"
                      >
                        <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span className="font-medium text-foreground">
                            第 {record.turnNumber} 轮 · {record.authorLabel}
                          </span>
                          {record.interrupted ? (
                            <span
                              data-slot="continuation-preview-interrupted"
                              className="rounded-sm bg-amber/15 px-1.5 py-0.5 text-[10.5px] font-medium text-amber"
                            >
                              [本轮回答已中断]
                            </span>
                          ) : null}
                        </div>
                        <p className="select-text whitespace-pre-wrap break-words leading-relaxed text-foreground/90">
                          {record.purifiedText}
                        </p>
                        {record.toolSummaries && record.toolSummaries.length > 0 ? (
                          <div className="mt-1 space-y-0.5 text-[11px] text-muted-foreground select-text">
                            {record.toolSummaries.map((summary, i) => (
                              <div key={i} className="truncate">
                                · {summary}
                              </div>
                            ))}
                          </div>
                        ) : null}
                        {record.omittedAttachments && record.omittedAttachments.length > 0 ? (
                          <div className="mt-1 text-[11px] text-muted-foreground">
                            未携带附件：{record.omittedAttachments.join('、')}
                          </div>
                        ) : null}
                      </div>
                    ))}
                    {previewHasMore && onLoadPreview ? (
                      <div className="flex justify-center pt-1">
                        <button
                          type="button"
                          data-slot="continuation-preview-load-more"
                          disabled={previewLoading}
                          onClick={() => void onLoadPreview()}
                          className="inline-flex h-6 items-center gap-1 rounded-md bg-card px-2.5 text-[11.5px] font-medium text-primary tx-fast cursor-pointer hover:bg-accent disabled:opacity-50"
                        >
                          {previewLoading ? (
                            <Loader2 className="size-3 spin-slow" aria-hidden="true" />
                          ) : null}
                          <span>加载更多历史内容</span>
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <p className="text-[11.5px] text-muted-foreground">
                    将包含截至本轮的有效对话正文，另附下方新消息。
                  </p>
                )}

                {/* 历史附件候选清单（默认未携带，仅本机可用且目标支持时开放勾选） */}
                {historyAttachments.length > 0 ? (
                  <div
                    data-slot="continuation-history-attachments"
                    className="space-y-1.5 rounded-md bg-card/70 p-2.5"
                  >
                    <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-foreground">
                      <Paperclip className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
                      <span>历史附件默认未携带</span>
                    </div>
                    <div className="space-y-1">
                      {historyAttachments.map((att) => {
                        const canCheck = att.availableLocally && att.supportedByTarget;
                        const checked = canCheck && selectedAttachmentSet.has(att.attachmentKey);
                        const reasonText = !canCheck
                          ? att.unavailableReason?.trim() ||
                            (!att.availableLocally
                              ? '本机文件已不可用'
                              : `${targetChannelLabel}不支持此类附件`)
                          : null;
                        return (
                          <label
                            key={att.attachmentKey}
                            data-slot="continuation-history-attachment-row"
                            data-selectable={canCheck ? 'true' : 'false'}
                            className={cn(
                              'flex items-center justify-between gap-2 rounded-sm px-1.5 py-1 text-[11.5px]',
                              canCheck
                                ? 'cursor-pointer hover:bg-muted/60'
                                : 'cursor-not-allowed opacity-60',
                            )}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={!canCheck}
                                onChange={() => handleToggleAttachment(att)}
                                className="size-3.5 shrink-0 accent-primary"
                              />
                              <FileText
                                className="size-3.5 shrink-0 text-muted-foreground"
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                              <span className="truncate text-foreground">{att.name}</span>
                              {att.sizeBytes ? (
                                <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground tabular">
                                  {formatBytesShort(att.sizeBytes)}
                                </span>
                              ) : null}
                            </span>
                            {reasonText ? (
                              <span className="shrink-0 text-[10.5px] text-muted-foreground">
                                {reasonText}
                              </span>
                            ) : null}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {/* 脱敏与排除统计 */}
                {exclusionParts.length > 0 ? (
                  <div
                    data-slot="continuation-exclusion-summary"
                    className="text-[11px] leading-relaxed text-muted-foreground"
                  >
                    净化说明：{exclusionParts.join(' · ')}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* 5. 摘要生成流式进度 */}
      {isGenerating ? (
        <div
          data-slot="continuation-summary-progress"
          role="status"
          aria-live="polite"
          className="mt-3 flex items-center gap-2 rounded-lg bg-muted/55 px-3 py-2.5 text-[12px] text-primary"
        >
          <Loader2 className="size-3.5 shrink-0 spin-slow" aria-hidden="true" />
          <span>{generatingStatusText}</span>
        </div>
      ) : null}

      {/* 6. 摘要审阅与原位编辑阶段 */}
      {isReviewing ? (
        <div data-slot="continuation-summary-review" className="mt-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-medium text-foreground">确认摘要</span>
            <button
              type="button"
              data-slot="continuation-back-to-choose-btn"
              onClick={handleBackToChoose}
              className="rounded-md px-2 py-0.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              返回选择
            </button>
          </div>

          <textarea
            ref={summaryEditorRef}
            data-slot="continuation-summary-editor"
            aria-label="编辑接续摘要"
            rows={5}
            value={effectiveSummaryText}
            onChange={(e) => handleSummaryChange(e.target.value)}
            placeholder="请确认或编辑将发送给目标渠道的对话摘要…"
            className="w-full resize-y rounded-lg border border-border/80 bg-background/70 px-3 py-2 text-[12.5px] leading-relaxed text-foreground outline-none select-text focus:border-primary"
          />

          {!summaryFitsTargetBudget ? (
            <p
              role="alert"
              data-slot="continuation-summary-budget-warning"
              className="text-[11.5px] text-destructive"
            >
              摘要内容超出{targetChannelLabel}当前上下文上限，请精简编辑后再发送。
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
            <span>
              {targetChannelLabel}将收到这份摘要和下方新消息
              {estimatedSummaryTokens && estimatedSummaryTokens > 0
                ? ` · 约 ${formatTokenCount(estimatedSummaryTokens)} 词元`
                : '。'}
            </span>
            <button
              type="button"
              data-slot="continuation-regenerate-btn"
              onClick={handleRequestRegenerate}
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] font-medium text-foreground/85 tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <RefreshCw className="size-3" strokeWidth={1.75} aria-hidden="true" />
              <span>重新生成</span>
            </button>
          </div>

          {confirmingRegenerate ? (
            <div
              data-slot="continuation-regenerate-confirm"
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber/35 bg-amber/10 px-3 py-2 text-[11.5px]"
            >
              <span className="text-foreground">
                重新生成将覆盖已编辑内容，是否继续？
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-slot="continuation-regenerate-cancel-btn"
                  onClick={() => setConfirmingRegenerate(false)}
                  className="rounded-md px-2 py-1 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                >
                  保留当前编辑
                </button>
                <button
                  type="button"
                  data-slot="continuation-regenerate-confirm-btn"
                  onClick={handleConfirmRegenerate}
                  className="rounded-md bg-primary px-2.5 py-1 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
                >
                  确认重新生成
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* 7. 发送中阶段进度提示 */}
      {isSending ? (
        <div
          data-slot="continuation-sending-status"
          role="status"
          aria-live="polite"
          className="mt-3 flex items-center gap-2 rounded-lg bg-primary/10 px-3 py-2 text-[12px] font-medium text-primary"
        >
          <Loader2 className="size-3.5 shrink-0 spin-slow" aria-hidden="true" />
          <span>{sendingStatusText}</span>
        </div>
      ) : null}

      {/* 8. 空草稿一键填入建议条 */}
      {!hasDraftOrAttachment && !isSending && !isReconciling && !isPreparingPreview ? (
        <div
          data-slot="continuation-empty-draft-suggestion"
          className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/45 px-3 py-2 text-[11.5px]"
        >
          <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
            <Sparkles className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />
            <span className="truncate">
              下方新消息为空，可使用建议：「{suggestionText}」
            </span>
          </div>
          {onApplyEmptyDraftSuggestion ? (
            <button
              type="button"
              data-slot="continuation-apply-suggestion-btn"
              onClick={() => onApplyEmptyDraftSuggestion(suggestionText)}
              className="shrink-0 rounded-md bg-primary/12 px-2 py-0.5 text-[11.5px] font-medium text-primary tx-fast cursor-pointer hover:bg-primary/20"
            >
              填入建议
            </button>
          ) : null}
        </div>
      ) : null}

      {/* 9. 脱敏错误与 L3 技术详情折叠区 */}
      {errorText ? (
        <div
          role="alert"
          data-slot="continuation-error-banner"
          className="mt-2.5 space-y-1.5 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-[12px] text-destructive"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-start gap-2">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
              <span className="break-words">{errorText}</span>
            </div>
            {errorActionLabel && onErrorAction ? (
              <button
                type="button"
                data-slot="continuation-error-action-btn"
                onClick={onErrorAction}
                className="shrink-0 rounded-md bg-card px-2 py-0.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
              >
                {errorActionLabel}
              </button>
            ) : null}
          </div>
          {technicalDetail &&
          (technicalDetail.code || technicalDetail.operationPrefix || technicalDetail.stage) ? (
            <details
              data-slot="continuation-technical-details"
              className="text-[11px] text-muted-foreground"
            >
              <summary className="cursor-pointer select-none hover:text-foreground">
                技术详情
              </summary>
              <div className="mt-1 space-y-0.5 font-mono text-[10.5px] select-text">
                {technicalDetail.code ? <div>分类码：{technicalDetail.code}</div> : null}
                {technicalDetail.operationPrefix ? (
                  <div>操作前缀：{technicalDetail.operationPrefix}</div>
                ) : null}
                {technicalDetail.stage ? <div>阶段：{technicalDetail.stage}</div> : null}
              </div>
            </details>
          ) : null}
        </div>
      ) : null}

      {/* 10. 底部显式确认主动作行 */}
      {!isReconciling ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p
            data-slot="continuation-live-region"
            role="status"
            aria-live="polite"
            className="min-w-0 flex-1 text-[11.5px] text-muted-foreground"
          >
            {submitInterceptHint ||
              (selectedMode === null && isChoosing
                ? '请先在上方选择接续方式后再发送。'
                : !hasDraftOrAttachment && (selectedMode === 'full' || isReviewing)
                  ? '请先在下方输入新消息或填入建议后再发送。'
                  : liveAnnouncement)}
          </p>
          <button
            ref={primaryButtonRef}
            type="button"
            data-slot="continuation-primary-btn"
            disabled={primaryButtonDisabled}
            onClick={handlePrimaryAction}
            className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-primary px-3.5 text-[12.5px] font-semibold text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:pointer-events-none disabled:opacity-45"
          >
            {isSending || isGenerating || isPreparingPreview ? (
              <Loader2 className="size-3.5 spin-slow" aria-hidden="true" />
            ) : null}
            <span>{primaryButtonLabel}</span>
          </button>
        </div>
      ) : null}
    </section>
  );
});
ContinuationConfirmDock.displayName = 'ContinuationConfirmDock';
