import fs from 'node:fs';
import path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import { afterEach, describe, expect, it } from 'vitest';
import { GrpcClientPool } from '../../../src/main/rpc/client-pool';
import { loadVerdorCorePackage } from '../../../src/main/rpc/proto-loader';
import { SessionRpcService } from '../../../src/main/rpc/services/session.service';
import {
  createBaseChannelOptions,
  DEFAULT_GRPC_CHANNEL_OPTIONS,
  DEFAULT_GRPC_MAX_MESSAGE_BYTES,
  dialUdsTransport,
} from '../../../src/main/transport';
import { useSessionStore } from '@/stores/session.store';

describe('main/transport 64 MiB gRPC limits & streamError propagation', () => {
  const tempDirs: string[] = [];
  const servers: grpc.Server[] = [];

  afterEach(async () => {
    useSessionStore.getState().reset();
    for (const server of servers.splice(0)) {
      await new Promise<void>((resolve) => {
        server.tryShutdown(() => resolve());
      });
    }
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('configures 64 MiB max receive and send message length in DEFAULT_GRPC_CHANNEL_OPTIONS and dialUdsTransport', () => {
    expect(DEFAULT_GRPC_MAX_MESSAGE_BYTES).toBe(64 * 1024 * 1024);
    expect(DEFAULT_GRPC_CHANNEL_OPTIONS['grpc.max_receive_message_length']).toBe(
      64 * 1024 * 1024,
    );
    expect(DEFAULT_GRPC_CHANNEL_OPTIONS['grpc.max_send_message_length']).toBe(
      64 * 1024 * 1024,
    );

    const opts = createBaseChannelOptions({ 'grpc.ssl_target_name_override': 'localhost' });
    expect(opts['grpc.max_receive_message_length']).toBe(64 * 1024 * 1024);
    expect(opts['grpc.max_send_message_length']).toBe(64 * 1024 * 1024);
    expect(opts['grpc.ssl_target_name_override']).toBe('localhost');

    const uds = dialUdsTransport('/tmp/verdor-test-limit.sock');
    expect(uds.channelOptions['grpc.max_receive_message_length']).toBe(64 * 1024 * 1024);
    expect(uds.channelOptions['grpc.max_send_message_length']).toBe(64 * 1024 * 1024);
  });

  it('receives >4 MiB GetSessionSnapshot response via GrpcClientPool without RESOURCE_EXHAUSTED', async () => {
    const tmpDir = fs.mkdtempSync('/tmp/zd-grpc-64m-');
    tempDirs.push(tmpDir);
    const sockPath = path.join(tmpDir, 's.sock');
    const protoRoot = path.resolve(__dirname, '../../../proto');
    const pkg = loadVerdorCorePackage(protoRoot);

    const largeText = 'a'.repeat(5 * 1024 * 1024); // 5 MiB，超过 @grpc/grpc-js 默认 4 MiB 上限
    const server = new grpc.Server({
      'grpc.max_receive_message_length': 64 * 1024 * 1024,
      'grpc.max_send_message_length': 64 * 1024 * 1024,
    });
    servers.push(server);

    server.addService(pkg.verdor.core.v1.SessionService.service, {
      GetSessionSnapshot: (
        call: grpc.ServerUnaryCall<{ sessionId: string }, unknown>,
        callback: grpc.sendUnaryData<unknown>,
      ) => {
        callback(null, {
          session: { sessionId: call.request.sessionId, title: 'Large Context' },
          latestSeq: '10',
          messages: [
            {
              messageId: 'msg-1',
              sessionId: call.request.sessionId,
              turnId: 'turn-1',
              role: 'MESSAGE_ROLE_ASSISTANT',
              seq: '10',
              createdUnixMs: String(Date.now()),
              blocks: [{ block: 'text', text: { text: largeText } }],
            },
          ],
          pendingApprovals: [],
          recentEvents: [],
          hasMoreMessages: true,
          oldestMessageSeq: '10',
        });
      },
      ListSessionMessages: (
        call: grpc.ServerUnaryCall<{ sessionId: string; beforeSeq: string; limit: number }, unknown>,
        callback: grpc.sendUnaryData<unknown>,
      ) => {
        callback(null, {
          messages: [
            {
              messageId: 'msg-older-1',
              sessionId: call.request.sessionId,
              turnId: 'turn-0',
              role: 'MESSAGE_ROLE_USER',
              seq: '5',
              createdUnixMs: String(Date.now() - 1000),
              blocks: [{ block: 'text', text: { text: `before=${call.request.beforeSeq}` } }],
            },
          ],
          hasMore: false,
          oldestSeq: '5',
        });
      },
    });

    await new Promise<void>((resolve, reject) => {
      server.bindAsync(
        `unix://${sockPath}`,
        grpc.ServerCredentials.createInsecure(),
        (err) => {
          if (err) reject(err);
          else resolve();
        },
      );
    });

    const pool = new GrpcClientPool({ clientId: 'test-client', protoRootDir: protoRoot });
    await pool.connect({ kind: 'uds', socketPath: sockPath });
    try {
      const svc = new SessionRpcService(pool);
      const snapshot = await svc.getSessionSnapshot('sess-large-5m', 200);
      expect(snapshot.messages).toHaveLength(1);
      expect(snapshot.messages[0]?.blocks[0]?.text?.text.length).toBe(5 * 1024 * 1024);
      expect(snapshot.hasMoreMessages).toBe(true);
      expect(snapshot.oldestMessageSeq).toBe('10');

      const olderPage = await svc.listSessionMessages('sess-large-5m', snapshot.oldestMessageSeq, 20);
      expect(olderPage.hasMore).toBe(false);
      expect(olderPage.oldestSeq).toBe('5');
      expect(olderPage.messages[0]?.blocks[0]?.text?.text).toBe('before=10');
    } finally {
      await pool.disconnectAll();
    }
  });

  it('updates view.lastError only for matching active session on handleStreamError', () => {
    useSessionStore.setState({ activeSessionId: 'sess-active' });

    useSessionStore.getState().handleStreamError({
      stream: 'session',
      key: 'sess-other',
      error: 'ignored error',
    });
    expect(useSessionStore.getState().view.lastError).toBeNull();

    useSessionStore.getState().handleStreamError({
      stream: 'session',
      key: 'sess-active',
      error: 'StreamGap snapshot recovery failed: [gRPC RESOURCE_EXHAUSTED] ...',
    });
    expect(useSessionStore.getState().view.lastError).toBe(
      'StreamGap snapshot recovery failed: [gRPC RESOURCE_EXHAUSTED] ...',
    );
  });
});
