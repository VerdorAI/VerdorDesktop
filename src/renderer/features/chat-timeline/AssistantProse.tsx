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
  /**
   * 挂载当帧已存在的初始正文是否来自快照/历史水合；为 `true` 时跳过已有文字与已有富块的高斯模糊，
   * 仅对其后实时流式追加的新字符与新块启用高斯模糊揭示。
   *
   * @defaultValue false
   */
  skipInitialStreamingMotion?: boolean;
  /** 快照水合代次（递增时同步 flush 并静默落定快照补齐的已有正文，避免整篇重播高斯模糊）。 */
  hydratedSyncEpoch?: number;
  /** 可选当前消息块的稳定作用域键（供代码围栏内联快捷终端持久化状态）。 */
  scopeDocKey?: string;
  /** 可选关联消息 ID。 */
  sourceMessageId?: string;
  /** 内联代码块抽屉展开/拖拽落稳后通知虚拟列表重测高度。 */
  onBlockLayoutSettled?: () => void;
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
  skipInitialStreamingMotion = false,
  hydratedSyncEpoch,
  scopeDocKey,
  sourceMessageId,
  onBlockLayoutSettled,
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
        skipInitialStreamingMotion={skipInitialStreamingMotion}
        hydratedSyncEpoch={hydratedSyncEpoch}
        workspaceRoot={workspaceRoot}
        scopeDocKey={scopeDocKey}
        sourceMessageId={sourceMessageId}
        onBlockLayoutSettled={onBlockLayoutSettled}
      />
    </div>
  );
});
