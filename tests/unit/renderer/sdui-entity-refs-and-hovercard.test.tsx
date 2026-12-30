// @vitest-environment node
/**
 * GitHub 正文 `@username` 提及（纯文本本人高亮 + 用户状态浮卡）与 `#xxx` / `owner/repo#xxx` 引用
 * （跳过反引号与代码块 + 直接复用对话 `InlineLabel` / `LinkHoverCard` + 点击直达）单元测试
 * （严守 `spec/0003` 单文件 <= 400 行、零跳过、零模拟假数据）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const a = await vi.importActual<typeof import('react')>('react');
  const w: typeof a = {
    ...a,
    useState: ((...x: Parameters<typeof a.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...x) : a.useState(...x)) as typeof a.useState,
    useMemo: ((...x: Parameters<typeof a.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...x) : a.useMemo(...x)) as typeof a.useMemo,
    useCallback: ((...x: Parameters<typeof a.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...x) : a.useCallback(...x)) as typeof a.useCallback,
    useRef: ((...x: Parameters<typeof a.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...x) : a.useRef(...x)) as typeof a.useRef,
    useEffect: ((...x: Parameters<typeof a.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...x) : a.useEffect(...x)) as typeof a.useEffect,
    useLayoutEffect: ((...x: Parameters<typeof a.useLayoutEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...x) : a.useLayoutEffect(...x)) as typeof a.useLayoutEffect,
    useContext: ((...x: Parameters<typeof a.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...x) : a.useContext(...x)) as typeof a.useContext,
  };
  return { ...w, default: w };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((init?: unknown) => {
    if (typeof init !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(init as never);
    return Object.assign(
      (sel?: (s: unknown) => unknown) => (sel ? sel(store.getState()) : store.getState()),
      store,
    );
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import {
  getMarkdownProfileConfig,
  MarkdownEntityRefChip,
  MarkdownEntityRefContext,
  preprocessMarkdown,
  type MarkdownEntityRefContextValue,
} from '@/components/markdown';
import { InlineLabel, LinkHoverCard } from '@/features/link-preview';
import { changeRendererLanguage, rendererI18n } from '@/i18n';
import * as sduiContext from '@/features/plugins/sdui/primitives/context';
import {
  resetSduiEntityRefCachesForTests,
  SduiEntityRefProvider,
} from '@/features/plugins/sdui/primitives/SduiEntityRefProvider';
import { usePluginStore } from '@/stores/plugin.store';

function withEntityRefContext<T>(ctx: MarkdownEntityRefContextValue | null, fn: () => T): T {
  const refCtx = MarkdownEntityRefContext as unknown as {
    _currentValue: MarkdownEntityRefContextValue | null;
  };
  const prev = refCtx._currentValue;
  refCtx._currentValue = ctx;
  try {
    return fn();
  } finally {
    refCtx._currentValue = prev;
  }
}

describe('GitHub plugin-sdui @mentions and #xxx entity refs with shared InlineLabel & LinkHoverCard', () => {
  const origQueryPluginData = usePluginStore.getState().queryPluginData;

  beforeEach(async () => {
    await changeRendererLanguage('zh-CN');
    resetSduiEntityRefCachesForTests();
  });

  afterEach(() => {
    hookBridge.current = null;
    usePluginStore.setState({ queryPluginData: origQueryPluginData });
    resetSduiEntityRefCachesForTests();
  });

  it('transforms @user and #xxx/owner/repo#xxx in plugin-sdui while preserving code spans, fences, URLs, emails, and hex colors', () => {
    const profile = getMarkdownProfileConfig('plugin-sdui');
    const raw = [
      '请 @xiaolfeng 和 @alice 看看 #971 以及 VerdorAI/VerdorDaemon#42。',
      '代码里的 `@xiaolfeng` 和 `#971` 不应转换；邮箱 foo@bar.com、链接 https://github.com/a/b/issues/12#issuecomment-34 与色值 #ff00aa 也不应转换。',
      '```ts',
      '// @xiaolfeng fix #971',
      '```',
    ].join('\n');

    const { markdown } = preprocessMarkdown(raw, profile);
    expect(markdown).toContain('<verdor-entity-ref data-kind="user" data-target="xiaolfeng" data-label="@xiaolfeng"></verdor-entity-ref>');
    expect(markdown).toContain('<verdor-entity-ref data-kind="user" data-target="alice" data-label="@alice"></verdor-entity-ref>');
    expect(markdown).toContain('<verdor-entity-ref data-kind="entity" data-target="#971" data-label="#971"></verdor-entity-ref>');
    expect(markdown).toContain('<verdor-entity-ref data-kind="entity" data-target="VerdorAI/VerdorDaemon#42" data-label="VerdorAI/VerdorDaemon#42"></verdor-entity-ref>');
    expect(markdown).toContain('`@xiaolfeng`');
    expect(markdown).toContain('`#971`');
    expect(markdown).toContain('foo@bar.com');
    expect(markdown).toContain('https://github.com/a/b/issues/12#issuecomment-34');
    expect(markdown).toContain('#ff00aa');
    expect(markdown).toContain('// @xiaolfeng fix #971');

    // 非 plugin-sdui（如 chat-prose）绝不转换 @user / #xxx
    const chatRes = preprocessMarkdown('请 @xiaolfeng 看 #971', getMarkdownProfileConfig('chat-prose'));
    expect(chatRes.markdown).not.toContain('verdor-entity-ref');
  });

  it('highlights self @mention as clean inline text (not a Label), and reuses chat InlineLabel + LinkHoverCard for #xxx refs', () => {
    const onOpenEntity = vi.fn();
    const ctx: MarkdownEntityRefContextValue = {
      pluginId: 'verdor-github',
      viewerLogin: 'xiaolfeng',
      defaultRepo: 'momentstream/engineering-docs',
      peekUser: (login) =>
        login.toLowerCase() === 'xiaolfeng'
          ? {
              login: 'xiaolfeng',
              name: 'Xiao Lfeng',
              statusBusy: true,
              statusEmoji: '🎯',
              statusMessage: 'Deep focus',
              hydrated: true,
            }
          : null,
      resolveUser: vi.fn(async () => null),
      peekEntity: (repo, number) => {
        if (repo === 'momentstream/engineering-docs' && number === 971) {
          return {
            entityKind: 'pr',
            repo,
            number,
            title: 'docs(switchboard): async callback',
            state: 'open',
            stateLabel: '开放中',
            author: 'xiaolfeng',
            additions: 571,
            deletions: 0,
            labels: [{ name: 'docs' }],
            openViewId: 'pr-momentstream/engineering-docs#971',
          };
        }
        if (repo === 'VerdorAI/VerdorDaemon' && number === 42) {
          return {
            entityKind: 'pr',
            repo,
            number,
            title: 'feat(github): hovercard',
            state: 'merged',
            stateLabel: '已合并',
            openViewId: 'pr-VerdorAI/VerdorDaemon#42',
          };
        }
        return null;
      },
      resolveEntity: vi.fn(async () => null),
      onOpenEntity,
    };

    const renderWithCtx = (el: React.ReactElement) =>
      renderToStaticMarkup(
        React.createElement(
          I18nextProvider,
          { i18n: rendererI18n },
          React.createElement(MarkdownEntityRefContext.Provider, { value: ctx }, el),
        ),
      );

    // 1. @到自己高亮为纯行内文字（绝不做成边框/底色 Label），@别人不高亮
    const selfHtml = renderWithCtx(
      React.createElement(MarkdownEntityRefChip, { kind: 'user', target: 'xiaolfeng', label: '@xiaolfeng' }),
    );
    const otherHtml = renderWithCtx(
      React.createElement(MarkdownEntityRefChip, { kind: 'user', target: 'alice', label: '@alice' }),
    );
    expect(selfHtml).toContain('data-sdui-self-mention="true"');
    expect(selfHtml).toContain('text-[var(--verdor-amber)]');
    expect(selfHtml).not.toContain('verdor-inline-label');
    expect(selfHtml).not.toContain('background-color:');
    expect(selfHtml).not.toContain('border-color:');
    expect(otherHtml).not.toContain('data-sdui-self-mention="true"');

    // 2. #971 与跨仓 owner/repo#42 直接复用对话 InlineLabel（plugin 语义色 + 状态前导图标）
    const sameRepoHtml = renderWithCtx(
      React.createElement(MarkdownEntityRefChip, { kind: 'entity', target: '#971', label: '#971' }),
    );
    expect(sameRepoHtml).toContain('data-slot="inline-label"');
    expect(sameRepoHtml).toContain('verdor-inline-label--plugin');
    expect(sameRepoHtml).toContain('data-leading-icon="git-pull-request"');
    expect(sameRepoHtml).toContain('data-leading-icon-tone="success"');
    expect(sameRepoHtml).toContain('#971');

    const crossRepoHtml = renderWithCtx(
      React.createElement(MarkdownEntityRefChip, {
        kind: 'entity',
        target: 'VerdorAI/VerdorDaemon#42',
        label: 'VerdorAI/VerdorDaemon#42',
      }),
    );
    expect(crossRepoHtml).toContain('data-slot="inline-label"');
    expect(crossRepoHtml).toContain('data-leading-icon="git-merge"');
    expect(crossRepoHtml).toContain('data-leading-icon-tone="purple"');
    expect(crossRepoHtml).toContain('VerdorDaemon');
    expect(crossRepoHtml).toContain('data-slot="inline-label-ref-suffix"');
    expect(crossRepoHtml).toContain('#42');

    // 3. 验证组件树复用 LinkHoverCard（reference 模板卡片 + 点击直开 Sheet）与 InlineLabel
    const ChipEntry = (
      MarkdownEntityRefChip as unknown as {
        type: React.FC<{ kind: 'user' | 'entity'; target: string; label: string }>;
      }
    ).type;
    const entityEl = ChipEntry({ kind: 'entity', target: '#971', label: '#971' }) as React.ReactElement;
    const InnerEntityChip = (
      entityEl.type as unknown as { type: React.FC<{ target: string; label: string }> }
    ).type;

    const refHarness = withEntityRefContext(ctx, () =>
      mountHookHarness(hookBridge, InnerEntityChip, { target: '#971', label: '#971' }),
    );
    const hoverCardEl = findElement(refHarness.getTree(), (el) => el.type === LinkHoverCard);
    const inlineLabelEl = findElement(refHarness.getTree(), (el) => el.type === InlineLabel);
    expect(hoverCardEl).toBeTruthy();
    expect(inlineLabelEl).toBeTruthy();
    expect((hoverCardEl?.props.card as { template?: string; title?: string })?.template).toBe('reference');
    expect((hoverCardEl?.props.card as { title?: string })?.title).toBe('docs(switchboard): async callback');
    expect(hoverCardEl?.props.bareTrigger).toBe(true);

    const onLinkClick = hoverCardEl?.props.onLinkClick as
      | ((e: { button: number; preventDefault: () => void }) => void)
      | undefined;
    const preventDefault = vi.fn();
    onLinkClick?.({ button: 0, preventDefault });
    refHarness.unmount();

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(onOpenEntity).toHaveBeenCalledWith({
      repo: 'momentstream/engineering-docs',
      number: 971,
      entityKind: 'pr',
      title: 'docs(switchboard): async callback',
      openViewId: 'pr-momentstream/engineering-docs#971',
    });
  });

  it('resolves user:hovercard and entity:hovercard via SduiEntityRefProvider with pluginId and singleflight deduplication', async () => {
    const hostCtx = sduiContext.SduiHostContext as unknown as {
      _currentValue: sduiContext.SduiHostContextValue;
    };
    const prevHost = hostCtx._currentValue;
    hostCtx._currentValue = {
      pluginId: 'verdor-github',
      workspaceRoot: '/ws',
      sessionId: 's1',
      viewId: 'pr-momentstream/engineering-docs#971',
      slot: 'sheet',
      paneIdx: 0,
      edgeChrome: true,
      isSlotVisible: true,
    };
    const calls: string[] = [];
    usePluginStore.setState({
      queryPluginData: vi.fn(async (req) => {
        calls.push(req.dataKey);
        if (req.dataKey === 'user:hovercard') {
          return {
            notModified: false,
            etag: 'e1',
            staleAfterMs: 600000,
            errorMessage: '',
            errorReason: '',
            payloadJson: JSON.stringify({
              found: true,
              user: { login: 'bob', name: 'Bob', statusBusy: true, statusMessage: 'Reviewing PRs' },
            }),
          };
        }
        return {
          notModified: false,
          etag: 'e2',
          staleAfterMs: 300000,
          errorMessage: '',
          errorReason: '',
          payloadJson: JSON.stringify({
            found: true,
            entity: {
              entityKind: 'issue',
              repo: 'momentstream/engineering-docs',
              number: 100,
              title: 'Track API',
              state: 'open',
            },
          }),
        };
      }),
    });

    try {
      const provHarness = mountHookHarness(hookBridge, SduiEntityRefProvider, {
        viewerLogin: 'xiaolfeng',
        defaultRepo: 'momentstream/engineering-docs',
        userHovercardDataKey: 'user:hovercard',
        entityHovercardDataKey: 'entity:hovercard',
        children: React.createElement('div'),
      });
      const provTree = provHarness.getTree() as React.ReactElement<{ value: MarkdownEntityRefContextValue }>;
      const providerVal = provTree.props.value;
      expect(providerVal.pluginId).toBe('verdor-github');
      const u1 = await providerVal.resolveUser?.('bob');
      const u2 = await providerVal.resolveUser?.('bob');
      const e1 = await providerVal.resolveEntity?.('momentstream/engineering-docs', 100);
      expect(u1?.statusBusy).toBe(true);
      expect(u1?.statusMessage).toBe('Reviewing PRs');
      expect(u2?.login).toBe('bob');
      expect(e1?.title).toBe('Track API');
      expect(calls).toEqual(['user:hovercard', 'entity:hovercard']);
      provHarness.unmount();
    } finally {
      hostCtx._currentValue = prevHost;
    }
  });
});
