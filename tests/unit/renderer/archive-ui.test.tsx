import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluateHarnessCapabilities } from '@/entities/harness/capabilities';
import { createArchiveActions } from '@/features/archive/ArchiveProvider';
import { ArchiveSnapshotBanner } from '@/features/archive/ArchiveSnapshotBanner';
import { useComposerSubmit } from '@/features/composer/useComposerSubmit';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useArchiveStore } from '@/stores/archive.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';

const original = [useSessionStore.getState(), useArchiveStore.getState(), useUiStore.getState()] as const;
afterEach(() => {
  useSessionStore.setState(original[0]);
  useArchiveStore.setState(original[1]);
  useUiStore.setState(original[2]);
});

function setup() {
  const ask = vi.fn<Parameters<typeof createArchiveActions>[1]>();
  const archive = vi.fn(async () => {});
  const unarchive = vi.fn(async () => {});
  const reclaim = vi.fn(async () => {});
  const undo = vi.fn();
  const pushToast = vi.fn(() => 'toast');
  useArchiveStore.setState({ supported: true, archive, unarchive, reclaim });
  useUiStore.setState({ pushToast });
  const actions = createArchiveActions(null, ask, undo);
  return { actions, ask, archive, unarchive, reclaim, undo, pushToast };
}

const idle = makeSessionSummary({ sessionId: 'idle', turnStatus: 'TURN_STATUS_UNSPECIFIED', pinned: false });
const missing = { ...idle, archivedUnixMs: '1234', archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_RECLAIMED' as const };

describe('W3 归档交互', () => {
  it('空闲无确认，撤销要求原位恢复', async () => {
    const { actions, archive, undo, ask, unarchive } = setup();
    await actions.archive([idle]);
    expect(archive).toHaveBeenCalledWith('idle', false);
    expect(undo).toHaveBeenCalledWith(idle);
    await actions.restore(idle);
    expect(unarchive).toHaveBeenCalledWith('idle', 'ARCHIVE_RECOVERY_MODE_KEEP_EXISTING');
    expect(ask).not.toHaveBeenCalled();
  });

  it('子对话待审批需明确确认，取消不强制', async () => {
    const { actions, ask, archive } = setup();
    useSessionStore.setState({ subSessionsByParentId: { idle: [{ ...idle, sessionId: 'child' }] }, pendingApprovalBySession: { child: 1 } });
    await actions.archive([idle]);
    expect(archive).not.toHaveBeenCalled();
    ask.mockResolvedValueOnce('force');
    await actions.archive([idle]);
    expect(archive).toHaveBeenCalledWith('idle', true);
  });

  it('批量跳过置顶与运行中项，逐项统计失败且不弹确认', async () => {
    const { actions, archive, ask, pushToast } = setup();
    archive.mockRejectedValueOnce(new Error('disk full'));
    await actions.archive([idle, { ...idle, sessionId: 'pin', pinned: true },
      { ...idle, sessionId: 'run', turnStatus: 'TURN_STATUS_RUNNING' }, { ...idle, sessionId: 'ok' }], true);
    expect(archive).toHaveBeenCalledTimes(2);
    expect(ask).not.toHaveBeenCalled();
    expect(pushToast).toHaveBeenCalledWith('已归档 1 · 跳过置顶 1 · 需处理 1 · 失败 1');
  });

  it.each([0, 1, 2])('缺树选择 %i 只执行一次显式恢复', async (index) => {
    const { actions, ask, unarchive } = setup();
    useSessionStore.setState({ activeSessionId: 'idle', selectSession: vi.fn(async () => original[0].view) });
    ask.mockImplementation(async ({ choices }) => choices[index][0]);
    expect(await actions.restore(missing, true)).toBe(true);
    expect(unarchive).toHaveBeenCalledTimes(1);
    expect(unarchive).toHaveBeenCalledWith('idle', [
      'ARCHIVE_RECOVERY_MODE_RECREATE_ON_MAIN_WITH_SNAPSHOT',
      'ARCHIVE_RECOVERY_MODE_ATTACH_MAIN_BRANCH_DIRECTLY',
      'ARCHIVE_RECOVERY_MODE_RESTORE_EXACT_SNAPSHOT_WORKTREE',
    ][index]);
  });

  it('发送前恢复取消时原草稿与附件保持不变', async () => {
    const setDraft = vi.fn();
    const clear = vi.fn();
    useArchiveStore.setState({ items: [missing] });
    let submit!: ReturnType<typeof useComposerSubmit>['handleSubmit'];
    function Harness() {
      submit = useComposerSubmit({ effectiveSessionId: 'idle', draftMarkup: '继续', effectiveWorkspaceRoot: '/repo',
        effectiveHarnessKind: 'HARNESS_KIND_BAMBOO', capabilitySummary: evaluateHarnessCapabilities(null),
        isTurnRunning: false, closePopovers: vi.fn(), setDraftWithSync: setDraft, onClearExternalFiles: clear }).handleSubmit;
      return null;
    }
    renderToStaticMarkup(<Harness />);
    expect(await submit()).toBe('skipped');
    expect(setDraft).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
  });

  it('释放必须另行确认，未宣告 W4 时不显示入口', async () => {
    const { actions, ask, reclaim } = setup();
    const html = renderToStaticMarkup(<ArchiveSnapshotBanner session={idle} />);
    expect(html).toContain('恢复对话');
    expect(html).not.toContain('释放工作树空间');
    await actions.reclaim(idle);
    expect(reclaim).not.toHaveBeenCalled();
    ask.mockResolvedValueOnce('release');
    await actions.reclaim(idle);
    expect(reclaim).toHaveBeenCalledWith('idle');
  });

  it('BUG 0090 & 0162：归档发起瞬间置入 archivingSessionIds 但不提前退出当前对话，失败后恢复常态', async () => {
    let resolveArchive!: () => void;
    let rejectArchive!: (err: Error) => void;
    const archiveSession = vi.fn()
      .mockImplementationOnce(() => new Promise<void>((resolve) => { resolveArchive = resolve; }))
      .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { rejectArchive = reject; }));
    const listSessionsPage = vi.fn(async () => ({ archiveSupported: true, sessions: [], total: 0 }));
    setVerdorClientForTests({ archiveSession, listSessionsPage } as never);

    const openNewSessionDraft = vi.fn();
    const refreshSessions = vi.fn(async () => []);
    useConnectionStore.setState((prev) => ({
      ...prev,
      connection: { ...prev.connection, status: 'connected' },
    }));
    useSessionStore.setState({
      activeSessionId: 'idle',
      openNewSessionDraft,
      refreshSessions,
    });
    useArchiveStore.setState({
      ...original[1],
      supported: true,
      archivingSessionIds: {},
    });

    // 1. 归档当前活跃会话：立即置 Loading 并防重入，但 RPC 确认前严禁提前调用 openNewSessionDraft（BUG 0115 / BUG 0162）
    const p1 = useArchiveStore.getState().archive('idle', false);
    expect(useArchiveStore.getState().archivingSessionIds.idle).toBe(true);
    expect(openNewSessionDraft).not.toHaveBeenCalled();
    expect(archiveSession).toHaveBeenCalledWith({ sessionId: 'idle', force: false });

    // 同会话重入被忽略
    await useArchiveStore.getState().archive('idle', false);
    expect(archiveSession).toHaveBeenCalledTimes(1);

    resolveArchive();
    await p1;
    expect(useArchiveStore.getState().archivingSessionIds.idle).toBeUndefined();

    // 2. 失败时必须清除 Loading 态恢复正常
    const p2 = useArchiveStore.getState().archive('other', false);
    expect(useArchiveStore.getState().archivingSessionIds.other).toBe(true);
    rejectArchive(new Error('network down'));
    await expect(p2).rejects.toThrow('network down');
    expect(useArchiveStore.getState().archivingSessionIds.other).toBeUndefined();
  });

  it('BUG 0090 & 0115：不同会话归档可并发推进不互相吞点击，且仅在归档 RPC 成功后才退出当前会话', async () => {
    const ask = vi.fn<Parameters<typeof createArchiveActions>[1]>();
    const resolvers: Record<string, () => void> = {};
    const archive = vi.fn((sessionId: string) => new Promise<void>((resolve) => {
      resolvers[sessionId] = resolve;
    }));
    const undo = vi.fn();
    const onExitActiveSession = vi.fn();
    useArchiveStore.setState({ supported: true, archivingSessionIds: {}, archive });
    const actions = createArchiveActions(null, ask, undo, onExitActiveSession);

    const s1 = makeSessionSummary({ sessionId: 's1', turnStatus: 'TURN_STATUS_UNSPECIFIED', pinned: false });
    const s2 = makeSessionSummary({ sessionId: 's2', turnStatus: 'TURN_STATUS_UNSPECIFIED', pinned: false });

    const p1 = actions.archive([s1]);
    await Promise.resolve();
    // BUG 0115：归档 RPC 尚未确认前绝不提前踢出当前会话
    expect(onExitActiveSession).not.toHaveBeenCalled();
    expect(archive).toHaveBeenCalledWith('s1', false);

    // s1 尚未返回时，点击归档 s2 不被阻塞
    const p2 = actions.archive([s2]);
    await Promise.resolve();
    expect(onExitActiveSession).not.toHaveBeenCalled();
    expect(archive).toHaveBeenCalledWith('s2', false);

    // s1 重复点击仍防重入
    await actions.archive([s1]);
    expect(archive).toHaveBeenCalledTimes(2);

    resolvers.s1();
    resolvers.s2();
    await Promise.all([p1, p2]);
    expect(onExitActiveSession).toHaveBeenCalledWith('s1');
    expect(onExitActiveSession).toHaveBeenCalledWith('s2');
  });
});
