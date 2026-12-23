/**
 * `[Renderer]` 内置浏览器底部零遮挡毛玻璃人机共驾状态胶囊（`design/0061`）。
 *
 * @remarks
 * 渲染在原生 `WebContentsView` 下方的独立 flex 槽位中，与页面视口物理分离，
 * 确保 Electron 原生层绝不会遮挡状态提示与「暂停接管 / 继续 / 收回标签」按钮。
 */

import * as React from 'react';
import { Hand, MousePointerClick, Play, RotateCcw, Wrench } from 'lucide-react';
import type { BrowserTabControlAction } from '@shared/types/browser';
import { ControlStatusPill, type ControlStatusPillAction } from '@/components/ui/ControlStatusPill';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import type { BrowserDepthVisualMode } from './BrowserDepthFrame';

// ==============================
// 导出状态胶囊属性与组件
// ==============================

export interface BrowserControlPillProps {
  /** 当前浏览器视口所处的视觉与协作模式。 */
  readonly mode: BrowserDepthVisualMode;
  /** 开发者工具窗口当前是否仍处于打开态（决定提示文案与恢复按钮状态）。 */
  readonly devtoolsOpened?: boolean;
  /** 当前页签是否由用户手工移交给智能体。 */
  readonly handedOffFromUser?: boolean;
  /** 用户点击控制权切换按钮时触发。 */
  readonly onAction: (action: BrowserTabControlAction) => void;
  /** 用户在标注模式点击退出圈选时触发。 */
  readonly onCancelAnnotation?: () => void;
}

/**
 * `[Renderer]` 位于浏览器视口下方独立槽位的人机共驾状态胶囊。
 */
export const BrowserControlPill: React.FC<BrowserControlPillProps> = ({
  mode,
  devtoolsOpened = false,
  handedOffFromUser = false,
  onAction,
  onCancelAnnotation,
}) => {
  const { t } = useAppTranslation('rightSide');
  if (mode === 'idle') return null;

  const isAgent = mode === 'agent_controlled';
  const isStandby = mode === 'agent_standby';
  const isHuman = mode === 'paused_by_human';
  const isDevTools = mode === 'paused_by_devtools';
  const isAnnotating = mode === 'annotating';

  const statusText = isAnnotating
    ? t('browser.pill.annotating')
    : isAgent
      ? handedOffFromUser
        ? t('browser.pill.agentHandedOff')
        : t('browser.pill.agentControlled')
      : isStandby
        ? handedOffFromUser
          ? t('browser.pill.agentStandbyHandedOff')
          : t('browser.pill.agentStandby')
        : isHuman
          ? t('browser.pill.pausedByHuman')
          : devtoolsOpened
            ? t('browser.pill.pausedByDevtoolsOpen')
            : t('browser.pill.pausedByDevtoolsClosed');

  const leadingIcon = isAnnotating ? (
    <MousePointerClick className="size-3.5 shrink-0 text-primary" strokeWidth={1.8} aria-hidden="true" />
  ) : isDevTools ? (
    <Wrench className="size-3.5 shrink-0 text-destructive" strokeWidth={1.8} aria-hidden="true" />
  ) : null;

  const actions: ControlStatusPillAction[] = [];
  if (isAnnotating) {
    actions.push({
      id: 'exit-annotation',
      label: t('browser.pill.exitAnnotation'),
      dataSlot: 'browser-pill-exit-annotation',
      onClick: onCancelAnnotation,
    });
  } else if (isAgent || isStandby) {
    actions.push(
      {
        id: 'pause',
        label: t('browser.pill.pauseControl'),
        icon: <Hand className="size-3" strokeWidth={1.8} aria-hidden="true" />,
        dataSlot: 'browser-pill-pause',
        onClick: () => onAction('pause'),
      },
      {
        id: 'reclaim',
        label: t('browser.pill.reclaimTab'),
        icon: <RotateCcw className="size-3" strokeWidth={1.8} aria-hidden="true" />,
        dataSlot: 'browser-pill-reclaim',
        onClick: () => onAction('reclaim'),
      },
    );
  } else if (isHuman) {
    actions.push(
      {
        id: 'resume',
        label: t('browser.pill.resumeAgent'),
        icon: <Play className="size-3" strokeWidth={1.8} aria-hidden="true" />,
        variant: 'primary',
        dataSlot: 'browser-pill-resume',
        onClick: () => onAction('resume'),
      },
      {
        id: 'reclaim',
        label: t('browser.pill.reclaimTab'),
        icon: <RotateCcw className="size-3" strokeWidth={1.8} aria-hidden="true" />,
        dataSlot: 'browser-pill-reclaim',
        onClick: () => onAction('reclaim'),
      },
    );
  } else if (isDevTools) {
    actions.push(
      {
        id: 'resume',
        label: t('browser.pill.resumeControl'),
        icon: <Play className="size-3" strokeWidth={1.8} aria-hidden="true" />,
        variant: 'primary',
        disabled: devtoolsOpened,
        dataSlot: 'browser-pill-resume',
        onClick: () => onAction('resume'),
      },
      {
        id: 'reclaim',
        label: t('browser.pill.reclaimTab'),
        icon: <RotateCcw className="size-3" strokeWidth={1.8} aria-hidden="true" />,
        dataSlot: 'browser-pill-reclaim',
        onClick: () => onAction('reclaim'),
      },
    );
  }

  return (
    <div
      data-slot="browser-control-pill-slot"
      data-control-mode={mode}
      className="flex h-12 shrink-0 items-center justify-center px-3 pb-2"
    >
      <ControlStatusPill
        tone={mode}
        statusText={statusText}
        leadingIcon={leadingIcon}
        actions={actions}
        dataSlot="browser-control-pill"
      />
    </div>
  );
};
BrowserControlPill.displayName = 'BrowserControlPill';
