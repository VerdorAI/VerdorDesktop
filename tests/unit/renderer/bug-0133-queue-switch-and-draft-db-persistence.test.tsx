import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComposerDraft__Output, LocalQueueStorageAdapter } from '@shared/types/index';

interface HookDispatcher {
  useRef: <T>(init: T) => { current: T };
  useState: <T>(init: T | (() => T)) => [T, (next: T | ((prev: T) => T)) => void];
  useMemo: <T>(factory: () => T, deps?: readonly unknown[]) => T;
  useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps?: readonly unknown[]) => T;
  useSyncExternalStore: <T>(
    subscribe: (cb: () => void) => () => void,
    getSnapshot: () => T,
    getServerSnapshot?: () => T,
  ) => T;
  useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) => void;
}

const activeDispatcher = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  const wrap = {
    ...actual,
    useRef: ((init: unknown) =>
      activeDispatcher.current
        ? activeDispatcher.current.useRef(init)
        : actual.useRef(init)) as typeof actual.useRef,
    useState: ((init: unknown) =>
      activeDispatcher.current
        ? activeDispatcher.current.useState(init)
        : actual.useState(init)) as typeof actual.useState,
    useMemo: ((factory: () => unknown, deps?: readonly unknown[]) =>
      activeDispatcher.current
        ? activeDispatcher.current.useMemo(factory, deps)
        : actual.useMemo(factory, deps ?? [])) as typeof actual.useMemo,
    useCallback: ((fn: (...args: never[]) => unknown, deps?: readonly unknown[]) =>
      activeDispatcher.current
        ? activeDispatcher.current.useCallback(fn, deps)
        : actual.useCallback(fn, deps ?? [])) as typeof actual.useCallback,
    useSyncExternalStore: ((subscribe: (cb: () => void) => () => void, getSnapshot: () => unknown, getServerSnapshot?: () => unknown) =>
      activeDispatcher.current
        ? activeDispatcher.current.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
        : actual.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)) as typeof actual.useSyncExternalStore,
    useEffect: ((effect: () => void | (() => void), deps?: readonly unknown[]) =>
      activeDispatcher.current
        ? activeDispatcher.current.useEffect(effect, deps)
        : actual.useEffect(effect, deps)) as typeof actual.useEffect,
  };
  return { ...wrap, default: wrap };
});

import {
  useSessionLocalQueue,
  type UseSessionLocalQueueOptions,
} from '@/features/approval/LocalQueueBar';
import { resetSessionQueueCacheForTests, sessionQueue } from '@/features/approval/sessionQueue';
import {
  consumeDraft,
  flushPendingDraftPersistence,
  hydrateDraftFromServer,
  loadDraftFromServer,
  readDraft,
  resetComposerDraftStoreForTests,
  sessionDraftKey,
  setActiveDraftNodeKey,
  updateDraft,
  welcomeDraftKey,
} from '@/features/composer/composerDraft';
import { setVerdorClientForTests } from '@/platform';

