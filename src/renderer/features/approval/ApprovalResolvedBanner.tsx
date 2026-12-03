import * as React from 'react';
import { Check, ShieldCheck, X } from 'lucide-react';
import type { ApprovalResolvedBannerItem } from '@/entities/timeline/index';
import { useConnectionStore } from '@/stores/connection.store';
import { cn } from '@/lib/utils';

// ==============================
// 导出属性契约与裁决判定辅助
// ==============================

/**
 * {@link ApprovalResolvedBanner} 组件的输入属性。
 */
export interface ApprovalResolvedBannerProps {
  /** 已完成仲裁的审批结果时间轴数据条目。 */
  item: ApprovalResolvedBannerItem;
  /** 可选的关联命令或工具目标摘要文本，展示于裁决动词右侧。 */
  targetLabel?: string;
  /**
   * 视觉定位变体：
   * - `'timeline'`：作为 `ActivityTimeline` 内联节点渲染，携带左侧 1px 引导竖线；
   * - `'banner'`：作为独立的单行轻量状态条渲染（带有 `role="status"`）。
   *
   * @defaultValue 'timeline'
   */
  variant?: 'timeline' | 'banner';
  /**
   * 是否在左侧图标下方继续绘制垂直 1px 连接线（仅 `variant="timeline"` 生效）。
   *
   * @defaultValue false
   */
  showConnector?: boolean;
  /** 附加到最外层节点的样式类名。 */
  className?: string;
}

/**
 * 判断审批裁决类型是否属于“允许”分支（含单次允许与始终允许）。
 *
 * @remarks
 * 兼容 gRPC Proto 枚举字符串形式与底层数字枚举值（`1` / `2`）。
 *
 * @param decision - 审批裁决枚举字符串、数字代码或 `undefined`
 * @returns 允许执行时返回 `true`，拒绝或未定义时返回 `false`
 */
export function isApprovalAllowed(decision: string | number | undefined): boolean {
  return (
    decision === 'APPROVAL_DECISION_KIND_ALLOW' ||
    decision === 'APPROVAL_DECISION_KIND_ALLOW_ALWAYS' ||
    decision === 1 ||
    decision === 2
  );
}

/**
 * 判断审批裁决是否为“本会话始终允许”。
 *
 * @param decision - 审批裁决枚举字符串、数字代码或 `undefined`
 * @returns 属于始终允许枚举（字符串 `'APPROVAL_DECISION_KIND_ALLOW_ALWAYS'` 或数字 `2`）时返回 `true`
 */
export function isApprovalAlwaysAllowed(decision: string | number | undefined): boolean {
  return decision === 'APPROVAL_DECISION_KIND_ALLOW_ALWAYS' || decision === 2;
}

/**
 * 将仲裁客户端标识规范化为面向界面的友好端名，并区分本端与远端客户端。
 *
 * @param clientId - 实际提交审批裁决的客户端 ID（空字符串视为本端默认回退）
 * @param localClientId - 当前登录桌面端实例持有的客户端 ID，用于精准比对是否为本端
 * @returns 包含可读标签文本与 `isLocal` 标识的对象
 */
export function formatClientLabel(clientId: string, localClientId?: string): {
  label: string;
  isLocal: boolean;
} {
  const trimmed = (clientId || '').trim();
  if (!trimmed || (localClientId && trimmed === localClientId)) {
    return { label: '本端', isLocal: true };
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes('cli')) {
    return { label: 'ZephyrCLI', isLocal: false };
  }
  if (lower.includes('mobile') || lower.includes('ios') || lower.includes('android') || lower.includes('ohos')) {
    return { label: 'ZephyrMobile', isLocal: false };
  }
  if (lower.includes('web')) {
    return { label: 'ZephyrWeb', isLocal: false };
  }
  if (lower.includes('desktop')) {
    return { label: '其他桌面端', isLocal: false };
  }
  return { label: trimmed, isLocal: false };
}

/**
 * 结合审批裁决与仲裁客户端身份，生成用于收敛行展示的中文状态动词与远端标签。
 *
 * @param decision - 审批裁决类型（字符串或数字枚举）
 * @param resolvedByClientId - 触发仲裁的客户端标识
 * @param localClientId - 当前本端连接的客户端标识，用于识别是否为远端抢先仲裁
 * @returns 包含裁决文本 `verb`、是否允许 `allowed`、是否远端仲裁 `isRemote` 及远端端 ID `clientTag`
 */
