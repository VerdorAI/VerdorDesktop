// @vitest-environment node
/**
 * PR 顶部三栏就绪摘要条（Checks / Comments / Approvals）与 SduiCommentThreadNode 联动单元测试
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
import {
  normalizePrChecksSummary,
  normalizePrReadinessLifecycle,
  SduiPrReadinessBar,
} from '@/features/plugins/sdui/primitives/SduiPrReadinessBar';
import { SduiPrReadinessDetailPanel } from '@/features/plugins/sdui/primitives/SduiPrReadinessPanels';

function makeNode(id: string): PluginViewNodeDto {
  return {
    id,
    kind: 'comment_thread',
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
  };
}

function withHostContext<T>(fn: () => T): T {
  const hostCtx = sduiContext.SduiHostContext as unknown as {
    _currentValue: sduiContext.SduiHostContextValue;
  };
  const prev = hostCtx._currentValue;
  hostCtx._currentValue = {
    pluginId: 'verdor-github',
    workspaceRoot: '/ws',
    sessionId: 'sess-1',
    viewId: 'pr-VerdorAI/VerdorDesktop#42',
    slot: 'sheet',
    paneIdx: 0,
    edgeChrome: true,
    isSlotVisible: true,
  };
  try {
    return fn();
  } finally {
    hostCtx._currentValue = prev;
  }
}

describe('SduiPrReadinessBar (Checks / Comments / Approvals)', () => {
  beforeEach(async () => {
    await changeRendererLanguage('zh-CN');
  });

  afterEach(() => {
    hookBridge.current = null;
  });

  it('renders passed checks, hatched empty comments, and required approvals in zh-CN & en-US', async () => {
    const lc = normalizePrReadinessLifecycle({
      checkRollupState: 'SUCCESS',
      checksTotalCount: 4,
      checksPassedCount: 4,
      checksFailedCount: 0,
      checksPendingCount: 0,
      totalThreadCount: 0,
      unresolvedThreadCount: 0,
      requiredApprovals: 1,
    });

    const renderBar = () =>
      renderToStaticMarkup(
        React.createElement(
          I18nextProvider,
          { i18n: rendererI18n },
          React.createElement(SduiPrReadinessBar, {
            lifecycle: lc,
            reviewDecision: 'REVIEW_REQUIRED',
            reviewsSummary: {
              decision: 'REVIEW_REQUIRED',
              approvedCount: 0,
              changesRequestedCount: 0,
              pendingCount: 1,
              reviewers: [{ login: 'bob', state: 'pending' }],
            },
            onOpenChecks: () => {},
            onOpenComments: () => {},
            onOpenApprovals: () => {},
          }),
        ),
      );

    const zhHtml = renderBar();
    expect(zhHtml).toContain('data-slot="sdui-pr-readiness-bar"');
    expect(zhHtml).toContain('4/4 通过');
    expect(zhHtml).toContain('data-slot="sdui-pr-readiness-checks-bar" data-bar-mode="segments"');
    expect(zhHtml).toContain('data-slot="sdui-pr-readiness-comments-bar" data-bar-mode="hatched"');
    expect(zhHtml).toContain('还差 1 位');
    expect(zhHtml).toContain('data-slot="sdui-pr-readiness-approvals-bar" data-bar-mode="solid-muted"');

    await changeRendererLanguage('en-US');
    const enHtml = renderBar();
    expect(enHtml).toContain('4/4 passed');
    expect(enHtml).toContain('1 still required');
    expect(enHtml).not.toContain('sdui.readiness.');
  });

  it('renders failed checks, unresolved review threads, and changes-requested approvals with semantic segments', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        I18nextProvider,
        { i18n: rendererI18n },
        React.createElement(SduiPrReadinessBar, {
          lifecycle: normalizePrReadinessLifecycle({
            checkRollupState: 'FAILURE',
            checksTotalCount: 4,
            checksPassedCount: 2,
            checksFailedCount: 1,
            checksPendingCount: 1,
            totalThreadCount: 3,
            resolvedThreadCount: 1,
            unresolvedThreadCount: 2,
            requiredApprovals: 2,
          }),
          reviewDecision: 'CHANGES_REQUESTED',
          reviewsSummary: {
            decision: 'CHANGES_REQUESTED',
            approvedCount: 0,
            changesRequestedCount: 1,
            pendingCount: 0,
            reviewers: [{ login: 'alice', state: 'changes_requested' }],
          },
        }),
      ),
    );
    expect(html).toContain('1 项失败');
    expect(html).toContain('data-segment-tone="done"');
    expect(html).toContain('data-segment-tone="danger"');
    expect(html).toContain('data-segment-tone="amber"');
    expect(html).toContain('2 条待解决');
    expect(html).toContain('1 位请求修改');
  });

  it('mounts inside SduiCommentThreadNode for PR only (hidden for Issue) and switches tabs on click', () => {
    const onStateChange = vi.fn();
    const prProps: Record<string, unknown> = {
      entityKind: 'pr',
      repo: 'VerdorAI/VerdorDesktop',
      number: 42,
      state: 'open',
      title: 'feat: readiness bar',
      bodyAuthor: 'zhiyue',
      bodyMarkdown: 'Why we need this',
      diffTabStateKey: 'detail_tab',
      diffTabValue: 'changes',
      checksTabValue: 'checks',
      reviewDecision: 'REVIEW_REQUIRED',
      lifecycle: {
        checksTotalCount: 2,
        checksPassedCount: 2,
        totalThreadCount: 1,
        unresolvedThreadCount: 1,
        requiredApprovals: 1,
      },
    };

    const prHarness = withHostContext(() =>
      mountHookHarness(hookBridge, SduiCommentThreadNode, {
        node: makeNode('pr-thread'),
        props: prProps,
        state: {},
        onStateChange,
        onAction: () => true,
      }),
    );
    const readinessEl = findElement(prHarness.getTree(), (el) => el.type === SduiPrReadinessBar);
    expect(readinessEl).toBeTruthy();

    // 点击 Checks 切至 checks 标签页；点击 Comments（含未解决对话且正文无锚点）切至 changes 标签页
    (readinessEl?.props.onOpenChecks as (() => void) | undefined)?.();
    (readinessEl?.props.onOpenComments as (() => void) | undefined)?.();
    (readinessEl?.props.onOpenApprovals as (() => void) | undefined)?.();
    prHarness.unmount();

    expect(onStateChange).toHaveBeenNthCalledWith(1, 'detail_tab', 'checks');
    expect(onStateChange).toHaveBeenNthCalledWith(2, 'detail_tab', 'changes');
    expect(onStateChange).toHaveBeenNthCalledWith(3, 'detail_tab', 'changes');

    // Issue 不展示 PR 三栏就绪条
    const issueHtml = withHostContext(() =>
      renderToStaticMarkup(
        React.createElement(
          I18nextProvider,
          { i18n: rendererI18n },
          React.createElement(SduiCommentThreadNode, {
            node: makeNode('issue-thread'),
            props: { ...prProps, entityKind: 'issue' },
            state: {},
            onStateChange: () => {},
            onAction: () => true,
          }),
        ),
      ),
    );
    expect(issueHtml).not.toContain('data-slot="sdui-pr-readiness-bar"');
  });

  it('renders live status banner, hover floating card (>), and click-to-pin inline panel (v)', () => {
    vi.useFakeTimers();
    try {
      const InnerReadinessBar = (
        SduiPrReadinessBar as unknown as { type: React.FC<React.ComponentProps<typeof SduiPrReadinessBar>> }
      ).type;
      const checks = normalizePrChecksSummary([
        { name: 'acceptance / notify', bucket: 'skipped' },
        { name: 'acceptance / contracts', bucket: 'pass', duration: '2m' },
      ]);
      const harness = mountHookHarness(hookBridge, InnerReadinessBar, {
        entityState: 'open',
        lifecycle: normalizePrReadinessLifecycle({
          checksTotalCount: 2,
          checksPassedCount: 1,
          checksSkippedCount: 1,
          requiredApprovals: 1,
        }),
        checksSummary: checks,
        reviewDecision: 'REVIEW_REQUIRED',
        reviewsSummary: {
          decision: 'REVIEW_REQUIRED',
          approvedCount: 0,
          changesRequestedCount: 0,
          pendingCount: 1,
          reviewers: [{ login: 'bob', state: 'pending', isCodeOwner: true }],
        },
        onOpenChecks: vi.fn(),
        onOpenComments: vi.fn(),
        onOpenApprovals: vi.fn(),
      });

      // 1. 顶部实时状态横幅为「需要审阅批准」且 Checks 进度条含 passed + skipped 灰段
      const section = findElement(harness.getTree(), (e) => e.props['data-slot'] === 'sdui-pr-readiness-bar');
      expect(section?.props['data-sdui-readiness-status']).toBe('approval_required');
      const checksBarEl = findElement(harness.getTree(), (e) => e.props.cellKey === 'checks');
      expect(checksBarEl?.props.model).toMatchObject({
        mode: 'segments',
        segments: [
          expect.objectContaining({ key: 'passed', tone: 'done' }),
          expect.objectContaining({ key: 'skipped', tone: 'muted' }),
        ],
      });
      expect(findElement(harness.getTree(), (e) => e.type === SduiPrReadinessDetailPanel)).toBeNull();

      // 2. 悬停 Checks：自动弹出 floating 浮层卡片，主卡片底角切为方正无缝衔接，箭头仍为 right (>)
      const checksCell = findElement(harness.getTree(), (e) => e.props['data-sdui-readiness-cell'] === 'checks');
      (checksCell!.props.onMouseEnter as () => void)();
      vi.advanceTimersByTime(150);
      harness.rerender();
      const floatingSection = findElement(
        harness.getTree(),
        (e) => e.props['data-slot'] === 'sdui-pr-readiness-bar',
      );
      expect(floatingSection?.props['data-sdui-readiness-floating']).toBe('true');
      expect(String(floatingSection?.props.className)).toContain('rounded-b-none');
      let panel = findElement(harness.getTree(), (e) => e.type === SduiPrReadinessDetailPanel);
      expect(panel?.props.activeTab).toBe('checks');
      expect(panel?.props.isPinned).toBe(false);
      expect(findElement(harness.getTree(), (e) => e.props['data-sdui-readiness-chevron'] === 'down')).toBeNull();

      // 2b. 面板使用纯图标图钉按钮，不渲染“悬停预览/固定展开”等冗长状态描述文字
      const panelHtml = renderToStaticMarkup(
        React.createElement(
          I18nextProvider,
          { i18n: rendererI18n },
          React.createElement(
            SduiPrReadinessDetailPanel,
            panel!.props as unknown as React.ComponentProps<typeof SduiPrReadinessDetailPanel>,
          ),
        ),
      );
      expect(panelHtml).toContain('data-sdui-readiness-pin-toggle="true"');
      expect(panelHtml).not.toContain('悬停预览');
      expect(panelHtml).not.toContain('已固定');
      expect(panelHtml).not.toContain('>固定展开<');

      // 3. 点击 Checks：原地固定（isPinned=true），箭头切换为 down (v)，主卡片恢复一体化 rounded-lg 且鼠标移离后保持固定
      (checksCell!.props.onClick as () => void)();
      harness.rerender();
      const pinnedSection = findElement(
        harness.getTree(),
        (e) => e.props['data-slot'] === 'sdui-pr-readiness-bar',
      );
      expect(pinnedSection?.props['data-sdui-readiness-floating']).toBeUndefined();
      expect(String(pinnedSection?.props.className)).toContain('rounded-lg');
      panel = findElement(harness.getTree(), (e) => e.type === SduiPrReadinessDetailPanel);
      expect(panel?.props.activeTab).toBe('checks');
      expect(panel?.props.isPinned).toBe(true);
      expect(findElement(harness.getTree(), (e) => e.props['data-sdui-readiness-chevron'] === 'down')).not.toBeNull();

      (section!.props.onMouseLeave as () => void)();
      vi.advanceTimersByTime(250);
      harness.rerender();
      expect(findElement(harness.getTree(), (e) => e.type === SduiPrReadinessDetailPanel)?.props.isPinned).toBe(true);

      // 4. 点击 Approvals 切换固定面板；再次点击 Approvals 收起
      const approvalsCell = findElement(harness.getTree(), (e) => e.props['data-sdui-readiness-cell'] === 'approvals');
      (approvalsCell!.props.onClick as () => void)();
      harness.rerender();
      expect(findElement(harness.getTree(), (e) => e.type === SduiPrReadinessDetailPanel)?.props.activeTab).toBe('approvals');

      (approvalsCell!.props.onClick as () => void)();
      harness.rerender();
      expect(findElement(harness.getTree(), (e) => e.type === SduiPrReadinessDetailPanel)).toBeNull();
      harness.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
});
