/**
 * `[Renderer]` 分步向导式交互问答卡片（`AskUserQuestion` / `ask_question`）组件模块。
 *
 * @remarks
 * 承接 `design/0019` 交互式提问卡片规范与 `spec/0008` 壳体交互约束，支持单选自动前进、多选与自定义回答、
 * 单题/全部跳过快捷键、收起期间草稿无损缓存以及重入提交锁保护。
 */

import * as React from 'react';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  MessageCircleQuestion,
  Sparkles,
} from 'lucide-react';
import { AsyncActionButton } from '@/components/common/AsyncActionButton';
import { BareShortcutIcons } from '@/components/common/ShortcutBadge';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  ASK_QUESTION_SKIP_SHORTCUT_ID,
  DEFAULT_ASK_QUESTION_SKIP_COMBO,
  matchesKeybinding,
  parseKeyCombo,
} from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import {
  applyRecommendedSelections,
  buildAskUserQuestionSubmission,
  buildBlankAskUserQuestionSubmission,
  clearCachedAskQuestionState,
  createInitialAskQuestionDrafts,
  hasAnyRecommendedOption,
  readCachedAskQuestionState,
  resolveNextAskQuestionStep,
  resolveSingleQuestionAnswer,
  writeCachedAskQuestionState,
  type AskQuestionAnswerDraft,
  type AskUserQuestionSubmission,
  type ParsedAskUserQuestion,
} from './askQuestion';

// ==============================
// 导出组件属性与交互问答向导卡
// ==============================

/**
 * {@link AskUserQuestionCard} 组件属性。
 */
export interface AskUserQuestionCardProps {
  /** 解析后的问题列表结构。 */
  readonly parsed: ParsedAskUserQuestion;
  /** 原始工具输入文本，用于在批准改写时回填 `answers`。 */
  readonly rawInputJson?: string;
  /** 呈现模式：`'approval'` 为阻塞式审批确认，`'turn'` 为时间线非阻塞接续提问。 */
  readonly mode: 'approval' | 'turn';
  /**
   * 容器形态：
   * - `'card'`：独立卡片容器；
   * - `'rim'`：贴合 `ComposerBar` 顶沿的紧凑 `DockedRim` 弹出托盘（无外边框阴影，高密度排版）。
   *
   * @defaultValue 'card'
   */
  readonly variant?: 'card' | 'rim';
  /** 是否处于外层提交锁定期或禁用状态。 */
  readonly disabled?: boolean;
  /** 外部控制的提交中加载态。 */
  readonly busy?: boolean;
  /** 可选外部错误提示信息。 */
  readonly errorMessage?: string | null;
  /** 初始展示的步骤下标（多题时 `0..N-1` 为题目页、`N` 为总览页；单题固定为 `0` 且不设总览页；默认 `0`）。 */
  readonly initialStep?: number;
  /** 可选草稿持久化键；传入时在浮层暂时收起/重新展开期间无损保留已选答案与当前步骤。 */
  readonly draftCacheKey?: string;
  /** 是否在 `onSubmit` 返回后保留草稿缓存（供外层乐观异步提交在收到 Daemon 确认后再清理，失败时可无损恢复）。 */
  readonly preserveDraftOnSubmit?: boolean;
  /** 提交回答时触发，返回构造完成的 {@link AskUserQuestionSubmission}。 */
  readonly onSubmit: (submission: AskUserQuestionSubmission) => Promise<void> | void;
  /** 可选取消/跳过问题回调（仅在存在跳过动作时展示按钮）。 */
  readonly onCancel?: () => Promise<void> | void;
  /** 可选「暂时收起」回调；传入时在顶栏右侧展示收起按钮，方便用户回看被遮挡对话。 */
  readonly onCollapse?: () => void;
  /** 附加到卡片根节点的样式类名。 */
  readonly className?: string;
}

function isEditableElement(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return el.isContentEditable || Boolean(el.closest('[contenteditable="true"]'));
}

// 含修饰键（如默认的 Shift+Enter）或 Tab / Escape 的跳过快捷键在卡片内部自定义输入框内亦可直接触发；
// 若用户将跳过快捷键自定义为裸单字符或方向键/空格，则在输入框打字期间不抢占输入焦点。
function shouldAllowSkipShortcutInEditable(combo: string): boolean {
  const parsed = parseKeyCombo(combo);
  if (!parsed.key) return false;
  if (parsed.shift || parsed.mod || parsed.ctrl || parsed.meta || parsed.alt) {
    return true;
  }
  return parsed.key === 'tab' || parsed.key === 'escape';
}

