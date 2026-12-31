/**
 * `[Renderer]` 统一只读代码块组件（按需懒加载 Lezer/CodeMirror 6 语法高亮、长代码渐隐折叠与一键复制，对应 `design/0023`、`design/0059`）。
 */

import * as React from "react";
import { Check, ChevronDown, ChevronUp, Copy, WrapText } from "lucide-react";
import { FileTypeColorIcon } from "@/components/icons/FileTypeColorIcons";
import { useAppTranslation } from "@/i18n/useAppTranslation";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui.store";
import type { LineAnnotation, SelectedLineRange } from "./diffTypes";
import {
  renderHighlightedLineSpans,
  useHighlightedCodeLines,
} from "./useHighlightedCodeLines";

// ==============================
// 导出 Props 类型定义
// ==============================

/**
 * `[Renderer]` {@link CodeBlock} 等宽代码块组件属性。
 */
export interface CodeBlockProps {
  /** 要展示的完整源码文本（内部会自动规范化 `\r\n` 并剔除末尾多余空行）。 */
  code: string;

  /** 可选语言标识（展示于顶部栏文件名右侧，并作为统一 Lezer 语法高亮提示）。 */
  language?: string;

  /** 可选文件名或相对路径标题。 */
  filename?: string;

  /** 外层已有面包屑时隐藏标题，文件名仍用于识别语法。 */
  hideFilename?: boolean;

  /** 外层容器（如 Mermaid / Diff 源码切换态 / 右侧文件预览）已自带微控顶栏时隐藏内置顶栏，避免双层套娃。 */
  hideHeader?: boolean;

  /**
   * 代码块底面材质：
   * - `'card'`（默认）：独立卡片底色（`bg-card` + 边框圆角）；
   * - `'background'`：与主画布融合的平铺底色（`bg-background`、无卡片边框圆角）；
   * - `'transparent'`：透明底面（透出外层容器底色）。
   *
   * @defaultValue 'card'
   */
  surface?: "card" | "background" | "transparent";

  /**
   * 可选受控自动换行开关；传入时优先于组件内部开关与全局 `useUiStore.codeWrap` 偏好，
   * 便于外层已隐藏内置顶栏（`hideHeader`）时将「自动换行」收口至外层工具栏。
   */
  wrapLines?: boolean;

  /**
   * 是否在左侧渲染不可选中的行号列。
   *
   * @defaultValue true
   */
  showLineNumbers?: boolean;

  /**
   * 触发长代码块自动折叠的行数阈值（超过该行数时默认折起并显示展开按钮）。
   *
   * @defaultValue 80
   */
  collapseThreshold?: number;

  /**
   * 折叠状态下默认预览展示的起始行数。
   *
   * @defaultValue 24
   */
  collapsedPreviewLines?: number;

  /**
   * 超过折叠阈值时的初始展开状态（非受控初始值，仅在初次挂载时生效）。
   *
   * @defaultValue false
   */
  defaultExpanded?: boolean;

  /**
   * 行号起始编号，常用于代码片段摘录对齐原始文件行号。
   *
   * @defaultValue 1
   */
  startLine?: number;

  /**
   * 是否处于流式未闭合输出阶段；为 `true` 时强制使用轻量等宽视图并暂缓超长折叠。
   *
   * @defaultValue false
   */
  isStreamingIncomplete?: boolean;

  /**
   * 需要淡高亮强调的 1-based 绝对行号集合（如来自围栏元信息 `{3-5,8}`）。
   */
  highlightLines?: readonly number[];

  /**
   * 是否使用更紧凑的顶栏与控件尺寸（常用于次级折叠区块或嵌入式场景）。
   *
   * @defaultValue false
   */
  compact?: boolean;

  /**
   * 可选流式对话限高可滚动模式的最大可视高度（像素）。
   *
   * @remarks
   * - 仅在流式对话（`chat-prose`）等场景传入（如 `240`），使超长代码块默认限高可纵向滚动
   *   （`overscroll-behavior: auto` 保证到达边缘时接续外部滚动）并在底部展示显眼展开胶囊；
   * - 文件精读（`file-reader`）不传本字段，整块代码完整铺展、零内部滚动条。
   */
  scrollableMaxHeight?: number;

