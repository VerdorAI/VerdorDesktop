import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import { normalizeHarnessCapabilities } from '@shared/types/index';
import { normalizeConfigSummaryResponse } from '@shared/types/preferences';
import { ControlStatusPill } from '@/components/ui/ControlStatusPill';
import { evaluateHarnessCapabilities } from '@/entities/harness/capabilities';
import { ApprovalItem } from '@/features/approval/ApprovalItem';
import { isComputerUseApproval } from '@/features/approval/approvalPreview';
import { ComputerHandbackBanner } from '@/features/composer/ComputerHandbackBanner';
import { ComputerUseRimContent, selectComputerConfirmation } from '@/features/composer/ComputerUseRimContent';
import { ComposerToolbar } from '@/features/composer/ComposerToolbar';
import { useComposerSubmit, type UseComposerSubmitResult } from '@/features/composer/useComposerSubmit';
import { BrowserControlPill } from '@/features/right-side/browser/BrowserControlPill';
import { searchSettingsItems } from '@/features/settings/searchIndex';
import { ComputerSection } from '@/features/settings/sections/ComputerSection';
import { ConversationsPrivacySection } from '@/features/settings/sections/ConversationsPrivacySection';
import { createPlatformCapabilities } from '@/platform/capabilities';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform';
import { useComputerStore } from '@/stores/computer.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

vi.mock('@/stores/session.store', async (load) => {
  const actual = await load<typeof import('@/stores/session.store')>();
  const store = actual.useSessionStore;
  return { ...actual, useSessionStore: Object.assign((s: (st: ReturnType<typeof store.getState>) => unknown) => s(store.getState()), store) };
});

vi.mock('@/stores/ui.store', async (load) => {
  const actual = await load<typeof import('@/stores/ui.store')>();
  const store = actual.useUiStore;
  return { ...actual, useUiStore: Object.assign((s: (st: ReturnType<typeof store.getState>) => unknown) => s(store.getState()), store) };
});

vi.mock('@/stores/connection.store', async (load) => {
  const actual = await load<typeof import('@/stores/connection.store')>();
  const store = actual.useConnectionStore;
  return { ...actual, useConnectionStore: Object.assign((s: (st: ReturnType<typeof store.getState>) => unknown) => s(store.getState()), store) };
});

vi.mock('@/stores/computer.store', async (load) => {
  const actual = await load<typeof import('@/stores/computer.store')>();
  const store = actual.useComputerStore;
  return { ...actual, useComputerStore: Object.assign((s: (st: ReturnType<typeof store.getState>) => unknown) => s(store.getState()), store) };
});

const originalSession = useSessionStore.getState();
const originalUi = useUiStore.getState();
const originalConnection = useConnectionStore.getState();

function setMockWindowVerdor(enabled: boolean): void {
  if (enabled) {
    Object.defineProperty(globalThis, 'window', { value: { verdor: {} }, configurable: true, writable: true });
  } else {
    Reflect.deleteProperty(globalThis, 'window');
  }
}

afterEach(() => {
  setMockWindowVerdor(false);
  useComputerStore.getState().reset();
  useSessionStore.setState(originalSession);
  useUiStore.setState(originalUi);
  useConnectionStore.setState(originalConnection);
  resetVerdorClientForTests();
  vi.restoreAllMocks();
});

