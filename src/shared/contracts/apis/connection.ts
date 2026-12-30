/**
 * `[Shared]` 连接管理、本地非敏感偏好/节点档案与 Harness 探测桌面接口契约。
 *
 * @remarks
 * 本模块仅包含 TypeScript 接口定义，运行于 `[Shared]` 共享层。
 */

import type { IPC_INVOKE } from '../channels';
import type {
  CheckHarnessCatalogUpdatesInput,
  CheckHarnessCatalogUpdatesResponse__Output,
  ConnectionConfig,
  ConnectionState,
  DesktopPreferences,
  HarnessInfo__Output,
  InstallHarnessInput,
  InstallHarnessStreamEnvelope,
  LocalDaemonProbeResult,
  LogoutHarnessInput,
  LogoutHarnessResponse__Output,
  RemoteNodeProfile,
  RuntimeMonitorSnapshotDto,
  StartHarnessAuthInput,
  StartHarnessAuthStreamEnvelope,
  UninstallHarnessInput,
  UninstallHarnessResponse__Output,
  WarmupHarnessInput,
  WarmupHarnessResponse__Output,
} from '../../types/index';

// ==============================
// 连接管理、本地偏好与节点发现接口
// ==============================

/** 桌面宿主操作系统平台标识（由 Preload 同步暴露，用于精准渲染本地文件管理器名称）。 */
export type HostPlatform = 'darwin' | 'win32' | 'linux' | 'unknown';

/** 桌面运行态档位快照：打包生产态（`'production'`）或开发/测试硬隔离态（`'isolated'`）。 */
export type RuntimeProfile = 'production' | 'isolated';

/**
 * 守护进程连接控制、桌面本地非敏感配置存储与 Harness 发现接口。
 */
export interface ConnectionDesktopApi {
  /**
   * 获取当前守护进程连接状态快照。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.connectionGetState}。
   * @returns 当前连接状态、模式与已探测的 Harness 列表副本
   */
  getConnectionState(): Promise<ConnectionState>;

  /**
   * 探测本机持久化守护进程端点文件并尝试握手验活。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.connectionProbeLocal}；仅 Electron 原生桌面端支持，
   * 纯 Web 运行时会抛出 `UnsupportedInWebRuntimeError`。
   *
   * @returns 本机端点文件解析结果、二进制路径与握手存活状态
   */
  probeLocalDaemon(): Promise<LocalDaemonProbeResult>;

  /**
   * 依据连接配置建立与目标守护进程的连接并完成协议握手。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.connectionConnect}；建立新连接前会先清理既有连接与临时边车。
   *
   * @param config - 持久化、临时边车或远程节点连接配置
   * @returns 更新后的最新连接状态
   */
  connect(config: ConnectionConfig): Promise<ConnectionState>;

  /**
   * 断开当前守护进程连接并销毁活跃流订阅与临时边车进程。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.connectionDisconnect}。
   * @returns 重置为 `disconnected` 后的连接状态快照
   */
  disconnect(): Promise<ConnectionState>;

  /**
   * 列出已保存的远程节点地址档案（严格不含凭证与令牌）。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.profilesList}。
   * @returns 按最近更新顺序排列的远程节点档案列表
   */
  listProfiles(): Promise<RemoteNodeProfile[]>;

  /**
   * 新增或更新一条远程节点地址档案（主进程自动生成或刷新 `updatedUnixMs`）。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.profilesSave}；保存前会白名单清洗字段，
   * 严禁写入 Bearer Token、OAuth Token 或模型密钥。
   *
   * @param profile - 不含服务端时间戳的远程节点档案
   * @returns 持久化后的最新完整档案列表
   */
  saveProfile(profile: Omit<RemoteNodeProfile, 'updatedUnixMs'>): Promise<RemoteNodeProfile[]>;

  /**
   * 根据档案 ID 删除一条远程节点地址档案。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.profilesDelete}。
   * @param id - 目标档案唯一 ID
   * @returns 删除后剩余的远程节点档案列表
   */
  deleteProfile(id: string): Promise<RemoteNodeProfile[]>;

  /**
   * 读取桌面本地非敏感 UI 偏好设置。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.preferencesGet}；缺失字段按平台默认值补齐。
   * @returns 规范化后的桌面 UI 偏好对象
   */
  getPreferences(): Promise<DesktopPreferences>;

  /**
   * 按局部补丁更新桌面本地 UI 偏好并原子化写回存储。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.preferencesUpdate}；内部保留既有稳定 `clientId` 且对各数值执行安全钳位。
   *
   * @param patch - 需要修改的偏好字段子集
   * @returns 合并并校验后的完整偏好对象
   */
  updatePreferences(patch: Partial<DesktopPreferences>): Promise<DesktopPreferences>;

  /**
   * 打开系统原生目录选择对话框以选定工作区根目录。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.dialogSelectDirectory}；纯 Web 运行时不可用，
   * 用户取消选择时返回 `null`。
   *
   * @returns 选定的绝对目录路径；取消时返回 `null`
   */
  selectDirectory(): Promise<string | null>;

  /**
   * 打开系统原生单文件选择对话框以临时查看仓库之外的外部文件。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.dialogSelectFile}；纯 Web 运行时不可用，
   * 用户取消选择时返回 `null`。
   *
   * @returns 选定的绝对文件路径；取消时返回 `null`
   */
  selectFile?(): Promise<string | null>;

  /** Electron 宿主操作系统平台标识（纯静态 Web 运行时缺省）。 */
  readonly hostPlatform?: HostPlatform;

  /** Preload 静态只读运行态档位快照（`'production' | 'isolated'`，供同步错误展示边界读取）。 */
  readonly runtimeProfile?: RuntimeProfile;

