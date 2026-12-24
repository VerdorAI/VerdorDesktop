import { expect, it, vi } from 'vitest';
import { SessionRpcService } from '../../../src/main/rpc/services/session.service';
import { ConfigRpcService } from '../../../src/main/rpc/services/config.service';
import type { GrpcClientPool } from '../../../src/main/rpc/client-pool';
import { DesktopMainLogger } from '../../../src/main/app/logger';

it('Electron RPC 保留归档能力、恢复冲突和回收结果，配置仅发送改动字段', async () => {
  const unary = (response: unknown) => vi.fn((
    _req: unknown, _metadata: unknown, _options: unknown,
    done: (error: null, value: unknown) => void,
  ) => done(null, response));
  const session = {
    listSessions: unary({ sessions: [{ sessionId: 's', archivedUnixMs: '123' }], total: 1, archiveSupported: true }),
    archiveSession: unary({ worktreeReclaimed: false }),
    unarchiveSession: unary({ conflictFiles: ['a.ts'] }),
    reclaimArchivedWorktree: unary({ reclaimed: false }),
    getSessionArchiveSnapshot: unary({ committedPatches: { repo: 'diff' } }),
  };
  const config = { updateSettings: unary({ summary: { archiveSupported: true, archivedWorktreeTtlDays: 0 } }) };
  const pool = {
    require: vi.fn(() => ({ session, config, buildMetadata: () => ({}), buildCallOptions: () => ({}) })),
  };
  const service = new SessionRpcService(pool as unknown as GrpcClientPool);
  const page = await service.listSessionsPage({ archiveFilter: 'SESSION_ARCHIVE_FILTER_ONLY' }, 'node');
  expect(pool.require).toHaveBeenCalledWith('SessionService', 'node');
  expect(session.listSessions.mock.calls[0]?.[0]).toMatchObject({ archiveFilter: 'SESSION_ARCHIVE_FILTER_ONLY' });
  expect(page).toMatchObject({ total: 1, archiveSupported: true, sessions: [{ archivedUnixMs: '123' }] });
  const req = { sessionId: 's' };
  expect(await service.archiveSession(req)).toMatchObject({ worktreeReclaimed: false });
  expect(await service.unarchiveSession(req)).toMatchObject({ conflictFiles: ['a.ts'] });
  expect(await service.reclaimArchivedWorktree(req)).toMatchObject({ reclaimed: false });
  expect(await service.getSessionArchiveSnapshot(req)).toMatchObject({ committedPatches: { repo: 'diff' } });
  const settings = new ConfigRpcService(pool as unknown as GrpcClientPool);
  expect(await settings.updateSettings({ archivedWorktreeTtlDays: 0 })).toMatchObject({ archiveSupported: true });
  expect(config.updateSettings.mock.calls[0]?.[0]).toEqual({ archivedWorktreeTtlDays: 0 });
});

it('BUG 0162：归档 RPC 失败时主进程记录脱敏结构化告警日志并保留错误对象', async () => {
  const warnSpy = vi.spyOn(DesktopMainLogger.prototype, 'warn').mockImplementation(() => {});
  const { initDesktopMainLogger } = await import('../../../src/main/app/logger');
  initDesktopMainLogger('/tmp/verdor-test-unused-desktop.log');
  try {
    const grpcErr = Object.assign(new Error('cannot snapshot switchboard'), {
      code: 9,
      details: 'cannot snapshot switchboard',
    });
    const session = {
      archiveSession: vi.fn((_req: unknown, _md: unknown, _opts: unknown, done: (err: Error | null, res: null) => void) =>
        done(grpcErr, null),
      ),
    };
    const pool = {
      require: vi.fn(() => ({ session, buildMetadata: () => ({}), buildCallOptions: () => ({}) })),
    };
    const service = new SessionRpcService(pool as unknown as GrpcClientPool);
    await expect(service.archiveSession({ sessionId: 'sess-fail', force: false })).rejects.toThrow(
      '[gRPC FAILED_PRECONDITION] cannot snapshot switchboard',
    );
    expect(warnSpy).toHaveBeenCalledWith(
      'archive',
      'archiveSession failed',
      expect.objectContaining({
        sessionId: 'sess-fail',
        force: false,
        grpcCode: 9,
      }),
    );
  } finally {
    warnSpy.mockRestore();
  }
});

