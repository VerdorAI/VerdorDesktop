/**
 * `[Renderer]` 开放幽篁无框领域交互 SDUI 原语（`check_list` / `comment_thread`）及授权卡聚合导出。
 *
 * @remarks
 * 承接 `design/0078` 与 `spec/0005` / `spec/0007` / `spec/0008`：
 * - `check_list`：按 `fail → pending → pass → skipped` 优先级分组排序渲染流水线检查状态与摘要；
 * - `comment_thread`：无气泡 `<VerdorMarkdown profile="plugin-sdui">` 讨论流 + 轻量无框回复输入栏。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  MinusCircle,
  Send,
  XCircle,
} from 'lucide-react';
import { VerdorMarkdown } from '@/components/markdown';
import { cn } from '@/lib/utils';
import type { SduiNodeProps } from '../sduiStyles';
import { useSduiDataSlice } from './context';

export { SduiDeviceAuthCardNode, type SduiDeviceAuthCardProps } from './SduiDeviceAuthCardNode';

// ==============================
// 导出领域原语组件属性契约
// ==============================

/**
 * {@link SduiCheckListNode} 与 {@link SduiCommentThreadNode} 通用输入属性。
 */
export interface SduiDomainPrimitiveProps extends SduiNodeProps {
  /** 已解析的节点 `propsJson` 字典。 */
  readonly props: Record<string, unknown>;
}

// ==============================
// 私有检查列表与讨论条目归一化辅助
// ==============================

type CheckBucket = 'fail' | 'pending' | 'pass' | 'skipped';

interface NormalizedCheckItem {
  readonly id: string;
  readonly name: string;
  readonly bucket: CheckBucket;
  readonly duration?: string;
  readonly summary?: string;
  readonly url?: string;
}

interface NormalizedThreadComment {
  readonly id: string;
  readonly author: string;
  readonly role?: string;
  readonly createdAt?: string;
  readonly body: string;
}

const CHECK_BUCKET_ORDER: Readonly<Record<CheckBucket, number>> = {
  fail: 0,
  pending: 1,
  pass: 2,
  skipped: 3,
};

function classifyCheckBucket(rawStatus: string, rawConclusion: string): CheckBucket {
  const probe = `${rawConclusion} ${rawStatus}`.trim().toLowerCase();
  if (/fail|error|timed_out|action_required/.test(probe)) return 'fail';
  if (/pending|in_progress|queued|running|waiting/.test(probe)) return 'pending';
  if (/skip|neutral|cancel|stale/.test(probe)) return 'skipped';
  return 'pass';
}

function normalizeCheckItems(raw: unknown): NormalizedCheckItem[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { checks?: unknown }).checks)
      ? (raw as { checks: unknown[] }).checks
      : [];
  const items: NormalizedCheckItem[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const entry = list[i];
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const name = String(rec.name ?? rec.title ?? '').trim();
    if (!name) continue;
    const bucket = classifyCheckBucket(
      String(rec.status ?? ''),
      String(rec.conclusion ?? rec.state ?? ''),
    );
    const duration = String(rec.duration ?? rec.durationText ?? '').trim() || undefined;
    const summary = String(rec.summary ?? rec.detail ?? '').trim() || undefined;
    const url = String(rec.detailsUrl ?? rec.url ?? '').trim() || undefined;
    items.push({
      id: String(rec.id ?? `chk-${i}`),
      name,
      bucket,
      ...(duration ? { duration } : {}),
      ...(summary ? { summary } : {}),
      ...(url ? { url } : {}),
    });
  }
  return items.sort((a, b) => CHECK_BUCKET_ORDER[a.bucket] - CHECK_BUCKET_ORDER[b.bucket]);
}

function normalizeThreadComments(raw: unknown): NormalizedThreadComment[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedThreadComment[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const body = String(rec.body ?? rec.bodyMarkdown ?? '').trim();
    if (!body) continue;
    const role = String(rec.role ?? rec.authorAssociation ?? '').trim() || undefined;
    const createdAt = String(rec.createdAt ?? rec.time ?? '').trim() || undefined;
    out.push({
      id: String(rec.id ?? `cm-${i}`),
      author: String(rec.author ?? '参与者'),
      ...(role ? { role } : {}),
      ...(createdAt ? { createdAt } : {}),
      body,
    });
  }
  return out;
}

