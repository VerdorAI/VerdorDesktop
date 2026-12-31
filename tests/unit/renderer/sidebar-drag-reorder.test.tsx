import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ProjectMount__Output,
  SessionSummary__Output,
  WorkspacePreset__Output,
} from '@shared/types/index';
import {
  SIDEBAR_WORKSPACE_ORDER_MAX,
  normalizeSidebarWorkspaceOrder,
} from '@shared/sidebar-preferences';
import { sanitizePreferences } from '../../../src/main/storage/store-sanitize';
import { patchPreferencesInStorage, readPreferencesFromStorage } from '@/platform/web/storage';
import {
  ProjectTree,
  SidebarSessionRow,
  buildSidebarStatusSections,
  buildSidebarWorkspaceSections,
  computeSidebarCardSwayState,
  computeStatusPinnedDropTarget,
  computeWorkspaceSectionPinnedDropTarget,
  computeWorkspaceSectionReorderTarget,
  mergeVisiblePinnedOrder,
  mergeVisibleWorkspaceOrder,
  orderWorkspaceSectionsByCustomOrder,
  sanitizeSidebarDragClone,
} from '@/features/sidebar';
import { useArchiveStore } from '@/stores/archive.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

const navigate = vi.hoisted(() => vi.fn());
vi.mock('@tanstack/react-router', async (orig) => ({
  ...(await orig<typeof import('@tanstack/react-router')>()),
  useNavigate: () => navigate,
  useLocation: () => '/nodes/local-node',
  useRouter: () => undefined,
}));
vi.mock('@/stores/archive.store', async (orig) => {
  const actual = await orig<typeof import('@/stores/archive.store')>();
  const s = actual.useArchiveStore;
  return { ...actual, useArchiveStore: Object.assign((sel?: (x: ReturnType<typeof s.getState>) => unknown) => (sel ? sel(s.getState()) : s.getState()), s) };
});
vi.mock('@/stores/ui.store', async (orig) => {
  const actual = await orig<typeof import('@/stores/ui.store')>();
  const s = actual.useUiStore;
  return { ...actual, useUiStore: Object.assign((sel: (x: ReturnType<typeof s.getState>) => unknown) => sel(s.getState()), s) };
});
vi.mock('@/stores/project.store', async (orig) => {
  const actual = await orig<typeof import('@/stores/project.store')>();
  const s = actual.useProjectStore;
  return { ...actual, useProjectStore: Object.assign((sel: (x: ReturnType<typeof s.getState>) => unknown) => sel(s.getState()), s) };
});
vi.mock('@/stores/session.store', async (orig) => {
  const actual = await orig<typeof import('@/stores/session.store')>();
  const s = actual.useSessionStore;
  return { ...actual, useSessionStore: Object.assign((sel: (x: ReturnType<typeof s.getState>) => unknown) => sel(s.getState()), s) };
});
vi.mock('@/stores/connection.store', async (orig) => {
  const actual = await orig<typeof import('@/stores/connection.store')>();
  const s = actual.useConnectionStore;
  return { ...actual, useConnectionStore: Object.assign((sel: (x: ReturnType<typeof s.getState>) => unknown) => sel(s.getState()), s) };
});

function makeMount(repoId: string, alias: string): ProjectMount__Output {
  return {
    mountId: `m-${alias}`, repoId, mountAlias: alias,
    originRootPath: `/workspace/${alias}`, activeTargetPath: `/workspace/${alias}`,
    activeWorktreeBranch: 'main', status: 'active', isWorktree: false, sortOrder: 0,
    mountKind: 'repo_link', remoteUrl: '', cloneRef: '', cloneDepth: 0, parentMountId: '', autoAttachNewWorktrees: false,
  };
}

