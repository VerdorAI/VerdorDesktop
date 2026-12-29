/**
 * `[Renderer]` 桌面控制（Computer Use）C5 严格脱敏时间线卡片组件（`design/0062` / `design/0093`）。
 *
 * @remarks
 * 本组件严守 `design/0062` C5 隐私红线：
 * - **绝对不读取、不展开、不渲染** `tool.inputJson` 或 `tool.output` 中的任何原始文本、屏幕内容、
 *   按键明文、鼠标坐标或窗口标题；
 * - 仅展示服务端已校验白名单的 `detail.action`、`detail.actCategory`、`detail.appDisplayName`
 *   及「隐私内容已保护」微标。
 */

import * as React from 'react';
import { Loader2, Monitor, ShieldCheck } from 'lucide-react';
import type {
  ComputerToolAction,
  ComputerToolDetail__Output,
  ToolInvocationMeta__Output,
} from '@shared/types/index';
import { BlurSwapText } from '@/components/ui/blur-swap-text';
import type { ToolCallTimelineItem } from '@/entities/timeline/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import {
  isNativeToolStepFailed,
  isNativeToolStepRunning,
  NativeApprovalGrantedTag,
  NativeApprovalWaitingTag,
  NativePhaseStatusTag,
  NativeStepDuration,
  NativeStepFrame,
} from './stepChrome';

// ==============================
// 导出桌面控制 C5 脱敏卡片组件
// ==============================

const COMPUTER_ACTION_I18N_KEY: Readonly<Record<ComputerToolAction, string>> = {
  COMPUTER_TOOL_ACTION_UNSPECIFIED: 'fallback',
  COMPUTER_TOOL_ACTION_STATUS: 'status',
  COMPUTER_TOOL_ACTION_LIST_WINDOWS: 'listWindows',
  COMPUTER_TOOL_ACTION_SELECT_WINDOW: 'selectWindow',
  COMPUTER_TOOL_ACTION_OPEN_APP: 'openApp',
  COMPUTER_TOOL_ACTION_OBSERVE: 'observe',
  COMPUTER_TOOL_ACTION_ACT: 'act',
  COMPUTER_TOOL_ACTION_RELEASE: 'release',
} as unknown as Readonly<Record<ComputerToolAction, string>>;

const ALLOWED_ACT_CATEGORIES = new Set([
  'press',
  'set_value',
  'click',
  'type',
  'key',
  'scroll',
]);

/** {@link ComputerToolCard} 组件输入属性。 */
export interface ComputerToolCardProps {
  readonly tool: ToolCallTimelineItem;
  readonly meta: ToolInvocationMeta__Output;
  /** 可选脱敏详情；即使缺省也严格按 Fail-Closed C5 渲染脱敏占位行。 */
  readonly detail?: ComputerToolDetail__Output | null;
  readonly railMode?: 'legacy' | 'semantic';
  readonly showConnector?: boolean;
  readonly isWaitingApproval?: boolean;
  readonly className?: string;
}

/**
 * `[Renderer]` 桌面控制 C5 脱敏单行时间线卡片（无展开面板、零隐私文本暴露）。
 */
export const ComputerToolCard: React.FC<ComputerToolCardProps> = React.memo(
  function ComputerToolCard({
    tool,
    meta,
    detail,
    railMode = 'semantic',
    showConnector = false,
    isWaitingApproval = false,
    className,
  }) {
    const { t } = useAppTranslation('chat');
    const isSemanticRail = railMode === 'semantic';
    const isRunning = isNativeToolStepRunning(tool, meta.phase);
    const isFailed = isNativeToolStepFailed(tool, meta.phase);
    const waitingApproval =
      isWaitingApproval || meta.phase === 'NATIVE_TOOL_PHASE_WAITING_APPROVAL';

    const action = detail?.action ?? 'COMPUTER_TOOL_ACTION_UNSPECIFIED';
    const actCategory = (detail?.actCategory ?? '').trim().toLowerCase();
    const hasAllowlistedCategory =
      action === 'COMPUTER_TOOL_ACTION_ACT' && ALLOWED_ACT_CATEGORIES.has(actCategory);
    const actionLabel = hasAllowlistedCategory
      ? t(`nativeTools.computer.actCategories.${actCategory}`)
      : t(`nativeTools.computer.actions.${COMPUTER_ACTION_I18N_KEY[action] ?? 'fallback'}`);

    // C5：仅展示 OS 确认的粗粒度应用显示名（<= 64 字符），绝不回退任何未脱敏字段
    const appDisplayName = (detail?.appDisplayName ?? '').trim().slice(0, 64);

    const icon =
      isRunning && !isSemanticRail ? (
        <Loader2 className="size-3.5 spin-slow text-emphasis" strokeWidth={1.75} />
      ) : (
        <Monitor
          className={cn(
            'size-3.5 shrink-0',
            isRunning && isSemanticRail ? 'verdor-step-running-icon' : 'text-muted-foreground',
          )}
          strokeWidth={1.75}
        />
      );

    return (
      <NativeStepFrame
        railMode={railMode}
        showConnector={showConnector}
        icon={icon}
        stepVerb="computer"
        nativeDomain={meta.nativeDomain}
        nativeDetail={meta.detail ?? 'computer'}
        className={className}
      >
        <div
          data-slot="computer-tool-card"
          data-computer-action={action}
          data-computer-redacted="true"
          data-step-running={isRunning ? 'true' : undefined}
          className="flex min-h-6 w-[calc(100%+0.375rem)] items-center justify-between gap-2 rounded-md py-0.5 pl-1.5 pr-1 -ml-1.5 text-[13px]"
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
            <span
              className={cn(
                'inline-flex min-w-0 max-w-full items-center gap-1.5 overflow-hidden',
                isRunning && !isFailed && 'verdor-step-shimmer-group',
              )}
            >
              {isSemanticRail ? (
                <span className="inline-flex shrink-0 items-center" aria-hidden="true">
                  {icon}
                </span>
              ) : null}
              <BlurSwapText
                text={actionLabel}
                className={cn(
                  'shrink-0 font-medium',
                  isFailed
                    ? 'text-destructive'
                    : isRunning
                      ? 'verdor-step-text-shimmer'
                      : 'text-foreground/90',
                )}
              />
              {appDisplayName ? (
                <span
                  data-slot="computer-app-name"
                  className="max-w-[180px] shrink-0 truncate rounded-sm bg-muted/75 px-1.5 py-0.5 text-[11.5px] text-foreground/85"
                >
                  {appDisplayName}
                </span>
              ) : null}
              <span
                data-slot="computer-privacy-badge"
                className="inline-flex shrink-0 items-center gap-1 rounded-sm bg-muted/70 px-1.5 py-0.5 text-[10.5px] text-muted-foreground"
              >
                <ShieldCheck className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>{t('nativeTools.computer.privacyProtected')}</span>
              </span>
            </span>
            <NativePhaseStatusTag tool={tool} phase={meta.phase} />
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <NativeStepDuration isRunning={isRunning} durationMs={tool.durationMs} />
            {waitingApproval ? <NativeApprovalWaitingTag /> : null}
            {tool.approvalGranted ? <NativeApprovalGrantedTag /> : null}
          </div>
        </div>
      </NativeStepFrame>
    );
  },
);
ComputerToolCard.displayName = 'ComputerToolCard';
