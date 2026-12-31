/**
 * `[Renderer]` 连接带差异视图局部异常降级边界（`design/0103`）。
 *
 * @remarks
 * 严格限于组件内部局部异常状态（随 `key={filePath}` 自动重置，绝不污染全局 `useUiStore`），
 * 且不反向导入任何 `@/features/*` 或外部 Diff 引擎；当 CodeMirror 6 渲染遇到未知运行时异常时，
 * 静默回退至零依赖语义配色静态纯文本补丁视图，彻底避免循环依赖或二次崩溃。
 */

import * as React from 'react';
import { cn } from '@/lib/utils';
import { computeLineHunks, splitLinesNormalized } from './engine/myersDiff';

// ==============================
// 导出局部异常降级边界组件
// ==============================

/** {@link RibbonDiffErrorBoundary} 组件属性。 */
export interface RibbonDiffErrorBoundaryProps {
  readonly filePath: string;
  readonly oldContent?: string;
  readonly newContent?: string;
  readonly unifiedPatch?: string;
  readonly children: React.ReactNode;
}

interface RibbonDiffErrorBoundaryState {
  readonly failed: boolean;
}

function buildFallbackPatch(filePath: string, oldText: string, newText: string): string {
  const oldLines = splitLinesNormalized(oldText);
  const newLines = splitLinesNormalized(newText);
  const hunks = computeLineHunks(oldLines, newLines);
  const out = [`--- a/${filePath}`, `+++ b/${filePath}`];
  for (const h of hunks) {
    const ctxStartOld = Math.max(0, h.old.start - 3);
    const ctxEndOld = Math.min(oldLines.length, h.old.end + 3);
    const ctxStartNew = Math.max(0, h.new.start - 3);
    const ctxEndNew = Math.min(newLines.length, h.new.end + 3);
    out.push(
      `@@ -${ctxStartOld + 1},${ctxEndOld - ctxStartOld} +${ctxStartNew + 1},${ctxEndNew - ctxStartNew} @@`,
    );
    for (let i = ctxStartOld; i < h.old.start; i += 1) out.push(` ${oldLines[i] ?? ''}`);
    for (let i = h.old.start; i < h.old.end; i += 1) out.push(`-${oldLines[i] ?? ''}`);
    for (let i = h.new.start; i < h.new.end; i += 1) out.push(`+${newLines[i] ?? ''}`);
    for (let i = h.old.end; i < ctxEndOld; i += 1) out.push(` ${oldLines[i] ?? ''}`);
  }
  out.push('');
  return out.join('\n');
}

/**
 * `[Renderer]` 连接带差异视图局部异常隔离与纯静态文本回退边界。
 */
export class RibbonDiffErrorBoundary extends React.Component<
  RibbonDiffErrorBoundaryProps,
  RibbonDiffErrorBoundaryState
> {
  state: RibbonDiffErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): RibbonDiffErrorBoundaryState {
    return { failed: true };
  }

  componentDidUpdate(prevProps: RibbonDiffErrorBoundaryProps): void {
    if (
      this.state.failed &&
      (prevProps.filePath !== this.props.filePath ||
        prevProps.oldContent !== this.props.oldContent ||
        prevProps.newContent !== this.props.newContent ||
        prevProps.unifiedPatch !== this.props.unifiedPatch)
    ) {
      this.setState({ failed: false });
    }
  }

  render(): React.ReactNode {
    if (!this.state.failed) {
      return this.props.children;
    }

    const patch =
      this.props.unifiedPatch ??
      buildFallbackPatch(
        this.props.filePath,
        this.props.oldContent ?? '',
        this.props.newContent ?? '',
      );
    const lines = patch.replace(/\r\n?/g, '\n').split('\n');

    return (
      <div
        data-slot="ribbon-diff-fallback"
        className="h-full w-full overflow-auto bg-background py-2 font-mono text-[length:var(--code-font-size)] leading-[var(--code-line-height)] text-foreground select-text"
      >
        {lines.map((line, index) => {
          const isAdd = line.startsWith('+') && !line.startsWith('+++');
          const isDel = line.startsWith('-') && !line.startsWith('---');
          const isHunk = line.startsWith('@@');
          return (
            <div
              key={index}
              className={cn(
                'whitespace-pre px-3',
                isAdd && 'bg-[var(--diff-add-bg)] text-foreground',
                isDel && 'bg-[var(--diff-del-bg)] text-foreground',
                isHunk && 'bg-muted/45 text-muted-foreground',
              )}
            >
              {line || ' '}
            </div>
          );
        })}
      </div>
    );
  }
}
