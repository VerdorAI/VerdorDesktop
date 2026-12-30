import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { applySessionFrame, hydrateSessionSnapshot } from '@/entities/timeline/index';
import { MessageTurn } from '@/features/chat-timeline/MessageTurn';
import { buildMergedSlashCommands } from '@/features/composer/SlashCommandPopover';
import { normalizeSessionSummary } from '@shared/types/index';
import type { SessionServerFrame__Output } from '@shared/types/index';

describe('双轨三模态对话与工作区文件回退归约（design/0040 & design/0043）', () => {
  it('收到 sessionRolledBack 精确裁剪被撤回轮次并更新 redoCount，收到 sessionRedone 原位恢复消息', () => {
    const baseSession = normalizeSessionSummary({
      sessionId: 'sess-rb-ui',
      title: '回退测试',
      workspaceRoot: '/tmp/ws',
      effectiveCwd: '/tmp/ws',
      harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
      harnessCapabilities: {
        supportsStreaming: true,
        supportsConversationRollback: true,
      },
      latestSeq: '4',
      undoCount: 2,
      redoCount: 0,
    });

    const initial = hydrateSessionSnapshot({
      recap: null,
      recapStatus: null,
      session: baseSession,
      latestSeq: '4',
      messages: [
        {
          requestedModel: null,
          messageId: 'm1',
          sessionId: 'sess-rb-ui',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_USER',
          blocks: [{ block: 'text', text: { text: '第一轮提问' } }],
          seq: '1',
          createdUnixMs: '1000',
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
        },
        {
          requestedModel: null,
          messageId: 'm2',
          sessionId: 'sess-rb-ui',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_ASSISTANT',
          blocks: [{ block: 'text', text: { text: '第一轮回答' } }],
          seq: '2',
          createdUnixMs: '1001',
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
        },
        {
          requestedModel: null,
          messageId: 'm3',
          sessionId: 'sess-rb-ui',
          turnId: 'turn-2',
          role: 'MESSAGE_ROLE_USER',
          blocks: [{ block: 'text', text: { text: '第二轮提问' } }],
          seq: '3',
          createdUnixMs: '2000',
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
        },
        {
          requestedModel: null,
          messageId: 'm4',
          sessionId: 'sess-rb-ui',
          turnId: 'turn-2',
          role: 'MESSAGE_ROLE_ASSISTANT',
          blocks: [{ block: 'text', text: { text: '第二轮回答' } }],
          seq: '4',
          createdUnixMs: '2001',
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
        },
      ],
      pendingApprovals: [],
      recentEvents: [],
      hasMoreMessages: false,
      oldestMessageSeq: '1',
      externalSubagents: [],
      availableCommands: [],
      deliveryQueue: null,
      continuationMarkers: [],
      activeContinuation: null,
      approvalExecutions: [],
      runtimeState: null,
      composerDraft: null,
      rightSideState: null,
      plans: [],
      sessionTasks: [], latestContextWindow: null,
    });

    expect(initial.committedTurns.map((t) => t.turnId)).toEqual(['turn-1', 'turn-2']);

    const rbFrame: SessionServerFrame__Output = {
      sessionId: 'sess-rb-ui',
      seq: '5',
      timestampUnixMs: '3000',
      turnId: 'turn-2',
      event: 'sessionRolledBack',
      sessionRolledBack: {
        mode: 'ROLLBACK_MODE_CONVERSATION_ONLY',
        targetTurnId: 'turn-2',
        rolledBackTurnIds: ['turn-2'],
        undoCount: 1,
        redoCount: 1,
        restoredPrompt: '第二轮提问',
        restoredMentions: [],
        restoredAttachments: [],
        restoredFilesCount: 0,
        skippedLargeFiles: [],
      },
    };

    const afterRB = applySessionFrame(initial, rbFrame);
    expect(afterRB.committedTurns.map((t) => t.turnId)).toEqual(['turn-1']);
    expect(afterRB.session?.redoCount).toBe(1);
    expect(afterRB.session?.undoCount).toBe(1);
    expect(afterRB.latestSeq).toBe('5');

    const redoFrame: SessionServerFrame__Output = {
      sessionId: 'sess-rb-ui',
      seq: '6',
      timestampUnixMs: '4000',
      turnId: '',
      event: 'sessionRedone',
      sessionRedone: {
        restoredMessages: [
          {
            requestedModel: null,
            messageId: 'm3',
            sessionId: 'sess-rb-ui',
            turnId: 'turn-2',
            role: 'MESSAGE_ROLE_USER',
            blocks: [{ block: 'text', text: { text: '第二轮提问' } }],
            seq: '3',
            createdUnixMs: '2000',
            segmentId: '0',
            segmentProviderId: '',
            segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
            segmentAccountId: '',
          },
          {
            requestedModel: null,
            messageId: 'm4',
            sessionId: 'sess-rb-ui',
            turnId: 'turn-2',
            role: 'MESSAGE_ROLE_ASSISTANT',
            blocks: [{ block: 'text', text: { text: '第二轮回答' } }],
            seq: '4',
            createdUnixMs: '2001',
            segmentId: '0',
            segmentProviderId: '',
            segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
            segmentAccountId: '',
          },
        ],
        undoCount: 2,
        redoCount: 0,
        mode: 'ROLLBACK_MODE_CONVERSATION_ONLY',
        restoredFilesCount: 0,
      },
    };

    const afterRedo = applySessionFrame(afterRB, redoFrame);
    expect(afterRedo.committedTurns.map((t) => t.turnId)).toEqual(['turn-1', 'turn-2']);
    expect(afterRedo.session?.redoCount).toBe(0);
    expect(afterRedo.session?.undoCount).toBe(2);
    expect(afterRedo.latestSeq).toBe('6');
  });

  it('收到 ROLLBACK_MODE_FILES_ONLY 回退帧时严格保留全部对话消息轮次，仅更新 undoCount 与 redoCount', () => {
    const baseSession = normalizeSessionSummary({
      sessionId: 'sess-files-only',
      title: '仅文件还原测试',
      workspaceRoot: '/tmp/ws',
      effectiveCwd: '/tmp/ws',
      harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
      harnessCapabilities: {
        supportsStreaming: true,
        supportsCheckpointUndo: true,
        supportsConversationRollback: false,
      },
      latestSeq: '4',
      undoCount: 2,
      redoCount: 0,
    });

    const initial = hydrateSessionSnapshot({
      recap: null,
      recapStatus: null,
      session: baseSession,
      latestSeq: '4',
      messages: [
        {
          requestedModel: null,
          messageId: 'm1',
          sessionId: 'sess-files-only',
          turnId: 'turn-1',
          role: 'MESSAGE_ROLE_USER',
          blocks: [{ block: 'text', text: { text: '重构模块' } }],
          seq: '1',
          createdUnixMs: '1000',
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
        },
        {
          requestedModel: null,
          messageId: 'm2',
          sessionId: 'sess-files-only',
          turnId: 'turn-2',
          role: 'MESSAGE_ROLE_USER',
          blocks: [{ block: 'text', text: { text: '补充单测' } }],
          seq: '2',
          createdUnixMs: '2000',
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
        },
      ],
      pendingApprovals: [],
      recentEvents: [],
      hasMoreMessages: false,
      oldestMessageSeq: '1',
      externalSubagents: [],
      availableCommands: [],
      deliveryQueue: null,
      continuationMarkers: [],
      activeContinuation: null,
      approvalExecutions: [],
      runtimeState: null,
      composerDraft: null,
      rightSideState: null,
      plans: [],
      sessionTasks: [], latestContextWindow: null,
    });

    const filesOnlyFrame: SessionServerFrame__Output = {
      sessionId: 'sess-files-only',
      seq: '5',
      timestampUnixMs: '3000',
      turnId: 'turn-2',
      event: 'sessionRolledBack',
      sessionRolledBack: {
        mode: 'ROLLBACK_MODE_FILES_ONLY',
        targetTurnId: 'turn-2',
        rolledBackTurnIds: ['turn-2'],
        undoCount: 2,
        redoCount: 1,
        restoredPrompt: '',
        restoredMentions: [],
        restoredAttachments: [],
        restoredFilesCount: 3,
        skippedLargeFiles: [],
      },
    };

    const afterFilesRB = applySessionFrame(initial, filesOnlyFrame);
    expect(afterFilesRB.committedTurns.map((t) => t.turnId)).toEqual(['turn-1', 'turn-2']);
    expect(afterFilesRB.session?.redoCount).toBe(1);
    expect(afterFilesRB.session?.undoCount).toBe(2);
  });

  it('对称放行 /undo 与 /redo 斜杠指令并在仅支持文件检查点时暴露消息级回退触发按钮', () => {
    const convOnlyCmds = buildMergedSlashCommands([], null, {
      daemonFollowUp: false,
      supportsSteer: false,
      supportsFollowUp: false,
      supportsApprovalRewrite: false,
      supportsCheckpointUndo: false,
      usesCoreModelCatalog: false,
      supportsSessionResume: true,
      supportsStreaming: true,
      supportsToolApproval: false,
      supportsSkillIsolation: false,
      supportsMcpOverride: false,
      supportsSessionFork: false,
      supportsQueueControl: false,
      supportsStructuredUiPrompt: false,
      supportsConversationRollback: true,
      supportsCrossProviderContinuation: false,
      supportsNativeModelSwitch: false,
      steerCapability: 'STEER_CAPABILITY_FOLLOW_UP_ONLY',
      promptImageCapability: 'PROMPT_IMAGE_CAPABILITY_UNSPECIFIED',
    });
    const undoCmd = convOnlyCmds.find((c) => c.name === 'undo');
    const redoCmd = convOnlyCmds.find((c) => c.name === 'redo');
    expect(undoCmd?.available).toBe(true);
    expect(redoCmd?.available).toBe(true);
    expect(redoCmd?.usage).toBe('/redo [steps]');

    const html = renderToStaticMarkup(
      React.createElement(MessageTurn, {
        turn: {
          turnId: 'turn-1',
          status: 'completed',
          startedUnixMs: 1000,
          settledUnixMs: 1200,
          items: [
            {
              id: 'u1',
              kind: 'user',
              turnId: 'turn-1',
              text: '修改配置',
              timestampUnixMs: 1000,
            },
            {
              id: 'a1',
              kind: 'assistant',
              turnId: 'turn-1',
              text: '已完成配置修改。',
              timestampUnixMs: 1100,
            },
          ],
        },
        canRollback: false,
        canRollbackFiles: true,
        onRollbackToTurn: () => undefined,
      }),
    );
    expect(html).toContain('data-slot="user-turn-rollback-btn"');
    expect(html).toContain('回退至此');
  });
});