function renderCheckBucketIcon(bucket: CheckBucket): React.ReactNode {
  switch (bucket) {
    case 'fail':
      return <XCircle className="size-3.5 shrink-0 text-destructive" strokeWidth={1.85} />;
    case 'pending':
      return (
        <Loader2
          className="size-3.5 shrink-0 spin-slow text-[var(--verdor-amber)]"
          strokeWidth={1.85}
        />
      );
    case 'skipped':
      return <MinusCircle className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.85} />;
    case 'pass':
    default:
      return (
        <CheckCircle2 className="size-3.5 shrink-0 text-[var(--diff-add-fg)]" strokeWidth={1.85} />
      );
  }
}

// ==============================
// 导出领域原语组件
// ==============================

/**
 * `[Renderer]` 渲染流水线/检查状态紧凑列表原语（`kind: "check_list"`）。
 */
export const SduiCheckListNode: React.FC<SduiDomainPrimitiveProps> = ({
  node,
  props,
  state,
  onStateChange,
  onAction,
}) => {
  const { data: sliceData, loading } = useSduiDataSlice<unknown>(
    node.dataKey,
    props.dataParams as Record<string, unknown> | undefined,
  );
  const checks = React.useMemo(() => {
    const fromSlice = normalizeCheckItems(sliceData);
    return fromSlice.length > 0 ? fromSlice : normalizeCheckItems(props.checks ?? props.items);
  }, [props.checks, props.items, sliceData]);

  const stateKey = node.stateKey || 'active_check';
  const activeId = String(state[stateKey] ?? '');

  if (checks.length === 0) {
    return (
      <div
        data-sdui-node={node.id}
        data-sdui-kind="check_list"
        className="px-3 py-5 text-center text-[12px] text-muted-foreground select-none"
      >
        {loading ? '正在读取检查状态…' : '暂无检查流水线记录'}
      </div>
    );
  }

  return (
    <div
      data-sdui-node={node.id}
      data-sdui-kind="check_list"
      className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1.5 py-1.5 select-none"
    >
      {checks.map((chk) => {
        const isSelected = activeId === chk.id;
        return (
          <div
            key={chk.id}
            data-sdui-check-item={chk.id}
            data-check-status={chk.bucket}
            data-selected={isSelected ? 'true' : undefined}
            onClick={() => {
              onStateChange(stateKey, chk.id);
              if (!node.clientOnly && node.actionId) {
                onAction({
                  actionId: node.actionId,
                  actionKind: node.actionKind || 'call_plugin_action',
                  payloadJson: JSON.stringify({ id: chk.id, name: chk.name, [stateKey]: chk.id }),
                });
              }
            }}
            className={cn(
              'group relative flex min-h-[30px] items-center justify-between gap-2 rounded-md px-2.5 py-1 text-[12px] tx-fast cursor-pointer',
              isSelected ? 'bg-accent text-foreground' : 'hover:bg-accent/55',
            )}
          >
            {isSelected ? (
              <span
                aria-hidden="true"
                className="absolute left-0.5 top-1.5 bottom-1.5 w-[2.5px] rounded-[1px] bg-emphasis"
              />
            ) : null}
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {renderCheckBucketIcon(chk.bucket)}
              <span className="truncate font-medium text-foreground">{chk.name}</span>
              {chk.summary ? (
                <span className="truncate text-[11px] text-muted-foreground">{chk.summary}</span>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {chk.duration ? (
                <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                  {chk.duration}
                </span>
              ) : null}
              {chk.url ? (
                <button
                  type="button"
                  aria-label={`打开 ${chk.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onAction({
                      actionId: 'open_check_url',
                      actionKind: 'open_link',
                      payloadJson: JSON.stringify({ url: chk.url }),
                    });
                  }}
                  className="flex size-5 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-card hover:text-emphasis"
                >
                  <ExternalLink className="size-3" strokeWidth={1.75} />
                </button>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
};

/**
 * `[Renderer]` 渲染无气泡 Markdown 讨论流与轻量回复栏原语（`kind: "comment_thread"`）。
 */
export const SduiCommentThreadNode: React.FC<SduiDomainPrimitiveProps> = ({
  node,
  props,
  onAction,
}) => {
  const { data: sliceData } = useSduiDataSlice<Record<string, unknown>>(
    node.dataKey,
    props.dataParams as Record<string, unknown> | undefined,
  );
  const [replyDraft, setReplyDraft] = React.useState('');

  const mergedSource =
    sliceData && typeof sliceData === 'object' ? { ...props, ...sliceData } : props;
  const bodyTitle = String(mergedSource.bodyTitle ?? '').trim();
  const bodyAuthor = String(mergedSource.bodyAuthor ?? '').trim();
  const bodyCreatedAt = String(mergedSource.bodyCreatedAt ?? '').trim();
  const bodyMarkdown = String(
    mergedSource.bodyMarkdown ?? mergedSource.body ?? node.text ?? '',
  ).trim();
  const comments = React.useMemo(
    () => normalizeThreadComments(mergedSource.comments),
    [mergedSource.comments],
  );
  const replyActionId = String(mergedSource.replyActionId ?? node.actionId ?? '').trim();
  const replyPlaceholder =
    typeof mergedSource.replyPlaceholder === 'string' && mergedSource.replyPlaceholder
      ? mergedSource.replyPlaceholder
      : '撰写回复…';

  const handleSubmitReply = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = replyDraft.trim();
    if (!clean || !replyActionId) return;
    onAction({
      actionId: replyActionId,
      actionKind: node.actionKind || 'call_plugin_action',
      payloadJson: JSON.stringify({ body: clean }),
    });
    setReplyDraft('');
  };

  return (
    <div
      data-sdui-node={node.id}
      data-sdui-kind="comment_thread"
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="min-h-0 flex-1 divide-y divide-border/55 overflow-y-auto px-4 py-3">
        {bodyTitle || bodyMarkdown ? (
          <article data-slot="sdui-thread-root-post" className="space-y-2 pb-3.5">
            {bodyTitle ? (
              <h4 className="text-[14px] font-semibold text-foreground select-text">{bodyTitle}</h4>
            ) : null}
            {bodyAuthor || bodyCreatedAt ? (
              <div className="flex items-center gap-2 text-[11px] text-muted-foreground select-none">
                {bodyAuthor ? (
                  <span className="font-medium text-foreground">{bodyAuthor}</span>
                ) : null}
                {bodyCreatedAt ? <span className="font-mono">{bodyCreatedAt}</span> : null}
              </div>
            ) : null}
            {bodyMarkdown ? (
              <div className="text-[12.5px] text-foreground select-text">
                <VerdorMarkdown profile="plugin-sdui" content={bodyMarkdown} />
              </div>
            ) : null}
          </article>
        ) : null}

        {comments.map((cm) => (
          <article key={cm.id} data-sdui-thread-comment={cm.id} className="space-y-1.5 py-3">
            <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground select-none">
              <div className="flex items-center gap-1.5">
                <span className="font-medium text-foreground">{cm.author}</span>
                {cm.role ? (
                  <span className="rounded bg-muted px-1.5 py-px font-mono text-[10px]">
                    {cm.role}
                  </span>
                ) : null}
              </div>
              {cm.createdAt ? (
                <span className="font-mono text-[10.5px]">{cm.createdAt}</span>
              ) : null}
            </div>
            <div className="text-[12.5px] text-foreground select-text">
              <VerdorMarkdown profile="plugin-sdui" content={cm.body} />
            </div>
          </article>
        ))}

        {!bodyMarkdown && comments.length === 0 ? (
          <div className="py-6 text-center text-[12px] text-muted-foreground select-none">
            暂无讨论内容
          </div>
        ) : null}
      </div>

      {replyActionId ? (
        <form
          onSubmit={handleSubmitReply}
          data-slot="sdui-thread-reply-bar"
          className="flex shrink-0 items-end gap-2 border-t border-border/60 bg-background px-3.5 py-2.5 select-none"
        >
          <textarea
            rows={1}
            data-sdui-thread-reply-input={node.id}
            value={replyDraft}
            onChange={(e) => setReplyDraft(e.target.value)}
            placeholder={replyPlaceholder}
            className="min-h-8 flex-1 resize-y rounded-md border border-input bg-card px-2.5 py-1.5 text-[12px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none select-text"
          />
          <button
            type="submit"
            disabled={!replyDraft.trim()}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md bg-primary px-2.5 text-[12px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Send className="size-3" strokeWidth={1.8} />
            <span>发送</span>
          </button>
        </form>
      ) : null}
    </div>
  );
};
