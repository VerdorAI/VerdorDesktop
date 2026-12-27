import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { GitStatusCard, openBoardChanges } from '@/features/right-side/board/GitStatusCard';

const actions = vi.hoisted(() => ({
  setGitTargetRoot: vi.fn(), setGitSubView: vi.fn(), setDiffFilter: vi.fn(),
  openRightSideForDiff: vi.fn(), collapsePaneSheet: vi.fn(),
}));
vi.mock('@/stores/ui.store', () => {
  const uiState = { resolvedMotionMode: 'full', isWindowVisible: true };
  return {
    useUiStore: Object.assign(
      (select?: (value: typeof uiState) => unknown) => (select ? select(uiState) : uiState),
      { getState: () => actions },
    ),
  };
});
vi.mock('@/stores/workspace.store', () => {
  const clean = { branch: 'main', isGitRepo: true, dirty: false, changes: [], ahead: 0, behind: 0 };
  const state = { gitStatusByRoot: {
    '/a': clean, '/b': clean,
    '/worktree': { ...clean, branch: 'topic', changes: [{ path: 'secret.ts' }] },
    '/remote': { ...clean, behind: 2 },
    '/other': { ...clean, branch: 'unmounted' },
  } };
  return { useWorkspaceStore: Object.assign((select: (value: typeof state) => unknown) => select(state), { getState: () => actions }) };
});

const git = { branch: 'focus', isGitRepo: true, ahead: 1, behind: 0, dirtyCount: 0, summary: '', workspaceRoleLabel: '' };
function render(roots: string[]) {
  const repos = roots.map((root) => ({ root, name: root.slice(1), branch: '' }));
  const scope = { repos, focusRoot: '/focus', projectName: 'workspace', unmounted: false };
  return renderToStaticMarkup(<GitStatusCard git={git} scope={scope} paneIdx={1} />);
}

it('只渲染挂载仓，未同步与有远端差异的仓不混入无变更折叠组', () => {
  const html = render(['/a', '/worktree', '/focus', '/b', '/remote', '/pending']);
  const [active, quiet] = html.split('data-slot="board-git-quiet-group"');
  expect(active).toContain('worktree · topic');
  expect(active).toContain('pending · 待同步');
  expect(active).toContain('↓2');
  expect(active.match(/↑1/g)).toHaveLength(1);
  expect(quiet).toContain('其余 2 个项目无变更');
  expect(quiet).toContain('data-slot="velvet-collapse"');
  expect(quiet.match(/board-git-row/g)).toHaveLength(2);
  expect(html).not.toMatch(/secret.ts|unmounted|board-git-actions/);
});

it('单个干净仓保留直达入口', () => {
  const html = render(['/a']);
  expect(html).toContain('工作树干净');
  expect(html).not.toContain('data-slot="board-git-quiet-group"');
});

it('进入指定分栏的仓库变更列表，不打开文件详情', () => {
  openBoardChanges('/worktree', 1);
  expect(actions.setGitTargetRoot).toHaveBeenCalledWith('/worktree');
  expect(actions.setGitSubView).toHaveBeenCalledWith('changes');
  expect(actions.setDiffFilter).toHaveBeenCalledWith('all');
  expect(actions.openRightSideForDiff).toHaveBeenCalledWith(null, 1);
  expect(actions.collapsePaneSheet).toHaveBeenCalledWith(1);
});
