import * as React from 'react';
import { Streamdown } from 'streamdown';
import { STREAMDOWN_COMPONENTS, STREAMDOWN_REHYPE_PLUGINS } from './markdownConfig';

// ==============================
// 导出属性契约与助手正文渲染器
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
   * 开启后启用 Streamdown `streaming` 模式与未闭合 Markdown 语法容错补全。
   *
   * @defaultValue false
   */
  isStreaming?: boolean;
}

/**
 * `[Renderer]` 无气泡卡片包裹的助手 Markdown 长文渲染组件（`15px / 1.7` 阅读排版）。
 *
 * @remarks
 * 本组件经 `React.memo` 包装以配合父级 `MessageTurn` 冻结历史段落；通过 {@link STREAMDOWN_REHYPE_PLUGINS}
 * 保留自定义桌面链接协议，并通过 {@link STREAMDOWN_COMPONENTS} 将围栏代码块委托给 `CodeBlock`。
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
