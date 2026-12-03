import * as React from 'react';
import { Streamdown } from 'streamdown';
import { cn } from '@/lib/utils';
import {
  STREAMDOWN_COMPONENTS,
  STREAMDOWN_CONTROLS,
  STREAMDOWN_PLUGINS,
  STREAMDOWN_REHYPE_PLUGINS,
  STREAMDOWN_TRANSLATIONS,
} from './markdownConfig';

// ==============================
// 导出助手正文属性契约
// ==============================

/**
 * {@link AssistantProse} 组件的输入属性。
 *
 * @internal
 */
export interface AssistantProseProps {
  /** 待渲染的助手 Markdown 文本内容；空白串时组件返回 `null`。 */
  text: string;
  /**
   * 是否处于活跃流式输出阶段。
   * 开启后启用 Streamdown `streaming` 模式与未闭合语法补全，并通过外层 `.stream-chunk-in`
   * 提供柔和视觉淡入过渡，同时完整保留原始 Markdown 空白与缩进语义。
   *
   * @defaultValue false
   */
  isStreaming?: boolean;
}

// ==============================
// 导出助手去气泡正文渲染器
// ==============================

/**
 * `[Renderer]` 无气泡卡片包裹的助手 Markdown 长文渲染组件（`15px / 1.7` 阅读排版）。
 *
 * @remarks
 * - **单一完整 Markdown 解析（M14）**：不对流式 Markdown 做 `.trim()` 或双 `<Streamdown>` 拆分，
 *   完整保留四空格缩进代码块与跨段上下文语义；
 * - **官方插件全接入**：挂载 CJK 混排边界、KaTeX 数学公式、中文表格控件与 `.verdor-markdown` 排版系统；
 * - **流式柔和淡入与历史冻结零开销**：`isStreaming === true` 时在容器上应用 `.stream-chunk-in`
 *   （`340ms` 高斯模糊淡入，`reduced` 降级 `160ms` 纯透明，`off` 无动画），历史冻结轮次零额外动画。
 *
 * @internal
 */
export const AssistantProse = React.memo(function AssistantProse({
  text,
  isStreaming = false,
}: AssistantProseProps) {
  if (!text.trim()) return null;

  return (
    <div
      data-slot="assistant-prose"
      data-streaming={isStreaming ? 'true' : undefined}
      className={cn(
        'verdor-markdown text-[15px] leading-[1.7] text-foreground',
        isStreaming && 'stream-chunk-in',
      )}
    >
      <Streamdown
        mode={isStreaming ? 'streaming' : 'static'}
        parseIncompleteMarkdown={isStreaming}
        isAnimating={isStreaming}
        controls={STREAMDOWN_CONTROLS}
        plugins={STREAMDOWN_PLUGINS}
        translations={STREAMDOWN_TRANSLATIONS}
        rehypePlugins={STREAMDOWN_REHYPE_PLUGINS}
        components={STREAMDOWN_COMPONENTS}
        className="space-y-3 whitespace-normal [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
      >
        {text}
      </Streamdown>
    </div>
  );
});
