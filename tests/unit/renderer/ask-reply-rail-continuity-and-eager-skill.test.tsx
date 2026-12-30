import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { TimelineTurn, ToolCallTimelineItem } from '@/entities/timeline';
import {
  classifyActivityStep,
  classifyPluginToolStep,
  deriveLegacyNativeToolHint,
} from '@/entities/timeline';
import { formatReadableApprovalToolName } from '@/features/approval/ApprovalResolvedBanner';
import { isSessionArchiveApprovalTool } from '@/features/approval/approvalPreview';
import { FlowTimelineBlockView } from '@/features/chat-timeline/FlowTimelineBlockView';
import { GenericNativeToolCard } from '@/features/chat-timeline/native-tools';
import { TimelineStep } from '@/features/chat-timeline/TimelineStep';
import {
  flattenTurnToBlocks,
  resolveTurnEndsWithFinalProse,
  resolveTurnTrailingRailTone,
} from '@/features/chat-timeline/timelineBlocks';

const ASK_REPLY_TEXT =
  '以下是我的选择：\n1. gitops#4029 远端 CI 已全部通过，接下来怎么推进？：在研发群起草飞书请审卡片';

function makeTool(
  id: string,
  overrides: Partial<ToolCallTimelineItem> = {},
): ToolCallTimelineItem {
  return {
    id,
    kind: 'tool_call',
    turnId: 'turn-1',
    toolCallId: `tc-${id}`,
    toolName: 'update_plan',
    inputJson: '{"steps":[{"title":"验测闭环","status":"in_progress"}]}',
    output: 'ok',
    isError: false,
    status: 'completed',
    timestampUnixMs: 1000,
    activity: {
      verb: 'plan',
      verbLabel: { active: '更新计划中', done: '已更新计划' },
      target: '评审合入与六环境验测闭环 · 4/5',
    },
    ...overrides,
  };
}

function makeAskTool(
  id: string,
  overrides: Partial<ToolCallTimelineItem> = {},
): ToolCallTimelineItem {
  const inputJson = JSON.stringify({
    questions: [
      {
        question: 'gitops#4029 远端 CI 已全部通过，接下来怎么推进？',
        options: ['在研发群起草飞书请审卡片', '直接合并'],
      },
    ],
  });
  return {
    id,
    kind: 'tool_call',
    turnId: 'turn-1',
    toolCallId: `tc-${id}`,
    toolName: 'ask_question',
    inputJson,
    output: '',
    isError: false,
    status: 'completed',
    timestampUnixMs: 1200,
    activity: classifyActivityStep('ask_question', inputJson, ''),
    ...overrides,
  };
}

