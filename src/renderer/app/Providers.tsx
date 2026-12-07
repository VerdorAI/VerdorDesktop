/**
 * `[Renderer]` 挂载于路由层之上的全局运行时初始化、事件桥接与节能状态协调器。
 */

import React, { useEffect } from 'react';
import { LazyMotion, MotionConfig, domMax } from 'motion/react';
import { resolveMotionConfigReduced } from '@/lib/motion';
import { getPlatformCapabilities, getVerdorClient } from '@/platform/runtime';
import { useBrowserStore } from '@/stores/browser.store';
import { useConnectionStore } from '@/stores/connection.store';
import { usePetStore } from '@/stores/pet.store';
import { usePluginStore } from '@/stores/plugin.store';
import { sanitizeWorkspaceRpcRoot, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { EXTERNAL_WORKSPACE_ROOT, useWorkspaceStore } from '@/stores/workspace.store';
import { ErrorBoundary } from './ErrorBoundary';

// ==============================
// 导出 Props 契约与全局协调器
// ==============================

/**
 * {@link Providers} 的组件属性接口。
 */
export interface ProvidersProps {
  /** 需要注入全局偏好水合、推送订阅及错误边界的子应用节点。 */
  children: React.ReactNode;
}

/**
 * `[Renderer]` 渲染进程全局运行时编排器，作为最外层服务容器包裹路由树并内嵌 {@link ErrorBoundary}。
 *
 * @remarks
 * 在首次挂载的 `useEffect` 中按四阶段完成全链路初始化（兼容 React 19 `StrictMode` 双次挂载与清理重放）：
 * 1. **偏好与初始状态水合**：依次拉取桌面偏好（主题、动效、侧栏/右侧双分栏宽度、最近工作区、终端与桌宠停靠偏好）、
 *    已保存远程节点档案以及宿主连接状态；当初始处于 `'connected'` 时自动拉取会话列表、后台任务与插件清单。
 * 2. **底层推送流桥接**：订阅 {@link getVerdorClient} 的 5 条单向事件流（`onConnectionState`、
 *    `onSessionFrame`、`onSessionSnapshotRefresh`、`onBackgroundFrame`、`onNotice`），统一抹平 Electron IPC
 *    与纯 Web Connect-Web 的差异；当连接迁至 `'disconnected'` 时级联调用会话/工作区/终端/插件 Store 的 `reset()`。
 * 3. **零轮询桌宠心情同步**：订阅 {@link useConnectionStore} 与 {@link useSessionStore} 的变更回调，
 *    通过 `usePetStore.getState().syncPetMoodFromAppState()` 即时推导 6 态心情。
 * 4. **窗口回焦校对与系统媒体监听**：注册 `document.visibilitychange`、`window.focus` 触发
 *    工作区文件与 Git 状态 SWR 校对，保持离开窗口期间动画与流式输出持续运行，并监听系统浅/暗色主题与减弱动效偏好切换。
 *
 * 所有事件监听与 Store 订阅均在组件卸载时返回幂等清理函数统一注销，杜绝泄漏。
 */
export const Providers: React.FC<ProvidersProps> = ({ children }) => {
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const reducedMotion = resolveMotionConfigReduced(resolvedMotionMode, isWindowVisible);

  // 在路由器首跳重定向（`/` -> `/connect`）前同步捕获入口 Hash，区分显式深链与正常默认启动。
  const initialHashRef = React.useRef<string>(
    typeof window !== 'undefined' ? window.location.hash : '',
  );

  useEffect(() => {
    let cancelled = false;
    const client = getVerdorClient();

    // 1. 水合本地偏好、节点档案列表与初始连接状态。
    const prefsPromise = useUiStore
      .getState()
      .hydrateFromPreferences()
      .then((prefs) => {
        if (!prefs) return null;
        if (prefs.lastWorkspaceRoot) {
          const safeLastRoot = sanitizeWorkspaceRpcRoot(prefs.lastWorkspaceRoot);
          useSessionStore.setState({ draftWorkspaceRoot: safeLastRoot });
          useWorkspaceStore.getState().setWorkspaceRoot(safeLastRoot);
        }
        if (typeof prefs.terminalOpen === 'boolean') {
          useTerminalStore.setState({ drawerOpen: prefs.terminalOpen });
        }
        if (typeof prefs.terminalHeight === 'number' && prefs.terminalHeight > 0) {
          useTerminalStore.setState({ drawerHeight: prefs.terminalHeight });
        }
        if (prefs.petPlacement) {
          usePetStore.getState().setPlacement(prefs.petPlacement);
        }
        return prefs;
      });

    void useConnectionStore
      .getState()
      .loadProfiles()
      .catch(() => {});

    const connPromise = useConnectionStore
      .getState()
      .hydrateConnectionState()
      .then((state) => {
        if (state.status === 'connected') {
          void useProjectStore.getState().loadRegisteredRepos();
          void useSessionStore.getState().refreshSessions();
          void useTerminalStore.getState().refreshTasks();
          const activeWsRoot = useWorkspaceStore.getState().workspaceRoot;
          void usePluginStore.getState().refreshPlugins(activeWsRoot);
          useWorkspaceStore.getState().rearmWorkspaceWatches();
          if (activeWsRoot) {
            useWorkspaceStore.getState().ensureWorkspaceWatch(activeWsRoot, { force: true });
            void useWorkspaceStore.getState().loadWorkspaceGit(activeWsRoot, { silent: true });
          }
        }
        usePetStore.getState().syncPetMoodFromAppState();
        return state;
      });

    // 若已完成首次引导且非显式深链，重启后自动探测本机 Daemon（未运行时按偏好默认启动本机临时运行时）。
    void Promise.all([prefsPromise, connPromise]).then(([prefs, state]) => {
      if (cancelled) return;
      const initialHash = initialHashRef.current;
      if (initialHash.startsWith('#/connect') || initialHash.startsWith('#/overlay/pet')) {
        return;
      }
      const caps = getPlatformCapabilities();
      if (!caps.canProbeLocalDaemon && !caps.canSpawnSidecar) {
        return;
      }
      if (
        prefs?.onboardingCompleted &&
        prefs.lastMode !== 'remote' &&
        state.status === 'disconnected'
      ) {
        const launchMode =
          prefs.localLaunchMode === 'persistent' ? 'persistent' : 'ephemeral';
        void useConnectionStore.getState().autoConnectLocalStartup(launchMode);
      }
    });

    // 2. 桥接 VerdorClient 下行推送流（同时兼容 Electron IPC 与纯 Web Connect 模式）。
    const unsubConnection = client.onConnectionState((state) => {
      const previousStatus = useConnectionStore.getState().connection.status;
      useConnectionStore.getState().applyConnectionState(state);
      if (state.status === 'connected') {
        const workspace = useWorkspaceStore.getState();
        const { draftWorkspaceRoot } = useSessionStore.getState();
        const safeDraftRoot = sanitizeWorkspaceRpcRoot(draftWorkspaceRoot);
        if (!workspace.workspaceRoot && safeDraftRoot) {
          workspace.setWorkspaceRoot(safeDraftRoot);
        }
        void useProjectStore.getState().loadRegisteredRepos();
        void useSessionStore.getState().refreshSessions();
        void useTerminalStore.getState().refreshTasks();
        const activeWsRoot = useWorkspaceStore.getState().workspaceRoot;
        void usePluginStore.getState().refreshPlugins(activeWsRoot);
        useWorkspaceStore.getState().rearmWorkspaceWatches();
        if (activeWsRoot) {
          useWorkspaceStore.getState().ensureWorkspaceWatch(activeWsRoot, { force: true });
          void useWorkspaceStore.getState().loadWorkspaceGit(activeWsRoot, { silent: true });
        }
      } else if (state.status === 'disconnected' && previousStatus !== 'disconnected') {
        useSessionStore.getState().reset();
        useProjectStore.getState().reset();
        useWorkspaceStore.getState().reset();
        useTerminalStore.getState().reset();
        usePluginStore.getState().reset();
        useBrowserStore.getState().reset();
      }
      usePetStore.getState().syncPetMoodFromAppState();
    });

    const unsubSessionFrame = client.onSessionFrame((frame) => {
      useSessionStore.getState().enqueueSessionFrame(frame);
      // Agent 工具调用完成或回合结算后，后台防抖静默刷新 Git 状态，即使右侧栏收起或改动位于未展开深层子目录也能保持新鲜。
      if (frame.event === 'turnSettled' || frame.event === 'toolCallCompleted') {
        const wsState = useWorkspaceStore.getState();
        const targetRoot = wsState.gitTargetRoot || wsState.workspaceRoot;
        if (targetRoot) {
          wsState.scheduleWorkspaceGitRefresh(targetRoot, frame.event === 'turnSettled' ? 220 : 480);
        }
      }
    });

    const unsubSnapshotRefresh = client.onSessionSnapshotRefresh((payload) => {
      useSessionStore.getState().applySnapshotRefresh(payload);
      usePetStore.getState().syncPetMoodFromAppState();
    });

    const unsubBackgroundFrame = client.onBackgroundFrame((frame) => {
      useTerminalStore.getState().applyBackgroundFrame(frame);
    });

    const unsubStreamError = client.onStreamError((info) => {
      useSessionStore.getState().handleStreamError(info);
      usePetStore.getState().syncPetMoodFromAppState();
    });

    const unsubNotice = client.onNotice((frame) => {
      useSessionStore.getState().handleNotice(frame);
      useProjectStore.getState().handleNotice(frame);
      usePluginStore.getState().handleNotice(frame);
      if (frame.payload === 'backgroundTask') {
        void useTerminalStore.getState().refreshTasks();
      } else if (frame.payload === 'workspaceFsChanged' && frame.workspaceFsChanged) {
        const { workspaceRoot, changedDirs, gitChanged } = frame.workspaceFsChanged;
        void useWorkspaceStore.getState().invalidateDirectories(workspaceRoot, changedDirs, gitChanged);
      }
      usePetStore.getState().syncPetMoodFromAppState();
    });

    // 3. 事件驱动（零轮询定时器）同步 6 态桌宠心情状态机与活跃会话虚拟项目聚焦。
    const unsubPetFromConn = useConnectionStore.subscribe(() => {
      usePetStore.getState().syncPetMoodFromAppState();
    });
    let lastSyncedSessionKey = '';
    const unsubPetFromSession = useSessionStore.subscribe((state) => {
      usePetStore.getState().syncPetMoodFromAppState();
      const session = state.view.session;
      const key = session ? `${session.sessionId}::${session.projectId || ''}::${session.workspaceRoot || ''}` : '';
      if (key !== lastSyncedSessionKey) {
        lastSyncedSessionKey = key;
        if (session?.projectId && !useProjectStore.getState().projectsById[session.projectId]) {
          void useProjectStore.getState().loadProject(session.projectId);
        }
        useProjectStore.getState().syncActiveSessionFocus();
      }
    });

    // 4. 注册窗口回焦 SWR 校对与系统媒体查询变更监听（失焦/离开界面不暂停动画与流式输出，确保画面持续流畅）。
    let focusRefreshTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleFocusFileRevalidation = () => {
      if (focusRefreshTimer !== null) clearTimeout(focusRefreshTimer);
      focusRefreshTimer = setTimeout(() => {
        focusRefreshTimer = null;
        if (cancelled || useConnectionStore.getState().connection.status !== 'connected') return;
        const ws = useWorkspaceStore.getState();
        const ui = useUiStore.getState();
        const session = useSessionStore.getState().view.session;
        const proj = useProjectStore.getState();
        const activeMount =
          session && session.mountedRepos?.length
            ? proj.projectsById[session.projectId ?? '']?.mounts?.find(
                (m) => m.mountId === proj.activeMountIdBySession[session.sessionId],
              ) ?? session.mountedRepos.find((m) => m.mountId === proj.activeMountIdBySession[session.sessionId])
            : undefined;
        const focusRoot =
          activeMount?.activeTargetPath ||
          activeMount?.originRootPath ||
          ws.gitTargetRoot ||
          ws.workspaceRoot;
        if (!focusRoot) return;
        const openPaths = ui.panes.flatMap((p) => {
          const isExt = (t: (typeof p.openFileTabs)[number]) =>
            t.isExternal || t.root === EXTERNAL_WORKSPACE_ROOT;
          const paths = p.openFileTabs.filter((t) => !isExt(t)).map((t) => t.path);
          const selectedIsExternal = p.openFileTabs.some(
            (t) => isExt(t) && t.path === p.selectedItemPath,
          );
          if (p.selectedItemPath && !selectedIsExternal) {
            paths.push(p.selectedItemPath);
          }
          return paths;
        });
        void ws.revalidateWorkspaceFiles(focusRoot, openPaths);
        void ws.loadWorkspaceGit(focusRoot, { silent: true });
      }, 100);
    };

    const handleVisibilityChange = () => {
      if (typeof document === 'undefined') return;
      if (document.visibilityState === 'visible') {
        scheduleFocusFileRevalidation();
      }
    };

    const handleFocus = () => {
      const isDocVisible =
        typeof document === 'undefined' ? true : document.visibilityState === 'visible';
      if (isDocVisible) scheduleFocusFileRevalidation();
    };

    useUiStore.getState().setWindowVisible(true);

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleFocus);
    }

    const darkMedia =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;
    const reducedMotionMedia =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    const handleMediaChange = () => {
      useUiStore.getState().syncSystemMediaQueries();
    };
    darkMedia?.addEventListener?.('change', handleMediaChange);
    reducedMotionMedia?.addEventListener?.('change', handleMediaChange);

    return () => {
      cancelled = true;
      unsubConnection();
      unsubSessionFrame();
      unsubSnapshotRefresh();
      unsubBackgroundFrame();
      unsubStreamError();
      unsubNotice();
      unsubPetFromConn();
      unsubPetFromSession();

      if (focusRefreshTimer !== null) {
        clearTimeout(focusRefreshTimer);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleFocus);
      }
      darkMedia?.removeEventListener?.('change', handleMediaChange);
      reducedMotionMedia?.removeEventListener?.('change', handleMediaChange);
    };
  }, []);

  return (
    <ErrorBoundary>
      <LazyMotion features={domMax} strict>
        <MotionConfig reducedMotion={reducedMotion}>{children}</MotionConfig>
      </LazyMotion>
    </ErrorBoundary>
  );
};
