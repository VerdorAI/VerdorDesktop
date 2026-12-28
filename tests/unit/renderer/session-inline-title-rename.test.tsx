/**
 * `[Test]` 验证会话标题就地重命名机制：
 * - 共享协调器 `session-title.ts`（校验、RPC 同步、`subSessionsByParentId` 更新、别名清理与 `UNIMPLEMENTED` 降级）；
 * - `InlineTitleEditor`（回车提交/失焦幂等防重、单层 `Escape` 阻断、IME 合成期防护与 `no-drag`）；
 * - `TitleBar` 顶部对话标题单击即编辑与防 macOS 双击窗口放大隔离；
 * - `ProjectTree` 左侧对话行双击即编辑、隐藏行内悬浮按钮、锁定 HoverPeek 与延迟通知取消。
 */

import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeSessionSummary, type SessionSummary__Output } from '@shared/types/index';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
const routerMocks = vi.hoisted(() => ({
  pathname: '/nodes/local/sessions/sess-1',
  navigate: vi.fn(),
}));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useState: ((...args: Parameters<typeof actual.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...args) : actual.useState(...args)) as typeof actual.useState,
    useReducer: ((...args: Parameters<typeof actual.useReducer>) =>
      hookBridge.current?.useReducer ? hookBridge.current.useReducer(...args) : actual.useReducer(...args)) as typeof actual.useReducer,
    useMemo: ((...args: Parameters<typeof actual.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...args) : actual.useMemo(...args)) as typeof actual.useMemo,
    useCallback: ((...args: Parameters<typeof actual.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...args) : actual.useCallback(...args)) as typeof actual.useCallback,
    useRef: ((...args: Parameters<typeof actual.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...args) : actual.useRef(...args)) as typeof actual.useRef,
    useEffect: ((...args: Parameters<typeof actual.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...args) : actual.useEffect(...args)) as typeof actual.useEffect,
    useContext: ((...args: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...args) : actual.useContext(...args)) as typeof actual.useContext,
  };
  return { ...wrapped, default: wrapped };
});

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

vi.mock('@tanstack/react-router', () => ({
  useLocation: () => ({ pathname: routerMocks.pathname }),
  useNavigate: () => routerMocks.navigate,
}));

// Node Hook Harness 环境下外部模块 CJS require('react') 不经由 vi.mock('react')，对齐 right-files 单测直出虚拟项。
vi.mock('@tanstack/react-virtual', async () => {
  const actual = await vi.importActual<typeof import('@tanstack/react-virtual')>('@tanstack/react-virtual');
  return {
    ...actual,
    useVirtualizer: (options: {
      count: number;
      estimateSize: (index: number) => number;
      getItemKey?: (index: number) => string | number;
      paddingEnd?: number;
    }) => {
      let start = 0;
      const items = Array.from({ length: options.count }, (_, index) => {
        const size = options.estimateSize(index);
        const entry = {
          index,
          start,
          size,
          end: start + size,
          key: options.getItemKey ? options.getItemKey(index) : index,
        };
        start += size;
        return entry;
      });
      return {
        getTotalSize: () => start + (options.paddingEnd ?? 0),
        getVirtualItems: () => items,
        measure: () => {},
        scrollToIndex: () => {},
      };
    },
  };
});

vi.mock('@/features/archive/ArchiveProvider', () => ({
  useArchiveActions: () => ({ archive: vi.fn() }),
}));

import { TitleBar } from '@/app/layout/TitleBar';
import { InlineTitleEditor } from '@/components/ui/inline-title-editor';
import { ProjectTree } from '@/features/sidebar/ProjectTree';
import { SidebarSessionRow } from '@/features/sidebar/SidebarSessionRow';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useArchiveStore } from '@/stores/archive.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import {
  canRenameSessionTitle,
  MAX_SESSION_TITLE_LENGTH,
  normalizeSessionTitleDraft,
  renameSessionTitle,
  resolveEditableSessionTitle,
} from '@/stores/session-title';
import { useUiStore } from '@/stores/ui.store';

