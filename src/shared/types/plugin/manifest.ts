/**
 * `[Shared]` 插件发现、运行时类型、信任治理与沙盒静态资源传输 DTO 定义。
 *
 * @remarks
 * 本模块仅包含纯 TypeScript 类型与接口定义，不引入任何 Node、Electron 或 DOM 运行时。
 */

import type { MarketPluginOriginDto } from './market';
import type { PluginWindowBlueprintDto } from './window';

// ==============================
// 插件运行态、来源与视觉语义枚举类型
// ==============================

/**
 * 插件宿主运行时协议类型。
 */
export type PluginRuntimeKindDto = 'grpc' | 'wasm' | 'mcp' | 'assets' | 'builtin' | 'unspecified';

/** 外部插件所属生态标识。 */
export type ExternalPluginEcosystemDto = 'claude_code' | 'codex' | 'manifestless' | 'unspecified';

/** 外部插件导入来源类型。 */
export type ExternalPluginSourceKindDto =
  | 'local_path'
  | 'git_repo'
  | 'marketplace_url'
  | 'claude_cache'
  | 'codex_cache'
  | 'unspecified';

/** 外部插件资产兼容状态分类。 */
export type ImportCompatibilityStatusDto =
  | 'supported'
  | 'degraded'
  | 'preserved'
  | 'skipped'
  | 'unspecified';

/**
 * 插件配置发现来源作用域。
 */
export type PluginSourceKindDto = 'global' | 'workspace' | 'builtin' | 'unspecified';

/**
 * 插件在守护进程中的运行生命周期状态。
 */
export type PluginLifecycleStateDto =
  | 'ready'
  | 'stopped'
  | 'untrusted'
  | 'disabled'
  | 'error'
  | 'unspecified';

/**
 * 插件 SDUI 节点与看板状态条目允许使用的语义色调令牌。
 */
export type PluginSemanticTone = 'default' | 'primary' | 'muted' | 'destructive' | 'amber' | 'done';

/**
 * 插件 SDUI 容器节点允许使用的背景层级表面令牌。
 */
export type PluginSemanticSurface = 'base' | 'card' | 'elevated';

/**
 * 插件右侧栏面板与视图的外壳内边距模式（`design/0078`）。
 *
 * @remarks
 * - `'default'`：保留宿主标准内边距与二级顶栏；
 * - `'edge'`：100% 全出血无缝画幅，去除冗余外边距与重复顶栏。
 */
export type PluginChromeModeDto = 'default' | 'edge';

// ==============================
// 插件清单元信息与扩展点描述 DTO
// ==============================

/**
 * 插件在 `rightSide.views[]` 预注册的单条声明式视图蓝图描述（`design/0078`）。
 */
export interface PluginRegisteredViewDto {
  /** 视图唯一标识（支持静态 ID 或路由匹配后的视图键）。 */
  readonly viewId: string;
  /** 目标承载槽位：紧凑侧栏 `'compact'` 或宽屏展开抽屉 `'sheet'`。 */
  readonly slot: 'compact' | 'sheet';
  /** 视图默认展示标题。 */
  readonly title: string;
  /** 0ms 乐观展开时使用的骨架屏形态标识（如 `'diff'`、`'commits'`、`'thread'`）。 */
  readonly skeletonKind: string;
  /** 客户端 SWR 软新鲜度窗口毫秒数（`0` 表示每次静默条件协商）。 */
  readonly staleAfterMs: number;
  /** 点击列表项或胶囊 0ms 乐观展开 Sheet 时的主标题插值模板。 */
  readonly optimisticTitleTemplate: string;
  /** 点击列表项或胶囊 0ms 乐观展开 Sheet 时的副标题插值模板。 */
  readonly optimisticSubtitleTemplate: string;
}

/** 插件右侧栏激活规则允许声明的宿主上下文类型（`design/0102`）。 */
export type PluginActivationContextKindDto = 'session' | 'welcome';

/** 插件不可激活时声明的宿主内置快捷引导动作白名单（`design/0102`）。 */
export type PluginInactiveActionDto = '' | 'select_project' | 'start_session' | 'open_settings';

/**
 * 插件右侧栏静态激活规则单条条件子句（用于 `anyOf` 分支，`design/0102`）。
 */
