// @vitest-environment node
/**
 * 单文件超大 Diff 默认不渲染/不截断 + 人工点击主动加载回归单测（严守 spec/0003 单文件 <= 400 行）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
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

import {
  SduiHostContext,
  type SduiHostContextValue,
} from '@/features/plugins/sdui/primitives/context';
import { SduiDiffFileSection } from '@/features/plugins/sdui/primitives/SduiDiffFileSection';
import { SduiDiffViewerNode } from '@/features/plugins/sdui/primitives/SduiDiffViewerNode';
import { sharedPluginDataSliceCache } from '@/features/plugins/sdui/viewCache';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform';

function makeHostCtx(): SduiHostContextValue {
  return {
    pluginId: 'verdor-github',
    workspaceRoot: '/tmp/ws',
    sessionId: 'sess-diff-1',
    viewId: 'pr-VerdorAI/VerdorDaemon#971',
    slot: 'sheet',
    paneIdx: 0,
    edgeChrome: true,
    isSlotVisible: true,
  };
}

afterEach(() => {
  hookBridge.current = null;
  sharedPluginDataSliceCache.clear();
  resetVerdorClientForTests();
});

describe('SduiDiffFileSection 大文件差异延迟占位与人工点击加载', () => {
  it('deferredLargeDiff=true 时默认展示占位卡且零截断条、零自动拉取，点击按钮后主动加载完整差异', async () => {
    const queryMock = vi.fn().mockResolvedValue({
      notModified: false,
      etag: 'etag-big-diff',
      staleAfterMs: 30_000,
      payloadJson: JSON.stringify({
        path: 'designs/big.md',
        unifiedDiff: 'diff --git a/designs/big.md b/designs/big.md\n@@ -0,0 +1,2 @@\n+hello\n+world\n',
        truncated: false,
        maxDiffBytes: 2 * 1024 * 1024,
      }),
    });
    setVerdorClientForTests({ queryPluginData: queryMock } as unknown as VerdorClient);

    // 1. 静态渲染验证：deferredLargeDiff=true 展示占位与「加载差异」按钮，不显示截断警告。
    const node: PluginViewNodeDto = {
      id: 'pr-diff-viewer',
      kind: 'diff_viewer',
      propsJson: JSON.stringify({
        files: [
          {
            path: 'designs/big.md',
            status: 'A',
            additions: 1200,
            deletions: 0,
            deferredLargeDiff: true,
            patchBytes: 380 * 1024,
            patchDataKey: 'pr:VerdorAI/VerdorDaemon#971:diff:designs/big.md',
          },
        ],
      }),
      children: [],
    };
    const html = renderToStaticMarkup(
      <SduiHostContext.Provider value={makeHostCtx()}>
        <SduiDiffViewerNode
          node={node}
          props={JSON.parse(node.propsJson!)}
          state={{}}
          onStateChange={vi.fn()}
          onAction={vi.fn()}
        />
      </SduiHostContext.Provider>,
    );
    expect(html).toContain('data-slot="sdui-diff-large-deferred"');
    expect(html).toContain('data-sdui-load-large-diff="designs/big.md"');
    expect(html).toContain('380 KiB');
    expect(html).not.toContain('data-slot="sdui-diff-truncated-notice"');

    // 2. 挂载 SduiDiffFileBody：未点击前零自动拉取；点击后主动触发 queryPluginData 拉取完整补丁。
    const sectionHarness = mountHookHarness(hookBridge, SduiDiffFileSection, {
      file: {
        path: 'designs/big.md',
        status: 'A',
        additions: 1200,
        deletions: 0,
        deferredLargeDiff: true,
        patchBytes: 380 * 1024,
        patchDataKey: 'pr:VerdorAI/VerdorDaemon#971:diff:designs/big.md',
        comments: [],
      },
      mode: 'unified',
      collapsed: false,
      mountedInWindow: true,
      cachedBodyHeight: 240,
      pluginId: 'verdor-github',
      daemonKey: 'local',
      workspaceRoot: '/tmp/ws',
      sessionId: 'sess-diff-1',
      mountId: '',
      allowInlineComment: false,
      fileDrafts: [],
      composing: null,
      onAttachSection: vi.fn(),
      onMeasureBodyHeight: vi.fn(),
      onToggleCollapse: vi.fn(),
      onStartCompose: vi.fn(),
      onAddDraft: vi.fn(),
      onRemoveDraft: vi.fn(),
      onCancelCompose: vi.fn(),
      onAction: vi.fn(),
    });

    const bodyEl = findElement(
      sectionHarness.getTree(),
      (el) =>
        typeof el.type === 'object' &&
        el.type !== null &&
        typeof (el.type as { type?: unknown }).type === 'function' &&
        'sectionElRef' in (el.props ?? {}),
    );
    expect(bodyEl).toBeTruthy();

    const bodyHarness = mountHookHarness(
      hookBridge,
      bodyEl!.type as React.ComponentType<Record<string, unknown>>,
      bodyEl!.props,
    );
    expect(queryMock).not.toHaveBeenCalled();

    const loadBtn = findElement(
      bodyHarness.getTree(),
      (el) => (el.props as Record<string, unknown>)['data-sdui-load-large-diff'] === 'designs/big.md',
    );
    expect(loadBtn).toBeTruthy();
    (loadBtn!.props as { onClick: () => void }).onClick();
    bodyHarness.rerender();

    await Promise.resolve();
    await Promise.resolve();

    expect(queryMock).toHaveBeenCalledTimes(1);
    expect(queryMock).toHaveBeenCalledWith(
      expect.objectContaining({
        pluginId: 'verdor-github',
        dataKey: 'pr:VerdorAI/VerdorDaemon#971:diff:designs/big.md',
      }),
    );

    bodyHarness.unmount();
    sectionHarness.unmount();
  });

  it('全删文件（D / removed）与纯新增超 1,000 行默认走 diffDisplayPolicy 门控不自动拉取，点击后按需加载', async () => {
    const queryMock = vi.fn().mockResolvedValue({
      notModified: false,
      etag: 'etag-del-diff',
      staleAfterMs: 30_000,
      payloadJson: JSON.stringify({
        path: 'legacy/old.ts',
        unifiedDiff: 'diff --git a/legacy/old.ts b/legacy/old.ts\n@@ -1,2 +0,0 @@\n-old1\n-old2\n',
      }),
    });
    setVerdorClientForTests({ queryPluginData: queryMock } as unknown as VerdorClient);

    const node: PluginViewNodeDto = {
      id: 'pr-diff-viewer',
      kind: 'diff_viewer',
      propsJson: JSON.stringify({
        files: [
          {
            path: 'legacy/old.ts',
            status: 'removed',
            additions: 0,
            deletions: 88,
            patchDataKey: 'pr:demo#1:diff:legacy/old.ts',
          },
          {
            path: 'generated/huge.ts',
            status: 'added',
            additions: 1205,
            deletions: 0,
            patchDataKey: 'pr:demo#1:diff:generated/huge.ts',
          },
        ],
      }),
      children: [],
    };
    const html = renderToStaticMarkup(
      <SduiHostContext.Provider value={makeHostCtx()}>
        <SduiDiffViewerNode
          node={node}
          props={JSON.parse(node.propsJson!)}
          state={{}}
          onStateChange={vi.fn()}
          onAction={vi.fn()}
        />
      </SduiHostContext.Provider>,
    );
    expect(html).toContain('data-slot="sdui-diff-policy-gate"');
    expect(html).toContain('data-gate-kind="deleted"');
    expect(html).toContain('data-gate-kind="large-added"');
    expect(html).toContain('data-sdui-load-large-diff="legacy/old.ts"');
    expect(html).toContain('data-sdui-load-large-diff="generated/huge.ts"');

    // 挂载全删文件段：点击加载前零请求，点击后按需拉取补丁
    const sectionHarness = mountHookHarness(hookBridge, SduiDiffFileSection, {
      file: {
        path: 'legacy/old.ts',
        status: 'removed',
        additions: 0,
        deletions: 88,
        patchDataKey: 'pr:demo#1:diff:legacy/old.ts',
        comments: [],
      },
      mode: 'split',
      collapsed: false,
      mountedInWindow: true,
      cachedBodyHeight: 240,
      pluginId: 'verdor-github',
      daemonKey: 'local',
      workspaceRoot: '/tmp/ws',
      sessionId: 'sess-diff-1',
      mountId: '',
      allowInlineComment: false,
      fileDrafts: [],
      composing: null,
      onAttachSection: vi.fn(),
      onMeasureBodyHeight: vi.fn(),
      onToggleCollapse: vi.fn(),
      onStartCompose: vi.fn(),
      onAddDraft: vi.fn(),
      onRemoveDraft: vi.fn(),
      onCancelCompose: vi.fn(),
      onAction: vi.fn(),
    });
    const bodyEl = findElement(
      sectionHarness.getTree(),
      (el) =>
        typeof el.type === 'object' &&
        el.type !== null &&
        typeof (el.type as { type?: unknown }).type === 'function' &&
        'sectionElRef' in (el.props ?? {}),
    );
    const bodyHarness = mountHookHarness(
      hookBridge,
      bodyEl!.type as React.ComponentType<Record<string, unknown>>,
      bodyEl!.props,
    );
    expect(queryMock).not.toHaveBeenCalled();

    const loadBtn = findElement(
      bodyHarness.getTree(),
      (el) => (el.props as Record<string, unknown>)['data-sdui-load-large-diff'] === 'legacy/old.ts',
    );
    expect(loadBtn).toBeTruthy();
    (loadBtn!.props as { onClick: () => void }).onClick();
    bodyHarness.rerender();
    await Promise.resolve();
    await Promise.resolve();

    expect(queryMock).toHaveBeenCalledTimes(1);
    expect(queryMock).toHaveBeenCalledWith(
      expect.objectContaining({ dataKey: 'pr:demo#1:diff:legacy/old.ts' }),
    );
    bodyHarness.unmount();
    sectionHarness.unmount();
  });

  it('SduiDiffFileSection 将待发草稿区间以 CM6 annotatedRanges 透传，且无废弃 annotationCSS 与外层滚动截断', () => {
    const sectionHarness = mountHookHarness(hookBridge, SduiDiffFileSection, {
      file: {
        path: 'src/demo.ts',
        status: 'M',
        additions: 2,
        deletions: 1,
        unifiedDiff: '@@ -1,2 +1,3 @@\n const a = 1;\n-const b = 2;\n+const b = 3;\n+const c = 4;\n',
        comments: [],
      },
      mode: 'split',
      collapsed: false,
      mountedInWindow: true,
      cachedBodyHeight: 240,
      pluginId: 'verdor-github',
      daemonKey: 'local',
      workspaceRoot: '/tmp/ws',
      sessionId: 'sess-diff-1',
      mountId: '',
      allowInlineComment: true,
      fileDrafts: [
        { id: 'd1', path: 'src/demo.ts', startLine: 2, line: 3, side: 'additions', startSide: 'additions', body: '检查边界' },
      ],
      composing: null,
      onAttachSection: vi.fn(),
      onMeasureBodyHeight: vi.fn(),
      onToggleCollapse: vi.fn(),
      onStartCompose: vi.fn(),
      onAddDraft: vi.fn(),
      onRemoveDraft: vi.fn(),
      onCancelCompose: vi.fn(),
      onAction: vi.fn(),
    });
    const bodyEl = findElement(
      sectionHarness.getTree(),
      (el) =>
        typeof el.type === 'object' &&
        el.type !== null &&
        typeof (el.type as { type?: unknown }).type === 'function' &&
        'sectionElRef' in (el.props ?? {}),
    );
    const bodyHarness = mountHookHarness(
      hookBridge,
      bodyEl!.type as React.ComponentType<Record<string, unknown>>,
      bodyEl!.props,
    );
    const diffViewerEl = findElement(
      bodyHarness.getTree(),
      (el) => (el.props as Record<string, unknown>)?.filePath === 'src/demo.ts' && 'diff' in (el.props ?? {}),
    );
    expect(diffViewerEl).toBeTruthy();
    const dvProps = diffViewerEl!.props as Record<string, unknown>;
    expect(dvProps.annotatedRanges).toEqual([
      { start: 2, end: 3, side: 'additions', endSide: 'additions' },
    ]);
    expect(dvProps.annotationCSS).toBeUndefined();
    expect(dvProps.maxHeight).toBeUndefined();

    bodyHarness.unmount();
    sectionHarness.unmount();
  });
});
