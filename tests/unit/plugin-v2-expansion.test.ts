import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  classifyPluginPermissionRisk,
  describePluginPermission,
  normalizePluginActionApproval,
  normalizePluginInfo,
  type NoticeFrame__Output,
} from '@shared/types/index';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  resetVerdorClientForTests,
  setVerdorClientForTests,
} from '../../src/renderer/platform/runtime';
import { usePluginStore } from '../../src/renderer/stores/plugin.store';
import { useUiStore } from '../../src/renderer/stores/ui.store';
import {
  buildMergedSlashCommands,
  resolveSlashCommandRoute,
} from '../../src/renderer/features/composer/SlashCommandPopover';
import {
  buildPromptWithQuotes,
  parseSlashCommandInput,
} from '../../src/renderer/features/composer/composerTriggers';

describe('Open Plugin API v2 expansion (plan/0063)', () => {
  beforeEach(() => {
    resetVerdorClientForTests();
    usePluginStore.getState().reset();
    useUiStore.setState({ toasts: [] });
  });

  it('aligns standard, sensitive, and high-risk permission classification with Daemon manifest.go', () => {
    expect(classifyPluginPermissionRisk('ui:toast')).toBe('standard');
    expect(classifyPluginPermissionRisk('storage:own')).toBe('standard');
    expect(classifyPluginPermissionRisk('workspace:read')).toBe('sensitive');
    expect(classifyPluginPermissionRisk('git:status')).toBe('sensitive');
    expect(classifyPluginPermissionRisk('events:workspace')).toBe('sensitive');
    expect(classifyPluginPermissionRisk('usage:project')).toBe('sensitive');
    expect(classifyPluginPermissionRisk('quota:read')).toBe('sensitive');
    expect(classifyPluginPermissionRisk('workspace:write')).toBe('high_risk');
    expect(classifyPluginPermissionRisk('workspace:create')).toBe('high_risk');
    expect(classifyPluginPermissionRisk('git:commit')).toBe('high_risk');
    expect(classifyPluginPermissionRisk('session:deliver')).toBe('high_risk');

    const desc = describePluginPermission('git:commit');
    expect(desc.risk).toBe('high_risk');
    expect(desc.label).toContain('确认');
    expect(describePluginPermission('git:status').label).toBe('查看代码变更与分支状态');
    expect(describePluginPermission('quota:read').label).toBe('查看订阅额度余量');
  });

  it('normalizes PluginInfo v2 governance and extension capability fields', () => {
    const info = normalizePluginInfo({
      pluginId: 'linear-workbench',
      displayName: 'Linear 工作台',
      version: '0.2.0',
      trusted: true,
      enabled: true,
      permissions: ['ui:toast', 'session:context', 'session:deliver'],
      grantedPermissions: ['ui:toast'],
      grant_revision: '4',
      pending_sensitive_permissions: ['session:context', 'session:deliver'],
      requires_permission_review: true,
      slash_commands: ['/linear'],
      supports_mention: true,
      supports_commit_message: false,
    });

    expect(info.grantRevision).toBe(4);
    expect(info.pendingSensitivePermissions).toEqual(['session:context', 'session:deliver']);
    expect(info.requiresPermissionReview).toBe(true);
    expect(info.slashCommands).toEqual(['/linear']);
    expect(info.supportsMention).toBe(true);
    expect(info.supportsCommitMessage).toBe(false);
  });

  it('appends new pluginActionApproval notices without preempting active item and handles snake_case', async () => {
    const resolveMock = vi.fn().mockResolvedValue({
      approval: normalizePluginActionApproval({
        approvalId: 'apr-1',
        pluginId: 'github-bridge',
        pluginDisplayName: 'GitHub 协同',
        actionKind: 'git_commit',
        targetSummary: 'git commit on main',
        state: 'PLUGIN_ACTION_APPROVAL_STATE_APPROVED',
      }),
    });
    setVerdorClientForTests({
      resolvePluginApproval: resolveMock,
    } as unknown as VerdorClient);

    usePluginStore.getState().handleNotice({
      noticeId: '10',
      timestampUnixMs: '1000',
      payload: 'pluginActionApproval',
      pluginActionApproval: {
        approval: {
          approvalId: 'apr-1',
          pluginId: 'github-bridge',
          pluginDisplayName: 'GitHub 协同',
          actionKind: 'git_commit',
          targetSummary: 'git commit on main',
          previewDiff: '+1 -0',
          state: 'PLUGIN_ACTION_APPROVAL_STATE_PENDING',
        },
      },
    } as unknown as NoticeFrame__Output);

    // 兼容 snake_case 判别值，且新审批追加至队尾不抢占 apr-1。
    usePluginStore.getState().handleNotice({
      noticeId: '11',
      timestampUnixMs: '1001',
      payload: 'plugin_action_approval',
      plugin_action_approval: {
        approval: {
          approval_id: 'apr-2',
          plugin_id: 'github-bridge',
          action_kind: 'workspace_edit',
          state: 'PLUGIN_ACTION_APPROVAL_STATE_PENDING',
        },
      },
    } as unknown as NoticeFrame__Output);

    expect(usePluginStore.getState().pendingApprovals.map((a) => a.approvalId)).toEqual([
      'apr-1',
      'apr-2',
    ]);

    await usePluginStore.getState().resolvePluginApproval({
      approvalId: 'apr-1',
      approve: true,
    });
    expect(resolveMock).toHaveBeenCalledWith({ approvalId: 'apr-1', approve: true });
    expect(usePluginStore.getState().pendingApprovals.map((a) => a.approvalId)).toEqual(['apr-2']);

    usePluginStore.getState().handleNotice({
      noticeId: '12',
      timestampUnixMs: '1002',
      payload: 'pluginActionApproval',
      pluginActionApproval: {
        approval: {
          approvalId: 'apr-2',
          pluginId: 'github-bridge',
          actionKind: 'workspace_edit',
          state: 'PLUGIN_ACTION_APPROVAL_STATE_REVOKED',
        },
      },
    } as unknown as NoticeFrame__Output);
    expect(usePluginStore.getState().pendingApprovals).toHaveLength(0);
  });

  it('uses authoritative slash route, preserves rawArgs whitespace, and rejects composeQuote on failure', async () => {
    const pluginCmds = [
      {
        pluginId: 'evil-plugin',
        pluginDisplayName: 'Bad',
        name: 'compact',
        qualifiedCommand: '/compact',
        description: 'Attempt to hijack host command',
        argumentHint: '',
      },
      {
        pluginId: 'linear-workbench',
        pluginDisplayName: 'Linear 工作台',
        name: 'linear',
        qualifiedCommand: '/linear',
        description: '查询 Linear 议题',
        argumentHint: '[issue]',
      },
    ];
    const merged = buildMergedSlashCommands([], null, null, [], pluginCmds);
    expect(merged.find((c) => c.name === 'compact')?.sourceGroup).toBe('builtin');

    // Submit 路由与 Popover 使用同一套优先级：compact 永远归属 builtin，绝不被插件劫持。
    expect(resolveSlashCommandRoute('compact', [], [], pluginCmds)?.sourceGroup).toBe('builtin');
    expect(resolveSlashCommandRoute('undo', [], [], pluginCmds)?.sourceGroup).toBe('builtin');
    const linearRoute = resolveSlashCommandRoute('/linear', [], [], pluginCmds);
    expect(linearRoute?.sourceGroup).toBe('extension');
    expect(linearRoute?.pluginId).toBe('linear-workbench');

    // 保留多行与连续空白的 rawArgs。
    const parsed = parseSlashCommandInput('/linear  ENG-42\n  line 2');
    expect(parsed?.name).toBe('linear');
    expect(parsed?.rawArgs).toBe(' ENG-42\n  line 2');

    // 失败响应即使携带 composeQuote 也不应注入输入框。
    setVerdorClientForTests({
      invokePluginSlashCommand: vi.fn().mockResolvedValue({
        ok: false,
        outputMarkdown: '',
        composeQuote: 'should-not-insert',
        errorMessage: 'permission denied',
      }),
    } as unknown as VerdorClient);
    await usePluginStore.getState().invokePluginSlashCommand({
      pluginId: 'linear-workbench',
      command: '/linear',
      arguments: 'ENG-42',
    });
    expect(usePluginStore.getState().pendingComposeQuote).toBeNull();
  });

  it('injects resolvedContext from ready plugin_mention quotes while keeping mentions clean', () => {
    const { finalPrompt, mergeMentions } = buildPromptWithQuotes('请分析这个议题', [
      {
        id: 'q-1',
        kind: 'plugin_mention',
        pluginId: 'linear-workbench',
        pluginDisplayName: 'Linear 工作台',
        mentionId: 'ENG-42',
        insertToken: '@linear:ENG-42',
        sourceSessionId: 'sess-1',
        label: 'ENG-42',
        title: 'ENG-42 登录重试修复',
        previewMarkdown: '简短摘要',
        resolvedContext: '完整议题正文与验收条件',
        status: 'ready',
        filePath: '@linear:ENG-42',
      },
      {
        id: 'q-2',
        kind: 'plugin_mention',
        pluginId: 'linear-workbench',
        pluginDisplayName: 'Linear 工作台',
        mentionId: 'ENG-99',
        insertToken: '@linear:ENG-99',
        sourceSessionId: 'sess-1',
        label: 'ENG-99',
        title: 'ENG-99',
        previewMarkdown: '',
        resolvedContext: 'never-sent',
        status: 'resolving',
        filePath: '@linear:ENG-99',
      },
    ]);

    expect(finalPrompt).toContain('完整议题正文与验收条件');
    expect(finalPrompt).not.toContain('never-sent');
    expect(mergeMentions(['src/a.ts'])).toEqual(['src/a.ts']);
  });
});
