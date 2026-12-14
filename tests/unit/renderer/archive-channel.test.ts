import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeSessionSummary } from '@shared/types/index';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useArchiveStore } from '@/stores/archive.store';
import {
  getSessionArchiveSnapshotViaConnect,
  listSessionsPageViaConnect,
  updateSettingsViaConnect,
} from '@/platform/web/service-rpc';

function connect() {
  useConnectionStore.setState((s) => ({
    activeNodeId: 'A', connection: { ...s.connection, status: 'connected' },
  }));
  const client = {
    listSessionsPage: vi.fn().mockResolvedValue({ archiveSupported: true, sessions: [], total: 0 }),
    listSessions: vi.fn().mockResolvedValue([]),
    archiveSession: vi.fn().mockResolvedValue({}),
    unarchiveSession: vi.fn().mockResolvedValue({ conflictFiles: [] }),
    reclaimArchivedWorktree: vi.fn().mockResolvedValue({ reclaimed: true }),
    getSessionArchiveSnapshot: vi.fn(),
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
    expect(client.listSessionsPage).toHaveBeenCalledTimes(5);
    // BUG 0095 取消 refreshSessions 无意义双发后，3 次活跃列表刷新共发出 3 次 listSessions。
    expect(client.listSessions).toHaveBeenCalledTimes(3);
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
