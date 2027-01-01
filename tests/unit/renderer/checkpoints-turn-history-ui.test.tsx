/**
 * `[Test]` Git「对话记录」（Turn Checkpoints）轻量概览列表、复用 Git 历史轨道/行原语、按需单轮明细与宽屏 Diff 联动测试。
 */

import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@base-ui/react/context-menu', () => {
  const Pass = () => null;
  return {
    ContextMenu: {
      Root: ({ children }: { children?: React.ReactNode }) => React.createElement(React.Fragment, null, children),
      Trigger: ({ render, children }: { render?: React.ReactElement<Record<string, unknown>>; children?: React.ReactNode }) =>
        render ? React.cloneElement(render, undefined, children) : React.createElement('div', null, children),
      Portal: Pass, Positioner: Pass, Popup: Pass, Item: Pass, Separator: Pass,
    },
  };
});

vi.mock('@/components/ui/dialog', () => {
  const Box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  return {
    Dialog: ({ open, children }: { open?: boolean; children?: React.ReactNode }) =>
      open ? React.createElement('div', { 'data-slot': 'mock-dialog' }, children) : null,
    DialogContent: Box, DialogHeader: Box, DialogTitle: Box, DialogDescription: Box, DialogFooter: Box, DialogClose: Box,
  };
});

vi.mock('@/components/common', () => ({
  DiffViewer: ({ filePath, diff }: { filePath: string; diff: string }) =>
    React.createElement('pre', { 'data-slot': 'mock-diff-viewer', 'data-file': filePath }, diff),
}));

vi.mock('@/features/right-side/git/GitDiffSheet', () => ({ GitDiffSheet: () => null }));
vi.mock('@/features/right-side/git/GitHistoryView', () => ({
  GitHistoryView: () => null,
  resolveDefaultHistoryMountId: () => null,
}));

import zhRightSide from '@shared/i18n/locales/zh-CN/rightSide.json';
import enRightSide from '@shared/i18n/locales/en-US/rightSide.json';
import {
  normalizeSessionSummary,
  type CheckpointFileChange__Output,
  type GetTurnCheckpointDetailResponse__Output,
  type ListTurnCheckpointsResponse__Output,
  type TurnCheckpointSummary__Output,
} from '@shared/types/index';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import { RightGitPane } from '@/features/right-side/RightGitPane';
import { CheckpointDiffSheet } from '@/features/workspace-inspector/CheckpointDiffSheet';
import { CheckpointsTab } from '@/features/workspace-inspector/CheckpointsTab';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { installMiniDomWithRaf, type MiniEl } from './helpers/mini-dom-harness';

const FIXTURE_ROOT = '/fixture/repo';
const SAMPLE_FILES: readonly CheckpointFileChange__Output[] = [
  { mountKey: 'root', mountAlias: '', path: 'src/renderer/RightGitPane.tsx', oldPath: '', status: 'M', additions: 12, deletions: 4, isBinary: false },
  { mountKey: 'root', mountAlias: '', path: 'src/renderer/CheckpointDiffSheet.tsx', oldPath: '', status: 'A', additions: 48, deletions: 0, isBinary: false },
];

let restoreDom: (() => void) | null = null;
let activeRoot: ReturnType<typeof createRoot> | null = null;

function makeOverviewCheckpoint(
  turnId: string,
  turnSeq: string,
  opts: { canRollbackFiles: boolean; turnFilesChanged?: number; turnAdditions?: number; turnDeletions?: number },
): TurnCheckpointSummary__Output {
  return {
    turnId, turnSeq, createdUnixMs: String(Date.now() - 120_000),
    canRollbackConversation: true, canRollbackFiles: opts.canRollbackFiles,
    cumulativeFilesChanged: 0, cumulativeAdditions: 0, cumulativeDeletions: 0,
    files: [], skippedLargeFiles: [], statsComputed: !opts.canRollbackFiles,
    turnFilesChanged: opts.turnFilesChanged ?? 0,
    turnAdditions: opts.turnAdditions ?? 0,
    turnDeletions: opts.turnDeletions ?? 0,
  };
}

