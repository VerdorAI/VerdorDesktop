import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectMount__Output, ProjectSummary__Output, SessionSummary__Output } from '@shared/types/index';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { createDeferred, findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useState: ((...args: Parameters<typeof actual.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...args) : actual.useState(...args)) as typeof actual.useState,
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

import {
  FileHoverCard,
  FileSnippetCache,
  SmartThreadLink,
  defaultSessionFileSnippetSource,
  type FileSnippetResult,
  type FileSnippetSource,
} from '@/features/link-preview';
import * as runtimeModule from '@/platform/runtime';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

function collectText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join('');
  if (typeof node === 'object' && 'props' in node) {
    const props = (node as React.ReactElement<{ children?: React.ReactNode }>).props;
    return collectText(props?.children);
  }
  return '';
}

async function flushMicrotasks(rounds = 4): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
}

const mountDoc: ProjectMount__Output = {
  mountId: 'mount-doc',
  repoId: 'repo-doc',
  mountAlias: 'VerdorDocument',
  originRootPath: '/Users/dev/VerdorAI/VerdorDocument',
  activeTargetPath: '/Users/dev/VerdorAI/VerdorDocument',
  activeWorktreeBranch: 'main',
  isWorktree: false,
  status: 'active',
  sortOrder: 0,
  mountKind: 'repo_link',
  remoteUrl: '',
  cloneRef: '',
  cloneDepth: 0,
  parentMountId: '',
  autoAttachNewWorktrees: false,
};

const mountDesktop: ProjectMount__Output = {
  mountId: 'mount-desktop',
  repoId: 'repo-desktop',
  mountAlias: 'VerdorDesktop',
  originRootPath: '/Users/dev/VerdorAI/VerdorDesktop',
  activeTargetPath: '/Users/dev/VerdorAI/VerdorDesktop',
  activeWorktreeBranch: 'main',
  isWorktree: false,
  status: 'mounted',
  sortOrder: 1,
  mountKind: 'repo_link',
  remoteUrl: '',
  cloneRef: '',
  cloneDepth: 0,
  parentMountId: '',
  autoAttachNewWorktrees: false,
};

function makeMultiMountSession(): SessionSummary__Output {
  return {
    sessionId: 'sess-bug-0038',
    title: 'BUG 0038 测试会话',
    workspaceRoot: '/Users/dev/.verdor/daemon/p/310178367b5f5653',
    effectiveCwd: '/Users/dev/.verdor/daemon/p/310178367b5f5653',
    worktreePath: '',
    worktreeBranch: '',
    harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
    harnessCapabilities: null,
    externalSessionId: '',
    instructionMeta: null,
    latestSeq: '1',
    activeTurnId: '',
    turnStatus: 'TURN_STATUS_COMPLETED',
    createdUnixMs: '0',
    updatedUnixMs: '0',
    modelProvider: '',
    modelId: '',
    undoCount: 0,
    redoCount: 0,
    projectId: 'proj-bug-0038',
    projectHash: '310178367b5f5653',
    mountedRepos: [mountDoc, mountDesktop],
    parentSessionId: '',
    subsessionDepth: 0,
    subsessionState: '',
    spawnPurpose: '',
    configOptions: [],
    tags: [],
    lastReadSeq: '0',
    pendingContextDeltaCount: 0,
    pinned: false,
    archivedUnixMs: '0',
    hasArchiveSnapshot: false,
    archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED',
    forkedFromSessionId: '',
    providerId: '',
    controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD',
    spawnedBySessionId: '',
    controlUpdatedUnixMs: '0',
    activeSegmentId: '0',
    segmentCount: 0,
    pendingContinuationId: '',
    continuationState: 'CONTINUATION_PHASE_UNSPECIFIED',
    accountId: 'default',
    accountLabel: '',
    workspaceId: '',
    waitingForDecision: false,
    foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
    editDiff: null,
  };
}

