/**
 * `[Preload]` 挂载至 `window.verdor.artifact` 的产物子系统白名单桥接（`design/0071`）。
 *
 * @remarks
 * 严格受 `IPC_INVOKE` 与 `IPC_EVENTS` 白名单通道约束，绝不暴露裸 `ipcRenderer` 或 `IpcRendererEvent`。
 */

import type { DesktopArtifactBridge } from '../../shared/contracts/apis/artifact';
import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import {
  defaultPreloadInvoke,
  subscribeIpcEvent,
  type PreloadInvokeFn,
} from './connection.api';

/**
 * `[Preload]` 构造产物子系统白名单桥接实例（支持按节点注入受控 `invoke`）。
 */
export function createArtifactApi(
  invoke: PreloadInvokeFn = defaultPreloadInvoke,
): DesktopArtifactBridge {
  return {
    listArtifacts: (req) => invoke(IPC_INVOKE.artifactList, req),
    getArtifact: (req) => invoke(IPC_INVOKE.artifactGet, req),
    listArtifactVersions: (req) => invoke(IPC_INVOKE.artifactListVersions, req),
    getArtifactVersion: (req) => invoke(IPC_INVOKE.artifactGetVersion, req),
    getArtifactDiff: (req) => invoke(IPC_INVOKE.artifactGetDiff, req),

    uploadArtifactBlobChunk: (req) => invoke(IPC_INVOKE.artifactUploadBlobChunk, req),
    uploadArtifactBlob: (req) => invoke(IPC_INVOKE.artifactUploadBlob, req),
    abortArtifactBlobUpload: (req) => invoke(IPC_INVOKE.artifactAbortBlobUpload, req),
    pullArtifactBlob: (req) => invoke(IPC_INVOKE.artifactPullBlob, req),

    createArtifact: (req) => invoke(IPC_INVOKE.artifactCreate, req),
    updateArtifact: (req) => invoke(IPC_INVOKE.artifactUpdate, req),
    restoreArtifactVersion: (req) => invoke(IPC_INVOKE.artifactRestoreVersion, req),
    renameArtifact: (req) => invoke(IPC_INVOKE.artifactRename, req),
    deleteArtifact: (req) => invoke(IPC_INVOKE.artifactDelete, req),
    restoreDeletedArtifact: (req) => invoke(IPC_INVOKE.artifactRestoreDeleted, req),
    eraseArtifact: (req) => invoke(IPC_INVOKE.artifactErase, req),
    purgeExpiredArtifacts: (req) => invoke(IPC_INVOKE.artifactPurgeExpired, req),

    markArtifactSeen: (req) => invoke(IPC_INVOKE.artifactMarkSeen, req),
    watchArtifactEvents: (req) => invoke(IPC_INVOKE.artifactWatch, req),
    unwatchArtifactEvents: () => invoke(IPC_INVOKE.artifactUnwatch),

    listCommentThreads: (req) => invoke(IPC_INVOKE.artifactListCommentThreads, req),
    createCommentThread: (req) => invoke(IPC_INVOKE.artifactCreateCommentThread, req),
    replyCommentThread: (req) => invoke(IPC_INVOKE.artifactReplyCommentThread, req),
    setCommentThreadResolved: (req) => invoke(IPC_INVOKE.artifactSetCommentThreadResolved, req),
    deleteCommentThread: (req) => invoke(IPC_INVOKE.artifactDeleteCommentThread, req),
    deleteUnsentComment: (req) => invoke(IPC_INVOKE.artifactDeleteUnsentComment, req),
    markCommentsSent: (req) => invoke(IPC_INVOKE.artifactMarkCommentsSent, req),

    listArtifactTypes: (req) => invoke(IPC_INVOKE.artifactListTypes, req),
    getArtifactTypeGuidance: (req) => invoke(IPC_INVOKE.artifactGetTypeGuidance, req),

    buildPreviewUrl: (req) => invoke(IPC_INVOKE.artifactBuildPreviewUrl, req),
    getSecurityStats: () => defaultPreloadInvoke(IPC_INVOKE.artifactGetSecurityStats),
    clearCache: () => defaultPreloadInvoke(IPC_INVOKE.artifactClearCache),

    onArtifactEvent: (cb) => subscribeIpcEvent(IPC_EVENTS.artifactEvent, cb),
    onArtifactNetworkBlocked: (cb) => subscribeIpcEvent(IPC_EVENTS.artifactNetworkBlocked, cb),
  };
}

/** `[Preload]` 挂载至 `window.verdor.artifact` 的默认产物白名单桥接实例（`design/0071`）。 */
export const artifactApi: DesktopArtifactBridge = createArtifactApi();