function makeDetailedCheckpoint(
  turnId: string,
  turnSeq: string,
  files: readonly CheckpointFileChange__Output[],
): TurnCheckpointSummary__Output {
  const additions = files.reduce((sum, f) => sum + f.additions, 0);
  const deletions = files.reduce((sum, f) => sum + f.deletions, 0);
  return {
    turnId, turnSeq, createdUnixMs: String(Date.now() - 120_000),
    canRollbackConversation: true, canRollbackFiles: files.length > 0,
    cumulativeFilesChanged: files.length, cumulativeAdditions: additions, cumulativeDeletions: deletions,
    files: [...files], skippedLargeFiles: [], statsComputed: true,
    turnFilesChanged: files.length, turnAdditions: additions, turnDeletions: deletions,
  };
}

function findEls(node: MiniEl | HTMLElement, predicate: (el: MiniEl) => boolean, out: MiniEl[] = []): MiniEl[] {
  const el = node as MiniEl;
  if (el.nodeType === 1 && predicate(el)) out.push(el);
  for (const child of el.childNodes) findEls(child, predicate, out);
  return out;
}

function textOf(node: MiniEl): string {
  if (node.nodeType === 3 || node.childNodes.length === 0) return node.textContent;
  return node.childNodes.map(textOf).join('');
}

function clickEl(el: MiniEl): void {
  const key = Object.keys(el).find((k) => k.startsWith('__reactProps$'));
  const props = key ? (el as unknown as Record<string, { onClick?: (e: unknown) => void }>)[key] : null;
  if (!props?.onClick) throw new Error(`未找到 onClick: ${el.tagName}`);
  props.onClick({ preventDefault: () => {}, stopPropagation: () => {}, currentTarget: el, target: el });
}

async function flush(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
}

function seedSessionAndRepo(subView: 'changes' | 'checkpoints' = 'changes'): void {
  useProjectStore.setState({
    projectsById: {
      p1: {
        projectId: 'p1',
        displayName: 'Verdor',
        mounts: [{ mountId: 'm1', originRootPath: FIXTURE_ROOT, activeTargetPath: FIXTURE_ROOT, mountAlias: 'Verdor', status: 'active' }],
      } as never,
    },
  });
  const summary = normalizeSessionSummary({
    sessionId: 'sess-turns-ui',
    projectId: 'p1',
    title: '对话记录重构验证',
    workspaceRoot: FIXTURE_ROOT,
    effectiveCwd: FIXTURE_ROOT,
    harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
    harnessCapabilities: {
      supportsStreaming: true,
      supportsConversationRollback: true,
      supportsCheckpointUndo: true,
    },
    latestSeq: '4',
    undoCount: 2,
    redoCount: 0,
  });
  useSessionStore.setState({
    activeSessionId: summary.sessionId,
    committedTurns: [
      {
        turnId: 'turn-1',
        startedUnixMs: Date.now() - 300_000,
        settledUnixMs: Date.now() - 290_000,
        items: [{ id: 'u1', kind: 'user', text: '先聊聊架构思路', seq: 1, timestampUnixMs: Date.now() - 300_000 }],
      } as never,
      {
        turnId: 'turn-2',
        startedUnixMs: Date.now() - 120_000,
        settledUnixMs: Date.now() - 110_000,
        items: [{ id: 'u2', kind: 'user', text: '重构对话记录紧凑列表与宽屏 Diff', seq: 3, timestampUnixMs: Date.now() - 120_000 }],
      } as never,
    ],
    view: {
      ...useSessionStore.getState().view,
      session: summary,
      capabilities: summary.harnessCapabilities,
      pendingApprovals: [],
    },
  });
  useWorkspaceStore.setState({
    gitSubView: subView,
    gitStatusRoot: FIXTURE_ROOT,
    gitStatusByRoot: {
      [FIXTURE_ROOT]: { isGitRepo: true, branch: 'master', ahead: 0, behind: 0, changes: [], unpushedCommits: [] } as never,
    },
  });
}

afterEach(async () => {
  if (activeRoot) {
    const r = activeRoot;
    activeRoot = null;
    await React.act(async () => { r.unmount(); });
  }
  restoreDom?.();
  restoreDom = null;
  setVerdorClientForTests(null);
  useWorkspaceStore.getState().reset();
  useProjectStore.getState().reset();
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
  vi.restoreAllMocks();
});