export interface PluginActivationClauseDto {
  readonly requiresWorkspace: boolean;
  readonly requiresGitRepo: boolean;
  readonly gitHostKinds: readonly string[];
  readonly anyWorkspaceFiles: readonly string[];
  readonly allWorkspaceFiles: readonly string[];
  readonly requiredSettings: readonly string[];
  readonly requiredSecrets: readonly string[];
}

/**
 * 插件右侧栏声明式激活规则元信息（对齐 `verdor.core.v1.PluginSurfaceActivationInfo`，`design/0102`）。
 */
export interface PluginSurfaceActivationDto extends PluginActivationClauseDto {
  /** 允许激活的宿主上下文列表（归一化非空，缺省 `['session']`）。 */
  readonly contexts: readonly PluginActivationContextKindDto[];
  /** 是否允许在已归档只读对话中激活（缺省 `true`；通过 Proto `optional bool` 精确保真 `false`）。 */
  readonly allowArchivedSession: boolean;
  /** 可选逻辑或分支（与顶层前提合取，严禁嵌套）。 */
  readonly anyOf: readonly PluginActivationClauseDto[];
  /** 是否显式启用插件进程内动态评估逃生舱 `EvaluateActivation`。 */
  readonly dynamicCheck: boolean;
  /** 按当前请求语种投影的静态不可用提示文案（<= 120 Unicode 字符）。 */
  readonly inactiveHint: string;
  /** 不可用时的可选宿主引导动作标识。 */
  readonly inactiveAction: PluginInactiveActionDto;
  /** 派生标记：存在文件/配置/凭据规则或 `dynamicCheck=true` 需要守护进程批量求值。 */
  readonly requiresDaemonEvaluation: boolean;
}

/**
 * 插件向工作台右侧扩展面板（Right Side）注册的视图与弹出 Sheet 元信息。
 */
export interface PluginRightSideInfoDto {
  /** 是否在工作台右侧面板注册独立标签入口。 */
  readonly register: boolean;
  /** 右侧面板标签页展示标题。 */
  readonly title: string;
  /** 标签图标名称标识。 */
  readonly icon: string;
  /** 插件右侧界面渲染模式：声明式 SDUI 节点树（`'declarative'`）或隔离 HTML iframe（`'html'`）。 */
  readonly uiMode: 'declarative' | 'html';
  /** `html` 模式下的相对入口资源路径（归一化默认 `'./ui/index.html'`）。 */
  readonly entry: string;
  /** 是否允许展开为更宽的浮层 Sheet 视图。 */
  readonly sheetEnabled: boolean;
  /** Sheet 自动展开策略：`locked-compact`、`sheet-on-select` 或 `sheet-on-open`。 */
  readonly sheetPolicy: 'locked-compact' | 'sheet-on-select' | 'sheet-on-open';
  /** 展开为 Sheet 时相对主内容区的默认宽度比例（归一化默认 `0.75`）。 */
  readonly defaultWidthRatio: number;
  /** 移动端降级展示提示文本。 */
  readonly mobileFallback: string;
  /** TUI 客户端降级展示模式或文本。 */
  readonly tuiFallback: string;
  /** 面板外壳边距模式（归一化默认 `'default'`，`design/0078`）。 */
  readonly chromeMode?: PluginChromeModeDto;
  /** 切离标签时是否纳入右侧栏轻量保活池（归一化默认 `false`，`design/0078`）。 */
  readonly keepAlive?: boolean;
  /** 插件清单预声明的紧凑与 Sheet 视图蓝图列表（归一化默认 `[]`，`design/0078`）。 */
  readonly registeredViews?: readonly PluginRegisteredViewDto[];
  /** 可选右侧栏声明式激活规则（未下发表示旧版守护进程，消费者默认仅对话内可用，`design/0102`）。 */
  readonly activation?: PluginSurfaceActivationDto;
}

/**
 * 插件对外提供的可调用工具（Tool）描述信息。
 */
export interface PluginToolInfoDto {
  /** 工具短名称。 */
  readonly name: string;
  /** 全局限定工具名（含插件命名空间前缀）。 */
  readonly qualifiedName: string;
  /** 面向模型与用户展示的工具用途描述。 */
  readonly description: string;
  /** 调用该工具前是否必须触发人工审批拦截。 */
  readonly requiresApproval: boolean;
  /** 工具输入参数 JSON Schema 序列化字符串。 */
  readonly inputSchemaJson: string;
}

