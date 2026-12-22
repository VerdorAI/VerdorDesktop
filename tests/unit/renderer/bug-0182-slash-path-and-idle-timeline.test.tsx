// @vitest-environment node
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  normalizeHarnessCapabilities,
  type GetSessionSnapshotResponse__Output,
  type SessionServerFrame__Output,
  type SkillInfo__Output,
  type SlashCommandInfo__Output,
} from '@shared/types/index';
import { evaluateHarnessCapabilities } from '@/entities/harness/capabilities';
import {
  applySessionFrame,
  createEmptySessionViewState,
  hydrateSessionSnapshot,
} from '@/entities/timeline';
import { FlowTimelineBlockView } from '@/features/chat-timeline/FlowTimelineBlockView';
import { flattenTurnToBlocks } from '@/features/chat-timeline/timelineBlocks';
import { parseSlashCommandInput } from '@/features/composer/composerTriggers';
import {
  mergeRemoteSlashCommands,
  resolveSlashCommandRoute,
} from '@/features/composer/SlashCommandPopover';
import {
  useComposerSubmit,
  type UseComposerSubmitResult,
} from '@/features/composer/useComposerSubmit';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

vi.mock('@/stores/session.store', async (load) => {
  const actual = await load<typeof import('@/stores/session.store')>();
  const store = actual.useSessionStore;
  const selectState = (select: (s: ReturnType<typeof store.getState>) => unknown) =>
    select(store.getState());
  return { ...actual, useSessionStore: Object.assign(selectState, store) };
});
vi.mock('@/stores/ui.store', async (load) => {
  const actual = await load<typeof import('@/stores/ui.store')>();
  const store = actual.useUiStore;
  const selectState = (select: (s: ReturnType<typeof store.getState>) => unknown) =>
    select(store.getState());
  return { ...actual, useUiStore: Object.assign(selectState, store) };
});
vi.mock('@/stores/workspace.store', async (load) => {
  const actual = await load<typeof import('@/stores/workspace.store')>();
  const store = actual.useWorkspaceStore;
  const selectState = (select: (s: ReturnType<typeof store.getState>) => unknown) =>
    select(store.getState());
  return { ...actual, useWorkspaceStore: Object.assign(selectState, store) };
});
vi.mock('@/stores/plugin.store', async (load) => {
  const actual = await load<typeof import('@/stores/plugin.store')>();
  const store = actual.usePluginStore;
  const selectState = (select: (s: ReturnType<typeof store.getState>) => unknown) =>
    select(store.getState());
  return { ...actual, usePluginStore: Object.assign(selectState, store) };
});

const originalUi = useUiStore.getState();
const originalSession = useSessionStore.getState();
const originalWorkspace = useWorkspaceStore.getState();
const originalPlugin = usePluginStore.getState();

afterEach(() => {
  useUiStore.setState(originalUi);
  useSessionStore.setState(originalSession);
  useWorkspaceStore.setState(originalWorkspace);
  usePluginStore.setState(originalPlugin);
  vi.restoreAllMocks();
});

function makeSlashCmd(name: string, source = 'acp_agent'): SlashCommandInfo__Output {
  return {
    name,
    description: `命令 ${name}`,
    usage: name.startsWith('/') ? name : `/${name}`,
    available: true,
    unavailableReason: '',
    source,
  };
}

function makeSkill(name: string): SkillInfo__Output {
  return {
    name,
    description: `技能 ${name}`,
    scope: 'project',
    path: `/repo/.agents/skills/${name}/SKILL.md`,
    enabled: true,
    hasReferences: false,
    sourcePluginId: '',
    sourceMarketId: '',
  };
}

