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
  PreviewAutomationScheduleResultDto,
} from '@shared/types/index';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { SettingsSwitch } from '@/features/settings/components/SettingRow';
import { useAutomationStore } from '@/stores/automation.store';
import { useConnectionStore } from '@/stores/connection.store';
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

export interface AutomationFormModalProps {
  readonly open: boolean;
  readonly editingSchedule: AutomationScheduleDto | null;
  readonly onClose: () => void;
  readonly onSaved: (result: {
    readonly schedule: AutomationScheduleDto;
    readonly webhookSecret?: string;
  }) => void;
}

type IntervalUnit = 'minutes' | 'hours' | 'days';

const TRIGGER_OPTIONS: ReadonlyArray<{
  readonly value: AutomationTriggerKindDto;
  readonly label: React.ReactNode;
}> = [
  {
    value: 'time',
    label: (
      <span className="inline-flex items-center gap-1">
        <CalendarClock className="size-3.5" strokeWidth={1.75} />
        定时执行
      </span>
    ),
  },
  {
    value: 'manual',
    label: (
      <span className="inline-flex items-center gap-1">
        <Play className="size-3.5" strokeWidth={1.75} />
        手动触发
      </span>
    ),
  },
  {
    value: 'git',
    label: (
      <span className="inline-flex items-center gap-1">
        <GitBranch className="size-3.5" strokeWidth={1.75} />
        分支更新
      </span>
    ),
  },
  {
    value: 'webhook',
    label: (
      <span className="inline-flex items-center gap-1">
        <Webhook className="size-3.5" strokeWidth={1.75} />
        外部回调
      </span>
    ),
  },
];

const TIME_RULE_OPTIONS: ReadonlyArray<{
  readonly value: AutomationTimeRuleKindDto;
  readonly label: string;
}> = [
  { value: 'at', label: '一次性' },
  { value: 'every', label: '固定间隔' },
  { value: 'cron', label: '定时规则' },
];

const SESSION_MODE_OPTIONS: ReadonlyArray<{
  readonly value: AutomationSessionModeDto;
  readonly label: string;
}> = [
  { value: 'new_session', label: '每次新建独立对话' },
  { value: 'existing_session', label: '追加到已有对话' },
];

const INTERVAL_UNIT_OPTIONS: readonly AutomationSelectOption[] = [
  { value: 'minutes', label: '分钟' },
  { value: 'hours', label: '小时' },
  { value: 'days', label: '天' },
];

