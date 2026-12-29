/**
 * `[Test]` 验证会话标题在侧栏与顶栏的实时同步刷新，以及 `BlurSwapText` 双层高斯模糊替换配置。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  normalizeSessionSummary,
  type NoticeFrame__Output,
  type SessionSummary__Output,
} from '@shared/types/index';
import {
  BlurSwapText,
  buildBlurSwapMotionConfig,
} from '@/components/ui/blur-swap-text';
import {
  resetVerdorClientForTests,
  setVerdorClientForTests,
} from '@/platform/runtime';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

function makeSession(overrides: Partial<SessionSummary__Output> = {}): SessionSummary__Output {
  return normalizeSessionSummary({
    sessionId: 'sess-sync-1',
    title: '帮我审查一个内容',
    workspaceRoot: '/tmp/demo',
    effectiveCwd: '/tmp/demo',
    harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
    providerId: 'antigravity',
    turnStatus: 'TURN_STATUS_RUNNING',
    activeTurnId: 'turn-1',
    latestSeq: '3',
    lastReadSeq: '3',
    createdUnixMs: '1766000000000',
    updatedUnixMs: '1766000001000',
    ...overrides,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  resetVerdorClientForTests();
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
});

describe('会话标题同步刷新与高斯模糊替换', () => {
  it('收到 sessionChanged(updated) 通知与 refreshSessions 后，侧栏 sessions 与顶栏 view.session 同帧同步且不重建时间线', async () => {
    const initial = makeSession({ title: '帮我审查一个内容' });
    const renamed = makeSession({
      title: '审查内容配置说明',
      updatedUnixMs: '1766000005000',
    });
    const refreshed = makeSession({
      title: '最终确认标题',
      pinned: true,
      updatedUnixMs: '1766000008000',
    });

    const listSessions = vi.fn().mockResolvedValueOnce([renamed]).mockResolvedValueOnce([refreshed]);
    setVerdorClientForTests({
      listSessions,
    } as unknown as Parameters<typeof setVerdorClientForTests>[0]);

    const committedTurnsRef = useSessionStore.getState().committedTurns;
    useSessionStore.setState((prev) => ({
      ...prev,
      sessions: [initial],
      activeSessionId: initial.sessionId,
      view: {
        ...prev.view,
        session: initial,
      },
    }));

    const notice: NoticeFrame__Output = {
      noticeId: '1',
      timestampUnixMs: '1766000005000',
      payload: 'sessionChanged',
      sessionChanged: {
        sessionId: initial.sessionId,
        action: 'updated',
        title: '审查内容配置说明',
        turnStatus: 'TURN_STATUS_RUNNING',
        latestSeq: '3',
        spawnedBySessionId: '',
        previewSummary: '',
        errorSummary: '',
        waitingForDecision: false,
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
        editDiff: null,
      },
    };

    // 1. 通知到达瞬间即同帧同步侧栏与顶栏标题，无需等待 listSessions 返回。
    useSessionStore.getState().handleNotice(notice);
    expect(useSessionStore.getState().sessions[0]?.title).toBe('审查内容配置说明');
    expect(useSessionStore.getState().view.session?.title).toBe('审查内容配置说明');
    expect(useSessionStore.getState().committedTurns).toBe(committedTurnsRef);

    // 2. 即使仅通过 refreshSessions 拉取更新，view.session 元数据也保持同步且不破坏时间线引用。
    await useSessionStore.getState().refreshSessions();
    await useSessionStore.getState().refreshSessions();
    expect(useSessionStore.getState().sessions[0]?.title).toBe('最终确认标题');
    expect(useSessionStore.getState().view.session?.title).toBe('最终确认标题');
    expect(useSessionStore.getState().view.session?.pinned).toBe(true);
    expect(useSessionStore.getState().committedTurns).toBe(committedTurnsRef);
  });

  it('BlurSwapText(crossfade) 首帧不渲染旧叠层，并按 full/reduced/off 三档生成合规高斯模糊替换配置', () => {
    const html = renderToStaticMarkup(
      <BlurSwapText text="审查内容配置说明" crossfade dataSlot="title-bar-session-title" />,
    );
    expect(html).toContain('data-slot="title-bar-session-title"');
    expect(html).toContain('审查内容配置说明');
    expect(html).not.toContain('data-slot="blur-swap-outgoing"');

    const full = buildBlurSwapMotionConfig('full', true);
    expect(full).not.toBeNull();
    expect(full?.incomingKeyframes[0]?.filter).toBe('blur(3.5px)');
    expect(full?.incomingKeyframes[1]?.filter).toBe('none');
    expect(full?.outgoingKeyframes[0]?.filter).toBe('blur(0px)');
    expect(full?.outgoingKeyframes[1]?.filter).toBe('blur(3.5px)');
    expect(full?.incomingDurationMs).toBeLessThanOrEqual(300);
    expect(full?.outgoingDurationMs).toBeLessThanOrEqual(300);

    const reduced = buildBlurSwapMotionConfig('reduced', true);
    expect(reduced?.incomingKeyframes[0]?.filter).toBeUndefined();
    expect(reduced?.outgoingKeyframes[1]?.filter).toBeUndefined();
    expect(reduced?.incomingDurationMs).toBeLessThanOrEqual(120);

    expect(buildBlurSwapMotionConfig('off', true)).toBeNull();
  });
});
