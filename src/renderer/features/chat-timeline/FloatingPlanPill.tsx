/**
 * `[Renderer]` 会话执行计划权威筛选转换器、旧版兜底提取器与多形态步骤进度胶囊组件。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，承载输入舱底栏左下角计划胶囊 {@link ContextStripPlanPill}、
 * 顶部悬浮胶囊 {@link FloatingPlanPill}、顶沿展开轨 {@link DockedPlanRimBar} 及共享清单内容
 * {@link FloatingPlanListContent}，并向 `SessionChatPage` 暴露服务端权威计划筛选与转换纯函数
 * {@link selectPrimaryChecklistPlan} / {@link mapServerPlanToFloatingEntries}。
 * 对应设计与规范见 `design/0019`、`design/0075`、`spec/0007`、`spec/0008` 与 `incidents/0004`。
 */

import * as React from 'react';
import { Popover } from '@base-ui/react/popover';
import { AlertCircle, Check, ChevronDown, ChevronUp, ListChecks, Minus } from 'lucide-react';
import type {
  PlanEntryStatus__Output,
  SessionPlanSnapshot__Output,
} from '@shared/types/index';
import {
  DockedRim,
  DockedRimBody,
  DockedRimTrigger,
} from '@/components/ui/docked-rim';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import type { TimelineItem } from '@/entities/timeline/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出计划条目类型与组件属性
// ==============================

/** ACP / 会话执行计划步骤五态枚举（对齐 `design/0075` 规范五态）。 */
export type FloatingPlanEntryStatus =
  | 'pending'
  | 'in_progress'
  | 'completed'
  | 'skipped'
  | 'failed';

/**
 * 单条执行计划步骤结构（兼容服务端 `SessionPlanEntry` 与旧版前端兜底快照）。
 */
export interface FloatingPlanEntry {
  /** 可选步骤唯一标识。 */
  readonly id?: string;
  /** 步骤展示文案（展开清单正文与默认摘要）。 */
  readonly content: string;
  /** 可选进行中动名词文案（如 Claude Code `activeForm`），收起态单行摘要优先展示。 */
  readonly activeLabel?: string;
  /** 可选步骤详细说明。 */
  readonly description?: string;
  /** 当前步骤执行状态。 */
  readonly status: FloatingPlanEntryStatus;
  /** 可选优先级标注（如 `'high'` / `'medium'` / `'low'`）。 */
  readonly priority?: string;
  /** 可选前置依赖步骤 ID 列表（`design/0075`）。 */
  readonly blockedBy?: readonly string[];
  /** 可选执行归属标识（如子代理角色或标识）。 */
  readonly owner?: string;
}

/**
 * 服务端权威计划快照经 {@link mapServerPlanToFloatingEntries} 转换后的胶囊渲染视图结构（`design/0075`）。
 */
export interface MappedFloatingPlan {
  /** 归一化后的有序步骤条目数组。 */
  readonly entries: FloatingPlanEntry[];
  /** 可选计划级简短说明文案（如 Codex `explanation`）。 */
  readonly explanation?: string;
  /** 可选计划标题。 */
  readonly title?: string;
}

/**
 * {@link FloatingPlanPill} 顶部悬浮执行计划胶囊组件属性。
 */
export interface FloatingPlanPillProps {
  /** 待展示的有序执行计划步骤列表；空数组时组件不渲染。 */
  readonly entries: readonly FloatingPlanEntry[];
  /** 可选计划级说明文案；非空时在展开清单顶部以柔和次级文案呈现。 */
  readonly explanation?: string;
  /** 可选受控 Popover 展开状态（便于单测或外部联动）。 */
  readonly open?: boolean;
  /** Popover 展开/收起状态变更回调。 */
  readonly onOpenChange?: (open: boolean) => void;
  /** 附加到顶部居中悬浮外层容器的样式类名。 */
  readonly className?: string;
}

/**
 * {@link ContextStripPlanPill} 输入舱底栏左下角执行计划胶囊组件属性。
 */
export interface ContextStripPlanPillProps {
  /** 待展示的有序执行计划步骤列表；空数组时组件不渲染。 */
  readonly entries: readonly FloatingPlanEntry[];
  /** 可选计划级说明文案；非空时在展开清单顶部以柔和次级文案呈现。 */
  readonly explanation?: string;
  /** 可选受控 Popover 展开状态（便于单测或外部联动）。 */
  readonly open?: boolean;
  /** Popover 展开/收起状态变更回调。 */
  readonly onOpenChange?: (open: boolean) => void;
  /** 附加到左下角胶囊触发器的扩展样式类名。 */
  readonly className?: string;
}

/**
 * {@link DockedPlanRimBar} 附着于输入卡片顶沿的向上展开式计划轨属性。
 */
export interface DockedPlanRimBarProps {
  /** 待展示的有序执行计划步骤列表；空数组时组件不渲染。 */
  readonly entries: readonly FloatingPlanEntry[];
  /** 可选计划级说明文案；非空时在展开清单顶部以柔和次级文案呈现。 */
  readonly explanation?: string;
  /** 可选受控展开状态（便于单测或外部联动）。 */
  readonly open?: boolean;
  /** 展开/收起状态变更回调。 */
  readonly onOpenChange?: (open: boolean) => void;
  /**
   * 是否以纯内容模式渲染（不自包 {@link DockedRim} 外壳，交由 `ComposerBar` 一体化顶沿托盘壳体统一承载，`BUG 0129`）。
   *
   * @defaultValue false
   */
  readonly bare?: boolean;
  /** 附加到顶沿计划轨容器的样式类名。 */
  readonly className?: string;
}

// ==============================
// 导出服务端权威计划筛选与转换函数
// ==============================

/**
 * 从会话权威计划快照列表中确定性选取最新一份主会话步骤清单（`design/0075`）。
 *
 * @remarks
 * - 严格筛选 `subagentId === ''` 且 `kind === 'PLAN_KIND_CHECKLIST'` 的槽位，
 *   隔离外部子代理计划（`subagentId !== ''`）与方案文档（`PLAN_KIND_MARKDOWN`）；
 * - 使用 `BigInt` 安全比较 `int64`/`uint64` 字符串，按 `updatedUnixMs DESC, revision DESC`
 *   确定性选取最新一份活跃清单。
 *
 * @param plans - 服务端下发的会话权威计划快照列表
 * @returns 最新一份主会话步骤清单快照；无匹配清单时返回 `null`
 */
export function selectPrimaryChecklistPlan(
  plans: readonly SessionPlanSnapshot__Output[],
): SessionPlanSnapshot__Output | null {
  let best: SessionPlanSnapshot__Output | null = null;
  let bestUpdated = 0n;
  let bestRevision = 0n;

  for (const plan of plans) {
    if (!plan) continue;
    if ((plan.subagentId ?? '').trim() !== '') continue;
    if (plan.kind !== 'PLAN_KIND_CHECKLIST') continue;

    const candUpdated = parsePlanBigInt(plan.updatedUnixMs);
    const candRevision = parsePlanBigInt(plan.revision);

    if (
      !best ||
      candUpdated > bestUpdated ||
      (candUpdated === bestUpdated && candRevision > bestRevision)
    ) {
      best = plan;
      bestUpdated = candUpdated;
      bestRevision = candRevision;
    }
  }

  return best;
}

