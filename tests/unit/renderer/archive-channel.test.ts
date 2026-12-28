import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeSessionSummary } from '@shared/types/index';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useArchiveStore } from '@/stores/archive.store';
import {
  archiveSessionViaConnect,
  getSessionArchiveSnapshotViaConnect,
  listSessionsPageViaConnect,
  normalizeConnectSessionSnapshot,
  previewArchiveSessionViaConnect,
  sendSessionCommandViaConnect,
  updateSettingsViaConnect,
} from '@/platform/web/service-rpc';
import { normalizeSessionServerFrame } from '@/platform/web/streams';
import { presentError, resolveSystemNoticeMessage } from '@/lib/presentError';

function connect() {
  useConnectionStore.setState((s) => ({
    activeNodeId: 'A', connection: { ...s.connection, status: 'connected' },
  }));
  const client = {
    listSessionsPage: vi.fn().mockResolvedValue({ archiveSupported: true, sessions: [], total: 0 }),
    listSessions: vi.fn().mockResolvedValue([]),
    previewArchiveSession: vi.fn().mockResolvedValue({ items: [], snapshotRetentionDays: 30 }),
    archiveSession: vi.fn().mockResolvedValue({}),
    unarchiveSession: vi.fn().mockResolvedValue({ conflictFiles: [] }),
    reclaimArchivedWorktree: vi.fn().mockResolvedValue({ reclaimed: true }),
    getSessionArchiveSnapshot: vi.fn(),
    sendSessionCommand: vi.fn().mockResolvedValue({
      status: 'COMMAND_ACK_STATUS_ACCEPTED',
      clientCmdId: 'cmd-1',
    }),
  };
  setVerdorClientForTests(client as unknown as Parameters<typeof setVerdorClientForTests>[0]);
  return client;
}

afterEach(() => {
  useConnectionStore.getState().reset();
  setVerdorClientForTests(null);
});

describe('归档箱与设备隔离', () => {
  it('忽略旧服务误返的活跃项，不发起写操作', async () => {
    const client = connect();
    client.listSessionsPage.mockResolvedValueOnce({ sessions: [{ sessionId: 'active' }] });
    const store = useArchiveStore.getState();
    await store.load();
    expect(useArchiveStore.getState()).toMatchObject({ supported: false, items: [] });
    await expect(store.archive('active')).rejects.toThrow('暂不支持');
    expect(client.archiveSession).not.toHaveBeenCalled();
  });

  it('按总数分页；归档、恢复和回收均刷新活跃列表与归档箱', async () => {
    const client = connect();
    for (const id of ['first', 'second']) {
      client.listSessionsPage.mockResolvedValueOnce({
        sessions: [normalizeSessionSummary({ sessionId: id, archivedUnixMs: '1' })],
        total: 2, archiveSupported: true,
      });
    }
    const store = useArchiveStore.getState();
    await store.load();
    expect(useArchiveStore.getState().items.map((i) => i.sessionId)).toEqual(['first', 'second']);
    expect(client.listSessionsPage).toHaveBeenLastCalledWith(expect.objectContaining({
      archiveFilter: 'SESSION_ARCHIVE_FILTER_ONLY', offset: 1,
    }));
    await store.archive('s', true);
    await store.reclaim('s');
    await store.unarchive('s', 'ARCHIVE_RECOVERY_MODE_KEEP_EXISTING');
    expect(client.archiveSession).toHaveBeenCalledWith({ sessionId: 's', force: true });
    expect(client.reclaimArchivedWorktree).toHaveBeenCalledWith({ sessionId: 's' });
    expect(client.unarchiveSession).toHaveBeenCalledWith({
      sessionId: 's', recoveryMode: 'ARCHIVE_RECOVERY_MODE_KEEP_EXISTING',
    });
    // 归档箱（首次 2 页 + 归档/回收/恢复后各 1 次 = 5 次）与活跃列表真分页刷新（归档/回收/恢复后各 1 次 = 3 次）均走 listSessionsPage，单次刷新绝不双发。
    expect(client.listSessionsPage).toHaveBeenCalledTimes(8);
    expect(client.listSessions).not.toHaveBeenCalled();
  });

  it('切换设备清空两侧列表，丢弃旧列表和旧快照', async () => {
    const client = connect();
    const store = useArchiveStore.getState();
    await store.load();
    store.setViewing(true);
    useSessionStore.setState({ sessions: [normalizeSessionSummary({ sessionId: 's' })] });
    client.getSessionArchiveSnapshot.mockResolvedValue({ snapshot: { sessionId: 's' } });
    const snapshot = store.getSnapshot('s', true, 'mount');
    const loading = store.load();
    useConnectionStore.setState({ activeNodeId: 'B' });
    await loading;
    await expect(snapshot).rejects.toThrow('设备已切换');
    expect(useArchiveStore.getState()).toMatchObject({ supported: false, viewing: false, loading: false, items: [] });
    expect(useSessionStore.getState().sessions).toEqual([]);
  });

  it('超时不伪装成不支持，回收未执行不报成功', async () => {
    const client = connect();
    const store = useArchiveStore.getState();
    await store.load();
    client.listSessionsPage.mockRejectedValueOnce(new Error('timeout'));
    await expect(store.load()).rejects.toThrow('timeout');
    expect(useArchiveStore.getState()).toMatchObject({ supported: true, loading: false });
    client.reclaimArchivedWorktree.mockResolvedValueOnce({ reclaimed: false });
    await expect(store.reclaim('s')).rejects.toThrow('未释放');
  });
});

