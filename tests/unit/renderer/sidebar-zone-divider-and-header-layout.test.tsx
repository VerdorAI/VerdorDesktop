/**
 * 侧边栏跨语义域隔离分隔带、状态分组前置图标与末尾折叠开关布局回归测试。
 */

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
      return typeof selector === 'function' ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/nodes/local/sessions/s-today' }),
}));

vi.mock('@/features/archive/ArchiveProvider', () => ({
  useArchiveActions: () => ({ archive: vi.fn() }),
}));

import {
  ProjectTree,
  SIDEBAR_GROUP_HEADER_GAP_PX,
  SIDEBAR_GROUP_HEADER_HEIGHT_PX,
  SIDEBAR_SECTION_GAP_PX,
  SIDEBAR_ZONE_DIVIDER_GAP_PX,
  buildSidebarStatusSections,
  buildSidebarWorkspaceSections,
  flattenSidebarSectionsToVirtualRows,
} from '@/features/sidebar';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';

afterEach(() => {
  useSessionStore.getState().reset();
  useProjectStore.getState().reset();
  useUiStore.setState({
    sidebarViewMode: 'status',
    sidebarKindFilter: 'all',
    sidebarQuery: '',
    pinnedSessionIds: [],
    sessionReadSeq: {},
    localSessionAliases: {},
  });
  vi.restoreAllMocks();
});

