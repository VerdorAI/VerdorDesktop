/**
 * `[Renderer]` 原生任务管理器只读实时观测流订阅 Hook（`design/0101`）。
 *
 * @remarks
 * - **严禁伪造初始折线（Carbon P2-3）**：初始化为空历史，且首帧 `cpuSampleReady === false` 时不向 CPU 折线压入假 `0%`；
 * - **按实体 ID 独立 60 帧环形缓冲**：`hero`、每个 `harness:<id>`、每个 `proc:<pid>` 与 `desktop:<pid>` 各自记录，
 *   切换右侧检视对象绝不串台；
 * - **重启与切机自愈**：切换 `nodeId` 或检测到 `daemonEpoch` 变更时自动清空历史曲线；
 * - **断连保静帧**：收到 `'disconnected'` 状态时保留最后一帧快照供查看，不白屏也不清空已有曲线。
 */

import * as React from 'react';
import {
  DEFAULT_TASK_MANAGER_INTERVAL_MS,
  type CombinedRuntimeSnapshotDto,
  type ObservableDeviceSummaryDto,
  type TaskManagerDataSource,
  type TaskManagerStreamStatusDto,
} from '@shared/types/task-manager';
import {
  getDaemonProcessHistoryKey,
  getDesktopProcessHistoryKey,
  isCombinedCpuReady,
  pushRingValue,
  TASK_MANAGER_HISTORY_CAPACITY,
  type EntityHistorySeries,
} from './formatters';

// ==============================
// 导出 Hook 入参与返回值契约
// ==============================

/** {@link useTaskManagerStream} 入参选项。 */
export interface UseTaskManagerStreamOptions {
  /** 注入的双运行时只读数据源（Electron Preload 或纯 Web Connect）。 */
  readonly dataSource: TaskManagerDataSource;
  /** 可选初始目标设备节点 ID；留空时自动选中本机或首个在线设备。 */
  readonly initialNodeId?: string;
}

/** {@link useTaskManagerStream} 返回的只读观测状态与控制动作。 */
export interface TaskManagerStreamState {
  readonly devices: readonly ObservableDeviceSummaryDto[];
  readonly selectedNodeId: string;
  readonly selectedDevice: ObservableDeviceSummaryDto | null;
  readonly intervalMs: number;
  readonly paused: boolean;
  readonly snapshot: CombinedRuntimeSnapshotDto | null;
  readonly streamStatus: TaskManagerStreamStatusDto;
  readonly heroHistory: EntityHistorySeries;
  readonly entityHistories: ReadonlyMap<string, EntityHistorySeries>;
  readonly setSelectedNodeId: (nodeId: string) => void;
  readonly setIntervalMs: (intervalMs: number) => void;
  readonly togglePaused: () => void;
  readonly refreshDevicesAndReconnect: () => void;
}

const EMPTY_SERIES: EntityHistorySeries = Object.freeze({
  cpu: [],
  memBytes: [],
  goroutines: [],
});

// ==============================
// 导出只读实时观测流订阅 Hook
// ==============================

/**
 * `[Renderer]` 管理任务管理器只读流生命周期、设备列表刷新、暂停冻结与按实体独立 60 帧历史缓冲。
 */
