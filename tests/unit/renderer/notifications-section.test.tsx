import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

import type { NoticeFrame__Output } from '@shared/gen/verdor/core/v1/NoticeFrame';
import { DEFAULT_NOTIFICATION_PREFERENCES } from '@shared/types/notifications';
import { NotificationsSection, searchSettingsItems } from '@/features/settings';
import { createPlatformCapabilities } from '@/platform/capabilities';
import {
  resetVerdorClientForTests,
  setSimulatedRuntimeOverride,
} from '@/platform/runtime';
import { WebNotificationsBridge } from '@/platform/web/notifications';
import { useUiStore } from '@/stores/ui.store';

const origNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const origNotificationDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'Notification');
const origDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');

function mockPlatformNavigator(platformStr: string): void {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { platform: platformStr, userAgent: platformStr },
  });
}

afterEach(() => {
  resetVerdorClientForTests();
  useUiStore.getState().reset();
  if (origNavigatorDescriptor) {
    Object.defineProperty(globalThis, 'navigator', origNavigatorDescriptor);
  }
  if (origNotificationDescriptor) {
    Object.defineProperty(globalThis, 'Notification', origNotificationDescriptor);
  } else {
    delete (globalThis as { Notification?: unknown }).Notification;
  }
  if (origDocumentDescriptor) {
    Object.defineProperty(globalThis, 'document', origDocumentDescriptor);
  } else {
    delete (globalThis as { document?: unknown }).document;
  }
  vi.restoreAllMocks();
});

describe('NotificationsSection · 跨平台条件渲染与自然中文表达', () => {
  it('macOS 桌面端渲染「提醒方式」双图卡、灵动岛设置与桌面未读角标，不渲染浏览器权限横幅', () => {
    mockPlatformNavigator('MacIntel');
    setSimulatedRuntimeOverride('electron');
    useUiStore.getState().updateNotificationPreferences({ macosStyle: 'notch' });

    const html = renderToStaticMarkup(React.createElement(NotificationsSection));
    expect(html).toContain('data-slot="settings-notifications-macos-style"');
    expect(html).toContain('系统通知');
    expect(html).toContain('刘海灵动岛');
    expect(html).toContain('预览灵动岛提醒');
    expect(html).toContain('在刘海显示后台进行中任务');
    expect(html).toContain('全屏应用时暂停灵动岛');
    expect(html).toContain('共享屏幕或录屏时隐藏');
    expect(html).toContain('应用图标未读标记');
    expect(html).toContain('显示消息摘要');
    expect(html).not.toContain('data-slot="settings-notifications-web-permission-banner"');
  });

  it('非 macOS 桌面端（Windows/Linux）彻底隐藏「提醒方式」及灵动岛选项，保留系统测试与角标', () => {
    mockPlatformNavigator('Win32');
    setSimulatedRuntimeOverride('electron');

    const html = renderToStaticMarkup(React.createElement(NotificationsSection));
    expect(html).not.toContain('data-slot="settings-notifications-macos-style"');
    expect(html).not.toContain('刘海灵动岛');
    expect(html).toContain('发送测试通知');
    expect(html).toContain('应用图标未读标记');
    expect(html).not.toContain('data-slot="settings-notifications-web-permission-banner"');
  });

  it('纯 Web 端彻底隐藏灵动岛与桌面角标，呈现礼貌的「开启浏览器通知」引导条', () => {
    mockPlatformNavigator('MacIntel');
    setSimulatedRuntimeOverride('web');

    const html = renderToStaticMarkup(React.createElement(NotificationsSection));
    expect(html).not.toContain('data-slot="settings-notifications-macos-style"');
    expect(html).not.toContain('应用图标未读标记');
    expect(html).toContain('data-slot="settings-notifications-web-permission-banner"');
    expect(html).toContain('开启浏览器通知');
    expect(html).toContain('发送测试通知');
  });

  it('跨分区搜索索引按运行时能力裁剪「刘海灵动岛」与「应用图标未读标记」', () => {
    mockPlatformNavigator('MacIntel');
    const electronCaps = createPlatformCapabilities('electron');
    const webCaps = createPlatformCapabilities('web');

    expect(searchSettingsItems('灵动岛', electronCaps).some((i) => i.sectionId === 'notifications')).toBe(
      true,
    );
    expect(searchSettingsItems('灵动岛', webCaps)).toHaveLength(0);
    expect(searchSettingsItems('未读角标', electronCaps)).toHaveLength(1);
    expect(searchSettingsItems('未读角标', webCaps)).toHaveLength(0);

    mockPlatformNavigator('Win32');
    expect(searchSettingsItems('灵动岛', electronCaps)).toHaveLength(0);
  });
});

