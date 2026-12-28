/**
 * `[Renderer]` 右侧终端工作区根目录与会话作用域派生 Hook 模块（对应 `design/0012`、`design/0016`）。
 */

import {
  resolveSessionFocusWorkspaceRoot,
  sanitizeWorkspaceRpcRoot,
  useProjectStore,
} from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

/** 返回右侧终端共享的主工作区和当前会话作用域（0 挂载纯对话或无会话时返回空工作区）。 */
export function useTerminalTasks() {
  const session = useSessionStore((state) => state.view.session);
  const sessionId = useSessionStore((state) => state.activeSessionId);
  const projectsById = useProjectStore((state) => state.projectsById);
  const activeMountIdBySession = useProjectStore((state) => state.activeMountIdBySession);
  const storeRoot = useWorkspaceStore((state) => state.workspaceRoot);

  const workspaceRoot = session
    ? resolveSessionFocusWorkspaceRoot(session, projectsById, activeMountIdBySession)
    : sessionId
      ? sanitizeWorkspaceRpcRoot(storeRoot)
      : '';
  const canonicalRoot = useWorkspaceStore((state) =>
    workspaceRoot ? (state.canonicalRoots[workspaceRoot] ?? workspaceRoot) : '',
  );
  return { workspaceRoot, canonicalRoot, sessionId };
}
