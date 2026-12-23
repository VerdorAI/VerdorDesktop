import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  normalizeBackgroundTaskSummary,
  normalizeHarnessInfo,
  type BackgroundTaskSummary__Output,
  type ControlBackgroundResponse__Output,
  type HarnessInfo__Output,
  type StartHarnessAuthStreamEnvelope,
} from '@shared/types/index';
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

const mockClient = vi.hoisted(() => {
  let authListener: ((envelope: StartHarnessAuthStreamEnvelope) => void) | null = null;
  return {
    updateHarnessConfig: vi.fn(),
    upsertCustomAcpProvider: vi.fn(),
    onHarnessAuthFrame: vi.fn((cb: (envelope: StartHarnessAuthStreamEnvelope) => void) => {
      authListener = cb;
      return () => {
        if (authListener === cb) authListener = null;
      };
    }),
    startHarnessAuthStreamStart: vi.fn(
      async (_req: { providerId: string; methodId?: string }, _requestId?: string) => undefined,
    ),
    startHarnessAuthStreamCancel: vi.fn(async (_requestId: string) => undefined),
    claimViewport: vi.fn(),
    writePtyInput: vi.fn(async (_taskId: string, _data: string | Uint8Array) => ({
      ok: true,
      message: '',
      task: null,
    })),
    emitAuthFrame(envelope: StartHarnessAuthStreamEnvelope) {
      authListener?.(envelope);
    },
    reset() {
      authListener = null;
      this.updateHarnessConfig.mockReset();
      this.upsertCustomAcpProvider.mockReset();
      this.onHarnessAuthFrame.mockClear();
      this.startHarnessAuthStreamStart.mockReset();
      this.startHarnessAuthStreamStart.mockResolvedValue(undefined);
      this.startHarnessAuthStreamCancel.mockReset();
      this.startHarnessAuthStreamCancel.mockResolvedValue(undefined);
      this.claimViewport.mockReset();
      this.writePtyInput.mockReset();
      this.writePtyInput.mockResolvedValue({ ok: true, message: '', task: null });
    },
  };
});

vi.mock('@/platform/runtime', () => ({
  getVerdorClient: () => mockClient,
}));

import {
  AcpAuthDialog,
  detectPtyPasteCodePrompt,
  extractAuthUrlFromPtyText,
  selectDefaultAuthMethodId,
} from '@/features/settings/components/AcpAuthDialog';
import { AcpProviderCard } from '@/features/settings/components/AcpProviderCard';
import {
  CUSTOM_ACP_SLUG_PATTERN,
  CustomAcpProviderDialog,
  formatCustomAcpArgsLines,
  parseCustomAcpArgsLines,
} from '@/features/settings/components/CustomAcpProviderDialog';
import {
  getWebSessionClientId,
  invokeConnectUnary,
  VERDOR_CLIENT_ID_HEADER,
} from '@/platform/web/rpc';
import { INITIAL_CONNECTION_STATE, useConnectionStore } from '@/stores/connection.store';
import { useTerminalStore } from '@/stores/terminal.store';

function makeHarness(overrides: Partial<HarnessInfo__Output> = {}): HarnessInfo__Output {
  return normalizeHarnessInfo({
    kind: 'HARNESS_KIND_ACP',
    id: 'opencode',
    displayName: 'OpenCode',
    available: true,
    version: '1.2.3',
    protocol: 'acp',
    capabilities: null,
    unavailableReason: '',
    supportedModels: [],
    supportedEfforts: [],
    group: 'HARNESS_GROUP_OPEN_SOURCE',
    tier: 'HARNESS_CATALOG_TIER_FEATURED',
    installState: 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED',
    authState: 'HARNESS_AUTH_STATE_REQUIRED',
    authMethods: [],
    iconKey: 'opencode',
    managedVersion: '',
    latestRegistryVersion: '',
    supportsManagedInstall: true,
    supportsOnDemandLaunch: true,
    onDemandRunner: 'npx',
    hasSystemBinary: true,
    supportsLogout: true,
    isCustom: false,
    ...overrides,
  });
}

