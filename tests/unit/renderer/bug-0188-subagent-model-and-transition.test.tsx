/**
 * BUG 0188 回归测试：SubAgent 模型全链路解析与友好展示 + SubSession/SubAgent 切换动效一致性。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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
import {
  normalizeSessionSummary,
  type SessionSummary__Output,
} from '@shared/types/index';
import { selectLiveOverviewSnapshot } from '@/entities/live-overview';
import {
  applySessionFrame,
  classifyActivityStep,
  createEmptySessionViewState,
  formatReadableModelSlug,
  formatSubagentModelPresentation,
  resolveSubagentEffectiveModel,
  selectAuthoritativeSubagentModel,
  type ExternalSubagentState,
  type ToolCallTimelineItem,
} from '@/entities/timeline';
import { collectOrderedEntranceTargets } from '@/features/chat-timeline/sequentialTimelineEntrance';
import { SubagentConversationView } from '@/features/chat-timeline/SubagentConversationView';
import { formatCompactModelLabel } from '@/features/sidebar/projectTreeHelpers';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

function makeSession(overrides: Partial<SessionSummary__Output> = {}): SessionSummary__Output {
  return normalizeSessionSummary({
    sessionId: 'sess-parent',
    title: '主对话',
    workspaceRoot: '/repo',
    effectiveCwd: '/repo',
    harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
    providerId: 'antigravity',
    modelProvider: 'google',
    modelId: 'gemini-4-neon-high',
    turnStatus: 'TURN_STATUS_RUNNING',
    activeTurnId: 'turn-1',
    createdUnixMs: '1765000000000',
    updatedUnixMs: '1765000010000',
    latestSeq: '10',
    ...overrides,
  });
}

function makeSubagentState(overrides: Partial<ExternalSubagentState> = {}): ExternalSubagentState {
  return {
    subagentId: 'agy-subagent:tc-1',
    parentSubagentId: '',
    parentToolCallId: 'tc-1',
    recognitionTier: 'heuristic',
    title: 'Carbon Detail Reviewer',
    description: '核对细节',
    state: 'idle',
    canCancel: false,
    cwd: '/repo',
    modelId: '',
    modelProvider: '',
    createdUnixMs: 1765000001000,
    updatedUnixMs: 1765000009000,
    activities: [],
    items: [
      {
        id: 'sub-msg-1',
        kind: 'assistant',
        turnId: 'subagent-turn-agy-subagent:tc-1',
        text: '核对完成',
        timestampUnixMs: 1765000008000,
      },
    ],
    latestText: '核对完成',
    ...overrides,
  };
}

function makeSpawnTool(overrides: Partial<ToolCallTimelineItem> = {}): ToolCallTimelineItem {
  const inputJson =
    overrides.inputJson ??
    JSON.stringify({ Role: 'Carbon Detail Reviewer', Prompt: '核对细节', Model: 'Gemini Carbon (High)' });
  const toolName = overrides.toolName ?? 'invoke_subagent';
  return {
    id: 'tool-tc-1',
    kind: 'tool_call',
    turnId: 'turn-1',
    toolCallId: 'tc-1',
    toolName,
    inputJson,
    output: '{"conversationId":"conv-1"}',
    isError: false,
    status: 'completed',
    timestampUnixMs: 1765000001000,
    activity: classifyActivityStep(toolName, inputJson, '{"conversationId":"conv-1"}'),
    ...overrides,
  };
}

describe('BUG 0188: SubAgent 模型全链路解析与展示', () => {
  beforeEach(() => {
    useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: true });
    useSessionStore.setState({
      activeSessionId: 'sess-parent',
      activeSubagentId: null,
      view: createEmptySessionViewState(),
    });
  });

  it('Gemini 代号模型保留 Carbon/Neon 区分度，且权威度择优拒绝短别名反向降级', () => {
    expect(formatReadableModelSlug('gemini-4-carbon-high')).toBe('Gemini Carbon (High)');
    expect(formatReadableModelSlug('gemini-4-neon-xhigh')).toBe('Gemini Neon (XHigh)');
    expect(formatCompactModelLabel('gemini-4-carbon-high')).toBe('Gemini Carbon (High)');
    expect(formatCompactModelLabel('gemini-4-neon-high')).toBe('Gemini Neon (High)');
    expect(formatReadableModelSlug('inherit')).toBe('');

    expect(selectAuthoritativeSubagentModel('pro', 'gemini-4-carbon-high')).toBe('gemini-4-carbon-high');
    expect(selectAuthoritativeSubagentModel('gemini-4-carbon-high', 'pro')).toBe('gemini-4-carbon-high');
    expect(selectAuthoritativeSubagentModel('gemini-4-carbon-high', 'Gemini Carbon (High)')).toBe(
      'gemini-4-carbon-high',
    );
  });

  it('实况看板不再用父会话模型静默覆盖子代理显式模型，且对 browser_subagent 诚实隐藏', () => {
    const parentTool = makeSpawnTool();
    const browserTool = makeSpawnTool({
      id: 'tool-tc-browser',
      toolCallId: 'tc-browser',
      toolName: 'browser_subagent',
      inputJson: JSON.stringify({ TaskName: '打开页面', Task: '检查预览' }),
      activity: classifyActivityStep(
        'browser_subagent',
        JSON.stringify({ TaskName: '打开页面', Task: '检查预览' }),
        '{}',
      ),
    });

    const view = {
      ...createEmptySessionViewState(),
      session: makeSession({ modelId: 'gemini-4-neon-high' }),
      items: [parentTool, browserTool],
      externalSubagents: [
        makeSubagentState({ subagentId: 'agy-subagent:tc-1', parentToolCallId: 'tc-1', modelId: '' }),
        makeSubagentState({
          subagentId: 'agy-subagent:tc-browser',
          parentToolCallId: 'tc-browser',
          title: '打开页面',
          modelId: '',
        }),
      ],
    };

    const snap = selectLiveOverviewSnapshot({ view, now: 1765000010000 });
    const carbonAgent = snap.agentsAndWatchers.subAgents.find((a) => a.subagentId === 'agy-subagent:tc-1');
    const browserAgent = snap.agentsAndWatchers.subAgents.find(
      (a) => a.subagentId === 'agy-subagent:tc-browser',
    );

    expect(carbonAgent?.modelId).toBe('Gemini Carbon (High)');
    expect(carbonAgent?.modelInherited).toBeUndefined();
    expect(browserAgent?.modelId).toBeUndefined();
  });

  it('Daemon 权威 modelId 优先于入参别名，且 session.modelId 为空时可从 configOptions 回退继承', () => {
    const inheritTool = makeSpawnTool({
      inputJson: JSON.stringify({ Role: 'Researcher', Prompt: '查文档', Model: 'inherit' }),
      activity: classifyActivityStep(
        'invoke_subagent',
        JSON.stringify({ Role: 'Researcher', Prompt: '查文档', Model: 'inherit' }),
        '{}',
      ),
    });
    const configOptions = [
      {
        id: 'model',
        name: 'Model',
        category: 'model',
        description: '',
        kind: 'select',
        currentValue: 'gemini-4-carbon-high',
        choices: [
          {
            value: 'gemini-4-carbon-high',
            label: 'Gemini Carbon (High)',
            description: '',
            group: '',
            effortChoices: [],
            defaultEffort: '',
            effortProbed: false,
          },
        ],
        currentBool: false,
      },
    ];

    const resolvedInherit = resolveSubagentEffectiveModel({
      externalSubagent: makeSubagentState({ modelId: '' }),
      parentTool: inheritTool,
      session: makeSession({ modelId: '' }),
      configOptions,
    });
    expect(resolvedInherit.modelId).toBe('gemini-4-carbon-high');
    expect(resolvedInherit.inherited).toBe(true);

    const presentation = formatSubagentModelPresentation({
      modelId: resolvedInherit.modelId,
      configOptions,
    });
    expect(presentation?.label).toBe('Gemini Carbon (High)');

    // applySessionFrame 接收 subagentUpdated.modelId 后写入 ExternalSubagentState
    const nextView = applySessionFrame(createEmptySessionViewState(), {
      sessionId: 'sess-parent',
      turnId: 'turn-1',
      seq: '2',
      timestampUnixMs: '1765000005000',
      event: 'subagentUpdated',
      subagentUpdated: {
        subagent: {
          subagentId: 'agy-subagent:tc-1',
          parentSubagentId: '',
          parentToolCallId: 'tc-1',
          recognitionTier: 'heuristic',
          title: 'Carbon Detail Reviewer',
          description: '核对细节',
          state: 'running',
          canCancel: false,
          cwd: '/repo',
          updatedUnixMs: '1765000005000',
          modelId: 'gemini-4-carbon-high',
          modelProvider: 'google',
        },
      },
    });
    expect(nextView.externalSubagents[0]?.modelId).toBe('gemini-4-carbon-high');
    expect(nextView.externalSubagents[0]?.modelProvider).toBe('google');
  });

  it('SubagentConversationView 顶栏展示模型徽标，并在 SubSession 视角显示「返回协作任务」', () => {
    const view = {
      ...createEmptySessionViewState(),
      session: makeSession({
        sessionId: 'subsess-1',
        parentSessionId: 'sess-main',
        subsessionDepth: 1,
        title: '协作任务 A',
      }),
      items: [makeSpawnTool()],
      externalSubagents: [
        makeSubagentState({
          modelId: 'gemini-4-carbon-high',
          modelProvider: 'google',
        }),
      ],
    };
    useSessionStore.setState({ activeSessionId: 'subsess-1', activeSubagentId: 'agy-subagent:tc-1', view });

    const html = renderToStaticMarkup(
      React.createElement(SubagentConversationView, {
        subagentId: 'agy-subagent:tc-1',
        onBack: () => undefined,
      }),
    );

    expect(html).toContain('data-slot="subagent-view-model"');
    expect(html).toContain('data-model-id="gemini-4-carbon-high"');
    expect(html).toContain('Gemini Carbon (High)');
    expect(html).toContain('data-slot="subagent-view-column"');
    expect(html).toContain('data-slot="subagent-stage-motion"');
    expect(html).toContain('返回协作任务');

    // browser_subagent 未上报自身模型时，顶栏诚实隐藏模型徽标，不误套父会话模型
    const browserView = {
      ...createEmptySessionViewState(),
      session: makeSession({ modelId: 'gemini-4-neon-high' }),
      items: [
        makeSpawnTool({
          id: 'tool-tc-browser',
          toolCallId: 'tc-browser',
          toolName: 'browser_subagent',
          inputJson: JSON.stringify({ TaskName: '巡检网页', Task: '截图检查' }),
          activity: classifyActivityStep(
            'browser_subagent',
            JSON.stringify({ TaskName: '巡检网页', Task: '截图检查' }),
            '{}',
          ),
        }),
      ],
      externalSubagents: [
        makeSubagentState({
          subagentId: 'agy-subagent:tc-browser',
          parentToolCallId: 'tc-browser',
          title: '巡检网页',
          modelId: '',
        }),
      ],
    };
    useSessionStore.setState({
      activeSessionId: 'sess-parent',
      activeSubagentId: 'agy-subagent:tc-browser',
      view: browserView,
    });
    const browserHtml = renderToStaticMarkup(
      React.createElement(SubagentConversationView, {
        subagentId: 'agy-subagent:tc-browser',
        onBack: () => undefined,
      }),
    );
    expect(browserHtml).not.toContain('data-slot="subagent-view-model"');
    expect(browserHtml).toContain('返回主对话');
  });

  it('collectOrderedEntranceTargets 展开 SubagentConversationView 中 MessageTurn 内部逐块参与顺序滑入', () => {
    const makeEl = (slot: string | undefined, children: HTMLElement[] = []): HTMLElement =>
      ({
        dataset: slot ? { slot } : {},
        children,
        querySelector: (selector: string) =>
          selector === '[data-slot="subagent-view-column"]' ? column : null,
      }) as unknown as HTMLElement;

    // 让 instanceof HTMLElement 在纯 Node 环境成立的最小局部替身验证结构拆解
    const OriginalHTMLElement = globalThis.HTMLElement;
    class StubEl {
      dataset: Record<string, string> = {};
      children: StubEl[] = [];
      constructor(slot?: string, children: StubEl[] = []) {
        if (slot) this.dataset.slot = slot;
        this.children = children;
      }
      querySelector(selector: string): StubEl | null {
        if (selector === '[data-slot="subagent-view-column"]') return column as unknown as StubEl;
        return null;
      }
    }
    const blockPrompt = new StubEl('user-block');
    const blockTool = new StubEl('activity-block');
    const blockReply = new StubEl('assistant-block');
    const turnArticle = new StubEl('message-turn', [blockPrompt, blockTool, blockReply]);
    const progressRow = new StubEl('subagent-live-progress');
    const column = new StubEl('subagent-view-column', [turnArticle, progressRow]);
    const scrollEl = new StubEl('subagent-view-scroll', [column]);
    void makeEl;

    (globalThis as unknown as { HTMLElement: typeof StubEl }).HTMLElement = StubEl;
    try {
      const targets = collectOrderedEntranceTargets(scrollEl as unknown as HTMLElement);
      expect(targets).toHaveLength(4);
      expect(targets[0]).toBe(blockPrompt);
      expect(targets[1]).toBe(blockTool);
      expect(targets[2]).toBe(blockReply);
      expect(targets[3]).toBe(progressRow);
    } finally {
      (globalThis as unknown as { HTMLElement: typeof OriginalHTMLElement }).HTMLElement =
        OriginalHTMLElement;
    }
  });
});
