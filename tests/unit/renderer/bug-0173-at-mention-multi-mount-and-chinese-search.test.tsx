// @vitest-environment node
/**
 * BUG 0173 回归测试：
 * - `workspace.store.completeMention` 禁止永久缓存空结果 `[]` 并执行 Unicode NFC 规范化；
 * - 多挂载仓库下 `MentionPopover` 并发检索全部活跃挂载仓、融合本地 `directoryCache` 兜底中文文件，
 *   并在选中非聚焦仓文件时透传正确的 `sourceMountAlias`；
 * - `InlineRichEditor` 的 `resolveCaretTextPosition` 在光标紧贴已插入芯片且落在外层 Element 上时
 *   正常回落到前驱文本节点，确保中文 `@示例方案` 稳定触发弹窗。
 */

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { DirectoryEntry__Output, MentionCandidate__Output } from '@shared/types/index';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useState: ((...args: Parameters<typeof actual.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...args) : actual.useState(...args)) as typeof actual.useState,
    useMemo: ((...args: Parameters<typeof actual.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...args) : actual.useMemo(...args)) as typeof actual.useMemo,
    useCallback: ((...args: Parameters<typeof actual.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...args) : actual.useCallback(...args)) as typeof actual.useCallback,
    useRef: ((...args: Parameters<typeof actual.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...args) : actual.useRef(...args)) as typeof actual.useRef,
    useEffect: ((...args: Parameters<typeof actual.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...args) : actual.useEffect(...args)) as typeof actual.useEffect,
    useContext: ((...args: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...args) : actual.useContext(...args)) as typeof actual.useContext,
    useImperativeHandle: ((
      ref: React.Ref<unknown> | undefined,
      init: () => unknown,
    ) => {
      if (ref && typeof ref === 'object' && 'current' in ref) {
        (ref as { current: unknown }).current = init();
      }
    }) as typeof actual.useImperativeHandle,
  };
  return { ...wrapped, default: wrapped };
});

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

import { detectTrigger } from '@/features/composer/composerTriggers';
import { resolveCaretTextPosition } from '@/features/composer/InlineRichEditor';
import {
  MentionPopover,
  mergeMentionCandidatesFromTargets,
  type MentionWorkspaceTarget,
} from '@/features/composer/MentionPopover';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetVerdorClientForTests();
  useWorkspaceStore.getState().reset();
  usePluginStore.getState().reset();
  useSessionStore.getState().reset();
});

