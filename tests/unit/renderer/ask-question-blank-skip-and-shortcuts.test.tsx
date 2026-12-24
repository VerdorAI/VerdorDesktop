import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Node 环境下代理 zustand.create 令 SSR 测试直接读取最新 store.getState()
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
  return {
    ...actual,
    create: createLive,
  };
});

import { BareShortcutIcons } from '@/components/common/ShortcutBadge';
import {
  AskUserQuestionCard,
  buildAskUserQuestionSubmission,
  buildBlankAskUserQuestionSubmission,
  createInitialAskQuestionDrafts,
  isSkippedAskQuestionAnswer,
  parseAskUserQuestionInput,
  parseAskUserQuestionReplyMessage,
} from '@/features/approval/index';
import { AskQuestionReplyReceipt } from '@/features/chat-timeline/MessageTurnParts';
import { getEditableShortcuts } from '@/features/settings/sections/ShortcutsSection';
import {
  ASK_QUESTION_SKIP_SHORTCUT_ID,
  DEFAULT_ASK_QUESTION_SKIP_COMBO,
  formatKeybindingTokens,
  matchesKeybinding,
} from '@/lib/keybindings';
import { useUiStore } from '@/stores/ui.store';

const twoQuestionsPayload = JSON.stringify({
  questions: [
    {
      header: '发布节奏',
      question: '本次版本更倾向采用哪种发布方式？',
      multiSelect: false,
      options: [
        { label: '先发预发布候选包（推荐）', description: '先灰度验证再打正式标' },
        { label: '直接发布正式版本', description: '校验通过后直接发行' },
      ],
    },
    {
      header: '补充备注',
      question: '是否有额外注意事项？',
      multiSelect: false,
      options: [],
    },
  ],
});

afterEach(() => {
  useUiStore.getState().resetAllCustomKeybindings();
});

