// @vitest-environment node
/**
 * 插件顶部多视图 Tab 拖拽（横向重排 + 拖入对话/看板 + 实体淡化克隆幽灵体）
 * 与紧凑列表（`SduiCompactListNode`）HoverCard 触发与淡化克隆拖拽单元测试。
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

import {
  shouldAutoCollapseOverlaySheetOnDrag,
  type ActiveLabelDragSession,
} from '@/components/label-drag';
import {
  extractMentionsFromMarkup,
  markupToPlainPrompt,
} from '@/features/composer/composerTriggers';
import { resolveTimelineJumpTarget } from '@/features/plugins/sdui/primitives/SduiCommentThreadNode';
import { SduiHostContext } from '@/features/plugins/sdui/primitives/context';
import { SduiCompactListNode } from '@/features/plugins/sdui/primitives/SduiCompactListNode';
import { parseGitHubEntityUrlWithAnchor } from '@/features/plugins/sdui/primitives/threadJumpCoordinator';
import {
  computeHorizontalTabInsertIndex,
  isNoopHorizontalTabReorder,
  normalizePluginViewTabIdentity,
  resolvePluginViewTabEntityDragInfo,
  sanitizePluginViewTabTitle,
  upsertPluginViewTab,
  useUiStore,
  type RightSidePluginSlot,
} from '@/stores/ui.store';

function registerPluginSlot(pluginId: string): RightSidePluginSlot {
  return useUiStore.getState().registerRightSidePluginSlot({
    pluginId,
    register: true,
    title: pluginId === 'verdor-github' ? 'GitHub' : pluginId,
    icon: pluginId === 'verdor-github' ? 'github' : 'puzzle',
    sheet: { enabled: true, policy: 'sheet-on-select', defaultWidthRatio: 0.72 },
    chromeMode: 'edge',
    keepAlive: true,
  });
}

describe('plugin-view-tabs-drag-and-hover · Tab 排序/拖入对话与列表 HoverCard', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('横向重排插件顶部 Tab 且隔离其他插件槽位，并精确推算实体拖拽元数据', () => {
    registerPluginSlot('verdor-github');
    registerPluginSlot('other-plugin');
    const ui = useUiStore.getState();

    ui.openPluginInPane(0, 'verdor-github', {
      viewId: 'pr-momentstream/engineering-docs#973',
      openSheet: true,
      optimisticTitle: 'PR 973',
      canonicalUrl: 'https://git.corp.example/momentstream/engineering-docs/pull/973',
    });
    ui.openPluginInPane(0, 'other-plugin', {
      viewId: 'issue-other/repo#1',
      openSheet: true,
      optimisticTitle: 'Other 1',
    });
    ui.openPluginInPane(0, 'verdor-github', {
      viewId: 'pr-momentstream/engineering-docs#971',
      openSheet: true,
      optimisticTitle: 'PR 971',
    });
    ui.openPluginInPane(0, 'verdor-github', {
      viewId: 'commit-momentstream/engineering-docs@8a96102',
      openSheet: true,
      optimisticTitle: 'Commit 8a96102',
    });

    const rects = [
      { left: 0, width: 100 },
      { left: 104, width: 100 },
      { left: 208, width: 100 },
    ];
    expect(computeHorizontalTabInsertIndex(20, rects)).toBe(0);
    expect(computeHorizontalTabInsertIndex(130, rects)).toBe(1);
    expect(computeHorizontalTabInsertIndex(280, rects)).toBe(3);
    expect(isNoopHorizontalTabReorder(1, 1)).toBe(true);
    expect(isNoopHorizontalTabReorder(1, 2)).toBe(true);
    expect(isNoopHorizontalTabReorder(1, 0)).toBe(false);

    // 拖动第 3 个 GitHub Tab 到第 0 位，不破坏 other-plugin 的原槽位
    ui.reorderPluginViewTabInPane(
      0,
      'verdor-github',
      'commit:momentstream/engineering-docs@8a96102',
      0,
    );
    const tabsAfterMove = useUiStore.getState().panes[0].openPluginViewTabs ?? [];
    expect(tabsAfterMove.map((t) => `${t.pluginId}:${t.entityKey}`)).toEqual([
      'verdor-github:commit:momentstream/engineering-docs@8a96102',
      'other-plugin:entity:other/repo#1',
      'verdor-github:entity:momentstream/engineering-docs#973',
      'verdor-github:entity:momentstream/engineering-docs#971',
    ]);

    const pr973Tab = tabsAfterMove.find(
      (t) => t.entityKey === 'entity:momentstream/engineering-docs#973',
    )!;
    expect(resolvePluginViewTabEntityDragInfo(pr973Tab)).toMatchObject({
      targetKey: 'pr:momentstream/engineering-docs#973',
      canonicalUrl: 'https://git.corp.example/momentstream/engineering-docs/pull/973',
      displayName: '#973 PR 973',
      iconKind: 'pr-open',
    });

    const pr971Tab = tabsAfterMove.find(
      (t) => t.entityKey === 'entity:momentstream/engineering-docs#971',
    )!;
    expect(resolvePluginViewTabEntityDragInfo({ ...pr971Tab, entityState: 'merged' })).toMatchObject({
      targetKey: 'pr:momentstream/engineering-docs#971',
      canonicalUrl: 'https://github.com/momentstream/engineering-docs/pull/971',
      iconKind: 'pr-merged',
    });
  });

  it('拖拽插件顶部 Tab 留在标签条重排时不收起 Sheet，拖向主对话区时自动收起露出输入舱', () => {
    const baseDragSession = {
      sessionId: 1,
      phase: 'dragging',
      startedAtMs: 0,
      pointer: { x: 960, y: 60 },
      hoveredZoneId: 'plugin-view-tab-list-pane-0',
      hoveredZoneKind: 'plugin-view-tab-list',
      source: {
        id: 'open-plugin-view-tab:0:verdor-github:entity:momentstream/engineering-docs#973',
        presentation: {
          kind: 'plugin',
          displayName: '#973 PR 973',
          targetKey: 'pr:momentstream/engineering-docs#973',
          leadingIcon: 'git-pull-request',
          tone: 'plugin',
          trailing: null,
        },
        chipPayload: {
          targetKey: 'pr:momentstream/engineering-docs#973',
          pluginEntity: {
            pluginId: 'verdor-github',
            canonicalUrl: 'https://github.com/momentstream/engineering-docs/pull/973',
            targetKey: 'pr:momentstream/engineering-docs#973',
            openViewId: 'pr-momentstream/engineering-docs#973',
          },
          pluginViewTab: {
            paneIdx: 0,
            pluginId: 'verdor-github',
            entityKey: 'entity:momentstream/engineering-docs#973',
            viewId: 'pr-momentstream/engineering-docs#973',
          },
        },
        sourceRect: { left: 900, top: 48, width: 150, height: 28 },
        pointerStart: { x: 940, y: 60 },
        grabOffset: { x: 40, y: 12 },
      },
    } as unknown as ActiveLabelDragSession;
    const sheetRect = { left: 720, top: 12, width: 700, height: 820 };

    expect(
      shouldAutoCollapseOverlaySheetOnDrag({
        isOverlaySheet: true,
        dragSession: baseDragSession,
        hasActiveEditorDropZone: false,
        isHoveredOnEditorZone: false,
        sheetRect,
      }),
    ).toBe(false);

    // 拖离顶部标签带向左下方主对话输入舱移动：自动收起覆盖式 Sheet
    expect(
      shouldAutoCollapseOverlaySheetOnDrag({
        isOverlaySheet: true,
        dragSession: {
          ...baseDragSession,
          pointer: { x: 420, y: 520 },
          hoveredZoneId: null,
          hoveredZoneKind: null,
        },
        hasActiveEditorDropZone: false,
        isHoveredOnEditorZone: false,
        sheetRect,
      }),
    ).toBe(true);
  });

  it('SduiCompactListNode 为带规范链接的 GitHub 列表条目挂载 LinkHoverCard 且禁用原生拖拽，只读态保持静默', () => {
    const sampleItem = {
      id: 'pr-momentstream/engineering-docs#973',
      kind: 'pr',
      repo: 'momentstream/engineering-docs',
      number: 973,
      title: '明确共用 Langfuse 网络边界',
      icon: 'pr-open',
      pluginEntity: {
        pluginId: 'verdor-github',
        canonicalUrl: 'https://github.com/momentstream/engineering-docs/pull/973',
        targetKey: 'pr:momentstream/engineering-docs#973',
        openViewId: 'pr-momentstream/engineering-docs#973',
      },
    };

    const interactiveHtml = renderToStaticMarkup(
      <SduiHostContext.Provider
        value={{
          pluginId: 'verdor-github',
          workspaceRoot: '/ws/repo',
          sessionId: 's1',
          viewId: 'main',
          slot: 'compact',
          paneIdx: 0,
          edgeChrome: true,
        }}
      >
        <SduiCompactListNode
          node={{ id: 'gh-pr-list', kind: 'compact_list', clientOnly: true }}
          props={{ items: [sampleItem] }}
          state={{}}
          onStateChange={() => {}}
          onAction={() => true}
        />
      </SduiHostContext.Provider>,
    );
    expect(interactiveHtml).toContain(
      'href="https://github.com/momentstream/engineering-docs/pull/973"',
    );
    expect(interactiveHtml).toContain('draggable="false"');
    expect(interactiveHtml).toContain('data-sdui-compact-item="pr-momentstream/engineering-docs#973"');
    expect(interactiveHtml).toContain('明确共用 Langfuse 网络边界');

    const readonlyHtml = renderToStaticMarkup(
      <SduiHostContext.Provider
        value={{
          pluginId: 'verdor-github',
          workspaceRoot: '/ws/repo',
          sessionId: 's1',
          viewId: 'main',
          slot: 'compact',
          paneIdx: 0,
          edgeChrome: true,
          readonlyCompact: true,
        }}
      >
        <SduiCompactListNode
          node={{ id: 'gh-pr-list', kind: 'compact_list', clientOnly: true }}
          props={{ items: [sampleItem] }}
          state={{}}
          onStateChange={() => {}}
          onAction={() => true}
        />
      </SduiHostContext.Provider>,
    );
    expect(readonlyHtml).not.toContain('href="https://github.com/');
    expect(readonlyHtml).toContain('data-sdui-compact-item="pr-momentstream/engineering-docs#973"');
  });

  it('Carbon 回归：Stack/本地 Commit 规范化、骨架标题防覆写、Composer 序列化零污染、/files#r* 路由与 Commit 行 @SHA 展示', () => {
    // 1. Stack 保留 #rootNumber 不撞车 + 本地无远端 Commit 规范化
    const stack101 = normalizePluginViewTabIdentity('stack-momentstream/engineering-docs#101');
    const stack205 = normalizePluginViewTabIdentity('stack-momentstream/engineering-docs#205');
    expect(stack101).toMatchObject({
      entityKey: 'stack:momentstream/engineering-docs#101',
      canonicalViewId: 'stack-momentstream/engineering-docs#101',
      refLabel: '#101',
    });
    expect(stack101?.entityKey).not.toBe(stack205?.entityKey);
    expect(normalizePluginViewTabIdentity('commit-8a96102')).toMatchObject({
      entityKey: 'commit:@8a96102',
      canonicalViewId: 'commit-8a96102',
      refLabel: '@8a96102',
    });

    // 2. 骨架占位标题、带空格引用与裸短 SHA 清洗；评论链接不降级 PR canonicalUrl
    expect(sanitizePluginViewTabTitle('Action #9001', '#9001', 'GitHub')).toBe('');
    expect(sanitizePluginViewTabTitle('Stack #101', '#101', 'GitHub')).toBe('');
    expect(sanitizePluginViewTabTitle('momentstream/engineering-docs #973', '#973', 'GitHub')).toBe('');
    expect(sanitizePluginViewTabTitle('8a96102 Fix typo', '@8a96102', 'GitHub')).toBe('Fix typo');

    const seeded = upsertPluginViewTab([], {
      pluginId: 'verdor-github',
      viewId: 'pr-momentstream/engineering-docs#973',
      title: 'Langfuse 隔离边界',
      canonicalUrl: 'https://github.com/momentstream/engineering-docs/pull/973',
    });
    const merged = upsertPluginViewTab(seeded.tabs, {
      pluginId: 'verdor-github',
      viewId: 'issue-momentstream/engineering-docs#973#issuecomment-821',
      canonicalUrl: 'https://github.com/momentstream/engineering-docs/issues/973#issuecomment-821',
    });
    expect(merged.tabs[0]?.canonicalUrl).toBe(
      'https://github.com/momentstream/engineering-docs/pull/973',
    );

    // 3. Composer 结构化插件实体兜底零双 ##、零污染文件 mentions[]
    const draft =
      '检查 {{ref:pr:org/repo#973|#973 隔离边界}} 与 {{ref:issue:org/repo#1013|#1013 讨论}}';
    expect(markupToPlainPrompt(draft)).toBe('检查 #973 隔离边界 与 #1013 讨论');
    expect(extractMentionsFromMarkup(draft)).toEqual([]);

    // 4. `/pull/n/files#r*` 与 `#discussion_r*` 归类为 PR + `#event-*` 兼容 REST `ev-*`
    expect(
      parseGitHubEntityUrlWithAnchor('https://github.com/org/repo/pull/123/files#r7001'),
    ).toMatchObject({
      entityKind: 'pr',
      openViewId: 'pr-org/repo#123',
      anchor: { anchorId: 'inline-comment-7001', kind: 'inline_comment', numericId: '7001' },
    });
    expect(
      parseGitHubEntityUrlWithAnchor('https://github.com/org/repo/issues/123#discussion_r7001'),
    ).toMatchObject({
      entityKind: 'pr',
      openViewId: 'pr-org/repo#123',
    });
    expect(
      resolveTimelineJumpTarget(
        { anchorId: 'event-555', kind: 'event', numericId: '555' },
        [{ id: 'ev-555', entryKind: 'event', eventType: 'labeled', actor: 'alice', createdAt: '' }],
      ),
    ).toEqual({ domAnchorId: 'ev-555', entryId: 'ev-555' });

    // 5. Commit 列表行显示 @8a96102 且不重复渲染副标题里的 @8a96102
    const commitHtml = renderToStaticMarkup(
      <SduiHostContext.Provider
        value={{
          pluginId: 'verdor-github',
          workspaceRoot: '/ws/repo',
          sessionId: 's1',
          viewId: 'main',
          slot: 'compact',
          paneIdx: 0,
          edgeChrome: true,
        }}
      >
        <SduiCompactListNode
          node={{ id: 'gh-commit-list', kind: 'compact_list', clientOnly: true }}
          props={{
            items: [
              {
                id: 'commit-org/repo@8a96102',
                kind: 'commit',
                repo: 'org/repo',
                shortSha: '8a96102',
                number: '8a96102',
                title: 'refactor: 抽离签名',
                subtitle: '@8a96102 · alice · 2026-12-30',
                icon: 'commit',
                tone: 'primary',
                badge: 'HEAD',
                pluginEntity: {
                  pluginId: 'verdor-github',
                  canonicalUrl: 'https://github.com/org/repo/commit/8a96102',
                  targetKey: 'commit:org/repo@8a96102',
                  openViewId: 'commit-org/repo@8a96102',
                },
              },
            ],
          }}
          state={{}}
          onStateChange={() => {}}
          onAction={() => true}
        />
      </SduiHostContext.Provider>,
    );
    expect(commitHtml).toContain('@8a96102');
    expect(commitHtml).not.toContain('#8a96102');
    expect(commitHtml).toContain('alice · 2026-12-30');
  });
});
