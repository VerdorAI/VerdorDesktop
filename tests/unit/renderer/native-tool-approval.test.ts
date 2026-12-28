/**
 * 原生工具强类型审批预览、高危域禁「始终允许」与插件/外部 MCP 来源识别单测（`plan/0096` Wave 3A）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PendingApproval__Output } from '@shared/types/index';
import { normalizeToolInvocationMeta } from '@shared/types/native-tool';
import { normalizePendingApproval } from '@shared/types/session';
import {
  extractApprovalPreview,
  isStrictDisallowAlwaysApproval,
} from '@/features/approval/approvalPreview';
import { ApprovalItem } from '@/features/approval/ApprovalItem';

function makeApproval(
  overrides: Partial<PendingApproval__Output> = {},
): PendingApproval__Output {
  return {
    ...normalizePendingApproval({
      approvalId: 'apr-1',
      sessionId: 'sess-1',
      turnId: 'turn-1',
      toolCallId: 'tc-1',
      toolName: 'call_mcp_tool',
      inputJson: '{"secret":"do-not-expose"}',
      reason: '需要您的确认后继续执行',
      createdUnixMs: '1700000010000',
    }),
    ...overrides,
  };
}

describe('approvalPreview 高危域禁始终允许、C5 脱敏与来源识别', () => {
  it('对 COMPUTER / WORKSPACE_MOUNT / AUTOMATION / SESSION_META(request_archive) 强制屏蔽「始终允许」', () => {
    const highRiskMetas = [
      normalizeToolInvocationMeta({
        origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
        nativeDomain: 'NATIVE_TOOL_DOMAIN_COMPUTER',
        nativeAction: 'act',
        canonicalName: 'verdor_computer_act',
        phase: 'NATIVE_TOOL_PHASE_WAITING_APPROVAL',
        computer: { action: 'COMPUTER_TOOL_ACTION_ACT', actCategory: 'click', appDisplayName: 'System Settings', redacted: true },
      })!,
      normalizeToolInvocationMeta({
        origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
        nativeDomain: 'NATIVE_TOOL_DOMAIN_WORKSPACE_MOUNT',
        nativeAction: 'request_mount',
        canonicalName: 'request_project_mount',
        phase: 'NATIVE_TOOL_PHASE_WAITING_APPROVAL',
        workspaceMount: { action: 'request_mount', repoDisplayNames: ['VerdorDesktop'], workspaceName: '核心工作区', repoCount: 1 },
      })!,
      normalizeToolInvocationMeta({
        origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
        nativeDomain: 'NATIVE_TOOL_DOMAIN_AUTOMATION',
        nativeAction: 'create',
        canonicalName: 'create_automation',
        phase: 'NATIVE_TOOL_PHASE_WAITING_APPROVAL',
        automation: { action: 'create', automationId: 'auto-1', title: '每日巡检', scheduleSummary: '每天 09:00' },
      })!,
      normalizeToolInvocationMeta({
        origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
        nativeDomain: 'NATIVE_TOOL_DOMAIN_SESSION_META',
        nativeAction: 'request_archive',
        canonicalName: 'request_session_archive',
        phase: 'NATIVE_TOOL_PHASE_WAITING_APPROVAL',
        sessionMeta: { action: 'request_archive' },
      })!,
    ];

    for (const toolMeta of highRiskMetas) {
      const approval = makeApproval({ toolMeta });
      expect(isStrictDisallowAlwaysApproval(approval)).toBe(true);
      expect(extractApprovalPreview(approval).disallowAlways).toBe(true);
    }

    const renameApproval = makeApproval({
      toolMeta: normalizeToolInvocationMeta({
        origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
        nativeDomain: 'NATIVE_TOOL_DOMAIN_SESSION_META',
        nativeAction: 'propose_rename',
        canonicalName: 'verdor_propose_project_rename',
        sessionMeta: { action: 'propose_rename', proposedName: '架构重构' },
      }),
    });
    expect(isStrictDisallowAlwaysApproval(renameApproval)).toBe(false);

    const browserApproval = makeApproval({
      toolMeta: normalizeToolInvocationMeta({
        origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
        nativeDomain: 'NATIVE_TOOL_DOMAIN_BROWSER',
        nativeAction: 'click',
        browser: { action: 'BROWSER_TOOL_ACTION_CLICK', displayHost: 'verdor.dev', targetLabel: '确认' },
      }),
    });
    expect(isStrictDisallowAlwaysApproval(browserApproval)).toBe(false);

    expect(
      isStrictDisallowAlwaysApproval(makeApproval({ toolName: 'verdor_computer_act', toolMeta: null })),
    ).toBe(true);
    expect(
      isStrictDisallowAlwaysApproval(makeApproval({ toolName: 'create_automation', toolMeta: null })),
    ).toBe(true);
  });

  it('COMPUTER 审批预览严格执行 C5 脱敏（prettyInput 为 null 且不泄露敏感参数）', () => {
    const approval = makeApproval({
      inputJson: JSON.stringify({ text: 'SECRET_OTP_123456', coordinates: [100, 200] }),
      toolMeta: normalizeToolInvocationMeta({
        origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
        nativeDomain: 'NATIVE_TOOL_DOMAIN_COMPUTER',
        nativeAction: 'act',
        computer: { action: 'COMPUTER_TOOL_ACTION_ACT', actCategory: 'type', appDisplayName: 'Notes', redacted: true },
      }),
    });
    const preview = extractApprovalPreview(approval);
    expect(preview.prettyInput).toBeNull();
    expect(preview.commandOrTarget).toContain('Notes');
    expect(preview.commandOrTarget).not.toContain('SECRET_OTP_123456');
  });

  it('识别扩展插件与外部 MCP 来源徽标并在 ApprovalItem 中精准呈现或隐藏「始终允许」', () => {
    const pluginApproval = makeApproval({
      approvalId: 'apr-plugin',
      toolName: 'plugin__verdor-github__create_issue',
      inputJson: '{"title":"修复构建"}',
      toolMeta: normalizeToolInvocationMeta({
        origin: 'TOOL_ORIGIN_VERDOR_PLUGIN',
        nativeDomain: 'NATIVE_TOOL_DOMAIN_PLUGIN',
        nativeAction: 'create_issue',
        canonicalName: 'create_issue',
        serverId: 'verdor-github',
        plugin: { pluginId: 'verdor-github', pluginDisplayName: 'GitHub 协作', toolName: 'create_issue' },
      }),
    });
    const pluginPreview = extractApprovalPreview(pluginApproval);
    expect(pluginPreview.sourceLabel).toContain('GitHub 协作');
    expect(Boolean(pluginPreview.disallowAlways)).toBe(false);

    const extMcpApproval = makeApproval({
      approvalId: 'apr-mcp',
      toolName: 'mcp__linear__create_issue',
      inputJson: '{"title":"跟踪缺陷"}',
      toolMeta: normalizeToolInvocationMeta({
        origin: 'TOOL_ORIGIN_EXTERNAL_MCP',
        nativeDomain: 'NATIVE_TOOL_DOMAIN_UNSPECIFIED',
        nativeAction: 'create_issue',
        canonicalName: 'create_issue',
        serverId: 'linear',
      }),
    });
    const extPreview = extractApprovalPreview(extMcpApproval);
    expect(extPreview.sourceLabel).toContain('linear');
    expect(Boolean(extPreview.disallowAlways)).toBe(false);

    const pluginHtml = renderToStaticMarkup(
      React.createElement(ApprovalItem, {
        approval: pluginApproval,
        variant: 'rim',
        showConnector: false,
        isPrimaryShortcutTarget: true,
        onDecide: vi.fn(),
      }),
    );
    expect(pluginHtml).toContain('data-slot="approval-source-badge"');
    expect(pluginHtml).toContain('GitHub 协作');
    expect(pluginHtml).toContain('本会话始终允许');

    const automationHtml = renderToStaticMarkup(
      React.createElement(ApprovalItem, {
        approval: makeApproval({
          approvalId: 'apr-auto',
          toolMeta: normalizeToolInvocationMeta({
            origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
            nativeDomain: 'NATIVE_TOOL_DOMAIN_AUTOMATION',
            nativeAction: 'create',
            canonicalName: 'create_automation',
            automation: { action: 'create', automationId: 'auto-2', title: '夜间回归', scheduleSummary: '每天 02:00' },
          }),
        }),
        variant: 'rim',
        showConnector: false,
        isPrimaryShortcutTarget: true,
        onDecide: vi.fn(),
      }),
    );
    expect(automationHtml).not.toContain('本会话始终允许');
    expect(automationHtml).toContain('夜间回归');
  });
});
