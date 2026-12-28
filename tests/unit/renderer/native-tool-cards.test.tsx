/**
 * 原生强类型卡片（Artifact 活态卡、Computer C5 脱敏卡、Browser 21 动作与人工接力卡）及多机双分栏跳转单测。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrowserToolDetail__Output } from '@shared/types/index';
import { normalizeToolInvocationMeta } from '@shared/types/native-tool';
import { selectLiveOverviewSnapshot } from '@/entities/live-overview/selectors';
import {
  classifyActivityStep,
  createEmptySessionViewState,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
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
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...a) : actual.useContext(...a)) as typeof actual.useContext,
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (inner: unknown) => createLive(inner as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (sel?: (s: unknown) => unknown) => (sel ? sel(store.getState()) : store.getState());
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import {
  BrowserToolCard,
  ComputerToolCard,
  NativeToolStepCard,
  resolveBrowserActionI18nKey,
} from '@/features/chat-timeline/native-tools';
import {
  ArtifactSessionCard,
  extractArtifactSessionCardData,
} from '@/features/right-side/artifacts/ArtifactSessionCard';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useArtifactStore } from '@/stores/artifact.store';
import { useBrowserStore } from '@/stores/browser.store';
import { INITIAL_CONNECTION_STATE, useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { createDefaultPane, useUiStore } from '@/stores/ui.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';

function makeTool(overrides: Partial<ToolCallTimelineItem> = {}): ToolCallTimelineItem {
  return {
    id: 'item-1',
    kind: 'tool_call',
    turnId: 'turn-1',
    timestampUnixMs: 1_700_000_010_000,
    toolCallId: 'tc-1',
    toolName: 'call_mcp_tool',
    inputJson: '{}',
    output: '',
    status: 'completed',
    isError: false,
    activity: classifyActivityStep('call_mcp_tool', '{}'),
    toolMeta: null,
    ...overrides,
  };
}

afterEach(() => {
  useArtifactStore.getState().reset();
  useBrowserStore.getState().reset();
  useConnectionStore.setState({ connection: INITIAL_CONNECTION_STATE, devices: [], devicesById: {} });
  useSessionStore.getState().reset();
  useUiStore.setState({
    rightOpen: false,
    rightSplit: false,
    panes: [
      createDefaultPane(['browser'], 'browser'),
      createDefaultPane(['terminal'], 'terminal'),
    ],
  });
  resetVerdorClientForTests();
  vi.restoreAllMocks();
});

describe('Artifact 活态卡片与实况看板 toolMeta 优先投影', () => {
  it('Antigravity call_mcp_tool 产物在 PREPARING 态置 disabled，落定后透传 nodeId 并按需 fetchArtifactDetail', async () => {
    const preparingMeta = normalizeToolInvocationMeta({
      origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
      nativeDomain: 'NATIVE_TOOL_DOMAIN_ARTIFACT',
      nativeAction: 'create',
      canonicalName: 'verdor_artifact_create',
      phase: 'NATIVE_TOOL_PHASE_PREPARING',
      nativeExecutionId: 'exec-art-live',
      artifact: {
        action: 'ARTIFACT_TOOL_ACTION_CREATE',
        artifactId: '',
        title: '需求规格说明',
        typeName: 'document',
        version: '0',
      },
    })!;
    const preparingData = extractArtifactSessionCardData(
      makeTool({ status: 'running', toolMeta: preparingMeta }),
    )!;
    expect(preparingData).toMatchObject({
      action: 'create',
      artifactId: '',
      title: '需求规格说明',
      phase: 'NATIVE_TOOL_PHASE_PREPARING',
    });

    const preparingHtml = renderToStaticMarkup(<ArtifactSessionCard data={preparingData} isRunning />);
    expect(preparingHtml).toContain('data-artifact-preparing="true"');
    expect(preparingHtml).toContain('disabled=""');
    expect(preparingHtml).toContain('需求规格说明');

    const getArtifact = vi.fn().mockResolvedValue({
      artifact: { artifactId: 'art_remote_9', title: '需求规格说明', typeName: 'document', headVersion: 1, seenVersion: 0 },
      versionMeta: { version: 1 },
      files: [],
    });
    const markArtifactSeen = vi.fn().mockResolvedValue({});
    const forNode = vi.fn((_nid?: string) => ({
      artifact: { getArtifact, markArtifactSeen },
    }));
    setVerdorClientForTests({ forNode, artifact: { getArtifact, markArtifactSeen } } as never);
    useConnectionStore.setState({
      connection: {
        ...INITIAL_CONNECTION_STATE,
        status: 'connected',
        handshake: { capabilities: ['artifacts.v1'] } as never,
      },
    });
    useSessionStore.setState({
      activeSessionId: 'sess-remote',
      activeSessionKey: { nodeId: 'node-remote-2', sessionId: 'sess-remote' },
    });

    const settledMeta = normalizeToolInvocationMeta({
      ...preparingMeta,
      phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
      artifact: { ...preparingMeta.artifact!, artifactId: 'art_remote_9', version: '1' },
    })!;
    const settledData = extractArtifactSessionCardData(makeTool({ toolMeta: settledMeta }))!;
    const harness = mountHookHarness(hookBridge, ArtifactSessionCard, { data: settledData });
    const btn = findElement(
      harness.getTree(),
      (el) => el.props?.['data-slot'] === 'artifact-session-card',
    );
    expect(btn?.props.disabled).toBe(false);
    (btn!.props.onClick as () => void)();
    await Promise.resolve();

    expect(useArtifactStore.getState().selectedArtifactId).toBe('art_remote_9');
    expect(useArtifactStore.getState().selectedArtifactNodeId).toBe('node-remote-2');
    expect(forNode).toHaveBeenCalledWith('node-remote-2');
    expect(getArtifact).toHaveBeenCalledWith({
      artifactId: 'art_remote_9',
      includeDeleted: false,
    });
    harness.unmount();
  });

  it('支持 Artifact restore / delete / conflict 状态渲染', () => {
    const restoreHtml = renderToStaticMarkup(
      <ArtifactSessionCard
        data={{
          action: 'restore',
          artifactId: 'art_r',
          title: '发布清单',
          typeName: 'document',
          version: 4,
          restoredFromVersion: 2,
          phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
        }}
      />,
    );
    expect(restoreHtml).toContain('v2');
    expect(restoreHtml).toContain('v4');

    const deleteHtml = renderToStaticMarkup(
      <ArtifactSessionCard
        data={{
          action: 'delete',
          artifactId: 'art_d',
          title: '临时草稿',
          typeName: 'document',
          version: 1,
          deleted: true,
          phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
        }}
      />,
    );
    expect(deleteHtml).toContain('disabled=""');
    expect(deleteHtml).toContain('回收站');

    const conflictHtml = renderToStaticMarkup(
      <ArtifactSessionCard
        data={{
          action: 'update',
          artifactId: 'art_c',
          title: '并发文档',
          typeName: 'document',
          version: 3,
          conflict: true,
          latestVersion: 5,
          phase: 'NATIVE_TOOL_PHASE_FAILED',
        }}
      />,
    );
    expect(conflictHtml).toContain('v5');
  });

  it('selectLiveOverviewSnapshot 优先消费 toolMeta.artifact 并按 linkedMountId+linkedRelativePath 去重', () => {
    const metaA = normalizeToolInvocationMeta({
      origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
      nativeDomain: 'NATIVE_TOOL_DOMAIN_ARTIFACT',
      phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
      artifact: {
        action: 'ARTIFACT_TOOL_ACTION_CREATE',
        artifactId: 'art_1',
        title: '旧版方案',
        typeName: 'document',
        version: '1',
        linkedMountId: 'mnt-main',
        linkedRelativePath: 'docs/spec.md',
      },
    })!;
    const metaB = normalizeToolInvocationMeta({
      ...metaA,
      artifact: { ...metaA.artifact!, action: 'ARTIFACT_TOOL_ACTION_UPDATE', artifactId: 'art_2', title: '新版方案', version: '2' },
    })!;
    const snapshot = selectLiveOverviewSnapshot({
      view: {
        ...createEmptySessionViewState(),
        session: makeSessionSummary(),
        items: [
          makeTool({ id: 'i-a', toolCallId: 'tc-a', timestampUnixMs: 1_700_000_001_000, toolMeta: metaA }),
          makeTool({ id: 'i-b', toolCallId: 'tc-b', timestampUnixMs: 1_700_000_005_000, toolMeta: metaB }),
        ],
      },
      gitStatus: null,
      now: 1_700_000_010_000,
    });
    expect(snapshot.deliverables).toHaveLength(1);
    expect(snapshot.deliverables[0]).toMatchObject({
      artifactId: 'art_2',
      title: '新版方案',
      relativePath: 'docs/spec.md',
    });
  });
});

describe('Computer C5 脱敏卡、Browser 21 动作与多机双分栏跳转', () => {
  it('ComputerToolCard 与 Fail-Closed 分发严格脱敏，绝不泄露 inputJson/output 敏感内容', () => {
    const secret = 'TOP_SECRET_BANK_PASSWORD_999';
    const meta = normalizeToolInvocationMeta({
      origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
      nativeDomain: 'NATIVE_TOOL_DOMAIN_COMPUTER',
      nativeAction: 'act',
      phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
      computer: { action: 'COMPUTER_TOOL_ACTION_ACT', actCategory: 'type', appDisplayName: 'Xcode', redacted: true },
    })!;
    const tool = makeTool({
      toolName: 'verdor_computer_act',
      inputJson: JSON.stringify({ text: secret }),
      output: JSON.stringify({ screenText: secret }),
      toolMeta: meta,
    });
    const html = renderToStaticMarkup(<ComputerToolCard tool={tool} meta={meta} detail={meta.computer} />);
    expect(html).toContain('data-computer-redacted="true"');
    expect(html).toContain('Xcode');
    expect(html).toContain('隐私内容已保护');
    expect(html).not.toContain(secret);

    const failClosedHtml = renderToStaticMarkup(
      <NativeToolStepCard tool={tool} meta={{ ...meta, detail: undefined, computer: undefined }} />,
    );
    expect(failClosedHtml).toContain('data-computer-redacted="true"');
    expect(failClosedHtml).not.toContain(secret);
  });

  it('BrowserToolCard 覆盖 21 项动作、screenshot 单行无缩略图，temporary_release 渲染琥珀接力卡', () => {
    const all21: BrowserToolDetail__Output['action'][] = [
      'BROWSER_TOOL_ACTION_LIST_TABS', 'BROWSER_TOOL_ACTION_OPEN', 'BROWSER_TOOL_ACTION_NAVIGATE',
      'BROWSER_TOOL_ACTION_SNAPSHOT', 'BROWSER_TOOL_ACTION_CLICK', 'BROWSER_TOOL_ACTION_HOVER',
      'BROWSER_TOOL_ACTION_DRAG', 'BROWSER_TOOL_ACTION_FILL', 'BROWSER_TOOL_ACTION_SELECT',
      'BROWSER_TOOL_ACTION_UPLOAD_FILE', 'BROWSER_TOOL_ACTION_PRESS', 'BROWSER_TOOL_ACTION_SCROLL',
      'BROWSER_TOOL_ACTION_HANDLE_DIALOG', 'BROWSER_TOOL_ACTION_TEMPORARY_RELEASE', 'BROWSER_TOOL_ACTION_WAIT',
      'BROWSER_TOOL_ACTION_SCREENSHOT', 'BROWSER_TOOL_ACTION_CONSOLE', 'BROWSER_TOOL_ACTION_NETWORK',
      'BROWSER_TOOL_ACTION_CLOSE_TAB', 'BROWSER_TOOL_ACTION_EVALUATE', 'BROWSER_TOOL_ACTION_CDP_COMMAND',
    ];
    const baseDetail = normalizeToolInvocationMeta({
      nativeDomain: 'NATIVE_TOOL_DOMAIN_BROWSER',
      browser: { action: 'BROWSER_TOOL_ACTION_SCREENSHOT', tabId: 'tab-2', displayHost: 'verdor.dev', urlSummary: 'https://verdor.dev' },
    })!.browser!;
    const keys = all21.map((action) => resolveBrowserActionI18nKey({ ...baseDetail, action }));
    expect(new Set(keys).size).toBe(21);
    expect(keys.every((k) => !k.endsWith('.fallback'))).toBe(true);

    const shotMeta = normalizeToolInvocationMeta({
      origin: 'TOOL_ORIGIN_VERDOR_NATIVE',
      nativeDomain: 'NATIVE_TOOL_DOMAIN_BROWSER',
      phase: 'NATIVE_TOOL_PHASE_SUCCEEDED',
      browser: baseDetail,
    })!;
    const shotHtml = renderToStaticMarkup(
      <BrowserToolCard tool={makeTool({ toolMeta: shotMeta })} meta={shotMeta} detail={shotMeta.browser!} />,
    );
    expect(shotHtml).toContain('data-browser-action="BROWSER_TOOL_ACTION_SCREENSHOT"');
    expect(shotHtml).not.toContain('<img');

    const releaseDetail: BrowserToolDetail__Output = {
      ...baseDetail,
      action: 'BROWSER_TOOL_ACTION_TEMPORARY_RELEASE',
      releaseReason: '请完成登录验证码验证',
    };
    const handoffMeta = normalizeToolInvocationMeta({
      ...shotMeta,
      phase: 'NATIVE_TOOL_PHASE_WAITING_HUMAN',
      browser: releaseDetail,
    })!;
    const handoffHtml = renderToStaticMarkup(
      <BrowserToolCard
        tool={makeTool({ status: 'running', toolMeta: handoffMeta })}
        meta={handoffMeta}
        detail={handoffMeta.browser!}
      />,
    );
    expect(handoffHtml).toContain('data-slot="browser-temporary-release-card"');
    expect(handoffHtml).toContain('data-slot="browser-assist-action"');
    expect(handoffHtml).toContain('请完成登录验证码验证');
  });

  it('useBrowserStore.focusOrOpenSessionTab 支持多机跨分栏精准聚焦并在标签缺失时优雅回退打开', () => {
    const store = useBrowserStore.getState();
    store.projectNode('node-b');
    store.setActiveSession('sess-b');
    store.openUrlInRightBrowser('https://app.verdor.dev/pane1', 'pane-1', { title: '控制台' });
    const pane1Tab = useBrowserStore.getState().byPane['pane-1'].tabs[0]!;

    store.projectNode('node-a');
    store.setActiveSession('sess-a');
    const focused = useBrowserStore.getState().focusOrOpenSessionTab({
      nodeId: 'node-b',
      sessionId: 'sess-b',
      tabId: pane1Tab.id,
      fallbackUrl: 'https://fallback.verdor.dev',
    });
    expect(focused).toEqual({
      focused: true,
      openedFallback: false,
      paneKey: 'pane-1',
      tabId: pane1Tab.id,
    });
    expect(useBrowserStore.getState().activeNodeId).toBe('node-b');
    expect(useBrowserStore.getState().activeSessionId).toBe('sess-b');

    const fallback = useBrowserStore.getState().focusOrOpenSessionTab({
      nodeId: 'node-a',
      sessionId: 'sess-a',
      tabId: 'tab-closed-999',
      fallbackUrl: 'https://docs.verdor.dev/welcome',
      title: '帮助文档',
    });
    expect(fallback.focused).toBe(false);
    expect(fallback.openedFallback).toBe(true);
    expect(useBrowserStore.getState().byPane[fallback.paneKey!].url).toBe(
      'https://docs.verdor.dev/welcome',
    );
  });
});
