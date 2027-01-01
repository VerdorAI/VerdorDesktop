/**
 * `[Renderer]` 工作台归档动作上下文、四阶段确认弹窗编排、恢复向导与快捷撤销栏（`design/0042`）。
 *
 * @remarks
 * - 保持 {@link useArchiveActions} 导出签名 `{ archive, restore, reclaim }` 不变，确保侧栏菜单、
 *   快捷键 `⌘⇧A`、「更早」批量归档与 AI MCP 入口零改造无缝接入四阶段确认弹窗；
 * - 所有手动归档均先调用只读 `preview` 拉起 {@link ArchiveConfirmModal}，旧版 Daemon 自动降级；
 * - 用户在确认弹窗点击确认后立即关闭弹窗、对当前正在查看的会话即刻退回欢迎舞台，并将归档执行转入后台异步推进
 *   （侧栏对应条目同步呈现「归档中…」加载态与防重入）；
 * - 后台提交遇 TOCTOU 状态漂移时若无其他归档弹窗打开则自动重新唤起弹窗展示漂移横幅并刷新预检，其余失败弹错误提示并恢复侧栏常态；
 * - 恢复向导按现场收敛为零弹窗原位恢复（主项目直挂/`PRESENT`）、三模恢复（`RECLAIMED` 快照有效）与
 *   二模恢复（`SNAPSHOT_EXPIRED`/`REMOVED_WITHOUT_SNAPSHOT` 严禁提供 1:1 还原快照选项）。
 */