export function useTaskManagerStream({
  dataSource,
  initialNodeId,
}: UseTaskManagerStreamOptions): TaskManagerStreamState {
  const [devices, setDevices] = React.useState<readonly ObservableDeviceSummaryDto[]>([]);
  const [selectedNodeId, setSelectedNodeIdState] = React.useState<string>(initialNodeId ?? '');
  const [intervalMs, setIntervalMs] = React.useState<number>(DEFAULT_TASK_MANAGER_INTERVAL_MS);
  const [paused, setPaused] = React.useState<boolean>(false);
  const [reconnectSeq, setReconnectSeq] = React.useState<number>(0);

  const [snapshot, setSnapshot] = React.useState<CombinedRuntimeSnapshotDto | null>(null);
  const [streamStatus, setStreamStatus] = React.useState<TaskManagerStreamStatusDto>({
    state: 'connecting',
    nodeId: initialNodeId ?? '',
  });
  const [heroHistory, setHeroHistory] = React.useState<EntityHistorySeries>(EMPTY_SERIES);
  const [entityHistories, setEntityHistories] = React.useState<
    ReadonlyMap<string, EntityHistorySeries>
  >(() => new Map());

  const lastDaemonEpochRef = React.useRef<string>('');
  const selectedNodeRef = React.useRef<string>(selectedNodeId);
  selectedNodeRef.current = selectedNodeId;

  // 当宿主通过外部入口指定新的 initialNodeId（如在第二台设备上唤出单实例窗口）时平滑切换
  React.useEffect(() => {
    const next = (initialNodeId ?? '').trim();
    if (!next || next === selectedNodeRef.current) return;
    setSelectedNodeIdState(next);
  }, [initialNodeId]);

  const loadDevices = React.useCallback(async () => {
    try {
      const list = await dataSource.listObservableDevices();
      setDevices(list);
      setSelectedNodeIdState((current) => {
        if (current && list.some((d) => d.nodeId === current)) {
          return current;
        }
        const preferred =
          list.find((d) => d.isLocal && d.status === 'connected') ??
          list.find((d) => d.status === 'connected') ??
          list.find((d) => d.isLocal) ??
          list[0];
        return preferred?.nodeId ?? current;
      });
    } catch {
      // 列表拉取失败时保留当前选中，避免误清空
    }
  }, [dataSource]);

  // 初始拉取设备列表，并在非暂停态按低频（15s）同步多设备在线状态
  React.useEffect(() => {
    void loadDevices();
    if (paused) return undefined;
    const timer = globalThis.setInterval(() => {
      void loadDevices();
    }, 15000);
    return () => globalThis.clearInterval(timer);
  }, [loadDevices, paused, reconnectSeq]);

  // 切换观测目标节点时清空曲线与上节点快照，避免跨机器曲线混叠
  React.useEffect(() => {
    lastDaemonEpochRef.current = '';
    setSnapshot(null);
    setHeroHistory(EMPTY_SERIES);
    setEntityHistories(new Map());
    setStreamStatus({
      state: paused ? 'paused' : 'connecting',
      nodeId: selectedNodeId,
    });
  }, [selectedNodeId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 核心实时订阅流：暂停时彻底取消订阅释放服务端采样循环，断连时保留最后一帧静帧
  React.useEffect(() => {
    if (!selectedNodeId) return undefined;
    if (paused) {
      setStreamStatus({ state: 'paused', nodeId: selectedNodeId });
      return undefined;
    }

    let disposed = false;
    setStreamStatus((prev) =>
      prev.nodeId === selectedNodeId && prev.state === 'streaming'
        ? prev
        : { state: 'connecting', nodeId: selectedNodeId },
    );

    const handleFrame = (frame: CombinedRuntimeSnapshotDto) => {
      if (disposed || frame.nodeId !== selectedNodeRef.current) return;

      const epoch = frame.daemon?.daemon.daemonEpoch ?? '';
      const epochChanged =
        Boolean(epoch) &&
        Boolean(lastDaemonEpochRef.current) &&
        epoch !== lastDaemonEpochRef.current;
      if (epoch) {
        lastDaemonEpochRef.current = epoch;
      }

      setSnapshot(frame);
      if (frame.daemonUnimplemented) {
        setStreamStatus({ state: 'unimplemented', nodeId: frame.nodeId });
      } else {
        setStreamStatus({ state: 'streaming', nodeId: frame.nodeId });
      }

      const hasReadyHeroCpu = isCombinedCpuReady(frame);

      setHeroHistory((prev) => {
        const base = epochChanged ? EMPTY_SERIES : prev;
        return {
          cpu: hasReadyHeroCpu
            ? pushRingValue(base.cpu, frame.combinedCpuPercent, TASK_MANAGER_HISTORY_CAPACITY)
            : base.cpu,
          memBytes: pushRingValue(
            base.memBytes,
            frame.combinedRssBytes,
            TASK_MANAGER_HISTORY_CAPACITY,
          ),
          goroutines:
            frame.daemon != null
              ? pushRingValue(
                  base.goroutines,
                  frame.daemon.daemon.goroutinesTotal,
                  TASK_MANAGER_HISTORY_CAPACITY,
                )
              : base.goroutines,
        };
      });

      setEntityHistories((prev) => {
        const next = new Map<string, EntityHistorySeries>(epochChanged ? undefined : prev);
        const liveKeys = new Set<string>();

        if (frame.daemon) {
          for (const h of frame.daemon.harnesses) {
            const key = `harness:${h.instanceId}`;
            liveKeys.add(key);
            const cur = next.get(key) ?? EMPTY_SERIES;
            next.set(key, {
              cpu:
                h.topology !== 'in_process' && h.cpuSampleReady
                  ? pushRingValue(cur.cpu, h.cpuPercent, TASK_MANAGER_HISTORY_CAPACITY)
                  : cur.cpu,
              memBytes:
                h.topology !== 'in_process' && !h.metricsUnavailable
                  ? pushRingValue(cur.memBytes, h.rssBytes, TASK_MANAGER_HISTORY_CAPACITY)
                  : cur.memBytes,
            });
          }
          for (const p of frame.daemon.processes) {
            const key = getDaemonProcessHistoryKey(p);
            liveKeys.add(key);
            const cur = next.get(key) ?? EMPTY_SERIES;
            next.set(key, {
              cpu: p.cpuSampleReady
                ? pushRingValue(cur.cpu, p.cpuPercent, TASK_MANAGER_HISTORY_CAPACITY)
                : cur.cpu,
              memBytes: !p.metricsUnavailable
                ? pushRingValue(cur.memBytes, p.rssBytes, TASK_MANAGER_HISTORY_CAPACITY)
                : cur.memBytes,
            });
          }
        }

        for (const dp of frame.desktopProcesses) {
          const key = getDesktopProcessHistoryKey(dp);
          liveKeys.add(key);
          const cur = next.get(key) ?? EMPTY_SERIES;
          next.set(key, {
            cpu:
              dp.cpuSampleReady !== false
                ? pushRingValue(cur.cpu, dp.cpuPercent, TASK_MANAGER_HISTORY_CAPACITY)
                : cur.cpu,
            memBytes:
              dp.memoryAvailable !== false
                ? pushRingValue(cur.memBytes, dp.rssBytes, TASK_MANAGER_HISTORY_CAPACITY)
                : cur.memBytes,
          });
        }

        // 有界回收已退出的实体历史键，防止长时间挂机观测导致内存慢涨
        if (next.size > 512) {
          for (const k of next.keys()) {
            if (!liveKeys.has(k)) {
              next.delete(k);
              if (next.size <= 384) break;
            }
          }
        }
        return next;
      });
    };

    const handleStatus = (status: TaskManagerStreamStatusDto) => {
      if (disposed) return;
      setStreamStatus(status);
    };

    const unsubscribe = dataSource.subscribe(selectedNodeId, intervalMs, handleFrame, handleStatus);
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [dataSource, intervalMs, paused, reconnectSeq, selectedNodeId]);

  const setSelectedNodeId = React.useCallback((nextNodeId: string) => {
    const trimmed = nextNodeId.trim();
    if (!trimmed) return;
    setPaused(false);
    setSelectedNodeIdState(trimmed);
  }, []);

  const togglePaused = React.useCallback(() => {
    setPaused((prev) => !prev);
  }, []);

  const refreshDevicesAndReconnect = React.useCallback(() => {
    setPaused(false);
    void loadDevices();
    setReconnectSeq((n) => n + 1);
  }, [loadDevices]);

  const selectedDevice = React.useMemo(
    () => devices.find((d) => d.nodeId === selectedNodeId) ?? null,
    [devices, selectedNodeId],
  );

  return {
    devices,
    selectedNodeId,
    selectedDevice,
    intervalMs,
    paused,
    snapshot,
    streamStatus,
    heroHistory,
    entityHistories,
    setSelectedNodeId,
    setIntervalMs,
    togglePaused,
    refreshDevicesAndReconnect,
  };
}
