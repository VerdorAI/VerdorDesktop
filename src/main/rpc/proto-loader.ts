import path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';

import {
  PROTO_LOADER_OPTIONS,
  ZEPHYR_CORE_PROTO_FILES,
} from '../../shared/proto-loader';
import type { ProtoGrpcType as BackgroundProtoGrpcType } from '../../shared/gen/background';
import type { ProtoGrpcType as ConfigProtoGrpcType } from '../../shared/gen/config';
import type { ProtoGrpcType as NodeProtoGrpcType } from '../../shared/gen/node';
import type { ProtoGrpcType as NoticeProtoGrpcType } from '../../shared/gen/notice';
import type { ProtoGrpcType as PluginProtoGrpcType } from '../../shared/gen/plugin';
import type { ProtoGrpcType as SessionProtoGrpcType } from '../../shared/gen/session';
import type { ProtoGrpcType as WorkspaceProtoGrpcType } from '../../shared/gen/workspace';

export interface ZephyrCoreGrpcPackage {
  zephyr: {
    core: {
      v1: NodeProtoGrpcType['zephyr']['core']['v1'] &
        NoticeProtoGrpcType['zephyr']['core']['v1'] &
        SessionProtoGrpcType['zephyr']['core']['v1'] &
        BackgroundProtoGrpcType['zephyr']['core']['v1'] &
        WorkspaceProtoGrpcType['zephyr']['core']['v1'] &
        ConfigProtoGrpcType['zephyr']['core']['v1'] &
        PluginProtoGrpcType['zephyr']['core']['v1'];
    };
  };
}

const RUNTIME_PROTO_FILES: readonly string[] = [
  ...ZEPHYR_CORE_PROTO_FILES,
  ...((ZEPHYR_CORE_PROTO_FILES as readonly string[]).includes('zephyr/core/v1/plugin.proto')
    ? []
    : ['zephyr/core/v1/plugin.proto']),
];

/**
 * Loads all frozen `zephyr.core.v1` gRPC service definitions from `protoRootDir`.
 */
export function loadZephyrCorePackage(protoRootDir: string): ZephyrCoreGrpcPackage {
  const fullPaths = RUNTIME_PROTO_FILES.map((rel) => path.join(protoRootDir, rel));
  const loaderOptions: protoLoader.Options = {
    ...PROTO_LOADER_OPTIONS,
    includeDirs: [protoRootDir],
  };
  const packageDefinition = protoLoader.loadSync(fullPaths, loaderOptions);
  return grpc.loadPackageDefinition(packageDefinition) as unknown as ZephyrCoreGrpcPackage;
}