/**
 * 插件声明的 URL 匹配规则描述信息（用于前端纯数据链接路由）。
 */
export interface PluginLinkRuleInfoDto {
  /** 规则在插件内的唯一标识。 */
  readonly id: string;
  /** 支持参数提取的 URL 模板模式数组。 */
  readonly patterns: readonly string[];
  /** 命中该规则时使用的图标标识。 */
  readonly icon: string;
  /** 点击命中链接胶囊时直开右侧插件视图的 `viewId` 插值模板（归一化默认 `''`，`design/0078`）。 */
  readonly openViewIdTemplate?: string;
  /** 点击命中链接胶囊直开插件时是否立即展开宽屏 Sheet（归一化默认 `false`，`design/0078`）。 */
  readonly openSheet?: boolean;
}

/** 完整插件包内的单个能力模块描述（Skill / Command / Agent / MCP / Hook / LSP / App）。 */
export interface PluginBundleComponentDto {
  readonly kind: string;
  readonly name: string;
  readonly description: string;
  readonly relPath: string;
  readonly supportMode: string;
}

/**
 * 已发现插件的完整元信息、生命周期状态与信任权限快照。
 */
export interface PluginInfoDto {
  /** 插件全局唯一 ID。 */
  readonly pluginId: string;
  /** 面向 UI 展示的插件名称。 */
  readonly displayName: string;
  /** 插件版本号字符串（归一化默认 `'0.1.0'`）。 */
  readonly version: string;
  /** 插件功能说明摘要。 */
  readonly description: string;
  /** 插件发现来源（全局、工作区或内置）。 */
  readonly source: PluginSourceKindDto;
  /** 若为工作区级插件，记录所属工作区根目录路径。 */
  readonly workspaceRoot: string;
  /** 插件运行时驱动类型。 */
  readonly runtimeKind: PluginRuntimeKindDto;
  /** 插件当前生命周期状态。 */
  readonly state: PluginLifecycleStateDto;
  /** 用户是否已信任当前版本的清单指纹。 */
  readonly trusted: boolean;
  /** 插件当前是否处于启用状态。 */
  readonly enabled: boolean;
  /** 插件清单内容的 SHA-256 哈希指纹（用于工作区插件防篡改校验）。 */
  readonly manifestHash: string;
  /** 最近一次启动或运行时错误摘要。 */
  readonly lastError: string;
  /** 插件声明提供的能力契约标识列表（如 `'board.status@v1'`）。 */
  readonly abilitiesProvides: readonly string[];
  /** 插件声明依赖的宿主或其它插件能力标识列表。 */
  readonly abilitiesUses: readonly string[];
  /** 插件清单请求的全部权限声明列表。 */
  readonly permissions: readonly string[];
  /** 用户当前已实际授予该插件的权限子集。 */
  readonly grantedPermissions: readonly string[];
  /** 当前权限授权的持久化单调修订号（变更即吊销旧运行态令牌）。 */
  readonly grantRevision: number;
  /** 升级后尚未经用户显式确认的新增敏感权限列表。 */
  readonly pendingSensitivePermissions: readonly string[];
  /** 是否存在待确认的新增敏感权限（升级复核提示）。 */
  readonly requiresPermissionReview: boolean;
  /** 插件声明提供的命名空间斜杠命令（如 `/linear`）。 */
  readonly slashCommands: readonly string[];
  /** 插件是否声明提供 `context.mention@v1` @-引用能力。 */
  readonly supportsMention: boolean;
  /** 插件是否声明提供 `git.commit_message@v1` 提交草稿能力。 */
  readonly supportsCommitMessage: boolean;
  /** 插件是否支持实况看板「状态」分组会话级登记（后端显式开启或提供 `board.status@v1` 时归一化为 `true`，默认 `false`）。 */
  readonly supportsBoardTracking?: boolean;
  /** 可选右侧扩展面板注册信息。 */
  readonly rightSide?: PluginRightSideInfoDto;
  /** 插件暴露给 Agent 使用的工具列表。 */
  readonly tools: readonly PluginToolInfoDto[];
  /** 插件注册的链接预览匹配规则列表。 */
  readonly links: readonly PluginLinkRuleInfoDto[];
  /** 可选：插件图标相对资源路径。 */
  readonly iconAssetPath?: string;
  /** 可选：外部导入插件的来源追踪摘要。 */
  readonly origin?: ImportedPluginOriginDto;
  /** 可选：通过 VerdorPlugins 市场安装的来源锁摘要（`.verdor-market.json`）。 */
  readonly marketOrigin?: MarketPluginOriginDto;
  /** 完整插件包内包含的全部能力模块清单（Skills / Commands / Agents / MCP / Hooks 等）。 */
  readonly bundleComponents?: readonly PluginBundleComponentDto[];
  /** 可选：插件包内 README.md / OVERVIEW.md 的相对路径。 */
  readonly readmeRelPath?: string;
  /** 来源生态标识（`'verdor' | 'agents' | 'claude_code' | 'codex' | 'custom'`，`design/0087`）。 */
  readonly originEcosystem?: string;
  /** 是否为外部标准目录只读自动发现项（前端严禁执行物理卸载，`design/0087`）。 */
  readonly readonlyExternal?: boolean;
  /** 跨重启稳定的只读外部发现决策主键（`design/0087`）。 */
  readonly originKey?: string;
  /** 自动发现裁决状态（`'active' | 'needs_approval' | 'discovered' | 'disabled_by_user'`，`design/0087`）。 */
  readonly discoveryApprovalState?: string;
  /** 被本条目按确定性优先级覆盖去重的低优先级生态列表（`design/0087`）。 */
  readonly shadowedEcosystems?: readonly string[];
  /** 外部发现目录/文件指纹 SHA-256（确认启用时用于防 TOCTOU 校验，`design/0087`）。 */
  readonly sourceSha256?: string;
  /** 只读安全模式下是否检测到并跳过了原生 `hooks/`（`design/0087`）。 */
  readonly hasNativeHooks?: boolean;
  /** 仅内置插件有效：发布阶段（`'stable' | 'beta'`；旧版服务端或非内置为空，`design/0088`）。 */
  readonly releaseStage?: PluginReleaseStageDto;
  /** 仅内置插件有效：当前版本清单声明的默认启用态（`design/0088`）。 */
  readonly defaultEnabled?: boolean;
  /** 仅内置插件有效：当前启停状态归属（`'default'` 跟随版本默认 | `'explicit'` 手动设置，`design/0088`）。 */
  readonly enabledMode?: PluginEnabledModeDto;
  /** `ui.window@v1` 声明的独立窗口与悬浮挂件静态蓝图列表（`design/0091`）。 */
  readonly windows?: readonly PluginWindowBlueprintDto[];
}