describe('WebNotificationsBridge · 零自动索权、标签页后台投递与审批自动关闭', () => {
  it('构造时不自动请求权限，仅在 requestWebPermission 点击手势内申请；后台收帧弹出并在审批解决时自动关闭', async () => {
    const closeSpy = vi.fn();
    const requestPermission = vi.fn(async () => {
      FakeNotification.permission = 'granted';
      return 'granted' as NotificationPermission;
    });
    const created: Array<{ title: string; options?: NotificationOptions; onclick?: () => void }> = [];

    class FakeNotification {
      static permission: NotificationPermission = 'default';
      static requestPermission = requestPermission;
      onclick: (() => void) | null = null;
      onclose: (() => void) | null = null;
      constructor(title: string, options?: NotificationOptions) {
        const entry = { title, options, onclick: undefined as (() => void) | undefined };
        created.push(entry);
        setTimeout(() => {
          entry.onclick = this.onclick ?? undefined;
        }, 0);
      }
      close() {
        closeSpy();
        this.onclose?.();
      }
    }

    Object.defineProperty(globalThis, 'Notification', {
      configurable: true,
      value: FakeNotification,
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        visibilityState: 'hidden',
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });

    const bridge = new WebNotificationsBridge({
      readPreferences: () => DEFAULT_NOTIFICATION_PREFERENCES,
    });

    // 严禁构造期自动调用 requestPermission
    expect(requestPermission).not.toHaveBeenCalled();

    const statusBefore = await bridge.getStatus();
    expect(statusBefore.webPermission).toBe('default');

    const statusAfter = await bridge.requestWebPermission();
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(statusAfter.webPermission).toBe('granted');

    const approvalFrame: NoticeFrame__Output = {
      noticeId: 'web-apr-1',
      timestampUnixMs: '1700000000000',
      payload: 'approvalPending',
      approvalPending: {
        approvalId: 'apr-web-1',
        sessionId: 'sess-1',
        toolCallId: 'tc-web-1',
        toolName: 'bash',
        summary: '运行测试脚本',
        expandsParentScope: false,
        originTitle: '',
        originSessionId: '',
        parentSessionId: '',
        subagentId: '',
        subagentTitle: '',
        originHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
        originModelId: '',
        decisionContext: '',
        interactionKind: 'approval',
      },
    };
    bridge.handleNoticeFrame(approvalFrame, 'node-1');
    expect(created).toHaveLength(1);
    expect(created[0]?.title).toContain('需要你的确认');

    // 收到 approvalResolved 后自动关闭对应浏览器通知
    bridge.handleNoticeFrame(
      {
        noticeId: 'web-res-1',
        timestampUnixMs: '1700000001000',
        payload: 'approvalResolved',
        approvalResolved: {
          approvalId: 'apr-web-1',
          sessionId: 'sess-1',
          decision: 'APPROVAL_DECISION_KIND_ALLOW',
        } as NonNullable<NoticeFrame__Output['approvalResolved']>,
      },
      'node-1',
    );
    expect(closeSpy).toHaveBeenCalledTimes(1);

    bridge.dispose();
  });
});
