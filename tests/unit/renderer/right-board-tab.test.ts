import { describe, expect, it } from 'vitest';
import { extractPreviewPortFromCommand, selectLiveOverviewSnapshot } from '@/entities/live-overview';
import { classifyActivityStep } from '@/entities/timeline/classifier';
import { createEmptySessionViewState, type ToolCallTimelineItem } from '@/entities/timeline/types';
import { resolveBoardLayout } from '@/features/right-side/board/boardPlacement';
import { usePluginStore } from '@/stores/plugin.store';
import type { PluginBoardStatusItemDto } from '@shared/types/plugin';

function completedTool(toolName: string, args: object, isError = false): ToolCallTimelineItem {
  const inputJson = JSON.stringify(args);
  return {
    id: `${toolName}-${inputJson}`, kind: 'tool_call', turnId: 'turn-17', toolCallId: inputJson,
    toolName, inputJson, output: '', isError, status: 'completed',
    timestampUnixMs: 1_765_000_000_000,
    activity: classifyActivityStep(toolName, inputJson, ''),
  };
}

describe('实况看板聚合与布局', () => {
  it('只收录成功写入的交付文件，排除源码、Diff 和只读访问', () => {
    const view = createEmptySessionViewState();
    const snapshot = selectLiveOverviewSnapshot({
      view: {
        ...view,
        items: [
          completedTool('edit_file', { path: 'src/renderer.ts' }),
          completedTool('edit_file', { path: 'daemon.go' }),
          completedTool('exec', { command: 'git diff -- demo.html' }),
          completedTool('read_file', { path: 'existing.md' }),
          completedTool('write_file', { path: 'missing.png' }, true),
          completedTool('write_file', { path: 'review/design.html' }),
          completedTool('edit_file', { path: 'review/notes.md' }),
          completedTool('create_file', { path: 'review/diagram.png' }),
          completedTool('write_file', { path: 'release.tar.gz' }),
          completedTool('apply_patch', {
            patch: '*** Begin Patch\n*** Add File: review/patch.md\n+Notes\n*** Add File: review/patch.py\n+pass\n*** End Patch',
          }),
        ],
      },
      now: 1_765_000_025_000,
    });
    expect(snapshot.deliverables.map(({ relativePath, kind }) => [relativePath, kind])).toEqual([
      ['review/patch.md', 'markdown_doc'],
      ['release.tar.gz', 'bundle'],
      ['review/diagram.png', 'image'],
      ['review/notes.md', 'markdown_doc'],
      ['review/design.html', 'html_prototype'],
    ]);
  });

  it.each([
    ['pnpm exec vite --host 127.0.0.1 --port 5173', '5173'],
    ['PORT=8080 pnpm dev', '8080'],
    ['vite preview', '4173'],
    ['next dev', '3000'],
    ['Serving at http://[::1]:4280/path', '4280'],
    ['vite --port 99999', undefined],
    ['vitest run tests/unit', undefined],
  ])('从 %s 提取预览端口 %s', (command, port) => {
    expect(extractPreviewPortFromCommand(command)).toBe(port);
  });

  it.each([
    ['embedded', 1200, true, 'embedded'],
    ['floating', 960, true, 'column'],
    ['floating', 959, true, 'overlay'],
    ['floating', 640, false, 'embedded'],
  ] as const)('根据 %s、%s 像素及窗口条件选择布局', (placement, width, desktop, expected) => {
    expect(resolveBoardLayout(placement, width, desktop)).toBe(expected);
  });

  it('保留插件来源、GitHub 状态和语义色调，未贡献状态时返回空集合', () => {
    const state = usePluginStore.getState();
    const githubCheck: PluginBoardStatusItemDto = {
      id: 'ci-23', pluginId: 'github', label: 'CI 检查', value: '等待审核',
      tone: 'amber', detail: 'PR #23', actionId: 'check-detail',
    };
    const input = { view: createEmptySessionViewState(), now: 1_765_000_025_000 };
    try {
      usePluginStore.setState({ boardStatusItems: [githubCheck] });
      expect(selectLiveOverviewSnapshot({
        ...input, boardStatusItems: usePluginStore.getState().boardStatusItems,
      }).pluginStatuses).toEqual([githubCheck]);
      expect(selectLiveOverviewSnapshot(input).pluginStatuses).toEqual([]);
    } finally {
      usePluginStore.setState({ boardStatusItems: state.boardStatusItems });
    }
  });

  it('异步子代理在派发工具返回后仍处于运行态，收到等待结果才结束', () => {
    const agent = {
      ...completedTool('collaboration.spawn_agent', { role: '审阅' }),
      output: '{"agent_id":"review-worker"}',
    };
    const wait = {
      ...completedTool('collaboration.wait_agent', { target: 'review-worker' }),
      output: '{"status":{"review-worker":{"completed":"已检查"}}}',
    };
    const view = createEmptySessionViewState();
    const snapshot = (items: ToolCallTimelineItem[]) => selectLiveOverviewSnapshot({
      view: { ...view, items }, now: 1_765_000_025_000,
    }).agentsAndWatchers;
    expect(snapshot([agent])).toMatchObject({
      totalCount: 1, hasLiveOrApproval: true, subAgents: [{ role: '审阅', status: 'running' }],
    });
    expect(snapshot([agent, wait])).toMatchObject({
      totalCount: 1, hasLiveOrApproval: false, subAgents: [{ role: '审阅', status: 'done' }],
    });
  });

  it('工具审批和守望运行态共同决定智能体自动展开与条目计数', () => {
    const agent = completedTool('spawn_agent', { role: 'reviewer' });
    const watch = completedTool('watch_files', { path: 'dist' });
    const view = {
      ...createEmptySessionViewState(),
      items: [agent, { ...watch, status: 'running' as const }],
      pendingApprovals: [{
        approvalId: 'approval-29', sessionId: 'session-19', turnId: agent.turnId,
        toolCallId: agent.toolCallId, toolName: agent.toolName, inputJson: agent.inputJson,
        reason: '运行子代理', supportsRewrite: false, createdUnixMs: '1765000000000',
        originSessionId: '', syncProjectIds: [], expandsParentScope: false,
        interactionKind: '', options: [], placeholder: '', prefill: '',
      }],
    };
    const snapshot = selectLiveOverviewSnapshot({ view, now: 1_765_000_025_000 });
    expect(snapshot.agentsAndWatchers).toMatchObject({
      totalCount: 2, hasLiveOrApproval: true,
      subAgents: [{ status: 'approval' }], watchers: [{ active: true }],
    });
  });
});