describe('Track 2B Computer Use UI, Contracts & Approval Guards', () => {
  it('preserves BrowserControlPill parity when backed by ControlStatusPill', () => {
    const genericHtml = renderToStaticMarkup(
      React.createElement(ControlStatusPill, {
        tone: 'agent_controlled',
        statusText: '正在协作处理窗口',
        actions: [{ id: 'stop', label: '停止', dataSlot: 'generic-stop' }],
      }),
    );
    expect(genericHtml).toContain('verdor-browser-dof-pill');
    expect(genericHtml).not.toContain('浏览器');
    expect(genericHtml).not.toContain('标签');

    const agentHtml = renderToStaticMarkup(
      React.createElement(BrowserControlPill, {
        mode: 'agent_controlled',
        handedOffFromUser: true,
        onAction: () => {},
      }),
    );
    expect(agentHtml).toContain('data-slot="browser-control-pill-slot"');
    expect(agentHtml).toContain('data-control-mode="agent_controlled"');
    expect(agentHtml).toContain('data-slot="browser-control-pill"');
    expect(agentHtml).toContain('data-pill-tone="agent_controlled"');
    expect(agentHtml).toContain('rounded-lg');
    expect(agentHtml).toContain('智能体正在浏览此页面 · 页面已锁定防误触');
    expect(agentHtml).toContain('data-slot="browser-pill-pause"');
    expect(agentHtml).toContain('data-slot="browser-pill-reclaim"');
    expect(agentHtml).toContain('aria-label="取消控制"');

    const standbyHtml = renderToStaticMarkup(
      React.createElement(BrowserControlPill, {
        mode: 'agent_standby',
        handedOffFromUser: false,
        onAction: () => {},
      }),
    );
    expect(standbyHtml).toContain('data-pill-tone="agent_standby"');
    expect(standbyHtml).toContain('对话已结束 · 页面处于托管锁定中');
    expect(standbyHtml).toContain('aria-label="取消控制"');

    const devtoolsHtml = renderToStaticMarkup(
      React.createElement(BrowserControlPill, { mode: 'paused_by_devtools', devtoolsOpened: true, onAction: () => {} }),
    );
    expect(devtoolsHtml).toContain('data-slot="browser-pill-resume"');
    expect(devtoolsHtml).toContain('disabled=""');
    expect(devtoolsHtml).toContain('aria-label="恢复控制"');
  });

  it('defaults Computer Use config toggles to false and hides settings card on Web or remote transport', () => {
    const normalizedDefault = normalizeConfigSummaryResponse({});
    expect(normalizedDefault.computerUseEnabled).toBe(false);
    expect(normalizedDefault.computerUseImagesEnabled).toBe(false);
    expect(normalizeConfigSummaryResponse({ computerUseEnabled: true, computerUseImagesEnabled: true })).toMatchObject({
      computerUseEnabled: true,
      computerUseImagesEnabled: true,
    });

    const webHits = searchSettingsItems('操作此电脑', createPlatformCapabilities('web'));
    expect(webHits.some((item) => item.id === 'conversations-computer-use')).toBe(false);
    const electronHits = searchSettingsItems('操作此电脑', createPlatformCapabilities('electron'));
    expect(electronHits.some((item) => item.id === 'conversations-computer-use' && item.sectionId === 'computer')).toBe(true);

    // 对话与隐私页不再混入电脑操作区块
    setMockWindowVerdor(true);
    useConnectionStore.setState({ connection: { ...originalConnection.connection, status: 'connected', isLocalTransport: true } });
    expect(renderToStaticMarkup(React.createElement(ConversationsPrivacySection, {}))).not.toContain('settings-computer-use-enabled-row');

    // Web 与远端连接下，独立电脑操作页禁用主开关且不展开详情
    setMockWindowVerdor(false);
    const webComputerHtml = renderToStaticMarkup(React.createElement(ComputerSection, {}));
    expect(webComputerHtml).toContain('data-slot="settings-computer-section"');
    expect(webComputerHtml).toContain('网页端暂不支持本机电脑操作');
    expect(webComputerHtml).not.toContain('允许观察时附带窗口画面');

    setMockWindowVerdor(true);
    useConnectionStore.setState({ connection: { ...originalConnection.connection, status: 'connected', isLocalTransport: false } });
    const remoteComputerHtml = renderToStaticMarkup(React.createElement(ComputerSection, {}));
    expect(remoteComputerHtml).toContain('当前连接的是远端设备');
    expect(remoteComputerHtml).not.toContain('允许观察时附带窗口画面');

    useConnectionStore.setState({ connection: { ...originalConnection.connection, status: 'connected', isLocalTransport: true } });
    const localElectronDefaultHtml = renderToStaticMarkup(React.createElement(ComputerSection, {}));
    expect(localElectronDefaultHtml).toContain('data-slot="settings-computer-use-enabled-row"');
    expect(localElectronDefaultHtml).toContain('允许智能体操作此电脑');
    expect(localElectronDefaultHtml).not.toContain('允许观察时附带窗口画面');

    useComputerStore.setState({
      status: {
        computerUseEnabled: true,
        imagesEnabled: false,
        localTransportReady: true,
        allowedApps: ['com.apple.notes', 'net.netease.music'],
        capabilities: {
          semanticRead: false, semanticWrite: false, singleWindowImage: false,
          overlayPositioning: true, independentStopReady: true, humanInputDetection: true,
          accessibilityPermission: 'missing', screenRecordingPermission: 'granted', missingRequirements: [],
          platform: 'darwin',
        },
        activeLease: null, handbackHint: null, pendingConfirm: null,
      },
    });
    const focusedSubRowHtml = renderToStaticMarkup(
      React.createElement(ComputerSection, { focusRowId: 'settings-row-computer-use-images' }),
    );
    expect(focusedSubRowHtml).toContain('允许观察时附带窗口画面');
    expect(focusedSubRowHtml).toContain('打开系统设置');
    expect(focusedSubRowHtml).toContain('已授权软件');
    expect(focusedSubRowHtml).toContain('com.apple.notes');
    expect(focusedSubRowHtml).toContain('net.netease.music');
    expect(focusedSubRowHtml).toContain('data-slot="settings-computer-use-revoke-app"');
    expect(focusedSubRowHtml).toContain('data-slot="settings-computer-use-clear-apps"');
    expect(focusedSubRowHtml).not.toMatch(/\b(AX|UDS|PID|UIA|AT-SPI|TCC|ScreenCaptureKit)\b/);

    // Linux 平台不展示仅限 macOS 的「打开系统设置」跳转按钮。
    useComputerStore.setState({
      status: {
        computerUseEnabled: true,
        imagesEnabled: false,
        localTransportReady: true,
        allowedApps: [],
        capabilities: {
          semanticRead: false, semanticWrite: false, singleWindowImage: false,
          overlayPositioning: false, independentStopReady: true, humanInputDetection: false,
          accessibilityPermission: 'missing', screenRecordingPermission: 'unsupported', missingRequirements: [],
          platform: 'linux',
        },
        activeLease: null, handbackHint: null, pendingConfirm: null,
      },
    });
    const linuxSubRowHtml = renderToStaticMarkup(
      React.createElement(ComputerSection, { focusRowId: 'settings-row-computer-use-images' }),
    );
    expect(linuxSubRowHtml).toContain('data-slot="settings-computer-use-allowed-apps-empty"');
    expect(linuxSubRowHtml).not.toContain('data-slot="settings-computer-use-open-permissions"');
  });

  it('removes manual window picker from ComposerToolbar and keeps 120s handback banner settling gate', () => {
    const toolbarHtml = renderToStaticMarkup(
      React.createElement(ComposerToolbar, {
        mode: 'chat',
        isDisconnected: false,
        isTurnRunning: false,
        capabilitySummary: evaluateHarnessCapabilities(null, normalizeHarnessCapabilities({})),
        activeProvider: {
          providerId: 'bamboo',
          displayName: '幽篁内生',
          harnessKind: 'HARNESS_KIND_BAMBOO',
          installed: true,
          ready: true,
          configOptions: [],
          capabilities: evaluateHarnessCapabilities(null, normalizeHarnessCapabilities({})),
        } as never,
        providers: [],
        canSwitchProvider: false,
        onSelectProvider: () => {},
        configOptions: [],
        onChangeConfigOption: () => {},
        onPickExternalFiles: () => {},
        onTriggerShortcut: () => {},
        interrupting: false,
        onInterrupt: () => {},
        submitDisabled: false,
        onSubmit: () => {},
      }),
    );
    expect(toolbarHtml).not.toContain('本轮使用电脑');
    expect(toolbarHtml).not.toContain('computer-window-picker');

    const settlingHtml = renderToStaticMarkup(
      React.createElement(ComputerHandbackBanner, {
        hint: {
          leaseId: 'lease-1', sessionId: 'sess-1', controlEpoch: 2, appName: '备忘录',
          windowTitle: '周会记录', settling: true, expiresAtMs: Date.now() + 95_000, remainingSeconds: 95,
        },
        onConfirmHandback: () => {}, onDismissHandback: () => {},
      }),
    );
    expect(settlingHtml).toContain('data-slot="computer-handback-banner"');
    expect(settlingHtml).toContain('正在收尾上一步操作，暂不可交还');
    expect(settlingHtml).toContain('120 秒');
    expect(settlingHtml).toMatch(/<button[^>]*data-slot="computer-handback-confirm"[^>]*disabled=""/);

    const readyHtml = renderToStaticMarkup(
      React.createElement(ComputerHandbackBanner, {
        hint: {
          leaseId: 'lease-1', sessionId: 'sess-1', controlEpoch: 2, appName: '备忘录',
          settling: false, expiresAtMs: Date.now() + 80_000, remainingSeconds: 80,
        },
        onConfirmHandback: () => {}, onDismissHandback: () => {},
      }),
    );
    expect(readyHtml).toContain('交还并重新读取');
    expect(readyHtml).toContain('结束');
    expect(readyHtml).not.toMatch(/<button[^>]*data-slot="computer-handback-confirm"[^>]*disabled=""/);
  });

  it('submits normal conversation turns directly without manual window arming interception', async () => {
    const startTurnWithWindow = vi.fn();
    const sendCommand = vi.fn().mockResolvedValue({
      status: 'COMMAND_ACK_STATUS_ACCEPTED',
      turnId: 'turn-auto-1',
    });
    setVerdorClientForTests({ computer: { startTurnWithWindow } } as unknown as VerdorClient);
    useSessionStore.setState({ sendCommand });

    let hook!: UseComposerSubmitResult;
    function Harness() {
      hook = useComposerSubmit({
        draftMarkup: '帮我打开网易云音乐并播放收藏列表',
        setDraftWithSync: vi.fn(),
        effectiveSessionId: 'sess-cu-auto',
        effectiveWorkspaceRoot: '/workspace',
        effectiveHarnessKind: 'HARNESS_KIND_BAMBOO',
        isTurnRunning: false,
        closePopovers: vi.fn(),
        capabilitySummary: evaluateHarnessCapabilities(null, normalizeHarnessCapabilities({})),
      });
      return null;
    }
    renderToStaticMarkup(React.createElement(Harness));

    const outcome = await hook.handleSubmit();
    expect(outcome).toBe('sent');
    expect(startTurnWithWindow).not.toHaveBeenCalled();
    expect(sendCommand).toHaveBeenCalledTimes(1);
  });

  it('suppresses ALLOW_ALWAYS on verdor_computer_* approvals while keeping ordinary tools unchanged', () => {
    expect(isComputerUseApproval('verdor_computer_click')).toBe(true);
    expect(isComputerUseApproval('verdor_computer_set_value')).toBe(true);
    expect(isComputerUseApproval('bash')).toBe(false);

    const makeApproval = (toolName: string, reason: string, inputJson: string) =>
      ({
        approvalId: `apr-${toolName}`, sessionId: 'sess-1', turnId: 'turn-1',
        toolName, reason, inputJson, interactionKind: '', options: [], placeholder: '', prefill: '', supportsRewrite: false,
      }) as unknown as Parameters<typeof ApprovalItem>[0]['approval'];

    const computerHtml = renderToStaticMarkup(
      React.createElement(ApprovalItem, {
        approval: makeApproval('verdor_computer_set_value', '在备忘录中输入标题', '{"control":"标题"}'),
        variant: 'dock',
        showConnector: false,
        isPrimaryShortcutTarget: true,
        onDecide: async () => ({ status: 'COMMAND_ACK_STATUS_ACCEPTED' }) as never,
      }),
    );
    expect(computerHtml).toContain('允许执行');
    expect(computerHtml).toContain('拒绝');
    expect(computerHtml).not.toContain('本会话始终允许');
    expect(computerHtml).not.toContain('本协作任务始终允许');

    const regularHtml = renderToStaticMarkup(
      React.createElement(ApprovalItem, {
        approval: makeApproval('bash', '运行构建', '{"command":"pnpm build"}'),
        variant: 'dock',
        showConnector: false,
        isPrimaryShortcutTarget: true,
        onDecide: async () => ({ status: 'COMMAND_ACK_STATUS_ACCEPTED' }) as never,
      }),
    );
    expect(regularHtml).toContain('本会话始终允许');
  });

  it('renders unified ComputerUseRimContent inside DockedRim for active, confirmation, and handback states', () => {
    const activeHtml = renderToStaticMarkup(
      React.createElement(ComputerUseRimContent, {
        activeLease: {
          leaseId: 'lease-rim-1',
          sessionId: 'sess-1',
          turnId: 'turn-1',
          controlEpoch: 1,
          state: 'active',
          targetAlias: '备忘录 #1',
          appName: '备忘录',
          windowTitle: '产品规划',
          targetAlive: true,
        },
        pendingConfirm: null,
        handbackHint: null,
        onRespondConfirmation: () => {},
        onTakeover: () => {},
        onStop: () => {},
        onConfirmHandback: () => {},
        onDismissHandback: () => {},
      }),
    );
    expect(activeHtml).toContain('data-slot="computer-active-rim"');
    expect(activeHtml).toContain('正在操作「备忘录 · 产品规划」');
    expect(activeHtml).toContain('双击窗口可接管');
    expect(activeHtml).toContain('data-slot="computer-rim-takeover"');
    expect(activeHtml).toContain('data-slot="computer-rim-stop"');

    const uacWaitHtml = renderToStaticMarkup(
      React.createElement(ComputerUseRimContent, {
        activeLease: {
          leaseId: 'lease-rim-uac',
          sessionId: 'sess-1',
          turnId: 'turn-1',
          controlEpoch: 1,
          state: 'active',
          reason: 'awaiting_elevation',
          targetAlias: '工具 #1',
          appName: '工具',
          targetAlive: true,
        },
        pendingConfirm: null,
        handbackHint: null,
        onRespondConfirmation: () => {},
        onTakeover: () => {},
        onStop: () => {},
        onConfirmHandback: () => {},
        onDismissHandback: () => {},
      }),
    );
    expect(uacWaitHtml).toContain('Windows 正在请求管理员权限，请在本机确认或取消后继续');
    expect(uacWaitHtml).toContain('bg-amber');
    expect(uacWaitHtml).toContain('text-amber');

    const authRequest = {
      confirmId: 'cfm-app-1',
      leaseId: 'lease-auto-1',
      sessionId: 'sess-1',
      controlEpoch: 1,
      appId: 'com.apple.notes',
      appName: '备忘录',
      windowTitle: '产品规划',
      controlLabel: '备忘录 · 产品规划',
      actionLabel: '首次授权幽篁读取并操作此软件',
      actionKind: 'authorize_app',
    } as const;
    expect(selectComputerConfirmation(authRequest, 'sess-2', null)).toBeNull();
    expect(selectComputerConfirmation(authRequest, null, null)).toBeNull();
    expect(selectComputerConfirmation({ ...authRequest, sessionId: '' }, 'sess-1', null)).toBeNull();

    const appAuthHtml = renderToStaticMarkup(
      React.createElement(ComputerUseRimContent, {
        activeLease: null,
        pendingConfirm: selectComputerConfirmation(authRequest, 'sess-1', null),
        handbackHint: null,
        onRespondConfirmation: () => {},
        onTakeover: () => {},
        onStop: () => {},
        onConfirmHandback: () => {},
        onDismissHandback: () => {},
      }),
    );
    expect(appAuthHtml).toContain('data-slot="computer-confirm-rim"');
    expect(appAuthHtml).toContain('data-action-kind="authorize_app"');
    expect(appAuthHtml).toContain('首次授权操作软件');
    expect(appAuthHtml).toContain('允许此软件');
    expect(appAuthHtml).toContain('随时可在设置中撤销');
    expect(appAuthHtml).not.toContain('data-slot="computer-rim-takeover"');

    const confirmHtml = renderToStaticMarkup(
      React.createElement(ComputerUseRimContent, {
        activeLease: null,
        pendingConfirm: {
          confirmId: 'cfm-1',
          leaseId: 'lease-rim-1',
          controlEpoch: 1,
          appName: '备忘录',
          windowTitle: '产品规划',
          controlLabel: '正文输入区',
          actionLabel: '写入文本内容',
          actionKind: 'set_value',
          proposedValue: '已完成复核',
        },
        handbackHint: null,
        onRespondConfirmation: () => {},
        onTakeover: () => {},
        onStop: () => {},
        onConfirmHandback: () => {},
        onDismissHandback: () => {},
      }),
    );
    expect(confirmHtml).toContain('data-slot="computer-confirm-rim"');
    expect(confirmHtml).toContain('确认窗口操作');
    expect(confirmHtml).toContain('已完成复核');
    expect(confirmHtml).toContain('data-slot="computer-confirm-allow-once"');
    expect(confirmHtml).toContain('data-slot="computer-confirm-deny"');
    expect(confirmHtml).toContain('仅这一次');

    const handbackHtml = renderToStaticMarkup(
      React.createElement(ComputerUseRimContent, {
        activeLease: null,
        pendingConfirm: null,
        handbackHint: {
          leaseId: 'lease-rim-1',
          sessionId: 'sess-1',
          controlEpoch: 1,
          appName: '备忘录',
          settling: false,
          expiresAtMs: Date.now() + 90_000,
          remainingSeconds: 90,
        },
        onRespondConfirmation: () => {},
        onTakeover: () => {},
        onStop: () => {},
        onConfirmHandback: () => {},
        onDismissHandback: () => {},
      }),
    );
    expect(handbackHtml).toContain('data-slot="computer-handback-rim"');
    expect(handbackHtml).toContain('交还并重新读取');
    expect(handbackHtml).toContain('结束');
  });
});
