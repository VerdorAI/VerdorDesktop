import * as React from 'react';
import type {
  ApprovalDecisionKind,
  PendingApproval__Output,
  SendSessionCommandResponse__Output,
} from '@shared/types/index';
import { useChatStageWidth } from '@/app/layout/chatStageWidth';
import { DockedRim } from '@/components/ui/docked-rim';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { ApprovalItem } from './ApprovalItem';
import { isAskUserQuestionToolName } from './askQuestion';

// ==============================
// 导出属性契约与兼容重导出
// ==============================

export { extractApprovalPreview, type ApprovalPreview } from './approvalPreview';

/**
 * {@link ApprovalDock} 组件的输入属性。
 */
export interface ApprovalDockProps {
  /**
   * 显式传入的待审批请求列表（受控覆盖）。
   * 未传入时默认订阅 `useSessionStore` 中当前活跃会话的 `view.pendingApprovals`。
   */
  approvals?: readonly PendingApproval__Output[];
  /**
   * 展示形态模式：
   * - `'rim'`：复用 {@link DockedRim} 贴合于 `ComposerBar` 输入卡片顶沿的融合式顶沿托盘（`workRimSlot`，无外层缝隙，与 `DockedPlanRimBar`/`WorkRimBar` 同源家族语言）；
   * - `'dock'`：脱离输入舱时的独立停靠面板渲染。
   *
   * 全部权限审批严禁内联插入对话时间轴正文，统一收口于输入舱顶沿或独立停靠位。
   *
   * @defaultValue 'rim'
   */
  variant?: 'rim' | 'dock';
  /**
   * 是否为当前列表首条未决审批启用全局键盘快捷键（`Mod+Enter` 允许、`Escape` 拒绝）。
   * 当焦点位于 `<textarea>`、`<input>` 或 `contentEditable` 元素内时自动让位输入而不拦截。
   *
   * @defaultValue true
   */
  enableShortcuts?: boolean;
  /**
   * 自定义审批提交处理函数。
   * 未提供时默认调用 `useSessionStore.getState().resolveApproval` 向 Daemon 提交仲裁。
   */
  onResolve?: (
    approvalId: string,
    decision: ApprovalDecisionKind,
    options?: { updatedInputJson?: string; reason?: string; selectedValue?: string },
  ) => Promise<unknown>;
  /** 可选「暂时收起」回调（仅当待审批包含 Ask 交互问答且处于 `variant="rim"` 时透传给问答卡片顶栏）。 */
  onCollapseAsk?: () => void;
  /**
   * 是否以纯内容模式渲染（仅在 `variant="rim"` 时生效）：
   * 为 `true` 时不自行包裹 {@link DockedRim} 外壳，交由 `ComposerBar` 一体化共享顶沿托盘壳体统一承载（`BUG 0129`）。
   *
   * @defaultValue false
   */
  bare?: boolean;
  /** 附加到最外层容器的自定义样式类名。 */
  className?: string;
}

// ==============================
// 导出审批容器组件
// ==============================

/**
 * `[Renderer]` 渲染待审批权限请求列表并协调本端/远端 First-Decision-Wins 原位收敛动效。
 *
 * @remarks
 * 全部权限审批统一呈现于 `ComposerBar` 顶沿融合式 `DockedRim` 托盘（`variant="rim"`，默认）或独立停靠位
 * （`variant="dock"`），绝不内联插进对话时间轴正文打断阅读流。当本地提交裁决或检测到远端客户端抢先仲裁
 * （条目从 `pendingApprovals` 移除且时间轴出现对应 `approval_resolved` 项）时，动作面板会在
 * 150ms 内淡出缩收，并交接给时间轴中的单行 `ApprovalResolvedBanner` 历史记录；当动画模式为 `'off'` 或
 * 窗口不可见时立即跳过过渡。组件内部维护的所有收敛定时器均会在卸载时统一清理。
 *
 * @param props - 组件属性，参见 {@link ApprovalDockProps}
 * @returns 渲染后的审批列表节点；当无待审批及收敛中条目时返回 `null`
 */