/** 内置插件发布阶段（`design/0088`）。 */
export type PluginReleaseStageDto = 'stable' | 'beta';

/** 内置插件启停状态归属模式：`'default'` 跟随版本默认自动切换，`'explicit'` 用户手动锁定（`design/0088`）。 */
export type PluginEnabledModeDto = 'default' | 'explicit';

/** 调用 `SetPluginTrust` 时对插件启停覆写态的操作语义（`design/0088`）。 */
export type PluginEnabledOverrideOpDto =
  | 'unspecified'
  | 'set_explicit'
  | 'preserve'
  | 'follow_default';

/** 外部导入插件的来源追踪信息。 */
export interface ImportedPluginOriginDto {
  readonly ecosystem: ExternalPluginEcosystemDto;
  readonly sourceKind: ExternalPluginSourceKindDto;
  readonly externalKey: string;
  readonly marketplaceName: string;
  readonly sourceLocation: string;
  readonly installedVersion: string;
  readonly sourceRevision: string;
  readonly importedUnixMs: number;
}

/** 导入预审中的单项资产兼容评估记录。 */
export interface ImportCompatibilityItemDto {
  readonly assetKind: string;
  readonly name: string;
  readonly target: string;
  readonly status: ImportCompatibilityStatusDto;
  readonly note: string;
}

/** 导入插件所需环境变量声明。 */
export interface ImportEnvRequirementDto {
  readonly name: string;
  readonly required: boolean;
  readonly defaultValue: string;
  readonly isSet: boolean;
  readonly referencedBy: readonly string[];
}

/** 外部插件内声明的 MCP 服务器预览条目。 */
export interface ExternalMcpServerPreviewDto {
  readonly id: string;
  readonly name: string;
  readonly transport: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly url: string;
  readonly hasStdioCommand: boolean;
}

