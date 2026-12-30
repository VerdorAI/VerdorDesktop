/**
 * `[Renderer]` 跨端 `First-Decision-Wins` 已裁决审批单行收敛横幅与审计文案格式化模块。
 *
 * @remarks
 * 遵循 `design/0019`、`design/0052`（语义左轨中性图标约束）及 `spec/0007`（屏蔽 `tc_mcp_*` / UUID 等内部 ID 泄露）。
 */

import * as React from 'react';
import { Check, ShieldCheck, X } from 'lucide-react';
import { TimelineRailItem } from '@/components/ui/timeline-rail';
import type { ApprovalResolvedBannerItem } from '@/entities/timeline/index';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useConnectionStore } from '@/stores/connection.store';
import { cn } from '@/lib/utils';
import { isSessionArchiveApprovalTool } from './approvalPreview';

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
  /**
   * 轨道布局模式（`design/0052`）：`'semantic'` 下外层由 `SemanticRailItem` 承载左轨，行内仅保留中性图标。
   */
  railMode?: 'legacy' | 'semantic';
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

function tResolved(key: string, options?: Record<string, unknown>): string {
  return String(
    rendererI18n.t(`approval.resolved.${key}`, {
      ns: 'chat',
      lng: getActiveRendererLocale(),
      ...(options ?? {}),
    }),
  );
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
    return { label: tResolved('localClient'), isLocal: true };
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes('cli')) {
    return { label: 'VerdorCLI', isLocal: false };
  }
  if (lower.includes('mobile') || lower.includes('ios') || lower.includes('android') || lower.includes('ohos')) {
    return { label: 'VerdorMobile', isLocal: false };
  }
  if (lower.includes('web')) {
    return { label: 'VerdorWeb', isLocal: false };
  }
  if (lower.includes('desktop')) {
    return { label: tResolved('otherDesktop'), isLocal: false };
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
      verb: allowed
        ? tResolved('approvedByRemote', { label })
        : tResolved('deniedByRemote', { label }),
      allowed,
      isRemote: true,
      clientTag: resolvedByClientId || null,
    };
  }

  return {
    verb: allowed
      ? (always ? tResolved('alwaysAllowed') : tResolved('allowed'))
      : tResolved('denied'),
    allowed,
    isRemote: false,
    clientTag: null,
  };
}

// ==============================
// 导出已裁决收敛视图与审计文案辅助
// ==============================

const INTERNAL_APPROVAL_ID_PATTERN =
  /^(?:tc_(?:mcp|plg|pm|spawn|ext)_[0-9a-f-]+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|call_[A-Za-z0-9_-]{8,})$/i;

/**
 * 将审批工具名转换为面向用户的可读标签，严禁向 L0 界面暴露内部 ID（`spec/0007`）。
 */
