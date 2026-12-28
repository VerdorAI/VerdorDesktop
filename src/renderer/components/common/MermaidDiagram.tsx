/**
 * `[Renderer]` 离线 Mermaid 图表安全渲染与无感顶底栏全屏缩放查看器组件（`design/0023`、`spec/0008`、`spec/0011`）。
 */

import * as React from 'react';
import { Dialog } from '@base-ui/react/dialog';
import {
  Check,
  Copy,
  Download,
  GitFork,
  Maximize2,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { renderAsync, type RenderOptions, type RenderResult } from 'pele/lazy';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { CodeBlock } from './CodeBlock';

// ==============================
// 导出 Pele 离线渲染封装与组件 Props
// ==============================

/**
 * `[Renderer]` {@link MermaidDiagram} 离线 Mermaid 图表组件属性。
 */
export interface MermaidDiagramProps {
  /** 待渲染的 Mermaid 图表源码文本。 */
  readonly code: string;
  /** 是否处于流式未闭合阶段（启用两段防抖预渲染与静默容错）。 */
  readonly isStreamingIncomplete?: boolean;
  /** 可选附加外层容器类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 使用零依赖开源库 Pele（`pele/lazy`）离线将 Mermaid 源码同步风格渲染为安全 SVG。
 *
 * @remarks
 * - 按图表类型动态懒加载 `pele/diagrams/*`，不增大首屏打包体积；
 * - 默认禁用外链与远程图像（`links: false`、`images: false`），杜绝离线预览下的网络外泄或脚本注入；
 * - 额外校验输出根元素为 `<svg`，并剥离任何异常 `<script>` 或内联事件属性作为纵深防护。
 *
 * @param code - 原始 Mermaid 图表定义文本
 * @param options - 可选覆盖 Pele 渲染参数
 * @returns 经过安全校验的 Pele {@link RenderResult}
 */
export async function renderMermaidWithPele(
  code: string,
  options: RenderOptions = {},
): Promise<RenderResult> {
  const source = code.trim();
  if (!source) {
    throw new Error(rendererI18n.t('common:mermaid.emptyError', { lng: getActiveRendererLocale() }));
  }
  const result = await renderAsync(source, {
    responsive: true,
    autoDirection: true,
    images: false,
    links: false,
    ...options,
  });
  return {
    ...result,
    svg: assertSafeSvgMarkup(result.svg),
  };
}

// ==============================
// 私有流式图头探测、缩放常量与导出辅助
// ==============================

const STREAMING_PREVIEW_DEBOUNCE_MS = 600;
const ZOOM_MIN = 0.4;
const ZOOM_MAX = 3;
const ZOOM_STEP = 0.2;

const MERMAID_HEADER_RE =
  /^(?:graph|flowchart|sequenceDiagram|classDiagram|stateDiagram|erDiagram|gantt|pie|mindmap|timeline|gitGraph|journey|quadrantChart|requirementDiagram|C4Context|sankey-beta|xychart-beta)\b/;

function hasRecognizedMermaidHeader(code: string): boolean {
  const lines = code.replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('%%')) continue;
    return MERMAID_HEADER_RE.test(trimmed);
  }
  return false;
}

function clampZoom(value: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(value * 100) / 100));
}

