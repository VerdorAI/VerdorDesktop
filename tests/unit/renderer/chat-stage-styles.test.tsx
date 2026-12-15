import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import type { HarnessInfo__Output } from '@shared/types/index';
import { classifyActivityStep, type TimelineTurn } from '@/entities/timeline';
import {
  ActivityTimeline,
  LiveActivitySvg,
  LivingHeartbeatCard,
  MessageTurn,
  TelemetryCapsule,
  TimelineStep,
  WorkRimBar,
} from '@/features/chat-timeline';
import { ModelConfigPopover } from '@/features/composer/ModelConfigPopover';
import { PermissionModePopover } from '@/features/composer/PermissionModePopover';
import {
  buildProviderCatalog,
  enrichConfigOptionsWithResolvedMetadata,
  mergeWarmedConfigOptions,
  resolveEffectiveEffortOption,
  type SessionConfigOption,
} from '@/features/composer/providerCatalog';
import { AppearanceSection } from '@/features/settings/sections/AppearanceSection';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { sanitizePreferences } from '../../../src/main/storage/store-sanitize';

const SAMPLE_HARNESSES: readonly HarnessInfo__Output[] = [
  {
    kind: 'HARNESS_KIND_CLAUDE_CODE',
    displayName: 'Claude Code',
    available: true,
    version: '1.0.24',
    binaryPath: '/usr/local/bin/claude',
    detail: '',
  } as unknown as HarnessInfo__Output,
  {
    kind: 'HARNESS_KIND_CODEX',
    displayName: 'Codex',
    available: true,
    version: '0.42.0',
    binaryPath: '/usr/local/bin/codex',
    detail: 'auth required',
  } as unknown as HarnessInfo__Output,
  {
    kind: 'HARNESS_KIND_PI',
    displayName: 'Pi',
    available: false,
    version: '',
    binaryPath: '',
    detail: '当前设备未检测到 pi 可执行文件',
  } as unknown as HarnessInfo__Output,
];

const SAMPLE_CONFIG_OPTIONS: readonly SessionConfigOption[] = [
  {
    id: 'model',
    name: '模型',
    category: 'model',
    kind: 'select',
    currentValue: 'claude-sonnet-4-5',
    choices: [
      {
        value: 'claude-sonnet-4-5',
        label: 'Claude Sonnet 4.5',
        meta: '200K 上下文 · 均衡编码与工具调用',
        providerId: 'anthropic',
      },
      {
        value: 'claude-opus-4-5',
        label: 'Claude Opus 4.5',
        meta: '200K 上下文 · 复杂架构与深度推理',
        providerId: 'anthropic',
      },
    ],
  },
  {
    id: 'thought_level',
    name: '思考深度',
    category: 'thought_level',
    kind: 'select',
    currentValue: 'high',
    choices: [
      { value: 'low', label: '轻度' },
      { value: 'medium', label: '标准' },
      { value: 'high', label: '深度' },
      { value: 'max', label: '极深' },
    ],
  },
  {
    id: 'speed',
    name: '响应速度',
    category: 'speed',
    kind: 'select',
    currentValue: 'standard',
    choices: [
      { value: 'standard', label: '标准' },
      { value: 'fast', label: '极速' },
    ],
  },
  {
    id: 'mode',
    name: '执行权限',
    category: 'mode',
    kind: 'select',
    currentValue: 'default',
    choices: [
      { value: 'default', label: '按需确认' },
      { value: 'accept_edits', label: '自动编辑' },
      { value: 'plan', label: '仅规划' },
      { value: 'yolo', label: '完全托管 (YOLO)' },
    ],
  },
];

const SAMPLE_RUNNING_TURN: TimelineTurn = {
  turnId: 'turn-live-1',
  status: 'running',
  startedUnixMs: Date.now() - 12_000,
  items: [
    {
      id: 'u-1',
      kind: 'user',
      turnId: 'turn-live-1',
      text: '请重构对话主区样式并保留悬浮卡片',
      timestampUnixMs: Date.now() - 12_000,
    },
    {
      id: 'tool-tc-1',
      kind: 'tool_call',
      turnId: 'turn-live-1',
      toolCallId: 'tc-1',
      toolName: 'edit_file',
      inputJson: '{"path":"src/index.ts"}',
      output: '',
      isError: false,
      status: 'running',
      timestampUnixMs: Date.now() - 4_000,
      diffStats: { added: 18, removed: 4 },
      activity: {
        verb: 'edit',
        verbLabel: { active: '编辑中', done: '已编辑' },
        target: 'src/index.ts',
        filePath: 'src/index.ts',
        diffStats: { added: 18, removed: 4 },
      },
    },
  ],
};

