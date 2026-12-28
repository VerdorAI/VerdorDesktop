// @vitest-environment node
/**
 * `plan/0099` / `design/0078` v2.2 判别性单元测试（严守 `spec/0003` 单文件 <= 400 行）：
 * 1. `SduiCommentThreadNode` / `SduiThreadReviewCard` 四态审阅卡（空正文紧凑态、撤销人、行批注展开跳「变更」）；
 * 2. `SduiDiffViewerNode` 挂载初始 `active_file` 与异步切片就绪自动 `instant` 滚动定位（P0-1）；
 * 3. `SduiThreadCommitGroup` 超 5 条折叠展开、优先 `open_sheet` 0ms 下钻及无前缀回退带 `repo`；
 * 4. `SduiThreadStatusEventRow` 删线改标题、彩色标签、`force_pushed`/`base_ref_changed` 缺省字段无空箭头与 `cross_referenced` 直开；
 * 5. 筛选隐藏锚点目录跳转自动切回 `"all"`、无评论有状态流不误显空态、旧 `comments[]` 兼容与 `pairedDoc` 保护（P1-5）；
 * 6. `SduiEntitySidebarNode` 审阅者有效锚点可点 vs 截断/待审阅静态行、动态目录、双语零裸键与零外链头像 `<img>`。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { PluginViewDocumentDto, PluginViewNodeDto } from '@shared/types/index';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const a = await vi.importActual<typeof import('react')>('react');
  const w: typeof a = {
    ...a,
    useState: ((...x: Parameters<typeof a.useState>) => (hookBridge.current ? hookBridge.current.useState(...x) : a.useState(...x))) as typeof a.useState,
    useMemo: ((...x: Parameters<typeof a.useMemo>) => (hookBridge.current ? hookBridge.current.useMemo(...x) : a.useMemo(...x))) as typeof a.useMemo,
    useCallback: ((...x: Parameters<typeof a.useCallback>) => (hookBridge.current ? hookBridge.current.useCallback(...x) : a.useCallback(...x))) as typeof a.useCallback,
    useRef: ((...x: Parameters<typeof a.useRef>) => (hookBridge.current ? hookBridge.current.useRef(...x) : a.useRef(...x))) as typeof a.useRef,
    useEffect: ((...x: Parameters<typeof a.useEffect>) => (hookBridge.current ? hookBridge.current.useEffect(...x) : a.useEffect(...x))) as typeof a.useEffect,
    useLayoutEffect: ((...x: Parameters<typeof a.useLayoutEffect>) => (hookBridge.current ? hookBridge.current.useEffect(...x) : a.useLayoutEffect(...x))) as typeof a.useLayoutEffect,
    useContext: ((...x: Parameters<typeof a.useContext>) => (hookBridge.current ? hookBridge.current.useContext(...x) : a.useContext(...x))) as typeof a.useContext,
  };
  return { ...w, default: w };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((init?: unknown) => {
    if (typeof init !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(init as never);
    return Object.assign((sel?: (s: unknown) => unknown) => (sel ? sel(store.getState()) : store.getState()), store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import { changeRendererLanguage, rendererI18n } from '@/i18n';
import * as sduiContext from '@/features/plugins/sdui/primitives/context';
import { SDUI_THREAD_JUMP_EVENT, SduiCommentThreadNode, type SduiThreadJumpEventDetail } from '@/features/plugins/sdui/primitives/SduiCommentThreadNode';
import { SDUI_DIFF_JUMP_EVENT, SduiDiffViewerNode, type SduiDiffJumpEventDetail } from '@/features/plugins/sdui/primitives/SduiDiffViewerNode';
import { SduiEntitySidebarNode } from '@/features/plugins/sdui/primitives/SduiEntitySidebarNode';
import { SduiThreadCommitGroup, SduiThreadReviewCard, type NormalizedCommitGroupTimelineEntry, type NormalizedReviewTimelineEntry } from '@/features/plugins/sdui/primitives/SduiThreadTimelineParts';
import { buildPluginViewCacheKey, sharedPluginViewCache } from '@/features/plugins/sdui/viewCache';
import { SheetExpandContext } from '@/features/right-side/sheetExpandPhase';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform';
import { registerActiveSessionIdGetter } from '@/stores/activeSessionBridge';
import { usePluginStore } from '@/stores/plugin.store';

const SAFE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const HOST_CTX: sduiContext.SduiHostContextValue = {
  pluginId: 'verdor-github', workspaceRoot: '/ws/repo', sessionId: 'sess-1',
  viewId: 'pr-VerdorAI/VerdorDesktop#99', slot: 'sheet', paneIdx: 0, edgeChrome: true, isSlotVisible: true,
};

function makeNode(
  partial: Partial<PluginViewNodeDto> & Pick<PluginViewNodeDto, 'id' | 'kind'>,
): PluginViewNodeDto {
  return {
    label: '', text: '', tone: 'default', surface: 'base', visibleWhen: '', disabledWhen: '',
    stateKey: '', actionId: '', actionKind: '', actionPayloadJson: '', propsJson: '{}',
    clientOnly: false, linkTargetId: '', optimisticSheetJson: '', dataKey: '', children: [],
    ...partial,
  };
}

function withContext<T>(fn: () => T): T {
  const hostCtx = sduiContext.SduiHostContext as unknown as { _currentValue: sduiContext.SduiHostContextValue };
  const sheetCtx = SheetExpandContext as unknown as { _currentValue: { phase: string; contentReady: boolean; isExpanding: boolean } };
  const prevHost = hostCtx._currentValue;
  const prevSheet = sheetCtx._currentValue;
  hostCtx._currentValue = HOST_CTX;
  sheetCtx._currentValue = { phase: 'ready', contentReady: true, isExpanding: false };
  try {
    return fn();
  } finally {
    hostCtx._currentValue = prevHost;
    sheetCtx._currentValue = prevSheet;
  }
}

function renderWithI18n(el: React.ReactElement): string {
  return renderToStaticMarkup(React.createElement(I18nextProvider, { i18n: rendererI18n }, el));
}

function mockSlice(data: unknown, loading = false) {
  return vi.spyOn(sduiContext, 'useSduiDataSlice').mockReturnValue({
    data, loading, errorReason: '', errorDetail: '', reload: vi.fn(),
  });
}

describe('plan/0099 · PR/Issue 审阅裁决、活动状态流与跨槽位交互闭环', () => {
  const prevWindow = globalThis.window;

  beforeEach(() => {
    sharedPluginViewCache.clear();
    usePluginStore.getState().reset();
    registerActiveSessionIdGetter(() => 'sess-1');
  });

  afterEach(async () => {
    hookBridge.current = null;
    vi.restoreAllMocks();
    resetVerdorClientForTests();
    (globalThis as { window?: unknown }).window = prevWindow;
    await changeRendererLanguage('zh-CN', 'zh-CN');
  });

  it('审阅卡支持四态语义、空正文紧凑态、撤销说明与行批注展开跳往「变更」Tab', () => {
    const winTarget = new EventTarget();
    (globalThis as { window?: unknown }).window = winTarget;
    const jumpedDiffs: SduiDiffJumpEventDetail[] = [];
    winTarget.addEventListener(SDUI_DIFF_JUMP_EVENT, (ev) => {
      jumpedDiffs.push((ev as CustomEvent<SduiDiffJumpEventDetail>).detail);
    });

    const reviewWithInline: NormalizedReviewTimelineEntry = {
      id: 'rev-changes', entryKind: 'review', author: 'alice', state: 'changes_requested',
      body: '请处理空指针边界。',
      inlineComments: [{ id: 'ic-1', path: 'src/core/parser.ts', line: 42, body: '此处需判空', resolved: true, outdated: true }],
    };
    const onJump = vi.fn();
    const revHarness = withContext(() =>
      mountHookHarness(hookBridge, SduiThreadReviewCard, {
        entry: reviewWithInline, highlighted: false, canJumpToDiff: true, onJumpToDiffFile: onJump,
      }),
    );
    const toggleBtn = findElement(revHarness.getTree(), (el) => el.props['data-sdui-review-inline-toggle'] === 'rev-changes');
    expect(findElement(revHarness.getTree(), (el) => el.props['data-sdui-review-inline-jump'] === 'src/core/parser.ts')).toBeNull();
    (toggleBtn!.props.onClick as () => void)();
    const jumpBtn = findElement(withContext(() => revHarness.rerender()), (el) => el.props['data-sdui-review-inline-jump'] === 'src/core/parser.ts');
    (jumpBtn!.props.onClick as () => void)();
    expect(onJump).toHaveBeenCalledWith('src/core/parser.ts');
    revHarness.unmount();

    mockSlice({
      entityKind: 'pr', state: 'open', title: 'Review timeline', number: 99,
      bodyAuthor: 'xiaolfeng', bodyMarkdown: 'PR description',
      timeline: [
        { id: 'rev-ok', entryKind: 'review', author: 'bob', state: 'approved' },
        reviewWithInline,
        { id: 'rev-dis', entryKind: 'review', author: 'carol', state: 'dismissed', dismissedBy: 'xiaolfeng', dismissalMessage: '已过时' },
        { id: 'rev-cm', entryKind: 'review', author: 'dave', state: 'commented', body: '整体清晰' },
      ],
    });
    const onStateChange = vi.fn();
    const threadHarness = withContext(() =>
      mountHookHarness(hookBridge, SduiCommentThreadNode, {
        node: makeNode({ id: 'pr-thread', kind: 'comment_thread', dataKey: 'pr:a/b#99:discussion' }),
        props: { diffTabStateKey: 'detail_tab', diffTabValue: 'changes', diffFileStateKey: 'active_file', diffTargetId: 'pr-diff-viewer' },
        state: {}, onStateChange, onAction: vi.fn(async () => true),
      }),
    );
    const reviewEl = findElement(threadHarness.getTree(), (el) => (el.props.entry as { id?: string } | undefined)?.id === 'rev-changes');
    (reviewEl!.props.onJumpToDiffFile as (p: string) => void)('src/core/parser.ts');
    expect(onStateChange).toHaveBeenCalledWith('active_file', 'src/core/parser.ts');
    expect(onStateChange).toHaveBeenCalledWith('detail_tab', 'changes');
    expect(jumpedDiffs).toEqual([{ targetId: 'pr-diff-viewer', path: 'src/core/parser.ts' }]);
    threadHarness.unmount();

    const html = renderWithI18n(React.createElement(SduiCommentThreadNode, {
      node: makeNode({ id: 'pr-thread', kind: 'comment_thread', dataKey: 'pr:a/b#99:discussion' }),
      props: { diffTabStateKey: 'detail_tab', diffFileStateKey: 'active_file' },
      state: {}, onStateChange: vi.fn(), onAction: vi.fn(async () => true),
    }));
    expect(html).toContain('data-review-state="approved" data-review-compact="true"');
    expect(html).toContain('由 @xiaolfeng 撤销');
    expect(html).toContain('已过时');
    expect(html).toContain('附带 1 条代码行批注');
  });

  it('SduiDiffViewerNode 挂载初始 active_file 与异步切片就绪后自动触发 instant 滚动定位（P0-1）', () => {
    const winTarget = new EventTarget();
    (globalThis as { window?: unknown }).window = winTarget;
    let sliceState: { data: unknown; loading: boolean } = { data: { files: [] }, loading: true };
    vi.spyOn(sduiContext, 'useSduiDataSlice').mockImplementation(() => ({
      ...sliceState, errorReason: '', errorDetail: '', reload: vi.fn(),
    }));
    const h = withContext(() => mountHookHarness(hookBridge, SduiDiffViewerNode, {
      node: makeNode({ id: 'pr-diff-viewer', kind: 'diff_viewer', stateKey: 'active_file', dataKey: 'pr:a/b#99:files' }),
      props: { repo: 'VerdorAI/VerdorDesktop', targetNumber: 99 },
      state: { active_file: 'src/second.ts' }, onStateChange: vi.fn(), onAction: vi.fn(async () => true),
    }));
    winTarget.dispatchEvent(new CustomEvent<SduiDiffJumpEventDetail>(SDUI_DIFF_JUMP_EVENT, {
      detail: { targetId: 'pr-diff-viewer', path: 'src/third.ts' },
    }));
    const scrollSpy = vi.fn();
    sliceState = {
      loading: false,
      data: { files: [{ path: 'src/first.ts', status: 'M' }, { path: 'src/second.ts', status: 'M' }, { path: 'src/third.ts', status: 'A' }] },
    };
    const tree = withContext(() => h.rerender());
    const thirdSection = findElement(tree, (el) => (el.props.file as { path?: string } | undefined)?.path === 'src/third.ts');
    expect(thirdSection).not.toBeNull();
    (thirdSection!.props.onAttachSection as (p: string, el: HTMLElement | null) => void)(
      'src/third.ts', { scrollIntoView: scrollSpy } as unknown as HTMLElement,
    );
    withContext(() => h.rerender());
    expect(scrollSpy).toHaveBeenCalledTimes(1);
    expect(scrollSpy).toHaveBeenCalledWith({ block: 'start', behavior: 'instant' });
    h.unmount();
  });

  it('commit_group 超 5 条折叠展开，优先 open_sheet 0ms 下钻且无前缀回退 call_plugin_action 带 repo', () => {
    const groupEntry: NormalizedCommitGroupTimelineEntry = {
      id: 'cg-1', entryKind: 'commit_group', actor: 'xiaolfeng',
      commits: Array.from({ length: 6 }, (_, i) => ({
        sha: `abc000${i}9999999`, shortSha: `abc000${i}`, message: `feat: step ${i + 1}`,
        author: 'xiaolfeng', statusTone: i === 5 ? ('done' as const) : undefined,
      })),
    };
    const onDrill = vi.fn();
    const cgHarness = withContext(() => mountHookHarness(hookBridge, SduiThreadCommitGroup, {
      entry: groupEntry, highlighted: false, canDrillCommit: true, onDrillCommit: onDrill,
    }));
    expect(findElement(cgHarness.getTree(), (el) => el.props['data-sdui-commit-sha'] === 'abc0002')).toBeNull();
    (findElement(cgHarness.getTree(), (el) => el.props['data-sdui-commit-group-toggle'] === 'cg-1')!.props.onClick as () => void)();
    (findElement(withContext(() => cgHarness.rerender()), (el) => el.props['data-sdui-commit-sha'] === 'abc0002')!.props.onClick as () => void)();
    expect(onDrill).toHaveBeenCalledWith(expect.objectContaining({ sha: 'abc00029999999', shortSha: 'abc0002' }));
    cgHarness.unmount();

    mockSlice({ repo: 'VerdorAI/VerdorDesktop', timeline: [groupEntry] });
    const runDrill = (props: Record<string, unknown>) => {
      const onAction = vi.fn<sduiContext.SduiActionHandler>(async () => true);
      const h = withContext(() => mountHookHarness(hookBridge, SduiCommentThreadNode, {
        node: makeNode({ id: 't', kind: 'comment_thread', dataKey: 'pr:d' }),
        props, state: {}, onStateChange: vi.fn(), onAction,
      }));
      const cgNode = findElement(h.getTree(), (el) => (el.props.entry as { id?: string } | undefined)?.id === 'cg-1');
      (cgNode!.props.onDrillCommit as (t: { sha: string; shortSha: string; message?: string }) => void)({
        sha: 'abc00009999999', shortSha: 'abc0000', message: 'feat: step 1',
      });
      h.unmount();
      return onAction.mock.calls[0]![0];
    };
    const fastCall = runDrill({ commitViewIdPrefix: 'commit-VerdorAI/VerdorDesktop@', commitDrillActionId: 'drill_commit' });
    expect(fastCall.actionKind).toBe('open_sheet');
    expect(JSON.parse(fastCall.payloadJson)).toMatchObject({ viewId: 'commit-VerdorAI/VerdorDesktop@abc0000', repo: 'VerdorAI/VerdorDesktop' });

    const fallbackCall = runDrill({ commitDrillActionId: 'drill_commit' });
    expect(fallbackCall).toMatchObject({ actionId: 'drill_commit', actionKind: 'call_plugin_action' });
    expect(JSON.parse(fallbackCall.payloadJson)).toMatchObject({ hash: 'abc00009999999', shortHash: 'abc0000', repo: 'VerdorAI/VerdorDesktop' });
  });

  it('event 渲染删线改标题、彩色标签、缺省字段无空箭头与 cross_referenced 0ms 直开 Sheet', () => {
    mockSlice({
      entityKind: 'pr', state: 'open', title: 'New title', number: 99, bodyAuthor: 'xiaolfeng',
      timeline: [
        { id: 'ev-ren', entryKind: 'event', eventType: 'renamed', actor: 'xiaolfeng', detail: { from: 'Old title', to: 'New title' } },
        { id: 'ev-lbl', entryKind: 'event', eventType: 'labeled', actor: 'xiaolfeng', detail: { labels: [{ name: 'bug', color: 'd73a4a' }, { name: 'plain', color: 'bad' }] } },
        { id: 'ev-fp-to', entryKind: 'event', eventType: 'force_pushed', actor: 'xiaolfeng', detail: { to: 'def5678' } },
        { id: 'ev-fp-gen', entryKind: 'event', eventType: 'force_pushed', actor: 'xiaolfeng', detail: {} },
        { id: 'ev-base-gen', entryKind: 'event', eventType: 'base_ref_changed', actor: 'xiaolfeng', detail: {} },
        {
          id: 'ev-xref', entryKind: 'event', eventType: 'cross_referenced', actor: 'alice',
          detail: { source: { repo: 'VerdorAI/VerdorDaemon', number: 120, title: 'Backend support', kind: 'pr', state: 'merged', openViewId: 'pr-VerdorAI/VerdorDaemon#120' } },
        },
      ],
    });
    const html = renderWithI18n(React.createElement(SduiCommentThreadNode, {
      node: makeNode({ id: 'ev-thread', kind: 'comment_thread', dataKey: 'pr:ev' }),
      props: { openItemActionId: 'open_item' }, state: {}, onStateChange: vi.fn(), onAction: vi.fn(async () => true),
    }));
    expect(html).toContain('<del');
    expect(html).toContain('Old title');
    expect(html).toContain('color-mix(in srgb, #d73a4a 16%, transparent)');
    expect(html).toContain('强制推送了分支至 def5678');
    expect(html).toContain('强制推送了分支</span>');
    expect(html).toContain('修改了目标分支');
    expect(html).not.toContain('强制推送了分支： →');
    expect(html).not.toContain('暂无后续动态');

    const onAction = vi.fn<sduiContext.SduiActionHandler>(async () => true);
    const h = withContext(() => mountHookHarness(hookBridge, SduiCommentThreadNode, {
      node: makeNode({ id: 'ev-thread', kind: 'comment_thread', dataKey: 'pr:ev' }),
      props: { openItemActionId: 'open_item' }, state: {}, onStateChange: vi.fn(), onAction,
    }));
    const xrefRow = findElement(h.getTree(), (el) => (el.props.entry as { id?: string } | undefined)?.id === 'ev-xref');
    (xrefRow!.props.onOpenReference as (s: Record<string, unknown>) => void)({
      repo: 'VerdorAI/VerdorDaemon', number: 120, title: 'Backend support', openViewId: 'pr-VerdorAI/VerdorDaemon#120',
    });
    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ actionKind: 'open_sheet' }));
    expect(JSON.parse(onAction.mock.calls[0]![0].payloadJson)).toMatchObject({ viewId: 'pr-VerdorAI/VerdorDaemon#120' });
    h.unmount();
  });

  it('筛选态目录跳转自动切回全部动态、旧 comments[] 兼容，且 invokePluginAction 经 pairedDoc 保留 detail_tab', async () => {
    const winTarget = new EventTarget();
    (globalThis as { window?: unknown }).window = winTarget;
    mockSlice({
      bodyAuthor: 'xiaolfeng',
      timeline: [
        { id: 'cm-1', entryKind: 'comment', author: 'alice', body: 'Hello comment' },
        { id: 'ev-merged', entryKind: 'event', eventType: 'merged', actor: 'xiaolfeng', detail: { refName: 'main' } },
      ],
    });
    const h = withContext(() => mountHookHarness(hookBridge, SduiCommentThreadNode, {
      node: makeNode({ id: 'flt-thread', kind: 'comment_thread', dataKey: 'pr:flt' }),
      props: {}, state: {}, onStateChange: vi.fn(), onAction: vi.fn(async () => true),
    }));
    (findElement(h.getTree(), (el) => el.props['data-sdui-thread-filter'] === 'discussions')!.props.onClick as () => void)();
    expect(findElement(withContext(() => h.rerender()), (el) => (el.props.entry as { id?: string } | undefined)?.id === 'ev-merged')).toBeNull();
    winTarget.dispatchEvent(new CustomEvent<SduiThreadJumpEventDetail>(SDUI_THREAD_JUMP_EVENT, {
      detail: { anchorId: 'ev-merged', viewId: 'pr-VerdorAI/VerdorDesktop#99' },
    }));
    expect(findElement(withContext(() => h.rerender()), (el) => (el.props.entry as { id?: string } | undefined)?.id === 'ev-merged')).not.toBeNull();
    h.unmount();

    mockSlice({ bodyAuthor: 'xiaolfeng', comments: [{ id: 'legacy-1', author: 'bob', body: 'Legacy reply' }] });
    const legacyHtml = renderWithI18n(React.createElement(SduiCommentThreadNode, {
      node: makeNode({ id: 'legacy', kind: 'comment_thread', dataKey: 'issue:1' }),
      props: {}, state: {}, onStateChange: vi.fn(), onAction: vi.fn(async () => true),
    }));
    expect(legacyHtml).toContain('Legacy reply');

    const railDoc: PluginViewDocumentDto = {
      viewId: 'pr-a/b#99:rail', layoutHash: 'r1', dataRev: 1, title: '', subtitle: '',
      stateJson: JSON.stringify({ detail_tab: 'overview' }), footerActions: [],
      root: makeNode({ id: 'seg', kind: 'segmented', stateKey: 'detail_tab', clientOnly: true }),
    };
    const sheetDoc: PluginViewDocumentDto = {
      viewId: 'pr-a/b#99', layoutHash: 's2', dataRev: 2, title: '#99', subtitle: '',
      stateJson: JSON.stringify({ detail_tab: 'overview' }), footerActions: [],
      root: makeNode({ id: 'thread', kind: 'comment_thread' }),
    };
    const railKey = buildPluginViewCacheKey('verdor-github', railDoc.viewId, 'compact', 'local', '/ws/repo');
    const sheetKey = buildPluginViewCacheKey('verdor-github', sheetDoc.viewId, 'sheet', 'local', '/ws/repo');
    usePluginStore.setState({
      views: {
        [railKey]: { key: railKey, daemonId: 'local', nodeKey: 'local', workspaceScope: '/ws/repo', pluginId: 'verdor-github', viewId: railDoc.viewId, slot: 'compact', layoutHash: 'r1', dataRev: 1, document: railDoc, state: { detail_tab: 'changes' }, updatedAt: Date.now() },
        [sheetKey]: { key: sheetKey, daemonId: 'local', nodeKey: 'local', workspaceScope: '/ws/repo', pluginId: 'verdor-github', viewId: sheetDoc.viewId, slot: 'sheet', layoutHash: 's1', dataRev: 1, document: sheetDoc, state: { detail_tab: 'changes' }, updatedAt: Date.now() },
      },
    });
    setVerdorClientForTests({ invokePluginAction: vi.fn(async () => ({ ok: true, updatedDocument: sheetDoc, patches: [] })) } as unknown as VerdorClient);
    await usePluginStore.getState().invokePluginAction({
      pluginId: 'verdor-github', workspaceRoot: '/ws/repo', sessionId: 'sess-1',
      viewId: sheetDoc.viewId, slot: 'sheet', actionId: 'post_comment', payloadJson: '{"body":"ok"}',
    });
    expect(usePluginStore.getState().views[sheetKey]?.state.detail_tab).toBe('changes');
  });

  it('SduiEntitySidebarNode 审阅者有效锚点可点 vs 截断/待审阅静态行、动态目录、双语零裸键且零外链 <img>', async () => {
    const extAvatar = 'https://avatars.githubusercontent.com/u/77?v=4';
    mockSlice({
      entityKind: 'pr', state: 'open', bodyAuthor: 'xiaolfeng', bodyMarkdown: 'Main PR',
      avatarMap: { 'https://avatars.githubusercontent.com/u/1?v=4': SAFE_PNG },
      reviewsSummary: {
        decision: 'APPROVED', approvedCount: 1, changesRequestedCount: 0, pendingCount: 1,
        reviewers: [
          { login: 'alice', avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4', state: 'approved', latestReviewAnchorId: 'rev-1' },
          { login: 'old-reviewer', avatarUrl: extAvatar, state: 'changes_requested', latestReviewAnchorId: 'rev-truncated-out' },
          { login: 'verdor-core', isTeam: true, state: 'pending' },
        ],
      },
      timeline: [
        { id: 'rev-1', entryKind: 'review', author: 'alice', state: 'approved', body: 'Looks good' },
        { id: 'ev-m', entryKind: 'event', eventType: 'merged', actor: 'xiaolfeng' },
      ],
    });
    const renderSidebar = () => renderWithI18n(React.createElement(SduiEntitySidebarNode, {
      node: makeNode({ id: 'pr-sidebar', kind: 'entity_sidebar', dataKey: 'pr:a/b#99:discussion' }),
      props: { entityKind: 'pr' }, state: {}, onStateChange: vi.fn(), onAction: vi.fn(async () => true),
    }));

    await changeRendererLanguage('zh-CN', 'zh-CN');
    const zhHtml = renderSidebar();
    expect(zhHtml).toContain('data-sdui-reviewer-jump="rev-1"');
    expect(zhHtml).toContain('data-sdui-reviewer-static="old-reviewer"');
    expect(zhHtml).toContain('data-sdui-reviewer-static="verdor-core"');
    expect(zhHtml).toContain('data-sdui-outline-anchor="rev-1"');
    expect(zhHtml).toContain('data-sdui-outline-anchor="ev-m"');
    expect(zhHtml).toContain('动态与审阅目录');
    expect(zhHtml).not.toMatch(/\bsdui\.[a-zA-Z0-9_.]+\b/);
    expect(zhHtml).not.toContain(`src="${extAvatar}"`);
    expect(zhHtml).toContain(`src="${SAFE_PNG}"`);

    await changeRendererLanguage('en-US', 'en-US');
    const enHtml = renderSidebar();
    expect(enHtml).toContain('Reviewers');
    expect(enHtml).toContain('Activity &amp; Reviews');
    expect(enHtml).not.toMatch(/\bsdui\.[a-zA-Z0-9_.]+\b/);
  });
});
