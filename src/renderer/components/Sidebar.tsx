import React, { useState } from 'react';
import {
  FolderOpen,
  GitBranch,
  Layers,
  MessageSquare,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CreateSessionInput,
  GetGitStatusResponse__Output,
  HarnessInfo__Output,
  HarnessKind,
  SessionSummary__Output,
  WorktreeInfo__Output,
  WorktreeMode,
} from '../../shared/types';

interface SidebarProps {
  sessions: SessionSummary__Output[];
  activeSessionId: string | null;
  harnesses: HarnessInfo__Output[];
  defaultWorkspaceRoot: string;
  gitStatus: GetGitStatusResponse__Output | null;
  worktrees: WorktreeInfo__Output[];
  onSelectSession: (session: SessionSummary__Output) => void;
  onCreateSession: (input: CreateSessionInput) => Promise<void>;
  onDeleteSession: (req: {
    sessionId: string;
    cleanupWorktree: boolean;
    forceDirtyWorktree: boolean;
  }) => Promise<void>;
  onRefreshSessions: () => Promise<void>;
  onRefreshGit: () => Promise<void>;
}

const HARNESS_OPTIONS: Array<{ kind: HarnessKind; label: string }> = [
  { kind: 'HARNESS_KIND_ACP', label: 'ACP (acp)' },
  { kind: 'HARNESS_KIND_ANTIGRAVITY', label: 'Antigravity (antigravity)' },
  { kind: 'HARNESS_KIND_PI', label: 'Pi (pi)' },
  { kind: 'HARNESS_KIND_BAMBOO', label: 'Bamboo (bamboo)' },
  { kind: 'HARNESS_KIND_CLAUDE_CODE', label: 'Claude Code' },
  { kind: 'HARNESS_KIND_CODEX', label: 'Codex' },
];

export function formatHarnessLabel(kind: string): string {
  switch (kind) {
    case 'HARNESS_KIND_ACP':
      return 'acp';
    case 'HARNESS_KIND_ANTIGRAVITY':
      return 'antigravity';
    case 'HARNESS_KIND_PI':
      return 'pi';
    case 'HARNESS_KIND_BAMBOO':
      return 'bamboo';
    case 'HARNESS_KIND_CLAUDE_CODE':
      return 'claude_code';
    case 'HARNESS_KIND_CODEX':
      return 'codex';
    default:
      return kind.replace(/^HARNESS_KIND_/, '').toLowerCase();
  }
}

