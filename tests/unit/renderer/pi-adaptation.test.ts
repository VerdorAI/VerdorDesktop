import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const previewCardMockState = vi.hoisted(() => ({ renderPopup: true }));

vi.mock('@base-ui/react/preview-card', () => ({
  PreviewCard: {
    Root: ({ children }: { children?: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    Trigger: ({ children }: { children?: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    Portal: ({ children }: { children?: React.ReactNode }) =>
      previewCardMockState.renderPopup
        ? React.createElement(React.Fragment, null, children)
        : null,
    Positioner: ({ children }: { children?: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    Popup: ({
      children,
      ...rest
    }: { children?: React.ReactNode } & Record<string, unknown>) =>
      React.createElement('div', rest, children),
  },
}));

vi.mock('@base-ui/react/popover', () => ({
  Popover: {
    Root: ({
      children,
      defaultOpen,
    }: {
      children?: React.ReactNode;
      defaultOpen?: boolean;
    }) => React.createElement('div', { 'data-popover-open': defaultOpen ? 'true' : 'false' }, children),
    Trigger: ({
      children,
      render: _render,
      ...rest
    }: { children?: React.ReactNode; render?: React.ReactNode } & Record<string, unknown>) =>
      React.createElement('button', rest, children),
    Portal: ({ children }: { children?: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    Positioner: ({ children }: { children?: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    Popup: ({
      children,
      ...rest
    }: { children?: React.ReactNode } & Record<string, unknown>) =>
      React.createElement('div', rest, children),
  },
}));

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return {
    ...actual,
    create: createLive,
  };
});

import type {
  HarnessConfigSummary__Output,
  HarnessInfo__Output,
  PendingApproval__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import { normalizeHarnessInfo } from '@shared/types/index';
import {
  evaluateHarnessCapabilities,
  evaluateHarnessFeature,
} from '@/entities/harness/capabilities';
import {
  applySessionFrame,
  createEmptySessionViewState,
} from '@/entities/timeline/index';
import { ApprovalItem } from '@/features/approval/ApprovalItem';
import {
  buildMergedSlashCommands,
  groupSlashCommands,
  SlashCommandListContent,
} from '@/features/composer/SlashCommandPopover';
import { ModelConfigPopover } from '@/features/composer/ModelConfigPopover';
import {
  formatEffortTriggerLabel,
  normalizeThinkingLevel,
  type NamedProviderEntry,
  restorePiModelChoices,
  type SessionConfigOption,
} from '@/features/composer/providerCatalog';
import { HarnessIsolationPanel } from '@/features/harness-config/HarnessIsolationPanel';
import { SessionDetailHoverCard } from '@/features/sidebar/SessionDetailHoverCard';
import { setVerdorClientForTests } from '@/platform';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { makeFrame, makeSessionSummary } from './helpers/timeline-fixtures';

const PI_READY_HARNESS: HarnessInfo__Output = normalizeHarnessInfo({
  kind: 'HARNESS_KIND_PI',
  id: 'pi',
  displayName: 'Pi Coding Agent',
  available: true,
  version: '1.7.0',
  unavailableReason: '',
  protocol: 'rpc',
  capabilities: {
    supportsSteer: true,
    supportsFollowUp: true,
    supportsApprovalRewrite: true,
    supportsCheckpointUndo: false,
    usesCoreModelCatalog: false,
    supportsSessionResume: true,
    supportsStreaming: true,
    supportsToolApproval: true,
    supportsSkillIsolation: true,
    supportsMcpOverride: true,
    supportsSessionFork: true,
    supportsQueueControl: true,
    supportsStructuredUiPrompt: true,
    supportsConversationRollback: false,
  },
});

function makeApproval(
  overrides: Partial<PendingApproval__Output> = {},
): PendingApproval__Output {
  return {
    approvalId: 'apr-pi-1',
    sessionId: 'sess-pi-1',
    turnId: 'turn-1',
    toolCallId: 'tc-1',
    toolName: 'bash',
    inputJson: '{"command":"ls -la"}',
    reason: '需要确认执行终端命令',
    supportsRewrite: false,
    createdUnixMs: '1765000000000',
    originSessionId: '',
    syncProjectIds: [],
    expandsParentScope: false,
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
    ...overrides,
  };
}

afterEach(() => {
  setVerdorClientForTests(null);
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
  vi.restoreAllMocks();
});

describe('Pi 1.7.0 full adaptation (Wave 2A)', () => {
  it('evaluates multimodal and sessionFork capabilities accurately for Pi', () => {
    const summary = evaluateHarnessCapabilities(PI_READY_HARNESS);
    expect(summary.features.multimodal.supported).toBe(true);
    expect(summary.features.sessionFork.supported).toBe(true);
    expect(summary.features.steer.supported).toBe(true);
    expect(summary.features.followUp.supported).toBe(true);

    const noFork = evaluateHarnessFeature(
      {
        ...PI_READY_HARNESS,
        capabilities: {
          ...PI_READY_HARNESS.capabilities!,
          supportsSessionFork: false,
        },
      },
      'sessionFork',
    );
    expect(noFork.supported).toBe(false);
    expect(noFork.badge).toBe('degraded');
  });

  it('preserves all 7 thinking depth levels and keeps xhigh trigger label contract', () => {
    const levels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
    for (const level of levels) {
      expect(normalizeThinkingLevel(level)).toBe(level);
    }
    expect(normalizeThinkingLevel('MINIMAL')).toBe('minimal');
    expect(formatEffortTriggerLabel('xhigh', '超高')).toBe('Max');
  });

  it('restores Pi model choices while keeping effort and hiding legacy runtime controls', () => {
    const piProvider: NamedProviderEntry = {
      providerId: 'pi',
      displayName: 'Pi Coding Agent',
      transportLabel: 'rpc',
      harnessKind: 'HARNESS_KIND_PI',
      available: true,
      authStatus: 'ready',
      usesCoreModelCatalog: false,
      summary: 'Pi',
      capabilities: {
        supportsDynamicConfig: true,
        supportsPlan: true,
        supportsElicitation: false,
        supportsMultimodalImage: true,
        supportsSlashCommands: true,
        supportsSteer: true,
        supportsFollowUp: true,
        supportsCheckpointUndo: false,
        supportsSessionResume: true,
        supportsStreaming: true,
        supportsToolApproval: true,
        supportsModelCatalog: false,
        supportsSkillIsolation: true,
        supportsMcpOverride: true,
      },
      configOptions: [],
    };

    const configOptions: SessionConfigOption[] = [
      {
        id: 'model',
        name: 'Model',
        category: 'model',
        kind: 'select',
        currentValue: 'anthropic/claude-sonnet-4-5',
        choices: [
          {
            value: 'anthropic/claude-sonnet-4-5',
            label: 'Claude Sonnet 4.5',
          },
        ],
        currentBool: false,
      },
      {
        id: 'thought_level',
        name: '思考深度',
        category: 'thought_level',
        kind: 'select',
        currentValue: 'minimal',
        choices: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map((v) => ({
          value: v,
          label: v,
        })),
        currentBool: false,
      },
      {
        id: 'steering_mode',
        name: '引导队列',
        category: '_custom',
        kind: 'select',
        currentValue: 'all',
        choices: [
          { value: 'all', label: '批量合并' },
          { value: 'one-at-a-time', label: '逐条发送' },
        ],
        currentBool: false,
      },
      {
        id: 'follow_up_mode',
        name: '追问队列',
        category: '_custom',
        kind: 'select',
        currentValue: 'all',
        choices: [{ value: 'all', label: '批量合并' }],
        currentBool: false,
      },
      {
        id: 'auto_compaction',
        name: '自动压缩',
        category: '_custom',
        kind: 'boolean',
        currentValue: 'true',
        choices: [],
        currentBool: true,
      },
    ];

    const model = configOptions[0]!;
    const restored = restorePiModelChoices(configOptions, [
      {
        ...model,
        currentValue: 'other/model',
        choices: [...(model.choices ?? []), { value: 'other/model', label: 'Other Model' }],
      },
    ]);
    expect(restored[0]?.currentValue).toBe(model.currentValue);
    expect(restored[0]?.choices).toHaveLength(2);
    const visitTree = (
      node: React.ReactNode,
      inspect: (props: Record<string, unknown>) => void,
    ) => {
      React.Children.forEach(node, (child) => {
        if (!React.isValidElement<Record<string, unknown>>(child)) return;
        inspect(child.props);
        visitTree(child.props.children as React.ReactNode, inspect);
      });
    };

    let effortLabels: string[] = [];
    let step = 0;
    function PiProbe() {
      const tree = ModelConfigPopover({
        mode: 'chat',
        sessionId: 'sess-pi-1',
        provider: piProvider,
        configOptions: restored,
        defaultOpen: true,
      });
      let triggerOnClick: (() => void) | undefined;
      const foundLabels: string[] = [];
      visitTree(tree as React.ReactNode, (props) => {
        if (props['data-slot'] === 'effort-cycle-trigger') {
          triggerOnClick = props.onClick as (() => void) | undefined;
        }
        if (props['data-slot'] === 'effort-choice-btn' && typeof props.children === 'string') {
          foundLabels.push(props.children);
        }
      });
      if (step === 0 && triggerOnClick) {
        triggerOnClick();
      } else if (step === 1) {
        effortLabels = foundLabels;
      }
      step += 1;
      return null;
    }
    renderToStaticMarkup(React.createElement(PiProbe));
    expect(effortLabels).toEqual(expect.arrayContaining(['Minimal', 'XHigh', 'Max']));

    const html = renderToStaticMarkup(
      React.createElement(ModelConfigPopover, {
        mode: 'chat',
        sessionId: 'sess-pi-1',
        provider: piProvider,
        configOptions: restored,
        defaultOpen: true,
      }),
    );

    expect(html).toContain('data-slot="effort-cycle-trigger"');
    expect(html).toContain('Other Model');
    expect(html).not.toContain('data-slot="model-config-section-custom-selects"');
    expect(html).not.toContain('引导队列');
    expect(html).not.toContain('追问队列');
    expect(html).not.toContain('自动压缩');
  });

  it('groups slash commands by source (verdor / skill / prompt / extension) with aligned keyboard order', () => {
    const merged = buildMergedSlashCommands(
      [
        {
          name: 'compact',
          description: '压缩上下文',
          usage: '/compact',
          available: true,
          unavailableReason: '',
          source: 'verdor',
        },
        {
          name: 'skill:demo',
          description: '演示技能',
          usage: '/skill:demo',
          available: true,
          unavailableReason: '',
          source: 'skill',
        },
        {
          name: 'review',
          description: '代码审查模板',
          usage: '/review [target]',
          available: true,
          unavailableReason: '',
          source: 'prompt',
        },
        {
          name: 'audit',
          description: '扩展检查',
          usage: '/audit',
          available: true,
          unavailableReason: '',
          source: 'extension',
        },
      ],
      PI_READY_HARNESS,
      PI_READY_HARNESS.capabilities,
      [],
    );

    const { sections, ordered } = groupSlashCommands(merged);
    expect(sections.map((s) => s.key)).toEqual(['commands', 'skills', 'prompts', 'extensions']);
    expect(ordered.map((c) => c.name)).toEqual([
      'compact',
      'clear-draft',
      'undo',
      'redo',
      'skill:demo',
      'review',
      'audit',
    ]);

    const html = renderToStaticMarkup(
      React.createElement(SlashCommandListContent, {
        commands: merged,
        activeIndex: 0,
        emptyTitle: '无可用指令',
        onSelect: vi.fn(),
      }),
    );
    expect(html).toContain('常用 · 会话指令');
    expect(html).toContain('技能快捷调用');
    expect(html).toContain('模板');
    expect(html).toContain('扩展');
    expect(html).toContain('/review');
    expect(html).toContain('/audit');
  });

  it('renders streamlined approval card without raw JSON parameter buttons and supports structured select/input/editor cards', () => {
    const cleanApprovalHtml = renderToStaticMarkup(
      React.createElement(ApprovalItem, {
        approval: makeApproval({ supportsRewrite: true }),
        variant: 'dock',
        showConnector: false,
        isPrimaryShortcutTarget: true,
        onDecide: async () => undefined,
      }),
    );
    expect(cleanApprovalHtml).toContain('data-slot="approval-panel"');
    expect(cleanApprovalHtml).toContain('rounded-xl');
    expect(cleanApprovalHtml).not.toContain('data-slot="approval-rewrite-toggle"');
    expect(cleanApprovalHtml).not.toContain('编辑参数');
    expect(cleanApprovalHtml).not.toContain('查看参数');

    const selectHtml = renderToStaticMarkup(
      React.createElement(ApprovalItem, {
        approval: makeApproval({
          interactionKind: 'select',
          options: ['方案 A', '方案 B'],
        }),
        variant: 'dock',
        showConnector: false,
        isPrimaryShortcutTarget: false,
        onDecide: async () => undefined,
      }),
    );
    expect(selectHtml).toContain('data-slot="approval-prompt-options"');
    expect(selectHtml).toContain('方案 A');
    expect(selectHtml).toContain('方案 B');

    const inputHtml = renderToStaticMarkup(
      React.createElement(ApprovalItem, {
        approval: makeApproval({
          interactionKind: 'input',
          placeholder: '请输入分支名称',
          prefill: 'feat/pi',
        }),
        variant: 'dock',
        showConnector: false,
        isPrimaryShortcutTarget: false,
        onDecide: async () => undefined,
      }),
    );
    expect(inputHtml).toContain('data-slot="approval-prompt-input"');
    expect(inputHtml).toContain('feat/pi');

    const editorHtml = renderToStaticMarkup(
      React.createElement(ApprovalItem, {
        approval: makeApproval({
          interactionKind: 'editor',
          placeholder: '多行文本',
          prefill: 'line 1',
        }),
        variant: 'dock',
        showConnector: false,
        isPrimaryShortcutTarget: false,
        onDecide: async () => undefined,
      }),
    );
    expect(editorHtml).toContain('data-slot="approval-prompt-editor"');
    expect(editorHtml).toContain('line 1');
  });

  it('renders collapsed Pi extension whitelist only in verdor_managed isolation mode', () => {
    const managedConfigs: HarnessConfigSummary__Output[] = [
      {
        kind: 'HARNESS_KIND_PI',
        enabled: true,
        binaryPath: '/usr/local/bin/pi',
        defaultPermissionMode: 'default',
        injectVerdorApi: false,
        options: { allow_extensions: 'custom-lint' },
        isolationMode: 'HARNESS_ISOLATION_MODE_VERDOR_MANAGED',
        providerId: 'pi',
        defaultAccountId: '',
        accountCount: 0,
      },
    ];
    const managedHtml = renderToStaticMarkup(
      React.createElement(HarnessIsolationPanel, {
        harnesses: [PI_READY_HARNESS],
        initialHarnessConfigs: managedConfigs,
      }),
    );
    expect(managedHtml).toContain('data-slot="pi-allow-extensions-toggle"');
    expect(managedHtml).toContain('允许加载的本机扩展');
    expect(managedHtml).not.toContain('data-slot="pi-allow-extensions-panel"');

    const passthroughConfigs: HarnessConfigSummary__Output[] = [
      {
        ...managedConfigs[0],
        isolationMode: 'HARNESS_ISOLATION_MODE_PASSTHROUGH',
      },
    ];
    const passthroughHtml = renderToStaticMarkup(
      React.createElement(HarnessIsolationPanel, {
        harnesses: [PI_READY_HARNESS],
        initialHarnessConfigs: passthroughConfigs,
      }),
    );
    expect(passthroughHtml).not.toContain('data-slot="pi-allow-extensions-toggle"');
  });

  it('shows forked source conversation title in SessionDetailHoverCard and handles queueUpdated frames', () => {
    const origin: SessionSummary__Output = makeSessionSummary({
      sessionId: 'sess-origin-1',
      title: '原始 Pi 设计探讨',
    });
    const forked: SessionSummary__Output = makeSessionSummary({
      sessionId: 'sess-fork-1',
      title: '分支方案验证',
      forkedFromSessionId: 'sess-origin-1',
      redoCount: 0,
    });

    useSessionStore.setState({ sessions: [origin, forked] });

    const hoverHtml = renderToStaticMarkup(
      React.createElement(SessionDetailHoverCard, {
        session: forked,
        displayTitle: forked.title,
        indicator: 'idle',
        children: React.createElement('div', null, forked.title),
      }),
    );
    expect(hoverHtml).toContain('data-slot="session-detail-forked-from"');
    expect(hoverHtml).toContain('分叉自');
    expect(hoverHtml).toContain('原始 Pi 设计探讨');

    let view = createEmptySessionViewState();
    const queueDefaults = {
      issues: [], issuesComplete: false, steeringIds: [],
      paused: false,
      deliveryId: '',
      deliveryState: '',
      reason: '',
      followUpIds: [],
      queueRevision: '0',
    };
    view = applySessionFrame(
      view,
      makeFrame({
        seq: '2',
        event: 'queueUpdated',
        queueUpdated: {
          ...queueDefaults,
          steering: ['优先排查测试'],
          followUp: ['顺便生成报告'],
        },
      }),
    );
    expect(view.remoteQueue).toEqual({
      ...queueDefaults,
      steering: ['优先排查测试'],
      followUp: ['顺便生成报告'],
    });

    view = applySessionFrame(
      view,
      makeFrame({
        seq: '3',
        event: 'queueUpdated',
        queueUpdated: {
          ...queueDefaults,
          steering: [],
          followUp: [],
        },
      }),
    );
    expect(view.remoteQueue).toEqual({ ...queueDefaults, steering: [], followUp: [] });
  });
});
