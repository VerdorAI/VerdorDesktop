import { afterEach, describe, expect, it, vi } from 'vitest';
import { applySessionFrame } from '@/entities/timeline/reducer';
import { createEmptySessionViewState } from '@/entities/timeline/types';
import { setVerdorClientForTests } from '@/platform/runtime';
import { normalizeSessionServerFrame } from '@/platform/web/streams';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

const originalSession = useSessionStore.getState();
const originalUi = useUiStore.getState();

afterEach(() => {
  useSessionStore.setState(originalSession);
  useUiStore.setState(originalUi);
  vi.restoreAllMocks();
});

describe('BUG 0107 · 审批双状态收敛与确定态响应处理', () => {
  it('resolveApproval 收到 ALREADY_RESOLVED 时即使无流事件也立即移除本地待审批并记录执行态', async () => {
    const sendSessionCommand = vi.fn().mockResolvedValue({
      status: 'COMMAND_ACK_STATUS_ALREADY_RESOLVED',
      seq: '10',
      turnId: 'turn-1',
      message: 'approval already resolved',
      resolvedByClientId: 'mobile-1',
      clearedSteering: [],
      clearedFollowUp: [],
      operationId: 'op-1',
      deliveryId: '',
      disposition: 'DELIVERY_DISPOSITION_UNSPECIFIED',
      operationState: 'COMMAND_OPERATION_STATE_RUNNING',
      stateRevision: '2',
      clientCmdId: 'cmd-1',
      approvalExecution: {
        approvalId: 'apr-1',
        operationId: 'op-1',
        state: 'APPROVAL_EXECUTION_STATE_RUNNING',
        failureReason: '',
        revision: '2',
        updatedUnixMs: '100',
        toolCallId: 'tc-1',
        toolName: 'plugin__demo',
      },
    });
    setVerdorClientForTests({ sendSessionCommand } as never);

    const view = {
      ...createEmptySessionViewState(),
      pendingApprovals: [
        {
          approvalId: 'apr-1',
          sessionId: 'sess-1',
          turnId: 'turn-1',
          toolCallId: 'tc-1',
          toolName: 'plugin__demo',
          inputSummary: '{}',
          supportsRewrite: false,
          createdUnixMs: '1',
          originSessionId: 'sess-1',
          originSessionTitle: '',
          expandsParentScope: false,
          interactionKind: '',
          options: [],
          placeholder: '',
          prefill: '',
          schemaJson: '',
          externalUrl: '',
          elicitationId: '',
          timeoutSec: 0,
        } as never,
      ],
    };
    useSessionStore.setState({
      activeSessionId: 'sess-1',
      view,
      pendingApprovalBySession: { 'sess-1': 1 },
      pendingApprovalIdsBySession: { 'sess-1': ['apr-1'] },
    });

    const res = await originalSession.resolveApproval('apr-1', 'APPROVAL_DECISION_KIND_ALLOW');
    expect(res?.status).toBe('COMMAND_ACK_STATUS_ALREADY_RESOLVED');
    const after = useSessionStore.getState();
    expect(after.view.pendingApprovals).toHaveLength(0);
    expect(after.pendingApprovalBySession['sess-1']).toBe(0);
    expect(after.view.approvalExecutions?.['apr-1']?.state).toBe(
      'APPROVAL_EXECUTION_STATE_RUNNING',
    );
  });

  it('resolveApproval 收到 COMMAND_ACK_STATUS_REJECTED 时统一抛出错误而非静默吞错', async () => {
    const sendSessionCommand = vi.fn().mockResolvedValue({
      status: 'COMMAND_ACK_STATUS_REJECTED',
      message: '审批归属校验失败',
      clearedSteering: [],
      clearedFollowUp: [],
    });
    setVerdorClientForTests({ sendSessionCommand } as never);
    useSessionStore.setState({ activeSessionId: 'sess-1' });

    await expect(
      originalSession.resolveApproval('apr-2', 'APPROVAL_DECISION_KIND_ALLOW'),
    ).rejects.toThrow('审批归属校验失败');
  });

  it('approvalExecutionChanged 帧按 revision 单调更新执行态并在 FAILED 时弹出错误 Toast', () => {
    const initial = createEmptySessionViewState();
    const frameRunning = normalizeSessionServerFrame({
      session_id: 'sess-1',
      seq: '5',
      approval_execution_changed: {
        execution: {
          approval_id: 'apr-3',
          operation_id: 'op-3',
          state: 'APPROVAL_EXECUTION_STATE_RUNNING',
          revision: '2',
          updated_unix_ms: '200',
        },
      },
    });
    const frameFailed = normalizeSessionServerFrame({
      session_id: 'sess-1',
      seq: '6',
      approval_execution_changed: {
        execution: {
          approval_id: 'apr-3',
          operation_id: 'op-3',
          state: 'APPROVAL_EXECUTION_STATE_FAILED',
          failure_reason: 'worktree add conflict',
          revision: '3',
          updated_unix_ms: '300',
        },
      },
    });
    const staleFrame = normalizeSessionServerFrame({
      session_id: 'sess-1',
      seq: '7',
      approval_execution_changed: {
        execution: {
          approval_id: 'apr-3',
          operation_id: 'op-3',
          state: 'APPROVAL_EXECUTION_STATE_PENDING',
          revision: '1',
          updated_unix_ms: '100',
        },
      },
    });

    const afterRunning = applySessionFrame(initial, frameRunning);
    expect(afterRunning.approvalExecutions?.['apr-3']?.state).toBe(
      'APPROVAL_EXECUTION_STATE_RUNNING',
    );
    const afterFailed = applySessionFrame(afterRunning, frameFailed);
    expect(afterFailed.approvalExecutions?.['apr-3']?.state).toBe(
      'APPROVAL_EXECUTION_STATE_FAILED',
    );
    expect(afterFailed.approvalExecutions?.['apr-3']?.failureReason).toBe('worktree add conflict');
    // 低 revision 帧不得覆盖高 revision 权威状态
    const afterStale = applySessionFrame(afterFailed, staleFrame);
    expect(afterStale.approvalExecutions?.['apr-3']?.state).toBe(
      'APPROVAL_EXECUTION_STATE_FAILED',
    );

    const pushToast = vi.fn();
    useUiStore.setState({ pushToast });
    useSessionStore.setState({ activeSessionId: 'sess-1', view: initial });
    originalSession.applyBatchedFrames([frameFailed]);
    expect(pushToast).toHaveBeenCalledWith(
      expect.stringContaining('worktree add conflict'),
      'error',
    );
  });
});
