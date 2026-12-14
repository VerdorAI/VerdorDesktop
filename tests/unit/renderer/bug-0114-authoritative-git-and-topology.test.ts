import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

describe('BUG 0114: authoritative topology isWorktree, safe revision parse & zero hallucinated diffs', () => {
  afterEach(() => {
    setVerdorClientForTests(null);
    useProjectStore.getState().reset();
    useSessionStore.getState().reset();
    useWorkspaceStore.getState().reset();
  });

  it('handles non-numeric revision safely without throwing BigInt SyntaxError in registerRepo', async () => {
    setVerdorClientForTests({
      project: {
        registerRepo: vi.fn(async () => ({
          repoId: 'repo-1',
          displayName: 'Demo',
          originRootPath: '/tmp/demo',
          description: 'desc',
          tags: [],
          revision: 'rev-non-numeric',
          descriptionPending: false,
        })),
      },
    } as unknown as VerdorClient);

    useProjectStore.setState({
      registeredRepos: [
        {
          repoId: 'repo-1',
          displayName: 'Old',
          originRootPath: '/tmp/demo',
          description: '',
          tags: [],
          revision: 'invalid-old-rev',
        } as never,
      ],
    });

    await expect(
      useProjectStore.getState().registerRepo({
        originRootPath: '/tmp/demo',
        displayName: 'Demo',
      }),
    ).resolves.toMatchObject({ repoId: 'repo-1', displayName: 'Demo' });
  });

  it('uses authoritative notice.isWorktree without cross-store optimistic overwrite', async () => {
    const loadProject = vi.fn(async () => ({
      projectId: 'proj-1',
      displayName: 'P1',
      layoutMode: 'single',
      projectionDir: '/tmp/p/proj-1',
      mounts: [
        {
          mountId: 'm-1',
          repoId: 'r-1',
          mountAlias: 'repo',
          originRootPath: '/tmp/repo',
          activeTargetPath: '/tmp/repo-wt',
          activeWorktreeBranch: 'feat/test',
          isWorktree: true,
          status: 'active',
        },
      ],
    }));

    setVerdorClientForTests({
      project: {
        getProject: loadProject,
      },
      listSessions: vi.fn(async () => []),
    } as unknown as VerdorClient);

    useProjectStore.setState({
      projectsById: {
        'proj-1': {
          projectId: 'proj-1',
          displayName: 'P1',
          layoutMode: 'single',
          projectionDir: '/tmp/p/proj-1',
          mounts: [
            {
              mountId: 'm-1',
              repoId: 'r-1',
              mountAlias: 'repo',
              originRootPath: '/tmp/repo',
              activeTargetPath: '/tmp/repo',
              activeWorktreeBranch: '',
              isWorktree: false,
              status: 'active',
            },
          ],
        } as never,
      },
    });

    // 发送带权威 isWorktree: false 的通知（即使路径不同，也采信 Daemon 权威字段而非字符串不等猜想）
    await useProjectStore.getState().handleNotice({
      noticeId: '1',
      timestampUnixMs: '1000',
      payload: 'projectTopologyChanged',
      projectTopologyChanged: {
        projectId: 'proj-1',
        action: 'switch_worktree',
        mountId: 'm-1',
        mountAlias: 'repo',
        activeTargetPath: '/tmp/repo-canonical-alias',
        activeWorktreeBranch: '',
        layoutMode: 'single',
        isWorktree: false,
      },
    } as never);

    expect(loadProject).toHaveBeenCalledWith('proj-1');
  });

  it('does not fabricate unified diff from timeline tool output when GetFileDiff is unimplemented', async () => {
    const unimplementedErr = Object.assign(new Error('UNIMPLEMENTED'), { grpcCode: 12 });
    setVerdorClientForTests({
      getFileDiff: vi.fn(async () => {
        throw unimplementedErr;
      }),
    } as unknown as VerdorClient);

    // 即使时间线存在旧的工具输出，loadFileDiff 也不应从中伪造幻觉补丁
    useSessionStore.setState({
      view: {
        ...useSessionStore.getState().view,
        items: [
          {
            kind: 'tool_call',
            id: 'tc-1',
            toolCallId: 'tc-1',
            toolName: 'edit_file',
            inputJson: '{}',
            output: '@@ -1,1 +1,1 @@\n-old\n+hallucinated',
            isError: false,
            activity: { filePath: 'src/a.ts', kind: 'edit', label: 'edit' },
            diffStats: { added: 1, removed: 1 },
          } as never,
        ],
      },
    });

    const diff = await useWorkspaceStore.getState().loadFileDiff('/tmp/repo', 'src/a.ts', false);
    expect(diff.unifiedDiff).toBe('');
    expect(diff.additions).toBe(0);
    expect(diff.deletions).toBe(0);
  });
});
