import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { PluginInfoDto, PluginViewDocumentDto, PluginViewNodeDto } from '@shared/types/index';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useState: ((...a: Parameters<typeof actual.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...a) : actual.useState(...a)) as typeof actual.useState,
    useMemo: ((...a: Parameters<typeof actual.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...a) : actual.useMemo(...a)) as typeof actual.useMemo,
    useCallback: ((...a: Parameters<typeof actual.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...a) : actual.useCallback(...a)) as typeof actual.useCallback,
    useRef: ((...a: Parameters<typeof actual.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...a) : actual.useRef(...a)) as typeof actual.useRef,
    useEffect: ((...a: Parameters<typeof actual.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useEffect(...a)) as typeof actual.useEffect,
    useLayoutEffect: ((...a: Parameters<typeof actual.useLayoutEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useLayoutEffect(...a)) as typeof actual.useLayoutEffect,
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...a) : actual.useContext(...a)) as typeof actual.useContext,
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (s: unknown) => unknown) =>
      selector ? selector(store.getState()) : store.getState();
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import { SduiPrReviewPopover } from '@/features/plugins/sdui/primitives/SduiDiffReviewParts';
import { SduiRenderer } from '@/features/plugins/sdui/SduiRenderer';
import { buildPluginViewCacheKey, sharedPluginViewCache } from '@/features/plugins/sdui/viewCache';
import { RightPluginSlotPane } from '@/features/right-side/RightPluginSlotPane';
import { SheetExpandContext } from '@/features/right-side/sheetExpandPhase';
import { MotionFeatureBoundary } from '@/lib/motion';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform';
import { buildPluginDraftViewKey, usePluginStore } from '@/stores/plugin.store';
import { normalizePluginSlot, useUiStore } from '@/stores/ui.store';

function makeNode(
  partial: Partial<PluginViewNodeDto> & Pick<PluginViewNodeDto, 'id' | 'kind'>,
): PluginViewNodeDto {
  return {
    label: '', text: '', tone: 'default', surface: 'base', visibleWhen: '', disabledWhen: '',
    stateKey: '', actionId: '', actionKind: '', actionPayloadJson: '', propsJson: '', children: [],
    ...partial,
  };
}

