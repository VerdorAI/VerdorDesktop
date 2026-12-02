import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SessionSummary__Output } from '@shared/types/index';
import {
  filterProjectGroups,
  resolveSessionDisplayTitle,
  sortSessionsWithPins,
} from '@/features/sidebar';
import { groupSessionsByProject } from '@/stores/session.store';
import { deriveSidebarSessionIndicator } from '@/stores/ui.store';

function makeSession(
  overrides: Partial<SessionSummary__Output> & { sessionId: string },
): SessionSummary__Output {
  return {
    sessionId: overrides.sessionId,
    title: overrides.title ?? '默认对话',
    workspaceRoot: overrides.workspaceRoot ?? '/repo/desktop',
    effectiveCwd: overrides.effectiveCwd ?? overrides.workspaceRoot ?? '/repo/desktop',
    worktreePath: overrides.worktreePath ?? '',
    worktreeBranch: overrides.worktreeBranch ?? '',
    harnessKind: overrides.harnessKind ?? 'HARNESS_KIND_UNSPECIFIED',
    harnessCapabilities: overrides.harnessCapabilities ?? null,
    externalSessionId: overrides.externalSessionId ?? '',
    instructionMeta: overrides.instructionMeta ?? null,
    latestSeq: overrides.latestSeq ?? '1',
    activeTurnId: overrides.activeTurnId ?? '',
    turnStatus: overrides.turnStatus ?? 'TURN_STATUS_COMPLETED',
    createdUnixMs: overrides.createdUnixMs ?? '1000',
    updatedUnixMs: overrides.updatedUnixMs ?? '1000',
    modelProvider: overrides.modelProvider ?? '',
    modelId: overrides.modelId ?? '',
    undoCount: overrides.undoCount ?? 0,
  };
}

