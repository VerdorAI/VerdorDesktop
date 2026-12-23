import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

import type { PluginInfoDto, PluginViewDocumentDto } from '@shared/types/index';
import { MotionFeatureBoundary } from '@/lib/motion';
import { SduiRenderer } from '@/features/plugins/sdui/SduiRenderer';
import { buildPluginViewCacheKey } from '@/features/plugins/sdui/viewCache';
import { RightPluginSlotPane } from '@/features/right-side/RightPluginSlotPane';
import { SheetExpandContext } from '@/features/right-side/sheetExpandPhase';
import { usePluginStore } from '@/stores/plugin.store';
import { normalizePluginSlot, useUiStore } from '@/stores/ui.store';

describe('SDUI 原语升级与 GitHub 右侧插件壳层体验回归', () => {
  afterEach(() => {
    usePluginStore.getState().reset();
  });

  it('SduiRenderer 渲染无原生 select 的仓库切换器、水平指标卡、PR/Issue 标签页与结构化条目列表', () => {
    const doc: PluginViewDocumentDto = {
      viewId: 'main',
      layoutHash: 'hash-1',
      dataRev: 1,
      title: '',
      subtitle: '',
      stateJson: '{}',
      root: {
        id: 'gh-root',
        kind: 'stack',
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
        propsJson: '',
        children: [
          {
            id: 'gh-repo-select',
            kind: 'select',
            label: '',
            text: '',
            tone: 'default',
            surface: 'base',
            visibleWhen: '',
            disabledWhen: '',
            stateKey: 'selectedRepo',
            actionId: 'select_repo',
            actionKind: 'call_plugin_action',
            actionPayloadJson: '',
            propsJson: JSON.stringify({
              options: [
                { value: 'VerdorAI/VerdorDaemon', label: 'VerdorAI/VerdorDaemon', description: '分支 master' },
                { value: 'VerdorAI/VerdorDesktop', label: 'VerdorAI/VerdorDesktop', description: '分支 master' },
              ],
            }),
            children: [],
          },
          {
            id: 'gh-meta-row',
            kind: 'stack',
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
            propsJson: '{"direction":"row"}',
            children: [
              {
                id: 'gh-token-badge',
                kind: 'badge',
                label: '',
                text: '已配置令牌',
                tone: 'primary',
                surface: 'base',
                visibleWhen: '',
                disabledWhen: '',
                stateKey: '',
                actionId: '',
                actionKind: '',
                actionPayloadJson: '',
                propsJson: '',
                children: [],
              },
            ],
          },
          {
            id: 'gh-stats-grid',
            kind: 'stack',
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
            propsJson: '{"direction":"grid"}',
            children: [
              {
                id: 'gh-stat-pr',
                kind: 'stat',
                label: '开放 PR',
                text: '2',
                tone: 'primary',
                surface: 'base',
                visibleWhen: '',
                disabledWhen: '',
                stateKey: '',
                actionId: 'switch_tab:pulls',
                actionKind: 'call_plugin_action',
                actionPayloadJson: '',
                propsJson: '',
                children: [],
              },
              {
                id: 'gh-stat-issue',
                kind: 'stat',
                label: '开放 Issue',
                text: '3',
                tone: 'amber',
                surface: 'base',
                visibleWhen: '',
                disabledWhen: '',
                stateKey: '',
                actionId: 'switch_tab:issues',
                actionKind: 'call_plugin_action',
                actionPayloadJson: '',
                propsJson: '',
                children: [],
              },
            ],
          },
          {
            id: 'gh-content-tabs',
            kind: 'tabs',
            label: '',
            text: '',
            tone: 'default',
            surface: 'base',
            visibleWhen: '',
            disabledWhen: '',
            stateKey: 'activeTab',
            actionId: '',
            actionKind: '',
            actionPayloadJson: '',
            propsJson: '',
            children: [
              {
                id: 'pulls',
                kind: 'stack',
                label: 'PR (2)',
                text: '',
                tone: 'default',
                surface: 'base',
                visibleWhen: '',
                disabledWhen: '',
                stateKey: '',
                actionId: '',
                actionKind: '',
                actionPayloadJson: '',
                propsJson: '',
                children: [
                  {
                    id: 'gh-pr-list',
                    kind: 'list',
                    label: '',
                    text: '',
                    tone: 'default',
                    surface: 'base',
                    visibleWhen: '',
                    disabledWhen: '',
                    stateKey: '',
                    actionId: 'open_item',
                    actionKind: 'call_plugin_action',
                    actionPayloadJson: '',
                    propsJson: JSON.stringify({
                      items: [
                        {
                          id: 'pr-251',
                          number: 251,
                          title: '内置插件多仓切换',
                          subtitle: 'feat/plugins → master · @xiaolfeng',
                          badge: '开放中',
                          badgeTone: 'primary',
                          labels: ['enhancement'],
                        },
                      ],
                    }),
                    children: [],
                  },
                ],
              },
              {
                id: 'issues',
                kind: 'stack',
                label: 'Issue (3)',
                text: '',
                tone: 'default',
                surface: 'base',
                visibleWhen: '',
                disabledWhen: '',
                stateKey: '',
                actionId: '',
                actionKind: '',
                actionPayloadJson: '',
                propsJson: '',
                children: [],
              },
            ],
          },
        ],
      },
      footerActions: [],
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
      pluginId: 'verdor-github',
      register: true,
      title: 'GitHub',
      description: 'GitHub 扩展',
      sheet: { enabled: true, policy: 'sheet-on-select', defaultWidthRatio: 0.7 },
    });
    const sheetKey = buildPluginViewCacheKey('verdor-github', 'pr-251', 'sheet');
    const mockPlugin: PluginInfoDto = {
      pluginId: 'verdor-github',
      displayName: 'GitHub',
      version: '0.1.0',
      description: '',
      source: 'builtin',
      runtimeKind: 'builtin',
      state: 'ready',
      trusted: true,
      enabled: true,
      abilitiesProvides: ['ui.right_side@v1', 'ui.sdui@v1'],
      abilitiesUses: [],
      permissions: [],
      grantedPermissions: [],
      grantRevision: 1,
      pendingSensitivePermissions: [],
      requiresPermissionReview: false,
      manifestHash: 'h',
      workspaceRoot: '',
      lastError: '',
      slashCommands: [],
      supportsMention: false,
      supportsCommitMessage: false,
      rightSide: {
        register: true,
        title: 'GitHub',
        icon: 'GitPullRequest',
        uiMode: 'declarative',
        entry: '',
        sheetEnabled: true,
        sheetPolicy: 'sheet-on-select',
        defaultWidthRatio: 0.7,
        mobileFallback: 'declarative',
        tuiFallback: 'declarative',
      },
      tools: [],
      links: [],
    };
    usePluginStore.setState({
      plugins: [mockPlugin],
      views: {
        [sheetKey]: {
          key: sheetKey,
          pluginId: 'verdor-github',
          viewId: 'pr-251',
          slot: 'sheet',
          layoutHash: 'lh',
          dataRev: 2,
          document: {
            viewId: 'pr-251',
            layoutHash: 'lh',
            dataRev: 2,
            title: '#251 内置插件体系',
            subtitle: 'VerdorAI/VerdorDaemon · feat/plugins → master',
            stateJson: '{}',
            root: null,
            footerActions: [],
          },
          state: {},
          updatedAt: Date.now(),
        },
      },
    });

    const pane = {
      ...useUiStore.getState().panes[0],
      sheetOpen: true,
      selectedItemPath: 'pr-251',
    };

    const html = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <SheetExpandContext.Provider value={{ phase: 'ready', contentReady: true, isExpanding: false }}>
          <RightPluginSlotPane
            paneIdx={0}
            pane={pane}
            slot={slot}
            isMobileViewport={false}
            inlineDetail
          />
        </SheetExpandContext.Provider>
      </MotionFeatureBoundary>,
    );

    expect(html).toContain('#251 内置插件体系');
    expect(html).not.toContain('verdor-github/overview');
    expect(html).not.toContain('刷新详情视图');
    expect(html).not.toContain('border-dashed');
  });
});
