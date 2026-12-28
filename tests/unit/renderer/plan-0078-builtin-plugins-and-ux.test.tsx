// @vitest-environment node
/**
 * `plan/0078` Wave 3B & 4.3 回归测试：
 * - `PLUGIN_RUNTIME_KIND_BUILTIN` 归一化、「内置」展示、开关透传与隐藏卸载；
 * - 通用插件凭据治理区块（`PluginSecretsSection` / `MarketRSide`）：保存、清除与零明文回显；
 * - 移除 GitHub 硬编码 + 通用插件裸 URL 两阶段自动转义（含显式别名保留）；
 * - `context.mention@v1` 归位至 `#`（`HashMentionPopover`），`@`（`MentionPopover`）不混入插件项。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  normalizePluginInfo,
  normalizePluginRuntimeKind,
  normalizePluginSecretKeyStatus,
  type PluginInfoDto,
  type PluginLinkPatternRule,
  type PluginMentionCandidateDto,
} from '@shared/types/index';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';
import { makeCard } from './helpers/link-preview-fixtures';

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
    useImperativeHandle: ((ref: React.Ref<unknown> | undefined, init: () => unknown) => {
      if (ref && typeof ref === 'object' && 'current' in ref) (ref as { current: unknown }).current = init();
    }) as typeof actual.useImperativeHandle,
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

import { HashMentionPopover, type HashMentionPopoverProps } from '@/features/composer/HashMentionPopover';
import { MentionPopover, type MentionPopoverProps } from '@/features/composer/MentionPopover';
import {
  LinkPreviewCache,
  SmartThreadLink,
  classifyLinkTarget,
  isBareUrlLabelText,
  resolveLabelPresentation,
} from '@/features/link-preview';
import {
  extractPluginSecretKeys,
  formatPluginSecretKeyLabel,
  formatRuntimeKindLabel,
} from '@/features/market/marketHelpers';
import { MarketRSide } from '@/features/market/MarketRSide';
import { PluginSecretsSection } from '@/features/market/PluginSecretsSection';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

async function flushMicrotasks(turns = 4): Promise<void> {
  for (let i = 0; i < turns; i += 1) await Promise.resolve();
}

function makeBuiltinGithubPlugin(overrides: Partial<PluginInfoDto> = {}): PluginInfoDto {
  return {
    pluginId: 'verdor-github',
    displayName: 'GitHub',
    version: '0.1.0',
    description: '连接 GitHub 仓库的 Pull Request、Issue 与 CI 检查状态。',
    source: 'builtin',
    workspaceRoot: '',
    runtimeKind: 'builtin',
    state: 'disabled',
    trusted: true,
    enabled: false,
    manifestHash: 'sha256:builtin-gh',
    lastError: '',
    abilitiesProvides: ['ai.tools@v1', 'link.card@v1', 'context.mention@v1'],
    abilitiesUses: ['host.http@v1', 'host.secret@v1'],
    permissions: ['network:api.github.com', 'secret:github_token', 'storage:own'],
    grantedPermissions: ['network:api.github.com', 'secret:github_token', 'storage:own'],
    grantRevision: 1,
    pendingSensitivePermissions: [],
    requiresPermissionReview: false,
    slashCommands: ['/verdor-github:pr'],
    supportsMention: true,
    supportsCommitMessage: true,
    tools: [],
    links: [{ id: 'verdor-github-pr', patterns: ['https://github.com/{owner}/{repo}/pull/{number}'], icon: 'GitPullRequest' }],
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetVerdorClientForTests();
  usePluginStore.getState().reset();
  useWorkspaceStore.getState().reset();
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
});

describe('plan/0078 · Wave 3B 内置插件治理、凭据区、裸 URL 转义与 # 归位', () => {
  it('归一化 PLUGIN_RUNTIME_KIND_BUILTIN 与凭据状态，并透传内置插件开关', async () => {
    expect(normalizePluginRuntimeKind('PLUGIN_RUNTIME_KIND_BUILTIN')).toBe('builtin');
    expect(normalizePluginRuntimeKind('BUILTIN')).toBe('builtin');
    expect(normalizePluginRuntimeKind(5)).toBe('builtin');
    expect(formatRuntimeKindLabel('builtin')).toBe('内置');

    const normalized = normalizePluginInfo({
      pluginId: 'verdor-github',
      displayName: 'GitHub',
      source: 'PLUGIN_SOURCE_KIND_BUILTIN',
      runtimeKind: 'PLUGIN_RUNTIME_KIND_BUILTIN',
      trusted: true,
      enabled: false,
    });
    expect(normalized.runtimeKind).toBe('builtin');
    expect(normalized.source).toBe('builtin');
    expect(
      normalizePluginSecretKeyStatus({ key: 'github_token', configured: true, updated_unix_ms: '1735000000000' }),
    ).toEqual({ key: 'github_token', configured: true, updatedUnixMs: 1735000000000 });

    const setPluginTrustMock = vi.fn(async () => makeBuiltinGithubPlugin({ enabled: true, state: 'ready' }));
    setVerdorClientForTests({
      setPluginTrust: setPluginTrustMock,
      listPlugins: vi.fn(async () => ({ plugins: [makeBuiltinGithubPlugin({ enabled: true })], pluginsEnabled: true })),
    } as unknown as VerdorClient);

    const updated = await usePluginStore.getState().setPluginTrust({
      pluginId: 'verdor-github',
      manifestHash: 'sha256:builtin-gh',
      trusted: true,
      enabled: true,
      grantedPermissions: ['network:api.github.com', 'secret:github_token'],
    });
    expect(updated?.enabled).toBe(true);
    expect(setPluginTrustMock).toHaveBeenCalledWith(
      expect.objectContaining({ pluginId: 'verdor-github', trusted: true, enabled: true }),
    );
  });

  it('PluginSecretsSection 与 MarketRSide 渲染内置标签、隐藏卸载并零明文回显保存/清除', async () => {
    const plugin = makeBuiltinGithubPlugin({ readmeRelPath: 'README.md' });
    expect(extractPluginSecretKeys(plugin.permissions)).toEqual(['github_token']);
    expect(formatPluginSecretKeyLabel('github_token')).toBe('GitHub 访问令牌');

    usePluginStore.setState({ plugins: [plugin] });
    const detailHtml = renderToStaticMarkup(
      React.createElement(MarketRSide, {
        selection: { kind: 'plugin', pluginId: 'verdor-github' },
        workspaceRoot: '/repo',
        wideRead: false,
        isMobile: false,
        onToggleWideRead: () => {},
        onClose: () => {},
        onSelect: () => {},
      }),
    );
    expect(detailHtml).toContain('内置');
    expect(detailHtml).toContain('data-slot="market-plugin-secrets"');
    expect(detailHtml).toContain('data-secret-key="github_token"');
    expect(detailHtml).toContain('GitHub 访问令牌');
    expect(detailHtml).not.toContain('(github_token)');
    expect(detailHtml).not.toContain('README.md');
    expect(detailHtml).not.toContain('data-slot="market-plugin-uninstall-trigger"');
    expect(detailHtml).not.toContain('data-slot="market-plugin-bottom-actions"');

    const getStatusMock = vi.fn(async () => ({
      keys: [{ key: 'github_token', configured: false, updatedUnixMs: 0 }],
    }));
    const setSecretsMock = vi.fn(
      async (req: { setValues?: Record<string, string>; deleteKeys?: string[] }) => ({
        keys: [
          {
            key: 'github_token',
            configured: Boolean(req.setValues?.github_token) && !(req.deleteKeys ?? []).includes('github_token'),
            updatedUnixMs: Date.now(),
          },
        ],
      }),
    );
    setVerdorClientForTests({
      getPluginSecretStatus: getStatusMock,
      setPluginSecrets: setSecretsMock,
    } as unknown as VerdorClient);

    const harness = mountHookHarness(hookBridge, PluginSecretsSection, { plugin, workspaceRoot: '/repo' });
    await flushMicrotasks();
    harness.rerender();

    expect(getStatusMock).toHaveBeenCalledWith({ pluginId: 'verdor-github', workspaceRoot: '/repo' });
    const inputEl = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'plugin-secret-input');
    expect(inputEl?.props.type).toBe('password');
    expect(inputEl?.props.value).toBe('');

    (inputEl?.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'ghp_super_secret_token_value' },
    });
    harness.rerender();

    const saveBtn = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'plugin-secret-save');
    (saveBtn?.props.onClick as () => void)();
    await flushMicrotasks();
    harness.rerender();

    expect(setSecretsMock).toHaveBeenCalledWith({
      pluginId: 'verdor-github',
      workspaceRoot: '/repo',
      setValues: { github_token: 'ghp_super_secret_token_value' },
    });
    expect(
      findElement(harness.getTree(), (el) => el.props['data-slot'] === 'plugin-secret-input')?.props.value,
    ).toBe('');
    expect(
      findElement(harness.getTree(), (el) => el.props['data-slot'] === 'plugin-secret-status')?.props['data-configured'],
    ).toBe('true');

    const clearBtn = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'plugin-secret-clear');
    (clearBtn?.props.onClick as () => void)();
    await flushMicrotasks();
    harness.rerender();

    expect(setSecretsMock).toHaveBeenLastCalledWith({
      pluginId: 'verdor-github',
      workspaceRoot: '/repo',
      deleteKeys: ['github_token'],
    });
    expect(
      findElement(harness.getTree(), (el) => el.props['data-slot'] === 'plugin-secret-status')?.props['data-configured'],
    ).toBe('false');
  });

  it('通用插件裸 URL 自动两阶段转义并保留显式别名，关闭插件规则时 GitHub 退回外链', () => {
    const prUrl = 'https://github.com/momentstream/billing-service/pull/251';
    const commitUrl = 'https://github.com/momentstream/billing-service/commit/951e094abcdef1234';
    const rules: PluginLinkPatternRule[] = [
      {
        pluginId: 'verdor-github',
        ruleId: 'verdor-github-pr',
        patterns: [
          'https://github.com/{owner}/{repo}/pull/{number}',
          'https://github.com/{owner}/{repo}/pull/{number}/*',
          'http://github.com/{owner}/{repo}/pull/{number}',
        ],
        icon: 'GitPullRequest',
      },
      { pluginId: 'verdor-github', ruleId: 'verdor-github-commit', patterns: ['https://github.com/{owner}/{repo}/commit/{sha}'], icon: 'GitCommitHorizontal' },
    ];

    expect(classifyLinkTarget(prUrl).kind).toBe('web_og');
    expect(isBareUrlLabelText(prUrl, prUrl)).toBe(true);
    expect(isBareUrlLabelText(`<${prUrl}>`, prUrl)).toBe(true);
    expect(isBareUrlLabelText(`${prUrl}/`, prUrl)).toBe(true);
    expect(isBareUrlLabelText('计价重构 PR', prUrl)).toBe(false);

    const prRoute = classifyLinkTarget(prUrl, { pluginLinkRules: rules });
    const commitRoute = classifyLinkTarget(commitUrl, { pluginLinkRules: rules });
    if (prRoute.kind !== 'plugin' || commitRoute.kind !== 'plugin') throw new Error('Expected plugin route');

    expect(resolveLabelPresentation({ route: prRoute, markdownText: prUrl }).displayName).toBe(
      'momentstream/billing-service #251',
    );
    for (const variant of [
      'https://github.com/a/b/pull/142/files',
      'http://github.com/a/b/pull/142',
      'https://github.com/a/b/pull/142#issuecomment-9001',
    ]) {
      const r = classifyLinkTarget(variant, { pluginLinkRules: rules });
      if (r.kind !== 'plugin') throw new Error(`Expected plugin route for ${variant}`);
      expect(resolveLabelPresentation({ route: r, markdownText: variant }).displayName).toBe('a/b #142');
    }
    expect(resolveLabelPresentation({ route: commitRoute, markdownText: commitUrl }).displayName).toBe(
      'momentstream/billing-service @951e094',
    );

    const readyPr = resolveLabelPresentation({
      route: prRoute,
      markdownText: prUrl,
      card: makeCard({
        label: 'momentstream/billing-service',
        end: '#251',
        title: 'Refactor billing pricing engine',
        badges: [{ text: 'Open', tone: 'primary', icon: 'git-pull-request' }],
        openViewId: 'pr-momentstream/billing-service#251',
        openSheet: true,
      }),
    });
    expect(readyPr.displayName).toBe('momentstream/billing-service #251');
    expect(readyPr.leadingIcon).toBe('git-pull-request');
    expect(readyPr.leadingIconTone).toBe('success');
    expect(readyPr.trailing).toBeNull();

    const cache = new LinkPreviewCache(32);
    const bareHtml = renderToStaticMarkup(
      React.createElement(SmartThreadLink, { href: prUrl, pluginLinkRules: rules, cache }, prUrl),
    );
    expect(bareHtml).toContain('data-slot="inline-label-name"');
    expect(bareHtml).toContain('momentstream/billing-service');
    expect(bareHtml).toContain('data-slot="inline-label-ref-suffix"');
    expect(bareHtml).toContain('#251');
    expect(bareHtml).not.toContain(`>${prUrl}<`);

    const aliasHtml = renderToStaticMarkup(
      React.createElement(SmartThreadLink, { href: prUrl, pluginLinkRules: rules, cache }, '计价重构 PR'),
    );
    expect(aliasHtml).toContain('计价重构 PR');
    expect(aliasHtml).not.toContain('momentstream/billing-service #251');
  });

  it('# (HashMentionPopover) 触发 CompletePluginMention，@ (MentionPopover) 不混入插件项', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });

    const prCandidate: PluginMentionCandidateDto = {
      pluginId: 'verdor-github',
      pluginDisplayName: 'GitHub',
      id: 'pr:251',
      label: '#251 计价重构',
      subtitle: 'momentstream/billing-service · Open',
      insertToken: 'github:pr:251',
      icon: 'GitPullRequest',
    };
    const completePluginMentionMock = vi.fn(async () => ({ candidates: [prCandidate] }));
    const completeFileMentionMock = vi.fn(async () => [
      { path: 'src/index.ts', kind: 'file', label: 'index.ts', score: 10 },
    ]);

    usePluginStore.setState({
      plugins: [makeBuiltinGithubPlugin({ enabled: true, state: 'ready', supportsMention: true })],
      completePluginMention: completePluginMentionMock,
    });
    useWorkspaceStore.setState({ completeMention: completeFileMentionMock });

    const MentionFC: React.FC<MentionPopoverProps> = (props) =>
      (MentionPopover as unknown as { render: (p: MentionPopoverProps, r: null) => React.ReactNode }).render(props, null);
    const atHarness = mountHookHarness(hookBridge, MentionFC, { open: true, workspaceRoot: '/repo', query: '251', onSelect: () => {}, onClose: () => {} });
    await vi.advanceTimersByTimeAsync(100);
    atHarness.rerender();
    expect(completeFileMentionMock).toHaveBeenCalledTimes(1);
    expect(completePluginMentionMock).not.toHaveBeenCalled();

    const HashFC: React.FC<HashMentionPopoverProps> = (props) =>
      (HashMentionPopover as unknown as { render: (p: HashMentionPopoverProps, r: null) => React.ReactNode }).render(props, null);
    const onSelectPluginCandidate = vi.fn();
    const hashHarness = mountHookHarness(hookBridge, HashFC, {
      open: true, query: '251', workspaceRoot: '/repo', projectId: 'proj-billing', sessionId: 'sess-42',
      onSelect: () => {}, onSelectPluginCandidate, onClose: () => {},
    });
    await vi.advanceTimersByTimeAsync(100);
    hashHarness.rerender();

    expect(completePluginMentionMock).toHaveBeenCalledWith({
      workspaceRoot: '/repo',
      projectId: 'proj-billing',
      sessionId: 'sess-42',
      query: '251',
      limit: 15,
    });

    const optionBtn = findElement(hashHarness.getTree(), (el) => el.props['data-hash-kind'] === 'protocol');
    expect(optionBtn).toBeTruthy();
    (optionBtn?.props.onMouseDown as (e: { preventDefault: () => void }) => void)({ preventDefault: () => {} });
    expect(onSelectPluginCandidate).toHaveBeenCalledWith(prCandidate);
  });
});