describe('AskQuestion 时间线连贯与文字脱链规则', () => {
  it('跨轮：AskQuestion 上方无结项文字（仅有早先中间文字 + 末尾计划步骤）时当做连贯内容，绝不插入复制/检查点底栏劈断竖线', () => {
    const turn1: TimelineTurn = {
      turnId: 'turn-cont-1',
      status: 'completed',
      startedUnixMs: 1000,
      items: [
        { id: 'u1', kind: 'user', turnId: 'turn-cont-1', text: '推进评审', timestampUnixMs: 1000 },
        { id: 'mid', kind: 'assistant', turnId: 'turn-cont-1', text: '远端 CI 已跑完，我先更新计划。', timestampUnixMs: 1010 },
        makeTool('plan-1', { turnId: 'turn-cont-1' }),
        makeAskTool('ask-1', { turnId: 'turn-cont-1' }),
      ],
    };
    const turn2: TimelineTurn = {
      turnId: 'turn-cont-2',
      status: 'running',
      startedUnixMs: 2000,
      items: [
        { id: 'u2', kind: 'user', turnId: 'turn-cont-2', text: ASK_REPLY_TEXT, timestampUnixMs: 2000 },
        { id: 'th2', kind: 'thinking', turnId: 'turn-cont-2', text: '准备飞书卡片', timestampUnixMs: 2010 },
      ],
    };

    const blocks1 = flattenTurnToBlocks(turn1, {
      mode: 'all',
      recentCount: 10,
      hasSubsequentAskReply: true,
      trailingChainTone: 'lapis',
    });
    expect(blocks1.some((b) => b.kind === 'turn_footer_actions')).toBe(false);
    expect(resolveTurnEndsWithFinalProse(blocks1)).toBe(false);
    const trailingTone = resolveTurnTrailingRailTone(blocks1);
    expect(trailingTone).toBe('lapis');

    const blocks2 = flattenTurnToBlocks(turn2, {
      mode: 'all',
      recentCount: 10,
      isActiveTurn: true,
      leadingChainTone: trailingTone,
      precededByAssistantProse: false,
    });
    const askBlock = blocks2[0]!;
    expect(askBlock.kind).toBe('ask_reply');
    if (askBlock.kind === 'ask_reply') {
      expect(askBlock.standalone).toBeFalsy();
      expect(askBlock.rail.chained).toBe(true);
      expect(askBlock.rail.prevTone).toBe('lapis');
      expect(askBlock.rail.toTone).toBe('bamboo');
    }
  });

  it('跨轮：AskQuestion 上方有 AI 结项文字时文字保持贴左 final_prose + 底栏，下方问答回执保留原卡片样式但独立脱轨不连 Timeline', () => {
    const turn1: TimelineTurn = {
      turnId: 'turn-prose-1',
      status: 'completed',
      startedUnixMs: 1000,
      items: [
        { id: 'u1', kind: 'user', turnId: 'turn-prose-1', text: '推进评审', timestampUnixMs: 1000 },
        makeTool('plan-1', { turnId: 'turn-prose-1' }),
        {
          id: 'a1',
          kind: 'assistant',
          turnId: 'turn-prose-1',
          text: 'CI 全部通过了，我整理了两个推进方案，你确认下走哪条？',
          timestampUnixMs: 1100,
        },
        makeAskTool('ask-1', { turnId: 'turn-prose-1' }),
      ],
    };
    const turn2: TimelineTurn = {
      turnId: 'turn-prose-2',
      status: 'completed',
      startedUnixMs: 2000,
      items: [
        { id: 'u2', kind: 'user', turnId: 'turn-prose-2', text: ASK_REPLY_TEXT, timestampUnixMs: 2000 },
        { id: 'th2', kind: 'thinking', turnId: 'turn-prose-2', text: '开始起草', timestampUnixMs: 2010 },
        makeTool('next-tool', { turnId: 'turn-prose-2' }),
      ],
    };

    const blocks1 = flattenTurnToBlocks(turn1, {
      mode: 'all',
      recentCount: 10,
      hasSubsequentAskReply: true,
      trailingChainTone: 'lapis',
    });
    expect(blocks1.some((b) => b.kind === 'final_prose')).toBe(true);
    expect(blocks1.some((b) => b.kind === 'interim_prose')).toBe(false);
    expect(blocks1.some((b) => b.kind === 'turn_footer_actions')).toBe(true);
    expect(resolveTurnEndsWithFinalProse(blocks1)).toBe(true);
    expect(resolveTurnTrailingRailTone(blocks1)).toBeNull();

    const blocks2 = flattenTurnToBlocks(turn2, {
      mode: 'all',
      recentCount: 10,
      leadingChainTone: null,
      precededByAssistantProse: true,
    });
    const askBlock = blocks2[0]!;
    expect(askBlock.kind).toBe('ask_reply');
    if (askBlock.kind === 'ask_reply') {
      expect(askBlock.standalone).toBe(true);
      expect(askBlock.rail.chained).toBe(false);
    }

    // 仍渲染 AskQuestionReplyReceipt（非右侧用户气泡），且不包语义左轨容器
    const html = renderToStaticMarkup(React.createElement(FlowTimelineBlockView, { block: askBlock }));
    expect(html).toContain('data-slot="ask-question-reply-card"');
    expect(html).not.toContain('data-slot="ask-reply-rail"');
    expect(html).not.toContain('data-slot="user-message"');

    // 下方工具在独立脱轨的 ask_reply 之后另起干净的语义左轨（prevTone === null）
    const nextBlock = blocks2[1]!;
    expect(nextBlock.kind === 'tool_group_inline' || nextBlock.kind === 'activity_step').toBe(true);
    if ('rail' in nextBlock && nextBlock.rail) {
      expect(nextBlock.rail.prevTone).toBeNull();
    }
  });

  it('同轮：AI 文字后紧接 ask_reply 或未抑制的 AskQuestion 工具时，绝不默认把文字连上 Timeline', () => {
    const sameTurnReply: TimelineTurn = {
      turnId: 'turn-same-reply',
      status: 'completed',
      startedUnixMs: 1000,
      items: [
        { id: 'u1', kind: 'user', turnId: 'turn-same-reply', text: '分析一下', timestampUnixMs: 1000 },
        { id: 'a1', kind: 'assistant', turnId: 'turn-same-reply', text: '有方案 A 和方案 B，请确认：', timestampUnixMs: 1050 },
        { id: 'st1', kind: 'steer', turnId: 'turn-same-reply', text: ASK_REPLY_TEXT, timestampUnixMs: 1100 },
        makeTool('after-1', { turnId: 'turn-same-reply' }),
      ],
    };
    const sameBlocks = flattenTurnToBlocks(sameTurnReply, { mode: 'all', recentCount: 10 });
    expect(sameBlocks.some((b) => b.kind === 'final_prose')).toBe(true);
    expect(sameBlocks.some((b) => b.kind === 'interim_prose')).toBe(false);
    const askBlock = sameBlocks.find((b) => b.kind === 'ask_reply');
    expect(askBlock?.kind === 'ask_reply' && askBlock.standalone).toBe(true);

    const pendingCompletedAsk: TimelineTurn = {
      turnId: 'turn-pending-ask',
      status: 'completed',
      startedUnixMs: 1000,
      items: [
        { id: 'u1', kind: 'user', turnId: 'turn-pending-ask', text: '分析一下', timestampUnixMs: 1000 },
        { id: 'a1', kind: 'assistant', turnId: 'turn-pending-ask', text: '请从以下选项中选择：', timestampUnixMs: 1050 },
        makeAskTool('ask-wait', { turnId: 'turn-pending-ask', status: 'completed' }),
      ],
    };
    const waitBlocks = flattenTurnToBlocks(pendingCompletedAsk, { mode: 'all', recentCount: 10 });
    expect(waitBlocks.some((b) => b.kind === 'final_prose')).toBe(true);
    expect(waitBlocks.some((b) => b.kind === 'interim_prose')).toBe(false);
  });
});

