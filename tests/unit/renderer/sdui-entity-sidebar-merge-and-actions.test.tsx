// @vitest-environment node
/**
 * GitHub Issue/PR 右下角与顶部状态菜单判别性单元测试（严守 `spec/0003` 单文件 <= 400 行、零跳过）：
 * 1. 引用按钮并入底部「在浏览器打开 / 复制链接」同行且仅展示 icon；
 * 2. 合并阻断/待审批不再在按钮上方单占黄色横条，而是由合并按钮自身呈现琥珀/红色语义，悬停展示 Tooltip、点击展开浮层详情与分支同步；
 * 3. 低频「转为草稿 / 关闭 / 重新开放」收口到顶部状态胶囊右侧 `⋯` 菜单，并按权限/登录/归档门控；
 * 4. 仓库允许的合并模式动态识别、管理员绕过合并与作者自审禁选。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginViewNodeDto } from '@shared/types/index';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const a = await vi.importActual<typeof import('react')>('react');
  const w: typeof a = {
    ...a,
    useState: ((...x: Parameters<typeof a.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...x) : a.useState(...x)) as typeof a.useState,
    useMemo: ((...x: Parameters<typeof a.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...x) : a.useMemo(...x)) as typeof a.useMemo,
    useCallback: ((...x: Parameters<typeof a.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...x) : a.useCallback(...x)) as typeof a.useCallback,
    useRef: ((...x: Parameters<typeof a.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...x) : a.useRef(...x)) as typeof a.useRef,
    useEffect: ((...x: Parameters<typeof a.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...x) : a.useEffect(...x)) as typeof a.useEffect,
    useLayoutEffect: ((...x: Parameters<typeof a.useLayoutEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...x) : a.useLayoutEffect(...x)) as typeof a.useLayoutEffect,
    useContext: ((...x: Parameters<typeof a.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...x) : a.useContext(...x)) as typeof a.useContext,
  };
  return { ...w, default: w };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((init?: unknown) => {
    if (typeof init !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(init as never);
    return Object.assign(
      (sel?: (s: unknown) => unknown) => (sel ? sel(store.getState()) : store.getState()),
      store,
    );
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import { changeRendererLanguage, rendererI18n } from '@/i18n';
import * as sduiContext from '@/features/plugins/sdui/primitives/context';
import { SduiPrReviewPopover } from '@/features/plugins/sdui/primitives/SduiDiffReviewParts';
import { SduiEntitySidebarNode } from '@/features/plugins/sdui/primitives/SduiEntitySidebarNode';
import {
  SduiEntityStateActionsMenu,
  SduiPrLifecycleControls,
} from '@/features/plugins/sdui/primitives/SduiEntitySidebarPickers';
import { SheetExpandContext } from '@/features/right-side/sheetExpandPhase';

function makeNode(): PluginViewNodeDto {
  return {
    id: 'sidebar-test', kind: 'entity_sidebar', label: '', text: '', tone: 'default', surface: 'base',
    visibleWhen: '', disabledWhen: '', stateKey: '', actionId: '', actionKind: '', actionPayloadJson: '',
    propsJson: '{}', clientOnly: false, linkTargetId: '', optimisticSheetJson: '', dataKey: '', children: [],
  };
}

function withHostContext<T>(fn: () => T): T {
  const hostCtx = sduiContext.SduiHostContext as unknown as { _currentValue: sduiContext.SduiHostContextValue };
  const sheetCtx = SheetExpandContext as unknown as {
    _currentValue: { phase: string; contentReady: boolean; isExpanding: boolean };
  };
  const prevHost = hostCtx._currentValue;
  const prevSheet = sheetCtx._currentValue;
  hostCtx._currentValue = {
    pluginId: 'verdor-github', workspaceRoot: '/ws/repo', sessionId: 'sess-1',
    viewId: 'pr-VerdorAI/VerdorDesktop#42', slot: 'sheet', paneIdx: 0, edgeChrome: true, isSlotVisible: true,
  };
  sheetCtx._currentValue = { phase: 'ready', contentReady: true, isExpanding: false };
  try {
    return fn();
  } finally {
    hostCtx._currentValue = prevHost;
    sheetCtx._currentValue = prevSheet;
  }
}

function renderSidebarHtml(props: Record<string, unknown>): string {
  return withHostContext(() =>
    renderToStaticMarkup(
      React.createElement(
        I18nextProvider,
        { i18n: rendererI18n },
        React.createElement(SduiEntitySidebarNode, {
          node: makeNode(), props, state: {}, onStateChange: () => {}, onAction: () => true,
        }),
      ),
    ),
  );
}

describe('GitHub Issue/PR sidebar footer & header state actions menu', () => {
  beforeEach(async () => {
    await changeRendererLanguage('zh-CN');
  });

  afterEach(() => {
    hookBridge.current = null;
  });

  it('places quote action as an icon-only button inside the bottom utility row next to copy for both PR and Issue', () => {
    const onAction = vi.fn(() => true);
    const prProps: Record<string, unknown> = {
      entityKind: 'pr', repo: 'VerdorAI/VerdorDesktop', number: 42, state: 'open',
      url: 'https://github.com/VerdorAI/VerdorDesktop/pull/42',
      quoteActionId: 'quote_pr:42', quoteLabel: '引用到对话', openWebLabel: '在浏览器打开',
    };
    const html = renderSidebarHtml(prProps);
    expect(html).toContain('data-slot="sdui-entity-sidebar-utility-row"');
    expect(html).toContain('data-sdui-sidebar-quote-btn="true"');
    expect(html).toContain('data-sdui-sidebar-copy-btn="true"');
    expect(html).not.toContain('<span>引用到对话</span>');

    const harness = withHostContext(() =>
      mountHookHarness(hookBridge, SduiEntitySidebarNode, {
        node: makeNode(),
        props: { ...prProps, entityKind: 'issue', quoteActionId: 'quote_issue:19' },
        state: {}, onStateChange: () => {}, onAction,
      }),
    );
    const quoteBtn = findElement(harness.getTree(), (el) => el.props['data-sdui-sidebar-quote-btn'] === 'true');
    expect(quoteBtn?.props['aria-label']).toBe('引用到对话');
    (quoteBtn!.props.onClick as () => void)();
    harness.unmount();

    expect(onAction).toHaveBeenCalledWith({
      actionId: 'quote_issue:19', actionKind: 'call_plugin_action', payloadJson: '{}',
    });
  });

  it('moves draft/close actions to header status menu and enforces permission, auth, and archived repo boundaries', async () => {
    const basePr: Record<string, unknown> = {
      entityKind: 'pr', repo: 'VerdorAI/VerdorDesktop', number: 42, state: 'open',
      url: 'https://github.com/VerdorAI/VerdorDesktop/pull/42', quoteActionId: 'quote_pr:42',
      mergeActionId: 'merge_pull_request', toggleDraftActionId: 'set_pull_request_draft',
      setStateActionId: 'set_entity_state', reviewSubmitActionId: 'submit_pr_review_comments',
      viewerAuthenticated: true,
    };

    const readOnlyHtml = renderSidebarHtml({
      ...basePr,
      lifecycle: {
        isDraft: false, mergeStateStatus: 'CLEAN', viewerPermission: 'READ',
        viewerCanMerge: false, viewerCanUpdate: false, viewerCanClose: false,
      },
    });
    expect(readOnlyHtml).not.toContain('data-sdui-merge-pr-trigger="true"');
    expect(readOnlyHtml).not.toContain('data-sdui-state-actions-trigger="true"');
    expect(readOnlyHtml).not.toContain('data-slot="sdui-pr-merge-readiness"');
    expect(readOnlyHtml).toContain('data-sdui-sidebar-review-btn="true"');

    const anonHtml = renderSidebarHtml({
      ...basePr, viewerAuthenticated: false,
      lifecycle: { isDraft: false, viewerCanMerge: false, viewerCanClose: false },
    });
    expect(anonHtml).not.toContain('data-sdui-merge-pr-trigger="true"');
    expect(anonHtml).not.toContain('data-sdui-state-actions-trigger="true"');
    expect(anonHtml).not.toContain('data-sdui-sidebar-review-btn="true"');

    const archivedHtml = renderSidebarHtml({
      ...basePr, lifecycle: { isDraft: false, repoArchived: true, viewerCanMerge: false },
    });
    expect(archivedHtml).not.toContain('data-sdui-merge-pr-trigger="true"');
    expect(archivedHtml).not.toContain('data-sdui-state-actions-trigger="true"');
    expect(archivedHtml).toContain('data-slot="sdui-entity-archived-tag"');

    // 自己发起的 PR 不能自审：右侧栏隐藏「审批 PR」按钮
    const ownPrHtml = renderSidebarHtml({
      ...basePr, viewerLogin: 'xiaolfeng', bodyAuthor: 'xiaolfeng',
      lifecycle: { isDraft: false, viewerCanMerge: true },
    });
    expect(ownPrHtml).not.toContain('data-sdui-sidebar-review-btn="true"');
    expect(ownPrHtml).toContain('data-sdui-merge-pr-trigger="true"');

    const prActions = vi.fn(async () => true);
    const prMenu = withHostContext(() =>
      mountHookHarness(hookBridge, SduiEntityStateActionsMenu, {
        isPR: true, entityState: 'open', repo: 'VerdorAI/VerdorDesktop', number: 42,
        lifecycle: { nodeId: 'PR_42', isDraft: false, viewerCanUpdate: true, viewerCanClose: true },
        refreshActionId: 'refresh',
        toggleDraftActionId: 'set_pull_request_draft', setStateActionId: 'set_entity_state',
        onAction: prActions,
      }),
    );
    const refreshBtn = findElement(prMenu.getTree(), (el) => el.props['data-sdui-state-actions-refresh'] === 'true');
    const draftBtn = findElement(prMenu.getTree(), (el) => el.props['data-sdui-toggle-draft-btn'] === 'draft');
    const closePrBtn = findElement(prMenu.getTree(), (el) => el.props['data-sdui-toggle-state-btn'] === 'closed');
    expect(refreshBtn).toBeTruthy();
    expect(draftBtn).toBeTruthy();
    expect(closePrBtn).toBeTruthy();
    await (refreshBtn!.props.onClick as () => Promise<void>)();
    await (draftBtn!.props.onClick as () => Promise<void>)();
    prMenu.unmount();
    expect(prActions).toHaveBeenCalledWith({
      actionId: 'refresh', actionKind: 'call_plugin_action', payloadJson: '{}',
    });
    expect(prActions).toHaveBeenCalledWith({
      actionId: 'set_pull_request_draft', actionKind: 'call_plugin_action',
      payloadJson: JSON.stringify({ repo: 'VerdorAI/VerdorDesktop', number: 42, draft: true, nodeId: 'PR_42' }),
    });

    // 已合并/只读态顶栏 ⋯ 仍保留刷新项，隐藏状态变更项
    const mergedMenu = withHostContext(() =>
      mountHookHarness(hookBridge, SduiEntityStateActionsMenu, {
        isPR: true, entityState: 'merged', repo: 'VerdorAI/VerdorDesktop', number: 42,
        refreshActionId: 'refresh', toggleDraftActionId: 'set_pull_request_draft',
        setStateActionId: 'set_entity_state', onAction: vi.fn(async () => true),
      }),
    );
    expect(findElement(mergedMenu.getTree(), (el) => el.props['data-sdui-state-actions-refresh'] === 'true')).toBeTruthy();
    expect(findElement(mergedMenu.getTree(), (el) => Boolean(el.props['data-sdui-toggle-draft-btn']))).toBeNull();
    expect(findElement(mergedMenu.getTree(), (el) => Boolean(el.props['data-sdui-toggle-state-btn']))).toBeNull();
    mergedMenu.unmount();

    const issueActions = vi.fn(async () => true);
    const issueMenu = withHostContext(() =>
      mountHookHarness(hookBridge, SduiEntityStateActionsMenu, {
        isPR: false, entityState: 'open', repo: 'VerdorAI/VerdorDesktop', number: 19,
        lifecycle: { isDraft: false, viewerCanClose: true },
        setStateActionId: 'set_entity_state', onAction: issueActions,
      }),
    );
    const notPlannedBtn = findElement(
      issueMenu.getTree(),
      (el) => el.props['data-sdui-toggle-state-btn'] === 'closed-not-planned',
    );
    expect(notPlannedBtn).toBeTruthy();
    await (notPlannedBtn!.props.onClick as () => Promise<void>)();
    issueMenu.unmount();
    expect(issueActions).toHaveBeenCalledWith({
      actionId: 'set_entity_state', actionKind: 'call_plugin_action',
      payloadJson: JSON.stringify({
        repo: 'VerdorAI/VerdorDesktop', number: 19, state: 'closed', stateReason: 'not_planned',
      }),
    });
  });

  it('renders only repository-allowed merge methods, disables rebase when canBeRebased is false, and respects deleteBranchOnMerge', async () => {
    const onAction = vi.fn(async () => true);
    const harness = withHostContext(() =>
      mountHookHarness(hookBridge, SduiPrLifecycleControls, {
        isPR: true, entityState: 'open', repo: 'VerdorAI/VerdorDesktop', number: 42,
        mergeActionId: 'merge_pull_request',
        lifecycle: {
          isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', viewerCanMerge: true,
          allowedMergeMethods: ['rebase', 'merge'], canBeRebased: false,
          deleteBranchOnMerge: true, headRef: 'feat/only-merge',
        },
        onAction,
      }),
    );

    let tree = harness.getTree();
    const popoverRoot = findElement(tree, (el) => typeof el.props.onOpenChange === 'function');
    (popoverRoot!.props.onOpenChange as (open: boolean) => void)(true);
    tree = withHostContext(() => harness.rerender());

    expect(findElement(tree, (el) => el.props['data-sdui-merge-method'] === 'squash')).toBeNull();
    expect(findElement(tree, (el) => el.props['data-sdui-merge-method'] === 'rebase')?.props.disabled).toBe(true);
    expect(findElement(tree, (el) => el.props['data-sdui-merge-method'] === 'merge')?.props.disabled).toBe(false);
    expect(findElement(tree, (el) => el.type === 'input' && el.props.type === 'checkbox')).toBeNull();

    const confirmBtn = findElement(tree, (el) => el.props['data-sdui-merge-confirm-btn'] === 'true');
    await (confirmBtn!.props.onClick as () => Promise<void>)();
    harness.unmount();

    expect(onAction).toHaveBeenCalledWith({
      actionId: 'merge_pull_request', actionKind: 'call_plugin_action',
      payloadJson: JSON.stringify({
        repo: 'VerdorAI/VerdorDesktop', number: 42, mergeMethod: 'merge',
        deleteBranch: false, headRef: 'feat/only-merge',
      }),
    });
  });

  it('colors merge button amber/destructive with hover tooltip & click popover details, supports admin bypass, and blocks author self-approve', async () => {
    const blockedProps: Record<string, unknown> = {
      entityKind: 'pr', repo: 'VerdorAI/VerdorDesktop', number: 42, state: 'open',
      viewerLogin: 'konata', viewerAuthenticated: true, bodyAuthor: 'alice',
      mergeActionId: 'merge_pull_request', updateBranchActionId: 'update_pull_request_branch',
      reviewSubmitActionId: 'submit_pr_review_comments', reviewDecision: 'REVIEW_REQUIRED',
      reviewsSummary: {
        decision: 'REVIEW_REQUIRED', approvedCount: 0, changesRequestedCount: 0, pendingCount: 1,
        reviewers: [{ login: 'konata', state: 'pending' }],
      },
      lifecycle: {
        isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', viewerCanMerge: true,
        viewerCanMergeAsAdmin: false, viewerCanUpdateBranch: true, allowedMergeMethods: ['squash'],
        checksWaitingCount: 1, unresolvedThreadCount: 2,
      },
    };

    const writeHtml = renderSidebarHtml(blockedProps);
    expect(writeHtml).not.toContain('data-slot="sdui-pr-merge-readiness"');
    expect(writeHtml).toContain('data-sdui-merge-tone="amber"');
    expect(writeHtml).toContain('data-sdui-merge-blocked="true"');
    expect(writeHtml).toContain('data-base-ui-tooltip-trigger=');
    expect(writeHtml).not.toMatch(/data-sdui-merge-pr-trigger="true"[^>]*\sdisabled(?:=|\s|>)/);
    expect(writeHtml).toContain('data-sdui-awaiting-your-review="true"');
    expect(writeHtml).not.toContain('sdui.sidebar.');

    const conflictHtml = renderSidebarHtml({
      ...blockedProps,
      lifecycle: { ...(blockedProps.lifecycle as Record<string, unknown>), mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' },
    });
    expect(conflictHtml).toContain('data-sdui-merge-tone="destructive"');

    const onMergeOrSync = vi.fn(async () => true);
    const blockedCtrl = withHostContext(() =>
      mountHookHarness(hookBridge, SduiPrLifecycleControls, {
        isPR: true, entityState: 'open', repo: 'VerdorAI/VerdorDesktop', number: 42,
        viewerLogin: 'konata', viewerAuthenticated: true, reviewDecision: 'REVIEW_REQUIRED',
        reviewsSummary: blockedProps.reviewsSummary as never, lifecycle: blockedProps.lifecycle as never,
        mergeActionId: 'merge_pull_request', updateBranchActionId: 'update_pull_request_branch',
        onAction: onMergeOrSync,
      }),
    );
    const ctrlTree = blockedCtrl.getTree();
    expect(findElement(ctrlTree, (el) => el.props['data-sdui-merge-tooltip'] === 'true')).toBeTruthy();
    expect(findElement(ctrlTree, (el) => el.props['data-slot'] === 'sdui-pr-merge-readiness')).toBeTruthy();
    expect(findElement(ctrlTree, (el) => el.props['data-slot'] === 'sdui-pr-checks-waiting')).toBeTruthy();
    expect(findElement(ctrlTree, (el) => el.props['data-slot'] === 'sdui-pr-unresolved-threads')).toBeTruthy();
    expect(findElement(ctrlTree, (el) => el.props['data-sdui-merge-confirm-btn'] === 'true')?.props.disabled).toBe(true);
    const syncBtn = findElement(ctrlTree, (el) => el.props['data-sdui-update-branch-btn'] === 'true');
    await (syncBtn!.props.onClick as () => Promise<void>)();
    blockedCtrl.unmount();
    expect(onMergeOrSync).toHaveBeenCalledWith({
      actionId: 'update_pull_request_branch', actionKind: 'call_plugin_action',
      payloadJson: JSON.stringify({ repo: 'VerdorAI/VerdorDesktop', number: 42 }),
    });

    const adminHtml = renderSidebarHtml({
      ...blockedProps,
      lifecycle: { ...(blockedProps.lifecycle as Record<string, unknown>), viewerCanMergeAsAdmin: true },
    });
    expect(adminHtml).toContain('data-sdui-merge-admin-bypass="true"');
    expect(adminHtml).toContain('管理员合并');

    await changeRendererLanguage('en-US');
    const enHtml = renderSidebarHtml(blockedProps);
    expect(enHtml).toContain('Review approval is required before merging');
    expect(enHtml).not.toContain('sdui.sidebar.');

    const reviewHarness = withHostContext(() =>
      mountHookHarness(hookBridge, SduiPrReviewPopover, {
        reviewSubmitActionId: 'submit_pr_review_comments', viewerIsAuthor: true,
        onAction: vi.fn(async () => true),
        trigger: React.createElement('button', { type: 'button' }, 'Review'),
      }),
    );
    const reviewTree = reviewHarness.getTree();
    expect(findElement(reviewTree, (el) => el.props['data-sdui-pr-review-event'] === 'APPROVE')?.props.disabled).toBe(true);
    expect(findElement(reviewTree, (el) => el.props['data-sdui-pr-review-event'] === 'REQUEST_CHANGES')?.props.disabled).toBe(true);
    expect(findElement(reviewTree, (el) => el.props['data-sdui-pr-review-event'] === 'COMMENT')?.props.disabled).toBe(false);
    reviewHarness.unmount();
  });
});