function mountComposer(options: {
  draftMarkup: string;
  slashCommands?: SlashCommandInfo__Output[];
  availableCommands?: SlashCommandInfo__Output[];
  skills?: SkillInfo__Output[];
  pluginSlashCommands?: ReturnType<typeof usePluginStore.getState>['slashCommands'];
  invokePluginSlashCommand?: ReturnType<typeof vi.fn>;
  externalFiles?: Parameters<typeof useComposerSubmit>[0]['externalFiles'];
  isTurnRunning?: boolean;
}) {
  const capabilities = normalizeHarnessCapabilities({
    daemonFollowUp: true,
    supportsSteer: true,
    supportsFollowUp: true,
    supportsCheckpointUndo: true,
  });
  const sendCommand = vi.fn().mockResolvedValue({
    status: 'COMMAND_ACK_STATUS_ACCEPTED',
    turnId: 'turn-new',
    seq: '10',
  });
  const pushToast = vi.fn();
  const setDraft = vi.fn();
  const onClearDraft = vi.fn();

  useUiStore.setState({ pushToast: pushToast as never });
  useWorkspaceStore.setState({
    slashCommands: options.slashCommands ?? [],
    slashCommandsSessionId: 'sess-0182',
    skills: options.skills ?? [],
    composerQuotes: [],
  });
  usePluginStore.setState({
    slashCommands: options.pluginSlashCommands ?? [],
    ...(options.invokePluginSlashCommand
      ? { invokePluginSlashCommand: options.invokePluginSlashCommand as never }
      : {}),
  });
  useSessionStore.setState({
    activeSessionId: 'sess-0182',
    sendCommand: sendCommand as never,
    view: {
      ...createEmptySessionViewState(),
      session: { sessionId: 'sess-0182' } as never,
      capabilities,
      availableCommands: options.availableCommands ?? [],
    },
  });

  let hook!: UseComposerSubmitResult;
  function Harness() {
    hook = useComposerSubmit({
      draftMarkup: options.draftMarkup,
      setDraftWithSync: setDraft,
      effectiveSessionId: 'sess-0182',
      effectiveWorkspaceRoot: '/repo',
      effectiveHarnessKind: 'HARNESS_KIND_ANTIGRAVITY',
      isTurnRunning: options.isTurnRunning ?? false,
      capabilitySummary: evaluateHarnessCapabilities(null, capabilities),
      closePopovers: vi.fn(),
      externalFiles: options.externalFiles ?? [],
      onClearDraft,
    });
    return null;
  }
  renderToStaticMarkup(React.createElement(Harness));
  return { hook, sendCommand, pushToast, setDraft, onClearDraft };
}

