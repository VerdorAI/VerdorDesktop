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
import {
  Streamdown,
  defaultRehypePlugins,
  type Components as StreamdownComponents,
} from 'streamdown';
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
import { SmartThreadLink } from '@/features/link-preview';
import { cn } from '@/lib/utils';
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

function buildStreamdownRehypePlugins() {
  const plugins: NonNullable<React.ComponentProps<typeof Streamdown>['rehypePlugins']> = [];
  if (defaultRehypePlugins.raw) {
    plugins.push(defaultRehypePlugins.raw);
  }
  const sanitizeEntry = defaultRehypePlugins.sanitize;
  if (Array.isArray(sanitizeEntry) && sanitizeEntry.length >= 2) {
    const [sanitizeFn, rawOpts] = sanitizeEntry;
    const opts = (rawOpts ?? {}) as {
      protocols?: { href?: string[]; [key: string]: unknown };
      [key: string]: unknown;
    };
    const existingHrefProtocols = Array.isArray(opts.protocols?.href)
      ? opts.protocols.href
      : ['http', 'https', 'mailto'];
    const mergedHrefProtocols = Array.from(
      new Set([...existingHrefProtocols, 'file', 'verdor', 'zephyr', 'streamdown']),
    );
    plugins.push([
      sanitizeFn,
      {
        ...opts,
        protocols: {
          ...opts.protocols,
          href: mergedHrefProtocols,
        },
      },
    ]);
  } else if (sanitizeEntry) {
    plugins.push(sanitizeEntry);
  }
  if (defaultRehypePlugins.undoubleClobberPrefix) {
    plugins.push(defaultRehypePlugins.undoubleClobberPrefix);
  }
  return plugins;
}

const STREAMDOWN_REHYPE_PLUGINS = buildStreamdownRehypePlugins();

function extractCodeText(children: React.ReactNode): string {
  if (typeof children === 'string' || typeof children === 'number') {
    return String(children);
  }
  if (Array.isArray(children)) {
    return children.map(extractCodeText).join('');
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(children)) {
    return extractCodeText(children.props.children);
  }
  return '';
}

const STREAMDOWN_COMPONENTS: StreamdownComponents = {
  a: SmartThreadLink,
  pre: ({ children }) => {
    const childArray = React.Children.toArray(children);
    const first = childArray[0];
    if (
      React.isValidElement<{ className?: string; children?: React.ReactNode }>(first) &&
      (first.type === 'code' || typeof first.props.className === 'string')
    ) {
      const langMatch = (first.props.className ?? '').match(/language-([A-Za-z0-9_+.-]+)/);
      const language = langMatch?.[1] || undefined;
      const code = extractCodeText(first.props.children).replace(/\n$/, '');
      return <CodeBlock code={code} language={language} collapseThreshold={80} />;
    }
    return (
      <pre className="overflow-x-auto rounded-xl border border-border bg-card p-3 font-mono text-[12px] leading-[1.65] text-foreground">
        {children}
      </pre>
    );
  },
  code: ({ className, children, node: _node, ...rest }) => {
    const isBlockCode = typeof className === 'string' && /language-/.test(className);
    if (isBlockCode) {
      return (
        <code className={className} {...rest}>
          {children}
        </code>
      );
    }
    return (
      <code
        className={cn(
          'rounded bg-muted px-1.5 py-0.5 font-mono text-[13px] text-foreground',
          className,
        )}
        {...rest}
      >
        {children}
      </code>
    );
  },
  h1: ({ children, className }) => (
    <h2
      className={cn(
        'pt-1 text-[19px] font-medium tracking-[-0.01em] text-foreground',
        className,
      )}
    >
      {children}
    </h2>
  ),
  h2: ({ children, className }) => (
    <h3
      className={cn(
        'pt-1 text-[17px] font-medium tracking-[-0.01em] text-foreground',
        className,
      )}
    >
      {children}
    </h3>
  ),
  h3: ({ children, className }) => (
    <h4 className={cn('pt-0.5 text-[15.5px] font-medium text-foreground', className)}>
      {children}
    </h4>
  ),
  h4: ({ children, className }) => (
    <h5 className={cn('pt-0.5 text-[15px] font-medium text-foreground', className)}>
      {children}
    </h5>
  ),
  p: ({ children, className }) => (
    <p className={cn('break-words', className)}>{children}</p>
  ),
  blockquote: ({ children, className }) => (
    <blockquote
      className={cn(
        'border-l-2 border-border pl-3.5 text-[14.5px] text-muted-foreground',
        className,
      )}
    >
      {children}
    </blockquote>
  ),
  ul: ({ children, className }) => (
    <ul className={cn('list-disc space-y-1.5 pl-5', className)}>{children}</ul>
  ),
  ol: ({ children, className }) => (
    <ol className={cn('list-decimal space-y-1.5 pl-5', className)}>{children}</ol>
  ),
  hr: ({ className }) => <hr className={cn('my-2 border-border', className)} />,
  strong: ({ children, className }) => (
    <strong className={cn('font-medium text-foreground', className)}>{children}</strong>
  ),
  table: ({ children, className }) => (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className={cn('w-full border-collapse text-[13.5px]', className)}>
        {children}
      </table>
    </div>
  ),
  th: ({ children, className }) => (
    <th
      className={cn(
        'border-b border-border bg-muted/50 px-3 py-1.5 text-left font-medium text-foreground',
        className,
      )}
    >
      {children}
    </th>
  ),
  td: ({ children, className }) => (
    <td className={cn('border-b border-border/60 px-3 py-1.5 text-foreground/90', className)}>
      {children}
    </td>
  ),
};

function renderInlineMarkdown(text: string, codeBgClass = 'bg-muted'): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRegex = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[([^\]\n]+)\]\(([^\s)]+)\)|\*[^*\n]+\*)/g;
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
        <SmartThreadLink key={`a-${keyIdx++}`} href={match[3]}>
          {match[2]}
        </SmartThreadLink>,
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

const AssistantProse = React.memo(function AssistantProse({
  text,
  isStreaming = false,
}: {
  text: string;
  isStreaming?: boolean;
}) {
  if (!text.trim()) return null;

  return (
    <div
      data-slot="assistant-prose"
      className="text-[15px] leading-[1.7] text-foreground"
    >
      <Streamdown
        mode={isStreaming ? 'streaming' : 'static'}
        parseIncompleteMarkdown={isStreaming}
        isAnimating={isStreaming}
        controls={false}
        rehypePlugins={STREAMDOWN_REHYPE_PLUGINS}
        components={STREAMDOWN_COMPONENTS}
        className="space-y-3 whitespace-normal [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
      >
        {text}
      </Streamdown>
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
    useWorkspaceStore.getState().openRightSideForDiff(null, 0);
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
                      <Zap className="size-3" strokeWidth={1.75} />
                      <span>Steer 插队</span>
                    </>
                  ) : (
                    <>
                      <CornerDownRight className="size-3" strokeWidth={1.75} />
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
          return (
            <AssistantProse
              key={seg.item.id}
              text={seg.item.text}
              isStreaming={isActiveTurn && idx === segments.length - 1}
            />
          );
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
                <Terminal className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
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
              <AlertCircle className="size-3.5 shrink-0" strokeWidth={1.75} />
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
                <Check className="size-3.5 text-primary" strokeWidth={1.75} />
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
