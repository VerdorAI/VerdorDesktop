import * as React from 'react';
import type { ApprovalDecisionKind, PendingApproval__Output } from '@shared/types/index';
import { DockedRim } from '@/components/ui/docked-rim';
import type { ApprovalResolvedBannerItem } from '@/entities/timeline/index';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { ApprovalItem, type ConvergingApprovalState } from './ApprovalItem';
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
   * - `'timeline'`：直接作为 `ActivityTimeline` 尾部的内联节点渲染（带左侧 1px 竖线）；
   * - `'dock'`：当审批归属于 Turn 之外时，作为输入栏上方的独立停靠面板渲染；
   * - `'rim'`：复用 {@link DockedRim} 贴合于 `ComposerBar` 输入卡片顶沿的融合式顶沿托盘（`workRimSlot`，无外层缝隙，与 `DockedPlanRimBar`/`WorkRimBar` 同源家族语言）。
   *
   * @defaultValue 'timeline'
   */
  variant?: 'timeline' | 'dock' | 'rim';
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
 * 本组件支持两种渲染定位：在时间轴尾部内联展示（`variant="timeline"`，外层通常位于 `role="list"`
 * 容器内部）或悬浮于输入区上方（`variant="dock"`）。当本地提交裁决或检测到远端客户端抢先仲裁
 * （条目从 `pendingApprovals` 移除且时间轴出现对应 `approval_resolved` 项）时，动作面板会在
 * 150ms 内淡出缩收，并就地收敛为单行 `ApprovalResolvedBanner`；当动画模式为 `'off'` 或
 * 窗口不可见时立即跳过过渡。组件内部维护的所有收敛定时器均会在卸载时统一清理。
 *
 * @param props - 组件属性，参见 {@link ApprovalDockProps}
 * @returns 渲染后的审批列表节点；当无待审批及收敛中条目时返回 `null`
 */