/**
 * 将服务端权威 {@link SessionPlanSnapshot__Output} 转换为前端执行计划胶囊消费的条目与元数据（`design/0075`）。
 *
 * @remarks
 * 完整映射 `PLAN_ENTRY_STATUS_*` 规范五态以及 `activeLabel`、`description`、`priority`、
 * `blockedBy`、`owner` 与计划级 `explanation` / `title` 字段。
 *
 * @param plan - 服务端权威主会话计划快照
 * @returns 归一化后的 {@link MappedFloatingPlan} 对象
 */
export function mapServerPlanToFloatingEntries(
  plan: SessionPlanSnapshot__Output,
): MappedFloatingPlan {
  const entries: FloatingPlanEntry[] = [];
  const rawEntries = plan.entries ?? [];

  for (let idx = 0; idx < rawEntries.length; idx += 1) {
    const item = rawEntries[idx];
    if (!item) continue;
    const content = (item.content ?? '').trim() || (item.activeLabel ?? '').trim();
    if (!content) continue;

    const id = (item.id ?? '').trim() || `plan-${idx}`;
    const activeLabel = (item.activeLabel ?? '').trim();
    const description = (item.description ?? '').trim();
    const priority = (item.priority ?? '').trim();
    const owner = (item.owner ?? '').trim();
    const blockedBy = (item.blockedBy ?? [])
      .map((dep) => (typeof dep === 'string' ? dep.trim() : ''))
      .filter(Boolean);

    entries.push({
      id,
      content,
      ...(activeLabel ? { activeLabel } : {}),
      ...(description ? { description } : {}),
      status: mapProtoPlanEntryStatus(item.status),
      ...(priority ? { priority } : {}),
      ...(blockedBy.length > 0 ? { blockedBy } : {}),
      ...(owner ? { owner } : {}),
    });
  }

  const explanation = (plan.explanation ?? '').trim();
  const title = (plan.title ?? '').trim();

  return {
    entries,
    ...(explanation ? { explanation } : {}),
    ...(title ? { title } : {}),
  };
}

// ==============================
// 私有状态归一化、摘要与依赖判定辅助
// ==============================

function parsePlanBigInt(raw?: string | number | null): bigint {
  if (raw === undefined || raw === null) return 0n;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? BigInt(Math.trunc(raw)) : 0n;
  }
  const trimmed = raw.trim();
  if (!trimmed) return 0n;
  try {
    return BigInt(trimmed);
  } catch {
    return 0n;
  }
}

function mapProtoPlanEntryStatus(
  status: PlanEntryStatus__Output | string | undefined,
): FloatingPlanEntryStatus {
  switch (status) {
    case 'PLAN_ENTRY_STATUS_COMPLETED':
      return 'completed';
    case 'PLAN_ENTRY_STATUS_IN_PROGRESS':
      return 'in_progress';
    case 'PLAN_ENTRY_STATUS_SKIPPED':
      return 'skipped';
    case 'PLAN_ENTRY_STATUS_FAILED':
      return 'failed';
    case 'PLAN_ENTRY_STATUS_PENDING':
    case 'PLAN_ENTRY_STATUS_UNSPECIFIED':
      return 'pending';
    default:
      return normalizePlanStatus(status);
  }
}

function summarizePlanEntries(entries: readonly FloatingPlanEntry[]) {
  const total = entries.length;
  let completed = 0;
  let skipped = 0;
  let failed = 0;
  let pending = 0;
  let inProgressCount = 0;
  let activeStep: FloatingPlanEntry | undefined;
  let failedStep: FloatingPlanEntry | undefined;
  for (const entry of entries) {
    if (entry.status === 'completed') {
      completed += 1;
    } else if (entry.status === 'skipped') {
      skipped += 1;
    } else if (entry.status === 'failed') {
      failed += 1;
      if (!failedStep) failedStep = entry;
    } else if (entry.status === 'in_progress') {
      inProgressCount += 1;
      if (!activeStep) activeStep = entry;
    } else {
      pending += 1;
    }
  }
  const effectiveTotal = total - skipped;
  const allSkipped = total > 0 && skipped === total;
  const hasFailed = failed > 0;
  const allDone = completed > 0 && failed === 0 && pending === 0 && inProgressCount === 0;
  const fallbackStep =
    activeStep ??
    failedStep ??
    entries.find((e) => e.status === 'pending') ??
    entries[entries.length - 1];
  return {
    doneCount: completed,
    totalCount: effectiveTotal > 0 ? effectiveTotal : total,
    entryCount: total,
    inProgressCount,
    allDone,
    allSkipped,
    hasFailed,
    currentStep: fallbackStep,
  };
}

function formatCollapsedPlanSummary(
  summary: ReturnType<typeof summarizePlanEntries>,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  if (summary.allSkipped) {
    return t('plan.allSkipped');
  }
  const step = summary.currentStep;
  if (!step) {
    return t('plan.runningFallback');
  }
  const primaryText =
    step.status === 'in_progress'
      ? step.activeLabel?.trim() || step.content
      : step.content;
  if (!primaryText) {
    return t('plan.runningFallback');
  }
  if (summary.inProgressCount > 1) {
    return `${primaryText} · ${t('plan.parallelActive', { count: summary.inProgressCount })}`;
  }
  return primaryText;
}

function hasUnresolvedBlockedBy(
  entry: FloatingPlanEntry,
  statusById: ReadonlyMap<string, FloatingPlanEntryStatus>,
): boolean {
  if (entry.status === 'completed' || entry.status === 'skipped') {
    return false;
  }
  if (!entry.blockedBy || entry.blockedBy.length === 0) {
    return false;
  }
  for (const rawDepId of entry.blockedBy) {
    const depId = rawDepId.trim();
    if (!depId) continue;
    const depStatus = statusById.get(depId);
    if (depStatus !== 'completed' && depStatus !== 'skipped') {
      return true;
    }
  }
  return false;
}

const PLAN_TOOL_NAME_RE =
  /(?:^|[\s_.:/-])(plan|update_plan|plan_update|update_steps|set_steps|todo_write|write_todos|todowrite|set_plan)(?:$|[\s_.:/-])/i;

function normalizePlanStatus(raw: unknown): FloatingPlanEntryStatus {
  if (typeof raw !== 'string') return 'pending';
  const s = raw.trim().toLowerCase();
  if (s === 'completed' || s === 'done' || s === 'finished' || s === 'success') {
    return 'completed';
  }
  if (s === 'in_progress' || s === 'in-progress' || s === 'inprogress' || s === 'running' || s === 'active') {
    return 'in_progress';
  }
  if (s === 'skipped' || s === 'skip' || s === 'omitted' || s === 'cancelled' || s === 'canceled') {
    return 'skipped';
  }
  if (s === 'failed' || s === 'fail' || s === 'error' || s === 'errored') {
    return 'failed';
  }
  return 'pending';
}

