import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionServerFrame__Output } from '@shared/types/index';
import {
  hydrateDraftFromServer,
  readDraft,
  registerDraftNodePoolProbe,
  rescheduleUnsavedDraftsForNode,
  resetComposerDraftStoreForTests,
  resetDraftNode,
  sessionDraftKey,
  setActiveDraftNodeKey,
  updateDraft,
  updateDraftSessionPayload,
  welcomeDraftKey,
} from '@/features/composer/composerDraft';
import { setVerdorClientForTests } from '@/platform';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

function makeBaseSummary(sessionId: string) {
  return {
    sessionId,
    title: 'Test',
    providerId: 'bamboo',
    harnessKind: 'HARNESS_KIND_BAMBOO',
    modelProvider: 'openai',
    modelId: 'gpt-5',
    workspaceRoot: '/tmp/ws',
    effectiveCwd: '/tmp/ws',
    worktreePath: '',
    projectId: '',
    parentSessionId: '',
    turnStatus: 'TURN_STATUS_RUNNING' as const,
    latestSeq: '1',
    lastReadSeq: '1',
    createdUnixMs: '1000',
    updatedUnixMs: '1000',
    pinned: false,
    archivedUnixMs: '',
    undoCount: 0,
    redoCount: 0,
    waitingForDecision: false,
    foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE' as const,
    tags: [],
    mountedRepos: [],
    configOptions: [],
  };
}