function makeSession(overrides: Partial<SessionSummary__Output> = {}): SessionSummary__Output {
  return normalizeSessionSummary({
    sessionId: 'sess-1',
    title: '初始对话标题',
    workspaceRoot: '/tmp/demo',
    effectiveCwd: '/tmp/demo',
    harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
    providerId: 'claude-code',
    turnStatus: 'TURN_STATUS_COMPLETED',
    latestSeq: '5',
    lastReadSeq: '5',
    createdUnixMs: '1766000000000',
    updatedUnixMs: '1766000001000',
    archivedUnixMs: '0',
    ...overrides,
  });
}

function makeKeyEvent(
  key: string,
  extra: Partial<{ isComposing: boolean; keyCode: number }> = {},
) {
  const preventDefault = vi.fn();
  const stopPropagation = vi.fn();
  return {
    key,
    keyCode: extra.keyCode ?? 0,
    nativeEvent: { isComposing: Boolean(extra.isComposing) },
    preventDefault,
    stopPropagation,
  };
}

beforeEach(() => {
  routerMocks.pathname = '/nodes/local/sessions/sess-1';
  routerMocks.navigate.mockReset();
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
  useArchiveStore.setState({ supported: true, archivingSessionIds: {}, items: [] });
  useConnectionStore.setState({ activeNodeId: 'local' });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetVerdorClientForTests();
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
});

describe('session-title 共享重命名协调器', () => {
  it('正确规范化草稿、判定归档/归档中只读态并解析编辑初始值', () => {
    expect(normalizeSessionTitleDraft('  第一行\n第二行  ')).toBe('第一行 第二行');
    expect(normalizeSessionTitleDraft('a'.repeat(MAX_SESSION_TITLE_LENGTH + 20)).length).toBe(
      MAX_SESSION_TITLE_LENGTH,
    );

    const normal = makeSession({ sessionId: 's-ok', title: '真实标题' });
    const archived = makeSession({ sessionId: 's-arch', archivedUnixMs: '1766000009999' });
    expect(canRenameSessionTitle(normal)).toBe(true);
    expect(canRenameSessionTitle(normal, { 's-ok': true })).toBe(false);
    expect(canRenameSessionTitle(archived)).toBe(false);
    expect(canRenameSessionTitle(null)).toBe(false);

    expect(resolveEditableSessionTitle(normal, { 's-ok': ' 本地覆盖名 ' })).toBe('本地覆盖名');
    expect(resolveEditableSessionTitle(normal, {})).toBe('真实标题');
    expect(resolveEditableSessionTitle(makeSession({ title: '' }), {})).toBe('');
  });

  it('空值与未变更不发 RPC；改名成功时同步 sessions、view.session 与子会话并清除旧本地别名', async () => {
    const parent = makeSession({ sessionId: 'sess-parent', title: '父对话' });
    const child = makeSession({
      sessionId: 'sess-child',
      parentSessionId: 'sess-parent',
      title: '旧子对话',
    });
    const updateSessionMetadata = vi.fn().mockResolvedValue(
      makeSession({
        sessionId: 'sess-child',
        parentSessionId: 'sess-parent',
        title: '新子对话标题',
      }),
    );
    setVerdorClientForTests({
      updateSessionMetadata,
      updatePreferences: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof setVerdorClientForTests>[0]);

    useSessionStore.setState((prev) => ({
      ...prev,
      sessions: [parent, child],
      subSessionsByParentId: { 'sess-parent': [child] },
      view: { ...prev.view, session: child },
    }));
    useUiStore.setState({ localSessionAliases: { 'sess-child': '旧别名' } });

    expect(await renameSessionTitle({ sessionId: 'sess-child', nextTitle: '   ' })).toEqual({
      status: 'empty',
    });
    expect(await renameSessionTitle({ sessionId: 'sess-child', nextTitle: '旧别名' })).toEqual({
      status: 'unchanged',
      title: '旧别名',
    });
    expect(updateSessionMetadata).not.toHaveBeenCalled();

    const saved = await renameSessionTitle({
      sessionId: 'sess-child',
      nextTitle: ' 新子对话标题 ',
    });
    expect(saved.status).toBe('saved');
    expect(updateSessionMetadata).toHaveBeenCalledWith({
      sessionId: 'sess-child',
      title: '新子对话标题',
    });
    expect(useSessionStore.getState().view.session?.title).toBe('新子对话标题');
    expect(useSessionStore.getState().subSessionsByParentId['sess-parent']?.[0]?.title).toBe(
      '新子对话标题',
    );
    expect(useUiStore.getState().localSessionAliases['sess-child']).toBeUndefined();
  });

  it('旧服务端返回 UNIMPLEMENTED 时回退保存至本机别名', async () => {
    const updateSessionMetadata = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('UNIMPLEMENTED'), { grpcCode: 12 }));
    setVerdorClientForTests({
      updateSessionMetadata,
      updatePreferences: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof setVerdorClientForTests>[0]);

    const res = await renameSessionTitle({
      sessionId: 'sess-old',
      nextTitle: '离线别名',
      currentTitle: '原标题',
    });
    expect(res).toEqual({ status: 'saved_local_alias', title: '离线别名' });
    expect(useUiStore.getState().localSessionAliases['sess-old']).toBe('离线别名');
  });
});

