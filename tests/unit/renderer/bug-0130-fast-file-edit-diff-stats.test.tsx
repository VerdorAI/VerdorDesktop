import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SessionServerFrame__Output } from '@shared/types/index';
import {
  applySessionFrame,
  classifyActivityStep,
  createEmptySessionViewState,
  hydrateSessionSnapshot,
  parseDiffStats,
  type TimelineItem,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { TimelineStep } from '@/features/chat-timeline/TimelineStep';

function makeFrame(
  seq: number,
  turnId: string,
  event: Partial<SessionServerFrame__Output>,
): SessionServerFrame__Output {
  return {
    sessionId: 'sess-0130',
    seq: String(seq),
    turnId,
    timestampUnixMs: String(1_700_000_000_000 + seq * 10),
    ...event,
  } as SessionServerFrame__Output;
}

describe('BUG 0130 · 快速完成的文件编辑步骤稳定显示 +xxx -yyy 变更行统计', () => {
  it('parseDiffStats 完整兼容 Antigravity Edits 数组与多驱动大小写变体及 apply_patch 新建/删除标记', () => {
    // 1. Antigravity edit_file 多段 Edits（PascalCase）
    expect(
      parseDiffStats(
        JSON.stringify({
          Path: '/repo/src/app.ts',
          Edits: [
            { Target: 'const a = 1;', Replacement: 'const a = 2;\nconst b = 3;' },
            { Target: 'oldLine1\noldLine2', Replacement: 'newLine1' },
          ],
        }),
        '',
      ),
    ).toEqual({ added: 3, removed: 3 });

    // 2. camelCase / snake_case 单段替换（oldString/newString、old_str/new_str、oldContent/newContent、search/replace）
    expect(
      parseDiffStats(JSON.stringify({ file_path: 'a.ts', oldString: 'x', newString: 'y\nz' }), ''),
    ).toEqual({ added: 2, removed: 1 });
    expect(
      parseDiffStats(JSON.stringify({ path: 'a.ts', old_str: 'a\nb', new_str: '' }), ''),
    ).toEqual({ added: 0, removed: 2 });
    expect(
      parseDiffStats(JSON.stringify({ path: 'a.ts', oldContent: 'foo', newContent: 'bar' }), ''),
    ).toEqual({ added: 1, removed: 1 });
    expect(
      parseDiffStats(JSON.stringify({ path: 'a.ts', search: 'k1', replace: 'k2\nk3' }), ''),
    ).toEqual({ added: 2, removed: 1 });

    // 3. replacement_chunks 与 changes 多段数组
    expect(
      parseDiffStats(
        JSON.stringify({
          path: 'b.ts',
          replacement_chunks: [{ targetContent: 'a', replacementContent: 'b\nc' }],
        }),
        '',
      ),
    ).toEqual({ added: 2, removed: 1 });
    expect(
      parseDiffStats(
        JSON.stringify({
          path: 'c.ts',
          changes: [{ oldText: '1\n2', newText: '1\n3\n4' }],
        }),
        '',
      ),
    ).toEqual({ added: 2, removed: 1 });

    // 4. 整文件写盘 text / CodeContent
    expect(parseDiffStats(JSON.stringify({ path: 'd.ts', text: 'line1\nline2\nline3\n' }), '')).toEqual({
      added: 3,
      removed: 0,
    });

    // 5. apply_patch Add File / Delete File
    expect(
      parseDiffStats(
        JSON.stringify({
          input: '*** Begin Patch\n*** Add File: src/new.ts\n+export const x = 1;\n+export const y = 2;\n*** End Patch',
        }),
        '',
      ),
    ).toEqual({ added: 2, removed: 0 });
  });

  it('无 ToolEditProgressCallback 的快速编辑（<300ms）实时完成态、晚到富化态与历史回放态均正确展示 +xxx -yyy', () => {
    const richInput = JSON.stringify({
      Path: '/repo/src/demo.ts',
      Edits: [{ Target: 'const v = 1;', Replacement: 'const v = 2;\nconst w = 3;' }],
    });

    // 场景 A：标准快速完成（Start {} -> path stub -> rich input -> Completed，无任何回调）
    let state = createEmptySessionViewState();
    state = applySessionFrame(
      state,
      makeFrame(1, 'turn-1', {
        event: 'toolCallStarted',
        toolCallStarted: { toolCallId: 'tc-fast', toolName: 'edit_file', inputJson: '{}' } as never,
      }),
    );
    state = applySessionFrame(
      state,
      makeFrame(2, 'turn-1', {
        event: 'toolCallStarted',
        toolCallStarted: {
          toolCallId: 'tc-fast',
          toolName: 'edit_file',
          inputJson: '{"path":"/repo/src/demo.ts"}',
        } as never,
      }),
    );
    state = applySessionFrame(
      state,
      makeFrame(3, 'turn-1', {
        event: 'toolCallStarted',
        toolCallStarted: {
          toolCallId: 'tc-fast',
          toolName: 'edit_file',
          inputJson: richInput,
        } as never,
      }),
    );
    // 即使后面误到同路径占位，也绝不覆写完整载荷
    state = applySessionFrame(
      state,
      makeFrame(4, 'turn-1', {
        event: 'toolCallStarted',
        toolCallStarted: {
          toolCallId: 'tc-fast',
          toolName: 'edit_file',
          inputJson: '{"path":"/repo/src/demo.ts"}',
        } as never,
      }),
    );
    state = applySessionFrame(
      state,
      makeFrame(5, 'turn-1', {
        event: 'toolCallCompleted',
        toolCallCompleted: {
          toolCallId: 'tc-fast',
          toolName: 'edit_file',
          output: 'Applied 1 edit',
          isError: false,
          durationMs: '42',
        } as never,
      }),
    );

    const completedTool = state.activeTurn?.items.find(
      (i: TimelineItem): i is ToolCallTimelineItem =>
        i.kind === 'tool_call' && i.toolCallId === 'tc-fast',
    );
    expect(completedTool?.status).toBe('completed');
    expect(completedTool?.diffStats).toEqual({ added: 2, removed: 1 });

    // 渲染 TimelineStep 必须直接出现 +2 / -1 变更行统计
    const html = renderToStaticMarkup(
      <TimelineStep
        step={{ kind: 'tool_call', item: completedTool! }}
        railMode="semantic"
        showConnector={false}
        enterDelayMs={null}
      />,
    );
    expect(html).toContain('data-slot="timeline-step-diff"');
    expect(html).toContain('+2');
    expect(html).toContain('-1');

    // 场景 B：toolCallCompleted 先于完整入参富化帧到达 -> 晚到富化帧保持 completed 且补出 diffStats
    let lateState = createEmptySessionViewState();
    lateState = applySessionFrame(
      lateState,
      makeFrame(1, 'turn-2', {
        event: 'toolCallStarted',
        toolCallStarted: {
          toolCallId: 'tc-late',
          toolName: 'edit_file',
          inputJson: '{"path":"/repo/src/demo.ts"}',
        } as never,
      }),
    );
    lateState = applySessionFrame(
      lateState,
      makeFrame(2, 'turn-2', {
        event: 'toolCallCompleted',
        toolCallCompleted: {
          toolCallId: 'tc-late',
          toolName: 'edit_file',
          output: 'Applied 1 edit',
          isError: false,
          durationMs: '18',
        } as never,
      }),
    );
    lateState = applySessionFrame(
      lateState,
      makeFrame(3, 'turn-2', {
        event: 'toolCallStarted',
        toolCallStarted: {
          toolCallId: 'tc-late',
          toolName: 'edit_file',
          inputJson: richInput,
        } as never,
      }),
    );
    const lateTool = lateState.activeTurn?.items.find(
      (i: TimelineItem): i is ToolCallTimelineItem =>
        i.kind === 'tool_call' && i.toolCallId === 'tc-late',
    );
    expect(lateTool?.status).toBe('completed');
    expect(lateTool?.durationMs).toBe(18);
    expect(lateTool?.diffStats).toEqual({ added: 2, removed: 1 });

    // 场景 C：SQLite 历史回放水合（hydrateSessionSnapshot）同样稳定保留 +2 -1
    const hydrated = hydrateSessionSnapshot({
      session: { sessionId: 'sess-0130', title: 'test', harnessKind: 'HARNESS_KIND_ANTIGRAVITY' },
      messages: [
        {
          messageId: 'm-1',
          turnId: 'turn-hist',
          role: 'MESSAGE_ROLE_ASSISTANT',
          createdUnixMs: '1700000000000',
          blocks: [
            {
              block: 'toolUse',
              toolUse: {
                toolCallId: 'tc-hist',
                toolName: 'edit_file',
                inputJson: richInput,
              },
            },
            {
              block: 'toolResult',
              toolResult: {
                toolCallId: 'tc-hist',
                toolName: 'edit_file',
                output: 'Applied 1 edit',
                isError: false,
              },
            },
          ],
        },
      ],
      pendingApprovals: [],
      latestSeq: '10',
      hasMoreMessages: false,
      composerDraft: null,
    } as never);
    const histTool = hydrated.committedTurns[0]?.items.find(
      (i: TimelineItem): i is ToolCallTimelineItem =>
        i.kind === 'tool_call' && i.toolCallId === 'tc-hist',
    );
    expect(histTool?.diffStats).toEqual({ added: 2, removed: 1 });
    expect(classifyActivityStep('edit_file', richInput, '').diffStats).toEqual({
      added: 2,
      removed: 1,
    });
  });
});
