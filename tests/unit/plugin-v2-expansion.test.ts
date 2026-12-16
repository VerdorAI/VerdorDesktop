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
import { buildMergedSlashCommands } from '../../src/renderer/features/composer/SlashCommandPopover';

describe('Open Plugin API v2 expansion (plan/0063)', () => {
  beforeEach(() => {
    resetVerdorClientForTests();
    usePluginStore.getState().reset();
    useUiStore.setState({ toasts: [] });
  });

  it('classifies standard, sensitive, and high-risk permissions accurately', () => {
    expect(classifyPluginPermissionRisk('ui:toast')).toBe('standard');
    expect(classifyPluginPermissionRisk('storage:write')).toBe('standard');
    expect(classifyPluginPermissionRisk('workspace:read')).toBe('sensitive');
    expect(classifyPluginPermissionRisk('events:workspace')).toBe('sensitive');
    expect(classifyPluginPermissionRisk('net:api.github.com')).toBe('sensitive');
    expect(classifyPluginPermissionRisk('workspace:write')).toBe('high_risk');
    expect(classifyPluginPermissionRisk('git:commit')).toBe('high_risk');
    expect(classifyPluginPermissionRisk('sessions:deliver')).toBe('high_risk');

    const desc = describePluginPermission('git:commit');
    expect(desc.risk).toBe('high_risk');
    expect(desc.label).toContain('确认');
  });

  it('normalizes PluginInfo v2 governance and extension capability fields', () => {
    const info = normalizePluginInfo({
      pluginId: 'linear-workbench',
      displayName: 'Linear 工作台',
      version: '0.2.0',
      trusted: true,
      enabled: true,
      permissions: ['ui:toast', 'sessions:read', 'sessions:deliver'],
      grantedPermissions: ['ui:toast'],
      grant_revision: '4',
      pending_sensitive_permissions: ['sessions:read', 'sessions:deliver'],
      requires_permission_review: true,
      slash_commands: ['/linear'],
      supports_mention: true,
      supports_commit_message: false,
    });

    expect(info.grantRevision).toBe(4);
    expect(info.pendingSensitivePermissions).toEqual(['sessions:read', 'sessions:deliver']);
    expect(info.requiresPermissionReview).toBe(true);
    expect(info.slashCommands).toEqual(['/linear']);
    expect(info.supportsMention).toBe(true);
    expect(info.supportsCommitMessage).toBe(false);
  });

  it('tracks pluginActionApproval notice lifecycle and resolves approvals via store', async () => {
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

    expect(usePluginStore.getState().pendingApprovals).toHaveLength(1);
    expect(usePluginStore.getState().pendingApprovals[0]?.approvalId).toBe('apr-1');

    await usePluginStore.getState().resolvePluginApproval({
      approvalId: 'apr-1',
      approve: true,
    });
    expect(resolveMock).toHaveBeenCalledWith({ approvalId: 'apr-1', approve: true });
    expect(usePluginStore.getState().pendingApprovals).toHaveLength(0);

    // Terminal notice also removes an existing pending item cleanly.
    usePluginStore.getState().handleNotice({
      noticeId: '11',
      timestampUnixMs: '1001',
      payload: 'pluginActionApproval',
      pluginActionApproval: {
        approval: {
          approvalId: 'apr-2',
          pluginId: 'github-bridge',
          actionKind: 'workspace_edit',
          state: 'PLUGIN_ACTION_APPROVAL_STATE_PENDING',
        },
      },
    } as unknown as NoticeFrame__Output);
    expect(usePluginStore.getState().pendingApprovals).toHaveLength(1);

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

  it('merges plugin slash commands without overriding host reserved commands and captures composeQuote', async () => {
    const merged = buildMergedSlashCommands([], null, null, [], [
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
    ]);

    const compact = merged.find((c) => c.name === 'compact');
    expect(compact?.sourceGroup).toBe('builtin');
    expect(compact?.pluginId).toBeUndefined();

    const linear = merged.find((c) => c.name === 'linear');
    expect(linear?.sourceGroup).toBe('extension');
    expect(linear?.pluginId).toBe('linear-workbench');
    expect(linear?.usage).toBe('/linear [issue]');

    const invokeMock = vi.fn().mockResolvedValue({
      ok: true,
      outputMarkdown: '已找到 ENG-42',
      composeQuote: '请结合 ENG-42 继续排查',
      errorMessage: '',
    });
    const suggestMock = vi.fn().mockResolvedValue({
      ok: true,
      pluginId: 'github-bridge',
      subject: 'feat: wire plugin v2 desktop extensions',
      body: '- add host approval banner',
      errorMessage: '',
    });
    setVerdorClientForTests({
      invokePluginSlashCommand: invokeMock,
      suggestPluginCommitMessage: suggestMock,
    } as unknown as VerdorClient);

    const res = await usePluginStore.getState().invokePluginSlashCommand({
      pluginId: 'linear-workbench',
      command: '/linear',
      arguments: 'ENG-42',
    });
    expect(res?.ok).toBe(true);
    expect(usePluginStore.getState().pendingComposeQuote).toBe('请结合 ENG-42 继续排查');

    const draft = await usePluginStore.getState().suggestPluginCommitMessage({
      workspaceRoot: '/repo',
    });
    expect(draft?.ok).toBe(true);
    expect(draft?.subject).toBe('feat: wire plugin v2 desktop extensions');
  });
});
