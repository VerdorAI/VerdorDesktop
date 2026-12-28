/**
 * `[Renderer]` 自动化计划新建与编辑模态弹窗（`design/0065`、`spec/0007`、`spec/0008`）。
 *
 * @remarks
 * - 基于 `@/components/ui/dialog`（`@base-ui/react/dialog`）与 {@link AutomationSelect}，零原生 `<select>`；
 * - 定时触发模式下实时调用服务端 `previewAutomationSchedule` 展示未来 3 次真实运行时间与时区偏移，绝不在前端自行计算定时规则；
 * - 严格保持语义 Token、无工程黑话与 `select-text` 编辑域白名单。
 */

import * as React from 'react';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  GitBranch,
  Loader2,
  Play,
  Webhook,
  X,
} from 'lucide-react';
import type {
  AutomationScheduleDto,
  AutomationScheduleInputDto,
  AutomationSessionModeDto,
  AutomationTimeRuleDto,
  AutomationTimeRuleKindDto,
  AutomationTriggerKindDto,
  GetConfigSummaryResponse__Output,
  PreviewAutomationScheduleResultDto,
} from '@shared/types/index';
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
import { getVerdorClient } from '@/platform/runtime';
import { useAutomationStore } from '@/stores/automation.store';
import {
  resolvePreferredTargetNodeId,
  useConnectionStore,
} from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import {
  COMMON_TIMEZONES,
  formatAutomationTimestamp,
  formatLocalDateTimeInput,
  parseLocalDateTimeInput,
  resolveLocalTimezone,
} from './automationHelpers';
import { AutomationSelect, type AutomationSelectOption } from './AutomationSelect';

// ==============================
// 导出属性契约与表单弹窗组件
// ==============================

/** {@link AutomationFormModal} 组件输入属性。 */
export interface AutomationFormModalProps {
  /** 弹窗是否打开。 */
  readonly open: boolean;
  /** 当前编辑的自动化计划；为 `null` 时处于新建模式。 */
  readonly editingSchedule: AutomationScheduleDto | null;
  /** 编辑模式下计划归属的设备 ID（只读锁定，确保编辑发往原属节点）。 */
  readonly editingNodeId?: string | null;
  /** 新建模式下默认预选的执行设备 ID。 */
  readonly defaultTargetNodeId?: string | null;
  /** 关闭弹窗回调。 */
  readonly onClose: () => void;
  /** 保存成功后的回调，外部回调计划首次创建时附带一次性 `webhookSecret`。 */
  readonly onSaved: (result: {
    readonly schedule: AutomationScheduleDto;
    readonly nodeId?: string;
    readonly webhookSecret?: string;
  }) => void;
}

// ==============================
// 私有时间间隔换算辅助
// ==============================

type IntervalUnit = 'minutes' | 'hours' | 'days';

function decomposeEverySeconds(seconds: number): { value: number; unit: IntervalUnit } {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return { value: 1, unit: 'hours' };
  }
  if (seconds % 86400 === 0) return { value: seconds / 86400, unit: 'days' };
  if (seconds % 3600 === 0) return { value: seconds / 3600, unit: 'hours' };
  return { value: Math.max(1, Math.round(seconds / 60)), unit: 'minutes' };
}

function composeEverySeconds(value: number, unit: IntervalUnit): number {
  const safe = Math.max(1, Math.round(Number.isFinite(value) ? value : 1));
  if (unit === 'days') return safe * 86400;
  if (unit === 'hours') return safe * 3600;
  return safe * 60;
}

/**
 * `[Renderer]` 自动化计划新建与编辑弹窗。
 */
