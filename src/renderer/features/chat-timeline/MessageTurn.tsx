import * as React from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  CornerDownRight,
  History,
  Terminal,
  Zap,
} from 'lucide-react';
import type {
  HarnessCapabilities__Output,
  PendingApproval__Output,
} from '@shared/types/index';
import { CodeBlock } from '@/components/common/CodeBlock';
import { evaluateHarnessFeature } from '@/entities/harness/capabilities';
import type {
  MessageTimelineItem,
  TimelineItem,
  TimelineTurn,
} from '@/entities/timeline/index';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { ActivityTimeline, type ActivityTimelineNode } from './ActivityTimeline';

export interface MessageTurnProps {
  turn: TimelineTurn;
  /** True only for the live streaming tail turn. */
  isActiveTurn?: boolean;
  /** True for snapshot-hydrated history turns or virtualized rows (suppresses blur replay). */
  isHydrated?: boolean;
  /** Shared per-session Set preventing ActivityTimeline entrance replay across remounts. */
  animatedStepIds?: Set<string>;
  /** Pending approvals belonging to this turn (anchored at timeline tail). */
  pendingApprovals?: readonly PendingApproval__Output[];
  capabilities?: HarnessCapabilities__Output | null;
  onOpenDiff?: (filePath?: string) => void;
  onOpenCheckpoints?: () => void;
  className?: string;
}

type TurnSegment =
  | { readonly kind: 'user'; readonly item: MessageTimelineItem }
  | { readonly kind: 'steer'; readonly item: MessageTimelineItem }
  | { readonly kind: 'follow_up'; readonly item: MessageTimelineItem }
  | { readonly kind: 'assistant'; readonly item: MessageTimelineItem }
  | { readonly kind: 'slash'; readonly item: MessageTimelineItem }
  | { readonly kind: 'system'; readonly item: MessageTimelineItem }
  | { readonly kind: 'activity'; readonly id: string; readonly nodes: ActivityTimelineNode[] };

function isActivityItem(item: TimelineItem): item is ActivityTimelineNode {
  return (
    item.kind === 'thinking' ||
    item.kind === 'tool_call' ||
    item.kind === 'approval_resolved'
  );
}

function groupTurnSegments(items: readonly TimelineItem[]): TurnSegment[] {
  const segments: TurnSegment[] = [];
  let currentActivity: ActivityTimelineNode[] | null = null;

  const flushActivity = () => {
    if (currentActivity && currentActivity.length > 0) {
      segments.push({
        kind: 'activity',
        id: `act-${currentActivity[0].id}`,
        nodes: currentActivity,
      });
      currentActivity = null;
    }
  };

  for (const item of items) {
    if (isActivityItem(item)) {
      if (!currentActivity) {
        currentActivity = [];
      }
      currentActivity.push(item);
      continue;
    }

    flushActivity();

    switch (item.kind) {
      case 'user':
        segments.push({ kind: 'user', item });
        break;
      case 'steer':
        segments.push({ kind: 'steer', item });
        break;
      case 'follow_up':
        segments.push({ kind: 'follow_up', item });
        break;
      case 'assistant':
        segments.push({ kind: 'assistant', item });
        break;
      case 'slash':
        segments.push({ kind: 'slash', item });
        break;
      case 'system':
        segments.push({ kind: 'system', item });
        break;
    }
  }

  flushActivity();
  return segments;
}

type MarkdownBlock =
  | { readonly type: 'code'; readonly language: string; readonly code: string }
  | { readonly type: 'heading'; readonly level: number; readonly text: string }
  | { readonly type: 'quote'; readonly text: string }
  | { readonly type: 'list'; readonly ordered: boolean; readonly items: string[] }
  | { readonly type: 'hr' }
  | { readonly type: 'paragraph'; readonly text: string };

