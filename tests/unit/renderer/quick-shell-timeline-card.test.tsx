import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import {
  normalizeBackgroundTaskSummary,
  normalizeQuickShellContentBlock,
  type QuickShellContentBlock__Output,
  type StoredMessage__Output,
  type ToolInvocationMeta__Output,
} from '@shared/types/index';
import { selectLiveOverviewSnapshot } from '@/entities/live-overview/selectors';
import {
  applySessionFrame,
  createEmptySessionViewState,
  type QuickShellTimelineItem,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { storedMessagesToTurns } from '@/entities/timeline/stored-messages';
import { QuickShellTimelineCard } from '@/features/chat-timeline/QuickShellTimelineCard';
import { NativeToolStepCard } from '@/features/chat-timeline/native-tools/NativeToolStepCard';
import {
  estimateTimelineBlockHeight,
  flattenTurnToBlocks,
} from '@/features/chat-timeline/timelineBlocks';
import { resolveTaskSourceLabel } from '@/features/terminal/ViewportClaimBar';
import { useTerminalStore } from '@/stores/terminal.store';
import { makeFrame } from './helpers/timeline-fixtures';

afterEach(() => {
  useTerminalStore.getState().reset();
});

function makeQuickShellBlock(
  overrides: Partial<QuickShellContentBlock__Output> = {},
): QuickShellContentBlock__Output {
  return normalizeQuickShellContentBlock({
    taskId: 'qs-task-1',
    command: 'pnpm test --run',
    workingDir: '/repo/VerdorDesktop',
    shellHint: 'zsh',
    source: 'QUICK_SHELL_SOURCE_BANG_COMPOSER',
    status: 'TASK_STATUS_EXITED',
    exitCode: 0,
    hasExitCode: true,
    durationMs: '1240',
    outputPreview: '✓ all tests passed',
    outputTruncated: false,
    totalLines: 1,
    totalBytes: '18',
    rawLogRolled: false,
    binaryOmitted: false,
    transcriptAvailable: true,
    detectedLocalUrl: '',
    detachedToBackground: false,
    continuationState: 'QUICK_SHELL_CONTINUATION_STATE_NONE',
    continuationTurnId: '',
    userNote: '',
    ...overrides,
  });
}

describe('Quick Shell 时间线水合、归约隔离、卡片渲染与实况看板归属', () => {
  it('normalizeQuickShellContentBlock 补齐 protojson 省略的 exitCode: 0 与数字枚举', () => {
    const normalized = normalizeQuickShellContentBlock({
      task_id: 'qs-42',
      command: 'echo ok',
      status: 2,
      source: 2,
      continuation_state: 4,
      has_exit_code: true,
    });

    expect(normalized.taskId).toBe('qs-42');
    expect(normalized.status).toBe('TASK_STATUS_EXITED');
    expect(normalized.source).toBe('QUICK_SHELL_SOURCE_BANG_COMPOSER');
    expect(normalized.continuationState).toBe('QUICK_SHELL_CONTINUATION_STATE_CONTINUED');
    expect(normalized.exitCode).toBe(0);
    expect(normalized.durationMs).toBe('0');
    expect(normalized.totalBytes).toBe('0');
    expect(normalized.totalLines).toBe(0);
  });

  it('storedMessagesToTurns 在用户消息无文本块时仍完整水合 quickShell 块（P0-15）并生成独立屏障块', () => {
    const storedMsg = {
      messageId: 'msg-qs-1',
      sessionId: 'sess-1',
      turnId: '',
      seq: '10',
      role: 'MESSAGE_ROLE_USER',
      createdUnixMs: '1700000000000',
      blocks: [
        {
          block: 'quickShell',
          quickShell: {
            taskId: 'qs-only-1',
            command: 'git status -sb',
            status: 'TASK_STATUS_EXITED',
            hasExitCode: true,
            outputPreview: '## main',
          },
        },
      ],
    } as unknown as StoredMessage__Output;

    const { turns } = storedMessagesToTurns([storedMsg], null);
    expect(turns).toHaveLength(1);
    expect(turns[0]!.items).toHaveLength(1);
    const item = turns[0]!.items[0]!;
    expect(item.kind).toBe('quick_shell');
    if (item.kind === 'quick_shell') {
      expect(item.block.taskId).toBe('qs-only-1');
      expect(item.block.exitCode).toBe(0);
      expect(item.block.command).toBe('git status -sb');
    }

    const blocks = flattenTurnToBlocks(turns[0]!, { mode: 'all', recentCount: 10 });
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.kind).toBe('quick_shell_card');
    expect(estimateTimelineBlockHeight(blocks[0]!)).toBe(308);

    // 无输出预览且非运行态时估高为紧凑收起态 92px
    const compactTurn = storedMessagesToTurns(
      [
        {
          ...storedMsg,
          messageId: 'msg-qs-2',
          blocks: [
            {
              block: 'quickShell',
              quickShell: {
                taskId: 'qs-empty-1',
                command: 'true',
                status: 'TASK_STATUS_EXITED',
                outputPreview: '',
              },
            },
          ],
        } as unknown as StoredMessage__Output,
      ],
      null,
    ).turns[0]!;
    const compactBlocks = flattenTurnToBlocks(compactTurn, { mode: 'all', recentCount: 10 });
    expect(estimateTimelineBlockHeight(compactBlocks[0]!)).toBe(92);
  });

  it('quickShellUpdated 帧仅不可变 Upsert committedTurns，绝不污染正在进行的 activeTurn 与 turnStatus', () => {
    const initial = createEmptySessionViewState();
    const withActiveTurn = applySessionFrame(
      initial,
      makeFrame({
        sessionId: 'sess-1',
        seq: '1',
        turnId: 'turn-ai-1',
        event: 'userTurnCommitted',
        userTurnCommitted: {
          messageId: 'msg-u-1',
          prompt: '请帮我分析日志',
          mentions: [],
          attachments: [],
          clientCmdId: 'cmd-1',
          clientId: 'client-1',
          sourceDeliveryIds: [],
          requestedModel: null,
        },
      }),
    );
    expect(withActiveTurn.activeTurn?.turnId).toBe('turn-ai-1');
    expect(withActiveTurn.turnStatus).toBe('TURN_STATUS_RUNNING');

    const afterStart = applySessionFrame(
      withActiveTurn,
      makeFrame({
        sessionId: 'sess-1',
        seq: '2',
        turnId: '',
        event: 'quickShellUpdated',
        quickShellUpdated: {
          messageId: 'msg-qs-live',
          block: makeQuickShellBlock({
            taskId: 'qs-live-1',
            status: 'TASK_STATUS_RUNNING',
            outputPreview: '',
            continuationState: 'QUICK_SHELL_CONTINUATION_STATE_PENDING_EXIT',
          }),
        },
      }),
    );

    // activeTurn 与 turnStatus 必须保持严格引用不变
    expect(afterStart.activeTurn).toBe(withActiveTurn.activeTurn);
    expect(afterStart.activeTurnId).toBe(withActiveTurn.activeTurnId);
    expect(afterStart.turnStatus).toBe('TURN_STATUS_RUNNING');
    expect(afterStart.committedTurns).toHaveLength(1);
    expect(afterStart.committedTurns[0]!.items[0]!.kind).toBe('quick_shell');

    // 终态再次到达时原位更新，不产生重复卡片，仍不触碰 activeTurn
    const afterExit = applySessionFrame(
      afterStart,
      makeFrame({
        sessionId: 'sess-1',
        seq: '3',
        turnId: '',
        event: 'quickShellUpdated',
        quickShellUpdated: {
          messageId: 'msg-qs-live',
          block: makeQuickShellBlock({
            taskId: 'qs-live-1',
            status: 'TASK_STATUS_EXITED',
            exitCode: 0,
            outputPreview: 'done',
            continuationState: 'QUICK_SHELL_CONTINUATION_STATE_QUEUED',
          }),
        },
      }),
    );
    expect(afterExit.activeTurn).toBe(withActiveTurn.activeTurn);
    expect(afterExit.committedTurns).toHaveLength(1);
    const updatedItem = afterExit.committedTurns[0]!.items[0]!;
    expect(updatedItem.kind).toBe('quick_shell');
    if (updatedItem.kind === 'quick_shell') {
      expect(updatedItem.block.status).toBe('TASK_STATUS_EXITED');
      expect(updatedItem.block.outputPreview).toBe('done');
      expect(updatedItem.block.continuationState).toBe('QUICK_SHELL_CONTINUATION_STATE_QUEUED');
    }
  });

  it('QuickShellTimelineCard 渲染命令、截断提示、长驻后台引导及退出后决策动作', () => {
    const exitedItem: QuickShellTimelineItem = {
      id: 'qs-msg-1',
      kind: 'quick_shell',
      turnId: 'qs-turn-1',
      messageId: 'msg-1',
      block: makeQuickShellBlock({
        taskId: 'qs-exited-1',
        command: 'go test ./...',
        outputPreview: 'ok  verdor/daemon 0.42s',
        outputTruncated: true,
        continuationState: 'QUICK_SHELL_CONTINUATION_STATE_NONE',
      }),
      timestampUnixMs: 1_700_000_000_000,
    };

    const exitedHtml = renderToStaticMarkup(
      <QuickShellTimelineCard item={exitedItem} sessionId="sess-1" isSessionWritable />,
    );
    expect(exitedHtml).toContain('data-slot="quick-shell-timeline-card"');
    expect(exitedHtml).toContain('go test ./...');
    expect(exitedHtml).toContain('ok  verdor/daemon 0.42s');
    expect(exitedHtml).toContain('select-text');
    expect(exitedHtml).toContain('data-slot="quick-shell-card-truncated-hint"');
    expect(exitedHtml).toContain('data-slot="quick-shell-card-continue"');
    expect(exitedHtml).toContain('data-slot="quick-shell-card-ask-note"');
    expect(exitedHtml).toContain('data-slot="quick-shell-card-open-terminal"');

    // 长驻命令（检测到本地 URL）展示「转入后台并让助手继续」引导按钮
    const runningItem: QuickShellTimelineItem = {
      id: 'qs-msg-2',
      kind: 'quick_shell',
      turnId: 'qs-turn-2',
      messageId: 'msg-2',
      block: makeQuickShellBlock({
        taskId: 'qs-dev-1',
        command: 'pnpm dev',
        status: 'TASK_STATUS_RUNNING',
        detectedLocalUrl: 'http://localhost:5173',
        continuationState: 'QUICK_SHELL_CONTINUATION_STATE_PENDING_EXIT',
      }),
      timestampUnixMs: Date.now() - 5000,
    };
    const runningHtml = renderToStaticMarkup(
      <QuickShellTimelineCard item={runningItem} sessionId="sess-1" isSessionWritable />,
    );
    expect(runningHtml).toContain('data-slot="quick-shell-card-long-running"');
    expect(runningHtml).toContain('data-slot="quick-shell-card-detach-continue"');
  });

  it('NativeToolStepCard 渲染 quickShellRead 单行语义卡与定位原命令动作', () => {
    const tool: ToolCallTimelineItem = {
      id: 'tool-qs-read-1',
      kind: 'tool_call',
      turnId: 'turn-2',
      toolCallId: 'tc-qs-read-1',
      toolName: 'verdor_read_shell_output',
      inputJson: '{"task_id":"qs-1","start_line":10,"end_line":40}',
      output: 'FAIL pkg/foo',
      isError: false,
      status: 'completed',
      timestampUnixMs: 1_700_000_000_000,
      activity: {
        verb: 'read',
        verbLabel: { active: '读取中', done: '已读取' },
        target: 'qs-1',
      },
    };
    const meta: ToolInvocationMeta__Output = {
      origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
      canonicalName: 'verdor_read_shell_output',
      serverId: '',
      nativeDomain: 'NATIVE_TOOL_DOMAIN_QUICK_SHELL',
      nativeAction: 'read',
      nativeExecutionId: 'exec-1',
      phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
      synthetic: false,
      detail: 'quickShellRead',
      quickShellRead: {
        taskId: 'qs-1',
        commandSummary: 'pnpm test',
        startLine: 10,
        endLine: 40,
        totalLines: 120,
        grepQuery: '',
        returnedBytes: 512,
        truncated: false,
      },
    };

    const html = renderToStaticMarkup(<NativeToolStepCard tool={tool} meta={meta} />);
    expect(html).toContain('data-slot="quick-shell-read-tool-card"');
    expect(html).toContain('pnpm test');
    expect(html).toContain('10–40');
    expect(html).toContain('data-slot="quick-shell-read-locate-btn"');
  });

  it('实况看板与来源标签将 TASK_CATEGORY_USER_QUICK_SHELL 归类为用户「快捷运行」而非 AI 智能体', () => {
    const qsTask = normalizeBackgroundTaskSummary({
      taskId: 'qs-board-1',
      sessionId: 'sess-1',
      workspaceRoot: '/repo/demo',
      scope: 'TASK_SCOPE_SESSION',
      status: 'TASK_STATUS_RUNNING',
      category: 'TASK_CATEGORY_USER_QUICK_SHELL',
      kind: 'user_quick_shell',
      command: 'pnpm test',
      title: 'pnpm test',
      createdUnixMs: String(Date.now() - 2000),
      updatedUnixMs: String(Date.now()),
    });

    const overview = selectLiveOverviewSnapshot({
      view: createEmptySessionViewState(),
      sessionId: 'sess-1',
      workspaceRoot: '/repo/demo',
      sessionProviderLabel: 'Claude Code',
      tasks: [],
      sessionTasks: [qsTask],
      now: Date.now(),
    });

    expect(overview.terminals).toHaveLength(1);
    const entry = overview.terminals[0]!;
    expect(entry.scope).toBe('user');
    expect(entry.category).toBe('TASK_CATEGORY_USER_QUICK_SHELL');
    expect(entry.sourceLabel).not.toContain('Claude Code');
    expect((entry.sourceLabel ?? '').length).toBeGreaterThan(0);

    const resolvedSource = resolveTaskSourceLabel(qsTask, 'Claude Code', (k) =>
      k === 'sdui.quickShell.sourceBadge' ? '快捷运行' : k,
    );
    expect(resolvedSource).toBe('快捷运行');
  });
});
