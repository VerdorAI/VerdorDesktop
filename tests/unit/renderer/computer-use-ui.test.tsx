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
import { ComputerUseRimContent } from '@/features/composer/ComputerUseRimContent';
import {
  ComputerWindowPickerContent,
  isEligibleWindowExpanded,
} from '@/features/composer/ComputerWindowPickerPopover';
import { useComposerSubmit, type UseComposerSubmitResult } from '@/features/composer/useComposerSubmit';
import { BrowserControlPill } from '@/features/right-side/browser/BrowserControlPill';
import { searchSettingsItems } from '@/features/settings/searchIndex';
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
    expect(agentHtml).toContain('智能体正在浏览你移交的页面 · 双击页面即可接管');
    expect(agentHtml).toContain('data-slot="browser-pill-pause"');
    expect(agentHtml).toContain('data-slot="browser-pill-reclaim"');

    const devtoolsHtml = renderToStaticMarkup(
      React.createElement(BrowserControlPill, { mode: 'paused_by_devtools', devtoolsOpened: true, onAction: () => {} }),
    );
    expect(devtoolsHtml).toContain('data-slot="browser-pill-resume"');
    expect(devtoolsHtml).toContain('disabled=""');
    expect(devtoolsHtml).toContain('恢复控制');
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
    expect(electronHits.some((item) => item.id === 'conversations-computer-use')).toBe(true);

    setMockWindowVerdor(false);
    useConnectionStore.setState({ connection: { ...originalConnection.connection, status: 'connected', isLocalTransport: true } });
    expect(renderToStaticMarkup(React.createElement(ConversationsPrivacySection, {}))).not.toContain('settings-conversations-computer-use-card');

    setMockWindowVerdor(true);
    useConnectionStore.setState({ connection: { ...originalConnection.connection, status: 'connected', isLocalTransport: false } });
    expect(renderToStaticMarkup(React.createElement(ConversationsPrivacySection, {}))).not.toContain('settings-conversations-computer-use-card');

    useConnectionStore.setState({ connection: { ...originalConnection.connection, status: 'connected', isLocalTransport: true } });
    const localElectronDefaultHtml = renderToStaticMarkup(React.createElement(ConversationsPrivacySection, {}));
    expect(localElectronDefaultHtml).toContain('data-slot="settings-conversations-computer-use-card"');
    expect(localElectronDefaultHtml).toContain('允许智能体操作此电脑');
    expect(localElectronDefaultHtml).not.toContain('允许在确认后发送窗口画面');

    useComputerStore.setState({
      status: {
        computerUseEnabled: true,
        imagesEnabled: false,
        localTransportReady: true,
        capabilities: {
          semanticRead: false, semanticWrite: false, singleWindowImage: false,
          overlayPositioning: true, independentStopReady: true, humanInputDetection: true,
          accessibilityPermission: 'missing', screenRecordingPermission: 'granted', missingRequirements: [],
        },
        activeLease: null, handbackHint: null, pendingConfirm: null,
      },
    });
    const focusedSubRowHtml = renderToStaticMarkup(
      React.createElement(ConversationsPrivacySection, { focusRowId: 'settings-row-computer-use-images' }),
    );
    expect(focusedSubRowHtml).toContain('允许在确认后发送窗口画面');
    expect(focusedSubRowHtml).toContain('打开系统设置');
    expect(focusedSubRowHtml).not.toMatch(/\b(AX|UDS|PID|UIA|AT-SPI|TCC|ScreenCaptureKit)\b/);
  });

  it('renders single-window picker read-scope disclosure and 120s handback banner settling gate', () => {
    const win = {
      targetId: 'win-1', alias: 'notes-1', fingerprint: 'fp-notes-1',
      appName: '备忘录', windowTitle: '周会记录', disambiguatorLabel: '工作区窗口 #1',
    };
    const pickerHtml = renderToStaticMarkup(
      React.createElement(ComputerWindowPickerContent, {
        query: '', onQueryChange: () => {}, windows: [win], filteredWindows: [win],
        selectedTargetId: 'win-1', onSelectTargetId: () => {}, onRefreshWindows: () => {},
        onCancel: () => {}, onConfirmArm: () => {},
      }),
    );
    expect(pickerHtml).toContain('备忘录');
    expect(pickerHtml).toContain('周会记录');
    expect(pickerHtml).toContain('工作区窗口 #1');
    expect(pickerHtml).toContain('窗口内可读的文字会发给当前模型，可能进入会话记录');
    expect(pickerHtml).toContain('允许本轮读取此窗口');
    expect(pickerHtml).toContain('取消');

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

    const minimizedWin = {
      targetId: 'win-min',
      alias: 'min-1',
      fingerprint: 'fp-min',
      appName: '表格',
      windowTitle: '预算表',
      disambiguatorLabel: '窗口 #2',
      isMinimized: true,
      bounds: { x: 0, y: 0, width: 800, height: 600 },
    };
    expect(isEligibleWindowExpanded(minimizedWin)).toBe(false);
    expect(
      isEligibleWindowExpanded({
        ...minimizedWin,
        isMinimized: false,
        bounds: { x: 0, y: 0, width: 90, height: 500 },
      }),
    ).toBe(false);
    const minimizedPickerHtml = renderToStaticMarkup(
      React.createElement(ComputerWindowPickerContent, {
        query: '',
        onQueryChange: () => {},
        windows: [minimizedWin],
        filteredWindows: [minimizedWin],
        selectedTargetId: null,
        onSelectTargetId: () => {},
        onRefreshWindows: () => {},
        onCancel: () => {},
        onConfirmArm: () => {},
      }),
    );
    expect(minimizedPickerHtml).toContain('data-expanded="false"');
    expect(minimizedPickerHtml).toContain('请先展开此窗口');
  });

  it('routes armed-window turns strictly through startTurnWithWindow and never falls back to sendCommand', async () => {
    const startTurnWithWindow = vi.fn().mockResolvedValue({ ok: true, leaseId: 'lease-9', turnId: 'turn-9', controlEpoch: 1 });
    const sendCommand = vi.fn();
    setVerdorClientForTests({ computer: { startTurnWithWindow } } as unknown as VerdorClient);

    useSessionStore.setState({ sendCommand });
    const armedSample = {
      sessionId: 'sess-cu-1', targetId: 'win-notes', alias: 'notes-1', fingerprint: 'fp-123',
      appName: '备忘录', windowTitle: '周报', disambiguatorLabel: '窗口 #1', armedAt: 1000,
    };
    useComputerStore.setState({ armedBySession: { 'sess-cu-1': armedSample } });

    let hook!: UseComposerSubmitResult;
    function Harness() {
      hook = useComposerSubmit({
        draftMarkup: '帮我整理备忘录要点', setDraftWithSync: vi.fn(),
        effectiveSessionId: 'sess-cu-1', effectiveWorkspaceRoot: '/workspace',
        effectiveHarnessKind: 'HARNESS_KIND_BAMBOO', isTurnRunning: false, closePopovers: vi.fn(),
        capabilitySummary: evaluateHarnessCapabilities(null, normalizeHarnessCapabilities({})),
      });
      return null;
    }
    renderToStaticMarkup(React.createElement(Harness));

    const outcome = await hook.handleSubmit();
    expect(outcome).toBe('sent');
    expect(sendCommand).not.toHaveBeenCalled();
    expect(startTurnWithWindow).toHaveBeenCalledTimes(1);
    expect(startTurnWithWindow.mock.calls[0][0]).toMatchObject({
      sessionId: 'sess-cu-1', targetId: 'win-notes', targetAlias: 'notes-1',
      targetFingerprint: 'fp-123', submitTurn: { prompt: '帮我整理备忘录要点' },
    });
    expect(typeof startTurnWithWindow.mock.calls[0][0].clientCmdId).toBe('string');
    expect(useComputerStore.getState().getArmedWindow('sess-cu-1')).toBeNull();

    resetVerdorClientForTests();
    useComputerStore.setState({ armedBySession: { 'sess-cu-1': armedSample } });
    expect(await hook.handleSubmit()).toBe('failed');
    expect(sendCommand).not.toHaveBeenCalled();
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
