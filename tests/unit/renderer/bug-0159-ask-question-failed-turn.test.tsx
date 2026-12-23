import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  applySessionFrame,
  createEmptySessionViewState,
  hydrateSessionSnapshot,
  type TimelineTurn,
} from '@/entities/timeline/index';
import {
  findPendingTurnAskQuestion,
  hasPendingAskQuestionDecision,
  isUndeliveredFailedTurn,
} from '@/features/approval/index';
import { FlowTimelineBlockView } from '@/features/chat-timeline/FlowTimelineBlockView';
import { flattenTurnToBlocks } from '@/features/chat-timeline/timelineBlocks';
import { MotionFeatureBoundary } from '@/lib/motion';
import { presentError } from '@/lib/presentError';

const AGY_MEDIA_ERR = "Media attachments can't answer the agent's pending question; reply in text";

function makeAskTurn(turnId = 'turn-ask-1'): TimelineTurn {
  return {
    turnId,
    status: 'completed',
    startedUnixMs: 1_000,
    settledUnixMs: 1_500,
    items: [
      {
        id: 'u-1',
        kind: 'user',
        turnId,
        text: '帮我检查一下界面问题',
        timestampUnixMs: 1_000,
      },
      {
        id: 'tc-ask-1',
        kind: 'tool_call',
        turnId,
        toolCallId: 'tc-ask-1',
        toolName: 'ask_question',
        inputJson: JSON.stringify({
          questions: [
            {
              question: '你希望优先排查哪个区域？',
              options: [{ label: '右侧面板' }, { label: '时间轴滚动条' }],
            },
          ],
        }),
        output: '',
        status: 'running',
        isError: false,
        timestampUnixMs: 1_200,
        activity: {
          verb: 'question',
          verbLabel: { active: '等待回答', done: '已提问' },
          target: '你希望优先排查哪个区域？',
        },
      },
    ],
  };
}

function makeUndeliveredFailedImageTurn(turnId = 'turn-failed-2'): TimelineTurn {
  return {
    turnId,
    status: 'failed',
    errorMessage: AGY_MEDIA_ERR,
    startedUnixMs: 2_000,
    settledUnixMs: 2_020,
    items: [
      {
        id: 'u-2',
        kind: 'user',
        turnId,
        text: '我给你附上截图了',
        attachments: [
          {
            name: 'screenshot.png',
            mimeType: 'image/png',
            kind: 'ATTACHMENT_KIND_IMAGE',
            sizeBytes: 1024,
            localPath: '/tmp/screenshot.png',
          },
        ],
        timestampUnixMs: 2_000,
      },
    ],
  };
}

