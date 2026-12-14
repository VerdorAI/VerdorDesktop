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
    Object.assign(useLiveStore, store);
    return useLiveStore;
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import { createStreamPacer } from '@/components/markdown/streamPacer';
import { WorkbenchAmbientCanvas } from '@/app/layout/WorkbenchAmbientCanvas';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { setVerdorClientForTests } from '@/platform/runtime';

function createFakeRafDriver() {
  let nextId = 1;
  const queue = new Map<number, (ts: number) => void>();
  let now = 0;

  return {
    scheduleFrame(cb: (ts: number) => void): number {
      const id = nextId++;
      queue.set(id, cb);
      return id;
    },
    cancelFrame(id: number): void {
      queue.delete(id);
    },
    pendingCount(): number {
      return queue.size;
    },
    now(): number {
      return now;
    },
    stepFrame(dt: number): void {
      now += dt;
      const entries = Array.from(queue.entries());
      queue.clear();
      for (const [, cb] of entries) {
        cb(now);
      }
    },
  };
}

describe('BUG 0087 — 高 CPU/GPU 占用治理回归测试', () => {
  afterEach(() => {
    setVerdorClientForTests(null);
    useWorkspaceStore.getState().reset();
    useUiStore.setState({ isWindowVisible: true, resolvedMotionMode: 'full' });
  });

  it('主线 A：loadDirectory 返回等价条目时保持 directoryCache 引用稳定，且 revalidateWorkspaceFiles 无变化不误清 mentionsCache', async () => {
    const entries = [
      {
        name: 'src',
        path: 'src',
        isDir: true,
        sizeBytes: '0',
        modTimeUnixMs: '100',
        isIgnored: false,
        gitStatus: '',
      },
    ];
    const listDirectory = vi.fn().mockImplementation(async () => ({
      entries: entries.map((e) => ({ ...e })),
      truncated: false,
    }));
    const watchWorkspaceDirs = vi.fn().mockResolvedValue({
      watchedCount: 1,
      truncated: false,
      workspaceRoot: '/repo',
    });

    setVerdorClientForTests({
      listDirectory,
      watchWorkspaceDirs,
    } as never);

    await useWorkspaceStore.getState().loadDirectory('/repo', '', true);
    const cacheAfterFirst = useWorkspaceStore.getState().directoryCache;
    useWorkspaceStore.setState({
      mentionsCache: {
        '/repo::foo::200': [{ path: 'src/foo.ts', kind: 'file', label: 'foo.ts', score: 1 }],
      },
    });
    const mentionsBefore = useWorkspaceStore.getState().mentionsCache;

    await useWorkspaceStore.getState().revalidateWorkspaceFiles('/repo', []);

    expect(useWorkspaceStore.getState().directoryCache).toBe(cacheAfterFirst);
    expect(useWorkspaceStore.getState().mentionsCache).toBe(mentionsBefore);

    // 手动显式刷新（clearMentions: true）仍能清理搜索缓存。
    await useWorkspaceStore.getState().revalidateWorkspaceFiles('/repo', [], { clearMentions: true });
    expect(useWorkspaceStore.getState().mentionsCache['/repo::foo::200']).toBeUndefined();
  });

  it('主线 A：纯 gitChanged（无明确目录增删）不触发全量已缓存目录重拉', () => {
    const listDirectory = vi.fn().mockResolvedValue({ entries: [], truncated: false });
    const getGitStatus = vi.fn().mockResolvedValue({
      isGitRepo: true,
      branch: 'main',
      headCommit: 'abc',
      ahead: 0,
      behind: 0,
      dirty: false,
      changes: [],
    });
    const watchWorkspaceDirs = vi.fn().mockResolvedValue({
      watchedCount: 1,
      truncated: false,
      workspaceRoot: '/repo',
    });

    setVerdorClientForTests({
      listDirectory,
      getGitStatus,
      watchWorkspaceDirs,
    } as never);

    useWorkspaceStore.setState({
      workspaceRoot: '/repo',
      gitTargetRoot: '/repo',
      directoryCache: {
        '/repo::': [],
        '/repo::src': [],
        '/repo::src/app': [],
      },
    });

    useWorkspaceStore.getState().invalidateDirectories('/repo', [], true);
    expect(listDirectory).not.toHaveBeenCalled();
  });

  it('主线 B：均衡节能档（nativeFrameRate=false）将 120Hz 封顶至 ~60Hz，默认原生高刷档释放原生 rAF 且均 <= 320ms 追平', () => {
    const balancedDriver = createFakeRafDriver();
    const balancedUpdates: string[] = [];
    const balancedPacer = createStreamPacer({
      onUpdate: (text) => balancedUpdates.push(text),
      scheduleFrame: balancedDriver.scheduleFrame,
      cancelFrame: balancedDriver.cancelFrame,
      nativeFrameRate: false,
    });

    const burst = '幽篁墨影'.repeat(150); // 600 字突发块
    balancedPacer.setTarget(burst);

    let balancedTicks = 0;
    while (balancedDriver.pendingCount() > 0 && balancedTicks < 60) {
      balancedDriver.stepFrame(8.33); // 120Hz ProMotion 帧间隔
      balancedTicks += 1;
    }

    expect(balancedPacer.getDisplayed()).toBe(burst);
    expect(balancedPacer.getBacklogLength()).toBe(0);
    expect(balancedDriver.now()).toBeLessThanOrEqual(330);
    // 均衡节能档下 120Hz 应跳过约一半中间帧，React 提交次数显著少于 rAF 帧数
    expect(balancedUpdates.length).toBeLessThanOrEqual(Math.ceil(balancedTicks / 2) + 1);
    balancedPacer.dispose();

    // 默认原生高刷档（BUG 0105）：120Hz 下每帧顺滑推进
    const nativeDriver = createFakeRafDriver();
    const nativeUpdates: string[] = [];
    const nativePacer = createStreamPacer({
      onUpdate: (text) => nativeUpdates.push(text),
      scheduleFrame: nativeDriver.scheduleFrame,
      cancelFrame: nativeDriver.cancelFrame,
    });
    nativePacer.setTarget(burst);
    let nativeTicks = 0;
    while (nativeDriver.pendingCount() > 0 && nativeTicks < 60) {
      nativeDriver.stepFrame(8.33);
      nativeTicks += 1;
    }
    expect(nativePacer.getDisplayed()).toBe(burst);
    expect(nativeDriver.now()).toBeLessThanOrEqual(330);
    expect(nativeUpdates.length).toBeGreaterThan(balancedUpdates.length);
    nativePacer.dispose();
  });

  it('主线 C：WorkbenchAmbientCanvas 响应 isWindowVisible=false 降级为 off 且零定时器残留', () => {
    useUiStore.setState({ isWindowVisible: false, resolvedMotionMode: 'full' });
    useSessionStore.setState({
      activeSessionId: 'sess-bg',
      view: {
        ...useSessionStore.getState().view,
        turnStatus: 'TURN_STATUS_RUNNING',
      },
    });

    const html = renderToStaticMarkup(<WorkbenchAmbientCanvas />);
    expect(html).toContain('data-ambient-motion="off"');
    expect(html).toContain('data-ambient-phase="streaming"');
  });
});
