import path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';

import type { ProtoGrpcType as NodeProtoGrpcType } from './gen/node';
import type { ProtoGrpcType as NoticeProtoGrpcType } from './gen/notice';
import type { ProtoGrpcType as SessionProtoGrpcType } from './gen/session';
import type { ProtoGrpcType as BackgroundProtoGrpcType } from './gen/background';
import type { ProtoGrpcType as WorkspaceProtoGrpcType } from './gen/workspace';
import type { ProtoGrpcType as ConfigProtoGrpcType } from './gen/config';

export const ZEPHYR_PROTOCOL_VERSION = 1;

export const ZEPHYR_METADATA_KEYS = {
  authorization: 'authorization',
  clientKind: 'x-zephyr-client-kind',
  clientId: 'x-zephyr-client-id',
} as const;

export const ZEPHYR_CORE_PROTO_FILES = [
  'zephyr/core/v1/common.proto',
  'zephyr/core/v1/node.proto',
  'zephyr/core/v1/notice.proto',
  'zephyr/core/v1/session.proto',
  'zephyr/core/v1/background.proto',
  'zephyr/core/v1/workspace.proto',
  'zephyr/core/v1/config.proto',
] as const;

/**
 * Runtime loader options matching `pnpm run proto:gen` flags exactly.
 */
export const PROTO_LOADER_OPTIONS: protoLoader.Options = {
  keepCase: false,
  longs: String,
  enums: String,
  defaults: true,
  oneofs: true,
};

export interface ZephyrCoreGrpcPackage {
  zephyr: {
    core: {
      v1: NodeProtoGrpcType['zephyr']['core']['v1'] &
        NoticeProtoGrpcType['zephyr']['core']['v1'] &
        SessionProtoGrpcType['zephyr']['core']['v1'] &
        BackgroundProtoGrpcType['zephyr']['core']['v1'] &
        WorkspaceProtoGrpcType['zephyr']['core']['v1'] &
        ConfigProtoGrpcType['zephyr']['core']['v1'];
    };
  };
}

/**
 * Loads all frozen `zephyr.core.v1` gRPC service definitions from `protoRootDir`.
 */
export function loadZephyrCorePackage(protoRootDir: string): ZephyrCoreGrpcPackage {
  const fullPaths = ZEPHYR_CORE_PROTO_FILES.map((rel) => path.join(protoRootDir, rel));
  const packageDefinition = protoLoader.loadSync(fullPaths, {
    ...PROTO_LOADER_OPTIONS,
    includeDirs: [protoRootDir],
  });
  return grpc.loadPackageDefinition(packageDefinition) as unknown as ZephyrCoreGrpcPackage;
}

// Re-export primary gRPC Service Clients
export type { NodeServiceClient } from './gen/zephyr/core/v1/NodeService';
export type { NoticeServiceClient } from './gen/zephyr/core/v1/NoticeService';
export type { SessionServiceClient } from './gen/zephyr/core/v1/SessionService';
export type { BackgroundServiceClient } from './gen/zephyr/core/v1/BackgroundService';
export type { WorkspaceServiceClient } from './gen/zephyr/core/v1/WorkspaceService';
export type { ConfigServiceClient } from './gen/zephyr/core/v1/ConfigService';

// Re-export core domain wire types
export type { HarnessKind } from './gen/zephyr/core/v1/HarnessKind';
export type { HarnessCapabilities, HarnessCapabilities__Output } from './gen/zephyr/core/v1/HarnessCapabilities';
export type { HarnessInfo, HarnessInfo__Output } from './gen/zephyr/core/v1/HarnessInfo';
export type { WorktreeMode } from './gen/zephyr/core/v1/WorktreeMode';
export type { ApprovalDecisionKind } from './gen/zephyr/core/v1/ApprovalDecisionKind';
export type { CommandAckStatus } from './gen/zephyr/core/v1/CommandAckStatus';
export type { TurnStatus } from './gen/zephyr/core/v1/TurnStatus';
export type { TaskScope } from './gen/zephyr/core/v1/TaskScope';
export type { TaskStatus } from './gen/zephyr/core/v1/TaskStatus';
export type { InstructionSource } from './gen/zephyr/core/v1/InstructionSource';
export type { InstructionSnapshotMeta, InstructionSnapshotMeta__Output } from './gen/zephyr/core/v1/InstructionSnapshotMeta';
export type { UsageMetrics, UsageMetrics__Output } from './gen/zephyr/core/v1/UsageMetrics';

export type { HandshakeRequest, HandshakeRequest__Output } from './gen/zephyr/core/v1/HandshakeRequest';
export type { HandshakeResponse, HandshakeResponse__Output } from './gen/zephyr/core/v1/HandshakeResponse';
export type { NoticeFrame, NoticeFrame__Output } from './gen/zephyr/core/v1/NoticeFrame';
export type { SessionSummary, SessionSummary__Output } from './gen/zephyr/core/v1/SessionSummary';
export type { StoredMessage, StoredMessage__Output } from './gen/zephyr/core/v1/StoredMessage';
export type { ContentBlock, ContentBlock__Output } from './gen/zephyr/core/v1/ContentBlock';
export type { PendingApproval, PendingApproval__Output } from './gen/zephyr/core/v1/PendingApproval';
export type { SessionServerFrame, SessionServerFrame__Output } from './gen/zephyr/core/v1/SessionServerFrame';
export type { SendSessionCommandRequest, SendSessionCommandRequest__Output } from './gen/zephyr/core/v1/SendSessionCommandRequest';
export type { SendSessionCommandResponse, SendSessionCommandResponse__Output } from './gen/zephyr/core/v1/SendSessionCommandResponse';
export type { BackgroundTaskSummary, BackgroundTaskSummary__Output } from './gen/zephyr/core/v1/BackgroundTaskSummary';
export type { BackgroundServerFrame, BackgroundServerFrame__Output } from './gen/zephyr/core/v1/BackgroundServerFrame';
export type { ControlBackgroundRequest, ControlBackgroundRequest__Output } from './gen/zephyr/core/v1/ControlBackgroundRequest';
export type { GetConfigSummaryResponse, GetConfigSummaryResponse__Output } from './gen/zephyr/core/v1/GetConfigSummaryResponse';
export type { GetIdentityResponse, GetIdentityResponse__Output } from './gen/zephyr/core/v1/GetIdentityResponse';
export type { GetDiagnosticsResponse, GetDiagnosticsResponse__Output } from './gen/zephyr/core/v1/GetDiagnosticsResponse';
