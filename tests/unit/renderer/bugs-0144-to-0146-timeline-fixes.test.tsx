import * as React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
  return { ...actual, create: createLive };
});

import {
  classifyActivityStep,
  isGitShellCommand,
  isGitToolCall,
  isGitToolName,
  type TimelineTurn,
  type ToolCallTimelineItem,
} from '@/entities/timeline';
import { FlowTimelineBlockView } from '@/features/chat-timeline/FlowTimelineBlockView';
import { TimelineStep } from '@/features/chat-timeline/TimelineStep';
import {
  classifyActivityNodeRail,
  flattenTurnToBlocks,
} from '@/features/chat-timeline/timelineBlocks';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

const originalProjects = useProjectStore.getState();
const originalSession = useSessionStore.getState();
const originalWorkspace = useWorkspaceStore.getState();

function seedMultiRepoSession() {
  useProjectStore.getState().reset();
  useWorkspaceStore.getState().reset();
  const mountedRepos = [
    {
      mountId: 'm-desktop',
      repoId: 'r-desktop',
      mountAlias: 'VerdorDesktop',
      originRootPath: '/workspace/VerdorDesktop',
      activeTargetPath: '/workspace/VerdorDesktop',
      status: 'active',
    },
    {
      mountId: 'm-daemon',
      repoId: 'r-daemon',
      mountAlias: 'VerdorDaemon',
      originRootPath: '/workspace/VerdorDaemon',
      activeTargetPath: '/workspace/VerdorDaemon',
      status: 'active',
    },
  ];
  useSessionStore.setState(({ view }) => ({
    view: {
      ...view,
      session: {
        sessionId: 'sess-0144',
        projectId: 'proj-1',
        mountedRepos,
      } as typeof view.session,
    },
  }));
}

function makeClassifiedTool(
  id: string,
  toolName: string,
  input: Record<string, unknown>,
  overrides: Partial<ToolCallTimelineItem> = {},
): ToolCallTimelineItem {
  const inputJson = JSON.stringify(input);
  const output = overrides.output ?? 'ok';
  const activity = classifyActivityStep(toolName, inputJson, output);
  return {
    id,
    kind: 'tool_call',
    turnId: 'turn-1',
    toolCallId: `tc-${id}`,
    toolName,
    inputJson,
    output,
    isError: false,
    status: 'completed',
    timestampUnixMs: 1000,
    activity,
    ...(activity.git ? { gitEvent: activity.git } : {}),
    ...overrides,
  };
}

afterEach(() => {
  useProjectStore.setState(originalProjects);
  useSessionStore.setState(originalSession);
  useWorkspaceStore.setState(originalWorkspace);
});

describe('BUG 0144 · 仓库标签脱离收缩容器且支持优雅省略', () => {
  it('短路径（package.json）与长路径的 MountLabel 均位于外层 flex-1 行容器，不再被 LiveFileTarget 40% 自残裁切', () => {
    seedMultiRepoSession();

    const paths = [
      'VerdorDesktop/src/main/rpc/services/browser-bridge.service.ts',
      'VerdorDesktop/package.json',
      'VerdorDesktop/electron-builder.yml',
    ];

    for (const filePath of paths) {
      const item = makeClassifiedTool('read-step', 'read_file', { path: filePath }, { durationMs: 3 });
      const html = renderToStaticMarkup(
        React.createElement(TimelineStep, {
          step: { kind: 'tool_call', item },
          showConnector: false,
          railMode: 'semantic',
          enterDelayMs: null,
        }),
      );

      const mountIdx = html.indexOf('data-slot="mount-label"');
      const liveIdx = html.indexOf('data-slot="live-file-target"');
      expect(mountIdx).toBeGreaterThan(-1);
      expect(liveIdx).toBeGreaterThan(-1);
      // MountLabel 渲染在 LiveFileTarget 之前作为外层 flex-1 的直接子项
      expect(mountIdx).toBeLessThan(liveIdx);
      expect(html).toContain('data-slot="timeline-step-project"');
      expect(html).toContain('inline-flex min-w-0 items-center');
      expect(html).toContain('block min-w-0 truncate');
    }
  });
});