describe('SDUI 原语升级与 GitHub 右侧插件壳层体验回归', () => {
  afterEach(() => {
    hookBridge.current = null;
    resetVerdorClientForTests();
    sharedPluginViewCache.clear();
    usePluginStore.getState().reset();
  });

  it('SduiRenderer 渲染无原生 select 的仓库切换器、水平指标卡、PR/Issue 标签页与结构化条目列表', () => {
    const doc: PluginViewDocumentDto = {
      viewId: 'main', layoutHash: 'hash-1', dataRev: 1, title: '', subtitle: '', stateJson: '{}', footerActions: [],
      root: makeNode({
        id: 'gh-root', kind: 'stack',
        children: [
          makeNode({
            id: 'gh-repo-select', kind: 'select', stateKey: 'selectedRepo', actionId: 'select_repo', actionKind: 'call_plugin_action',
            propsJson: JSON.stringify({
              options: [
                { value: 'VerdorAI/VerdorDaemon', label: 'VerdorAI/VerdorDaemon', description: '分支 master' },
                { value: 'VerdorAI/VerdorDesktop', label: 'VerdorAI/VerdorDesktop', description: '分支 master' },
              ],
            }),
          }),
          makeNode({
            id: 'gh-meta-row', kind: 'stack', propsJson: '{"direction":"row"}',
            children: [makeNode({ id: 'gh-token-badge', kind: 'badge', text: '已配置令牌', tone: 'primary' })],
          }),
          makeNode({
            id: 'gh-stats-grid', kind: 'stack', propsJson: '{"direction":"grid"}',
            children: [
              makeNode({ id: 'gh-stat-pr', kind: 'stat', label: '开放 PR', text: '2', tone: 'primary', actionId: 'switch_tab:pulls', actionKind: 'call_plugin_action' }),
              makeNode({ id: 'gh-stat-issue', kind: 'stat', label: '开放 Issue', text: '3', tone: 'amber', actionId: 'switch_tab:issues', actionKind: 'call_plugin_action' }),
            ],
          }),
          makeNode({
            id: 'gh-content-tabs', kind: 'tabs', stateKey: 'activeTab',
            children: [
              makeNode({
                id: 'pulls', kind: 'stack', label: 'PR (2)',
                children: [
                  makeNode({
                    id: 'gh-pr-list', kind: 'list', actionId: 'open_item', actionKind: 'call_plugin_action',
                    propsJson: JSON.stringify({
                      items: [{
                        id: 'pr-251', number: 251, title: '内置插件多仓切换',
                        subtitle: 'feat/plugins → master · @xiaolfeng', badge: '开放中', badgeTone: 'primary', labels: ['enhancement'],
                      }],
                    }),
                  }),
                ],
              }),
              makeNode({ id: 'issues', kind: 'stack', label: 'Issue (3)' }),
            ],
          }),
        ],
      }),
    };

    const html = renderToStaticMarkup(
      <SduiRenderer
        document={doc}
        state={{ selectedRepo: 'VerdorAI/VerdorDaemon', activeTab: 'pulls', selectedItemId: 'pr-251' }}
        onStateChange={vi.fn()}
        onAction={vi.fn()}
      />,
    );

    expect(html).not.toContain('<select');
    expect(html).toContain('data-sdui-select-trigger="gh-repo-select"');
    expect(html).toContain('VerdorAI/VerdorDaemon');
    expect(html).toContain('grid-cols-2');
    expect(html).toContain('w-fit shrink-0');
    expect(html).toContain('PR (2)');
    expect(html).toContain('Issue (3)');
    expect(html).toContain('#251');
    expect(html).toContain('内置插件多仓切换');
    expect(html).toContain('enhancement');
    expect(html).toContain('data-selected="true"');
  });

  it('RightPluginSlotPane 在已挂载实时插件时不暴露裸路径黑话、不渲染虚线外框和重复刷新详情视图按钮', () => {
    const slot = normalizePluginSlot({
      pluginId: 'verdor-github', register: true, title: 'GitHub', description: 'GitHub 扩展',
      sheet: { enabled: true, policy: 'sheet-on-select', defaultWidthRatio: 0.7 },
    });
    const sheetKey = buildPluginViewCacheKey('verdor-github', 'pr-251', 'sheet');
    const mockPlugin: PluginInfoDto = {
      pluginId: 'verdor-github', displayName: 'GitHub', version: '0.1.0', description: '',
      source: 'builtin', runtimeKind: 'builtin', state: 'ready', trusted: true, enabled: true,
      abilitiesProvides: ['ui.right_side@v1', 'ui.sdui@v1'], abilitiesUses: [],
      permissions: [], grantedPermissions: [], grantRevision: 1, pendingSensitivePermissions: [],
      requiresPermissionReview: false, manifestHash: 'h', workspaceRoot: '', lastError: '',
      slashCommands: [], supportsMention: false, supportsCommitMessage: false, tools: [], links: [],
      rightSide: {
        register: true, title: 'GitHub', icon: 'GitPullRequest', uiMode: 'declarative', entry: '',
        sheetEnabled: true, sheetPolicy: 'sheet-on-select', defaultWidthRatio: 0.7,
        mobileFallback: 'declarative', tuiFallback: 'declarative',
      },
    };
    usePluginStore.setState({
      plugins: [mockPlugin],
      views: {
        [sheetKey]: {
          key: sheetKey, pluginId: 'verdor-github', viewId: 'pr-251', slot: 'sheet',
          layoutHash: 'lh', dataRev: 2, state: {}, updatedAt: Date.now(),
          document: {
            viewId: 'pr-251', layoutHash: 'lh', dataRev: 2, title: '#251 内置插件体系',
            subtitle: 'VerdorAI/VerdorDaemon · feat/plugins → master', stateJson: '{}', root: null, footerActions: [],
          },
        },
      },
    });

    const pane = { ...useUiStore.getState().panes[0], sheetOpen: true, selectedItemPath: 'pr-251' };
    const html = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <SheetExpandContext.Provider value={{ phase: 'ready', contentReady: true, isExpanding: false }}>
          <RightPluginSlotPane paneIdx={0} pane={pane} slot={slot} isMobileViewport={false} inlineDetail />
        </SheetExpandContext.Provider>
      </MotionFeatureBoundary>,
    );

    expect(html).toContain('#251 内置插件体系');
    expect(html).not.toContain('verdor-github/overview');
    expect(html).not.toContain('刷新详情视图');
    expect(html).not.toContain('border-dashed');
  });

  it('PR 概览侧栏与变更顶栏按白名单门控审批入口（open 展示、merged 与空态在概览与变更双页均隐藏）', () => {
    const renderDoc = (
      sidebarProps: Record<string, unknown>,
      diffProps: Record<string, unknown> = {},
      includeDiff = true,
    ) =>
      renderToStaticMarkup(
        <MotionFeatureBoundary>
          <SduiRenderer
            document={{
              viewId: 'pr-VerdorAI/VerdorDesktop#204:rail', layoutHash: 'pr-review', dataRev: 1,
              title: '#204', subtitle: 'VerdorAI/VerdorDesktop', stateJson: '{}', footerActions: [],
              root: makeNode({
                id: 'root', kind: 'stack', propsJson: '{}',
                children: [
                  makeNode({ id: 'sidebar', kind: 'entity_sidebar', propsJson: JSON.stringify(sidebarProps) }),
                  ...(includeDiff ? [makeNode({
                    id: 'diff', kind: 'diff_viewer',
                    propsJson: JSON.stringify({
                      repo: 'VerdorAI/VerdorDesktop', targetNumber: 204,
                      reviewSubmitActionId: 'submit_pr_review_comments', files: [], ...diffProps,
                    }),
                  })] : []),
                ],
              }),
            }}
            state={{}} onStateChange={vi.fn()} onAction={vi.fn()}
          />
        </MotionFeatureBoundary>,
      );

    const openHtml = renderDoc(
      {
        entityKind: 'pr', repo: 'VerdorAI/VerdorDesktop', number: 204, state: 'open', stateLabel: '开放中',
        reviewDecision: 'APPROVED', reviewDecisionLabel: '已批准',
        reviewSubmitActionId: 'submit_pr_review_comments', reviewSubmitLabel: '审阅与审批', quoteActionId: 'quote_pr:204',
      },
      { state: 'open' },
      true,
    );
    expect(openHtml).toContain('data-slot="sdui-entity-review-decision"');
    expect(openHtml).toContain('已批准');
    expect(openHtml).toContain('data-sdui-sidebar-review-btn="true"');
    expect(openHtml).toContain('data-sdui-diff-review-btn="true"');

    // state: 'merged' 且 includeDiff = true 时，概览与变更双页均不渲染审批按钮
    const mergedHtml = renderDoc(
      { entityKind: 'pr', state: 'merged', reviewSubmitActionId: 'submit_pr_review_comments' },
      { state: 'merged' },
      true,
    );
    expect(mergedHtml).not.toContain('data-sdui-sidebar-review-btn="true"');
    expect(mergedHtml).not.toContain('data-sdui-diff-review-btn="true"');

    // 加载中空串 state 与 allowReview: false 同样不得误显审批按钮
    const loadingHtml = renderDoc(
      { entityKind: 'pr', state: '', reviewSubmitActionId: 'submit_pr_review_comments' },
      { allowReview: false },
      true,
    );
    expect(loadingHtml).not.toContain('data-sdui-sidebar-review-btn="true"');
    expect(loadingHtml).not.toContain('data-sdui-diff-review-btn="true"');

    // SDUI diff_viewer 1:1 对齐 GitDiffSheet：纯图标工具条、彩色状态徽标（removed->D / changed->M）、无冗余文字与 1px 分隔线
    const parityHtml = renderDoc(
      { entityKind: 'pr', state: 'open' },
      {
        state: 'open',
        mountId: 'm-1',
        allowInlineComment: true,
        files: [
          { path: 'src/mod.ts', status: 'changed', additions: 5, deletions: 2, unifiedDiff: '@@ -1,1 +1,1 @@\n-a\n+b' },
          { path: 'src/old.ts', status: 'removed', additions: 0, deletions: 12 },
        ],
      },
      true,
    );
    expect(parityHtml).toContain('data-slot="sdui-diff-utility-actions"');
    expect(parityHtml).toContain('data-slot="sdui-diff-find-btn"');
    expect(parityHtml).toContain('data-slot="sdui-diff-wrap-toggle"');
    expect(parityHtml).toContain('data-slot="sdui-diff-collapse-all-btn"');
    expect(parityHtml).toContain('data-slot="sdui-diff-mode-group"');
    expect(parityHtml).toContain('data-slot="sdui-diff-section-divider"');
    expect(parityHtml).toContain('data-git-status="M"');
    expect(parityHtml).toContain('data-git-status="D"');
    expect(parityHtml).toContain('data-sdui-add-comment="src/mod.ts"');
    expect(parityHtml).not.toContain('>批注<');
    expect(parityHtml).not.toContain('>全部折叠<');
    expect(parityHtml).not.toContain('>引用文件<');
    expect(parityHtml).not.toContain('>打开文件<');
  });

  it('审阅提交失败时不清空草稿且透传跨侧 startSide，仅在返回 true 后清空待发队列', async () => {
    const draftViewKey = buildPluginDraftViewKey({
      nodeKey: 'local', workspaceRoot: '/ws/repo',
      pluginId: 'verdor-github', viewId: 'pr-VerdorAI/VerdorDesktop#204:rail',
    });
    usePluginStore.getState().addReviewDraft(draftViewKey, {
      id: 'd-cross', path: 'src/app.ts', startLine: 18, startSide: 'deletions',
      line: 12, side: 'additions', body: '跨增删侧多行批注',
    });
    usePluginStore.getState().setReviewDraftSummary(draftViewKey, '请核对边界条件');

    const onAction = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const harness = mountHookHarness(hookBridge, SduiPrReviewPopover, {
      reviewSubmitActionId: 'submit_pr_review_comments', repo: 'VerdorAI/VerdorDesktop',
      targetNumber: 204, draftViewKey, onAction, trigger: <button type="button">审阅</button>,
    });

    const submitOnce = async () => {
      const form = findElement(harness.getTree(), (el) => el.type === 'form');
      expect(form).not.toBeNull();
      (form!.props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault: () => {} });
      await Promise.resolve();
      await Promise.resolve();
    };

    // 1. 失败时保留全部草稿与总结意见，且载荷完整透传跨侧 startSide
    await submitOnce();
    expect(onAction).toHaveBeenCalledTimes(1);
    const payload = JSON.parse((onAction.mock.calls[0]![0] as { payloadJson: string }).payloadJson);
    expect(payload.comments[0]).toMatchObject({
      path: 'src/app.ts', startLine: 18, startSide: 'LEFT', line: 12, side: 'RIGHT', body: '跨增删侧多行批注',
    });
    expect(usePluginStore.getState().reviewDraftsByView[draftViewKey]?.comments).toHaveLength(1);
    expect(usePluginStore.getState().reviewDraftsByView[draftViewKey]?.summary).toBe('请核对边界条件');

    // 2. 确认返回 true 后才清空草稿
    harness.rerender();
    await submitOnce();
    expect(onAction).toHaveBeenCalledTimes(2);
    expect(usePluginStore.getState().reviewDraftsByView[draftViewKey]).toBeUndefined();
    harness.unmount();
  });

  it('loadPluginView 刷新时保留 clientOnly 受控本地 Tab 与选中文件状态，不踢回默认概览页', async () => {
    const railDoc: PluginViewDocumentDto = {
      viewId: 'pr-VerdorAI/VerdorDesktop#204:rail', layoutHash: 'rail-h1', dataRev: 1,
      title: '', subtitle: '', stateJson: JSON.stringify({ detail_tab: 'overview' }), footerActions: [],
      root: makeNode({
        id: 'rail-root', kind: 'stack',
        children: [
          makeNode({ id: 'tab-seg', kind: 'segmented', stateKey: 'detail_tab', clientOnly: true }),
          makeNode({ id: 'file-tree', kind: 'file_tree', stateKey: 'active_file', clientOnly: true }),
        ],
      }),
    };
    const sheetDoc: PluginViewDocumentDto = {
      viewId: 'pr-VerdorAI/VerdorDesktop#204', layoutHash: 'sheet-h2', dataRev: 2,
      title: '#204', subtitle: '', stateJson: JSON.stringify({ detail_tab: 'overview', repo: 'VerdorAI/VerdorDesktop' }),
      footerActions: [],
      root: makeNode({
        id: 'sheet-root', kind: 'stack',
        children: [makeNode({ id: 'diff', kind: 'diff_viewer', stateKey: 'active_file' })],
      }),
    };

    const railKey = buildPluginViewCacheKey('local', '/ws/repo', 'verdor-github', railDoc.viewId, 'compact');
    const sheetKey = buildPluginViewCacheKey('local', '/ws/repo', 'verdor-github', sheetDoc.viewId, 'sheet');
    usePluginStore.setState({
      views: {
        [railKey]: {
          key: railKey, daemonId: 'local', nodeKey: 'local', workspaceScope: '/ws/repo',
          pluginId: 'verdor-github', viewId: railDoc.viewId, slot: 'compact',
          layoutHash: 'rail-h1', dataRev: 1, document: railDoc,
          state: { detail_tab: 'changes', active_file: 'src/a.ts' }, updatedAt: Date.now(),
        },
        [sheetKey]: {
          key: sheetKey, daemonId: 'local', nodeKey: 'local', workspaceScope: '/ws/repo',
          pluginId: 'verdor-github', viewId: sheetDoc.viewId, slot: 'sheet',
          layoutHash: 'sheet-h1', dataRev: 1, document: sheetDoc,
          state: { detail_tab: 'changes', active_file: 'src/a.ts', repo: 'VerdorAI/VerdorDesktop' },
          updatedAt: Date.now(),
        },
      },
    });

    setVerdorClientForTests({
      getPluginView: vi.fn(async () => ({
        notModified: false, layoutUnchanged: false, document: sheetDoc, patches: [],
      })),
    } as unknown as VerdorClient);

    const updated = await usePluginStore.getState().loadPluginView({
      pluginId: 'verdor-github', workspaceRoot: '/ws/repo', viewId: sheetDoc.viewId, slot: 'sheet', force: true,
    });

    expect(updated?.state.detail_tab).toBe('changes');
    expect(updated?.state.active_file).toBe('src/a.ts');
  });
});
