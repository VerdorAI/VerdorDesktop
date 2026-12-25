/**
 * `[Renderer]` 开放宿主原生连续多文件代码审阅差异流 SDUI 原语（`kind: "diff_viewer"`）。
 *
 * @remarks
 * 承接 `design/0009`、`design/0078` 与 `spec/0005` / `spec/0008`：
 * - 复用宿主 {@link DiffViewer}（继承 OKLCH 动态语法高亮、单栏/双栏排版与 `tab-size: 2`）；
 * - 顶部 `40px` 极简无框全局流工具条（左侧仅展示文件计数与 `+N -M` 汇总，不重复单文件名；右侧承载全部折叠与单栏/双栏 0ms 切换）；
 * - 支持节点级 `node.dataKey` 切片加载及单文件 `patchDataKey` 懒加载补丁，针对二进制与 `> 256 KiB` 截断补丁提供清晰降级提示；
 * - 吸顶文件头带 `data-sdui-diff-file={file.path}` 锚点、「引用文件」及挂载点非空时的「打开文件」（`ui_navigate` 直达原生文件面板）；
 * - 支持行内 `comments` 卡片、点选行号或文件头添加批注及底部毛玻璃 `Pending Review` 汇总条。
 */

import * as React from 'react';
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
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
import { SegmentedControl } from '@/components/ui/segmented-control';
import { FileGitStatusBadge } from '@/features/right-side/files/FileGitStatusBadge';
import { usePluginStore } from '@/stores/plugin.store';
import {
  buildPluginDataSliceCacheKey,
  sharedPluginDataSliceCache,
} from '../viewCache';
import type { SduiNodeProps } from '../sduiStyles';
import {
  useActivePluginDaemonKey,
  useSduiDataSlice,
  useSduiHostContext,
} from './context';
import {
  SduiDiffLineThread,
  SduiPendingReviewDock,
  type SduiDiffCommentItem,
  type SduiDiffFileEntry,
  type SduiPendingReviewDraft,
} from './SduiDiffReviewParts';

// ==============================
// 私有数据归一化与补丁解析辅助
// ==============================

interface LazyPatchSnapshot {
  readonly unifiedDiff: string;
  readonly truncated?: boolean;
}

function normalizeDiffComments(raw: unknown): SduiDiffCommentItem[] {
  if (!Array.isArray(raw)) return [];
  const out: SduiDiffCommentItem[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const body = String(rec.body ?? '').trim();
    if (!body) continue;
    out.push({
      id: String(rec.id ?? `c-${i}`),
      line: Math.max(0, Math.trunc(Number(rec.line ?? 0) || 0)),
      author: String(rec.author ?? '审阅者'),
      ...(typeof rec.createdAt === 'string' && rec.createdAt ? { createdAt: rec.createdAt } : {}),
      body,
    });
  }
  return out;
}

function normalizeDiffFiles(raw: unknown): SduiDiffFileEntry[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { files?: unknown }).files)
      ? (raw as { files: unknown[] }).files
      : [];
  const out: SduiDiffFileEntry[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const path = String(rec.path ?? '').trim().replace(/^\/+/, '');
    if (!path) continue;
    out.push({
      path,
      ...(typeof rec.previousPath === 'string' && rec.previousPath
        ? { previousPath: rec.previousPath }
        : {}),
      ...(typeof rec.status === 'string' && rec.status ? { status: rec.status } : {}),
      ...(typeof rec.additions === 'number' ? { additions: rec.additions } : {}),
      ...(typeof rec.deletions === 'number' ? { deletions: rec.deletions } : {}),
      ...(typeof rec.unifiedDiff === 'string' ? { unifiedDiff: rec.unifiedDiff } : {}),
      ...(typeof rec.patchDataKey === 'string' && rec.patchDataKey
        ? { patchDataKey: rec.patchDataKey }
        : {}),
      ...(typeof rec.truncated === 'boolean' ? { truncated: rec.truncated } : {}),
      ...(typeof rec.isBinary === 'boolean' ? { isBinary: rec.isBinary } : {}),
      comments: normalizeDiffComments(rec.comments),
    });
  }
  return out;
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
      };
    }
  } catch {
    return { unifiedDiff: payloadJson };
  }
  return null;
}

