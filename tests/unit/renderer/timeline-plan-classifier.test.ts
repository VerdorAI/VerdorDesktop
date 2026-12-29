import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { changeRendererLanguage } from '@/i18n';
import {
  classifyActivityStep,
  isPlanTrackingToolCall,
} from '@/entities/timeline/classifier';
import { deriveLiveActivitySnapshot } from '@/entities/timeline/heartbeat';
import type { TimelineTurn, ToolCallTimelineItem } from '@/entities/timeline/types';
import { partitionActivityTimelineNodes } from '@/features/chat-timeline/ActivityTimeline';
import { TimelineStep } from '@/features/chat-timeline/TimelineStep';
import {
  classifyActivityNodeRail,
  flattenTurnToBlocks,
} from '@/features/chat-timeline/timelineBlocks';

function makePlanTool(
  id: string,
  toolName: string,
  input: Record<string, unknown> | string,
  overrides: Partial<ToolCallTimelineItem> = {},
): ToolCallTimelineItem {
  const inputJson = typeof input === 'string' ? input : JSON.stringify(input);
  const output = overrides.output ?? 'OK';
  const activity = classifyActivityStep(toolName, inputJson, output);
  return {
    id,
    kind: 'tool_call',
    turnId: 'turn-plan-1',
    toolCallId: `tc-${id}`,
    toolName,
    inputJson,
    output,
    isError: false,
    status: 'completed',
    timestampUnixMs: 1_000_000,
    activity,
    ...overrides,
  };
}

afterEach(async () => {
  await changeRendererLanguage('zh-CN');
});

describe('design/0075 · isPlanTrackingToolCall 识别与防误伤', () => {
  it('覆盖全量计划与任务步骤工具白名单，支持大小写、命名空间剥离与 ACP 前导动词', () => {
    const positives = [
      'update_steps', 'set_steps', 'update_plan', 'plan_update',
      'todo_write', 'write_todos', 'TodoWrite', 'set_plan',
      'TaskCreate', 'task_create', 'TaskUpdate', 'task_update',
      'TaskList', 'task_list', 'TaskGet', 'task_get',
      'todo', 'todos', 'TODO',
      'mcp__verdor__update_steps', 'mcp__pi_tasks__TaskUpdate', 'mcp__claude__TodoWrite',
      'codex.update_plan', 'default_api:TaskCreate', 'pi/todo',
      'Run update_steps', 'Call TaskList', 'Execute write_todos',
    ];
    for (const name of positives) {
      expect(isPlanTrackingToolCall(name), `应识别为计划工具: ${name}`).toBe(true);
    }
  });

  it('严格排除非计划步骤工具，不误伤 plan_mode、子代理 Task 与常规读写工具', () => {
    const negatives = [
      '', '   ', 'plan', 'plan_mode', 'enter_plan_mode', 'EnterPlanMode',
      'exit_plan_mode', 'ExitPlanMode', 'read_plan', 'write_plan',
      'Task', 'task', 'task_runner', 'background_task',
      'todo_search', 'grep_todos', 'read_file', 'write_file', 'edit_file', 'bash',
    ];
    for (const name of negatives) {
      expect(isPlanTrackingToolCall(name), `不应误判为计划工具: ${name}`).toBe(false);
    }
  });
});

