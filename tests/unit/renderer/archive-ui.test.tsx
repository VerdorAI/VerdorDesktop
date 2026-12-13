import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluateHarnessCapabilities } from '@/entities/harness/capabilities';
import { createArchiveActions } from '@/features/archive/ArchiveProvider';
import { ArchiveSnapshotBanner } from '@/features/archive/ArchiveSnapshotBanner';
import { useComposerSubmit } from '@/features/composer/useComposerSubmit';
import { useArchiveStore } from '@/stores/archive.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';

const original = [useSessionStore.getState(), useArchiveStore.getState(), useUiStore.getState()] as const;
afterEach(() => {
  useSessionStore.setState(original[0]);
  useArchiveStore.setState(original[1]);
  useUiStore.setState(original[2]);
});

function setup() {
  const ask = vi.fn<Parameters<typeof createArchiveActions>[1]>();
  const archive = vi.fn(async () => {});
  const unarchive = vi.fn(async () => {});
  const reclaim = vi.fn(async () => {});
  const undo = vi.fn();
  const pushToast = vi.fn(() => 'toast');
  useArchiveStore.setState({ supported: true, archive, unarchive, reclaim });
  useUiStore.setState({ pushToast });
  const actions = createArchiveActions(null, ask, undo);
  return { actions, ask, archive, unarchive, reclaim, undo, pushToast };
}

const idle = makeSessionSummary({ sessionId: 'idle', turnStatus: 'TURN_STATUS_UNSPECIFIED', pinned: false });
const missing = { ...idle, archivedUnixMs: '1234', archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_RECLAIMED' as const };

describe('W3 归档交互', () => {
  it('空闲无确认，撤销要求原位恢复', async () => {
    const { actions, archive, undo, ask, unarchive } = setup();
    await actions.archive([idle]);
    expect(archive).toHaveBeenCalledWith('idle', false);
    expect(undo).toHaveBeenCalledWith(idle);
    await actions.restore(idle);
    expect(unarchive).toHaveBeenCalledWith('idle', 'ARCHIVE_RECOVERY_MODE_KEEP_EXISTING');
    expect(ask).not.toHaveBeenCalled();
  });

  it('子对话待审批需明确确认，取消不强制', async () => {
    const { actions, ask, archive } = setup();
    useSessionStore.setState({ subSessionsByParentId: { idle: [{ ...idle, sessionId: 'child' }] }, pendingApprovalBySession: { child: 1 } });
    await actions.archive([idle]);
    expect(archive).not.toHaveBeenCalled();
    ask.mockResolvedValueOnce('force');
    await actions.archive([idle]);
    expect(archive).toHaveBeenCalledWith('idle', true);
  });

  it('批量跳过置顶与运行中项，逐项统计失败且不弹确认', async () => {
    const { actions, archive, ask, pushToast } = setup();
    archive.mockRejectedValueOnce(new Error('disk full'));
    await actions.archive([idle, { ...idle, sessionId: 'pin', pinned: true },
      { ...idle, sessionId: 'run', turnStatus: 'TURN_STATUS_RUNNING' }, { ...idle, sessionId: 'ok' }], true);
    expect(archive).toHaveBeenCalledTimes(2);
    expect(ask).not.toHaveBeenCalled();
    expect(pushToast).toHaveBeenCalledWith('已归档 1 · 跳过置顶 1 · 需处理 1 · 失败 1');
  });

  it.each([0, 1, 2])('缺树选择 %i 只执行一次显式恢复', async (index) => {
    const { actions, ask, unarchive } = setup();
    useSessionStore.setState({ activeSessionId: 'idle', selectSession: vi.fn(async () => original[0].view) });
    ask.mockImplementation(async ({ choices }) => choices[index][0]);
    expect(await actions.restore(missing, true)).toBe(true);
    expect(unarchive).toHaveBeenCalledTimes(1);
    expect(unarchive).toHaveBeenCalledWith('idle', [
      'ARCHIVE_RECOVERY_MODE_RECREATE_ON_MAIN_WITH_SNAPSHOT',
      'ARCHIVE_RECOVERY_MODE_ATTACH_MAIN_BRANCH_DIRECTLY',
      'ARCHIVE_RECOVERY_MODE_RESTORE_EXACT_SNAPSHOT_WORKTREE',
    ][index]);
  });

  it('发送前恢复取消时原草稿与附件保持不变', async () => {
    const setDraft = vi.fn();
    const clear = vi.fn();
    useArchiveStore.setState({ items: [missing] });
    let submit!: ReturnType<typeof useComposerSubmit>['handleSubmit'];
    function Harness() {
      submit = useComposerSubmit({ effectiveSessionId: 'idle', draftMarkup: '继续', effectiveWorkspaceRoot: '/repo',
        effectiveHarnessKind: 'HARNESS_KIND_BAMBOO', capabilitySummary: evaluateHarnessCapabilities(null),
        isTurnRunning: false, closePopovers: vi.fn(), setDraftWithSync: setDraft, onClearExternalFiles: clear }).handleSubmit;
      return null;
    }
    renderToStaticMarkup(<Harness />);
    expect(await submit()).toBe('skipped');
    expect(setDraft).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
  });

  it('释放必须另行确认，未宣告 W4 时不显示入口', async () => {
    const { actions, ask, reclaim } = setup();
    const html = renderToStaticMarkup(<ArchiveSnapshotBanner session={idle} />);
    expect(html).toContain('恢复对话');
    expect(html).not.toContain('释放工作树空间');
    await actions.reclaim(idle);
    expect(reclaim).not.toHaveBeenCalled();
    ask.mockResolvedValueOnce('release');
    await actions.reclaim(idle);
    expect(reclaim).toHaveBeenCalledWith('idle');
  });
});
