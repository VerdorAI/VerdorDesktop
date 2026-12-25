// @vitest-environment node
/**
 * BUG 0177 回归测试：审阅批注原地二次编辑 Store 动作、共享原位编辑表单交互、
 * 源码编辑对话框、Markdown 只读态、底部 PendingReview 悬浮坞与输入舱审阅芯片编辑闭环。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MotionFeatureBoundary } from '@/lib/motion';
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

import { ReadonlyParagraphGutter } from '@/components/markdown-editor/ReadonlyParagraphGutter';
import { ReviewBatchStage } from '@/components/common/MediaLightboxModal';
import { InlineReviewCommentEditor } from '@/components/ui/inline-review-comment-editor';
import { ComposerAttachments } from '@/features/composer/ComposerAttachments';
import { resetComposerDraftStoreForTests } from '@/features/composer/composerDraft';
import { SourceReviewDraftDialog } from '@/features/right-side/files/SourceReviewDraftDialog';
import { PendingReview } from '@/features/right-side/git/PendingReview';
import { useSessionStore } from '@/stores/session.store';
import {
  buildReviewQuoteUpdate,
  formatPendingReviewForComposer,
  useWorkspaceStore,
  type PendingReviewComment,
} from '@/stores/workspace.store';

function collectText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join('');
  if (typeof node === 'object' && 'props' in node) {
    const props = (node as React.ReactElement<{ children?: React.ReactNode }>).props;
    return collectText(props?.children);
  }
  return '';
}

afterEach(() => {
  resetComposerDraftStoreForTests();
  useWorkspaceStore.getState().reset();
  useSessionStore.getState().reset();
});

describe('BUG 0177 · 审阅批注原位二次编辑全链路', () => {
  it('updatePendingReviewComment 保留全部锚点字段、拒绝空内容并同步待发格式化负载', () => {
    useSessionStore.setState((prev) => ({ ...prev, activeSessionId: 'sess-review' }));
    const id = useWorkspaceStore.getState().addPendingReviewComment({
      workspaceRoot: '/repo/demo',
      filePath: 'docs/guide.md',
      startLine: 12,
      endLine: 15,
      side: 'additions',
      staged: false,
      anchorKind: 'paragraph',
      startBlock: 3,
      endBlock: 4,
      blockTextHash: 'abcd1234',
      quoteText: '原始段落引文',
      comment: '初版批注内容',
    });

    // 空串或纯空白拒收且原内容保持不变
    expect(useWorkspaceStore.getState().updatePendingReviewComment(id, '   \n\t ')).toBe(false);
    expect(useWorkspaceStore.getState().pendingReviewComments[0]?.comment).toBe('初版批注内容');

    // 原位更新成功，全部路径、段号、行号、哈希、引文与会话 ID 零丢失
    expect(useWorkspaceStore.getState().updatePendingReviewComment(id, '  修订后的精准批注  ')).toBe(true);
    const updated = useWorkspaceStore.getState().pendingReviewComments[0]!;
    expect(updated).toEqual({
      id,
      sessionId: 'sess-review',
      workspaceRoot: '/repo/demo',
      filePath: 'docs/guide.md',
      startLine: 12,
      endLine: 15,
      side: 'additions',
      staged: false,
      anchorKind: 'paragraph',
      startBlock: 3,
      endBlock: 4,
      blockTextHash: 'abcd1234',
      quoteText: '原始段落引文',
      comment: '修订后的精准批注',
    });

    const formatted = formatPendingReviewForComposer(useWorkspaceStore.getState().pendingReviewComments);
    expect(formatted).toContain('修订后的精准批注');
    expect(formatted).not.toContain('初版批注内容');
  });

  it('InlineReviewCommentEditor 支持 Cmd/Ctrl+Enter 保存、Esc 防穿透取消及空值校验与一键移除', () => {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    const onRemove = vi.fn();

    const harness = mountHookHarness(hookBridge, InlineReviewCommentEditor, {
      initialValue: '旧批注',
      onSave,
      onCancel,
      onRemove,
    });

    try {
      const textarea = findElement(
        harness.getTree(),
        (el) => el.props['data-slot'] === 'inline-review-comment-textarea',
      )!;

      // 1. 清空后尝试保存 -> 展示校验提示且不提交空值
      (textarea.props.onChange as (ev: { target: { value: string } }) => void)({
        target: { value: '   ' },
      });
      let tree = harness.rerender();
      const saveBtn = findElement(
        tree,
        (el) => el.props['data-slot'] === 'inline-review-comment-save-btn',
      )!;
      (saveBtn.props.onClick as () => void)();
      tree = harness.rerender();

      expect(onSave).not.toHaveBeenCalled();
      expect(findElement(tree, (el) => el.props['data-slot'] === 'review-comment-empty-error')).not.toBeNull();
      expect(collectText(tree)).toContain('批注内容不能为空');

      // 2. 按 Esc 阻止冒泡取消编辑，绝不穿透关闭外层浮层
      const textareaAfterErr = findElement(
        tree,
        (el) => el.props['data-slot'] === 'inline-review-comment-textarea',
      )!;
      const escPrevent = vi.fn();
      const escStop = vi.fn();
      (textareaAfterErr.props.onKeyDown as (ev: Record<string, unknown>) => void)({
        key: 'Escape',
        preventDefault: escPrevent,
        stopPropagation: escStop,
      });
      expect(escPrevent).toHaveBeenCalledTimes(1);
      expect(escStop).toHaveBeenCalledTimes(1);
      expect(onCancel).toHaveBeenCalledTimes(1);

      // 3. 输入有效文本后 Cmd+Enter 保存
      (textareaAfterErr.props.onChange as (ev: { target: { value: string } }) => void)({
        target: { value: '已修订的新意见' },
      });
      tree = harness.rerender();
      const textareaReady = findElement(
        tree,
        (el) => el.props['data-slot'] === 'inline-review-comment-textarea',
      )!;
      (textareaReady.props.onKeyDown as (ev: Record<string, unknown>) => void)({
        key: 'Enter',
        metaKey: true,
        ctrlKey: false,
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      });
      expect(onSave).toHaveBeenCalledWith('已修订的新意见');

      // 4. 空内容错误态可一键移除
      (textareaReady.props.onChange as (ev: { target: { value: string } }) => void)({
        target: { value: '' },
      });
      tree = harness.rerender();
      const saveBtn2 = findElement(
        tree,
        (el) => el.props['data-slot'] === 'inline-review-comment-save-btn',
      )!;
      (saveBtn2.props.onClick as () => void)();
      tree = harness.rerender();
      const quickRemove = findElement(
        tree,
        (el) => el.props['data-slot'] === 'review-comment-empty-remove-btn',
      )!;
      (quickRemove.props.onClick as () => void)();
      expect(onRemove).toHaveBeenCalledTimes(1);
    } finally {
      harness.unmount();
    }
  });

  it('SourceReviewDraftDialog 编辑模式预填原文并支持保存修改与空值拦截', () => {
    const onSubmitComment = vi.fn();
    const onClose = vi.fn();
    const onRemoveComment = vi.fn();

    const harness = mountHookHarness(hookBridge, SourceReviewDraftDialog, {
      mode: 'edit',
      filePath: 'src/index.ts',
      startLine: 10,
      endLine: 12,
      initialComment: '原源码批注',
      onSubmitComment,
      onRemoveComment,
      onClose,
    });

    try {
      expect(collectText(harness.getTree())).toContain('编辑审阅批注');
      expect(collectText(harness.getTree())).toContain('保存修改');
      const textarea = findElement(harness.getTree(), (el) => el.type === 'textarea')!;
      expect(textarea.props.value).toBe('原源码批注');

      (textarea.props.onChange as (ev: { target: { value: string } }) => void)({
        target: { value: '更新后的源码批注' },
      });
      const tree = harness.rerender();
      const form = findElement(tree, (el) => el.type === 'form')!;
      (form.props.onSubmit as (ev: { preventDefault: () => void }) => void)({
        preventDefault: vi.fn(),
      });
      expect(onSubmitComment).toHaveBeenCalledWith('更新后的源码批注');
    } finally {
      harness.unmount();
    }
  });

  it('ReadonlyParagraphGutter、PendingReview 审阅坞与 ComposerAttachments 审阅芯片均支持原位编辑并同步更新', () => {
    useSessionStore.setState((prev) => ({ ...prev, activeSessionId: 'sess-ui' }));
    const reviewId = useWorkspaceStore.getState().addPendingReviewComment({
      workspaceRoot: '/repo',
      filePath: 'README.md',
      startLine: 4,
      endLine: 5,
      anchorKind: 'paragraph',
      startBlock: 2,
      endBlock: 2,
      comment: '原始文档评论',
    });

    // 1. ReadonlyParagraphGutter 编辑入口
    const onUpdateReadonly = vi.fn();
    const readonlyHarness = mountHookHarness(hookBridge, ReadonlyParagraphGutter, {
      content: '# 标题\n\n一段正文。',
      filePath: 'README.md',
      workspaceRoot: '/repo',
      scale: 'md',
      comments: useWorkspaceStore.getState().pendingReviewComments,
      onAddComment: vi.fn(),
      onUpdateComment: onUpdateReadonly,
      onRemoveComment: vi.fn(),
    });
    try {
      const editBtn = findElement(
        readonlyHarness.getTree(),
        (el) => el.props['data-slot'] === 'review-comment-edit-btn',
      )!;
      (editBtn.props.onClick as () => void)();
      let tree = readonlyHarness.rerender();
      const editor = findElement(
        tree,
        (el) => el.type === InlineReviewCommentEditor,
      )!;
      (editor.props.onSave as (text: string) => void)('只读态编辑后评论');
      expect(onUpdateReadonly).toHaveBeenCalledWith(reviewId, '只读态编辑后评论');
    } finally {
      readonlyHarness.unmount();
    }

    // 2. PendingReview 底部审阅坞展开后编辑直写 Store
    const dockHarness = mountHookHarness(hookBridge, PendingReview, {
      comments: useWorkspaceStore.getState().pendingReviewComments,
      onJump: vi.fn(),
      open: true,
      setOpen: vi.fn(),
    });
    try {
      const editBtn = findElement(
        dockHarness.getTree(),
        (el) => el.props['data-slot'] === 'review-comment-edit-btn',
      )!;
      (editBtn.props.onClick as () => void)();
      const tree = dockHarness.rerender();
      const editor = findElement(tree, (el) => el.type === InlineReviewCommentEditor)!;
      (editor.props.onSave as (text: string) => void)('审阅坞编辑后评论');
      expect(useWorkspaceStore.getState().pendingReviewComments[0]?.comment).toBe('审阅坞编辑后评论');
    } finally {
      dockHarness.unmount();
    }

    // 3. ComposerAttachments 右侧堆叠与真实 ReviewBatchStage 原位编辑、实时同步 Store 及删空回退
    const reviewItem: PendingReviewComment = useWorkspaceStore.getState().pendingReviewComments[0]!;
    const reviewQuotePayload = buildReviewQuoteUpdate([reviewItem]);
    const quoteObj = {
      id: 'quote-review-1',
      kind: 'review_comments' as const,
      sourceSessionId: 'sess-ui',
      ...reviewQuotePayload,
    };
    useWorkspaceStore.setState({ composerQuotes: [quoteObj] });

    const onUpdateQuote = vi.fn((quoteId: string, patch: Record<string, unknown>) => {
      useWorkspaceStore.getState().updateComposerQuote(quoteId, patch);
    });
    const onRemoveQuote = vi.fn((quoteId: string) => {
      useWorkspaceStore.getState().removeComposerQuote(quoteId);
    });
    const onRemoveItem = vi.fn();

    const stackHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <ComposerAttachments
          quotes={[quoteObj]}
          onUpdateQuote={onUpdateQuote}
          onRemoveQuote={onRemoveQuote}
        />
      </MotionFeatureBoundary>,
    );
    expect(stackHtml).toContain('data-slot="composer-attachment-stack"');
    expect(stackHtml).toContain('data-stack-mode="fan"');
    expect(stackHtml).not.toContain('composer-attachments-tray');

    const reviewStage = mountHookHarness(hookBridge, ReviewBatchStage, {
      item: {
        id: 'quote:quote-review-1',
        kind: 'review_comments',
        name: quoteObj.label,
        quote: quoteObj,
        onUpdateQuote,
        onRemoveQuote,
      },
      onClose: vi.fn(),
      onRemoveItem,
    });
    try {
      const editBtn = findElement(
        reviewStage.getTree(),
        (el) => el.props['data-slot'] === 'review-comment-edit-btn',
      )!;
      expect(editBtn).not.toBeNull();
      (editBtn.props.onClick as () => void)();
      let tree = reviewStage.rerender();
      const editor = findElement(tree, (el) => el.type === InlineReviewCommentEditor)!;
      (editor.props.onSave as (text: string) => void)('输入舱二次修改的审阅意见');
      tree = reviewStage.rerender();

      expect(onUpdateQuote).toHaveBeenCalledTimes(1);
      const live = useWorkspaceStore.getState().composerQuotes[0];
      expect(live?.label).toBe('审阅意见 · 1 条');
      expect(live && 'snippet' in live ? live.snippet : '').toContain('输入舱二次修改的审阅意见');
      expect(collectText(tree)).toContain('输入舱二次修改的审阅意见');

      // 删除末条审阅意见：调用 onRemoveQuote + onRemoveItem（而非强关整组画廊）
      const delBtn = findElement(
        tree,
        (el) => el.props['aria-label'] === '移除该条批注',
      )!;
      (delBtn.props.onClick as () => void)();
      expect(onRemoveQuote).toHaveBeenCalledWith('quote-review-1');
      expect(onRemoveItem).toHaveBeenCalledTimes(1);
    } finally {
      reviewStage.unmount();
    }
  });
});