describe('design/0075 · classifyActivityStep 轻量 plan 动词与语义目标短语', () => {
  it('全量类工具（update_steps / TodoWrite / update_plan / write_todos / todo / mcp__）归类为 plan 并提炼进度计数或清空', () => {
    const stepsMeta = classifyActivityStep(
      'update_steps',
      JSON.stringify({
        steps: [
          { title: '解析协议', status: 'done' },
          { title: '接入分类器', status: 'completed' },
          { title: '验证单测', status: 'in_progress' },
          { title: '废弃分支', status: 'skipped' },
          { title: '补齐门禁', status: 'pending' },
        ],
      }),
    );
    expect(stepsMeta.verb).toBe('plan');
    expect(stepsMeta.verbLabel).toEqual({ active: '正在更新计划', done: '已更新计划' });
    expect(stepsMeta.target).toBe('更新执行计划 · 2/4');
    expect(stepsMeta.filePath).toBeUndefined();
    expect(stepsMeta.diffStats).toBeUndefined();

    // TodoWrite / write_todos 含 "write"，必须优先命中 plan 而非 edit
    const todoWriteMeta = classifyActivityStep(
      'mcp__claude__TodoWrite',
      JSON.stringify({
        todos: [
          { content: '步骤一', status: 'completed' },
          { content: '步骤二', status: 'pending' },
        ],
      }),
    );
    expect(todoWriteMeta.verb).toBe('plan');
    expect(todoWriteMeta.target).toBe('更新执行计划 · 1/2');

    // 空数组表达显式清空
    const clearMeta = classifyActivityStep('update_plan', JSON.stringify({ plan: [] }));
    expect(clearMeta.verb).toBe('plan');
    expect(clearMeta.target).toBe('清空执行计划');

    // 流式半截 JSON 安全兜底，绝不泄露裸函数名或原始 JSON
    const partialMeta = classifyActivityStep('write_todos', '{"todos":[{"content":"未闭合');
    expect(partialMeta.verb).toBe('plan');
    expect(partialMeta.target).toBe('更新执行计划');

    // Pi todo 扩展工具的 action 分支兼容
    expect(classifyActivityStep('todo', JSON.stringify({ action: 'clear' })).target).toBe('清空执行计划');
    expect(classifyActivityStep('todo', JSON.stringify({ action: 'list' })).target).toBe('查看计划步骤');
    expect(
      classifyActivityStep('todo', JSON.stringify({ action: 'add', text: '补充中文注释' })).target,
    ).toBe('新增步骤 · 补充中文注释');
  });

  it('TaskCreate / TaskUpdate / TaskList / TaskGet 归类为 plan 并输出人类可读中文与英文短语', async () => {
    const createWithSubject = classifyActivityStep(
      'TaskCreate',
      JSON.stringify({ subject: '实现计划分类器', description: '详细说明' }),
    );
    expect(createWithSubject.verb).toBe('plan');
    expect(createWithSubject.target).toBe('新增步骤 · 实现计划分类器');

    const createFallback = classifyActivityStep('task_create', '{}');
    expect(createFallback.verb).toBe('plan');
    expect(createFallback.target).toBe('新增计划步骤');

    const updateStatusOnly = classifyActivityStep(
      'TaskUpdate',
      JSON.stringify({ taskId: '3', status: 'in_progress' }),
    );
    expect(updateStatusOnly.verb).toBe('plan');
    expect(updateStatusOnly.target).toBe('推进步骤 · 进行中');

    expect(
      classifyActivityStep('task_update', JSON.stringify({ taskId: '3', status: 'completed' })).target,
    ).toBe('推进步骤 · 已完成');
    expect(
      classifyActivityStep('task_update', JSON.stringify({ taskId: '3', status: 'failed' })).target,
    ).toBe('推进步骤 · 执行失败');
    expect(
      classifyActivityStep('task_update', JSON.stringify({ taskId: '3', status: 'deleted' })).target,
    ).toBe('推进步骤 · 已跳过');

    const updateWithSubject = classifyActivityStep(
      'mcp__tasks__TaskUpdate',
      JSON.stringify({ taskId: '4', subject: '执行门禁校验', status: 'completed' }),
    );
    expect(updateWithSubject.verb).toBe('plan');
    expect(updateWithSubject.target).toBe('推进步骤 · 执行门禁校验 · 已完成');

    expect(
      classifyActivityStep('TaskUpdate', JSON.stringify({ taskId: '4', subject: '调整步骤标题' })).target,
    ).toBe('推进步骤 · 调整步骤标题');
    expect(classifyActivityStep('TaskUpdate', '{}').target).toBe('更新执行计划');

    expect(classifyActivityStep('TaskList', '{}')).toMatchObject({
      verb: 'plan',
      target: '查看计划步骤',
    });
    expect(classifyActivityStep('TaskGet', JSON.stringify({ taskId: '1' }))).toMatchObject({
      verb: 'plan',
      target: '查看计划步骤',
    });

    // 非计划工具保持原有分类不受干扰
    expect(classifyActivityStep('plan_mode', '{}').verb).toBe('tool');
    expect(classifyActivityStep('Task', JSON.stringify({ prompt: '调研架构' })).verb).toBe('subagent');
    expect(classifyActivityStep('write_file', JSON.stringify({ file_path: 'a.ts' })).verb).toBe('edit');

    // 切换至 en-US 后自动同步双语词条
    await changeRendererLanguage('en-US');
    const enMeta = classifyActivityStep(
      'TaskUpdate',
      JSON.stringify({ taskId: '2', status: 'in_progress' }),
    );
    expect(enMeta.verbLabel).toEqual({ active: 'Updating plan', done: 'Updated plan' });
    expect(enMeta.target).toBe('Update step · In progress');
  });
});

