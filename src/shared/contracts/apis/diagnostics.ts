/**
 * `[Shared]` 设置「关于与更新」诊断日志导出跨进程与双运行时契约（零 Node/Electron/DOM 依赖）。
 *
 * @remarks
 * 对应 `design/0077`：
 * - 渲染层仅提交时间范围、范围勾选、脱敏选项与内存中的近期渲染日志快照，不传递任何本机物理路径；
 * - 打开本机日志目录与在文件管理器定位最近导出的压缩包均由主进程白名单解析执行。
 */

// ==============================
// 导出时间范围、渲染日志项与导出结果契约
// ==============================

/** 诊断日志导出时间范围枚举。 */
export type DiagnosticTimeRange = '1h' | '24h' | 'all';

/** 渲染层有界日志环记录等级。 */
export type RendererLogLevel = 'info' | 'warn' | 'error';

/** 渲染层采集的一条已做基础脱敏的近期运行记录。 */
export interface RendererLogEntry {
  readonly timestampUnixMs: number;
  readonly level: RendererLogLevel;
  readonly scope: string;
  readonly message: string;
}

/** 发起诊断日志导出的入参选项。 */
export interface ExportDiagnosticLogsOptions {
  /** 日志时间范围（默认 `'24h'`）。 */
  readonly timeRange: DiagnosticTimeRange;
  /** 是否包含桌面/网页应用运行日志。 */
  readonly includeAppLogs: boolean;
  /** 是否包含已连服务或本机离线回退服务日志。 */
  readonly includeServiceLogs: boolean;
  /** 是否包含脱敏后的环境与连接自检摘要。 */
  readonly includeDiagnostics: boolean;
  /** 是否包含已连服务上近期插件运行日志。 */
  readonly includePluginLogs: boolean;
  /** 是否隐藏路径中的本机用户名（默认 `true`）。 */
  readonly maskHomeDir: boolean;
  /** 可选：来自渲染层有界内存环的近期记录快照。 */
  readonly rendererLogs?: readonly RendererLogEntry[];
  /** 可选：附加到 `diagnostics.json` 的渲染层非敏感偏好摘要（如主题、动效档位）。 */
  readonly uiPreferences?: Readonly<Record<string, unknown>>;
  /** 可选：多设备并行连接时显式指定需要打包采集的目标设备 ID 列表（缺省采集当前已连设备）。 */
  readonly targetNodeIds?: readonly string[];
}

/** 导出压缩包内单份文件的摘要指标。 */
export interface DiagnosticSourceSummary {
  readonly path: string;
  readonly bytes: number;
  readonly originalBytes: number;
  readonly truncated: boolean;
  readonly redactionCount: number;
}

/** 诊断日志导出执行结果。 */
export interface ExportDiagnosticLogsResult {
  /** `'exported'` 表示已保存/触发下载；`'cancelled'` 表示用户取消了保存对话框。 */
  readonly status: 'exported' | 'cancelled';
  /** 导出文件名（如 `verdor-logs-20261221-214800.zip`）。 */
  readonly fileName?: string;
  /** 最终压缩包总字节数。 */
  readonly archiveBytes?: number;
  /** 归档内包含的文件总数（含 `manifest.json`）。 */
  readonly fileCount?: number;
  /** 全包累计自动脱敏命中次数。 */
  readonly totalRedactionCount?: number;
  /** 是否存在部分来源不可获取的降级导出情况。 */
  readonly partial?: boolean;
  /** 机器可读的降级/跳读警告码列表（同时写入 `manifest.json`）。 */
  readonly warnings?: readonly string[];
  /** 归档内各文件摘要明细。 */
  readonly includedSources?: readonly DiagnosticSourceSummary[];
  /** 供成功态折叠预览展示的 `manifest.json` 文本。 */
  readonly manifestPreviewJson?: string;
}

/**
 * 跨运行时诊断日志导出桥接接口（Electron Preload 与纯 Web 适配器共同实现）。
 */
export interface DesktopDiagnosticsBridge {
  /** 收集、脱敏并打包导出诊断日志 `.zip`。 */
  exportLogs(options: ExportDiagnosticLogsOptions): Promise<ExportDiagnosticLogsResult>;
  /** 在系统文件管理器中打开本机桌面日志目录（仅 Electron 桌面端支持）。 */
  openLogsDir(): Promise<void>;
  /** 在系统文件管理器中定位并高亮最近一次成功导出的日志压缩包（仅 Electron 桌面端支持）。 */
  revealLastExport(): Promise<void>;
}