export function formatReadableApprovalToolName(rawToolName?: string): string {
  const trimmed = (rawToolName || '').trim();
  if (!trimmed || INTERNAL_APPROVAL_ID_PATTERN.test(trimmed)) return '';
  const lower = trimmed.toLowerCase();
  if (lower === 'request_project_mount') return tResolved('toolProjectMount');
  if (lower === 'spawn_subsession') return tResolved('toolSpawnSubsession');
  if (isSessionArchiveApprovalTool(trimmed)) return tResolved('toolRequestSessionArchive');
  if (lower.startsWith('mcp__')) {
    const parts = trimmed.slice(5).split('__').filter(Boolean);
    if (parts.length >= 2) {
      const [server, ...rest] = parts;
      return server === 'verdor-core' ? rest.join(' / ') : `${server} / ${rest.join(' / ')}`;
    }
  }
  const singleVerdorPrefix =
    /^(?:(?:default_api|functions):)?mcp_verdor-core(?:-[a-z0-9-]+)?_(?:[0-9a-f]{6,}_)?/i;
  if (singleVerdorPrefix.test(trimmed)) {
    const stripped = trimmed.replace(singleVerdorPrefix, '').trim();
    if (stripped) {
      return formatReadableApprovalToolName(stripped);
    }
  }
  if (lower.startsWith('plugin__')) {
    const parts = trimmed.slice(8).split('__').filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0]} / ${parts.slice(1).join(' / ')}`;
    }
  }
  return trimmed;
}

/**
 * 为必须保留的独立审批审计行解析可读摘要文本；绝不回退展示 `tc_mcp_*` / `tc_plg_*` / UUID 等内部 ID。
 */
export function resolveApprovalAuditDetailText(
  item: ApprovalResolvedBannerItem,
  targetLabel?: string,
  remoteClientTag?: string | null,
): string {
  const trimmedTarget = targetLabel?.trim() ?? '';
  const formattedTarget = trimmedTarget
    ? isSessionArchiveApprovalTool(trimmedTarget)
      ? formatReadableApprovalToolName(trimmedTarget)
      : trimmedTarget
    : '';
  if (formattedTarget && !INTERNAL_APPROVAL_ID_PATTERN.test(formattedTarget)) {
    return formattedTarget;
  }

  if (isSessionArchiveApprovalTool(item.toolName)) {
    const toolLabel = formatReadableApprovalToolName(item.toolName);
    const reasonText = item.reason?.trim() ?? '';
    if (
      reasonText &&
      !INTERNAL_APPROVAL_ID_PATTERN.test(reasonText) &&
      reasonText !== toolLabel
    ) {
      return `${toolLabel} · ${reasonText}`;
    }
    return toolLabel;
  }

  const candidates = [
    item.reason?.trim(),
    formatReadableApprovalToolName(item.toolName),
  ];
  for (const candidate of candidates) {
    if (candidate && !INTERNAL_APPROVAL_ID_PATTERN.test(candidate)) {
      return candidate;
    }
  }
  return remoteClientTag ? tResolved('arbitratorPrefix', { client: remoteClientTag }) : '';
}

/**
 * `[Renderer]` 展示跨端 `First-Decision-Wins` 审批已裁决结果的单行收敛节点（`design/0019`、`design/0052`）。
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
  railMode = 'legacy',
  className,
}: ApprovalResolvedBannerProps) {
  useAppTranslation('chat');
  const localClientId = useConnectionStore((s) => s.connection.clientId);
  const verdict = buildApprovalVerdictLabel(
    item.decision,
    item.resolvedByClientId,
    localClientId,
  );

  // 全量 Lucide 图标统一回归中性配色（design/0052 ADR：色彩语义唯一归口至左侧语义轨道）
  const iconNode = verdict.allowed ? (
    verdict.isRemote ? (
      <ShieldCheck className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
    ) : (
      <Check className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
    )
  ) : (
    <X className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
  );

  const detailText = resolveApprovalAuditDetailText(item, targetLabel, verdict.clientTag);
  const arbitratorText = verdict.clientTag
    ? tResolved('arbitratorPrefix', { client: verdict.clientTag })
    : '';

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
        {verdict.isRemote && verdict.clientTag && detailText !== arbitratorText ? (
          <span className="ml-auto shrink-0 font-mono text-[11.5px] text-muted-foreground/80">
            ({verdict.clientTag})
          </span>
        ) : null}
      </div>
    );
  }

  if (railMode === 'semantic') {
    return (
      <div
        role="listitem"
        data-slot="approval-resolved-node"
        data-approval-id={item.approvalId}
        className={cn('flex min-h-[22px] flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px]', className)}
      >
        <span className="inline-flex shrink-0 items-center text-muted-foreground" aria-hidden="true">
          {iconNode}
        </span>
        <span className={cn('font-medium', verdict.allowed ? 'text-foreground/90' : 'text-destructive')}>
          {verdict.verb}
        </span>
        {detailText ? (
          <span className="truncate font-mono text-[12px] text-muted-foreground">
            {detailText}
          </span>
        ) : null}
        {verdict.isRemote && verdict.clientTag && detailText !== arbitratorText ? (
          <span className="font-mono text-[11.5px] text-muted-foreground/75">
            ({verdict.clientTag})
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <TimelineRailItem
      data-slot="approval-resolved-node"
      data-approval-id={item.approvalId}
      icon={iconNode}
      showConnector={showConnector}
      className={className}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13.5px]">
        <span className="font-medium text-foreground">{verdict.verb}</span>
        {detailText ? (
          <span className="truncate font-mono text-[12.5px] text-muted-foreground">
            {detailText}
          </span>
        ) : null}
        {verdict.isRemote && verdict.clientTag && detailText !== arbitratorText ? (
          <span className="font-mono text-[11.5px] text-muted-foreground/75">
            ({verdict.clientTag})
          </span>
        ) : null}
      </div>
    </TimelineRailItem>
  );
});
