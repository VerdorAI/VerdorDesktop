// @vitest-environment node
/**
 * BUG 0176 全链路回归测试：
 * - 审阅路径规范化（消灭 Windows `\` 与 `/` 混用、避免单仓重复本机绝对路径、多挂载带别名）；
 * - `kind: 'review_comments'` 发送解耦（不再包裹 `> [...]` + 无语言围栏代码块，并写入全量去重 `mentions`）；
 * - `parseReviewCommentsMessage` 确定性解析（新版、存量代码块包裹、Windows `C:` 盘符、多文件、附加说明与零误判）；
 * - `ReviewCommentsCard` 与 `UserMessageContent` 结构化展示、文件/锚点定位、超 3 条折叠、查看原文与复制原文。
 */

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
    useId: (() => (hookBridge.current ? 'test-id' : actual.useId())) as typeof actual.useId,
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import { VerdorMarkdown } from '@/components/markdown';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import { UserMessageContent } from '@/features/chat-timeline/MessageTurnParts';
import { ReviewCommentsCard } from '@/features/chat-timeline/ReviewCommentsCard';
import {
  formatReviewAnchorBadge,
  parseReviewCommentsMessage,
} from '@/features/chat-timeline/reviewCommentsMessage';
import { buildPromptWithQuotes } from '@/features/composer/composerTriggers';
import { LinkHoverCard } from '@/features/link-preview';
import { PendingReview } from '@/features/right-side/git/PendingReview';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import {
  buildReviewQuoteUpdate,
  collectReviewCommentMentionPaths,
  joinWorkspacePathNormalized,
  normalizeReviewPath,
  useWorkspaceStore,
  type PendingReviewComment,
} from '@/stores/workspace.store';

function findAllElements(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
): Array<React.ReactElement<Record<string, unknown>>> {
  const hits: Array<React.ReactElement<Record<string, unknown>>> = [];
  const visit = (cur: React.ReactNode): void => {
    if (!cur || typeof cur !== 'object') return;
    if (Array.isArray(cur)) {
      cur.forEach(visit);
      return;
    }
    const el = cur as React.ReactElement<Record<string, unknown>>;
    if (predicate(el)) hits.push(el);
    visit(el.props?.children as React.ReactNode);
  };
  visit(node);
  return hits;
}

afterEach(() => {
  vi.restoreAllMocks();
  useUiStore.getState().reset();
  useWorkspaceStore.getState().reset();
  useSessionStore.getState().reset();
  useProjectStore.getState().reset();
});

