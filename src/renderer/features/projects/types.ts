/**
 * `[Renderer]` 项目管理画板（`/nodes/$nodeId/projects`）组件共享 Props 契约。
 */

import type {
  RegisteredRepo__Output,
  WorkspacePreset__Output,
} from '@shared/types/index';

/**
 * 项目管理画板专属 240px 左侧栏组件属性（由 Wave 3A 实现）。
 */
export interface WorkspaceSidebarPanelProps {
  /** 桌面嵌入模式：由外壳负责宽度布局，ActivityBar 提供全局导航。 */
  integrated?: boolean;
  /** 是否渲染于窄屏左滑抽屉（`Drawer`）内部。 */
  inDrawer?: boolean;
  /** 是否作为左缘悬停预览卡片运行。 */
  isPeek?: boolean;
  /** 点击折叠侧栏按钮时的回调。 */
  onCollapse?: () => void;
  /** 完成工作区切换或导航后的清理回调。 */
  onNavigateDone?: () => void;
  /** 在悬停预览模式（`isPeek`）下点击固定侧栏按钮时触发的回调。 */
  onPinSidebar?: () => void;
  /** 内部弹出菜单、重命名或弹窗开启状态变化时通知父级锁死预览抽屉。 */
  onOverlayLockChange?: (locked: boolean) => void;
  /** 可选附加根容器类名。 */
  className?: string;
}

/**
 * 项目管理画板内嵌直接对话面板组件属性（由 Wave 3B 实现）。
 */
export interface WorkspaceInlineChatPaneProps {
  /** 当前选中的工作区预设。 */
  workspace: WorkspacePreset__Output;
  /** 该工作区所属的唯一设备节点 ID。 */
  workspaceNodeId?: string;
  /** 当前工作区关联的已登记项目列表。 */
  repos: readonly RegisteredRepo__Output[];
  /** 当前聚焦的单项目 ID；`null` 表示工作区总览态。 */
  focusRepoId: string | null;
  /** 当前正在直接对话的会话 ID；`null` 表示尚未建会的新对话草稿态。 */
  sessionId: string | null;
  /** 退出内嵌对话返回工作区画板回调。 */
  onExitChat: () => void;
  /** 新建会话完成后的回调，用于将新会话 ID 同步至路由 Search 参数。 */
  onSessionCreated: (sessionId: string) => void;
  /** 跳转回画板「变更」页签审阅改动的回调。 */
  onOpenChangesTab: () => void;
}