describe('design/0075 · heartbeat 对 plan 动词的温和心律映射', () => {
  it('运行中 plan 工具归属 thinking 柔和阶段并呈现「正在更新计划」，完成后自然衔接汇总态', () => {
    const runningPlan = makePlanTool(
      'plan-run',
      'update_steps',
      { steps: [{ title: '步骤 1', status: 'done' }, { title: '步骤 2', status: 'in_progress' }] },
      { status: 'running', output: '' },
    );
    const activeTurn: TimelineTurn = {
      turnId: 'turn-plan-1',
      status: 'running',
      startedUnixMs: 1_000_000,
      items: [runningPlan],
    };

    const runningSnap = deriveLiveActivitySnapshot({
      activeTurn,
      pendingApprovals: [],
      lastFrameReceivedUnixMs: 1_001_000,
      nowMs: 1_002_000,
    });
    expect(runningSnap.phase).toBe('thinking');
    expect(runningSnap.stageLabel).toBe('正在更新计划');
    expect(runningSnap.detail).toBe('正在更新计划 · 更新执行计划 · 1/2');
    expect(runningSnap.detail).not.toContain('update_steps');

    const settledToolTurn: TimelineTurn = {
      ...activeTurn,
      items: [{ ...runningPlan, status: 'completed', output: 'OK' }],
    };
    const afterPlanSnap = deriveLiveActivitySnapshot({
      activeTurn: settledToolTurn,
      pendingApprovals: [],
      lastFrameReceivedUnixMs: 1_003_000,
      nowMs: 1_004_000,
    });
    expect(afterPlanSnap.phase).toBe('thinking');
    expect(afterPlanSnap.detail).toContain('已更新计划');
  });
});

