// @vitest-environment node
/**
 * `plan/0087` Stage 4.3（Part 1B）：四大代码审阅原语（`file_tree` / `diff_viewer` / `git_graph` / `file_preview`）
 * 与六大幽篁无框原语（`toolbar` / `segmented` / `compact_list` / `check_list` / `comment_thread` / `device_auth_card`）单元测试。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginViewNodeDto } from '@shared/types/index';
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

import { SduiHostContext } from '@/features/plugins/sdui/primitives/context';
import { SduiCompactListNode } from '@/features/plugins/sdui/primitives/SduiCompactListNode';
import { SduiDeviceAuthCardNode } from '@/features/plugins/sdui/primitives/SduiDeviceAuthCardNode';
import { SduiPendingReviewDock } from '@/features/plugins/sdui/primitives/SduiDiffReviewParts';
import { SduiGitGraphNode } from '@/features/plugins/sdui/primitives/SduiGitGraphNode';
import { SduiNode } from '@/features/plugins/sdui/SduiNode';
import { parseSduiProps } from '@/features/plugins/sdui/sduiStyles';
import { sharedPluginDataSliceCache } from '@/features/plugins/sdui/viewCache';
import { MotionFeatureBoundary } from '@/lib/motion';
import { usePluginStore } from '@/stores/plugin.store';

describe('Stage 2B.3 & 2B.4 · 10 项开放 SDUI 代码审阅与无框原语', () => {
  beforeEach(() => {
    hookBridge.current = null;
    sharedPluginDataSliceCache.clear();
    usePluginStore.getState().reset();
  });

  afterEach(() => {
    hookBridge.current = null;
    vi.restoreAllMocks();
  });

  it('四大代码审阅原语：file_tree 单目录折叠、diff_viewer 降级/批注/跳转、git_graph 0ms 钻取与 file_preview', () => {
    const onStateChange = vi.fn();
    const onAction = vi.fn();

    const treeHtml = renderToStaticMarkup(
      <SduiNode
        node={{
          id: 'pr-files',
          kind: 'file_tree',
          stateKey: 'active_file',
          clientOnly: true,
          propsJson: JSON.stringify({
            files: [
              { path: 'plugins/github/client.go', status: 'M', additions: 42, deletions: 8, commentCount: 2 },
            ],
          }),
          children: [],
        }}
        state={{ active_file: 'plugins/github/client.go' }}
        onStateChange={onStateChange}
        onAction={onAction}
      />,
    );
    expect(treeHtml).toContain('plugins/github');
    expect(treeHtml).toContain('client.go');
    expect(treeHtml).toContain('+42');
    expect(treeHtml).toContain('-8');
    expect(treeHtml).toContain('data-slot="sdui-file-tree-spine"');

    const diffHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <SduiNode
          node={{
            id: 'pr-diff',
            kind: 'diff_viewer',
            propsJson: JSON.stringify({
              mountId: 'm-daemon',
              allowInlineComment: true,
              files: [
                { path: 'assets/logo.png', status: 'A', isBinary: true },
                {
                  path: 'plugins/github/big.go',
                  status: 'M',
                  additions: 10,
                  deletions: 2,
                  truncated: true,
                  unifiedDiff: '@@ -1,1 +1,1 @@\n-old\n+new',
                  comments: [{ id: 'c1', line: 1, author: 'xiaolfeng', body: '请核对边界' }],
                },
              ],
            }),
            children: [],
          }}
          state={{}}
          onStateChange={onStateChange}
          onAction={onAction}
        />
      </MotionFeatureBoundary>,
    );
    expect(diffHtml).toContain('data-slot="sdui-diff-toolbar"');
    expect(diffHtml).toContain('data-slot="sdui-diff-binary-notice"');
    expect(diffHtml).toContain('data-slot="sdui-diff-truncated-notice"');
    expect(diffHtml).toContain('data-sdui-open-file="plugins/github/big.go"');

    const dockHtml = renderToStaticMarkup(
      <SduiPendingReviewDock
        drafts={[{ id: 'd1', path: 'client.go', line: 18, body: '避免空指针' }]}
        reviewSubmitActionId="submit_review"
        onClearDrafts={() => {}}
        onAction={onAction}
      />,
    );
    expect(dockHtml).toContain('data-slot="sdui-pending-review-dock"');
    expect(dockHtml).toContain('data-sdui-review-submit-btn="true"');

    const graphNode: PluginViewNodeDto = {
      id: 'pr-commits',
      kind: 'git_graph',
      propsJson: JSON.stringify({
        mode: 'mirrored',
        openViewIdPrefix: 'commit-VerdorAI/VerdorDaemon@',
        commits: [
          {
            hash: '951e094abcdef',
            shortHash: '951e094',
            parentHashes: ['1111111abcdef'],
            subject: 'feat: open plugin rside v2',
            authorName: 'xiaolfeng',
            isHead: true,
          },
        ],
      }),
      children: [],
    };
    const graphHarness = mountHookHarness(hookBridge, SduiGitGraphNode, {
      node: graphNode,
      props: parseSduiProps(graphNode.propsJson),
      state: {},
      onStateChange,
      onAction,
    });
    const drillBtn = findElement(
      graphHarness.getTree(),
      (el) => el.props?.['data-sdui-commit-drill'] === '951e094abcdef',
    );
    expect(drillBtn).not.toBeNull();
    (drillBtn!.props.onClick as (e: { stopPropagation: () => void }) => void)({
      stopPropagation: () => {},
    });
    expect(onAction).toHaveBeenCalledWith(
      expect.objectContaining({
        actionKind: 'open_sheet',
        payloadJson: expect.stringContaining('"viewId":"commit-VerdorAI/VerdorDaemon@951e094"'),
      }),
    );

    const previewHtml = renderToStaticMarkup(
      <SduiNode
        node={{
          id: 'fp-1',
          kind: 'file_preview',
          propsJson: JSON.stringify({ path: 'README.md', content: 'hello', truncated: true }),
          children: [],
        }}
        state={{}}
        onStateChange={onStateChange}
        onAction={onAction}
      />,
    );
    expect(previewHtml).toContain('data-slot="sdui-file-preview-truncated"');
  });

  it('六大幽篁无框原语：compact_list 0ms 本地筛选与乐观 Sheet、check_list 排序、comment_thread 与 device_auth_card', () => {
    const onStateChange = vi.fn();
    const onAction = vi.fn();

    const listNode: PluginViewNodeDto = {
      id: 'pr-list',
      kind: 'compact_list',
      clientOnly: true,
      propsJson: JSON.stringify({
        filterStateKey: 'search_query',
        secondaryFilterKey: 'state_filter',
        localFilterFields: ['title', 'number', 'author'],
        items: [
          {
            id: 'pr-251',
            number: 251,
            title: '开放插件 RSide v2',
            author: 'xiaolfeng',
            state: 'open',
            icon: 'pr-open',
            additions: 120,
            deletions: 15,
            optimisticSheet: {
              viewId: 'pr-251',
              title: '#251 开放插件 RSide v2',
              subtitle: 'feat/v2 → main',
            },
          },
          {
            id: 'pr-240',
            number: 240,
            title: '历史归档清理',
            author: 'bot',
            state: 'closed',
            icon: 'pr-closed',
          },
        ],
      }),
      children: [],
    };

    const filteredHtml = renderToStaticMarkup(
      <SduiHostContext.Provider
        value={{
          pluginId: 'code-host',
          workspaceRoot: '/ws/repo',
          sessionId: 's1',
          viewId: 'main',
          slot: 'compact',
          paneIdx: 0,
          edgeChrome: true,
        }}
      >
        <SduiNode
          node={listNode}
          state={{ search_query: '251', state_filter: 'open' }}
          onStateChange={onStateChange}
          onAction={onAction}
        />
      </SduiHostContext.Provider>,
    );
    expect(filteredHtml).toContain('开放插件 RSide v2');
    expect(filteredHtml).not.toContain('历史归档清理');

    // 直接挂载 SduiCompactListNode 验证点击带 optimisticSheet 的行 0ms 触发 open_sheet
    const listHarness = mountHookHarness(hookBridge, SduiCompactListNode, {
      node: listNode,
      props: parseSduiProps(listNode.propsJson),
      state: { search_query: '', state_filter: 'open' },
      onStateChange,
      onAction,
    });
    const prRow = findElement(
      listHarness.getTree(),
      (el) => el.props?.['data-sdui-compact-item'] === 'pr-251',
    );
    expect(prRow).not.toBeNull();
    (prRow!.props.onClick as () => void)();
    expect(onAction).toHaveBeenCalledWith(
      expect.objectContaining({
        actionKind: 'open_sheet',
        payloadJson: expect.stringContaining('"viewId":"pr-251"'),
      }),
    );

    // check_list 按 fail → pending → pass 自动排序
    const checkHtml = renderToStaticMarkup(
      <SduiNode
        node={{
          id: 'checks',
          kind: 'check_list',
          propsJson: JSON.stringify({
            checks: [
              { id: 'c-pass', name: 'Unit Tests', conclusion: 'success', duration: '18s' },
              { id: 'c-fail', name: 'Lint SOP', conclusion: 'failure', duration: '4s' },
              { id: 'c-pend', name: 'Build Binary', status: 'in_progress' },
            ],
          }),
          children: [],
        }}
        state={{}}
        onStateChange={onStateChange}
        onAction={onAction}
      />,
    );
    expect(checkHtml.indexOf('Lint SOP')).toBeLessThan(checkHtml.indexOf('Build Binary'));
    expect(checkHtml.indexOf('Build Binary')).toBeLessThan(checkHtml.indexOf('Unit Tests'));

    // toolbar + segmented + comment_thread + device_auth_card
    const authNode: PluginViewNodeDto = {
      id: 'auth-1',
      kind: 'device_auth_card',
      label: '连接代码托管账号',
      propsJson: JSON.stringify({
        status: 'pending',
        userCode: 'WDJB-MJHT',
        verificationUri: 'https://example.com/login/device',
        expiresInSec: 600,
        savePatActionId: 'auth_save_pat',
      }),
      children: [],
    };
    const authHtml = renderToStaticMarkup(
      <div>
        <SduiNode
          node={{ id: 'tb', kind: 'toolbar', text: '顶栏', children: [] }}
          state={{}}
          onStateChange={onStateChange}
          onAction={onAction}
        />
        <SduiNode
          node={{
            id: 'seg',
            kind: 'segmented',
            stateKey: 'tab',
            clientOnly: true,
            propsJson: JSON.stringify({ options: [{ value: 'pr', label: '合并请求', count: 3 }] }),
            children: [],
          }}
          state={{ tab: 'pr' }}
          onStateChange={onStateChange}
          onAction={onAction}
        />
        <SduiNode
          node={{
            id: 'th',
            kind: 'comment_thread',
            propsJson: JSON.stringify({
              bodyTitle: '总体方案',
              bodyMarkdown: '无气泡正文',
              replyActionId: 'reply_pr',
            }),
            children: [],
          }}
          state={{}}
          onStateChange={onStateChange}
          onAction={onAction}
        />
        <SduiNode node={authNode} state={{}} onStateChange={onStateChange} onAction={onAction} />
      </div>,
    );
    expect(authHtml).toContain('data-sdui-kind="toolbar"');
    expect(authHtml).toContain('data-sdui-kind="segmented"');
    expect(authHtml).toContain('data-slot="sdui-thread-reply-bar"');
    expect(authHtml).toContain('WDJB-MJHT');

    const authHarness = mountHookHarness(hookBridge, SduiDeviceAuthCardNode, {
      node: authNode,
      props: parseSduiProps(authNode.propsJson),
      state: {},
      onStateChange,
      onAction,
    });
    const copyOpenBtn = findElement(
      authHarness.getTree(),
      (el) => el.props?.['data-sdui-device-copy-open'] === 'true',
    );
    expect(copyOpenBtn).not.toBeNull();
    (copyOpenBtn!.props.onClick as () => void)();
    expect(onAction).toHaveBeenCalledWith(
      expect.objectContaining({
        actionKind: 'open_link',
        payloadJson: JSON.stringify({ url: 'https://example.com/login/device' }),
      }),
    );
  });
});
