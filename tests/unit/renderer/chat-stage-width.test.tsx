import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createMemoryHistory, RouterContextProvider } from '@tanstack/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
  return {
    ...actual,
    create: createLive,
  };
});

import type { DesktopPreferences, PendingApproval__Output } from '@shared/types/index';
import {
  ChatStageResizeHandles,
  computeSymmetricDragWidth,
  WelcomeStage,
  WorkbenchCorridorContext,
} from '@/app/layout';
import { createVerdorRouter } from '@/app/routes';
import { ApprovalDock } from '@/features/approval/ApprovalDock';
import { ChatTimeline } from '@/features/chat-timeline/ChatTimeline';
import { SessionChatPage } from '@/features/chat-timeline/SessionChatPage';
import { SubagentConversationView } from '@/features/chat-timeline/SubagentConversationView';
import { ComposerBar } from '@/features/composer/ComposerBar';
import { AppearanceSection } from '@/features/settings/sections/AppearanceSection';
import { SETTINGS_SEARCH_INDEX } from '@/features/settings/searchIndex';
import {
  patchPreferencesInStorage,
  readPreferencesFromStorage,
} from '@/platform/web/storage';
import { useSessionStore } from '@/stores/session.store';
import {
  CHAT_CONTENT_WIDTH_MAX,
  CHAT_CONTENT_WIDTH_MIN,
  getDefaultChatContentWidth,
  resolveChatContentWidthBounds,
  resolveEffectiveChatContentWidth,
  useUiStore,
} from '@/stores/ui.store';
import { sanitizePreferences } from '../../../src/main/storage/store-sanitize';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe('BUG 0036: 主对话容器大屏可拖拽调宽、安全走廊钳制与多视图同步', () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  beforeEach(() => {
    const storage = createMemoryStorage();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { localStorage: storage },
    });
    useUiStore.getState().reset();
    useSessionStore.getState().reset();
  });

  afterEach(() => {
    useUiStore.getState().reset();
    useSessionStore.getState().reset();
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  });

  it('保留三套对话风格默认基础宽度（740 / 720 / 820px）作为默认与复位基准', () => {
    expect(getDefaultChatContentWidth('quiet-tactile')).toBe(740);
    expect(getDefaultChatContentWidth('editorial-study')).toBe(720);
    expect(getDefaultChatContentWidth('precision-workbench')).toBe(820);

    expect(
      resolveEffectiveChatContentWidth({
        chatStageStyle: 'quiet-tactile',
        persistedWidthPx: null,
        chatAvailWidth: 1600,
      }).effectiveWidthPx,
    ).toBe(740);
    expect(
      resolveEffectiveChatContentWidth({
        chatStageStyle: 'editorial-study',
        persistedWidthPx: null,
        chatAvailWidth: 1600,
      }).effectiveWidthPx,
    ).toBe(720);
    expect(
      resolveEffectiveChatContentWidth({
        chatStageStyle: 'precision-workbench',
        persistedWidthPx: null,
        chatAvailWidth: 1600,
      }).effectiveWidthPx,
    ).toBe(820);
  });

  it('安全走廊合理钳制对话宽度，扣减独立占列悬浮看板留白且绝不挤压重叠', () => {
    // 大屏 1600px 无看板：净可用 1600 - 48 = 1552px
    const wideNoBoard = resolveChatContentWidthBounds({
      chatAvailWidth: 1600,
      floatingBoardColumnReservePx: 0,
    });
    expect(wideNoBoard).toEqual({
      minWidthPx: CHAT_CONTENT_WIDTH_MIN,
      maxWidthPx: 1552,
      canResize: true,
    });

    // 开启独立占列悬浮看板（356 + 24 = 380px）：净可用 1600 - 380 - 48 = 1172px
    const wideWithBoard = resolveEffectiveChatContentWidth({
      chatStageStyle: 'quiet-tactile',
      persistedWidthPx: 1400,
      chatAvailWidth: 1600,
      floatingBoardColumnReservePx: 380,
    });
    expect(wideWithBoard.maxWidthPx).toBe(1172);
    expect(wideWithBoard.effectiveWidthPx).toBe(1172);
    expect(wideWithBoard.canResize).toBe(true);
    expect(wideWithBoard.isCustomized).toBe(true);

    // 窄走廊（600px - 48 = 552 <= 560）：无有效调宽余量，禁用拖拽手柄
    const narrow = resolveChatContentWidthBounds({
      chatAvailWidth: 600,
      floatingBoardColumnReservePx: 0,
    });
    expect(narrow.maxWidthPx).toBe(552);
    expect(narrow.canResize).toBe(false);

    // 未挂载走廊上下文（chatAvailWidth = 0）：安全回退全局区间 [560, 1600]
    const fallback = resolveChatContentWidthBounds({ chatAvailWidth: 0 });
    expect(fallback).toEqual({
      minWidthPx: CHAT_CONTENT_WIDTH_MIN,
      maxWidthPx: CHAT_CONTENT_WIDTH_MAX,
      canResize: true,
    });
  });

  it('居中容器左右边缘对称拖拽按 2× 位移计算并严格钳制在走廊上下界内', () => {
    // 右边缘向右拖 100px -> 总宽增加 200px，右缘 1:1 跟随指针
    expect(
      computeSymmetricDragWidth({
        edge: 'right',
        startX: 1000,
        clientX: 1100,
        startWidth: 740,
        minWidthPx: 560,
        maxWidthPx: 1400,
      }),
    ).toBe(940);

    // 左边缘向左拖 75px -> 总宽增加 150px
    expect(
      computeSymmetricDragWidth({
        edge: 'left',
        startX: 400,
        clientX: 325,
        startWidth: 740,
        minWidthPx: 560,
        maxWidthPx: 1400,
      }),
    ).toBe(890);

    // 越界钳制上下限
    expect(
      computeSymmetricDragWidth({
        edge: 'right',
        startX: 1000,
        clientX: 1800,
        startWidth: 740,
        minWidthPx: 560,
        maxWidthPx: 1200,
      }),
    ).toBe(1200);
    expect(
      computeSymmetricDragWidth({
        edge: 'left',
        startX: 400,
        clientX: 700,
        startWidth: 740,
        minWidthPx: 560,
        maxWidthPx: 1200,
      }),
    ).toBe(560);
  });

  it('主进程 sanitizePreferences、Web 本地存储与 useUiStore 完整支持持久化、钳制与 null 复位', () => {
    const defaults: DesktopPreferences = {
      lastMode: null,
      lastWorkspaceRoot: '/tmp',
      sidebarWidth: 264,
      terminalHeight: 240,
      terminalOpen: false,
      clientId: 'cli-test',
    };

    expect(sanitizePreferences({ chatContentMaxWidthPx: 1080 }, defaults).chatContentMaxWidthPx).toBe(
      1080,
    );
    expect(sanitizePreferences({ chatContentMaxWidthPx: 200 }, defaults).chatContentMaxWidthPx).toBe(
      560,
    );
    expect(sanitizePreferences({ chatContentMaxWidthPx: 3200 }, defaults).chatContentMaxWidthPx).toBe(
      1600,
    );
    expect(
      sanitizePreferences({ chatContentMaxWidthPx: null }, defaults).chatContentMaxWidthPx,
    ).toBeUndefined();

    // Web localStorage 持久化与 null 复位
    patchPreferencesInStorage({ chatContentMaxWidthPx: 1120 });
    expect(readPreferencesFromStorage().chatContentMaxWidthPx).toBe(1120);
    patchPreferencesInStorage({ chatContentMaxWidthPx: null });
    expect(readPreferencesFromStorage().chatContentMaxWidthPx).toBeUndefined();

    // UI Store 状态更新、草稿态与复位
    const ui = useUiStore.getState();
    expect(ui.chatContentMaxWidthPx).toBeNull();
    expect(ui.chatContentWidthDraftPx).toBeNull();

    ui.setChatContentWidthDraftPx(980);
    expect(useUiStore.getState().chatContentWidthDraftPx).toBe(980);
    expect(useUiStore.getState().chatContentMaxWidthPx).toBeNull();

    ui.setChatContentMaxWidthPx(1040);
    expect(useUiStore.getState().chatContentMaxWidthPx).toBe(1040);
    expect(useUiStore.getState().chatContentWidthDraftPx).toBeNull();

    ui.setChatContentMaxWidthPx(120);
    expect(useUiStore.getState().chatContentMaxWidthPx).toBe(CHAT_CONTENT_WIDTH_MIN);

    ui.setChatContentMaxWidthPx(9999);
    expect(useUiStore.getState().chatContentMaxWidthPx).toBe(CHAT_CONTENT_WIDTH_MAX);

    ui.resetChatContentMaxWidthPx();
    expect(useUiStore.getState().chatContentMaxWidthPx).toBeNull();
  });

  it('隐式拖拽手柄在桌面端挂载、移动端/超窄走廊自动隐藏，且 px 气泡仅在拖拽瞬间出现', () => {
    const idleHtml = renderToStaticMarkup(
      React.createElement(
        WorkbenchCorridorContext.Provider,
        {
          value: {
            chatAvailWidth: 1440,
            rightSideRouteVisible: true,
            floatingBoardColumnReservePx: 0,
          },
        },
        React.createElement(ChatStageResizeHandles, { desktop: true }),
      ),
    );
    expect(idleHtml).toContain('data-slot="chat-stage-width-handle-left"');
    expect(idleHtml).toContain('data-slot="chat-stage-width-handle-right"');
    expect(idleHtml).toContain('cursor-col-resize');
    // 非拖拽态严禁常驻暴露 px 气泡（spec/0008）
    expect(idleHtml).not.toContain('data-slot="chat-stage-width-chip"');

    // 拖拽中才浮现实时 px 气泡
    useUiStore.getState().setChatContentWidthDraftPx(1024);
    const draggingHtml = renderToStaticMarkup(
      React.createElement(
        WorkbenchCorridorContext.Provider,
        {
          value: {
            chatAvailWidth: 1440,
            rightSideRouteVisible: true,
            floatingBoardColumnReservePx: 0,
          },
        },
        React.createElement(ChatStageResizeHandles, { desktop: true }),
      ),
    );
    expect(draggingHtml).toContain('data-slot="chat-stage-width-chip"');
    expect(draggingHtml).toContain('1024px');

    // 移动端与窄走廊不渲染手柄
    const mobileHtml = renderToStaticMarkup(
      React.createElement(ChatStageResizeHandles, { desktop: false }),
    );
    expect(mobileHtml).toBe('');

    const narrowHtml = renderToStaticMarkup(
      React.createElement(
        WorkbenchCorridorContext.Provider,
        {
          value: {
            chatAvailWidth: 580,
            rightSideRouteVisible: false,
            floatingBoardColumnReservePx: 0,
          },
        },
        React.createElement(ChatStageResizeHandles, { desktop: true }),
      ),
    );
    expect(narrowHtml).toBe('');
  });

  it('自定义宽度同步作用于 ChatTimeline、ComposerBar、ApprovalDock、SessionChatPage、SubagentConversationView 与 WelcomeStage', () => {
    useUiStore.getState().setChatContentMaxWidthPx(1060);

    const corridorValue = {
      chatAvailWidth: 1520,
      rightSideRouteVisible: true,
      floatingBoardColumnReservePx: 0,
    };

    const router = createVerdorRouter(undefined, {
      history: createMemoryHistory({ initialEntries: ['/nodes/local'] }),
    });

    // 1. ChatTimeline + ComposerBar + SessionChatPage（含左右手柄）
    const chatPageHtml = renderToStaticMarkup(
      React.createElement(RouterContextProvider, {
        router,
        children: React.createElement(
          WorkbenchCorridorContext.Provider,
          { value: corridorValue },
          React.createElement(SessionChatPage, { sessionId: 'sess-wide-1' }),
        ),
      }),
    );
    expect(chatPageHtml).toContain('data-slot="chat-timeline-column"');
    expect(chatPageHtml).toContain('data-slot="composer-bar-inner"');
    expect(chatPageHtml).toContain('data-slot="chat-stage-width-handle-left"');
    expect(chatPageHtml).toContain('max-width:1060px');

    // 2. 独立 ChatTimeline 与独立 ComposerBar 同步受走廊钳制（假设悬浮看板占列让位 500px -> 1520 - 500 - 48 = 972px）
    const clampedCorridor = {
      chatAvailWidth: 1520,
      rightSideRouteVisible: true,
      floatingBoardColumnReservePx: 500,
    };
    const clampedTimelineHtml = renderToStaticMarkup(
      React.createElement(
        WorkbenchCorridorContext.Provider,
        { value: clampedCorridor },
        React.createElement(ChatTimeline, { columnBoardReservePx: 500 }),
      ),
    );
    expect(clampedTimelineHtml).toContain('max-width:972px');

    const clampedComposerHtml = renderToStaticMarkup(
      React.createElement(
        WorkbenchCorridorContext.Provider,
        { value: clampedCorridor },
        React.createElement(ComposerBar, { mode: 'chat' }),
      ),
    );
    expect(clampedComposerHtml).toContain('max-width:972px');

    // 3. ApprovalDock (variant="dock")
    const mockApproval = {
      approvalId: 'appr-wide-1',
      sessionId: 'sess-wide-1',
      toolName: 'run_shell',
      summary: '执行构建脚本',
      inputJson: '{"command":"pnpm build"}',
    } as unknown as PendingApproval__Output;
    const dockHtml = renderToStaticMarkup(
      React.createElement(
        WorkbenchCorridorContext.Provider,
        { value: corridorValue },
        React.createElement(ApprovalDock, { variant: 'dock', approvals: [mockApproval] }),
      ),
    );
    expect(dockHtml).toContain('data-slot="approval-dock"');
    expect(dockHtml).toContain('max-width:1060px');

    // 4. SubagentConversationView
    const subagentHtml = renderToStaticMarkup(
      React.createElement(
        WorkbenchCorridorContext.Provider,
        { value: corridorValue },
        React.createElement(SubagentConversationView, {
          subagentId: 'sub-1',
          onBack: () => {},
        }),
      ),
    );
    expect(subagentHtml).toContain('data-slot="subagent-conversation-view"');
    expect(subagentHtml).toContain('data-slot="chat-stage-width-handle-right"');
    expect(subagentHtml).toContain('max-width:1060px');

    // 5. WelcomeStage
    const welcomeHtml = renderToStaticMarkup(
      React.createElement(RouterContextProvider, {
        router,
        children: React.createElement(
          WorkbenchCorridorContext.Provider,
          { value: corridorValue },
          React.createElement(WelcomeStage),
        ),
      }),
    );
    expect(welcomeHtml).toContain('data-slot="welcome-stage-column"');
    expect(welcomeHtml).toContain('data-slot="chat-stage-width-handle-left"');
    expect(welcomeHtml).toContain('max-width:1060px');
  });

  it('AppearanceSection 与设置搜索索引同步暴露对话内容宽度滑块与复位按钮', () => {
    const defaultHtml = renderToStaticMarkup(React.createElement(AppearanceSection));
    expect(defaultHtml).toContain('data-slot="settings-chat-content-width"');
    expect(defaultHtml).toContain('data-slot="settings-chat-width-range"');
    expect(defaultHtml).toContain('默认 740px');
    expect(defaultHtml).not.toContain('data-slot="settings-chat-width-reset"');

    useUiStore.getState().setChatContentMaxWidthPx(1100);
    const customHtml = renderToStaticMarkup(React.createElement(AppearanceSection));
    expect(customHtml).toContain('1100px');
    expect(customHtml).toContain('data-slot="settings-chat-width-reset"');

    const indexItem = SETTINGS_SEARCH_INDEX.find(
      (item) => item.id === 'appearance-chat-content-width',
    );
    expect(indexItem).toBeDefined();
    expect(indexItem?.rowId).toBe('settings-row-chat-content-width');
  });
});
