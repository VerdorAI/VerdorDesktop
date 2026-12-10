import { afterEach, describe, expect, it } from 'vitest';
import {
  FLOATING_EDGE_GAP,
  RIGHT_MIN_WIDTH,
  SHEET_LEFT_RESERVE_MAX,
  SHEET_LEFT_RESERVE_MIN,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  SPLIT_RATIO_MAX,
  SPLIT_RATIO_MIN,
  computeCorridorInsets,
  computeSheetLeftReserve,
  computeSheetMaxWidth,
  deriveSidebarSessionIndicator,
  isSheetAllowedModule,
  useUiStore,
} from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

describe('Floating Shell v2 geometry & Right Side contracts', () => {
  afterEach(() => {
    useUiStore.getState().reset();
    useWorkspaceStore.getState().reset();
  });

  it('computes 1/4-screen left reserve clamped to [88, 560] for 3/4-screen Sheet sizing', () => {
    expect(computeSheetLeftReserve(2560)).toBe(SHEET_LEFT_RESERVE_MAX);
    expect(computeSheetLeftReserve(1920)).toBe(480);
    expect(computeSheetLeftReserve(1440)).toBe(360);
    expect(computeSheetLeftReserve(1280)).toBe(320);
    expect(computeSheetLeftReserve(1024)).toBe(256);
    expect(computeSheetLeftReserve(800)).toBe(200);
    expect(computeSheetLeftReserve(320)).toBe(SHEET_LEFT_RESERVE_MIN);
  });

  it('computes dynamic 3/4-screen sheet max width without subtracting Sidebar width and never drops below 340px', () => {
    // 1920 - 480 - 10 = 1430
    expect(computeSheetMaxWidth(1920, true, 264)).toBe(1430);
    // 1440 - 360 - 10 = 1070（与侧栏展开或收起状态无关）
    expect(computeSheetMaxWidth(1440, true, 264)).toBe(1070);
    expect(computeSheetMaxWidth(1440, false, 264)).toBe(1070);
    // 1280 - 320 - 10 = 950; 1024 - 256 - 10 = 758
    expect(computeSheetMaxWidth(1280, true, 264)).toBe(950);
    expect(computeSheetMaxWidth(1024, true, 264)).toBe(758);
    // 极窄视口下不得跌破 RIGHT_MIN_WIDTH
    expect(computeSheetMaxWidth(400, true, 264)).toBe(RIGHT_MIN_WIDTH);
  });

  it('computes Left Side corridor insets from base widths on desktop and collapses to 0 on narrow screens', () => {
    expect(
      computeCorridorInsets({
        sidebarOpen: true,
        sidebarWidth: 264,
        rightOpen: true,
        rightBaseWidth: 380,
        viewportWidth: 1440,
      }),
    ).toEqual({
      left: 264 + FLOATING_EDGE_GAP,
      right: 380 + FLOATING_EDGE_GAP,
    });

    // 越界基宽应先按最小/最大范围钳制后再叠加边缘间距
    expect(
      computeCorridorInsets({
        sidebarOpen: true,
        sidebarWidth: 120,
        rightOpen: true,
        rightBaseWidth: 200,
        viewportWidth: 1440,
      }),
    ).toEqual({
      left: SIDEBAR_WIDTH_MIN + FLOATING_EDGE_GAP,
      right: RIGHT_MIN_WIDTH + FLOATING_EDGE_GAP,
    });

    expect(
      computeCorridorInsets({
        sidebarOpen: true,
        sidebarWidth: 999,
        rightOpen: false,
        rightBaseWidth: 340,
        viewportWidth: 1440,
      }),
    ).toEqual({
      left: SIDEBAR_WIDTH_MAX + FLOATING_EDGE_GAP,
      right: 0,
    });

    // 窄屏（< 1024px）改为两侧浮层覆盖对话走廊，走廊内边距归零
    expect(
      computeCorridorInsets({
        sidebarOpen: true,
        sidebarWidth: 264,
        rightOpen: true,
        rightBaseWidth: 340,
        viewportWidth: 960,
      }),
    ).toEqual({ left: 0, right: 0 });
  });

  it('locks Right Side base width >= 340px and clamps splitRatio within [0.28, 0.72]', () => {
    const store = useUiStore.getState();
    store.setRightBaseWidth(210);
    expect(useUiStore.getState().rightBaseWidth).toBe(RIGHT_MIN_WIDTH);

    store.setRightBaseWidth(440);
    expect(useUiStore.getState().rightBaseWidth).toBe(440);

    store.setSplitRatio(0.1);
    expect(useUiStore.getState().splitRatio).toBe(SPLIT_RATIO_MIN);
    store.setSplitRatio(0.95);
    expect(useUiStore.getState().splitRatio).toBe(SPLIT_RATIO_MAX);
  });

  it('enforces module sheet policies (sheet-on-select, sheet-optional, locked-compact) and split exclusivity', () => {
    expect(isSheetAllowedModule('git')).toBe(true);
    expect(isSheetAllowedModule('files')).toBe(true);
    expect(isSheetAllowedModule('browser')).toBe(true);
    expect(isSheetAllowedModule('board')).toBe(false);
    expect(isSheetAllowedModule('terminal')).toBe(true);
    expect(isSheetAllowedModule(null)).toBe(false);

    const store = useUiStore.getState();
    store.setRightSplit(true);
    store.openModuleInPane(0, 'git');
    store.openModuleInPane(1, 'files');

    store.selectItemForSheet(0, 'src/renderer/app/layout/WorkbenchShell.tsx');
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);
    expect(useUiStore.getState().panes[1].sheetOpen).toBe(false);

    // 分栏模式下，展开下窗格 Sheet 会互斥收起上窗格全高 Sheet
    store.selectItemForSheet(1, 'README.md');
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
    expect(useUiStore.getState().panes[1].sheetOpen).toBe(true);

    // 切换至可选大屏模块（terminal）默认回落紧凑视图，点击展开大屏后可按需开启 Sheet
    store.openModuleInPane(1, 'terminal');
    expect(useUiStore.getState().panes[1].sheetOpen).toBe(false);
    store.selectItemForSheet(1, 'pty-term-1');
    expect(useUiStore.getState().panes[1].sheetOpen).toBe(true);

    // 切换至锁定紧凑模块（board）时自动关闭 Sheet，且禁止再次展开
    store.openModuleInPane(1, 'board');
    expect(useUiStore.getState().panes[1].sheetOpen).toBe(false);
    store.selectItemForSheet(1, 'some-file.ts');
    expect(useUiStore.getState().panes[1].sheetOpen).toBe(false);
  });

  it('coordinates workspace cross-side actions (openRightSideForDiff/File & composer quotes)', () => {
    const ws = useWorkspaceStore.getState();
    ws.openRightSideForDiff('src/main/index.ts');
    expect(useUiStore.getState().rightOpen).toBe(true);
    expect(useUiStore.getState().panes[0].activeTab).toBe('git');
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);
    expect(useUiStore.getState().panes[0].selectedItemPath).toBe('src/main/index.ts');
    expect(useWorkspaceStore.getState().selectedFilePath).toBe('src/main/index.ts');

    const quoteId = ws.enqueueComposerQuote({
      filePath: 'src/main/index.ts',
      startLine: 10,
      endLine: 25,
      label: 'index.ts:L10-25',
      kind: 'code',
    });
    expect(useWorkspaceStore.getState().composerQuotes).toHaveLength(1);
    ws.removeComposerQuote(quoteId);
    expect(useWorkspaceStore.getState().composerQuotes).toHaveLength(0);
  });

  it('derives mutually exclusive sidebar session indicator priority: approval > running > unread > idle', () => {
    expect(
      deriveSidebarSessionIndicator({
        sessionId: 's1',
        activeSessionId: 's2',
        pendingApprovalCount: 1,
        isStreaming: true,
        latestSeq: 10,
        lastReadSeq: 2,
      }),
    ).toBe('approval_needed');

    expect(
      deriveSidebarSessionIndicator({
        sessionId: 's1',
        activeSessionId: 's2',
        pendingApprovalCount: 0,
        isStreaming: true,
        latestSeq: 10,
        lastReadSeq: 2,
      }),
    ).toBe('running');

    expect(
      deriveSidebarSessionIndicator({
        sessionId: 's1',
        activeSessionId: 's2',
        pendingApprovalCount: 0,
        isStreaming: false,
        latestSeq: 10,
        lastReadSeq: 2,
      }),
    ).toBe('unread');

    // 当前活跃会话在左侧栏永不显示未读圆点
    expect(
      deriveSidebarSessionIndicator({
        sessionId: 's1',
        activeSessionId: 's1',
        pendingApprovalCount: 0,
        isStreaming: false,
        latestSeq: 10,
        lastReadSeq: 2,
      }),
    ).toBe('idle');
  });
});
