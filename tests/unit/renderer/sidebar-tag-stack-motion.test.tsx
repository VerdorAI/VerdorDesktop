/**
 * `[Test]` 侧边栏会话行自适应标签堆叠（去 `+x`、上限 `82px`、纯图标堆叠样式契约）与打标/退标动效单测。
 *
 * @remarks
 * 遵循 `spec/0003`、`spec/0008` 与 `spec/0020`：
 * 1. `diffSidebarTagTransition` 精确覆盖首次打标、追标叠层、全部退标、减标退层、主标替换与深层堆叠微触感；
 * 2. 侧栏堆叠结构彻底移除 `+x` 计数，最多展示 2 层后置叠片，并绑定 `@container sidebar-tag-slot` 纯图标退化规则；
 * 3. `SidebarTagStack` 在打标/退标/换标瞬态窗口正确渲染动效节点（含离场旧主标与离场叠片），
 *    在 `'reduced'` / `'off'` 档按契约降级，且 `SidebarSessionRow` 在有标签与无标签时正确切换左侧自适应弹性类。
 */

import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AnimatePresence, LazyMotion, domMax } from 'motion/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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
  return {
    ...actual,
    create: createLive,
  };
});
import type { SessionSummary__Output, SessionTagBinding__Output } from '@shared/types/index';
import {
  SIDEBAR_TAG_ADD_HOLD_MS,
  SIDEBAR_TAG_MAX_BACK_LAYERS,
  SIDEBAR_TAG_REDUCED_HOLD_MS,
  SIDEBAR_TAG_REMOVE_HOLD_MS,
  SIDEBAR_TAG_STACK_MAX_WIDTH_PX,
  SidebarSessionRow,
  SidebarTagStack,
  computeSidebarTagsSignature,
  diffSidebarTagTransition,
  resolveSidebarTagHoldMs,
} from '@/features/sidebar';
import { useUiStore } from '@/stores/ui.store';

function makeTag(
  tagId: string,
  name: string,
  icon = 'bug',
  colorToken = 'bamboo',
): SessionTagBinding__Output {
  return {
    tagId,
    name,
    icon,
    colorToken,
    origin: 'TAG_ORIGIN_USER',
    taggedByModel: '',
    reason: '',
    createdUnixMs: '1700000000000',
  };
}

function makeSession(
  id: string,
  tags: readonly SessionTagBinding__Output[],
): SessionSummary__Output {
  return {
    sessionId: id,
    title: `会话 ${id}`,
    workspaceRoot: '',
    effectiveCwd: '',
    worktreePath: '',
    worktreeBranch: '',
    harnessKind: 'HARNESS_KIND_BAMBOO',
    harnessCapabilities: null,
    externalSessionId: '',
    instructionMeta: null,
    latestSeq: '10',
    activeTurnId: '',
    turnStatus: 'TURN_STATUS_COMPLETED',
    createdUnixMs: '1765000000000',
    updatedUnixMs: '1765000000000',
    modelProvider: 'anthropic',
    modelId: 'claude-sonnet-4-6',
    undoCount: 0,
    redoCount: 0,
    projectId: '',
    projectHash: '',
    mountedRepos: [],
    parentSessionId: '',
    subsessionDepth: 0,
    subsessionState: '',
    spawnPurpose: '',
    configOptions: [],
    tags: [...tags],
    lastReadSeq: '10',
    pendingContextDeltaCount: 0,
    pinned: false,
    archivedUnixMs: '0',
    hasArchiveSnapshot: false,
    archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED',
    forkedFromSessionId: '',
    providerId: 'bamboo',
    controlMode: 'SESSION_CONTROL_MODE_UNSPECIFIED',
    spawnedBySessionId: '',
    controlUpdatedUnixMs: '0',
    activeSegmentId: '0',
    segmentCount: 0,
    pendingContinuationId: '',
    continuationState: 'CONTINUATION_PHASE_UNSPECIFIED',
    accountId: 'default',
    accountLabel: '',
    workspaceId: '',
    waitingForDecision: false,
    foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
    editDiff: null,
  };
}

function renderWithMotion(node: React.ReactElement): string {
  return renderToStaticMarkup(
    React.createElement(LazyMotion, { features: domMax, strict: true }, node),
  );
}

