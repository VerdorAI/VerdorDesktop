import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeEnvelope } from '@connectrpc/connect/protocol';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import type {
  ContinuationSummaryStreamEnvelope,
  PrepareContinuationResponse__Output,
  SessionServerFrame__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import { ElectronIpcAdapter } from '@/platform/electron-adapter';
import { setVerdorClientForTests } from '@/platform/runtime';
import { createWebAdapter } from '@/platform/web/adapter';
import { normalizeSessionServerFrame } from '@/platform/web/streams';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { readDraft, sessionDraftKey, updateDraft } from '@/features/composer/composerDraft';
import { ContinuationConfirmDock, type ContinuationTargetSelection } from '@/features/composer/index';
import { SessionChatPage } from '@/features/chat-timeline/SessionChatPage';
import {
  extractContinuationErrorCode,
  useSessionContinuation,
  type UseSessionContinuationOptions,
  type UseSessionContinuationResult,
} from '@/features/chat-timeline/useSessionContinuation';
import { makeSessionSummary } from './helpers/timeline-fixtures';

interface HookBridge {
  useState: typeof React.useState;
  useMemo: typeof React.useMemo;
  useCallback: typeof React.useCallback;
  useRef: typeof React.useRef;
  useEffect: typeof React.useEffect;
}

const hookBridge = vi.hoisted(() => ({ current: null as HookBridge | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped = {
    ...actual,
    useState: ((...args: unknown[]) =>
      hookBridge.current
        ? (hookBridge.current.useState as (...a: unknown[]) => unknown)(...args)
        : (actual.useState as (...a: unknown[]) => unknown)(...args)) as typeof actual.useState,
    useMemo: ((...args: unknown[]) =>
      hookBridge.current
        ? (hookBridge.current.useMemo as (...a: unknown[]) => unknown)(...args)
        : (actual.useMemo as (...a: unknown[]) => unknown)(...args)) as typeof actual.useMemo,
    useCallback: ((...args: unknown[]) =>
      hookBridge.current
        ? (hookBridge.current.useCallback as (...a: unknown[]) => unknown)(...args)
        : (actual.useCallback as (...a: unknown[]) => unknown)(...args)) as typeof actual.useCallback,
    useRef: ((...args: unknown[]) =>
      hookBridge.current
        ? (hookBridge.current.useRef as (...a: unknown[]) => unknown)(...args)
        : (actual.useRef as (...a: unknown[]) => unknown)(...args)) as typeof actual.useRef,
    useEffect: ((...args: unknown[]) =>
      hookBridge.current
        ? (hookBridge.current.useEffect as (...a: unknown[]) => unknown)(...args)
        : (actual.useEffect as (...a: unknown[]) => unknown)(...args)) as typeof actual.useEffect,
  };
  return {
    ...wrapped,
    default: wrapped,
  };
});

interface HookSlot {
  kind: 'state' | 'memo' | 'callback' | 'ref' | 'effect';
  value: unknown;
  deps?: readonly unknown[];
  cleanup?: () => void;
}

function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

/**
 * 纯 Node 严格 Hook 顺序校验测试驱动器（兼顾 `incidents/0004` Hook 顺序守卫与 `useEffect` 生命周期）。
 */
function mountStrictHook<P, R>(hookFn: (props: P) => R, initialProps: P) {
  const slots: HookSlot[] = [];
  let mounted = false;
  let currentProps = initialProps;
  let result!: R;
  const pendingEffects: Array<{ idx: number; effect: () => void | (() => void) }> = [];

  const render = (nextProps?: P) => {
    if (nextProps !== undefined) {
      currentProps = nextProps;
    }
    let cursor = 0;
    pendingEffects.length = 0;

    const assertSlot = (kind: HookSlot['kind']): HookSlot => {
      const idx = cursor++;
      if (!mounted) {
        const slot: HookSlot = { kind, value: undefined };
        slots.push(slot);
        return slot;
      }
      const existing = slots[idx];
      if (!existing || existing.kind !== kind) {
        throw new Error(
          `React Hook order violation at index ${idx}: expected ${existing?.kind ?? 'none'}, got ${kind}`,
        );
      }
      return existing;
    };

    hookBridge.current = {
      useState: ((init?: unknown) => {
        const slot = assertSlot('state');
        if (!mounted) {
          slot.value = typeof init === 'function' ? (init as () => unknown)() : init;
        }
        const setState = (updater: unknown) => {
          slot.value =
            typeof updater === 'function'
              ? (updater as (prev: unknown) => unknown)(slot.value)
              : updater;
        };
        return [slot.value, setState] as never;
      }) as typeof React.useState,
      useMemo: ((factory: () => unknown, deps?: readonly unknown[]) => {
        const slot = assertSlot('memo');
        if (!mounted || depsChanged(slot.deps, deps)) {
          slot.value = factory();
          slot.deps = deps;
        }
        return slot.value as never;
      }) as typeof React.useMemo,
      useCallback: ((fn: unknown, deps?: readonly unknown[]) => {
        const slot = assertSlot('callback');
        if (!mounted || depsChanged(slot.deps, deps)) {
          slot.value = fn;
          slot.deps = deps;
        }
        return slot.value as never;
      }) as typeof React.useCallback,
      useRef: ((init?: unknown) => {
        const slot = assertSlot('ref');
        if (!mounted) {
          slot.value = { current: init };
        }
        return slot.value as never;
      }) as typeof React.useRef,
      useEffect: ((effect: () => void | (() => void), deps?: readonly unknown[]) => {
        const idx = cursor;
        const slot = assertSlot('effect');
        if (!mounted || depsChanged(slot.deps, deps)) {
          slot.deps = deps;
          pendingEffects.push({ idx, effect });
        }
      }) as typeof React.useEffect,
    };

    try {
      result = hookFn(currentProps);
      mounted = true;
    } finally {
      hookBridge.current = null;
    }

    for (const item of pendingEffects) {
      const slot = slots[item.idx];
      slot?.cleanup?.();
      const cleanup = item.effect();
      if (slot) {
        slot.cleanup = typeof cleanup === 'function' ? cleanup : undefined;
      }
    }
    return result;
  };

  render(initialProps);

  return {
    get current() {
      return result;
    },
    rerender: (nextProps?: P) => render(nextProps),
    unmount: () => {
      for (const slot of slots) {
        slot.cleanup?.();
        slot.cleanup = undefined;
      }
      hookBridge.current = null;
    },
  };
}

function makePrepareResponse(
  overrides: Partial<PrepareContinuationResponse__Output> = {},
): PrepareContinuationResponse__Output {
  return {
    previewId: 'preview-1',
    expiresUnixMs: String(Date.now() + 600_000),
    reason: 'CONTINUATION_REASON_CROSS_PROVIDER',
    sourceSegmentId: '1',
    historyVersion: 'hv-1',
    purifiedContentSha256: 'sha-1',
    includedTurnCount: 6,
    cutoffTurnId: 'turn-6',
    cutoffSeq: '24',
    targetRecipient: {
      displayLabel: 'Anthropic · 工作账号',
      providerLabel: 'Anthropic',
      accountAlias: '工作账号',
      recipientFingerprint: 'fp-target-1',
    },
    targetBudget: {
      known: true,
      contextWindowTokens: '200000',
      availableInputTokens: '180000',
      estimatedFullTokens: '12000',
      estimatedDraftTokens: '60',
      fitsFullTranscript: true,
      overflowTokens: '0',
    },
    fullTranscriptAvailable: true,
    fullTranscriptBlockedReason: '',
    summaryAvailable: true,
    summaryBlockedReason: '',
    summaryRecipient: {
      displayLabel: 'OpenAI · 摘要账号',
      providerLabel: 'OpenAI',
      accountAlias: '摘要账号',
      recipientFingerprint: 'fp-summary-1',
    },
    summarySameAsTarget: false,
    exclusions: {
      hiddenThinkingCount: 2,
      rolledBackMessageCount: 1,
      omittedAttachmentCount: 1,
      redactedSecretCount: 1,
      strippedSystemCount: 1,
    },
    historyAttachments: [
      {
        attachmentKey: 'att-1',
        messageId: 'msg-1',
        turnNumber: 2,
        name: 'arch.png',
        mimeType: 'image/png',
        kind: 'ATTACHMENT_KIND_IMAGE',
        sizeBytes: '4096',
        availableLocally: true,
        supportedByTarget: true,
        unavailableReason: '',
      },
    ],
    emptyDraftSuggestion: '请从上一轮停下的地方继续。',
    ...overrides,
  };
}

function makeTargetSelection(
  providerId = 'pi',
  displayName = 'Pi',
  modelId = 'claude-sonnet-4',
): ContinuationTargetSelection {
  return {
    provider: {
      providerId,
      harnessKind: providerId === 'codex' ? 'HARNESS_KIND_CODEX' : 'HARNESS_KIND_PI',
      displayName,
      available: true,
      authStatus: 'ready',
      usesCoreModelCatalog: false,
      configOptions: [],
      transportLabel: 'RPC',
      summary: displayName,
      capabilities: {
        supportsPlan: true,
        supportsElicitation: true,
        supportsMultimodalImage: true,
        supportsSteer: true,
        supportsFollowUp: true,
        supportsCheckpointUndo: true,
        supportsCrossProviderContinuation: true,
        supportsNativeModelSwitch: true,
      },
    } as unknown as ContinuationTargetSelection['provider'],
    modelValue: `anthropic::${modelId}`,
    modelLabel: modelId,
    modelProvider: 'anthropic',
    modelId,
  };
}

function makeFramedStreamBody(
  frames: readonly Record<string, unknown>[],
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const chunks = frames.map((obj) => encodeEnvelope(0, encoder.encode(JSON.stringify(obj))));
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(new Uint8Array(chunk));
      }
      controller.close();
    },
  });
}

