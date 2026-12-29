// @vitest-environment node
/**
 * Carbon 审计回归测试（严守 `spec/0003` 单文件 <= 400 行）：
 * 1. P0-1：`SduiSidebarPickerPopover` 缺省空数组参数 + 父级重渲染下绝不触发无限重渲染且保留搜索词与勾选草稿；
 * 2. P0-2：`SduiCommentThreadNode` 跨 PR 导航自动退出行内编辑并释放 `reportInlineEditing(false)`，杜绝跨实体错写；
 * 3. P1-2 / P1-3：Team 审阅者 REST 短 slug（`"core"`）可正常取消勾选产生 `removeTeams`，且 PR 作者不出现在审阅者候选中；
 * 4. P1-5：`SduiQualifierSearchInput` 在中文输入法 `isComposing === true` 期间放行按键不劫持选词。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginViewNodeDto } from '@shared/types/index';
import type { LiveBoardStatusItem } from '@/entities/live-overview';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const a = await vi.importActual<typeof import('react')>('react');
  const w: typeof a = {
    ...a,
    useState: ((...x: Parameters<typeof a.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...x) : a.useState(...x)) as typeof a.useState,
    useMemo: ((...x: Parameters<typeof a.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...x) : a.useMemo(...x)) as typeof a.useMemo,
    useCallback: ((...x: Parameters<typeof a.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...x) : a.useCallback(...x)) as typeof a.useCallback,
    useRef: ((...x: Parameters<typeof a.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...x) : a.useRef(...x)) as typeof a.useRef,
    useEffect: ((...x: Parameters<typeof a.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...x) : a.useEffect(...x)) as typeof a.useEffect,
    useLayoutEffect: ((...x: Parameters<typeof a.useLayoutEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...x) : a.useLayoutEffect(...x)) as typeof a.useLayoutEffect,
    useContext: ((...x: Parameters<typeof a.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...x) : a.useContext(...x)) as typeof a.useContext,
  };
  return { ...w, default: w };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((init?: unknown) => {
    if (typeof init !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(init as never);
    return Object.assign(
      (sel?: (s: unknown) => unknown) => (sel ? sel(store.getState()) : store.getState()),
      store,
    );
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import { changeRendererLanguage, rendererI18n } from '@/i18n';
import * as sduiContext from '@/features/plugins/sdui/primitives/context';
import { SduiCommentThreadNode } from '@/features/plugins/sdui/primitives/SduiCommentThreadNode';
import { SduiSidebarPickerPopover } from '@/features/plugins/sdui/primitives/SduiEntitySidebarPickers';
import { SduiQualifierSearchInput } from '@/features/plugins/sdui/primitives/SduiQualifierSearchInput';
import { PluginStatusCard } from '@/features/right-side/board/PluginStatusCard';
import { SheetExpandContext } from '@/features/right-side/sheetExpandPhase';

function makeNode(
  partial: Partial<PluginViewNodeDto> & Pick<PluginViewNodeDto, 'id' | 'kind'>,
): PluginViewNodeDto {
  return {
    label: '',
    text: '',
    tone: 'default',
    surface: 'base',
    visibleWhen: '',
    disabledWhen: '',
    stateKey: '',
    actionId: '',
    actionKind: '',
    actionPayloadJson: '',
    propsJson: '{}',
    clientOnly: false,
    linkTargetId: '',
    optimisticSheetJson: '',
    dataKey: '',
    children: [],
    ...partial,
  };
}

function withHostContext<T>(
  overrides: Partial<sduiContext.SduiHostContextValue>,
  fn: () => T,
): T {
  const hostCtx = sduiContext.SduiHostContext as unknown as {
    _currentValue: sduiContext.SduiHostContextValue;
  };
  const sheetCtx = SheetExpandContext as unknown as {
    _currentValue: { phase: string; contentReady: boolean; isExpanding: boolean };
  };
  const prevHost = hostCtx._currentValue;
  const prevSheet = sheetCtx._currentValue;
  hostCtx._currentValue = {
    pluginId: 'verdor-github',
    workspaceRoot: '/ws/repo',
    sessionId: 'sess-1',
    viewId: 'pr-VerdorAI/VerdorDesktop#42',
    slot: 'sheet',
    paneIdx: 0,
    edgeChrome: true,
    isSlotVisible: true,
    ...overrides,
  };
  sheetCtx._currentValue = { phase: 'ready', contentReady: true, isExpanding: false };
  try {
    return fn();
  } finally {
    hostCtx._currentValue = prevHost;
    sheetCtx._currentValue = prevSheet;
  }
}

describe('Carbon audit regressions', () => {
  beforeEach(async () => {
    await changeRendererLanguage('zh-CN');
  });

  afterEach(() => {
    hookBridge.current = null;
    vi.restoreAllMocks();
  });

  it('P0-1 & P1-2/P1-3: SduiSidebarPickerPopover preserves search/draft across parent rerenders, filters out PR author, and cleanly removes REST short-slug team reviewers', async () => {
    vi.spyOn(sduiContext, 'useSduiDataSlice').mockReturnValue({
      data: {
        users: [{ login: 'author-me' }, { login: 'alice' }],
        teams: [{ slug: 'core', combinedSlug: 'VerdorAI/core', name: 'Core' }],
      },
      loading: false,
      reload: () => {},
    });
    const onAction = vi.fn(async () => true);

    const baseProps = {
      kind: 'reviewers' as const,
      repo: 'VerdorAI/VerdorDesktop',
      number: 42,
      actionId: 'update_entity_reviewers',
      metadataOptionsDataKey: 'repo:VerdorAI/VerdorDesktop:metadata_options',
      selectedValues: [] as string[],
      selectedTeamValues: ['core'], // REST 短 slug
      excludeLogins: ['author-me'],
      onAction,
    };

    const harness = withHostContext({}, () =>
      mountHookHarness(hookBridge, SduiSidebarPickerPopover, baseProps),
    );
    let tree = harness.getTree();

    // 模拟 Popover 打开（onOpenChange(true)）
    const popoverRoot = findElement(tree, (el) => typeof el.props.onOpenChange === 'function');
    expect(popoverRoot).toBeTruthy();
    (popoverRoot!.props.onOpenChange as (next: boolean) => void)(true);
    tree = withHostContext({}, () => harness.rerender(baseProps));

    // PR 作者 author-me 必须被排除，防止 422
    expect(findElement(tree, (el) => el.props['data-sdui-picker-option'] === 'author-me')).toBeNull();
    expect(findElement(tree, (el) => el.props['data-sdui-picker-option'] === 'alice')).toBeTruthy();

    // 输入搜索词并勾选移除 REST 短 slug 团队 core
    const searchInput = findElement(tree, (el) => el.props['data-sdui-picker-search'] === 'reviewers');
    (searchInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'core' },
    });
    const teamBtn = findElement(
      tree,
      (el) => el.props['data-sdui-picker-option'] === 'team:VerdorAI/core',
    );
    expect(teamBtn).toBeTruthy();
    (teamBtn!.props.onClick as () => void)();

    // 父组件以全新数组引用重渲染：搜索词与取消勾选草稿都必须完好保留，且绝不死循环
    tree = withHostContext({}, () =>
      harness.rerender({
        ...baseProps,
        selectedValues: [],
        selectedTeamValues: ['core'],
      }),
    );
    const searchAfter = findElement(tree, (el) => el.props['data-sdui-picker-search'] === 'reviewers');
    expect(searchAfter?.props.value).toBe('core');

    const applyBtn = findElement(tree, (el) => el.props['data-sdui-picker-apply'] === 'reviewers');
    expect(applyBtn?.props.disabled).toBe(false);
    await (applyBtn!.props.onClick as () => Promise<void>)();
    harness.unmount();

    expect(onAction).toHaveBeenCalledWith({
      actionId: 'update_entity_reviewers',
      actionKind: 'call_plugin_action',
      payloadJson: JSON.stringify({
        repo: 'VerdorAI/VerdorDesktop',
        number: 42,
        add: [],
        remove: [],
        addTeams: [],
        removeTeams: ['VerdorAI/core'],
      }),
    });
  });

  it('P0-2: SduiCommentThreadNode exits inline editing and releases reportInlineEditing when navigating to another PR', () => {
    const reportInlineEditing = vi.fn();
    const node = makeNode({ id: 'thread-nav', kind: 'comment_thread' });
    const makeProps = (num: number, title: string): Record<string, unknown> => ({
      entityKind: 'pr',
      repo: 'VerdorAI/VerdorDesktop',
      number: num,
      state: 'open',
      title,
      bodyAuthor: 'konata',
      bodyMarkdown: `Body #${num}`,
      bodyRaw: `Body #${num}`,
      editContentActionId: 'update_entity_content',
    });

    const harness = withHostContext(
      { viewId: 'pr-VerdorAI/VerdorDesktop#42', reportInlineEditing },
      () =>
        mountHookHarness(hookBridge, SduiCommentThreadNode, {
          node,
          props: makeProps(42, 'PR 42 Title'),
          state: {},
          onStateChange: () => {},
          onAction: () => true,
        }),
    );
    let tree = harness.getTree();
    const editBtn = findElement(tree, (el) => el.props['data-sdui-edit-content-btn'] === 'true');
    (editBtn!.props.onClick as () => void)();
    tree = withHostContext({ viewId: 'pr-VerdorAI/VerdorDesktop#42', reportInlineEditing }, () =>
      harness.rerender(),
    );
    expect(findElement(tree, (el) => el.props['data-sdui-edit-title-input'] === 'true')).toBeTruthy();

    // 导航切换至 PR #99：必须自动退出编辑态并释放 reportInlineEditing(false)
    tree = withHostContext({ viewId: 'pr-VerdorAI/VerdorDesktop#99', reportInlineEditing }, () =>
      harness.rerender({
        node,
        props: makeProps(99, 'PR 99 Title'),
        state: {},
        onStateChange: () => {},
        onAction: () => true,
      }),
    );
    tree = withHostContext({ viewId: 'pr-VerdorAI/VerdorDesktop#99', reportInlineEditing }, () =>
      harness.rerender(),
    );
    expect(findElement(tree, (el) => el.props['data-sdui-edit-title-input'] === 'true')).toBeNull();
    expect(reportInlineEditing).toHaveBeenLastCalledWith(false);
    harness.unmount();
  });

  it('P1-5: SduiQualifierSearchInput ignores Enter/Arrow keys while IME is composing', () => {
    const onChange = vi.fn();
    const harness = withHostContext({}, () =>
      mountHookHarness(hookBridge, SduiQualifierSearchInput, {
        value: '',
        onChange,
        props: { qualifiers: [{ key: 'is', label: 'Is', values: [{ value: 'open', label: 'open' }] }] },
        activeScope: 'prs',
      }),
    );
    const tree = harness.getTree();
    const input = findElement(tree, (el) => el.type === 'input');
    expect(input).toBeTruthy();
    const preventDefault = vi.fn();
    (input!.props.onKeyDown as (e: unknown) => void)({
      key: 'Enter',
      keyCode: 229,
      nativeEvent: { isComposing: true },
      preventDefault,
    });
    expect(preventDefault).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    harness.unmount();
  });

  it('PluginStatusCard renders semantic colored leading icons, @author, compact CI status without redundant open/draft pills', () => {
    const items: LiveBoardStatusItem[] = [
      {
        pluginId: 'verdor-github',
        pluginDisplayName: 'GitHub',
        id: 'pr:momentstream/switchboard#607',
        label: '#607 feat(media): dual path',
        value: '✓ 3/3',
        tone: 'primary',
        detail: 'momentstream/switchboard · @xiaolfeng · 人工登记',
        actionId: '',
        lifecycle: 'active',
        trackSource: 'manual',
        icon: 'pr-open',
        openViewId: 'pr-momentstream/switchboard#607',
        openSheet: true,
        removable: true,
      },
      {
        pluginId: 'verdor-github',
        pluginDisplayName: 'GitHub',
        id: 'pr:momentstream/gitops#3983',
        label: '#3983 chore(billing): draft',
        value: '',
        tone: 'muted',
        detail: 'momentstream/gitops · @konata · 人工登记',
        actionId: '',
        lifecycle: 'active',
        trackSource: 'manual',
        icon: 'pr-draft',
        openViewId: 'pr-momentstream/gitops#3983',
        openSheet: true,
        removable: true,
      },
      {
        pluginId: 'verdor-github',
        pluginDisplayName: 'GitHub',
        id: 'pr:momentstream/switchboard#608',
        label: '#608 fix(ci): failing',
        value: '✕ 1/2',
        tone: 'destructive',
        detail: 'momentstream/switchboard · @alice · 人工登记',
        actionId: '',
        lifecycle: 'active',
        trackSource: 'manual',
        icon: 'pr-open',
        openViewId: 'pr-momentstream/switchboard#608',
        openSheet: true,
        removable: true,
      },
    ];
    const html = renderToStaticMarkup(
      React.createElement(
        I18nextProvider,
        { i18n: rendererI18n },
        React.createElement(PluginStatusCard, {
          items,
          workspaceRoot: '/ws/repo',
          sessionId: 'sess-1',
          statusLimit: 5,
        }),
      ),
    );
    expect(html).toContain('text-[var(--verdor-done)]');
    expect(html).toContain('@xiaolfeng');
    expect(html).toContain('@konata');
    expect(html).toContain('data-slot="board-status-ci"');
    expect(html).toContain('data-ci-state="success"');
    expect(html).toContain('3/3');
    expect(html).toContain('data-ci-state="failure"');
    expect(html).toContain('1/2');
    expect(html).not.toContain('开放中');
    expect(html).not.toContain('草稿');
  });
});
