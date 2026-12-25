import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { normalizeBackgroundTaskSummary } from '@shared/types/index';
import { selectLiveOverviewSnapshot, type LiveBoardStatusItem } from '@/entities/live-overview';
import { createEmptySessionViewState } from '@/entities/timeline/types';
import { AgentsCard } from '@/features/right-side/board/AgentsCard';
import { DeliverablesCard } from '@/features/right-side/board/DeliverablesCard';
import { PluginStatusCard } from '@/features/right-side/board/PluginStatusCard';
import { TerminalsCard } from '@/features/right-side/board/TerminalsCard';

const input = { view: createEmptySessionViewState(), now: 60000, workspaceRoot: '/repo' };

describe('看板活动分组', () => {
  it('不挂载空分组', () => {
    expect(renderToStaticMarkup(<>
      <AgentsCard agents={selectLiveOverviewSnapshot(input).agentsAndWatchers} />
      <TerminalsCard terminals={[]} paneIdx={0} />
      <PluginStatusCard items={[]} workspaceRoot="/repo" />
      <DeliverablesCard items={[]} paneIdx={0} />
    </>)).toBe('');
  });

  it('只有历史记录时保留智能体分组，默认折叠且不显示运行徽标', () => {
    const { agentsAndWatchers } = selectLiveOverviewSnapshot({
      ...input, watchers: [{ id: 'old', label: '历史监听', active: false }],
    });
    expect(agentsAndWatchers.totalCount).toBe(1);
    const html = renderToStaticMarkup(<AgentsCard agents={agentsAndWatchers} />);
    expect(html).toContain('data-slot="board-completed"');
    expect(html).not.toContain('历史监听');
    expect(html).not.toContain('个运行中');
  });

  it('覆盖态显示所有在线监听，已停止行默认不挂载', () => {
    const watchers = Array.from({ length: 7 }, (_, i) => ({ id: String(i), label: `监听${i}`, active: i !== 0 }));
    const html = renderToStaticMarkup(<AgentsCard overlay agents={{ subAgents: [], watchers, totalCount: 7, hasLiveOrApproval: true }} />);
    expect(html).toContain('监听6');
    expect(html).not.toContain('监听0');
    expect(html).toContain('data-slot="board-completed"');
    expect(html).not.toContain('data-session-id=');
  });

  it('保留同工作区历史终端，冻结耗时并移除旧端口', () => {
    const task = normalizeBackgroundTaskSummary({
      taskId: 'dev', title: '启动预览', command: 'vite --port 5173', scope: 'TASK_SCOPE_WORKSPACE',
      status: 'TASK_STATUS_RUNNING', workspaceRoot: '/repo', sessionId: '', kind: '', cols: 80, rows: 24,
      createdUnixMs: '1000', updatedUnixMs: '4000', exitCode: 0, viewportOwnerClientId: '',
    });
    const { terminals } = selectLiveOverviewSnapshot({ ...input, tasks: [task,
      { ...task, taskId: 'old', title: '旧任务', status: 'TASK_STATUS_EXITED' },
      { ...task, taskId: 'other', workspaceRoot: '/elsewhere' },
    ] });
    expect(terminals).toHaveLength(2);
    expect(terminals[1]).toMatchObject({ running: false, uptimeLabel: '3s', previewUrl: undefined, outcome: 'done' });
    const html = renderToStaticMarkup(<TerminalsCard overlay terminals={terminals} paneIdx={1} />);
    expect(html).toContain(':5173');
    expect(html).toContain('停止 启动预览');
    expect(html).not.toContain('旧任务');
    expect(html).toContain('aria-expanded="false"');
  });

  it('状态默认三条，可调整上限，历史项不占在线名额', () => {
    const items: LiveBoardStatusItem[] = Array.from({ length: 6 }, (_, i) => ({
      pluginId: 'review', id: String(i), label: `审查${i}`, detail: '', actionId: '',
      tone: 'default', value: i ? '进行中' : '已合并', actionUrl: i === 1 ? 'https://example.org/1' : undefined,
    }));
    const render = (statusLimit?: number) => renderToStaticMarkup(<PluginStatusCard items={items} workspaceRoot="/repo" statusLimit={statusLimit} />);
    const html = render();
    expect(html).not.toContain('审查0');
    expect(html).toContain('https://example.org/1');
    expect(html).toContain('审查3');
    expect(html).not.toContain('审查4');
    expect(render(5)).toContain('审查5');
  });

  it('正式 Artifact 产物展示类型、版本与未读标记，纯创建产物不暴露无效文件引用按钮', () => {
    const formalHtml = renderToStaticMarkup(<DeliverablesCard paneIdx={0} items={[{
      id: 'art_1',
      artifactId: 'art_1',
      typeName: 'document',
      version: 2,
      seenVersion: 1,
      kind: 'markdown_doc',
      relativePath: '',
      title: '架构评审报告',
      createdAtLabel: '2026-12-25',
      sizeLabel: '',
    }, {
      id: 'art_2',
      artifactId: 'art_2',
      typeName: 'web',
      version: 1,
      seenVersion: 1,
      kind: 'html_prototype',
      relativePath: 'design/demo.html',
      title: '演示原型',
      createdAtLabel: '2026-12-25',
      sizeLabel: '',
    }]} />);
    expect(formalHtml).toContain('data-slot="board-deliverable-artifact"');
    expect(formalHtml).toContain('data-artifact-id="art_1"');
    expect(formalHtml).toContain('data-slot="board-deliverable-unread-dot"');
    expect(formalHtml).toContain('架构评审报告');
    expect(formalHtml).toContain('文档');
    expect(formalHtml).toContain('v2');
    expect(formalHtml).not.toContain('引用 架构评审报告');
    expect(formalHtml).toContain('data-artifact-id="art_2"');
    expect(formalHtml).toContain('网页 · design/demo.html');
    expect(formalHtml).toContain('引用 演示原型');
  });

  it('兼容旧式文件交付条目保留预览入口和独立引用操作', () => {
    const html = renderToStaticMarkup(<DeliverablesCard paneIdx={0} items={[{
      id: 'doc', kind: 'markdown_doc', relativePath: 'docs/report.md', title: '报告', createdAtLabel: '', sizeLabel: '',
    }]} />);
    expect(html).toContain('docs/report.md');
    expect(html).toContain('引用 报告');
  });
});