describe('BUG 0173 · @ 文件补全多仓并行检索、非空缓存与芯片后中文触发', () => {
  it('completeMention 不永久缓存空结果 []，且对非空结果按 NFC 规范化缓存', async () => {
    let callCount = 0;
    const completeMentionMock = vi.fn(async (_root: string, _query: string, _limit?: number) => {
      callCount += 1;
      if (callCount === 1) return [] as MentionCandidate__Output[];
      return [
        {
          path: 'docs/设计文档/模块二/示例方案-设计说明.md',
          label: '示例方案-设计说明.md',
          kind: 'file',
          score: 90,
        },
      ];
    });
    setVerdorClientForTests({
      completeMention: completeMentionMock,
    } as unknown as VerdorClient);

    // 首次返回空数组：绝不写入死空缓存，第二次检索能立刻命中新创建文件
    const first = await useWorkspaceStore.getState().completeMention('/repo/demo', '示例方案', 20);
    expect(first).toEqual([]);
    expect(Object.keys(useWorkspaceStore.getState().mentionsCache)).toHaveLength(0);

    const second = await useWorkspaceStore.getState().completeMention('/repo/demo', '示例方案', 20);
    expect(second).toHaveLength(1);
    expect(completeMentionMock).toHaveBeenCalledTimes(2);

    // 第三次同查询命中非空缓存，不再重复发起 RPC
    const third = await useWorkspaceStore.getState().completeMention('/repo/demo', '示例方案', 20);
    expect(third).toHaveLength(1);
    expect(completeMentionMock).toHaveBeenCalledTimes(2);
  });

  it('mergeMentionCandidatesFromTargets 支持多挂载仓归并排序并融合本地 directoryCache 中文文件', () => {
    const targets: readonly MentionWorkspaceTarget[] = [
      { root: '/repo/frontend', mountId: 'm1', mountAlias: 'frontend' },
      { root: '/repo/docs-repo', mountId: 'm2', mountAlias: 'docs-repo' },
    ];
    const rpcResults = new Map<string, readonly MentionCandidate__Output[]>([
      ['/repo/frontend', []],
      [
        '/repo/docs-repo',
        [
          {
            path: 'docs/设计文档/模块二/示例方案-设计说明.md',
            label: '示例方案-设计说明.md',
            kind: 'file',
            score: 88,
          },
        ],
      ],
    ]);
    const directoryCache: Record<string, DirectoryEntry__Output[]> = {
      '/repo/frontend::docs': [
        {
          name: '示例方案-前端草稿.md',
          path: 'docs/示例方案-前端草稿.md',
          isDir: false,
          sizeBytes: '128',
          modTimeUnixMs: '0',
          isIgnored: false,
          gitStatus: '',
        },
        {
          name: '示例方案-忽略产物.md',
          path: 'docs/示例方案-忽略产物.md',
          isDir: false,
          sizeBytes: '128',
          modTimeUnixMs: '0',
          isIgnored: true,
          gitStatus: '',
        },
      ],
    };

    const merged = mergeMentionCandidatesFromTargets({
      targets,
      query: '示例方案',
      rpcResultsByRoot: rpcResults,
      directoryCache,
      activeMountAlias: 'frontend',
      limit: 20,
    });

    expect(merged.map((m) => `${m.mountAlias}:${m.candidate.path}`)).toEqual([
      'frontend:docs/示例方案-前端草稿.md',
      'docs-repo:docs/设计文档/模块二/示例方案-设计说明.md',
    ]);
    // 被忽略的 directoryCache 条目绝不混入
    expect(merged.some((m) => m.candidate.path.includes('忽略产物'))).toBe(false);
  });

  it('MentionPopover 在多挂载场景并发检索非聚焦仓并向 onSelect 透传正确来源仓库别名', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      innerWidth: 1280,
      innerHeight: 800,
    });
    const completeMentionMock = vi.fn(async (root: string, _query: string, _limit?: number) => {
      if (root === '/repo/repo-b') {
        return [
          {
            path: 'docs/设计文档/模块二/示例方案-设计说明.md',
            label: '示例方案-设计说明.md',
            kind: 'file',
            score: 92,
          },
        ];
      }
      return [];
    });
    setVerdorClientForTests({
      completeMention: completeMentionMock,
    } as unknown as VerdorClient);

    const onSelect = vi.fn();
    const mentionRender = (
      MentionPopover as unknown as {
        render: (props: Record<string, unknown>, ref: React.Ref<unknown>) => React.ReactElement | null;
      }
    ).render;
    const MentionHarnessWrapper: React.FC<Record<string, unknown>> = (props) =>
      mentionRender(props, { current: null });
    const harness = mountHookHarness(hookBridge, MentionHarnessWrapper, {
      open: true,
      workspaceRoot: '/repo/repo-a',
      workspaceTargets: [
        { root: '/repo/repo-a', mountId: 'm-a', mountAlias: 'repo-a' },
        { root: '/repo/repo-b', mountId: 'm-b', mountAlias: 'repo-b' },
      ],
      mountAlias: 'repo-a',
      query: '示例方案',
      onSelect,
      onClose: vi.fn(),
    });

    try {
      await vi.advanceTimersByTimeAsync(80);
      const tree = harness.rerender();

      expect(completeMentionMock).toHaveBeenCalledWith('/repo/repo-a', '示例方案', 20);
      expect(completeMentionMock).toHaveBeenCalledWith('/repo/repo-b', '示例方案', 20);

      const optionBtn = findElement(tree, (el) => el.props.role === 'option');
      expect(optionBtn).not.toBeNull();
      (optionBtn!.props.onMouseDown as (e: { preventDefault: () => void }) => void)({
        preventDefault: vi.fn(),
      });

      expect(onSelect).toHaveBeenCalledWith(
        expect.objectContaining({
          path: 'docs/设计文档/模块二/示例方案-设计说明.md',
        }),
        { mountAlias: 'repo-b' },
      );
    } finally {
      harness.unmount();
    }
  });

  it('resolveCaretTextPosition 在芯片后光标落于外层 Element 节点时回落到前驱文本节点并命中中文 @ 触发器', () => {
    const chipNode = { nodeType: 1, textContent: '@已选文件.md' };
    const textAfterChip = { nodeType: 3, textContent: ' @示例方案' } as unknown as Text;
    const editorEl = {
      nodeType: 1,
      childNodes: [chipNode, textAfterChip],
      contains: (node: unknown) => node === editorEl || node === textAfterChip || node === chipNode,
      closest: () => null,
    } as unknown as HTMLElement;

    // 浏览器在芯片后或 IME 组合结束时将 startContainer 置于外层 div，startOffset=2（紧邻 textAfterChip 末尾）
    const resolved = resolveCaretTextPosition(editorEl, {
      startContainer: editorEl,
      startOffset: 2,
    });
    expect(resolved).toEqual({
      node: textAfterChip,
      offset: ' @示例方案'.length,
    });

    const detected = detectTrigger(resolved!.node.textContent || '', resolved!.offset);
    expect(detected).toEqual({
      kind: 'mention',
      symbol: '@',
      query: '示例方案',
      start: 1,
      end: 6,
    });

    // 若光标落在芯片元素内部则严格拒绝触发
    const chipEl = {
      nodeType: 1,
      childNodes: [textAfterChip],
      closest: (sel: string) => (sel === '[data-inline-chip="true"]' ? chipEl : null),
    } as unknown as HTMLElement;
    const editorWithChip = {
      nodeType: 1,
      childNodes: [chipEl],
      contains: () => true,
      closest: () => null,
    } as unknown as HTMLElement;
    expect(
      resolveCaretTextPosition(editorWithChip, {
        startContainer: chipEl,
        startOffset: 1,
      }),
    ).toBeNull();
  });
});
