import * as React from 'react';
import { AlertCircle, History, Redo2, Undo2 } from 'lucide-react';
import { AsyncActionButton, EmptyState } from '@/components/common';
import { evaluateHarnessFeature } from '@/entities/harness/capabilities';
import { formatRelativeTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link CheckpointsTab} 组件属性。
 */
export interface CheckpointsTabProps {
  /** 可选附加根容器类名。 */
  className?: string;
}

// ==============================
// 私有内部运行态类型
// ==============================

// 根据已提交会话回合提炼的检查点时间线节点结构
interface CheckpointEntry {
  readonly id: string;              // 对应会话回合唯一 ID（turnId）
  readonly index: number;           // 顺序递增的检查点编号
  readonly label: string;           // 展示标签（如 #cp-01 · 文件或工具名）
  readonly summary: string;         // 写入或执行工具调用数量摘要
  readonly timestampUnixMs: number; // 回合完成或开始的 Unix 毫秒时间戳
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 工作区检查器中的会话级 `/undo` 与 `/redo` 检查点时间线标签页。
 *
 * @remarks
 * 能力评估与降级契约：
 * - 通过 `evaluateHarnessFeature(..., 'checkpointUndo')` 检查当前激活 Harness 是否支持会话级快照回滚；
 * - 当当前引擎不支持 `checkpointUndo` 时，以诚实降级横幅说明原因并禁用 `/undo` 与 `/redo` 操作按钮；
 * - 提交 `/undo` 或 `/redo` 斜杠命令后展示内核反馈状态（区分 `COMMAND_ACK_STATUS_REJECTED` 与提交成功），并在无写入型回合时展示空态引导。
 *
 * @param props - 组件属性 {@link CheckpointsTabProps}
 * @returns 检查点时间线视图元素
 */
export const CheckpointsTab: React.FC<CheckpointsTabProps> = ({ className }) => {
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const session = useSessionStore((s) => s.view.session);
  const committedTurns = useSessionStore((s) => s.committedTurns);
  const sessionCaps = useSessionStore((s) => s.view.capabilities);
  const sendCommand = useSessionStore((s) => s.sendCommand);
  const harnesses = useConnectionStore((s) => s.connection.harnesses);

  const [feedback, setFeedback] = React.useState<{ kind: 'ok' | 'error'; text: string } | null>(
    null,
  );

  const activeHarness = React.useMemo(
    () => harnesses.find((h) => h.kind === session?.harnessKind) ?? null,
    [harnesses, session?.harnessKind],
  );

  const undoEval = React.useMemo(
    () => evaluateHarnessFeature(activeHarness ?? sessionCaps, 'checkpointUndo'),
    [activeHarness, sessionCaps],
  );

  // 从已提交回合中提取包含文件写入、命令执行或 Git 提交的工具步骤作为可见检查点里程碑
  const checkpoints = React.useMemo<CheckpointEntry[]>(() => {
    const entries: CheckpointEntry[] = [];
    let seq = 0;

    for (const turn of committedTurns) {
      const editTools = turn.items.filter(
        (item) =>
          item.kind === 'tool_call' &&
          (item.activity.verb === 'edit' ||
            item.activity.verb === 'exec' ||
            item.activity.verb === 'git_commit'),
      );
      if (editTools.length === 0) continue;

      seq += 1;
      const firstTool = editTools[0];
      const targetText =
        firstTool.kind === 'tool_call'
          ? firstTool.activity.filePath || firstTool.activity.target || firstTool.toolName
          : '文件系统快照';

      entries.push({
        id: turn.turnId,
        index: seq,
        label: `#cp-${String(seq).padStart(2, '0')} · ${targetText}`,
        summary: `包含 ${editTools.length} 项写入/执行步骤`,
        timestampUnixMs: turn.settledUnixMs ?? turn.startedUnixMs,
      });
    }

    return entries.reverse();
  }, [committedTurns]);

  const undoCount = session?.undoCount ?? checkpoints.length;
  const canInvokeUndo = Boolean(activeSessionId) && undoEval.supported;

  const runSlashCheckpoint = async (name: 'undo' | 'redo') => {
    if (!activeSessionId || !undoEval.supported) return;
    setFeedback(null);
    try {
      const resp = await sendCommand({
        sessionId: activeSessionId,
        slashCommand: {
          name,
          rawInput: `/${name}`,
        },
      });
      if (resp.status === 'COMMAND_ACK_STATUS_REJECTED') {
        setFeedback({
          kind: 'error',
          text: resp.message || `/${name} 指令被内核拒绝`,
        });
      } else {
        setFeedback({
          kind: 'ok',
          text:
            resp.message ||
            (name === 'undo' ? '已提交 /undo 检查点回滚请求' : '已提交 /redo 重做请求'),
        });
      }
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    }
  };

  return (
    <div className={cn('space-y-3.5', className)}>
      {/* 当 Harness 缺少 checkpointUndo 能力时展示诚实降级说明条 */}
      {!undoEval.supported ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-border bg-muted/55 px-3 py-2.5 text-[12.5px] leading-relaxed text-muted-foreground"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber" strokeWidth={1.75} />
          <span>
            {undoEval.reason || '当前 Harness 不支持会话级 /undo 检查点回滚，相关操作已置灰。'}
          </span>
        </div>
      ) : null}

      {/* 快捷 /undo 与 /redo 操作栏 */}
      <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2">
        <div className="text-[12.5px] text-muted-foreground">
          可回退点：<span className="font-mono font-medium text-foreground tabular">{undoCount}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <AsyncActionButton
            variant="outline"
            size="sm"
            className="h-7 px-2.5 text-[12px]"
            disabled={!canInvokeUndo || undoCount === 0}
            title={!undoEval.supported ? undoEval.reason ?? '当前引擎不支持 /undo' : '回退到上一检查点'}
            onClick={() => runSlashCheckpoint('undo')}
          >
            <Undo2 className="size-3.5" strokeWidth={1.75} />
            /undo
          </AsyncActionButton>
          <AsyncActionButton
            variant="outline"
            size="sm"
            className="h-7 px-2.5 text-[12px]"
            disabled={!canInvokeUndo}
            title={!undoEval.supported ? undoEval.reason ?? '当前引擎不支持 /redo' : '重做最近回退'}
            onClick={() => runSlashCheckpoint('redo')}
          >
            <Redo2 className="size-3.5" strokeWidth={1.75} />
            /redo
          </AsyncActionButton>
        </div>
      </div>

      {feedback ? (
        <div
          className={cn(
            'rounded-lg border px-3 py-2 text-[12px]',
            feedback.kind === 'error'
              ? 'border-destructive/30 bg-destructive/8 text-destructive'
              : 'border-primary/30 bg-primary/8 text-primary',
          )}
        >
          {feedback.text}
        </div>
      ) : null}

      {checkpoints.length === 0 ? (
        <EmptyState
          compact
          bordered
          icon={<History className="size-4" strokeWidth={1.75} />}
          title={activeSessionId ? '本会话暂无检查点快照' : '尚未选中会话'}
          description={
            undoEval.supported
              ? '当 Agent 完成文件修改或执行步骤后，将自动在此记录可回退的检查点时间线。'
              : '切换至支持检查点的 Harness（如 BambooHarness）即可体验会话级快照回滚。'
          }
        />
      ) : (
        <div className={cn('space-y-2', !undoEval.supported && 'opacity-55')}>
          {checkpoints.map((cp, idx) => (
            <div
              key={cp.id}
              className="rounded-lg border border-border bg-card p-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-mono text-[12.5px] font-medium text-foreground">
                  {cp.label}
                </span>
                {idx === 0 ? (
                  <AsyncActionButton
                    variant="outline"
                    size="sm"
                    className="h-6 shrink-0 px-2 font-mono text-[11.5px]"
                    disabled={!canInvokeUndo}
                    onClick={() => runSlashCheckpoint('undo')}
                  >
                    /undo
                  </AsyncActionButton>
                ) : null}
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 text-[12px] text-muted-foreground">
                <span>{cp.summary}</span>
                <span className="shrink-0 tabular">{formatRelativeTime(cp.timestampUnixMs)}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
CheckpointsTab.displayName = 'CheckpointsTab';