function createMemoryStorage(): LocalQueueStorageAdapter {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

/**
 * 零 DOM 依赖的 React Hook 生命周期测试驱动器（支持 ref/state/memo/callback/useSyncExternalStore/useEffect 完整重渲染与依赖比对）。
 */
function createHookRunner<TProps, TResult>(useHook: (props: TProps) => TResult, initialProps: TProps) {
  const slots: unknown[] = [];
  const cleanups = new Map<number, (() => void) | undefined>();
  const pendingEffects: Array<{ idx: number; effect: () => void | (() => void) }> = [];
  let cursor = 0;
  let currentProps = initialProps;
  let latestResult!: TResult;

  const depsChanged = (prev: readonly unknown[] | undefined, next: readonly unknown[] | undefined) => {
    if (!prev || !next || prev.length !== next.length) return true;
    return prev.some((item, i) => !Object.is(item, next[i]));
  };

  const dispatcher: HookDispatcher = {
    useRef<T>(init: T) {
      const idx = cursor++;
      if (!(idx in slots)) slots[idx] = { current: init };
      return slots[idx] as { current: T };
    },
    useState<T>(init: T | (() => T)) {
      const idx = cursor++;
      if (!(idx in slots)) {
        slots[idx] = typeof init === 'function' ? (init as () => T)() : init;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev = slots[idx] as T;
        const value = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        if (!Object.is(prev, value)) {
          slots[idx] = value;
          render(currentProps);
        }
      };
      return [slots[idx] as T, setState];
    },
    useMemo<T>(factory: () => T, deps?: readonly unknown[]) {
      const idx = cursor++;
      const prev = slots[idx] as { value: T; deps: readonly unknown[] | undefined } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        const value = factory();
        slots[idx] = { value, deps };
        return value;
      }
      return prev.value;
    },
    useCallback<T extends (...args: never[]) => unknown>(fn: T, deps?: readonly unknown[]) {
      const idx = cursor++;
      const prev = slots[idx] as { fn: T; deps: readonly unknown[] | undefined } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        slots[idx] = { fn, deps };
        return fn;
      }
      return prev.fn;
    },
    useSyncExternalStore<T>(subscribe: (cb: () => void) => () => void, getSnapshot: () => T) {
      const idx = cursor++;
      const prev = slots[idx] as { subscribe: typeof subscribe; unsub: () => void } | undefined;
      if (!prev || prev.subscribe !== subscribe) {
        prev?.unsub();
        const unsub = subscribe(() => {
          render(currentProps);
        });
        slots[idx] = { subscribe, unsub };
      }
      return getSnapshot();
    },
    useEffect(effect: () => void | (() => void), deps?: readonly unknown[]) {
      const idx = cursor++;
      const prev = slots[idx] as { deps: readonly unknown[] | undefined } | undefined;
      if (!prev || depsChanged(prev.deps, deps)) {
        slots[idx] = { deps };
        pendingEffects.push({ idx, effect });
      }
    },
  };

  let flushing = false;
  function render(props: TProps) {
    currentProps = props;
    cursor = 0;
    pendingEffects.length = 0;
    const prevDispatcher = activeDispatcher.current;
    activeDispatcher.current = dispatcher;
    try {
      latestResult = useHook(currentProps);
      if (flushing) return;
      flushing = true;
      try {
        while (pendingEffects.length > 0) {
          const batch = pendingEffects.splice(0, pendingEffects.length);
          for (const item of batch) {
            cleanups.get(item.idx)?.();
            const cleanup = item.effect();
            cleanups.set(item.idx, typeof cleanup === 'function' ? cleanup : undefined);
          }
        }
      } finally {
        flushing = false;
      }
    } finally {
      activeDispatcher.current = prevDispatcher;
    }
  }

  render(initialProps);

  return {
    get current() {
      return latestResult;
    },
    rerender(nextProps: TProps) {
      render(nextProps);
    },
    cleanup() {
      for (const fn of cleanups.values()) fn?.();
      activeDispatcher.current = null;
    },
  };
}

// 防止未使用的 React 命名空间导入触发告警
void React;

