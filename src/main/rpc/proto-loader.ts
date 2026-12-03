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

// ==============================
// 导出类型定义
// ==============================

/**
 * `[Main]` 动态加载后的 `zephyr.core.v1` 全量 gRPC 包定义类型。
 *
 * @remarks
 * 将 7 个核心领域 Proto 定义生成的服务构造器合并到同一命名空间下，供 {@link ./client-pool#GrpcClientPool | GrpcClientPool}
 * 在拨号完成后统一实例化各服务 Client Stub。
 */
export interface ZephyrCoreGrpcPackage {
  /** 顶层 `zephyr` 命名空间。 */
  zephyr: {
    /** 核心服务协议集合命名空间。 */
    core: {
      /** `zephyr.core.v1` 主版本服务构造器交叉类型。 */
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

// ==============================
// 私有运行时 Proto 文件清单
// ==============================

// 在基础核心 Proto 列表之外显式兜底加载 plugin.proto，确保与历史构建产物兼容。
const RUNTIME_PROTO_FILES: readonly string[] = [
  ...ZEPHYR_CORE_PROTO_FILES,
  ...((ZEPHYR_CORE_PROTO_FILES as readonly string[]).includes('zephyr/core/v1/plugin.proto')
    ? []
    : ['zephyr/core/v1/plugin.proto']),
];

// ==============================
// 导出加载函数
// ==============================

/**
 * `[Main]` 从指定根目录同步动态加载所有冻结的 `zephyr.core.v1` gRPC 服务定义。
 *
 * @remarks
 * 加载选项复用共享常量 {@link PROTO_LOADER_OPTIONS}（`longs: String`、`enums: String`、
 * `defaults: true`、`oneofs: true`），与 `pnpm run proto:gen` 生成的静态类型契约保持一致。
 *
 * @param protoRootDir - 包含 `zephyr/core/v1/*.proto` 的 Proto 根目录绝对路径
 * @returns 可用于实例化 gRPC Client Stub 的强类型 {@link ZephyrCoreGrpcPackage} 对象
 * @throws Error 当目录不存在或任一 `.proto` 文件加载、解析失败时由 `@grpc/proto-loader` 同步抛出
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
