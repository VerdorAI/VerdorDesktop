// @vitest-environment node
/**
 * Carbon 第 1 轮代码复审修复回归测试（`plan/0078`）：
 * 1. `MarketRSide` 已信任/内置插件详情页启停开关、细粒度权限收缩与空底栏消除；
 * 2. `PluginSecretsSection` 跨插件切换与卸载异步回写竞态守卫；
 * 3. `useComposerSubmit` 欢迎态/切会话过渡态 `matchedSessionProjectId` 与首仓库回退守卫；
 * 4. `formatPluginSecretKeyLabel` 自然中文（零蛇形括号黑话）与 `RightPluginIcon` / `UniversalLinkCard` GitHub 图标归一化。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { PluginInfoDto } from '@shared/types/index';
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

import { useComposerSubmit } from '@/features/composer/useComposerSubmit';
import { UniversalLinkCard } from '@/features/link-preview/UniversalLinkCard';
import { formatPluginSecretKeyLabel } from '@/features/market/marketHelpers';
import { MarketRSide } from '@/features/market/MarketRSide';
import { PluginSecretsSection } from '@/features/market/PluginSecretsSection';
import { RightPluginIcon } from '@/features/right-side/RightModuleIcon';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform';
import { usePluginStore } from '@/stores/plugin.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

async function flushMicrotasks(turns = 6): Promise<void> {
  for (let i = 0; i < turns; i += 1) await Promise.resolve();
}

function makeTrustedPlugin(overrides: Partial<PluginInfoDto> = {}): PluginInfoDto {
  return {
    pluginId: 'verdor-github',
    displayName: 'GitHub',
    version: '0.1.0',
    description: '连接 GitHub 仓库与 Pull Request。',
    source: 'builtin',
    workspaceRoot: '',
    runtimeKind: 'builtin',
    state: 'disabled',
    trusted: true,
    enabled: false,
    manifestHash: 'sha256:gh-builtin',
    lastError: '',
    abilitiesProvides: ['ai.tools@v1', 'link.card@v1'],
    abilitiesUses: ['host.http@v1', 'host.secret@v1'],
    permissions: ['network:api.github.com', 'secret:github_token', 'storage:own'],
    grantedPermissions: ['network:api.github.com', 'secret:github_token', 'storage:own'],
    grantRevision: 1,
    pendingSensitivePermissions: [],
    requiresPermissionReview: false,
    slashCommands: ['/verdor-github:pr'],
    supportsMention: true,
    supportsCommitMessage: false,
    tools: [],
    links: [],
    readmeRelPath: 'README.md',
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  resetVerdorClientForTests();
  usePluginStore.getState().reset();
  useProjectStore.getState().reset();
  useWorkspaceStore.getState().reset();
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
});

describe('Carbon 第 1 轮复审修复回归测试', () => {
  it('MarketRSide 为已信任/内置插件提供启停开关与细粒度权限收缩，并消除空底栏与裸 README.md', async () => {
    const plugin = makeTrustedPlugin();
    const setPluginTrustMock = vi.fn(async (req) => ({
      ...plugin,
      enabled: req.enabled,
      grantedPermissions: [...(req.grantedPermissions ?? [])],
      grantRevision: 2,
    }));
    usePluginStore.setState({
      plugins: [plugin],
      setPluginTrust: setPluginTrustMock,
    });

    const harness = mountHookHarness(hookBridge, MarketRSide, {
      selection: { kind: 'plugin', pluginId: 'verdor-github' },
      workspaceRoot: '/repo',
      wideRead: false,
      isMobile: false,
      onToggleWideRead: () => {},
      onClose: () => {},
      onSelect: () => {},
    });
    await flushMicrotasks();
    harness.rerender();

    // 1. 内置插件无底部按钮时不渲染外层 border-t 空底栏
    expect(findElement(harness.getTree(), (el) => el.props['data-slot'] === 'market-plugin-bottom-actions')).toBeNull();

    // 2. 详情页存在启停开关按钮并调用 setPluginTrust 切换 enabled
    const toggleBtn = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'market-plugin-toggle-enabled');
    expect(toggleBtn).toBeTruthy();
    (toggleBtn?.props.onClick as () => void)();
    await flushMicrotasks();
    expect(setPluginTrustMock).toHaveBeenCalledWith(
      expect.objectContaining({
        pluginId: 'verdor-github',
        trusted: true,
        enabled: true,
        grantedPermissions: ['network:api.github.com', 'secret:github_token', 'storage:own'],
      }),
    );

    // 3. 取消勾选敏感权限并点击「保存权限」持久化收缩
    const netCheckbox = findElement(
      harness.getTree(),
      (el) =>
        el.props['data-slot'] === 'market-plugin-permission-checkbox' &&
        el.props['data-permission'] === 'network:api.github.com',
    );
    expect(netCheckbox?.props.checked).toBe(true);
    (netCheckbox?.props.onChange as () => void)();
    harness.rerender();

    const savePermBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'market-plugin-permissions-save',
    );
    expect(savePermBtn?.props.disabled).toBe(false);
    (savePermBtn?.props.onClick as () => void)();
    await flushMicrotasks();

    expect(setPluginTrustMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        pluginId: 'verdor-github',
        trusted: true,
        enabled: false,
        grantedPermissions: ['secret:github_token', 'storage:own'],
      }),
    );
  });

  it('PluginSecretsSection 跨插件切换后忽略旧插件在途保存回执，防止状态竞态污染', async () => {
    let resolveFirstSave!: (val: { keys: Array<{ key: string; configured: boolean; updatedUnixMs: number }> }) => void;
    const setSecretsMock = vi.fn(
      () =>
        new Promise<{ keys: Array<{ key: string; configured: boolean; updatedUnixMs: number }> }>((resolve) => {
          resolveFirstSave = resolve;
        }),
    );
    const getStatusMock = vi.fn(async () => ({
      keys: [{ key: 'github_token', configured: false, updatedUnixMs: 0 }],
    }));
    setVerdorClientForTests({
      getPluginSecretStatus: getStatusMock,
      setPluginSecrets: setSecretsMock,
    } as unknown as VerdorClient);

    const pluginA = makeTrustedPlugin({ pluginId: 'plugin-a' });
    const pluginB = makeTrustedPlugin({ pluginId: 'plugin-b' });
    const harness = mountHookHarness(hookBridge, PluginSecretsSection, {
      plugin: pluginA,
      workspaceRoot: '/repo',
    });
    await flushMicrotasks();
    harness.rerender();

    const inputA = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'plugin-secret-input');
    (inputA?.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'token-for-plugin-a' },
    });
    harness.rerender();

    const saveBtn = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'plugin-secret-save');
    (saveBtn?.props.onClick as () => void)();
    harness.rerender();

    // 在 pluginA 保存未返回前切换至 pluginB
    harness.rerender({ plugin: pluginB, workspaceRoot: '/repo' });
    await flushMicrotasks();
    harness.rerender();

    // 旧插件保存终于返回：必须被 activeTargetRef 拦截，绝不把 pluginB 标为已配置
    resolveFirstSave({
      keys: [{ key: 'github_token', configured: true, updatedUnixMs: Date.now() }],
    });
    await flushMicrotasks();
    harness.rerender();

    const statusB = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'plugin-secret-status');
    expect(statusB?.props['data-configured']).toBe('false');
  });

  it('useComposerSubmit 欢迎态与切会话过渡态绝不泄漏旧会话 projectId，并回退至预选首仓根目录', async () => {
    const invokeMock = vi.fn(async () => ({
      ok: true,
      outputMarkdown: 'ok',
      errorMessage: '',
      composeQuote: '',
    }));
    usePluginStore.setState({
      slashCommands: [
        {
          pluginId: 'verdor-github',
          pluginDisplayName: 'GitHub',
          name: 'pr',
          qualifiedCommand: '/verdor-github:pr',
          description: '查看 PR',
          argumentHint: '',
        },
      ],
      invokePluginSlashCommand: invokeMock,
    });
    // 模拟旧会话残留在 sessionStore.view.session 中
    useSessionStore.setState({
      view: {
        ...useSessionStore.getState().view,
        session: {
          ...useSessionStore.getState().view.session,
          sessionId: 'sess-stale-old',
          projectId: 'proj-stale-leaked',
        } as never,
      },
    });
    useProjectStore.setState({
      registeredRepos: [
        {
          repoId: 'repo-1',
          displayName: 'billing',
          originRootPath: '/workspace/billing',
        } as never,
      ],
      draftRepoIds: ['repo-1'],
    });

    let capturedSubmit: (() => Promise<string>) | null = null;
    const Probe: React.FC<{
      sessionId: string | null;
      workspaceRoot: string;
      fallbackWorkspaceRoot?: string;
    }> = ({ sessionId, workspaceRoot, fallbackWorkspaceRoot }) => {
      const { handleSubmit } = useComposerSubmit({
        draftMarkup: '/verdor-github:pr 142',
        setDraftWithSync: () => {},
        effectiveSessionId: sessionId,
        effectiveWorkspaceRoot: workspaceRoot,
        fallbackWorkspaceRoot,
        effectiveHarnessKind: 'HARNESS_KIND_BAMBOO',
        isTurnRunning: false,
        capabilitySummary: {
          features: {
            steer: { supported: false },
            followUp: { supported: false },
            checkpointUndo: { supported: false },
          },
        } as never,
        closePopovers: () => {},
      });
      capturedSubmit = handleSubmit;
      return null;
    };

    // 1. 欢迎态：sessionId=null, effectiveWorkspaceRoot='' -> projectId='' 且回退首仓 /workspace/billing
    const welcomeHarness = mountHookHarness(hookBridge, Probe, {
      sessionId: null as string | null,
      workspaceRoot: '',
      fallbackWorkspaceRoot: '/workspace/billing',
    });
    await capturedSubmit!();
    expect(invokeMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        pluginId: 'verdor-github',
        workspaceRoot: '/workspace/billing',
        projectId: '',
        sessionId: '',
      }),
    );

    // 2. 切会话过渡态：sessionId='sess-new' 但 view.session 仍为 sess-stale-old -> projectId=''
    welcomeHarness.rerender({
      sessionId: 'sess-new',
      workspaceRoot: '/workspace/next',
      fallbackWorkspaceRoot: '',
    });
    await capturedSubmit!();
    expect(invokeMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        pluginId: 'verdor-github',
        workspaceRoot: '/workspace/next',
        projectId: '',
        sessionId: 'sess-new',
      }),
    );
  });

  it('formatPluginSecretKeyLabel 零蛇形黑话，RightPluginIcon 与 UniversalLinkCard 正确映射 GitHub 图标', () => {
    expect(formatPluginSecretKeyLabel('github_token')).toBe('GitHub 访问令牌');
    expect(formatPluginSecretKeyLabel('linear_api_key')).toBe('Linear 接口密钥');
    expect(formatPluginSecretKeyLabel('custom_service_token')).toBe('Custom Service 访问令牌');
    expect(formatPluginSecretKeyLabel('acme_webhook_secret')).toBe('Acme Webhook 访问密钥');
    expect(formatPluginSecretKeyLabel('github_token')).not.toMatch(/[(_)]/);

    const fallbackHtml = renderToStaticMarkup(React.createElement(RightPluginIcon, { icon: 'unknown-icon' }));
    for (const iconName of ['GitPullRequest', 'git-pull-request', 'GitMerge', 'GitCommitHorizontal', 'CircleDot']) {
      const html = renderToStaticMarkup(React.createElement(RightPluginIcon, { icon: iconName }));
      expect(html).not.toBe(fallbackHtml);
    }

    const puzzleCardHtml = renderToStaticMarkup(
      React.createElement(UniversalLinkCard, {
        card: makeCard({ template: 'summary', label: 'repo', end: '#1', badges: [] }),
        source: 'plugin',
      }),
    );
    for (const hint of ['GitPullRequest', 'git-merge', 'GitCommitHorizontal', 'CircleDot']) {
      const cardHtml = renderToStaticMarkup(
        React.createElement(UniversalLinkCard, {
          card: makeCard({ template: 'summary', label: 'repo', end: '#1', badges: [] }),
          source: 'plugin',
          iconHint: hint,
        }),
      );
      expect(cardHtml).not.toBe(puzzleCardHtml);
    }
  });
});