describe('AskQuestion 空白跳过、仅总览显示跳过全部与无外层框裸快捷键图标', () => {
  it('buildAskUserQuestionSubmission 与 buildBlankAskUserQuestionSubmission 正确构造部分跳过与全部空白跳过载荷', () => {
    const parsed = parseAskUserQuestionInput('AskUserQuestion', twoQuestionsPayload)!;
    const drafts = createInitialAskQuestionDrafts(parsed);

    // 1. 全部空白跳过
    const blankSub = buildBlankAskUserQuestionSubmission(parsed, twoQuestionsPayload);
    expect(blankSub.allSkipped).toBe(true);
    expect(blankSub.answeredCount).toBe(0);
    expect(blankSub.skippedCount).toBe(2);
    expect(blankSub.answers).toEqual({
      '本次版本更倾向采用哪种发布方式？': '已跳过',
      '是否有额外注意事项？': '已跳过',
    });
    expect(blankSub.summaryText).toBe('已跳过全部问题');
    expect(blankSub.replyPrompt).toContain('【问答确认】');
    expect(blankSub.replyPrompt).toContain('1. 发布节奏：已跳过');
    expect(blankSub.replyPrompt).toContain('2. 补充备注：已跳过');

    const parsedBlankReply = parseAskUserQuestionReplyMessage(blankSub.replyPrompt);
    expect(parsedBlankReply?.allSkipped).toBe(true);
    expect(parsedBlankReply?.items).toEqual([
      { question: '发布节奏', answer: '已跳过', skipped: true },
      { question: '补充备注', answer: '已跳过', skipped: true },
    ]);

    // 2. 部分作答、部分跳过
    const partialDrafts = {
      ...drafts,
      [parsed.questions[0]!.id]: {
        selectedOptionIds: [parsed.questions[0]!.options[0]!.id],
        customEnabled: false,
        customText: '',
      },
    };
    const partialSub = buildAskUserQuestionSubmission(parsed, partialDrafts, twoQuestionsPayload);
    expect(partialSub.allSkipped).toBe(false);
    expect(partialSub.answeredCount).toBe(1);
    expect(partialSub.skippedCount).toBe(1);
    expect(partialSub.answers['本次版本更倾向采用哪种发布方式？']).toBe('先发预发布候选包');
    expect(partialSub.answers['是否有额外注意事项？']).toBe('已跳过');
    expect(isSkippedAskQuestionAnswer('已跳过')).toBe(true);
    expect(isSkippedAskQuestionAnswer('Skipped')).toBe(true);
    expect(isSkippedAskQuestionAnswer('先发预发布候选包')).toBe(false);

    const parsedPartialReply = parseAskUserQuestionReplyMessage(partialSub.replyPrompt);
    expect(parsedPartialReply?.allSkipped).toBeUndefined();
    expect(parsedPartialReply?.items[0]?.skipped).toBeUndefined();
    expect(parsedPartialReply?.items[1]?.skipped).toBe(true);
  });

  it('AskQuestionReplyReceipt 对全跳过与部分跳过回执渲染专属标题、微标与柔和跳过态', () => {
    const parsed = parseAskUserQuestionInput('AskUserQuestion', twoQuestionsPayload)!;
    const blankReply = parseAskUserQuestionReplyMessage(
      buildBlankAskUserQuestionSubmission(parsed, twoQuestionsPayload).replyPrompt,
    )!;
    const blankHtml = renderToStaticMarkup(
      <AskQuestionReplyReceipt reply={blankReply} railMode="semantic" />,
    );
    expect(blankHtml).toContain('已跳过问答');
    expect(blankHtml).toContain('全部跳过');
    expect(blankHtml).toContain('data-skipped="true"');

    const partialReply = parseAskUserQuestionReplyMessage(
      '【问答确认】\n1. 发布节奏：先发预发布候选包\n2. 补充备注：已跳过',
    )!;
    const partialHtml = renderToStaticMarkup(
      <AskQuestionReplyReceipt reply={partialReply} railMode="semantic" />,
    );
    expect(partialHtml).toContain('已确认问答');
    expect(partialHtml).toContain('已答 1 / 2 项');
    expect(partialHtml).toContain('data-skipped="true"');
  });

  it('逐题页底栏仅展示跳过与下一步且无「跳过全部」，总览页在双模式均展示「跳过全部」并允许空白提交', () => {
    const parsed = parseAskUserQuestionInput('AskUserQuestion', twoQuestionsPayload)!;

    // 逐题页：右下角有「跳过」与「下一题」，且均使用无外层框的裸快捷键图标（无 bg-current/15、无 bg-primary-foreground/15）
    const stepHtml = renderToStaticMarkup(
      <AskUserQuestionCard
        parsed={parsed}
        rawInputJson={twoQuestionsPayload}
        mode="turn"
        initialStep={0}
        onSubmit={async () => undefined}
      />,
    );
    expect(stepHtml).toContain('data-slot="ask-question-skip"');
    expect(stepHtml).toContain('data-slot="ask-question-next"');
    expect(stepHtml).toContain('data-slot="bare-shortcut-icons"');
    expect(stepHtml).not.toContain('data-slot="ask-question-skip-all"');
    expect(stepHtml).not.toContain('bg-current/15');
    expect(stepHtml).not.toContain('bg-primary-foreground/15');
    expect(stepHtml).not.toContain('<kbd');

    // 总览页（turn 模式，未传 onCancel 依然有「跳过全部」，且全空白提交按钮未禁用）
    const reviewTurnHtml = renderToStaticMarkup(
      <AskUserQuestionCard
        parsed={parsed}
        rawInputJson={twoQuestionsPayload}
        mode="turn"
        initialStep={2}
        onSubmit={async () => undefined}
      />,
    );
    expect(reviewTurnHtml).toContain('data-slot="ask-question-skip-all"');
    expect(reviewTurnHtml).toContain('跳过全部');
    expect(reviewTurnHtml).toContain('data-slot="ask-question-submit"');
    expect(reviewTurnHtml).toContain('空白跳过');
    expect(reviewTurnHtml).not.toMatch(/data-slot="ask-question-submit"[^>]*disabled=""/);
    expect(reviewTurnHtml).not.toContain('bg-primary-foreground/15');
  });

  it('BareShortcutIcons 无外层框渲染默认与自定义组合键，并实时响应设置页自定义覆盖', () => {
    const defaultHtml = renderToStaticMarkup(
      <BareShortcutIcons combo={DEFAULT_ASK_QUESTION_SKIP_COMBO} platform="mac" />,
    );
    expect(defaultHtml).toContain('data-slot="bare-shortcut-icons"');
    expect(defaultHtml).not.toContain('<kbd');
    expect(defaultHtml).not.toContain('rounded');
    expect(defaultHtml).not.toContain('border');
    // Shift + Enter 渲染 2 个 SVG 图标（ArrowBigUp + CornerDownLeft）
    expect(defaultHtml.match(/<svg/g)?.length).toBe(2);

    const tabHtml = renderToStaticMarkup(<BareShortcutIcons combo="tab" platform="mac" />);
    expect(tabHtml.match(/<svg/g)?.length).toBe(1);

    const modSHtml = renderToStaticMarkup(<BareShortcutIcons combo="mod+s" platform="mac" />);
    expect(modSHtml.match(/<svg/g)?.length).toBe(1);
    expect(modSHtml).toContain('>S<');

    // 在设置页清单中可查到 ask-question-skip 且默认值为 shift+enter
    const shortcuts = getEditableShortcuts();
    const skipDef = shortcuts.find((item) => item.id === ASK_QUESTION_SKIP_SHORTCUT_ID);
    expect(skipDef).toBeDefined();
    expect(skipDef?.group).toBe('editing');
    expect(skipDef?.defaultCombo).toBe('shift+enter');
    expect(skipDef?.editable).toBe(true);

    // 修改 uiStore 自定义快捷键后，AskUserQuestionCard 立即渲染新键位
    useUiStore.getState().setCustomKeybinding(ASK_QUESTION_SKIP_SHORTCUT_ID, 'mod+s');
    const parsed = parseAskUserQuestionInput('AskUserQuestion', twoQuestionsPayload)!;
    const customHtml = renderToStaticMarkup(
      <AskUserQuestionCard parsed={parsed} mode="turn" onSubmit={async () => undefined} />,
    );
    expect(customHtml).toContain('>S<');

    // 快捷键格式化与匹配兼容 tab / 方向键 / space
    expect(formatKeybindingTokens('shift+enter', true)).toEqual(['⇧', '↵']);
    expect(formatKeybindingTokens('tab', true)).toEqual(['⇥']);
    expect(formatKeybindingTokens('arrowright', true)).toEqual(['→']);
    expect(
      matchesKeybinding(
        { key: ' ', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false },
        'space',
        true,
      ),
    ).toBe(true);
  });
});
