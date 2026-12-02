import * as React from 'react';
import { Columns2, Rows2 } from 'lucide-react';
import { cn } from '@/lib/utils';

export type DiffLineKind = 'hunk' | 'add' | 'del' | 'context' | 'meta';

export interface DiffLine {
  kind: DiffLineKind;
  content: string;
  oldLine?: number;
  newLine?: number;
}

export interface ParsedDiffResult {
  lines: DiffLine[];
  additions: number;
  deletions: number;
}

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/;

export function parseUnifiedDiff(patch: string): ParsedDiffResult {
  const rawLines = patch.replace(/\r\n/g, '\n').split('\n');
  const lines: DiffLine[] = [];
  let additions = 0;
  let deletions = 0;
  let oldLine = 0;
  let newLine = 0;

  for (let i = 0; i < rawLines.length; i += 1) {
    const raw = rawLines[i];
    if (raw === '' && i === rawLines.length - 1) continue;

    if (
      raw.startsWith('diff --git ') ||
      raw.startsWith('index ') ||
      raw.startsWith('--- ') ||
      raw.startsWith('+++ ')
    ) {
      lines.push({ kind: 'meta', content: raw });
      continue;
    }

    const hunkMatch = HUNK_HEADER_RE.exec(raw);
    if (hunkMatch) {
      oldLine = Number.parseInt(hunkMatch[1], 10);
      newLine = Number.parseInt(hunkMatch[2], 10);
      lines.push({ kind: 'hunk', content: raw });
      continue;
    }

    if (raw.startsWith('+')) {
      additions += 1;
      lines.push({ kind: 'add', content: raw.slice(1), newLine: newLine || undefined });
      if (newLine > 0) newLine += 1;
    } else if (raw.startsWith('-')) {
      deletions += 1;
      lines.push({ kind: 'del', content: raw.slice(1), oldLine: oldLine || undefined });
      if (oldLine > 0) oldLine += 1;
    } else if (raw.startsWith(' ')) {
      lines.push({
        kind: 'context',
        content: raw.slice(1),
        oldLine: oldLine || undefined,
        newLine: newLine || undefined,
      });
      if (oldLine > 0) oldLine += 1;
      if (newLine > 0) newLine += 1;
    } else {
      lines.push({ kind: 'context', content: raw });
    }
  }

  return { lines, additions, deletions };
}

interface SplitRow {
  left?: DiffLine;
  right?: DiffLine;
  fullRow?: DiffLine;
}

function buildSplitRows(lines: readonly DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const current = lines[i];
    if (current.kind === 'hunk' || current.kind === 'meta') {
      rows.push({ fullRow: current });
      i += 1;
      continue;
    }
    if (current.kind === 'context') {
      rows.push({ left: current, right: current });
      i += 1;
      continue;
    }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i].kind === 'del') {
      dels.push(lines[i]);
      i += 1;
    }
    while (i < lines.length && lines[i].kind === 'add') {
      adds.push(lines[i]);
      i += 1;
    }
    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k += 1) {
      rows.push({ left: dels[k], right: adds[k] });
    }
  }
  return rows;
}

export interface DiffViewerProps {
  filePath?: string;
  /** Raw unified diff string. Parsed automatically when `lines` is omitted. */
  diff?: string;
  /** Pre-parsed diff lines. Takes precedence over `diff` when provided. */
  lines?: readonly DiffLine[];
  additions?: number;
  deletions?: number;
  mode?: 'unified' | 'split';
  showModeToggle?: boolean;
  showLineNumbers?: boolean;
  maxHeight?: number | string;
  className?: string;
}

const lineBgStyle = (kind?: DiffLineKind): React.CSSProperties | undefined => {
  if (kind === 'add') {
    return { backgroundColor: 'var(--diff-add-bg)', color: 'var(--diff-add-fg)' };
  }
  if (kind === 'del') {
    return { backgroundColor: 'var(--diff-del-bg)', color: 'var(--diff-del-fg)' };
  }
  return undefined;
};

