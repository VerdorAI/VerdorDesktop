import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopProjectBridge, VerdorClient, VerdorDesktopApi } from '@shared/contracts/desktop-api';
import {
  ArchiveTempCloneAction,
  CAPABILITY_TEMP_CLONE_WORKTREE_V1,
  PROJECT_LONG_RPC_TIMEOUT_MS,
  type ProjectMount__Output,
  type ProjectSummary__Output,
  type RegisteredRepo__Output,
} from '@shared/types/index';
import { ElectronIpcAdapter } from '@/platform/electron-adapter';
import { setVerdorClientForTests } from '@/platform/runtime';
import { createWebAdapter } from '@/platform/web/adapter';
import { normalizeNoticeFrame } from '@/platform/web/streams';
import { useArchiveStore } from '@/stores/archive.store';
import { useConnectionStore } from '@/stores/connection.store';
import {
  buildDraftProjectMounts,
  formatMountDisplayTarget,
  hasTempCloneWorktreeCapability,
  isPlainHttpGitUrl,
  useProjectStore,
} from '@/stores/project.store';
import { getCurrentRightSideActivationContext } from '@/stores/right-side-activation';
import { parseBootstrapPhase } from '@/stores/session/bootstrap';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { ProjectRpcService } from '../../../src/main/rpc/services/project.service';
import { SessionRpcService } from '../../../src/main/rpc/services/session.service';
import type { GrpcClientPool } from '../../../src/main/rpc/client-pool';

const REPO_A: RegisteredRepo__Output = {
  repoId: 'repo-a',
  displayName: 'Core Repo',
  originRootPath: '/Users/dev/core',
  description: '',
  tags: [],
  createdUnixMs: '100',
  updatedUnixMs: '100',
  revision: '1',
  gitMeta: {
    isGitRepo: true,
    hostKind: 'github',
    remoteOwner: 'org',
    remoteRepo: 'core',
    remoteWebUrl: 'https://github.com/org/core',
    currentBranch: 'main',
  },
};

const makeMount = (overrides: Partial<ProjectMount__Output> = {}): ProjectMount__Output => ({
  mountId: 'm-1',
  repoId: 'repo-a',
  mountAlias: 'core',
  originRootPath: '/Users/dev/core',
  activeTargetPath: '/Users/dev/core',
  activeWorktreeBranch: 'main',
  status: 'active',
  isWorktree: false,
  sortOrder: 0,
  mountKind: 'repo_link',
  remoteUrl: '',
  cloneRef: '',
  cloneDepth: 0,
  parentMountId: '',
  autoAttachNewWorktrees: false,
  ...overrides,
});

const makeProject = (mounts: ProjectMount__Output[] = []): ProjectSummary__Output => ({
  projectId: 'proj-1',
  projectHash: 'a1b2c3d4',
  displayName: 'Session Project',
  projectionDir: '/Users/dev/.verdor/daemon/p/a1b2c3d4',
  layoutMode: mounts.length === 0 ? 'empty' : mounts.length === 1 ? 'single' : 'multi',
  mounts,
  createdUnixMs: '1000',
  updatedUnixMs: '1000',
  archivedUnixMs: '0',
});

function installMockClient(project: Partial<DesktopProjectBridge>, extra: Partial<VerdorClient> = {}) {
  const client = {
    project: project as DesktopProjectBridge,
    listSessions: vi.fn().mockResolvedValue([]),
    listSessionsPage: vi.fn().mockResolvedValue({ sessions: [], total: 0, archiveSupported: true }),
    getGitStatus: vi.fn().mockResolvedValue(null),
    listWorktrees: vi.fn().mockResolvedValue([]),
    ...extra,
  } as unknown as VerdorClient;
  setVerdorClientForTests(client);
  return client;
}