describe('design/0075 · TimelineStep、ActivityTimeline 与 timelineBlocks 降噪集成', () => {
  it('TimelineStep 为 plan 动词渲染去叠词单行摘要与结构化五态步骤清单（零裸 JSON 与无意义 OK 块）', () => {
    const planItem = makePlanTool(
      'plan-step-1',
      'update_steps',
      {
        steps: [
          { title: '梳理分类器', status: 'done' },
          { title: '补齐单测', status: 'in_progress' },
        ],
      },
      { output: 'OK' },
    );

    const collapsedHtml = renderToStaticMarkup(
      React.createElement(TimelineStep, {
        step: { kind: 'tool_call', item: planItem },
        showConnector: false,
        railMode: 'semantic',
        enterDelayMs: null,
      }),
    );
    expect(collapsedHtml).toContain('data-step-verb="plan"');
    expect(collapsedHtml).toContain('data-step-expandable="true"');
    expect(collapsedHtml).toContain('lucide-list-checks');
    expect(collapsedHtml).toContain('已更新计划');
    expect(collapsedHtml).toContain('补齐单测 · 1/2');
    expect(collapsedHtml).not.toContain('更新执行计划');
    expect(collapsedHtml).not.toContain('update_steps');

    const expandedHtml = renderToStaticMarkup(
      React.createElement(TimelineStep, {
        step: { kind: 'tool_call', item: planItem },
        expandedDetails: new Set([`details:${planItem.id}`]),
        showConnector: false,
        railMode: 'semantic',
        enterDelayMs: null,
      }),
    );
    expect(expandedHtml).toContain('data-slot="timeline-plan-checklist"');
    expect(expandedHtml).toContain('data-step-status="completed"');
    expect(expandedHtml).toContain('data-step-status="in_progress"');
    expect(expandedHtml).toContain('梳理分类器');
    expect(expandedHtml).toContain('补齐单测');
    expect(expandedHtml).not.toContain('&quot;steps&quot;');
    expect(expandedHtml).not.toContain('<pre');

    const allDoneItem = makePlanTool('plan-step-done', 'update_steps', {
      steps: [
        { title: '检查目录', status: 'done' },
        { title: '检查配置', status: 'done' },
        { title: '核对状态', status: 'done' },
      ],
    }, { output: 'OK' });
    const allDoneHtml = renderToStaticMarkup(
      React.createElement(TimelineStep, {
        step: { kind: 'tool_call', item: allDoneItem },
        showConnector: false, railMode: 'semantic', enterDelayMs: null,
      }),
    );
    expect(allDoneHtml).toContain('全部完成 · 3/3');
    expect(allDoneHtml).not.toContain('更新执行计划');

    const errPlanItem = makePlanTool('plan-step-err', 'update_steps', {
      steps: [{ title: '失败项', status: 'failed' }],
    }, { isError: true, output: '步骤状态校验失败' });
    const errExpandedHtml = renderToStaticMarkup(
      React.createElement(TimelineStep, {
        step: { kind: 'tool_call', item: errPlanItem },
        expandedDetails: new Set([`details:${errPlanItem.id}`]),
        showConnector: false, railMode: 'semantic', enterDelayMs: null,
      }),
    );
    expect(errExpandedHtml).toContain('data-slot="timeline-plan-checklist"');
    expect(errExpandedHtml).toContain('步骤状态校验失败');
  });

  it('ActivityTimeline 将 plan 步骤自然并入常规活动组并使用 plan/planCount 摘要词条', () => {
    const readTool = makePlanTool('r1', 'read_file', { path: 'src/app.ts' });
    const plan1 = makePlanTool('p1', 'TaskCreate', { subject: '新增步骤 A' });
    const plan2 = makePlanTool('p2', 'TaskUpdate', { taskId: '1', status: 'completed' });

    const singlePlanGroup = partitionActivityTimelineNodes([readTool, plan1]);
    expect(singlePlanGroup).toHaveLength(1);
    expect(singlePlanGroup[0]?.kind).toBe('tool_group');
    if (singlePlanGroup[0]?.kind === 'tool_group') {
      expect(singlePlanGroup[0].summary).toBe('读取 · 计划');
    }

    const multiPlanGroup = partitionActivityTimelineNodes([readTool, plan1, plan2]);
    expect(multiPlanGroup).toHaveLength(1);
    expect(multiPlanGroup[0]?.kind).toBe('tool_group');
    if (multiPlanGroup[0]?.kind === 'tool_group') {
      expect(multiPlanGroup[0].summary).toBe('读取 · 计划 2');
    }
  });

  it('timelineBlocks 在 collapsed / recent 模式收敛 plan 行且全量计划工具左轨统一映射为 lapis-solid', () => {
    const planTools = [
      makePlanTool('p-steps', 'update_steps', { steps: [{ title: 'A', status: 'done' }] }),
      makePlanTool('p-create', 'TaskCreate', { subject: 'B' }),
      makePlanTool('p-update', 'TaskUpdate', { taskId: '2', status: 'in_progress' }),
      makePlanTool('p-list', 'TaskList', {}),
      makePlanTool('p-get', 'TaskGet', { taskId: '2' }),
      makePlanTool('p-todo', 'todo', { action: 'list' }),
    ];

    for (const node of planTools) {
      expect(classifyActivityNodeRail(node), `应映射为 lapis-solid: ${node.toolName}`).toEqual({
        dotKind: 'lapis-solid',
        tone: 'lapis',
      });
      expect(classifyActivityNodeRail({ ...node, status: 'running' })).toEqual({
        dotKind: 'running-spin',
        tone: 'lapis',
      });
    }

    // 兼容历史快照中仍保留旧 verb:'tool' 的 TaskUpdate / todo
    const legacyTaskUpdate: ToolCallTimelineItem = {
      ...planTools[2]!,
      activity: { verb: 'tool', verbLabel: { active: '调用中', done: '已调用' }, target: 'TaskUpdate' },
    };
    expect(classifyActivityNodeRail(legacyTaskUpdate)).toEqual({
      dotKind: 'lapis-solid',
      tone: 'lapis',
    });

    // 失败 / 中断仍优先覆盖计划工具着色
    expect(classifyActivityNodeRail({ ...planTools[0]!, isError: true })).toEqual({
      dotKind: 'cinnabar-solid',
      tone: 'cinnabar',
    });
    expect(classifyActivityNodeRail({ ...planTools[0]!, status: 'aborted' })).toEqual({
      dotKind: 'neutral-solid',
      tone: 'neutral',
    });

    const turn: TimelineTurn = {
      turnId: 'turn-plan-fold',
      status: 'completed',
      startedUnixMs: 1_000_000,
      items: planTools,
    };

    const collapsedBlocks = flattenTurnToBlocks(turn, { mode: 'collapsed', recentCount: 3 });
    expect(collapsedBlocks.filter((b) => b.kind === 'activity_segment_toggle')).toHaveLength(1);
    expect(collapsedBlocks.filter((b) => b.kind === 'activity_step')).toHaveLength(0);

    const recentBlocks = flattenTurnToBlocks(turn, { mode: 'recent', recentCount: 2 });
    const recentToggle = recentBlocks.find((b) => b.kind === 'activity_segment_toggle');
    expect(recentToggle?.kind === 'activity_segment_toggle' && recentToggle.projection.hidden).toBe(4);
    expect(recentBlocks.filter((b) => b.kind === 'activity_step')).toHaveLength(2);
  });
});
