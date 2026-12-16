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
  if (mode === 'idle') return null;

  const isAgent = mode === 'agent_controlled';
  const isHuman = mode === 'paused_by_human';
  const isDevTools = mode === 'paused_by_devtools';
  const isAnnotating = mode === 'annotating';

  const statusText = isAnnotating
    ? '元素圈选已开启 · 点击页面元素添加标注，按 Esc 退出'
    : isAgent
      ? handedOffFromUser
        ? '智能体正在浏览你移交的页面 · 直接点击或输入即可接管'
        : '智能体正在浏览此页面 · 直接点击或输入即可接管'
      : isHuman
        ? '已由你接管 · 智能体已暂停操作'
        : devtoolsOpened
          ? '开发者工具已打开 · 智能体已暂停，关闭后可恢复'
          : '开发者工具已关闭 · 点击恢复后继续交由智能体';

  const leadingIcon = isAnnotating ? (
    <MousePointerClick className="size-3.5 shrink-0 text-primary" strokeWidth={1.8} aria-hidden="true" />
  ) : isDevTools ? (
    <Wrench className="size-3.5 shrink-0 text-destructive" strokeWidth={1.8} aria-hidden="true" />
  ) : null;

  const actions: ControlStatusPillAction[] = [];
  if (isAnnotating) {
    actions.push({
      id: 'exit-annotation',
      label: '退出圈选',
      dataSlot: 'browser-pill-exit-annotation',
      onClick: onCancelAnnotation,
    });
  } else if (isAgent) {
    actions.push(
      {
        id: 'pause',
        label: '暂停接管',
        icon: <Hand className="size-3" strokeWidth={1.8} aria-hidden="true" />,
        dataSlot: 'browser-pill-pause',
        onClick: () => onAction('pause'),
      },
      {
        id: 'reclaim',
        label: '收回标签',
        icon: <RotateCcw className="size-3" strokeWidth={1.8} aria-hidden="true" />,
        dataSlot: 'browser-pill-reclaim',
        onClick: () => onAction('reclaim'),
      },
    );
  } else if (isHuman) {
    actions.push(
      {
        id: 'resume',
        label: '继续交由智能体',
        icon: <Play className="size-3" strokeWidth={1.8} aria-hidden="true" />,
        variant: 'primary',
        dataSlot: 'browser-pill-resume',
        onClick: () => onAction('resume'),
      },
      {
        id: 'reclaim',
        label: '收回标签',
        icon: <RotateCcw className="size-3" strokeWidth={1.8} aria-hidden="true" />,
        dataSlot: 'browser-pill-reclaim',
        onClick: () => onAction('reclaim'),
      },
    );
  } else if (isDevTools) {
    actions.push(
      {
        id: 'resume',
        label: '恢复控制',
        icon: <Play className="size-3" strokeWidth={1.8} aria-hidden="true" />,
        variant: 'primary',
        disabled: devtoolsOpened,
        dataSlot: 'browser-pill-resume',
        onClick: () => onAction('resume'),
      },
      {
        id: 'reclaim',
        label: '收回标签',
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