describe('BUG 0198 / 0200: 50Hz approval identity, multi-device readSeq throttle/prune & composerDraft isolation', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useUiStore.getState().reset();
    useSessionStore.getState().reset();
    useConnectionStore.getState().reset();
    resetComposerDraftStoreForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetComposerDraftStoreForTests();
    useUiStore.getState().reset();
    useSessionStore.getState().reset();
    useConnectionStore.getState().reset();
  });

  it('keeps pendingApprovalIdsBySession & pendingApprovalBySession referentially identical across 50Hz textDelta frames', () => {
    const summary = makeBaseSummary('sess-50hz');
    const pendingApproval = {
      approvalId: 'appr-stable-1',
      sessionId: 'sess-50hz',
      turnId: 'turn-1',
      toolCallId: 'tc-1',
      toolName: 'exec',
      inputJson: '{}',
      reason: 'confirm',
      supportsRewrite: false,
      createdUnixMs: '1000',
      originSessionId: '',
      syncProjectIds: [],
      expandsParentScope: false,
    };

    useSessionStore.setState((prev) => ({
      activeSessionId: 'sess-50hz',
      activeSessionKey: { nodeId: 'default', sessionId: 'sess-50hz' },
      sessions: [summary as never],
      view: {
        ...prev.view,
        session: summary as never,
        turnStatus: 'TURN_STATUS_RUNNING',
        latestSeq: '1',
        pendingApprovals: [pendingApproval as never],
      },
      pendingApprovalIdsBySession: { 'sess-50hz': ['appr-stable-1'] },
      pendingApprovalBySession: { 'sess-50hz': 1 },
    }));

    const initialIdsRef = useSessionStore.getState().pendingApprovalIdsBySession;
    const initialCountsRef = useSessionStore.getState().pendingApprovalBySession;

    for (let i = 2; i <= 21; i += 1) {
      const frame = {
        sessionId: 'sess-50hz',
        seq: String(i),
        timestampUnixMs: String(1000 + i * 20),
        turnId: 'turn-1',
        event: 'textDelta',
        textDelta: { delta: `chunk-${i}` },
      } as unknown as SessionServerFrame__Output;
      useSessionStore.getState().enqueueSessionFrame(frame);
      useSessionStore.getState().flushPendingFrames();
      expect(useSessionStore.getState().pendingApprovalIdsBySession).toBe(initialIdsRef);
      expect(useSessionStore.getState().pendingApprovalBySession).toBe(initialCountsRef);
    }

    // 当真正到达一条新审批时，引用应正确更新且计数递增。
    const newApprovalFrame = {
      sessionId: 'sess-50hz',
      seq: '22',
      timestampUnixMs: '2000',
      turnId: 'turn-1',
      event: 'approvalRequested',
      approvalRequested: {
        approval: {
          ...pendingApproval,
          approvalId: 'appr-new-2',
        },
      },
    } as unknown as SessionServerFrame__Output;
    useSessionStore.getState().enqueueSessionFrame(newApprovalFrame);
    useSessionStore.getState().flushPendingFrames();
    expect(useSessionStore.getState().pendingApprovalIdsBySession).not.toBe(initialIdsRef);
    expect(useSessionStore.getState().pendingApprovalBySession['sess-50hz']).toBe(2);
  });

  it('throttles multi-device markSessionRead with node routing and isolates pruneSessionReadSeq per nodeId', async () => {
    const updatePreferences = vi.fn().mockResolvedValue(undefined);
    const updateMetaByNode: Record<string, ReturnType<typeof vi.fn>> = {
      'node-a': vi.fn().mockResolvedValue(undefined),
      'node-b': vi.fn().mockResolvedValue(undefined),
    };

    setVerdorClientForTests({
      updatePreferences,
      updateSessionMetadata: vi.fn().mockResolvedValue(undefined),
      forNode: (nodeId: string) => ({
        updatePreferences,
        updateSessionMetadata:
          updateMetaByNode[nodeId] ?? vi.fn().mockResolvedValue(undefined),
      }),
    } as never);

    useConnectionStore.setState({
      devices: [
        { nodeId: 'node-a', status: 'connected' },
        { nodeId: 'node-b', status: 'connected' },
      ] as never,
      focusedNodeId: 'node-a',
      activeNodeId: 'node-a',
    });

    const ui = useUiStore.getState();
    ui.markSessionRead('sess-a1', 5, 'node-a');
    ui.markSessionRead('sess-a1', 12, 'node-a');
    ui.markSessionRead('sess-b1', 9, 'node-b');

    // 1000ms 节流窗口内内存态立即更新，但不产生高频 RPC 写盘风暴。
    expect(useUiStore.getState().sessionReadSeq['node-a::sess-a1']).toBe(12);
    expect(useUiStore.getState().sessionReadSeq['node-b::sess-b1']).toBe(9);
    expect(updatePreferences).not.toHaveBeenCalled();
    expect(updateMetaByNode['node-a']).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1000);
    expect(updatePreferences).toHaveBeenCalledTimes(1);
    expect(updateMetaByNode['node-a']).toHaveBeenCalledWith({
      sessionId: 'sess-a1',
      lastReadSeq: 12,
    });
    expect(updateMetaByNode['node-b']).toHaveBeenCalledWith({
      sessionId: 'sess-b1',
      lastReadSeq: 9,
    });

    // immediate: true 立即冲刷不等待 1000ms。
    updatePreferences.mockClear();
    updateMetaByNode['node-a']!.mockClear();
    useUiStore.getState().markSessionRead('sess-a1', 18, 'node-a', { immediate: true });
    expect(updatePreferences).toHaveBeenCalledTimes(1);
    expect(updateMetaByNode['node-a']).toHaveBeenCalledWith({
      sessionId: 'sess-a1',
      lastReadSeq: 18,
    });

    // pruneSessionReadSeq 必须严格按 nodeId 隔离裁剪：清理 node-a 失效会话，绝不误删 node-b（在线或离线）与遗留键。
    useUiStore.setState((prev) => ({
      sessionReadSeq: {
        ...prev.sessionReadSeq,
        'node-a::sess-deleted': 7,
        'node-offline::sess-keep': 33,
        'legacy-unscoped': 4,
      },
    }));
    useUiStore.getState().pruneSessionReadSeq(new Set(['sess-a1']), 'node-a');
    const afterPrune = useUiStore.getState().sessionReadSeq;
    expect(afterPrune['node-a::sess-a1']).toBe(18);
    expect(afterPrune['node-a::sess-deleted']).toBeUndefined();
    expect(afterPrune['node-b::sess-b1']).toBe(9);
    expect(afterPrune['node-offline::sess-keep']).toBe(33);
    expect(afterPrune['legacy-unscoped']).toBe(4);
  });

  it('composerDraft: resetDraftNode frees clean hydrated drafts while strictly preserving unsaved dirty drafts (BUG 0174) and reschedules on reconnect', async () => {
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const upsertByNode: Record<string, ReturnType<typeof vi.fn>> = {
      'node-a': vi.fn().mockResolvedValue(undefined),
      'node-b': vi.fn().mockResolvedValue(undefined),
    };
    setVerdorClientForTests({
      upsertComposerDraft: vi.fn().mockResolvedValue(undefined),
      forNode: (nid: string) => ({
        upsertComposerDraft: upsertByNode[nid] ?? vi.fn().mockResolvedValue(undefined),
      }),
    } as never);

    let nodeAOnline = true;
    registerDraftNodePoolProbe((nid) => (nid === 'node-a' ? nodeAOnline : true));
    setActiveDraftNodeKey('node-a');

    const keyAClean = sessionDraftKey('node-a', 's-a-clean');
    const keyADirty = sessionDraftKey('node-a', 's-a-dirty');
    const keyB = sessionDraftKey('node-b', 's-b');
    hydrateDraftFromServer(keyAClean, { markup: 'Hydrated clean on A', attachments: [] } as never);
    updateDraft(keyADirty, {
      markup: 'Unsaved prompt on A',
      files: [{ id: 'f1', kind: 'image', name: 'a.png', sizeLabel: '1 KB', previewUrl: 'blob:a-preview' }],
    });
    updateDraft(keyB, {
      markup: 'Draft on B',
      files: [{ id: 'f2', kind: 'image', name: 'b.png', sizeLabel: '1 KB', previewUrl: 'blob:b-preview' }],
    });

    // 切换活跃节点绝不清空旧节点草稿与 Blob URL（保护多设备并发池）。
    setActiveDraftNodeKey('node-b');
    expect(readDraft(keyAClean).markup).toBe('Hydrated clean on A');
    expect(readDraft(keyADirty).markup).toBe('Unsaved prompt on A');
    expect(revokeSpy).not.toHaveBeenCalledWith('blob:a-preview');

    // node-a 离线触发 resetDraftNode('node-a')：仅释放已落库干净草稿，严格保留未落盘脏草稿与图片 Blob URL，完整保留 node-b。
    nodeAOnline = false;
    resetDraftNode('node-a');
    expect(readDraft(keyAClean).markup).toBe('');
    expect(readDraft(keyADirty).markup).toBe('Unsaved prompt on A');
    expect(revokeSpy).not.toHaveBeenCalledWith('blob:a-preview');
    expect(readDraft(keyB).markup).toBe('Draft on B');
    expect(revokeSpy).not.toHaveBeenCalledWith('blob:b-preview');

    // node-a 重连恢复在线：rescheduleUnsavedDraftsForNode 自动重新触发防抖写盘。
    nodeAOnline = true;
    expect(rescheduleUnsavedDraftsForNode('node-a')).toBe(1);
    await vi.advanceTimersByTimeAsync(400);
    expect(upsertByNode['node-a']).toHaveBeenCalledWith(
      expect.objectContaining({
        draftKey: 'session:s-a-dirty',
        markup: 'Unsaved prompt on A',
      }),
    );

    // LRU 上限 24：保护 welcome 草稿与含 BUG 0174 quotes/reviewComments 的未落盘脏改，仅淘汰最老的已同步服务端草稿。
    const welcomeKey = welcomeDraftKey('node-b');
    hydrateDraftFromServer(welcomeKey, { markup: 'Welcome persistent draft', attachments: [] } as never);

    const dirtyReviewKey = sessionDraftKey('node-b', 's-dirty-review');
    updateDraftSessionPayload(dirtyReviewKey, {
      reviewComments: [
        {
          id: 'rev-1',
          sessionId: 's-dirty-review',
          workspaceRoot: '/tmp/ws',
          filePath: 'src/a.ts',
          staged: false,
          startLine: 1,
          endLine: 3,
          comment: 'Fix race condition',
        } as never,
      ],
    });

    for (let i = 0; i < 30; i += 1) {
      hydrateDraftFromServer(sessionDraftKey('node-b', `hydrated-${i}`), {
        markup: `server-${i}`,
        attachments: [],
      } as never);
    }

    expect(readDraft(welcomeKey).markup).toBe('Welcome persistent draft');
    expect(readDraft(dirtyReviewKey).reviewComments).toHaveLength(1);
    expect(readDraft(sessionDraftKey('node-b', 'hydrated-0')).markup).toBe('');
    expect(readDraft(sessionDraftKey('node-b', 'hydrated-29')).markup).toBe('server-29');
  });
});
