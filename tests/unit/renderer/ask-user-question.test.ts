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
  isAskUserQuestionToolName,
  parseAskUserQuestionApproval,
  parseAskUserQuestionInput,
  stripRecommendationMarker,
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

  it('AskUserQuestionCard 正确渲染单选、多选、推荐标记与自定义输入区域', () => {
    const parsed = parseAskUserQuestionInput('AskUserQuestion', claudePayload)!;
    const html = renderToStaticMarkup(
      React.createElement(AskUserQuestionCard, {
        parsed,
        rawInputJson: claudePayload,
        mode: 'approval',
        onSubmit: async () => undefined,
        onCancel: async () => undefined,
      }),
    );

    expect(html).toContain('data-slot="ask-user-question-card"');
    expect(html).toContain('认证方式');
    expect(html).toContain('请选择项目登录鉴权方案？');
    expect(html).toContain('OAuth 2.0');
    expect(html).toContain('适合统一身份网关');
    expect(html).toContain('推荐');
    expect(html).toContain('一键选推荐');
    expect(html).toContain('其他（自定义回答）');
    expect(html).toContain('提交选择');
    expect(html).toContain('跳过问题');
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
    expect(html).toContain('等待回答问题');
    expect(html).toContain('data-slot="ask-user-question-card"');
    expect(html).not.toContain('允许执行');
  });

  it('MessageTurn 仅对最新且未阻塞/未完成的 ask_question 轮次内联渲染交互问答卡', () => {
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

    const latestHtml = renderToStaticMarkup(
      React.createElement(MessageTurn, {
        turn: baseTurn,
        isLatestTurn: true,
      }),
    );
    expect(latestHtml).toContain('data-slot="ask-user-question-card"');
    expect(latestHtml).toContain('提交回答');

    // 非最末轮次不可继续显示可点击问答卡
    const historyHtml = renderToStaticMarkup(
      React.createElement(MessageTurn, {
        turn: baseTurn,
        isLatestTurn: false,
      }),
    );
    expect(historyHtml).not.toContain('data-slot="ask-user-question-card"');

    // 已被阻塞审批区接管的问题不重复渲染内联卡
    const blockedHtml = renderToStaticMarkup(
      React.createElement(MessageTurn, {
        turn: baseTurn,
        isLatestTurn: true,
        blockedQuestionToolIds: new Set(['tc-ask-99']),
      }),
    );
    expect(blockedHtml).not.toContain('data-slot="ask-user-question-card"');
  });
});
