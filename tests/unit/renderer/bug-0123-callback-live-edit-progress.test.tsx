import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  applySessionFrame,
  applyToolEditProgressCallback,
  classifyActivityStep,
  createEmptySessionViewState,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { normalizeCallbackFrame } from '@/platform/web/streams';
import { TimelineStep } from '@/features/chat-timeline/TimelineStep';

describe('BUG 0123: CallbackService live edit progress & preview', () => {
  it('updates running edit tool liveEditProgress & diffStats in-place without mutating committedTurns or latestSeq', () => {
    const base = createEmptySessionViewState();
    const started = applySessionFrame(base, {
      sessionId: 'sess-1',
      seq: '10',
      timestampUnixMs: '1700000001000',
      turnId: 'turn-1',
      event: 'toolCallStarted',
      toolCallStarted: {
        toolCallId: 'tc-write-1',
        toolName: 'write_file',
        inputJson: '{}',
        subagentId: '',
        parentToolCallId: '',
        linkedSubagentId: '',
        recognitionTier: '',
        toolMeta: null,
      },
    });

    const progressed = applyToolEditProgressCallback(started, {
      toolCallId: 'tc-write-1',
      toolName: 'write_file',
      subagentId: '',
      targetPath: 'src/long-doc.md',
      addedLines: 48,
      removedLines: 3,
      streamedBytes: '2048',
      elapsedMs: '1420',
      previewSnippet: '# Section 1\nexport const ready = true;\n',
      previewTruncated: false,
    });

    expect(progressed.committedTurns).toBe(started.committedTurns);
    expect(progressed.latestSeq).toBe('10');
    const item = progressed.activeTurn?.items[0] as ToolCallTimelineItem;
    expect(item.activity.filePath).toBe('src/long-doc.md');
    expect(item.diffStats).toEqual({ added: 48, removed: 3 });
    expect(item.liveEditProgress?.previewSnippet).toContain('export const ready = true;');
    expect(item.liveEditProgress?.elapsedMs).toBe(1420);

    // 完成态应自动清除 liveEditProgress。
    const completed = applySessionFrame(progressed, {
      sessionId: 'sess-1',
      seq: '11',
      timestampUnixMs: '1700000004200',
      turnId: 'turn-1',
      event: 'toolCallCompleted',
      toolCallCompleted: {
        toolCallId: 'tc-write-1',
        toolName: 'write_file',
        output: 'written',
        isError: false,
        durationMs: '3200',
        subagentId: '',
        linkedSubagentId: '',
        toolMeta: null,
      },
    });
    const doneItem = completed.activeTurn?.items[0] as ToolCallTimelineItem;
    expect(doneItem.status).toBe('completed');
    expect(doneItem.liveEditProgress).toBeUndefined();
    expect(doneItem.durationMs).toBe(3200);
  });

  it('normalizes snake_case and camelCase CallbackFrame payloads from Connect streams', () => {
    const frame = normalizeCallbackFrame({
      callback_id: '7',
      timestamp_unix_ms: '1700000002000',
      session_id: 'sess-web',
      turn_id: 'turn-web',
      topic: 'CALLBACK_TOPIC_TOOL_EDIT_PROGRESS',
      tool_edit_progress: {
        tool_call_id: 'tc-2',
        tool_name: 'edit_file',
        target_path: 'README.md',
        added_lines: 12,
        removed_lines: 4,
        streamed_bytes: '512',
        elapsed_ms: '680',
        preview_snippet: 'line A\nline B',
        preview_truncated: true,
      },
    });

    expect(frame.payload).toBe('toolEditProgress');
    expect(frame.sessionId).toBe('sess-web');
    expect(frame.toolEditProgress?.toolCallId).toBe('tc-2');
    expect(frame.toolEditProgress?.addedLines).toBe(12);
    expect(frame.toolEditProgress?.removedLines).toBe(4);
    expect(frame.toolEditProgress?.previewTruncated).toBe(true);
  });

  it('参数尚未收全时只采用已完整到达的文件路径或补丁头', () => {
    expect(classifyActivityStep('write_file', '{"path":"src/live.ts","content":"pending', '').filePath).toBe('src/live.ts');
    expect(classifyActivityStep('write_file', '{"path":"src/not-finished', '').filePath).toBeUndefined();
    expect(classifyActivityStep('apply_patch', '{"patch":"*** Begin Patch\\n*** Update File: src/app.ts\\n@@', '').filePath).toBe('src/app.ts');
    expect(classifyActivityStep('write_file', '{"content":"example: \\"path\\":\\"bad.ts\\"', '').filePath).toBeUndefined();
  });

  it('编辑过程中只更新增删计数，即使收到流式片段或已有展开状态也不展示内联预览', () => {
    const runningTool: ToolCallTimelineItem = {
      id: 'tool-tc-ui',
      kind: 'tool_call',
      turnId: 'turn-ui',
      toolCallId: 'tc-ui',
      toolName: 'write_file',
      inputJson: '{"path":"docs/guide.md"}',
      output: '',
      isError: false,
      status: 'running',
      timestampUnixMs: 1700000001000,
      activity: {
        verb: 'edit',
        verbLabel: { active: '编辑中', done: '已编辑' },
        target: 'docs/guide.md',
        filePath: 'docs/guide.md',
      },
      diffStats: { added: 36, removed: 2 },
      liveEditProgress: {
        targetPath: 'docs/guide.md',
        addedLines: 36,
        removedLines: 2,
        streamedBytes: 1024,
        elapsedMs: 950,
        previewSnippet: '## Heading\nStreaming line 1\nStreaming line 2',
        previewTruncated: false,
      },
    };

    const htmlRunning = renderToStaticMarkup(
      <TimelineStep
        step={{ kind: 'tool_call', item: {
          ...runningTool,
          inputJson: '{}',
          activity: { ...runningTool.activity, filePath: undefined, target: '' },
        } }}
        showConnector={false}
        enterDelayMs={null}
      />,
    );
    expect(htmlRunning).toContain('<bdi dir="ltr">docs/guide.md</bdi>');
    expect(htmlRunning).toMatch(/data-slot="live-file-target"[^>]*flex-1/);
    expect(htmlRunning).toMatch(/data-slot="timeline-step-path"[^>]*flex-1/);
    expect(htmlRunning).toContain('data-slot="timeline-step-diff"');
    expect(htmlRunning).toContain('+36');
    expect(htmlRunning).toContain('data-step-expandable="false"');
    expect(htmlRunning).not.toContain('data-slot="timeline-live-edit-preview"');
    expect(htmlRunning).not.toContain('Streaming line 2');
    expect(htmlRunning).not.toContain('data-slot="timeline-live-preview-toggle"');

    // 旧的展开状态也不应让流式预览重新出现。
    const htmlCollapsed = renderToStaticMarkup(
      <TimelineStep
        step={{ kind: 'tool_call', item: runningTool }}
        expandedDetails={new Set([`details:${runningTool.id}`])}
        showConnector={false}
        enterDelayMs={null}
      />,
    );
    expect(htmlCollapsed).not.toContain('data-slot="timeline-live-edit-preview"');
    expect(htmlCollapsed).not.toContain('展开预览');

    // 完成后仍可查看差异。
    const doneTool: ToolCallTimelineItem = {
      ...runningTool,
      status: 'completed',
      durationMs: 2400,
      liveEditProgress: undefined,
    };
    const htmlDone = renderToStaticMarkup(
      <TimelineStep
        step={{ kind: 'tool_call', item: doneTool }}
        showConnector={false}
        enterDelayMs={null}
      />,
    );
    expect(htmlDone).not.toContain('data-slot="timeline-live-edit-preview"');
    expect(htmlDone).not.toContain('data-slot="timeline-live-preview-toggle"');
    expect(htmlDone).toContain('data-slot="timeline-step-diff"');
  });

  it.each([
    ['bash', 'exec', true],
    ['call_mcp_tool', 'tool', true],
    ['mcp__server__search', 'search', true],
    ['mcp__server__read_file', 'read', true],
    ['grep', 'search', false],
    ['other_tool', 'tool', false],
  ] as const)('执行中 %s 的展开入口受工具类型限制，完成后恢复普通详情', (toolName, verb, expandable) => {
    const item: ToolCallTimelineItem = {
      id: 'step', kind: 'tool_call', turnId: 'turn', toolCallId: 'call', toolName,
      inputJson: '{"value":"test"}', output: 'result', isError: false, status: 'running', timestampUnixMs: 1,
      activity: { verb, verbLabel: { active: '执行中', done: '已执行' }, target: 'test' },
    };
    const render = (tool: ToolCallTimelineItem) => renderToStaticMarkup(
      <TimelineStep step={{ kind: 'tool_call', item: tool }} showConnector={false} enterDelayMs={null} />,
    );
    const html = render(item);
    expect(html.includes('data-slot="tool-detail-collapse"')).toBe(expandable);
    expect(html.includes('aria-expanded="false"')).toBe(expandable);
    if (!expandable) expect(render({ ...item, status: 'completed' })).toContain('data-slot="tool-detail-collapse"');
  });
});