describe('Git 对话记录（Turn Checkpoints）轻量概览、复用历史轨道与按需详情', () => {
  it('双语 i18n 与 RightGitPane 分段栏统一使用「对话记录 / Turns」', async () => {
    expect(zhRightSide.git.tabs.checkpoints).toBe('对话记录');
    expect(enRightSide.git.tabs.checkpoints).toBe('Turns');

    seedSessionAndRepo('changes');
    const dom = installMiniDomWithRaf();
    restoreDom = dom.restore;
    activeRoot = createRoot(dom.container as unknown as HTMLElement);
    await React.act(async () => {
      activeRoot!.render(
        React.createElement(RightGitPane, { paneIdx: 0, pane: useUiStore.getState().panes[0]! }),
      );
      await flush();
    });
    const navButtons = findEls(dom.container, (el) => el.tagName === 'BUTTON').map(textOf);
    expect(navButtons).toContain('对话记录');
    expect(navButtons).not.toContain('检查');
  });

  it('首屏仅走 summaryOnly 轻量列表，复用历史泳道 SVG，点击具体轮次才按需调用 getTurnCheckpointDetail 且缓存复用', async () => {
    seedSessionAndRepo('checkpoints');
    const listTurnCheckpoints = vi.fn(
      async (): Promise<ListTurnCheckpointsResponse__Output> => ({
        checkpoints: [
          makeOverviewCheckpoint('turn-1', '1', { canRollbackFiles: false }),
          makeOverviewCheckpoint('turn-2', '3', {
            canRollbackFiles: true,
            turnFilesChanged: 2,
            turnAdditions: 60,
            turnDeletions: 4,
          }),
        ],
        hasExternalUncommittedDrift: false,
        externalDriftFiles: [],
      }),
    );
    const getTurnCheckpointDetail = vi.fn(
      async (): Promise<GetTurnCheckpointDetailResponse__Output> => ({
        checkpoint: makeDetailedCheckpoint('turn-2', '3', SAMPLE_FILES),
        hasExternalUncommittedDrift: false,
        externalDriftFiles: [],
      }),
    );
    const getTurnCheckpointDiff = vi.fn(async () => ({
      unifiedDiff: '@@ -1 +1 @@\n-old\n+new',
      truncated: false,
      isBinary: false,
    }));
    setVerdorClientForTests({
      listTurnCheckpoints,
      getTurnCheckpointDetail,
      getTurnCheckpointDiff,
    } as unknown as VerdorClient);

    const onOpenFileDiff = vi.fn();
    const dom = installMiniDomWithRaf();
    restoreDom = dom.restore;
    activeRoot = createRoot(dom.container as unknown as HTMLElement);

    await React.act(async () => {
      activeRoot!.render(React.createElement(CheckpointsTab, { onOpenFileDiff }));
      await flush();
    });

    // 1. 首屏请求必须是轻量 summaryOnly，不触发详情与 Diff RPC，且复用 CommitGraphSvg
    expect(listTurnCheckpoints).toHaveBeenCalledWith({
      sessionId: 'sess-turns-ui',
      includeFileList: false,
      summaryOnly: true,
    });
    expect(getTurnCheckpointDetail).not.toHaveBeenCalled();
    expect(getTurnCheckpointDiff).not.toHaveBeenCalled();

    const rows = findEls(dom.container, (el) => el.getAttribute('data-slot') === 'checkpoint-row');
    expect(rows).toHaveLength(2);
    expect(findEls(dom.container, (el) => el.getAttribute('data-slot') === 'checkpoint-graph-svg')).toHaveLength(2);
    expect(findEls(dom.container, (el) => el.getAttribute('data-slot') === 'checkpoint-file-row')).toHaveLength(0);

    const firstRowText = textOf(rows[0]);
    expect(firstRowText).toContain('最新');
    expect(firstRowText).toContain('重构对话记录紧凑列表与宽屏 Diff');
    expect(firstRowText).toContain('#2');
    expect(firstRowText).toContain('+60');
    expect(firstRowText).toContain('-4');
    expect(textOf(rows[1])).toContain('仅对话');

    // 2. 点击首轮：按需调用 getTurnCheckpointDetail 一次并展开文件清单
    await React.act(async () => {
      clickEl(rows[0]);
      await flush();
    });
    expect(getTurnCheckpointDetail).toHaveBeenCalledTimes(1);
    expect(getTurnCheckpointDetail).toHaveBeenCalledWith({
      sessionId: 'sess-turns-ui',
      turnId: 'turn-2',
    });
    const fileRows = findEls(dom.container, (el) => el.getAttribute('data-slot') === 'checkpoint-file-row');
    expect(fileRows).toHaveLength(2);
    expect(textOf(fileRows[0])).toContain('RightGitPane.tsx');
    expect(getTurnCheckpointDiff).not.toHaveBeenCalled();

    // 3. 再次收起并重开：直接命中缓存，不重复请求 getTurnCheckpointDetail
    await React.act(async () => {
      clickEl(rows[0]);
      await flush();
    });
    await React.act(async () => {
      clickEl(rows[0]);
      await flush();
    });
    expect(getTurnCheckpointDetail).toHaveBeenCalledTimes(1);

    // 4. 点击具体文件：透传目标给宿主宽屏 Sheet
    const fileRowsAgain = findEls(dom.container, (el) => el.getAttribute('data-slot') === 'checkpoint-file-row');
    await React.act(async () => {
      clickEl(fileRowsAgain[0]);
      await flush();
    });
    expect(onOpenFileDiff).toHaveBeenCalledWith(
      expect.objectContaining({
        turnId: 'turn-2',
        displayIndex: 2,
        mountKey: 'root',
        path: 'src/renderer/RightGitPane.tsx',
      }),
    );
  });

  it('旧版 Daemon 返回 UNIMPLEMENTED 时优雅回退 includeFileList=true 拉取明细，且 CheckpointDiffSheet 正常按需拉取 Diff', async () => {
    seedSessionAndRepo('checkpoints');
    const listTurnCheckpoints = vi.fn(
      async ({ includeFileList }: { includeFileList?: boolean }): Promise<ListTurnCheckpointsResponse__Output> => ({
        checkpoints: includeFileList
          ? [makeDetailedCheckpoint('turn-2', '3', [SAMPLE_FILES[0]])]
          : [makeOverviewCheckpoint('turn-2', '3', { canRollbackFiles: true, turnFilesChanged: 1 })],
        hasExternalUncommittedDrift: false,
        externalDriftFiles: [],
      }),
    );
    const getTurnCheckpointDetail = vi.fn(async () => {
      throw new Error('12 UNIMPLEMENTED: unknown method GetTurnCheckpointDetail');
    });
    const getTurnCheckpointDiff = vi.fn(async () => ({
      unifiedDiff: '--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old\n+new',
      truncated: false,
      isBinary: false,
    }));
    setVerdorClientForTests({
      listTurnCheckpoints,
      getTurnCheckpointDetail,
      getTurnCheckpointDiff,
    } as unknown as VerdorClient);

    const Harness: React.FC = () => {
      const pane = useUiStore((s) => s.panes[0]!);
      return React.createElement(RightGitPane, { paneIdx: 0, pane });
    };

    const dom = installMiniDomWithRaf();
    restoreDom = dom.restore;
    activeRoot = createRoot(dom.container as unknown as HTMLElement);

    await React.act(async () => {
      activeRoot!.render(React.createElement(Harness));
      await flush();
    });

    const cpRow = findEls(dom.container, (el) => el.getAttribute('data-slot') === 'checkpoint-row')[0];
    await React.act(async () => {
      clickEl(cpRow);
      await flush(10);
    });
    expect(getTurnCheckpointDetail).toHaveBeenCalledTimes(1);
    expect(listTurnCheckpoints).toHaveBeenLastCalledWith({
      sessionId: 'sess-turns-ui',
      includeFileList: true,
    });
    const fileRow = findEls(dom.container, (el) => el.getAttribute('data-slot') === 'checkpoint-file-row')[0];
    await React.act(async () => {
      clickEl(fileRow);
      await flush();
    });
    expect(useUiStore.getState().panes[0]!.sheetOpen).toBe(true);
    expect(findEls(dom.container, (el) => el.getAttribute('data-slot') === 'right-checkpoint-sheet')).toHaveLength(1);
    expect(getTurnCheckpointDiff).toHaveBeenCalledTimes(1);
  });
});
