/**
 * `[Renderer]` 右侧终端工作区根目录与会话作用域派生 Hook 模块（对应 `design/0012`、`design/0016`、`design/0102`）。
 */

import {
  resolveNodeHomeDir,
  useConnectionStore,
} from '@/stores/connection.store';
import {
  resolveSessionFocusWorkspaceRoot,
  sanitizeWorkspaceRpcRoot,
  useEffectiveMounts,
  useProjectStore,
} from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

/**
 * 返回右侧终端共享的有效工作区根目录、是否处于主目录（`$HOME`）模式及当前会话作用域（`design/0102`）。
 *
 * @remarks
 * - 有会话且有挂载/工作区：返回当前聚焦挂载根；
 * - 欢迎态已选项目：返回当前聚焦草稿项目根；
 * - 无项目（欢迎态无项目或无挂载自由对话）：自动回退宿主机 `$HOME`（`nodeHomeDir`），并标记 `isHomeFallback: true`。
 */
export function useTerminalTasks() {
  const session = useSessionStore((state) => state.view.session);
  const sessionId = useSessionStore((state) => state.activeSessionId);
  const projectsById = useProjectStore((state) => state.projectsById);
  const activeMountIdBySession = useProjectStore((state) => state.activeMountIdBySession);
  const storeRoot = useWorkspaceStore((state) => state.workspaceRoot);
  const { mounts, activeMount, setActiveMountId, nodeId } = useEffectiveMounts();
  const nodeHomeDir = useConnectionStore((state) => resolveNodeHomeDir(state, nodeId));

  const projectRoot = session
    ? resolveSessionFocusWorkspaceRoot(session, projectsById, activeMountIdBySession)
    : sessionId
      ? sanitizeWorkspaceRpcRoot(storeRoot)
      : sanitizeWorkspaceRpcRoot(activeMount?.activeTargetPath || activeMount?.originRootPath);

  const isHomeFallback = !projectRoot;
  const workspaceRoot = projectRoot || nodeHomeDir;
  const canonicalRoot = useWorkspaceStore((state) =>
    workspaceRoot ? (state.canonicalRoots[workspaceRoot] ?? workspaceRoot) : '',
  );
  return {
    workspaceRoot,
    canonicalRoot,
    sessionId,
    isHomeFallback,
    nodeHomeDir,
    mounts,
    activeMount,
    setActiveMountId,
  };
}
