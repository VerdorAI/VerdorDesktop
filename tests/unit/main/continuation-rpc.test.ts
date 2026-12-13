import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { SessionRpcService } from '../../../src/main/rpc/services/session.service';
import type { GrpcClientPool } from '../../../src/main/rpc/client-pool';

describe('Main SessionRpcService 跨渠道对话接续 6 个 RPC 与段号透传', () => {
  it('正确转发 5 个 Unary 接续 RPC、附件二进制编码与 SendSessionCommand expectedSegmentId', async () => {
    const unary = (response: unknown) =>
      vi.fn(
        (
          _req: unknown,
          _metadata: unknown,
          _options: unknown,
          done: (error: null, value: unknown) => void,
        ) => done(null, response),
      );

    const session = {
      prepareContinuation: unary({
        previewId: 'prev-1',
        expiresUnixMs: '1765000600000',
        reason: 'CONTINUATION_REASON_CROSS_PROVIDER',
        sourceSegmentId: '1',
        historyVersion: 'hv-1',
        purifiedContentSha256: 'sha-1',
        includedTurnCount: 4,
        cutoffTurnId: 'turn-4',
        cutoffSeq: '20',
        targetRecipient: {
          displayLabel: 'Anthropic · 工作账号',
          providerLabel: 'Anthropic',
          accountAlias: '工作账号',
          recipientFingerprint: 'fp-target',
        },
        targetBudget: {
          known: true,
          contextWindowTokens: '200000',
          availableInputTokens: '180000',
          estimatedFullTokens: '8000',
          estimatedDraftTokens: '120',
          fitsFullTranscript: true,
          overflowTokens: '0',
        },
        fullTranscriptAvailable: true,
        summaryAvailable: true,
        summaryRecipient: {
          displayLabel: 'OpenAI · 摘要账号',
          providerLabel: 'OpenAI',
          accountAlias: '摘要账号',
          recipientFingerprint: 'fp-summary',
        },
      }),
      readContinuationPreview: unary({
        records: [
          {
            turnNumber: 1,
            messageId: 'm1',
            role: 'MESSAGE_ROLE_USER',
            authorLabel: '用户',
            purifiedText: '你好',
          },
        ],
        nextCursor: 'cur-2',
        hasMore: true,
      }),
      commitContinuation: unary({
        operation: {
          sessionId: 'sess-1',
          operationId: 'op-1',
          sourceSegmentId: '1',
          targetSegmentId: '2',
          mode: 'CONTINUATION_MODE_FULL_TRANSCRIPT',
          phase: 'CONTINUATION_PHASE_COMMITTED',
          targetTurnId: 'turn-5',
        },
      }),
      getContinuation: unary({
        operation: {
          sessionId: 'sess-1',
          operationId: 'op-1',
          phase: 'CONTINUATION_PHASE_RECONCILE_REQUIRED',
        },
      }),
      cancelContinuation: unary({
        phase: 'CONTINUATION_PHASE_CANCELLED',
        released: true,
      }),
      sendSessionCommand: unary({
        status: 'COMMAND_ACK_STATUS_ACCEPTED',
        seq: '21',
        turnId: 'turn-5',
      }),
      getSessionSnapshot: unary({
        session: {
          sessionId: 'sess-1',
          activeSegmentId: '2',
          segmentCount: 2,
          pendingContinuationId: '',
          continuationState: 'CONTINUATION_PHASE_UNSPECIFIED',
        },
        messages: [
          {
            messageId: 'm1',
            sessionId: 'sess-1',
            turnId: 'turn-1',
            role: 'MESSAGE_ROLE_USER',
            seq: '1',
            segmentId: '1',
            segmentProviderId: 'codex',
            segmentHarnessKind: 'HARNESS_KIND_CODEX',
          },
        ],
        continuationMarkers: [
          {
            operationId: 'op-1',
            firstTurnId: 'turn-5',
            markerSeq: '21',
            sourceSegmentId: '1',
            targetSegmentId: '2',
            sourceProviderId: 'codex',
            targetProviderId: 'pi',
          },
        ],
        activeContinuation: null,
      }),
      listSessionMessages: unary({
        messages: [
          {
            messageId: 'm0',
            sessionId: 'sess-1',
            turnId: 'turn-0',
            role: 'MESSAGE_ROLE_USER',
            seq: '1',
            segmentId: '1',
            segmentProviderId: 'codex',
          },
        ],
        hasMore: false,
        oldestSeq: '1',
        continuationMarkers: [{ operationId: 'op-0', firstTurnId: 'turn-1', markerSeq: '1' }],
      }),
    };

    const pool = {
      require: vi.fn(() => ({
        session,
        buildMetadata: () => ({}),
        buildCallOptions: (timeout?: number) => ({ timeout }),
      })),
    };
    const service = new SessionRpcService(pool as unknown as GrpcClientPool);

    const prep = await service.prepareContinuation({
      sessionId: 'sess-1',
      expectedSegmentId: '1',
      target: {
        providerId: 'pi',
        harnessKind: 'HARNESS_KIND_PI',
        modelProvider: 'anthropic',
        modelId: 'claude-sonnet-4',
      },
      draftVersion: 3,
      draftCharCount: 42,
    });
    expect(prep.previewId).toBe('prev-1');
    expect(prep.historyAttachments).toEqual([]);
    expect(session.prepareContinuation.mock.calls[0]?.[0]).toMatchObject({
      sessionId: 'sess-1',
      expectedSegmentId: '1',
      draftVersion: '3',
    });

    const preview = await service.readContinuationPreview({ previewId: 'prev-1' });
    expect(preview.records).toHaveLength(1);
    expect(preview.records[0]?.toolSummaries).toEqual([]);
    expect(preview.records[0]?.omittedAttachments).toEqual([]);
    expect(preview.hasMore).toBe(true);

    const commitRes = await service.commitContinuation({
      sessionId: 'sess-1',
      previewId: 'prev-1',
      operationId: 'op-1',
      mode: 'CONTINUATION_MODE_FULL_TRANSCRIPT',
      confirmedHistoryVersion: 'hv-1',
      confirmedPurifiedContentSha256: 'sha-1',
      confirmedTargetRecipientFingerprint: 'fp-target',
      draftVersion: 3,
      prompt: '继续补测试',
      attachments: [
        {
          name: 'shot.png',
          mimeType: 'image/png',
          kind: 'ATTACHMENT_KIND_IMAGE',
          data: new Uint8Array([1, 2, 3]),
        },
      ],
    });
    expect(commitRes.operation?.phase).toBe('CONTINUATION_PHASE_COMMITTED');
    const commitArg = session.commitContinuation.mock.calls[0]?.[0] as {
      attachments?: Array<{ data?: unknown }>;
    };
    expect(Buffer.isBuffer(commitArg.attachments?.[0]?.data)).toBe(true);

    const got = await service.getContinuation({ sessionId: 'sess-1', operationId: 'op-1' });
    expect(got.operation?.phase).toBe('CONTINUATION_PHASE_RECONCILE_REQUIRED');

    const cancelled = await service.cancelContinuation({
      sessionId: 'sess-1',
      operationId: 'op-1',
      abandonReconcile: true,
    });
    expect(cancelled.released).toBe(true);
    expect(session.cancelContinuation.mock.calls[0]?.[0]).toMatchObject({
      abandonReconcile: true,
    });

    await service.sendSessionCommand({
      sessionId: 'sess-1',
      expectedSegmentId: '2',
      submitTurn: { prompt: 'hello' },
    });
    expect(session.sendSessionCommand.mock.calls[0]?.[0]).toMatchObject({
      sessionId: 'sess-1',
      expectedSegmentId: '2',
    });

    const snap = await service.getSessionSnapshot('sess-1');
    expect(snap.session?.activeSegmentId).toBe('2');
    expect(snap.continuationMarkers).toHaveLength(1);
    expect(snap.messages[0]?.segmentProviderId).toBe('codex');

    const page = await service.listSessionMessages('sess-1', '10', 20);
    expect(page.continuationMarkers).toHaveLength(1);
    expect(page.messages[0]?.segmentId).toBe('1');
  });

  it('流式转发 GenerateContinuationSummary 进度/最终帧并支持幂等取消', () => {
    const fakeStream = Object.assign(new EventEmitter(), {
      cancel: vi.fn(),
    });
    const session = {
      generateContinuationSummary: vi.fn(() => fakeStream),
    };
    const pool = {
      require: vi.fn(() => ({
        session,
        buildMetadata: () => ({}),
        buildCallOptions: () => ({}),
      })),
    };
    const service = new SessionRpcService(pool as unknown as GrpcClientPool);
    const received: unknown[] = [];

    const handle = service.generateContinuationSummaryStream(
      {
        previewId: 'prev-1',
        summaryRequestId: 'sum-req-1',
        confirmedSummaryRecipientFingerprint: 'fp-summary',
      },
      (env) => received.push(env),
    );

    fakeStream.emit('data', {
      summaryRequestId: 'sum-req-1',
      completedChunks: 1,
      totalChunks: 2,
      stageLabel: '正在总结第 1/2 批…',
    });
    fakeStream.emit('data', {
      summaryRequestId: 'sum-req-1',
      completedChunks: 2,
      totalChunks: 2,
      done: true,
      finalSummaryText: '## 当前目标\n完成接续测试',
      estimatedSummaryTokens: '320',
      fitsTargetBudget: true,
    });
    fakeStream.emit('end');

    expect(received).toHaveLength(3);
    expect(received[0]).toMatchObject({
      frame: { completedChunks: 1, totalChunks: 2, stageLabel: '正在总结第 1/2 批…' },
    });
    expect(received[1]).toMatchObject({
      frame: {
        done: true,
        finalSummaryText: '## 当前目标\n完成接续测试',
        fitsTargetBudget: true,
      },
    });
    expect(received[2]).toEqual({ done: true });

    // 结束后再次取消保持幂等，不再派发额外帧
    handle.cancel();
    expect(received).toHaveLength(3);
    expect(fakeStream.cancel).not.toHaveBeenCalled();

    // 运行中取消会发送 CANCELLED 信封并调用底层 stream.cancel()
    const stream2 = Object.assign(new EventEmitter(), { cancel: vi.fn() });
    session.generateContinuationSummary.mockReturnValueOnce(stream2);
    const received2: unknown[] = [];
    const handle2 = service.generateContinuationSummaryStream(
      { previewId: 'prev-2', summaryRequestId: 'sum-req-2' },
      (env) => received2.push(env),
    );
    handle2.cancel();
    handle2.cancel();
    expect(stream2.cancel).toHaveBeenCalledTimes(1);
    expect(received2).toEqual([
      { done: true, error: 'cancelled by client', errorCode: 'CANCELLED' },
    ]);
  });
});
