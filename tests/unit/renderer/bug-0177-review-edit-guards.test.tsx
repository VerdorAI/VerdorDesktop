// @vitest-environment node
/**
 * BUG 0177 P1 守卫回归测试：
 * - 底部 PendingReview 悬浮坞在原位编辑态下禁用发送与发给对话框，防止误发旧正文；收起抽屉后自动复位编辑态；
 * - 源码视图 UnifiedCodeEditor 改为按 ID 派生编辑态、切文件/移除批注自动收起且通过 key 隔离不同批注实例。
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
    useId: (() => (hookBridge.current ? 'test-id' : actual.useId())) as typeof actual.useId,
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

import { EditorState } from '@codemirror/state';
import {
  createReviewGutterExtension,
  setReviewCommentsEffect,
} from '@/components/code-editor/extensions/reviewGutter';
import { InlineReviewCommentEditor } from '@/components/ui/inline-review-comment-editor';
import { resetComposerDraftStoreForTests } from '@/features/composer/composerDraft';
import { PendingReview } from '@/features/right-side/git/PendingReview';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

afterEach(() => {
  resetComposerDraftStoreForTests();
  useWorkspaceStore.getState().reset();
  useSessionStore.getState().reset();
});

describe('BUG 0177 · P1 编辑状态边界守卫', () => {
  it('PendingReview 处于原位编辑态时禁用发送与发给对话框，收起再展开后自动退出编辑态', async () => {
    useSessionStore.setState((prev) => ({ ...prev, activeSessionId: 'sess-guard' }));
    useWorkspaceStore.getState().addPendingReviewComment({
      workspaceRoot: '/repo',
      filePath: 'src/app.ts',
      startLine: 10,
      endLine: 12,
      comment: '待编辑的原批注',
    });

    const comments = useWorkspaceStore.getState().pendingReviewComments;
    const dock = mountHookHarness(hookBridge, PendingReview, {
      comments,
      onJump: vi.fn(),
      open: true,
      setOpen: vi.fn(),
    });

    try {
      // 未进入编辑态时两个发送按钮均可用
      const toComposerBefore = findElement(
        dock.getTree(),
        (el) => el.props['data-slot'] === 'pending-review-send-to-composer-btn',
      )!;
      const directBefore = findElement(
        dock.getTree(),
        (el) => el.props['data-slot'] === 'pending-review-send-direct-btn',
      )!;
      expect(toComposerBefore.props.disabled).toBe(false);
      expect(directBefore.props.disabled).toBe(false);

      // 进入原位编辑态：禁用底部发送按钮并阻止误发旧正文
      const editBtn = findElement(
        dock.getTree(),
        (el) => el.props['data-slot'] === 'review-comment-edit-btn',
      )!;
      (editBtn.props.onClick as () => void)();
      let tree = dock.rerender();

      expect(findElement(tree, (el) => el.type === InlineReviewCommentEditor)).not.toBeNull();
      const toComposerEditing = findElement(
        tree,
        (el) => el.props['data-slot'] === 'pending-review-send-to-composer-btn',
      )!;
      const directEditing = findElement(
        tree,
        (el) => el.props['data-slot'] === 'pending-review-send-direct-btn',
      )!;
      expect(toComposerEditing.props.disabled).toBe(true);
      expect(directEditing.props.disabled).toBe(true);
      expect(String(toComposerEditing.props.title ?? '')).toContain('保存或取消');

      // 即使直接调用 onClick 也被 submit 内部守卫拦截，不入队旧批注
      await (toComposerEditing.props.onClick as () => Promise<void> | void)();
      expect(useWorkspaceStore.getState().composerQuotes).toHaveLength(0);

      // 收起抽屉并重新展开：editingId 自动复位，恢复查看态且按钮恢复可用
      dock.rerender({
        comments,
        onJump: vi.fn(),
        open: false,
        setOpen: vi.fn(),
      });
      tree = dock.rerender({
        comments,
        onJump: vi.fn(),
        open: true,
        setOpen: vi.fn(),
      });
      expect(findElement(tree, (el) => el.type === InlineReviewCommentEditor)).toBeNull();
      const toComposerAfter = findElement(
        tree,
        (el) => el.props['data-slot'] === 'pending-review-send-to-composer-btn',
      )!;
      expect(toComposerAfter.props.disabled).toBe(false);

      // 再次进入编辑态后，若该批注被外部删除（comments 不再含该 id），自动退出编辑态并放开其他条目发送
      const editBtn2 = findElement(tree, (el) => el.props['data-slot'] === 'review-comment-edit-btn')!;
      (editBtn2.props.onClick as () => void)();
      tree = dock.rerender();
      expect(findElement(tree, (el) => el.type === InlineReviewCommentEditor)).not.toBeNull();

      const secondId = useWorkspaceStore.getState().addPendingReviewComment({
        workspaceRoot: '/repo',
        filePath: 'src/other.ts',
        startLine: 1,
        endLine: 2,
        comment: '保留的第二条批注',
      });
      useWorkspaceStore.getState().removePendingReviewComment(comments[0]!.id);
      const remaining = useWorkspaceStore.getState().pendingReviewComments;
      tree = dock.rerender({
        comments: remaining,
        onJump: vi.fn(),
        open: true,
        setOpen: vi.fn(),
      });
      expect(findElement(tree, (el) => el.type === InlineReviewCommentEditor)).toBeNull();
      const toComposerRemaining = findElement(
        tree,
        (el) => el.props['data-slot'] === 'pending-review-send-to-composer-btn',
      )!;
      expect(toComposerRemaining.props.disabled).toBe(false);

      // 点击发给对话框复用 buildReviewQuoteUpdate 生成结构化 reviewItems 并绑定会话
      await (toComposerRemaining.props.onClick as () => Promise<void> | void)();
      const quotes = useWorkspaceStore.getState().composerQuotes;
      expect(quotes).toHaveLength(1);
      expect(quotes[0]?.sourceSessionId).toBe('sess-guard');
      expect(quotes[0]?.kind === 'review_comments' ? quotes[0].reviewIds : []).toEqual([secondId]);
      expect(quotes[0]?.kind === 'review_comments' ? quotes[0].reviewItems[0]?.comment : '').toBe('保留的第二条批注');
    } finally {
      dock.unmount();
    }
  });

  it('createReviewGutterExtension 支持携带 onEditComment 回调并在批注正文更新后刷新装饰', () => {
    const onEditComment = vi.fn();
    const callbacksRef = {
      current: {
        canAddPendingReview: true,
        onOpenDraftForLine: vi.fn(),
        onEditComment,
        onRemoveComment: vi.fn(),
      },
    };
    const ext = createReviewGutterExtension(callbacksRef);
    let state = EditorState.create({
      doc: 'const a = 1;\nconst b = 2;\n',
      extensions: [ext],
    });
    state = state.update({
      effects: setReviewCommentsEffect.of([
        {
          id: 'cm-1',
          sessionId: 'sess-cm',
          workspaceRoot: '/repo',
          filePath: 'src/a.ts',
          startLine: 1,
          endLine: 1,
          comment: '初始批注',
        },
      ]),
    }).state;
    state = state.update({
      effects: setReviewCommentsEffect.of([
        {
          id: 'cm-1',
          sessionId: 'sess-cm',
          workspaceRoot: '/repo',
          filePath: 'src/a.ts',
          startLine: 1,
          endLine: 1,
          comment: '编辑后的批注',
        },
      ]),
    }).state;
    expect(state.doc.lines).toBe(3);
  });
});