/** 本机缓存扫描或市场目录中的候选插件条目。 */
export interface ExternalPluginCandidateDto {
  readonly ecosystem: ExternalPluginEcosystemDto;
  readonly sourceKind: ExternalPluginSourceKindDto;
  readonly externalKey: string;
  readonly name: string;
  readonly displayName: string;
  readonly version: string;
  readonly description: string;
  readonly marketplaceName: string;
  readonly sourceLocation: string;
  readonly sourceRevision: string;
  readonly enabledInOrigin: boolean;
  readonly installedPluginId: string;
  readonly installStatus: string;
}

/** 外部插件探测与兼容性预览完整报告。 */
export interface ExternalPluginInspectionDto {
  readonly ecosystem: ExternalPluginEcosystemDto;
  readonly sourceKind: ExternalPluginSourceKindDto;
  readonly suggestedPluginId: string;
  readonly displayName: string;
  readonly version: string;
  readonly description: string;
  readonly externalKey: string;
  readonly marketplaceName: string;
  readonly sourceLocation: string;
  readonly sourceRevision: string;
  readonly compatibility: readonly ImportCompatibilityItemDto[];
  readonly envRequirements: readonly ImportEnvRequirementDto[];
  readonly mcpServers: readonly ExternalMcpServerPreviewDto[];
  readonly requiresExecutionApproval: boolean;
  readonly approvalSummary: string;
  readonly marketplaceEntries: readonly ExternalPluginCandidateDto[];
  readonly bundleComponents?: readonly PluginBundleComponentDto[];
  readonly readmeMarkdown?: string;
}

/** 扫描本机已安装的外部生态插件（Claude Code / Codex）缓存目录请求入参（`design/0028`）。 */
export interface ScanLocalExternalPluginsInput {
  readonly includeDisabled?: boolean;
}

/** 扫描本机外部生态插件候选列表的响应载荷（`design/0028`）。 */
export interface ScanLocalExternalPluginsResult {
  readonly candidates: readonly ExternalPluginCandidateDto[];
  readonly warnings: readonly string[];
}

/** 预检外部插件来源兼容性与环境变量需求的请求入参（`design/0028`）。 */
export interface InspectExternalPluginInput {
  readonly sourceKind: ExternalPluginSourceKindDto;
  readonly location: string;
  readonly pluginSelector?: string;
}

/** 从本地路径、Git 仓库或市场 URL 导入安装外部生态插件的请求入参（`design/0028`）。 */
export interface InstallExternalPluginInput {
  readonly sourceKind: ExternalPluginSourceKindDto;
  readonly location: string;
  readonly pluginSelector?: string;
  readonly pluginId?: string;
  readonly envValues?: Readonly<Record<string, string>>;
  readonly approveExecution?: boolean;
  readonly overwriteExisting?: boolean;
}

/** 导入安装外部生态插件成功后的插件清单与兼容性报告响应载荷。 */
export interface InstallExternalPluginResult {
  readonly plugin: PluginInfoDto;
  readonly inspection: ExternalPluginInspectionDto;
}

/** 检查或更新已导入外部生态插件的请求入参（`design/0028`）。 */
export interface UpdateImportedPluginInput {
  readonly pluginId: string;
  readonly checkOnly?: boolean;
  readonly approveExecution?: boolean;
  readonly envValues?: Readonly<Record<string, string>>;
}

/** 检查或更新已导入外部生态插件的结果载荷。 */
export interface UpdateImportedPluginResult {
  readonly updateAvailable: boolean;
  readonly updated: boolean;
  readonly plugin?: PluginInfoDto;
  readonly inspection?: ExternalPluginInspectionDto;
}

/** 卸载已安装插件并可选清理私有数据目录的请求入参。 */
export interface UninstallPluginInput {
  readonly pluginId: string;
  readonly purgeData?: boolean;
}

/** 卸载插件操作完成后的回执载荷。 */
export interface UninstallPluginResult {
  readonly removed: boolean;
  readonly pluginId: string;
}

// ==============================
// 插件查询、信任授权与静态资源读写载荷
// ==============================

/**
 * 查询插件列表的过滤参数。
 */
export interface ListPluginsInput {
  /** 可选工作区根目录，用于包含工作区本地插件发现。 */
  readonly workspaceRoot?: string;
  /** 是否包含已禁用插件；主进程默认 `true`。 */
  readonly includeDisabled?: boolean;
}

/**
 * 插件列表查询响应载荷。
 */