describe('BUG 0145 · 工具步骤与中间回复左侧竖线连续不断开，末尾最终回复不强行接线', () => {
  it('markdown.css 穿透 Streamdown 包装 div 清零首尾块外边距，globals.css .st-item/.st-sub-step 启用 flow-root 防塌陷', () => {
    const markdownCss = readFileSync(resolve(process.cwd(), 'src/renderer/styles/markdown.css'), 'utf8');
    const globalsCss = readFileSync(resolve(process.cwd(), 'src/renderer/styles/globals.css'), 'utf8');

    expect(markdownCss).toContain('.verdor-markdown [data-verdor-md-body] > div > :first-child');
    expect(markdownCss).toContain('.verdor-markdown [data-verdor-md-body] > div > :last-child');
    expect(globalsCss).toMatch(/\.st-item\s*\{[^}]*display:\s*flow-root;/s);
    expect(globalsCss).toMatch(/\.st-sub-step\s*\{[^}]*display:\s*flow-root;/s);
  });

  it('工具组 → 中间回复 → 工具 → 最终回复：中间回复入链无缝接力，最终回复保持不入链', () => {
    const turn: TimelineTurn = {
      turnId: 'turn-rail-gap',
      status: 'completed',
      startedUnixMs: 1000,
      items: [
        makeClassifiedTool('t1', 'read_file', { path: 'src/a.ts' }),
        makeClassifiedTool('t2', 'bash', { command: 'pnpm test' }),
        {
          id: 'mid-prose',
          kind: 'assistant',
          turnId: 'turn-rail-gap',
          text: '正在后台监听输出，马上继续检查。',
          timestampUnixMs: 1100,
        },
        makeClassifiedTool('t3', 'bash', { command: 'pnpm typecheck' }),
        {
          id: 'final-prose',
          kind: 'assistant',
          turnId: 'turn-rail-gap',
          text: '全部检查已完成。',
          timestampUnixMs: 1200,
        },
      ],
    };

    const blocks = flattenTurnToBlocks(turn, { mode: 'all', recentCount: 10 });
    const group = blocks.find((b) => b.kind === 'tool_group_inline');
    const interim = blocks.find((b) => b.kind === 'interim_prose');
    const stepAfter = blocks.find((b) => b.kind === 'activity_step');
    const finalProse = blocks.find((b) => b.kind === 'final_prose');

    expect(group?.kind === 'tool_group_inline' && group.rail.toTone).toBe('neutral');
    expect(interim?.kind === 'interim_prose' && interim.rail).toMatchObject({
      chained: true,
      dotKind: 'neutral-ring',
      prevTone: 'bamboo',
      fromTone: 'neutral',
      toTone: 'bamboo',
    });
    expect(stepAfter?.kind === 'activity_step' && stepAfter.rail).toMatchObject({
      chained: true,
      prevTone: 'neutral',
      toTone: null,
    });
    expect(finalProse?.kind).toBe('final_prose');

    const finalHtml = renderToStaticMarkup(
      React.createElement(FlowTimelineBlockView, {
        block: finalProse!,
        chatStageStyle: 'quiet-tactile',
      }),
    );
    expect(finalHtml).toContain('data-chained="false"');
    expect(finalHtml).not.toContain('st-line-in');
    expect(finalHtml).not.toContain('st-dot');
  });
});