export function ApprovalDock({
  approvals: propApprovals,
  variant = 'rim',
  enableShortcuts = true,
  onResolve,
  onCollapseAsk,
  bare = false,
  className,
}: ApprovalDockProps) {
  const storeApprovals = useSessionStore((s) => s.view.pendingApprovals);
  const storeResolveApproval = useSessionStore((s) => s.resolveApproval);

  const activeApprovals = propApprovals ?? storeApprovals;

  const handleDecide = React.useCallback(
    async (
      approval: PendingApproval__Output,
      decision: ApprovalDecisionKind,
      options?: { updatedInputJson?: string; reason?: string; selectedValue?: string },
    ): Promise<SendSessionCommandResponse__Output | null | void> => {
      if (onResolve) {
        const res = await onResolve(approval.approvalId, decision, options);
        return (res ?? undefined) as SendSessionCommandResponse__Output | null | void;
      }
      return storeResolveApproval(approval.approvalId, decision, options);
    },
    [onResolve, storeResolveApproval],
  );

  // 为首条待审批请求注册全局键盘快捷键；焦点位于可编辑控件或交互问答卡内时不劫持输入按键。
  React.useEffect(() => {
    if (!enableShortcuts || activeApprovals.length === 0) return;
    const primary = activeApprovals[0];
    if (!primary) return;
    if (isAskUserQuestionToolName(primary.toolName)) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // 上层弹窗/命令面板已消费事件或存在全屏模态遮罩时，暂停后台审批快捷键，避免按 Escape 关闭弹窗时误拒审批。
      if (e.defaultPrevented) return;
      const uiState = useUiStore.getState();
      if (
        uiState.modalOpenCount > 0 ||
        uiState.commandPaletteOpen ||
        uiState.diagnosticsModalOpen ||
        uiState.settingsModalOpen
      ) {
        return;
      }

      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'TEXTAREA' ||
          target.tagName === 'INPUT' ||
          target.isContentEditable);
      if (isEditable) return;

      const interactionKind = (primary.interactionKind || '').trim().toLowerCase();
      const requiresStructuredValue =
        interactionKind === 'select' ||
        interactionKind === 'input' ||
        interactionKind === 'editor';

      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !requiresStructuredValue) {
        e.preventDefault();
        void handleDecide(primary, 'APPROVAL_DECISION_KIND_ALLOW');
      } else if (e.key === 'Escape') {
        e.preventDefault();
        void handleDecide(primary, 'APPROVAL_DECISION_KIND_DENY');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeApprovals, enableShortcuts, handleDecide]);

  const { maxWidthStyle } = useChatStageWidth();

  if (activeApprovals.length === 0) return null;

  if (variant === 'dock') {
    return (
      <div
        data-slot="approval-dock"
        style={maxWidthStyle}
        className={cn('mx-auto w-full space-y-2.5 px-6 pb-2', className)}
      >
        {activeApprovals.map((approval, idx) => (
          <ApprovalItem
            key={approval.approvalId}
            approval={approval}
            variant="dock"
            showConnector={false}
            isPrimaryShortcutTarget={enableShortcuts && idx === 0}
            onDecide={handleDecide}
          />
        ))}
      </div>
    );
  }

  const hasAskQuestion = activeApprovals.some((item) => isAskUserQuestionToolName(item.toolName));
  const isSingleAskQuestion = activeApprovals.length === 1 && hasAskQuestion;

  const rimInnerList = (
    <div
      className={cn(
        isSingleAskQuestion
          ? 'flex min-h-0 flex-1 flex-col'
          : hasAskQuestion
            ? 'verdor-floating-scrollbar min-h-0 flex-1 divide-y divide-border/60 overflow-y-auto overscroll-contain'
            : 'max-h-[340px] divide-y divide-border/60 overflow-y-auto',
        bare && className,
      )}
    >
      {activeApprovals.map((approval, idx) => (
        <ApprovalItem
          key={approval.approvalId}
          approval={approval}
          variant="rim"
          showConnector={false}
          isPrimaryShortcutTarget={enableShortcuts && idx === 0}
          onCollapseAsk={onCollapseAsk}
          onDecide={handleDecide}
        />
      ))}
    </div>
  );

  if (bare) {
    return rimInnerList;
  }

  return (
    <DockedRim
      tone={hasAskQuestion ? 'default' : 'amber'}
      surface={hasAskQuestion ? 'glass' : 'default'}
      data-slot="approval-rim-dock"
      data-approval-count={activeApprovals.length}
      data-ask-floating={hasAskQuestion ? 'true' : undefined}
      className={cn(
        hasAskQuestion && 'flex max-h-[min(66dvh,calc(100dvh-176px))] flex-col overflow-hidden',
        className,
      )}
    >
      {rimInnerList}
    </DockedRim>
  );
}
