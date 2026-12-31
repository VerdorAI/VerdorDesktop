/**
 * `[Renderer]` SDUI 多文件代码审阅差异流的单文件隔离段落组件（`React.memo` + 活跃视窗按需挂载）。
 *
 * @remarks
 * 1:1 复刻原生 `GitDiffSheet` 的 `GitDiffSection` / `GitDiffSectionBody` 双层性能架构：
 * - 离屏文件仅渲染吸顶文件头与实测记忆高度占位符，绝不挂载重型 CodeMirror 6 差异实例或发起 `QueryPluginData` 补丁拉取；
 * - 仅处于活跃渲染窗口且未折叠时才挂载 {@link SduiDiffFileBody}，并经 `ResizeObserver` 持续回传真实高度防滚动跳动；
 * - 仅在存在评论、待提交草稿或正在撰写批注时延迟执行 `useMemo(parseUnifiedDiff)`，纯浏览场景零多余解析；
 * - 单文件段落附加 `contain: layout style` 隔离浏览器重排。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  Loader2,
  MessageSquarePlus,
  MessageSquareQuote,
} from 'lucide-react';
import {
  DiffViewer,
  parseUnifiedDiff,
  type DiffLineAnnotation,
  type SelectedLineRange,
} from '@/components/common/DiffViewer';
import { FileTypeColorIcon } from '@/components/icons';
import { DiffFlipCounter } from '@/features/chat-timeline/DiffFlipCounter';
import { FileGitStatusBadge } from '@/features/right-side/files/FileGitStatusBadge';
import {
  normalizeDiffStatusLetter,
  resolveDiffHiddenGate,
} from '@/features/right-side/git/diffDisplayPolicy';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { resolveEffectiveMotionMode } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { usePluginStore } from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';
import { buildPluginWorkspaceScope } from '../dataSliceCache';
import {
  buildPluginDataSliceCacheKey,
  sharedPluginDataSliceCache,
} from '../viewCache';
import { useSduiHostContext, type SduiActionHandler } from './context';
import {
  findMatchingDiffLineElement,
  SduiDiffLineThread,
  type SduiDiffFileEntry,
  type SduiDiffLineSide,
  type SduiPendingReviewDraft,
} from './SduiDiffReviewParts';

// ==============================
// 导出行级选区批注目标契约
// ==============================

/** 当前正处于行级批注撰写态的目标位置（保留增/删侧别、跨侧起点侧别、起止选区与指针坐标供悬浮浮卡锚定）。 */
export interface SduiDiffComposeState {
  readonly path: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly side: SduiDiffLineSide;
  readonly startSide?: SduiDiffLineSide;
  readonly range: SelectedLineRange | null;
  readonly pointer?: { readonly x: number; readonly y: number };
  readonly fromHeader: boolean;
}

// ==============================
// 私有单文件补丁反序列化与首个有效行解析辅助
// ==============================

interface LazyPatchSnapshot {
  readonly unifiedDiff: string;
  readonly truncated?: boolean;
  readonly maxDiffBytes?: number;
}

const AUTO_RENDER_MAX_DIFF_BYTES = 256 * 1024;
const EMPTY_DRAFTS: readonly SduiPendingReviewDraft[] = [];
const FIRST_HUNK_RE = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/;
const HEADER_ICON_BTN =
  'rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40 cursor-pointer';

function formatDiffByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kib = bytes / 1024;
  if (kib < 1024) return `${Math.round(kib)} KiB`;
  const mib = kib / 1024;
  return Number.isInteger(mib) ? `${mib} MiB` : `${mib.toFixed(1)} MiB`;
}

function resolveFirstValidDiffLine(
  unifiedDiff: string | undefined,
  fileStatus: string | undefined,
): { readonly line: number; readonly side: SduiDiffLineSide } {
  const fallbackSide: SduiDiffLineSide =
    normalizeDiffStatusLetter(fileStatus) === 'D' ? 'deletions' : 'additions';
  if (!unifiedDiff || !unifiedDiff.trim()) {
    return { line: 1, side: fallbackSide };
  }
  const rawLines = unifiedDiff.replace(/\r\n/g, '\n').split('\n');
  let inHunk = false;
  let oldLine = 0;
  let newLine = 0;
  let hunkFallback: { readonly line: number; readonly side: SduiDiffLineSide } | null = null;

  for (const raw of rawLines) {
    const match = FIRST_HUNK_RE.exec(raw);
    if (match) {
      oldLine = Number.parseInt(match[1]!, 10);
      newLine = Number.parseInt(match[2]!, 10);
      inHunk = true;
      if (!hunkFallback) {
        hunkFallback =
          newLine > 0
            ? { line: newLine, side: 'additions' }
            : { line: Math.max(1, oldLine), side: 'deletions' };
      }
      continue;
    }
    if (!inHunk) continue;
    if (raw.startsWith('+') && !raw.startsWith('+++')) {
      return { line: Math.max(1, newLine), side: 'additions' };
    }
    if (raw.startsWith('-') && !raw.startsWith('---')) {
      return { line: Math.max(1, oldLine), side: 'deletions' };
    }
    if (raw.startsWith(' ')) {
      if (newLine > 0) return { line: newLine, side: 'additions' };
      if (oldLine > 0) return { line: oldLine, side: 'deletions' };
    }
  }
  return hunkFallback ?? { line: 1, side: fallbackSide };
}

