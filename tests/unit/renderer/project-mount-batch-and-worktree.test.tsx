import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { domAnimation, LazyMotion } from 'motion/react';
import { describe, expect, it, vi } from 'vitest';
import type {
  PendingApproval__Output,
  ProjectMount__Output,
  RegisteredRepo__Output,
} from '@shared/types/index';
import { parseProjectMountApproval } from '@/features/approval/approvalPreview';
import { ApprovalItem } from '@/features/approval/ApprovalItem';
import {
  ProjectBranchPopoverCard,
  ProjectCommandPopoverBody,
} from '@/features/project-library/ProjectCommandPopoverBody';

const SAMPLE_REPOS: RegisteredRepo__Output[] = [
  {
    repoId: 'repo-alpha',
    displayName: 'AlphaSvc',
    originRootPath: '/Users/dev/work/AlphaSvc',
    description: 'Core backend',
    tags: ['go'],
    createdUnixMs: '1700000000000',
    updatedUnixMs: '1700000000000',
    revision: '1',
  },
  {
    repoId: 'repo-beta',
    displayName: 'BetaWeb',
    originRootPath: '/Users/dev/work/BetaWeb',
    description: 'Frontend app',
    tags: ['ts'],
    createdUnixMs: '1700000000000',
    updatedUnixMs: '1700000000000',
    revision: '1',
  },
];

const COEXISTING_MOUNTS: ProjectMount__Output[] = [
  {
    mountId: 'mnt-alpha-main',
    repoId: 'repo-alpha',
    mountAlias: 'AlphaSvc',
    originRootPath: '/Users/dev/work/AlphaSvc',
    activeTargetPath: '/Users/dev/work/AlphaSvc',
    activeWorktreeBranch: '',
    isWorktree: false,
    sortOrder: 0,
    status: 'active',
    mountKind: 'repo_link',
    remoteUrl: '',
    cloneRef: '',
    cloneDepth: 0,
    parentMountId: '',
    autoAttachNewWorktrees: false,
  },
  {
    mountId: 'mnt-alpha-wt-a',
    repoId: 'repo-alpha',
    mountAlias: 'AlphaSvc-feat-a',
    originRootPath: '/Users/dev/work/AlphaSvc',
    activeTargetPath: '/Users/dev/.verdor/worktrees/AlphaSvc-feat-a',
    activeWorktreeBranch: 'feat/a',
    isWorktree: true,
    sortOrder: 1,
    status: 'active',
    mountKind: 'repo_link',
    remoteUrl: '',
    cloneRef: '',
    cloneDepth: 0,
    parentMountId: '',
    autoAttachNewWorktrees: false,
  },
];

function makeApproval(inputObj: Record<string, unknown>, reason = ''): PendingApproval__Output {
  return {
    approvalId: 'apr-batch-1',
    sessionId: 'sess-1',
    turnId: 'turn-1',
    toolCallId: 'tc-1',
    toolName: 'request_project_mount',
    inputJson: JSON.stringify(inputObj),
    reason,
    createdUnixMs: '1700000000000',
  } as PendingApproval__Output;
}

