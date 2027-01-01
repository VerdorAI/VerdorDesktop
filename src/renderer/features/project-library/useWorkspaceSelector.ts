/**
 * `[Renderer]` 草稿态与已建会话共用的虚拟工作区预设加载与批量挂载 Hook（`design/0051`、`design/0076`）。
 */

import * as React from 'react';
import type { SessionSummary__Output, WorkspacePreset__Output } from '@shared/types/index';
import { useOpenProjectsHub } from '@/features/projects';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';

/** 两处入口共享加载和写入路径。历史会话不能降级为草稿写入。 */
export function useWorkspaceSelector(
  open: boolean,
  nodeKey: string,
  draft: boolean,
  session?: SessionSummary__Output | null,
  targetNodeId?: string,
) {
  const openProjectsHub = useOpenProjectsHub();
  const shared = useSessionStore((s) => !draft && s.sessions.some((other) =>
    other.sessionId !== session?.sessionId && other.projectId === session?.projectId));
  const enabled = draft || Boolean(session?.sessionId && session.projectId && !session.parentSessionId && !session.subsessionDepth && !shared);
  const presets = useProjectStore((s) => s.workspacePresets);
  const unsupported = useProjectStore((s) => s.presetsUnsupported || (!draft && s.addWorkspaceUnsupported));
  const loading = useProjectStore((s) => s.loadingPresets || s.loadingRepos);
  const error = useProjectStore((s) => s.presetError || (!s.registeredRepos.length ? s.lastError : null));
  const busy = useProjectStore((s) => !draft && s.addingWorkspace);
  const refresh = React.useCallback(() => {
    const state = useProjectStore.getState();
    void state.loadRegisteredRepos('', targetNodeId);
    if (enabled) void state.loadWorkspacePresets(targetNodeId);
  }, [enabled, targetNodeId]);

  React.useEffect(() => {
    if (open) refresh();
  }, [open, nodeKey, refresh]);

  if (!enabled || unsupported) return undefined;
  return {
    presets, loading, error, busy, refresh,
    manage: () => openProjectsHub({ view: 'workspace' }),
    async onAddWorkspace(preset: WorkspacePreset__Output) {
      const state = useProjectStore.getState();
      if (draft) {
        if (targetNodeId) {
          state.addWorkspaceToDraft(preset, targetNodeId);
        } else {
          state.addWorkspaceToDraft(preset);
        }
      } else if (session && !state.addingWorkspace) {
        const req = {
          sessionId: session.sessionId,
          expectedProjectId: session.projectId,
          workspaceId: preset.workspaceId,
          expectedRevision: preset.revision,
        };
        if (targetNodeId) {
          await state.addWorkspaceToSession(req, targetNodeId);
        } else {
          await state.addWorkspaceToSession(req);
        }
      }
    },
  };
}
