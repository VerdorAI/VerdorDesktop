import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { domAnimation, LazyMotion } from 'motion/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TimelineTurn } from '@/entities/timeline/index';
import { TimelineErrorCard } from '@/features/chat-timeline/TimelineErrorCard';
import { flattenTurnToBlocks } from '@/features/chat-timeline/timelineBlocks';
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
