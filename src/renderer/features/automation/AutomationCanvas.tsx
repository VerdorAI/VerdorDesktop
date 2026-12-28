/**
 * `[Renderer]` 幽篁「自动化管理」独立双栏工作台画布（`design/0065`、`spec/0007`、`spec/0008`）。
 *
 * @remarks
 * - 顶栏展示节点级总控状态（自动执行开关态、外部回调状态、活跃运行数/上限）、设备切换胶囊与快捷新建入口；
 * - 左侧计划列表支持按触发类型（全部 / 定时 / 手动 / 分支 / 回调）筛选，右侧展示选中计划的「配置详情 / 运行记录」双标签页；
 * - 遇到旧版后台服务 `UNIMPLEMENTED` 时进入温和只读降级提示，绝不在前端伪造定时器；
 * - 响应 `AutomationChangedNotice` 实时刷新，支持 URL 深链 `?schedule=&tab=config|runs&create=true`。
 */

import * as React from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { m } from 'motion/react';
import {
  AlertCircle,
  ArrowUpCircle,
  CalendarClock,
  Check,
  Copy,
  GitBranch,
  KeyRound,
  PanelLeftOpen,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Webhook,
} from 'lucide-react';
import type {
  AutomationScheduleDto,
  AutomationTriggerKindDto,
} from '@shared/types/index';
import { ContextualDeviceScopePill } from '@/components/common/ContextualDeviceScopePill';
import { WindowControls } from '@/components/layout/WindowControls';
import { Button } from '@/components/ui/button';
import {
  DEFAULT_LOCAL_DEVICE_COLOR,
  resolveDeviceColorTone,
} from '@/components/ui/device-color-registry';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { SettingsSwitch } from '@/features/settings/components/SettingRow';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { SPRING_VELVET_CARD, resolveVelvetTransition } from '@/lib/motion';
import { isMacPlatform } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import {
  useAutomationStore,
  type AutomationScheduleWithNode,
} from '@/stores/automation.store';
import {
  resolvePreferredTargetNodeId,
  useConnectionStore,
} from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { MOBILE_BREAKPOINT_PX, useUiStore } from '@/stores/ui.store';
import { AutomationFormModal } from './AutomationFormModal';
import {
  TRIGGER_KIND_LABEL,
  formatAutomationTimestamp,
  summarizeScheduleTrigger,
} from './automationHelpers';
import { AutomationRunHistoryList } from './AutomationRunHistoryList';
import { WebhookSecretModal } from './WebhookSecretModal';

// ==============================
// 私有布局常量与辅助函数
// ==============================

type DetailTab = 'config' | 'runs';

const NARROW_SIDEBAR_BREAKPOINT = 1024;