describe('Antigravity Eager 单下划线 mcp_verdor-core_ 原生通道统一对齐', () => {
  it('TimelineStep 严格只认服务端 toolMeta（零 Skill 前端特判），旧历史无 toolMeta 通用行剥离 mcp_verdor-core_ 前缀', () => {
    const legacySkillTool: ToolCallTimelineItem = {
      id: 'skill-legacy-1',
      kind: 'tool_call',
      turnId: 'turn-skill',
      toolCallId: 'tc-skill-1',
      toolName: 'mcp_verdor-core_verdor_read_skill',
      inputJson: '{"name":"verdor-github-help","toolSummary":"Read github skill"}',
      output: '{"name":"verdor-github-help","content":"# guide"}',
      isError: false,
      status: 'completed',
      timestampUnixMs: 1000,
      activity: classifyActivityStep(
        'mcp_verdor-core_verdor_read_skill',
        '{"name":"verdor-github-help","toolSummary":"Read github skill"}',
        '',
      ),
    };

    const hint = deriveLegacyNativeToolHint(legacySkillTool);
    expect(hint?.domain).toBe('skill');
    expect(hint?.action).toBe('read');
    expect(legacySkillTool.activity.target).toBe('verdor_read_skill');

    const legacyHtml = renderToStaticMarkup(
      React.createElement(TimelineStep, {
        step: { kind: 'tool_call', item: legacySkillTool },
        railMode: 'semantic',
        showConnector: false,
        enterDelayMs: null,
      }),
    );
    expect(legacyHtml).not.toContain('data-slot="generic-native-tool-card"');
    expect(legacyHtml).toContain('verdor_read_skill');
    expect(legacyHtml).not.toContain('mcp_verdor-core');

    const typedSkillTool: ToolCallTimelineItem = {
      ...legacySkillTool,
      toolMeta: {
        origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
        canonicalName: 'verdor_read_skill',
        serverId: 'verdor',
        nativeDomain: 'NATIVE_TOOL_DOMAIN_SKILL',
        nativeAction: 'read',
        nativeExecutionId: 'nt_skill_1',
        phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
        synthetic: false,
        detail: 'skill',
        skill: {
          action: 'read',
          skillName: 'verdor-github-help',
          skillCount: 0,
          contentBytes: '2048',
        },
      },
    };
    const typedHtml = renderToStaticMarkup(
      React.createElement(TimelineStep, {
        step: { kind: 'tool_call', item: typedSkillTool },
        railMode: 'semantic',
        showConnector: false,
        enterDelayMs: null,
      }),
    );
    expect(typedHtml).toContain('data-slot="generic-native-tool-card"');
    expect(typedHtml).toContain('verdor-github-help');
    expect(typedHtml).not.toContain('mcp_verdor-core');
  });

  it('Skill 列表原生卡片展示 skillCount 数量徽标，且插件与审批前缀解析兼容单下划线 mcp_verdor-core_', () => {
    const listTool = makeTool('skill-list', {
      toolName: 'mcp_verdor-core_verdor_list_skills',
      inputJson: '{"toolSummary":"List skills"}',
    });
    const listHtml = renderToStaticMarkup(
      React.createElement(GenericNativeToolCard, {
        tool: listTool,
        meta: {
          origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
          canonicalName: 'verdor_list_skills',
          serverId: 'verdor',
          nativeDomain: 'NATIVE_TOOL_DOMAIN_SKILL',
          nativeAction: 'list',
          nativeExecutionId: 'nt_list_1',
          phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
          synthetic: false,
          detail: 'skill',
          skill: { action: 'list', skillName: '', skillCount: 12, contentBytes: '512' },
        },
      }),
    );
    expect(listHtml).toContain('12');

    const pluginMeta = classifyPluginToolStep(
      'mcp_verdor-core_plugin__verdor-github__get_issue',
      { number: 42 },
    );
    expect(pluginMeta?.pluginToolIcon).toBe('puzzle');
    expect(isSessionArchiveApprovalTool('mcp_verdor-core_request_session_archive')).toBe(true);
    expect(formatReadableApprovalToolName('mcp_verdor-core_request_project_mount')).not.toContain(
      'mcp_verdor-core',
    );
  });
});
