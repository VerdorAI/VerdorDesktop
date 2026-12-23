/**
 * `[Shared]` 插件声明式 SDUI 视图文档、增量补丁、动作调用与看板状态 DTO。
 *
 * @remarks
 * 本模块仅包含纯 TypeScript 类型与接口定义，运行于 `[Shared]` 共享层。
 */

import type { PluginSemanticSurface, PluginSemanticTone } from './manifest';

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
}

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
}