describe('Sidebar 语义域隔离分隔带与分组头布局', () => {
  it('在置顶↔状态、状态↔历史及工作区↔兜底之间精确生成隔离分隔带，同域分组间保持常规间距', () => {
    const nowMs = Date.UTC(2026, 11, 31, 14, 0, 0);
    const sessions = [
      makeSessionSummary({
        sessionId: 's-pin',
        title: '置顶对话',
        updatedUnixMs: String(nowMs - 60_000),
        latestSeq: '1',
      }),
      makeSessionSummary({
        sessionId: 's-attn',
        title: '需处理对话',
        waitingForDecision: true,
        updatedUnixMs: String(nowMs - 120_000),
        latestSeq: '2',
      }),
      makeSessionSummary({
        sessionId: 's-run',
        title: '进行中对话',
        turnStatus: 'TURN_STATUS_RUNNING',
        updatedUnixMs: String(nowMs - 180_000),
        latestSeq: '3',
      }),
      makeSessionSummary({
        sessionId: 's-unread',
        title: '未读完成对话',
        updatedUnixMs: String(nowMs - 240_000),
        latestSeq: '5',
      }),
      makeSessionSummary({
        sessionId: 's-today',
        title: '今天对话',
        updatedUnixMs: String(nowMs - 300_000),
        latestSeq: '1',
      }),
      makeSessionSummary({
        sessionId: 's-week',
        title: '三天前对话',
        updatedUnixMs: String(nowMs - 3 * 86_400_000),
        latestSeq: '1',
      }),
      makeSessionSummary({
        sessionId: 's-earlier',
        title: '更早对话',
        updatedUnixMs: String(nowMs - 14 * 86_400_000),
        latestSeq: '1',
      }),
    ];

    const sections = buildSidebarStatusSections({
      sessions,
      activeSessionId: 's-today',
      pinnedSessionIds: ['s-pin'],
      sessionReadSeq: { 's-pin': 1, 's-today': 1, 's-week': 1, 's-earlier': 1 },
      nowUnixMs: nowMs,
    });
    const layout = flattenSidebarSectionsToVirtualRows(sections, {});
    const headerById = new Map(
      layout.rows
        .filter((r) => r.kind === 'header')
        .map((r) => [r.section.id, r]),
    );

    expect(headerById.get('pinned')).toMatchObject({
      hasLeadingDivider: false,
      dividerBetween: null,
      paddingTopPx: 0,
    });
    // 置顶 -> 活跃状态（需处理）跨语义域，使用分隔带
    expect(headerById.get('attention')).toMatchObject({
      hasLeadingDivider: true,
      dividerBetween: 'pinned:active',
      paddingTopPx: SIDEBAR_ZONE_DIVIDER_GAP_PX,
      height: SIDEBAR_ZONE_DIVIDER_GAP_PX + SIDEBAR_GROUP_HEADER_HEIGHT_PX + SIDEBAR_GROUP_HEADER_GAP_PX,
    });
    // 活跃状态内部（需处理 -> 进行中 -> 已完成待查看）不插入冗余分隔带
    expect(headerById.get('running')).toMatchObject({
      hasLeadingDivider: false,
      dividerBetween: null,
      paddingTopPx: SIDEBAR_SECTION_GAP_PX,
    });
    expect(headerById.get('completed_unread')).toMatchObject({
      hasLeadingDivider: false,
      dividerBetween: null,
      paddingTopPx: SIDEBAR_SECTION_GAP_PX,
    });
    // 活跃状态 -> 历史时间轴（今天）跨语义域，使用分隔带
    expect(headerById.get('today')).toMatchObject({
      hasLeadingDivider: true,
      dividerBetween: 'active:history',
      paddingTopPx: SIDEBAR_ZONE_DIVIDER_GAP_PX,
    });
    // 历史时间轴内部（今天 -> 近 7 天 -> 更早）保持常规间距
    expect(headerById.get('week')).toMatchObject({
      hasLeadingDivider: false,
      paddingTopPx: SIDEBAR_SECTION_GAP_PX,
    });
    expect(headerById.get('earlier')).toMatchObject({
      hasLeadingDivider: false,
      paddingTopPx: SIDEBAR_SECTION_GAP_PX,
    });
  });

  it('工作区分组视图在工作区与兜底分组之间渲染分隔带', () => {
    const nowMs = Date.UTC(2026, 11, 31, 14, 0, 0);
    const sessions = [
      makeSessionSummary({
        sessionId: 's-ws',
        title: '工作区对话',
        projectId: 'p-1',
        updatedUnixMs: String(nowMs - 60_000),
      }),
      makeSessionSummary({
        sessionId: 's-free',
        title: '自由对话',
        updatedUnixMs: String(nowMs - 120_000),
      }),
    ];
    const sections = buildSidebarWorkspaceSections({
      sessions,
      activeSessionId: 's-ws',
      projectsById: {
        'p-1': {
          projectId: 'p-1',
          displayName: 'Verdor',
          mounts: [{ repoId: 'r-1', rootPath: '/repo/verdor', displayName: 'Verdor' }],
        } as never,
      },
      workspacePresets: [
        {
          workspaceId: 'ws-alpha',
          name: '核心仓',
          repoIds: ['r-1'],
        } as never,
      ],
      nowUnixMs: nowMs,
    });
    const layout = flattenSidebarSectionsToVirtualRows(sections, {});
    const headers = layout.rows.filter((r) => r.kind === 'header');
    expect(headers).toHaveLength(2);
    expect(headers[0]).toMatchObject({ hasLeadingDivider: false });
    expect(headers[1]).toMatchObject({
      hasLeadingDivider: true,
      dividerBetween: 'workspace:fallback',
      paddingTopPx: SIDEBAR_ZONE_DIVIDER_GAP_PX,
    });
  });

  it('渲染前置语义图标与末尾折叠开关按钮，折叠态旋转箭头并输出域分隔带', () => {
    const nowMs = Date.now();
    const sessions = [
      makeSessionSummary({
        sessionId: 's-pin',
        title: '置顶项',
        updatedUnixMs: String(nowMs - 30_000),
        latestSeq: '1',
      }),
      makeSessionSummary({
        sessionId: 's-run',
        title: '运行项',
        turnStatus: 'TURN_STATUS_RUNNING',
        updatedUnixMs: String(nowMs - 60_000),
        latestSeq: '2',
      }),
      makeSessionSummary({
        sessionId: 's-today',
        title: '今天项',
        updatedUnixMs: String(nowMs - 90_000),
        latestSeq: '1',
      }),
    ];
    useSessionStore.setState({ sessions, activeSessionId: 's-today' });
    useUiStore.setState({
      pinnedSessionIds: ['s-pin'],
      sessionReadSeq: { 's-pin': 1, 's-today': 1 },
    });

    const html = renderToStaticMarkup(<ProjectTree />);
    expect(html).toContain('data-slot="sidebar-zone-divider"');
    expect(html).toContain('data-divider-between="pinned:active"');
    expect(html).toContain('data-divider-between="active:history"');
    expect(html).toContain('data-slot="sidebar-section-icon"');

    // 提取「进行中」分组头：前置图标在前，末尾折叠开关按钮在计数与图例之后（展开态 aria-expanded="true"）
    const runningHeaderMatch = html.match(
      /data-status-group="running"[\s\S]*?<div data-slot="sidebar-section-header"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/,
    );
    expect(runningHeaderMatch).not.toBeNull();
    const runningHeaderHtml = runningHeaderMatch![1]!;
    const iconIdx = runningHeaderHtml.indexOf('data-slot="sidebar-section-icon"');
    const legendIdx = runningHeaderHtml.indexOf('data-slot="sidebar-status-legend-trigger"');
    const collapseBtnIdx = runningHeaderHtml.indexOf('data-slot="sidebar-section-collapse-btn"');
    expect(iconIdx).toBeGreaterThan(-1);
    expect(legendIdx).toBeGreaterThan(iconIdx);
    expect(collapseBtnIdx).toBeGreaterThan(legendIdx);
    expect(runningHeaderHtml.slice(0, iconIdx)).toContain('aria-expanded="true"');
    expect(runningHeaderHtml.slice(collapseBtnIdx)).toContain('aria-hidden="true"');
    expect(runningHeaderHtml.slice(collapseBtnIdx)).not.toContain('aria-expanded');

    // 「已置顶」分组头包含前置图标，不渲染末尾折叠按钮
    const pinnedHeaderMatch = html.match(
      /data-status-group="pinned"[\s\S]*?<div data-slot="sidebar-section-header"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/,
    );
    expect(pinnedHeaderMatch).not.toBeNull();
    expect(pinnedHeaderMatch![1]).toContain('data-slot="sidebar-section-icon"');
    expect(pinnedHeaderMatch![1]).not.toContain('data-slot="sidebar-section-collapse-btn"');
  });
});