// ==============================
// 导出代码审阅差异流原语组件
// ==============================

/**
 * {@link SduiDiffViewerNode} 组件输入属性。
 */
export interface SduiDiffViewerNodeProps extends SduiNodeProps {
  /** 已解析的节点 `propsJson` 字典。 */
  readonly props: Record<string, unknown>;
}

/**
 * `[Renderer]` 渲染全出血多文件连续 Diff 审阅原语。
 */
export const SduiDiffViewerNode: React.FC<SduiDiffViewerNodeProps> = ({
  node,
  props,
  onAction,
}) => {
  const { pluginId, workspaceRoot, sessionId } = useSduiHostContext();
  const daemonKey = useActivePluginDaemonKey();
  const { data: sliceData, loading: sliceLoading } = useSduiDataSlice<unknown>(
    node.dataKey,
    props.dataParams as Record<string, unknown> | undefined,
  );

  const initialMode = props.defaultMode === 'split' ? 'split' : 'unified';
  const [mode, setMode] = React.useState<'unified' | 'split'>(initialMode);
  const [collapsedByPath, setCollapsedByPath] = React.useState<Readonly<Record<string, boolean>>>(
    {},
  );
  const [lazyPatches, setLazyPatches] = React.useState<Readonly<Record<string, LazyPatchSnapshot>>>(
    {},
  );
  const [loadingPatchKeys, setLoadingPatchKeys] = React.useState<Readonly<Record<string, boolean>>>(
    {},
  );
  const [composingTarget, setComposingTarget] = React.useState<{
    readonly path: string;
    readonly line: number;
    readonly fromHeader?: boolean;
  } | null>(null);
  const [pendingReviews, setPendingReviews] = React.useState<readonly SduiPendingReviewDraft[]>([]);

  const mountId = typeof props.mountId === 'string' ? props.mountId.trim() : '';
  const allowInlineComment = Boolean(props.allowInlineComment);
  const reviewSubmitActionId =
    typeof props.reviewSubmitActionId === 'string' ? props.reviewSubmitActionId.trim() : '';

  const files = React.useMemo(() => {
    const fromSlice = normalizeDiffFiles(sliceData);
    return fromSlice.length > 0 ? fromSlice : normalizeDiffFiles(props.files);
  }, [props.files, sliceData]);

  // 对 unifiedDiff 为空且配置了 patchDataKey 的展开文件按需拉取补丁（优先同步读取内存切片缓存）。
  React.useEffect(() => {
    if (!pluginId) return;
    let cancelled = false;
    for (const file of files) {
      if (file.unifiedDiff || !file.patchDataKey || file.isBinary || collapsedByPath[file.path]) {
        continue;
      }
      const patchKey = file.patchDataKey;
      if (lazyPatches[patchKey]) continue;

      const cacheKey = buildPluginDataSliceCacheKey({
        nodeKey: daemonKey,
        workspaceScope: workspaceRoot,
        pluginId,
        dataKey: patchKey,
        paramsJson: '{}',
      });
      const syncCached = sharedPluginDataSliceCache.get(cacheKey);
      if (syncCached?.payloadJson) {
        const snap = parseLazyPatchPayload(syncCached.payloadJson);
        if (snap) {
          setLazyPatches((prev) => (prev[patchKey] ? prev : { ...prev, [patchKey]: snap }));
          continue;
        }
      }

      setLoadingPatchKeys((prev) => (prev[patchKey] ? prev : { ...prev, [patchKey]: true }));
      void usePluginStore
        .getState()
        .queryPluginData({
          pluginId,
          workspaceRoot,
          sessionId,
          dataKey: patchKey,
          paramsJson: '{}',
        })
        .then((res) => {
          if (cancelled) return;
          const snap = parseLazyPatchPayload(res.payloadJson);
          if (snap) {
            setLazyPatches((prev) => ({ ...prev, [patchKey]: snap }));
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) {
            setLoadingPatchKeys((prev) => {
              if (!prev[patchKey]) return prev;
              const next = { ...prev };
              delete next[patchKey];
              return next;
            });
          }
        });
    }
    return () => {
      cancelled = true;
    };
  }, [collapsedByPath, daemonKey, files, lazyPatches, pluginId, sessionId, workspaceRoot]);

  const totals = React.useMemo(() => {
    let add = 0;
    let del = 0;
    for (const f of files) {
      add += f.additions ?? 0;
      del += f.deletions ?? 0;
    }
    return { add, del };
  }, [files]);

  const allCollapsed =
    files.length > 0 && files.every((f) => Boolean(collapsedByPath[f.path]));

  const toggleAllCollapsed = () => {
    if (allCollapsed) {
      setCollapsedByPath({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const f of files) next[f.path] = true;
    setCollapsedByPath(next);
  };

  const handleAddDraft = React.useCallback((path: string, line: number, body: string) => {
    const id = `draft-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setPendingReviews((prev) => [...prev, { id, path, line, body }]);
    setComposingTarget(null);
  }, []);

  const handleRemoveDraft = React.useCallback((draftId: string) => {
    setPendingReviews((prev) => prev.filter((d) => d.id !== draftId));
  }, []);

  return (
    <div
      data-sdui-node={node.id}
      data-sdui-kind="diff_viewer"
      data-diff-mode={mode}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
    >
      {/* 顶部 40px 极简无框全局流工具条（左侧仅汇总计数，不重复单文件名） */}
      <div
        data-slot="sdui-diff-toolbar"
        className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-background px-3 text-[12px] select-none"
      >
        <div className="flex items-center gap-2">
          <span className="font-medium text-foreground">{files.length} 个变更文件</span>
          {totals.add > 0 || totals.del > 0 ? (
            <span className="inline-flex items-center gap-1.5 font-mono text-[11.5px] tabular-nums">
              <span className="text-[var(--diff-add-fg)]">+{totals.add}</span>
              <span className="text-destructive">-{totals.del}</span>
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {files.length > 0 ? (
            <button
              type="button"
              onClick={toggleAllCollapsed}
              className="inline-flex h-6.5 items-center rounded-md px-2 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              {allCollapsed ? '全部展开' : '全部折叠'}
            </button>
          ) : null}
          <SegmentedControl
            size="xs"
            value={mode}
            onChange={setMode}
            ariaLabel="切换差异视图模式"
            options={[
              { value: 'unified', label: '单栏' },
              { value: 'split', label: '双栏' },
            ]}
          />
        </div>
      </div>

      {/* 连续多文件全出血 Diff 流 */}
      <div className="min-h-0 flex-1 divide-y divide-border/60">
        {files.length === 0 ? (
          <div className="px-4 py-8 text-center text-[12px] text-muted-foreground select-none">
            {sliceLoading ? '正在加载代码差异…' : '当前暂无代码差异'}
          </div>
        ) : (
          files.map((file) => {
            const isCollapsed = Boolean(collapsedByPath[file.path]);
            const lazySnap = file.patchDataKey ? lazyPatches[file.patchDataKey] : undefined;
            const effectiveDiff = file.unifiedDiff ?? lazySnap?.unifiedDiff ?? '';
            const isTruncated = Boolean(file.truncated ?? lazySnap?.truncated);
            const isPatchLoading = Boolean(
              !effectiveDiff && file.patchDataKey && loadingPatchKeys[file.patchDataKey],
            );

            const parsedNewLines = new Set<number>();
            let firstValidLine = 1;
            if (effectiveDiff) {
              const parsed = parseUnifiedDiff(effectiveDiff);
              for (const ln of parsed.lines) {
                if (ln.newLine && ln.newLine > 0) {
                  if (parsedNewLines.size === 0) firstValidLine = ln.newLine;
                  parsedNewLines.add(ln.newLine);
                }
              }
            }

            const fileComments = file.comments ?? [];
            const fileDrafts = pendingReviews.filter((d) => d.path === file.path);
            const isHeaderComposing =
              composingTarget?.path === file.path && Boolean(composingTarget.fromHeader);
            const activeInlineLine =
              composingTarget?.path === file.path && !composingTarget.fromHeader
                ? composingTarget.line
                : 0;

            const anchoredLines = new Set<number>();
            for (const c of fileComments) {
              if (c.line > 0 && parsedNewLines.has(c.line)) anchoredLines.add(c.line);
            }
            for (const d of fileDrafts) {
              if (d.line > 0 && parsedNewLines.has(d.line)) anchoredLines.add(d.line);
            }
            if (activeInlineLine > 0 && parsedNewLines.has(activeInlineLine)) {
              anchoredLines.add(activeInlineLine);
            }

            const lineAnnotations: DiffLineAnnotation<number>[] = Array.from(anchoredLines)
              .sort((a, b) => a - b)
              .map((ln) => ({ lineNumber: ln, side: 'additions', metadata: ln }));

            const unanchoredComments = fileComments.filter((c) => !anchoredLines.has(c.line));
            const unanchoredDrafts = fileDrafts.filter((d) => !anchoredLines.has(d.line));

            return (
              <section
                key={file.path}
                data-slot="sdui-diff-file-section"
                data-sdui-diff-file={file.path}
                className="min-w-0 bg-background"
              >
                <div className="sticky top-0 z-[1] flex h-9 items-center justify-between gap-2 border-b border-border/50 bg-card/95 px-3 backdrop-blur-xs select-none">
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedByPath((prev) => ({ ...prev, [file.path]: !prev[file.path] }))
                    }
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left cursor-pointer"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <FileTypeColorIcon filePath={file.path} size={14} className="shrink-0" />
                    <span className="truncate font-mono text-[12px] font-medium text-foreground select-text">
                      {file.previousPath && file.previousPath !== file.path
                        ? `${file.previousPath} → ${file.path}`
                        : file.path}
                    </span>
                    <FileGitStatusBadge status={file.status} filePath={file.path} />
                    {!file.isBinary && (file.additions || file.deletions) ? (
                      <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] tabular-nums">
                        {file.additions ? (
                          <span className="text-[var(--diff-add-fg)]">+{file.additions}</span>
                        ) : null}
                        {file.deletions ? (
                          <span className="text-destructive">-{file.deletions}</span>
                        ) : null}
                      </span>
                    ) : null}
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    {allowInlineComment ? (
                      <button
                        type="button"
                        data-sdui-add-comment={file.path}
                        onClick={() =>
                          setComposingTarget({
                            path: file.path,
                            line: firstValidLine,
                            fromHeader: true,
                          })
                        }
                        className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                      >
                        <MessageSquarePlus className="size-3" strokeWidth={1.75} />
                        <span>批注</span>
                      </button>
                    ) : null}
                    <button
                      type="button"
                      data-sdui-quote-file={file.path}
                      onClick={() =>
                        onAction({
                          actionId: 'quote_diff_file',
                          actionKind: 'compose_quote',
                          payloadJson: JSON.stringify({ text: `\`${file.path}\`` }),
                        })
                      }
                      className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                    >
                      <MessageSquareQuote className="size-3" strokeWidth={1.75} />
                      <span>引用文件</span>
                    </button>
                    {mountId ? (
                      <button
                        type="button"
                        data-sdui-open-file={file.path}
                        onClick={() =>
                          onAction({
                            actionId: 'open_workspace_file',
                            actionKind: 'ui_navigate',
                            payloadJson: JSON.stringify({
                              module: 'files',
                              mountId,
                              relativePath: file.path,
                              line: firstValidLine,
                              staged: false,
                            }),
                          })
                        }
                        className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-emphasis"
                      >
                        <ExternalLink className="size-3" strokeWidth={1.75} />
                        <span>打开文件</span>
                      </button>
                    ) : null}
                  </div>
                </div>

                {!isCollapsed ? (
                  <div>
                    {unanchoredComments.length > 0 ||
                    unanchoredDrafts.length > 0 ||
                    isHeaderComposing ||
                    (activeInlineLine > 0 && !anchoredLines.has(activeInlineLine)) ? (
                      <SduiDiffLineThread
                        filePath={file.path}
                        line={composingTarget?.path === file.path ? composingTarget.line : firstValidLine}
                        comments={unanchoredComments}
                        pendingDrafts={unanchoredDrafts}
                        isComposing={
                          isHeaderComposing ||
                          (activeInlineLine > 0 && !anchoredLines.has(activeInlineLine))
                        }
                        editableLine={isHeaderComposing}
                        onAddDraft={(ln, body) => handleAddDraft(file.path, ln, body)}
                        onRemoveDraft={handleRemoveDraft}
                        onCancelCompose={() => setComposingTarget(null)}
                      />
                    ) : null}

                    {file.isBinary ? (
                      <div
                        data-slot="sdui-diff-binary-notice"
                        className="px-3.5 py-3 text-[12px] text-muted-foreground select-none"
                      >
                        二进制文件，暂不支持文本差异展示。
                      </div>
                    ) : (
                      <>
                        {isTruncated ? (
                          <div
                            data-slot="sdui-diff-truncated-notice"
                            className="border-b border-[var(--verdor-amber)]/30 bg-[var(--verdor-amber)]/10 px-3.5 py-2 text-[11.5px] text-[var(--verdor-amber)] select-none"
                          >
                            单文件差异超过 256 KiB 安全上限，已截断展示前段内容。
                          </div>
                        ) : null}
                        {isPatchLoading ? (
                          <div className="px-3.5 py-3 text-[11.5px] text-muted-foreground select-none">
                            正在按需加载该文件补丁…
                          </div>
                        ) : effectiveDiff ? (
                          <div className="select-text">
                            <DiffViewer
                              filePath={file.path}
                              diff={effectiveDiff}
                              mode={mode}
                              hideHeader
                              className="rounded-none border-0"
                              lineAnnotations={lineAnnotations}
                              renderAnnotation={(ann) => {
                                const ln = Number(ann.metadata ?? ann.lineNumber);
                                return (
                                  <SduiDiffLineThread
                                    filePath={file.path}
                                    line={ln}
                                    comments={fileComments.filter((c) => c.line === ln)}
                                    pendingDrafts={fileDrafts.filter((d) => d.line === ln)}
                                    isComposing={activeInlineLine === ln}
                                    onAddDraft={(targetLn, body) =>
                                      handleAddDraft(file.path, targetLn, body)
                                    }
                                    onRemoveDraft={handleRemoveDraft}
                                    onCancelCompose={() => setComposingTarget(null)}
                                  />
                                );
                              }}
                              onLineSelectionEnd={
                                allowInlineComment
                                  ? (range: SelectedLineRange | null) => {
                                      if (range && range.end > 0) {
                                        setComposingTarget({
                                          path: file.path,
                                          line: range.end,
                                          fromHeader: false,
                                        });
                                      }
                                    }
                                  : undefined
                              }
                            />
                          </div>
                        ) : null}
                      </>
                    )}
                  </div>
                ) : null}
              </section>
            );
          })
        )}
      </div>

      <SduiPendingReviewDock
        drafts={pendingReviews}
        reviewSubmitActionId={reviewSubmitActionId}
        onClearDrafts={() => setPendingReviews([])}
        onAction={onAction}
      />
    </div>
  );
};
