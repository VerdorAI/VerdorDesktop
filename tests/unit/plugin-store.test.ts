import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  normalizeExternalPluginInspection,
  normalizePluginInfo,
  type GetPluginViewResult,
  type PluginInfoDto,
} from '@shared/types/index';
import {
  resetVerdorClientForTests,
  setSimulatedRuntimeOverride,
} from '../../src/renderer/platform/runtime';
import { usePluginStore } from '../../src/renderer/stores/plugin.store';
import { useUiStore } from '../../src/renderer/stores/ui.store';
import { sharedPluginViewCache } from '../../src/renderer/features/plugins/sdui/viewCache';

describe('usePluginStore Notice & NOT_MODIFIED cache lifecycle', () => {
  beforeEach(() => {
    resetVerdorClientForTests();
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
          openFileTabs: [],
          sheetOpen: false,
          customSheetWidth: null,
          selectedItemPath: null,
          fsViewMode: 'source',
          fsFilter: '',
        },
        {
          openTabs: [],
          activeTab: null,
          openPluginTabs: [],
          activePluginTabId: null,
          openFileTabs: [],
          sheetOpen: false,
          customSheetWidth: null,
          selectedItemPath: null,
          fsViewMode: 'source',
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
      grantRevision: 1,
      pendingSensitivePermissions: [],
      requiresPermissionReview: false,
      slashCommands: [],
      supportsMention: false,
      supportsCommitMessage: false,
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
      resetVerdorClientForTests();
      delete (globalThis as { window?: unknown }).window;
    }
  });

  it('normalizes assets runtime + origin metadata and manages external import/update/uninstall store lifecycle', async () => {
    const normalized = normalizePluginInfo({
      pluginId: 'ext-claude-demo',
      displayName: 'Claude Demo',
      version: '1.0.0',
      source: 'PLUGIN_SOURCE_KIND_GLOBAL',
      runtimeKind: 'PLUGIN_RUNTIME_KIND_ASSETS',
      state: 'PLUGIN_LIFECYCLE_STATE_READY',
      trusted: true,
      enabled: true,
      origin: {
        ecosystem: 'EXTERNAL_PLUGIN_ECOSYSTEM_CLAUDE_CODE',
        sourceKind: 'EXTERNAL_PLUGIN_SOURCE_KIND_CLAUDE_CACHE',
        externalKey: 'demo@official',
        marketplaceName: 'official',
        sourceLocation: '/tmp/.claude/plugins/cache/official/demo',
        installedVersion: '1.0.0',
        sourceRevision: 'sha-1',
        importedUnixMs: '1700000000000',
      },
    } as never);
    expect(normalized.runtimeKind).toBe('assets');
    expect(normalized.origin?.ecosystem).toBe('claude_code');
    expect(normalized.origin?.sourceKind).toBe('claude_cache');
    expect(normalized.origin?.importedUnixMs).toBe(1700000000000);

    const inspection = normalizeExternalPluginInspection({
      ecosystem: 'EXTERNAL_PLUGIN_ECOSYSTEM_CODEX',
      sourceKind: 'EXTERNAL_PLUGIN_SOURCE_KIND_LOCAL_PATH',
      suggestedPluginId: 'codex-helper',
      name: 'codex-helper',
      requiresExecutionApproval: true,
      compatibility: [
        {
          assetKind: 'skill',
          name: 'review',
          target: 'skills/review/SKILL.md',
          status: 'IMPORT_COMPATIBILITY_STATUS_SUPPORTED',
          note: '',
        },
        {
          assetKind: 'hook',
          name: 'PreToolUse',
          target: 'hooks/hooks.json',
          status: 'IMPORT_COMPATIBILITY_STATUS_SKIPPED',
          note: 'unsafe shell hook skipped',
        },
      ],
      envRequirements: [
        {
          name: 'DEMO_TOKEN',
          required: true,
          defaultValue: '',
          isSet: false,
          referencedBy: ['mcp:demo'],
        },
      ],
    } as never);
    expect(inspection.ecosystem).toBe('codex');
    expect(inspection.requiresExecutionApproval).toBe(true);
    expect(inspection.compatibility[0].status).toBe('supported');
    expect(inspection.compatibility[1].status).toBe('skipped');
    expect(inspection.envRequirements[0].name).toBe('DEMO_TOKEN');

    const installedPlugin: PluginInfoDto = {
      ...normalized,
      pluginId: 'codex-helper',
      displayName: 'Codex Helper',
      version: '1.2.0',
    };
    const updatedPlugin: PluginInfoDto = {
      ...installedPlugin,
      version: '1.3.0',
    };

    const listPluginsMock = vi
      .fn()
      .mockResolvedValueOnce({ plugins: [installedPlugin], pluginsEnabled: true })
      .mockResolvedValueOnce({ plugins: [updatedPlugin], pluginsEnabled: true })
      .mockResolvedValueOnce({ plugins: [], pluginsEnabled: true });

    (globalThis as { window?: unknown }).window = {
      verdor: {
        listPlugins: listPluginsMock,
        installExternalPlugin: vi.fn().mockResolvedValue({
          plugin: installedPlugin,
          inspection,
        }),
        updateImportedPlugin: vi.fn().mockResolvedValue({
          updateAvailable: true,
          updated: true,
          plugin: updatedPlugin,
          inspection,
        }),
        uninstallPlugin: vi.fn().mockResolvedValue({
          removed: true,
          pluginId: 'codex-helper',
        }),
      },
    };
    setSimulatedRuntimeOverride('electron');

    try {
      const installRes = await usePluginStore.getState().installExternalPlugin({
        sourceKind: 'local_path',
        location: '/tmp/codex-helper',
        approveExecution: true,
      });
      expect(installRes.plugin.pluginId).toBe('codex-helper');
      await Promise.resolve();
      expect(usePluginStore.getState().plugins.map((p) => p.pluginId)).toEqual(['codex-helper']);

      const updateRes = await usePluginStore.getState().updateImportedPlugin({
        pluginId: 'codex-helper',
        approveExecution: true,
      });
      expect(updateRes.updated).toBe(true);
      await Promise.resolve();
      expect(usePluginStore.getState().plugins[0]?.version).toBe('1.3.0');

      const uninstallRes = await usePluginStore.getState().uninstallPlugin({
        pluginId: 'codex-helper',
      });
      expect(uninstallRes.removed).toBe(true);
      await Promise.resolve();
      expect(usePluginStore.getState().plugins).toEqual([]);
    } finally {
      resetVerdorClientForTests();
      delete (globalThis as { window?: unknown }).window;
    }
  });
});
