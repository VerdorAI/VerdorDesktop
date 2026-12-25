import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { domAnimation, LazyMotion } from 'motion/react';
import { describe, expect, it } from 'vitest';
import {
  classifyActivityStep,
  sanitizeGitCommandOutput,
  type GitEventMetadata,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { GitTimelineItem } from '@/features/chat-timeline/GitTimelineItem';

function renderGitItem(item: ToolCallTimelineItem, gitEvent: GitEventMetadata): string {
  return renderToStaticMarkup(
    <LazyMotion features={domAnimation}>
      <GitTimelineItem
        item={item}
        gitEvent={gitEvent}
        showConnector={false}
        railMode="semantic"
        enterDelayMs={null}
      />
    </LazyMotion>,
  );
}

describe('GitTimelineItem 文本化推送与单次多提交/多推送平铺排版', () => {
  it('多仓库提交以无外框平铺行展示每条仓库提交、不展开具体文件列表，且仅渲染一次查看命令输出', () => {
    const gitEvent: GitEventMetadata = {
      kind: 'git_commit',
      commit: {
        hash: 'd33a138000000000000000000000000000000000',
        shortHash: 'd33a138',
        summary: '3 个项目提交',
        changedFiles: [
          { path: 'internal/project/manager.go', status: 'modified' },
        ],
        entries: [
          {
            hash: 'd33a138000000000000000000000000000000000',
            shortHash: 'd33a138',
            repo: 'VerdorDaemon',
            summary: 'feat(project,daemon): 支持 AI 批量与工作区挂载',
            filesChanged: 8,
            insertions: 2303,
            deletions: 300,
          },
          {
            hash: '53eff05500000000000000000000000000000000',
            shortHash: '53eff05',
            repo: 'VerdorDesktop',
            summary: 'feat(approval,project-library): 升级审批卡与并列挂载',
            filesChanged: 5,
            insertions: 679,
            deletions: 43,
          },
        ],
      },
    };

    const item: ToolCallTimelineItem = {
      id: 'tc-multi-commit-1',
      kind: 'tool_call',
      turnId: 'turn-1',
      toolCallId: 'tc-multi-commit-1',
      toolName: 'run_command',
      inputJson: '{"command":"git commit ..."}',
      output: '[master d33a138] feat(project,daemon): ...\n[master 53eff055] feat(approval,project-library): ...\n=== Final Verification ===\nd33a138\n53eff055',
      status: 'completed',
      isError: false,
      timestampUnixMs: 1700000000000,
      activity: {
        verb: 'git_commit',
        verbLabel: { active: '提交中', done: '已提交' },
        target: '3 个项目提交',
        git: gitEvent,
      },
      gitEvent,
    };

    const html = renderGitItem(item, gitEvent);

    expect(html).toContain('data-slot="git-multi-repo-commits"');
    const rowMatches = html.match(/data-slot="git-multi-repo-commit-row"/g) ?? [];
    expect(rowMatches).toHaveLength(2);

    // 禁止每一条提交外层套边框卡片盒子
    expect(html).not.toMatch(/data-slot="git-multi-repo-commit-row"[^>]*border\b/);
    expect(html).not.toMatch(/data-slot="git-multi-repo-commit-row"[^>]*bg-card/);

    // 保留单行关键信息（仓库名、短哈希、摘要、文件数、增删行），不显示具体文件清单
    expect(html).toContain('VerdorDaemon');
    expect(html).toContain('d33a138');
    expect(html).toContain('8 个文件');
    expect(html).toContain('VerdorDesktop');
    expect(html).toContain('53eff05');
    expect(html).toContain('5 个文件');
    expect(html).not.toContain('internal/project/manager.go');

    // 严格只渲染一次「查看命令输出」（修复此前重复渲染两行的缺陷）
    const outputToggleMatches = html.match(/查看命令输出/g) ?? [];
    expect(outputToggleMatches).toHaveLength(1);
  });

  it('同仓库一次性提交多个 commit 并统一 push 时展示汇总元信息、逐条平铺提交与扁平文本推送状态', () => {
    const rawOutput = [
      '[feat/7t a111111] feat(storage): 新增单表迁移',
      ' 3 files changed, 120 insertions(+), 10 deletions(-)',
      '[feat/7t b222222] test(storage): 补充回归用例',
      ' 2 files changed, 80 insertions(+), 5 deletions(-)',
      'Counting objects: 100% (8/8), done.',
      'Writing objects: 100% (8/8), 3.42 KiB | 1.71 MiB/s, done.',
      'To github.com:org/switchboard.git',
      ' * [new branch]      feat/7t -> feat/7t',
    ].join('\n');
    const cmd =
      '(cd /ws/switchboard && git commit -m "feat(storage)" && git commit -m "test(storage)" && git push -u origin feat/7t)';
    const meta = classifyActivityStep('bash', JSON.stringify({ command: cmd }), rawOutput);

    expect(meta.verb).toBe('git_commit');
    expect(meta.target).toBe('2 个提交');
    expect(meta.diffStats).toEqual({ added: 200, removed: 15 });
    expect(meta.git?.kind).toBe('git_commit');
    if (meta.git?.kind !== 'git_commit') return;

    expect(meta.git.commit.entries).toHaveLength(2);
    expect(meta.git.commit.entries?.[0]?.inlinePush).toBeUndefined();
    expect(meta.git.commit.entries?.[1]?.inlinePush).toBeUndefined();
    expect(meta.git.commit.inlinePush).toMatchObject({
      remote: 'origin',
      branch: 'feat/7t',
      refKind: 'new_branch',
      transferSummary: '3.42 KiB · 1.71 MiB/s',
    });
    expect(sanitizeGitCommandOutput(rawOutput, meta.git)).toBe('');

    const html = renderGitItem(
      {
        id: 'tc-same-repo-multi',
        kind: 'tool_call',
        turnId: 'turn-1',
        toolCallId: 'tc-same-repo-multi',
        toolName: 'bash',
        inputJson: JSON.stringify({ command: cmd }),
        output: rawOutput,
        status: 'completed',
        isError: false,
        timestampUnixMs: 1700000000000,
        activity: meta,
        gitEvent: meta.git,
      },
      meta.git,
    );

    expect(html).toContain('2 个提交');
    expect(html).toContain('data-slot="git-batch-commit-meta"');
    expect(html).toContain('switchboard');
    expect(html).toContain('feat/7t');
    expect(html).toContain('5 个文件');
    expect(html).toContain('a111111');
    expect(html).toContain('b222222');
    expect(html).toContain('已推送至 origin/feat/7t');
    expect(html).toContain('3.42 KiB · 1.71 MiB/s');
    expect(html).not.toContain('data-slot="git-progress-card"');
    expect(html).not.toContain('data-slot="git-progress-fill"');
  });

  it('单次命令超过 6 个提交时自动折叠超长清单，多仓且提交数大于仓数时准确显示项目数与提交数', () => {
    const entries = Array.from({ length: 8 }, (_, idx) => ({
      hash: `${idx + 1}abcdef000000000000000000000000000000000`,
      shortHash: `${idx + 1}abcdef`,
      repo: idx < 4 ? 'VerdorDaemon' : 'VerdorDesktop',
      branch: 'master',
      summary: `chore: batch step ${idx + 1}`,
      filesChanged: 1,
      insertions: 10,
      deletions: 2,
    }));
    const gitEvent: GitEventMetadata = {
      kind: 'git_commit',
      commit: {
        hash: entries[0]!.hash,
        shortHash: entries[0]!.shortHash,
        summary: entries[0]!.summary,
        entries,
      },
    };
    const html = renderGitItem(
      {
        id: 'tc-batch-8',
        kind: 'tool_call',
        turnId: 'turn-1',
        toolCallId: 'tc-batch-8',
        toolName: 'bash',
        inputJson: '{}',
        output: '',
        status: 'completed',
        isError: false,
        timestampUnixMs: 1700000000000,
        activity: {
          verb: 'git_commit',
          verbLabel: { active: '提交中', done: '已提交' },
          target: '2 个项目 · 8 个提交',
          git: gitEvent,
        },
        gitEvent,
      },
      gitEvent,
    );

    expect(html).toContain('2 个项目 · 8 个提交');
    expect(html.match(/data-slot="git-multi-repo-commit-row"/g)).toHaveLength(5);
    expect(html).toContain('另有 3 个提交');
  });

  it('独立推送去卡片文本化：新分支推送以轻盈传输详情行呈现，同仓多引用/中文输出不重复刷仓名', () => {
    const singleRaw = [
      '枚举对象中: 12, 完成.',
      '写入对象中: 100% (12/12), 4.10 KiB | 2.05 MiB/s, 完成.',
      'To github.com:org/switchboard.git',
      ' * [新分支]      feat/switchboard-7t-schema -> feat/switchboard-7t-schema',
    ].join('\n');
    const singleMeta = classifyActivityStep(
      'bash',
      JSON.stringify({ command: 'git push -u origin feat/switchboard-7t-schema' }),
      singleRaw,
    );
    expect(singleMeta.git?.kind).toBe('git_push');
    if (singleMeta.git?.kind !== 'git_push') return;

    const singleHtml = renderGitItem(
      {
        id: 'tc-push-textified',
        kind: 'tool_call',
        turnId: 'turn-1',
        toolCallId: 'tc-push-textified',
        toolName: 'bash',
        inputJson: '{}',
        output: singleRaw,
        status: 'completed',
        isError: false,
        timestampUnixMs: 1700000000000,
        activity: singleMeta,
        gitEvent: singleMeta.git,
      },
      singleMeta.git,
    );
    expect(singleHtml).toContain('新分支至');
    expect(singleHtml).toContain('origin/feat/switchboard-7t-schema');
    expect(singleHtml).toContain('data-slot="git-progress-row"');
    expect(singleHtml).toContain('传输详情');
    expect(singleHtml).toContain('4.10 KiB · 2.05 MiB/s');
    expect(singleHtml).not.toContain('data-slot="git-progress-card"');
    expect(singleHtml).not.toContain('data-slot="git-progress-fill"');
    expect(singleHtml).not.toContain('bg-secondary/45');

    // 同仓一次推送多个引用（分支 + 标签）
    const multiRefRaw = [
      'To github.com:org/switchboard.git',
      '   1111111..2222222  feat/a -> feat/a',
      ' * [新标签]          v1.2.0 -> v1.2.0',
    ].join('\n');
    const multiMeta = classifyActivityStep(
      'bash',
      JSON.stringify({ command: 'git push origin feat/a v1.2.0' }),
      multiRefRaw,
    );
    expect(multiMeta.git?.kind).toBe('git_push');
    if (multiMeta.git?.kind !== 'git_push') return;
    expect(multiMeta.git.push.entries).toHaveLength(2);
    expect(sanitizeGitCommandOutput(multiRefRaw, multiMeta.git)).toBe('');

    const multiHtml = renderGitItem(
      {
        id: 'tc-push-multi-ref',
        kind: 'tool_call',
        turnId: 'turn-1',
        toolCallId: 'tc-push-multi-ref',
        toolName: 'bash',
        inputJson: '{}',
        output: multiRefRaw,
        status: 'completed',
        isError: false,
        timestampUnixMs: 1700000000000,
        activity: multiMeta,
        gitEvent: multiMeta.git,
      },
      multiMeta.git,
    );
    expect(multiHtml).toContain('2 项更新');
    expect(multiHtml.match(/data-slot="git-multi-repo-push-row"/g)).toHaveLength(2);
    // 同仓多引用：头部显示一次 switchboard，列表行不重复打印仓库名
    expect(multiHtml.match(/switchboard/g)).toHaveLength(1);
  });

  it('先多仓连续 commit 再末尾统一多仓 push 时，两仓提交与两仓推送各自完整平铺不错配', () => {
    const raw = [
      '[master aaa1111] feat(daemon): first',
      ' 2 files changed, 20 insertions(+)',
      '[master bbb2222] feat(desktop): second',
      ' 3 files changed, 30 insertions(+)',
      'To github.com:VerdorAI/VerdorDaemon.git',
      '   0001111..aaa1111  master -> master',
      'To github.com:VerdorAI/VerdorDesktop.git',
      '   0002222..bbb2222  master -> master',
    ].join('\n');
    const cmd = [
      'git -C /ws/VerdorDaemon commit -m "feat(daemon): first"',
      'git -C /ws/VerdorDesktop commit -m "feat(desktop): second"',
      'git -C /ws/VerdorDaemon push origin master',
      'git -C /ws/VerdorDesktop push origin master',
    ].join(' && ');
    const meta = classifyActivityStep('bash', JSON.stringify({ command: cmd }), raw);
    expect(meta.git?.kind).toBe('git_commit');
    if (meta.git?.kind !== 'git_commit') return;
    expect(meta.git.commit.entries).toHaveLength(2);
    expect(meta.git.commit.entries?.[0]?.inlinePush).toBeUndefined();
    expect(meta.git.commit.entries?.[1]?.inlinePush).toBeUndefined();
    expect(meta.git.commit.inlinePush?.entries).toHaveLength(2);

    const html = renderGitItem(
      {
        id: 'tc-multi-commit-then-multi-push',
        kind: 'tool_call',
        turnId: 'turn-1',
        toolCallId: 'tc-multi-commit-then-multi-push',
        toolName: 'bash',
        inputJson: JSON.stringify({ command: cmd }),
        output: raw,
        status: 'completed',
        isError: false,
        timestampUnixMs: 1700000000000,
        activity: meta,
        gitEvent: meta.git,
      },
      meta.git,
    );
    expect(html.match(/data-slot="git-multi-repo-commit-row"/g)).toHaveLength(2);
    expect(html.match(/data-slot="git-multi-repo-push-row"/g)).toHaveLength(2);
    expect(html).toContain('0001111..aaa1111');
    expect(html).toContain('0002222..bbb2222');
  });
});