describe('BUG 0159 · 提问等待态未送达失败轮次保活问答卡与失败态持久可见', () => {
  it('未送达失败轮次绝不冲掉仍在等待的 AskUserQuestionCard 与队列门控', () => {
    const askTurn = makeAskTurn('turn-ask-1');
    const failedTurn = makeUndeliveredFailedImageTurn('turn-failed-2');

    expect(isUndeliveredFailedTurn(askTurn)).toBe(false);
    expect(isUndeliveredFailedTurn(failedTurn)).toBe(true);

    // 即使不依赖 runtimeState，尾部未送达失败轮次也不得覆盖上一轮的待回答提问
    const pending = findPendingTurnAskQuestion([askTurn, failedTurn], null);
    expect(pending).not.toBeNull();
    expect(pending?.turnId).toBe('turn-ask-1');
    expect(pending?.tool.toolCallId).toBe('tc-ask-1');
    expect(hasPendingAskQuestionDecision([askTurn, failedTurn], null)).toBe(true);

    // 结合 Daemon 权威 runtimeState.waitingForDecision 与 waitingDecisionTurnId 时同样精准定位
    const pendingByRuntime = findPendingTurnAskQuestion([askTurn, failedTurn], null, {
      runtimeWaitingForDecision: true,
      runtimeWaitingDecisionTurnId: 'turn-ask-1',
    });
    expect(pendingByRuntime?.turnId).toBe('turn-ask-1');
    expect(
      hasPendingAskQuestionDecision([], null, {
        runtimeWaitingForDecision: true,
        runtimeWaitingDecisionTurnId: 'turn-ask-1',
      }),
    ).toBe(true);

    // 一旦后续轮次真正完成回答并获得助手回应，待答提问正常消解
    const answeredTurn: TimelineTurn = {
      turnId: 'turn-answer-3',
      status: 'completed',
      startedUnixMs: 3_000,
      settledUnixMs: 3_500,
      items: [
        {
          id: 'u-3',
          kind: 'user',
          turnId: 'turn-answer-3',
          text: '右侧面板',
          timestampUnixMs: 3_000,
        },
        {
          id: 'a-3',
          kind: 'assistant',
          turnId: 'turn-answer-3',
          text: '好的，我来排查右侧面板。',
          timestampUnixMs: 3_400,
        },
      ],
    };
    expect(findPendingTurnAskQuestion([askTurn, failedTurn, answeredTurn], null)).toBeNull();
    expect(hasPendingAskQuestionDecision([askTurn, failedTurn, answeredTurn], null)).toBe(false);
  });

  it('失败轮次在发送后续消息清空全局 lastError 后与快照重载后均保留 failed 状态与错误说明', () => {
    let view = createEmptySessionViewState();

    // Turn 2：发送图文消息后收到 TURN_STATUS_FAILED 结算
    view = applySessionFrame(view, {
      sessionId: 'sess-0159',
      seq: '10',
      turnId: 'turn-failed-2',
      timestampUnixMs: '2000',
      event: 'userTurnCommitted',
      userTurnCommitted: {
        messageId: 'msg-u2',
        clientCmdId: 'cmd-2',
        clientId: 'desktop',
        prompt: '我给你附上截图了',
        mentions: [],
        sourceDeliveryIds: [],
        attachments: [],
        requestedModel: null,
      },
    });
    view = applySessionFrame(view, {
      sessionId: 'sess-0159',
      seq: '11',
      turnId: 'turn-failed-2',
      timestampUnixMs: '2020',
      event: 'turnSettled',
      turnSettled: {
        status: 'TURN_STATUS_FAILED',
        errorMessage: AGY_MEDIA_ERR,
        errorReason: '',
        errorMetadata: {},
        undoCount: 0,
        turnUsage: null,
        contextWindow: null,
      },
    });

    const settledFailed = view.committedTurns.find((t) => t.turnId === 'turn-failed-2');
    expect(settledFailed?.status).toBe('failed');
    expect(settledFailed?.errorMessage).toBe(AGY_MEDIA_ERR);

    // Turn 3：用户再发送纯文本「继续」，全局 lastError 被清零，但 Turn 2 自身失败态必须保留
    view = applySessionFrame(view, {
      sessionId: 'sess-0159',
      seq: '12',
      turnId: 'turn-text-3',
      timestampUnixMs: '3000',
      event: 'userTurnCommitted',
      userTurnCommitted: {
        messageId: 'msg-u3',
        clientCmdId: 'cmd-3',
        clientId: 'desktop',
        prompt: '继续',
        mentions: [],
        sourceDeliveryIds: [],
        attachments: [],
        requestedModel: null,
      },
    });
    expect(view.lastError).toBeNull();
    const stillFailed = view.committedTurns.find((t) => t.turnId === 'turn-failed-2');
    expect(stillFailed?.status).toBe('failed');
    expect(stillFailed?.errorMessage).toBe(AGY_MEDIA_ERR);

    // 重载快照（hydrateSessionSnapshot）：即使 messages 表仅保存了普通 USER 消息，
    // 从 recentEvents 中存在的 turnSettled(FAILED) 仍必须完整恢复 Turn 2 的 failed 状态与 errorMessage
    const hydrated = hydrateSessionSnapshot({
      session: {
        sessionId: 'sess-0159',
        title: 'BUG 0159 测试',
        workspaceRoot: '/tmp/ws',
        effectiveCwd: '/tmp/ws',
        harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
        turnStatus: 'TURN_STATUS_COMPLETED',
        latestSeq: '13',
        activeTurnId: '',
        undoCount: 0,
        redoCount: 0,
        createdUnixMs: '1000',
        updatedUnixMs: '3500',
      } as never,
      latestSeq: '13',
      messages: [
        {
          messageId: 'msg-u2',
          sessionId: 'sess-0159',
          turnId: 'turn-failed-2',
          role: 'MESSAGE_ROLE_USER',
          seq: '10',
          createdUnixMs: '2000',
          blocks: [{ block: 'text', text: { text: '我给你附上截图了' } }],
        },
        {
          messageId: 'msg-u3',
          sessionId: 'sess-0159',
          turnId: 'turn-text-3',
          role: 'MESSAGE_ROLE_USER',
          seq: '12',
          createdUnixMs: '3000',
          blocks: [{ block: 'text', text: { text: '继续' } }],
        },
        {
          messageId: 'msg-a3',
          sessionId: 'sess-0159',
          turnId: 'turn-text-3',
          role: 'MESSAGE_ROLE_ASSISTANT',
          seq: '13',
          createdUnixMs: '3500',
          blocks: [{ block: 'text', text: { text: '已继续处理。' } }],
        },
      ] as never,
      pendingApprovals: [],
      recentEvents: [
        {
          sessionId: 'sess-0159',
          seq: '11',
          turnId: 'turn-failed-2',
          timestampUnixMs: '2020',
          event: 'turnSettled',
          turnSettled: {
            status: 'TURN_STATUS_FAILED',
            errorMessage: AGY_MEDIA_ERR,
            undoCount: 0,
          },
        },
      ] as never,
      hasMoreMessages: false,
      oldestMessageSeq: '10',
    } as never);

    const hydratedFailedTurn = hydrated.committedTurns.find((t) => t.turnId === 'turn-failed-2');
    expect(hydratedFailedTurn?.status).toBe('failed');
    expect(hydratedFailedTurn?.errorMessage).toBe(AGY_MEDIA_ERR);
    const hydratedOkTurn = hydrated.committedTurns.find((t) => t.turnId === 'turn-text-3');
    expect(hydratedOkTurn?.status).toBe('completed');
  });

  it('未送达失败轮次在时间线渲染可见的中文提示与重试/撤回入口', () => {
    expect(presentError(AGY_MEDIA_ERR).message).toBe(
      '当前提问仅支持纯文本回复，请先回答提问后再发送图片或附件',
    );

    const failedTurn = makeUndeliveredFailedImageTurn('turn-failed-2');
    const blocks = flattenTurnToBlocks(failedTurn, {
      mode: 'all',
      recentCount: 10,
      isActiveTurn: false,
      isLatestTurn: true,
    });
    const failedBlock = blocks.find((b) => b.kind === 'turn_failed_notice');
    expect(failedBlock).toBeDefined();
    expect(failedBlock?.kind === 'turn_failed_notice' && failedBlock.undelivered).toBe(true);

    const html = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <FlowTimelineBlockView
          block={failedBlock!}
          canRollback
          onRollbackToTurn={() => {}}
          onRecoverFailedTurn={() => {}}
        />
      </MotionFeatureBoundary>,
    );
    expect(html).toContain('data-slot="turn-failed-notice"');
    expect(html).toContain('data-undelivered="true"');
    expect(html).toContain('消息未能送达，未进入本次对话');
    expect(html).toContain('当前提问仅支持纯文本回复，请先回答提问后再发送图片或附件');
    expect(html).toContain('data-slot="turn-failed-retry-btn"');
    expect(html).toContain('data-slot="turn-failed-rollback-btn"');
  });
});
