/**
 * `[Main]` 注册 `ArtifactService` 全部主进程 IPC 处理器、本地 CAS 缓存查询与沙箱安全统计通道（`design/0071`）。
 */

import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type {
  AbortArtifactBlobUploadInputDto,
  ArtifactSecurityStatsDto,
  BuildArtifactPreviewUrlInputDto,
  CreateArtifactInputDto,
  CreateCommentThreadInputDto,
  DeleteArtifactInputDto,
  DeleteCommentThreadInputDto,
  DeleteUnsentCommentInputDto,
  EraseArtifactInputDto,
  GetArtifactDiffInputDto,
  GetArtifactInputDto,
  GetArtifactTypeGuidanceInputDto,
  GetArtifactVersionInputDto,
  ListArtifactTypesInputDto,
  ListArtifactVersionsInputDto,
  ListArtifactsInputDto,
  ListCommentThreadsInputDto,
  MarkArtifactSeenInputDto,
  MarkCommentsSentInputDto,
  PullArtifactBlobInputDto,
  PurgeExpiredArtifactsInputDto,
  RenameArtifactInputDto,
  ReplyCommentThreadInputDto,
  RestoreArtifactVersionInputDto,
  RestoreDeletedArtifactInputDto,
  SetCommentThreadResolvedInputDto,
  UpdateArtifactInputDto,
  UploadArtifactBlobChunkInputDto,
  UploadArtifactBlobInputDto,
  WatchArtifactEventsInputDto,
} from '../../shared/types/artifact';
import type { MainNetworkGuard } from '../app/network-guard';
import type { ConnectionManager } from '../connection-manager';
import type { ArtifactDiskCache } from '../protocol/artifact-cache';
import {
  buildVerdorArtifactUrl,
  type ArtifactProtocolController,
} from '../protocol/artifact-protocol';

export interface RegisterArtifactIpcDeps {
  readonly cache?: ArtifactDiskCache;
  readonly protocolController?: ArtifactProtocolController;
  readonly networkGuard?: MainNetworkGuard;
}

/**
 * `[Main]` 注册产物子系统全部 `ipcMain.handle` 通道并返回已注册通道列表。
 */