describe('parseProjectMountApproval & ApprovalItem for batch/workspace/parallel worktree actions', () => {
  it('parses batch_attach with parallel create_branch items and sanitizes internal projection paths', () => {
    const approval = makeApproval({
      action: 'batch_attach',
      reason: '并行开发 /Users/dev/.verdor/daemon/p/abcdef0123456789/AlphaSvc',
      skipped_existing_count: 1,
      items: [
        {
          repo_id: 'repo-beta',
          display_name: 'BetaWeb',
          origin_root_path: '/Users/dev/work/BetaWeb',
        },
        {
          repo_id: 'repo-alpha',
          display_name: 'AlphaSvc',
          origin_root_path: '/Users/dev/work/AlphaSvc',
          create_branch: 'feat/parallel-b',
        },
      ],
    });

    const meta = parseProjectMountApproval(approval, SAMPLE_REPOS, COEXISTING_MOUNTS);
    expect(meta).not.toBeNull();
    expect(meta?.action).toBe('batch_attach');
    expect(meta?.actionTitle).toBe('AI 申请批量创建分支目录并挂载');
    expect(meta?.repoDisplayName).toBe('BetaWeb 等 2 项');
    expect(meta?.items).toHaveLength(2);
    expect(meta?.items[1]?.createBranch).toBe('feat/parallel-b');
    expect(meta?.skippedExistingCount).toBe(1);
    expect(meta?.reason).not.toContain('.verdor/daemon/p/');
    expect(meta?.sanitizedPrettyInput).not.toContain('.verdor/daemon/p/');

    const html = renderToStaticMarkup(
      <LazyMotion features={domAnimation}>
        <ApprovalItem
          approval={approval}
          variant="dock"
          showConnector={false}
          isPrimaryShortcutTarget={false}
          onDecide={vi.fn()}
        />
      </LazyMotion>,
    );
    expect(html).toContain('data-slot="approval-mount-items"');
    expect(html).toContain('BetaWeb');
    expect(html).toContain('新建 feat/parallel-b');
    expect(html).toContain('另有 1 个已关联项目将自动跳过');
    expect(html).not.toContain('.verdor/daemon/p/');
  });

  it('parses attach_workspace and detach_workspace (preset and clear_all)', () => {
    const attachWS = parseProjectMountApproval(
      makeApproval({
        action: 'attach_workspace',
        workspace_name: 'CoreStack',
        create_branch: 'feat/ws-1',
        items: [
          { repo_id: 'repo-alpha', display_name: 'AlphaSvc', create_branch: 'feat/ws-1' },
          { repo_id: 'repo-beta', display_name: 'BetaWeb', create_branch: 'feat/ws-1' },
        ],
        reason: '整套工作区切新分支',
      }),
      SAMPLE_REPOS,
    );
    expect(attachWS?.actionTitle).toBe('AI 申请按工作区并行新建分支目录');
    expect(attachWS?.repoDisplayName).toBe('CoreStack（2 项）');
    expect(attachWS?.worktreeDetail).toBe('并列新建分支目录：feat/ws-1');

    const clearAll = parseProjectMountApproval(
      makeApproval({
        action: 'detach_workspace',
        clear_all: true,
        items: [
          { mount_id: 'mnt-alpha-main', display_name: 'AlphaSvc' },
          { mount_id: 'mnt-alpha-wt-a', display_name: 'AlphaSvc-feat-a', active_worktree_branch: 'feat/a' },
        ],
        reason: '清空全部挂载',
      }),
      SAMPLE_REPOS,
      COEXISTING_MOUNTS,
    );
    expect(clearAll?.actionTitle).toBe('AI 申请清空全部项目挂载');
    expect(clearAll?.repoDisplayName).toBe('全部 2 个已关联项目');
    expect(clearAll?.clearAll).toBe(true);
  });
});

describe('ProjectCommandPopoverBody & ProjectBranchPopoverCard multi-worktree coexistence UI', () => {
  it('renders coexisting main and worktree mounts distinctly for the same repo', () => {
    const html = renderToStaticMarkup(
      <ProjectCommandPopoverBody
        isSessionMode
        registeredRepos={SAMPLE_REPOS}
        mounts={COEXISTING_MOUNTS}
        busyKey={null}
        expandedMountId={null}
        loadingWtMountId={null}
        worktreesByMountId={{}}
        onToggleRepo={vi.fn()}
        onToggleWorktree={vi.fn()}
        onSwitchWorktree={vi.fn()}
        onAttachWorktree={vi.fn()}
      />,
    );

    expect(html).toContain('data-mount-id="mnt-alpha-main"');
    expect(html).toContain('data-mount-id="mnt-alpha-wt-a"');
    expect(html).toContain('AlphaSvc-feat-a');
    expect(html).toContain('data-slot="coexisting-mount-badge"');
    expect(html).toContain('主目录');
    expect(html).toContain('并列分支');
  });

  it('shows parallel attach controls and already-mounted badge in ProjectBranchPopoverCard', () => {
    const html = renderToStaticMarkup(
      <ProjectBranchPopoverCard
        mount={COEXISTING_MOUNTS[0]!}
        worktrees={[
          { path: '/Users/dev/work/AlphaSvc', branch: 'main' },
          { path: '/Users/dev/.verdor/worktrees/AlphaSvc-feat-a', branch: 'feat/a' },
          { path: '/Users/dev/.verdor/worktrees/AlphaSvc-feat-b', branch: 'feat/b' },
        ]}
        loading={false}
        busy={false}
        allowCreateBranch
        mountedTargetPaths={COEXISTING_MOUNTS.map((m) => m.activeTargetPath)}
        onSwitchWorktree={vi.fn()}
        onAttachWorktree={vi.fn()}
      />,
    );

    expect(html).toContain('data-slot="branch-already-mounted-badge"');
    expect(html).toContain('已并列');
    expect(html).toContain('data-slot="branch-parallel-attach-btn"');
    expect(html).toContain('data-slot="branch-parallel-create-btn"');
  });
});
