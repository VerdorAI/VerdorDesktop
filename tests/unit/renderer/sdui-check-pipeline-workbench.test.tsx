// @vitest-environment node
/**
 * GitHub Actions 执行路径流程图 + 选中任务实时日志工作台判别性单测（严守 spec/0003 单文件 <= 400 行）：
 * - 拓扑 DAG 分层布局与环安全破环兜底；
 * - 标准 `flowchart LR` Mermaid 源码生成与标签转义；
 * - Actions 日志解析器（ISO 时间戳、`##[group]` 分组、`##[error]`/`##[warning]`/`[command]`、ANSI 语义色与省略提示）；
 * - `SduiCheckListNode` 紧凑栏与工作台双态切换、点击流程图节点联动 `active_check`、Mermaid 视图切换与实时步骤/日志渲染。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

import { SduiCheckListNode } from '@/features/plugins/sdui/primitives/SduiDomainNodes';
import { SduiCheckLogViewer } from '@/features/plugins/sdui/primitives/SduiCheckLogViewer';
import { SduiCheckPipelineGraph } from '@/features/plugins/sdui/primitives/SduiCheckPipelineGraph';
import {
  assignLogBlocksToSteps,
  buildWorkflowMermaidSource,
  computePipelineDagLayout,
  normalizeCheckWorkbenchData,
  parseActionLogDocument,
  parseAnsiSegments,
  type NormalizedWorkflowPipeline,
} from '@/features/plugins/sdui/primitives/sduiCheckTypes';
import {
  SduiHostContext,
  type SduiHostContextValue,
} from '@/features/plugins/sdui/primitives/context';
import {
  buildPluginDataSliceCacheKey,
  sharedPluginDataSliceCache,
} from '@/features/plugins/sdui/viewCache';

const SAMPLE_JOBS = [
  { id: '9001', jobId: 9001, runId: 5001, workflowName: 'CI', name: 'Lint', status: 'completed', conclusion: 'success', duration: '15s', isActionsJob: true, stepsCompleted: 2, stepsTotal: 2, dependsOn: [] },
  {
    id: '9002', jobId: 9002, runId: 5001, workflowName: 'CI', name: 'Unit Tests', status: 'completed', conclusion: 'failure', duration: '46s', isActionsJob: true, stepsCompleted: 2, stepsTotal: 2, dependsOn: ['9001'],
    steps: [
      { number: 1, name: 'Checkout', status: 'completed', conclusion: 'success', duration: '3s' },
      { number: 2, name: 'go test', status: 'completed', conclusion: 'failure', duration: '43s' },
    ],
  },
  { id: '9003', jobId: 9003, runId: 5001, workflowName: 'CI', name: 'Build Binary', status: 'in_progress', duration: '12s', isActionsJob: true, stepsCompleted: 1, stepsTotal: 3, currentStepName: 'Compile', dependsOn: ['9001'] },
  { id: '9004', jobId: 9004, runId: 5001, workflowName: 'CI', name: 'Release Check', status: 'queued', isActionsJob: true, dependsOn: ['9002', '9003'] },
];

const SAMPLE_CHECKS_PAYLOAD = {
  repo: 'VerdorAI/VerdorDaemon',
  number: 77,
  hasActiveChecks: true,
  checks: SAMPLE_JOBS,
  workflows: [
    {
      id: 'run-5001',
      runId: 5001,
      name: 'CI',
      event: 'pull_request',
      runNumber: 42,
      status: 'in_progress',
      jobs: SAMPLE_JOBS,
    },
  ],
};

function makeHostContext(slot: 'compact' | 'sheet'): SduiHostContextValue {
  return {
    pluginId: 'verdor-github',
    workspaceRoot: '/tmp/ws',
    sessionId: 'sess-1',
    viewId: 'pr-VerdorAI/VerdorDaemon#77',
    slot,
    paneIdx: 0,
    edgeChrome: true,
    isSlotVisible: true,
  };
}

afterEach(() => {
  hookBridge.current = null;
  sharedPluginDataSliceCache.clear();
});

describe('sduiCheckTypes: DAG 布局、Mermaid 生成与 Actions 日志解析', () => {
  it('为菱形工作流计算分层坐标并在异常环依赖下确定性破环', () => {
    const normalized = normalizeCheckWorkbenchData(SAMPLE_CHECKS_PAYLOAD);
    const ci = normalized.workflows[0];
    const layout = computePipelineDagLayout(ci);

    const byId = new Map(layout.nodes.map((n) => [n.id, n]));
    expect(byId.get('__trigger_run-5001')?.layer).toBe(0);
    expect(byId.get('9001')?.layer).toBe(1);
    expect(byId.get('9002')?.layer).toBe(2);
    expect(byId.get('9003')?.layer).toBe(2);
    expect(byId.get('9004')?.layer).toBe(3);
    // 1 trigger->9001 + 2 (9001->9002, 9001->9003) + 2 (9002->9004, 9003->9004)
    expect(layout.edges).toHaveLength(5);
    expect(layout.edges.every((e) => e.path.startsWith('M ') && e.path.includes(' C '))).toBe(true);

    // 异常环（A -> B -> A）绝不死循环且不产生反向回边
    const cyclicPipeline: NormalizedWorkflowPipeline = {
      id: 'cyclic',
      name: 'Cyclic',
      bucket: 'pass',
      status: 'completed',
      isExternal: true,
      jobs: [
        {
          id: 'a',
          name: 'A',
          bucket: 'pass',
          status: 'completed',
          labels: [],
          isActionsJob: true,
          dependsOn: ['b'],
          steps: [],
          stepsCompleted: 0,
          stepsTotal: 0,
        },
        {
          id: 'b',
          name: 'B',
          bucket: 'pass',
          status: 'completed',
          labels: [],
          isActionsJob: true,
          dependsOn: ['a'],
          steps: [],
          stepsCompleted: 0,
          stepsTotal: 0,
        },
      ],
    };
    const cyclicLayout = computePipelineDagLayout(cyclicPipeline);
    expect(cyclicLayout.nodes).toHaveLength(2);
    expect(cyclicLayout.edges).toHaveLength(1);
  });

  it('生成合法的 Mermaid flowchart LR 并转义特殊字符与高亮选中节点', () => {
    const normalized = normalizeCheckWorkbenchData(SAMPLE_CHECKS_PAYLOAD);
    const mermaid = buildWorkflowMermaidSource(normalized.workflows[0], '9002');
    expect(mermaid).toContain('flowchart LR');
    expect(mermaid).toContain('T(["pull request"])');
    expect(mermaid).toContain('J2[["✕ Unit Tests (46s)"]]');
    expect(mermaid).toContain('J1 --> J2');
    expect(mermaid).toContain('J2 --> J4');
    expect(mermaid).toContain('J3 --> J4');
  });

  it('精准解析 ISO 时间戳、##[group] 分组、错误/警告与 ANSI 语义着色', () => {
    const raw = [
      '2026-04-19T10:00:01.1234567Z ##[group]Run go test',
      '2026-04-19T10:00:02.000Z [command]/usr/bin/go test ./...',
      '2026-04-19T10:00:03.000Z \x1b[1;31mFAIL\x1b[0m pkg/foo',
      '2026-04-19T10:00:04.000Z ##[error]expected 1, got 2',
      '2026-04-19T10:00:05.000Z ##[warning]deprecated flag',
      '2026-04-19T10:00:06.000Z ##[endgroup]',
      '... [128 KiB omitted] ...',
    ].join('\n');

    const doc = parseActionLogDocument(raw);
    expect(doc.errorCount).toBe(2);
    expect(doc.warningCount).toBe(1);
    expect(doc.blocks).toHaveLength(2);
    expect(doc.blocks[0].kind).toBe('group');
    if (doc.blocks[0].kind === 'group') {
      expect(doc.blocks[0].title).toBe('Run go test');
      expect(doc.blocks[0].lines).toHaveLength(4);
      expect(doc.blocks[0].lines[0].level).toBe('command');
      expect(doc.blocks[0].lines[0].timestamp).toBe('10:00:02');
      expect(doc.blocks[0].lines[1].segments[0]).toMatchObject({
        text: 'FAIL',
        tone: 'destructive',
        bold: true,
      });
      expect(doc.blocks[0].lines[2].cleanText).toBe('expected 1, got 2');
    }
    expect(doc.blocks[1].kind).toBe('line');
    if (doc.blocks[1].kind === 'line') {
      expect(doc.blocks[1].line.level).toBe('omitted');
    }

    const segs = parseAnsiSegments('\x1b[32mOK\x1b[0m \x1b[33mWARN\x1b[0m');
    expect(segs.map((s) => s.tone)).toEqual(['success', 'default', 'amber']);

    const assigned = assignLogBlocksToSteps(
      [
        { number: 1, name: 'Checkout', bucket: 'pass', status: 'completed', conclusion: 'success' },
        { number: 2, name: 'go test', bucket: 'fail', status: 'completed', conclusion: 'failure' },
      ],
      doc.blocks,
    );
    expect(assigned.hasAssignedLogs).toBe(true);
    expect(assigned.byStepNumber.get(2)?.errorCount).toBe(2);
    expect(assigned.byStepNumber.get(2)?.lineCount).toBe(5);
  });
});

function seedSlice(dataKey: string, payload: unknown, staleAfterMs = 30_000): void {
  const key = buildPluginDataSliceCacheKey({
    nodeKey: 'local',
    workspaceScope: '/tmp/ws',
    pluginId: 'verdor-github',
    dataKey,
    paramsJson: '{}',
  });
  sharedPluginDataSliceCache.set({
    key,
    nodeKey: 'local',
    workspaceScope: '/tmp/ws',
    pluginId: 'verdor-github',
    dataKey,
    paramsJson: '{}',
    payloadJson: JSON.stringify(payload),
    etag: `etag-${dataKey}`,
    fetchedAtMs: Date.now(),
    staleAfterMs,
  });
}

describe('SduiCheckListNode 工作台与实时日志组件交互', () => {
  it('在 sheet 槽位支持上下/左右排布切换、点击流程图节点联动 active_check 与 Mermaid 视图切换', () => {
    const normalized = normalizeCheckWorkbenchData(SAMPLE_CHECKS_PAYLOAD);
    const onSelectCheck = vi.fn();
    const onLayoutChange = vi.fn();
    const harness = mountHookHarness(hookBridge, SduiCheckPipelineGraph, {
      workflows: normalized.workflows,
      hasActiveChecks: true,
      selectedCheckId: '9002',
      onSelectCheck,
      repo: 'VerdorAI/VerdorDaemon',
      rerunActionId: 'rerun_workflow_run',
      onAction: vi.fn(),
      layout: 'stacked',
      onLayoutChange,
    });

    const splitBtn = findElement(
      harness.getTree(),
      (el) => (el.props as Record<string, unknown>)['data-slot'] === 'sdui-check-layout-split',
    );
    expect(splitBtn).toBeTruthy();
    (splitBtn!.props as { onClick: () => void }).onClick();
    expect(onLayoutChange).toHaveBeenCalledWith('split');

    const buildNodeBtn = findElement(
      harness.getTree(),
      (el) => (el.props as Record<string, unknown>)['data-sdui-dag-node'] === '9003',
    );
    expect(buildNodeBtn).toBeTruthy();
    (buildNodeBtn!.props as { onClick: () => void }).onClick();
    expect(onSelectCheck).toHaveBeenCalledWith('9003');

    const mermaidBtn = findElement(
      harness.getTree(),
      (el) => (el.props as Record<string, unknown>)['data-slot'] === 'sdui-check-view-mermaid',
    );
    expect(mermaidBtn).toBeTruthy();
    (mermaidBtn!.props as { onClick: () => void }).onClick();
    harness.rerender();
    expect(
      findElement(
        harness.getTree(),
        (el) => (el.props as Record<string, unknown>)['data-slot'] === 'sdui-check-mermaid-stage',
      ),
    ).toBeTruthy();
    harness.unmount();
  });

  it('在 sheet 槽位默认高亮失败任务并从切片缓存直出步骤、标注与实时日志', () => {
    seedSlice('pr:VerdorAI/VerdorDaemon#77:checks', SAMPLE_CHECKS_PAYLOAD);
    seedSlice('pr:VerdorAI/VerdorDaemon#77:check_log:9002', {
      id: '9002',
      jobId: 9002,
      name: 'Unit Tests',
      workflowName: 'CI',
      status: 'completed',
      conclusion: 'failure',
      duration: '46s',
      runnerName: 'ubuntu-latest',
      isActionsJob: true,
      logStatus: 'available',
      steps: [
        { number: 1, name: 'Checkout', status: 'completed', conclusion: 'success', duration: '3s' },
        { number: 2, name: 'go test', status: 'completed', conclusion: 'failure', duration: '43s' },
      ],
      annotations: [
        { path: 'main_test.go', startLine: 42, level: 'failure', title: 'TestFoo', message: 'expected 1 got 2' },
      ],
      rawLog: '2026-04-19T10:00:20Z ##[group]go test\n2026-04-19T10:00:22Z ##[error]assertion failed\n##[endgroup]\n',
    });

    const node: PluginViewNodeDto = {
      id: 'gh-pr-checks-detail-list',
      kind: 'check_list',
      dataKey: 'pr:VerdorAI/VerdorDaemon#77:checks',
      stateKey: 'active_check',
      propsJson: JSON.stringify({
        repo: 'VerdorAI/VerdorDaemon',
        variant: 'workbench',
        logDataKeyPrefix: 'pr:VerdorAI/VerdorDaemon#77:check_log:',
        rerunActionId: 'rerun_workflow_run',
      }),
      children: [],
    };

    const html = renderToStaticMarkup(
      <SduiHostContext.Provider value={makeHostContext('sheet')}>
        <SduiCheckListNode
          node={node}
          props={JSON.parse(node.propsJson!)}
          state={{}}
          onStateChange={vi.fn()}
          onAction={vi.fn()}
        />
      </SduiHostContext.Provider>,
    );

    expect(html).toContain('data-sdui-variant="workbench"');
    expect(html).toContain('data-workbench-layout="stacked"');
    expect(html).toContain('data-slot="sdui-check-workbench-resize-handle"');
    expect(html).toContain('data-slot="sdui-check-pipeline-graph"');
    expect(html).toContain('data-slot="sdui-check-log-viewer"');
    expect(html).toContain('data-check-id="9002"');
    expect(html).toContain('main_test.go:42');
    expect(html).toContain('data-sdui-check-step="2"');
    expect(html).toContain('data-step-expanded="true"');
    expect(html).toContain('data-slot="sdui-check-step-details"');
    expect(html).toContain('assertion failed');

    // 运行中 pending_live 任务不再渲染步骤上方冗余的“进行中”提示小卡，保留步骤进度状态
    seedSlice(
      'pr:VerdorAI/VerdorDaemon#77:check_log:9003',
      {
        id: '9003',
        jobId: 9003,
        name: 'Build Binary',
        status: 'in_progress',
        isActionsJob: true,
        logStatus: 'pending_live',
        steps: [{ number: 1, name: 'Compile', status: 'in_progress' }],
        rawLog: '',
      },
      5_000,
    );
    const normalized = normalizeCheckWorkbenchData(SAMPLE_CHECKS_PAYLOAD);
    const liveHtml = renderToStaticMarkup(
      <SduiHostContext.Provider value={makeHostContext('sheet')}>
        <SduiCheckLogViewer
          selectedCheck={normalized.checks.find((c) => c.id === '9003') ?? null}
          logDataKeyPrefix="pr:VerdorAI/VerdorDaemon#77:check_log:"
        />
      </SduiHostContext.Provider>,
    );
    expect(liveHtml).toContain('data-log-status="pending_live"');
    expect(liveHtml).not.toContain('data-slot="sdui-check-log-banner"');
    expect(liveHtml).toContain('Compile');
  });
});
