import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BackgroundTaskSummary__Output } from '@shared/types/index';
import { classifyActivityStep, type ToolCallTimelineItem } from '@/entities/timeline';
import { TimelineStep } from '@/features/chat-timeline/TimelineStep';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';

// 服务端静态渲染时 Zustand v5 默认读取初始快照，这里改用每个用例 setState 后的实时状态。
vi.mock('@/stores/session.store', async (original) => {
  const actual = await original<typeof import('@/stores/session.store')>();
  const store = actual.useSessionStore;
  return {
    ...actual,
    useSessionStore: Object.assign(
      (selector: (state: ReturnType<typeof store.getState>) => unknown) => selector(store.getState()),
      store,
    ),
  };
});

vi.mock('@/stores/terminal.store', async (original) => {
  const actual = await original<typeof import('@/stores/terminal.store')>();
  const store = actual.useTerminalStore;
  return {
    ...actual,
    useTerminalStore: Object.assign(
      (selector: (state: ReturnType<typeof store.getState>) => unknown) => selector(store.getState()),
      store,
    ),
  };
});

function makeExecTool(
  id: string,
  command: string,
  output: string,
  overrides: Partial<ToolCallTimelineItem> = {},
): ToolCallTimelineItem {
  const inputJson = JSON.stringify({ command });
  return {
    id,
    kind: 'tool_call',
    turnId: 'turn-exec-1',
    toolCallId: `tc-${id}`,
    toolName: 'run_command',
    inputJson,
    output,
    isError: false,
    status: 'completed',
    timestampUnixMs: 1_700_000_000_000,
    activity: classifyActivityStep('run_command', inputJson, output),
    ...overrides,
  };
}

afterEach(() => {
  useSessionStore.getState().reset();
  useTerminalStore.getState().reset();
});

describe('TimelineStep 指令执行展开视图与按需右侧终端跳转', () => {
  it('单仓执行命令展开同时展示原始指令、结构化退出码微标与清洗后的命令输出', () => {
    const cmd = 'git rev-parse --is-inside-work-tree 2>&1 || true; git status -sb 2>&1 || true';
    const rawOutput = [
      'Command exited with code 0.',
      '',
      'Command output:',
      'true',
      '## master...origin/master',
      ' M src/renderer/features/chat-timeline/TimelineStep.tsx',
    ].join('\n');
    const item = makeExecTool('exec-1', cmd, rawOutput);

    const html = renderToStaticMarkup(
      <TimelineStep
        step={{ kind: 'tool_call', item }}
        expandedDetails={new Set([`details:${item.id}`])}
        railMode="semantic"
        enterDelayMs={null}
        showConnector={false}
      />,
    );

    expect(html).toContain('data-slot="timeline-exec-detail"');
    expect(html).toContain('data-slot="timeline-exec-command"');
    expect(html).toContain('git rev-parse --is-inside-work-tree 2&gt;&amp;1 || true; git status -sb 2&gt;&amp;1 || true');
    expect(html).toContain('data-slot="timeline-exec-exit-code"');
    expect(html).toContain('退出码 0');
    expect(html).toContain('data-slot="timeline-exec-output"');
    expect(html).toContain('## master...origin/master');
    expect(html).not.toContain('Command exited with code 0.');
    expect(html).not.toContain('Command output:');
    expect(html).not.toContain('data-slot="timeline-step-open-terminal"');
  });

  it('非零退出码标红呈现，且仅当该命令已在右侧终端登记时才显示「查看终端」按钮', () => {
    const registeredItem = makeExecTool(
      'exec-reg',
      'pnpm test',
      'Command exited with code 1.\n\nCommand output:\n1 test failed',
      { isError: true },
    );
    const unregisteredItem = makeExecTool('exec-unreg', 'echo hi', 'hi');

    useSessionStore.setState({ activeSessionId: 'sess-exec' });
    useTerminalStore.setState({
      tasks: [
        {
          taskId: 'task-bg-1',
          sessionId: 'sess-exec',
          toolCallId: registeredItem.toolCallId,
          command: 'pnpm test',
          scope: 'TASK_SCOPE_SESSION',
          status: 'TASK_STATUS_FAILED',
          updatedUnixMs: '1700000001000',
        } as unknown as BackgroundTaskSummary__Output,
      ],
    });

    const registeredHtml = renderToStaticMarkup(
      <TimelineStep
        step={{ kind: 'tool_call', item: registeredItem }}
        expandedDetails={new Set([`details:${registeredItem.id}`])}
        railMode="semantic"
        enterDelayMs={null}
        showConnector={false}
      />,
    );
    expect(registeredHtml).toContain('data-slot="timeline-step-open-terminal"');
    expect(registeredHtml).toContain('查看终端');
    expect(registeredHtml).toContain('退出码 1');
    expect(registeredHtml).toContain('text-destructive');
    expect(registeredHtml).toContain('1 test failed');

    const unregisteredHtml = renderToStaticMarkup(
      <TimelineStep
        step={{ kind: 'tool_call', item: unregisteredItem }}
        railMode="semantic"
        enterDelayMs={null}
        showConnector={false}
      />,
    );
    expect(unregisteredHtml).not.toContain('data-slot="timeline-step-open-terminal"');
    expect(unregisteredHtml).not.toContain('查看终端');
  });
});
