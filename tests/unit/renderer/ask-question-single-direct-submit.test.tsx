import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  findElement,
  mountHookHarness,
  type HookDispatcher,
} from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useSyncExternalStore: (subscribe, getSnapshot, getServerSnapshot) =>
      hookBridge.current
        ? getSnapshot()
        : actual.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot),
  };
  for (const key of [
    'useState',
    'useMemo',
    'useCallback',
    'useRef',
    'useEffect',
    'useContext',
  ] as const) {
    Object.assign(wrapped, {
      [key]: (...args: unknown[]) => {
        const dispatcher = (hookBridge.current ?? actual) as unknown as Record<
          string,
          (...a: unknown[]) => unknown
        >;
        return Reflect.apply(dispatcher[key]!, dispatcher, args);
      },
    });
  }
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

import {
  AskUserQuestionCard,
  parseAskUserQuestionInput,
  type AskUserQuestionSubmission,
} from '@/features/approval/index';
import { useUiStore } from '@/stores/ui.store';

const singleChoicePayload = JSON.stringify({
  questions: [
    {
      header: '部署策略',
      question: '请选择本次发布的推进策略？',
      multiSelect: false,
      options: [
        { label: '先发预览验证（推荐）', description: '灰度观察后再正式发版' },
        { label: '直接正式发布', description: '跳过预览阶段' },
      ],
    },
  ],
});

const singleMultiPayload = JSON.stringify({
  questions: [
    {
      question: '接下来你想优先推进哪几项工作？',
      is_multi_select: true,
      options: ['(Recommended) 预写价目 PR', '更新飞书请审卡片', '同步总计划进展'],
    },
  ],
});

const singleFreeInputPayload = JSON.stringify({
  questions: [
    {
      question: '请补充本次发布的备注说明',
      multiSelect: false,
      options: [],
    },
  ],
});

function installMockWindow() {
  const listeners = new Map<string, Set<(event: KeyboardEvent) => void>>();
  const mockWindow = {
    addEventListener: (type: string, fn: (event: KeyboardEvent) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: (event: KeyboardEvent) => void) => {
      listeners.get(type)?.delete(fn);
    },
  };
  vi.stubGlobal('window', mockWindow);
  vi.stubGlobal('document', { activeElement: null });
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
    cb();
    return 0;
  });

  const dispatchKeyDown = (overrides: Partial<KeyboardEvent> & { key: string }) => {
    const event = {
      shiftKey: false,
      altKey: false,
      metaKey: false,
      ctrlKey: false,
      defaultPrevented: false,
      isComposing: false,
      preventDefault: vi.fn(),
      ...overrides,
    } as unknown as KeyboardEvent;
    for (const listener of listeners.get('keydown') ?? []) {
      listener(event);
    }
    return event;
  };

  return { dispatchKeyDown };
}

function findAllElements(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  acc: React.ReactElement<Record<string, unknown>>[] = [],
): React.ReactElement<Record<string, unknown>>[] {
  if (!node || typeof node !== 'object') return acc;
  if (Array.isArray(node)) {
    for (const child of node) findAllElements(child, predicate, acc);
    return acc;
  }
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (predicate(el)) acc.push(el);
  return findAllElements(el.props?.children as React.ReactNode, predicate, acc);
}

afterEach(() => {
  vi.unstubAllGlobals();
  useUiStore.getState().resetAllCustomKeybindings();
});