function parseAutomationsRouteNodeId(pathname: string): string | null {
  const match = pathname.match(/^\/nodes\/([^/]+)\/automations(?:\/|$)/);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function TriggerIcon({
  kind,
  className,
}: {
  readonly kind: AutomationTriggerKindDto;
  readonly className?: string;
}) {
  switch (kind) {
    case 'time':
      return <CalendarClock className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'manual':
      return <Play className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'git':
      return <GitBranch className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'webhook':
      return <Webhook className={className} strokeWidth={1.75} aria-hidden="true" />;
  }
}

/**
 * `[Renderer]` `/nodes/$nodeId/automations` 路由挂载的「自动化」双栏画布。
 */
export const AutomationCanvas: React.FC = () => {
  const { t } = useAppTranslation('market');
  const location = useLocation();
  const navigate = useNavigate();

  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const localDeviceId = useConnectionStore((s) => s.localDeviceId);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const setViewScope = useConnectionStore((s) => s.setViewScope);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const connection = useConnectionStore((s) => s.connection);
  const nodes = useConnectionStore((s) => s.nodes);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const connectionMode = useConnectionStore((s) => s.connection.mode);
  const handshakeEphemeral = useConnectionStore((s) => s.connection.handshake?.ephemeral ?? false);
  const harnesses = useConnectionStore((s) => s.connection.harnesses);

  const projectByNode = useProjectStore((s) => s.byNode);
  const registeredRepos = useProjectStore((s) => s.registeredRepos);
  const sessionsByNode = useSessionStore((s) => s.sessionsByNode);
  const sessions = useSessionStore((s) => s.sessions);

  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const openSettingsModal = useUiStore((s) => s.openSettingsModal);
  const pushToast = useUiStore((s) => s.pushToast);

  const byNode = useAutomationStore((s) => s.byNode);
  const schedules = useAutomationStore((s) => s.schedules);
  const topAutomationEnabled = useAutomationStore((s) => s.automationEnabled);
  const topWebhookEnabled = useAutomationStore((s) => s.webhookEnabled);
  const topWebhookListenAddr = useAutomationStore((s) => s.webhookListenAddr);
  const topActiveRunCount = useAutomationStore((s) => s.activeRunCount);
  const topMaxConcurrentRuns = useAutomationStore((s) => s.maxConcurrentRuns);
  const selectedScheduleId = useAutomationStore((s) => s.selectedScheduleId);
  const selectedScheduleNodeId = useAutomationStore((s) => s.selectedScheduleNodeId);
  const runsByScheduleId = useAutomationStore((s) => s.runsByScheduleId);
  const nextCursorByScheduleId = useAutomationStore((s) => s.nextCursorByScheduleId);
  const runDetailById = useAutomationStore((s) => s.runDetailById);
  const loading = useAutomationStore((s) => s.loading);
  const runsLoadingScheduleId = useAutomationStore((s) => s.runsLoadingScheduleId);
  const runDetailLoadingId = useAutomationStore((s) => s.runDetailLoadingId);
  const mutating = useAutomationStore((s) => s.mutating);
  const topError = useAutomationStore((s) => s.error);
  const topUnsupportedByOldDaemon = useAutomationStore((s) => s.unsupportedByOldDaemon);

  const selectSchedule = useAutomationStore((s) => s.selectSchedule);
  const getSchedulesForScope = useAutomationStore((s) => s.getSchedulesForScope);
  const loadForNode = useAutomationStore((s) => s.loadForNode);
  const loadForConnectedNodes = useAutomationStore((s) => s.loadForConnectedNodes);
  const loadAutomations = useAutomationStore((s) => s.loadAutomations);
  const loadRuns = useAutomationStore((s) => s.loadRuns);
  const loadRunDetail = useAutomationStore((s) => s.loadRunDetail);
  const toggleEnabled = useAutomationStore((s) => s.toggleEnabled);
  const deleteAutomation = useAutomationStore((s) => s.deleteAutomation);
  const runNow = useAutomationStore((s) => s.runNow);
  const rotateWebhookSecret = useAutomationStore((s) => s.rotateWebhookSecret);

  const search = (location.search ?? {}) as {
    schedule?: string;
    tab?: string;
    create?: boolean;
  };

  const [detailTab, setDetailTab] = React.useState<DetailTab>(
    search.tab === 'runs' ? 'runs' : 'config',
  );
  const [formOpen, setFormOpen] = React.useState(false);
  const [editingSchedule, setEditingSchedule] = React.useState<AutomationScheduleWithNode | null>(
    null,
  );
  const [deleteTarget, setDeleteTarget] = React.useState<AutomationScheduleWithNode | null>(null);
  const [secretModal, setSecretModal] = React.useState<{
    readonly open: boolean;
    readonly scheduleTitle: string;
    readonly webhookSecret: string;
    readonly endpointPath: string;
    readonly isRotation: boolean;
  }>({
    open: false,
    scheduleTitle: '',
    webhookSecret: '',
    endpointPath: '',
    isRotation: false,
  });
  const [copiedEndpoint, setCopiedEndpoint] = React.useState(false);
  const [scrolledTop, setScrolledTop] = React.useState(false);
  const [viewportWidth, setViewportWidth] = React.useState<number>(() =>
    typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1440,
  );

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setViewportWidth(window.innerWidth || 1440);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const connectedDevices = React.useMemo(
    () => devices.filter((d) => d.status === 'connected'),
    [devices],
  );
  const connectedIdsKey = React.useMemo(
    () => connectedDevices.map((d) => d.deviceId).sort().join(','),
    [connectedDevices],
  );
  const preferredTargetNodeId = React.useMemo(
    () =>
      resolvePreferredTargetNodeId({
        devices,
        devicesById,
        localDeviceId,
        viewScope,
        focusedNodeId,
        activeNodeId,
        connection,
        nodes,
      }),
    [activeNodeId, connection, devices, devicesById, focusedNodeId, localDeviceId, nodes, viewScope],
  );

  const routeNodeId = parseAutomationsRouteNodeId(location.pathname);
  const effectiveScope: 'all' | string =
    devices.length > 0
      ? viewScope || routeNodeId || 'all'
      : activeNodeId || endpointAddress || 'default';
  const isAllScope = devices.length > 0 && effectiveScope === 'all';
  const isMultiDeviceAll = isAllScope && connectedDevices.length > 1;
  const routeTargetNodeParam =
    devices.length > 0
      ? effectiveScope === 'all'
        ? 'all'
        : effectiveScope
      : activeNodeId || 'default';

  // 路由与 viewScope 双向同步：外部路径变更时回写 viewScope；侧栏切换 viewScope 时同步 URL
  const lastRouteNodeRef = React.useRef<string | null>(routeNodeId);
  React.useEffect(() => {
    if (devices.length === 0 || !routeNodeId) {
      lastRouteNodeRef.current = routeNodeId;
      return;
    }
    if (lastRouteNodeRef.current !== routeNodeId) {
      lastRouteNodeRef.current = routeNodeId;
      if (routeNodeId !== viewScope) {
        setViewScope(routeNodeId);
      }
      return;
    }
    if (viewScope && routeNodeId !== viewScope) {
      lastRouteNodeRef.current = viewScope;
      void navigate({
        to: '/nodes/$nodeId/automations' as never,
        params: { nodeId: viewScope } as never,
        search: {
          ...(selectedScheduleId ? { schedule: selectedScheduleId } : {}),
          tab: detailTab,
        } as never,
        replace: true,
      });
    }
  }, [detailTab, devices.length, navigate, routeNodeId, selectedScheduleId, setViewScope, viewScope]);

  React.useEffect(() => {
    if (devices.length > 0) {
      if (effectiveScope === 'all') {
        void loadForConnectedNodes();
      } else {
        void loadForNode(effectiveScope);
      }
      return;
    }
    void loadAutomations();
  }, [connectedIdsKey, devices.length, effectiveScope, loadAutomations, loadForConnectedNodes, loadForNode]);

  const scopedSchedules = React.useMemo<readonly AutomationScheduleWithNode[]>(
    () => getSchedulesForScope(effectiveScope),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [byNode, devices, effectiveScope, getSchedulesForScope, schedules],
  );

  // 汇总当前视角的总控运行指标与不支持降级状态
  const scopeSummary = React.useMemo(() => {
    if (devices.length === 0) {
      return {
        automationEnabled: topAutomationEnabled,
        webhookEnabled: topWebhookEnabled,
        webhookListenAddr: topWebhookListenAddr,
        activeRunCount: topActiveRunCount,
        maxConcurrentRuns: topMaxConcurrentRuns,
        error: topError,
        unsupportedByOldDaemon: topUnsupportedByOldDaemon,
      };
    }
    if (!isAllScope) {
      const bucket = byNode[effectiveScope];
      if (!bucket) {
        return {
          automationEnabled: topAutomationEnabled,
          webhookEnabled: topWebhookEnabled,
          webhookListenAddr: topWebhookListenAddr,
          activeRunCount: topActiveRunCount,
          maxConcurrentRuns: topMaxConcurrentRuns,
          error: topError,
          unsupportedByOldDaemon: topUnsupportedByOldDaemon,
        };
      }
      return {
        automationEnabled: bucket.automationEnabled,
        webhookEnabled: bucket.webhookEnabled,
        webhookListenAddr: bucket.webhookListenAddr,
        activeRunCount: bucket.activeRunCount,
        maxConcurrentRuns: bucket.maxConcurrentRuns,
        error: bucket.error,
        unsupportedByOldDaemon: bucket.unsupportedByOldDaemon,
      };
    }

    const activeBuckets = connectedDevices
      .map((d) => byNode[d.deviceId])
      .filter((b): b is NonNullable<typeof b> => Boolean(b));
    if (activeBuckets.length === 0) {
      return {
        automationEnabled: topAutomationEnabled,
        webhookEnabled: topWebhookEnabled,
        webhookListenAddr: topWebhookListenAddr,
        activeRunCount: topActiveRunCount,
        maxConcurrentRuns: topMaxConcurrentRuns,
        error: topError,
        unsupportedByOldDaemon: topUnsupportedByOldDaemon,
      };
    }
    const supportedBuckets = activeBuckets.filter((b) => !b.unsupportedByOldDaemon);
    const allUnsupported = activeBuckets.every((b) => b.loaded && b.unsupportedByOldDaemon);
    return {
      automationEnabled: supportedBuckets.some((b) => b.automationEnabled),
      webhookEnabled: supportedBuckets.some((b) => b.webhookEnabled),
      webhookListenAddr: supportedBuckets.find((b) => b.webhookListenAddr)?.webhookListenAddr ?? '',
      activeRunCount: supportedBuckets.reduce((sum, b) => sum + b.activeRunCount, 0),
      maxConcurrentRuns: supportedBuckets.reduce((sum, b) => sum + b.maxConcurrentRuns, 0),
      error: activeBuckets.find((b) => b.error)?.error ?? null,
      unsupportedByOldDaemon: allUnsupported,
    };
  }, [
    byNode,
    connectedDevices,
    devices.length,
    effectiveScope,
    isAllScope,
    topActiveRunCount,
    topAutomationEnabled,
    topError,
    topMaxConcurrentRuns,
    topUnsupportedByOldDaemon,
    topWebhookEnabled,
    topWebhookListenAddr,
  ]);

  const {
    automationEnabled,
    webhookEnabled,
    activeRunCount,
    maxConcurrentRuns,
    error,
    unsupportedByOldDaemon,
  } = scopeSummary;

  const isEphemeralRuntime = React.useMemo(() => {
    if (devices.length === 0) {
      return connectionMode === 'ephemeral' || handshakeEphemeral;
    }
    if (isAllScope) {
      return connectedDevices.some((d) => d.mode === 'ephemeral' || Boolean(d.handshake?.ephemeral));
    }
    const scopedDevice = devicesById[effectiveScope];
    return Boolean(scopedDevice && (scopedDevice.mode === 'ephemeral' || scopedDevice.handshake?.ephemeral));
  }, [connectedDevices, connectionMode, devices.length, devicesById, effectiveScope, handshakeEphemeral, isAllScope]);

  // 同步外部深链参数 `?schedule=` / `?tab=` / `?create=true`
  React.useEffect(() => {
    if (typeof search.schedule === 'string' && search.schedule.trim()) {
      selectSchedule(search.schedule.trim());
    }
    if (search.tab === 'config' || search.tab === 'runs') {
      setDetailTab(search.tab);
    }
    if (search.create === true && !unsupportedByOldDaemon) {
      setEditingSchedule(null);
      setFormOpen(true);
    }
  }, [search.create, search.schedule, search.tab, selectSchedule, unsupportedByOldDaemon]);

  const updateRouteSearch = React.useCallback(
    (patch: {
      schedule?: string | null;
      tab?: DetailTab;
      create?: boolean;
      nodeIdOverride?: string;
    }) => {
      const targetParam = patch.nodeIdOverride ?? routeTargetNodeParam;
      if (!targetParam) return;
      const nextSchedule =
        patch.schedule !== undefined ? patch.schedule : selectedScheduleId;
      const nextTab = patch.tab ?? detailTab;
      void navigate({
        to: '/nodes/$nodeId/automations' as never,
        params: { nodeId: targetParam } as never,
        search: {
          ...(nextSchedule ? { schedule: nextSchedule } : {}),
          tab: nextTab,
          ...(patch.create ? { create: true } : {}),
        } as never,
        replace: true,
      });
    },
    [detailTab, navigate, routeTargetNodeParam, selectedScheduleId],
  );

  const handleScopeChange = React.useCallback(
    (nextScope: 'all' | string) => {
      lastRouteNodeRef.current = nextScope;
      updateRouteSearch({ nodeIdOverride: nextScope });
    },
    [updateRouteSearch],
  );

  const selectedSchedule = React.useMemo<AutomationScheduleWithNode | null>(() => {
    if (!selectedScheduleId) return scopedSchedules[0] ?? null;
    if (selectedScheduleNodeId) {
      const exact = scopedSchedules.find(
        (item) =>
          item.scheduleId === selectedScheduleId && item.nodeId === selectedScheduleNodeId,
      );
      if (exact) return exact;
    }
    return (
      scopedSchedules.find((item) => item.scheduleId === selectedScheduleId) ??
      scopedSchedules[0] ??
      null
    );
  }, [scopedSchedules, selectedScheduleId, selectedScheduleNodeId]);

  const selectedOwnerBucket = selectedSchedule ? byNode[selectedSchedule.nodeId] : undefined;
  const selectedOwnerDevice = selectedSchedule ? devicesById[selectedSchedule.nodeId] : undefined;
  const selectedWebhookListenAddr =
    selectedOwnerBucket?.webhookListenAddr || scopeSummary.webhookListenAddr;

  // 切换选中计划或标签时复位顶栏滚动发丝线状态
  React.useEffect(() => {
    setScrolledTop(false);
  }, [detailTab, selectedSchedule?.nodeId, selectedSchedule?.scheduleId]);

  // 选中计划变更或切换到「运行记录」时自动定向加载其归属设备的运行历史
  React.useEffect(() => {
    if (!selectedSchedule || unsupportedByOldDaemon) return;
    const existingRuns =
      byNode[selectedSchedule.nodeId]?.runsBySchedule[selectedSchedule.scheduleId] ??
      runsByScheduleId[selectedSchedule.scheduleId];
    if (detailTab === 'runs' || !existingRuns) {
      void loadRuns(selectedSchedule.scheduleId, {
        silent: Boolean(existingRuns),
        nodeId: selectedSchedule.nodeId,
      });
    }
  }, [byNode, detailTab, loadRuns, runsByScheduleId, selectedSchedule, unsupportedByOldDaemon]);

  const handleChangeTab = React.useCallback(
    (nextTab: DetailTab) => {
      setDetailTab(nextTab);
      updateRouteSearch({ tab: nextTab });
    },
    [updateRouteSearch],
  );

  const handleOpenCreate = React.useCallback(() => {
    setEditingSchedule(null);
    setFormOpen(true);
  }, []);

  const handleOpenEdit = React.useCallback((schedule: AutomationScheduleWithNode) => {
    setEditingSchedule(schedule);
    setFormOpen(true);
  }, []);

  const handleCloseForm = React.useCallback(() => {
    setFormOpen(false);
    setEditingSchedule(null);
    if (search.create) {
      updateRouteSearch({ create: false });
    }
  }, [search.create, updateRouteSearch]);

  const handleFormSaved = React.useCallback(
    ({
      schedule,
      nodeId,
      webhookSecret,
    }: {
      readonly schedule: AutomationScheduleDto;
      readonly nodeId?: string;
      readonly webhookSecret?: string;
    }) => {
      setFormOpen(false);
      setEditingSchedule(null);
      selectSchedule(schedule.scheduleId, nodeId);
      updateRouteSearch({ schedule: schedule.scheduleId, create: false });
      pushToast(
        editingSchedule ? t('automation.canvas.toastUpdated') : t('automation.canvas.toastCreated'),
      );
      if (webhookSecret) {
        setSecretModal({
          open: true,
          scheduleTitle: schedule.title,
          webhookSecret,
          endpointPath: schedule.webhookTrigger?.endpointPath ?? '',
          isRotation: false,
        });
      }
    },
    [editingSchedule, pushToast, selectSchedule, t, updateRouteSearch],
  );

  const handleToggleEnabled = React.useCallback(
    async (schedule: AutomationScheduleWithNode) => {
      try {
        const updated = await toggleEnabled(schedule, !schedule.enabled, schedule.nodeId);
        pushToast(
          updated.enabled
            ? t('automation.canvas.toastEnabled', { title: updated.title })
            : t('automation.canvas.toastPaused', { title: updated.title }),
        );
      } catch (err) {
        pushToast(
          err instanceof Error ? err.message : t('automation.canvas.toastToggleFailed'),
          'warning',
        );
      }
    },
    [pushToast, t, toggleEnabled],
  );

  const handleRunNow = React.useCallback(
    async (schedule: AutomationScheduleWithNode) => {
      try {
        const res = await runNow(schedule, schedule.nodeId);
        setDetailTab('runs');
        updateRouteSearch({ schedule: schedule.scheduleId, tab: 'runs' });
        pushToast(
          res.deduplicated
            ? t('automation.canvas.toastDeduplicated')
            : t('automation.canvas.toastTriggered', { title: schedule.title }),
        );
      } catch (err) {
        pushToast(
          err instanceof Error ? err.message : t('automation.canvas.toastRunFailed'),
          'warning',
        );
      }
    },
    [pushToast, runNow, t, updateRouteSearch],
  );

  const handleConfirmDelete = React.useCallback(async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    try {
      await deleteAutomation(target, target.nodeId);
      setDeleteTarget(null);
      pushToast(t('automation.canvas.toastDeleted', { title: target.title }));
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : t('automation.canvas.toastDeleteFailed'),
        'warning',
      );
    }
  }, [deleteAutomation, deleteTarget, pushToast, t]);

  const handleRotateSecret = React.useCallback(
    async (schedule: AutomationScheduleWithNode) => {
      try {
        const res = await rotateWebhookSecret(schedule, schedule.nodeId);
        setSecretModal({
          open: true,
          scheduleTitle: res.schedule.title,
          webhookSecret: res.webhookSecret,
          endpointPath: res.schedule.webhookTrigger?.endpointPath ?? '',
          isRotation: true,
        });
      } catch (err) {
        pushToast(
          err instanceof Error ? err.message : t('automation.canvas.toastRotateFailed'),
          'warning',
        );
      }
    },
    [pushToast, rotateWebhookSecret, t],
  );

  const handleRefresh = React.useCallback(() => {
    if (devices.length > 0) {
      if (effectiveScope === 'all') {
        void loadForConnectedNodes();
      } else {
        void loadForNode(effectiveScope);
      }
      return;
    }
    void loadAutomations();
  }, [devices.length, effectiveScope, loadAutomations, loadForConnectedNodes, loadForNode]);

  const handleOpenSession = React.useCallback(
    (sessionId: string) => {
      const targetNodeId = selectedSchedule?.nodeId || preferredTargetNodeId || activeNodeId;
      if (!targetNodeId || !sessionId) return;
      void navigate({
        to: '/nodes/$nodeId/sessions/$sessionId' as never,
        params: { nodeId: targetNodeId, sessionId } as never,
      });
    },
    [activeNodeId, navigate, preferredTargetNodeId, selectedSchedule?.nodeId],
  );

  const handleCopyEndpoint = React.useCallback(async (path: string) => {
    if (!path) return;
    try {
      await navigator.clipboard.writeText(path);
      setCopiedEndpoint(true);
      window.setTimeout(() => setCopiedEndpoint(false), 1800);
    } catch {
      // 允许用户手动选中复制
    }
  }, []);

  const capabilities = getPlatformCapabilities();
  const isElectron = capabilities.runtime === 'electron';
  const isNarrowViewport = viewportWidth < NARROW_SIDEBAR_BREAKPOINT;
  const isMobileViewport = viewportWidth < MOBILE_BREAKPOINT_PX;
  const showExpandSidebarBtn =
    isNarrowViewport || (!sidebarOpen && !(isElectron && isMacPlatform()));
  const needsTrafficLightOffset = isElectron && isMacPlatform() && showExpandSidebarBtn;

  const selectedRuns = selectedSchedule
    ? selectedOwnerBucket?.runsBySchedule[selectedSchedule.scheduleId] ??
      runsByScheduleId[selectedSchedule.scheduleId] ??
      []
    : [];
  const selectedNextCursor = selectedSchedule
    ? selectedOwnerBucket?.nextCursorBySchedule[selectedSchedule.scheduleId] ??
      nextCursorByScheduleId[selectedSchedule.scheduleId] ??
      ''
    : '';
  const selectedRunDetails = selectedOwnerBucket?.runDetailById ?? runDetailById;
  const isSelectedRunsLoading = Boolean(
    selectedSchedule && runsLoadingScheduleId === selectedSchedule.scheduleId,
  );

  const resolvedRepoLabel = React.useMemo(() => {
    if (!selectedSchedule?.gitTrigger?.repoId) return '';
    const ownerRepos = projectByNode[selectedSchedule.nodeId]?.registeredRepos ?? registeredRepos;
    const repo = ownerRepos.find((r) => r.repoId === selectedSchedule.gitTrigger?.repoId);
    return repo ? `${repo.displayName || repo.originRootPath}` : selectedSchedule.gitTrigger.repoId;
  }, [projectByNode, registeredRepos, selectedSchedule?.gitTrigger?.repoId, selectedSchedule?.nodeId]);

  const resolvedSessionTitle = React.useMemo(() => {
    if (!selectedSchedule?.targetSessionId) return '';
    const ownerSessions = sessionsByNode[selectedSchedule.nodeId] ?? sessions;
    const sess = ownerSessions.find((s) => s.sessionId === selectedSchedule.targetSessionId);
    return sess?.title || selectedSchedule.targetSessionId;
  }, [selectedSchedule?.nodeId, selectedSchedule?.targetSessionId, sessions, sessionsByNode]);

  const resolvedEngineLabel = React.useMemo(() => {
    if (!selectedSchedule?.harnessKind && !selectedSchedule?.providerId) {
      return t('automation.canvas.defaultEngine');
    }
    const ownerHarnesses = selectedOwnerDevice?.harnesses ?? harnesses;
    const match = ownerHarnesses.find(
      (h) =>
        (selectedSchedule.providerId && h.id === selectedSchedule.providerId) ||
        h.kind === selectedSchedule.harnessKind,
    );
    return match?.displayName || selectedSchedule.providerId || selectedSchedule.harnessKind;
  }, [harnesses, selectedOwnerDevice?.harnesses, selectedSchedule?.harnessKind, selectedSchedule?.providerId, t]);

  const detailTabOptions = React.useMemo<
    ReadonlyArray<{ readonly value: DetailTab; readonly label: string }>
  >(
    () => [
      { value: 'config', label: t('automation.canvas.tabs.config') },
      { value: 'runs', label: t('automation.canvas.tabs.runs') },
    ],
    [t],
  );

  const cardTransition = resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_CARD);

  return (
    <div
      data-slot="automation-canvas"
      className="relative flex h-full min-h-0 w-full flex-col overflow-hidden select-none"
    >
      {/* 吸顶极简顶栏：静止零机械底线，内容向下滚动后渐显极轻发丝线与磨砂（spec/0008） */}
      <header
        data-slot="automation-topbar"
        style={isElectron ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties) : undefined}
        className={cn(
          'flex shrink-0 items-center justify-between gap-3 border-b px-6 transition-[border-color,background-color] duration-150 ease-out',
          scrolledTop
            ? 'border-border/65 bg-background/82 backdrop-blur-sm'
            : 'border-transparent bg-transparent',
          isElectron ? 'verdor-drag-region h-[52px]' : 'h-12',
          needsTrafficLightOffset && (isNarrowViewport ? 'pl-[92px]' : 'pl-10'),
        )}
      >
        <div className="flex min-w-0 items-center gap-3">
          {showExpandSidebarBtn ? (
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={t('automation.canvas.expandSidebar')}
              title={t('automation.canvas.expandSidebar')}
              style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
              className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <PanelLeftOpen className="size-4" strokeWidth={1.75} />
            </button>
          ) : null}

          <h1 className="shrink-0 whitespace-nowrap text-[15px] font-medium text-foreground">
            {t('automation.canvas.title')}
          </h1>

          {!unsupportedByOldDaemon ? (
            <div
              data-slot="automation-global-status"
              className="hidden min-w-0 items-center gap-2 text-[12px] text-muted-foreground md:flex"
            >
              <span className="inline-flex shrink-0 items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-1.5 rounded-full',
                    automationEnabled ? 'bg-primary' : 'bg-amber',
                  )}
                />
                <span className={automationEnabled ? 'text-foreground/80' : 'text-amber'}>
                  {automationEnabled
                    ? t('automation.canvas.globalEnabled')
                    : t('automation.canvas.globalPaused')}
                </span>
              </span>
              <span aria-hidden="true" className="text-muted-foreground/45">
                ·
              </span>
              <span className="shrink-0 font-mono text-[11.5px] tabular-nums">
                {t('automation.canvas.activeRuns', {
                  active: activeRunCount,
                  max: maxConcurrentRuns,
                })}
              </span>
              {webhookEnabled ? (
                <>
                  <span aria-hidden="true" className="hidden text-muted-foreground/45 lg:inline">
                    ·
                  </span>
                  <span className="hidden shrink-0 lg:inline">
                    {t('automation.canvas.webhookEnabled')}
                  </span>
                </>
              ) : null}
            </div>
          ) : null}
        </div>

        <div
          className="flex shrink-0 items-center gap-2"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <ContextualDeviceScopePill
            mode="scope"
            compact={isMobileViewport}
            onScopeChange={handleScopeChange}
          />

          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-slot="automation-refresh-btn"
            disabled={loading}
            aria-label={t('automation.canvas.refreshAria')}
            title={t('automation.canvas.refreshAria')}
            onClick={handleRefresh}
            className="size-8 px-0 text-muted-foreground hover:text-foreground"
          >
            <RefreshCw
              className={cn('size-3.5', loading && 'animate-spin')}
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </Button>

          <Button
            type="button"
            variant="default"
            size="sm"
            data-slot="automation-create-btn"
            disabled={unsupportedByOldDaemon}
            onClick={handleOpenCreate}
          >
            <Plus className="size-3.5" strokeWidth={2} aria-hidden="true" />
            <span>{t('automation.canvas.createBtn')}</span>
          </Button>

          <WindowControls size="topbar" withDivider />
        </div>
      </header>

      {/* 随应用启停（非后台服务）温和提示条 */}
      {!unsupportedByOldDaemon && isEphemeralRuntime ? (
        <div
          data-slot="automation-ephemeral-banner"
          className="mx-6 mt-1 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl bg-warning/8 px-3.5 py-2 text-[12px] text-foreground"
        >
          <div className="flex min-w-0 items-center gap-2">
            <AlertCircle
              className="size-3.5 shrink-0 text-warning"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span className="text-muted-foreground">
              {t('automation.canvas.ephemeralLead')}
              <strong className="font-medium text-foreground">
                {t('automation.canvas.ephemeralEmphasis')}
              </strong>
              {t('automation.canvas.ephemeralTail')}
            </span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-[11.5px] text-foreground hover:bg-warning/15"
            onClick={() => openSettingsModal('devices')}
          >
            {t('automation.canvas.switchToDaemon')}
          </Button>
        </div>
      ) : null}

      {/* 主体内容区 */}
      {unsupportedByOldDaemon ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          <section
            data-slot="automation-unsupported-card"
            className="flex max-w-md flex-col items-center justify-center rounded-2xl bg-muted/35 px-6 py-10 text-center"
          >
            <span
              aria-hidden="true"
              className="inline-flex size-11 items-center justify-center rounded-xl bg-secondary text-muted-foreground"
            >
              <ArrowUpCircle className="size-5" strokeWidth={1.75} />
            </span>
            <h2 className="mt-3 text-[15px] font-medium text-foreground">
              {t('automation.canvas.unsupportedTitle')}
            </h2>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted-foreground">
              {t('automation.canvas.unsupportedDesc')}
            </p>
            <div className="mt-4">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => openSettingsModal('devices')}
              >
                {t('automation.canvas.checkDevices')}
              </Button>
            </div>
          </section>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {error ? (
            <div className="mx-6 mt-3 flex shrink-0 items-start gap-2 rounded-xl bg-destructive/10 px-3.5 py-2.5 text-[12px] text-destructive">
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
              <span className="min-w-0 flex-1">{error}</span>
            </div>
          ) : null}

          {/* 完整主工作区：宣纸无框排版，告别双层硬切线与重边框卡片堆叠 */}
          <main
            data-slot="automation-detail-pane"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            {selectedSchedule ? (
              <div
                onScroll={(event) => setScrolledTop(event.currentTarget.scrollTop > 4)}
                className="min-h-0 flex-1 overflow-y-auto px-6 pt-6 pb-10"
              >
                <m.div
                  key={`${selectedSchedule.nodeId}::${selectedSchedule.scheduleId}`}
                  initial={{ opacity: 0.7 }}
                  animate={{ opacity: 1 }}
                  transition={cardTransition}
                  className="mx-auto w-full max-w-[780px] space-y-7"
                >
                  {/* 书页式计划头：直接舒展在宣纸画布上，无硬切横线 */}
                  <header className="space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <h2 className="truncate text-[20px] font-medium tracking-[-0.02em] text-foreground">
                            {selectedSchedule.title || t('automation.canvas.untitledSchedule')}
                          </h2>
                          {isMultiDeviceAll && selectedOwnerDevice ? (
                            <span
                              data-slot="automation-schedule-device-badge"
                              className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11.5px] font-medium text-foreground"
                              style={{
                                backgroundColor: resolveDeviceColorTone(
                                  selectedOwnerDevice.colorToken || DEFAULT_LOCAL_DEVICE_COLOR,
                                ).softBg,
                              }}
                            >
                              <span
                                aria-hidden="true"
                                className="size-1.5 rounded-full"
                                style={{
                                  backgroundColor: resolveDeviceColorTone(
                                    selectedOwnerDevice.colorToken || DEFAULT_LOCAL_DEVICE_COLOR,
                                  ).dotColor,
                                }}
                              />
                              <span className="max-w-[140px] truncate">
                                {selectedOwnerDevice.alias?.trim() ||
                                  selectedOwnerDevice.hostname?.trim() ||
                                  selectedOwnerDevice.deviceId}
                              </span>
                            </span>
                          ) : null}
                          <span
                            className={cn(
                              'inline-flex shrink-0 items-center gap-1.5 text-[12px]',
                              selectedSchedule.enabled
                                ? 'text-emphasis'
                                : 'text-muted-foreground',
                            )}
                          >
                            <span
                              aria-hidden="true"
                              className={cn(
                                'size-1.5 rounded-full',
                                selectedSchedule.enabled
                                  ? 'bg-primary'
                                  : 'bg-muted-foreground/50',
                              )}
                            />
                            <span>
                              {selectedSchedule.enabled
                                ? t('automation.canvas.statusEnabled')
                                : t('automation.canvas.statusPaused')}
                            </span>
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground">
                          <span className="inline-flex items-center gap-1.5 text-foreground/75">
                            <TriggerIcon kind={selectedSchedule.triggerKind} className="size-3.5" />
                            <span>{TRIGGER_KIND_LABEL[selectedSchedule.triggerKind]}</span>
                          </span>
                          <span aria-hidden="true" className="text-muted-foreground/45">
                            ·
                          </span>
                          <span>{summarizeScheduleTrigger(selectedSchedule)}</span>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <div className="mr-1 inline-flex items-center gap-1.5">
                          <SettingsSwitch
                            checked={selectedSchedule.enabled}
                            disabled={mutating}
                            ariaLabel={
                              selectedSchedule.enabled
                                ? t('automation.canvas.pauseScheduleAria')
                                : t('automation.canvas.enableScheduleAria')
                            }
                            dataSlot="automation-toggle-btn"
                            onCheckedChange={() => void handleToggleEnabled(selectedSchedule)}
                          />
                        </div>

                        <Button
                          type="button"
                          variant="default"
                          size="sm"
                          data-slot="automation-run-now-btn"
                          disabled={mutating}
                          onClick={() => void handleRunNow(selectedSchedule)}
                        >
                          <Play className="size-3.5" strokeWidth={1.75} />
                          <span>{t('automation.canvas.runNow')}</span>
                        </Button>

                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          data-slot="automation-edit-btn"
                          disabled={mutating}
                          onClick={() => handleOpenEdit(selectedSchedule)}
                        >
                          <Pencil className="size-3.5" strokeWidth={1.75} />
                          <span>{t('automation.canvas.edit')}</span>
                        </Button>

                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          data-slot="automation-delete-btn"
                          disabled={mutating}
                          aria-label={t('automation.canvas.deleteAria')}
                          title={t('automation.canvas.deleteAria')}
                          onClick={() => setDeleteTarget(selectedSchedule)}
                          className="size-8 px-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        >
                          <Trash2 className="size-3.5" strokeWidth={1.75} />
                        </Button>
                      </div>
                    </div>

                    <SegmentedControl
                      role="tablist"
                      ariaLabel={t('automation.canvas.detailTabsAria')}
                      dataSlot="automation-detail-tabs"
                      value={detailTab}
                      onChange={handleChangeTab}
                      options={detailTabOptions}
                    />
                  </header>

                  {/* 双标签页正文：宣纸无框留白分层 */}
                  {detailTab === 'config' ? (
                    <div className="space-y-7">
                      {/* 1. 任务指令作为内容主角置于首位：素笺单层无框柔底 */}
                      <section className="space-y-2">
                        <h3 className="text-[12px] font-medium text-muted-foreground">
                          {t('automation.canvas.instructionSection')}
                        </h3>
                        <pre className="whitespace-pre-wrap break-words rounded-xl bg-muted/35 px-4 py-3.5 font-sans text-[13.5px] leading-[1.7] text-foreground select-text">
                          {selectedSchedule.instructionText || t('automation.canvas.instructionEmpty')}
                        </pre>
                      </section>

                      {/* 2. 触发配置：纯净无边框双列键值流 */}
                      <section className="space-y-3">
                        <h3 className="text-[12px] font-medium text-muted-foreground">
                          {t('automation.canvas.triggerSection')}
                        </h3>
                        <div className="grid grid-cols-1 gap-x-8 gap-y-4 text-[13px] sm:grid-cols-2">
                          <div className="space-y-1">
                            <div className="text-[11.5px] text-muted-foreground">
                              {t('automation.canvas.triggerKindLabel')}
                            </div>
                            <div className="text-foreground">
                              {TRIGGER_KIND_LABEL[selectedSchedule.triggerKind]}
                            </div>
                          </div>

                          {selectedSchedule.triggerKind === 'time' ? (
                            <>
                              <div className="space-y-1">
                                <div className="text-[11.5px] text-muted-foreground">
                                  {t('automation.canvas.timezoneLabel')}
                                </div>
                                <div className="text-foreground">
                                  {selectedSchedule.timeRule?.timezone ||
                                    t('automation.canvas.timezoneDefault')}
                                </div>
                              </div>
                              <div className="space-y-1.5 sm:col-span-2">
                                <div className="text-[11.5px] text-muted-foreground">
                                  {t('automation.canvas.upcomingLabel')}
                                </div>
                                {selectedSchedule.upcomingUnixMs.length > 0 ? (
                                  <div className="flex flex-wrap gap-2">
                                    {selectedSchedule.upcomingUnixMs.slice(0, 3).map((ts, idx) => (
                                      <span
                                        key={`${ts}-${idx}`}
                                        className="rounded-md bg-muted/55 px-2.5 py-1 font-mono text-[12px] tabular-nums text-foreground select-text"
                                      >
                                        {formatAutomationTimestamp(
                                          ts,
                                          selectedSchedule.timeRule?.timezone || undefined,
                                        )}
                                      </span>
                                    ))}
                                  </div>
                                ) : (
                                  <div className="text-[12.5px] text-muted-foreground">
                                    {selectedSchedule.enabled
                                      ? t('automation.canvas.noUpcoming')
                                      : t('automation.canvas.schedulePausedHint')}
                                  </div>
                                )}
                              </div>
                            </>
                          ) : null}

                          {selectedSchedule.triggerKind === 'git' ? (
                            <>
                              <div className="space-y-1">
                                <div className="text-[11.5px] text-muted-foreground">
                                  {t('automation.canvas.repoLabel')}
                                </div>
                                <div className="text-foreground select-text">
                                  {resolvedRepoLabel || t('automation.canvas.unspecified')}
                                </div>
                              </div>
                              <div className="space-y-1">
                                <div className="text-[11.5px] text-muted-foreground">
                                  {t('automation.canvas.branchLabel')}
                                </div>
                                <div className="font-mono text-foreground select-text">
                                  {selectedSchedule.gitTrigger?.branch ||
                                    t('automation.canvas.unspecified')}
                                </div>
                              </div>
                            </>
                          ) : null}

                          {selectedSchedule.triggerKind === 'webhook' ? (
                            <div className="space-y-2.5 sm:col-span-2">
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/35 px-3.5 py-2.5">
                                <div className="min-w-0">
                                  <div className="text-[11.5px] text-muted-foreground">
                                    {t('automation.canvas.endpointPathLabel')}
                                    {selectedWebhookListenAddr
                                      ? t('automation.canvas.listenAddrSuffix', {
                                          addr: selectedWebhookListenAddr,
                                        })
                                      : ''}
                                  </div>
                                  <code className="mt-0.5 block break-all font-mono text-[12px] text-foreground select-text">
                                    {selectedSchedule.webhookTrigger?.endpointPath ||
                                      t('automation.canvas.notGenerated')}
                                  </code>
                                </div>
                                {selectedSchedule.webhookTrigger?.endpointPath ? (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() =>
                                      void handleCopyEndpoint(
                                        selectedSchedule.webhookTrigger?.endpointPath ?? '',
                                      )
                                    }
                                  >
                                    {copiedEndpoint ? (
                                      <Check className="size-3.5 text-emphasis" strokeWidth={2} />
                                    ) : (
                                      <Copy className="size-3.5" strokeWidth={1.75} />
                                    )}
                                    <span>
                                      {copiedEndpoint
                                        ? t('automation.canvas.copied')
                                        : t('automation.canvas.copyPath')}
                                    </span>
                                  </Button>
                                ) : null}
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/35 px-3.5 py-2.5">
                                <div>
                                  <div className="text-[11.5px] text-muted-foreground">
                                    {t('automation.canvas.secretStatusLabel')}
                                  </div>
                                  <div className="mt-0.5 text-[12.5px] text-foreground">
                                    {selectedSchedule.webhookTrigger?.secretConfigured
                                      ? t('automation.canvas.secretConfigured', {
                                          hint: selectedSchedule.webhookTrigger.secretHint,
                                        })
                                      : t('automation.canvas.secretUnconfigured')}
                                  </div>
                                </div>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  data-slot="automation-rotate-secret-btn"
                                  disabled={mutating}
                                  onClick={() => void handleRotateSecret(selectedSchedule)}
                                >
                                  <KeyRound className="size-3.5" strokeWidth={1.75} />
                                  <span>{t('automation.canvas.rotateSecret')}</span>
                                </Button>
                              </div>
                            </div>
                          ) : null}
                        </div>
                      </section>

                      {/* 3. 对话与执行配置：纯净无边框双列键值流 */}
                      <section className="space-y-3">
                        <h3 className="text-[12px] font-medium text-muted-foreground">
                          {t('automation.canvas.executionSection')}
                        </h3>
                        <div className="grid grid-cols-1 gap-x-8 gap-y-4 text-[13px] sm:grid-cols-2">
                          <div className="space-y-1">
                            <div className="text-[11.5px] text-muted-foreground">
                              {t('automation.canvas.sessionModeLabel')}
                            </div>
                            <div className="text-foreground">
                              {selectedSchedule.sessionMode === 'existing_session'
                                ? t('automation.canvas.sessionModeExisting')
                                : t('automation.canvas.sessionModeNew')}
                            </div>
                          </div>

                          {selectedSchedule.sessionMode === 'existing_session' ? (
                            <div className="space-y-1">
                              <div className="text-[11.5px] text-muted-foreground">
                                {t('automation.canvas.targetSessionLabel')}
                              </div>
                              <div className="flex items-center gap-2">
                                <span className="truncate text-foreground">
                                  {resolvedSessionTitle || t('automation.canvas.unspecified')}
                                </span>
                                {selectedSchedule.targetSessionId ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleOpenSession(selectedSchedule.targetSessionId)
                                    }
                                    className="shrink-0 text-[12px] text-emphasis hover:underline cursor-pointer"
                                  >
                                    {t('automation.canvas.goToSession')}
                                  </button>
                                ) : null}
                              </div>
                            </div>
                          ) : null}

                          <div className="space-y-1">
                            <div className="text-[11.5px] text-muted-foreground">
                              {t('automation.canvas.workspaceLabel')}
                            </div>
                            <div
                              title={selectedSchedule.workspaceRoot || undefined}
                              className="truncate text-foreground select-text"
                            >
                              {selectedSchedule.workspaceRoot ||
                                t('automation.canvas.defaultEngine')}
                            </div>
                          </div>

                          <div className="space-y-1">
                            <div className="text-[11.5px] text-muted-foreground">
                              {t('automation.canvas.engineAndModelLabel')}
                            </div>
                            <div className="text-foreground">
                              {resolvedEngineLabel}
                              {selectedSchedule.modelId ? ` · ${selectedSchedule.modelId}` : ''}
                            </div>
                          </div>

                          <div className="space-y-1">
                            <div className="text-[11.5px] text-muted-foreground">
                              {t('automation.canvas.retriesLabel')}
                            </div>
                            <div className="text-foreground">
                              {selectedSchedule.maxRetries > 0
                                ? t('automation.canvas.retriesCount', {
                                    count: selectedSchedule.maxRetries,
                                  })
                                : t('automation.canvas.retriesNone')}
                            </div>
                          </div>

                          <div className="space-y-1">
                            <div className="text-[11.5px] text-muted-foreground">
                              {t('automation.canvas.updatedAtLabel')}
                            </div>
                            <div className="font-mono text-[12.5px] tabular-nums text-foreground">
                              {formatAutomationTimestamp(selectedSchedule.updatedUnixMs)}
                            </div>
                          </div>
                        </div>
                      </section>
                    </div>
                  ) : (
                    <AutomationRunHistoryList
                      runs={selectedRuns}
                      loading={isSelectedRunsLoading}
                      hasMore={Boolean(selectedNextCursor)}
                      runDetailById={selectedRunDetails}
                      runDetailLoadingId={runDetailLoadingId}
                      onLoadDetail={(runId) => void loadRunDetail(runId, selectedSchedule.nodeId)}
                      onLoadMore={() =>
                        void loadRuns(selectedSchedule.scheduleId, {
                          cursor: selectedNextCursor,
                          append: true,
                          nodeId: selectedSchedule.nodeId,
                        })
                      }
                      onOpenSession={handleOpenSession}
                    />
                  )}
                </m.div>
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center p-8 text-center">
                <CalendarClock
                  className="size-10 text-muted-foreground/50"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <h2 className="mt-3 text-[15px] font-medium text-foreground">
                  {isMultiDeviceAll
                    ? t('automation.allDevicesEmpty')
                    : t('automation.canvas.emptyTitle')}
                </h2>
                <p className="mt-1 max-w-sm text-[12.5px] leading-relaxed text-muted-foreground">
                  {t('automation.canvas.emptyDesc')}
                </p>
                <div className="mt-4">
                  <Button type="button" variant="default" size="sm" onClick={handleOpenCreate}>
                    <Plus className="size-3.5" strokeWidth={2} />
                    <span>{t('automation.canvas.createBtn')}</span>
                  </Button>
                </div>
              </div>
            )}
          </main>
        </div>
      )}

      {/* 新建 / 编辑弹窗（无 header/footer 一体式单表面） */}
      <AutomationFormModal
        open={formOpen}
        editingSchedule={editingSchedule}
        editingNodeId={editingSchedule?.nodeId ?? null}
        defaultTargetNodeId={isAllScope ? preferredTargetNodeId : effectiveScope}
        onClose={handleCloseForm}
        onSaved={handleFormSaved}
      />

      {/* 一次性外部回调明文密钥弹窗 */}
      <WebhookSecretModal
        open={secretModal.open}
        scheduleTitle={secretModal.scheduleTitle}
        webhookSecret={secretModal.webhookSecret}
        endpointPath={secretModal.endpointPath}
        isRotation={secretModal.isRotation}
        onClose={() =>
          setSecretModal({
            open: false,
            scheduleTitle: '',
            webhookSecret: '',
            endpointPath: '',
            isRotation: false,
          })
        }
      />

      {/* 删除确认弹窗（无 header/footer 一体式单表面） */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(next) => !next && setDeleteTarget(null)}>
        <DialogContent className="max-w-sm gap-4 p-6 select-none">
          <div className="space-y-1.5 pr-6">
            <DialogTitle className="text-[15.5px] font-medium">
              {t('automation.canvas.deleteDialogTitle')}
            </DialogTitle>
            <DialogDescription className="text-[12.5px] leading-relaxed text-muted-foreground">
              {t('automation.canvas.deleteDialogDesc', {
                title: deleteTarget?.title || t('automation.canvas.untitledSchedule'),
              })}
            </DialogDescription>
          </div>
          <div className="flex items-center justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" size="sm" onClick={() => setDeleteTarget(null)}>
              {t('automation.canvas.cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={mutating}
              onClick={() => void handleConfirmDelete()}
            >
              {t('automation.canvas.confirmDelete')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};
AutomationCanvas.displayName = 'AutomationCanvas';
