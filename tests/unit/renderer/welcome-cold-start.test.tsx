import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Node SSR 环境下直接读取最新 Zustand store 状态
vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return {
    ...actual,
    create: createLive,
  };
});

import { encodeEnvelope } from '@connectrpc/connect/protocol';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  normalizeCreateSessionStreamFrame,
  type CreateSessionStreamEnvelope,
  type SessionSummary__Output,
} from '@shared/types/index';
import { ChatTimeline } from '@/features/chat-timeline/ChatTimeline';
import { makeFrame } from './helpers/timeline-fixtures';
import { PendingFirstTurnDock } from '@/features/approval';
import {
  BootstrapTimeline,
  resolveBootstrapStepCopy,
  sanitizeBootstrapCopyText,
} from '@/features/chat-timeline';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { createWebAdapter } from '@/platform/web/adapter';
import { runSessionBootstrapStream, useSessionStore } from '@/stores/session.store';
import type { BootstrapStepItem } from '@/stores/session/types';
import { useUiStore } from '@/stores/ui.store';

function makeSessionSummary(id = 'sess-cold-1'): SessionSummary__Output {
  return {
    sessionId: id,
    title: '冷启动会话',
    workspaceRoot: '',
    effectiveCwd: '/Users/test/.verdor/daemon/p/310178367b5f5653',
    worktreePath: '',
    worktreeBranch: '',
    harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
    harnessCapabilities: null,
    externalSessionId: 'ext-1',
    instructionMeta: null,
    latestSeq: '0',
    activeTurnId: '',
    turnStatus: 'TURN_STATUS_UNSPECIFIED',
    createdUnixMs: '1000',
    updatedUnixMs: '1000',
    modelProvider: 'google',
    modelId: 'gemini-4',
    undoCount: 0,
    redoCount: 0,
    projectId: 'proj-1',
    projectHash: '310178367b5f5653',
    mountedRepos: [],
    parentSessionId: '',
    subsessionDepth: 0,
    subsessionState: '',
    spawnPurpose: '',
    configOptions: [
      {
        id: 'mode',
        name: 'Mode',
        description: '',
        category: 'mode',
        kind: 'select',
        currentValue: 'default',
        choices: [
          {
            value: 'default',
            label: 'Default',
            description: '',
            group: '',
            effortChoices: [],
            defaultEffort: '',
            effortProbed: false,
          },
        ],
        currentBool: false,
      },
    ],
    tags: [],
    lastReadSeq: '0',
    pendingContextDeltaCount: 0,
    pinned: false,
    archivedUnixMs: '0',
    hasArchiveSnapshot: false,
    archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED',
    forkedFromSessionId: '',
    providerId: 'antigravity',
    controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD',
    spawnedBySessionId: '',
    controlUpdatedUnixMs: '0',
    activeSegmentId: '0',
    segmentCount: 0,
    pendingContinuationId: '',
    continuationState: 'CONTINUATION_PHASE_UNSPECIFIED',
    accountId: 'default',
    accountLabel: '',
    workspaceId: '',
    waitingForDecision: false,
    foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
    editDiff: null,
  };
}