export interface ListPluginsResult {
  /** 归一化后的插件信息 DTO 数组。 */
  readonly plugins: readonly PluginInfoDto[];
  /** 守护进程节点是否启用插件子系统。 */
  readonly pluginsEnabled: boolean;
  /** 远端守护进程尚未实现 `PluginService.ListPlugins` 时为 `true`。 */
  readonly unimplemented?: boolean;
}

/**
 * 更新插件信任状态、启用开关与授予权限的请求参数。
 */
export interface SetPluginTrustInput {
  /** 目标插件 ID。 */
  readonly pluginId: string;
  /** 工作区插件对应的工作区根目录；全局插件可省略。 */
  readonly workspaceRoot?: string;
  /** 预期钉扎校验的清单哈希指纹（防清单被后台篡改）。 */
  readonly manifestHash?: string;
  /** 是否标记为受信任插件。 */
  readonly trusted: boolean;
  /** 是否同时启用该插件。 */
  readonly enabled: boolean;
  /** 本次授予的权限标识集合。 */
  readonly grantedPermissions?: readonly string[];
  /** 可选：显式指定启停覆写态操作语义（`'set_explicit'` | `'preserve'` | `'follow_default'`，`design/0088`）。 */
  readonly enabledOverrideOp?: PluginEnabledOverrideOpDto;
}

/**
 * 从插件沙盒 `ui/` 目录读取静态资源的请求参数。
 *
 * @remarks
 * 主进程/守护进程侧会通过 `os.Root` 限制路径穿越并限定单文件不超过 5 MiB。
 */
export interface ReadPluginAssetInput {
  /** 目标插件 ID。 */
  readonly pluginId: string;
  /** 可选所属工作区根目录。 */
  readonly workspaceRoot?: string;
  /** 相对于插件 `ui/` 目录的静态资源路径。 */
  readonly assetPath: string;
  /** 可选条件缓存协商头（通常为上一次响应的 `etag` / `manifestHash`）。 */
  readonly ifNoneMatch?: string;
}

/**
 * 插件静态资源读取响应载荷。
 */
export interface ReadPluginAssetResult {
  /** 若匹配 `ifNoneMatch` 且资源未修改则为 `true`（此时 `content` 可为空）。 */
  readonly notModified: boolean;
  /** 资源 MIME 内容类型（主进程缺失时回退为 `'application/octet-stream'`）。 */
  readonly contentType: string;
  /** 服务端返回的资源协商缓存标记。 */
  readonly etag: string;
  /** 静态资源二进制字节内容。 */
  readonly content: Uint8Array;
}

/** 构造按 `(daemonId, pluginId)` 隔离的 `verdor-plugin://` 静态资源 URL 请求参数（`design/0085`、`design/0091`）。 */
export interface BuildPluginAssetUrlInput {
  /** 归属连接节点 ID（缺省走当前聚焦节点）。 */
  readonly nodeId?: string;
  /** 归属守护进程权威 ID（用于计算跨设备强隔离 Origin 哈希）。 */
  readonly daemonId: string;
  /** 插件 ID。 */
  readonly pluginId: string;
  /** 插件 `ui/` 目录内的相对入口路径。 */
  readonly entry: string;
  /** 可选所属工作区根目录。 */
  readonly workspaceRoot?: string;
}

/** `verdor-plugin://<originHash>/<entry>` 绑定后的可信访问 URL 与预期 Origin。 */
export interface BuildPluginAssetUrlResult {
  readonly url: string;
  readonly expectedOrigin: string;
  readonly originHash: string;
}

/** 只读预览已安装插件包内文档文件（README.md / SKILL.md / commands/*.md / agents/*.md 等）的请求参数。 */
export interface ReadPluginBundleFileInput {
  readonly pluginId: string;
  readonly workspaceRoot?: string;
  /** 相对插件根目录的文件路径；省略或为空时默认读取包内 README.md。 */
  readonly relPath?: string;
}

/** 只读预览已安装插件包内文档文件的响应载荷。 */
export interface ReadPluginBundleFileResult {
  readonly relPath: string;
  readonly content: string;
  readonly truncated: boolean;
}

// ==============================
// 权限分级、宿主动作审批与协议级交互扩展 DTO（spec/0005、design/0014）
// ==============================