describe('BUG 0038 · FileHoverCard 异步兜底加载、零负缓存锁死与 TTL 主动卸载', () => {
  afterEach(() => {
    hookBridge.current = null;
    useWorkspaceStore.getState().reset();
    useSessionStore.getState().reset();
    useProjectStore.getState().reset();
    useUiStore.getState().reset();
    runtimeModule.resetVerdorClientForTests();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('缓存未命中时展示加载态并异步加载正文；命中缓存后二次悬停零重复请求', async () => {
    const cache = new FileSnippetCache({ ttlMs: 15_000 });
    const deferred = createDeferred<FileSnippetResult | null>();
    const readFileSnippet = vi.fn(() => deferred.promise);
    const source: FileSnippetSource = { readFileSnippet };

    try {
      const harness = mountHookHarness(hookBridge, FileHoverCard, {
        target: { filePath: 'src/index.ts', startLine: 2 },
        workspaceRoot: '/repo/demo',
        snippetSource: source,
        cache,
      });

      // 初始未命中缓存：展示优雅加载态并已发起异步拉取
      expect(findElement(harness.getTree(), (el) => el.props['data-slot'] === 'file-hover-loading')).not.toBeNull();
      expect(collectText(harness.getTree())).toContain('正在读取文件内容…');
      expect(readFileSnippet).toHaveBeenCalledTimes(1);

      // 异步返回正文后重新渲染，应直接呈现代码窗口并写入缓存
      deferred.resolve({
        filePath: 'src/index.ts',
        content: 'const a = 1;\nexport const answer = 42;\n',
        language: 'typescript',
        sourceKind: 'workspace_rpc',
      });
      await flushMicrotasks();
      const readyTree = harness.rerender();

      expect(findElement(readyTree, (el) => el.props['data-slot'] === 'file-hover-loading')).toBeNull();
      expect(findElement(readyTree, (el) => el.props['data-slot'] === 'file-hover-scroll')).not.toBeNull();
      expect(collectText(readyTree)).toContain('export const answer = 42;');
      expect(cache.size).toBe(1);

      harness.unmount();

      // 二次悬停命中内存缓存，不再触发新的异步读取
      const secondHarness = mountHookHarness(hookBridge, FileHoverCard, {
        target: { filePath: 'src/index.ts', startLine: 2 },
        workspaceRoot: '/repo/demo',
        snippetSource: source,
        cache,
      });
      expect(findElement(secondHarness.getTree(), (el) => el.props['data-slot'] === 'file-hover-loading')).toBeNull();
      expect(collectText(secondHarness.getTree())).toContain('export const answer = 42;');
      expect(readFileSnippet).toHaveBeenCalledTimes(1);
      secondHarness.unmount();
    } finally {
      cache.dispose();
    }
  });

  it('瞬时失败或返回 null 不写入负缓存锁死，支持点击重试与再次悬停重新异步读取成功', async () => {
    const cache = new FileSnippetCache({ ttlMs: 15_000 });
    const readFileSnippet = vi
      .fn<FileSnippetSource['readFileSnippet']>()
      .mockRejectedValueOnce(new Error('UNAVAILABLE: temporary network blip'))
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        filePath: 'src/recover.ts',
        content: 'export const recovered = true;',
        language: 'typescript',
        sourceKind: 'workspace_rpc',
      });
    const source: FileSnippetSource = { readFileSnippet };

    try {
      // 1. 首次悬停遭遇瞬时异常 -> 展示可重试提示，不写入负缓存
      const harness = mountHookHarness(hookBridge, FileHoverCard, {
        target: { filePath: 'src/recover.ts' },
        workspaceRoot: '/repo/demo',
        snippetSource: source,
        cache,
      });
      await flushMicrotasks();
      const errTree = harness.rerender();

      const unavailable = findElement(errTree, (el) => el.props['data-slot'] === 'file-hover-unavailable');
      expect(unavailable?.props['data-reason']).toBe('transient_error');
      expect(collectText(errTree)).not.toContain('当前会话缓存中暂无该文件的完整正文快照');
      expect(cache.size).toBe(0);

      // 2. 点击「重新读取」触发第二次异步读取（返回 null）-> 仍不写入负缓存
      const retryBtn = findElement(errTree, (el) => el.props['data-slot'] === 'file-hover-retry');
      expect(retryBtn).not.toBeNull();
      (retryBtn!.props.onClick as () => void)();
      harness.rerender();
      await flushMicrotasks();
      const nullTree = harness.rerender();

      expect(readFileSnippet).toHaveBeenCalledTimes(2);
      expect(findElement(nullTree, (el) => el.props['data-slot'] === 'file-hover-unavailable')).not.toBeNull();
      expect(cache.size).toBe(0);
      harness.unmount();

      // 3. 移出后再次悬停 -> 未被负缓存锁死，立即发起第三次异步读取并成功渲染正文
      const secondHover = mountHookHarness(hookBridge, FileHoverCard, {
        target: { filePath: 'src/recover.ts' },
        workspaceRoot: '/repo/demo',
        snippetSource: source,
        cache,
      });
      await flushMicrotasks();
      const okTree = secondHover.rerender();

      expect(readFileSnippet).toHaveBeenCalledTimes(3);
      expect(collectText(okTree)).toContain('export const recovered = true;');
      expect(cache.size).toBe(1);
      secondHover.unmount();
    } finally {
      cache.dispose();
    }
  });

  it('精准区分二进制文件与文件不存在反馈，并保证并发读取单飞去重与组件卸载防竞态', async () => {
    const cache = new FileSnippetCache({ ttlMs: 15_000 });
    try {
      // 1. 单飞去重：并发 2 次 load 仅触发 1 次底层读取
      const deferred = createDeferred<FileSnippetResult | null>();
      const slowRead = vi.fn(() => deferred.promise);
      const slowSource: FileSnippetSource = { readFileSnippet: slowRead };

      const p1 = cache.load('/repo\nsrc/dup.ts', slowSource, {
        workspaceRoot: '/repo',
        filePath: 'src/dup.ts',
      });
      const p2 = cache.load('/repo\nsrc/dup.ts', slowSource, {
        workspaceRoot: '/repo',
        filePath: 'src/dup.ts',
      });
      expect(slowRead).toHaveBeenCalledTimes(1);
      expect(cache.inFlightCount).toBe(1);

      deferred.resolve({
        filePath: 'src/dup.ts',
        content: 'export const deduped = 1;',
        sourceKind: 'workspace_rpc',
      });
      const [r1, r2] = await Promise.all([p1, p2]);
      expect(r1).toEqual(r2);
      expect(cache.inFlightCount).toBe(0);

      // 2. 二进制文件与不存在文件呈现区分化反馈
      const readWorkspaceSpy = vi
        .fn()
        .mockResolvedValueOnce({ isBinary: true, textContent: '', totalBytes: 128 })
        .mockRejectedValueOnce(new Error('NOT_FOUND: file does not exist'));
      vi.spyOn(runtimeModule, 'getVerdorClient').mockReturnValue({
        readWorkspaceFile: readWorkspaceSpy,
      } as never);

      const binHarness = mountHookHarness(hookBridge, FileHoverCard, {
        target: { filePath: 'assets/archive.bin' },
        workspaceRoot: '/repo/demo',
        snippetSource: defaultSessionFileSnippetSource,
        cache,
      });
      await flushMicrotasks();
      const binTree = binHarness.rerender();
      const binUnavailable = findElement(binTree, (el) => el.props['data-slot'] === 'file-hover-unavailable');
      expect(binUnavailable?.props['data-reason']).toBe('binary');
      expect(collectText(binTree)).toContain('二进制文件');
      expect(findElement(binTree, (el) => el.props['data-slot'] === 'file-hover-retry')).toBeNull();
      binHarness.unmount();

      const missingHarness = mountHookHarness(hookBridge, FileHoverCard, {
        target: { filePath: 'src/ghost.ts' },
        workspaceRoot: '/repo/demo',
        snippetSource: defaultSessionFileSnippetSource,
        cache,
      });
      await flushMicrotasks();
      const missingTree = missingHarness.rerender();
      const missingUnavailable = findElement(
        missingTree,
        (el) => el.props['data-slot'] === 'file-hover-unavailable',
      );
      expect(missingUnavailable?.props['data-reason']).toBe('not_found');
      expect(collectText(missingTree)).toContain('未找到该文件');
      expect(findElement(missingTree, (el) => el.props['data-slot'] === 'file-hover-retry')).not.toBeNull();
      missingHarness.unmount();

      // 3. 组件快速卸载防竞态（cancelled 守卫）
      const raceDeferred = createDeferred<FileSnippetResult | null>();
      const raceSource: FileSnippetSource = { readFileSnippet: vi.fn(() => raceDeferred.promise) };
      const raceHarness = mountHookHarness(hookBridge, FileHoverCard, {
        target: { filePath: 'src/race.ts' },
        workspaceRoot: '/repo/demo',
        snippetSource: raceSource,
        cache,
      });
      raceHarness.unmount();
      raceDeferred.resolve({
        filePath: 'src/race.ts',
        content: 'export const late = true;',
        sourceKind: 'workspace_rpc',
      });
      await flushMicrotasks();
      expect(cache.get('/repo/demo\nsrc/race.ts')?.content).toBe('export const late = true;');
    } finally {
      cache.dispose();
    }
  });

  it('多挂载兄弟仓库兜底检索、虚拟投影根清洗，且 SmartThreadLink 不重复叠加 baseDir', async () => {
    const project: ProjectSummary__Output = {
      projectId: 'proj-bug-0038',
      projectHash: '310178367b5f5653',
      displayName: 'VerdorAI',
      layoutMode: 'multi',
      projectionDir: '/Users/dev/.verdor/daemon/p/310178367b5f5653',
      archivedUnixMs: '0',
      mounts: [mountDoc, mountDesktop],
      createdUnixMs: '0',
      updatedUnixMs: '0',
    };
    useProjectStore.setState({
      projectsById: { 'proj-bug-0038': project },
      activeMountIdBySession: { 'sess-bug-0038': 'mount-doc' },
    });
    useSessionStore.setState({
      activeSessionId: 'sess-bug-0038',
      view: {
        ...useSessionStore.getState().view,
        session: makeMultiMountSession(),
      },
    });
    useWorkspaceStore.setState({ workspaceRoot: mountDoc.activeTargetPath });

    const readWorkspaceSpy = vi.fn(async ({ workspaceRoot, relativePath }: { workspaceRoot: string; relativePath: string }) => {
      if (workspaceRoot === mountDesktop.activeTargetPath && relativePath === 'src/renderer/App.tsx') {
        return { isBinary: false, textContent: 'export function App() {}', totalBytes: 24 };
      }
      throw new Error('NOT_FOUND: no such file');
    });
    vi.spyOn(runtimeModule, 'getVerdorClient').mockReturnValue({
      readWorkspaceFile: readWorkspaceSpy,
    } as never);

    // 传入虚拟投影根（p/<hash>）且当前聚焦在 VerdorDocument，但文件位于兄弟挂载 VerdorDesktop
    const outcome = await defaultSessionFileSnippetSource.readFileSnippetOutcome!({
      workspaceRoot: '/Users/dev/.verdor/daemon/p/310178367b5f5653',
      filePath: 'src/renderer/App.tsx',
    });
    expect(outcome).toMatchObject({
      kind: 'ok',
      snippet: {
        content: 'export function App() {}',
        sourceKind: 'workspace_rpc',
      },
    });
    expect(readWorkspaceSpy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        workspaceRoot: mountDoc.activeTargetPath,
        relativePath: 'src/renderer/App.tsx',
      }),
    );
    expect(readWorkspaceSpy).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        workspaceRoot: mountDesktop.activeTargetPath,
        relativePath: 'src/renderer/App.tsx',
      }),
    );

    // 显式指定当前挂载后，即使其他仓库存在同名文件也不允许回退。
    readWorkspaceSpy.mockClear();
    const missing = await defaultSessionFileSnippetSource.readFileSnippetOutcome!({
      workspaceRoot: mountDoc.activeTargetPath,
      filePath: `${mountDoc.mountAlias}/src/renderer/App.tsx`,
    });
    expect(missing).toMatchObject({ kind: 'unavailable', reason: 'not_found' });
    expect(readWorkspaceSpy).toHaveBeenCalledTimes(1);
    expect(readWorkspaceSpy).toHaveBeenCalledWith(expect.objectContaining({
      workspaceRoot: mountDoc.activeTargetPath, relativePath: 'src/renderer/App.tsx',
    }));

    // SmartThreadLink 在解析出相对路径后，透传给 LinkHoverCard 的 baseDir 应置空避免二次拼接
    const linkHarness = mountHookHarness(hookBridge, SmartThreadLink, {
      href: './0008.md',
      baseDir: 'engineering/spec',
      workspaceRoot: mountDoc.activeTargetPath,
      children: '0008.md',
    });
    const resolvedEl = linkHarness.getTree() as React.ReactElement<{
      route: { kind: string; file: { filePath: string } };
      baseDir?: string;
      hoverBaseDir?: string;
    }>;
    expect(resolvedEl.props.route.kind).toBe('file');
    expect(resolvedEl.props.route.file.filePath).toBe('engineering/spec/0008.md');
    expect(resolvedEl.props.baseDir).toBe('engineering/spec');
    expect(resolvedEl.props.hoverBaseDir).toBeUndefined();
    linkHarness.unmount();
  });

  it('FileSnippetCache TTL 到期后通过定时器主动卸载释放内存，且 clear/dispose 零残留定时器', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T12:00:00.000Z'));

    const cache = new FileSnippetCache({ ttlMs: 15_000, maxEntries: 8, maxBytes: 1024 * 1024 });
    try {
      // 写入 null 不缓存、不启动定时器
      cache.set('ignored-null', null);
      expect(cache.size).toBe(0);
      expect(cache.byteSize).toBe(0);
      expect(vi.getTimerCount()).toBe(0);

      // t = 0 写入 k1（100 字节）
      cache.set('k1', { filePath: 'a.ts', content: 'a'.repeat(50), sourceKind: 'custom' });
      expect(cache.size).toBe(1);
      expect(cache.byteSize).toBe(100);
      expect(vi.getTimerCount()).toBe(1);

      // t = 5s 写入 k2（200 字节），共用最早到期单定时器
      await vi.advanceTimersByTimeAsync(5_000);
      cache.set('k2', { filePath: 'b.ts', content: 'b'.repeat(100), sourceKind: 'custom' });
      expect(cache.size).toBe(2);
      expect(cache.byteSize).toBe(300);
      expect(vi.getTimerCount()).toBe(1);

      // t = 15s：无需任何 get/set 调用，k1 自动到期卸载，仅保留 k2 并自动对齐下一到期定时器
      await vi.advanceTimersByTimeAsync(10_000);
      expect(cache.size).toBe(1);
      expect(cache.byteSize).toBe(200);
      expect(vi.getTimerCount()).toBe(1);

      // t = 20s：k2 到期卸载，内存归零且所有定时器清空
      await vi.advanceTimersByTimeAsync(5_000);
      expect(cache.size).toBe(0);
      expect(cache.byteSize).toBe(0);
      expect(vi.getTimerCount()).toBe(0);

      // dispose 立即清理未到期条目与定时器
      cache.set('k3', { filePath: 'c.ts', content: 'c'.repeat(20), sourceKind: 'custom' });
      expect(vi.getTimerCount()).toBe(1);
      cache.dispose();
      expect(cache.size).toBe(0);
      expect(cache.byteSize).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      cache.dispose();
    }
  });
});
