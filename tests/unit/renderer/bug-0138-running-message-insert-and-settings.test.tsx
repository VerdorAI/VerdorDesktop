import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeHarnessCapabilities } from '@shared/types/index';
import { evaluateHarnessCapabilities } from '@/entities/harness/capabilities';
import { createEmptySessionViewState } from '@/entities/timeline/types';
import { RemoteQueueItemActions, RemoteQueueRimContent } from '@/features/chat-timeline/ComposerRimContents';
import { ComposerToolbar } from '@/features/composer/ComposerToolbar';
import { useComposerSubmit, type UseComposerSubmitResult } from '@/features/composer/useComposerSubmit';
import { SETTINGS_SEARCH_INDEX } from '@/features/settings/searchIndex';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

vi.mock('@/stores/session.store', async (load) => {
  const actual = await load<typeof import('@/stores/session.store')>();
  const store = actual.useSessionStore;
  const selectState = (select: (s: ReturnType<typeof store.getState>) => unknown) =>
    select(store.getState());
  return { ...actual, useSessionStore: Object.assign(selectState, store) };
});

vi.mock('@/stores/ui.store', async (load) => {
  const actual = await load<typeof import('@/stores/ui.store')>();
  const store = actual.useUiStore;
  const selectState = (select: (s: ReturnType<typeof store.getState>) => unknown) =>
    select(store.getState());
  return { ...actual, useUiStore: Object.assign(selectState, store) };
});

const originalUi = useUiStore.getState();
const originalSession = useSessionStore.getState();

afterEach(() => {
  useUiStore.setState(originalUi);
  useSessionStore.setState(originalSession);
  resetVerdorClientForTests();
  vi.restoreAllMocks();
});

function mountComposer(options: {
  runningSendMode: 'steer' | 'follow_up';
  supportsSteer: boolean;
  kind?: 'HARNESS_KIND_ACP' | 'HARNESS_KIND_ANTIGRAVITY';
  tier?: 'STEER_CAPABILITY_NATIVE_STEER' | 'STEER_CAPABILITY_SEGMENT_RESUME';
  draftMarkup?: string;
  includeModelOverrideInTurn?: boolean;
  selectedModelProvider?: string;
  selectedModelId?: string;
  isTurnRunning?: boolean;
}) {
  const pushToast = vi.fn();
  useUiStore.setState({
    runningSendMode: options.runningSendMode,
    // 故意把旧字段设为 false，验证已彻底脱离实验开关门控（BUG 0138）
    realtimeDeliveryEnabled: false,
    pushToast,
  });
  const capabilities = normalizeHarnessCapabilities({
    daemonFollowUp: true,
    supportsSteer: options.supportsSteer,
    steerCapability: options.tier,
    supportsFollowUp: true,
  });
  const send = vi.fn().mockResolvedValue({ status: 'COMMAND_ACK_STATUS_ACCEPTED' });
  const setDraft = vi.fn();
  const enqueue = vi.fn();
  const view = {
    ...createEmptySessionViewState(),
    capabilities,
    activeTurnId: options.isTurnRunning === false ? '' : 'turn-A',
  };
  useSessionStore.setState({ sendCommand: send, view });

  let hook!: UseComposerSubmitResult;
  function Harness() {
    hook = useComposerSubmit({
      draftMarkup: options.draftMarkup ?? '补充要求 B',
      setDraftWithSync: setDraft,
      effectiveSessionId: 'sess-0138',
      effectiveWorkspaceRoot: '/workspace',
      effectiveHarnessKind: options.kind ?? 'HARNESS_KIND_CODEX',
      isTurnRunning: options.isTurnRunning ?? true,
      closePopovers: vi.fn(),
      capabilitySummary: evaluateHarnessCapabilities(null, capabilities),
      onLocalQueueEnqueue: enqueue,
      includeModelOverrideInTurn: options.includeModelOverrideInTurn,
      selectedModelProvider: options.selectedModelProvider,
      selectedModelId: options.selectedModelId,
    });
    return null;
  }
  renderToStaticMarkup(React.createElement(Harness));
  return { hook, send, setDraft, enqueue, pushToast };
}

