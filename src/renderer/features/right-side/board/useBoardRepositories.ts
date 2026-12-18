import { useEffect, useMemo } from 'react';
import { isBrowserAsyncRenderRuntime, scheduleAfterPaintTransition } from '@/lib/asyncRender';
import { useConnectionStore } from '@/stores/connection.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { resolveSessionFocusWorkspaceRoot, sanitizeWorkspaceRpcRoot, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { getFileBasename } from '../rightPaneUtils';

export function useBoardRepositories() {
  const session = useSessionStore((state) => state.view.session);
  const projects = useProjectStore((state) => state.projectsById);
  const active = useProjectStore((state) => state.activeMountIdBySession);
  const focusRoot = resolveSessionFocusWorkspaceRoot(session, projects, active);
  const mounts = (session?.projectId ? projects[session.projectId]?.mounts : undefined) ?? session?.mountedRepos;
  const repos = useMemo(() => {
    const seen = new Set<string>();
    return (mounts ?? []).flatMap((mount) => {
      if (mount.status === 'detached' || mount.status === 'missing') return [];
      const root = sanitizeWorkspaceRpcRoot(mount.activeTargetPath || mount.originRootPath);
      if (!root || seen.has(root)) return [];
      seen.add(root);
      return [{ root, name: mount.mountAlias || getFileBasename(root), branch: mount.activeWorktreeBranch }];
    });
  }, [mounts]);
  // 未聚焦仓库也要有独立的状态快照。复用工作区的监听去重和请求合并，不能改写前台根目录。
  const connected = useConnectionStore((s) => s.connection.status === 'connected');
  const epoch = useConnectionStore((s) => s.connection.handshake?.daemonEpoch);
  useEffect(() => {
    if (!connected) return;
    const syncBackgroundRepos = () => {
      const ws = useWorkspaceStore.getState();
      for (const { root } of repos) {
        if (root === focusRoot) continue;
        ws.ensureWorkspaceWatch(root);
        void ws.loadWorkspaceGit(root, { silent: true, background: true });
      }
    };
    if (!isBrowserAsyncRenderRuntime()) {
      syncBackgroundRepos();
      return;
    }
    return scheduleAfterPaintTransition(syncBackgroundRepos, 1);
  }, [connected, epoch, repos, focusRoot]);
  return {
    repos,
    focusRoot,
    projectName: session?.projectId ? projects[session.projectId]?.displayName : undefined,
    unmounted: Boolean(session?.projectId && !repos.length),
  };
}