import * as React from 'react';
import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { useNavigate } from '@tanstack/react-router';
import { RotateCcw } from 'lucide-react';
import {
  extractStructuredErrorReason,
  isSubSessionActive,
  type ArchiveSessionPreviewItem__Output,
  type SessionSummary__Output as Session,
} from '@shared/types/index';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { sessionQueue } from '@/features/approval/sessionQueue';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { registerKeybindings } from '@/lib/keybindings';
import { presentError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { useArchiveStore } from '@/stores/archive.store';
import { isDeviceConnected, useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { isSessionPinned, useUiStore } from '@/stores/ui.store';
import {
  ArchiveConfirmModal,
  type ArchiveConfirmDecision,
} from './ArchiveConfirmModal';
import {
  buildLegacyPreviewItem,
  clearLocalSessionQueues,
  isArchiveDriftError,
  isThreeModeRestoreState,
  isTwoModeRestoreState,
  isUnimplementedPreviewError,
  resolveArchiveOutcomeToast,
} from './archiveHelpers';

// ==============================
// 导出上下文与外部类型契约
// ==============================

type QuestionChoice = readonly [value: string, title: string, description?: string];

type Question = {
  readonly title: string;
  readonly detail: string;
  readonly choices: readonly QuestionChoice[];
  readonly confirmLabel?: string;
  readonly hint?: string;
};

/** 归档恢复可选参数（支持指定分支与一键重克隆已清理临时克隆，`design/0105`）。 */
export interface RestoreArchiveOptions {
  readonly targetBranch?: string;
  readonly recloneTempClones?: boolean;
}

type Actions = {
  archive: (sessions: Session[], batch?: boolean) => Promise<void>;
  restore: (
    session: Session,
    beforeSend?: boolean,
    options?: RestoreArchiveOptions,
  ) => Promise<boolean>;
  reclaim: (session: Session) => Promise<void>;
};

const Context = React.createContext<Actions>({
  archive: async () => {},
  restore: async () => false,
  reclaim: async () => {},
});

/**
 * `[Renderer]` 读取归档动作上下文（`archive` / `restore` / `reclaim`），供侧栏、快捷键与归档横幅调用。
 *
 * @remarks
 * 需在 {@link ArchiveProvider} 子树内使用；脱离上下文时回退为空操作实现。
 */
export const useArchiveActions = () => React.useContext(Context);

// ==============================
// 私有国际化与恢复向导选项辅助
// ==============================

function tArchive(key: string, options?: Record<string, unknown>): string {
  return String(
    rendererI18n.t(`archive.${key}`, {
      ns: 'chat',
      lng: getActiveRendererLocale(),
      ...(options ?? {}),
    }),
  );
}

function getThreeModeRecoveryChoices(): readonly QuestionChoice[] {
  return [
    ['ARCHIVE_RECOVERY_MODE_RECREATE_ON_MAIN_WITH_SNAPSHOT', tArchive('recoveryRecreateOnMain')],
    ['ARCHIVE_RECOVERY_MODE_ATTACH_MAIN_BRANCH_DIRECTLY', tArchive('recoveryAttachMain')],
    ['ARCHIVE_RECOVERY_MODE_RESTORE_EXACT_SNAPSHOT_WORKTREE', tArchive('recoveryRestoreExact')],
  ];
}

function getTwoModeRecoveryChoices(isExpired: boolean, mainBranch: string): readonly QuestionChoice[] {
  return [
    [
      'ARCHIVE_RECOVERY_MODE_RECREATE_ON_MAIN_WITH_SNAPSHOT',
      tArchive('box.restoreTwoModeCleanTitle'),
      isExpired
        ? tArchive('box.restoreTwoModeCleanExpiredDesc', { branch: mainBranch })
        : tArchive('box.restoreTwoModeCleanNoSnapDesc', { branch: mainBranch }),
    ],
    [
      'ARCHIVE_RECOVERY_MODE_ATTACH_MAIN_BRANCH_DIRECTLY',
      tArchive('box.restoreTwoModeMainTitle'),
      tArchive('box.restoreTwoModeMainDesc'),
    ],
  ];
}

function resolveSessionArchiveNodeId(sessionId: string): string | undefined {
  const fromSessionStore = useSessionStore.getState().getSessionNodeId(sessionId);
  if (fromSessionStore) return fromSessionStore;
  const archiveState = useArchiveStore.getState();
  for (const [nid, bucket] of Object.entries(archiveState.byNode)) {
    if (bucket.items.some((item) => item.sessionId === sessionId)) {
      return nid;
    }
  }
  const conn = useConnectionStore.getState();
  return conn.focusedNodeId || conn.activeNodeId || undefined;
}

function isArchiveSupportedOnNode(nodeId?: string): boolean {
  const state = useArchiveStore.getState();
  if (nodeId && state.byNode[nodeId]) {
    return state.byNode[nodeId].supported;
  }
  return state.supported;
}

function isMultiNodeConnected(nodeId?: string): boolean {
  const conn = useConnectionStore.getState();
  if (conn.devices.length === 0) return conn.connection.status === 'connected';
  if (nodeId && conn.devicesById[nodeId]) {
    return conn.devicesById[nodeId].status === 'connected';
  }
  return conn.devices.some((d) => isDeviceConnected(d));
}

function isSessionArchivingOnNode(sessionId: string, nodeId?: string): boolean {
  const state = useArchiveStore.getState();
  if (state.archivingSessionIds?.[sessionId]) return true;
  if (nodeId && state.byNode[nodeId]?.archivingSessionIds?.[sessionId]) return true;
  return false;
}

function isArchiveConnectionStillValid(
  targetNodeId: string | undefined,
  startNode: string | null,
  startEndpoint: string | null,
): boolean {
  const conn = useConnectionStore.getState();
  if (conn.devices.length > 0) {
    return isMultiNodeConnected(targetNodeId);
  }
  if (conn.connection.status !== 'connected') return false;
  if (conn.activeNodeId !== startNode) return false;
  if (!conn.activeNodeId && conn.connection.endpointAddress !== startEndpoint) return false;
  return true;
}

function resolveCurrentRouteSession(): {
  readonly routeNodeId: string | null;
  readonly routeSessionId: string | null;
} {
  if (typeof window === 'undefined') {
    return { routeNodeId: null, routeSessionId: null };
  }
  const routeSource = window.location.hash || window.location.pathname || '';
  const routeMatch = /\/nodes\/([^/]+)\/sessions\/([^/?#]+)/.exec(routeSource);
  return {
    routeNodeId: routeMatch ? decodeURIComponent(routeMatch[1]) : null,
    routeSessionId: routeMatch ? decodeURIComponent(routeMatch[2]) : null,
  };
}
function resolveRestoreMountLabel(session: Session): string {
  const wtMount = session.mountedRepos.find((m) => m.isWorktree);
  return wtMount?.mountAlias || session.title || tArchive('untitled');
}

function archiveGuard(session: Session) {
  const state = useSessionStore.getState();
  const family = [session, ...(state.subSessionsByParentId[session.sessionId] ?? [])];
  const queue = state.view.remoteQueue;
  if (
    family.some(
      ({ sessionId }) =>
        sessionQueue(sessionId).snapshot().length ||
        (state.activeSessionId === sessionId && (queue?.steering.length || queue?.followUp.length)),
    )
  ) {
    return 'queued';
  }
  if (
    family.some(
      (item) =>
        item.turnStatus === 'TURN_STATUS_RUNNING' ||
        isSubSessionActive(item) ||
        state.pendingApprovalBySession[item.sessionId] > 0 ||
        (item.sessionId === state.activeSessionId &&
          (state.activeTurn?.status === 'running' || state.view.pendingApprovals.length)),
    )
  ) {
    return 'confirm';
  }
  return 'idle';
}

const toast = (text: string, level?: 'info' | 'success' | 'warning' | 'error') =>
  level ? useUiStore.getState().pushToast(text, level) : useUiStore.getState().pushToast(text);
const fail = (error: unknown) => useUiStore.getState().pushToast(presentError(error).message, 'error');

function resolveOutcomeToastSummary(
  decision: ArchiveConfirmDecision,
  response?: Awaited<ReturnType<ReturnType<typeof useArchiveStore.getState>['archive']>>,
): {
  readonly description?: string;
  readonly level: 'info' | 'warning';
  readonly snapshotRemoved?: boolean;
  readonly worktreeReclaimed?: boolean;
} {
  const outcome = resolveArchiveOutcomeToast({
    request: decision.request,
    response,
    selectedActions: decision.selectedActions,
    hasWorktrees: decision.hasWorktrees,
    snapshotRetentionDays: decision.snapshotRetentionDays,
  });

  switch (outcome.kind) {
    case 'removed':
      return {
        description: tArchive('box.archivedRemovedToast', { days: decision.snapshotRetentionDays }),
        level: 'info',
        snapshotRemoved: true,
        worktreeReclaimed: true,
      };
    case 'removed_forever':
      return {
        description: tArchive('box.archivedRemovedForeverToast'),
        level: 'info',
        snapshotRemoved: false,
        worktreeReclaimed: true,
      };
    case 'kept':
      return { description: tArchive('box.archivedKeptToast'), level: 'info' };
    case 'forced':
      return { description: tArchive('box.archivedForcedToast'), level: 'info' };
    case 'remove_busy':
      return { description: tArchive('box.archivedRemoveBusyToast'), level: 'warning' };
    default:
      return { level: 'info' };
  }
}

interface ArchiveModalState {
  readonly open: boolean;
  readonly batch: boolean;
  readonly sessions: readonly Session[];
  readonly loading: boolean;
  readonly submitting: boolean;
  readonly legacyMode: boolean;
  readonly previewItems: readonly ArchiveSessionPreviewItem__Output[];
  readonly snapshotRetentionDays: number;
  readonly driftError: string | null;
  readonly submitError: string | null;
}

const INITIAL_MODAL_STATE: ArchiveModalState = {
  open: false,
  batch: false,
  sessions: [],
  loading: false,
  submitting: false,
  legacyMode: false,
  previewItems: [],
  snapshotRetentionDays: 30,
  driftError: null,
  submitError: null,
};

// ==============================
// 导出工作台归档 Provider 组件
// ==============================

/** 工作台持有四阶段归档确认、恢复向导与快捷撤销栏；切换设备时取消未决弹窗，禁止向新设备续发旧操作。 */
export function ArchiveProvider({ children }: React.PropsWithChildren) {
  const { t } = useAppTranslation('chat');
  const navigate = useNavigate();
  const node = useConnectionStore((s) => s.activeNodeId);
  const endpoint = useConnectionStore((s) => (s.activeNodeId ? null : s.connection.endpointAddress));
  const status = useConnectionStore((s) => s.connection.status);
  const supported = useArchiveStore((s) => s.supported);
  const shortcut = useUiStore((s) => s.customKeybindings['archive-session']);

  const [question, setQuestion] = React.useState<Question | null>(null);
  const [selectedChoice, setSelectedChoice] = React.useState<string>('');
  const [modal, setModal] = React.useState<ArchiveModalState>(INITIAL_MODAL_STATE);

  const resolveQuestionRef = React.useRef<((answer?: string) => void) | null>(null);
  const resolveModalRef = React.useRef<(() => void) | null>(null);
  const modalGenRef = React.useRef(0);
  const mountedRef = React.useRef(true);
  const modalStateRef = React.useRef<ArchiveModalState>(modal);
  modalStateRef.current = modal;
  const actionsRef = React.useRef<Actions | null>(null);
  const undoToastIdsRef = React.useRef<
    Map<string, { readonly toastId: string; readonly nodeId?: string }>
  >(new Map());

  const pruneStaleUndoToastRefs = React.useCallback(() => {
    if (undoToastIdsRef.current.size === 0) return;
    const liveIds = new Set(useUiStore.getState().toasts.map((item) => item.id));
    for (const [sid, entry] of [...undoToastIdsRef.current.entries()]) {
      if (!liveIds.has(entry.toastId)) {
        undoToastIdsRef.current.delete(sid);
      }
    }
  }, []);

  const dismissArchiveUndoToasts = React.useCallback(
    (filter?: string | { readonly disconnectedOnly: ReadonlySet<string> }) => {
      pruneStaleUndoToastRefs();
      const ui = useUiStore.getState();
      if (typeof filter === 'string') {
        const existing = undoToastIdsRef.current.get(filter);
        if (existing) {
          undoToastIdsRef.current.delete(filter);
          ui.dismissToast(existing.toastId);
        }
        return;
      }
      if (undoToastIdsRef.current.size === 0) return;
      if (filter && 'disconnectedOnly' in filter) {
        for (const [sid, entry] of [...undoToastIdsRef.current.entries()]) {
          if (!entry.nodeId || !filter.disconnectedOnly.has(entry.nodeId)) {
            undoToastIdsRef.current.delete(sid);
            ui.dismissToast(entry.toastId);
          }
        }
        return;
      }
      for (const entry of undoToastIdsRef.current.values()) {
        ui.dismissToast(entry.toastId);
      }
      undoToastIdsRef.current.clear();
    },
    [pruneStaleUndoToastRefs],
  );

  const pushArchiveUndoToast = React.useCallback(
    (
      target: Session,
      options?: {
        readonly description?: string;
        readonly level?: 'info' | 'warning';
        readonly nodeId?: string;
        readonly snapshotRemoved?: boolean;
        readonly worktreeReclaimed?: boolean;
      },
    ) => {
      dismissArchiveUndoToasts(target.sessionId);
      const resolvedNodeId = options?.nodeId ?? resolveSessionArchiveNodeId(target.sessionId);
      const toastId = useUiStore.getState().pushToast({
        level: options?.level ?? 'info',
        message: tArchive('archivedToastTitle', {
          title: target.title || tArchive('untitled'),
        }),
        ...(options?.description ? { description: options.description } : {}),
        durationMs: 8000,
        action: {
          label: tArchive('undo'),
          onClick: () => {
            // 优先从最新归档库读取已归档权威快照（含 hasArchiveSnapshot / archiveWorktreeState），避免旧闭包丢失 1:1 快照恢复入口（P0-2）
            const archiveState = useArchiveStore.getState();
            const freshArchived =
              (resolvedNodeId
                ? archiveState.byNode[resolvedNodeId]?.items.find(
                    (item) => item.sessionId === target.sessionId,
                  )
                : undefined) ??
              archiveState.items.find((item) => item.sessionId === target.sessionId);
            const restoreTarget: Session =
              freshArchived ??
              (options?.worktreeReclaimed
                ? {
                    ...target,
                    archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_RECLAIMED',
                    hasArchiveSnapshot: Boolean(options.snapshotRemoved),
                  }
                : target);
            void actionsRef.current?.restore(restoreTarget);
          },
        },
      });
      if (toastId) {
        undoToastIdsRef.current.set(target.sessionId, { toastId, nodeId: resolvedNodeId });
      }
    },
    [dismissArchiveUndoToasts],
  );

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      dismissArchiveUndoToasts();
    };
  }, [dismissArchiveUndoToasts]);

  const answer = React.useCallback((value?: string) => {
    resolveQuestionRef.current?.(value);
    resolveQuestionRef.current = null;
    setQuestion(null);
    setSelectedChoice('');
  }, []);

  const ask = React.useCallback(
    (prompt: Question) =>
      new Promise<string | undefined>((done) => {
        setQuestion(prompt);
        setSelectedChoice(prompt.choices[0]?.[0] ?? '');
        resolveQuestionRef.current = done;
      }),
    [],
  );

  const closeArchiveModal = React.useCallback(() => {
    modalGenRef.current += 1;
    setModal(INITIAL_MODAL_STATE);
    resolveModalRef.current?.();
    resolveModalRef.current = null;
  }, []);

  const exitActiveSession = React.useCallback(
    (sessionId: string) => {
      const sessionState = useSessionStore.getState();
      const { routeNodeId, routeSessionId } = resolveCurrentRouteSession();
      if (sessionState.activeSessionId !== sessionId && routeSessionId !== sessionId) return;
      if (sessionState.activeSessionId === sessionId) {
        sessionState.openNewSessionDraft();
      }
      const conn = useConnectionStore.getState();
      const targetNodeId =
        conn.devices.length > 0
          ? conn.viewScope === 'all'
            ? 'all'
            : conn.viewScope || conn.activeNodeId || routeNodeId
          : node ?? conn.activeNodeId ?? routeNodeId;
      if (targetNodeId) {
        void navigate({
          to: '/nodes/$nodeId',
          params: { nodeId: targetNodeId },
          replace: true,
        });
      }
    },
    [navigate, node],
  );

  const loadModalPreview = React.useCallback(
    async (
      targetSessions: readonly Session[],
      gen: number,
      opts?: { readonly preserveDriftBanner?: boolean },
    ) => {
      const archiveStore = useArchiveStore.getState();
      const firstNodeId = targetSessions[0]
        ? resolveSessionArchiveNodeId(targetSessions[0].sessionId)
        : undefined;
      const bucket = firstNodeId ? archiveStore.byNode[firstNodeId] : undefined;
      const previewSupported = bucket ? bucket.previewSupported : archiveStore.previewSupported;
      const retentionDays = bucket ? bucket.snapshotRetentionDays : archiveStore.snapshotRetentionDays;
      if (!previewSupported) {
        if (modalGenRef.current !== gen) return;
        setModal((prev) => ({
          ...prev,
          loading: false,
          legacyMode: true,
          previewItems: targetSessions.map(buildLegacyPreviewItem),
          snapshotRetentionDays: retentionDays,
          ...(opts?.preserveDriftBanner ? {} : { driftError: null }),
        }));
        return;
      }

      try {
        const byNodeGroups = new Map<string, Session[]>();
        for (const sess of targetSessions) {
          const nid = resolveSessionArchiveNodeId(sess.sessionId) ?? '';
          const group = byNodeGroups.get(nid) ?? [];
          group.push(sess);
          byNodeGroups.set(nid, group);
        }
        const responses = await Promise.all(
          Array.from(byNodeGroups.entries()).map(([nid, group]) =>
            archiveStore.preview(
              group.map((s) => s.sessionId),
              nid || undefined,
            ),
          ),
        );
        if (modalGenRef.current !== gen) return;
        const mergedItems = responses.flatMap((resp) => resp.items);
        const items =
          mergedItems.length > 0 ? mergedItems : targetSessions.map(buildLegacyPreviewItem);
        const respRetention = responses[0]?.snapshotRetentionDays ?? retentionDays;
        setModal((prev) => ({
          ...prev,
          loading: false,
          legacyMode: false,
          previewItems: items,
          snapshotRetentionDays: respRetention,
          submitError: null,
          ...(opts?.preserveDriftBanner ? {} : { driftError: null }),
        }));
      } catch (error) {
        if (modalGenRef.current !== gen) return;
        if (isUnimplementedPreviewError(error)) {
          setModal((prev) => ({
            ...prev,
            loading: false,
            legacyMode: true,
            previewItems: targetSessions.map(buildLegacyPreviewItem),
            snapshotRetentionDays: useArchiveStore.getState().snapshotRetentionDays,
            submitError: null,
          }));
          return;
        }
        setModal((prev) => ({
          ...prev,
          loading: false,
          previewItems:
            prev.previewItems.length > 0
              ? prev.previewItems
              : targetSessions.map(buildLegacyPreviewItem),
          submitError: presentError(error).message,
        }));
      }
    },
    [],
  );

  const openArchiveModal = React.useCallback(
    (inputSessions: Session[], batch: boolean) =>
      new Promise<void>((done) => {
        if (!useArchiveStore.getState().supported || inputSessions.length === 0) {
          done();
          return;
        }

        // 若已有前序确认弹窗未关闭，先安全结束其等待态避免悬挂 Promise。
        if (resolveModalRef.current) {
          resolveModalRef.current();
          resolveModalRef.current = null;
        }

        const latestById = new Map(
          useSessionStore.getState().sessions.map((item) => [item.sessionId, item]),
        );
        const deduped: Session[] = [];
        const seen = new Set<string>();
        for (const raw of inputSessions) {
          if (!raw.sessionId || seen.has(raw.sessionId)) continue;
          const targetNodeId = resolveSessionArchiveNodeId(raw.sessionId);
          if (isSessionArchivingOnNode(raw.sessionId, targetNodeId)) continue;
          seen.add(raw.sessionId);
          deduped.push(latestById.get(raw.sessionId) ?? raw);
        }
        if (deduped.length === 0) {
          done();
          return;
        }

        const gen = ++modalGenRef.current;
        resolveModalRef.current = done;
        setModal({
          open: true,
          batch,
          sessions: deduped,
          loading: true,
          submitting: false,
          legacyMode: false,
          previewItems: [],
          snapshotRetentionDays: useArchiveStore.getState().snapshotRetentionDays,
          driftError: null,
          submitError: null,
        });

        void loadModalPreview(deduped, gen);
      }),
    [loadModalPreview],
  );

  const handleRefreshModalPreview = React.useCallback(() => {
    const currentModal = modalStateRef.current;
    if (!currentModal.open || currentModal.submitting || currentModal.sessions.length === 0) return;
    const gen = ++modalGenRef.current;
    setModal((prev) => ({ ...prev, loading: true, submitError: null }));
    void loadModalPreview(currentModal.sessions, gen);
  }, [loadModalPreview]);

  const handleConfirmArchiveModal = React.useCallback(
    (decision: ArchiveConfirmDecision) => {
      const currentModal = modalStateRef.current;
      if (!currentModal.open || currentModal.submitting) return;

      const archiveStore = useArchiveStore.getState();
      const startNode = node;
      const startEndpoint = endpoint;

      if (!currentModal.batch) {
        const target = currentModal.sessions[0];
        if (!target || !decision.request) {
          closeArchiveModal();
          return;
        }
        const targetNodeId = resolveSessionArchiveNodeId(target.sessionId);
        if (isSessionArchivingOnNode(target.sessionId, targetNodeId)) {
          closeArchiveModal();
          return;
        }

        // 先同步发起后台归档（进入第一个 await 前即置入 archivingSessionIds），随后立即关窗并退回欢迎页，零阻塞等待。
        const singleRequest = {
          ...decision.request,
          ...(decision.mountTempCloneActions && !decision.request.mountTempCloneActions
            ? { mountTempCloneActions: { ...decision.mountTempCloneActions } }
            : {}),
          ...(decision.confirmDiscardTempClone && !decision.request.confirmDiscardTempClone
            ? { confirmDiscardTempClone: true }
            : {}),
        };
        let archivePromise: ReturnType<typeof archiveStore.archive>;
        try {
          archivePromise = decision.legacyMode
            ? archiveStore.archive(target.sessionId, Boolean(singleRequest.force), targetNodeId)
            : archiveStore.archive(singleRequest, undefined, targetNodeId);
        } catch (syncError) {
          archivePromise = Promise.reject(syncError);
        }

        closeArchiveModal();
        exitActiveSession(target.sessionId);

        void archivePromise
          .then((response) => {
            if (!mountedRef.current || !isArchiveConnectionStillValid(targetNodeId, startNode, startEndpoint)) {
              return;
            }
            for (const queuedSession of decision.clearLocalQueues) {
              clearLocalSessionQueues(queuedSession);
            }
            const summary = resolveOutcomeToastSummary(decision, response);
            pushArchiveUndoToast(target, { ...summary, nodeId: targetNodeId });
          })
          .catch((error: unknown) => {
            if (!mountedRef.current || !isArchiveConnectionStillValid(targetNodeId, startNode, startEndpoint)) {
              return;
            }
            const message = presentError(error).message;
            // 后台提交期若遇 TOCTOU 状态漂移且当前无其他归档弹窗打开，自动重新唤起弹窗展示漂移横幅并刷新预检。
            if (isArchiveDriftError(error) && !modalStateRef.current.open) {
              const refreshGen = ++modalGenRef.current;
              setModal({
                open: true,
                batch: false,
                sessions: [target],
                loading: true,
                submitting: false,
                legacyMode: decision.legacyMode,
                previewItems: [],
                snapshotRetentionDays: decision.snapshotRetentionDays,
                driftError: message,
                submitError: null,
              });
              void loadModalPreview([target], refreshGen, {
                preserveDriftBanner: true,
              });
              return;
            }
            fail(error);
          });
        return;
      }

      // 批量归档执行：立即关闭弹窗并退出待归档活跃会话，后台并发推进每条归档计划。
      const plan = (decision.batchPlan ?? []).filter(
        (entry) =>
          !isSessionArchivingOnNode(
            entry.session.sessionId,
            resolveSessionArchiveNodeId(entry.session.sessionId),
          ),
      );
      if (plan.length === 0) {
        closeArchiveModal();
        return;
      }

      const pinnedCount = decision.batchPinnedCount ?? 0;
      const skippedCount = decision.batchSkippedRiskyCount ?? 0;
      let success = 0;
      let failed = 0;

      const tasks = plan.map((entry) => {
        const entryNodeId = resolveSessionArchiveNodeId(entry.session.sessionId);
        let entryPromise: ReturnType<typeof archiveStore.archive>;
        try {
          entryPromise = decision.legacyMode
            ? archiveStore.archive(
                entry.session.sessionId,
                Boolean(entry.request.force),
                entryNodeId,
              )
            : archiveStore.archive(entry.request, undefined, entryNodeId);
        } catch (syncError) {
          entryPromise = Promise.reject(syncError);
        }
        return entryPromise
          .then(() => {
            if (entry.clearLocalQueue) {
              clearLocalSessionQueues(entry.session);
            }
            success += 1;
          })
          .catch(() => {
            failed += 1;
          });
      });

      closeArchiveModal();
      for (const entry of plan) {
        exitActiveSession(entry.session.sessionId);
      }

      void Promise.all(tasks).then(() => {
        if (!mountedRef.current || !isArchiveConnectionStillValid(undefined, startNode, startEndpoint)) {
          return;
        }
        toast(
          tArchive('modal.batch.resultToast', {
            success,
            pinned: pinnedCount,
            skipped: skippedCount,
            failed,
          }),
        );
      });
    },
    [closeArchiveModal, endpoint, exitActiveSession, loadModalPreview, node, pushArchiveUndoToast],
  );

  const connectedDeviceIdsKey = useConnectionStore((s) =>
    s.devices
      .filter((d) => isDeviceConnected(d))
      .map((d) => d.deviceId)
      .sort()
      .join(','),
  );

  React.useEffect(() => {
    const conn = useConnectionStore.getState();
    if (conn.devices.length > 0) {
      const connected = conn.devices.filter((d) => isDeviceConnected(d));
      if (connected.length > 0) {
        void Promise.allSettled(
          connected.map((dev) => useArchiveStore.getState().load(dev.deviceId)),
        );
      }
    } else {
      void useArchiveStore.getState().load().catch(fail);
    }
    return () => {
      answer();
      closeArchiveModal();
      const latestConn = useConnectionStore.getState();
      if (latestConn.devices.length > 0) {
        const stillConnected = new Set(
          latestConn.devices.filter((d) => isDeviceConnected(d)).map((d) => d.deviceId),
        );
        dismissArchiveUndoToasts({ disconnectedOnly: stillConnected });
      } else {
        dismissArchiveUndoToasts();
      }
    };
  }, [node, endpoint, status, connectedDeviceIdsKey, answer, closeArchiveModal, dismissArchiveUndoToasts]);

  const handleUndoStateBridge = React.useCallback<React.Dispatch<React.SetStateAction<Session | null>>>(
    (nextOrUpdater) => {
      if (typeof nextOrUpdater === 'function') {
        for (const sessionId of [...undoToastIdsRef.current.keys()]) {
          const nextValue = nextOrUpdater({ sessionId } as Session);
          if (nextValue === null) {
            dismissArchiveUndoToasts(sessionId);
          }
        }
        return;
      }
      if (nextOrUpdater === null) {
        dismissArchiveUndoToasts();
      } else {
        pushArchiveUndoToast(nextOrUpdater);
      }
    },
    [dismissArchiveUndoToasts, pushArchiveUndoToast],
  );

  const actions = React.useMemo(
    () =>
      createArchiveActions(node, ask, handleUndoStateBridge, exitActiveSession, openArchiveModal),
    [ask, exitActiveSession, handleUndoStateBridge, openArchiveModal, node, endpoint, status],
  );
  actionsRef.current = actions;

  React.useEffect(() => {
    if (!supported) return;
    return registerKeybindings([
      {
        id: 'workbench.archiveSession',
        combo: shortcut || 'mod+shift+a',
        description: t('archive.shortcutDesc'),
        allowInInput: true,
        handler: () => {
          const state = useSessionStore.getState();
          const session = state.sessions.find((s) => s.sessionId === state.activeSessionId);
          if (
            session &&
            !session.parentSessionId &&
            !Number(session.archivedUnixMs) &&
            !document.querySelector('[role="dialog"], [role="menu"]')
          ) {
            void actions.archive([session]);
          }
        },
      },
    ]);
  }, [actions, shortcut, supported, t]);

  const handlePromoteTempClone = React.useCallback(
    async (_mountId: string) => {
      const target = modalStateRef.current.sessions[0];
      closeArchiveModal();
      if (target && useSessionStore.getState().activeSessionId !== target.sessionId) {
        const targetNodeId = resolveSessionArchiveNodeId(target.sessionId);
        try {
          await (targetNodeId
            ? useSessionStore.getState().selectSession(target.sessionId, targetNodeId)
            : useSessionStore.getState().selectSession(target.sessionId));
        } catch {
          return;
        }
      }
      useProjectStore.getState().requestOpenMountPopover();
    },
    [closeArchiveModal],
  );

  return (
    <Context.Provider value={actions}>
      {children}

      <ArchiveConfirmModal
        open={modal.open}
        batch={modal.batch}
        sessions={modal.sessions}
        loading={modal.loading}
        submitting={modal.submitting}
        legacyMode={modal.legacyMode}
        previewItems={modal.previewItems}
        snapshotRetentionDays={modal.snapshotRetentionDays}
        driftError={modal.driftError}
        submitError={modal.submitError}
        onRefreshPreview={handleRefreshModalPreview}
        onCancel={closeArchiveModal}
        onConfirm={handleConfirmArchiveModal}
        onPromoteTempClone={handlePromoteTempClone}
      />

      <Dialog
        open={!!question}
        onOpenChange={(open) => {
          if (!open) answer();
        }}
      >
        <DialogContent
          data-slot="archive-question-dialog"
          className="max-w-lg bg-popover select-none"
        >
          <DialogHeader className="pr-7">
            <DialogTitle>{question?.title}</DialogTitle>
            <DialogDescription>{question?.detail}</DialogDescription>
          </DialogHeader>

          {question?.confirmLabel ? (
            <RadioGroup
              value={selectedChoice}
              onValueChange={(next) => setSelectedChoice(String(next))}
              className="flex flex-col gap-2"
            >
              {question.choices.map(([value, title, description]) => {
                const isSelected = selectedChoice === value;
                return (
                  <label
                    key={value}
                    data-slot={`archive-restore-choice-${value}`}
                    className={cn(
                      'flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 tx-fast',
                      isSelected
                        ? 'border-emphasis bg-emphasis/10'
                        : 'border-border bg-card hover:bg-accent/50',
                    )}
                  >
                    <Radio.Root
                      value={value}
                      className={cn(
                        'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border tx-fast focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                        isSelected
                          ? 'border-emphasis text-emphasis'
                          : 'border-input text-transparent',
                      )}
                    >
                      <Radio.Indicator className="size-2 rounded-full bg-current" />
                    </Radio.Root>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-medium text-foreground">{title}</span>
                      {description ? (
                        <span className="mt-0.5 block text-[12px] leading-relaxed text-muted-foreground">
                          {description}
                        </span>
                      ) : null}
                    </span>
                  </label>
                );
              })}
            </RadioGroup>
          ) : (
            <div className="flex flex-col gap-2">
              {question?.choices.map(([value, text]) => (
                <Button key={value} variant="outline" onClick={() => answer(value)}>
                  {text}
                </Button>
              ))}
            </div>
          )}

          <DialogFooter className="flex-row items-center justify-between gap-2 sm:justify-between">
            {question?.hint ? (
              <span className="text-[11.5px] text-muted-foreground">{question.hint}</span>
            ) : (
              <span />
            )}
            <div className="flex shrink-0 items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => answer()}>
                {t('archive.cancel')}
              </Button>
              {question?.confirmLabel ? (
                <Button
                  variant="default"
                  size="sm"
                  disabled={!selectedChoice}
                  onClick={() => answer(selectedChoice)}
                  data-slot="archive-restore-confirm-btn"
                >
                  <RotateCcw className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>{question.confirmLabel}</span>
                </Button>
              ) : null}
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Context.Provider>
  );
}

// ==============================
// 导出可测试归档动作工厂
// ==============================

/**
 * 每个设备按会话粒度防重入，并串行化确认弹窗；不同会话归档可并发推进，
 * 且仅在归档 RPC 成功确认后才退出当前活跃会话（BUG 0115 / BUG 0162）。
 *
 * @remarks
 * 当宿主注入 `openArchiveModal`（{@link ArchiveProvider} 默认行为）时，所有手动归档统一拉起
 * 四阶段风险确认弹窗；未注入时保留轻量直调兼容路径以兼容既有底层回退单测。
 */
export function createArchiveActions(
  node: string | null,
  ask: (prompt: Question) => Promise<string | undefined>,
  setUndo: React.Dispatch<React.SetStateAction<Session | null>>,
  onExitActiveSession?: (sessionId: string) => void,
  openArchiveModal?: (sessions: Session[], batch: boolean) => Promise<void>,
): Actions {
  const inFlightSessions = new Set<string>();
  let promptChain: Promise<unknown> = Promise.resolve();
  const current = (targetNodeId?: string) => {
    const conn = useConnectionStore.getState();
    if (conn.devices.length > 0) {
      return isMultiNodeConnected(targetNodeId) && isArchiveSupportedOnNode(targetNodeId);
    }
    return conn.activeNodeId === node && useArchiveStore.getState().supported;
  };

  // 确认对话框全局串行，防止同时弹多个对话框覆盖 resolve 回调；无弹窗的归档 RPC 不受阻塞。
  const askSerial = (prompt: Question): Promise<string | undefined> => {
    const next = promptChain.then(() => (current() ? ask(prompt) : undefined));
    promptChain = next.catch(() => undefined);
    return next;
  };

  const runSessionTask = async (
    sessionId: string,
    task: () => Promise<boolean>,
  ): Promise<boolean> => {
    if (!current() || inFlightSessions.has(sessionId)) return false;
    inFlightSessions.add(sessionId);
    try {
      return (await task()) && current();
    } catch (error) {
      if (current()) fail(error);
      return false;
    } finally {
      inFlightSessions.delete(sessionId);
    }
  };

  const promptTwoModeRestore = (session: Session, beforeSend: boolean | undefined, isExpired: boolean) =>
    askSerial({
      title: beforeSend ? tArchive('restoreBeforeSendTitle') : tArchive('box.restoreWizardTitle'),
      detail: tArchive('box.restoreWizardSubtitle', {
        mount: resolveRestoreMountLabel(session),
      }),
      choices: getTwoModeRecoveryChoices(isExpired, 'main'),
      confirmLabel: tArchive('box.restoreConfirmButton'),
      hint: tArchive('box.restoreWizardHint'),
    });

  const promptThreeModeRestore = (session: Session, beforeSend: boolean | undefined) =>
    askSerial({
      title: beforeSend ? tArchive('restoreBeforeSendTitle') : tArchive('box.restoreWizardTitle'),
      detail: beforeSend
        ? tArchive('restoreMissingDetail')
        : tArchive('box.restoreWizardSubtitle', {
            mount: resolveRestoreMountLabel(session),
          }),
      choices: getThreeModeRecoveryChoices(),
      confirmLabel: tArchive('box.restoreConfirmButton'),
      hint: tArchive('box.restoreWizardHint'),
    });

  const archiveOneLegacy = async (
    original: Session,
    batch: boolean,
  ): Promise<'ok' | 'skipped' | 'failed' | 'aborted'> => {
      const id = original.sessionId;
      const targetNodeId = resolveSessionArchiveNodeId(id);
      if (!current(targetNodeId)) return 'aborted';
      if (
        inFlightSessions.has(id) ||
        useArchiveStore.getState().archivingSessionIds?.[id] ||
        (targetNodeId && useArchiveStore.getState().byNode[targetNodeId]?.archivingSessionIds?.[id])
      ) {
        return batch ? 'skipped' : 'aborted';
      }
      const session = useSessionStore.getState().sessions.find((s) => s.sessionId === id) ?? original;
      const guard = archiveGuard(session);
      if (batch && guard !== 'idle') return 'skipped';
      if (guard === 'queued') {
        toast(tArchive('handleQueueFirst'));
        return 'aborted';
      }

      inFlightSessions.add(id);
      try {
        const confirm = () =>
          askSerial({
            title: tArchive('confirmAbortTitle'),
            detail: tArchive('confirmAbortDetail', {
              title: session.title || tArchive('untitled'),
            }),
            choices: [['force', tArchive('confirmAbortChoice')]],
          });
        const force = guard === 'confirm';
        if (force && (!(await confirm()) || !current(targetNodeId))) return 'aborted';

        const callArchive = (sessionId: string, forceFlag: boolean) =>
          targetNodeId
            ? useArchiveStore.getState().archive(sessionId, forceFlag, targetNodeId)
            : useArchiveStore.getState().archive(sessionId, forceFlag);

        try {
          await callArchive(id, force);
        } catch (error) {
          const reason = extractStructuredErrorReason(error);
          const needsBusyConfirm =
            reason === 'SESSION_BUSY_CONFIRM_REQUIRED' ||
            (!reason && /running|pending approval|正在运行|待审批/i.test(String(error)));
          if (!needsBusyConfirm || force) {
            if (!batch && current(targetNodeId)) fail(error);
            return 'failed';
          }
          if (batch) return 'skipped';
          if (!current(targetNodeId) || !(await confirm()) || !current(targetNodeId)) return 'aborted';
          try {
            await callArchive(id, true);
          } catch (retryError) {
            if (current(targetNodeId)) fail(retryError);
            return 'failed';
          }
        }
        onExitActiveSession?.(id);
        if (!batch && current(targetNodeId)) setUndo(session);
        return 'ok';
      } finally {
      inFlightSessions.delete(id);
    }
  };

  return {
    async archive(sessions, batch = false) {
      if (!current() || sessions.length === 0) return;
      if (openArchiveModal) {
        await openArchiveModal(sessions, batch);
        return;
      }

      if (!batch) {
        for (const original of sessions) {
          if (!current()) return;
          await archiveOneLegacy(original, false);
        }
        return;
      }

      let success = 0;
      let pinned = 0;
      let skipped = 0;
      let failed = 0;
      const candidates: Session[] = [];
      for (const original of sessions) {
        const id = original.sessionId;
        const targetNodeId = resolveSessionArchiveNodeId(id);
        const session =
          useSessionStore.getState().sessions.find((s) => s.sessionId === id) ?? original;
        if (
          session.pinned ||
          isSessionPinned(useUiStore.getState().pinnedSessionIds, targetNodeId, id)
        ) {
          pinned += 1;
          continue;
        }
        candidates.push(session);
      }
      const results = await Promise.all(candidates.map((session) => archiveOneLegacy(session, true)));
      for (const res of results) {
        if (res === 'ok') success += 1;
        else if (res === 'skipped') skipped += 1;
        else if (res === 'failed') failed += 1;
      }
      if (current()) toast(tArchive('batchSummary', { success, pinned, skipped, failed }));
    },

    restore: (session, beforeSend, options) =>
      runSessionTask(session.sessionId, async () => {
        const id = session.sessionId;
        const targetNodeId = resolveSessionArchiveNodeId(id);
        if (!current(targetNodeId) || (beforeSend && useSessionStore.getState().activeSessionId !== id)) {
          return false;
        }
        const store = useArchiveStore.getState();
        const hasStructuredOptions = Boolean(
          options && (options.recloneTempClones !== undefined || options.targetBranch?.trim()),
        );
        const callUnarchive = (sessionId: string, mode: string) => {
          if (hasStructuredOptions) {
            return store.unarchive(sessionId, {
              recoveryMode: mode,
              ...(options?.targetBranch?.trim()
                ? { targetBranch: options.targetBranch.trim() }
                : {}),
              ...(options?.recloneTempClones !== undefined
                ? { recloneTempClones: options.recloneTempClones }
                : {}),
              ...(targetNodeId ? { targetNodeId } : {}),
            });
          }
          return targetNodeId
            ? store.unarchive(sessionId, mode, targetNodeId)
            : store.unarchive(sessionId, mode);
        };
        const worktreeState = session.archiveWorktreeState;

        let usedRecoveryWizard = false;

        if (isTwoModeRestoreState(worktreeState)) {
          usedRecoveryWizard = true;
          const isExpired = worktreeState === 'ARCHIVE_WORKTREE_STATE_SNAPSHOT_EXPIRED';
          const mode = await promptTwoModeRestore(session, beforeSend, isExpired);
          if (
            !mode ||
            !current(targetNodeId) ||
            (beforeSend && useSessionStore.getState().activeSessionId !== id)
          ) {
            return false;
          }
          await callUnarchive(id, mode);
        } else if (isThreeModeRestoreState(worktreeState)) {
          usedRecoveryWizard = true;
          const mode = await promptThreeModeRestore(session, beforeSend);
          if (
            !mode ||
            !current(targetNodeId) ||
            (beforeSend && useSessionStore.getState().activeSessionId !== id)
          ) {
            return false;
          }
          try {
            await callUnarchive(id, mode);
          } catch (error) {
            // 若在用户犹豫期间 30 天快照恰好过期，无缝降级为二模恢复向导。
            if (extractStructuredErrorReason(error) !== 'ARCHIVE_SNAPSHOT_EXPIRED') {
              throw error;
            }
            const fallbackMode = await promptTwoModeRestore(session, beforeSend, true);
            if (
              !fallbackMode ||
              !current(targetNodeId) ||
              (beforeSend && useSessionStore.getState().activeSessionId !== id)
            ) {
              return false;
            }
            await callUnarchive(id, fallbackMode);
          }
        } else {
          // 无受管工作树（UNSPECIFIED）或目录仍在磁盘（PRESENT）：零弹窗直接原位恢复。
          let missing = false;
          try {
            await callUnarchive(id, 'ARCHIVE_RECOVERY_MODE_KEEP_EXISTING');
          } catch (error) {
            const reason = extractStructuredErrorReason(error);
            const isMissingWorktree =
              reason === 'WORKTREE_MISSING' ||
              (!reason && /worktree|工作树|工作目录/i.test(String(error)));
            if (!isMissingWorktree) throw error;
            missing = true;
          }
          if (missing && current(targetNodeId)) {
            usedRecoveryWizard = true;
            const mode = session.hasArchiveSnapshot
              ? await promptThreeModeRestore(session, beforeSend)
              : await promptTwoModeRestore(session, beforeSend, false);
            if (
              !mode ||
              !current(targetNodeId) ||
              (beforeSend && useSessionStore.getState().activeSessionId !== id)
            ) {
              return false;
            }
            await callUnarchive(id, mode);
          }
        }

        if (!current(targetNodeId)) return false;
        setUndo((prev) => (prev?.sessionId === id ? null : prev));
        store.setViewing(false);
        const sessionsState = useSessionStore.getState();
        if (sessionsState.activeSessionId === id) {
          if (targetNodeId) {
            await sessionsState.selectSession(id, targetNodeId);
          } else {
            await sessionsState.selectSession(id);
          }
        }
        if (
          !usedRecoveryWizard &&
          worktreeState === 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED' &&
          session.mountedRepos.length > 0
        ) {
          toast(
            tArchive('box.restoredMainOnlyToast', {
              title: session.title || tArchive('untitled'),
            }),
            'success',
          );
        } else {
          toast(tArchive('restoredToast'), 'success');
        }
        return true;
      }),

    async reclaim(session) {
      const targetNodeId = resolveSessionArchiveNodeId(session.sessionId);
      await runSessionTask(session.sessionId, async () => {
        const ok = await askSerial({
          title: tArchive('reclaimTitle'),
          detail: tArchive('reclaimDetail'),
          choices: [['release', tArchive('reclaimAction')]],
        });
        if (!ok || !current(targetNodeId)) return false;
        if (targetNodeId) {
          await useArchiveStore.getState().reclaim(session.sessionId, targetNodeId);
        } else {
          await useArchiveStore.getState().reclaim(session.sessionId);
        }
        return true;
      });
    },
  };
}