function makeSession(
  id: string,
  title: string,
  opts?: { pinned?: boolean; updatedUnixMs?: string; mounts?: ProjectMount__Output[] },
): SessionSummary__Output {
  const ts = opts?.updatedUnixMs ?? '1700000000000';
  return {
    sessionId: id, title, workspaceRoot: opts?.mounts?.[0]?.originRootPath ?? '',
    projectId: '', mountedRepos: opts?.mounts ?? [], harnessKind: 'HARNESS_KIND_BAMBOO',
    providerId: 'bamboo', modelProvider: 'anthropic', modelId: 'claude-sonnet-4-6',
    turnStatus: 'TURN_STATUS_IDLE', createdUnixMs: ts, updatedUnixMs: ts,
    latestSeq: '1', lastReadSeq: '1', pinned: Boolean(opts?.pinned),
    parentSessionId: '', subsessionDepth: 0, subsessionState: '', subsessionKind: '', tags: [],
  } as unknown as SessionSummary__Output;
}

function makePreset(id: string, name: string, repoIds: string[]): WorkspacePreset__Output {
  return {
    workspaceId: id, name, description: '', repoIds, pinned: false, revision: '1',
    createdUnixMs: '1700000000000', updatedUnixMs: '1700000000000',
  };
}

describe('Sidebar 实体淡化拖拽排序与跨区置顶', () => {
  afterEach(() => {
    useUiStore.getState().reset();
    useSessionStore.getState().reset();
    useProjectStore.getState().reset();
    useConnectionStore.getState().reset();
    useArchiveStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('四层持久化偏好：共享归一化、主进程清洗、Web 存储与 UI Store 动作对称收敛', () => {
    expect(
      normalizeSidebarWorkspaceOrder([' ws:a ', '', 'ws:b', 'ws:a', 123, null, 'ungrouped_projects']),
    ).toEqual(['ws:a', 'ws:b', 'ungrouped_projects']);

    const oversized = Array.from({ length: SIDEBAR_WORKSPACE_ORDER_MAX + 30 }, (_, i) => `ws:${i}`);
    expect(normalizeSidebarWorkspaceOrder(oversized)).toHaveLength(SIDEBAR_WORKSPACE_ORDER_MAX);

    const sanitized = sanitizePreferences(
      { sidebarWorkspaceOrder: [' ws:alpha ', 'ws:beta', 'ws:alpha', '   '] },
      {
        lastMode: null,
        lastWorkspaceRoot: '/tmp',
        sidebarWidth: 240,
        terminalHeight: 240,
        terminalOpen: false,
        clientId: 'desktop-test',
      },
    );
    expect(sanitized.sidebarWorkspaceOrder).toEqual(['ws:alpha', 'ws:beta']);

    patchPreferencesInStorage({ sidebarWorkspaceOrder: ['ws:beta', 'ws:alpha', 'ws:beta'] });
    expect(readPreferencesFromStorage().sidebarWorkspaceOrder).toEqual(['ws:beta', 'ws:alpha']);

    useUiStore.getState().setSidebarWorkspaceOrder([' ws:b ', 'ws:a', 'ws:b']);
    expect(useUiStore.getState().sidebarWorkspaceOrder).toEqual(['ws:b', 'ws:a']);
    useUiStore.getState().setPinnedSessionIds([' n1::s2 ', 'n1::s1', 'n1::s2', '']);
    expect(useUiStore.getState().pinnedSessionIds).toEqual(['n1::s2', 'n1::s1']);
  });

  it('mergeVisiblePinnedOrder 在重排、跨区置顶与取消置顶时完整保留隐藏节点项并清理同会话裸键', () => {
    expect(
      mergeVisiblePinnedOrder(
        ['n2::x', 'n1::a', 'n2::y', 'n1::b', 'n1::c'],
        ['n1::a', 'n1::b', 'n1::c'],
        ['n1::c', 'n1::a', 'n1::b'],
      ),
    ).toEqual(['n2::x', 'n1::c', 'n2::y', 'n1::a', 'n1::b']);

    expect(
      mergeVisiblePinnedOrder(
        ['n2::x', 'n1::a', 'n2::y', 'n1::b'],
        ['n1::a', 'n1::b'],
        ['n1::a', 'n1::new', 'n1::b'],
      ),
    ).toEqual(['n2::x', 'n1::a', 'n1::new', 'n2::y', 'n1::b']);
    expect(
      mergeVisiblePinnedOrder(
        ['n2::x', 'n1::a', 'n1::b'],
        ['n1::a', 'n1::b'],
        ['n1::top', 'n1::a', 'n1::b'],
      ),
    ).toEqual(['n2::x', 'n1::top', 'n1::a', 'n1::b']);

    expect(
      mergeVisiblePinnedOrder(['n2::a', 'a', 'n1::a', 'n1::b'], ['n1::a', 'n1::b'], ['n1::b']),
    ).toEqual(['n2::a', 'n1::b']);

    expect(
      mergeVisiblePinnedOrder(['n1::a'], ['n1::a', 'n1::daemon'], ['n1::daemon', 'n1::a']),
    ).toEqual(['n1::daemon', 'n1::a']);
  });

  it('工作区分组自定义顺序排序：新建未排位工作区落在已排位工作区之后、兜底分组之前', () => {
    const wsA = { id: 'ws:n1::a' as const, kind: 'workspace' as const };
    const wsB = { id: 'ws:n1::b' as const, kind: 'workspace' as const };
    const wsNew = { id: 'ws:n1::new' as const, kind: 'workspace' as const };
    const fbOther = { id: 'ungrouped_projects' as const, kind: 'fallback' as const };
    const fbFree = { id: 'free_chats' as const, kind: 'fallback' as const };

    expect(
      orderWorkspaceSectionsByCustomOrder([wsA, wsB], [fbOther, fbFree], []).map((s) => s.id),
    ).toEqual(['ws:n1::a', 'ws:n1::b', 'ungrouped_projects', 'free_chats']);

    expect(
      orderWorkspaceSectionsByCustomOrder(
        [wsA, wsB, wsNew],
        [fbOther, fbFree],
        ['ws:n1::b', 'ws:n1::a', 'ungrouped_projects', 'free_chats'],
      ).map((s) => s.id),
    ).toEqual(['ws:n1::b', 'ws:n1::a', 'ws:n1::new', 'ungrouped_projects', 'free_chats']);

    expect(
      mergeVisibleWorkspaceOrder(
        ['ws:n2::other', 'ws:n1::a', 'ws:n1::b'],
        ['ws:n1::a', 'ws:n1::b'],
        ['ws:n1::b', 'ws:n1::a'],
      ),
    ).toEqual(['ws:n2::other', 'ws:n1::b', 'ws:n1::a']);

    // 多设备严格隔离：ws:n1::same 的排位绝不污染 ws:n2::same
    const n2Same = { id: 'ws:n2::same' as const, kind: 'workspace' as const };
    const n2First = { id: 'ws:n2::first' as const, kind: 'workspace' as const };
    expect(
      orderWorkspaceSectionsByCustomOrder([n2First, n2Same], [], ['ws:n1::same']).map((s) => s.id),
    ).toEqual(['ws:n2::first', 'ws:n2::same']);
  });

  it('状态视图置顶落点判定：组内重排、跨区拖入置顶、空置顶顶部落槽与拖出取消置顶', () => {
    const pinnedRows = [
      { scopedKey: 'n1::a', rowKey: 'n1::a', top: 26, height: 56 },
      { scopedKey: 'n1::b', rowKey: 'n1::b', top: 82, height: 56 },
    ];
    expect(
      computeStatusPinnedDropTarget({ pointerListY: 120, pinnedRows, draggingScopedKey: 'n1::a', wasOriginallyPinned: true }),
    ).toEqual({ intent: 'reorder', insertIndex: 1, nextVisibleKeys: ['n1::b', 'n1::a'] });
    expect(
      computeStatusPinnedDropTarget({ pointerListY: 160, pinnedRows, draggingScopedKey: 'n1::a', wasOriginallyPinned: true }),
    ).toEqual({ intent: 'unpin', insertIndex: -1, nextVisibleKeys: ['n1::b'] });
    expect(
      computeStatusPinnedDropTarget({ pointerListY: 85, pinnedRows, draggingScopedKey: 'n1::c', wasOriginallyPinned: false }),
    ).toEqual({ intent: 'pin', insertIndex: 1, nextVisibleKeys: ['n1::a', 'n1::c', 'n1::b'] });
    expect(
      computeStatusPinnedDropTarget({ pointerListY: 12, pinnedRows: [], draggingScopedKey: 'n1::c', wasOriginallyPinned: false, overEmptyPinDropZone: true }),
    ).toEqual({ intent: 'pin', insertIndex: 0, nextVisibleKeys: ['n1::c'] });
    expect(
      computeStatusPinnedDropTarget({ pointerListY: 180, pinnedRows: [], draggingScopedKey: 'n1::c', wasOriginallyPinned: false, overEmptyPinDropZone: false }).intent,
    ).toBe('none');
  });

  it('分组视图：组内置顶重排、防手滑误置顶、全置顶取消置顶、空置顶组头首置顶与不等高零震荡', () => {
    const secPinned = [
      { scopedKey: 'n1::p1', rowKey: 'ws:n1::alpha::n1::p1', top: 26, height: 56 },
      { scopedKey: 'n1::p2', rowKey: 'ws:n1::alpha::n1::p2', top: 82, height: 56 },
    ];
    expect(
      computeWorkspaceSectionPinnedDropTarget({ pointerListY: 118, pinnedRowsInSection: secPinned, sectionTopY: 0, draggingScopedKey: 'n1::p1', wasOriginallyPinned: true }),
    ).toEqual({ intent: 'reorder', insertIndex: 1, nextVisibleKeys: ['n1::p2', 'n1::p1'] });
    expect(
      computeWorkspaceSectionPinnedDropTarget({ pointerListY: 165, pinnedRowsInSection: secPinned, sectionTopY: 0, draggingScopedKey: 'n1::p1', wasOriginallyPinned: true }).intent,
    ).toBe('unpin');
    expect(
      computeWorkspaceSectionPinnedDropTarget({ pointerListY: 146, pinnedRowsInSection: secPinned, sectionTopY: 0, draggingScopedKey: 'n1::u1', wasOriginallyPinned: false }).intent,
    ).toBe('none');
    expect(
      computeWorkspaceSectionPinnedDropTarget({ pointerListY: 14, pinnedRowsInSection: [], sectionTopY: 0, sectionHeaderBottomY: 26, draggingScopedKey: 'n1::u1', wasOriginallyPinned: false }),
    ).toEqual({ intent: 'pin', insertIndex: 0, nextVisibleKeys: ['n1::u1'] });

    const beforeSwap = [
      { id: 'ws:n1::a' as const, kind: 'workspace' as const, top: 0, height: 100 },
      { id: 'ws:n1::b' as const, kind: 'workspace' as const, top: 112, height: 400 },
    ];
    const pointerY = 320;
    expect(computeWorkspaceSectionReorderTarget(pointerY, beforeSwap, 'ws:n1::a')).toEqual([
      'ws:n1::b',
      'ws:n1::a',
    ]);
    const afterSwap = [
      { id: 'ws:n1::b' as const, kind: 'workspace' as const, top: 0, height: 400 },
      { id: 'ws:n1::a' as const, kind: 'workspace' as const, top: 412, height: 100 },
    ];
    expect(computeWorkspaceSectionReorderTarget(pointerY, afterSwap, 'ws:n1::a')).toEqual([
      'ws:n1::b',
      'ws:n1::a',
    ]);
  });

  it('复用物理拖拽风阻姿态：宽幅侧栏卡片限幅 ±8.5° 且 reduced/off 档严格归零', () => {
    const fullSway = computeSidebarCardSwayState({
      velocityX: 3000,
      velocityY: 0,
      grabRatioX: 0.5,
      elapsedSec: 0.5,
      isOverDropZone: false,
      effectiveMode: 'full',
    });
    expect(Math.abs(fullSway.rotateDeg)).toBeGreaterThan(0);
    expect(Math.abs(fullSway.rotateDeg)).toBeLessThanOrEqual(8.5);
    expect(Math.abs(fullSway.skewXDeg)).toBeLessThanOrEqual(1.5);
    expect(fullSway.scale).toBeGreaterThan(1);

    for (const mode of ['reduced', 'off'] as const) {
      const degraded = computeSidebarCardSwayState({
        velocityX: 2500,
        velocityY: 1200,
        grabRatioX: 0.9,
        elapsedSec: 1.2,
        isOverDropZone: true,
        effectiveMode: mode,
      });
      expect(degraded.rotateDeg).toBe(0);
      expect(degraded.skewXDeg).toBe(0);
      expect(degraded.scale).toBe(1);
    }
  });

  it('实体淡化组件渲染：零 Label 胶囊、按自定义分组序与 pinOverrides 渲染并标注拖拽源淡化态', () => {
    const repoA = makeMount('repo-a', 'alpha');
    const repoB = makeMount('repo-b', 'beta');
    const sA = makeSession('s-a', 'Alpha 任务', { mounts: [repoA], pinned: true });
    const sB = makeSession('s-b', 'Beta 任务', { mounts: [repoB] });
    const presets = [
      makePreset('ws-a', '工作区 A', ['repo-a']),
      makePreset('ws-b', '工作区 B', ['repo-b']),
    ];

    const overridden = buildSidebarStatusSections({
      sessions: [sA, sB],
      activeSessionId: null,
      pinnedSessionIds: ['s-a'],
      pinOverrides: { 's-a': false, 's-b': true },
    });
    expect(overridden[0]?.id).toBe('pinned');
    expect(overridden[0]?.items.map((i) => i.session.sessionId)).toEqual(['s-b']);

    const wsSections = buildSidebarWorkspaceSections({
      sessions: [sA, sB],
      activeSessionId: null,
      workspacePresets: presets,
      sidebarWorkspaceOrder: ['ws:ws-b', 'ws:ws-a'],
    });
    expect(wsSections.map((s) => s.id)).toEqual(['ws:ws-b', 'ws:ws-a']);

    useUiStore.setState({
      sidebarViewMode: 'workspace',
      sidebarWorkspaceOrder: ['ws:local::ws-b', 'ws:local::ws-a'],
    });
    useProjectStore.setState({ workspacePresets: presets });
    useSessionStore.setState({ sessions: [sA, sB], sessionsByNode: { local: [sA, sB] } });
    const treeHtml = renderToStaticMarkup(<ProjectTree />);
    expect(treeHtml).toContain('data-slot="sidebar-pin-drop-collapse"');
    expect(treeHtml).toContain('data-sidebar-draggable="workspace"');
    expect(treeHtml).not.toContain('verdor-drag-label-card');
    expect(treeHtml.indexOf('data-slot="sidebar-pin-drop-collapse"')).toBeLessThan(
      treeHtml.indexOf('data-slot="project-tree"'),
    );
    expect(treeHtml.indexOf('工作区 B')).toBeLessThan(treeHtml.indexOf('工作区 A'));

    const noop = () => {};
    const rowHtml = renderToStaticMarkup(
      <SidebarSessionRow
        session={sA} sectionId="pinned" displayTitle="Alpha 任务" indicator="idle" isPinned
        mountBadgeLabel="alpha" activeSubSessionCount={0} relativeTimeLabel="刚刚"
        isActive={false} isArchiving={false} isEditing={false} editingInitialTitle=""
        isSavingRename={false} bgBrowserControlState={null} hoverCardDisabled={false}
        isDragSource dragSourceUnpinning onHoverTarget={noop} onSelectSession={noop}
        onStartInlineRename={noop} onCommitInlineRename={async () => {}}
        onCancelInlineRename={noop} onRowContextMenu={noop} onQuickMarkRead={noop}
        onQuickPinToggle={noop} onOpenContextMenuFromButton={noop}
      />,
    );
    expect(rowHtml).toContain('data-sidebar-drag-source="true"');
    expect(rowHtml).toContain('data-sidebar-drag-unpinning="true"');
    expect(typeof sanitizeSidebarDragClone).toBe('function');
  });
});
