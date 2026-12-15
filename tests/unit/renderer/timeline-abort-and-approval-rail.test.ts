import { describe, expect, it } from 'vitest';
import type {
  GetSessionSnapshotResponse__Output,
  SessionServerFrame__Output,
} from '@shared/types/index';
import {
  applySessionFrame,
  createEmptySessionViewState,
  hydrateSessionSnapshot,
  type ToolCallTimelineItem,
} from '@/entities/timeline';
import {
  CAUSAL_RAIL_TIMING,
  createTimelineNodeMotionPreset,
  createTimelineSuctionCollapsePreset,
  createVelvetCollapsePreset,
} from '@/lib/motion';

describe('design/0052 Wave 0：turnAborted 在途收敛、历史水合收敛与零压扁动效契约', () => {
  it('turnAborted 强制收敛所有残留 running 工具为 aborted 终态并清除 liveEditProgress', () => {
    let state = createEmptySessionViewState();
    state = applySessionFrame(
      state,
      {
        sessionId: 'sess-1',
        seq: '1',
        turnId: 'turn-1',
        timestampUnixMs: '1000',
        event: 'userTurnCommitted',
        userTurnCommitted: { messageId: 'u-1', prompt: '搜索代码', clientId: 'c1', mentions: [] },
      } as unknown as SessionServerFrame__Output,
    );
    state = applySessionFrame(
      state,
      {
        sessionId: 'sess-1',
        seq: '2',
        turnId: 'turn-1',
        timestampUnixMs: '1100',
        event: 'toolCallStarted',
        toolCallStarted: {
          toolCallId: 'tc-grep-1',
          toolName: 'bash',
          inputJson: '{"command":"grep -rn foo src/"}',
        },
      } as unknown as SessionServerFrame__Output,
    );
    expect(
      (state.activeTurn?.items.find((i) => i.kind === 'tool_call') as ToolCallTimelineItem | undefined)?.status,
    ).toBe('running');

    state = applySessionFrame(
      state,
      {
        sessionId: 'sess-1',
        seq: '3',
        turnId: 'turn-1',
        timestampUnixMs: '1500',
        event: 'turnAborted',
        turnAborted: { reason: 'user_requested', clientId: 'c1' },
      } as unknown as SessionServerFrame__Output,
    );

    expect(state.activeTurn).toBeNull();
    expect(state.committedTurns).toHaveLength(1);
    const abortedTurn = state.committedTurns[0]!;
    expect(abortedTurn.status).toBe('aborted');
    const tool = abortedTurn.items.find((i) => i.kind === 'tool_call') as ToolCallTimelineItem;
    expect(tool.status).toBe('aborted');
    expect(tool.liveEditProgress).toBeUndefined();
    expect(abortedTurn.items.some((i) => i.kind === 'system' && i.text.includes('轮次已中断'))).toBe(
      true,
    );
  });

  it('历史快照水合已终结轮次时，不会残留任何 status === running 的工具调用', () => {
    const snapshot = {
      session: {
        sessionId: 'sess-1',
        turnStatus: 'TURN_STATUS_IDLE',
        activeTurnId: '',
      },
      latestSeq: '10',
      messages: [
        {
          messageId: 'm-1',
          seq: '1',
          turnId: 'turn-old',
          role: 'MESSAGE_ROLE_USER',
          createdUnixMs: '1000',
          blocks: [{ block: 'text', text: { text: '排查问题' } }],
        },
        {
          messageId: 'm-2',
          seq: '2',
          turnId: 'turn-old',
          role: 'MESSAGE_ROLE_ASSISTANT',
          createdUnixMs: '1100',
          blocks: [
            {
              block: 'toolUse',
              toolUse: {
                toolCallId: 'tc-unclosed',
                toolName: 'bash',
                inputJson: '{"command":"sleep 10"}',
              },
            },
          ],
        },
      ],
      recentEvents: [],
      pendingApprovals: [],
    } as unknown as GetSessionSnapshotResponse__Output;

    const view = hydrateSessionSnapshot(snapshot);
    expect(view.committedTurns).toHaveLength(1);
    const tools = view.committedTurns[0]!.items.filter(
      (i): i is ToolCallTimelineItem => i.kind === 'tool_call',
    );
    expect(tools).toHaveLength(1);
    expect(tools[0]!.status).not.toBe('running');
  });

  it('废除 scaleY/scaleX 压扁退场，并导出零弹跳 VelvetCollapsePreset 与 CAUSAL_RAIL_TIMING', () => {
    const nodeFull = createTimelineNodeMotionPreset('full', {
      animateEnter: true,
      suctionExit: true,
    });
    expect((nodeFull.exit as Record<string, unknown>)?.scaleY).toBeUndefined();
    expect((nodeFull.exit as Record<string, unknown>)?.scaleX).toBeUndefined();

    const collapseFull = createTimelineSuctionCollapsePreset('full', true);
    expect((collapseFull.initial as Record<string, unknown>)?.scaleY).toBeUndefined();
    expect((collapseFull.exit as Record<string, unknown>)?.scaleY).toBeUndefined();
    expect((collapseFull.exit as Record<string, unknown>)?.scaleX).toBeUndefined();

    const velvetFull = createVelvetCollapsePreset('full', true);
    expect(velvetFull).toMatchObject({ openDurationMs: 340, closeDurationMs: 250, enabled: true });
    expect(createVelvetCollapsePreset('reduced', true)).toMatchObject({
      openDurationMs: 110,
      closeDurationMs: 110,
      enabled: true,
    });
    expect(createVelvetCollapsePreset('off', true)).toMatchObject({
      openDurationMs: 0,
      closeDurationMs: 0,
      enabled: false,
    });
    expect(CAUSAL_RAIL_TIMING.dotDelayMs).toBe(180);
    expect(CAUSAL_RAIL_TIMING.lineDelayMs).toBe(300);
    expect(CAUSAL_RAIL_TIMING.revealDelayMs).toBe(460);
  });
});