describe('BUG 0146 · 补齐 Git 操作识别，蓝色节点统一为实心（lapis-solid）', () => {
  it('精准识别真实 Git 命令与专用 Git 工具，严格排除仅提及 Git 的普通命令与非 Git 工具', () => {
    const positiveCommands = [
      'git status',
      'git status -sb',
      'git diff --stat',
      'git log -n 5 --oneline',
      'git add -A',
      'git branch -a',
      'git fetch --all && git pull --rebase',
      'git -C /workspace/VerdorDesktop status',
      'cd VerdorDesktop && git diff HEAD~1 | head -n 40',
      'GIT_PAGER=cat git show HEAD',
      'env -u GIT_DIR LC_ALL=C git status',
      '/usr/bin/git rev-parse --short HEAD',
      'command git stash list',
      'bash -lc "cd VerdorDesktop && git status"',
      'if git diff --quiet; then echo clean; fi',
    ];
    for (const cmd of positiveCommands) {
      expect(isGitShellCommand(cmd), `应识别为 Git 命令: ${cmd}`).toBe(true);
    }

    const negativeCommands = [
      'echo "git status"',
      "printf 'run git diff\\n'",
      'grep -rn "git commit" src/',
      'rg "git status" .',
      'cat .gitignore',
      'ls -la .git',
      'pnpm test tests/unit/renderer/git-event-parser.test.ts',
      'gh pr view 123',
      'command -v git',
      'which git',
      'ls -la # git status',
      'bash -lc \'echo "git status"\'',
      'node -e "console.log(\'git diff\')"',
    ];
    for (const cmd of negativeCommands) {
      expect(isGitShellCommand(cmd), `不应误判为 Git 命令: ${cmd}`).toBe(false);
    }

    expect(isGitToolName('git_status')).toBe(true);
    expect(isGitToolName('git.diff')).toBe(true);
    expect(isGitToolName('mcp__git__log')).toBe(true);
    expect(isGitToolName('mcp__github__list_issues')).toBe(false);
    expect(isGitToolName('github_create_pr')).toBe(false);
    expect(isGitToolName('read_file')).toBe(false);
  });

  it('Git 操作、上下文压缩、子代理/子会话与问答统一使用实心蓝点 lapis-solid，普通工具保竹青，状态态优先级更高', () => {
    const gitStatus = makeClassifiedTool('g-status', 'bash', { command: 'git status' });
    const gitDiff = makeClassifiedTool('g-diff', 'bash', { command: 'git diff --stat' });
    const gitCommit = makeClassifiedTool('g-commit', 'bash', { command: 'git commit -m "fix"' });
    const gitTool = makeClassifiedTool('g-tool', 'git_log', {});
    const compact = makeClassifiedTool('compact-1', 'compact_context', {});
    const subagent = makeClassifiedTool('sub-1', 'invoke_subagent', { Role: 'Codebase Researcher' });
    const subsession = makeClassifiedTool('sub-2', 'spawn_subsession', { title: '并发任务' });
    const msgSubsession = makeClassifiedTool('sub-3', 'message_subsession', { message: '继续' });
    const question = makeClassifiedTool('q-1', 'ask_question', { question: '确认方案？' });

    expect(isGitToolCall(gitStatus)).toBe(true);
    expect(isGitToolCall(gitDiff)).toBe(true);

    for (const node of [
      gitStatus,
      gitDiff,
      gitCommit,
      gitTool,
      compact,
      subagent,
      subsession,
      msgSubsession,
      question,
    ]) {
      expect(classifyActivityNodeRail({ ...node, status: 'running' })).toEqual({
        dotKind: 'running-spin', tone: 'lapis',
      });
      expect(classifyActivityNodeRail(node), `应映射为 lapis-solid: ${node.id}`).toEqual({
        dotKind: 'lapis-solid',
        tone: 'lapis',
      });
    }

    // 普通工具调用与仅提及 git 的命令保持竹青实心点，绝不一刀切改蓝
    const readGitignore = makeClassifiedTool('r-1', 'read_file', { path: '.gitignore' });
    const grepGit = makeClassifiedTool('s-1', 'grep', { pattern: 'git status' });
    const echoGit = makeClassifiedTool('e-1', 'bash', { command: 'echo "git status"' });
    const editFile = makeClassifiedTool('ed-1', 'edit_file', { path: 'src/app.ts' });
    expect(isGitToolCall(readGitignore)).toBe(false);
    expect(isGitToolCall(grepGit)).toBe(false);
    expect(isGitToolCall(echoGit)).toBe(false);
    for (const node of [readGitignore, grepGit, echoGit, editFile]) {
      expect(classifyActivityNodeRail({ ...node, status: 'running' })).toEqual({
        dotKind: 'running-spin', tone: 'bamboo',
      });
      expect(classifyActivityNodeRail(node), `普通工具应保持 bamboo-solid: ${node.id}`).toEqual({
        dotKind: 'bamboo-solid',
        tone: 'bamboo',
      });
    }

    // 待审批、失败、中断优先于工具配色
    const pendingGit = makeClassifiedTool('g-wait', 'bash', { command: 'git push origin main' }, { status: 'running' });
    const failedGit = makeClassifiedTool('g-err', 'bash', { command: 'git diff' }, { isError: true });
    const abortedGit = makeClassifiedTool('g-abort', 'bash', { command: 'git status' }, { status: 'aborted' });

    expect(
      classifyActivityNodeRail(pendingGit, { pendingApprovalToolIds: new Set([pendingGit.toolCallId]) }),
    ).toEqual({ dotKind: 'amber-spin', tone: 'amber' });
    expect(classifyActivityNodeRail(failedGit)).toEqual({ dotKind: 'cinnabar-solid', tone: 'cinnabar' });
    expect(classifyActivityNodeRail(abortedGit)).toEqual({ dotKind: 'neutral-solid', tone: 'neutral' });
  });

  it('CSS 与轨道原语中不再保留空心蓝点 lapis-ring，浅色深色统一为实心 lapis-solid，保留中间回复空心灰点 neutral-ring', () => {
    const globalsCss = readFileSync(resolve(process.cwd(), 'src/renderer/styles/globals.css'), 'utf8');
    const railTsx = readFileSync(
      resolve(process.cwd(), 'src/renderer/components/ui/semantic-timeline-rail.tsx'),
      'utf8',
    );

    expect(globalsCss).not.toContain("data-kind='lapis-ring'");
    expect(railTsx).not.toContain('lapis-ring');
    expect(globalsCss).toMatch(/\.st-dot\[data-kind='lapis-solid'\]\s*\{[^}]*background:\s*var\(--rail-lapis\);/s);
    expect(globalsCss).toMatch(/\.st-dot\[data-kind='neutral-ring'\]\s*\{[^}]*border:\s*1\.8px solid var\(--rail-neutral\);/s);
  });
});
