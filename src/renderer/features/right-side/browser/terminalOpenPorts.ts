/**
 * `[Renderer]` 从当前会话与工作区运行中终端任务推导实时开放端口列表（供右侧浏览器面板快捷打开）。
 *
 * @remarks
 * 本模块仅包含确定性纯函数，复用 `selectMergedTasksForContext` 与 `extractPreviewPortFromCommand`，
 * 仅纳入 `status === 'TASK_STATUS_RUNNING'` 的活跃进程，彻底替代静态硬编码的常用端口预设。
 */

import type { BackgroundTaskSummary__Output } from '@shared/types/index';
import { extractPreviewPortFromCommand } from '@/entities/live-overview/selectors';
import { normalizeAllowedBrowserUrl } from '@/stores/browser.store';
import { selectMergedTasksForContext } from '@/stores/terminal.store';

// ==============================
// 导出开放端口条目类型与纯选择器
// ==============================

/** 单个可一键在内置浏览器打开的运行中终端开放端口条目。 */
export interface TerminalOpenPortEntry {
  /** 端口号字符串（如 `'5173'`）。 */
  readonly port: string;
  /** 可直接交由内置浏览器导航的规范本地 URL（已将 `0.0.0.0` 归一为 `localhost`）。 */
  readonly url: string;
  /** 展示在端口右侧的精简进程/命令标识。 */
  readonly label: string;
  /** 来源后台任务 ID。 */
  readonly taskId: string;
}

/** 计算实时终端开放端口所需的只读输入快照。 */
export interface SelectTerminalOpenPortsInput {
  readonly tasks: readonly BackgroundTaskSummary__Output[];
  readonly sessionTasksBySessionId: Readonly<
    Record<string, readonly BackgroundTaskSummary__Output[]>
  >;
  readonly detectedLocalUrls: Readonly<Record<string, string>>;
  readonly sessionId?: string | null;
  readonly workspaceRoot?: string | null;
  readonly maxItems?: number;
}

const DEFAULT_MAX_TERMINAL_PORTS = 6;

/**
 * 聚合当前会话及工作区中处于运行态（`TASK_STATUS_RUNNING`）且可识别端口的终端任务，
 * 按端口号去重并返回可直接点击打开的实时开放端口列表。
 */
export function selectRunningTerminalOpenPorts(
  input: SelectTerminalOpenPortsInput,
): TerminalOpenPortEntry[] {
  const merged = selectMergedTasksForContext(
    {
      tasks: [...input.tasks],
      sessionTasksBySessionId: Object.fromEntries(
        Object.entries(input.sessionTasksBySessionId).map(([k, v]) => [k, [...v]]),
      ),
    },
    input.sessionId,
    input.workspaceRoot || undefined,
  );

  const byPort = new Map<string, { entry: TerminalOpenPortEntry; hasDetectedUrl: boolean }>();

  for (const task of merged) {
    if (task.status !== 'TASK_STATUS_RUNNING') continue;
    const detected =
      (task.detectedLocalUrl || '').trim() || (input.detectedLocalUrls[task.taskId] || '').trim();
    const port = extractPreviewPortFromCommand(detected || task.command || '');
    if (!port) continue;

    const url = normalizeTerminalPreviewUrl(detected, port);
    const label = deriveTerminalPortLabel(task);
    const candidate = {
      entry: {
        port,
        url,
        label,
        taskId: task.taskId,
      },
      hasDetectedUrl: Boolean(detected),
    };

    const existing = byPort.get(port);
    if (!existing || (!existing.hasDetectedUrl && candidate.hasDetectedUrl)) {
      byPort.set(port, candidate);
    }
  }

  const limit = input.maxItems ?? DEFAULT_MAX_TERMINAL_PORTS;
  return Array.from(byPort.values())
    .slice(0, Math.max(0, limit))
    .map((item) => item.entry);
}

// ==============================
// 私有 URL 归一化与标签裁剪辅助
// ==============================

function normalizeTerminalPreviewUrl(detected: string, port: string): string {
  if (detected) {
    const normalized = normalizeAllowedBrowserUrl(detected);
    if (normalized) {
      try {
        const parsed = new URL(normalized);
        if (parsed.hostname === '0.0.0.0' || parsed.hostname === '::' || parsed.hostname === '[::]') {
          parsed.hostname = 'localhost';
          return parsed.toString();
        }
        return normalized;
      } catch {
        // 退回默认 localhost 拼接
      }
    }
  }
  return `http://localhost:${port}/`;
}

function deriveTerminalPortLabel(task: BackgroundTaskSummary__Output): string {
  const rawTitle = (task.title || '').trim();
  const rawCommand = (task.command || '').trim();
  const preferred = rawTitle && rawTitle.toLowerCase() !== 'shell' ? rawTitle : rawCommand;
  const cleaned = preferred
    .replace(/^(?:\/bin\/(?:z|ba)?sh|(?:z|ba)?sh)\s+-(?:l|i|c)+\s+['"]?/i, '')
    .replace(/['"]$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'dev server';
  return cleaned.length > 36 ? `${cleaned.slice(0, 35)}…` : cleaned;
}
