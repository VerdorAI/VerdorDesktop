import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import { setVerdorClientForTests } from '@/platform/runtime';
import { createArchiveActions } from '@/features/archive/ArchiveProvider';
import { useArchiveStore } from '@/stores/archive.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useMarketStore } from '@/stores/market.store';
import { useSessionStore } from '@/stores/session.store';
import { useUsageStore } from '@/stores/usage.store';

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('BUG 0115: archive confirmation safety, control fallback narrowing, market node guard & daemon quota level', () => {
  afterEach(() => {
    setVerdorClientForTests(null);
    useConnectionStore.getState().reset();
    useSessionStore.getState().reset();
    useMarketStore.getState().reset();
    useUsageStore.getState().reset();
  });

  it('does NOT kick active session out when archive RPC fails or user cancels busy confirmation', async () => {
    useConnectionStore.setState({ activeNodeId: 'node-1' });
    useArchiveStore.setState({ supported: true, archivingSessionIds: {} });

    const busyError = Object.assign(new Error('busy'), {
      errorReason: 'SESSION_BUSY_CONFIRM_REQUIRED',
    });
    const archiveMock = vi.fn(async () => {
      throw busyError;
    });
    useArchiveStore.setState({ archive: archiveMock as never });

    const onExit = vi.fn();
    const ask = vi.fn(async () => undefined); // 用户取消二次确认
    const actions = createArchiveActions('node-1', ask, vi.fn(), onExit);

    await actions.archive([
      { sessionId: 'sess-active', title: 'Active', turnStatus: 'TURN_STATUS_IDLE' } as never,
    ]);

    expect(ask).toHaveBeenCalledTimes(1);
    expect(onExit).not.toHaveBeenCalled();
  });

  it('does NOT fake takeoverSession success on generic unknown errors (only explicit UNIMPLEMENTED)', async () => {
    setVerdorClientForTests({
      sendSessionCommand: vi.fn(async () => {
        throw new Error('unknown upstream transport failure');
      }),
    } as unknown as VerdorClient);

    useSessionStore.setState({
      activeSessionId: 'sess-sub',
      view: {
        ...useSessionStore.getState().view,
        session: {
          sessionId: 'sess-sub',
          controlMode: 'SESSION_CONTROL_MODE_AI_MANAGED',
        } as never,
      },
    });

    await expect(useSessionStore.getState().takeoverSession('sess-sub')).rejects.toThrow(
      'unknown upstream transport failure',
    );
    expect(useSessionStore.getState().view.session?.controlMode).toBe(
      'SESSION_CONTROL_MODE_AI_MANAGED',
    );
  });

  it('respects authoritative Daemon quota threshold level without overriding with hardcoded percentage buckets', () => {
    useUsageStore.getState().applyQuotaThresholdNotice({
      providerId: 'claude',
      displayName: 'Claude',
      windowId: '5h',
      usedPercent: 60, // 低于旧硬编码 75% 门槛，但 Daemon 明确下发 warning
      resetsAtUnixMs: '0',
      level: 'warning',
    });

    expect(useUsageStore.getState().quotaAlertsByProvider['claude']?.level).toBe('warning');
  });

  it('guards market installItem completion against cross-node switch pollution', async () => {
    const installDeferred = createDeferred<{ plugin: { pluginId: string; displayName: string } }>();
    const listMcpServers = vi.fn(async () => []);

    setVerdorClientForTests({
      installMarketItem: vi.fn(() => installDeferred.promise),
      listMcpServers,
    } as unknown as VerdorClient);

    useConnectionStore.setState({ activeNodeId: 'node-a' });
    const pInstall = useMarketStore.getState().installItem({ sourceId: 's', listingId: 'l' } as never);
    expect(useMarketStore.getState().installing).toBe(true);

    // 切到节点 B 并 reset
    useConnectionStore.setState({ activeNodeId: 'node-b' });
    useMarketStore.getState().reset();
    expect(useMarketStore.getState().installing).toBe(false);

    // 节点 A 的安装迟到返回，绝不能在节点 B 触发刷新
    installDeferred.resolve({ plugin: { pluginId: 'p1', displayName: 'P1' } });
    await pInstall;
    expect(listMcpServers).not.toHaveBeenCalled();
  });
});
