/**
 * 连续浏览器操作轨聚合、里程碑不折叠与零跳动 `firstNode.id` 锚定去重单测（`plan/0096` Wave 3A）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { BrowserToolDetail__Output, ToolInvocationMeta__Output } from '@shared/types/index';
import { normalizeToolInvocationMeta } from '@shared/types/native-tool';
import {
  classifyActivityStep,
  type MessageTimelineItem,
  type TimelineTurn,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import {
  ActivityTimeline,
  partitionActivityTimelineNodes,
} from '@/features/chat-timeline/ActivityTimeline';
import { BrowserSequenceGroup } from '@/features/chat-timeline/native-tools';
import { flattenTurnToBlocks } from '@/features/chat-timeline/timelineBlocks';

function makeBrowserTool(
  id: string,
  options: {
    action?: BrowserToolDetail__Output['action'];
    phase?: ToolInvocationMeta__Output['phase'];
    host?: string;
    status?: ToolCallTimelineItem['status'];
    isError?: boolean;
  } = {},
): ToolCallTimelineItem {
  const action = options.action ?? 'BROWSER_TOOL_ACTION_CLICK';
  const phase = options.phase ?? 'NATIVE_TOOL_PHASE_SUCCEEDED';
  const host = options.host ?? 'example.verdor.dev';
  const meta = normalizeToolInvocationMeta({
    origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
    nativeDomain: 'NATIVE_TOOL_DOMAIN_BROWSER',
    nativeAction: action.toLowerCase(),
    canonicalName: 'verdor_browser_click',
    serverId: 'verdor-core',
    phase,
    nativeExecutionId: `exec-${id}`,
    browser: {
      action,
      tabId: 'tab-1',
      displayHost: host,
      urlSummary: `https://${host}/page`,
      pageTitle: '示例页',
      targetLabel: '提交按钮',
      releaseReason: action === 'BROWSER_TOOL_ACTION_TEMPORARY_RELEASE' ? '等待人工确认' : '',
      tabCount: 1,
    },
  })!;
  return {
    id,
    kind: 'tool_call',
    turnId: 'turn-1',
    timestampUnixMs: 1_700_000_001_000,
    toolCallId: `tc-${id}`,
    toolName: 'verdor_browser_click',
    inputJson: '{}',
    output: 'ok',
    status: options.status ?? 'completed',
    isError: options.isError ?? false,
    activity: classifyActivityStep('verdor_browser_click', '{}'),
    toolMeta: meta,
  };
}

function makeArtifactMilestoneTool(id: string): ToolCallTimelineItem {
  return {
    id,
    kind: 'tool_call',
    turnId: 'turn-1',
    timestampUnixMs: 1_700_000_010_000,
    toolCallId: `tc-${id}`,
    toolName: 'call_mcp_tool',
    inputJson: '{}',
    output: '{}',
    status: 'completed',
    isError: false,
    activity: classifyActivityStep('call_mcp_tool', '{}'),
    toolMeta: normalizeToolInvocationMeta({
      origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
      nativeDomain: 'NATIVE_TOOL_DOMAIN_ARTIFACT',
      nativeAction: 'create',
      canonicalName: 'verdor_artifact_create',
      phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
      nativeExecutionId: `exec-${id}`,
      artifact: {
        action: 'ARTIFACT_TOOL_ACTION_CREATE',
        artifactId: 'art_mile_1',
        title: '调研结论',
        typeName: 'document',
        version: '1',
      },
    })!,
  };
}

function makeTurn(
  items: TimelineTurn['items'],
  status: TimelineTurn['status'] = 'completed',
): TimelineTurn {
  return {
    turnId: 'turn-1',
    items,
    status,
    startedUnixMs: 1_700_000_000_000,
  };
}

describe('浏览器连续操作轨切分与里程碑防折叠', () => {
  it('1–2 步常规浏览器步保持独立单行，>= 3 步聚合为 browser_group 且 id 锚定 firstNode.id', () => {
    const b1 = makeBrowserTool('b1', { action: 'BROWSER_TOOL_ACTION_OPEN' });
    const b2 = makeBrowserTool('b2', { action: 'BROWSER_TOOL_ACTION_SNAPSHOT' });
    const b3 = makeBrowserTool('b3', { action: 'BROWSER_TOOL_ACTION_CLICK' });

    const twoSegments = partitionActivityTimelineNodes([b1, b2]);
    expect(twoSegments.map((s) => s.kind)).toEqual(['node', 'node']);

    const threeSegments = partitionActivityTimelineNodes([b1, b2, b3]);
    expect(threeSegments).toHaveLength(1);
    expect(threeSegments[0]).toMatchObject({
      kind: 'browser_group',
      id: 'browser-seq:b1',
      firstNodeId: 'b1',
      displayHost: 'example.verdor.dev',
    });
    if (threeSegments[0]?.kind === 'browser_group') {
      expect(threeSegments[0].nodes.map((n) => n.id)).toEqual(['b1', 'b2', 'b3']);
    }
  });

  it('交付态 Artifact、WAITING_HUMAN / WAITING_APPROVAL / FAILED 浏览器步恒为 milestone 且截断相邻操作轨', () => {
    const nodes = [
      makeBrowserTool('b1'),
      makeBrowserTool('b2'),
      makeBrowserTool('b3'),
      makeBrowserTool('b-human', {
        action: 'BROWSER_TOOL_ACTION_TEMPORARY_RELEASE',
        phase: 'NATIVE_TOOL_PHASE_WAITING_HUMAN',
        status: 'running',
      }),
      makeBrowserTool('b4'),
      makeBrowserTool('b5'),
      makeArtifactMilestoneTool('art-1'),
      makeBrowserTool('b-fail', { phase: 'NATIVE_TOOL_PHASE_FAILED', isError: true }),
      makeBrowserTool('b-wait-approval', {
        phase: 'NATIVE_TOOL_PHASE_WAITING_APPROVAL',
        status: 'running',
      }),
    ];

    const segments = partitionActivityTimelineNodes(nodes);
    expect(segments.map((s) => s.kind)).toEqual([
      'browser_group',
      'milestone',
      'node',
      'node',
      'milestone',
      'milestone',
      'milestone',
    ]);
    expect(segments[1]?.id).toBe('b-human');
    expect(segments[4]?.id).toBe('art-1');
    expect(segments[5]?.id).toBe('b-fail');
    expect(segments[6]?.id).toBe('b-wait-approval');
  });
});

describe('flattenTurnToBlocks 零跳动锚定、活态尾部平滑可见与展开态管理', () => {
  it('从 2 步升至 3 步时 browser_group key 锚定 firstNode.id，活态尾部保持展开且被正文/终结自然收敛', () => {
    const b1 = makeBrowserTool('b1', { action: 'BROWSER_TOOL_ACTION_OPEN' });
    const b2 = makeBrowserTool('b2', { action: 'BROWSER_TOOL_ACTION_SNAPSHOT' });
    const b3 = makeBrowserTool('b3', {
      action: 'BROWSER_TOOL_ACTION_CLICK',
      phase: 'NATIVE_TOOL_PHASE_RUNNING',
      status: 'running',
    });

    const blocksAt2 = flattenTurnToBlocks(makeTurn([b1, b2], 'running'), {
      mode: 'all',
      recentCount: 10,
      isActiveTurn: true,
    });
    expect(blocksAt2.filter((b) => b.kind === 'activity_step')).toHaveLength(2);

    const blocksAt3Live = flattenTurnToBlocks(makeTurn([b1, b2, b3], 'running'), {
      mode: 'all',
      recentCount: 10,
      isActiveTurn: true,
    });
    const liveGroup = blocksAt3Live.find((b) => b.kind === 'browser_group');
    expect(liveGroup?.kind).toBe('browser_group');
    if (liveGroup?.kind === 'browser_group') {
      expect(liveGroup.group.firstNodeId).toBe('b1');
      expect(liveGroup.key).toContain(':b1');
      expect(liveGroup.isLiveTail).toBe(true);
      expect(liveGroup.expanded).toBe(true);
    }

    const prose: MessageTimelineItem = {
      id: 'txt-1',
      kind: 'assistant',
      turnId: 'turn-1',
      timestampUnixMs: 1_700_000_004_000,
      text: '已完成页面操作并校验结果。',
    };
    const settledBlocks = flattenTurnToBlocks(makeTurn([b1, b2, b3, prose], 'completed'), {
      mode: 'all',
      recentCount: 10,
      isActiveTurn: false,
    });
    const settledGroup = settledBlocks.find((b) => b.kind === 'browser_group');
    expect(settledGroup?.kind === 'browser_group' && settledGroup.expanded).toBe(false);

    const groupId = settledGroup?.kind === 'browser_group' ? settledGroup.group.id : '';
    const manualExpandedBlocks = flattenTurnToBlocks(makeTurn([b1, b2, b3, prose], 'completed'), {
      mode: 'all',
      recentCount: 10,
      isActiveTurn: false,
      expandedBrowserGroups: new Set([groupId]),
    });
    const reopened = manualExpandedBlocks.find((b) => b.kind === 'browser_group');
    expect(reopened?.kind === 'browser_group' && reopened.expanded).toBe(true);

    // collapsed 模式下绝不嵌套第二层 browser_group（BUG 0089）
    const collapsedBlocks = flattenTurnToBlocks(makeTurn([b1, b2, b3, prose], 'completed'), {
      mode: 'collapsed',
      recentCount: 10,
      isActiveTurn: false,
    });
    expect(collapsedBlocks.some((b) => b.kind === 'browser_group')).toBe(false);
    expect(collapsedBlocks.some((b) => b.kind === 'activity_segment_toggle')).toBe(true);
  });

  it('BrowserSequenceGroup 与 ActivityTimeline 继承 animatedStepIds.has(firstNode.id) 防二次入场闪烁', () => {
    const b1 = makeBrowserTool('b1', { action: 'BROWSER_TOOL_ACTION_OPEN' });
    const b2 = makeBrowserTool('b2', { action: 'BROWSER_TOOL_ACTION_SNAPSHOT' });
    const b3 = makeBrowserTool('b3', { action: 'BROWSER_TOOL_ACTION_CLICK' });
    const animated = new Set<string>(['b1']);

    const timelineHtml = renderToStaticMarkup(
      <ActivityTimeline
        nodes={[b1, b2, b3]}
        isTurnActive={false}
        animatedStepIds={animated}
      />,
    );
    expect(timelineHtml).toContain('data-slot="browser-sequence-group"');
    expect(timelineHtml).toContain('data-browser-group-anchor="b1"');
    expect(timelineHtml).toContain('data-timeline-node="b1"');
    expect(timelineHtml).toContain('data-skip-enter-animation="true"');

    const groupHtml = renderToStaticMarkup(
      <BrowserSequenceGroup
        group={{
          kind: 'browser_group',
          id: 'browser-seq:b1',
          firstNodeId: 'b1',
          nodes: [b1, b2, b3],
          displayHost: 'example.verdor.dev',
          hasRunning: false,
          hasError: false,
        }}
        expanded
        skipEnterAnimation
        onToggle={vi.fn()}
      />,
    );
    expect(groupHtml).toContain('data-browser-group-expanded="true"');
    expect(groupHtml).toContain('example.verdor.dev');
  });
});
