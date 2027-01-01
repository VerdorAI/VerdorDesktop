/**
 * `[Renderer]` 侧边栏单条 54px 恒高会话卡片（`React.memo` 独立隔离单元）。
 *
 * @remarks
 * 严格遵循 `design/0007`、`design/0026`、`design/0027`、`spec/0007`、`spec/0008`、`incidents/0014` 与 `incidents/0015`：
 * - **全标量 Props 浅比较隔离**：将 `mountBadgeLabel`、状态指示器、相对时间、编辑/归档/活跃标记与品牌 ID 全部展平为标量，
 *   配合引用稳定的回调句柄，使切换活跃会话或单一会话状态变更时，其余兄弟行 100% 跳过 React diff；
 * - **虚拟滚动极轻挂载热路径（`BUG 0191`）**：
 *   - 约 90% 历史 `idle` 行跳过 `<StatusSpine>` 挂载（离场淡出态由容器 `320ms` 保活传入 `exitingSpineTone`）；
 *   - 常态滚入行直出单层纯 `<span>` 标题，仅在同实例标题真实跃迁时惰性挂载 `<BlurSwapText initialPreviousText={...} />`（0 `useLayoutEffect`）；
 *   - 行尾快捷操作区（{@link SessionRowHoverActions}）在虚拟列表内仅对当前悬停/聚焦/菜单打开的唯一 1 行按需挂载，滚动期严格 `0` 挂载；
 *   - 热路径样式全部采用模块顶层静态常量与纯状态查表，零运行时 `cn()` / `tailwind-merge` 开销；
 * - **零重排纯合成层 Hover**：配合 `globals.css` `.session-row`（`contain: layout style`）与静态未读宽度预留，
 *   在 120Hz 快速扫动期间避免高斯模糊重绘与 `min-width` 回流。
 */

