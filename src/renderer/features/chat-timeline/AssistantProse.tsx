/**
 * `[Renderer]` 无气泡助手 Markdown 长文渲染适配组件模块（委托 `VerdorMarkdown` `chat-prose` Profile，对应 `design/0023`）。
 */

import * as React from 'react';
import { VerdorMarkdown } from '@/components/markdown';
import { useSessionEffectiveWorkspaceRoot } from './sessionWorkspaceRootContext';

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
   * 开启后启用统一渲染引擎的自适应流速缓冲（`StreamPacer`）与逐词水墨柔焦揭示，
   * 历史冻结轮次自动进入零开销静态态。
   *
   * @defaultValue false
   */
  isStreaming?: boolean;
}

// ==============================
// 导出助手去气泡正文渲染器
// ==============================

/**
 * `[Renderer]` 无气泡卡片包裹的助手 Markdown 长文渲染组件（委托统一引擎 `chat-prose` Profile）。
 *
 * @remarks
 * - 100% 保持既有 Props 与 `data-slot="assistant-prose"` / `data-streaming` 测试钩子向后兼容；
 * - 流式态由 `<VerdorMarkdown profile="chat-prose" />` 统一驱动 `StreamPacer`、`AnimateTimeline`
 *   逐词柔焦、块级冻结与围栏两段机；
 * - 透传当前工作区根目录以支持安全的相对路径本地图片预览。
 *
 * @internal
 */
export const AssistantProse = React.memo(function AssistantProse({
  text,
  isStreaming = false,
}: AssistantProseProps) {
  const workspaceRoot = useSessionEffectiveWorkspaceRoot();

  if (!text.trim()) return null;

  return (
    <div
      data-slot="assistant-prose"
      data-streaming={isStreaming ? 'true' : undefined}
      className="min-w-0 text-foreground"
    >
      <VerdorMarkdown
        profile="chat-prose"
        content={text}
        isStreaming={isStreaming}
        workspaceRoot={workspaceRoot}
      />
    </div>
  );
});
