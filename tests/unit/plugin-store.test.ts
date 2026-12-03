import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GetPluginViewResult, PluginInfoDto } from '@shared/types/index';
import { setSimulatedRuntimeOverride } from '../../src/renderer/platform/runtime';
import { usePluginStore } from '../../src/renderer/stores/plugin.store';
import { useUiStore } from '../../src/renderer/stores/ui.store';
import { sharedPluginViewCache } from '../../src/renderer/features/plugins/sdui/viewCache';

describe('usePluginStore Notice & NOT_MODIFIED cache lifecycle', () => {
  beforeEach(() => {
    sharedPluginViewCache.clear();
    usePluginStore.getState().reset();
    useUiStore.setState({
      rightSidePluginSlots: {},
      panes: [
        {
          openTabs: [],
          activeTab: null,
          openPluginTabs: [],
          activePluginTabId: null,
          sheetOpen: false,
          customSheetWidth: null,
          selectedItemPath: null,
          fsViewMode: 'content',
          fsFilter: '',
        },
        {
          openTabs: [],
          activeTab: null,
          openPluginTabs: [],
          activePluginTabId: null,
          sheetOpen: false,
          customSheetWidth: null,
          selectedItemPath: null,
          fsViewMode: 'content',
          fsFilter: '',
        },
      ],
    });
  });

  it('registers ui.right_side@v1 plugins into RightSideSlotRegistry and handles NOT_MODIFIED zero-rerender', async () => {
    const samplePlugin: PluginInfoDto = {
      pluginId: 'demo-grpc-plugin',
      displayName: 'Demo Workbench',
      version: '0.1.0',
      description: 'Reference gRPC plugin',
      source: 'global',
      workspaceRoot: '',
      runtimeKind: 'grpc',
      state: 'ready',
      trusted: true,
      enabled: true,
      manifestHash: 'abc123',
      lastError: '',
      abilitiesProvides: ['ui.right_side@v1', 'ui.sdui@v1', 'ai.tools@v1'],
      abilitiesUses: ['host.ui_effect@v1'],
      permissions: ['ui:open_tab'],
      grantedPermissions: ['ui:open_tab'],
      rightSide: {
        register: true,
        title: 'Demo 工作台',
        icon: 'Kanban',
        uiMode: 'declarative',
        entry: './ui/index.html',
        sheetEnabled: true,
        sheetPolicy: 'sheet-on-select',
        defaultWidthRatio: 0.65,
        mobileFallback: 'declarative',
        tuiFallback: 'declarative',
      },
      tools: [],
      links: [],
    };

    const getPluginViewMock = vi
      .fn<() => Promise<GetPluginViewResult>>()
      .mockResolvedValueOnce({
        notModified: false,
        layoutUnchanged: false,
        document: {
          viewId: 'main',
          layoutHash: 'hash-1',
          dataRev: 1,
          title: 'Demo',
          subtitle: '',
          stateJson: '{"tab":"all"}',
          root: { id: 'root', kind: 'text', text: 'hello', tone: 'primary' },
          footerActions: [],
        },
        patches: [],
      })
      .mockResolvedValueOnce({
        notModified: true,
        layoutUnchanged: true,
        document: null,
        patches: [],
      });

    // 注入模拟的 window.verdor 桥接对象以驱动 Electron 运行态加载路径，并在 finally 中恢复
    (globalThis as { window?: unknown }).window = {
      verdor: {
        listPlugins: vi.fn().mockResolvedValue({
          plugins: [samplePlugin],
          pluginsEnabled: true,
        }),
        getPluginView: getPluginViewMock,
        updatePreferences: vi.fn().mockResolvedValue({}),
      },
    };
    setSimulatedRuntimeOverride('electron');

    try {
      await usePluginStore.getState().refreshPlugins('');
      const slot = useUiStore.getState().rightSidePluginSlots['plugin:demo-grpc-plugin'];
      expect(slot).toBeDefined();
      expect(slot?.sheet.enabled).toBe(true);
      expect(slot?.sheet.defaultWidthRatio).toBe(0.65);

      const first = await usePluginStore.getState().loadPluginView({
        pluginId: 'demo-grpc-plugin',
        viewId: 'main',
        slot: 'compact',
      });
      expect(first?.layoutHash).toBe('hash-1');

      const second = await usePluginStore.getState().loadPluginView({
        pluginId: 'demo-grpc-plugin',
        viewId: 'main',
        slot: 'compact',
      });
      // NOT_MODIFIED 响应必须直接复用同一对象引用，避免 React 订阅无意义重渲染
      expect(second).toBe(first);
      expect(getPluginViewMock).toHaveBeenCalledTimes(2);

      // 验证 PluginUiEffectNotice（open_tab + open_sheet）与 PluginViewPatchedNotice 的状态联动
      usePluginStore.getState().handleNotice({
        noticeId: '10',
        timestampUnixMs: String(Date.now()),
        payload: 'pluginUiEffect',
        pluginUiEffect: {
          pluginId: 'demo-grpc-plugin',
          workspaceRoot: '',
          viewId: 'main',
          openTab: true,
          openSheet: true,
          closeSheet: false,
          refreshView: true,
          focusItemId: 'TASK-1',
          toastMessage: '已创建任务',
          toastLevel: 'info',
        },
      } as never);

      expect(useUiStore.getState().panes[0].activePluginTabId).toBe('plugin:demo-grpc-plugin');
      expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);

      usePluginStore.getState().handleNotice({
        noticeId: '11',
        timestampUnixMs: String(Date.now()),
        payload: 'pluginViewPatched',
        pluginViewPatched: {
          pluginId: 'demo-grpc-plugin',
          workspaceRoot: '',
          viewId: 'main',
          patches: [
            {
              dataRev: '2',
              targetNodeId: '',
              op: 'replace',
              path: '/tab',
              payloadJson: '"updated"',
              nextCursor: '',
            },
          ],
        },
      } as never);

      const updated = usePluginStore.getState().views['demo-grpc-plugin::main::compact'];
      expect(updated?.dataRev).toBe(2);
      expect(updated?.state.tab).toBe('updated');
    } finally {
      setSimulatedRuntimeOverride(null);
      delete (globalThis as { window?: unknown }).window;
    }
  });
});
