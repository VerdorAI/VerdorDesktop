import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TASK_MANAGER_INTERVAL_MS,
  GOROUTINE_CATEGORY_ORDER,
  NATIVE_TASK_MANAGER_PLACEMENT_KEY,
  normalizeRuntimeMonitorSnapshot,
  normalizeSampleLocalClientProcessesResponse,
} from '../../../src/shared/types/task-manager';
import { sanitizePluginWindowPreferences } from '../../../src/shared/types/plugin/window';

describe('normalizeRuntimeMonitorSnapshot 与 native::* 窗口几何持久化优先级', () => {
  it('补齐 Connect protojson（EmitUnpopulated: false）省略的零值、空数组与完整六域协程槽位', () => {
    const snap = normalizeRuntimeMonitorSnapshot({});

    expect(snap.sampledUnixMs).toBe(0);
    expect(snap.intervalMs).toBe(DEFAULT_TASK_MANAGER_INTERVAL_MS);
    expect(snap.truncated).toBe(false);
    expect(snap.pooledSavedProcessCount).toBe(0);
    expect(snap.harnesses).toEqual([]);
    expect(snap.processes).toEqual([]);

    expect(snap.host).toEqual({
      os: '',
      arch: '',
      logicalCpuCores: 0,
      totalMemoryBytes: 0,
      verdorTotalCpuPercent: 0,
      verdorTotalRssBytes: 0,
      cpuSampleReady: false,
      memoryLimitBytes: 0,
      memoryMetricKind: '',
      samplePartial: false,
    });

    expect(snap.daemon.pid).toBe(0);
    expect(snap.daemon.openFds).toBe(-1);
    expect(snap.daemon.goroutinesTotal).toBe(0);
    expect(snap.daemon.goroutineBreakdown).toEqual(
      GOROUTINE_CATEGORY_ORDER.map((category) => ({ category, count: 0 })),
    );
  });

  it('兼容 snake_case / camelCase、字符串 uint64 及数字/字符串双格式 Proto 枚举', () => {
    const snap = normalizeRuntimeMonitorSnapshot({
      sampled_unix_ms: '1767085000123',
      interval_ms: 1000,
      pooled_saved_process_count: '3',
      truncated: true,
      host: {
        os: 'darwin',
        arch: 'arm64',
        logical_cpu_cores: 12,
        total_memory_bytes: '38654705664',
        verdor_total_cpu_percent: 18.75,
        verdor_total_rss_bytes: '536870912',
        cpu_sample_ready: true,
      },
      daemon: {
        pid: 4210,
        daemon_version: '0.9.4',
        daemon_epoch: 'epoch-42',
        started_unix_ms: '1767000000000',
        uptime_sec: '85000',
        goroutines_total: 64,
        goroutine_breakdown: [
          { category: 1, count: 10 },
          { category: 'GOROUTINE_CATEGORY_HARNESS_IO', count: 14 },
          { category: 'GOROUTINE_CATEGORY_HARNESS_IO', count: 2 },
          { category: 'plugin_and_mcp', count: '8' },
          { category: 6, count: 30 },
        ],
        go_max_procs: 12,
        heap_alloc_bytes: '25165824',
        heap_inuse_bytes: '33554432',
        heap_sys_bytes: '67108864',
        stack_inuse_bytes: '2097152',
        num_gc: 19,
        last_gc_pause_ns: '420000',
        rss_bytes: '104857600',
        cpu_percent: 2.5,
        open_fds: 48,
        active_session_actors: 5,
        dormant_session_count: 17,
        active_turn_count: 2,
        running_background_tasks: 1,
        watch_stream_count: 4,
      },
      harnesses: [
        {
          instance_id: 'pool-ag-1',
          harness_kind: 'HARNESS_KIND_ACP',
          provider_id: 'antigravity',
          display_name: 'Antigravity',
          account_label: 'work',
          topology: 'HARNESS_TOPOLOGY_KIND_POOLED',
          lifecycle: 2,
          pid: 5100,
          pgid: 5100,
          descendant_process_count: 2,
          cpu_percent: '6.2',
          rss_bytes: '209715200',
          open_fds: 31,
          soft_max_fds: 256,
          bucket_scope_label: '平台智能辅助 · 无持久对话',
          started_unix_ms: '1767080000000',
          idle_since_unix_ms: '1767084000000',
          cumulative_sessions: 9,
          is_ephemeral_platform_pool: true,
          sessions: [
            {
              session_id: '',
              title: '自动生成标题',
              project_label: '',
              model_id: 'gemini-3-flash',
              turn_state: 'running',
              is_sub_session: false,
              parent_session_id: '',
              last_active_unix_ms: '1767085000000',
              is_ephemeral_platform_task: true,
            },
          ],
        },
        {
          instanceId: 'inproc-bamboo',
          harnessKind: 'HARNESS_KIND_BAMBOO',
          providerId: 'bamboo',
          displayName: 'Bamboo',
          topology: 3,
          lifecycle: 'HARNESS_RUNTIME_LIFECYCLE_DRAINING',
          pid: 0,
          sessions: [
            {
              sessionId: 'sess-1',
              title: '架构重构',
              turnState: 'waiting_approval',
              isSubSession: true,
              parentSessionId: 'sess-root',
            },
          ],
        },
      ],
      processes: [
        {
          pid: 5100,
          pgid: 5100,
          ppid: 4210,
          category: 'MANAGED_PROCESS_CATEGORY_EXTERNAL_MCP',
          label: 'github-mcp',
          provider_id: 'github',
          related_instance_id: 'mcp-1',
          session_ids: ['sess-1'],
          cpu_percent: 1.2,
          rss_bytes: '52428800',
          open_fds: 12,
          thread_count: 6,
          descendant_process_count: 1,
          started_unix_ms: '1767081000000',
          state_label: 'running',
        },
        {
          pid: 6001,
          category: 3,
          label: 'pnpm test',
        },
      ],
    });

    expect(snap.sampledUnixMs).toBe(1767085000123);
    expect(snap.intervalMs).toBe(1000);
    expect(snap.pooledSavedProcessCount).toBe(3);
    expect(snap.truncated).toBe(true);
    expect(snap.host.totalMemoryBytes).toBe(38654705664);
    expect(snap.host.verdorTotalRssBytes).toBe(536870912);
    expect(snap.host.cpuSampleReady).toBe(true);

    expect(snap.daemon.goroutineBreakdown).toEqual([
      { category: 'session_actors', count: 10 },
      { category: 'harness_io', count: 16 },
      { category: 'background_tasks', count: 0 },
      { category: 'plugin_and_mcp', count: 8 },
      { category: 'watchers_schedulers', count: 0 },
      { category: 'transport_runtime', count: 30 },
    ]);
    expect(snap.daemon.openFds).toBe(48);
    expect(snap.daemon.dormantSessionCount).toBe(17);

    expect(snap.harnesses).toHaveLength(2);
    expect(snap.harnesses[0]).toMatchObject({
      instanceId: 'pool-ag-1',
      topology: 'pooled',
      lifecycle: 'idle',
      rssBytes: 209715200,
      cpuPercent: 6.2,
      isEphemeralPlatformPool: true,
    });
    expect(snap.harnesses[0]!.sessions[0]).toMatchObject({
      sessionId: '',
      turnState: 'running',
      isEphemeralPlatformTask: true,
    });
    expect(snap.harnesses[1]).toMatchObject({
      instanceId: 'inproc-bamboo',
      topology: 'in_process',
      lifecycle: 'draining',
      openFds: -1,
    });
    expect(snap.harnesses[1]!.sessions[0]).toMatchObject({
      sessionId: 'sess-1',
      turnState: 'waiting_approval',
      isSubSession: true,
      parentSessionId: 'sess-root',
    });

    expect(snap.processes[0]).toMatchObject({
      pid: 5100,
      category: 'external_mcp',
      rssBytes: 52428800,
      openFds: 12,
      threadCount: 6,
      sessionIds: ['sess-1'],
    });
    expect(snap.processes[1]).toMatchObject({
      pid: 6001,
      category: 'background_pty',
      openFds: -1,
      threadCount: -1,
    });
  });

  it('将非法负值、0 线程数与 NaN 钳位且不破坏结构完整性', () => {
    const snap = normalizeRuntimeMonitorSnapshot({
      host: { verdorTotalCpuPercent: -12, verdorTotalRssBytes: 'not-a-number' },
      daemon: { goroutinesTotal: -5, dormantSessionCount: Number.NaN, openFds: -1 },
      processes: [{ pid: 777, thread_count: 0, open_fds: -1 }],
    });

    expect(snap.host.verdorTotalCpuPercent).toBe(0);
    expect(snap.host.verdorTotalRssBytes).toBe(0);
    expect(snap.daemon.goroutinesTotal).toBe(0);
    expect(snap.daemon.dormantSessionCount).toBe(0);
    expect(snap.daemon.openFds).toBe(-1);
    expect(snap.processes[0]?.threadCount).toBe(-1);
  });

  it('精确归一化逐实体 cpuSampleReady、独立截断标志、容器限额与 SampleLocalClientProcesses 响应', () => {
    const snap = normalizeRuntimeMonitorSnapshot({
      host: {
        os: 'linux',
        cpu_sample_ready: true,
        memory_limit_bytes: '4294967296',
        memory_metric_kind: 'rss',
        sample_partial: true,
      },
      harnesses_truncated: false,
      processes_truncated: true,
      total_external_harness_count: 140,
      harnesses: [
        { instance_id: 'h-new', pid: 200, topology: 1 }, // 新 Daemon EmitUnpopulated:false 下缺省 cpu_sample_ready => false
        { instance_id: 'h-ready', pid: 201, topology: 1, cpu_sample_ready: true, metrics_unavailable: true },
        { instance_id: 'in-process:bamboo', pid: 0, topology: 3 },
      ],
      processes: [
        { pid: 200, start_time_marker: 't-200' },
        { pid: 201, start_time_marker: 't-201', cpu_sample_ready: true, metrics_unavailable: true },
      ],
    });
    expect(snap.host).toMatchObject({
      memoryLimitBytes: 4294967296,
      memoryMetricKind: 'rss',
      samplePartial: true,
    });
    expect(snap.harnessesTruncated).toBe(false);
    expect(snap.processesTruncated).toBe(true);
    expect(snap.truncated).toBe(true);
    expect(snap.totalExternalHarnessCount).toBe(140);
    expect(snap.harnesses[0]?.cpuSampleReady).toBe(false);
    expect(snap.harnesses[1]).toMatchObject({ cpuSampleReady: true, metricsUnavailable: true });
    expect(snap.harnesses[2]?.cpuSampleReady).toBe(true);
    expect(snap.processes[0]).toMatchObject({ cpuSampleReady: false, startTimeMarker: 't-200' });
    expect(snap.processes[1]).toMatchObject({ cpuSampleReady: true, metricsUnavailable: true });

    const clientResp = normalizeSampleLocalClientProcessesResponse({
      sampled_unix_ms: '1767085000999',
      logical_cpu_cores: 24,
      samples: [
        {
          pid: 900,
          cpu_percent: 1.5,
          cpu_sample_ready: true,
          memory_bytes: '125829120',
          memory_available: true,
          memory_metric_kind: 'private_working_set',
          start_time_marker: 'win-900',
        },
        { pid: 0 },
      ],
    });
    expect(clientResp.logicalCpuCores).toBe(24);
    expect(clientResp.samples).toEqual([
      {
        pid: 900,
        cpuPercent: 1.5,
        cpuSampleReady: true,
        memoryBytes: 125829120,
        memoryAvailable: true,
        memoryMetricKind: 'private_working_set',
        startTimeMarker: 'win-900',
      },
    ]);
  });

  it('sanitizePluginWindowPreferences 在 200 条上限裁剪时优先保留 native::* 原生窗口坐标', () => {
    const rawPlacements: Record<string, { normX: number; normY: number; width: number; height: number; alwaysOnTop?: boolean }> = {};
    for (let i = 0; i < 205; i += 1) {
      rawPlacements[`daemon-a::plugin-${i}::panel`] = {
        normX: 0.25,
        normY: 0.25,
        width: 520,
        height: 640,
      };
    }
    // 故意排在 205 个插件记录末尾，验证 native::* 键绝不会被淘汰
    rawPlacements[NATIVE_TASK_MANAGER_PLACEMENT_KEY] = {
      normX: 0.5,
      normY: 0.5,
      width: 1080,
      height: 720,
      alwaysOnTop: true,
    };

    const sanitized = sanitizePluginWindowPreferences({ placements: rawPlacements });
    const keys = Object.keys(sanitized.placements ?? {});

    expect(keys).toHaveLength(200);
    expect(sanitized.placements?.[NATIVE_TASK_MANAGER_PLACEMENT_KEY]).toEqual({
      normX: 0.5,
      normY: 0.5,
      width: 1080,
      height: 720,
      alwaysOnTop: true,
    });
  });
});
