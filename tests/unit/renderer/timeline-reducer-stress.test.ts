import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionServerFrame__Output } from '@shared/types/index';
import {
  applySessionFrame,
  classifyActivityStep,
  createEmptySessionViewState,
  createRendererStreamBatcher,
  hydrateSessionSnapshot,
  sanitizeGitCommandOutput,
  type SessionViewState,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import {
  groupSessionsByProject,
  resetSessionBatcherForTests,
  useSessionStore,
} from '@/stores/session.store';
import { makeFrame, makeSessionSummary } from './helpers/timeline-fixtures';

afterEach(() => {
  vi.useRealTimers();
  resetSessionBatcherForTests();
  useSessionStore.getState().reset();
});

describe('entities/timeline activity verb, specialized Git events & diffStats', () => {
  it('classifies git_commit with summary, shortHash, branch and file stats', () => {
    const meta = classifyActivityStep(
      'bash',
      JSON.stringify({ command: 'git commit -m "feat: add DiffFlipCounter"' }),
      '[feat/ui-v2 a1b2c3d] feat: add DiffFlipCounter\n 3 files changed, 42 insertions(+), 7 deletions(-)',
      { repo: 'VerdorDesktop', branch: 'feat/ui-v2' },
    );

    expect(meta.verb).toBe('git_commit');
    expect(meta.verbLabel).toEqual({ active: '提交中', done: '已提交' });
    expect(meta.git?.kind).toBe('git_commit');
    if (meta.git?.kind === 'git_commit') {
      expect(meta.git.commit.shortHash).toBe('a1b2c3d');
      expect(meta.git.commit.summary).toBe('feat: add DiffFlipCounter');
      expect(meta.git.commit.branch).toBe('feat/ui-v2');
      expect(meta.git.commit.filesChanged).toBe(3);
      expect(meta.git.commit.insertions).toBe(42);
      expect(meta.git.commit.deletions).toBe(7);
    }
    expect(meta.diffStats).toEqual({ added: 42, removed: 7 });
  });

  it('0074 · 同仓连续多次提交结构化拆入 entries，外围统计与发布记录保留在详情', () => {
    const raw = [
      ' 23 files changed, 300 insertions(+)',
      '[master 934884b] fix: 修复发布工具',
      ' 1 file changed, 6 insertions(+), 1 deletion(-)',
      ' create mode 100644 action.yml',
      '[master fb3029c] feat: 增加发布信息',
      ' 9 files changed, 84 insertions(+)',
      ' create mode 100644 internal/release_test.go',
      '## master...origin/master [ahead 3]',
      '## 发布说明',
    ].join('\n');
    const meta = classifyActivityStep('bash', JSON.stringify({ command: 'git commit -m fix && git commit -m feat' }), raw);
    expect(meta.target).toBe('2 个提交');
    expect(meta.diffStats).toEqual({ added: 90, removed: 1 });
    expect(meta.git).toMatchObject({ kind: 'git_commit', commit: {
      shortHash: '934884b', filesChanged: 1, insertions: 6, deletions: 1,
      changedFiles: [{ status: 'added', path: 'action.yml' }],
      entries: [
        { shortHash: '934884b', summary: 'fix: 修复发布工具', filesChanged: 1, insertions: 6, deletions: 1 },
        { shortHash: 'fb3029c', summary: 'feat: 增加发布信息', filesChanged: 9, insertions: 84 },
      ],
    } });
    const extra = sanitizeGitCommandOutput(raw, meta.git);
    expect(extra).not.toContain('create mode 100644 action.yml');
    expect(extra).not.toContain('[master fb3029c]');
    expect(extra).not.toContain('create mode 100644 internal/release_test.go');
    expect(extra).toContain('23 files changed');
    expect(extra).toContain('## master...origin/master [ahead 3]');
    expect(extra).toContain('## 发布说明');
  });

  it('extracts real repo from cd/remote instead of virtual project hash and parses inline push progress', () => {
    const rawOutput = [
      'Command exited with code 0.',
      '',
      'Command output:',
      '[master a48117f] docs(bugs/0042): 归档 SubSession YOLO 权限模式继承修复并更新台账',
      ' 2 files changed, 63 insertions(+), 1 deletion(-)',
      ' create mode 100644 bugs/archive/0042-kernel-subsession-yolo-permission-not-inherited.md',
      'Enumerating objects: 10, done.',
      'Counting objects:  10% (1/10)Counting objects:  50% (5/10)Counting objects: 100% (10/10), done.',
      'Delta compression using up to 11 threads',
      'Compressing objects:  33% (2/6)Compressing objects: 100% (6/6), done.',
      'Writing objects:  50% (3/6)Writing objects: 100% (6/6), 5.56 KiB | 2.78 MiB/s, done.',
      'Total 6 (delta 3), reused 0 (delta 0), pack-reused 0 (from 0)',
      'remote: Resolving deltas:   0% (0/3)   remote: Resolving deltas: 100% (3/3), completed with 3 local objects.',
      'To github.com:VerdorAI/VerdorDocument.git',
      '   9955ef9..a48117f  master -> master',
      'a48117f',
    ].join('\n');

    const meta = classifyActivityStep(
      'run_command',
      JSON.stringify({
        CommandLine:
          'cd /Users/xiaolfeng/ProgramProjects/Cooperate/VerdorAI/VerdorDocument && git add -A && git commit -m "docs(bugs/0042): 归档" && git push origin master && git rev-parse --short HEAD',
        cwd: '/Users/xiaolfeng/.verdor/daemon/p/192a86474f3b68b1',
      }),
      rawOutput,
      { repo: '192a86474f3b68b1', branch: 'master' },
    );

    expect(meta.verb).toBe('git_commit');
    expect(meta.git?.kind).toBe('git_commit');
    if (meta.git?.kind === 'git_commit') {
      expect(meta.git.commit.repo).toBe('VerdorDocument');
      expect(meta.git.commit.branch).toBe('master');
      expect(meta.git.commit.shortHash).toBe('a48117f');
      expect(meta.git.commit.filesChanged).toBe(2);
      expect(meta.git.commit.insertions).toBe(63);
      expect(meta.git.commit.deletions).toBe(1);
      expect(meta.git.commit.changedFiles).toEqual([
        {
          status: 'added',
          path: 'bugs/archive/0042-kernel-subsession-yolo-permission-not-inherited.md',
        },
      ]);
      expect(meta.git.commit.inlinePush).toMatchObject({
        remote: 'origin',
        branch: 'master',
        refRange: '9955ef9..a48117f',
        overallPercent: 100,
        transferSummary: '5.56 KiB · 2.78 MiB/s',
      });
      expect(meta.git.commit.inlinePush?.progressStages.map((s) => s.key)).toEqual([
        'enumerating',
        'counting',
        'compressing',
        'writing',
        'resolving',
      ]);
    }
    expect(sanitizeGitCommandOutput(rawOutput, meta.git)).toBe('');

    // 运行期流式输出未完成时，提取中间阶段与最新百分比
    const streamingMeta = classifyActivityStep(
      'run_command',
      JSON.stringify({
        CommandLine: 'git -C /Users/dev/VerdorDaemon commit -m "fix" && git push origin master',
      }),
      '[master b123456] fix\nCounting objects: 100% (10/10), done.\nCompressing objects: 50% (3/6)',
    );
    if (streamingMeta.git?.kind === 'git_commit') {
      expect(streamingMeta.git.commit.repo).toBe('VerdorDaemon');
      expect(streamingMeta.git.commit.inlinePush?.overallPercent).toBe(33);
      expect(streamingMeta.git.commit.inlinePush?.progressStages).toHaveLength(2);
    }
  });

  it('classifies git_push with remote, branch, commitCount and commit list', () => {
    const meta = classifyActivityStep(
      'bash',
      JSON.stringify({ command: 'git push origin main' }),
      [
        'To github.com:verdor/VerdorDesktop.git',
        '   1111111..3333333  main -> main',
        '2222222 feat: dual runtime adapter (4 files)',
        '3333333 test: add 500fps stress test (2 files)',
      ].join('\n'),
    );

    expect(meta.verb).toBe('git_push');
    expect(meta.verbLabel).toEqual({ active: '推送中', done: '已推送' });
    expect(meta.git?.kind).toBe('git_push');
    if (meta.git?.kind === 'git_push') {
      expect(meta.git.push.remote).toBe('origin');
      expect(meta.git.push.branch).toBe('main');
      expect(meta.git.push.commitCount).toBe(2);
      expect(meta.git.push.commits).toEqual([
        { shortHash: '2222222', summary: 'feat: dual runtime adapter', filesChanged: 4 },
        { shortHash: '3333333', summary: 'test: add 500fps stress test', filesChanged: 2 },
      ]);
    }
  });

  it('0101 · parses multi-repo Chinese git push with tags without misattribution and cleans boilerplate', () => {
    const raw = [
      '枚举对象中: 1, 完成.',
      '对象计数中: 100% (1/1), 完成.',
      '写入对象中: 100% (1/1), 1.03 KiB | 1.03 MiB/s, 完成.',
      '总共 1（差异 0），复用 0（差异 0），包复用 0（来自 0 个包）',
      '* [new tag]         v0.2.2-rc.6 -> v0.2.2-rc.6',
      '枚举对象中: 1, 完成.',
      '对象计数中: 100% (1/1), 完成.',
      '写入对象中: 100% (1/1), 1.04 KiB | 1.04 MiB/s, 完成.',
      '总共 1（差异 0），复用 0（差异 0），包复用 0（来自 0 个包）',
      '* [new tag]         v0.2.2-rc.5 -> v0.2.2-rc.5',
    ].join('\n');
    const cmd = 'git -C /ws/VerdorDaemon push origin v0.2.2-rc.6 && git -C /ws/VerdorDesktop push origin v0.2.2-rc.5';
    const meta = classifyActivityStep('bash', JSON.stringify({ command: cmd }), raw);
    expect(meta.verb).toBe('git_push');
    expect(meta.target).toBe('2 个标签（2 个项目）');
    expect(meta.git?.kind).toBe('git_push');
    if (meta.git?.kind === 'git_push') {
      expect(meta.git.push.repo).toBe('VerdorDaemon');
      expect(meta.git.push.refKind).toBe('tag');
      expect(meta.git.push.commitCount).toBe(0);
      expect(meta.git.push.entries).toHaveLength(2);
      expect(meta.git.push.entries?.[0]).toMatchObject({
        repo: 'VerdorDaemon',
        remote: 'origin',
        branch: 'v0.2.2-rc.6',
        refKind: 'tag',
        commitCount: 0,
        transferSummary: '1.03 KiB · 1.03 MiB/s',
      });
      expect(meta.git.push.entries?.[1]).toMatchObject({
        repo: 'VerdorDesktop',
        remote: 'origin',
        branch: 'v0.2.2-rc.5',
        refKind: 'tag',
        commitCount: 0,
        transferSummary: '1.04 KiB · 1.04 MiB/s',
      });
    }
    expect(sanitizeGitCommandOutput(raw, meta.git)).toBe('');

    // 多仓库批量提交：独立拆分两个仓库的提交条目
    const commitRaw = [
      '[master 1d23943] feat(daemon): isolated runtime',
      ' 15 files changed, 1098 insertions(+), 103 deletions(-)',
      '[master dfeee08] feat(desktop): unified editor',
      ' 20 files changed, 800 insertions(+), 50 deletions(-)',
    ].join('\n');
    const commitCmd = 'git -C /ws/VerdorDaemon commit -m "feat(daemon)" && git -C /ws/VerdorDesktop commit -m "feat(desktop)"';
    const commitMeta = classifyActivityStep('bash', JSON.stringify({ command: commitCmd }), commitRaw);
    expect(commitMeta.git?.kind).toBe('git_commit');
    if (commitMeta.git?.kind === 'git_commit') {
      expect(commitMeta.git.commit.entries).toHaveLength(2);
      expect(commitMeta.git.commit.entries?.[0]).toMatchObject({ repo: 'VerdorDaemon', shortHash: '1d23943' });
      expect(commitMeta.git.commit.entries?.[1]).toMatchObject({ repo: 'VerdorDesktop', shortHash: 'dfeee08' });
    }
    expect(sanitizeGitCommandOutput(commitRaw, commitMeta.git)).toBe('');
  });

  it('classifies git_switch_repo and tracks currentRepoContext across turns', () => {
    let state: SessionViewState = {
      ...createEmptySessionViewState(),
      session: makeSessionSummary({ latestSeq: '1' }),
      latestSeq: '1',
      currentRepoContext: { repo: 'VerdorDesktop', branch: 'main' },
    };

    state = applySessionFrame(
      state,
      makeFrame({
        seq: '2',
        event: 'toolCallStarted',
        toolCallStarted: {
          toolCallId: 'tc-switch',
          toolName: 'git_switch_repo',
          inputJson: JSON.stringify({
            toRepo: 'VerdorDocument',
            toBranch: 'docs/v2',
            worktreePath: '/Users/dev/VerdorDocument',
          }),
          subagentId: '',
          parentToolCallId: '',
          linkedSubagentId: '',
          recognitionTier: '',
          toolMeta: null,
        },
      }),
    );

    const tool = state.activeTurn?.items[0] as ToolCallTimelineItem;
    expect(tool.activity.verb).toBe('git_switch_repo');
    expect(tool.gitEvent).toEqual({
      kind: 'git_switch_repo',
      switchRepo: {
        fromRepo: 'VerdorDesktop',
        fromBranch: 'main',
        toRepo: 'VerdorDocument',
        toBranch: 'docs/v2',
        worktreePath: '/Users/dev/VerdorDocument',
      },
    });
    expect(state.currentRepoContext).toEqual({
      repo: 'VerdorDocument',
      branch: 'docs/v2',
      worktreePath: '/Users/dev/VerdorDocument',
    });
  });

  it('parses streaming edit diffStats from old/new strings and unified diff chunks', () => {
    const replaceMeta = classifyActivityStep(
      'edit_file',
      JSON.stringify({
        file_path: 'src/renderer/stores/ui.store.ts',
        old_string: 'const a = 1;\nconst b = 2;\nconst c = 3;',
        new_string: 'const a = 1;\nconst b = 20;\nconst d = 4;\nconst e = 5;',
      }),
    );

    expect(replaceMeta.verb).toBe('edit');
    expect(replaceMeta.diffStats).toEqual({ added: 3, removed: 2 });

    // 验证工具增量输出携带统一 diff 片段时实时累加变更行数
    let state: SessionViewState = {
      ...createEmptySessionViewState(),
      session: makeSessionSummary({ latestSeq: '1' }),
      latestSeq: '1',
    };
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '2',
        event: 'toolCallStarted',
        toolCallStarted: {
          toolCallId: 'tc-edit',
          toolName: 'apply_patch',
          inputJson: JSON.stringify({ file_path: 'src/a.ts' }),
          subagentId: '',
          parentToolCallId: '',
          linkedSubagentId: '',
          recognitionTier: '',
          toolMeta: null,
        },
      }),
    );
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '3',
        event: 'toolCallDelta',
        toolCallDelta: {
          toolCallId: 'tc-edit',
          toolName: 'apply_patch',
          outputDelta: '@@ -1,2 +1,3 @@\n-old1\n+new1\n+new2\n',
          isStderr: false,
          subagentId: '',
        },
      }),
    );
    const editedTool = state.activeTurn?.items[0] as ToolCallTimelineItem;
    expect(editedTool.diffStats).toEqual({ added: 2, removed: 1 });
  });

  it('extracts Antigravity PascalCase Path/Target/Replacement/Content, ACP locations, patch headers, and never falls back to toolName for read/edit (BUG 0021)', () => {
    const readMeta = classifyActivityStep(
      'read_file',
      JSON.stringify({ Path: '/Users/dev/VerdorDocument/bugs/README.md', StartLine: 1, EndLine: 50 }),
    );
    expect(readMeta.verb).toBe('read');
    expect(readMeta.filePath).toBe('/Users/dev/VerdorDocument/bugs/README.md');
    expect(readMeta.target).toBe('/Users/dev/VerdorDocument/bugs/README.md');

    const editMeta = classifyActivityStep(
      'edit_file',
      JSON.stringify({
        Path: '/Users/dev/VerdorDesktop/src/app.ts',
        Target: 'const a = 1;\nconst b = 2;',
        Replacement: 'const a = 1;\nconst b = 20;\nconst c = 3;',
      }),
    );
    expect(editMeta.verb).toBe('edit');
    expect(editMeta.filePath).toBe('/Users/dev/VerdorDesktop/src/app.ts');
    expect(editMeta.target).toBe('/Users/dev/VerdorDesktop/src/app.ts');
    expect(editMeta.diffStats).toEqual({ added: 2, removed: 1 });

    const writeMeta = classifyActivityStep(
      'write_file',
      JSON.stringify({
        Path: '/Users/dev/VerdorDesktop/src/new.ts',
        Content: 'export const x = 1;\nexport const y = 2;\n',
      }),
    );
    expect(writeMeta.verb).toBe('edit');
    expect(writeMeta.filePath).toBe('/Users/dev/VerdorDesktop/src/new.ts');
    expect(writeMeta.diffStats).toEqual({ added: 2, removed: 0 });

    const acpLocMeta = classifyActivityStep(
      'read_file',
      JSON.stringify({ locations: [{ path: 'file:///Users/dev/VerdorDaemon/main.go', line: 12 }] }),
    );
    expect(acpLocMeta.filePath).toBe('/Users/dev/VerdorDaemon/main.go');
    expect(acpLocMeta.target).toBe('/Users/dev/VerdorDaemon/main.go');

    const patchMeta = classifyActivityStep(
      'apply_patch',
      JSON.stringify({ patch: '*** Begin Patch\n*** Update File: src/renderer/App.tsx\n@@\n-a\n+b\n*** End Patch' }),
    );
    expect(patchMeta.verb).toBe('edit');
    expect(patchMeta.filePath).toBe('src/renderer/App.tsx');
    expect(patchMeta.target).toBe('src/renderer/App.tsx');

    // 无路径入参时 read / edit 不得把原始工具名当作目标展示
    const emptyReadMeta = classifyActivityStep('read_file', '{}');
    expect(emptyReadMeta.verb).toBe('read');
    expect(emptyReadMeta.filePath).toBeUndefined();
    expect(emptyReadMeta.target).toBe('');

    const emptyEditMeta = classifyActivityStep('edit_file', '');
    expect(emptyEditMeta.verb).toBe('edit');
    expect(emptyEditMeta.filePath).toBeUndefined();
    expect(emptyEditMeta.target).toBe('');

    // 后续迟到的 toolCallStarted 补齐入参时，应保留已有输出并升级文件路径
    let state: SessionViewState = {
      ...createEmptySessionViewState(),
      session: makeSessionSummary({ latestSeq: '1' }),
      latestSeq: '1',
    };
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '2',
        event: 'toolCallStarted',
        toolCallStarted: {
          toolCallId: 'tc-late',
          toolName: 'read_file',
          inputJson: '{}',
          subagentId: '',
          parentToolCallId: '',
          linkedSubagentId: '',
          recognitionTier: '',
          toolMeta: null,
        },
      }),
    );
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '3',
        event: 'toolCallDelta',
        toolCallDelta: {
          toolCallId: 'tc-late',
          toolName: 'read_file',
          outputDelta: 'line 1',
          isStderr: false,
          subagentId: '',
        },
      }),
    );
    state = applySessionFrame(
      state,
      makeFrame({
        seq: '4',
        event: 'toolCallStarted',
        toolCallStarted: {
          toolCallId: 'tc-late',
          toolName: 'read_file',
          inputJson: JSON.stringify({ path: '/Users/dev/VerdorDaemon/README.md' }),
          subagentId: '',
          parentToolCallId: '',
          linkedSubagentId: '',
          recognitionTier: '',
          toolMeta: null,
        },
      }),
    );
    const updatedTool = state.activeTurn?.items[0] as ToolCallTimelineItem;
    expect(updatedTool.output).toBe('line 1');
    expect(updatedTool.activity.filePath).toBe('/Users/dev/VerdorDaemon/README.md');
    expect(updatedTool.activity.target).toBe('/Users/dev/VerdorDaemon/README.md');
  });
});

