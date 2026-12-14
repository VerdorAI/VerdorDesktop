import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import { WebHubClient } from '@/platform/web/hub-client';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('BUG 0113: Hub response body timeout & refreshHarnesses node epoch guard', () => {
  afterEach(() => {
    setVerdorClientForTests(null);
    useConnectionStore.getState().reset();
    vi.useRealTimers();
  });

  it('aborts WebHubClient request when response headers arrive but response.text() hangs', async () => {
    vi.useFakeTimers();
    const neverEndingBody = new Promise<string>(() => {});
    const fakeFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: () => neverEndingBody,
    }));

    const hubClient = new WebHubClient({
      fetchImpl: fakeFetch as unknown as typeof fetch,
    });

    const invoke = (hubClient as unknown as {
      invokeConnect: (
        hubUrl: string,
        service: string,
        method: string,
        payload: object,
        bearerToken?: string,
        timeoutMs?: number,
      ) => Promise<unknown>;
    }).invokeConnect.bind(hubClient);

    const reqPromise = invoke('https://hub.example.com', 'verdor.hub.v1.HubService', 'ListNodes', {}, undefined, 200);
    const caught = reqPromise.catch((e) => e);
    await vi.advanceTimersByTimeAsync(250);

    const err = await caught;
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain('超时');
  });

  it('drops stale refreshHarnesses response from node A after switching to node B', async () => {
    const nodeAProbe = createDeferred<Array<{ kind: string; providerId: string }>>();
    const nodeBProbe = createDeferred<Array<{ kind: string; providerId: string }>>();
    let callIdx = 0;

    setVerdorClientForTests({
      listHarnesses: vi.fn(() => {
        callIdx += 1;
        return callIdx === 1 ? nodeAProbe.promise : nodeBProbe.promise;
      }),
    } as unknown as VerdorClient);

    useConnectionStore.setState({
      activeNodeId: 'node-a',
      connection: {
        ...useConnectionStore.getState().connection,
        status: 'connected',
        endpointAddress: 'https://node-a.local',
        harnesses: [],
      },
    });

    const pA = useConnectionStore.getState().refreshHarnesses(true);

    // 切换到节点 B
    useConnectionStore.setState({
      activeNodeId: 'node-b',
      connection: {
        ...useConnectionStore.getState().connection,
        status: 'connected',
        endpointAddress: 'https://node-b.local',
        harnesses: [],
      },
    });
    const pB = useConnectionStore.getState().refreshHarnesses(true);

    nodeBProbe.resolve([{ kind: 'HARNESS_KIND_BAMBOO', providerId: 'bamboo-b' }]);
    await pB;
    expect(useConnectionStore.getState().connection.harnesses).toEqual([
      { kind: 'HARNESS_KIND_BAMBOO', providerId: 'bamboo-b' },
    ]);

    // 节点 A 的迟到探测绝不能覆盖节点 B 的 harnesses
    nodeAProbe.resolve([{ kind: 'HARNESS_KIND_CLAUDE', providerId: 'claude-a' }]);
    await pA;
    expect(useConnectionStore.getState().connection.harnesses).toEqual([
      { kind: 'HARNESS_KIND_BAMBOO', providerId: 'bamboo-b' },
    ]);
  });
});