/**
 * `[Renderer]` 分步向导式交互问答卡片组件（`AskUserQuestion` / `ask_question`）。
 *
 * @remarks
 * 根据题量自动切换单题直提交与多题分步向导两种流转形态，并原生支持单题/全部空白跳过：
 * - **单题模式**（`parsed.questions.length === 1`）：不展示步骤导航与「总览」页；点击选项（单选/多选）或填写自定义内容仅更新选中态，
 *   按 `Enter` 或点击右下角主按钮直接提交；左下角直接展示原总览页的「跳过全部」按钮并响应跳过快捷键（默认 `Shift+Enter`）一步跳过提交；
 * - **多题模式**（`parsed.questions.length > 1`）：单选题点击预设选项后自动进入下一题（最后一题自动进入总览页）；
 *   任意题目均可点击「跳过」或按下跳过快捷键清空本题并前进；最后一页展示完整问答总览（点击任意条目可回跳修改或补选），
 *   允许全部已答、部分空白跳过或全部空白跳过，按 `Enter` 或点击主按钮直接提交，左下角统一提供「跳过全部」入口。
 */
export function AskUserQuestionCard({
  parsed,
  rawInputJson = '',
  mode,
  variant = 'card',
  disabled = false,
  busy = false,
  errorMessage = null,
  initialStep = 0,
  draftCacheKey,
  preserveDraftOnSubmit = false,
  onSubmit,
  onCancel,
  onCollapse,
  className,
}: AskUserQuestionCardProps) {
  const { t } = useAppTranslation('chat');
  const skipShortcutCombo = useUiStore(
    (s) => s.customKeybindings[ASK_QUESTION_SKIP_SHORTCUT_ID] || DEFAULT_ASK_QUESTION_SKIP_COMBO,
  );
  const totalQuestions = parsed.questions.length;
  const hasReviewStep = totalQuestions > 1;
  const isSingleQuestion = !hasReviewStep;
  const reviewStep = totalQuestions;
  const maxStep = hasReviewStep ? reviewStep : Math.max(0, totalQuestions - 1);

  const clampStep = React.useCallback(
    (rawStep: number) => Math.max(0, Math.min(maxStep, rawStep)),
    [maxStep],
  );

  const signature = React.useMemo(
    () => parsed.questions.map((q) => `${q.id}:${q.question}`).join('|'),
    [parsed.questions],
  );

  const [drafts, setDrafts] = React.useState<Record<string, AskQuestionAnswerDraft>>(() => {
    const cached = readCachedAskQuestionState(draftCacheKey, signature);
    return cached ? cached.drafts : createInitialAskQuestionDrafts(parsed);
  });
  const [activeStep, setActiveStep] = React.useState<number>(() => {
    const cached = readCachedAskQuestionState(draftCacheKey, signature);
    return clampStep(cached ? cached.activeStep : initialStep);
  });
  const [skippedQuestionIds, setSkippedQuestionIds] = React.useState<readonly string[]>(() => {
    const cached = readCachedAskQuestionState(draftCacheKey, signature);
    return cached?.skippedQuestionIds ? [...cached.skippedQuestionIds] : [];
  });
  const [localError, setLocalError] = React.useState<string | null>(null);
  const [pendingAction, setPendingAction] = React.useState<'submit' | 'skip' | null>(null);
  const cardRef = React.useRef<HTMLDivElement>(null);
  const bodyRef = React.useRef<HTMLDivElement>(null);
  const customInputRef = React.useRef<HTMLInputElement>(null);
  const lastSignatureRef = React.useRef<string>(`${draftCacheKey ?? ''}::${signature}`);

  // 当题目集合或提问键发生变化时重新水合草稿与步骤，避免跨回合残留旧选择；同一提问键则无损恢复缓存。
  React.useEffect(() => {
    const nextIdentity = `${draftCacheKey ?? ''}::${signature}`;
    if (lastSignatureRef.current === nextIdentity) return;
    lastSignatureRef.current = nextIdentity;
    const cached = readCachedAskQuestionState(draftCacheKey, signature);
    setDrafts(cached ? cached.drafts : createInitialAskQuestionDrafts(parsed));
    setActiveStep(clampStep(cached ? cached.activeStep : initialStep));
    setSkippedQuestionIds(cached?.skippedQuestionIds ? [...cached.skippedQuestionIds] : []);
    setLocalError(null);
  }, [clampStep, draftCacheKey, initialStep, parsed, signature]);

  // 将当前草稿与步骤同步写入轻量内存缓存，确保用户点击「收起」回看上下文后再展开时不丢进度。
  React.useEffect(() => {
    if (!draftCacheKey) return;
    writeCachedAskQuestionState(draftCacheKey, {
      signature,
      drafts,
      activeStep,
      skippedQuestionIds,
    });
  }, [activeStep, draftCacheKey, drafts, signature, skippedQuestionIds]);

  // 切换题目步骤时将主体滚动区复位到顶部，防止前一题滚动位置带偏下一题视口。
  React.useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }, [activeStep]);

  const internalBusy = pendingAction !== null;
  const isSubmitting = busy || internalBusy;
  const isLocked = disabled || isSubmitting;
  const hasRecommended = React.useMemo(() => hasAnyRecommendedOption(parsed), [parsed]);
  const effectiveStep = hasReviewStep ? Math.max(0, Math.min(reviewStep, activeStep)) : 0;
  const isReviewStep = hasReviewStep && effectiveStep >= reviewStep;
  const currentQuestion = !isReviewStep ? parsed.questions[effectiveStep] : undefined;

  const answeredCount = React.useMemo(() => {
    let count = 0;
    for (const q of parsed.questions) {
      if (resolveSingleQuestionAnswer(q, drafts[q.id])) {
        count += 1;
      }
    }
    return count;
  }, [drafts, parsed.questions]);

  const allAnswered = answeredCount === totalQuestions && totalQuestions > 0;
  const currentDraft = currentQuestion
    ? drafts[currentQuestion.id] ?? {
        selectedOptionIds: [],
        customEnabled: currentQuestion.options.length === 0,
        customText: '',
      }
    : undefined;
  const isCurrentAnswered = currentQuestion
    ? Boolean(resolveSingleQuestionAnswer(currentQuestion, currentDraft))
    : false;

  const advanceStep = React.useCallback(() => {
    setActiveStep((prev) => resolveNextAskQuestionStep(prev, totalQuestions));
  }, [totalQuestions]);

  const handleToggleOption = React.useCallback(
    (questionId: string, optionId: string, multiSelect: boolean) => {
      if (isLocked) return;
      setLocalError(null);
      setSkippedQuestionIds((prev) =>
        prev.includes(questionId) ? prev.filter((id) => id !== questionId) : prev,
      );
      setDrafts((prev) => {
        const current = prev[questionId] ?? {
          selectedOptionIds: [],
          customEnabled: false,
          customText: '',
        };
        if (multiSelect) {
          const exists = current.selectedOptionIds.includes(optionId);
          const nextSelected = exists
            ? current.selectedOptionIds.filter((id) => id !== optionId)
            : [...current.selectedOptionIds, optionId];
          return {
            ...prev,
            [questionId]: {
              ...current,
              selectedOptionIds: nextSelected,
            },
          };
        }
        return {
          ...prev,
          [questionId]: {
            ...current,
            selectedOptionIds: [optionId],
            customEnabled: false,
          },
        };
      });
      // 多题模式下，单选选择预设选项后自动进入下一题（最后一题自动进入总览页）；
      // 单题模式仅选中高亮，等待用户按 Enter 或点击提交按钮确认，避免误触并方便换选。
      if (!multiSelect && hasReviewStep) {
        setActiveStep((prev) => resolveNextAskQuestionStep(prev, totalQuestions));
      }
    },
    [hasReviewStep, isLocked, totalQuestions],
  );

  const handleToggleCustom = React.useCallback(
    (questionId: string, multiSelect: boolean) => {
      if (isLocked) return;
      setLocalError(null);
      let enabling = true;
      setDrafts((prev) => {
        const current = prev[questionId] ?? {
          selectedOptionIds: [],
          customEnabled: false,
          customText: '',
        };
        if (multiSelect) {
          enabling = !current.customEnabled;
          return {
            ...prev,
            [questionId]: {
              ...current,
              customEnabled: enabling,
            },
          };
        }
        enabling = true;
        return {
          ...prev,
          [questionId]: {
            ...current,
            selectedOptionIds: [],
            customEnabled: true,
          },
        };
      });
      if (enabling) {
        requestAnimationFrame(() => customInputRef.current?.focus({ preventScroll: true }));
      }
    },
    [isLocked],
  );

  const handleCustomTextChange = React.useCallback(
    (questionId: string, multiSelect: boolean, value: string) => {
      if (isLocked) return;
      setLocalError(null);
      if (value.trim()) {
        setSkippedQuestionIds((prev) =>
          prev.includes(questionId) ? prev.filter((id) => id !== questionId) : prev,
        );
      }
      setDrafts((prev) => {
        const current = prev[questionId] ?? {
          selectedOptionIds: [],
          customEnabled: true,
          customText: '',
        };
        return {
          ...prev,
          [questionId]: {
            selectedOptionIds: multiSelect ? current.selectedOptionIds : [],
            customEnabled: true,
            customText: value,
          },
        };
      });
    },
    [isLocked],
  );

  const handleSkipCurrentQuestion = React.useCallback(() => {
    if (isLocked || !currentQuestion) return;
    setLocalError(null);
    const targetId = currentQuestion.id;
    const defaultCustomEnabled = currentQuestion.options.length === 0;
    setDrafts((prev) => ({
      ...prev,
      [targetId]: {
        selectedOptionIds: [],
        customEnabled: defaultCustomEnabled,
        customText: '',
      },
    }));
    setSkippedQuestionIds((prev) => (prev.includes(targetId) ? prev : [...prev, targetId]));
    advanceStep();
  }, [advanceStep, currentQuestion, isLocked]);

  const handleFillRecommended = React.useCallback(() => {
    if (isLocked) return;
    setLocalError(null);
    const nextDrafts = applyRecommendedSelections(parsed, drafts);
    setDrafts(nextDrafts);
    setSkippedQuestionIds((prev) =>
      prev.filter((id) => {
        const q = parsed.questions.find((item) => item.id === id);
        return q ? !resolveSingleQuestionAnswer(q, nextDrafts[q.id]) : false;
      }),
    );
    const firstUnanswered = parsed.questions.findIndex(
      (q) => !resolveSingleQuestionAnswer(q, nextDrafts[q.id]),
    );
    setActiveStep(
      hasReviewStep
        ? firstUnanswered === -1
          ? reviewStep
          : firstUnanswered
        : 0,
    );
  }, [drafts, hasReviewStep, isLocked, parsed, reviewStep]);

  // 同步提交重入锁：防止乐观异步模式（preserveDraftOnSubmit）下 1 个微任务即解锁后，
  // 在 FloatingRimLayer 约 200ms 退场弹簧动画期内被双击或连按 Enter 重复派发第二条问答回执。
  const submittingLockRef = React.useRef(false);
  React.useEffect(() => {
    submittingLockRef.current = false;
  }, [draftCacheKey, signature]);

  const handleSubmit = React.useCallback(async () => {
    if (isLocked || submittingLockRef.current) return;
    submittingLockRef.current = true;
    setLocalError(null);
    setPendingAction('submit');
    let keepLockedAfterSuccess = false;
    try {
      const submission = buildAskUserQuestionSubmission(parsed, drafts, rawInputJson);
      await onSubmit(submission);
      if (preserveDraftOnSubmit) {
        keepLockedAfterSuccess = true;
      } else {
        clearCachedAskQuestionState(draftCacheKey);
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      if (!keepLockedAfterSuccess) {
        submittingLockRef.current = false;
      }
      setPendingAction(null);
    }
  }, [draftCacheKey, drafts, isLocked, onSubmit, parsed, preserveDraftOnSubmit, rawInputJson]);

  const handleSkipAll = React.useCallback(async () => {
    if (isLocked || submittingLockRef.current) return;
    submittingLockRef.current = true;
    setLocalError(null);
    setPendingAction('skip');
    let keepLockedAfterSuccess = false;
    try {
      if (onCancel) {
        await onCancel();
      } else {
        const blankSubmission = buildBlankAskUserQuestionSubmission(parsed, rawInputJson);
        await onSubmit(blankSubmission);
      }
      if (preserveDraftOnSubmit) {
        keepLockedAfterSuccess = true;
      } else {
        clearCachedAskQuestionState(draftCacheKey);
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      if (!keepLockedAfterSuccess) {
        submittingLockRef.current = false;
      }
      setPendingAction(null);
    }
  }, [draftCacheKey, isLocked, onCancel, onSubmit, parsed, preserveDraftOnSubmit, rawInputJson]);

  // 全局安全键盘快捷键：不拦截外部输入框与弹窗，支持自定义跳过快捷键（默认 Shift+Enter）、Enter 前进/提交与数字键 1-9 快选。
  React.useEffect(() => {
    if (isLocked || typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      // 顶沿托盘 Sheet 处于收起摘要态时暂停卡片快捷键，防止误触发后台题目选择或提交。
      if (cardRef.current?.closest('[data-rim-sheet-collapsed="true"]')) return;
      const activeEl = document.activeElement;
      const insideCard = Boolean(cardRef.current && activeEl && cardRef.current.contains(activeEl));

      // 若焦点位于卡片外部的输入/编辑区域或全局模态框/命令面板中，绝不抢占按键。
      if (!insideCard) {
        if (isEditableElement(activeEl)) return;
        if (activeEl?.closest?.('[role="dialog"], [data-slot="command-palette"]')) return;
      }

      const inEditable = isEditableElement(activeEl);

      // 优先响应自定义跳过快捷键（默认 Shift+Enter，输入框内亦顺手触发）：
      // 单题模式直接空白跳过并提交；多题逐题页清空本题并前进；多题总览页全空白时直接空白跳过提交。
      if (matchesKeybinding(event, skipShortcutCombo)) {
        if (inEditable && !shouldAllowSkipShortcutInEditable(skipShortcutCombo)) {
          return;
        }
        if (isSingleQuestion) {
          event.preventDefault();
          void handleSkipAll();
          return;
        }
        if (!isReviewStep) {
          event.preventDefault();
          handleSkipCurrentQuestion();
          return;
        }
        if (answeredCount === 0) {
          event.preventDefault();
          void handleSubmit();
        }
        return;
      }

      if (event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
        if (isReviewStep) {
          event.preventDefault();
          void handleSubmit();
          return;
        }
        if (isCurrentAnswered) {
          event.preventDefault();
          if (isSingleQuestion) {
            void handleSubmit();
          } else {
            advanceStep();
          }
        }
        return;
      }

      // 焦点不在文本输入域内时支持数字键 1-9 快捷点选当前题目选项。
      if (
        !isReviewStep &&
        currentQuestion &&
        !inEditable &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        /^[1-9]$/.test(event.key)
      ) {
        const idx = Number(event.key) - 1;
        const opt = currentQuestion.options[idx];
        if (opt) {
          event.preventDefault();
          handleToggleOption(currentQuestion.id, opt.id, currentQuestion.multiSelect);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    advanceStep,
    answeredCount,
    currentQuestion,
    handleSkipAll,
    handleSkipCurrentQuestion,
    handleSubmit,
    handleToggleOption,
    isCurrentAnswered,
    isLocked,
    isReviewStep,
    isSingleQuestion,
    skipShortcutCombo,
  ]);

  const displayedError = errorMessage || localError;
  const isRim = variant === 'rim';

  return (
    <div
      ref={cardRef}
      tabIndex={-1}
      data-slot="ask-user-question-card"
      data-question-mode={mode}
      data-question-variant={variant}
      data-single-question={isSingleQuestion ? 'true' : 'false'}
      data-active-step={String(effectiveStep)}
      data-review-step={isReviewStep ? 'true' : 'false'}
      className={cn(
        'flex min-h-0 flex-col select-none outline-none',
        isRim
          ? 'max-h-full px-3.5 py-2.5'
          : 'rounded-xl border border-border/85 bg-card p-3.5 shadow-xs',
        className,
      )}
    >
      {/* 固定顶区：标题、当前步骤徽标、一键选推荐与可选暂收按钮 */}
      <div
        data-slot="ask-question-header"
        className={cn(
          'flex shrink-0 flex-wrap items-center justify-between gap-2',
          isRim ? 'mb-2 border-b border-border/50 pb-1.5' : 'mb-2.5 border-b border-border/60 pb-2',
        )}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-flex size-5 shrink-0 items-center justify-center rounded-md bg-emphasis/12 text-emphasis"
          >
            <MessageCircleQuestion className="size-3.5" strokeWidth={1.75} />
          </span>
          <span className="text-[12.5px] font-semibold text-foreground">
            {t('approval.ask.title')}
          </span>
          {hasReviewStep ? (
            <StatusMicroBadge tone="muted" className="tabular">
              {isReviewStep
                ? t('approval.ask.reviewBadge')
                : t('approval.ask.stepProgress', {
                    current: effectiveStep + 1,
                    total: totalQuestions,
                  })}
            </StatusMicroBadge>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {hasRecommended ? (
            <button
              type="button"
              disabled={isLocked}
              onClick={handleFillRecommended}
              data-slot="ask-question-apply-recommended"
              className={cn(
                'inline-flex items-center gap-1 rounded-md border border-emphasis/25 bg-emphasis/10 px-2 py-0.5 text-[11px] font-medium text-emphasis tx-fast',
                isLocked
                  ? 'cursor-not-allowed opacity-50'
                  : 'cursor-pointer hover:bg-emphasis/15',
              )}
            >
              <Sparkles className="size-3" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('approval.ask.applyRecommended')}</span>
            </button>
          ) : null}

          {onCollapse ? (
            <button
              type="button"
              onClick={onCollapse}
              data-slot="ask-question-collapse"
              aria-label={t('approval.ask.collapseAria')}
              className="inline-flex cursor-pointer items-center gap-0.5 rounded-md border border-border/70 bg-background/55 px-2 py-0.5 text-[11px] font-medium text-muted-foreground tx-fast hover:bg-accent/70 hover:text-foreground"
            >
              <span>{t('approval.ask.collapse')}</span>
              <ChevronDown className="size-3" strokeWidth={1.9} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {/* 固定步骤导航条：仅多题模式渲染逐题进度胶囊与末页总览，单题直接省去总览与导航 */}
      {hasReviewStep ? (
        <nav
          aria-label={t('approval.ask.stepperAria')}
          data-slot="ask-question-stepper"
          className={cn('flex shrink-0 flex-wrap items-center gap-1', isRim ? 'mb-2' : 'mb-2.5')}
        >
          {parsed.questions.map((question, qIdx) => {
            const answered = Boolean(resolveSingleQuestionAnswer(question, drafts[question.id]));
            const skipped = !answered && skippedQuestionIds.includes(question.id);
            const isCurrent = !isReviewStep && effectiveStep === qIdx;
            const pillLabel = question.header
              ? `${qIdx + 1} · ${question.header}`
              : t('approval.ask.questionNumber', { num: qIdx + 1 });
            return (
              <button
                key={question.id}
                type="button"
                disabled={isLocked}
                data-slot="ask-question-step-pill"
                data-step-index={String(qIdx)}
                data-skipped={skipped ? 'true' : undefined}
                aria-current={isCurrent ? 'step' : undefined}
                onClick={() => setActiveStep(qIdx)}
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11.5px] font-medium tx-fast tabular',
                  isCurrent
                    ? 'border-emphasis/60 bg-emphasis/12 text-emphasis'
                    : answered
                      ? 'border-border/80 bg-secondary/70 text-foreground hover:bg-accent'
                      : skipped
                        ? 'border-dashed border-border/80 bg-background/50 text-muted-foreground hover:bg-accent/60 hover:text-foreground'
                        : 'border-border/60 bg-background/60 text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                  isLocked ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                )}
              >
                {answered ? (
                  <Check className="size-3 shrink-0 text-emphasis" strokeWidth={2.25} aria-hidden="true" />
                ) : null}
                <span className="max-w-[140px] truncate">{pillLabel}</span>
              </button>
            );
          })}

          <button
            type="button"
            disabled={isLocked}
            data-slot="ask-question-step-pill"
            data-step-index="review"
            aria-current={isReviewStep ? 'step' : undefined}
            onClick={() => setActiveStep(reviewStep)}
            className={cn(
              'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11.5px] font-medium tx-fast',
              isReviewStep
                ? 'border-emphasis/60 bg-emphasis/12 text-emphasis'
                : allAnswered
                  ? 'border-emphasis/30 bg-emphasis/8 text-emphasis hover:bg-emphasis/14'
                  : 'border-border/60 bg-background/60 text-muted-foreground hover:bg-accent/60 hover:text-foreground',
              isLocked ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
            )}
          >
            <span>{t('approval.ask.reviewTab')}</span>
          </button>
        </nav>
      ) : null}

      {/* 仅主体区按需滚动（整体未超 2/3 屏幕高度时不出现滚动条，超限时固定顶栏与底栏并阻断滚动穿透） */}
      <div
        ref={bodyRef}
        data-slot="ask-question-body"
        className="verdor-floating-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain pr-0.5"
      >
        {isReviewStep ? (
        <section data-slot="ask-question-review" className="space-y-2">
          <p className="text-[12.5px] text-muted-foreground">
            {allAnswered
              ? t('approval.ask.reviewAllAnswered')
              : answeredCount === 0
                ? t('approval.ask.reviewAllBlank')
                : t('approval.ask.reviewPartialSkipped', {
                    answered: answeredCount,
                    total: totalQuestions,
                    skipped: totalQuestions - answeredCount,
                  })}
          </p>

          <div className="space-y-1.5">
            {parsed.questions.map((question, qIdx) => {
              const answer = resolveSingleQuestionAnswer(question, drafts[question.id]);
              return (
                <button
                  key={question.id}
                  type="button"
                  disabled={isLocked}
                  data-slot="ask-question-review-item"
                  data-question-id={question.id}
                  data-skipped={answer ? undefined : 'true'}
                  onClick={() => setActiveStep(qIdx)}
                  className={cn(
                    'flex w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left tx-fast',
                    answer
                      ? 'border-border/80 bg-background/70 hover:border-emphasis/45 hover:bg-accent/45'
                      : 'border-dashed border-border/80 bg-muted/35 hover:border-emphasis/45 hover:bg-accent/45',
                    isLocked ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                  )}
                >
                  <span
                    className={cn(
                      'mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-medium tabular',
                      answer
                        ? 'bg-emphasis/15 text-emphasis'
                        : 'bg-muted text-muted-foreground',
                    )}
                  >
                    {qIdx + 1}
                  </span>
                  <span className="min-w-0 flex-1 space-y-0.5">
                    <span className="block text-[12px] text-muted-foreground">
                      {question.header ? `${question.header} · ` : ''}
                      {question.question}
                    </span>
                    <span
                      className={cn(
                        'block select-text text-[13px] leading-snug',
                        answer ? 'font-medium text-foreground' : 'font-normal text-muted-foreground',
                      )}
                    >
                      {answer || t('approval.ask.skippedPlaceholder')}
                    </span>
                  </span>
                  <span className="shrink-0 self-center text-[11px] text-muted-foreground">
                    {answer ? t('approval.ask.edit') : t('approval.ask.fillIn')}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ) : currentQuestion && currentDraft ? (
        <section
          key={currentQuestion.id}
          data-slot="ask-question-item"
          data-question-id={currentQuestion.id}
          className="space-y-2.5"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {currentQuestion.header ? (
              <span className="rounded bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-foreground/85">
                {currentQuestion.header}
              </span>
            ) : null}

            <span className="rounded border border-border/75 px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
              {currentQuestion.multiSelect
                ? t('approval.ask.multiSelect')
                : currentQuestion.options.length === 0
                  ? t('approval.ask.freeInput')
                  : t('approval.ask.singleSelect')}
            </span>

            <span className="text-[11px] text-muted-foreground">
              {currentQuestion.multiSelect
                ? t(
                    isSingleQuestion
                      ? 'approval.ask.singleQuestionMultiSelectHint'
                      : 'approval.ask.multiSelectHint',
                  )
                : currentQuestion.options.length === 0
                  ? t(
                      isSingleQuestion
                        ? 'approval.ask.singleQuestionFreeInputHint'
                        : 'approval.ask.freeInputHint',
                    )
                  : t(
                      isSingleQuestion
                        ? 'approval.ask.singleQuestionSingleSelectHint'
                        : 'approval.ask.singleSelectHint',
                    )}
            </span>
          </div>

          <p className="select-text text-[13.5px] font-medium leading-[1.55] text-foreground">
            {currentQuestion.question}
          </p>

          <div
            role={currentQuestion.multiSelect ? 'group' : 'radiogroup'}
            aria-label={currentQuestion.question}
            className="space-y-1.5"
          >
            {currentQuestion.options.map((option, optIdx) => {
              const selected = currentDraft.selectedOptionIds.includes(option.id);
              return (
                <button
                  key={option.id}
                  type="button"
                  role={currentQuestion.multiSelect ? 'checkbox' : 'radio'}
                  aria-checked={selected}
                  disabled={isLocked}
                  data-slot="ask-question-option"
                  data-selected={selected ? 'true' : 'false'}
                  onClick={() =>
                    handleToggleOption(currentQuestion.id, option.id, currentQuestion.multiSelect)
                  }
                  className={cn(
                    'flex w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left tx-fast',
                    selected
                      ? 'border-emphasis/60 bg-emphasis/10 text-foreground'
                      : 'border-border/80 bg-background/60 text-foreground hover:border-border hover:bg-accent/55',
                    isLocked ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'mt-[2px] flex size-4 shrink-0 items-center justify-center border tx-fast',
                      currentQuestion.multiSelect ? 'rounded-sm' : 'rounded-full',
                      selected
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-muted-foreground/45 bg-background',
                    )}
                  >
                    {selected ? (
                      currentQuestion.multiSelect ? (
                        <Check className="size-2.5" strokeWidth={2.5} />
                      ) : (
                        <span className="size-1.5 rounded-full bg-primary-foreground" />
                      )
                    ) : null}
                  </span>

                  <span className="min-w-0 flex-1 space-y-0.5">
                    <span className="flex flex-wrap items-center gap-1.5 text-[13px] leading-snug">
                      <span className="font-medium text-foreground">{option.label}</span>
                      {option.recommended ? (
                        <span className="rounded-full bg-emphasis/15 px-1.5 py-0.5 text-[10.5px] font-medium text-emphasis">
                          {t('approval.ask.recommended')}
                        </span>
                      ) : null}
                    </span>
                    {option.description ? (
                      <span className="block text-[12px] leading-relaxed text-muted-foreground">
                        {option.description}
                      </span>
                    ) : null}
                  </span>

                  {optIdx < 9 ? (
                    <span
                      aria-hidden="true"
                      className="mt-0.5 shrink-0 px-0.5 font-mono text-[10.5px] text-muted-foreground/75 tabular"
                    >
                      {optIdx + 1}
                    </span>
                  ) : null}
                </button>
              );
            })}

            <div
              className={cn(
                'rounded-lg border px-3 py-2 tx-fast',
                currentDraft.customEnabled
                  ? 'border-emphasis/60 bg-emphasis/5'
                  : 'border-border/80 bg-background/60 hover:bg-accent/40',
              )}
            >
              <button
                type="button"
                role={currentQuestion.multiSelect ? 'checkbox' : 'radio'}
                aria-checked={currentDraft.customEnabled}
                disabled={isLocked}
                data-slot="ask-question-custom-toggle"
                onClick={() => handleToggleCustom(currentQuestion.id, currentQuestion.multiSelect)}
                className={cn(
                  'flex w-full items-center gap-2.5 text-left text-[13px]',
                  isLocked ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'flex size-4 shrink-0 items-center justify-center border tx-fast',
                    currentQuestion.multiSelect ? 'rounded-sm' : 'rounded-full',
                    currentDraft.customEnabled
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-muted-foreground/45 bg-background',
                  )}
                >
                  {currentDraft.customEnabled ? (
                    currentQuestion.multiSelect ? (
                      <Check className="size-2.5" strokeWidth={2.5} />
                    ) : (
                      <span className="size-1.5 rounded-full bg-primary-foreground" />
                    )
                  ) : null}
                </span>
                <span className="font-medium text-foreground">
                  {t('approval.ask.customOptionLabel')}
                </span>
              </button>

              {currentDraft.customEnabled ? (
                <input
                  ref={customInputRef}
                  type="text"
                  value={currentDraft.customText}
                  disabled={isLocked}
                  placeholder={t(
                    isSingleQuestion
                      ? 'approval.ask.singleQuestionCustomPlaceholder'
                      : 'approval.ask.customPlaceholder',
                  )}
                  data-slot="ask-question-custom-input"
                  onChange={(e) =>
                    handleCustomTextChange(
                      currentQuestion.id,
                      currentQuestion.multiSelect,
                      e.target.value,
                    )
                  }
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (
                      matchesKeybinding(e, skipShortcutCombo) &&
                      shouldAllowSkipShortcutInEditable(skipShortcutCombo)
                    ) {
                      e.preventDefault();
                      e.stopPropagation();
                      if (isSingleQuestion) {
                        void handleSkipAll();
                      } else {
                        handleSkipCurrentQuestion();
                      }
                      return;
                    }
                    if (
                      e.key === 'Enter' &&
                      !e.shiftKey &&
                      !e.altKey &&
                      !e.metaKey &&
                      !e.ctrlKey &&
                      isCurrentAnswered
                    ) {
                      e.preventDefault();
                      e.stopPropagation();
                      if (isSingleQuestion) {
                        void handleSubmit();
                      } else {
                        advanceStep();
                      }
                    }
                  }}
                  className="mt-2 h-8 w-full rounded-md border border-border bg-background px-2.5 text-[12.5px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus:outline-none"
                />
              ) : null}
            </div>
          </div>
        </section>
      ) : null}
      </div>

      {displayedError ? (
        <p className="mt-2.5 shrink-0 text-[12px] text-destructive" role="alert">
          <ErrorMessage error={displayedError} action={t('approval.ask.submitErrorAction')} />
        </p>
      ) : null}

      {/* 固定底栏：单题页左侧「跳过全部」（含跳过快捷键）+ 右侧提交；多题逐题页左侧上一题 + 右侧跳过/下一步；多题总览页左侧上一题/跳过全部 + 右侧提交 */}
      <div
        data-slot="ask-question-footer"
        className={cn(
          'flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border/55',
          isRim ? 'mt-2.5 pt-2' : 'mt-3 pt-2.5',
        )}
      >
        <div className="flex items-center gap-2">
          {effectiveStep > 0 ? (
            <button
              type="button"
              disabled={isLocked}
              data-slot="ask-question-prev"
              onClick={() => setActiveStep((prev) => Math.max(0, prev - 1))}
              className={cn(
                'inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-[12.5px] text-foreground tx-fast',
                isLocked ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:bg-accent',
              )}
            >
              <ChevronLeft className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('approval.ask.prevQuestion')}</span>
            </button>
          ) : null}

          {isReviewStep || isSingleQuestion ? (
            <AsyncActionButton
              size="sm"
              variant="outline"
              loading={pendingAction === 'skip'}
              disabled={isLocked}
              onClick={handleSkipAll}
              data-slot="ask-question-skip-all"
              className={cn(
                'h-8 border-border/80 bg-transparent px-3 text-[12.5px] text-muted-foreground hover:bg-accent hover:text-foreground',
                isSingleQuestion && 'gap-1.5',
              )}
            >
              <span>{t('approval.ask.skipAll')}</span>
              {isSingleQuestion ? <BareShortcutIcons combo={skipShortcutCombo} /> : null}
            </AsyncActionButton>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          {isReviewStep || isSingleQuestion ? (
            <AsyncActionButton
              size="sm"
              variant="default"
              loading={busy || pendingAction === 'submit'}
              disabled={isLocked || (isSingleQuestion && !isCurrentAnswered)}
              onClick={handleSubmit}
              data-slot="ask-question-submit"
              className="h-8 gap-1.5 px-3.5 text-[12.5px]"
            >
              <span>
                {isReviewStep && answeredCount === 0
                  ? t('approval.ask.submitBlankSkip')
                  : mode === 'approval'
                    ? t('approval.ask.submitSelection')
                    : t('approval.ask.submitAnswer')}
              </span>
              <BareShortcutIcons combo="enter" />
            </AsyncActionButton>
          ) : (
            <>
              <button
                type="button"
                disabled={isLocked}
                data-slot="ask-question-skip"
                onClick={handleSkipCurrentQuestion}
                className={cn(
                  'inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-[12.5px] font-medium text-foreground tx-fast',
                  isLocked ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:bg-accent',
                )}
              >
                <span>{t('approval.ask.skipCurrent')}</span>
                <BareShortcutIcons combo={skipShortcutCombo} />
              </button>

              <button
                type="button"
                disabled={isLocked || !isCurrentAnswered}
                data-slot="ask-question-next"
                onClick={advanceStep}
                className={cn(
                  'inline-flex h-8 items-center gap-1.5 rounded-md px-3.5 text-[12.5px] font-medium tx-fast',
                  isLocked || !isCurrentAnswered
                    ? 'cursor-not-allowed bg-secondary text-muted-foreground opacity-60'
                    : 'cursor-pointer bg-primary text-primary-foreground hover:bg-primary/90',
                )}
              >
                <span>
                  {effectiveStep === totalQuestions - 1
                    ? t('approval.ask.viewReview')
                    : t('approval.ask.nextQuestion')}
                </span>
                <BareShortcutIcons combo="enter" />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