describe('InlineTitleEditor 输入交互原语', () => {
  it('IME 合成期忽略 Enter/Escape；Enter 提交后失焦不重复提交；Escape 阻断冒泡取消', () => {
    const onCommit = vi.fn();
    const onCancel = vi.fn();
    const mounted = mountHookHarness(hookBridge, InlineTitleEditor, {
      initialValue: '原标题',
      autoSize: true,
      dataSlot: 'test-inline-input',
      onCommit,
      onCancel,
    });

    const getInput = () =>
      findElement(mounted.getTree(), (el) => el.props['data-slot'] === 'test-inline-input')!;
    expect(getInput().props['data-no-drag']).toBe('true');
    expect(String(getInput().props.className)).toContain('select-text');

    (getInput().props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '拼音输入后标题' },
    });
    mounted.rerender();

    // 中文输入法合成期按 Enter 与 Escape 均不触发提交或取消
    (getInput().props.onCompositionStart as () => void)();
    const composingEnter = makeKeyEvent('Enter', { isComposing: true, keyCode: 229 });
    (getInput().props.onKeyDown as (e: unknown) => void)(composingEnter);
    expect(onCommit).not.toHaveBeenCalled();
    expect(composingEnter.preventDefault).not.toHaveBeenCalled();

    (getInput().props.onCompositionEnd as () => void)();
    const enterEvt = makeKeyEvent('Enter');
    (getInput().props.onKeyDown as (e: unknown) => void)(enterEvt);
    expect(enterEvt.preventDefault).toHaveBeenCalledTimes(1);
    expect(enterEvt.stopPropagation).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('拼音输入后标题');

    // 提交后的失焦事件必须幂等忽略，防止二次触发
    (getInput().props.onBlur as () => void)();
    expect(onCommit).toHaveBeenCalledTimes(1);
    mounted.unmount();

    // 另一实例测试 Escape 取消后失焦不再提交
    const onCommit2 = vi.fn();
    const onCancel2 = vi.fn();
    const mounted2 = mountHookHarness(hookBridge, InlineTitleEditor, {
      initialValue: '保留原标题',
      dataSlot: 'test-inline-input-2',
      onCommit: onCommit2,
      onCancel: onCancel2,
    });
    const input2 = findElement(
      mounted2.getTree(),
      (el) => el.props['data-slot'] === 'test-inline-input-2',
    )!;
    const escEvt = makeKeyEvent('Escape');
    (input2.props.onKeyDown as (e: unknown) => void)(escEvt);
    expect(escEvt.preventDefault).toHaveBeenCalledTimes(1);
    expect(escEvt.stopPropagation).toHaveBeenCalledTimes(1);
    expect(onCancel2).toHaveBeenCalledTimes(1);
    (input2.props.onBlur as () => void)();
    expect(onCommit2).not.toHaveBeenCalled();
    mounted2.unmount();
  });
});

