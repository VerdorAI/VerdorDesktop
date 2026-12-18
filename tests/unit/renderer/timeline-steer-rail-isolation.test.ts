import { describe, expect, it } from 'vitest';
import type { TimelineTurn, ToolCallTimelineItem } from '@/entities/timeline';
import { flattenTurnToBlocks } from '@/features/chat-timeline/timelineBlocks';

function makeTool(id: string, turnId = 'turn-1'): ToolCallTimelineItem {
  return {
    id,
    kind: 'tool_call',
    turnId,
    toolCallId: `tc-${id}`,
    toolName: 'read_file',
    inputJson: '{"path":"src/app.ts"}',
    output: 'ok',
    isError: false,
    status: 'completed',
    timestampUnixMs: 1000,
    activity: {
      verb: 'read',
      verbLabel: { active: '读取中', done: '已读取' },
      target: 'src/app.ts',
    },
  };
}

describe('Timeline 跨插入用户气泡语义轨道隔离与纯正文归类', () => {
  it('同轮插入前后的纯文本助手回复与连续正文均保持 final_prose（无空心圆点、无悬空断头竖线）', () => {
    const turn: TimelineTurn = {
      turnId: 'turn-steer-prose',
      status: 'completed',
      startedUnixMs: 1000,
      items: [
        { id: 'u1', kind: 'user', turnId: 'turn-steer-prose', text: '你好你好你好', timestampUnixMs: 1000 },
        { id: 'a1', kind: 'assistant', turnId: 'turn-steer-prose', text: '呀~ 复读机模式启动了吗！', timestampUnixMs: 1200 },
        { id: 'u2', kind: 'user', turnId: 'turn-steer-prose', text: '你好你好', timestampUnixMs: 2000 },
        { id: 'a2', kind: 'assistant', turnId: 'turn-steer-prose', text: '看来信号超级通畅呢！', timestampUnixMs: 2200 },
        { id: 'a3', kind: 'assistant', turnId: 'turn-steer-prose', text: '嗯嗯！你好×4 收到啦！', timestampUnixMs: 2400 },
      ],
    };

    const blocks = flattenTurnToBlocks(turn, { mode: 'all', recentCount: 10 });
    expect(blocks.some((b) => b.kind === 'interim_prose')).toBe(false);
    const proses = blocks.filter((b) => b.kind === 'final_prose');
    expect(proses).toHaveLength(3);
  });

  it('插入消息前后均存在多步工具时，前后轨道独立封口，绝不跨越用户气泡留下悬空断头线', () => {
    const turn: TimelineTurn = {
      turnId: 'turn-steer-tools',
      status: 'completed',
      startedUnixMs: 1000,
      items: [
        { id: 'u1', kind: 'user', turnId: 'turn-steer-tools', text: '重构模块', timestampUnixMs: 1000 },
        makeTool('t1', 'turn-steer-tools'),
        { id: 'mid1', kind: 'assistant', turnId: 'turn-steer-tools', text: '先读完 A，再改 B', timestampUnixMs: 1100 },
        makeTool('t2', 'turn-steer-tools'),
        { id: 'u2', kind: 'user', turnId: 'turn-steer-tools', text: '顺便补单测', timestampUnixMs: 2000 },
        makeTool('t3', 'turn-steer-tools'),
        { id: 'mid2', kind: 'assistant', turnId: 'turn-steer-tools', text: '补好测试，再跑校验', timestampUnixMs: 2100 },
        makeTool('t4', 'turn-steer-tools'),
        { id: 'final', kind: 'assistant', turnId: 'turn-steer-tools', text: '全部搞定。', timestampUnixMs: 2500 },
      ],
    };

    const blocks = flattenTurnToBlocks(turn, { mode: 'all', recentCount: 10 });
    const t2 = blocks.find((b) => b.kind === 'activity_step' && b.node.id === 't2');
    const t3 = blocks.find((b) => b.kind === 'activity_step' && b.node.id === 't3');
    const mid1 = blocks.find((b) => b.kind === 'interim_prose' && b.item.id === 'mid1');
    const mid2 = blocks.find((b) => b.kind === 'interim_prose' && b.item.id === 'mid2');

    expect(mid1?.kind === 'interim_prose' && mid1.rail.chained).toBe(true);
    expect(mid2?.kind === 'interim_prose' && mid2.rail.chained).toBe(true);
    // 插入气泡前最后一步必须封口（toTone === null），绝不向下伸出断头线
    expect(t2?.kind === 'activity_step' && t2.rail.toTone).toBeNull();
    // 插入气泡后首步必须重新起链（prevTone === null），绝不向上伸出断头线
    expect(t3?.kind === 'activity_step' && t3.rail.prevTone).toBeNull();
  });

  it('插入消息前后各自仅有一条孤立步骤时，不得隔空连链，也不得受非尾端 liveTailTone 误触发下垂线', () => {
    const turn: TimelineTurn = {
      turnId: 'turn-steer-isolated',
      status: 'running',
      startedUnixMs: 1000,
      items: [
        { id: 'u1', kind: 'user', turnId: 'turn-steer-isolated', text: '问题 A', timestampUnixMs: 1000 },
        makeTool('only-before', 'turn-steer-isolated'),
        { id: 'a1', kind: 'assistant', turnId: 'turn-steer-isolated', text: '先回复一下', timestampUnixMs: 1200 },
        { id: 'u2', kind: 'user', turnId: 'turn-steer-isolated', text: '插入问题 B', timestampUnixMs: 2000 },
      ],
    };

    const blocks = flattenTurnToBlocks(turn, {
      mode: 'all',
      recentCount: 10,
      isActiveTurn: true,
      liveTailTone: 'bamboo',
      forceChainedForLiveTail: true,
    });
    const beforeStep = blocks.find((b) => b.kind === 'activity_step' && b.node.id === 'only-before');
    expect(beforeStep?.kind === 'activity_step' && beforeStep.rail).toMatchObject({
      chained: false,
      prevTone: null,
      toTone: null,
    });
    expect(blocks.find((b) => b.kind === 'final_prose')?.kind).toBe('final_prose');
  });
});