export function registerArtifactIpc(
  manager: ConnectionManager,
  deps: RegisterArtifactIpcDeps = {},
): string[] {
  const bridge = manager.getBridge();
  const svc = bridge.artifactService;

  ipcMain.handle(IPC_INVOKE.artifactList, (_evt, req?: ListArtifactsInputDto) =>
    svc.listArtifacts(req),
  );
  ipcMain.handle(IPC_INVOKE.artifactGet, (_evt, req: GetArtifactInputDto) =>
    svc.getArtifact(req),
  );
  ipcMain.handle(IPC_INVOKE.artifactListVersions, (_evt, req: ListArtifactVersionsInputDto) =>
    svc.listArtifactVersions(req),
  );
  ipcMain.handle(IPC_INVOKE.artifactGetVersion, (_evt, req: GetArtifactVersionInputDto) =>
    svc.getArtifactVersion(req),
  );
  ipcMain.handle(IPC_INVOKE.artifactGetDiff, (_evt, req: GetArtifactDiffInputDto) =>
    svc.getArtifactDiff(req),
  );

  ipcMain.handle(IPC_INVOKE.artifactUploadBlobChunk, (_evt, req: UploadArtifactBlobChunkInputDto) =>
    svc.uploadArtifactBlobChunk(req),
  );
  ipcMain.handle(IPC_INVOKE.artifactUploadBlob, (_evt, req: UploadArtifactBlobInputDto) =>
    svc.uploadArtifactBlob(req),
  );
  ipcMain.handle(IPC_INVOKE.artifactAbortBlobUpload, (_evt, req: AbortArtifactBlobUploadInputDto) =>
    svc.abortArtifactBlobUpload(req),
  );
  ipcMain.handle(IPC_INVOKE.artifactPullBlob, (_evt, req: PullArtifactBlobInputDto) =>
    svc.pullArtifactBlob(req, deps.cache),
  );

  ipcMain.handle(IPC_INVOKE.artifactCreate, (_evt, req: CreateArtifactInputDto) =>
    svc.createArtifact(req),
  );
  ipcMain.handle(IPC_INVOKE.artifactUpdate, (_evt, req: UpdateArtifactInputDto) =>
    svc.updateArtifact(req),
  );
  ipcMain.handle(IPC_INVOKE.artifactRestoreVersion, (_evt, req: RestoreArtifactVersionInputDto) =>
    svc.restoreArtifactVersion(req),
  );
  ipcMain.handle(IPC_INVOKE.artifactRename, (_evt, req: RenameArtifactInputDto) =>
    svc.renameArtifact(req),
  );
  ipcMain.handle(IPC_INVOKE.artifactDelete, (_evt, req: DeleteArtifactInputDto) =>
    svc.deleteArtifact(req),
  );
  ipcMain.handle(IPC_INVOKE.artifactRestoreDeleted, (_evt, req: RestoreDeletedArtifactInputDto) =>
    svc.restoreDeletedArtifact(req),
  );
  ipcMain.handle(IPC_INVOKE.artifactErase, (_evt, req: EraseArtifactInputDto) =>
    svc.eraseArtifact(req),
  );
  ipcMain.handle(IPC_INVOKE.artifactPurgeExpired, (_evt, req?: PurgeExpiredArtifactsInputDto) =>
    svc.purgeExpiredArtifacts(req),
  );

  ipcMain.handle(IPC_INVOKE.artifactMarkSeen, (_evt, req: MarkArtifactSeenInputDto) =>
    svc.markArtifactSeen(req),
  );
  ipcMain.handle(IPC_INVOKE.artifactWatch, (_evt, req?: WatchArtifactEventsInputDto) => {
    bridge.streams.startWatchArtifactEvents(req ?? {});
    return { watching: true };
  });
  ipcMain.handle(IPC_INVOKE.artifactUnwatch, () => {
    bridge.streams.stopWatchArtifactEvents();
  });

  ipcMain.handle(IPC_INVOKE.artifactListCommentThreads, (_evt, req?: ListCommentThreadsInputDto) =>
    svc.listCommentThreads(req),
  );
  ipcMain.handle(IPC_INVOKE.artifactCreateCommentThread, (_evt, req: CreateCommentThreadInputDto) =>
    svc.createCommentThread(req),
  );
  ipcMain.handle(IPC_INVOKE.artifactReplyCommentThread, (_evt, req: ReplyCommentThreadInputDto) =>
    svc.replyCommentThread(req),
  );
  ipcMain.handle(
    IPC_INVOKE.artifactSetCommentThreadResolved,
    (_evt, req: SetCommentThreadResolvedInputDto) => svc.setCommentThreadResolved(req),
  );
  ipcMain.handle(IPC_INVOKE.artifactDeleteCommentThread, (_evt, req: DeleteCommentThreadInputDto) =>
    svc.deleteCommentThread(req),
  );
  ipcMain.handle(IPC_INVOKE.artifactDeleteUnsentComment, (_evt, req: DeleteUnsentCommentInputDto) =>
    svc.deleteUnsentComment(req),
  );
  ipcMain.handle(IPC_INVOKE.artifactMarkCommentsSent, (_evt, req: MarkCommentsSentInputDto) =>
    svc.markCommentsSent(req),
  );

  ipcMain.handle(IPC_INVOKE.artifactListTypes, (_evt, req?: ListArtifactTypesInputDto) =>
    svc.listArtifactTypes(req),
  );
  ipcMain.handle(
    IPC_INVOKE.artifactGetTypeGuidance,
    (_evt, req: GetArtifactTypeGuidanceInputDto) => svc.getArtifactTypeGuidance(req),
  );

  ipcMain.handle(IPC_INVOKE.artifactBuildPreviewUrl, (_evt, req: BuildArtifactPreviewUrlInputDto) => {
    if (deps.protocolController) {
      return deps.protocolController.bindPreviewUrl({
        artifactId: req.artifactId,
        version: req.version,
        assetPath: req.assetPath,
        daemonId: req.daemonId,
      });
    }
    return buildVerdorArtifactUrl({
      artifactId: req.artifactId,
      version: req.version,
      assetPath: req.assetPath,
      daemonId: req.daemonId ?? manager.getState().handshake?.daemonId ?? '',
    });
  });

  ipcMain.handle(IPC_INVOKE.artifactGetSecurityStats, (): ArtifactSecurityStatsDto => {
    const blocked = deps.networkGuard?.getBlockedStats() ?? {
      offlineOnly: Boolean(manager.getStore().loadPreferences().artifactWebOfflineOnly),
      totalBlockedCount: 0,
      blockedByOrigin: {},
    };
    const cacheStats = deps.cache?.getStats() ?? {
      entryCount: 0,
      totalBytes: 0,
      maxBytes: 0,
      cacheDir: '',
    };
    return {
      offlineOnly: blocked.offlineOnly,
      totalBlockedCount: blocked.totalBlockedCount,
      blockedByOrigin: blocked.blockedByOrigin,
      cacheEntryCount: cacheStats.entryCount,
      cacheTotalBytes: cacheStats.totalBytes,
      cacheMaxBytes: cacheStats.maxBytes,
    };
  });

  ipcMain.handle(IPC_INVOKE.artifactClearCache, () => {
    if (!deps.cache) {
      return { clearedEntries: 0, reclaimedBytes: 0 };
    }
    return deps.cache.clear();
  });

  return [
    IPC_INVOKE.artifactList,
    IPC_INVOKE.artifactGet,
    IPC_INVOKE.artifactListVersions,
    IPC_INVOKE.artifactGetVersion,
    IPC_INVOKE.artifactGetDiff,
    IPC_INVOKE.artifactUploadBlobChunk,
    IPC_INVOKE.artifactUploadBlob,
    IPC_INVOKE.artifactAbortBlobUpload,
    IPC_INVOKE.artifactPullBlob,
    IPC_INVOKE.artifactCreate,
    IPC_INVOKE.artifactUpdate,
    IPC_INVOKE.artifactRestoreVersion,
    IPC_INVOKE.artifactRename,
    IPC_INVOKE.artifactDelete,
    IPC_INVOKE.artifactRestoreDeleted,
    IPC_INVOKE.artifactErase,
    IPC_INVOKE.artifactPurgeExpired,
    IPC_INVOKE.artifactMarkSeen,
    IPC_INVOKE.artifactWatch,
    IPC_INVOKE.artifactUnwatch,
    IPC_INVOKE.artifactListCommentThreads,
    IPC_INVOKE.artifactCreateCommentThread,
    IPC_INVOKE.artifactReplyCommentThread,
    IPC_INVOKE.artifactSetCommentThreadResolved,
    IPC_INVOKE.artifactDeleteCommentThread,
    IPC_INVOKE.artifactDeleteUnsentComment,
    IPC_INVOKE.artifactMarkCommentsSent,
    IPC_INVOKE.artifactListTypes,
    IPC_INVOKE.artifactGetTypeGuidance,
    IPC_INVOKE.artifactBuildPreviewUrl,
    IPC_INVOKE.artifactGetSecurityStats,
    IPC_INVOKE.artifactClearCache,
  ];
}
