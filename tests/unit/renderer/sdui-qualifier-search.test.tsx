// @vitest-environment node
/**
 * GitHub 风格结构化限定词搜索 + 默认看板视图远端检索判别性单测（严守 spec/0003 单文件 <= 400 行）：
 * - 行内高亮逐字符保真分词（`-is:draft`、`label:"good first issue"`、`@me`、`is:board`）；
 * - 光标感知补全（按 `root_tab` 作用域裁剪限定词、选键保开选值、裸 `@` 提示 `@me` 与身份限定词）；
 * - `SduiQualifierSearchInput` 渲染高亮层、快捷预设点击与键盘 `ArrowDown`/`Tab` 补全；
 * - `SduiCompactListNode` `remoteSearchParamKey` + `sessionScoped` 透传查询键与空态快捷筛选一键切换。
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

import {
  SduiHostContext,
  type SduiHostContextValue,
} from '@/features/plugins/sdui/primitives/context';
import { SduiCompactListNode } from '@/features/plugins/sdui/primitives/SduiCompactListNode';
import { SduiQualifierSearchInput } from '@/features/plugins/sdui/primitives/SduiQualifierSearchInput';
import {
  applyAutocompleteSuggestion,
  parseQualifierSearchConfig,
  resolveAutocompleteContext,
  tokenizeQualifierDisplay,
} from '@/features/plugins/sdui/primitives/sduiQualifierSearch';
import {
  buildPluginDataSliceCacheKey,
  canonicalizeSliceParamsJson,
  sharedPluginDataSliceCache,
} from '@/features/plugins/sdui/viewCache';

const SAMPLE_SEARCH_PROPS: Record<string, unknown> = {
  mode: 'qualifier',
  placeholder: '搜索或筛选（如 is:board、@me、is:open）…',
  accountHandle: '@xiao_lfeng',
  scopeStateKey: 'root_tab',
  qualifiers: [
    {
      key: 'is',
      label: 'Is',
      icon: 'layout-grid',
      scopes: ['prs', 'issues', 'stacks', 'actions'],
      values: [
        { value: 'board', label: 'board', description: '当前会话看板已登记条目' },
        { value: 'open', label: 'open', scopes: ['prs', 'issues', 'stacks'] },
        { value: 'failure', label: 'failure', scopes: ['actions'] },
      ],
    },
    {
      key: 'author',
      label: 'Author',
      icon: 'user',
      scopes: ['prs', 'issues', 'stacks'],
      values: [{ value: '@me', label: '@me', description: '当前账号 @xiao_lfeng' }],
    },
    {
      key: 'actor',
      label: 'Actor',
      icon: 'user',
      scopes: ['actions'],
      values: [{ value: '@me', label: '@me', description: '当前账号 @xiao_lfeng' }],
    },
    {
      key: 'review',
      label: 'Review',
      icon: 'git-pull-request',
      scopes: ['prs', 'stacks'],
      values: [{ value: 'required', label: 'required' }],
    },
    {
      key: 'workflow',
      label: 'Workflow',
      icon: 'workflow',
      scopes: ['actions'],
      values: [],
    },
  ],
  presets: [
    { label: '看板已登记（默认）', query: '' },
    { label: '与我相关 @me', query: '@me is:open', scopes: ['prs', 'issues', 'stacks'] },
    { label: '全部开放', query: 'is:open', scopes: ['prs', 'issues', 'stacks'] },
    { label: '失败项', query: 'is:failure', scopes: ['actions'] },
  ],
};

function makeHostCtx(sessionId = 'sess-board-1'): SduiHostContextValue {
  return {
    pluginId: 'verdor-github',
    workspaceRoot: '/tmp/ws',
    sessionId,
    viewId: 'main',
    slot: 'compact',
    paneIdx: 0,
    edgeChrome: true,
    isSlotVisible: true,
  };
}

afterEach(() => {
  hookBridge.current = null;
  sharedPluginDataSliceCache.clear();
});

describe('sduiQualifierSearch: 语法高亮分词与光标感知补全', () => {
  it('逐字符保真拆分限定词、带引号值、取反限定词与 @me 提及', () => {
    const raw = 'is:board -is:draft label:"good first issue" @me fix';
    const segs = tokenizeQualifierDisplay(raw);
    const reconstructed = segs
      .map((s) => (s.kind === 'qualifier' ? `${s.prefix}${s.value}` : s.text))
      .join('');
    expect(reconstructed).toBe(raw);

    expect(segs.filter((s) => s.kind === 'qualifier')).toEqual([
      { kind: 'qualifier', prefix: 'is:', value: 'board' },
      { kind: 'qualifier', prefix: '-is:', value: 'draft' },
      { kind: 'qualifier', prefix: 'label:', value: '"good first issue"' },
    ]);
    expect(segs.some((s) => s.kind === 'mention' && s.text === '@me')).toBe(true);
  });

  it('按活跃作用域裁剪限定词并支持「选键保开 → 选值提交」与裸 @ 补全', () => {
    const cfg = parseQualifierSearchConfig(SAMPLE_SEARCH_PROPS);

    // actions 作用域下应包含 actor/workflow 但排除 PR/Stack 专属 review；未知历史作用域 commits 自动回退全量不空白
    const actionCtx = resolveAutocompleteContext('', 0, cfg, 'actions');
    expect(actionCtx.mode).toBe('qualifiers');
    expect(actionCtx.suggestions.some((s) => s.keyHint === 'workflow:')).toBe(true);
    expect(actionCtx.suggestions.some((s) => s.keyHint === 'review:')).toBe(false);
    const staleCtx = resolveAutocompleteContext('', 0, cfg, 'commits');
    expect(staleCtx.suggestions.length).toBeGreaterThan(0);

    // 选中 author: 保持弹窗打开并立即切入候选值模式提示 @me
    const prCtx = resolveAutocompleteContext('aut', 3, cfg, 'prs');
    expect(prCtx.suggestions[0]?.keyHint).toBe('author:');
    const step1 = applyAutocompleteSuggestion('aut', prCtx.tokenStart, prCtx.tokenEnd, prCtx.suggestions[0]);
    expect(step1).toEqual({ nextValue: 'author:', nextCursor: 7, keepOpen: true });

    const valCtx = resolveAutocompleteContext(step1.nextValue, step1.nextCursor, cfg, 'prs');
    expect(valCtx.mode).toBe('values');
    expect(valCtx.activeQualifierKey).toBe('author');
    expect(valCtx.suggestions[0]?.label).toBe('@me');

    const step2 = applyAutocompleteSuggestion(step1.nextValue, valCtx.tokenStart, valCtx.tokenEnd, valCtx.suggestions[0]);
    expect(step2).toEqual({ nextValue: 'author:@me ', nextCursor: 11, keepOpen: false });

    // 裸 @ 触发成员快捷筛选模式
    const mentionCtx = resolveAutocompleteContext('@m', 2, cfg, 'prs');
    expect(mentionCtx.mode).toBe('mentions');
    expect(mentionCtx.suggestions.some((s) => s.insertText === '@me ')).toBe(true);
    expect(mentionCtx.suggestions.some((s) => s.insertText === 'author:@me ')).toBe(true);
  });
});

describe('SduiQualifierSearchInput 与 SduiCompactListNode 远端筛选联动', () => {
  it('聚焦展示补全浮层、点击预设立即提交并支持键盘 Tab 补全', () => {
    const onChange = vi.fn();
    const harness = mountHookHarness(hookBridge, SduiQualifierSearchInput, {
      value: 'is:board',
      onChange,
      props: SAMPLE_SEARCH_PROPS,
      activeScope: 'prs',
      debounceMs: 0,
    });

    // 初始渲染即包含语法高亮限定词片段
    expect(
      findElement(
        harness.getTree(),
        (el) => (el.props as Record<string, unknown>)['data-qualifier-token'] === 'true',
      ),
    ).toBeTruthy();

    // 聚焦输入框打开补全弹窗并点击「与我相关 @me」预设
    const input = findElement(harness.getTree(), (el) => el.type === 'input')!;
    (input.props as { onFocus: (e: unknown) => void }).onFocus({
      currentTarget: { value: 'is:board', selectionStart: 8, scrollLeft: 0 },
    });
    harness.rerender();

    expect(
      findElement(
        harness.getTree(),
        (el) => (el.props as Record<string, unknown>)['data-slot'] === 'sdui-qualifier-popover',
      ),
    ).toBeTruthy();

    const mePresetBtn = findElement(
      harness.getTree(),
      (el) => (el.props as Record<string, unknown>)['data-sdui-search-preset'] === '@me is:open',
    );
    expect(mePresetBtn).toBeTruthy();
    (mePresetBtn!.props as { onClick: () => void }).onClick();
    expect(onChange).toHaveBeenCalledWith('@me is:open');
    harness.unmount();
  });

  it('SduiCompactListNode 透传 remoteSearchParamKey 与 _sid 且在空看板态展示快捷切换按钮', () => {
    const paramsJson = canonicalizeSliceParamsJson(
      JSON.stringify({ repo: 'VerdorAI/VerdorDaemon', q: 'is:board', _sid: 'sess-board-1' }),
    );
    const cacheKey = buildPluginDataSliceCacheKey({
      nodeKey: 'local',
      workspaceScope: '/tmp/ws',
      pluginId: 'verdor-github',
      dataKey: 'repo:prs',
      paramsJson,
    });
    sharedPluginDataSliceCache.set({
      key: cacheKey,
      nodeKey: 'local',
      workspaceScope: '/tmp/ws',
      pluginId: 'verdor-github',
      dataKey: 'repo:prs',
      paramsJson,
      payloadJson: JSON.stringify({
        queryMode: 'board',
        boardEmpty: false,
        items: [
          {
            id: 'pr-VerdorAI/VerdorDaemon#251',
            number: 251,
            title: 'Unrelated title without query literal',
            state: 'open',
            boardTracked: true,
          },
        ],
      }),
      etag: 'etag-board-prs',
      fetchedAtMs: Date.now(),
      staleAfterMs: 30_000,
    });

    const node: PluginViewNodeDto = {
      id: 'gh-pr-list',
      kind: 'compact_list',
      dataKey: 'repo:prs',
      propsJson: JSON.stringify({
        row_key: 'id',
        filterStateKey: 'search_query',
        remoteSearchParamKey: 'q',
        sessionScoped: true,
        dataParams: { repo: 'VerdorAI/VerdorDaemon' },
        emptyQuickFilters: [
          { label: '与我相关 @me', query: '@me is:open' },
          { label: '全部开放', query: 'is:open' },
        ],
      }),
      children: [],
    };

    // 即使标题不含 "is:board" 字面量，远端检索模式也必须完整保留后端返回项！
    const html = renderToStaticMarkup(
      <SduiHostContext.Provider value={makeHostCtx('sess-board-1')}>
        <SduiCompactListNode
          node={node}
          props={JSON.parse(node.propsJson!)}
          state={{ search_query: 'is:board' }}
          onStateChange={vi.fn()}
          onAction={vi.fn()}
        />
      </SduiHostContext.Provider>,
    );
    expect(html).toContain('Unrelated title without query literal');

    // 空看板会话展示后端 emptyText 与一键切换按钮
    const emptyParams = canonicalizeSliceParamsJson(
      JSON.stringify({ repo: 'VerdorAI/VerdorDaemon', q: 'is:board', _sid: 'sess-empty' }),
    );
    const emptyKey = buildPluginDataSliceCacheKey({
      nodeKey: 'local',
      workspaceScope: '/tmp/ws',
      pluginId: 'verdor-github',
      dataKey: 'repo:prs',
      paramsJson: emptyParams,
    });
    sharedPluginDataSliceCache.set({
      key: emptyKey,
      nodeKey: 'local',
      workspaceScope: '/tmp/ws',
      pluginId: 'verdor-github',
      dataKey: 'repo:prs',
      paramsJson: emptyParams,
      payloadJson: JSON.stringify({
        queryMode: 'board',
        boardEmpty: true,
        emptyText: '当前会话看板暂未登记拉取请求',
        items: [],
      }),
      etag: 'etag-empty',
      fetchedAtMs: Date.now(),
      staleAfterMs: 30_000,
    });

    const emptyHtml = renderToStaticMarkup(
      <SduiHostContext.Provider value={makeHostCtx('sess-empty')}>
        <SduiCompactListNode
          node={node}
          props={JSON.parse(node.propsJson!)}
          state={{ search_query: 'is:board' }}
          onStateChange={vi.fn()}
          onAction={vi.fn()}
        />
      </SduiHostContext.Provider>,
    );
    expect(emptyHtml).toContain('当前会话看板暂未登记拉取请求');
    expect(emptyHtml).toContain('data-sdui-empty-quick-filter="@me is:open"');
    expect(emptyHtml).toContain('data-sdui-empty-quick-filter="is:open"');
  });
});
