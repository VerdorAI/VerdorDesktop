import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LocalQueueBar } from '@/features/approval/index';
import {
  QueueCollapsedRimContent,
  RemoteQueueRimContent,
} from '@/features/chat-timeline/ComposerRimContents';
import { ComposerBar, DOCKED_RIM_PRIORITY } from '@/features/composer/index';

describe('待发队列顶沿托盘向下折叠与单行收起条', () => {
  it('RemoteQueueRimContent 在暂停与撤回按钮左侧渲染向下折叠按钮，且单条队列也可折叠', () => {
    const html = renderToStaticMarkup(
      <RemoteQueueRimContent
        paused={false}
        statusLabel="已受理，等待发送"
        hasPendingRemote
        issuesComplete
        canRetrieve
        busy={false}
        hasBlockingGate={false}
        recoverable={[]}
        steering={[]}
        followUp={['加一下模糊淡化']}
        followUpIds={['d-1']}
        onQueueAction={vi.fn()}
        onRecoverDraft={vi.fn()}
        renderItemActions={() => null}
        onCollapse={vi.fn()}
      />,
    );

    const collapsePos = html.indexOf('data-slot="remote-queue-collapse-btn"');
    const pausePos = html.indexOf('data-slot="remote-queue-pause-btn"');
    const clearPos = html.indexOf('data-slot="remote-queue-clear-btn"');

    expect(collapsePos).toBeGreaterThan(-1);
    expect(pausePos).toBeGreaterThan(collapsePos);
    expect(clearPos).toBeGreaterThan(pausePos);
    expect(html).not.toContain('data-slot="remote-queue-toggle"');
  });

  it('LocalQueueBar 透传 onCollapse 时在右上角渲染向下收折按钮', () => {
    const html = renderToStaticMarkup(
      <LocalQueueBar
        variant="rim"
        bare
        items={[
          {
            id: 'lq-1',
            sessionId: 'sess-1',
            markup: '本机待发任务',
            plainText: '本机待发任务',
            createdUnixMs: 1_700_000_000_000,
          },
        ]}
        onEditItem={vi.fn()}
        onMoveUpItem={vi.fn()}
        onRemoveItem={vi.fn()}
        onCollapse={vi.fn()}
      />,
    );

    expect(html).toContain('data-slot="local-queue-collapse-sheet"');
    expect(html).toContain('收起待发队列以查看对话');
  });

  it('QueueCollapsedRimContent 紧凑呈现待发、暂停与待核对状态并提供展开入口', () => {
    const activeHtml = renderToStaticMarkup(
      <QueueCollapsedRimContent
        totalCount={1}
        statusLabel="已受理，等待发送"
        onExpand={vi.fn()}
      />,
    );
    expect(activeHtml).toContain('已受理，等待发送');
    expect(activeHtml).toContain('1 条');
    expect(activeHtml).toContain('data-slot="queued-messages-expand-row"');
    expect(activeHtml).toContain('data-slot="queued-messages-expand-btn"');
    expect(activeHtml).toContain('dot-running');

    const pausedHtml = renderToStaticMarkup(
      <QueueCollapsedRimContent
        totalCount={2}
        paused
        recoverableCount={1}
        onExpand={vi.fn()}
      />,
    );
    expect(pausedHtml).toContain('已暂停 · ');
    expect(pausedHtml).toContain('1 条待核对');
    expect(pausedHtml).toContain('bg-amber');
  });

  it('ComposerDockedRim 在 queued-messages 折叠与展开间保持连续 Sheet 切换且收起后转为低噪实底条', () => {
    const renderDock = (collapsed: boolean) =>
      renderToStaticMarkup(
        <ComposerBar
          mode="chat"
          draftKey="test:queue-collapse"
          showContextStrip={false}
          dockedRim={{
            key: 'queued-messages:sess-1',
            priority: DOCKED_RIM_PRIORITY.QUEUE,
            presentation: 'floating-glass',
            floatingAnchor: 'stack-top',
            dataSlot: 'queued-messages-rim-dock',
            collapsed,
            collapsedDataSlot: 'queued-messages-collapsed-bar',
            collapsedAriaLabel: '已收起的待发队列',
            collapsedContent: (
              <QueueCollapsedRimContent
                totalCount={1}
                statusLabel="已受理，等待发送"
                onExpand={vi.fn()}
              />
            ),
            content: <div>完整待发队列内容</div>,
          }}
        />,
      );

    const expandedHtml = renderDock(false);
    expect(expandedHtml).toMatch(
      /data-slot="queued-messages-rim-dock"[^>]*data-rim-surface="glass"[^>]*data-rim-sheet-collapsed="false"/,
    );
    expect(expandedHtml).toMatch(/data-slot="docked-rim-sheet-expanded"[^>]*data-open="true"/);
    expect(expandedHtml).toMatch(/data-slot="queued-messages-collapsed-bar"[^>]*data-open="false"/);

    const collapsedHtml = renderDock(true);
    expect(collapsedHtml).toMatch(
      /data-slot="queued-messages-rim-dock"[^>]*data-rim-surface="default"[^>]*data-rim-sheet-collapsed="true"/,
    );
    expect(collapsedHtml).toMatch(/data-slot="docked-rim-sheet-expanded"[^>]*data-open="false"/);
    expect(collapsedHtml).toMatch(/data-slot="queued-messages-collapsed-bar"[^>]*data-open="true"/);
  });
});
