/**
 * `[Renderer]` 工作区独立检查器「检查点」标签页（双向回退、文件差异审阅与能力降级提示，对应 `design/0040`、`design/0043`）。
 */

import * as React from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  FileCode2,
  History,
  Loader2,
  MessageSquareText,
  Redo2,
  RotateCcw,
  Undo2,
} from 'lucide-react';
import {
  extractStructuredErrorReason,
  type CheckpointFileChange__Output,
  type RollbackMode,
  type TurnCheckpointSummary__Output,
} from '@shared/types/index';
import { AsyncActionButton, DiffViewer, EmptyState } from '@/components/common';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatRelativeTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { getVerdorClient } from '@/platform';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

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
// 私有格式化辅助
// ==============================

function formatCheckpointFileDisplay(file: CheckpointFileChange__Output): string {
  const alias = file.mountAlias.trim();
  if (!alias || alias === 'root') {
    return file.path;
  }
  return `${alias}/${file.path}`;
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 右侧协作栏与工作区检查器中的会话检查点审阅、Unified Diff 预览与三模态回退面板（`design/0043`）。
 *
 * @remarks
 * - 直接对接 `SessionService.ListTurnCheckpoints` 与 `SessionService.GetTurnCheckpointDiff`（零外部进程唤醒）；
 * - 点击任意检查点或其下变更文件时，内联挂载统一 Lezer 语法高亮的 {@link DiffViewer} 对比检查点相对当前磁盘的差异；
 * - 支持「回退对话与文件」「仅回退对话」「仅还原文件」与对称「恢复回退」，并在检测到对话后外部手动修改时弹出轻量确认框。
 */
export const CheckpointsTab: React.FC<CheckpointsTabProps> = ({ className }) => {
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const session = useSessionStore((s) => s.view.session);
  const committedTurns = useSessionStore((s) => s.committedTurns);
  const hasActiveTurn = useSessionStore((s) => Boolean(s.activeTurn));
  const pendingApprovalsCount = useSessionStore((s) => s.view.pendingApprovals.length);
  const sessionCaps = useSessionStore(
    (s) => s.view.capabilities ?? s.view.session?.harnessCapabilities ?? null,
  );
  const rollbackSession = useSessionStore((s) => s.rollbackSession);
  const redoSession = useSessionStore((s) => s.redoSession);

  const selectedCheckpointTurnId = useWorkspaceStore((s) => s.selectedCheckpointTurnId);
  const checkpointRevision = useWorkspaceStore((s) => s.checkpointRevision);

  const [loadingList, setLoadingList] = React.useState(false);
  const [checkpoints, setCheckpoints] = React.useState<readonly TurnCheckpointSummary__Output[]>(
    [],
  );
  const [driftFiles, setDriftFiles] = React.useState<readonly string[]>([]);
  const [expandedTurnId, setExpandedTurnId] = React.useState<string | null>(null);
  const [selectedFileKey, setSelectedFileKey] = React.useState<{
    readonly mountKey: string;
    readonly path: string;
  } | null>(null);
  const [loadingDiff, setLoadingDiff] = React.useState(false);
  const [diffText, setDiffText] = React.useState('');
  const [diffTruncated, setDiffTruncated] = React.useState(false);
  const [diffBinary, setDiffBinary] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{ kind: 'ok' | 'error'; text: string } | null>(
    null,
  );
  const [pendingDriftAction, setPendingDriftAction] = React.useState<{
    readonly targetTurnId?: string;
    readonly steps?: number;
    readonly mode: RollbackMode;
  } | null>(null);
  const [confirmingForce, setConfirmingForce] = React.useState(false);

  const supportsConv = Boolean(sessionCaps?.supportsConversationRollback);
  const supportsFiles = Boolean(sessionCaps?.supportsCheckpointUndo);
  const supportsAny = supportsConv || supportsFiles;
  const isIdle = Boolean(activeSessionId) && !hasActiveTurn && pendingApprovalsCount === 0;

  // 按 turnId 提取用户发言首行摘要，便于辨识每个检查点对应的对话节点。
  const turnPromptById = React.useMemo(() => {
    const map = new Map<string, { index: number; prompt: string; timestampUnixMs: number }>();
    committedTurns.forEach((turn, idx) => {
      const firstUser = turn.items.find((i) => i.kind === 'user');
      const rawText = firstUser && firstUser.kind === 'user' ? firstUser.text.trim() : '';
      const oneLine = rawText.replace(/\s+/g, ' ').slice(0, 56);
      map.set(turn.turnId, {
        index: idx + 1,
        prompt: oneLine || `第 ${idx + 1} 轮发言`,
        timestampUnixMs: turn.settledUnixMs ?? turn.startedUnixMs,
      });
    });
    return map;
  }, [committedTurns]);

  // 拉取服务端真实检查点摘要与变更文件清单。
  React.useEffect(() => {
    if (!activeSessionId || !supportsAny) {
      setCheckpoints([]);
      setDriftFiles([]);
      return;
    }
    const client = getVerdorClient();
    if (typeof client.listTurnCheckpoints !== 'function') {
      return;
    }
    let cancelled = false;
    setLoadingList(true);
    void client
      .listTurnCheckpoints({ sessionId: activeSessionId, includeFileList: true })
      .then((resp) => {
        if (cancelled) return;
        const ordered = [...(resp.checkpoints ?? [])].reverse();
        setCheckpoints(ordered);
        setDriftFiles(resp.hasExternalUncommittedDrift ? resp.externalDriftFiles ?? [] : []);
      })
      .catch((err) => {
        if (cancelled) return;
        setFeedback({
          kind: 'error',
          text: err instanceof Error ? err.message : '读取检查点列表失败',
        });
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingList(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeSessionId, checkpointRevision, committedTurns.length, supportsAny]);

  // 响应来自对话时间轴「预览变更」的聚焦跳转。
  React.useEffect(() => {
    if (selectedCheckpointTurnId) {
      setExpandedTurnId(selectedCheckpointTurnId);
      setSelectedFileKey(null);
    }
  }, [selectedCheckpointTurnId]);

  // 展开某个检查点或切换其下具体文件时，拉取相对当前磁盘工作区的 Unified Diff。
  React.useEffect(() => {
    if (!activeSessionId || !expandedTurnId || !supportsFiles) {
      setDiffText('');
      setDiffTruncated(false);
      setDiffBinary(false);
      return;
    }
    const client = getVerdorClient();
    if (typeof client.getTurnCheckpointDiff !== 'function') {
      return;
    }
    let cancelled = false;
    setLoadingDiff(true);
    void client
      .getTurnCheckpointDiff({
        sessionId: activeSessionId,
        turnId: expandedTurnId,
        mountKey: selectedFileKey?.mountKey ?? '',
        relativePath: selectedFileKey?.path ?? '',
        contextLines: 3,
      })
      .then((resp) => {
        if (cancelled) return;
        setDiffText(resp.unifiedDiff ?? '');
        setDiffTruncated(Boolean(resp.truncated));
        setDiffBinary(Boolean(resp.isBinary));
      })
      .catch((err) => {
        if (cancelled) return;
        setDiffText('');
        setFeedback({
          kind: 'error',
          text: err instanceof Error ? err.message : '加载检查点差异失败',
        });
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingDiff(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeSessionId, checkpointRevision, expandedTurnId, selectedFileKey, supportsFiles]);

  const undoCount = session?.undoCount ?? checkpoints.length;
  const redoCount = session?.redoCount ?? 0;
  const rollingBackRef = React.useRef(false);

  const executeRollbackAction = React.useCallback(
    async (
      params: { targetTurnId?: string; steps?: number; mode: RollbackMode },
      force = false,
    ) => {
      if (!activeSessionId || !isIdle || rollingBackRef.current) return;
      rollingBackRef.current = true;
      setFeedback(null);
      try {
        const res = await rollbackSession({
          sessionId: activeSessionId,
          targetTurnId: params.targetTurnId,
          steps: params.steps,
          mode: params.mode,
          force,
        });
        const turns = Math.max(1, res.rolledBackTurns || 1);
        const files = res.restoredFilesCount ?? 0;
        const text =
          params.mode === 'ROLLBACK_MODE_FILES_ONLY'
            ? `已还原 ${files} 个工作区文件，对话记录保持不变`
            : params.mode === 'ROLLBACK_MODE_CONVERSATION_AND_FILES'
              ? `已回退 ${turns} 轮对话并还原 ${files} 个工作区文件`
              : `已回退 ${turns} 轮对话`;
        setFeedback({ kind: 'ok', text });
      } catch (err) {
        const reason = extractStructuredErrorReason(err);
        const msg = err instanceof Error ? err.message : String(err);
        if (
          !force &&
          params.mode !== 'ROLLBACK_MODE_CONVERSATION_ONLY' &&
          (reason === 'WORKSPACE_EXTERNAL_DRIFT' ||
            (!reason && (msg.includes('external edits') || msg.includes('外部手动修改'))))
        ) {
          setPendingDriftAction(params);
          return;
        }
        setFeedback({
          kind: 'error',
          text: err instanceof Error ? err.message : '回退失败',
        });
      } finally {
        rollingBackRef.current = false;
      }
    },
    [activeSessionId, isIdle, rollbackSession],
  );

  const handleQuickUndo = async () => {
    const defaultMode: RollbackMode =
      supportsConv && supportsFiles
        ? 'ROLLBACK_MODE_CONVERSATION_AND_FILES'
        : supportsFiles
          ? 'ROLLBACK_MODE_FILES_ONLY'
          : 'ROLLBACK_MODE_CONVERSATION_ONLY';
    await executeRollbackAction({ steps: 1, mode: defaultMode }, false);
  };

  const handleQuickRedo = async () => {
    if (!activeSessionId || !isIdle) return;
    setFeedback(null);
    try {
      const res = await redoSession({ sessionId: activeSessionId, steps: 1 });
      const turns = Math.max(1, res.redoneTurns || 1);
      const files = res.restoredFilesCount ?? 0;
      const text =
        res.redoneMode === 'ROLLBACK_MODE_FILES_ONLY'
          ? `已恢复回退前的 ${files} 个工作区文件`
          : res.redoneMode === 'ROLLBACK_MODE_CONVERSATION_AND_FILES'
            ? `已恢复 ${turns} 轮对话与 ${files} 个工作区文件`
            : `已恢复最近回退的 ${turns} 轮对话`;
      setFeedback({ kind: 'ok', text });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : '恢复失败',
      });
    }
  };

  const handleConfirmForce = async () => {
    if (!pendingDriftAction || confirmingForce) return;
    setConfirmingForce(true);
    try {
      const action = pendingDriftAction;
      setPendingDriftAction(null);
      await executeRollbackAction(action, true);
    } finally {
      setConfirmingForce(false);
    }
  };

  return (
    <div data-slot="checkpoints-tab" className={cn('space-y-3 p-2 select-none', className)}>
      {!supportsAny ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-border bg-muted/55 px-3 py-2.5 text-[12px] leading-relaxed text-muted-foreground"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber" strokeWidth={1.75} />
          <span>当前对话暂不支持撤销与检查点还原。</span>
        </div>
      ) : null}

      {driftFiles.length > 0 ? (
        <div
          role="status"
          data-slot="checkpoints-external-drift-banner"
          className="flex items-start gap-2 rounded-lg border border-amber/30 bg-amber/8 px-3 py-2 text-[11.5px] leading-relaxed text-foreground"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-amber" strokeWidth={1.75} />
          <span>
            检测到对话结束后有 <span className="font-mono font-medium tabular">{driftFiles.length}</span>{' '}
            个文件被手动修改；还原文件前将先请您确认，且当前修改可随时通过恢复回退找回。
          </span>
        </div>
      ) : null}

      {/* 顶部对称回退与恢复操作栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-2.5 py-2">
        <div className="flex shrink-0 items-center gap-2 text-[11.5px] text-muted-foreground whitespace-nowrap">
          <span>
            可回退 <span className="font-mono font-medium text-foreground tabular">{undoCount}</span>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            可恢复 <span className="font-mono font-medium text-foreground tabular">{redoCount}</span>
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <AsyncActionButton
            variant="outline"
            size="sm"
            data-slot="checkpoints-quick-undo-btn"
            className="h-7 px-2 text-[11.5px] whitespace-nowrap"
            disabled={!isIdle || !supportsAny || undoCount === 0}
            title="回退上一轮修改"
            onClick={handleQuickUndo}
          >
            <Undo2 className="size-3.5" strokeWidth={1.75} />
            回退
          </AsyncActionButton>
          <AsyncActionButton
            variant="outline"
            size="sm"
            data-slot="checkpoints-quick-redo-btn"
            className="h-7 px-2 text-[11.5px] whitespace-nowrap"
            disabled={!isIdle || !supportsAny || redoCount === 0}
            title="恢复最近一次回退"
            onClick={handleQuickRedo}
          >
            <Redo2 className="size-3.5" strokeWidth={1.75} />
            恢复
          </AsyncActionButton>
        </div>
      </div>

      {feedback ? (
        <div
          role="status"
          className={cn(
            'rounded-lg border px-3 py-2 text-[12px]',
            feedback.kind === 'error'
              ? 'border-destructive/30 bg-destructive/8 text-destructive'
              : 'border-emphasis/30 bg-emphasis/8 text-emphasis',
          )}
        >
          {feedback.text}
        </div>
      ) : null}

      {loadingList && checkpoints.length === 0 ? (
        <div className="flex items-center justify-center gap-2 py-8 text-[12px] text-muted-foreground">
          <Loader2 className="size-3.5 spin-slow text-emphasis" strokeWidth={1.75} />
          <span>正在加载检查点…</span>
        </div>
      ) : checkpoints.length === 0 ? (
        <EmptyState
          compact
          bordered
          icon={<History className="size-4" strokeWidth={1.75} />}
          title={activeSessionId ? '当前对话暂无检查点' : '尚未选中对话'}
          description="发送消息或产生文件变更后，可在此预览差异并按需回退对话或还原文件。"
        />
      ) : (
        <div className="space-y-2">
          {checkpoints.map((cp, revIdx) => {
            const meta = turnPromptById.get(cp.turnId);
            const displayIndex = meta?.index ?? checkpoints.length - revIdx;
            const titleText = meta?.prompt ?? `第 ${displayIndex} 轮检查点`;
            const ts = Number(cp.createdUnixMs) || meta?.timestampUnixMs || 0;
            const isExpanded = expandedTurnId === cp.turnId;
            const canBoth = cp.canRollbackConversation && cp.canRollbackFiles && isIdle;
            const canChat = cp.canRollbackConversation && isIdle;
            const canFile = cp.canRollbackFiles && isIdle;

            return (
              <div
                key={cp.turnId}
                data-slot="checkpoint-card"
                data-turn-id={cp.turnId}
                className={cn(
                  'rounded-lg border bg-card p-3 tx-fast',
                  isExpanded ? 'border-emphasis/45' : 'border-border',
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setExpandedTurnId(isExpanded ? null : cp.turnId);
                      setSelectedFileKey(null);
                    }}
                    className="flex min-w-0 flex-1 items-start gap-1.5 text-left cursor-pointer"
                  >
                    {isExpanded ? (
                      <ChevronDown className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                    ) : (
                      <ChevronRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-muted-foreground tabular">
                          #{displayIndex}
                        </span>
                        <span className="truncate text-[12.5px] font-medium text-foreground">
                          {titleText}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                        <span>
                          {cp.cumulativeFilesChanged > 0
                            ? `影响 ${cp.cumulativeFilesChanged} 个文件`
                            : '无文件变更'}
                        </span>
                        {cp.cumulativeFilesChanged > 0 ? (
                          <span className="font-mono tabular">
                            <span className="text-diff-add-fg">+{cp.cumulativeAdditions}</span>
                            <span> / </span>
                            <span className="text-destructive">-{cp.cumulativeDeletions}</span>
                          </span>
                        ) : null}
                        {ts > 0 ? <span className="tabular">· {formatRelativeTime(ts)}</span> : null}
                      </div>
                    </div>
                  </button>
                </div>

                {/* 三模态快捷回退操作组 */}
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2">
                  <button
                    type="button"
                    disabled={!canBoth}
                    onClick={() =>
                      void executeRollbackAction({
                        targetTurnId: cp.turnId,
                        mode: 'ROLLBACK_MODE_CONVERSATION_AND_FILES',
                      })
                    }
                    className="inline-flex h-6 items-center gap-1 rounded-md bg-emphasis/10 px-2 text-[11px] font-medium text-emphasis tx-fast hover:bg-emphasis/18 disabled:pointer-events-none disabled:opacity-40 cursor-pointer"
                  >
                    <RotateCcw className="size-3" strokeWidth={1.75} />
                    <span>对话与文件</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canChat}
                    onClick={() =>
                      void executeRollbackAction({
                        targetTurnId: cp.turnId,
                        mode: 'ROLLBACK_MODE_CONVERSATION_ONLY',
                      })
                    }
                    className="inline-flex h-6 items-center gap-1 rounded-md border border-border px-2 text-[11px] text-foreground tx-fast hover:bg-accent disabled:pointer-events-none disabled:opacity-40 cursor-pointer"
                  >
                    <MessageSquareText className="size-3 text-muted-foreground" strokeWidth={1.75} />
                    <span>仅对话</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canFile}
                    onClick={() =>
                      void executeRollbackAction({
                        targetTurnId: cp.turnId,
                        mode: 'ROLLBACK_MODE_FILES_ONLY',
                      })
                    }
                    className="inline-flex h-6 items-center gap-1 rounded-md border border-border px-2 text-[11px] text-foreground tx-fast hover:bg-accent disabled:pointer-events-none disabled:opacity-40 cursor-pointer"
                  >
                    <FileCode2 className="size-3 text-muted-foreground" strokeWidth={1.75} />
                    <span>仅文件</span>
                  </button>
                </div>

                {/* 展开态：受影响文件筛选与统一 DiffViewer 差异预览 */}
                {isExpanded ? (
                  <div className="mt-2.5 space-y-2 border-t border-border/60 pt-2.5">
                    {cp.files.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setSelectedFileKey(null)}
                          className={cn(
                            'rounded px-2 py-0.5 text-[11px] tx-fast cursor-pointer',
                            selectedFileKey === null
                              ? 'bg-accent font-medium text-foreground'
                              : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                          )}
                        >
                          全部文件 ({cp.files.length})
                        </button>
                        {cp.files.map((file) => {
                          const display = formatCheckpointFileDisplay(file);
                          const active =
                            selectedFileKey?.mountKey === file.mountKey &&
                            selectedFileKey?.path === file.path;
                          return (
                            <button
                              key={`${file.mountKey}:${file.path}`}
                              type="button"
                              onClick={() =>
                                setSelectedFileKey({ mountKey: file.mountKey, path: file.path })
                              }
                              className={cn(
                                'max-w-full truncate rounded px-2 py-0.5 font-mono text-[11px] tx-fast cursor-pointer',
                                active
                                  ? 'bg-accent font-medium text-foreground'
                                  : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                              )}
                              title={display}
                            >
                              {display}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}

                    {loadingDiff ? (
                      <div className="flex items-center gap-2 py-4 text-[11.5px] text-muted-foreground">
                        <Loader2 className="size-3.5 spin-slow text-emphasis" strokeWidth={1.75} />
                        <span>正在计算与当前工作区的差异…</span>
                      </div>
                    ) : diffBinary && !diffText.trim() ? (
                      <div className="rounded-md border border-border/70 bg-muted/35 px-3 py-2 text-[11.5px] text-muted-foreground">
                        此检查点包含二进制文件变更，无法显示文本行差异。
                      </div>
                    ) : diffText.trim() ? (
                      <div className="overflow-hidden rounded-md border border-border/80 select-text">
                        <DiffViewer
                          filePath={selectedFileKey?.path ?? '检查点变更对比'}
                          diff={diffText}
                          showModeToggle
                        />
                        {diffTruncated ? (
                          <div className="border-t border-border/60 bg-muted/45 px-2.5 py-1 text-[11px] text-muted-foreground">
                            差异内容较长，已截断显示；可点击上方单个文件查看完整明细。
                          </div>
                        ) : null}
                      </div>
                    ) : (
                      <div className="rounded-md border border-border/70 bg-muted/35 px-3 py-2 text-[11.5px] text-muted-foreground">
                        当前工作区文件与该检查点一致，无文件差异。
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      <Dialog
        open={Boolean(pendingDriftAction)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !confirmingForce) {
            setPendingDriftAction(null);
          }
        }}
      >
        <DialogContent data-slot="checkpoints-drift-confirm-dialog" className="max-w-[440px]">
          <DialogHeader>
            <DialogTitle>确认覆盖对话后的手动修改？</DialogTitle>
            <DialogDescription>
              检测到对话结束后有文件被手动修改。继续还原会将工作区恢复至所选检查点；当前修改会自动暂存，稍后可随时点击「恢复回退」找回。
            </DialogDescription>
          </DialogHeader>
          {driftFiles.length > 0 ? (
            <div className="max-h-28 overflow-y-auto rounded-md border border-border/80 bg-muted/45 px-3 py-2 font-mono text-[11.5px] text-foreground select-text">
              {driftFiles.slice(0, 8).map((f) => (
                <div key={f} className="truncate py-0.5">
                  {f}
                </div>
              ))}
            </div>
          ) : null}
          <DialogFooter>
            <DialogClose render={<Button variant="ghost" size="sm" />}>取消</DialogClose>
            <Button
              variant="default"
              size="sm"
              disabled={confirmingForce}
              onClick={() => void handleConfirmForce()}
            >
              {confirmingForce ? '还原中…' : '确认还原'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
CheckpointsTab.displayName = 'CheckpointsTab';
