import { describe, expect, it } from 'vitest';
import {
  findPendingTurnAskQuestion,
  hasPendingAskQuestionDecision,
} from '@/features/approval/askQuestion';
import type { ActivityStepMeta, TimelineTurn } from '@/entities/timeline';

const MOCK_ACTIVITY: ActivityStepMeta = {
  verb: 'question',
  verbLabel: { active: '提问中', done: '已提问' },
  target: 'ask_question',
};

describe('BUG 0097: Non-blocking ask_question completed immediately is still recognized as pending decision', () => {
  it('detects immediately completed ask_question without subsequent tool call or answer', () => {
    const turn: TimelineTurn = {
      turnId: 'turn-1',
      status: 'completed',
      startedUnixMs: 1000,
      settledUnixMs: 1100,
      items: [
        {
          id: 'tc-ask-1',
          kind: 'tool_call',
          turnId: 'turn-1',
          toolCallId: 'tc-ask-1',
          toolName: 'ask_question',
          inputJson: JSON.stringify({
            questions: [
              {
                question: '选择哪个方案？',
                options: ['方案 A', '方案 B'],
              },
            ],
          }),
          output: 'Waiting for user response',
          isError: false,
          status: 'completed',
          timestampUnixMs: 1050,
          activity: MOCK_ACTIVITY,
        },
      ],
    };

    expect(hasPendingAskQuestionDecision([turn], null)).toBe(true);
    const pending = findPendingTurnAskQuestion([turn], null);
    expect(pending?.tool.toolCallId).toBe('tc-ask-1');
  });

  it('does not treat completed ask_question as pending once subsequent non-question tool ran or tool returned user answer', () => {
    const answeredTurn: TimelineTurn = {
      turnId: 'turn-2',
      status: 'completed',
      startedUnixMs: 2000,
      settledUnixMs: 2200,
      items: [
        {
          id: 'tc-ask-2',
          kind: 'tool_call',
          turnId: 'turn-2',
          toolCallId: 'tc-ask-2',
          toolName: 'AskUserQuestion',
          inputJson: JSON.stringify({
            questions: [{ question: '继续吗？', options: ['是', '否'] }],
          }),
          output: 'User answered: 是',
          isError: false,
          status: 'completed',
          timestampUnixMs: 2050,
          activity: MOCK_ACTIVITY,
        },
        {
          id: 'tc-read-1',
          kind: 'tool_call',
          turnId: 'turn-2',
          toolCallId: 'tc-read-1',
          toolName: 'read_file',
          inputJson: '{}',
          output: 'ok',
          isError: false,
          status: 'completed',
          timestampUnixMs: 2100,
          activity: MOCK_ACTIVITY,
        },
      ],
    };

    expect(hasPendingAskQuestionDecision([answeredTurn], null)).toBe(false);
    expect(findPendingTurnAskQuestion([answeredTurn], null)).toBeNull();
  });
});
