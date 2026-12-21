// @vitest-environment node
/**
 * BUG 0174 纠偏交互与渲染回归测试：
 * 1. `DeliverablesCard` 与文件引用直插 API 将文件作为原子行内芯片精准插入当前光标之后，绝不入队顶部 `composerQuotes`；
 * 2. `shouldInsertLeadingSpaceBeforeRange` 覆盖文本节点与容器元素落点（恢复草稿后未点选编辑器/紧贴上一芯片）自动补前导空格；
 * 3. `ComposerAttachments` 彻底禁止顶部渲染遗留 `kind: 'file'` 芯片，粘贴图片仅在右侧 `composer-attachment-stack` 堆叠。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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

import { ComposerAttachments } from '@/features/composer/ComposerAttachments';
import {
  readDraft,
  registerActiveInlineChipInserter,
  resetComposerDraftStoreForTests,
  sessionDraftKey,
  updateDraft,
} from '@/features/composer/composerDraft';
import { insertFileReferenceIntoActiveComposer } from '@/features/composer/composerFileRef';
import {
  extractMentionsFromMarkup,
  markupToPlainPrompt,
} from '@/features/composer/composerTriggers';
import {
  insertChipIntoMarkupAtOffset,
  shouldInsertLeadingSpaceBeforeRange,
} from '@/features/composer/InlineRichEditor';
import { DeliverablesCard } from '@/features/right-side/board/DeliverablesCard';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

afterEach(() => {
  hookBridge.current = null;
  resetComposerDraftStoreForTests();
  useWorkspaceStore.getState().reset();
  useSessionStore.getState().reset();
  useConnectionStore.setState((prev) => ({ ...prev, activeNodeId: null }));
});

describe('BUG 0174 纠偏 · 文件引用直插光标后且顶部零文件展示', () => {
  it('DeliverablesCard 点击 @ 按钮通过活跃光标插入器精准插在句中光标之后，绝不写入顶部 composerQuotes', () => {
    useConnectionStore.setState((prev) => ({ ...prev, activeNodeId: 'node-local' }));
    useSessionStore.setState((prev) => ({ ...prev, activeSessionId: 'sess-caret' }));
    const draftKey = sessionDraftKey('node-local', 'sess-caret');

    // 模拟输入舱已处于句中光标位置：「请帮我检查|这段实现」（caret = 5）
    let markup = '请帮我检查这段实现';
    let caret = 5;
    updateDraft(draftKey, { markup });

    const unregister = registerActiveInlineChipInserter(draftKey, (payload) => {
      const next = insertChipIntoMarkupAtOffset(markup, caret, payload);
      markup = next.nextMarkup;
      caret = next.nextCaret;
      updateDraft(draftKey, { markup });
      return 'inserted';
    });

    try {
      const harness = mountHookHarness(hookBridge, DeliverablesCard, {
        paneIdx: 0,
        items: [
          {
            id: 'del-1',
            kind: 'markdown_doc',
            title: '设计稿',
            relativePath: 'docs/design.md',
            sizeLabel: '12 KB',
            createdAtLabel: '刚刚',
          },
        ],
      });

      const quoteBtn = findElement(
        harness.getTree(),
        (el) => el.type === 'button' && el.props['aria-label'] === '引用 设计稿',
      );
      expect(quoteBtn).not.toBeNull();
      (quoteBtn!.props.onClick as () => void)();

      expect(useWorkspaceStore.getState().composerQuotes).toHaveLength(0);
      expect(readDraft(draftKey).markup).toBe('请帮我检查 {{ref:file:docs/design.md|设计稿}} 这段实现');

      // 继续引用右侧多挂载图片文件：顺着新光标位置紧跟插入，无重复空格
      expect(
        insertFileReferenceIntoActiveComposer({
          filePath: 'assets/hero.png',
          mountAlias: 'VerdorDesktop',
        }),
      ).toBe(true);
      const finalMarkup = readDraft(draftKey).markup;
      expect(finalMarkup).toBe(
        '请帮我检查 {{ref:file:docs/design.md|设计稿}} {{ref:img:VerdorDesktop/assets/hero.png|hero.png}} 这段实现',
      );
      expect(markupToPlainPrompt(finalMarkup)).toBe(
        '请帮我检查 @docs/design.md @VerdorDesktop/assets/hero.png 这段实现',
      );
      expect(extractMentionsFromMarkup(finalMarkup)).toEqual([
        'docs/design.md',
        'VerdorDesktop/assets/hero.png',
      ]);
      expect(useWorkspaceStore.getState().composerQuotes).toHaveLength(0);
    } finally {
      unregister();
    }
  });

  it('shouldInsertLeadingSpaceBeforeRange 覆盖文本节点与容器元素落点，恢复草稿后直插不与正文或芯片粘连', () => {
    const textNodeNoSpace = { nodeType: 3, textContent: '先看下这个文件' } as unknown as Node;
    const textNodeWithSpace = { nodeType: 3, textContent: '先看下 ' } as unknown as Node;
    const chipNode = {
      nodeType: 1,
      dataset: { refKey: 'file:src/a.ts' },
      childNodes: [],
    } as unknown as Node;
    const containerAfterText = {
      nodeType: 1,
      childNodes: [textNodeNoSpace],
    } as unknown as Node;
    const containerAfterSpace = {
      nodeType: 1,
      childNodes: [textNodeWithSpace],
    } as unknown as Node;
    const containerAfterChip = {
      nodeType: 1,
      childNodes: [chipNode],
    } as unknown as Node;

    expect(shouldInsertLeadingSpaceBeforeRange({ startContainer: textNodeNoSpace, startOffset: 0 })).toBe(false);
    expect(shouldInsertLeadingSpaceBeforeRange({ startContainer: textNodeNoSpace, startOffset: 7 })).toBe(true);
    expect(shouldInsertLeadingSpaceBeforeRange({ startContainer: textNodeWithSpace, startOffset: 4 })).toBe(false);
    expect(shouldInsertLeadingSpaceBeforeRange({ startContainer: containerAfterText, startOffset: 1 })).toBe(true);
    expect(shouldInsertLeadingSpaceBeforeRange({ startContainer: containerAfterSpace, startOffset: 1 })).toBe(false);
    expect(shouldInsertLeadingSpaceBeforeRange({ startContainer: containerAfterChip, startOffset: 1 })).toBe(true);
  });

  it('ComposerAttachments 严禁在顶部渲染任何遗留 kind:file 芯片，粘贴图片仅在右侧堆叠', () => {
    const legacyFileHtml = renderToStaticMarkup(
      <ComposerAttachments
        quotes={[
          {
            id: 'legacy-1',
            kind: 'file' as unknown as 'code',
            filePath: 'README.md',
            label: '@README.md',
          },
        ]}
      />,
    );
    expect(legacyFileHtml).toBe('');

    const pastedImageHtml = renderToStaticMarkup(
      <ComposerAttachments
        externalFiles={[
          {
            id: 'img-1',
            kind: 'image',
            name: 'screenshot.png',
            sizeLabel: '42 KB',
            previewUrl: 'blob:test-img',
          },
        ]}
      />,
    );
    expect(pastedImageHtml).toContain('data-slot="composer-attachment-stack"');
    expect(pastedImageHtml).not.toContain('data-slot="composer-attachments-tray"');
    expect(pastedImageHtml).not.toContain('data-slot="composer-quote-chip"');
  });
});
