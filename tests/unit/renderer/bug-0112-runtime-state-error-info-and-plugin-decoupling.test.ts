import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  decodeGrpcStatusErrorInfo,
  extractStructuredErrorReason,
  parseConnectJsonErrorInfo,
} from '@shared/types/index';
import { applySessionFrame, createEmptySessionViewState } from '@/entities/timeline/index';
import { invokeConnectUnary } from '@/platform/web/rpc';
import { setVerdorClientForTests } from '@/platform/runtime';
import { usePluginStore } from '@/stores/plugin.store';

function encodeVarint(value: number): number[] {
  const out: number[] = [];
  let v = value >>> 0;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return out;
}

function encodeStringField(fieldNumber: number, text: string): number[] {
  const bytes = new TextEncoder().encode(text);
  return [...encodeVarint((fieldNumber << 3) | 2), ...encodeVarint(bytes.length), ...bytes];
}

function encodeBytesField(fieldNumber: number, payload: number[]): number[] {
  return [...encodeVarint((fieldNumber << 3) | 2), ...encodeVarint(payload.length), ...payload];
}

describe('BUG 0112: structured ErrorInfo, monotonic SessionRuntimeState & decoupled plugin writes', () => {
  afterEach(() => {
    setVerdorClientForTests(null);
    usePluginStore.getState().reset();
  });

  it('decodes google.rpc.ErrorInfo from gRPC binary status details', () => {
    const errorInfoBytes = [
      ...encodeStringField(1, 'SESSION_RUNNING'),
      ...encodeStringField(2, 'verdor.core.v1'),
    ];
    const anyBytes = [
      ...encodeStringField(1, 'type.googleapis.com/google.rpc.ErrorInfo'),
      ...encodeBytesField(2, errorInfoBytes),
    ];
    const statusBytes = new Uint8Array([
      ...encodeVarint((1 << 3) | 0),
      ...encodeVarint(9),
      ...encodeStringField(2, 'turn already running'),
      ...encodeBytesField(3, anyBytes),
    ]);

    const decoded = decodeGrpcStatusErrorInfo(statusBytes);
    expect(decoded).toEqual({
      reason: 'SESSION_RUNNING',
      domain: 'verdor.core.v1',
    });
  });

  it('parses structured ErrorInfo from Connect-Web JSON error details and attaches errorReason', async () => {
    const jsonBody = JSON.stringify({
      code: 'failed_precondition',
      message: 'worktree dirty',
      details: [
        {
          type: 'google.rpc.ErrorInfo',
          debug: {
            reason: 'WORKTREE_DIRTY',
            domain: 'verdor.core.v1',
          },
        },
      ],
    });
    expect(parseConnectJsonErrorInfo(jsonBody)).toEqual({
      reason: 'WORKTREE_DIRTY',
      domain: 'verdor.core.v1',
    });

    const fakeFetch = vi.fn(async () => new Response(jsonBody, { status: 400 }));
    let caught: unknown = null;
    try {
      await invokeConnectUnary(
        { baseUrl: 'https://daemon.test', bearerToken: null, fetchImpl: fakeFetch as unknown as typeof fetch },
        'verdor.core.v1.SessionService',
        'SendSessionCommand',
        {},
      );
    } catch (err) {
      caught = err;
    }
    expect(extractStructuredErrorReason(caught)).toBe('WORKTREE_DIRTY');
  });

  it('reduces SessionRuntimeState monotonically by revision', () => {
    const base = createEmptySessionViewState();
    const s1 = applySessionFrame(base, {
      sessionId: 's-1',
      seq: '10',
      timestampUnixMs: '1000',
      turnId: 't-1',
      event: 'runtimeStateChanged',
      runtimeStateChanged: {
        runtimeState: {
          revision: '5',
          activeTurnId: 't-1',
          turnStatus: 'TURN_STATUS_RUNNING',
          waitingForDecision: true,
          waitingDecisionTurnId: 't-1',
          harnessState: 'HARNESS_RUNTIME_STATE_ACTIVE',
          modeSwitchPending: false,
          workspaceSyncPending: false,
          interruptPending: false,
          queue: null,
          approvalExecutions: [],
        },
      },
    } as never);
    expect(s1.runtimeState?.revision).toBe('5');
    expect(s1.runtimeState?.waitingForDecision).toBe(true);

    // 乱序旧修订号（revision 3 < 5）严禁覆盖最新权威状态
    const s2 = applySessionFrame(s1, {
      sessionId: 's-1',
      seq: '11',
      timestampUnixMs: '1001',
      turnId: 't-1',
      event: 'runtimeStateChanged',
      runtimeStateChanged: {
        runtimeState: {
          revision: '3',
          activeTurnId: '',
          turnStatus: 'TURN_STATUS_IDLE',
          waitingForDecision: false,
          waitingDecisionTurnId: '',
          harnessState: 'HARNESS_RUNTIME_STATE_DORMANT',
          modeSwitchPending: false,
          workspaceSyncPending: false,
          interruptPending: false,
          queue: null,
          approvalExecutions: [],
        },
      },
    } as never);
    expect(s2.runtimeState?.revision).toBe('5');
    expect(s2.runtimeState?.waitingForDecision).toBe(true);
  });

  it('plugin.store returns write ACK immediately even when background refreshPlugins fails', async () => {
    const fakeClient = {
      installExternalPlugin: vi.fn(async () => ({ plugin: { pluginId: 'p-1' } })),
      listPlugins: vi.fn(async () => {
        throw new Error('list temporarily unavailable');
      }),
    } as unknown as VerdorClient;
    setVerdorClientForTests(fakeClient);

    const res = await usePluginStore.getState().installExternalPlugin({ source: 'local', path: '/tmp/p' } as never);
    expect(res).toEqual({ plugin: { pluginId: 'p-1' } });
  });
});
