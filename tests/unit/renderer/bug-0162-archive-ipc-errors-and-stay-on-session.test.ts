import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorDesktopApi } from '@shared/contracts/desktop-api';
import {
  deserializeStructuredIpcError,
  extractStructuredErrorInfo,
  extractStructuredErrorReason,
  serializeStructuredIpcError,
  type ErrorWithStructuredInfo,
} from '@shared/types/index';
import { createArchiveActions } from '@/features/archive/ArchiveProvider';
import { presentError } from '@/lib/presentError';
import { createElectronAdapter } from '@/platform/electron-adapter';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useArchiveStore } from '@/stores/archive.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';

const origArchive = useArchiveStore.getState();
const origSession = useSessionStore.getState();
const origUi = useUiStore.getState();
const origConn = useConnectionStore.getState();

afterEach(() => {
  setVerdorClientForTests(null);
  useArchiveStore.setState(origArchive);
  useSessionStore.setState(origSession);
  useUiStore.setState(origUi);
  useConnectionStore.setState(origConn);
});

describe('BUG 0162: Electron IPC ErrorInfo round-trip, actionable archive copy & no premature session exit', () => {
  it('preserves grpcCode, errorReason, errorDomain & safe metadata across simulated Electron IPC + contextBridge', async () => {
    const raw = Object.assign(new Error('[gRPC FAILED_PRECONDITION] cannot snapshot switchboard'), {
      grpcCode: 9,
      errorReason: 'ARCHIVE_SNAPSHOT_NESTED_REPO',
      errorDomain: 'verdor.core.v1',
      errorMetadata: {
        mount_alias: 'switchboard',
        relative_path: 'reports/.miaoda-app_17hz9dyp0ub/',
        token: 'should-be-dropped',
        password: 'secret',
      },
    }) as ErrorWithStructuredInfo;

    const encoded = serializeStructuredIpcError(raw);
    // 模拟 Electron ipcMain -> ipcRenderer -> contextBridge：剥离所有自定义属性，仅保留 message 并追加远程调用前缀。
    const electronStripped = new Error(
      `Error invoking remote method 'verdor:session:archive': Error: ${encoded.message}`,
    );

    const decoded = deserializeStructuredIpcError(electronStripped) as ErrorWithStructuredInfo;
    expect(decoded.message).not.toContain('[[verdor-err:');
    expect(decoded.grpcCode).toBe(9);
    expect(decoded.errorDomain).toBe('verdor.core.v1');
    expect(extractStructuredErrorReason(decoded)).toBe('ARCHIVE_SNAPSHOT_NESTED_REPO');
    expect(extractStructuredErrorInfo(decoded)).toEqual({
      reason: 'ARCHIVE_SNAPSHOT_NESTED_REPO',
      domain: 'verdor.core.v1',
      metadata: {
        mount_alias: 'switchboard',
        relative_path: 'reports/.miaoda-app_17hz9dyp0ub/',
      },
    });

    // 通过 createElectronAdapter.archiveSession 验证渲染层真实入口也会解码还原。
    const client = createElectronAdapter({
      archiveSession: vi.fn(async () => {
        throw electronStripped;
      }),
    } as unknown as VerdorDesktopApi);
    let caught: unknown;
    try {
      await client.archiveSession({ sessionId: 'sess-1' });
    } catch (err) {
      caught = err;
    }
    expect(extractStructuredErrorReason(caught)).toBe('ARCHIVE_SNAPSHOT_NESTED_REPO');
    expect(presentError(caught)).toEqual({
      message: '保存工作区快照失败：「switchboard」中存在无法备份的嵌套 Git 仓库（reports/.miaoda-app_17hz9dyp0ub/），请移出或忽略后重试',
      detail: 'gRPC FAILED_PRECONDITION · ARCHIVE_SNAPSHOT_NESTED_REPO',
      reason: 'ARCHIVE_SNAPSHOT_NESTED_REPO',
    });
  });

  it.each([
    ['SESSION_HAS_PENDING_DELIVERIES', undefined, '待发送内容'],
    ['ARCHIVE_SNAPSHOT_PATCH_TOO_LARGE', { mount_alias: 'daemon' }, '「daemon」'],
    ['ARCHIVE_SNAPSHOT_TIMEOUT', { mount_alias: 'desktop' }, '超时'],
    ['ARCHIVE_SNAPSHOT_MISSING_DIR', { mount_alias: 'mobile' }, '找不到「mobile」'],
    ['ARCHIVE_SKIPPED_FILES_BLOCK_RECLAIM', { mount_alias: 'switchboard' }, '已保留工作树'],
    ['ARCHIVE_PARENT_REQUIRED', undefined, '主对话'],
    ['ARCHIVE_TURN_STOP_TIMEOUT', undefined, '保留为活跃对话'],
  ])('maps %s to actionable Chinese copy via presentError', (reason, metadata, needle) => {
    const err = Object.assign(new Error('[gRPC FAILED_PRECONDITION] raw english text'), {
      grpcCode: 9,
      errorReason: reason,
      errorDomain: 'verdor.core.v1',
      ...(metadata ? { errorMetadata: metadata } : {}),
    });
    const presented = presentError(err);
    expect(presented.message).toContain(needle);
    expect(presented.message).not.toContain('当前状态不允许此操作');
    expect(presented.detail).toContain(reason);
  });

  it('keeps active session intact on archive RPC failure and shows concrete error toast', async () => {
    const ipcErr = new Error(
      `Error invoking remote method 'verdor:session:archive': Error: ${
        serializeStructuredIpcError(
          Object.assign(new Error('[gRPC FAILED_PRECONDITION] session has pending deliveries'), {
            grpcCode: 9,
            errorReason: 'SESSION_HAS_PENDING_DELIVERIES',
            errorDomain: 'verdor.core.v1',
          }),
        ).message
      }`,
    );
    const client = createElectronAdapter({
      archiveSession: vi.fn(async () => {
        throw ipcErr;
      }),
    } as unknown as VerdorDesktopApi);
    setVerdorClientForTests(client);

    const openNewSessionDraft = vi.fn();
    const pushToast = vi.fn(() => 'toast-1');
    const onExitActiveSession = vi.fn();
    useConnectionStore.setState({ activeNodeId: 'node-1' });
    useSessionStore.setState({ activeSessionId: 'sess-active', openNewSessionDraft });
    useArchiveStore.setState({
      ...origArchive,
      supported: true,
      archivingSessionIds: {},
    });
    useUiStore.setState({ pushToast });

    const actions = createArchiveActions('node-1', vi.fn(), vi.fn(), onExitActiveSession);
    await actions.archive([
      makeSessionSummary({ sessionId: 'sess-active', title: 'TECH', turnStatus: 'TURN_STATUS_UNSPECIFIED' }),
    ]);

    expect(openNewSessionDraft).not.toHaveBeenCalled();
    expect(onExitActiveSession).not.toHaveBeenCalled();
    expect(useArchiveStore.getState().archivingSessionIds['sess-active']).toBeUndefined();
    expect(pushToast).toHaveBeenCalledWith(
      '当前对话或子对话仍有待发送内容，或正在唤醒中，请处理完后再归档',
      'error',
    );
  });
});