function parsePlanEntriesCandidate(raw: unknown): {
  readonly recognized: boolean;
  readonly entries: FloatingPlanEntry[];
} {
  if (!raw || typeof raw !== 'object') {
    return { recognized: false, entries: [] };
  }
  const obj = raw as Record<string, unknown>;
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(obj.entries)
      ? obj.entries
      : Array.isArray(obj.plan)
        ? obj.plan
        : Array.isArray(obj.steps)
          ? obj.steps
          : Array.isArray(obj.todos)
            ? obj.todos
            : null;

  if (!list) {
    return { recognized: false, entries: [] };
  }

  const result: FloatingPlanEntry[] = [];
  for (let idx = 0; idx < list.length; idx++) {
    const item = list[idx];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const content =
      typeof rec.content === 'string'
        ? rec.content.trim()
        : typeof rec.title === 'string'
          ? rec.title.trim()
          : typeof rec.text === 'string'
            ? rec.text.trim()
            : typeof rec.step === 'string'
              ? rec.step.trim()
              : typeof rec.subject === 'string'
                ? rec.subject.trim()
                : '';
    if (!content) continue;
    const activeLabel =
      typeof rec.activeLabel === 'string' && rec.activeLabel.trim()
        ? rec.activeLabel.trim()
        : typeof rec.active_label === 'string' && rec.active_label.trim()
          ? rec.active_label.trim()
          : typeof rec.activeForm === 'string' && rec.activeForm.trim()
            ? rec.activeForm.trim()
            : typeof rec.active_form === 'string' && rec.active_form.trim()
              ? rec.active_form.trim()
              : undefined;
    const description =
      typeof rec.description === 'string' && rec.description.trim()
        ? rec.description.trim()
        : undefined;
    const rawBlockedBy = Array.isArray(rec.blockedBy)
      ? rec.blockedBy
      : Array.isArray(rec.blocked_by)
        ? rec.blocked_by
        : null;
    const blockedBy = rawBlockedBy
      ? rawBlockedBy
          .filter((dep): dep is string => typeof dep === 'string' && dep.trim().length > 0)
          .map((dep) => dep.trim())
      : [];
    const owner =
      typeof rec.owner === 'string' && rec.owner.trim() ? rec.owner.trim() : undefined;
    result.push({
      id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `plan-${idx}`,
      content,
      ...(activeLabel ? { activeLabel } : {}),
      ...(description ? { description } : {}),
      status: normalizePlanStatus(rec.status ?? rec.state),
      ...(typeof rec.priority === 'string' && rec.priority.trim()
        ? { priority: rec.priority.trim() }
        : {}),
      ...(blockedBy.length > 0 ? { blockedBy } : {}),
      ...(owner ? { owner } : {}),
    });
  }
  return { recognized: true, entries: result };
}

function parsePlanEntriesFromPlainText(rawText: string): FloatingPlanEntry[] {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const result: FloatingPlanEntry[] = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx].trim();
    if (!line) continue;

    // 匹配 Markdown 任务项：- [x] / - [-] / - [~] / - [ ]
    const checkboxMatch = line.match(/^(?:[-*+]\s+|\d+\.\s+)?\[([ xX\-~✓✔])\]\s+(.+)$/);
    if (checkboxMatch) {
      const mark = checkboxMatch[1];
      const content = checkboxMatch[2].trim();
      if (!content) continue;
      const status: FloatingPlanEntryStatus =
        mark === 'x' || mark === 'X' || mark === '✓' || mark === '✔'
          ? 'completed'
          : mark === '-' || mark === '~'
            ? 'in_progress'
            : 'pending';
      result.push({ id: `plan-txt-${idx}`, content, status });
      continue;
    }

    // 匹配结构化前缀：[completed] / [done] / [in_progress] / [pending] / [skipped] / [failed]
    const statusTagMatch = line.match(
      /^(?:[-*+]\s+|\d+\.\s+)?\[(completed|done|in_progress|in-progress|inprogress|pending|skipped|failed|error)\]\s+(.+)$/i,
    );
    if (statusTagMatch) {
      const content = statusTagMatch[2].trim();
      if (!content) continue;
      result.push({
        id: `plan-txt-${idx}`,
        content,
        status: normalizePlanStatus(statusTagMatch[1]),
      });
    }
  }

  return result;
}

// ==============================
// 导出旧版守护进程兼容提取器与共享清单组件
// ==============================

/**
 * `[Renderer]` 从会话/轮次时间轴条目中提取最新一份全量覆盖的执行计划快照（旧版 Daemon 只读兜底）。
 *
 * @remarks
 * - 仅在连接不支持 `session_plans.v1` 能力且未收到服务端计划帧的旧版节点时作为兜底使用；
 * - 倒序扫描时间轴中由 ACP `Plan` / `update_plan` / `plan_update` / `update_steps` / `todo_write`
 *   等规划工具写入的载荷，支持规范五态与 `activeForm` / `blockedBy` 可选提取；
 * - **M06 空列表立即终止语义**：当最新计划事件显式提供空列表 `[]` 时立即停止向前扫描并返回 `[]`，
 *   绝不穿透回显已被清空的历史旧计划；
 * - 同时兼容 JSON 结构化条目与 `plan_update` Markdown 任务文本行。
 *
 * @param items - 当前会话的时间轴条目列表
 * @returns 归一化后的只读计划条目数组；无计划数据或最新快照为空时返回空数组
 */
export function extractSessionPlanEntries(
  items: readonly TimelineItem[],
): FloatingPlanEntry[] {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item.kind === 'system' && item.noticeCode === 'plan_update') {
      const rawNotice = (
        item.noticeFallbackMessage ??
        item.text.replace(/^\[[a-z]+\]\s*/i, '')
      ).trim();
      if (!rawNotice) return [];
      return parsePlanEntriesFromPlainText(rawNotice);
    }
    if (item.kind !== 'tool_call') continue;
    if (item.isError) continue;
    if (!PLAN_TOOL_NAME_RE.test(item.toolName || '')) continue;

    for (const rawPayload of [item.output, item.inputJson]) {
      const trimmed = (rawPayload || '').trim();
      if (!trimmed) continue;

      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try {
          const parsed: unknown = JSON.parse(trimmed);
          const candidate = parsePlanEntriesCandidate(parsed);
          if (candidate.recognized) {
            // M06：无论数组非空还是显式空列表 `[]`，只要命中最新计划快照立即停止向前扫描
            return candidate.entries;
          }
        } catch {
          // 流式工具入参尚未闭合时安全忽略
        }
        continue;
      }

      const textEntries = parsePlanEntriesFromPlainText(trimmed);
      if (textEntries.length > 0) {
        return textEntries;
      }
    }
  }
  return [];
}

/**
 * 从单次计划类工具调用（`update_steps` / `update_plan` / `TodoWrite` / `TaskCreate` / `TaskUpdate` / `todo`）
 * 的入参与输出中提取结构化计划快照，供时间轴步骤折叠头摘要与展开五态清单复用。
 */
export interface ParsedPlanToolSnapshot {
  /** 结构化形态：全量/列表清单（`checklist`）或单条任务增改（`single_step`）。 */
  readonly kind: 'checklist' | 'single_step';
  /** 归一化后的五态步骤条目列表（显式清空时为空数组）。 */
  readonly entries: readonly FloatingPlanEntry[];
  /** 是否显式清空执行计划（如 `steps: []` 或 `action: "clear"`）。 */
  readonly cleared: boolean;
  /** 可选计划级说明文案（如 `explanation`）。 */
  readonly explanation?: string;
  /** 可选计划标题。 */
  readonly title?: string;
  /** 解析结果是否来源于工具输出（用于在展开区避免把已渲染的清单原文再次当成裸输出重复打印）。 */
  readonly fromOutput: boolean;
}