describe('Wave 3A: temp clone & direct worktree core', () => {
  beforeEach(() => {
    useProjectStore.getState().reset();
    useSessionStore.getState().reset();
    useArchiveStore.getState().reset();
    useConnectionStore.setState({
      focusedNodeId: 'node-1',
      activeNodeId: 'node-1',
      devices: [],
      devicesById: {},
      connection: {
        status: 'connected',
        mode: 'persistent',
        transportLabel: 'Local',
        endpointAddress: '/tmp/verdor.sock',
        clientId: 'client-1',
        handshake: {
          daemonId: 'node-1',
          daemonEpoch: 'e1',
          daemonVersion: '0.9.0',
          protocolVersion: 1,
          hostname: 'mac',
          daemonOs: 'darwin',
          daemonArch: 'arm64',
          releaseChannel: 'stable',
          capabilities: [CAPABILITY_TEMP_CLONE_WORKTREE_V1],
          ephemeral: false,
          installKind: 'DAEMON_INSTALL_KIND_UNSPECIFIED',
          updatable: false,
          updateBlockedReason: '',
          remoteUpdateAllowed: false,
          activeTurnCount: 0,
          runningTaskCount: 0,
          homeDir: '/Users/dev',
        },
        harnesses: [],
        error: null,
        connectedAtUnixMs: 1,
      },
    });
  });

  afterEach(() => {
    setVerdorClientForTests(null);
    vi.restoreAllMocks();
  });

  it('masks temp_clone paths, checks capability per node, and parses bootstrap phases', () => {
    const tempMount = makeMount({
      mountId: 'm-tc',
      repoId: '',
      mountAlias: 'demo-repo',
      originRootPath: '',
      activeTargetPath: '/Users/dev/.verdor/daemon/p/deadbeef/demo-repo',
      mountKind: 'temp_clone',
      remoteUrl: 'https://github.com/acme/demo-repo.git',
    });
    expect(formatMountDisplayTarget(tempMount)).toBe('https://github.com/acme/demo-repo.git');
    expect(formatMountDisplayTarget({ ...tempMount, remoteUrl: '' })).toBe('demo-repo');
    expect(formatMountDisplayTarget(makeMount({ activeTargetPath: '/Users/dev/wt/feat' }))).toBe('/Users/dev/wt/feat');
    expect(isPlainHttpGitUrl('http://git.internal/org/repo.git')).toBe(true);
    expect(isPlainHttpGitUrl('git://git.internal/org/repo.git')).toBe(true);
    expect(isPlainHttpGitUrl('https://github.com/org/repo.git')).toBe(false);
    expect(isPlainHttpGitUrl('git+ssh://git@github.com/org/repo.git')).toBe(false);
    expect(parseBootstrapPhase('temp_clone:demo-repo')).toEqual({ kind: 'temp_clone', alias: 'demo-repo' });
    expect(parseBootstrapPhase('worktree_create', 'feat/x')).toEqual({ kind: 'worktree_create', target: 'feat/x' });

    expect(hasTempCloneWorktreeCapability()).toBe(true);
    expect(useProjectStore.getState().hasTempCloneWorktreeCapability('node-1')).toBe(true);
    useConnectionStore.setState({
      devicesById: { 'node-legacy': { deviceId: 'node-legacy', handshake: { capabilities: ['artifacts_v1'] } } as never },
    });
    expect(hasTempCloneWorktreeCapability('node-legacy')).toBe(false);
  });

  it('syncs draftMountSpecs with draftRepoIds and builds rich & legacy draft mounts', () => {
    const store = useProjectStore.getState();
    const tcId = store.addDraftTempCloneSpec({ remoteUrl: 'https://github.com/acme/demo.git', cloneRef: 'main', depth: 1 });
    expect(tcId).toBeTruthy();

    store.setDraftRepoIds(['repo-a']);
    expect(useProjectStore.getState().draftRepoIds).toEqual(['repo-a']);
    expect(useProjectStore.getState().draftMountSpecs).toHaveLength(2);

    store.upsertDraftRepoMountSpec({
      repoId: 'repo-a',
      worktreePath: '/Users/dev/core-wt/feat',
      worktreeBranch: 'feat/ui',
      autoAttachNewWorktrees: true,
    });
    store.upsertDraftRepoMountSpec({ repoId: 'repo-a', createBranch: 'feat/next', baseRef: 'main' }, { parallel: true });
    expect(useProjectStore.getState().draftRepoIds).toEqual(['repo-a']);
    expect(useProjectStore.getState().draftMountSpecs).toHaveLength(3);

    expect(buildDraftProjectMounts(['repo-a'], [REPO_A])[0]?.mountId).toBe('draft:repo-a');
    const richMounts = buildDraftProjectMounts(useProjectStore.getState().draftMountSpecs, [REPO_A]);
    expect(richMounts.map((m) => [m.mountKind, m.activeTargetPath, m.activeWorktreeBranch])).toEqual([
      ['temp_clone', '', 'main'],
      ['repo_link', '/Users/dev/core-wt/feat', 'feat/ui'],
      ['repo_link', '/Users/dev/core', 'feat/next'],
    ]);
    expect(richMounts[1]?.autoAttachNewWorktrees).toBe(true);

    store.removeDraftMountSpec(tcId);
    expect(useProjectStore.getState().draftMountSpecs).toHaveLength(2);
    store.clearDraftMounts();
    expect(useProjectStore.getState().draftMountSpecs).toEqual([]);
    expect(useProjectStore.getState().draftRepoIds).toEqual([]);
  });

  it('runs temp clone, promote, mount options, worktree discovery & notice routing in store', async () => {
    const tcMount = makeMount({
      mountId: 'm-tc',
      repoId: '',
      mountAlias: 'demo',
      activeTargetPath: '/Users/dev/.verdor/daemon/p/a1b2c3d4/demo',
      mountKind: 'temp_clone',
      remoteUrl: 'https://github.com/acme/demo.git',
    });
    const promotedRepo: RegisteredRepo__Output = { ...REPO_A, repoId: 'repo-promoted', displayName: 'Demo', originRootPath: '/Users/dev/promoted/demo' };
    const promotedMount = makeMount({ mountId: 'm-tc', repoId: 'repo-promoted', originRootPath: '/Users/dev/promoted/demo', activeTargetPath: '/Users/dev/promoted/demo' });
    const listRegisteredRepos = vi.fn().mockResolvedValue([REPO_A, promotedRepo]);
    const getProject = vi.fn().mockResolvedValue(makeProject([tcMount]));
    installMockClient({
      listRegisteredRepos,
      getProject,
      attachTempCloneMount: vi.fn().mockResolvedValue({ project: makeProject([tcMount]), mount: tcMount, headCommitSha: 'abc123', activeBranch: 'main', insecureTransport: false }),
      cancelTempCloneOperation: vi.fn().mockResolvedValue(true),
      inspectTempCloneMount: vi.fn().mockResolvedValue({
        mountId: 'm-tc', remoteUrl: 'https://github.com/acme/demo.git', activeBranch: 'main', headCommitSha: 'abc123',
        dirtyFileCount: 2, unpushedCommitCount: 1, stashCount: 0, inspectFailed: false, hasUnsavedChanges: true, diskUsageBytes: '4096',
      }),
      promoteTempCloneMount: vi.fn().mockResolvedValue({ repo: promotedRepo, project: makeProject([promotedMount]), mount: promotedMount }),
      updateProjectMountOptions: vi.fn().mockResolvedValue({ project: makeProject([makeMount({ autoAttachNewWorktrees: true })]), mount: makeMount({ autoAttachNewWorktrees: true }) }),
      discoverProjectWorktrees: vi.fn().mockResolvedValue({
        candidates: [
          { repoId: 'repo-a', parentMountId: 'm-1', repoDisplayName: 'Core Repo', worktreePath: '/Users/dev/core-wt/feat-a', branch: 'feat-a', headCommit: '111', alreadyMounted: false },
          { repoId: 'repo-a', parentMountId: 'm-1', repoDisplayName: 'Core Repo', worktreePath: '/Users/dev/core-wt/mounted', branch: 'mounted', headCommit: '222', alreadyMounted: true },
        ],
      }),
    });

    useProjectStore.getState().handleNotice(normalizeNoticeFrame({
      notice_id: '10',
      temp_clone_progress: { project_id: 'proj-1', client_operation_id: 'op-1', remote_url: 'https://github.com/acme/demo.git', mount_alias: 'demo', stage: 'cloning', percent: 45, detail: 'Receiving objects' },
    }));
    expect(useProjectStore.getState().tempCloneProgressByOpId['op-1']?.percent).toBe(45);

    const attached = await useProjectStore.getState().attachTempCloneMount({ projectId: 'proj-1', spec: { remoteUrl: 'https://github.com/acme/demo.git' }, clientOperationId: 'op-1' });
    expect(attached.mount?.mountKind).toBe('temp_clone');
    expect(useProjectStore.getState().tempCloneProgressByOpId['op-1']).toBeUndefined();

    expect(await useProjectStore.getState().cancelTempCloneOperation('op-2')).toBe(true);
    expect((await useProjectStore.getState().inspectTempCloneMount({ projectId: 'proj-1', mountId: 'm-tc' })).hasUnsavedChanges).toBe(true);
    await useProjectStore.getState().promoteTempCloneMount({ projectId: 'proj-1', mountId: 'm-tc', targetRootPath: '/Users/dev/promoted/demo' });
    expect(useProjectStore.getState().registeredRepos.some((r) => r.repoId === 'repo-promoted')).toBe(true);

    await useProjectStore.getState().updateProjectMountOptions({ projectId: 'proj-1', mountId: 'm-1', autoAttachNewWorktrees: true });
    expect(await useProjectStore.getState().discoverProjectWorktrees({ projectId: 'proj-1' })).toHaveLength(1);
    useProjectStore.getState().dismissDiscoveredWorktree('proj-1', '/Users/dev/core-wt/feat-a');
    expect(useProjectStore.getState().discoveredWorktreesByProjectId['proj-1']).toEqual([]);

    useProjectStore.getState().handleNotice(normalizeNoticeFrame({
      notice_id: '11',
      worktree_discovered: {
        project_id: 'proj-1',
        item: { repo_id: 'repo-a', parent_mount_id: 'm-1', repo_display_name: 'Core Repo', worktree_path: '/Users/dev/core-wt/feat-b', branch: 'feat-b', head_commit: '333', already_mounted: false },
        auto_attached: false,
      },
    }));
    expect(useProjectStore.getState().discoveredWorktreesByProjectId['proj-1']).toHaveLength(1);

    const topoNotice = normalizeNoticeFrame({
      notice_id: '12',
      project_topology_changed: { project_id: 'proj-1', action: 'auto_attach_worktree', mount_id: 'm-2', active_target_path: '/Users/dev/core-wt/feat-b', mount_kind: 'repo_link', remote_url: '' },
    });
    await useProjectStore.getState().applyTopologyNotice(topoNotice.projectTopologyChanged!);
    expect(useProjectStore.getState().discoveredWorktreesByProjectId['proj-1']).toEqual([]);
    expect(topoNotice.projectTopologyChanged?.mountKind).toBe('repo_link');
  });

  it('enforces 210_000ms timeouts and cancellation across Electron RPC, IPC adapter & Web adapter', async () => {
    const buildCallOptions = vi.fn((ms?: number) => ({ timeoutMs: ms }));
    const cancelSpy = vi.fn();
    const cbHolder: { fn?: (err: Error | null, res?: unknown) => void } = {};
    const pool = {
      require: vi.fn().mockReturnValue({
        buildMetadata: () => ({}),
        buildCallOptions,
        project: {
          attachTempCloneMount: vi.fn((_req, _md, _opts, cb) => {
            cbHolder.fn = cb;
            return { cancel: cancelSpy };
          }),
          promoteTempCloneMount: vi.fn((_req, _md, _opts, cb) => cb(null, { repo: REPO_A, project: makeProject([makeMount()]) })),
          createProject: vi.fn((_req, _md, _opts, cb) => cb(null, { project: makeProject() })),
        },
        session: {
          createSession: vi.fn((_req, _md, _opts, cb) => cb(null, { session: { sessionId: 's-1', projectId: 'proj-1' } })),
          unarchiveSession: vi.fn((_req, _md, _opts, cb) => cb(null, { session: { sessionId: 's-1' } })),
        },
      }),
    } as unknown as GrpcClientPool;

    const projectSvc = new ProjectRpcService(pool);
    const pending = projectSvc.attachTempCloneMount({ projectId: 'proj-1', spec: { remoteUrl: 'https://github.com/acme/demo.git' }, clientOperationId: 'op-cancel' });
    expect(buildCallOptions).toHaveBeenCalledWith(PROJECT_LONG_RPC_TIMEOUT_MS);
    expect(projectSvc.cancelTempCloneOperation('op-cancel')).toBe(true);
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    cbHolder.fn?.(new Error('CANCELLED'));
    await expect(pending).rejects.toThrow();

    await projectSvc.promoteTempCloneMount({ projectId: 'proj-1', mountId: 'm-tc', targetRootPath: '/Users/dev/demo' });
    await projectSvc.createProject({ initialMounts: [{ tempClone: { remoteUrl: 'https://github.com/acme/demo.git' } }] });
    const sessionSvc = new SessionRpcService(pool);
    await sessionSvc.createSession({ harnessKind: 'HARNESS_KIND_BAMBOO', initialMounts: [{ tempClone: { remoteUrl: 'https://github.com/acme/demo.git' } }] });
    await sessionSvc.unarchiveSession({ sessionId: 's-1', recloneTempClones: true });
    expect(buildCallOptions.mock.calls.filter(([ms]) => ms === 210_000)).toHaveLength(5);

    const rawCancel = vi.fn().mockResolvedValue(true);
    const rawAttach = vi.fn().mockImplementation((_req, maybeOpts) => {
      expect(maybeOpts).toBeUndefined();
      return new Promise(() => {});
    });
    const electronAdapter = new ElectronIpcAdapter({
      project: {
        registerRepo: vi.fn(), suggestRepoName: vi.fn(), applyRepoName: vi.fn(), listRegisteredRepos: vi.fn(),
        updateRegisteredRepo: vi.fn(), unregisterRepo: vi.fn(), listWorkspacePresets: vi.fn(), saveWorkspacePreset: vi.fn(),
        deleteWorkspacePreset: vi.fn(), addWorkspaceToSession: vi.fn(), createProject: vi.fn(), listProjects: vi.fn(),
        getProject: vi.fn(), unarchiveProject: vi.fn(), deleteProject: vi.fn(), attachProjectMount: vi.fn(),
        detachProjectMount: vi.fn(), switchMountWorktree: vi.fn(), translateProjectPaths: vi.fn(),
        attachTempCloneMount: rawAttach, cancelTempCloneOperation: rawCancel, inspectTempCloneMount: vi.fn(),
        promoteTempCloneMount: vi.fn(), updateProjectMountOptions: vi.fn(), discoverProjectWorktrees: vi.fn(),
      },
    } as unknown as VerdorDesktopApi);
    const abortCtrl = new AbortController();
    void electronAdapter.project!.attachTempCloneMount({ projectId: 'proj-1', spec: { remoteUrl: 'https://github.com/acme/demo.git' }, clientOperationId: 'ipc-op-1' }, { signal: abortCtrl.signal });
    abortCtrl.abort();
    expect(rawCancel).toHaveBeenCalledWith('ipc-op-1');

    let capturedSignal: AbortSignal | undefined;
    const mockFetch = vi.fn((_url: unknown, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined;
      return new Promise<Response>((_res, rej) => { init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))); });
    });
    const web = createWebAdapter({ fetchImpl: mockFetch as unknown as typeof fetch });
    (web as unknown as { focusedNodeId: string }).focusedNodeId = 'n1';
    (web as unknown as { nodeSlots: Map<string, unknown> }).nodeSlots.set('n1', {
      nodeId: 'n1', connectBaseUrl: 'https://daemon.example', bearerToken: 'tok', activeFetchImpl: mockFetch, connectionState: { status: 'connected' },
    });
    const webPending = web.project.attachTempCloneMount({ projectId: 'proj-1', spec: { remoteUrl: 'https://github.com/acme/demo.git' }, clientOperationId: 'web-op-1' });
    await Promise.resolve();
    expect(await web.project.cancelTempCloneOperation('web-op-1')).toBe(true);
    expect(capturedSignal?.aborted).toBe(true);
    await expect(webPending).rejects.toThrow();
    web.dispose();
  });

  it('forwards archive temp clone fields and updates right-side activation for temp_clone & worktrees', async () => {
    const archiveSession = vi.fn().mockResolvedValue({ session: null });
    const unarchiveSession = vi.fn().mockResolvedValue({ session: null, conflictFiles: [] });
    installMockClient({}, { archiveSession, unarchiveSession });
    useArchiveStore.setState({ supported: true });

    await useArchiveStore.getState().archive({
      sessionId: 's-1',
      mountTempCloneActions: { 'm-tc': ArchiveTempCloneAction.ARCHIVE_TEMP_CLONE_ACTION_FORCE_DISCARD_AND_CLEANUP },
      confirmDiscardTempClone: true,
    });
    expect(archiveSession).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 's-1', confirmDiscardTempClone: true }));

    await useArchiveStore.getState().unarchive('s-1', { recloneTempClones: true });
    expect(unarchiveSession).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 's-1', recloneTempClones: true }));

    useUiStore.setState({ rightSideContextKind: 'welcome' });
    useProjectStore.setState({ registeredRepos: [REPO_A] });
    useProjectStore.getState().addDraftTempCloneSpec({ remoteUrl: 'https://github.com/acme/demo.git' });
    expect(getCurrentRightSideActivationContext().hasWorkspace).toBe(false);

    useProjectStore.getState().upsertDraftRepoMountSpec({ repoId: 'repo-a', worktreePath: '/Users/dev/core-wt/feat' });
    const welcomeCtx = getCurrentRightSideActivationContext();
    expect(welcomeCtx.hasWorkspace).toBe(true);
    expect(welcomeCtx.workspaceRoots).toEqual(['/Users/dev/core-wt/feat']);
    expect(welcomeCtx.hasGitRepo).toBe(true);
  });
});
