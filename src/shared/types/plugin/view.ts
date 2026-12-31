/**
 * `[Shared]` 插件声明式 SDUI 视图文档、增量补丁、动作调用与看板状态 DTO。
 *
 * @remarks
 * 本模块仅包含纯 TypeScript 类型与接口定义，运行于 `[Shared]` 共享层。
 */

import type {
  PluginChromeModeDto,
  PluginSemanticSurface,
  PluginSemanticTone,
} from './manifest';
import type { PluginWindowSummaryDto } from './window';

// ==============================
// SDUI 视图节点、文档与差分补丁结构
// ==============================

/**
 * 插件声明式服务端驱动 UI（SDUI）视图节点 DTO。
 */
export interface PluginViewNodeDto {
  /** 节点在当前视图树内的唯一标识（用于增量补丁定向替换或焦点定位）。 */
  readonly id: string;
  /** 组件节点类型标识（如 `'stack'`、`'text'`、`'badge'`、`'list'`，归一化默认 `'text'`）。 */
  readonly kind: string;
  /** 节点辅助标题或标签文本。 */
  readonly label?: string;
  /** 节点主展示文本（支持安全的表达式插值）。 */
  readonly text?: string;
  /** 节点语义化色调令牌。 */
  readonly tone?: PluginSemanticTone;
  /** 节点容器背景表面令牌。 */
  readonly surface?: PluginSemanticSurface;
  /** 绑定到视图状态 JSON 中数据的键名（如列表数据源路径）。 */
  readonly stateKey?: string;
  /** 控制节点显隐的安全布尔表达式字符串（禁用 `eval` 与原型链逃逸）。 */
  readonly visibleWhen?: string;
  /** 控制交互节点禁用态的安全布尔表达式字符串。 */
  readonly disabledWhen?: string;
  /** 触发动作时提交给插件的 `actionId`。 */
  readonly actionId?: string;
  /** 交互动作分类提示（如 `'invoke'`、`'quote'`、`'sheet'`）。 */
  readonly actionKind?: string;
  /** 静态附带的动作参数 JSON 字符串。 */
  readonly actionPayloadJson?: string;
  /** 节点扩展视觉属性 JSON 字符串。 */
  readonly propsJson?: string;
  /** 子节点递归数组（无子节点时在归一化后省略）。 */
  readonly children?: readonly PluginViewNodeDto[];
  /** 是否纯前端本地消费切换（如 `segmented` 0ms 本地切页不发 RPC，`design/0078`）。 */
  readonly clientOnly?: boolean;
  /** 纯前端本地联动锚点目标节点 ID（如 `file_tree` 点击滚动定位至对应 Diff 段，`design/0078`）。 */
  readonly linkTargetId?: string;
  /** 点击条目 0ms 乐观展开右侧 Sheet 的预填元信息 JSON 字符串（`design/0078`）。 */
  readonly optimisticSheetJson?: string;
  /** 关联按需并发拉取 `QueryPluginData` 的切片数据键名（`design/0078`）。 */
  readonly dataKey?: string;
}

/**
 * 插件声明式 SDUI 完整视图文档快照。
 */
export interface PluginViewDocumentDto {
  /** 视图标识（默认 `'main'`）。 */
  readonly viewId: string;
  /** 视图结构布局哈希（用于断线重连和轮询时跳过完整布局重建）。 */
  readonly layoutHash: string;
  /** 视图数据版本号（随每次数据更新递增）。 */
  readonly dataRev: number;
  /** 视图主标题。 */
  readonly title: string;
  /** 视图副标题或状态摘要。 */
  readonly subtitle: string;
  /** 视图初始状态 JSON 字符串（归一化默认 `'{}'`）。 */
  readonly stateJson: string;
  /** 视图根节点；空视图或未变更响应时可为 `null`。 */
  readonly root?: PluginViewNodeDto | null;
  /** 固定渲染在视图底部的动作按钮节点列表。 */
  readonly footerActions: readonly PluginViewNodeDto[];
  /** 视图级外壳边距模式覆盖（`'default' | 'edge'`，`design/0078`）。 */
  readonly chromeMode?: PluginChromeModeDto;
  /** 客户端 SWR 软新鲜度窗口毫秒数（`design/0078`）。 */
  readonly staleAfterMs?: number;
  /** 服务端提示后台正在静默刷新数据的指示标记（`design/0078`）。 */
  readonly revalidatingHint?: boolean;
  /** 独立窗口/悬浮挂件脱敏紧凑状态摘要（`design/0091`，对应 `PluginViewDocument #12`）。 */
  readonly windowSummary?: PluginWindowSummaryDto | null;
}