describe('500fps textDelta micro-batch stress test (<= 65 flushes/s, 0 lost chars, 0 history mutations)', () => {
  it('coalesces 500 textDelta frames/sec into <= 65 Zustand updates/sec with 100% lossless text and zero history re-allocations', () => {
    vi.useFakeTimers();

    // 预填充 1 个已提交历史轮次，验证高频流式写入不会重建历史数组引用
    const initialView = hydrateSessionSnapshot({
      deliveryQueue: null,
      session: makeSessionSummary({
        sessionId: 'sess-stress',
        latestSeq: '1',
        activeTurnId: '',
        turnStatus: 'TURN_STATUS_COMPLETED',
      }),
      latestSeq: '1',
      pendingApprovals: [],
      recentEvents: [],
      hasMoreMessages: false,
      recap: null,
      recapStatus: null,
      oldestMessageSeq: '1',
      externalSubagents: [],
      availableCommands: [],
      continuationMarkers: [],
      activeContinuation: null,
      approvalExecutions: [],
      runtimeState: null,
      composerDraft: null,
      rightSideState: null,
      plans: [],
      sessionTasks: [], latestContextWindow: null,
      messages: [
        {
          requestedModel: null,
          messageId: 'hist-1',
          sessionId: 'sess-stress',
          seq: '1',
          turnId: 'turn-history',
          role: 'MESSAGE_ROLE_USER',
          createdUnixMs: '1700000001000',
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
          blocks: [{ block: 'text', text: { text: '历史轮次消息' } }],
        },
        {
          requestedModel: null,
          messageId: 'hist-2',
          sessionId: 'sess-stress',
          seq: '2',
          turnId: 'turn-history',
          role: 'MESSAGE_ROLE_ASSISTANT',
          createdUnixMs: '1700000002000',
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
          blocks: [{ block: 'text', text: { text: '历史轮次完整回复' } }],
        },
      ],
    });

    useSessionStore.setState({
      activeSessionId: 'sess-stress',
      view: initialView,
      committedTurns: initialView.committedTurns,
      activeTurn: initialView.activeTurn,
    });

    const initialCommittedRef = useSessionStore.getState().committedTurns;
    let storeUpdateCount = 0;
    const unsub = useSessionStore.subscribe(() => {
      storeUpdateCount += 1;
    });

    // 以每 2ms 一帧的速率在 1,000ms 内注入 500 个增量帧
    const expectedParts: string[] = [];
    for (let i = 0; i < 500; i++) {
      const token = `[${i}]`;
      expectedParts.push(token);
      useSessionStore.getState().enqueueSessionFrame({
        sessionId: 'sess-stress',
        seq: String(10 + i),
        timestampUnixMs: String(1700000030000 + i * 2),
        turnId: 'turn-live',
        event: 'textDelta',
        textDelta: { itemId: 'main', delta: token, subagentId: '' },
      });
      vi.advanceTimersByTime(2);
    }

    // 多推进一个合流窗口，确保尾部残余 delta 完成刷出
    vi.advanceTimersByTime(25);
    unsub();

    const finalState = useSessionStore.getState();
    const assistantItem = finalState.activeTurn?.items.find((i) => i.kind === 'assistant');

    expect(storeUpdateCount).toBeGreaterThan(0);
    expect(storeUpdateCount).toBeLessThanOrEqual(65);
    expect(assistantItem?.kind === 'assistant' ? assistantItem.text : '').toBe(
      expectedParts.join(''),
    );
    expect(finalState.committedTurns).toBe(initialCommittedRef);
    console.info(
      `[500fps-stress] inputFrames=500, zustandFlushes=${storeUpdateCount} (budget <= 65), chars=${expectedParts.join('').length}, historyMutations=0`,
    );
  });

  it('flushes approvals and turnSettled immediately with zero delay inside the batcher', () => {
    vi.useFakeTimers();
    const flushes: SessionServerFrame__Output[][] = [];
    const batcher = createRendererStreamBatcher({
      windowMs: 24,
      onFlush: (batch) => flushes.push(batch),
    });

    batcher.push(
      makeFrame({
        seq: '1',
        event: 'textDelta',
        textDelta: { itemId: 'a', delta: 'part1-', subagentId: '' },
      }),
    );
    batcher.push(
      makeFrame({
        seq: '2',
        event: 'textDelta',
        textDelta: { itemId: 'a', delta: 'part2', subagentId: '' },
      }),
    );
    expect(flushes).toHaveLength(0);

    // 审批请求等关键事件必须同步冲刷前置增量，不得再等 24ms 窗口
    batcher.push(
      makeFrame({
        seq: '3',
        event: 'approvalRequested',
        approvalRequested: {
          approval: {
            approvalId: 'apr-fast',
            sessionId: 'sess-1',
            turnId: 'turn-2',
            toolCallId: 'tc-1',
            toolName: 'bash',
            inputJson: '{}',
            reason: 'urgent',
            supportsRewrite: false,
            createdUnixMs: '1700000020000',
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
            toolMeta: null,
          },
        },
      }),
    );

    expect(flushes).toHaveLength(1);
    expect(flushes[0]).toHaveLength(2);
    expect(flushes[0][0].textDelta?.delta).toBe('part1-part2');
    expect(flushes[0][1].event).toBe('approvalRequested');
    batcher.dispose();
  });

  it('groups sessions by project workspaceRoot with pending approval counts', () => {
    const groups = groupSessionsByProject(
      [
        makeSessionSummary({
          sessionId: 's1',
          workspaceRoot: '/work/VerdorDesktop',
          updatedUnixMs: '100',
        }),
        makeSessionSummary({
          sessionId: 's2',
          workspaceRoot: '/work/VerdorDesktop',
          updatedUnixMs: '300',
        }),
        makeSessionSummary({
          sessionId: 's3',
          workspaceRoot: '/work/VerdorDaemon',
          updatedUnixMs: '200',
        }),
      ],
      { s2: 1 },
    );

    expect(groups).toHaveLength(2);
    expect(groups[0].projectName).toBe('VerdorDesktop');
    expect(groups[0].sessionCount).toBe(2);
    expect(groups[0].pendingApprovalCount).toBe(1);
    expect(groups[0].sessions[0].sessionId).toBe('s2');
    expect(groups[1].projectName).toBe('VerdorDaemon');
  });
});