function parseMarkdownBlocks(raw: string): MarkdownBlock[] {
  const normalized = raw.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';

    // Fenced code block (supports unclosed fences while streaming)
    const fenceMatch = line.match(/^```([A-Za-z0-9_+.-]*)\s*$/);
    if (fenceMatch) {
      const language = fenceMatch[1] || '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i] ?? '')) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      if (i < lines.length && /^```\s*$/.test(lines[i] ?? '')) {
        i += 1;
      }
      blocks.push({ type: 'code', language, code: codeLines.join('\n') });
      continue;
    }

    if (!line.trim()) {
      i += 1;
      continue;
    }

    if (/^(\*\s*\*\s*\*|-\s*-\s*-|_\s*_\s*_)\s*$/.test(line.trim())) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i] ?? '')) {
        quoteLines.push((lines[i] ?? '').replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'quote', text: quoteLines.join('\n') });
      continue;
    }

    const unorderedMatch = line.match(/^\s*[-*•]\s+(.+)$/);
    if (unorderedMatch) {
      const items: string[] = [];
      while (i < lines.length) {
        const m = (lines[i] ?? '').match(/^\s*[-*•]\s+(.+)$/);
        if (!m) break;
        items.push(m[1]);
        i += 1;
      }
      blocks.push({ type: 'list', ordered: false, items });
      continue;
    }

    const orderedMatch = line.match(/^\s*\d+\.\s+(.+)$/);
    if (orderedMatch) {
      const items: string[] = [];
      while (i < lines.length) {
        const m = (lines[i] ?? '').match(/^\s*\d+\.\s+(.+)$/);
        if (!m) break;
        items.push(m[1]);
        i += 1;
      }
      blocks.push({ type: 'list', ordered: true, items });
      continue;
    }

    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i] ?? '';
      if (
        !cur.trim() ||
        /^```/.test(cur) ||
        /^#{1,4}\s+/.test(cur) ||
        /^>\s?/.test(cur) ||
        /^\s*[-*•]\s+/.test(cur) ||
        /^\s*\d+\.\s+/.test(cur)
      ) {
        break;
      }
      paraLines.push(cur);
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', text: paraLines.join('\n') });
    }
  }

  return blocks;
}

function renderInlineMarkdown(text: string, codeBgClass = 'bg-muted'): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRegex = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let keyIdx = 0;
  let match: RegExpExecArray | null = tokenRegex.exec(text);

  while (match) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={`ic-${keyIdx++}`}
          className={cn(
            'rounded px-1.5 py-0.5 font-mono text-[13px] text-foreground',
            codeBgClass,
          )}
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={`b-${keyIdx++}`} className="font-medium text-foreground">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('[') && match[2] && match[3]) {
      nodes.push(
        <a
          key={`a-${keyIdx++}`}
          href={match[3]}
          target="_blank"
          rel="noreferrer noopener"
          className="text-primary underline decoration-primary/40 underline-offset-4 hover:decoration-primary"
        >
          {match[2]}
        </a>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={`em-${keyIdx++}`} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    } else {
      nodes.push(token);
    }

    lastIndex = match.index + token.length;
    match = tokenRegex.exec(text);
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

const AssistantProse = React.memo(function AssistantProse({ text }: { text: string }) {
  const blocks = React.useMemo(() => parseMarkdownBlocks(text), [text]);

  if (blocks.length === 0) return null;

  return (
    <div
      data-slot="assistant-prose"
      className="space-y-3 text-[15px] leading-[1.7] text-foreground"
    >
      {blocks.map((block, idx) => {
        switch (block.type) {
          case 'code':
            return (
              <CodeBlock
                key={`code-${idx}`}
                code={block.code}
                language={block.language || undefined}
                collapseThreshold={80}
              />
            );
          case 'heading': {
            const cls =
              block.level === 1
                ? 'pt-1 text-[19px] font-medium tracking-[-0.01em] text-foreground'
                : block.level === 2
                  ? 'pt-1 text-[17px] font-medium tracking-[-0.01em] text-foreground'
                  : 'pt-0.5 text-[15.5px] font-medium text-foreground';
            return (
              <div key={`h-${idx}`} role="heading" aria-level={block.level + 1} className={cls}>
                {renderInlineMarkdown(block.text)}
              </div>
            );
          }
          case 'quote':
            return (
              <blockquote
                key={`q-${idx}`}
                className="border-l-2 border-border pl-3.5 text-[14.5px] text-muted-foreground whitespace-pre-wrap"
              >
                {renderInlineMarkdown(block.text)}
              </blockquote>
            );
          case 'list':
            if (block.ordered) {
              return (
                <ol key={`ol-${idx}`} className="list-decimal space-y-1.5 pl-5">
                  {block.items.map((itemText, liIdx) => (
                    <li key={liIdx}>{renderInlineMarkdown(itemText)}</li>
                  ))}
                </ol>
              );
            }
            return (
              <ul key={`ul-${idx}`} className="list-disc space-y-1.5 pl-5">
                {block.items.map((itemText, liIdx) => (
                  <li key={liIdx}>{renderInlineMarkdown(itemText)}</li>
                ))}
              </ul>
            );
          case 'hr':
            return <hr key={`hr-${idx}`} className="my-2 border-border" />;
          case 'paragraph':
            return (
              <p key={`p-${idx}`} className="whitespace-pre-wrap break-words">
                {renderInlineMarkdown(block.text)}
              </p>
            );
        }
      })}
    </div>
  );
});

/**
 * Frozen immutable Turn renderer (`React.memo`).
 * - User prompts sit inside a warm subtle rounded block (`bg-secondary rounded-2xl`).
 * - Assistant prose is completely bubble-free directly on the canvas (`15px / 1.7`).
 * - Tool calls, thinking, Git events, and approvals render inside a unified card-less `ActivityTimeline`.
 */
export const MessageTurn = React.memo(function MessageTurn({
  turn,
  isActiveTurn = false,
  isHydrated = false,
  animatedStepIds,
  pendingApprovals,
  capabilities,
  onOpenDiff,
  onOpenCheckpoints,
  className,
}: MessageTurnProps) {
  const [copied, setCopied] = React.useState(false);

  const segments = React.useMemo(() => groupTurnSegments(turn.items), [turn.items]);
  const lastActivityIdx = React.useMemo(() => {
    for (let i = segments.length - 1; i >= 0; i--) {
      if (segments[i].kind === 'activity') return i;
    }
    return -1;
  }, [segments]);

  const assistantPlainText = React.useMemo(() => {
    return turn.items
      .filter((item): item is MessageTimelineItem => item.kind === 'assistant')
      .map((item) => item.text)
      .join('\n\n')
      .trim();
  }, [turn.items]);

  const checkpointEval = React.useMemo(
    () => evaluateHarnessFeature(capabilities ?? null, 'checkpointUndo'),
    [capabilities],
  );

  const handleCopyReply = React.useCallback(async () => {
    if (!assistantPlainText) return;
    try {
      await navigator.clipboard.writeText(assistantPlainText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  }, [assistantPlainText]);

  const handleOpenCheckpoints = React.useCallback(() => {
    if (!checkpointEval.supported) return;
    if (onOpenCheckpoints) {
      onOpenCheckpoints();
      return;
    }
    useWorkspaceStore.getState().setInspectorTab('checkpoints');
    useUiStore.getState().setInspectorOpen(true);
  }, [checkpointEval.supported, onOpenCheckpoints]);

  const hasPendingApprovals = Boolean(pendingApprovals && pendingApprovals.length > 0);
  const showFooterActions = !isActiveTurn && assistantPlainText.length > 0;

  if (segments.length === 0 && !hasPendingApprovals) {
    return null;
  }

  return (
    <article
      data-slot="message-turn"
      data-turn-id={turn.turnId}
      data-turn-status={turn.status}
      className={cn('flex flex-col gap-4', className)}
    >
      {segments.map((seg, idx) => {
        if (seg.kind === 'user') {
          return (
            <div key={seg.item.id} className="flex justify-end">
              <div
                data-slot="user-message"
                className="max-w-[82%] rounded-2xl bg-secondary px-4 py-2.5 text-[14.5px] leading-[1.6] text-foreground whitespace-pre-wrap break-words"
              >
                {renderInlineMarkdown(seg.item.text, 'bg-background/70')}
              </div>
            </div>
          );
        }

        if (seg.kind === 'steer' || seg.kind === 'follow_up') {
          const isSteer = seg.kind === 'steer';
          return (
            <div key={seg.item.id} className="flex justify-end">
              <div className="max-w-[78%] rounded-2xl border border-border/80 bg-secondary/75 px-3.5 py-2 text-[13.5px] leading-[1.55] text-foreground">
                <div className="mb-1 flex items-center gap-1 text-[11.5px] font-medium text-primary">
                  {isSteer ? (
                    <>
                      <Zap className="size-3" strokeWidth={2} />
                      <span>Steer 插队</span>
                    </>
                  ) : (
                    <>
                      <CornerDownRight className="size-3" strokeWidth={2} />
                      <span>FollowUp 追问</span>
                    </>
                  )}
                </div>
                <div className="whitespace-pre-wrap break-words">{seg.item.text}</div>
              </div>
            </div>
          );
        }

        if (seg.kind === 'assistant') {
          return <AssistantProse key={seg.item.id} text={seg.item.text} />;
        }

        if (seg.kind === 'activity') {
          const attachPendingHere = hasPendingApprovals && idx === lastActivityIdx;
          return (
            <ActivityTimeline
              key={seg.id}
              nodes={seg.nodes}
              pendingApprovals={attachPendingHere ? pendingApprovals : undefined}
              isTurnActive={isActiveTurn}
              isHydrated={isHydrated}
              animatedStepIds={animatedStepIds}
              onOpenDiff={onOpenDiff}
            />
          );
        }

        if (seg.kind === 'slash') {
          return (
            <div
              key={seg.item.id}
              data-slot="slash-output"
              className="space-y-1.5 rounded-xl border border-border/80 bg-muted/45 px-3.5 py-2.5 text-[13px]"
            >
              <div className="flex items-center gap-1.5 font-mono text-[12px] font-medium text-foreground">
                <Terminal className="size-3.5 text-muted-foreground" strokeWidth={1.8} />
                <span>/{seg.item.command || 'command'}</span>
                {seg.item.isError ? (
                  <span className="text-destructive">执行失败</span>
                ) : null}
              </div>
              {seg.item.text ? (
                <pre
                  className={cn(
                    'overflow-x-auto font-mono text-[12px] leading-[1.6] whitespace-pre-wrap',
                    seg.item.isError ? 'text-destructive' : 'text-muted-foreground',
                  )}
                >
                  {seg.item.text}
                </pre>
              ) : null}
            </div>
          );
        }

        // System notice
        return (
          <div
            key={seg.item.id}
            data-slot="system-notice"
            className={cn(
              'flex items-center gap-2 text-[12.5px]',
              seg.item.isError ? 'text-destructive' : 'text-muted-foreground',
            )}
          >
            {seg.item.isError ? (
              <AlertCircle className="size-3.5 shrink-0" strokeWidth={1.85} />
            ) : null}
            <span>{seg.item.text}</span>
          </div>
        );
      })}

      {/* If this turn has pending approvals without a preceding activity group, anchor them cleanly */}
      {hasPendingApprovals && lastActivityIdx === -1 ? (
        <ActivityTimeline
          nodes={[]}
          pendingApprovals={pendingApprovals}
          isTurnActive={isActiveTurn}
          isHydrated={isHydrated}
          animatedStepIds={animatedStepIds}
          onOpenDiff={onOpenDiff}
        />
      ) : null}

      {showFooterActions ? (
        <div
          data-slot="turn-actions"
          className="flex items-center gap-1 pt-0.5 text-muted-foreground"
        >
          <button
            type="button"
            onClick={() => void handleCopyReply()}
            title={copied ? '已复制回复' : '复制回复'}
            aria-label="复制回复"
            className="flex h-7 items-center gap-1 rounded-md px-1.5 text-[12px] tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            {copied ? (
              <>
                <Check className="size-3.5 text-primary" strokeWidth={2} />
                <span className="text-primary">已复制</span>
              </>
            ) : (
              <Copy className="size-3.5" strokeWidth={1.75} />
            )}
          </button>

          <button
            type="button"
            onClick={handleOpenCheckpoints}
            disabled={!checkpointEval.supported}
            title={checkpointEval.reason ?? '查看与回退检查点'}
            className={cn(
              'flex h-7 items-center gap-1 rounded-md px-2 text-[12px] tx-fast',
              checkpointEval.supported
                ? 'cursor-pointer hover:bg-accent hover:text-foreground'
                : 'cursor-not-allowed opacity-45',
            )}
          >
            <History className="size-3.5" strokeWidth={1.75} />
            <span>检查点</span>
          </button>
        </div>
      ) : null}
    </article>
  );
});