describe('BUG 0133: 切换对话排队零误暂停与草稿数据库持久化', () => {
  beforeEach(() => {
    resetSessionQueueCacheForTests();
    resetComposerDraftStoreForTests();
  });

  afterEach(() => {
    setVerdorClientForTests(null);
    resetSessionQueueCacheForTests();
    resetComposerDraftStoreForTests();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('会话 A 排队中切换到出错/中断的会话 B 再切回（含快照未对齐窗口期），绝不误暂停或抢跑', () => {
    const storage = createMemoryStorage();
    const onDispatchItem = vi.fn().mockResolvedValue(true);

    const hook = createHookRunner<UseSessionLocalQueueOptions, ReturnType<typeof useSessionLocalQueue>>(
      (props) => useSessionLocalQueue(props),
      {
        sessionId: 'sess-a',
        isTurnRunning: true,
        lastTurnTerminalStatus: null,
        hasBlockingGate: false,
        hasError: false,
        viewReady: true,
        onDispatchItem,
        storage,
      },
    );

    try {
      hook.current.enqueue({
        markup: '排队消息 A1',
        plainText: '排队消息 A1',
        mentions: [],
      });
      expect(hook.current.items).toHaveLength(1);
      expect(hook.current.items[0].pausedReason).toBeNull();

      // 1. 切换至存在报错且已中断空闲的会话 B
      hook.rerender({
        sessionId: 'sess-b',
        isTurnRunning: false,
        lastTurnTerminalStatus: 'aborted',
        hasBlockingGate: false,
        hasError: true,
        viewReady: true,
        onDispatchItem,
        storage,
      });
      expect(hook.current.items).toHaveLength(0);

      // 2. 切回会话 A 的异步加载窗口期：activeSessionId 已切回 sess-a，但 view 仍残留会话 B 的错误/中断/空闲态（viewReady=false）
      hook.rerender({
        sessionId: 'sess-a',
        isTurnRunning: false,
        lastTurnTerminalStatus: 'aborted',
        hasBlockingGate: true,
        hasError: true,
        viewReady: false,
        onDispatchItem,
        storage,
      });

      // 窗口期内既不抢跑投递，也绝不被旧会话的 hasError/hasBlockingGate/aborted 传染暂停
      expect(onDispatchItem).not.toHaveBeenCalled();
      expect(hook.current.items).toHaveLength(1);
      expect(hook.current.items[0].pausedReason).toBeNull();

      // 3. 会话 A 快照水合对齐（viewReady=true，会话 A 仍在正常运行）
      hook.rerender({
        sessionId: 'sess-a',
        isTurnRunning: true,
        lastTurnTerminalStatus: null,
        hasBlockingGate: false,
        hasError: false,
        viewReady: true,
        onDispatchItem,
        storage,
      });

      expect(onDispatchItem).not.toHaveBeenCalled();
      expect(hook.current.items).toHaveLength(1);
      expect(hook.current.items[0].pausedReason).toBeNull();
    } finally {
      hook.cleanup();
    }
  });

  it('切离期间会话 A 后台完成后切回，窗口期不抢跑，快照对齐后自动续发', async () => {
    const storage = createMemoryStorage();
    const onDispatchItem = vi.fn().mockResolvedValue(true);

    const hook = createHookRunner<UseSessionLocalQueueOptions, ReturnType<typeof useSessionLocalQueue>>(
      (props) => useSessionLocalQueue(props),
      {
        sessionId: 'sess-a',
        isTurnRunning: true,
        lastTurnTerminalStatus: null,
        hasBlockingGate: false,
        hasError: false,
        viewReady: true,
        onDispatchItem,
        storage,
      },
    );

    try {
      hook.current.enqueue({
        markup: '后台完成后自动续发',
        plainText: '后台完成后自动续发',
        mentions: [],
      });

      // 切离到会话 B
      hook.rerender({
        sessionId: 'sess-b',
        isTurnRunning: false,
        lastTurnTerminalStatus: 'completed',
        hasBlockingGate: false,
        hasError: false,
        viewReady: true,
        onDispatchItem,
        storage,
      });

      // 切回会话 A 的窗口期（viewReady=false）
      hook.rerender({
        sessionId: 'sess-a',
        isTurnRunning: false,
        lastTurnTerminalStatus: 'completed',
        hasBlockingGate: false,
        hasError: false,
        viewReady: false,
        onDispatchItem,
        storage,
      });
      expect(onDispatchItem).not.toHaveBeenCalled();

      // 快照对齐：会话 A 确实已完成且空闲 -> 自动续发
      hook.rerender({
        sessionId: 'sess-a',
        isTurnRunning: false,
        lastTurnTerminalStatus: 'completed',
        hasBlockingGate: false,
        hasError: false,
        viewReady: true,
        onDispatchItem,
        storage,
      });
      await Promise.resolve();

      expect(onDispatchItem).toHaveBeenCalledTimes(1);
      expect(hook.current.items).toHaveLength(0);
    } finally {
      hook.cleanup();
    }
  });

  it('sessionQueue.dispatch 收到 deferred（切离会话/瞬态未就绪）时仅解除 sending，绝不标为 error 暂停', async () => {
    const storage = createMemoryStorage();
    const q = sessionQueue('sess-defer', storage);
    q.update(() => [
      {
        id: 'lq-defer-1',
        sessionId: 'sess-defer',
        markup: '瞬态让步不报错',
        plainText: '瞬态让步不报错',
        mentions: [],
        createdUnixMs: Date.now(),
        pausedReason: null,
      },
    ]);

    const onDispatch = vi.fn().mockResolvedValueOnce('deferred');
    await q.dispatch(onDispatch);

    expect(onDispatch).toHaveBeenCalledTimes(1);
    expect(q.snapshot()).toHaveLength(1);
    expect(q.snapshot()[0].sending).toBe(false);
    expect(q.snapshot()[0].pausedReason).toBeNull();
  });

  it('草稿编辑防抖落盘到 Daemon SQLite，清空/发送立即删库，冷启动水合不覆盖本地脏写', async () => {
    vi.useFakeTimers();
    const upsertComposerDraft = vi.fn().mockResolvedValue(null);
    const deleteComposerDraft = vi.fn().mockResolvedValue(undefined);
    const getComposerDraft = vi.fn().mockResolvedValue({
      draftKey: 'welcome',
      sessionId: '',
      markup: '欢迎页恢复草稿',
      attachments: [],
      payloadJson: '',
      updatedUnixMs: '1700000000000',
    } satisfies ComposerDraft__Output);

    setVerdorClientForTests({
      upsertComposerDraft,
      deleteComposerDraft,
      getComposerDraft,
    } as never);

    const sKey = sessionDraftKey('local', 'sess-db-1');
    updateDraft(sKey, { markup: '先写一半' });
    updateDraft(sKey, { markup: '先写一半，继续补全' });

    expect(upsertComposerDraft).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(400);

    expect(upsertComposerDraft).toHaveBeenCalledTimes(1);
    expect(upsertComposerDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        draftKey: 'session:sess-db-1',
        sessionId: 'sess-db-1',
        markup: '先写一半，继续补全',
      }),
    );

    // 迟到的服务端旧快照绝不覆盖当前窗口已编辑的草稿
    const hydratedOverDirty = hydrateDraftFromServer(sKey, {
      draftKey: 'session:sess-db-1',
      sessionId: 'sess-db-1',
      markup: '旧版服务端内容',
      attachments: [],
      payloadJson: '',
      updatedUnixMs: '1699999999000',
    });
    expect(hydratedOverDirty).toBe(false);
    expect(readDraft(sKey).markup).toBe('先写一半，继续补全');

    // 发送消费草稿立即删除数据库记录
    consumeDraft(sKey, readDraft(sKey));
    await flushPendingDraftPersistence(sKey);
    expect(deleteComposerDraft).toHaveBeenCalledWith('session:sess-db-1');

    // 模拟冷启动后从 Daemon SQLite 恢复欢迎页草稿
    const wKey = welcomeDraftKey('local');
    const loaded = await loadDraftFromServer(wKey);
    expect(loaded).toBe(true);
    expect(getComposerDraft).toHaveBeenCalledWith('welcome');
    expect(readDraft(wKey).markup).toBe('欢迎页恢复草稿');
    expect((readDraft(wKey).hydratedVersion ?? 0) > 0).toBe(true);
  });

  it('切回仍残留静态历史 hasError 的会话时，绝不误暂停已有未暂停队列；仅在新错误边沿时暂停', () => {
    const storage = createMemoryStorage();
    const onDispatchItem = vi.fn().mockResolvedValue(true);

    const hook = createHookRunner<UseSessionLocalQueueOptions, ReturnType<typeof useSessionLocalQueue>>(
      (props) => useSessionLocalQueue(props),
      {
        sessionId: 'sess-a',
        isTurnRunning: true,
        lastTurnTerminalStatus: null,
        hasBlockingGate: false,
        hasError: true,
        viewReady: true,
        onDispatchItem,
        storage,
      },
    );

    try {
      hook.current.enqueue({
        markup: '历史报错后重新恢复的排队消息',
        plainText: '历史报错后重新恢复的排队消息',
        mentions: [],
      });
      // 用户显式恢复发送（清除历史错误暂停）
      hook.current.resume();
      expect(hook.current.items[0].pausedReason).toBeNull();

      // 切换至会话 B，再切回会话 A（会话 A 仍运行中且仍保留历史 lastError，无新错误边沿）
      hook.rerender({
        sessionId: 'sess-b',
        isTurnRunning: false,
        lastTurnTerminalStatus: 'completed',
        hasBlockingGate: false,
        hasError: false,
        viewReady: true,
        onDispatchItem,
        storage,
      });
      hook.rerender({
        sessionId: 'sess-a',
        isTurnRunning: true,
        lastTurnTerminalStatus: null,
        hasBlockingGate: false,
        hasError: true,
        viewReady: true,
        onDispatchItem,
        storage,
      });
      expect(hook.current.items).toHaveLength(1);
      expect(hook.current.items[0].pausedReason).toBeNull();

      // 若在同一会话内从无错转为新报错（false -> true 边沿），才应自动暂停
      hook.rerender({
        sessionId: 'sess-a',
        isTurnRunning: true,
        lastTurnTerminalStatus: null,
        hasBlockingGate: false,
        hasError: false,
        viewReady: true,
        onDispatchItem,
        storage,
      });
      hook.rerender({
        sessionId: 'sess-a',
        isTurnRunning: true,
        lastTurnTerminalStatus: null,
        hasBlockingGate: false,
        hasError: true,
        viewReady: true,
        onDispatchItem,
        storage,
      });
      expect(hook.current.items[0].pausedReason).toBe('error');
    } finally {
      hook.cleanup();
    }
  });

  it('多节点切换前冲刷旧节点草稿，切换后取消旧防抖并阻断旧节点键跨节点串写到新节点数据库', async () => {
    vi.useFakeTimers();
    const upsertComposerDraft = vi.fn().mockResolvedValue(null);
    const deleteComposerDraft = vi.fn().mockResolvedValue(undefined);
    const getComposerDraft = vi.fn().mockResolvedValue(null);

    setVerdorClientForTests({
      upsertComposerDraft,
      deleteComposerDraft,
      getComposerDraft,
    } as never);

    setActiveDraftNodeKey('node-a');
    const keyA = sessionDraftKey('node-a', 'sess-1');
    updateDraft(keyA, { markup: '来自节点 A 的草稿' });
    expect(upsertComposerDraft).not.toHaveBeenCalled();

    // 1. 切换节点前（仍在 node-a 连接上）冲刷旧节点草稿成功落盘
    await flushPendingDraftPersistence();
    expect(upsertComposerDraft).toHaveBeenCalledTimes(1);
    expect(upsertComposerDraft).toHaveBeenLastCalledWith(
      expect.objectContaining({
        draftKey: 'session:sess-1',
        markup: '来自节点 A 的草稿',
      }),
    );

    // 2. 若在 node-a 上还有未触发的防抖草稿，一旦切换到 node-b 立即取消旧计时器，绝不串写到 node-b
    upsertComposerDraft.mockClear();
    updateDraft(keyA, { markup: '未及时冲刷的旧节点编辑' });
    setActiveDraftNodeKey('node-b');
    await vi.advanceTimersByTimeAsync(500);
    await flushPendingDraftPersistence(keyA);
    expect(upsertComposerDraft).not.toHaveBeenCalled();

    // 3. 切换后对新节点 node-b 的草稿读写正常工作
    const keyB = sessionDraftKey('node-b', 'sess-2');
    updateDraft(keyB, { markup: '节点 B 的草稿' });
    await vi.advanceTimersByTimeAsync(400);
    expect(upsertComposerDraft).toHaveBeenCalledTimes(1);
    expect(upsertComposerDraft).toHaveBeenLastCalledWith(
      expect.objectContaining({
        draftKey: 'session:sess-2',
        markup: '节点 B 的草稿',
      }),
    );
  });
});