export const AutomationFormModal: React.FC<AutomationFormModalProps> = ({
  open,
  editingSchedule,
  editingNodeId,
  defaultTargetNodeId,
  onClose,
  onSaved,
}) => {
  const { t, locale } = useAppTranslation('market');
  const createAutomation = useAutomationStore((s) => s.createAutomation);
  const updateAutomation = useAutomationStore((s) => s.updateAutomation);
  const previewSchedule = useAutomationStore((s) => s.previewSchedule);

  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const localDeviceId = useConnectionStore((s) => s.localDeviceId);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const connection = useConnectionStore((s) => s.connection);
  const nodes = useConnectionStore((s) => s.nodes);
  const topHarnesses = useConnectionStore((s) => s.connection.harnesses);
  const topConfigSummary = useConnectionStore((s) => s.configSummary);
  const configSummaryByNode = useConnectionStore((s) => s.configSummaryByNode);

  const projectByNode = useProjectStore((s) => s.byNode);
  const topRegisteredRepos = useProjectStore((s) => s.registeredRepos);
  const loadProjectForNode = useProjectStore((s) => s.loadForNode);
  const sessionsByNode = useSessionStore((s) => s.sessionsByNode);
  const topSessions = useSessionStore((s) => s.sessions);

  const connectedDevices = React.useMemo(
    () => devices.filter((d) => d.status === 'connected'),
    [devices],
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

  const [targetNodeId, setTargetNodeId] = React.useState<string>('');
  const [fetchedConfigByNode, setFetchedConfigByNode] = React.useState<
    Readonly<Record<string, GetConfigSummaryResponse__Output>>
  >({});

  const effectiveTargetNodeId = React.useMemo(() => {
    if (editingSchedule) {
      return (
        editingNodeId?.trim() ||
        preferredTargetNodeId ||
        activeNodeId ||
        ''
      );
    }
    const clean = targetNodeId.trim();
    if (clean && clean !== 'all') return clean;
    const cleanDefault = defaultTargetNodeId?.trim();
    if (cleanDefault && cleanDefault !== 'all') return cleanDefault;
    return preferredTargetNodeId || connectedDevices[0]?.deviceId || activeNodeId || '';
  }, [
    activeNodeId,
    connectedDevices,
    defaultTargetNodeId,
    editingNodeId,
    editingSchedule,
    preferredTargetNodeId,
    targetNodeId,
  ]);

  const targetDevice = effectiveTargetNodeId ? devicesById[effectiveTargetNodeId] : undefined;
  const harnesses = targetDevice ? targetDevice.harnesses : topHarnesses;
  const configSummary =
    (effectiveTargetNodeId
      ? configSummaryByNode[effectiveTargetNodeId] ?? fetchedConfigByNode[effectiveTargetNodeId]
      : null) ?? topConfigSummary;
  const registeredRepos =
    (effectiveTargetNodeId && projectByNode[effectiveTargetNodeId]?.registeredRepos) ||
    topRegisteredRepos;
  const sessions =
    (effectiveTargetNodeId && sessionsByNode[effectiveTargetNodeId]) || topSessions;

  const defaultTimezone = React.useMemo(() => resolveLocalTimezone(), []);

  const [title, setTitle] = React.useState('');
  const [instructionText, setInstructionText] = React.useState('');
  const [enabled, setEnabled] = React.useState(true);
  const [triggerKind, setTriggerKind] = React.useState<AutomationTriggerKindDto>('time');

  // 定时规则表单态
  const [timeRuleKind, setTimeRuleKind] = React.useState<AutomationTimeRuleKindDto>('every');
  const [atInput, setAtInput] = React.useState(() => formatLocalDateTimeInput(0));
  const [everyValue, setEveryValue] = React.useState<string>('1');
  const [everyUnit, setEveryUnit] = React.useState<IntervalUnit>('hours');
  const [cronText, setCronText] = React.useState('0 9 * * 1-5');
  const [timezone, setTimezone] = React.useState(defaultTimezone);

  // 分支更新表单态
  const [gitRepoId, setGitRepoId] = React.useState('');
  const [gitBranch, setGitBranch] = React.useState('main');

  // 会话与路由表单态
  const [sessionMode, setSessionMode] = React.useState<AutomationSessionModeDto>('new_session');
  const [targetSessionId, setTargetSessionId] = React.useState('');
  const [workspaceRoot, setWorkspaceRoot] = React.useState('');
  const [harnessKind, setHarnessKind] = React.useState('');
  const [providerId, setProviderId] = React.useState('');
  const [modelSelection, setModelSelection] = React.useState('');
  const [maxRetries, setMaxRetries] = React.useState('1');

  // 实时预览与提交态
  const [preview, setPreview] = React.useState<PreviewAutomationScheduleResultDto | null>(null);
  const [previewLoading, setPreviewLoading] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  // 打开弹窗时初始化表单（含默认执行设备）
  const prevOpenRef = React.useRef(false);
  React.useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (!open || !justOpened) return;

    setFormError(null);
    setPreview(null);
    if (editingSchedule) {
      const ownerNode =
        editingNodeId?.trim() || preferredTargetNodeId || activeNodeId || '';
      setTargetNodeId(ownerNode);
      setTitle(editingSchedule.title);
      setInstructionText(editingSchedule.instructionText);
      setEnabled(editingSchedule.enabled);
      setTriggerKind(editingSchedule.triggerKind);

      const rule = editingSchedule.timeRule;
      setTimeRuleKind(rule?.kind ?? 'every');
      setAtInput(formatLocalDateTimeInput(rule?.atUnixMs ?? 0));
      const decomposed = decomposeEverySeconds(rule?.everySeconds ?? 3600);
      setEveryValue(String(decomposed.value));
      setEveryUnit(decomposed.unit);
      setCronText(rule?.cronExpr || '0 9 * * 1-5');
      setTimezone(rule?.timezone || defaultTimezone);

      setGitRepoId(editingSchedule.gitTrigger?.repoId ?? '');
      setGitBranch(editingSchedule.gitTrigger?.branch || 'main');

      setSessionMode(editingSchedule.sessionMode);
      setTargetSessionId(editingSchedule.targetSessionId);
      setWorkspaceRoot(editingSchedule.workspaceRoot);
      setHarnessKind(editingSchedule.harnessKind);
      setProviderId(editingSchedule.providerId);
      setModelSelection(
        editingSchedule.modelProvider && editingSchedule.modelId
          ? `${editingSchedule.modelProvider}::${editingSchedule.modelId}`
          : editingSchedule.modelId || '',
      );
      setMaxRetries(String(Math.max(0, Math.min(5, editingSchedule.maxRetries))));
    } else {
      const initialNode =
        (defaultTargetNodeId?.trim() && defaultTargetNodeId !== 'all'
          ? defaultTargetNodeId.trim()
          : '') ||
        preferredTargetNodeId ||
        connectedDevices[0]?.deviceId ||
        activeNodeId ||
        '';
      setTargetNodeId(initialNode);
      const initialRepos =
        (initialNode && projectByNode[initialNode]?.registeredRepos) || topRegisteredRepos;
      const initialSessions = (initialNode && sessionsByNode[initialNode]) || topSessions;
      setTitle('');
      setInstructionText('');
      setEnabled(true);
      setTriggerKind('time');
      setTimeRuleKind('every');
      setAtInput(formatLocalDateTimeInput(0));
      setEveryValue('1');
      setEveryUnit('hours');
      setCronText('0 9 * * 1-5');
      setTimezone(defaultTimezone);
      setGitRepoId(initialRepos[0]?.repoId ?? '');
      setGitBranch('main');
      setSessionMode('new_session');
      setTargetSessionId(initialSessions[0]?.sessionId ?? '');
      setWorkspaceRoot(initialRepos[0]?.originRootPath ?? '');
      setHarnessKind('');
      setProviderId('');
      setModelSelection('');
      setMaxRetries('1');
    }
  }, [
    activeNodeId,
    connectedDevices,
    defaultTargetNodeId,
    defaultTimezone,
    editingNodeId,
    editingSchedule,
    open,
    preferredTargetNodeId,
    projectByNode,
    sessionsByNode,
    topRegisteredRepos,
    topSessions,
  ]);

  // 动态按所选执行设备加载该设备的项目库与模型目录，确保新建跨机计划时选项精准匹配目标节点
  React.useEffect(() => {
    if (!open || !effectiveTargetNodeId || effectiveTargetNodeId === 'all') return;
    if (!projectByNode[effectiveTargetNodeId]?.loaded) {
      void loadProjectForNode(effectiveTargetNodeId).catch(() => {});
    }
    if (
      configSummaryByNode[effectiveTargetNodeId] ||
      fetchedConfigByNode[effectiveTargetNodeId]
    ) {
      return;
    }
    const baseClient = getVerdorClient();
    const scopedClient =
      typeof baseClient.forNode === 'function'
        ? baseClient.forNode(effectiveTargetNodeId)
        : baseClient;
    if (typeof scopedClient.getConfigSummary !== 'function') return;

    let cancelled = false;
    void scopedClient
      .getConfigSummary()
      .then((summary) => {
        if (cancelled) return;
        setFetchedConfigByNode((prev) => ({ ...prev, [effectiveTargetNodeId]: summary }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    configSummaryByNode,
    effectiveTargetNodeId,
    fetchedConfigByNode,
    loadProjectForNode,
    open,
    projectByNode,
  ]);

  const handleSelectTargetNode = React.useCallback(
    (nextNodeId: string) => {
      const clean = nextNodeId.trim();
      if (!clean || clean === targetNodeId) return;
      setTargetNodeId(clean);
      const nextRepos = projectByNode[clean]?.registeredRepos ?? [];
      const nextSessions = sessionsByNode[clean] ?? [];
      setGitRepoId(nextRepos[0]?.repoId ?? '');
      setWorkspaceRoot(nextRepos[0]?.originRootPath ?? '');
      setTargetSessionId(nextSessions[0]?.sessionId ?? '');
      setHarnessKind('');
      setProviderId('');
      setModelSelection('');
    },
    [projectByNode, sessionsByNode, targetNodeId],
  );

  const deviceOptions = React.useMemo<readonly AutomationSelectOption[]>(() => {
    return connectedDevices.map((dev) => ({
      value: dev.deviceId,
      label: dev.alias?.trim() || dev.hostname?.trim() || dev.deviceId,
      description: dev.hostname && dev.alias && dev.hostname !== dev.alias ? dev.hostname : undefined,
      dotColor: resolveDeviceColorTone(dev.colorToken || DEFAULT_LOCAL_DEVICE_COLOR).dotColor,
    }));
  }, [connectedDevices]);

  const currentTimeRule = React.useMemo<AutomationTimeRuleDto>(() => {
    return {
      kind: timeRuleKind,
      atUnixMs: timeRuleKind === 'at' ? parseLocalDateTimeInput(atInput) : 0,
      everySeconds:
        timeRuleKind === 'every' ? composeEverySeconds(Number(everyValue), everyUnit) : 0,
      cronExpr: timeRuleKind === 'cron' ? cronText.trim() : '',
      timezone: timezone.trim() || defaultTimezone,
    };
  }, [atInput, cronText, defaultTimezone, everyUnit, everyValue, timeRuleKind, timezone]);

  // 实时防抖调用服务端预览未来 3 次真实运行时间
  React.useEffect(() => {
    if (!open || triggerKind !== 'time') {
      setPreview(null);
      setPreviewLoading(false);
      return;
    }

    let cancelled = false;
    setPreviewLoading(true);
    const timer = window.setTimeout(() => {
      void previewSchedule(
        { timeRule: currentTimeRule, count: 3 },
        effectiveTargetNodeId || undefined,
      )
        .then((res) => {
          if (cancelled) return;
          setPreview(res);
          setPreviewLoading(false);
        })
        .catch((err) => {
          if (cancelled) return;
          setPreview({
            valid: false,
            errorMessage: err instanceof Error ? err.message : t('automation.form.previewError'),
            upcomingUnixMs: [],
            timezoneOffsets: [],
          });
          setPreviewLoading(false);
        });
    }, 260);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [currentTimeRule, effectiveTargetNodeId, open, previewSchedule, t, triggerKind]);

  const triggerOptions = React.useMemo<
    ReadonlyArray<{ readonly value: AutomationTriggerKindDto; readonly label: React.ReactNode }>
  >(
    () => [
      {
        value: 'time',
        label: (
          <span className="inline-flex items-center gap-1">
            <CalendarClock className="size-3.5" strokeWidth={1.75} />
            {t('automation.form.triggerTime')}
          </span>
        ),
      },
      {
        value: 'manual',
        label: (
          <span className="inline-flex items-center gap-1">
            <Play className="size-3.5" strokeWidth={1.75} />
            {t('automation.form.triggerManual')}
          </span>
        ),
      },
      {
        value: 'git',
        label: (
          <span className="inline-flex items-center gap-1">
            <GitBranch className="size-3.5" strokeWidth={1.75} />
            {t('automation.form.triggerGit')}
          </span>
        ),
      },
      {
        value: 'webhook',
        label: (
          <span className="inline-flex items-center gap-1">
            <Webhook className="size-3.5" strokeWidth={1.75} />
            {t('automation.form.triggerWebhook')}
          </span>
        ),
      },
    ],
    [t],
  );

  const timeRuleOptions = React.useMemo<
    ReadonlyArray<{ readonly value: AutomationTimeRuleKindDto; readonly label: string }>
  >(
    () => [
      { value: 'at', label: t('automation.form.timeRuleAt') },
      { value: 'every', label: t('automation.form.timeRuleEvery') },
      { value: 'cron', label: t('automation.form.timeRuleCron') },
    ],
    [t],
  );

  const sessionModeOptions = React.useMemo<
    ReadonlyArray<{ readonly value: AutomationSessionModeDto; readonly label: string }>
  >(
    () => [
      { value: 'new_session', label: t('automation.form.sessionModeNew') },
      { value: 'existing_session', label: t('automation.form.sessionModeExisting') },
    ],
    [t],
  );

  const intervalUnitOptions = React.useMemo<readonly AutomationSelectOption[]>(
    () => [
      { value: 'minutes', label: t('automation.form.unitMinutes') },
      { value: 'hours', label: t('automation.form.unitHours') },
      { value: 'days', label: t('automation.form.unitDays') },
    ],
    [t],
  );

  const retryOptions = React.useMemo<readonly AutomationSelectOption[]>(
    () => [
      { value: '0', label: t('automation.form.retryNone') },
      { value: '1', label: t('automation.form.retryMax', { count: 1 }) },
      { value: '2', label: t('automation.form.retryMax', { count: 2 }) },
      { value: '3', label: t('automation.form.retryMax', { count: 3 }) },
      { value: '4', label: t('automation.form.retryMax', { count: 4 }) },
      { value: '5', label: t('automation.form.retryMax', { count: 5 }) },
    ],
    [t],
  );

  // 构造下拉选项
  const timezoneOptions = React.useMemo<readonly AutomationSelectOption[]>(() => {
    const map = new Map<string, AutomationSelectOption>();
    map.set(defaultTimezone, {
      value: defaultTimezone,
      label: t('automation.form.localTimezone', { tz: defaultTimezone }),
    });
    for (const tz of COMMON_TIMEZONES) {
      if (!map.has(tz.value)) {
        map.set(tz.value, { value: tz.value, label: tz.label });
      }
    }
    if (timezone && !map.has(timezone)) {
      map.set(timezone, { value: timezone, label: timezone });
    }
    return Array.from(map.values());
  }, [defaultTimezone, locale, t, timezone]);

  const repoOptions = React.useMemo<readonly AutomationSelectOption[]>(() => {
    const list: AutomationSelectOption[] = registeredRepos.map((repo) => ({
      value: repo.repoId,
      label: repo.displayName || repo.originRootPath,
      description: repo.originRootPath,
    }));
    if (gitRepoId && !list.some((item) => item.value === gitRepoId)) {
      list.unshift({ value: gitRepoId, label: gitRepoId });
    }
    return list;
  }, [gitRepoId, registeredRepos]);

  const workspaceOptions = React.useMemo<readonly AutomationSelectOption[]>(() => {
    const list: AutomationSelectOption[] = [
      { value: '', label: t('automation.form.workspaceDefault') },
      ...registeredRepos.map((repo) => ({
        value: repo.originRootPath,
        label: repo.displayName || repo.originRootPath,
        description: repo.originRootPath,
      })),
    ];
    if (workspaceRoot && !list.some((item) => item.value === workspaceRoot)) {
      list.push({ value: workspaceRoot, label: workspaceRoot });
    }
    return list;
  }, [registeredRepos, t, workspaceRoot]);

  const sessionOptions = React.useMemo<readonly AutomationSelectOption[]>(() => {
    const list: AutomationSelectOption[] = sessions.map((sess) => ({
      value: sess.sessionId,
      label: sess.title || t('automation.form.untitledSession'),
      description: sess.workspaceRoot || undefined,
    }));
    if (targetSessionId && !list.some((item) => item.value === targetSessionId)) {
      list.unshift({
        value: targetSessionId,
        label: t('automation.form.selectedSessionFallback', { id: targetSessionId.slice(0, 8) }),
      });
    }
    return list;
  }, [sessions, t, targetSessionId]);

  const engineOptions = React.useMemo<readonly AutomationSelectOption[]>(() => {
    const list: AutomationSelectOption[] = [{ value: '', label: t('automation.form.engineDefault') }];
    for (const h of harnesses) {
      if (!h.available) continue;
      const val = `${h.kind}::${h.id || ''}`;
      list.push({
        value: val,
        label: h.displayName || h.id || h.kind,
      });
    }
    return list;
  }, [harnesses, t]);

  const selectedEngineValue = React.useMemo(() => {
    if (!harnessKind && !providerId) return '';
    const exact = engineOptions.find((opt) => opt.value === `${harnessKind}::${providerId}`);
    if (exact) return exact.value;
    const byKind = engineOptions.find((opt) => opt.value.startsWith(`${harnessKind}::`));
    return byKind?.value ?? '';
  }, [engineOptions, harnessKind, providerId]);

  const modelOptions = React.useMemo<readonly AutomationSelectOption[]>(() => {
    const list: AutomationSelectOption[] = [{ value: '', label: t('automation.form.modelDefault') }];
    for (const provider of configSummary?.providers ?? []) {
      const providerLabel = provider.displayName || provider.providerId;
      for (const model of provider.models ?? []) {
        list.push({
          value: `${provider.providerId}::${model.id}`,
          label: `${model.name || model.id}`,
          description: providerLabel,
        });
      }
    }
    if (modelSelection && !list.some((item) => item.value === modelSelection)) {
      list.push({ value: modelSelection, label: modelSelection.replace('::', ' / ') });
    }
    return list;
  }, [configSummary?.providers, modelSelection, t]);

  const handleEngineChange = React.useCallback((nextVal: string) => {
    if (!nextVal) {
      setHarnessKind('');
      setProviderId('');
      return;
    }
    const [kind, pid = ''] = nextVal.split('::');
    setHarnessKind(kind ?? '');
    setProviderId(pid);
  }, []);

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      const trimmedTitle = title.trim();
      const trimmedInstruction = instructionText.trim();
      if (!trimmedTitle) {
        setFormError(t('automation.form.errTitleRequired'));
        return;
      }
      if (!trimmedInstruction) {
        setFormError(t('automation.form.errInstructionRequired'));
        return;
      }
      if (triggerKind === 'time') {
        if (timeRuleKind === 'at' && currentTimeRule.atUnixMs <= 0) {
          setFormError(t('automation.form.errAtInvalid'));
          return;
        }
        if (timeRuleKind === 'cron' && !currentTimeRule.cronExpr) {
          setFormError(t('automation.form.errCronRequired'));
          return;
        }
        if (preview && !preview.valid) {
          setFormError(preview.errorMessage || t('automation.form.errPreviewInvalid'));
          return;
        }
      }
      if (triggerKind === 'git' && (!gitRepoId.trim() || !gitBranch.trim())) {
        setFormError(t('automation.form.errGitRequired'));
        return;
      }
      if (sessionMode === 'existing_session' && !targetSessionId.trim()) {
        setFormError(t('automation.form.errSessionRequired'));
        return;
      }

      const [modelProvider, modelId] = modelSelection.includes('::')
        ? modelSelection.split('::')
        : ['', modelSelection];

      const input: AutomationScheduleInputDto = {
        title: trimmedTitle,
        enabled,
        triggerKind,
        ...(triggerKind === 'time' ? { timeRule: currentTimeRule } : {}),
        ...(triggerKind === 'git'
          ? {
              gitTrigger: {
                repoId: gitRepoId.trim(),
                branch: gitBranch.trim(),
              },
            }
          : {}),
        sessionMode,
        targetSessionId: sessionMode === 'existing_session' ? targetSessionId.trim() : '',
        workspaceRoot: workspaceRoot.trim(),
        harnessKind: harnessKind.trim(),
        providerId: providerId.trim(),
        modelProvider: (modelProvider ?? '').trim(),
        modelId: (modelId ?? '').trim(),
        instructionText: trimmedInstruction,
        maxRetries: Math.max(0, Math.min(5, Number(maxRetries) || 0)),
        busyPolicy: sessionMode === 'existing_session' ? 'skip_if_busy' : '',
      };

      setSubmitting(true);
      setFormError(null);
      try {
        if (editingSchedule) {
          const updated = await updateAutomation(
            {
              scheduleId: editingSchedule.scheduleId,
              expectedRevision: editingSchedule.revision,
              input,
            },
            effectiveTargetNodeId || undefined,
          );
          onSaved({ schedule: updated, nodeId: effectiveTargetNodeId || undefined });
        } else {
          const created = await createAutomation(input, effectiveTargetNodeId || undefined);
          onSaved({
            schedule: created.schedule,
            nodeId: effectiveTargetNodeId || undefined,
            webhookSecret: created.webhookSecret,
          });
        }
      } catch (err) {
        setFormError(err instanceof Error ? err.message : t('automation.form.errSaveFailed'));
      } finally {
        setSubmitting(false);
      }
    },
    [
      createAutomation,
      currentTimeRule,
      editingSchedule,
      effectiveTargetNodeId,
      enabled,
      gitBranch,
      gitRepoId,
      harnessKind,
      instructionText,
      maxRetries,
      modelSelection,
      onSaved,
      preview,
      providerId,
      sessionMode,
      t,
      targetSessionId,
      timeRuleKind,
      title,
      triggerKind,
      updateAutomation,
      workspaceRoot,
    ],
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !submitting && onClose()}>
      <DialogContent
        showCloseButton={false}
        data-slot="automation-form-modal"
        className="max-h-[90vh] max-w-[600px] overflow-y-auto no-scrollbar p-5 select-none"
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {/* 无硬切页眉：极简标题行直接融入单表面 */}
          <div className="flex items-center justify-between gap-3">
            <DialogTitle className="text-[16px] font-medium tracking-[-0.015em] text-foreground">
              {editingSchedule ? t('automation.form.editTitle') : t('automation.form.createTitle')}
            </DialogTitle>
            <DialogDescription className="sr-only">
              {t('automation.form.dialogDesc')}
            </DialogDescription>

            <div className="flex shrink-0 items-center gap-2.5">
              <div className="inline-flex items-center gap-2">
                <span className="text-[12px] text-muted-foreground">
                  {enabled ? t('automation.form.enableNow') : t('automation.form.savePaused')}
                </span>
                <SettingsSwitch
                  checked={enabled}
                  disabled={submitting}
                  ariaLabel={t('automation.form.enableSwitchAria')}
                  dataSlot="automation-enabled-switch"
                  onCheckedChange={setEnabled}
                />
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                aria-label={t('automation.form.closeAria')}
                className="flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
              >
                <X className="size-4" strokeWidth={1.75} />
              </button>
            </div>
          </div>

          {/* 0. 多设备在线时首位选择执行设备（新建可选，编辑锁定原归属设备） */}
          {!editingSchedule && connectedDevices.length > 1 ? (
            <div className="space-y-1">
              <div className="text-[12px] font-medium text-muted-foreground">
                {t('automation.targetDeviceLabel')}
              </div>
              <AutomationSelect
                ariaLabel={t('automation.targetDeviceLabel')}
                dataSlot="automation-target-device-select"
                value={effectiveTargetNodeId}
                onValueChange={handleSelectTargetNode}
                options={deviceOptions}
              />
            </div>
          ) : null}

          {/* 1. 计划标题与任务指令：直接落在单表面上，零冗余装饰框 */}
          <div className="space-y-3">
            <div className="space-y-1">
              <label
                htmlFor="automation-title-input"
                className="block text-[12px] font-medium text-muted-foreground"
              >
                {t('automation.form.titleLabel')}
              </label>
              <input
                id="automation-title-input"
                type="text"
                autoFocus
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t('automation.form.titlePlaceholder')}
                className="h-9 w-full rounded-lg border border-input bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground/75 select-text tx-fast focus:border-primary focus-visible:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="automation-instruction-input"
                className="block text-[12px] font-medium text-muted-foreground"
              >
                {t('automation.form.instructionLabel')}
              </label>
              <textarea
                id="automation-instruction-input"
                rows={2}
                value={instructionText}
                onChange={(e) => setInstructionText(e.target.value)}
                placeholder={t('automation.form.instructionPlaceholder')}
                className="min-h-[64px] w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-[13px] leading-relaxed text-foreground placeholder:text-muted-foreground/75 select-text tx-fast focus:border-primary focus-visible:outline-none"
              />
            </div>
          </div>

          {/* 2. 触发方式：等分弹簧分段器 + 单层无框柔底配置面（零边框套娃） */}
          <div className="space-y-2.5">
            <div className="text-[12px] font-medium text-muted-foreground">
              {t('automation.form.triggerLabel')}
            </div>
            <SegmentedControl
              role="radiogroup"
              layout="grid"
              ariaLabel={t('automation.form.triggerAria')}
              dataSlot="automation-trigger-kind-control"
              value={triggerKind}
              onChange={setTriggerKind}
              options={triggerOptions}
              className="w-full grid-cols-2 sm:grid-cols-4"
            />

            <div className="rounded-xl bg-muted/35 p-3.5">
              {triggerKind === 'time' ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <SegmentedControl
                      role="radiogroup"
                      ariaLabel={t('automation.form.timeRuleAria')}
                      size="xs"
                      value={timeRuleKind}
                      onChange={setTimeRuleKind}
                      options={timeRuleOptions}
                    />
                    <div className="min-w-[190px] flex-1 sm:max-w-[240px]">
                      <AutomationSelect
                        ariaLabel={t('automation.form.timezoneAria')}
                        dataSlot="automation-timezone-select"
                        value={timezone}
                        onValueChange={setTimezone}
                        options={timezoneOptions}
                      />
                    </div>
                  </div>

                  {timeRuleKind === 'at' ? (
                    <div className="space-y-1">
                      <label
                        htmlFor="automation-at-input"
                        className="text-[11.5px] text-muted-foreground"
                      >
                        {t('automation.form.atTimeLabel')}
                      </label>
                      <input
                        id="automation-at-input"
                        type="datetime-local"
                        value={atInput}
                        onChange={(e) => setAtInput(e.target.value)}
                        className="h-8.5 w-full rounded-lg border border-input bg-background px-2.5 text-[12.5px] text-foreground select-text tx-fast focus:border-primary focus-visible:outline-none"
                      />
                    </div>
                  ) : null}

                  {timeRuleKind === 'every' ? (
                    <div className="grid grid-cols-[110px_130px] items-center gap-2">
                      <input
                        type="number"
                        min={1}
                        max={9999}
                        value={everyValue}
                        onChange={(e) => setEveryValue(e.target.value)}
                        aria-label={t('automation.form.intervalValueAria')}
                        className="h-8.5 w-full rounded-lg border border-input bg-background px-2.5 font-mono text-[12.5px] tabular-nums text-foreground select-text tx-fast focus:border-primary focus-visible:outline-none"
                      />
                      <AutomationSelect
                        ariaLabel={t('automation.form.intervalUnitAria')}
                        value={everyUnit}
                        onValueChange={(val) => setEveryUnit(val as IntervalUnit)}
                        options={intervalUnitOptions}
                      />
                    </div>
                  ) : null}

                  {timeRuleKind === 'cron' ? (
                    <div className="space-y-1">
                      <label
                        htmlFor="automation-cron-input"
                        className="text-[11.5px] text-muted-foreground"
                      >
                        {t('automation.form.cronLabel')}
                      </label>
                      <input
                        id="automation-cron-input"
                        type="text"
                        value={cronText}
                        onChange={(e) => setCronText(e.target.value)}
                        placeholder="0 9 * * 1-5"
                        className="h-8.5 w-full rounded-lg border border-input bg-background px-2.5 font-mono text-[12.5px] text-foreground select-text tx-fast focus:border-primary focus-visible:outline-none"
                      />
                    </div>
                  ) : null}

                  {/* 服务端实时预览：无框横排微胶囊，与主画布视觉同源 */}
                  <div
                    data-slot="automation-schedule-preview"
                    className="space-y-1.5 pt-0.5 text-[12px]"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
                      <span>
                        {t('automation.form.upcomingPreviewLabel')}
                        {preview?.timezoneOffsets[0] ? (
                          <span className="ml-1.5 font-mono text-[11px] opacity-80">
                            ({preview.timezoneOffsets[0]})
                          </span>
                        ) : null}
                      </span>
                      {previewLoading ? (
                        <span className="inline-flex items-center gap-1 text-emphasis">
                          <Loader2 className="size-3 animate-spin" strokeWidth={1.75} />
                          {t('automation.form.validating')}
                        </span>
                      ) : preview?.valid ? (
                        <span className="inline-flex items-center gap-1 text-emphasis">
                          <CheckCircle2 className="size-3" strokeWidth={1.75} />
                          {t('automation.form.ruleValid')}
                        </span>
                      ) : null}
                    </div>

                    {preview && !preview.valid ? (
                      <div className="flex items-start gap-1.5 text-destructive">
                        <AlertCircle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
                        <span>{preview.errorMessage || t('automation.form.ruleInvalidFallback')}</span>
                      </div>
                    ) : preview && preview.upcomingUnixMs.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {preview.upcomingUnixMs.slice(0, 3).map((ts, idx) => (
                          <span
                            key={`${ts}-${idx}`}
                            className="rounded-md bg-background/80 px-2 py-0.5 font-mono text-[11.5px] tabular-nums text-foreground"
                          >
                            {formatAutomationTimestamp(ts, timezone)}
                          </span>
                        ))}
                      </div>
                    ) : !previewLoading ? (
                      <div className="text-[11.5px] text-muted-foreground">
                        {t('automation.form.previewHint')}
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {triggerKind === 'manual' ? (
                <p className="text-[12px] leading-relaxed text-muted-foreground">
                  {t('automation.form.manualHint')}
                </p>
              ) : null}

              {triggerKind === 'git' ? (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="space-y-1">
                    <div className="text-[11.5px] text-muted-foreground">
                      {t('automation.form.gitRepoLabel')}
                    </div>
                    {repoOptions.length > 0 ? (
                      <AutomationSelect
                        ariaLabel={t('automation.form.gitRepoAria')}
                        dataSlot="automation-git-repo-select"
                        value={gitRepoId}
                        onValueChange={setGitRepoId}
                        options={repoOptions}
                        placeholder={t('automation.form.gitRepoPlaceholder')}
                      />
                    ) : (
                      <input
                        type="text"
                        value={gitRepoId}
                        onChange={(e) => setGitRepoId(e.target.value)}
                        placeholder={t('automation.form.gitRepoInputPlaceholder')}
                        className="h-8.5 w-full rounded-lg border border-input bg-background px-2.5 text-[12.5px] text-foreground select-text"
                      />
                    )}
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="automation-git-branch-input"
                      className="text-[11.5px] text-muted-foreground"
                    >
                      {t('automation.form.gitBranchLabel')}
                    </label>
                    <input
                      id="automation-git-branch-input"
                      type="text"
                      value={gitBranch}
                      onChange={(e) => setGitBranch(e.target.value)}
                      placeholder={t('automation.form.gitBranchPlaceholder')}
                      className="h-8.5 w-full rounded-lg border border-input bg-background px-2.5 font-mono text-[12.5px] text-foreground select-text tx-fast focus:border-primary focus-visible:outline-none"
                    />
                  </div>
                </div>
              ) : null}

              {triggerKind === 'webhook' ? (
                <p className="text-[12px] leading-relaxed text-muted-foreground">
                  {editingSchedule?.webhookTrigger?.secretConfigured
                    ? t('automation.form.webhookConfiguredHint', {
                        hint: editingSchedule.webhookTrigger.secretHint || '****',
                      })
                    : t('automation.form.webhookNewHint')}
                </p>
              ) : null}
            </div>
          </div>

          {/* 3. 对话方式与执行环境：无边框留白分区，一屏清晰可控 */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-muted-foreground">
                {t('automation.form.sessionModeLabel')}
              </span>
              <SegmentedControl
                role="radiogroup"
                size="xs"
                ariaLabel={t('automation.form.sessionModeAria')}
                dataSlot="automation-session-mode-control"
                value={sessionMode}
                onChange={setSessionMode}
                options={sessionModeOptions}
              />
            </div>

            {sessionMode === 'existing_session' ? (
              <div className="space-y-1.5">
                <AutomationSelect
                  ariaLabel={t('automation.form.targetSessionAria')}
                  dataSlot="automation-target-session-select"
                  value={targetSessionId}
                  onValueChange={setTargetSessionId}
                  options={sessionOptions}
                  placeholder={t('automation.form.targetSessionPlaceholder')}
                />
                <p className="text-[11.5px] text-muted-foreground">
                  {t('automation.form.skipIfBusyHint')}
                </p>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <div className="text-[12px] font-medium text-muted-foreground">
                  {t('automation.form.workspaceLabel')}
                </div>
                <AutomationSelect
                  ariaLabel={t('automation.form.workspaceAria')}
                  dataSlot="automation-workspace-select"
                  value={workspaceRoot}
                  onValueChange={setWorkspaceRoot}
                  options={workspaceOptions}
                />
              </div>

              <div className="space-y-1">
                <div className="text-[12px] font-medium text-muted-foreground">
                  {t('automation.form.retriesLabel')}
                </div>
                <AutomationSelect
                  ariaLabel={t('automation.form.retriesAria')}
                  dataSlot="automation-retries-select"
                  value={maxRetries}
                  onValueChange={setMaxRetries}
                  options={retryOptions}
                />
              </div>

              <div className="space-y-1">
                <div className="text-[12px] font-medium text-muted-foreground">
                  {t('automation.form.engineLabel')}
                </div>
                <AutomationSelect
                  ariaLabel={t('automation.form.engineAria')}
                  dataSlot="automation-engine-select"
                  value={selectedEngineValue}
                  onValueChange={handleEngineChange}
                  options={engineOptions}
                />
              </div>

              <div className="space-y-1">
                <div className="text-[12px] font-medium text-muted-foreground">
                  {t('automation.form.modelLabel')}
                </div>
                <AutomationSelect
                  ariaLabel={t('automation.form.modelAria')}
                  dataSlot="automation-model-select"
                  value={modelSelection}
                  onValueChange={setModelSelection}
                  options={modelOptions}
                />
              </div>
            </div>
          </div>

          {formError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-[12.5px] text-destructive"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
              <span>{formError}</span>
            </div>
          ) : null}

          {/* 无硬切脚栏：动作行直接自然收口于单表面末尾 */}
          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={submitting}
              onClick={onClose}
            >
              {t('automation.form.cancel')}
            </Button>
            <Button
              type="submit"
              variant="default"
              size="sm"
              data-slot="automation-form-submit-btn"
              disabled={submitting}
            >
              {submitting ? (
                <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
              ) : null}
              <span>
                {editingSchedule ? t('automation.form.saveChanges') : t('automation.form.createPlan')}
              </span>
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};
AutomationFormModal.displayName = 'AutomationFormModal';