describe('BUG 0176 · 路径规范化与发送解耦', () => {
  it('规范化 Windows 混斜杠路径，单仓不重复本机物理根且发给对话框不再包代码块', () => {
    expect(normalizeReviewPath('C:\\workspace\\demo\\docs/示例目录/示例文档.md')).toBe(
      'C:/workspace/demo/docs/示例目录/示例文档.md',
    );
    expect(joinWorkspacePathNormalized('C:\\workspace\\demo\\', './docs/示例目录/示例文档.md')).toBe(
      'C:/workspace/demo/docs/示例目录/示例文档.md',
    );

    const items: PendingReviewComment[] = [
      {
        id: 'r1',
        workspaceRoot: 'C:\\workspace\\demo',
        filePath: 'docs/示例目录/示例文档.md',
        anchorKind: 'paragraph',
        startBlock: 12,
        endBlock: 12,
        startLine: 45,
        endLine: 50,
        quoteText: '原始段落文字',
        comment: '精简这里的表述',
      },
      {
        id: 'r2',
        workspaceRoot: 'C:\\workspace\\demo',
        filePath: 'src\\main.ts',
        anchorKind: 'line',
        startLine: 9,
        endLine: 12,
        side: 'deletions',
        comment: '补充空值保护',
      },
    ];

    const payload = buildReviewQuoteUpdate(items);
    expect(payload.snippet).toContain('- docs/示例目录/示例文档.md:§12（第 12 段） · 约 L45–L50');
    expect(payload.snippet).toContain('- src/main.ts:L9–L12（旧版）');
    expect(payload.snippet).not.toContain('C:\\workspace\\demo');
    expect(payload.snippet).not.toContain('\\');
    expect(collectReviewCommentMentionPaths(items)).toEqual([
      'docs/示例目录/示例文档.md',
      'src/main.ts',
    ]);

    const { finalPrompt, mergeMentions } = buildPromptWithQuotes('顺便补一下单测', [
      { id: 'q1', kind: 'review_comments', sourceSessionId: 's1', ...payload },
    ]);
    expect(finalPrompt).not.toContain('```');
    expect(finalPrompt).not.toContain('> [');
    expect(finalPrompt).toContain('请处理以下审阅意见：');
    expect(finalPrompt).toContain('顺便补一下单测');
    expect(mergeMentions([])).toEqual(['docs/示例目录/示例文档.md', 'src/main.ts']);
  });

  it('PendingReview 直接发送写入全量去重 mentions，发给对话框入队 kind=review_comments', async () => {
    const sendCommand = vi.fn().mockResolvedValue({ status: 'COMMAND_ACK_STATUS_ACCEPTED' });
    useSessionStore.setState((prev) => ({ ...prev, activeSessionId: 'sess-176', sendCommand }));
    const items: PendingReviewComment[] = [
      {
        id: 'c1',
        sessionId: 'sess-176',
        workspaceRoot: '/repo',
        filePath: 'docs/a.md',
        anchorKind: 'paragraph',
        startBlock: 2,
        endBlock: 2,
        startLine: 10,
        endLine: 12,
        comment: '意见一',
      },
      {
        id: 'c2',
        sessionId: 'sess-176',
        workspaceRoot: '/repo',
        filePath: 'src/b.ts',
        anchorKind: 'line',
        startLine: 5,
        endLine: 5,
        comment: '意见二',
      },
    ];
    useWorkspaceStore.setState({ pendingReviewComments: items });

    const dock = mountHookHarness(hookBridge, PendingReview, {
      comments: items,
      onJump: vi.fn(),
      open: true,
      setOpen: vi.fn(),
    });
    try {
      const directBtn = findElement(
        dock.getTree(),
        (el) => el.props['data-slot'] === 'pending-review-send-direct-btn',
      )!;
      await (directBtn.props.onClick as () => Promise<void>)();
      expect(sendCommand).toHaveBeenCalledTimes(1);
      const arg = sendCommand.mock.calls[0]?.[0] as { submitTurn: { prompt: string; mentions: string[] } };
      expect(arg.submitTurn.mentions).toEqual(['docs/a.md', 'src/b.ts']);
      expect(arg.submitTurn.prompt).not.toContain('/repo/');
    } finally {
      dock.unmount();
    }
  });
});

describe('BUG 0176 · 确定性审阅消息解析器', () => {
  it('兼容存量代码块包裹、Windows 盘符冒号与混斜杠路径，并分离附加指令', () => {
    const legacy = [
      '> [docs/示例目录/示例文档.md]',
      '```',
      '请处理以下审阅意见：',
      '- C:\\workspace\\demo\\docs/示例目录/示例文档.md:§12（第 12 段） · 约 L45–L50',
      '  原文：「这是原文摘录」',
      '  第一行建议',
      '  第二行建议',
      '- C:\\workspace\\demo\\docs/示例目录/示例文档.md:§15（第 15 段） · 约 L62',
      '  另一条意见',
      '- C:\\workspace\\demo\\src/app.ts:L9–L12（旧版）',
      '  清理旧分支',
      '```',
      '',
      '请一并跑一下单测',
    ].join('\n');

    const parsed = parseReviewCommentsMessage(legacy);
    expect(parsed).not.toBeNull();
    expect(parsed!.kind).toBe('mixed');
    expect(parsed!.totalCount).toBe(3);
    expect(parsed!.groups).toHaveLength(2);
    expect(parsed!.groups[0]!.normalizedPath).toBe('C:/workspace/demo/docs/示例目录/示例文档.md');
    expect(parsed!.groups[0]!.items).toHaveLength(2);
    expect(parsed!.groups[0]!.items[0]).toMatchObject({
      anchorKind: 'paragraph',
      startBlock: 12,
      endBlock: 12,
      startLine: 45,
      endLine: 50,
      quoteText: '这是原文摘录',
      comment: '第一行建议\n第二行建议',
    });
    expect(formatReviewAnchorBadge(parsed!.groups[0]!.items[0]!)).toBe('§12 · 约 L45–L50');
    expect(formatReviewAnchorBadge(parsed!.groups[1]!.items[0]!)).toBe('L9–L12 · 旧版');
    expect(parsed!.extraPrompt).toBe('请一并跑一下单测');
  });

  it('普通对话消息与无锚点文本零误判', () => {
    expect(parseReviewCommentsMessage('请帮我看看这段代码')).toBeNull();
    expect(parseReviewCommentsMessage('请处理以下审阅意见：\n请帮我通读全文')).toBeNull();
  });
});

