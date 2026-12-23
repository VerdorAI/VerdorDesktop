import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { domAnimation, LazyMotion } from 'motion/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TimelineTurn } from '@/entities/timeline/index';
import { applySessionFrame, createEmptySessionViewState } from '@/entities/timeline/index';
import { FlowTimelineBlockView } from '@/features/chat-timeline/FlowTimelineBlockView';
import { TimelineErrorCard } from '@/features/chat-timeline/TimelineErrorCard';
import { flattenTurnToBlocks } from '@/features/chat-timeline/timelineBlocks';
import { resolveTimelineErrorPresentation } from '@/features/chat-timeline/timelineErrorState';
import {
  clearRendererLogBuffer,
  getRendererLogSnapshot,
} from '@/lib/rendererLogBuffer';
import { useSessionStore } from '@/stores/session.store';

function makeTurn(overrides: Partial<TimelineTurn>): TimelineTurn {
  return {
    turnId: 'turn-err-1',
    status: 'failed',
    startedUnixMs: 1700000000000,
    settledUnixMs: 1700000005000,
    items: [
      {
        id: 'u-1',
        kind: 'user',
        turnId: 'turn-err-1',
        text: '请帮我排查刚才断连的原因',
        timestampUnixMs: 1700000000000,
      },
    ],
    ...overrides,
  };
}

describe('TimelineErrorCard dashed recap-style layout & recovery actions', () => {
  it('renders dashed frame, friendly L2 copy, collapsible L3 details, and direct retry / resync / fill / rollback buttons', () => {
    const html = renderToStaticMarkup(
      <LazyMotion features={domAnimation}>
        <TimelineErrorCard
          dataSlot="timeline-error-notice"
          title="对话连接已中断"
          errorAction="连接或同步失败"
          errorMessage="14 UNAVAILABLE: transport is closing"
          icon="disconnect"
          onRetryDirect={vi.fn(() => true)}
          onResync={vi.fn()}
          onFillComposer={vi.fn()}
          onRollback={vi.fn()}
          onDismiss={vi.fn()}
        />
      </LazyMotion>,
    );

    expect(html).toContain('data-slot="timeline-error-notice"');
    expect(html).toContain('data-presentation="timeline-error-dashed"');
    expect(html).toContain('data-slot="timeline-error-dashed-frame"');
    expect(html).toContain('border-dashed');
    expect(html).toContain('对话连接已中断');
    expect(html).toContain('暂时无法连接节点');
    // 底层错误细节收纳在可折叠 L3 详情区（默认收起）
    expect(html).toContain('data-slot="timeline-error-details-toggle"');
    expect(html).toContain('data-expanded="false"');
    expect(html).toContain('gRPC UNAVAILABLE');
    expect(html).toContain('直接重试');
    expect(html).toContain('重新同步');
    expect(html).toContain('填入输入框编辑');
    expect(html).toContain('撤回此条');
  });
});

describe('flattenTurnToBlocks unexpected abort & failed turn recovery surfacing', () => {
  const flattenOpts = {
    mode: 'all' as const,
    recentCount: 10,
    expandedSegments: new Set<string>(),
    expandedToolGroups: new Set<string>(),
    isActiveTurn: false,
  };

  it('emits turn_failed_notice for failed turns and unexpected non-user aborted turns', () => {
    const failedBlocks = flattenTurnToBlocks(
      makeTurn({
        turnId: 'turn-failed-1',
        status: 'failed',
        errorMessage: 'upstream connection reset',
      }),
      flattenOpts,
    );
    const failedNotice = failedBlocks.find((b) => b.kind === 'turn_failed_notice');
    expect(failedNotice).toBeDefined();
    expect(failedNotice?.kind === 'turn_failed_notice' && failedNotice.interrupted).toBeFalsy();

    const unexpectedAbortBlocks = flattenTurnToBlocks(
      makeTurn({
        turnId: 'turn-abort-unexpected',
        status: 'aborted',
        items: [
          {
            id: 'u-2',
            kind: 'user',
            turnId: 'turn-abort-unexpected',
            text: '继续执行任务',
            timestampUnixMs: 1700000000000,
          },
          {
            id: 'sys-2',
            kind: 'system',
            turnId: 'turn-abort-unexpected',
            text: '轮次已中断 (daemon_restarted_interrupted)',
            timestampUnixMs: 1700000002000,
          },
        ],
      }),
      flattenOpts,
    );
    const abortNotice = unexpectedAbortBlocks.find((b) => b.kind === 'turn_failed_notice');
    expect(abortNotice).toBeDefined();
    if (abortNotice?.kind === 'turn_failed_notice') {
      expect(abortNotice.interrupted).toBe(true);
      expect(abortNotice.errorMessage).toBe('daemon_restarted_interrupted');
    }
    // 同一轮内已被 turn_failed_notice 承载的重复中断 system_notice 不再重复渲染
    expect(unexpectedAbortBlocks.some((b) => b.kind === 'system_notice')).toBe(false);
  });

  it('does not emit turn_failed_notice for manual user-requested aborts', () => {
    const manualAbortBlocks = flattenTurnToBlocks(
      makeTurn({
        turnId: 'turn-abort-manual',
        status: 'aborted',
        items: [
          {
            id: 'u-3',
            kind: 'user',
            turnId: 'turn-abort-manual',
            text: '停止一下',
            timestampUnixMs: 1700000000000,
          },
          {
            id: 'sys-3',
            kind: 'system',
            turnId: 'turn-abort-manual',
            text: '轮次已中断 (user_requested)',
            timestampUnixMs: 1700000002000,
          },
        ],
      }),
      flattenOpts,
    );
    expect(manualAbortBlocks.some((b) => b.kind === 'turn_failed_notice')).toBe(false);
    expect(manualAbortBlocks.some((b) => b.kind === 'system_notice')).toBe(true);
  });
});

