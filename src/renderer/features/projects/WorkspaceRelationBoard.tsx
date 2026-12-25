/**
 * `[Renderer]` 项目管理画板「关系画板」三列自适应拓扑图组件（纯 CSS Grid + 原生行内 SVG 贝塞尔连线）。
 *
 * @remarks
 * 零新增第三方图形库依赖（遵守 `spec/0009` / `spec/0011`），使用 `ResizeObserver` 驱动 SVG 连线几何重算，
 * 颜色严格绑定主题 CSS 语义变量，支持双主题无缝切换。
 */

import * as React from 'react';
import type {
  RegisteredRepo__Output,
  SessionSummary__Output,
  WorkspacePreset__Output,
} from '@shared/types/index';
import { StatusSpine } from '@/components/ui/status-badge';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import {
  lookupCanvasRepoGit,
  lookupSelectedWorkdir,
  type RepoGitSnapshot,
} from '@/stores/workspace-canvas.store';

// ==============================
// 导出属性契约
// ==============================

/** {@link WorkspaceRelationBoard} 组件属性。 */
export interface WorkspaceRelationBoardProps {
  readonly workspace: WorkspacePreset__Output;
  /** 该工作区所属的设备节点 ID。 */
  readonly workspaceNodeId?: string;
  readonly description: string;
  readonly repos: readonly RegisteredRepo__Output[];
  readonly selectedRepo: RegisteredRepo__Output | null;
  readonly sessions: readonly SessionSummary__Output[];
  readonly pendingApprovalBySession: Readonly<Record<string, number>>;
  readonly sessionReadSeq: Readonly<Record<string, number>>;
  readonly repoGitByPath: Readonly<Record<string, RepoGitSnapshot>>;
  readonly selectedWorkdirByKey: Readonly<Record<string, string>>;
  readonly onSelectRepo: (repoId: string) => void;
  readonly onOpenSession: (sessionId: string) => void;
}

// ==============================
// 私有几何连线模型与状态解析
// ==============================

interface BoardEdge {
  readonly key: string;
  readonly d: string;
  readonly stroke: string;
  readonly strokeWidth: number;
}

type NodeSessionStatus = 'running' | 'attention' | 'unread' | 'idle';

function resolveNodeStatus(
  session: SessionSummary__Output,
  pendingApprovals: Readonly<Record<string, number>>,
  sessionReadSeq: Readonly<Record<string, number>>,
): NodeSessionStatus {
  if ((pendingApprovals[session.sessionId] ?? 0) > 0 || session.turnStatus === 'TURN_STATUS_FAILED') {
    return 'attention';
  }
  if (session.turnStatus === 'TURN_STATUS_RUNNING') return 'running';
  const latest = Number.parseInt(String(session.latestSeq || '0'), 10) || 0;
  const read = Math.max(
    sessionReadSeq[session.sessionId] ?? 0,
    Number.parseInt(String(session.lastReadSeq || '0'), 10) || 0,
  );
  return latest > read ? 'unread' : 'idle';
}

function edgeColorForStatus(status: NodeSessionStatus): string {
  if (status === 'running') return 'var(--primary)';
  if (status === 'attention') return 'var(--verdor-amber)';
  if (status === 'unread') return 'var(--verdor-done)';
  return 'var(--border)';
}

function statusLabelFor(
  status: NodeSessionStatus,
  t: (key: string) => string,
): string {
  if (status === 'running') return t('common.running');
  if (status === 'attention') return t('common.attention');
  if (status === 'unread') return t('common.unread');
  return '';
}

// ==============================
// 导出关系画板组件
// ==============================

/**
 * `[Renderer]` 工作区「关系画板」视图：左列项目节点 → 中列工作区中心枢纽 → 右列近期关联对话节点。
 */
