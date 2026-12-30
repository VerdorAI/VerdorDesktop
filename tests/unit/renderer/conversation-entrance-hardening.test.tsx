/**
 * 对话优先入场编排深度防回归测试（Carbon 复核 P0-1 ~ P0-4 & P1-5 闭环，spec/0003 <= 400 行）：
 * 1. React 19 <StrictMode> 双重挂载下成对舞台探针绝不误清零，父子 Effect 顺序撕裂（off 档同轮释放）零永久锁死；
 * 2. session-switch 门禁期 startRightSideStoreAutoSync 硬拦截，杜绝会话 A 残留状态标脏覆写进会话 B；
 * 3. FirstMessage 透传 clientCmdId 及无 ID 兼容认领 MagicSendGenie 不断链、无 900ms 死锁；
 * 4. openRightSideForDiff 逃生舱先冲刷挂起投影再切 activeMountId，不被迟到投影回滚；
 * 5. useDelayedTransitionStage 在 useLayoutEffect 同步 markEnterSettled() 立即收敛至 idle，零 480ms 空等。
 */

import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  beginConversationEntrance,
  completeConversationEntrance,
  isRightSideStageMounted,
  registerDeferredRightSideAction,
  resetConversationEntranceGateForTests,
  setRightSideStageMounted,
  useConversationEntranceGate,
} from '@/app/layout/conversationEntranceGate';
import {
  hasBlockingMagicSendGenie,
  markPendingGenieMessage,
  resetMagicSendGenieState,
  useMagicSendGenieTarget,
} from '@/components/ui/magic-send-genie';
import { useDelayedTransitionStage } from '@/lib/asyncRender';
import {
  getCachedSessionRightSide,
  hydrateSessionFromServer,
  recordActiveDragGeometry,
  resetCoordinatorForTest,
  startRightSideStoreAutoSync,
} from '@/stores/right-side-session.coordinator';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';

class MiniNode {
  readonly nodeType: number;
  readonly tagName: string;
  readonly nodeName: string;
  parentNode: MiniNode | null = null;
  readonly childNodes: MiniNode[] = [];
  readonly style: Record<string, unknown> = {
    setProperty: () => {},
    removeProperty: () => {},
  };
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  ownerDocument: MiniDoc;
  textContent = '';

  constructor(doc: MiniDoc, nodeType: number, tag = '') {
    this.ownerDocument = doc;
    this.nodeType = nodeType;
    this.tagName = tag.toUpperCase();
    this.nodeName = nodeType === 3 ? '#text' : this.tagName;
  }
  get firstChild(): MiniNode | null { return this.childNodes[0] ?? null; }
  get lastChild(): MiniNode | null { return this.childNodes[this.childNodes.length - 1] ?? null; }
  get nextSibling(): MiniNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
  }
  appendChild<T extends MiniNode>(child: T): T {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  insertBefore<T extends MiniNode>(child: T, ref: MiniNode | null): T {
    if (!ref) return this.appendChild(child);
    if (child.parentNode) child.parentNode.removeChild(child);
    const idx = this.childNodes.indexOf(ref);
    child.parentNode = this;
    if (idx < 0) this.childNodes.push(child);
    else this.childNodes.splice(idx, 0, child);
    return child;
  }
  removeChild<T extends MiniNode>(child: T): T {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) this.childNodes.splice(idx, 1);
    child.parentNode = null;
    return child;
  }
  setAttribute(k: string, v: string) { this.attributes.set(k, String(v)); }
  removeAttribute(k: string) { this.attributes.delete(k); }
  addEventListener() {}
  removeEventListener() {}
  getBoundingClientRect() { return { left: 100, top: 200, width: 120, height: 32, right: 220, bottom: 232 }; }
}

class MiniDoc {
  readonly nodeType = 9;
  readonly nodeName = '#document';
  readonly documentElement: MiniNode;
  readonly body: MiniNode;
  readonly activeElement: MiniNode | null = null;
  constructor() {
    this.documentElement = new MiniNode(this, 1, 'html');
    this.body = new MiniNode(this, 1, 'body');
    this.documentElement.appendChild(this.body);
  }
  createElement(tag: string) { return new MiniNode(this, 1, tag); }
  createTextNode(text: string) {
    const n = new MiniNode(this, 3);
    n.textContent = text;
    return n;
  }
  addEventListener() {}
  removeEventListener() {}
  querySelectorAll() { return []; }
}