describe('0022 新建对话冷启动流式引导与转场组件单元测试', () => {
  afterEach(() => {
    resetVerdorClientForTests();
    useSessionStore.getState().reset();
    useUiStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('0060 慢初始化、空快照和命令确认期间保留完整首条消息，真实回合接管后只显示一次', async () => {
    const session = makeSessionSummary('sess-1');
    const prompt = '长任务说明'.repeat(16) + '唯一末尾';
    const timeline = () => renderToStaticMarkup(<ChatTimeline />);
    const sendSessionCommand = vi.fn(async () => ({ status: 'COMMAND_ACK_STATUS_ACCEPTED' }));
    setVerdorClientForTests({
      getSessionSnapshot: async () => ({ session, messages: [], latestSeq: '0' }),
      watchSession: async () => {},
      updatePreferences: async () => {},
      listSessions: async () => [session],
      sendSessionCommand,
    } as unknown as VerdorClient);
    const store = useSessionStore.getState();
    const init = store.finalizeCreatedSession(session, '', prompt);
    expect(timeline()).toContain(prompt);
    expect(sendSessionCommand).not.toHaveBeenCalled();
    await init;
    expect(timeline()).not.toContain('在下方输入任务指令');
    const sending = store.sendCommand({ sessionId: session.sessionId, submitTurn: { prompt } });
    expect(timeline()).toContain('发送中');
    await sending;
    expect(timeline()).toContain(prompt);
    store.applyBatchedFrames([makeFrame({
      event: 'userTurnCommitted', seq: '1',
      userTurnCommitted: {
        sourceDeliveryIds: [],
        requestedModel: null,
        messageId: 'u1', prompt, clientId: 'c', clientCmdId: 'cmd', mentions: [], attachments: [],
      },
    })]);
    const html = timeline();
    expect(html).not.toContain('data-slot="first-message"');
    expect(html.split('唯一末尾')).toHaveLength(2);
    expect(html).not.toContain('在下方输入任务指令');
  });

  it('0060 快照先返回首轮问答时，迟到的发送失败不会重新插入本地消息', async () => {
    const sessionId = 'sess-1';
    const prompt = '先抵达的真实消息';
    let rejectSend!: (err: Error) => void;
    setVerdorClientForTests({
      sendSessionCommand: () => new Promise((_, reject) => { rejectSend = reject; }),
      watchSession: async () => {},
      getSessionSnapshot: async () => ({
        session: makeSessionSummary(sessionId),
        latestSeq: '2',
        messages: [prompt, '第一轮回答'].map((text, index) => ({
          sessionId, turnId: 'turn-1', messageId: `msg-${index}`, seq: String(index + 1),
          role: index ? 'MESSAGE_ROLE_ASSISTANT' : 'MESSAGE_ROLE_USER',
          blocks: [{ block: 'text', text: { text } }],
        })),
      }),
    } as unknown as VerdorClient);
    useSessionStore.setState({ activeSessionId: sessionId });
    const store = useSessionStore.getState();
    const sending = store.sendCommand({ sessionId, submitTurn: { prompt } });
    await store.selectSession(sessionId);
    rejectSend(new Error('超时'));
    await expect(sending).rejects.toThrow('超时');
    const html = renderToStaticMarkup(<ChatTimeline />);
    expect(html).not.toContain('data-slot="first-message"');
    expect(html.split(prompt)).toHaveLength(2);
    expect(html).toContain('第一轮回答');
  });

  it('0060 空会话才显示引导，发送被拒或网络失败保留原文，切会话不串消息', async () => {
    const sessionId = 'sess-1';
    const prompt = '保留这段首条正文';
    const timeline = () => renderToStaticMarkup(<ChatTimeline />);
    useSessionStore.setState({ activeSessionId: sessionId });
    expect(timeline()).toContain('在下方输入任务指令');
    setVerdorClientForTests({
      sendSessionCommand: vi.fn()
        .mockResolvedValueOnce({ status: 'COMMAND_ACK_STATUS_REJECTED' })
        .mockRejectedValueOnce(new Error('断开连接')),
    } as unknown as VerdorClient);
    for (const reason of ['消息发送失败', '断开连接']) {
      const sending = useSessionStore.getState().sendCommand({ sessionId, submitTurn: { prompt } });
      expect(timeline()).toContain('发送中');
      await expect(sending).rejects.toThrow(reason);
      expect(timeline()).toContain('发送失败');
      expect(timeline()).toContain(prompt);
      expect(timeline()).not.toContain('在下方输入任务指令');
    }
    useSessionStore.setState({ activeSessionId: 'other' });
    expect(timeline()).not.toContain(prompt);
  });

  it('流式建会按 phase 去重原地刷新，且仅在 BootstrapReadyEvent 后触发 onReady', async () => {
    let listener: ((env: CreateSessionStreamEnvelope) => void) | null = null;
    const sendCommand = vi.fn();
    let capturedReqId = '';

    setVerdorClientForTests({
      createSessionStreamStart: vi.fn(async (_req, reqId) => {
        capturedReqId = reqId ?? 'req-1';
        return { requestId: capturedReqId };
      }),
      createSessionStreamCancel: vi.fn(async () => {}),
      onSessionBootstrapFrame: vi.fn((cb) => {
        listener = cb;
        return () => {
          listener = null;
        };
      }),
      sendSessionCommand: sendCommand,
    } as unknown as VerdorClient);

    const stepSnapshots: Array<readonly BootstrapStepItem[]> = [];
    const onReady = vi.fn();
    const onAuthRequired = vi.fn();
    const onError = vi.fn();

    runSessionBootstrapStream(
      { harnessKind: 'HARNESS_KIND_ANTIGRAVITY', repoIds: ['repo-1'], title: '测试' },
      {
        onStepsChange: (steps) => stepSnapshots.push(steps),
        onAuthRequired,
        onReady,
        onError,
      },
    );

    await Promise.resolve();
    expect(listener).not.toBeNull();

    // 推送 project_projection running -> completed
    listener!({
      requestId: capturedReqId,
      frame: normalizeCreateSessionStreamFrame({
        step: { phase: 'project_projection', status: 'BOOTSTRAP_STEP_STATUS_RUNNING', target: 'VerdorDesktop' },
      }),
    });
    listener!({
      requestId: capturedReqId,
      frame: normalizeCreateSessionStreamFrame({
        step: {
          phase: 'project_projection',
          status: 'BOOTSTRAP_STEP_STATUS_COMPLETED',
          target: 'VerdorDesktop',
          durationMs: '85',
        },
      }),
    });
    // 推送 acp_handshake 两次 running 原地刷新 detail
    listener!({
      requestId: capturedReqId,
      frame: normalizeCreateSessionStreamFrame({
        step: { phase: 'acp_handshake', status: 'BOOTSTRAP_STEP_STATUS_RUNNING', detail: '正在握手' },
      }),
    });
    listener!({
      requestId: capturedReqId,
      frame: normalizeCreateSessionStreamFrame({
        step: { phase: 'acp_handshake', status: 'BOOTSTRAP_STEP_STATUS_RUNNING', detail: '正在同步会话选项' },
      }),
    });

    // Ready 到来前严格 0 次 onReady 与 sendSessionCommand
    expect(onReady).not.toHaveBeenCalled();
    expect(sendCommand).not.toHaveBeenCalled();
    const latest = stepSnapshots[stepSnapshots.length - 1]!;
    expect(latest).toHaveLength(2);
    expect(latest[0]).toMatchObject({ phase: 'project_projection', status: 'completed', durationMs: 85 });
    expect(latest[1]).toMatchObject({ phase: 'acp_handshake', status: 'running', detail: '正在同步会话选项' });

    // Ready 到来
    const readySess = makeSessionSummary('sess-ready-1');
    listener!({
      requestId: capturedReqId,
      frame: normalizeCreateSessionStreamFrame({
        ready: { session: readySess },
      }),
    });

    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onReady.mock.calls[0]?.[0]?.sessionId).toBe('sess-ready-1');
    expect(onReady.mock.calls[0]?.[1]).toBe(false);
    expect(onAuthRequired).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('旧版 Daemon 返回 UNIMPLEMENTED 时透明回退一元 createSession 且仅展示单条诚实等待节点', async () => {
    let listener: ((env: CreateSessionStreamEnvelope) => void) | null = null;
    const unaryCreate = vi.fn(async () => makeSessionSummary('sess-legacy-1'));

    setVerdorClientForTests({
      createSessionStreamStart: vi.fn(async (_req, reqId) => {
        const id = reqId ?? 'req-legacy';
        queueMicrotask(() => {
          listener?.({
            requestId: id,
            done: true,
            errorCode: 'UNIMPLEMENTED',
            error: '[gRPC UNIMPLEMENTED] unknown method CreateSessionStream',
          });
        });
        return { requestId: id };
      }),
      createSessionStreamCancel: vi.fn(async () => {}),
      onSessionBootstrapFrame: vi.fn((cb) => {
        listener = cb;
        return () => {
          listener = null;
        };
      }),
      createSession: unaryCreate,
    } as unknown as VerdorClient);

    const stepSnapshots: Array<readonly BootstrapStepItem[]> = [];
    const onReady = vi.fn();
    let resolvedSession: SessionSummary__Output | undefined;
    let resolvedFallback = false;

    await new Promise<void>((resolve, reject) => {
      runSessionBootstrapStream(
        { harnessKind: 'HARNESS_KIND_BAMBOO', workspaceRoot: '/tmp/repo' },
        {
          onStepsChange: (steps) => stepSnapshots.push(steps),
          onAuthRequired: () => reject(new Error('unexpected auth')),
          onError: reject,
          onReady: (sess, isFallback) => {
            onReady(sess, isFallback);
            resolvedSession = sess;
            resolvedFallback = isFallback;
            resolve();
          },
        },
      );
    });

    expect(unaryCreate).toHaveBeenCalledTimes(1);
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(resolvedSession?.sessionId).toBe('sess-legacy-1');
    expect(resolvedFallback).toBe(true);
    const finalSteps = stepSnapshots[stepSnapshots.length - 1]!;
    expect(finalSteps).toHaveLength(1);
    expect(finalSteps[0]?.phase).toBe('fallback_create');
    expect(finalSteps[0]?.status).toBe('completed');
  });

  it('AUTH_REQUIRED 事件精确回调 onAuthRequired 而不触发错误态或提前创建脏会话', async () => {
    let listener: ((env: CreateSessionStreamEnvelope) => void) | null = null;
    let capturedReqId = '';

    setVerdorClientForTests({
      createSessionStreamStart: vi.fn(async (_req, reqId) => {
        capturedReqId = reqId ?? 'req-auth';
        return { requestId: capturedReqId };
      }),
      createSessionStreamCancel: vi.fn(async () => {}),
      onSessionBootstrapFrame: vi.fn((cb) => {
        listener = cb;
        return () => {
          listener = null;
        };
      }),
    } as unknown as VerdorClient);

    const onAuthRequired = vi.fn();
    const onReady = vi.fn();
    const onError = vi.fn();

    runSessionBootstrapStream(
      { harnessKind: 'HARNESS_KIND_ANTIGRAVITY' },
      {
        onStepsChange: () => {},
        onAuthRequired,
        onReady,
        onError,
      },
    );

    await Promise.resolve();
    listener!({
      requestId: capturedReqId,
      frame: normalizeCreateSessionStreamFrame({
        auth_required: {
          provider_id: 'antigravity',
          provider_name: 'Antigravity',
          reason: 'AUTH_REQUIRED: please login',
          auth_url: 'https://accounts.example.com/oauth',
          failed_phase: 'acp_handshake',
        },
      }),
    });

    expect(onAuthRequired).toHaveBeenCalledTimes(1);
    expect(onAuthRequired.mock.calls[0]?.[0]).toMatchObject({
      providerId: 'antigravity',
      providerName: 'Antigravity',
      authUrl: 'https://accounts.example.com/oauth',
      failedPhase: 'acp_handshake',
    });
    expect(onReady).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('主动 cancel() 立即调用 createSessionStreamCancel 并屏蔽后续延迟帧', async () => {
    let listener: ((env: CreateSessionStreamEnvelope) => void) | null = null;
    const cancelSpy = vi.fn(async () => {});
    let capturedReqId = '';

    setVerdorClientForTests({
      createSessionStreamStart: vi.fn(async (_req, reqId) => {
        capturedReqId = reqId ?? 'req-cancel';
        return { requestId: capturedReqId };
      }),
      createSessionStreamCancel: cancelSpy,
      onSessionBootstrapFrame: vi.fn((cb) => {
        listener = cb;
        return () => {
          listener = null;
        };
      }),
    } as unknown as VerdorClient);

    const onStepsChange = vi.fn();
    const onReady = vi.fn();
    const handle = runSessionBootstrapStream(
      { harnessKind: 'HARNESS_KIND_CODEX' },
      {
        onStepsChange,
        onAuthRequired: () => {},
        onReady,
        onError: () => {},
      },
    );

    await Promise.resolve();
    handle.cancel();
    expect(cancelSpy).toHaveBeenCalledWith(capturedReqId);

    // 取消后滞后帧必须被丢弃
    const dispatchLate = listener as ((env: CreateSessionStreamEnvelope) => void) | null;
    dispatchLate?.({
      requestId: capturedReqId,
      frame: normalizeCreateSessionStreamFrame({
        ready: { session: makeSessionSummary('late-sess') },
      }),
    });
    expect(onReady).not.toHaveBeenCalled();
  });

  it('WebConnectAdapter 处理 Connect-Web NDJSON 流并在 HTTP 404 时透传 UNIMPLEMENTED', async () => {
    const encoder = new TextEncoder();
    const streamBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            `${JSON.stringify({ step: { phase: 'project_projection', status: 2, target: 'WebRepo' } })}\n`,
          ),
        );
        controller.enqueue(
          encoder.encode(`${JSON.stringify({ ready: { session: makeSessionSummary('web-sess-1') } })}\n`),
        );
        controller.close();
      },
    });

    let streamCallCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/Handshake')) {
        return new Response(
          JSON.stringify({ daemonId: 'web-d', daemonEpoch: 'ep-1', protocolVersion: 1 }),
          { status: 200 },
        );
      }
      if (url.includes('/ListHarnesses')) {
        return new Response(JSON.stringify({ harnesses: [] }), { status: 200 });
      }
      if (url.includes('/CreateSessionStream')) {
        streamCallCount += 1;
        if (streamCallCount === 1) {
          return new Response(streamBody, { status: 200 });
        }
        return new Response('not found', { status: 404 });
      }
      return new Response('{}', { status: 200 });
    });

    const adapter = createWebAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });
    await adapter.connect({
      mode: 'remote',
      remote: {
        transport: 'connect_https',
        baseUrl: 'https://daemon.test',
        bearerToken: 'test-token',
      },
    });

    const envelopes: CreateSessionStreamEnvelope[] = [];
    const unsub = adapter.onSessionBootstrapFrame((env) => envelopes.push(env));

    await adapter.createSessionStreamStart({ harnessKind: 'HARNESS_KIND_BAMBOO' }, 'web-req-1');
    await vi.waitFor(() => {
      expect(envelopes.some((e) => e.done)).toBe(true);
    });
    expect(envelopes.find((e) => e.frame?.step)?.frame?.step?.target).toBe('WebRepo');
    expect(envelopes.find((e) => e.frame?.ready)?.frame?.ready?.session?.sessionId).toBe('web-sess-1');

    envelopes.length = 0;
    await adapter.createSessionStreamStart({ harnessKind: 'HARNESS_KIND_BAMBOO' }, 'web-req-404');
    await vi.waitFor(() => {
      expect(envelopes.some((e) => e.done)).toBe(true);
    });
    expect(envelopes.find((e) => e.done)?.errorCode).toBe('UNIMPLEMENTED');

    unsub();
    adapter.dispose();
  });

  it('WebConnectAdapter 兼容 HTTP 415 重试及 application/connect+json 5 字节分帧流', async () => {
    const encoder = new TextEncoder();
    const frame1 = encodeEnvelope(
      0,
      encoder.encode(
        JSON.stringify({ step: { phase: 'project_projection', status: 2, target: 'Connect5' } }),
      ),
    );
    const frame2 = encodeEnvelope(
      0,
      encoder.encode(JSON.stringify({ ready: { session: makeSessionSummary('web-5b-1') } })),
    );
    const frameEnd = encodeEnvelope(2, encoder.encode('{}'));
    const combined = new Uint8Array(frame1.length + frame2.length + frameEnd.length);
    combined.set(frame1, 0);
    combined.set(frame2, frame1.length);
    combined.set(frameEnd, frame1.length + frame2.length);

    let sawFramedReq = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/Handshake')) {
        return new Response(JSON.stringify({ daemonId: 'web-d', protocolVersion: 1 }), { status: 200 });
      }
      if (url.includes('/ListHarnesses')) {
        return new Response(JSON.stringify({ harnesses: [] }), { status: 200 });
      }
      if (url.includes('/CreateSessionStream')) {
        const headers = new Headers(init?.headers);
        if (headers.get('Content-Type') === 'application/json') {
          return new Response('unsupported media type', { status: 415 });
        }
        sawFramedReq = headers.get('Content-Type') === 'application/connect+json';
        return new Response(combined, {
          status: 200,
          headers: { 'Content-Type': 'application/connect+json' },
        });
      }
      return new Response('{}', { status: 200 });
    });

    const adapter = createWebAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });
    await adapter.connect({
      mode: 'remote',
      remote: { transport: 'connect_https', baseUrl: 'https://daemon.test', bearerToken: 'tok' },
    });

    const envelopes: CreateSessionStreamEnvelope[] = [];
    const unsub = adapter.onSessionBootstrapFrame((env) => envelopes.push(env));
    await adapter.createSessionStreamStart({ harnessKind: 'HARNESS_KIND_BAMBOO' }, 'web-5b-req');
    await vi.waitFor(() => {
      expect(envelopes.some((e) => e.done)).toBe(true);
    });
    expect(sawFramedReq).toBe(true);
    expect(envelopes.find((e) => e.frame?.step)?.frame?.step?.target).toBe('Connect5');
    expect(envelopes.find((e) => e.frame?.ready)?.frame?.ready?.session?.sessionId).toBe('web-5b-1');
    unsub();
    adapter.dispose();
  });

  it('Ready 帧缺少有效 sessionId 时拒绝放行且不触发 onReady', async () => {
    let listener: ((env: CreateSessionStreamEnvelope) => void) | null = null;
    let capturedReqId = '';
    setVerdorClientForTests({
      createSessionStreamStart: vi.fn(async (_req, reqId) => {
        capturedReqId = reqId ?? 'req-empty-ready';
        return { requestId: capturedReqId };
      }),
      createSessionStreamCancel: vi.fn(async () => {}),
      onSessionBootstrapFrame: vi.fn((cb) => {
        listener = cb;
        return () => {
          listener = null;
        };
      }),
    } as unknown as VerdorClient);

    const onReady = vi.fn();
    const onError = vi.fn();
    runSessionBootstrapStream(
      { harnessKind: 'HARNESS_KIND_BAMBOO' },
      { onStepsChange: () => {}, onAuthRequired: () => {}, onReady, onError },
    );
    await Promise.resolve();
    listener!({
      requestId: capturedReqId,
      frame: normalizeCreateSessionStreamFrame({ ready: {} }),
    });
    expect(onReady).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('BootstrapTimeline 与 PendingFirstTurnDock 渲染严格脱敏，且 reduced/off 模式不产生模糊', () => {
    expect(
      sanitizeBootstrapCopyText('准备 /Users/foo/.verdor/daemon/p/310178367b5f5653 Worktree AUTH_REQUIRED'),
    ).toBe('准备 会话工作区 独立工作目录 登录状态已过期');

    const steps: BootstrapStepItem[] = [
      {
        id: 'bs-project_projection',
        phase: 'project_projection',
        status: 'completed',
        target: '/Users/foo/.verdor/daemon/p/310178367b5f5653',
        detail: '',
        durationMs: 42,
        startedAtMs: 1000,
      },
      {
        id: 'bs-acp_handshake',
        phase: 'acp_handshake',
        status: 'running',
        target: 'Antigravity',
        detail: '正在建立通道',
        durationMs: 0,
        startedAtMs: 1050,
      },
    ];

    expect(resolveBootstrapStepCopy(steps[0]!, 'Antigravity').detail).toBe('会话工作区');

    useUiStore.setState({ motionMode: 'reduced', resolvedMotionMode: 'reduced', isWindowVisible: true });
    const timelineHtml = renderToStaticMarkup(
      <BootstrapTimeline steps={steps} providerName="Antigravity" isBootstrapping />,
    );
    expect(timelineHtml).toContain('正在激活 Antigravity 会话环境');
    expect(timelineHtml).toContain('已准备会话工作区');
    expect(timelineHtml).toContain('正在连接 Antigravity');
    expect(timelineHtml).not.toContain('310178367b5f5653');
    expect(timelineHtml).not.toContain('blur(');

    const collapsedHtml = renderToStaticMarkup(
      <BootstrapTimeline
        steps={steps}
        providerName="Antigravity"
        collapsible
        defaultCollapsed
        totalDurationMs={1200}
        isHydrated
      />,
    );
    expect(collapsedHtml).toContain('会话初始化完成');
    expect(collapsedHtml).toContain('1.2s');

    const dockHtml = renderToStaticMarkup(
      <PendingFirstTurnDock
        promptPreview="帮我重构冷启动转场动效"
        onCancelAndRestore={() => {}}
      />,
    );
    expect(dockHtml).toContain('待发送 · 等待会话准备就绪后自动发出');
    expect(dockHtml).toContain('取消并退回编辑');
    expect(dockHtml).toContain('帮我重构冷启动转场动效');
  });

  it('ChatTimeline 不再在对话顶部渲染会话初始化过程摘要，且确认发送的乐观首轮自动去重首条占位消息', () => {
    const session = makeSessionSummary('sess-no-bootstrap-banner');
    useSessionStore.setState({
      activeSessionId: session.sessionId,
      view: {
        ...useSessionStore.getState().view,
        session,
      },
      firstMessageBySession: {
        [session.sessionId]: { text: '确认发送后的首条用户提问', failed: false },
      },
      bootstrapRecordBySessionId: {
        [session.sessionId]: {
          sessionId: session.sessionId,
          steps: [
            {
              id: 'bs-project_projection',
              phase: 'project_projection',
              status: 'completed',
              target: 'VerdorDesktop',
              detail: '',
              durationMs: 12,
              startedAtMs: 1000,
            },
            {
              id: 'bs-ready',
              phase: 'ready',
              status: 'completed',
              target: 'Antigravity',
              detail: '',
              durationMs: 2400,
              startedAtMs: 1000,
            },
          ],
          animatedStepIds: ['bs-project_projection', 'bs-ready'],
          totalDurationMs: 2400,
          isFallback: false,
          animateCollapse: true,
        },
      },
    });

    useSessionStore.getState().recordOptimisticUserTurn({
      sessionId: session.sessionId,
      turnId: 'turn-confirmed-1',
      clientCmdId: 'cmd-confirmed-1',
      prompt: '确认发送后的首条用户提问',
      mentions: [],
    });

    const html = renderToStaticMarkup(<ChatTimeline />);
    expect(html).not.toContain('data-slot="bootstrap-timeline"');
    expect(html).not.toContain('data-slot="bootstrap-summary-toggle"');
    expect(html).not.toContain('会话初始化完成');
    expect(html).not.toContain('已准备会话工作区');
    expect(html).not.toContain('data-slot="first-message"');
    expect(html.split('确认发送后的首条用户提问')).toHaveLength(2);
  });
});