describe('SidebarTagStack diff, adaptive layout & add/remove animations', () => {
  beforeEach(() => {
    useUiStore.setState({
      resolvedMotionMode: 'full',
      isWindowVisible: true,
    });
  });

  it('classifies first-add, stack-add, stack-remove, remove-all, primary-swap, and deep-stack delta', () => {
    const tBug = makeTag('t-bug', '紧急排查', 'bug', 'vermilion');
    const tPerf = makeTag('t-perf', '性能优化', 'zap', 'amber');
    const tArch = makeTag('t-arch', '架构设计', 'layers', 'lapis');
    const tDoc = makeTag('t-doc', '规范文档', 'file-text', 'bamboo');

    expect(diffSidebarTagTransition([tBug], [tBug])).toBeNull();
    expect(computeSidebarTagsSignature([])).toBe('');

    const firstAdd = diffSidebarTagTransition([], [tBug, tPerf]);
    expect(firstAdd?.kind).toBe('tag-add-first');
    expect(firstAdd?.addedBackKeys).toEqual(['t-perf']);

    const stackAdd = diffSidebarTagTransition([tBug], [tBug, tPerf, tArch]);
    expect(stackAdd?.kind).toBe('tag-add-stack');
    expect(stackAdd?.addedBackKeys).toEqual(['t-perf', 't-arch']);

    const deepAdd = diffSidebarTagTransition([tBug, tPerf, tArch], [tBug, tPerf, tArch, tDoc]);
    expect(deepAdd?.kind).toBe('tag-add-stack');
    expect(deepAdd?.deepStackDelta).toBe(1);

    const middleRemove = diffSidebarTagTransition([tBug, tPerf, tArch], [tBug, tArch]);
    expect(middleRemove?.kind).toBe('tag-remove-stack');
    expect(middleRemove?.exitingBackItems.map((i) => i.key)).toEqual(['t-perf']);
    expect(middleRemove?.shiftedBackOffsets['t-arch']).toBe(4);

    const removeAll = diffSidebarTagTransition([tBug, tPerf], []);
    expect(removeAll?.kind).toBe('tag-remove-all');
    expect(removeAll?.prevItems.map((i) => i.key)).toEqual(['t-bug', 't-perf']);

    const promoteByRemoval = diffSidebarTagTransition([tBug, tPerf], [tPerf]);
    expect(promoteByRemoval?.kind).toBe('tag-swap-primary');
    expect(promoteByRemoval?.primaryPromotedByRemoval).toBe(true);
    expect(promoteByRemoval?.exitingBackItems).toHaveLength(0);

    expect(resolveSidebarTagHoldMs(firstAdd!, 'full')).toBe(SIDEBAR_TAG_ADD_HOLD_MS);
    expect(resolveSidebarTagHoldMs(removeAll!, 'full')).toBe(SIDEBAR_TAG_REMOVE_HOLD_MS);
    expect(resolveSidebarTagHoldMs(firstAdd!, 'reduced')).toBe(SIDEBAR_TAG_REDUCED_HOLD_MS);
    expect(resolveSidebarTagHoldMs(firstAdd!, 'off')).toBe(0);
  });

  it('renders capped stacked layers without +x counter and declares max-width & icon-only container queries', () => {
    const fourTags = [
      makeTag('t-1', '超长标签名称测试', 'bug', 'vermilion'),
      makeTag('t-2', '性能优化', 'zap', 'amber'),
      makeTag('t-3', '架构设计', 'layers', 'lapis'),
      makeTag('t-4', '文档同步', 'file-text', 'bamboo'),
    ];
    const html = renderToStaticMarkup(
      React.createElement(SidebarTagStack, {
        tags: fourTags,
        transition: null,
        hoverCardDisabled: true,
      }),
    );

    expect(html).toContain('data-slot="session-sidebar-tag-slot"');
    expect(html).toContain('data-slot="session-sidebar-tag-stack"');
    expect(html).toContain('data-stacked="true"');
    expect(html).toContain('data-tag-count="4"');
    expect(html).toContain('data-slot="session-sidebar-tag-label"');
    expect(html).toContain('min-w-[26px]');
    expect(html).not.toContain('data-slot="session-sidebar-tag-stack-count"');
    expect(html).not.toContain('+3');
    expect(html).not.toContain('+1');

    const layerMatches = html.match(/data-slot="session-sidebar-tag-stack-layer"/g) ?? [];
    expect(layerMatches).toHaveLength(SIDEBAR_TAG_MAX_BACK_LAYERS);

    const globalsCss = fs.readFileSync(
      path.resolve(process.cwd(), 'src/renderer/styles/globals.css'),
      'utf8',
    );
    expect(globalsCss).toContain(`max-width: min(100%, ${SIDEBAR_TAG_STACK_MAX_WIDTH_PX}px)`);
    expect(globalsCss).toContain('container-name: sidebar-tag-slot');
    expect(globalsCss).toContain('@container sidebar-tag-slot (max-width: 50px)');
    expect(globalsCss).toContain('@container sidebar-tag-slot (max-width: 58px)');
  });

  it('renders animated states for first-add, remove-all, stack-remove, and primary-swap, and bypasses motion in off mode', () => {
    const tBug = makeTag('t-bug', '紧急排查', 'bug', 'vermilion');
    const tPerf = makeTag('t-perf', '性能优化', 'zap', 'amber');

    // 1) 首次打标 0 -> 1
    const addTransition = diffSidebarTagTransition([], [tBug])!;
    const addHtml = renderWithMotion(
      React.createElement(SidebarTagStack, { tags: [tBug], transition: addTransition }),
    );
    expect(addHtml).toContain('data-tag-transition="tag-add-first"');
    expect(addHtml).toContain('data-tag-motion="tag-add-first"');

    // 2) 全部退标 2 -> 0：保持退出节点并标记 data-tag-exiting
    const removeAllTransition = diffSidebarTagTransition([tBug, tPerf], [])!;
    const removeAllHtml = renderWithMotion(
      React.createElement(SidebarTagStack, { tags: [], transition: removeAllTransition }),
    );
    expect(removeAllHtml).toContain('data-tag-transition="tag-remove-all"');
    expect(removeAllHtml).toContain('data-tag-exiting="true"');
    expect(removeAllHtml).toContain('紧急排查');
    expect(removeAllHtml).toContain('data-slot="session-sidebar-tag-stack-layer"');

    // 3) 减标退层 2 -> 1：渲染正在向内收拢的离场叠片并保持主标不透明实底
    const removeStackTransition = diffSidebarTagTransition([tBug, tPerf], [tBug])!;
    const removeStackHtml = renderWithMotion(
      React.createElement(SidebarTagStack, { tags: [tBug], transition: removeStackTransition }),
    );
    expect(removeStackHtml).toContain('data-tag-transition="tag-remove-stack"');
    expect(removeStackHtml).toContain('data-slot="session-sidebar-tag-stack-layer-exiting"');
    expect(removeStackHtml).toContain('verdor-tag-stack-front');

    // 4) 主标替换 [A] -> [B]：渲染旧主标幽灵离场叠层与新主标
    const swapTransition = diffSidebarTagTransition([tBug], [tPerf])!;
    const swapHtml = renderWithMotion(
      React.createElement(SidebarTagStack, { tags: [tPerf], transition: swapTransition }),
    );
    expect(swapHtml).toContain('data-tag-transition="tag-swap-primary"');
    expect(swapHtml).toContain('data-slot="session-sidebar-tag-exiting-primary"');
    expect(swapHtml).toContain('性能优化');
    expect(swapHtml).toContain('紧急排查');

    // 5) off 档降级：直接返回无动效静态 DOM（全部退标时立即为 null）
    useUiStore.setState({ resolvedMotionMode: 'off' });
    const offAddHtml = renderWithMotion(
      React.createElement(SidebarTagStack, { tags: [tBug], transition: addTransition }),
    );
    expect(offAddHtml).not.toContain('data-tag-transition');
    const offRemoveAllHtml = renderWithMotion(
      React.createElement(SidebarTagStack, { tags: [], transition: removeAllTransition }),
    );
    expect(offRemoveAllHtml).toBe('');

    // 6) 即使嵌套在 WorkbenchShell 同款 <AnimatePresence initial={false}> 之内，也不得被外层 PresenceContext 吞掉首帧入场动画
    useUiStore.setState({ resolvedMotionMode: 'full' });
    const nestedAddHtml = renderWithMotion(
      React.createElement(
        AnimatePresence,
        { initial: false },
        React.createElement(
          'div',
          { key: 'outer-sidebar-shell' },
          React.createElement(SidebarTagStack, { tags: [tBug], transition: addTransition }),
        ),
      ),
    );
    expect(nestedAddHtml).toContain('opacity:0');
    expect(nestedAddHtml).toContain('translateX(10px)');
  });

  it('keeps exiting tag stack mounted inside SidebarSessionRow during remove-all transition', () => {
    const tBug = makeTag('t-bug', '紧急排查', 'bug', 'vermilion');
    const removeAllTransition = diffSidebarTagTransition([tBug], [])!;
    const noop = () => {};
    const html = renderWithMotion(
      React.createElement(SidebarSessionRow, {
        session: makeSession('s-exit', []),
        sectionId: 'today',
        displayTitle: '退标动画测试',
        tagTransition: removeAllTransition,
        indicator: 'idle',
        isPinned: false,
        mountBadgeLabel: 'VerdorDesktop',
        activeSubSessionCount: 0,
        relativeTimeLabel: '1m',
        isActive: false,
        isArchiving: false,
        isEditing: false,
        editingInitialTitle: '',
        isSavingRename: false,
        bgBrowserControlState: null,
        hoverCardDisabled: true,
        hoverActionsMounted: false,
        onHoverTarget: noop,
        onSelectSession: noop,
        onStartInlineRename: noop,
        onCommitInlineRename: async () => {},
        onCancelInlineRename: noop,
        onRowContextMenu: noop,
        onQuickMarkRead: noop,
        onQuickPinToggle: noop,
        onOpenContextMenuFromButton: noop,
      }),
    );

    expect(html).toContain('data-slot="session-sidebar-tag-slot"');
    expect(html).toContain('data-tag-exiting="true"');
    expect(html).not.toContain('data-slot="session-sidebar-tag-stack-count"');
  });
});
