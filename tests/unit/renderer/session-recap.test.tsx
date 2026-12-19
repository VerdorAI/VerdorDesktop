import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RecapContent } from '@/features/sidebar/SessionRecapCard';
import { ElectronIpcAdapter } from '@/platform/electron-adapter';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { WebConnectAdapter } from '@/platform/web/adapter';
import { normalizeConnectSessionSnapshot } from '@/platform/web/service-rpc';
import { normalizeNoticeFrame } from '@/platform/web/streams';
import { beginRecapSelection, createRecapResource, observeRecap, refreshVisibleRecap, type SessionRecap } from '@/stores/session-recap';
import { useSessionStore } from '@/stores/session.store';

const recap: SessionRecap = {
  throughTurnId: 'turn-1', throughSeq: '9007199254740993', generatedUnixMs: '1700000000000',
  partial: true, done: ['<b>已验证</b>'], next: ['准备上线'], blockers: [], nextActions: [], appliedTagChanges: [],
};
const snapshot = normalizeConnectSessionSnapshot({ recap });

function install(getSessionSnapshot: ReturnType<typeof vi.fn>, clearSessionRecap = vi.fn()) {
  const bridge = { getSessionSnapshot, clearSessionRecap };
  const client = new ElectronIpcAdapter(bridge as unknown as ConstructorParameters<typeof ElectronIpcAdapter>[0]);
  setVerdorClientForTests(client);
  return clearSessionRecap;
}

afterEach(() => resetVerdorClientForTests());

