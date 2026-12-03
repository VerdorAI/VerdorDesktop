import * as React from 'react';
import { ComposerBar, type ComposerBarProps } from '@/features/composer/index';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { ChatTimeline } from './ChatTimeline';

// ==============================
// 导出属性契约与会话页面容器
// ==============================

/**
 * {@link SessionChatPage} 组件的输入属性。
 */
export interface SessionChatPageProps {
  /** 路由层传入的目标会话 ID（`/nodes/$nodeId/sessions/$sessionId`）；变动时同步至 `useSessionStore`。 */
  sessionId?: string;
  /** 显式覆盖的工作区根目录路径，供右侧文件检查器与 `@mention` 补全使用。 */
  workspaceRoot?: string;
  /** 点击时间轴任意 Diff 计数时触发的自定义跳转回调。 */
  onOpenDiff?: (filePath?: string) => void;
  /** 点击轮次检查点按钮时触发的自定义跳转回调。 */
  onOpenCheckpoints?: () => void;
  /** 透传给底部 {@link ComposerBar} 的部分覆盖属性。 */
  composerProps?: Partial<ComposerBarProps>;
  /** 附加到 `<section>` 根容器的样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` 会话主舞台页面容器（对应 `/nodes/$nodeId/sessions/$sessionId`）。
 *
 * @remarks
 * 纵向装配 {@link ChatTimeline} 与底部浮动 {@link ComposerBar}，并负责两项跨 Store 同步副作用：
 * 1. 当路由传入的 `sessionId` 与 `useSessionStore` 当前 `activeSessionId` 不一致时，自动触发
 *    `selectSession(sessionId)` 切换活跃会话并同步快照；
 * 2. 将 `workspaceRoot` 覆盖值或会话自身的 `effectiveCwd` / `workspaceRoot` 同步写入
 *    `useWorkspaceStore`，确保检查器与文件提及补全始终对齐正确的工作目录。
 *
 * @param props - 组件属性，参见 {@link SessionChatPageProps}
 * @returns 会话舞台 `<section>` 布局节点
 */
export function SessionChatPage({
  sessionId,
  workspaceRoot,
  onOpenDiff,
  onOpenCheckpoints,
  composerProps,
  className,
}: SessionChatPageProps) {
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const selectSession = useSessionStore((s) => s.selectSession);
  const sessionWorkspaceRoot = useSessionStore(
    (s) => s.view.session?.effectiveCwd || s.view.session?.workspaceRoot || '',
  );
  const setWorkspaceRoot = useWorkspaceStore((s) => s.setWorkspaceRoot);

  // 直接通过 URL 导航至指定会话时，保持路由参数与 SessionStore 同步。
  React.useEffect(() => {
    if (!sessionId || sessionId === activeSessionId) return;
    void selectSession(sessionId);
  }, [sessionId, activeSessionId, selectSession]);

  // 将当前有效工作区路径同步到 WorkspaceStore，服务右侧检查器与 @mention 文件补全。
  const effectiveWorkspaceRoot = workspaceRoot || sessionWorkspaceRoot;
  React.useEffect(() => {
    if (!effectiveWorkspaceRoot) return;
    setWorkspaceRoot(effectiveWorkspaceRoot);
  }, [effectiveWorkspaceRoot, setWorkspaceRoot]);

  return (
    <section
      data-slot="session-chat-page"
      className={cn('flex h-full min-h-0 flex-1 flex-col', className)}
    >
      <ChatTimeline
        onOpenDiff={onOpenDiff}
        onOpenCheckpoints={onOpenCheckpoints}
      />

      <ComposerBar
        sessionId={sessionId ?? activeSessionId}
        workspaceRoot={effectiveWorkspaceRoot}
        {...composerProps}
      />
    </section>
  );
}
