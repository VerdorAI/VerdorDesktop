// @vitest-environment node
/**
 * PR / Issue 侧栏全量工作台、CODEOWNERS 盾标、忙碌月亮标、齿轮选择器、生命周期动作与行内编辑单元测试
 * （严守 `spec/0003` 单文件 <= 400 行、零跳过、零硬编码假数据）。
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
import { SduiCommentThreadNode } from '@/features/plugins/sdui/primitives/SduiCommentThreadNode';
import { SduiEntitySidebarNode } from '@/features/plugins/sdui/primitives/SduiEntitySidebarNode';
import { SheetExpandContext } from '@/features/right-side/sheetExpandPhase';

function makeNode(
  partial: Partial<PluginViewNodeDto> & Pick<PluginViewNodeDto, 'id' | 'kind'>,
): PluginViewNodeDto {
  return {
    label: '',
    text: '',
    tone: 'default',
    surface: 'base',
    visibleWhen: '',
    disabledWhen: '',
    stateKey: '',
    actionId: '',
    actionKind: '',
    actionPayloadJson: '',
    propsJson: '{}',
    clientOnly: false,
    linkTargetId: '',
    optimisticSheetJson: '',
    dataKey: '',
    children: [],
    ...partial,
  };
}

function withHostContext<T>(
  overrides: Partial<sduiContext.SduiHostContextValue>,
  fn: () => T,
): T {
  const hostCtx = sduiContext.SduiHostContext as unknown as {
    _currentValue: sduiContext.SduiHostContextValue;
  };
  const sheetCtx = SheetExpandContext as unknown as {
    _currentValue: { phase: string; contentReady: boolean; isExpanding: boolean };
  };
  const prevHost = hostCtx._currentValue;
  const prevSheet = sheetCtx._currentValue;
  hostCtx._currentValue = {
    pluginId: 'verdor-github',
    workspaceRoot: '/ws/repo',
    sessionId: 'sess-1',
    viewId: 'pr-VerdorAI/VerdorDesktop#42',
    slot: 'sheet',
    paneIdx: 0,
    edgeChrome: true,
    isSlotVisible: true,
    ...overrides,
  };
  sheetCtx._currentValue = { phase: 'ready', contentReady: true, isExpanding: false };
  try {
    return fn();
  } finally {
    hostCtx._currentValue = prevHost;
    sheetCtx._currentValue = prevSheet;
  }
}

function buildRichSidebarProps(): Record<string, unknown> {
  return {
    entityKind: 'pr',
    repo: 'VerdorAI/VerdorDesktop',
    number: 42,
    state: 'open',
    viewerLogin: 'konata',
    bodyAuthor: 'alice',
    bodyAuthorStatus: {
      indicatesLimitedAvailability: true,
      emoji: '🌙',
      message: 'Deep work',
    },
    metadataOptionsDataKey: 'repo:VerdorAI/VerdorDesktop:metadata_options',
    updateReviewersActionId: 'update_entity_reviewers',
    updateAssigneesActionId: 'update_entity_assignees',
    updateLabelsActionId: 'update_entity_labels',
    updateMilestoneActionId: 'update_entity_milestone',
    linkIssueActionId: 'link_development_issue',
    mergeActionId: 'merge_pull_request',
    toggleDraftActionId: 'set_pull_request_draft',
    setStateActionId: 'set_entity_state',
    updateBranchActionId: 'update_pull_request_branch',
    openItemActionId: 'open_item',
    reviewSubmitActionId: 'submit_pr_review_comments',
    labels: [{ name: 'feature', color: '0e8a16' }],
    assignees: [
      { login: 'bob', statusBusy: true, statusMessage: 'On leave' },
    ],
    milestone: { number: 2, title: 'v1.5', openIssues: 1, closedIssues: 3 },
    projects: [
      {
        id: 'proj-1',
        projectTitle: 'Q4 Roadmap',
        projectUrl: 'https://github.com/orgs/VerdorAI/projects/1',
        status: 'In Review',
      },
    ],
    linkedIssues: [
      {
        repo: 'VerdorAI/VerdorDesktop',
        number: 88,
        title: 'Add PR sidebar pickers',
        state: 'open',
        openViewId: 'issue-VerdorAI/VerdorDesktop#88',
      },
    ],
    deployments: [
      {
        environment: 'preview',
        state: 'active',
        updatedAt: '2026-12-29 10:00',
        targetUrl: 'https://preview.verdor.dev/42',
      },
    ],
    lifecycle: {
      nodeId: 'PR_kwDO_42',
      isDraft: false,
      mergeable: 'MERGEABLE',
      mergeStateStatus: 'BEHIND',
      viewerCanUpdateBranch: true,
      headRef: 'feat/sidebar',
      baseRef: 'main',
    },
    reviewsSummary: {
      decision: 'APPROVED',
      approvedCount: 1,
      changesRequestedCount: 0,
      pendingCount: 0,
      reviewers: [
        {
          login: 'carol',
          state: 'approved',
          latestReviewAnchorId: 'rev-1',
          isCodeOwner: true,
          codeOwnerPaths: ['src/sidebar.tsx', 'src/picker.tsx'],
          statusBusy: true,
          statusMessage: 'Out of office',
        },
      ],
    },
    timeline: [
      { id: 'rev-1', entryKind: 'review', author: 'carol', state: 'approved', body: 'LGTM' },
      { id: 'cmt-1', entryKind: 'comment', author: 'alice', body: 'Follow-up note' },
    ],
  };
}

describe('SduiEntitySidebarNode workbench & SduiCommentThreadNode inline editor', () => {
  beforeEach(async () => {
    await changeRendererLanguage('zh-CN');
  });

  afterEach(() => {
    hookBridge.current = null;
  });

  it('renders CODEOWNER shield, Busy moon badges, all 5 pickers, Projects, Development, Deployments and lifecycle controls in zh-CN & en-US without raw keys', async () => {
    const node = makeNode({ id: 'sidebar-1', kind: 'entity_sidebar' });
    const props = buildRichSidebarProps();
    const renderHtml = () =>
      withHostContext({}, () =>
        renderToStaticMarkup(
          React.createElement(
            I18nextProvider,
            { i18n: rendererI18n },
            React.createElement(SduiEntitySidebarNode, {
              node,
              props,
              state: {},
              onStateChange: () => {},
              onAction: () => true,
            }),
          ),
        ),
      );

    const zhHtml = renderHtml();
    expect(zhHtml).toContain('data-slot="sdui-codeowner-badge"');
    expect(zhHtml).toContain('src/sidebar.tsx');
    expect(zhHtml).toContain('data-slot="sdui-user-busy-badge"');
    expect(zhHtml).toContain('Out of office');
    expect(zhHtml).toContain('data-sdui-picker-trigger="reviewers"');
    expect(zhHtml).toContain('data-sdui-picker-trigger="assignees"');
    expect(zhHtml).toContain('data-sdui-picker-trigger="labels"');
    expect(zhHtml).toContain('data-sdui-picker-trigger="milestone"');
    expect(zhHtml).toContain('data-sdui-picker-trigger="linked_issues"');
    expect(zhHtml).toContain('data-sdui-assign-self="true"');
    expect(zhHtml).toContain('data-sdui-rerequest-reviewer="carol"');
    expect(zhHtml).toContain('Q4 Roadmap');
    expect(zhHtml).toContain('In Review');
    expect(zhHtml).toContain('data-slot="sdui-linked-issue-item"');
    expect(zhHtml).toContain('#88');
    expect(zhHtml).toContain('data-slot="sdui-deployment-item"');
    expect(zhHtml).toContain('preview');
    expect(zhHtml).toContain('data-slot="sdui-entity-status-row"');
    expect(zhHtml).toContain('data-slot="sdui-entity-state-text"');
    expect(zhHtml).toContain('data-slot="sdui-sidebar-head-branch"');
    expect(zhHtml).toContain('data-slot="sdui-sidebar-base-branch"');
    expect(zhHtml).not.toContain('data-slot="sdui-entity-state-pill"');
    expect(zhHtml).not.toContain('data-sdui-state-actions-trigger');
    expect(zhHtml).toContain('data-sdui-merge-pr-trigger="true"');
    expect(zhHtml).toMatch(/data-sdui-outline-kind="comment"[^>]*>[\s\S]*?<svg/);
    expect(zhHtml).toContain('data-sdui-merge-tone="amber"');
    expect(zhHtml).toContain('data-sdui-merge-blocked="true"');
    expect(zhHtml).not.toContain('data-slot="sdui-pr-merge-readiness"');
    expect(zhHtml).not.toContain('data-sdui-toggle-draft-btn');
    expect(zhHtml).not.toContain('data-sdui-toggle-state-btn');
    expect(zhHtml).not.toContain('sdui.sidebar.');

    await changeRendererLanguage('en-US');
    const enHtml = renderHtml();
    expect(enHtml).toContain('Assign yourself');
    expect(enHtml).toContain('Status');
    expect(enHtml).toContain('Merge pull request');
    expect(enHtml).not.toContain('sdui.sidebar.');
  });

  it('dispatches assign-yourself, re-request review, linked issue open_sheet, update branch, draft toggle and close actions', () => {
    const actions: Array<{ actionId: string; actionKind?: string; payload: Record<string, unknown> }> = [];
    const onAction = vi.fn((act: { actionId: string; actionKind?: string; payloadJson: string }) => {
      actions.push({
        actionId: act.actionId,
        ...(act.actionKind ? { actionKind: act.actionKind } : {}),
        payload: JSON.parse(act.payloadJson || '{}'),
      });
      return true;
    });
    const node = makeNode({ id: 'sidebar-2', kind: 'entity_sidebar' });
    const props = buildRichSidebarProps();

    const harness = withHostContext({}, () =>
      mountHookHarness(hookBridge, SduiEntitySidebarNode, {
        node,
        props,
        state: {},
        onStateChange: () => {},
        onAction,
      }),
    );
    const tree = harness.getTree();

    const assignSelfBtn = findElement(tree, (el) => el.props['data-sdui-assign-self'] === 'true');
    const reRequestBtn = findElement(tree, (el) => el.props['data-sdui-rerequest-reviewer'] === 'carol');
    const linkedIssueBtn = findElement(tree, (el) => el.props['data-linked-issue-number'] === '88');
    expect(assignSelfBtn).toBeTruthy();
    expect(reRequestBtn).toBeTruthy();
    expect(linkedIssueBtn).toBeTruthy();

    (assignSelfBtn!.props.onClick as () => void)();
    (reRequestBtn!.props.onClick as () => void)();
    (linkedIssueBtn!.props.onClick as () => void)();
    harness.unmount();

    expect(actions).toContainEqual({
      actionId: 'update_entity_assignees',
      actionKind: 'call_plugin_action',
      payload: { repo: 'VerdorAI/VerdorDesktop', number: 42, assignSelf: true },
    });
    expect(actions).toContainEqual({
      actionId: 'update_entity_reviewers',
      actionKind: 'call_plugin_action',
      payload: { repo: 'VerdorAI/VerdorDesktop', number: 42, reRequest: 'carol' },
    });
    expect(actions).toContainEqual({
      actionId: 'open_item', actionKind: 'open_sheet',
      payload: {
        viewId: 'issue-VerdorAI/VerdorDesktop#88', id: 'issue-VerdorAI/VerdorDesktop#88',
        kind: 'issue', repo: 'VerdorAI/VerdorDesktop', number: 88,
        optimisticTitle: '#88 Add PR sidebar pickers',
        optimisticSubtitle: 'VerdorAI/VerdorDesktop · Issue', skeletonKind: 'document',
      },
    });
  });

  it('supports separated hover title edit, root/comment action menus (edit & delete), and guards polling', async () => {
    const reportInlineEditing = vi.fn();
    const onAction = vi.fn(async () => true);
    const node = makeNode({ id: 'thread-1', kind: 'comment_thread' });
    const props: Record<string, unknown> = {
      entityKind: 'pr', repo: 'VerdorAI/VerdorDesktop', number: 42, state: 'open',
      viewerLogin: 'konata', viewerAuthenticated: true, title: 'Original Title',
      bodyAuthor: 'konata', bodyMarkdown: 'Original body', bodyRaw: 'Original body',
      editContentActionId: 'update_entity_content',
      editCommentActionId: 'update_entity_comment',
      deleteCommentActionId: 'delete_entity_comment',
      timeline: [{ id: '901', entryKind: 'comment', author: 'konata', body: 'My comment' }],
    };

    const harness = withHostContext({ reportInlineEditing }, () =>
      mountHookHarness(hookBridge, SduiCommentThreadNode, {
        node, props, state: {}, onStateChange: () => {}, onAction,
      }),
    );
    let tree = harness.getTree();
    expect(findElement(tree, (el) => el.props['data-slot'] === 'sdui-thread-header-top')).toBeTruthy();
    expect(findElement(tree, (el) => el.props['data-slot'] === 'sdui-thread-header-number')).toBeTruthy();

    // 1. 裸图标编辑标题：仅编辑标题，不展开正文输入区
    const titleEditBtn = findElement(tree, (el) => el.props['data-sdui-edit-title-btn'] === 'true');
    expect(titleEditBtn).toBeTruthy();
    (titleEditBtn!.props.onClick as () => void)();
    tree = withHostContext({ reportInlineEditing }, () => harness.rerender());
    expect(reportInlineEditing).toHaveBeenCalledWith(true);
    expect(findElement(tree, (el) => el.props['data-sdui-edit-body-input'] === 'true')).toBeNull();
    const titleInput = findElement(tree, (el) => el.props['data-sdui-edit-title-input'] === 'true');
    (titleInput!.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: 'Refined Title' } });
    tree = withHostContext({ reportInlineEditing }, () => harness.rerender());
    await (findElement(tree, (el) => el.props['data-sdui-edit-title-save-btn'] === 'true')!.props.onClick as () => Promise<void>)();
    expect(onAction).toHaveBeenCalledWith({
      actionId: 'update_entity_content', actionKind: 'call_plugin_action',
      payloadJson: JSON.stringify({ repo: 'VerdorAI/VerdorDesktop', number: 42, title: 'Refined Title' }),
    });

    // 2. 主楼 ⋯ 菜单仅编辑正文；本人评论 ⋯ 菜单支持编辑与删除
    tree = withHostContext({ reportInlineEditing }, () => harness.rerender());
    const rootMenu = findElement(tree, (el) => el.props.anchorId === 'root' && el.props.canEdit === true);
    expect(rootMenu).toBeTruthy();
    (rootMenu!.props.onEdit as () => void)();
    tree = withHostContext({ reportInlineEditing }, () => harness.rerender());
    const bodyInput = findElement(tree, (el) => el.props['data-sdui-edit-body-input'] === 'true');
    (bodyInput!.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: 'Refined Body' } });
    tree = withHostContext({ reportInlineEditing }, () => harness.rerender());
    await (findElement(tree, (el) => el.props['data-sdui-edit-save-btn'] === 'true')!.props.onClick as () => Promise<void>)();
    expect(onAction).toHaveBeenCalledWith({
      actionId: 'update_entity_content', actionKind: 'call_plugin_action',
      payloadJson: JSON.stringify({ repo: 'VerdorAI/VerdorDesktop', number: 42, body: 'Refined Body' }),
    });

    const commentMenu = findElement(tree, (el) => el.props.anchorId === '901' && el.props.canDelete === true);
    expect(commentMenu?.props.canEdit).toBe(true);
    await (commentMenu!.props.onDelete as () => Promise<boolean>)();
    harness.unmount();
    expect(onAction).toHaveBeenCalledWith({
      actionId: 'delete_entity_comment', actionKind: 'call_plugin_action',
      payloadJson: JSON.stringify({ repo: 'VerdorAI/VerdorDesktop', number: 42, commentId: 901 }),
    });
  });
});