  /**
   * 启用 {@link scrollableMaxHeight} 限高滚动与底部展开按钮的最小行数阈值。
   *
   * @defaultValue 12
   */
  scrollableLineThreshold?: number;

  /** 覆盖外层卡片容器的额外样式类名。 */
  className?: string;
  /** 可选顶栏右侧附加动作插槽（如 Shell 代码块快捷运行/停止按钮，`design/0104`）。 */
  headerActions?: React.ReactNode;
  /** 可选底部内嵌扩展插槽（如代码块内联快捷终端抽屉，`design/0104`）。 */
  footerSlot?: React.ReactNode;
  /** 当代码块是否处于折叠/限高未展开态变化时通知外层（用于快捷运行前置确认护栏）。 */
  onFoldedChange?: (folded: boolean) => void;
  onLineSelectionEnd?: (range: SelectedLineRange | null) => void;
  onQuoteLines?: (startLine: number, endLine: number, snippet: string) => void;
  /** 可选自定义行选注解渲染器（例如在文件源码高亮态弹出评论对话框）。 */
  renderSelectionAnnotation?: (ctx: {
    startLine: number;
    endLine: number;
    snippet: string;
    clearSelection: () => void;
  }) => React.ReactNode;
  /** 可选行内审阅批注列表（例如展示该文件已加入待发队列的行级批注）。 */
  extraLineAnnotations?: readonly LineAnnotation<unknown>[];
  /** 渲染 {@link extraLineAnnotations} 对应的行内批注节点。 */
  renderExtraAnnotation?: (annotation: LineAnnotation<unknown>) => React.ReactNode;
}

// ==============================
// 导出代码块组件
// ==============================

/**
 * `[Renderer]` 带文件名顶栏、行号列、单块换行覆盖、一键复制、行级高亮与长文本折叠的等宽代码块组件。
 *
 * @remarks
 * - 与右侧源码编辑器 `<UnifiedCodeEditor />` 及悬浮预览 `<CodeSourcePreview />` 100% 共享同一套
 *   CodeMirror 6 / Lezer 词法高亮、18 家族 CSS 渲染器与 `--syn-*` 动态色盘，零 Shadow DOM；
 * - 流式未闭合期间（`isStreamingIncomplete`）走零闪烁轻量渲染并暂停超长折叠，闭合后自动升格至语法高亮；
 * - 复制功能调用 `navigator.clipboard.writeText`，在无权限或无头沙盒环境下失败时静默降级不抛异常。
 *
 * @defaultValue `showLineNumbers = true`、`collapseThreshold = 80`、`collapsedPreviewLines = 24`、`defaultExpanded = false`、`startLine = 1`、`isStreamingIncomplete = false`、`compact = false`
 */
