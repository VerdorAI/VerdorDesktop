import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return typeof selector === 'function' ? selector(state) : state;
    };
    Object.assign(useLiveStore, store);
    return useLiveStore;
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useSyncExternalStore: (subscribe, getSnapshot) =>
      hookBridge.current
        ? getSnapshot()
        : actual.useSyncExternalStore(subscribe, getSnapshot, getSnapshot),
    useDeferredValue: <T,>(value: T) =>
      hookBridge.current ? value : actual.useDeferredValue(value),
    useImperativeHandle: (ref, createHandle, deps) => {
      if (!hookBridge.current) {
        return actual.useImperativeHandle(ref, createHandle, deps);
      }
      if (typeof ref === 'function') {
        ref(createHandle());
      } else if (ref && typeof ref === 'object') {
        (ref as { current: unknown }).current = createHandle();
      }
    },
  };
  for (const key of [
    'useState',
    'useMemo',
    'useCallback',
    'useRef',
    'useEffect',
    'useLayoutEffect',
    'useContext',
  ] as const) {
    Object.assign(wrapped, {
      [key]: (...args: unknown[]) => {
        if (key === 'useLayoutEffect' && hookBridge.current) {
          return hookBridge.current.useEffect(
            args[0] as React.EffectCallback,
            args[1] as React.DependencyList | undefined,
          );
        }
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

import { normalizeSessionRuntimeState } from '@shared/types/index';
import {
  ComposerBar,
  InlineRichEditor,
  formatGhostSuggestionPreview,
  resolveEffectivePromptSuggestion,
  type ActivePromptSuggestion,
} from '@/features/composer/index';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const INITIAL_CONNECTION = useConnectionStore.getState();
const INITIAL_SESSION = useSessionStore.getState();

afterEach(() => {
  hookBridge.current = null;
  useConnectionStore.setState(INITIAL_CONNECTION, true);
  useSessionStore.setState(INITIAL_SESSION, true);
  vi.restoreAllMocks();
});

describe('normalizeSessionRuntimeState · promptSuggestion 双协议归一化', () => {
  it('同时兼容 camelCase 与 snake_case 并在缺省时安全回退空串', () => {
    const camel = normalizeSessionRuntimeState({
      revision: '4',
      promptSuggestion: '运行完整单元测试',
      promptSuggestionTurnId: 'turn-4',
    });
    expect(camel).toMatchObject({
      revision: '4',
      promptSuggestion: '运行完整单元测试',
      promptSuggestionTurnId: 'turn-4',
    });

    const snake = normalizeSessionRuntimeState({
      revision: '5',
      prompt_suggestion: '检查构建产物',
      prompt_suggestion_turn_id: 'turn-5',
    });
    expect(snake).toMatchObject({
      revision: '5',
      promptSuggestion: '检查构建产物',
      promptSuggestionTurnId: 'turn-5',
    });

    const empty = normalizeSessionRuntimeState({ revision: '6' });
    expect(empty?.promptSuggestion).toBe('');
    expect(empty?.promptSuggestionTurnId).toBe('');
  });
});

describe('resolveEffectivePromptSuggestion · 引擎原生优先与回顾兜底裁决', () => {
  it('引擎原生预测优先于 SessionRecap.nextActions，且 Esc 忽略后不立即回退打扰', () => {
    const native = resolveEffectivePromptSuggestion({
      mode: 'chat',
      lastCommittedTurnId: 'turn-2',
      nativeSuggestion: '  运行单元测试\n并检查类型  ',
      nativeTurnId: 'turn-2',
      recap: { throughTurnId: 'turn-2', nextActions: ['回顾建议 1'] },
    });
    expect(native).toEqual({
      text: '运行单元测试 并检查类型',
      source: 'native',
      key: 'native:turn-2:运行单元测试 并检查类型',
    });

    const afterEsc = resolveEffectivePromptSuggestion({
      mode: 'chat',
      lastCommittedTurnId: 'turn-2',
      nativeSuggestion: '  运行单元测试\n并检查类型  ',
      nativeTurnId: 'turn-2',
      recap: { throughTurnId: 'turn-2', nextActions: ['回顾建议 1'] },
      dismissedKey: native!.key,
    });
    expect(afterEsc).toBeNull();
  });

  it('无原生预测时自动兜底取最新轮次 recap.nextActions 首条非空项，并过滤旧轮次', () => {
    const fallback = resolveEffectivePromptSuggestion({
      mode: 'chat',
      lastCommittedTurnId: 'turn-3',
      nativeSuggestion: '',
      recap: { throughTurnId: 'turn-3', nextActions: ['   ', '继续验证桌面端打包'] },
    });
    expect(fallback).toEqual({
      text: '继续验证桌面端打包',
      source: 'recap',
      key: 'recap:turn-3:继续验证桌面端打包',
    });

    const staleNative = resolveEffectivePromptSuggestion({
      mode: 'chat',
      lastCommittedTurnId: 'turn-4',
      nativeSuggestion: '旧轮次原生预测',
      nativeTurnId: 'turn-3',
      recap: { throughTurnId: 'turn-3', nextActions: ['旧轮次回顾建议'] },
    });
    expect(staleNative).toBeNull();
  });

  it('非对话态、运行中、等待决策、阻塞门控、归档、队列编辑与禁用态一律隐藏', () => {
    const base = {
      mode: 'chat' as const,
      lastCommittedTurnId: 'turn-1',
      nativeSuggestion: '提交代码',
      nativeTurnId: 'turn-1',
    };
    expect(resolveEffectivePromptSuggestion({ ...base, mode: 'welcome' })).toBeNull();
    expect(resolveEffectivePromptSuggestion({ ...base, archived: true })).toBeNull();
    expect(resolveEffectivePromptSuggestion({ ...base, isTurnRunning: true })).toBeNull();
    expect(resolveEffectivePromptSuggestion({ ...base, isWaitingForDecision: true })).toBeNull();
    expect(resolveEffectivePromptSuggestion({ ...base, hasBlockingGate: true })).toBeNull();
    expect(resolveEffectivePromptSuggestion({ ...base, hasPendingContinuation: true })).toBeNull();
    expect(resolveEffectivePromptSuggestion({ ...base, isEditingQueueItem: true })).toBeNull();
    expect(resolveEffectivePromptSuggestion({ ...base, disabled: true })).toBeNull();
  });

  it('formatGhostSuggestionPreview 正常保留短文本并柔和截断超长文本', () => {
    expect(formatGhostSuggestionPreview('运行 pnpm test')).toBe('运行 pnpm test');
    const longText = '测'.repeat(160);
    const preview = formatGhostSuggestionPreview(longText, 20);
    expect(Array.from(preview).length).toBe(20);
    expect(preview.endsWith('…')).toBe(true);
  });
});

describe('InlineRichEditor & ComposerBar · Ghost Text 与 Tab / Esc 交互', () => {
  it('InlineRichEditor 在空草稿按普通 Tab 采纳预测且绝不自动提交；有内容或带修饰键时不误触发', () => {
    const EditorRender = (
      InlineRichEditor as unknown as {
        render: (
          props: React.ComponentProps<typeof InlineRichEditor>,
          ref: React.Ref<unknown>,
        ) => React.ReactElement | null;
      }
    ).render;
    const onSubmit = vi.fn();
    const onAcceptSuggestion = vi.fn(() => true);
    const onEscapeEmpty = vi.fn();

    const mounted = mountHookHarness(
      hookBridge,
      (props: React.ComponentProps<typeof InlineRichEditor>) => EditorRender(props, null),
      {
        draftMarkup: '',
        syncVersion: 0,
        mode: 'chat',
        onDraftMarkupChange: vi.fn(),
        onSubmit,
        onAcceptSuggestion,
        onEscapeEmpty,
      },
    );

    const editable = findElement(
      mounted.getTree(),
      (el) => el.props['data-slot'] === 'composer-inline-editor',
    )!;
    const onKeyDown = editable.props.onKeyDown as (event: Record<string, unknown>) => void;

    // 1. 普通 Tab 在空草稿时消费并阻止焦点切走，且不触发 onSubmit
    const tabPrevent = vi.fn();
    onKeyDown({
      key: 'Tab',
      shiftKey: false,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      preventDefault: tabPrevent,
      nativeEvent: { isComposing: false, keyCode: 9 },
    });
    expect(onAcceptSuggestion).toHaveBeenCalledTimes(1);
    expect(tabPrevent).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();

    // 2. Shift+Tab 不误采纳
    const shiftTabPrevent = vi.fn();
    onKeyDown({
      key: 'Tab',
      shiftKey: true,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      preventDefault: shiftTabPrevent,
      nativeEvent: { isComposing: false, keyCode: 9 },
    });
    expect(onAcceptSuggestion).toHaveBeenCalledTimes(1);
    expect(shiftTabPrevent).not.toHaveBeenCalled();

    // 3. 空草稿按 Escape 触发隐藏回调
    const escPrevent = vi.fn();
    onKeyDown({
      key: 'Escape',
      preventDefault: escPrevent,
      nativeEvent: { isComposing: false, keyCode: 27 },
    });
    expect(onEscapeEmpty).toHaveBeenCalledTimes(1);
    expect(escPrevent).toHaveBeenCalledTimes(1);

    // 4. 草稿非空时按 Tab 不再触发采纳
    mounted.rerender({
      draftMarkup: '用户已经输入了内容',
      syncVersion: 1,
      mode: 'chat',
      onDraftMarkupChange: vi.fn(),
      onSubmit,
      onAcceptSuggestion,
      onEscapeEmpty,
    });
    const nonEmptyEditable = findElement(
      mounted.getTree(),
      (el) => el.props['data-slot'] === 'composer-inline-editor',
    )!;
    const nonEmptyPrevent = vi.fn();
    (nonEmptyEditable.props.onKeyDown as (event: Record<string, unknown>) => void)({
      key: 'Tab',
      shiftKey: false,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      preventDefault: nonEmptyPrevent,
      nativeEvent: { isComposing: false, keyCode: 9 },
    });
    expect(onAcceptSuggestion).toHaveBeenCalledTimes(1);
    expect(nonEmptyPrevent).not.toHaveBeenCalled();
    mounted.unmount();
  });

  it('ComposerBar 空对话态渲染内联 Ghost Text 与 Tab 键帽并隐藏默认占位符，键入草稿或欢迎态自动隐藏', () => {
    useConnectionStore.setState((prev) => ({
      ...prev,
      connection: { ...prev.connection, status: 'connected' },
    }));

    const suggestion: ActivePromptSuggestion = {
      text: '运行 pnpm test 验证所有回归',
      source: 'native',
      key: 'native:turn-1:运行 pnpm test 验证所有回归',
    };

    const emptyChatHtml = renderToStaticMarkup(
      <ComposerBar
        mode="chat"
        sessionId="sess-ghost-1"
        draftMarkup=""
        onDraftMarkupChange={vi.fn()}
        promptSuggestion={suggestion}
      />,
    );
    expect(emptyChatHtml).toContain('data-slot="composer-ghost-suggestion"');
    expect(emptyChatHtml).toContain('data-suggestion-source="native"');
    expect(emptyChatHtml).toContain('运行 pnpm test 验证所有回归');
    expect(emptyChatHtml).toContain('data-slot="composer-ghost-tab-hint"');
    expect(emptyChatHtml).toContain('>Tab</kbd>');
    expect(emptyChatHtml).toContain('data-placeholder=""');

    const withDraftHtml = renderToStaticMarkup(
      <ComposerBar
        mode="chat"
        sessionId="sess-ghost-1"
        draftMarkup="手动输入中"
        onDraftMarkupChange={vi.fn()}
        promptSuggestion={suggestion}
      />,
    );
    expect(withDraftHtml).not.toContain('data-slot="composer-ghost-suggestion"');

    const welcomeHtml = renderToStaticMarkup(
      <ComposerBar
        mode="welcome"
        sessionId={null}
        draftMarkup=""
        onDraftMarkupChange={vi.fn()}
        promptSuggestion={suggestion}
      />,
    );
    expect(welcomeHtml).not.toContain('data-slot="composer-ghost-suggestion"');
  });
});
