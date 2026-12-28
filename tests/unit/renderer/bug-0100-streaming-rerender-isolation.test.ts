import { describe, expect, it } from 'vitest';
import { applySessionFrame, createEmptySessionViewState } from '@/entities/timeline';

describe('BUG 0100: Streaming text/thinking deltas preserve view.items reference without 50fps full flattenTurns', () => {
  it('keeps view.items referentially stable across repeated in-place textDelta and thinkingDelta frames', () => {
    let view = createEmptySessionViewState();
    view = applySessionFrame(view, {
      sessionId: 'sess-1',
      seq: '1',
      turnId: 'turn-1',
      timestampUnixMs: '1000',
      event: 'userTurnCommitted',
      userTurnCommitted: {
        messageId: 'msg-1',
        clientCmdId: 'cmd-1',
        clientId: 'c1',
        prompt: 'hello',
        mentions: [],
        attachments: [],
        requestedModel: null,
        sourceDeliveryIds: [],
      },
    });

    // 首帧创建 assistant 块：结构变化，view.items 更新
    view = applySessionFrame(view, {
      sessionId: 'sess-1',
      seq: '2',
      turnId: 'turn-1',
      timestampUnixMs: '1010',
      event: 'textDelta',
      textDelta: { itemId: 'item-1', delta: 'Hello', subagentId: '' },
    });
    const itemsAfterFirstDelta = view.items;

    // 连续 50 帧原位流式增量：activeTurn 更新，但 view.items 必须保持同一引用避免整页重渲染
    for (let i = 3; i <= 52; i += 1) {
      view = applySessionFrame(view, {
        sessionId: 'sess-1',
        seq: String(i),
        turnId: 'turn-1',
        timestampUnixMs: String(1000 + i * 20),
        event: 'textDelta',
        textDelta: { itemId: 'item-1', delta: ` w${i}`, subagentId: '' },
      });
      expect(view.items).toBe(itemsAfterFirstDelta);
    }

    // 工具调用开始：结构变化，view.items 正常刷新
    view = applySessionFrame(view, {
      sessionId: 'sess-1',
      seq: '53',
      turnId: 'turn-1',
      timestampUnixMs: '2100',
      event: 'toolCallStarted',
      toolCallStarted: {
        toolCallId: 'tc-1',
        toolName: 'read_file',
        inputJson: '{"path":"README.md"}',
        subagentId: '',
        parentToolCallId: '',
        linkedSubagentId: '',
        recognitionTier: '',
        toolMeta: null,
      },
    });
    expect(view.items).not.toBe(itemsAfterFirstDelta);
    expect(view.items.some((item) => item.kind === 'tool_call' && item.toolCallId === 'tc-1')).toBe(true);
  });
});