export function DiffViewer({
  filePath,
  diff = '',
  lines: providedLines,
  additions: providedAdditions,
  deletions: providedDeletions,
  mode: initialMode = 'unified',
  showModeToggle = false,
  showLineNumbers = true,
  maxHeight,
  className,
}: DiffViewerProps) {
  const [mode, setMode] = React.useState<'unified' | 'split'>(initialMode);

  React.useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  const parsed = React.useMemo(() => {
    if (providedLines) {
      let adds = 0;
      let dels = 0;
      for (const l of providedLines) {
        if (l.kind === 'add') adds += 1;
        else if (l.kind === 'del') dels += 1;
      }
      return { lines: providedLines, additions: adds, deletions: dels };
    }
    return parseUnifiedDiff(diff);
  }, [diff, providedLines]);

  const additions = providedAdditions ?? parsed.additions;
  const deletions = providedDeletions ?? parsed.deletions;
  const visibleLines = React.useMemo(
    () => parsed.lines.filter((l) => l.kind !== 'meta'),
    [parsed.lines],
  );
  const splitRows = React.useMemo(
    () => (mode === 'split' ? buildSplitRows(visibleLines) : []),
    [mode, visibleLines],
  );

  return (
    <div
      data-slot="diff-viewer"
      className={cn(
        'overflow-hidden rounded-xl border border-border bg-card text-foreground',
        className,
      )}
    >
      {filePath || showModeToggle || additions > 0 || deletions > 0 ? (
        <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/50 px-3 py-2 text-[12.5px]">
          <span className="truncate font-mono font-medium text-foreground">
            {filePath ?? '变更差异'}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[12px] font-medium tabular">
              <span className="text-primary">+{additions}</span>
              <span className="text-destructive">-{deletions}</span>
            </span>
            {showModeToggle ? (
              <div className="inline-flex rounded-md bg-muted p-0.5">
                <button
                  type="button"
                  onClick={() => setMode('unified')}
                  aria-label="统一视图"
                  title="统一视图"
                  className={cn(
                    'flex size-6 items-center justify-center rounded tx-fast cursor-pointer',
                    mode === 'unified'
                      ? 'bg-card text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Rows2 className="size-3.5" strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  onClick={() => setMode('split')}
                  aria-label="双栏对比"
                  title="双栏对比"
                  className={cn(
                    'flex size-6 items-center justify-center rounded tx-fast cursor-pointer',
                    mode === 'split'
                      ? 'bg-card text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Columns2 className="size-3.5" strokeWidth={1.75} />
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <div
        className="overflow-auto py-1.5 font-mono text-[12px] leading-[1.65]"
        style={maxHeight !== undefined ? { maxHeight } : undefined}
      >
        {visibleLines.length === 0 ? (
          <div className="px-3 py-4 text-center font-sans text-[12.5px] text-muted-foreground">
            暂无可展示的代码差异
          </div>
        ) : mode === 'unified' ? (
          <table className="w-full border-collapse">
            <tbody>
              {visibleLines.map((line, idx) => {
                if (line.kind === 'hunk') {
                  return (
                    <tr key={`h-${idx}`} className="bg-muted/35 text-muted-foreground">
                      <td
                        colSpan={showLineNumbers ? 3 : 2}
                        className="px-3 py-0.5 text-[11.5px] select-none"
                      >
                        {line.content}
                      </td>
                    </tr>
                  );
                }
                const prefix = line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' ';
                return (
                  <tr key={`u-${idx}`} style={lineBgStyle(line.kind)}>
                    {showLineNumbers ? (
                      <>
                        <td className="w-[1%] min-w-[3.2ch] select-none px-2 text-right text-[11px] opacity-60 tabular">
                          {line.oldLine ?? ''}
                        </td>
                        <td className="w-[1%] min-w-[3.2ch] select-none px-2 text-right text-[11px] opacity-60 tabular">
                          {line.newLine ?? ''}
                        </td>
                      </>
                    ) : null}
                    <td className="w-[1%] select-none pl-2 pr-1 text-center opacity-80">
                      {prefix}
                    </td>
                    <td className="pr-3 whitespace-pre">{line.content || ' '}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table className="w-full table-fixed border-collapse">
            <tbody>
              {splitRows.map((row, idx) => {
                if (row.fullRow) {
                  return (
                    <tr key={`sh-${idx}`} className="bg-muted/35 text-muted-foreground">
                      <td colSpan={2} className="px-3 py-0.5 text-[11.5px] select-none">
                        {row.fullRow.content}
                      </td>
                    </tr>
                  );
                }
                return (
                  <tr key={`sr-${idx}`}>
                    <td
                      className="w-1/2 border-r border-border/60 align-top"
                      style={lineBgStyle(row.left?.kind)}
                    >
                      <div className="flex">
                        {showLineNumbers ? (
                          <span className="w-[4ch] shrink-0 select-none px-2 text-right text-[11px] opacity-60 tabular">
                            {row.left?.oldLine ?? ''}
                          </span>
                        ) : null}
                        <span className="w-4 shrink-0 select-none text-center opacity-80">
                          {row.left?.kind === 'del' ? '-' : ' '}
                        </span>
                        <span className="min-w-0 flex-1 overflow-x-auto pr-2 whitespace-pre">
                          {row.left?.content ?? ' '}
                        </span>
                      </div>
                    </td>
                    <td className="w-1/2 align-top" style={lineBgStyle(row.right?.kind)}>
                      <div className="flex">
                        {showLineNumbers ? (
                          <span className="w-[4ch] shrink-0 select-none px-2 text-right text-[11px] opacity-60 tabular">
                            {row.right?.newLine ?? ''}
                          </span>
                        ) : null}
                        <span className="w-4 shrink-0 select-none text-center opacity-80">
                          {row.right?.kind === 'add' ? '+' : ' '}
                        </span>
                        <span className="min-w-0 flex-1 overflow-x-auto pr-2 whitespace-pre">
                          {row.right?.content ?? ' '}
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
