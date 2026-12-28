import * as React from 'react';
import { describe, expect, it } from 'vitest';
import type { PendingApproval__Output } from '@shared/types/index';
import { parseAskUserQuestionApproval } from '@/features/approval/index';
import {
  ASK_RIM_ENTRANCE_WHEEL_GRACE_MS,
  isWithinAskRimEntranceWheelGrace,
} from '@/features/chat-timeline/rimScrollPolicy';
import {
  DOCKED_RIM_PRIORITY,
  resolveDockedRimLayers,
  type ComposerDockedRimConfig,
} from '@/features/composer/ComposerDockedRim';

describe('BUG 0204 · DockedRim 高优 Ask 折叠条保护与阻塞审批载荷校验', () => {
  it('N4：已折叠的高优 Ask 摘要条（priority=50）面对低优展开态 exclusiveExpanded（priority=45）不被吞没', () => {
    const continuationExpanded: ComposerDockedRimConfig = {
      key: 'continuation:sess-1',
      priority: DOCKED_RIM_PRIORITY.CONTINUATION,
      presentation: 'floating-glass',
      content: React.createElement('div', null, '模型切换接续面板'),
    };
    const collapsedAsk: ComposerDockedRimConfig = {
      key: 'ask-turn:turn:tc-ask-1',
      priority: DOCKED_RIM_PRIORITY.ASK_FLOATING,
      presentation: 'floating-glass',
      collapsed: true,
      collapsedContent: React.createElement('div', null, '1 个问题待确认'),
      content: React.createElement('div', null, '展开态问答卡'),
    };
    const lowPriorityQueue: ComposerDockedRimConfig = {
      key: 'queued-messages:sess-1',
      priority: DOCKED_RIM_PRIORITY.QUEUE,
      presentation: 'floating-glass',
      floatingAnchor: 'stack-top',
      compact: true,
      content: React.createElement('div', null, '队列单行条'),
    };

    const resolved = resolveDockedRimLayers([
      lowPriorityQueue,
      continuationExpanded,
      collapsedAsk,
    ]);

    expect(resolved.floatingItem?.key).toBe('continuation:sess-1');
    expect(resolved.floatingItems.map((item) => item.key)).toEqual([
      'continuation:sess-1',
      'ask-turn:turn:tc-ask-1',
    ]);
  });

  it('N4：Ask 自身处于展开态（priority=50）时独占唯一悬浮壳体，不叠出低优接续栏', () => {
    const continuationExpanded: ComposerDockedRimConfig = {
      key: 'continuation:sess-1',
      priority: DOCKED_RIM_PRIORITY.CONTINUATION,
      presentation: 'floating-glass',
      content: React.createElement('div', null, '模型切换接续面板'),
    };
    const expandedAsk: ComposerDockedRimConfig = {
      key: 'ask-turn:turn:tc-ask-1',
      priority: DOCKED_RIM_PRIORITY.ASK_FLOATING,
      presentation: 'floating-glass',
      collapsed: false,
      collapsedContent: React.createElement('div', null, '1 个问题待确认'),
      content: React.createElement('div', null, '展开态问答卡'),
    };

    const resolved = resolveDockedRimLayers([continuationExpanded, expandedAsk]);
    expect(resolved.floatingItems.map((item) => item.key)).toEqual(['ask-turn:turn:tc-ask-1']);
  });

  it('N3：空 inputJson 占位审批经 parseAskUserQuestionApproval 校验返回 null，补齐真实载荷后立即解析通过', () => {
    const provisionalEmpty = {
      approvalId: 'apr-empty',
      sessionId: 'sess-1',
      turnId: 'turn-1',
      toolCallId: 'tc-1',
      toolName: 'AskUserQuestion',
      inputJson: '',
      reason: '',
      supportsRewrite: false,
      interactionKind: '',
      options: [],
      placeholder: '',
      prefill: '',
      createdUnixMs: '1000',
      originSessionId: 'sub-1',
      syncProjectIds: [],
      expandsParentScope: false,
      subagentId: '',
      subagentTitle: '',
      elicitationId: '',
      elicitationUrl: '',
      originHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
      originModelId: '',
      originTitle: '',
      decisionContext: '',
      toolMeta: null,
    } as PendingApproval__Output;

    expect(parseAskUserQuestionApproval(provisionalEmpty)).toBeNull();

    const hydratedApproval: PendingApproval__Output = {
      ...provisionalEmpty,
      inputJson: JSON.stringify({
        questions: [{ question: '选择构建目标？', options: ['Desktop', 'Daemon'] }],
      }),
    };
    expect(parseAskUserQuestionApproval(hydratedApproval)?.questions).toHaveLength(1);
  });

  it('N4：Ask 托盘弹出后 320ms 入场冷却窗口内忽略触控板残余惯性滚轮自动折叠，窗口过后正常折叠', () => {
    expect(isWithinAskRimEntranceWheelGrace(1000, 1000)).toBe(true);
    expect(isWithinAskRimEntranceWheelGrace(1000, 1016)).toBe(true);
    expect(isWithinAskRimEntranceWheelGrace(1000, 1000 + ASK_RIM_ENTRANCE_WHEEL_GRACE_MS - 1)).toBe(
      true,
    );
    expect(isWithinAskRimEntranceWheelGrace(1000, 1000 + ASK_RIM_ENTRANCE_WHEEL_GRACE_MS)).toBe(
      false,
    );
    expect(isWithinAskRimEntranceWheelGrace(0, 1000)).toBe(false);
  });
});