/** 插件权限风险等级分类（对齐 `spec/0005` §4.2）。 */
export type PluginPermissionRiskTier = 'standard' | 'sensitive' | 'high_risk';

/** 插件高风险写操作宿主审批状态。 */
export type PluginActionApprovalStateDto =
  | 'pending'
  | 'approved'
  | 'denied'
  | 'expired'
  | 'revoked'
  | 'unspecified';

/** 宿主托管的插件写操作审批请求摘要（独立于 AI 工具自动通过策略）。 */
export interface PluginActionApprovalDto {
  readonly approvalId: string;
  readonly pluginId: string;
  readonly pluginDisplayName: string;
  readonly actionKind: string;
  readonly targetSummary: string;
  readonly previewDiff: string;
  readonly contentSha256: string;
  readonly reason: string;
  readonly projectId: string;
  readonly sessionId: string;
  readonly mountId: string;
  readonly state: PluginActionApprovalStateDto;
  readonly createdUnixMs: number;
  readonly expiresUnixMs: number;
  readonly resolvedUnixMs: number;
}

/** 查询待用户审批的插件高风险宿主写操作列表请求入参（`spec/0005`、`design/0014`）。 */
export interface ListPendingPluginApprovalsInput {
  readonly projectId?: string;
  readonly pluginId?: string;
}

/** 查询待用户审批的插件高风险宿主写操作列表响应载荷。 */
export interface ListPendingPluginApprovalsResult {
  readonly approvals: readonly PluginActionApprovalDto[];
  readonly unimplemented?: boolean;
}

/** 批准或拒绝单条插件宿主写操作审批请求入参（`spec/0005`、`design/0014`）。 */
export interface ResolvePluginApprovalInput {
  readonly approvalId: string;
  readonly approve: boolean;
  readonly reason?: string;
}

/** 处理插件宿主写操作审批后的状态回执载荷。 */
export interface ResolvePluginApprovalResult {
  readonly approval: PluginActionApprovalDto;
}

/** 插件注册的协议级斜杠命令描述。 */
export interface PluginSlashCommandDescriptorDto {
  readonly pluginId: string;
  readonly pluginDisplayName: string;
  readonly name: string;
  readonly qualifiedCommand: string;
  readonly description: string;
  readonly argumentHint: string;
}

/** 查询当前上下文可用插件斜杠命令列表的请求入参（`spec/0005`、`design/0014`）。 */
export interface ListPluginSlashCommandsInput {
  readonly workspaceRoot?: string;
  readonly projectId?: string;
  readonly sessionId?: string;
}

/** 查询插件斜杠命令列表的响应载荷。 */
export interface ListPluginSlashCommandsResult {
  readonly commands: readonly PluginSlashCommandDescriptorDto[];
  readonly unimplemented?: boolean;
}

/** 执行指定插件协议级斜杠命令的请求入参（`spec/0005`、`design/0014`）。 */
export interface InvokePluginSlashCommandInput {
  readonly pluginId: string;
  readonly workspaceRoot?: string;
  readonly projectId?: string;
  readonly sessionId?: string;
  readonly command: string;
  readonly arguments?: string;
}

/** 执行插件协议级斜杠命令的输出与可选输入框引用回填结果。 */
export interface InvokePluginSlashCommandResult {
  readonly ok: boolean;
  readonly outputMarkdown: string;
  readonly composeQuote: string;
  readonly errorMessage: string;
  readonly errorReason?: string;
  readonly errorMetadata?: Readonly<Record<string, string>>;
}

/** 插件提供的协议级 `@` 上下文补全候选项。 */
export interface PluginMentionCandidateDto {
  readonly pluginId: string;
  readonly pluginDisplayName: string;
  readonly id: string;
  readonly label: string;
  readonly subtitle: string;
  readonly insertToken: string;
  readonly icon: string;
}

/** 检索插件提供的 `@` 上下文引用候选列表的请求入参（`spec/0005`、`design/0014`）。 */
export interface CompletePluginMentionInput {
  readonly workspaceRoot?: string;
  readonly projectId?: string;
  readonly sessionId?: string;
  readonly query: string;
  readonly limit?: number;
}

/** 检索插件 `@` 上下文引用候选列表的响应载荷。 */
export interface CompletePluginMentionResult {
  readonly candidates: readonly PluginMentionCandidateDto[];
  readonly unimplemented?: boolean;
}