function parseLazyPatchPayload(payloadJson: string): LazyPatchSnapshot | null {
  if (!payloadJson || !payloadJson.trim()) return null;
  try {
    const parsed = JSON.parse(payloadJson) as unknown;
    if (typeof parsed === 'string') {
      return { unifiedDiff: parsed };
    }
    if (parsed && typeof parsed === 'object') {
      const rec = parsed as Record<string, unknown>;
      const diff = String(rec.unifiedDiff ?? rec.patch ?? rec.diff ?? '');
      return {
        unifiedDiff: diff,
        ...(typeof rec.truncated === 'boolean' ? { truncated: rec.truncated } : {}),
        ...(typeof rec.maxDiffBytes === 'number' &&
        Number.isFinite(rec.maxDiffBytes) &&
        rec.maxDiffBytes > 0
          ? { maxDiffBytes: Math.trunc(rec.maxDiffBytes) }
          : {}),
      };
    }
  } catch {
    return { unifiedDiff: payloadJson };
  }
  return null;
}

// ==============================
// 导出单文件 Diff 段落属性与组件
// ==============================

/**
 * {@link SduiDiffFileSection} 单文件审阅段落输入属性。
 */
export interface SduiDiffFileSectionProps {
  readonly file: SduiDiffFileEntry;
  readonly mode: 'unified' | 'split';
  readonly wrapLines?: boolean;
  readonly isLast?: boolean;
  readonly collapsed: boolean;
  readonly mountedInWindow: boolean;
  readonly cachedBodyHeight: number;
  readonly pluginId: string;
  readonly daemonKey: string;
  readonly workspaceRoot: string;
  readonly sessionId: string;
  readonly mountId: string;
  /** 可选当前 PR Head SHA，变更时失效旧单文件懒加载补丁缓存（M-08）。 */
  readonly headSha?: string;
  readonly avatarResolveDataKey?: string;
  readonly inlineAvatarMap?: Readonly<Record<string, string>>;
  readonly allowInlineComment: boolean;
  readonly fileDrafts: readonly SduiPendingReviewDraft[];
  readonly composing: SduiDiffComposeState | null;
  readonly onAttachSection: (path: string, el: HTMLElement | null) => void;
  readonly onMeasureBodyHeight: (path: string, height: number) => void;
  readonly onToggleCollapse: (path: string) => void;
  readonly onStartCompose: (target: SduiDiffComposeState) => void;
  readonly onAddDraft: (
    path: string,
    line: number,
    body: string,
    meta?: {
      readonly startLine?: number;
      readonly side?: SduiDiffLineSide;
      readonly startSide?: SduiDiffLineSide;
    },
  ) => void;
  readonly onRemoveDraft: (draftId: string) => void;
  readonly onCancelCompose: () => void;
  readonly onAction: SduiActionHandler;
}

interface SduiDiffFileBodyProps
  extends Pick<
    SduiDiffFileSectionProps,
    | 'file'
    | 'mode'
    | 'wrapLines'
    | 'pluginId'
    | 'daemonKey'
    | 'workspaceRoot'
    | 'sessionId'
    | 'headSha'
    | 'avatarResolveDataKey'
    | 'inlineAvatarMap'
    | 'allowInlineComment'
    | 'fileDrafts'
    | 'composing'
    | 'onMeasureBodyHeight'
    | 'onStartCompose'
    | 'onAddDraft'
    | 'onRemoveDraft'
    | 'onCancelCompose'
  > {
  readonly sectionElRef: React.RefObject<HTMLElement | null>;
  readonly latestDiffRef: React.MutableRefObject<string>;
  readonly pointerRef: React.RefObject<{ x: number; y: number } | undefined>;
}

interface AnnotationAnchorMeta {
  readonly line: number;
  readonly side: SduiDiffLineSide;
}

/**
 * 仅在当前文件位于活跃挂载窗口且未折叠时才挂载的 Diff 正文子组件：
 * 严格隔离单文件补丁拉取、`ResizeObserver` 高度测量与 CodeMirror 6 差异实例。
 */
