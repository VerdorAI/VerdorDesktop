import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  CornerDownLeft,
  FastForward,
  Navigation,
  OctagonX,
  Send,
  ShieldAlert,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import type {
  ApprovalDecisionKind,
  MentionCandidate__Output,
  PendingApproval__Output,
  SendSessionCommandInput,
} from '../../shared/types';
import type {
  ApprovalResolvedBannerItem,
  MessageTimelineItem,
  SessionViewState,
  ToolCallTimelineItem,
} from '../timeline';
import { formatHarnessLabel } from './Sidebar';

interface ChatPanelProps {
  view: SessionViewState;
  localClientId: string;
  onSendCommand: (req: SendSessionCommandInput) => Promise<void>;
}

const ThinkingCard: React.FC<{ item: MessageTimelineItem }> = ({ item }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="thinking-box">
      <button type="button" className="thinking-toggle" onClick={() => setOpen((v) => !v)}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <Sparkles size={12} color="#3fb984" />
          思考过程 ({item.text.length} 字符)
        </span>
        <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>
          {open ? '收起' : '展开'}
        </span>
      </button>
      {open && <div className="thinking-content">{item.text}</div>}
    </div>
  );
};

const ToolCard: React.FC<{ item: ToolCallTimelineItem }> = ({ item }) => {
  const [expanded, setExpanded] = useState(item.status === 'running' || item.isError);
  return (
    <div className="tool-card">
      <div className="tool-card-header" onClick={() => setExpanded((v) => !v)}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <Wrench size={13} color={item.isError ? '#e26165' : '#3fb984'} />
          <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{item.toolName}</span>
          <span className="badge mono">{item.toolCallId.slice(0, 10)}</span>
        </div>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          {item.durationMs !== undefined && (
            <span className="badge mono">{item.durationMs}ms</span>
          )}
          <span
            className={`badge ${
              item.status === 'running' ? 'warn' : item.isError ? 'danger' : 'ok'
            }`}
          >
            {item.status === 'running' ? '执行中' : item.isError ? '失败' : '完成'}
          </span>
        </div>
      </div>

      {expanded && (
        <div className="tool-card-body">
          {item.inputJson && (
            <div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>
                输入参数
              </div>
              <pre className="code-block">{item.inputJson}</pre>
            </div>
          )}
          {item.output && (
            <div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>
                {item.isError ? '错误输出' : '执行输出'}
              </div>
              <pre className="code-block">{item.output}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const ApprovalCard: React.FC<{
  approval: PendingApproval__Output;
  busy: boolean;
  onResolve: (approvalId: string, decision: ApprovalDecisionKind) => Promise<void>;
}> = ({ approval, busy, onResolve }) => (
  <div className="approval-card">
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
        <ShieldAlert size={16} color="#e6ab42" />
        <span>工具权限审批 · {approval.toolName}</span>
      </div>
      <span className="badge warn mono">{approval.approvalId.slice(0, 10)}</span>
    </div>

    {approval.reason && (
      <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{approval.reason}</div>
    )}

    {approval.inputJson && <pre className="code-block">{approval.inputJson}</pre>}

    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
      <button
        type="button"
        className="btn btn-danger btn-sm"
        disabled={busy}
        onClick={() => void onResolve(approval.approvalId, 'APPROVAL_DECISION_KIND_DENY')}
      >
        <X size={13} />
        拒绝
      </button>
      <button
        type="button"
        className="btn btn-amber btn-sm"
        disabled={busy}
        onClick={() => void onResolve(approval.approvalId, 'APPROVAL_DECISION_KIND_ALLOW_ALWAYS')}
      >
        <CheckCheck size={13} />
        始终允许
      </button>
      <button
        type="button"
        className="btn btn-primary btn-sm"
        disabled={busy}
        onClick={() => void onResolve(approval.approvalId, 'APPROVAL_DECISION_KIND_ALLOW')}
      >
        <Check size={13} />
        允许本次
      </button>
    </div>
  </div>
);

function formatDecisionLabel(decision: string): string {
  switch (decision) {
    case 'APPROVAL_DECISION_KIND_ALLOW':
      return '允许';
    case 'APPROVAL_DECISION_KIND_ALLOW_ALWAYS':
      return '始终允许';
    case 'APPROVAL_DECISION_KIND_DENY':
      return '拒绝';
    default:
      return decision;
  }
}

export const ChatPanel: React.FC<ChatPanelProps> = ({
  view,
  localClientId,
  onSendCommand,
}) => {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [cmdError, setCmdError] = useState<string | null>(null);

  // @mention autocomplete state
  const [mentionRange, setMentionRange] = useState<{ start: number; end: number; query: string } | null>(
    null,
  );
  const [mentionCandidates, setMentionCandidates] = useState<MentionCandidate__Output[]>([]);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [selectedMentions, setSelectedMentions] = useState<string[]>([]);

  const timelineEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const session = view.session;
  const isRunning = view.turnStatus === 'TURN_STATUS_RUNNING';
  const caps = view.capabilities ?? session?.harnessCapabilities ?? null;
  const supportsSteer = Boolean(caps?.supportsSteer);
  const supportsFollowUp = Boolean(caps?.supportsFollowUp);

  useEffect(() => {
    timelineEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [view.items.length, view.pendingApprovals.length]);

  // Debounced WorkspaceService.CompleteMention lookup when typing @query
  useEffect(() => {
    if (!mentionRange || !session) {
      setMentionCandidates([]);
      return;
    }
    const workspaceRoot = session.effectiveCwd || session.workspaceRoot;
    let cancelled = false;
    const timer = setTimeout(() => {
      void window.zephyr
        .completeMention(workspaceRoot, mentionRange.query, 15)
        .then((candidates) => {
          if (!cancelled) {
            setMentionCandidates(candidates);
            setMentionIndex(0);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setMentionCandidates([]);
          }
        });
    }, 120);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [mentionRange, session]);

  const updateMentionContext = (text: string, cursorPos: number) => {
    const beforeCursor = text.slice(0, cursorPos);
    const match = /(^|\s)@([^\s@]*)$/.exec(beforeCursor);
    if (!match) {
      setMentionRange(null);
      return;
    }
    const atStart = cursorPos - match[2].length - 1;
    setMentionRange({
      start: atStart,
      end: cursorPos,
      query: match[2],
    });
  };

  const applyMentionCandidate = (candidate: MentionCandidate__Output) => {
    if (!mentionRange) return;
    const before = draft.slice(0, mentionRange.start);
    const after = draft.slice(mentionRange.end);
    const insertion = `@${candidate.path} `;
    const nextText = `${before}${insertion}${after}`;
    setDraft(nextText);
    setSelectedMentions((prev) =>
      prev.includes(candidate.path) ? prev : [...prev, candidate.path],
    );
    setMentionRange(null);
    setMentionCandidates([]);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        const pos = before.length + insertion.length;
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(pos, pos);
      }
    });
  };

  const extractMentionsFromText = (text: string): string[] => {
    const found = new Set<string>(selectedMentions);
    const re = /(?:^|\s)@([^\s@]+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[1]) found.add(m[1]);
    }
    return Array.from(found);
  };

  const submitAction = async (mode: 'submit' | 'steer' | 'follow_up') => {
    if (!session) return;
    const trimmed = draft.trim();
    if (!trimmed) return;

    setSending(true);
    setCmdError(null);
    try {
      if (mode === 'submit' && trimmed.startsWith('/')) {
        const parts = trimmed.slice(1).split(/\s+/);
        const name = parts[0] || '';
        const args = parts.slice(1);
        await onSendCommand({
          sessionId: session.sessionId,
          slashCommand: { name, args, rawInput: trimmed },
        });
      } else if (mode === 'steer') {
        await onSendCommand({
          sessionId: session.sessionId,
          steer: { text: trimmed },
        });
      } else if (mode === 'follow_up') {
        await onSendCommand({
          sessionId: session.sessionId,
          followUp: { text: trimmed },
        });
      } else {
        await onSendCommand({
          sessionId: session.sessionId,
          submitTurn: {
            prompt: trimmed,
            mentions: extractMentionsFromText(trimmed),
          },
        });
      }
      setDraft('');
      setSelectedMentions([]);
      setMentionRange(null);
      setMentionCandidates([]);
    } catch (err) {
      setCmdError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const handleInterrupt = async () => {
    if (!session) return;
    setCmdError(null);
    try {
      await onSendCommand({
        sessionId: session.sessionId,
        interrupt: { turnId: view.activeTurnId, reason: 'desktop_user_interrupt' },
      });
    } catch (err) {
      setCmdError((err as Error).message);
    }
  };

  const handleResolveApproval = async (
    approvalId: string,
    decision: ApprovalDecisionKind,
  ) => {
    if (!session) return;
    setResolvingId(approvalId);
    setCmdError(null);
    try {
      await onSendCommand({
        sessionId: session.sessionId,
        resolveApproval: { approvalId, decision },
      });
    } catch (err) {
      setCmdError((err as Error).message);
    } finally {
      setResolvingId(null);
    }
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionRange && mentionCandidates.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMentionIndex((idx) => (idx + 1) % mentionCandidates.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMentionIndex(
          (idx) => (idx - 1 + mentionCandidates.length) % mentionCandidates.length,
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        applyMentionCandidate(mentionCandidates[mentionIndex]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMentionRange(null);
        setMentionCandidates([]);
        return;
      }
    }

    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void submitAction(isRunning && supportsSteer ? 'steer' : 'submit');
    }
  };

  if (!session) {
    return (
      <div className="chat-panel">
        <div className="empty-state">
          <Sparkles size={28} color="#3fb984" opacity={0.75} />
          <div style={{ fontSize: 15, color: 'var(--text-primary)', fontWeight: 500 }}>
            独坐幽篁里，弹琴复长啸
          </div>
          <div style={{ maxWidth: 420 }}>
            在左侧选择一个已有会话，或点击「新建」开启新的多 Harness 编码对话。
          </div>
        </div>
      </div>
    );
  }

  return (
    <section className="chat-panel">
      {/* Session Header */}
      <div className="chat-header">
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
            <span
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {session.title || session.sessionId}
            </span>
            <span className="badge mono">{formatHarnessLabel(session.harnessKind)}</span>
            <span
              className={`badge ${
                isRunning
                  ? 'ok'
                  : view.turnStatus === 'TURN_STATUS_FAILED'
                    ? 'danger'
                    : ''
              }`}
            >
              {isRunning
                ? '执行中'
                : view.turnStatus === 'TURN_STATUS_COMPLETED'
                  ? '已就绪'
                  : view.turnStatus === 'TURN_STATUS_ABORTED'
                    ? '已中断'
                    : view.turnStatus === 'TURN_STATUS_FAILED'
                      ? '轮次失败'
                      : '空闲'}
            </span>
          </div>
          <div
            style={{
              fontSize: 11,
              color: 'var(--text-muted)',
              fontFamily: 'var(--font-mono)',
              marginTop: 2,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={session.effectiveCwd || session.workspaceRoot}
          >
            {session.effectiveCwd || session.workspaceRoot} · seq #{view.latestSeq}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {view.sessionUsage && (
            <span className="badge mono">
              in:{view.sessionUsage.inputTokens} out:{view.sessionUsage.outputTokens}
              {view.sessionUsage.costUsd > 0
                ? ` · $${view.sessionUsage.costUsd.toFixed(4)}`
                : ''}
            </span>
          )}
          <span className={`badge ${supportsSteer ? 'ok' : ''}`}>
            Steer {supportsSteer ? '✓' : '—'}
          </span>
          <span className={`badge ${supportsFollowUp ? 'ok' : ''}`}>
            FollowUp {supportsFollowUp ? '✓' : '—'}
          </span>
        </div>
      </div>

      {/* Streaming Timeline */}
      <div className="chat-timeline">
        {view.items.length === 0 ? (
          <div className="empty-state">
            <div>会话已就绪，输入指令或输入 <code style={{ fontFamily: 'var(--font-mono)' }}>@</code> 补全工作区文件开始协作。</div>
          </div>
        ) : (
          view.items.map((item) => {
            if (item.kind === 'thinking') {
              return <ThinkingCard key={item.id} item={item} />;
            }
            if (item.kind === 'tool_call') {
              return <ToolCard key={item.id} item={item} />;
            }
            if (item.kind === 'approval_resolved') {
              const resolved = item as ApprovalResolvedBannerItem;
              const byOther =
                Boolean(resolved.resolvedByClientId) &&
                resolved.resolvedByClientId !== localClientId;
              return (
                <div key={resolved.id} className="approval-resolved-pill">
                  <CheckCheck size={14} color="#3fb984" />
                  <span>
                    审批 <code>{resolved.approvalId.slice(0, 10)}</code> 已裁决：
                    <strong>{formatDecisionLabel(String(resolved.decision))}</strong>
                  </span>
                  <span className={`badge mono ${byOther ? 'warn' : 'ok'}`}>
                    {byOther
                      ? `由其他端抢答 (${resolved.resolvedByClientId.slice(0, 14)})`
                      : `由本端确认 (${resolved.resolvedByClientId.slice(0, 14) || 'desktop'})`}
                  </span>
                </div>
              );
            }

            const msg = item as MessageTimelineItem;
            const fromOtherClient =
              Boolean(msg.clientId) && msg.clientId !== localClientId;
            return (
              <div key={msg.id} className={`msg-card ${msg.kind}`}>
                <div className="msg-label">
                  <span>
                    {msg.kind === 'user'
                      ? '用户'
                      : msg.kind === 'assistant'
                        ? '幽篁 · Agent'
                        : msg.kind === 'steer'
                          ? 'Steer 实时转向'
                          : msg.kind === 'follow_up'
                            ? 'FollowUp 追问排队'
                            : msg.kind === 'slash'
                              ? `/${msg.command || 'cmd'}`
                              : '系统通知'}
                  </span>
                  {fromOtherClient && (
                    <span className="badge mono warn">
                      多端回显 · {msg.clientId?.slice(0, 14)}
                    </span>
                  )}
                </div>
                <div>{msg.text}</div>
              </div>
            );
          })
        )}

        {view.lastError && (
          <div className="error-banner" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={14} />
            <span>{view.lastError}</span>
          </div>
        )}
        <div ref={timelineEndRef} />
      </div>

      {/* Cross-Client Synced Approval Cards (auto-dismissed on ApprovalResolvedEvent) */}
      {view.pendingApprovals.length > 0 && (
        <div className="approval-dock">
          {view.pendingApprovals.map((approval) => (
            <ApprovalCard
              key={approval.approvalId}
              approval={approval}
              busy={resolvingId === approval.approvalId}
              onResolve={handleResolveApproval}
            />
          ))}
        </div>
      )}

      {/* Composer with @mention autocomplete & capability-driven buttons */}
      <div className="composer-wrap">
        {mentionRange && mentionCandidates.length > 0 && (
          <div className="mention-popup">
            {mentionCandidates.map((cand, idx) => (
              <button
                key={cand.path}
                type="button"
                className={`mention-item ${idx === mentionIndex ? 'selected' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyMentionCandidate(cand);
                }}
              >
                <span>@{cand.path}</span>
                <span className="badge">{cand.kind || 'file'}</span>
              </button>
            ))}
          </div>
        )}

        {cmdError && (
          <div className="error-banner" style={{ marginBottom: 8 }}>
            {cmdError}
          </div>
        )}

        <div className="composer-box">
          <textarea
            ref={textareaRef}
            className="composer-textarea"
            placeholder="输入对话内容，输入 @ 补全工作区文件，输入 / 执行 Slash 命令，⌘/Ctrl + Enter 发送..."
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              updateMentionContext(e.target.value, e.target.selectionStart);
            }}
            onClick={(e) =>
              updateMentionContext(
                e.currentTarget.value,
                e.currentTarget.selectionStart,
              )
            }
            onKeyDown={handleComposerKeyDown}
          />

          <div className="composer-actions">
            <div style={{ fontSize: 11, color: 'var(--text-muted)', display: 'flex', gap: 8 }}>
              <span>
                <CornerDownLeft size={11} style={{ verticalAlign: 'middle' }} /> ⌘/Ctrl+Enter 发送
              </span>
              {selectedMentions.length > 0 && (
                <span className="badge mono">@{selectedMentions.length} 引用</span>
              )}
            </div>

            <div className="composer-buttons">
              {isRunning && (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => void handleInterrupt()}
                >
                  <OctagonX size={13} />
                  Interrupt
                </button>
              )}

              <button
                type="button"
                className="btn btn-sm"
                disabled={!isRunning || !supportsSteer || !draft.trim() || sending}
                title={
                  !supportsSteer
                    ? '当前 Harness 不支持 Steer 实时转向'
                    : !isRunning
                      ? '仅在轮次运行中可用'
                      : '实时介入当前执行轮次'
                }
                onClick={() => void submitAction('steer')}
              >
                <Navigation size={12} />
                Steer
              </button>

              <button
                type="button"
                className="btn btn-sm"
                disabled={!isRunning || !supportsFollowUp || !draft.trim() || sending}
                title={
                  !supportsFollowUp
                    ? '当前 Harness 不支持 FollowUp 排队追问'
                    : !isRunning
                      ? '仅在轮次运行中可用'
                      : '将追问排入当前轮次之后'
                }
                onClick={() => void submitAction('follow_up')}
              >
                <FastForward size={12} />
                FollowUp
              </button>

              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!draft.trim() || sending}
                onClick={() => void submitAction('submit')}
              >
                <Send size={12} />
                {sending ? '发送中...' : '发送'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
