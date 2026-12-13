import { expect, it, vi } from 'vitest';
import { SessionRpcService } from '../../../src/main/rpc/services/session.service';
import { ConfigRpcService } from '../../../src/main/rpc/services/config.service';
import type { GrpcClientPool } from '../../../src/main/rpc/client-pool';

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
