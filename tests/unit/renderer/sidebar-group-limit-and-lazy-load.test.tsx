/**
 * `[Test]` 侧边栏分组默认展示上限、点击分批载入、设置持久化与会话数据层真分页懒加载单测。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  normalizeSidebarGroupLimit,
  SIDEBAR_GROUP_LIMIT_DEFAULT,
  SIDEBAR_GROUP_LIMIT_MAX,
  SIDEBAR_GROUP_LIMIT_MIN,
  SIDEBAR_GROUP_LIMIT_UNLIMITED,
} from '@shared/sidebar-preferences';
import {
  normalizeSessionSummary,
  type SessionSummary__Output,
  type WorkspacePreset__Output,
} from '@shared/types/index';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { SESSION_LIST_PAGE_SIZE, useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import {
  buildSidebarWorkspaceSections,
  flattenSidebarSectionsToVirtualRows,
  SIDEBAR_GROUP_LOAD_MORE_HEIGHT_PX,
  SIDEBAR_LIST_LOAD_MORE_HEIGHT_PX,
} from '@/features/sidebar/ProjectTree';
import { AppearanceSection } from '@/features/settings/sections/AppearanceSection';
import { searchSettingsItems } from '@/features/settings/searchIndex';
import { createPlatformCapabilities } from '@/platform/capabilities';

function makeSession(
  id: string,
  extra: Partial<SessionSummary__Output> = {},
): SessionSummary__Output {
  return normalizeSessionSummary({
    sessionId: id,
    title: extra.title ?? `对话 ${id}`,
    updatedUnixMs: extra.updatedUnixMs ?? '1000',
    createdUnixMs: extra.createdUnixMs ?? '1000',
    ...extra,
  });
}

afterEach(() => {
  useSessionStore.getState().reset();
  useConnectionStore.getState().reset();
  useUiStore.getState().reset();
  setVerdorClientForTests(null);
  vi.restoreAllMocks();
});

describe('normalizeSidebarGroupLimit', () => {
  it('preserves 0 (unlimited), clamps finite values to [3, 20], and falls back to default 5', () => {
    expect(normalizeSidebarGroupLimit(SIDEBAR_GROUP_LIMIT_UNLIMITED)).toBe(0);
    expect(normalizeSidebarGroupLimit(1)).toBe(SIDEBAR_GROUP_LIMIT_MIN);
    expect(normalizeSidebarGroupLimit(3)).toBe(3);
    expect(normalizeSidebarGroupLimit(12.6)).toBe(13);
    expect(normalizeSidebarGroupLimit(99)).toBe(SIDEBAR_GROUP_LIMIT_MAX);
    expect(normalizeSidebarGroupLimit(-2)).toBe(SIDEBAR_GROUP_LIMIT_DEFAULT);
    expect(normalizeSidebarGroupLimit(undefined)).toBe(SIDEBAR_GROUP_LIMIT_DEFAULT);
    expect(normalizeSidebarGroupLimit('bad')).toBe(SIDEBAR_GROUP_LIMIT_DEFAULT);
  });
});

describe('flattenSidebarSectionsToVirtualRows group cap & load-more rows', () => {
  const workspace: WorkspacePreset__Output = {
    workspaceId: 'ws-alpha',
    name: '核心工作区',
    description: '',
    repoIds: ['repo-a'],
    pinned: false,
    revision: '1',
    createdUnixMs: '1000',
    updatedUnixMs: '2000',
  };

  function makeWorkspaceSections(count: number) {
    const sessions = Array.from({ length: count }, (_, idx) =>
      makeSession(`s-${idx + 1}`, {
        updatedUnixMs: String(10_000 - idx),
        mountedRepos: [
          {
            mountId: 'm-a',
            repoId: 'repo-a',
            mountAlias: 'repo-a',
            originRootPath: '/repos/a',
            activeTargetPath: '/repos/a',
            activeWorktreeBranch: 'main',
            status: 'active',
            isWorktree: false,
            sortOrder: 0,
            mountKind: 'repo_link',
            remoteUrl: '',
            cloneRef: '',
            cloneDepth: 0,
            parentMountId: '',
            autoAttachNewWorktrees: false,
          },
        ],
      }),
    );
    return buildSidebarWorkspaceSections({
      sessions,
      activeSessionId: null,
      workspacePresets: [workspace],
    });
  }

  it('caps each workspace group to limit and expands incrementally in batches (5 -> 10 -> 13)', () => {
    const sections = makeWorkspaceSections(13);
    expect(sections).toHaveLength(1);
    expect(sections[0]!.items).toHaveLength(13);

    // 初始默认 5 条 + 1 条「载入更多（剩余 8 条，下一批 5 条）」
    const step1 = flattenSidebarSectionsToVirtualRows(sections, {}, undefined, {
      groupDisplayLimit: 5,
    });
    expect(step1.totalVisibleRows).toBe(5);
    const loadMore1 = step1.rows.find((row) => row.kind === 'group_load_more');
    expect(loadMore1).toBeDefined();
    if (loadMore1?.kind === 'group_load_more') {
      expect(loadMore1.remainingCount).toBe(8);
      expect(loadMore1.nextBatchCount).toBe(5);
      expect(loadMore1.height).toBe(SIDEBAR_GROUP_LOAD_MORE_HEIGHT_PX);
    }

    // 第一次点击后展开至 10 条，剩余 3 条（下一批 3 条）
    const step2 = flattenSidebarSectionsToVirtualRows(sections, {}, undefined, {
      groupDisplayLimit: 5,
      expandedGroupCounts: { [sections[0]!.id]: 10 },
    });
    expect(step2.totalVisibleRows).toBe(10);
    expect(step2.geometrySignature).not.toBe(step1.geometrySignature);
    const loadMore2 = step2.rows.find((row) => row.kind === 'group_load_more');
    expect(loadMore2?.kind === 'group_load_more' && loadMore2.remainingCount).toBe(3);
    expect(loadMore2?.kind === 'group_load_more' && loadMore2.nextBatchCount).toBe(3);

    // 第二次点击后展开至 15（超过 13），展示全部且「载入更多」行消失
    const step3 = flattenSidebarSectionsToVirtualRows(sections, {}, undefined, {
      groupDisplayLimit: 5,
      expandedGroupCounts: { [sections[0]!.id]: 15 },
    });
    expect(step3.totalVisibleRows).toBe(13);
    expect(step3.rows.some((row) => row.kind === 'group_load_more')).toBe(false);
  });

  it('shows all items when limit is 0 (unlimited) or bypassGroupLimit is true, and appends list footer when remote hasMore', () => {
    const sections = makeWorkspaceSections(9);

    const unlimited = flattenSidebarSectionsToVirtualRows(sections, {}, undefined, {
      groupDisplayLimit: 0,
    });
    expect(unlimited.totalVisibleRows).toBe(9);
    expect(unlimited.rows.some((row) => row.kind === 'group_load_more')).toBe(false);

    const bypassed = flattenSidebarSectionsToVirtualRows(sections, {}, undefined, {
      groupDisplayLimit: 5,
      bypassGroupLimit: true,
      hasMoreRemoteSessions: true,
      loadedRemoteSessionCount: 50,
      totalRemoteSessionCount: 180,
    });
    expect(bypassed.totalVisibleRows).toBe(9);
    const footer = bypassed.rows.find((row) => row.kind === 'list_load_more');
    expect(footer).toBeDefined();
    if (footer?.kind === 'list_load_more') {
      expect(footer.height).toBe(SIDEBAR_LIST_LOAD_MORE_HEIGHT_PX);
      expect(footer.loadedCount).toBe(50);
      expect(footer.totalCount).toBe(180);
    }
  });
});

describe('session store true pagination lazy load & remote search', () => {
  it('loads 50-item pages on demand past 200 sessions, preserves depth on refresh, and queries backend only when hasMore', async () => {
    const all230 = Array.from({ length: 230 }, (_, idx) =>
      makeSession(`sess-${idx + 1}`, {
        title: idx === 225 ? '远古置顶老账本' : `常规会话 ${idx + 1}`,
        updatedUnixMs: String(1_000_000 - idx),
      }),
    );

    useConnectionStore.setState((s) => ({
      activeNodeId: 'node-1',
      focusedNodeId: 'node-1',
      viewScope: 'all',
      connection: { ...s.connection, status: 'connected' },
    }));

    const listSessionsPage = vi.fn(
      async (req: { limit?: number; offset?: number; query?: string }) => {
        const q = (req.query ?? '').trim().toLowerCase();
        const pool = q ? all230.filter((item) => item.title.toLowerCase().includes(q)) : all230;
        const offset = req.offset ?? 0;
        const limit = req.limit ?? 200;
        return {
          sessions: pool.slice(offset, offset + limit),
          total: pool.length,
          archiveSupported: true,
        };
      },
    );

    setVerdorClientForTests({
      listSessionsPage,
      listSessions: vi.fn().mockResolvedValue([]),
    } as unknown as Parameters<typeof setVerdorClientForTests>[0]);

    // 1. 首屏刷新仅请求 50 条
    await useSessionStore.getState().refreshSessions('', '', 'node-1');
    expect(listSessionsPage).toHaveBeenCalledWith(
      expect.objectContaining({ limit: SESSION_LIST_PAGE_SIZE, offset: 0 }),
    );
    expect(useSessionStore.getState().sessionsByNode['node-1']).toHaveLength(50);
    expect(useSessionStore.getState().sessionsTotalByNode['node-1']).toBe(230);
    expect(useSessionStore.getState().sessionsHasMoreByNode['node-1']).toBe(true);

    // 2. 存在未载入老页时，远端搜索直查后端命中第 226 条且不污染分页主列表
    await useSessionStore.getState().searchSessionsRemote('老账本', 'all');
    expect(listSessionsPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: '老账本', includeSubsessions: false }),
    );
    expect(
      useSessionStore.getState().remoteSearchSessionsByNode['node-1']?.map((s) => s.sessionId),
    ).toEqual(['sess-226']);
    expect(useSessionStore.getState().sessionsByNode['node-1']).toHaveLength(50);

    // 清空搜索立即清空远端结果
    await useSessionStore.getState().searchSessionsRemote('', 'all');
    expect(useSessionStore.getState().remoteSearchSessionsByNode).toEqual({});

    // 3. 连续翻页直至突破 200 条全部载完 230 条
    await useSessionStore.getState().loadMoreSessions('node-1');
    expect(useSessionStore.getState().sessionsByNode['node-1']).toHaveLength(100);
    await useSessionStore.getState().loadMoreSessions('node-1');
    expect(useSessionStore.getState().sessionsByNode['node-1']).toHaveLength(150);

    // 中途刷新保留 150 条深度不回退至 50
    await useSessionStore.getState().refreshSessions('', '', 'node-1');
    expect(useSessionStore.getState().sessionsByNode['node-1']).toHaveLength(150);
    expect(useSessionStore.getState().sessionsHasMoreByNode['node-1']).toBe(true);

    await useSessionStore.getState().loadMoreSessions('node-1');
    expect(useSessionStore.getState().sessionsByNode['node-1']).toHaveLength(200);
    await useSessionStore.getState().loadMoreSessions('node-1');
    expect(useSessionStore.getState().sessionsByNode['node-1']).toHaveLength(230);
    expect(useSessionStore.getState().sessionsHasMoreByNode['node-1']).toBe(false);

    // 4. 全部载完后再触发搜索不再发额外 RPC
    const callsBeforeSearch = listSessionsPage.mock.calls.length;
    await useSessionStore.getState().searchSessionsRemote('老账本', 'all');
    expect(listSessionsPage.mock.calls.length).toBe(callsBeforeSearch);
  });
});

describe('sidebarWorkspaceGroupLimit preference & settings UI', () => {
  it('persists and hydrates sidebarWorkspaceGroupLimit through ui store, renders in AppearanceSection, and is searchable', async () => {
    const updatePreferences = vi.fn().mockResolvedValue({});
    const getPreferences = vi.fn().mockResolvedValue({
      sidebarWorkspaceGroupLimit: 12,
    });
    setVerdorClientForTests({
      updatePreferences,
      getPreferences,
    } as unknown as Parameters<typeof setVerdorClientForTests>[0]);

    expect(useUiStore.getState().sidebarWorkspaceGroupLimit).toBe(SIDEBAR_GROUP_LIMIT_DEFAULT);

    useUiStore.getState().setSidebarWorkspaceGroupLimit(8);
    expect(useUiStore.getState().sidebarWorkspaceGroupLimit).toBe(8);
    expect(updatePreferences).toHaveBeenCalledWith({ sidebarWorkspaceGroupLimit: 8 });

    useUiStore.getState().setSidebarWorkspaceGroupLimit(0);
    expect(useUiStore.getState().sidebarWorkspaceGroupLimit).toBe(0);
    expect(updatePreferences).toHaveBeenCalledWith({ sidebarWorkspaceGroupLimit: 0 });

    await useUiStore.getState().hydrateFromPreferences();
    expect(useUiStore.getState().sidebarWorkspaceGroupLimit).toBe(12);

    const html = renderToStaticMarkup(<AppearanceSection />);
    expect(html).toContain('settings-row-sidebar-group-limit');
    expect(html).toContain('settings-sidebar-group-limit-slider');

    const matches = searchSettingsItems('分组', createPlatformCapabilities('electron'));
    expect(matches.some((item) => item.id === 'appearance-sidebar-group-limit')).toBe(true);
  });
});
