import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import * as React from 'react';
import { BlurSwapText } from '@/components/ui/blur-swap-text';
import type { TimelineTurn, ToolCallTimelineItem } from '@/entities/timeline';
import { FlowTimelineBlockView } from '@/features/chat-timeline/FlowTimelineBlockView';
import {
  FLAT_TOOL_GROUP_STEP_THRESHOLD,
  flattenTurnToBlocks,
  resolveTurnTrailingRailTone,
} from '@/features/chat-timeline/timelineBlocks';

function makeTool(
  id: string,
  overrides: Partial<ToolCallTimelineItem> = {},
): ToolCallTimelineItem {
  return {
    id,
    kind: 'tool_call',
    turnId: 'turn-1',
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
    ...overrides,
  };
}

describe('design/0052：扁平块拍平与语义轨道纯函数契约', () => {
  it('① 单块孤立内容与最终正常回复恒为 chained: false（贴左 x=0）', () => {
    const simpleTurn: TimelineTurn = {
      turnId: 'turn-simple',
      status: 'completed',
      startedUnixMs: 1000,
      items: [
        { id: 'u1', kind: 'user', turnId: 'turn-simple', text: '你好', timestampUnixMs: 1000 },
        makeTool('only-step'),
        { id: 'a1', kind: 'assistant', turnId: 'turn-simple', text: '你好！', timestampUnixMs: 1200 },
      ],
    };

    const blocks = flattenTurnToBlocks(simpleTurn, { mode: 'all', recentCount: 10 });
    const step = blocks.find((b) => b.kind === 'activity_step');
    const finalProse = blocks.find((b) => b.kind === 'final_prose');
    expect(step?.kind === 'activity_step' && step.rail.chained).toBe(false);
    expect(step?.kind === 'activity_step' && step.rail.prevTone).toBeNull();
    expect(step?.kind === 'activity_step' && step.rail.toTone).toBeNull();
    expect(finalProse?.kind).toBe('final_prose');
  });

  it('② 正常文本默认按结项文本贴左输出（无圆点），若后续出现工具才以相同 key 原位升级为单点中间回复并接上工具', () => {
    const richInterim = '第一段说明\n\n- 列表项 A\n- 列表项 B\n\n```ts\nconst x = 1;\n```';

    // 阶段 A：运行中正在输出助手文本，其后尚无新工具 → 先当做结项文本（final_prose，贴左 x=0 无圆点）
    const streamingOptimisticTurn: TimelineTurn = {
      turnId: 'turn-interim',
      status: 'running',
      startedUnixMs: 1000,
      items: [
        makeTool('t1'),
        { id: 'mid', kind: 'assistant', turnId: 'turn-interim', text: richInterim, timestampUnixMs: 1100 },
      ],
    };
    const optimisticBlocks = flattenTurnToBlocks(streamingOptimisticTurn, {
      mode: 'all',
      recentCount: 10,
      isActiveTurn: true,
    });
    const optimisticProse = optimisticBlocks.find((b) => b.kind === 'final_prose');
    expect(optimisticProse?.kind).toBe('final_prose');
    expect(optimisticProse?.key).toBe('assistant:turn-interim:mid');
    expect(optimisticBlocks.some((b) => b.kind === 'interim_prose')).toBe(false);

    // 阶段 B：文本之后又出现新工具 → 同一个 key 原位升级为 interim_prose（单点 neutral-ring），右移入链并接上后续工具
    const continuedRunningTurn: TimelineTurn = {
      turnId: 'turn-interim',
      status: 'running',
      startedUnixMs: 1000,
      items: [
        makeTool('t1'),
        { id: 'mid', kind: 'assistant', turnId: 'turn-interim', text: richInterim, timestampUnixMs: 1100 },
        makeTool('t2', { status: 'running' }),
      ],
    };
    const continuedBlocks = flattenTurnToBlocks(continuedRunningTurn, {
      mode: 'all',
      recentCount: 10,
      isActiveTurn: true,
    });
    const upgradedInterims = continuedBlocks.filter((b) => b.kind === 'interim_prose');
    expect(upgradedInterims).toHaveLength(1);
    expect(upgradedInterims[0]!.key).toBe(optimisticProse?.key);
    expect(upgradedInterims[0]!.rail).toMatchObject({
      chained: true,
      dotKind: 'neutral-ring',
      fromTone: 'neutral',
      prevTone: 'bamboo',
      toTone: 'bamboo',
    });

    // 阶段 C：后续工具完成并输出最终正文 → 中间回复保持单点入链，最终正文贴左无圆点
    const settledTurn: TimelineTurn = {
      turnId: 'turn-interim',
      status: 'completed',
      startedUnixMs: 1000,
      items: [
        makeTool('t1'),
        { id: 'mid', kind: 'assistant', turnId: 'turn-interim', text: richInterim, timestampUnixMs: 1100 },
        makeTool('t2'),
        { id: 'final', kind: 'assistant', turnId: 'turn-interim', text: '全部完成。', timestampUnixMs: 1200 },
      ],
    };
    const settledBlocks = flattenTurnToBlocks(settledTurn, { mode: 'all', recentCount: 10 });
    const interims = settledBlocks.filter((b) => b.kind === 'interim_prose');
    expect(interims).toHaveLength(1);
    expect(interims[0]!.rail).toMatchObject({
      chained: true,
      dotKind: 'neutral-ring',
      fromTone: 'neutral',
      prevTone: 'bamboo',
      toTone: 'bamboo',
    });
    expect(settledBlocks.some((b) => b.kind === 'final_prose')).toBe(true);
  });

  it('折叠头跟随正在执行的工具配色，不继承上一步的颜色', () => {
    const git = makeTool('git', { toolName: 'git_log', inputJson: '{}' });
    const read = makeTool('read');
    for (const [previous, active, tone] of [[git, read, 'bamboo'], [read, git, 'lapis']] as const) {
      const blocks = flattenTurnToBlocks({
        turnId: 'turn-1', status: 'running', startedUnixMs: 1000,
        items: [previous, { ...active, status: 'running' }],
      }, { mode: 'collapsed', recentCount: 10, isActiveTurn: true });
      const head = blocks.find((block) => block.kind === 'activity_segment_toggle');
      expect(head?.rail).toMatchObject({ dotKind: 'running-spin', fromTone: tone });
    }
  });

  it('③ 五态圆点与 fromTone/toTone 严格匹配（竹青/朱砂/青金石/琥珀等待/中断灰），链尾 toTone === null', () => {
    const turn: TimelineTurn = {
      turnId: 'turn-tones',
      status: 'aborted',
      startedUnixMs: 1000,
      items: [
        makeTool('ok', { toolCallId: 'tc-ok' }),
        makeTool('err', { toolCallId: 'tc-err', isError: true }),
        makeTool('git', {
          toolCallId: 'tc-git',
          activity: {
            verb: 'git_commit',
            verbLabel: { active: '提交中', done: '已提交' },
            target: 'feat: rail',
          },
        }),
        makeTool('wait', { toolCallId: 'tc-wait', status: 'running' }),
        makeTool('aborted-step', { toolCallId: 'tc-abort', status: 'aborted' }),
        { id: 'sys-abort', kind: 'system', turnId: 'turn-tones', text: '轮次已中断 (user_requested)', timestampUnixMs: 1500 },
      ],
    };

    // 传入 expandedSegments 或测试单步分类：注意前两个常规步骤在 all 下聚为 group，里程碑/独立步拆开
    const blocks = flattenTurnToBlocks(turn, {
      mode: 'all',
      recentCount: 10,
      pendingApprovalToolIds: new Set(['tc-wait']),
    });
    const gitStep = blocks.find((b) => b.kind === 'activity_step' && b.node.id === 'git');
    expect(gitStep?.kind === 'activity_step' && gitStep.rail.dotKind).toBe('lapis-solid');
    expect(gitStep?.kind === 'activity_step' && gitStep.rail.fromTone).toBe('lapis');

    const groupWithWaitAndAbort = blocks.find(
      (b) => b.kind === 'tool_group_inline' && b.group.nodes.some((n) => n.id === 'wait'),
    );
    expect(groupWithWaitAndAbort?.kind === 'tool_group_inline' && groupWithWaitAndAbort.rail.dotKind).toBe(
      'amber-spin',
    );
    expect(
      groupWithWaitAndAbort?.kind === 'tool_group_inline' &&
        groupWithWaitAndAbort.tailBridgeFromTone,
    ).toBe('neutral');

    const sysAbort = blocks.find((b) => b.kind === 'system_notice');
    expect(sysAbort?.kind === 'system_notice' && sysAbort.rail?.dotKind).toBe('neutral-solid');
    expect(sysAbort?.kind === 'system_notice' && sysAbort.rail?.toTone).toBeNull();
  });

  it('④ collapsed / recent 模式按正文自然隔离（BUG 0104），且折叠头无缝连通上下中间回复', () => {
    const turn: TimelineTurn = {
      turnId: 'turn-iso',
      status: 'completed',
      startedUnixMs: 1000,
      items: [
        makeTool('s1'),
        makeTool('s2'),
        { id: 'mid', kind: 'assistant', turnId: 'turn-iso', text: '中段分析', timestampUnixMs: 1200 },
        makeTool('s3'),
        makeTool('s4'),
        makeTool('s5'),
        makeTool('s6'),
        makeTool('s7'),
        makeTool('s8'),
      ],
    };

    const collapsed = flattenTurnToBlocks(turn, { mode: 'collapsed', recentCount: 5 });
    const toggles = collapsed.filter((b) => b.kind === 'activity_segment_toggle');
    const mid = collapsed.find((b) => b.kind === 'interim_prose');
    expect(toggles).toHaveLength(2);
    expect(mid).toBeDefined();
    expect(toggles[0]!.rail.chained).toBe(true);
    expect(toggles[0]!.rail.toTone).toBe('neutral');
    expect(mid!.rail.prevTone).toBe('bamboo');
    expect(mid!.rail.toTone).toBe('bamboo');
    expect(toggles[1]!.rail.prevTone).toBe('neutral');
    expect(toggles[1]!.rail.toTone).toBeNull();
  });

  it('⑤ 展开过程组超过 30 步自动切换拍平模式（tool_group_header + activity_step），且 WeakMap 缓存保持历史引用稳定', () => {
    const manySteps = Array.from({ length: FLAT_TOOL_GROUP_STEP_THRESHOLD + 5 }, (_, idx) =>
      makeTool(`many-${idx + 1}`),
    );
    const turn: TimelineTurn = {
      turnId: 'turn-flat',
      status: 'completed',
      startedUnixMs: 1000,
      items: manySteps,
    };

    const firstPass = flattenTurnToBlocks(turn, { mode: 'all', recentCount: 10 });
    const secondPass = flattenTurnToBlocks(turn, { mode: 'all', recentCount: 10 });
    expect(firstPass).toBe(secondPass);
    expect(firstPass[0]?.kind).toBe('tool_group_header');
    expect(firstPass.filter((b) => b.kind === 'activity_step')).toHaveLength(
      FLAT_TOOL_GROUP_STEP_THRESHOLD + 5,
    );
  });

  it('⑥ 回合结束后，展开态多步过程组永久保留左侧语义轨道；折叠为单行且无其他链内块时隐去前置轨道', () => {
    const settledMultiStepTurn: TimelineTurn = {
      turnId: 'turn-settled-group',
      status: 'completed',
      startedUnixMs: 1000,
      items: [
        { id: 'u1', kind: 'user', turnId: 'turn-settled-group', text: '检查磁盘', timestampUnixMs: 1000 },
        { id: 'th1', kind: 'thinking', turnId: 'turn-settled-group', text: '先看分区', timestampUnixMs: 1020 },
        makeTool('cmd1', { turnId: 'turn-settled-group', toolName: 'bash' }),
        { id: 'th2', kind: 'thinking', turnId: 'turn-settled-group', text: '再看 SMART', timestampUnixMs: 1060 },
        makeTool('cmd2', { turnId: 'turn-settled-group', toolName: 'bash' }),
        {
          id: 'final-reply',
          kind: 'assistant',
          turnId: 'turn-settled-group',
          text: '检查完成，磁盘健康。',
          timestampUnixMs: 1200,
        },
      ],
    };

    // 展开态（可见行数 > 1）：保留左侧语义轨道与竖线
    const allBlocks = flattenTurnToBlocks(settledMultiStepTurn, { mode: 'all', recentCount: 10 });
    const group = allBlocks.find((b) => b.kind === 'tool_group_inline');
    const finalProse = allBlocks.find((b) => b.kind === 'final_prose');
    expect(group?.kind === 'tool_group_inline' && group.rail.chained).toBe(true);
    expect(group?.kind === 'tool_group_inline' && group.rail.toTone).toBeNull();
    expect(finalProse?.kind).toBe('final_prose');

    // 手动折叠成单行且同轮无其他链内节点（可见行数 === 1）：不显示前置圆点与左轨缩进
    const groupId = group?.kind === 'tool_group_inline' ? group.group.id : '';
    const collapsedGroupBlocks = flattenTurnToBlocks(settledMultiStepTurn, {
      mode: 'all',
      recentCount: 10,
      collapsedGroups: new Set([groupId]),
    });
    const collapsedGroup = collapsedGroupBlocks.find((b) => b.kind === 'tool_group_inline');
    expect(collapsedGroup?.kind === 'tool_group_inline' && collapsedGroup.collapsed).toBe(true);
    expect(collapsedGroup?.kind === 'tool_group_inline' && collapsedGroup.rail.chained).toBe(false);

    // collapsed 模式下折叠为单行且无其他链内节点（可见行数 === 1）：同样不显示前置圆点与左轨缩进
    const collapsedModeBlocks = flattenTurnToBlocks(settledMultiStepTurn, {
      mode: 'collapsed',
      recentCount: 10,
    });
    const toggle = collapsedModeBlocks.find((b) => b.kind === 'activity_segment_toggle');
    expect(toggle?.kind === 'activity_segment_toggle' && toggle.rail.chained).toBe(false);
  });

  it('⑦ BlurSwapText 在 SSR 首帧挂载直出稳定文案且携带 data-slot 标识', () => {
    const html = renderToStaticMarkup(React.createElement(BlurSwapText, { text: '已执行' }));
    expect(html).toContain('data-slot="blur-swap-text"');
    expect(html).toContain('已执行');
  });

  it('⑧ 半折叠（recent）模式将更早隐藏步骤内嵌于折叠头 VelvetCollapse，收起/展开全程保持下方保留步骤 key 稳定与左轨实线连贯', () => {
    const items = Array.from({ length: 7 }, (_, idx) =>
      makeTool(`step-${idx + 1}`, {
        turnId: 'turn-recent-half',
        isError: idx === 0,
      }),
    );
    const turn: TimelineTurn = {
      turnId: 'turn-recent-half',
      status: 'completed',
      startedUnixMs: 1000,
      items,
    };

    const collapsedBlocks = flattenTurnToBlocks(turn, { mode: 'recent', recentCount: 5 });
    const collapsedToggle = collapsedBlocks.find((b) => b.kind === 'activity_segment_toggle');
    const collapsedSteps = collapsedBlocks.filter((b) => b.kind === 'activity_step');
    expect(collapsedToggle?.kind).toBe('activity_segment_toggle');
    if (collapsedToggle?.kind === 'activity_segment_toggle') {
      expect(collapsedToggle.inlineHiddenNodes).toHaveLength(2);
      expect(collapsedToggle.rail.chained).toBe(true);
      expect(collapsedToggle.rail.fromTone).toBe('cinnabar');
      expect(collapsedToggle.rail.toTone).toBe('bamboo');
    }
    expect(collapsedSteps.map((s) => s.key)).toEqual([
      'step:turn-recent-half:act-step-1:step-3',
      'step:turn-recent-half:act-step-1:step-4',
      'step:turn-recent-half:act-step-1:step-5',
      'step:turn-recent-half:act-step-1:step-6',
      'step:turn-recent-half:act-step-1:step-7',
    ]);

    // 展开后：下方 5 条保留步骤 key 与顺序 100% 不变，前 2 条隐藏步骤留在 toggle.inlineHiddenNodes 由 VelvetCollapse 展开
    const expandedBlocks = flattenTurnToBlocks(turn, {
      mode: 'recent',
      recentCount: 5,
      expandedSegments: new Set(['act-step-1']),
    });
    const expandedToggle = expandedBlocks.find((b) => b.kind === 'activity_segment_toggle');
    const expandedSteps = expandedBlocks.filter((b) => b.kind === 'activity_step');
    expect(expandedToggle?.kind === 'activity_segment_toggle' && expandedToggle.projection.expanded).toBe(true);
    expect(expandedToggle?.kind === 'activity_segment_toggle' && expandedToggle.inlineHiddenNodes?.length).toBe(2);
    expect(expandedSteps.map((s) => s.key)).toEqual(collapsedSteps.map((s) => s.key));
    // 展开态下，toggle 向下方首条保留步骤（step-3）交接时使用末条隐藏步骤（step-2，bamboo）的尾桥色
    expect(expandedSteps[0]?.rail.prevTone).toBe('bamboo');
  });

  it('⑨ 已确认问答纳入语义左轨链（蓝色 lapis-solid + lapis 竖线），且与上一轮思考/工具无缝跨轮接力', () => {
    const turn1: TimelineTurn = {
      turnId: 'turn-ask-1',
      status: 'completed',
      startedUnixMs: 1000,
      items: [
        {
          id: 'think-1',
          kind: 'thinking',
          turnId: 'turn-ask-1',
          text: '整理问题',
          timestampUnixMs: 1001,
        },
      ],
    };
    const turn2: TimelineTurn = {
      turnId: 'turn-ask-2',
      status: 'completed',
      startedUnixMs: 2000,
      items: [
        {
          id: 'user-reply-1',
          kind: 'user',
          turnId: 'turn-ask-2',
          text: '以下是我的选择：\n1. 认证方式：OAuth 2.0\n2. 范围：全仓',
          timestampUnixMs: 2001,
        },
        makeTool('after-ask', { turnId: 'turn-ask-2' }),
      ],
    };

    const blocks1 = flattenTurnToBlocks(turn1, {
      mode: 'all',
      recentCount: 5,
      hasSubsequentAskReply: true,
      trailingChainTone: 'lapis',
    });
    expect(blocks1).toHaveLength(1);
    const thinkBlock = blocks1[0]!;
    expect(thinkBlock.kind).toBe('activity_step');
    if (thinkBlock.kind === 'activity_step') {
      expect(thinkBlock.rail.chained).toBe(true);
      expect(thinkBlock.rail.fromTone).toBe('bamboo');
      expect(thinkBlock.rail.toTone).toBe('lapis');
    }

    const trailingTone = resolveTurnTrailingRailTone(blocks1);
    expect(trailingTone).toBe('bamboo');

    const blocks2 = flattenTurnToBlocks(turn2, {
      mode: 'all',
      recentCount: 5,
      leadingChainTone: trailingTone,
    });
    const askBlock = blocks2[0]!;
    const toolBlock = blocks2[1]!;
    expect(askBlock.kind).toBe('ask_reply');
    if (askBlock.kind === 'ask_reply') {
      expect(askBlock.rail.chained).toBe(true);
      expect(askBlock.rail.dotKind).toBe('lapis-solid');
      expect(askBlock.rail.fromTone).toBe('lapis');
      expect(askBlock.rail.prevTone).toBe('bamboo');
      expect(askBlock.rail.toTone).toBe('bamboo');
    }
    expect(toolBlock.kind).toBe('activity_step');
    if (toolBlock.kind === 'activity_step') {
      expect(toolBlock.rail.prevTone).toBe('lapis');
    }

    const renderedHtml = renderToStaticMarkup(
      React.createElement(FlowTimelineBlockView, {
        block: askBlock,
        chatStageStyle: 'quiet-tactile',
      }),
    );
    expect(renderedHtml).toContain('data-slot="ask-reply-rail"');
    expect(renderedHtml).toContain('data-kind="lapis-solid"');
    expect(renderedHtml).toContain('data-slot="ask-question-reply-card"');
    expect(renderedHtml).not.toContain('text-lapis');
    expect(renderedHtml).not.toContain('bg-lapis-soft');
  });
});
