/**
 * `[Renderer]` 协作子会话临时介入态一键归还停靠条与主对话远端收回提醒条模块（对应 `design/0044`、`spec/0008`）。
 */

import * as React from 'react';
import { ArrowLeft, Hand, Undo2 } from 'lucide-react';
import { AsyncActionButton } from '@/components/common/AsyncActionButton';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

// ==============================
// 导出临时介入态零阻力归还停靠条
// ==============================

/** {@link SubSessionTakeoverDock} 组件属性。 */
export interface SubSessionTakeoverDockProps {
  /** 所属主对话 ID（存在时提供「交还并返回主对话」次级顺手动作）。 */
  readonly parentSessionId?: string;
  /** 当前是否有正在运行的人工介入回合。 */
  readonly isTurnRunning: boolean;
  /** 舞台最大宽度内联样式。 */
  readonly maxWidthStyle?: React.CSSProperties;
  /** 点击交还自动推进回调（`returnToMain` 为 true 时交还后直接切回主对话）。 */
  readonly onRelease: (options: {
    interruptIfRunning: boolean;
    returnToMain: boolean;
  }) => Promise<void>;
  /** 附加到停靠条容器的样式类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 协作任务处于临时介入态时常驻于输入舱顶沿的一键归还提示条（`design/0044 §SOP-1`）。
 */
export const SubSessionTakeoverDock: React.FC<SubSessionTakeoverDockProps> = ({
  parentSessionId,
  isTurnRunning,
  maxWidthStyle,
  onRelease,
  className,
}) => {
  const { t } = useAppTranslation('chat');
  const [busyAction, setBusyAction] = React.useState<'release' | 'release_return' | null>(null);
  const [needStopConfirm, setNeedStopConfirm] = React.useState(false);
  const [pendingReturn, setPendingReturn] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const runRelease = React.useCallback(
    async (interruptIfRunning: boolean, returnToMain: boolean) => {
      if (busyAction) return;
      if (isTurnRunning && !interruptIfRunning) {
        setPendingReturn(returnToMain);
        setNeedStopConfirm(true);
        return;
      }
      setErrorMsg(null);
      setBusyAction(returnToMain ? 'release_return' : 'release');
      try {
        await onRelease({ interruptIfRunning, returnToMain });
        setNeedStopConfirm(false);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : t('subsession.releaseFailed'));
      } finally {
        setBusyAction(null);
      }
    },
    [busyAction, isTurnRunning, onRelease, t],
  );