class FakeShadowRoot {}

function installMiniDom(): { container: HTMLElement; restore: () => void } {
  const g = globalThis as Record<string, unknown>;
  const prev = { window: g.window, document: g.document, HTMLElement: g.HTMLElement, Element: g.Element, Node: g.Node, ShadowRoot: g.ShadowRoot, actEnv: g.IS_REACT_ACT_ENVIRONMENT };
  const doc = new MiniDoc();
  const container = doc.createElement('div');
  doc.body.appendChild(container);
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.document = doc;
  g.HTMLElement = MiniNode;
  g.Element = MiniNode;
  g.Node = MiniNode;
  g.ShadowRoot = FakeShadowRoot;
  g.window = {
    innerWidth: 1440,
    document: doc,
    HTMLIFrameElement: FakeShadowRoot,
    requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(16), 16) as unknown as number,
    cancelAnimationFrame: (id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>),
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout,
    clearTimeout,
  };
  return {
    container: container as unknown as HTMLElement,
    restore: () => {
      if (prev.window === undefined) delete g.window; else g.window = prev.window;
      if (prev.document === undefined) delete g.document; else g.document = prev.document;
      if (prev.HTMLElement === undefined) delete g.HTMLElement; else g.HTMLElement = prev.HTMLElement;
      if (prev.Element === undefined) delete g.Element; else g.Element = prev.Element;
      if (prev.Node === undefined) delete g.Node; else g.Node = prev.Node;
      if (prev.ShadowRoot === undefined) delete g.ShadowRoot; else g.ShadowRoot = prev.ShadowRoot;
      if (prev.actEnv === undefined) delete g.IS_REACT_ACT_ENVIRONMENT; else g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    },
  };
}

let restoreDom: (() => void) | null = null;

afterEach(() => {
  restoreDom?.();
  restoreDom = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetConversationEntranceGateForTests();
  resetMagicSendGenieState();
  resetCoordinatorForTest();
  useSessionStore.getState().reset();
  useUiStore.setState({
    rightOpen: false,
    rightBaseWidth: 340,
    floatingBoardVisible: true,
    boardPlacement: 'floating',
    resolvedMotionMode: 'full',
    isWindowVisible: true,
  });
});