describe('BUG 0182 · 绝对路径/技能识别、双斜杠归一与空闲态时间线隔离', () => {
  it('parseSlashCommandInput 排除绝对路径、双斜杠与空格前缀，保留命名空间与显式注册命令', () => {
    expect(parseSlashCommandInput('/home/user/Downloads/example.log')).toBeNull();
    expect(parseSlashCommandInput('/home/user/Downloads/example.log 请帮我分析')).toBeNull();
    expect(parseSlashCommandInput('//server/share/example.log')).toBeNull();
    expect(parseSlashCommandInput('// 普通注释')).toBeNull();
    expect(parseSlashCommandInput('/ status')).toBeNull();
    expect(parseSlashCommandInput('/')).toBeNull();
    expect(parseSlashCommandInput('/api/v1/users')).toBeNull();
    expect(parseSlashCommandInput('/foo\\bar')).toBeNull();

    expect(parseSlashCommandInput('/status')).toEqual({
      name: 'status',
      args: [],
      rawArgs: '',
    });
    expect(parseSlashCommandInput('/skill:go-doc 检查注释')).toEqual({
      name: 'skill:go-doc',
      args: ['检查注释'],
      rawArgs: '检查注释',
    });
    expect(parseSlashCommandInput('/linear:issue ENG-42')).toEqual({
      name: 'linear:issue',
      args: ['ENG-42'],
      rawArgs: 'ENG-42',
    });
    expect(
      parseSlashCommandInput('/git/status --short', {
        registeredCommandNames: ['/git/status'],
      }),
    ).toEqual({
      name: 'git/status',
      args: ['--short'],
      rawArgs: '--short',
    });
  });

  it('空闲态发送绝对路径（含大写、参数或附带外部文件）与未注册斜杠前缀均走普通对话提交', async () => {
    const plainPath = mountComposer({
      draftMarkup: '/home/user/Downloads/example.log',
    });
    expect(await plainPath.hook.handleSubmit()).toBe('sent');
    expect(plainPath.sendCommand).toHaveBeenCalledTimes(1);
    const firstCall = plainPath.sendCommand.mock.calls[0]?.[0];
    expect(firstCall?.slashCommand).toBeUndefined();
    expect(firstCall?.deliverTurn?.content?.prompt).toBe('/home/user/Downloads/example.log');

    const withArgs = mountComposer({
      draftMarkup: '/home/user/Downloads/example.log 看下第 10 行',
    });
    expect(await withArgs.hook.handleSubmit()).toBe('sent');
    expect(withArgs.sendCommand.mock.calls[0]?.[0]?.slashCommand).toBeUndefined();
    expect(withArgs.sendCommand.mock.calls[0]?.[0]?.deliverTurn?.content?.prompt).toBe(
      '/home/user/Downloads/example.log 看下第 10 行',
    );

    const unregisteredRootDir = mountComposer({
      draftMarkup: '/Downloads',
    });
    expect(await unregisteredRootDir.hook.handleSubmit()).toBe('sent');
    expect(unregisteredRootDir.sendCommand.mock.calls[0]?.[0]?.slashCommand).toBeUndefined();
    expect(unregisteredRootDir.sendCommand.mock.calls[0]?.[0]?.deliverTurn?.content?.prompt).toBe(
      '/Downloads',
    );

    // 附带外部文件发送绝对路径时，绝不能被误判为斜杠命令拦截
    const withAttachment = mountComposer({
      draftMarkup: '/home/user/Downloads/example.log',
      externalFiles: [
        {
          id: 'att-1',
          kind: 'file',
          name: 'report.txt',
          sizeLabel: '32 B',
          localPath: '/tmp/report.txt',
        },
      ],
    });
    await withAttachment.hook.handleSubmit();
    expect(withAttachment.pushToast).not.toHaveBeenCalledWith(
      expect.stringContaining('斜杠命令暂不支持同时附带'),
      expect.anything(),
    );
  });

  it('仅来自工作区 ListSkills 的技能走普通对话消息，权威内建/引擎动态/插件斜杠命令走各自通道', async () => {
    // 1. 仅存在 wsState.skills 的技能：dispatchKind === 'turn_prompt'，走普通消息避免 ACP/Bamboo unknown slash command
    const skillRoute = resolveSlashCommandRoute('go-doc', [], [makeSkill('go-doc')], []);
    expect(skillRoute?.sourceGroup).toBe('skill');
    expect(skillRoute?.dispatchKind).toBe('turn_prompt');

    const wsSkillSubmit = mountComposer({
      draftMarkup: '/go-doc 检查注释',
      skills: [makeSkill('go-doc')],
    });
    expect(await wsSkillSubmit.hook.handleSubmit()).toBe('sent');
    expect(wsSkillSubmit.sendCommand.mock.calls[0]?.[0]?.slashCommand).toBeUndefined();
    expect(wsSkillSubmit.sendCommand.mock.calls[0]?.[0]?.deliverTurn?.content?.prompt).toBe(
      '/go-doc 检查注释',
    );

    // 2. 引擎通过 availableCommands 显式声明的命令与技能（如 /plan、/skill:demo）走 slashCommand
    const acpCmd = mountComposer({
      draftMarkup: '/plan 优化登录流程',
      availableCommands: [makeSlashCmd('/plan', 'acp_agent'), makeSlashCmd('/skill:demo', 'skill')],
    });
    expect(await acpCmd.hook.handleSubmit()).toBe('sent');
    expect(acpCmd.sendCommand.mock.calls[0]?.[0]?.slashCommand).toEqual({
      name: 'plan',
      args: ['优化登录流程'],
      rawInput: '/plan 优化登录流程',
    });

    const piSkillCmd = mountComposer({
      draftMarkup: '/skill:demo 执行检查',
      slashCommands: [makeSlashCmd('/skill:demo', 'skill')],
    });
    expect(await piSkillCmd.hook.handleSubmit()).toBe('sent');
    expect(piSkillCmd.sendCommand.mock.calls[0]?.[0]?.slashCommand?.name).toBe('skill:demo');

    // 3. Daemon 固定内置 /status 与 /compact 即使 slashCommands 尚未返回仍准确走 slashCommand
    const statusCmd = mountComposer({ draftMarkup: '/status' });
    expect(await statusCmd.hook.handleSubmit()).toBe('sent');
    expect(statusCmd.sendCommand.mock.calls[0]?.[0]?.slashCommand?.name).toBe('status');

    const compactCmd = mountComposer({ draftMarkup: '/compact 保留关键结论' });
    expect(await compactCmd.hook.handleSubmit()).toBe('sent');
    expect(compactCmd.sendCommand.mock.calls[0]?.[0]?.slashCommand?.name).toBe('compact');

    // 4. 本机 /clear-draft 直接清稿不发后端
    const clearDraft = mountComposer({ draftMarkup: '/clear-draft' });
    expect(await clearDraft.hook.handleSubmit()).toBe('sent');
    expect(clearDraft.onClearDraft).toHaveBeenCalledTimes(1);
    expect(clearDraft.sendCommand).not.toHaveBeenCalled();

    // 5. 协议级扩展命令 /linear 走 invokePluginSlashCommand
    const invokePlugin = vi.fn().mockResolvedValue({
      ok: true,
      outputMarkdown: '已查询 ENG-42',
      composeQuote: '',
      errorMessage: '',
    });
    const pluginCmd = mountComposer({
      draftMarkup: '/linear ENG-42',
      pluginSlashCommands: [
        {
          pluginId: 'linear-workbench',
          pluginDisplayName: 'Linear',
          name: 'linear',
          qualifiedCommand: '/linear',
          description: '查询议题',
          argumentHint: '[issue]',
        },
      ],
      invokePluginSlashCommand: invokePlugin,
    });
    expect(await pluginCmd.hook.handleSubmit()).toBe('sent');
    expect(invokePlugin).toHaveBeenCalledTimes(1);
    expect(pluginCmd.sendCommand).not.toHaveBeenCalled();
  });

  it('FlowTimelineBlockView 恒定渲染单斜杠标题，独立失败斜杠回合不重复追加 turn-failed-notice', () => {
    const renderSlashCard = (command: string, isError = false) => {
      const turn = {
        turnId: `slash-turn-${command}`,
        status: isError ? ('failed' as const) : ('completed' as const),
        startedUnixMs: 1000,
        settledUnixMs: 1000,
        items: [
          {
            id: `slash-${command}`,
            kind: 'slash' as const,
            turnId: `slash-turn-${command}`,
            command,
            text: isError ? '执行异常' : 'ok',
            isError,
            timestampUnixMs: 1000,
          },
        ],
      };
      const blocks = flattenTurnToBlocks(turn, {
        mode: 'collapsed',
        recentCount: 5,
        isActiveTurn: false,
      });
      expect(blocks.some((b) => b.kind === 'turn_failed_notice')).toBe(false);
      return renderToStaticMarkup(
        React.createElement(FlowTimelineBlockView, {
          block: blocks[0]!,
        }),
      );
    };

    const withSlashHtml = renderSlashCard('/status');
    expect(withSlashHtml).toContain('>/status<');
    expect(withSlashHtml).not.toContain('//status');

    const withoutSlashHtml = renderSlashCard('status');
    expect(withoutSlashHtml).toContain('>/status<');
    expect(withoutSlashHtml).not.toContain('//status');

    const multiSlashCaseHtml = renderSlashCard('///Status', true);
    expect(multiSlashCaseHtml).toContain('>/Status<');
    expect(multiSlashCaseHtml).not.toContain('//Status');
    expect(multiSlashCaseHtml).toContain('执行失败');
  });

  it('空闲态无 turnId 的 slashCommandOutput 落为独立已终结回合且不产生 running 活跃回合，重放与后续 turnAborted 零串扰', () => {
    let state = createEmptySessionViewState();

    // 1. 实时 availableCommandsUpdated 与 mergeRemoteSlashCommands 同步生效
    state = applySessionFrame(state, {
      sessionId: 'sess-0182',
      seq: '1',
      turnId: '',
      timestampUnixMs: '1000',
      event: 'availableCommandsUpdated',
      availableCommandsUpdated: { commands: [makeSlashCmd('/plan')] },
    } as unknown as SessionServerFrame__Output);
    expect(state.availableCommands?.map((c) => c.name)).toEqual(['/plan']);
    expect(
      mergeRemoteSlashCommands([makeSlashCmd('/status', 'verdor')], state.availableCommands).map(
        (c) => c.name,
      ),
    ).toEqual(['/status', '/plan']);

    // 2. 空闲态收到成功与失败的 slashCommandOutput（turnId: ''）
    state = applySessionFrame(state, {
      sessionId: 'sess-0182',
      seq: '2',
      turnId: '',
      timestampUnixMs: '2000',
      event: 'slashCommandOutput',
      slashCommandOutput: { command: '/status', output: 'idle', isError: false, undoCount: 0 },
    } as unknown as SessionServerFrame__Output);
    expect(state.activeTurn).toBeNull();
    expect(state.committedTurns).toHaveLength(1);
    expect(state.committedTurns[0]?.status).toBe('completed');
    expect(state.committedTurns[0]?.settledUnixMs).toBe(2000);

    state = applySessionFrame(state, {
      sessionId: 'sess-0182',
      seq: '3',
      turnId: '',
      timestampUnixMs: '3000',
      event: 'slashCommandOutput',
      slashCommandOutput: {
        command: '/UnknownCmd',
        output: 'unknown slash command /UnknownCmd',
        isError: true,
        undoCount: 0,
      },
    } as unknown as SessionServerFrame__Output);
    expect(state.activeTurn).toBeNull();
    expect(state.committedTurns).toHaveLength(2);
    expect(state.committedTurns[1]?.status).toBe('failed');
    expect(state.committedTurns[1]?.settledUnixMs).toBe(3000);

    // 3. 随后空闲态收到空 turnId 的 turnAborted，绝不与先前 slash 回合串扰或新建活跃回合
    state = applySessionFrame(state, {
      sessionId: 'sess-0182',
      seq: '4',
      turnId: '',
      timestampUnixMs: '4000',
      event: 'turnAborted',
      turnAborted: { reason: 'user_requested', clientId: 'desktop-1' },
    } as unknown as SessionServerFrame__Output);
    expect(state.activeTurn).toBeNull();
    expect(state.committedTurns).toHaveLength(2);
    expect(state.latestSeq).toBe('4');

    // 4. 历史快照重放含空 turnId 的 slashCommandOutput 同样保持 activeTurn === null
    const snapshot = {
      session: {
        sessionId: 'sess-0182',
        turnStatus: 'TURN_STATUS_IDLE',
        activeTurnId: '',
        latestSeq: '3',
      },
      latestSeq: '3',
      oldestMessageSeq: '1',
      messages: [],
      availableCommands: [makeSlashCmd('/plan')],
      recentEvents: [
        {
          sessionId: 'sess-0182',
          seq: '3',
          turnId: '',
          timestampUnixMs: '3000',
          event: 'slashCommandOutput',
          slashCommandOutput: {
            command: '/status',
            output: 'session=sess-0182',
            isError: false,
            undoCount: 0,
          },
        },
      ],
    } as unknown as GetSessionSnapshotResponse__Output;
    const hydrated = hydrateSessionSnapshot(snapshot);
    expect(hydrated.activeTurn).toBeNull();
    expect(hydrated.committedTurns).toHaveLength(1);
    expect(hydrated.committedTurns[0]?.status).toBe('completed');
    expect(hydrated.availableCommands?.map((c) => c.name)).toEqual(['/plan']);
  });
});
