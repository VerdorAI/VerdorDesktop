/**
 * `[Renderer]` `diff_viewer` 原语的行内审阅评论卡片、行下批注编辑器与底部毛玻璃 `Pending Review` 汇总坞。
 *
 * @remarks
 * 承接 `design/0009`、`design/0078` 与 `spec/0007` / `spec/0008`：
 * - 行内评论正文采用 `<VerdorMarkdown profile="plugin-sdui" />` 流式呈现并显式开放 `select-text`；
 * - 待发批注本地暂存于 `pendingReviews`，底部悬浮汇总条采用语义毛玻璃层级（`z-[var(--z-local-float)]`），
 *   支持一键汇总引用至对话输入舱（`compose_quote`）或提交至插件审阅动作（`reviewSubmitActionId`）。
 */

import * as React from 'react';
import { MessageSquareQuote, Send, Trash2, X } from 'lucide-react';
import { VerdorMarkdown } from '@/components/markdown';
import type { SduiActionContext } from '../sduiStyles';

// ==============================
// 导出差异审阅数据结构契约
// ==============================

/**
 * 远端或已持久化在单文件某行上的审阅评论条目。
 */
export interface SduiDiffCommentItem {
  /** 评论唯一标识。 */
  readonly id: string;
  /** 关联的 1-based 目标行号。 */
  readonly line: number;
  /** 评论作者显示名或登录名。 */
  readonly author: string;
  /** 可选展示时间戳文本。 */
  readonly createdAt?: string;
  /** Markdown 格式评论正文。 */
  readonly body: string;
}

/**
 * `diff_viewer` 原语单文件差异描述结构。
 */
export interface SduiDiffFileEntry {
  /** 文件相对路径。 */
  readonly path: string;
  /** 重命名变更前的旧路径。 */
  readonly previousPath?: string;
  /** Git 变更状态码（`'A'` / `'M'` / `'D'` / `'R'` 等）。 */
  readonly status?: string;
  /** 新增行数。 */
  readonly additions?: number;
  /** 删除行数。 */
  readonly deletions?: number;
  /** 内联 Unified Diff 补丁文本；大补丁可留空并通过 `patchDataKey` 按需拉取。 */
  readonly unifiedDiff?: string;
  /** 按需拉取单文件补丁的 `QueryPluginData` 切片键。 */
  readonly patchDataKey?: string;
  /** 是否因超过 `256 KiB` 上限被安全截断。 */
  readonly truncated?: boolean;
  /** 是否为二进制文件。 */
  readonly isBinary?: boolean;
  /** 已存在的行内审阅评论列表。 */
  readonly comments?: readonly SduiDiffCommentItem[];
}

/**
 * 用户在本地新建、待统一提交或引用至对话的单条行级审阅草稿。
 */
export interface SduiPendingReviewDraft {
  /** 本地草稿唯一 ID。 */
  readonly id: string;
  /** 所属文件相对路径。 */
  readonly path: string;
  /** 1-based 行号。 */
  readonly line: number;
  /** 批注正文内容。 */
  readonly body: string;
}

// ==============================
// 导出行内评论与草稿输入组件
// ==============================

/**
 * {@link SduiDiffLineThread} 行下审阅卡片与草稿输入属性。
 */
export interface SduiDiffLineThreadProps {
  /** 所属文件路径。 */
  readonly filePath: string;
  /** 目标行号。 */
  readonly line: number;
  /** 该行已有的远端评论集合。 */
  readonly comments: readonly SduiDiffCommentItem[];
  /** 该行已加入本地待发队列的草稿集合。 */
  readonly pendingDrafts: readonly SduiPendingReviewDraft[];
  /** 当前行是否展开新建批注输入框。 */
  readonly isComposing: boolean;
  /** 是否允许调整行号（从文件头发起批注时开放）。 */
  readonly editableLine?: boolean;
  /** 提交新草稿至本地 `pendingReviews` 队列。 */
  readonly onAddDraft: (line: number, body: string) => void;
  /** 移除单条本地草稿。 */
  readonly onRemoveDraft: (draftId: string) => void;
  /** 关闭当前行新建输入框。 */
  readonly onCancelCompose: () => void;
}

/**
 * `[Renderer]` 渲染单行下方的审阅评论列表与轻量批注输入框。
 */