describe('BUG 0138 · 运行中同轮插入、反转快捷键与设置精简', () => {
  it.each([
    {
      defaultMode: 'steer' as const,
      intent: undefined,
      expectedIntent: 'DELIVERY_INTENT_INSERT',
      expectedTurnId: 'turn-A',
    },
    {
      defaultMode: 'steer' as const,
      intent: 'alternate' as const,
      expectedIntent: 'DELIVERY_INTENT_ENQUEUE',
      expectedTurnId: undefined,
    },
    {
      defaultMode: 'follow_up' as const,
      intent: undefined,
      expectedIntent: 'DELIVERY_INTENT_ENQUEUE',
      expectedTurnId: undefined,
    },
    {
      defaultMode: 'follow_up' as const,
      intent: 'alternate' as const,
      expectedIntent: 'DELIVERY_INTENT_INSERT',
      expectedTurnId: 'turn-A',
    },
  ])(
    '默认 $defaultMode + intent=$intent 严格投递 $expectedIntent 且不改偏好',
    async ({ defaultMode, intent, expectedIntent, expectedTurnId }) => {
      const { hook, send, enqueue } = mountComposer({
        runningSendMode: defaultMode,
        supportsSteer: true,
      });

      const outcome = await hook.handleSubmit(intent);
      expect(outcome).toBe('queued');
      expect(enqueue).not.toHaveBeenCalled();
      expect(send).toHaveBeenCalledExactlyOnceWith({
        clientCmdId: expect.any(String),
        sessionId: 'sess-0138',
        deliverTurn: {
          content: { prompt: '补充要求 B', mentions: [] },
          intent: expectedIntent,
          ...(expectedTurnId ? { expectedTurnId } : {}),
        },
      });
      // 组合键仅反转本次发送，不修改用户默认偏好
      expect(useUiStore.getState().runningSendMode).toBe(defaultMode);
    },
  );

  it.each(['HARNESS_KIND_ACP', 'HARNESS_KIND_ANTIGRAVITY'] as const)(
    '%s 前端不再越界覆写用户偏好或改投排队，始终按用户意图向后端透传由 Daemon 权威裁决',
    async (kind) => {
      const { hook, send } = mountComposer({
        kind,
        runningSendMode: 'steer',
        supportsSteer: false,
        tier: 'STEER_CAPABILITY_SEGMENT_RESUME',
      });
      expect(hook.runningMode).toBe('steer');
      expect(hook.steerSupported).toBe(false);
      // Enter 按用户偏好发 DELIVERY_INTENT_INSERT；⌘/Ctrl + Enter 仅本次反转为 ENQUEUE。
      expect(await hook.handleSubmit()).toBe('queued');
      expect(send).toHaveBeenLastCalledWith({
        clientCmdId: expect.any(String),
        sessionId: 'sess-0138',
        deliverTurn: {
          content: { prompt: '补充要求 B', mentions: [] },
          intent: 'DELIVERY_INTENT_INSERT',
          expectedTurnId: 'turn-A',
        },
      });
      expect(await hook.handleSubmit('alternate')).toBe('queued');
      expect(send).toHaveBeenLastCalledWith({
        clientCmdId: expect.any(String),
        sessionId: 'sess-0138',
        deliverTurn: {
          content: { prompt: '补充要求 B', mentions: [] },
          intent: 'DELIVERY_INTENT_ENQUEUE',
        },
      });
      expect(useUiStore.getState().runningSendMode).toBe('steer');
    },
  );

  it('Antigravity 原生插入与排队受理按用户意图透传且不弹 Toast 通知', async () => {
    const { hook, send, pushToast } = mountComposer({
      kind: 'HARNESS_KIND_ANTIGRAVITY',
      runningSendMode: 'steer',
      supportsSteer: true,
      tier: 'STEER_CAPABILITY_NATIVE_STEER',
    });
    expect(hook.steerSupported).toBe(true);
    expect(await hook.handleSubmit()).toBe('queued');
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        deliverTurn: expect.objectContaining({
          intent: 'DELIVERY_INTENT_INSERT',
          expectedTurnId: 'turn-A',
        }),
      }),
    );
    expect(pushToast).not.toHaveBeenCalled();

    const followUp = mountComposer({
      kind: 'HARNESS_KIND_ANTIGRAVITY',
      runningSendMode: 'follow_up',
      supportsSteer: true,
      tier: 'STEER_CAPABILITY_NATIVE_STEER',
    });
    expect(await followUp.hook.handleSubmit()).toBe('queued');
    expect(followUp.pushToast).not.toHaveBeenCalled();
  });

  it('空闲时正常直发，不走队列', async () => {
    const { hook, send } = mountComposer({
      runningSendMode: 'follow_up',
      supportsSteer: true,
      isTurnRunning: false,
      draftMarkup: '新任务 A',
    });
    const outcome = await hook.handleSubmit();
    expect(outcome).toBe('sent');
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        sessionId: 'sess-0138',
        deliverTurn: expect.objectContaining({
          intent: 'DELIVERY_INTENT_AUTO',
          content: { prompt: '新任务 A', mentions: [] },
        }),
      }),
    );
  });

  it('后端权威拒绝同轮插入时前端保留草稿并原样展示服务端拒绝原因，绝不在前端静默改投排队', async () => {
    const unsupported = mountComposer({
      runningSendMode: 'steer',
      supportsSteer: false,
      draftMarkup: '无法插入的补充',
    });
    unsupported.send.mockResolvedValueOnce({
      status: 'COMMAND_ACK_STATUS_REJECTED',
      message: '当前引擎暂不支持运行中插入当前轮，草稿已保留，可改选排队发送',
    });
    expect(await unsupported.hook.handleSubmit()).toBe('failed');
    expect(unsupported.send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        deliverTurn: expect.objectContaining({
          intent: 'DELIVERY_INTENT_INSERT',
          content: { prompt: '无法插入的补充', mentions: [] },
        }),
      }),
    );
    expect(unsupported.setDraft).not.toHaveBeenCalled();
    expect(unsupported.pushToast).toHaveBeenCalledWith(
      expect.stringContaining('草稿已保留'),
      'warning',
    );

    const withModelOverride = mountComposer({
      runningSendMode: 'steer',
      supportsSteer: true,
      draftMarkup: '换模型插入',
      includeModelOverrideInTurn: true,
      selectedModelProvider: 'openai',
      selectedModelId: 'gpt-5',
    });
    withModelOverride.send.mockResolvedValueOnce({
      status: 'COMMAND_ACK_STATUS_REJECTED',
      message: '带附件或切换模型的消息暂不支持原生插入当前轮，草稿已保留，可改选排队发送',
    });
    expect(await withModelOverride.hook.handleSubmit()).toBe('failed');
    expect(withModelOverride.send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        deliverTurn: expect.objectContaining({
          intent: 'DELIVERY_INTENT_INSERT',
          content: expect.objectContaining({
            prompt: '换模型插入',
            modelProvider: 'openai',
            modelId: 'gpt-5',
          }),
        }),
      }),
    );
    expect(withModelOverride.setDraft).not.toHaveBeenCalled();
    expect(withModelOverride.pushToast).toHaveBeenCalledWith(
      expect.stringContaining('草稿已保留'),
      'warning',
    );
  });

  it('ComposerToolbar 在运行中与空闲态均严禁渲染「插入 / 排队」模式切换器（design/0019 §5.6 / BUG 0045 防回归）', () => {
    const baseProps = {
      mode: 'chat' as const,
      sessionId: 'sess-0138',
      isDisconnected: false,
      isSubmitting: false,
      steerSupported: true,
      isLocalQueueMode: false,
      capabilitySummary: evaluateHarnessCapabilities(null, null),
      activeProvider: {
        providerId: 'antigravity',
        displayName: 'Google Antigravity',
        harnessKind: 'HARNESS_KIND_ANTIGRAVITY' as const,
        available: true,
        configOptions: [],
        capabilities: { supportsMultimodalImage: true },
      } as unknown as React.ComponentProps<typeof ComposerToolbar>['activeProvider'],
      providers: [],
      canSwitchProvider: false,
      onSelectProvider: vi.fn(),
      configOptions: [],
      onPickExternalFiles: vi.fn(),
      onTriggerShortcut: vi.fn(),
      interrupting: false,
      onInterrupt: vi.fn(),
      submitDisabled: false,
      onSubmit: vi.fn(),
    };

    for (const runningMode of ['steer', 'follow_up'] as const) {
      for (const isTurnRunning of [true, false]) {
        const html = renderToStaticMarkup(
          React.createElement(ComposerToolbar, {
            ...baseProps,
            runningMode,
            isTurnRunning,
          }),
        );
        expect(html).not.toContain('data-slot="composer-running-mode-switch"');
        expect(html).not.toContain('data-slot="composer-mode-steer"');
        expect(html).not.toContain('data-slot="composer-mode-follow-up"');
      }
    }
  });

  it('insertRemoteDeliveryNow 通过 ManageDelivery.insertNowDeliveryId 原子发起不中断同轮插入', async () => {
    const sendSessionCommand = vi.fn().mockResolvedValue({
      status: 'COMMAND_ACK_STATUS_ACCEPTED',
      disposition: 'DELIVERY_DISPOSITION_STEERING',
      deliveryId: 'del-q1',
    });
    setVerdorClientForTests({
      sendSessionCommand,
    } as unknown as Parameters<typeof setVerdorClientForTests>[0]);

    await originalSession.insertRemoteDeliveryNow('sess-0138', 'del-q1');
    expect(sendSessionCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'sess-0138',
        manageDelivery: { insertNowDeliveryId: 'del-q1' },
      }),
    );
  });

  it('多条待发默认折叠并保留队首操作和待核对提醒，单条不显示折叠按钮', () => {
    const renderQueue = (followUp: string[]) => renderToStaticMarkup(
      React.createElement(RemoteQueueRimContent, {
        paused: false, hasPendingRemote: true, issuesComplete: true, canRetrieve: true,
        busy: false, hasBlockingGate: false,
        recoverable: [{ id: 'unknown', state: 'unknown', text: '请核对这条消息' }],
        steering: [], followUp, followUpIds: ['first', 'second'],
        onQueueAction: vi.fn(), onRecoverDraft: vi.fn(),
        renderItemActions: (id) => React.createElement('button', null, `编辑 ${id}`),
      }),
    );
    const folded = renderQueue(['队首消息', '第二条消息']);
    expect(folded).toContain('aria-expanded="false"');
    expect(folded).toContain('展开全部 2 条待发消息');
    expect(folded).toContain('队首消息');
    expect(folded).toContain('编辑 first');
    expect(folded).toMatch(/aria-label="暂停发送"[^>]*><svg/);
    expect(folded).toMatch(/aria-label="全部撤回并编辑"[^>]*><svg/);
    expect(folded).not.toMatch(/>(暂停|暂停发送|全部撤回并编辑)</);
    expect(folded).toContain('请核对这条消息');
    expect(folded).not.toContain('第二条消息');
    expect(folded).not.toContain('编辑 second');
    expect(folded).toContain('data-stacked="true"');
    expect(folded).toContain('data-slot="remote-queue-stack-toggle"');
    expect(folded.match(/data-slot="remote-queue-stack-layer"/g)).toHaveLength(1);
    expect(renderQueue(['一', '二', '三', '四']).match(/data-slot="remote-queue-stack-layer"/g)).toHaveLength(2);
    expect(renderQueue(['队首消息'])).not.toContain('remote-queue-toggle');
  });

  it('RemoteQueueRimContent 展开后仅为排队项开启同轮插入槽位，并与停止并发送区分', () => {
    const calls: Array<{ id?: string; canPromote: boolean; canInsertInTurn?: boolean }> = [];
    const html = renderToStaticMarkup(
      React.createElement(RemoteQueueRimContent, {
        paused: false,
        hasPendingRemote: true,
        issuesComplete: true,
        canRetrieve: true,
        busy: false,
        hasBlockingGate: false,
        recoverable: [],
        defaultExpanded: true,
        steering: ['已在插入'],
        steeringIds: ['s1'],
        followUp: ['排队任务 C'],
        followUpIds: ['f1'],
        attachmentSummaryById: new Map([['f1', '1 张图片']]),
        onQueueAction: vi.fn(),
        onRecoverDraft: vi.fn(),
        renderItemActions: (id, canPromote, canInsertInTurn) => {
          calls.push({ id, canPromote, canInsertInTurn });
          return React.createElement(
            'div',
            null,
            canInsertInTurn
              ? React.createElement('button', { 'data-slot': 'insert-now-delivery' }, '插入当前轮')
              : null,
            React.createElement('button', { 'data-slot': 'dispatch-now-delivery' }, '停止并发送'),
          );
        },
      }),
    );

    expect(html).toContain('aria-expanded="true"');
    expect(html).not.toContain('remote-queue-stack-layer');
    expect(html).toContain('>插入<');
    expect(html).not.toContain('>待插入<');
    expect(html).not.toContain('>插入中<');
    expect(html).toContain('>排队<');
    expect(html).toContain('1 张图片 ·');
    expect(html).toContain('已在插入');
    expect(html).toContain('排队任务 C');
    expect(calls).toEqual([
      { id: 's1', canPromote: false, canInsertInTurn: false },
      { id: 'f1', canPromote: true, canInsertInTurn: true },
    ]);
    expect(html).toContain('data-slot="insert-now-delivery"');
    expect(html).toContain('插入当前轮');
    expect(html).toContain('停止并发送');
  });

  it('RemoteQueueItemActions 右侧仅渲染发送、编辑、删除三个图标按钮且无文字标签', () => {
    const onAction = vi.fn();
    const html = renderToStaticMarkup(
      React.createElement(RemoteQueueItemActions, {
        deliveryId: 'f1',
        issuesComplete: true,
        isTurnRunning: true,
        canInsertInTurn: true,
        supportsInTurnSteer: true,
        paused: false,
        busy: false,
        hasBlockingGate: true, // 普通工具审批期间仍允许插入当前轮（BUG 0147）
        hasPendingAskQuestion: false,
        onAction,
      }),
    );

    const buttons = html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
    expect(buttons).toHaveLength(3);
    expect(html).toContain('data-slot="insert-now-delivery"');
    expect(html).toContain('data-slot="withdraw-delivery"');
    expect(html).toContain('data-slot="delete-delivery"');
    // 三个按钮全部使用图标，不含旧文字标签
    for (const btn of buttons) {
      expect(btn).toContain('<svg');
      const strippedText = btn.replace(/<[^>]+>/g, '').trim();
      expect(strippedText).toBe('');
    }
    expect(html).not.toContain('>插入当前轮<');
    expect(html).not.toContain('>停止并发送<');
    expect(html).not.toContain('>置顶<');
    expect(html).not.toContain('>撤回并编辑<');
    // 普通工具审批期间（非问答决策）发送插入图标保持可点击
    expect(buttons[0]).not.toContain('disabled=""');
    expect(buttons[0]).toContain('aria-label="插入当前轮"');
    expect(buttons[1]).toContain('aria-label="编辑此消息"');
    expect(buttons[2]).toContain('aria-label="删除此消息"');

    // 未验证原生同轮插入的 ACP 只能置顶等自然结束，不能触发 user_send_now。
    const renderQueueAction = (overrides: Partial<React.ComponentProps<typeof RemoteQueueItemActions>> = {}) =>
      React.createElement(RemoteQueueItemActions, {
        deliveryId: 'f2',
        issuesComplete: true,
        isTurnRunning: true,
        canInsertInTurn: true,
        supportsInTurnSteer: false,
        paused: false,
        busy: false,
        hasBlockingGate: false,
        hasPendingAskQuestion: false,
        onAction,
        ...overrides,
      });
    const fallbackHtml = renderToStaticMarkup(renderQueueAction());
    expect(fallbackHtml).toContain('data-slot="promote-delivery"');
    expect(fallbackHtml).toContain('aria-label="本轮结束后优先发送"');
    expect(fallbackHtml).not.toContain('dispatch-now-delivery');
    expect(fallbackHtml).not.toContain('停止当前任务');
    for (const props of [
      { paused: true },
      { supportsInTurnSteer: true, paused: true },
      { supportsInTurnSteer: true, hasPendingAskQuestion: true },
    ]) {
      const blocked = renderToStaticMarkup(renderQueueAction(props));
      expect(blocked).not.toContain('dispatch-now-delivery');
      expect(blocked).toMatch(/<button[^>]*disabled=""/);
    }

    // 运行中的插入消息（canInsertInTurn=false）不渲染发送按钮，仅保留可点击的「编辑」与「删除」按钮。
    const steeringHtml = renderToStaticMarkup(
      renderQueueAction({ supportsInTurnSteer: true, canInsertInTurn: false }),
    );
    const steeringButtons = steeringHtml.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
    expect(steeringButtons).toHaveLength(2);
    expect(steeringHtml).not.toContain('insert-now-delivery');
    expect(steeringHtml).not.toContain('dispatch-now-delivery');
    expect(steeringHtml).not.toContain('promote-delivery');
    expect(steeringHtml).toContain('data-slot="withdraw-delivery"');
    expect(steeringHtml).toContain('data-slot="delete-delivery"');
    expect(steeringButtons[0]).not.toContain('disabled=""');
    expect(steeringButtons[1]).not.toContain('disabled=""');

    const idle = renderToStaticMarkup(renderQueueAction({ isTurnRunning: false }));
    expect(idle).toContain('data-slot="dispatch-now-delivery"');
    expect(idle).toContain('aria-label="立即发送"');
  });

  it('设置搜索索引已移除旧消息队列合并项，仅保留运行中发送方式入口', () => {
    expect(
      SETTINGS_SEARCH_INDEX.find((item) => item.rowId === 'settings-row-message-queues'),
    ).toBeUndefined();
    const sendModeEntry = SETTINGS_SEARCH_INDEX.find(
      (item) => item.rowId === 'settings-row-running-send-mode',
    );
    expect(sendModeEntry).toBeDefined();
    expect(sendModeEntry?.title).toBe('运行中发送方式');
  });
});
