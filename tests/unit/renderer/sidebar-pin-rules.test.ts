import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SessionSummary__Output } from '@shared/types/index';
import {
  buildSidebarStatusSections,
  deriveSidebarStatusGroup,
  filterProjectGroups,
  formatSessionMountBadge,
  matchesRepoFilter,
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
    redoCount: 0,
    projectId: overrides.projectId ?? '',
    projectHash: overrides.projectHash ?? '',
    mountedRepos: overrides.mountedRepos ?? [],
    parentSessionId: overrides.parentSessionId ?? '',
    subsessionDepth: overrides.subsessionDepth ?? 0,
    subsessionState: overrides.subsessionState ?? '',
    spawnPurpose: overrides.spawnPurpose ?? '',
    configOptions: overrides.configOptions ?? [],
    tags: overrides.tags ?? [],
    lastReadSeq: overrides.lastReadSeq ?? '0',
    pendingContextDeltaCount: overrides.pendingContextDeltaCount ?? 0,
    pinned: overrides.pinned ?? false,
    archivedUnixMs: overrides.archivedUnixMs ?? '0',
    hasArchiveSnapshot: overrides.hasArchiveSnapshot ?? false,
    archiveWorktreeState: overrides.archiveWorktreeState ?? 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED',
    forkedFromSessionId: overrides.forkedFromSessionId ?? '',
    providerId: overrides.providerId ?? '',
    controlMode: overrides.controlMode ?? 'SESSION_CONTROL_MODE_UNSPECIFIED',
    spawnedBySessionId: overrides.spawnedBySessionId ?? '',
    controlUpdatedUnixMs: overrides.controlUpdatedUnixMs ?? '0',
    activeSegmentId: overrides.activeSegmentId ?? '0',
    segmentCount: overrides.segmentCount ?? 0,
    pendingContinuationId: overrides.pendingContinuationId ?? '',
    continuationState: overrides.continuationState ?? 'CONTINUATION_PHASE_UNSPECIFIED',
    accountId: overrides.accountId ?? 'default',
    accountLabel: overrides.accountLabel ?? '',
    workspaceId: overrides.workspaceId ?? '',
    waitingForDecision: overrides.waitingForDecision ?? false,
    foregroundPhase: overrides.foregroundPhase ?? 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
    editDiff: null,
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
        workspaceRoot: '/work/VerdorDesktop',
        updatedUnixMs: '9000',
      }),
      makeSession({
        sessionId: 'd-old',
        title: 'Desktop 较旧对话',
        workspaceRoot: '/work/VerdorDesktop',
        updatedUnixMs: '2000',
      }),
      makeSession({
        sessionId: 'b-pinned',
        title: 'Daemon 置顶对话',
        workspaceRoot: '/work/VerdorDaemon',
        updatedUnixMs: '1000',
      }),
      makeSession({
        sessionId: 'b-other',
        title: 'Daemon 最新对话',
        workspaceRoot: '/work/VerdorDaemon',
        updatedUnixMs: '5000',
      }),
    ];

    const groups = groupSessionsByProject(sessions);
    const ordered = filterProjectGroups(groups, {
      pinnedSessionIds: ['b-pinned', 'd-old'],
    });

    // 项目分组顺序始终由项目最近更新时间决定（禁止文件夹置顶）
    expect(ordered.map((g) => g.projectName)).toEqual(['VerdorDesktop', 'VerdorDaemon']);
    // 同一项目分组内，置顶对话排在最前且绝不跨项目越界
    expect(ordered[0].sessions.map((s) => s.sessionId)).toEqual(['d-old', 'd-new']);
    expect(ordered[1].sessions.map((s) => s.sessionId)).toEqual(['b-pinned', 'b-other']);
  });

  it('filters project groups by project name, raw conversation title, and localSessionAliases', () => {
    const sessions: SessionSummary__Output[] = [
      makeSession({
        sessionId: 'sess-a',
        title: '悬浮壳层架构重构',
        workspaceRoot: '/work/VerdorDesktop',
        updatedUnixMs: '5000',
      }),
      makeSession({
        sessionId: 'sess-b',
        title: '空壳草稿',
        workspaceRoot: '/work/VerdorDesktop',
        updatedUnixMs: '4000',
      }),
      makeSession({
        sessionId: 'sess-c',
        title: 'SessionActor 帧合流',
        workspaceRoot: '/work/VerdorDaemon',
        updatedUnixMs: '3000',
      }),
    ];

    const groups = groupSessionsByProject(sessions);
    const localSessionAliases = {
      'sess-b': '幽篁自定义别名 · PTY 压测',
    };

    // 1. 命中项目名时保留该项目下全部分组会话
    const byProject = filterProjectGroups(groups, {
      query: 'verdordaemon',
      localSessionAliases,
    });
    expect(byProject).toHaveLength(1);
    expect(byProject[0].projectName).toBe('VerdorDaemon');
    expect(byProject[0].sessions.map((s) => s.sessionId)).toEqual(['sess-c']);

    // 2. 命中原始对话标题
    const byRawTitle = filterProjectGroups(groups, {
      query: '悬浮壳层',
      localSessionAliases,
    });
    expect(byRawTitle).toHaveLength(1);
    expect(byRawTitle[0].sessions.map((s) => s.sessionId)).toEqual(['sess-a']);

    // 3. 命中本地自定义别名 localSessionAliases
    const byAlias = filterProjectGroups(groups, {
      query: 'PTY 压测',
      localSessionAliases,
    });
    expect(byAlias).toHaveLength(1);
    expect(byAlias[0].projectName).toBe('VerdorDesktop');
    expect(byAlias[0].sessions.map((s) => s.sessionId)).toEqual(['sess-b']);

    // 4. 展示标题优先级：本地别名 > 原始标题 > 兜底文案 '新对话'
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

  it('guarantees ProjectTree.tsx and SidebarSessionRow.tsx have no folder pin controls or star symbols, and render status spine + trailing Pin + no-scrollbar', () => {
    const projectTreePath = resolve(
      process.cwd(),
      'src/renderer/features/sidebar/ProjectTree.tsx',
    );
    const sessionRowPath = resolve(
      process.cwd(),
      'src/renderer/features/sidebar/SidebarSessionRow.tsx',
    );
    const treeSource = readFileSync(projectTreePath, 'utf8');
    const rowSource = readFileSync(sessionRowPath, 'utf8');
    const combinedSource = `${treeSource}\n${rowSource}`;

    // 回归红线：禁止出现星标符号及文件夹级别置顶开关
    expect(combinedSource).not.toContain('★');
    expect(combinedSource).not.toMatch(/pinnedProject|togglePinProject|pinFolder|data-pin-proj/i);

    // 内部列表滚动区必须使用隐藏滚动条样式类
    expect(treeSource).toContain('no-scrollbar');

    // 必须渲染带 data-slot="session-pin-indicator" 的尾部置顶图标
    expect(rowSource).toContain('data-slot="session-pin-indicator"');
    expect(rowSource).toMatch(/<Pin\b[^>]*size-3[^>]*strokeWidth=\{1\.75\}/);

    // 尾部置顶图标必须在会话行中位于左侧语义状态书脊 data-slot="session-status-spine" 之后
    const spineIndex = rowSource.indexOf('data-slot="session-status-spine"');
    const pinSlotIndex = rowSource.indexOf('data-slot="session-pin-indicator"');
    expect(spineIndex).toBeGreaterThan(-1);
    expect(pinSlotIndex).toBeGreaterThan(spineIndex);
  });

  it('groups sessions with pinned first ahead of status tiers (已置顶 / 需处理 / 进行中 / 已完成待查看 / 时间轴), hides empty groups, and filters by registered repo', () => {
    const nowMs = Date.now();
    const mountDaemon = {
      mountId: 'm1',
      repoId: 'repo-daemon',
      mountAlias: 'VerdorDaemon',
      originRootPath: '/work/VerdorDaemon',
      activeTargetPath: '/work/VerdorDaemon',
      activeWorktreeBranch: 'main',
      status: 'active',
      isWorktree: false,
      sortOrder: 0,
      mountKind: 'repo_link',
      remoteUrl: '',
      cloneRef: '',
      cloneDepth: 0,
      parentMountId: '',
      autoAttachNewWorktrees: false,
    };
    const mountDesktop = {
      mountId: 'm2',
      repoId: 'repo-desktop',
      mountAlias: 'VerdorDesktop',
      originRootPath: '/work/VerdorDesktop',
      activeTargetPath: '/work/VerdorDesktop',
      activeWorktreeBranch: 'main',
      status: 'active',
      isWorktree: false,
      sortOrder: 1,
      mountKind: 'repo_link',
      remoteUrl: '',
      cloneRef: '',
      cloneDepth: 0,
      parentMountId: '',
      autoAttachNewWorktrees: false,
    };

    const sApproval = makeSession({
      sessionId: 's-approval',
      title: '申请挂载审批',
      projectId: 'p1',
      mountedRepos: [],
      updatedUnixMs: String(nowMs - 40_000),
    });
    const sUnread = makeSession({
      sessionId: 's-unread',
      title: '已完成未读',
      projectId: 'p2',
      mountedRepos: [mountDaemon],
      latestSeq: '12',
      updatedUnixMs: String(nowMs - 30_000),
    });
    const sRunning = makeSession({
      sessionId: 's-running',
      title: '流式执行中',
      projectId: 'p3',
      mountedRepos: [mountDaemon, mountDesktop],
      turnStatus: 'TURN_STATUS_RUNNING',
      updatedUnixMs: String(nowMs - 20_000),
    });
    const sIdleOldPinned = makeSession({
      sessionId: 's-idle-pin',
      title: '置顶常规对话',
      projectId: 'p4',
      mountedRepos: [mountDesktop],
      latestSeq: '5',
      updatedUnixMs: String(nowMs - 10 * 86_400_000),
    });
    const sIdleNew = makeSession({
      sessionId: 's-idle-new',
      title: '最新常规对话',
      projectId: 'p5',
      mountedRepos: [],
      latestSeq: '5',
      updatedUnixMs: String(nowMs - 5_000),
    });

    expect(deriveSidebarStatusGroup('approval_needed')).toBe('attention');
    expect(deriveSidebarStatusGroup('running')).toBe('running');
    expect(deriveSidebarStatusGroup('failed')).toBe('attention');
    expect(deriveSidebarStatusGroup('unread')).toBe('completed_unread');
    expect(deriveSidebarStatusGroup('idle')).toBe('today');
    // 已置顶在任意状态下都归属 pinned，绝不跳转至下方状态分组
    expect(deriveSidebarStatusGroup('approval_needed', true)).toBe('pinned');
    expect(deriveSidebarStatusGroup('running', true)).toBe('pinned');
    expect(deriveSidebarStatusGroup('failed', true)).toBe('pinned');
    expect(deriveSidebarStatusGroup('unread', true)).toBe('pinned');
    expect(deriveSidebarStatusGroup('idle', true, 'earlier')).toBe('pinned');

    // 微标规则：0 不显、1 显名、N 显 <主仓> +(N-1)
    expect(formatSessionMountBadge(sApproval)).toBeNull();
    expect(formatSessionMountBadge(sUnread)?.label).toBe('VerdorDaemon');
    expect(formatSessionMountBadge(sRunning)?.label).toBe('VerdorDaemon +1');

    const sections = buildSidebarStatusSections({
      sessions: [sUnread, sIdleNew, sRunning, sIdleOldPinned, sApproval],
      activeSessionId: 's-idle-new',
      pendingApprovalBySession: { 's-approval': 1 },
      sessionReadSeq: { 's-unread': 3, 's-idle-pin': 5, 's-idle-new': 5 },
      pinnedSessionIds: ['s-idle-pin'],
      nowUnixMs: nowMs,
    });

    expect(sections.map((sec) => sec.id)).toEqual([
      'pinned',
      'attention',
      'running',
      'completed_unread',
      'today',
    ]);
    expect(sections[0].label).toBe('已置顶');
    expect(sections[0].items.map((i) => i.session.sessionId)).toEqual(['s-idle-pin']);
    expect(sections[1].label).toBe('需处理');
    expect(sections[1].items.map((i) => i.session.sessionId)).toEqual(['s-approval']);
    expect(sections[2].label).toBe('进行中');
    expect(sections[2].items.map((i) => i.session.sessionId)).toEqual(['s-running']);
    expect(sections[3].label).toBe('已完成待查看');
    expect(sections[3].items.map((i) => i.session.sessionId)).toEqual(['s-unread']);
    expect(sections[4].label).toBe('今天');
    expect(sections[4].items.map((i) => i.session.sessionId)).toEqual(['s-idle-new']);

    // 空态分组自动隐藏（仅常规对话时直接进入时间轴）
    const idleOnly = buildSidebarStatusSections({
      sessions: [sIdleNew, sIdleOldPinned],
      activeSessionId: 's-idle-new',
      sessionReadSeq: { 's-idle-pin': 5, 's-idle-new': 5 },
      nowUnixMs: nowMs,
    });
    expect(idleOnly.map((sec) => sec.id)).toEqual(['today', 'earlier']);

    // 项目筛选芯片过滤
    const filterRepo = {
      revision: '1',
      repoId: 'repo-desktop',
      displayName: 'VerdorDesktop',
      originRootPath: '/work/VerdorDesktop',
      description: '',
      tags: [],
      createdUnixMs: '1000',
      updatedUnixMs: '1000',
    };
    expect(matchesRepoFilter(sRunning, filterRepo)).toBe(true);
    expect(matchesRepoFilter(sIdleOldPinned, filterRepo)).toBe(true);
    expect(matchesRepoFilter(sUnread, filterRepo)).toBe(false);

    const filteredSections = buildSidebarStatusSections({
      sessions: [sUnread, sIdleNew, sRunning, sIdleOldPinned, sApproval],
      activeSessionId: null,
      sessionReadSeq: { 's-idle-pin': 5 },
      filterRepo,
      nowUnixMs: nowMs,
    });
    expect(filteredSections.flatMap((s) => s.items.map((i) => i.session.sessionId))).toEqual([
      's-running',
      's-idle-pin',
    ]);

    const filteredWithPinned = buildSidebarStatusSections({
      sessions: [sUnread, sIdleNew, sRunning, sIdleOldPinned, sApproval],
      activeSessionId: null,
      sessionReadSeq: { 's-idle-pin': 5 },
      pinnedSessionIds: ['s-idle-pin'],
      filterRepo,
      nowUnixMs: nowMs,
    });
    expect(filteredWithPinned.flatMap((s) => s.items.map((i) => i.session.sessionId))).toEqual([
      's-idle-pin',
      's-running',
    ]);
  });

  it('keeps pinned sessions permanently in the leading pinned section regardless of runtime status changes and preserves their status indicators', () => {
    const nowMs = Date.now();
    const pinnedRunning = makeSession({
      sessionId: 'pin-running',
      title: '置顶执行中对话',
      turnStatus: 'TURN_STATUS_RUNNING',
      pinned: true,
      updatedUnixMs: String(nowMs - 1_000),
    });
    const pinnedApproval = makeSession({
      sessionId: 'pin-approval',
      title: '置顶待审批对话',
      turnStatus: 'TURN_STATUS_RUNNING',
      pinned: true,
      updatedUnixMs: String(nowMs - 20_000),
    });
    const pinnedDecision = makeSession({
      sessionId: 'pin-decision',
      title: '置顶待决策对话',
      turnStatus: 'TURN_STATUS_COMPLETED',
      waitingForDecision: true,
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
      editDiff: null,
      latestSeq: '8',
      lastReadSeq: '8',
      updatedUnixMs: String(nowMs - 30_000),
    });
    const pinnedFailed = makeSession({
      sessionId: 'pin-failed',
      title: '置顶失败对话',
      turnStatus: 'TURN_STATUS_FAILED',
      updatedUnixMs: String(nowMs - 40_000),
    });
    const pinnedUnread = makeSession({
      sessionId: 'pin-unread',
      title: '置顶未读对话',
      turnStatus: 'TURN_STATUS_COMPLETED',
      latestSeq: '15',
      lastReadSeq: '5',
      updatedUnixMs: String(nowMs - 50_000),
    });
    const unpinnedRunning = makeSession({
      sessionId: 'normal-running',
      title: '普通执行中对话',
      turnStatus: 'TURN_STATUS_RUNNING',
      updatedUnixMs: String(nowMs - 500),
    });
    const unpinnedApproval = makeSession({
      sessionId: 'normal-approval',
      title: '普通待审批对话',
      turnStatus: 'TURN_STATUS_COMPLETED',
      updatedUnixMs: String(nowMs - 2_000),
    });
    const unpinnedUnread = makeSession({
      sessionId: 'normal-unread',
      title: '普通未读对话',
      turnStatus: 'TURN_STATUS_COMPLETED',
      latestSeq: '9',
      lastReadSeq: '1',
      updatedUnixMs: String(nowMs - 3_000),
    });

    const sections = buildSidebarStatusSections({
      sessions: [
        unpinnedRunning,
        pinnedUnread,
        unpinnedApproval,
        pinnedFailed,
        pinnedRunning,
        unpinnedUnread,
        pinnedDecision,
        pinnedApproval,
      ],
      activeSessionId: null,
      pendingApprovalBySession: { 'pin-approval': 1, 'normal-approval': 1 },
      pinnedSessionIds: ['pin-failed', 'pin-decision', 'pin-unread', 'pin-approval'],
      nowUnixMs: nowMs,
    });

    // 已置顶分组始终位于所有状态分组最前
    expect(sections.map((sec) => sec.id)).toEqual([
      'pinned',
      'attention',
      'running',
      'completed_unread',
    ]);

    // 全部 5 条已置顶会话均留在 pinned 分组（按 pinnedSessionIds 固定顺序 + 仅服务端置顶项），绝不跑入下方状态分组
    const pinnedSection = sections[0];
    expect(pinnedSection.items.map((item) => item.session.sessionId)).toEqual([
      'pin-failed',
      'pin-decision',
      'pin-unread',
      'pin-approval',
      'pin-running',
    ]);
    // 在置顶分组中仍完整保留各自的语义状态指示器（驱动书脊色、卡片高亮与快捷标记已读）
    expect(pinnedSection.items.map((item) => item.indicator)).toEqual([
      'failed',
      'approval_needed',
      'unread',
      'approval_needed',
      'running',
    ]);

    // 下方状态分组仅包含未置顶会话
    expect(sections[1].items.map((item) => item.session.sessionId)).toEqual(['normal-approval']);
    expect(sections[2].items.map((item) => item.session.sessionId)).toEqual(['normal-running']);
    expect(sections[3].items.map((item) => item.session.sessionId)).toEqual(['normal-unread']);

    // 当仅存在已置顶的运行中会话时，不渲染空的「进行中」分组，也不导致「已置顶」消失
    const onlyPinnedRunning = buildSidebarStatusSections({
      sessions: [pinnedRunning],
      activeSessionId: null,
      nowUnixMs: nowMs,
    });
    expect(onlyPinnedRunning.map((sec) => sec.id)).toEqual(['pinned']);
    expect(onlyPinnedRunning[0].items[0].indicator).toBe('running');

    // 取消置顶后，运行中会话立即回归「进行中」分组
    const afterUnpin = buildSidebarStatusSections({
      sessions: [{ ...pinnedRunning, pinned: false }],
      activeSessionId: null,
      pinnedSessionIds: [],
      nowUnixMs: nowMs,
    });
    expect(afterUnpin.map((sec) => sec.id)).toEqual(['running']);
  });
});