export function CodeBlock({
  code,
  language,
  filename,
  hideFilename = false,
  hideHeader = false,
  surface = "card",
  wrapLines,
  showLineNumbers = true,
  collapseThreshold = 80,
  collapsedPreviewLines = 24,
  defaultExpanded = false,
  startLine = 1,
  isStreamingIncomplete = false,
  highlightLines,
  compact = false,
  scrollableMaxHeight,
  scrollableLineThreshold = 12,
  className,
  headerActions,
  footerSlot,
  onFoldedChange,
  onLineSelectionEnd,
  onQuoteLines,
  renderSelectionAnnotation,
  extraLineAnnotations,
  renderExtraAnnotation,
}: CodeBlockProps) {
  const { t } = useAppTranslation("common");
  const globalCodeWrap = useUiStore((s) => s.codeWrap);
  const [localWrap, setLocalWrap] = React.useState<boolean | null>(null);
  const effectiveWrap = wrapLines ?? localWrap ?? globalCodeWrap;

  const [range, setRange] = React.useState<SelectedLineRange | null>(null);
  const [expanded, setExpanded] = React.useState(defaultExpanded);
  const [copied, setCopied] = React.useState(false);
  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const dragAnchorLineRef = React.useRef<number | null>(null);
  const copiedTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const selectionEnabled = Boolean(
    onLineSelectionEnd || onQuoteLines || renderSelectionAnnotation,
  );

  const commitSelection = React.useCallback(
    (next: SelectedLineRange | null) => {
      setRange(next);
      onLineSelectionEnd?.(next);
    },
    [onLineSelectionEnd],
  );

  React.useEffect(() => {
    setRange(null);
    dragAnchorLineRef.current = null;
  }, [filename, code]);

  // 点击空白处或代码块外部时释放已选中的代码行高亮与内联弹出框
  React.useEffect(() => {
    if (!range) return;
    const handlePointerDown = (event: PointerEvent) => {
      const path =
        typeof event.composedPath === "function"
          ? event.composedPath()
          : [event.target];
      const keepOpen = path.some((node) => {
        if (!(node instanceof Element)) return false;
        const slot = node.getAttribute("data-slot");
        if (
          slot === "code-block-selection-popover" ||
          slot === "source-review-draft-dialog"
        ) {
          return true;
        }
        return node.hasAttribute("data-line-number");
      });
      if (!keepOpen) {
        commitSelection(null);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
    };
  }, [commitSelection, range]);

  // 结束行号拖拽选区
  React.useEffect(() => {
    if (!selectionEnabled) return;
    const endDrag = () => {
      dragAnchorLineRef.current = null;
    };
    window.addEventListener("pointerup", endDrag);
    return () => window.removeEventListener("pointerup", endDrag);
  }, [selectionEnabled]);

  React.useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const lines = React.useMemo(() => {
    const normalized = code.replace(/\r\n/g, "\n");
    const split = normalized.split("\n");
    if (split.length > 1 && split[split.length - 1] === "") {
      split.pop();
    }
    return split;
  }, [code]);

  const highlightSet = React.useMemo(() => {
    if (!highlightLines || highlightLines.length === 0) return null;
    return new Set(highlightLines);
  }, [highlightLines]);

  const useBoundedScroll =
    typeof scrollableMaxHeight === "number" &&
    scrollableMaxHeight > 0 &&
    lines.length > scrollableLineThreshold;
  const shouldOfferCollapse =
    !useBoundedScroll &&
    !isStreamingIncomplete &&
    lines.length > collapseThreshold;

  const visibleLines = React.useMemo(
    () =>
      shouldOfferCollapse && !expanded
        ? lines.slice(0, collapsedPreviewLines)
        : lines,
    [shouldOfferCollapse, expanded, lines, collapsedPreviewLines],
  );
  const hiddenLineCount = lines.length - visibleLines.length;
  const isCurrentlyFolded = (useBoundedScroll || shouldOfferCollapse) && !expanded;

  React.useEffect(() => {
    onFoldedChange?.(isCurrentlyFolded);
  }, [isCurrentlyFolded, onFoldedChange]);

  const { languageId, family, highlightedLines } = useHighlightedCodeLines({
    lines: visibleLines,
    filePath: filename,
    languageHint: language,
    disabled: isStreamingIncomplete,
  });

  // 流式限高滚动态下未主动展开时，随代码行增量自动贴底跟随最新一行
  React.useEffect(() => {
    if (!isStreamingIncomplete || !useBoundedScroll || expanded) return;
    const el = scrollContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [isStreamingIncomplete, useBoundedScroll, expanded, lines.length]);

  const handleToggleWrap = React.useCallback(() => {
    setLocalWrap((prev) => !(prev ?? globalCodeWrap));
  }, [globalCodeWrap]);

  const handleCopy = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      // 在无头测试环境或非安全上下文中剪贴板 API 可能受限，静默降级忽略异常。
    }
  }, [code]);

  const annotationsByLine = React.useMemo(() => {
    const map = new Map<number, LineAnnotation<unknown>[]>();
    if (!extraLineAnnotations?.length) return map;
    for (const ann of extraLineAnnotations) {
      const bucket = map.get(ann.lineNumber) ?? [];
      bucket.push(ann);
      map.set(ann.lineNumber, bucket);
    }
    return map;
  }, [extraLineAnnotations]);

  const selectedBounds = React.useMemo(() => {
    if (!range) return null;
    return {
      start: Math.min(range.start, range.end),
      end: Math.max(range.start, range.end),
    };
  }, [range]);

  const handleLineNumberPointerDown = React.useCallback(
    (lineNumber: number, event: React.PointerEvent<HTMLTableCellElement>) => {
      if (!selectionEnabled) return;
      event.preventDefault();
      if (event.shiftKey && range) {
        commitSelection({ start: range.start, end: lineNumber });
        return;
      }
      dragAnchorLineRef.current = lineNumber;
      commitSelection({ start: lineNumber, end: lineNumber });
    },
    [selectionEnabled, range, commitSelection],
  );

  const handleLineNumberPointerEnter = React.useCallback(
    (lineNumber: number) => {
      if (!selectionEnabled || dragAnchorLineRef.current === null) return;
      commitSelection({ start: dragAnchorLineRef.current, end: lineNumber });
    },
    [selectionEnabled, commitSelection],
  );

  const colSpan = showLineNumbers ? 2 : 1;

  const codeBody = (
    <div
      data-slot="code-block-body"
      data-lang={languageId}
      data-lang-family={family}
      className={cn(
        "verdor-code-editor verdor-code-editor--static verdor-code-surface [overflow-wrap:normal]",
        effectiveWrap ? "overflow-x-hidden" : "overflow-x-auto",
        compact ? "py-1.5" : "py-2",
      )}
    >
      <table className="w-full border-collapse">
        <tbody>
          {visibleLines.map((line, idx) => {
            const lineNumber = startLine + idx;
            const isHighlighted = Boolean(highlightSet?.has(lineNumber));
            const isSelected = Boolean(
              selectedBounds &&
                lineNumber >= selectedBounds.start &&
                lineNumber <= selectedBounds.end,
            );
            const lineAnnotations = annotationsByLine.get(lineNumber);
            const showSelectionPopover = Boolean(
              selectedBounds &&
                lineNumber === selectedBounds.end &&
                (renderSelectionAnnotation || onQuoteLines),
            );
            // 反例已修（spec/0008）：禁止用 inset box-shadow 画导引条（表格行上会弯成弧），改独立 2px 直条元素
            const highlightBar = isHighlighted
              ? "relative before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:content-[''] before:bg-emphasis"
              : undefined;
            const spans = highlightedLines?.[idx];

            return (
              <React.Fragment key={lineNumber}>
                <tr
                  data-line={lineNumber}
                  data-highlighted={isHighlighted ? "true" : undefined}
                  data-selected-line={isSelected ? "true" : undefined}
                  data-annotated={lineAnnotations?.length ? "true" : undefined}
                  className={cn(
                    "hover:bg-muted/40",
                    isHighlighted && "bg-emphasis/10",
                  )}
                >
                  {showLineNumbers ? (
                    <td
                      aria-hidden={selectionEnabled ? undefined : true}
                      data-line-number={lineNumber}
                      onPointerDown={(ev) =>
                        handleLineNumberPointerDown(lineNumber, ev)
                      }
                      onPointerEnter={() =>
                        handleLineNumberPointerEnter(lineNumber)
                      }
                      className={cn(
                        "w-[1%] min-w-[3.2ch] select-none whitespace-nowrap px-3 text-right align-top text-[11.5px] text-muted-foreground/65 tabular",
                        selectionEnabled &&
                          "cursor-pointer hover:text-foreground",
                        highlightBar,
                      )}
                    >
                      {lineNumber}
                    </td>
                  ) : null}
                  <td
                    data-slot="code-line-content"
                    className={cn(
                      "px-3 align-top text-foreground",
                      effectiveWrap
                        ? "whitespace-pre-wrap break-words"
                        : "whitespace-pre",
                      showLineNumbers ? undefined : highlightBar,
                    )}
                  >
                    {renderHighlightedLineSpans(line, spans)}
                  </td>
                </tr>

                {lineAnnotations?.map((ann, annIdx) => {
                  const rendered = renderExtraAnnotation
                    ? renderExtraAnnotation(ann)
                    : null;
                  if (!rendered) return null;
                  return (
                    <tr key={`ann-${lineNumber}-${annIdx}`}>
                      <td colSpan={colSpan} className="p-0 font-sans">
                        {rendered}
                      </td>
                    </tr>
                  );
                })}

                {showSelectionPopover && selectedBounds ? (
                  <tr>
                    <td colSpan={colSpan} className="p-0 font-sans">
                      {(() => {
                        const relStart = Math.max(
                          0,
                          selectedBounds.start - startLine,
                        );
                        const relEnd = Math.min(
                          lines.length,
                          selectedBounds.end - startLine + 1,
                        );
                        const snippet = lines.slice(relStart, relEnd).join("\n");
                        if (renderSelectionAnnotation) {
                          return renderSelectionAnnotation({
                            startLine: selectedBounds.start,
                            endLine: selectedBounds.end,
                            snippet,
                            clearSelection: () => commitSelection(null),
                          });
                        }
                        if (!onQuoteLines) return null;
                        return (
                          <button
                            type="button"
                            data-slot="code-block-selection-popover"
                            className="m-1 rounded bg-accent px-2 py-1 font-sans text-xs text-emphasis cursor-pointer"
                            onClick={() => {
                              onQuoteLines(
                                selectedBounds.start,
                                selectedBounds.end,
                                snippet,
                              );
                              commitSelection(null);
                            }}
                          >
                            {t("codeBlock.quoteLinesToChat", {
                              start: selectedBounds.start,
                              end: selectedBounds.end,
                            })}
                          </button>
                        );
                      })()}
                    </td>
                  </tr>
                ) : null}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  const actionBtnHeight = compact ? "h-6" : "h-6";
  const resolvedIconPath =
    filename || (language ? `snippet.${language}` : undefined);

  const isFlatSurface = surface !== "card";
  const surfaceBgClass =
    surface === "background"
      ? "bg-background"
      : surface === "transparent"
        ? "bg-transparent"
        : "bg-card";
  const fadeFromClass =
    surface === "background"
      ? "from-background"
      : surface === "transparent"
        ? "from-transparent"
        : "from-card";

  return (
    <div
      data-slot="code-block"
      data-streaming-incomplete={isStreamingIncomplete ? "true" : undefined}
      data-code-wrap={effectiveWrap ? "true" : "false"}
      data-bounded-scroll={useBoundedScroll ? "true" : undefined}
      data-surface={surface}
      className={cn(
        isFlatSurface
          ? cn(
              "min-w-0 overflow-hidden text-foreground [overflow-wrap:normal]",
              surfaceBgClass,
            )
          : "overflow-hidden rounded-lg border border-border bg-card text-foreground [overflow-wrap:normal]",
        className,
      )}
    >
      {/* 一体化无缝透明微栏：与代码正文共享同一 bg-card 纸面，零色差、零分割线、零厚重按钮底色 */}
      {!hideHeader ? (
        <div
          className={cn(
            "flex items-center justify-between gap-2 select-none",
            compact ? "px-3 pt-2 pb-0.5" : "px-3.5 pt-2.5 pb-1",
          )}
        >
          <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground/85">
            {resolvedIconPath ? (
              <FileTypeColorIcon
                filePath={resolvedIconPath}
                size={14}
                className="shrink-0"
                aria-hidden="true"
              />
            ) : null}
            {filename && !hideFilename ? (
              <span className="truncate font-mono text-muted-foreground">
                {filename}
              </span>
            ) : null}
            {language && (!filename || hideFilename) ? (
              <span className="shrink-0 font-mono text-muted-foreground">
                {language}
              </span>
            ) : null}
            <span className="shrink-0 font-mono text-muted-foreground/65 tabular">
              · {t("codeBlock.lineCount", { count: lines.length })}
            </span>
            {isStreamingIncomplete ? (
              <span
                data-slot="code-block-streaming-badge"
                className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-emphasis"
              >
                <span
                  aria-hidden="true"
                  className="size-1.5 rounded-full bg-primary dot-running"
                />
                <span>{t("codeBlock.generating")}</span>
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            {headerActions}
            {useBoundedScroll ? (
              <button
                type="button"
                onClick={() => setExpanded((prev) => !prev)}
                aria-expanded={expanded}
                className={cn(
                  "inline-flex items-center gap-1 rounded px-1.5 text-[11px] tx-fast cursor-pointer",
                  actionBtnHeight,
                  expanded
                    ? "font-medium text-emphasis hover:bg-muted/60"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                <span>{expanded ? t("actions.collapse") : t("actions.expandAll")}</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={handleToggleWrap}
              aria-label={effectiveWrap ? t("codeBlock.disableWrap") : t("codeBlock.enableWrap")}
              title={effectiveWrap ? t("codeBlock.disableWrap") : t("codeBlock.enableWrap")}
              aria-pressed={effectiveWrap}
              className={cn(
                "inline-flex items-center gap-1 rounded px-1.5 text-[11px] tx-fast cursor-pointer hover:bg-muted/60",
                actionBtnHeight,
                effectiveWrap
                  ? "font-medium text-emphasis"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <WrapText
                className="size-3.5"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">{t("codeBlock.wrapLines")}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleCopy()}
              className={cn(
                "inline-flex items-center gap-1 rounded px-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-muted/60 hover:text-foreground",
                actionBtnHeight,
              )}
              aria-label={t("codeBlock.copyCode")}
            >
              {copied ? (
                <>
                  <Check
                    className="size-3.5 text-emphasis"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span className="text-emphasis">{t("actions.copied")}</span>
                </>
              ) : (
                <>
                  <Copy
                    className="size-3.5"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span>{t("actions.copy")}</span>
                </>
              )}
            </button>
          </div>
        </div>
      ) : null}

      {useBoundedScroll ? (
        <div className="relative">
          <div
            ref={scrollContainerRef}
            data-slot="code-block-scroll-viewport"
            style={
              expanded ? undefined : { maxHeight: `${scrollableMaxHeight}px` }
            }
            className={cn(
              "verdor-code-scroll-cap",
              expanded ? "overflow-visible" : "overflow-y-auto",
            )}
          >
            {codeBody}
          </div>
          {!expanded ? (
            <div
              aria-hidden="true"
              className={cn(
                "pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t to-transparent",
                fadeFromClass,
              )}
            />
          ) : null}
        </div>
      ) : (
        codeBody
      )}

      {useBoundedScroll ? (
        <div
          className={cn(
            "flex justify-center px-3 pt-1.5 pb-2 select-none",
            surfaceBgClass,
          )}
        >
          <button
            type="button"
            data-slot="code-block-expand-toggle"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/60 px-3 py-0.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:border-emphasis/35 hover:bg-emphasis/10 hover:text-emphasis"
          >
            {expanded ? (
              <>
                <ChevronUp
                  className="size-3.5"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>{t("codeBlock.collapseRestoreScroll")}</span>
              </>
            ) : (
              <>
                <ChevronDown
                  className="size-3.5"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span className="tabular">
                  {t("codeBlock.expandAllLines", { count: lines.length })}
                </span>
              </>
            )}
          </button>
        </div>
      ) : shouldOfferCollapse ? (
        <div
          className={cn(
            "flex justify-center px-3 pt-1.5 pb-2 select-none",
            surfaceBgClass,
          )}
        >
          <button
            type="button"
            data-slot="code-block-expand-toggle"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/60 px-3 py-0.5 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:border-emphasis/35 hover:bg-emphasis/10 hover:text-emphasis"
          >
            {expanded ? (
              <>
                <ChevronUp
                  className="size-3.5"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>{t("codeBlock.collapseLongBlock")}</span>
              </>
            ) : (
              <>
                <ChevronDown
                  className="size-3.5"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span className="tabular">
                  {t("codeBlock.expandRemainingLines", {
                    hidden: hiddenLineCount,
                    total: lines.length,
                  })}
                </span>
              </>
            )}
          </button>
        </div>
      ) : null}

      {footerSlot}
    </div>
  );
}
