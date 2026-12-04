import * as React from 'react';
import { Check, MessageCircleQuestion, Sparkles, X } from 'lucide-react';
import { AsyncActionButton } from '@/components/common/AsyncActionButton';
import { cn } from '@/lib/utils';
import {
  applyRecommendedSelections,
  buildAskUserQuestionSubmission,
  createInitialAskQuestionDrafts,
  hasAnyRecommendedOption,
  resolveSingleQuestionAnswer,
  type AskQuestionAnswerDraft,
  type AskUserQuestionSubmission,
  type ParsedAskUserQuestion,
} from './askQuestion';

// ==============================
// 导出组件属性与交互问答卡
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
  /** 是否处于外层提交锁定期或禁用状态。 */
  readonly disabled?: boolean;
  /** 外部控制的提交中加载态。 */
  readonly busy?: boolean;
  /** 可选外部错误提示信息。 */
  readonly errorMessage?: string | null;
  /** 提交回答时触发，返回构造完成的 {@link AskUserQuestionSubmission}。 */
  readonly onSubmit: (submission: AskUserQuestionSubmission) => Promise<void> | void;
  /** 可选取消/跳过问题回调（仅在存在跳过动作时展示按钮）。 */
  readonly onCancel?: () => Promise<void> | void;
  /** 附加到卡片根节点的样式类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 交互式问答选择卡片组件（`AskUserQuestion` / `ask_question`）。
 *
 * @remarks
 * 同时支持单选、多选、推荐标记高亮、「一键选推荐」快捷填充以及「其他自定义输入」，
 * 确保用户在审批阻塞或非阻塞问答停顿时无需切回手动输入数字或自然语言回复。
 */
