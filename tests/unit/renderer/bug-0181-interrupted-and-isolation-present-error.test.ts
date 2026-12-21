import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  deserializeStructuredIpcError,
  extractStructuredErrorInfo,
  serializeStructuredIpcError,
  type GetSessionSnapshotResponse__Output,
} from '@shared/types/index';
import { buildNotificationFromNotice } from '@shared/notifications-policy';
import { hydrateSessionSnapshot } from '@/entities/timeline/snapshot';
import { isUndeliveredFailedTurn } from '@/features/approval/askQuestion';
import { presentError } from '@/lib/presentError';

describe('BUG 0181：服务中断码、隔离冲突 IPC 穿透与崩溃恢复时间线完整度', () => {
  it('将裸及带前缀的 daemon_restarted_interrupted / daemon_shutdown_interrupted 映射为自然中文提示', () => {
    for (const [raw, expectedMsg, expectedDetail] of [
      [
        'daemon_restarted_interrupted',
        '上次回复因服务重启而中断，请重新发送或继续对话',
        'INTERRUPTED · daemon_restarted_interrupted',
      ],
      [
        '[gRPC FAILED_PRECONDITION] daemon_restarted_interrupted',
        '上次回复因服务重启而中断，请重新发送或继续对话',
        'INTERRUPTED · daemon_restarted_interrupted',
      ],
      [
        'daemon_shutdown_interrupted',
        '上次回复因服务关闭而中断，请重新发送或继续对话',
        'INTERRUPTED · daemon_shutdown_interrupted',
      ],
    ] as const) {
      const out = presentError(raw);
      expect(out.message).toBe(expectedMsg);
      expect(out.message).not.toContain('daemon_');
      expect(out.detail).toBe(expectedDetail);
    }
  });

  it('结构化 HARNESS_ISOLATION_PROFILE_CONFLICT 经 Electron IPC 序列化/反序列化后全链路穿透至 presentError', () => {
    const mainErr = Object.assign(
      new Error('[gRPC FAILED_PRECONDITION] isolation profile path conflict'),
      {
        grpcCode: 9,
        errorReason: 'HARNESS_ISOLATION_PROFILE_CONFLICT',
        errorDomain: 'verdor.daemon',
      },
    );
    // 模拟 Electron ipcMain.handle 仅传输 Error.message 跨进程克隆
    const serialized = serializeStructuredIpcError(mainErr);
    const clonedAcrossIpc = new Error(serialized.message);
    const restored = deserializeStructuredIpcError(clonedAcrossIpc);

    expect(extractStructuredErrorInfo(serialized.message)?.reason).toBe(
      'HARNESS_ISOLATION_PROFILE_CONFLICT',
    );
    expect(presentError(restored).message).toBe(
      '引擎隔离目录存在冲突文件，请检查本机配置目录或重启服务后重试',
    );
    expect(presentError(restored).detail).toContain('HARNESS_ISOLATION_PROFILE_CONFLICT');
    // 纯字符串信封也可直接命中
    expect(presentError(serialized.message).message).toBe(
      '引擎隔离目录存在冲突文件，请检查本机配置目录或重启服务后重试',
    );
  });

  it('系统通知策略不透传裸 daemon_restarted_interrupted / daemon_shutdown_interrupted 代号', () => {
    const decision = buildNotificationFromNotice(
      {
        noticeId: '1',
        timestampUnixMs: '1700000000000',
        payload: 'sessionChanged',
        sessionChanged: {
          sessionId: 'sess-1',
          action: 'turn_settled',
          title: '测试会话',
          turnStatus: 'TURN_STATUS_FAILED',
          latestSeq: '10',
          errorSummary: 'daemon_restarted_interrupted',
        },
      } as never,
      {
        prefs: DEFAULT_NOTIFICATION_PREFERENCES,
        isLocked: false,
        nodeId: 'local',
      },
    );
    expect(decision?.body).toBe('上次回复因服务重启而中断，点击查看并重试');
    expect(decision?.body).not.toContain('daemon_restarted_interrupted');
  });

  it('强杀重启后仅有 user 入库的失败轮可从 recentEvents 还原崩溃前已落盘的工具调用与半截正文，不误报消息未送达', () => {
    const snapshot = {
      session: {
        sessionId: 'sess-crash',
        title: '崩溃恢复',
        workspaceRoot: '/tmp/ws',
        harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
        providerId: 'antigravity',
        turnStatus: 'TURN_STATUS_FAILED',
        activeTurnId: '',
        latestSeq: '15',
      },
      latestSeq: '15',
      messages: [
        {
          messageId: 'msg-u1',
          sessionId: 'sess-crash',
          turnId: 'turn-crash',
          seq: '11',
          role: 'MESSAGE_ROLE_USER',
          blocks: [{ block: 'text', text: { text: '请修改代码' } }],
          createdUnixMs: '1700000000100',
        },
      ],
      recentEvents: [
        {
          sessionId: 'sess-crash',
          seq: '11',
          turnId: 'turn-crash',
          timestampUnixMs: '1700000000100',
          event: 'userTurnCommitted',
          userTurnCommitted: { messageId: 'msg-u1', prompt: '请修改代码' },
        },
        {
          sessionId: 'sess-crash',
          seq: '12',
          turnId: 'turn-crash',
          timestampUnixMs: '1700000000200',
          event: 'toolCallStarted',
          toolCallStarted: { toolCallId: 'tc-1', toolName: 'edit_file', inputJson: '{}' },
        },
        {
          sessionId: 'sess-crash',
          seq: '13',
          turnId: 'turn-crash',
          timestampUnixMs: '1700000000300',
          event: 'toolCallCompleted',
          toolCallCompleted: { toolCallId: 'tc-1', output: 'ok', isError: false },
        },
        {
          sessionId: 'sess-crash',
          seq: '14',
          turnId: 'turn-crash',
          timestampUnixMs: '1700000000400',
          event: 'textDelta',
          textDelta: { delta: '已经完成文件编辑，正在验证' },
        },
        {
          sessionId: 'sess-crash',
          seq: '15',
          turnId: 'turn-crash',
          timestampUnixMs: '1700000000500',
          event: 'turnSettled',
          turnSettled: {
            status: 'TURN_STATUS_FAILED',
            errorMessage: 'daemon_restarted_interrupted',
            undoCount: 0,
          },
        },
      ],
      pendingApprovals: [],
    } as unknown as GetSessionSnapshotResponse__Output;

    const hydrated = hydrateSessionSnapshot(snapshot);
    expect(hydrated.activeTurn).toBeNull();
    expect(hydrated.committedTurns).toHaveLength(1);
    const turn = hydrated.committedTurns[0]!;
    expect(turn.status).toBe('failed');
    expect(turn.errorMessage).toBe('daemon_restarted_interrupted');
    expect(turn.items.some((i) => i.kind === 'tool_call' && i.toolCallId === 'tc-1')).toBe(true);
    expect(
      turn.items.some((i) => i.kind === 'assistant' && i.text.includes('已经完成文件编辑')),
    ).toBe(true);
    expect(isUndeliveredFailedTurn(turn)).toBe(false);
  });
});
