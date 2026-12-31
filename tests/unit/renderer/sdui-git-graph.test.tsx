// @vitest-environment node
/**
 * SDUI `git_graph` 原语判别性单测（严守 spec/0003 单文件 <= 400 行，对齐 design/0070 原生 Git 历史规范）：
 * - GitHub REST `/pulls/{n}/commits` 从旧到新输入自动拓扑翻转为最新在前，全程单一连续泳道、零重复平行线；
 * - 内部合并分支绘制合法分叉/汇入曲线并在汇聚后收回单泳道；
 * - PR 合入外部主干基线（外部次父不在列表内）保留 `isMerge` 合并环且绝不产生贯穿底部的幽灵重复线，底部基线以 `isTruncatedParent` 短虚线收口；
 * - 搜索态启用线性降级（`linearMode`）；
 * - 镜像双栏模式渲染原生同款顶栏、共享列头（「时间 / 作者 / 提交信息 / 分支 / 提交图 / 哈希」）及 `data-sdui-commit-drill` 0ms 钻取。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluginViewNodeDto } from '@shared/types/index';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useState: ((...a: Parameters<typeof actual.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...a) : actual.useState(...a)) as typeof actual.useState,
    useMemo: ((...a: Parameters<typeof actual.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...a) : actual.useMemo(...a)) as typeof actual.useMemo,
    useCallback: ((...a: Parameters<typeof actual.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...a) : actual.useCallback(...a)) as typeof actual.useCallback,
    useRef: ((...a: Parameters<typeof actual.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...a) : actual.useRef(...a)) as typeof actual.useRef,
    useEffect: ((...a: Parameters<typeof actual.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useEffect(...a)) as typeof actual.useEffect,
    useLayoutEffect: ((...a: Parameters<typeof actual.useLayoutEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useLayoutEffect(...a)) as typeof actual.useLayoutEffect,
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...a) : actual.useContext(...a)) as typeof actual.useContext,
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (s: unknown) => unknown) =>
      selector ? selector(store.getState()) : store.getState();
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import { SduiGitGraphNode } from '@/features/plugins/sdui/primitives/SduiGitGraphNode';
import {
  SduiHostContext,
  type SduiHostContextValue,
} from '@/features/plugins/sdui/primitives/context';
import { SduiNode } from '@/features/plugins/sdui/SduiNode';
import {
  computeSduiCommitGraphRows,
  orderSduiCommits,
  type SduiGitCommitItem,
} from '@/features/plugins/sdui/primitives/sduiGitGraphLayout';

afterEach(() => {
  hookBridge.current = null;
});

describe('sduiGitGraphLayout: 拓扑重排与无幽灵重复线布局', () => {
  it('将从旧到新返回的线性 PR 提交翻转为最新在前，并保持全程单泳道无重复平行线', () => {
    const oldestFirst: SduiGitCommitItem[] = [
      {
        hash: 'c1000001',
        shortHash: 'c100000',
        parentHashes: ['ext_base_000'],
        subject: 'feat: initial step',
        authorName: 'xiaolfeng',
        authorTimeUnix: 1_700_000_100,
      },
      {
        hash: 'c2000002',
        shortHash: 'c200000',
        parentHashes: ['c1000001'],
        subject: 'feat: second step',
        authorName: 'xiaolfeng',
        authorTimeUnix: 1_700_000_200,
      },
      {
        hash: 'c3000003',
        shortHash: 'c300000',
        parentHashes: ['c2000002'],
        subject: 'feat: final tip',
        authorName: 'xiaolfeng',
        authorTimeUnix: 1_700_000_300,
        isHead: true,
        refs: ['feat/demo'],
      },
    ];

    const ordered = orderSduiCommits(oldestFirst, 'topo');
    expect(ordered.map((c) => c.hash)).toEqual(['c3000003', 'c2000002', 'c1000001']);

    const { layouts } = computeSduiCommitGraphRows(ordered);
    expect(layouts).toHaveLength(3);
    // 全部落在第 0 泳道，不存在不断累加的重复平行线
    expect(layouts.every((row) => row.lane === 0 && row.maxLane === 0)).toBe(true);
    // 仅最底部外链基线提交标记截断短虚线
    expect(layouts[0]!.isTruncatedParent).toBe(false);
    expect(layouts[1]!.isTruncatedParent).toBe(false);
    expect(layouts[2]!.isTruncatedParent).toBe(true);
  });

  it('在 PR 合并外部主干基线提交时保留合并标记且不泄漏永久平行幽灵线', () => {
    const commitsWithExternalMerge: SduiGitCommitItem[] = [
      {
        hash: 'c1',
        shortHash: 'c100000',
        parentHashes: ['base_ext'],
        subject: 'feat: base work',
        authorName: 'xiaolfeng',
        authorTimeUnix: 1_700_000_100,
      },
      {
        hash: 'm1',
        shortHash: 'm100000',
        parentHashes: ['c1', 'origin_main_ext'],
        subject: "Merge branch 'main' into feat",
        authorName: 'xiaolfeng',
        authorTimeUnix: 1_700_000_200,
      },
      {
        hash: 'c2',
        shortHash: 'c200000',
        parentHashes: ['m1'],
        subject: 'fix: follow up after merge',
        authorName: 'xiaolfeng',
        authorTimeUnix: 1_700_000_300,
        isHead: true,
      },
    ];

    const ordered = orderSduiCommits(commitsWithExternalMerge, 'topo');
    expect(ordered.map((c) => c.hash)).toEqual(['c2', 'm1', 'c1']);

    const { layouts } = computeSduiCommitGraphRows(ordered);
    expect(layouts[1]!.isMerge).toBe(true);
    expect(layouts[1]!.maxLane).toBe(0);
    expect(layouts[2]!.segments.some((s) => s.kind === 'pass')).toBe(false);
    expect(layouts[2]!.isTruncatedParent).toBe(true);
  });

  it('在 PR 内部真实分叉与合并场景下正确分配多泳道并在汇聚后收回', () => {
    const diamond: SduiGitCommitItem[] = [
      { hash: 'base', shortHash: 'base000', parentHashes: ['ext_root'], subject: 'base', authorName: 'a', authorTimeUnix: 100 },
      { hash: 'left', shortHash: 'left000', parentHashes: ['base'], subject: 'left', authorName: 'a', authorTimeUnix: 200 },
      { hash: 'right', shortHash: 'rght000', parentHashes: ['base'], subject: 'right', authorName: 'b', authorTimeUnix: 250 },
      { hash: 'merge', shortHash: 'mrge000', parentHashes: ['left', 'right'], subject: 'merge', authorName: 'a', authorTimeUnix: 300, isHead: true },
    ];

    const ordered = orderSduiCommits(diamond, 'topo');
    expect(ordered[0]!.hash).toBe('merge');
    expect(ordered[3]!.hash).toBe('base');

    const { layouts } = computeSduiCommitGraphRows(ordered);
    expect(layouts[0]!.isMerge).toBe(true);
    expect(layouts[0]!.segments.some((s) => s.kind === 'fork-out' && s.toLane === 1)).toBe(true);
    expect(layouts[3]!.lane).toBe(0);
    expect(layouts[3]!.isTruncatedParent).toBe(true);
  });

  it('搜索线性降级模式强制全部单列且不渲染跨行连线', () => {
    const items: SduiGitCommitItem[] = [
      { hash: 'a1', shortHash: 'a100000', parentHashes: ['p1', 'p2'], subject: 'merge fix', authorName: 'a', authorTimeUnix: 200 },
      { hash: 'a2', shortHash: 'a200000', parentHashes: ['p3'], subject: 'other fix', authorName: 'a', authorTimeUnix: 100 },
    ];
    const { layouts } = computeSduiCommitGraphRows(items, { linearMode: true });
    expect(layouts.every((r) => r.lane === 0 && r.maxLane === 0 && r.segments.length === 0)).toBe(true);
    expect(layouts[0]!.isMerge).toBe(true);
  });
});

describe('SduiGitGraphNode 原生镜像双栏渲染与交互', () => {
  it('镜像双栏渲染与原生 Git 历史一致的顶栏、共享列头、右对齐提交信息及 0ms 钻取按钮', () => {
    const onStateChange = vi.fn();
    const onAction = vi.fn();
    const node: PluginViewNodeDto = {
      id: 'pr-commits-graph',
      kind: 'git_graph',
      propsJson: JSON.stringify({
        mode: 'mirrored',
        openViewIdPrefix: 'commit-VerdorAI/VerdorDaemon@',
        commits: [
          {
            hash: 'aaaa1111bbbb',
            shortHash: 'aaaa111',
            parentHashes: ['ext00000000'],
            subject: 'docs: older commit',
            authorName: 'xiaolfeng',
            authorTimeUnix: Math.floor(Date.now() / 1000) - 7200,
          },
          {
            hash: '951e094abcdef',
            shortHash: '951e094',
            parentHashes: ['aaaa1111bbbb'],
            subject: 'feat: open plugin rside v2',
            authorName: 'XiaoLFeng',
            authorTimeUnix: Math.floor(Date.now() / 1000) - 3600,
            isHead: true,
            refs: ['feat/v2'],
          },
        ],
      }),
      children: [],
    };
    const parsedProps = JSON.parse(node.propsJson!);

    const html = renderToStaticMarkup(
      <SduiGitGraphNode
        node={node}
        props={parsedProps}
        state={{}}
        onStateChange={onStateChange}
        onAction={onAction}
      />,
    );

    expect(html).toContain('data-slot="sdui-git-graph-toolbar"');
    expect(html).toContain('data-slot="sdui-git-graph-column-header"');
    expect(html).toContain('data-slot="sdui-git-graph-sort-topo"');
    expect(html).toContain('data-slot="sdui-git-graph-sort-date"');
    expect(html).toContain('data-slot="sdui-git-graph-search-input"');
    expect(html).toContain('data-slot="sdui-git-graph-row-info"');
    expect(html).toContain('data-slot="sdui-git-graph-row-graph"');
    expect(html).toContain('feat/v2');
    // 最新提交必须排在较旧提交前面
    expect(html.indexOf('951e094')).toBeLessThan(html.indexOf('aaaa111'));

    // 校验短哈希钻取按钮可触发 open_sheet
    const harness = mountHookHarness(hookBridge, SduiGitGraphNode, {
      node,
      props: parsedProps,
      state: {},
      onStateChange,
      onAction,
    });
    const drillBtn = findElement(
      harness.getTree(),
      (el) => el.props?.['data-sdui-commit-drill'] === '951e094abcdef',
    );
    expect(drillBtn).not.toBeNull();
    (drillBtn!.props.onClick as (e: { stopPropagation: () => void }) => void)({
      stopPropagation: () => {},
    });
    expect(onAction).toHaveBeenCalledWith(
      expect.objectContaining({
        actionKind: 'open_sheet',
        payloadJson: expect.stringContaining('"viewId":"commit-VerdorAI/VerdorDaemon@951e094"'),
      }),
    );
    harness.unmount();
  });

  it('注入右侧 :rail 导航头时合并为统一两栏布局，且 railHeaderOnly 仅提取顶部导航控件', () => {
    const railDocRoot: PluginViewNodeDto = {
      id: 'gh-pr-rail-root',
      kind: 'stack',
      children: [
        { id: 'gh-pr-rail-toolbar', kind: 'toolbar', label: '返回列表', children: [] },
        {
          id: 'gh-pr-detail-tabs',
          kind: 'segmented',
          stateKey: 'detail_tab',
          propsJson: JSON.stringify({
            options: [
              { value: 'overview', label: '概览' },
              { value: 'commits', label: '提交' },
            ],
          }),
          children: [],
        },
        { id: 'gh-pr-detail-tabs-divider', kind: 'divider', children: [] },
        {
          id: 'gh-pr-commits-rail-info',
          kind: 'text',
          visibleWhen: "state.detail_tab == 'commits'",
          text: 'SHOULD_NOT_RENDER_IN_HEADER',
          children: [],
        },
      ],
    };

    const railHeaderCtx: SduiHostContextValue = {
      pluginId: 'verdor-github',
      workspaceRoot: '/tmp/ws',
      sessionId: 's1',
      viewId: 'pr-1:rail',
      slot: 'compact',
      paneIdx: 0,
      edgeChrome: true,
      railHeaderOnly: true,
    };

    const headerHtml = renderToStaticMarkup(
      <SduiHostContext.Provider value={railHeaderCtx}>
        <SduiNode
          node={railDocRoot}
          isRoot
          state={{ detail_tab: 'commits' }}
          onStateChange={vi.fn()}
          onAction={vi.fn()}
        />
      </SduiHostContext.Provider>,
    );
    expect(headerHtml).toContain('data-rail-header-only="true"');
    expect(headerHtml).toContain('gh-pr-rail-toolbar');
    expect(headerHtml).toContain('gh-pr-detail-tabs');
    expect(headerHtml).not.toContain('SHOULD_NOT_RENDER_IN_HEADER');

    const unifiedCtx: SduiHostContextValue = {
      pluginId: 'verdor-github',
      workspaceRoot: '/tmp/ws',
      sessionId: 's1',
      viewId: 'pr-1',
      slot: 'sheet',
      paneIdx: 0,
      edgeChrome: true,
      mirroredSplitRightWidthPx: 304,
      mirroredSplitRightHeader: <div data-testid="mock-rail-hdr">RAIL_HDR</div>,
    };
    const graphNode: PluginViewNodeDto = {
      id: 'pr-commits-graph',
      kind: 'git_graph',
      propsJson: JSON.stringify({
        mode: 'mirrored',
        commits: [
          {
            hash: '951e094abcdef',
            shortHash: '951e094',
            parentHashes: ['aaaa1111'],
            subject: 'feat: unified split',
            authorName: 'xiaolfeng',
            isHead: true,
          },
        ],
      }),
      children: [],
    };
    const unifiedHtml = renderToStaticMarkup(
      <SduiHostContext.Provider value={unifiedCtx}>
        <SduiGitGraphNode
          node={graphNode}
          props={JSON.parse(graphNode.propsJson!)}
          state={{}}
          onStateChange={vi.fn()}
          onAction={vi.fn()}
        />
      </SduiHostContext.Provider>,
    );
    expect(unifiedHtml).toContain('data-unified-split="true"');
    expect(unifiedHtml).toContain('data-slot="sdui-git-graph-split-header"');
    expect(unifiedHtml).toContain('data-slot="sdui-git-graph-split-right-header"');
    expect(unifiedHtml).toContain('RAIL_HDR');
    expect(unifiedHtml).toContain('width:304px');
  });
});