export const WorkspaceRelationBoard: React.FC<WorkspaceRelationBoardProps> = ({
  workspace,
  workspaceNodeId,
  description,
  repos,
  selectedRepo,
  sessions,
  pendingApprovalBySession,
  sessionReadSeq,
  repoGitByPath,
  selectedWorkdirByKey,
  onSelectRepo,
  onOpenSession,
}) => {
  const { t } = useAppTranslation('projects');
  const stageRef = React.useRef<HTMLDivElement | null>(null);
  const hubRef = React.useRef<HTMLDivElement | null>(null);
  const repoNodeRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});
  const sessNodeRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});

  const visibleSessions = React.useMemo(() => sessions.slice(0, 6), [sessions]);
  const [stageBox, setStageBox] = React.useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [edges, setEdges] = React.useState<BoardEdge[]>([]);

  const recomputeEdges = React.useCallback(() => {
    const stageEl = stageRef.current;
    const hubEl = hubRef.current;
    if (!stageEl || !hubEl) return;

    const sRect = stageEl.getBoundingClientRect();
    if (sRect.width <= 0 || sRect.height <= 0) return;

    const hRect = hubEl.getBoundingClientRect();
    const hxLeft = hRect.left - sRect.left;
    const hxRight = hRect.right - sRect.left;
    const hy = hRect.top - sRect.top + hRect.height / 2;

    const nextEdges: BoardEdge[] = [];

    for (const repo of repos) {
      const nodeEl = repoNodeRefs.current[repo.repoId];
      if (!nodeEl) continue;
      const r = nodeEl.getBoundingClientRect();
      const x1 = r.right - sRect.left;
      const y1 = r.top - sRect.top + r.height / 2;
      const cx = (x1 + hxLeft) / 2;
      const isFocused = selectedRepo?.repoId === repo.repoId;
      nextEdges.push({
        key: `repo:${repo.repoId}`,
        d: `M${x1},${y1} C${cx},${y1} ${cx},${hy} ${hxLeft},${hy}`,
        stroke: isFocused ? 'var(--emphasis)' : 'var(--border)',
        strokeWidth: isFocused ? 1.8 : 1.25,
      });
    }

    for (const sess of visibleSessions) {
      const nodeEl = sessNodeRefs.current[sess.sessionId];
      if (!nodeEl) continue;
      const r = nodeEl.getBoundingClientRect();
      const x2 = r.left - sRect.left;
      const y2 = r.top - sRect.top + r.height / 2;
      const cx = (hxRight + x2) / 2;
      const status = resolveNodeStatus(sess, pendingApprovalBySession, sessionReadSeq);
      nextEdges.push({
        key: `sess:${sess.sessionId}`,
        d: `M${hxRight},${hy} C${cx},${hy} ${cx},${y2} ${x2},${y2}`,
        stroke: edgeColorForStatus(status),
        strokeWidth: 1.35,
      });
    }

    setStageBox({ w: sRect.width, h: sRect.height });
    setEdges(nextEdges);
  }, [pendingApprovalBySession, repos, selectedRepo?.repoId, sessionReadSeq, visibleSessions]);

  React.useLayoutEffect(() => {
    recomputeEdges();
    if (typeof ResizeObserver === 'undefined' || !stageRef.current) return undefined;
    const observer = new ResizeObserver(() => recomputeEdges());
    observer.observe(stageRef.current);
    return () => observer.disconnect();
  }, [recomputeEdges]);

  return (
    <div
      data-slot="workspace-relation-board"
      className="min-h-0 flex-1 overflow-auto px-7 py-7"
      style={{
        backgroundImage:
          'radial-gradient(color-mix(in srgb, var(--foreground) 8%, transparent) 1.1px, transparent 1.1px)',
        backgroundSize: '22px 22px',
      }}
    >
      <div
        ref={stageRef}
        className="relative mx-auto grid min-h-[420px] w-full max-w-[960px] grid-cols-[minmax(180px,1fr)_minmax(196px,224px)_minmax(180px,1fr)] items-center gap-11"
      >
        {stageBox.w > 0 && stageBox.h > 0 ? (
          <svg
            aria-hidden="true"
            viewBox={`0 0 ${stageBox.w} ${stageBox.h}`}
            className="pointer-events-none absolute inset-0 z-0 h-full w-full"
          >
            {edges.map((edge) => (
              <path
                key={edge.key}
                d={edge.d}
                fill="none"
                stroke={edge.stroke}
                strokeWidth={edge.strokeWidth}
              />
            ))}
          </svg>
        ) : null}

        {/* 左列：关联项目节点 */}
        <div className="relative z-[1] flex min-w-0 flex-col gap-3.5">
          {repos.map((repo) => {
            const wdPath =
              lookupSelectedWorkdir(
                selectedWorkdirByKey,
                workspace.workspaceId,
                repo.repoId,
                workspaceNodeId,
              ) || repo.originRootPath;
            const gitStatus = lookupCanvasRepoGit(repoGitByPath, workspaceNodeId, wdPath)?.status;
            const changedCount = gitStatus?.changes?.length ?? 0;
            const isActive = selectedRepo?.repoId === repo.repoId;

            return (
              <button
                key={repo.repoId}
                ref={(el) => {
                  repoNodeRefs.current[repo.repoId] = el;
                }}
                type="button"
                data-slot="workspace-board-repo-node"
                onClick={() => onSelectRepo(repo.repoId)}
                className={cn(
                  'flex w-full cursor-pointer flex-col items-stretch gap-0.5 rounded-xl border bg-card px-3.5 py-3 text-left shadow-2xs tx-fast',
                  isActive
                    ? 'border-emphasis'
                    : 'border-border/85 hover:border-emphasis/55',
                )}
              >
                <span className="truncate text-[13px] font-medium text-foreground">
                  {repo.displayName}
                </span>
                <span className="truncate font-mono text-[11px] text-muted-foreground">
                  {gitStatus?.branch || t('common.localDir')}
                  {changedCount > 0 ? ` · ${t('common.changedCount', { count: changedCount })}` : ''}
                </span>
              </button>
            );
          })}
        </div>

        {/* 中列：工作区中心枢纽 */}
        <div className="relative z-[1] flex min-w-0 flex-col">
          <div
            ref={hubRef}
            data-slot="workspace-board-hub"
            className="flex flex-col gap-1 rounded-xl border border-emphasis/45 bg-card px-4 py-4 shadow-2xs"
          >
            <div className="truncate text-[14px] font-medium text-foreground">
              {workspace.name}
            </div>
            <div className="text-[11.5px] leading-relaxed text-muted-foreground">
              {description || t('board.hubFallback')}
            </div>
            <div className="mt-1 font-mono text-[11px] text-muted-foreground">
              {t('board.hubSummary', { repoCount: repos.length, sessionCount: sessions.length })}
            </div>
          </div>
        </div>

        {/* 右列：近期关联对话节点 */}
        <div className="relative z-[1] flex min-w-0 flex-col gap-3.5">
          {visibleSessions.length > 0 ? (
            visibleSessions.map((sess) => {
              const status = resolveNodeStatus(sess, pendingApprovalBySession, sessionReadSeq);
              const badgeText = statusLabelFor(status, t);
              const spineTone =
                status === 'running'
                  ? 'primary'
                  : status === 'attention'
                    ? 'amber'
                    : status === 'unread'
                      ? 'done'
                      : 'none';

              return (
                <button
                  key={sess.sessionId}
                  ref={(el) => {
                    sessNodeRefs.current[sess.sessionId] = el;
                  }}
                  type="button"
                  data-slot="workspace-board-session-node"
                  onClick={() => onOpenSession(sess.sessionId)}
                  className="relative flex w-full cursor-pointer flex-col items-stretch gap-0.5 rounded-xl border border-border/85 bg-card py-3 pr-3.5 pl-4 text-left shadow-2xs tx-fast hover:border-emphasis/55"
                >
                  <StatusSpine
                    tone={spineTone}
                    pulse={status === 'running'}
                    className="top-2.5 bottom-2.5"
                  />
                  <span className="truncate text-[13px] font-medium text-foreground">
                    {sess.title || t('common.untitledSession')}
                  </span>
                  <span className="truncate text-[11px] text-muted-foreground">
                    {sess.modelId || sess.providerId || t('common.chatFallback')}
                    {badgeText ? ` · ${badgeText}` : ''}
                  </span>
                </button>
              );
            })
          ) : (
            <div className="rounded-xl border border-dashed border-border/80 bg-card/60 px-4 py-5 text-center text-[11.5px] text-muted-foreground">
              {t('overview.noLinkedSessions')}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
WorkspaceRelationBoard.displayName = 'WorkspaceRelationBoard';
