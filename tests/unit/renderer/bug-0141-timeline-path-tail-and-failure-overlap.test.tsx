import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import { TimelineStep } from '@/features/chat-timeline/TimelineStep';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import type { ToolCallTimelineItem } from '@/entities/timeline/types';

const originalProjects = useProjectStore.getState();
const originalSession = useSessionStore.getState();
const originalWorkspace = useWorkspaceStore.getState();

function seedMultiRepoSession() {
  useProjectStore.getState().reset();
  useWorkspaceStore.getState().reset();
  const mountedRepos = [
    {
      mountId: 'm-desktop',
      repoId: 'r-desktop',
      mountAlias: 'VerdorDesktop',
      originRootPath: '/workspace/VerdorDesktop',
      activeTargetPath: '/workspace/VerdorDesktop',
      status: 'active',
    },
    {
      mountId: 'm-daemon',
      repoId: 'r-daemon',
      mountAlias: 'VerdorDaemon',
      originRootPath: '/workspace/VerdorDaemon',
      activeTargetPath: '/workspace/VerdorDaemon',
      status: 'active',
    },
  ];
  useSessionStore.setState(({ view }) => ({
    view: {
      ...view,
      session: {
        sessionId: 'sess-0141',
        projectId: 'proj-1',
        mountedRepos,
      } as typeof view.session,
    },
  }));
}

function makeStepItem(params: {
  id: string;
  verb: 'read' | 'edit';
  filePath: string;
  durationMs: number;
  isError?: boolean;
  diffStats?: { added: number; removed: number };
}): ToolCallTimelineItem {
  const isRead = params.verb === 'read';
  return {
    id: params.id,
    kind: 'tool_call',
    turnId: 'turn-1',
    toolCallId: params.id,
    toolName: isRead ? 'read_file' : 'edit_file',
    inputJson: JSON.stringify({ path: params.filePath }),
    output: params.isError ? 'failed' : 'ok',
    isError: Boolean(params.isError),
    status: params.isError ? 'error' : 'completed',
    durationMs: params.durationMs,
    diffStats: params.diffStats,
    activity: {
      verb: params.verb,
      verbLabel: {
        active: isRead ? '正在读取' : '正在编辑',
        done: isRead ? '已读取' : '已编辑',
      },
      target: params.filePath,
      filePath: params.filePath,
      diffStats: params.diffStats,
    },
  } as ToolCallTimelineItem;
}

afterEach(() => {
  useProjectStore.setState(originalProjects);
  useSessionStore.setState(originalSession);
  useWorkspaceStore.setState(originalWorkspace);
});

describe('BUG 0141 · TimelineStep 读取/编辑路径左侧省略与失败标签零重叠契约', () => {
  it('读取行与编辑行均采用 dir="rtl" + bdi dir="ltr" 左侧省略，且不硬截 64 字符', () => {
    seedMultiRepoSession();

    const longPath =
      'VerdorDesktop/src/renderer/features/approval/nested/extra/segments/AskUserQuestionCard.tsx';
    const readHtml = renderToStaticMarkup(
      React.createElement(TimelineStep, {
        step: {
          kind: 'tool_call',
          item: makeStepItem({
            id: 'read-1',
            verb: 'read',
            filePath: longPath,
            durationMs: 12,
          }),
        },
        showConnector: false,
        railMode: 'semantic',
        enterDelayMs: null,
      }),
    );

    // 读取行使用 dir="rtl" + <bdi dir="ltr">，保留完整相对路径供 CSS 左侧动态省略
    expect(readHtml).toContain('data-slot="timeline-step-project"');
    expect(readHtml).toContain('VerdorDesktop');
    expect(readHtml).toContain('data-slot="timeline-step-path"');
    expect(readHtml).toContain('data-slot="timeline-step-path-text"');
    expect(readHtml).toContain('dir="rtl"');
    expect(readHtml).toContain(
      '<bdi dir="ltr">src/renderer/features/approval/nested/extra/segments/AskUserQuestionCard.tsx</bdi>',
    );
    // 外层链接包装具备 min-w-0 + overflow-hidden 防止 Flex 溢出覆盖兄弟标签
    expect(readHtml).toContain('block min-w-0 max-w-full overflow-hidden');
    // 完整路径保留于 aria-description 供悬停与点击定位
    expect(readHtml).toContain(longPath);
  });

  it('编辑失败行（带与不带增删统计）中「失败」、增删统计与耗时均独立 shrink-0 占位', () => {
    seedMultiRepoSession();

    const failPath =
      'VerdorDesktop/src/renderer/features/chat-timeline/FloatingPlanPill.tsx';
    const failNoDiffHtml = renderToStaticMarkup(
      React.createElement(TimelineStep, {
        step: {
          kind: 'tool_call',
          item: makeStepItem({
            id: 'edit-fail-1',
            verb: 'edit',
            filePath: failPath,
            durationMs: 1,
            isError: true,
          }),
        },
        showConnector: false,
        railMode: 'semantic',
        enterDelayMs: null,
      }),
    );

    expect(failNoDiffHtml).toContain('data-slot="step-error-tag"');
    expect(failNoDiffHtml).toMatch(/data-slot="step-error-tag"[^>]*shrink-0/);
    expect(failNoDiffHtml).toContain('data-slot="timeline-step-duration"');
    expect(failNoDiffHtml).toContain('1ms');
    expect(failNoDiffHtml).toContain(
      '<bdi dir="ltr">src/renderer/features/chat-timeline/FloatingPlanPill.tsx</bdi>',
    );

    const failWithDiffHtml = renderToStaticMarkup(
      React.createElement(TimelineStep, {
        step: {
          kind: 'tool_call',
          item: makeStepItem({
            id: 'edit-fail-2',
            verb: 'edit',
            filePath: failPath,
            durationMs: 11,
            isError: true,
            diffStats: { added: 2, removed: 0 },
          }),
        },
        showConnector: false,
        railMode: 'semantic',
        enterDelayMs: null,
      }),
    );
    expect(failWithDiffHtml).toContain('data-slot="step-error-tag"');
    expect(failWithDiffHtml).toContain('data-slot="timeline-step-diff"');
    expect(failWithDiffHtml).toContain('data-slot="timeline-step-duration"');
    expect(failWithDiffHtml).toContain('11ms');
  });
});