it('Connect 传递过滤条件、保留补丁键，并仅写入显式配置（含 0）', async () => {
  const fetchImpl = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ archiveSupported: true, sessions: [{ sessionId: 's', archivedUnixMs: '42' }] }))
    .mockResolvedValueOnce(Response.json({ snapshot: { gitMounts: [{ mountKey: 'm' }] }, committedPatches: { repo_key: 'diff' } }))
    .mockResolvedValueOnce(Response.json({ summary: { archiveSupported: true, archivedWorktreeTtlDays: 14 } }));
  const endpoint = { baseUrl: 'https://daemon.test', bearerToken: 'test', fetchImpl };
  const page = await listSessionsPageViaConnect(endpoint, { archiveFilter: 'SESSION_ARCHIVE_FILTER_ONLY' });
  expect(page.archiveSupported).toBe(true);
  expect(page.sessions[0]?.archivedUnixMs).toBe('42');
  const response = await getSessionArchiveSnapshotViaConnect(endpoint, { sessionId: 's', includePatches: true, mountKey: 'm' });
  expect(response.snapshot?.gitMounts[0]?.changedFiles).toEqual([]);
  expect(response.committedPatches.repo_key).toBe('diff');
  expect(await updateSettingsViaConnect(endpoint, { autoArchiveIdleDays: 0 })).toMatchObject({
    archiveSupported: true, archivedWorktreeTtlDays: 14, autoArchiveIdleDays: 0,
  });
  expect(fetchImpl.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
    expect.objectContaining({ archiveFilter: 'SESSION_ARCHIVE_FILTER_ONLY' }),
    { sessionId: 's', includePatches: true, mountKey: 'm' },
    { autoArchiveIdleDays: 0 },
  ]);
});

