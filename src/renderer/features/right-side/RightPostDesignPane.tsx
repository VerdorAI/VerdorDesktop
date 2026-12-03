import * as React from 'react';
import { Lock, RefreshCw } from 'lucide-react';
import { AsyncActionButton } from '@/components/common';
import { cn } from '@/lib/utils';
import { useTerminalStore } from '@/stores/terminal.store';
import { getRightSideModuleMeta } from '@/stores/ui.store';
import { RightModuleIcon } from './RightModuleIcon';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link RightPostDesignPane} 组件属性。
 */
export interface RightPostDesignPaneProps {
  /** 处于「锁定紧凑（locked-compact）」后设计阶段的内置模块标识。 */
  moduleId: 'board' | 'terminal' | 'browser';

  /** 可选附加容器类名。 */
  className?: string;
}

// ==============================
// 私有静态文案配置
// ==============================

// 三个锁定紧凑模块的后设计过渡说明文案映射
const POST_DESIGN_COPY: Record<
  'board' | 'terminal' | 'browser',
  { summary: string; details: readonly string[] }
> = {
  board: {
    summary: '任务与状态看板模块将在后续专项设计中独立收敛，当前按「锁定紧凑」策略运行。', // 看板概述
    details: [
      '切入看板时自动缩回基础宽度，禁止向左弹出 Sheet 遮挡主画布',
      '支持在上下一分二模式中与上方 Git / 文件系统并行常驻',
    ], // 看板约束细节列表
  },
  terminal: {
    summary: '双类后台 PTY 与 Keep-Alive 终端将在后续专项设计中接入，当前展示已有后台任务摘要。', // 终端概述
    details: [
      '锁定紧凑宽度（locked-compact），不触发 Sheet 展开',
      '上下一分二模式下适合停靠于下半区持续观察命令与构建输出',
    ], // 终端约束细节列表
  },
  browser: {
    summary: '内嵌本地预览与调试浏览器槽位将在后续专项设计中完善，当前按「锁定紧凑」策略占位。', // 浏览器概述
    details: [
      '切入浏览器时自动缩回基础宽度，保持底层对话中廊阅读流畅',
      '预留与本地开发服务器预览及页面巡检能力的对接入口',
    ], // 浏览器约束细节列表
  },
};

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 为处于后设计阶段且强制「锁定紧凑」的内置模块（`board` / `terminal` / `browser`）
 * 提供克制的占位视图。
 *
 * @remarks
 * 当 `moduleId === 'terminal'` 时，额外订阅 {@link useTerminalStore} 并以只读方式展示当前活跃的
 * User PTY 与 Agent 后台任务列表及手动刷新入口，同时保持紧凑锁死不触发展开 Sheet。
 *
 * @param props - 组件属性 {@link RightPostDesignPaneProps}
 * @returns 紧凑占位视图元素
 */
export const RightPostDesignPane: React.FC<RightPostDesignPaneProps> = ({
  moduleId,
  className,
}) => {
  const meta = getRightSideModuleMeta(moduleId);
  const copy = POST_DESIGN_COPY[moduleId];

  const tasks = useTerminalStore((s) => s.tasks);
  const activeTaskId = useTerminalStore((s) => s.activeTaskId);
  const refreshTasks = useTerminalStore((s) => s.refreshTasks);

  return (
    <div
      data-slot={`right-post-design-${moduleId}`}
      className={cn('flex min-h-0 flex-1 flex-col space-y-3 overflow-y-auto p-3.5', className)}
    >
      {/* 模块头部标识条 */}
      <div className="flex shrink-0 items-center justify-between gap-2 rounded-xl border border-border bg-muted/45 px-3 py-2 text-[12px]">
        <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
          <RightModuleIcon moduleId={moduleId} className="size-3.5 shrink-0 text-primary" />
          <span className="truncate">{meta.label}</span>
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
            <Lock className="size-2.5" strokeWidth={1.75} aria-hidden="true" />
            <span>锁定紧凑</span>
          </span>
          <span className="rounded border border-border bg-background px-1.5 py-0.5 text-[10px] text-muted-foreground">
            后设计
          </span>
        </div>
      </div>

      {/* 当模块为 terminal 时挂载 terminalStore 实时后台任务只读摘要 */}
      {moduleId === 'terminal' ? (
        <div className="space-y-2 rounded-xl border border-border bg-background/60 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-foreground">
              后台任务摘要{' '}
              <span className="font-mono text-[11px] font-normal text-muted-foreground tabular">
                ({tasks.length})
              </span>
            </span>
            <AsyncActionButton
              variant="ghost"
              size="icon-sm"
              aria-label="刷新后台终端任务"
              title="刷新后台任务"
              onClick={async () => {
                await refreshTasks();
              }}
            >
              <RefreshCw className="size-3.5" strokeWidth={1.75} />
            </AsyncActionButton>
          </div>

          {tasks.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-card/50 px-3 py-3 text-center text-[11.5px] text-muted-foreground">
              当前暂无活跃的 User PTY 或 Agent 后台任务
            </div>
          ) : (
            <div className="space-y-1.5">
              {tasks.map((task) => {
                const isRunning = task.status === 'TASK_STATUS_RUNNING';
                const isActive = task.taskId === activeTaskId;
                return (
                  <div
                    key={task.taskId}
                    className={cn(
                      'flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-[12px]',
                      isActive
                        ? 'border-primary/40 bg-accent/60'
                        : 'border-border bg-card/80',
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={cn(
                          'size-1.5 shrink-0 rounded-full',
                          isRunning ? 'bg-primary dot-running' : 'bg-muted-foreground/50',
                        )}
                      />
                      <div className="min-w-0">
                        <div className="truncate font-mono text-[11.5px] font-medium text-foreground">
                          {task.title || task.command || task.taskId}
                        </div>
                        <div className="truncate text-[10.5px] text-muted-foreground">
                          {task.scope === 'TASK_SCOPE_SESSION' ? 'Agent PTY' : 'User PTY'}
                          {task.cols > 0 && task.rows > 0 ? ` · ${task.cols}×${task.rows}` : ''}
                        </div>
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground tabular">
                      {isRunning ? '运行中' : `exit ${task.exitCode}`}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : null}

      {/* 后设计阶段策略说明卡 */}
      <div className="space-y-2.5 rounded-xl border border-dashed border-border bg-background/50 p-3.5 text-[12px]">
        <p className="leading-relaxed text-foreground/90">{copy.summary}</p>
        <ul className="space-y-1.5 text-[11.5px] leading-relaxed text-muted-foreground">
          {copy.details.map((line) => (
            <li key={line} className="flex items-start gap-2">
              <span className="mt-1.5 size-1 shrink-0 rounded-full bg-primary/70" />
              <span>{line}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};
RightPostDesignPane.displayName = 'RightPostDesignPane';
