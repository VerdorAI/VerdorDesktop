import { describe, expect, it, vi } from 'vitest';
import { SessionRpcService } from '../../../src/main/rpc/services/session.service';
import type { GrpcClientPool } from '../../../src/main/rpc/client-pool';
import { SESSION_RIGHT_SIDE_SCHEMA_VERSION } from '../../../src/shared/types/right-side';

describe('SessionRpcService right-side state RPCs', () => {
  it('归一化 Get/Upsert/DeleteSessionRightSideState 并在 GetSessionSnapshot 中透传 rightSideState', async () => {
    const unary = (response: unknown) =>
      vi.fn(
        (
          _req: unknown,
          _metadata: unknown,
          _options: unknown,
          done: (error: null, value: unknown) => void,
        ) => done(null, response),
      );

    const rawProtoState = {
      sessionId: 'sess-rs-1',
      schemaVersion: 1,
      revision: '7',
      stateJson: '{"right_open":true}',
      updatedByClientId: 'desktop-abc',
      updatedUnixMs: '1760000000123',
    };

    const session = {
      getSessionRightSideState: unary({ state: rawProtoState }),
      upsertSessionRightSideState: unary({
        state: { ...rawProtoState, revision: '8' },
        conflict: false,
      }),
      deleteSessionRightSideState: unary({}),
      getSessionSnapshot: unary({
        session: null,
        latestSeq: '12',
        messages: [],
        pendingApprovals: [],
        recentEvents: [],
        hasMoreMessages: false,
        oldestMessageSeq: '0',
        externalSubagents: [],
        availableCommands: [],
        recap: null,
        deliveryQueue: null,
        continuationMarkers: [],
        activeContinuation: null,
        approvalExecutions: [],
        runtimeState: null,
        composerDraft: null,
        rightSideState: rawProtoState,
      }),
    };

    const pool = {
      getClientId: () => 'desktop-default',
      require: vi.fn(() => ({
        session,
        buildMetadata: () => ({}),
        buildCallOptions: () => ({}),
      })),
    };

    const service = new SessionRpcService(pool as unknown as GrpcClientPool);

    const fetched = await service.getSessionRightSideState('sess-rs-1');
    expect(fetched).toEqual({
      sessionId: 'sess-rs-1',
      schemaVersion: 1,
      revision: 7,
      stateJson: '{"right_open":true}',
      updatedByClientId: 'desktop-abc',
      updatedUnixMs: 1760000000123,
    });

    const upserted = await service.upsertSessionRightSideState({
      sessionId: 'sess-rs-1',
      expectedRevision: 7,
      stateJson: '{"right_open":false}',
    });
    expect(session.upsertSessionRightSideState.mock.calls[0]?.[0]).toEqual({
      sessionId: 'sess-rs-1',
      schemaVersion: SESSION_RIGHT_SIDE_SCHEMA_VERSION,
      expectedRevision: '7',
      stateJson: '{"right_open":false}',
      clientId: 'desktop-default',
    });
    expect(upserted).toEqual({
      state: {
        sessionId: 'sess-rs-1',
        schemaVersion: 1,
        revision: 8,
        stateJson: '{"right_open":true}',
        updatedByClientId: 'desktop-abc',
        updatedUnixMs: 1760000000123,
      },
      conflict: false,
    });

    await service.deleteSessionRightSideState('sess-rs-1');
    expect(session.deleteSessionRightSideState.mock.calls[0]?.[0]).toEqual({
      sessionId: 'sess-rs-1',
    });

    const snapshot = await service.getSessionSnapshot('sess-rs-1');
    expect(snapshot.rightSideState).toEqual(rawProtoState);
  });
});