import * as React from 'react';
import {
  Check,
  Ellipsis,
  FolderGit2,
  Folders,
  GitBranch,
  Globe,
  Loader2,
  MessageSquare,
  Pin,
} from 'lucide-react';
import type {
  DeviceColorId,
  HarnessInfo__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import { HarnessBrandIcon, type AiBrandId } from '@/components/icons';
import { BlurSwapText } from '@/components/ui/blur-swap-text';
import { resolveDeviceColorTone } from '@/components/ui/device-color-registry';
import { InlineTitleEditor } from '@/components/ui/inline-title-editor';
import { StatusSpine, type StatusSpineTone } from '@/components/ui/status-badge';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import type { resolveSessionBackgroundBrowserControlState } from '@/stores/browser.store';
import { MAX_SESSION_TITLE_LENGTH } from '@/stores/session-title';
import type { SidebarSessionIndicator } from '@/stores/ui.store';
import { formatAgentDisplayLabel, type SidebarSectionId } from './projectTreeHelpers';
import {
  SidebarEditDiffBadge,
  formatCompactDiffCount,
  type SidebarEditDiffTransition,
} from './SidebarEditDiffBadge';
import { SidebarTagStack, type SidebarTagTransition } from './SidebarTagStack';

function defaultNavTranslate(key: string, options?: Record<string, unknown>): string {
  const result = rendererI18n.t(key, {
    ns: 'nav',
    lng: getActiveRendererLocale(),
    ...(options ?? {}),
  });
  return typeof result === 'string' ? result : String(result);
}

// ==============================
// 导出公共类型与预取静态文案快照
// ==============================

/** 后台浏览器接管状态返回类型。 */
export type SidebarBackgroundBrowserControlState = ReturnType<
  typeof resolveSessionBackgroundBrowserControlState
>;

/**
 * 父级容器预取的静态多语言文案快照（避免每条滚入的 `SidebarSessionRow` 重复调用 `i18next.t()`，`BUG 0191`）。
 */
export interface SidebarRowStaticStrings {
  readonly editTitleAria: string;
  readonly archiving: string;
  readonly pinned: string;
  readonly freeChat: string;
  readonly reconnectingBadge: string;
  readonly cachedOfflineHint: string;
  readonly markRead: string;
  readonly pin: string;
  readonly unpin: string;
  readonly moreActions: string;
  readonly browserPausedTitle: string;
  readonly browserStandbyTitle: string;
  readonly browserActiveTitle: string;
  readonly browserPausedAria: string;
  readonly browserStandbyAria: string;
  readonly browserActiveAria: string;
  readonly browserPausedBadge: string;
  readonly browserStandbyBadge: string;
  readonly browserActiveBadge: string;
  readonly indicators: Readonly<Record<SidebarSessionIndicator, string>>;
}

/**
 * 构建 {@link SidebarRowStaticStrings} 快照，供 {@link ProjectTree} 按 `t` 记忆化复用于全部会话行。
 */
export function buildSidebarRowStaticStrings(
  t: (key: string, options?: Record<string, unknown>) => string,
): SidebarRowStaticStrings {
  return {
    editTitleAria: t('sidebar.sessionRow.editTitleAria'),
    archiving: t('sidebar.sessionRow.archiving'),
    pinned: t('sidebar.sessionRow.pinned'),
    freeChat: t('sidebar.sessionRow.freeChat'),
    reconnectingBadge: t('sidebar.deviceSwitcher.reconnectingBadge'),
    cachedOfflineHint: t('sidebar.deviceSwitcher.cachedOfflineHint'),
    markRead: t('sidebar.sessionRow.markRead'),
    pin: t('sidebar.sessionRow.pin'),
    unpin: t('sidebar.sessionRow.unpin'),
    moreActions: t('sidebar.sessionRow.moreActions'),
    browserPausedTitle: t('sidebar.sessionRow.browserPausedTitle'),
    browserStandbyTitle: t('sidebar.sessionRow.browserStandbyTitle'),
    browserActiveTitle: t('sidebar.sessionRow.browserActiveTitle'),
    browserPausedAria: t('sidebar.sessionRow.browserPausedAria'),
    browserStandbyAria: t('sidebar.sessionRow.browserStandbyAria'),
    browserActiveAria: t('sidebar.sessionRow.browserActiveAria'),
    browserPausedBadge: t('sidebar.sessionRow.browserPausedBadge'),
    browserStandbyBadge: t('sidebar.sessionRow.browserStandbyBadge'),
    browserActiveBadge: t('sidebar.sessionRow.browserActiveBadge'),
    indicators: {
      approval_needed: t('sidebar.projectTree.indicators.approval_needed'),
      failed: t('sidebar.projectTree.indicators.failed'),
      running: t('sidebar.projectTree.indicators.running'),
      unread: t('sidebar.projectTree.indicators.unread'),
      idle: t('sidebar.projectTree.indicators.idle'),
    },
  };
}

/** {@link SessionRowHoverActions} 组件属性。 */
export interface SessionRowHoverActionsProps {
  readonly session: SessionSummary__Output;
  readonly indicator: SidebarSessionIndicator;
  readonly isPinned: boolean;
  /** 当父行内已由独立置顶图标平滑左滑到位承接视觉时，隐藏按钮内重复图标避免重影。 */
  readonly hideActivePinIcon?: boolean;
  readonly nodeId?: string;
  readonly markReadLabel: string;
  readonly pinLabel: string;
  readonly unpinLabel: string;
  readonly moreActionsLabel: string;
  readonly onQuickMarkRead: (event: React.MouseEvent, session: SessionSummary__Output) => void;
  readonly onQuickPinToggle: (event: React.MouseEvent, sessionId: string) => void;
  readonly onOpenContextMenuFromButton: (
    event: React.MouseEvent<HTMLButtonElement>,
    session: SessionSummary__Output,
  ) => void;
}

// ==============================
// 私有静态类名常量表（热路径零 twMerge / cn()）
// ==============================

const TITLE_EMPHASIZED_CLASS =
  'min-w-0 flex-1 truncate text-[13px] leading-[18px] font-medium text-foreground';
const TITLE_NORMAL_CLASS =
  'min-w-0 flex-1 truncate text-[13px] leading-[18px] font-normal text-sidebar-foreground';
const META_TIME_BASE_CLASS = 'flex min-w-[42px] shrink-0 items-center justify-end gap-0.5';
const META_TIME_UNREAD_CLASS =
  'flex min-w-[42px] shrink-0 items-center justify-end gap-0.5 session-row-meta-unread';
const DEVICE_DOT_CLASS = 'size-[6px] shrink-0 rounded-full';
const DEVICE_DOT_OFFLINE_CLASS = 'size-[6px] shrink-0 rounded-full opacity-50';
const BROWSER_BADGE_PAUSED_CLASS =
  'inline-flex h-4 shrink-0 items-center gap-0.5 rounded-full px-1.5 text-[10px] font-medium leading-none bg-[var(--verdor-amber)]/12 text-[var(--verdor-amber)]';
const BROWSER_BADGE_STANDBY_CLASS =
  'inline-flex h-4 shrink-0 items-center gap-0.5 rounded-full px-1.5 text-[10px] font-medium leading-none bg-muted text-muted-foreground';
const BROWSER_BADGE_ACTIVE_CLASS =
  'inline-flex h-4 shrink-0 items-center gap-0.5 rounded-full px-1.5 text-[10px] font-medium leading-none bg-emphasis/10 text-emphasis';
const PIN_BTN_ACTIVE_CLASS =
  'flex size-5 items-center justify-center rounded-sm tx-fast cursor-pointer bg-transparent text-emphasis hover:bg-foreground/[0.08]';
const PIN_BTN_IDLE_CLASS =
  'flex size-5 items-center justify-center rounded-sm tx-fast cursor-pointer bg-transparent text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground';

const ROW_BTN_BASE =
  'relative flex h-[54px] w-full flex-col justify-between rounded-lg border p-2 text-left tx-fast ';
const BG_QUAD_CELLS = (
  <>
    <span className="verdor-sidebar-bg-quad-cell" data-quad-step="0" />
    <span className="verdor-sidebar-bg-quad-cell" data-quad-step="1" />
    <span className="verdor-sidebar-bg-quad-cell" data-quad-step="3" />
    <span className="verdor-sidebar-bg-quad-cell" data-quad-step="2" />
  </>
);

const BG_QUAD_INDICATOR_IDLE = (
  <span
    data-slot="session-bg-running-indicator"
    aria-hidden="true"
    className="session-row-time verdor-sidebar-bg-quad"
  >
    {BG_QUAD_CELLS}
  </span>
);

const BG_QUAD_INDICATOR_ACTIVE = (
  <span
    data-slot="session-bg-running-indicator"
    data-active="true"
    aria-hidden="true"
    className="session-row-time verdor-sidebar-bg-quad"
  >
    {BG_QUAD_CELLS}
  </span>
);

const ROW_BTN_ARCHIVING =
  `${ROW_BTN_BASE}cursor-wait border-border/60 bg-muted/35 text-muted-foreground opacity-70`;
const ROW_BTN_OFFLINE =
  `${ROW_BTN_BASE}cursor-pointer border-transparent text-muted-foreground opacity-60 hover:opacity-80 hover:text-foreground`;
const ROW_BTN_ACTIVE_FLOATING_APPROVAL =
  `${ROW_BTN_BASE}cursor-pointer border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/[0.06] text-foreground`;
const ROW_BTN_ACTIVE_FLOATING_FAILED =
  `${ROW_BTN_BASE}cursor-pointer border-destructive/35 bg-destructive/[0.06] text-foreground`;
const ROW_BTN_ACTIVE_FLOATING_DEFAULT =
  `${ROW_BTN_BASE}cursor-pointer border-transparent bg-transparent text-foreground`;
const ROW_BTN_ACTIVE_STATIC =
  `${ROW_BTN_BASE}cursor-pointer border-border bg-card text-foreground shadow-xs`;
const ROW_BTN_IDLE_APPROVAL =
  `${ROW_BTN_BASE}cursor-pointer border-[var(--verdor-amber)]/25 bg-[var(--verdor-amber)]/[0.06] text-foreground hover:bg-[var(--verdor-amber)]/[0.11]`;
const ROW_BTN_IDLE_FAILED =
  `${ROW_BTN_BASE}cursor-pointer border-destructive/25 bg-destructive/[0.06] text-foreground hover:bg-destructive/[0.10]`;
const ROW_BTN_IDLE_DEFAULT =
  `${ROW_BTN_BASE}cursor-pointer border-transparent text-sidebar-foreground hover:text-foreground`;

function resolveRowButtonClassName(
  isArchiving: boolean,
  deviceOffline: boolean,
  isActive: boolean,
  useFloatingActivePlate: boolean,
  indicator: SidebarSessionIndicator,
): string {
  if (isArchiving) return ROW_BTN_ARCHIVING;
  if (deviceOffline && !isActive) return ROW_BTN_OFFLINE;
  if (isActive) {
    if (!useFloatingActivePlate) return ROW_BTN_ACTIVE_STATIC;
    if (indicator === 'approval_needed') return ROW_BTN_ACTIVE_FLOATING_APPROVAL;
    if (indicator === 'failed') return ROW_BTN_ACTIVE_FLOATING_FAILED;
    return ROW_BTN_ACTIVE_FLOATING_DEFAULT;
  }
  if (indicator === 'approval_needed') return ROW_BTN_IDLE_APPROVAL;
  if (indicator === 'failed') return ROW_BTN_IDLE_FAILED;
  return ROW_BTN_IDLE_DEFAULT;
}

// ==============================
// 导出单点快捷操作按钮组与组件 Props 接口
// ==============================

/**
 * `[Renderer]` 会话行右上角快捷操作按钮组（已读 / 置顶 / 更多），在虚拟列表内仅对当前唯一激活行按需挂载。
 */
export const SessionRowHoverActions = React.memo(function SessionRowHoverActions({
  session,
  indicator,
  isPinned,
  hideActivePinIcon = false,
  nodeId,
  markReadLabel,
  pinLabel,
  unpinLabel,
  moreActionsLabel,
  onQuickMarkRead,
  onQuickPinToggle,
  onOpenContextMenuFromButton,
}: SessionRowHoverActionsProps) {
  return (
    <div
      data-slot="session-hover-actions"
      onDoubleClick={(event) => event.stopPropagation()}
      className="session-row-actions absolute right-[9px] top-[8px] flex items-center gap-0.5"
    >
      {indicator === 'unread' ? (
        <button
          type="button"
          data-slot="session-quick-read"
          data-node-id={nodeId}
          onClick={(event) => onQuickMarkRead(event, session)}
          className="flex size-5 items-center justify-center rounded-sm bg-transparent text-muted-foreground tx-fast cursor-pointer hover:bg-foreground/[0.08] hover:text-emphasis"
          title={markReadLabel}
          aria-label={markReadLabel}
        >
          <Check className="size-3" strokeWidth={1.85} />
        </button>
      ) : null}
      <button
        type="button"
        data-node-id={nodeId}
        onClick={(event) => onQuickPinToggle(event, session.sessionId)}
        className={isPinned ? PIN_BTN_ACTIVE_CLASS : PIN_BTN_IDLE_CLASS}
        title={isPinned ? unpinLabel : pinLabel}
        aria-label={isPinned ? unpinLabel : pinLabel}
      >
        <Pin
          className={isPinned && hideActivePinIcon ? 'size-3 opacity-0' : 'size-3'}
          strokeWidth={1.75}
        />
      </button>

      <button
        type="button"
        data-node-id={nodeId}
        onClick={(event) => onOpenContextMenuFromButton(event, session)}
        className="flex size-5 items-center justify-center rounded-sm bg-transparent text-muted-foreground tx-fast cursor-pointer hover:bg-foreground/[0.08] hover:text-foreground"
        title={moreActionsLabel}
        aria-label={moreActionsLabel}
      >
        <Ellipsis className="size-3.5" strokeWidth={1.75} />
      </button>
    </div>
  );
});
SessionRowHoverActions.displayName = 'SessionRowHoverActions';

/**
 * {@link SidebarSessionRow} 组件属性（全部展平为原始标量与稳定引用，以最大化 `React.memo` 命中率）。
 */
export interface SidebarSessionRowProps {
  /** 原始会话摘要对象（直接引用自 `sessions` 列表，单行未变时保持引用一致）。 */
  readonly session: SessionSummary__Output;
  /** 所属分组标识（状态分组或虚拟工作区分组）。 */
  readonly sectionId: SidebarSectionId;
  /** 解析后的展示标题。 */
  readonly displayTitle: string;
  /** 可选：标题刚发生变更时的瞬态旧标题（由容器级 `340ms` 保活传入，仅此窗口惰性挂载 `BlurSwapText` 播模糊过渡，其余常态 0 Hook 单层 `<span>`）。 */
  readonly titleSwapFrom?: string | null;
  /** 可选：容器级追踪到的打标/退标/换标瞬态动效指令（常态传 `null` 走零 Hook 静态热路径；省略时由行内自管理兼容独立渲染）。 */
  readonly tagTransition?: SidebarTagTransition | null;
  /** 会话未提交净新增行数（展平标量，零 `React.memo` 击穿，`design/0098`）。 */
  readonly editDiffAdditions?: number;
  /** 会话未提交净删除行数（展平标量，零 `React.memo` 击穿，`design/0098`）。 */
  readonly editDiffDeletions?: number;
  /** 会话未提交受影响文件数（展平标量，`design/0098`）。 */
  readonly editDiffFiles?: number;
  /** 可选：容器级追踪到的编辑差异进/翻/退瞬态动效指令（常态传 `null` 走零 Hook 静态热路径）。 */
  readonly editDiffTransition?: SidebarEditDiffTransition | null;
  /** 互斥状态指示器。 */
  readonly indicator: SidebarSessionIndicator;
  /** 跨分组重挂载且刚由有色状态转为 `idle` 时的过渡淡出书脊色阶（用于平滑淡出已完成竖线）。 */
  readonly exitingSpineTone?: StatusSpineTone | null;
  /** 是否启用容器级滑动选中底板（客户端测量就绪后为 `true`，由底层滑板承托选中态高亮）。 */
  readonly useFloatingActivePlate?: boolean;
  /** 是否为已置顶对话。 */
  readonly isPinned: boolean;
  /** 已挂载项目或虚拟工作区短标文案；自由对话或分组视图内静默隐藏时为 `null`。 */
  readonly mountBadgeLabel: string | null;
  /**
   * 已挂载徽标类别：
   * - `'workspace'`：虚拟工作区主代表（渲染 `Folders` 图标）；
   * - `'project'`：普通仓库（渲染 `FolderGit2` 图标）；
   * - `'extra'`：分组视图内仅展示相对当前工作区的区外额外项目计数（如 `+1`）；
   * - `'hidden'`：分组视图内已由组头表达上下文且无额外项目，不渲染左下角徽标也不回退展示「自由对话」。
   */
  readonly mountBadgeKind?: 'workspace' | 'project' | 'extra' | 'hidden';
  /** 当前活跃派生子会话数。 */
  readonly activeSubSessionCount: number;
  /** 紧凑相对时间文案。 */
  readonly relativeTimeLabel: string;
  /** 是否为当前打开的活跃对话。 */
  readonly isActive: boolean;
  /** 当前是否处于归档进行中。 */
  readonly isArchiving: boolean;
  /** 当前是否处于行内标题编辑态。 */
  readonly isEditing: boolean;
  /** 行内编辑初始标题（仅 `isEditing === true` 时有效，其余恒为空串）。 */
  readonly editingInitialTitle: string;
  /** 行内标题保存提交中标记。 */
  readonly isSavingRename: boolean;
  /** 后台浏览器接管状态徽标（活跃会话恒为 `null`）。 */
  readonly bgBrowserControlState: SidebarBackgroundBrowserControlState;
  /**
   * 可选：由父级容器统一归一化后的权威前景阶段（活跃会话来自 `WatchSession` 实时 `runtimeState`，
   * 省略时回退 `session.foregroundPhase`），确保侧栏分组、状态书脊与后台角标共享单一真源（Q-05）。
   */
  readonly effectiveForegroundPhase?: SessionSummary__Output['foregroundPhase'] | null;
  /**
   * 当前会话是否存在后台运行中的任务（后台子智能体 / 派生子会话 / `WAITING_ASYNC` / 会话级后台终端与定时任务）。
   * 仅在普通态与选中态为 `true` 时复用第 1 行右侧时间槽位替换展示 11×11px 四格小 R 角顺时针运行指示器（不显示相对时间，
   * Hover / 键盘聚焦 / 菜单展开时与时间一致左滑淡出让位于快捷操作按钮），
   * 待审批/失败/归档/编辑/拖拽/离线态自动暂隐并恢复显示相对时间；省略时按 `foregroundPhase === WAITING_ASYNC` 或 `activeSubSessionCount > 0` 推导以兼容独立渲染。
   */
  readonly hasBackgroundTaskRunning?: boolean;
  /** 会话所属节点 ID（纯标量，供多设备混排路由与标识使用，确保 `React.memo` 零重渲）。 */
  readonly nodeId?: string;
  /** 跨设备稳定复合身份键（`${nodeId}::${sessionId}` 或裸 `sessionId`）。 */
  readonly scopedKey?: string;
  /** 虚拟列表槽位唯一行键（分组视图同一会话跨多组时与 `scopedKey` 区分，防悬停与聚焦串行）。 */
  readonly rowKey?: string;
  /** 虚拟列表预计算顶部偏移（px），配合 `onHoverRowOffset` 实现 O(1) 零 DOM 测量悬停滑板。 */
  readonly virtualTop?: number;
  /** 会话所属设备的紧凑展示别名（仅多设备混排态下展示）。 */
  readonly deviceAlias?: string;
  /** 会话所属设备的 8 档语义色标识（仅通过 `resolveDeviceColorTone` 映射 CSS 变量）。 */
  readonly deviceColorToken?: DeviceColorId;
  /** 是否在次行元数据区展示设备微标（仅 `viewScope === 'all'` 且活跃/可见设备 `> 1` 时为 `true`）。 */
  readonly showDeviceBadge?: boolean;
  /** 所属远端设备是否暂时断连或处于重连缓存态（保留最近会话并温和灰显）。 */
  readonly deviceOffline?: boolean;
  /** 所属远端设备是否正在自动重连（决定离线缓存标签文案）。 */
  readonly deviceReconnecting?: boolean;
  /** 是否禁用详情悬浮卡（用于控制原生 `title` 兜底显示）。 */
  readonly hoverCardDisabled: boolean;
  /** 可选：在所属分组内的 0-based 序号（供拍平虚拟列表下的 FLIP 编排精确识别同组重排）。 */
  readonly sectionIndex?: number;
  /** 可选：预解析的规范 AI 品牌 ID（跳过滚动热路径的重复 `resolveAiBrandId` 推断）。 */
  readonly agentBrandId?: AiBrandId | null;
  /** 可选：预解析的智能体品牌标识标量（传入后无需传递 `harnesses` 数组，阻断心跳重渲击穿 `React.memo`）。 */
  readonly agentProviderId?: string;
  /** 可选：预解析的智能体图标键标量。 */
  readonly agentIconKey?: string;
  /** 可选：预解析的智能体可读标签标量。 */
  readonly agentLabel?: string;
  /** 可选兼容：当前节点已探测的智能体引擎列表（未传预解析标量时回退查找）。 */
  readonly harnesses?: readonly HarnessInfo__Output[];
  /** 是否挂载行尾快捷操作区（默认 `true` 兼容独立渲染；虚拟列表内仅对当前唯一悬停/聚焦/菜单行置 `true`）。 */
  readonly hoverActionsMounted?: boolean;
  /** 是否强制保持行尾快捷操作区可见（如上下文菜单正对该行展开期间）。 */
  readonly actionsActive?: boolean;
  /** 当前行是否正作为侧栏拖拽源处于原位淡化占位态。 */
  readonly isDragSource?: boolean;
  /** 当前拖拽源是否已拖出置顶区进入「取消置顶」预览态（进一步柔隐原占位槽）。 */
  readonly dragSourceUnpinning?: boolean;
  /** 可选：父级预取的静态文案快照（零行级 `t()` 调用）。 */
  readonly strings?: SidebarRowStaticStrings;
  /** 将行间高亮滑板移动至目标 DOM 节点。 */
  readonly onHoverTarget: (target: HTMLElement | null) => void;
  /** 可选：基于虚拟列表预计算顶部偏移的 O(1) 悬停滑板定位回调（免 `target.getBoundingClientRect()`）。 */
  readonly onHoverRowOffset?: (top: number, target: HTMLElement, scopedKey?: string) => void;
  /** 单击选中会话回调（第二参数为多设备精确归属节点 ID，兼容单参数调用）。 */
  readonly onSelectSession: (session: SessionSummary__Output, nodeId?: string) => void;
  /** 双击进入行内重命名回调。 */
  readonly onStartInlineRename: (event: React.MouseEvent, session: SessionSummary__Output) => void;
  /** 提交行内重命名回调。 */
  readonly onCommitInlineRename: (
    sessionId: string,
    initialTitle: string,
    nextTitle: string,
  ) => Promise<void>;
  /** 取消行内重命名回调。 */
  readonly onCancelInlineRename: () => void;
  /** 右键弹出上下文菜单回调。 */
  readonly onRowContextMenu: (event: React.MouseEvent, session: SessionSummary__Output) => void;
  /** 快捷标记已读按钮回调。 */
  readonly onQuickMarkRead: (event: React.MouseEvent, session: SessionSummary__Output) => void;
  /** 快捷置顶切换按钮回调。 */
  readonly onQuickPinToggle: (event: React.MouseEvent, sessionId: string) => void;
  /** 更多操作按钮弹出上下文菜单回调。 */
  readonly onOpenContextMenuFromButton: (
    event: React.MouseEvent<HTMLButtonElement>,
    session: SessionSummary__Output,
  ) => void;
  /** 可选：来自父级 `useAppTranslation('nav')` 的稳定翻译函数（随语种切换更新引用）。 */
  readonly t?: (key: string, options?: Record<string, unknown>) => string;
}

// ==============================
// 导出记忆化单行会话组件
// ==============================

/**
 * `[Renderer]` 侧边栏单条会话卡片行，经 `React.memo` 隔离非目标行渲染开销。
 */
export const SidebarSessionRow = React.memo(function SidebarSessionRow({
  session,
  sectionId,
  displayTitle,
  titleSwapFrom = null,
  tagTransition,
  editDiffAdditions,
  editDiffDeletions,
  editDiffFiles,
  editDiffTransition = null,
  indicator,
  exitingSpineTone = null,
  useFloatingActivePlate = false,
  isPinned,
  mountBadgeLabel,
  mountBadgeKind = 'project',
  activeSubSessionCount,
  relativeTimeLabel,
  isActive,
  isArchiving,
  isEditing,
  editingInitialTitle,
  isSavingRename,
  bgBrowserControlState,
  effectiveForegroundPhase,
  hasBackgroundTaskRunning,
  nodeId,
  scopedKey,
  rowKey,
  virtualTop,
  deviceAlias,
  deviceColorToken,
  showDeviceBadge = false,
  deviceOffline = false,
  deviceReconnecting = false,
  hoverCardDisabled,
  sectionIndex,
  agentBrandId,
  agentProviderId,
  agentIconKey,
  agentLabel: precomputedAgentLabel,
  harnesses,
  hoverActionsMounted = true,
  actionsActive = false,
  isDragSource = false,
  dragSourceUnpinning = false,
  strings,
  onHoverTarget,
  onHoverRowOffset,
  onSelectSession,
  onStartInlineRename,
  onCommitInlineRename,
  onCancelInlineRename,
  onRowContextMenu,
  onQuickMarkRead,
  onQuickPinToggle,
  onOpenContextMenuFromButton,
  t = defaultNavTranslate,
}: SidebarSessionRowProps) {
  const resolvedForegroundPhase =
    effectiveForegroundPhase &&
    effectiveForegroundPhase !== 'SESSION_FOREGROUND_PHASE_UNSPECIFIED'
      ? effectiveForegroundPhase
      : session.foregroundPhase;
  const isWaitingAsync =
    resolvedForegroundPhase === 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC' ||
    String(resolvedForegroundPhase ?? '') === '4';
  const effectiveHasBackgroundRunning =
    hasBackgroundTaskRunning ?? (isWaitingAsync || activeSubSessionCount > 0);
  const showBackgroundIndicator =
    effectiveHasBackgroundRunning &&
    !isArchiving &&
    !isEditing &&
    !isDragSource &&
    !deviceOffline &&
    indicator !== 'approval_needed' &&
    indicator !== 'failed';
  const spineTone =
    indicator === 'approval_needed'
      ? 'amber'
      : indicator === 'failed'
        ? 'destructive'
        : indicator === 'running'
          ? 'primary'
          : indicator === 'unread'
            ? 'done'
            : 'none';
  const tags = session.tags ?? [];
  const hasSidebarTagPresence = tags.length > 0 || Boolean(tagTransition);
  const shouldRenderSidebarTagStack = hasSidebarTagPresence || tagTransition === undefined;

  // O(1) 纯算术推导未提交编辑差异档位与联合右槽最小保底宽（零 Hook、零 ResizeObserver，design/0098 §7.3）
  const rawEditDiffAdd =
    editDiffAdditions !== undefined ? editDiffAdditions : (session.editDiff?.additions ?? 0);
  const rawEditDiffDel =
    editDiffDeletions !== undefined ? editDiffDeletions : (session.editDiff?.deletions ?? 0);
  const safeEditDiffAdd =
    Number.isFinite(rawEditDiffAdd) && rawEditDiffAdd > 0 ? Math.trunc(rawEditDiffAdd) : 0;
  const safeEditDiffDel =
    Number.isFinite(rawEditDiffDel) && rawEditDiffDel > 0 ? Math.trunc(rawEditDiffDel) : 0;
  const isEditDiffExiting =
    safeEditDiffAdd === 0 && safeEditDiffDel === 0 && editDiffTransition?.kind === 'diff-exit';
  const hasEditDiffPresence = safeEditDiffAdd > 0 || safeEditDiffDel > 0 || isEditDiffExiting;
  const effectiveDiffAdd = isEditDiffExiting
    ? Math.max(0, Math.trunc(editDiffTransition.prevAdditions))
    : editDiffTransition?.kind === 'diff-update'
      ? Math.max(safeEditDiffAdd, Math.max(0, Math.trunc(editDiffTransition.prevAdditions)))
      : safeEditDiffAdd;
  const effectiveDiffDel = isEditDiffExiting
    ? Math.max(0, Math.trunc(editDiffTransition.prevDeletions))
    : editDiffTransition?.kind === 'diff-update'
      ? Math.max(safeEditDiffDel, Math.max(0, Math.trunc(editDiffTransition.prevDeletions)))
      : safeEditDiffDel;
  const diffChars =
    (effectiveDiffAdd > 0 ? formatCompactDiffCount(effectiveDiffAdd).length + 1 : 0) +
    (effectiveDiffDel > 0 ? formatCompactDiffCount(effectiveDiffDel).length + 1 : 0);
  const diffTier: 'none' | 'compact' | 'medium' | 'wide' =
    diffChars === 0
      ? 'none'
      : diffChars <= 4
        ? 'compact'
        : diffChars <= 7
          ? 'medium'
          : 'wide';
  const diffMinPx =
    diffChars > 0
      ? Math.ceil(diffChars * 6.5 + (effectiveDiffAdd > 0 && effectiveDiffDel > 0 ? 4 : 0))
      : 0;
  const visibleTagLayers = !hasSidebarTagPresence
    ? 0
    : Math.min(
        3,
        tagTransition?.kind === 'tag-remove-all'
          ? tagTransition.prevItems.length
          : tags.length > 0
            ? tags.length
            : (tagTransition?.nextItems.length ?? 0),
      );
  const tagMinPx =
    visibleTagLayers >= 3
      ? 26
      : visibleTagLayers === 2
        ? 22
        : visibleTagLayers === 1
          ? 18
          : 0;
  const rightSlotMinWidthPx =
    diffMinPx + (diffMinPx > 0 && tagMinPx > 0 ? 6 : 0) + tagMinPx;
  const hasRightSlotPresence = hasEditDiffPresence || hasSidebarTagPresence;
  const editDiffAriaLabel =
    safeEditDiffAdd > 0 && safeEditDiffDel > 0
      ? t('sidebar.sessionRow.editDiffAria', {
          added: safeEditDiffAdd,
          removed: safeEditDiffDel,
        })
      : safeEditDiffAdd > 0
        ? t('sidebar.sessionRow.editDiffAddedOnlyAria', { added: safeEditDiffAdd })
        : safeEditDiffDel > 0
          ? t('sidebar.sessionRow.editDiffRemovedOnlyAria', { removed: safeEditDiffDel })
          : undefined;
  void editDiffFiles;
  const sessionProviderId = (session.providerId || '').trim();
  const matchedHarness =
    precomputedAgentLabel !== undefined
      ? null
      : (sessionProviderId
          ? harnesses?.find((h) => (h.id || '').trim().toLowerCase() === sessionProviderId.toLowerCase()) ??
            null
          : null) ??
        (session.harnessKind &&
        session.harnessKind !== 'HARNESS_KIND_ACP' &&
        session.harnessKind !== 'HARNESS_KIND_UNSPECIFIED'
          ? harnesses?.find((h) => h.kind === session.harnessKind) ?? null
          : null);
  const resolvedAgentProviderId = agentProviderId ?? (sessionProviderId || matchedHarness?.id);
  const resolvedAgentIconKey = agentIconKey ?? matchedHarness?.iconKey;
  const agentLabel =
    precomputedAgentLabel ?? formatAgentDisplayLabel(session.harnessKind, harnesses ?? [], sessionProviderId);
  const deviceTone =
    showDeviceBadge && deviceAlias ? resolveDeviceColorTone(deviceColorToken) : null;
  const offlineBadgeLabel = deviceOffline
    ? deviceReconnecting
      ? (strings?.reconnectingBadge ?? t('sidebar.deviceSwitcher.reconnectingBadge'))
      : (strings?.cachedOfflineHint ?? t('sidebar.deviceSwitcher.cachedOfflineHint'))
    : null;
  const isEmphasized =
    isActive ||
    indicator === 'approval_needed' ||
    indicator === 'failed' ||
    indicator === 'unread';
  const titleClassName = isEmphasized ? TITLE_EMPHASIZED_CLASS : TITLE_NORMAL_CLASS;
  const editTitleAria = strings?.editTitleAria ?? t('sidebar.sessionRow.editTitleAria');
  const pinnedLabel = strings?.pinned ?? t('sidebar.sessionRow.pinned');

  const cardContent = (
    <>
      {/* 左侧 2.5px 绝对定位语义书脊色：idle 历史行短路为 null，仅活跃/离场淡出态挂载（BUG 0191）；SubAgent/WAITING_ASYNC 进行中同样维持进行态书脊 */}
      {spineTone !== 'none' || exitingSpineTone ? (
        <StatusSpine
          data-slot="session-status-spine"
          data-indicator={indicator}
          data-waiting-async={isWaitingAsync ? 'true' : undefined}
          tone={spineTone}
          exitingTone={exitingSpineTone}
          pulse={indicator === 'running'}
        />
      ) : null}

      {/* 第 1 行：左上 Agent 品牌标 + 对话标题（编辑态展开整行输入） | 右上 归档中 Loading 或 置顶 Pin + 静默相对时间 */}
      <div className="flex h-[18px] w-full items-center justify-between gap-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <span
            data-slot="session-agent-badge"
            data-harness-kind={session.harnessKind}
            title={hoverCardDisabled ? agentLabel : undefined}
            aria-label={agentLabel}
            className="inline-flex shrink-0 items-center justify-center text-muted-foreground"
          >
            <HarnessBrandIcon
              kind={session.harnessKind}
              providerId={resolvedAgentProviderId}
              iconKey={resolvedAgentIconKey}
              resolvedBrandId={agentBrandId}
              size={14}
              variant="color"
            />
          </span>
          {isEditing ? (
            <InlineTitleEditor
              key={session.sessionId}
              initialValue={editingInitialTitle}
              maxLength={MAX_SESSION_TITLE_LENGTH}
              disabled={isSavingRename}
              dataSlot="sidebar-session-title-input"
              ariaLabel={editTitleAria}
              onCommit={(nextTitle) =>
                onCommitInlineRename(session.sessionId, editingInitialTitle, nextTitle)
              }
              onCancel={onCancelInlineRename}
              className="flex-1"
              inputClassName="-my-[2px] h-[22px] rounded-sm px-1.5 py-0 text-[13px] font-medium leading-[18px]"
            />
          ) : titleSwapFrom !== null && titleSwapFrom !== displayTitle ? (
            <BlurSwapText
              text={displayTitle}
              initialPreviousText={titleSwapFrom}
              crossfade
              dataSlot="sidebar-session-title"
              className={titleClassName}
            />
          ) : (
            <span data-slot="sidebar-session-title" className={titleClassName}>
              {displayTitle}
            </span>
          )}
        </div>

        {isEditing ? null : isArchiving ? (
          <span
            data-slot="session-archiving-indicator"
            className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-medium text-emphasis"
          >
            <Loader2 className="size-3 animate-spin" strokeWidth={2} aria-hidden="true" />
            <span>{strings?.archiving ?? t('sidebar.sessionRow.archiving')}</span>
          </span>
        ) : (
          <span
            data-slot="session-meta-time"
            className={indicator === 'unread' ? META_TIME_UNREAD_CLASS : META_TIME_BASE_CLASS}
          >
            {showBackgroundIndicator ? (
              isActive ? (
                BG_QUAD_INDICATOR_ACTIVE
              ) : (
                BG_QUAD_INDICATOR_IDLE
              )
            ) : (
              <span className="session-row-time font-mono text-[10.5px] text-muted-foreground/75 tabular">
                {relativeTimeLabel}
              </span>
            )}

            {isPinned ? (
              <span
                data-slot="session-pin-indicator"
                className="session-row-pin inline-flex size-5 shrink-0 items-center justify-center text-emphasis/90"
                title={hoverCardDisabled ? pinnedLabel : undefined}
                aria-label={pinnedLabel}
              >
                <Pin className="size-3" strokeWidth={1.75} />
              </span>
            ) : null}
          </span>
        )}
      </div>

      {/* 第 2 行：左下项目胶囊或无底色自由对话（+ 子任务）| 右下联合槽：[+N -M] 紧贴限宽自适应 Tag 堆叠 */}
      <div className="flex h-[17px] w-full items-center gap-2">
        <div
          className={
            hasRightSlotPresence
              ? 'flex min-w-0 shrink items-center gap-1.5 overflow-hidden'
              : 'flex min-w-0 flex-1 items-center gap-1.5'
          }
        >
          {mountBadgeLabel ? (
            <span
              data-slot="session-mount-badge"
              data-mount-kind={mountBadgeKind}
              className={
                mountBadgeKind === 'extra'
                  ? 'inline-flex h-[17px] shrink-0 items-center gap-0.5 rounded-sm border border-sidebar-border/80 bg-foreground/[0.045] px-1.5 font-mono text-[10.5px] leading-none text-muted-foreground tabular'
                  : 'inline-flex h-[17px] min-w-[38px] max-w-[138px] items-center gap-1 truncate rounded-sm border border-sidebar-border/80 bg-foreground/[0.045] px-1.5 font-mono text-[10.5px] leading-none text-sidebar-foreground'
              }
            >
              {mountBadgeKind === 'workspace' ? (
                <Folders className="size-[11px] shrink-0 text-emphasis/90" strokeWidth={1.75} />
              ) : mountBadgeKind === 'extra' ? (
                <FolderGit2 className="size-[10.5px] shrink-0 text-muted-foreground/85" strokeWidth={1.75} />
              ) : (
                <FolderGit2 className="size-[11px] shrink-0 text-emphasis/90" strokeWidth={1.75} />
              )}
              <span className="truncate">{mountBadgeLabel}</span>
            </span>
          ) : mountBadgeKind === 'hidden' ? null : (
            <span
              data-slot="session-free-badge"
              className="inline-flex h-[17px] min-w-0 items-center gap-1 whitespace-nowrap text-[11px] leading-none text-muted-foreground/75"
            >
              <MessageSquare className="size-[11px] shrink-0 opacity-75" strokeWidth={1.75} />
              <span className="truncate">{strings?.freeChat ?? t('sidebar.sessionRow.freeChat')}</span>
            </span>
          )}

          {showDeviceBadge && deviceAlias && deviceTone ? (
            <span
              data-slot="session-device-badge"
              data-device-node-id={nodeId}
              title={hoverCardDisabled ? deviceAlias : undefined}
              className="inline-flex h-[17px] min-w-[28px] max-w-[82px] shrink items-center gap-1 text-[10.5px] leading-none text-muted-foreground"
            >
              <span
                data-slot="session-device-dot"
                aria-hidden="true"
                style={{ backgroundColor: deviceTone.dotColor }}
                className={deviceOffline ? DEVICE_DOT_OFFLINE_CLASS : DEVICE_DOT_CLASS}
              />
              <span className="truncate">{deviceAlias}</span>
            </span>
          ) : null}

          {offlineBadgeLabel ? (
            <span
              data-slot="session-device-offline-badge"
              data-reconnecting={deviceReconnecting ? 'true' : 'false'}
              className="inline-flex h-4 shrink-0 items-center gap-1 rounded-full bg-muted px-1.5 text-[10px] leading-none text-muted-foreground"
            >
              {deviceReconnecting ? (
                <span
                  aria-hidden="true"
                  className="size-1.5 shrink-0 rounded-full bg-amber dot-running"
                />
              ) : null}
              <span>{offlineBadgeLabel}</span>
            </span>
          ) : null}

          {activeSubSessionCount > 0 ? (
            <span
              data-slot="session-subsession-badge"
              data-active-subsessions={activeSubSessionCount}
              className="inline-flex h-4 shrink-0 items-center gap-0.5 rounded-full bg-muted px-1.5 font-mono text-[10px] leading-none text-muted-foreground tabular"
              title={
                hoverCardDisabled
                  ? t('sidebar.sessionRow.activeSubSessions', { count: activeSubSessionCount })
                  : undefined
              }
              aria-label={t('sidebar.sessionRow.activeSubSessions', {
                count: activeSubSessionCount,
              })}
            >
              <GitBranch className="size-2.5 shrink-0 opacity-80" strokeWidth={1.75} />
              <span>{activeSubSessionCount}</span>
            </span>
          ) : null}

          {bgBrowserControlState ? (
            <span
              data-slot="session-browser-control-badge"
              data-browser-control-state={bgBrowserControlState}
              className={
                bgBrowserControlState === 'paused_by_human'
                  ? BROWSER_BADGE_PAUSED_CLASS
                  : bgBrowserControlState === 'agent_standby'
                    ? BROWSER_BADGE_STANDBY_CLASS
                    : BROWSER_BADGE_ACTIVE_CLASS
              }
              title={
                bgBrowserControlState === 'paused_by_human'
                  ? (strings?.browserPausedTitle ?? t('sidebar.sessionRow.browserPausedTitle'))
                  : bgBrowserControlState === 'agent_standby'
                    ? (strings?.browserStandbyTitle ?? t('sidebar.sessionRow.browserStandbyTitle'))
                    : (strings?.browserActiveTitle ?? t('sidebar.sessionRow.browserActiveTitle'))
              }
              aria-label={
                bgBrowserControlState === 'paused_by_human'
                  ? (strings?.browserPausedAria ?? t('sidebar.sessionRow.browserPausedAria'))
                  : bgBrowserControlState === 'agent_standby'
                    ? (strings?.browserStandbyAria ?? t('sidebar.sessionRow.browserStandbyAria'))
                    : (strings?.browserActiveAria ?? t('sidebar.sessionRow.browserActiveAria'))
              }
            >
              <Globe className="size-2.5 shrink-0" strokeWidth={1.85} aria-hidden="true" />
              <span>
                {bgBrowserControlState === 'paused_by_human'
                  ? (strings?.browserPausedBadge ?? t('sidebar.sessionRow.browserPausedBadge'))
                  : bgBrowserControlState === 'agent_standby'
                    ? (strings?.browserStandbyBadge ?? t('sidebar.sessionRow.browserStandbyBadge'))
                    : (strings?.browserActiveBadge ?? t('sidebar.sessionRow.browserActiveBadge'))}
              </span>
            </span>
          ) : null}
        </div>

        {hasRightSlotPresence ? (
          <div
            data-slot="session-sidebar-right-slot"
            data-diff-tier={diffTier}
            style={rightSlotMinWidthPx > 0 ? { minWidth: `${rightSlotMinWidthPx}px` } : undefined}
            className="verdor-sidebar-right-slot flex h-[17px] flex-1 items-center justify-end gap-1.5"
          >
            {hasEditDiffPresence ? (
              <SidebarEditDiffBadge
                additions={safeEditDiffAdd}
                deletions={safeEditDiffDel}
                transition={editDiffTransition}
                ariaLabel={editDiffAriaLabel}
                title={hoverCardDisabled ? editDiffAriaLabel : undefined}
              />
            ) : null}
            {shouldRenderSidebarTagStack ? (
              <SidebarTagStack
                tags={tags}
                transition={tagTransition}
                hoverCardDisabled={hoverCardDisabled}
                inJointSlot
              />
            ) : null}
          </div>
        ) : shouldRenderSidebarTagStack ? (
          <SidebarTagStack
            tags={tags}
            transition={tagTransition}
            hoverCardDisabled={hoverCardDisabled}
            inJointSlot
          />
        ) : null}
      </div>
    </>
  );

  const resolvedScopedKey = scopedKey || (nodeId ? `${nodeId}::${session.sessionId}` : session.sessionId);
  const resolvedRowKey = rowKey || resolvedScopedKey;

  return (
    <div
      data-slot="sidebar-session-row"
      data-session-id={session.sessionId}
      data-session-key={resolvedScopedKey}
      data-row-key={resolvedRowKey}
      data-node-id={nodeId}
      data-status-group={sectionId}
      data-section-index={sectionIndex}
      data-actions-active={actionsActive ? 'true' : undefined}
      data-bg-running={showBackgroundIndicator ? 'true' : undefined}
      data-sidebar-drag-source={isDragSource ? 'true' : undefined}
      data-sidebar-drag-unpinning={isDragSource && dragSourceUnpinning ? 'true' : undefined}
      data-hover-session-id={isArchiving || isEditing || isDragSource ? undefined : session.sessionId}
      data-hover-session-key={isArchiving || isEditing || isDragSource ? undefined : resolvedScopedKey}
      data-hover-row-key={isArchiving || isEditing || isDragSource ? undefined : resolvedRowKey}
      className="session-row group/s relative z-[2]"
      onMouseEnter={(event) => {
        if (!isArchiving && !isEditing) {
          if (onHoverRowOffset && virtualTop !== undefined) {
            onHoverRowOffset(virtualTop, event.currentTarget, resolvedRowKey);
          } else {
            onHoverTarget(event.currentTarget);
          }
        }
      }}
      onContextMenu={(event) => onRowContextMenu(event, session)}
    >
      {isEditing ? (
        <div
          role="group"
          aria-label={editTitleAria}
          data-sid={session.sessionId}
          data-status-group={sectionId}
          data-indicator={indicator}
          data-editing="true"
          data-pinned={isPinned ? 'true' : 'false'}
          data-active-subsessions={activeSubSessionCount}
          className="relative flex h-[54px] w-full flex-col justify-between rounded-lg border border-emphasis/45 bg-card p-2 text-left text-foreground shadow-xs tx-fast"
        >
          {cardContent}
        </div>
      ) : (
        <button
          type="button"
          disabled={isArchiving}
          aria-busy={isArchiving || undefined}
          aria-description={
            indicator !== 'idle'
              ? (strings?.indicators[indicator] ?? t(`sidebar.projectTree.indicators.${indicator}`))
              : undefined
          }
          onClick={(event) => {
            if (event.detail >= 2) return;
            onSelectSession(session, nodeId);
          }}
          onDoubleClick={(event) => onStartInlineRename(event, session)}
          onFocus={(event) => {
            if (!isArchiving) {
              onHoverTarget(event.currentTarget);
            }
          }}
          data-sid={session.sessionId}
          data-node-id={nodeId}
          data-active={isActive ? 'true' : undefined}
          data-status-group={sectionId}
          data-indicator={indicator}
          data-archiving={isArchiving ? 'true' : undefined}
          data-device-offline={deviceOffline ? 'true' : undefined}
          data-pinned={isPinned ? 'true' : 'false'}
          data-active-subsessions={activeSubSessionCount}
          className={resolveRowButtonClassName(
            isArchiving,
            deviceOffline,
            isActive,
            useFloatingActivePlate,
            indicator,
          )}
        >
          {cardContent}
        </button>
      )}

      {/* Hover / 键盘聚焦 / 菜单展开态右上角快捷操作按钮组（滚动期虚拟列表内严格 0 挂载，BUG 0191） */}
      {!isArchiving && !isEditing && hoverActionsMounted ? (
        <SessionRowHoverActions
          session={session}
          indicator={indicator}
          isPinned={isPinned}
          hideActivePinIcon={isPinned}
          nodeId={nodeId}
          markReadLabel={strings?.markRead ?? t('sidebar.sessionRow.markRead')}
          pinLabel={strings?.pin ?? t('sidebar.sessionRow.pin')}
          unpinLabel={strings?.unpin ?? t('sidebar.sessionRow.unpin')}
          moreActionsLabel={strings?.moreActions ?? t('sidebar.sessionRow.moreActions')}
          onQuickMarkRead={onQuickMarkRead}
          onQuickPinToggle={onQuickPinToggle}
          onOpenContextMenuFromButton={onOpenContextMenuFromButton}
        />
      ) : null}
    </div>
  );
});
SidebarSessionRow.displayName = 'SidebarSessionRow';