describe('0019 Chat Stage Styles, LiveActivitySvg & Magnetic Rail Provider Popover', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
    useSessionStore.getState().reset();
  });

  afterEach(() => {
    useUiStore.getState().reset();
    useSessionStore.getState().reset();
  });

  it('sanitizes chatStageStyle whitelist in main process store-sanitize', () => {
    const defaults = {
      lastMode: null,
      lastWorkspaceRoot: '/tmp',
      sidebarWidth: 264,
      terminalHeight: 240,
      terminalOpen: false,
      clientId: 'cli-1',
    };
    const valid = sanitizePreferences({ chatStageStyle: 'precision-workbench' }, defaults);
    expect(valid.chatStageStyle).toBe('precision-workbench');

    const invalid = sanitizePreferences(
      { chatStageStyle: 'unknown-style' as unknown as 'quiet-tactile' },
      defaults,
    );
    expect(invalid.chatStageStyle).toBeUndefined();
  });

  it('renders LiveActivitySvg across all phases (including 0052 reading/editing/running/writing) and respects reduced motion', () => {
    const phases = [
      'tool',
      'thinking',
      'reading',
      'editing',
      'running',
      'writing',
      'approval',
      'stalled',
      'idle',
    ] as const;
    for (const phase of phases) {
      const html = renderToStaticMarkup(<LiveActivitySvg phase={phase} />);
      expect(html).toContain('data-slot="live-activity-svg"');
      expect(html).toContain(`data-phase="${phase}"`);
      expect(html).toContain('data-animated="true"');
    }

    useUiStore.getState().setMotionMode('reduced');
    const pausedHtml = renderToStaticMarkup(<LiveActivitySvg phase="tool" />);
    expect(pausedHtml).toContain('data-animated="false"');
  });

  it('renders streamlined Magnetic Rail trigger capsule without provider prefix or boxed effort label', () => {
    const providers = buildProviderCatalog(SAMPLE_HARNESSES);
    const claude = providers.find((p) => p.harnessKind === 'HARNESS_KIND_CLAUDE_CODE')!;
    const triggerHtml = renderToStaticMarkup(
      <ModelConfigPopover
        mode="welcome"
        provider={claude}
        providers={providers}
        configOptions={SAMPLE_CONFIG_OPTIONS}
      />,
    );

    expect(triggerHtml).toContain('data-slot="model-config-trigger"');
    expect(triggerHtml).toContain('Claude Sonnet 4.5');
    expect(triggerHtml).toContain('High');
    // 触发胶囊内部不再拼接 "Claude Code ·"，仅在 aria-label 保留完整可读上下文
    expect(triggerHtml).not.toContain('>Claude Code<');
    // Effort 文本采用无框纯文本样式，不含背景胶囊圆角类
    expect(triggerHtml).not.toContain('bg-background/80 px-1.5');
  });

  it('renders Style A WorkRimBar, Style B LivingHeartbeatCard & editorial journal, Style C TelemetryCapsule & segmented permissions', () => {
    useSessionStore.setState((prev) => ({
      ...prev,
      activeSessionId: 'sess-live-1',
      activeTurn: SAMPLE_RUNNING_TURN,
      view: {
        ...prev.view,
        activeTurn: SAMPLE_RUNNING_TURN,
        lastFrameReceivedUnixMs: Date.now() - 500,
      },
    }));

    // Style A: WorkRimBar（edit_file 工具运行期精准推导为 editing 阶段）
    const rimHtml = renderToStaticMarkup(<WorkRimBar />);
    expect(rimHtml).toContain('data-slot="work-rim-bar"');
    expect(rimHtml).toContain('data-phase="editing"');
    expect(rimHtml).toContain('正在编辑');

    // Style B: LivingHeartbeatCard + editorial collapsible journal
    const toolNode = SAMPLE_RUNNING_TURN.items[1] as Extract<
      TimelineTurn['items'][number],
      { kind: 'tool_call' }
    >;
    const styleBHtml = renderToStaticMarkup(
      <>
        <ActivityTimeline nodes={[toolNode]} chatStageStyle="editorial-study" isTurnActive />
        <LivingHeartbeatCard />
      </>,
    );
    expect(styleBHtml).toContain('data-slot="editorial-journal-toggle"');
    expect(styleBHtml).toContain('data-slot="living-heartbeat-card"');
    expect(styleBHtml).toContain('data-slot="living-heartbeat-strip"');

    // Style C: TelemetryCapsule + Precision timecode gutter + numbered step cards + inline 4-segment permissions
    const styleCHtml = renderToStaticMarkup(
      <>
        <TelemetryCapsule />
        <MessageTurn
          turn={SAMPLE_RUNNING_TURN}
          isActiveTurn
          chatStageStyle="precision-workbench"
          livePhase="tool"
        />
        <PermissionModePopover
          mode="chat"
          variant="segmented"
          providerId="claude-code"
          configOptions={SAMPLE_CONFIG_OPTIONS}
        />
      </>,
    );
    expect(styleCHtml).toContain('data-slot="telemetry-capsule"');
    expect(styleCHtml).toContain('data-slot="precision-timecode-gutter"');
    expect(styleCHtml).toContain('data-slot="precision-step-card"');
    expect(styleCHtml).toContain('data-slot="composer-permission-segmented"');
    expect(styleCHtml).toContain('按需');
    expect(styleCHtml).toContain('自动编辑');
    expect(styleCHtml).toContain('仅规划');
    expect(styleCHtml).toContain('完全权限');
    expect(styleCHtml).not.toContain('YOLO');
  });

  it('exposes chatStageStyle segmented control in AppearanceSection and updates store state', () => {
    const html = renderToStaticMarkup(<AppearanceSection />);
    expect(html).toContain('data-slot="settings-chat-stage-style"');
    expect(html).toContain('对话主区样式');
    expect(html).toContain('静谧裱框');
    expect(html).toContain('书斋宣纸');
    expect(html).toContain('精密手账');

    useUiStore.getState().setChatStageStyle('editorial-study');
    expect(useUiStore.getState().chatStageStyle).toBe('editorial-study');
    useUiStore.getState().setChatStageStyle('precision-workbench');
    expect(useUiStore.getState().chatStageStyle).toBe('precision-workbench');
  });

  it('BUG 0019: constrains ModelConfigPopover detail pane height and backfills missing effort choices', () => {
    const resolvedFromModel = resolveEffectiveEffortOption([
      {
        id: 'model',
        name: '模型',
        category: 'model',
        kind: 'select',
        currentValue: 'gemini-4-hydrogen',
        choices: [
          {
            value: 'gemini-4-hydrogen',
            label: 'Gemini 4 Hydrogen',
            reasoning: true,
            reasoningEfforts: ['low', 'medium', 'high', 'max'],
          },
        ],
      },
      {
        id: 'thought_level',
        name: '思考深度',
        category: 'thought_level',
        kind: 'select',
        currentValue: 'high',
        choices: [],
      },
    ]);
    expect(resolvedFromModel?.choices?.map((c) => c.value)).toEqual([
      'low',
      'medium',
      'high',
      'max',
    ]);

    const resolvedFromCurrent = resolveEffectiveEffortOption([
      {
        id: 'thought_level',
        name: '思考深度',
        category: 'thought_level',
        kind: 'select',
        currentValue: 'high',
        choices: [],
      },
    ]);
    expect(resolvedFromCurrent?.choices?.map((c) => c.value)).toEqual(['high']);

    const resolvedMap = new Map([
      [
        'google::gemini-4-hydrogen',
        {
          matched: true,
          matchedProvider: 'google',
          queryModelId: 'gemini-4-hydrogen',
          model: {
            id: 'gemini-4-hydrogen',
            name: 'Gemini 4 Hydrogen',
            contextWindow: 1_048_576,
            maxOutputTokens: 65_536,
            reasoning: true,
            reasoningEfforts: ['low', 'medium', 'high'],
          },
        },
      ],
    ]);
    const enriched = enrichConfigOptionsWithResolvedMetadata(
      [
        {
          id: 'model',
          name: '模型',
          category: 'model',
          kind: 'select',
          currentValue: 'gemini-4-hydrogen',
          choices: [{ value: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', providerId: 'google' }],
        },
        {
          id: 'thought_level',
          name: '思考深度',
          category: 'thought_level',
          kind: 'select',
          currentValue: 'high',
          choices: [],
        },
      ],
      resolvedMap as never,
      'google',
    );
    const enrichedEffort = enriched.find((o) => o.category === 'thought_level');
    expect(enrichedEffort?.choices?.map((c) => c.value)).toEqual(['low', 'medium', 'high']);
  });

  it('BUG 0018: renders warmup indicator on ModelConfigPopover and merges warmed options cleanly', () => {
    const providers = buildProviderCatalog(SAMPLE_HARNESSES);
    const claude = providers.find((p) => p.harnessKind === 'HARNESS_KIND_CLAUDE_CODE')!;

    const warmingTriggerHtml = renderToStaticMarkup(
      <ModelConfigPopover
        mode="welcome"
        provider={claude}
        providers={providers}
        configOptions={[]}
        warmingUp
      />,
    );
    expect(warmingTriggerHtml).toContain('正在获取模型…');
    expect(warmingTriggerHtml).toContain('data-slot="model-config-warmup-spinner"');

    const fresh: SessionConfigOption[] = [
      {
        id: 'model',
        name: '模型',
        category: 'model',
        kind: 'select',
        currentValue: 'model-new-default',
        choices: [
          { value: 'model-new-default', label: 'New Default' },
          { value: 'model-kept', label: 'Kept Model' },
        ],
      },
      {
        id: 'thought_level',
        name: '思考深度',
        category: 'thought_level',
        kind: 'select',
        currentValue: 'medium',
        choices: [
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' },
        ],
      },
    ];
    const prev: SessionConfigOption[] = [
      {
        id: 'model',
        name: '模型',
        category: 'model',
        kind: 'select',
        currentValue: 'model-kept',
        choices: [{ value: 'model-kept', label: 'Kept Model' }],
      },
      {
        id: 'thought_level',
        name: '思考深度',
        category: 'thought_level',
        kind: 'select',
        currentValue: 'removed-level',
        choices: [{ value: 'removed-level', label: 'Removed' }],
      },
    ];
    const merged = mergeWarmedConfigOptions(fresh, prev);
    expect(merged.find((o) => o.id === 'model')?.currentValue).toBe('model-kept');
    expect(merged.find((o) => o.id === 'thought_level')?.currentValue).toBe('medium');
  });

  it('renders relative/absolute file path instead of raw tool name for read/edit TimelineStep (BUG 0021)', () => {
    const mountDoc = {
      mountId: 'm-doc',
      repoId: 'r-doc',
      mountAlias: 'VerdorDocument',
      originRootPath: '/Users/dev/VerdorDocument',
      activeTargetPath: '/Users/dev/VerdorDocument',
      activeWorktreeBranch: 'main',
      status: 'active',
    };
    const mountDesktop = {
      mountId: 'm-desk',
      repoId: 'r-desk',
      mountAlias: 'VerdorDesktop',
      originRootPath: '/Users/dev/VerdorDesktop',
      activeTargetPath: '/Users/dev/VerdorDesktop',
      activeWorktreeBranch: 'main',
      status: 'active',
    };

    // 1. 单挂载会话：显示相对路径，绝不显示 read_file
    useProjectStore.setState({
      projectsById: {
        'proj-single': {
          projectId: 'proj-single',
          displayName: 'VerdorDocument',
          projectionDir: '/Users/dev/.verdor/daemon/p/aaaa1111',
          layoutMode: 'single',
          mounts: [mountDoc],
        } as never,
      },
    });
    useSessionStore.setState({
      view: {
        ...useSessionStore.getState().view,
        session: {
          sessionId: 'sess-doc',
          projectId: 'proj-single',
          mountedRepos: [mountDoc],
          effectiveCwd: '/Users/dev/.verdor/daemon/p/aaaa1111',
          workspaceRoot: '/Users/dev/VerdorDocument',
        } as never,
      },
    });

    const readInput = JSON.stringify({ Path: '/Users/dev/VerdorDocument/bugs/README.md' });
    const singleHtml = renderToStaticMarkup(
      <TimelineStep
        step={{
          kind: 'tool_call',
          item: {
            id: 'tool-read-1',
            kind: 'tool_call',
            turnId: 't-1',
            toolCallId: 'tc-read-1',
            toolName: 'read_file',
            inputJson: readInput,
            output: '',
            isError: false,
            status: 'completed',
            durationMs: 3,
            timestampUnixMs: Date.now(),
            activity: classifyActivityStep('read_file', readInput),
          },
        }}
        showConnector={false}
        enterDelayMs={null}
      />,
    );
    expect(singleHtml).toContain('已读取');
    expect(singleHtml).toContain('bugs/README.md');
    expect(singleHtml).not.toContain('>read_file<');

    expect(singleHtml).not.toContain('data-slot="mount-label"');
    // 2. 多挂载会话：独立仓库标签，不污染路径或命令正文。
    useProjectStore.setState({
      projectsById: {
        'proj-multi': {
          projectId: 'proj-multi',
          displayName: 'Multi',
          projectionDir: '/Users/dev/.verdor/daemon/p/bbbb2222',
          layoutMode: 'multi',
          mounts: [mountDoc, mountDesktop],
        } as never,
      },
    });
    useSessionStore.setState({
      view: {
        ...useSessionStore.getState().view,
        session: {
          sessionId: 'sess-multi',
          projectId: 'proj-multi',
          mountedRepos: [mountDoc, mountDesktop],
          effectiveCwd: '/Users/dev/.verdor/daemon/p/bbbb2222',
          workspaceRoot: '/Users/dev/VerdorDocument',
        } as never,
      },
    });

    const multiHtml = renderToStaticMarkup(
      <TimelineStep
        step={{
          kind: 'tool_call',
          item: {
            id: 'tool-read-2',
            kind: 'tool_call',
            turnId: 't-1',
            toolCallId: 'tc-read-2',
            toolName: 'read_file',
            inputJson: readInput,
            output: '',
            isError: false,
            status: 'completed',
            durationMs: 4,
            timestampUnixMs: Date.now(),
            activity: classifyActivityStep('read_file', readInput),
          },
        }}
        showConnector={false}
        enterDelayMs={null}
      />,
    );
    expect(multiHtml).toContain('data-slot="mount-label"');
    expect(multiHtml).toContain('>VerdorDocument</span>');
    expect(multiHtml).toContain('>bugs/README.md</bdi>');
    expect(multiHtml).not.toContain('[VerdorDocument]');
    const renderRunning = (toolName: string, args: Record<string, string>) => {
      const inputJson = JSON.stringify(args);
      return renderToStaticMarkup(<TimelineStep
        step={{ kind: 'tool_call', item: {
          id: 'running', kind: 'tool_call', turnId: 't-1', toolCallId: 'tc',
          toolName, inputJson, output: '', isError: false, status: 'running',
          timestampUnixMs: 1, activity: classifyActivityStep(toolName, inputJson),
        } }}
        showConnector={false} enterDelayMs={null}
      />);
    };
    const path = 'VerdorDesktop/src/main.ts';
    for (const tool of ['edit', 'write', 'read', 'apply_patch']) {
      const html = renderRunning(tool, { path });
      expect(html).toContain('data-slot="live-file-target"');
      expect(html).toContain('>VerdorDesktop</span>');
      expect(html).toContain('>src/main.ts</bdi>');
      expect(html).toContain('/Users/dev/VerdorDesktop/src/main.ts');
    }
    const grep = renderRunning('grep', { path, pattern: '[test]' });
    expect(grep).toContain('>VerdorDesktop</span>');
    expect(grep).toContain('>[test]</span>');
    expect(renderRunning('list_dir', { directory: 'VerdorDesktop/src' })).toContain('>src</span>');
    expect(renderRunning('bash', { cwd: 'VerdorDesktop', command: 'pnpm test' })).toContain('>VerdorDesktop</span>');
    expect(renderRunning('bash', { command: 'echo VerdorDesktop/src' })).not.toContain('mount-label');
    expect(renderRunning('grep', { pattern: path })).not.toContain('mount-label');
    expect(renderRunning('edit', {})).not.toContain('live-file-target');

    const externalInput = JSON.stringify({ Path: '/tmp/outside/report.md' });
    const externalHtml = renderToStaticMarkup(
      <TimelineStep
        step={{
          kind: 'tool_call',
          item: {
            id: 'tool-edit-ext',
            kind: 'tool_call',
            turnId: 't-1',
            toolCallId: 'tc-edit-ext',
            toolName: 'edit_file',
            inputJson: externalInput,
            output: '',
            isError: false,
            status: 'completed',
            durationMs: 5,
            timestampUnixMs: Date.now(),
            activity: classifyActivityStep('edit_file', externalInput),
          },
        }}
        showConnector={false}
        enterDelayMs={null}
      />,
    );
    expect(externalHtml).toContain('已编辑');
    expect(externalHtml).toContain('/tmp/outside/report.md');
    expect(externalHtml).not.toContain('>edit_file<');

    // 3. 空入参回退场景：绝不展示原始工具名 read_file，也不渲染无效的右侧预览按钮
    const emptyHtml = renderToStaticMarkup(
      <TimelineStep
        step={{
          kind: 'tool_call',
          item: {
            id: 'tool-read-empty',
            kind: 'tool_call',
            turnId: 't-1',
            toolCallId: 'tc-read-empty',
            toolName: 'read_file',
            inputJson: '{}',
            output: '',
            isError: false,
            status: 'completed',
            durationMs: 2,
            timestampUnixMs: Date.now(),
            activity: classifyActivityStep('read_file', '{}'),
          },
        }}
        showConnector={false}
        enterDelayMs={null}
      />,
    );
    expect(emptyHtml).toContain('已读取');
    expect(emptyHtml).not.toContain('read_file');
    expect(emptyHtml).not.toContain('data-open-file="true"');

    useProjectStore.setState({ projectsById: {} });
  });
});