describe('AskUserQuestionCard 单题直提交与无总览模式', () => {
  it('单题模式不渲染步骤导航与总览页，左下展示带快捷键的「跳过全部」，右下展示提交按钮且未选禁用', () => {
    const parsedSingle = parseAskUserQuestionInput('AskUserQuestion', singleChoicePayload)!;
    const turnHtml = renderToStaticMarkup(
      <AskUserQuestionCard
        parsed={parsedSingle}
        rawInputJson={singleChoicePayload}
        mode="turn"
        initialStep={1}
        onSubmit={async () => undefined}
      />,
    );

    expect(turnHtml).toContain('data-single-question="true"');
    expect(turnHtml).toContain('data-active-step="0"');
    expect(turnHtml).toContain('data-review-step="false"');
    expect(turnHtml).not.toContain('data-slot="ask-question-stepper"');
    expect(turnHtml).not.toContain('data-slot="ask-question-review"');
    expect(turnHtml).not.toContain('总览确认');
    expect(turnHtml).not.toContain('查看总览');
    expect(turnHtml).not.toContain('data-slot="ask-question-next"');
    expect(turnHtml).not.toContain('data-slot="ask-question-skip"');
    expect(turnHtml).toContain('data-slot="ask-question-skip-all"');
    expect(turnHtml).toContain('跳过全部');
    expect(turnHtml).toContain('data-slot="bare-shortcut-icons"');
    expect(turnHtml).toContain('data-slot="ask-question-submit"');
    expect(turnHtml).toContain('提交回答');
    expect(turnHtml).toContain('选择选项后按 Enter 提交，也可直接跳过');
    expect(turnHtml).toMatch(/data-slot="ask-question-submit"[^>]*disabled=""/);

    const approvalHtml = renderToStaticMarkup(
      <AskUserQuestionCard
        parsed={parsedSingle}
        rawInputJson={singleChoicePayload}
        mode="approval"
        onSubmit={async () => undefined}
        onCancel={async () => undefined}
      />,
    );
    expect(approvalHtml).toContain('提交选择');
    expect(approvalHtml).toContain('跳过全部');

    const freeInputParsed = parseAskUserQuestionInput('AskUserQuestion', singleFreeInputPayload)!;
    const freeHtml = renderToStaticMarkup(
      <AskUserQuestionCard
        parsed={freeInputParsed}
        rawInputJson={singleFreeInputPayload}
        mode="turn"
        onSubmit={async () => undefined}
      />,
    );
    expect(freeHtml).toContain('输入说明按 Enter 提交，也可直接跳过');
    expect(freeHtml).toContain('按 Enter 提交，或按快捷键跳过');
  });

  it('单题单选题点击仅选中高亮不自动提交、支持换选，按 Enter 直接提交不跳总览', async () => {
    const { dispatchKeyDown } = installMockWindow();
    const submitted: AskUserQuestionSubmission[] = [];
    const parsed = parseAskUserQuestionInput('AskUserQuestion', singleChoicePayload)!;
    const harness = mountHookHarness(hookBridge, AskUserQuestionCard, {
      parsed,
      rawInputJson: singleChoicePayload,
      mode: 'turn',
      onSubmit: async (sub) => {
        submitted.push(sub);
      },
    });

    let tree = harness.getTree();
    // 未选时按 Enter 不触发提交（防误按）
    dispatchKeyDown({ key: 'Enter' });
    expect(submitted).toHaveLength(0);

    // 数字键 1 在单题单选中仅选中高亮，不直接提交、不跳总览
    dispatchKeyDown({ key: '1' });
    tree = harness.rerender();
    expect(submitted).toHaveLength(0);
    expect(
      findElement(tree, (el) => el.props['data-slot'] === 'ask-user-question-card')?.props[
        'data-review-step'
      ],
    ).toBe('false');
    expect(
      findElement(tree, (el) => el.props['data-slot'] === 'ask-question-submit')?.props.disabled,
    ).toBe(false);

    // 换选第 2 项后按 Enter 直接提交
    const options1 = findAllElements(tree, (el) => el.props['data-slot'] === 'ask-question-option');
    expect(options1).toHaveLength(2);
    (options1[1]!.props.onClick as () => void)();
    harness.rerender();
    expect(submitted).toHaveLength(0);

    const enterEvent = dispatchKeyDown({ key: 'Enter' });
    await Promise.resolve();
    expect(enterEvent.preventDefault).toHaveBeenCalled();
    expect(submitted).toHaveLength(1);
    expect(submitted[0]?.answers).toEqual({
      '请选择本次发布的推进策略？': '直接正式发布',
    });

    harness.unmount();
  });

  it('单题多选题勾选多项后按 Enter 直接提交，一键选推荐仅选中停留待确认', async () => {
    const { dispatchKeyDown } = installMockWindow();
    const submitted: AskUserQuestionSubmission[] = [];
    const parsed = parseAskUserQuestionInput('ask_question', singleMultiPayload)!;
    const harness = mountHookHarness(hookBridge, AskUserQuestionCard, {
      parsed,
      rawInputJson: singleMultiPayload,
      mode: 'turn',
      onSubmit: async (sub) => {
        submitted.push(sub);
      },
    });

    let tree = harness.getTree();
    // 一键选推荐：勾选推荐项并保持在单题页，不跳总览也不盲目提交
    const recBtn = findElement(
      tree,
      (el) => el.props['data-slot'] === 'ask-question-apply-recommended',
    );
    (recBtn!.props.onClick as () => void)();
    tree = harness.rerender();
    expect(submitted).toHaveLength(0);

    // 再额外勾选第 2 项，按 Enter 直接提交多项结果
    const options = findAllElements(tree, (el) => el.props['data-slot'] === 'ask-question-option');
    (options[1]!.props.onClick as () => void)();
    harness.rerender();

    dispatchKeyDown({ key: 'Enter' });
    await Promise.resolve();
    expect(submitted).toHaveLength(1);
    expect(submitted[0]?.answers).toEqual({
      '接下来你想优先推进哪几项工作？': '预写价目 PR、更新飞书请审卡片',
    });

    harness.unmount();
  });

  it('单题支持 Shift+Enter 一步空白跳过提交，且自定义输入框内按 Enter 直接提交', async () => {
    const { dispatchKeyDown } = installMockWindow();
    const skipped: AskUserQuestionSubmission[] = [];
    const parsed = parseAskUserQuestionInput('AskUserQuestion', singleFreeInputPayload)!;

    // 1. 全局 Shift+Enter 直接空白跳过提交
    const skipHarness = mountHookHarness(hookBridge, AskUserQuestionCard, {
      parsed,
      rawInputJson: singleFreeInputPayload,
      mode: 'turn',
      onSubmit: async (sub) => {
        skipped.push(sub);
      },
    });
    dispatchKeyDown({ key: 'Enter', shiftKey: true });
    await Promise.resolve();
    expect(skipped).toHaveLength(1);
    expect(skipped[0]?.allSkipped).toBe(true);
    skipHarness.unmount();

    // 2. 输入文本后在输入框内按 Enter 直接提交
    const customSubmitted: AskUserQuestionSubmission[] = [];
    const inputHarness = mountHookHarness(hookBridge, AskUserQuestionCard, {
      parsed,
      rawInputJson: singleFreeInputPayload,
      mode: 'turn',
      onSubmit: async (sub) => {
        customSubmitted.push(sub);
      },
    });
    let tree = inputHarness.getTree();
    const inputEl = findElement(
      tree,
      (el) => el.props['data-slot'] === 'ask-question-custom-input',
    );
    (inputEl!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '请同步更新变更日志' },
    });
    tree = inputHarness.rerender();

    const updatedInput = findElement(
      tree,
      (el) => el.props['data-slot'] === 'ask-question-custom-input',
    );
    const stopPropagation = vi.fn();
    const preventDefault = vi.fn();
    (updatedInput!.props.onKeyDown as (e: unknown) => void)({
      key: 'Enter',
      shiftKey: false,
      altKey: false,
      metaKey: false,
      ctrlKey: false,
      nativeEvent: { isComposing: false },
      preventDefault,
      stopPropagation,
    });
    await Promise.resolve();
    expect(preventDefault).toHaveBeenCalled();
    expect(stopPropagation).toHaveBeenCalled();
    expect(customSubmitted).toHaveLength(1);
    expect(customSubmitted[0]?.answers).toEqual({
      '请补充本次发布的备注说明': '请同步更新变更日志',
    });

    inputHarness.unmount();
  });

  it('approval 模式单题按下 Shift+Enter 或点击「跳过全部」时统一触发 onCancel', async () => {
    const { dispatchKeyDown } = installMockWindow();
    const onCancel = vi.fn(async () => undefined);
    const onSubmit = vi.fn(async () => undefined);
    const parsed = parseAskUserQuestionInput('AskUserQuestion', singleChoicePayload)!;
    const harness = mountHookHarness(hookBridge, AskUserQuestionCard, {
      parsed,
      rawInputJson: singleChoicePayload,
      mode: 'approval',
      onSubmit,
      onCancel,
    });

    dispatchKeyDown({ key: 'Enter', shiftKey: true });
    await Promise.resolve();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
    harness.unmount();
  });
});
