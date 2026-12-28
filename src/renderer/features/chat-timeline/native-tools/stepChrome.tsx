/**
 * `[Renderer]` 原生工具时间线卡片共享外壳与状态微标辅助（`design/0093`）。
 *
 * @remarks
 * 本模块仅作为 `chat-timeline/native-tools` 子目录的内部共享原语（`@internal`），
 * 避免与 `TimelineStep.tsx` 产生循环依赖，同时保持 `railMode === 'semantic' | 'legacy'`
 * 与 `TimelineStep` 像素级一致。
 */

import * as React from 'react';
import type { NativeToolPhase } from '@shared/types/index';
import type { ToolCallTimelineItem } from '@/entities/timeline/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatDurationMs } from '@/lib/format';
import { cn } from '@/lib/utils';

// ==============================
// 导出共享外壳与阶段判断辅助（@internal）
// ==============================

/** 判断原生工具条目当前是否处于活跃运行中。 */
export function isNativeToolStepRunning(
  tool: Pick<ToolCallTimelineItem, 'status'>,
  phase?: NativeToolPhase,
): boolean {
  if (
    phase === 'NATIVE_TOOL_PHASE_SUCCEEDED' ||
    phase === 'NATIVE_TOOL_PHASE_FAILED' ||
    phase === 'NATIVE_TOOL_PHASE_DENIED' ||
    phase === 'NATIVE_TOOL_PHASE_CANCELLED'
  ) {
    return false;
  }
  if (phase === 'NATIVE_TOOL_PHASE_PREPARING' || phase === 'NATIVE_TOOL_PHASE_RUNNING') {
    return true;
  }
  return tool.status === 'running';
}

/** 判断原生工具条目是否以错误或拒绝结束。 */
export function isNativeToolStepFailed(
  tool: Pick<ToolCallTimelineItem, 'isError'>,
  phase?: NativeToolPhase,
): boolean {
  return (
    Boolean(tool.isError) ||
    phase === 'NATIVE_TOOL_PHASE_FAILED' ||
    phase === 'NATIVE_TOOL_PHASE_DENIED'
  );
}

/** 渲染「已授权」只读微标。 */
export const NativeApprovalGrantedTag: React.FC = () => {
  const { t } = useAppTranslation('chat');
  return (
    <span
      data-slot="approval-granted"
      className="shrink-0 rounded bg-emphasis/10 px-1.5 text-[11px] text-emphasis"
    >
      {t('activity.step.approvalGranted')}
    </span>
  );
};

/** 渲染「等待确认」只读微标（审批按钮统一归口至输入舱 `DockedRim`）。 */
export const NativeApprovalWaitingTag: React.FC = () => {
  const { t } = useAppTranslation('chat');
  return (
    <span
      data-slot="approval-waiting"
      className="shrink-0 rounded bg-amber/10 px-1.5 py-0.5 text-[11px] font-medium text-amber"
    >
      {t('activity.step.approvalWaiting')}
    </span>
  );
};

/** 渲染错误 / 拒绝 / 取消 / 已中断终态微标。 */
export const NativePhaseStatusTag: React.FC<{
  readonly tool: Pick<ToolCallTimelineItem, 'status' | 'isError' | 'userStopped'>;
  readonly phase?: NativeToolPhase;
}> = ({ tool, phase }) => {
  const { t } = useAppTranslation('chat');
  if (phase === 'NATIVE_TOOL_PHASE_DENIED') {
    return (
      <span data-slot="native-phase-denied" className="shrink-0 text-[12px] text-destructive">
        {t('nativeTools.phases.denied')}
      </span>
    );
  }
  if (phase === 'NATIVE_TOOL_PHASE_FAILED' || tool.isError) {
    return (
      <span data-slot="step-error-tag" className="shrink-0 text-[12px] text-destructive">
        {t('nativeTools.phases.failed')}
      </span>
    );
  }
  if (phase === 'NATIVE_TOOL_PHASE_CANCELLED' || tool.userStopped || tool.status === 'aborted') {
    return (
      <span
        data-slot="step-aborted-tag"
        className="shrink-0 rounded bg-muted px-1.5 text-[11px] text-muted-foreground"
      >
        {tool.userStopped
          ? t('activity.step.userStopped')
          : t('nativeTools.phases.cancelled')}
      </span>
    );
  }
  return null;
};

/** 渲染工具步骤耗时文本。 */
export const NativeStepDuration: React.FC<{
  readonly isRunning: boolean;
  readonly durationMs?: number;
}> = ({ isRunning, durationMs }) => {
  if (isRunning) return null;
  const text = formatDurationMs(durationMs);
  if (!text) return null;
  return (
    <span
      data-slot="timeline-step-duration"
      className="shrink-0 text-[11.5px] text-muted-foreground/80 tabular"
    >
      {text}
    </span>
  );
};

/** 统一兼容 `semantic` 与 `legacy` 双轨道模式的步骤行外框。 */
export interface NativeStepFrameProps {
  readonly railMode: 'legacy' | 'semantic';
  readonly showConnector: boolean;
  readonly icon: React.ReactNode;
  readonly stepVerb: string;
  readonly nativeDomain?: string;
  readonly nativeDetail?: string;
  readonly className?: string;
  readonly children: React.ReactNode;
}

/**
 * `[Renderer]` 统一兼容 `semantic` 与 `legacy` 双轨道模式的原生工具步骤行外框组件（`@internal`）。
 */
export const NativeStepFrame: React.FC<NativeStepFrameProps> = ({
  railMode,
  showConnector,
  icon,
  stepVerb,
  nativeDomain,
  nativeDetail,
  className,
  children,
}) => {
  const isSemanticRail = railMode === 'semantic';
  return (
    <div
      role="listitem"
      data-slot="timeline-step"
      data-step-verb={stepVerb}
      data-native-domain={nativeDomain}
      data-native-detail={nativeDetail}
      className={cn('group flex select-none', isSemanticRail ? 'flex-col' : 'gap-3', className)}
    >
      {!isSemanticRail ? (
        <div className="flex w-5 shrink-0 flex-col items-center">
          <div className="mt-[3px] flex size-5 items-center justify-center" aria-hidden="true">
            {icon}
          </div>
          {showConnector ? <div className="my-1 w-px flex-1 bg-border" /> : null}
        </div>
      ) : null}
      <div className={cn('min-w-0 flex-1', !isSemanticRail && (showConnector ? 'pb-3.5' : 'pb-0.5'))}>
        {children}
      </div>
    </div>
  );
};