export const Sidebar: React.FC<SidebarProps> = ({
  sessions,
  activeSessionId,
  harnesses,
  defaultWorkspaceRoot,
  gitStatus,
  worktrees,
  onSelectSession,
  onCreateSession,
  onDeleteSession,
  onRefreshSessions,
  onRefreshGit,
}) => {
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [workspaceRoot, setWorkspaceRoot] = useState(defaultWorkspaceRoot);
  const [title, setTitle] = useState('');
  const [harnessKind, setHarnessKind] = useState<HarnessKind>('HARNESS_KIND_PI');
  const [worktreeMode, setWorktreeMode] = useState<WorktreeMode>('WORKTREE_MODE_NONE');
  const [worktreeBranch, setWorktreeBranch] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Delete modal state (supports dirty-worktree confirmation)
  const [deleteTarget, setDeleteTarget] = useState<SessionSummary__Output | null>(null);
  const [cleanupWorktree, setCleanupWorktree] = useState(true);
  const [forceDirtyWorktree, setForceDirtyWorktree] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const openCreateModal = () => {
    setWorkspaceRoot(defaultWorkspaceRoot || '');
    const firstAvailable = harnesses.find((h) => h.available);
    if (firstAvailable) {
      setHarnessKind(firstAvailable.kind);
    }
    setTitle('');
    setWorktreeMode('WORKTREE_MODE_NONE');
    setWorktreeBranch('');
    setCreateError(null);
    setShowCreateModal(true);
  };

  const handleBrowseWorkspace = async () => {
    const picked = await window.zephyr.selectDirectory();
    if (picked) {
      setWorkspaceRoot(picked);
    }
  };

  const handleConfirmCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspaceRoot.trim()) {
      setCreateError('请选择或填写工作区路径。');
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      await onCreateSession({
        workspaceRoot: workspaceRoot.trim(),
        harnessKind,
        title: title.trim() || undefined,
        worktreeMode,
        worktreeBranch: worktreeBranch.trim() || undefined,
      });
      setShowCreateModal(false);
    } catch (err) {
      setCreateError((err as Error).message);
    } finally {
      setCreating(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await onDeleteSession({
        sessionId: deleteTarget.sessionId,
        cleanupWorktree: Boolean(deleteTarget.worktreePath) && cleanupWorktree,
        forceDirtyWorktree,
      });
      setDeleteTarget(null);
      setForceDirtyWorktree(false);
    } catch (err) {
      const msg = (err as Error).message;
      setDeleteError(msg);
      if (/dirty|uncommitted|worktree/i.test(msg)) {
        setCleanupWorktree(true);
      }
    } finally {
      setDeleting(false);
    }
  };

  const harnessInfoMap = new Map<string, HarnessInfo__Output>(
    harnesses.map((h) => [String(h.kind), h]),
  );

  return (
    <aside className="sidebar">
      <div className="sidebar-section sidebar-sessions">
        <div className="sidebar-header">
          <span>会话 ({sessions.length})</span>
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              title="刷新会话列表"
              onClick={() => void onRefreshSessions()}
            >
              <RefreshCw size={12} />
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={openCreateModal}
            >
              <Plus size={12} />
              新建
            </button>
          </div>
        </div>

        <div className="session-list">
          {sessions.length === 0 ? (
            <div className="empty-state" style={{ padding: 16 }}>
              <MessageSquare size={22} opacity={0.45} />
              <div style={{ fontSize: 12 }}>暂无会话，点击右上角「新建」开始对话</div>
            </div>
          ) : (
            sessions.map((s) => {
              const active = s.sessionId === activeSessionId;
              const isRunning = s.turnStatus === 'TURN_STATUS_RUNNING';
              return (
                <div
                  key={s.sessionId}
                  className={`session-item ${active ? 'active' : ''}`}
                  onClick={() => onSelectSession(s)}
                >
                  <div className="session-item-top">
                    <span className="session-title" title={s.title || s.sessionId}>
                      {s.title || s.sessionId.slice(0, 12)}
                    </span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ padding: 3 }}
                      title="删除会话"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeleteTarget(s);
                        setCleanupWorktree(Boolean(s.worktreePath));
                        setForceDirtyWorktree(false);
                        setDeleteError(null);
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                  <div className="session-meta">
                    <span className="badge mono">{formatHarnessLabel(s.harnessKind)}</span>
                    {isRunning && <span className="badge ok">运行中</span>}
                    {s.worktreeBranch && (
                      <span className="badge mono" title={s.worktreePath}>
                        <GitBranch size={10} />
                        {s.worktreeBranch}
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Workspace Git Status & Worktree Sidebar */}
      <div className="sidebar-section git-panel">
        <div className="sidebar-header">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <GitBranch size={12} />
            工作区 Git & Worktree
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            title="刷新 Git 状态"
            onClick={() => void onRefreshGit()}
          >
            <RefreshCw size={11} />
          </button>
        </div>

        <div className="git-body">
          {!gitStatus ? (
            <div style={{ color: 'var(--text-muted)' }}>选中会话后自动加载工作区 Git 状态</div>
          ) : !gitStatus.isGitRepo ? (
            <div style={{ color: 'var(--text-muted)' }}>当前目录非 Git 仓库</div>
          ) : (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span className="badge ok mono">
                  <GitBranch size={10} />
                  {gitStatus.branch || 'DETACHED'}
                </span>
                {gitStatus.dirty ? (
                  <span className="badge warn">{gitStatus.changes.length} 项变更</span>
                ) : (
                  <span className="badge">工作树干净</span>
                )}
                {(gitStatus.ahead > 0 || gitStatus.behind > 0) && (
                  <span className="badge mono">
                    ↑{gitStatus.ahead} ↓{gitStatus.behind}
                  </span>
                )}
              </div>

              {gitStatus.changes.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  {gitStatus.changes.slice(0, 20).map((ch) => (
                    <div key={`${ch.staged ? 's' : 'u'}-${ch.path}`} className="git-change-row">
                      <span className={`git-status-code ${ch.staged ? 'staged' : ''}`}>
                        {ch.status}
                      </span>
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                        title={ch.path}
                      >
                        {ch.path}
                      </span>
                    </div>
                  ))}
                  {gitStatus.changes.length > 20 && (
                    <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>
                      ... 其余 {gitStatus.changes.length - 20} 项变更
                    </div>
                  )}
                </div>
              )}

              {worktrees.length > 0 && (
                <div style={{ marginTop: 4 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 5,
                      color: 'var(--text-muted)',
                      marginBottom: 4,
                      fontSize: 11,
                    }}
                  >
                    <Layers size={11} />
                    Worktrees ({worktrees.length})
                  </div>
                  {worktrees.map((wt) => (
                    <div
                      key={wt.path}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 6,
                        padding: '3px 0',
                        fontFamily: 'var(--font-mono)',
                        fontSize: 10.5,
                      }}
                    >
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                        title={wt.path}
                      >
                        {wt.branch || wt.path}
                      </span>
                      <span className={`badge ${wt.dirty ? 'warn' : ''}`}>
                        {wt.isMain ? 'main' : wt.dirty ? 'dirty' : 'clean'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* New Session Modal */}
      {showCreateModal && (
        <div className="modal-backdrop" onClick={() => setShowCreateModal(false)}>
          <form
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleConfirmCreate(e)}
          >
            <div className="modal-header">
              <span>新建 Agent 会话</span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowCreateModal(false)}
              >
                <X size={15} />
              </button>
            </div>

            <div className="field">
              <label>工作区根目录</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  className="input mono"
                  value={workspaceRoot}
                  onChange={(e) => setWorkspaceRoot(e.target.value)}
                  placeholder="/path/to/your/workspace"
                />
                <button
                  type="button"
                  className="btn"
                  onClick={() => void handleBrowseWorkspace()}
                >
                  <FolderOpen size={14} />
                </button>
              </div>
            </div>

            <div className="field">
              <label>会话标题（可选）</label>
              <input
                className="input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：排查 gRPC 重连流控"
              />
            </div>

            <div className="form-grid">
              <div className="field">
                <label>执行引擎 (Harness)</label>
                <select
                  className="select"
                  value={harnessKind}
                  onChange={(e) => setHarnessKind(e.target.value as HarnessKind)}
                >
                  {HARNESS_OPTIONS.map((opt) => {
                    const info = harnessInfoMap.get(String(opt.kind));
                    const statusSuffix = info
                      ? info.available
                        ? ' ✓ 就绪'
                        : ` (不可用: ${info.unavailableReason || '未安装'})`
                      : '';
                    return (
                      <option key={opt.kind} value={opt.kind}>
                        {opt.label}
                        {statusSuffix}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="field">
                <label>Git Worktree 隔离策略</label>
                <select
                  className="select"
                  value={worktreeMode}
                  onChange={(e) => setWorktreeMode(e.target.value as WorktreeMode)}
                >
                  <option value="WORKTREE_MODE_NONE">none（直接在主工作区）</option>
                  <option value="WORKTREE_MODE_AUTO">auto（自动创建隔离 Worktree）</option>
                  <option value="WORKTREE_MODE_EXISTING">existing（复用已有分支）</option>
                </select>
              </div>
            </div>

            {worktreeMode !== 'WORKTREE_MODE_NONE' && (
              <div className="field">
                <label>Worktree 分支名（可选，auto 模式留空自动生成）</label>
                <input
                  className="input mono"
                  value={worktreeBranch}
                  onChange={(e) => setWorktreeBranch(e.target.value)}
                  placeholder="zephyr/feat-xyz"
                />
              </div>
            )}

            {createError && <div className="error-banner">{createError}</div>}

            <div className="modal-footer">
              <button
                type="button"
                className="btn"
                onClick={() => setShowCreateModal(false)}
              >
                取消
              </button>
              <button type="submit" className="btn btn-primary" disabled={creating}>
                {creating ? '创建中...' : '创建会话'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Session Confirmation Modal (supports dirty worktree prompt) */}
      {deleteTarget && (
        <div className="modal-backdrop" onClick={() => setDeleteTarget(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <span>删除会话</span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setDeleteTarget(null)}
              >
                <X size={15} />
              </button>
            </div>

            <div style={{ color: 'var(--text-secondary)' }}>
              确认删除会话 <strong>{deleteTarget.title || deleteTarget.sessionId}</strong>？
              归属该会话的后台子任务将被级联回收，独立工作区终端不受影响。
            </div>

            {deleteTarget.worktreePath && (
              <div className="info-box" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div>
                  关联 Worktree:{' '}
                  <code style={{ fontFamily: 'var(--font-mono)' }}>{deleteTarget.worktreePath}</code>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={cleanupWorktree}
                    onChange={(e) => setCleanupWorktree(e.target.checked)}
                  />
                  <span>同步清理关联的 Git Worktree</span>
                </label>
                {cleanupWorktree && (
                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      cursor: 'pointer',
                      color: 'var(--accent-amber)',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={forceDirtyWorktree}
                      onChange={(e) => setForceDirtyWorktree(e.target.checked)}
                    />
                    <span>强制清理脏 Worktree（将丢弃该 Worktree 内未提交的改动）</span>
                  </label>
                )}
              </div>
            )}

            {deleteError && <div className="error-banner">{deleteError}</div>}

            <div className="modal-footer">
              <button type="button" className="btn" onClick={() => setDeleteTarget(null)}>
                取消
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
              >
                {deleting ? '删除中...' : forceDirtyWorktree ? '强制删除并清理' : '确认删除'}
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};
