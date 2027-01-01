/**
 * `[Renderer]` 开放宿主原生只读文件预览 SDUI 原语（`kind: "file_preview"`）。
 *
 * @remarks
 * 承接 `design/0010`、`design/0078` 与 `spec/0005` / `spec/0008`：
 * - 支持内联文本（`content` / `inlineContent`）与 `node.dataKey` 切片按需加载；
 * - 复用宿主只读 {@link CodeBlock}（Lezer 动态语法高亮与行号）及 {@link VerdorMarkdown}（当显式指定 `renderAs === 'markdown'` 时）；
 * - 严格保持只读安全边界与正文域 `select-text`。
 */

import * as React from 'react';
import { MessageSquareQuote } from 'lucide-react';
import { CodeBlock } from '@/components/common/CodeBlock';
import { FileTypeColorIcon } from '@/components/icons';
import { VerdorMarkdown } from '@/components/markdown';
import type { SduiNodeProps } from '../sduiStyles';
import { useSduiDataSlice } from './context';
import { useSduiBlurTransition } from './SduiBlurTransition';

// ==============================
// 私有数据解析辅助
// ==============================

interface ResolvedFilePreviewPayload {
  readonly path: string;
  readonly language: string;
  readonly content: string;
  readonly truncated: boolean;
}

function resolveFilePreviewPayload(
  props: Record<string, unknown>,
  sliceData: unknown,
  fallbackText: string,
): ResolvedFilePreviewPayload {
  const rec =
    sliceData && typeof sliceData === 'object' && !Array.isArray(sliceData)
      ? (sliceData as Record<string, unknown>)
      : null;
  const path = String(rec?.path ?? props.path ?? '').trim();
  const language = String(rec?.language ?? props.language ?? '').trim();
  const content =
    typeof sliceData === 'string'
      ? sliceData
      : String(
          rec?.content ??
            rec?.inlineContent ??
            props.content ??
            props.inlineContent ??
            fallbackText ??
            '',
        );
  const truncated = Boolean(rec?.truncated ?? props.truncated);
  return { path, language, content, truncated };
}

// ==============================
// 导出只读文件预览原语组件
// ==============================

/**
 * {@link SduiFilePreviewNode} 组件输入属性。
 */
export interface SduiFilePreviewNodeProps extends SduiNodeProps {
  /** 已解析的节点 `propsJson` 字典。 */
  readonly props: Record<string, unknown>;
}

/**
 * `[Renderer]` 渲染宿主原生只读源码/文档预览原语。
 */
export const SduiFilePreviewNode: React.FC<SduiFilePreviewNodeProps> = ({
  node,
  props,
  onAction,
}) => {
  const { data: sliceData, loading } = useSduiDataSlice<unknown>(
    node.dataKey,
    props.dataParams as Record<string, unknown> | undefined,
  );

  const preview = React.useMemo(
    () => resolveFilePreviewPayload(props, sliceData, node.text ?? ''),
    [node.text, props, sliceData],
  );
  const renderAsMarkdown = props.renderAs === 'markdown';
  const previewPhase =
    loading && !preview.content ? 'loading' : !preview.content ? 'empty' : 'ready';
  const previewBlurRef = useSduiBlurTransition<HTMLDivElement>(
    `${previewPhase}::${preview.path}::${renderAsMarkdown ? 'md' : 'code'}`,
    {
      radiusPx: 2.4,
      yPx: 0,
      fromOpacity: 0.36,
      durationMs: 190,
    },
  );

  return (
    <div
      data-sdui-node={node.id}
      data-sdui-kind="file_preview"
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
    >
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-card/80 px-3 text-[12px] select-none">
        <div className="flex min-w-0 items-center gap-1.5">
          <FileTypeColorIcon filePath={preview.path || 'file.txt'} size={14} className="shrink-0" />
          <span className="truncate font-mono text-[12px] font-medium text-foreground select-text">
            {preview.path || node.label || '只读预览'}
          </span>
          {preview.language ? (
            <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">
              {preview.language}
            </span>
          ) : null}
        </div>
        {preview.content ? (
          <button
            type="button"
            onClick={() =>
              onAction({
                actionId: node.actionId || 'quote_preview_file',
                actionKind: 'compose_quote',
                payloadJson: JSON.stringify({
                  text: preview.path
                    ? `\`\`\`${preview.language || ''}\n// ${preview.path}\n${preview.content}\n\`\`\``
                    : preview.content,
                }),
              })
            }
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded px-1.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            <MessageSquareQuote className="size-3" strokeWidth={1.75} />
            <span>引用</span>
          </button>
        ) : null}
      </div>

      {preview.truncated ? (
        <div
          data-slot="sdui-file-preview-truncated"
          className="border-b border-[var(--verdor-amber)]/30 bg-[var(--verdor-amber)]/10 px-3.5 py-2 text-[11.5px] text-[var(--verdor-amber)] select-none"
        >
          文件内容超过 256 KiB 安全上限，已截断展示前段只读内容。
        </div>
      ) : null}

      <div ref={previewBlurRef} className="min-h-0 flex-1 overflow-auto select-text">
        {loading && !preview.content ? (
          <div className="px-3.5 py-6 text-center text-[12px] text-muted-foreground select-none">
            正在读取文件内容…
          </div>
        ) : !preview.content ? (
          <div className="px-3.5 py-6 text-center text-[12px] text-muted-foreground select-none">
            该文件暂无可预览文本内容
          </div>
        ) : renderAsMarkdown ? (
          <div className="p-3.5 select-text">
            <VerdorMarkdown profile="plugin-sdui" content={preview.content} />
          </div>
        ) : (
          <CodeBlock
            code={preview.content}
            filename={preview.path || undefined}
            language={preview.language || undefined}
            hideHeader
            surface="background"
            collapseThreshold={20000}
          />
        )}
      </div>
    </div>
  );
};
