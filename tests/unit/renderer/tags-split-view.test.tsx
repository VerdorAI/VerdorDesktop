/**
 * `[Test]` 全套 Lucide 图标动态目录、同屏双栏「标签管理」视图与批量标签 Store 回归单测（`design/0082`、`plan/0086`）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import type { VerdorClient } from '@shared/contracts/desktop-api';
import type {
  ProjectSummary__Output,
  RegisteredRepo__Output,
  SessionSummary__Output,
  SessionTagDefinition__Output,
} from '@shared/types/index';
import { LucideIconPicker } from '@/components/ui/lucide-icon-picker';
import {
  DEFAULT_TAG_ICON,
  filterLucideIconNames,
  loadAllLucideIconNames,
  loadLucideIcon,
  normalizeTagIconName,
} from '@/components/ui/tag-registry';
import { TagsSplitView } from '@/features/projects/TagsSplitView';
import {
  TAG_SELECTION_ALL,
  TAG_SELECTION_UNTAGGED,
  classifyBatchDeleteSessions,
  filterGlobalTags,
  filterReposForTag,
  filterSessionsForTagSelection,
} from '@/features/projects/tagViewHelpers';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

const TAG_BUG: SessionTagDefinition__Output = {
  tagId: 'tag-bug',
  name: '紧急排查',
  icon: 'bug',
  colorToken: 'vermilion',
  createdUnixMs: '1000',
  updatedUnixMs: '2000',
  sessionCount: 2,
  repoCount: 1,
};

const TAG_ORBIT: SessionTagDefinition__Output = {
  tagId: 'tag-orbit',
  name: '架构重构',
  icon: 'orbit',
  colorToken: 'bamboo',
  createdUnixMs: '1100',
  updatedUnixMs: '2100',
  sessionCount: 1,
  repoCount: 1,
};

function makeSession(overrides: Partial<SessionSummary__Output> = {}): SessionSummary__Output {
  return {
    sessionId: 'sess-1', title: '排查桌面端连接中断', workspaceRoot: '', effectiveCwd: '',
    worktreePath: '', worktreeBranch: '', harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
    harnessCapabilities: null, externalSessionId: '', instructionMeta: null, latestSeq: '12',
    activeTurnId: '', turnStatus: 'TURN_STATUS_COMPLETED', createdUnixMs: '1765000000000',
    updatedUnixMs: '1765000000000', modelProvider: 'anthropic', modelId: 'claude-sonnet-4-6',
    undoCount: 0, redoCount: 0, projectId: '', projectHash: '', mountedRepos: [],
    parentSessionId: '', subsessionDepth: 0, subsessionState: '', spawnPurpose: '',
    configOptions: [], tags: [], lastReadSeq: '12', pendingContextDeltaCount: 0, pinned: false,
    archivedUnixMs: '0', hasArchiveSnapshot: false,
    archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED', forkedFromSessionId: '',
    providerId: '', controlMode: 'SESSION_CONTROL_MODE_UNSPECIFIED', spawnedBySessionId: '',
    controlUpdatedUnixMs: '0', activeSegmentId: '0', segmentCount: 0, pendingContinuationId: '',
    continuationState: 'CONTINUATION_PHASE_UNSPECIFIED', accountId: 'default', accountLabel: '',
    workspaceId: '', waitingForDecision: false, foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED', editDiff: null, ...overrides,
  };
}

const SAMPLE_REPO: RegisteredRepo__Output = {
  repoId: 'repo-desktop',
  displayName: 'VerdorDesktop',
  originRootPath: '/Users/demo/VerdorAI/VerdorDesktop',
  description: '桌面客户端',
  tags: ['紧急排查'],
  tagRefs: [{ tagId: 'tag-bug', name: '紧急排查', icon: 'bug', colorToken: 'vermilion' }],
  revision: '2',
  createdUnixMs: '1000',
  updatedUnixMs: '2000',
};

beforeEach(() => {
  useSessionStore.getState().reset();
  useProjectStore.getState().reset();
  useUiStore.getState().reset();
});

afterEach(() => {
  vi.restoreAllMocks();
  resetVerdorClientForTests();
});

describe('全套 Lucide 图标动态注册与检索（design/0082）', () => {
  it('normalizeTagIconName 校验任意合法 Lucide kebab-case 并将非法输入兜底为 tag', () => {
    expect(normalizeTagIconName('Rocket')).toBe('rocket');
    expect(normalizeTagIconName('  git-pull-request  ')).toBe('git-pull-request');
    expect(normalizeTagIconName('orbit')).toBe('orbit');
    expect(normalizeTagIconName('')).toBe(DEFAULT_TAG_ICON);
    expect(normalizeTagIconName('../etc/passwd')).toBe(DEFAULT_TAG_ICON);
    expect(normalizeTagIconName('bad_icon_name')).toBe(DEFAULT_TAG_ICON);
    expect(normalizeTagIconName('a'.repeat(65))).toBe(DEFAULT_TAG_ICON);
  });

  it('可加载全套 2,000+ Lucide 图标目录并按需动态加载非 Tier 1 图标', async () => {
    const allNames = await loadAllLucideIconNames();
    expect(allNames.length).toBeGreaterThan(2000);
    expect(allNames).toContain('orbit');
    expect(allNames).toContain('swords');

    const orbitIcon = await loadLucideIcon('orbit');
    expect(orbitIcon).toBeTruthy();
    const missingIcon = await loadLucideIcon('definitely-not-a-lucide-icon-xyz');
    expect(missingIcon).toBeNull();

    const zhMatched = filterLucideIconNames(allNames, '火箭');
    expect(zhMatched[0]).toBe('rocket');
    const enMatched = filterLucideIconNames(allNames, 'orbit');
    expect(enMatched[0]).toBe('orbit');
  });

  it('LucideIconPicker 渲染搜索框、图标网格与分页展开控件', () => {
    const html = renderToStaticMarkup(
      React.createElement(LucideIconPicker, {
        value: 'orbit',
        onChange: () => {},
      }),
    );
    expect(html).toContain('data-slot="lucide-icon-picker"');
    expect(html).toContain('data-slot="lucide-icon-picker-search"');
    expect(html).toContain('data-slot="lucide-icon-picker-grid"');
    expect(html).toContain('orbit');
  });
});

describe('同屏双栏「标签管理」纯函数与纯净界面红线（design/0082）', () => {
  it('tagViewHelpers 按名称/6色过滤标签、按标签/未打标/状态筛选对话并对删对话风险分组', () => {
    expect(filterGlobalTags([TAG_BUG, TAG_ORBIT], '', 'bamboo').map((t) => t.tagId)).toEqual([
      'tag-orbit',
    ]);
    expect(filterGlobalTags([TAG_BUG, TAG_ORBIT], '排查', 'all').map((t) => t.tagId)).toEqual([
      'tag-bug',
    ]);

    const s1 = makeSession({
      sessionId: 's-running',
      turnStatus: 'TURN_STATUS_RUNNING',
      tags: [
        {
          tagId: 'tag-bug',
          name: '紧急排查',
          icon: 'bug',
          colorToken: 'vermilion',
          origin: 'TAG_ORIGIN_AI',
          taggedByModel: 'claude',
          reason: 'auto',
          createdUnixMs: '1000',
        },
      ],
    });
    const s2 = makeSession({
      sessionId: 's-untagged',
      title: '未分类需求讨论',
      projectId: 'proj-wt',
      tags: [],
    });
    const sArchived = makeSession({
      sessionId: 's-archived',
      archivedUnixMs: '1765000009999',
      tags: [],
    });

    expect(
      filterSessionsForTagSelection([s1, s2, sArchived], TAG_SELECTION_ALL, '', 'all', {}, {}).map(
        (s) => s.sessionId,
      ),
    ).toEqual(['s-running', 's-untagged']);
    expect(
      filterSessionsForTagSelection(
        [s1, s2, sArchived],
        TAG_SELECTION_UNTAGGED,
        '',
        'all',
        {},
        {},
      ).map((s) => s.sessionId),
    ).toEqual(['s-untagged']);
    expect(
      filterSessionsForTagSelection([s1, s2], 'tag-bug', '', 'running', {}, {}).map(
        (s) => s.sessionId,
      ),
    ).toEqual(['s-running']);

    expect(filterReposForTag([SAMPLE_REPO], 'tag-bug', [TAG_BUG], '').map((r) => r.repoId)).toEqual(
      ['repo-desktop'],
    );

    const projectsById: Record<string, ProjectSummary__Output> = {
      'proj-wt': {
        projectId: 'proj-wt',
        projectHash: 'abcd',
        displayName: '测试项目',
        layoutMode: 'single',
        projectionDir: '/tmp/p/abcd',
        mounts: [
          {
            mountId: 'm-1',
            repoId: 'repo-desktop',
            mountAlias: 'desktop',
            originRootPath: '/Users/demo/VerdorDesktop',
            activeTargetPath: '/Users/demo/VerdorDesktop-wt',
            activeWorktreeBranch: 'feat/tags',
            status: 'active',
            isWorktree: true,
            sortOrder: 0,
            mountKind: 'repo_link',
            remoteUrl: '',
            cloneRef: '',
            cloneDepth: 0,
            parentMountId: '',
            autoAttachNewWorktrees: false,
          },
        ],
        createdUnixMs: '1000',
        updatedUnixMs: '1000',
        archivedUnixMs: '0',
      },
    };
    const grouped = classifyBatchDeleteSessions([s1, s2], projectsById);
    expect(grouped.runningSessions.map((s) => s.sessionId)).toEqual(['s-running']);
    expect(grouped.worktreeSessions.map((s) => s.sessionId)).toEqual(['s-untagged']);
    expect(grouped.normalSessions).toHaveLength(0);
  });

  it('TagsSplitView 渲染同屏双栏、严禁出现 AI 自动标注/查看关联/碎分类噪音', () => {
    const taggedSession = makeSession({
      sessionId: 's-1',
      tags: [
        {
          tagId: 'tag-bug',
          name: '紧急排查',
          icon: 'bug',
          colorToken: 'vermilion',
          origin: 'TAG_ORIGIN_AI',
          taggedByModel: 'claude',
          reason: 'detected',
          createdUnixMs: '1000',
        },
      ],
    });
    useSessionStore.setState({
      tagDefinitions: [TAG_BUG, TAG_ORBIT],
      sessions: [taggedSession],
    });
    useProjectStore.setState({
      registeredRepos: [SAMPLE_REPO],
    });

    const html = renderToStaticMarkup(
      React.createElement(TagsSplitView, {
        sidebarOpen: true,
        isElectron: true,
        hasMacTrafficLights: false,
        isNarrowViewport: false,
        onExpandSidebar: () => {},
        selectedTagKey: 'tag-bug',
        activeTagTab: 'sessions',
        onSelectTagKey: () => {},
        onChangeTagTab: () => {},
        onOpenSession: () => {},
        onOpenRepoDetail: () => {},
        onNewChatWithTag: () => {},
      }),
    );

    expect(html).toContain('data-slot="tags-split-view"');
    expect(html).toContain('标签管理');
    expect(html).toContain('全部对话');
    expect(html).toContain('未打标');
    expect(html).toContain('紧急排查');
    expect(html).toContain('排查桌面端连接中断');
    // 严格回归用户反馈红线：零 AI 自动标注噪音、零冗余「查看关联」、零碎分类胶囊
    expect(html).not.toContain('AI 自动标注');
    expect(html).not.toContain('查看关联');
    expect(html).not.toContain('对话使用');
    expect(html).not.toContain('项目使用');
    expect(html).not.toContain('未使用');
  });
});

describe('SessionStore 批量标签动作与旧版服务降级兼容（design/0082）', () => {
  it('batchDeleteTagDefinitions 在旧版服务返回 UNIMPLEMENTED 时自动串行退化 deleteTagDefinition', async () => {
    const deleteSingle = vi.fn(async () => {});
    const listTags = vi.fn(async () => [TAG_ORBIT]);
    setVerdorClientForTests({
      batchDeleteTagDefinitions: vi.fn(async () => {
        throw new Error('UNIMPLEMENTED: method not found');
      }),
      deleteTagDefinition: deleteSingle,
      listTagDefinitions: listTags,
    } as unknown as VerdorClient);

    useSessionStore.setState({
      tagDefinitions: [TAG_BUG, TAG_ORBIT],
      draftTagIds: ['tag-bug', 'tag-orbit'],
      sessions: [
        makeSession({
          sessionId: 's-1',
          tags: [
            {
              tagId: 'tag-bug',
              name: '紧急排查',
              icon: 'bug',
              colorToken: 'vermilion',
              origin: 'TAG_ORIGIN_USER',
              taggedByModel: '',
              reason: '',
              createdUnixMs: '1000',
            },
          ],
        }),
      ],
    });

    const result = await useSessionStore.getState().batchDeleteTagDefinitions(['tag-bug']);
    expect(result.deletedCount).toBe(1);
    expect(deleteSingle).toHaveBeenCalledWith('tag-bug');
    expect(useSessionStore.getState().tagDefinitions.map((t) => t.tagId)).toEqual(['tag-orbit']);
    expect(useSessionStore.getState().draftTagIds).toEqual(['tag-orbit']);
    expect(useSessionStore.getState().sessions[0].tags).toEqual([]);
  });

  it('mergeTagDefinitions 将源标签合并至目标并迁移本地草稿预带标签', async () => {
    const mergedTarget: SessionTagDefinition__Output = {
      ...TAG_ORBIT,
      sessionCount: 3,
      repoCount: 2,
    };
    setVerdorClientForTests({
      mergeTagDefinitions: vi.fn(async () => ({
        targetTag: mergedTarget,
        mergedTagCount: 1,
        affectedSessionCount: 2,
        affectedRepoCount: 1,
      })),
      listTagDefinitions: vi.fn(async () => [mergedTarget]),
      listSessions: vi.fn(async () => []),
    } as unknown as VerdorClient);

    useSessionStore.setState({
      tagDefinitions: [TAG_BUG, TAG_ORBIT],
      draftTagIds: ['tag-bug'],
    });

    const res = await useSessionStore.getState().mergeTagDefinitions({
      sourceTagIds: ['tag-bug'],
      targetTagId: 'tag-orbit',
    });
    expect(res.mergedTagCount).toBe(1);
    expect(useSessionStore.getState().draftTagIds).toEqual(['tag-orbit']);
    expect(useSessionStore.getState().tagDefinitions.map((t) => t.tagId)).toEqual(['tag-orbit']);
  });
});
