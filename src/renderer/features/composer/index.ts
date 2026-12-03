/**
 * `[Renderer]` 幽篁桌面端底置指令输入栏、`@mention` 引用补全与 `/slash` 命令面板模块。
 *
 * @remarks
 * 本模块运行于浏览器/渲染进程，负责用户输入编排、文件引用芯片挂载、行内触发器识别、
 * 运行态 `Steer` 插队 / `FollowUp` 追问切换、中断控制及草稿期 Harness 选型。
 * 依赖 `useSessionStore`（提交指令与创建会话）、`useWorkspaceStore`（检索文件候选、
 * 同步斜杠命令列表与管理引用芯片）、`useConnectionStore`（读取可用 Harness 列表与连接状态）
 * 以及 `useUiStore`（统一通过 Toast 提示错误与降级警告）。
 *
 * ## 核心导出分组
 *
 * - 主输入栏：{@link ComposerBar}、{@link ComposerBarProps}、{@link RunningSubmitMode}
 * - 工作区文件引用弹窗：{@link MentionPopover}、{@link MentionPopoverProps}、
 *   {@link MentionPopoverHandle}
 * - 斜杠命令补全与合并：{@link SlashCommandPopover}、{@link SlashCommandPopoverProps}、
 *   {@link SlashCommandPopoverHandle}、{@link SlashCommandEntry}、{@link buildMergedSlashCommands}
 *
 * ## 键盘、防抖与边界契约
 *
 * - {@link MentionPopover} 与 {@link SlashCommandPopover} 均暴露命令式 `handleKeyDown` 句柄，
 *   输入法组合与焦点始终保留于 `<textarea>`；`MentionPopover` 内置 `65ms` 防抖与递增请求序号
 *   过滤过期响应，卸载时自动清除定时器；
 * - 所有运行态特化功能（`Steer`、`FollowUp`、`/undo`、`/redo`）均依 Harness 能力矩阵诚实
 *   门控并回显不可用原因；内部子模块（`composerTriggers`、`useComposerSubmit`、
 *   `ComposerAttachments`、`ComposerToolbar`）请勿绕过本入口跨模块直引。
 *
 * @packageDocumentation
 */

export {
  ComposerBar,
  type ComposerBarProps,
  type RunningSubmitMode,
} from './ComposerBar';
export {
  MentionPopover,
  type MentionPopoverHandle,
  type MentionPopoverProps,
} from './MentionPopover';
export {
  SlashCommandPopover,
  buildMergedSlashCommands,
  type SlashCommandEntry,
  type SlashCommandPopoverHandle,
  type SlashCommandPopoverProps,
} from './SlashCommandPopover';