  return (
    <div
      role="status"
      data-slot="subsession-takeover-dock"
      style={maxWidthStyle}
      className={cn(
        'mx-auto w-full rounded-xl border border-amber/40 bg-amber/10 px-3.5 py-2 text-[12px] text-foreground shadow-xs select-none',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Hand className="size-3.5 shrink-0 text-amber" strokeWidth={1.85} aria-hidden="true" />
          <span className="truncate font-medium">
            {t('subsession.takingOverStatus')}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {parentSessionId ? (
            <AsyncActionButton
              size="sm"
              variant="outline"
              data-slot="subsession-release-return-btn"
              loading={busyAction === 'release_return'}
              disabled={Boolean(busyAction)}
              onClick={() => runRelease(false, true)}
              className="h-7 border-amber/35 bg-card/80 px-2.5 text-[11.5px] text-foreground hover:bg-card"
            >
              <ArrowLeft className="size-3" strokeWidth={1.8} />
              <span>{t('subsession.releaseAndReturn')}</span>
            </AsyncActionButton>
          ) : null}
          <AsyncActionButton
            size="sm"
            variant="default"
            data-slot="subsession-release-btn"
            loading={busyAction === 'release'}
            disabled={Boolean(busyAction)}
            onClick={() => runRelease(false, false)}
            className="h-7 px-3 text-[11.5px]"
          >
            <Undo2 className="size-3" strokeWidth={1.85} />
            <span>{t('subsession.releaseControl')}</span>
          </AsyncActionButton>
        </div>
      </div>

      {needStopConfirm ? (
        <div
          data-slot="subsession-release-stop-confirm"
          className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-amber/25 pt-2 text-[11.5px]"
        >
          <span className="text-muted-foreground">
            {t('subsession.releaseStopPrompt')}
          </span>
          <div className="flex items-center gap-1.5">
            <AsyncActionButton
              size="sm"
              variant="default"
              data-slot="subsession-release-force-btn"
              loading={Boolean(busyAction)}
              disabled={Boolean(busyAction)}
              onClick={() => runRelease(true, pendingReturn)}
              className="h-6 px-2.5 text-[11px]"
            >
              {t('subsession.stopAndRelease')}
            </AsyncActionButton>
            <button
              type="button"
              onClick={() => setNeedStopConfirm(false)}
              className="inline-flex h-6 cursor-pointer items-center rounded-md px-2 text-[11px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
            >
              {t('subsession.cancel')}
            </button>
          </div>
        </div>
      ) : null}

      {errorMsg ? (
        <p className="mt-1.5 text-[11.5px] text-destructive" role="alert">
          {errorMsg}
        </p>
      ) : null}
    </div>
  );
};
SubSessionTakeoverDock.displayName = 'SubSessionTakeoverDock';

// ==============================
// 导出主对话远端一键收回提醒条
// ==============================

/** 单条处于人工临时介入状态的协作子会话摘要。 */
export interface ParentRemoteReleaseItem {
  /** 协作子会话 ID。 */
  readonly sessionId: string;
  /** 协作子会话展示标题。 */
  readonly title: string;
}

/** {@link ParentRemoteReleaseBar} 组件属性。 */
export interface ParentRemoteReleaseBarProps {
  /** 当前主对话名下仍处于人工临时介入状态的协作任务列表。 */
  readonly takenOverTasks: readonly ParentRemoteReleaseItem[];
  /** 舞台最大宽度内联样式。 */
  readonly maxWidthStyle?: React.CSSProperties;
  /** 远端一键恢复自动推进回调。 */
  readonly onRemoteRelease: (sessionId: string) => Promise<void>;
}

/**
 * `[Renderer]` 用户切回主对话后名下仍有未交还的临时介入任务时展示的非阻塞远端收回条。
 */
export const ParentRemoteReleaseBar: React.FC<ParentRemoteReleaseBarProps> = ({
  takenOverTasks,
  maxWidthStyle,
  onRemoteRelease,
}) => {
  const { t } = useAppTranslation('chat');
  const [releasingId, setReleasingId] = React.useState<string | null>(null);

  if (takenOverTasks.length === 0) return null;

  return (
    <div style={maxWidthStyle} className="mx-auto w-full space-y-1.5 select-none">
      {takenOverTasks.map((task) => (
        <div
          key={task.sessionId}
          role="status"
          data-slot="parent-remote-release-bar"
          data-subsession-id={task.sessionId}
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber/35 bg-amber/8 px-3 py-2 text-[12px] text-foreground shadow-xs"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Hand className="size-3.5 shrink-0 text-amber" strokeWidth={1.8} aria-hidden="true" />
            <span className="truncate">
              {t('subsession.remoteReleaseNotice', {
                title: task.title || t('subsession.defaultTaskTitle'),
              })}
            </span>
          </div>
          <AsyncActionButton
            size="sm"
            variant="outline"
            data-slot="parent-remote-release-btn"
            loading={releasingId === task.sessionId}
            disabled={Boolean(releasingId)}
            onClick={async () => {
              setReleasingId(task.sessionId);
              try {
                await onRemoteRelease(task.sessionId);
              } finally {
                setReleasingId(null);
              }
            }}
            className="h-7 shrink-0 border-amber/35 bg-card/85 px-2.5 text-[11.5px] text-foreground hover:bg-card"
          >
            {t('subsession.restoreAutoProgress')}
          </AsyncActionButton>
        </div>
      ))}
    </div>
  );
};
ParentRemoteReleaseBar.displayName = 'ParentRemoteReleaseBar';
