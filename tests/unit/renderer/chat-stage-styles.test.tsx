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
import type { TimelineTurn } from '@/entities/timeline';
import {
  ActivityTimeline,
  LiveActivitySvg,
  LivingHeartbeatCard,
  MessageTurn,
  TelemetryCapsule,
  WorkRimBar,
} from '@/features/chat-timeline';
import { ModelConfigPopover } from '@/features/composer/ModelConfigPopover';
import { PermissionModePopover } from '@/features/composer/PermissionModePopover';
import {
  buildProviderCatalog,
  type SessionConfigOption,
} from '@/features/composer/providerCatalog';
import { AppearanceSection } from '@/features/settings/sections/AppearanceSection';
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

  it('renders LiveActivitySvg across all 5 phases and respects reduced motion', () => {
    const phases = ['tool', 'thinking', 'approval', 'stalled', 'idle'] as const;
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

    // Style A: WorkRimBar
    const rimHtml = renderToStaticMarkup(<WorkRimBar />);
    expect(rimHtml).toContain('data-slot="work-rim-bar"');
    expect(rimHtml).toContain('data-phase="tool"');
    expect(rimHtml).toContain('工作中');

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
    expect(styleCHtml).toContain('YOLO');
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
});
