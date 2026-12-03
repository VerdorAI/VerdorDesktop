import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

/** 返回右侧终端共享的主工作区和当前会话作用域。 */
export function useTerminalTasks() {
  const sessionRoot = useSessionStore((state) => state.view.session?.workspaceRoot);
  const workspaceRoot = useWorkspaceStore((state) => sessionRoot || state.workspaceRoot);
  const canonicalRoot = useWorkspaceStore((state) => state.canonicalRoots[workspaceRoot] ?? workspaceRoot);
  const sessionId = useSessionStore((state) => state.activeSessionId);
  return { workspaceRoot, canonicalRoot, sessionId };
}