/**
 * 面向已缓存 SDUI 视图树的键值差分更新补丁 DTO。
 */
export interface PluginViewPatchDto {
  /** 本补丁应用后对应的数据修订版本号。 */
  readonly dataRev: number;
  /** 目标替换节点的 ID（用于 `replace` 等节点级操作）。 */
  readonly targetNodeId: string;
  /** 补丁操作指令名称（归一化默认 `'replace'`，如 `'replace'`、`'append_items'`）。 */
  readonly op: string;
  /** 面向视图状态 JSON 的更新路径（如 `'/rows'`）。 */
  readonly path: string;
  /** 补丁携带的 JSON 载荷字符串。 */
  readonly payloadJson: string;
  /** 分页追加补丁返回的下一页游标标识。 */
  readonly nextCursor: string;
  /** 节点级替换操作携带的新节点树；非替换操作时为 `null` 或省略。 */
  readonly replacementNode?: PluginViewNodeDto | null;
}

// ==============================
// 视图拉取、动作执行与看板聚合载荷
// ==============================

/**
 * 获取插件 SDUI 视图文档或增量补丁的请求参数。
 */
export interface GetPluginViewInput {
  /** 目标插件 ID。 */
  readonly pluginId: string;
  /** 可选所属工作区根目录。 */
  readonly workspaceRoot?: string;
  /** 可选关联会话 ID（供上下文感知插件使用）。 */
  readonly sessionId?: string;
  /** 目标视图 ID；主进程默认 `'main'`。 */
  readonly viewId?: string;
  /** 客户端已缓存的布局指纹，匹配时服务端可仅返回增量补丁。 */
  readonly knownLayoutHash?: string;
  /** 客户端已缓存的数据修订版本号；主进程默认 `0`。 */
  readonly knownDataRev?: number;
  /** 目标渲染槽位：紧凑侧栏 `'compact'`（主进程默认）或宽屏浮层 `'sheet'`。 */
  readonly slot?: 'compact' | 'sheet';
  /** 分页游标字符串。 */
  readonly cursor?: string;
  /** 分页大小限制；主进程默认 `30`。 */
  readonly pageSize?: number;
  /** 欢迎态草稿多仓场景下已登记仓库 ID 列表（`design/0102`）。 */
  readonly repoIds?: readonly string[];
}

/**
 * 获取插件 SDUI 视图的缓存协商响应结果。
 */
export interface GetPluginViewResult {
  /** 当布局与数据版本均未变更时为 `true`，客户端可直接复用本地缓存。 */
  readonly notModified: boolean;
  /** 布局结构未发生变化时为 `true`（可仅应用 `patches` 而不重绘整棵布局树）。 */
  readonly layoutUnchanged: boolean;
  /** 完整视图文档快照；当未变更或仅增量更新时可为 `null`。 */
  readonly document: PluginViewDocumentDto | null;
  /** 按序应用的差分更新补丁列表。 */
  readonly patches: readonly PluginViewPatchDto[];
}

/**
 * 在插件 SDUI 视图中触发显式用户动作或分页请求的输入参数。
 */
export interface InvokePluginActionInput {
  /** 目标插件 ID。 */
  readonly pluginId: string;
  /** 可选所属工作区根目录。 */
  readonly workspaceRoot?: string;
  /** 可选关联会话 ID。 */
  readonly sessionId?: string;
  /** 所属视图 ID；主进程默认 `'main'`。 */
  readonly viewId?: string;
  /** 触发的动作唯一标识。 */
  readonly actionId: string;
  /** 动作负载 JSON 字符串；主进程默认 `'{}'`。 */
  readonly payloadJson?: string;
  /** 当前视图前端状态 JSON 字符串；主进程默认 `'{}'`。 */
  readonly stateJson?: string;
  /** 分页加载游标字符串。 */
  readonly cursor?: string;
  /** 分页大小限制；主进程默认 `30`。 */
  readonly pageSize?: number;
  /** 欢迎态草稿多仓场景下已登记仓库 ID 列表（`design/0102`）。 */
  readonly repoIds?: readonly string[];
}

/**
 * 插件交互动作执行完成后的响应结果与宿主 UI 副作用指令。
 */