it('design/0042：Electron RPC 透传归档预检、v2 动作参数、取消预约命令、运行态与 0 天快照保留期', async () => {
  const unary = (response: unknown) => vi.fn((
    _req: unknown, _metadata: unknown, _options: unknown,
    done: (error: null, value: unknown) => void,
  ) => done(null, response));

  const session = {
    previewArchiveSession: unary({
      items: [
        {
          sessionId: 's-1',
          title: '重构归档',
          highestRisk: 'ARCHIVE_RISK_LEVEL_DANGER',
          mainRepos: [{ mountKey: 'm-main', mountAlias: 'VerdorDocument', isDirty: true, changedFileCount: 2 }],
          worktrees: [{
            mountKey: 'm-wt',
            mountAlias: 'VerdorDaemon',
            canSnapshot: false,
            canForceRemove: true,
            riskLevel: 'ARCHIVE_RISK_LEVEL_DANGER',
            riskReasonCode: 'MERGE_CONFLICT',
            recommendedAction: 'ARCHIVE_WORKTREE_ACTION_KEEP_WORKTREE',
          }],
        },
      ],
      snapshotRetentionDays: 30,
    }),
    archiveSession: unary({
      worktreeReclaimed: true,
      archivedSubsessionCount: 1,
      snapshot: {
        sessionId: 's-1',
        snapshotExpiresUnixMs: '1737000000000',
        snapshotPurgedUnixMs: '0',
        mainRepoNotices: [{ mountKey: 'm-main', mountAlias: 'VerdorDocument', isDirty: true, changedFileCount: 2 }],
        gitMounts: [{
          mountKey: 'm-wt',
          currentWorktreeState: 'ARCHIVE_WORKTREE_STATE_REMOVED_WITHOUT_SNAPSHOT',
          snapshotExpiresUnixMs: '0',
          snapshotPurgedUnixMs: '0',
          snapshotSkipReason: 'FORCE_REMOVED',
        }],
      },
    }),
    getSessionArchiveSnapshot: unary({
      snapshot: {
        sessionId: 's-1',
        snapshotExpiresUnixMs: '1737000000000',
        snapshotPurgedUnixMs: '1739592000000',
        mainRepoNotices: [{ mountKey: 'm-main', mountAlias: 'VerdorDocument', statusUnavailable: true }],
        gitMounts: [{
          mountKey: 'm-wt',
          currentWorktreeState: 'ARCHIVE_WORKTREE_STATE_SNAPSHOT_EXPIRED',
          snapshotExpiresUnixMs: '1737000000000',
          snapshotPurgedUnixMs: '1739592000000',
          snapshotSkipReason: '',
        }],
      },
      committedPatches: {},
      uncommittedPatches: {},
      reclaimSupported: true,
    }),
    getSessionSnapshot: unary({
      session: { sessionId: 's-1' },
      messages: [],
      recentEvents: [],
      pendingApprovals: [],
      latestSeq: '10',
      runtimeState: {
        revision: '7',
        turnEndArchivePending: true,
        turnEndArchiveAction: 'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE',
      },
    }),
    sendSessionCommand: unary({
      status: 'COMMAND_ACK_STATUS_ACCEPTED',
      clientCmdId: 'cmd-cancel-1',
    }),
  };
  const config = {
    getConfigSummary: unary({
      archiveSupported: true,
      archivePreviewSupported: true,
      archiveSnapshotRetentionDays: 0,
    }),
    updateSettings: unary({
      summary: {
        archiveSupported: true,
        archivePreviewSupported: true,
        archiveSnapshotRetentionDays: 0,
      },
    }),
  };
  const pool = {
    require: vi.fn(() => ({ session, config, buildMetadata: () => ({}), buildCallOptions: () => ({}) })),
  };

  const sessionService = new SessionRpcService(pool as unknown as GrpcClientPool);
  const preview = await sessionService.previewArchiveSession({ sessionIds: ['s-1'] }, 'node-1');
  expect(session.previewArchiveSession.mock.calls[0]?.[0]).toEqual({ sessionIds: ['s-1'] });
  expect(preview.snapshotRetentionDays).toBe(30);
  expect(preview.items[0]).toMatchObject({
    sessionId: 's-1',
    highestRisk: 'ARCHIVE_RISK_LEVEL_DANGER',
    mainRepos: [expect.objectContaining({ mountKey: 'm-main', isDirty: true, changedFileCount: 2 })],
    worktrees: [expect.objectContaining({
      mountKey: 'm-wt',
      canSnapshot: false,
      canForceRemove: true,
      skippedEntries: [],
      riskReasonCode: 'MERGE_CONFLICT',
    })],
  });

  const archiveReq = {
    sessionId: 's-1',
    force: true,
    worktreeAction: 'ARCHIVE_WORKTREE_ACTION_FORCE_REMOVE_WITHOUT_SNAPSHOT' as const,
    confirmDiscardUntrackedOrUnsnapshotable: true,
    mountWorktreeActions: { 'm-wt': 'ARCHIVE_WORKTREE_ACTION_FORCE_REMOVE_WITHOUT_SNAPSHOT' as const },
    clearPendingDeliveries: true,
  };
  const archiveRes = await sessionService.archiveSession(archiveReq);
  expect(session.archiveSession.mock.calls[0]?.[0]).toEqual(archiveReq);
  expect(archiveRes.snapshot).toMatchObject({
    snapshotExpiresUnixMs: '1737000000000',
    snapshotPurgedUnixMs: '0',
    mainRepoNotices: [expect.objectContaining({ mountKey: 'm-main', changedFileCount: 2 })],
    gitMounts: [expect.objectContaining({
      mountKey: 'm-wt',
      currentWorktreeState: 'ARCHIVE_WORKTREE_STATE_REMOVED_WITHOUT_SNAPSHOT',
      snapshotSkipReason: 'FORCE_REMOVED',
    })],
  });

  const snapRes = await sessionService.getSessionArchiveSnapshot({ sessionId: 's-1' });
  expect(snapRes.snapshot).toMatchObject({
    snapshotExpiresUnixMs: '1737000000000',
    snapshotPurgedUnixMs: '1739592000000',
    mainRepoNotices: [expect.objectContaining({ statusUnavailable: true })],
    gitMounts: [expect.objectContaining({
      currentWorktreeState: 'ARCHIVE_WORKTREE_STATE_SNAPSHOT_EXPIRED',
      snapshotPurgedUnixMs: '1739592000000',
    })],
  });

  const sessionSnap = await sessionService.getSessionSnapshot('s-1');
  expect(sessionSnap.runtimeState).toMatchObject({
    revision: '7',
    turnEndArchivePending: true,
    turnEndArchiveAction: 'ARCHIVE_WORKTREE_ACTION_SNAPSHOT_AND_REMOVE',
  });

  await sessionService.sendSessionCommand({
    sessionId: 's-1',
    clientCmdId: 'cmd-cancel-1',
    cancelPendingArchive: {},
  });
  expect(session.sendSessionCommand.mock.calls[0]?.[0]).toMatchObject({
    sessionId: 's-1',
    clientCmdId: 'cmd-cancel-1',
    cancelPendingArchive: {},
  });

  const configService = new ConfigRpcService(pool as unknown as GrpcClientPool);
  const summary = await configService.getConfigSummary();
  expect(summary).toMatchObject({
    archiveSupported: true,
    archivePreviewSupported: true,
    archiveSnapshotRetentionDays: 0,
  });

  const updated = await configService.updateSettings({ archiveSnapshotRetentionDays: 0 });
  expect(config.updateSettings.mock.calls[0]?.[0]).toEqual({ archiveSnapshotRetentionDays: 0 });
  expect(updated).toMatchObject({
    archivePreviewSupported: true,
    archiveSnapshotRetentionDays: 0,
  });
});