export function ApprovalDock({
  approvals: propApprovals,
  variant = 'timeline',
  enableShortcuts = true,
  onResolve,
  className,
}: ApprovalDockProps) {
  const storeApprovals = useSessionStore((s) => s.view.pendingApprovals);
  const storeItems = useSessionStore((s) => s.view.items);
  const storeResolveApproval = useSessionStore((s) => s.resolveApproval);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);

  const activeApprovals = propApprovals ?? storeApprovals;

  // 跟踪正处于 150ms 原位收敛动画周期内的审批项映射。
  const [convergingMap, setConvergingMap] = React.useState<
    Record<string, ConvergingApprovalState>
  >({});
  const prevApprovalsRef = React.useRef<readonly PendingApproval__Output[]>(activeApprovals);
  const timersRef = React.useRef<number[]>([]);

  React.useEffect(() => {
    return () => {
      for (const timer of timersRef.current) {
        window.clearTimeout(timer);
      }
      timersRef.current = [];
    };
  }, []);

  const scheduleConvergence = React.useCallback(
    (
      approval: PendingApproval__Output,
      decision: ApprovalDecisionKind | string,
      resolvedByClientId: string,
      reason?: string,
    ) => {
      const instant = resolvedMotionMode === 'off' || !isWindowVisible;
      const collapseMs = instant ? 0 : 150;

      setConvergingMap((prev) => ({
        ...prev,
        [approval.approvalId]: {
          approval,
          decision,
          resolvedByClientId,
          reason,
          phase: instant ? 'converged' : 'collapsing',
        },
      }));

      if (!instant) {
        const t1 = window.setTimeout(() => {
          setConvergingMap((prev) => {
            const existing = prev[approval.approvalId];
            if (!existing) return prev;
            return {
              ...prev,
              [approval.approvalId]: { ...existing, phase: 'converged' },
            };
          });
        }, collapseMs);
        timersRef.current.push(t1);
      }

      // 延迟移除本地瞬态收敛外壳，等待时间轴 reducer 写入权威 ApprovalResolvedBannerItem 后平滑交接。
      const t2 = window.setTimeout(() => {
        setConvergingMap((prev) => {
          if (!prev[approval.approvalId]) return prev;
          const next = { ...prev };
          delete next[approval.approvalId];
          return next;
        });
      }, collapseMs + 420);
      timersRef.current.push(t2);
    },
    [resolvedMotionMode, isWindowVisible],
  );

  // 监听跨端 First-Decision-Wins 仲裁导致条目从 pendingApprovals 消失的场景。
  React.useEffect(() => {
    const prevList = prevApprovalsRef.current;
    prevApprovalsRef.current = activeApprovals;

    const activeIdSet = new Set(activeApprovals.map((a) => a.approvalId));
    for (const prevApproval of prevList) {
      if (activeIdSet.has(prevApproval.approvalId)) continue;
      if (convergingMap[prevApproval.approvalId]) continue;

      const resolvedBanner = [...storeItems]
        .reverse()
        .find(
          (item): item is ApprovalResolvedBannerItem =>
            item.kind === 'approval_resolved' && item.approvalId === prevApproval.approvalId,
        );

      if (resolvedBanner) {
        scheduleConvergence(
          prevApproval,
          resolvedBanner.decision,
          resolvedBanner.resolvedByClientId,
          resolvedBanner.reason,
        );
      }
    }
  }, [activeApprovals, convergingMap, scheduleConvergence, storeItems]);

  const handleDecide = React.useCallback(
    async (
      approval: PendingApproval__Output,
      decision: ApprovalDecisionKind,
      options?: { updatedInputJson?: string; reason?: string; selectedValue?: string },
    ) => {
      if (onResolve) {
        await onResolve(approval.approvalId, decision, options);
      } else {
        await storeResolveApproval(approval.approvalId, decision, options);
      }
      scheduleConvergence(approval, decision, '', options?.reason);
    },
    [onResolve, scheduleConvergence, storeResolveApproval],
  );

  // 为首条待审批请求注册全局键盘快捷键；焦点位于可编辑控件或交互问答卡内时不劫持输入按键。
  React.useEffect(() => {
    if (!enableShortcuts || activeApprovals.length === 0) return;
    const primary = activeApprovals[0];
    if (!primary || convergingMap[primary.approvalId]) return;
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
  }, [activeApprovals, convergingMap, enableShortcuts, handleDecide]);

  // 合并当前活跃待审批项与处于过渡期的瞬态收敛项，避免交接期重复渲染。
  const combinedList = React.useMemo(() => {
    const entries: Array<{
      approval: PendingApproval__Output;
      converging?: ConvergingApprovalState;
    }> = [];
    const seen = new Set<string>();

    for (const approval of activeApprovals) {
      seen.add(approval.approvalId);
      entries.push({
        approval,
        converging: convergingMap[approval.approvalId],
      });
    }

    for (const [approvalId, conv] of Object.entries(convergingMap)) {
      if (seen.has(approvalId)) continue;
      // 在时间轴模式中若权威已裁决项已经进入 Turn 时间轴且局部动画已转入 converged，则隐藏瞬态外壳以防重行。
      const alreadyInTimeline = storeItems.some(
        (item) => item.kind === 'approval_resolved' && item.approvalId === approvalId,
      );
      if (variant === 'timeline' && alreadyInTimeline && conv.phase === 'converged') {
        continue;
      }
      entries.push({ approval: conv.approval, converging: conv });
    }

    return entries;
  }, [activeApprovals, convergingMap, storeItems, variant]);

  if (combinedList.length === 0) return null;

  if (variant === 'rim') {
    return (
      <DockedRim
        tone="amber"
        data-slot="approval-rim-dock"
        data-approval-count={combinedList.length}
        className={className}
      >
        <div className="max-h-[340px] divide-y divide-border/60 overflow-y-auto">
          {combinedList.map((entry, idx) => (
            <ApprovalItem
              key={entry.approval.approvalId}
              approval={entry.approval}
              variant="rim"
              showConnector={false}
              isPrimaryShortcutTarget={enableShortcuts && idx === 0 && !entry.converging}
              converging={entry.converging}
              onDecide={handleDecide}
            />
          ))}
        </div>
      </DockedRim>
    );
  }

  if (variant === 'dock') {
    return (
      <div
        data-slot="approval-dock"
        className={cn('mx-auto w-full max-w-[740px] space-y-2.5 px-6 pb-2', className)}
      >
        {combinedList.map((entry, idx) => (
          <ApprovalItem
            key={entry.approval.approvalId}
            approval={entry.approval}
            variant="dock"
            showConnector={false}
            isPrimaryShortcutTarget={enableShortcuts && idx === 0 && !entry.converging}
            converging={entry.converging}
            onDecide={handleDecide}
          />
        ))}
      </div>
    );
  }

  return (
    <div data-slot="approval-timeline-group" className={cn('flex flex-col', className)}>
      {combinedList.map((entry, idx) => (
        <ApprovalItem
          key={entry.approval.approvalId}
          approval={entry.approval}
          variant="timeline"
          showConnector={idx < combinedList.length - 1}
          isPrimaryShortcutTarget={enableShortcuts && idx === 0 && !entry.converging}
          converging={entry.converging}
          onDecide={handleDecide}
        />
      ))}
    </div>
  );
}
