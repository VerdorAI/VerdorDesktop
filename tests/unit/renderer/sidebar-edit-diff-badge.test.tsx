/**
 * `[Test]` 侧栏未提交编辑差异微标（`+N -M`）、四档联合槽自适应布局、动效隔离与状态层防复活单测（`design/0098`、`plan/0103`）。
 *
 * @remarks
 * 严守 `spec/0003`（`<= 400` 行）、`spec/0008` 与 `spec/0020`：覆盖 5 字符封顶格式化、三态与单侧幽灵翻页、
 * 嵌套 `<AnimatePresence initial={false}>` 首帧隔离、四档 `data-diff-tier` + 动态 `minWidth` + 退场连续性、
 * `globals.css` 双容器查询规则，以及 `session.store.ts` `"0"` 序号零 LRU 误驱逐与 `mergeSessionSummaryMonotonic` 防复活。
 */

import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AnimatePresence, LazyMotion, domMax } from 'motion/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Node 环境下 renderToStaticMarkup 默认读 Zustand getServerSnapshot，代理为最新 store.getState()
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

import type {
  NoticeFrame__Output,
  SessionEditDiffSummary__Output,
  SessionSummary__Output,
  SessionTagBinding__Output,
} from '@shared/types/index';
import {
  SIDEBAR_EDIT_DIFF_ENTER_HOLD_MS,
  SIDEBAR_EDIT_DIFF_EXIT_HOLD_MS,
  SIDEBAR_EDIT_DIFF_REDUCED_HOLD_MS,
  SIDEBAR_EDIT_DIFF_UPDATE_HOLD_MS,
  SIDEBAR_TAG_REMOVE_HOLD_MS,
  SidebarEditDiffBadge,
  SidebarSessionRow,
  diffSidebarEditDiffTransition,
  formatCompactDiffCount,
  resolveSidebarEditDiffHoldMs,
  type SidebarSessionRowProps,
} from '@/features/sidebar';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { resetCoordinatorForNodeSwitch } from '@/stores/right-side-session.coordinator';
import { mergeSessionSummaryMonotonic, useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';

const makeTag = (id: string, name: string, colorToken = 'bamboo'): SessionTagBinding__Output => ({
  tagId: id, name, icon: 'bug', colorToken, origin: 'TAG_ORIGIN_USER',
  taggedByModel: '', reason: '', createdUnixMs: '1700000000000',
});

const makeSession = (id: string, overrides: Partial<SessionSummary__Output> = {}): SessionSummary__Output =>
  makeSessionSummary({
    sessionId: id, title: `会话 ${id}`, latestSeq: '10', lastReadSeq: '10',
    undoCount: 0, redoCount: 0, providerId: 'bamboo', editDiff: null, ...overrides,
  });

const noop = () => {};
const makeRowProps = (
  session: SessionSummary__Output,
  overrides: Partial<SidebarSessionRowProps> = {},
): SidebarSessionRowProps => ({
  session, sectionId: 'today', displayTitle: session.title, tagTransition: null,
  editDiffAdditions: session.editDiff?.additions ?? 0,
  editDiffDeletions: session.editDiff?.deletions ?? 0,
  editDiffFiles: session.editDiff?.filesChanged ?? 0,
  editDiffTransition: null, indicator: 'idle', isPinned: false, mountBadgeLabel: 'VerdorDesktop',
  activeSubSessionCount: 0, relativeTimeLabel: '1m', isActive: false, isArchiving: false,
  isEditing: false, editingInitialTitle: '', isSavingRename: false, bgBrowserControlState: null,
  hoverCardDisabled: false, hoverActionsMounted: false, onHoverTarget: noop,
  onSelectSession: noop, onStartInlineRename: noop, onCommitInlineRename: async () => {},
  onCancelInlineRename: noop, onRowContextMenu: noop, onQuickMarkRead: noop,
  onQuickPinToggle: noop, onOpenContextMenuFromButton: noop, ...overrides,
});

const renderWithMotion = (node: React.ReactElement): string =>
  renderToStaticMarkup(React.createElement(LazyMotion, { features: domMax, strict: true }, node));

describe('SidebarEditDiffBadge, 4-tier joint slot & session.store anti-resurrection', () => {
  beforeEach(() => {
    useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: true });
    useSessionStore.getState().reset();
    resetCoordinatorForNodeSwitch();
  });

  afterEach(() => {
    resetVerdorClientForTests();
    useSessionStore.getState().reset();
    resetCoordinatorForNodeSwitch();
    vi.restoreAllMocks();
  });

  it('formats diff counts strictly within 5 chars and classifies transitions with aligned hold durations', () => {
    const cases: ReadonlyArray<readonly [number, string]> = [
      [-5, '0'], [0, '0'], [48, '48'], [2_480, '2480'], [9_999, '9999'],
      [10_000, '10k'], [12_400, '12.4k'], [99_949, '99.9k'], [99_950, '100k'],
      [128_000, '128k'], [999_999, '999k'], [1_000_000, '1M'], [1_200_000, '1.2M'],
      [99_949_999, '99.9M'], [99_950_000, '99M+'], [500_000_000, '99M+'],
    ];
    for (const [input, expected] of cases) {
      const actual = formatCompactDiffCount(input);
      expect(actual).toBe(expected);
      expect(actual.length).toBeLessThanOrEqual(5);
    }

    expect(diffSidebarEditDiffTransition(null, { additions: 0, deletions: 0 })).toBeNull();
    expect(diffSidebarEditDiffTransition({ additions: 12, deletions: 3 }, { additions: 12, deletions: 3 })).toBeNull();

    const enter = diffSidebarEditDiffTransition(null, { additions: 18, deletions: 4 })!;
    expect(enter.kind).toBe('diff-enter');
    expect(resolveSidebarEditDiffHoldMs(enter, 'full')).toBe(SIDEBAR_EDIT_DIFF_ENTER_HOLD_MS);
    expect(resolveSidebarEditDiffHoldMs(enter, 'reduced')).toBe(SIDEBAR_EDIT_DIFF_REDUCED_HOLD_MS);
    expect(resolveSidebarEditDiffHoldMs(enter, 'off')).toBe(0);

    const update = diffSidebarEditDiffTransition({ additions: 18, deletions: 4 }, { additions: 42, deletions: 4 })!;
    expect(update.kind).toBe('diff-update');
    expect(update.prevAdditions).toBe(18);
    expect(resolveSidebarEditDiffHoldMs(update, 'full')).toBe(SIDEBAR_EDIT_DIFF_UPDATE_HOLD_MS);

    const exit = diffSidebarEditDiffTransition({ additions: 42, deletions: 10 }, { additions: 0, deletions: 0 })!;
    expect(exit.kind).toBe('diff-exit');
    expect(exit.prevAdditions).toBe(42);
    expect(exit.prevDeletions).toBe(10);
    expect(SIDEBAR_EDIT_DIFF_EXIT_HOLD_MS).toBe(SIDEBAR_TAG_REMOVE_HOLD_MS);
    expect(resolveSidebarEditDiffHoldMs(exit, 'full')).toBe(300);
  });

  it('renders static, enter, single-side ghost flip, exit states and isolates nested AnimatePresence(initial=false)', () => {
    expect(renderToStaticMarkup(React.createElement(SidebarEditDiffBadge, { additions: 0, deletions: 0 }))).toBe('');
    const staticHtml = renderToStaticMarkup(
      React.createElement(SidebarEditDiffBadge, { additions: 48, deletions: 12, transition: null }),
    );
    expect(staticHtml).toContain('text-diff-add-fg');
    expect(staticHtml).toContain('+48');
    expect(staticHtml).toContain('text-destructive');
    expect(staticHtml).toContain('-12');

    // 1) diff-enter 嵌套在外层 <AnimatePresence initial={false}> 时仍保留首帧动画初态
    const enterTr = diffSidebarEditDiffTransition(null, { additions: 18, deletions: 4 })!;
    const nestedEnterHtml = renderWithMotion(
      React.createElement(
        AnimatePresence,
        { initial: false },
        React.createElement(
          'div',
          { key: 'outer-shell' },
          React.createElement(SidebarEditDiffBadge, { additions: 18, deletions: 4, transition: enterTr }),
        ),
      ),
    );
    expect(nestedEnterHtml).toContain('data-diff-transition="diff-enter"');
    expect(nestedEnterHtml).toContain('opacity:0');
    expect(nestedEnterHtml).toContain('translateX(6px)');
    expect(nestedEnterHtml).toContain('blur(3.5px)');

    // 2) diff-update 单侧比对：仅新增变动时渲染右对齐绝对定位离场旧值幽灵与 3.5px 高斯模糊切换，删除侧保静态无幽灵
    const updateTr = diffSidebarEditDiffTransition({ additions: 18, deletions: 4 }, { additions: 42, deletions: 4 })!;
    const updateHtml = renderWithMotion(
      React.createElement(
        AnimatePresence,
        { initial: false },
        React.createElement(
          'div',
          { key: 'outer-shell' },
          React.createElement(SidebarEditDiffBadge, { additions: 42, deletions: 4, transition: updateTr }),
        ),
      ),
    );
    expect(updateHtml).toContain('data-diff-transition="diff-update"');
    expect(updateHtml).toContain('data-slot="session-sidebar-edit-diff-add-exiting"');
    expect(updateHtml).toContain('+18');
    expect(updateHtml).toContain('+42');
    expect(updateHtml).toContain('blur(3.5px)');
    expect(updateHtml).toContain('absolute inset-0 inline-flex items-center justify-end whitespace-nowrap');
    expect(updateHtml).not.toContain('data-slot="session-sidebar-edit-diff-del-exiting"');

    // 2b) 位数缩减（+48 -1240 -> +48 -3）时删除侧保底旧值等宽 5ch，防止右对齐幽灵向左叠压绿字 +48
    const shrinkTr = diffSidebarEditDiffTransition({ additions: 48, deletions: 1240 }, { additions: 48, deletions: 3 })!;
    const shrinkHtml = renderWithMotion(
      React.createElement(SidebarEditDiffBadge, { additions: 48, deletions: 3, transition: shrinkTr }),
    );
    expect(shrinkHtml).toContain('min-width:5ch');
    expect(shrinkHtml).toContain('-1240');
    expect(shrinkHtml).toContain('-3');

    // 3) diff-exit 保持旧值淡出，off 档立退为空
    const exitTr = diffSidebarEditDiffTransition({ additions: 42, deletions: 10 }, { additions: 0, deletions: 0 })!;
    const exitHtml = renderWithMotion(
      React.createElement(SidebarEditDiffBadge, { additions: 0, deletions: 0, transition: exitTr }),
    );
    expect(exitHtml).toContain('data-diff-exiting="true"');
    expect(exitHtml).toContain('+42');
    expect(exitHtml).toContain('-10');

    useUiStore.setState({ resolvedMotionMode: 'off' });
    expect(
      renderWithMotion(React.createElement(SidebarEditDiffBadge, { additions: 0, deletions: 0, transition: exitTr })),
    ).toBe('');
  });

  it('computes 4-tier data-diff-tier, dynamic minWidth, exit continuity & verifies globals.css rules', () => {
    const t1 = makeTag('t1', '排障', 'vermilion');
    const t2 = makeTag('t2', '性能', 'amber');
    const t3 = makeTag('t3', '架构', 'lapis');

    // 0) 无 diff 无 tag：不渲染联合槽且零 editDiff* 翻译调用
    const tSpy = vi.fn((key: string) => key);
    const plainHtml = renderToStaticMarkup(
      React.createElement(SidebarSessionRow, makeRowProps(makeSession('s-plain'), { t: tSpy })),
    );
    expect(plainHtml).not.toContain('data-slot="session-sidebar-right-slot"');
    expect(tSpy.mock.calls.some(([key]) => String(key).includes('editDiff'))).toBe(false);

    // 1) compact (+3, 2 chars) + 1 tag -> diffMin=13, gap=6, tag=18 => 37px；joint slot 不挂 verdor-sidebar-tag-slot 且未禁用 HoverCard 时无原生 title
    const compactHtml = renderToStaticMarkup(
      React.createElement(
        SidebarSessionRow,
        makeRowProps(
          makeSession('s-compact', {
            tags: [t1],
            editDiff: { additions: 3, deletions: 0, filesChanged: 1, updatedUnixMs: '1' },
          }),
        ),
      ),
    );
    expect(compactHtml).toContain('data-diff-tier="compact"');
    expect(compactHtml).toContain('min-width:37px');
    expect(compactHtml).not.toContain('verdor-sidebar-tag-slot');
    expect(compactHtml).toContain('overflow-hidden');
    expect(compactHtml).toContain('min-w-[38px]');
    expect(compactHtml).not.toMatch(/data-slot="session-sidebar-edit-diff"[^>]*title="/);

    // 2) wide (+12.4k -3800, 11 chars) + 3 tags -> diffMin=76, gap=6, tag=26 => 108px
    const wideHtml = renderToStaticMarkup(
      React.createElement(
        SidebarSessionRow,
        makeRowProps(
          makeSession('s-wide', {
            tags: [t1, t2, t3],
            editDiff: { additions: 12_400, deletions: 3_800, filesChanged: 9, updatedUnixMs: '2' },
          }),
          { showDeviceBadge: true, deviceAlias: 'Mac-Studio', deviceColorToken: 'bamboo', hoverCardDisabled: true },
        ),
      ),
    );
    expect(wideHtml).toContain('data-diff-tier="wide"');
    expect(wideHtml).toContain('min-width:108px');
    expect(wideHtml).toContain('min-w-[28px] max-w-[82px] shrink');
    expect(wideHtml).toMatch(/data-slot="session-sidebar-edit-diff"[^>]*title="/);

    // 3) diff-exit 期间沿用 prevAdditions/prevDeletions (42/10 -> 6 chars medium -> 43 + 6 + 18 = 67px) 防 Tag 抢位抖动
    const exitTr = diffSidebarEditDiffTransition({ additions: 42, deletions: 10 }, { additions: 0, deletions: 0 })!;
    const exitRowHtml = renderWithMotion(
      React.createElement(
        SidebarSessionRow,
        makeRowProps(
          makeSession('s-exit', {
            tags: [t1],
            editDiff: { additions: 0, deletions: 0, filesChanged: 0, updatedUnixMs: '3' },
          }),
          { editDiffTransition: exitTr },
        ),
      ),
    );
    expect(exitRowHtml).toContain('data-diff-tier="medium"');
    expect(exitRowHtml).toContain('min-width:67px');
    expect(exitRowHtml).toContain('data-diff-exiting="true"');

    // 3b) diff-update 单侧归零（+18 -4 -> +18 0）期间沿用 max(prev, next) 槽宽，防卸载瞬间跳位
    const sideZeroTr = diffSidebarEditDiffTransition({ additions: 18, deletions: 4 }, { additions: 18, deletions: 0 })!;
    const sideZeroRowHtml = renderWithMotion(
      React.createElement(
        SidebarSessionRow,
        makeRowProps(
          makeSession('s-side-zero', {
            tags: [t1],
            editDiff: { additions: 18, deletions: 0, filesChanged: 1, updatedUnixMs: '4' },
          }),
          { editDiffTransition: sideZeroTr },
        ),
      ),
    );
    expect(sideZeroRowHtml).toContain('data-diff-tier="medium"');
    expect(sideZeroRowHtml).toContain('min-width:61px');

    // 4) globals.css 保留 sidebar-tag-slot 且含 sidebar-right-slot 4 档 8 阈值
    const globalsCss = fs.readFileSync(path.resolve(process.cwd(), 'src/renderer/styles/globals.css'), 'utf8');
    expect(globalsCss).toContain('container-name: sidebar-tag-slot');
    expect(globalsCss).toContain('container-name: sidebar-right-slot');
    for (const width of [50, 58, 86, 94, 106, 114, 138, 146]) {
      expect(globalsCss).toContain(`@container sidebar-right-slot (max-width: ${width}px)`);
    }
  });

  it('guards LRU cache from "0" seq eviction, patches LRU in place & prevents settled diff resurrection', async () => {
    // 1) mergeSessionSummaryMonotonic 跨流防复活（归零态 updatedUnixMs=5000 不可被旧快照 3000 复活）
    const settledDiff: SessionEditDiffSummary__Output = { additions: 0, deletions: 0, filesChanged: 0, updatedUnixMs: '5000' };
    const staleDiff: SessionEditDiffSummary__Output = { additions: 42, deletions: 10, filesChanged: 3, updatedUnixMs: '3000' };
    const freshDiff: SessionEditDiffSummary__Output = { additions: 9, deletions: 1, filesChanged: 1, updatedUnixMs: '6000' };
    const existingSettled = makeSession('s-mono', { latestSeq: '20', updatedUnixMs: '5000', editDiff: settledDiff });
    expect(
      mergeSessionSummaryMonotonic(existingSettled, makeSession('s-mono', { latestSeq: '15', updatedUnixMs: '3000', editDiff: staleDiff })).editDiff,
    ).toEqual(settledDiff);
    expect(
      mergeSessionSummaryMonotonic(existingSettled, makeSession('s-mono', { latestSeq: '21', updatedUnixMs: '5100', editDiff: staleDiff })).editDiff,
    ).toEqual(settledDiff);
    expect(
      mergeSessionSummaryMonotonic(existingSettled, makeSession('s-mono', { latestSeq: '22', editDiff: freshDiff })).editDiff,
    ).toEqual(freshDiff);

    // 2) "0" 序号 edit_diff_changed 零 LRU 误驱逐、原地 patch LRU 缓存且绝不触发 listSessions 回声
    const sumA = makeSession('s-lru-a', { latestSeq: '10' });
    const sumB = makeSession('s-lru-b', { latestSeq: '20' });
    const listSessions = vi.fn().mockResolvedValue([]);
    let resolveSecondA!: (v: unknown) => void;
    let snapACalls = 0;
    const makeSnap = (s: SessionSummary__Output) => ({
      session: s,
      latestSeq: s.latestSeq,
      turnStatus: s.turnStatus,
      messages: [
        {
          messageId: `m-${s.sessionId}`,
          turnId: `t-${s.sessionId}`,
          role: 'MESSAGE_ROLE_USER',
          createdUnixMs: '1000',
          blocks: [{ block: 'text', text: { text: 'Hi' } }],
        },
      ],
      recentEvents: [],
      pendingApprovals: [],
      hasMoreMessages: false,
      oldestMessageSeq: '1',
      rightSideState: null,
    });
    setVerdorClientForTests({
      getSessionSnapshot: vi.fn((sid: string) => {
        if (sid === 's-lru-a') {
          snapACalls += 1;
          return snapACalls === 1 ? Promise.resolve(makeSnap(sumA)) : new Promise((r) => { resolveSecondA = r; });
        }
        return Promise.resolve(makeSnap(sumB));
      }),
      listSessions,
      watchSession: vi.fn().mockResolvedValue(undefined),
      unwatchSession: vi.fn().mockResolvedValue(undefined),
      updatePreferences: vi.fn().mockResolvedValue(undefined),
      updateSessionMetadata: vi.fn().mockResolvedValue(undefined),
    } as never);

    useSessionStore.setState({ sessions: [sumA, sumB], sessionsByNode: { default: [sumA, sumB] } });
    await useSessionStore.getState().selectSession('s-lru-a');
    const cachedTurns = useSessionStore.getState().committedTurns;
    await useSessionStore.getState().selectSession('s-lru-b');
    listSessions.mockClear();

    const nextDiff: SessionEditDiffSummary__Output = { additions: 18, deletions: 4, filesChanged: 2, updatedUnixMs: '7000' };
    const editNotice: NoticeFrame__Output = {
      noticeId: 'n-diff-1',
      timestampUnixMs: '7000',
      payload: 'sessionChanged',
      sessionChanged: {
        sessionId: 's-lru-a',
        action: 'edit_diff_changed',
        title: '',
        turnStatus: 'TURN_STATUS_UNSPECIFIED',
        latestSeq: '0',
        spawnedBySessionId: '',
        previewSummary: '',
        errorSummary: '',
        waitingForDecision: false,
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
        editDiff: nextDiff,
      },
    };
    useSessionStore.getState().handleNotice(editNotice);
    expect(listSessions).not.toHaveBeenCalled();
    expect(useSessionStore.getState().sessions.find((s) => s.sessionId === 's-lru-a')?.editDiff).toEqual(nextDiff);

    // 切回 s-lru-a：命中未驱逐 LRU（loadingSnapshot=false、committedTurns 同引用），且 view.session.editDiff 已原地同步
    const switchBack = useSessionStore.getState().selectSession('s-lru-a');
    expect(useSessionStore.getState().loadingSnapshot).toBe(false);
    expect(useSessionStore.getState().committedTurns).toBe(cachedTurns);
    expect(useSessionStore.getState().view.session?.editDiff).toEqual(nextDiff);
    resolveSecondA(makeSnap({ ...sumA, editDiff: nextDiff }));
    await switchBack;
  });
});