describe('Bamboo 对话回顾', () => {
  it('只显示精简进展要点、移除下一步与小标题、忽略旧阻塞字段，模型输出按纯文本呈现', () => {
    const html = renderToStaticMarkup(
      <RecapContent recap={{ ...recap, blockers: ['不应展示的历史阻塞'] }} />,
    );
    expect(html).toContain('最近几轮');
    expect(html).toContain('2023-11-14T22:13:20.000Z');
    expect(html).not.toContain('当前状况');
    expect(html).toContain('&lt;b&gt;已验证&lt;/b&gt;');
    expect(html).not.toContain('下一步');
    expect(html).not.toContain('准备上线');
    expect(html).not.toContain('阻碍');
    expect(html).not.toContain('阻塞');
    expect(html).not.toContain('不应展示的历史阻塞');
  });

  it('Electron 刷新或清除失败保留回顾；清除成功后丢弃迟到的快照', async () => {
    const get = vi.fn().mockResolvedValue(snapshot);
    const clear = install(get, vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined));
    const resource = createRecapResource('s');
    await resource.refresh();
    get.mockRejectedValueOnce(new Error('offline'));
    await resource.refresh();
    expect(resource.getState().recap).toEqual(recap);
    await resource.clear();
    expect(resource.getState()).toMatchObject({ failed: true, recap });
    let resolve!: (value: typeof snapshot) => void;
    get.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const stale = resource.refresh();
    await Promise.all([resource.clear(), resource.clear()]);
    expect(clear).toHaveBeenCalledTimes(2);
    expect(clear).toHaveBeenCalledWith('s');
    resolve(snapshot);
    await stale;
    expect(resource.getState().recap).toBeNull();
  });

  it('侧栏与详情共用可见订阅，通知仅刷新目标，不重排或修改消息', async () => {
    const get = vi.fn().mockResolvedValueOnce(snapshot).mockResolvedValue({ recap: null });
    install(get);
    const before = useSessionStore.getState();
    const notify = (id: string) => before.handleNotice(normalizeNoticeFrame({
      session_changed: { action: 'recap_updated', session_id: id },
    }));
    let current: SessionRecap | null = null;
    const stop = observeRecap('s', (resource) => { current = resource.getState().recap; });
    const stopPreview = observeRecap('s', vi.fn());
    try {
      await vi.waitFor(() => expect(current).toEqual(recap));
      notify('other');
      expect(get).toHaveBeenCalledTimes(1);
      notify('s');
      await vi.waitFor(() => expect(current).toBeNull());
      expect(useSessionStore.getState()).toBe(before);
    } finally {
      stop();
      stopPreview();
    }
    notify('s');
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('打开对话复用快照，在途挂载不重复拉取且回退后重取失败不再显示已失效内容', async () => {
    const get = vi.fn().mockRejectedValue(new Error('offline'));
    install(get);
    const accept = beginRecapSelection('active');
    let current: SessionRecap | null = null;
    const stop = observeRecap('active', (resource) => { current = resource.getState().recap; });
    try {
      // selectSession 仍在途时挂载 observeRecap，绝不额外发出 getSessionSnapshot(sid, 1, 1)
      expect(get).not.toHaveBeenCalled();
      expect(current).toBeNull();
      accept(recap);
      expect(current).toEqual(recap);
      expect(get).not.toHaveBeenCalled();
      refreshVisibleRecap('active', 'history');
      await Promise.resolve();
      expect(current).toBeNull();
      expect(get).toHaveBeenCalledWith('active', 1, 1);
    } finally {
      stop();
    }
  });

  it('Web 兼容旧快照和省略的列表，并将清除请求发给会话服务', async () => {
    const requests: unknown[] = [];
    const client = new WebConnectAdapter({
      fetchImpl: async (input, init) => {
        const request = new Request(input, init);
        const path = new URL(request.url).pathname;
        if (path.endsWith('/Handshake')) return Response.json({ daemonId: 'web', protocolVersion: 1 });
        if (path.endsWith('/ListHarnesses')) return Response.json({ harnesses: [] });
        if (path.endsWith('/GetSessionSnapshot')) return Response.json({ recap: { ...recap, blockers: undefined } });
        requests.push([path, await request.json()]);
        return Response.json({});
      },
    });
    await client.connect({ mode: 'remote', remote: { transport: 'connect_https', baseUrl: 'https://example.test', bearerToken: 'test' } });
    expect(normalizeConnectSessionSnapshot({}).recap).toBeNull();
    expect((await client.getSessionSnapshot('s')).recap).toEqual(recap);
    await client.clearSessionRecap('s');
    expect(requests).toEqual([['/verdor.core.v1.SessionService/ClearSessionRecap', { sessionId: 's' }]]);
  });

  it('beginRecapSelection 同步透传 recapStatus，refreshNow 期间抵御通知竞态且 clear 作废迟到回包', async () => {
    const readyStatus = {
      state: 'SESSION_RECAP_STATE_READY' as const,
      updatedUnixMs: '1700000005000',
      errorCode: '',
      errorMessage: '',
    };
    const generatingStatus = {
      state: 'SESSION_RECAP_STATE_GENERATING' as const,
      updatedUnixMs: '1700000002000',
      errorCode: '',
      errorMessage: '',
    };
    const refreshedRecap: SessionRecap = { ...recap, next: ['最新下一步'] };
    let resolveFirst!: (value: { recap: SessionRecap; status: typeof readyStatus }) => void;
    let resolveSecond!: (value: { recap: SessionRecap; status: typeof readyStatus }) => void;
    const firstPromise = new Promise<{ recap: SessionRecap; status: typeof readyStatus }>((done) => {
      resolveFirst = done;
    });
    const secondPromise = new Promise<{ recap: SessionRecap; status: typeof readyStatus }>((done) => {
      resolveSecond = done;
    });
    const refreshSessionRecap = vi
      .fn()
      .mockReturnValueOnce(firstPromise)
      .mockReturnValueOnce(secondPromise);
    const getSessionSnapshot = vi.fn().mockResolvedValue(
      normalizeConnectSessionSnapshot({ recap, recapStatus: generatingStatus }),
    );
    const clearSessionRecap = vi.fn().mockResolvedValue(undefined);
    const bridge = { getSessionSnapshot, clearSessionRecap, refreshSessionRecap };
    setVerdorClientForTests(
      new ElectronIpcAdapter(bridge as unknown as ConstructorParameters<typeof ElectronIpcAdapter>[0]),
    );

    beginRecapSelection('s-status')(recap, generatingStatus);
    let latestState: ReturnType<ReturnType<typeof createRecapResource>['getState']> | undefined;
    let liveResource: ReturnType<typeof createRecapResource> | undefined;
    const stop = observeRecap('s-status', (res) => {
      liveResource = res;
      latestState = res.getState();
    });
    try {
      expect(latestState?.status).toEqual(generatingStatus);
      // 1. 发起手动刷新期间收到 recap_updated 通知，仍保留刷新结果
      const inflight = liveResource!.refreshNow();
      expect(latestState?.refreshing).toBe(true);
      await liveResource!.refresh();
      resolveFirst({ recap: refreshedRecap, status: readyStatus });
      await inflight;
      expect(latestState?.refreshing).toBe(false);
      expect(latestState?.recap).toEqual(refreshedRecap);
      expect(latestState?.status).toEqual(readyStatus);

      // 2. 在途 refreshNow 期间点击清除，迟到回包绝不复活旧回顾
      const late = liveResource!.refreshNow();
      await liveResource!.clear();
      resolveSecond({ recap: refreshedRecap, status: readyStatus });
      await late;
      expect(latestState?.recap).toBeNull();
    } finally {
      stop();
    }
  });
});
