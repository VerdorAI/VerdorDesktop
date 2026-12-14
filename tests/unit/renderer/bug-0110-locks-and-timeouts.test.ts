import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('BUG 0110: per-session sendingCommand isolation & bounded wait locks', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useSessionStore.getState().reset();
    useWorkspaceStore.getState().reset();
    useTerminalStore.getState().reset();
  });

  afterEach(() => {
    setVerdorClientForTests(null);
    useSessionStore.getState().reset();
    useWorkspaceStore.getState().reset();
    useTerminalStore.getState().reset();
    vi.useRealTimers();
  });

  it('isolates sendingCommand per session and prevents premature unlock on concurrent commands', async () => {
    const cmdA1 = createDeferred<any>();
    const cmdA2 = createDeferred<any>();
    let callCount = 0;

    const fakeClient = {
      sendSessionCommand: vi.fn((req: { sessionId: string }) => {
        callCount += 1;
        if (req.sessionId === 'sess-a') {
          return callCount === 1 ? cmdA1.promise : cmdA2.promise;
        }
        return Promise.resolve({
          status: 'COMMAND_ACK_STATUS_ACCEPTED',
          clientCmdId: 'b-1',
          message: '',
        });
      }),
      getSessionSnapshot: vi.fn(async (sessionId: string) => ({
        session: {
          sessionId,
          title: sessionId,
          workspaceRoot: '/tmp/ws',
          turnStatus: 'TURN_STATUS_IDLE',
          latestSeq: '1',
        },
        messages: [],
        pendingApprovals: [],
        approvalExecutions: [],
        hasMoreMessages: false,
        oldestMessageSeq: '0',
        latestSeq: '1',
      })),
      watchSession: vi.fn(async () => ({ watching: true })),
      unwatchSession: vi.fn(async () => {}),
      listSessions: vi.fn(async () => []),
      updateSessionMetadata: vi.fn(async () => ({})),
    } as unknown as VerdorClient;

    setVerdorClientForTests(fakeClient);
    useSessionStore.setState({ activeSessionId: 'sess-a' });

    const p1 = useSessionStore.getState().sendCommand({
      sessionId: 'sess-a',
      submitTurn: { prompt: 'first', mentions: [] },
    });
    const p2 = useSessionStore.getState().sendCommand({
      sessionId: 'sess-a',
      submitTurn: { prompt: 'second', mentions: [] },
    });

    expect(useSessionStore.getState().inFlightCommandsBySession['sess-a']).toBe(2);
    expect(useSessionStore.getState().sendingCommand).toBe(true);

    // 切到空闲会话 B：B 不被 A 的在途指令互锁！
    await useSessionStore.getState().selectSession('sess-b');
    expect(useSessionStore.getState().activeSessionId).toBe('sess-b');
    expect(useSessionStore.getState().sendingCommand).toBe(false);
    expect(useSessionStore.getState().inFlightCommandsBySession['sess-a']).toBe(2);

    // 在 B 上可立即发送并完成
    await useSessionStore.getState().sendCommand({
      sessionId: 'sess-b',
      submitTurn: { prompt: 'hello B', mentions: [] },
    });
    expect(useSessionStore.getState().sendingCommand).toBe(false);

    // 切回 A：第一条指令返回后，因第二条仍在途，sendingCommand 必须保持 true
    await useSessionStore.getState().selectSession('sess-a');
    expect(useSessionStore.getState().sendingCommand).toBe(true);

    cmdA1.resolve({ status: 'COMMAND_ACK_STATUS_ACCEPTED', clientCmdId: 'a-1', message: '' });
    await p1;
    expect(useSessionStore.getState().inFlightCommandsBySession['sess-a']).toBe(1);
    expect(useSessionStore.getState().sendingCommand).toBe(true);

    cmdA2.resolve({ status: 'COMMAND_ACK_STATUS_ACCEPTED', clientCmdId: 'a-2', message: '' });
    await p2;
    expect(useSessionStore.getState().inFlightCommandsBySession['sess-a']).toBeUndefined();
    expect(useSessionStore.getState().sendingCommand).toBe(false);
  });

  it('unblocks flushDirtyDraftBeforeLeave when writeWorkspaceFile hangs past budget', async () => {
    const neverResolvingWrite = new Promise<never>(() => {});
    const fakeClient = {
      writeWorkspaceFile: vi.fn(() => neverResolvingWrite),
    } as unknown as VerdorClient;
    setVerdorClientForTests(fakeClient);

    const root = '/tmp/repo';
    const path = 'README.md';
    useWorkspaceStore.getState().syncFileDraftBaseline(root, path, 'old', 'sha-1', {
      loadedFromStart: true,
      complete: true,
    });
    useWorkspaceStore.getState().updateFileDraft(root, path, 'new content', 'sha-1', 'old');

    const flushPromise = useWorkspaceStore.getState().flushDirtyDraftBeforeLeave(root, path);
    await vi.advanceTimersByTimeAsync(6_100);
    const allowedToLeave = await flushPromise;

    expect(allowedToLeave).toBe(true);
    const key = `${root}::${path}`;
    const draft = useWorkspaceStore.getState().fileDrafts[key];
    expect(draft?.inFlight).toBe(false);
    expect(draft?.saveState).toBe('error');
    expect(draft?.draftContent).toBe('new content');
  });

  it('clears subscribing watch lock when watchBackground hangs past attach budget', async () => {
    const neverResolvingWatch = new Promise<never>(() => {});
    const fakeClient = {
      watchBackground: vi.fn(() => neverResolvingWatch),
    } as unknown as VerdorClient;
    setVerdorClientForTests(fakeClient);

    void useTerminalStore.getState().ensureWatchTask('task-hung');
    // 建流期未连接前不应伪标 watchedTaskIds 为 true
    expect(useTerminalStore.getState().watchedTaskIds['task-hung']).toBeUndefined();

    await vi.advanceTimersByTimeAsync(15_100);

    // 超时后内部锁已清理，可重新发起订阅
    const connectedWatch = vi.fn(async () => ({ watching: true }));
    setVerdorClientForTests({ watchBackground: connectedWatch } as unknown as VerdorClient);
    await useTerminalStore.getState().ensureWatchTask('task-hung');
    expect(connectedWatch).toHaveBeenCalledTimes(1);
    expect(useTerminalStore.getState().watchedTaskIds['task-hung']).toBe(true);
  });
});