export function buildApprovalVerdictLabel(
  decision: string | number | undefined,
  resolvedByClientId: string,
  localClientId?: string,
): {
  verb: string;
  allowed: boolean;
  isRemote: boolean;
  clientTag: string | null;
} {
  const allowed = isApprovalAllowed(decision);
  const always = isApprovalAlwaysAllowed(decision);
  const { label, isLocal } = formatClientLabel(resolvedByClientId, localClientId);

  if (!isLocal) {
    return {
      verb: allowed ? `已由 ${label} 批准` : `已由 ${label} 拒绝`,
      allowed,
      isRemote: true,
      clientTag: resolvedByClientId || null,
    };
  }

  return {
    verb: allowed ? (always ? '已始终允许' : '已允许') : '已拒绝',
    allowed,
    isRemote: false,
    clientTag: null,
  };
}

// ==============================
// 导出已裁决收敛视图组件
// ==============================

/**
 * `[Renderer]` 展示跨端 First-Decision-Wins 审批已裁决结果的单行收敛节点。
 *
 * @remarks
 * 从 `useConnectionStore` 读取当前客户端 `clientId` 以区分本端裁决与 CLI / 移动端 / Web 端的
 * 远端仲裁。`'timeline'` 变体使用 `role="listitem"` 融入时间轴序列，`'banner'` 变体则使用
 * `role="status"` 作为独立横幅展示。
 */
export const ApprovalResolvedBanner = React.memo(function ApprovalResolvedBanner({
  item,
  targetLabel,
  variant = 'timeline',
  showConnector = false,
  className,
}: ApprovalResolvedBannerProps) {
  const localClientId = useConnectionStore((s) => s.connection.clientId);
  const verdict = buildApprovalVerdictLabel(
    item.decision,
    item.resolvedByClientId,
    localClientId,
  );

  const iconNode = verdict.allowed ? (
    verdict.isRemote ? (
      <ShieldCheck className="size-3.5 text-primary" strokeWidth={1.75} />
    ) : (
      <Check className="size-3.5 text-primary" strokeWidth={1.75} />
    )
  ) : (
    <X className="size-3.5 text-destructive" strokeWidth={1.75} />
  );

  const detailText =
    targetLabel ||
    item.reason ||
    (verdict.clientTag ? `仲裁端 ${verdict.clientTag}` : item.toolCallId);

  if (variant === 'banner') {
    return (
      <div
        role="status"
        data-slot="approval-resolved-banner"
        data-approval-id={item.approvalId}
        className={cn(
          'flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-1.5 text-[12.5px] text-muted-foreground',
          className,
        )}
      >
        <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
          {iconNode}
        </span>
        <span className="shrink-0 font-medium text-foreground">{verdict.verb}</span>
        {detailText ? (
          <span className="min-w-0 truncate font-mono text-[12px] text-muted-foreground">
            {detailText}
          </span>
        ) : null}
        {verdict.isRemote && verdict.clientTag && detailText !== `仲裁端 ${verdict.clientTag}` ? (
          <span className="ml-auto shrink-0 font-mono text-[11.5px] text-muted-foreground/80">
            ({verdict.clientTag})
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <div
      role="listitem"
      data-slot="approval-resolved-node"
      data-approval-id={item.approvalId}
      className={cn('flex gap-3', className)}
    >
      <div className="flex w-5 shrink-0 flex-col items-center">
        <div
          className="mt-[3px] flex size-5 items-center justify-center"
          aria-hidden="true"
        >
          {iconNode}
        </div>
        {showConnector ? <div className="my-1 w-px flex-1 bg-border" /> : null}
      </div>

      <div className={cn('min-w-0 flex-1', showConnector ? 'pb-3.5' : 'pb-0.5')}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13.5px]">
          <span className="font-medium text-foreground">{verdict.verb}</span>
          {detailText ? (
            <span className="truncate font-mono text-[12.5px] text-muted-foreground">
              {detailText}
            </span>
          ) : null}
          {verdict.isRemote && verdict.clientTag && detailText !== `仲裁端 ${verdict.clientTag}` ? (
            <span className="font-mono text-[11.5px] text-muted-foreground/75">
              ({verdict.clientTag})
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
});