export interface InvokePluginActionResult {
  /** 插件动作是否成功执行。 */
  readonly ok: boolean;
  /** 插件返回的结构化结果 JSON 字符串。 */
  readonly resultJson: string;
  /** 动作执行失败时的错误信息（老版本兜底文本）。 */
  readonly errorMessage: string;
  /** 动作执行失败时的结构化错误原因码（客户端按当前语种本地渲染权威）。 */
  readonly errorReason?: string;
  /** 伴随 `errorReason` 下发的白名单参数字典（供本地 i18n 插值）。 */
  readonly errorMetadata?: Readonly<Record<string, string>>;
  /** 伴随动作返回的增量视图补丁数组。 */
  readonly patches: readonly PluginViewPatchDto[];
  /** 若动作触发整棵视图替换，返回更新后的完整文档；否则为 `null`。 */
  readonly updatedDocument: PluginViewDocumentDto | null;
  /** 需要自动插入当前会话输入框的引用文本内容。 */
  readonly composeQuote: string;
  /** 是否指示宿主打开右侧插件宽屏 Sheet。 */
  readonly openSheet: boolean;
  /** 是否指示宿主关闭右侧插件宽屏 Sheet。 */
  readonly closeSheet: boolean;
  /** 动作结束后需要滚动聚焦的节点 ID。 */
  readonly focusItemId: string;
  /** 可选受控跳转至宿主原生「文件」或「变更」右侧面板的目标描述（需 `ui:navigate` 权限，`design/0078`）。 */
  readonly navigateTarget?: PluginUiNavigateTargetDto | null;
}

/**
 * 插件通过 `ui:navigate` 请求宿主右侧栏安全跳转至原生模块的目标定位契约（`design/0078`）。
 */
export interface PluginUiNavigateTargetDto {
  /** 目标宿主原生右侧模块白名单：`'files'`（文件预览）或 `'git'`（代码变更 Diff）。 */
  readonly module: 'files' | 'git';
  /** 虚拟项目授权挂载点 ID（单仓工作区可为空字符串）。 */
  readonly mountId: string;
  /** 相对目标挂载根目录的安全 POSIX 路径（严禁包含 `..` 或绝对路径）。 */
  readonly relativePath: string;
  /** 目标定位起始行号（1 基正整数；`0` 表示不指定行号）。 */
  readonly line: number;
  /** 当 `module === 'git'` 时是否定位至已暂存（staged）变更视图。 */
  readonly staged: boolean;
}

/**
 * 守护进程推送的插件 UI 副作用通知归一化 DTO（对齐 `verdor.core.v1.PluginUiEffectNotice`）。
 */
export interface PluginUiEffectNoticeDto {
  /** 发起副作用的插件 ID。 */
  readonly pluginId: string;
  /** 关联工作区根目录。 */
  readonly workspaceRoot: string;
  /** 目标插件视图 ID。 */
  readonly viewId: string;
  /** 是否在右侧栏打开并激活该插件标签。 */
  readonly openTab: boolean;
  /** 是否请求展开右侧插件宽屏 Sheet。 */
  readonly openSheet: boolean;
  /** 是否请求收起右侧插件宽屏 Sheet。 */
  readonly closeSheet: boolean;
  /** 是否触发该插件已挂载视图静默重载。 */
  readonly refreshView: boolean;
  /** 展开或刷新后需聚焦的条目或视图标识。 */
  readonly focusItemId: string;
  /** 可选轻提示文案。 */
  readonly toastMessage: string;
  /** 轻提示级别（归一化默认 `'info'`）。 */
  readonly toastLevel: 'info' | 'warning' | 'error';
  /** 可选跳转宿主原生 `files` / `git` 面板指令（`design/0078`）。 */
  readonly navigateTarget?: PluginUiNavigateTargetDto | null;
  /** 是否指示前端按当前 `sessionId` 即时静默刷新实况看板「状态」分组（`design/0078`）。 */
  readonly refreshBoardStatus?: boolean;
  /** 关联的会话 ID（用于看板状态按会话精准刷新）。 */
  readonly sessionId?: string;
  /** 是否指示前端失效该插件激活态缓存并重算可用状态（`design/0102`）。 */
  readonly refreshActivation?: boolean;
}

/** 插件看板状态条目的生命周期分组枚举（`design/0011`、`design/0078`）。 */
export type PluginBoardStatusLifecycleDto = 'active' | 'completed';