describe('design/0042：归档预检、v2 动作参数、预约撤销、Connect 归一化与错误码映射', () => {
  it('archive.store 支持 preview、v2 archive 请求载荷与 previewSupported 能力同步及降级', async () => {
    const client = connect();
    const store = useArchiveStore.getState();
    await store.load();

    // 同步配置摘要（含 0 天保留期）
    useConnectionStore.getState().setConfigSummary({
      archiveSupported: true,
      archivePreviewSupported: true,
      archiveSnapshotRetentionDays: 0,
    } as Parameters<ReturnType<typeof useConnectionStore.getState>['setConfigSummary']>[0]);
    expect(useArchiveStore.getState()).toMatchObject({
      previewSupported: true,
      snapshotRetentionDays: 0,
    });

    client.previewArchiveSession.mockResolvedValueOnce({
      items: [{
        sessionId: 's-v2', title: '高风险工作树', pinned: false, alreadyArchived: false,
        highestRisk: 'ARCHIVE_RISK_LEVEL_DANGER', isRunning: false, activeSubsessionCount: 0,
        pendingApprovalCount: 0, pendingDeliveryCount: 0, sessionBackgroundTaskCount: 0,
        totalSubsessionCount: 0, hasBrowserSession: false, mainRepos: [], worktrees: [],
      }],
      snapshotRetentionDays: 14,
    });
    const preview = await store.preview(['s-v2']);
    expect(client.previewArchiveSession).toHaveBeenCalledWith({ sessionIds: ['s-v2'] });
    expect(preview.items[0]?.sessionId).toBe('s-v2');
    expect(useArchiveStore.getState()).toMatchObject({ previewSupported: true, snapshotRetentionDays: 14 });

    await store.archive({
      sessionId: 's-v2',
      force: true,
      worktreeAction: 'ARCHIVE_WORKTREE_ACTION_FORCE_REMOVE_WITHOUT_SNAPSHOT',
      confirmDiscardUntrackedOrUnsnapshotable: true,
      mountWorktreeActions: { m1: 'ARCHIVE_WORKTREE_ACTION_FORCE_REMOVE_WITHOUT_SNAPSHOT' },
      clearPendingDeliveries: true,
    });
    expect(client.archiveSession).toHaveBeenCalledWith({
      sessionId: 's-v2',
      force: true,
      worktreeAction: 'ARCHIVE_WORKTREE_ACTION_FORCE_REMOVE_WITHOUT_SNAPSHOT',
      confirmDiscardUntrackedOrUnsnapshotable: true,
      mountWorktreeActions: { m1: 'ARCHIVE_WORKTREE_ACTION_FORCE_REMOVE_WITHOUT_SNAPSHOT' },
      clearPendingDeliveries: true,
    });

    // 旧版 Daemon 返回 UNIMPLEMENTED 时自动降级 previewSupported = false
    client.previewArchiveSession.mockRejectedValueOnce(new Error('UNIMPLEMENTED: SessionService.PreviewArchiveSession'));
    await expect(store.preview(['s-v2'])).rejects.toThrow('UNIMPLEMENTED');
    expect(useArchiveStore.getState().previewSupported).toBe(false);
  });

  it('session.store 透传 cancelPendingArchive 命令并乐观清除本轮预约标记', async () => {
    const client = connect();
    useSessionStore.setState((prev) => ({
      activeSessionId: 's-mcp',
      view: {
        ...prev.view,
        runtimeState: {
          revision: '12',
          activeTurnId: 't-1',
          turnStatus: 'TURN_STATUS_RUNNING',
          waitingForDecision: false,
          waitingDecisionTurnId: '',
          harnessState: 'HARNESS_RUNTIME_STATE_ACTIVE',
          modeSwitchPending: false,
          workspaceSyncPending: false,
          interruptPending: false,
          queue: null,
          approvalExecutions: [],
          turnEndArchivePending: true,
          turnEndArchiveAction: 'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE',
          promptSuggestion: '',
          promptSuggestionTurnId: '',
          foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
          asyncWait: null,
          lastMainActivityUnixMs: '0',
        },
      },
    }));

    const res = await useSessionStore.getState().cancelPendingArchive('s-mcp');
    expect(res?.status).toBe('COMMAND_ACK_STATUS_ACCEPTED');
    expect(client.sendSessionCommand).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 's-mcp',
      cancelPendingArchive: {},
    }));
    expect(useSessionStore.getState().view.runtimeState).toMatchObject({
      revision: '12',
      turnEndArchivePending: false,
      turnEndArchiveAction: 'ARCHIVE_WORKTREE_ACTION_UNSPECIFIED',
    });
  });

  it('Connect-Web 归一化预检、归档 v2 参数、取消预约、运行态流帧与 0 天快照保留期', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      // 1. PreviewArchiveSession（模拟 Connect JSON 省略空数组与 0 值）
      .mockResolvedValueOnce(Response.json({
        items: [{
          sessionId: 's-web',
          highestRisk: 'ARCHIVE_RISK_LEVEL_NOTICE',
          mainRepos: [{ mountKey: 'm-main', isDirty: true }],
          worktrees: [{ mountKey: 'm-wt', canSnapshot: true }],
        }],
      }))
      // 2. ArchiveSession v2
      .mockResolvedValueOnce(Response.json({
        worktreeReclaimed: true,
        snapshot: {
          sessionId: 's-web',
          snapshotExpiresUnixMs: '1737000000000',
          mainRepoNotices: [{ mountKey: 'm-main', isDirty: true }],
          gitMounts: [{
            mountKey: 'm-wt',
            currentWorktreeState: 'ARCHIVE_WORKTREE_STATE_RECLAIMED',
            snapshotExpiresUnixMs: '1737000000000',
            snapshotSkipReason: '',
          }],
        },
      }))
      // 3. SendSessionCommand cancelPendingArchive
      .mockResolvedValueOnce(Response.json({ status: 'COMMAND_ACK_STATUS_ACCEPTED', clientCmdId: 'c-1' }))
      // 4. UpdateSettings archiveSnapshotRetentionDays = 0（Connect 省略响应中的 0）
      .mockResolvedValueOnce(Response.json({
        summary: { archiveSupported: true, archivePreviewSupported: true },
      }));

    const endpoint = { baseUrl: 'https://daemon.test', bearerToken: 'test', fetchImpl };

    const preview = await previewArchiveSessionViaConnect(endpoint, { sessionIds: ['s-web'] });
    expect(preview).toEqual({
      snapshotRetentionDays: 0,
      items: [expect.objectContaining({
        sessionId: 's-web',
        pinned: false,
        alreadyArchived: false,
        highestRisk: 'ARCHIVE_RISK_LEVEL_NOTICE',
        pendingDeliveryCount: 0,
        mainRepos: [expect.objectContaining({
          mountKey: 'm-main',
          isDirty: true,
          changedFileCount: 0,
          statusUnavailable: false,
        })],
        worktrees: [expect.objectContaining({
          mountKey: 'm-wt',
          canSnapshot: true,
          canForceRemove: false,
          skippedEntries: [],
          recommendedAction: 'ARCHIVE_WORKTREE_ACTION_UNSPECIFIED',
        })],
      })],
    });

    const archived = await archiveSessionViaConnect(endpoint, {
      sessionId: 's-web',
      force: false,
      worktreeAction: 'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE',
      confirmDiscardUntrackedOrUnsnapshotable: false,
      clearPendingDeliveries: true,
    });
    expect(archived.snapshot).toMatchObject({
      snapshotExpiresUnixMs: '1737000000000',
      snapshotPurgedUnixMs: '0',
      mainRepoNotices: [expect.objectContaining({ mountKey: 'm-main', isDirty: true })],
      gitMounts: [expect.objectContaining({
        mountKey: 'm-wt',
        currentWorktreeState: 'ARCHIVE_WORKTREE_STATE_RECLAIMED',
        snapshotExpiresUnixMs: '1737000000000',
        snapshotPurgedUnixMs: '0',
        snapshotSkipReason: '',
      })],
    });

    await sendSessionCommandViaConnect(endpoint, {
      sessionId: 's-web',
      clientCmdId: 'c-1',
      cancelPendingArchive: {},
    });

    const updatedSummary = await updateSettingsViaConnect(endpoint, { archiveSnapshotRetentionDays: 0 });
    expect(updatedSummary).toMatchObject({
      archiveSupported: true,
      archivePreviewSupported: true,
      archiveSnapshotRetentionDays: 0,
    });

    const bodies = fetchImpl.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(bodies[0]).toEqual({ sessionIds: ['s-web'] });
    expect(bodies[1]).toMatchObject({
      sessionId: 's-web',
      worktreeAction: 'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE',
      clearPendingDeliveries: true,
    });
    expect(bodies[2]).toMatchObject({ sessionId: 's-web', clientCmdId: 'c-1', cancelPendingArchive: {} });
    expect(bodies[3]).toEqual({ archiveSnapshotRetentionDays: 0 });

    // 流事件与快照 runtimeState 归一化（兼容 snake_case 与省略字段）
    const rscFrame = normalizeSessionServerFrame({
      session_id: 's-web',
      seq: '5',
      runtime_state_changed: {
        runtime_state: {
          revision: '9',
          turn_end_archive_pending: true,
          turn_end_archive_action: 'ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE',
        },
      },
    });
    expect(rscFrame.event).toBe('runtimeStateChanged');
    expect(rscFrame.runtimeStateChanged?.runtimeState).toMatchObject({
      revision: '9',
      turnEndArchivePending: true,
      turnEndArchiveAction: 'ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE',
    });

    const waFrame = normalizeSessionServerFrame({
      session_id: 's-web',
      seq: '6',
      watch_attached: {
        runtime_state: {
          revision: '10',
          turn_end_archive_pending: true,
        },
      },
    });
    expect(waFrame.watchAttached?.runtimeState).toMatchObject({
      revision: '10',
      turnEndArchivePending: true,
      turnEndArchiveAction: 'ARCHIVE_WORKTREE_ACTION_UNSPECIFIED',
    });

    const snap = normalizeConnectSessionSnapshot({
      runtimeState: { revision: '11', turnEndArchivePending: true } as unknown as NonNullable<
        ReturnType<typeof normalizeConnectSessionSnapshot>['runtimeState']
      >,
    });
    expect(snap.runtimeState).toMatchObject({
      revision: '11',
      turnEndArchivePending: true,
      turnEndArchiveAction: 'ARCHIVE_WORKTREE_ACTION_UNSPECIFIED',
    });
  });

  it('presentError 与 resolveSystemNoticeMessage 完整映射 6 项新增归档错误码与预约中止通知', () => {
    expect(
      presentError({ errorReason: 'ARCHIVE_WORKTREE_CONFLICT', errorMetadata: { mount_alias: 'VerdorDaemon' } }).message,
    ).toContain('VerdorDaemon');
    expect(
      presentError({ errorReason: 'ARCHIVE_WORKTREE_UNBORN_HEAD', errorMetadata: { mount_alias: 'demo' } }).message,
    ).toContain('demo');
    expect(presentError({ errorReason: 'ARCHIVE_FORCE_CONFIRM_REQUIRED' }).reason).toBe('ARCHIVE_FORCE_CONFIRM_REQUIRED');
    expect(presentError({ errorReason: 'ARCHIVE_AI_FORCE_FORBIDDEN' }).reason).toBe('ARCHIVE_AI_FORCE_FORBIDDEN');
    expect(presentError({ errorReason: 'ARCHIVE_SNAPSHOT_EXPIRED' }).reason).toBe('ARCHIVE_SNAPSHOT_EXPIRED');
    expect(presentError({ errorReason: 'CONFIG_ARCHIVE_RETENTION_OUT_OF_RANGE' }).message).toContain('365');
    expect(
      resolveSystemNoticeMessage({ code: 'turn_end_archive_aborted_worktree', fallbackMessage: 'fallback' }),
    ).not.toBe('fallback');
  });
});