const SduiDiffFileBody = React.memo(function SduiDiffFileBody({
  file,
  mode,
  wrapLines = false,
  pluginId,
  daemonKey,
  workspaceRoot,
  sessionId,
  headSha,
  avatarResolveDataKey,
  inlineAvatarMap,
  allowInlineComment,
  fileDrafts,
  composing,
  sectionElRef,
  latestDiffRef,
  pointerRef,
  onMeasureBodyHeight,
  onStartCompose,
  onAddDraft,
  onRemoveDraft,
  onCancelCompose,
}: SduiDiffFileBodyProps) {
  const { t } = useAppTranslation('rightSide');
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const allowSpinnerAnimation =
    resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible) !== 'reduced';
  const { repoIds } = useSduiHostContext();
  const wsScope = React.useMemo(
    () => buildPluginWorkspaceScope(workspaceRoot, sessionId, repoIds),
    [repoIds, sessionId, workspaceRoot],
  );
  const bodyRef = React.useRef<HTMLDivElement>(null);
  const patchKey = file.patchDataKey ?? '';
  const sliceCacheKey = React.useMemo(() => {
    if (!pluginId || !patchKey) return '';
    return buildPluginDataSliceCacheKey({
      nodeKey: daemonKey,
      workspaceScope: wsScope,
      pluginId,
      dataKey: patchKey,
      paramsJson: '{}',
    });
  }, [daemonKey, patchKey, pluginId, wsScope]);

  const refreshNonce = usePluginStore((s) =>
    pluginId ? (s.refreshNonceByPlugin[pluginId] ?? 0) : 0,
  );
  const prevRefreshNonceRef = React.useRef(refreshNonce);
  const prevHeadShaRef = React.useRef(headSha ?? '');

  const exceedsAutoRenderCap = Boolean(
    file.unifiedDiff && file.unifiedDiff.length > AUTO_RENDER_MAX_DIFF_BYTES,
  );
  const isDeferredLarge =
    !file.isBinary && (file.deferredLargeDiff === true || exceedsAutoRenderCap);

  const [manualLoadRequested, setManualLoadRequested] = React.useState(false);
  const [loadRetryTick, setLoadRetryTick] = React.useState(0);
  const [patchLoadError, setPatchLoadError] = React.useState(false);

  // 复用 GitDiffSheet 统一整文件展示策略：全删文件与纯新增 > 1,000 行默认不自动拉取/展开，点击后再按需加载。
  const policyHiddenGate = React.useMemo(
    () =>
      file.isBinary
        ? null
        : resolveDiffHiddenGate({
            statusLetter: file.status,
            fileAdded: file.additions,
            fileRemoved: file.deletions,
            revealed: manualLoadRequested,
          }),
    [file.additions, file.deletions, file.isBinary, file.status, manualLoadRequested],
  );
  const isDeferredByPolicy = policyHiddenGate !== null;
  const isDeferredAny = isDeferredLarge || isDeferredByPolicy;

  const [lazySnap, setLazySnap] = React.useState<LazyPatchSnapshot | null>(() => {
    if (file.unifiedDiff || isDeferredAny || !sliceCacheKey) return null;
    const syncCached = sharedPluginDataSliceCache.get(sliceCacheKey);
    return syncCached?.payloadJson ? parseLazyPatchPayload(syncCached.payloadJson) : null;
  });
  const [patchLoading, setPatchLoading] = React.useState(false);

  // 大文件、全删文件及 >1,000 行纯新增文件未获用户主动点击前严禁自动拉取/渲染，保持差异流轻快无卡顿。
  const awaitingManualLoad = (isDeferredLarge && !manualLoadRequested) || isDeferredByPolicy;

  // 仅在文件处于活跃视窗、未内联补丁且非等待人工点击门控文件时才发起单文件切片按需拉取；
  // refreshNonce 或 PR headSha 变化时清空旧补丁并重置门控手动加载态。
  React.useEffect(() => {
    const refreshBumped = prevRefreshNonceRef.current !== refreshNonce;
    prevRefreshNonceRef.current = refreshNonce;
    const nextHeadSha = headSha ?? '';
    const headChanged = Boolean(prevHeadShaRef.current && nextHeadSha && prevHeadShaRef.current !== nextHeadSha);
    prevHeadShaRef.current = nextHeadSha;
    const mustForce = refreshBumped || headChanged;
    if (mustForce) {
      setLazySnap(null);
      setPatchLoadError(false);
      if (headChanged && (isDeferredLarge || isDeferredByPolicy)) {
        setManualLoadRequested(false);
      }
    }

    if (file.unifiedDiff || file.isBinary || !pluginId || !patchKey) {
      setPatchLoading(false);
      return;
    }
    if (awaitingManualLoad) {
      setPatchLoading(false);
      return;
    }
    if (!mustForce && loadRetryTick === 0) {
      const syncCached = sliceCacheKey ? sharedPluginDataSliceCache.get(sliceCacheKey) : undefined;
      if (syncCached?.payloadJson) {
        const snap = parseLazyPatchPayload(syncCached.payloadJson);
        if (snap) {
          setLazySnap(snap);
          setPatchLoadError(false);
          setPatchLoading(false);
          return;
        }
      }
    }

    let cancelled = false;
    setPatchLoading(true);
    setPatchLoadError(false);
    void usePluginStore
      .getState()
      .queryPluginData({
        pluginId,
        workspaceRoot,
        sessionId,
        ...(repoIds && repoIds.length > 0 ? { repoIds } : {}),
        dataKey: patchKey,
        paramsJson: '{}',
        force: mustForce || loadRetryTick > 0,
      })
      .then((res) => {
        if (cancelled) return;
        const snap = parseLazyPatchPayload(res.payloadJson);
        if (snap && snap.unifiedDiff) {
          setLazySnap(snap);
          setPatchLoadError(false);
        } else if (res.errorReason) {
          setPatchLoadError(true);
        }
      })
      .catch(() => {
        if (!cancelled) setPatchLoadError(true);
      })
      .finally(() => {
        if (!cancelled) setPatchLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    awaitingManualLoad,
    file.isBinary,
    file.unifiedDiff,
    headSha,
    isDeferredByPolicy,
    isDeferredLarge,
    loadRetryTick,
    manualLoadRequested,
    patchKey,
    pluginId,
    refreshNonce,
    repoIds,
    sessionId,
    sliceCacheKey,
    workspaceRoot,
  ]);

  // 持续回传当前文件正文实测高度，离屏卸载时精准占位防滚动条跳动。
  React.useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const report = () => {
      const h = el.getBoundingClientRect().height;
      if (h > 24) onMeasureBodyHeight(file.path, h);
    };
    report();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => observer.disconnect();
  }, [file.path, onMeasureBodyHeight]);

  const effectiveDiff = awaitingManualLoad ? '' : file.unifiedDiff || lazySnap?.unifiedDiff || '';
  latestDiffRef.current = effectiveDiff;
  const isTruncated = !awaitingManualLoad && Boolean(lazySnap?.truncated ?? file.truncated);
  const resolvedMaxDiffBytes = lazySnap?.maxDiffBytes ?? file.maxDiffBytes;
  const formattedLimit = resolvedMaxDiffBytes ? formatDiffByteSize(resolvedMaxDiffBytes) : '';
  const deferredSizeLabel = file.patchBytes
    ? formatDiffByteSize(file.patchBytes)
    : file.unifiedDiff
      ? formatDiffByteSize(file.unifiedDiff.length)
      : '';
  const fileComments = file.comments ?? [];
  const hasSavedAnnotations = fileComments.length > 0 || fileDrafts.length > 0;

  // 仅针对已保存的远端评论与待发草稿解析双侧行号（新建撰写框由外层锚定悬浮浮卡承载，绝不撑开 Diff 代码行）。
  const { firstValidLine, firstValidSide, parsedAdditionLines, parsedDeletionLines } = React.useMemo(() => {
    const addSet = new Set<number>();
    const delSet = new Set<number>();
    let firstLine = 1;
    let firstSide: SduiDiffLineSide = 'additions';
    let foundFirst = false;
    if (effectiveDiff && hasSavedAnnotations) {
      const parsed = parseUnifiedDiff(effectiveDiff);
      for (const ln of parsed.lines) {
        if (ln.newLine && ln.newLine > 0) {
          if (!foundFirst) {
            firstLine = ln.newLine;
            firstSide = 'additions';
            foundFirst = true;
          }
          addSet.add(ln.newLine);
        }
        if (ln.oldLine && ln.oldLine > 0) {
          if (!foundFirst) {
            firstLine = ln.oldLine;
            firstSide = 'deletions';
            foundFirst = true;
          }
          delSet.add(ln.oldLine);
        }
      }
    }
    return {
      firstValidLine: firstLine,
      firstValidSide: firstSide,
      parsedAdditionLines: addSet,
      parsedDeletionLines: delSet,
    };
  }, [effectiveDiff, hasSavedAnnotations]);

  const hasParsedLine = React.useCallback(
    (line: number, side: SduiDiffLineSide) =>
      side === 'deletions' ? parsedDeletionLines.has(line) : parsedAdditionLines.has(line),
    [parsedAdditionLines, parsedDeletionLines],
  );

  const { lineAnnotations, unanchoredComments, unanchoredDrafts } = React.useMemo(() => {
    if (!hasSavedAnnotations) {
      return {
        lineAnnotations: undefined as DiffLineAnnotation<AnnotationAnchorMeta>[] | undefined,
        unanchoredComments: fileComments,
        unanchoredDrafts: fileDrafts,
      };
    }
    const anchoredMap = new Map<string, AnnotationAnchorMeta>();
    const addAnchor = (line: number, side: SduiDiffLineSide) => {
      const key = `${side}:${line}`;
      if (!anchoredMap.has(key)) {
        anchoredMap.set(key, { line, side });
      }
    };

    const resolveCommentSide = (c: { line: number; side?: SduiDiffLineSide }): SduiDiffLineSide => {
      if (c.side) return c.side;
      if (parsedAdditionLines.has(c.line)) return 'additions';
      if (parsedDeletionLines.has(c.line)) return 'deletions';
      return 'additions';
    };

    for (const c of fileComments) {
      const side = resolveCommentSide(c);
      if (c.line > 0 && hasParsedLine(c.line, side)) {
        addAnchor(c.line, side);
      }
    }
    for (const d of fileDrafts) {
      const side = resolveCommentSide(d);
      if (d.line > 0 && hasParsedLine(d.line, side)) {
        addAnchor(d.line, side);
      }
    }

    const anns: DiffLineAnnotation<AnnotationAnchorMeta>[] = Array.from(anchoredMap.values())
      .sort((a, b) => a.line - b.line || a.side.localeCompare(b.side))
      .map((meta) => ({
        lineNumber: meta.line,
        side: meta.side,
        metadata: meta,
      }));

    return {
      lineAnnotations: anns.length > 0 ? anns : undefined,
      unanchoredComments: fileComments.filter((c) => {
        const side = resolveCommentSide(c);
        return !anchoredMap.has(`${side}:${c.line}`);
      }),
      unanchoredDrafts: fileDrafts.filter((d) => {
        const side = resolveCommentSide(d);
        return !anchoredMap.has(`${side}:${d.line}`);
      }),
    };
  }, [
    fileComments,
    fileDrafts,
    hasParsedLine,
    hasSavedAnnotations,
    parsedAdditionLines,
    parsedDeletionLines,
  ]);

  // 1:1 复刻原生 GitDiffSheet 的朱批批注行范围高亮（透传至 CM6 原生装饰与行号槽，支持 additions / deletions 与跨侧选区）
  const annotatedRanges = React.useMemo<readonly SelectedLineRange[] | undefined>(() => {
    if (fileDrafts.length === 0) return undefined;
    const out: SelectedLineRange[] = [];
    for (const item of fileDrafts) {
      if (!Number.isInteger(item.line) || item.line <= 0) continue;
      const endSide: SduiDiffLineSide = item.side === 'deletions' ? 'deletions' : 'additions';
      const startSide: SduiDiffLineSide = item.startSide ?? endSide;
      const startLine =
        item.startLine && Number.isInteger(item.startLine) && item.startLine > 0
          ? item.startLine
          : item.line;
      out.push({
        start: startLine,
        end: item.line,
        side: startSide,
        endSide,
      });
    }
    return out.length > 0 ? out : undefined;
  }, [fileDrafts]);

  const handleRenderAnnotation = React.useCallback(
    (ann: DiffLineAnnotation<unknown>) => {
      const meta = ann.metadata as AnnotationAnchorMeta | undefined;
      const ln = meta?.line ?? Number(ann.lineNumber);
      const side: SduiDiffLineSide =
        meta?.side ?? (ann.side === 'deletions' ? 'deletions' : 'additions');
      return (
        <SduiDiffLineThread
          filePath={file.path}
          line={ln}
          side={side}
          comments={fileComments.filter((c) => c.line === ln && (c.side ?? 'additions') === side)}
          pendingDrafts={fileDrafts.filter((d) => d.line === ln && (d.side ?? 'additions') === side)}
          isComposing={false}
          avatarResolveDataKey={avatarResolveDataKey}
          inlineAvatarMap={inlineAvatarMap}
          onAddDraft={(targetLn, body, draftMeta) => onAddDraft(file.path, targetLn, body, draftMeta)}
          onRemoveDraft={onRemoveDraft}
          onCancelCompose={onCancelCompose}
        />
      );
    },
    [
      avatarResolveDataKey,
      file.path,
      fileComments,
      fileDrafts,
      inlineAvatarMap,
      onAddDraft,
      onCancelCompose,
      onRemoveDraft,
    ],
  );

  const composingRef = React.useRef(composing);
  composingRef.current = composing;

  const handleLineSelectionEnd = React.useMemo(
    () =>
      allowInlineComment
        ? (range: SelectedLineRange | null) => {
            if (!range) {
              const cur = composingRef.current;
              if (cur && !cur.fromHeader) {
                onCancelCompose();
              }
              return;
            }
            const fallbackSide: SduiDiffLineSide =
              normalizeDiffStatusLetter(file.status) === 'D' ? 'deletions' : 'additions';
            const rawStartSide: SduiDiffLineSide = range.side ?? range.endSide ?? fallbackSide;
            const rawEndSide: SduiDiffLineSide = range.endSide ?? range.side ?? fallbackSide;
            let startLine = Math.trunc(range.start);
            let endLine = Math.trunc(range.end);
            let startSide: SduiDiffLineSide = rawStartSide;
            let endSide: SduiDiffLineSide = rawEndSide;
            if (startLine <= 0 && endLine <= 0) return;

            if (rawStartSide === rawEndSide) {
              const lo = Math.min(startLine, endLine);
              const hi = Math.max(startLine, endLine);
              startLine = lo;
              endLine = hi;
            } else {
              // 跨增删侧（LEFT ↔ RIGHT）严禁直接把旧文件行号与新文件行号比大小混算；
              // 若能通过 DOM compareDocumentPosition 确认由下往上反拖，则整体交换整对 (startLine, startSide) <-> (endLine, endSide)。
              const sectionEl = sectionElRef.current ?? undefined;
              const startEl = findMatchingDiffLineElement(sectionEl, startLine, startSide);
              const endEl = findMatchingDiffLineElement(sectionEl, endLine, endSide);
              if (
                startEl &&
                endEl &&
                startEl !== endEl &&
                typeof startEl.compareDocumentPosition === 'function' &&
                typeof Node !== 'undefined' &&
                (startEl.compareDocumentPosition(endEl) & Node.DOCUMENT_POSITION_PRECEDING) !== 0
              ) {
                [startLine, endLine] = [endLine, startLine];
                [startSide, endSide] = [endSide, startSide];
              }
            }

            if (endLine <= 0) return;
            onStartCompose({
              path: file.path,
              startLine: Math.max(1, startLine),
              endLine: Math.max(1, endLine),
              side: endSide,
              startSide,
              range,
              pointer: pointerRef.current,
              fromHeader: false,
            });
          }
        : undefined,
    [allowInlineComment, file.path, file.status, onCancelCompose, onStartCompose, pointerRef, sectionElRef],
  );

  const showTopThread = unanchoredComments.length > 0 || unanchoredDrafts.length > 0;

  return (
    <div ref={bodyRef}>
      {showTopThread ? (
        <SduiDiffLineThread
          filePath={file.path}
          line={firstValidLine}
          side={firstValidSide}
          comments={unanchoredComments}
          pendingDrafts={unanchoredDrafts}
          isComposing={false}
          avatarResolveDataKey={avatarResolveDataKey}
          inlineAvatarMap={inlineAvatarMap}
          onAddDraft={(ln, body, draftMeta) => onAddDraft(file.path, ln, body, draftMeta)}
          onRemoveDraft={onRemoveDraft}
          onCancelCompose={onCancelCompose}
        />
      ) : null}

      {file.isBinary ? (
        <div
          data-slot="sdui-diff-binary-notice"
          className="px-3.5 py-3 text-[12px] text-muted-foreground select-none"
        >
          {t('sdui.diff.binaryNotice')}
        </div>
      ) : awaitingManualLoad && !isDeferredLarge && policyHiddenGate ? (
        <div
          data-slot="sdui-diff-policy-gate"
          data-gate-kind={policyHiddenGate.kind}
          className="flex items-center justify-between gap-3 border-b border-border/60 bg-muted/25 px-3 py-2.5 text-xs text-muted-foreground select-none"
        >
          <span className="min-w-0 truncate">
            {policyHiddenGate.kind === 'deleted'
              ? policyHiddenGate.lineCount > 0
                ? t('git.diffSheet.deletedHiddenNoticeWithLines', { count: policyHiddenGate.lineCount })
                : t('git.diffSheet.deletedHiddenNotice')
              : t('git.diffSheet.largeAddedHiddenNotice', { count: policyHiddenGate.lineCount })}
          </span>
          <button
            type="button"
            data-slot="sdui-diff-policy-load-btn"
            data-sdui-load-large-diff={file.path}
            onClick={() => setManualLoadRequested(true)}
            className="shrink-0 rounded-md border border-border bg-secondary px-2.5 py-1 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
          >
            {policyHiddenGate.kind === 'deleted'
              ? t('git.diffSheet.loadDeletedContent')
              : t('git.diffSheet.loadLargeAddedContent')}
          </button>
        </div>
      ) : awaitingManualLoad ? (
        <div
          data-slot="sdui-diff-large-deferred"
          className="flex items-center justify-between gap-3 border-b border-border/60 bg-muted/25 px-3 py-2.5 text-xs text-muted-foreground select-none"
        >
          <span className="min-w-0 truncate">
            {deferredSizeLabel
              ? t('sdui.diff.largeDiffDeferredMetaWithSize', {
                  size: deferredSizeLabel,
                  add: file.additions ?? 0,
                  del: file.deletions ?? 0,
                })
              : t('sdui.diff.largeDiffDeferredMeta', {
                  add: file.additions ?? 0,
                  del: file.deletions ?? 0,
                })}
          </span>
          <button
            type="button"
            data-sdui-load-large-diff={file.path}
            onClick={() => setManualLoadRequested(true)}
            className="shrink-0 rounded-md border border-border bg-secondary px-2.5 py-1 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
          >
            {t('sdui.diff.loadLargeDiffBtn')}
          </button>
        </div>
      ) : (
        <>
          {isTruncated ? (
            <div
              data-slot="sdui-diff-truncated-notice"
              className="border-b border-[var(--verdor-amber)]/30 bg-[var(--verdor-amber)]/10 px-3.5 py-2 text-[11.5px] text-[var(--verdor-amber)] select-none"
            >
              {formattedLimit
                ? t('sdui.diff.truncatedNoticeWithLimit', { limit: formattedLimit })
                : t('sdui.diff.truncatedNotice')}
            </div>
          ) : null}
          {patchLoading && !effectiveDiff ? (
            <div
              data-slot="sdui-diff-loading-large"
              className="flex items-center justify-center gap-2 px-3.5 py-5 text-[12px] text-muted-foreground select-none"
            >
              <Loader2
                className={cn('size-3.5', allowSpinnerAnimation && 'spin-slow')}
                strokeWidth={1.85}
              />
              <span>{t('sdui.diff.loadingLargeDiffBtn')}</span>
            </div>
          ) : patchLoadError && !effectiveDiff ? (
            <div
              data-slot="sdui-diff-load-error"
              className="flex flex-col items-center justify-center gap-2 px-4 py-5 text-center select-none"
            >
              <span className="text-[12px] text-muted-foreground">
                {t('sdui.diff.loadLargeDiffFailed')}
              </span>
              <button
                type="button"
                onClick={() => setLoadRetryTick((n) => n + 1)}
                className="inline-flex h-7 items-center rounded-md border border-border bg-card px-3 text-[12px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
              >
                {t('sdui.diff.loadLargeDiffBtn')}
              </button>
            </div>
          ) : effectiveDiff ? (
            <div className="select-text">
              <DiffViewer
                filePath={file.path}
                diff={effectiveDiff}
                mode={mode}
                wrapLines={wrapLines}
                hideHeader
                className="rounded-none border-0"
                selectedLines={composing && !composing.fromHeader ? composing.range : null}
                annotatedRanges={annotatedRanges}
                lineAnnotations={lineAnnotations}
                renderAnnotation={lineAnnotations ? handleRenderAnnotation : undefined}
                onLineSelectionEnd={handleLineSelectionEnd}
              />
            </div>
          ) : null}
        </>
      )}
    </div>
  );
});

