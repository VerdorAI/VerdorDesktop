/**
 * `[Test]` Carbon 复核缺陷回归单测：Q-08 能力位拦截、NEW-01 多节点草稿隔离、Q-14 双运行时取消隔离、
 * NEW-03 Connect ProjectSummary 归一化、NEW-04 建分支 60s 超时与 NEW-06 阶段映射/失败清进度/跨会话先转正。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrap = <K extends keyof HookDispatcher>(k: K) =>
    ((...a: unknown[]) =>
      hookBridge.current
        ? (hookBridge.current[k] as (...x: unknown[]) => unknown)(...a)
        : (actual[k] as (...x: unknown[]) => unknown)(...a)) as (typeof actual)[K];
  const wrapped: typeof actual = {
    ...actual,
    useState: wrap('useState'),
    useMemo: wrap('useMemo'),
    useCallback: wrap('useCallback'),
    useRef: wrap('useRef'),
    useEffect: wrap('useEffect'),
    useLayoutEffect: ((...a: Parameters<typeof actual.useLayoutEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useLayoutEffect(...a)) as typeof actual.useLayoutEffect,
    useSyncExternalStore: ((subscribe: () => () => void, getSnap: () => unknown, getSrv?: () => unknown) =>
      hookBridge.current ? getSnap() : actual.useSyncExternalStore(subscribe, getSnap, getSrv)) as typeof actual.useSyncExternalStore,
    useContext: wrap('useContext'),
  };
  return { ...wrapped, default: wrapped };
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

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn(), useRouter: () => undefined }));
vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ open, children }: { open?: boolean; children?: React.ReactNode }) =>
    open ? React.createElement('div', { 'data-mock-dialog': 'open' }, children) : null,
  DialogContent: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  DialogHeader: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  DialogFooter: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  DialogTitle: ({ children }: { children?: React.ReactNode }) => React.createElement('h2', null, children),
  DialogDescription: ({ children }: { children?: React.ReactNode }) => React.createElement('p', null, children),
}));

import type { DesktopProjectBridge, VerdorClient } from '@shared/contracts/desktop-api';
import {
  CAPABILITY_TEMP_CLONE_WORKTREE_V1,
  type RegisteredRepo__Output,
  type WorkspacePreset__Output,
} from '@shared/types/index';
import { buildInitialMountsForWelcomeDraft } from '@/app/layout/WelcomeStage';
import { ArchiveConfirmModal } from '@/features/archive/ArchiveConfirmModal';
import { ArchiveProvider, useArchiveActions } from '@/features/archive/ArchiveProvider';
import { resolveDraftCreateSessionMounts } from '@/features/composer/useComposerSubmit';
import {
  TempCloneInlineForm,
  resolveTempCloneProgressStageKey,
} from '@/features/project-library/TempCloneInlineForm';
import { setVerdorClientForTests } from '@/platform/runtime';
import { createWebAdapter } from '@/platform/web/adapter';
import { normalizeConnectProjectSummary } from '@/platform/web/service-rpc';
import { useArchiveStore } from '@/stores/archive.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { ProjectRpcService } from '../../../src/main/rpc/services/project.service';
import type { GrpcClientPool } from '../../../src/main/rpc/client-pool';
import { createDeferred, findElement, mountHookHarness } from './helpers/settings-test-harness';
import { makeSessionSummary } from './helpers/timeline-fixtures';

const makeRepo = (repoId: string, displayName: string): RegisteredRepo__Output => ({
  repoId,
  displayName,
  originRootPath: `/Users/dev/${repoId}`,
  description: '',
  tags: [],
  createdUnixMs: '100',
  updatedUnixMs: '100',
  revision: '1',
});

const makePreset = (workspaceId: string, repoIds: string[]): WorkspacePreset__Output => ({
  workspaceId,
  name: `WS-${workspaceId}`,
  description: '',
  pinned: false,
  repoIds,
  revision: '1',
  createdUnixMs: '100',
  updatedUnixMs: '100',
});

const flush = async () => {
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
};

const origConn = useConnectionStore.getState();
const origArchive = useArchiveStore.getState();

beforeEach(() => {
  useProjectStore.getState().reset();
  useSessionStore.getState().reset();
  useArchiveStore.setState(origArchive);
  useConnectionStore.setState({
    ...origConn,
    activeNodeId: 'node-a',
    focusedNodeId: 'node-a',
    devicesById: {
      'node-a': { deviceId: 'node-a', handshake: { capabilities: [] } } as never,
      'node-cap': { deviceId: 'node-cap', handshake: { capabilities: [CAPABILITY_TEMP_CLONE_WORKTREE_V1] } } as never,
    },
    connection: { ...origConn.connection, status: 'connected', handshake: { capabilities: [] } as never },
  });
});

afterEach(() => {
  hookBridge.current = null;
  setVerdorClientForTests(null);
  useProjectStore.getState().reset();
  useSessionStore.getState().reset();
  useArchiveStore.setState(origArchive);
  useConnectionStore.setState(origConn);
  vi.restoreAllMocks();
});

describe('Carbon 复核缺陷回归校验', () => {
  it('Q-08：缺少 temp_clone_worktree_v1 能力位时拦截结构化草稿而非静默回退，纯主仓草稿正常回退', () => {
    const tcSpecs = [{ draftId: 'tc-1', tempClone: { remoteUrl: 'https://github.com/acme/demo.git' } }];
    const branchSpecs = [{ draftId: 'br-1', repoId: 'repo-a', createBranch: 'feat/x' }];
    const plainSpecs = [{ draftId: 'draft:repo-a', repoId: 'repo-a' }];

    expect(buildInitialMountsForWelcomeDraft(tcSpecs, [], false)).toEqual({
      unsupportedStructuredMounts: true,
      hasLongBootstrapMounts: false,
    });
    expect(buildInitialMountsForWelcomeDraft(branchSpecs, ['repo-a'], false)).toEqual({
      unsupportedStructuredMounts: true,
      hasLongBootstrapMounts: false,
    });
    expect(buildInitialMountsForWelcomeDraft(plainSpecs, ['repo-a'], false)).toEqual({
      hasLongBootstrapMounts: false,
    });
    expect(buildInitialMountsForWelcomeDraft(tcSpecs, [], true).initialMounts).toHaveLength(1);

    expect(() => resolveDraftCreateSessionMounts(tcSpecs, [], false, 'node-a')).toThrow(
      '当前连接的服务版本暂不支持临时克隆与直选独立工作目录',
    );
    expect(() => resolveDraftCreateSessionMounts(branchSpecs, ['repo-a'], false, 'node-a')).toThrow(
      '当前连接的服务版本暂不支持临时克隆与直选独立工作目录',
    );
    expect(resolveDraftCreateSessionMounts(plainSpecs, ['repo-a'], false, 'node-a')).toEqual({
      repoIds: ['repo-a'],
    });
    expect(resolveDraftCreateSessionMounts(tcSpecs, [], false, 'node-cap').initialMounts).toHaveLength(1);
    expect(resolveDraftCreateSessionMounts(branchSpecs, ['repo-a'], false, 'node-cap').initialMounts).toHaveLength(1);
  });

  it('NEW-01：多节点分桶下对非活跃节点写/清草稿与加入工作区绝不污染活跃节点', () => {
    const store = useProjectStore.getState();
    store.projectNode('node-a');
    store.setDraftRepoIds(['repo-a1']);
    const tcA = store.addDraftTempCloneSpec({ remoteUrl: 'https://github.com/org/a.git' }, 'tc-a');

    // 为非活跃节点 node-b 预置已登记项目与工作区预设
    useProjectStore.setState((prev) => ({
      byNode: {
        ...prev.byNode,
        'node-b': {
          ...(prev.byNode['node-b'] ?? prev.byNode['node-a']!),
          registeredRepos: [makeRepo('repo-b1', 'B1'), makeRepo('repo-b2', 'B2'), makeRepo('repo-b3', 'B3')],
          workspacePresets: [makePreset('ws-b', ['repo-b2', 'repo-b3'])],
          draftRepoIds: [],
          draftMountSpecs: [],
          draftSelectionWarning: null,
          presetsUnsupported: false,
        },
      },
    }));

    store.setDraftRepoIds(['repo-b1'], 'node-b');
    store.toggleDraftRepoId('repo-b2', 'node-b');
    store.upsertDraftRepoMountSpec({ repoId: 'repo-b1', createBranch: 'feat/b' }, undefined, 'node-b');
    store.addDraftTempCloneSpec({ remoteUrl: 'https://github.com/org/b.git' }, 'tc-b', 'node-b');
    store.addWorkspaceToDraft(makePreset('ws-b', ['repo-b2', 'repo-b3']), 'node-b');

    let state = useProjectStore.getState();
    expect(state.activeNodeId).toBe('node-a');
    expect(state.draftRepoIds).toEqual(['repo-a1']);
    expect(state.draftMountSpecs.map((s) => s.draftId)).toEqual(['draft:repo-a1', tcA]);
    expect(state.byNode['node-b']?.draftRepoIds).toEqual(['repo-b1', 'repo-b2', 'repo-b3']);
    expect(state.byNode['node-b']?.draftMountSpecs.some((s) => s.draftId === 'tc-b')).toBe(true);
    expect(state.byNode['node-b']?.draftMountSpecs.some((s) => s.createBranch === 'feat/b')).toBe(true);

    store.removeDraftMountSpec('tc-b', 'node-b');
    expect(useProjectStore.getState().byNode['node-b']?.draftMountSpecs.some((s) => s.draftId === 'tc-b')).toBe(false);

    store.clearDraftMounts('node-b');
    state = useProjectStore.getState();
    expect(state.byNode['node-b']?.draftRepoIds).toEqual([]);
    expect(state.byNode['node-b']?.draftMountSpecs).toEqual([]);
    expect(state.draftRepoIds).toEqual(['repo-a1']);
    expect(state.draftMountSpecs.map((s) => s.draftId)).toEqual(['draft:repo-a1', tcA]);
  });

  it('Q-14 & NEW-04：Electron 与 Web 双运行时不同节点同 clientOperationId 取消互不干扰，且建分支热切升至 60s 超时', async () => {
    const cancelByNode: Record<string, ReturnType<typeof vi.fn>> = {
      'node-a': vi.fn(),
      'node-b': vi.fn(),
    };
    const cbByNode: Record<string, ((err: Error | null, res?: unknown) => void) | undefined> = {};
    const buildCallOptions = vi.fn((ms?: number) => ({ timeoutMs: ms }));

    const pool = {
      getActiveNodeId: () => 'node-a',
      require: vi.fn((_svc: string, nodeId?: string) => {
        const key = nodeId || 'node-a';
        return {
          buildMetadata: () => ({}),
          buildCallOptions,
          project: {
            attachTempCloneMount: vi.fn((_req, _md, _opts, cb) => {
              cbByNode[key] = cb;
              return { cancel: cancelByNode[key] };
            }),
            switchMountWorktree: vi.fn((_req, _md, _opts, cb) =>
              cb(null, { project: { projectId: 'p1', mounts: [] } }),
            ),
          },
        };
      }),
    } as unknown as GrpcClientPool;

    const svc = new ProjectRpcService(pool);
    const pA = svc.attachTempCloneMount(
      { projectId: 'p1', spec: { remoteUrl: 'https://github.com/org/a.git' }, clientOperationId: 'same-op' },
      'node-a',
    );
    const pB = svc.attachTempCloneMount(
      { projectId: 'p1', spec: { remoteUrl: 'https://github.com/org/b.git' }, clientOperationId: 'same-op' },
      'node-b',
    );
    expect(svc.cancelTempCloneOperation('same-op', 'node-a')).toBe(true);
    expect(cancelByNode['node-a']).toHaveBeenCalledTimes(1);
    expect(cancelByNode['node-b']).not.toHaveBeenCalled();

    cbByNode['node-a']?.(new Error('CANCELLED'));
    cbByNode['node-b']?.(null, { project: { projectId: 'p1', mounts: [] } });
    await expect(pA).rejects.toThrow();
    await expect(pB).resolves.toMatchObject({ project: { projectId: 'p1' } });

    await svc.switchMountWorktree({ projectId: 'p1', mountId: 'm1', createBranch: 'feat/wt' }, 'node-a');
    await svc.switchMountWorktree({ projectId: 'p1', mountId: 'm1', resetToOrigin: true }, 'node-a');
    const switchCalls = buildCallOptions.mock.calls.slice(-2);
    expect(switchCalls[0]?.[0]).toBe(60_000);
    expect(switchCalls[1]?.[0]).toBeUndefined();

    // WebConnectAdapter 跨节点同 opId 隔离取消
    const signalsByUrl = new Map<string, AbortSignal | undefined>();
    const makeFetch = (tag: string) =>
      vi.fn((_url: unknown, init?: RequestInit) => {
        signalsByUrl.set(tag, init?.signal ?? undefined);
        return new Promise<Response>((_res, rej) => {
          init?.signal?.addEventListener('abort', () => rej(new Error(`aborted:${tag}`)));
        });
      });
    const fetch1 = makeFetch('n1');
    const fetch2 = makeFetch('n2');
    const web = createWebAdapter({ fetchImpl: fetch1 as unknown as typeof fetch });
    const slots = (web as unknown as { nodeSlots: Map<string, unknown> }).nodeSlots;
    slots.set('n1', { nodeId: 'n1', connectBaseUrl: 'https://n1.example', bearerToken: 't1', activeFetchImpl: fetch1, connectionState: { status: 'connected' } });
    slots.set('n2', { nodeId: 'n2', connectBaseUrl: 'https://n2.example', bearerToken: 't2', activeFetchImpl: fetch2, connectionState: { status: 'connected' } });

    const w1 = web.forNode('n1').project!.attachTempCloneMount({ projectId: 'p1', spec: { remoteUrl: 'https://github.com/org/1.git' }, clientOperationId: 'same-op' });
    const w2 = web.forNode('n2').project!.attachTempCloneMount({ projectId: 'p1', spec: { remoteUrl: 'https://github.com/org/2.git' }, clientOperationId: 'same-op' });
    await Promise.resolve();
    expect(await web.forNode('n1').project!.cancelTempCloneOperation('same-op')).toBe(true);
    expect(signalsByUrl.get('n1')?.aborted).toBe(true);
    expect(signalsByUrl.get('n2')?.aborted).toBe(false);
    await expect(w1).rejects.toThrow();
    expect(await web.forNode('n2').project!.cancelTempCloneOperation('same-op')).toBe(true);
    await expect(w2).rejects.toThrow();
    web.dispose();
  });

  it('NEW-03：normalizeConnectProjectSummary 委托共享归一化补齐 Proto3 省略的空串 displayName 等字段', () => {
    const normalized = normalizeConnectProjectSummary({ projectId: 'proj-json-1', projectHash: 'abc123' });
    expect(normalized.displayName).toBe('');
    expect(normalized.displayName.trim()).toBe('');
    expect(normalized.mounts).toEqual([]);
    expect(normalized.layoutMode).toBe('empty');
    expect(normalized.archivedUnixMs).toBe('0');
  });

  it('NEW-06：TempCloneInlineForm 正确映射 ready/validating 阶段、失败清理进度缓存且 ArchiveProvider 跨会话先 await 切会话', async () => {
    expect(resolveTempCloneProgressStageKey('ready')).toBe('completed');
    expect(resolveTempCloneProgressStageKey('validating')).toBe('preparing');

    const cloneDeferred = createDeferred<unknown>();
    let capturedOpId = '';
    setVerdorClientForTests({
      project: {
        attachTempCloneMount: vi.fn((req: { clientOperationId?: string }) => {
          capturedOpId = req.clientOperationId ?? '';
          return cloneDeferred.promise;
        }),
        cancelTempCloneOperation: vi.fn().mockResolvedValue(true),
      } as unknown as DesktopProjectBridge,
    } as unknown as VerdorClient);

    const formHarness = mountHookHarness(hookBridge, TempCloneInlineForm, {
      mode: 'session',
      projectId: 'proj-1',
      initialUrl: 'https://github.com/acme/demo.git',
    });
    const formEl = findElement(formHarness.getTree(), (el) => el.props['data-slot'] === 'temp-clone-inline-form');
    const submitPromise = (formEl!.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({
      preventDefault: () => {},
    });
    await flush();
    expect(capturedOpId).toBeTruthy();

    useProjectStore.getState().applyTempCloneProgressNotice({
      projectId: 'proj-1',
      clientOperationId: capturedOpId,
      remoteUrl: 'https://github.com/acme/demo.git',
      mountAlias: 'demo',
      stage: 'ready',
      percent: 100,
      detail: '',
      errorReason: '',
    });
    const readyHtml = renderToStaticMarkup(formHarness.rerender() as React.ReactElement);
    expect(readyHtml).toContain('临时克隆已完成');
    expect(readyHtml).not.toContain('正在准备克隆环境');

    // 触发失败分支：store 应同步清理 tempCloneProgressByOpId[opId]
    cloneDeferred.reject(new Error('clone failed'));
    await submitPromise;
    await flush();
    expect(useProjectStore.getState().tempCloneProgressByOpId[capturedOpId]).toBeUndefined();
    formHarness.unmount();

    // ArchiveProvider 跨会话「先转正」：必须等 selectSession 完成后才递增 mountPopoverRequestId
    const selectDeferred = createDeferred<void>();
    const selectSessionSpy = vi.fn(() => selectDeferred.promise);
    const otherSess = makeSessionSummary({ sessionId: 'sess-other', title: '另一会话' });
    useSessionStore.setState({
      sessions: [otherSess],
      activeSessionId: 'sess-current',
      selectSession: selectSessionSpy as never,
    });
    useArchiveStore.setState({
      ...origArchive,
      supported: true,
      previewSupported: true,
      load: vi.fn(async () => {}),
      preview: vi.fn(async () => ({ items: [], snapshotRetentionDays: 30 })),
    });

    const beforeReqId = useProjectStore.getState().mountPopoverRequestId;
    const providerHarness = mountHookHarness(hookBridge, ArchiveProvider, { children: null });
    const actions = (providerHarness.getTree() as React.ReactElement<{ value: ReturnType<typeof useArchiveActions> }>).props.value;
    void actions.archive([otherSess]);
    await flush();
    providerHarness.rerender();

    const modalEl = findElement(providerHarness.getTree(), (el) => el.type === ArchiveConfirmModal);
    const promotePromise = (modalEl!.props.onPromoteTempClone as (m: string) => Promise<void>)('tc-1');
    await flush();
    expect(selectSessionSpy).toHaveBeenCalledWith('sess-other', 'node-a');
    expect(useProjectStore.getState().mountPopoverRequestId).toBe(beforeReqId);

    selectDeferred.resolve();
    await promotePromise;
    expect(useProjectStore.getState().mountPopoverRequestId).toBe(beforeReqId + 1);
    providerHarness.unmount();
  });
});
