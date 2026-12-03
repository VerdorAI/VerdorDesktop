import * as React from 'react';
import { Check, Code2, Copy, GitFork } from 'lucide-react';
import { renderAsync, type RenderOptions, type RenderResult } from 'pele/lazy';
import { cn } from '@/lib/utils';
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
    throw new Error('Mermaid 图表内容为空');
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
// 导出离线 Mermaid 图表组件
// ==============================

/**
 * `[Renderer]` 基于 Pele 的双主题离线 Mermaid 图表渲染器（供对话区与文件系统 Markdown 共享）。
 *
 * @remarks
 * - 配色完全由 `.pele` CSS 变量驱动，切换「墨竹夜露 / 日和竹影」主题时零重绘瞬时同步；
 * - 在 AI 流式生成尚未闭合语法阶段保留上一帧有效 SVG 避免闪烁；若首次即存在语法错误则优雅回落至源码视图；
 * - 顶栏提供紧凑「图表 / 源码」切换与一键复制源码动作。
 */
export const MermaidDiagram = React.memo(function MermaidDiagram({
  code,
  className,
}: MermaidDiagramProps) {
  const instanceId = React.useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [rendered, setRendered] = React.useState<RenderResult | null>(null);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [viewMode, setViewMode] = React.useState<'diagram' | 'source'>('diagram');
  const [copied, setCopied] = React.useState(false);
  const copiedTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    void renderMermaidWithPele(code, { idPrefix: `verdor-pele-${instanceId}-` })
      .then((result) => {
        if (cancelled) return;
        setRendered(result);
        setErrorMessage(null);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setErrorMessage(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [code, instanceId]);

  React.useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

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

  const showSource = viewMode === 'source' || (!rendered && Boolean(errorMessage));
  const diagramTypeLabel = rendered?.mermaidType || rendered?.type || 'mermaid';

  return (
    <div
      data-slot="mermaid-diagram"
      data-diagram-type={diagramTypeLabel}
      className={cn(
        'overflow-hidden rounded-xl border border-border bg-card text-foreground',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/50 px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5 text-[12px]">
          <GitFork className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} aria-hidden="true" />
          <span className="truncate font-mono font-medium text-foreground">Mermaid</span>
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
            {diagramTypeLabel}
          </span>
          {errorMessage && rendered ? (
            <span className="truncate text-[11px] text-muted-foreground">（等待语法闭合…）</span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {rendered ? (
            <button
              type="button"
              onClick={() => setViewMode((prev) => (prev === 'diagram' ? 'source' : 'diagram'))}
              className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              aria-pressed={viewMode === 'source'}
            >
              <Code2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>{viewMode === 'source' ? '图表' : '源码'}</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            aria-label="复制 Mermaid 源码"
          >
            {copied ? (
              <>
                <Check className="size-3.5 text-primary" strokeWidth={1.75} aria-hidden="true" />
                <span className="text-primary">已复制</span>
              </>
            ) : (
              <>
                <Copy className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>复制</span>
              </>
            )}
          </button>
        </div>
      </div>

      {showSource ? (
        <div>
          {errorMessage && !rendered ? (
            <p className="border-b border-border/60 bg-muted/25 px-3 py-1.5 text-[11.5px] text-muted-foreground">
              Mermaid 图表暂无法解析，已回退展示源码：{errorMessage}
            </p>
          ) : null}
          <CodeBlock
            code={code}
            language="mermaid"
            defaultExpanded
            className="rounded-none border-0"
          />
        </div>
      ) : rendered ? (
        <div
          data-slot="mermaid-svg-host"
          className="pele overflow-x-auto p-4 [&>svg]:mx-auto [&>svg]:block [&>svg]:h-auto [&>svg]:max-w-full"
          dangerouslySetInnerHTML={{ __html: rendered.svg }}
        />
      ) : (
        <div className="px-3 py-4 text-[12px] text-muted-foreground">正在离线渲染图表…</div>
      )}
    </div>
  );
});

// ==============================
// 私有 SVG 纵深安全校验辅助
// ==============================

const UNSAFE_SVG_TAG_RE = /<(?:script|foreignObject|iframe|object|embed)\b[\s\S]*?>[\s\S]*?<\/(?:script|foreignObject|iframe|object|embed)>|<(?:script|foreignObject|iframe|object|embed)\b[^>]*\/?>/gi;
const UNSAFE_EVENT_ATTR_RE = /\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;

function assertSafeSvgMarkup(rawSvg: string): string {
  const trimmed = rawSvg.trim();
  if (!trimmed.startsWith('<svg')) {
    throw new Error('Pele 返回了非法的 SVG 片段');
  }
  return trimmed.replace(UNSAFE_SVG_TAG_RE, '').replace(UNSAFE_EVENT_ATTR_RE, '');
}