describe('BUG 0176 · ReviewCommentsCard 与 UserMessageContent 交互', () => {
  it('渲染结构化卡片而非代码块，支持文件与锚点定位、超 3 条折叠、查看原文与复制原文', () => {
    const rawMsg = [
      '请处理以下审阅意见：',
      '- docs/guide.md:§1（第 1 段） · 约 L3–L6',
      '  原文：「引言段」',
      '  批注一',
      '- docs/guide.md:§2（第 2 段） · 约 L8–L10',
      '  批注二',
      '- docs/guide.md:§3（第 3 段） · 约 L12',
      '  批注三',
      '- src/util.ts:L20–L24',
      '  批注四',
      '',
      '额外说明文字',
    ].join('\n');

    // UserMessageContent 分流：卡片 + 附加说明走 VerdorMarkdown，审阅正文不再进入代码块
    const msgHarness = mountHookHarness(hookBridge, UserMessageContent, { text: rawMsg });
    try {
      const cardEl = findElement(msgHarness.getTree(), (el) => el.type === ReviewCommentsCard);
      const mdEls = findAllElements(msgHarness.getTree(), (el) => el.type === VerdorMarkdown);
      expect(cardEl).not.toBeNull();
      expect(mdEls).toHaveLength(1);
      expect(mdEls[0]?.props.content).toBe('额外说明文字');
    } finally {
      msgHarness.unmount();
    }

    const parsed = parseReviewCommentsMessage(rawMsg)!;
    const writeText = vi.fn().mockResolvedValue(undefined);
    const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { clipboard: { writeText } },
    });

    const cardHarness = mountHookHarness(hookBridge, ReviewCommentsCard, { parsed });
    try {
      // 文件头由 LinkHoverCard 包装（bareTrigger、不叠原生 title）且点击打开右侧预览
      const hoverCard = findElement(cardHarness.getTree(), (el) => el.type === LinkHoverCard)!;
      expect(hoverCard).not.toBeNull();
      expect(hoverCard.props.bareTrigger).toBe(true);
      expect(hoverCard.props.title).toBeUndefined();
      const preventDefault = vi.fn();
      (hoverCard.props.onLinkClick as (e: { preventDefault: () => void }) => void)({ preventDefault });
      expect(preventDefault).toHaveBeenCalledTimes(1);
      expect(useWorkspaceStore.getState().selectedFilePath).toBe('docs/guide.md');

      // 点击段落徽章触发 openRightSideForReviewAnchor -> requestRevealMarkdownBlock（含 quoteText）
      const anchorBtns = findAllElements(
        cardHarness.getTree(),
        (el) => el.props['data-slot'] === 'review-comments-anchor-btn',
      );
      (anchorBtns[0]!.props.onClick as () => void)();
      expect(useWorkspaceStore.getState().revealMarkdownBlockRequest).toMatchObject({
        filePath: 'docs/guide.md',
        startBlock: 1,
        quoteText: '引言段',
      });

      // 超过 3 条默认折叠，点击展开按钮打开 VelvetCollapse
      const collapseBefore = findElement(cardHarness.getTree(), (el) => el.type === VelvetCollapse)!;
      expect(collapseBefore.props.open).toBe(false);
      const expandBtn = findElement(
        cardHarness.getTree(),
        (el) => el.props['data-slot'] === 'review-comments-expand-btn',
      )!;
      (expandBtn.props.onClick as () => void)();
      let tree = cardHarness.rerender();
      expect(findElement(tree, (el) => el.type === VelvetCollapse)!.props.open).toBe(true);

      // 切「查看原文」渲染干净无行号 pre，并可复制原文
      const rawToggle = findElement(tree, (el) => el.props['data-slot'] === 'review-comments-raw-toggle')!;
      (rawToggle.props.onClick as () => void)();
      tree = cardHarness.rerender();
      const preEl = findElement(tree, (el) => el.props['data-slot'] === 'review-comments-raw-text')!;
      expect(String(preEl.props.children)).toContain('请处理以下审阅意见：');

      const copyBtn = findElement(tree, (el) => el.props['data-slot'] === 'review-comments-copy-btn')!;
      (copyBtn.props.onClick as () => void)();
      expect(writeText).toHaveBeenCalledWith(parsed.rawText);
    } finally {
      cardHarness.unmount();
      if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
      else Reflect.deleteProperty(globalThis, 'navigator');
    }
  });
});