describe('对话优先入场编排深度防回归（P0-1 ~ P0-4 / P1-5）', () => {
  it('P0-1：React 19 <StrictMode> 双重挂载保持舞台探针为 true，且子组件先释放时父组件订阅补检零永久锁死', async () => {
    const dom = installMiniDom();
    restoreDom = dom.restore;
    const root = createRoot(dom.container);
    const parentSeenActive: boolean[] = [];

    function ChildCompleter() {
      React.useEffect(() => {
        // 模拟 off 档子组件 ChatTimeline 的 useEffect 先于父组件 useConversationEntranceGate useEffect 释放门禁
        completeConversationEntrance('sess-off');
      }, []);
      return React.createElement('div', null, 'child');
    }

    function ParentShell({ routeVisible }: { routeVisible: boolean }) {
      const gate = useConversationEntranceGate();
      parentSeenActive.push(gate.active);
      React.useLayoutEffect(() => {
        setRightSideStageMounted(routeVisible);
        return () => setRightSideStageMounted(false);
      }, [routeVisible]);
      return React.createElement('div', null, React.createElement(ChildCompleter));
    }

    beginConversationEntrance('sess-off', { mode: 'route-enter' });
    await React.act(async () => {
      root.render(React.createElement(React.StrictMode, null, React.createElement(ParentShell, { routeVisible: true })));
    });

    // StrictMode mount -> cleanup -> remount 后，舞台探针仍准确为 true，且父组件补检收到释放通知
    expect(isRightSideStageMounted()).toBe(true);
    expect(parentSeenActive[parentSeenActive.length - 1]).toBe(false);

    await React.act(async () => {
      root.unmount();
    });
    expect(isRightSideStageMounted()).toBe(false);
  });

  it('P0-2：session-switch 门禁期阻断 autoSync 将会话 A 残留 UI 标脏覆写进 B，且拖拽/关标签先走逃生舱冲刷', () => {
    let activeSid: string | null = 'sess-b';
    const stopAutoSync = startRightSideStoreAutoSync(() => activeSid, () => 'node-1');
    try {
      // 模拟前台 UI 仍停留会话 A（rightOpen=true, files），而会话 B 已水合缓存为 rightOpen=false, git
      useUiStore.setState((prev) => ({
        rightOpen: true,
        rightBaseWidth: 440,
        panes: [{ ...prev.panes[0], openTabs: ['files'], activeTab: 'files' }, prev.panes[1]],
      }));
      beginConversationEntrance('sess-b', { mode: 'session-switch', forceInNonBrowser: true });
      hydrateSessionFromServer(
        'sess-b',
        {
          sessionId: 'sess-b',
          schemaVersion: 1,
          revision: 5,
          stateJson: JSON.stringify({
            right_open: false,
            right_base_width: 350,
            right_split: false,
            split_ratio: 0.5,
            panes: [
              { open_tabs: ['git'], active_tab: 'git', open_plugin_tabs: [], active_plugin_tab_id: '', open_file_tabs: [], sheet_open: false, custom_sheet_width: null, selected_item_path: '', selected_item_root: '', fs_view_mode: 'source', fs_filter: '' },
              { open_tabs: [], active_tab: '', open_plugin_tabs: [], active_plugin_tab_id: '', open_file_tabs: [], sheet_open: false, custom_sheet_width: null, selected_item_path: '', selected_item_root: '', fs_view_mode: 'source', fs_filter: '' },
            ],
            git: { sub_view: 'changes', diff_filter: 'all', diff_view_mode: 'unified' },
            terminal: { active_task_id: '' },
            workspace_context: { active_mount_id: '' },
            browser: { active_pane_tabs: [] },
          }),
          updatedByClientId: 'other',
          updatedUnixMs: 1000,
        },
        { validRoots: ['/repo-b'], hasWorkspaceOrMounts: true, validMountIds: [], registeredPluginTabIds: [], pluginsReady: true, validTerminalTaskIds: [], terminalTasksReady: true, isArchived: false },
        { nodeId: 'node-1', isCurrentActive: true },
      );

      // 门禁期内后台非抑制 setState 变更 panes，绝不能触发 autoSync 把 A 的 files 状态标脏覆写进 B 缓存
      useUiStore.setState((prev) => ({
        panes: [{ ...prev.panes[0], fsFilter: 'stale-a' }, prev.panes[1]],
      }));
      const cachedDuringGate = getCachedSessionRightSide('sess-b', 'node-1');
      expect(cachedDuringGate?.dirty).toBe(false);
      expect(cachedDuringGate?.payload.right_open).toBe(false);
      expect(cachedDuringGate?.payload.panes[0].active_tab).toBe('git');

      // 用户主动拖拽边框（recordActiveDragGeometry）先触发逃生舱冲刷 B 投影，再更新存储宽度
      recordActiveDragGeometry('sess-b', { rightBaseWidth: 480, scheduleSave: false }, 'node-1');
      expect(useUiStore.getState().panes[0].activeTab).toBe('git');
      expect(getCachedSessionRightSide('sess-b', 'node-1')?.storedRightBaseWidth).toBe(480);
    } finally {
      activeSid = null;
      stopAutoSync();
    }
  });

  it('P0-3：FirstMessage 携带 clientCmdId 与无 ID 兼容均可正确认领带 messageId 的 Genie 记录，零 900ms 死锁', async () => {
    const dom = installMiniDom();
    restoreDom = dom.restore;
    const root = createRoot(dom.container);

    function ProbeBubble({ sessionId, text, cmdId }: { sessionId: string; text: string; cmdId?: string }) {
      const ref = React.useRef<HTMLDivElement | null>(null);
      useMagicSendGenieTarget(ref, sessionId, text, true, cmdId);
      return React.createElement('div', { ref }, text);
    }

    // 1. 携带 clientCmdId 精确认领（FirstMessage 新契约）
    markPendingGenieMessage('sess-g1', '你好幽篁', { messageId: 'cmd-exact-1' });
    expect(hasBlockingMagicSendGenie('sess-g1')).toBe(true);
    await React.act(async () => {
      root.render(React.createElement(ProbeBubble, { key: 'g1', sessionId: 'sess-g1', text: '你好幽篁', cmdId: 'cmd-exact-1' }));
    });
    // 无 Genie Overlay 宿主的单测环境下认领后安全降级清空，不再卡在 pendingGenieQueue
    expect(hasBlockingMagicSendGenie('sess-g1')).toBe(false);

    // 2. 不传 clientCmdId 时文本兜底兼容认领，同样不滞留死锁
    markPendingGenieMessage('sess-g2', '兼容首条消息', { messageId: 'cmd-legacy-2' });
    expect(hasBlockingMagicSendGenie('sess-g2')).toBe(true);
    await React.act(async () => {
      root.render(React.createElement(ProbeBubble, { key: 'g2', sessionId: 'sess-g2', text: '兼容首条消息' }));
    });
    expect(hasBlockingMagicSendGenie('sess-g2')).toBe(false);

    await React.act(async () => {
      root.unmount();
    });
  });

  it('P0-4 & P1-5：openRightSideForDiff 先冲刷挂起投影保住目标仓挂载；useDelayedTransitionStage 同步 markEnterSettled 零 480ms 空等', async () => {
    // 1. P0-4：多挂载会话门禁期点击 Diff 链接，先冲刷 B 的旧 activeMountId='m1'，再切到目标 'm2'，不被回滚
    const sess = makeSessionSummary({
      sessionId: 'sess-m',
      projectId: 'proj-m',
      workspaceRoot: '/repo-1',
      mountedRepos: [
        { mountId: 'm1', mountAlias: 'repo1', originRootPath: '/repo-1', activeTargetPath: '/repo-1', status: 'ready' } as never,
        { mountId: 'm2', mountAlias: 'repo2', originRootPath: '/repo-2', activeTargetPath: '/repo-2', status: 'ready' } as never,
      ],
    });
    useProjectStore.setState({ activeMountIdBySession: { 'sess-m': 'm1' } });
    useSessionStore.setState({ activeSessionId: 'sess-m', view: { ...useSessionStore.getState().view, session: sess } });

    beginConversationEntrance('sess-m', { mode: 'session-switch', forceInNonBrowser: true });
    registerDeferredRightSideAction('sess-m', 'right-side-projection', () => {
      useProjectStore.getState().setActiveMountForSession('sess-m', 'm1');
      useUiStore.setState({ rightOpen: false });
    });

    useWorkspaceStore.getState().openRightSideForDiff('/repo-2/src/app.ts', 0);
    expect(useProjectStore.getState().activeMountIdBySession['sess-m']).toBe('m2');
    expect(useUiStore.getState().rightOpen).toBe(true);

    // 2. P1-5：useDelayedTransitionStage 在 useLayoutEffect 同步 markEnterSettled() 立即收敛至 idle
    const dom = installMiniDom();
    restoreDom = dom.restore;
    const root = createRoot(dom.container);
    const stages: string[] = [];

    function EmptyTimelineProbe({ keyId }: { keyId: string }) {
      const st = useDelayedTransitionStage(keyId, { ready: true, motionMode: 'full', enableExit: false, skipInitialEnter: false, enterDurationMs: 480 });
      stages.push(`${keyId}:${st.stage}`);
      React.useLayoutEffect(() => {
        if (st.stage === 'entering') {
          st.markEnterSettled();
        }
      }, [st.enterEpoch, st.markEnterSettled, st.stage]);
      return React.createElement('div', null, st.stage);
    }

    await React.act(async () => {
      root.render(React.createElement(EmptyTimelineProbe, { keyId: 'sess-empty' }));
    });
    // 无需等 480ms 定时器，同轮即收敛至 idle
    expect(stages[stages.length - 1]).toBe('sess-empty:idle');

    await React.act(async () => {
      root.unmount();
    });
  });
});