/**
 * `[Renderer]` 单文件审阅段落容器（含吸顶文件头、活跃窗口挂载门控与离屏高度占位）。
 */
export const SduiDiffFileSection = React.memo(function SduiDiffFileSection(
  props: SduiDiffFileSectionProps,
) {
  const { t } = useAppTranslation('rightSide');
  const { repoIds } = useSduiHostContext();
  const {
    file,
    mode,
    wrapLines = false,
    isLast = false,
    collapsed,
    mountedInWindow,
    cachedBodyHeight,
    pluginId,
    daemonKey,
    workspaceRoot,
    sessionId,
    mountId,
    headSha,
    avatarResolveDataKey,
    inlineAvatarMap,
    allowInlineComment,
    fileDrafts = EMPTY_DRAFTS,
    composing,
    onAttachSection,
    onMeasureBodyHeight,
    onToggleCollapse,
    onStartCompose,
    onAddDraft,
    onRemoveDraft,
    onCancelCompose,
    onAction,
  } = props;

  const sectionElRef = React.useRef<HTMLElement | null>(null);
  const latestDiffRef = React.useRef<string>(file.unifiedDiff || '');
  if (file.unifiedDiff) {
    latestDiffRef.current = file.unifiedDiff;
  }
  const pointerRef = React.useRef<{ x: number; y: number } | undefined>(undefined);

  const setRef = React.useCallback(
    (el: HTMLElement | null) => {
      sectionElRef.current = el;
      onAttachSection(file.path, el);
    },
    [file.path, onAttachSection],
  );

  const slashIdx = file.path.lastIndexOf('/');
  const baseName = slashIdx >= 0 ? file.path.slice(slashIdx + 1) : file.path;
  const dirPrefix = slashIdx >= 0 ? file.path.slice(0, slashIdx + 1) : '';
  const isRenamed = Boolean(file.previousPath && file.previousPath !== file.path);
  const isDeletedFile = normalizeDiffStatusLetter(file.status) === 'D';
  const totalCommentCount = (file.comments?.length ?? 0) + fileDrafts.length;

  const handleHeaderAddComment = (event: React.MouseEvent<HTMLButtonElement>) => {
    let diffSource = latestDiffRef.current || file.unifiedDiff || '';
    if (!diffSource && pluginId && file.patchDataKey) {
      const cacheKey = buildPluginDataSliceCacheKey({
        nodeKey: daemonKey,
        workspaceScope: buildPluginWorkspaceScope(workspaceRoot, sessionId, repoIds),
        pluginId,
        dataKey: file.patchDataKey,
        paramsJson: '{}',
      });
      const cached = sharedPluginDataSliceCache.get(cacheKey);
      diffSource = cached?.payloadJson ? (parseLazyPatchPayload(cached.payloadJson)?.unifiedDiff ?? '') : '';
    }
    const firstValid = resolveFirstValidDiffLine(diffSource, file.status);
    onStartCompose({
      path: file.path,
      startLine: firstValid.line,
      endLine: firstValid.line,
      side: firstValid.side,
      startSide: firstValid.side,
      range: null,
      pointer: { x: event.clientX, y: event.clientY },
      fromHeader: true,
    });
  };

  return (
    <section
      ref={setRef}
      data-slot="sdui-diff-file-section"
      data-sdui-diff-file={file.path}
      data-mounted-in-window={mountedInWindow ? 'true' : 'false'}
      style={{ contain: 'layout style' }}
      className="min-w-0 bg-background"
      onPointerUpCapture={(event) => {
        pointerRef.current = { x: event.clientX, y: event.clientY };
      }}
    >
      <header className="sticky top-0 z-[var(--z-local-float)] flex min-h-8 items-center gap-1.5 border-b border-border bg-muted px-2 text-xs select-none">
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={() => onToggleCollapse(file.path)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
        >
          {collapsed ? (
            <ChevronRight className="size-3.5 shrink-0" />
          ) : (
            <ChevronDown className="size-3.5 shrink-0" />
          )}
          <FileTypeColorIcon filePath={file.path} size={14} className="shrink-0" />
          <span className="shrink-0 font-mono text-[length:var(--code-font-size)] font-medium text-foreground">
            {baseName}
          </span>
          {isRenamed ? (
            <span
              data-slot="sdui-diff-section-rename"
              className="truncate font-mono text-[length:var(--code-font-size)] text-muted-foreground"
              title={`${file.previousPath} → ${file.path}`}
            >
              {file.previousPath} → {file.path}
            </span>
          ) : dirPrefix ? (
            <span
              className="truncate font-mono text-[length:var(--code-font-size)] text-muted-foreground"
              title={file.path}
            >
              {dirPrefix}
            </span>
          ) : null}
        </button>

        <FileGitStatusBadge status={file.status} filePath={file.path} />
        {!file.isBinary ? (
          <DiffFlipCounter added={file.additions ?? 0} removed={file.deletions ?? 0} />
        ) : null}
        {totalCommentCount > 0 ? (
          <span
            data-slot="sdui-diff-section-comment-count"
            className="rounded bg-review/15 px-1.5 font-mono text-[11px] text-review tabular-nums"
          >
            {totalCommentCount}
          </span>
        ) : null}
        {allowInlineComment ? (
          <button
            type="button"
            data-sdui-add-comment={file.path}
            title={t('sdui.diff.commentBtn')}
            aria-label={t('sdui.diff.commentBtn')}
            onClick={handleHeaderAddComment}
            className={HEADER_ICON_BTN}
          >
            <MessageSquarePlus className="size-3.5" strokeWidth={1.75} />
          </button>
        ) : null}
        <button
          type="button"
          data-sdui-quote-file={file.path}
          title={t('sdui.diff.quoteFileBtn')}
          aria-label={t('sdui.diff.quoteFileBtn')}
          onClick={() =>
            void onAction({
              actionId: 'quote_diff_file',
              actionKind: 'compose_quote',
              payloadJson: JSON.stringify({ text: `\`${file.path}\`` }),
            })
          }
          className={HEADER_ICON_BTN}
        >
          <MessageSquareQuote className="size-3.5" strokeWidth={1.75} />
        </button>
        {mountId && !isDeletedFile ? (
          <button
            type="button"
            data-sdui-open-file={file.path}
            title={t('sdui.diff.openFileBtn')}
            aria-label={t('sdui.diff.openFileBtn')}
            onClick={() =>
              void onAction({
                actionId: 'open_workspace_file',
                actionKind: 'ui_navigate',
                payloadJson: JSON.stringify({
                  module: 'files',
                  mountId,
                  relativePath: file.path,
                  line: 1,
                  staged: false,
                }),
              })
            }
            className={HEADER_ICON_BTN}
          >
            <FileCode2 className="size-3.5" strokeWidth={1.75} />
          </button>
        ) : null}
      </header>

      {mountedInWindow ? (
        <div
          aria-hidden={collapsed || undefined}
          className={cn(
            'grid transition-[grid-template-rows,opacity] duration-200 ease-[var(--ease-panel)]',
            collapsed ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100',
          )}
        >
          <div className="min-h-0 overflow-hidden">
            <SduiDiffFileBody
              file={file}
              mode={mode}
              wrapLines={wrapLines}
              pluginId={pluginId}
              daemonKey={daemonKey}
              workspaceRoot={workspaceRoot}
              sessionId={sessionId}
              headSha={headSha}
              avatarResolveDataKey={avatarResolveDataKey}
              inlineAvatarMap={inlineAvatarMap}
              allowInlineComment={allowInlineComment}
              fileDrafts={fileDrafts}
              composing={composing}
              sectionElRef={sectionElRef}
              latestDiffRef={latestDiffRef}
              pointerRef={pointerRef}
              onMeasureBodyHeight={onMeasureBodyHeight}
              onStartCompose={onStartCompose}
              onAddDraft={onAddDraft}
              onRemoveDraft={onRemoveDraft}
              onCancelCompose={onCancelCompose}
            />
          </div>
        </div>
      ) : !collapsed ? (
        <div
          data-slot="sdui-diff-offscreen-placeholder"
          style={{ height: `${cachedBodyHeight}px` }}
          aria-hidden="true"
        />
      ) : null}
      {!collapsed ? (
        isLast ? (
          <div aria-hidden="true" className="border-b border-border" />
        ) : (
          <div
            aria-hidden="true"
            data-slot="sdui-diff-section-divider"
            className="h-px bg-[color-mix(in_oklch,var(--foreground)_12%,var(--border))]"
          />
        )
      ) : null}
    </section>
  );
});