describe('Sidebar conversation pinning, filtering, indicator priority, and source guards', () => {
  it('places pinned conversations first within their project group and sorts unpinned by updated time descending', () => {
    const s1 = makeSession({ sessionId: 's1', title: '最老但置顶', updatedUnixMs: '1000' });
    const s2 = makeSession({ sessionId: 's2', title: '最新未置顶', updatedUnixMs: '5000' });
    const s3 = makeSession({ sessionId: 's3', title: '中等且次置顶', updatedUnixMs: '3000' });
    const s4 = makeSession({ sessionId: 's4', title: '次新未置顶', updatedUnixMs: '4000' });

    const sorted = sortSessionsWithPins([s1, s2, s3, s4], ['s1', 's3']);
    expect(sorted.map((s) => s.sessionId)).toEqual(['s1', 's3', 's2', 's4']);
  });

  it('never breaks project grouping when conversations in an older project are pinned', () => {
    const sessions: SessionSummary__Output[] = [
      makeSession({
        sessionId: 'd-new',
        title: 'Desktop 最新对话',
        workspaceRoot: '/work/ZephyrDesktop',
        updatedUnixMs: '9000',
      }),
      makeSession({
        sessionId: 'd-old',
        title: 'Desktop 较旧对话',
        workspaceRoot: '/work/ZephyrDesktop',
        updatedUnixMs: '2000',
      }),
      makeSession({
        sessionId: 'b-pinned',
        title: 'Daemon 置顶对话',
        workspaceRoot: '/work/ZephyrDaemon',
        updatedUnixMs: '1000',
      }),
      makeSession({
        sessionId: 'b-other',
        title: 'Daemon 最新对话',
        workspaceRoot: '/work/ZephyrDaemon',
        updatedUnixMs: '5000',
      }),
    ];

    const groups = groupSessionsByProject(sessions);
    const ordered = filterProjectGroups(groups, {
      pinnedSessionIds: ['b-pinned', 'd-old'],
    });

    // Project group order stays governed by project recency (no folder pinning)
    expect(ordered.map((g) => g.projectName)).toEqual(['ZephyrDesktop', 'ZephyrDaemon']);
    // Within each project group, pinned conversation rises to the top without crossing projects
    expect(ordered[0].sessions.map((s) => s.sessionId)).toEqual(['d-old', 'd-new']);
    expect(ordered[1].sessions.map((s) => s.sessionId)).toEqual(['b-pinned', 'b-other']);
  });

  it('filters project groups by project name, raw conversation title, and localSessionAliases', () => {
    const sessions: SessionSummary__Output[] = [
      makeSession({
        sessionId: 'sess-a',
        title: '悬浮壳层架构重构',
        workspaceRoot: '/work/ZephyrDesktop',
        updatedUnixMs: '5000',
      }),
      makeSession({
        sessionId: 'sess-b',
        title: '空壳草稿',
        workspaceRoot: '/work/ZephyrDesktop',
        updatedUnixMs: '4000',
      }),
      makeSession({
        sessionId: 'sess-c',
        title: 'SessionActor 帧合流',
        workspaceRoot: '/work/ZephyrDaemon',
        updatedUnixMs: '3000',
      }),
    ];

    const groups = groupSessionsByProject(sessions);
    const localSessionAliases = {
      'sess-b': '幽篁自定义别名 · PTY 压测',
    };

    // 1. Matches project name -> keeps all sessions in that project
    const byProject = filterProjectGroups(groups, {
      query: 'zephyrdaemon',
      localSessionAliases,
    });
    expect(byProject).toHaveLength(1);
    expect(byProject[0].projectName).toBe('ZephyrDaemon');
    expect(byProject[0].sessions.map((s) => s.sessionId)).toEqual(['sess-c']);

    // 2. Matches raw title
    const byRawTitle = filterProjectGroups(groups, {
      query: '悬浮壳层',
      localSessionAliases,
    });
    expect(byRawTitle).toHaveLength(1);
    expect(byRawTitle[0].sessions.map((s) => s.sessionId)).toEqual(['sess-a']);

    // 3. Matches localSessionAliases
    const byAlias = filterProjectGroups(groups, {
      query: 'PTY 压测',
      localSessionAliases,
    });
    expect(byAlias).toHaveLength(1);
    expect(byAlias[0].projectName).toBe('ZephyrDesktop');
    expect(byAlias[0].sessions.map((s) => s.sessionId)).toEqual(['sess-b']);

    // 4. Display title resolves alias > raw title > fallback '新对话'
    expect(resolveSessionDisplayTitle(sessions[1], localSessionAliases)).toBe(
      '幽篁自定义别名 · PTY 压测',
    );
    expect(resolveSessionDisplayTitle(sessions[0], localSessionAliases)).toBe('悬浮壳层架构重构');
    expect(resolveSessionDisplayTitle(makeSession({ sessionId: 'empty', title: '   ' }), {})).toBe(
      '新对话',
    );
  });

  it('enforces mutually exclusive status dot priority: approval_needed > running > unread > idle', () => {
    expect(
      deriveSidebarSessionIndicator({
        sessionId: 's1',
        activeSessionId: 's2',
        pendingApprovalCount: 2,
        isStreaming: true,
        latestSeq: 20,
        lastReadSeq: 5,
      }),
    ).toBe('approval_needed');

    expect(
      deriveSidebarSessionIndicator({
        sessionId: 's1',
        activeSessionId: 's2',
        pendingApprovalCount: 0,
        isStreaming: true,
        latestSeq: 20,
        lastReadSeq: 5,
      }),
    ).toBe('running');

    expect(
      deriveSidebarSessionIndicator({
        sessionId: 's1',
        activeSessionId: 's2',
        pendingApprovalCount: 0,
        isStreaming: false,
        latestSeq: 20,
        lastReadSeq: 5,
      }),
    ).toBe('unread');

    expect(
      deriveSidebarSessionIndicator({
        sessionId: 's1',
        activeSessionId: 's1',
        pendingApprovalCount: 0,
        isStreaming: false,
        latestSeq: 20,
        lastReadSeq: 5,
      }),
    ).toBe('idle');

    expect(
      deriveSidebarSessionIndicator({
        sessionId: 's1',
        activeSessionId: 's2',
        pendingApprovalCount: 0,
        isStreaming: false,
        latestSeq: 5,
        lastReadSeq: 5,
      }),
    ).toBe('idle');
  });

  it('guarantees ProjectTree.tsx has no folder pin controls or star symbols, and renders trailing Pin + no-scrollbar', () => {
    const projectTreePath = resolve(
      process.cwd(),
      'src/renderer/features/sidebar/ProjectTree.tsx',
    );
    const source = readFileSync(projectTreePath, 'utf8');

    // Hard red line: zero star characters & zero folder pinning toggles
    expect(source).not.toContain('★');
    expect(source).not.toMatch(/pinnedProject|togglePinProject|pinFolder|data-pin-proj/i);

    // Must use hidden-scrollbar class for internal scrolling
    expect(source).toContain('no-scrollbar');

    // Must render trailing Pin icon indicator with data-slot="session-pin-indicator"
    expect(source).toContain('data-slot="session-pin-indicator"');
    expect(source).toMatch(/<Pin\b[^>]*size-3[^>]*strokeWidth=\{1\.75\}/);

    // Trailing pin indicator must appear AFTER renderIndicatorDot(indicator) in the conversation row
    const dotIndex = source.indexOf('{renderIndicatorDot(indicator)}');
    const pinSlotIndex = source.indexOf('data-slot="session-pin-indicator"');
    expect(dotIndex).toBeGreaterThan(-1);
    expect(pinSlotIndex).toBeGreaterThan(dotIndex);
  });
});
