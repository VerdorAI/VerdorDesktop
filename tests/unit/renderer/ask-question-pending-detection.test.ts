import { describe, expect, it } from 'vitest';
import type { StoredMessage__Output } from '@shared/types/index';
import {
  classifyActivityStep,
  type TimelineTurn,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { storedMessagesToTurns } from '@/entities/timeline/stored-messages';
import {
  findPendingTurnAskQuestion,
  hasActiveLocalQuestionSuppression,
  hasPendingAskQuestionDecision,
  parseAskUserQuestionInput,
} from '@/features/approval/index';

const QUESTIONS_JSON = JSON.stringify({
  questions: [{ question: '请选择构建目标？', options: ['Desktop', 'Daemon'] }],
});

function makeToolItem(
  turnId: string,
  toolCallId: string,
  overrides: Partial<ToolCallTimelineItem> = {},
): ToolCallTimelineItem {
  const toolName = overrides.toolName ?? 'ask_question';
  const inputJson = overrides.inputJson ?? QUESTIONS_JSON;
  const output = overrides.output ?? '';
  return {
    id: `tool-${toolCallId}`,
    kind: 'tool_call',
    turnId,
    toolCallId,
    toolName,
    inputJson,
    output,
    isError: false,
    status: 'completed',
    timestampUnixMs: 2000,
    activity: classifyActivityStep(toolName, inputJson, output, null),
    ...overrides,
  };
}

describe('BUG 0204 · AskQuestion 待答判定、伴生工具豁免与 Schema 对齐', () => {
  it('N1：正常待答提示（含「等待用户回答」与待答 JSON 占位）不得被误判为已作答', () => {
    const pendingOutputs = [
      '',
      '已向用户发起提问，请等待用户回答',
      '等待用户回答中',
      '{"status":"pending","answers":{}}',
      '{"questions":[{"question":"选择目标"}],"answers":null}',
      "Waiting for user's answer: do not continue",
      'Answer: pending',
      'Answers: null',
      '{"selected_value":null}',
    ];
    for (const output of pendingOutputs) {
      const turn: TimelineTurn = {
        turnId: 'turn-n1',
        status: 'completed',
        startedUnixMs: 1000,
        settledUnixMs: 2000,
        items: [makeToolItem('turn-n1', 'tc-n1', { output })],
      };
      expect(findPendingTurnAskQuestion([turn], null), `output=${output}`).not.toBeNull();
      expect(hasPendingAskQuestionDecision([turn], null), `output=${output}`).toBe(true);
    }

    const answeredOutputs = [
      '用户已回答：Desktop',
      '已选择：Daemon',
      'User answered: Desktop',
      'user has answered the questions',
      'A1: Desktop',
      'Answer: Desktop',
      '{"selected_value":"Desktop"}',
      '{"answers":{"是否继续部署？":"继续"}}',
    ];
    for (const output of answeredOutputs) {
      const turn: TimelineTurn = {
        turnId: 'turn-n1-done',
        status: 'completed',
        startedUnixMs: 1000,
        settledUnixMs: 2000,
        items: [makeToolItem('turn-n1-done', 'tc-n1-done', { output })],
      };
      expect(findPendingTurnAskQuestion([turn], null), `output=${output}`).toBeNull();
    }
  });

  it('#2b / #2a：ask_question 尾随计划追踪工具或 synthetic 合成卡不触发 sawSubsequentToolCall 误杀，实质工具仍正常收敛', () => {
    const turnWithPlanAndSynthetic: TimelineTurn = {
      turnId: 'turn-plan',
      status: 'completed',
      startedUnixMs: 1000,
      settledUnixMs: 2000,
      items: [
        makeToolItem('turn-plan', 'tc-ask-1', { output: '等待用户回答' }),
        makeToolItem('turn-plan', 'tc-plan-1', {
          toolName: 'TodoWrite',
          inputJson: '{"todos":[{"content":"等待用户选择","status":"in_progress"}]}',
          output: 'ok',
        }),
        makeToolItem('turn-plan', 'tc-plan-2', {
          toolName: 'update_steps',
          inputJson: '{"steps":[{"title":"待确认","status":"pending"}]}',
          output: 'ok',
        }),
        makeToolItem('turn-plan', 'tc-synth-1', {
          toolName: 'verdor_artifact_create',
          inputJson: '',
          output: '',
          toolMeta: {
            canonicalName: 'verdor_artifact_create',
            nativeDomain: 'NATIVE_TOOL_DOMAIN_ARTIFACT',
            phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
            synthetic: true,
          } as unknown as ToolCallTimelineItem['toolMeta'],
        }),
      ],
    };
    expect(findPendingTurnAskQuestion([turnWithPlanAndSynthetic], null)?.tool.toolCallId).toBe(
      'tc-ask-1',
    );
    expect(hasPendingAskQuestionDecision([turnWithPlanAndSynthetic], null)).toBe(true);

    const turnWithRealFollowupTool: TimelineTurn = {
      ...turnWithPlanAndSynthetic,
      turnId: 'turn-real-next',
      items: [
        ...turnWithPlanAndSynthetic.items,
        makeToolItem('turn-real-next', 'tc-edit-1', {
          toolName: 'edit_file',
          inputJson: '{"path":"a.ts"}',
          output: 'ok',
        }),
      ],
    };
    expect(findPendingTurnAskQuestion([turnWithRealFollowupTool], null)).toBeNull();
  });

  it('#5c：同轮经 steer 答完第 1 题后发起第 2 题时，前序答复不得误杀第 2 题 Rim', () => {
    const turn: TimelineTurn = {
      turnId: 'turn-multi-ask',
      status: 'running',
      startedUnixMs: 1000,
      items: [
        makeToolItem('turn-multi-ask', 'tc-ask-1', { output: '' }),
        {
          id: 'steer-reply-1',
          kind: 'steer',
          turnId: 'turn-multi-ask',
          text: '我的选择如下：\n1. 请选择构建目标？：Desktop',
          timestampUnixMs: 2100,
        },
        makeToolItem('turn-multi-ask', 'tc-ask-2', {
          inputJson: JSON.stringify({
            questions: [{ question: '是否开启签名？', options: ['开启', '跳过'] }],
          }),
          output: '',
        }),
      ],
    };
    const found = findPendingTurnAskQuestion([], turn);
    expect(found?.tool.toolCallId).toBe('tc-ask-2');
    expect(found?.parsed.questions[0]?.question).toBe('是否开启签名？');
    expect(hasPendingAskQuestionDecision([], turn)).toBe(true);
  });

  it('N3 / #4：兼容顶层 prompt/title 单题、server/ask_question 分类与 storedMessagesToTurns 工具名回填', () => {
    const parsedPrompt = parseAskUserQuestionInput(
      'server/ask_question',
      JSON.stringify({ prompt: '请选择部署环境？', options: ['Staging', 'Prod'] }),
    );
    expect(parsedPrompt?.questions[0]?.question).toBe('请选择部署环境？');

    const parsedTitle = parseAskUserQuestionInput(
      'tools.request_user_input',
      JSON.stringify({ title: '确认清理缓存？', options: ['确认', '取消'] }),
    );
    expect(parsedTitle?.questions[0]?.question).toBe('确认清理缓存？');

    const activity = classifyActivityStep('server/ask_question', QUESTIONS_JSON, '', null);
    expect(activity.verb).toBe('question');

    const messages = [
      {
        messageId: 'm-1',
        seq: '1',
        turnId: 'turn-stored',
        role: 'MESSAGE_ROLE_ASSISTANT',
        createdUnixMs: '1000',
        blocks: [
          {
            block: 'toolUse',
            toolUse: {
              toolCallId: 'tc-stored-1',
              toolName: 'other',
              inputJson: QUESTIONS_JSON,
            },
          },
          {
            block: 'toolResult',
            toolResult: {
              toolCallId: 'tc-stored-1',
              toolName: 'ask_question',
              output: '',
              isError: false,
            },
          },
        ],
      },
    ] as unknown as StoredMessage__Output[];

    const { turns } = storedMessagesToTurns(messages, null);
    expect(turns).toHaveLength(1);
    const pending = findPendingTurnAskQuestion(turns, null);
    expect(pending?.tool.toolName).toBe('ask_question');
    expect(pending?.parsed.questions[0]?.question).toBe('请选择构建目标？');

    // #5b 精准抑制验证：历史残留的旧 submittedQuestionIds 不命中当前轮 tc-stored-1。
    expect(
      hasActiveLocalQuestionSuppression(turns, null, {
        submittedQuestionIds: ['tc-old-stale-id'],
        runtimeWaitingForDecision: true,
        runtimeWaitingDecisionTurnId: 'turn-stored',
      }),
    ).toBe(false);
    expect(
      hasActiveLocalQuestionSuppression(turns, null, {
        submittedQuestionIds: ['tc-stored-1'],
        runtimeWaitingForDecision: true,
        runtimeWaitingDecisionTurnId: 'turn-stored',
      }),
    ).toBe(true);
  });
});
