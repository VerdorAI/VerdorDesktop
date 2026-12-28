import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PendingApproval__Output } from '@shared/types/index';
import { VirtualList } from '@/components/common/VirtualList';
import { DockedRim } from '@/components/ui/docked-rim';
import {
  ApprovalDock,
  AskUserQuestionCard,
  clearCachedAskQuestionState,
  parseAskUserQuestionInput,
  readCachedAskQuestionState,
  writeCachedAskQuestionState,
} from '@/features/approval/index';
import { ChatTimeline } from '@/features/chat-timeline/ChatTimeline';
import { ComposerBar } from '@/features/composer/ComposerBar';

const multiQuestionPayload = JSON.stringify({
  questions: [
    {
      header: '架构策略',
      question: '你希望优先采取哪种实现方案？',
      multiSelect: false,
      options: [
        { label: '方案 A（推荐）', description: '先完成核心抽象再逐项收敛细节' },
        { label: '方案 B', description: '一次性覆盖全部模块' },
      ],
    },
    {
      header: '验证范围',
      question: '需要覆盖哪些自动化检查？',
      multiSelect: true,
      options: [
        { label: '单元测试', description: '覆盖边界条件与状态机' },
        { label: '界面门禁', description: '验证语义 Token 与动效规范' },
      ],
    },
  ],
});

function createApprovalFixture(overrides: Partial<PendingApproval__Output> = {}): PendingApproval__Output {
  return {
    approvalId: 'apr-0119-1',
    sessionId: 'sess-0119',
    turnId: 'turn-1',
    toolCallId: 'tc-0119-1',
    toolName: 'AskUserQuestion',
    inputJson: multiQuestionPayload,
    reason: '需要用户确认方案',
    supportsRewrite: true,
    createdUnixMs: '1700000000000',
    originSessionId: '',
    expandsParentScope: false,
    syncProjectIds: [],
    interactionKind: '',
    options: [],
    placeholder: '',
    prefill: '',
    subagentId: '',
    subagentTitle: '',
    elicitationId: '',
    elicitationUrl: '',
    originHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
    originModelId: '',
    originTitle: '',
    decisionContext: '',
    toolMeta: null,
    ...overrides,
  };
}

