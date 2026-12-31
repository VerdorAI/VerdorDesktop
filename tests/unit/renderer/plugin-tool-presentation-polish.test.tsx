// @vitest-environment node
/**
 * 插件自定义时间线策略渲染回归测试：
 * - 前导图标严格中性（仅左侧 Timeline 圆点表达状态色）；
 * - 动作按钮内联在首行尾部（不另起底行）；
 * - 冗余字段不重复渲染，非冗余字段默认收起于折叠区；
 * - 仅带字段的无动作插件卡片不强升里程碑，自然归入过程步骤组。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  normalizePluginInfo,
  normalizeToolInvocationMeta,
  type ToolInvocationMeta__Output,
} from '@shared/types/index';
import { classifyActivityStep, type ToolCallTimelineItem } from '@/entities/timeline/index';
import { isMilestoneNativeToolNode } from '@/features/chat-timeline/ActivityTimeline';
import { PluginToolStepCard } from '@/features/chat-timeline/native-tools';
import { classifyActivityNodeRail } from '@/features/chat-timeline/timelineBlocks';
import { usePluginToolProgressStore } from '@/stores/plugin-tool-progress.store';
import { usePluginStore } from '@/stores/plugin.store';

function makePluginTool(
  meta: ToolInvocationMeta__Output,
  overrides: Partial<ToolCallTimelineItem> = {},
): ToolCallTimelineItem {
  return {
    id: 'item-polish-1',
    kind: 'tool_call',
    turnId: 'turn-1',
    timestampUnixMs: 1_700_000_000_000,
    toolCallId: 'tc-polish-1',
    toolName: 'plugin__verdor-github__get_pr_checks',
    inputJson: '{}',
    output: '',
    status: 'completed',
    isError: false,
    activity: classifyActivityStep('plugin__verdor-github__get_pr_checks', '{}'),
    toolMeta: meta,
    ...overrides,
  };
}

describe('插件时间线单行紧凑布局、中性图标与左侧语义圆点映射', () => {
  beforeEach(() => {
    usePluginToolProgressStore.getState().reset();
    usePluginStore.getState().reset();
    usePluginStore.setState({
      activeNodeId: 'node-1',
      plugins: [
        normalizePluginInfo({
          plugin_id: 'verdor-github',
          display_name: 'GitHub',
          version: '0.3.0',
          source: 'PLUGIN_SOURCE_KIND_BUILTIN',
          runtime_kind: 'PLUGIN_RUNTIME_KIND_BUILTIN',
          state: 'PLUGIN_LIFECYCLE_STATE_READY',
          trusted: true,
          enabled: true,
          abilities_provides: ['ai.tools@v1', 'ui.right_side@v1', 'ui.sdui@v1'],
          right_side: {
            register: true,
            title: 'GitHub',
            icon: 'git-pull-request',
            ui_mode: 'declarative',
            sheet_enabled: true,
            sheet_policy: 'sheet-on-select',
            registered_views: [
              { view_id: 'main', slot: 'compact', title: 'GitHub' },
              { view_id: 'pr-*', slot: 'sheet', title: 'PR' },
            ],
          },
        }),
      ],
    });
  });

  afterEach(() => {
    usePluginToolProgressStore.getState().reset();
    usePluginStore.getState().reset();
  });

  it('前导图标严禁染色（amber/destructive/done 均保持 text-muted-foreground），颜色仅交由左侧 Timeline 圆点表达', () => {
    const cases = [
      { tone: 'amber', icon: 'clock', wantDot: 'amber-solid', wantTone: 'amber' },
      { tone: 'destructive', icon: 'x-circle', wantDot: 'cinnabar-solid', wantTone: 'cinnabar' },
      { tone: 'done', icon: 'check-circle', wantDot: 'bamboo-solid', wantTone: 'bamboo' },
      { tone: 'primary', icon: 'git-pull-request', wantDot: 'lapis-solid', wantTone: 'lapis' },
      { tone: 'muted', icon: 'activity', wantDot: 'neutral-solid', wantTone: 'neutral' },
    ] as const;

    for (const c of cases) {
      const meta = normalizeToolInvocationMeta({
        origin: 'TOOL_ORIGIN_VERDOR_PLUGIN',
        phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
        plugin: {
          plugin_id: 'verdor-github',
          title: '已检查 PR #613 流水线',
          subtitle: 'momentstream/switchboard · 78c8c0f',
          icon: c.icon,
          tone: c.tone,
          card_schema_version: 1,
        },
      })!;
      const tool = makePluginTool(meta);

      expect(classifyActivityNodeRail(tool)).toEqual({
        dotKind: c.wantDot,
        tone: c.wantTone,
      });

      const html = renderToStaticMarkup(
        React.createElement(PluginToolStepCard, {
          tool,
          meta,
          detail: meta.plugin,
          nodeId: 'node-1',
          sessionId: 'sess-1',
        }),
      );
      const headerMatch = html.match(/data-slot="plugin-tool-shimmer-header"[\s\S]*?<svg([^>]*)>/);
      expect(headerMatch).not.toBeNull();
      const svgAttrs = headerMatch![1] ?? '';
      expect(svgAttrs).toContain('text-muted-foreground');
      expect(svgAttrs).not.toContain('var(--verdor-amber)');
      expect(svgAttrs).not.toContain('var(--verdor-done)');
      expect(svgAttrs).not.toContain('text-destructive');
    }
  });

  it('首行已覆盖的冗余字段自动过滤不展示卡片盒子，动作按钮内联在首行尾部', () => {
    const meta = normalizeToolInvocationMeta({
      origin: 'TOOL_ORIGIN_VERDOR_PLUGIN',
      phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
      plugin: {
        plugin_id: 'verdor-github',
        title: '已检查 PR #613 流水线',
        subtitle: 'momentstream/switchboard · 78c8c0f',
        icon: 'clock',
        tone: 'amber',
        card_schema_version: 1,
        badges: [
          { label: '4 通过', tone: 'done' },
          { label: '2 进行中', tone: 'amber' },
        ],
        fields: [
          { label: '仓库', value: 'momentstream/switchboard', monospace: true },
          { label: '提交', value: '78c8c0f', monospace: true },
        ],
        actions: [{ id: 'open_pr_checks', label: '查看检查详情', kind: 1, target_id: 'pr-momentstream/switchboard#613' }],
      },
    })!;
    const tool = makePluginTool(meta);
    const html = renderToStaticMarkup(
      React.createElement(PluginToolStepCard, {
        tool,
        meta,
        detail: meta.plugin,
        nodeId: 'node-1',
        sessionId: 'sess-1',
      }),
    );

    expect(html).not.toContain('data-slot="plugin-tool-fields"');
    expect(html).not.toContain('data-slot="plugin-sdui-toggle"');
    expect(html).toContain('data-slot="plugin-tool-header-row"');
    expect(html).toContain('data-slot="plugin-tool-actions"');
    expect(html).toContain('查看检查详情');

    // 确认动作区嵌套在首行容器内，而非卡片下方独立行
    const headerStart = html.indexOf('data-slot="plugin-tool-header-row"');
    const actionsPos = html.indexOf('data-slot="plugin-tool-actions"');
    expect(headerStart).toBeGreaterThan(-1);
    expect(actionsPos).toBeGreaterThan(headerStart);
  });

  it('非冗余字段默认收起不展开，且仅带 fields 的纯读插件步骤不强升里程碑', () => {
    const meta = normalizeToolInvocationMeta({
      origin: 'TOOL_ORIGIN_VERDOR_PLUGIN',
      phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
      plugin: {
        plugin_id: 'verdor-github',
        title: '已执行 gh search code readonly-database -L 10',
        icon: 'terminal',
        tone: 'done',
        card_schema_version: 1,
        fields: [{ label: '总计', value: '933 条结果', monospace: true }],
      },
    })!;
    const tool = makePluginTool(meta);

    expect(isMilestoneNativeToolNode(tool)).toBe(false);

    const collapsedHtml = renderToStaticMarkup(
      React.createElement(PluginToolStepCard, {
        tool,
        meta,
        detail: meta.plugin,
        nodeId: 'node-1',
        sessionId: 'sess-1',
      }),
    );
    expect(collapsedHtml).toContain('data-slot="plugin-sdui-toggle"');
    expect(collapsedHtml).not.toContain('data-slot="plugin-tool-fields"');

    const expandedHtml = renderToStaticMarkup(
      React.createElement(PluginToolStepCard, {
        tool,
        meta,
        detail: meta.plugin,
        nodeId: 'node-1',
        sessionId: 'sess-1',
        expandedDetails: new Set(['plugin-sdui:item-polish-1']),
      }),
    );
    expect(expandedHtml).toContain('data-slot="plugin-tool-fields"');
    expect(expandedHtml).toContain('933 条结果');
  });

  it('运行态实时进度支持全 5 色 tone + spinning 开关驱动左轨转圈，终态卡片工具结束即停转', () => {
    const runningMeta = normalizeToolInvocationMeta({
      origin: 'TOOL_ORIGIN_VERDOR_PLUGIN',
      phase: 'NATIVE_TOOL_PHASE_RUNNING',
      native_execution_id: 'nt_spin_1',
      plugin: {
        plugin_id: 'verdor-github',
        tool_name: 'get_pr_checks',
        icon: 'activity',
      },
    })!;
    const runningTool = makePluginTool(runningMeta, { status: 'running' });

    const toneCases = [
      { tone: 'done', wantTone: 'bamboo' },
      { tone: 'primary', wantTone: 'lapis' },
      { tone: 'amber', wantTone: 'amber' },
      { tone: 'destructive', wantTone: 'cinnabar' },
      { tone: 'muted', wantTone: 'neutral' },
    ] as const;

    for (const tc of toneCases) {
      // 未显式传 spinning 时默认转圈，且沿用对应语义色
      expect(
        classifyActivityNodeRail(runningTool, {
          livePluginProgress: {
            executionId: 'nt_spin_1',
            toolCallId: 'tc-polish-1',
            pluginId: 'verdor-github',
            pluginDisplayName: 'GitHub',
            toolName: 'get_pr_checks',
            seq: '1',
            phase: 'NATIVE_TOOL_PHASE_RUNNING',
            headline: '等待检查完成',
            detailText: '',
            icon: 'activity',
            tone: tc.tone,
            currentStep: 1,
            totalSteps: 2,
            badges: [],
            steps: [],
            ttlMs: 30000,
          },
        }),
      ).toEqual({ dotKind: 'running-spin', tone: tc.wantTone });

      // 显式传 spinning=false 时暂停转圈，但保留当前语义色实心点
      expect(
        classifyActivityNodeRail(runningTool, {
          livePluginProgress: {
            executionId: 'nt_spin_1',
            toolCallId: 'tc-polish-1',
            pluginId: 'verdor-github',
            pluginDisplayName: 'GitHub',
            toolName: 'get_pr_checks',
            seq: '2',
            phase: 'NATIVE_TOOL_PHASE_RUNNING',
            headline: '暂停转圈',
            detailText: '',
            icon: 'activity',
            tone: tc.tone,
            spinning: false,
            _spinning: 'spinning',
            currentStep: 1,
            totalSteps: 2,
            badges: [],
            steps: [],
            ttlMs: 30000,
          },
        }),
      ).toEqual({ dotKind: `${tc.wantTone}-solid`, tone: tc.wantTone });
    }

    // 终态卡片始终停转，仅保留终态 tone 实心色点
    const doneMeta = normalizeToolInvocationMeta({
      origin: 'TOOL_ORIGIN_VERDOR_PLUGIN',
      phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
      plugin: {
        plugin_id: 'verdor-github',
        tool_name: 'get_pr_checks',
        tone: 'amber',
        card_schema_version: 1,
      },
    })!;
    expect(classifyActivityNodeRail(makePluginTool(doneMeta, { status: 'completed' }))).toEqual({
      dotKind: 'amber-solid',
      tone: 'amber',
    });
  });
});
