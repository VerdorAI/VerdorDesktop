// @vitest-environment node
/**
 * `[Unit]` Verdor 内部原生任务管理器子视图与同源 `PanelWindowShell` 原生模式测试（`design/0101` · `spec/0003`）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LazyMotion, domAnimation } from 'motion/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PluginWindowBootstrapPayload, PluginWindowPreloadApi } from '@shared/types/plugin';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';
import {
  MOCK_TASK_MANAGER_DEVICES,
  makeTaskManagerCombinedSnapshot,
  makeTaskManagerDaemonSnapshot,
} from './helpers/task-manager-fixtures';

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
    useLayoutEffect: ((...a: Parameters<typeof actual.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useLayoutEffect(...a)) as typeof actual.useLayoutEffect,
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...a) : actual.useContext(...a)) as typeof actual.useContext,
  };
  return { ...wrapped, default: wrapped };
});

import { initRendererI18n, rendererI18n } from '@/i18n';
import { GoroutineRuntimePanel } from '@/features/task-manager/GoroutineRuntimePanel';
import { HarnessSessionTree } from '@/features/task-manager/HarnessSessionTree';
import { HeroResourceLedger } from '@/features/task-manager/HeroResourceLedger';
import { ProcessTreeTable } from '@/features/task-manager/ProcessTreeTable';
import { ReadOnlyInspectorDrawer } from '@/features/task-manager/ReadOnlyInspectorDrawer';
import { PanelWindowShell } from '@/plugin-window-host/PanelWindowShell';

function renderMarkup(el: React.ReactElement): string {
  hookBridge.current = null;
  return renderToStaticMarkup(
    <I18nextProvider i18n={rendererI18n}>
      <LazyMotion features={domAnimation} strict>
        {el}
      </LazyMotion>
    </I18nextProvider>,
  );
}

beforeAll(async () => {
  await initRendererI18n({ preference: 'zh-CN', syncDocumentTitle: false });
});

afterEach(() => {
  hookBridge.current = null;
});

describe('任务管理器子视图与同源 PanelWindowShell 原生模式（零终止红线）', () => {
  it('HeroResourceLedger 在 cpuSampleReady=false 时展示占位符而非 0.0%', () => {
    const firstFrame = makeTaskManagerCombinedSnapshot({
      daemon: makeTaskManagerDaemonSnapshot({
        host: {
          os: 'darwin',
          arch: 'arm64',
          logicalCpuCores: 12,
          totalMemoryBytes: 36 * 1024 ** 3,
          verdorTotalCpuPercent: 0,
          verdorTotalRssBytes: 312 * 1024 ** 2,
          cpuSampleReady: false,
          memoryLimitBytes: 0,
          memoryMetricKind: 'phys_footprint',
          samplePartial: false,
        },
      }),
      combinedCpuPercent: 0,
      combinedCpuReady: false,
    });
    const html = renderMarkup(
      <HeroResourceLedger snapshot={firstFrame} heroHistory={{ cpu: [], memBytes: [], goroutines: [] }} />,
    );
    expect(html).toContain('—');
    expect(html).not.toContain('0.0%');
    expect(html).toContain('142');

    // 旧版 Daemon 降级仅剩本机桌面端时，Hero 诚实显示桌面端专属口径而非守护服务文案
    const desktopOnlyHtml = renderMarkup(
      <HeroResourceLedger
        snapshot={makeTaskManagerCombinedSnapshot({
          daemon: null,
          combinedCpuPercent: 2.5,
          combinedCpuReady: true,
          desktopCpuReady: true,
        })}
        heroHistory={{ cpu: [2.5], memBytes: [128 * 1024 ** 2] }}
      />,
    );
    expect(desktopOnlyHtml).toContain('仅统计本机桌面端进程');
    expect(desktopOnlyHtml).toContain('本机桌面端常驻内存');

    // Linux 容器限额优先展示容器内存限额
    const containerHtml = renderMarkup(
      <HeroResourceLedger
        snapshot={makeTaskManagerCombinedSnapshot({
          daemon: makeTaskManagerDaemonSnapshot({
            host: {
              ...makeTaskManagerDaemonSnapshot().host,
              os: 'linux',
              memoryLimitBytes: 4 * 1024 ** 3,
            },
          }),
        })}
        heroHistory={{ cpu: [20.9], memBytes: [440 * 1024 ** 2] }}
      />,
    );
    expect(containerHtml).toContain('容器限额 4.00 GiB');
  });

  it('子视图与只读检视抽屉满足零终止红线、桌面进程角色本地化及远端自动隐去约束', () => {
    const snap = makeTaskManagerCombinedSnapshot();
    const treeHtml = renderMarkup(
      <HarnessSessionTree
        daemonSnapshot={snap.daemon!}
        selectedEntity={null}
        onSelectHarness={vi.fn()}
        onFocusSession={vi.fn()}
      />,
    );
    expect(treeHtml).toContain('data-slot="harness-group-pooled"');
    expect(treeHtml).toContain('data-slot="harness-group-dedicated"');
    expect(treeHtml).toContain('data-slot="harness-group-in_process"');
    expect(treeHtml).toContain('工作区：VerdorAI · 共享复用池');
    const focusMatches = treeHtml.match(/data-slot="harness-session-focus-btn"/g) ?? [];
    expect(focusMatches.length).toBe(2);

    const goroutineHtml = renderMarkup(<GoroutineRuntimePanel daemonSnapshot={snap.daemon!} />);
    expect(goroutineHtml).toContain('data-slot="goroutine-cat-session_actors"');
    expect(goroutineHtml).toContain('data-slot="goroutine-cat-transport_runtime"');

    const localProcHtml = renderMarkup(
      <ProcessTreeTable
        snapshot={snap}
        runtime="electron-window"
        selectedEntity={null}
        onSelectDaemonProcess={vi.fn()}
        onSelectDesktopProcess={vi.fn()}
      />,
    );
    expect(localProcHtml).toContain('data-slot="process-group-desktop"');
    expect(localProcHtml).toContain('主工作台');
    expect(localProcHtml).not.toContain('>Workbench<');
    expect(localProcHtml).toContain('94 / —');

    const remoteProcHtml = renderMarkup(
      <ProcessTreeTable
        snapshot={{ ...snap, isLocalNode: false, desktopProcesses: [] }}
        runtime="web-floating"
        selectedEntity={null}
        onSelectDaemonProcess={vi.fn()}
        onSelectDesktopProcess={vi.fn()}
      />,
    );
    expect(remoteProcHtml).not.toContain('data-slot="process-group-desktop"');
    expect(remoteProcHtml).toContain('data-slot="process-group-desktop-hidden-note"');

    const desktopDrawerHtml = renderMarkup(
      <ReadOnlyInspectorDrawer
        target={{ kind: 'desktop-process', pid: 9001 }}
        snapshot={snap}
        deviceLabel="本机 · MacBook Pro"
        history={{ cpu: [2.5], memBytes: [128 * 1024 ** 2] }}
        onClose={vi.fn()}
        onFocusSession={vi.fn()}
      />,
    );
    expect(desktopDrawerHtml).toContain('data-slot="task-manager-readonly-footer"');
    expect(desktopDrawerHtml).toContain('主工作台');
    expect(desktopDrawerHtml).not.toContain('renderer-workbench');
    const drawerButtons = desktopDrawerHtml.match(/<button[\s\S]*?<\/button>/g) ?? [];
    expect(drawerButtons.some((btn) => /结束|终止|杀死|kill|terminate/i.test(btn))).toBe(false);

    // Windows 宿主机语义：进程表显示「句柄 / 线程」、内核面板显示「打开系统句柄数」、抽屉隐藏 Unix PGID 与 FD 水位条
    const winDaemon = makeTaskManagerDaemonSnapshot({
      host: { ...makeTaskManagerDaemonSnapshot().host, os: 'windows', memoryMetricKind: 'private_working_set' },
    });
    const winSnap = makeTaskManagerCombinedSnapshot({ daemon: winDaemon });
    const winProcHtml = renderMarkup(
      <ProcessTreeTable
        snapshot={winSnap}
        runtime="electron-window"
        selectedEntity={null}
        onSelectDaemonProcess={vi.fn()}
        onSelectDesktopProcess={vi.fn()}
      />,
    );
    expect(winProcHtml).toContain('句柄 / 线程');
    const winGoroutineHtml = renderMarkup(<GoroutineRuntimePanel daemonSnapshot={winDaemon} />);
    expect(winGoroutineHtml).toContain('打开系统句柄数');
    const winDrawerHtml = renderMarkup(
      <ReadOnlyInspectorDrawer
        target={{ kind: 'harness', instanceId: 'acp-pool:agy:1' }}
        snapshot={winSnap}
        deviceLabel="本机 · Win"
        history={undefined}
        onClose={vi.fn()}
        onFocusSession={vi.fn()}
      />,
    );
    expect(winDrawerHtml).not.toContain('PGID');
    expect(winDrawerHtml).not.toContain('文件描述符水位');

    // 已退出实体抽屉呈现退出提示与 —，不伪造 0.0% / 0 B
    const exitedDrawerHtml = renderMarkup(
      <ReadOnlyInspectorDrawer
        target={{ kind: 'daemon-process', pid: 99999, startTimeMarker: 'gone' }}
        snapshot={snap}
        deviceLabel="本机 · MacBook Pro"
        history={undefined}
        onClose={vi.fn()}
        onFocusSession={vi.fn()}
      />,
    );
    expect(exitedDrawerHtml).toContain('data-slot="task-manager-inspector-exited"');
    expect(exitedDrawerHtml).not.toContain('0.0%');
    expect(exitedDrawerHtml).not.toContain('0 B');
  });

  it('PanelWindowShell 原生模式渲染 native-panel-window-shell，零 iframe、零收拢右侧栏、零 getPluginView 调用', () => {
    const bootstrap: PluginWindowBootstrapPayload = {
      windowId: 'native::task-manager',
      role: 'window',
      windowKind: 'native',
      nativeViewId: 'task-manager',
      targetNodeId: 'local-1',
      nodeId: 'local-1',
      daemonId: 'd-local',
      pluginId: '',
      pluginDisplayName: '任务管理器',
      pluginIcon: '',
      windowKey: 'task-manager',
      preset: 'panel',
      uiMode: 'declarative',
      chromeMode: 'standard',
      title: '任务管理器',
      viewId: 'task-manager',
      entry: '',
      iframeUrl: '',
      expectedOrigin: '',
      workspaceRoot: '',
      sessionId: '',
      deviceAlias: 'MacBook Pro',
      connectedDeviceCount: 1,
      palette: 'qinqi',
      theme: 'dark',
      motionMode: 'full',
      reducedMotion: false,
      powerState: 'ac',
      focused: true,
      alwaysOnTop: false,
      resizable: true,
      allowDockToRightSide: false,
      autoOpenedNotice: false,
      autoPopupSuppressed: false,
      locale: 'zh-CN',
      capabilities: {
        independentOsWindow: true,
        pixelClickThrough: false,
        pointerVectorGranted: false,
      },
    };
    const preloadApi = {
      togglePin: vi.fn().mockResolvedValue({ ok: true, alwaysOnTop: true }),
      closeWindow: vi.fn().mockResolvedValue({ ok: true }),
      showContextMenu: vi.fn().mockResolvedValue(undefined),
      getPluginView: vi.fn(),
      taskManager: {
        listObservableDevices: vi.fn().mockResolvedValue(MOCK_TASK_MANAGER_DEVICES),
        switchTargetNode: vi.fn().mockResolvedValue(undefined),
        getSnapshot: vi.fn().mockResolvedValue(makeTaskManagerCombinedSnapshot()),
        subscribe: vi.fn(() => () => {}),
        focusSessionInMainWindow: vi.fn().mockResolvedValue(true),
      },
    } as unknown as PluginWindowPreloadApi;

    const mounted = mountHookHarness(hookBridge, PanelWindowShell, {
      bootstrap,
      api: preloadApi,
      dragState: null,
      pointerVector: null,
      lastMenuAction: null,
      quitGuardState: null,
    });

    const tree = mounted.getTree();
    expect(
      findElement(
        tree,
        (el) => (el.props as Record<string, unknown>)['data-slot'] === 'native-panel-window-shell',
      ),
    ).toBeTruthy();
    expect(
      findElement(
        tree,
        (el) => (el.props as Record<string, unknown>)['data-slot'] === 'plugin-panel-iframe',
      ),
    ).toBeNull();
    expect(
      findElement(
        tree,
        (el) => (el.props as Record<string, unknown>)['data-slot'] === 'plugin-panel-dock-btn',
      ),
    ).toBeNull();
    expect(preloadApi.getPluginView).not.toHaveBeenCalled();
    mounted.unmount();
  });
});
