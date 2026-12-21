// @vitest-environment node
/**
 * BUG 0172 渲染层本地文件打开/定位能力、平台文案、物理路径解析与 UI 显隐回归测试。
 */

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

import type { VerdorClient } from '@shared/contracts/desktop-api';
import { LocalFileActionsMenuButton } from '@/components/ui/local-file-actions-menu';
import {
  formatLocalFileActionError,
  getRevealInFileManagerLabel,
  openLocalFileWithFeedback,
  resolvePhysicalLocalPath,
  revealLocalPathWithFeedback,
} from '@/lib/localFileActions';
import {
  createPlatformCapabilities,
  createWebAdapter,
  isUnsupportedInWebRuntimeError,
  resetVerdorClientForTests,
  setSimulatedRuntimeOverride,
  setVerdorClientForTests,
} from '@/platform';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';

function setConnectionTransport(status: 'connected' | 'disconnected', isLocalTransport: boolean) {
  useConnectionStore.setState((prev) => ({
    ...prev,
    connection: {
      ...prev.connection,
      status,
      isLocalTransport,
    },
  }));
}

afterEach(() => {
  resetVerdorClientForTests();
  useUiStore.getState().reset();
  setConnectionTransport('disconnected', false);
});

describe('BUG 0172 · 本地文件默认应用打开与文件管理器定位', () => {
  it('双运行时能力矩阵与平台文案精准区分 Electron/Web 及 macOS/Windows/Linux', async () => {
    expect(createPlatformCapabilities('electron').canOpenLocalPath).toBe(true);
    expect(createPlatformCapabilities('web').canOpenLocalPath).toBe(false);

    expect(getRevealInFileManagerLabel('darwin')).toBe('在 Finder 中显示');
    expect(getRevealInFileManagerLabel('win32')).toBe('在文件资源管理器中显示');
    expect(getRevealInFileManagerLabel('linux')).toBe('在文件管理器中显示');

    const webAdapter = createWebAdapter();
    await expect(webAdapter.openPath('/tmp/a.md')).rejects.toSatisfy(isUnsupportedInWebRuntimeError);
    await expect(webAdapter.showItemInFolder('/tmp/a.md')).rejects.toSatisfy(
      isUnsupportedInWebRuntimeError,
    );
  });

  it('resolvePhysicalLocalPath 正确还原单仓、多仓别名、中文空格、Windows 路径并拦截虚拟投影目录', () => {
    // 1. 单仓相对路径（含中文与空格）
    expect(
      resolvePhysicalLocalPath({
        filePath: 'docs/设计 规范/说明.md',
        workspaceRoot: '/Users/dev/VerdorDesktop',
      }),
    ).toBe('/Users/dev/VerdorDesktop/docs/设计 规范/说明.md');

    // 2. 多仓挂载别名还原为真实物理仓路径
    expect(
      resolvePhysicalLocalPath({
        filePath: 'VerdorDocument/bugs/0172.md',
        workspaceRoot: '/Users/dev/VerdorDesktop',
        mounts: [
          {
            mountAlias: 'VerdorDocument',
            activeTargetPath: '/Users/dev/VerdorDocument',
            originRootPath: '/Users/dev/VerdorDocument',
          },
        ],
      }),
    ).toBe('/Users/dev/VerdorDocument/bugs/0172.md');

    // 3. Windows 盘符与反斜杠规范化
    expect(
      resolvePhysicalLocalPath({
        filePath: 'src/index.ts',
        workspaceRoot: 'C:\\Work\\Verdor Desktop',
      }),
    ).toBe('C:\\Work\\Verdor Desktop\\src\\index.ts');

    // 4. 拒绝守护进程内部虚拟投影路径与 URL
    expect(
      resolvePhysicalLocalPath({
        filePath: '/Users/dev/.verdor/daemon/p/fdea2e4c/README.md',
      }),
    ).toBeNull();
    expect(
      resolvePhysicalLocalPath({
        filePath: 'https://verdor.dev/docs',
        workspaceRoot: '/Users/dev/VerdorDesktop',
      }),
    ).toBeNull();
  });

  it('openLocalFileWithFeedback / revealLocalPathWithFeedback 失败时推送合规中文 Toast 且不暴露原始错误码', async () => {
    setSimulatedRuntimeOverride('electron');
    setConnectionTransport('connected', true);

    const openPath = vi.fn(async () => {
      throw new Error('[LOCAL_PATH_NO_DEFAULT_APP] Failed to open path');
    });
    const showItemInFolder = vi.fn(async () => {
      throw new Error('[LOCAL_PATH_NOT_FOUND] ENOENT');
    });
    setVerdorClientForTests({
      hostPlatform: 'darwin',
      openPath,
      showItemInFolder,
    } as unknown as VerdorClient);

    const opened = await openLocalFileWithFeedback('/Users/dev/a.unknown');
    expect(opened).toBe(false);
    expect(openPath).toHaveBeenCalledWith('/Users/dev/a.unknown');

    const revealed = await revealLocalPathWithFeedback('/Users/dev/missing.md');
    expect(revealed).toBe(false);
    expect(showItemInFolder).toHaveBeenCalledWith('/Users/dev/missing.md');

    const toasts = useUiStore.getState().toasts;
    expect(toasts.some((t) => t.message.includes('无法使用系统默认应用打开该文件'))).toBe(true);
    expect(toasts.some((t) => t.message.includes('文件或文件夹已移动或不存在'))).toBe(true);
    expect(toasts.every((t) => !t.message.includes('LOCAL_PATH_'))).toBe(true);

    expect(formatLocalFileActionError(new Error('[LOCAL_PATH_PERMISSION_DENIED] EACCES'), 'open')).toBe(
      '当前没有访问该文件的权限',
    );
  });

  it('LocalFileActionsMenuButton 仅在 Electron 本机直连态渲染，远端节点与纯 Web 自动隐藏不占位', () => {
    // 1. Electron + 本机直连 -> 渲染触发器
    setSimulatedRuntimeOverride('electron');
    setConnectionTransport('connected', true);
    const localHtml = renderToStaticMarkup(
      React.createElement(LocalFileActionsMenuButton, {
        physicalPath: '/Users/dev/VerdorDesktop/README.md',
        dataSlot: 'test-local-actions',
      }),
    );
    expect(localHtml).toContain('data-slot="test-local-actions"');

    // 2. Electron + 远端连接 -> 自动隐藏返回空串
    setConnectionTransport('connected', false);
    const remoteHtml = renderToStaticMarkup(
      React.createElement(LocalFileActionsMenuButton, {
        physicalPath: '/Users/dev/VerdorDesktop/README.md',
        dataSlot: 'test-local-actions',
      }),
    );
    expect(remoteHtml).toBe('');

    // 3. 纯 Web 运行时 -> 自动隐藏返回空串
    setSimulatedRuntimeOverride('web');
    setConnectionTransport('connected', true);
    const webHtml = renderToStaticMarkup(
      React.createElement(LocalFileActionsMenuButton, {
        physicalPath: '/Users/dev/VerdorDesktop/README.md',
        dataSlot: 'test-local-actions',
      }),
    );
    expect(webHtml).toBe('');
  });
});