/** 插件看板状态条目的登记来源分类（人工拖拽置顶、AI 工具关联或环境被动感知）。 */
export type PluginBoardStatusTrackSourceDto = 'manual' | 'mcp' | 'ambient';

/**
 * 实现 `board.status@v1` 能力的插件向看板贡献的紧凑状态行 DTO。
 */
export interface PluginBoardStatusItemDto {
  /** 贡献该状态条目的插件 ID。 */
  readonly pluginId: string;
  /** 条目在插件内的唯一标识。 */
  readonly id: string;
  /** 左侧状态标签名称。 */
  readonly label: string;
  /** 右侧状态数值或短摘要。 */
  readonly value: string;
  /** 条目语义色调。 */
  readonly tone: PluginSemanticTone;
  /** 悬停或展开时的补充详情文本。 */
  readonly detail: string;
  /** 点击条目时触发的插件动作 ID（空字符串表示纯展示不可点击）。 */
  readonly actionId: string;
  /** 贡献该状态条目的插件可读展示名称（归一化回退 `pluginId`）。 */
  readonly pluginDisplayName?: string;
  /** 状态生命周期分组（归一化默认 `'active'`，`design/0078`）。 */
  readonly lifecycle?: PluginBoardStatusLifecycleDto;
  /** 状态登记来源（归一化默认 `'ambient'`，`design/0078`）。 */
  readonly trackSource?: PluginBoardStatusTrackSourceDto;
  /** 关联实体的规范化外部 URL（用于悬浮预览或浏览器退路）。 */
  readonly canonicalUrl?: string;
  /** 点击状态行 0ms 直开右侧插件 Sheet 的目标 `viewId`。 */
  readonly openViewId?: string;
  /** 点击状态行时是否立即展开右侧宽屏 Sheet。 */
  readonly openSheet?: boolean;
  /** 是否允许用户通过行尾按钮或顶部拖拽回收坞取消登记。 */
  readonly removable?: boolean;
  /** 可选自定义图标名称标识。 */
  readonly icon?: string;
  /** 最近更新的 Unix 毫秒时间戳。 */
  readonly updatedUnixMs?: number;
}

// ==============================
// 切片数据查询与会话级看板双向登记载荷（design/0078）
// ==============================

/**
 * 查询实况看板插件状态列表的对象参数格式（支持按工作区、会话与目标节点定向拉取）。
 */
export interface ListPluginBoardStatusParams {
  /** 可选工作区根目录；省略时默认空字符串。 */
  readonly workspaceRoot?: string;
  /** 可选关联会话 ID（用于获取该会话下的 `manual` / `mcp` 登记状态项）。 */
  readonly sessionId?: string;
  /** 可选定向设备节点 ID（省略时走当前聚焦或已绑定节点）。 */
  readonly nodeId?: string;
}

/**
 * 查询实况看板插件状态的兼容入参（同时兼容历史传 `workspaceRoot` 字符串或新对象参数）。
 */
export type ListPluginBoardStatusInput = string | ListPluginBoardStatusParams;

/**
 * 按需拉取插件大体积切片数据（如 PR 文件树、单文件 Diff、提交拓扑）并执行 ETag 协商的请求参数（`design/0078`）。
 */
export interface QueryPluginDataInput {
  /** 目标插件 ID。 */
  readonly pluginId: string;
  /** 可选所属工作区根目录。 */
  readonly workspaceRoot?: string;
  /** 可选关联会话 ID。 */
  readonly sessionId?: string;
  /** 切片数据键（如 `'pr:251:files'`、`'pr:251:diff:src/main.go'`）。 */
  readonly dataKey: string;
  /** 可选切片查询附加参数 JSON 字符串（默认 `'{}'`）。 */
  readonly paramsJson?: string;
  /** 客户端已缓存切片的 ETag（命中未变更时服务端返回 `notModified: true` 零载荷续期）。 */
  readonly knownEtag?: string;
  /** 可选客户端语言区域（未传时由适配器自动补齐当前界面语言）。 */
  readonly locale?: string;
  /** 可选定向设备节点 ID。 */
  readonly nodeId?: string;
  /** 欢迎态草稿多仓场景下已登记仓库 ID 列表（`design/0102`）。 */
  readonly repoIds?: readonly string[];
}

/**
 * `PluginService.QueryPluginData` 归一化响应结果。
 */
