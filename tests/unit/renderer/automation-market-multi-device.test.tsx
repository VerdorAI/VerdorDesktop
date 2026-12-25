// @vitest-environment node
/**
 * 幽篁「自动化」多设备聚合与「市场」单机目标操作单元测试（`plan/0086` Stage 4B、`design/0082 §7.2 & §7.4`）。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import type {
  AutomationScheduleDto,
  DeviceRecord,
  PluginInfoDto,
} from '@shared/types/index';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useAutomationStore } from '@/stores/automation.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useMarketStore } from '@/stores/market.store';
import { usePluginStore } from '@/stores/plugin.store';

function makeDevice(
  deviceId: string,
  alias: string,
  colorToken: DeviceRecord['colorToken'],
  isLocal = false,
): DeviceRecord {
  return {
    deviceId,
    daemonId: deviceId,
    isLocal,
    hostname: `${alias}.local`,
    osArch: 'darwin/arm64',
    alias,
    colorToken,
    autoConnect: true,
    routePolicy: 'inherit',
    allowBrowserCookieSync: false,
    status: 'connected',
    mode: isLocal ? 'persistent' : 'remote',
    isLocalTransport: isLocal,
    activeLinkKind: isLocal ? 'local_uds' : 'lan',
    transportLabel: isLocal ? '本机' : '局域网直连',
    endpointAddress: isLocal ? 'uds://local' : '192.168.1.20:50051',
    latencyMs: isLocal ? 0 : 12,
    reconnecting: false,
    reconnectAttempt: 0,
    error: null,
    connectedAtUnixMs: 1_760_000_000_000,
    lastSeenUnixMs: 1_760_000_000_000,
    hubUrls: [],
    onlineInHub: false,
    directEndpoints: [],
    directAuthReady: true,
    handshake: null,
    harnesses: [],
  };
}

function makeSchedule(
  scheduleId: string,
  title: string,
  overrides: Partial<AutomationScheduleDto> = {},
): AutomationScheduleDto {
  return {
    scheduleId,
    revision: 1,
    enabled: true,
    title,
    triggerKind: 'time',
    anchorUnixMs: 1_760_000_000_000,
    nextUnixMs: 1_760_003_600_000,
    sessionMode: 'new_session',
    targetSessionId: '',
    projectId: '',
    workspaceRoot: '',
    harnessKind: 'HARNESS_KIND_BAMBOO',
    providerId: '',
    accountId: '',
    modelProvider: '',
    modelId: '',
    instructionText: '巡检',
    maxRetries: 0,
    busyPolicy: 'skip',
    upcomingUnixMs: [],
    createdUnixMs: 1_760_000_000_000,
    updatedUnixMs: 1_760_000_000_000,
    ...overrides,
  };
}

function makePlugin(pluginId: string, displayName: string): PluginInfoDto {
  return {
    pluginId,
    displayName,
    version: '1.0.0',
    description: '测试插件',
    source: 'global',
    workspaceRoot: '',
    runtimeKind: 'wasm',
    state: 'ready',
    trusted: true,
    enabled: true,
    manifestHash: `hash-${pluginId}`,
    lastError: '',
    abilitiesProvides: [],
    abilitiesUses: [],
    permissions: ['secret:api_token'],
    grantedPermissions: ['secret:api_token'],
    grantRevision: 1,
    pendingSensitivePermissions: [],
    requiresPermissionReview: false,
    slashCommands: [],
    supportsMention: false,
    supportsCommitMessage: false,
    tools: [],
    links: [],
  };
}

function seedTwoConnectedDevices(): void {
  const devA = makeDevice('node-A', '本机 Mac', 'bamboo', true);
  const devB = makeDevice('node-B', '远端工作站', 'lapis', false);
  useConnectionStore.setState({
    devices: [devA, devB],
    devicesById: { 'node-A': devA, 'node-B': devB },
    localDeviceId: 'node-A',
    viewScope: 'all',
    focusedNodeId: 'node-A',
    activeNodeId: 'node-A',
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  resetVerdorClientForTests();
  useAutomationStore.getState().reset();
  useMarketStore.getState().reset();
  usePluginStore.getState().reset();
  useConnectionStore.getState().reset();
});

describe('useAutomationStore 多设备聚合、定向路由与 resetNode 隔离', () => {
  it('byNode 隔离双节点、getSchedulesForScope(all) 携带真实 nodeId、动作定向路由并隔离 resetNode', async () => {
    seedTwoConnectedDevices();

    const schedA = makeSchedule('sched-a', '本机早报', { updatedUnixMs: 1_000_000 });
    const schedB = makeSchedule('sched-b', '服务器备份', { updatedUnixMs: 2_000_000 });

    const makeAutomationClient = (sched: AutomationScheduleDto, runId: string) => ({
      listAutomations: vi.fn(async () => ({
        schedules: [sched],
        automationEnabled: true,
        webhookEnabled: false,
        webhookListenAddr: '',
        activeRunCount: 0,
        maxConcurrentRuns: 4,
      })),
      updateAutomation: vi.fn(async () => ({ ...sched, enabled: false })),
      runAutomation: vi.fn(async () => ({
        run: {
          runId,
          scheduleId: sched.scheduleId,
          scheduleTitle: sched.title,
          triggerKind: 'manual',
          status: 'succeeded',
          sessionId: `sess-${runId}`,
          startedUnixMs: 1,
          finishedUnixMs: 2,
          durationMs: 1,
          errorMessage: '',
          outputPreview: 'ok',
        },
        skipped: false,
        skipReason: '',
      })),
      deleteAutomation: vi.fn(async () => ({ deleted: true })),
      listAutomationRuns: vi.fn(async () => ({ runs: [], nextCursor: '' })),
    });

    const clientA = makeAutomationClient(schedA, 'run-a1');
    const clientB = makeAutomationClient(schedB, 'run-b1');

    setVerdorClientForTests({
      forNode: vi.fn((nodeId: string) => (nodeId === 'node-B' ? clientB : clientA)),
    } as unknown as VerdorClient);

    await useAutomationStore.getState().loadForConnectedNodes();

    expect(useAutomationStore.getState().byNode['node-A']?.schedules).toHaveLength(1);
    expect(useAutomationStore.getState().byNode['node-B']?.schedules).toHaveLength(1);

    const allSchedules = useAutomationStore.getState().getSchedulesForScope('all');
    expect(allSchedules).toHaveLength(2);
    expect(allSchedules.map((s) => `${s.nodeId}:${s.scheduleId}`)).toEqual([
      'node-B:sched-b',
      'node-A:sched-a',
    ]);

    // 针对 node-B 计划执行启停、立即运行、拉取运行历史与删除，严格派发到 clientB，绝不触碰 clientA
    const targetB = allSchedules.find((s) => s.scheduleId === 'sched-b')!;
    await useAutomationStore.getState().toggleEnabled(targetB, false);
    expect(clientB.updateAutomation).toHaveBeenCalledTimes(1);
    expect(clientA.updateAutomation).not.toHaveBeenCalled();

    await useAutomationStore.getState().runNow(targetB);
    expect(clientB.runAutomation).toHaveBeenCalledTimes(1);
    expect(clientA.runAutomation).not.toHaveBeenCalled();

    await useAutomationStore.getState().loadRuns('sched-b', { nodeId: 'node-B' });
    expect(clientB.listAutomationRuns).toHaveBeenCalledTimes(1);
    expect(clientA.listAutomationRuns).not.toHaveBeenCalled();

    await useAutomationStore.getState().deleteAutomation(targetB);
    expect(clientB.deleteAutomation).toHaveBeenCalledTimes(1);
    expect(clientA.deleteAutomation).not.toHaveBeenCalled();
    expect(useAutomationStore.getState().byNode['node-B']?.schedules).toHaveLength(0);
    expect(useAutomationStore.getState().byNode['node-A']?.schedules).toHaveLength(1);

    // 重新拉取 node-B 后验证 resetNode('node-A') 仅清 node-A，node-B 完整保留
    await useAutomationStore.getState().loadForNode('node-B');
    useAutomationStore.getState().resetNode('node-A');
    expect(useAutomationStore.getState().byNode['node-A']).toBeUndefined();
    expect(useAutomationStore.getState().byNode['node-B']?.schedules[0]?.scheduleId).toBe('sched-b');
  });
});

describe('useMarketStore 单机目标切换、定向 RPC 与多活不中断', () => {
  it('setTargetNodeId(node-B) 从 forNode(node-B) 重载且不断开 node-A，安装/信任/卸载/凭据严格派发到 node-B', async () => {
    seedTwoConnectedDevices();
    const disconnectSpy = vi.spyOn(useConnectionStore.getState(), 'disconnectDevice');

    const pluginA = makePlugin('plug-a', 'Mac 插件');
    const pluginB = makePlugin('plug-b', '远端插件');

    const makeNodeMarketClient = (nodeTag: 'A' | 'B', plugin: PluginInfoDto) => ({
      listMarketSources: vi.fn(async () => ({
        sources: [
          {
            id: `src-${nodeTag}`,
            name: `源 ${nodeTag}`,
            kind: 'http_api',
            url: `https://market-${nodeTag}.example.com`,
            enabled: true,
            builtin: true,
            pinnedPubkeys: [],
            authConfigured: false,
            itemCount: 1,
            lastSyncedUnixMs: 1,
            lastError: '',
            scope: 'verdor_plugin',
            ecosystem: 'verdor',
            autoDiscovered: false,
          },
        ],
      })),
      listPlugins: vi.fn(async () => ({ plugins: [plugin], pluginsEnabled: true })),
      listMcpServers: vi.fn(async () => ({ servers: [] })),
      listSkills: vi.fn(async () => ({ skills: [] })),
      checkMarketUpdates: vi.fn(async () => ({ updates: [] })),
      installMarketItem: vi.fn(async () => ({
        plugin,
        sourceId: `src-${nodeTag}`,
        listingId: 'demo',
        version: '1.0.0',
      })),
      setPluginTrust: vi.fn(async (params: { enabled: boolean }) => ({
        ...plugin,
        enabled: params.enabled,
      })),
      uninstallPlugin: vi.fn(async () => ({ removed: true })),
      getPluginSecretStatus: vi.fn(async () => ({
        keys: [{ key: 'api_token', configured: nodeTag === 'B', updatedUnixMs: 100 }],
      })),
      searchMarket: vi.fn(async () => ({
        items: [],
        nextCursor: '',
        totalEstimate: 0,
        warnings: [],
      })),
    });

    const clientA = makeNodeMarketClient('A', pluginA);
    const clientB = makeNodeMarketClient('B', pluginB);

    setVerdorClientForTests({
      forNode: vi.fn((nodeId: string) => (nodeId === 'node-B' ? clientB : clientA)),
    } as unknown as VerdorClient);

    await useMarketStore.getState().setTargetNodeId('node-A');
    expect(useMarketStore.getState().targetNodeId).toBe('node-A');
    expect(useMarketStore.getState().sources[0]?.id).toBe('src-A');

    await useMarketStore.getState().setTargetNodeId('node-B');
    expect(useMarketStore.getState().targetNodeId).toBe('node-B');
    expect(useMarketStore.getState().sources[0]?.id).toBe('src-B');
    expect(clientB.listMarketSources).toHaveBeenCalledTimes(1);
    expect(clientB.listPlugins).toHaveBeenCalledTimes(1);
    expect(clientB.listMcpServers).toHaveBeenCalledTimes(1);
    expect(clientB.listSkills).toHaveBeenCalledTimes(1);
    expect(clientB.checkMarketUpdates).toHaveBeenCalledTimes(1);

    // 多活连接池中 node-A 仍保持在线，绝不被断开
    expect(disconnectSpy).not.toHaveBeenCalled();
    expect(useConnectionStore.getState().devicesById['node-A']?.status).toBe('connected');

    // 安装、信任开关、凭据查询与卸载均严格派发到 clientB，绝不触碰 clientA
    await useMarketStore.getState().installItem({
      sourceId: 'src-B',
      listingId: 'demo',
      version: '1.0.0',
      pluginId: 'plug-b',
      expectedSha256: '',
      approvedPermissions: [],
      approveExecution: false,
      envValues: {},
      overwriteExisting: false,
    });
    expect(clientB.installMarketItem).toHaveBeenCalledTimes(1);
    expect(clientA.installMarketItem).not.toHaveBeenCalled();

    await useMarketStore.getState().setTargetPluginTrust({
      pluginId: 'plug-b',
      trusted: true,
      enabled: false,
      grantedPermissions: ['secret:api_token'],
    });
    expect(clientB.setPluginTrust).toHaveBeenCalledTimes(1);
    expect(clientA.setPluginTrust).not.toHaveBeenCalled();

    const secretStatus = await useMarketStore.getState().getTargetPluginSecretStatus({
      pluginId: 'plug-b',
      workspaceRoot: '',
    });
    expect(secretStatus.keys[0]?.configured).toBe(true);
    expect(clientB.getPluginSecretStatus).toHaveBeenCalledTimes(1);
    expect(clientA.getPluginSecretStatus).not.toHaveBeenCalled();

    await useMarketStore.getState().uninstallTargetPlugin({
      pluginId: 'plug-b',
      purgeData: false,
    });
    expect(clientB.uninstallPlugin).toHaveBeenCalledTimes(1);
    expect(clientA.uninstallPlugin).not.toHaveBeenCalled();

    // resetNode('node-A') 仅清 node-A 缓存，node-B 状态与 targetNodeId 保持完整
    useMarketStore.getState().resetNode('node-A');
    expect(useMarketStore.getState().byNode['node-A']).toBeUndefined();
    expect(useMarketStore.getState().targetNodeId).toBe('node-B');
    expect(useMarketStore.getState().sources[0]?.id).toBe('src-B');
  });
});