function triggerSvgDownload(svgMarkup: string, filenameBase: string): void {
  if (typeof URL.createObjectURL !== 'function' || typeof document === 'undefined') return;
  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = `${filenameBase.replace(/[^a-zA-Z0-9_-]+/g, '-') || 'mermaid'}.svg`;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

// ==============================
// 导出离线 Mermaid 图表组件
// ==============================

/**
 * `[Renderer]` 基于 Pele 的双主题离线 Mermaid 图表渲染器（供对话区与文件系统 Markdown 共享）。
 *
 * @remarks
 * - 配色完全由 `.pele` CSS 变量驱动，切换配色或明暗主题时零重绘瞬时同步；
 * - 流式未闭合期间采用两段机：静默等待 600ms 停顿且识别到合法图头后再预渲染，绝不闪烁报错；
 * - 顶栏提供「图表 / 源码」切换、全屏缩放平移弹窗、导出 SVG 与一键复制源码动作。
 */
export const MermaidDiagram = React.memo(function MermaidDiagram({
  code,
  isStreamingIncomplete = false,
  className,
}: MermaidDiagramProps) {
  const { t } = useAppTranslation('common');
  const instanceId = React.useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [rendered, setRendered] = React.useState<RenderResult | null>(null);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [viewMode, setViewMode] = React.useState<'diagram' | 'source'>('diagram');
  const [copied, setCopied] = React.useState(false);
  const [fullscreenOpen, setFullscreenOpen] = React.useState(false);
  const [scale, setScale] = React.useState(1);
  const [offset, setOffset] = React.useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = React.useState(false);

  const copiedTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const modalWasOpenRef = React.useRef(false);
  const dragOriginRef = React.useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const syncModalOcclusion = React.useCallback((nextOpen: boolean) => {
    if (modalWasOpenRef.current !== nextOpen) {
      modalWasOpenRef.current = nextOpen;
      useUiStore.getState().adjustModalOpenCount(nextOpen ? 1 : -1);
    }
  }, []);

  const handleFullscreenChange = React.useCallback(
    (nextOpen: boolean) => {
      setFullscreenOpen(nextOpen);
      syncModalOcclusion(nextOpen);
      if (nextOpen) {
        setScale(1);
        setOffset({ x: 0, y: 0 });
        setIsDragging(false);
        dragOriginRef.current = null;
      }
    },
    [syncModalOcclusion],
  );

  // 卸载兜底：若组件在全屏弹窗开启时被销毁，主动释放遮挡计数防止原生视图长期冻结
  React.useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
      if (modalWasOpenRef.current) {
        modalWasOpenRef.current = false;
        useUiStore.getState().adjustModalOpenCount(-1);
      }
    };
  }, []);

  // 流式两段机：未闭合态静默防抖 >= 600ms + 图头探测；闭合态立即渲染
  React.useEffect(() => {
    let cancelled = false;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const runRender = (silentFailure: boolean) => {
      void renderMermaidWithPele(code, { idPrefix: `verdor-pele-${instanceId}-` })
        .then((result) => {
          if (cancelled) return;
          setRendered(result);
          setErrorMessage(null);
        })
        .catch((cause: unknown) => {
          if (cancelled) return;
          if (silentFailure) return;
          setErrorMessage(cause instanceof Error ? cause.message : String(cause));
        });
    };

    if (isStreamingIncomplete) {
      setErrorMessage(null);
      if (hasRecognizedMermaidHeader(code)) {
        debounceTimer = setTimeout(() => {
          if (!cancelled) {
            runRender(true);
          }
        }, STREAMING_PREVIEW_DEBOUNCE_MS);
      }
    } else {
      runRender(false);
    }

    return () => {
      cancelled = true;
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
    };
  }, [code, instanceId, isStreamingIncomplete]);

  const handleCopy = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      // 无头测试环境或剪贴板受限时静默忽略
    }
  }, [code]);

  const diagramTypeLabel = rendered?.mermaidType || rendered?.type || 'mermaid';

  const handleExportSvg = React.useCallback(() => {
    if (!rendered || isStreamingIncomplete) return;
    triggerSvgDownload(rendered.svg, `verdor-${diagramTypeLabel}`);
  }, [rendered, isStreamingIncomplete, diagramTypeLabel]);

  const handleZoomIn = React.useCallback(() => {
    setScale((prev) => clampZoom(prev + ZOOM_STEP));
  }, []);

  const handleZoomOut = React.useCallback(() => {
    setScale((prev) => clampZoom(prev - ZOOM_STEP));
  }, []);

  const handleZoomReset = React.useCallback(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  const handleWheelZoom = React.useCallback((event: React.WheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    const direction = event.deltaY < 0 ? 1 : -1;
    const step = event.ctrlKey || event.metaKey ? 0.12 : 0.15;
    setScale((prev) => clampZoom(prev + direction * step));
  }, []);

  const handlePointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      dragOriginRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: offset.x,
        originY: offset.y,
      };
      setIsDragging(true);
    },
    [offset.x, offset.y],
  );

  const handlePointerMove = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragOriginRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setOffset({
      x: drag.originX + (event.clientX - drag.startX),
      y: drag.originY + (event.clientY - drag.startY),
    });
  }, []);

  const handlePointerEnd = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragOriginRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragOriginRef.current = null;
    setIsDragging(false);
  }, []);

  const showSource =
    viewMode === 'source' || (!isStreamingIncomplete && !rendered && Boolean(errorMessage));
  const canToggleSource = Boolean(rendered || isStreamingIncomplete);
  const canExportSvg = Boolean(rendered && !isStreamingIncomplete);

  return (
    <div
      data-slot="mermaid-diagram"
      data-diagram-type={diagramTypeLabel}
      data-streaming-incomplete={isStreamingIncomplete ? 'true' : undefined}
      className={cn(
        'relative overflow-hidden rounded-lg border border-border bg-card text-foreground',
        className,
      )}
    >
      {/* 无顶栏开放画布（对齐 Artifact 04 小节）：左上角淡墨水印 + 右上角绝对浮动透明微控件 */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-[var(--z-base)] flex items-center justify-between gap-2 px-3.5 pt-2.5 select-none">
        <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground/75">
          <span className="truncate font-mono">Mermaid</span>
          {diagramTypeLabel !== 'mermaid' ? (
            <span className="shrink-0 font-mono text-muted-foreground/60">
              · {diagramTypeLabel}
            </span>
          ) : null}
          {isStreamingIncomplete ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-emphasis">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-primary dot-running" />
              <span>{t('mermaid.drawing')}</span>
            </span>
          ) : errorMessage && rendered ? (
            <span className="truncate text-[11px] text-muted-foreground">
              {t('mermaid.waitingSyntaxClose')}
            </span>
          ) : null}
        </div>

        <div className="pointer-events-auto flex shrink-0 items-center gap-0.5">
          {canToggleSource ? (
            <div className="mr-1 inline-flex items-center gap-1 text-[11px]">
              <button
                type="button"
                onClick={() => setViewMode('diagram')}
                className={cn(
                  'rounded px-1 py-0.5 tx-fast cursor-pointer',
                  viewMode === 'diagram'
                    ? 'font-medium text-emphasis'
                    : 'text-muted-foreground hover:text-foreground',
                )}
                aria-pressed={viewMode === 'diagram'}
              >
                {t('mermaid.diagramTab')}
              </button>
              <span className="text-border" aria-hidden="true">/</span>
              <button
                type="button"
                onClick={() => setViewMode('source')}
                className={cn(
                  'rounded px-1 py-0.5 tx-fast cursor-pointer',
                  viewMode === 'source'
                    ? 'font-medium text-emphasis'
                    : 'text-muted-foreground hover:text-foreground',
                )}
                aria-pressed={viewMode === 'source'}
              >
                {t('mermaid.sourceTab')}
              </button>
            </div>
          ) : null}

          {rendered ? (
            <button
              type="button"
              onClick={() => handleFullscreenChange(true)}
              className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-muted/70 hover:text-foreground"
              aria-label={t('mermaid.fullscreenAria')}
              title={t('mermaid.fullscreenTitle')}
            >
              <Maximize2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}

          {canExportSvg ? (
            <button
              type="button"
              onClick={handleExportSvg}
              className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-muted/70 hover:text-foreground"
              aria-label={t('mermaid.exportSvg')}
              title={t('mermaid.exportSvg')}
            >
              <Download className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-muted/70 hover:text-foreground"
            aria-label={t('mermaid.copySourceAria')}
            title={copied ? t('actions.copied') : t('mermaid.copySourceTitle')}
          >
            {copied ? (
              <Check className="size-3.5 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Copy className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {showSource ? (
        <div className="pt-8">
          {!isStreamingIncomplete && errorMessage && !rendered ? (
            <p className="mx-3.5 mb-2 rounded-md bg-muted/45 px-2.5 py-1.5 text-[11.5px] text-muted-foreground">
              {t('mermaid.parseFallback', { message: errorMessage })}
            </p>
          ) : null}
          <CodeBlock
            code={code}
            language="mermaid"
            hideHeader
            defaultExpanded
            isStreamingIncomplete={isStreamingIncomplete}
            className="rounded-none border-0 bg-transparent"
          />
        </div>
      ) : rendered ? (
        <div
          data-slot="mermaid-svg-host"
          className="pele overflow-x-auto px-4 pt-9 pb-4 [&>svg]:mx-auto [&>svg]:block [&>svg]:h-auto [&>svg]:max-w-full"
          dangerouslySetInnerHTML={{ __html: rendered.svg }}
        />
      ) : isStreamingIncomplete ? (
        <div
          data-slot="mermaid-streaming-skeleton"
          className="flex items-center gap-2.5 px-4 pt-9 pb-6 text-[12px] text-muted-foreground"
        >
          <span aria-hidden="true" className="size-2 rounded-full bg-primary/70 dot-running" />
          <span>{t('mermaid.drawingDiagram')}</span>
        </div>
      ) : (
        <div className="px-4 pt-9 pb-5 text-[12px] text-muted-foreground">
          {t('mermaid.renderingOffline')}
        </div>
      )}

      {rendered ? (
        <Dialog.Root open={fullscreenOpen} onOpenChange={handleFullscreenChange}>
          <Dialog.Portal>
            <Dialog.Backdrop className="fixed inset-0 z-[var(--z-modal)] bg-background/85 transition-opacity duration-150 ease-out" />
            <Dialog.Popup
              data-slot="mermaid-fullscreen-dialog"
              className="fixed inset-4 z-[var(--z-modal)] flex flex-col overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-lg outline-none"
            >
              <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/50 px-4 py-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <GitFork
                    className="size-4 shrink-0 text-emphasis"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <Dialog.Title className="truncate text-[13px] font-medium text-foreground">
                    {t('mermaid.previewTitle')}
                  </Dialog.Title>
                  <span className="shrink-0 font-mono text-[11.5px] text-muted-foreground">
                    {diagramTypeLabel}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={handleZoomOut}
                    disabled={scale <= ZOOM_MIN}
                    className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                    aria-label={t('mermaid.zoomOutAria')}
                    title={t('mermaid.zoomOut')}
                  >
                    <ZoomOut className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  </button>

                  <span
                    data-slot="mermaid-zoom-label"
                    className="min-w-[4.5ch] text-center font-mono text-[11.5px] text-foreground tabular"
                  >
                    {Math.round(scale * 100)}%
                  </span>

                  <button
                    type="button"
                    onClick={handleZoomIn}
                    disabled={scale >= ZOOM_MAX}
                    className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                    aria-label={t('mermaid.zoomInAria')}
                    title={t('mermaid.zoomIn')}
                  >
                    <ZoomIn className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={handleZoomReset}
                    className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                    aria-label={t('mermaid.resetViewAria')}
                    title={t('mermaid.resetViewTitle')}
                  >
                    <RotateCcw className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  </button>

                  {canExportSvg ? (
                    <button
                      type="button"
                      onClick={handleExportSvg}
                      className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                      aria-label={t('mermaid.exportSvg')}
                      title={t('mermaid.exportSvg')}
                    >
                      <Download className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                      <span>{t('mermaid.exportSvg')}</span>
                    </button>
                  ) : null}

                  <Dialog.Close
                    className="ml-1 inline-flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                    aria-label={t('mermaid.closeFullscreenAria')}
                  >
                    <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
                  </Dialog.Close>
                </div>
              </div>

              <div
                data-slot="mermaid-fullscreen-stage"
                onWheel={handleWheelZoom}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerEnd}
                onPointerCancel={handlePointerEnd}
                className={cn(
                  'relative flex min-h-0 flex-1 select-none items-center justify-center overflow-hidden bg-background/60 p-6',
                  isDragging ? 'cursor-grabbing' : 'cursor-grab',
                )}
              >
                <div
                  className="pele origin-center [&>svg]:block [&>svg]:h-auto [&>svg]:max-w-none"
                  style={{
                    transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
                  }}
                  dangerouslySetInnerHTML={{ __html: rendered.svg }}
                />
              </div>
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
      ) : null}
    </div>
  );
});

// ==============================
// 私有 SVG 纵深安全校验辅助
// ==============================

const UNSAFE_SVG_TAG_RE =
  /<(?:script|foreignObject|iframe|object|embed)\b[\s\S]*?>[\s\S]*?<\/(?:script|foreignObject|iframe|object|embed)>|<(?:script|foreignObject|iframe|object|embed)\b[^>]*\/?>/gi;
const UNSAFE_EVENT_ATTR_RE = /\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;

function assertSafeSvgMarkup(rawSvg: string): string {
  const trimmed = rawSvg.trim();
  if (!trimmed.startsWith('<svg')) {
    throw new Error(
      rendererI18n.t('common:mermaid.invalidSvgError', { lng: getActiveRendererLocale() }),
    );
  }
  return trimmed.replace(UNSAFE_SVG_TAG_RE, '').replace(UNSAFE_EVENT_ATTR_RE, '');
}
