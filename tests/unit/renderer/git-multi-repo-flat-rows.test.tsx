import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { domAnimation, LazyMotion } from 'motion/react';
import { describe, expect, it } from 'vitest';
import type { GitEventMetadata, ToolCallTimelineItem } from '@/entities/timeline/index';
import { GitTimelineItem } from '@/features/chat-timeline/GitTimelineItem';

describe('GitTimelineItem 多仓库批量提交平铺行样式与单次输出折叠', () => {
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

    const html = renderToStaticMarkup(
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
});