export function AskUserQuestionCard({
  parsed,
  rawInputJson = '',
  mode,
  disabled = false,
  busy = false,
  errorMessage = null,
  onSubmit,
  onCancel,
  className,
}: AskUserQuestionCardProps) {
  const [drafts, setDrafts] = React.useState<Record<string, AskQuestionAnswerDraft>>(() =>
    createInitialAskQuestionDrafts(parsed),
  );
  const [localError, setLocalError] = React.useState<string | null>(null);
  const [internalBusy, setInternalBusy] = React.useState(false);

  // 当题目集合发生变化时重新初始化草稿映射，避免跨回合残留旧选择。
  const signature = React.useMemo(
    () => parsed.questions.map((q) => `${q.id}:${q.question}`).join('|'),
    [parsed.questions],
  );
  React.useEffect(() => {
    setDrafts(createInitialAskQuestionDrafts(parsed));
    setLocalError(null);
  }, [parsed, signature]);

  const isSubmitting = busy || internalBusy;
  const isLocked = disabled || isSubmitting;
  const hasRecommended = React.useMemo(() => hasAnyRecommendedOption(parsed), [parsed]);

  const answeredCount = React.useMemo(() => {
    let count = 0;
    for (const q of parsed.questions) {
      if (resolveSingleQuestionAnswer(q, drafts[q.id])) {
        count += 1;
      }
    }
    return count;
  }, [drafts, parsed.questions]);

  const allAnswered = answeredCount === parsed.questions.length && parsed.questions.length > 0;

  const handleToggleOption = React.useCallback(
    (questionId: string, optionId: string, multiSelect: boolean) => {
      if (isLocked) return;
      setLocalError(null);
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
    },
    [isLocked],
  );

  const handleToggleCustom = React.useCallback(
    (questionId: string, multiSelect: boolean) => {
      if (isLocked) return;
      setLocalError(null);
      setDrafts((prev) => {
        const current = prev[questionId] ?? {
          selectedOptionIds: [],
          customEnabled: false,
          customText: '',
        };
        if (multiSelect) {
          return {
            ...prev,
            [questionId]: {
              ...current,
              customEnabled: !current.customEnabled,
            },
          };
        }
        return {
          ...prev,
          [questionId]: {
            ...current,
            selectedOptionIds: [],
            customEnabled: true,
          },
        };
      });
    },
    [isLocked],
  );

  const handleCustomTextChange = React.useCallback(
    (questionId: string, multiSelect: boolean, value: string) => {
      if (isLocked) return;
      setLocalError(null);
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

  const handleFillRecommended = React.useCallback(() => {
    if (isLocked) return;
    setLocalError(null);
    setDrafts((prev) => applyRecommendedSelections(parsed, prev));
  }, [isLocked, parsed]);

  const handleSubmit = React.useCallback(async () => {
    if (isLocked || !allAnswered) return;
    setLocalError(null);
    setInternalBusy(true);
    try {
      const submission = buildAskUserQuestionSubmission(parsed, drafts, rawInputJson);
      await onSubmit(submission);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setInternalBusy(false);
    }
  }, [allAnswered, drafts, isLocked, onSubmit, parsed, rawInputJson]);

  const displayedError = errorMessage || localError;

  return (
    <div
      data-slot="ask-user-question-card"
      data-question-mode={mode}
      className={cn(
        'rounded-xl border border-border bg-card p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]',
        className,
      )}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <MessageCircleQuestion
            className="size-4 shrink-0 text-primary"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <span className="text-[13px] font-medium text-foreground">
            需要您的确认
          </span>
          <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground tabular">
            {parsed.questions.length > 1
              ? `已答 ${answeredCount} / ${parsed.questions.length} 题`
              : '1 个问题'}
          </span>
        </div>

        {hasRecommended ? (
          <button
            type="button"
            disabled={isLocked}
            onClick={handleFillRecommended}
            data-slot="ask-question-apply-recommended"
            className={cn(
              'inline-flex items-center gap-1 rounded-md border border-primary/25 bg-primary/10 px-2 py-1 text-[11.5px] font-medium text-primary tx-fast',
              isLocked
                ? 'cursor-not-allowed opacity-50'
                : 'cursor-pointer hover:bg-primary/15',
            )}
          >
            <Sparkles className="size-3" strokeWidth={1.75} aria-hidden="true" />
            <span>一键选推荐</span>
          </button>
        ) : null}
      </div>

      <div className="space-y-4">
        {parsed.questions.map((question, qIdx) => {
          const draft = drafts[question.id] ?? {
            selectedOptionIds: [],
            customEnabled: question.options.length === 0,
            customText: '',
          };
          const isQuestionAnswered = Boolean(resolveSingleQuestionAnswer(question, draft));

          return (
            <section
              key={question.id}
              data-slot="ask-question-item"
              data-question-id={question.id}
              className="space-y-2"
            >
              <div className="flex flex-wrap items-baseline gap-2">
                {parsed.questions.length > 1 ? (
                  <span
                    className={cn(
                      'inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-medium tabular',
                      isQuestionAnswered
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-secondary text-muted-foreground',
                    )}
                  >
                    {qIdx + 1}
                  </span>
                ) : null}

                {question.header ? (
                  <span className="rounded bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-foreground/85">
                    {question.header}
                  </span>
                ) : null}

                <span className="rounded border border-border/75 px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                  {question.multiSelect ? '多选' : '单选'}
                </span>
              </div>

              <p className="select-text text-[13.5px] font-medium leading-[1.55] text-foreground">
                {question.question}
              </p>

              <div
                role={question.multiSelect ? 'group' : 'radiogroup'}
                aria-label={question.question}
                className="space-y-1.5"
              >
                {question.options.map((option) => {
                  const selected = draft.selectedOptionIds.includes(option.id);
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role={question.multiSelect ? 'checkbox' : 'radio'}
                      aria-checked={selected}
                      disabled={isLocked}
                      data-slot="ask-question-option"
                      data-selected={selected ? 'true' : 'false'}
                      onClick={() =>
                        handleToggleOption(question.id, option.id, question.multiSelect)
                      }
                      className={cn(
                        'flex w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left tx-fast',
                        selected
                          ? 'border-primary/60 bg-primary/10 text-foreground'
                          : 'border-border/80 bg-background/60 text-foreground hover:border-border hover:bg-accent/55',
                        isLocked ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          'mt-[2px] flex size-4 shrink-0 items-center justify-center border tx-fast',
                          question.multiSelect ? 'rounded-[4px]' : 'rounded-full',
                          selected
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-muted-foreground/45 bg-background',
                        )}
                      >
                        {selected ? (
                          question.multiSelect ? (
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
                            <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[10.5px] font-medium text-primary">
                              推荐
                            </span>
                          ) : null}
                        </span>
                        {option.description ? (
                          <span className="block text-[12px] leading-relaxed text-muted-foreground">
                            {option.description}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}

                <div
                  className={cn(
                    'rounded-lg border px-3 py-2 tx-fast',
                    draft.customEnabled
                      ? 'border-primary/60 bg-primary/5'
                      : 'border-border/80 bg-background/60 hover:bg-accent/40',
                  )}
                >
                  <button
                    type="button"
                    role={question.multiSelect ? 'checkbox' : 'radio'}
                    aria-checked={draft.customEnabled}
                    disabled={isLocked}
                    data-slot="ask-question-custom-toggle"
                    onClick={() => handleToggleCustom(question.id, question.multiSelect)}
                    className={cn(
                      'flex w-full items-center gap-2.5 text-left text-[13px]',
                      isLocked ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'flex size-4 shrink-0 items-center justify-center border tx-fast',
                        question.multiSelect ? 'rounded-[4px]' : 'rounded-full',
                        draft.customEnabled
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-muted-foreground/45 bg-background',
                      )}
                    >
                      {draft.customEnabled ? (
                        question.multiSelect ? (
                          <Check className="size-2.5" strokeWidth={2.5} />
                        ) : (
                          <span className="size-1.5 rounded-full bg-primary-foreground" />
                        )
                      ) : null}
                    </span>
                    <span className="font-medium text-foreground">其他（自定义回答）</span>
                  </button>

                  {draft.customEnabled ? (
                    <input
                      type="text"
                      value={draft.customText}
                      disabled={isLocked}
                      placeholder="请输入您的补充说明或具体要求…"
                      data-slot="ask-question-custom-input"
                      onChange={(e) =>
                        handleCustomTextChange(question.id, question.multiSelect, e.target.value)
                      }
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && allAnswered) {
                          e.preventDefault();
                          void handleSubmit();
                        }
                      }}
                      className="mt-2 h-8 w-full rounded-md border border-border bg-background px-2.5 text-[12.5px] text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus:outline-none"
                    />
                  ) : null}
                </div>
              </div>
            </section>
          );
        })}
      </div>

      {displayedError ? (
        <p className="mt-2.5 text-[12px] text-destructive" role="alert">
          {displayedError}
        </p>
      ) : null}

      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5">
        <span className="text-[11.5px] text-muted-foreground">
          {allAnswered
            ? '所有问题已选择完毕，可直接提交'
            : `请先完成全部选择（${answeredCount}/${parsed.questions.length}）`}
        </span>

        <div className="flex items-center gap-2">
          {onCancel ? (
            <AsyncActionButton
              size="sm"
              variant="outline"
              disabled={isLocked}
              onClick={onCancel}
              className="h-8 px-3 text-[12.5px]"
            >
              <X className="size-3.5" strokeWidth={1.75} />
              <span>跳过问题</span>
            </AsyncActionButton>
          ) : null}

          <AsyncActionButton
            size="sm"
            variant="default"
            loading={isSubmitting}
            disabled={isLocked || !allAnswered}
            onClick={handleSubmit}
            data-slot="ask-question-submit"
            className="h-8 px-3.5 text-[13px]"
          >
            <Check className="size-3.5" strokeWidth={1.75} />
            <span>{mode === 'approval' ? '提交选择' : '提交回答'}</span>
          </AsyncActionButton>
        </div>
      </div>
    </div>
  );
}