describe('timeline single core error deduplication & on-demand expansion', () => {
  const flattenOpts = {
    mode: 'all' as const,
    recentCount: 10,
    expandedSegments: new Set<string>(),
    expandedToolGroups: new Set<string>(),
    isActiveTurn: false,
  };

  it('suppresses duplicate bottom error card when turnSettled writes the same failure to both turn and view.lastError', () => {
    const oauthErr =
      'OAuth refresh failed for google-ai-ultra: Your Google AI Ultra plan sign-in is no longer valid.';
    let view = createEmptySessionViewState();
    view = applySessionFrame(view, {
      sessionId: 'sess-dedup-1',
      seq: '1',
      turnId: 'turn-oauth-fail',
      timestampUnixMs: '1700000000000',
      event: 'userTurnCommitted',
      userTurnCommitted: {
        messageId: 'u-oauth',
        clientCmdId: 'cmd-oauth',
        clientId: 'desktop',
        prompt: '测试',
        mentions: [],
        sourceDeliveryIds: [],
        attachments: [],
        requestedModel: null,
      },
    });
    view = applySessionFrame(view, {
      sessionId: 'sess-dedup-1',
      seq: '2',
      turnId: 'turn-oauth-fail',
      timestampUnixMs: '1700000001000',
      event: 'turnSettled',
      turnSettled: {
        status: 'TURN_STATUS_FAILED',
        errorMessage: oauthErr,
        errorReason: '',
        errorMetadata: {},
        undoCount: 0,
        turnUsage: null,
        contextWindow: null,
      },
    });

    expect(view.lastError).toBe(oauthErr);
    expect(view.lastErrorSource).toBe('turn_settled');
    expect(view.lastErrorTurnId).toBe('turn-oauth-fail');

    const blocks = view.committedTurns.flatMap((turn) => flattenTurnToBlocks(turn, flattenOpts));
    const presentation = resolveTimelineErrorPresentation({
      committedBlocks: blocks,
      lastCommittedTurnId: view.committedTurns.at(-1)?.turnId ?? null,
      hasActiveTurn: Boolean(view.activeTurn),
      lastError: view.lastError,
      lastErrorReason: view.lastErrorReason,
      lastErrorSource: view.lastErrorSource,
      lastErrorTurnId: view.lastErrorTurnId,
    });

    expect(presentation.showBottomErrorCard).toBe(false);
    expect(presentation.primaryFailedBlockKey).toBe('turn-failed:turn-oauth-fail');
    expect(presentation.absorbedFailedBlockKey).toBeNull();
  });

  it('overrides primary display with a newer distinct stream error and folds earlier failure on demand', () => {
    const failedTurn = makeTurn({
      turnId: 'turn-fail-a',
      status: 'failed',
      errorMessage: 'OAuth refresh failed for google-ai-ultra',
    });
    const blocks = flattenTurnToBlocks(failedTurn, flattenOpts);
    const presentation = resolveTimelineErrorPresentation({
      committedBlocks: blocks,
      lastCommittedTurnId: failedTurn.turnId,
      hasActiveTurn: false,
      lastError: '14 UNAVAILABLE: stream closed unexpectedly',
      lastErrorReason: null,
      lastErrorSource: 'stream',
      lastErrorTurnId: null,
    });

    expect(presentation.showBottomErrorCard).toBe(true);
    expect(presentation.primaryFailedBlockKey).toBeNull();
    expect(presentation.absorbedFailedBlockKey).toBe('turn-failed:turn-fail-a');
    expect(presentation.bottomSecondaryErrors).toHaveLength(1);
    expect(presentation.bottomSecondaryErrors[0]?.errorMessage).toBe(
      'OAuth refresh failed for google-ai-ultra',
    );

    const html = renderToStaticMarkup(
      <LazyMotion features={domAnimation}>
        <TimelineErrorCard
          dataSlot="timeline-error-notice"
          title="对话连接已中断"
          errorMessage="14 UNAVAILABLE: stream closed unexpectedly"
          secondaryErrors={presentation.bottomSecondaryErrors}
          onDismiss={vi.fn()}
        />
      </LazyMotion>,
    );
    expect(html).toContain('data-slot="timeline-error-secondary-toggle"');
    expect(html).toContain('另有 1 条较早异常');
    expect(html).toContain('data-slot="timeline-error-secondary-collapse"');
    expect(html).toContain('data-expanded="false"');
    expect(html).toContain('OAuth refresh failed for google-ai-ultra');
  });

  it('keeps only the latest failed turn expanded and collapses older failed turns to compact on-demand rows', () => {
    const olderFailed = makeTurn({
      turnId: 'turn-fail-1',
      status: 'failed',
      errorMessage: 'first error',
    });
    const latestFailed = makeTurn({
      turnId: 'turn-fail-2',
      status: 'failed',
      errorMessage: 'second error',
    });
    const blocks = [
      ...flattenTurnToBlocks(olderFailed, flattenOpts),
      ...flattenTurnToBlocks(latestFailed, flattenOpts),
    ];
    const presentation = resolveTimelineErrorPresentation({
      committedBlocks: blocks,
      lastCommittedTurnId: latestFailed.turnId,
      hasActiveTurn: false,
      lastError: 'second error',
      lastErrorSource: 'turn_settled',
      lastErrorTurnId: latestFailed.turnId,
    });

    expect(presentation.showBottomErrorCard).toBe(false);
    expect(presentation.primaryFailedBlockKey).toBe('turn-failed:turn-fail-2');

    const olderBlock = blocks.find(
      (b) => b.kind === 'turn_failed_notice' && b.turnId === olderFailed.turnId,
    )!;
    const collapsedHtml = renderToStaticMarkup(
      <LazyMotion features={domAnimation}>
        <FlowTimelineBlockView block={olderBlock} errorPresentationMode="collapsed" />
      </LazyMotion>,
    );
    expect(collapsedHtml).toContain('data-slot="turn-failed-notice-collapsed"');
    expect(collapsedHtml).toContain('data-slot="turn-failed-expand-btn"');
    expect(collapsedHtml).not.toContain('data-slot="timeline-error-dashed-frame"');

    const hiddenHtml = renderToStaticMarkup(
      <LazyMotion features={domAnimation}>
        <FlowTimelineBlockView block={olderBlock} errorPresentationMode="hidden" />
      </LazyMotion>,
    );
    expect(hiddenHtml).toBe('');
  });

  it('clears stale structured error reason when handleStreamError overwrites view.lastError', () => {
    useSessionStore.setState({
      activeSessionId: 'sess-overwrite-1',
      view: {
        ...createEmptySessionViewState(),
        lastError: 'old auth error',
        lastErrorReason: 'SESSION_AUTH_REQUIRED',
        lastErrorMetadata: { provider: 'claude' },
        lastErrorSource: 'turn_settled',
        lastErrorTurnId: 'turn-1',
      },
    });
    useSessionStore.getState().handleStreamError({
      stream: 'session',
      key: 'sess-overwrite-1',
      error: '14 UNAVAILABLE: connection reset',
    });

    const nextView = useSessionStore.getState().view;
    expect(nextView.lastError).toBe('14 UNAVAILABLE: connection reset');
    expect(nextView.lastErrorReason).toBeNull();
    expect(nextView.lastErrorMetadata).toBeNull();
    expect(nextView.lastErrorSource).toBe('stream');
    expect(nextView.lastErrorTurnId).toBeNull();
  });
});

describe('sessionStore handleStreamError logging & dismissLastError', () => {
  beforeEach(() => {
    clearRendererLogBuffer();
    useSessionStore.getState().reset();
  });

  it('records stream errors in rendererLogBuffer and supports dismissing view.lastError', () => {
    useSessionStore.setState({ activeSessionId: 'sess-active-1' });
    useSessionStore.getState().handleStreamError({
      stream: 'session',
      key: 'sess-active-1',
      error: '14 UNAVAILABLE: stream closed unexpectedly',
    });

    expect(useSessionStore.getState().view.lastError).toBe(
      '14 UNAVAILABLE: stream closed unexpectedly',
    );
    const logs = getRendererLogSnapshot();
    expect(logs).toHaveLength(1);
    expect(logs[0]?.level).toBe('error');
    expect(logs[0]?.scope).toBe('stream:session');
    expect(logs[0]?.message).toContain('sess-active-1');

    useSessionStore.getState().dismissLastError();
    expect(useSessionStore.getState().view.lastError).toBeNull();
  });
});