describe('BUG 0119 · Ask 悬浮顶沿浮层、66dvh 高度上限、磨砂玻璃与底层滚动锁定', () => {
  it('AskUserQuestionCard 拆分为固定顶区 + 按需滚动主体 + 固定底栏，并支持暂收按钮', () => {
    const parsed = parseAskUserQuestionInput('AskUserQuestion', multiQuestionPayload)!;
    const html = renderToStaticMarkup(
      <AskUserQuestionCard
        parsed={parsed}
        rawInputJson={multiQuestionPayload}
        mode="turn"
        variant="rim"
        onSubmit={async () => undefined}
        onCollapse={() => undefined}
      />,
    );

    expect(html).toContain('data-slot="ask-question-header"');
    expect(html).toContain('data-slot="ask-question-stepper"');
    expect(html).toContain('data-slot="ask-question-body"');
    expect(html).toContain('data-slot="ask-question-footer"');
    expect(html).toContain('data-slot="ask-question-collapse"');
    expect(html).toContain('min-h-0 flex-1 overflow-y-auto overscroll-contain');
    expect(html).toContain('收起');
  });

  it('ApprovalDock 对 AskUserQuestion 审批启用磨砂玻璃与 66dvh 预算，普通工具审批维持实底不变', () => {
    const askHtml = renderToStaticMarkup(
      <ApprovalDock
        approvals={[createApprovalFixture()]}
        variant="rim"
        enableShortcuts={false}
        onCollapseAsk={() => undefined}
      />,
    );

    expect(askHtml).toContain('data-slot="approval-rim-dock"');
    expect(askHtml).toContain('data-ask-floating="true"');
    expect(askHtml).toContain('data-rim-surface="glass"');
    expect(askHtml).toContain('ask-question-glass');
    expect(askHtml).toContain('max-h-[min(66dvh,calc(100dvh-176px))]');
    expect(askHtml).not.toContain('max-h-[340px]');
    expect(askHtml).toContain('data-slot="ask-question-collapse"');

    const bashHtml = renderToStaticMarkup(
      <ApprovalDock
        approvals={[
          createApprovalFixture({
            approvalId: 'apr-bash-1',
            toolName: 'bash',
            inputJson: JSON.stringify({ command: 'git status' }),
            reason: '查看仓库状态',
          }),
        ]}
        variant="rim"
        enableShortcuts={false}
      />,
    );

    expect(bashHtml).toContain('data-rim-surface="default"');
    expect(bashHtml).not.toContain('ask-question-glass');
    expect(bashHtml).not.toContain('data-ask-floating="true"');
  });

  it('ComposerBar 的 floatingRimSlot 以 bottom-full 贴合输入舱顶沿向上悬浮，不占常规文档流', () => {
    const html = renderToStaticMarkup(
      <ComposerBar
        mode="chat"
        draftKey="test:0119"
        showContextStrip={false}
        floatingRimSlot={
          <DockedRim surface="glass" data-slot="ask-question-rim-dock">
            <div>悬浮问答内容</div>
          </DockedRim>
        }
      />,
    );

    expect(html).toContain('data-slot="composer-floating-rim-slot"');
    expect(html).toContain('absolute inset-x-0 bottom-full');
    expect(html).toContain('data-slot="ask-question-rim-dock"');
    expect(html).toContain('ask-question-glass');
  });

  it('ChatTimeline 与 VirtualList 在 scrollLocked 时冻结底层滚动并标记 data-scroll-locked', () => {
    const lockedTimelineHtml = renderToStaticMarkup(<ChatTimeline scrollLocked />);
    expect(lockedTimelineHtml).toContain('data-slot="chat-timeline"');
    expect(lockedTimelineHtml).toContain('data-scroll-locked="true"');
    // ChatTimeline 锁定滚动期间保留 overflow-y-auto 实体 6px 滚动条槽位（防 macOS 切 overflow-y-hidden 导致 6px 宽跳变），通过 overscroll-none + 事件/位置锁冻结滚动
    expect(lockedTimelineHtml).toContain('overflow-y-auto');
    expect(lockedTimelineHtml).toContain('overscroll-none');
    expect(lockedTimelineHtml).not.toContain('overflow-y-hidden');

    const unlockedTimelineHtml = renderToStaticMarkup(<ChatTimeline scrollLocked={false} />);
    expect(unlockedTimelineHtml).not.toContain('data-scroll-locked="true"');
    expect(unlockedTimelineHtml).toContain('overflow-y-auto');
    expect(unlockedTimelineHtml).not.toContain('overscroll-none');

    const lockedVirtualHtml = renderToStaticMarkup(
      <VirtualList
        items={['a', 'b']}
        scrollLocked
        renderItem={(item) => <div>{item}</div>}
      />,
    );
    expect(lockedVirtualHtml).toContain('data-scroll-locked="true"');
    expect(lockedVirtualHtml).toContain('overflow-y-hidden overscroll-none');
  });

  it('暂收/重新展开期间草稿缓存按提问键与签名无损恢复并在清理后失效', () => {
    const key = 'turn:tc-0119-cache-test';
    const sig = 'q1:题目一|q2:题目二';
    clearCachedAskQuestionState(key);

    writeCachedAskQuestionState(key, {
      signature: sig,
      activeStep: 1,
      drafts: {
        q1: { selectedOptionIds: ['opt-1'], customEnabled: false, customText: '' },
      },
    });

    const restored = readCachedAskQuestionState(key, sig);
    expect(restored?.activeStep).toBe(1);
    expect(restored?.drafts.q1?.selectedOptionIds).toEqual(['opt-1']);
    expect(readCachedAskQuestionState(key, 'different-sig')).toBeNull();

    clearCachedAskQuestionState(key);
    expect(readCachedAskQuestionState(key, sig)).toBeNull();
  });
});