describe('Astra 6.2 终检 7 项交互与契约回归测试', () => {
  beforeEach(() => {
    mockClient.reset();
    useTerminalStore.setState({
      tasks: [],
      viewportOwners: {},
      taskSizes: {},
    });
    useConnectionStore.setState({
      connection: {
        ...INITIAL_CONNECTION_STATE,
        status: 'connected',
        clientId: 'web_session_test_1',
      },
    });
  });

  afterEach(() => {
    hookBridge.current = null;
  });

  it('P1-11: 按需启动开关读写 options.launch_mode，来源切换写 options.prefer_source', async () => {
    mockClient.updateHarnessConfig.mockResolvedValue({ summary: {} });
    const onMutated = vi.fn();

    const harness = makeHarness({
      id: 'opencode',
      onDemandRunner: 'npx',
      hasSystemBinary: true,
      managedVersion: '1.2.3',
      installState: 'HARNESS_INSTALL_STATE_SYSTEM_INSTALLED',
    });

    const mounted = mountHookHarness(hookBridge, AcpProviderCard, {
      harness,
      configEntry: {
        kind: 'HARNESS_KIND_ACP',
        providerId: 'opencode',
        enabled: true,
        binaryPath: '',
        defaultPermissionMode: '',
        injectVerdorApi: false,
        isolationMode: 'HARNESS_ISOLATION_MODE_UNSPECIFIED',
        options: { allow_on_demand: 'true', prefer_source: 'system' },
        defaultAccountId: '',
        accountCount: 0,
      },
      onOpenAuth: vi.fn(),
      onMutated,
    });

    // 1. 展开高级面板并开启按需启动 -> 写入 options.launch_mode = 'npx'，不写 allow_on_demand
    let tree = mounted.getTree();
    const advToggle = findElement(tree, (el) => el.props['data-slot'] === 'acp-provider-advanced-toggle');
    expect(advToggle).not.toBeNull();
    (advToggle!.props.onClick as () => void)();
    tree = mounted.rerender();

    const onDemandCheckbox = findElement(
      tree,
      (el) => el.props['data-slot'] === 'acp-provider-ondemand-toggle',
    );
    expect(onDemandCheckbox).not.toBeNull();
    expect(onDemandCheckbox!.props.checked).toBe(false);

    await (onDemandCheckbox!.props.onChange as (e: { target: { checked: boolean } }) => Promise<void>)({
      target: { checked: true },
    });
    expect(mockClient.updateHarnessConfig).toHaveBeenCalledWith({
      kind: 'HARNESS_KIND_ACP',
      providerId: 'opencode',
      options: { prefer_source: 'system', launch_mode: 'npx' },
    });

    // 2. 以 launch_mode: 'npx' 重新渲染 -> 选中态为 true，关闭时写入 launch_mode: ''
    tree = mounted.rerender({
      harness,
      configEntry: {
        kind: 'HARNESS_KIND_ACP',
        providerId: 'opencode',
        enabled: true,
        binaryPath: '',
        defaultPermissionMode: '',
        injectVerdorApi: false,
        isolationMode: 'HARNESS_ISOLATION_MODE_UNSPECIFIED',
        options: { prefer_source: 'system', launch_mode: 'npx' },
        defaultAccountId: '',
        accountCount: 0,
      },
      onOpenAuth: vi.fn(),
      onMutated,
    });
    const checkedBox = findElement(
      tree,
      (el) => el.props['data-slot'] === 'acp-provider-ondemand-toggle',
    );
    expect(checkedBox!.props.checked).toBe(true);
    await (checkedBox!.props.onChange as (e: { target: { checked: boolean } }) => Promise<void>)({
      target: { checked: false },
    });
    expect(mockClient.updateHarnessConfig).toHaveBeenLastCalledWith({
      kind: 'HARNESS_KIND_ACP',
      providerId: 'opencode',
      options: { prefer_source: 'system', launch_mode: '' },
    });

    // 3. 点击来源切换「幽篁托管版」 -> 写入 options.prefer_source = 'managed'
    const preferSourceGroup = findElement(
      tree,
      (el) =>
        el.props.role === 'radiogroup' &&
        Array.isArray(el.props.options) &&
        (el.props.options as Array<{ dataSlot?: string }>).some(
          (o) => o.dataSlot === 'acp-provider-prefer-managed',
        ),
    );
    expect(preferSourceGroup).not.toBeNull();
    await (preferSourceGroup!.props.onChange as (next: string) => Promise<void>)('managed');
    expect(mockClient.updateHarnessConfig).toHaveBeenLastCalledWith({
      kind: 'HARNESS_KIND_ACP',
      providerId: 'opencode',
      options: { prefer_source: 'managed', launch_mode: 'npx' },
    });
    mounted.unmount();
  });

  it('P1-12: AcpAuthDialog 父组件重渲染传入新回调与新 authMethods 引用时不取消/重启进行中的登录流', () => {
    const firstCompleted = vi.fn();
    const secondCompleted = vi.fn();

    const mounted = mountHookHarness(hookBridge, AcpAuthDialog, {
      open: true,
      onOpenChange: vi.fn(),
      providerId: 'opencode',
      displayName: 'OpenCode',
      authMethods: [],
      onAuthCompleted: firstCompleted,
    });

    expect(mockClient.startHarnessAuthStreamStart).toHaveBeenCalledTimes(1);
    expect(mockClient.startHarnessAuthStreamCancel).toHaveBeenCalledTimes(0);

    // 模拟父组件因列表刷新重渲染：传入全新内联回调与新空数组引用
    mounted.rerender({
      open: true,
      onOpenChange: vi.fn(),
      providerId: 'opencode',
      displayName: 'OpenCode',
      authMethods: [],
      onAuthCompleted: secondCompleted,
    });

    expect(mockClient.startHarnessAuthStreamStart).toHaveBeenCalledTimes(1);
    expect(mockClient.startHarnessAuthStreamCancel).toHaveBeenCalledTimes(0);

    const activeReqId = mockClient.startHarnessAuthStreamStart.mock.calls[0]?.[1] ?? '';
    mockClient.emitAuthFrame({
      requestId: activeReqId,
      done: true,
      frame: {
        providerId: 'opencode',
        methodType: 'agent',
        stage: 'HARNESS_AUTH_STAGE_COMPLETED',
        message: '认证完成',
        authUrl: '',
        ptyTaskId: '',
        completed: true,
        errorCode: '',
        accountId: '',
        maskedIdentity: '',
        planLabel: '',
        duplicateOfAccountLabel: '',
      },
    });

    // 触发最新的 onAuthCompleted 回调，不调用旧回调
    expect(firstCompleted).not.toHaveBeenCalled();
    expect(secondCompleted).toHaveBeenCalledTimes(1);
    mounted.unmount();
  });

  it('P1-13(Dialog): claimViewport 失败时展示错误提示与重试按钮，且按服务端确认结果更新视口 owner', async () => {
    const confirmedTask: BackgroundTaskSummary__Output = normalizeBackgroundTaskSummary({
      taskId: 'pty-auth-1',
      sessionId: '',
      workspaceRoot: '',
      scope: 'TASK_SCOPE_WORKSPACE',
      kind: 'pty',
      title: 'OpenCode 登录认证',
      command: '',
      status: 'TASK_STATUS_RUNNING',
      exitCode: 0,
      cols: 80,
      rows: 24,
      viewportOwnerClientId: 'web_session_test_1',
      createdUnixMs: '0',
      updatedUnixMs: '0',
    });

    mockClient.claimViewport
      .mockResolvedValueOnce({
        ok: false,
        message: 'x-verdor-client-id metadata is required to claim viewport',
        task: null,
      } satisfies ControlBackgroundResponse__Output)
      .mockResolvedValueOnce({
        ok: true,
        message: '',
        task: confirmedTask,
      } satisfies ControlBackgroundResponse__Output);

    const mounted = mountHookHarness(hookBridge, AcpAuthDialog, {
      open: true,
      onOpenChange: vi.fn(),
      providerId: 'opencode',
      displayName: 'OpenCode',
    });

    const activeReqId = mockClient.startHarnessAuthStreamStart.mock.calls[0]?.[1] ?? '';

    // 推送 TERMINAL_REQUIRED 帧触发首次 claimViewport（失败）
    mockClient.emitAuthFrame({
      requestId: activeReqId,
      done: false,
      frame: {
        providerId: 'opencode',
        methodType: 'terminal',
        stage: 'HARNESS_AUTH_STAGE_TERMINAL_REQUIRED',
        message: '请在终端完成认证',
        authUrl: '',
        ptyTaskId: 'pty-auth-1',
        completed: false,
        errorCode: '',
        accountId: '',
        maskedIdentity: '',
        planLabel: '',
        duplicateOfAccountLabel: '',
      },
    });
    await Promise.resolve();
    await Promise.resolve();

    let tree = mounted.rerender();
    const errBox = findElement(
      tree,
      (el) => el.props['data-slot'] === 'acp-auth-viewport-claim-error',
    );
    expect(errBox).not.toBeNull();

    // 确认未乐观伪造 viewportOwnerClientId
    const xtermBefore = findElement(tree, (el) => {
      const task = el.props.task as BackgroundTaskSummary__Output | undefined;
      return Boolean(task && task.taskId === 'pty-auth-1');
    });
    expect((xtermBefore?.props.task as BackgroundTaskSummary__Output).viewportOwnerClientId).toBe('');

    // 点击重试接管 -> 成功后错误消失且 owner 更新为服务端确认值
    const retryBtn = findElement(
      tree,
      (el) => el.props['data-slot'] === 'acp-auth-viewport-claim-retry',
    );
    expect(retryBtn).not.toBeNull();
    (retryBtn!.props.onClick as () => void)();
    await Promise.resolve();
    await Promise.resolve();

    tree = mounted.rerender();
    expect(
      findElement(tree, (el) => el.props['data-slot'] === 'acp-auth-viewport-claim-error'),
    ).toBeNull();
    const xtermAfter = findElement(tree, (el) => {
      const task = el.props.task as BackgroundTaskSummary__Output | undefined;
      return Boolean(task && task.taskId === 'pty-auth-1');
    });
    expect((xtermAfter?.props.task as BackgroundTaskSummary__Output).viewportOwnerClientId).toBe(
      'web_session_test_1',
    );
    mounted.unmount();
  });

  it('P1-13(Web RPC): invokeConnectUnary 统一携带稳定的 x-verdor-client-id 请求头', async () => {
    const capturedHeaders: Array<Record<string, string>> = [];
    const mockFetch: typeof globalThis.fetch = vi.fn(async (_input, init) => {
      capturedHeaders.push((init?.headers ?? {}) as Record<string, string>);
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof globalThis.fetch;

    const sessionClientId = getWebSessionClientId();
    expect(sessionClientId).toMatch(/^web_[a-z0-9]+$/i);

    await invokeConnectUnary(
      { baseUrl: 'https://daemon.example.test', bearerToken: 'tok-1', fetchImpl: mockFetch },
      'verdor.core.v1.BackgroundService',
      'ControlBackground',
      { taskId: 't-1' },
    );
    await invokeConnectUnary(
      { baseUrl: 'https://daemon.example.test', bearerToken: null, fetchImpl: mockFetch },
      'verdor.core.v1.BackgroundService',
      'ControlBackground',
      { taskId: 't-2' },
    );

    expect(capturedHeaders).toHaveLength(2);
    expect(capturedHeaders[0]?.[VERDOR_CLIENT_ID_HEADER]).toBe(sessionClientId);
    expect(capturedHeaders[1]?.[VERDOR_CLIENT_ID_HEADER]).toBe(sessionClientId);

    // 显式指定 clientId 时优先透传以与 connection.clientId 保持一致
    await invokeConnectUnary(
      {
        baseUrl: 'https://daemon.example.test',
        bearerToken: null,
        clientId: 'web-explicit-42',
        fetchImpl: mockFetch,
      },
      'verdor.core.v1.BackgroundService',
      'ControlBackground',
      { taskId: 't-3' },
    );
    expect(capturedHeaders[2]?.[VERDOR_CLIENT_ID_HEADER]).toBe('web-explicit-42');
  });

  it('P2-5 & P2-6: 自定义助手支持逐行保留含空格参数，且 slug 正则与服务端严格一致', async () => {
    // 1. P2-5 纯函数往返：完整保留含空格参数，忽略空行
    const originalArgs = ['--stdio', '--config', '/Users/My Folder/agent config.json', 'hello world'];
    const formatted = formatCustomAcpArgsLines(originalArgs);
    expect(formatted).toBe('--stdio\n--config\n/Users/My Folder/agent config.json\nhello world');
    expect(parseCustomAcpArgsLines(`${formatted}\n\n   \n`)).toEqual(originalArgs);

    // 2. P2-6 正则边界：/^[a-z0-9][a-z0-9_-]{0,47}$/
    expect(CUSTOM_ACP_SLUG_PATTERN.test('a')).toBe(true);
    expect(CUSTOM_ACP_SLUG_PATTERN.test('team_coder-01')).toBe(true);
    expect(CUSTOM_ACP_SLUG_PATTERN.test(`a${'_'.repeat(47)}`)).toBe(true);
    expect(CUSTOM_ACP_SLUG_PATTERN.test(`a${'b'.repeat(48)}`)).toBe(false);
    expect(CUSTOM_ACP_SLUG_PATTERN.test('_leading_underscore')).toBe(false);
    expect(CUSTOM_ACP_SLUG_PATTERN.test('-leading-dash')).toBe(false);
    expect(CUSTOM_ACP_SLUG_PATTERN.test('has space')).toBe(false);

    // 3. 对话框端到端表单提交：下划线 slug + 含空格逐行参数正确透传
    mockClient.upsertCustomAcpProvider.mockResolvedValue({ provider: {} });
    const onSaved = vi.fn();
    const onOpenChange = vi.fn();

    const mounted = mountHookHarness(hookBridge, CustomAcpProviderDialog, {
      open: true,
      onOpenChange,
      initialProvider: {
        slug: 'team_bot_1',
        providerId: 'custom:team_bot_1',
        displayName: '团队自研助手',
        command: '/usr/local/bin/team-bot',
        args: originalArgs,
        envKeys: ['TEAM_API_KEY'],
        allowMultiplexing: false,
        enabled: true,
      },
      onSaved,
    });

    const tree = mounted.rerender();
    const argsInput = findElement(
      tree,
      (el) => el.props['data-slot'] === 'custom-provider-args-input',
    );
    expect(argsInput).not.toBeNull();
    expect(argsInput!.props.value).toBe(formatted);

    const form = findElement(tree, (el) => el.type === 'form');
    expect(form).not.toBeNull();
    await (form!.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({
      preventDefault: vi.fn(),
    });

    expect(mockClient.upsertCustomAcpProvider).toHaveBeenCalledWith({
      slug: 'team_bot_1',
      displayName: '团队自研助手',
      command: '/usr/local/bin/team-bot',
      args: originalArgs,
      env: {},
      unsetEnvKeys: [],
      allowMultiplexing: false,
      enabled: true,
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
    mounted.unmount();
  });

  it('Antigravity 默认预选 terminal-login 并跳过 oauth-personal', async () => {
    const agyMethods = [
      {
        id: 'oauth-personal',
        name: 'Continue with Google',
        description: 'Log in with your Google account',
        type: 'agent',
      },
      {
        id: 'gemini-api-key',
        name: 'Gemini API key',
        description: 'Use an API key',
        type: 'agent',
      },
      {
        id: 'terminal-login',
        name: 'Log in from the terminal',
        description: 'Paste a code in a terminal',
        type: 'terminal',
      },
    ];

    expect(selectDefaultAuthMethodId('antigravity', agyMethods)).toBe('terminal-login');
    expect(
      selectDefaultAuthMethodId('antigravity', [
        { id: 'oauth-personal', name: 'Google', description: '', type: 'agent' },
        { id: 'terminal-login', name: 'Terminal', description: '', type: '' },
      ]),
    ).toBe('terminal-login');
    expect(selectDefaultAuthMethodId('opencode', agyMethods)).toBe('oauth-personal');

    const mounted = mountHookHarness(hookBridge, AcpAuthDialog, {
      open: true,
      onOpenChange: vi.fn(),
      providerId: 'antigravity',
      displayName: 'Antigravity',
      authMethods: agyMethods,
    });

    const tree = mounted.rerender();
    const startBtn = findElement(
      tree,
      (el) =>
        el.type !== 'div' &&
        typeof el.props.onClick === 'function' &&
        Array.isArray(el.props.children) &&
        el.props.children[1] === '开始登录认证',
    );
    expect(startBtn).not.toBeNull();
    (startBtn!.props.onClick as () => void)();
    await Promise.resolve();

    expect(mockClient.startHarnessAuthStreamStart).toHaveBeenCalledTimes(1);
    expect(mockClient.startHarnessAuthStreamStart.mock.calls[0]?.[0]).toEqual({
      providerId: 'antigravity',
      methodId: 'terminal-login',
    });
    mounted.unmount();
  });

  it('Antigravity 引导登录解析授权链接并通过输入框粘贴授权码回写终端完成登录', async () => {
    const samplePtyOutput =
      '\u001b[32mOpen this link in a browser to log in with Google:\u001b[0m\r\n\r\n' +
      '  https://accounts.google.com/o/oauth2/auth?client_id=abc&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&state=xyz\r\n\r\n' +
      'Then paste the authorization code, or the full URL of the page you land on, and press Enter:\r\n';

    expect(extractAuthUrlFromPtyText(samplePtyOutput)).toBe(
      'https://accounts.google.com/o/oauth2/auth?client_id=abc&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&state=xyz',
    );
    expect(detectPtyPasteCodePrompt(samplePtyOutput)).toBe(true);

    mockClient.claimViewport.mockResolvedValueOnce({
      ok: true,
      message: '',
      task: null,
    } satisfies ControlBackgroundResponse__Output);

    const mounted = mountHookHarness(hookBridge, AcpAuthDialog, {
      open: true,
      onOpenChange: vi.fn(),
      providerId: 'antigravity',
      displayName: 'Google Antigravity',
      accountId: 'acct_test',
      accountLabel: '测试',
    });

    const activeReqId = mockClient.startHarnessAuthStreamStart.mock.calls[0]?.[1] ?? '';
    mockClient.emitAuthFrame({
      requestId: activeReqId,
      done: false,
      frame: {
        providerId: 'antigravity',
        accountId: 'acct_test',
        methodType: 'terminal',
        stage: 'HARNESS_AUTH_STAGE_TERMINAL_REQUIRED',
        message: '请在认证终端中完成登录操作',
        authUrl: '',
        ptyTaskId: 'pty-agy-1',
        completed: false,
        errorCode: '',
        maskedIdentity: '',
        planLabel: '',
        duplicateOfAccountLabel: '',
      },
    });
    await Promise.resolve();
    mounted.rerender();

    // 推送模拟的终端输出帧，确认自动提取出授权链接并展示原生输入框（默认隐藏裸终端）
    const encodedOutput = new TextEncoder().encode(samplePtyOutput);
    useTerminalStore.getState().applyBackgroundFrame({
      taskId: 'pty-agy-1',
      offset: String(encodedOutput.byteLength),
      timestampUnixMs: String(Date.now()),
      event: 'ptyOutput',
      ptyOutput: { data: encodedOutput },
    });

    let tree = mounted.rerender();
    const detectedUrlEl = findElement(
      tree,
      (el) => el.props['data-slot'] === 'acp-auth-detected-url',
    );
    expect(detectedUrlEl).not.toBeNull();
    expect(detectedUrlEl!.props.children).toBe(
      'https://accounts.google.com/o/oauth2/auth?client_id=abc&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&state=xyz',
    );
    expect(
      findElement(tree, (el) => el.props['data-slot'] === 'acp-auth-xterm-container'),
    ).toBeNull();

    // 粘贴带换行的授权回调并提交 -> 自动清理换行并以 \r 写入 PTY
    const codeInput = findElement(
      tree,
      (el) => el.props['data-slot'] === 'acp-auth-code-input',
    );
    expect(codeInput).not.toBeNull();
    (codeInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '  4/0AQSTgQG-sample-code\n  ' },
    });

    tree = mounted.rerender();
    const formEl = findElement(tree, (el) => el.type === 'form');
    expect(formEl).not.toBeNull();
    await (formEl!.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({
      preventDefault: vi.fn(),
    });

    expect(mockClient.writePtyInput).toHaveBeenCalledWith(
      'pty-agy-1',
      '4/0AQSTgQG-sample-code\r',
    );
    mounted.unmount();
  });
});