export interface QueryPluginDataResult {
  /** 命中 `knownEtag` 且远端数据未变化时为 `true`（此时复用本地缓存载荷并刷新新鲜度）。 */
  readonly notModified: boolean;
  /** 服务端返回的最新切片 ETag。 */
  readonly etag: string;
  /** 切片 JSON 载荷字符串（当 `notModified` 为 `true` 且未经缓存回填时为空串）。 */
  readonly payloadJson: string;
  /** 建议的客户端软缓存有效期毫秒数。 */
  readonly staleAfterMs: number;
  /** 结构化错误原因码（旧版守护进程未实现时降级为 `'UNSUPPORTED'`）。 */
  readonly errorReason?: string;
  /** 伴随 `errorReason` 下发的本地化插值参数字典。 */
  readonly errorMetadata?: Readonly<Record<string, string>>;
  /** 远端守护进程未实现 `QueryPluginData` 时为 `true`。 */
  readonly unimplemented?: boolean;
}

/**
 * 将插件实体登记或置顶至当前会话实况看板「状态」分组的请求参数（`design/0078`）。
 */
export interface TrackPluginBoardStatusInput {
  /** 目标插件 ID。 */
  readonly pluginId: string;
  /** 可选所属工作区根目录。 */
  readonly workspaceRoot?: string;
  /** 目标会话 ID。 */
  readonly sessionId?: string;
  /** 插件内实体目标键（如 `'owner/repo#251'`）。 */
  readonly targetKey?: string;
  /** 实体规范化 URL（支持由插件自行反解实体参数）。 */
  readonly canonicalUrl?: string;
  /** 命中的链接规则 ID。 */
  readonly ruleId?: string;
  /** 链接规则提取的结构化参数映射表。 */
  readonly params?: Readonly<Record<string, string>>;
  /** 乐观展示标题提示文本。 */
  readonly displayHint?: string;
  /** 登记来源标识（如 `'manual'` 拖拽人工置顶或 `'mcp'` AI 关联，默认 `'manual'`）。 */
  readonly source?: PluginBoardStatusTrackSourceDto | string;
  /** 可选客户端语言区域。 */
  readonly locale?: string;
  /** 可选定向设备节点 ID。 */
  readonly nodeId?: string;
}

/**
 * 登记实况看板插件状态条目的响应结果。
 */
export interface TrackPluginBoardStatusResult {
  /** 登记是否成功。 */
  readonly ok: boolean;
  /** 本次新增或晋升后的单条状态项快照；失败时为 `null`。 */
  readonly item: PluginBoardStatusItemDto | null;
  /** 该插件在当前会话下更新后的看板状态项列表。 */
  readonly items: readonly PluginBoardStatusItemDto[];
  /** 失败时的结构化错误原因码。 */
  readonly errorReason?: string;
  /** 伴随 `errorReason` 的插值元数据。 */
  readonly errorMetadata?: Readonly<Record<string, string>>;
  /** 远端守护进程未实现该 RPC 时为 `true`。 */
  readonly unimplemented?: boolean;
}

/**
 * 从当前会话实况看板「状态」分组移除已登记条目的请求参数（`design/0078`）。
 */
export interface UntrackPluginBoardStatusInput {
  /** 目标插件 ID。 */
  readonly pluginId: string;
  /** 可选所属工作区根目录。 */
  readonly workspaceRoot?: string;
  /** 目标会话 ID。 */
  readonly sessionId?: string;
  /** 待移除的状态条目 ID（对应 {@link PluginBoardStatusItemDto.id}）。 */
  readonly itemId: string;
  /** 可选客户端语言区域。 */
  readonly locale?: string;
  /** 可选定向设备节点 ID。 */
  readonly nodeId?: string;
}

/**
 * 取消登记实况看板插件状态条目的响应结果。
 */
export interface UntrackPluginBoardStatusResult {
  /** 移除是否成功。 */
  readonly ok: boolean;
  /** 移除后剩余的看板状态条目列表。 */
  readonly items: readonly PluginBoardStatusItemDto[];
  /** 失败时的结构化错误原因码。 */
  readonly errorReason?: string;
  /** 伴随 `errorReason` 的插值元数据。 */
  readonly errorMetadata?: Readonly<Record<string, string>>;
  /** 远端守护进程未实现该 RPC 时为 `true`。 */
  readonly unimplemented?: boolean;
}