describe('0050 双运行时传输、Store 联动与跨渠道接续工作流闭环', () => {
  beforeEach(() => {
    hookBridge.current = null;
    useSessionStore.getState().reset();
    useUiStore.getState().reset();
  });

  afterEach(() => {
    hookBridge.current = null;
    setVerdorClientForTests(null);
    useSessionStore.getState().reset();
    useUiStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('ElectronIpcAdapter 完整转发 6 个接续 RPC，并在旧版 Preload 缺口时返回 UNIMPLEMENTED 降级信号', async () => {
    const summaryListeners = new Set<(env: ContinuationSummaryStreamEnvelope) => void>();
    const bridge = {
      prepareContinuation: vi.fn(async () => makePrepareResponse()),
      readContinuationPreview: vi.fn(async () => ({
        records: [],
        nextCursor: '',
        hasMore: false,
        exclusions: null,
      })),
      generateContinuationSummaryStart: vi.fn(async (_req, requestId?: string) => ({
        requestId: requestId || 'req-1',
      })),
      generateContinuationSummaryCancel: vi.fn(async () => {}),
      onContinuationSummaryFrame: vi.fn((cb: (env: ContinuationSummaryStreamEnvelope) => void) => {
        summaryListeners.add(cb);
        return () => summaryListeners.delete(cb);
      }),
      commitContinuation: vi.fn(async () => ({ operation: null })),
      getContinuation: vi.fn(async () => ({ operation: null })),
      cancelContinuation: vi.fn(async () => ({
        phase: 'CONTINUATION_PHASE_CANCELLED' as const,
        released: true,
      })),
    };
    const adapter = new ElectronIpcAdapter(
      bridge as unknown as ConstructorParameters<typeof ElectronIpcAdapter>[0],
    );

    const prep = await adapter.prepareContinuation({
      sessionId: 'sess-1',
      target: { harnessKind: 'HARNESS_KIND_PI', modelId: 'claude-sonnet-4' },
    });
    expect(prep.previewId).toBe('preview-1');
    expect(bridge.prepareContinuation).toHaveBeenCalledTimes(1);

    await adapter.readContinuationPreview({ previewId: 'preview-1' });
    expect(bridge.readContinuationPreview).toHaveBeenCalledTimes(1);

    const gotEnvelopes: ContinuationSummaryStreamEnvelope[] = [];
    const unsub = adapter.onContinuationSummaryFrame((env) => gotEnvelopes.push(env));
    const started = await adapter.generateContinuationSummaryStart(
      { previewId: 'preview-1' },
      'req-e1',
    );
    expect(started.requestId).toBe('req-e1');
    for (const cb of summaryListeners) {
      cb({ requestId: 'req-e1', done: true });
    }
    expect(gotEnvelopes).toEqual([{ requestId: 'req-e1', done: true }]);
    unsub();
    await adapter.generateContinuationSummaryCancel('req-e1');
    expect(bridge.generateContinuationSummaryCancel).toHaveBeenCalledWith('req-e1');

    await adapter.commitContinuation({
      sessionId: 'sess-1',
      previewId: 'preview-1',
      operationId: 'op-1',
      mode: 'CONTINUATION_MODE_FULL_TRANSCRIPT',
      confirmedHistoryVersion: 'hv-1',
      confirmedPurifiedContentSha256: 'sha-1',
      confirmedTargetRecipientFingerprint: 'fp-target-1',
      prompt: '继续',
    });
    await adapter.getContinuation({ sessionId: 'sess-1', operationId: 'op-1' });
    await adapter.cancelContinuation({ sessionId: 'sess-1', previewId: 'preview-1' });
    expect(bridge.commitContinuation).toHaveBeenCalledTimes(1);
    expect(bridge.getContinuation).toHaveBeenCalledTimes(1);
    expect(bridge.cancelContinuation).toHaveBeenCalledTimes(1);

    const legacyAdapter = new ElectronIpcAdapter(
      {} as unknown as ConstructorParameters<typeof ElectronIpcAdapter>[0],
    );
    await expect(
      legacyAdapter.prepareContinuation({
        sessionId: 'sess-1',
        target: { harnessKind: 'HARNESS_KIND_PI', modelId: 'm' },
      }),
    ).rejects.toThrow(/UNIMPLEMENTED/);

    const fallbackEnvelopes: ContinuationSummaryStreamEnvelope[] = [];
    const unsubFallback = legacyAdapter.onContinuationSummaryFrame((env) =>
      fallbackEnvelopes.push(env),
    );
    await legacyAdapter.generateContinuationSummaryStart({ previewId: 'p' }, 'req-legacy');
    await Promise.resolve();
    expect(fallbackEnvelopes).toEqual([
      expect.objectContaining({ requestId: 'req-legacy', done: true, errorCode: 'UNIMPLEMENTED' }),
    ]);
    unsubFallback();
  });

  it('WebConnectAdapter 贯通 Connect HTTP/1.1 全部 6 个 RPC、流式摘要与 Proto3 JSON 空数组兜底', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/verdor.core.v1.NodeService/Handshake')) {
        return new Response(
          JSON.stringify({
            daemonId: 'd-1',
            daemonVersion: '0.9.0',
            capabilities: ['session_continuation.v1'],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/verdor.core.v1.NodeService/ListHarnesses')) {
        return new Response(JSON.stringify({ harnesses: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/verdor.core.v1.SessionService/GenerateContinuationSummary')) {
        return new Response(
          makeFramedStreamBody([
            {
              summaryRequestId: 'sum-web-1',
              completedChunks: 1,
              totalChunks: 2,
              stageLabel: '正在总结第 1/2 批…',
            },
            {
              summaryRequestId: 'sum-web-1',
              completedChunks: 2,
              totalChunks: 2,
              done: true,
              finalSummaryText: 'Web 流式摘要结果',
              estimatedSummaryTokens: '256',
              fitsTargetBudget: true,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/connect+json' } },
        );
      }

      const body =
        typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      calls.push({ url, body });

      if (url.endsWith('/verdor.core.v1.SessionService/PrepareContinuation')) {
        return new Response(
          JSON.stringify({
            previewId: 'web-prev-1',
            reason: 'CONTINUATION_REASON_CROSS_PROVIDER',
            sourceSegmentId: '1',
            includedTurnCount: 3,
            fullTranscriptAvailable: true,
            summaryAvailable: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/verdor.core.v1.SessionService/ReadContinuationPreview')) {
        return new Response(
          JSON.stringify({
            records: [
              { turnNumber: 1, messageId: 'm1', role: 'MESSAGE_ROLE_USER', purifiedText: 'hi' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/verdor.core.v1.SessionService/CommitContinuation')) {
        return new Response(
          JSON.stringify({
            operation: {
              sessionId: 'sess-web',
              operationId: 'op-web-1',
              phase: 'CONTINUATION_PHASE_COMMITTED',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/verdor.core.v1.SessionService/GetContinuation')) {
        return new Response(
          JSON.stringify({
            operation: {
              sessionId: 'sess-web',
              operationId: 'op-web-1',
              phase: 'CONTINUATION_PHASE_RECONCILE_REQUIRED',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/verdor.core.v1.SessionService/CancelContinuation')) {
        return new Response(
          JSON.stringify({ phase: 'CONTINUATION_PHASE_CANCELLED', released: true }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/verdor.core.v1.SessionService/GetSessionSnapshot')) {
        return new Response(JSON.stringify({ session: { sessionId: 'sess-web' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/verdor.core.v1.SessionService/ListSessionMessages')) {
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/verdor.core.v1.SessionService/SendSessionCommand')) {
        return new Response(JSON.stringify({ status: 'COMMAND_ACK_STATUS_ACCEPTED', seq: '5' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const adapter = createWebAdapter({ fetchImpl: fetchMock as unknown as typeof fetch });
    await adapter.connect({
      mode: 'remote',
      remote: { transport: 'connect_https', baseUrl: 'https://node.example.com', bearerToken: 'tok' },
    });

    const prep = await adapter.prepareContinuation({
      sessionId: 'sess-web',
      expectedSegmentId: '1',
      target: { providerId: 'pi', harnessKind: 'HARNESS_KIND_PI', modelId: 'claude-sonnet-4' },
    });
    expect(prep.previewId).toBe('web-prev-1');
    expect(prep.historyAttachments).toEqual([]);

    const preview = await adapter.readContinuationPreview({ previewId: 'web-prev-1' });
    expect(preview.records[0]?.toolSummaries).toEqual([]);
    expect(preview.records[0]?.omittedAttachments).toEqual([]);

    const summaryFrames: ContinuationSummaryStreamEnvelope[] = [];
    const donePromise = new Promise<void>((resolve) => {
      const unsub = adapter.onContinuationSummaryFrame((env) => {
        summaryFrames.push(env);
        if (env.done) {
          unsub();
          resolve();
        }
      });
    });
    await adapter.generateContinuationSummaryStart(
      { previewId: 'web-prev-1', summaryRequestId: 'sum-web-1' },
      'sum-web-1',
    );
    await donePromise;
    expect(summaryFrames.some((e) => e.frame?.finalSummaryText === 'Web 流式摘要结果')).toBe(true);

    const commitRes = await adapter.commitContinuation({
      sessionId: 'sess-web',
      previewId: 'web-prev-1',
      operationId: 'op-web-1',
      mode: 'CONTINUATION_MODE_SUMMARY',
      confirmedHistoryVersion: 'hv',
      confirmedPurifiedContentSha256: 'sha',
      confirmedTargetRecipientFingerprint: 'fp',
      confirmedSummaryText: 'Web 流式摘要结果',
      prompt: '继续执行',
      attachments: [
        {
          name: 'img.png',
          mimeType: 'image/png',
          kind: 'ATTACHMENT_KIND_IMAGE',
          data: new Uint8Array([65, 66, 67]),
        },
      ],
    });
    expect(commitRes.operation?.phase).toBe('CONTINUATION_PHASE_COMMITTED');
    const commitCall = calls.find((c) => c.url.endsWith('/CommitContinuation'));
    expect((commitCall?.body.attachments as Array<{ data?: string }>)?.[0]?.data).toBe('QUJD');

    const got = await adapter.getContinuation({ sessionId: 'sess-web', operationId: 'op-web-1' });
    expect(got.operation?.phase).toBe('CONTINUATION_PHASE_RECONCILE_REQUIRED');

    const cancel = await adapter.cancelContinuation({
      sessionId: 'sess-web',
      operationId: 'op-web-1',
      abandonReconcile: true,
    });
    expect(cancel.released).toBe(true);

    const snap = await adapter.getSessionSnapshot('sess-web');
    expect(snap.continuationMarkers).toEqual([]);
    expect(snap.activeContinuation).toBeNull();
    expect(snap.messages).toEqual([]);

    const msgPage = await adapter.listSessionMessages('sess-web', '10', 20);
    expect(msgPage.continuationMarkers).toEqual([]);
    expect(msgPage.messages).toEqual([]);

    await adapter.sendSessionCommand({
      sessionId: 'sess-web',
      expectedSegmentId: '2',
      submitTurn: { prompt: 'hi' },
    });
    const cmdCall = calls.find((c) => c.url.endsWith('/SendSessionCommand'));
    expect(cmdCall?.body.expectedSegmentId).toBe('2');

    const normCommitted = normalizeSessionServerFrame({
      session_id: 'sess-web',
      seq: '30',
      continuation_committed: {
        marker: { operation_id: 'op-snake', first_turn_id: 'turn-9', marker_seq: '30' },
        updated_session: {
          session_id: 'sess-web',
          provider_id: 'pi',
          active_segment_id: '2',
          segment_count: 2,
        },
      },
    });
    expect(normCommitted.event).toBe('continuationCommitted');
    expect(normCommitted.continuationCommitted?.marker?.operationId).toBe('op-snake');
    expect(normCommitted.continuationCommitted?.updatedSession?.providerId).toBe('pi');
    expect(normCommitted.continuationCommitted?.updatedSession?.activeSegmentId).toBe('2');

    adapter.dispose();
  });

  it('session.store 仅在收到 continuationCommitted 后刷新侧栏渠道与模型，透传 expectedSegmentId 并对翻页标记按 operationId 去重', async () => {
    const sendSessionCommand = vi.fn(async () => ({
      status: 'COMMAND_ACK_STATUS_ACCEPTED' as const,
      seq: '31',
      turnId: 'turn-8',
      message: '',
      resolvedByClientId: '',
      clearedSteering: [],
      clearedFollowUp: [],
    }));
    const listSessionMessages = vi.fn(async () => ({
      messages: [],
      hasMore: false,
      oldestSeq: '1',
      continuationMarkers: [
        {
          operationId: 'op-1',
          firstTurnId: 'turn-5',
          markerSeq: '20',
          sourceSegmentId: '1',
          targetSegmentId: '2',
          reason: 'CONTINUATION_REASON_CROSS_PROVIDER' as const,
          mode: 'CONTINUATION_MODE_FULL_TRANSCRIPT' as const,
          sourceProviderId: 'codex',
          sourceHarnessKind: 'HARNESS_KIND_CODEX' as const,
          sourceModelProvider: 'openai',
          sourceModelId: 'gpt-5',
          targetProviderId: 'pi',
          targetHarnessKind: 'HARNESS_KIND_PI' as const,
          targetModelProvider: 'anthropic',
          targetModelId: 'claude-sonnet-4',
          targetRecipientLabel: 'Anthropic',
          includedTurnCount: 4,
          throughTurnId: 'turn-4',
          firstSourceMessageId: 'm1',
          lastSourceMessageId: 'm8',
          includedAttachmentNames: [],
          omittedAttachmentNames: [],
          confirmedSummaryText: '',
          createdUnixMs: '1765000020000',
          sourceAccountId: 'default',
          sourceAccountLabel: '',
          targetAccountId: 'default',
          targetAccountLabel: '',
        },
      ],
    }));

    setVerdorClientForTests({
      sendSessionCommand,
      listSessionMessages,
    } as unknown as VerdorClient);

    const initialSummary: SessionSummary__Output = makeSessionSummary({
      sessionId: 'sess-store-1',
      providerId: 'codex',
      harnessKind: 'HARNESS_KIND_CODEX',
      modelProvider: 'openai',
      modelId: 'gpt-5',
      activeSegmentId: '1',
      segmentCount: 1,
      latestSeq: '10',
    });

    useSessionStore.setState({
      sessions: [initialSummary],
      activeSessionId: 'sess-store-1',
      view: {
        ...useSessionStore.getState().view,
        session: initialSummary,
        latestSeq: '10',
        hasMoreMessages: true,
        oldestMessageSeq: '5',
      },
    });

    // 1. 收到中间态 continuationUpdated：侧栏渠道与模型绝不被提前篡改
    useSessionStore.getState().applyBatchedFrames([
      {
        sessionId: 'sess-store-1',
        seq: '11',
        timestampUnixMs: '1765000011000',
        turnId: '',
        event: 'continuationUpdated',
        continuationUpdated: {
          operation: {
            sessionId: 'sess-store-1',
            operationId: 'op-1',
            sourceSegmentId: '1',
            targetSegmentId: '2',
            mode: 'CONTINUATION_MODE_FULL_TRANSCRIPT',
            phase: 'CONTINUATION_PHASE_DISPATCHING',
            targetTurnId: 'turn-5',
            errorCode: 'CONTINUATION_ERROR_CODE_UNSPECIFIED',
            errorMessage: '',
            marker: null,
            updatedUnixMs: '1765000011000',
          },
        },
      },
    ]);
    expect(useSessionStore.getState().sessions[0]?.providerId).toBe('codex');
    expect(useSessionStore.getState().sessions[0]?.activeSegmentId).toBe('1');
    expect(useSessionStore.getState().view.activeContinuation?.phase).toBe(
      'CONTINUATION_PHASE_DISPATCHING',
    );

    // 2. 收到 continuationCommitted：原子刷新侧栏渠道、模型、configOptions、段号与标记
    const committedSummary = makeSessionSummary({
      sessionId: 'sess-store-1',
      providerId: 'pi',
      harnessKind: 'HARNESS_KIND_PI',
      modelProvider: 'anthropic',
      modelId: 'claude-sonnet-4',
      activeSegmentId: '2',
      segmentCount: 2,
      pendingContinuationId: '',
      continuationState: 'CONTINUATION_PHASE_UNSPECIFIED',
      latestSeq: '20',
      configOptions: [
        {
          id: 'model',
          name: 'Model',
          description: '',
          category: 'model',
          kind: 'select',
          currentValue: 'anthropic::claude-sonnet-4',
          choices: [],
          currentBool: false,
        },
      ],
    });
    const committedFrame: SessionServerFrame__Output = {
      sessionId: 'sess-store-1',
      seq: '20',
      timestampUnixMs: '1765000020000',
      turnId: 'turn-5',
      event: 'continuationCommitted',
      continuationCommitted: {
        marker: {
          operationId: 'op-1',
          firstTurnId: 'turn-5',
          markerSeq: '20',
          sourceSegmentId: '1',
          targetSegmentId: '2',
          reason: 'CONTINUATION_REASON_CROSS_PROVIDER',
          mode: 'CONTINUATION_MODE_FULL_TRANSCRIPT',
          sourceProviderId: 'codex',
          sourceHarnessKind: 'HARNESS_KIND_CODEX',
          sourceModelProvider: 'openai',
          sourceModelId: 'gpt-5',
          targetProviderId: 'pi',
          targetHarnessKind: 'HARNESS_KIND_PI',
          targetModelProvider: 'anthropic',
          targetModelId: 'claude-sonnet-4',
          targetRecipientLabel: 'Anthropic',
          includedTurnCount: 4,
          throughTurnId: 'turn-4',
          firstSourceMessageId: 'm1',
          lastSourceMessageId: 'm8',
          includedAttachmentNames: [],
          omittedAttachmentNames: [],
          confirmedSummaryText: '',
          createdUnixMs: '1765000020000',
          sourceAccountId: 'default',
          sourceAccountLabel: '',
          targetAccountId: 'default',
          targetAccountLabel: '',
        },
        updatedSession: committedSummary,
      },
    };
    useSessionStore.getState().applyBatchedFrames([committedFrame]);

    const updatedSidebar = useSessionStore.getState().sessions[0];
    expect(updatedSidebar?.providerId).toBe('pi');
    expect(updatedSidebar?.harnessKind).toBe('HARNESS_KIND_PI');
    expect(updatedSidebar?.modelId).toBe('claude-sonnet-4');
    expect(updatedSidebar?.activeSegmentId).toBe('2');
    expect(updatedSidebar?.segmentCount).toBe(2);
    expect(updatedSidebar?.configOptions).toHaveLength(1);
    expect(useSessionStore.getState().view.continuationMarkers).toHaveLength(1);

    // 3. 向前翻页带回同 operationId 标记时幂等去重
    await useSessionStore.getState().loadOlderMessages();
    expect(useSessionStore.getState().view.continuationMarkers).toHaveLength(1);

    // 4. sendCommand 默认透传当前 activeSegmentId='2'
    await useSessionStore.getState().sendCommand({
      sessionId: 'sess-store-1',
      submitTurn: { prompt: '下一轮' },
    });
    expect(sendSessionCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'sess-store-1',
        expectedSegmentId: '2',
      }),
    );
  });

  it('useSessionContinuation 覆盖准备、预览分页、流式摘要、双击幂等、草稿清空/保稿、旧 Daemon 降级与核对释放', async () => {
    const summaryListeners = new Set<(env: ContinuationSummaryStreamEnvelope) => void>();
    const prepareResolvers: Array<(res: PrepareContinuationResponse__Output) => void> = [];
    let deferPrepare = false;

    const clientMock = {
      prepareContinuation: vi.fn(async () => {
        if (deferPrepare) {
          return new Promise<PrepareContinuationResponse__Output>((resolve) => {
            prepareResolvers.push(resolve);
          });
        }
        return makePrepareResponse();
      }),
      readContinuationPreview: vi.fn(async ({ cursor }: { cursor?: string }) =>
        cursor === 'c2'
          ? {
              records: [
                {
                  turnNumber: 2,
                  messageId: 'm2',
                  role: 'MESSAGE_ROLE_ASSISTANT' as const,
                  authorLabel: 'Codex',
                  purifiedText: '第二条预览',
                  interrupted: false,
                  toolSummaries: [],
                  omittedAttachments: [],
                },
              ],
              nextCursor: '',
              hasMore: false,
              exclusions: null,
            }
          : {
              records: [
                {
                  turnNumber: 1,
                  messageId: 'm1',
                  role: 'MESSAGE_ROLE_USER' as const,
                  authorLabel: '用户',
                  purifiedText: '第一条预览',
                  interrupted: false,
                  toolSummaries: [],
                  omittedAttachments: [],
                },
              ],
              nextCursor: 'c2',
              hasMore: true,
              exclusions: null,
            },
      ),
      generateContinuationSummaryStart: vi.fn(async (_req, requestId?: string) => ({
        requestId: requestId || 'sum-1',
      })),
      generateContinuationSummaryCancel: vi.fn(async () => {}),
      onContinuationSummaryFrame: vi.fn((cb: (env: ContinuationSummaryStreamEnvelope) => void) => {
        summaryListeners.add(cb);
        return () => summaryListeners.delete(cb);
      }),
      commitContinuation: vi.fn(async (req: { operationId: string }) => ({
        operation: {
          sessionId: 'sess-wf',
          operationId: req.operationId,
          sourceSegmentId: '1',
          targetSegmentId: '2',
          mode: 'CONTINUATION_MODE_SUMMARY' as const,
          phase: 'CONTINUATION_PHASE_COMMITTED' as const,
          targetTurnId: 'turn-7',
          errorCode: 'CONTINUATION_ERROR_CODE_UNSPECIFIED' as const,
          errorMessage: '',
          marker: null,
          updatedUnixMs: '1765000050000',
        },
      })),
      getContinuation: vi.fn(async () => ({ operation: null })),
      cancelContinuation: vi.fn(async () => ({
        phase: 'CONTINUATION_PHASE_CANCELLED' as const,
        released: true,
      })),
    };
    setVerdorClientForTests(clientMock as unknown as VerdorClient);

    const draftKey = sessionDraftKey('node-1', 'sess-wf');
    updateDraft(draftKey, { markup: '按刚才方案补测试', files: [] });

    const onClearSubmittedDraft = vi.fn();
    const onPushToast = vi.fn();
    const onRefreshSession = vi.fn();

    const baseProps: UseSessionContinuationOptions = {
      sessionId: 'sess-wf',
      sessionSummary: makeSessionSummary({
        sessionId: 'sess-wf',
        providerId: 'codex',
        harnessKind: 'HARNESS_KIND_CODEX',
        modelId: 'gpt-5',
        activeSegmentId: '1',
        controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD',
      }),
      activeContinuation: null,
      continuationMarkers: [],
      committedTurnCount: 6,
      archived: false,
      daemonCapabilities: ['session_continuation.v1'],
      nodeKey: 'node-1',
      workspaceRoot: '/repo/demo',
      isLocalDaemon: true,
      draftKey,
      draftMarkup: '按刚才方案补测试',
      isControlledDraft: false,
      onClearSubmittedDraft,
      onRefreshSession,
      onPushToast,
    };

    const harness = mountStrictHook<UseSessionContinuationOptions, UseSessionContinuationResult>(
      useSessionContinuation,
      { ...baseProps, daemonCapabilities: ['basic.v1'] },
    );

    try {
      // 1. 旧 Daemon 缺少 session_continuation.v1 时禁用接续入口
      expect(harness.current.continuationEnabled).toBe(false);

      // 2. 具备能力时启用，并测试代次防串台（慢目标 A 后到被丢弃）
      harness.rerender(baseProps);
      expect(harness.current.continuationEnabled).toBe(true);

      deferPrepare = true;
      harness.current.selectTarget(makeTargetSelection('pi', 'Pi', 'model-slow'));
      harness.rerender();
      harness.current.selectTarget(makeTargetSelection('pi', 'Pi', 'model-fast'));
      harness.rerender();

      prepareResolvers[1]?.(makePrepareResponse({ previewId: 'preview-fast' }));
      await new Promise((r) => setTimeout(r, 0));
      prepareResolvers[0]?.(makePrepareResponse({ previewId: 'preview-slow' }));
      await new Promise((r) => setTimeout(r, 0));
      harness.rerender();

      expect(harness.current.continuationDockProps?.phase).toBe('choose');
      expect(harness.current.pendingContinuationTarget?.modelId).toBe('model-fast');
      deferPrepare = false;

      // 3. 展开预览两页加载
      await harness.current.continuationDockProps?.onLoadPreview?.();
      harness.rerender();
      expect(harness.current.continuationDockProps?.previewRecords).toHaveLength(1);
      expect(harness.current.continuationDockProps?.previewHasMore).toBe(true);

      await harness.current.continuationDockProps?.onLoadPreview?.();
      harness.rerender();
      expect(harness.current.continuationDockProps?.previewRecords).toHaveLength(2);
      expect(harness.current.continuationDockProps?.previewHasMore).toBe(false);

      // 4. 切换历史附件勾选触发重算预算
      const prepareCallsBeforeToggle = clientMock.prepareContinuation.mock.calls.length;
      harness.current.continuationDockProps?.onToggleHistoryAttachment?.('att-1', true);
      await new Promise((r) => setTimeout(r, 0));
      harness.rerender();
      expect(clientMock.prepareContinuation.mock.calls.length).toBe(prepareCallsBeforeToggle + 1);

      // 5. 生成摘要流式更新并进入 review_summary
      await harness.current.continuationDockProps?.onGenerateSummary?.();
      harness.rerender();
      expect(harness.current.continuationDockProps?.phase).toBe('generating_summary');
      const summaryReqId = clientMock.generateContinuationSummaryStart.mock.calls[0]?.[1] as string;
      for (const cb of summaryListeners) {
        cb({
          requestId: summaryReqId,
          frame: {
            summaryRequestId: summaryReqId,
            completedChunks: 1,
            totalChunks: 2,
            stageLabel: '正在总结第 1/2 批…',
            textDelta: '',
            done: false,
            finalSummaryText: '',
            estimatedSummaryTokens: '0',
            fitsTargetBudget: true,
            errorCode: 'CONTINUATION_ERROR_CODE_UNSPECIFIED',
            errorMessage: '',
          },
        });
        cb({
          requestId: summaryReqId,
          frame: {
            summaryRequestId: summaryReqId,
            completedChunks: 2,
            totalChunks: 2,
            stageLabel: '完成',
            textDelta: '',
            done: true,
            finalSummaryText: '整理后的摘要内容',
            estimatedSummaryTokens: '180',
            fitsTargetBudget: true,
            errorCode: 'CONTINUATION_ERROR_CODE_UNSPECIFIED',
            errorMessage: '',
          },
        });
      }
      harness.rerender();
      expect(harness.current.continuationDockProps?.phase).toBe('review_summary');
      expect(harness.current.continuationDockProps?.summaryText).toBe('整理后的摘要内容');

      // 6. 取消切换：保留草稿、调用 cancelContinuation、并提示已生成摘要未发送
      harness.current.continuationDockProps?.onCancel({ hadGeneratedSummary: true });
      harness.rerender();
      expect(harness.current.continuationDockProps).toBeNull();
      expect(readDraft(draftKey).markup).toBe('按刚才方案补测试');
      expect(clientMock.cancelContinuation).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: 'sess-wf', abandonReconcile: false }),
      );
      expect(onPushToast).toHaveBeenCalledWith(
        expect.stringContaining('摘要已生成，未向'),
        'info',
      );

      // 7. 失败保稿 + 重试幂等复用同一 operationId + 成功精确清稿
      harness.current.selectTarget(makeTargetSelection('pi', 'Pi', 'claude-sonnet-4'));
      await new Promise((r) => setTimeout(r, 0));
      harness.rerender();

      clientMock.commitContinuation.mockRejectedValueOnce(new Error('[gRPC UNAVAILABLE] network'));
      await harness.current.continuationDockProps?.onCommitFull?.({
        selectedHistoryAttachmentKeys: [],
      });
      harness.rerender();

      expect(readDraft(draftKey).markup).toBe('按刚才方案补测试');
      expect(harness.current.continuationDockProps?.errorText).not.toContain('[gRPC');
      expect(harness.current.continuationDockProps?.technicalDetail?.operationPrefix).toHaveLength(8);
      const firstOpId = clientMock.commitContinuation.mock.calls[0]?.[0]?.operationId;

      await harness.current.continuationDockProps?.onCommitFull?.({
        selectedHistoryAttachmentKeys: [],
      });
      harness.rerender();
      const secondOpId = clientMock.commitContinuation.mock.calls[1]?.[0]?.operationId;
      expect(secondOpId).toBe(firstOpId);
      expect(onClearSubmittedDraft).toHaveBeenCalledTimes(1);
      expect(readDraft(draftKey).markup).toBe('');
      expect(harness.current.continuationDockProps).toBeNull();

      // 8. reconcile_required 核对态释放调用 cancelContinuation(abandonReconcile: true)
      harness.rerender({
        ...baseProps,
        activeContinuation: {
          sessionId: 'sess-wf',
          operationId: 'op-reconcile-9',
          sourceSegmentId: '1',
          targetSegmentId: '2',
          mode: 'CONTINUATION_MODE_FULL_TRANSCRIPT',
          phase: 'CONTINUATION_PHASE_RECONCILE_REQUIRED',
          targetTurnId: 'turn-7',
          errorCode: 'CONTINUATION_ERROR_CODE_UNSPECIFIED',
          errorMessage: '',
          marker: null,
          updatedUnixMs: '1765000090000',
        },
      });
      expect(harness.current.continuationDockProps?.phase).toBe('reconcile_required');
      await harness.current.continuationDockProps?.onAbandonReconcile?.();
      harness.rerender();
      expect(clientMock.cancelContinuation).toHaveBeenCalledWith({
        sessionId: 'sess-wf',
        operationId: 'op-reconcile-9',
        abandonReconcile: true,
      });
      expect(onRefreshSession).toHaveBeenCalledWith('sess-wf');

      // 9. 运行时遇到 UNIMPLEMENTED 平滑降级禁用该节点接续入口
      harness.rerender(baseProps);
      clientMock.prepareContinuation.mockRejectedValueOnce(
        new Error('[gRPC UNIMPLEMENTED] method not found'),
      );
      harness.current.selectTarget(makeTargetSelection('pi', 'Pi', 'claude-sonnet-4'));
      await new Promise((r) => setTimeout(r, 0));
      harness.rerender();
      expect(harness.current.continuationEnabled).toBe(false);
      expect(harness.current.continuationDockProps).toBeNull();
    } finally {
      harness.unmount();
    }
  });

  it('SessionChatPage 与 ContinuationConfirmDock 在 reconcile_required 状态下渲染脱敏核对卡', () => {
    const summary = makeSessionSummary({
      sessionId: 'sess-page-1',
      providerId: 'codex',
      harnessKind: 'HARNESS_KIND_CODEX',
      modelId: 'gpt-5',
      controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD',
    });
    const draftKey = sessionDraftKey('node-page', 'sess-page-1');
    const harness = mountStrictHook<UseSessionContinuationOptions, UseSessionContinuationResult>(
      useSessionContinuation,
      {
        sessionId: 'sess-page-1',
        sessionSummary: summary,
        activeContinuation: {
          sessionId: 'sess-page-1',
          operationId: 'op-reconcile-page',
          sourceSegmentId: '1',
          targetSegmentId: '2',
          mode: 'CONTINUATION_MODE_FULL_TRANSCRIPT',
          phase: 'CONTINUATION_PHASE_RECONCILE_REQUIRED',
          targetTurnId: 'turn-7',
          errorCode: 'CONTINUATION_ERROR_CODE_RECONCILE_PENDING',
          errorMessage: 'rpc error: code = Unavailable desc = raw internal stack',
          marker: null,
          updatedUnixMs: '1765000090000',
        },
        continuationMarkers: [],
        committedTurnCount: 3,
        archived: false,
        daemonCapabilities: ['session_continuation.v1'],
        nodeKey: 'node-page',
        workspaceRoot: '/repo',
        isLocalDaemon: true,
        draftKey,
        draftMarkup: '',
        isControlledDraft: false,
        onClearSubmittedDraft: vi.fn(),
      },
    );
    try {
      const dockProps = harness.current.continuationDockProps;
      expect(dockProps).not.toBeNull();
      expect(dockProps?.errorText).not.toContain('rpc error');

      const dockHtml = renderToStaticMarkup(
        <ContinuationConfirmDock {...dockProps!} draftText="" />,
      );
      expect(dockHtml).toContain('data-slot="continuation-reconcile-card"');
      expect(dockHtml).toContain('结束核对，保留原渠道');

      const pageHtml = renderToStaticMarkup(
        <SessionChatPage
          sessionId="sess-page-1"
          composerProps={{ continuationDockProps: dockProps }}
        />,
      );
      expect(pageHtml).toContain('data-slot="continuation-reconcile-card"');
      expect(pageHtml).toContain('结束核对，保留原渠道');
    } finally {
      harness.unmount();
    }
  });

  it('精准解析后端 CONTINUATION_ERROR_CODE_*，忙碌/队列非空温和等待并空闲自愈，直发过期自动静默重刷', async () => {
    expect(
      extractContinuationErrorCode(
        new Error(
          '9 FAILED_PRECONDITION: CONTINUATION_ERROR_CODE_QUEUE_NON_EMPTY: 请先清空待发送队列或等待队列完成后再切换渠道',
        ),
      ),
    ).toBe('CONTINUATION_ERROR_CODE_QUEUE_NON_EMPTY');

    let prepareCalls = 0;
    const clientMock = {
      prepareContinuation: vi.fn(async () => {
        prepareCalls += 1;
        return makePrepareResponse({ previewId: `preview-${prepareCalls}` });
      }),
      readContinuationPreview: vi.fn(async () => ({
        records: [],
        nextCursor: '',
        hasMore: false,
        exclusions: null,
      })),
      generateContinuationSummaryStart: vi.fn(async () => ({ requestId: 'sum-x' })),
      generateContinuationSummaryCancel: vi.fn(async () => {}),
      onContinuationSummaryFrame: vi.fn(() => () => {}),
      commitContinuation: vi.fn(async (req: { operationId: string }) => ({
        operation: {
          sessionId: 'sess-err-heal',
          operationId: req.operationId,
          sourceSegmentId: '1',
          targetSegmentId: '2',
          mode: 'CONTINUATION_MODE_FULL_TRANSCRIPT' as const,
          phase: 'CONTINUATION_PHASE_COMMITTED' as const,
          targetTurnId: 'turn-9',
          errorCode: 'CONTINUATION_ERROR_CODE_UNSPECIFIED' as const,
          errorMessage: '',
          marker: null,
          updatedUnixMs: '1765000099000',
        },
      })),
      getContinuation: vi.fn(async () => ({ operation: null })),
      cancelContinuation: vi.fn(async () => ({
        phase: 'CONTINUATION_PHASE_CANCELLED' as const,
        released: true,
      })),
    };
    setVerdorClientForTests(clientMock as unknown as VerdorClient);

    const draftKey = sessionDraftKey('node-heal', 'sess-err-heal');
    updateDraft(draftKey, { markup: '直接发给目标渠道', files: [] });

    const baseProps: UseSessionContinuationOptions = {
      sessionId: 'sess-err-heal',
      sessionSummary: makeSessionSummary({
        sessionId: 'sess-err-heal',
        providerId: 'antigravity',
        harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
        modelId: 'gemini-4-neon',
        activeSegmentId: '2',
        controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD',
      }),
      activeContinuation: null,
      continuationMarkers: [],
      committedTurnCount: 1,
      archived: false,
      daemonCapabilities: ['session_continuation.v1'],
      nodeKey: 'node-heal',
      workspaceRoot: '/repo',
      isLocalDaemon: true,
      draftKey,
      draftMarkup: '直接发给目标渠道',
      isControlledDraft: false,
      onClearSubmittedDraft: vi.fn(),
      isSessionBusy: true,
    };

    const harness = mountStrictHook<UseSessionContinuationOptions, UseSessionContinuationResult>(
      useSessionContinuation,
      baseProps,
    );

    try {
      // 1. 会话忙碌/队列非空时点选切换：直接进入 waiting_idle，不发必败 RPC、不弹红框错误
      harness.current.selectTarget(makeTargetSelection('antigravity', 'Google Antigravity', 'gemini-neon'));
      harness.rerender();
      expect(clientMock.prepareContinuation).not.toHaveBeenCalled();
      expect(harness.current.continuationDockProps?.phase).toBe('waiting_idle');
      expect(harness.current.continuationDockProps?.errorText).toBeNull();

      // 2. 会话转为空闲后自动静默执行 prepareContinuation 并恢复为 choose 就绪态，且传 expectedSegmentId='0'
      harness.rerender({ ...baseProps, isSessionBusy: false });
      await new Promise((r) => setTimeout(r, 0));
      harness.rerender({ ...baseProps, isSessionBusy: false });
      expect(clientMock.prepareContinuation).toHaveBeenCalledTimes(1);
      expect(clientMock.prepareContinuation).toHaveBeenCalledWith(
        expect.objectContaining({ expectedSegmentId: '0' }),
      );
      expect(harness.current.continuationDockProps?.phase).toBe('choose');
      expect(harness.current.continuationDockProps?.errorText).toBeNull();

      // 3. 若并发窗口下 PrepareContinuation 偶遇 QUEUE_NON_EMPTY，温和回落 waiting_idle 而非通用 FAILED_PRECONDITION 报错
      clientMock.prepareContinuation.mockRejectedValueOnce(
        new Error(
          '9 FAILED_PRECONDITION: CONTINUATION_ERROR_CODE_QUEUE_NON_EMPTY: 请先清空待发送队列',
        ),
      );
      harness.current.selectTarget(makeTargetSelection('pi', 'Pi', 'claude-sonnet-4'));
      await new Promise((r) => setTimeout(r, 0));
      harness.rerender({ ...baseProps, isSessionBusy: false });
      expect(harness.current.continuationDockProps?.phase).toBe('waiting_idle');
      expect(harness.current.continuationDockProps?.errorText).toBeNull();

      // 4. 若遇到真实业务阻塞（如 AUTH_REQUIRED），精准还原中文原因而不是「当前状态不允许此操作」
      clientMock.prepareContinuation.mockRejectedValueOnce(
        new Error('9 FAILED_PRECONDITION: CONTINUATION_ERROR_CODE_AUTH_REQUIRED: 目标渠道尚未登录'),
      );
      harness.current.selectTarget(makeTargetSelection('codex', 'Codex', 'gpt-5'));
      await new Promise((r) => setTimeout(r, 0));
      harness.rerender({ ...baseProps, isSessionBusy: false });
      expect(harness.current.continuationDockProps?.phase).toBe('error');
      expect(harness.current.continuationDockProps?.errorText).toContain('先完成登录');
      expect(harness.current.continuationDockProps?.errorText).not.toContain('当前状态不允许此操作');

      // 5. 直发模式若提交时命中 PREVIEW_EXPIRED，自动静默重刷一次 preview 并无缝完成提交
      harness.current.selectTarget(makeTargetSelection('pi', 'Pi', 'claude-sonnet-4'));
      await new Promise((r) => setTimeout(r, 0));
      harness.rerender({ ...baseProps, isSessionBusy: false });
      const preparesBeforeCommit = clientMock.prepareContinuation.mock.calls.length;
      clientMock.commitContinuation.mockRejectedValueOnce(
        new Error('9 FAILED_PRECONDITION: CONTINUATION_ERROR_CODE_PREVIEW_EXPIRED: 预览已失效'),
      );
      await harness.current.continuationDockProps?.onCommitFull?.({
        selectedHistoryAttachmentKeys: [],
      });
      harness.rerender({ ...baseProps, isSessionBusy: false });
      expect(clientMock.prepareContinuation.mock.calls.length).toBe(preparesBeforeCommit + 1);
      expect(clientMock.commitContinuation).toHaveBeenCalledTimes(2);
      expect(harness.current.continuationDockProps).toBeNull();
    } finally {
      harness.unmount();
    }
  });
});
