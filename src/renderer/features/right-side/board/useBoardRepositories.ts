import { useEffect, useMemo } from 'react';
import type { SessionSummary__Output } from '@shared/types/index';
import { isBrowserAsyncRenderRuntime, scheduleAfterPaintTransition } from '@/lib/asyncRender';
import { useConnectionStore } from '@/stores/connection.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { resolveSessionFocusWorkspaceRoot, sanitizeWorkspaceRpcRoot, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { getFileBasename } from '../rightPaneUtils';

const DEFAULT_BOARD_SESSION_PLACEHOLDERS = new Set([
  '新对话',
  'new chat',
  'untitled',
  'untitled chat',
]);

/**
 * 统一解析实况看板（悬浮看板 / 嵌入看板）顶部「项目」卡片展示标题：
 * `本机别名 ＞ 非占位会话标题 ＞ 所属虚拟项目 displayName ＞ 占位标题`，
 * 确保 AI 自动改名、用户手工改名、本地别名降级与分叉共享项目均与侧栏、顶栏实时一致。
 */
export function resolveBoardSessionProjectTitle(options: {
  readonly session: Pick<SessionSummary__Output, 'sessionId' | 'title' | 'projectId'> | null | undefined;
  readonly projectDisplayName?: string | null;
  readonly localAlias?: string | null;
}): string | undefined {
  const { session, projectDisplayName, localAlias } = options;
  const cleanProjectName = (projectDisplayName ?? '').trim();
  if (!session) {
    return cleanProjectName || undefined;
  }
  const cleanAlias = (localAlias ?? '').trim();
  if (cleanAlias) {
    return cleanAlias;
  }
  const cleanTitle = (session.title ?? '').trim();
  if (cleanTitle && !DEFAULT_BOARD_SESSION_PLACEHOLDERS.has(cleanTitle.toLowerCase())) {
    return cleanTitle;
  }
  if (cleanProjectName) {
    return cleanProjectName;
  }
  return cleanTitle || undefined;
}

export function useBoardRepositories() {
  const session = useSessionStore((state) => state.view.session);
  const projects = useProjectStore((state) => state.projectsById);
  const active = useProjectStore((state) => state.activeMountIdBySession);
  const localAlias = useUiStore((state) =>
    session?.sessionId ? state.localSessionAliases[session.sessionId] : undefined,
  );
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
  const projectDisplayName = session?.projectId ? projects[session.projectId]?.displayName : undefined;
  return {
    repos,
    focusRoot,
    projectName: resolveBoardSessionProjectTitle({
      session,
      projectDisplayName,
      localAlias,
    }),
    unmounted: Boolean(session?.projectId && !repos.length),
  };
}
