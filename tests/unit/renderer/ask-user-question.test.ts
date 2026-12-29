import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Node 环境下代理 zustand.create 令 SSR 测试直接读取最新 store.getState()
vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return {
    ...actual,
    create: createLive,
  };
});

import type { PendingApproval__Output } from '@shared/types/index';
import {
  ACTIVITY_VERB_LABELS,
  classifyActivityStep,
  type TimelineTurn,
} from '@/entities/timeline/index';
import {
  AskUserQuestionCard,
  applyRecommendedSelections,
  buildAskUserQuestionSubmission,
  createInitialAskQuestionDrafts,
  findPendingTurnAskQuestion,
  hasPendingAskQuestionDecision,
  isAskUserQuestionToolName,
  parseAskUserQuestionApproval,
  parseAskUserQuestionInput,
  parseAskUserQuestionReplyMessage,
  resolveNextAskQuestionStep,
  stripRecommendationMarker,
  stripRedundantAskQuestionFallbackText,
  turnStartsWithAskQuestionReply,
} from '@/features/approval/index';
import { ApprovalItem } from '@/features/approval/ApprovalItem';
import { MessageTurn } from '@/features/chat-timeline/index';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('BUG 0012: AskUserQuestion / ask_question 交互问答解析与渲染', () => {
  const antigravityPayload = JSON.stringify({
    questions: [
      {
        is_multi_select: false,
        options: [
          '(Recommended) 方案 A — 先做核心能力再补细节',
          '方案 B — 全量一次性交付',
        ],
        question: '你希望优先采取哪种迭代策略？',
      },
      {
        is_multi_select: true,
        options: [
          '单元测试（推荐）',
          '文档归档',
          '手工冒烟检查',
        ],
        question: '希望附加哪些验证步骤？',
      },
    ],
  });

  const claudePayload = JSON.stringify({
    questions: [
      {
        header: '认证方式',
        question: '请选择项目登录鉴权方案？',
        multiSelect: false,
        options: [
          { label: 'OAuth 2.0 (Recommended)', description: '适合统一身份网关' },
          { label: '本地令牌', description: '适合离线内网部署' },
        ],
      },
    ],
  });

  it('识别各类 ask_question 与 AskUserQuestion 工具名并剥离推荐标记', () => {
    expect(isAskUserQuestionToolName('ask_question')).toBe(true);
    expect(isAskUserQuestionToolName('AskUserQuestion')).toBe(true);
    expect(isAskUserQuestionToolName('default_api:ask_question')).toBe(true);
    expect(isAskUserQuestionToolName('read_file')).toBe(false);

    expect(stripRecommendationMarker('(Recommended) 方案 A')).toEqual({
      label: '方案 A',
      recommended: true,
    });
    expect(stripRecommendationMarker('OAuth 2.0 (Recommended)')).toEqual({
      label: 'OAuth 2.0',
      recommended: true,
    });
    expect(stripRecommendationMarker('常规选项（推荐）')).toEqual({
      label: '常规选项',
      recommended: true,
    });
  });

  it('同时解析 Antigravity ask_question 与 Claude AskUserQuestion 载荷并构建答案', () => {
    const parsedAgy = parseAskUserQuestionInput('ask_question', antigravityPayload);
    expect(parsedAgy).not.toBeNull();
    expect(parsedAgy?.sourceFormat).toBe('ask_question');
    expect(parsedAgy?.questions).toHaveLength(2);
    expect(parsedAgy?.questions[0]?.multiSelect).toBe(false);
    expect(parsedAgy?.questions[0]?.options[0]?.recommended).toBe(true);
    expect(parsedAgy?.questions[0]?.options[0]?.label).toBe('方案 A — 先做核心能力再补细节');
    expect(parsedAgy?.questions[1]?.multiSelect).toBe(true);
    expect(parsedAgy?.questions[1]?.options[0]?.recommended).toBe(true);

    const parsedClaude = parseAskUserQuestionInput('AskUserQuestion', claudePayload);
    expect(parsedClaude).not.toBeNull();
    expect(parsedClaude?.sourceFormat).toBe('AskUserQuestion');
    expect(parsedClaude?.questions[0]?.header).toBe('认证方式');
    expect(parsedClaude?.questions[0]?.options[0]?.description).toBe('适合统一身份网关');

    const initialDrafts = createInitialAskQuestionDrafts(parsedAgy!);
    const recommendedDrafts = applyRecommendedSelections(parsedAgy!, initialDrafts);
    const submission = buildAskUserQuestionSubmission(
      parsedAgy!,
      recommendedDrafts,
      antigravityPayload,
    );

    expect(submission.answers).toEqual({
      '你希望优先采取哪种迭代策略？': '方案 A — 先做核心能力再补细节',
      '希望附加哪些验证步骤？': '单元测试',
    });
    expect(submission.replyPrompt).toContain('方案 A — 先做核心能力再补细节');
    expect(submission.summaryText).toContain('已回答：');

    const rewritten = JSON.parse(submission.updatedInputJson) as Record<string, unknown>;
    expect(rewritten.answers).toEqual(submission.answers);
    expect(Array.isArray(rewritten.questions)).toBe(true);
  });

  it('时间线分类器将 ask_question 归类为 question 动词并提取摘要目标', () => {
    const meta = classifyActivityStep('ask_question', antigravityPayload, '');
    expect(meta.verb).toBe('question');
    expect(meta.verbLabel).toEqual(ACTIVITY_VERB_LABELS.question);
    expect(meta.target).toContain('2 个问题');
  });

  it('AskUserQuestionCard 采用分步向导呈现单题与末页总览，而非一次性摊开全部题目', () => {
    const parsedMulti = parseAskUserQuestionInput('ask_question', antigravityPayload)!;
    // 默认仅展示第 1 题（不把第 2 题同步平铺在正文里）
    const step0Html = renderToStaticMarkup(
      React.createElement(AskUserQuestionCard, {
        parsed: parsedMulti,
        rawInputJson: antigravityPayload,
        mode: 'turn',
        onSubmit: async () => undefined,
      }),
    );

    expect(step0Html).toContain('data-slot="ask-user-question-card"');
    expect(step0Html).toContain('data-active-step="0"');
    expect(step0Html).toContain('data-slot="ask-question-stepper"');
    expect(step0Html).toContain('第 1 / 2 题');
    expect(step0Html).toContain('你希望优先采取哪种迭代策略？');
    expect(step0Html).not.toContain('希望附加哪些验证步骤？');
    expect(step0Html).toContain('data-slot="ask-question-skip"');
    expect(step0Html).toContain('data-slot="ask-question-next"');
    expect(step0Html).not.toContain('data-slot="ask-question-skip-all"');
    expect(step0Html).not.toContain('data-slot="ask-question-submit"');

    // 第 2 题为多选，渲染多选提示与「查看总览」按钮
    const step1Html = renderToStaticMarkup(
      React.createElement(AskUserQuestionCard, {
        parsed: parsedMulti,
        rawInputJson: antigravityPayload,
        mode: 'turn',
        initialStep: 1,
        onSubmit: async () => undefined,
      }),
    );
    expect(step1Html).toContain('第 2 / 2 题');
    expect(step1Html).toContain('希望附加哪些验证步骤？');
    expect(step1Html).toContain('多选');
    expect(step1Html).toContain('查看总览');
    expect(step1Html).not.toContain('data-slot="ask-question-skip-all"');

    // 最后一页为总览确认页，汇总全部题目并提供提交按钮与「跳过全部」
    const reviewHtml = renderToStaticMarkup(
      React.createElement(AskUserQuestionCard, {
        parsed: parsedMulti,
        rawInputJson: antigravityPayload,
        mode: 'approval',
        initialStep: 2,
        onSubmit: async () => undefined,
        onCancel: async () => undefined,
      }),
    );
    expect(reviewHtml).toContain('data-review-step="true"');
    expect(reviewHtml).toContain('data-slot="ask-question-review"');
    expect(reviewHtml).toContain('总览确认');
    expect(reviewHtml).toContain('你希望优先采取哪种迭代策略？');
    expect(reviewHtml).toContain('希望附加哪些验证步骤？');
    expect(reviewHtml).toContain('data-slot="ask-question-submit"');
    expect(reviewHtml).toContain('data-slot="ask-question-skip-all"');
    expect(reviewHtml).toContain('空白跳过');
    expect(reviewHtml).toContain('跳过全部');

    // 步骤推进纯函数验证：单题保持在 0 不设总览，多题逐题前进并在总览页封顶
    expect(resolveNextAskQuestionStep(0, 1)).toBe(0);
    expect(resolveNextAskQuestionStep(0, 2)).toBe(1);
    expect(resolveNextAskQuestionStep(1, 2)).toBe(2);
    expect(resolveNextAskQuestionStep(2, 2)).toBe(2);

    // Claude 单题载荷：第 1 题保留 header / description / 推荐标记 / 自定义输入
    const parsedClaude = parseAskUserQuestionInput('AskUserQuestion', claudePayload)!;
    const claudeHtml = renderToStaticMarkup(
      React.createElement(AskUserQuestionCard, {
        parsed: parsedClaude,
        rawInputJson: claudePayload,
        mode: 'approval',
        onSubmit: async () => undefined,
        onCancel: async () => undefined,
      }),
    );
    expect(claudeHtml).toContain('认证方式');
    expect(claudeHtml).toContain('请选择项目登录鉴权方案？');
    expect(claudeHtml).toContain('OAuth 2.0');
    expect(claudeHtml).toContain('适合统一身份网关');
    expect(claudeHtml).toContain('推荐');
    expect(claudeHtml).toContain('一键选推荐');
    expect(claudeHtml).toContain('其他（自定义回答）');
  });

  it('ApprovalItem 对 AskUserQuestion 审批项渲染交互问答卡片而非普通允许按钮', () => {
    const approval: PendingApproval__Output = {
      approvalId: 'apr-ask-1',
      sessionId: 'sess-1',
      turnId: 'turn-1',
      toolCallId: 'tc-ask-1',
      toolName: 'AskUserQuestion',
      inputJson: claudePayload,
      reason: '需要用户选择鉴权方式',
      supportsRewrite: true,
      createdUnixMs: '1700000000000',
      originSessionId: '',
      expandsParentScope: false,
      syncProjectIds: [],
      interactionKind: '',
      options: [],
      placeholder: '',
      prefill: '',
      subagentId: '',
      subagentTitle: '',
      elicitationId: '',
      elicitationUrl: '',
      originHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
      originModelId: '',
      originTitle: '',
      decisionContext: '',
      toolMeta: null,
    };
    expect(parseAskUserQuestionApproval(approval)).not.toBeNull();

    const html = renderToStaticMarkup(
      React.createElement(ApprovalItem, {
        approval,
        variant: 'dock',
        showConnector: false,
        isPrimaryShortcutTarget: true,
        onDecide: async () => undefined,
      }),
    );

    expect(html).toContain('data-approval-kind="ask_question"');
    expect(html).toContain('需要您的确认');
    expect(html).not.toContain('等待回答问题');
    expect(html).toContain('data-slot="ask-user-question-card"');
    expect(html).not.toContain('允许执行');
  });

  it('BUG 0092：实时态交互问答不再内联插入 MessageTurn，而是由 findPendingTurnAskQuestion 收口至输入舱顶沿 DockedRim', () => {
    const baseTurn: TimelineTurn = {
      turnId: 'turn-ask',
      status: 'completed',
      startedUnixMs: 1700000000000,
      items: [
        {
          id: 'tool-ask-1',
          kind: 'tool_call',
          turnId: 'turn-ask',
          toolCallId: 'tc-ask-99',
          toolName: 'ask_question',
          inputJson: antigravityPayload,
          output: '',
          isError: false,
          status: 'running',
          timestampUnixMs: 1700000001000,
          activity: classifyActivityStep('ask_question', antigravityPayload, ''),
        },
        {
          id: 'prose-fallback',
          kind: 'assistant',
          turnId: 'turn-ask',
          text: '请确认上述问题后继续。',
          timestampUnixMs: 1700000002000,
        },
      ],
    };

    // 1. MessageTurn 内部不再内联渲染实时态交互问答卡，也不在时间轴残留「提问中」占位行
    const latestHtml = renderToStaticMarkup(
      React.createElement(MessageTurn, {
        turn: baseTurn,
        isLatestTurn: true,
      }),
    );
    expect(latestHtml).not.toContain('data-slot="ask-user-question-card"');
    expect(latestHtml).not.toContain('提问中');

    // 2. findPendingTurnAskQuestion 精准提取最新未作答提问供 SessionChatPage 顶沿 DockedRim 呈现
    const pending = findPendingTurnAskQuestion([baseTurn], null);
    expect(pending?.tool.toolCallId).toBe('tc-ask-99');
    expect(pending?.parsed.questions).toHaveLength(2);

    // 已被阻塞审批区接管或本地已提交时不再重复弹出顶沿托盘
    expect(
      findPendingTurnAskQuestion([baseTurn], null, {
        blockedQuestionToolIds: new Set(['tc-ask-99']),
      }),
    ).toBeNull();
    expect(
      findPendingTurnAskQuestion([baseTurn], null, {
        submittedQuestionIds: ['tc-ask-99'],
      }),
    ).toBeNull();

    // 顶沿紧凑形态渲染校验
    const rimHtml = renderToStaticMarkup(
      React.createElement(AskUserQuestionCard, {
        parsed: pending!.parsed,
        rawInputJson: antigravityPayload,
        mode: 'turn',
        variant: 'rim',
        onSubmit: async () => undefined,
      }),
    );
    expect(rimHtml).toContain('data-question-variant="rim"');
    expect(rimHtml).toContain('data-slot="ask-question-next"');
  });

  it('清洗上游 Harness 在卡片上方重复输出的纯文本题目选项，并保留有效前言说明', () => {
    const parsedAgy = parseAskUserQuestionInput('ask_question', antigravityPayload)!;
    const pureFallback = [
      '你希望优先采取哪种迭代策略？',
      '- [1] (Recommended) 方案 A — 先做核心能力再补细节',
      '- [2] 方案 B — 全量一次性交付',
      '',
      '希望附加哪些验证步骤？',
      '- [1] 单元测试（推荐）',
      '- [2] 文档归档',
      '- [3] 手工冒烟检查',
    ].join('\n');

    expect(stripRedundantAskQuestionFallbackText(pureFallback, [parsedAgy])).toBe('');

    const withPreface = `我已经排查完三个模块，请确认以下两点：\n\n${pureFallback}`;
    expect(stripRedundantAskQuestionFallbackText(withPreface, [parsedAgy])).toBe(
      '我已经排查完三个模块，请确认以下两点：',
    );

    // MessageTurn 渲染时不应在时间轴输出重复的 - [1] 选项文本，也不内联渲染实时问答卡
    const turnWithFallback: TimelineTurn = {
      turnId: 'turn-ask-fallback',
      status: 'completed',
      startedUnixMs: 1700000000000,
      items: [
        {
          id: 'tool-ask-1',
          kind: 'tool_call',
          turnId: 'turn-ask-fallback',
          toolCallId: 'tc-ask-100',
          toolName: 'ask_question',
          inputJson: antigravityPayload,
          output: '',
          isError: false,
          status: 'running',
          timestampUnixMs: 1700000001000,
          activity: classifyActivityStep('ask_question', antigravityPayload, ''),
        },
        {
          id: 'prose-dup',
          kind: 'assistant',
          turnId: 'turn-ask-fallback',
          text: pureFallback,
          timestampUnixMs: 1700000002000,
        },
      ],
    };

    const html = renderToStaticMarkup(
      React.createElement(MessageTurn, {
        turn: turnWithFallback,
        isLatestTurn: true,
      }),
    );
    expect(html).not.toContain('data-slot="ask-user-question-card"');
    expect(html).not.toContain('- [1]');
    expect(html).not.toContain('data-slot="assistant-prose"');
  });

  it('BUG 0092：问答完成后收敛为单一无卡片时间轴留痕条目，不分裂「提问中 / 已提问 + 已确认问答」', () => {
    const parsedAgy = parseAskUserQuestionInput('ask_question', antigravityPayload)!;
    const drafts = applyRecommendedSelections(parsedAgy, createInitialAskQuestionDrafts(parsedAgy));
    const submission = buildAskUserQuestionSubmission(parsedAgy, drafts, antigravityPayload);

    const parsedReply = parseAskUserQuestionReplyMessage(submission.replyPrompt);
    expect(parsedReply?.items).toEqual([
      {
        question: '你希望优先采取哪种迭代策略？',
        answer: '方案 A — 先做核心能力再补细节',
      },
      {
        question: '希望附加哪些验证步骤？',
        answer: '单元测试',
      },
    ]);

    // 兼容解析历史格式
    const legacyReply = parseAskUserQuestionReplyMessage(
      '以下是我的选择：\n1. 认证方式：OAuth 2.0\n2. 范围：全仓',
    );
    expect(legacyReply?.items).toHaveLength(2);
    expect(parseAskUserQuestionReplyMessage('普通的用户聊天提问')).toBeNull();

    // 场景 1：同一轮中同时存在 running/completed 提问工具步骤 + 回执消息 -> 仅保留单一简洁时间轴留痕
    const sameTurnCombined: TimelineTurn = {
      turnId: 'turn-ask-combined',
      status: 'completed',
      startedUnixMs: 1700000010000,
      items: [
        {
          id: 'tool-ask-running',
          kind: 'tool_call',
          turnId: 'turn-ask-combined',
          toolCallId: 'tc-ask-1',
          toolName: 'ask_question',
          inputJson: antigravityPayload,
          output: '',
          isError: false,
          status: 'running',
          timestampUnixMs: 1700000010100,
          activity: classifyActivityStep('ask_question', antigravityPayload, ''),
        },
        {
          id: 'msg-follow-up-reply',
          kind: 'follow_up',
          turnId: 'turn-ask-combined',
          text: submission.replyPrompt,
          timestampUnixMs: 1700000010500,
        },
        {
          id: 'tool-ask-done',
          kind: 'tool_call',
          turnId: 'turn-ask-combined',
          toolCallId: 'tc-ask-2',
          toolName: 'ask_question',
          inputJson: antigravityPayload,
          output: 'done',
          isError: false,
          status: 'completed',
          timestampUnixMs: 1700000010900,
          activity: classifyActivityStep('ask_question', antigravityPayload, 'done'),
        },
      ],
    };

    const combinedHtml = renderToStaticMarkup(
      React.createElement(MessageTurn, {
        turn: sameTurnCombined,
      }),
    );
    expect(combinedHtml).toContain('data-slot="ask-question-reply-card"');
    expect(combinedHtml).toContain('已确认问答');
    expect(combinedHtml).toContain('共 2 项');
    // 已彻底收敛，不出现分裂的「提问中」「已提问」及旧厚重大灰框样式
    expect(combinedHtml).not.toContain('提问中');
    expect(combinedHtml).not.toContain('已提问');
    expect(combinedHtml).not.toContain('bg-muted/30');
    expect(combinedHtml).not.toContain('border-l-2');
    expect(combinedHtml).not.toContain('data-slot="user-message"');

    // 同轮已有回执时，findPendingTurnAskQuestion 返回 null
    expect(findPendingTurnAskQuestion([sameTurnCombined], null)).toBeNull();

    // 场景 2：跨轮承接（下一轮以问答回执开场）-> 上一轮末尾的提问步骤收敛隐藏
    const prevAskTurn: TimelineTurn = {
      turnId: 'turn-prev-ask',
      status: 'completed',
      startedUnixMs: 1700000000000,
      items: [
        {
          id: 'tool-prev-ask',
          kind: 'tool_call',
          turnId: 'turn-prev-ask',
          toolCallId: 'tc-prev-1',
          toolName: 'ask_question',
          inputJson: antigravityPayload,
          output: '',
          isError: false,
          status: 'running',
          timestampUnixMs: 1700000001000,
          activity: classifyActivityStep('ask_question', antigravityPayload, ''),
        },
      ],
    };
    const nextReplyTurn: TimelineTurn = {
      turnId: 'turn-next-reply',
      status: 'completed',
      startedUnixMs: 1700000010000,
      items: [
        {
          id: 'msg-user-ask-reply',
          kind: 'user',
          turnId: 'turn-next-reply',
          text: submission.replyPrompt,
          timestampUnixMs: 1700000010000,
        },
      ],
    };
    expect(turnStartsWithAskQuestionReply(nextReplyTurn)).toBe(true);
    const prevTurnHtml = renderToStaticMarkup(
      React.createElement(MessageTurn, {
        turn: prevAskTurn,
        hasSubsequentAskReply: true,
      }),
    );
    expect(prevTurnHtml).toBe('');
  });

  it('触发 ask_question 且回合收敛为 completed 时，hasPendingAskQuestionDecision 必须阻断待发队列自动续发', () => {
    const turnWithPendingAsk: TimelineTurn = {
      turnId: 'turn-ask-gate',
      status: 'completed',
      startedUnixMs: 1700000020000,
      items: [
        {
          id: 'tool-ask-gate',
          kind: 'tool_call',
          turnId: 'turn-ask-gate',
          toolCallId: 'tc-ask-gate-1',
          toolName: 'ask_question',
          inputJson: antigravityPayload,
          output: '',
          isError: false,
          status: 'running',
          timestampUnixMs: 1700000021000,
          activity: classifyActivityStep('ask_question', antigravityPayload, ''),
        },
      ],
    };

    // 1. 回合已 completed 但 ask_question 待用户决策：必须返回 true 阻断队列自动发送
    expect(hasPendingAskQuestionDecision([turnWithPendingAsk], null)).toBe(true);

    // 2. 即使 inputJson 仍在流式拼接不完整，只要工具名是 ask_question 且未完成，也必须返回 true
    const turnWithStreamingAsk: TimelineTurn = {
      ...turnWithPendingAsk,
      items: [
        {
          ...(turnWithPendingAsk.items[0] as Extract<TimelineTurn['items'][number], { kind: 'tool_call' }>),
          inputJson: '{"questions":[',
        },
      ],
    };
    expect(hasPendingAskQuestionDecision([], turnWithStreamingAsk)).toBe(true);

    // 3. 已被审批通道接管时仍应返回 true（保持队列阻断）
    expect(
      hasPendingAskQuestionDecision([turnWithPendingAsk], null, {
        blockedQuestionToolIds: new Set(['tc-ask-gate-1']),
      }),
    ).toBe(true);

    // 4. 用户提交作答后（submittedQuestionIds 包含该 toolCallId）才解除此门控
    expect(
      hasPendingAskQuestionDecision([turnWithPendingAsk], null, {
        submittedQuestionIds: ['tc-ask-gate-1'],
      }),
    ).toBe(false);
  });
});
