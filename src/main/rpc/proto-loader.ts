/**
 * `[Main]` 运行时冻结 `verdor.core.v1` Proto 文件同步动态加载器（`design/0001`、`design/0093`）。
 *
 * @remarks
 * 复用 `src/shared/proto-loader.ts` 中的 {@link PROTO_LOADER_OPTIONS} 与文件清单，
 * 确保 `@grpc/proto-loader` 运行时 Stub 与 `pnpm run proto:gen` 生成类型零偏差。
 */

import path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';

import {
  PROTO_LOADER_OPTIONS,
  VERDOR_CORE_PROTO_FILES,
} from '../../shared/proto-loader';
import type { ProtoGrpcType as ArtifactProtoGrpcType } from '../../shared/gen/artifact';
import type { ProtoGrpcType as AutomationProtoGrpcType } from '../../shared/gen/automation';
import type { ProtoGrpcType as BackgroundProtoGrpcType } from '../../shared/gen/background';
import type { ProtoGrpcType as BrowserProtoGrpcType } from '../../shared/gen/browser';
import type { ProtoGrpcType as CallbackProtoGrpcType } from '../../shared/gen/callback';
import type { ProtoGrpcType as ComputerProtoGrpcType } from '../../shared/gen/computer';
import type { ProtoGrpcType as ConfigProtoGrpcType } from '../../shared/gen/config';
import type { ProtoGrpcType as NativeToolProtoGrpcType } from '../../shared/gen/native_tool';
import type { ProtoGrpcType as NodeProtoGrpcType } from '../../shared/gen/node';
import type { ProtoGrpcType as NoticeProtoGrpcType } from '../../shared/gen/notice';
import type { ProtoGrpcType as PluginProtoGrpcType } from '../../shared/gen/plugin';
import type { ProtoGrpcType as ProjectProtoGrpcType } from '../../shared/gen/project';
import type { ProtoGrpcType as SessionProtoGrpcType } from '../../shared/gen/session';
import type { ProtoGrpcType as UsageProtoGrpcType } from '../../shared/gen/usage';
import type { ProtoGrpcType as WorkspaceProtoGrpcType } from '../../shared/gen/workspace';

// ==============================
// 导出类型定义
// ==============================

/**
 * `[Main]` 动态加载后的 `verdor.core.v1` 全量 gRPC 包定义类型。
 *
 * @remarks
 * 将核心领域 Proto 定义生成的服务构造器合并到同一命名空间下，供 {@link ./client-pool#GrpcClientPool | GrpcClientPool}
 * 在拨号完成后统一实例化各服务 Client Stub。
 */
export interface VerdorCoreGrpcPackage {
  /** 顶层 `verdor` 命名空间。 */
  verdor: {
    /** 核心服务协议集合命名空间。 */
    core: {
      /** `verdor.core.v1` 主版本服务构造器交叉类型。 */
      v1: NodeProtoGrpcType['verdor']['core']['v1'] &
        NoticeProtoGrpcType['verdor']['core']['v1'] &
        CallbackProtoGrpcType['verdor']['core']['v1'] &
        SessionProtoGrpcType['verdor']['core']['v1'] &
        BackgroundProtoGrpcType['verdor']['core']['v1'] &
        WorkspaceProtoGrpcType['verdor']['core']['v1'] &
        ConfigProtoGrpcType['verdor']['core']['v1'] &
        PluginProtoGrpcType['verdor']['core']['v1'] &
        ProjectProtoGrpcType['verdor']['core']['v1'] &
        UsageProtoGrpcType['verdor']['core']['v1'] &
        BrowserProtoGrpcType['verdor']['core']['v1'] &
        ComputerProtoGrpcType['verdor']['core']['v1'] &
        AutomationProtoGrpcType['verdor']['core']['v1'] &
        ArtifactProtoGrpcType['verdor']['core']['v1'] &
        NativeToolProtoGrpcType['verdor']['core']['v1'];
    };
  };
}

// ==============================
// 私有运行时 Proto 文件清单
// ==============================

// 在基础核心 Proto 列表之外显式兜底加载 plugin.proto 与 usage.proto，确保与历史构建产物兼容。
const RUNTIME_PROTO_FILES: readonly string[] = [
  ...VERDOR_CORE_PROTO_FILES,
  ...((VERDOR_CORE_PROTO_FILES as readonly string[]).includes('verdor/core/v1/plugin.proto')
    ? []
    : ['verdor/core/v1/plugin.proto']),
  ...((VERDOR_CORE_PROTO_FILES as readonly string[]).includes('verdor/core/v1/usage.proto')
    ? []
    : ['verdor/core/v1/usage.proto']),
  ...((VERDOR_CORE_PROTO_FILES as readonly string[]).includes('verdor/core/v1/callback.proto')
    ? []
    : ['verdor/core/v1/callback.proto']),
  ...((VERDOR_CORE_PROTO_FILES as readonly string[]).includes('verdor/core/v1/browser.proto')
    ? []
    : ['verdor/core/v1/browser.proto']),
  ...((VERDOR_CORE_PROTO_FILES as readonly string[]).includes('verdor/core/v1/computer.proto')
    ? []
    : ['verdor/core/v1/computer.proto']),
  ...((VERDOR_CORE_PROTO_FILES as readonly string[]).includes('verdor/core/v1/automation.proto')
    ? []
    : ['verdor/core/v1/automation.proto']),
  ...((VERDOR_CORE_PROTO_FILES as readonly string[]).includes('verdor/core/v1/artifact.proto')
    ? []
    : ['verdor/core/v1/artifact.proto']),
  ...((VERDOR_CORE_PROTO_FILES as readonly string[]).includes('verdor/core/v1/native_tool.proto')
    ? []
    : ['verdor/core/v1/native_tool.proto']),
];

// ==============================
// 导出加载函数
// ==============================

/**
 * `[Main]` 从指定根目录同步动态加载所有冻结的 `verdor.core.v1` gRPC 服务定义。
 *
 * @remarks
 * 加载选项复用共享常量 {@link PROTO_LOADER_OPTIONS}（`longs: String`、`enums: String`、
 * `defaults: true`、`oneofs: true`），与 `pnpm run proto:gen` 生成的静态类型契约保持一致。
 *
 * @param protoRootDir - 包含 `verdor/core/v1/*.proto` 的 Proto 根目录绝对路径
 * @returns 可用于实例化 gRPC Client Stub 的强类型 {@link VerdorCoreGrpcPackage} 对象
 * @throws Error 当目录不存在、任一 `.proto` 文件加载解析失败或未暴露 `verdor.core.v1` 命名空间时同步抛出
 */
export function loadVerdorCorePackage(protoRootDir: string): VerdorCoreGrpcPackage {
  const fullPaths = RUNTIME_PROTO_FILES.map((rel) => path.join(protoRootDir, rel));
  const loaderOptions: protoLoader.Options = {
    ...PROTO_LOADER_OPTIONS,
    includeDirs: [protoRootDir],
  };
  const packageDefinition = protoLoader.loadSync(fullPaths, loaderOptions);
  const pkg = grpc.loadPackageDefinition(packageDefinition) as unknown as VerdorCoreGrpcPackage;
  if (!pkg.verdor?.core?.v1) {
    throw new Error('Loaded gRPC package does not expose verdor.core.v1');
  }
  return pkg;
}