function tryParseSinglePlanStepObject(
  raw: Record<string, unknown>,
): ParsedPlanToolSnapshot | null {
  const action =
    typeof raw.action === 'string' ? raw.action.trim().toLowerCase() : '';
  if (action === 'clear' || action === 'reset') {
    return { kind: 'checklist', entries: [], cleared: true, fromOutput: false };
  }
  const content =
    typeof raw.subject === 'string' && raw.subject.trim()
      ? raw.subject.trim()
      : typeof raw.title === 'string' && raw.title.trim()
        ? raw.title.trim()
        : typeof raw.text === 'string' && raw.text.trim()
          ? raw.text.trim()
          : typeof raw.content === 'string' && raw.content.trim()
            ? raw.content.trim()
            : '';
  const description =
    typeof raw.description === 'string' && raw.description.trim()
      ? raw.description.trim()
      : undefined;
  const activeLabel =
    typeof raw.activeForm === 'string' && raw.activeForm.trim()
      ? raw.activeForm.trim()
      : typeof raw.active_form === 'string' && raw.active_form.trim()
        ? raw.active_form.trim()
        : undefined;
  const rawStatus = raw.status ?? raw.state ?? (action === 'complete' ? 'completed' : undefined);
  const taskId =
    typeof raw.taskId === 'string' && raw.taskId.trim()
      ? raw.taskId.trim()
      : typeof raw.task_id === 'string' && raw.task_id.trim()
        ? raw.task_id.trim()
        : typeof raw.id === 'string' && raw.id.trim()
          ? raw.id.trim()
          : undefined;
  if (!content && !description) return null;
  const status: FloatingPlanEntryStatus =
    typeof rawStatus === 'string' && rawStatus.trim().toLowerCase() === 'deleted'
      ? 'skipped'
      : normalizePlanStatus(rawStatus);
  return {
    kind: 'single_step',
    entries: [
      {
        id: taskId || 'plan-single-0',
        content: content || description || '',
        ...(activeLabel ? { activeLabel } : {}),
        ...(content && description ? { description } : {}),
        status,
      },
    ],
    cleared: false,
    fromOutput: false,
  };
}

/**
 * 解析单次 `plan` 类工具调用的入参/输出，提取可用于时间轴可视化展示的结构化计划快照。
 *
 * @param inputJson - 工具入参 JSON 字符串
 * @param output - 工具累计输出文本
 * @returns 结构化计划快照；流式未闭合或无法识别结构时返回 `null`
 */
export function parsePlanToolSnapshot(
  inputJson: string,
  output: string,
): ParsedPlanToolSnapshot | null {
  const tryParseJson = (rawText: string, fromOutput: boolean): ParsedPlanToolSnapshot | null => {
    const trimmed = (rawText || '').trim();
    if (!trimmed || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) return null;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      const candidate = parsePlanEntriesCandidate(parsed);
      if (candidate.recognized) {
        const obj = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : null;
        const explanation =
          typeof obj?.explanation === 'string' && obj.explanation.trim()
            ? obj.explanation.trim()
            : undefined;
        const title =
          typeof obj?.title === 'string' && obj.title.trim() ? obj.title.trim() : undefined;
        return {
          kind: 'checklist',
          entries: candidate.entries,
          cleared: candidate.entries.length === 0,
          ...(explanation ? { explanation } : {}),
          ...(title ? { title } : {}),
          fromOutput,
        };
      }
      if (!fromOutput && parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return tryParseSinglePlanStepObject(parsed as Record<string, unknown>);
      }
    } catch {
      // 流式半截 JSON 安全跳过
    }
    return null;
  };

  // 优先解析入参（全量计划与单步增改都携带完整结构化字段），其次解析输出（兼容 TaskList / todo list）
  const fromInput = tryParseJson(inputJson, false);
  if (fromInput) return fromInput;

  const fromOutputJson = tryParseJson(output, true);
  if (fromOutputJson) return fromOutputJson;

  const trimmedOutput = (output || '').trim();
  if (trimmedOutput) {
    const textEntries = parsePlanEntriesFromPlainText(trimmedOutput);
    if (textEntries.length > 0) {
      return {
        kind: 'checklist',
        entries: textEntries,
        cleared: false,
        fromOutput: true,
      };
    }
  }
  return null;
}

/**
 * 为时间轴单行 `plan` 步骤生成精炼不叠词的目标摘要（消除「已更新计划 更新执行计划 · 3/3」重复）。
 */
export function formatPlanToolInlineSummary(
  snapshot: ParsedPlanToolSnapshot,
  t: (key: string, options?: Record<string, unknown>) => string,
): string | null {
  if (snapshot.kind !== 'checklist') return null;
  if (snapshot.cleared) return t('activity.targets.planClear');
  if (snapshot.entries.length === 0) return null;
  const summary = summarizePlanEntries(snapshot.entries);
  if (summary.allSkipped) return t('plan.allSkipped');
  const progress = `${summary.doneCount}/${summary.totalCount}`;
  if (summary.allDone) {
    return `${t('plan.allDone')} · ${progress}`;
  }
  const headline = formatCollapsedPlanSummary(summary, t);
  if (summary.hasFailed && summary.currentStep?.status !== 'failed') {
    return `${t('plan.hasFailed')} · ${progress}`;
  }
  return headline ? `${headline} · ${progress}` : progress;
}

/**
 * 判断计划类工具的输出文本是否仅为无信息量的成功回执（如 `OK` / `done` / `{}`），避免在结构化清单下方冗余打印代码块。
 */
export function isTrivialPlanAckOutput(output: string): boolean {
  const trimmed = (output || '').trim();
  if (!trimmed) return true;
  if (/^(?:ok|done|success|succeeded|updated|saved|cleared|true|\{\}|\[\])$/i.test(trimmed)) {
    return true;
  }
  return false;
}

/**
 * `[Renderer]` 时间轴步骤内联展开的轻量五态执行计划清单（复用 {@link FloatingPlanListContent} 同源五态视觉）。
 */