  /**
   * 同步更新主进程语言（重建原生菜单、托盘并刷新 `GrpcClientPool` 出站 `x-verdor-locale` 元数据）。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.appSetLocale}。
   */
  setAppLocale?(locale: string): Promise<string>;

  /**
   * 读取操作系统当前语言标识（Electron `app.getLocale()` / 浏览器 `navigator.language`）。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.appGetSystemLocale}。
   */
  getSystemLocale?(): Promise<string>;

  /**
   * 使用操作系统默认关联应用打开指定本机物理文件（BUG 0172）。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.shellOpenPath}；仅 Electron 本机直连可用。
   */
  openPath?(targetPath: string): Promise<void>;

  /**
   * 在系统文件管理器（Finder / 文件资源管理器 / 文件管理器）中显示并定位指定本机物理路径（BUG 0172）。
   *
   * @remarks
   * 对应通道 {@link IPC_INVOKE.shellShowItemInFolder}；仅 Electron 本机直连可用。
   */
  showItemInFolder?(targetPath: string): Promise<void>;

  /**
   * 列出当前连接的守护进程节点可用 Agent Harness 列表。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.nodeListHarnesses}。
   * @param forceProbe - 是否强制守护进程重新探测本机 CLI/环境（默认 `false`）
   * @returns Harness 详情与能力矩阵列表
   */
  listHarnesses(forceProbe?: boolean): Promise<HarnessInfo__Output[]>;

  /**
   * 建会前对指定 Harness 执行无副作用预热探测，获取真实可用模型列表、Effort 与运行模式选项。
   *
   * @remarks 对应通道 {@link IPC_INVOKE.nodeWarmupHarness}；旧版守护进程未实现时安全降级为空列表。
   */
  warmupHarness?(req: WarmupHarnessInput): Promise<WarmupHarnessResponse__Output>;

  /** 发起托管安装/升级流并返回客户端 `requestId`；进度通过 `onHarnessInstallFrame` 推送。 */
  installHarnessStreamStart?(
    req: InstallHarnessInput,
    requestId?: string,
  ): Promise<{ requestId: string }>;

  /** 中止指定 `requestId` 对应的托管安装流。 */
  installHarnessStreamCancel?(requestId: string): Promise<void>;

  /** 订阅托管安装进度流事件帧。 */
  onHarnessInstallFrame?(cb: (envelope: InstallHarnessStreamEnvelope) => void): () => void;

  /** 卸载指定外部编码助手的托管版本。 */
  uninstallHarness?(req: UninstallHarnessInput): Promise<UninstallHarnessResponse__Output>;

  /** 检查精选目录最新版本及可升级状态。 */
  checkHarnessCatalogUpdates?(
    req?: CheckHarnessCatalogUpdatesInput,
  ): Promise<CheckHarnessCatalogUpdatesResponse__Output>;

  /** 发起外部编码助手流式认证并返回客户端 `requestId`；阶段事件通过 `onHarnessAuthFrame` 推送。 */
  startHarnessAuthStreamStart?(
    req: StartHarnessAuthInput,
    requestId?: string,
  ): Promise<{ requestId: string }>;

  /** 中止指定 `requestId` 对应的流式认证任务。 */
  startHarnessAuthStreamCancel?(requestId: string): Promise<void>;

  /** 订阅外部编码助手流式认证事件帧。 */
  onHarnessAuthFrame?(cb: (envelope: StartHarnessAuthStreamEnvelope) => void): () => void;

  /** 退出指定外部编码助手登录态。 */
  logoutHarness?(req: LogoutHarnessInput): Promise<LogoutHarnessResponse__Output>;

  /** 单实例唤出或聚焦原生任务管理器（Electron 打开同源独立 `panel` 窗，Web 打开同源浮动面板，`design/0101`）。 */
  openTaskManager?(nodeId?: string): Promise<void>;

  /** 读取目标守护节点的一次只读运行时观测快照（供任务管理器双运行时复用，`design/0101`）。 */
  getRuntimeMonitorSnapshot?(opts?: {
    readonly includeChildProcesses?: boolean;
  }): Promise<RuntimeMonitorSnapshotDto>;

  /** 订阅目标守护节点的只读运行时观测实时流（纯静态 Web 端直连 Connect-Web 流，`design/0101`）。 */
  watchRuntimeMonitor?(
    opts: { readonly intervalMs?: number; readonly includeChildProcesses?: boolean },
    onSnapshot: (snapshot: RuntimeMonitorSnapshotDto) => void,
    onError?: (err: unknown) => void,
  ): () => void;
}

/**
 * 外部编码助手托管安装、目录更新与流式认证桥接契约（在 {@link VerdorClient} 上必选提供）。
 */
export interface HarnessLifecycleBridge {
  installHarnessStreamStart(
    req: InstallHarnessInput,
    requestId?: string,
  ): Promise<{ requestId: string }>;
  installHarnessStreamCancel(requestId: string): Promise<void>;
  onHarnessInstallFrame(cb: (envelope: InstallHarnessStreamEnvelope) => void): () => void;
  uninstallHarness(req: UninstallHarnessInput): Promise<UninstallHarnessResponse__Output>;
  checkHarnessCatalogUpdates(
    req?: CheckHarnessCatalogUpdatesInput,
  ): Promise<CheckHarnessCatalogUpdatesResponse__Output>;
  startHarnessAuthStreamStart(
    req: StartHarnessAuthInput,
    requestId?: string,
  ): Promise<{ requestId: string }>;
  startHarnessAuthStreamCancel(requestId: string): Promise<void>;
  onHarnessAuthFrame(cb: (envelope: StartHarnessAuthStreamEnvelope) => void): () => void;
  logoutHarness(req: LogoutHarnessInput): Promise<LogoutHarnessResponse__Output>;
}
