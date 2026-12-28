/**
 * `[Main]` 注册 `ArtifactService` 全部主进程 IPC 处理器、本地 CAS 缓存查询与沙箱安全统计通道（`design/0071`、`design/0085`）。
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
import {
  extractScopedIpcArgs,
  resolveDaemonIdForNode,
  resolveScopedBridge,
} from './node-scope';

/** `[Main]` 注册产物 IPC 处理器时注入的本地缓存、特权协议与网络守卫可选依赖。 */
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
  const handleScoped = <R>(
    channel: string,
    fn: (
      bridge: ReturnType<ConnectionManager['getBridge']>,
      args: unknown[],
      nodeId?: string,
    ) => R,
  ) => {
    ipcMain.handle(channel, (_evt, ...rawArgs: unknown[]) => {
      const { nodeId, args } = extractScopedIpcArgs(rawArgs);
      return fn(resolveScopedBridge(manager, nodeId), args, nodeId);
    });
  };

  handleScoped(IPC_INVOKE.artifactList, (bridge, [req]) =>
    bridge.artifactService.listArtifacts(req as ListArtifactsInputDto | undefined),
  );
  handleScoped(IPC_INVOKE.artifactGet, (bridge, [req]) =>
    bridge.artifactService.getArtifact(req as GetArtifactInputDto),
  );
  handleScoped(IPC_INVOKE.artifactListVersions, (bridge, [req]) =>
    bridge.artifactService.listArtifactVersions(req as ListArtifactVersionsInputDto),
  );
  handleScoped(IPC_INVOKE.artifactGetVersion, (bridge, [req]) =>
    bridge.artifactService.getArtifactVersion(req as GetArtifactVersionInputDto),
  );
  handleScoped(IPC_INVOKE.artifactGetDiff, (bridge, [req]) =>
    bridge.artifactService.getArtifactDiff(req as GetArtifactDiffInputDto),
  );

  handleScoped(IPC_INVOKE.artifactUploadBlobChunk, (bridge, [req]) =>
    bridge.artifactService.uploadArtifactBlobChunk(req as UploadArtifactBlobChunkInputDto),
  );
  handleScoped(IPC_INVOKE.artifactUploadBlob, (bridge, [req]) =>
    bridge.artifactService.uploadArtifactBlob(req as UploadArtifactBlobInputDto),
  );
  handleScoped(IPC_INVOKE.artifactAbortBlobUpload, (bridge, [req]) =>
    bridge.artifactService.abortArtifactBlobUpload(req as AbortArtifactBlobUploadInputDto),
  );
  handleScoped(IPC_INVOKE.artifactPullBlob, (bridge, [req]) =>
    bridge.artifactService.pullArtifactBlob(req as PullArtifactBlobInputDto, deps.cache),
  );

  handleScoped(IPC_INVOKE.artifactCreate, (bridge, [req]) =>
    bridge.artifactService.createArtifact(req as CreateArtifactInputDto),
  );
  handleScoped(IPC_INVOKE.artifactUpdate, (bridge, [req]) =>
    bridge.artifactService.updateArtifact(req as UpdateArtifactInputDto),
  );
  handleScoped(IPC_INVOKE.artifactRestoreVersion, (bridge, [req]) =>
    bridge.artifactService.restoreArtifactVersion(req as RestoreArtifactVersionInputDto),
  );
  handleScoped(IPC_INVOKE.artifactRename, (bridge, [req]) =>
    bridge.artifactService.renameArtifact(req as RenameArtifactInputDto),
  );
  handleScoped(IPC_INVOKE.artifactDelete, (bridge, [req]) =>
    bridge.artifactService.deleteArtifact(req as DeleteArtifactInputDto),
  );
  handleScoped(IPC_INVOKE.artifactRestoreDeleted, (bridge, [req]) =>
    bridge.artifactService.restoreDeletedArtifact(req as RestoreDeletedArtifactInputDto),
  );
  handleScoped(IPC_INVOKE.artifactErase, (bridge, [req]) =>
    bridge.artifactService.eraseArtifact(req as EraseArtifactInputDto),
  );
  handleScoped(IPC_INVOKE.artifactPurgeExpired, (bridge, [req]) =>
    bridge.artifactService.purgeExpiredArtifacts(req as PurgeExpiredArtifactsInputDto | undefined),
  );

  handleScoped(IPC_INVOKE.artifactMarkSeen, (bridge, [req]) =>
    bridge.artifactService.markArtifactSeen(req as MarkArtifactSeenInputDto),
  );
  handleScoped(IPC_INVOKE.artifactWatch, (bridge, [req], nodeId) => {
    bridge.streams.startWatchArtifactEvents(
      (req as WatchArtifactEventsInputDto | undefined) ?? {},
      nodeId,
    );
    return { watching: true };
  });
  handleScoped(IPC_INVOKE.artifactUnwatch, (bridge, _args, nodeId) => {
    bridge.streams.stopWatchArtifactEvents(nodeId);
  });

  handleScoped(IPC_INVOKE.artifactListCommentThreads, (bridge, [req]) =>
    bridge.artifactService.listCommentThreads(req as ListCommentThreadsInputDto | undefined),
  );
  handleScoped(IPC_INVOKE.artifactCreateCommentThread, (bridge, [req]) =>
    bridge.artifactService.createCommentThread(req as CreateCommentThreadInputDto),
  );
  handleScoped(IPC_INVOKE.artifactReplyCommentThread, (bridge, [req]) =>
    bridge.artifactService.replyCommentThread(req as ReplyCommentThreadInputDto),
  );
  handleScoped(IPC_INVOKE.artifactSetCommentThreadResolved, (bridge, [req]) =>
    bridge.artifactService.setCommentThreadResolved(req as SetCommentThreadResolvedInputDto),
  );
  handleScoped(IPC_INVOKE.artifactDeleteCommentThread, (bridge, [req]) =>
    bridge.artifactService.deleteCommentThread(req as DeleteCommentThreadInputDto),
  );
  handleScoped(IPC_INVOKE.artifactDeleteUnsentComment, (bridge, [req]) =>
    bridge.artifactService.deleteUnsentComment(req as DeleteUnsentCommentInputDto),
  );
  handleScoped(IPC_INVOKE.artifactMarkCommentsSent, (bridge, [req]) =>
    bridge.artifactService.markCommentsSent(req as MarkCommentsSentInputDto),
  );

  handleScoped(IPC_INVOKE.artifactListTypes, (bridge, [req]) =>
    bridge.artifactService.listArtifactTypes(req as ListArtifactTypesInputDto | undefined),
  );
  handleScoped(IPC_INVOKE.artifactGetTypeGuidance, (bridge, [req]) =>
    bridge.artifactService.getArtifactTypeGuidance(req as GetArtifactTypeGuidanceInputDto),
  );

  ipcMain.handle(IPC_INVOKE.artifactBuildPreviewUrl, (_evt, ...rawArgs: unknown[]) => {
    const { nodeId: scopedNodeId, args } = extractScopedIpcArgs(rawArgs);
    const req = args[0] as BuildArtifactPreviewUrlInputDto;
    const effectiveNodeId = req.nodeId?.trim() || scopedNodeId || undefined;
    const effectiveDaemonId =
      req.daemonId?.trim() || resolveDaemonIdForNode(manager, effectiveNodeId);
    if (deps.protocolController) {
      return deps.protocolController.bindPreviewUrl({
        artifactId: req.artifactId,
        version: req.version,
        assetPath: req.assetPath,
        nodeId: effectiveNodeId,
        daemonId: effectiveDaemonId,
      });
    }
    return buildVerdorArtifactUrl({
      artifactId: req.artifactId,
      version: req.version,
      assetPath: req.assetPath,
      daemonId: effectiveDaemonId,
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