describe('TitleBar 顶部对话标题单击编辑与防 macOS 双击放大', () => {
  it('非归档会话单击即进入编辑态，且标题触发器显式声明 no-drag 并阻断双击事件', async () => {
    const session = makeSession({ sessionId: 'sess-1', title: '原始顶栏标题' });
    const updateSessionMetadata = vi
      .fn()
      .mockResolvedValue(makeSession({ sessionId: 'sess-1', title: '单击修改后的标题' }));
    setVerdorClientForTests({
      updateSessionMetadata,
      updatePreferences: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof setVerdorClientForTests>[0]);

    useSessionStore.setState((prev) => ({
      ...prev,
      sessions: [session],
      activeSessionId: session.sessionId,
      view: { ...prev.view, session },
    }));

    const mounted = mountHookHarness(hookBridge, TitleBar, {});
    const trigger = findElement(
      mounted.getTree(),
      (el) => el.props['data-slot'] === 'title-bar-session-title-trigger',
    );
    expect(trigger).not.toBeNull();
    expect(trigger!.props['data-no-drag']).toBe('true');
    expect((trigger!.props.style as Record<string, string>)?.WebkitAppRegion).toBe('no-drag');

    // 双击触发器应主动阻断，避免触发 macOS 标题栏窗口缩放
    const dblEvt = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
    (trigger!.props.onDoubleClick as (e: unknown) => void)(dblEvt);
    expect(dblEvt.preventDefault).toHaveBeenCalledTimes(1);
    expect(dblEvt.stopPropagation).toHaveBeenCalledTimes(1);

    // 单击即进入编辑态
    (trigger!.props.onClick as (e: { stopPropagation: () => void }) => void)({
      stopPropagation: vi.fn(),
    });
    mounted.rerender();

    const editor = findElement(
      mounted.getTree(),
      (el) => el.props.dataSlot === 'title-bar-session-title-input',
    );
    expect(editor).not.toBeNull();
    expect(editor!.props.initialValue).toBe('原始顶栏标题');

    await (editor!.props.onCommit as (v: string) => Promise<void>)('单击修改后的标题');
    mounted.rerender();

    expect(updateSessionMetadata).toHaveBeenCalledWith({
      sessionId: 'sess-1',
      title: '单击修改后的标题',
    });
    expect(useSessionStore.getState().view.session?.title).toBe('单击修改后的标题');
    expect(
      findElement(mounted.getTree(), (el) => el.props.dataSlot === 'title-bar-session-title-input'),
    ).toBeNull();
    mounted.unmount();
  });

  it('已归档会话顶栏标题保持只读展示，不渲染可编辑触发器', () => {
    const archived = makeSession({
      sessionId: 'sess-arch',
      title: '已归档只读对话',
      archivedUnixMs: '1766000010000',
    });
    routerMocks.pathname = '/nodes/local/sessions/sess-arch';
    useSessionStore.setState((prev) => ({
      ...prev,
      sessions: [],
      activeSessionId: archived.sessionId,
      view: { ...prev.view, session: archived },
    }));

    const mounted = mountHookHarness(hookBridge, TitleBar, {});
    expect(
      findElement(
        mounted.getTree(),
        (el) => el.props['data-slot'] === 'title-bar-session-title-trigger',
      ),
    ).toBeNull();
    expect(
      findElement(mounted.getTree(), (el) => el.props.dataSlot === 'title-bar-session-title'),
    ).not.toBeNull();
    mounted.unmount();
  });
});

function renderSessionRowTree(tree: React.ReactNode, sessionId: string): React.ReactNode {
  let rowEl = findElement(
    tree,
    (el) =>
      el.type === SidebarSessionRow &&
      (el.props.session as { sessionId?: string } | undefined)?.sessionId === sessionId,
  );
  if (!rowEl) {
    const viewportEl = findElement(
      tree,
      (el) =>
        (el.type as { displayName?: string } | null)?.displayName === 'SidebarVirtualViewport',
    );
    if (viewportEl) {
      const prevBridge = hookBridge.current;
      const sub = mountHookHarness(
        hookBridge,
        viewportEl.type as React.ComponentType<Record<string, unknown>>,
        viewportEl.props,
      );
      rowEl = findElement(
        sub.getTree(),
        (el) =>
          el.type === SidebarSessionRow &&
          (el.props.session as { sessionId?: string } | undefined)?.sessionId === sessionId,
      );
      sub.unmount();
      hookBridge.current = prevBridge;
    }
  }
  if (!rowEl) return null;
  const memoInner = (SidebarSessionRow as unknown as { type: (p: Record<string, unknown>) => React.ReactNode }).type;
  return memoInner(rowEl.props);
}

describe('ProjectTree 左侧边栏双击修改对话标题', () => {
  it('双击对话行切换为非 button 编辑容器、隐藏悬浮操作键、锁定 HoverPeek 并取消延迟关闭', async () => {
    vi.useFakeTimers();
    const session = makeSession({ sessionId: 'sess-1', title: '侧栏原标题' });
    const updateSessionMetadata = vi
      .fn()
      .mockResolvedValue(makeSession({ sessionId: 'sess-1', title: '侧栏双击新标题' }));
    setVerdorClientForTests({
      updateSessionMetadata,
      updatePreferences: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof setVerdorClientForTests>[0]);

    useSessionStore.setState((prev) => ({
      ...prev,
      sessions: [session],
      activeSessionId: session.sessionId,
      view: { ...prev.view, session },
    }));

    const onSelectSession = vi.fn();
    const onOverlayLockChange = vi.fn();
    const mounted = mountHookHarness(hookBridge, ProjectTree, {
      onSelectSession,
      onOverlayLockChange,
      deferSelectNotifyMs: 220,
    });

    const rowTree = renderSessionRowTree(mounted.getTree(), 'sess-1');
    const rowBtn = findElement(
      rowTree,
      (el) => el.type === 'button' && el.props['data-sid'] === 'sess-1',
    );
    expect(rowBtn).not.toBeNull();

    // 模拟 HoverPeek 中的双击：首击延迟通知，双击立即取消延迟通知并进入编辑态
    (rowBtn!.props.onClick as (e: { detail: number }) => void)({ detail: 1 });
    (rowBtn!.props.onDoubleClick as (e: { preventDefault: () => void; stopPropagation: () => void }) => void)({
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    });
    mounted.rerender();

    vi.advanceTimersByTime(300);
    expect(onSelectSession).not.toHaveBeenCalled();
    expect(onOverlayLockChange).toHaveBeenLastCalledWith(true);

    // 编辑态不再嵌套于 <button> 内，且隐藏悬浮操作键与相对时间避免遮挡输入
    const editingRowTree = renderSessionRowTree(mounted.getTree(), 'sess-1');
    const editGroup = findElement(
      editingRowTree,
      (el) => el.type === 'div' && el.props['data-sid'] === 'sess-1' && el.props['data-editing'] === 'true',
    );
    expect(editGroup).not.toBeNull();
    expect(
      findElement(editingRowTree, (el) => el.props['data-slot'] === 'session-hover-actions'),
    ).toBeNull();

    const editor = findElement(
      editingRowTree,
      (el) => el.props.dataSlot === 'sidebar-session-title-input',
    );
    expect(editor).not.toBeNull();
    expect(editor!.props.initialValue).toBe('侧栏原标题');

    await (editor!.props.onCommit as (v: string) => Promise<void>)('侧栏双击新标题');
    mounted.rerender();

    expect(updateSessionMetadata).toHaveBeenCalledWith({
      sessionId: 'sess-1',
      title: '侧栏双击新标题',
    });
    expect(useSessionStore.getState().sessions[0]?.title).toBe('侧栏双击新标题');
    expect(onOverlayLockChange).toHaveBeenLastCalledWith(false);
    mounted.unmount();
  });

  it('正在归档中的对话行双击不进入编辑态', () => {
    const session = makeSession({ sessionId: 'sess-archiving', title: '归档中对话' });
    useSessionStore.setState((prev) => ({
      ...prev,
      sessions: [session],
    }));
    useArchiveStore.setState({ archivingSessionIds: { 'sess-archiving': true } });

    const mounted = mountHookHarness(hookBridge, ProjectTree, {});
    const rowTree = renderSessionRowTree(mounted.getTree(), 'sess-archiving');
    const rowBtn = findElement(
      rowTree,
      (el) => el.type === 'button' && el.props['data-sid'] === 'sess-archiving',
    );
    expect(rowBtn).not.toBeNull();
    (rowBtn!.props.onDoubleClick as (e: { preventDefault: () => void; stopPropagation: () => void }) => void)({
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    });
    mounted.rerender();

    const afterRowTree = renderSessionRowTree(mounted.getTree(), 'sess-archiving');
    expect(
      findElement(afterRowTree, (el) => el.props.dataSlot === 'sidebar-session-title-input'),
    ).toBeNull();
    mounted.unmount();
  });
});