export const SduiDiffLineThread: React.FC<SduiDiffLineThreadProps> = ({
  filePath,
  line,
  comments,
  pendingDrafts,
  isComposing,
  editableLine = false,
  onAddDraft,
  onRemoveDraft,
  onCancelCompose,
}) => {
  const [draftBody, setDraftBody] = React.useState('');
  const [targetLine, setTargetLine] = React.useState<number>(line > 0 ? line : 1);

  React.useEffect(() => {
    if (line > 0) setTargetLine(line);
  }, [line]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draftBody.trim();
    if (!clean) return;
    onAddDraft(Math.max(1, Math.trunc(targetLine || 1)), clean);
    setDraftBody('');
  };

  if (comments.length === 0 && pendingDrafts.length === 0 && !isComposing) {
    return null;
  }

  return (
    <div
      data-slot="sdui-diff-line-thread"
      data-file-path={filePath}
      data-line={line}
      className="space-y-2 border-y border-border/60 bg-muted/25 px-3.5 py-2.5 font-sans text-[12px]"
    >
      {comments.map((c) => (
        <div key={c.id} data-sdui-review-comment={c.id} className="space-y-1">
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground select-none">
            <div className="flex items-center gap-1.5">
              <span className="font-medium text-foreground">{c.author}</span>
              {c.line > 0 ? <span className="font-mono">L{c.line}</span> : null}
            </div>
            {c.createdAt ? <span className="font-mono text-[10.5px]">{c.createdAt}</span> : null}
          </div>
          <div className="text-[12px] text-foreground select-text">
            <VerdorMarkdown profile="plugin-sdui" content={c.body} />
          </div>
        </div>
      ))}

      {pendingDrafts.map((d) => (
        <div
          key={d.id}
          data-sdui-pending-review-item={d.id}
          className="flex items-start justify-between gap-2 rounded-md border border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/10 px-2.5 py-1.5"
        >
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-[var(--verdor-amber)] select-none">
              <span>待提交批注</span>
              <span className="font-mono">L{d.line}</span>
            </div>
            <p className="whitespace-pre-wrap break-words text-[12px] text-foreground select-text">
              {d.body}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onRemoveDraft(d.id)}
            aria-label="删除待发批注"
            className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground cursor-pointer hover:text-destructive"
          >
            <Trash2 className="size-3" />
          </button>
        </div>
      ))}

      {isComposing ? (
        <form onSubmit={handleSubmit} className="space-y-2 pt-0.5 select-none">
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <div className="flex items-center gap-1.5">
              <span>添加行级批注</span>
              {editableLine ? (
                <label className="inline-flex items-center gap-1 font-mono">
                  <span>行号</span>
                  <input
                    type="number"
                    min={1}
                    value={targetLine}
                    onChange={(e) => setTargetLine(Number(e.target.value) || 1)}
                    className="h-5 w-14 rounded border border-input bg-background px-1.5 font-mono text-[11px] text-foreground focus:border-primary focus:outline-none"
                  />
                </label>
              ) : (
                <span className="font-mono">L{targetLine}</span>
              )}
            </div>
            <button
              type="button"
              onClick={onCancelCompose}
              aria-label="取消批注"
              className="flex size-5 items-center justify-center rounded text-muted-foreground cursor-pointer hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>
          <textarea
            rows={2}
            data-sdui-inline-comment-input={filePath}
            value={draftBody}
            onChange={(e) => setDraftBody(e.target.value)}
            placeholder="输入审阅意见，可加入待提交队列统一发送…"
            className="w-full resize-y rounded-md border border-input bg-background px-2.5 py-1.5 text-[12px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
          />
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={onCancelCompose}
              className="inline-flex h-6.5 items-center rounded-md border border-border bg-card px-2.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:text-foreground"
            >
              取消
            </button>
            <button
              type="submit"
              data-sdui-inline-comment-add={filePath}
              disabled={!draftBody.trim()}
              className="inline-flex h-6.5 items-center rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              加入待发审阅
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
};

// ==============================
// 导出底部毛玻璃 Pending Review 汇总坞
// ==============================

/**
 * {@link SduiPendingReviewDock} 底部待发审阅汇总条属性。
 */
export interface SduiPendingReviewDockProps {
  /** 当前累积的待发审阅草稿队列。 */
  readonly drafts: readonly SduiPendingReviewDraft[];
  /** 可选提交至插件侧审批/发表的动作 ID。 */
  readonly reviewSubmitActionId?: string;
  /** 清空草稿队列回调。 */
  readonly onClearDrafts: () => void;
  /** SDUI 动作派发器。 */
  readonly onAction: (action: SduiActionContext) => void;
}

/**
 * `[Renderer]` 底部毛玻璃 `Pending Review` 悬浮汇总坞。
 */
export const SduiPendingReviewDock: React.FC<SduiPendingReviewDockProps> = ({
  drafts,
  reviewSubmitActionId,
  onClearDrafts,
  onAction,
}) => {
  if (drafts.length === 0) return null;

  const handleQuoteToChat = () => {
    const formatted = drafts
      .map((d) => `- \`${d.path}:${d.line}\`：${d.body}`)
      .join('\n');
    onAction({
      actionId: 'quote_pending_reviews',
      actionKind: 'compose_quote',
      payloadJson: JSON.stringify({ text: `代码审阅意见（${drafts.length} 条）：\n${formatted}` }),
    });
  };

  const handleSubmitReview = () => {
    if (!reviewSubmitActionId) return;
    onAction({
      actionId: reviewSubmitActionId,
      actionKind: 'call_plugin_action',
      payloadJson: JSON.stringify({
        comments: drafts.map((d) => ({ path: d.path, line: d.line, body: d.body })),
      }),
    });
    onClearDrafts();
  };

  return (
    <div
      data-slot="sdui-pending-review-dock"
      className="sticky bottom-2 z-[var(--z-local-float)] mx-3 mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/80 bg-popover/90 px-3 py-2 shadow-sm backdrop-blur-md select-none"
    >
      <div className="flex items-center gap-2 text-[12px]">
        <span className="inline-flex h-5 items-center rounded-md bg-[var(--verdor-amber)]/15 px-1.5 font-mono text-[11px] font-medium text-[var(--verdor-amber)] tabular-nums">
          {drafts.length}
        </span>
        <span className="font-medium text-foreground">条待发审阅批注</span>
      </div>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          data-sdui-review-quote-btn="true"
          onClick={handleQuoteToChat}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:border-emphasis/45 hover:text-emphasis"
        >
          <MessageSquareQuote className="size-3.5" strokeWidth={1.75} />
          <span>引用至对话</span>
        </button>
        {reviewSubmitActionId ? (
          <button
            type="button"
            data-sdui-review-submit-btn="true"
            onClick={handleSubmitReview}
            className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
          >
            <Send className="size-3" strokeWidth={1.75} />
            <span>提交审阅</span>
          </button>
        ) : null}
      </div>
    </div>
  );
};