const RETRY_OPTIONS: readonly AutomationSelectOption[] = [
  { value: '0', label: '不重试（0 次）' },
  { value: '1', label: '最多重试 1 次' },
  { value: '2', label: '最多重试 2 次' },
  { value: '3', label: '最多重试 3 次' },
  { value: '4', label: '最多重试 4 次' },
  { value: '5', label: '最多重试 5 次' },
];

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
  onClose,
  onSaved,
}) => {
  const createAutomation = useAutomationStore((s) => s.createAutomation);
  const updateAutomation = useAutomationStore((s) => s.updateAutomation);
  const previewSchedule = useAutomationStore((s) => s.previewSchedule);

  const harnesses = useConnectionStore((s) => s.connection.harnesses);
  const configSummary = useConnectionStore((s) => s.configSummary);
  const registeredRepos = useProjectStore((s) => s.registeredRepos);
  const sessions = useSessionStore((s) => s.sessions);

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

  // 打开弹窗时初始化表单
  React.useEffect(() => {
    if (!open) return;
    setFormError(null);
    setPreview(null);
    if (editingSchedule) {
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
      setGitRepoId(registeredRepos[0]?.repoId ?? '');
      setGitBranch('main');
      setSessionMode('new_session');
      setTargetSessionId(sessions[0]?.sessionId ?? '');
      setWorkspaceRoot(registeredRepos[0]?.originRootPath ?? '');
      setHarnessKind('');
      setProviderId('');
      setModelSelection('');
      setMaxRetries('1');
    }
  }, [defaultTimezone, editingSchedule, open, registeredRepos, sessions]);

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
      void previewSchedule({ timeRule: currentTimeRule, count: 3 })
        .then((res) => {
          if (cancelled) return;
          setPreview(res);
          setPreviewLoading(false);
        })
        .catch((err) => {
          if (cancelled) return;
          setPreview({
            valid: false,
            errorMessage: err instanceof Error ? err.message : '无法预览定时规则，请检查输入',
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
  }, [currentTimeRule, open, previewSchedule, triggerKind]);

  // 构造下拉选项
  const timezoneOptions = React.useMemo<readonly AutomationSelectOption[]>(() => {
    const map = new Map<string, AutomationSelectOption>();
    map.set(defaultTimezone, {
      value: defaultTimezone,
      label: `本地时区 (${defaultTimezone})`,
    });
    for (const tz of COMMON_TIMEZONES) {
      if (!map.has(tz.value)) {
        map.set(tz.value, tz);
      }
    }
    if (timezone && !map.has(timezone)) {
      map.set(timezone, { value: timezone, label: timezone });
    }
    return Array.from(map.values());
  }, [defaultTimezone, timezone]);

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
      { value: '', label: '默认（不限定目录）' },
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
  }, [registeredRepos, workspaceRoot]);

  const sessionOptions = React.useMemo<readonly AutomationSelectOption[]>(() => {
    const list: AutomationSelectOption[] = sessions.map((sess) => ({
      value: sess.sessionId,
      label: sess.title || '未命名对话',
      description: sess.workspaceRoot || undefined,
    }));
    if (targetSessionId && !list.some((item) => item.value === targetSessionId)) {
      list.unshift({ value: targetSessionId, label: `当前选定对话 (${targetSessionId.slice(0, 8)})` });
    }
    return list;
  }, [sessions, targetSessionId]);

  const engineOptions = React.useMemo<readonly AutomationSelectOption[]>(() => {
    const list: AutomationSelectOption[] = [{ value: '', label: '跟随节点默认引擎' }];
    for (const h of harnesses) {
      if (!h.available) continue;
      const val = `${h.kind}::${h.id || ''}`;
      list.push({
        value: val,
        label: h.displayName || h.id || h.kind,
      });
    }
    return list;
  }, [harnesses]);

  const selectedEngineValue = React.useMemo(() => {
    if (!harnessKind && !providerId) return '';
    const exact = engineOptions.find((opt) => opt.value === `${harnessKind}::${providerId}`);
    if (exact) return exact.value;
    const byKind = engineOptions.find((opt) => opt.value.startsWith(`${harnessKind}::`));
    return byKind?.value ?? '';
  }, [engineOptions, harnessKind, providerId]);

  const modelOptions = React.useMemo<readonly AutomationSelectOption[]>(() => {
    const list: AutomationSelectOption[] = [{ value: '', label: '跟随节点默认模型' }];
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
  }, [configSummary?.providers, modelSelection]);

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
        setFormError('请填写自动化计划标题');
        return;
      }
      if (!trimmedInstruction) {
        setFormError('请填写需要执行的任务指令');
        return;
      }
      if (triggerKind === 'time') {
        if (timeRuleKind === 'at' && currentTimeRule.atUnixMs <= 0) {
          setFormError('请选择有效的执行时间');
          return;
        }
        if (timeRuleKind === 'cron' && !currentTimeRule.cronExpr) {
          setFormError('请填写有效的定时规则表达式');
          return;
        }
        if (preview && !preview.valid) {
          setFormError(preview.errorMessage || '定时规则校验未通过，请调整后再保存');
          return;
        }
      }
      if (triggerKind === 'git' && (!gitRepoId.trim() || !gitBranch.trim())) {
        setFormError('请选择目标代码仓库并填写监听分支名称');
        return;
      }
      if (sessionMode === 'existing_session' && !targetSessionId.trim()) {
        setFormError('请选择需要追加执行的目标对话');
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
          const updated = await updateAutomation({
            scheduleId: editingSchedule.scheduleId,
            expectedRevision: editingSchedule.revision,
            input,
          });
          onSaved({ schedule: updated });
        } else {
          const created = await createAutomation(input);
          onSaved({
            schedule: created.schedule,
            webhookSecret: created.webhookSecret,
          });
        }
      } catch (err) {
        setFormError(err instanceof Error ? err.message : '保存自动化计划失败，请重试');
      } finally {
        setSubmitting(false);
      }
    },
    [
      createAutomation,
      currentTimeRule,
      editingSchedule,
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
              {editingSchedule ? '编辑自动化计划' : '新建自动化计划'}
            </DialogTitle>
            <DialogDescription className="sr-only">
              配置自动化计划的触发方式、任务指令与执行环境
            </DialogDescription>

            <div className="flex shrink-0 items-center gap-2.5">
              <div className="inline-flex items-center gap-2">
                <span className="text-[12px] text-muted-foreground">
                  {enabled ? '立即启用' : '暂存暂停'}
                </span>
                <SettingsSwitch
                  checked={enabled}
                  disabled={submitting}
                  ariaLabel="创建后立即启用计划"
                  dataSlot="automation-enabled-switch"
                  onCheckedChange={setEnabled}
                />
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                aria-label="关闭弹窗"
                className="flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
              >
                <X className="size-4" strokeWidth={1.75} />
              </button>
            </div>
          </div>

          {/* 1. 计划标题与任务指令：直接落在单表面上，零冗余装饰框 */}
          <div className="space-y-3">
            <div className="space-y-1">
              <label
                htmlFor="automation-title-input"
                className="block text-[12px] font-medium text-muted-foreground"
              >
                计划标题
              </label>
              <input
                id="automation-title-input"
                type="text"
                autoFocus
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：每日晨间仓库巡检与依赖汇报"
                className="h-9 w-full rounded-lg border border-input bg-background px-3 text-[13px] text-foreground placeholder:text-muted-foreground/75 select-text tx-fast focus:border-primary focus-visible:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="automation-instruction-input"
                className="block text-[12px] font-medium text-muted-foreground"
              >
                任务指令
              </label>
              <textarea
                id="automation-instruction-input"
                rows={2}
                value={instructionText}
                onChange={(e) => setInstructionText(e.target.value)}
                placeholder="写清楚每次触发时希望助手执行的具体目标与输出要求…"
                className="min-h-[64px] w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-[13px] leading-relaxed text-foreground placeholder:text-muted-foreground/75 select-text tx-fast focus:border-primary focus-visible:outline-none"
              />
            </div>
          </div>

          {/* 2. 触发方式：等分弹簧分段器 + 单层无框柔底配置面（零边框套娃） */}
          <div className="space-y-2.5">
            <div className="text-[12px] font-medium text-muted-foreground">触发方式</div>
            <SegmentedControl
              role="radiogroup"
              layout="grid"
              ariaLabel="选择自动化触发方式"
              dataSlot="automation-trigger-kind-control"
              value={triggerKind}
              onChange={setTriggerKind}
              options={TRIGGER_OPTIONS}
              className="w-full grid-cols-2 sm:grid-cols-4"
            />

            <div className="rounded-xl bg-muted/35 p-3.5">
              {triggerKind === 'time' ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <SegmentedControl
                      role="radiogroup"
                      ariaLabel="选择定时类型"
                      size="xs"
                      value={timeRuleKind}
                      onChange={setTimeRuleKind}
                      options={TIME_RULE_OPTIONS}
                    />
                    <div className="min-w-[190px] flex-1 sm:max-w-[240px]">
                      <AutomationSelect
                        ariaLabel="选择执行时区"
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
                        指定运行时间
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
                        aria-label="间隔数值"
                        className="h-8.5 w-full rounded-lg border border-input bg-background px-2.5 font-mono text-[12.5px] tabular-nums text-foreground select-text tx-fast focus:border-primary focus-visible:outline-none"
                      />
                      <AutomationSelect
                        ariaLabel="间隔单位"
                        value={everyUnit}
                        onValueChange={(val) => setEveryUnit(val as IntervalUnit)}
                        options={INTERVAL_UNIT_OPTIONS}
                      />
                    </div>
                  ) : null}

                  {timeRuleKind === 'cron' ? (
                    <div className="space-y-1">
                      <label
                        htmlFor="automation-cron-input"
                        className="text-[11.5px] text-muted-foreground"
                      >
                        五段式定时规则（分 时 日 月 周，例如「0 9 * * 1-5」表示工作日 9:00）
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
                        未来 3 次计划运行时间
                        {preview?.timezoneOffsets[0] ? (
                          <span className="ml-1.5 font-mono text-[11px] opacity-80">
                            ({preview.timezoneOffsets[0]})
                          </span>
                        ) : null}
                      </span>
                      {previewLoading ? (
                        <span className="inline-flex items-center gap-1 text-primary">
                          <Loader2 className="size-3 animate-spin" strokeWidth={1.75} />
                          校验中…
                        </span>
                      ) : preview?.valid ? (
                        <span className="inline-flex items-center gap-1 text-primary">
                          <CheckCircle2 className="size-3" strokeWidth={1.75} />
                          规则有效
                        </span>
                      ) : null}
                    </div>

                    {preview && !preview.valid ? (
                      <div className="flex items-start gap-1.5 text-destructive">
                        <AlertCircle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
                        <span>{preview.errorMessage || '定时规则无效，请检查后重试'}</span>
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
                        调整规则后自动预览下次触发时间。
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {triggerKind === 'manual' ? (
                <p className="text-[12px] leading-relaxed text-muted-foreground">
                  不会自动定时运行，仅在您点击「立即运行」时启动。
                </p>
              ) : null}

              {triggerKind === 'git' ? (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="space-y-1">
                    <div className="text-[11.5px] text-muted-foreground">已登记代码仓库</div>
                    {repoOptions.length > 0 ? (
                      <AutomationSelect
                        ariaLabel="选择监听仓库"
                        dataSlot="automation-git-repo-select"
                        value={gitRepoId}
                        onValueChange={setGitRepoId}
                        options={repoOptions}
                        placeholder="选择代码仓库…"
                      />
                    ) : (
                      <input
                        type="text"
                        value={gitRepoId}
                        onChange={(e) => setGitRepoId(e.target.value)}
                        placeholder="输入已登记仓库标识"
                        className="h-8.5 w-full rounded-lg border border-input bg-background px-2.5 text-[12.5px] text-foreground select-text"
                      />
                    )}
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="automation-git-branch-input"
                      className="text-[11.5px] text-muted-foreground"
                    >
                      监听分支名称
                    </label>
                    <input
                      id="automation-git-branch-input"
                      type="text"
                      value={gitBranch}
                      onChange={(e) => setGitBranch(e.target.value)}
                      placeholder="例如：main"
                      className="h-8.5 w-full rounded-lg border border-input bg-background px-2.5 font-mono text-[12.5px] text-foreground select-text tx-fast focus:border-primary focus-visible:outline-none"
                    />
                  </div>
                </div>
              ) : null}

              {triggerKind === 'webhook' ? (
                <p className="text-[12px] leading-relaxed text-muted-foreground">
                  {editingSchedule?.webhookTrigger?.secretConfigured
                    ? `已配置外部回调密钥（尾号 ${editingSchedule.webhookTrigger.secretHint || '****'}），如需更换可在详情页点击「轮换密钥」。`
                    : '创建成功后将自动签发一次性外部回调密钥并展示专属端点路径，关闭密钥弹窗后不再显示明文。'}
                </p>
              ) : null}
            </div>
          </div>

          {/* 3. 对话方式与执行环境：无边框留白分区，一屏清晰可控 */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-muted-foreground">对话执行方式</span>
              <SegmentedControl
                role="radiogroup"
                size="xs"
                ariaLabel="选择对话执行方式"
                dataSlot="automation-session-mode-control"
                value={sessionMode}
                onChange={setSessionMode}
                options={SESSION_MODE_OPTIONS}
              />
            </div>

            {sessionMode === 'existing_session' ? (
              <div className="space-y-1.5">
                <AutomationSelect
                  ariaLabel="选择目标对话"
                  dataSlot="automation-target-session-select"
                  value={targetSessionId}
                  onValueChange={setTargetSessionId}
                  options={sessionOptions}
                  placeholder="选择已有对话…"
                />
                <p className="text-[11.5px] text-muted-foreground">
                  目标对话正忙时，本次运行将自动跳过以保护当前上下文。
                </p>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <div className="text-[12px] font-medium text-muted-foreground">关联项目目录</div>
                <AutomationSelect
                  ariaLabel="选择关联项目目录"
                  dataSlot="automation-workspace-select"
                  value={workspaceRoot}
                  onValueChange={setWorkspaceRoot}
                  options={workspaceOptions}
                />
              </div>

              <div className="space-y-1">
                <div className="text-[12px] font-medium text-muted-foreground">失败自动重试</div>
                <AutomationSelect
                  ariaLabel="选择最大重试次数"
                  dataSlot="automation-retries-select"
                  value={maxRetries}
                  onValueChange={setMaxRetries}
                  options={RETRY_OPTIONS}
                />
              </div>

              <div className="space-y-1">
                <div className="text-[12px] font-medium text-muted-foreground">执行引擎</div>
                <AutomationSelect
                  ariaLabel="选择执行引擎"
                  dataSlot="automation-engine-select"
                  value={selectedEngineValue}
                  onValueChange={handleEngineChange}
                  options={engineOptions}
                />
              </div>

              <div className="space-y-1">
                <div className="text-[12px] font-medium text-muted-foreground">模型路由</div>
                <AutomationSelect
                  ariaLabel="选择模型"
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
              取消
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
              <span>{editingSchedule ? '保存修改' : '创建计划'}</span>
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};
AutomationFormModal.displayName = 'AutomationFormModal';