/** 将用户选中的插件 `@` 候选项展开为完整上下文正文的请求入参（`spec/0005`、`design/0014`）。 */
export interface ResolvePluginMentionInput {
  readonly pluginId: string;
  readonly workspaceRoot?: string;
  readonly projectId?: string;
  readonly sessionId?: string;
  readonly mentionId: string;
  readonly insertToken?: string;
}

/** 展开插件 `@` 上下文引用候选项的预览与注入正文结果。 */
export interface ResolvePluginMentionResult {
  readonly ok: boolean;
  readonly title: string;
  readonly previewMarkdown: string;
  readonly resolvedContext: string;
  readonly errorMessage: string;
}

/** 调用插件扩展点生成 Git 提交信息建议的请求入参（`spec/0005`、`design/0014`）。 */
export interface SuggestPluginCommitMessageInput {
  readonly pluginId?: string;
  readonly workspaceRoot?: string;
  readonly projectId?: string;
  readonly mountId?: string;
  readonly locale?: string;
}

/** 插件生成的 Git 提交标题与正文建议响应载荷。 */
export interface SuggestPluginCommitMessageResult {
  readonly ok: boolean;
  readonly pluginId: string;
  readonly subject: string;
  readonly body: string;
  readonly errorMessage: string;
}

// ==============================
// 通用插件隔离凭据状态与写入 DTO（design/0078）
// ==============================

/** 单个插件声明的 `secret:<key>` 凭据配置状态（永不包含明文）。 */
export interface PluginSecretKeyStatusDto {
  readonly key: string;
  readonly configured: boolean;
  readonly updatedUnixMs: number;
  /** 可选认证方式脱敏标识（如 `'oauth_device'`、`'pat'`，`host.auth@v1`）。 */
  readonly authMethod?: string;
  /** 可选已授权远端账号登录名脱敏摘要（如 `'xiaolfeng'`，`host.auth@v1`）。 */
  readonly accountLogin?: string;
  /** 可选已授权远端服务域名脱敏摘要（如 `'github.com'`，`host.auth@v1`）。 */
  readonly accountHost?: string;
}

/** 查询插件隔离凭据配置状态的请求参数。 */
export interface GetPluginSecretStatusInput {
  readonly pluginId: string;
  readonly workspaceRoot?: string;
}

/** 查询插件隔离凭据配置状态的响应载荷。 */
export interface GetPluginSecretStatusResult {
  readonly keys: readonly PluginSecretKeyStatusDto[];
  readonly unimplemented?: boolean;
}

/** 原子写入或清除插件声明的 `secret:<key>` 凭据请求参数（Write-Only）。 */
export interface SetPluginSecretsInput {
  readonly pluginId: string;
  readonly workspaceRoot?: string;
  readonly setValues?: Readonly<Record<string, string>>;
  readonly deleteKeys?: readonly string[];
}

/** 更新插件隔离凭据后返回的最新配置状态（永不回传明文）。 */
export interface SetPluginSecretsResult {
  readonly keys: readonly PluginSecretKeyStatusDto[];
}

// ==============================
// 开放插件激活态批量评估请求与响应 DTO（design/0102）
// ==============================

/** 批量激活评估传入的脱敏宿主上下文。 */
export interface PluginActivationContextInput {
  readonly surface: 'right_side';
  readonly contextKind: PluginActivationContextKindDto;
  readonly sessionId?: string;
  readonly workspaceRoot?: string;
  readonly repoIds?: readonly string[];
  readonly isArchivedSession?: boolean;
}

/** `PluginService.EvaluatePluginActivations` 请求参数。 */
export interface EvaluatePluginActivationsInput {
  readonly context: PluginActivationContextInput;
  readonly pluginIds?: readonly string[];
  readonly locale?: string;
  readonly nodeId?: string;
}

/** 单个插件在当前上下文下的激活评估结论。 */
export interface PluginActivationResultDto {
  readonly pluginId: string;
  readonly active: boolean;
  readonly reasonCode: string;
  readonly reasonMessage: string;
  readonly inactiveAction: PluginInactiveActionDto;
  readonly ttlMs: number;
  readonly degraded: boolean;
}

/** `PluginService.EvaluatePluginActivations` 归一化响应结果。 */
export interface EvaluatePluginActivationsResult {
  readonly results: readonly PluginActivationResultDto[];
  readonly unimplemented?: boolean;
}