export const InlinePlanStepChecklist = React.memo(function InlinePlanStepChecklist({
  snapshot,
}: {
  readonly snapshot: ParsedPlanToolSnapshot;
}) {
  const { t } = useAppTranslation('chat');
  const statusById = React.useMemo(() => {
    const map = new Map<string, FloatingPlanEntryStatus>();
    for (const entry of snapshot.entries) {
      const id = entry.id?.trim();
      if (id) map.set(id, entry.status);
    }
    return map;
  }, [snapshot.entries]);

  if (snapshot.cleared || snapshot.entries.length === 0) {
    return (
      <div
        data-slot="timeline-plan-checklist"
        data-plan-cleared="true"
        className="rounded-lg bg-muted/40 px-3 py-2 text-[12px] text-muted-foreground select-text"
      >
        {t('activity.targets.planClear')}
      </div>
    );
  }

  return (
    <div
      data-slot="timeline-plan-checklist"
      className="space-y-2 rounded-lg bg-muted/40 px-3 py-2 text-[12.5px] select-text"
    >
      {snapshot.explanation ? (
        <p
          data-slot="timeline-plan-explanation"
          className="text-[11.5px] leading-snug text-muted-foreground/85 break-words"
        >
          {snapshot.explanation}
        </p>
      ) : null}

      <div
        role="list"
        aria-label={t('plan.stepsAria')}
        className="space-y-1.5"
      >
        {snapshot.entries.map((entry, idx) => {
          const isCompleted = entry.status === 'completed';
          const isInProgress = entry.status === 'in_progress';
          const isSkipped = entry.status === 'skipped';
          const isFailed = entry.status === 'failed';
          const isBlocked = hasUnresolvedBlockedBy(entry, statusById);
          return (
            <div
              key={entry.id || `plan-step-${idx}`}
              role="listitem"
              data-slot="timeline-plan-step"
              data-step-status={entry.status}
              className={cn(
                'flex items-start gap-2 leading-snug',
                isCompleted
                  ? 'text-muted-foreground line-through decoration-muted-foreground/45'
                  : isSkipped
                    ? 'italic text-muted-foreground/70'
                    : isFailed
                      ? 'font-medium text-destructive'
                      : isInProgress
                        ? 'font-medium text-foreground'
                        : 'text-muted-foreground/90',
              )}
            >
              <span
                className="mt-0.5 flex size-4 shrink-0 items-center justify-center"
                aria-hidden="true"
              >
                {isCompleted ? (
                  <Check className="size-3.5 text-emphasis" strokeWidth={2.2} />
                ) : isSkipped ? (
                  <Minus className="size-3.5 text-muted-foreground/65" strokeWidth={2} />
                ) : isFailed ? (
                  <AlertCircle className="size-3.5 text-destructive" strokeWidth={2} />
                ) : isInProgress ? (
                  <span className="size-2 rounded-full bg-primary dot-running" />
                ) : (
                  <span className="size-2 rounded-full border border-muted-foreground/50" />
                )}
              </span>
              <div className="min-w-0 flex-1 space-y-0.5">
                <span className="block break-words">{entry.content}</span>
                {entry.description ? (
                  <span className="block text-[11.5px] font-normal not-italic no-underline text-muted-foreground/80 break-words">
                    {entry.description}
                  </span>
                ) : null}
                {isBlocked ? (
                  <span className="block text-[10.5px] font-normal not-italic no-underline text-muted-foreground/70">
                    {t('plan.blockedBy')}
                  </span>
                ) : null}
              </div>
              {isSkipped ? (
                <span className="shrink-0 text-[10.5px] not-italic no-underline text-muted-foreground/75">
                  {t('plan.stepSkipped')}
                </span>
              ) : isFailed ? (
                <span className="shrink-0 text-[10.5px] no-underline text-destructive/90">
                  {t('plan.stepFailed')}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
});

/**
 * {@link FloatingPlanListContent} 计划 Popover 内部清单组件属性。
 */
export interface FloatingPlanListContentProps {
  readonly entries: readonly FloatingPlanEntry[];
  readonly doneCount: number;
  readonly totalCount: number;
  readonly allDone: boolean;
  readonly hasFailed?: boolean;
  readonly allSkipped?: boolean;
  /** 可选计划级说明文案；非空时在清单顶部以柔和次级文案呈现。 */
  readonly explanation?: string;
}

/**
 * `[Renderer]` 执行计划完整步骤清单（完成划除 / 进行中呼吸高亮 / 待办空心环 / 已跳过斜体 / 失败警示 / 前置依赖提示）。
 */
export const FloatingPlanListContent = React.memo(function FloatingPlanListContent({
  entries,
  doneCount,
  totalCount,
  allDone,
  hasFailed,
  allSkipped,
  explanation,
}: FloatingPlanListContentProps) {
  const { t } = useAppTranslation('chat');
  const resolvedHasFailed = hasFailed ?? entries.some((entry) => entry.status === 'failed');
  const resolvedAllSkipped =
    allSkipped ?? (entries.length > 0 && entries.every((entry) => entry.status === 'skipped'));
  const resolvedAllDone = allDone && !resolvedHasFailed && !resolvedAllSkipped;
  const trimmedExplanation = explanation?.trim() || '';

  const statusById = React.useMemo(() => {
    const map = new Map<string, FloatingPlanEntryStatus>();
    for (const entry of entries) {
      const id = entry.id?.trim();
      if (id) {
        map.set(id, entry.status);
      }
    }
    return map;
  }, [entries]);

  return (
    <div data-slot="floating-plan-list-content" className="space-y-2.5 select-none">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-muted-foreground">
          <ListChecks className="size-3.5 text-lapis" strokeWidth={1.8} aria-hidden="true" />
          <span>{t('plan.title')}</span>
          {!resolvedAllSkipped ? (
            <span
              data-slot="floating-plan-list-progress"
              className={cn(
                'font-mono text-[11px] tabular',
                resolvedHasFailed && 'text-destructive',
              )}
            >
              {doneCount}/{totalCount}
            </span>
          ) : null}
        </div>
        {resolvedAllDone ? (
          <span className="text-[11px] font-medium text-emphasis">{t('plan.allDone')}</span>
        ) : resolvedHasFailed ? (
          <span className="text-[11px] font-medium text-destructive">{t('plan.hasFailed')}</span>
        ) : resolvedAllSkipped ? (
          <span className="text-[11px] text-muted-foreground">{t('plan.allSkipped')}</span>
        ) : (
          <span className="text-[11px] text-muted-foreground">{t('plan.inProgress')}</span>
        )}
      </div>

      {trimmedExplanation ? (
        <p
          data-slot="floating-plan-explanation"
          className="text-[11.5px] leading-snug text-muted-foreground/85 break-words"
        >
          {trimmedExplanation}
        </p>
      ) : null}

      <div
        role="list"
        aria-label={t('plan.stepsAria')}
        className="max-h-[320px] space-y-2 overflow-y-auto pl-0.5"
      >
        {entries.map((entry, idx) => {
          const isCompleted = entry.status === 'completed';
          const isInProgress = entry.status === 'in_progress';
          const isSkipped = entry.status === 'skipped';
          const isFailed = entry.status === 'failed';
          const isBlocked = hasUnresolvedBlockedBy(entry, statusById);
          return (
            <div
              key={entry.id || `step-${idx}`}
              role="listitem"
              data-slot="floating-plan-step"
              data-step-status={entry.status}
              className={cn(
                'flex items-start gap-2.5 leading-snug',
                isCompleted
                  ? 'text-muted-foreground line-through decoration-muted-foreground/45'
                  : isSkipped
                    ? 'italic text-muted-foreground/70'
                    : isFailed
                      ? 'font-medium text-destructive'
                      : isInProgress
                        ? 'font-medium text-foreground'
                        : 'text-muted-foreground/85',
              )}
            >
              <span
                className="mt-0.5 flex size-4 shrink-0 items-center justify-center"
                aria-hidden="true"
              >
                {isCompleted ? (
                  <Check className="size-3.5 text-emphasis" strokeWidth={2.2} />
                ) : isSkipped ? (
                  <Minus className="size-3.5 text-muted-foreground/65" strokeWidth={2} />
                ) : isFailed ? (
                  <AlertCircle className="size-3.5 text-destructive" strokeWidth={2} />
                ) : isInProgress ? (
                  <span className="size-2 rounded-full bg-primary dot-running" />
                ) : (
                  <span className="size-2 rounded-full border border-muted-foreground/50" />
                )}
              </span>
              <div className="min-w-0 flex-1 space-y-0.5">
                <span className="block break-words">{entry.content}</span>
                {isBlocked ? (
                  <span
                    data-slot="floating-plan-step-blocked"
                    className="block text-[10.5px] font-normal not-italic text-muted-foreground/70"
                  >
                    {t('plan.blockedBy')}
                  </span>
                ) : null}
              </div>
              {isSkipped ? (
                <span className="shrink-0 text-[10.5px] not-italic text-muted-foreground/75">
                  {t('plan.stepSkipped')}
                </span>
              ) : isFailed ? (
                <span className="shrink-0 text-[10.5px] text-destructive/90">
                  {t('plan.stepFailed')}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
});

// ==============================
// 导出多形态执行计划胶囊组件
// ==============================

/**
 * `[Renderer]` 悬浮于对话主区顶部中央的单行执行计划胶囊（`design/0019 §5.2`、`design/0075`）。
 *
 * @remarks
 * - **不打断阅读流**：以 `pointer-events-none absolute top-2.5 inset-x-0 z-20 flex justify-center`
 *   悬浮在消息流上方，不再在消息气泡间插入笨重大卡；
 * - **原生复用 `@base-ui/react/popover`**：常态单行呈现呼吸点/对勾/警示/跳过态、`计划`、当前步骤摘要与 `done/total`；
 *   点击向下展开完整步骤清单，并在开合时向 `useUiStore` 广播遮挡计数以保护 `WebContentsView`；
 * - **Hook 顺序严格合规**：所有 React Hook 均声明在任何早期 `return` 之前（遵循 `incidents/0004`）。
 */
export const FloatingPlanPill = React.memo(function FloatingPlanPill({
  entries,
  explanation,
  open: controlledOpen,
  onOpenChange,
  className,
}: FloatingPlanPillProps) {
  const { t } = useAppTranslation('chat');
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(false);
  const popoverWasOpenRef = React.useRef(false);

  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;

  const syncPopoverOcclusion = React.useCallback((nextOpen: boolean) => {
    if (popoverWasOpenRef.current !== nextOpen) {
      popoverWasOpenRef.current = nextOpen;
      useUiStore.getState().setPopoverOpen(nextOpen);
    }
  }, []);

  React.useEffect(() => {
    return () => {
      if (popoverWasOpenRef.current) {
        popoverWasOpenRef.current = false;
        useUiStore.getState().setPopoverOpen(false);
      }
    };
  }, []);

  // 当计划条目被清空时主动复位 Popover 遮挡计数
  React.useEffect(() => {
    if (entries.length === 0 && popoverWasOpenRef.current) {
      syncPopoverOcclusion(false);
      if (!isControlled) {
        setUncontrolledOpen(false);
      }
    }
  }, [entries.length, isControlled, syncPopoverOcclusion]);

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (!isControlled) {
        setUncontrolledOpen(nextOpen);
      }
      syncPopoverOcclusion(nextOpen);
      onOpenChange?.(nextOpen);
    },
    [isControlled, onOpenChange, syncPopoverOcclusion],
  );

  const summary = React.useMemo(() => summarizePlanEntries(entries), [entries]);
  const { doneCount, totalCount, entryCount, inProgressCount, allDone, allSkipped, hasFailed } =
    summary;

  if (entryCount === 0) {
    return null;
  }

  const summaryText = formatCollapsedPlanSummary(summary, t);

  return (
    <div
      data-slot="floating-plan-pill-container"
      className={cn(
        'pointer-events-none absolute top-2.5 inset-x-0 z-20 flex justify-center px-3',
        className,
      )}
    >
      <Popover.Root open={open} onOpenChange={handleOpenChange}>
        <Popover.Trigger
          data-slot="floating-plan-pill"
          data-plan-completed={allDone ? 'true' : 'false'}
          data-plan-failed={hasFailed ? 'true' : undefined}
          data-plan-skipped={allSkipped ? 'true' : undefined}
          data-plan-open={open ? 'true' : 'false'}
          style={{ boxShadow: 'var(--shadow-popover)' }}
          className={cn(
            'pointer-events-auto inline-flex max-w-[min(520px,calc(100vw-32px))] cursor-pointer select-none items-center gap-2 rounded-full border bg-card/98 px-3.5 py-1.5 text-[12px] tx-fast hover:bg-card',
            hasFailed
              ? 'border-destructive/40 text-destructive hover:border-destructive/60'
              : 'border-border/85 text-foreground hover:border-emphasis/45',
          )}
        >
          {allDone ? (
            <Check
              data-slot="plan-all-done-icon"
              className="size-3.5 shrink-0 text-emphasis"
              strokeWidth={2.2}
            />
          ) : hasFailed && inProgressCount === 0 ? (
            <AlertCircle
              data-slot="plan-failed-icon"
              className="size-3.5 shrink-0 text-destructive"
              strokeWidth={2}
            />
          ) : allSkipped ? (
            <Minus
              data-slot="plan-skipped-icon"
              className="size-3.5 shrink-0 text-muted-foreground"
              strokeWidth={2}
            />
          ) : (
            <span
              data-slot="plan-running-dot"
              aria-hidden="true"
              className={cn(
                'size-2 shrink-0 rounded-full dot-running',
                hasFailed ? 'bg-destructive' : 'bg-primary',
              )}
            />
          )}

          <span
            className={cn(
              'shrink-0 font-medium',
              hasFailed ? 'text-destructive' : 'text-foreground/90',
            )}
          >
            {t('plan.shortLabel')}
          </span>

          <span
            data-slot="plan-current-summary"
            className={cn('truncate', hasFailed ? 'text-destructive/90' : 'text-muted-foreground')}
            title={summaryText}
          >
            {summaryText}
          </span>

          {!allSkipped ? (
            <span
              data-slot="plan-progress-count"
              className={cn(
                'shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[10.5px] tabular',
                hasFailed
                  ? 'bg-destructive/10 text-destructive'
                  : 'bg-muted text-foreground/85',
              )}
            >
              {doneCount}/{totalCount}
            </span>
          ) : null}

          <ChevronDown
            className={cn(
              'size-3.5 shrink-0 transition-transform duration-150',
              hasFailed ? 'text-destructive/80' : 'text-muted-foreground',
              open && 'rotate-180',
            )}
            strokeWidth={1.75}
          />
        </Popover.Trigger>

        <Popover.Portal>
          <Popover.Positioner
            side="bottom"
            align="center"
            sideOffset={8}
            collisionPadding={12}
            className="z-[var(--z-popover)] outline-none"
          >
            <Popover.Popup
              data-slot="floating-plan-popover"
              className="popover-glass w-[min(440px,calc(100vw-24px))] rounded-xl border border-border p-3.5 text-[12.5px] text-popover-foreground outline-none select-none"
            >
              <FloatingPlanListContent
                entries={entries}
                doneCount={doneCount}
                totalCount={totalCount}
                allDone={allDone}
                hasFailed={hasFailed}
                allSkipped={allSkipped}
                explanation={explanation}
              />
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
});

const PLAN_PILL_HOVER_OPEN_DELAY_MS = 240;
const PLAN_PILL_HOVER_CLOSE_DELAY_MS = 180;

/**
 * `[Renderer]` 位于输入舱底栏左下角（`SessionContextStrip` 左侧）的轻盈执行计划胶囊（`design/0075`）。
 *
 * @remarks
 * 将常驻型执行计划从输入舱顶沿 `ComposerDockedRim` 剥离至底栏左下角，与右下角剩余额度/上下文胶囊对称呼应：
 * - **同源胶囊设计**：`h-6 rounded-full` 紧凑胶囊，呈现五态指示标（进行中呼吸点 / 全部完成对勾 / 失败警示 / 已跳过横杠）、
 *   `计划` 短标、可弹性截断的当前步摘要与等宽进度计数 `done/total`，窗口收窄时优先截断摘要绝不挤压右侧额度区；
 * - **同源悬停预览 + 点击固定**：鼠标悬停 `240ms` 后向上弹出 `composer-baseui-popup popover-glass` 完整步骤清单，
 *   移入浮卡保持常亮、移出 `180ms` 自动关闭；悬停中点击直接升格为点击固定不误关，点击外部或按 `Escape` 收起；
 * - **遮挡广播与 Hook 顺序合规**：开合同步广播 `useUiStore.getState().setPopoverOpen`，所有 Hook 声明在早期 `return` 之前。
 */
export const ContextStripPlanPill = React.memo(function ContextStripPlanPill({
  entries,
  explanation,
  open: controlledOpen,
  onOpenChange,
  className,
}: ContextStripPlanPillProps) {
  const { t } = useAppTranslation('chat');
  const [pinnedOpen, setPinnedOpen] = React.useState(false);
  const [hoverOpen, setHoverOpen] = React.useState(false);
  const isControlled = controlledOpen !== undefined;
  const panelOpen = isControlled ? controlledOpen : pinnedOpen || hoverOpen;

  const pinnedOpenRef = React.useRef(pinnedOpen);
  const hoverOpenRef = React.useRef(hoverOpen);
  pinnedOpenRef.current = pinnedOpen;
  hoverOpenRef.current = hoverOpen;
  const popoverWasOpenRef = React.useRef(false);
  const hoverOpenTimerRef = React.useRef<number | null>(null);
  const hoverCloseTimerRef = React.useRef<number | null>(null);

  const clearHoverTimers = React.useCallback(() => {
    if (typeof window === 'undefined') return;
    if (hoverOpenTimerRef.current !== null) {
      window.clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }, []);

  const syncPopoverOcclusion = React.useCallback((nextOpen: boolean) => {
    if (popoverWasOpenRef.current !== nextOpen) {
      popoverWasOpenRef.current = nextOpen;
      useUiStore.getState().setPopoverOpen(nextOpen);
    }
  }, []);

  React.useEffect(() => {
    syncPopoverOcclusion(panelOpen && entries.length > 0);
  }, [entries.length, panelOpen, syncPopoverOcclusion]);

  React.useEffect(() => {
    return () => {
      clearHoverTimers();
      if (popoverWasOpenRef.current) {
        popoverWasOpenRef.current = false;
        useUiStore.getState().setPopoverOpen(false);
      }
    };
  }, [clearHoverTimers]);

  // 当计划条目被清空时主动复位计时器、展开态与遮挡计数
  React.useEffect(() => {
    if (entries.length === 0) {
      clearHoverTimers();
      if (!isControlled) {
        setPinnedOpen(false);
        setHoverOpen(false);
      }
      syncPopoverOcclusion(false);
    }
  }, [clearHoverTimers, entries.length, isControlled, syncPopoverOcclusion]);

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean, eventDetails?: { readonly reason?: string }) => {
      clearHoverTimers();
      if (isControlled) {
        onOpenChange?.(nextOpen);
        return;
      }
      if (nextOpen) {
        setPinnedOpen(true);
        setHoverOpen(false);
        onOpenChange?.(true);
        return;
      }
      if (
        eventDetails?.reason === 'trigger-press' &&
        hoverOpenRef.current &&
        !pinnedOpenRef.current
      ) {
        // 悬停预览态下点击触发器：直接升格为点击固定而不误关闭
        setPinnedOpen(true);
        setHoverOpen(false);
        onOpenChange?.(true);
        return;
      }
      setPinnedOpen(false);
      setHoverOpen(false);
      onOpenChange?.(false);
    },
    [clearHoverTimers, isControlled, onOpenChange],
  );

  const handleHoverEnterTrigger = React.useCallback(() => {
    if (isControlled || typeof window === 'undefined') return;
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
    if (pinnedOpenRef.current || hoverOpenRef.current) return;
    if (hoverOpenTimerRef.current !== null) return;
    hoverOpenTimerRef.current = window.setTimeout(() => {
      hoverOpenTimerRef.current = null;
      if (!pinnedOpenRef.current) {
        setHoverOpen(true);
        onOpenChange?.(true);
      }
    }, PLAN_PILL_HOVER_OPEN_DELAY_MS);
  }, [isControlled, onOpenChange]);

  const handleHoverEnterPopup = React.useCallback(() => {
    if (isControlled || typeof window === 'undefined') return;
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }, [isControlled]);

  const handleHoverLeave = React.useCallback(() => {
    if (isControlled || typeof window === 'undefined') return;
    if (hoverOpenTimerRef.current !== null) {
      window.clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
    if (pinnedOpenRef.current || !hoverOpenRef.current) return;
    hoverCloseTimerRef.current = window.setTimeout(() => {
      hoverCloseTimerRef.current = null;
      if (!pinnedOpenRef.current) {
        setHoverOpen(false);
        onOpenChange?.(false);
      }
    }, PLAN_PILL_HOVER_CLOSE_DELAY_MS);
  }, [isControlled, onOpenChange]);

  const summary = React.useMemo(() => summarizePlanEntries(entries), [entries]);
  const { doneCount, totalCount, entryCount, inProgressCount, allDone, allSkipped, hasFailed } =
    summary;

  if (entryCount === 0) {
    return null;
  }

  const summaryText = formatCollapsedPlanSummary(summary, t);
  const isFailedTone = hasFailed && inProgressCount === 0;
  const surfaceClass = hasFailed
    ? 'bg-destructive/10 text-destructive hover:bg-destructive/16'
    : 'bg-foreground/[0.045] text-muted-foreground hover:bg-accent/75 hover:text-foreground';
  const triggerAriaLabel = allSkipped
    ? `${t('plan.title')} · ${summaryText}`
    : `${t('plan.title')} · ${summaryText} · ${doneCount}/${totalCount}`;

  return (
    <Popover.Root open={panelOpen} onOpenChange={handleOpenChange}>
      <Popover.Trigger
        type="button"
        data-slot="context-strip-plan-trigger"
        data-plan-completed={allDone ? 'true' : 'false'}
        data-plan-failed={hasFailed ? 'true' : undefined}
        data-plan-skipped={allSkipped ? 'true' : undefined}
        data-plan-open={panelOpen ? 'true' : 'false'}
        aria-label={triggerAriaLabel}
        title={summaryText}
        onMouseEnter={handleHoverEnterTrigger}
        onMouseLeave={handleHoverLeave}
        className={cn(
          'inline-flex h-6 min-w-0 max-w-full cursor-pointer select-none items-center gap-1.5 rounded-full px-2.5 text-[11.5px] tabular tx-fast',
          surfaceClass,
          className,
        )}
      >
        {allDone ? (
          <Check
            data-slot="context-strip-plan-all-done-icon"
            className="size-3 shrink-0 text-emphasis"
            strokeWidth={2.2}
            aria-hidden="true"
          />
        ) : isFailedTone ? (
          <AlertCircle
            data-slot="context-strip-plan-failed-icon"
            className="size-3 shrink-0 text-destructive"
            strokeWidth={2}
            aria-hidden="true"
          />
        ) : allSkipped ? (
          <Minus
            data-slot="context-strip-plan-skipped-icon"
            className="size-3 shrink-0 text-muted-foreground"
            strokeWidth={2}
            aria-hidden="true"
          />
        ) : (
          <span
            data-slot="context-strip-plan-running-dot"
            aria-hidden="true"
            className={cn(
              'size-1.5 shrink-0 rounded-full dot-running',
              hasFailed ? 'bg-destructive' : 'bg-primary',
            )}
          />
        )}

        <span
          className={cn(
            'shrink-0 font-medium',
            hasFailed ? 'text-destructive' : 'text-foreground/85',
          )}
        >
          {t('plan.shortLabel')}
        </span>

        <span className="shrink-0 opacity-45" aria-hidden="true">
          ·
        </span>

        <span data-slot="context-strip-plan-summary" className="min-w-0 truncate">
          {summaryText}
        </span>

        {!allSkipped ? (
          <span
            data-slot="context-strip-plan-progress"
            className={cn(
              'shrink-0 font-mono text-[11px] font-medium tabular',
              hasFailed ? 'text-destructive' : 'text-foreground/80',
            )}
          >
            {doneCount}/{totalCount}
          </span>
        ) : null}
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Positioner
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className="z-[var(--z-popover)] outline-none"
        >
          <Popover.Popup
            role="dialog"
            aria-label={t('plan.title')}
            data-slot="context-strip-plan-popover"
            onMouseEnter={handleHoverEnterPopup}
            onMouseLeave={handleHoverLeave}
            className="composer-baseui-popup popover-glass max-h-[min(420px,calc(100svh-140px))] w-[min(400px,calc(100vw-24px))] overflow-y-auto rounded-2xl border border-[var(--popover-border)] p-3.5 text-[12px] text-popover-foreground shadow-[var(--shadow-float-panel)] outline-none select-none"
          >
            <FloatingPlanListContent
              entries={entries}
              doneCount={doneCount}
              totalCount={totalCount}
              allDone={allDone}
              hasFailed={hasFailed}
              allSkipped={allSkipped}
              explanation={explanation}
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
});

/**
 * `[Renderer]` 停靠于输入卡片顶沿的向上展开式执行计划轨（`design/0075`）。
 *
 * @remarks
 * 承接会话执行计划展示，避免再在顶沿与时间轴内嵌审批卡重复堆叠状态条：
 * - 收起态仅占单行紧凑高度，展示「计划 · 当前步摘要 | done/total」；
 * - 点击顶沿条或触发器时在输入卡片正上方平滑展开完整编号清单（复用 {@link FloatingPlanListContent}），支持按 `Escape` 收起；
 * - 无计划条目时零高度隐藏。
 */
export const DockedPlanRimBar = React.memo(function DockedPlanRimBar({
  entries,
  explanation,
  open: controlledOpen,
  onOpenChange,
  bare = false,
  className,
}: DockedPlanRimBarProps) {
  const { t } = useAppTranslation('chat');
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (!isControlled) {
        setUncontrolledOpen(nextOpen);
      }
      onOpenChange?.(nextOpen);
    },
    [isControlled, onOpenChange],
  );

  React.useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        handleOpenChange(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [handleOpenChange, open]);

  const summary = React.useMemo(() => summarizePlanEntries(entries), [entries]);
  const { doneCount, totalCount, entryCount, inProgressCount, allDone, allSkipped, hasFailed } =
    summary;

  if (entryCount === 0) {
    return null;
  }

  const summaryText = formatCollapsedPlanSummary(summary, t);

  const innerContent = (
    <>
      <VelvetCollapse open={open} lazyMount>
        <DockedRimBody data-slot="docked-plan-body">
          <FloatingPlanListContent
            entries={entries}
            doneCount={doneCount}
            totalCount={totalCount}
            allDone={allDone}
            hasFailed={hasFailed}
            allSkipped={allSkipped}
            explanation={explanation}
          />
        </DockedRimBody>
      </VelvetCollapse>

      <DockedRimTrigger
        data-slot="docked-plan-trigger"
        aria-expanded={open}
        onClick={() => handleOpenChange(!open)}
      >
        <span className="flex min-w-0 items-center gap-2">
          {allDone ? (
            <Check
              data-slot="docked-plan-all-done-icon"
              className="size-3.5 shrink-0 text-emphasis"
              strokeWidth={2.2}
              aria-hidden="true"
            />
          ) : hasFailed && inProgressCount === 0 ? (
            <AlertCircle
              data-slot="docked-plan-failed-icon"
              className="size-3.5 shrink-0 text-destructive"
              strokeWidth={2}
              aria-hidden="true"
            />
          ) : allSkipped ? (
            <Minus
              data-slot="docked-plan-skipped-icon"
              className="size-3.5 shrink-0 text-muted-foreground"
              strokeWidth={2}
              aria-hidden="true"
            />
          ) : (
            <span
              data-slot="docked-plan-running-dot"
              aria-hidden="true"
              className={cn(
                'size-1.5 shrink-0 rounded-full dot-running',
                hasFailed ? 'bg-destructive' : 'bg-primary',
              )}
            />
          )}
          <span
            className={cn(
              'shrink-0 font-medium',
              hasFailed ? 'text-destructive' : 'text-foreground/90',
            )}
          >
            {t('plan.shortLabel')}
          </span>
          <span className="text-muted-foreground/55" aria-hidden="true">
            ·
          </span>
          <span
            data-slot="docked-plan-current-summary"
            className={cn(
              'min-w-0 truncate',
              hasFailed ? 'text-destructive/90' : 'text-muted-foreground',
            )}
            title={summaryText}
          >
            {summaryText}
          </span>
        </span>

        <span className="flex shrink-0 items-center gap-2">
          {!allSkipped ? (
            <span
              data-slot="docked-plan-progress-count"
              className={cn(
                'rounded-full px-1.5 py-0.5 font-mono text-[10.5px] leading-none tabular',
                hasFailed
                  ? 'bg-destructive/10 text-destructive'
                  : 'bg-background/80 text-foreground/85',
              )}
            >
              {doneCount}/{totalCount}
            </span>
          ) : null}
          <ChevronUp
            className={cn(
              'size-3.5 shrink-0 transition-transform duration-150',
              hasFailed ? 'text-destructive/80' : 'text-muted-foreground',
              open && 'rotate-180',
            )}
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </span>
      </DockedRimTrigger>
    </>
  );

  if (bare) {
    return (
      <div
        data-slot="docked-plan-rim-bar"
        data-plan-open={open ? 'true' : 'false'}
        data-plan-completed={allDone ? 'true' : 'false'}
        data-plan-failed={hasFailed ? 'true' : undefined}
        data-plan-skipped={allSkipped ? 'true' : undefined}
        className={className}
      >
        {innerContent}
      </div>
    );
  }

  return (
    <DockedRim
      data-slot="docked-plan-rim-bar"
      data-plan-open={open ? 'true' : 'false'}
      data-plan-completed={allDone ? 'true' : 'false'}
      data-plan-failed={hasFailed ? 'true' : undefined}
      data-plan-skipped={allSkipped ? 'true' : undefined}
      className={className}
    >
      {innerContent}
    </DockedRim>
  );
});
